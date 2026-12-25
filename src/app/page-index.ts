import { useMemo, useSyncExternalStore } from 'react';
import { resolveNoteLink } from '../domain/note-links';
import { wikiPage, type NotePage } from '../domain/note-pages';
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
  /** A change came while it was being read. */
  again: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

const vaults = new Map<string, Held>();
const listeners = new Set<() => void>();
let version = 0;
let listening = false;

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
      version++;
      for (const listener of listeners) listener();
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
    vaults.set(scopeId, (held = { reading: false, again: false }));
    if (!listening) {
      listening = true;
      hostEvents.onEvent((event) => {
        if (event.type !== 'files') return;
        const changed = vaults.get(event.scopeId);
        if (!changed) return;
        // One read for the changes of a moment, as a save and its watcher's word are.
        clearTimeout(changed.timer);
        changed.timer = setTimeout(() => read(event.scopeId, changed), 300);
      });
    }
    read(scopeId, held);
  }
  return held.index;
}

/** Reads a vault's notes again now, as before offering them to pick from. */
export function refreshPages(scopeId: string) {
  const held = vaults.get(scopeId);
  if (held) read(scopeId, held);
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

export function onPagesRead(listener: () => void) {
  return subscribe(listener);
}

/** The icon of the page at `path` in a vault. */
export function iconAt(scopeId: string, path: string) {
  return pageIndex(scopeId)?.byPath.get(path.normalize('NFC'))?.icon;
}

/** What the links of the note at `from` mention. */
export function useMentions(scopeId: string | undefined, from: string | undefined) {
  const pages = usePageIndexes();
  const index = scopeId && from && /\.md$/i.test(from) ? pages(scopeId) : undefined;
  return useMemo<Mentions | undefined>(
    () =>
      index && {
        link: (href) => {
          const target = resolveNoteLink(from!, href);
          return target.kind === 'internal'
            ? index.byPath.get(target.path.normalize('NFC'))
            : undefined;
        },
        wiki: (target) => wikiPage(index.pages, from!, target),
      },
    [index, from],
  );
}
