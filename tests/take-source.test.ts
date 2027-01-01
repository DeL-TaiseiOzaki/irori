import { test } from 'node:test';
import assert from 'node:assert/strict';
import { history, isolateHistory, undo, undoDepth } from '@codemirror/commands';
import { Compartment, EditorSelection, EditorState, Transaction } from '@codemirror/state';
import { bringsBack, noHistory, takeSource } from '../src/editor/take-source';
import { mergeTexts } from '../src/domain/merge-text';

/** The source view with `text` in it: ‸ is the cursor, or ‹ › the ends of what is selected. */
function source(text: string, backwards = false) {
  const ends = text.includes('‸') ? ['‸', '‸'] : ['‹', '›'];
  const from = text.indexOf(ends[0]);
  const to = text.replace(ends[0], '').indexOf(ends[1]);
  const at = [from, to < 0 ? from : to];
  if (backwards) at.reverse();
  return EditorState.create({
    doc: text.replace(/[‸‹›]/g, ''),
    selection: EditorSelection.single(at[0], at[1]),
    extensions: history(),
  });
}

const take = (state: EditorState, next: string) => {
  const { changes, selection } = takeSource(state, next);
  const annotations = Transaction.addToHistory.of(false);
  return state.update({ changes, selection, annotations }).state;
};

const typed = (state: EditorState, text: string) =>
  state.update(state.replaceSelection(text)).state;

test('The next letter in the source view takes the place of what was selected, or of nothing', () => {
  for (const [was, next, after] of [
    // What the version wrote is beside it: the words are still selected.
    ['1\n‹First› line.\n', '1\nNew.\nFirst line, more.\n', '1\nNew.\nx line, more.\n'],
    ['One ‹two› three\n', 'One and two, three\n', 'One and x, three\n'],
    ['‹One\ntwo\n›three\n', 'Zero\nOne\ntwo\nmore\nthree\n', 'Zero\nxmore\nthree\n'],
    ['One ‹two three› four\n', 'One three four\n', 'One x four\n'],
  ])
    for (const backwards of [false, true])
      assert.equal(typed(take(source(was, backwards), next), 'x').sliceDoc(), after);
  for (const [was, next, after] of [
    // It is among them, or in their place: the cursor stands where the selection ended.
    ['‹One\n\ntwo›\n', 'One\n\nmore\n\ntwo\n', 'One\n\nmore\n\ntwox\n'],
    ['On ‹Tuesday› at ten\n', 'On Wednesday at ten\n', 'On Wednesdayx at ten\n'],
    ['Keep\n\n‹Gone›\n\nLast\n', 'Keep\n\nLast\n', 'Keep\n\nxLast\n'],
  ]) {
    assert.equal(typed(take(source(was), next), 'x').sliceDoc(), after);
    assert.equal(
      typed(take(source(was, true), next), 'x')
        .sliceDoc()
        .replace('x', ''),
      next,
    );
  }
});

test('The cursor in the source view stays at its words, or on the empty line begun, never in the line beside it', () => {
  for (const [was, next, after] of [
    // Its line is written anew.
    ['We should ask‸ Sato today.\n', 'Then we should ask Sato.\n', 'Then we should askx Sato.\n'],
    ['佐藤さんに‸聞く。\n', '明日、佐藤さんに予算を聞く。\n', '明日、佐藤さんにx予算を聞く。\n'],
    // The empty line it is on is gone, or filled.
    ['First.\n\n‸\n\n## Next\n', 'First.\n\n## Next\n', 'First.\nx\n## Next\n'],
    ['First.\n\n‸\n\nNext\n', 'First, more.\n\nNext\n', 'First, more.\nx\nNext\n'],
    ['# Plan\n\n‸\n\n\nLast\n', '# Plan\n\nmore\n\nLast\n', '# Plan\nx\nmore\n\nLast\n'],
    ['First.\n\n‸', 'First.\n', 'First.\nx'],
  ])
    assert.equal(typed(take(source(was), next), 'x').sliceDoc(), after);
});

test('Undo in the source view leaves whole words of a line that two wrote', () => {
  for (const [wrote, rewritten, left] of [
    [
      'We should ask Sato about the budget.',
      'Ask Ms. Sato for the budget by Friday.',
      'Ask Ms. Sato for the budget by Friday',
    ],
    [
      'The meeting is on Tuesday at ten.',
      'The meeting is on Wednesday at 10:00.',
      'Wednesday at 10:00',
    ],
    ['I recieve it.', 'I receive it.', 'receive'],
    ['予算お聞く。', '予算を聞く。', '予算を聞く'],
  ]) {
    let state = source('# Plan\n\n‸');
    for (const letter of wrote) state = typed(state, letter);
    state = take(state, `# Plan\n\n${rewritten}`);
    while (undo({ state, dispatch: (transaction) => (state = transaction.state) }));
    assert.equal(state.sliceDoc(), `# Plan\n\n${left}`);
  }
});

test('The undo history ends with a version that brings back what the person changed or cut, or once it is too long to compare', () => {
  const file = 'alpha one\n\nbeta two words\n\ngamma three\n';
  const start = EditorState.create({ doc: file, extensions: history() });
  const put = (state: EditorState, was: string, insert: string) => {
    const from = state.sliceDoc().indexOf(was);
    return state.update({
      changes: { from, to: from + was.length, insert },
      annotations: isolateHistory.of('full'),
    }).state;
  };
  const cut = put(start, 'beta two words\n\n', '');
  const changed = put(start, 'two words', 'two other words');
  const moved = put(start, 'beta two words\n\ngamma three\n', 'gamma three\n\nbeta two words\n');
  const doubled = put(start, 'gamma', 'beta two words\n\ngamma');
  let undone = put(start, 'three', 'three and four');
  undo({ state: undone, dispatch: (transaction) => (undone = transaction.state) });
  for (const [state, version] of [
    [cut, `${file}\nANSWER\n`],
    [cut, 'alpha one\n\nbeta two words, as ANSWER says\n'],
    [put(put(start, 'words', 'words more'), 'beta two words more\n\n', ''), file],
    [put(start, 'beta ', ''), file],
    [changed, file],
    [undone, file.replace('three', 'three and four')],
    // Moved or doubled, the line stands in both.
    [
      put(put(start, 'beta two words\n\n', ''), 'gamma three\n', 'gamma three\n\nbeta two words\n'),
      file,
    ],
    [moved, file],
    [moved, `${file}\nANSWER\n`],
    [doubled, file],
    [doubled, `ANSWER\n\n${file}`],
    [put(doubled, 'beta two words', 'ab'), file],
  ] as const)
    assert.ok(bringsBack(state, version), `${state.sliceDoc()} -> ${version}`);
  for (const [state, version] of [
    [start, `${file}\nANSWER\n`],
    [cut, `${cut.sliceDoc()}\nbeta ANSWER\n`],
    [changed, changed.sliceDoc().replace('other words', 'other words, ANSWER')],
    [changed, `ANSWER\n\n${changed.sliceDoc()}`],
    [moved, moved.sliceDoc().replace('gamma', 'ANSWER\n\ngamma')],
    [doubled, `ANSWER\n\n${doubled.sliceDoc()}`],
    [doubled, doubled.sliceDoc().replace('one', 'one, ANSWER')],
  ] as const)
    assert.ok(!bringsBack(state, version), `${state.sliceDoc()} -> ${version}`);
  // Lines too long to read again for each edit: nothing is back, and it ends all the same.
  let long = EditorState.create({ doc: 'word '.repeat(100_000), extensions: history() });
  for (let edit = 0; edit < 10; edit++)
    long = long.update({
      changes: { from: edit * 1000, insert: 'mine ' },
      annotations: isolateHistory.of('full'),
    }).state;
  assert.ok(bringsBack(long, `${long.sliceDoc()}\nANSWER`), 'a history too long to compare');
});

test('An undo history ends each time it is asked to, whatever else in the editor holds one', () => {
  const past = new Compartment();
  let state = EditorState.create({ extensions: [history(), past.of([]), [history()]] });
  for (const letter of 'ab') {
    state = typed(state, letter);
    state = state.update({ effects: past.reconfigure(noHistory()) }).state;
    assert.equal(undoDepth(state), 0);
  }
  assert.equal(undoDepth(typed(state, 'c')), 1);
});

test('A version of any text is taken into the source view exactly, whatever its line breaks and letters', () => {
  const before = '# 計画\n\n一段落目。\n書いている文。\n最後。';
  const after = '# 計画\n\n足した行。\n一段落目。\nいま書いている文、続き。\n最後。\n';
  for (const [was, next] of [
    [before, after],
    [after, before],
    ['', 'a\n'],
    ['a\n', ''],
    ['a\r\nb', 'a\r\nb\r\nc'],
    ['a\r\nb\r\nc\r\n', 'a\r\nB\r\nc'],
    ['😀い', 'い😀い'],
    ['a 😀 b', 'a 😃 b'],
    ['same', 'same'],
    ['a b\nc d\n', 'a c\n\nc b d'],
    ['\na', 'b'],
  ]) {
    // As the editor does: it holds a note's own line breaks apart from its lines.
    const lineBreak = was.includes('\r\n') ? '\r\n' : '\n';
    const extensions = EditorState.lineSeparator.of(lineBreak);
    const state = EditorState.create({ doc: was, extensions });
    const taken = take(state, next.split(lineBreak).join('\n'));
    assert.equal(taken.sliceDoc(), next, JSON.stringify([was, next]));
  }
});

test('With two writers no word is lost in the source view, and undo takes back only one’s own', () => {
  let seed = 20261225;
  const below = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * limit);
  };
  let word = 0;
  let joined = 0;
  for (let round = 0; round < 500; round++) {
    const base = Array.from({ length: 2 + below(10) }, () => `b${word++} end\n`).join('');
    let state = EditorState.create({ doc: base, extensions: history() });
    const mine: string[] = [];
    for (let edits = 1 + below(3); edits > 0; edits--) {
      const fresh = `mine${word++} `;
      mine.push(fresh);
      const line = state.doc.line(1 + below(state.doc.lines));
      state = state.update({
        changes: { from: line.from, insert: fresh },
        annotations: isolateHistory.of('full'),
      }).state;
    }
    const lines = base.split(/(?<=\n)/).filter(Boolean);
    const theirs: string[] = [];
    for (let edits = 1 + below(3); edits > 0; edits--) {
      const fresh = `theirs${word++}`;
      theirs.push(fresh);
      const at = below(lines.length + 1);
      if (below(2) || at === lines.length) lines.splice(at, 0, `${fresh}\n`);
      else lines[at] = lines[at].replace('\n', ` ${fresh}\n`);
    }
    const merged = mergeTexts(base, state.sliceDoc(), lines.join(''));
    if (merged === undefined) continue;
    joined++;
    let taken = take(state, merged);
    assert.equal(taken.sliceDoc(), merged);
    while (undoDepth(taken))
      undo({ state: taken, dispatch: (transaction) => (taken = transaction.state) });
    for (const one of theirs) assert.ok(taken.sliceDoc().includes(one), `round ${round}: ${one}`);
    for (const one of mine) assert.ok(!taken.sliceDoc().includes(one), `round ${round}: ${one}`);
  }
  assert.ok(joined > 150, `${joined} joined`);
});
