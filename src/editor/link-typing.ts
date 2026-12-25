import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import type { MarkType, Node, ResolvedPos } from '@milkdown/kit/prose/model';
import {
  Plugin,
  type EditorState,
  type TextSelection,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { $inputRule, $prose } from '@milkdown/kit/utils';

/**
 * A Markdown link as typed, `[text](target)`, up to its closing parenthesis. Not
 * after `!`, which writes an image, or `\`, which escapes the bracket; `[^name]` is
 * a footnote mark, and a piece (`\ufffc` in the typed text) stays one.
 */
export const typedLink = /(?<![!\\])\[(?!\^)([^[\]\ufffc]+)\]\(([^()\s<>\ufffc]+)\)$/;

/** The typed link's text, linked to its target; the next letter typed is plain again. */
export function linkTyped(
  state: EditorState,
  match: RegExpMatchArray,
  start: number,
  end: number,
  link: MarkType,
) {
  const [, label, href] = match;
  if (!state.doc.resolve(start).parent.type.allowsMarkType(link)) return null;
  const tr = state.tr.insertText(label, start, end);
  tr.addMark(start, start + label.length, link.create({ href }));
  return tr.removeStoredMark(link);
}

/** The link at a place, from its first letter to its last. */
function linkAt($pos: ResolvedPos, type: MarkType) {
  const { parent, nodeBefore, nodeAfter } = $pos;
  const [before, after] = [nodeBefore, nodeAfter].map((node) => node && type.isInSet(node.marks));
  const link = after || before;
  if (!link) return undefined;
  let first = after ? $pos.index() : $pos.index() - 1;
  let last = first + 1;
  while (first > 0 && link.isInSet(parent.child(first - 1).marks)) first--;
  while (last < parent.childCount && link.isInSet(parent.child(last).marks)) last++;
  const [from, to] = [$pos.posAtIndex(first), $pos.posAtIndex(last)];
  return { link, from, to, text: $pos.doc.textBetween(from, to) };
}

/** What Markdown puts before the text of an address that links to itself. */
const leads = ['', 'http://', 'mailto:'];

/**
 * An address that links to itself opens what it says after it is corrected too. One that
 * an outside version or an input method changes is left alone.
 */
function addressEdited(
  transactions: readonly Transaction[],
  before: EditorState,
  state: EditorState,
  type: MarkType,
) {
  const was = linkAt(before.selection.$from, type);
  const lead = leads.find((it) => was && it + was.text === was.link.attrs.href);
  if (!was || lead === undefined) return undefined;
  if (transactions.some((tr) => tr.getMeta('addToHistory') === false)) return undefined;
  const [$from, $to] = [was.from, was.to].map((at, end) =>
    state.doc.resolve(transactions.reduce((to, tr) => tr.mapping.map(to, end || -1), at)),
  );
  const now = $from.sameParent($to) && linkAt($from, type);
  if (!now || !now.link.eq(was.link) || now.text === was.text) return undefined;
  const href = lead + now.text;
  if (!/^[a-z][a-z\d+.-]*:\S*$/i.test(href)) return undefined;
  return state.tr.addMark(now.from, now.to, type.create({ ...was.link.attrs, href }));
}

/**
 * A caret that comes to a link's edge stands outside the link: what is written there is
 * not its name. An edit of the name goes on with it, and so does an arrow key's step into
 * the link, which moves nothing.
 */
export const linkEdges = (type: MarkType) =>
  new Plugin({
    appendTransaction: (transactions, before, state) => {
      // An input method's own steps through what it is composing.
      if (transactions.some((tr) => tr.getMeta('composition'))) return null;
      const edited = addressEdited(transactions, before, state, type);
      const { $cursor } = state.selection as TextSelection;
      const link = $cursor && type.isInSet(state.storedMarks ?? $cursor.marks());
      const linked = (node: Node | null) => !!link && !!node && link.isInSet(node.marks);
      if (!link || (linked($cursor.nodeBefore) && linked($cursor.nodeAfter))) return edited;
      const { $from, empty } = before.selection;
      const goesOn = state.doc.eq(before.doc)
        ? state.selection.eq(before.selection)
        : linked($from.nodeAfter) || (empty && linked($from.nodeBefore));
      return goesOn ? edited : (edited ?? state.tr).removeStoredMark(type);
    },
  });

/**
 * Typing the link syntax the docs teach makes a link, as `**bold**` makes bold;
 * otherwise the note would save it as escaped text. Backspace right after it, or
 * undo, gives the typed text back.
 */
export const linkTyping = [
  $inputRule(
    (ctx) =>
      new InputRule(
        typedLink,
        (state, match, start, end) => linkTyped(state, match, start, end, linkSchema.type(ctx)),
        { inCodeMark: false },
      ),
  ),
  $prose((ctx) => linkEdges(linkSchema.type(ctx))),
];
