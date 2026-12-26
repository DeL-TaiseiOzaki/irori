import { createRoot } from 'react-dom/client';
import type { DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import type { Ctx } from '@milkdown/kit/ctx';
import { BlockProvider, block, blockConfig } from '@milkdown/kit/plugin/block';
import { closeHistory } from '@milkdown/kit/prose/history';
import { Plugin, PluginKey, Selection, type EditorState } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { Icon } from '../app/Icon';
import { t } from '../domain/i18n';
import {
  blockPos,
  deleteBlock,
  duplicateBlock,
  kindOf,
  lineBelow,
  movable,
  moveBlock,
  turnInto,
  writeBelow,
  type TurnKind,
} from './block-commands';
import { openMenu } from './block-popup';
import { flushSelection } from './flush-selection';
import { holdBlock } from './held-range';
import { turnKinds } from './slash-menu';

/*
 * The handle beside the block under the pointer: ＋ opens the `/` list below it,
 * and the grip drags it, or pressed, opens what can be done with it. The same is
 * on the keyboard: Ctrl/⌘+/ for the menu, Alt+↑/↓ to move, Ctrl/⌘+D to copy.
 */

const mac = () => navigator.platform.startsWith('Mac');
const keys = (other: string, apple: string) => (
  <span className="block-menu-key">{mac() ? apple : other}</span>
);

/** The menu of the block at `pos`, opened at `anchor`. */
export function openBlockMenu(view: EditorView, pos: number, anchor: DOMRect, keyboard = false) {
  const node = view.state.doc.nodeAt(pos);
  if (!node || !view.editable) return;
  const kind = kindOf(node);
  const held = holdBlock(view, pos);
  const turnTo = (to: TurnKind) => (pos: number) => {
    const { state } = view;
    const tr = state.tr;
    const { nodeSize } = state.doc.nodeAt(pos)!;
    // The cursor follows the block it was in, and else goes into the one turned.
    if (state.selection.head <= pos || state.selection.head >= pos + nodeSize) {
      const first = Selection.findFrom(state.doc.resolve(pos), 1, true);
      if (first) tr.setSelection(first);
    }
    view.dispatch(closeHistory(turnInto(tr, pos, to)).scrollIntoView());
    view.focus();
  };
  const items: DropdownMenuOption[] = [
    ...(kind
      ? [
          {
            id: 'turn',
            label: t('種類を変える', 'Turn into'),
            icon: <Icon name="refresh" size={16} />,
            items: turnKinds()
              .filter(({ key }) => key !== kind)
              .map(({ key, name, icon }) => ({
                id: key,
                label: name,
                icon,
                onClick: () => held.act(turnTo(key)),
              })),
          },
          { type: 'divider' as const },
        ]
      : []),
    {
      id: 'duplicate',
      label: t('複製', 'Duplicate'),
      icon: <Icon name="copy" size={16} />,
      endContent: keys('Ctrl+D', '⌘D'),
      onClick: () => held.act((pos) => duplicateBlock(view, pos)),
    },
    {
      id: 'up',
      label: t('上へ', 'Move up'),
      icon: <Icon name="up" size={16} />,
      endContent: keys('Alt+↑', '⌥↑'),
      isDisabled: !movable(view, pos, -1),
      onClick: () => held.act((pos) => moveBlock(view, pos, -1)),
    },
    {
      id: 'down',
      label: t('下へ', 'Move down'),
      icon: <Icon name="down" size={16} />,
      endContent: keys('Alt+↓', '⌥↓'),
      isDisabled: !movable(view, pos, 1),
      onClick: () => held.act((pos) => moveBlock(view, pos, 1)),
    },
    { type: 'divider' },
    {
      id: 'delete',
      label: t('削除', 'Delete'),
      icon: <Icon name="trash" size={16} />,
      variant: 'destructive',
      onClick: () => held.act((pos) => deleteBlock(view, pos)),
    },
  ];
  const label = t('ブロックのメニュー', 'Block menu');
  openMenu(view, anchor, label, items, keyboard, held.release, held.rect);
}

/**
 * The line under a selected block, made as its first letter, or what is pasted, comes. The
 * selection is not taken in here: in the middle of a letter that would end what an input
 * method holds open.
 */
function below(view: EditorView) {
  const tr = view.editable && writeBelow(view.state);
  if (tr) view.dispatch(tr);
  return !!tr;
}

/** A key an input method takes for a letter: its text comes with no event to stop. */
const composes = (event: KeyboardEvent) =>
  event.keyCode === 229 &&
  /^(Key|Digit|Numpad|Minus|Equal|Bracket|Semicolon|Quote|Backslash|Comma|Period|Slash|Intl)/.test(
    event.code,
  );

function blockKey(view: EditorView, event: KeyboardEvent) {
  if (event.isComposing || !view.editable) return false;
  if (composes(event)) {
    flushSelection(view);
    below(view);
  }
  if (event.shiftKey) return false;
  const mod = mac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
  const move = event.altKey && !event.ctrlKey && !event.metaKey && by;
  const copy = mod && !event.altKey && event.key.toLowerCase() === 'd';
  const menu = mod && !event.altKey && event.key === '/';
  if (!move && !copy && !menu) return false;
  flushSelection(view);
  const pos = blockPos(view.state.selection.$head);
  if (pos === undefined) return false;
  if (move) moveBlock(view, pos, by as -1 | 1);
  else if (copy) duplicateBlock(view, pos);
  else {
    const dom = view.nodeDOM(pos) as HTMLElement;
    const { left, top } = dom.getBoundingClientRect();
    openBlockMenu(view, pos, new DOMRect(left, top, 24, 24), true);
  }
  event.preventDefault();
  return true;
}

export const blockKeys = $prose(
  () =>
    new Plugin({
      key: new PluginKey('irori-block-keys'),
      props: {
        handleDOMEvents: {
          keydown: blockKey,
          paste: (view) => {
            flushSelection(view);
            below(view);
            return false;
          },
        },
        handleTextInput: (view, _from, _to, text) => {
          if (!below(view)) return false;
          view.dispatch(view.state.tr.insertText(text).scrollIntoView());
          return true;
        },
      },
    }),
);

/** The handle's view, for Milkdown's block plugin; `open` shows the `/` list. */
function handle(ctx: Ctx, open: (view: EditorView) => void) {
  return (view: EditorView) => {
    const content = document.createElement('div');
    content.className = 'milkdown-block-handle';
    const provider = new BlockProvider({
      ctx,
      content,
      getOffset: () => 16,
      // Beside the first line of a tall block, else its middle.
      getPlacement: ({ active, blockDom }) => {
        if (active.node.type.name === 'heading') return 'left';
        const style = getComputedStyle(active.el);
        const height =
          active.el.getBoundingClientRect().height -
          parseFloat(style.paddingTop) -
          parseFloat(style.paddingBottom);
        return active.node.childCount > 1 || blockDom.getBoundingClientRect().height < height
          ? 'left-start'
          : 'left';
      },
      // The handle is as wide as the text's left padding (stage.css): it stands there,
      // with no distance and no other side to turn to.
      floatingUIOptions: { middleware: [] },
    });
    const at = () => provider.active?.$pos.pos;
    const root = createRoot(content);
    root.render(
      <>
        <button
          type="button"
          className="operation-item"
          title={t('下にブロックを追加', 'Add a block below')}
          aria-label={t('下にブロックを追加', 'Add a block below')}
          // Not a drag, and not the selection of a block.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            const pos = at();
            if (pos === undefined || !view.editable) return;
            view.focus();
            view.dispatch(lineBelow(view.state.tr, pos));
            provider.hide();
            open(view);
          }}
        >
          <Icon name="plus" size={18} />
        </button>
        <button
          type="button"
          className="operation-item"
          title={t('ドラッグで移動・クリックでメニュー', 'Drag to move, press for the menu')}
          aria-label={t('ブロックのメニュー', 'Block menu')}
          aria-haspopup="menu"
          onClick={(event) => {
            const pos = at();
            if (pos === undefined) return;
            openBlockMenu(view, pos, event.currentTarget.getBoundingClientRect(), !event.detail);
          }}
        >
          <Icon name="grip" size={18} />
        </button>
      </>,
    );
    provider.update();
    return {
      update: (_view: EditorView, before: EditorState) => {
        provider.update();
        // Its block may stand elsewhere now, and would be missed by a press: it comes back
        // with the pointer.
        if (view.state.doc !== before.doc) provider.hide();
      },
      destroy: () => {
        provider.destroy();
        content.remove();
        queueMicrotask(() => root.unmount());
      },
    };
  };
}

/** Sets up the handle; `open` shows the `/` list at the cursor. */
export function configureHandle(ctx: Ctx, open: (view: EditorView) => void) {
  ctx.set(block.key, { view: handle(ctx, open) });
  // A line's end or an inline piece is no block, nor what stands in a table, a quote or
  // a callout, nor a toggle's title: under the pointer the handle stands by the block
  // that holds it, an item's by the item.
  ctx.set(blockConfig.key, {
    filterNodes: (pos, node) => {
      for (let depth = pos.depth; depth; depth--)
        if (['table', 'blockquote'].includes(pos.node(depth).type.name)) return false;
      return (
        !node.isInline &&
        node.type.name !== 'toggle_summary' &&
        !(node.type.name === 'paragraph' && pos.depth && !pos.index())
      );
    },
  });
}
