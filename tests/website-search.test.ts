import test from 'node:test';
import assert from 'node:assert/strict';
import { excerpt, normalize } from '../website/docs/search';

test('Search excerpts mark only the ends that were cut', () => {
  assert.equal(excerpt('Short text', -1, 'en'), 'Short text');
  const exact = 'a'.repeat(115);
  assert.equal(excerpt(exact, 0, 'en'), exact);
  assert.equal(excerpt(exact + 'b', 0, 'en'), exact + '…');
  assert.equal(excerpt(exact + 'b', 115, 'en'), '…' + 'a'.repeat(35) + 'b');
});

test('Search excerpts locate normalized matches in the original text', () => {
  for (const [language, character, query] of [
    ['ja', 'ｶﾞ', 'ノート'],
    ['en', 'ﬃ', 'Drive'],
  ] as const) {
    const text = character.repeat(100) + query;
    const index = normalize(text, language).indexOf(normalize(query, language));
    assert.equal(excerpt(text, index, language), '…' + character.repeat(35) + query);
  }
});
