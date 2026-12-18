import { test } from 'node:test';
import assert from 'node:assert/strict';
import { utils } from 'xlsx';
import { pageMerges } from '../src/domain/sheet-merges';

/** The columns each row of a page fills: its own cells, and those spanned from above. */
function filled(
  layout: ReturnType<typeof pageMerges>,
  start: number,
  rows: number,
  columns: number,
) {
  const taken = new Map<number, number>();
  const counts: number[] = [];
  for (let r = start; r < start + rows; r++) {
    let count = taken.get(r) ?? 0;
    for (let c = 0; c < columns; c++) {
      if (layout.covered.has(`${r}:${c}`)) continue;
      const span = layout.spans.get(`${r}:${c}`);
      count += span?.cols ?? 1;
      for (let below = 1; below < (span?.rows ?? 1); below++)
        taken.set(r + below, (taken.get(r + below) ?? 0) + span!.cols);
    }
    counts.push(count);
  }
  return counts;
}

test('a merge across a page break keeps every value under its own column', () => {
  // A 部署 column merged over A150:A250 and a block over B10:C11, in a 300-row sheet.
  const merges = ['A150:A250', 'B10:C11'].map((range) => utils.decode_range(range));
  const page = (start: number) =>
    pageMerges(merges, { firstRow: 0, firstColumn: 0, start, rows: 200, columns: 3 });

  const first = page(0);
  // The merge begins on the first page and is cut at its last row.
  assert.deepEqual(first.spans.get('149:0'), { rows: 51, cols: 1 });
  assert.deepEqual(first.spans.get('9:1'), { rows: 2, cols: 2 });
  assert.ok(first.covered.has('199:0'));
  assert.ok(!first.covered.has('200:0'));
  assert.deepEqual(filled(first, 0, 200, 3), Array(200).fill(3));

  const second = page(200);
  // It begins again at the second page's first row, with the merge's value from row 150.
  assert.deepEqual(second.spans.get('200:0'), {
    rows: 50,
    cols: 1,
    from: { row: 149, column: 0 },
  });
  assert.ok(second.covered.has('249:0'));
  assert.ok(!second.covered.has('250:0'));
  assert.ok(!second.spans.has('9:1'));
  assert.deepEqual(filled(second, 200, 100, 3), Array(100).fill(3));
});

test('a merge is drawn within the rows and columns a page shows', () => {
  // A sheet whose range starts at B3, with a merge wider than the columns shown.
  const merges = [utils.decode_range('C5:Z6')];
  const layout = pageMerges(merges, {
    firstRow: 2,
    firstColumn: 1,
    start: 0,
    rows: 200,
    columns: 4,
  });
  assert.deepEqual(layout.spans.get('2:1'), { rows: 2, cols: 3 });
  assert.ok(layout.covered.has('3:3'));
  assert.ok(!layout.covered.has('3:4'));
  // A merge wholly past the columns shown is not drawn.
  assert.equal(
    pageMerges([utils.decode_range('F1:G2')], {
      firstRow: 0,
      firstColumn: 0,
      start: 0,
      rows: 200,
      columns: 4,
    }).spans.size,
    0,
  );
});
