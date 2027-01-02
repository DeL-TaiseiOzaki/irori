import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LogItem } from '../src/domain/agent-log';
import { trimConversation, type SubSession } from '../src/domain/conversation';
import { isStep } from '../src/domain/log-step';
import { agentPart, agentRows, quietItems } from '../src/domain/quiet-log';
import type { AgentEvent } from '../src/domain/types';

let count = 0;
const event = (overrides: Partial<AgentEvent>): AgentEvent => ({
  id: `id-${count++}`,
  runId: 'run',
  type: 'text',
  text: `text ${count}`,
  at: new Date(Date.UTC(2027, 0, 2, 0, 0, count)).toISOString(),
  ...overrides,
});
const ask = (text = 'Please') => event({ type: 'status', role: 'user', text });
const say = (text: string) => event({ text });
const tool = (text: string, call: string, more: Partial<AgentEvent> = {}) =>
  event({ type: 'tool', text, call, details: JSON.stringify({ command: call }), ...more });
const back = (call: string, more: Partial<AgentEvent> = {}) =>
  event({ type: 'tool', text: 'result', call, result: true, details: 'ok', ...more });
const agent = (call: string, prompt: string) =>
  tool('Agent', call, { details: JSON.stringify({ description: call, prompt }) });
const done = (outcome: AgentEvent['outcome'] = 'completed') => event({ type: 'done', outcome });
/** The items in short: what was said, and the kinds of the rest. */
const short = (items: LogItem[]): unknown[] =>
  items.map((item) => {
    if (item.kind === 'message') return item.event.type === 'done' ? 'done' : item.event.text;
    if (item.kind === 'interim') return short(item.items);
    return item.kind;
  });

test('a conversation shows what was said and one line of work, and folds the turn once it has ended', () => {
  const events = [
    ask(),
    say('I look first.'),
    tool('Bash', 'ls'),
    back('ls'),
    say('Now I build.'),
    tool('Bash', 'cd app && npm run build'),
  ];
  const working = quietItems(events, 'run');
  assert.deepEqual(short(working), ['user', 'label', 'I look first.', 'Now I build.', 'live']);
  const line = working.at(-1)!;
  assert.ok(line.kind === 'live');
  // The line is the newest step's, from when it began, also once its result has come.
  assert.equal(line.event, events[5]);
  assert.equal(line.at, events[5].at);
  const result = back('cd app && npm run build');
  const after = quietItems([...events, result], 'run').at(-1)!;
  assert.ok(after.kind === 'live');
  assert.equal(after.event, events[5]);

  // A question waits for the person: nothing is being done.
  const question = event({ type: 'question', requestId: 'q', text: 'Which?' });
  assert.deepEqual(short(quietItems([...events, question], 'run')).slice(-1), ['request']);

  // Ended: the words before the last step are one row, and the two parts of the reply stay.
  const answered = event({ type: 'status', resolved: 'q', decision: 'answered', text: '' });
  const end = [...events, result, question, answered, say('Done.'), say('See note.md.'), done()];
  const ended = quietItems(end);
  assert.deepEqual(short(ended), [
    'user',
    'label',
    ['I look first.', 'Now I build.', 'request'],
    'Done.',
    'See note.md.',
    'done',
  ]);
  const fold = ended[2];
  assert.equal(fold.kind === 'interim' && fold.count, 2);
  const mark = ended.at(-1)!;
  assert.equal(mark.kind === 'message' && mark.steps, true);
});

test('what a turn could not do stays in sight when it ends: an error, and a request nobody answered', () => {
  const error = event({ type: 'error', text: 'It broke.' });
  const items = quietItems([
    ask(),
    say('I look.'),
    tool('Bash', 'ls'),
    say('Something is wrong.'),
    error,
    done('failed'),
  ]);
  assert.deepEqual(short(items), [
    'user',
    'label',
    ['I look.'],
    'Something is wrong.',
    'It broke.',
    'done',
  ]);
  // A turn that answered at once has nothing to fold, and no details to open.
  const plain = quietItems([ask(), say('Yes.'), done()]);
  assert.deepEqual(short(plain), ['user', 'label', 'Yes.', 'done']);
  const mark = plain.at(-1)!;
  assert.equal(mark.kind === 'message' && mark.steps, false);
});

test("the CLI's own sub-agents are a row each with what they do now, and one row once the session goes on", () => {
  const events = [
    ask(),
    say('I ask two.'),
    agent('a1', 'Read the settings.'),
    agent('a2', 'Read the errors.'),
    tool('Read', 'r1', { parent: 'a1' }),
    // One it started in turn is its own work.
    agent('a1-1', 'Look deeper.'),
  ];
  events[5].parent = 'a1';
  const deep = tool('Grep', 'g1', { parent: 'a1-1' });
  events.push(deep, back('a2', { details: '[{"type":"text","text":"Three found."}]' }));
  const items = quietItems(events, 'run');
  // While they work, their rows say so and no line is under them.
  assert.deepEqual(short(items), ['user', 'label', 'I ask two.', 'agents']);
  const rows = agentRows(events, 'run');
  assert.deepEqual(
    rows.map((row) => [row.id, row.label, row.state, row.now]),
    [
      ['a1', 'a1', 'working', deep],
      ['a2', 'a2', 'reported', undefined],
    ],
  );
  assert.equal(rows[1].startedAt, events[3].at);
  assert.equal(rows[1].endedAt, events[7].at);
  assert.deepEqual(agentPart(events, rows[0]), {
    brief: 'Read the settings.',
    steps: [events[4], events[5], deep],
    report: undefined,
  });
  assert.deepEqual(agentPart(events, rows[1]), {
    brief: 'Read the errors.',
    steps: [],
    report: 'Three found.',
  });

  const reported = [...events, back('a1', { outcome: 'failed' })];
  const past = (log: AgentEvent[]) => {
    const item = quietItems(log, 'run').find((each) => each.kind === 'agents');
    return item?.kind === 'agents' && item.past;
  };
  assert.equal(past(reported), false);
  assert.equal(past([...reported, say('Both are back.')]), true);
  assert.equal(agentRows(reported, 'run')[0].state, 'failed');
  // A later wave has rows of its own.
  const again = [...reported, say('One more.'), agent('a3', 'Check.')];
  assert.deepEqual(short(quietItems(again, 'run')), [
    'user',
    'label',
    'I ask two.',
    'agents',
    'One more.',
    'agents',
  ]);
  // One still at work as its run ended did not finish by itself.
  assert.equal(agentRows([...events, done('cancelled')])[0].state, 'stopped');
});

test('Codex tells of one sub-agent by its call and by its thread: it is one row', () => {
  const codex = (item: Record<string, unknown>, more: Partial<AgentEvent> = {}) =>
    event({
      type: 'tool',
      text: 'Agent',
      call: String(item.id),
      details: JSON.stringify(item),
      ...more,
    });
  const spawn = { type: 'collabAgentToolCall', id: 'c1', tool: 'spawnAgent', prompt: 'Look.' };
  const activity = { type: 'subAgentActivity', agentThreadId: 't1', agentPath: 'root/look_up' };
  const spawned = codex({ ...spawn, receiverThreadIds: ['t1'] }, { result: true });
  const own = [ask(), codex(spawn), spawned];
  assert.deepEqual(
    agentRows(own, 'run').map((row) => [row.label, row.state]),
    [['Look.', 'working']],
  );
  const both = [
    ask(),
    codex(spawn),
    codex({ ...activity, id: 's1', kind: 'started' }),
    spawned,
    codex({ ...activity, id: 's2', kind: 'completed' }),
  ];
  assert.deepEqual(
    agentRows(both, 'run').map((row) => [row.label, row.state]),
    [['look up', 'reported']],
  );
});

test("a vault agent's row names its vault, and one still at work is not folded away with the turn", () => {
  const given = { scopeId: 'brain', task: 't1' };
  const started = event({
    type: 'status',
    text: 'Summarise',
    delegate: { ...given, state: 'started' },
  });
  const sub: SubSession = {
    task: 't1',
    scopeId: 'brain',
    label: 'Summarise',
    state: 'working',
  };
  const turn = [
    ask(),
    say('I hand it on.'),
    tool('Bash', 'irori call'),
    started,
    say('It is on its way.'),
    done(),
  ];
  const working = quietItems(turn, undefined, [sub]);
  assert.deepEqual(short(working), [
    'user',
    'label',
    ['I hand it on.'],
    'agents',
    'It is on its way.',
    'done',
  ]);
  const report = event({
    runId: 'next',
    type: 'status',
    role: 'user',
    text: 'It says yes.',
    delegate: { ...given, state: 'reported' },
  });
  const whole = [
    ...turn,
    report,
    event({ runId: 'next', text: 'Yes, then.' }),
    event({ runId: 'next', type: 'done', outcome: 'completed' }),
  ];
  assert.deepEqual(short(quietItems(whole)), [
    'user',
    'label',
    ['I hand it on.', 'agents'],
    'It is on its way.',
    'done',
    'report',
    'label',
    'Yes, then.',
    'done',
  ]);
  const [row] = agentRows(whole);
  assert.deepEqual([row.scopeId, row.state, row.endedAt], ['brain', 'reported', report.at]);
  assert.deepEqual(agentPart(whole, row), {
    brief: 'Summarise',
    steps: [],
    report: 'It says yes.',
  });
});

test('however many steps a turn takes, they push no message out of the window', () => {
  const first = ask('The first words');
  const steps = Array.from({ length: 1500 }, (_, n) => tool('Bash', `s${n}`));
  const asked = agent('a1', 'Look.');
  const { events, dropped, droppedSteps } = trimConversation([first, asked, ...steps]);
  assert.deepEqual([dropped, droppedSteps], [0, 500]);
  assert.deepEqual(events.slice(0, 2), [first, asked]);
  assert.equal(events[2], steps[500]);
  // The steps before the oldest message that goes leave with it, and are counted once.
  const talk = Array.from({ length: 400 }, (_, n) => say(`message ${n}`));
  const both = trimConversation([steps[0], first, steps[1], ...talk, ...steps.slice(2, 1100)]);
  assert.deepEqual([both.dropped, both.droppedSteps], [1, 100]);
  assert.equal(
    both.events.find((item) => !isStep(item)),
    talk[0],
  );
  assert.equal(both.events.filter(isStep).length, 1000);
});
