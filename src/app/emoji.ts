/** An emoji with its names in the interface's two languages and the words it is found by. */
export interface Emoji {
  char: string;
  ja: string;
  en: string;
  words: string;
}
export interface EmojiGroup {
  /** The Unicode group's key, `smileys-emotion`. */
  group: string;
  emoji: Emoji[];
}

let loaded: Promise<EmojiGroup[]> | undefined;
/** Every emoji by group, read the first time a page asks for one. */
export const loadEmoji = () =>
  (loaded ??= import('./emoji-data.json').then(({ default: groups }) =>
    groups.map(({ group, emoji }) => ({
      group,
      emoji: emoji.map(([char, ja, en, words]) => ({ char, ja, en, words })),
    })),
  ));

/** Hiragana finds katakana, and capitals small letters. */
const plain = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) + 0x60));

/** The emoji a query names, those whose name or word begins with it first. */
export function findEmoji(groups: EmojiGroup[], query: string, limit = 60): Emoji[] {
  const terms = plain(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const ranked: [number, Emoji][] = [];
  for (const { emoji } of groups)
    for (const entry of emoji) {
      const names = [plain(entry.ja), plain(entry.en)];
      const words = plain(entry.words).split(/[\s_-]+/);
      const rank = (term: string) => {
        if (names.includes(term)) return 0;
        if (names.some((name) => name.startsWith(term))) return 1;
        if (words.includes(term)) return 2;
        if (words.some((word) => word.startsWith(term))) return 3;
        return names.some((name) => name.includes(term)) ? 4 : Infinity;
      };
      const worst = Math.max(...terms.map(rank));
      if (worst < Infinity) ranked.push([worst, entry]);
    }
  return ranked
    .sort(([a], [b]) => a - b)
    .slice(0, limit)
    .map(([, entry]) => entry);
}
