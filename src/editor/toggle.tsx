import { createRoot } from 'react-dom/client';
import { Plugin, PluginKey, Selection, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView, NodeView } from '@milkdown/kit/prose/view';
import type { Node } from '@milkdown/kit/prose/model';
import { $prose, $view } from '@milkdown/kit/utils';
import { t } from '../domain/i18n';
import { Icon } from '../app/Icon';
import { flushSelection } from './flush-selection';
import { isFolded, toggleFold } from './folding';
import { toggleBlock, toggleSummary } from './toggle-node';

/*
 * A toggle shows its title behind a chevron that folds what it holds. As in Notion,
 * Enter in the title goes on inside it, Backspace at its start takes the toggle
 * away and keeps what it holds, and Enter on an empty last line leaves it.
 */

function ToggleButton({ folded, onClick }: { folded: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="fold-toggle"
      aria-expanded={!folded}
      aria-label={folded ? t('開く', 'Expand') : t('折りたたむ', 'Collapse')}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      <Icon name="chevron" size={16} />
    </button>
  );
}

const view = $view(toggleBlock, () => (node, editor, getPos): NodeView => {
  const dom = document.createElement('div');
  dom.className = 'toggle';
  const tools = dom.appendChild(document.createElement('div'));
  tools.className = 'toggle-tools';
  tools.contentEditable = 'false';
  const contentDOM = dom.appendChild(document.createElement('div'));
  const root = createRoot(tools);
  const draw = () => {
    const pos = getPos();
    if (pos === undefined) return;
    root.render(
      <ToggleButton
        folded={isFolded(editor.state, pos)}
        onClick={() => toggleFold(editor, getPos()!)}
      />,
    );
  };
  draw();
  return {
    dom,
    contentDOM,
    update: (next: Node) => {
      if (next.type !== node.type) return false;
      node = next;
      draw();
      return true;
    },
    stopEvent: (event) => tools.contains(event.target as globalThis.Node),
    ignoreMutation: (mutation) => tools.contains(mutation.target),
    // React may be rendering; unmount after it.
    destroy: () => queueMicrotask(() => root.unmount()),
  };
});

const summaryView = $view(toggleSummary, () => () => {
  const dom = document.createElement('div');
  dom.className = 'toggle-summary';
  dom.dataset.empty = t('トグル', 'Toggle');
  return { dom, contentDOM: dom };
});

/** Puts the cursor in an empty paragraph at `at`, one already there or a new one. */
function emptyLine(editor: EditorView, at: number) {
  const { state } = editor;
  const tr = state.tr;
  const there = state.doc.nodeAt(at);
  if (there?.type.name !== 'paragraph' || there.content.size)
    tr.insert(at, state.schema.nodes.paragraph.create());
  editor.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
}

/** Enter in a title: on inside the toggle, or after one that is folded. */
function enterTitle(editor: EditorView) {
  const { state } = editor;
  const { $from, from, to } = state.selection;
  const pos = $from.before($from.depth - 1);
  const toggle = $from.node($from.depth - 1);
  if (isFolded(state, pos)) return emptyLine(editor, pos + toggle.nodeSize);
  const end = $from.end();
  const rest = state.doc.textBetween(Math.min(to, end), end);
  const content = $from.after();
  if (!rest && from === to) return emptyLine(editor, content);
  const tr = state.tr.delete(from, end);
  const at = tr.mapping.map(content);
  tr.insert(at, state.schema.nodes.paragraph.create(null, rest ? state.schema.text(rest) : null));
  editor.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
}

/** Turns the toggle at `pos` into its title and the blocks it holds. */
function unwrap(editor: EditorView, pos: number) {
  const { state } = editor;
  const toggle = state.doc.nodeAt(pos)!;
  const title = toggle.child(0).content;
  const blocks = toggle.content.content.slice(1);
  if (blocks.length === 1 && blocks[0].type.name === 'paragraph' && !blocks[0].content.size)
    blocks.pop();
  if (title.size || !blocks.length)
    blocks.unshift(state.schema.nodes.paragraph.create(null, title));
  const tr = state.tr.replaceWith(pos, pos + toggle.nodeSize, blocks);
  editor.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(pos))).scrollIntoView());
}

function toggleKey(editor: EditorView, event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.shiftKey || !editor.editable) return false;
  const mod = event.ctrlKey || event.metaKey;
  if (mod ? event.key !== 'Enter' : !['Enter', 'Backspace', 'Delete'].includes(event.key))
    return false;
  flushSelection(editor);
  const { state } = editor;
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return false;
  const { $from } = selection;
  if ($from.depth < 2) return false;
  const holder = $from.node($from.depth - 1);
  if (holder.type.name !== 'toggle') return false;
  const pos = $from.before($from.depth - 1);
  const index = $from.index($from.depth - 1);
  const summaryEnd = pos + 2 + holder.child(0).content.size;
  const toSummary = () =>
    editor.dispatch(
      state.tr.setSelection(TextSelection.create(state.doc, summaryEnd)).scrollIntoView(),
    );
  if (index === 0) {
    if (mod) toggleFold(editor, pos);
    else if (event.key === 'Enter') enterTitle(editor);
    else if (event.key === 'Backspace' && selection.empty && $from.parentOffset === 0)
      unwrap(editor, pos);
    // The block below the title is not its next words.
    else if (event.key === 'Delete' && selection.empty && selection.from === summaryEnd) {
      // Nothing to take.
    } else return false;
  } else {
    if (mod || !selection.empty || $from.parent.type.name !== 'paragraph') return false;
    const empty = !$from.parent.content.size;
    if (event.key === 'Backspace' && index === 1 && $from.parentOffset === 0) {
      if (empty && holder.childCount > 2) {
        const tr = state.tr.delete($from.before(), $from.after());
        editor.dispatch(tr.setSelection(TextSelection.create(tr.doc, summaryEnd)).scrollIntoView());
      } else toSummary();
    } else if (event.key === 'Enter' && empty && index > 1 && index === holder.childCount - 1) {
      const tr = state.tr.delete($from.before(), $from.after());
      const after = tr.mapping.map(pos + holder.nodeSize);
      tr.insert(after, state.schema.nodes.paragraph.create());
      editor.dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
    } else return false;
  }
  event.preventDefault();
  return true;
}

const keys = $prose(
  () =>
    new Plugin({
      key: new PluginKey('irori-toggle-keys'),
      props: { handleDOMEvents: { keydown: toggleKey } },
    }),
);

export const toggle = [toggleBlock, toggleSummary, view, summaryView, keys].flat();
