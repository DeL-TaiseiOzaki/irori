import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { iroriBridge } from '../src/agents/irori-bridge';
import { commandLaunchers } from '../src/agents/command-bridge';
import { vaultOf, type Delegation } from '../src/agents/delegation';
import { brainsCommandPreamble } from '../prompts';
import { FileService } from '../src/host/files';
import { YourAiService } from '../src/host/you';
import { AgentService } from '../src/agents/service';
import type { AgentEvent, Space } from '../src/domain/types';
import type { ConversationSummary } from '../src/domain/conversation';
import { conversationMetas } from './fixtures/conversations';

const posixOnly = {
  skip: process.platform === 'win32' && 'POSIX launcher and executable fixtures',
  timeout: 30000,
};

async function temp(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori vault command '));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

/** Runs `irori call` as a CLI's shell would: by name, from the run's PATH. */
function call(env: NodeJS.ProcessEnv, args: string[], input?: string) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = execFile('irori', ['call', ...args], { env }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, stdout, stderr }),
    );
    child.stdin?.end(input);
  });
}

test('a vault is named by its vault agent name or its own name, and only if handed', () => {
  const delegation: Delegation = {
    you: '/me/you',
    brains: [
      { scopeId: 'a', name: 'Product Lab', agent: 'vault-product-lab', root: '/kb/a' },
      { scopeId: 'b', name: 'Notes', agent: 'vault-notes', root: '/kb/b' },
      { scopeId: 'c', name: 'notes', agent: 'vault-notes-cccccccc', root: '/kb/c' },
    ],
  };
  assert.equal(vaultOf(delegation, 'vault-product-lab').scopeId, 'a');
  assert.equal(vaultOf(delegation, 'product  lab').scopeId, 'a');
  assert.equal(vaultOf(delegation, 'vault-notes-cccccccc').scopeId, 'c');
  assert.throws(() => vaultOf(delegation, 'Notes'), /More than one vault.*vault agent name/);
  assert.throws(() => vaultOf(delegation, 'Research'), /No vault named "Research".*vault-notes/);
});

test('the command preamble names each vault agent and the command, not their Schema', () => {
  const text = brainsCommandPreamble([
    { name: 'Product', category: 'チーム', agent: 'vault-product', root: '/kb/p' },
  ]);
  assert.match(text, /- Product \(チーム\): folder "\/kb\/p", vault agent "vault-product"\n/);
  assert.match(text, /irori call <vault agent or vault name> "<task>"/);
  assert.match(text, /Do not change a vault's files yourself/);
  assert.doesNotMatch(text, /AGENTS\.md/);
});

test('the launchers run irori’s runtime as Node, quoting any path', () => {
  const { posix, windows } = commandLaunchers(
    'hands a task to a vault agent and prints its report.',
    "/Apps/it's irori/irori",
    'C:\\data\\100%\\client.cjs',
  );
  assert.match(posix, /^#!\/bin\/sh\n/);
  assert.match(posix, /ELECTRON_RUN_AS_NODE=1 exec '\/Apps\/it'\\''s irori\/irori' /);
  assert.match(posix, / "\$@"\n$/);
  assert.match(windows, /set ELECTRON_RUN_AS_NODE=1\r\n/);
  assert.match(windows, /"C:\\data\\100%%\\client\.cjs" %\*\r\n$/);
});

test('irori call reaches only its own run’s bridge and prints the report', posixOnly, async (t) => {
  const base = await temp(t);
  const asked: string[][] = [];
  const bridge = await iroriBridge(
    path.join(base, 'data'),
    async ({ argv }) => {
      asked.push(argv);
      if (argv[1] === 'broken') throw Error('No vault named "broken" was handed to this request.');
      return `Report from ${argv[1]}: done.`;
    },
    { PATH: process.env.PATH },
  );
  t.after(bridge.close);
  // The launcher lives in irori's data directory, private to the person.
  assert.equal(bridge.bin, path.join(base, 'data', 'agents', 'irori', 'bin'));
  assert.equal((await stat(path.join(bridge.bin, 'irori'))).mode & 0o777, 0o700);
  assert.ok(bridge.env.PATH!.startsWith(bridge.bin + path.delimiter));

  const done = await call(bridge.env, ['vault-product', 'Write a note.']);
  assert.deepEqual(done, { code: 0, stdout: 'Report from vault-product: done.\n', stderr: '' });
  assert.deepEqual(asked.at(-1), ['call', 'vault-product', 'Write a note.']);
  // The task may come on standard input.
  const piped = await call(bridge.env, ['Product'], 'Line one.\nLine two.\n');
  assert.equal(piped.code, 0);
  assert.deepEqual(asked.at(-1), ['call', 'Product', 'Line one.\nLine two.\n']);
  // A refused hand-off exits non-zero with the reason.
  const refused = await call(bridge.env, ['broken', 'x']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^irori: No vault named "broken"/);
  assert.equal(refused.stdout, '');
  // Without the run's URL, or with another token, nothing is handed over.
  const outside = await call({ PATH: bridge.env.PATH }, ['vault-product', 'x']);
  assert.equal(outside.code, 1);
  assert.match(outside.stderr, /only an agent run that irori started/);
  const forged = await call(
    { ...bridge.env, IRORI_COMMAND: bridge.url.replace(/\/[^/]+$/, '/forged') },
    ['vault-product', 'x'],
  );
  assert.equal(forged.code, 1);
  assert.match(forged.stderr, /Not found/);
  assert.equal(asked.length, 3);
});

async function handOffs(t: TestContext) {
  const base = await temp(t);
  const home = path.join(base, 'home');
  await mkdir(home);
  const you = new YourAiService(path.join(base, 'device'), home);
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'agy'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
    { mode: 0o700 },
  );
  const previous = process.env.PATH;
  process.env.PATH = bin + path.delimiter + previous;
  t.after(() => {
    process.env.PATH = previous;
  });
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const brains: Space[] = [];
  for (const name of ['Product', 'Research']) {
    const root = path.join(base, name);
    await mkdir(root);
    brains.push(await files.register(root, name, 'team'));
  }
  const { id, root } = await you.create();
  const events: AgentEvent[] = [];
  const waiting = new Map<string, () => void>();
  const service = new AgentService(
    files,
    (event) => {
      events.push(event);
      if (event.type === 'done') waiting.get(event.runId)?.();
    },
    undefined,
    undefined,
    you,
  );
  t.after(() => service.cancel());
  const run = async (prompt: string, handed = [brains[0]]) => {
    const runId = await service.startAccepted({
      scopeId: id,
      agent: 'antigravity',
      prompt,
      brains: handed.map((brain) => brain.scopeId),
    });
    const done = new Promise<void>((resolve) => waiting.set(runId, resolve));
    return { runId, done };
  };
  const log = async (folder: string) =>
    (await readFile(path.join(folder, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  return { base, files, brains, id, root, service, events, run, log };
}

test(
  'the irori agent on the Antigravity CLI hands a vault to its agent with irori call (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, id, root, service, events, run, log } = await handOffs(t);
    const [product] = brains;
    const { runId, done } = await run(
      'Hand over.\nrun: irori call vault-product "Tidy the notes."',
    );
    await done;
    const mine = events.filter((event) => event.runId === runId);
    assert.equal(mine.at(-1)?.outcome, 'completed', JSON.stringify(mine));
    // The vault agent ran in its own vault, on the same CLI, recorded in its scope.
    const handedPrompt = (await log(product.root)).find((call) => call.type === 'prompt').message;
    // The vault's introduction, then the task (ADR 039).
    assert.match(handedPrompt, /^irori: you are the agent of the "Product" vault/);
    assert.match(handedPrompt, /\n\nirori: the irori agent handed you this task\./);
    assert.ok(handedPrompt.endsWith('\n\nTidy the notes.'));
    // The hand-off is a conversation of the vault's own, apart from the person's,
    // titled with the task and naming the irori agent's conversation it came from.
    const [handed] = await service.conversationList(product.scopeId);
    assert.ok(handed && !('damaged' in handed));
    assert.equal(handed.origin, 'hand-off');
    assert.equal(handed.title, 'Tidy the notes.');
    const conversation = await service.conversation(product.scopeId, 'antigravity', handed.id);
    const mineId = mine.find((event) => event.conversationId)?.conversationId;
    const [origin] = (await service.conversationList(id)).filter(
      (row) => row.id === mineId,
    ) as ConversationSummary[];
    assert.ok(origin, 'the irori agent’s conversation is listed as its own');
    const metas = await conversationMetas(path.join(base, 'device'), await service.sessions());
    assert.ok(metas.some((meta) => meta.handedBy?.conversationId === mineId));
    assert.deepEqual(
      metas.find((meta) => meta.id === mineId)?.vaults,
      [product.scopeId],
      'the irori agent’s conversation names the vault its hand-off reached',
    );
    assert.ok(
      conversation.events.some(
        (event) =>
          event.role === 'user' &&
          handedPrompt.endsWith(`\n\n${event.text}`) &&
          event.text.startsWith('irori: the irori agent handed you'),
      ),
    );
    assert.ok(
      conversation.events.some((event) => event.type === 'done' && event.outcome === 'completed'),
    );
    const vaultRun = events.find(
      (event) => event.scopeId === product.scopeId && event.type === 'done',
    );
    assert.equal(vaultRun?.outcome, 'completed');
    // The window reads only Product again at the hand-off's end, every vault at the irori agent's.
    assert.equal(vaultRun?.handed, true);
    assert.equal(mine.at(-1)?.type, 'done');
    assert.equal(mine.at(-1)?.handed, undefined);
    // The command printed that run's words, and the irori agent answered with them.
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.code, 0);
    assert.equal(command.stdout, '日本語\u2028の応答\n');
    // The irori agent's log follows the hand-off as a task of the vault.
    const started = mine.find((event) => event.delegate?.state === 'started');
    assert.equal(started?.delegate?.scopeId, product.scopeId);
    assert.equal(started?.text, 'Tidy the notes.');
    const reported = mine.find((event) => event.delegate?.state === 'reported');
    assert.equal(reported?.delegate?.task, started?.delegate?.task);
    assert.equal(reported?.text, '日本語\u2028の応答');
    assert.ok(mine.some((event) => event.type === 'tool' && event.delegate?.state === 'working'));
    assert.equal(service.busy(product.scopeId), false);
    // Nothing was written in the irori agent's folder or the KB for the command.
    await assert.rejects(stat(path.join(root, 'irori')));
    assert.ok((await stat(path.join(base, 'device', 'agents', 'irori', 'bin', 'irori'))).isFile());
    assert.equal((await service.conversation(id, 'antigravity')).activeRunId, undefined);
  },
);

test(
  'the irori agent hands tasks to two vaults at once, each waiting for the other to start (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, root, events, run, log } = await handOffs(t);
    const [product, research] = brains;
    // Each vault agent, in its own vault, marks beside the vaults that it began,
    // then waits up to 10 s for the other's mark: only hand-offs running at the
    // same time both see it.
    const task = (mine: string, other: string) =>
      `'run: touch ../${mine}-began; i=0; while [ ! -f ../${other}-began ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; [ -f ../${other}-began ] && echo ${mine}-saw-${other}'`;
    const { runId, done } = await run(
      `Hand over.\nrun: irori call Product ${task('product', 'research')} & irori call Research ${task('research', 'product')} & wait`,
      [product, research],
    );
    await done;
    assert.equal(events.filter((event) => event.runId === runId).at(-1)?.outcome, 'completed');
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.match(command.stdout, /product-saw-research/, JSON.stringify(command));
    assert.match(command.stdout, /research-saw-product/, JSON.stringify(command));
    for (const brain of [product, research])
      assert.equal(
        events.find((event) => event.scopeId === brain.scopeId && event.type === 'done')?.outcome,
        'completed',
      );
  },
);

test(
  'a vault not handed to the request is refused, and stopping the irori agent stops its hand-off (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, id, root, service, events, run, log } = await handOffs(t);
    const [product, research] = brains;
    const refused = await run('run: irori call Research "Look around."');
    await refused.done;
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.code, 1);
    assert.match(command.stderr, /No vault named "Research" was handed to this request/);
    assert.equal(
      events.some((event) => event.scopeId === research.scopeId),
      false,
      'no run started in Research',
    );
    assert.equal(
      events.filter((event) => event.runId === refused.runId).at(-1)?.outcome,
      'completed',
    );

    // A hand-off that is still working stops with the irori agent's run.
    const held = await run('run: irori call Product "hold on"', [product, research]);
    await new Promise<void>((resolve) => {
      const check = () =>
        events.some((event) => event.scopeId === product.scopeId && event.type === 'tool')
          ? resolve()
          : setTimeout(check, 20);
      check();
    });
    assert.equal(service.busy(product.scopeId), true);
    await service.cancel(id);
    await held.done;
    const productDone = events.filter(
      (event) => event.scopeId === product.scopeId && event.type === 'done',
    );
    assert.equal(productDone.at(-1)?.outcome, 'cancelled');
    assert.equal(events.filter((event) => event.runId === held.runId).at(-1)?.outcome, 'cancelled');
    assert.equal(service.busy(product.scopeId), false);
  },
);
