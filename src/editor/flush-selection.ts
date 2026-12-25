import type { EditorView } from '@milkdown/kit/prose/view';

/**
 * Takes in where the browser has the cursor before a key is read. ProseMirror does this
 * itself, but only after `handleDOMEvents`, where a key that must come ahead of the
 * keymaps is read: a Home or a click right before it would not be seen yet.
 */
export function flushSelection(view: EditorView) {
  (view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
}
