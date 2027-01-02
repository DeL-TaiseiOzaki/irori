import type { AgentEvent } from './types';
import { eventKey, type SubSession } from './conversation';
import { runStateWords, type RunState } from './run-state';

export { eventTarget } from './event-target';

/**
 * A request is over once it was answered — here or in another view — or
 * declined, or its run ended. Other events of the run say nothing: a sub-agent
 * of another brain works on meanwhile, and the message announcing a tool call
 * can arrive after the request it raised.
 */
export function requestEnded(events: AgentEvent[], index: number) {
  const { runId, requestId } = events[index];
  return events
    .slice(index + 1)
    .some(
      (event) =>
        event.runId === runId &&
        (event.type === 'done' || (!!requestId && event.resolved === requestId)),
    );
}

/**
 * Every request of the list that `requestEnded` would call over, found in one pass from
 * the end, with the event that ended it when one did: it says what was decided.
 */
export function endedRequests(events: AgentEvent[]) {
  const ended = new Map<AgentEvent, AgentEvent | undefined>();
  const doneRuns = new Set<string>();
  const resolved = new Map<string, AgentEvent>();
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event.type === 'permission' || event.type === 'question') {
      const by = event.requestId ? resolved.get(`${event.runId}\0${event.requestId}`) : undefined;
      if (by || doneRuns.has(event.runId)) ended.set(event, by);
    }
    if (event.type === 'done') doneRuns.add(event.runId);
    if (event.resolved) resolved.set(`${event.runId}\0${event.resolved}`, event);
  }
  return ended;
}

export type TaskState = 'working' | 'waiting' | 'reported' | 'failed' | 'stopped';
const taskRunState: Record<TaskState, RunState> = {
  working: 'running',
  waiting: 'waiting',
  reported: 'done',
  failed: 'failed',
  stopped: 'stopped',
};
/** A hand-off's state in the words a run's state has everywhere. */
export const taskStateWords = (state: TaskState) => runStateWords(taskRunState[state]);
export interface RunTask {
  id: string;
  scopeId: string;
  label: string;
  state: TaskState;
}

/**
 * The hand-offs of one run of your AI, each with its brain, what it was asked
 * and how far it is: a request it waits on, a report, or still working. A task
 * handed as a sub-session outlives the run (ADR 114): its report comes with a later
 * turn of the conversation, and until then `live` says how far it is.
 */
export function runTasks(
  events: AgentEvent[],
  runId: string,
  active: boolean,
  ended = endedRequests(events),
  live: readonly SubSession[] = [],
): RunTask[] {
  const tasks = new Map<string, { scopeId: string; label: string; state: TaskState }>();
  for (const event of events) {
    const delegate = event.delegate;
    if (!delegate) continue;
    const task = tasks.get(delegate.task);
    if (delegate.state === 'started') {
      if (event.runId === runId)
        tasks.set(delegate.task, {
          scopeId: delegate.scopeId,
          label: event.text,
          state: 'working',
        });
    } else if (
      task &&
      (delegate.state === 'reported' || delegate.state === 'failed' || delegate.state === 'stopped')
    )
      task.state = delegate.state;
    else if (
      task &&
      event.runId === runId &&
      (event.type === 'permission' || event.type === 'question') &&
      !ended.has(event)
    )
      task.state = 'waiting';
  }
  for (const [id, task] of tasks) {
    if (task.state !== 'working' && task.state !== 'waiting') continue;
    const sub = live.find((sub) => sub.task === id);
    if (sub) task.state = sub.state;
    else if (!active) task.state = 'stopped';
  }
  return [...tasks.entries()].map(([id, task]) => ({ id, ...task }));
}

/**
 * A sub-agent of a run as one row (ADR 117): a vault agent it handed work to, or the CLI's
 * own.
 */
export interface AgentRow {
  /** The call that started it, or the hand-off's task: what its steps name. */
  id: string;
  runId: string;
  /** Its vault; none for the CLI's own. */
  scopeId?: string;
  /** What it was asked, in one line. */
  label: string;
  state: TaskState;
  /** When it began and ended, where the record says. */
  startedAt?: string;
  endedAt?: string;
  /** Its newest step, while it works and its CLI tells of them. */
  now?: AgentEvent;
}

export interface LogStep {
  key: string;
  event: AgentEvent;
  /** The call's result, when the CLI reported it apart from the call. */
  result?: AgentEvent;
}
/** One thing the log shows, keyed so it keeps its place while the window slides. */
export type LogItem =
  | { kind: 'user'; key: string; event: AgentEvent }
  | { kind: 'label'; key: string; event: AgentEvent }
  | { kind: 'tasks'; key: string; runId: string; tasks: RunTask[] }
  | { kind: 'report'; key: string; event: AgentEvent }
  | { kind: 'steps'; key: string; steps: LogStep[] }
  | {
      kind: 'request';
      key: string;
      event: AgentEvent;
      ended: boolean;
      /** What ended it: the answer, or the request's saved record, saying what was decided. */
      closed?: AgentEvent;
    }
  | {
      kind: 'message';
      key: string;
      event: AgentEvent;
      /** On a run's end: the run took steps, which its details hold (ADR 117). */
      steps?: boolean;
    }
  /** In a conversation: who was asked, a row each, folded once all of it is over (ADR 117). */
  | { kind: 'agents'; key: string; runId: string; rows: AgentRow[]; past: boolean }
  /** In a conversation: what an ended turn said and asked before its reply, as one row. */
  | { kind: 'interim'; key: string; count: number; items: LogItem[] }
  /** In a conversation: what the turn in progress is doing now. */
  | { kind: 'live'; key: string; runId: string; event?: AgentEvent; at?: string }
  /** What a rewind replaced and yet stays (ADR 106): its events, and the files they changed. */
  | { kind: 'redone'; key: string; events: AgentEvent[]; files: string[] };

/**
 * The log's items in one pass over the events: the person's messages, each
 * run's label, words, steps as a timeline, requests and end, and your AI's
 * hand-offs as a task list. Lookups that used to run per item — a request's
 * end, a run's tasks, a call's result — are made once for the whole list.
 */
export function logItems(
  events: AgentEvent[],
  activeRun?: string,
  /**
   * The group each step was shown in last time, by step key. A group keeps its key
   * while any member it had remains, so losing its first step to the window does not
   * rebuild it; the map is rewritten for the steps shown now.
   */
  groups?: Map<string, string>,
  /** The events of a replaced exchange, opened: shown as they are, not folded again. */
  opened = false,
  /** The conversation's sub-sessions at work now, or ended and not yet reported (ADR 114). */
  live: readonly SubSession[] = [],
): LogItem[] {
  const ended = endedRequests(events);
  const shown = new Map<string, string>();
  const items: LogItem[] = [];
  const listed = new Set<string>();
  const used = new Set<string>();
  // A tool call's later reports (its result, or a CLI's progress updates) join its step.
  const calls = new Map<string, AgentEvent>();
  const results = new Map<AgentEvent, AgentEvent>();
  const joined = new Set<AgentEvent>();
  for (const event of events) {
    if (event.type !== 'tool' || !event.call) continue;
    const key = `${event.runId}:${event.call}`;
    const call = calls.get(key);
    if (!call) {
      if (!event.result) calls.set(key, event);
      continue;
    }
    joined.add(event);
    if (event.result) results.set(call, event);
  }
  let steps: LogStep[] = [];
  const flushSteps = () => {
    if (!steps.length) return;
    let key = `steps-${steps[0].key}`;
    for (const step of steps) {
      const before = groups?.get(step.key);
      if (before) {
        key = before;
        break;
      }
    }
    for (const step of steps) shown.set(step.key, key);
    items.push({ kind: 'steps', key, steps });
    steps = [];
  };
  let labelled = '';
  events.forEach((event, index) => {
    if (event.resolved) return;
    let key = eventKey(event, index);
    // A record repeating an id (two files joined by hand) still gets a key of its own.
    if (used.has(key)) key = `${key}~${index}`;
    used.add(key);
    // Replaced runs that stand together fold into one.
    if (event.redone && !opened) {
      flushSteps();
      let fold = items.at(-1);
      if (fold?.kind !== 'redone')
        items.push((fold = { kind: 'redone', key: `redone-${key}`, events: [], files: [] }));
      fold.events.push(event);
      fold.files = [...new Set([...fold.files, ...(event.changed ?? [])])];
      return;
    }
    if (event.type !== 'tool') flushSteps();
    if (event.role === 'user') {
      labelled = '';
      // A sub-session's report begins a turn as a person's message does, and reads as
      // the vault agent's words; what a background hook said reads as any hook's line.
      const kind = event.delegate ? 'report' : event.hook ? 'message' : 'user';
      items.push({ kind, key, event });
      return;
    }
    // The agent names itself once at the start of each reply.
    if (labelled !== event.runId && event.type !== 'status' && event.type !== 'done') {
      labelled = event.runId;
      items.push({ kind: 'label', key: `label-${key}`, event });
    }
    if (event.delegate?.state === 'started') {
      // A run's hand-offs show once, as a list that follows their progress.
      if (!listed.has(event.runId)) {
        listed.add(event.runId);
        items.push({
          kind: 'tasks',
          key: `tasks-${key}`,
          runId: event.runId,
          tasks: runTasks(events, event.runId, event.runId === activeRun, ended, live),
        });
      }
      return;
    }
    if (event.delegate && event.type === 'status') {
      items.push({ kind: 'report', key, event });
      return;
    }
    if (event.type === 'tool') {
      if (!joined.has(event)) steps.push({ key, event, result: results.get(event) });
    } else if (event.type === 'permission' || event.type === 'question')
      items.push({
        kind: 'request',
        key,
        event,
        ended: ended.has(event),
        closed: ended.get(event),
      });
    // A request's saved record shows as it closed.
    else if (event.decision)
      items.push({ kind: 'request', key, event, ended: true, closed: event });
    else items.push({ kind: 'message', key, event });
  });
  flushSteps();
  if (groups) {
    groups.clear();
    for (const [step, key] of shown) groups.set(step, key);
  }
  return items;
}
