import type { Language } from './navigation';

export const normalize = (value: string, language: Language) =>
  value.normalize('NFKC').toLocaleLowerCase(language);

const graphemes = new Intl.Segmenter();

// Search positions count normalized code units. Walk the original characters so
// a ligature or half-width kana before the hit cannot shift the excerpt.
export function excerpt(text: string, matchIndex: number, language: Language) {
  const characters: string[] = [];
  let start = 0;
  for (const { segment } of graphemes.segment(text)) {
    if (matchIndex >= 0) {
      matchIndex -= normalize(segment, language).length;
      if (matchIndex < 0) start = Math.max(0, characters.length - 35);
    } else if (characters.length === start + 115) {
      characters.push('…');
      break;
    }
    characters.push(segment);
  }
  return (start ? '…' : '') + characters.slice(start).join('');
}
