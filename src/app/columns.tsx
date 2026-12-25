import {
  memo,
  useEffect,
  useEffectEvent,
  useState,
  type ComponentProps,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import { Panel as Pane, Separator as PaneSeparator } from 'react-resizable-panels';
import { t } from '../domain/i18n';
import type { ColumnKey } from '../domain/columns';
import { Icon } from './Icon';
import { useLanguage } from './useLanguage';
import './columns.css';

/** How far a held column moves before it is dragged, in CSS pixels, as a workspace tab. */
const dragFrom = 6;

/** What a column is called where it is moved. */
export function columnName(column: ColumnKey) {
  switch (column) {
    case 'files':
      return t('ツリー', 'Files');
    case 'page':
      return t('ページ', 'Page');
    case 'web':
      return t('Web', 'Web');
    case 'sessions':
      return t('セッション', 'Sessions');
    case 'main':
      return t('エージェント', 'Agent');
    default:
      return t(`エージェント ${column}`, `Agent ${column}`);
  }
}
const columnIcon = (column: ColumnKey) =>
  column === 'files'
    ? 'folder'
    : column === 'page'
      ? 'file'
      : column === 'web'
        ? 'web'
        : column === 'sessions'
          ? 'boardHide'
          : 'agent';

/**
 * A pane at its place in a row of columns. It moves by CSS `order`, so its editor, page or
 * conversation is never taken out of the document: it keeps its scroll, focus and frames.
 *
 * The pane library puts its panes in the order they stand on screen, and looks only when
 * one registers. A pane registers again when a size it is given changes, so its place is
 * written into one: `collapsedSize`, nothing at every place.
 */
export function ColumnPane({
  column,
  name,
  place,
  ...props
}: {
  /** What it is moved as; a pane that only holds columns has none. */
  column?: ColumnKey;
  /** What it is called, where `columnName` says another. */
  name?: string;
  place: number;
} & Omit<ComponentProps<typeof Pane>, 'collapsedSize'>) {
  return (
    <Pane
      {...props}
      data-column={column}
      data-name={name}
      data-place={place * 2}
      collapsedSize={`0.${'0'.repeat(place + 1)}px`}
    />
  );
}

/**
 * An agent column's pane. The pane library reads its layouts by the order of their keys,
 * which JavaScript keeps for any name but a number, as a later column's is.
 */
export const agentPane = (column: ColumnKey) => `agent-${column}`;

/** The handles between a row's columns: each stays in its gap as the columns move. */
export function columnHandles(
  columns: ColumnKey[],
  options: { disabled?: number; label: (left: ColumnKey, right: ColumnKey) => string },
) {
  return columns.slice(1).map((right, index) => {
    const left = columns[index];
    const paper = [left, right].some((key) => key === 'page' || key === 'web');
    return (
      <PaneSeparator
        key={`handle-${index}`}
        className={`island-handle${paper ? ' beside-paper' : ''}`}
        style={{ order: index * 2 + 1 }}
        disabled={options.disabled === index}
        aria-label={options.label(left, right)}
      />
    );
  });
}

export interface ColumnMoves {
  /** The columns a person can see, as they stand. */
  shown: ColumnKey[];
  /** They stand as they do by default. */
  usual: boolean;
  /** Puts a column after another, or first. */
  onMove: (column: ColumnKey, after?: ColumnKey) => void;
  onReset: () => void;
}

/**
 * The grip at a column's top edge (ADR 102): dragged, it moves the column; pressed, it
 * offers the same moves in a menu, for the keyboard. `ColumnDrag` follows the drag.
 */
export const ColumnGrip = memo(function ColumnGrip({
  column,
  name = columnName(column),
  shown,
  usual,
  onMove,
  onReset,
}: { column: ColumnKey; name?: string } & ColumnMoves) {
  useLanguage();
  const at = shown.indexOf(column);
  if (at < 0 || shown.length < 2) return null;
  const label = t(`${name}の列を動かす`, `Move the ${name} column`);
  return (
    <div className="column-grip-place">
      <DropdownMenu
        placement="below"
        alignment="center"
        renderTrigger={(trigger) => (
          <button
            type="button"
            {...trigger}
            // Astryx opens a menu on the press; this one waits for the click, since a
            // press may be the start of a drag. An open menu still closes on the press.
            onPointerDown={(event) => {
              if (event.currentTarget.ariaExpanded === 'true') trigger.onPointerDown?.(event);
            }}
            className="column-grip"
            aria-label={label}
            title={label}
          >
            <i aria-hidden="true" />
          </button>
        )}
      >
        <DropdownMenuItem
          icon={<Icon name="back" size={14} />}
          label={t('左へ移動', 'Move left')}
          isDisabled={at === 0}
          onClick={() => onMove(column, shown[at - 2])}
        />
        <DropdownMenuItem
          icon={<Icon name="arrow" size={14} />}
          label={t('右へ移動', 'Move right')}
          isDisabled={at === shown.length - 1}
          onClick={() => onMove(column, shown[at + 1])}
        />
        <DropdownMenuDivider />
        <DropdownMenuItem
          icon={<Icon name="refresh" size={14} />}
          label={t('列の並びを元に戻す', 'Reset the column order')}
          isDisabled={usual}
          onClick={onReset}
        />
      </DropdownMenu>
    </div>
  );
});

// A column is also held by its own bar, as a window is by its title: anywhere but on what
// the bar offers. The vault's name fills most of the files' bar, so it holds too; without a
// drag its press is the click it was.
const bars =
  '.brain-header, .stage-bar, .web-bar, .agent-header, .session-board-head, .overview-header, .overview-ai-head';
const controls =
  'button, a, input, select, textarea, label, [role="button"], [role="tab"], [role="radio"], [contenteditable]';

interface Drag {
  column: ColumnKey;
  name: string;
  x: number;
  y: number;
  /** Where the column would stand, when that is another place: a line in that gap. */
  mark?: { left: number; top: number; height: number };
}

/**
 * Follows a column dragged along `row` and says where it would stand. It draws itself, so a
 * drag does not draw the window again; Escape puts the column back.
 */
export function ColumnDrag({
  row,
  apart,
  onMove,
}: {
  row: RefObject<HTMLElement | null>;
  /** A column that stands only at either end of the row. */
  apart?: ColumnKey;
  onMove: ColumnMoves['onMove'];
}) {
  const [drag, setDrag] = useState<Drag>();
  const move = useEffectEvent(onMove);
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    let held: { pointer: number; pane: HTMLElement; x: number; y: number } | undefined;
    let places: { column: ColumnKey; box: DOMRect }[] = [];
    let from = -1;
    let dragging = false;
    let swallow = false;
    const panes = () =>
      [...element.querySelectorAll<HTMLElement>('[data-column]')]
        .map((pane) => ({ pane, column: pane.dataset.column!, box: pane.getBoundingClientRect() }))
        .filter(({ box }) => box.width >= 1)
        .sort((a, b) => a.box.left - b.box.left);
    const placeAt = (x: number) => {
      const index = places.filter(({ box }) => box.left + box.width / 2 < x).length;
      if (held?.pane.dataset.column !== apart || index === from) return index;
      return from ? 0 : places.length;
    };
    const end = () => {
      held?.pane.removeAttribute('data-moving');
      delete document.documentElement.dataset.columnDrag;
      held = undefined;
      dragging = false;
      setDrag(undefined);
    };
    const down = (event: PointerEvent) => {
      swallow = false;
      const target = event.target as Element;
      // A press near a handle is the pane library's.
      if (event.button !== 0 || !event.isPrimary || event.defaultPrevented) return;
      if (
        !target.closest('.column-grip, .brain-home-link') &&
        (!target.closest(bars) || target.closest(controls))
      )
        return;
      const pane = target.closest<HTMLElement>('[data-column]');
      if (!pane || panes().length < 2) return;
      held = { pointer: event.pointerId, pane, x: event.clientX, y: event.clientY };
    };
    const follow = (event: PointerEvent) => {
      if (!held || event.pointerId !== held.pointer) return;
      if (!dragging) {
        if (Math.hypot(event.clientX - held.x, event.clientY - held.y) < dragFrom) return;
        dragging = true;
        const all = panes();
        from = all.findIndex(({ pane }) => pane === held!.pane);
        places = all.filter((_, index) => index !== from);
        element.setPointerCapture(event.pointerId);
        held.pane.setAttribute('data-moving', '');
        document.documentElement.dataset.columnDrag = '';
        window.getSelection()?.removeAllRanges();
      }
      const index = placeAt(event.clientX);
      const beside = places[index]?.box ?? places[index - 1]?.box;
      setDrag({
        column: held.pane.dataset.column!,
        name: held.pane.dataset.name ?? columnName(held.pane.dataset.column!),
        x: event.clientX,
        y: event.clientY,
        mark:
          index === from || !beside
            ? undefined
            : {
                // The gap away from where the column stands now.
                left: index > from ? places[index - 1].box.right : beside.left,
                top: beside.top,
                height: beside.height,
              },
      });
    };
    const drop = (event: PointerEvent) => {
      if (!held || event.pointerId !== held.pointer) return;
      const column = held.pane.dataset.column!;
      const index = dragging ? placeAt(event.clientX) : from;
      swallow = dragging;
      end();
      if (index !== from) move(column, places[index - 1]?.column);
    };
    const cancel = (event: PointerEvent) => {
      if (event.pointerId === held?.pointer) end();
    };
    // The pressed control loses its own capture as the row takes the pointer.
    const lose = (event: PointerEvent) => {
      if (event.target === element) cancel(event);
    };
    // The click that ends a drag opens nothing.
    const click = (event: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !dragging) return;
      event.preventDefault();
      event.stopPropagation();
      swallow = true;
      end();
    };
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', follow);
    element.addEventListener('pointerup', drop);
    element.addEventListener('pointercancel', cancel);
    element.addEventListener('lostpointercapture', lose);
    element.addEventListener('click', click, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      end();
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', follow);
      element.removeEventListener('pointerup', drop);
      element.removeEventListener('pointercancel', cancel);
      element.removeEventListener('lostpointercapture', lose);
      element.removeEventListener('click', click, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [row, apart]);
  return (
    drag &&
    createPortal(
      <>
        {drag.mark && <i className="column-mark" style={drag.mark} aria-hidden="true" />}
        <span className="column-drag" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          <Icon name={columnIcon(drag.column)} size={14} />
          {drag.name}
        </span>
      </>,
      document.body,
    )
  );
}
