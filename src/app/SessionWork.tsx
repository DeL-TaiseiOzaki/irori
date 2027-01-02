import { Spinner } from '@astryxdesign/core/Spinner';
import { memo } from 'react';
import { taskStateWords, type AgentRow, type RunTask } from '../domain/agent-log';
import { doingWords, stepView } from '../domain/agent-steps';
import type { SubSession } from '../domain/conversation';
import { t } from '../domain/i18n';
import { pathsInside } from '../domain/path-links';
import type { AgentEvent, Space } from '../domain/types';
import { BrainTile } from './BrainTile';
import { IconButton } from './controls';
import { takenWords } from './display';
import { Icon } from './Icon';
import { LogFold } from './LogFold';
import { useBaseFolder } from './path-links';
import { useLanguage } from './useLanguage';
import { useNow } from './useNow';
import './session-work.css';

/** Opens the details of a run's work, or of one of its sub-agents (ADR 117). */
export type OpenWork = (runId: string, agent?: string) => void;

/** It has not reported, failed or been stopped. */
export const atWork = ({ state }: Pick<RunTask, 'state'>) =>
  state === 'working' || state === 'waiting';
/** How long a row's sub-agent has worked, or took; nothing where the record does not say. */
function rowTime(row: Partial<AgentRow>, state: RunTask['state'], now: number) {
  if (!row.startedAt) return undefined;
  const end = atWork({ state }) ? now : row.endedAt ? Date.parse(row.endedAt) : NaN;
  return Number.isNaN(end) ? undefined : takenWords(end - Date.parse(row.startedAt));
}

/**
 * Whom a run asked, a row each: a vault's agent by the vault's tile and name, and the CLI's
 * own sub-agent by the grey mark of one. Colour is a vault's alone.
 */
export const TaskList = memo(function TaskList({
  tasks,
  brains,
  live,
  onStop,
  onOpen,
}: {
  tasks: (RunTask | AgentRow)[];
  brains: Space[];
  /** The sub-sessions at work now: each can be stopped alone (ADR 114). */
  live: readonly SubSession[];
  onStop?: (task: string) => void;
  onOpen?: OpenWork;
}) {
  useLanguage();
  const base = useBaseFolder();
  const now = useNow(tasks.some((task) => 'startedAt' in task && atWork(task)));
  return (
    <ul className="task-list" aria-label={t('依頼', 'Assignments')} aria-live="off">
      {tasks.map((task) => {
        const row: Partial<AgentRow> = task;
        const brain = brains.find((space) => space.scopeId === task.scopeId);
        const doing = atWork(task) && row.now ? doingWords(row.now, brain?.root ?? base) : '';
        const taken = rowTime(row, task.state, now);
        const content = (
          <>
            {brain ? (
              <BrainTile space={brain} size={22} />
            ) : (
              <Icon name={task.scopeId ? 'agent' : 'users'} size={16} className="task-mark" />
            )}
            <span className="task-text">
              {task.scopeId && (
                <small>{brain ? `${brain.name} agent` : t('vault agent', 'A vault agent')}</small>
              )}
              <span>{task.label}</span>
              {doing && (
                <small className="task-doing" title={doing}>
                  {doing}
                </small>
              )}
            </span>
            <span className={`task-state ${task.state}`}>
              {task.state === 'working' ? (
                <Spinner size="md" shade="inherit" aria-hidden className="spin" />
              ) : task.state === 'reported' ? (
                <Icon name="check" size={12} />
              ) : (
                <i />
              )}
              {taskStateWords(task.state)}
              {taken && <time>{taken}</time>}
            </span>
          </>
        );
        return (
          <li key={task.id} className={`task ${task.state}`}>
            {onOpen && row.runId ? (
              <button
                type="button"
                className="task-open"
                title={t('作業の詳細', 'Work details')}
                onClick={() => onOpen(row.runId!, task.id)}
              >
                {content}
              </button>
            ) : (
              <div className="task-open">{content}</div>
            )}
            {onStop && atWork(task) && live.some((sub) => sub.task === task.id) && (
              <IconButton
                className="task-stop"
                label={t('停止', 'Stop')}
                icon={<span className="stop-mark" />}
                onClick={() => onStop(task.id)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
});

/** The same rows once all have reported and the session has gone on: one row. */
export function PastTasks({
  brains,
  ...list
}: {
  tasks: AgentRow[];
  brains: Space[];
  live: readonly SubSession[];
  onOpen?: OpenWork;
}) {
  const count = list.tasks.length;
  const asked = brains.filter((space) => list.tasks.some((task) => task.scopeId === space.scopeId));
  return (
    <LogFold
      label={t(`依頼 ${count} 件`, `${count} ${count === 1 ? 'assignment' : 'assignments'}`)}
      marks={asked.map((space) => (
        <BrainTile key={space.scopeId} space={space} size={14} />
      ))}
    >
      <TaskList {...list} brains={brains} />
    </LogFold>
  );
}

/** What the turn is doing now, in one line with the time it has taken; its work opens from it. */
export const LiveLine = memo(function LiveLine({
  event,
  at,
  onOpen,
}: {
  event?: AgentEvent;
  at?: string;
  onOpen: () => void;
}) {
  useLanguage();
  const base = useBaseFolder();
  const now = useNow(!!at);
  const view = event && stepView(event);
  const target = view
    ? (view.path ? pathsInside(view.target, base) : view.target).replace(/^cd [^&|;]+ && /, '')
    : '';
  return (
    <button
      type="button"
      className="live-line"
      aria-live="off"
      aria-label={[t('作業の詳細', 'Work details'), view?.verb, target].filter(Boolean).join(' ')}
      title={target || undefined}
      onClick={onOpen}
    >
      <Spinner size="sm" shade="inherit" aria-hidden className="spin" />
      <span className="step-verb">{view?.verb}</span>
      <span className="step-target">{target}</span>
      {at && <time>{takenWords(now - Date.parse(at))}</time>}
    </button>
  );
});
