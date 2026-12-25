import type { Node, Slice } from '@milkdown/kit/prose/model';
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { dropIndicatorPlugin, dropIndicatorState } from '@milkdown/kit/plugin/cursor';
import type { Editor } from '@milkdown/kit/core';
import { $prose } from '@milkdown/kit/utils';
import { calloutAt } from './callout-node';

/*
 * Where a dragged block lands, shown by a line: between two blocks, or in a toggle, a
 * callout, a quote or an item that holds more, when the pointer is over what that holds.
 * Never in a table, which it would cut in two. It is read from the page as the pointer
 * moves, so what folds, scrolls or is drawn meanwhile counts.
 */

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface Place {
  pos: number;
  left: number;
  right: number;
  y: number;
}

/** The grip a block is dragged by stands this wide beside it: straight up or down keeps its depth. */
const gripWidth = 24;
const isList = ({ type }: Node) => /^(bullet|ordered)_list$/.test(type.name);

/**
 * The place for a block at a point of the page: by height the blocks on either side, and by
 * the pointer's side whether it is in what a block holds. `boxOf` is where the block at a
 * position is drawn, if it is.
 */
export function placeAt(
  doc: Node,
  boxOf: (pos: number) => Box | undefined,
  { x, y }: { x: number; y: number },
): Place | undefined {
  const holds = (node: Node, pos: number) => {
    // A list is seen as its items.
    if (isList(node)) return true;
    if (node.isTextblock || node.isAtom || node.type.spec.tableRole || !node.childCount)
      return false;
    if (node.type.name === 'list_item' && node.childCount === 1) return false;
    const first = boxOf(pos + 1);
    const last = boxOf(pos + node.nodeSize - 1 - node.lastChild!.nodeSize);
    return (
      !!first &&
      !!last &&
      y >= first.top &&
      y <= last.bottom &&
      x + gripWidth >= first.left &&
      x <= first.right
    );
  };
  const edge = (pos: number, { left, right }: Box, y: number): Place => ({ pos, left, right, y });
  let node = doc;
  let start = 0;
  // Before a block whose first line has to stay first: an item's, a toggle's, a callout's.
  let head: Place | undefined;
  for (;;) {
    const at: number[] = [];
    node.forEach((_child, offset) => at.push(start + offset));
    // The first block that ends below the pointer.
    let index = 0;
    for (let end = at.length; index < end;) {
      const middle = (index + end) >> 1;
      if ((boxOf(at[middle])?.bottom ?? -Infinity) > y) end = middle;
      else index = middle + 1;
    }
    const next = index < at.length ? boxOf(at[index]) : undefined;
    const last = index ? boxOf(at[index - 1]) : undefined;
    if (next && y >= next.top) {
      const child = node.child(index);
      const pos = at[index];
      if (holds(child, pos)) {
        const headed = ['list_item', 'toggle'].includes(child.type.name) || !!calloutAt(child, pos);
        head = headed ? edge(pos, next, next.top) : undefined;
        node = child;
        start = pos + 1;
        continue;
      }
      if (y >= (next.top + next.bottom) / 2) return edge(pos + child.nodeSize, next, next.bottom);
    } else if (last && (!next || y - last.bottom < next.top - y))
      return edge(at[index - 1] + node.child(index - 1).nodeSize, last, last.bottom);
    return !index && head ? head : next && edge(at[index], next, next.top);
  }
}

/** The place for an item dropped beside a list: in it, as its first or last. */
export function besideList(doc: Node, pos: number) {
  const { nodeBefore, nodeAfter } = doc.resolve(pos);
  return nodeBefore && isList(nodeBefore)
    ? pos - 1
    : nodeAfter && isList(nodeAfter)
      ? pos + 1
      : pos;
}

type Dragging = { slice: Slice; move?: boolean; node?: NodeSelection } | null;

function placeOf(view: EditorView, event: DragEvent) {
  const boxOf = (pos: number) => {
    const dom = view.nodeDOM(pos);
    return dom instanceof HTMLElement && dom.getClientRects().length
      ? dom.getBoundingClientRect()
      : undefined;
  };
  const { doc } = view.state;
  const place = placeAt(doc, boxOf, { x: event.clientX, y: event.clientY });
  const dragging = view.dragging as Dragging;
  const selected = dragging?.node;
  if (place && selected?.node.type.name === 'list_item') place.pos = besideList(doc, place.pos);
  // Where it stands already there is nothing to show.
  const stays =
    place && dragging?.move && selected && selected.from <= place.pos && place.pos <= selected.to;
  return stays ? undefined : place;
}

/** Puts what is dropped at its place, and selects it. */
function drop(view: EditorView, event: DragEvent, slice: Slice, move: boolean) {
  const place = placeOf(view, event);
  if (!place) return false;
  event.preventDefault();
  const { tr } = view.state;
  if (move) {
    const { node } = (view.dragging as Dragging) ?? {};
    if (node) node.replace(tr);
    else tr.deleteSelection();
  }
  const pos = tr.mapping.map(place.pos);
  const only = !slice.openStart && !slice.openEnd && slice.content.childCount === 1;
  const block = only ? slice.content.firstChild! : undefined;
  const before = tr.doc;
  if (block) tr.replaceRangeWith(pos, pos, block);
  else tr.replaceRange(pos, pos, slice);
  if (tr.doc.eq(before)) return true;
  const $pos = tr.doc.resolve(pos);
  if (block && NodeSelection.isSelectable(block) && $pos.nodeAfter?.sameMarkup(block))
    tr.setSelection(new NodeSelection($pos));
  else {
    let end = tr.mapping.map(place.pos);
    tr.mapping.maps.at(-1)!.forEach((_from, _to, _start, to) => (end = to));
    const $end = tr.doc.resolve(end);
    tr.setSelection(
      view.someProp('createSelectionBetween', (make) => make(view, $pos, $end)) ??
        TextSelection.between($pos, $end),
    );
  }
  view.focus();
  view.dispatch(tr.setMeta('uiEvent', 'drop'));
  return true;
}

const dropLine = $prose((ctx) => {
  const hide = () => ctx.set(dropIndicatorState.key, null);
  return new Plugin({
    key: new PluginKey('irori-drop-line'),
    props: { handleDrop: drop },
    view: (view) => {
      /** The block dragged by its handle, or an image or the like dragged itself. */
      const dragged = () => {
        const dragging = view.dragging as Dragging;
        return view.editable && dragging?.node?.node.isBlock ? dragging : undefined;
      };
      const heard = {
        // A table, a formula, a page or code under the pointer keeps a drop from the note, and
        // code would write the block's Markdown into itself: a block lands where the line is.
        dragenter: (event: DragEvent) => {
          if (dragged()) event.preventDefault();
        },
        dragover: (event: DragEvent) => {
          if (dragged()) event.preventDefault();
          const place = view.editable ? placeOf(view, event) : undefined;
          if (!place) return hide();
          const { pos, left, right, y } = place;
          const line = { p1: { x: left, y }, p2: { x: right, y } };
          ctx.set(dropIndicatorState.key, { view, pos, line });
        },
        drop: (event: DragEvent) => {
          hide();
          const dragging = dragged();
          if (!dragging) return;
          event.preventDefault();
          event.stopPropagation();
          // The key that copies, as ProseMirror reads it.
          const copies = navigator.platform.startsWith('Mac') ? event.altKey : event.ctrlKey;
          drop(view, event, dragging.slice, !copies);
          view.dragging = null;
          // The editor's own end of a drag, which this drop does not reach: with a picture
          // dragged itself, the one it began on is gone too. Pages would take no press.
          view.dom.dataset.dragging = 'false';
        },
        // From one block to the next the pointer is still over the note: the line stays.
        dragleave: (event: DragEvent) => {
          if (!view.dom.contains(event.relatedTarget as globalThis.Node | null)) hide();
        },
        dragend: hide,
      };
      const names = Object.keys(heard) as Array<keyof typeof heard>;
      for (const name of names) view.dom.addEventListener(name, heard[name], true);
      return {
        destroy: () => {
          for (const name of names) view.dom.removeEventListener(name, heard[name], true);
        },
      };
    },
  });
});

/** Puts it in place of the one the editor's cursor feature brings. */
export function dropLineIn(editor: Editor) {
  void editor.remove(dropIndicatorPlugin);
  editor.use(dropLine);
}
