import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { AgentService } from '../src/agents/service';
import type { AgentEvent, StartRun } from '../src/domain/types';
import { codexStandIn } from './fixtures/codex-hooks';

// What a hook that runs in the background (`async`, `asyncRewake`) says, and when its agent
// hears it (ADR 058), through one service and Codex's stand-in: no model, no account.
const posix = { skip: process.platform === 'win32' && 'POSIX executable fixtures', timeout: 60000 };

type Hook = { command: string; [key: string]: unknown };
async function setup(t: TestContext, hooks: Record<string, Hook>) {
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
          [{ hooks: [{ type: 'command', ...hook }] }],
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
  const ask = async (prompt: string, outcome = 'completed') => {
    const runId = start(prompt);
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
  return { kb, scopeId, service, events, ask, sent };
}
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
