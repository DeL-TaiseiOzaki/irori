import { EditorSelection, Text, type EditorState, type SelectionRange } from '@codemirror/state';
import { textChanges, wholeWords, type TextChange } from '../domain/text-changes';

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
