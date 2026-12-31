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
import { mergeTexts } from '../src/domain/merge-text';

// An agent's version of the note on show goes into the document the person writes in:
// here on documents like the rich editor's. take-source.test.ts has the source view.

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

test('After a version the cursor is at the same words, wherever they stand now, or where they stood', () => {
  const plan = doc(h('計画'), p('一段落目。'), p('書いている|文。'), p('後ろの段落。'));
  const longer = doc(h('計画'), p('長文脈の評|価を見直す。'), p('別の段落の文。'));
  const like = p('今日は評価の表を作った。');
  const parts = ul(li('会場を決める'), li('資料を作る'));
  const list = (mine: string) => doc(ul(li('準備', parts), li(mine)));
  const formula = '$$\nE\n$$';
  // What it is before, and after: the version is what is there after, without the cursor.
  for (const [name, start, expected] of [
    [
      'changed above',
      plan,
      doc(
        h('計画'),
        p('足された段落。'),
        p('一段落目を直した。'),
        p('書いている|文。'),
        p('後ろの段落。'),
      ),
    ],
    [
      'changed below',
      plan,
      doc(h('計画'), p('一段落目。'), p('書いている|文。'), p('後ろの段落。'), ul(li('要約'))),
    ],
    [
      'on both sides in its own line',
      plan,
      doc(h('計画'), p('一段落目。'), p('いま書いている|文、つづき。'), p('後ろの段落。')),
    ],
    ['everything else gone', plan, doc(p('書いている|文。'))],
    // Exactly where the change is.
    ['words right after it', doc(p('一文目。|')), doc(p('一文目。|エージェントの追記。'))],
    ['words before its line', doc(p('|本文。')), doc(p('前置き。|本文。'))],
    // The words are something else now, or elsewhere.
    ['a link', longer, doc(h('計画'), p(link('長文脈の評|価'), 'を見直す。'), p('別の段落の文。'))],
    ['a list', longer, doc(h('計画'), ul(li('長文脈の評|価を見直す。'), li('別の段落の文。')))],
    ['a quote', longer, doc(h('計画'), quote(p('長文脈の評|価を見直す。')), p('別の段落の文。'))],
    ['moved', longer, doc(h('計画'), p('別の段落の文。'), p('長文脈の評|価を見直す。'))],
    ['a heading', longer, doc(h('計画'), h('長文脈の評|価を見直す。'), p('別の段落の文。'))],
    // Its list was made into others.
    [
      "a list of its own, at the line's end",
      list('案内を作る|'),
      doc(p('準備'), parts, ul(li('案内を作る|'))),
    ],
    [
      "a list of its own, at the line's start",
      list('|案内を作る'),
      doc(ul(li('準備'), ...parts.children), p('このあと'), ul(li('|案内を作る'))),
    ],
    // The words are gone: where they were, and not in another line much like them.
    [
      'gone',
      doc(like, p('間の段落。'), p('今日は評価の表を直した。|'), p('後ろの段落。')),
      doc(like, p('間の段落。'), p('|後ろの段落。')),
    ],
    // Another line is like it, or says the very same.
    [
      'changed in its place, beside a new line more like it',
      doc(p('We asked Sa|to about it.'), p('Last.')),
      doc(p('They ask Sa|to about it now.'), p('Last.'), p('We ask Sato about it.')),
    ],
    [
      'moved, with a line much like it in its place',
      doc(p('We aske|d Sato about it.'), p('The budget is due.'), p('Last.')),
      doc(p('We ask Sato about it.'), p('The budget is due.'), p('We aske|d Sato about it.')),
    ],
    // Written on below what is kept as source, which the file reads as a block of their own.
    [
      'below source, at the end',
      doc(source(`${formula}\n\n考察を書く。|`), p('次。')),
      doc(source(formula), p('考察を書く。|'), p('次。')),
    ],
    [
      'below source, among the words',
      doc(source(`${formula}\n\n考察を|書く。`), p('次。')),
      doc(source(formula), p('考察を|書く。'), p('次。')),
    ],
    [
      'below source, in the second line',
      doc(source(`${formula}\n\n考察を書く。\n\n|続き。`), p('次。')),
      doc(source(formula), p('考察を書く。'), p('|続き。'), p('次。')),
    ],
    // Kept as source, and back. The same words stand in it more than once, and short ones
    // beside their marks.
    [
      'a list with the same words again',
      doc(h('計画'), ul(li('買う'), li('買う'), li('買う|')), p('後。')),
      doc(h('題'), source('- [ ] 買う {{date}}\n- [ ] 買う\n- [ ] 買う|'), p('後。')),
    ],
    [
      'a list as source',
      doc(h('計画'), ul(li('one'), li('|two')), p('後。')),
      doc(h('題'), source('- one $$x$$\n- |two'), p('後。')),
    ],
    [
      'a quote as source',
      doc(h('計画'), quote(p('one'), p('two|')), p('後。')),
      doc(h('題'), source('> one {{date}}\n>\n> two|'), p('後。')),
    ],
    [
      'an empty item as source',
      doc(h('計画'), ul(li('one'), li('|')), p('後。')),
      doc(h('題'), source('- one {{date}}\n- |<br />'), p('後。')),
    ],
    [
      'source as a list',
      doc(h('計画'), source('- one {{date}}\n- two|'), p('後。')),
      doc(h('題'), ul(li('one'), li('two|')), p('後。')),
    ],
  ] as [string, Node, Node][]) {
    const version = cursorIn(expected).doc;
    const taken = take(stateOf(start), version);
    assert.equal(taken.doc.toString(), version.toString(), name);
    assert.equal(shown(taken), expected.toString(), name);
  }
  // A table's cell, whose source has the mark of a cursor in it.
  const rows = '| a {{date}} | b | c |\n| - | - | - |\n| 1 | 1 | 1 |';
  const { $head } = take(
    stateOf(doc(table(row('a', 'b', 'c'), row('1', '1|', '1')))),
    doc(source(rows)),
  ).selection;
  assert.equal($head.parentOffset, rows.lastIndexOf(' | 1 |'), 'a table as source');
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
    // Nothing was written before it: there is nothing to take back.
    [doc(p('abc|')), '', doc(abc, answer), doc(abc, answer)],
    // The version changed the lines around theirs.
    [
      doc(p('一段落目。'), p('書いた。|'), p('最後。')),
      '続き。',
      doc(p('一段落目を直した。'), p('書いた。続き。'), p('最後。'), p('要約。')),
      doc(p('一段落目を直した。'), p('書いた。'), p('最後。'), p('要約。')),
    ],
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
    const back = steps(state).at(-1) ?? state;
    const name = `${JSON.stringify(text)} in ${taken}`;
    assert.equal(back.doc.toString(), undone.toString(), name);
    back.doc.check();
    // And doing it again brings back the page as it was.
    assert.equal((steps(back, redo).at(-1) ?? back).doc.toString(), taken, name);
  }
});

test('Undo puts nothing beside what a version brought back, and takes out no only copy of it', () => {
  const apply = (state: EditorState, tr: Transaction) => state.apply(closeHistory(tr));
  const withUndo = (doc: Node) => EditorState.create({ doc, plugins: [history(), ownUndo()] });
  const cutOut = (marked: Node) => {
    const state = selecting(marked).reconfigure({ plugins: [history(), ownUndo()] });
    return state.apply(state.tr.deleteSelection());
  };
  const words = doc(p('abc ‹KEEP ›def'), p('end'));
  const paragraph = doc(p('one‹'), p('WHOLE paragraph›'), p('end'));
  const lines = ['one', 'two', 'three', 'four'].map((text) => p(text));
  const start = withUndo(doc(...lines));
  const at = lines[0].nodeSize;
  const moving = start.tr.delete(at, at + lines[1].nodeSize);
  const moved = apply(start, moving.insert(moving.doc.content.size, lines[1]));
  const doubled = apply(start, start.tr.insert(at, lines[1]));
  const doubledLonger = apply(doubled, doubled.tr.insertText(' NEW', at + 1 + 'two'.length));
  const older = [doc(...lines), doc(...lines, p('ANSWER')), doc(p('ANSWER'), ...lines)];
  for (const [name, state, versions] of [
    ['words cut', cutOut(words), [doc(p('abc KEEP def'), p('end, more'))]],
    [
      'a paragraph cut, back in its place or in another',
      cutOut(paragraph),
      [
        doc(p('one'), p('WHOLE paragraph'), p('end')),
        doc(p('one'), p('end'), p('WHOLE paragraph')),
      ],
    ],
    [
      'two lines that say the same cut, one of them back',
      cutOut(doc(p('‹KEEP'), p('KEEP›'))),
      [doc(p('KEEP'), p('ANSWER'))],
    ],
    // It cannot be told what the rest belongs to.
    ['half of the words cut', cutOut(doc(p('abc ‹KEEP def› ghi'))), [doc(p('abc KEEP ghi'))]],
    ['a line moved', moved, older],
    ['a line doubled', doubled, older],
    ['a line doubled and made longer', doubledLonger, older],
  ] as [string, EditorState, Node[]][])
    for (const version of versions)
      assert.equal(steps(take(state, version)).length, 0, `${name}: ${version}`);

  // An older form of a line in place of the one it was made into: no word stands twice.
  const file = doc(p('alpha one'), p('beta two'), ul(li('gamma three')), h('delta four'));
  const whole = withUndo(file);
  const endOf = ({ doc }: EditorState, word: string) => {
    let at = 0;
    doc.descendants(({ text }, pos) => {
      if (text?.includes(word)) at = pos + text.indexOf(word) + word.length;
    });
    return at;
  };
  const cut = (state: EditorState, from: string, to: string) =>
    apply(state, state.tr.delete(endOf(state, from), endOf(state, to)));
  const longer = apply(whole, whole.tr.insertText(' NEW', endOf(whole, 'two')));
  const joined = apply(whole, whole.tr.join(file.child(0).nodeSize));
  for (const [name, state] of Object.entries({
    'a line made longer': cut(longer, 'one', 'NEW'),
    'a line made shorter': cut(cut(whole, 'beta', 'two'), 'one', 'beta'),
    'a word where two lines were made one': cut(joined, 'alpha', 'one'),
    'from a line into a list': cut(whole, 'beta', 'gamma'),
  })) {
    const taken = take(state, doc(...file.children, p('ANSWER')));
    for (const { doc } of [taken, ...steps(taken)]) {
      const words = doc.textBetween(0, doc.content.size, ' ').match(/[a-z]+/gi)!;
      assert.equal(new Set(words).size, words.length, `${name}: ${words.join(' ')}`);
      assert.ok(words.includes('ANSWER'), name);
    }
  }

  // A version that brought nothing back leaves every edit to undo, whatever else it changed.
  const [back] = steps(take(cutOut(words), doc(p('abc def, more'), p('end'))));
  assert.equal(back.doc.toString(), doc(p('abc KEEP def, more'), p('end')).toString());
  for (const state of [moved, doubled, doubledLonger]) {
    const undone = steps(take(state, doc(...state.doc.children, p('ANSWER'))));
    assert.equal(undone.at(-1)?.doc.toString(), doc(...lines, p('ANSWER')).toString());
  }
});

test('Undo moves a block back whole beside a version, or leaves it where the version changed it', () => {
  const own = (state: EditorState, tr: Transaction) => state.apply(closeHistory(tr));
  // The person moves the second of three lines to the end.
  const three = stateOf(doc(p('one'), p('two words|'), p('three')));
  const block = three.doc.child(1);
  const from = three.doc.child(0).nodeSize;
  const move = three.tr.delete(from, from + block.nodeSize);
  const moved = three.apply(move.insert(move.doc.content.size, block));

  // Two blocks have the same words: the person moves one or takes it out, the agent moves the other.
  const [same, strong] = [p('the same words'), p(bold('the same words'))];
  const ends = [p('first'), p('second'), p('last')];
  const both = doc(ends[0], same, ends[1], strong, ends[2]);
  const twice = EditorState.create({
    doc: doc(ends[0], ends[1], same, strong, ends[2]),
    plugins: [history(), ownUndo()],
  });
  const at = twice.doc.content.size - ends[2].nodeSize - strong.nodeSize;
  const cut = () => twice.tr.delete(at, at + strong.nodeSize);

  // The person makes a list of two lines, and versions take one out of it.
  const [one, two] = [p('one'), p('two')];
  let list = typed(stateOf(doc(p('one|'), two)), ' mine');
  const [start, end] = [list.doc.child(0).nodeSize, list.doc.content.size];
  const lines = list.doc.resolve(start + 1).blockRange(list.doc.resolve(end - 1))!;
  const types = [schema.nodes.bullet_list, schema.nodes.list_item].map((type) => ({ type }));
  list = own(list, list.tr.wrap(lines, types));

  // The person types in a line and puts another in its place, and a version has it back.
  const last = p('the last words of the note');
  let replaced = typed(stateOf(doc(p('KEEP this|'), last)), ' mine');
  replaced = own(replaced, replaced.tr.replaceWith(0, replaced.doc.child(0).nodeSize, two));

  // The person makes one line of two, and a version writes on both sides of where they met.
  const apart = stateOf(doc(p('We ask |'), p('Sato')));
  const joined = own(apart, apart.tr.join(apart.doc.child(0).nodeSize));

  for (const [name, state, versions, pages] of [
    ['two lines made one', joined, [doc(p('Today we ask Sato at noon'))], []],
    [
      'moved, another line changed',
      moved,
      [doc(p('one, more'), p('three'), p('two words'))],
      [doc(p('one, more'), p('two words'), p('three'))],
    ],
    ['moved and changed', moved, [doc(p('one'), p('three'), p('two other words'))], []],
    ['one of two moved', twice.apply(cut().insert(at - same.nodeSize, strong)), [both], [both]],
    ['one of two cut', twice.apply(cut()), [doc(ends[0], same, ends[1], ends[2])], [both]],
    [
      'taken out of a list by a version',
      list,
      [doc(p('one mine')), doc(p('one mine'), p('ANSWER'))],
      [doc(one, p('ANSWER'))],
    ],
    [
      // Nothing is taken out of another line for what was typed in the one that is back.
      'put back by a version',
      replaced,
      [doc(p('KEEP this mine'), two, last)],
      [doc(p('KEEP this mine'), last)],
    ],
  ] as [string, EditorState, Node[], Node[]][]) {
    const taken = versions.reduce((state, version) => take(state, version), state);
    assert.deepEqual(
      steps(taken).map(({ doc }) => doc.toString()),
      pages.map(String),
      name,
    );
  }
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

test('Blocks a version does not change stay as they are: a heading its id, a link being typed its letters', () => {
  // A heading's id, and a piece being typed that the file already reads as one.
  const state = stateOf(doc(h('計画', 'plan'), p('[[ノー|ト]]'), p('後ろ。')));
  const piece = schema.node('piece', { value: '[[ノート]]' });
  const file = doc(h('計画'), p(piece), p('後ろ。'));
  const taken = take(state, doc(h('計画'), p(piece), p('後ろを直した。')), file);
  assert.ok(taken.doc.child(0) === state.doc.child(0), 'the heading');
  assert.ok(taken.doc.child(1) === state.doc.child(1), 'the line with the link');
  assert.equal(shown(taken), doc(h('計画'), p('[[ノー|ト]]'), p('後ろを直した。')).toString());
});

test('A page is exactly the version beside the file it was written as, however often one is taken in', () => {
  // Words typed on below what is kept as source are a block of their own in the file, and
  // the page has as many blocks as the file only because of the empty line at its end.
  const words = [source('$$\nE\n$$'), p('考察を書く。'), p('次の段落。'), p('最後。')];
  const below = [source('$$\nE\n$$\n\n考察を書く。'), ...words.slice(2)];
  const version = doc(h('新しい題'), ...words);
  let state = stateOf(doc(h('実験'), ...below, p('|')));
  const transaction = takeVersion(state, version, doc(h('実験'), ...words));
  const taken = state.apply(transaction);
  assert.equal(taken.doc.toString(), doc(...version.children, p()).toString());
  assert.equal(asVersion(transaction, taken.doc, version).toString(), version.toString());
  // One after the other: no space and no mark is added.
  const mark = schema.text('$ ', [schema.mark('inlineCode')]);
  state = stateOf(doc(p('始まりは|', mark), p(bold(' '))));
  for (const words of ['行頭は', '印は'])
    state = take(state, doc(p(words, mark), p('****')), state.doc);
  assert.equal(state.doc.toString(), doc(p('印は', mark), p('****')).toString());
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

test('After a version the next letter takes the place of what is selected, or of nothing, and is as it was to be', () => {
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
  // A selected image stays selected, and one that took its place is not.
  const image = (src: string) => schema.node('image-block', { src });
  const images = doc(p('前。'), image('a.png'), image('b.png'), p('後。'));
  const state = EditorState.create({ doc: images, selection: NodeSelection.create(images, 4) });
  const { selection } = take(state, doc(p('前を直した。'), ...images.children.slice(1)));
  assert.ok(selection instanceof NodeSelection);
  assert.equal(selection.node.attrs.src, 'a.png');
  for (const version of [
    doc(p('前。'), image('a2.png'), image('b.png'), p('後。')),
    doc(p('前。'), image('b.png'), p('後。')),
  ])
    assert.ok(take(state, version).selection instanceof TextSelection, String(version));
  // Nothing but an image is left: there is a line to write on after it.
  const alone = take(stateOf(doc(p('書いている|文。'))), doc(image('a.png')));
  assert.equal(shown(alone), doc(image('a.png'), p('|')).toString());
  // Bold chosen for the next letter is still chosen.
  let typing = stateOf(doc(p('太字を|')));
  typing = typing.apply(typing.tr.addStoredMark(schema.mark('strong')));
  typing = take(typing, doc(p('太字を'), p('追記。')));
  assert.deepEqual(
    typing.storedMarks?.map((mark) => mark.type.name),
    ['strong'],
  );
});

test('The empty line being written on stays beside an image an agent adds, and goes for one that is pasted', () => {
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

test('An empty line, or a space, being written on stays though the version does not have it, and one only left does not', () => {
  const piece = schema.node('piece', { value: '[[ノート]]' });
  for (const [start, version, expected, file] of [
    // Begun at the note's end, where the file does not have it: what is added comes before it.
    [
      doc(p('一文目。'), p('|')),
      doc(p('一文目。'), ul(li('要約'))),
      doc(p('一文目。'), ul(li('要約')), p('|')),
      doc(p('一文目。')),
    ],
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
    const transaction = takeVersion(state, version, file);
    const taken = state.apply(transaction);
    const name = `${start} -> ${version}`;
    assert.equal(shown(taken), expected.toString(), name);
    // It is the page's only: the note writes from the version as it is in the file.
    assert.equal(asVersion(transaction, taken.doc, version).toString(), version.toString(), name);
  }
  // A space typed after the words, which Markdown does not keep at a line's end.
  const spaced = take(stateOf(doc(p('hello |'), p('next'))), doc(p('hello'), p('changed')));
  assert.equal(shown(spaced), doc(p('hello |'), p('changed')).toString());
  // A blank line of source, below which words were about to be written.
  const formula = take(
    stateOf(doc(source('$$\nE\n$$\n\n|'), p('次。'))),
    doc(source('$$\nF\n$$'), p('次。')),
  );
  assert.equal(shown(formula), doc(source('$$\nF\n$$\n\n|'), p('次。')).toString());
  // Nobody writes there: the cursor was left, and the line is as the version has it.
  for (const [start, version] of [
    [doc(h('|'), p('本文。')), doc(h('今週の計画'), p('本文。'))],
    [doc(p('前。'), ul(li('a'), li('|'))), doc(p('前。'), ul(li('a'), li('b')))],
    [doc(p('前。'), code('|'), p('後。')), doc(p('前。'), p('後。'))],
  ]) {
    const state = stateOf(start);
    const taken = state.apply(takeVersion(state, version, undefined, false));
    assert.equal(taken.doc.toString(), version.toString(), String(start));
  }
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
