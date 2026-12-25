import {
  NodeSelection,
  Plugin,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';

/** Whether it only selects all that a table's cell holds. */
export function selectsCell(tr: Transaction, { selection: before }: EditorState) {
  const { selection } = tr;
  return (
    !tr.docChanged &&
    selection instanceof NodeSelection &&
    !selection.eq(before) &&
    /^(header_)?cell$/.test(String(selection.$from.parent.type.spec.tableRole))
  );
}

/**
 * A press in a cell puts the cursor where it was pressed. The table's own view would select
 * all the cell holds first, and the next word would take its place (ADR 103).
 */
export const tablePress = $prose(
  () => new Plugin({ filterTransaction: (tr, state) => !selectsCell(tr, state) }),
);
