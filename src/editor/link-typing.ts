import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import type { MarkType } from '@milkdown/kit/prose/model';
import type { EditorState } from '@milkdown/kit/prose/state';
import { $inputRule } from '@milkdown/kit/utils';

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
 * Typing the link syntax the docs teach makes a link, as `**bold**` makes bold;
 * otherwise the note would save it as escaped text. Backspace right after it, or
 * undo, gives the typed text back.
 */
export const linkTyping = $inputRule(
  (ctx) =>
    new InputRule(
      typedLink,
      (state, match, start, end) => linkTyped(state, match, start, end, linkSchema.type(ctx)),
      { inCodeMark: false },
    ),
);
