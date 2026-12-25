import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { editorViewCtx } from '@milkdown/kit/core';
import { sanitizeLinkHref } from '@milkdown/kit/preset/commonmark';
import { Plugin } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { linkTooltipAPI, linkTooltipState } from '@milkdown/kit/component/link-tooltip';
import type { Ctx } from '@milkdown/kit/ctx';
import { Icon } from '../app/Icon';
import { t } from '../domain/i18n';
import { linkTo, resolveNoteLink } from '../domain/note-links';
import { pageName, pickPages } from '../domain/note-pages';
import type { Mentions } from './page-mentions';
import { suggestions, type Suggestion } from './suggest';

/*
 * Links between pages (ADR 104): `[[` picks a page at the caret, the link box of the
 * selection toolbar picks with the same rows, and a link to a page that is not there
 * offers to make it. What is written is an ordinary relative Markdown link (ADR 015).
 */

interface Row extends Suggestion {
  path: string;
}

/** The pages a query names, as rows. */
function rows(mentions: Mentions, query: string): Row[] {
  return pickPages(mentions.pages, query, mentions.from).map((page) => ({
    key: page.path,
    path: page.path,
    name: pageName(page),
    icon: page.icon ? page.icon : <Icon name="file" size={14} />,
    hint: page.path.split('/').slice(0, -1).join('/'),
  }));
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

/** A small card at a place in the text, gone with Escape, a press elsewhere or an edit. */
function card(
  view: EditorView,
  at: number,
  className: string,
  content: (close: (refocus?: boolean) => void) => ReactNode,
  closed: () => void = () => {},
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
    if (!host.contains(event.target as Node)) close();
  };
  // Below the place, or above it where the window has more room there; never past an edge.
  const place = () => {
    if (!open || view.isDestroyed || at > view.state.doc.content.size) return;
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
  root.render(content(close));
  return { close, stale: () => !view.state.doc.eq(doc) };
}

/** An address or a path typed as it is, which Enter takes before any page. */
const address = /^([a-z][a-z0-9+.-]*:|[#./])/i;

function LinkBox({
  mentions,
  value,
  apply,
  close,
}: {
  mentions: Mentions | undefined;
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
    const box = card(
      view,
      from,
      'link-box',
      (close) => (
        <LinkBox
          mentions={mentions()}
          value={value}
          close={() => close(true)}
          apply={(href, name) => {
            const stale = box.stale();
            close(true);
            const safe = sanitizeLinkHref(href);
            if (stale || !safe) return;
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
      () => mode('preview'),
    );
  };
  ctx.update(linkTooltipAPI.key, (api) => ({
    ...api,
    addLink: (from, to) => open(from, to, ''),
    editLink: (mark, from, to) => open(from, to, String(mark.attrs.href)),
  }));
};

/** The link the text at `from`–`to` is, if it is one. */
function linkIn(view: EditorView, position: number) {
  const $at = view.state.doc.resolve(position);
  return linkSchemaOf(view).isInSet($at.marks())?.attrs.href as string | undefined;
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
  /** Offers the page `href` names, if it is a note that is not there. */
  const offer = (view: EditorView, at: number, href: string, focus: boolean) => {
    const known = mentions();
    if (!known?.link(href)?.missing) return false;
    const target = resolveNoteLink(known.from, href);
    if (target.kind !== 'internal' || !/\.md$/i.test(target.path)) return false;
    shown?.close();
    const name = target.path.split('/').at(-1)!.replace(/\.md$/i, '');
    shown = card(view, at, 'link-offer', (close) => (
      <button
        type="button"
        autoFocus={focus}
        aria-label={t(`${name} を作成`, `Create ${name}`)}
        title={target.path}
        onClick={() => {
          close();
          create(target.path);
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
    ));
    return true;
  };
  return {
    offer,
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
            const { head, empty } = view.state.selection;
            const href = empty ? linkIn(view, head) : undefined;
            if (href === undefined) return false;
            event.preventDefault();
            if (!offer(view, head, href, true)) follow(href);
            return true;
          },
        },
      },
    }),
  };
};
