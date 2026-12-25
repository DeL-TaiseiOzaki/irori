import { editorViewOptionsCtx, parserCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { linkSchema } from '@milkdown/kit/preset/commonmark';
import { Fragment, Slice, type MarkType, type Node } from '@milkdown/kit/prose/model';
import type { EditorState, Transaction } from '@milkdown/kit/prose/state';
import { cellAround } from '@milkdown/kit/prose/tables';
import { cellBreak } from './line-break';

/*
 * What irori changes in Milkdown's clipboard. All are view props, which ProseMirror
 * asks before any plugin, so none depends on the order plugins load in.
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

/** Whether pasted HTML is a table and nothing beside it. */
export const isTable = (html: string) =>
  /<table\b/i.test(html) &&
  !html
    .replace(/<(style|title|script)\b[^]*?<\/\1>|<!--[^]*?-->|<table\b[^]*?<\/table>/gi, '')
    .replace(/<[^>]*>|&nbsp;/gi, '')
    .trim();

/** The lines of pasted content that have words, as the one paragraph of a table's cell holds them. */
export function cellLines(content: Fragment): Fragment[] {
  const lines: Node[][] = [];
  const line = (...nodes: Node[]) => {
    lines.push([]);
    for (const node of nodes)
      if (node.type.name === 'hardbreak') lines.push([]);
      else if (!node.isText) lines.at(-1)!.push(node);
      else
        node.text!.split('\n').forEach((text, index) => {
          if (index) lines.push([]);
          if (text) lines.at(-1)!.push(node.type.schema.text(text, node.marks));
        });
  };
  if (content.firstChild?.isInline) line(...content.content);
  else
    content.descendants((node) => {
      const { attrs, type } = node;
      const { image } = type.schema.nodes;
      if (node.isTextblock) line(...node.children);
      else if (type.name === 'image-block')
        line(image.create({ src: attrs.src, alt: attrs.alt, title: attrs.caption }));
      else if (type.name === 'page_block')
        line(image.create({ src: attrs.src, alt: attrs.alt, title: attrs.title }));
      // What is kept as written goes in as the text it is.
      else if (node.isLeaf && attrs.value) line(type.schema.text(String(attrs.value)));
      return !node.isTextblock;
    });
  return lines
    .filter((nodes) => nodes.some((node) => !node.isText || node.text!.trim()))
    .map((nodes) => Fragment.from(nodes));
}

/** The same of plain text: a line is read as Markdown, or stays as it is when it is more than words. */
export const textLines = (text: string, parse: (text: string) => Node) =>
  text
    .split(/\r\n?|\n/)
    .filter((line) => line.trim())
    .flatMap((line) => {
      const { content, type } = parse(line);
      return content.childCount === 1 &&
        /^(paragraph|image-block|page_block)$/.test(content.child(0).type.name)
        ? cellLines(content)
        : Fragment.from(type.schema.text(line));
    });

/** Lines parted by a line break, as a cell writes one. */
export function brokenLines(lines: Fragment[]): Fragment {
  const [first, ...rest] = lines;
  return rest.reduce((all, line) => {
    const { schema } = all.firstChild!.type;
    return all.addToEnd(cellBreak(schema)).append(line);
  }, first);
}

/** Installs them on the editor's view. */
export function clipboardOptions(ctx: Ctx) {
  ctx.update(editorViewOptionsCtx, (previous) => ({
    ...previous,
    transformCopied: (slice) => copiedSlice(slice),
    handlePaste: (view, event, slice) => {
      const data = event.clipboardData;
      if (!data || data.files.length) return false;
      const [text, html] = [data.getData('text/plain'), data.getData('text/html')];
      const { state } = view;
      const tr = linkPasted(state, text, linkSchema.type(ctx));
      if (tr) {
        view.dispatch(tr.scrollIntoView());
        return true;
      }
      // Text of several lines goes into the cell it is pasted into, and the table stays whole.
      if (!cellAround(state.selection.$from) || isTable(html)) return false;
      const lines = html ? cellLines(slice.content) : textLines(text, ctx.get(parserCtx));
      if (lines.length < 2) return false;
      const pasted = new Slice(brokenLines(lines), 0, 0);
      view.dispatch(state.tr.replaceSelection(pasted).setMeta('paste', true).scrollIntoView());
      return true;
    },
  }));
}
