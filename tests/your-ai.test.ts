import type { SubSession } from '../src/domain/conversation';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { YourAiService } from '../src/host/you';
import { SearchService } from '../src/host/search';
import { SchemaSettingsService } from '../src/host/schema-settings';
import { AgentService } from '../src/agents/service';
import { SessionWork } from '../src/agents/session-work';
import { WorkLog } from '../src/agents/work-log';
import { writeDecision, type Delegation } from '../src/agents/delegation';
import { brainAgentNames } from '../src/domain/you';
import { repairWorkReport, yourAiStarter } from '../prompts';
import type { AgentEvent, Space } from '../src/domain/types';
import { claudeUser } from './fixtures/claude-user';
import { fullDisk } from './fixtures/full-disk';

const fixtureOptions = {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
  timeout: 60000,
};

test('each vault gets a stable vault agent name vault-<slug>', () => {
  const names = brainAgentNames([
    { scopeId: '6f1c2d0e-8b1a-4c33-9d7e-2a4b5c6d7e8f', name: 'Product Lab' },
    { scopeId: '11111111-2222-4333-8444-555555555555', name: 'プロダクト' },
    { scopeId: '99999999-2222-4333-8444-555555555555', name: 'product lab' },
    { scopeId: 'aaaaaaaa-2222-4333-8444-555555555555', name: 'Café Notes' },
  ]);
  assert.deepEqual(
    [...names.values()],
    ['vault-product-lab', 'vault-11111111', 'vault-product-lab-99999999', 'vault-cafe-notes'],
  );
  for (const name of names.values()) assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test('your AI writes in its own folder; a vault changes only through its vault agent', async (t) => {
  const delegation: Delegation = {
    you: '/home/me/irori/you',
    brains: [
      { scopeId: 'a', name: 'Product', agent: 'vault-product', root: '/kb/product' },
      { scopeId: 'b', name: 'Research', agent: 'vault-research', root: '/kb/research' },
    ],
  };
  assert.equal(writeDecision(delegation, 'plans/today.md').allow, true);
  // A name that only starts with two dots is still inside the folder.
  assert.equal(writeDecision(delegation, '..plans/today.md').allow, true);
  assert.equal(writeDecision(delegation, '../elsewhere.md').allow, false);
  // A vault is its vault agent's: your AI, and any sub-agent of its own, hands it
  // the work with `irori call` (ADR 050).
  const direct = writeDecision(delegation, '/kb/product/a.md');
  assert.equal(direct.allow, false);
  assert.match(!direct.allow ? direct.reason : '', /irori call vault-product/);
  assert.equal(writeDecision(delegation, '/kb/product/../research/a.md').allow, false);
  assert.equal(writeDecision(delegation, '/etc/passwd').allow, false);
  // A vault's work folder is scratch: your AI may write there.
  const working: Delegation = {
    ...delegation,
    brains: [
      { ...delegation.brains[0], work: '/kb/product/.irori/work' },
      { ...delegation.brains[1], work: '/home/me/Documents/research work' },
    ],
  };
  assert.equal(writeDecision(working, '/kb/product/.irori/work/try.py').allow, true);
  assert.equal(writeDecision(working, '/kb/product/a.md').allow, false);
  assert.equal(writeDecision(working, '/home/me/Documents/research work/x.csv').allow, true);
  assert.equal(writeDecision(working, '/home/me/Documents/x.csv').allow, false);
  const centered = { ...working, scratch: '/kb/product/.irori/work/.irori-sessions/one' };
  assert.ok(writeDecision(centered, centered.scratch + '/try.py').allow);
  assert.ok(!writeDecision(centered, '/kb/product/.irori/work/.irori-sessions/two/try.py').allow);
  assert.ok(!writeDecision(centered, '/home/me/Documents/research work/x.csv').allow);
  // Of its own folder a session changes what the irori agent is, not what lies beside it.
  assert.ok(writeDecision(centered, '/home/me/irori/you/AGENTS.md').allow);
  assert.ok(writeDecision(centered, '/home/me/irori/you/routines/mail/routine.yaml').allow);
  assert.ok(!writeDecision(centered, '/home/me/irori/you/notes.md').allow);
  // A link in its folder that leads into a vault is the vault: the target decides.
  const base = await mkdtemp(path.join(tmpdir(), 'irori your AI link '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const [you, vault] = [path.join(base, 'you'), path.join(base, 'vault')];
  await mkdir(you);
  await mkdir(vault);
  await symlink(vault, path.join(you, 'linked'), 'junction');
  const linked = writeDecision(
    { you, brains: [{ scopeId: 'a', name: 'Product', agent: 'vault-product', root: vault }] },
    path.join(you, 'linked', 'a.md'),
  );
  assert.match(linked.allow ? 'allowed' : linked.reason, /irori call vault-product/);
  // So is a link to one of the vault's files; Windows makes one only with a privilege.
  if (process.platform !== 'win32') {
    await writeFile(path.join(vault, 'secret.md'), 'x');
    await symlink(path.join(vault, 'secret.md'), path.join(you, 'link.md'));
    const file = writeDecision(
      { you, brains: [{ scopeId: 'a', name: 'Product', agent: 'vault-product', root: vault }] },
      path.join(you, 'link.md'),
    );
    assert.match(file.allow ? 'allowed' : file.reason, /irori call vault-product/);
  }
});

/** The whole lines a stand-in logged, as one may be writing its next. */
const logged = async (file: string) =>
  (await readFile(file, 'utf8'))
    .split('\n')
    .slice(0, -1)
    .map((line) => JSON.parse(line));

/** Puts stand-in CLIs first on PATH for the test: their names and what each is. */
async function onPath(t: TestContext, base: string, clis: Record<string, string>) {
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  for (const [name, text] of Object.entries(clis))
    await writeFile(path.join(bin, name), text, { mode: 0o700 });
  const previous = process.env.PATH;
  process.env.PATH = bin + path.delimiter + previous;
  t.after(() => {
    process.env.PATH = previous;
  });
}

async function yourAi(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori your AI '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  await mkdir(home);
  const you = new YourAiService(path.join(base, 'device'), home);
  return { base, home, you };
}

test('your AI’s folder is one per device record, and the starter never overwrites', async (t) => {
  const { base, home, you } = await yourAi(t);
  const first = await you.status();
  assert.equal(first.root, path.join(home, 'irori', 'you'));
  assert.equal(first.state, 'missing');
  // The same record, and so the same conversations, after a restart.
  assert.equal((await new YourAiService(path.join(base, 'device'), home).status()).id, first.id);
  const ready = await you.create();
  assert.equal(ready.state, 'ready');
  for (const [file, text] of Object.entries(yourAiStarter))
    assert.equal(await readFile(path.join(ready.root, file), 'utf8'), text);
  // No vault agent definitions: the irori agent hands vaults with `irori call` (ADR 050).
  assert.equal(existsSync(path.join(ready.root, '.claude', 'agents')), false);
  assert.deepEqual(Object.keys(yourAiStarter), ['AGENTS.md']);
  assert.match(yourAiStarter['AGENTS.md'], /irori call <name> "<task>"/);
  assert.equal(existsNoClaudeMd(await readdir(ready.root)), true);
  // A folder that already holds something else is left alone.
  const other = new YourAiService(path.join(base, 'other-device'), path.join(base, 'other'));
  await mkdir(path.join(base, 'other', 'irori', 'you'), { recursive: true });
  await writeFile(path.join(base, 'other', 'irori', 'you', 'mine.txt'), 'keep');
  await assert.rejects(other.create(), /already holds files|すでにファイル/);
  assert.equal(
    await readFile(path.join(base, 'other', 'irori', 'you', 'mine.txt'), 'utf8'),
    'keep',
  );
  // Routines may stand in the default folder before it is set up; nothing else may.
  const routine = { 'routines/mail/routine.yaml': 'name: Mail\n', 'routines/mail/mail.js': '' };
  for (const [index, [held, free]] of (
    [
      [routine, true],
      [{ ...routine, 'routines/.DS_Store': '' }, true],
      [{ ...routine, 'mine.txt': 'keep' }, false],
      [{ ...routine, 'routines/mine.txt': 'keep' }, false],
      [{ ...routine, 'routines/mine/plan.md': 'keep' }, false],
      [{ routines: 'keep' }, false],
    ] as [Record<string, string>, boolean][]
  ).entries()) {
    const at = path.join(base, `held-${index}`);
    const holding = new YourAiService(path.join(at, 'device'), path.join(at, 'home'));
    const chosen = path.join(at, 'chosen');
    const { root } = await holding.load();
    for (const folder of [root, chosen])
      for (const [file, text] of Object.entries(held)) {
        await mkdir(path.dirname(path.join(folder, file)), { recursive: true });
        await writeFile(path.join(folder, file), text);
      }
    const named = Object.keys(held).join(', ');
    if (free) assert.equal((await holding.create()).state, 'ready', named);
    else {
      await assert.rejects(holding.create(), /already holds files|すでにファイル/, named);
      assert.equal(existsSync(path.join(root, 'AGENTS.md')), false, named);
    }
    for (const [file, text] of Object.entries(held))
      assert.equal(await readFile(path.join(root, file), 'utf8'), text, named);
    // irori keeps no routines in a chosen folder: whatever that holds is the person's.
    const workspace = '11111111-2222-4333-8444-555555555555';
    await holding.choose(workspace, chosen, []);
    await assert.rejects(
      holding.inWorkspace(workspace, () => holding.create()),
      /already holds files|すでにファイル/,
      `chosen: ${named}`,
    );
  }
  // A link in the place of the routines leads to what is the person's.
  const linked = new YourAiService(path.join(base, 'linked-device'), path.join(base, 'linked'));
  const { root } = await linked.load();
  await mkdir(root, { recursive: true });
  await symlink(
    path.join(base, 'held-0', 'chosen', 'routines'),
    path.join(root, 'routines'),
    'junction',
  );
  await assert.rejects(linked.create(), /already holds files|すでにファイル/);
});

function existsNoClaudeMd(names: string[]) {
  // AGENTS.md alone: a CLAUDE.md beside it would stop newer Claude Code reading AGENTS.md.
  return names.includes('AGENTS.md') && !names.includes('CLAUDE.md');
}

test('the Your AI screen reads only inside the folder', async (t) => {
  const { base, you } = await yourAi(t);
  const { root } = await you.create();
  await writeFile(path.join(base, 'secret.txt'), 'outside');
  await symlink(path.join(base, 'secret.txt'), path.join(root, 'link.txt'));
  const names = (await you.entries('')).map((entry) => entry.name);
  assert.ok(
    names.includes('AGENTS.md') && names.includes('.agents') && !names.includes('link.txt'),
  );
  assert.equal((await you.read('AGENTS.md')).text, yourAiStarter['AGENTS.md']);
  await assert.rejects(you.read('../secret.txt'));
  await assert.rejects(you.read('link.txt'), /irori agent のフォルダの中にありません/);
});

test('an irori agent whose AGENTS.md the disk cannot finish is not set up, and is by the next try', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori agent full disk '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const you = new YourAiService(path.join(base, 'device'), path.join(base, 'home'));
  const { root } = await you.load();
  const room = fullDisk(t, (file) => path.basename(file) === 'AGENTS.md');
  await assert.rejects(you.create(), { code: 'ENOSPC' });
  room();
  assert.equal((await you.status()).state, 'missing');
  // Nor is there a folder that looks like another's.
  assert.equal(existsSync(root), false);
  const { state, missingSkills } = await you.create();
  assert.deepEqual([state, missingSkills], ['ready', []]);
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), yourAiStarter['AGENTS.md']);
});

test('the irori agent’s Schema settings stay in its folder: the root AGENTS.md alone is instructions and is never removed, and no link leads a write out', async (t) => {
  const { base, you } = await yourAi(t);
  const { id, root } = await you.create();
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const service = new SchemaSettingsService(files, new SearchService(files), (scopeId) => {
    assert.equal(scopeId, id);
    return you.schemaFolder();
  });
  const refused = /cannot be changed|変更できません/;
  // The folder has no knowledge folders to give instructions of their own.
  await mkdir(path.join(root, 'plans'));
  await writeFile(path.join(root, 'plans', 'AGENTS.md'), '# not instructions\n');
  const listing = await service.list(id);
  assert.deepEqual(listing.instructions, ['AGENTS.md']);
  assert.deepEqual(listing.folders, []);
  await assert.rejects(service.read(id, 'plans/AGENTS.md'), refused);
  await assert.rejects(service.write(id, 'plans/b/AGENTS.md', '# b\n', null), refused);
  // Its AGENTS.md is what makes the folder the irori agent's: edited, never removed.
  const { hash } = await service.read(id, 'AGENTS.md');
  await assert.rejects(service.write(id, 'AGENTS.md', null, hash), refused);
  // A rule is written in the folder, and not through a link that leaves it.
  await service.write(id, '.claude/rules/tone.md', 'Be brief.\n', null);
  const rules = path.join(root, '.claude', 'rules');
  assert.equal(await readFile(path.join(rules, 'tone.md'), 'utf8'), 'Be brief.\n');
  const outside = path.join(base, 'outside');
  await mkdir(outside);
  await rm(rules, { recursive: true });
  await symlink(outside, rules);
  await assert.rejects(service.write(id, '.claude/rules/x.md', 'x\n', null), refused);
  assert.deepEqual(await readdir(outside), []);
});

// A Codex app server whose turns share a release signal in the fixture's Schema.
const heldCodex = `#!/usr/bin/env node
const fs = require('node:fs');
const control = name => require('node:path').join(process.env.IRORI_SCHEMA_ROOT, name);
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
const thread = 'fixture-thread-' + process.pid;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  fs.appendFileSync(control('protocol.jsonl'), JSON.stringify({ method: m.method, threadId: m.params.threadId, cwd: process.cwd() }) + '\\n');
  if (m.method !== 'turn/start') return send({ id: m.id, result: { thread: { id: thread } } });
  send({ id: m.id, result: { turn: { id: 'turn-' + process.pid } } });
  const timer = setInterval(() => {
    if (!fs.existsSync(control('release'))) return;
    clearInterval(timer);
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  }, 50);
});
`;

test(
  'two threads of the irori agent run at once in separate work folders in one workspace (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { base, you } = await yourAi(t);
    await onPath(t, base, { codex: heldCodex });
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const brains: Space[] = [];
    for (const name of ['Product', 'Research']) {
      const root = path.join(base, name);
      await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
      brains.push(await files.register(root, name, 'team'));
    }
    const { id, root } = await you.create();
    const events: AgentEvent[] = [];
    const service = new AgentService(
      files,
      (event) => events.push(event),
      undefined,
      undefined,
      you,
    );
    t.after(() => service.cancel());
    const [here, there] = [
      '8f0c1d84-63c5-4a5e-9d7e-0d3c8d0f2a11',
      'a3b9e6f2-5c47-4e8b-b1d2-7f6e5d4c3b2a',
    ];
    const start = (prompt: string) =>
      service.startAccepted({
        scopeId: id,
        agent: 'codex',
        access: 'full-access',
        prompt,
        brains: brains.map((brain) => brain.scopeId),
        workspace: here,
        conversationId: service.createConversation(id, 'codex', here),
      });
    const runs = await Promise.all([start('First thread'), start('Second thread')]);
    const conversationOf = (runId: string) =>
      events.find((event) => event.runId === runId && event.conversationId)!.conversationId!;
    const [one, two] = runs.map(conversationOf);
    assert.notEqual(one, two);
    assert.equal(service.running(id), true);
    const rows = await service.conversationList(id, here);
    assert.deepEqual(
      rows.filter((row) => 'running' in row && row.running).length,
      2,
      'both run at once',
    );
    await writeFile(path.join(root, 'release'), '');
    const ended = () =>
      runs.every((runId) => events.some((event) => event.runId === runId && event.type === 'done'));
    while (!ended()) await new Promise((resolve) => setTimeout(resolve, 50));
    for (const runId of runs)
      assert.equal(
        events.find((event) => event.runId === runId && event.type === 'done')?.outcome,
        'completed',
      );
    assert.equal(events.filter((event) => event.type === 'error').length, 0);
    // irori writes no vault agent definitions: the vaults go with `irori call`.
    assert.equal(existsSync(path.join(root, '.codex', 'agents')), false);
    // Each thread started its own native session.
    const protocol = await logged(path.join(root, 'protocol.jsonl'));
    const starts = protocol.filter((m) => m.method === 'thread/start');
    assert.equal(starts.length, 2);
    const work = await realpath(await you.workspaceWork(here));
    assert.deepEqual(
      starts.map((m) => m.cwd).sort(),
      [one, two].map((id) => path.join(work, '.irori-sessions', id)).sort(),
    );
    assert.equal(
      new Set(protocol.filter((m) => m.method === 'turn/start').map((m) => m.threadId)).size,
      2,
    );
    // A thread opens in its own workspace only, even when a view names it.
    assert.equal((await service.conversation(id, 'codex', one, here)).id, one);
    await assert.rejects(service.conversation(id, 'codex', one, there), /別のワークスペース/);
  },
);

async function delegation(t: TestContext) {
  const { base, you } = await yourAi(t);
  await onPath(t, base, {
    claude: `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/claude-your-ai.mjs')).href)}).then(m=>m.run());\n`,
  });
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const brains: Space[] = [];
  for (const name of ['Product', 'Research']) {
    const root = path.join(base, name);
    await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
    brains.push(await files.register(root, name, 'team'));
  }
  const { id, root } = await you.create();
  const events: AgentEvent[] = [];
  let finished!: () => void;
  let done = new Promise<void>((resolve) => {
    finished = resolve;
  });
  // A hand-off's request shows twice, in the vault and with the irori agent: answered
  // once, a question with its first choice.
  const answered = new Set<string>();
  const service = new AgentService(
    files,
    (event) => {
      events.push(event);
      if (
        (event.type === 'permission' || event.type === 'question') &&
        !answered.has(event.requestId!)
      ) {
        answered.add(event.requestId!);
        const answers = event.questions?.length
          ? Object.fromEntries(event.questions.map((q) => [q.id, q.options![0].label]))
          : undefined;
        setTimeout(() => service.respond(event.requestId!, true, answers), 0);
      }
      if (event.type === 'done' && !event.delegate && event.scopeId === id) finished();
    },
    undefined,
    undefined,
    you,
  );
  t.after(() => service.cancel());
  // As an external tool's job starts it: the turn waits for its hand-offs and reads their
  // reports itself. A person's turn hands each as a sub-session and ends (ADR 114), which
  // `vault-command.test.ts` follows.
  const run = async (prompt: string, access?: 'default' | 'full-access') => {
    events.length = 0;
    done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    await service.startAccepted(
      {
        scopeId: id,
        agent: 'claude',
        access,
        prompt,
        brains: brains.map((b) => b.scopeId),
      },
      undefined,
      undefined,
      true,
    );
    return done;
  };
  const fixtureLog = (folder = root) => logged(path.join(folder, 'your-ai-fixture.jsonl'));
  return { files, brains, id, root, service, events, run, fixtureLog };
}

test(
  'what a vault agent asks during a hand-off its turn waits for shows in the irori agent’s conversation, and the answer reaches it (protocol fixture)',
  fixtureOptions,
  async (t) => {
    claudeUser(t, 1000);
    const { brains, id, root, service, events, run, fixtureLog } = await delegation(t);
    const [product] = brains;
    await run('Write a decision note. Ask first.');
    const own = events.filter((event) => event.scopeId === id);
    const task = own.find((event) => event.delegate?.state === 'started')!.delegate!.task;
    // The question names the vault and the task it comes from.
    const asked = own.find((event) => event.type === 'question');
    assert.deepEqual(asked?.delegate, { scopeId: product.scopeId, task, state: 'working' });
    assert.equal(asked?.questions?.[0].title, 'Which title?');
    assert.ok(own.some((event) => event.resolved === asked?.requestId));
    // The answer reached the vault agent's run, which went on to its report.
    assert.deepEqual((await fixtureLog(product.root)).find((entry) => entry.answers)?.answers, {
      'Which title?': 'From your AI',
    });
    const report = own.find((event) => event.delegate?.state === 'reported');
    assert.equal(report?.text, 'Wrote Knowledge_Base/from-your-ai.md.');
    assert.equal(own.at(-1)?.outcome, 'completed');
    // The hand-off is kept with the conversation.
    const saved = await service.conversation(id, 'claude');
    assert.ok(saved.events.some((event) => event.delegate?.state === 'reported'));
    // What the vault's agent did is logged with the session that handed it the task.
    const sessionId = own.find((event) => event.conversationId)!.conversationId!;
    const logged = await new WorkLog(path.join(path.dirname(root), 'logs')).read(sessionId);
    assert.equal(logged.damaged, 0);
    const handedOver = logged.entries.find(
      (line) => line.type === 'run' && line.origin === 'hand-off',
    );
    assert.ok(handedOver?.type === 'run');
    assert.equal(handedOver.request, 'Write a note in Product. Ask first.');
    assert.deepEqual(
      [handedOver.session.owner.kind, handedOver.session.owner.name],
      ['vault', 'Product'],
    );
    const asking = logged.entries.find(
      (line) => line.type === 'run' && line.session.id === sessionId,
    );
    assert.ok(asking?.type === 'run');
    assert.equal(asking.request, 'Write a decision note. Ask first.');
    assert.deepEqual(asking.sandbox, ['next.md']);
    // The vault agent's run ended first and began the log, which is headed with what the
    // session it is named by is called.
    assert.equal(logged.entries[0], handedOver);
    assert.notEqual(handedOver.session.title, asking.session.title);
    const text = await readFile(path.join(path.dirname(root), 'logs', sessionId + '.md'), 'utf8');
    assert.ok(text.startsWith(`# ${asking.session.title}\n`));
  },
);

test(
  'a sub-session’s question shows in the conversation it belongs to, and its answer goes on to the report (protocol fixture)',
  fixtureOptions,
  async (t) => {
    claudeUser(t, 1000);
    const { brains, id, service, events, fixtureLog } = await delegation(t);
    const [product] = brains;
    const told: SubSession[][] = [];
    service.subSessionsChanged = (_conversation, subs) => told.push(subs);
    // A person's turn: the hand-off is a sub-session, and the turn ends without its report.
    events.length = 0;
    await service.startAccepted({
      scopeId: id,
      agent: 'claude',
      prompt: 'Write a decision note. Ask first.',
      brains: brains.map((brain) => brain.scopeId),
    });
    const ended = () => events.filter((event) => event.scopeId === id && event.type === 'done');
    while (ended().length < 2) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(
      told.map((list) => list.map((sub) => sub.state).join()),
      ['working', 'waiting', 'working', 'reported', ''],
    );
    // What it asked went to the windows with the conversation's sub-sessions, to be
    // answered there; it is the vault agent's request, not one of the irori agent's run.
    const [waiting] = told[1];
    assert.equal(waiting.scopeId, product.scopeId);
    assert.equal(waiting.label, 'Write a note in Product. Ask first.');
    assert.equal(waiting.requests?.length, 1);
    assert.equal(waiting.requests![0].type, 'question');
    assert.equal(waiting.requests![0].scopeId, product.scopeId);
    assert.equal(waiting.requests![0].questions?.[0].title, 'Which title?');
    assert.equal(told[2][0].requests, undefined);
    assert.ok(!events.some((event) => event.type === 'question' && event.scopeId === id));
    // The answer reached its run, which wrote the note and reported.
    assert.deepEqual((await fixtureLog(product.root)).find((entry) => entry.answers)?.answers, {
      'Which title?': 'From your AI',
    });
    assert.equal(
      await readFile(path.join(product.root, 'Knowledge_Base', 'from-your-ai.md'), 'utf8'),
      '# From your AI\n',
    );
    const report = events.find((event) => event.role === 'user' && event.delegate);
    assert.equal(report?.delegate?.state, 'reported');
    assert.equal(report?.text, 'Wrote Knowledge_Base/from-your-ai.md.');
    assert.deepEqual(
      events
        .filter((event) => event.scopeId === id && event.type === 'text')
        .map((event) => event.text),
      [
        'Handed the note to the Product agent: `Knowledge_Base/from-your-ai.md`. My Schema: `AGENTS.md`.',
        'Read the report of the Product agent.',
      ],
    );
    // The command answered at once, and the irori agent was handed nothing more by the report.
    const log = await fixtureLog();
    assert.match(log.find((entry) => entry.called).stdout, /^Handed to Product\./);
    assert.equal(log.filter((entry) => entry.called).length, 1);
    assert.equal(log.find((entry) => entry.reported)?.reported, 'Product');
  },
);

test(
  'the irori agent on Claude Code asks nothing, whatever access a window sends, and still writes in no vault: its vault agent does (protocol fixture)',
  fixtureOptions,
  async (t) => {
    // As root, where Claude Code skips its checks only when told it may (0.3.22): without
    // that, a hand-off's background sub-agents were refused with nobody asked.
    claudeUser(t, 0);
    const { brains, id, service, events, run, fixtureLog } = await delegation(t);
    const [product] = brains;
    // A window from before 0.3.22 may still send standard access: the person's request
    // is the permission all the same (ADR 050 decision 2, amended).
    await run('Try a direct write first.', 'default');
    const log = await fixtureLog();
    assert.equal(log[0].mode, 'bypassPermissions');
    assert.equal((await service.conversation(id, 'claude')).access, 'full-access');
    // The write hook runs in every mode: the irori agent's own write is refused, with the
    // command that hands it over.
    const direct = log.find((entry) => entry.direct);
    assert.equal(direct.direct, 'denied');
    assert.match(direct.reason, /irori call vault-product/);
    assert.equal(existsSync(path.join(product.root, 'direct.md')), false);
    // The vault agent writes its own vault, without asking, and the vault's log says so.
    const [vault] = await fixtureLog(product.root);
    assert.equal(vault.mode, 'bypassPermissions');
    assert.equal(vault.sandbox, '1');
    assert.equal(
      await readFile(path.join(product.root, 'Knowledge_Base', 'from-your-ai.md'), 'utf8'),
      '# From your AI\n',
    );
    assert.ok(
      events.some(
        (event) =>
          event.scopeId === product.scopeId &&
          event.type === 'status' &&
          /フルアクセス|full access/.test(event.text),
      ),
    );
    assert.equal(events.filter((event) => event.type === 'permission').length, 0);
    assert.equal(events.filter((event) => event.scopeId === id).at(-1)?.outcome, 'completed');
  },
);

test(
  'a vault’s own definition of its agent goes with the hand-off; its other definitions are its sub-agents on any CLI (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { brains, root, run, fixtureLog } = await delegation(t);
    const [product] = brains;
    // The Product vault defines its agent for Codex, and two sub-agents in
    // Codex's format; the vault agent here runs on Claude Code.
    await mkdir(path.join(product.root, '.codex', 'agents'), { recursive: true });
    await writeFile(
      path.join(product.root, '.codex', 'agents', 'vault-agent.toml'),
      'name = "vault-agent"\ndescription = "Product decisions and specs."\nmodel = "gpt-test"\ndeveloper_instructions = """\nFile every decision under Knowledge_Base/.\n"""\n',
    );
    await writeFile(
      path.join(product.root, '.codex', 'agents', 'reviewer.toml'),
      'description = "Reviews a decision."\ndeveloper_instructions = "Review it."\n',
    );
    await writeFile(
      path.join(product.root, '.codex', 'agents', 'scribe.toml'),
      'description = "Writes minutes."\ndeveloper_instructions = "Write the minutes."\n',
    );
    // An earlier irori's definition in the irori agent's folder is not used.
    await mkdir(path.join(root, '.claude', 'agents'), { recursive: true });
    await writeFile(
      path.join(root, '.claude', 'agents', 'vault-product.md'),
      '---\nname: vault-product\ndescription: The Product agent.\n---\n\nOld.\n',
    );
    await run('Write a decision note.');
    const [irori] = await fixtureLog();
    assert.equal(irori.brains[0].description, 'Product decisions and specs.');
    assert.equal(irori.disallowed, 'Agent(vault-product)');
    assert.deepEqual(irori.agents, []);
    const [vault] = await fixtureLog(product.root);
    assert.match(
      vault.prompt,
      /\.codex\/agents\/vault-agent\.toml\. Follow it:\n<vault-agent-definition>\nFile every decision under Knowledge_Base\/\.\n<\/vault-agent-definition>/,
    );
    // Codex's model is not Claude Code's: the irori agent's choice stands.
    assert.equal(vault.model, undefined);
    // Its sub-agents in the other formats reach Claude Code; its own agent is not one of them.
    assert.deepEqual(vault.agents.sort(), ['reviewer', 'scribe']);
  },
);

test(
  'the irori agent on Claude Code runs with its own Schema’s hooks and the shared Schema’s, and no project file above its work folder (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { root, run, fixtureLog } = await delegation(t);
    await run('Write a decision note.');
    // The irori agent receives its own Schema. Project files in and above the
    // session work directory must not become its Claude Code settings.
    const [first] = await fixtureLog();
    assert.equal(first.sources, 'user');
    const initial = JSON.parse(first.settings);
    assert.ok(initial.claudeMdExcludes.includes(path.join(first.cwd, 'CLAUDE.md')));
    assert.ok(initial.claudeMdExcludes.includes(path.join(path.dirname(first.cwd), 'AGENTS.md')));
    assert.equal(initial.hooks, undefined);
    assert.ok(first.prompt.includes('# irori agent'));
    const hooks = {
      Stop: [{ hooks: [{ type: 'command', command: 'echo stopped', timeout: 5 }] }],
    };
    const own = { Stop: [{ hooks: [{ type: 'command', command: 'echo own' }] }] };
    await mkdir(path.join(root, '.claude'), { recursive: true });
    await writeFile(path.join(root, '.claude', 'settings.json'), JSON.stringify({ hooks: own }));
    const settings = path.join(root, '.irori', 'shared', '.claude', 'settings.json');
    await mkdir(path.dirname(settings), { recursive: true });
    await writeFile(settings, JSON.stringify({ hooks, model: 'not-shared' }));
    await run('Write a decision note.');
    const launched = (await fixtureLog()).filter((entry) => entry.prompt !== undefined).at(-1);
    // Only the hooks are carried: the shared Schema sets nothing else of Claude Code's.
    assert.deepEqual(JSON.parse(launched.settings), {
      ...initial,
      hooks: { Stop: [...own.Stop, ...hooks.Stop] },
    });
  },
);

test('only the irori agent is handed vaults, and it takes no note', async (t) => {
  const { base, you } = await yourAi(t);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'KB', 'personal');
  const { id } = await you.create();
  const service = new AgentService(files, () => {}, undefined, undefined, you);
  t.after(() => service.cancel());
  assert.throws(
    () => service.start({ scopeId: id, agent: 'antigravity', prompt: 'x', notePath: 'a.md' }),
    /vaults, not notes|ノートや資料/,
  );
  assert.throws(
    () =>
      service.start({
        scopeId: space.scopeId,
        agent: 'claude',
        prompt: 'x',
        brains: [space.scopeId],
      }),
    /Only the irori agent takes vaults/,
  );
});

test(
  "the irori agent works in the session folder of the vault its session centers on, hears of that vault and not of the vault's Schema, on any CLI (protocol fixture)",
  fixtureOptions,
  async (t) => {
    const { base, you } = await yourAi(t);
    const standIn = (command: string) =>
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run(${JSON.stringify(command)}));\n`;
    await onPath(t, base, { agy: standIn('agy'), codex: standIn('codex') });
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const brainRoot = path.join(base, 'Product');
    await mkdir(brainRoot);
    const brain = await files.register(brainRoot, 'Product', 'team');
    await writeFile(path.join(brainRoot, 'AGENTS.md'), 'Private Product instructions');
    const workspace = crypto.randomUUID();
    const work = path.join(brain.root, 'contents', 'work');
    await mkdir(work, { recursive: true });
    const { id, root } = await you.create();
    const ended = new Map<string, (event: AgentEvent) => void>();
    const service = new AgentService(
      files,
      (event) => {
        if (event.type === 'done') ended.get(event.conversationId!)?.(event);
      },
      undefined,
      undefined,
      you,
    );
    t.after(() => service.cancel());
    service.workspaceContains = async (key, scope) => key === workspace && scope === brain.scopeId;
    service.workFolder = async () => work;
    const prompt = 'Tidy the product notes.\nrun: echo draft > draft.txt';
    for (const cli of ['antigravity', 'codex'] as const) {
      const conversationId = service.createConversation(id, cli, workspace);
      const done = new Promise<AgentEvent>((resolve) => ended.set(conversationId, resolve));
      await service.startAccepted({
        scopeId: id,
        agent: cli,
        conversationId,
        workspace,
        centerId: brain.scopeId,
        prompt,
        brains: [brain.scopeId],
      });
      // The vault is held while the irori agent works, on any CLI.
      assert.equal(service.busy(brain.scopeId), true, cli);
      const end = await done;
      assert.equal(end.outcome, 'completed', `${cli}: ${JSON.stringify(end)}`);
      assert.equal(service.busy(brain.scopeId), false, cli);
      const scratch = path.join(await realpath(work), '.irori-sessions', conversationId);
      const requests = (await logged(path.join(root, 'fixture-requests.jsonl'))).filter(
        (call) => call.kind === (cli === 'codex' ? 'codex' : 'agy'),
      );
      const request = requests.find((call) => call.type === 'prompt');
      assert.equal(request.cwd, scratch, cli);
      assert.equal(request.work, scratch, cli);
      assert.equal(await readFile(path.join(scratch, 'draft.txt'), 'utf8'), 'draft\n', cli);
      assert.equal(existsSync(path.join(root, 'draft.txt')), false, cli);
      const sent = request.message as string;
      // Codex reads the irori agent's Schema from its folder, given for the thread, and works
      // in the session's, given for each turn; the Antigravity CLI is told the Schema.
      if (cli === 'codex') {
        const cwdOf = (method: string) =>
          requests.find((call) => call.method === method).params.cwd;
        assert.equal(cwdOf('thread/start'), root);
        assert.equal(cwdOf('turn/start'), scratch);
      } else assert.ok(sent.includes('# irori agent'));
      assert.match(sent, /This session centers on "Product"/, cli);
      assert.ok(sent.includes(`Product (チーム): folder ${JSON.stringify(brainRoot)}`), sent);
      assert.match(sent, /vault agent "vault-product"/, cli);
      assert.ok(sent.endsWith(prompt), cli);
      // The vault agent reads its own Schema; the irori agent is not told to.
      assert.doesNotMatch(sent, /Private Product instructions/, cli);
      assert.ok(!sent.includes(path.join(brainRoot, 'AGENTS.md')), cli);
    }
    // irori writes no sub-agent files for the vaults.
    for (const dir of ['.claude', '.codex'])
      assert.equal(existsSync(path.join(root, dir, 'agents')), false);
  },
);

test(
  'the first queued instruction fixes a local center, including after a restart',
  fixtureOptions,
  async (t) => {
    const { files, service, brains, id, root } = await delegation(t);
    const workspace = crypto.randomUUID();
    const [centerId, other] = brains.map((brain) => brain.scopeId);
    const conversationId = await service.createConversation(id, 'codex', workspace);
    const input = {
      scopeId: id,
      workspace,
      agent: 'codex' as const,
      conversationId,
      prompt: 'Plan',
      brains: [centerId, other],
    };
    const contains = async (key: string, scope: string) => key === workspace && scope === centerId;
    service.workspaceContains = contains;
    await assert.rejects(
      service.queueMessage({ ...input, centerId: other }),
      /workspace|ワークスペース/,
    );
    await assert.rejects(
      service.queueMessage({ ...input, centerId, brains: [] }),
      /workspace|ワークスペース/,
    );
    await assert.rejects(
      service.queueMessage({ ...input, centerId, scopeId: other }),
      /workspace|ワークスペース/,
    );
    await service.queueMessage({ ...input, centerId });
    const you = new YourAiService(files.dataDir, path.dirname(path.dirname(root)));
    await you.load();
    const reopened = new AgentService(files, () => {}, undefined, undefined, you);
    t.after(() => reopened.cancel());
    reopened.workspaceContains = async () => true;
    assert.equal(
      (await reopened.conversation(id, 'codex', conversationId, workspace)).summary?.centerId,
      centerId,
    );
    const queued = await reopened.queueMessage(input);
    assert.deepEqual(
      queued.map((item) => item.centerId),
      [centerId, centerId],
    );
    await assert.rejects(
      reopened.queueMessage({ ...input, centerId: other }),
      /new conversation|新しい会話/,
    );
    reopened.workspaceContains = async () => false;
    await assert.rejects(reopened.startNextQueued(id, conversationId), /workspace|ワークスペース/);
    assert.equal(
      (await reopened.conversation(id, 'codex', conversationId, workspace)).queued.length,
      2,
    );
  },
);

test('workspace work stays separate from the Schema and other workspaces', async (t) => {
  const { home, you } = await yourAi(t);
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const { root } = await you.create();
  const [first, again, second] = await Promise.all([
    you.workspaceWork(a),
    you.workspaceWork(a),
    you.workspaceWork(b),
  ]);
  assert.equal(first, path.join(home, 'irori', 'workspaces', a, 'work'));
  assert.equal(first, again);
  assert.notEqual(first, second);
  assert.equal(you.folderOf(a).path, root);
  await assert.rejects(you.workspaceWork('../you'));
  if (process.platform !== 'win32') {
    const c = crypto.randomUUID();
    await symlink(root, path.join(home, 'irori', 'workspaces', c));
    await assert.rejects(you.workspaceWork(c));
  }
});

// Codex and the Antigravity CLI as this test needs them: each turn answers with the next words
// of `replies.json`, `{draft}` standing for a file in the session's work folder, written first
// when the turn says so, and logs whether it goes on in the session of the turn before. A
// correction without words for it is a turn that goes on until it is stopped.
const reportingCli = (cli: 'codex' | 'agy') => `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const send = (value) => console.log(JSON.stringify(value));
const at = (name) => path.join(process.env.IRORI_SCHEMA_ROOT, name);
const answer = (request, session, resumed) => {
  const corrects = request.includes(${JSON.stringify(repairWorkReport)});
  fs.appendFileSync(at('turns.jsonl'), JSON.stringify({ session, resumed, corrects }) + '\\n');
  const { writes, first, corrected } = JSON.parse(fs.readFileSync(at('replies.json'), 'utf8'));
  const draft = path.join(process.cwd(), 'draft.md');
  if (writes) fs.writeFileSync(draft, 'draft');
  if (!corrects || corrected) return (corrects ? corrected : first).replace('{draft}', draft);
  setInterval(() => {}, 60000);
};
const codex = () => {
  let session = 'thread-' + process.pid;
  let resumed = false;
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const m = JSON.parse(line);
    if (!m.method || m.id === undefined) return;
    if (m.method === 'thread/resume') {
      session = m.params.threadId;
      resumed = true;
    }
    if (m.method !== 'turn/start') return send({ id: m.id, result: { thread: { id: session } } });
    send({ id: m.id, result: { turn: { id: 'turn' } } });
    const delta = answer(m.params.input.at(-1).text, session, resumed);
    if (!delta) return;
    send({ method: 'item/agentMessage/delta', params: { threadId: session, delta } });
    send({ method: 'turn/completed', params: { threadId: session, turn: { status: 'completed' } } });
  });
};
const agy = () => {
  const flag = process.argv.indexOf('--conversation');
  const conversation_id = flag > 0 ? process.argv[flag + 1] : 'conversation-' + process.pid;
  let input = '';
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => {
    const response = answer(JSON.parse(input).message.content, conversation_id, flag > 0);
    if (!response) return;
    send({ event: 'init', conversation_id });
    send({ event: 'step_update', step_update: { conversation_id, step_type: 'agent_response', text_delta: response } });
    send({ event: 'result', result: { conversation_id, status: 'SUCCESS', response } });
  });
};
${cli}();
`;

test(
  'a report resting on temporary files is sent back once in the same CLI session, and without a permanent result or a plain "no file" the run fails; a run that fails or is stopped there keeps its work folder',
  fixtureOptions,
  async (t) => {
    const { base, you } = await yourAi(t);
    const { id, root } = await you.create();
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const vault = path.join(base, 'vault');
    const work = path.join(vault, 'contents', 'work');
    await mkdir(work, { recursive: true });
    const brain = await files.register(vault, 'Product', 'team');
    const workspace = crypto.randomUUID();
    await onPath(t, base, { codex: reportingCli('codex'), agy: reportingCli('agy') });
    const record = path.join(root, 'records', 'daily.md');
    await mkdir(path.dirname(record));
    await writeFile(record, '# Daily\n');
    const result = path.join(vault, 'contents', 'final.md');
    await writeFile(result, 'saved');

    const ended = new Map<string, () => void>();
    const events: AgentEvent[] = [];
    const service = new AgentService(
      files,
      (event) => {
        events.push(event);
        if (event.type === 'done') ended.get(event.conversationId!)?.();
      },
      undefined,
      undefined,
      you,
    );
    t.after(() => service.cancel());
    service.workspaceContains = async () => true;
    service.workFolder = async () => work;
    // What the CLI answers first and to the correction; how many turns ran, how the run
    // ended, and whether its work folder is kept from cleanup.
    const cases: {
      name: string;
      agent: 'codex' | 'antigravity';
      goesOn?: boolean;
      writes?: boolean;
      first: string;
      corrected?: string;
      /** The person stops the run during the correction. */
      stopped?: boolean;
      turns: number;
      outcome: AgentEvent['outcome'];
      kept: boolean;
    }[] = [
      {
        name: "a file kept in the irori agent's folder is no temporary one",
        agent: 'antigravity',
        first: `Updated [the record](${pathToFileURL(record).href}).`,
        turns: 1,
        outcome: 'completed',
        kept: false,
      },
      {
        // The session to correct in is the one this turn resumed (0.3.88).
        name: 'a later turn of that conversation, corrected to findings alone, with nothing left',
        agent: 'antigravity',
        goesOn: true,
        first: 'Checked the log `{draft}`.',
        corrected: 'No files were created. Everything is synchronized.',
        turns: 2,
        outcome: 'completed',
        kept: false,
      },
      {
        name: 'corrected to findings alone, with a draft left',
        agent: 'antigravity',
        writes: true,
        first: 'See [the notes](<{draft}>).',
        corrected: 'No deliverable file is needed.',
        turns: 2,
        outcome: 'completed',
        kept: true,
      },
      {
        name: 'corrected to a file saved in the vault',
        agent: 'codex',
        writes: true,
        first: '[result](<{draft}>)',
        corrected: `[result](<${result}>)`,
        turns: 2,
        outcome: 'completed',
        kept: false,
      },
      {
        name: 'corrected to a file that is not there',
        agent: 'codex',
        writes: true,
        first: '[result](<{draft}>)',
        corrected: `[result](<${path.join(vault, 'contents', 'missing.md')}>)`,
        turns: 2,
        outcome: 'failed',
        kept: true,
      },
      {
        name: 'temporary still after the correction',
        agent: 'antigravity',
        writes: true,
        first: 'See [the notes](<{draft}>).',
        corrected: 'See [the notes](<{draft}>).',
        turns: 2,
        outcome: 'failed',
        kept: true,
      },
      ...(['codex', 'antigravity'] as const).map((agent) => ({
        name: `stopped during the correction, on ${agent}`,
        agent,
        writes: true,
        first: '[result](<{draft}>)',
        stopped: true,
        turns: 2,
        outcome: 'cancelled' as const,
        kept: true,
      })),
    ];
    let conversationId = '';
    for (const { name, agent, goesOn, stopped, turns, outcome, kept, ...replies } of cases) {
      if (!goesOn) conversationId = service.createConversation(id, agent, workspace);
      await writeFile(path.join(root, 'replies.json'), JSON.stringify(replies));
      await rm(path.join(root, 'turns.jsonl'), { force: true });
      events.length = 0;
      const done = new Promise<void>((resolve) => ended.set(conversationId, resolve));
      await service.startAccepted({
        scopeId: id,
        workspace,
        conversationId,
        agent,
        prompt: 'Write a note',
        centerId: brain.scopeId,
        brains: [brain.scopeId],
      });
      if (stopped) {
        const deadline = Date.now() + 20000;
        const turns = path.join(root, 'turns.jsonl');
        while (!(existsSync(turns) && (await logged(turns)).at(-1)?.corrects)) {
          assert.ok(Date.now() < deadline, `${name}: ${JSON.stringify(events)}`);
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        await service.cancel(id, conversationId);
      }
      await done;
      assert.equal(events.at(-1)?.outcome, outcome, `${name}: ${JSON.stringify(events)}`);
      const ran = await logged(path.join(root, 'turns.jsonl'));
      assert.deepEqual(
        ran.map((turn) => turn.corrects),
        [false, true].slice(0, turns),
        name,
      );
      assert.equal(ran[0].resumed, !!goesOn, name);
      if (turns === 2) {
        assert.equal(ran[1].resumed, true, name);
        assert.equal(ran[1].session, ran[0].session, name);
      }
      const lease = await new SessionWork(files.dataDir).acquire(work, conversationId);
      assert.equal(lease.protected, kept, name);
      await lease.release();
    }
  },
);
