import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { undoOf } from './own-undo';

/*
 * A list at the caret, opened by typing a trigger (`/`, `:`, `[[`) and filtered by
 * what is typed after it. The focus stays in the text: ↑↓ choose, Enter or Tab take
 * the row, Esc closes. It is a listbox the text points at (aria-activedescendant).
 */

export interface Suggestion {
  key: string;
  name: string;
  icon?: ReactNode;
  /** A quiet word at the row's end: the Markdown that does the same. */
  hint?: string;
  /** A hairline parts rows of different groups. */
  group?: string | number;
}

export interface SuggestOptions<T extends Suggestion> {
  /** The list's accessible name. */
  label: string;
  /** For a list that wants its own measure. */
  className?: string;
  /**
   * Matched against the line up to the cursor, so it ends in `$`. What it matches is
   * what choosing replaces, and its first group is the query. In the line a line
   * break reads as `\n` and any other inline piece or image as `\ufffc`.
   */
  trigger: RegExp;
  /** Which places it opens in; code never is one. */
  allowed?: (state: EditorState) => boolean;
  items: (query: string) => readonly T[] | Promise<readonly T[]>;
  /** A quiet line under the rows last given, for what they leave out. */
  foot?: () => string | undefined;
  /** `from` to `to` is the typed trigger and query. */
  choose: (item: T, view: EditorView, range: { from: number; to: number }) => void;
}

/** A query longer than this is writing, not looking for a row. */
const longest = 40;

interface Open {
  from: number;
  /** Opened by a button, with no trigger typed. */
  bare: boolean;
}
interface State {
  open: Open | null;
  /** Where Esc closed the list: the trigger there opens it no more. */
  dismissed: number | null;
}
type Meta = { bare: number } | 'dismiss' | 'close';

/** The line up to the cursor, one character for each place in it; none in code or for a selection. */
function lineBefore({ selection }: EditorState) {
  if (!(selection instanceof TextSelection) || !selection.empty) return undefined;
  const { $head } = selection;
  if ($head.parent.type.spec.code || $head.marks().some((mark) => mark.type.spec.code))
    return undefined;
  return $head.parent.textBetween(0, $head.parentOffset, undefined, (leaf) =>
    leaf.type.name === 'hardbreak' ? '\n' : '\ufffc',
  );
}

/** Whether a transaction is the person writing: not a paste, an undo or another version coming in. */
function typed(tr: Transaction, before: EditorState, after: EditorState) {
  return (
    tr.docChanged &&
    !undoOf(tr) &&
    tr.getMeta('addToHistory') !== false &&
    !tr.getMeta('paste') &&
    !['paste', 'cut', 'drop'].includes(tr.getMeta('uiEvent')) &&
    after.selection.head > tr.mapping.map(before.selection.head, -1)
  );
}

let lists = 0;

export function suggestions<T extends Suggestion>(options: SuggestOptions<T>) {
  const key = new PluginKey<State>('irori-suggest');

  const found = (state: EditorState) => {
    const line = lineBefore(state);
    const match = line === undefined ? null : options.trigger.exec(line);
    return match && (!options.allowed || options.allowed(state))
      ? { from: state.selection.head - match[0].length, query: match[1] ?? '' }
      : undefined;
  };
  /** The query of an open list, or undefined when the cursor has left it. */
  const queryOf = (state: EditorState, open: Open) => {
    if (!open.bare) {
      const match = found(state);
      return match?.from === open.from ? match.query : undefined;
    }
    const line = lineBefore(state);
    const { $head } = state.selection;
    if (line === undefined || open.from < $head.start() || open.from > $head.pos) return undefined;
    const query = line.slice(open.from - $head.start());
    return query.length <= longest && !query.includes('\n') ? query : undefined;
  };

  const plugin: Plugin<State> = new Plugin<State>({
    key,
    state: {
      init: () => ({ open: null, dismissed: null }),
      apply(tr, value, before, after) {
        const meta = tr.getMeta(key) as Meta | undefined;
        if (meta === 'close') return { open: null, dismissed: value.dismissed };
        if (meta === 'dismiss') return { open: null, dismissed: value.open?.from ?? null };
        if (meta) return { open: { from: meta.bare, bare: true }, dismissed: null };
        let { open, dismissed } = value;
        if (dismissed !== null) {
          const mapped = tr.mapping.mapResult(dismissed, 1);
          dismissed = mapped.deletedAfter ? null : mapped.pos;
        }
        if (open) {
          open = { ...open, from: tr.mapping.map(open.from, -1) };
          if (queryOf(after, open) === undefined) open = null;
        } else if (typed(tr, before, after)) {
          const match = found(after);
          if (match && match.from !== dismissed) open = { from: match.from, bare: false };
        }
        return { open, dismissed };
      },
    },
    view: (view) => new ListView(view),
    props: {
      handleDOMEvents: {
        // Ahead of the editor's keymaps, which would take Enter and Tab for the text.
        keydown: (view, event) => shown.get(view)?.key(event) ?? false,
        blur: (view) => {
          shown.get(view)?.blurred();
          return false;
        },
      },
    },
  });
  const shown = new WeakMap<EditorView, ListView>();

  class ListView {
    private readonly id = `suggest-${++lists}`;
    private host?: HTMLDivElement;
    private root?: Root;
    private query?: string;
    private rows: readonly T[] = [];
    private index = 0;
    /** Counts queries, so the rows of an earlier one that arrive late are dropped. */
    private asked = 0;
    private visible = false;

    constructor(private view: EditorView) {
      shown.set(view, this);
    }

    update() {
      const { open } = key.getState(this.view.state)!;
      const query = open && this.view.editable ? queryOf(this.view.state, open) : undefined;
      if (query === undefined) return this.hide();
      if (query === this.query) return this.draw();
      this.query = query;
      const asked = ++this.asked;
      const take = (rows: readonly T[]) => {
        if (asked !== this.asked) return;
        this.rows = rows;
        this.index = 0;
        this.draw();
      };
      const rows = options.items(query);
      if (rows instanceof Promise) void rows.then(take, () => take([]));
      else take(rows);
    }

    key(event: KeyboardEvent) {
      // An input method's keys are its own: Enter there settles the word.
      if (!this.visible || event.isComposing || event.keyCode === 229) return false;
      if (event.ctrlKey || event.metaKey || event.altKey) return false;
      const count = this.rows.length;
      if (event.key === 'ArrowDown') this.point((this.index + 1) % count);
      else if (event.key === 'ArrowUp') this.point((this.index + count - 1) % count);
      else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey)
        this.take(this.index);
      else if (event.key === 'Escape') {
        this.view.dispatch(this.view.state.tr.setMeta(key, 'dismiss' satisfies Meta));
        event.stopPropagation();
      } else return false;
      event.preventDefault();
      return true;
    }

    blurred() {
      setTimeout(() => {
        if (this.visible && !this.view.hasFocus())
          this.view.dispatch(this.view.state.tr.setMeta(key, 'close' satisfies Meta));
      });
    }

    private point(index: number) {
      if (index === this.index) return;
      this.index = index;
      this.draw();
    }

    private take(index: number) {
      const item = this.rows[index];
      const { open } = key.getState(this.view.state)!;
      if (!item || !open) return;
      const range = { from: open.from, to: this.view.state.selection.head };
      this.view.dispatch(this.view.state.tr.setMeta(key, 'close' satisfies Meta));
      options.choose(item, this.view, range);
    }

    private draw = () => {
      const { open } = key.getState(this.view.state)!;
      if (!open || !this.rows.length) return this.hide(false);
      if (!this.host) {
        this.host = document.createElement('div');
        this.host.className = `suggest ${options.className ?? ''}`.trim();
        this.host.popover = 'manual';
        this.root = createRoot(this.host);
      }
      if (!this.visible) {
        this.view.dom.parentElement!.append(this.host);
        this.host.showPopover();
        window.addEventListener('scroll', this.moved, true);
        window.addEventListener('resize', this.moved);
        this.visible = true;
      }
      this.view.dom.setAttribute('aria-controls', this.id);
      this.view.dom.setAttribute('aria-activedescendant', `${this.id}-${this.index}`);
      this.root!.render(
        <List
          id={this.id}
          label={options.label}
          host={this.host}
          anchor={this.view.coordsAtPos(open.from)}
          rows={this.rows}
          foot={options.foot?.()}
          index={this.index}
          point={(index) => this.point(index)}
          take={(index) => this.take(index)}
        />,
      );
    };

    private moved = (event: Event) => {
      if (!this.host?.contains(event.target as Node)) this.draw();
    };

    /** `forget` also drops the query, so it is asked again when the list opens. */
    private hide(forget = true) {
      if (forget) {
        this.query = undefined;
        this.asked++;
        this.rows = [];
        this.index = 0;
      }
      if (!this.visible) return;
      this.visible = false;
      window.removeEventListener('scroll', this.moved, true);
      window.removeEventListener('resize', this.moved);
      this.view.dom.removeAttribute('aria-controls');
      this.view.dom.removeAttribute('aria-activedescendant');
      this.host!.hidePopover();
      this.host!.remove();
    }

    destroy() {
      this.hide();
      shown.delete(this.view);
      const root = this.root;
      // React may be rendering; unmount after it.
      if (root) queueMicrotask(() => root.unmount());
    }
  }

  return {
    plugin,
    /** Opens the list at the cursor with no trigger typed, as a button beside the text does. */
    open(view: EditorView) {
      view.focus();
      view.dispatch(view.state.tr.setMeta(key, { bare: view.state.selection.head } satisfies Meta));
    },
  };
}

function List({
  id,
  label,
  host,
  anchor,
  rows,
  foot,
  index,
  point,
  take,
}: {
  id: string;
  label: string;
  host: HTMLElement;
  anchor: { left: number; top: number; bottom: number };
  rows: readonly Suggestion[];
  foot?: string;
  index: number;
  point: (index: number) => void;
  take: (index: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Below the caret, or above it where the window has more room there; never past an edge.
  useLayoutEffect(() => {
    const box = list.current!;
    const height = Math.min(box.scrollHeight + 2, 340);
    const under = host.offsetHeight - box.offsetHeight;
    const below = innerHeight - anchor.bottom - 14 - under;
    const above = anchor.top - 14 - under;
    const up = below < height && above > below;
    const left = Math.min(anchor.left - 8, innerWidth - host.offsetWidth - 8);
    host.style.left = `${Math.max(8, left)}px`;
    host.style.top = up ? 'auto' : `${anchor.bottom + 6}px`;
    host.style.bottom = up ? `${innerHeight - anchor.top + 6}px` : 'auto';
    box.style.maxHeight = `${Math.min(height, up ? above : below)}px`;
  });
  useLayoutEffect(() => {
    const box = list.current!;
    const row = box.children[index] as HTMLElement | undefined;
    if (!row) return;
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
  }, [index, rows]);
  return (
    <>
      <div
        ref={list}
        id={id}
        className="suggest-list"
        role="listbox"
        aria-label={label}
        // The focus stays in the text.
        onMouseDown={(event) => event.preventDefault()}
      >
        {rows.map((row, at) => (
          <div
            key={row.key}
            id={`${id}-${at}`}
            role="option"
            aria-label={row.name}
            aria-selected={at === index}
            className={at && row.group !== rows[at - 1].group ? 'suggest-parted' : undefined}
            // Only a pointer that moves chooses: one resting where the list opens does not.
            onMouseMove={() => point(at)}
            onClick={() => take(at)}
          >
            <span className="suggest-icon" aria-hidden="true">
              {row.icon}
            </span>
            <span className="suggest-name">{row.name}</span>
            {row.hint && (
              <span className="suggest-hint" aria-hidden="true">
                {row.hint}
              </span>
            )}
          </div>
        ))}
      </div>
      {foot && <p className="suggest-foot">{foot}</p>}
    </>
  );
}
