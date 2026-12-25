import type { Slice } from '@milkdown/kit/prose/model';
import type { EditorState, NodeSelection } from '@milkdown/kit/prose/state';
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
  plugin.spec.view = (editor) => {
    const line = view!(
      // It asks the view where each block stands; one without a place is not chosen.
      Object.create(editor, {
        nodeDOM: {
          value: (pos: number) => (inTable(editor.state, pos) ? null : editor.nodeDOM(pos)),
        },
      }) as EditorView,
    );
    /** The block dragged by its handle, or an image or the like dragged itself. */
    const dragged = () => {
      const dragging = editor.dragging as { slice: Slice; node?: NodeSelection } | null;
      return editor.editable && dragging?.node?.node.isBlock ? dragging : undefined;
    };
    const takes = (event: DragEvent) => {
      if (dragged()) event.preventDefault();
    };
    const heard = {
      // A table, a formula, a page or code under the pointer keeps a drop from the note, and
      // code would write the block's Markdown into itself: a block lands where the line is.
      dragenter: takes,
      dragover: takes,
      drop: (event: DragEvent) => {
        const dragging = dragged();
        if (!dragging) return;
        event.preventDefault();
        event.stopPropagation();
        // The key that copies, as ProseMirror reads it.
        const copies = navigator.platform.startsWith('Mac') ? event.altKey : event.ctrlKey;
        plugin.props.handleDrop!.call(plugin, editor, event, dragging.slice, !copies);
        editor.dragging = null;
        ctx.set(dropIndicatorState.key, null);
      },
      // From one block to the next the pointer is still over the note: the line stays.
      dragleave: (event: DragEvent) => {
        if (dragged() && editor.dom.contains(event.relatedTarget as globalThis.Node | null))
          event.stopImmediatePropagation();
      },
    };
    const names = Object.keys(heard) as Array<keyof typeof heard>;
    for (const name of names) editor.dom.addEventListener(name, heard[name], true);
    return {
      ...line,
      destroy: () => {
        for (const name of names) editor.dom.removeEventListener(name, heard[name], true);
        line.destroy?.();
      },
    };
  };
  return plugin;
});

/** Puts it in place of the one the editor's cursor feature brings. */
export function dropLineIn(editor: Editor) {
  void editor.remove(dropIndicatorPlugin);
  editor.use(dropLine);
}
