import {
  Plugin,
  PluginKey,
  Selection,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import type { Node } from '@milkdown/kit/prose/model';
import { $prose } from '@milkdown/kit/utils';
import { calloutAt } from './callout-node';

/*
 * A toggle, and a callout marked `-` or `+`, folds. The file says which way a note
 * opens; folding and opening on the page writes nothing. What the person goes to
 * (the cursor, a search, a comment's passage) opens what holds it.
 */

/** How the block at `pos` folds: closed as written, and the place where what it hides begins. */
export function foldable(node: Node, pos: number): { closed: boolean; from: number } | undefined {
  if (node.type.name === 'toggle')
    return {
      closed: !/^<details\s+open\b/.test(String(node.attrs.head ?? '')),
      from: pos + 1 + node.child(0).nodeSize,
    };
  const callout = calloutAt(node, pos);
  if (!callout?.fold) return undefined;
  return { closed: callout.fold === '-', from: callout.titleEnd };
}

/** Blocks folded or opened on the page, by where they stand. */
type State = { chosen: Map<number, boolean>; decorations: DecorationSet };
type Meta = { pos: number; folded: boolean } | { chosen: State['chosen'] };
const key = new PluginKey<State>('irori-folding');

/** Whether a transaction folds or opens a block. */
export const foldChanged = (tr: Transaction) => !!tr.getMeta(key);

export const isFolded = (state: EditorState, pos: number) =>
  key.getState(state)?.chosen.get(pos) ?? !!foldable(state.doc.nodeAt(pos)!, pos)?.closed;

function decorate(doc: Node, chosen: Map<number, boolean>) {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    const fold = foldable(node, pos);
    if (!fold || !(chosen.get(pos) ?? fold.closed)) return !node.isTextblock;
    found.push(Decoration.node(pos, pos + node.nodeSize, { class: 'folded' }));
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      const end = start + child.nodeSize;
      if (start >= fold.from) found.push(Decoration.node(start, end, { class: 'fold-hidden' }));
      else if (end - 1 > fold.from)
        found.push(Decoration.inline(fold.from, end - 1, { class: 'fold-hidden' }));
    });
    return true;
  });
  return DecorationSet.create(doc, found);
}

/** The folded blocks that hide a place. */
function hiding(state: EditorState, at: number) {
  const $at = state.doc.resolve(at);
  const found: number[] = [];
  for (let depth = 1; depth <= $at.depth; depth++) {
    const pos = $at.before(depth);
    const fold = foldable($at.node(depth), pos);
    if (fold && at > fold.from && isFolded(state, pos)) found.push(pos);
  }
  return found;
}

export function toggleFold(view: EditorView, pos: number) {
  const node = view.state.doc.nodeAt(pos)!;
  const { from } = foldable(node, pos)!;
  const folded = !isFolded(view.state, pos);
  const tr = view.state.tr.setMeta(key, { pos, folded } satisfies Meta);
  // A cursor in what folds away would open it again: it goes to the line that stays.
  const { head } = view.state.selection;
  if (folded && head > from && head < pos + node.nodeSize)
    tr.setSelection(Selection.near(tr.doc.resolve(from), -1));
  view.dispatch(tr);
}

/** Shows the block at `pos` open, whatever it says: one just made. */
export const openFold = (tr: Transaction, pos: number) =>
  tr.setMeta(key, { pos, folded: false } satisfies Meta);

/** Opens what hides a place, as before it is shown. */
export function unfoldAt(view: EditorView, at: number) {
  for (const pos of hiding(view.state, at))
    view.dispatch(view.state.tr.setMeta(key, { pos, folded: false } satisfies Meta));
}

/** What was folded or opened on a page, by each block's first line and which of its kind it is. */
export type Folds = Map<string, boolean>;

/** Every block that folds, by a name that holds while the note changes around it. */
function named(doc: Node) {
  const found = new Map<string, number>();
  const seen = new Map<string, number>();
  doc.descendants((node, pos) => {
    if (node.isTextblock) return false;
    if (!foldable(node, pos)) return true;
    const line = `${node.type.name} ${node.child(0).textContent}`;
    const count = seen.get(line) ?? 0;
    seen.set(line, count + 1);
    found.set(`${count} ${line}`, pos);
    return true;
  });
  return found;
}

/** What to open the note with again in this session (positions.ts). */
export function foldsOf(state: EditorState): Folds {
  const { chosen } = key.getState(state)!;
  return new Map(
    [...named(state.doc)].flatMap(([name, pos]) =>
      chosen.has(pos) ? [[name, chosen.get(pos)!] as const] : [],
    ),
  );
}
export function foldAgain(view: EditorView, folds: Folds) {
  const chosen = new Map(
    [...named(view.state.doc)].flatMap(([name, pos]) =>
      folds.has(name) ? [[pos, folds.get(name)!] as const] : [],
    ),
  );
  if (chosen.size) view.dispatch(view.state.tr.setMeta(key, { chosen } satisfies Meta));
}

export const folding = $prose(
  () =>
    new Plugin<State>({
      key,
      state: {
        init: (_, state) => ({ chosen: new Map(), decorations: decorate(state.doc, new Map()) }),
        apply(tr, value) {
          const meta = tr.getMeta(key) as Meta | undefined;
          if (!tr.docChanged && !meta) return value;
          let { chosen } = value;
          if (tr.docChanged)
            chosen = new Map(
              [...chosen].flatMap(([pos, folded]) => {
                const mapped = tr.mapping.mapResult(pos, 1);
                return mapped.deletedAfter ? [] : [[mapped.pos, folded] as const];
              }),
            );
          if (meta)
            chosen = 'chosen' in meta ? meta.chosen : new Map(chosen).set(meta.pos, meta.folded);
          return { chosen, decorations: decorate(tr.doc, chosen) };
        },
      },
      appendTransaction: (transactions, _before, state) => {
        if (!transactions.some((tr) => tr.selectionSet)) return null;
        const { anchor, head } = state.selection;
        const [pos] = [...hiding(state, head), ...hiding(state, anchor)];
        return pos === undefined
          ? null
          : state.tr.setMeta(key, { pos, folded: false } satisfies Meta);
      },
      props: { decorations: (state) => key.getState(state)?.decorations },
    }),
);
