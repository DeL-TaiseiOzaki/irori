import { Badge } from '@astryxdesign/core/Badge';
import { memo, useMemo, useSyncExternalStore } from 'react';
import type { Space } from '../domain/types';
import { t } from '../domain/i18n';
import {
  boardCards,
  columnLanes,
  laneCount,
  sessionLaneWords,
  type SessionCard,
} from '../domain/session-board';
import { daysLeft, goingSoon, type ListedTask, type TaskSession } from '../domain/task';
import type { ScopeRevisions } from '../domain/revisions';
import { runStateWords } from '../domain/run-state';
import { Button, IconButton } from './controls';
import { Icon } from './Icon';
import { countLabel } from './display';
import { shortcut } from './shortcuts';
import { useAction } from './useAction';
import { useLanguage } from './useLanguage';
import type { BoardStore } from './useSessionBoard';
import { useListedTasks } from './useListedTasks';
import { OwnerMark, useSessionCards, type SessionCardsProps } from './SessionCards';

/** A task whose Sandbox goes soon (ADR 112 decision 8): its session, and more days for it. */
function TaskReminder({
  task,
  space,
  now,
  onOpen,
  onExtend,
  onError,
}: {
  task: ListedTask;
  /** The vault its work is in; none for the irori agent's own work place. */
  space?: Space;
  now: number;
  onOpen: (session: TaskSession) => void;
  onExtend?: () => Promise<unknown>;
  onError: (error: unknown) => void;
}) {
  const extending = useAction({ onError });
  const session = task.sessions.find((item) => !item.archived) ?? task.sessions[0];
  const days = daysLeft(task.deletesAt!, now);
  const left = days
    ? t(`あと ${days} 日`, `${days} day${days === 1 ? '' : 's'} left`)
    : t('今日まで', 'Goes today');
  return (
    <li className="session-reminder">
      <button
        className="session-card"
        aria-label={[task.title, space?.name ?? 'irori agent', 'Sandbox', left].join(' · ')}
        // Every conversation that worked there was deleted: there is none to open.
        disabled={!session}
        onClick={() => session && onOpen(session)}
      >
        <span className="session-card-head">
          <OwnerMark space={space} />
          <span className="session-card-title">{task.title}</span>
        </span>
        <span className="session-card-foot">
          <span>Sandbox</span>
          <span className="session-card-state waiting">{left}</span>
        </span>
      </button>
      {onExtend && (
        <Button
          className="session-reminder-extend"
          size="sm"
          label={t(`延長: ${task.title}`, `Extend: ${task.title}`)}
          disabled={extending.busy}
          onClick={() => void extending.run(onExtend)}
        >
          {t('延長', 'Extend')}
        </Button>
      )}
    </li>
  );
}

/**
 * irori mode's column of sessions (ADR 113 decision 6): what needs the person, with the
 * Sandboxes that go soon and below them, quieter, what ended and was not looked at yet; then
 * the work in hand. A card opens its session in the dialogue, whichever vault it is of.
 */
export const SessionColumn = memo(function SessionColumn({
  store,
  workspaceId,
  revisions,
  onHide,
  onExtendTask,
  onError,
  ...props
}: SessionCardsProps & {
  store: BoardStore;
  workspaceId: string;
  revisions: ScopeRevisions;
  onOpen: (session: Pick<SessionCard, 'id' | 'scopeId' | 'agent'>) => void;
  /** Takes the column off the window until it is asked for again. */
  onHide: () => void;
  /** Keeps a task's Sandbox longer. */
  onExtendTask?: (scopeId: string, taskId: string, workspaceId?: string) => Promise<unknown>;
  onError: (error: unknown) => void;
}) {
  useLanguage();
  const { lanes } = useSyncExternalStore(store.subscribe, store.get);
  const all = columnLanes.flatMap((lane) => boardCards(lanes, lane));
  const { now, card, detail } = useSessionCards(all, props);
  const { spaces, youId } = props;
  const owners = useMemo(
    () => [
      ...(youId ? [{ scopeId: youId, workspaceId }] : []),
      ...spaces.map(({ scopeId }) => ({ scopeId })),
    ],
    [youId, workspaceId, spaces],
  );
  const reminders = goingSoon(useListedTasks(owners, revisions), now);
  const shown = columnLanes
    .map((lane) => ({ lane, reminders: lane === 'attention' ? reminders : [] }))
    .filter(({ lane, reminders }) => lanes[lane].length || reminders.length);
  const hide = t('セッションを隠す', 'Hide the sessions');
  return (
    <aside className="session-board session-column" aria-label={t('セッション', 'Sessions')}>
      <header className="session-board-head">
        <span>{t('セッション', 'Sessions')}</span>
        <IconButton
          className="session-board-hide"
          label={hide}
          title={t(`${hide}（${shortcut('Shift+B')}）`, `${hide} (${shortcut('Shift+B')})`)}
          icon={<Icon name="sessionsHide" size={15} />}
          onClick={onHide}
        />
      </header>
      <div className="session-lanes">
        {!shown.length && (
          <div className="session-empty" role="status">
            <span className="sr-only">{runStateWords('idle')}</span>
            <Icon name="agent" size={24} />
          </div>
        )}
        {shown.map(({ lane, reminders }) => (
          <section
            key={lane}
            className={`session-lane ${lane}`}
            aria-label={sessionLaneWords(lane)}
          >
            <h3>
              <span>{sessionLaneWords(lane)}</span>
              <Badge
                variant="neutral"
                label={countLabel(laneCount(lanes, lane, lane) + reminders.length)}
              />
            </h3>
            <ul>
              {lanes[lane].map(card)}
              {reminders.map((task) => (
                <TaskReminder
                  key={task.id}
                  task={task}
                  space={spaces.find((space) => space.scopeId === (task.centerId ?? task.scopeId))}
                  now={now}
                  // A vault on an SSH host lists the copies of the irori agent's tasks too.
                  onOpen={({ id, agent, owner }) =>
                    props.onOpen({
                      id,
                      agent,
                      scopeId: owner === 'irori-agent' && youId ? youId : task.scopeId,
                    })
                  }
                  onExtend={
                    onExtendTask && (() => onExtendTask(task.scopeId, task.id, task.workspaceId))
                  }
                  onError={onError}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {detail}
    </aside>
  );
});
