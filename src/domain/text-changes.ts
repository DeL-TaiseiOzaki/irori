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

/** The words of a text, and each mark or space between them. */
const wordsOf = (text: string) => text.match(/[\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]/gu) ?? [];

/**
 * The same changes with those of a line as one, from the first word that differs to the last.
 * Where two people wrote a line, taking the words of one back then leaves words of the other,
 * and not the letters that both happen to share.
 */
export function wholeWords(text: string, changes: TextChange[]): TextChange[] {
  const lines: TextChange[] = [];
  for (const change of changes) {
    const last = lines.at(-1);
    const between = text.slice(last?.to ?? 0, change.from);
    if (!last || between.includes('\n')) lines.push({ ...change });
    else {
      last.insert += between + change.insert;
      last.to = change.to;
    }
  }
  return lines.map(({ from, to, insert }) => {
    const start = text.slice(0, from).lastIndexOf('\n') + 1;
    const around = [text.slice(start, from), text.slice(to).split('\n', 1)[0]];
    const old = wordsOf(around.join(text.slice(from, to)));
    const next = wordsOf(around.join(insert));
    const shorter = Math.min(old.length, next.length);
    let head = 0;
    while (head < shorter && old[head] === next[head]) head++;
    let tail = 0;
    while (tail < shorter - head && old.at(-1 - tail) === next.at(-1 - tail)) tail++;
    const [before, removed] = [old.slice(0, head), old.slice(head, old.length - tail)];
    const at = start + before.join('').length;
    return {
      from: at,
      to: at + removed.join('').length,
      insert: next.slice(head, next.length - tail).join(''),
    };
  });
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

/** The lines that have words, each between line breaks, to look for some of them in others. */
export const asLines = (lines: string[]) =>
  `\n${lines.map((line) => line && `${line}\n`).join('')}`;

/**
 * Whether a version of a text was made from it as it was before an edit: it has lines as they
 * stood then, and the text has not. `around` gives those the edit changed, with so many on
 * each side of them: as few as tell the one from the other, since the version may have
 * changed those further off.
 */
export function standsAgain(version: string, text: string, around: (beside: number) => string) {
  for (const beside of [1, 2]) {
    const lines = around(beside);
    if (!text.includes(lines)) return version.includes(lines);
  }
  return false;
}
