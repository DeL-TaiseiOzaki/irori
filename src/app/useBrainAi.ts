import { useEffect, useState } from 'react';
import type { AgentAccess, AgentEvent, AgentId } from '../domain/types';
import {
  appendConversationEvents,
  lastIndex,
  trimConversation,
  withRequests,
  type QueuedMessage,
  type SubSession,
} from '../domain/conversation';
import { requestEnded, runTasks, type RunTask } from '../domain/agent-log';
import { errorText } from './ErrorMessage';
import { hostEvents } from './host-events';

const host = window.irori;

/** What this view keeps of a conversation: its steps push no message out (ADR 117). */
const newest = (events: AgentEvent[]) => trimConversation(events, 120, undefined, 120).events;

export interface BrainAi {
  /** The conversation read: the one asked for, or the owner's on show. */
  id?: string;
  /** The CLI of that conversation, once it has begun. */
  agent?: AgentId;
  /** The access its last run used. */
  access?: AgentAccess;
  events: AgentEvent[];
  queued: QueuedMessage[];
  /** The conversation's sub-sessions at work now, or ended and not yet reported (ADR 114). */
  subSessions: SubSession[];
  /** Instructions waiting across the owner's conversations. */
  pending: number;
  running: boolean;
  ready: boolean;
  error: string;
}

/**
 * One owner's agent as the Overview sees it: a conversation with the live
 * requests, its queue, and whether a run is in progress. Without a conversation
 * id it follows the owner's conversation on show, the one running first. Events
 * stream in; a run's start or end reads the conversation again, since the queue
 * and the conversation on show change then.
 */
export function useBrainAi(
  scopeId: string,
  agent: AgentId,
  refresh = 0,
  conversationId?: string,
  /** The workspace whose irori agent conversation is on show when none is named. */
  workspaceId?: string,
): BrainAi {
  const [state, setState] = useState<BrainAi>({
    events: [],
    queued: [],
    subSessions: [],
    pending: 0,
    running: false,
    ready: false,
    error: '',
  });
  const [reread, setReread] = useState(0);
  useEffect(() => {
    let current = true;
    let shown = conversationId;
    let controlRevision = 0;
    // Streamed events join the state once per frame; a window without frames (hidden
    // or throttled) takes them within a moment, and on its return.
    let pending: AgentEvent[] = [];
    let frame: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame = timer = undefined;
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      setState((previous) => ({
        ...previous,
        running: true,
        events: newest(appendConversationEvents(previous.events, batch)),
      }));
    };
    const schedule = () => {
      if (frame !== undefined || timer !== undefined) return;
      if (!document.hidden) frame = requestAnimationFrame(flush);
      timer = setTimeout(flush, 250);
    };
    const onVisible = () => {
      if (!document.hidden) flush();
    };
    document.addEventListener('visibilitychange', onVisible);
    void (async () => {
      while (current) {
        const before = controlRevision;
        const value = await host.agentConversation(scopeId, agent, conversationId, workspaceId);
        if (!current) return;
        // Request/run controls can race the host snapshot. Reread for them;
        // ordinary fragments must not restart a full-history read indefinitely.
        if (before !== controlRevision) continue;
        shown = value.id;
        // Events taken in while it was read land first and give way to it, as they did one by one.
        flush();
        setState({
          id: value.id,
          agent: value.summary?.agent,
          access: value.access,
          // The runs a rewind replaced are read in the column, not told of here (ADR 106).
          events: newest(withRequests(value).filter((event) => !event.redone)),
          queued: value.queued,
          subSessions: value.subSessions ?? [],
          pending: value.pending,
          running: !!value.activeRunId,
          ready: true,
          error: '',
        });
        return;
      }
    })().catch(
      (error) => current && setState((previous) => ({ ...previous, error: errorText(error) })),
    );
    const stop = hostEvents.onEvent((event) => {
      if (event.type === 'subSessions') {
        if (event.conversationId === shown)
          setState((previous) => ({ ...previous, subSessions: event.subSessions }));
        return;
      }
      if (event.type !== 'agent') return;
      const incoming = event.event;
      if (incoming.scopeId !== scopeId) return;
      if (conversationId && incoming.conversationId !== conversationId) return;
      // A run of another conversation shows here only when it is the owner's on show.
      if (incoming.type === 'done' || incoming.role === 'user') {
        controlRevision++;
        // What arrived before it lands first, in the order it came.
        flush();
        setReread((value) => value + 1);
      } else if (!conversationId && shown && incoming.conversationId !== shown) return;
      else {
        if (incoming.type === 'permission' || incoming.type === 'question' || incoming.resolved)
          controlRevision++;
        pending.push(incoming);
        schedule();
      }
    });
    return () => {
      // Events taken in before the next read still land, as they did one by one.
      flush();
      current = false;
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [scopeId, agent, refresh, reread, conversationId, workspaceId]);
  return state;
}

/** The request a waiting run asks the person to answer, if any. */
export function openRequest(ai: BrainAi) {
  if (!ai.running) return undefined;
  for (let index = ai.events.length - 1; index >= 0; index--) {
    const event = ai.events[index];
    if (
      (event.type === 'permission' || event.type === 'question') &&
      !requestEnded(ai.events, index)
    )
      return event;
  }
  return undefined;
}

/**
 * The person's latest instruction and how the work it started went: its own run, and the
 * turns irori started since to read a sub-session's report (ADR 114) or for what a hook
 * said (ADR 058), which go on from it.
 */
export function lastRun(ai: BrainAi) {
  const at = lastIndex(
    ai.events,
    (event) => event.role === 'user' && !event.delegate && !event.hook,
  );
  const since = at < 0 ? [] : ai.events.slice(at);
  const last = since.at(-1);
  const said = since[lastIndex(since, (event) => event.type === 'text' && event.role !== 'user')];
  return {
    request: since[0]?.text,
    answer: said?.text,
    outcome: last?.type === 'done' ? last.outcome : undefined,
  };
}

/** What a running AI is doing now: its latest step or words. */
export function currentStep(ai: BrainAi) {
  return ai.events[
    lastIndex(
      ai.events,
      (event) => event.role !== 'user' && (event.type === 'tool' || event.type === 'text'),
    )
  ];
}

/** The latest run of a conversation, and whether it is still going. */
export function latestRun(ai: BrainAi) {
  const last = ai.events.at(-1);
  return last ? { runId: last.runId, active: ai.running } : undefined;
}

/**
 * The irori agent's hand-offs still under way in a conversation, for the map's lines:
 * its sub-sessions at work, which outlive the turn that handed them (ADR 114), and
 * those its turn in progress waits for.
 */
export function openTasks(ai: BrainAi): RunTask[] {
  const run = latestRun(ai);
  return [
    ...ai.subSessions
      .filter((sub) => sub.state === 'working' || sub.state === 'waiting')
      .map(({ task, ...sub }) => ({ id: task, ...sub })),
    ...(run && run.active
      ? runTasks(ai.events, run.runId, true, undefined, ai.subSessions).filter(
          (task) =>
            (task.state === 'working' || task.state === 'waiting') &&
            !ai.subSessions.some((sub) => sub.task === task.id),
        )
      : []),
  ];
}
