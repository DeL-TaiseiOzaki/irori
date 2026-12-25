import { Fragment, type Node, type ResolvedPos } from '@milkdown/kit/prose/model';
import {
  TextSelection,
  type EditorState,
  type Selection,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { changedRuns, linesWithin } from '../domain/text-changes';
import { versionTaken, type VersionTaken } from './own-undo';
import { wordsOf } from './unchanged';

/*
 * An agent, or another application, writes to the note on show. What it wrote goes
 * into the document the person is writing in, touching only the blocks, and in a block
 * only the words, that differ: the cursor stays at the same words, what is drawn stays
 * drawn, and undo still takes back what the person wrote and nothing else.
 */

/** A textblock's characters and pieces, each with where it begins; its end comes last. */
function inlineItems(block: Node, marked: boolean) {
  const keys: string[] = [];
  const at: number[] = [];
  block.forEach((child, offset) => {
    const marks = marked && child.marks.length ? JSON.stringify(child.marks) : '';
    if (!child.isText) {
      keys.push(JSON.stringify([child.type.name, child.attrs]) + marks);
      at.push(offset);
    } else
      for (const character of child.text!) {
        keys.push(character + marks);
        at.push(offset);
        offset += character.length;
      }
  });
  at.push(block.content.size);
  return { keys, at };
}

/** Where a line's own text begins and ends: Markdown keeps no space around it. */
function ownText(block: Node, keys: string[]) {
  // A space in inline code, or in another mark, is part of what the line says.
  const space = (key: string) => key === ' ' || key === '\t';
  let from = 0;
  let to = keys.length;
  if (!block.type.spec.code) {
    while (from < to && space(keys[from])) from++;
    while (to > from && space(keys[to - 1])) to--;
  } else if (block.type.name !== 'code_block') {
    // Nor lines after what is kept as source: the person is about to write there.
    to -= /\n\s*$/.exec(keys.join(''))?.[0].length ?? 0;
  }
  return { from, to };
}

const said = new WeakMap<Node, string>();
/** What a block says in the file, to compare: not the id the editor gives a heading. */
function keyOf(node: Node): string {
  let key = said.get(node);
  if (key === undefined) {
    const { id: _id, ...attrs } = node.attrs;
    key = node.type.name + JSON.stringify(attrs);
    if (node.inlineContent) {
      const { keys } = inlineItems(node, true);
      const { from, to } = ownText(node, keys);
      key += JSON.stringify(keys.slice(from, to));
    } else key += `[${node.children.map(keyOf).join()}]`;
    said.set(node, key);
  }
  return key;
}

/** How often each pair of characters stands in a text. */
function pairsIn(text: string) {
  const pairs = new Map<string, number>();
  for (let index = 0; index < text.length; index++) {
    const pair = (text[index - 1] ?? '\n') + text[index];
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  return { pairs, size: text.length };
}
type Pairs = ReturnType<typeof pairsIn>;

/** How much of the shorter of two texts the other has, and how much of both, from 0 to 1. */
function likeness(a: Pairs, b: Pairs) {
  if (!a.size || !b.size) return a.size === b.size ? 1 : 0;
  const [short, long] = a.size < b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const [pair, times] of short.pairs) shared += Math.min(times, long.pairs.get(pair) ?? 0);
  return shared / short.size / 2 + shared / (a.size + b.size);
}
/** Blocks less alike than this are two blocks, not one that was edited. */
const alike = 0.3;
/** Words found in another place are the ones that were here only when most of them are there. */
const same = 0.7;

/** Whether one block can become the other by changes to its content and attributes. */
const canBecome = (was: Node, next: Node) =>
  !was.isLeaf &&
  !next.isLeaf &&
  was.inlineContent === next.inlineContent &&
  (was.type === next.type ||
    (was.type.spec.code === next.type.spec.code &&
      was.type.validContent(next.content) &&
      next.type.validContent(was.content)));

/** Which texts were edited rather than replaced: the pairs, in order, that keep the most of them. */
function editedPairs(
  was: readonly string[],
  next: readonly string[],
  can: (i: number, j: number) => boolean = () => true,
) {
  const pairs: [number, number][] = [];
  // A note written anew has no blocks to follow one by one.
  if (was.length * next.length > 40_000) return pairs;
  const before = was.map(pairsIn);
  const after = next.map(pairsIn);
  const width = next.length + 1;
  const best = new Float64Array((was.length + 1) * width);
  const together = new Float64Array(best.length);
  for (let i = was.length - 1; i >= 0; i--)
    for (let j = next.length - 1; j >= 0; j--) {
      const at = i * width + j;
      const like = can(i, j) ? likeness(before[i], after[j]) : 0;
      together[at] = like < alike ? 0 : like + best[at + width + 1];
      best[at] = Math.max(together[at], best[at + width], best[at + 1]);
    }
  for (let i = 0, j = 0; i < was.length && j < next.length;) {
    const at = i * width + j;
    if (together[at] && together[at] === best[at]) pairs.push([i++, j++]);
    else if (best[at + width] >= best[at + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Where each child of a node begins; its end comes last. */
function offsets(node: Node) {
  const at: number[] = [];
  node.forEach((_child, offset) => at.push(offset));
  at.push(node.content.size);
  return at;
}

/** Makes `next`'s line of the one whose text begins at `start`, from its last change to its first. */
function takeLine(tr: Transaction, was: Node, start: number, next: Node) {
  const old = inlineItems(was, true);
  const fresh = inlineItems(next, true);
  const { from, to } = ownText(was, old.keys);
  for (const run of changedRuns(old.keys.slice(from, to), fresh.keys).reverse())
    tr.replaceWith(
      start + old.at[from + run.from],
      start + old.at[from + run.to],
      next.content.cut(fresh.at[run.start], fresh.at[run.end]),
    );
}

/** Makes `next` of the block at `at`: its content, then what it is. */
function takeBlock(tr: Transaction, was: Node, at: number, next: Node) {
  if (was.inlineContent) takeLine(tr, was, at + 1, next);
  else takeBlocks(tr, was, at + 1, was.children.map(keyOf), next, takeBlock);
  const attrs = 'id' in next.attrs ? { ...next.attrs, id: was.attrs.id ?? '' } : next.attrs;
  if (!was.hasMarkup(next.type, attrs, next.marks))
    tr.setNodeMarkup(at, next.type, attrs, next.marks);
}

/** Makes `next` of a block of the note itself, whole when its parts do not fit one after another. */
function takeWhole(tr: Transaction, was: Node, at: number, next: Node) {
  try {
    takeBlock(tr, was, at, next);
  } catch {
    // The block is put in below.
  }
  const taken = tr.doc.nodeAt(at)!;
  if (keyOf(taken) !== keyOf(next)) tr.replaceWith(at, at + taken.nodeSize, next);
}

/**
 * Makes `next`'s blocks of those in `was`, whose content begins at `start`, from the last
 * change to the first, so what is before one keeps its place. `keys` is what each of
 * the blocks compared says; any after them stay as they are. `take` makes one block of
 * another.
 */
function takeBlocks(
  tr: Transaction,
  was: Node,
  start: number,
  keys: string[],
  next: Node,
  take: typeof takeBlock,
) {
  const at = offsets(was);
  for (const run of changedRuns(keys, next.children.map(keyOf)).reverse()) {
    const pairs = editedPairs(
      was.children.slice(run.from, run.to).map(wordsOf),
      next.children.slice(run.start, run.end).map(wordsOf),
      (i, j) => canBecome(was.child(run.from + i), next.child(run.start + j)),
    ).map(([i, j]) => [run.from + i, run.start + j]);
    let { to, end } = run;
    for (const [i, j] of [[run.from - 1, run.start - 1], ...pairs].reverse()) {
      // The blocks between this pair and the one after it give way to the new ones.
      if (i + 1 < to || j + 1 < end)
        tr.replaceWith(start + at[i + 1], start + at[to], next.children.slice(j + 1, end));
      if (i < run.from) break;
      take(tr, was.child(i), start + at[i], next.child(j));
      to = i;
      end = j;
    }
  }
}

/** An empty line at the end is only in the editor: the person is about to write there. */
const blank = (node: Node | null | undefined) =>
  node?.type.name === 'paragraph' &&
  node.children.every((child) => child.isText && !child.marks.length && !child.text!.trim());

/** What a block is and says, to find it in the file again, however it is escaped or spaced there. */
const says = (block: Node) => block.type.name + wordsOf(block).replace(/<br *\/?>|[\s\\]+/g, '');

/**
 * The page's blocks as the file has them (`file`, read again), each beside the block that
 * says the same there: one the file reads as something else, or as two, stands for itself.
 */
function asFiled(blocks: readonly Node[], file: Node) {
  const filed = [...blocks];
  let shift = 0;
  let next = 0;
  const pairTo = (end: number) => {
    for (; next < end; next++) filed[next] = file.child(next + shift);
  };
  for (const { from, to, start, end } of changedRuns(blocks.map(says), file.children.map(says))) {
    pairTo(from);
    next = to;
    shift += end - start - (to - from);
  }
  pairTo(blocks.length);
  return filed;
}

/**
 * A line of text on the page, whose words begin at `start`: after the marks that make it one,
 * where a list, a quote or a table is kept as source. A table's row has a line for each cell.
 */
interface Line {
  from: number;
  start: number;
  to: number;
  words: Node;
}
const marks = /^(?:[\s>|]|[-*+] |\d+[.)] |\[[ xX]\] |\[\^[^\]\s]+\]:)*/;

function linesOf(doc: Node) {
  const lines: Line[] = [];
  doc.descendants((block, pos) => {
    if (!block.inlineContent) return true;
    const source = block.type.spec.code;
    const text = block.textBetween(0, block.content.size, undefined, (leaf) =>
      leaf.type.name === 'hardbreak' ? '\n' : '\ufffc',
    );
    let from = pos + 1;
    for (const line of text.split('\n')) {
      const cells = source && /^\s*\|/.test(line) ? line.split(/(?<!\\)(?=\|)/) : [line];
      for (const cell of cells) {
        const to = from + cell.length;
        const start = from + (source ? marks.exec(cell)![0].length : 0);
        // A blank line of source is between lines, as the space around a paragraph is.
        if (!source || start < to)
          lines.push({ from, start, to, words: block.cut(start - pos - 1, to - pos - 1) });
        from = to;
      }
      from++;
    }
    return false;
  });
  return lines;
}

/** Which of `now` stands where line `index` of `was` stood, and those `was` does not have. */
function alignLines(was: string[], now: string[], index: number) {
  // An empty line is known by the line before it.
  const keys = (lines: string[]) => lines.map((line, i) => line || `${lines[i - 1]}\n`);
  const fresh: number[] = [];
  let aligned: number | undefined = index;
  for (const { from, to, start, end } of changedRuns(keys(was), keys(now))) {
    for (let j = start; j < end; j++) fresh.push(j);
    if (index >= to) aligned = index + end - to;
    else if (index >= from) {
      const pairs = editedPairs(was.slice(from, to), now.slice(start, end));
      const pair = pairs.find(([i]) => from + i === index);
      aligned = pair && start + pair[1];
    }
  }
  return { aligned, fresh };
}

/**
 * Where a place is now by the words of its line: in the line that stands there (at `near`), in
 * the one that took its line's place, or in another one the version wrote. The line that says
 * the very same goes before one that is like it, and is the only one looked for when the place
 * `stands`. Undefined when the words are gone. On `side` 1 it goes before the words after it,
 * not after those before it.
 */
function sameWords($place: ResolvedPos, doc: Node, near: number, side: number, stands: boolean) {
  const holds =
    (pos: number) =>
    ({ from, to }: Line) =>
      from <= pos && pos <= to;
  const was = linesOf($place.doc);
  const mine = was.findIndex(holds($place.pos));
  if (mine < 0) return undefined;
  const now = linesOf(doc);
  const textOf = ({ words }: Line) =>
    wordsOf(words)
      .replace(/^\s*<br *\/?>\s*$/, '')
      .trim();
  const [before, after] = [was.map(textOf), now.map(textOf)];
  const words = pairsIn(before[mine]);
  let found = { index: -1, like: 0 };
  const compare = (index: number | undefined, least: number) => {
    if (index === undefined || index < 0) return;
    const like = likeness(words, pairsIn(after[index]));
    if (like >= least && like > found.like) found = { index, like };
  };
  compare(now.findIndex(holds(near)), stands ? 1 : alike);
  if (found.like < 1) {
    const exact = stands || found.like >= same;
    const { aligned, fresh } = alignLines(before, after, mine);
    compare(aligned, exact ? 1 : alike);
    // A line that was there before is not the one that is gone, however alike they are.
    if (words.size) for (const index of fresh) compare(index, exact ? 1 : same);
  }
  if (!found.like) return undefined;
  const [old, line] = [was[mine], now[found.index]];
  const offset = $place.pos - old.start;
  if (!words.size) return line.start;
  if (offset < 0) return Math.max(line.from, line.start + offset);
  const items = inlineItems(old.words, false);
  const next = inlineItems(line.words, false);
  const index = items.at.findIndex((at) => at >= offset);
  let moved = index;
  for (const { from, to, start, end } of changedRuns(items.keys, next.keys)) {
    // What was added right at the place comes after it, but for a place at a line's start.
    if (from > index || (from === index && (to > index || (index && side < 0)))) break;
    moved = to <= index ? index + end - to : start;
  }
  return line.start + next.at[moved];
}

/** The top-level block an empty line kept for the person was put in, and what it was before. */
interface KeptLine {
  index: number;
  was: Node[];
}
const keptLine = 'irori-kept-line';

/**
 * Puts back the empty line the person is about to write on, which the version does not have:
 * where it was, or below what took the place of its list. Undefined in a table's row that
 * still stands, where the cell that took its place is the one to write in.
 */
function keepLine(tr: Transaction, $at: ResolvedPos) {
  let depth = $at.depth;
  while (depth > 1 && $at.node(depth - 1).childCount === 1) depth--;
  let line = $at.node(depth);
  const start = $at.before(depth);
  const { pos, deletedAcross } = tr.mapping.mapResult(start, -1);
  let $pos = tr.doc.resolve(deletedAcross ? tr.mapping.map(start, 1) : pos);
  let inside = $at.pos - start;
  if (line.type.spec.tableRole && $pos.parent.type.spec.tableRole === 'row') return undefined;
  if (
    line.type.spec.tableRole ||
    !$pos.parent.canReplaceWith($pos.index(), $pos.index(), line.type)
  ) {
    line = $at.parent;
    inside = 1;
    if ($pos.depth) $pos = tr.doc.resolve($pos.after(1));
  }
  const index = $pos.index(0);
  tr.setMeta(keptLine, { index, was: $pos.depth ? [tr.doc.child(index)] : [] } as KeptLine);
  tr.insert($pos.pos, line);
  return $pos.pos + inside;
}

/** The document on show once a version was taken in, without what only the page has. */
export function asVersion(transaction: Transaction, doc: Node, next: Node) {
  const blocks = [...doc.children];
  const kept: KeptLine | undefined = transaction.getMeta(keptLine);
  if (kept) blocks.splice(kept.index, 1, ...kept.was);
  return doc.copy(Fragment.from(blocks.slice(0, next.childCount)));
}

/** What a selection holds, its images and other pieces by what they are. */
const selected = (doc: Node, { ranges }: Selection) =>
  ranges
    .map(({ $from, $to }) =>
      doc.textBetween($from.pos, $to.pos, '\n', ({ type, attrs }) =>
        type.name === 'hardbreak' ? '\n' : JSON.stringify([type.name, attrs]),
      ),
    )
    .join('\n');

/**
 * The transaction that puts another version of the note, `next`, into the document on
 * show, outside the undo history. `file` is what the document was last written as, read
 * again: a block that says the same there and in `next` stays as the person has it. An
 * empty line `next` does not have stays only for someone who is `writing`, not for a cursor
 * left there: they may have asked for that line to be filled, or taken away. A version the
 * person chose `instead` of their own words ends what undo can take back.
 */
export function takeVersion(
  state: EditorState,
  next: Node,
  file?: Node,
  writing = true,
  taken: VersionTaken = 'beside',
): Transaction {
  const { doc, selection, tr } = state;
  const waiting = blank(doc.lastChild) && !blank(next.lastChild) ? 1 : 0;
  const blocks = doc.children.slice(0, doc.childCount - waiting);
  const filed = file ? asFiled(blocks, file) : blocks;
  takeBlocks(tr, doc, 0, filed.map(keyOf), next, takeWhole);
  /** Where a place is now, and whether what is beside it on that side is still there. */
  const place = ($at: ResolvedPos, side: number) => {
    const { pos, deletedAcross, deletedBefore, deletedAfter } = tr.mapping.mapResult($at.pos, side);
    const gone = deletedAcross || (side < 0 ? deletedBefore : deletedAfter);
    // Beside the same letters it can still be in another line, when its own is elsewhere.
    const written = gone || !tr.doc.resolve(pos).parent.eq($at.parent);
    const words = written ? sameWords($at, tr.doc, pos, side, !gone) : undefined;
    const found = words ?? (gone ? undefined : pos);
    // With its words gone, it is at the start of what stands there now.
    return { pos: found ?? tr.mapping.map($at.pos, -1), gone: found === undefined };
  };
  /** A cursor after the words before it, or at the start of a line before those after it. */
  const cursor = () => {
    const { $head } = selection;
    const { size } = $head.parent.content;
    const { pos, gone } = place($head, $head.parentOffset || !size ? -1 : 1);
    const kept = writing && gone && !size ? keepLine(tr, $head) : undefined;
    const at = tr.doc.resolve(kept ?? pos);
    const found = TextSelection.between(at, at);
    if (found instanceof TextSelection) return found;
    // Nothing is left to write in, only an image or the like: a line of its own at the end.
    tr.insert(tr.doc.content.size, doc.type.contentMatch.defaultType!.create());
    return TextSelection.atEnd(tr.doc);
  };
  let placed: Selection | undefined;
  if (!(selection instanceof TextSelection)) placed = tr.selection;
  else if (!selection.empty) {
    // What the version put beside the selected words is not selected with them.
    const from = place(selection.$from, 1).pos;
    const to = place(selection.$to, -1).pos;
    const [anchor, head] = selection.anchor < selection.head ? [from, to] : [to, from];
    if (from < to) placed = TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head));
  }
  // The next letter takes the place of what is selected, so that is never more than it was.
  if (
    placed?.empty !== selection.empty ||
    !linesWithin(selected(tr.doc, placed), selected(doc, selection))
  )
    placed = cursor();
  // What the next letter is to be (bold, plain after a link) is still so.
  return tr
    .setSelection(placed)
    .setStoredMarks(state.storedMarks)
    .setMeta('addToHistory', false)
    .setMeta(versionTaken, taken);
}
