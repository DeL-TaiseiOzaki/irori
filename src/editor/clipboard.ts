import { editorViewOptionsCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { Fragment, Slice, type MarkType } from '@milkdown/kit/prose/model';
import type { EditorState, Transaction } from '@milkdown/kit/prose/state';

/*
 * What irori changes in Milkdown's clipboard. Both are view props, which ProseMirror
 * asks before any plugin, so neither depends on the order plugins load in.
 */

/**
 * One edge of a copied fragment without the empty textblocks the selection only
 * touches: a selection that ends at the start of the next block holds that block
 * cut to nothing, which the Markdown serializer writes as `- <br />` or `##`.
 * Returns the fragment and how many nodes stay open on that edge.
 */
function trimEdge(fragment: Fragment, open: number, end: boolean): [Fragment, number] {
  if (open <= 0 || !fragment.childCount) return [fragment, open];
  const index = end ? fragment.childCount - 1 : 0;
  const child = fragment.child(index);
  const without = (): [Fragment, number] => [
    end ? fragment.cut(0, fragment.size - child.nodeSize) : fragment.cut(child.nodeSize),
    0,
  ];
  if (child.isTextblock) return child.content.size ? [fragment, open] : without();
  const [inner, depth] = trimEdge(child.content, open - 1, end);
  if (inner === child.content) return [fragment, open];
  if (!inner.childCount) return without();
  return [fragment.replaceChild(index, child.copy(inner)), depth + 1];
}

/** What a copy or a drag carries: only what is selected. */
export function copiedSlice(slice: Slice): Slice {
  const [tail, openEnd] = trimEdge(slice.content, slice.openEnd, true);
  const [content, openStart] = trimEdge(tail, slice.openStart, false);
  if (content === slice.content) return slice;
  return content.size ? new Slice(content, openStart, openEnd) : Slice.empty;
}

/** A single web or mail address, as copied from a browser or a message. */
const pastedUrl = /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i;

/**
 * Pasting an address over text selected in one paragraph links the text to it, as
 * Obsidian, Notion and GitHub do, instead of replacing the words with the address.
 * Null when the paste is anything else.
 */
export function linkPasted(state: EditorState, text: string, link: MarkType): Transaction | null {
  const href = text.trim();
  const { empty, from, to, $from, $to } = state.selection;
  if (empty || !pastedUrl.test(href) || !$from.sameParent($to)) return null;
  const parent = $from.parent;
  if (!parent.inlineContent || parent.type.spec.code || !parent.type.allowsMarkType(link))
    return null;
  let code = false;
  state.doc.nodesBetween(from, to, (node) => {
    code ||= node.marks.some((mark) => mark.type.spec.code);
  });
  if (code) return null;
  return state.tr.removeMark(from, to, link).addMark(from, to, link.create({ href }));
}

/** Installs both on the editor's view. */
export function clipboardOptions(ctx: Ctx) {
  ctx.update(editorViewOptionsCtx, (previous) => ({
    ...previous,
    transformCopied: (slice) => copiedSlice(slice),
    handlePaste: (view, event) => {
      const data = event.clipboardData;
      if (!data || data.files.length) return false;
      const tr = linkPasted(view.state, data.getData('text/plain'), linkSchema.type(ctx));
      if (!tr) return false;
      view.dispatch(tr.scrollIntoView());
      return true;
    },
  }));
}
