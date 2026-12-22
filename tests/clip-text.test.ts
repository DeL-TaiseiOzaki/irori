import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipEnd, clipStart, lastLines } from '../src/domain/clip-text';

const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('text is cut between characters, never inside an emoji', () => {
  // "🎉" is two UTF-16 units; a cut at 3 would leave half of it.
  assert.equal(clipStart('ab🎉cd', 3), 'ab');
  assert.equal(clipStart('ab🎉cd', 4), 'ab🎉');
  assert.equal(clipEnd('ab🎉cd', 3), 'cd');
  assert.equal(clipEnd('ab🎉cd', 4), '🎉cd');
  // An emoji of several code points and a letter with its mark stay whole.
  const family = '👨‍👩‍👧';
  assert.equal(clipStart(`x${family}y`, 4), 'x');
  assert.equal(clipEnd(`x${family}y`, family.length + 1), `${family}y`);
  assert.equal(clipStart('e\u0301e\u0301', 3), 'e\u0301');
  // Text within the limit is returned as it is.
  assert.equal(clipStart('日本語', 3), '日本語');
  assert.equal(clipEnd('', 5), '');
  for (let limit = 0; limit < 12; limit++) {
    const text = '🎉a🎉b🎉';
    assert.ok(!lone.test(clipStart(text, limit)), `start ${limit}`);
    assert.ok(!lone.test(clipEnd(text, limit)), `end ${limit}`);
    assert.ok(clipStart(text, limit).length <= limit);
    assert.ok(clipEnd(text, limit).length <= limit);
  }
});

test('the end of a text starts at a line, or else at a word', () => {
  const text = 'first line\nsecond line\nthird line';
  // Within the limit, all of it.
  assert.equal(lastLines(text, 100), text);
  // The end begins at the first whole line inside it, never partway through one.
  assert.equal(lastLines(text, 25), 'second line\nthird line');
  assert.equal(lastLines(text, 21), 'third line');
  // A cut just at a line's start keeps that line.
  assert.equal(lastLines(text, 22), 'second line\nthird line');
  // One long line is cut between words, and else between characters.
  assert.equal(lastLines('one two three four', 12), 'three four');
  assert.equal(lastLines('日本語の長い一行の文', 4), '一行の文');
  assert.equal(lastLines('ab🎉cd', 3), 'cd');
});
