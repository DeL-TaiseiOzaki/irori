import type { Node } from '@milkdown/kit/prose/model';
import { calloutKind, calloutMarker, type CalloutKind } from '../domain/callouts';

/*
 * A callout in the page is a quote whose first paragraph opens with its marker,
 * one piece of text: `[marker] title ↵ body`. This reads that shape.
 */

export interface Callout {
  marker: string;
  kind: CalloutKind;
  fold: '' | '-' | '+';
  /** Whether the file gives it a title of its own. */
  titled: boolean;
  /** Where its first line ends: at a line break (`broken`), or where the paragraph does. */
  titleEnd: number;
  broken: boolean;
  /** Where the cursor begins: in the title, or with none in the text. */
  start: number;
  /** The space written between the marker and a title, which the page does not show. */
  space: number;
}

/** The callout the block at `pos` is, if it is one. */
export function calloutAt(node: Node, pos: number): Callout | undefined {
  if (node.type.name !== 'blockquote') return undefined;
  const paragraph = node.firstChild;
  const piece = paragraph?.firstChild;
  if (piece?.type.name !== 'irori_inline') return undefined;
  const marker = String(piece.attrs.value);
  const match = calloutMarker.exec(marker);
  if (!match) return undefined;
  const content = pos + 2;
  let titleEnd = content + paragraph!.content.size;
  let broken = false;
  let titled = false;
  paragraph!.forEach((child, offset, index) => {
    if (!index || broken) return;
    if (child.type.name === 'hardbreak') {
      titleEnd = content + offset;
      broken = true;
    } else titled ||= !child.isText || !!child.text!.trim();
  });
  const title = titled ? paragraph!.maybeChild(1) : null;
  const space = title?.isText ? title.text!.length - title.text!.trimStart().length : 0;
  const start =
    titled || (!broken && node.childCount === 1)
      ? content + 1 + space
      : broken
        ? titleEnd + 1
        : content + paragraph!.content.size + 2;
  return {
    marker,
    kind: calloutKind(match[1]),
    fold: match[2] as Callout['fold'],
    titled,
    titleEnd,
    broken,
    start,
    space,
  };
}
