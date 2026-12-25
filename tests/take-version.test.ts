import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fragment, Schema, Slice, type Node } from '@milkdown/kit/prose/model';
import {
  EditorState,
  NodeSelection,
  Plugin,
  TextSelection,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { ReplaceStep } from '@milkdown/kit/prose/transform';
import { closeHistory, history, redo, undo } from '@milkdown/kit/prose/history';
import { takeEmptyLine } from '../src/editor/images';
import { asVersion, takeVersion } from '../src/editor/take-version';
import { ownUndo } from '../src/editor/own-undo';
import { textChanges, wholeWords } from '../src/domain/text-changes';
import { mergeTexts } from '../src/domain/merge-text';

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
    table: { group: 'block', content: 'table_row+', tableRole: 'table' },
    table_row: { content: 'table_cell+', tableRole: 'row' },
    table_cell: { content: 'paragraph', tableRole: 'cell' },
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
const row = (...cells: string[]) =>
  schema.node(
    'table_row',
    null,
    cells.map((text) => schema.node('table_cell', null, [p(text)])),
  );
const table = (...rows: Node[]) => schema.node('table', null, rows);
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
    plugins: [history(), ownUndo()],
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

test('A line the version still has keeps the cursor, though its list was made into others', () => {
  const parts = ul(li('会場を決める'), li('資料を作る'));
  for (const mine of ['案内を作る|', '|案内を作る'])
    for (const next of [
      doc(p('準備'), parts, ul(li(mine))),
      doc(h('準備'), parts, p(mine)),
      doc(ul(li('準備'), ...parts.children), p('このあと'), ul(li(mine))),
    ]) {
      const taken = take(stateOf(doc(ul(li('準備', parts), li(mine)))), cursorIn(next).doc);
      assert.equal(shown(taken), next.toString());
    }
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

/** What the person types: letters at the cursor, and an Enter for each line break. */
function typed(state: EditorState, text: string) {
  for (const letter of text) {
    const { $from, from } = state.selection;
    const inItem = $from.depth > 1 && $from.node(-1).type.name === 'list_item';
    state = state.apply(
      letter === '\n' ? state.tr.split(from, inItem ? 2 : 1) : state.tr.insertText(letter),
    );
  }
  return state;
}
/** The states an undo (or a redo) goes through, until there is nothing left to take back. */
function steps(state: EditorState, command = undo) {
  const states: EditorState[] = [];
  while (command(state, (tr) => states.push((state = state.apply(tr)))));
  return states;
}

test('Undo leaves the words of a version that stand among those the person wrote', () => {
  const [abc, answer] = [p('abc'), p('ANSWER of the agent')];
  for (const [start, text, version, undone] of [
    // An answer on the line that was left open for it, after a space and without one.
    [doc(p('|')), 'Question: ', doc(p('Question: ANSWER of the agent')), doc(answer)],
    [
      doc(p('abc|')),
      '\nQuestion:',
      doc(abc, p('Question: ANSWER of the agent')),
      doc(abc, p(' ANSWER of the agent')),
    ],
    [
      doc(p('abc|')),
      ' todo ',
      doc(p('abc todo ANSWER of the agent')),
      doc(p('abc ANSWER of the agent')),
    ],
    // A paragraph between the person's, above it, and several with a list.
    [doc(p('abc|')), '\none\ntwo', doc(abc, p('one'), answer, p('two')), doc(abc, answer)],
    [doc(p('abc|')), '\none', doc(abc, answer, p('one')), doc(abc, answer)],
    [
      doc(p('abc|')),
      '\nPlan\nlast',
      doc(abc, p('Plan'), answer, p('MORE'), ul(li('LIST')), p('last')),
      doc(abc, answer, p('MORE'), ul(li('LIST'))),
    ],
    // An item between the person's, and one under theirs.
    [
      doc(ul(li('first|'))),
      '\none\ntwo',
      doc(ul(li('first'), li('one'), li('ANSWER'), li('two'))),
      doc(ul(li('first'), li('ANSWER'))),
    ],
    [
      doc(ul(li('first|'))),
      '\none',
      doc(ul(li('first'), li('one', ul(li('ANSWER'))))),
      doc(ul(li('first', ul(li('ANSWER'))))),
    ],
    // Words inside the sentence, a word made another, and words that stood apart.
    [
      doc(p('abc|')),
      ' apples and pears',
      doc(p('abc apples (ANSWER) and pears')),
      doc(p('abc (ANSWER)')),
    ],
    [doc(p('abc|')), ' I recieve it', doc(p('abc I receive it')), doc(p('abc receive'))],
    [doc(p('abc| def')), ' one two', doc(p('abc one ANSWER two def')), doc(p('abc ANSWER def'))],
    [doc(p('abc|')), ' one ', doc(p('abc one ANSWER')), doc(p('abc ANSWER'))],
    // The rest of a line parted by the person stays below it.
    [
      doc(p('abc|def')),
      '\none\n',
      doc(abc, p('one'), answer, p('def')),
      doc(abc, answer, p('def')),
    ],
  ] as [Node, string, Node, Node][]) {
    const written = typed(stateOf(start), text);
    const state = take(written, version);
    const taken = state.doc.toString();
    const back = steps(state);
    const name = `${JSON.stringify(text)} in ${taken}`;
    assert.equal(back.at(-1)!.doc.toString(), undone.toString(), name);
    back.at(-1)!.doc.check();
    // And doing it again brings back the page as it was.
    assert.equal(steps(back.at(-1)!, redo).at(-1)!.doc.toString(), taken, name);
  }
});

test('Undo puts back no words the version has put back', () => {
  const cut = (marked: Node) => {
    const state = selecting(marked).reconfigure({ plugins: [history(), ownUndo()] });
    return state.apply(state.tr.deleteSelection());
  };
  const start = doc(p('abc ‹KEEP ›def'), p('end'));
  const version = doc(p('abc KEEP def'), p('end, more'));
  assert.equal(steps(take(cut(start), version)).length, 0);
  // A paragraph, back in its place or in another.
  const gone = doc(p('one‹'), p('WHOLE paragraph›'), p('end'));
  for (const back of [
    doc(p('one'), p('WHOLE paragraph'), p('end')),
    doc(p('one'), p('end'), p('WHOLE paragraph')),
  ])
    assert.equal(steps(take(cut(gone), back)).length, 0);
  // Half of what was cut is back: it cannot be told what the rest belongs to.
  assert.equal(steps(take(cut(doc(p('abc ‹KEEP def› ghi'))), doc(p('abc KEEP ghi')))).length, 0);
  // Other words in the line are no reason to leave it out.
  const [back] = steps(take(cut(start), doc(p('abc def, more'), p('end'))));
  assert.equal(back.doc.toString(), doc(p('abc KEEP def, more'), p('end')).toString());
});

test('Undo puts nothing beside the older form of it that a version brings back', () => {
  const file = doc(p('alpha one'), p('beta two'), ul(li('gamma three')), h('delta four'));
  const start = EditorState.create({ doc: file, plugins: [history(), ownUndo()] });
  const apply = (state: EditorState, tr: Transaction) => state.apply(closeHistory(tr));
  const endOf = ({ doc }: EditorState, word: string) => {
    let at = 0;
    doc.descendants(({ text }, pos) => {
      if (text?.includes(word)) at = pos + text.indexOf(word) + word.length;
    });
    return at;
  };
  const cut = (state: EditorState, from: string, to: string) =>
    apply(state, state.tr.delete(endOf(state, from), endOf(state, to)));
  const longer = apply(start, start.tr.insertText(' NEW', endOf(start, 'two')));
  const joined = apply(start, start.tr.join(file.child(0).nodeSize));
  for (const [name, state] of Object.entries({
    'a line made longer': cut(longer, 'one', 'NEW'),
    'a line made shorter': cut(cut(start, 'beta', 'two'), 'one', 'beta'),
    'a word where two lines were made one': cut(joined, 'alpha', 'one'),
    'from a line into a list': cut(start, 'beta', 'gamma'),
  })) {
    const taken = take(state, doc(...file.children, p('ANSWER')));
    for (const { doc } of [taken, ...steps(taken)]) {
      const words = doc.textBetween(0, doc.content.size, ' ').match(/[a-z]+/gi)!;
      assert.equal(new Set(words).size, words.length, `${name}: ${words.join(' ')}`);
      assert.ok(words.includes('ANSWER'), name);
    }
  }
});

test('A block that was moved is moved back as it was, or stays with what the version changed in it', () => {
  const start = doc(p('one'), p('two words|'), p('three'));
  const moved = (state: EditorState) => {
    const block = state.doc.child(1);
    const from = state.doc.child(0).nodeSize;
    const tr = state.tr.delete(from, from + block.nodeSize);
    return state.apply(tr.insert(tr.doc.content.size, block));
  };
  const after = [p('one'), p('three')];
  const [back] = steps(take(moved(stateOf(start)), doc(p('one, more'), after[1], p('two words'))));
  assert.equal(back.doc.toString(), doc(p('one, more'), p('two words'), p('three')).toString());
  const changed = doc(...after, p('two other words'));
  assert.equal(steps(take(moved(stateOf(start)), changed)).length, 0);
});

test('Undo leaves two blocks with the same words, though a version moved the other', () => {
  const [one, two] = [p('the same words'), p(bold('the same words'))];
  const ends = [p('first'), p('second'), p('last')];
  const start = EditorState.create({
    doc: doc(ends[0], ends[1], one, two, ends[2]),
    plugins: [history(), ownUndo()],
  });
  const at = start.doc.content.size - ends[2].nodeSize - two.nodeSize;
  const cut = () => start.tr.delete(at, at + two.nodeSize);
  // The person moves one of them or takes it out, and the agent moves the other.
  for (const [mine, version] of [
    [cut().insert(at - one.nodeSize, two), doc(ends[0], one, ends[1], two, ends[2])],
    [cut(), doc(ends[0], one, ends[1], ends[2])],
  ] as const) {
    const [back] = steps(take(start.apply(mine), version));
    const both = doc(ends[0], one, ends[1], two, ends[2]);
    assert.equal(back?.doc.toString(), both.toString());
  }
});

test('Undo leaves the only one of a line that was moved or doubled when an older version is back', () => {
  const lines = ['one', 'two', 'three', 'four'].map((text) => p(text));
  const start = EditorState.create({ doc: doc(...lines), plugins: [history(), ownUndo()] });
  const apply = (state: EditorState, tr: Transaction) => state.apply(closeHistory(tr));
  const at = lines[0].nodeSize;
  const moved = start.tr.delete(at, at + lines[1].nodeSize);
  moved.insert(moved.doc.content.size, lines[1]);
  const doubled = apply(start, start.tr.insert(at, lines[1]));
  const longer = apply(doubled, doubled.tr.insertText(' NEW', at + 1 + 'two'.length));
  for (const state of [apply(start, moved), doubled, longer]) {
    for (const version of [doc(...lines), doc(...lines, p('ANSWER')), doc(p('ANSWER'), ...lines)])
      assert.equal(steps(take(state, version)).length, 0);
    // One made from the page as it is leaves every edit to undo.
    const undone = steps(take(state, doc(...state.doc.children, p('ANSWER'))));
    assert.equal(undone.at(-1)?.doc.toString(), doc(...lines, p('ANSWER')).toString());
  }
});

test('Undo knows what became of a line that a version took out of a list or put back itself', () => {
  const own = (state: EditorState, tr: Transaction) => state.apply(closeHistory(tr));
  const [one, two] = [p('one'), p('two')];
  let state = typed(stateOf(doc(p('one|'), two)), ' mine');
  const [from, to] = [state.doc.child(0).nodeSize, state.doc.content.size];
  const line = state.doc.resolve(from + 1).blockRange(state.doc.resolve(to - 1))!;
  const list = [schema.nodes.bullet_list, schema.nodes.list_item].map((type) => ({ type }));
  state = own(state, state.tr.wrap(line, list));
  state = take(take(state, doc(p('one mine'))), doc(p('one mine'), p('ANSWER')));
  const back = steps(state);
  assert.deepEqual(
    back.map((it) => it.doc.toString()),
    [doc(one, p('ANSWER')).toString()],
  );
  // Nothing is taken out of another line for what was typed in the one that is back.
  const last = p('the last words of the note');
  state = typed(stateOf(doc(p('KEEP this|'), last)), ' mine');
  state = own(state, state.tr.replaceWith(0, state.doc.child(0).nodeSize, two));
  state = take(state, doc(p('KEEP this mine'), two, last));
  assert.deepEqual(
    steps(state).map((it) => it.doc.toString()),
    [doc(p('KEEP this mine'), last).toString()],
  );
});

test('A version is taken in though the history cannot be written again', () => {
  class Odd extends ReplaceStep {
    override invert(doc: Node) {
      const { from, to, slice } = super.invert(doc) as ReplaceStep;
      return new Odd(from, to, slice);
    }
    override map(): never {
      throw new RangeError('no such place');
    }
  }
  const state = stateOf(doc(p('one|')));
  const tr = state.tr.step(new Odd(4, 4, new Slice(Fragment.from(schema.text(' mine')), 0, 0)));
  const taken = take(state.apply(tr), doc(p('one mine'), p('ANSWER')));
  assert.equal(steps(taken).length, 0);
});

test('A version chosen in place of what was written ends the undo history', () => {
  const state = typed(stateOf(doc(p('abc|'), p('def'))), ' mine');
  const chosen = state.apply(
    takeVersion(state, doc(p('abc'), p('def, theirs')), undefined, true, 'instead'),
  );
  assert.equal(steps(chosen).length, 0);
  const [back] = steps(typed(chosen, ' x'));
  assert.equal(back.doc.toString(), chosen.doc.toString());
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
  const transaction = takeVersion(state, version, doc(h('実験'), ...words));
  const taken = state.apply(transaction);
  assert.equal(taken.doc.toString(), doc(...version.children, p()).toString());
  assert.equal(asVersion(transaction, taken.doc, version).toString(), version.toString());
});

test('Words written on below what is kept as source keep the cursor, not its last line', () => {
  for (const [mine, place] of [
    ['$$\nE\n$$\n\n考察を書く。|', p('考察を書く。|')],
    ['$$\nE\n$$\n\n考察を|書く。', p('考察を|書く。')],
    ['$$\nE\n$$\n\n考察を書く。\n\n|続き。', p('|続き。')],
  ] as [string, Node][]) {
    const more = mine.includes('続き') ? [p('考察を書く。'), p('続き。')] : [p('考察を書く。')];
    const after = take(
      stateOf(doc(source(mine), p('次。'))),
      doc(source('$$\nE\n$$'), ...more, p('次。')),
    );
    assert.ok(shown(after).includes(place.toString()), shown(after));
  }
  // On the blank line below it, the line waits for them.
  const waits = take(
    stateOf(doc(source('$$\nE\n$$\n\n|'), p('次。'))),
    doc(source('$$\nF\n$$'), p('次。')),
  );
  assert.equal(shown(waits), doc(source('$$\nF\n$$\n\n|'), p('次。')).toString());
});

test('A list, a quote or a table that is kept as source has the cursor at the same words', () => {
  for (const [start, version] of [
    // The same words stand in it more than once, and short ones beside their marks.
    [
      ul(li('買う'), li('買う'), li('買う|')),
      source('- [ ] 買う {{date}}\n- [ ] 買う\n- [ ] 買う|'),
    ],
    [ul(li('one'), li('|two')), source('- one $$x$$\n- |two')],
    [quote(p('one'), p('two|')), source('> one {{date}}\n>\n> two|')],
    [ul(li('one'), li('|')), source('- one {{date}}\n- |<br />')],
    // And back.
    [source('- one {{date}}\n- two|'), ul(li('one'), li('two|'))],
  ]) {
    const { doc: next } = cursorIn(doc(h('題'), version, p('後。')));
    const taken = take(stateOf(doc(h('計画'), start, p('後。'))), next);
    assert.equal(shown(taken), doc(h('題'), version, p('後。')).toString());
  }
  const rows = '| a {{date}} | b | c |\n| - | - | - |\n| 1 | 1 | 1 |';
  const { $head } = take(
    stateOf(doc(table(row('a', 'b', 'c'), row('1', '1|', '1')))),
    doc(source(rows)),
  ).selection;
  assert.equal($head.parentOffset, rows.lastIndexOf(' | 1 |'));
});

/** A document whose selection runs from `‹` to `›`, or the other way round. */
function selecting(marked: Node, backwards = false) {
  const at = ['‹', '›'].map((mark) => {
    let found = -1;
    marked.descendants((node, pos) => {
      if (node.isText && node.text!.includes(mark)) found = pos + node.text!.indexOf(mark);
    });
    return found;
  });
  const start = EditorState.create({ doc: marked });
  const { doc } = start.apply(start.tr.delete(at[1], at[1] + 1).delete(at[0], at[0] + 1));
  const [from, to] = [at[0], at[1] - 1];
  return EditorState.create({
    doc,
    selection: backwards
      ? TextSelection.create(doc, to, from)
      : TextSelection.create(doc, from, to),
  });
}

test('The next letter takes the place of the words selected, or of none', () => {
  const list = ul(li('one'), li('two'), li('‹three› items'));
  const [first, second] = [p('一‹つ目の段落。'), p('二つ目の›段落。')];
  for (const [start, version, held] of [
    // Written anew, or made source: the words where they are now.
    [doc(p('‹We› should ask Sato.'), p('後。')), doc(p('Nobody needs to phone.'), p('後。')), ''],
    [doc(p('We should ask ‹Sato›.'), p('後。')), doc(p('Nobody needs to phone.'), p('後。')), ''],
    [doc(p('‹We should› ask.')), doc(ul(li('We should ask.'))), 'We should'],
    [doc(h('題'), list), doc(h('新題'), source('- one {{date}}\n- two\n- three items')), 'three'],
    // What stands beside them is not selected with them, nor what was put between them.
    [doc(p('the ‹budget› now')), doc(p('the final budget is now')), 'budget'],
    [doc(p('ask ‹about the budget› now')), doc(p('ask about the final budget now')), ''],
    [doc(p('the ‹budget› now')), doc(p('the costs now')), ''],
    // Over several blocks.
    [
      doc(first, second),
      doc(p('足した段落。'), p('一つ目の段落。'), p('二つ目の段落。')),
      'つ目の段落。\n二つ目の',
    ],
    [doc(first, second), doc(p('一つ目の段落。'), p('足した段落。'), p('二つ目の段落。')), ''],
    [doc(first, second), doc(p('二つ目の段落。'), p('一つ目の段落。')), ''],
    [
      doc(first, p('間。'), second),
      doc(p('一つ目の段落。'), p('二つ目の段落。')),
      'つ目の段落。\n二つ目の',
    ],
  ] as [Node, Node, string][])
    for (const backwards of [false, true]) {
      const state = selecting(start, backwards);
      const taken = take(state, version);
      const { from, to, anchor, head } = taken.selection;
      const name = `${start} -> ${taken.doc} ${from}-${to}`;
      assert.equal(taken.doc.textBetween(from, to, '\n'), held, name);
      if (held) assert.equal(anchor > head, backwards, name);
      assert.ok(taken.selection instanceof TextSelection, name);
    }
});

test('An image that takes the place of the selected one is not typed over', () => {
  const image = (src: string) => schema.node('image-block', { src });
  const start = doc(p('前。'), image('a.png'), image('b.png'), p('後。'));
  const state = EditorState.create({ doc: start, selection: NodeSelection.create(start, 4) });
  for (const version of [
    doc(p('前。'), image('a2.png'), image('b.png'), p('後。')),
    doc(p('前。'), image('b.png'), p('後。')),
  ])
    assert.ok(take(state, version).selection instanceof TextSelection);
  // Nothing but an image is left: there is a line to write on after it.
  const alone = take(stateOf(doc(p('書いている|文。'))), doc(image('a.png')));
  assert.equal(shown(alone), doc(image('a.png'), p('|')).toString());
});

test('An image an agent adds beside the empty line the cursor is on leaves the line; a pasted one takes it', () => {
  const image = schema.node('image-block', { src: 'a.png' });
  const plugins = [new Plugin({ appendTransaction: takeEmptyLine })];
  const about = stateOf(doc(p('前。'), p('|'), p('後。'))).reconfigure({ plugins });
  const added = take(about, doc(p('前。'), p(), image, p('後。')));
  assert.equal(shown(added), doc(p('前。'), p('|'), image, p('後。')).toString());
  const pasted = about.apply(about.tr.insert(about.selection.from + 1, image));
  assert.equal(pasted.doc.toString(), doc(p('前。'), image, p('後。')).toString());
  // At the note's end the line below it is where the writing goes on.
  const last = stateOf(doc(p('前。'), p('|'))).reconfigure({ plugins });
  const at = last.selection.from - 1;
  const { tr } = last;
  tr.replaceWith(at, at + 2, [image, p()]);
  tr.setSelection(TextSelection.create(tr.doc, at + image.nodeSize + 1));
  assert.equal(shown(last.apply(tr)), doc(p('前。'), image, p('|')).toString());
});

test('The empty line the cursor is on stays when the version does not have it', () => {
  const piece = schema.node('piece', { value: '[[ノート]]' });
  for (const [start, version, expected] of [
    [
      doc(p('前。'), p('|'), h('次の見出し')),
      doc(p('前。'), h('次の見出し')),
      doc(p('前。'), p('|'), h('次の見出し')),
    ],
    [
      doc(p('前。'), p('|'), p('後。')),
      doc(p('前。'), p('足した段落。'), p('後。')),
      doc(p('前。'), p('|'), p('足した段落。'), p('後。')),
    ],
    // A line that is only a piece is no empty line that was filled.
    [
      doc(p('前。'), p('|'), p('後。')),
      doc(p('前。'), p(piece), p('後。')),
      doc(p('前。'), p('|'), p(piece), p('後。')),
    ],
    [
      doc(ul(li('a'), li('b'), li('|')), p('後。')),
      doc(ul(li('a'), li('b を直した')), p('後。')),
      doc(ul(li('a'), li('b を直した'), li('|')), p('後。')),
    ],
    [
      doc(p('前。'), ul(li('|')), p('後。')),
      doc(p('前。'), p('後。')),
      doc(p('前。'), ul(li('|')), p('後。')),
    ],
    // Its list is gone: a line of its own there.
    [
      doc(p('前。'), ul(li('a'), li('|')), p('後。')),
      doc(p('前。'), source('<b>x</b>'), p('後。')),
      doc(p('前。'), source('<b>x</b>'), p('|'), p('後。')),
    ],
    // A table keeps its columns: in the cell that is there now, or below the table.
    [doc(table(row('a', '|'))), doc(table(row('a', 'b'))), doc(table(row('a', '|b')))],
    [
      doc(table(row('a', 'b'), row('c', '|')), p('後。')),
      doc(table(row('a', 'b')), p('後。')),
      doc(table(row('a', 'b')), p('|'), p('後。')),
    ],
  ]) {
    const state = stateOf(start);
    const transaction = takeVersion(state, version);
    const taken = state.apply(transaction);
    assert.equal(shown(taken), expected.toString());
    // It is the page's only: the note writes from the version as it is in the file.
    assert.equal(asVersion(transaction, taken.doc, version).toString(), version.toString());
  }
});

test('An empty line where a cursor was only left is as the version has it', () => {
  for (const [start, version] of [
    [doc(h('|'), p('本文。')), doc(h('今週の計画'), p('本文。'))],
    [doc(p('前。'), ul(li('a'), li('|'))), doc(p('前。'), ul(li('a'), li('b')))],
    [doc(p('前。'), code('|'), p('後。')), doc(p('前。'), p('後。'))],
  ]) {
    const state = stateOf(start);
    const taken = state.apply(takeVersion(state, version, undefined, false));
    assert.equal(taken.doc.toString(), version.toString());
  }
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
    const transaction = takeVersion(state, version);
    const taken = state.apply(transaction);
    taken.doc.check();
    // The page has the version, and at most the empty line someone is about to write on.
    assert.ok(taken.doc.childCount - version.childCount <= 1, `round ${round}`);
    const text = asRead(asVersion(transaction, taken.doc, version));
    assert.ok(text.eq(version), `round ${round}:\n${text}\n${version}`);
    const words = (node: Node) => node.textContent.replace(/\s/g, '');
    assert.equal(words(taken.doc), words(version), `round ${round}`);
    if (state.selection instanceof TextSelection) {
      assert.ok(taken.selection instanceof TextSelection, `round ${round}`);
      assert.ok(taken.selection.$head.parent.inlineContent, `round ${round}`);
    }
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
  // As the source view takes them in: a line from the first word that differs to the last.
  const whole = (a: string, b: string) => wholeWords(a, textChanges(a, b));
  assert.deepEqual(whole(before, after), [
    { from: 6, to: 6, insert: '足した行。\n' },
    { from: 12, to: 18, insert: 'いま書いている文、続き' },
    { from: 23, to: 23, insert: '\n' },
  ]);
  assert.deepEqual(whole('See Tuesday.\nI recieve it.\n', 'See Thursday, ok.\nI receive it.\n'), [
    { from: 4, to: 11, insert: 'Thursday, ok' },
    { from: 15, to: 22, insert: 'receive' },
  ]);
  for (const [a, b] of [
    [before, after],
    [after, before],
    ['', 'a\n'],
    ['a\n', ''],
    ['a\r\nb', 'a\r\nb\r\nc'],
    ['😀い', 'い😀い'],
    ['same', 'same'],
    ['a b\nc d\n', 'a c\n\nc b d'],
    ['\na', 'b'],
  ]) {
    assert.equal(apply(a, textChanges(a, b)), b);
    assert.equal(apply(a, whole(a, b)), b);
  }
});

test('With two writers no word is lost, and undo takes back only one’s own', () => {
  const next = random(20261225);
  const below = (limit: number) => Math.floor(next() * limit);
  let word = 0;
  // A page of paragraphs, as the file has it and as the editor holds it.
  const written = (page: Node) => page.children.map((block) => `${block.textContent}\n\n`).join('');
  const read = (text: string) =>
    doc(
      ...text
        .split(/\n+/)
        .filter(Boolean)
        .map((line) => p(line)),
    );
  let joined = 0;
  for (let round = 0; round < 500; round++) {
    const base = doc(...Array.from({ length: 2 + below(10) }, () => p(`b${word++} end`)));
    let state = EditorState.create({ doc: base, plugins: [history(), ownUndo()] });
    const mine: string[] = [];
    for (let edits = 1 + below(3); edits > 0; edits--) {
      const fresh = `mine${word++} `;
      // At the start of one of the paragraphs.
      let at = 0;
      for (let block = below(state.doc.childCount) - 1; block >= 0; block--)
        at += state.doc.child(block).nodeSize;
      mine.push(fresh);
      const inside = TextSelection.near(state.doc.resolve(at + 1));
      state = state.apply(closeHistory(state.tr.setSelection(inside).insertText(fresh)));
    }
    const lines = written(base).split(/(?<=\n)/);
    const theirs: string[] = [];
    for (let edits = 1 + below(3); edits > 0; edits--) {
      const fresh = `theirs${word++}`;
      theirs.push(fresh);
      const at = below(lines.length / 2 + 1) * 2;
      if (next() < 0.5 || at === lines.length) lines.splice(at, 0, `${fresh}\n`, '\n');
      else lines[at] = lines[at].replace('\n', ` ${fresh}\n`);
    }
    const merged = mergeTexts(written(base), written(state.doc), lines.join(''));
    if (merged === undefined) continue;
    joined++;
    const taken = take(state, read(merged));
    const holds = (page: Node, word: string) => written(page).includes(word.trim());
    for (const one of [...mine, ...theirs])
      assert.ok(holds(taken.doc, one), `round ${round}: ${one}`);
    let undone = taken;
    while (undo(undone, (transaction) => (undone = undone.apply(transaction))));
    for (const one of theirs) assert.ok(holds(undone.doc, one), `round ${round}: undo took ${one}`);
    for (const one of mine) assert.ok(!holds(undone.doc, one), `round ${round}: undo kept ${one}`);
  }
  assert.ok(joined > 150, `${joined} joined`);
});
