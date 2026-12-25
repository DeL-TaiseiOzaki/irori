import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { Fragment, Schema, type Node } from '@milkdown/kit/prose/model';
import { calloutKind, calloutKinds, markerOfKind } from '../src/domain/callouts';
import { calloutAt } from '../src/editor/callout-node';
import { newCallout, withoutMarker } from '../src/editor/callout-commands';
import { preserveTree, type Mdast } from '../src/editor/pieces';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    blockquote: { group: 'block', content: 'block+' },
    hardbreak: { inline: true, group: 'inline', attrs: { isInline: { default: false } } },
    irori_inline: { inline: true, group: 'inline', atom: true, attrs: { value: {} } },
    text: { group: 'inline' },
  },
});
const piece = (value: string) => schema.node('irori_inline', { value });
const br = () => schema.node('hardbreak', { isInline: true });
const text = (value: string) => schema.text(value);
const paragraph = (...content: Node[]) => schema.node('paragraph', null, content);
const quote = (...content: Node[]) => schema.node('blockquote', null, content);
const shape = (nodes: readonly Node[]) => nodes.map((node) => node.toString());

test('Obsidian’s callout names are drawn as one of GitHub’s five kinds', () => {
  for (const kind of calloutKinds) assert.equal(calloutKind(kind.toUpperCase()), kind);
  assert.equal(calloutKind('info'), 'note');
  assert.equal(calloutKind('success'), 'tip');
  assert.equal(calloutKind('faq'), 'important');
  assert.equal(calloutKind('danger'), 'caution');
  assert.equal(calloutKind('anything-else'), 'note');
});

test('Choosing a kind changes the word in the marker and keeps its case and fold mark', () => {
  assert.equal(markerOfKind('[!NOTE]', 'warning'), '[!WARNING]');
  assert.equal(markerOfKind('[!faq]-', 'tip'), '[!tip]-');
  assert.equal(markerOfKind('[!Info]+', 'caution'), '[!caution]+');
});

test('A quote that opens with a marker is a callout, with or without a title', () => {
  const bare = quote(paragraph(piece('[!NOTE]'), br(), text('body')));
  assert.partialDeepStrictEqual(calloutAt(bare, 0), {
    kind: 'note',
    fold: '',
    titled: false,
    broken: true,
    // Past the quote, its paragraph, the marker and the line break.
    start: 4,
  });
  const titled = quote(paragraph(piece('[!warning]-'), text(' Deadline'), br(), text('body')));
  assert.partialDeepStrictEqual(calloutAt(titled, 0), {
    kind: 'warning',
    fold: '-',
    titled: true,
    // Past the space written before the title, which the page does not show.
    start: 4,
  });
  assert.equal(calloutAt(quote(paragraph(piece('[[note]]'))), 0), undefined);
  assert.equal(calloutAt(quote(paragraph(text('[!NOTE] typed'))), 0), undefined);
});

test('Turning a callout into a quote or text keeps its title and body, not its marker', () => {
  const bare = quote(paragraph(piece('[!NOTE]'), br(), text('body')));
  assert.deepEqual(shape(withoutMarker(bare, 0)), ['paragraph("body")']);
  const titled = quote(
    paragraph(piece('[!tip]'), text(' Title'), br(), text('body')),
    paragraph(text('more')),
  );
  assert.deepEqual(shape(withoutMarker(titled, 0)), [
    'paragraph("Title", hardbreak, "body")',
    'paragraph("more")',
  ]);
  // A marker alone on its paragraph leaves no empty line behind.
  const apart = quote(paragraph(piece('[!NOTE]')), paragraph(text('body')));
  assert.deepEqual(shape(withoutMarker(apart, 0)), ['paragraph("body")']);
  const empty = quote(paragraph(piece('[!NOTE]')));
  assert.deepEqual(shape(withoutMarker(empty, 0)), ['paragraph']);
});

test('A new callout is GitHub’s: the marker on its own line above the text', () => {
  const node = newCallout(schema, Fragment.from(text('body')), 'tip');
  node.check();
  assert.equal(node.toString(), 'blockquote(paragraph(irori_inline, hardbreak, "body"))');
  assert.equal(node.firstChild!.firstChild!.attrs.value, '[!TIP]');
  assert.equal(calloutAt(node, 0)!.titled, false);
});

test('A marker alone on its line stays in the page', () => {
  // Milkdown drops an empty text and the node before it, which would be the marker.
  const source = '> [!NOTE]\n> body\n';
  const processor = unified().use(remarkParse).use(remarkGfm);
  const tree = processor.runSync(processor.parse(source)) as unknown as { children: Mdast[] };
  preserveTree(tree, source);
  const walk = (node: Mdast): Mdast[] => [node, ...(node.children ?? []).flatMap(walk)];
  const nodes = tree.children.flatMap(walk);
  assert.ok(nodes.some((node) => node.type === 'iroriInline' && node.value === '[!NOTE]'));
  assert.ok(!nodes.some((node) => node.type === 'text' && !node.value));
});
