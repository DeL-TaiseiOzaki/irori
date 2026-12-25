import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { editorViewCtx } from '@milkdown/kit/core';
import { sanitizeLinkHref } from '@milkdown/kit/preset/commonmark';
import { NodeSelection, Plugin } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { linkTooltipAPI, linkTooltipState } from '@milkdown/kit/component/link-tooltip';
import type { Ctx } from '@milkdown/kit/ctx';
import { Icon } from '../app/Icon';
import { t } from '../domain/i18n';
import { linkTo, resolveNoteLink } from '../domain/note-links';
import { pageName, pageToBe, pickPages } from '../domain/note-pages';
import { wikiMention, type Mentions } from './page-mentions';
import { flushSelection } from './flush-selection';
import { PlaceGone } from './block-popup';
import { holdRange } from './held-range';
import { suggestions, type Suggestion } from './suggest';

/*
 * Links between pages (ADR 104): `[[` picks a page at the caret, the link box of the
 * selection toolbar picks with the same rows, and a link to a page that is not there
 * offers to make it. What is written is an ordinary relative Markdown link (ADR 015).
 */

interface Row extends Suggestion {
  path: string;
}

/** The pages a query names, as rows; the last is a page of that name to be made. */
function rows(mentions: Mentions, query: string): Row[] {
  const name = query.trim().replace(/\.md$/i, '');
  const found: Row[] = pickPages(mentions.pages, name, mentions.from).map((page) => ({
    key: page.path,
    path: page.path,
    name: pageName(page),
    icon: page.icon ? page.icon : <Icon name="file" size={14} />,
    hint: page.path.split('/').slice(0, -1).join('/'),
  }));
  const path = name.includes('/') ? undefined : pageToBe(mentions.from, name);
  if (path && !found.some((row) => row.name === name || row.path === path))
    found.push({
      key: '+',
      path,
      name,
      icon: <Icon name="plus" size={14} />,
      hint: t('新しいページ', 'New page'),
    });
  return found;
}

/** Puts `name` at `from`–`to`, linked to `href`; what is typed next is not part of it. */
function insertLink(view: EditorView, from: number, to: number, name: string, href: string) {
  const link = linkSchemaOf(view).create({ href });
  const marks = view.state.doc.resolve(from).marks();
  const tr = view.state.tr.replaceWith(
    from,
    to,
    view.state.schema.text(name, link.addToSet(marks)),
  );
  view.dispatch(tr.removeStoredMark(link.type).scrollIntoView());
}

const linkSchemaOf = (view: EditorView) => view.state.schema.marks.link;

/** The `[[` list: a page chosen is written as a link with its title. */
export const pagePicker = (mentions: () => Mentions | undefined) =>
  suggestions<Row>({
    label: t('ページ', 'Pages'),
    className: 'pages',
    // `![[` embeds, which is not a link.
    trigger: /(?<!!)\[\[([^[\]\ufffc\n]*)$/,
    items: (query) => {
      const known = mentions();
      return known ? rows(known, query) : [];
    },
    choose: (row, view, { from, to }) => {
      const known = mentions();
      if (known) insertLink(view, from, to, row.name, linkTo(known.from, row.path));
    },
  });

/**
 * A small card at a place in the text, gone with Escape, or a press elsewhere unless it
 * `keeps` what was written in it.
 */
function card(
  view: EditorView,
  where: () => number | undefined,
  className: string,
  content: (close: (refocus?: boolean) => void) => ReactNode,
  closed: () => void = () => {},
  keeps: (host: HTMLElement) => boolean = () => false,
) {
  const host = document.createElement('div');
  host.className = `suggest pages ${className}`;
  host.popover = 'manual';
  const root = createRoot(host);
  const doc = view.state.doc;
  let open = true;
  const close = (refocus?: boolean) => {
    if (!open) return;
    open = false;
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
    sizes.disconnect();
    host.hidePopover();
    host.remove();
    // React may be rendering; unmount after it.
    queueMicrotask(() => root.unmount());
    closed();
    if (refocus) view.focus();
  };
  const outside = (event: Event) => {
    if (!host.contains(event.target as Node) && !keeps(host)) close();
  };
  // Below the place, or above it where the window has more room there; never past an edge.
  const place = () => {
    const at = open && !view.isDestroyed ? where() : undefined;
    if (at === undefined || at > view.state.doc.content.size) return;
    const anchor = view.coordsAtPos(at);
    const up = innerHeight - anchor.bottom - 14 < host.offsetHeight && anchor.top > innerHeight / 2;
    host.style.left = `${Math.max(8, Math.min(anchor.left - 8, innerWidth - host.offsetWidth - 8))}px`;
    host.style.top = up ? 'auto' : `${anchor.bottom + 6}px`;
    host.style.bottom = up ? `${innerHeight - anchor.top + 6}px` : 'auto';
  };
  const sizes = new ResizeObserver(place);
  view.dom.parentElement!.append(host);
  host.showPopover();
  sizes.observe(host);
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
  const draw = () => root.render(content(close));
  draw();
  return { close, draw, stale: () => !view.state.doc.eq(doc) };
}

/** An address or a path typed as it is, which Enter takes before any page. */
const address = /^([a-z][a-z0-9+.-]*:|[#./]|[^\s/]+\.[a-z]{2,}(\/|$))/i;

function LinkBox({
  mentions,
  value,
  gone,
  apply,
  close,
}: {
  mentions: Mentions | undefined;
  /** The words it was to link are no longer in the note. */
  gone: boolean;
  /** Where the link leads already, when one is being changed. */
  value: string;
  apply: (href: string, name: string) => void;
  close: () => void;
}) {
  const [text, setText] = useState(value);
  const [moved, setMoved] = useState<number>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = text === value ? '' : text.trim();
  const found = mentions && !address.test(typed) ? rows(mentions, typed) : [];
  // The first page the words name is taken by Enter; with none typed, what is there stays.
  const at = moved ?? (typed && found.length ? 0 : -1);
  const take = (row: Row) => apply(linkTo(mentions!.from, row.path), row.name);
  useEffect(() => {
    // After the card has its place, or the page scrolls to where it was not yet.
    const frame = requestAnimationFrame(() => input.current?.select());
    return () => cancelAnimationFrame(frame);
  }, []);
  useLayoutEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  return (
    <>
      <input
        ref={input}
        className="link-box-input"
        role="combobox"
        aria-label={t('リンク先', 'Link to')}
        aria-expanded={found.length > 0}
        aria-controls="link-box-pages"
        aria-activedescendant={at < 0 ? undefined : `link-box-page-${at}`}
        placeholder={t('ページか URL', 'Page or address')}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setMoved(undefined);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'ArrowDown' && found.length) setMoved((at + 1) % found.length);
          else if (event.key === 'ArrowUp' && found.length)
            setMoved((Math.max(at, 0) + found.length - 1) % found.length);
          else if (event.key === 'Enter') {
            if (at >= 0 && found[at]) take(found[at]);
            else apply(text.trim(), text.trim());
          } else if (event.key === 'Escape' || event.key === 'Tab') close();
          else return;
          event.preventDefault();
        }}
      />
      {gone && <PlaceGone />}
      <div
        ref={list}
        id="link-box-pages"
        className="suggest-list"
        role="listbox"
        aria-label={t('ページ', 'Pages')}
        hidden={!found.length}
        onMouseDown={(event) => event.preventDefault()}
      >
        {found.map((row, index) => (
          <div
            key={row.key}
            id={`link-box-page-${index}`}
            role="option"
            aria-label={row.name}
            aria-selected={index === at}
            onMouseMove={() => setMoved(index)}
            onClick={() => take(row)}
          >
            <span className="suggest-icon" aria-hidden="true">
              {row.icon}
            </span>
            <span className="suggest-name">{row.name}</span>
            <span className="suggest-hint" aria-hidden="true">
              {row.hint}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

/**
 * Puts the card of pages where the editor had its link box, for a new link over the
 * selection and for changing one. Registered after the editor's own.
 */
export const linkBox = (mentions: () => Mentions | undefined) => (ctx: Ctx) => {
  const open = (from: number, to: number, value: string) => {
    const view = ctx.get(editorViewCtx);
    const mode = (mode: 'edit' | 'preview') =>
      ctx.update(linkTooltipState.key, (state) => ({ ...state, mode }));
    // The editor's own hover card stands aside meanwhile.
    mode('edit');
    const held = holdRange(view, from, to, () => box.draw());
    const box = card(
      view,
      () => held.now()?.from,
      'link-box',
      (close) => (
        <LinkBox
          mentions={mentions()}
          value={value}
          gone={!held.now()}
          close={() => close(true)}
          apply={(href, name) => {
            const now = held.now();
            // Another program took the words away: what was typed stays here, until Esc.
            if (!now) return;
            close(true);
            const safe = sanitizeLinkHref(href);
            if (!safe) return;
            const { from, to } = now;
            if (from === to) return insertLink(view, from, to, name, safe);
            const type = linkSchemaOf(view);
            view.dispatch(
              view.state.tr
                .removeMark(from, to, type)
                .addMark(from, to, type.create({ href: safe })),
            );
          }}
        />
      ),
      () => {
        held.release();
        mode('preview');
      },
      (host) => !held.now() && host.querySelector('input')?.value !== value,
    );
  };
  ctx.update(linkTooltipAPI.key, (api) => ({
    ...api,
    addLink: (from, to) => open(from, to, ''),
    editLink: (mark, from, to) => open(from, to, String(mark.attrs.href)),
  }));
};

/** The words of a wiki link, or an ordinary link's address, at the cursor. */
function linkAt(view: EditorView): { href?: string; wiki?: string } | undefined {
  const { selection } = view.state;
  const { $head, empty } = selection;
  const piece = [
    selection instanceof NodeSelection ? selection.node : undefined,
    ...(empty ? [$head.nodeBefore, $head.nodeAfter] : []),
  ].find((node) => node?.type.name === 'irori_inline');
  const href = empty ? linkSchemaOf(view).isInSet($head.marks())?.attrs.href : undefined;
  return href !== undefined
    ? { href: String(href) }
    : piece
      ? { wiki: String(piece.attrs.value) }
      : undefined;
}

/**
 * A press on a link whose page is not there offers to make it; ⌘/Ctrl+Enter with the
 * caret in a link follows it, or offers the same.
 */
export const missingPages = ({
  mentions,
  follow,
  create,
}: {
  mentions: () => Mentions | undefined;
  follow: (href: string) => void;
  create: (path: string) => void;
}) => {
  let shown: ReturnType<typeof card> | undefined;
  /** Offers the note at `path`, which is not there. */
  const offer = (view: EditorView, at: number, path: string, focus: boolean) => {
    shown?.close();
    const name = pageName({ path });
    shown = card(
      view,
      () => at,
      'link-offer',
      (close) => (
        <button
          type="button"
          autoFocus={focus}
          aria-label={t(`${name} を作成`, `Create ${name}`)}
          title={path}
          onClick={() => {
            close();
            create(path);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' && event.key !== 'Tab') return;
            event.preventDefault();
            close(true);
          }}
        >
          <Icon name="plus" size={14} />
          {t('作成', 'Create')}
        </button>
      ),
    );
  };
  /**
   * Goes where the link at `at` leads, or offers the note that is not there; without
   * `go` it only offers. Whether it was a link to anything.
   */
  const press = (
    view: EditorView,
    at: number,
    { href, wiki }: { href?: string; wiki?: string },
    go: boolean,
    focus = false,
  ) => {
    const known = mentions();
    const mention = wiki === undefined ? known?.link(href!) : wikiMention(known, wiki);
    const target = known && href !== undefined ? resolveNoteLink(known.from, href) : undefined;
    const path = mention?.path ?? (target?.kind === 'internal' ? target.path : undefined);
    if (mention?.missing && path && /\.md$/i.test(path)) offer(view, at, path, focus);
    else if (go && href !== undefined) follow(href);
    else if (go && known && path) follow(linkTo(known.from, path));
    else return false;
    return true;
  };
  return {
    press,
    plugin: new Plugin({
      view: () => ({
        update: () => {
          if (shown?.stale()) shown.close();
        },
        destroy: () => shown?.close(),
      }),
      props: {
        // Ahead of the editor's keymaps, which have a use of their own for ⌘/Ctrl+Enter.
        handleDOMEvents: {
          keydown: (view, event) => {
            if (event.key === 'Escape') shown?.close();
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.shiftKey)
              return false;
            flushSelection(view);
            const link = linkAt(view);
            if (!link || !press(view, view.state.selection.head, link, true, true)) return false;
            event.preventDefault();
            return true;
          },
        },
      },
    }),
  };
};
