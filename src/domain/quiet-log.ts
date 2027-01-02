import type { AgentEvent } from './types';
import type { SubSession } from './conversation';
import { endedRequests, logItems, type AgentRow, type LogItem, type TaskState } from './agent-log';
import { codexItem } from './agent-steps';
import { cutJson } from './event-target';
import { isStep, isSubAgentCall } from './log-step';
import { foldSubAgents, type SubAgent } from './session-board';

/*
 * A conversation as it is shown (ADR 117): what was said, asked and answered, one row per
 * sub-agent, and one line for what is being done now. The steps are in its details, which
 * `logItems` lists.
 */

const ended: Record<SubAgent['state'], TaskState> = {
  working: 'working',
  done: 'reported',
  failed: 'failed',
  stopped: 'stopped',
};
const atWork = ({ state }: AgentRow) => state === 'working' || state === 'waiting';

/** Each of the CLI's own sub-agents, by the event that started it. */
function ownAgents(events: AgentEvent[], activeRun?: string) {
  const started = new Map<AgentEvent, AgentRow[]>();
  const runs = new Map<string, { agents: SubAgent[]; rows: Map<string, AgentRow> }>();
  // The sub-agent a call belongs to: its own start, or the start of one it started in turn.
  const owners = new Map<string, AgentRow>();
  for (const event of events) {
    let run = runs.get(event.runId);
    if (!run) runs.set(event.runId, (run = { agents: [], rows: new Map() }));
    if (event.type === 'done') {
      for (const row of run.rows.values())
        if (atWork(row)) {
          row.state = event.outcome === 'completed' ? 'reported' : 'stopped';
          row.endedAt = event.at;
        }
      continue;
    }
    if (event.type !== 'tool' || event.delegate) continue;
    if (event.parent) {
      const row = owners.get(`${event.runId}\0${event.parent}`);
      if (!row || event.result) continue;
      if (event.call && isSubAgentCall(event.text))
        owners.set(`${event.runId}\0${event.call}`, row);
      row.now = event;
      continue;
    }
    const next = foldSubAgents(run.agents, event);
    if (!next || next === run.agents) continue;
    const { rows } = run;
    const calls = new Set(next.map((agent) => agent.call));
    // Codex names a sub-agent by its thread once the call that started it returns.
    const renamed = [...rows.keys()].find((call) => !calls.has(call));
    for (const agent of next) {
      let row = rows.get(agent.call);
      if (!row && renamed !== undefined) {
        row = rows.get(renamed)!;
        rows.delete(renamed);
        rows.set(agent.call, row);
      } else if (!row) {
        row = {
          id: agent.call,
          runId: event.runId,
          label: agent.label,
          state: 'working',
          ...(event.at && { startedAt: event.at }),
        };
        rows.set(agent.call, row);
        started.set(event, [...(started.get(event) ?? []), row]);
        if (event.call) owners.set(`${event.runId}\0${event.call}`, row);
      }
      if (agent.state !== 'working' && row.state === 'working') {
        row.state = ended[agent.state];
        row.endedAt = event.at;
      }
    }
    // Told of twice, by the call and by its thread: one row.
    if (renamed !== undefined && rows.has(renamed)) {
      const twice = rows.get(renamed)!;
      rows.delete(renamed);
      for (const [at, list] of started)
        started.set(
          at,
          list.filter((row) => row !== twice),
        );
    }
    run.agents = next;
  }
  for (const [runId, { rows }] of runs)
    if (runId !== activeRun)
      for (const row of rows.values()) if (atWork(row)) row.state = 'stopped';
  return started;
}

/** When a vault agent's task began and ended, and the newest step told of it here. */
function handedTimes(events: AgentEvent[]) {
  const times = new Map<string, Pick<AgentRow, 'startedAt' | 'endedAt' | 'now'>>();
  for (const event of events) {
    if (!event.delegate) continue;
    const { task, state } = event.delegate;
    const time = times.get(task) ?? {};
    times.set(task, time);
    if (state === 'started') time.startedAt = event.at;
    else if (state !== 'working') time.endedAt = event.at;
    else if (event.type === 'tool' && !event.result) time.now = event;
  }
  return times;
}

/** What the turn in progress is doing, unless it waits for the person or for its sub-agents. */
function liveLine(events: AgentEvent[], runId: string, rows: AgentRow[]): LogItem | undefined {
  const requests = endedRequests(events);
  let newest: AgentEvent | undefined;
  for (let index = events.length - 1; index >= 0 && !newest; index--) {
    const event = events[index];
    if (event.runId !== runId) continue;
    if (event.type === 'done') return undefined;
    if (event.parent || event.result || event.resolved || event.delegate) continue;
    if (event.type === 'tool' || event.type === 'text' || event.role === 'user') newest = event;
  }
  const waits = events.some(
    (event) =>
      event.runId === runId &&
      (event.type === 'permission' || event.type === 'question') &&
      !requests.has(event),
  );
  if (waits) return undefined;
  const step = newest?.type === 'tool' ? newest : undefined;
  // Who it waits for is at work in the rows above.
  if (step && isSubAgentCall(step.text) && rows.some((row) => row.runId === runId && atWork(row)))
    return undefined;
  return {
    kind: 'live',
    key: `live-${runId}`,
    runId,
    ...(step && { event: step }),
    ...(newest?.at && { at: newest.at }),
  };
}

/**
 * Folds what an ended turn said, asked and handed on before its reply into one row. Its
 * errors, its notices and the sub-agents still at work stay where they are. The reply is
 * the last thing said, with what was said right before it, no step between.
 */
function foldInterim(items: LogItem[], afterStep: Set<AgentEvent>): LogItem[] {
  const said = (item: LogItem) => item.kind === 'message' && item.event.type === 'text';
  const runs = new Map<string, { first: number; reply: number; ended: boolean }>();
  items.forEach((item, index) => {
    if (!('event' in item) || !item.event || item.kind === 'live') return;
    const { event } = item;
    const run = runs.get(event.runId) ?? { first: index, reply: -1, ended: false };
    runs.set(event.runId, run);
    if (said(item)) run.reply = index;
    if (event.type === 'done') run.ended = true;
  });
  const folds = new Map<number, LogItem>();
  const gone = new Set<LogItem>();
  for (const [runId, run] of runs) {
    if (!run.ended) continue;
    let reply = run.reply;
    while (reply > run.first && said(items[reply - 1])) {
      const item = items[reply];
      if (item.kind === 'message' && afterStep.has(item.event)) break;
      reply--;
    }
    const before = items.slice(run.first, Math.max(reply, run.first)).filter((item) => {
      if (said(item)) return true;
      if (item.kind === 'request') return item.ended;
      if (item.kind === 'report') return item.event.role !== 'user';
      return item.kind === 'agents' && !item.rows.some(atWork);
    });
    const count = before.filter(said).length;
    if (!count) continue;
    for (const item of before) gone.add(item);
    folds.set(items.indexOf(before[0]), {
      kind: 'interim',
      key: `interim-${runId}`,
      count,
      items: before,
    });
  }
  return items.flatMap((item, index) => [
    ...(folds.get(index) ? [folds.get(index)!] : []),
    ...(gone.has(item) ? [] : [item]),
  ]);
}

/** The items a conversation shows. */
export function quietItems(
  events: AgentEvent[],
  activeRun?: string,
  live: readonly SubSession[] = [],
): LogItem[] {
  const own = ownAgents(events, activeRun);
  const times = handedTimes(events);
  const stepped = new Set<string>();
  const afterStep = new Set<AgentEvent>();
  let step = false;
  for (const event of events) {
    if (event.type === 'tool') {
      step = true;
      stepped.add(event.runId);
    } else if (event.type === 'text') {
      if (step) afterStep.add(event);
      step = false;
    }
  }
  const items: LogItem[] = [];
  const add = (key: string, runId: string, rows: AgentRow[]) => {
    if (!rows.length) return;
    const last = items.at(-1);
    if (last?.kind === 'agents' && last.runId === runId) last.rows.push(...rows);
    else items.push({ kind: 'agents', key: `agents-${key}`, runId, rows: [...rows], past: false });
  };
  // What a rewind replaced opens whole, its steps with it.
  for (const item of logItems(
    events.filter((event) => event.redone || !isStep(event)),
    activeRun,
    undefined,
    false,
    live,
  ))
    if (item.kind === 'steps')
      add(
        item.key,
        item.steps[0].event.runId,
        item.steps.flatMap(({ event }) => own.get(event) ?? []),
      );
    else if (item.kind === 'tasks')
      add(
        item.key,
        item.runId,
        item.tasks.map(({ id, scopeId, label, state }) => ({
          ...times.get(id),
          id,
          runId: item.runId,
          scopeId,
          label,
          state,
        })),
      );
    else if (item.kind === 'message' && item.event.type === 'done')
      items.push({ ...item, steps: stepped.has(item.event.runId) });
    else items.push(item);
  // Once all have reported and the session speaks again, its rows are one.
  let spoken = false;
  for (const item of [...items].reverse()) {
    if (item.kind === 'agents') item.past = spoken && !item.rows.some(atWork);
    else if (item.kind === 'message' && item.event.type === 'text') spoken = true;
  }
  const line =
    activeRun &&
    liveLine(
      events,
      activeRun,
      items.flatMap((item) => (item.kind === 'agents' ? item.rows : [])),
    );
  return [...foldInterim(items, afterStep), ...(line ? [line] : [])];
}

/** Everyone the conversation's runs asked, as their rows say. */
export const agentRows = (...conversation: Parameters<typeof quietItems>): AgentRow[] =>
  quietItems(...conversation)
    .flatMap((item) => (item.kind === 'interim' ? item.items : [item]))
    .flatMap((item) => (item.kind === 'agents' ? item.rows : []));

/** One sub-agent's part of a run: what it was asked, its steps, and what it reported. */
export interface AgentPart {
  brief?: string;
  steps: AgentEvent[];
  report?: string;
}
const textOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
/** A result's words: as they are, or the text parts of what a tool gave back. */
function resultText(details?: string) {
  if (!details) return undefined;
  const value = details.trimStart().startsWith('[') ? parsed(details) : undefined;
  if (!Array.isArray(value)) return textOf(details);
  return textOf(
    value
      .map((part: { text?: unknown } | null) => textOf(part?.text))
      .filter(Boolean)
      .join('\n\n'),
  );
}
function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** The part of a run that one of its rows stands for. */
export function agentPart(events: AgentEvent[], row: AgentRow): AgentPart {
  if (row.scopeId) {
    const own = events.filter((event) => event.delegate?.task === row.id);
    const report = own.find(({ delegate }) => ['reported', 'failed'].includes(delegate!.state));
    return {
      brief: textOf(own.find(({ delegate }) => delegate!.state === 'started')?.text) ?? row.label,
      steps: own.filter((event) => event.type === 'tool'),
      report: textOf(report?.text),
    };
  }
  // Antigravity starts several with one call: `antigravity:<call>#<number>`.
  const [, several, place] = /^antigravity:(.+)#(\d+)$/.exec(row.id) ?? [];
  const calls = new Set([several ?? row.id]);
  const steps: AgentEvent[] = [];
  let start: AgentEvent | undefined;
  let report: AgentEvent | undefined;
  for (const event of events) {
    if (event.runId !== row.runId || event.type !== 'tool') continue;
    if (event.parent && calls.has(event.parent)) {
      steps.push(event);
      if (event.call && isSubAgentCall(event.text)) calls.add(event.call);
    } else if (event.call === (several ?? row.id)) {
      if (event.result) report = event;
      else start ??= event;
    }
  }
  const codex = codexItem(start?.details);
  const input = (start?.details ? cutJson(start.details) : undefined) as
    { prompt?: unknown; subagents?: { initial_prompt?: unknown }[] } | undefined;
  return {
    brief: textOf(several ? input?.subagents?.[Number(place)]?.initial_prompt : input?.prompt),
    steps,
    // What Codex and Antigravity give back when one starts is no report.
    report: several || codex ? undefined : resultText(report?.details),
  };
}
