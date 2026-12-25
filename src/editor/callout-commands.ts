import { Fragment, type Node, type Schema } from '@milkdown/kit/prose/model';
import { Selection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { markerOfKind, type CalloutKind } from '../domain/callouts';
import { t } from '../domain/i18n';
import { calloutAt } from './callout-node';

export const calloutName = (kind: CalloutKind) =>
  ({
    note: t('補足', 'Note'),
    tip: t('ヒント', 'Tip'),
    important: t('重要', 'Important'),
    warning: t('注意', 'Warning'),
    caution: t('警告', 'Caution'),
  })[kind];

/** A new callout around a paragraph's content, as GitHub writes one: its marker on a line alone. */
export function newCallout(schema: Schema, content: Fragment, kind: CalloutKind = 'note') {
  const { blockquote, paragraph, hardbreak, irori_inline: piece } = schema.nodes;
  return blockquote.create(
    null,
    paragraph.create(
      null,
      Fragment.from([
        piece.create({ value: `[!${kind.toUpperCase()}]` }),
        hardbreak.create({ isInline: true }),
      ]).append(content),
    ),
  );
}

/** Changes only the marker. */
export function setCalloutKind(view: EditorView, pos: number, kind: CalloutKind) {
  const node = view.state.doc.nodeAt(pos);
  const callout = node && calloutAt(node, pos);
  if (!callout || callout.kind === kind) return;
  const value = markerOfKind(callout.marker, kind);
  view.dispatch(view.state.tr.setNodeMarkup(pos + 2, undefined, { value }));
}

/** A callout's blocks without its marker; a title of its own stays as their first line. */
export function withoutMarker(node: Node, pos: number): Node[] {
  const { titled, broken, titleEnd } = calloutAt(node, pos)!;
  const paragraph = node.firstChild!;
  let from = 1;
  if (!titled && broken) from = titleEnd - (pos + 2) + 1;
  else {
    const title = paragraph.maybeChild(1);
    if (title?.isText) from += title.text!.length - title.text!.trimStart().length;
  }
  const rest = paragraph.copy(paragraph.content.cut(from));
  const others = node.content.content.slice(1);
  return rest.content.size || !others.length ? [rest, ...others] : others;
}

/** Turns the callout at `pos` into a plain quote (`quote`) or into the blocks it holds. */
export function unwrapCallout(view: EditorView, pos: number, quote: boolean) {
  const node = view.state.doc.nodeAt(pos);
  if (!node || !calloutAt(node, pos)) return;
  const blocks = withoutMarker(node, pos);
  const tr = view.state.tr.replaceWith(
    pos,
    pos + node.nodeSize,
    quote ? node.copy(Fragment.from(blocks)) : blocks,
  );
  tr.setSelection(Selection.near(tr.doc.resolve(quote ? pos + 1 : pos)));
  view.dispatch(tr.scrollIntoView());
}
