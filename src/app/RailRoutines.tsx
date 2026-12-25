import { useEffect, useState, useSyncExternalStore } from 'react';
import { t } from '../domain/i18n';
import { routineKey, type RoutineRun } from '../domain/routines';
import { runStateWords, type RunState } from '../domain/run-state';
import { hostEvents } from './host-events';
import { Icon } from './Icon';
import { Marks, StateLabels } from './RailMarks';
import { useResource } from './useResource';
import { useConversationStates, type BoardStore } from './useSessionBoard';

const host = window.irori;

/**
 * The rail's routines button, marked as a vault's tile is (ADR 106): the arc while a
 * routine runs, the dot while a step's agent asks the person or a last run failed,
 * whether an agent or a program failed it.
 */
export function RailRoutines({
  workspaceId,
  sessions,
  current,
  onClick,
}: {
  workspaceId?: string;
  /** The session board's store, which knows what a step's conversation waits for. */
  sessions: BoardStore;
  /** The routines page is on show. */
  current: boolean;
  onClick: () => void;
}) {
  const [live, setLive] = useState<Record<string, RoutineRun>>({});
  const [ended, setEnded] = useState(0);
  // Read at a run's end, and on the way to and from the page, where one may be deleted.
  const list = useResource(() => host.routines(workspaceId!), [workspaceId], {
    enabled: !!workspaceId,
    refresh: ended * 2 + Number(current),
  });
  useEffect(
    () =>
      hostEvents.onEvent((event) => {
        if (event.type !== 'routine') return;
        setLive((all) => ({ ...all, [routineKey(event.run.routine)]: event.run }));
        if (event.run.state !== 'running') setEnded((count) => count + 1);
      }),
    [],
  );
  const conversations = useConversationStates(sessions);
  const closed = useSyncExternalStore(sessions.subscribe, () => sessions.get().closed);
  let asks = false;
  let failed = false;
  let running = false;
  for (const { ref, last } of list.data ?? []) {
    const heard = live[routineKey(ref)];
    const run = heard && (!last || heard.startedAt >= last.startedAt) ? heard : undefined;
    const state = run?.state ?? last?.state;
    if (state === 'running') {
      running = true;
      asks ||= !!run?.steps.some(
        ({ state, conversation }) =>
          state === 'running' && conversations[conversation?.conversationId ?? ''] === 'waiting',
      );
    } else if (state === 'failed') {
      // An agent step's failure is also a card on the board: closed there, it is done with.
      // Any other is closed on the routines page.
      const step = run?.steps.find((item) => item.state === 'failed');
      const id = run ? step?.conversation?.conversationId : last?.failedConversation;
      failed ||= id ? !closed.has(id) : !(run ?? last)?.closed;
    }
  }
  const states: RunState[] = [
    ...(asks ? ['waiting' as const] : failed ? ['failed' as const] : []),
    ...(running ? ['running' as const] : []),
  ];
  const name = t('ルーティン', 'Routines');
  return (
    <div className={`rail-slot ${current ? 'active' : ''}`}>
      {current && <span className="rail-bar" aria-hidden="true" />}
      <button
        className="rail-button rail-routines"
        aria-label={[name, ...states.map((state) => runStateWords(state))].join(t('・', ', '))}
        aria-current={current ? 'page' : undefined}
        onClick={onClick}
      >
        <span className="rail-mark">
          <Marks states={states}>
            <Icon name="routine" size={18} />
          </Marks>
        </span>
      </button>
      <span className="rail-label" aria-hidden="true">
        {name}
        <StateLabels states={states} />
      </span>
    </div>
  );
}
