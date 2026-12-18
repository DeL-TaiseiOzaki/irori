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
