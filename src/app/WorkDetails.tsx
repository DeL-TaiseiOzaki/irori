import { useEffect, useMemo, useRef, useState } from 'react';
import { agentRows, agentPart } from '../domain/quiet-log';
import type { SubSession } from '../domain/conversation';
import { isStep } from '../domain/log-step';
import { t } from '../domain/i18n';
import { agentNames, type AgentEvent, type Space } from '../domain/types';
import { AgentLog, AgentMarkdown } from './AgentLog';
import { IconButton } from './controls';
import { Icon } from './Icon';
import { atWork } from './SessionWork';
import { useLanguage } from './useLanguage';

/** The work on show: a run's, or that of one of its sub-agents. */
export interface WorkShown {
  runId: string;
  agent?: string;
}
/** The run's own steps, among the choices of whose work is shown. */
const own = 'own';
const noBrains: Space[] = [];
const noSubSessions: readonly SubSession[] = [];

/**
 * The details of a run's work (ADR 117): every step with its call and result, under the
 * messages it lies between, or one sub-agent's assignment, steps and report. They take the
 * log's place in the column until the person goes back.
 */
export function WorkDetails({
  shown,
  events,
  omitted,
  activeRun,
  brains = noBrains,
  subSessions = noSubSessions,
  onShow,
  onClose,
  onError,
}: {
  shown: WorkShown;
  events: AgentEvent[];
  /** Steps the conversation holds that are not here. */
  omitted: number;
  activeRun?: string;
  brains?: Space[];
  subSessions?: readonly SubSession[];
  onShow: (shown: WorkShown) => void;
  onClose: () => void;
  onError: (error: unknown) => void;
}) {
  useLanguage();
  const { runId, agent } = shown;
  const log = useRef<HTMLDivElement>(null);
  const rows = useMemo(
    () => agentRows(events, activeRun, subSessions).filter((row) => row.runId === runId),
    [events, activeRun, subSessions, runId],
  );
  const row = rows.find((item) => item.id === agent);
  const part = useMemo(() => row && agentPart(events, row), [events, row]);
  const run = useMemo(
    () =>
      events.filter(
        (event) => event.runId === runId && !(agent === own && (event.parent || event.delegate)),
      ),
    [events, runId, agent],
  );
  const asked = useMemo(() => new Map(rows.map((item) => [item.id, item])), [rows]);
  const active = activeRun === runId;
  // At work it follows the newest step, until the person scrolls away; ended, it is read from its start.
  const follow = useRef(active);
  useEffect(() => {
    follow.current = active;
    if (!active && log.current) log.current.scrollTop = 0;
  }, [runId, agent]);
  useEffect(() => {
    if (follow.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [events, runId, agent]);
  // The keyboard goes on from the way back, and returns to what opened this.
  const head = useRef<HTMLElement>(null);
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    head.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => {
      requestAnimationFrame(() => {
        if (opener instanceof HTMLElement && opener.isConnected)
          opener.focus({ preventScroll: true });
      });
    };
  }, []);
  const cli = run.find((event) => event.agent)?.agent;
  const cut = omitted > 0 && events.find(isStep)?.runId === runId;
  return (
    <section
      className="work-details"
      aria-label={t('作業の詳細', 'Work details')}
      onKeyDown={(event) => {
        // Escape in a picture shown large, which opens from a step, is that dialog's own.
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (!(event.target as Element).closest('dialog')) onClose();
      }}
    >
      <header ref={head}>
        <IconButton
          label={t('会話に戻る', 'Back to the conversation')}
          icon={<Icon name="back" size={16} />}
          onClick={onClose}
        />
        <h2>{t('作業の詳細', 'Work details')}</h2>
        {rows.length > 0 && (
          <select
            aria-label={t('表示する agent', 'Agent shown')}
            value={row?.id ?? (agent === own ? own : '')}
            onChange={(event) => onShow({ runId, agent: event.target.value || undefined })}
          >
            <option value="">{t('すべて', 'All')}</option>
            <option value={own}>{cli ? agentNames[cli] : 'AI'}</option>
            {rows.map((item) => {
              const brain = brains.find((space) => space.scopeId === item.scopeId);
              return (
                <option key={item.id} value={item.id}>
                  {[brain?.name, item.label].filter(Boolean).join(' · ')}
                </option>
              );
            })}
          </select>
        )}
      </header>
      <div
        className="conversation"
        ref={log}
        tabIndex={0}
        onScroll={() => {
          const element = log.current!;
          follow.current =
            active && element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        }}
      >
        {cut && (
          <div className="hint">
            {t(`以前の ${omitted} 件を省略`, `${omitted} earlier steps omitted`)}
          </div>
        )}
        {part ? (
          <>
            {part.brief && (
              <section className="work-part">
                <h3>{t('依頼', 'Assignment')}</h3>
                <AgentMarkdown text={part.brief} />
              </section>
            )}
            <AgentLog
              events={part.steps}
              activeRun={active && atWork(row!) ? activeRun : undefined}
              brains={brains}
              onError={onError}
              bare
            />
            {part.report && (
              <section className="work-part">
                <h3>{t('報告', 'Report')}</h3>
                <AgentMarkdown text={part.report} />
              </section>
            )}
          </>
        ) : (
          <AgentLog
            events={run}
            activeRun={active ? activeRun : undefined}
            brains={brains}
            subSessions={subSessions}
            asked={agent === own ? undefined : asked}
            onError={onError}
            bare
          />
        )}
      </div>
    </section>
  );
}
