import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fragment, Schema, type Node } from '@milkdown/kit/prose/model';
import { EditorState, NodeSelection, Plugin, TextSelection } from '@milkdown/kit/prose/state';
import { history, undo } from '@milkdown/kit/prose/history';
import { takeEmptyLine } from '../src/editor/images';
import { takeVersion } from '../src/editor/take-version';
import { textChanges } from '../src/domain/text-changes';

// An agent's version of the note on show goes into the document the person writes in:
// here on documents like the rich editor's, and on a source's text.

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { level: { default: 1 }, id: { default: '' } },
    },
    blockquote: { group: 'block', content: 'block+' },
    bullet_list: { group: 'block', content: 'list_item+' },
    ordered_list: { group: 'block', content: 'list_item+', attrs: { order: { default: 1 } } },
    list_item: { content: 'paragraph block*', attrs: { checked: { default: null } } },
    code_block: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      attrs: { language: { default: '' } },
    },
    irori_literal: { group: 'block', content: 'text*', marks: '', code: true },
    image: { group: 'block', atom: true, attrs: { src: {} } },
    'image-block': { group: 'block', atom: true, attrs: { src: {} } },
    text: { group: 'inline' },
    piece: { group: 'inline', inline: true, atom: true, attrs: { value: {} } },
  },
  marks: { strong: {}, inlineCode: {}, link: { attrs: { href: {} }, inclusive: false } },
});

type Inline = string | Node;
const inline = (items: Inline[]) =>
  items.filter(Boolean).map((item) => (typeof item === 'string' ? schema.text(item) : item));
const p = (...items: Inline[]) => schema.node('paragraph', null, inline(items));
const h = (text: string, id = '') => schema.node('heading', { level: 2, id }, inline([text]));
const li = (text: string, ...more: Node[]) => schema.node('list_item', null, [p(text), ...more]);
const ul = (...items: Node[]) => schema.node('bullet_list', null, items);
const quote = (...blocks: Node[]) => schema.node('blockquote', null, blocks);
const code = (text: string) => schema.node('code_block', { language: 'ts' }, inline([text]));
const source = (text: string) => schema.node('irori_literal', null, inline([text]));
const bold = (text: string) => schema.text(text, [schema.mark('strong')]);
const link = (text: string) => schema.text(text, [schema.mark('link', { href: 'a.md' })]);
const doc = (...blocks: Node[]) => schema.node('doc', null, blocks);

/** Where `|` stands in a document written with it, and the document without it. */
function cursorIn(marked: Node) {
  let at = -1;
  marked.descendants((node, pos) => {
    if (node.isText && node.text!.includes('|')) at = pos + node.text!.indexOf('|');
  });
  assert.notEqual(at, -1, 'the document marks the cursor');
  const state = EditorState.create({ doc: marked });
  return { at, doc: state.apply(state.tr.delete(at, at + 1)).doc };
}
/** The document with `|` where its cursor is. */
const shown = (state: EditorState) =>
  state.apply(state.tr.insertText('|', state.selection.from)).doc.toString();
const stateOf = (marked: Node) => {
  const { at, doc } = cursorIn(marked);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, at),
    plugins: [history()],
  });
};
/** The version taken in, checked to be exactly it but for an empty line kept at the end. */
function take(state: EditorState, next: Node, file?: Node) {
  const taken = state.apply(takeVersion(state, next, file));
  taken.doc.check();
  return taken;
}

test('What changed around the cursor leaves it at the same words', () => {
  const start = [h('計画'), p('一段落目。'), p('書いている|文。'), p('後ろの段落。')];
  for (const [name, next, expected] of [
    [
      'above',
      doc(
        h('計画'),
        p('足された段落。'),
        p('一段落目を直した。'),
        p('書いている文。'),
        p('後ろの段落。'),
      ),
      doc(
        h('計画'),
        p('足された段落。'),
        p('一段落目を直した。'),
        p('書いている|文。'),
        p('後ろの段落。'),
      ),
    ],
    [
      'below',
      doc(h('計画'), p('一段落目。'), p('書いている文。'), p('後ろの段落。'), ul(li('要約'))),
      doc(h('計画'), p('一段落目。'), p('書いている|文。'), p('後ろの段落。'), ul(li('要約'))),
    ],
    [
      'on both sides in its own line',
      doc(h('計画'), p('一段落目。'), p('いま書いている文、つづき。'), p('後ろの段落。')),
      doc(h('計画'), p('一段落目。'), p('いま書いている|文、つづき。'), p('後ろの段落。')),
    ],
    ['everything else gone', doc(p('書いている文。')), doc(p('書いている|文。'))],
  ] as [string, Node, Node][]) {
    const taken = take(stateOf(doc(...start)), next);
    assert.equal(taken.doc.toString(), next.toString(), name);
    assert.equal(shown(taken), expected.toString(), name);
  }
});

test('Words written right after the cursor come after it; a line pushed down keeps it at its start', () => {
  const end = take(stateOf(doc(p('一文目。|'))), doc(p('一文目。エージェントの追記。')));
  assert.equal(shown(end), doc(p('一文目。|エージェントの追記。')).toString());
  const start = take(stateOf(doc(p('|本文。'))), doc(p('前置き。本文。')));
  assert.equal(shown(start), doc(p('前置き。|本文。')).toString());
});

test('Words the cursor is in that were made a link, a list or a quote, or moved, still have it', () => {
  const start = doc(h('計画'), p('長文脈の評|価を見直す。'), p('別の段落の文。'));
  for (const next of [
    doc(h('計画'), p(link('長文脈の評|価'), 'を見直す。'), p('別の段落の文。')),
    doc(h('計画'), ul(li('長文脈の評|価を見直す。'), li('別の段落の文。'))),
    doc(h('計画'), quote(p('長文脈の評|価を見直す。')), p('別の段落の文。')),
    doc(h('計画'), p('別の段落の文。'), p('長文脈の評|価を見直す。')),
    doc(h('計画'), h('長文脈の評|価を見直す。'), p('別の段落の文。')),
  ]) {
    const { doc: version } = cursorIn(next);
    const taken = take(stateOf(start), version);
    assert.equal(taken.doc.toString(), version.toString());
    assert.equal(shown(taken), next.toString());
  }
});

test('A line that is gone leaves the cursor where it was, not in another line much like it', () => {
  const like = p('今日は評価の表を作った。');
  const taken = take(
    stateOf(doc(like, p('間の段落。'), p('今日は評価の表を直した。|'), p('後ろの段落。'))),
    doc(like, p('間の段落。'), p('後ろの段落。')),
  );
  assert.equal(shown(taken), doc(like, p('間の段落。'), p('|後ろの段落。')).toString());
});

test('A line begun at the end, and a space typed after the words, wait for what is typed next', () => {
  const { at, doc: written } = cursorIn(doc(p('一文目。'), p('|')));
  const state = EditorState.create({ doc: written, selection: TextSelection.create(written, at) });
  // The empty line is not in the file: what is added at its end comes before the line.
  const taken = take(state, doc(p('一文目。'), ul(li('要約'))), doc(p('一文目。')));
  assert.equal(shown(taken), doc(p('一文目。'), ul(li('要約')), p('|')).toString());
  const spaced = take(stateOf(doc(p('hello |'), p('next'))), doc(p('hello'), p('changed')));
  assert.equal(shown(spaced), doc(p('hello |'), p('changed')).toString());
});

test('Undo takes back what the person wrote and nothing of the version', () => {
  let state = stateOf(doc(p('一段落目。'), p('書いた。|'), p('最後。')));
  state = state.apply(state.tr.insertText('続き。'));
  state = take(state, doc(p('一段落目を直した。'), p('書いた。続き。'), p('最後。'), p('要約。')));
  assert.equal(
    undo(state, (tr) => {
      state = state.apply(tr);
    }),
    true,
  );
  assert.equal(
    state.doc.toString(),
    doc(p('一段落目を直した。'), p('書いた。'), p('最後。'), p('要約。')).toString(),
  );
  assert.equal(
    undo(state, () => {}),
    false,
    'the version is no step of its own',
  );
});

test('Blocks that say the same stay the same, whatever the editor keeps beside them', () => {
  // A heading's id, and a piece being typed that the file already reads as one.
  const state = stateOf(doc(h('計画', 'plan'), p('[[ノー|ト]]'), p('後ろ。')));
  const piece = schema.node('piece', { value: '[[ノート]]' });
  const file = doc(h('計画'), p(piece), p('後ろ。'));
  const taken = take(state, doc(h('計画'), p(piece), p('後ろを直した。')), file);
  assert.equal(taken.doc.child(0), state.doc.child(0));
  assert.equal(taken.doc.child(1), state.doc.child(1));
  assert.equal(shown(taken), doc(h('計画'), p('[[ノー|ト]]'), p('後ろを直した。')).toString());
});

test('A selected block stays selected, and what the next letter is to be stays so', () => {
  const start = doc(p('前。'), schema.node('image', { src: 'a.png' }), p('後。'));
  const state = EditorState.create({ doc: start, selection: NodeSelection.create(start, 4) });
  const taken = take(state, doc(p('前を直した。'), start.child(1), p('後。')));
  assert.ok(taken.selection instanceof NodeSelection);
  assert.equal(taken.selection.node.type.name, 'image');
  let typing = stateOf(doc(p('太字を|')));
  typing = typing.apply(typing.tr.addStoredMark(schema.mark('strong')));
  typing = take(typing, doc(p('太字を'), p('追記。')));
  assert.deepEqual(
    typing.storedMarks?.map((mark) => mark.type.name),
    ['strong'],
  );
});

test('An image an agent adds beside the empty line the cursor is on leaves the line; a pasted one takes it', () => {
  const image = schema.node('image-block', { src: 'a.png' });
  const plugins = [new Plugin({ appendTransaction: takeEmptyLine })];
  const about = stateOf(doc(p('前。'), p('|'), p('後。'))).reconfigure({ plugins });
  const added = take(about, doc(p('前。'), p(), image, p('後。')));
  assert.equal(shown(added), doc(p('前。'), p('|'), image, p('後。')).toString());
  const pasted = about.apply(about.tr.insert(about.selection.from + 1, image));
  assert.equal(pasted.doc.toString(), doc(p('前。'), image, p('後。')).toString());
});

test('Words written on below what is kept as source are taken in once, each block beside its own', () => {
  const below = doc(
    h('実験'),
    source('$$\nE\n$$\n\n考察を書く。'),
    p('次の段落。'),
    p('最後。'),
    p('|'),
  );
  const words = [source('$$\nE\n$$'), p('考察を書く。'), p('次の段落。'), p('最後。')];
  // The note has as many blocks as the file only because of the empty line at its end.
  const version = doc(h('新しい題'), ...words);
  const state = stateOf(below);
  const taken = take(state, version, doc(h('実験'), ...words));
  assert.equal(taken.doc.toString(), doc(...version.children, p()).toString());
});

test('A version taken in again and again adds nothing of its own', () => {
  const mark = schema.text('$ ', [schema.mark('inlineCode')]);
  let state = stateOf(doc(p('始まりは|', mark), p(bold(' '))));
  for (const words of ['行頭は', '印は'])
    state = take(state, doc(p(words, mark), p('****')), state.doc);
  assert.equal(state.doc.toString(), doc(p('印は', mark), p('****')).toString());
});

/** The same sequence each run (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('Any version is taken in exactly, with a cursor in a line of text', () => {
  const next = random(20261224);
  const pick = <T>(items: T[]) => items[Math.floor(next() * items.length)];
  const words = ['計画', '評価', '長い', 'note', ' ', '。', '見直す', 'a', '😀', 'の'];
  const text = () => Array.from({ length: Math.floor(next() * 8) }, () => pick(words)).join('');
  const line = () =>
    pick([
      () => [text()],
      () => [text(), bold(`${text()}太`), text()],
      () => [link(`${text()}先`), text()],
      () => [text(), schema.node('piece', { value: pick(['[[a]]', '[^1]']) })],
    ])();
  const block = (depth = 0): Node =>
    pick([
      () => p(...line()),
      () => p(...line()),
      () => h(`${text()}見出し`),
      () => code(text()),
      () => schema.node('image', { src: pick(['a.png', 'b.png']) }),
      ...(depth < 2
        ? [
            () => quote(block(depth + 1), block(depth + 1)),
            () => ul(li(text(), ...(next() < 0.3 ? [block(depth + 1)] : [])), li(text())),
            () => schema.node('ordered_list', null, [li(text())]),
          ]
        : []),
    ])();
  /** A document with some of its blocks changed, moved, removed or added to. */
  const edited = (node: Node): Node => {
    if (node.isText) return next() < 0.2 ? node.mark([]) : node;
    if (node.inlineContent)
      return next() < 0.7 ? node : node.copy(p(...inlineOf(node), text()).content);
    const children: Node[] = [];
    node.forEach((child) => {
      const roll = next();
      if (roll < 0.08 && node.childCount > 1) return;
      if (roll < 0.16)
        children.push(node.type.name === 'doc' ? block() : child.copy(child.content));
      children.push(edited(child));
    });
    if (next() < 0.1) children.reverse();
    try {
      const copy = node.type.create(node.attrs, children);
      copy.check();
      return copy;
    } catch {
      return node;
    }
  };
  const inlineOf = (node: Node) => {
    const items: Node[] = [];
    node.forEach((child) => items.push(child));
    return node.type.name === 'code_block' ? items.map((item) => item.text!) : items;
  };
  /** A document as Markdown reads it: without the spaces at a line's ends. */
  const asRead = (node: Node): Node => {
    if (node.isText || node.isLeaf || node.type.name === 'code_block') return node;
    if (!node.inlineContent) return node.copy(Fragment.from(node.children.map(asRead)));
    const text = node.textBetween(0, node.content.size, '', '\ufffc');
    const from = text.length - text.trimStart().length;
    return node.cut(from, Math.max(from, text.trimEnd().length));
  };
  for (let round = 0; round < 1500; round++) {
    const start = doc(...Array.from({ length: 1 + Math.floor(next() * 7) }, () => block()));
    const version = asRead(next() < 0.1 ? doc(block()) : edited(start));
    let state = EditorState.create({ doc: start, plugins: [history()] });
    const at = Math.floor(next() * (start.content.size + 1));
    state = state.apply(state.tr.setSelection(TextSelection.near(start.resolve(at))));
    const taken = take(state, version);
    const waits = taken.doc.childCount - version.childCount;
    const last = taken.doc.lastChild!;
    assert.ok(waits === 0 || (waits === 1 && !last.textContent.trim()), `round ${round}`);
    const text = asRead(taken.doc.cut(0, taken.doc.content.size - (waits ? last.nodeSize : 0)));
    assert.ok(text.eq(version), `round ${round}:\n${text}\n${version}`);
    if (state.selection instanceof TextSelection && taken.selection instanceof TextSelection)
      assert.ok(taken.selection.$head.parent.inlineContent, `round ${round}`);
  }
});

test('A text becomes another by changing only what differs', () => {
  const apply = (text: string, changes: ReturnType<typeof textChanges>) => {
    let out = '';
    let at = 0;
    for (const { from, to, insert } of changes) {
      assert.ok(from >= at && to >= from, 'in order, without overlaps');
      out += text.slice(at, from) + insert;
      at = to;
    }
    return out + text.slice(at);
  };
  const before = '# 計画\n\n一段落目。\n書いている文。\n最後。';
  const after = '# 計画\n\n足した行。\n一段落目。\nいま書いている文、続き。\n最後。\n';
  assert.deepEqual(textChanges(before, after), [
    { from: 6, to: 6, insert: '足した行。\n' },
    { from: 12, to: 12, insert: 'いま' },
    { from: 18, to: 18, insert: '、続き' },
    { from: 23, to: 23, insert: '\n' },
  ]);
  for (const [a, b] of [
    [before, after],
    [after, before],
    ['', 'a\n'],
    ['a\n', ''],
    ['a\r\nb', 'a\r\nb\r\nc'],
    ['😀い', 'い😀い'],
    ['same', 'same'],
  ])
    assert.equal(apply(a, textChanges(a, b)), b);
});
