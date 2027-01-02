import type { AgentEvent, AgentId, RunOutcome } from './types';
import type { ConversationSummary } from './conversation';
import { cutJson, eventTarget } from './event-target';
import { clipStart, lastLines } from './clip-text';
import { t } from './i18n';
import { vaultRunStates, type RunState } from './run-state';

/**
 * The session board (ADR 069): every conversation of the workspace that runs,
 * waits, has just ended or is open in a column, as a small card in a lane, with
 * the work it handed on as cards of their own beneath it.
 */

/** A sub-agent a CLI started inside a run with its own tool, as the run's log tells it. */
export interface SubAgent {
  /** The tool call that started it. */
  call: string;
  /** What it was asked, in one line. */
  label: string;
  /** The kind of agent, as the CLI names it (`Explore`, `worker`). */
  kind?: string;
  state: 'working' | 'done' | 'failed' | 'stopped';
}

/** What this device has seen of one conversation's runs, from their events. */
export interface SessionLive {
  /** The run in progress; absent once it ended. */
  runId?: string;
  /** Requests the run waits on: permissions and questions, by id. */
  requests: string[];
  /** The person's instruction that started the run. */
  prompt?: string;
  /** When this device saw the run begin; absent for a run it read already going. */
  startedAt?: number;
  /** The end of the newest reply, cut where a line (or else a word) starts. */
  reply?: string;
  replyId?: string;
  /** The beginning of the newest reply: what the agent says it is at, or how it ended. */
  says?: string;
  /** What the latest open request asks: its questions, or the permission and what it is for. */
  ask?: string;
  /** The run's latest error, which says why a failed run failed. */
  error?: string;
  /** How the last run ended; absent while one runs or before any ended. */
  outcome?: RunOutcome;
  /** The next queued instruction was to follow that run and could not start. */
  held?: boolean;
  /** When its lane last changed: a run began or ended, a request opened or closed. */
  changedAt: number;
  subAgents: SubAgent[];
}

/**
 * The tools that start a CLI's own sub-agent and return when it finished, by the
 * name each CLI reports. The call's result ends the sub-agent.
 */
const subAgentTools = new Set([
  // Claude Code
  'Task',
  'Agent',
]);
/**
 * Codex reports a sub-agent it started as a `subAgentActivity` item (0.166):
 * `started`, then `completed` or `interrupted` as an item of its own, both for
 * the sub-agent's thread. An earlier protocol reports a `collabAgentToolCall`
 * whose `spawnAgent` returns once the sub-agent began; its result names the
 * thread, and a later call's `agentsStates` says when that thread ended.
 */
const codexActivity = 'subAgentActivity';
const codexCollab = 'collabAgentToolCall';
const codexThread = (thread: string) => `codex:${thread}`;
const codexEnd: Record<string, SubAgent['state'] | undefined> = {
  completed: 'done',
  shutdown: 'done',
  interrupted: 'stopped',
  notFound: 'stopped',
  errored: 'failed',
};
/**
 * Antigravity's `invoke_subagent` step names the sub-agents it launches
 * (`subagents`: `type_name`, `role`, `initial_prompt`) and is done once they
 * were launched (1.5.12): what they report comes back later as a message of the
 * conversation, naming none of them. They are working until their run ends.
 */
const antigravityTool = 'invoke_subagent';

function firstLine(value: unknown, limit = 120) {
  if (typeof value !== 'string') return undefined;
  const line = value
    .split('\n')
    .map((part) => part.trim())
    .find(Boolean);
  return line ? clipStart(line, limit) : undefined;
}
function inputOf(details?: string): Record<string, unknown> {
  // A long assignment reaches a view cut short. Details that are not JSON say nothing of it.
  const value = details ? cutJson(details) : undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  // Claude Code's call is its input; others wrap it as `input` or `args`.
  for (const key of ['input', 'args'])
    if (record[key] && typeof record[key] === 'object' && !Array.isArray(record[key]))
      return record[key] as Record<string, unknown>;
  return record;
}
const objects = (value: unknown) =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          !!item && typeof item === 'object' && !Array.isArray(item),
      )
    : [];

/** Adds a sub-agent unless one with its call is there already. */
function add(agents: SubAgent[], agent: Omit<SubAgent, 'state'>): SubAgent[] {
  return agents.some((item) => item.call === agent.call)
    ? agents
    : [...agents, { ...agent, state: 'working' }];
}
/** Ends a working sub-agent. */
function end(agents: SubAgent[], call: string, state: SubAgent['state']): SubAgent[] {
  return agents.some((agent) => agent.call === call && agent.state === 'working')
    ? agents.map((agent) =>
        agent.call === call && agent.state === 'working' ? { ...agent, state } : agent,
      )
    : agents;
}

/**
 * A run's sub-agents after one more of its tool events, or undefined when the
 * event says nothing of a sub-agent and is an ordinary step.
 */
export function foldSubAgents(agents: SubAgent[], event: AgentEvent): SubAgent[] | undefined {
  // A hand-off's steps, shown in the irori agent's log, belong to the vault's own conversation,
  // and a sub-agent's own steps to that sub-agent, those of one it started in turn included.
  if (event.type !== 'tool' || event.delegate || event.parent) return undefined;
  const input = inputOf(event.details);
  if (input.type === codexActivity) {
    const thread = typeof input.agentThreadId === 'string' ? input.agentThreadId : undefined;
    // An activity item is complete as it starts; its result says nothing more.
    if (!thread || event.result) return agents;
    const call = codexThread(thread);
    if (input.kind === 'started') {
      const name = typeof input.agentPath === 'string' ? input.agentPath.split('/').pop() : '';
      return add(agents, { call, label: (name ?? '').replace(/_/g, ' ') });
    }
    const state = codexEnd[String(input.kind)];
    return state ? end(agents, call, state) : agents;
  }
  if (input.type === codexCollab) {
    if (!event.result) {
      if (input.tool !== 'spawnAgent' || !event.call) return agents;
      return add(agents, {
        call: event.call,
        label: firstLine(input.prompt) ?? '',
        ...(firstLine(input.model) && { kind: firstLine(input.model) }),
      });
    }
    let next = agents;
    if (input.tool === 'spawnAgent' && event.call) {
      const thread = (Array.isArray(input.receiverThreadIds) ? input.receiverThreadIds : []).find(
        (id): id is string => typeof id === 'string',
      );
      if (input.status === 'failed') next = end(next, event.call, 'failed');
      else if (thread)
        next = next.some((agent) => agent.call === codexThread(thread))
          ? next.filter((agent) => agent.call !== event.call)
          : next.map((agent) =>
              agent.call === event.call ? { ...agent, call: codexThread(thread) } : agent,
            );
    }
    const states = input.agentsStates;
    if (states && typeof states === 'object')
      for (const [thread, value] of Object.entries(states)) {
        const state = codexEnd[String((value as { status?: unknown } | null)?.status)];
        if (state) next = end(next, codexThread(thread), state);
      }
    return next;
  }
  if (event.text === antigravityTool) {
    if (event.result || !event.call) return agents;
    let next = agents;
    objects(input.subagents).forEach((agent, index) => {
      const kind = firstLine(agent.type_name);
      next = add(next, {
        call: `antigravity:${event.call}#${index}`,
        label: firstLine(agent.role) ?? firstLine(agent.initial_prompt) ?? kind ?? '',
        ...(kind && { kind }),
      });
    });
    return next;
  }
  if (event.result) {
    if (!event.call || !agents.some((agent) => agent.call === event.call)) return undefined;
    return end(
      agents,
      event.call,
      event.outcome === 'cancelled'
        ? 'stopped'
        : event.outcome === 'failed' || input.status === 'failed' || input.is_error === true
          ? 'failed'
          : 'done',
    );
  }
  if (!event.call || !subAgentTools.has(event.text)) return undefined;
  const kind =
    firstLine(input.subagent_type) ?? firstLine(input.agent_type) ?? firstLine(input.agent);
  const label =
    firstLine(input.description) ??
    firstLine(input.prompt) ??
    firstLine(input.task) ??
    firstLine(input.goal) ??
    kind ??
    '';
  return add(agents, { call: event.call, label, ...(kind && { kind }) });
}

const replyLimit = 600;
const saysLimit = 240;
const textLimit = 4000;
const clip = (text: string, limit: number) =>
  text.length > limit ? `${clipStart(text, limit)}…` : text;

/** One conversation's state after one more of its events. */
export function foldSession(
  live: SessionLive | undefined,
  event: AgentEvent,
  now: number,
): SessionLive {
  const base: SessionLive = live ?? { requests: [], changedAt: now, subAgents: [] };
  // A run a rewind replaced is history on show, not news of the conversation.
  if (event.redone) return base;
  if (event.role === 'user') {
    // "Send now" steers the same run, including any pending requests.
    if (event.runId === base.runId) return base;
    return {
      runId: event.runId,
      requests: [],
      // A sub-session's report or a hook starts a turn; what the person asked stays the card's words.
      prompt: event.delegate || event.hook ? base.prompt : clip(event.text.trim(), textLimit),
      startedAt: now,
      changedAt: now,
      subAgents: [],
    };
  }
  if (event.resolved) {
    if (!base.requests.includes(event.resolved)) return base;
    const requests = base.requests.filter((id) => id !== event.resolved);
    return { ...base, requests, ...(!requests.length && { ask: undefined }), changedAt: now };
  }
  if (event.type === 'done') {
    const end: SubAgent['state'] = event.outcome === 'completed' ? 'done' : 'stopped';
    return {
      ...base,
      runId: undefined,
      requests: [],
      ask: undefined,
      outcome: event.outcome ?? 'completed',
      changedAt: now,
      subAgents: base.subAgents.map((agent) =>
        agent.state === 'working' ? { ...agent, state: end } : agent,
      ),
    };
  }
  // Any other event of a run says it runs; one that ended no longer does.
  const running: SessionLive =
    base.runId === event.runId
      ? base
      : {
          ...base,
          runId: event.runId,
          outcome: undefined,
          held: undefined,
          error: undefined,
          changedAt: now,
        };
  if (event.type === 'permission' || event.type === 'question') {
    const id = event.requestId ?? `${event.runId}:${event.text}`;
    if (running.requests.includes(id)) return running;
    return {
      ...running,
      requests: [...running.requests, id],
      ask: clip(
        [
          event.text,
          // A question's own words, or the file or command a permission is for.
          ...(event.questions?.length
            ? event.questions.map((question) => question.title)
            : [event.target ?? eventTarget(event.details)]),
        ]
          .map((part) => part.trim())
          .filter(Boolean)
          .join('\n'),
        1000,
      ),
      changedAt: now,
    };
  }
  // The irori agent's log follows a hand-off's steps; the vault's own card shows them.
  if (event.delegate) return running;
  if (event.type === 'tool') {
    const subAgents = foldSubAgents(running.subAgents, event);
    return subAgents && subAgents !== running.subAgents ? { ...running, subAgents } : running;
  }
  if (event.type === 'text') {
    const reply =
      (running.replyId === event.id && event.id ? (running.reply ?? '') : '') + event.text;
    const goesOn = running.replyId === event.id && !!event.id;
    return {
      ...running,
      reply: lastLines(reply, replyLimit),
      replyId: event.id,
      says: ((goesOn && running.says) || '').concat(event.text).slice(0, saysLimit),
    };
  }
  if (event.type === 'error' && event.text.trim())
    return { ...running, error: clip(event.text.trim(), 1000) };
  return running;
}

/**
 * A conversation's state as read from the host: its saved events with the
 * requests its run waits on now. Only a run in progress counts; a run that ended
 * before this read is no news.
 */
export function liveFromConversation(
  conversation: {
    events: AgentEvent[];
    requests?: AgentEvent[];
    activeRunId?: string;
  },
  now: number,
): SessionLive {
  let live: SessionLive = { requests: [], changedAt: now, subAgents: [] };
  for (const event of conversation.events) live = foldSession(live, event, now);
  if (!conversation.activeRunId)
    return {
      ...live,
      runId: undefined,
      requests: [],
      ask: undefined,
      outcome: undefined,
      subAgents: [],
    };
  // Its saved events carry no times: when it began is not known here.
  live = {
    ...live,
    runId: conversation.activeRunId,
    requests: [],
    ask: undefined,
    startedAt: undefined,
  };
  for (const request of conversation.requests ?? []) live = foldSession(live, request, now);
  return live;
}

/** The lanes of the board, in the order they show. */
export const sessionLanes = ['attention', 'working', 'done', 'open'] as const;
export type SessionLane = (typeof sessionLanes)[number];
/**
 * The lanes of irori mode's column of sessions, in the order they show (ADR 113 decision 6):
 * what waits for the person, what ended and was not looked at yet, and the work in hand. A
 * conversation that is only open has its tab. Proposals will stand above the work in hand.
 */
export const columnLanes: readonly SessionLane[] = ['attention', 'done', 'working'];

/** A lane's name, which the status bar's counts share. */
export function sessionLaneWords(lane: SessionLane) {
  switch (lane) {
    case 'attention':
      return t('要対応', 'Needs you');
    case 'working':
      return t('実行中', 'Working');
    case 'done':
      return t('完了', 'Done');
    case 'open':
      return t('開いている', 'Open');
  }
}

/** What a card's dot says. */
export type SessionState = RunState;

/** A conversation as the board lists it: its row, with whose it is. */
export type SessionRow = ConversationSummary & { scopeId: string };

export interface SessionCard {
  id: string;
  scopeId: string;
  agent: AgentId;
  title: string;
  state: SessionState;
  lane: SessionLane;
  queued: number;
  /**
   * What was asked: the person's request of the run on show, a hand-off's task
   * (its first message also carries irori's words to the vault agent), or the
   * routine and step a routine's conversation runs (its prompt is the routine's).
   */
  request: string;
  /** The model chosen for it; null for the CLI's own default. */
  model: string | null;
  /** When the run on show began, as this device saw it. */
  startedAt?: number;
  /** The end of its newest reply. */
  reply?: string;
  /** The beginning of its newest reply, which the card shows under its state. */
  says?: string;
  /** What the request it waits on asks. */
  ask?: string;
  /** Why its last run failed. */
  error?: string;
  /** Work the irori agent handed to a vault from it. */
  handOff: boolean;
  /** When its lane last changed, for ordering. */
  changedAt: number;
  /** Hand-offs this conversation made, as cards of their own. */
  children: SessionCard[];
  subAgents: SubAgent[];
}

export interface BoardInput {
  rows: SessionRow[];
  live: Record<string, SessionLive>;
  /** Conversations open as a tab or on show in a column. */
  open: ReadonlySet<string>;
  /** When the person last looked at each conversation: an ended run after that is news. */
  seen: Record<string, number>;
  /**
   * Conversations the person closed on the board: none shows, whatever its
   * state, until it is opened again or a new run of it begins.
   */
  closed?: ReadonlySet<string>;
}

/**
 * Whether the queue of a conversation with no run under way is held: nothing sends it
 * until the person does (ADR 020 D2). Its last run was stopped or failed, or none has
 * run since irori started. Only a run that completed is followed by the next instruction.
 */
export const queueHeld = (live?: SessionLive) => live?.outcome !== 'completed' || !!live.held;

/** The state a conversation is shown in: the host's row, and what this device saw of its runs. */
export function stateOf(
  row: SessionRow,
  live: SessionLive | undefined,
  seen: number | undefined,
): SessionState {
  if (live?.requests.length) return 'waiting';
  // The host's row may be read before this device saw the run begin or end.
  const running = live ? !!live.runId : row.running;
  if (running) return 'running';
  // A failure needs the person until the conversation runs again or is closed,
  // seen or not (ADR 069 D3); only an ending that went as asked is news once. After
  // a restart the host's row tells it (ADR 106).
  // One a later run of the same routine step settled is done with.
  const failed = live?.outcome === 'failed' || (!live?.outcome && !!row.failed && !row.archived);
  if (failed && !row.settled) return 'failed';
  if (row.queued) return queueHeld(live) ? 'paused' : 'queued';
  const news = !row.settled && !!live?.outcome && (seen === undefined || seen < live.changedAt);
  if (news) return live.outcome === 'completed' ? 'done' : 'stopped';
  return 'idle';
}
const laneOf: Record<SessionState, SessionLane> = {
  waiting: 'attention',
  failed: 'attention',
  paused: 'attention',
  running: 'working',
  queued: 'working',
  done: 'done',
  stopped: 'done',
  idle: 'open',
};

function card(row: SessionRow, input: BoardInput): SessionCard {
  const live = input.live[row.id];
  const state = stateOf(row, live, input.seen[row.id]);
  return {
    id: row.id,
    scopeId: row.scopeId,
    agent: row.agent,
    title: row.title,
    state,
    lane: laneOf[state],
    queued: row.queued,
    request: (!row.origin && (live?.prompt || row.request)) || row.title,
    model: row.model,
    ...(live?.startedAt && { startedAt: live.startedAt }),
    ...(live?.reply && { reply: live.reply }),
    ...(live?.says && { says: live.says }),
    ...(state === 'waiting' && live?.ask && { ask: live.ask }),
    ...(state === 'failed' && {
      error: live?.outcome ? live.error : (live?.error ?? row.failed?.error),
    }),
    handOff: row.origin === 'hand-off',
    changedAt: Math.max(live?.changedAt ?? 0, Date.parse(row.updatedAt) || 0),
    children: [],
    subAgents: live?.subAgents ?? [],
  };
}

/**
 * The lane a card stands in with its hand-offs: among those that need the person when
 * any of them does, else among those at work while any of them is, else its own.
 */
function standsIn(item: SessionCard): SessionLane {
  const family = [item.lane, ...item.children.map(standsIn)];
  return (['attention', 'working'] as const).find((lane) => family.includes(lane)) ?? item.lane;
}

/**
 * The board's lanes: each card once, a hand-off under the conversation that
 * made it, newest change first. A conversation shows while it runs, waits, has
 * a queue, ended since the person last looked at it, or is open in a column; a
 * hand-off that shows brings the conversation that made it. One the person
 * closed on the board does not show.
 */
export function sessionBoard(input: BoardInput): Record<SessionLane, SessionCard[]> {
  const cards = new Map(input.rows.map((row) => [row.id, card(row, input)]));
  const parentOf = new Map<string, string>();
  for (const row of input.rows)
    if (row.handedBy && row.handedBy !== row.id && cards.has(row.handedBy))
      parentOf.set(row.id, row.handedBy);
  const closed = (id: string) => !!input.closed?.has(id);
  const shows = (item: SessionCard) =>
    !closed(item.id) && (item.state !== 'idle' || input.open.has(item.id));
  const shown = new Set<string>();
  for (const item of cards.values()) {
    if (!shows(item)) continue;
    shown.add(item.id);
    const parent = parentOf.get(item.id);
    if (parent && !closed(parent)) shown.add(parent);
  }
  const lanes = Object.fromEntries(sessionLanes.map((lane) => [lane, []])) as unknown as Record<
    SessionLane,
    SessionCard[]
  >;
  const newest = (a: SessionCard, b: SessionCard) => b.changedAt - a.changedAt;
  const roots: SessionCard[] = [];
  for (const id of shown) {
    const item = cards.get(id)!;
    // A hand-off whose maker was closed stands in its own lane.
    const parent = parentOf.get(id);
    if (parent && shown.has(parent)) cards.get(parent)!.children.push(item);
    else roots.push(item);
  }
  // The family stands together; each card keeps its own lane, which the counts read.
  for (const item of roots) lanes[standsIn(item)].push(item);
  for (const item of cards.values()) item.children.sort(newest);
  for (const lane of sessionLanes) lanes[lane].sort(newest);
  return lanes;
}

/** Every card of the board or one lane, hand-offs included, as one list. */
export function boardCards(lanes: Record<SessionLane, SessionCard[]>, only?: SessionLane) {
  const all: SessionCard[] = [];
  const walk = (items: SessionCard[]) => {
    for (const item of items) {
      all.push(item);
      walk(item.children);
    }
  };
  for (const lane of only ? [only] : sessionLanes) walk(lanes[lane]);
  return all;
}

/**
 * How many cards of the board are in a lane by their own state, hand-offs included:
 * a finished hand-off under a running conversation counts as done, not running. A
 * lane's heading counts only those that stand under it (`under`), the status bar all.
 */
export function laneCount(
  lanes: Record<SessionLane, SessionCard[]>,
  lane: SessionLane,
  under?: SessionLane,
) {
  return boardCards(lanes, under).filter((item) => item.lane === lane).length;
}

/** A state on show, with how many instructions wait in the conversation that gives it. */
export interface StateMark {
  state: SessionState;
  queued: number;
}

/** An owner's state on the board, and the conversation that gives it. */
export interface OwnerState extends StateMark {
  conversationId: string;
  /** What another of its conversations left for the person: a failure, or a held queue. */
  also?: StateMark;
}

/**
 * Each owner's state as its cards on the board have it: the work in hand before what
 * has ended (`vaultRunStates`), and of two alike the latest to change. So a vault reads
 * the same on the rail as its conversations do on the board. A failure or a held queue
 * behind that state stands beside it, until its conversation runs again or is closed. An
 * owner whose cards are all idle, or who has none, is idle and absent here.
 */
export function ownerStates(lanes: Record<SessionLane, SessionCard[]>) {
  const owners = new Map<string, SessionCard[]>();
  for (const item of boardCards(lanes))
    if (item.state !== 'idle')
      owners.set(item.scopeId, [...(owners.get(item.scopeId) ?? []), item]);
  const rank = (item: SessionCard) => vaultRunStates.indexOf(item.state);
  return Object.fromEntries(
    [...owners].map(([scopeId, cards]): [string, OwnerState] => {
      const [first] = cards.sort((a, b) => rank(a) - rank(b) || b.changedAt - a.changedAt);
      const left = cards.find(
        ({ state }) => (state === 'failed' || state === 'paused') && state !== first.state,
      );
      return [
        scopeId,
        {
          state: first.state,
          conversationId: first.id,
          queued: first.queued,
          ...(left && { also: { state: left.state, queued: left.queued } }),
        },
      ];
    }),
  );
}

/** Whether two readings of the owners' states say the same. */
export function sameOwnerStates(a: Record<string, OwnerState>, b: Record<string, OwnerState>) {
  const keys = Object.keys(a);
  const same = (one?: StateMark, other?: StateMark) =>
    one?.state === other?.state && one?.queued === other?.queued;
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        same(a[key], b[key]) &&
        same(a[key].also, b[key].also) &&
        a[key].conversationId === b[key].conversationId,
    )
  );
}
