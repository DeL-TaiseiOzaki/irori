import type { Node } from '@milkdown/kit/prose/model';
import { align } from './as-written';

export interface SearchTarget {
  query: string;
  line: number;
  preview: string;
  /** Where the query stands on the line, when the caller knows; a link's label rather than the first same text. */
  column?: number;
  /** Jump to the start of a current source line, including an empty line. */
  sourceLineOnly?: boolean;
}
/** How a target is on show: its words selected, or only the passage they are in. */
export type SearchShown = 'selected' | 'reached';
export const shownAs = (range: { from: number; to: number }): SearchShown =>
  range.from === range.to ? 'reached' : 'selected';

export interface SourceNode {
  type: string;
  value?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: SourceNode[];
}

export function occurrences(text: string, query: string) {
  const found: number[] = [];
  if (!query) return found;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  for (const match of text.matchAll(pattern)) found.push(match.index);
  return found;
}

export function sourceMatch(text: string, target: SearchTarget) {
  const lines = text.split('\n');
  const line = lines[target.line - 1];
  if (line === undefined) return null;
  if (target.sourceLineOnly) {
    const offset = lines
      .slice(0, target.line - 1)
      .reduce((sum, value) => sum + value.length + 1, 0);
    return { from: offset, to: offset };
  }
  const columns = occurrences(line, target.query);
  const column = columns.find((at) => at === target.column) ?? columns[0];
  if (column === undefined) return null;
  // A stale result must not silently jump to an unrelated line after external edits.
  const preview = target.preview.replace(/^…|…$/g, '');
  if (preview && !line.includes(preview)) return null;
  const from =
    lines.slice(0, target.line - 1).reduce((sum, value) => sum + value.length + 1, 0) + column;
  return { from, to: from + target.query.length };
}

/** Where a line of a file as read stands in `text`, a version of it: the nearest that reads the same. */
export function lineIn(text: string, file: string, line: number) {
  const words = file.split('\n')[line - 1];
  const same = text.split('\n').flatMap((value, index) => (value === words ? [index + 1] : []));
  same.sort((a, b) => Math.abs(a - line) - Math.abs(b - line));
  return same[0] ?? line;
}

/** A piece reads as the text it stands for, so a quote matches the source; another inline leaf as one mark. */
export const leafText = (node: Node) =>
  node.type.name === 'irori_inline' ? String(node.attrs.value) : '\ufffc';

/** Where each occurrence of `text` stands in the textblock whose text starts at `start`. */
function rangesIn(
  textblock: Node,
  start: number,
  text: string,
  positions: (shown: string, text: string) => number[],
) {
  let shown = '';
  const starts: number[] = [];
  const ends: number[] = [];
  textblock.forEach((child, offset) => {
    const at = start + offset;
    const value = child.isText ? child.text! : leafText(child);
    for (let index = 0; index < value.length; index++) {
      // A leaf's characters all stand for the leaf.
      starts.push(child.isText ? at + index : at);
      ends.push(child.isText ? at + index + 1 : at + child.nodeSize);
    }
    shown += value;
  });
  return positions(shown, text).map((offset) => ({
    from: starts[offset],
    to: ends[offset + text.length - 1],
  }));
}

/**
 * Where each occurrence of `text` stands in a rendered document's textblocks, read as
 * above; `positions` finds it in a textblock's text (exactly as written, by default).
 */
export function renderedRanges(
  doc: Node,
  text: string,
  positions: (shown: string, text: string) => number[] = positionsOf,
) {
  const found: { from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) found.push(...rangesIn(node, pos + 1, text, positions));
    return !node.isTextblock;
  });
  return found;
}

const spanOf = ({ position }: SourceNode) => {
  const start = position?.start.offset;
  const end = position?.end.offset;
  return start === undefined || end === undefined ? undefined : { start, end };
};

/**
 * The block of the page that shows a place in the source, down to its paragraph, and
 * where that block stands in the source. `read` is the tree the page was made from, so
 * the blocks of the two are the same, level by level.
 */
function blockAt(doc: Node, read: SourceNode, offset: number) {
  let node = doc;
  let pos = -1;
  let from = read;
  while (!node.isTextblock && node.childCount) {
    // A cell's text stands in a paragraph of the page's own.
    const blocks = from.type === 'tableCell' ? [] : (from.children ?? []);
    let index = 0;
    let end = 0;
    blocks.forEach((block, at) => {
      // One made without a place (an image alone on its line) follows the one before it.
      const span = spanOf(block) ?? { start: end, end };
      if (span.start <= offset) index = at;
      end = span.end;
    });
    // A toggle's title is not among the blocks read inside it.
    if (node.type.name === 'toggle') {
      const first = blocks[0] && spanOf(blocks[0]);
      if (!first || offset < first.start) {
        pos++;
        node = node.child(0);
        break;
      }
    }
    from = blocks[index] ?? from;
    // A list item that begins with no paragraph has an empty one before it on the page.
    if (node.type.name === 'list_item' || node.type.name === 'toggle')
      index += node.childCount - blocks.length;
    index = Math.min(index, node.childCount - 1);
    pos++;
    for (let before = 0; before < index; before++) pos += node.child(before).nodeSize;
    node = node.child(index);
  }
  return { node, pos, span: spanOf(from) };
}

/** What a node of the parsed source puts on the page as it is written, and where it is written. */
function shownRuns(node: SourceNode, source: string): { text: string; from: number }[] {
  const span = spanOf(node);
  if (!span) return [];
  const { start } = span;
  const written = source.slice(start, span.end);
  if (node.type === 'footnoteReference') return [{ text: written, from: start }];
  const { value } = node;
  if (value === undefined) return [];
  // Escapes and the marks that start a quote's or a list's next line are not the text's.
  if (node.type === 'text')
    return (align(value, written) ?? []).flatMap(({ text, from }) =>
      text === undefined ? [] : [{ text, from: start + from }],
    );
  if (node.type === 'inlineCode')
    return written.includes(value) ? [{ text: value, from: start + written.indexOf(value) }] : [];
  if (node.type !== 'code') return [];
  // A line in a quote or a list has its marks before the code.
  const lines = written.split('\n');
  const fence = /^[ \t]*(?:```|~~~)/.test(written) ? 1 : 0;
  let end = start - 1;
  const ends = lines.map((line) => (end += line.length + 1)).slice(fence);
  return value
    .split('\n')
    .flatMap((text, index) =>
      lines[fence + index]?.endsWith(text) ? [{ text, from: ends[index] - text.length }] : [],
    );
}

/**
 * The words of a search target on the page; or, where the page does not show them or
 * they cannot be told from others in their paragraph, that paragraph's start alone.
 * `parsed` is the source's Markdown tree, and `read` the one the page was made from.
 */
export function richMatch(
  doc: Node,
  source: string,
  target: SearchTarget,
  parsed: SourceNode,
  read: SourceNode,
) {
  const match = sourceMatch(source, target);
  if (!match) return null;
  const { node, pos, span } = blockAt(doc, read, match.from);
  const start = node.isTextblock ? pos + 1 : pos;
  const passage = { from: start, to: start };
  // The title is written inside a tag, which the source's tree shows as markup.
  if (node.type.name === 'toggle_summary')
    return rangesIn(node, start, target.query, occurrences)[0] ?? passage;
  if (!span || !node.isTextblock) return passage;
  // A formula's TeX is on the page as it is written; its tree is not the source's.
  if (node.type.name === 'math_block') {
    const before = occurrences(source.slice(span.start, match.from), target.query).length;
    return rangesIn(node, start, target.query, occurrences)[before] ?? passage;
  }
  const visible: number[] = [];
  const show = (text: string, from: number) => {
    for (const offset of occurrences(text, target.query)) visible.push(from + offset);
  };
  const block = source.slice(span.start, span.end);
  // Only what is proven to be on the page counts: a link's destination, an entity and
  // metadata are not, and cannot stand in for the words that are.
  const collect = (part: SourceNode) => {
    const at = spanOf(part);
    if (at && (at.end <= span.start || at.start >= span.end)) return;
    for (const { text, from } of shownRuns(part, source)) show(text, from);
    part.children?.forEach(collect);
  };
  if (node.textContent === block) show(block, span.start);
  else collect(parsed);
  const shown = rangesIn(node, start, target.query, occurrences);
  // The first of the line's that is on the page, unless the caller knows which it is.
  const line = source.indexOf('\n', match.from);
  const index = visible.findIndex((at) =>
    target.column === undefined
      ? at >= match.from && (line === -1 || at < line)
      : at === match.from,
  );
  return index === -1 || visible.length !== shown.length ? passage : shown[index];
}

/** The first line of a quote that has text, trimmed: what a rendered view and its source share. */
export function quoteHead(quote: string) {
  return (
    quote
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? ''
  );
}

/** Where each occurrence of `text` starts in `source`, exactly as written. */
export function positionsOf(source: string, text: string) {
  const found: number[] = [];
  if (!text) return found;
  for (let at = source.indexOf(text); at !== -1; at = source.indexOf(text, at + 1)) found.push(at);
  return found;
}

/** The 1-based line of an offset in `source`. */
export function lineAt(source: string, offset: number) {
  let line = 1;
  for (let at = source.indexOf('\n'); at !== -1 && at < offset; at = source.indexOf('\n', at + 1))
    line++;
  return line;
}

/**
 * The line of the source a rendered selection stands on: the `index`-th place
 * its first line occurs in the source, or the first when the source shows it
 * fewer times (formatting inside it, say). Undefined when the source does not
 * carry it at all.
 */
export function sourceLineOf(source: string, quote: string, index: number) {
  const at = positionsOf(source, quoteHead(quote));
  const offset = at[index] ?? at[0];
  return offset === undefined ? undefined : lineAt(source, offset);
}

/** Which of `positions` is on the line nearest to `line`, or the first without one. */
export function nearest(source: string, positions: number[], line?: number) {
  if (!positions.length) return undefined;
  if (positions.length === 1 || !line) return positions[0];
  // Index newlines once: repeated quotes must not rescan the source for every match.
  const breaks: number[] = [];
  for (let at = source.indexOf('\n'); at !== -1; at = source.indexOf('\n', at + 1)) breaks.push(at);
  let best = positions[0];
  let distance = Infinity;
  for (const at of positions) {
    let from = 0;
    let to = breaks.length;
    while (from < to) {
      const middle = (from + to) >>> 1;
      if (breaks[middle] < at) from = middle + 1;
      else to = middle;
    }
    const next = Math.abs(from + 1 - line);
    if (next < distance) {
      best = at;
      distance = next;
      if (!distance) break;
    }
  }
  return best;
}

/**
 * Where a line a reply pointed at is selected: its text, past the Markdown
 * marks a rich view does not show (`## `, `- [ ] `, `> `) and up to the first
 * inline mark, so the rendered page finds the same words. Undefined for a
 * line that is blank or not there.
 */
export function lineTarget(text: string, line: number, rich: boolean): SearchTarget | undefined {
  const written = text.split('\n')[line - 1]?.replace(/\r$/, '');
  if (written === undefined) return undefined;
  const start = rich
    ? (/^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)*/.exec(written)?.[0].length ?? 0)
    : 0;
  const rest = written.slice(start);
  const query = (rich ? rest.split(/[*_`[\]<>|\\~]/)[0] : rest).trim();
  if (!query) return undefined;
  return { query, line, preview: '', column: written.indexOf(query, start) };
}
