import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { besideList, placeAt } from '../src/editor/drop-line';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    blockquote: { group: 'block', content: 'block+' },
    toggle: { group: 'block', content: 'paragraph block+' },
    bullet_list: { group: 'block', content: 'list_item+' },
    list_item: { content: 'block+' },
    table: { group: 'block', content: 'paragraph+', tableRole: 'table' },
    text: {},
  },
});
const p = (text: string) => schema.node('paragraph', null, [schema.text(text)]);
const of = (type: string, ...inside: Node[]) => schema.node(type, null, inside);

/** Each line 20 high with 10 between blocks, 30 further in for each block around it. */
function drawn(doc: Node, hidden: string[] = []) {
  const boxes = new Map<number, { left: number; right: number; top: number; bottom: number }>();
  let y = 0;
  const draw = (node: Node, pos: number, left: number) => {
    if (hidden.includes(node.textContent)) return;
    const top = y;
    if (node.isTextblock) y += 30;
    // A list is not further in than its items are.
    else
      node.forEach((child, offset) =>
        draw(child, pos + 1 + offset, node.type.name === 'bullet_list' ? left : left + 30),
      );
    boxes.set(pos, { left, right: 500, top, bottom: y - 10 });
  };
  doc.forEach((child, offset) => draw(child, offset, 0));
  /** What stands before and after the place for a block at a point, and how far in it is. */
  return (x: number, y: number) => {
    const place = placeAt(doc, (pos) => boxes.get(pos), { x, y });
    if (!place) return undefined;
    const { nodeBefore, nodeAfter, parent } = doc.resolve(place.pos);
    return [parent.type.name, nodeBefore?.textContent, nodeAfter?.textContent, place.left];
  };
}

test('A block lands above or below the block at its height', () => {
  const at = drawn(of('doc', p('a'), p('b'), p('c')));
  assert.deepEqual(at(50, 2), ['doc', undefined, 'a', 0]);
  assert.deepEqual(at(50, 18), ['doc', 'a', 'b', 0]);
  assert.deepEqual(at(480, 32), ['doc', 'a', 'b', 0]);
  assert.deepEqual(at(-40, 45), ['doc', 'b', 'c', 0], 'beside the page as over it');
  assert.deepEqual(at(50, 400), ['doc', 'c', undefined, 0], 'past the end is the end');
});

test('It goes in a toggle or a quote only from over what that holds', () => {
  // a 0-20, title 30-50, in 60-80, b 90-110, quote 120-140, c 150-170
  const doc = of('doc', p('a'), of('toggle', p('T'), p('in')), p('b'), of('blockquote', p('q')));
  const at = drawn(doc);
  assert.deepEqual(at(200, 18), ['doc', 'a', 'Tin', 0]);
  assert.deepEqual(at(200, 92), ['doc', 'Tin', 'b', 0], 'the line after it is not in it');
  assert.deepEqual(at(200, 78), ['toggle', 'in', undefined, 30]);
  assert.deepEqual(at(200, 62), ['toggle', 'T', 'in', 30]);
  assert.deepEqual(at(200, 32), ['doc', 'a', 'Tin', 0], 'its title stays first');
  assert.deepEqual(at(-10, 78), ['doc', 'Tin', 'b', 0], 'beside it is not in it');
  assert.deepEqual(at(200, 138), ['blockquote', 'q', undefined, 30]);
  assert.deepEqual(at(200, 148), ['doc', 'q', undefined, 0]);
});

test('A closed toggle and a table are passed whole', () => {
  const doc = of('doc', of('toggle', p('T'), p('in')), of('table', p('x'), p('y')), p('b'));
  const at = drawn(doc, ['in']);
  assert.deepEqual(at(200, 18), ['doc', 'Tin', 'xy', 0]);
  assert.deepEqual(at(200, 48), ['doc', 'Tin', 'xy', 0]);
  assert.deepEqual(at(200, 78), ['doc', 'xy', 'b', 0]);
});

test('An item stands between items, at the depth the pointer is over', () => {
  const inner = of('bullet_list', of('list_item', p('i')), of('list_item', p('j')));
  const doc = of(
    'doc',
    of('bullet_list', of('list_item', p('one')), of('list_item', p('two'), inner)),
    p('b'),
  );
  // one 0-20, two 30-50, i 60-80, j 90-110, b 120-140
  const at = drawn(doc);
  assert.deepEqual(at(200, 18), ['bullet_list', 'one', 'twoij', 0], 'one line is not gone into');
  assert.deepEqual(at(200, 78), ['bullet_list', 'i', 'j', 30]);
  assert.deepEqual(at(200, 108), ['bullet_list', 'j', undefined, 30]);
  assert.deepEqual(at(-20, 108), ['bullet_list', 'twoij', undefined, 0]);
  assert.deepEqual(at(200, 118), ['doc', 'onetwoij', 'b', 0]);
});

test('An item dropped beside a list is one of it', () => {
  const doc = of('doc', p('a'), of('bullet_list', of('list_item', p('one'))), p('b'));
  const [list, after] = [3, 3 + doc.child(1).nodeSize];
  assert.equal(besideList(doc, list), list + 1);
  assert.equal(besideList(doc, after), after - 1);
  assert.equal(besideList(doc, 0), 0);
});
