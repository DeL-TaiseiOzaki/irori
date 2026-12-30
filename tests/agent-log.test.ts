import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  endedRequests,
  eventTarget,
  logItems,
  requestEnded,
  runTasks,
} from '../src/domain/agent-log';
import { askedTarget } from '../src/domain/event-target';
import type { AgentEvent } from '../src/domain/types';

let count = 0;
const event = (overrides: Partial<AgentEvent>): AgentEvent => ({
  id: `id-${count++}`,
  runId: 'run',
  type: 'status',
  text: `text ${count}`,
  ...overrides,
});

test('a request is over for the same reasons as before, found in one pass', () => {
  const events = [
    event({ type: 'permission', requestId: 'p1' }),
    event({ type: 'permission', requestId: 'p2' }),
    event({ type: 'question', requestId: 'q1', runId: 'other' }),
    event({ type: 'status', resolved: 'p1' }),
    // Another run's answer says nothing about this run's request.
    event({ type: 'status', resolved: 'p2', runId: 'other' }),
    event({ type: 'done', runId: 'other' }),
    event({ type: 'permission', requestId: 'p3' }),
    event({ type: 'permission', requestId: 'p4', runId: 'later' }),
    event({ type: 'done', runId: 'later' }),
  ];
  const ended = endedRequests(events);
  for (const [index, item] of events.entries())
    if (item.type === 'permission' || item.type === 'question')
      assert.equal(ended.has(item), requestEnded(events, index), item.requestId);
  assert.deepEqual(
    events.filter((item) => ended.has(item)).map((item) => item.requestId),
    ['p1', 'q1', 'p4'],
  );
});

test('the log keys items by their events, so a sliding window keeps them', () => {
  const user = event({ role: 'user', text: 'Please' });
  const tool = event({ type: 'tool', call: 'c1', text: 'Read' });
  const result = event({ type: 'tool', call: 'c1', result: true, details: 'done' });
  const reply = event({ type: 'text', text: 'Reply' });
  const request = event({ type: 'permission', requestId: 'p1' });
  const done = event({ type: 'done', outcome: 'completed' });
  const events = [user, tool, result, reply, request, done];
  const items = logItems(events, 'run');
  assert.deepEqual(
    items.map((item) => item.kind),
    ['user', 'label', 'steps', 'message', 'request', 'message'],
  );
  const steps = items[2];
  assert.equal(steps.kind, 'steps');
  if (steps.kind !== 'steps') return;
  // The call's result joins its step rather than making one of its own.
  assert.equal(steps.steps.length, 1);
  assert.equal(steps.steps[0].result, result);
  assert.equal(steps.key, `steps-${steps.steps[0].key}`);
  const requestItem = items[4];
  assert.equal(requestItem.kind, 'request');
  if (requestItem.kind === 'request') assert.equal(requestItem.ended, true);

  // Without the oldest event the remaining items keep their keys.
  const slid = logItems(events.slice(1), 'run');
  assert.deepEqual(
    slid.map((item) => item.key),
    items.slice(1).map((item) => item.key),
  );
  // Closed or open, a group of steps keeps its key: the same whether more events follow.
  const open = logItems([user, tool, result], 'run');
  assert.equal(open.at(-1)!.key, steps.key);
});

test('a group of steps keeps its key after its first step leaves the window', () => {
  const steps = Array.from({ length: 4 }, (_, n) =>
    event({ type: 'tool', text: `step ${n}`, call: `c${n}` }),
  );
  const events = [event({ role: 'user' }), ...steps, event({ type: 'text', text: 'Reply' })];
  const groups = new Map<string, string>();
  const before = logItems(events, undefined, groups).find((item) => item.kind === 'steps')!;
  // The window slid past the user message and the first two steps.
  const after = logItems(events.slice(3), undefined, groups).find((item) => item.kind === 'steps')!;
  assert.equal(after.key, before.key);
  assert.ok(after.kind === 'steps' && after.steps.length === 2);
  // The map names the steps shown now and no others.
  assert.deepEqual([...groups.keys()].length, 2);
  // Without a memory, a group is named by its first step.
  assert.notEqual(logItems(events.slice(3)).find((item) => item.kind === 'steps')!.key, before.key);
});

test('a resolved event shows nowhere, and a repeated id still gets a key of its own', () => {
  const twin = { id: 'same', runId: 'run', type: 'status' as const, text: 'a' };
  const items = logItems([
    twin,
    { ...twin, text: 'b' },
    event({ type: 'status', resolved: 'p1', text: '' }),
  ]);
  assert.equal(items.length, 2);
  assert.notEqual(items[0].key, items[1].key);
});

test("a run's hand-offs are listed once with their state", () => {
  const started = event({
    text: 'Summarise',
    delegate: { scopeId: 'brain-a', task: 'task-1', state: 'started' },
  });
  const asking = event({
    type: 'permission',
    requestId: 'p1',
    delegate: { scopeId: 'brain-a', task: 'task-1', state: 'working' },
  });
  const events = [event({ role: 'user' }), started, asking];
  const items = logItems(events, 'run');
  const tasks = items.find((item) => item.kind === 'tasks');
  assert.ok(tasks && tasks.kind === 'tasks');
  assert.deepEqual(tasks.tasks, [
    { id: 'task-1', scopeId: 'brain-a', label: 'Summarise', state: 'waiting' },
  ]);
  assert.equal(items.filter((item) => item.kind === 'tasks').length, 1);
  // Once the run is over, work still open is stopped.
  assert.equal(runTasks(events, 'run', false)[0].state, 'stopped');
  const reported = [
    ...events,
    event({ delegate: { scopeId: 'brain-a', task: 'task-1', state: 'reported' } }),
  ];
  assert.equal(runTasks(reported, 'run', true)[0].state, 'reported');
  // One the person stopped is stopped, not failed.
  const stopped = [
    ...events,
    event({ delegate: { scopeId: 'brain-a', task: 'task-1', state: 'stopped' } }),
  ];
  assert.equal(runTasks(stopped, 'run', true)[0].state, 'stopped');
});

test('a sub-session outlives the turn that handed it, and its report reads as the vault agent’s (ADR 114)', () => {
  const delegate = { scopeId: 'brain-a', task: 'task-1' };
  const asked = event({ role: 'user', text: 'Please' });
  const started = event({ text: 'Summarise', delegate: { ...delegate, state: 'started' } });
  const done = event({ type: 'done', outcome: 'completed' });
  const turn = [asked, started, done];
  const live = (state: 'working' | 'waiting' | 'reported') => [
    { ...delegate, label: 'Summarise', state },
  ];
  // The turn ended: the task is at work as long as the host says its sub-session is.
  assert.equal(runTasks(turn, 'run', false, undefined, live('working'))[0].state, 'working');
  assert.equal(runTasks(turn, 'run', false, undefined, live('waiting'))[0].state, 'waiting');
  // It ended and its report waits for the conversation's agent.
  assert.equal(runTasks(turn, 'run', false, undefined, live('reported'))[0].state, 'reported');
  // Nothing of it is at work any more (irori was restarted): it stopped.
  assert.equal(runTasks(turn, 'run', false)[0].state, 'stopped');
  // The report begins a later turn, and says how the task of the earlier one ended.
  const report = event({
    runId: 'later',
    role: 'user',
    text: 'Summary.',
    preamble: 'irori: the report of A.\n\n',
    delegate: { ...delegate, state: 'reported' },
  });
  const reply = event({ runId: 'later', type: 'text', text: 'Read it.' });
  const events = [...turn, report, reply];
  assert.equal(runTasks(events, 'run', false)[0].state, 'reported');
  const items = logItems(events, 'later');
  assert.deepEqual(
    items.map((item) => item.kind),
    ['user', 'tasks', 'message', 'report', 'label', 'message'],
  );
  const shown = items.find((item) => item.kind === 'report');
  assert.ok(shown && shown.kind === 'report');
  assert.equal(shown.event, report);
  const tasks = items.find((item) => item.kind === 'tasks');
  assert.ok(tasks && tasks.kind === 'tasks');
  assert.equal(tasks.tasks[0].state, 'reported');
  // A sub-session stopped with a later turn is stopped in the list of the turn that handed it.
  const stoppedLater = [
    ...turn,
    event({ runId: 'later', role: 'user', text: 'Stop' }),
    event({ runId: 'later', delegate: { ...delegate, state: 'stopped' } }),
  ];
  assert.equal(runTasks(stoppedLater, 'run', false, undefined, [])[0].state, 'stopped');
  assert.equal(runTasks(stoppedLater, 'later', true).length, 0);
});

test('the target of a step is read from its details', () => {
  assert.equal(eventTarget(JSON.stringify({ input: { file_path: 'notes/a.md' } })), 'notes/a.md');
  assert.equal(eventTarget(JSON.stringify({ command: 'ls' })), 'ls');
  // A step names what a search looks for; a permission, the folder it reads too.
  const search = JSON.stringify({ pattern: 'cache', path: '/srv/private' });
  assert.equal(eventTarget(search), 'cache');
  assert.equal(askedTarget(search), 'cache\n/srv/private');
  assert.equal(askedTarget(JSON.stringify({ file_path: 'notes/a.md' })), 'notes/a.md');
  assert.equal(eventTarget('not json'), '');
  assert.equal(eventTarget(undefined), '');
});

test('a closed request carries what was decided, live and from its saved record', () => {
  const asked = event({ type: 'permission', requestId: 'p1', target: 'rm -rf data' });
  const answer = event({ resolved: 'p1', decision: 'denied', target: 'rm -rf data' });
  const stopped = event({ type: 'question', requestId: 'q1' });
  const done = event({ type: 'done', outcome: 'cancelled' });
  const ended = endedRequests([asked, answer, stopped, done]);
  assert.equal(ended.get(asked), answer);
  // Ended by its run's end alone: nothing says what was decided.
  assert.equal(ended.has(stopped), true);
  assert.equal(ended.get(stopped), undefined);
  // Reopened, the request is its record: a status line that says what was decided.
  const record = event({
    decision: 'allowed',
    target: 'rm -rf data',
    text: 'Fixture confirmation',
  });
  const old = event({ text: 'Fixture confirmation' });
  const items = logItems([record, old], 'run');
  assert.deepEqual(
    items.map((item) => item.kind),
    ['request', 'message'],
  );
  const closed = items[0];
  if (closed.kind === 'request') {
    assert.equal(closed.ended, true);
    assert.equal(closed.closed, record);
  }
  const live = logItems([asked, answer], 'run').find((item) => item.kind === 'request');
  if (live?.kind === 'request') assert.equal(live.closed, answer);
});

test('replaced runs that stand together fold into one, with the files they changed', () => {
  const at = (runId: string, extra: object) => ({
    id: `${runId}-${Object.keys(extra).join('')}-${JSON.stringify(extra).length}`,
    runId,
    type: 'status' as const,
    text: 'x',
    ...extra,
  });
  const events = [
    at('one', { role: 'user' as const, redone: true, changed: ['a.md', 'b.md'] }),
    at('one', { type: 'done' as const, outcome: 'completed' as const, redone: true }),
    at('two', { role: 'user' as const, redone: true, changed: ['b.md'] }),
    at('three', { role: 'user' as const }),
  ];
  const items = logItems(events);
  assert.deepEqual(
    items.map((item) => item.kind),
    ['redone', 'user'],
  );
  const fold = items[0] as Extract<(typeof items)[number], { kind: 'redone' }>;
  assert.equal(fold.events.length, 3);
  assert.deepEqual(fold.files, ['a.md', 'b.md']);
  // Opened, its events show as any others.
  assert.ok(
    !logItems(fold.events, undefined, undefined, true).some((item) => item.kind === 'redone'),
  );
});
