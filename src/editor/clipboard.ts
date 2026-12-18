import { editorViewOptionsCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { Fragment, Slice } from '@milkdown/kit/prose/model';

/*
 * What irori changes in Milkdown's clipboard: a view prop, which ProseMirror asks
 * before any plugin, so it does not depend on the order plugins load in.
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

/** Installs it on the editor's view. */
export function clipboardOptions(ctx: Ctx) {
  ctx.update(editorViewOptionsCtx, (previous) => ({
    ...previous,
    transformCopied: (slice) => copiedSlice(slice),
  }));
}
