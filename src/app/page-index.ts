import { useMemo, useSyncExternalStore } from 'react';
import { resolveNoteLink } from '../domain/note-links';
import { pageToBe, wikiPage, type NotePage } from '../domain/note-pages';
import type { Mentions } from '../editor/page-mentions';
import { hostEvents } from './host-events';

/*
 * The notes of each vault with their icons and titles (ADR 104), for what names a page
 * away from the tree: tabs, search, backlinks, links in a note and the link picker. A
 * vault is read when something first asks, and again as its files change.
 */

export interface PageIndex {
  pages: NotePage[];
  /** By path in NFC, as links are compared. */
  byPath: Map<string, NotePage>;
}

interface Held {
  index?: PageIndex;
  reading: boolean;
  /** How often it has been read, by which what was asked of it before is asked again. */
  reads: number;
  /** A change came while it was being read. */
  again: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

const vaults = new Map<string, Held>();
const listeners = new Set<() => void>();
let version = 0;
let listening = false;

function changed() {
  version++;
  for (const listener of listeners) listener();
}

function read(scopeId: string, held: Held) {
  if (held.reading) {
    held.again = true;
    return;
  }
  held.reading = true;
  void window.irori
    .notePages(scopeId)
    .then((pages) => {
      held.index = {
        pages,
        byPath: new Map(pages.map((page) => [page.path.normalize('NFC'), page])),
      };
      held.reads++;
      changed();
    })
    // A vault that cannot be read shows its pages by their file names.
    .catch(() => {})
    .finally(() => {
      held.reading = false;
      if (held.again) {
        held.again = false;
        read(scopeId, held);
      }
    });
}

/** A vault's notes as last read; undefined while they are read the first time. */
export function pageIndex(scopeId: string): PageIndex | undefined {
  let held = vaults.get(scopeId);
  if (!held) {
    vaults.set(scopeId, (held = { reading: false, again: false, reads: 0 }));
    if (!listening) {
      listening = true;
      hostEvents.onEvent((event) => {
        if (event.type !== 'files') return;
        const vault = vaults.get(event.scopeId);
        if (!vault) return;
        // One read for the changes of a moment, as a save and its watcher's word are.
        clearTimeout(vault.timer);
        vault.timer = setTimeout(() => read(event.scopeId, vault), 300);
      });
    }
    read(scopeId, held);
  }
  return held.index;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Draws again as any vault's notes are read; `pageIndex` then has them. */
export function usePageIndexes() {
  useSyncExternalStore(subscribe, () => version);
  return pageIndex;
}

/** Whether nothing is where links lead, as the host last found it. */
const absent = new Map<string, { missing: boolean; reads: number }>();

function isAbsent(scopeId: string, from: string, path: string, href: string) {
  const held = vaults.get(scopeId)!;
  const key = `${scopeId}\0${path}`;
  let known = absent.get(key);
  if (known?.reads !== held.reads) {
    const asked = { missing: known?.missing ?? false, reads: held.reads };
    absent.set(key, (known = asked));
    void window.irori
      .resolveLink(scopeId, from, href)
      .then(({ kind }) => {
        if (asked.missing === (kind === 'missing')) return;
        asked.missing = kind === 'missing';
        changed();
      })
      // What cannot be asked about is not called missing.
      .catch(() => {});
  }
  return known.missing;
}

/** What the links of the note at `from` mention, and the pages it may link to. */
export function useMentions(scopeId: string | undefined, from: string | undefined) {
  const pages = usePageIndexes();
  const found = useSyncExternalStore(subscribe, () => version);
  const index = scopeId && from && /\.md$/i.test(from) ? pages(scopeId) : undefined;
  return useMemo<Mentions | undefined>(
    () =>
      index && {
        from: from!,
        pages: index.pages,
        link: (href) => {
          const target = resolveNoteLink(from!, href);
          if (target.kind !== 'internal') return undefined;
          return (
            index.byPath.get(target.path.normalize('NFC')) ??
            (isAbsent(scopeId!, from!, target.path, href) ? { missing: true } : undefined)
          );
        },
        wiki: (target) => {
          const page = wikiPage(index.pages, from!, target);
          // One that names a file of another kind is not known here.
          if (page || /\.(?!md$)[a-z][a-z0-9]{1,4}$/i.test(target.trim())) return page;
          const path = pageToBe(from!, target);
          return path === undefined ? undefined : { missing: true, path };
        },
      },
    [index, from, found],
  );
}
