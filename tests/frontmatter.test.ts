import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { blankLinesAfterHead, splitPage } from '../src/domain/properties';
import { preserveTree, writingStyle, type Mdast } from '../src/editor/pieces';

/** The editor's top-level blocks for a note outside Knowledge, frontmatter included. */
function blocks(source: string) {
  const processor = unified().use(remarkParse).use(remarkGfm);
  const tree = processor.runSync(processor.parse(source)) as unknown as { children: Mdast[] };
  preserveTree(tree, source);
  return tree.children.map((node) => node.type);
}

const chapters = '---\n\n## Chapter 1\n\nSome text here.\n\n---\n\n## Chapter 2\n\nMore text.\n';

test('A note that opens with a divider followed by a blank line has no frontmatter', () => {
  const page = splitPage(chapters);
  assert.equal(page.head, '');
  assert.equal(page.yaml, undefined);
  assert.equal(page.body, chapters);
  assert.equal(blocks(chapters)[0], 'thematicBreak');
  assert.ok(!blocks(chapters).includes('iroriLiteral'));
  assert.deepEqual(writingStyle(chapters).rule, '-');
  // Real frontmatter still opens the page, as do an empty one and one of blank lines.
  for (const [text, yaml] of [
    ['---\ntitle: x\n---\n\nbody\n', 'title: x'],
    ['---\r\ntitle: x\r\n---\r\nbody', 'title: x'],
    ['\uFEFF---\n# a comment\ntitle: x\n---\n', '# a comment\ntitle: x'],
    ['---\n---\nbody\n', ''],
    ['---\n\n---\nbody\n', ''],
  ]) {
    const split = splitPage(text);
    assert.equal(split.yaml, yaml, JSON.stringify(text));
    assert.equal(split.head + split.body, text);
  }
  assert.deepEqual(blocks('---\ntitle: x\n---\n\nbody\n'), ['iroriLiteral', 'paragraph']);
});

test('The blank lines between the frontmatter and the text stay with the head', () => {
  for (const [text, gap] of [
    ['---\ntitle: x\n---\n\nbody\n\nEND\n', '\n'],
    ['---\r\ntitle: x\r\n---\r\n\r\nbody\r\n', '\r\n'],
    ['\uFEFF---\ntitle: x\n---\n \n\nbody\n', ' \n\n'],
    ['---\ntitle: x\n---\nbody\n', ''],
    // Without frontmatter there is no head to keep them.
    ['\nbody\n', ''],
  ]) {
    const page = splitPage(text);
    assert.equal(blankLinesAfterHead(page), gap, JSON.stringify(text));
    assert.ok(page.body.startsWith(gap));
  }
});
