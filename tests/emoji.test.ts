import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findEmoji, loadEmoji } from '../src/app/emoji';
import { setLanguage } from '../src/domain/i18n';
import { emojiRows } from '../src/editor/emoji-suggest';

test('An emoji is found by Japanese and English words, those of the interface’s language first', async () => {
  const groups = await loadEmoji();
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

  // The list at the cursor names them in the interface's language.
  const [first] = emojiRows(groups, '笑');
  assert.match(first.name, /笑/);
  assert.equal(first.icon, first.key);
  setLanguage('en');
  try {
    assert.ok(emojiRows(groups, 'cat').some((row) => row.key === '🐈' && row.name === 'cat'));
  } finally {
    setLanguage('ja');
  }
});
