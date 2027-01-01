import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { calloutKind, calloutKinds, markerOfKind } from '../src/domain/callouts';
import { calloutAt } from '../src/editor/callout-node';
import { withoutMarker } from '../src/editor/callout-commands';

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

test('A quote that opens with a marker is a callout, of the nearest of GitHub’s five kinds', () => {
  for (const kind of calloutKinds) assert.equal(calloutKind(kind.toUpperCase()), kind);
  // Obsidian has more names; one neither knows is a note.
  assert.equal(calloutKind('faq'), 'important');
  assert.equal(calloutKind('danger'), 'caution');
  assert.equal(calloutKind('anything-else'), 'note');

  const callout = (...line: Node[]) => calloutAt(quote(paragraph(...line)), 0);
  assert.partialDeepStrictEqual(callout(piece('[!NOTE]'), br(), text('body')), {
    kind: 'note',
    fold: '',
    titled: false,
    broken: true,
    // The cursor begins past the quote, its paragraph, the marker and the line break.
    start: 4,
  });
  assert.partialDeepStrictEqual(
    callout(piece('[!warning]-'), text(' Deadline'), br(), text('body')),
    { kind: 'warning', fold: '-', titled: true, start: 4 },
  );
  assert.equal(callout(piece('[[note]]')), undefined, 'a wiki link is no marker');
  assert.equal(callout(text('[!NOTE] typed')), undefined, 'letters are not one yet');
});

test('Choosing a kind changes the word in the marker and keeps its case and fold mark', () => {
  assert.equal(markerOfKind('[!NOTE]', 'warning'), '[!WARNING]');
  assert.equal(markerOfKind('[!faq]-', 'tip'), '[!tip]-');
  assert.equal(markerOfKind('[!Info]+', 'caution'), '[!caution]+');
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
