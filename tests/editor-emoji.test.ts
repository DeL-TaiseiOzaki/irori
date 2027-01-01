import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emojiTrigger } from '../src/editor/emoji-suggest';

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
