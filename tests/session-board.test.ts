import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  type SessionLive,
  type SessionRow,
} from '../src/domain/session-board';
import { mostPressing } from '../src/domain/run-state';
import type { AgentEvent, RunOutcome } from '../src/domain/types';

let count = 0;
const event = (overrides: Partial<AgentEvent>): AgentEvent => ({
  id: `id-${count++}`,
  runId: 'run',
  type: 'status',
  text: `text ${count}`,
  ...overrides,
});
const fold = (events: AgentEvent[], start?: SessionLive, now = 1) =>
  events.reduce<SessionLive | undefined>((live, item) => foldSession(live, item, now), start)!;
const row = (id: string, overrides: Partial<SessionRow> = {}): SessionRow => ({
  id,
  scopeId: 'vault',
  agent: 'claude',
  model: null,
  title: id,
  createdAt: '2026-11-20T00:00:00.000Z',
  updatedAt: '2026-11-20T00:00:00.000Z',
  linkedNote: null,
  pinned: false,
  archived: false,
  running: false,
  queued: 0,
  ...overrides,
});

/** A conversation whose last run ended, seen by this window. */
const ended = (outcome: RunOutcome, now = 1) =>
  fold(
    [event({ role: 'user', text: 'x' }), event({ type: 'done', text: '', outcome })],
    undefined,
    now,
  );

const subs = (events: AgentEvent[]) =>
  fold(events).subAgents.map((agent) => [agent.call, agent.label, agent.kind, agent.state]);

test('Each CLI’s own sub-agent tool starts a sub-agent; other calls do not', () => {
  // Claude Code 2.1.316 (`Agent`; `Task` before): the call's result ends it.
  assert.deepEqual(
    subs([
      event({
        type: 'tool',
        text: 'Task',
        call: 'toolu_1',
        details: JSON.stringify({
          description: 'Survey the notes',
          prompt: 'Read every note\nand list them',
          subagent_type: 'Explore',
        }),
      }),
    ]),
    [['toolu_1', 'Survey the notes', 'Explore', 'working']],
  );
  const agent = event({
    type: 'tool',
    text: 'Agent',
    call: 'toolu_2',
    details: JSON.stringify({ description: 'Read note.md answer', prompt: 'Read the file' }),
  });
  // Its own steps show in the parent's log, as the parent's steps.
  const step = event({
    type: 'tool',
    text: 'Read',
    call: 'toolu_3',
    details: '{"file_path":"n.md"}',
  });
  const back = event({
    type: 'tool',
    text: 'Agent の結果',
    call: 'toolu_2',
    result: true,
    details: '[]',
  });
  assert.deepEqual(subs([agent, step]), [['toolu_2', 'Read note.md answer', undefined, 'working']]);
  assert.deepEqual(subs([agent, step, back]), [
    ['toolu_2', 'Read note.md answer', undefined, 'done'],
  ]);
  // Other calls start none, nor does a result or a hand-off's step in the irori agent's log.
  assert.deepEqual(subs([event({ type: 'tool', text: 'Read', call: 'r' })]), []);
  assert.deepEqual(subs([event({ type: 'tool', text: 'Task', call: 't', result: true })]), []);
  assert.deepEqual(
    subs([
      event({
        type: 'tool',
        text: 'Task',
        call: 'toolu_4',
        delegate: { scopeId: 'v', task: 't', state: 'working' },
      }),
    ]),
    [],
  );
});

test('Codex’s sub-agent works from its started activity until its completed one', () => {
  // As codex 0.166 reports it: each activity is an item complete as it starts.
  const activity = (id: string, kind: string, result = false) =>
    event({
      type: 'tool',
      text: result ? 'subAgentActivity の結果' : 'subAgentActivity',
      call: id,
      result: result || undefined,
      details: JSON.stringify({
        type: 'subAgentActivity',
        id,
        kind,
        agentThreadId: 'thread-1',
        agentPath: '/root/read_note',
      }),
    });
  const wait = (result: boolean) =>
    event({
      type: 'tool',
      text: result ? 'collabAgentToolCall の結果' : 'collabAgentToolCall',
      call: 'wait-1',
      result: result || undefined,
      details: JSON.stringify({ type: 'collabAgentToolCall', tool: 'wait', agentsStates: {} }),
    });
  const started = [activity('call-1', 'started'), activity('call-1', 'started', true), wait(false)];
  assert.deepEqual(subs(started), [['codex:thread-1', 'read note', undefined, 'working']]);
  const done = [
    ...started,
    activity('done-1', 'completed'),
    activity('done-1', 'completed', true),
    wait(true),
  ];
  assert.deepEqual(subs(done), [['codex:thread-1', 'read note', undefined, 'done']]);
  assert.deepEqual(subs([...started, activity('stop-1', 'interrupted')]), [
    ['codex:thread-1', 'read note', undefined, 'stopped'],
  ]);

  // The earlier protocol: `spawnAgent` returns once the thread began, and a later
  // call's states say it ended. A spawn and its activity are one sub-agent.
  const collab = (call: string, value: Record<string, unknown>, result = false) =>
    event({
      type: 'tool',
      text: 'collabAgentToolCall',
      call,
      result: result || undefined,
      details: JSON.stringify({ type: 'collabAgentToolCall', ...value }),
    });
  const spawned = [
    collab('spawn-1', { tool: 'spawnAgent', prompt: 'Check links', model: 'gpt-mini' }),
    collab(
      'spawn-1',
      { tool: 'spawnAgent', status: 'completed', receiverThreadIds: ['thread-1'] },
      true,
    ),
    activity('call-1', 'started'),
  ];
  assert.deepEqual(subs(spawned), [['codex:thread-1', 'Check links', 'gpt-mini', 'working']]);
  assert.deepEqual(
    subs([
      ...spawned,
      collab('wait-2', { tool: 'wait', agentsStates: { 'thread-1': { status: 'errored' } } }, true),
    ]),
    [['codex:thread-1', 'Check links', 'gpt-mini', 'failed']],
  );
  assert.deepEqual(subs([collab('wait-3', { tool: 'wait' })]), []);
});

test('Antigravity’s launched sub-agents work until their run ends', () => {
  // As agy 1.5.12 reports `invoke_subagent`: done once launched.
  const launch = (result: boolean) =>
    event({
      type: 'tool',
      text: 'invoke_subagent',
      call: 'step-2',
      result: result || undefined,
      details: JSON.stringify({
        subagents: [
          { type_name: 'research', role: 'Note Reader', initial_prompt: 'Read note.md' },
          { type_name: 'general', initial_prompt: 'Check the links\nand report' },
        ],
      }),
    });
  const launched = [launch(false), launch(true)];
  assert.deepEqual(subs(launched), [
    ['antigravity:step-2#0', 'Note Reader', 'research', 'working'],
    ['antigravity:step-2#1', 'Check the links', 'general', 'working'],
  ]);
  assert.deepEqual(
    subs([...launched, event({ type: 'done', text: '完了', outcome: 'completed' })]).map(
      (s) => s[3],
    ),
    ['done', 'done'],
  );
});

test('A card follows its run: the request, what it asks, its sub-agents, the end of its reply; the next run starts afresh', () => {
  let live = fold([
    event({ role: 'user', text: '  Tidy the notes\nplease  ' }),
    event({ type: 'tool', text: 'Read', details: JSON.stringify({ file_path: 'a.md' }) }),
  ]);
  assert.equal(live.runId, 'run');
  // The request is kept whole, for the card's panel; when it began, as seen here.
  assert.equal(live.prompt, 'Tidy the notes\nplease');
  assert.equal(live.startedAt, 1);
  live = fold(
    [
      event({ type: 'tool', text: 'Task', call: 'c1', details: '{"description":"One"}' }),
      event({ type: 'tool', text: 'Task', call: 'c2', details: '{"description":"Two"}' }),
      event({ type: 'tool', text: 'Task result', call: 'c1', result: true, details: 'ok' }),
      event({
        type: 'permission',
        text: 'Allow Bash?',
        details: JSON.stringify({ command: 'ls -la', description: 'List' }),
        requestId: 'r1',
      }),
    ],
    live,
    2,
  );
  assert.deepEqual(
    live.subAgents.map((agent) => [agent.label, agent.state]),
    [
      ['One', 'done'],
      ['Two', 'working'],
    ],
  );
  assert.deepEqual(live.requests, ['r1']);
  // A permission's ask carries what it would do; a question's, what it asks.
  assert.equal(live.ask, 'Allow Bash?\nls -la');
  assert.equal(live.changedAt, 2);
  // A hook in the background starts a turn; the card keeps what the person asked.
  const woken = foldSession(
    live,
    event({ runId: 'woken', role: 'user', text: 'Stop hook: TESTS', hook: true }),
    3,
  );
  assert.deepEqual([woken.runId, woken.prompt], ['woken', live.prompt]);
  // "Send now" adds words to this same run while its permission is still open.
  assert.deepEqual(foldSession(live, event({ role: 'user', text: 'Also check links' }), 3), live);
  assert.equal(
    foldSession(
      live,
      event({
        type: 'question',
        text: 'Codex asks',
        requestId: 'q1',
        questions: [{ id: 'a', title: 'Which folder?' }],
      }),
      2,
    ).ask,
    'Codex asks\nWhich folder?',
  );
  live = foldSession(live, event({ type: 'status', text: '', resolved: 'r1' }), 3);
  assert.deepEqual(live.requests, []);
  assert.equal(live.ask, undefined);
  live = fold(
    [
      event({ type: 'text', id: 'reply', text: 'All ' }),
      event({ type: 'text', id: 'reply', text: 'tidy.' }),
      event({ type: 'done', text: '', outcome: 'completed' }),
    ],
    live,
    4,
  );
  assert.equal(live.reply, 'All tidy.');
  assert.equal(live.says, 'All tidy.');
  // A long reply keeps its end, from the start of a line, and for the card its beginning.
  const lines = Array.from({ length: 60 }, (_, index) => `Step ${index + 1} of the work`);
  const long = fold(
    lines.map((line) => event({ type: 'text', id: 'long', text: line + '\n' })),
    live,
    4,
  );
  assert.equal(long.reply?.trim(), lines.slice(-30).join('\n'));
  assert.equal(long.says, (lines.join('\n') + '\n').slice(0, 240));
  assert.equal(live.runId, undefined);
  assert.equal(live.outcome, 'completed');
  assert.equal(live.changedAt, 4);
  // A sub-agent still working when its run ends ended with it.
  assert.equal(live.subAgents[1].state, 'done');
  // The next run starts afresh.
  live = foldSession(live, event({ runId: 'next', role: 'user', text: 'Again' }), 5);
  assert.deepEqual(live.subAgents, []);
  assert.equal(live.outcome, undefined);
  assert.equal(live.says, undefined);
  assert.equal(live.runId, 'next');
});

test('A conversation read from the host counts only a run in progress', () => {
  const events = [
    event({ role: 'user', text: 'Old' }),
    event({ type: 'tool', text: 'Task', call: 'c', details: '{"description":"Sub"}' }),
    event({ type: 'done', text: '', outcome: 'failed' }),
  ];
  const ended = liveFromConversation({ events }, 9);
  assert.equal(ended.outcome, undefined);
  assert.equal(ended.runId, undefined);
  assert.deepEqual(ended.subAgents, []);
  const running = liveFromConversation(
    {
      events: [
        event({ runId: 'r2', role: 'user', text: 'Now' }),
        event({
          runId: 'r2',
          type: 'tool',
          text: 'Agent',
          call: 'c2',
          details: '{"prompt":"Look"}',
        }),
      ],
      activeRunId: 'r2',
      requests: [event({ runId: 'r2', type: 'question', text: 'Which?', requestId: 'q' })],
    },
    9,
  );
  assert.equal(running.runId, 'r2');
  assert.deepEqual(running.requests, ['q']);
  assert.equal(running.subAgents[0].label, 'Look');
  // Saved events carry no times: the read is not when the run began.
  assert.equal(running.startedAt, undefined);
  assert.equal(running.prompt, 'Now');
});

test('The board puts each conversation in its lane and a hand-off under its maker', () => {
  const live: Record<string, SessionLive> = {
    asking: fold([
      event({ runId: 'a', role: 'user', text: 'Tidy up' }),
      event({ runId: 'a', type: 'permission', text: 'May I?', requestId: 'p' }),
    ]),
    finished: fold(
      [
        event({ runId: 'f', role: 'user', text: 'x' }),
        event({ runId: 'f', type: 'done', text: '', outcome: 'completed' }),
      ],
      undefined,
      50,
    ),
    broke: fold(
      [
        event({ runId: 'b', role: 'user', text: 'x' }),
        event({ runId: 'b', type: 'done', text: '', outcome: 'failed' }),
      ],
      undefined,
      60,
    ),
    handed: fold([event({ runId: 'h', role: 'user', text: 'irori: the irori agent handed you' })]),
    looked: fold(
      [
        event({ runId: 'l', role: 'user', text: 'x' }),
        event({ runId: 'l', type: 'done', text: '', outcome: 'completed' }),
      ],
      undefined,
      10,
    ),
    // Its run completed, so the next instruction is on its way.
    queued: ended('completed'),
  };
  const lanes = sessionBoard({
    rows: [
      row('asking'),
      row('maker', { scopeId: 'you', running: true }),
      row('handed', { running: true, origin: 'hand-off', handedBy: 'maker' }),
      row('queued', { queued: 2 }),
      row('finished'),
      row('broke'),
      row('looked'),
      row('tab'),
      row('history'),
      // A hand-off whose maker is not listed stands on its own.
      row('orphan', { running: true, origin: 'hand-off', handedBy: 'elsewhere' }),
    ],
    live,
    open: new Set(['tab']),
    seen: { looked: 20 },
  });
  const ids = (lane: keyof typeof lanes) => lanes[lane].map((item) => item.id).sort();
  assert.deepEqual(ids('attention'), ['asking', 'broke']);
  assert.deepEqual(ids('working'), ['maker', 'orphan', 'queued']);
  assert.deepEqual(ids('done'), ['finished']);
  // Looked at after it ended, it is only open; one never opened is left out.
  assert.deepEqual(ids('open'), ['tab']);
  const maker = lanes.working.find((item) => item.id === 'maker')!;
  assert.deepEqual(
    maker.children.map((item) => [item.id, item.state, item.handOff]),
    [['handed', 'running', true]],
  );
  // A card carries what its panel shows: the ask while it waits, the model.
  const asking = lanes.attention.find((item) => item.id === 'asking')!;
  assert.equal(asking.ask, 'May I?');
  assert.equal(asking.model, null);
  assert.equal(asking.request, 'Tidy up');
  // A hand-off's card names its task, not irori's words to the vault agent.
  assert.equal(maker.children[0].request, 'handed');
  assert.equal(boardCards(lanes).length, 8);
  assert.ok(!boardCards(lanes).some((item) => item.id === 'history' || item.id === 'looked'));
});

test('A queue is held, and needs the person, unless its conversation’s last run completed', () => {
  const state = (live?: SessionLive, overrides: Partial<SessionRow> = {}) =>
    boardCards(
      sessionBoard({
        rows: [row('a', { queued: 1, ...overrides })],
        live: live ? { a: live } : {},
        open: new Set(),
        seen: {},
      }),
    )[0].state;
  // Nothing sends it after a stop, after irori started again, or when the send after a
  // completed run could not start; a failure says so itself.
  assert.equal(state(ended('cancelled')), 'paused');
  assert.equal(state(undefined), 'paused');
  assert.equal(state({ ...ended('completed'), held: true }), 'paused');
  assert.equal(state(ended('failed')), 'failed');
  assert.ok([undefined, ended('cancelled'), ended('failed')].every(queueHeld));
  // A held queue needs the person though the conversation was looked at after it stopped;
  // with the queue dealt with, a stopped run asks nothing.
  const looked = { live: { a: ended('cancelled') }, open: new Set(['a']), seen: { a: 2 } };
  const held = sessionBoard({ ...looked, rows: [row('a', { queued: 1 })] });
  assert.equal(held.attention[0]?.state, 'paused');
  assert.equal(sessionBoard({ ...looked, rows: [row('a')] }).open[0]?.state, 'idle');
  // A completed run is followed by the next instruction; a run in progress goes first.
  assert.equal(state(ended('completed')), 'queued');
  assert.ok(!queueHeld(ended('completed')));
  assert.equal(state(undefined, { running: true }), 'running');
  // The next run lets the queue go on again.
  const next = foldSession(
    { ...ended('cancelled'), held: true },
    event({ runId: 'next', role: 'user', text: 'Go on' }),
    2,
  );
  assert.equal(state(next), 'running');
  assert.equal(state(foldSession(next, event({ runId: 'next', type: 'done' }), 3)), 'queued');
});

test('A failure needs the person, seen or not and after a restart, until it runs again, is settled or is closed', () => {
  const failed = fold([
    event({ role: 'user', text: 'Update the template' }),
    event({ type: 'error', text: '  exit 1: the template is locked  ' }),
    event({ type: 'done', text: '', outcome: 'failed' }),
  ]);
  const board = (item: SessionRow, live?: SessionLive, closed: string[] = []) =>
    sessionBoard({
      rows: [item],
      live: live ? { a: live } : {},
      // On show in a column and looked at after it failed (ADR 069 D3).
      open: new Set(['a']),
      seen: { a: 2 },
      closed: new Set(closed),
    });
  // Its panel says why. After a restart only the host's row tells it (ADR 106).
  const locked = 'exit 1: the template is locked';
  for (const [name, item, live] of [
    ['ended here', row('a'), failed],
    ['ended here, with a queue', row('a', { queued: 1 }), failed],
    ['after a restart', row('a', { failed: { error: locked } }), undefined],
  ] as const) {
    const [card] = board(item, live).attention;
    assert.deepEqual([card?.state, card?.error], ['failed', locked], name);
  }
  // Run again, it works and its old error goes; ended well, the host's row asks no more.
  const again = foldSession(failed, event({ runId: 'next', role: 'user', text: 'Retry' }), 3);
  const [retried] = board(row('a'), again).working;
  assert.deepEqual([retried?.state, retried?.error], ['running', undefined]);
  const better = foldSession(again, event({ runId: 'next', type: 'done', text: '' }), 4);
  assert.equal(board(row('a', { failed: {} }), better).done[0]?.id, 'a');
  // Closed on the board, archived, or settled by a later run of the routine's step
  // (ADR 106), it asks nothing.
  const settled = row('a', { origin: 'routine', settled: true, failed: {} });
  for (const [name, lanes] of [
    ['closed', board(row('a'), failed, ['a'])],
    ['archived', board(row('a', { failed: {}, archived: true }))],
    ['settled', board(settled, failed)],
    ['settled, after a restart', board(settled)],
  ] as const)
    assert.ok(
      boardCards(lanes).every((card) => card.state === 'idle'),
      name,
    );
});

test('A card names the person’s latest request; one the person did not write names its routine or task', () => {
  const asked = event({ role: 'user', text: 'Read this week’s journal and…' });
  const heard = fold([asked]);
  // A sub-session's report starts a turn of the conversation that handed it the task.
  const reported = fold([
    asked,
    event({ type: 'done', outcome: 'completed' }),
    event({
      runId: 'report',
      role: 'user',
      text: 'Filed two notes.',
      delegate: { scopeId: 'vault', task: 'task', state: 'reported' },
    }),
  ]);
  assert.equal(reported.runId, 'report');
  const title = 'ルーティン: 週次レビュー（ステップ 1）';
  for (const [name, item, live, request] of [
    ['asked here', row('a', { request: 'Before' }), heard, 'Read this week’s journal and…'],
    ['a report', row('a', { request: 'Before' }), reported, 'Read this week’s journal and…'],
    // Read after a restart, the host's row keeps the latest one.
    ['after a restart', row('a', { title: 'First', request: 'Then this' }), undefined, 'Then this'],
    ['none kept', row('a', { title: 'First' }), undefined, 'First'],
    // The words these heard are irori's, not the person's.
    ['routine', row('a', { origin: 'routine', title }), heard, title],
    ['hand-off', row('a', { origin: 'hand-off', title: 'Tidy.' }), heard, 'Tidy.'],
  ] as const) {
    const lanes = sessionBoard({
      rows: [item],
      live: live ? { a: live } : {},
      open: new Set(['a']),
      seen: {},
    });
    assert.equal(boardCards(lanes)[0].request, request, name);
  }
});

test('A vault shows its work in hand first, and beside it a failure or a held queue of another conversation', () => {
  const asking = fold([
    event({ runId: 'a', role: 'user', text: 'Tidy' }),
    event({ runId: 'a', type: 'permission', text: 'May I?', requestId: 'p' }),
  ]);
  const working = fold([event({ runId: 'w', role: 'user', text: 'Hold' })]);
  const live: Record<string, SessionLive> = {
    asking,
    working,
    goes: ended('completed'),
    broke: ended('failed'),
    stopped: ended('cancelled'),
    early: ended('completed', 5),
    late: ended('completed', 9),
  };
  const rows: Record<string, SessionRow> = {
    asking: row('asking'),
    working: row('working', { running: true }),
    goes: row('goes', { queued: 1 }),
    broke: row('broke'),
    held: row('held', { queued: 2 }),
    stopped: row('stopped'),
    early: row('early'),
    late: row('late', { updatedAt: '2026-11-21T00:00:00.000Z' }),
    tab: row('tab'),
  };
  const owner = (ids: string[], closed: string[] = []) =>
    ownerStates(
      sessionBoard({
        rows: ids.map((id) => rows[id]),
        live,
        open: new Set(['tab']),
        seen: {},
        closed: new Set(closed),
      }),
    ).vault;
  const marks = (ids: string[], closed?: string[]) => {
    const found = owner(ids, closed);
    return [found?.conversationId, found?.state, found?.also?.state];
  };
  // Each before the next: what asks, what works, what is about to be sent, a failure,
  // a held queue, then what ended; of two alike the latest.
  const order = ['asking', 'working', 'goes', 'broke', 'held', 'late', 'stopped'];
  for (const [index, id] of order.entries())
    assert.equal(owner(order.slice(index).reverse())?.conversationId, id);
  assert.deepEqual(marks(['early', 'late']), ['late', 'done', undefined]);
  // A failure or a held queue in another conversation stays beside the first state.
  assert.deepEqual(marks(['working', 'broke']), ['working', 'running', 'failed']);
  assert.deepEqual(marks(['working', 'held']), ['working', 'running', 'paused']);
  assert.deepEqual(owner(['working', 'held'])?.also, { state: 'paused', queued: 2 });
  assert.deepEqual(marks(['asking', 'held', 'broke']), ['asking', 'waiting', 'failed']);
  assert.deepEqual(marks(['broke', 'held', 'late']), ['broke', 'failed', 'paused']);
  assert.deepEqual(marks(['held', 'late']), ['held', 'paused', undefined]);
  // Work beside work, or an ending beside it, is no second mark.
  assert.deepEqual(marks(['asking', 'working', 'late']), ['asking', 'waiting', undefined]);
  // Closed on the board, it is dealt with.
  assert.deepEqual(marks(['working', 'broke'], ['broke']), ['working', 'running', undefined]);
  // A vault with only an open, idle conversation is idle: it is not listed.
  assert.equal(owner(['tab']), undefined);
});

test('A vault’s mark is drawn again when its state, its second mark or the vaults with one change', () => {
  const running = { state: 'running', conversationId: 'a', queued: 0 } as const;
  const owners = { v: { ...running, also: { state: 'failed', queued: 0 } as const }, w: running };
  assert.ok(sameOwnerStates(owners, structuredClone(owners)));
  for (const [what, read] of Object.entries({
    state: { ...owners, w: { ...running, state: 'stopped' as const } },
    'second mark': { ...owners, v: running },
    vaults: { v: owners.v },
  }))
    assert.ok(!sameOwnerStates(owners, read), what);
});

test('One mark for several vaults says first what needs the person', () => {
  const order = ['waiting', 'failed', 'paused', 'running', 'queued', 'done', 'stopped'] as const;
  for (const [index, state] of order.entries())
    assert.equal(mostPressing(['idle', ...order.slice(index).reverse()]), state);
  assert.equal(mostPressing([]), 'idle');
});

test('A conversation and its hand-offs stand together where the work is, and are counted there', () => {
  // The irori agent's conversation ended; one of its hand-offs ended too, one works.
  const rows = [
    row('maker', { scopeId: 'you' }),
    row('finished', { origin: 'hand-off', handedBy: 'maker' }),
    row('working', { running: true, origin: 'hand-off', handedBy: 'maker' }),
    row('own'),
  ];
  const live: Record<string, SessionLive> = {
    maker: ended('completed'),
    finished: ended('completed'),
    own: ended('completed'),
  };
  const board = (open: string[], seen: Record<string, number> = {}) =>
    sessionBoard({ rows, live, open: new Set(open), seen });
  const standing = (lanes: ReturnType<typeof board>) =>
    Object.fromEntries(
      sessionLanes.map((lane) => [
        lane,
        [lanes[lane].map((item) => item.id), laneCount(lanes, lane, lane)],
      ]),
    );
  assert.deepEqual(standing(board([])), {
    attention: [[], 0],
    working: [['maker'], 1],
    done: [['own'], 1],
    open: [[], 0],
  });
  // Looked at, the maker is only open; its family still stands with the work.
  assert.deepEqual(standing(board(['maker'], { maker: 2 })).working, [['maker'], 1]);
  // Every card is still counted once by its own state, for the status bar.
  assert.equal(laneCount(board([]), 'done'), 3);
  assert.equal(laneCount(board([]), 'working'), 1);
  // What needs the person goes before what works.
  live.working = fold([event({ type: 'question', requestId: 'q' })]);
  rows.push(row('more', { running: true, origin: 'hand-off', handedBy: 'maker' }));
  assert.deepEqual(standing(board([])), {
    attention: [['maker'], 1],
    working: [[], 0],
    done: [['own'], 1],
    open: [[], 0],
  });
  // Until the answer: then it stands with the work again.
  const asking = live.working;
  live.working = foldSession(asking, event({ resolved: 'q' }), 2);
  assert.deepEqual(standing(board([])).working, [['maker'], 2]);
  live.working = asking;
  // The one that made it may work on itself, and still counts as working.
  rows[0] = row('maker', { scopeId: 'you', running: true });
  delete live.maker;
  assert.deepEqual(standing(board([])).attention, [['maker'], 1]);
  assert.equal(laneCount(board([]), 'working'), 2);
  rows[0] = row('maker', { scopeId: 'you' });
  live.maker = ended('completed');
  // Nothing at work or waiting: the family stands where the one that made it does.
  live.working = ended('cancelled');
  live.more = ended('completed');
  rows.splice(2, 1, row('working', { origin: 'hand-off', handedBy: 'maker' }));
  rows.splice(4, 1, row('more', { origin: 'hand-off', handedBy: 'maker' }));
  assert.deepEqual(standing(board([])).done, [['maker', 'own'], 5]);

  // A hand-off with an instruction on its way shows the one that made it, though that one
  // is neither open nor doing anything.
  const idle = sessionBoard({
    rows: [
      row('maker', { scopeId: 'you' }),
      row('handed', { queued: 1, origin: 'hand-off', handedBy: 'maker' }),
    ],
    live: { handed: ended('completed') },
    open: new Set(),
    seen: {},
  });
  assert.deepEqual(
    idle.working.map((item) => [item.id, item.children.map((child) => child.state)]),
    [['maker', ['queued']]],
  );
});

test('A conversation closed on the board shows in no lane, whatever its state', () => {
  const live: Record<string, SessionLive> = {
    stopping: fold([event({ runId: 's', role: 'user', text: 'Long job' })]),
    ended: fold([
      event({ runId: 'e', role: 'user', text: 'x' }),
      event({ runId: 'e', type: 'done', text: '', outcome: 'cancelled' }),
    ]),
  };
  const lanes = sessionBoard({
    rows: [
      row('stopping', { running: true }),
      row('ended'),
      row('tab'),
      row('maker', { scopeId: 'you' }),
      row('handed', { running: true, origin: 'hand-off', handedBy: 'maker' }),
      row('kept', { queued: 1 }),
    ],
    live,
    open: new Set(['tab', 'maker']),
    seen: {},
    closed: new Set(['stopping', 'ended', 'tab', 'maker', 'kept']),
  });
  // A hand-off still at work stands on its own once the conversation that made it is closed.
  assert.deepEqual(
    boardCards(lanes).map((item) => item.id),
    ['handed'],
  );
  assert.deepEqual(
    lanes.working.map((item) => [item.id, item.children.length]),
    [['handed', 0]],
  );
});

test('A run a rewind replaced is no news of its conversation', () => {
  const old = fold([
    event({ role: 'user', text: 'old', redone: true }),
    event({ type: 'error', text: 'broke', redone: true }),
    event({ type: 'done', text: '', outcome: 'failed', redone: true }),
  ]);
  assert.equal(old.prompt, undefined);
  assert.equal(old.outcome, undefined);
  assert.equal(old.error, undefined);
});
