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

const original = '1) one\r\n2) two\r\n\r\nTitle\r\n=====\r\n\r\nEND\r\n';
/** The editor's normalized Markdown for a document. */
const normalize = (doc: Doc) =>
  doc.content.replace(/^(\d)\)/gm, '$1.').replace('Title\n=====', '# Title');
const crlf = (markdown: string) => markdown.replace(/\n/g, '\r\n');

test('An edit undone back to the opened document writes the file as it was opened', () => {
  const writer = markdownWriter<Doc>(original, crlf);
  const opened = new Doc('1) one\n2) two\n\nTitle\n=====\n\nEND\n');
  writer.open(opened);
  const typed = new Doc('1) one\n2) two\n\nTitle\n=====\n\nENDZ\n');
  assert.equal(writer.text(typed, normalize), '1. one\r\n2. two\r\n\r\n# Title\r\n\r\nENDZ\r\n');
  // Undo gives back a document equal to the opened one: the original bytes, unwritten.
  let written = 0;
  const counted = (doc: Doc) => {
    written++;
    return normalize(doc);
  };
  assert.equal(writer.text(new Doc(opened.content), counted), original);
  assert.equal(written, 0);
  // A document that differs but writes the same Markdown as the opened one is unchanged too.
  const trailing = new Doc(`${opened.content} `);
  assert.equal(
    writer.text(trailing, (doc) => normalize(doc).trimEnd() + '\n'),
    original,
  );
});

test('A long note is not written again for each letter typed in it', () => {
  // Each document is written once, however often its text is asked for.
  const writer = markdownWriter<Doc>('a\n', (markdown) => markdown);
  writer.open(new Doc('a\n'));
  let written = 0;
  const serialize = (doc: Doc) => {
    written++;
    return doc.content;
  };
  const edited = new Doc('ab\n');
  assert.equal(writer.text(edited, serialize), 'ab\n');
  const afterOpened = written;
  assert.equal(writer.text(edited, serialize), 'ab\n');
  assert.equal(writer.text(edited, serialize), 'ab\n');
  assert.equal(written, afterOpened);
  assert.equal(writer.text(new Doc('abc\n'), serialize), 'abc\n');
  assert.equal(written, afterOpened + 1);

  // One whose last writing took long enough to be felt is slow: the editor waits for a pause.
  let clock = 0;
  const timed = markdownWriter<Doc>(
    'short\n',
    (markdown) => markdown,
    () => clock,
  );
  timed.open(new Doc('short\n'));
  assert.equal(timed.slow, false);
  timed.text(new Doc('long\n'), (doc) => {
    clock += 50;
    return doc.content;
  });
  assert.equal(timed.slow, true);
  timed.text(new Doc('short again\n'), (doc) => doc.content);
  assert.equal(timed.slow, false);
  // A long note is taken to be slow before its first writing.
  assert.equal(markdownWriter<Doc>('x'.repeat(20_000), (markdown) => markdown).slow, true);
});
