import type { Node, ResolvedPos } from '@milkdown/kit/prose/model';
import { TextSelection, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { changedRuns } from '../domain/text-changes';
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

/** Which blocks were edited rather than replaced: the pairs, in order, that keep the most text. */
function editedPairs(was: readonly Node[], next: readonly Node[]) {
  const pairs: [number, number][] = [];
  // A note written anew has no blocks to follow one by one.
  if (was.length * next.length > 40_000) return pairs;
  const before = was.map((node) => pairsIn(node.textContent));
  const after = next.map((node) => pairsIn(node.textContent));
  const width = next.length + 1;
  const best = new Float64Array((was.length + 1) * width);
  const together = new Float64Array(best.length);
  for (let i = was.length - 1; i >= 0; i--)
    for (let j = next.length - 1; j >= 0; j--) {
      const at = i * width + j;
      const like = canBecome(was[i], next[j]) ? likeness(before[i], after[j]) : 0;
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
      was.children.slice(run.from, run.to),
      next.children.slice(run.start, run.end),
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
 * Where a place whose words were written anew is now: at those words, in the line that
 * stands there (at `near`) or in another one the version wrote; undefined when they are gone.
 */
function sameWords($place: ResolvedPos, doc: Node, near: number) {
  const words = pairsIn($place.parent.textContent);
  const $near = doc.resolve(near);
  let found = { block: $near.parent, start: $near.start(), like: 0 };
  const compare = (block: Node, start: number, least: number) => {
    const like = words.size ? likeness(words, pairsIn(block.textContent)) : 0;
    if (like >= least && like > found.like) found = { block, start, like };
  };
  if ($near.parent.inlineContent) compare($near.parent, $near.start(), alike);
  if (found.like < same) {
    // A block that was there before is not the one that is gone, however alike they are.
    const before = new Set<Node>();
    $place.doc.descendants((block) => void before.add(block));
    doc.descendants((block, at) => {
      if (before.has(block)) return false;
      if (block.inlineContent) compare(block, at + 1, same);
      return !block.inlineContent;
    });
  }
  if (!found.like) return undefined;
  const was = inlineItems($place.parent, false);
  const now = inlineItems(found.block, false);
  const index = was.at.findIndex((offset) => offset >= $place.parentOffset);
  let moved = index;
  for (const run of changedRuns(was.keys, now.keys)) {
    if (run.from >= index) break;
    moved = run.to <= index ? index + run.end - run.to : run.start;
  }
  return found.start + now.at[moved];
}

/**
 * The transaction that puts another version of the note, `next`, into the document on
 * show, outside the undo history. `file` is what the document was last written as, read
 * again: a block that says the same there and in `next` stays as the person has it.
 */
export function takeVersion(state: EditorState, next: Node, file?: Node): Transaction {
  const { doc } = state;
  const waiting = blank(doc.lastChild) && !blank(next.lastChild) ? 1 : 0;
  const blocks = doc.children.slice(0, doc.childCount - waiting);
  const filed = file ? asFiled(blocks, file) : blocks;
  const { tr } = state;
  takeBlocks(tr, doc, 0, filed.map(keyOf), next, takeWhole);
  /** Where a place is now: after the words before it, or at the start of a line before those after it. */
  const place = (at: number) => {
    const $at = doc.resolve(at);
    const side = $at.parentOffset || !$at.parent.content.size ? -1 : 1;
    const { pos, deletedAcross } = tr.mapping.mapResult(at, side);
    return (deletedAcross ? sameWords($at, tr.doc, pos) : undefined) ?? pos;
  };
  const { selection } = state;
  if (selection instanceof TextSelection)
    tr.setSelection(
      TextSelection.between(
        tr.doc.resolve(place(selection.anchor)),
        tr.doc.resolve(place(selection.head)),
      ),
    );
  // What the next letter is to be (bold, plain after a link) is still so.
  return tr.setStoredMarks(state.storedMarks).setMeta('addToHistory', false);
}
