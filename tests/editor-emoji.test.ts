import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadEmoji } from '../src/app/emoji';
import { setLanguage } from '../src/domain/i18n';
import { emojiRows, emojiTrigger } from '../src/editor/emoji-suggest';

test('`:` asks for emoji at a word’s start, never in a time or an address', () => {
  const query = (line: string) => emojiTrigger.exec(line)?.[1];
  assert.equal(query(':sm'), 'sm');
  assert.equal(query('よし :ねこ'), 'ねこ');
  assert.equal(query('（:ok'), 'ok');
  assert.equal(query('one\n:tada'), 'tada');
  assert.equal(query('：ねこ'), 'ねこ');
  // One letter is not yet a word looked for.
  assert.equal(query(':s'), undefined);
  for (const line of [
    '10:30',
    'at :30',
    'https:',
    'https://',
    '注意:火事',
    '注意：火事',
    'a:bc',
    '::ab',
    ': ab',
  ])
    assert.equal(query(line), undefined, line);
});

test('Emoji are named in the interface’s language, those named so first', async () => {
  const groups = await loadEmoji();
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
