import test from 'node:test';
import assert from 'node:assert/strict';
import { excerpt, normalize } from '../website/docs/search';

test('A result of the guide’s search shows the text around the hit and marks only the ends that were cut', () => {
  const exact = 'a'.repeat(115);
  const at = (text: string, query: string, language: 'ja' | 'en') =>
    normalize(text, language).indexOf(normalize(query, language));
  for (const [says, text, index, language, shown] of [
    ['no hit in the text', 'Short text', -1, 'en', 'Short text'],
    ['as long as is shown', exact, 0, 'en', exact],
    ['one character more', exact + 'b', 0, 'en', exact + '…'],
    ['a hit at the end', exact + 'b', 115, 'en', '…' + 'a'.repeat(35) + 'b'],
    // The hit is counted in normalized text, where these characters are longer or shorter.
    ...(
      [
        ['ja', 'ｶﾞ', 'ノート'],
        ['en', 'ﬃ', 'Drive'],
      ] as const
    ).map(([language, character, query]) => {
      const text = character.repeat(100) + query;
      const shown = '…' + character.repeat(35) + query;
      return [`after ${character}`, text, at(text, query, language), language, shown] as const;
    }),
  ] as const)
    assert.equal(excerpt(text, index, language), shown, says);
});
