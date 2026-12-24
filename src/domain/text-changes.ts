import { compareLines } from './line-diff';

/** A stretch of one list, and the stretch of another that stands in its place. */
export interface ChangedRun {
  from: number;
  to: number;
  start: number;
  end: number;
}

/** Where `after` differs from `before`: the runs between the items both have, in order. */
export function changedRuns(before: string[], after: string[]): ChangedRun[] {
  const runs: ChangedRun[] = [];
  let from = 0;
  let start = 0;
  let run: ChangedRun | undefined;
  for (const { kind } of compareLines(before, after, true)) {
    if (kind === ' ') {
      from++;
      start++;
      run = undefined;
      continue;
    }
    if (!run) runs.push((run = { from, to: from, start, end: start }));
    if (kind === '-') run.to = ++from;
    else run.end = ++start;
  }
  return runs;
}

/** What to put in place of a part of a text. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** The offset of each item of a list whose items make up a text, and of the text's end. */
function offsets(items: string[]) {
  const at = [0];
  for (const item of items) at.push(at[at.length - 1] + item.length);
  return at;
}

/**
 * What makes `after` of `before` while touching as little as it can: the lines that
 * differ, and of those only the characters that do.
 */
export function textChanges(before: string, after: string): TextChange[] {
  const changes: TextChange[] = [];
  const compare = (old: string[], next: string[], base: number, inside: boolean) => {
    const at = offsets(old);
    for (const { from, to, start, end } of changedRuns(old, next)) {
      const removed = old.slice(from, to);
      const added = next.slice(start, end);
      if (inside && removed.length && added.length)
        compare([...removed.join('')], [...added.join('')], base + at[from], false);
      else changes.push({ from: base + at[from], to: base + at[to], insert: added.join('') });
    }
  };
  const lines = (text: string) => text.split(/(?<=\n)/);
  compare(lines(before), lines(after), 0, true);
  return changes;
}

/**
 * Whether each line of a text stands in another, in that order: the text then holds nothing
 * the other did not. The marks and spaces Markdown writes around words do not count.
 */
export function linesWithin(text: string, other: string) {
  const plain = (line: string) => line.replace(/[\s!-/:-@[-`{-~]+/g, '');
  const whole = plain(other);
  let from = 0;
  return text.split('\n').every((line) => {
    const words = plain(line);
    const at = whole.indexOf(words, from);
    from = at + words.length;
    return at >= 0;
  });
}
