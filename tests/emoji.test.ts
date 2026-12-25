import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findEmoji, loadEmoji } from '../src/app/emoji';

test('An emoji is found by its Japanese and English names and words', async () => {
  const groups = await loadEmoji();
  assert.ok(groups.length >= 8 && groups.every(({ emoji }) => emoji.length));
  const found = (query: string) => findEmoji(groups, query).map(({ char }) => char);
  assert.ok(found('電球').includes('💡'));
  assert.equal(found('light bulb')[0], '💡');
  assert.ok(found('bulb').includes('💡'));
  assert.ok(found('ろけっと').includes('🚀'), 'hiragana finds katakana');
  assert.ok(found('ROCKET').includes('🚀'));
  for (const word of ['会議', 'ミーティング', '打ち合わせ', '議事録', '締め切り', '出張'])
    assert.ok(found(word).length, `${word}, a word of everyday work`);
  assert.deepEqual(found('  '), []);
  assert.deepEqual(found('no such emoji at all'), []);
  assert.equal(findEmoji(groups, 'face', 5).length, 5);
});
