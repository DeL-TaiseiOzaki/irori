import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { Mappable } from '@milkdown/kit/prose/transform';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';

/*
 * The place in a note that a box over it writes to when it closes. Another program may
 * change the note while the box is open: the place moves with the words it stands at.
 */

export interface HeldRange {
  from: number;
  to: number;
}
type Held = HeldRange & { id: symbol };

/** Where a range is after a change; undefined when what stood there is gone. */
export function follow({ from, to }: HeldRange, change: Mappable): HeldRange | undefined {
  const start = change.mapResult(from, 1);
  // At a place between letters it goes on there, unless both sides are gone.
  if (from === to) return start.deletedAcross ? undefined : { from: start.pos, to: start.pos };
  const end = change.map(to, -1);
  return start.pos < end ? { from: start.pos, to: end } : undefined;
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
            held = held.flatMap(({ id, ...range }) => {
              const now = follow(range, tr.mapping);
              return now ? [{ id, ...now }] : [];
            });
          return change?.hold ? [...held, change.hold] : held;
        },
      },
    }),
);

/** Follows `from`–`to` until released; `now` is where that is, or nothing when it is gone. */
export function holdRange(view: EditorView, from: number, to: number) {
  const id = Symbol();
  view.dispatch(view.state.tr.setMeta(key, { hold: { id, from, to } }));
  return {
    now: (): HeldRange | undefined =>
      view.isDestroyed ? undefined : key.getState(view.state)?.find((range) => range.id === id),
    release: () => {
      if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, { release: id }));
    },
  };
}
