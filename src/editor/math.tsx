import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
} from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import type { Node } from '@milkdown/kit/prose/model';
import { $prose, $view } from '@milkdown/kit/utils';
import { formulaOf, inlineFormula } from '../domain/formula';
import { t } from '../domain/i18n';
import { ReplyMath } from '../app/reply/ReplyMath';
import { goOn } from './block-commands';
import { PlaceGone } from './block-popup';
import { flushSelection } from './flush-selection';
import { holdRange } from './held-range';
import { mathBlock } from './math-node';

/*
 * A formula shows drawn, by the KaTeX replies use. Pressing one, or Enter on it,
 * opens its TeX below with the drawing following; Enter or Esc closes. A `$$`
 * block is edited where it stands, a formula in a line in a small box under it.
 */

/** Drawn as a reply draws it: KaTeX loads with the first one, and TeX it cannot read shows. */
const Formula = ({ tex, display }: { tex: string; display: boolean }) => (
  <ReplyMath tex={tex} display={display} source={display ? `$$${tex}$$` : `$${tex}$`} />
);

/** The element a `$…$` piece shows, when it is mathematics. */
export function formulaPiece(value: string) {
  const tex = formulaOf(value);
  if (tex === undefined) return undefined;
  const dom = document.createElement('span');
  dom.className = 'math-inline math-drawn';
  dom.dataset.iroriInline = value;
  dom.title = value;
  const root = createRoot(dom);
  root.render(<Formula tex={tex} display={false} />);
  return {
    dom,
    ignoreMutation: () => true,
    // React may be rendering; unmount after it.
    destroy: () => queueMicrotask(() => root.unmount()),
  };
}

const blockView = $view(mathBlock, () => (node, view, getPos) => {
  const dom = document.createElement('div');
  dom.className = 'math-block';
  const preview = dom.appendChild(document.createElement('div'));
  preview.className = 'math-preview';
  preview.contentEditable = 'false';
  const contentDOM = dom
    .appendChild(document.createElement('pre'))
    .appendChild(document.createElement('code'));
  contentDOM.parentElement!.className = 'math-source';
  contentDOM.setAttribute('aria-label', 'TeX');
  const root = createRoot(preview);
  let shown: string | undefined;
  const draw = (tex: string) => {
    if (tex === shown) return;
    shown = tex;
    root.render(
      tex.trim() ? (
        <Formula tex={tex} display />
      ) : (
        <span className="math-empty">{t('数式', 'Formula')}</span>
      ),
    );
  };
  draw(node.textContent);
  // The drawing above the TeX comes after each letter: the field it pushes down stays in sight.
  const drawn = new ResizeObserver(() => {
    if (dom.classList.contains('editing') && view.hasFocus())
      contentDOM.parentElement!.scrollIntoView({ block: 'nearest' });
  });
  drawn.observe(preview);
  preview.addEventListener('mousedown', (event) => {
    event.preventDefault();
    if (view.editable) editBlock(view, getPos()!);
  });
  return {
    dom,
    contentDOM,
    update: (next: Node) => {
      if (next.type !== node.type) return false;
      draw(next.textContent);
      return true;
    },
    stopEvent: (event) => preview.contains(event.target as globalThis.Node),
    ignoreMutation: (mutation) => preview.contains(mutation.target),
    destroy: () => {
      drawn.disconnect();
      queueMicrotask(() => root.unmount());
    },
  };
});

/** Puts the cursor at the end of the TeX of the block at `pos`. */
function editBlock(view: EditorView, pos: number) {
  const end = pos + view.state.doc.nodeAt(pos)!.nodeSize - 1;
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, end)).scrollIntoView(),
  );
  view.focus();
}

/** Whether the node at `pos` is a formula in a line. */
const inlineAt = (state: EditorState, pos: number) => {
  const node = state.doc.nodeAt(pos);
  return node?.type.name === 'irori_inline' && formulaOf(String(node.attrs.value)) !== undefined;
};

function Box({
  tex,
  gone,
  close,
}: {
  tex: string;
  /** The formula is no longer in the note. */
  gone: boolean;
  close: (tex: string, key?: string) => void;
}) {
  const [value, setValue] = useState(tex);
  return (
    <>
      <textarea
        autoFocus
        rows={Math.min(6, value.split('\n').length + 1)}
        aria-label="TeX"
        spellCheck={false}
        value={value}
        onFocus={(event) => event.target.setSelectionRange(value.length, value.length)}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => close(value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey)) return;
          event.preventDefault();
          event.stopPropagation();
          close(value, event.key);
        }}
      />
      {gone && <PlaceGone />}
      {value.trim() && (
        <div className="math-box-preview">
          <Formula tex={value} display />
        </div>
      )}
    </>
  );
}

/** Opens the TeX of the formula at `pos` in a box under it. */
function openBox(view: EditorView, pos: number) {
  if (!view.editable || !inlineAt(view.state, pos)) return;
  const value = String(view.state.doc.nodeAt(pos)!.attrs.value);
  const host = document.createElement('div');
  host.className = 'math-box';
  host.popover = 'manual';
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-label', t('数式', 'Formula'));
  view.dom.parentElement!.append(host);
  host.showPopover();
  const held = holdRange(view, pos, pos + 1, () => draw());
  const formulaAt = () => {
    const now = held.now();
    return now && inlineAt(view.state, now.from) ? now.from : undefined;
  };
  const place = () => {
    const now = formulaAt();
    const at =
      now !== undefined && (view.nodeDOM(now) as HTMLElement | null)?.getBoundingClientRect();
    if (!at) return;
    const below = at.bottom + 4;
    const fits = below + host.offsetHeight <= window.innerHeight - 8;
    host.style.top = `${fits ? below : Math.max(8, at.top - 4 - host.offsetHeight)}px`;
    host.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - host.offsetWidth - 8))}px`;
  };
  const root = createRoot(host);
  let open = true;
  const close = (tex: string, key?: string) => {
    if (!open) return;
    const pos = formulaAt();
    // Another program took the formula away: what was typed stays here, until Esc.
    if (pos === undefined && tex !== value.slice(1, -1) && key !== 'Escape') return;
    open = false;
    const refocus = !!key;
    window.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
    resized.disconnect();
    queueMicrotask(() => {
      root.unmount();
      host.remove();
    });
    held.release();
    const { state } = view;
    if (pos === undefined) {
      if (refocus) view.focus();
      return;
    }
    const inTable = !!state.doc.resolve(pos).node(-1).type.spec.tableRole;
    const next = inlineFormula(tex, inTable);
    const tr = state.tr;
    if (!next) tr.delete(pos, pos + 1);
    else if (next !== value && tex !== value.slice(1, -1))
      tr.setNodeMarkup(pos, undefined, { value: next });
    // The line goes on after it.
    if (refocus)
      tr.setSelection(TextSelection.create(tr.doc, next ? pos + 1 : pos)).scrollIntoView();
    if (tr.docChanged || refocus) view.dispatch(tr);
    if (refocus) view.focus();
  };
  const draw = () =>
    root.render(<Box tex={value.slice(1, -1)} gone={formulaAt() === undefined} close={close} />);
  draw();
  const resized = new ResizeObserver(place);
  resized.observe(host);
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
}

/** `$$` alone on its line, then Enter, begins a block. */
function startBlock(view: EditorView) {
  const { $head, empty } = view.state.selection;
  const paragraph = $head.parent;
  if (!empty || paragraph.type.name !== 'paragraph' || paragraph.textContent !== '$$') return false;
  if (paragraph.childCount !== 1 || $head.parentOffset !== 2) return false;
  const type = view.state.schema.nodes.math_block;
  if (!$head.node(-1).canReplaceWith($head.index(-1), $head.indexAfter(-1), type)) return false;
  const tr = view.state.tr.replaceWith($head.before(), $head.after(), type.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $head.before() + 1)));
  return true;
}

function mathKey(view: EditorView, event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false;
  if (!['Enter', 'Escape', 'Backspace'].includes(event.key) || !view.editable) return false;
  flushSelection(view);
  const { state } = view;
  const { selection } = state;
  if (selection instanceof NodeSelection) {
    if (event.key !== 'Enter' || event.shiftKey) return false;
    if (selection.node.type.name === 'math_block') editBlock(view, selection.from);
    else if (inlineAt(state, selection.from)) openBox(view, selection.from);
    else return false;
  } else if (selection.$head.parent.type.name === 'math_block') {
    const { $head } = selection;
    const pos = $head.before();
    if (event.key === 'Backspace') {
      if ($head.parent.content.size) return false;
      const tr = state.tr.replaceWith(pos, $head.after(), state.schema.nodes.paragraph.create());
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
    } else if (event.shiftKey) {
      if (event.key !== 'Enter') return false;
      view.dispatch(state.tr.insertText('\n').scrollIntoView());
    } else {
      view.dispatch(goOn(state.tr, pos).scrollIntoView());
    }
    event.stopPropagation();
  } else if (event.key !== 'Enter' || event.shiftKey || !startBlock(view)) return false;
  event.preventDefault();
  return true;
}

/** Marks the block being edited, which shows its TeX. */
function editing(state: EditorState) {
  const { $head } = state.selection;
  if (!(state.selection instanceof TextSelection) || $head.parent.type.name !== 'math_block')
    return null;
  return DecorationSet.create(state.doc, [
    Decoration.node($head.before(), $head.after(), { class: 'editing' }),
  ]);
}

const keys = $prose(
  () =>
    new Plugin({
      key: new PluginKey('irori-math'),
      props: {
        decorations: editing,
        handleClickOn: (view, _pos, _node, nodePos, _event, direct) => {
          if (!direct || !inlineAt(view.state, nodePos) || !view.editable) return false;
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos)));
          openBox(view, nodePos);
          return true;
        },
        handleDOMEvents: {
          keydown: mathKey,
          // KaTeX's copy handler on the document would put the drawing over what the
          // editor copies, which is the note's Markdown.
          copy: (_view, event) => {
            event.stopPropagation();
            return false;
          },
        },
      },
    }),
);

export const math = [mathBlock, blockView, keys].flat();
