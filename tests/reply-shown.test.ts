import assert from 'node:assert/strict';
import test from 'node:test';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { drawnChanges, placeShown, wholePage } from '../src/domain/reply-shown';

interface Node {
  type: string;
  children?: Node[];
  data?: { hProperties?: { value: string; alone: string } };
}

/** What is drawn for a reply, in order: `value` alone, `+value` after its paragraph. */
function shown(markdown: string) {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown) as unknown as Node;
  placeShown(tree);
  const found: string[] = [];
  const walk = (node: Node) => {
    const properties = node.data?.hProperties;
    if (node.type === 'replyShown')
      found.push(`${properties!.alone ? '' : '+'}${properties!.value}`);
    else node.children?.forEach(walk);
  };
  walk(tree);
  return found;
}

test('A picture or page linked alone is drawn; a page named in a sentence after it (ADR 105)', () => {
  assert.deepEqual(shown('[shot](out/a.png)'), ['out/a.png']);
  assert.deepEqual(shown('`figures/loss.svg`'), ['figures/loss.svg']);
  assert.deepEqual(
    shown('- [chart](<a chart.html>)\n- `b.jpg`'),
    ['a%20chart.html', 'b.jpg'].map((value) => value.replace('%20', ' ')),
  );
  assert.deepEqual(shown('> `report.htm`'), ['report.htm']);
  // A picture in a sentence stays its link; a page is drawn once, after the paragraph.
  assert.deepEqual(shown('See [this](a.png) and [that](b.html), **`b.html`**.'), ['+b.html']);
  assert.deepEqual(shown('[one](c.html)\n\n[again](c.html) here\n\n[c](c.html)'), ['c.html']);
  // Web addresses, other files, tables and headings draw nothing.
  for (const none of [
    '[web](https://example.com/a.png)',
    '[web](https://example.com/page.html)',
    '[note](memo.md)',
    '`npm run build`',
    '| [a](a.png) |\n| --- |\n| [b](b.html) |',
    '# [a](a.png)',
  ])
    assert.deepEqual(shown(none), [], none);
});

test('Only a whole page is drawn from a block of HTML', () => {
  assert.ok(wholePage('<!DOCTYPE html><html><body></body></html>'));
  assert.ok(wholePage('<!-- made -->\n<html lang="ja">\n<p>x</p>\n</html>\n'));
  for (const piece of ['<div>x</div>', '<!DOCTYPE html><html><body>', '<html></html><p>after</p>'])
    assert.ok(!wholePage(piece), piece);
});

test('A changed file the reply already draws is told apart from the others', () => {
  const changes = [
    'reports/a.html',
    'figures/plot.png',
    'b.html',
    'x/index.html',
    'y/index.html',
    'notes.md',
  ].map((path) => ({ path }));
  const drawn = (markdown: string) => [...drawnChanges(markdown, changes)].map((c) => c.path);
  // Alone, in a sentence, as an image, by a whole path and by a name only one file has.
  assert.deepEqual(drawn('[a](reports/a.html)'), ['reports/a.html']);
  assert.deepEqual(drawn('See [b](./b.html).'), ['b.html']);
  assert.deepEqual(drawn('As ![p](../figures/plot.png) shows.'), ['figures/plot.png']);
  assert.deepEqual(drawn('`/home/me/vault/reports/a.html`'), ['reports/a.html']);
  assert.deepEqual(drawn('[p](plot.png)'), ['figures/plot.png']);
  // Not drawn: a picture named in a sentence, a table's page, a name two files have.
  assert.deepEqual(drawn('See [plot](figures/plot.png).'), []);
  assert.deepEqual(drawn('| page |\n| - |\n| [a](reports/a.html) |'), []);
  assert.deepEqual(drawn('[index](index.html)'), []);
});
