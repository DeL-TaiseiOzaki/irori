import { history, historyField, redo, undo } from '@codemirror/commands';
import {
  EditorSelection,
  EditorState,
  Text,
  type SelectionRange,
  type Transaction,
} from '@codemirror/state';
import { textChanges, wholeWords, type TextChange } from '../domain/text-changes';

/** The words of each line of a text. */
const wordsOf = (text: string) =>
  text.split('\n').map((line) => (line.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' '));

/** An undo history with nothing in it, in place of the one there is. */
export const noHistory = () =>
  historyField.init(() => EditorState.create({ extensions: history() }).field(historyField));

/**
 * Whether a version brings back what the person changed or took out: a line as an undo (or a
 * redo) would leave it, or words it would put there. They would stand in the text twice.
 */
export function bringsBack(state: EditorState, next: string) {
  const now = new Set(wordsOf(state.doc.toString()));
  const added = wordsOf(next).filter((line) => line && !now.has(line));
  let back = false;
  for (const command of added.length ? [undo, redo] : []) {
    const past = historyField.init(() => state.field(historyField));
    let page = EditorState.create({ doc: state.doc, extensions: [past, history()] });
    const dispatch = (tr: Transaction) => {
      page = tr.state;
      tr.changes.iterChanges((_from, _to, start, end, put) => {
        const lines = page.sliceDoc(page.doc.lineAt(start).from, page.doc.lineAt(end).to);
        // A word or two can stand elsewhere by chance.
        const words = wordsOf(put.toString()).filter((it) => it.length >= 8);
        back ||=
          wordsOf(lines).some((line) => added.includes(line)) ||
          words.some((it) => added.some((line) => line.includes(it)));
      });
    };
    while (!back && command({ state: page, dispatch }));
  }
  return back;
}

/**
 * What makes the text of the source view the version `next` of its note, with the cursor and
 * the selection at the same words. `moved` tells where a place of the text is afterwards.
 */
export function takeSource(state: EditorState, next: string) {
  const { doc, selection } = state;
  const text = doc.toString();
  const letters = textChanges(text, next);
  const changing = (changes: TextChange[]) =>
    changes.map(({ insert, ...range }) => ({ ...range, insert: Text.of(insert.split('\n')) }));
  // The letters that differ tell where a place is, and the words that do are what undo sees.
  const places = state.changes(changing(letters));
  const after = places.apply(doc);
  /** After the words before it, or at the start of a line before those after it. */
  const moved = (at: number) => {
    const line = doc.lineAt(at);
    const place = places.mapPos(at, at > line.from || !line.length ? -1 : 1);
    if (line.length || !after.lineAt(place).length) return place;
    // An empty line that is gone: the next words are no part of the line that is there.
    const { number } = after.lineAt(place);
    const beside = [number - 1, number + 1].filter((it) => it > 0 && it <= after.lines);
    return beside.map((it) => after.line(it)).find((it) => !it.length)?.from ?? place;
  };
  /** The next letter takes the place of the words selected, and never of the version's own. */
  const kept = ({ from, to, anchor, head }: SelectionRange) => {
    if (from === to || letters.some((it) => it.insert && it.from < to && it.to > from))
      return EditorSelection.cursor(moved(head));
    const [start, end] = [places.mapPos(from, 1), places.mapPos(to, -1)];
    return anchor < head ? EditorSelection.range(start, end) : EditorSelection.range(end, start);
  };
  return {
    changes: changing(wholeWords(text, letters)),
    selection: EditorSelection.create(selection.ranges.map(kept), selection.mainIndex),
    moved,
  };
}
