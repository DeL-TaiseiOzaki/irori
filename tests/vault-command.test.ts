import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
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

/**
 * Runs the `irori` command as a CLI's shell would: by name, from the run's PATH. Its
 * standard input is left open without `input`, as some CLIs leave it.
 */
function irori(env: NodeJS.ProcessEnv, args: string[], cwd: string, input?: string) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = execFile('irori', args, { env, cwd }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, stdout, stderr }),
    );
    if (input !== undefined) child.stdin?.end(input);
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

test(
  'the irori command passes its words, folder and task to its own run alone, and prints the report or the reason',
  posixOnly,
  async (t) => {
    const base = await realpath(await temp(t));
    const asked: string[][] = [];
    const bridge = await iroriBridge(
      path.join(base, 'data'),
      async ({ argv, cwd }) => {
        asked.push(argv);
        if (argv[1] === 'broken')
          throw Error('No vault named "broken" was handed to this request.');
        if (argv[1] === 'partly')
          throw new ReportedError('1 of 2 hand-offs did not complete: Research.', 'Two reports.');
        return JSON.stringify({ argv, cwd });
      },
      { PATH: process.env.PATH },
    );
    t.after(bridge.close);
    // The launcher lives in irori's data directory, private to the person.
    assert.equal(bridge.bin, path.join(base, 'data', 'agents', 'irori', 'bin'));
    assert.equal((await stat(path.join(bridge.bin, 'irori'))).mode & 0o777, 0o700);
    assert.ok(bridge.env.PATH!.startsWith(bridge.bin + path.delimiter));

    const options = ['call', '--model', 'sonnet', 'Product', '--effort=low'];
    const several = ['call', 'Product', 'One.', 'Research', 'Two.'];
    const heard = (argv: string[]) => ({
      code: 0,
      stdout: `${JSON.stringify({ argv, cwd: base })}\n`,
      stderr: '',
    });
    const forged = bridge.url.replace(/\/[^/]+$/, '/forged');
    // Each starts the launcher and its runtime, so they run side by side.
    const cases: [string, NodeJS.ProcessEnv, string[], string | undefined, object][] = [
      // Any other form leaves standard input alone, open or not.
      ['words', bridge.env, ['list', 'two words'], undefined, heard(['list', 'two words'])],
      // A lone vault's task may come on standard input, after its options too; with a task
      // for each vault, standard input is not read (ADR 094).
      ['piped', bridge.env, options, 'One.\nTwo.\n', heard([...options, 'One.\nTwo.\n'])],
      ['several', bridge.env, several, 'Not a task.\n', heard(several)],
      [
        'refused',
        bridge.env,
        ['call', 'broken', 'x'],
        '',
        {
          code: 1,
          stdout: '',
          stderr: 'irori: No vault named "broken" was handed to this request.\n',
        },
      ],
      // One that did not complete among several prints the reports it has, then the reason.
      [
        'partly',
        bridge.env,
        ['call', 'partly', 'x', 'Research', 'y'],
        '',
        {
          code: 1,
          stdout: 'Two reports.\n',
          stderr: 'irori: 1 of 2 hand-offs did not complete: Research.\n',
        },
      ],
      // Without the run's URL, or with another token, nothing reaches irori.
      [
        'outside a run',
        { PATH: bridge.env.PATH },
        ['call', 'outside', 'x'],
        '',
        {
          code: 1,
          stdout: '',
          stderr: 'irori: only an agent run that irori started can use this command.\n',
        },
      ],
      [
        'a forged token',
        { ...bridge.env, IRORI_COMMAND: forged },
        ['call', 'forged', 'x'],
        '',
        { code: 1, stdout: '', stderr: 'irori: Not found\n' },
      ],
    ];
    await Promise.all(
      cases.map(async ([name, env, args, input, answer]) =>
        assert.deepEqual(await irori(env, args, base, input), answer, name),
      ),
    );
    assert.deepEqual(asked.map((argv) => argv[1]).sort(), [
      '--model',
      'Product',
      'broken',
      'partly',
      'two words',
    ]);
  },
);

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
  /** What the stand-ins of a folder logged: the whole lines, as one may be writing its next. */
  const log = async (folder: string) =>
    (await readFile(path.join(folder, 'fixture-requests.jsonl'), 'utf8'))
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line));
  return { base, files, you, brains, id, root, service, events, run, log };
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
  'a hand-off a turn waits for runs in the vault as its agent, is a conversation of the vault’s own, and answers the call with its report (protocol fixture)',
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
    // The vault's view of it, now and read again, has the task alone; irori's words
    // before it stay with the message.
    for (const messages of [conversation.events, events]) {
      const message = messages.find(
        (event) => event.role === 'user' && event.conversationId !== mineId && event.preamble,
      );
      assert.equal(message?.text, 'Tidy the notes.');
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
  'a call that names a vault not handed over, or one twice, starts nothing, and one to several prints the reports it has when one fails (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, root, events, run, log } = await handOffs(t);
    const [product, research] = brains;
    const commands = async () => (await log(root)).filter((call) => call.type === 'command');
    // Research is registered, and not handed to this request.
    const refused = await run(
      'run: irori call Product "Tidy." Research "Read."; irori call Product "Tidy." vault-product "Again."; irori call Product "Tidy." Research; irori call Research "Read."',
    );
    await refused.done;
    const [wrong] = await commands();
    assert.equal(wrong.code, 1);
    assert.equal(wrong.stdout, '');
    assert.match(
      wrong.stderr,
      /^irori: No vault named "Research" was handed to this request\. .* Each vault is followed by its task, one argument in quotes\.$/m,
    );
    assert.match(wrong.stderr, /^irori: The Product vault is named twice\./m);
    assert.match(wrong.stderr, /^irori: "Research" has no task\./m);
    // Called alone, it is refused in the same words, which say nothing of several.
    assert.match(
      wrong.stderr,
      /^irori: No vault named "Research" was handed to this request\. Use one of: [^.]*\.$/m,
    );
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
  'stopping the irori agent stops the hand-off it waits for, and its log says stopped (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, id, service, events, run } = await handOffs(t);
    const [product, research] = brains;
    const held = await run('run: irori call Product "hold on"', [product, research]);
    await until(() =>
      events.some((event) => event.scopeId === product.scopeId && event.type === 'tool'),
    );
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
  'a hand-off waits for Git, a save or a connection to end, takes no second task of its turn meanwhile, and never starts once stopped (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, id, root, service, events, run, log } = await handOffs(t);
    const [product] = brains;
    const inProduct = () => events.filter((event) => event.scopeId === product.scopeId);
    const ended = () => inProduct().filter((event) => event.type === 'done');
    // A pull is in progress: what a person's own run waits for, a hand-off waits for too.
    let git = true;
    let asked = 0;
    service.mayStart = () => {
      asked++;
      if (git) throw Error('A pull is in progress.');
    };
    // Of two calls at once one waits to start, and the vault takes no second one of this run.
    const refused = path.join(base, 'refused');
    const call = `irori call Product "run: echo tidied" || touch '${refused}'`;
    const waited = await run(`run: ${call} & ${call} & wait`);
    await until(() => asked > 0 && existsSync(refused));
    assert.equal(inProduct().length, 0, 'no run started in Product');
    assert.equal(service.working(product.scopeId), false);
    git = false;
    await waited.done;
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.stdout, 'tidied\n');
    assert.match(
      command.stderr,
      /^irori: The Product agent is already working on a hand-off\. .*\n$/,
    );
    assert.deepEqual(
      ended().map((event) => event.outcome),
      ['completed'],
    );

    // Stopped while it waits, the hand-off never starts. One handed after it looks again
    // later than it would, so once that one works the stopped one has had its turn.
    git = true;
    let before = asked;
    const stopped = await run('run: irori call Product "run: echo never"');
    await until(() => asked > before);
    await service.cancel(id);
    await stopped.done;
    before = asked;
    const next = service.startHanded(
      {
        scopeId: product.scopeId,
        agent: 'antigravity',
        access: 'full-access',
        task: 'run: echo next',
      },
      {},
    );
    await until(() => asked > before);
    git = false;
    assert.equal((await (await next).result).report, 'next\n');
    assert.equal(new Set(inProduct().map((event) => event.runId)).size, 2);
    assert.equal(service.busy(product.scopeId), false);
  },
);

test(
  'what a vault agent works on for the irori agent is neither steered nor stopped by an instruction sent now (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, service, events, run } = await handOffs(t);
    const [{ scopeId }] = brains;
    // A task its turn waits for, then one that works as a sub-session.
    for (const attended of [false, true]) {
      const go = path.join(base, `go-${attended}`);
      const before = events.length;
      const turn = await run(
        `run: irori call Product "run: while [ ! -e '${go}' ]; do sleep 0.05; done; echo tidied"`,
        [brains[0]],
        undefined,
        attended,
      );
      const work = await until(() =>
        events.slice(before).find((event) => event.scopeId === scopeId && event.type === 'tool'),
      );
      const conversationId = work.conversationId!;
      const [waiting] = await service.queueMessage({
        scopeId,
        agent: 'antigravity',
        conversationId,
        prompt: 'Do this instead',
      });
      await assert.rejects(
        service.sendNow(scopeId, conversationId, waiting.id),
        /irori agent から渡された実行/,
        `attended: ${attended}`,
      );
      const shown = await service.conversation(scopeId, 'antigravity', conversationId);
      assert.equal(shown.activeRunId, work.runId);
      assert.deepEqual(shown.queued, [waiting]);
      // The task goes on to its report.
      await writeFile(go, '');
      const end = await until(() =>
        events.find((event) => event.runId === work.runId && event.type === 'done'),
      );
      assert.equal(end.outcome, 'completed');
      await turn.done;
      await until(() => !service.anyBusy);
      await service.removeQueued(conversationId, waiting.id);
    }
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
  'a person’s turn hands a vault its task as a sub-session and ends without waiting, and the report starts a turn of its own (protocol fixture)',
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
    // Held from the moment the person's turn has ended: the report finds its account held
    // each time irori tries to give it, and is tried again only once the last try is over.
    let held = true;
    let tries = 0;
    service.accountHeld = (agent) => {
      if (!held || agent !== 'antigravity' || !ended().length) return false;
      tries++;
      return true;
    };
    const first = await turn('Hand over.\nrun: irori call vault-product "Tidy the notes."');
    await first.done;
    // Looked at several times, no turn was started for it and refused.
    await until(() => tries > 2);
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
  'a vault takes one task of a conversation at a time; its sub-session stopped alone is reported so, and one stopped with its conversation is not (protocol fixture)',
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
    // A report still to come would hold this turn back, or wait for its end.
    await (
      await turn('Go on.')
    ).done;
    assert.equal(ended().length, turns + 1, 'no turn started by itself');
    assert.equal(service.reportsWaiting, false);
    assert.equal(reports().length, 1);
    assert.deepEqual(await subs(), []);
    assert.equal(service.working(product.scopeId), false);
  },
);

test(
  'a conversation is at work while its sub-session is: it is not rewound or deleted, Stop stops both, and it is told when its vault alone is stopped (protocol fixture)',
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
      service.trashConversation(conversationId, true),
      /Stop the run first|停止してから行って/,
    );
    await assert.rejects(
      service.deleteConversation(conversationId),
      /Stop the run first|停止してから行って/,
    );
    // Stopped with no turn in progress, the conversation stops its sub-session, and nothing reports.
    await service.cancel(id, conversationId);
    await until(() => stoppedInProduct() === 1);
    assert.deepEqual(await subs(), []);
    await until(() => !service.anyBusy);

    // The vault's runs stopped alone leave the conversation going: it is told, as for one sub-session.
    const turns = ended().length;
    await (
      await turn(hand)
    ).done;
    // A report of the one stopped before would have held this turn back, or waited for its end.
    assert.equal(ended().length, turns + 1, 'no turn started by itself');
    assert.equal(service.reportsWaiting, false);
    assert.equal(reports().length, 0);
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
  'a report waits for the turn in progress and for what the person queued (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, id, service, events, conversationId, turn, ended, reports, subs } =
      await session(t);
    const [product] = brains;
    const queued = path.join(base, 'queued');
    const first = await turn(
      `run: irori call Product "Tidy."; while [ ! -e '${queued}' ]; do sleep 0.05; done`,
    );
    // The person queues an instruction while the turn works: it goes before any report.
    await service.queueMessage({
      scopeId: id,
      agent: 'antigravity',
      conversationId,
      prompt: 'Queued by the person.',
      brains: [product.scopeId],
    });
    await writeFile(queued, '');
    await first.done;
    await until(async () => (await subs())[0]?.state === 'reported');
    // irori looks whether an agent may start each time it tries to give the report, and
    // tries again only once the last try is over.
    let tries = 0;
    service.mayStart = () => void tries++;
    await until(() => tries > 1);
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
  'reports that wait together are each read in a turn of their own, in the order the vaults finished (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, id, service, events, conversationId, turn, ended, reports, subs } =
      await session(t);
    const [product, research] = brains;
    const [queued, slow] = ['queued', 'slow'].map((name) => path.join(base, name));
    const wait = (file: string) => `while [ ! -e '${file}' ]; do sleep 0.05; done`;
    // Product is handed its task first and finishes last.
    const first = await turn(
      `run: irori call Product "run: ${wait(slow)}; echo from product" Research "run: echo from research"; ${wait(queued)}`,
      brains,
    );
    await service.queueMessage({
      scopeId: id,
      agent: 'antigravity',
      conversationId,
      prompt: 'Queued by the person.',
      brains: brains.map((brain) => brain.scopeId),
    });
    await writeFile(queued, '');
    await first.done;
    const state = async (scopeId: string) =>
      (await subs()).find((sub) => sub.scopeId === scopeId)?.state;
    await until(async () => (await state(research.scopeId)) === 'reported');
    await writeFile(slow, '');
    await until(async () => (await state(product.scopeId)) === 'reported');
    assert.equal(ended().length, 1, 'both wait behind the queue');
    await service.startNextQueued(id, conversationId);
    await until(() => ended().length === 4);
    assert.deepEqual(
      reports().map((event) => [event.delegate!.scopeId, event.text.trim()]),
      [
        [research.scopeId, 'from research'],
        [product.scopeId, 'from product'],
      ],
    );
    assert.equal(new Set(reports().map((event) => event.runId)).size, 2);
    assert.equal(
      new Set(events.filter((event) => event.scopeId === id).map((e) => e.runId)).size,
      4,
    );
    assert.deepEqual(await subs(), []);
    assert.equal(service.reportsWaiting, false);
  },
);

test(
  'a report too long for a request is whole in the vault’s conversation, and its start goes to the irori agent (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, root, service, events, log, turn, ended, reports } = await session(t);
    const [product] = brains;
    const print = `node -e \\"console.log('START' + 'x'.repeat(24000) + 'END')\\"`;
    await (
      await turn(`run: irori call Product "run: ${print}"`)
    ).done;
    await until(() => ended().length === 2);
    const whole = `START${'x'.repeat(24000)}END`;
    const [report] = reports();
    assert.equal(report.delegate?.state, 'reported');
    assert.ok(report.text.length <= 24000);
    assert.ok(report.text.length > 23000 && whole.startsWith(report.text));
    const given = (await log(root)).filter((call) => call.type === 'prompt').at(-1);
    assert.ok(given.message.endsWith(report.text), 'the CLI hears what the view shows');
    // The vault's own conversation keeps the only whole copy.
    const { conversationId } = events.find((event) => event.scopeId === product.scopeId)!;
    const kept = await service.conversation(product.scopeId, 'antigravity', conversationId);
    const said = kept.events.filter((event) => event.type === 'text').map((event) => event.text);
    assert.equal(said.join('').trim(), whole);
  },
);

test(
  'a report still waiting when irori quits stays in the vault’s conversation, and starts no turn at the next start (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, files, you, brains, id, service, events, conversationId, turn, ended, subs } =
      await session(t);
    const [product] = brains;
    const queued = path.join(base, 'queued');
    const first = await turn(
      `run: irori call Product "run: echo what it found"; while [ ! -e '${queued}' ]; do sleep 0.05; done`,
    );
    const instruction = { scopeId: id, agent: 'antigravity' as const, conversationId };
    await service.queueMessage({
      ...instruction,
      prompt: 'Queued by the person.',
      brains: [product.scopeId],
    });
    await writeFile(queued, '');
    await first.done;
    await until(async () => (await subs())[0]?.state === 'reported');
    assert.equal(ended().length, 1);
    // As irori quits: what runs is stopped, then the conversations are written.
    await service.cancel();
    await service.flush();
    const later: AgentEvent[] = [];
    const next = new AgentService(files, (event) => later.push(event), undefined, undefined, you);
    t.after(() => next.cancel());
    const read = await next.conversation(id, 'antigravity', conversationId);
    assert.deepEqual(
      read.queued.map((item) => item.prompt),
      ['Queued by the person.'],
      'only what the person wrote waits',
    );
    assert.deepEqual(read.subSessions ?? [], []);
    const vault = events.find((event) => event.scopeId === product.scopeId)!.conversationId;
    const kept = await next.conversation(product.scopeId, 'antigravity', vault);
    assert.ok(kept.events.some((event) => event.text.trim() === 'what it found'));
    // The person lets the queue go on: its turn is the only one.
    const runId = await next.startNextQueued(id, conversationId);
    await until(() => later.some((event) => event.type === 'done'));
    assert.equal(next.reportsWaiting, false);
    assert.deepEqual(
      later.filter((event) => event.role === 'user').map((event) => [event.runId, event.text]),
      [[runId, 'Queued by the person.']],
    );
    assert.equal(next.anyBusy, false);
  },
);

test(
  'a turn stopped with a report waiting keeps the report in it, and no turn follows (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, id, service, conversationId, turn, ended, reports, subs } = await session(t);
    const [product] = brains;
    const held = await turn(
      'run: irori call Product "run: echo what it found"; while true; do sleep 0.05; done',
    );
    await until(async () => (await subs())[0]?.state === 'reported');
    const [{ task }] = await subs();
    await service.cancel(id, conversationId);
    await held.done;
    const { events } = await service.conversation(id, 'antigravity', conversationId);
    assert.deepEqual(
      events
        .filter((event) => event.delegate && event.delegate.state !== 'started')
        .map((event) => [event.runId, event.delegate, event.text.trim()]),
      [[held.runId, { scopeId: product.scopeId, task, state: 'reported' }, 'what it found']],
    );
    assert.deepEqual(await subs(), []);
    assert.equal(service.reportsWaiting, false);
    // The next turn is the person's.
    await (
      await turn('Go on.')
    ).done;
    assert.equal(ended().length, 2);
    assert.deepEqual(reports(), []);
  },
);

test(
  'an instruction sent now that replaces the irori agent’s turn leaves its sub-session at work, which reports once (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, id, service, events, conversationId, turn, ended, reports, subs } =
      await session(t);
    const [product] = brains;
    const go = path.join(base, 'go');
    const held = await turn(
      `run: irori call Product "run: while [ ! -e '${go}' ]; do sleep 0.05; done; echo what it found"; while true; do sleep 0.05; done`,
    );
    await until(async () => (await subs())[0]?.state === 'working');
    const [{ task }] = await subs();
    const [item] = await service.queueMessage({
      scopeId: id,
      agent: 'antigravity',
      conversationId,
      prompt: 'This first.',
      brains: [product.scopeId],
    });
    // The Antigravity CLI takes no words mid-turn: its turn is stopped for them.
    const sent = await service.sendNow(id, conversationId, item.id);
    assert.equal(sent.steered, false);
    await held.done;
    await until(() => ended().length === 2);
    assert.deepEqual(
      ended().map((event) => [event.runId, event.outcome]),
      [
        [held.runId, 'cancelled'],
        [sent.runId, 'completed'],
      ],
    );
    assert.deepEqual(
      (await subs()).map((sub) => [sub.task, sub.state]),
      [[task, 'working']],
    );
    await writeFile(go, '');
    await until(() => ended().length === 3);
    assert.equal(
      events.find((event) => event.scopeId === product.scopeId && event.type === 'done')?.outcome,
      'completed',
    );
    assert.deepEqual(
      reports().map((event) => [event.delegate, event.text.trim()]),
      [[{ scopeId: product.scopeId, task, state: 'reported' }, 'what it found']],
    );
    assert.deepEqual(await subs(), []);
    assert.equal(service.reportsWaiting, false);
  },
);

test(
  'a conversation that goes on by itself hands no more work after twelve turns, until the person writes (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, root, service, conversationId, log, turn, ended, reports, subs } =
      await session(t);
    const [product] = brains;
    // Each report is a line that hands the vault the same task again: with nobody there,
    // a report would bring a hand-off that brings a report, without end.
    const again = 'run: irori call Product "run: cat ../again.txt"';
    await writeFile(path.join(base, 'again.txt'), `${again}\n`);
    const first = await turn(again);
    // The person wrote, so its own turns are counted from none; ten of them are taken as
    // played, as each would start three more processes.
    assert.equal(service['ownTurns'].get(conversationId), undefined);
    service['ownTurns'].set(conversationId, 10);
    await first.done;
    // The person's turn and its eleventh handed work; its twelfth could not.
    await until(() => ended().length === 3);
    const commands = async () => (await log(root)).filter((call) => call.type === 'command');
    assert.deepEqual(
      (await commands()).map((call) => call.code),
      [0, 0, 1],
    );
    assert.match((await commands())[2].stderr, /has gone on by itself for 12 turns/);
    assert.equal(reports().length, 2);
    assert.deepEqual(await subs(), []);
    assert.equal(
      (await log(product.root)).filter((call) => call.type === 'prompt').length,
      2,
      'the vault agent did not work again',
    );
    // The person writes: work is handed again.
    await (
      await turn('run: irori call Product "Tidy."')
    ).done;
    assert.equal((await commands()).at(-1).code, 0);
    await until(() => ended().length === 5);
  },
);

test(
  'a model chosen for a hand-off stands over the vault’s own, and that over the irori agent’s, whose next request lists the choice; one the CLI does not have is refused and starts nothing (protocol fixture)',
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
    // The list read for that call is in the next request's words. A model the CLI does not
    // have is refused to the caller with the reason, and nothing starts in the vault.
    await (
      await run('run: irori call --model nope Product "x"', [product, research], codex)
    ).done;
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

test(
  'a person’s call of which one hand-off does not start names it with the reason, and the other goes on to its report (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, root, events, log, turn, ended, reports, subs } = await session(t);
    const [product, research] = brains;
    // Research's own words for its agent leave no room for a task.
    const file = path.join(research.root, '.claude', 'agents', 'vault-agent.md');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `---\ndescription: Research.\n---\n${'x'.repeat(33000)}`);
    await (
      await turn('run: irori call Product "run: echo tidied" Research "Read."', brains)
    ).done;
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.code, 1);
    assert.equal(command.stderr, 'irori: 1 of 2 hand-offs did not start: Research.\n');
    assert.match(
      command.stdout,
      /^Handed to Product\. It works as a sub-session of this conversation\.\n/,
    );
    assert.match(command.stdout, /\n\nirori: no hand-off to Research\n.*vault-agent\.md.*\n$/);
    assert.doesNotMatch(command.stdout, /Handed to Research/);
    await until(() => ended().length === 2);
    assert.deepEqual(
      reports().map((event) => [event.delegate?.scopeId, event.delegate?.state, event.text.trim()]),
      [[product.scopeId, 'reported', 'tidied']],
    );
    assert.ok(!events.some((event) => event.scopeId === research.scopeId));
    assert.deepEqual(await subs(), []);
  },
);

test(
  'a sub-session that fails tells its conversation so, with the reason, in a turn of its own (protocol fixture)',
  posixOnly,
  async (t) => {
    const { brains, root, service, log, turn, ended, reports, subs } = await session(t);
    const [product] = brains;
    const first = await turn('run: irori call Product "Please fail."');
    await first.done;
    await until(() => ended().length === 2);
    const [report, ...more] = reports();
    assert.deepEqual(more, []);
    assert.notEqual(report.runId, first.runId);
    assert.equal(report.delegate?.scopeId, product.scopeId);
    assert.equal(report.delegate?.state, 'failed');
    assert.match(report.text, /Fixture provider error/);
    // The agent hears that it did not finish, and why.
    const given = (await log(root)).filter((call) => call.type === 'prompt').at(-1).message;
    assert.match(given, /the sub-session you handed "Please fail\."\. It did not finish:/);
    assert.ok(given.endsWith(report.text));
    assert.equal(ended()[1].outcome, 'completed');
    assert.deepEqual(await subs(), []);
    assert.equal(service.reportsWaiting, false);
  },
);

test(
  'words sent into a turn a conversation started by itself let it hand work again (protocol fixture)',
  posixOnly,
  async (t) => {
    const { base, brains, id, root, service, events, run, log } = await handOffs(t);
    const [product] = brains;
    // Codex, which takes words mid-turn. The report's turn waits, then hands work.
    const go = path.join(base, 'go');
    await writeFile(
      path.join(base, 'again.txt'),
      `run: while [ ! -e '${go}' ]; do sleep 0.05; done; irori call Product "run: echo tidied"\n`,
    );
    const conversationId = service.createConversation(id, 'codex');
    const first = await run(
      'run: irori call Product "run: cat ../again.txt"',
      [product],
      { agent: 'codex' },
      true,
      conversationId,
    );
    // Eleven turns of its own are taken as played: the report starts its twelfth.
    service['ownTurns'].set(conversationId, 11);
    await first.done;
    const mine = (type: AgentEvent['type']) =>
      events.filter((event) => event.scopeId === id && event.type === type);
    await until(() => service['ownTurns'].get(conversationId) === 12);
    const report = events.find((event) => event.role === 'user' && event.delegate)!;
    await until(() => mine('tool').some((event) => event.runId === report.runId));
    const [item] = await service.queueMessage({
      scopeId: id,
      agent: 'codex',
      conversationId,
      prompt: 'Go on with it.',
      brains: [product.scopeId],
    });
    const sent = await service.sendNow(id, conversationId, item.id);
    assert.deepEqual([sent.steered, sent.runId], [true, report.runId]);
    await writeFile(go, '');
    // The hand-off it makes then is taken, and reports in a turn of its own.
    await until(() => mine('done').length === 3);
    const commands = (await log(root)).filter((call) => call.type === 'command');
    assert.deepEqual(
      commands.map((call) => [call.code, call.stderr]),
      [
        [0, ''],
        [0, ''],
      ],
    );
  },
);
