import type { EditorState } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { createDropIndicatorPlugin } from 'prosemirror-drop-indicator';
import { dropIndicatorPlugin, dropIndicatorState } from '@milkdown/kit/plugin/cursor';
import type { Editor } from '@milkdown/kit/core';
import { $prose } from '@milkdown/kit/utils';

/** Whether `pos` lies between a table's rows or in one of its cells. */
export function inTable(state: EditorState, pos: number) {
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth; depth--)
    if ($pos.node(depth).type.spec.tableRole) return true;
  return false;
}

/**
 * Where a dragged block would land. As the editor's own, but it never chooses a place in a
 * table, which the block would cut in two: a table's cells end nearer to the pointer than
 * the blocks around it.
 */
const dropLine = $prose((ctx) => {
  const plugin = createDropIndicatorPlugin({
    onDrag: () => true,
    onShow: (place) => ctx.set(dropIndicatorState.key, place),
    onHide: () => ctx.set(dropIndicatorState.key, null),
  });
  const { view } = plugin.spec;
  plugin.spec.view = (editor) =>
    view!(
      // It asks the view where each block stands; one without a place is not chosen.
      Object.create(editor, {
        nodeDOM: {
          value: (pos: number) => (inTable(editor.state, pos) ? null : editor.nodeDOM(pos)),
        },
      }) as EditorView,
    );
  return plugin;
});

/** Puts it in place of the one the editor's cursor feature brings. */
export function dropLineIn(editor: Editor) {
  void editor.remove(dropIndicatorPlugin);
  editor.use(dropLine);
}
