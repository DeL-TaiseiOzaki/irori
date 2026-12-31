import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import remarkGfm from 'remark-gfm';
import { readToggle, toggleHead } from '../src/domain/toggle';
import { preserveTree, type Mdast } from '../src/editor/pieces';
import { writeToggle } from '../src/editor/writing';

/** The note as the editor's Markdown plugins give it: HTML blocks in paragraphs of their own. */
function read(source: string) {
  const processor = unified().use(remarkParse).use(remarkGfm);
  const tree = processor.runSync(processor.parse(source)) as unknown as Mdast;
  const wrap = (node: Mdast) => {
    node.children?.forEach(wrap);
    if (['root', 'blockquote', 'listItem'].includes(node.type))
      node.children = node.children!.map((child) =>
        child.type === 'html'
          ? { type: 'paragraph', children: [child], position: child.position }
          : child,
      );
  };
  wrap(tree);
  preserveTree(tree as { children: Mdast[] }, source);
  return tree.children!;
}
const types = (nodes: Mdast[]): string[] =>
  nodes.map((node) =>
    node.type === 'iroriToggle' ? `toggle(${types(node.children!).join()})` : node.type,
  );

test('A plain <details> is a toggle of any blocks; one that cannot be carried through is not', () => {
  const source = [
    '<details>',
    '<summary>A &amp; B</summary>',
    '',
    'Text [[link]].',
    '',
    '- item',
    '',
    '<details open><summary>Inner</summary>',
    '',
    '```sh',
    'ls',
    '```',
    '',
    '</details>',
    '',
    '</details>',
    '',
    '> <details>',
    '> <summary>Quoted</summary>',
    '>',
    '> body',
    '>',
    '> </details>',
    '',
  ].join('\n');
  const [outer, quote] = read(source);
  assert.deepEqual(types([outer]), ['toggle(paragraph,list,toggle(code))']);
  assert.equal(outer.value, '<details>\n<summary>A &amp; B</summary>');
  assert.equal(outer.position!.end.offset, source.indexOf('\n\n> '));
  assert.equal(readToggle(outer.value!)!.summary, 'A & B');
  assert.deepEqual(types(quote.children!), ['toggle(paragraph)']);

  // With attributes, markup in its title, HTML or a `$$` inside, no empty line, no end, or in an item.
  for (const source of [
    '<details class="x">\n<summary>T</summary>\n\nbody\n\n</details>\n',
    '<details>\n<summary><b>T</b></summary>\n\nbody\n\n</details>\n',
    '<details>\n<summary>T</summary>\n\n<div>html</div>\n\n</details>\n',
    '<details>\n<summary>T</summary>\n\nsum $$x$$ here\n\n</details>\n',
    '<details>\n<summary>T</summary>\nbody\n</details>\n',
    '<details>\n<summary>T</summary>\n\nno end\n',
    '- <details>\n  <summary>T</summary>\n\n  body\n\n  </details>\n',
  ])
    assert.ok(!JSON.stringify(read(source)).includes('iroriToggle'), source);
  // An outer one with attributes leaves the plain one inside a toggle.
  const nested = [
    '<details id="a">',
    '',
    '<details>',
    '<summary>in</summary>',
    '',
    'x',
    '',
    '</details>',
    '',
    '</details>',
    '',
  ].join('\n');
  assert.deepEqual(types(read(nested)), ['iroriLiteral', 'toggle(paragraph)', 'iroriLiteral']);
});

test('A toggle is written with its blocks set off, its opening lines as written', () => {
  const written = '<details open><summary>Old</summary>';
  assert.equal(toggleHead(written, 'Old'), written);
  assert.equal(toggleHead(written, 'a < b'), '<details open><summary>a &lt; b</summary>');
  assert.equal(
    toggleHead('<details>\n<summary></summary>', '$& $1'),
    '<details>\n<summary>$&amp; $1</summary>',
  );
  const stringify = (children: unknown[]) =>
    unified()
      .use(remarkStringify)
      .data('toMarkdownExtensions', [{ handlers: { iroriToggle: writeToggle } as never }])
      .stringify({
        type: 'root',
        children: [{ type: 'iroriToggle', value: written, children }],
      } as never);
  const paragraph = (value: string) => ({ type: 'paragraph', children: [{ type: 'text', value }] });
  assert.equal(stringify([paragraph('a'), paragraph('b')]), `${written}\n\na\n\nb\n\n</details>\n`);
  assert.equal(stringify([]), `${written}\n\n</details>\n`);
});
