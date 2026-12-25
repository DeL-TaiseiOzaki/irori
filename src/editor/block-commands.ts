import { closeHistory } from '@milkdown/kit/prose/history';
import { Fragment, type Node, type ResolvedPos, type Schema } from '@milkdown/kit/prose/model';
import {
  NodeSelection,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { canJoin } from '@milkdown/kit/prose/transform';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import { $inputRule } from '@milkdown/kit/utils';
import type { EditorView } from '@milkdown/kit/prose/view';
import { calloutAt } from './callout-node';
import { newCallout, withoutMarker } from './callout-commands';
import { openFold } from './folding';

/*
 * What can be done with a whole block, from the `/` menu and the block's own menu.
 * A block is what the person sees as one: a list item, a callout or a quote with
 * what it holds, a toggle, or else the line, heading or other node the cursor is in.
 */

export type TurnKind =
  | 'text'
  | `h${1 | 2 | 3 | 4 | 5 | 6}`
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'toggle'
  | 'callout'
  | 'quote'
  | 'code';

const isList = (node: Node) => /^(bullet|ordered)_list$/.test(node.type.name);

/**
 * Where the block at `$pos` stands (the position before it), if it is in one. With
 * `line` it is the line's own block, also inside a quote or a callout.
 */
export function blockPos($pos: ResolvedPos, line = false): number | undefined {
  let found: number | undefined;
  for (let depth = 1; depth <= $pos.depth; depth++) {
    const node = $pos.node(depth);
    const { name } = node.type;
    if (isList(node)) continue;
    if (name === 'toggle_summary') break;
    found = $pos.before(depth);
    if (name === 'blockquote' && line) continue;
    if (name === 'blockquote' || name === 'table') break;
    if (name === 'list_item') {
      const inner = depth < $pos.depth ? $pos.node(depth + 1) : undefined;
      if (!inner || !isList(inner)) break;
    } else if (name !== 'toggle') break;
  }
  // The cursor beside a block, or one selected whole.
  return found ?? ($pos.nodeAfter?.isBlock ? $pos.pos : undefined);
}

/** The kind a block is, among those it can be turned into; none for one that cannot. */
export function kindOf(node: Node): TurnKind | undefined {
  switch (node.type.name) {
    case 'paragraph':
      return 'text';
    case 'heading':
      return `h${node.attrs.level as 1}`;
    case 'code_block':
      return 'code';
    case 'toggle':
      return 'toggle';
    case 'blockquote':
      return calloutAt(node, 0) ? 'callout' : 'quote';
    case 'list_item':
      return node.attrs.checked != null
        ? 'task'
        : node.attrs.listType === 'ordered'
          ? 'ordered'
          : 'bullet';
  }
  return undefined;
}

/** A block as the words of its first line and the blocks under them. */
function parts(node: Node, pos: number): { inline: Fragment; rest: Node[] } {
  const { schema } = node.type;
  if (node.type.name === 'code_block') {
    const nodes = node.textContent
      .split('\n')
      .flatMap((line, index) => [
        ...(index ? [schema.nodes.hardbreak.create()] : []),
        ...(line ? [schema.text(line)] : []),
      ]);
    return { inline: Fragment.from(nodes), rest: [] };
  }
  if (node.isTextblock) return { inline: node.content, rest: [] };
  const blocks = calloutAt(node, pos) ? withoutMarker(node, pos) : [...node.content.content];
  const [first, ...rest] = blocks;
  if (node.type.name === 'toggle') {
    const empty = rest.length === 1 && rest[0].type.name === 'paragraph' && !rest[0].content.size;
    return { inline: first.content, rest: empty ? [] : rest };
  }
  return first?.isTextblock && !first.type.spec.code
    ? { inline: first.content, rest }
    : { inline: Fragment.empty, rest: blocks };
}

/** A line as plain words, for a title or code. */
const words = (inline: Fragment) =>
  inline.textBetween(0, inline.size, '\n', (leaf) =>
    leaf.type.name === 'hardbreak' ? '\n' : String(leaf.attrs.value ?? ''),
  );

/** The blocks that a line and what is under it make as a `kind`. */
function build(schema: Schema, kind: TurnKind, inline: Fragment, rest: Node[], was: Node): Node[] {
  const { nodes } = schema;
  const paragraph = () => nodes.paragraph.create(null, inline);
  const text = (value: string) => (value ? schema.text(value) : null);
  if (kind === 'text') return [paragraph(), ...rest];
  if (kind === 'code') return [nodes.code_block.create(null, text(words(inline))), ...rest];
  if (kind === 'quote') return [nodes.blockquote.create(null, [paragraph(), ...rest])];
  if (kind === 'callout') {
    const callout = newCallout(schema, inline);
    return [callout.copy(callout.content.append(Fragment.from(rest)))];
  }
  if (kind === 'toggle') {
    const title = words(inline).replace(/\n/g, ' ');
    const summary = nodes.toggle_summary.create(null, text(title));
    return [
      nodes.toggle.create(null, [summary, ...(rest.length ? rest : [nodes.paragraph.create()])]),
    ];
  }
  if (kind === 'bullet' || kind === 'ordered' || kind === 'task') {
    const ordered = kind === 'ordered';
    const item = nodes.list_item.create(
      {
        ...(was.type === nodes.list_item ? was.attrs : {}),
        ...(kind === 'task'
          ? { checked: was.attrs.checked ?? false }
          : {
              checked: null,
              listType: ordered ? 'ordered' : 'bullet',
              label: ordered ? '1.' : '•',
            }),
      },
      [paragraph(), ...rest],
    );
    return [(ordered ? nodes.ordered_list : nodes.bullet_list).create(null, item)];
  }
  // A heading holds one line.
  const line: Node[] = [];
  inline.forEach((child) => line.push(child.type.name === 'hardbreak' ? schema.text(' ') : child));
  return [nodes.heading.create({ level: Number(kind[1]) }, line), ...rest];
}

/** Lists of one kind that stand side by side are one list. */
function joined(blocks: Node[]): Node[] {
  return blocks.reduce<Node[]>((out, block) => {
    const last = out.at(-1);
    if (!last || !isList(block) || last.type !== block.type) return [...out, block];
    return [...out.slice(0, -1), last.copy(last.content.append(block.content))];
  }, []);
}

/**
 * Puts `blocks` in place of the block at `pos`; an item leaves its list for them,
 * which goes on around them. Returns where the first of them begins.
 */
function replaceBlock(tr: Transaction, pos: number, blocks: Node[]): number {
  const $pos = tr.doc.resolve(pos);
  const node = tr.doc.nodeAt(pos)!;
  if (node.type.name !== 'list_item') {
    tr.replaceWith(pos, pos + node.nodeSize, blocks);
    return pos;
  }
  const list = $pos.parent;
  const index = $pos.index();
  const items = list.content.content;
  const before = index ? [list.copy(Fragment.from(items.slice(0, index)))] : [];
  const after =
    index < items.length - 1
      ? [
          list.type.create(
            list.type.name === 'ordered_list'
              ? { ...list.attrs, order: Number(list.attrs.order ?? 1) + index + 1 }
              : list.attrs,
            items.slice(index + 1),
          ),
        ]
      : [];
  const from = $pos.before();
  tr.replaceWith(from, from + list.nodeSize, joined([...before, ...blocks, ...after]));
  // In the list that goes on, where the item was; else past the items before it.
  return before.length && blocks[0].type === list.type ? pos : from + (before[0]?.nodeSize ?? 0);
}

/** Joins the list at or just before `pos` with a list of its kind on either side. */
function joinBeside(tr: Transaction, pos: number) {
  const $pos = tr.doc.resolve(pos);
  // The list itself: at `pos`, or around it when an item's place was given.
  let start = pos;
  if (!$pos.nodeAfter || !isList($pos.nodeAfter)) {
    let depth = $pos.depth;
    while (depth && !isList($pos.node(depth))) depth--;
    if (!depth) return;
    start = $pos.before(depth);
  }
  const list = tr.doc.nodeAt(start)!;
  const end = start + list.nodeSize;
  if (tr.doc.resolve(end).nodeAfter?.type === list.type && canJoin(tr.doc, end)) tr.join(end);
  if (tr.doc.resolve(start).nodeBefore?.type === list.type && canJoin(tr.doc, start))
    tr.join(start);
}

/** The first place to type at or after `pos`. */
const textAt = (tr: Transaction, pos: number) =>
  Selection.findFrom(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), 1, true) ??
  Selection.atEnd(tr.doc);

/**
 * Makes the cursor's line a block of its own: a paragraph's soft line breaks, as a
 * note wraps its lines, part lines a person sees as blocks of their own.
 */
export function isolateLine(tr: Transaction) {
  const { $head } = tr.selection;
  if ($head.parent.type.name !== 'paragraph') return tr;
  const start = $head.start();
  let before: number | undefined;
  let after: number | undefined;
  $head.parent.forEach((child, offset) => {
    if (child.type.name !== 'hardbreak' || !child.attrs.isInline) return;
    if (offset < $head.parentOffset) before = start + offset;
    else after ??= start + offset;
  });
  if (after !== undefined) {
    // A cursor at the end of its line stays there, not on the next one.
    const head = tr.selection.head;
    tr.delete(after, after + 1).split(after);
    tr.setSelection(TextSelection.create(tr.doc, head));
  }
  if (before !== undefined) {
    const head = tr.selection.head;
    tr.delete(before, before + 1).split(before);
    tr.setSelection(TextSelection.create(tr.doc, head + 1));
  }
  return tr;
}

/** Turns the block at `pos` into a `kind`, keeping the cursor in its words. */
export function turnInto(tr: Transaction, pos: number, kind: TurnKind) {
  const node = tr.doc.nodeAt(pos);
  if (!node || kindOf(node) === kind) return tr;
  const { $head } = tr.selection;
  const inside = $head.pos > pos && $head.pos < pos + node.nodeSize;
  const offset = inside && $head.parent.isTextblock ? $head.parentOffset : undefined;
  const { inline, rest } = parts(node, pos);
  const blocks = build(tr.doc.type.schema, kind, inline, rest, node);
  const at = replaceBlock(tr, pos, blocks);
  // A list made beside one of its kind is one list with it, as Markdown reads it.
  if (isList(blocks[0])) joinBeside(tr, at);
  // Its first line: a callout's after the marker's, an item's in its joined list.
  let line = textAt(tr, at);
  if (offset !== undefined) {
    const { $from } = line;
    const marker = kind === 'callout' ? 2 : 0;
    line = TextSelection.create(
      tr.doc,
      $from.start() + Math.min(offset + marker, $from.parent.content.size),
    );
  }
  tr.setSelection(line);
  // One just made shows open, though the note will draw it closed.
  if (kind === 'toggle') openFold(tr, tr.selection.$from.before(-1));
  return tr;
}

/**
 * Puts a new block at the cursor's line: in its place when it is empty, else after
 * it (inside its item, for a list). `into` puts the cursor in the new block.
 */
export function insertBlock(tr: Transaction, node: Node, into: boolean) {
  const { $head } = tr.selection;
  const pos = blockPos($head, true)!;
  const block = tr.doc.nodeAt(pos)!;
  const line = $head.parent;
  const alone = block === line || (block.type.name === 'list_item' && block.childCount === 1);
  let at: number;
  if (alone && !line.content.size) at = replaceBlock(tr, pos, [node]);
  else {
    at = $head.after();
    tr.insert(at, node);
  }
  const inserted = findFrom(tr, at, node);
  if (into && !node.isLeaf && !node.isAtom) tr.setSelection(textAt(tr, inserted));
  else {
    // Code would take the cursor into itself.
    if (node.type.spec.code) tr.setSelection(textAt(tr, inserted + node.nodeSize));
    else goOn(tr, inserted);
  }
  return tr;
}

/**
 * Brings a block just added into sight, and holds it there while it takes its height: a
 * page, a formula or a diagram is drawn after the editor has scrolled to it. What the
 * person does next ends it.
 */
export function showAdded(view: EditorView, node: Node) {
  let at = -1;
  view.state.doc.descendants((child, pos) => {
    if (child === node) at = pos;
    return at < 0;
  });
  const block = at < 0 ? null : view.nodeDOM(at);
  if (!(block instanceof HTMLElement)) return;
  const sizes = new ResizeObserver(() => block.scrollIntoView({ block: 'nearest' }));
  sizes.observe(block);
  const events = ['pointerdown', 'wheel', 'keydown'];
  const end = () => {
    sizes.disconnect();
    clearTimeout(timer);
    for (const event of events) window.removeEventListener(event, end, true);
  };
  const timer = setTimeout(end, 4000);
  for (const event of events) window.addEventListener(event, end, true);
}

const blank = (node: Node | null) => node?.type.name === 'paragraph' && !node.content.size;

/**
 * Leaves the cursor where the note goes on after the block at `pos`: on the empty line
 * below it, or on a new one where the note ends there. Between two blocks such a line
 * would be saved, so there the block is selected, and the next words make the line.
 */
export function goOn(tr: Transaction, pos: number) {
  const end = pos + tr.doc.nodeAt(pos)!.nodeSize;
  const $end = tr.doc.resolve(end);
  if (!$end.nodeAfter && !$end.depth) tr.insert(end, tr.doc.type.schema.nodes.paragraph.create());
  return tr.setSelection(
    blank(tr.doc.resolve(end).nodeAfter)
      ? TextSelection.create(tr.doc, end + 1)
      : NodeSelection.create(tr.doc, pos),
  );
}

/** Puts the cursor on an empty line below the block at `pos`: a new item in a list. */
export function lineBelow(tr: Transaction, pos: number) {
  const node = tr.doc.nodeAt(pos)!;
  if (blank(node)) return tr.setSelection(TextSelection.create(tr.doc, pos + 1));
  const at = pos + node.nodeSize;
  const paragraph = tr.doc.type.schema.nodes.paragraph.create();
  const item = node.type.name === 'list_item';
  if (!blank(tr.doc.resolve(at).nodeAfter))
    tr.insert(
      at,
      item
        ? node.type.create(
            { ...node.attrs, checked: node.attrs.checked === null ? null : false },
            paragraph,
          )
        : paragraph,
    );
  return tr.setSelection(TextSelection.create(tr.doc, at + (item ? 2 : 1))).scrollIntoView();
}

/** Words never take the place of a selected block; deleting it does. They go below it. */
export function writeBelow({ selection, tr }: EditorState) {
  if (!(selection instanceof NodeSelection) || !selection.node.isBlock) return undefined;
  const { $to, node } = selection;
  const line = node.type.name === 'list_item' ? node.type : tr.doc.type.schema.nodes.paragraph;
  return $to.parent.canReplaceWith($to.index(), $to.index(), line)
    ? lineBelow(tr, selection.from)
    : undefined;
}

/** Where `node` stands, at or just after `from`: an item left its list around it. */
function findFrom(tr: Transaction, from: number, node: Node) {
  let found = from;
  tr.doc.nodesBetween(
    from,
    Math.min(tr.doc.content.size, from + node.nodeSize + 4),
    (child, pos) => {
      if (child !== node || pos < from) return true;
      found = pos;
      return false;
    },
  );
  return found;
}

// Each of these is one undo of its own, however fast it follows another edit.

/** Copies the block at `pos` after itself. */
export function duplicateBlock(view: EditorView, pos: number) {
  const node = view.state.doc.nodeAt(pos);
  if (!node) return;
  const { head } = view.state.selection;
  const tr = view.state.tr.insert(pos + node.nodeSize, node);
  // The cursor goes to the copy, to the same place in it.
  if (head > pos && head < pos + node.nodeSize)
    tr.setSelection(Selection.near(tr.doc.resolve(head + node.nodeSize)));
  view.dispatch(closeHistory(tr).scrollIntoView());
}

/** Whether the block at `pos` can change places with the one `by` it. */
export function movable(view: EditorView, pos: number, by: -1 | 1) {
  const $pos = view.state.doc.resolve(pos);
  const other = $pos.index() + by;
  if (other < 0 || other >= $pos.parent.childCount) return false;
  // A toggle's title stays at its head.
  return $pos.parent.child(other).type.name !== 'toggle_summary';
}

export function moveBlock(view: EditorView, pos: number, by: -1 | 1) {
  if (!movable(view, pos, by)) return;
  const { doc, selection, tr } = view.state;
  const $pos = doc.resolve(pos);
  const node = $pos.nodeAfter!;
  const other = $pos.parent.child($pos.index() + by);
  const to = by < 0 ? pos - other.nodeSize : pos + other.nodeSize;
  tr.delete(pos, pos + node.nodeSize).insert(to, node);
  const within = selection.head > pos && selection.head < pos + node.nodeSize;
  tr.setSelection(Selection.near(tr.doc.resolve(within ? to + selection.head - pos : to + 1)));
  view.dispatch(closeHistory(tr).scrollIntoView());
}

export function deleteBlock(view: EditorView, pos: number) {
  const { doc, tr } = view.state;
  const node = doc.nodeAt(pos);
  if (!node) return;
  let from = pos;
  let to = pos + node.nodeSize;
  // What would be left empty goes too: a list of no items, a quote of nothing.
  for (let $from = doc.resolve(from); $from.depth && $from.parent.childCount === 1;) {
    if (!isList($from.parent) && $from.parent.type.name !== 'blockquote') break;
    from = $from.before();
    to = $from.after();
    $from = doc.resolve(from);
  }
  const $from = doc.resolve(from);
  const parent = $from.parent;
  // Where a block has to stand, an empty line does.
  if (!parent.canReplace($from.index(), $from.index() + 1) || parent.childCount === 1)
    tr.replaceWith(from, to, doc.type.schema.nodes.paragraph.create());
  else tr.delete(from, to);
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)), -1));
  view.dispatch(closeHistory(tr).scrollIntoView());
}

/** `[]` and a space at a line's start make a task, in a list or out of one. */
export const taskTyping = $inputRule(
  () =>
    new InputRule(/^\[ ?\]\s$/, (state, _match, start, end) => {
      if (state.doc.resolve(start).parent.type.name !== 'paragraph') return null;
      const tr = state.tr.delete(start, end);
      const pos = blockPos(tr.selection.$head, true);
      return pos === undefined ? null : turnInto(tr, pos, 'task');
    }),
);
