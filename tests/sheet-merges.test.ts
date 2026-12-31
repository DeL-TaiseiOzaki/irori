import { test } from 'node:test';
import assert from 'node:assert/strict';
import { utils } from 'xlsx';
import { pageMerges, type MergedCell } from '../src/domain/sheet-merges';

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

test('merged cells keep every value under its own column, across a page break and at the edge of what is shown', () => {
  // A 部署 column merged over A150:A250 and a block over B10:C11, in a 300-row sheet.
  const long = { merges: ['A150:A250', 'B10:C11'], firstRow: 0, firstColumn: 0, columns: 3 };
  const cases: ({
    name: string;
    merges: string[];
    spans: Record<string, MergedCell>;
  } & Parameters<typeof pageMerges>[1])[] = [
    {
      name: 'the first page, where the long merge begins and is cut at the last row',
      ...long,
      start: 0,
      rows: 200,
      spans: { '149:0': { rows: 51, cols: 1 }, '9:1': { rows: 2, cols: 2 } },
    },
    {
      name: 'the second page, where it begins again with the value from row 150',
      ...long,
      start: 200,
      rows: 100,
      spans: { '200:0': { rows: 50, cols: 1, from: { row: 149, column: 0 } } },
    },
    {
      // The merge past the columns shown is not drawn.
      name: 'a sheet that starts at B3, with a merge wider than the columns shown and one past them',
      merges: ['C5:Z6', 'H8:I9'],
      firstRow: 2,
      firstColumn: 1,
      columns: 4,
      start: 0,
      rows: 200,
      spans: { '2:1': { rows: 2, cols: 3 } },
    },
  ];
  for (const { name, merges, spans, ...page } of cases) {
    const layout = pageMerges(
      merges.map((range) => utils.decode_range(range)),
      page,
    );
    assert.deepEqual(Object.fromEntries(layout.spans), spans, name);
    assert.deepEqual(
      filled(layout, page.start, page.rows, page.columns),
      Array(page.rows).fill(page.columns),
      name,
    );
    // Only cells of this page are covered: a merge may name a whole sheet.
    const areas = Object.values(spans).map(({ rows, cols }) => rows * cols - 1);
    assert.equal(
      layout.covered.size,
      areas.reduce((sum, area) => sum + area, 0),
      name,
    );
  }
});
