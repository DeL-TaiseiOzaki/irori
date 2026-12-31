import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Schema } from '@milkdown/kit/prose/model';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { WrittenNode } from '../src/editor/as-written';
import { preserveTree } from '../src/editor/pieces';
import { leafText, quoteHead, renderedRanges, sourceLineOf } from '../src/editor/search-navigation';

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'inline*' },
    text: { group: 'inline' },
    irori_inline: { group: 'inline', inline: true, atom: true, attrs: { value: {} } },
  },
});

test('A passage across a footnote mark is quoted as the file writes it, and found again', () => {
  const source = '# Topic\n\nCited here.[^src] Then more.\n\n[^src]: A source.\n';
  // The page as the editor makes it: the mark is one piece of the paragraph.
  const tree = unified().use(remarkParse).use(remarkGfm).parse(source);
  preserveTree(tree, source);
  const cited = tree.children.find(({ type }) => type === 'paragraph') as unknown as WrittenNode;
  const page = schema.node('doc', null, [
    schema.node(
      'paragraph',
      null,
      cited.children!.map(({ type, value }) =>
        type === 'iroriInline' ? schema.node('irori_inline', { value }) : schema.text(value!),
      ),
    ),
  ]);
  const from = 1;
  const to = from + 'Cited here.'.length + 1 + ' Then'.length;
  const quote = page.textBetween(from, to, '\n', leafText);
  assert.equal(quote, 'Cited here.[^src] Then');
  assert.equal(sourceLineOf(source, quote, 0), 3);
  assert.deepEqual(renderedRanges(page, quoteHead(quote)), [{ from, to }]);
});
