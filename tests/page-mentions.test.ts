import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@milkdown/kit/prose/model';
import { EditorState } from '@milkdown/kit/prose/state';
import { pageName, pageToBe, pickPages } from '../src/domain/note-pages';
import {
  mentionsChanged,
  pageMentions,
  wikiMention,
  type Mentions,
} from '../src/editor/page-mentions';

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
    from: 'x.md',
    pages: [],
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

test('A link to nothing is marked over all its words, and has no icon', () => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [
      schema.text('gone ', [link('no.md')]),
      schema.text('page', [link('no.md'), schema.mark('strong')]),
    ]),
  ]);
  const plugin = pageMentions(() => ({
    from: 'x.md',
    pages: [],
    link: () => ({ missing: true, icon: '💡' }),
    wiki: () => undefined,
  }));
  const drawn = plugin.getState(EditorState.create({ doc, plugins: [plugin] }))!.find();
  assert.deepEqual(
    drawn.map(({ from, to }) => [from, to]),
    [
      [1, 6],
      [6, 10],
    ],
  );
});

test('Pages are offered by title and file name, a name’s beginning first, then the newest', () => {
  const pages = [
    { path: 'wiki/note.md', modified: 4 },
    { path: 'wiki/long-context.md', title: '長文脈モデル', modified: 1 },
    { path: 'wiki/projects/context-window.md', title: 'Context window', modified: 2 },
    { path: 'journal/2026-12-22.md', title: 'About context', modified: 3 },
  ];
  const paths = (query: string) => pickPages(pages, query, 'wiki/note.md').map((page) => page.path);
  // Without words: the newest first, and never the page being written.
  assert.deepEqual(paths(''), [
    'journal/2026-12-22.md',
    'wiki/projects/context-window.md',
    'wiki/long-context.md',
  ]);
  assert.deepEqual(paths('context'), [
    'wiki/projects/context-window.md',
    'journal/2026-12-22.md',
    'wiki/long-context.md',
  ]);
  assert.deepEqual(paths('長文'), ['wiki/long-context.md']);
  // Full-width letters and several words, which may be in the folder.
  assert.deepEqual(paths('ｗｉｎｄｏｗ projects'), ['wiki/projects/context-window.md']);
  assert.deepEqual(paths('nothing'), []);
  assert.equal(pageName(pages[0]), 'note');
});

test('A wiki link to no page is marked, and says where its page would be', () => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.node('irori_inline', { value: '[[next|Next]]' })]),
  ]);
  const mentions: Mentions = {
    from: 'wiki/x.md',
    pages: [],
    link: () => undefined,
    wiki: (target) => ({ missing: true, path: pageToBe('wiki/x.md', target) }),
  };
  const plugin = pageMentions(() => mentions);
  let state = EditorState.create({ doc, plugins: [plugin] });
  state = state.apply(state.tr.setMeta(mentionsChanged, true));
  const drawn = plugin.getState(state)!.find();
  assert.deepEqual(
    drawn.map((mark) => [mark.from, mark.to]),
    [[1, 2]],
  );
  assert.equal(wikiMention(mentions, '[[next|Next]]')?.path, 'wiki/next.md');
  assert.equal(wikiMention(mentions, '![[next]]'), undefined);
});

test('A page to be is named beside the note, never outside the vault or in a hidden folder', () => {
  assert.equal(pageToBe('wiki/x.md', '追試の手順'), 'wiki/追試の手順.md');
  assert.equal(pageToBe('x.md', 'a.md'), 'a.md');
  assert.equal(pageToBe('wiki/x.md', 'plans/next'), 'plans/next.md');
  for (const name of ['', '../next', '/next', '.git/next', 'plans/', 'a:b'])
    assert.equal(pageToBe('wiki/x.md', name), undefined, name);
});
