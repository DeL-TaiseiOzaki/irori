/** Line comparisons shared by routine review and the editor's note review. */
export type DiffLine = { kind: ' ' | '+' | '-' | '…'; text: string };
type Row = { kind: Exclude<DiffLine['kind'], '…'>; text: string };

const maxReviewRows = 500;

/** A shortest script can pair identical lines on either side of a change. If
 * simple in-place replacements are equally short, keep them at their positions. */
function alignedReplacements(a: string[], b: string[], distance: number): Row[] | null {
  if (a.length !== b.length) return null;
  const rows: Row[] = [];
  let edits = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) rows.push({ kind: ' ', text: a[i] });
    else {
      edits += 2;
      if (edits > distance) return null;
      rows.push({ kind: '-', text: a[i] }, { kind: '+', text: b[i] });
    }
  }
  return rows;
}

/**
 * A bounded Myers search for a small number of edits in a long note. Each step
 * remembers the end of its unchanged run and the edit that reached that run.
 * Its diagonal retains only the path that reached furthest down the old file.
 * The changed middle has already had its common prefix and suffix trimmed.
 */
function sparseChanges(a: string[], b: string[]): Row[] | null {
  if (Math.abs(a.length - b.length) > maxReviewRows) return null;
  interface Step {
    x: number;
    y: number;
    previous?: Step;
    added?: boolean;
  }
  let frontier: (Step | undefined)[] = [{ x: 0, y: 0 }];
  let work = 2_000_000;
  for (let distance = 1; distance <= maxReviewRows; distance++) {
    const next: (Step | undefined)[] = [];
    for (let i = 0; i <= distance; i++) {
      const insertion = frontier[i];
      const deletion = frontier[i - 1];
      const canInsert = insertion && insertion.y < b.length;
      const canDelete = deletion && deletion.x < a.length;
      if (!canInsert && !canDelete) continue;
      const added = !!canInsert && (!canDelete || insertion.x > deletion.x);
      const previous = (added ? insertion : deletion)!;
      let x = previous.x + (added ? 0 : 1);
      let y = previous.y + (added ? 1 : 0);
      if (--work < 0) return null;
      while (x < a.length && y < b.length && a[x] === b[y]) {
        if (--work < 0) return null;
        x++;
        y++;
      }
      const step: Step = { x, y, added, previous };
      if (x === a.length && y === b.length) {
        const aligned = alignedReplacements(a, b, distance);
        if (aligned) return aligned;
        const reversed: Row[] = [];
        for (let at = step; at.previous; at = at.previous) {
          const changeEnd = at.previous.x + (at.added ? 0 : 1);
          for (let line = at.x - 1; line >= changeEnd; line--)
            reversed.push({ kind: ' ', text: a[line] });
          reversed.push(
            at.added
              ? { kind: '+', text: b[at.previous.y] }
              : { kind: '-', text: a[at.previous.x] },
          );
        }
        return reversed.reverse();
      }
      next[i] = step;
    }
    frontier = next;
  }
  return null;
}

/** Two lists of lines as one stream of kept, removed and added ones. */
export function compareLines(a: string[], b: string[], sparse = false): Row[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  let middle: Row[] = [];
  const tooLarge = (midA.length + 1) * (midB.length + 1) > 4_000_000;
  if (!midA.length || !midB.length || tooLarge) {
    const changes =
      sparse && midA.length && midB.length && tooLarge ? sparseChanges(midA, midB) : null;
    if (changes) middle = changes;
    else {
      for (const text of midA) middle.push({ kind: '-', text });
      for (const text of midB) middle.push({ kind: '+', text });
    }
  } else {
    // The longest common subsequence of the changed middle, read back in order.
    const width = midB.length + 1;
    const table = new Uint32Array((midA.length + 1) * width);
    for (let i = midA.length - 1; i >= 0; i--)
      for (let j = midB.length - 1; j >= 0; j--)
        table[i * width + j] =
          midA[i] === midB[j]
            ? table[(i + 1) * width + j + 1] + 1
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    let i = 0;
    let j = 0;
    while (i < midA.length || j < midB.length) {
      if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
        middle.push({ kind: ' ', text: midA[i] });
        i++;
        j++;
      } else if (
        i < midA.length &&
        (j === midB.length || table[(i + 1) * width + j] >= table[i * width + j + 1])
      ) {
        // A removed line comes before the line that replaces it.
        middle.push({ kind: '-', text: midA[i] });
        i++;
      } else {
        middle.push({ kind: '+', text: midB[j] });
        j++;
      }
    }
  }
  return [
    ...a.slice(0, start).map((text) => ({ kind: ' ' as const, text })),
    ...middle,
    ...a.slice(endA).map((text) => ({ kind: ' ' as const, text })),
  ];
}

/** Whether a text ends its lines both with CRLF and with a lone LF. */
export function mixedLineEndings(text: string): boolean {
  return text.includes('\r\n') && /(?<!\r)\n/.test(text);
}

/**
 * `next`, whose lines end with `\n`, written with the line endings of `original`:
 * a line kept from it keeps its own ending, a line that replaces one takes the
 * ending of the line it replaces, and a new line the ending most lines use.
 */
export function keepLineEndings(original: string, next: string): string {
  const lines: string[] = [];
  const endings: string[] = [];
  const count = new Map<string, number>();
  let at = 0;
  for (const match of original.matchAll(/\r\n|\r|\n/g)) {
    lines.push(original.slice(at, match.index));
    endings.push(match[0]);
    count.set(match[0], (count.get(match[0]) ?? 0) + 1);
    at = match.index + match[0].length;
  }
  lines.push(original.slice(at));
  endings.push('');
  let usual = '\n';
  for (const [ending, times] of count) if (times > (count.get(usual) ?? 0)) usual = ending;
  const target = next.split('\n');
  let out = '';
  let a = 0;
  let b = 0;
  let replaced: string[] = [];
  const write = (ending: string | undefined) => {
    out += target[b];
    if (++b < target.length) out += ending || usual;
  };
  for (const row of compareLines(lines, target, true)) {
    if (row.kind === ' ') {
      replaced = [];
      write(endings[a++]);
    } else if (row.kind === '-') replaced.push(endings[a++]);
    else write(replaced.shift());
  }
  return out;
}

/** Contiguous ranges of changed rows with a little unchanged context at each edge. */
function contextRanges(rows: Row[], context: number) {
  const ranges: { from: number; to: number; firstChange: number }[] = [];
  for (let index = 0; index < rows.length; index++) {
    if (rows[index].kind === ' ') continue;
    const from = Math.max(0, index - context);
    const to = Math.min(rows.length, index + context + 1);
    const previous = ranges.at(-1);
    if (previous && from <= previous.to) previous.to = to;
    else ranges.push({ from, to, firstChange: index });
  }
  return ranges;
}

/** The compact stream routine review expects, with an ellipsis for each omitted run. */
export function lineDiff(before: string, after: string, context = 3): DiffLine[] {
  const rows = compareLines(before.split('\n'), after.split('\n'));
  const shown: DiffLine[] = [];
  let end = 0;
  for (const { from, to } of contextRanges(rows, context)) {
    if (from > end) shown.push({ kind: '…', text: '' });
    for (let index = from; index < to; index++) shown.push(rows[index]);
    end = to;
  }
  if (end < rows.length) shown.push({ kind: '…', text: '' });
  return shown;
}

export interface NoteHunk {
  /** Current file line at the first change, or its surviving neighbor for a pure deletion. */
  line: number;
  rows: Row[];
}

/**
 * The changes from `before` to `after`, each with `context` unchanged lines around it.
 * null means the detailed comparison would be too large to display while editing.
 */
export function noteChangeHunks(before: string, after: string, context = 3): NoteHunk[] | null {
  if (before === after) return [];
  if (before.length + after.length > 1_000_000) return null;
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  if (a.length + b.length > 16_000) return null;
  const rows = compareLines(a, b, true);
  const ranges = contextRanges(rows, context);
  if (ranges.reduce((total, range) => total + range.to - range.from, 0) > maxReviewRows)
    return null;
  const hunks: NoteHunk[] = [];
  let line = 1;
  let index = 0;
  for (const { from, to, firstChange } of ranges) {
    while (index < firstChange) {
      if (rows[index++].kind !== '-') line++;
    }
    hunks.push({ line: Math.min(line, b.length), rows: rows.slice(from, to) });
  }
  return hunks;
}
