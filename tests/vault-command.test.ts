import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { iroriBridge } from '../src/agents/irori-bridge';
import { commandLaunchers, loopbackServer, ReportedError } from '../src/agents/command-bridge';
import { vaultOf, type Delegation } from '../src/agents/delegation';
import { brainsCommandPreamble, handedTask } from '../prompts';
import { handOffCalls, handOffRun } from '../src/agents/hand-off-model';
import { ownAccount } from '../src/domain/providers';
import type { AgentModels } from '../src/domain/types';
import { FileService } from '../src/host/files';
import { YourAiService } from '../src/host/you';
import { AgentService, handedParts } from '../src/agents/service';
import type { AgentEvent, Space, StartRun } from '../src/domain/types';
import type { ConversationSummary, SubSession } from '../src/domain/conversation';
import { conversationMetas } from './fixtures/conversations';
import { until } from './fixtures/remote-hosts';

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

/** A CLI's list as Claude Code gives it: levels per model, one taking none. */
const claudeList: AgentModels = {
  models: [
    {
      id: 'opus',
      label: 'Opus',
      default: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'medium', 'high'] },
    { id: 'haiku', label: 'Haiku', efforts: [] },
  ],
  custom: false,
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
};

test('irori call takes vaults each followed by its task, with options for every task or one', () => {
  assert.deepEqual(handOffCalls(['Product', 'Tidy the notes.']), [
    { name: 'Product', task: 'Tidy the notes.', chosen: {} },
  ]);
  assert.deepEqual(handOffCalls(['--model', 'sonnet', 'Product', '--effort=low', 'Tidy.']), [
    { name: 'Product', task: 'Tidy.', chosen: { model: 'sonnet', effort: 'low' } },
  ]);
  // A lone vault without a task: the client found none on standard input either.
  assert.deepEqual(handOffCalls(['Product']), [{ name: 'Product', task: '', chosen: {} }]);
  // Several (ADR 094): options before the first vault are for every task, options
  // right after a vault for its task alone.
  assert.deepEqual(
    handOffCalls([
      '--model=haiku',
      '--effort',
      'low',
      'Product',
      'Find it.',
      'Research',
      '--model',
      'opus',
      'Analyse it.',
    ]),
    [
      { name: 'Product', task: 'Find it.', chosen: { model: 'haiku', effort: 'low' } },
      { name: 'Research', task: 'Analyse it.', chosen: { model: 'opus', effort: 'low' } },
    ],
  );
  // A task is one argument, whatever it looks like; the word after it names the next vault.
  assert.deepEqual(handOffCalls(['Product', '--model\nhaiku is it?']), [
    { name: 'Product', task: '--model\nhaiku is it?', chosen: {} },
  ]);
  assert.deepEqual(
    handOffCalls(['Product', 'Tidy', 'the', 'notes.']).map(({ name, task }) => [name, task]),
    [
      ['Product', 'Tidy'],
      ['the', 'notes.'],
    ],
  );
  assert.throws(
    () => handOffCalls(['Product', 'Read', '--model', 'x', 'Research', 'y']),
    /Options for one task go right after its vault: irori call <vault> --model <value>/,
  );
  assert.throws(() => handOffCalls(['--model']), /--model needs a value/);
  assert.throws(() => handOffCalls(['--effort', 'low', '--effort=high', 'P', 'x']), /given twice/);
  assert.throws(() => handOffCalls(['P', '--model', 'a', '--model=b', 'x']), /given twice/);
});

test('a hand-off runs on the irori agent’s model unless its call chose one the CLI takes', () => {
  const own = { model: 'opus', effort: 'max' };
  const on = (chosen: { model?: string; effort?: string }, list = claudeList) =>
    handOffRun(list, 'Claude Code', own, chosen);
  assert.deepEqual(on({}), own);
  // A level the chosen model does not take is left to the CLI; one it takes is kept.
  assert.deepEqual(on({ model: 'sonnet' }), { model: 'sonnet', chosen: true });
  assert.deepEqual(handOffRun(claudeList, 'Claude Code', { effort: 'low' }, { model: 'sonnet' }), {
    model: 'sonnet',
    effort: 'low',
    chosen: true,
  });
  assert.deepEqual(on({ model: 'sonnet', effort: 'medium' }), {
    model: 'sonnet',
    effort: 'medium',
    chosen: true,
  });
  // A level alone is the irori agent's model's, and leaves the vault's own model standing.
  assert.deepEqual(on({ effort: 'low' }), { model: 'opus', effort: 'low' });
  assert.deepEqual(handOffRun(claudeList, 'Claude Code', {}, { effort: 'xhigh' }), {
    effort: 'xhigh',
  });
  assert.throws(
    () => on({ model: 'gpt-fixture' }),
    /Claude Code has no model "gpt-fixture"\. Its models: opus, sonnet, haiku\./,
  );
  assert.throws(
    () => on({ model: 'sonnet', effort: 'max' }),
    /sonnet takes the effort levels low, medium, high, not "max"\./,
  );
  assert.throws(() => on({ model: 'haiku', effort: 'low' }), /haiku takes no effort level/);
  // A CLI that lists none takes any well-formed name, with its own levels.
  const typed: AgentModels = { models: [], custom: true, efforts: ['low', 'high'] };
  assert.deepEqual(on({ model: 'claude-sonnet-5-5', effort: 'high' }, typed), {
    model: 'claude-sonnet-5-5',
    effort: 'high',
    chosen: true,
  });
  assert.throws(() => on({ model: 'a b' }, typed), /"a b" is not a model name/);
});

test('the preamble offers the CLI’s models and levels for a hand-off, as far as irori knows them', () => {
  const brains = [{ name: 'Product', agent: 'vault-product', root: '/kb/p' }];
  const listed = brainsCommandPreamble(brains, [], {
    cli: 'Claude Code',
    own: { model: 'opus', effort: 'high' },
    models: claudeList,
  });
  assert.match(listed, /irori call --model <model> --effort <level> <vault> "<task>"/);
  assert.match(
    listed,
    /options before the first vault are for every task, and options right after a vault for its task alone: irori call <vault> --model <model> "<task>" <vault> "<task>"/,
  );
  assert.match(
    listed,
    /it works with yours \(opus, effort high\), unless its vault's own definition/,
  );
  assert.match(
    listed,
    /Models on Claude Code: opus \(the default; effort low, medium, high, xhigh, max\), sonnet \(effort low, medium, high\), haiku \(no effort level\)\./,
  );
  // The Antigravity CLI's models name their level: no effort is offered.
  const levelled = brainsCommandPreamble(brains, [], {
    cli: 'Antigravity CLI',
    own: {},
    models: { models: [{ id: 'gemini-3.8-flash-high', label: 'Flash' }], custom: false },
  });
  assert.match(levelled, /irori call --model <model> <vault> "<task>"/);
  assert.doesNotMatch(levelled, /--effort|thinking effort/);
  assert.match(levelled, /yours \(the default model\)/);
  // A list not read yet: the irori agent names a model, and a wrong one is refused.
  const unread = brainsCommandPreamble(brains, [], { cli: 'Codex', own: { model: 'gpt-x' } });
  assert.match(unread, /yours \(gpt-x, the default effort\)/);
  assert.match(unread, /Name a model as Codex names it\. An unknown one is refused/);
  // Without the CLI's terms, nothing is said of models.
  assert.doesNotMatch(brainsCommandPreamble(brains), /--model/);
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

test('a bridge decodes split UTF-8 characters before applying its character limit', async (t) => {
  let received = '';
  const bridge = await loopbackServer(2, async (body, response) => {
    received = body;
    response.end();
  });
  t.after(bridge.close);
  const bytes = Buffer.from('日本語');
  const post = request(bridge.url, { method: 'POST' });
  post.write(bytes.subarray(0, 1));
  post.end(bytes.subarray(1));
  await once(post, 'response');
  assert.equal(received, '日本');
});

test('irori call reaches only its own run’s bridge and prints the report', posixOnly, async (t) => {
  const base = await temp(t);
  const asked: string[][] = [];
  const bridge = await iroriBridge(
    path.join(base, 'data'),
    async ({ argv }) => {
      asked.push(argv);
      if (argv[1] === 'broken') throw Error('No vault named "broken" was handed to this request.');
      if (argv[1] === 'partly')
        throw new ReportedError('1 of 2 hand-offs did not complete: Research.', 'Two reports.');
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
  // After a model and an effort, too.
  await call(bridge.env, ['--model', 'sonnet', 'Product', '--effort=low'], 'Line three.\n');
  assert.deepEqual(asked.at(-1), [
    'call',
    '--model',
    'sonnet',
    'Product',
    '--effort=low',
    'Line three.\n',
  ]);
  // Several vaults, each with its task: standard input is not read (ADR 094).
  await call(bridge.env, ['Product', 'One.', 'Research', 'Two.'], 'Not a task.\n');
  assert.deepEqual(asked.at(-1), ['call', 'Product', 'One.', 'Research', 'Two.']);
  // A refused hand-off exits non-zero with the reason.
  const refused = await call(bridge.env, ['broken', 'x']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^irori: No vault named "broken"/);
  assert.equal(refused.stdout, '');
  // One that did not complete among several prints the reports it has, then the reason.
  assert.deepEqual(await call(bridge.env, ['partly', 'x', 'Research', 'y']), {
    code: 1,
    stdout: 'Two reports.\n',
    stderr: 'irori: 1 of 2 hand-offs did not complete: Research.\n',
  });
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
  assert.equal(asked.length, 6);
});

async function handOffs(t: TestContext) {
  const base = await temp(t);
  const home = path.join(base, 'home');
  await mkdir(home);
  const you = new YourAiService(path.join(base, 'device'), home);
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  for (const kind of ['agy', 'codex'])
    await writeFile(
      path.join(bin, kind),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run(${JSON.stringify(kind)}));\n`,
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
  // As an external tool's job starts it, a turn waits for its hand-offs' reports; with a
  // person there (`attended`), each hand-off is a sub-session and the turn ends (ADR 114).
  const run = async (
    prompt: string,
    handed = [brains[0]],
    on: Pick<StartRun, 'agent' | 'model' | 'effort' | 'account'> = { agent: 'antigravity' },
    attended = false,
    conversationId?: string,
  ) => {
    const runId = await service.startAccepted(
      {
        scopeId: id,
        ...on,
        prompt,
        brains: handed.map((brain) => brain.scopeId),
        ...(conversationId && { conversationId }),
      },
      undefined,
      undefined,
      !attended,
    );
    const done = new Promise<void>((resolve) => waiting.set(runId, resolve));
    return { runId, done };
  };
  const log = async (folder: string) => {
    const text = await readFile(path.join(folder, 'fixture-requests.jsonl'), 'utf8');
    // A line the fixture is still writing is read the next time.
    return text
      .slice(0, text.lastIndexOf('\n') + 1)
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };
  return { base, files, brains, id, root, service, events, run, log };
}

test('a handed message reads as its task, and irori’s words before it are kept apart', () => {
  const plain = handedTask('Tidy the inbox.\n\nThen the drafts.');
  const parts = handedParts(plain);
  assert.equal(parts?.task, 'Tidy the inbox.\n\nThen the drafts.');
  assert.equal(parts.preamble + parts.task, plain);
  assert.match(parts.preamble, /^irori: the irori agent handed you this task\./);
  // The vault's definition of its agent is irori's words too, whatever it says.
  const defined = handedTask('Tidy the inbox.', {
    file: '.claude/agents/vault-agent.md',
    instructions: 'File every note under wiki/.\n\nirori: be brief.',
  });
  const withDefinition = handedParts(defined);
  assert.equal(withDefinition?.task, 'Tidy the inbox.');
  assert.equal(withDefinition.preamble + withDefinition.task, defined);
  assert.match(withDefinition.preamble, /<\/vault-agent-definition>\n\n$/);
  // A person's own words are theirs, even when they quote irori.
  assert.equal(handedParts('Tidy the inbox.'), undefined);
  assert.equal(handedParts('irori: the irori agent handed you this task.'), undefined);
  assert.equal(handedParts(`Please read this:\n\n${plain}`), undefined);
});

test('a hand-off names the definition that puts its prompt over the limit', async (t) => {
  const { service, brains } = await handOffs(t);
  const { root, scopeId } = brains[0];
  const file = path.join(root, '.claude/agents/vault-agent.md');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, '---\ndescription: Review.\n---\n' + 'x'.repeat(3000));
  const task = { scopeId, agent: 'codex', access: 'full-access', task: 'y'.repeat(29000) } as const;
  await assert.rejects(service.startHanded(task, {}), /vault-agent\.md.*32000/);
});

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
    // The vault's view of it reads the task alone; irori's words before it, which the
    // CLI heard, stay with the message, as they do with the one the run published.
    for (const messages of [conversation.events, events]) {
      const message = messages.find(
        (event) => event.role === 'user' && event.conversationId !== mineId && event.preamble,
      );
      assert.equal(message?.text, 'Tidy the notes.');
      assert.match(message.preamble!, /^irori: the irori agent handed you this task\./);
      assert.ok(handedPrompt.endsWith(`\n\n${message.preamble}${message.text}`));
    }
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

// ADR 094: one call hands tasks to several vaults at once, which a CLI that runs
// its shell commands one after another cannot do with a call per vault.
test(
  'one irori call hands tasks to two vaults at once, each with its own choice, and prints each report under its vault (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, root, events, run, log } = await handOffs(t);
    const [product, research] = brains;
    // Each vault agent marks beside the vaults that it began, then waits up to
    // 10 s for the other's mark: only hand-offs running at the same time both see it.
    const task = (mine: string, other: string) =>
      `'run: touch ../${mine}-began; i=0; while [ ! -f ../${other}-began ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; [ -f ../${other}-began ] && echo ${mine}-saw-${other}'`;
    const codex = { agent: 'codex', model: 'gpt-fixture', effort: 'xhigh' } as const;
    const { runId, done } = await run(
      `run: irori call --effort low Product ${task('product', 'research')} Research --model gpt-other --effort medium ${task('research', 'product')}`,
      [product, research],
      codex,
    );
    await done;
    const mine = events.filter((event) => event.runId === runId);
    assert.equal(mine.at(-1)?.outcome, 'completed', JSON.stringify(mine));
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.deepEqual(
      { code: command.code, stdout: command.stdout, stderr: command.stderr },
      {
        code: 0,
        stdout:
          'irori: the report of Product\nproduct-saw-research\n\nirori: the report of Research\nresearch-saw-product\n',
        stderr: '',
      },
    );
    // The options before the first vault went to both tasks; Research's own over them.
    const ranOn = async (folder: string) =>
      (await log(folder))
        .filter((entry) => entry.type === 'prompt')
        .map(({ model, effort }) => ({ model, effort }));
    assert.deepEqual(await ranOn(product.root), [{ model: 'gpt-fixture', effort: 'low' }]);
    assert.deepEqual(await ranOn(research.root), [{ model: 'gpt-other', effort: 'medium' }]);
    // The irori agent's log follows both as tasks of their vaults.
    for (const brain of [product, research])
      assert.deepEqual(
        mine
          .filter((event) => event.delegate?.scopeId === brain.scopeId && event.type === 'status')
          .map((event) => event.delegate?.state),
        ['started', 'reported'],
      );
  },
);

test(
  'a call to several vaults starts none when one is wrong, and prints the reports it has when one fails (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, root, events, run, log } = await handOffs(t);
    const [product, research] = brains;
    const commands = async () => (await log(root)).filter((call) => call.type === 'command');
    const refused = await run(
      'run: irori call Product "Tidy." Nowhere "Read."; irori call Product "Tidy." vault-product "Again."; irori call Product Tidy the notes.; irori call Product "Tidy." Research',
      [product, research],
    );
    await refused.done;
    const [wrong] = await commands();
    assert.equal(wrong.code, 1);
    assert.equal(wrong.stdout, '');
    assert.match(
      wrong.stderr,
      /^irori: No vault named "Nowhere" was handed to this request\. Use one of: .*\. Each vault is followed by its task, one argument in quotes\.$/m,
    );
    assert.match(wrong.stderr, /^irori: The Product vault is named twice\./m);
    // Unquoted words read as vaults and tasks: refused with how to quote the task.
    assert.match(wrong.stderr, /^irori: No vault named "the" .* one argument in quotes\.$/m);
    assert.match(wrong.stderr, /^irori: "Research" has no task\. Follow each vault with its task/m);
    assert.equal(
      events.some(
        (event) => event.scopeId === product.scopeId || event.scopeId === research.scopeId,
      ),
      false,
      'no run started in either vault',
    );

    // A hand-off that fails does not lose the other's report; the call exits non-zero.
    const partly = await run('run: irori call Product "run: echo tidied" Research "Please fail."', [
      product,
      research,
    ]);
    await partly.done;
    const failed = (await commands()).at(-1);
    assert.equal(failed.code, 1);
    assert.match(
      failed.stdout,
      /^irori: the report of Product\ntidied\n\nirori: no report from Research\nThe Research agent did not finish: .+\n$/,
    );
    assert.equal(failed.stderr, 'irori: 1 of 2 hand-offs did not complete: Research.\n');
    assert.equal(
      events.find((event) => event.scopeId === product.scopeId && event.type === 'done')?.outcome,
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
    // Work is running in Product only. Research is in the run's reach and nothing
    // works there, so a pull or a routine's step in it goes on (ADR 114).
    assert.equal(service.working(product.scopeId), true);
    assert.equal(service.busy(research.scopeId), true);
    assert.equal(service.working(research.scopeId), false);
    await service.cancel(id);
    await held.done;
    const productDone = events.filter(
      (event) => event.scopeId === product.scopeId && event.type === 'done',
    );
    assert.equal(productDone.at(-1)?.outcome, 'cancelled');
    assert.equal(events.filter((event) => event.runId === held.runId).at(-1)?.outcome, 'cancelled');
    // The irori agent's log says the person stopped it, not that it failed.
    const handed = events.filter((event) => event.runId === held.runId && event.delegate);
    assert.equal(handed.at(-1)?.delegate?.state, 'stopped');
    assert.equal(service.busy(product.scopeId), false);
    assert.equal(service.working(product.scopeId), false);
  },
);

test(
  'a hand-off starts once Git, a save and a connection have ended, and not twice in one vault (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, id, root, service, events, run, log } = await handOffs(t);
    const [product] = brains;
    const inProduct = () => events.filter((event) => event.scopeId === product.scopeId);
    const until = async (check: () => boolean, what: string) => {
      for (let n = 0; n < 1500; n++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw Error(`Timed out waiting for ${what}`);
    };
    // A pull is in progress: what a person's own run waits for, a hand-off waits for too.
    let git = true;
    let asked = 0;
    service.mayStart = () => {
      asked++;
      if (git) throw Error('A pull is in progress.');
    };
    // While the first hand-off waits to start, the vault takes no second one of this run.
    const first = path.join(base, 'first-waits');
    const second = path.join(base, 'second-answered');
    const waited = await run(
      `run: irori call Product "run: echo tidied" & while [ ! -e '${first}' ]; do sleep 0.1; done; irori call Product "run: echo again"; touch '${second}'; wait`,
    );
    await until(() => asked > 0, 'the hand-off to wait');
    await writeFile(first, '');
    await until(() => existsSync(second), 'the second hand-off to be answered');
    assert.equal(inProduct().length, 0, 'no run started in Product');
    assert.equal(service.working(product.scopeId), false);
    git = false;
    await waited.done;
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.match(command.stdout, /tidied/);
    assert.doesNotMatch(command.stdout, /again/);
    assert.match(command.stderr, /The Product agent is already working on a hand-off/);
    assert.equal(inProduct().filter((event) => event.type === 'done').length, 1);
    assert.equal(inProduct().at(-1)?.outcome, 'completed');

    // Stopped while it waits, the hand-off never starts.
    git = true;
    const before = asked;
    const stopped = await run('run: irori call Product "run: echo never"');
    await until(() => asked > before, 'the hand-off to wait again');
    await service.cancel(id);
    await stopped.done;
    git = false;
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(inProduct().filter((event) => event.type === 'done').length, 1);
    assert.equal(service.busy(product.scopeId), false);
  },
);

/** The person's turns in one conversation of the irori agent, whose hand-offs are sub-sessions. */
async function session(t: TestContext) {
  const made = await handOffs(t);
  const { id, service, events, brains } = made;
  const conversationId = service.createConversation(id, 'antigravity');
  const told: SubSession[][] = [];
  service.subSessionsChanged = (conversation, subs) => {
    if (conversation === conversationId) told.push(subs);
  };
  const turn = (prompt: string, handed = [brains[0]]) =>
    made.run(prompt, handed, undefined, true, conversationId);
  /** The turns of the conversation that ended, the person's and those irori started. */
  const ended = () => events.filter((event) => event.scopeId === id && event.type === 'done');
  const reports = () => events.filter((event) => event.role === 'user' && event.delegate);
  const subs = async () =>
    (await service.conversation(id, 'antigravity', conversationId)).subSessions ?? [];
  return { ...made, conversationId, told, turn, ended, reports, subs };
}

test(
  'a person’s turn hands a vault its task as a sub-session and ends, and the report brings a turn of its own (protocol fixture)',
  posixOnly,
  async (t) => {
    const {
      base,
      brains,
      id,
      root,
      service,
      events,
      log,
      conversationId,
      told,
      turn,
      ended,
      subs,
    } = await session(t);
    const [product] = brains;
    const asked = 'Hand over.\nrun: irori call vault-product "Tidy the notes."';
    const first = await turn(asked);
    await first.done;
    const mine = events.filter((event) => event.runId === first.runId);
    assert.equal(mine.at(-1)?.outcome, 'completed', JSON.stringify(mine));
    // The command answered at once, without the report: the turn did not wait for it.
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.code, 0, command.stderr);
    assert.match(
      command.stdout,
      /^Handed to Product\. It works as a sub-session of this conversation\.\nYou do not wait\./,
    );
    const started = mine.find((event) => event.delegate?.state === 'started');
    assert.equal(started?.delegate?.scopeId, product.scopeId);
    assert.equal(started?.text, 'Tidy the notes.');
    assert.ok(!mine.some((event) => event.delegate && event.delegate.state !== 'started'));
    // The person was told how to hand work in these words.
    const heard = (await log(root)).filter((call) => call.type === 'prompt');
    assert.match(heard[0].message, /as a sub-session of this conversation and answers at once/);
    // The report is the request of a turn irori starts in the same conversation.
    await until(() => ended().length === 2);
    const report = events.find((event) => event.role === 'user' && event.delegate);
    assert.equal(report?.conversationId, conversationId);
    assert.notEqual(report?.runId, first.runId);
    assert.deepEqual(report?.delegate, {
      scopeId: product.scopeId,
      task: started!.delegate!.task,
      state: 'reported',
    });
    // Views read the vault agent's words; irori's words before them stay with the message.
    assert.equal(report?.text, '日本語\u2028の応答');
    assert.match(
      report!.preamble!,
      /^irori: the report of Product, the sub-session you handed "Tidy the notes\."\. It finished\. The person did not send this message/,
    );
    const prompts = (await log(root)).filter((call) => call.type === 'prompt');
    assert.equal(prompts.length, 2);
    assert.ok(prompts[1].message.endsWith(`${report!.preamble}${report!.text}`));
    // It goes on in the conversation's own CLI session.
    assert.ok(prompts[1].args.includes('--conversation'), prompts[1].args.join(' '));
    assert.equal(ended()[1].outcome, 'completed');
    const read = await service.conversation(id, 'antigravity', conversationId);
    const kept = read.events.find((event) => event.role === 'user' && event.delegate);
    assert.equal(kept?.text, report?.text);
    assert.equal(kept?.preamble, report?.preamble);
    assert.deepEqual(kept?.delegate, report?.delegate);
    // What the person asked stays the conversation's request, and its queue was not used.
    const metas = await conversationMetas(path.join(base, 'device'), await service.sessions());
    assert.equal(metas.find((meta) => meta.id === conversationId)?.request, asked);
    assert.deepEqual(read.queued, []);
    // The windows heard it start, end, and be read.
    assert.deepEqual(
      told.map((list) => list.map((sub) => [sub.label, sub.state])),
      [[['Tidy the notes.', 'working']], [['Tidy the notes.', 'reported']], []],
    );
    assert.deepEqual(await subs(), []);
    assert.equal(service.working(product.scopeId), false);
    // The vault's own conversation of it names the session it belongs to.
    assert.ok(metas.some((meta) => meta.handedBy?.conversationId === conversationId));
  },
);

test(
  'a report waits while its session’s account is being signed out of, and starts no turn meanwhile (protocol fixture)',
  posixOnly,
  async (t) => {
    const { id, service, events, conversationId, turn, ended, reports } = await session(t);
    // Held from the moment the person's turn has ended: the report finds its account held.
    let held = true;
    service.accountHeld = (agent) => held && agent === 'antigravity' && ended().length > 0;
    const first = await turn('Hand over.\nrun: irori call vault-product "Tidy the notes."');
    await first.done;
    await until(() => service.reportsWaiting);
    // Looked at several times since, no turn was started for it and refused.
    await new Promise((resolve) => setTimeout(resolve, 1800));
    assert.equal(service.reportsWaiting, true);
    assert.equal(ended().length, 1);
    assert.deepEqual(reports(), []);
    assert.ok(
      !events.some((event) => event.scopeId === id && event.type === 'error'),
      'nothing was said of a turn that could not start',
    );
    // Let go, the account takes the report in a turn of its own.
    held = false;
    await until(() => ended().length === 2);
    assert.equal(ended()[1].outcome, 'completed');
    assert.equal(reports()[0]?.conversationId, conversationId);
    assert.equal(service.reportsWaiting, false);
  },
);

test(
  'a sub-session takes one task of its conversation at a time, is stopped alone, and stops with its conversation (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, id, root, service, events, log, conversationId, turn, ended, reports, subs } =
      await session(t);
    const [product] = brains;
    const inProduct = () => events.filter((event) => event.scopeId === product.scopeId);
    const commands = async () => (await log(root)).filter((call) => call.type === 'command');
    // The vault agent works on while the turn that handed its task ends.
    const hand = `run: irori call Product "$(printf 'Wait here.\\nhold')"`;
    await (
      await turn(hand)
    ).done;
    assert.equal(ended().length, 1);
    const [working] = await subs();
    assert.deepEqual(
      [working.scopeId, working.label, working.state],
      [product.scopeId, 'Wait here.', 'working'],
    );
    // A run works in the vault: what rewrites its files waits, as for any run there.
    assert.equal(service.working(product.scopeId), true);
    // The conversation does not wait: the person writes on, and the vault takes no second task of it.
    await (
      await turn('run: irori call Product "Another."')
    ).done;
    assert.equal(ended().length, 2);
    const refused = (await commands()).at(-1);
    assert.equal(refused.code, 1);
    assert.match(
      refused.stderr,
      /The Product agent is already working as a sub-session of this conversation/,
    );
    // Stopped alone, it tells the conversation's agent in a turn of its own.
    await service.stopSubSession(working.task);
    await until(() => ended().length === 3);
    assert.equal(inProduct().at(-1)?.outcome, 'cancelled');
    assert.deepEqual(
      reports().map((event) => event.delegate),
      [{ scopeId: product.scopeId, task: working.task, state: 'stopped' }],
    );
    assert.match(
      reports()[0].preamble!,
      /you handed "Wait here\."\. The person stopped it before it finished: do not hand that task again unless they ask\./,
    );
    assert.deepEqual(await subs(), []);
    assert.equal(service.working(product.scopeId), false);

    // A conversation that is stopped stops its sub-sessions, and nothing goes on by itself.
    await (
      await turn(hand)
    ).done;
    const [again] = await subs();
    assert.equal(again.state, 'working');
    const held = await turn('hold');
    await until(() => events.some((event) => event.runId === held.runId && event.type === 'tool'));
    await service.cancel(id, conversationId);
    await held.done;
    const stopped = events.filter((event) => event.runId === held.runId && event.delegate);
    assert.deepEqual(
      stopped.map((event) => event.delegate),
      [{ scopeId: product.scopeId, task: again.task, state: 'stopped' }],
      'the turn that was stopped says its sub-session stopped with it',
    );
    await until(() => inProduct().at(-1)?.type === 'done');
    assert.equal(inProduct().at(-1)?.outcome, 'cancelled');
    const turns = ended().length;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(ended().length, turns, 'no turn started by itself');
    assert.equal(reports().length, 1);
    assert.deepEqual(await subs(), []);
    assert.equal(service.working(product.scopeId), false);
  },
);

test(
  'a conversation whose turn has ended is at work while a sub-session of it is: it stops as a whole, is not rewound or deleted, and is told when its vault is stopped (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, id, service, events, conversationId, turn, ended, reports, subs } =
      await session(t);
    const [product] = brains;
    const stoppedInProduct = () =>
      events.filter(
        (event) =>
          event.scopeId === product.scopeId &&
          event.type === 'done' &&
          event.outcome === 'cancelled',
      ).length;
    const hand = `run: irori call Product "$(printf 'Wait here.\\nhold')"`;
    const first = await turn(hand);
    await first.done;
    assert.equal((await subs())[0]?.state, 'working');
    // No turn runs in it, yet it is at work: its row says so, and quitting asks first.
    const row = (await service.conversationList(id)).find((row) => row.id === conversationId);
    assert.ok(row && !('damaged' in row));
    assert.equal(row.running, false);
    assert.equal(row.subSessionsAtWork, 1);
    assert.equal(service.anyBusy, true);
    // The turn that handed the task is not taken back from under it, and the conversation stays.
    const asked = events.find((event) => event.runId === first.runId && event.role === 'user');
    await assert.rejects(
      service.rewind(id, conversationId, asked!.id!),
      /sub-session of this conversation is working|サブセッションが作業中/,
    );
    await assert.rejects(
      service.deleteConversation(conversationId),
      /Stop the run before deleting|停止してから削除/,
    );
    // Stopped with no turn in progress, the conversation stops its sub-session, and nothing reports.
    await service.cancel(id, conversationId);
    await until(() => stoppedInProduct() === 1);
    assert.deepEqual(await subs(), []);
    await until(() => !service.anyBusy);

    const turns = ended().length;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(ended().length, turns, 'no turn started by itself');
    assert.equal(reports().length, 0);

    // The vault's runs stopped alone leave the conversation going: it is told, as for one sub-session.
    await (
      await turn(hand)
    ).done;
    assert.equal((await subs())[0]?.state, 'working');
    await service.cancel(product.scopeId);
    await until(() => stoppedInProduct() === 2);
    await until(() => reports().length === 1);
    assert.equal(reports()[0].delegate?.state, 'stopped');
    await until(() => ended().length === turns + 2);
    assert.deepEqual(await subs(), []);
    await until(() => !service.anyBusy);
    const after = (await service.conversationList(id)).find((row) => row.id === conversationId);
    assert.ok(after && !('damaged' in after));
    assert.equal(after.subSessionsAtWork, undefined);
    // With nothing of it at work, it is rewound and deleted as any conversation.
    await service.rewind(id, conversationId, asked!.id!);
    await service.deleteConversation(conversationId);
  },
);

test(
  'a report waits for the conversation’s turn and for what the person queued (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, id, service, events, conversationId, turn, ended, reports, subs } =
      await session(t);
    const [product] = brains;
    const first = await turn('run: irori call Product "Tidy."; sleep 1');
    // The person queues an instruction while the turn works: it goes before any report.
    await service.queueMessage({
      scopeId: id,
      agent: 'antigravity',
      conversationId,
      prompt: 'Queued by the person.',
      brains: [product.scopeId],
    });
    await first.done;
    await until(async () => (await subs())[0]?.state === 'reported');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(reports().length, 0, 'the report waits behind the queue');
    assert.equal(ended().length, 1);
    await service.startNextQueued(id, conversationId);
    await until(() => ended().length === 3);
    const said = events
      .filter((event) => event.role === 'user' && event.conversationId === conversationId)
      .map((event) => (event.delegate ? `report:${event.delegate.state}` : event.text));
    assert.deepEqual(said.slice(1), ['Queued by the person.', 'report:reported']);
    assert.deepEqual(await subs(), []);
  },
);

test(
  'a conversation that goes on by itself hands no more work after twelve turns, until the person writes (protocol fixture)',
  { ...posixOnly, timeout: 120000 },
  async (t) => {
    const { base, brains, root, log, turn, ended, reports, subs } = await session(t);
    const [product] = brains;
    // Each report is a line that hands the vault the same task again: with nobody there,
    // a report would bring a hand-off that brings a report, without end.
    const again = 'run: irori call Product "run: cat ../again.txt"';
    await writeFile(path.join(base, 'again.txt'), `${again}\n`);
    await (
      await turn(again)
    ).done;
    const refusal = async () =>
      (await log(root))
        .filter((call) => call.type === 'command')
        .find((call) => /has gone on by itself for 12 turns/.test(call.stderr));
    await until(refusal, 100000);
    const commands = (await log(root)).filter((call) => call.type === 'command');
    // The person's turn and eleven of irori's handed work; its twelfth turn could not.
    assert.equal(commands.filter((call) => call.code === 0).length, 12);
    assert.equal(commands.at(-1).code, 1);
    assert.equal(reports().length, 12);
    await until(() => ended().length === 13);
    assert.deepEqual(await subs(), []);
    assert.equal(
      (await log(product.root)).filter((call) => call.type === 'prompt').length,
      12,
      'the vault agent worked twelve times, and not again',
    );
    // The person writes: work is handed again.
    await (
      await turn('run: irori call Product "Tidy."')
    ).done;
    assert.equal((await log(root)).filter((call) => call.type === 'command').at(-1).code, 0);
    await until(() => ended().length === 15);
  },
);

test(
  'the irori agent chooses a hand-off’s model and effort, over the vault’s own model (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, root, events, run, log } = await handOffs(t);
    const [product, research] = brains;
    // Research's own definition of its agent names a model in Codex's terms.
    await mkdir(path.join(research.root, '.codex', 'agents'), { recursive: true });
    await writeFile(
      path.join(research.root, '.codex', 'agents', 'vault-agent.toml'),
      'name = "vault-agent"\ndescription = "Research."\nmodel = "gpt-other"\ndeveloper_instructions = "Look closely."\n',
    );
    const codex = { agent: 'codex', model: 'gpt-fixture', effort: 'xhigh' } as const;
    const first = await run(
      'run: irori call --model gpt-other --effort low Product "Tidy." && irori call Research "Look." && irori call --model gpt-fixture Research "Again."',
      [product, research],
      codex,
    );
    await first.done;
    const mine = events.filter((event) => event.runId === first.runId);
    assert.equal(mine.at(-1)?.outcome, 'completed', JSON.stringify(mine));
    const prompts = async (folder: string) =>
      (await log(folder)).filter((entry) => entry.type === 'prompt');
    // Chosen for the task: the model and level the call named.
    assert.deepEqual(
      (await prompts(product.root)).map(({ model, effort }) => ({ model, effort })),
      [{ model: 'gpt-other', effort: 'low' }],
    );
    // Not chosen: the vault's own model, with the irori agent's level; chosen: the call's model.
    assert.deepEqual(
      (await prompts(research.root)).map(({ model, effort }) => ({ model, effort })),
      [
        { model: 'gpt-other', effort: 'xhigh' },
        { model: 'gpt-fixture', effort: 'xhigh' },
      ],
    );
    // The list read for that call is in the next request's words; a wrong choice is refused
    // with the reason, and nothing starts in the vault.
    const second = await run(
      'run: irori call --model nope Product "x"; irori call --model gpt-other --effort max Product "x"',
      [product, research],
      codex,
    );
    await second.done;
    const request = (await prompts(root)).at(-1).message as string;
    assert.match(
      request,
      /Models on Codex: gpt-fixture \(effort low, medium, high, xhigh\), gpt-other \(effort low, medium, high, xhigh\)\./,
    );
    assert.match(request, /it works with yours \(gpt-fixture, effort xhigh\)/);
    const refused = (await log(root)).filter((entry) => entry.type === 'command').at(-1);
    assert.match(
      refused.stderr,
      /Codex has no model "nope"\. Its models: gpt-fixture, gpt-other\./,
    );
    assert.match(
      refused.stderr,
      /gpt-other takes the effort levels low, medium, high, xhigh, not "max"\./,
    );
    assert.equal((await prompts(product.root)).length, 1);
  },
);

test(
  'a hand-off runs with the account of the run that hands it (protocol fixture)',
  { ...posixOnly, timeout: 60000 },
  async (t) => {
    // The CLI's own account is the one with no folder named, whatever this shell names.
    const named = process.env.CODEX_HOME;
    delete process.env.CODEX_HOME;
    t.after(() => {
      if (named !== undefined) process.env.CODEX_HOME = named;
    });
    const { brains, root, service, events, run, log } = await handOffs(t);
    const [product] = brains;
    const work = await service.accounts.add('codex', 'Work');
    const folder = service.accounts.folder(work.id);
    const homes = async (place: string) =>
      (await log(place))
        .filter((entry) => entry.type === 'prompt')
        .map((entry) => entry.home ?? '');
    const first = await run("run: irori call Product 'run: echo there'", [product], {
      agent: 'codex',
      account: work.id,
    });
    await first.done;
    const mine = events.filter((event) => event.runId === first.runId);
    assert.equal(mine.at(-1)?.outcome, 'completed', JSON.stringify(mine));
    // The irori agent's own run, and the vault agent's it handed the task to.
    assert.deepEqual(await homes(root), [folder]);
    assert.deepEqual(await homes(product.root), [folder]);
    // Handed by a run on the CLI's own account, the vault's agent takes the CLI's own.
    const conversationId = mine.find((event) => event.conversationId)!.conversationId!;
    const second = await run(
      "run: irori call Product 'run: echo again'",
      [product],
      { agent: 'codex', account: ownAccount },
      false,
      conversationId,
    );
    await second.done;
    assert.equal(
      events.filter((event) => event.runId === second.runId).at(-1)?.outcome,
      'completed',
    );
    assert.deepEqual(await homes(product.root), [folder, '']);
  },
);

test(
  'a report’s turn and a hand-off are not what the person last used a place with (protocol fixture)',
  { ...posixOnly, timeout: 60000 },
  async (t) => {
    const named = process.env.CODEX_HOME;
    delete process.env.CODEX_HOME;
    t.after(() => {
      if (named !== undefined) process.env.CODEX_HOME = named;
    });
    const { brains, id, root, service, events, run, log } = await handOffs(t);
    const [product] = brains;
    const work = await service.accounts.add('codex', 'Work');
    const folder = service.accounts.folder(work.id);
    const ended = () => events.filter((event) => event.scopeId === id && event.type === 'done');
    const starts = async () => {
      const next = service.createConversation(id, 'codex');
      return (await service.conversation(id, 'codex', next)).account;
    };
    // The report of the first conversation's sub-session waits: its account is held
    // from the moment the person's turn has ended.
    let held = true;
    service.accountHeld = (agent, account) =>
      held && agent === 'codex' && account === work.id && ended().length > 0;
    const first = service.createConversation(id, 'codex');
    const handing = await run(
      "run: irori call Product 'run: echo there'",
      [product],
      { agent: 'codex', account: work.id },
      true,
      first,
    );
    await handing.done;
    await until(() => service.reportsWaiting);
    // The person's turn made the account the place's last; the vault it handed work to,
    // which ran with it too, was not used by the person.
    assert.equal(await starts(), work.id);
    assert.equal(await service.accounts.lastIn(product.scopeId, 'codex'), undefined);
    // Meanwhile the person begins another conversation with the CLI's own.
    const second = service.createConversation(id, 'codex');
    const own = await run(
      'run: echo here',
      [],
      { agent: 'codex', account: ownAccount },
      true,
      second,
    );
    await own.done;
    assert.equal(await starts(), undefined);
    // The report then comes to the first, in a turn irori starts with its account.
    held = false;
    await until(() => ended().length === 3);
    assert.equal(ended()[2].outcome, 'completed');
    const homes = (await log(root))
      .filter((entry) => entry.type === 'prompt')
      .map((entry) => entry.home ?? '');
    assert.deepEqual(homes, [folder, '', folder]);
    // That turn was not the person's: a new conversation still starts with the CLI's own.
    assert.equal(await starts(), undefined);
  },
);
