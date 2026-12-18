import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownWriter } from '../src/editor/markdown-writing';

/** A document as ProseMirror keeps it: compared by content, written by a serializer. */
class Doc {
  constructor(readonly content: string) {}
  eq(other: Doc) {
    return other.content === this.content;
  }
}

test('Each document is written once, however often its text is asked for', () => {
  const writer = markdownWriter<Doc>('a\n', (markdown) => markdown);
  let written = 0;
  const serialize = (doc: Doc) => {
    written++;
    return doc.content;
  };
  const edited = new Doc('ab\n');
  assert.equal(writer.text(edited, serialize), 'ab\n');
  assert.equal(writer.text(edited, serialize), 'ab\n');
  assert.equal(writer.text(edited, serialize), 'ab\n');
  assert.equal(written, 1);
  assert.equal(writer.text(new Doc('abc\n'), serialize), 'abc\n');
  assert.equal(written, 2);
});

test('A note is slow to write when its last writing took long enough to be felt', () => {
  let clock = 0;
  const writer = markdownWriter<Doc>(
    'short\n',
    (markdown) => markdown,
    () => clock,
  );
  assert.equal(writer.slow, false);
  writer.text(new Doc('long\n'), (doc) => {
    clock += 50;
    return doc.content;
  });
  assert.equal(writer.slow, true);
  writer.text(new Doc('short again\n'), (doc) => doc.content);
  assert.equal(writer.slow, false);
  // A long note is taken to be slow before its first writing.
  assert.equal(markdownWriter<Doc>('x'.repeat(20_000), (markdown) => markdown).slow, true);
});
