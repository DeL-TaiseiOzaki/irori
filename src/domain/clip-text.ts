/** Splits text as a reader sees it where the runtime can, and else by code point. */
const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined;

function* characters(text: string): Generator<string> {
  if (segmenter) for (const { segment } of segmenter.segment(text)) yield segment;
  else yield* text;
}

/**
 * The start of `text`, at most `limit` UTF-16 units long, cut between characters:
 * an emoji, a letter and its marks, or a surrogate pair is never split in two.
 */
export function clipStart(text: string, limit: number) {
  if (text.length <= limit) return text;
  let length = 0;
  for (const character of characters(text)) {
    if (length + character.length > limit) break;
    length += character.length;
  }
  return text.slice(0, length);
}

/** The end of `text`, at most `limit` UTF-16 units long, cut between characters. */
export function clipEnd(text: string, limit: number) {
  if (text.length <= limit) return text;
  const parts = [...characters(text)];
  let length = 0;
  for (let index = parts.length - 1; index >= 0; index--) {
    if (length + parts[index].length > limit) break;
    length += parts[index].length;
  }
  return text.slice(text.length - length);
}

/**
 * The end of `text`, at most `limit` UTF-16 units long, from the start of a line
 * where one falls in it, else from the start of a word, else between characters.
 */
export function lastLines(text: string, limit: number) {
  if (text.length <= limit) return text;
  const end = clipEnd(text, limit);
  // From the character before the cut, so a cut just at a line's or a word's start keeps it.
  const from = text.slice(text.length - end.length - 1);
  const line = from.indexOf('\n');
  if (line >= 0 && line < from.length - 1) return from.slice(line + 1);
  const word = from.search(/\s\S/);
  return word >= 0 ? from.slice(word + 1) : end;
}
