import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipEnd, clipStart } from '../src/domain/clip-text';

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
