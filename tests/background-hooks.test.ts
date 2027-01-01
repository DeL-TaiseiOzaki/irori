import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { YourAiService } from '../src/host/you';
import { AgentService } from '../src/agents/service';
import { KnowledgeStore } from '../src/knowledge/store';
import type { AgentEvent, StartRun } from '../src/domain/types';
import { setLanguage } from '../src/domain/i18n';
import { codexStandIn } from './fixtures/codex-hooks';

setLanguage('en');

// What a hook that runs in the background (`async`, `asyncRewake`) says, and when its agent
// hears it (ADR 058), through one service and Codex's stand-in: no model, no account.
const posix = { skip: process.platform === 'win32' && 'POSIX executable fixtures', timeout: 60000 };

type Hook = { command: string; [key: string]: unknown };
async function setup(t: TestContext, hooks: Record<string, Hook | Hook[]>) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori background hooks ')));
  const bin = path.join(base, 'bin');
  const kb = path.join(base, 'KB');
  await mkdir(bin);
  await mkdir(path.join(kb, '.claude'), { recursive: true });
  await writeFile(path.join(bin, 'codex'), codexStandIn, { mode: 0o700 });
  await writeFile(
    path.join(kb, '.claude', 'settings.json'),
    JSON.stringify({
      hooks: Object.fromEntries(
        Object.entries(hooks).map(([event, hook]) => [
          event,
          [{ hooks: [hook].flat().map((one) => ({ type: 'command', ...one })) }],
        ]),
      ),
    }),
  );
  const previous = process.env.PATH;
  process.env.PATH = bin + path.delimiter + previous;
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const { scopeId } = await files.register(kb, 'Vault', 'personal');
  const events: AgentEvent[] = [];
  const service = new AgentService(files, (event) => events.push(event));
  service.approveConfig = async () => true;
  t.after(async () => {
    await service.cancel();
    process.env.PATH = previous;
    await rm(base, { recursive: true, force: true });
  });
  const until = async (what: string, met: () => unknown) => {
    for (const end = Date.now() + 20000; !(await met());)
      if (Date.now() > end) assert.fail(`not reached: ${what}\n${JSON.stringify(events, null, 1)}`);
      else await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const ended = () => events.filter((event) => event.type === 'done');
  const start = (prompt: string, extra: Partial<StartRun> = {}) =>
    service.start({ scopeId, agent: 'codex', prompt, ...extra });
  /** One request and its run, to the end. */
  const ask = async (prompt: string, outcome = 'completed', extra: Partial<StartRun> = {}) => {
    const runId = start(prompt, extra);
    await until(`the end of "${prompt}"`, () => ended().some((event) => event.runId === runId));
    const run = events.filter((event) => event.runId === runId);
    assert.equal(run.at(-1)?.outcome, outcome, JSON.stringify(run));
  };
  /** The words of each turn Codex was sent, in order. */
  const sent = async () =>
    (await readFile(path.join(kb, 'codex-stand-in.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((call) => call.method === 'turn/start')
      .map(
        (call) =>
          call.params.input.find((item: { type: string }) => item.type === 'text').text as string,
      );
  /** The hook of `late` says its words now, and irori has heard them. */
  const speak = async () => {
    await writeFile(path.join(kb, 'speak'), '');
    await until('the end of the hook', () => !service.hooksRunning);
  };
  return { base, files, kb, scopeId, service, events, until, ended, start, ask, sent, speak };
}
/** A hook that goes on past the turn of "one-background-hook", until the test has it speak. */
const late = {
  command:
    'printf %s $$ > background-pid; until [ -f speak ]; do sleep 0.02; done; echo THE BUILD BROKE >&2; exit 2',
  asyncRewake: true,
};
const alive = async (kb: string) => {
  try {
    process.kill(Number(await readFile(path.join(kb, 'background-pid'), 'utf8')), 0);
    return true;
  } catch {
    return false;
  }
};
const answer = (event: string, context: string, more = {}) =>
  `echo '${JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: context }, ...more })}'`;
const hears = (sent: string[], words: string) => sent.map((text) => text.split(words).length - 1);

test(
  'what an async hook answers goes with the next request, once, and brings no turn of its own; one that did not reach the agent leaves it for the next',
  posix,
  async (t) => {
    const { kb, ask, sent } = await setup(t, {
      // It ends during the turn, and speaks once: a session begun anew is told of the first request.
      PostToolUse: {
        command: `[ -f background-pid ] && exit; printf %s $$ > background-pid; ${answer('PostToolUse', 'THE BUILD BROKE', { systemMessage: 'IN 3 FILES' })}`,
        async: true,
      },
      PreToolUse: { command: 'exit 0' },
    });
    await ask('run background-hooks');
    assert.equal((await sent()).length, 1);
    await writeFile(path.join(kb, 'fail-turn'), '');
    await ask('go on', 'failed');
    await rm(path.join(kb, 'fail-turn'));
    await ask('go on again');
    await ask('and again');
    const turns = await sent();
    // The second was refused by the CLI, so the third says it again.
    assert.deepEqual(hears(turns, 'THE BUILD BROKE'), [0, 1, 1, 0]);
    assert.match(
      turns[2],
      /go on again\n\nPostToolUse hook feedback from the Schema:\nTHE BUILD BROKE\nIN 3 FILES$/,
    );
  },
);

test('an async SessionStart hook that says the same each time is heard once', posix, async (t) => {
  const { ask, sent } = await setup(t, {
    SessionStart: {
      command: `printf %s $$ > background-pid; ${answer('SessionStart', 'FRIDAY')}`,
      async: true,
    },
    // The run ends after it.
    Stop: { command: 'while kill -0 "$(cat background-pid)" 2>/dev/null; do sleep 0.02; done' },
  });
  for (const prompt of ['one', 'two', 'three', 'four']) await ask(prompt);
  assert.deepEqual(hears(await sent(), 'FRIDAY'), [0, 1, 0, 0]);
});

test(
  'a hook that wakes the agent after its run ended starts a turn with its words, as the conversation last ran; to the person it is the hook that spoke',
  posix,
  async (t) => {
    const { files, kb, scopeId, service, events, until, ended, ask, sent, speak } = await setup(t, {
      PostToolUse: late,
      // Waking the session neither begins one nor submits a prompt.
      SessionStart: { command: 'echo start >> heard' },
      UserPromptSubmit: { command: 'echo submit >> heard' },
    });
    const asRun = { access: 'full-access', model: 'gpt-5' } as const;
    await ask('run one-background-hook', 'completed', asRun);
    assert.equal(await alive(kb), true, 'the run did not wait for the hook, nor stop it');
    await speak();
    await until('the turn the hook started', () => ended().length === 2);
    assert.equal(ended()[1].outcome, 'completed', JSON.stringify(events));
    const turns = await sent();
    assert.match(turns[1], /PostToolUse hook feedback from the Schema:\nTHE BUILD BROKE$/);
    assert.equal(await readFile(path.join(kb, 'heard'), 'utf8'), 'start\nsubmit\n');
    const calls = (await readFile(path.join(kb, 'codex-stand-in.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const asked = (method: RegExp) => calls.filter((call) => method.test(call.method ?? ''));
    const how = asked(/^turn\/start$/).map(({ params: { input: _, ...params } }) => params);
    assert.deepEqual(how[1], how[0]);
    assert.equal(asked(/^thread\//)[1].method, 'thread/resume');
    // What the window hears as it happens, and reads again.
    const { conversationId } = events[0];
    const read = await service.conversation(scopeId, 'codex', conversationId);
    for (const from of [events, read.events]) {
      const begins = from.filter((event) => event.role === 'user');
      assert.deepEqual(
        begins.map(({ text, hook }) => [text, !!hook]),
        [
          ['run one-background-hook', false],
          ['PostToolUse hook: THE BUILD BROKE', true],
        ],
      );
    }
    const [row] = await service.conversationList(scopeId);
    assert.ok(
      !('damaged' in row) && row.request === 'run one-background-hook',
      JSON.stringify(row),
    );
    const { runs } = await new KnowledgeStore(files.dataDir, async () => '').history(scopeId);
    assert.deepEqual(runs.map(({ request }) => request).sort(), [
      'PostToolUse hook: THE BUILD BROKE',
      'run one-background-hook',
    ]);
    const message = read.events.filter((event) => event.role === 'user').at(-1);
    await assert.rejects(
      service.rewind(scopeId, conversationId!, message!.id!),
      /cannot be edited/,
    );
    // Heard once.
    await ask('go on', 'completed', asRun);
    assert.deepEqual(hears(await sent(), 'THE BUILD BROKE'), [0, 1, 0]);
  },
);

test(
  'what an async hook answers after its run ended waits for the next request',
  posix,
  async (t) => {
    const { ask, sent, speak, ended } = await setup(t, {
      PostToolUse: {
        command: `until [ -f speak ]; do sleep 0.02; done; ${answer('PostToolUse', 'THE BUILD BROKE')}`,
        async: true,
      },
    });
    await ask('run one-background-hook');
    await speak();
    await ask('go on');
    assert.equal(ended().length, 2);
    assert.deepEqual(hears(await sent(), 'THE BUILD BROKE'), [0, 1]);
  },
);

test(
  'the windows are told while a hook runs in the background, past its run and until the person stops it or the last one ends',
  posix,
  async (t) => {
    const { kb, scopeId, service, events, until, ended, ask, speak } = await setup(t, {
      PostToolUse: [{ command: 'until [ -f speak ]; do sleep 0.02; done', async: true }, late],
    });
    const told: unknown[] = [];
    service.hooksChanged = (...said) => told.push(said);
    await ask('run one-background-hook');
    const { conversationId } = events[0];
    const shown = async () => {
      const read = await service.conversation(scopeId, 'codex', conversationId);
      return [read.activeRunId, read.hooksRunning];
    };
    const began = [scopeId, conversationId, true];
    const over = [scopeId, conversationId, false];
    assert.deepEqual(told, [began], 'the run has ended, the hooks have not');
    assert.deepEqual(await shown(), [undefined, true]);
    await service.cancel(scopeId, conversationId);
    await until('the end of both hooks', () => told.length === 2);
    assert.deepEqual(told, [began, over]);
    assert.deepEqual(await shown(), [undefined, undefined]);
    assert.equal(await alive(kb), false);
    assert.equal(ended().length, 1);
    // Ended by themselves, they are told of in the same way.
    await ask('run one-background-hook');
    await speak();
    assert.deepEqual(told, [began, over, began, over]);
  },
);

test(
  'a hook that wakes the agent while the conversation runs again is heard in that run, once, and answers no request it waits on',
  posix,
  async (t) => {
    const { service, events, until, ended, start, ask, sent, speak } = await setup(t, {
      PostToolUse: late,
    });
    await ask('run one-background-hook');
    start('needs-approval');
    await until('the request', () => events.some((event) => event.type === 'permission'));
    await speak();
    const request = events.find((event) => event.type === 'permission')!;
    assert.ok(!events.some((event) => event.resolved), 'the request still waits');
    await service.respond(request.requestId!, true);
    await until('the end of the run', () => ended().length === 2);
    await ask('go on');
    assert.equal(ended().length, 3, 'no turn of its own');
    const turns = await sent();
    assert.match(turns[1], /needs-approval/);
    assert.equal(turns[2], 'PostToolUse hook feedback from the Schema:\nTHE BUILD BROKE');
    assert.deepEqual(hears(turns, 'THE BUILD BROKE'), [0, 0, 1, 0]);
  },
);

test(
  'a hook that wakes the agent while an instruction is queued is heard with that instruction',
  posix,
  async (t) => {
    const { scopeId, service, events, until, ended, ask, sent, speak } = await setup(t, {
      PostToolUse: late,
    });
    await ask('run one-background-hook');
    const { conversationId } = events[0];
    await service.queueMessage({ scopeId, agent: 'codex', prompt: 'queued', conversationId });
    await speak();
    await service.startNextQueued(scopeId, conversationId);
    await until('the end of the queued run', () => ended().length === 2);
    const turns = await sent();
    assert.match(
      turns[1],
      /queued\n\nPostToolUse hook feedback from the Schema:\nTHE BUILD BROKE$/,
    );
    await ask('go on');
    assert.deepEqual(hears(await sent(), 'THE BUILD BROKE'), [0, 1, 0]);
  },
);

test(
  'a hook that wakes the agent waits for what keeps an agent from starting; stopped meanwhile, its words go with the next request',
  posix,
  async (t) => {
    const { scopeId, service, events, until, ended, ask, sent, speak, kb } = await setup(t, {
      PostToolUse: late,
    });
    let asked = 0;
    const busy = () => {
      asked++;
      throw Error('Git is at work');
    };
    service.mayStart = busy;
    await ask('run one-background-hook');
    await speak();
    await until('two tries', () => asked >= 2);
    assert.equal(ended().length, 1);
    service.mayStart = undefined;
    await until('the turn the hook started', () => ended().length === 2);
    await rm(path.join(kb, 'speak'));
    service.mayStart = busy;
    await ask('run one-background-hook again');
    await speak();
    await service.cancel(scopeId, events[0].conversationId);
    service.mayStart = undefined;
    await ask('go on');
    assert.equal(ended().length, 4, 'no turn of its own once stopped');
    assert.deepEqual(hears(await sent(), 'THE BUILD BROKE'), [0, 1, 0, 1]);
  },
);

test(
  'a hook in the background ends when the person stops the conversation, when it is deleted, when irori closes and at its timeout, and then starts nothing',
  posix,
  async (t) => {
    const { kb, scopeId, service, events, until, ended, ask, sent } = await setup(t, {
      PostToolUse: [{ ...late, timeout: 600 }],
    });
    const { conversationId } = (await ask('run one-background-hook'), events[0]);
    for (const [what, end] of [
      ['stopped', () => service.cancel(scopeId, conversationId)],
      ['closed', () => service.cancel()],
      ['its vault removed', () => service.stopHooks(scopeId)],
      ['deleted', () => service.deleteConversation(conversationId!)],
    ] as const) {
      if (what !== 'stopped') await ask('run one-background-hook', 'completed', { conversationId });
      assert.equal(await alive(kb), true, what);
      await end();
      await until(`the hook is gone: ${what}`, async () => !(await alive(kb)));
      await until(`irori counts none: ${what}`, () => !service.hooksRunning);
    }
    assert.equal(ended().length, 4);
    await writeFile(
      path.join(kb, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: { PostToolUse: [{ hooks: [{ type: 'command', ...late, timeout: 1 }] }] },
      }),
    );
    await ask('run one-background-hook');
    await until('the timeout', () => !service.hooksRunning);
    assert.equal(await alive(kb), false);
    await ask('go on');
    assert.equal(ended().length, 6);
    assert.deepEqual(hears(await sent(), 'THE BUILD BROKE'), [0, 0, 0, 0, 0, 0]);
  },
);

test(
  'an instruction sent now in place of a run leaves its background hooks at work',
  posix,
  async (t) => {
    const { scopeId, service, events, until, ended, start, ask, sent, speak } = await setup(t, {
      PostToolUse: late,
    });
    await ask('run one-background-hook');
    const { conversationId } = events[0];
    start('needs-approval', { conversationId });
    await until('the request', () => events.some((event) => event.type === 'permission'));
    // Another model: the run cannot take it, so it stops for it.
    const [queued] = await service.queueMessage({
      ...{ scopeId, agent: 'codex', prompt: 'do this instead', conversationId },
      model: 'gpt-5',
    });
    await service.sendNow(scopeId, conversationId!, queued.id);
    await until('the end of the instruction', () => ended().length === 3);
    await speak();
    await until('the turn the hook started', () => ended().length === 4);
    assert.deepEqual(hears(await sent(), 'THE BUILD BROKE'), [0, 0, 0, 1]);
  },
);

test(
  "a hook in the background stops with a routine's step, which is one turn",
  posix,
  async (t) => {
    const { kb, scopeId, service, ended } = await setup(t, { PostToolUse: late });
    const step = service.startStep(
      { scopeId, agent: 'codex', prompt: 'run one-background-hook' },
      { notice: 'Routine', preamble: 'A routine.', directories: [], env: {} },
    );
    assert.equal((await step.done).outcome, 'completed');
    assert.equal(service.hooksRunning, false);
    assert.equal(await alive(kb), false);
    assert.equal(ended().length, 1);
  },
);

test(
  'turns that hooks start follow each other twelve times at most, and then wait for the person',
  posix,
  async (t) => {
    const { until, ended, ask, sent, service } = await setup(t, {
      // Each turn has one that speaks once the turn is over.
      Stop: [
        { command: 'rm -f over; : > armed' },
        {
          command:
            'until [ -f armed ]; do sleep 0.02; done; rm -f armed; until [ -f over ]; do sleep 0.02; done; echo AGAIN >&2; exit 2',
          asyncRewake: true,
        },
      ],
      SessionEnd: { command: ': > over' },
    });
    await ask('work');
    await until('the last turn', () => ended().length === 13);
    await until('the last hook', () => !service.hooksRunning);
    await ask('go on');
    assert.deepEqual(hears(await sent(), 'AGAIN'), [0, ...Array(13).fill(1)]);
  },
);

test(
  'a hook that keeps waking the agent in one run ends it at the cap, and starts no turn then',
  posix,
  async (t) => {
    const old = process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP;
    process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP = '1';
    t.after(() => {
      if (old === undefined) delete process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP;
      else process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP = old;
    });
    const { ask, sent, ended, events } = await setup(t, {
      Stop: [
        {
          command: '[ -f quiet ] && exit; printf %s $$ > background-pid; echo AGAIN >&2; exit 2',
          asyncRewake: true,
        },
        {
          command:
            'until [ -f background-pid ] || [ -f quiet ]; do sleep 0.02; done; while kill -0 "$(cat background-pid)" 2>/dev/null; do sleep 0.02; done; rm -f background-pid',
        },
      ],
      PostToolUse: { command: ': > quiet' },
    });
    await ask('work');
    assert.ok(events.some((event) => /1 times in a row/.test(event.text)));
    await ask('run one-background-hook');
    assert.equal(ended().length, 2);
    assert.deepEqual(hears(await sent(), 'AGAIN'), [0, 1, 1]);
  },
);

test(
  "a hook of the irori agent's turn starts one in the same workspace, with the vaults that are still here",
  posix,
  async (t) => {
    const { base, files, scopeId, until } = await setup(t, {});
    const you = new YourAiService(path.join(base, 'device'), path.join(base, 'home'));
    const { id, root } = await you.create();
    await mkdir(path.join(root, '.claude'), { recursive: true });
    await writeFile(
      path.join(root, '.claude', 'settings.json'),
      JSON.stringify({ hooks: { PostToolUse: [{ hooks: [{ type: 'command', ...late }] }] } }),
    );
    await mkdir(path.join(base, 'Other'));
    const other = await files.register(path.join(base, 'Other'), 'Other', 'team');
    const events: AgentEvent[] = [];
    const service = new AgentService(
      files,
      (event) => events.push(event),
      undefined,
      undefined,
      you,
    );
    t.after(() => service.cancel());
    const workspace = '8f0c1d84-63c5-4a5e-9d7e-0d3c8d0f2a11';
    const conversationId = service.createConversation(id, 'codex', workspace);
    const ended = () => events.filter((event) => event.type === 'done');
    service.start({
      ...{ scopeId: id, agent: 'codex', prompt: 'run one-background-hook', workspace },
      ...{ conversationId, brains: [scopeId, other.scopeId], access: 'full-access' },
    });
    await until('the end of the turn', () => ended().length === 1);
    await files.unregister(other.scopeId);
    await writeFile(path.join(root, 'speak'), '');
    await until('the turn the hook started', () => ended().length === 2);
    assert.deepEqual(
      ended().map((event) => [event.outcome, event.conversationId]),
      Array(2).fill(['completed', conversationId]),
      JSON.stringify(events),
    );
    assert.equal((await service.conversationList(id, workspace)).length, 1);
    // A workspace that is removed takes its hooks along, and no other's.
    await rm(path.join(root, 'speak'));
    service.start({
      ...{ scopeId: id, agent: 'codex', prompt: 'run one-background-hook', workspace },
      ...{ conversationId, brains: [scopeId], access: 'full-access' },
    });
    await until('the end of another turn', () => ended().length === 3);
    await service.stopHooks(undefined, undefined, '1b2c3d4e-63c5-4a5e-9d7e-0d3c8d0f2a11');
    assert.equal(service.hooksRunning, true);
    await service.stopHooks(undefined, undefined, workspace);
    await until('irori counts none', () => !service.hooksRunning);
    assert.equal(ended().length, 3);
  },
);
