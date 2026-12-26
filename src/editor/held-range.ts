import type { Node } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { Mappable } from '@milkdown/kit/prose/transform';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';

/*
 * The place in a note that a box or a menu over it is for. Another program may change the
 * note while that is open: the place moves with the words it stands at.
 */

export interface HeldRange {
  from: number;
  to: number;
}
type Held = HeldRange & { id: symbol; gone?: () => void };

/** Where a range is after a change; undefined when what stood there is gone. */
export function follow({ from, to }: HeldRange, change: Mappable): HeldRange | undefined {
  const start = change.mapResult(from, 1);
  // At a place between letters it goes on there, unless both sides are gone.
  if (from === to) return start.deletedAcross ? undefined : { from: start.pos, to: start.pos };
  const end = change.map(to, -1);
  return start.pos < end ? { from: start.pos, to: end } : undefined;
}

/** Where the block that filled a range begins, unless it is one with another now, or parted. */
export function blockIn(doc: Node, range: HeldRange | undefined) {
  const node = range && doc.nodeAt(range.from);
  return node?.isBlock && range!.from + node.nodeSize === range!.to ? range!.from : undefined;
}

const key = new PluginKey<Held[]>('irori-held-range');

export const heldRanges = $prose(
  () =>
    new Plugin<Held[]>({
      key,
      state: {
        init: () => [],
        apply: (tr, held) => {
          const change = tr.getMeta(key) as { hold?: Held; release?: symbol } | undefined;
          if (change?.release) held = held.filter(({ id }) => id !== change.release);
          if (tr.docChanged)
            held = held.flatMap((range) => {
              const now = follow(range, tr.mapping);
              return now ? [{ ...range, ...now }] : [];
            });
          return change?.hold ? [...held, change.hold] : held;
        },
      },
      view: () => ({
        update: (view, before) => {
          const now = key.getState(view.state)!;
          for (const { id, gone } of key.getState(before) ?? [])
            if (gone && !now.some((range) => range.id === id)) gone();
        },
      }),
    }),
);

/**
 * Follows `from`–`to` until released; `now` is where that is, or nothing when it is gone,
 * which `gone` hears at once.
 */
export function holdRange(view: EditorView, from: number, to: number, gone?: () => void) {
  const id = Symbol();
  let released = false;
  const hold: Held = { id, from, to, gone: gone && (() => !released && gone()) };
  view.dispatch(view.state.tr.setMeta(key, { hold }));
  return {
    now: (): HeldRange | undefined =>
      view.isDestroyed ? undefined : key.getState(view.state)?.find((range) => range.id === id),
    release: () => {
      released = true;
      if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, { release: id }));
    },
  };
}

/** Follows the block at `pos`: `act` runs with where it is now, or not at all once it is gone. */
export function holdBlock(view: EditorView, pos: number) {
  const held = holdRange(view, pos, pos + view.state.doc.nodeAt(pos)!.nodeSize);
  return {
    act: (run: (pos: number) => void) => {
      const now = blockIn(view.state.doc, held.now());
      if (now !== undefined) run(now);
    },
    /** Where the block stands on the screen now, for what hangs from it to follow. */
    rect: () => {
      const now = blockIn(view.state.doc, held.now());
      const dom = now === undefined ? null : view.nodeDOM(now);
      return dom instanceof HTMLElement ? dom.getBoundingClientRect() : undefined;
    },
    release: held.release,
  };
}
