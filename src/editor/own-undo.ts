import { closeHistory, redo, undo } from '@milkdown/kit/prose/history';
import { Slice, type Fragment, type Node } from '@milkdown/kit/prose/model';
import {
  EditorState,
  Plugin,
  type Command,
  type SelectionBookmark,
  type Transaction,
} from '@milkdown/kit/prose/state';
import {
  Mapping,
  ReplaceAroundStep,
  ReplaceStep,
  Transform,
  type Step,
  type StepMap,
} from '@milkdown/kit/prose/transform';
import { asLines, standsAgain } from '../domain/text-changes';

/*
 * Undo takes back what the person wrote, and never a word of a version that came in from
 * outside (take-version.ts). ProseMirror carries an edit over such a version as one stretch
 * from its first word to its last, so words the version put in between would go with it, and
 * words both of them put back would stand there twice. As a version comes in, every edit is
 * therefore undone once beside the page, around the words of the version, and written into the
 * history again as what that changed. Where the two cannot be told apart the history ends:
 * that edit and those before it stay as they are, and all do when the version is the page as it
 * was before one of them.
 */

/** Marks the transaction that takes in a version, or puts one in place of what was written. */
export const versionTaken = 'irori-version-taken';
export type VersionTaken = 'beside' | 'instead';

interface Range {
  from: number;
  to: number;
}

const letter = /[\p{L}\p{M}\p{N}]/u;
const bothLetters = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && letter.test(a) && letter.test(b);
/** The words of a text as one line, to look for in another. */
const plain = (text: string) => (text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ');

const leafText = ({ type, attrs }: Node) =>
  type.name === 'hardbreak' ? '\n' : ` ${String(attrs.value ?? attrs.src ?? type.name)} `;
const textOf = (node: Node | Fragment, from: number, to: number) =>
  node.textBetween(from, to, '\n', leafText);
/** A line of text with one character for each place in it. */
const lineOf = (block: Node) =>
  block.textBetween(0, block.content.size, undefined, (leaf) =>
    leaf.type.name === 'hardbreak' ? '\n' : '\ufffc',
  );

/**
 * What a version wrote into `doc`, by the maps that put it there and the later ones over it:
 * whole words, and in a line everything from the first word it changed to the last, so what an
 * undo leaves of the line is words that were written together.
 */
function wordsTaken(doc: Node, taken: readonly StepMap[], over: readonly StepMap[]) {
  const written: Range[] = [];
  taken.forEach((map, index) => {
    const later = new Mapping([...taken.slice(index + 1), ...over]);
    map.forEach((_from, _to, start, end) => {
      let from = later.map(start, 1);
      let to = Math.max(from, later.map(end, -1));
      const [first, last] = [from, to].map((at) => {
        const $at = doc.resolve(at);
        const line = $at.parent.inlineContent ? lineOf($at.parent) : '';
        return (place: number) => line[place - $at.start()];
      });
      while (bothLetters(first(from - 1), first(from))) from--;
      while (bothLetters(last(to - 1), last(to))) to++;
      // The space around them goes with what it parted them from.
      while (from < to && first(from)?.trim() === '') from++;
      while (from < to && last(to - 1)?.trim() === '') to--;
      if (textOf(doc, from, to).trim()) written.push({ from, to });
    });
  });
  const words: Range[] = [];
  for (const { from, to } of written.sort((a, b) => a.from - b.from)) {
    const last = words.at(-1);
    const joined =
      last &&
      (from <= last.to ||
        (doc.resolve(last.to).sameParent(doc.resolve(from)) &&
          doc.resolve(from).parent.inlineContent &&
          !textOf(doc, last.to, from).includes('\n')));
    if (joined) last.to = Math.max(last.to, to);
    else words.push({ from, to });
  }
  return words;
}

/** Takes the block at `at` out, or its text where what it is in cannot do without it. */
function removeBlock(tr: Transform, at: number) {
  const $at = tr.doc.resolve(at);
  const node = $at.nodeAfter!;
  if ($at.parent.canReplace($at.index(), $at.index() + 1)) tr.delete(at, at + node.nodeSize);
  else if (node.inlineContent && node.content.size) tr.delete(at + 1, at + 1 + node.content.size);
}

/**
 * Takes out what stands between two places, with the blocks it leaves empty. The lines at its
 * ends become one where the edit had made them two, but not when `apart`.
 */
function cut(tr: Transform, from: number, to: number, apart: boolean) {
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  if ($from.sameParent($to)) return void tr.delete(from, to);
  if (!apart && !tr.maybeStep(new ReplaceStep(from, to, Slice.empty)).failed) return;
  const first = tr.steps.length;
  const whole: number[] = [];
  const parts: Range[] = [];
  tr.doc.nodesBetween(from, to, (node, pos) => {
    const end = pos + node.nodeSize;
    if (node.isText) parts.push({ from: Math.max(pos, from), to: Math.min(end, to) });
    else if (pos >= from && end <= to) {
      if (node.isInline) parts.push({ from: pos, to: end });
      else whole.push(pos);
      return false;
    }
    return true;
  });
  const places = [...whole.map((at) => ({ from: at, to: at })), ...parts];
  for (const part of places.sort((a, b) => b.from - a.from))
    if (part.from === part.to) removeBlock(tr, part.from);
    else tr.delete(part.from, part.to);
  // The line it ends in began with the edit: with nothing left in it, it goes as well.
  const after = tr.mapping.slice(first);
  const edge = after.map(from, -1);
  const $end = tr.doc.resolve(after.map(to, -1));
  let { depth } = $end;
  if (!$end.parent.inlineContent || $end.parent.content.size || $end.before() < edge) return;
  while (depth > 1 && $end.node(depth - 1).childCount === 1 && $end.before(depth - 1) >= edge)
    depth--;
  removeBlock(tr, $end.before(depth));
}

/**
 * Whether an edit puts words elsewhere, or back in another form, that it takes out in a step (a
 * block that was moved), while a version changed them there: that would be left behind.
 */
function movesChanged(edit: Transaction, index: number, over: Mapping, now: Node) {
  const step = edit.steps[index];
  if (!(step instanceof ReplaceStep) || step.from === step.to) return false;
  const was = edit.docs[index];
  const out = plain(textOf(was, step.from, step.to)).split(' ');
  const back = edit.steps.flatMap((it) =>
    it instanceof ReplaceStep ? plain(textOf(it.slice.content, 0, it.slice.content.size)) : [],
  );
  const words = new Set(back.join(' ').split(' '));
  if (!out[0] || out.filter((word) => words.has(word)).length * 2 <= out.length) return false;
  const [from, to] = [over.map(step.from, 1), over.map(step.to, -1)];
  return from > to || !now.slice(from, to).content.eq(was.slice(step.from, step.to).content);
}

/** The character of the line at a place, on one side of it. */
function beside(doc: Node, at: number, side: -1 | 1) {
  const $at = doc.resolve(at);
  if (!$at.parent.inlineContent) return undefined;
  return lineOf($at.parent)[$at.parentOffset + (side < 0 ? -1 : 0)];
}

/** How often a page, or a part of it, has a line. */
const copies = (doc: Node, line: string, from = 0, to = doc.content.size) =>
  from < to ? plain(textOf(doc, from, to)).split(line).length - 1 : 0;

/** What is asked of a line while an edit is taken back. */
interface Asked {
  /** The page would have fewer of it than before the edit. */
  short: (line: string) => boolean;
  /** It stood in the page before this edit or an earlier one. */
  older: (line: string) => boolean;
}

/**
 * Whether the version put the words of `text` back itself, at a place or as whole `lines`
 * elsewhere. A line it only moved from another place is `short` now: a copy would be lost.
 * `line` is the one the words go back into, as it was with them.
 */
function putBack(
  doc: Node,
  words: Range[],
  text: string,
  at: Range,
  line: string | undefined,
  { short, older }: Asked,
) {
  const lines = text.split('\n').map(plain).filter(Boolean);
  if (!lines.length) return 'none';
  const whole = line === undefined;
  const $at = doc.resolve(at.to);
  const [start, end] = $at.parent.inlineContent ? [$at.start(), $at.end()] : [at.to, at.to];
  const written = words.map(({ from, to }) => ({
    text: plain(textOf(doc, from, to)),
    lines: textOf(doc, from, to).split('\n').map(plain),
    here: from <= end && to >= Math.min(start, at.from),
    // On the line above or below.
    next: from > end ? !plain(textOf(doc, end, from)) : !plain(textOf(doc, to, start)),
  }));
  const here = written.filter((it) => it.here);
  // Or in the line beside it, as that one was before it was changed.
  const back = written.flatMap((it) =>
    it.next ? it.lines.filter((old) => old && older(old)) : [],
  );
  const holds = (among: typeof written) => (line: string) =>
    among.some((it) => it.text.includes(line));
  const moved = lines.some(short);
  if (lines.every(holds(here)) || lines.every((it) => back.some((old) => old.includes(it))))
    return moved ? 'some' : 'all';
  // A word or two can stand elsewhere by chance, and a whole line does not.
  const long = lines.filter((line) => line.length >= (whole ? 3 : 8));
  if (!moved && long.length && long.every(holds(written))) return 'all';
  if (line && !short(line) && written.some((it) => it.lines.includes(line))) return 'all';
  const halfIn = (some: string, other: string) => {
    const letters = some.replaceAll(' ', '');
    const shared = some.split(' ').filter((word) => other.includes(word));
    return shared.join('').length * 2 >= letters.length;
  };
  const all = lines.join(' ');
  return long.some((line) => !short(line) && holds(written)(line)) ||
    [...here.map((it) => it.text), ...back].some(
      (some) => some && (halfIn(some, all) || halfIn(all, some)),
    )
    ? 'some'
    : 'none';
}

/**
 * Takes one step of an edit back around the `words` of a version. False, with nothing done, when
 * what the person had taken out has no place of its own to go back to. `was` is the page the
 * step was for.
 */
function takeBack(
  tr: Transform,
  step: Step,
  was: Node,
  over: Mapping,
  words: Range[],
  asked: Asked,
) {
  const mapped = step.map(over);
  if (step instanceof ReplaceAroundStep) {
    const text = textOf(step.slice.content, 0, step.slice.content.size);
    const place = { from: over.map(step.from, -1), to: over.map(step.from, 1) };
    const back = putBack(tr.doc, words, text, place, undefined, asked);
    if (back !== 'none') return back === 'all';
    // Nothing is left of what it was around.
    if (!(mapped instanceof ReplaceAroundStep) || mapped.from >= mapped.to) return !text.trim();
  }
  if (!(step instanceof ReplaceStep)) {
    if (mapped) tr.maybeStep(mapped);
    return true;
  }
  let start = over.mapResult(step.from, 1);
  // Words that go back where the edit had parted a line: what followed them may be gone.
  if (step.from === step.to && start.deletedAcross) start = over.mapResult(step.from, -1);
  const end = step.from === step.to ? start : over.mapResult(step.to, -1);
  let { slice } = step;
  let text = textOf(slice.content, 0, slice.content.size);
  if (start.deletedAcross && end.deletedAcross) return !text.trim();
  const { doc } = tr;
  const from = start.pos;
  const to = Math.max(from, end.pos);
  // The words of the version in there, and what is the person's around them.
  const inside = words
    .filter((it) => it.to > from && it.from < to)
    .map((it) => ({ from: Math.max(it.from, from), to: Math.min(it.to, to) }));
  const own = [...inside, { from: to, to }].map((it, index) => ({
    from: inside[index - 1]?.to ?? from,
    to: it.from,
  }));
  // What the version wrote is not parted, nor do words become one that were not.
  const next = own[0].to;
  const [left, right] = [beside(doc, from, -1), beside(doc, next, 1)];
  const after = words.some((it) => it.from < from && it.to >= from);
  const before =
    (next === to || next === from) && words.some((it) => it.from <= next && it.to > next);
  if (slice.size && after && before && bothLetters(left, right)) return false;
  const [wasLeft, wasRight] = [beside(was, step.from, -1), beside(was, step.to, 1)];
  if (text.trim()) {
    const blocks = slice.openStart > 0 || !!slice.content.firstChild?.isBlock;
    const [$a, $b] = [was.resolve(step.from), was.resolve(step.to)];
    const [head, tail] = [textOf(was, $a.start(), $a.pos), textOf(was, $b.pos, $b.end())];
    const line = blocks ? undefined : plain(head + text + tail);
    const place = { from: over.map(step.from, -1), to: from };
    const back = putBack(doc, words, text, place, line, asked);
    if (back === 'all') [slice, text] = [Slice.empty, ''];
    else if (
      back === 'some' ||
      // The version wrote over the edit.
      (inside.length && own.every((it) => !textOf(doc, it.from, it.to).trim())) ||
      (bothLetters(left, text[0]) && (after || !bothLetters(wasLeft, text[0]))) ||
      ((next === to || next === from) &&
        bothLetters(text.at(-1), right) &&
        (before || !bothLetters(text.at(-1), wasRight)))
    )
      return false;
  }
  const meets =
    !slice.size && from < to && bothLetters(left, right) && !bothLetters(wasLeft, wasRight);
  /** A line the version wrote in stays a line of its own. */
  const apart = (a: number, b: number) => {
    const $b = doc.resolve(b);
    return (
      $b.parent.inlineContent &&
      !doc.resolve(a).sameParent($b) &&
      words.some((it) => it.from < $b.end() && it.to > b)
    );
  };
  const plainly =
    !inside.length && !meets && slice === step.slice && (slice.size || !apart(from, to));
  if (plainly && mapped && !tr.maybeStep(mapped).failed) return true;
  for (let index = own.length - 1; index >= 0; index--) {
    let { from: a, to: b } = own[index];
    if (a === b) continue;
    const ends = [index || !text ? beside(doc, a, -1) : text.at(-1), beside(doc, b, 1)];
    const met = (meets || inside.length > 0) && ends.every((it) => it?.trim());
    if (met && doc.resolve(a).sameParent(doc.resolve(b))) {
      const between = textOf(doc, a, b);
      if (!between.at(-1)!.trim()) b--;
      else if (!between[0].trim()) a++;
      else if (bothLetters(ends[0], ends[1])) index < inside.length ? b-- : a++;
      if (a < b) tr.delete(a, b);
    } else cut(tr, a, b, met || apart(a, b));
  }
  if (!slice.size) return true;
  // Last, so the edits before this one find their words in it.
  const { size } = tr.doc.content;
  tr.replace(from, from, slice);
  const put = textOf(tr.doc, from, Math.max(from, from + tr.doc.content.size - size));
  return plain(put).includes(plain(text));
}

/** An edit as it is taken back now: its steps, on what each was made, and the selection after it. */
interface Edit {
  steps: Step[];
  docs: Node[];
  selection: SelectionBookmark;
}

/** Whether two steps leave as much in the place of what they took out. */
function sameSize(one: StepMap, other: StepMap) {
  const [a, b] = [one, other].map((map) => {
    const sizes: number[] = [];
    map.forEach((_from, _to, start, end) => sizes.push(end - start));
    return sizes.join();
  });
  return a === b;
}

/** Carries edits, each undoing (or redoing) the next, over what changed `doc` since: see above. */
function carry(edits: Transaction[], over: readonly StepMap[], doc: Node, words: Range[]) {
  const mapping = new Mapping();
  for (const { mapping: its } of [...edits].reverse())
    for (const map of [...its.maps].reverse()) mapping.appendMap(map.invert());
  let from = mapping.maps.length;
  for (const map of over) mapping.appendMap(map);
  const tr = new Transform(doc);
  const size = (all: Range[]) => all.reduce((sum, it) => sum + it.to - it.from, 0);
  const carried: Edit[] = [];
  let kept = words;
  for (const [at, edit] of edits.entries()) {
    const first = tr.steps.length;
    let whole = true;
    for (const [index, step] of edit.steps.entries()) {
      const before = tr.steps.length;
      const now = mapping.slice(from);
      // What the rest of the edit takes out does not count: it is what was moved here.
      const short = (line: string) => {
        const rest = edit.steps.slice(index + 1).map((later, next) => {
          if (!(later instanceof ReplaceStep)) return 0;
          const over = mapping.slice(from - 1 - next);
          return copies(tr.doc, line, over.map(later.from, 1), over.map(later.to, -1));
        });
        const left = rest.reduce((sum, it) => sum - it, copies(tr.doc, line));
        return left < copies(edit.doc, line);
      };
      const older = (line: string) => edits.slice(at).some((it) => copies(it.doc, line) > 0);
      const back =
        !movesChanged(edit, index, now, tr.doc) &&
        takeBack(tr, step, edit.docs[index], now, kept, { short, older });
      whole &&= back;
      from--;
      const maps = tr.mapping.maps.slice(before);
      // Words that are back as they were are the ones the edits before this one are in.
      const again = maps.length > 0 && sameSize(mapping.maps[from].invert(), maps.at(-1)!);
      maps.forEach((map, index) =>
        mapping.appendMap(map, again && index === maps.length - 1 ? from : undefined),
      );
      const moved = new Mapping(maps);
      kept = kept.map((it) => ({ from: moved.map(it.from, 1), to: moved.map(it.to, -1) }));
    }
    const done = tr.steps.length > first;
    // Half of an edit is not taken back, nor a word of the version with it.
    if (done && (!whole || size(kept) !== size(words))) return { carried, doc: tr.docs[first] };
    if (done)
      carried.push({
        steps: tr.steps.slice(first),
        docs: tr.docs.slice(first),
        selection: edit.selection.getBookmark().map(mapping.slice(from)),
      });
  }
  return { carried, doc: tr.doc };
}

/** Every edit a history can take back (or do again), the next one first, as it would now. */
function editsOf(history: Plugin, state: EditorState, command: Command) {
  const { doc, selection } = state;
  let alone = EditorState.create({ doc, selection, plugins: [history] });
  alone = alone.apply(alone.tr.setMeta('history$', { historyState: history.getState(state) }));
  const edits: Transaction[] = [];
  const take = (tr: Transaction) => {
    edits.push(tr);
    alone = alone.apply(tr);
  };
  while (command(alone, take));
  return edits;
}

const said = new WeakMap<Node, string[]>();
/** The lines of a page that have words, in order. */
function linesOf(page: Node) {
  const lines: string[] = [];
  page.descendants((node) => {
    if (!node.isTextblock && !node.isLeaf) return true;
    let its = said.get(node);
    if (!its) {
      const text = node.isLeaf ? leafText(node) : textOf(node, 0, node.content.size);
      said.set(node, (its = text.split('\n').map(plain).filter(Boolean)));
    }
    lines.push(...its);
    return false;
  });
  return lines;
}

/** Whether a version is the page as it was before one of the edits, or was made from that. */
function madeBefore(edits: Transaction[], page: Node, version: Node) {
  let next = linesOf(page);
  const [now, then] = [next, linesOf(version)].map(asLines);
  return edits.some(({ doc }) => {
    const lines = linesOf(doc);
    let [first, last] = [0, lines.length];
    while (first < last && lines[first] === next[first]) first++;
    while (last > first && lines[last - 1] === next[last - 1 + next.length - lines.length]) last--;
    next = lines;
    const around = (beside: number) =>
      asLines(lines.slice(Math.max(0, first - beside), last + beside));
    return doc.eq(version) || standsAgain(then, now, around);
  });
}

/** The history of `before` for the page as a version left it. */
function historyBeside(
  history: Plugin,
  before: EditorState,
  after: EditorState,
  words: () => Range[],
  over: readonly StepMap[],
) {
  const [done, undone] = [undo, redo].map((command) => editsOf(history, before, command));
  if (!done.length && !undone.length) return undefined;
  // The version has lines then of its own that were moved or doubled since.
  if ([done, undone].some((edits) => madeBefore(edits, before.doc, after.doc)))
    return history.spec.state!.init({}, after);
  const written = words();
  const back = carry(done, over, after.doc, written);
  const again = carry(undone, over, after.doc, written);
  // Written from the first edit to the last, and then what was undone, which is undone again.
  let state = EditorState.create({ doc: back.doc, plugins: [history] });
  const apply = (tr: Transaction) => void (state = state.apply(tr));
  const select = (selection: SelectionBookmark) =>
    apply(state.tr.setSelection(selection.resolve(state.doc)));
  for (const { steps, docs, selection } of back.carried.reverse()) {
    select(selection);
    const tr = closeHistory(state.tr);
    for (let index = steps.length - 1; index >= 0; index--)
      tr.step(steps[index].invert(docs[index]));
    apply(tr);
  }
  select(after.selection.getBookmark());
  for (const { steps, selection } of again.carried) {
    const tr = closeHistory(state.tr);
    for (const step of steps) tr.step(step);
    apply(tr);
    select(selection);
  }
  for (const _edit of again.carried) undo(state, apply);
  apply(closeHistory(state.tr));
  return history.getState(state);
}

/** The undo (or `redo`) a transaction is, or was made in answer to. */
export function undoOf(tr: Transaction): { redo: boolean } | undefined {
  const root: Transaction | undefined = tr.getMeta('appendedTransaction');
  return (root ?? tr).getMeta('history$');
}

/** Whether a transaction made in answer to an undo moves text the edits still to undo are in. */
function movesText(tr: Transaction) {
  if (!tr.getMeta('appendedTransaction') || !undoOf(tr)) return false;
  return tr.mapping.maps.some((map, index) => {
    let moved = false;
    map.forEach((from, to, start, end) => {
      moved ||= to - from !== end - start && to < tr.docs[index].content.size;
    });
    return moved;
  });
}

/** Keeps the undo history to what the person wrote, whenever a version is taken in. */
export const ownUndo = () =>
  new Plugin({
    appendTransaction(transactions, before, after) {
      const history = after.plugins.find((it) => (it as { key?: string }).key === 'history$');
      if (!history) return null;
      // A table that comes back is given its missing cells: the edits before it, which the
      // history does not carry over that, would take out words at other places.
      const moving = transactions.find(movesText);
      if (moving) {
        const lost = undoOf(moving)!.redo ? 'undone' : 'done';
        const none = history.spec.state!.init({}, after);
        const historyState = { ...history.getState(after), [lost]: none[lost] };
        return after.tr.setMeta('history$', { historyState });
      }
      const taking = transactions.find((tr) => tr.getMeta(versionTaken));
      if (!taking) return null;
      const later = transactions.slice(transactions.indexOf(taking) + 1);
      const over = later.flatMap((tr) => tr.mapping.maps);
      let historyState = history.spec.state!.init({}, after);
      if ((taking.getMeta(versionTaken) as VersionTaken) === 'beside')
        try {
          historyState = historyBeside(
            history,
            before,
            after,
            () => wordsTaken(after.doc, taking.mapping.maps, over),
            transactions.flatMap((tr) => tr.mapping.maps),
          );
        } catch {
          // The version is taken in whatever becomes of the history, which ends here.
        }
      return historyState ? after.tr.setMeta('history$', { historyState }) : null;
    },
  });
