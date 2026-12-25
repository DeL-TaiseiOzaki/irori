import type { Schema } from '@milkdown/kit/prose/model';
import { TextSelection, type Command } from '@milkdown/kit/prose/state';
import { cellAround } from '@milkdown/kit/prose/tables';
import { $shortcut } from '@milkdown/kit/utils';

/** A line break as a table's cell writes one. */
export const cellBreak = ({ nodes }: Schema) => nodes.irori_inline.create({ value: '<br />' });

/**
 * Shift+Enter puts a line break at the cursor. Milkdown's own takes any place in a paragraph
 * that ends with a break for its end, where a second one starts a paragraph in place of the
 * first, and so takes out what stands before the cursor. It keeps that end alone.
 */
export const breakLine: Command = ({ selection, schema, tr }, dispatch) => {
  if (!(selection instanceof TextSelection)) return false;
  const { $from, empty } = selection;
  const inCell = !!cellAround($from);
  if (!inCell && empty && $from.parentOffset === $from.parent.content.size) return false;
  const node = inCell ? cellBreak(schema) : schema.nodes.hardbreak.create();
  // Milkdown lets a break it is told of into a line, and not into code.
  tr.setMeta('hardbreak', !inCell).replaceSelectionWith(node, false);
  dispatch?.(tr.scrollIntoView());
  return true;
};

export const lineBreak = $shortcut(() => ({
  'Shift-Enter': { key: 'Shift-Enter', priority: 100, onRun: () => breakLine },
}));
