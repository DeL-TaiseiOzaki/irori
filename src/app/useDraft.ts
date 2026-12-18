import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { DraftController, sameDraft, type DraftKey, type DraftState } from '../domain/drafts';
import { t } from '../domain/i18n';
import { hostEvents } from './host-events';

const empty: DraftState = { text: '', record: null, ready: false, pending: false, error: '' };
const noopSubscribe = () => () => {};
const unwatched = () => empty;
const activeDrafts = new Set<DraftController>();
const mountedDrafts = new Map<DraftController, number>();
const controllers = new Map<string, DraftController>();

function forget(controller: DraftController) {
  activeDrafts.delete(controller);
  for (const [key, cached] of controllers) if (cached === controller) controllers.delete(key);
}

// A draft saved by another window, or by another controller here, is read again by each
// controller of it that has nothing unsaved (#877).
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  hostEvents.onEvent((event) => {
    if (event.type !== 'draft') return;
    for (const controller of new Set(controllers.values()))
      if (sameDraft(controller.key, event.key)) void controller.changed(event.revision);
  });
}
const cacheKeyOf = (key: DraftKey, identity: string) => `${identity}\0${JSON.stringify(key)}`;
function controllerOf(key: DraftKey, identity: string) {
  listen();
  const cacheKey = cacheKeyOf(key, identity);
  let current = controllers.get(cacheKey);
  if (!current) {
    current = new DraftController(key, window.irori);
    controllers.set(cacheKey, current);
  }
  return current;
}

/**
 * Exchanges the texts of two drafts, as a column takes the place of the first when it
 * closes (#892): each column's words go where it now is. A draft not read, or one that
 * cannot be, leaves both as they are.
 */
export async function swapDrafts(a: DraftKey, b: DraftKey, identity = '') {
  const pair = [controllerOf(a, identity), controllerOf(b, identity)];
  for (const controller of pair) activeDrafts.add(controller);
  await Promise.all(pair.map((controller) => controller.load()));
  const [first, second] = pair.map((controller) => controller.snapshot());
  if (first.ready && second.ready && first.text !== second.text) {
    pair[0].setText(second.text);
    pair[1].setText(first.text);
  }
  await Promise.all(
    pair.map(async (controller) => {
      const saved = await controller.flush();
      // One no column shows goes once saved, or when nothing of it could be read.
      if (!mountedDrafts.has(controller) && (saved || !controller.snapshot().ready))
        forget(controller);
    }),
  );
}

export async function flushDrafts(): Promise<void> {
  const results = await Promise.all(
    [...activeDrafts].map(async (controller) => {
      const saved = await controller.flush();
      if (saved && !mountedDrafts.has(controller)) forget(controller);
      return saved;
    }),
  );
  if (results.some((saved) => !saved))
    throw Error(t('下書きを保存できません。', 'Could not save the draft.'));
}

/**
 * Include canonical checkout identity in addition to the key when a renderer target can change.
 * A caller that only writes and flushes the draft passes `watch: false`: it keeps the draft
 * registered for `flushDrafts` without rendering again on each change of its text.
 */
export function useDraft(key: DraftKey | null, identity = '', { watch = true } = {}) {
  const cacheKey = key ? cacheKeyOf(key, identity) : '';
  const controller = useMemo(() => (key ? controllerOf(key, identity) : null), [cacheKey]);
  const state = useSyncExternalStore(
    (watch && controller?.subscribe) || noopSubscribe,
    (watch && controller?.snapshot) || unwatched,
  );
  useEffect(() => {
    if (!controller) return;
    controllers.set(cacheKey, controller);
    activeDrafts.add(controller);
    mountedDrafts.set(controller, (mountedDrafts.get(controller) ?? 0) + 1);
    void controller.load();
    return () => {
      const remaining = (mountedDrafts.get(controller) ?? 1) - 1;
      if (remaining) mountedDrafts.set(controller, remaining);
      else mountedDrafts.delete(controller);
      void controller.flush().then((saved) => {
        if (saved && !mountedDrafts.has(controller)) forget(controller);
      });
    };
  }, [controller, cacheKey]);
  return {
    ...state,
    setText: controller?.setText ?? (() => {}),
    flush: controller?.flush ?? (async () => true),
    clear: controller?.clear ?? (async () => true),
    retry: controller?.retry ?? (async () => true),
    snapshot: controller?.snapshot ?? (() => empty),
  };
}
