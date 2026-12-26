import {
  NodeSelection,
  Plugin,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { closeHistory } from '@milkdown/kit/prose/history';
import { goToNextCell, isInTable, selectedRect } from '@milkdown/kit/prose/tables';
import { addRowWithAlignment } from '@milkdown/kit/preset/gfm';
import { $prose } from '@milkdown/kit/utils';
import { flushSelection } from './flush-selection';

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

/** Tab in a table's last cell goes on in a new row, as in any table editor. */
export const tableTab = $prose(
  (ctx) =>
    new Plugin({
      props: {
        handleDOMEvents: {
          keydown: (view, event) => {
            if (event.key !== 'Tab' || event.isComposing || !view.editable) return false;
            if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
            flushSelection(view);
            const { state } = view;
            if (!isInTable(state) || goToNextCell(1)(state)) return false;
            const rect = selectedRect(state);
            const row = rect.tableStart + rect.table.content.size;
            const tr = addRowWithAlignment(ctx, state.tr, rect, rect.map.height);
            const cursor = TextSelection.near(tr.doc.resolve(row + 2));
            view.dispatch(closeHistory(tr.setSelection(cursor)).scrollIntoView());
            event.preventDefault();
            return true;
          },
        },
      },
    }),
);
