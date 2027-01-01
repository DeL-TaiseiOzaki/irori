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

test('A dragged block lands where the pointer is, in only what may hold it', () => {
  const inner = of('bullet_list', of('list_item', p('i')), of('list_item', p('j')));
  type Place = ReturnType<ReturnType<typeof drawn>>;
  for (const [page, at, places] of [
    [
      'lines',
      drawn(of('doc', p('a'), p('b'), p('c'))),
      [
        [50, 2, ['doc', undefined, 'a', 0], 'above the first'],
        [50, 18, ['doc', 'a', 'b', 0], 'below the first'],
        [480, 32, ['doc', 'a', 'b', 0], 'above the second'],
        [-40, 45, ['doc', 'b', 'c', 0], 'beside the page as over it'],
        [50, 400, ['doc', 'c', undefined, 0], 'past the end is the end'],
      ],
    ],
    [
      // a 0-20, title 30-50, in 60-80, b 90-110, quote 120-140
      'a toggle and a quote',
      drawn(of('doc', p('a'), of('toggle', p('T'), p('in')), p('b'), of('blockquote', p('q')))),
      [
        [200, 18, ['doc', 'a', 'Tin', 0], 'the line before it is not in it'],
        [200, 92, ['doc', 'Tin', 'b', 0], 'the line after it is not in it'],
        [200, 78, ['toggle', 'in', undefined, 30], 'below what it holds'],
        [200, 62, ['toggle', 'T', 'in', 30], 'above what it holds'],
        [200, 32, ['doc', 'a', 'Tin', 0], 'its title stays first'],
        [-10, 78, ['doc', 'Tin', 'b', 0], 'beside it is not in it'],
        [200, 138, ['blockquote', 'q', undefined, 30], 'in the quote'],
        [200, 148, ['doc', 'q', undefined, 0], 'below the quote'],
      ],
    ],
    [
      'a closed toggle and a table, passed whole',
      drawn(of('doc', of('toggle', p('T'), p('in')), of('table', p('x'), p('y')), p('b')), ['in']),
      [
        [200, 18, ['doc', 'Tin', 'xy', 0], 'below the toggle'],
        [200, 48, ['doc', 'Tin', 'xy', 0], 'over the first row'],
        [200, 78, ['doc', 'xy', 'b', 0], 'over the last row'],
      ],
    ],
    [
      // one 0-20, two 30-50, i 60-80, j 90-110, b 120-140
      'a list in a list',
      drawn(
        of(
          'doc',
          of('bullet_list', of('list_item', p('one')), of('list_item', p('two'), inner)),
          p('b'),
        ),
      ),
      [
        [200, 18, ['bullet_list', 'one', 'twoij', 0], 'one line is not gone into'],
        [200, 78, ['bullet_list', 'i', 'j', 30], 'between inner items'],
        [200, 108, ['bullet_list', 'j', undefined, 30], 'last of the inner list'],
        [-20, 108, ['bullet_list', 'twoij', undefined, 0], 'further out, last of the outer'],
        [200, 118, ['doc', 'onetwoij', 'b', 0], 'below both'],
      ],
    ],
  ] as [string, ReturnType<typeof drawn>, [number, number, Place, string][]][])
    for (const [x, y, place, where] of places)
      assert.deepEqual(at(x, y), place, `${page}: ${where}`);
});

test('An item dropped beside a list is one of it', () => {
  const doc = of('doc', p('a'), of('bullet_list', of('list_item', p('one'))), p('b'));
  const [list, after] = [3, 3 + doc.child(1).nodeSize];
  assert.equal(besideList(doc, list), list + 1);
  assert.equal(besideList(doc, after), after - 1);
  assert.equal(besideList(doc, 0), 0);
});
