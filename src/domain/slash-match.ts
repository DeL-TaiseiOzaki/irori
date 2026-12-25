import { foldForFind } from './find';

/*
 * What the `/` list finds: a block's name in either language, its reading in kana,
 * and the Markdown that makes it, all as typed with or without an input method.
 */

export interface Matchable {
  /** Names and marks it is found by; the first is shown. */
  words: readonly string[];
  /** Listed only when it is asked for. */
  typed?: boolean;
}

/** Folded as find does, with katakana read as hiragana and spaces taken out. */
const read = (text: string) =>
  foldForFind(text)
    .replace(/[\u30a1-\u30f6]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60))
    .replace(/\s+/g, '');

/**
 * The entries `query` finds, those with a word it begins first; all of them, without
 * the ones only asked for, for no query.
 */
export function matching<T extends Matchable>(entries: readonly T[], query: string): T[] {
  const wanted = read(query);
  if (!wanted) return entries.filter((entry) => !entry.typed);
  const rank = (entry: T) =>
    entry.words.some((word) => read(word).startsWith(wanted))
      ? 0
      : // A part of a name, but not of a mark: `-` begins `-` and `---`, `[` nothing else.
        entry.words.some((word) => /\p{L}{2}/u.test(wanted) && read(word).includes(wanted))
        ? 1
        : 2;
  return entries
    .map((entry) => ({ entry, rank: rank(entry) }))
    .filter(({ rank }) => rank < 2)
    .sort((a, b) => a.rank - b.rank)
    .map(({ entry }) => entry);
}

/** `/` at a word's start in a line, and what has been typed after it. */
export const slashTrigger = /(?<![A-Za-z0-9_./:\\<~-])[/／](?!\s)([^/／\n\ufffc]{0,30})$/;
