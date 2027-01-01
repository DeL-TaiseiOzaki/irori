import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  endedRequests,
  logItems,
  requestEnded,
  runTasks,
  type TaskState,
} from '../src/domain/agent-log';
import type { SubSession } from '../src/domain/conversation';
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

test('a request is over once its own run answered it or ended, and says what was decided, live and read again', () => {
  const events = [
    event({ type: 'permission', requestId: 'p1' }),
    event({ type: 'permission', requestId: 'p2' }),
    event({ type: 'question', requestId: 'q1', runId: 'other' }),
    event({ type: 'status', resolved: 'p1', decision: 'denied', target: 'rm -rf data' }),
    // Another run's answer says nothing about this run's request.
    event({ type: 'status', resolved: 'p2', runId: 'other' }),
    event({ type: 'done', runId: 'other' }),
    event({ type: 'permission', requestId: 'p3' }),
    event({ type: 'permission', requestId: 'p4', runId: 'later' }),
    event({ type: 'done', runId: 'later' }),
  ];
  const requests = events.filter((item) => item.requestId);
  const over = (isOver: (item: AgentEvent) => boolean) =>
    requests.filter(isOver).map((item) => item.requestId);
  const ended = endedRequests(events);
  assert.deepEqual(
    over((item) => ended.has(item)),
    ['p1', 'q1', 'p4'],
  );
  // Asked of one request at a time, the answer is the same.
  assert.deepEqual(
    over((item) => requestEnded(events, events.indexOf(item))),
    ['p1', 'q1', 'p4'],
  );
  // What ended it says what was decided; its run's end alone says nothing.
  assert.deepEqual(
    requests.map((item) => ended.get(item)),
    [events[3], undefined, undefined, undefined, undefined],
  );
  /** The requests of a log, whether each is over and the event that says how. */
  const shown = (log: AgentEvent[]) =>
    logItems(log, 'run').map((item) =>
      item.kind === 'request' ? [item.ended, item.closed] : item.kind,
    );
  assert.deepEqual(shown([events[0], events[3]]), ['label', [true, events[3]]]);
  assert.deepEqual(shown([events[6]]), ['label', [false, undefined]]);
  // Read again, the request is its record: a status line that says what was decided.
  const record = event({ decision: 'allowed', target: 'rm -rf data', text: 'Confirm' });
  assert.deepEqual(shown([record, event({ text: 'Confirm' })]), [[true, record], 'message']);
});

test('what the log shows keeps its place while the window slides, a group of steps past its first ones', () => {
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

  // The window slid past the first two of four steps: the group shown before is the same one.
  const four = Array.from({ length: 4 }, (_, n) =>
    event({ type: 'tool', text: `step ${n}`, call: `c${n}` }),
  );
  const long = [event({ role: 'user' }), ...four, event({ type: 'text', text: 'Reply' })];
  const groups = new Map<string, string>();
  const group = (log: AgentEvent[], shown?: Map<string, string>) => {
    const item = logItems(log, undefined, shown).find((each) => each.kind === 'steps');
    assert.ok(item?.kind === 'steps');
    return item;
  };
  const before = group(long, groups);
  const after = group(long.slice(3), groups);
  assert.equal(after.steps.length, 2);
  assert.equal(after.key, before.key);
  // Without a memory, a group is named by its first step.
  assert.notEqual(group(long.slice(3)).key, before.key);

  // A repeated id still has a place of its own; an answered event shows nowhere.
  const twin = { id: 'same', runId: 'run', type: 'status' as const, text: 'a' };
  const twins = logItems([
    twin,
    { ...twin, text: 'b' },
    event({ type: 'status', resolved: 'p1', text: '' }),
  ]);
  assert.equal(twins.length, 2);
  assert.notEqual(twins[0].key, twins[1].key);
});

test('a hand-off is listed once and stays at work past its turn, until its sub-session reports or stops (ADR 114)', () => {
  const delegate = { scopeId: 'brain-a', task: 'task-1' };
  const asked = event({ role: 'user', text: 'Please' });
  const started = event({ text: 'Summarise', delegate: { ...delegate, state: 'started' } });
  const asking = event({
    type: 'permission',
    requestId: 'p1',
    delegate: { ...delegate, state: 'working' },
  });
  const done = event({ type: 'done', outcome: 'completed' });
  const ends = (state: 'reported' | 'stopped', runId = 'run') =>
    event({ runId, delegate: { ...delegate, state } });
  // The report begins a later turn, and says how the task of the earlier one ended.
  const report = event({
    runId: 'later',
    role: 'user',
    text: 'Summary.',
    preamble: 'irori: the report of A.\n\n',
    delegate: { ...delegate, state: 'reported' },
  });
  const turn = [asked, started, done];
  const rows: [string, AgentEvent[], boolean, SubSession['state'] | undefined, TaskState][] = [
    ['at work', [asked, started], true, undefined, 'working'],
    ['waiting on a request', [asked, started, asking], true, undefined, 'waiting'],
    [
      'reported in its turn',
      [asked, started, asking, ends('reported')],
      true,
      undefined,
      'reported',
    ],
    // One the person stopped is stopped, not failed.
    ['stopped in its turn', [asked, started, asking, ends('stopped')], true, undefined, 'stopped'],
    ['a request its run left', [asked, started, asking], false, undefined, 'stopped'],
    // The turn ended: the task is as far as the host says its sub-session is.
    ['at work past its turn', turn, false, 'working', 'working'],
    ['waiting past its turn', turn, false, 'waiting', 'waiting'],
    ['its report waits for the agent', turn, false, 'reported', 'reported'],
    // Nothing of it is at work any more: irori was restarted.
    ['nothing of it is left', turn, false, undefined, 'stopped'],
    ['reported in a later turn', [...turn, report], false, undefined, 'reported'],
    ['stopped with a later turn', [...turn, ends('stopped', 'later')], false, undefined, 'stopped'],
  ];
  for (const [name, events, active, live, state] of rows)
    assert.deepEqual(
      runTasks(
        events,
        'run',
        active,
        undefined,
        live && [{ ...delegate, label: 'Summarise', state: live }],
      ),
      [{ id: 'task-1', scopeId: 'brain-a', label: 'Summarise', state }],
      name,
    );
  // It is of the turn that handed it alone.
  assert.deepEqual(runTasks([...turn, ends('stopped', 'later')], 'later', true), []);

  // In the log it is one list, however many events it has.
  const listed = logItems([asked, started, asking], 'run').filter((item) => item.kind === 'tasks');
  assert.deepEqual(
    listed.map((item) => item.kind === 'tasks' && item.tasks.map((task) => task.state)),
    [['waiting']],
  );
  // Its report reads as the vault agent's words, not as the person's.
  const reply = event({ runId: 'later', type: 'text', text: 'Read it.' });
  const items = logItems([...turn, report, reply], 'later');
  assert.deepEqual(
    items.map((item) => item.kind),
    ['user', 'tasks', 'message', 'report', 'label', 'message'],
  );
  const shown = items[3];
  assert.ok(shown.kind === 'report');
  assert.equal(shown.event, report);
  // So does a turn that a hook in the background started (ADR 058): a line, as any hook's.
  const hook = event({ runId: 'woken', role: 'user', text: 'Stop hook: TESTS', hook: true });
  assert.deepEqual(
    logItems([asked, done, hook]).map((item) => item.kind),
    ['user', 'message', 'message'],
  );
  const tasks = items[1];
  assert.ok(tasks.kind === 'tasks');
  assert.equal(tasks.tasks[0].state, 'reported');
});

test('a permission names the folder a search would read, not only what it looks for', () => {
  const asks = (input: object) => askedTarget(JSON.stringify(input));
  assert.equal(asks({ pattern: 'cache', path: '/srv/private' }), 'cache\n/srv/private');
  assert.equal(asks({ file_path: 'notes/a.md' }), 'notes/a.md');
  assert.equal(asks({ input: { file_path: 'notes/a.md' } }), 'notes/a.md');
  assert.equal(asks({ command: 'ls' }), 'ls');
  assert.equal(askedTarget('not json'), '');
  assert.equal(askedTarget(undefined), '');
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
