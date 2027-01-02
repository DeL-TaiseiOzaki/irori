import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { AgentEvent } from '../domain/types';
import { isDamaged } from '../domain/conversation';
import {
  boardCards,
  foldSession,
  laneCount,
  liveFromConversation,
  ownerStates,
  queueHeld,
  sameOwnerStates,
  sessionBoard,
  sessionLanes,
  type OwnerState,
  type SessionCard,
  type SessionLane,
  type SessionLive,
  type SessionRow,
  type SessionState,
  stateOf,
} from '../domain/session-board';
import type { HomeSession } from '../domain/home';
import { hostEvents } from './host-events';

const host = window.irori;

/** The set less one id; the same set when it lacks it. */
const without = (id: string) => (all: ReadonlySet<string>) => {
  if (!all.has(id)) return all;
  const next = new Set(all);
  next.delete(id);
  return next;
};

/** An owner whose conversations the board lists: a vault, or the irori agent of the workspace. */
export interface BoardOwner {
  scopeId: string;
  /** The irori agent: its conversations are the workspace's (ADR 017 D4). */
  irori?: boolean;
}

/**
 * What the session board shows (ADR 069): the conversations of every owner in the
 * workspace, read from the host when a run begins or ends, and followed between
 * those reads from the runs' events. Nothing here is kept across restarts.
 */
export function useSessionBoard({
  enabled,
  owners,
  workspaceId,
  open,
  visible,
}: {
  enabled: boolean;
  owners: BoardOwner[];
  workspaceId?: string;
  /** Conversations open as a tab or on show in a column. */
  open: ReadonlySet<string>;
  /** Conversations on show in a column on screen: what they did is seen. */
  visible: readonly string[];
}) {
  const [rows, setRows] = useState<Record<string, SessionRow[]>>({});
  const [live, setLive] = useState<Record<string, SessionLive>>({});
  const [seen, setSeen] = useState<Record<string, number>>({});
  // Conversations closed on the board, until they are opened again or run again.
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const closedNow = useRef(closed);
  closedNow.current = closed;
  const openNow = useRef(open);
  openNow.current = open;
  /** Tells the host, which keeps it across restarts (ADR 106). */
  const keepClosed = useCallback((id: string, value: boolean) => {
    // A vault host older than this, or out of reach, keeps nothing: the board still does.
    void host.setConversationClosed(id, value).catch(() => {});
  }, []);
  // What the host keeps closed is taken in as a conversation is first listed; from
  // then on this window knows. One already on show in a column is brought back.
  const listed = useRef(new Set<string>());
  useEffect(() => {
    const found: string[] = [];
    for (const list of Object.values(rows))
      for (const row of list) {
        if (listed.current.has(row.id)) continue;
        listed.current.add(row.id);
        if (!row.closed) continue;
        if (openNow.current.has(row.id)) keepClosed(row.id, false);
        else found.push(row.id);
      }
    if (found.length) setClosed((all) => new Set([...all, ...found]));
  }, [rows]);
  const ownerKey = owners.map((owner) => `${owner.scopeId}:${owner.irori ? 1 : 0}`).join(',');
  const ownersRef = useRef(owners);
  ownersRef.current = owners;

  // Each owner's rows, read again a moment after one of its runs begins or ends.
  const context = useMemo(() => ({}), [enabled, ownerKey, workspaceId]);
  const contextRef = useRef(context);
  contextRef.current = context;
  const reading = useRef(new Map<string, { timer: ReturnType<typeof setTimeout> }>());
  const read = useCallback(
    (scopeId: string, delay = 0) => {
      const owner = ownersRef.current.find((item) => item.scopeId === scopeId);
      if (!enabled || !owner) return;
      clearTimeout(reading.current.get(scopeId)?.timer);
      const request = {
        timer: setTimeout(() => {
          host
            .agentConversations(scopeId, owner.irori ? workspaceId : undefined)
            .then((list) => {
              // A newer read or workspace must not be overwritten by an older snapshot.
              if (contextRef.current !== context || reading.current.get(scopeId) !== request)
                return;
              setRows((all) => ({
                ...all,
                [scopeId]: list.flatMap((row) => (isDamaged(row) ? [] : [{ ...row, scopeId }])),
              }));
            })
            .catch(() => {
              // The board is a summary: a list it cannot read (a host out of reach) keeps
              // what it showed, and the owner's own column reports the failure.
            });
        }, delay),
      };
      reading.current.set(scopeId, request);
    },
    [enabled, context, workspaceId],
  );
  useEffect(() => {
    if (!enabled) return;
    for (const owner of owners) read(owner.scopeId);
    // Owners that left take their rows with them.
    setRows((all) => {
      const kept = Object.fromEntries(
        Object.entries(all).filter(([scopeId]) =>
          owners.some((owner) => owner.scopeId === scopeId),
        ),
      );
      return Object.keys(kept).length === Object.keys(all).length ? all : kept;
    });
  }, [enabled, ownerKey, read]);
  useEffect(
    () => () => {
      for (const request of reading.current.values()) clearTimeout(request.timer);
      reading.current.clear();
    },
    [context],
  );

  // The runs' events, folded into each conversation's state once per frame: also of those
  // out of sight, on the start page or in another workspace, whose runs go on.
  useEffect(() => {
    let pending: AgentEvent[] = [];
    let frame: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listens = (scopeId?: string) =>
      enabled && ownersRef.current.some((owner) => owner.scopeId === scopeId);
    const flush = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame = timer = undefined;
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      const now = Date.now();
      setLive((all) => {
        const next = { ...all };
        for (const event of batch) {
          const id = event.conversationId!;
          // Out of sight, a run not seen from its beginning is left to the read below.
          if (next[id] || event.role === 'user' || listens(event.scopeId))
            next[id] = foldSession(next[id], event, now);
        }
        return next;
      });
    };
    const stop = hostEvents.onEvent((event) => {
      // A routine's step that succeeded may have settled an earlier failure.
      if (event.type === 'routine') for (const owner of ownersRef.current) read(owner.scopeId, 250);
      if (event.type !== 'agent') return;
      const incoming = event.event;
      if (!incoming.conversationId || !incoming.scopeId) return;
      pending.push(incoming);
      // A new run brings a conversation closed on the board back.
      if (incoming.role === 'user') setClosed(without(incoming.conversationId));
      // A run that begins or ends changes the owner's list: a new title, a queue, a hand-off.
      if (incoming.role === 'user' || incoming.type === 'done') read(incoming.scopeId, 250);
      if (frame === undefined && timer === undefined) {
        if (!document.hidden) frame = requestAnimationFrame(flush);
        timer = setTimeout(flush, 250);
      }
    });
    return () => {
      flush();
      stop();
    };
  }, [enabled, read]);

  // A run this window did not see begin (before a reload, on another window) is read once.
  const fetched = useRef(new Set<string>());
  useEffect(() => {
    if (!enabled) return;
    for (const list of Object.values(rows))
      for (const row of list) {
        if (!row.running || live[row.id] || fetched.current.has(row.id)) continue;
        fetched.current.add(row.id);
        const irori = ownersRef.current.find((owner) => owner.scopeId === row.scopeId)?.irori;
        host
          .agentConversation(row.scopeId, row.agent, row.id, irori ? workspaceId : undefined)
          .then((conversation) =>
            setLive((all) =>
              // Events that arrived meanwhile already tell more than the read.
              all[row.id]
                ? all
                : { ...all, [row.id]: liveFromConversation(conversation, Date.now()) },
            ),
          )
          .catch(() => {
            // As above: the conversation's column says why it cannot be read.
          });
      }
  }, [enabled, rows, live, workspaceId]);

  // A column counts as seen only while its window is visible and focused. Returning
  // to the window reads its visible conversations, leaving other completed runs as news.
  const visibleKey = visible.join(',');
  useEffect(() => {
    if (!enabled) return;
    const readVisible = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      setSeen((all) => {
        let next = all;
        for (const id of visible) {
          const changed = live[id]?.changedAt;
          if (changed !== undefined && !(all[id] >= changed)) next = { ...next, [id]: Date.now() };
        }
        return next;
      });
    };
    readVisible();
    window.addEventListener('focus', readVisible);
    document.addEventListener('visibilitychange', readVisible);
    return () => {
      window.removeEventListener('focus', readVisible);
      document.removeEventListener('visibilitychange', readVisible);
    };
  }, [enabled, visibleKey, live]);
  const acknowledge = useCallback(
    (id: string) => setSeen((all) => ({ ...all, [id]: Date.now() })),
    [],
  );
  /** Takes a conversation off the board; `reopen` puts it back. */
  const close = useCallback((id: string) => {
    listed.current.add(id);
    setClosed((all) => (all.has(id) ? all : new Set(all).add(id)));
    keepClosed(id, true);
  }, []);
  const reopen = useCallback((id: string) => {
    setClosed(without(id));
    keepClosed(id, false);
  }, []);
  /** The queue of a conversation could not go on after its run, so it waits for the person. */
  const hold = useCallback(
    (id: string) =>
      setLive((all) =>
        all[id] && !all[id].held
          ? { ...all, [id]: { ...all[id], held: true, changedAt: Date.now() } }
          : all,
      ),
    [],
  );
  // One opened again as a tab or in a column shows again. Only an opening counts:
  // a column may still show it for a moment while it is closed.
  const wasOpen = useRef(open);
  useEffect(() => {
    const before = wasOpen.current;
    wasOpen.current = open;
    for (const id of closedNow.current) if (open.has(id) && !before.has(id)) reopen(id);
  }, [open]);

  const lanes = useMemo(
    () =>
      sessionBoard({
        rows: owners.flatMap((owner) => rows[owner.scopeId] ?? []),
        live,
        open,
        seen,
        closed,
      }),
    [rows, live, open, seen, closed, ownerKey],
  );
  // Conversations whose queue goes on by itself, on the board or closed there.
  const flowing = useMemo<ReadonlySet<string>>(
    () => new Set(Object.keys(live).filter((id) => !queueHeld(live[id]))),
    [live],
  );
  return useMemo(
    () => ({ lanes, flowing, closed, live, seen, acknowledge, close, reopen, hold, read }),
    [lanes, flowing, closed, live, seen, acknowledge, close, reopen, hold, read],
  );
}

/** What the board shows, and what its cards ask of it. */
export type Board = ReturnType<typeof useSessionBoard>;
type BoardInput = Parameters<typeof useSessionBoard>[0];

const noLanes = Object.fromEntries(sessionLanes.map((lane) => [lane, []])) as unknown as Record<
  SessionLane,
  SessionCard[]
>;

/**
 * The board, kept apart from the window's own state: the board follows every
 * run's events about once a frame, and only what shows the board should draw again
 * then, not the whole window. `SessionBoardFeed` fills it; the board reads it, and
 * every other place that shows what a vault's agent is doing reads its owners'
 * states, which change only when a state does.
 */
export function boardStore() {
  let board: Board = {
    lanes: noLanes,
    flowing: new Set(),
    closed: new Set(),
    live: {},
    seen: {},
    acknowledge: () => {},
    close: () => {},
    reopen: () => {},
    hold: () => {},
    read: () => {},
  };
  let owners: Record<string, OwnerState> = {};
  let conversations: Record<string, SessionState> = {};
  let flowing = board.flowing;
  const listeners = new Set<() => void>();
  return {
    get: () => board,
    owners: () => owners,
    conversations: () => conversations,
    flowing: () => flowing,
    /** Whether the person closed a conversation on the board, and nothing brought it back. */
    closed: (id: string) => board.closed.has(id),
    set(next: Board) {
      if (next === board) return;
      if (next.flowing.size !== flowing.size || [...next.flowing].some((id) => !flowing.has(id)))
        flowing = next.flowing;
      if (next.lanes !== board.lanes) {
        const read = ownerStates(next.lanes);
        if (!sameOwnerStates(owners, read)) owners = read;
        const states = Object.fromEntries(
          boardCards(next.lanes).map((item) => [item.id, item.state]),
        );
        const keys = Object.keys(states);
        if (
          keys.length !== Object.keys(conversations).length ||
          keys.some((id) => conversations[id] !== states[id])
        )
          conversations = states;
      }
      board = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    acknowledge: (id: string) => board.acknowledge(id),
    close: (id: string) => board.close(id),
    reopen: (id: string) => board.reopen(id),
    hold: (id: string) => board.hold(id),
  };
}
export type BoardStore = ReturnType<typeof boardStore>;

/** Each owner's state as the board has it (`ownerStates`); idle owners are absent. */
export function useOwnerStates(store: BoardStore) {
  return useSyncExternalStore(store.subscribe, store.owners);
}

/** Each conversation's state as its card on the board has it; one the board does not show is absent. */
export function useConversationStates(store: BoardStore) {
  return useSyncExternalStore(store.subscribe, store.conversations);
}

/**
 * The state of each of the home's sessions (ADR 113) that is not at rest, by its id: as
 * its card on the board would have it, whichever workspace it is of.
 */
export function useSessionStates(store: BoardStore, sessions: readonly HomeSession[]) {
  const read = () => {
    const { live, seen, closed } = store.get();
    const states: string[] = [];
    for (const row of sessions) {
      const own = live[row.id];
      const found = stateOf(row, own, seen[row.id]);
      // A run begun before this window, or in another, is known from the host's row alone.
      const state = row.waiting && !own ? 'waiting' : found;
      // Closed on the board, what went wrong is settled there and says nothing here.
      const settled = closed.has(row.id) || row.closed;
      if (state !== 'idle' && !(settled && (state === 'failed' || state === 'paused')))
        states.push(`${row.id}=${state}`);
    }
    return states.join();
  };
  const key = useSyncExternalStore(store.subscribe, read);
  return useMemo(
    () =>
      new Map(key ? key.split(',').map((pair) => pair.split('=') as [string, SessionState]) : []),
    [key],
  );
}

/** Whether the queue of a conversation with no run under way is held (`queueHeld`). */
export function useQueueHeld(store: BoardStore) {
  const flowing = useSyncExternalStore(store.subscribe, store.flowing);
  return (id: string) => !flowing.has(id);
}

/** How many cards are in a lane by their own state, hand-offs included, wherever they stand. */
export function useLaneCount(store: BoardStore, lane: SessionLane) {
  return useSyncExternalStore(store.subscribe, () => laneCount(store.get().lanes, lane));
}

/**
 * Follows the board's conversations into `store` (`useSessionBoard`). It draws
 * nothing, and stays in one place in the window whatever is on show, so what
 * the board was told (seen, closed) lasts while it moves between the dock and
 * irori mode or is hidden.
 */
export function SessionBoardFeed({ store, ...input }: BoardInput & { store: BoardStore }) {
  const board = useSessionBoard(input);
  useLayoutEffect(() => store.set(board), [store, board]);
  return null;
}
