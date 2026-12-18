/** A merged range as the `xlsx` module gives it: zero-based and inclusive. */
export interface MergedRange {
  s: { r: number; c: number };
  e: { r: number; c: number };
}

/** A cell that spans others; `from` is where its value is when the merge began on an earlier page. */
export interface MergedCell {
  rows: number;
  cols: number;
  from?: { row: number; column: number };
}

/**
 * Where one page of a sheet's table draws its merged cells. Cells are keyed
 * `row:column`, the row counted in the table and the column from its first one.
 * A cell a merge covers is skipped and the merge's first cell on the page spans
 * it, so every value stays under its own column. A merge that began on an earlier
 * page begins again at this page's first row, showing the merge's value.
 */
export function pageMerges(
  merges: readonly MergedRange[],
  page: {
    /** The sheet rows and the column the table starts at. */
    firstRow: number;
    firstColumn: number;
    /** The table row the page starts at, and how many rows and columns it shows. */
    start: number;
    rows: number;
    columns: number;
  },
) {
  const spans = new Map<string, MergedCell>();
  const covered = new Set<string>();
  const top = page.firstRow + page.start;
  const bottom = top + page.rows - 1;
  const right = page.firstColumn + page.columns - 1;
  for (const merge of merges) {
    // Only the cells on this page: a merge may name a whole sheet.
    if (merge.e.r < top || merge.s.r > bottom || merge.s.c > right) continue;
    const first = Math.max(merge.s.r, top);
    const last = Math.min(merge.e.r, bottom);
    const end = Math.min(merge.e.c, right);
    spans.set(`${first - page.firstRow}:${merge.s.c - page.firstColumn}`, {
      rows: last - first + 1,
      cols: end - merge.s.c + 1,
      ...(first !== merge.s.r && {
        from: { row: merge.s.r - page.firstRow, column: merge.s.c - page.firstColumn },
      }),
    });
    for (let r = first; r <= last; r++)
      for (let c = merge.s.c; c <= end; c++)
        if (r !== first || c !== merge.s.c)
          covered.add(`${r - page.firstRow}:${c - page.firstColumn}`);
  }
  return { spans, covered };
}
