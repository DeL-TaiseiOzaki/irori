import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import type { MarkType, Node } from '@milkdown/kit/prose/model';
import { Plugin, type EditorState, type TextSelection } from '@milkdown/kit/prose/state';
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

/**
 * A caret that comes to a link's edge stands outside the link: what is written there is
 * not its name. An edit of the name goes on with it, and so does an arrow key's step into
 * the link, which moves nothing.
 */
export const linkEdges = (type: MarkType) =>
  new Plugin({
    appendTransaction: (transactions, before, state) => {
      const { $cursor } = state.selection as TextSelection;
      const link = $cursor && type.isInSet(state.storedMarks ?? $cursor.marks());
      const linked = (node: Node | null) => !!link && !!node && link.isInSet(node.marks);
      if (!link || (linked($cursor.nodeBefore) && linked($cursor.nodeAfter))) return null;
      // An input method's own steps through what it is composing.
      if (transactions.some((tr) => tr.getMeta('composition'))) return null;
      const { $from, empty } = before.selection;
      const goesOn = state.doc.eq(before.doc)
        ? state.selection.eq(before.selection)
        : linked($from.nodeAfter) || (empty && linked($from.nodeBefore));
      return goesOn ? null : state.tr.removeStoredMark(link);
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
