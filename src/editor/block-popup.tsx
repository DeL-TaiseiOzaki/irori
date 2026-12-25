import { createRoot } from 'react-dom/client';
import { DropdownMenu, type DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import type { EditorView } from '@milkdown/kit/prose/view';
import { t } from '../domain/i18n';

/*
 * A menu of the app's own, opened over a control inside the page. It is drawn beside
 * the editor, not in it: the editor's stylesheet resets every element it holds.
 */

/** Says in a box over the page that what it would write to is gone: the box keeps its words. */
export const PlaceGone = () => (
  <p className="place-gone" role="status">
    {t('元の場所がなくなりました', 'Its place in the note is gone')}
  </p>
);

/**
 * Opens `items` below `anchor`; closing gives the focus back to the text, and `closed`
 * hears it, after the row that was pressed. With `keyboard` the first row takes the focus,
 * otherwise the menu itself.
 */
export function openMenu(
  view: EditorView,
  anchor: DOMRect,
  label: string,
  items: DropdownMenuOption[],
  keyboard = false,
  closed: () => void = () => {},
) {
  const host = document.createElement('div');
  host.className = 'editor-menu';
  (view.dom.closest('.document-editor') ?? document.body).append(host);
  const root = createRoot(host);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    // Once the menu has given its focus back to its trigger.
    setTimeout(() => {
      // Also when the focus went back to the pressed control, the block handle's or a block's.
      const at = document.activeElement;
      const held =
        host.contains(at) || at === document.body || !!view.dom.parentElement?.contains(at);
      root.unmount();
      host.remove();
      closed();
      if (held && view.dom.isConnected) view.focus();
    });
  };
  root.render(
    <DropdownMenu
      isMenuOpen
      onOpenChange={(next) => {
        if (!next) close();
      }}
      menuWidth={200}
      menuMaxHeight={420}
      items={items}
      renderTrigger={(trigger) => (
        // Where the control stands, for the menu to hang from.
        <button
          {...trigger}
          type="button"
          tabIndex={-1}
          aria-label={label}
          style={{
            position: 'fixed',
            left: anchor.left,
            top: anchor.top,
            width: anchor.width,
            height: anchor.height,
            opacity: 0,
            pointerEvents: 'none',
          }}
        />
      )}
    />,
  );
  // Opened here and not by its own trigger, the menu has not taken the focus.
  const take = (tries: number) => {
    const menu = host.querySelector<HTMLElement>('[role="menu"]');
    if (!menu?.checkVisibility()) {
      if (open && tries) requestAnimationFrame(() => take(tries - 1));
      return;
    }
    const row = menu.querySelector<HTMLElement>('[role^="menuitem"]');
    if (keyboard) row?.focus();
    else if (!menu.contains(document.activeElement)) menu.focus();
  };
  requestAnimationFrame(() => take(30));
}
