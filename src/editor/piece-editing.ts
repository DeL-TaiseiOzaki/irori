import { closeHistory } from '@milkdown/kit/prose/history';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Selection,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { AddMarkStep, Mapping, RemoveMarkStep, ReplaceStep } from '@milkdown/kit/prose/transform';
import type { Node } from '@milkdown/kit/prose/model';
import { $inputRule, $prose } from '@milkdown/kit/utils';
import { formulaOf } from '../domain/formula';
import { flushSelection } from './flush-selection';
import { undoOf } from './own-undo';
import { readPiece, typedPieces } from './pieces';
import { pieceText } from './preservation';

/*
 * Pieces (pieces.ts) are edited as Notion edits a mention: typed text becomes one
 * when it closes, and a double click opens it as its text again. Nothing here
 * changes what is saved; a piece is written back as the text it stands for.
 */

/** A paragraph's pieces as typed: text written as a piece becomes one, unless the cursor is inside it. */
function piecesTyped(state: EditorState, positions: number[]) {
  const type = state.schema.nodes.irori_inline;
  const { head } = state.selection;
  const found: Array<{ from: number; to: number; value: string }> = [];
  const seen = new Set<number>();
  for (const at of positions) {
    const $at = state.doc.resolve(Math.min(Math.max(at, 0), state.doc.content.size));
    const block = $at.parent;
    const start = $at.start();
    // A toggle's title holds text alone.
    if (!block.isTextblock || !block.type.contentMatch.matchType(type) || seen.has(start)) continue;
    if (block.type.spec.code) continue;
    seen.add(start);
    // A callout marker is a piece only where a callout opens: a quote's first text.
    const quote = $at.depth > 1 ? $at.node($at.depth - 1) : undefined;
    const opensQuote = quote?.type.name === 'blockquote' && quote.firstChild === block;
    block.forEach((child, offset) => {
      if (!child.isText || child.marks.some((mark) => mark.type.spec.code)) return;
      for (const match of child.text!.matchAll(typedPieces)) {
        if (match[0].startsWith('[!') && !(opensQuote && offset + match.index === 0)) continue;
        const from = start + offset + match.index;
        const to = from + match[0].length;
        if (head > from && head < to) continue;
        found.push({ from, to, value: match[0] });
      }
    });
  }
  if (!found.length) return null;
  const tr = state.tr;
  for (const { from, to, value } of found.sort((a, b) => b.from - a.from))
    tr.replaceWith(from, to, type.create({ value }));
  return tr;
}

/** The ranges these transactions made inline code (`AddMarkStep`), or no longer that. */
function codeRanges(
  transactions: readonly Transaction[],
  kind: typeof AddMarkStep | typeof RemoveMarkStep,
) {
  const maps = transactions.flatMap((tr) => tr.mapping.maps);
  return transactions
    .flatMap((tr) => tr.steps)
    .flatMap((step, index) => {
      if (!(step instanceof kind) || !step.mark.type.spec.code) return [];
      const after = new Mapping(maps.slice(index + 1));
      return [{ from: after.map(step.from, 1), to: after.map(step.to, -1) }];
    });
}

/** Inline code holds text: a piece or an image in what was made code becomes the text it stands for. */
export function piecesCoded(state: EditorState, transactions: readonly Transaction[]) {
  const found = new Map<number, Node>();
  for (const { from, to } of codeRanges(transactions, AddMarkStep))
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.isInline && !node.isText && node.marks.some((mark) => mark.type.spec.code))
        found.set(pos, node);
    });
  if (!found.size) return null;
  const tr = state.tr;
  for (const [pos, node] of [...found].sort(([a], [b]) => b - a)) {
    const text = pieceText(node, !!state.doc.resolve(pos).node(-1).type.spec.tableRole);
    if (text) tr.replaceWith(pos, pos + node.nodeSize, state.schema.text(text, node.marks));
    // A line break stays one, between two pieces of code.
    else for (const mark of node.marks) if (mark.type.spec.code) tr.removeNodeMark(pos, mark);
  }
  return tr;
}

/**
 * A code block holds text: a line that became one, or became part of one, keeps what its pieces,
 * images and line breaks stand for. ProseMirror takes each of them out before the line changes,
 * whatever asked for it. `before` is where the cursor was: it stays on its side of them.
 */
export function linesCoded(
  state: EditorState,
  transactions: readonly Transaction[],
  before: Selection,
) {
  const maps = transactions.flatMap((tr) => tr.mapping.maps);
  const lost = transactions
    .flatMap((tr) => tr.steps.map((step, index) => ({ step, doc: tr.docs[index] })))
    .flatMap(({ step, doc }, index) => {
      if (!(step instanceof ReplaceStep) || step.slice.size) return [];
      const { nodeAfter: node } = doc.resolve(step.from);
      if (!node?.isInline || node.isText || step.to !== step.from + node.nodeSize) return [];
      const at = new Mapping(maps.slice(index + 1)).map(step.from);
      if (!state.doc.resolve(at).parent.type.spec.code) return [];
      const earlier = new Mapping(maps.slice(0, index));
      const follows = (pos: number) => earlier.map(pos) >= step.to;
      return [{ at, text: pieceText(node) ?? '\n', follows }];
    })
    // The last one first; those that stood side by side were taken out in that order already.
    .sort((a, b) => b.at - a.at);
  if (!lost.length) return null;
  const tr = state.tr;
  for (const { at, text } of lost) tr.insert(at, state.schema.text(text));
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return tr;
  const moved = (pos: number, was: number) =>
    lost.reduce(
      (to, { at, text, follows }) =>
        at < pos || (at === pos && follows(was)) ? to + text.length : to,
      pos,
    );
  return tr.setSelection(
    TextSelection.create(
      tr.doc,
      moved(selection.anchor, before.anchor),
      moved(selection.head, before.head),
    ),
  );
}

/**
 * `!` typed right before a wiki link makes the link the embed the note would be read as,
 * with the cursor still before it. Undo gives the link back; Backspace right after it, the
 * `!` as a character, which is written `\!` (writing.ts). So is one that comes to stand
 * there in any other way.
 */
export const embedTyped = new InputRule(
  /(?<!\\)!$/,
  (state, _match, start, end) => {
    const { doc, selection } = state;
    // The `!` alone was typed, or an input method has just put it there.
    if (start !== selection.from && doc.textBetween(start, end) !== '!') return null;
    const link = doc.resolve(end).nodeAfter;
    const value = String(link?.attrs.value ?? '');
    if (link?.type.name !== 'irori_inline' || !value.startsWith('[[')) return null;
    const embed = link.type.create({ value: `!${value}` }, null, link.marks);
    // An undo step of its own: the words typed just before stay.
    return closeHistory(state.tr.replaceWith(end, end + link.nodeSize, embed).delete(start, end));
  },
  { inCodeMark: false },
);
export const embedTyping = $inputRule(() => embedTyped);

const typingKey = new PluginKey('irori-piece-typing');
export const pieceTyping = $prose(
  () =>
    new Plugin({
      key: typingKey,
      appendTransaction: (transactions, before, state) => {
        if (!transactions.some((tr) => tr.docChanged || tr.selectionSet)) return null;
        // Undo and redo restore what was there; closing a piece again would undo the undo.
        if (transactions.some(undoOf)) return null;
        const coded =
          linesCoded(state, transactions, before.selection) ?? piecesCoded(state, transactions);
        if (coded) return coded;
        // The paragraph the cursor was in and the one it is in now: one being left
        // has its pieces closed, one being typed in gains them as they close. So
        // does what is inline code no longer.
        let left = before.selection.head;
        for (const tr of transactions) left = tr.mapping.map(left);
        const lines = [left, state.selection.head];
        for (const { from, to } of codeRanges(transactions, RemoveMarkStep))
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.isTextblock) lines.push(pos + 1);
          });
        return piecesTyped(state, lines);
      },
      props: {
        // Between two pieces Milkdown writes what is typed itself, past the rules for typing.
        handleKeyPress: (view, { key }) => {
          if (key !== '!') return false;
          flushSelection(view);
          const { $cursor } = view.state.selection as TextSelection;
          if (!$cursor) return false;
          const { pos } = $cursor;
          const write = () => view.state.tr.insertText(key, pos);
          return !!view.someProp('handleTextInput', (typed) => typed(view, pos, pos, key, write));
        },
        handleDoubleClickOn: (view, _pos, node, nodePos, _event, direct) => {
          if (!direct || node.type.name !== 'irori_inline') return false;
          const value = String(node.attrs.value);
          // A `<br>` or an escaped character is no text to edit; it stays what it shows.
          // A formula drawn opens its own box (math.tsx).
          const { kind } = readPiece(value);
          if (kind === 'break' || kind === 'character') return false;
          if (kind === 'math' && formulaOf(value) !== undefined) return false;
          const tr = view.state.tr.replaceWith(
            nodePos,
            nodePos + node.nodeSize,
            view.state.schema.text(value),
          );
          // The cursor stands inside the text, so it stays text while it is edited.
          tr.setSelection(TextSelection.create(tr.doc, nodePos + value.length - 1));
          view.dispatch(tr);
          return true;
        },
      },
    }),
);
