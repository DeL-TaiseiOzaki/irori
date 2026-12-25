import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@milkdown/kit/prose/model';
import { EditorState } from '@milkdown/kit/prose/state';
import { mentionsChanged, pageMentions, type Mentions } from '../src/editor/page-mentions';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    code_block: { group: 'block', content: 'text*', marks: '', code: true },
    irori_inline: { group: 'inline', inline: true, atom: true, attrs: { value: {} } },
    text: { group: 'inline' },
  },
  marks: { link: { attrs: { href: {} } }, strong: {} },
});
const link = (href: string) => schema.mark('link', { href });

test('A link or wiki link to a page with an icon is drawn with it, once for a link', () => {
  let known: Mentions | undefined;
  const plugin = pageMentions(() => known);
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [
      schema.text('see '),
      schema.text('the ', [link('a.md')]),
      schema.text('idea', [link('a.md'), schema.mark('strong')]),
      schema.text(' and '),
      schema.node('irori_inline', { value: '[[a#Part|that]]' }),
      schema.node('irori_inline', { value: '![[a]]' }),
    ]),
    schema.node('paragraph', null, [schema.text('plain', [link('b.md')])]),
  ]);
  let state = EditorState.create({ doc, plugins: [plugin] });
  const drawn = () =>
    plugin
      .getState(state)!
      .find()
      .map((decoration) => [decoration.from, decoration.to])
      .sort(([a], [b]) => a - b);
  assert.deepEqual(drawn(), []);
  known = {
    link: (href) => (href === 'a.md' ? { icon: '💡' } : {}),
    wiki: (target) => (target === 'a' ? { icon: '💡' } : undefined),
  };
  state = state.apply(state.tr.setMeta(mentionsChanged, true));
  // The first letter of the link, and the wiki link whole; not the embed, not `b.md`.
  assert.deepEqual(drawn(), [
    [5, 6],
    [18, 19],
  ]);
  // Writing before them moves them; a new link gets its own, and an unlinked one loses it.
  state = state.apply(state.tr.insertText('xx', 1));
  assert.deepEqual(drawn(), [
    [7, 8],
    [20, 21],
  ]);
  const second = state.doc.child(0).nodeSize + 1;
  state = state.apply(state.tr.addMark(second, second + 5, link('a.md')));
  assert.equal(drawn().length, 3);
  state = state.apply(state.tr.removeMark(1, second - 1, schema.marks.link));
  assert.deepEqual(drawn(), [
    [20, 21],
    [second, second + 1],
  ]);
});
