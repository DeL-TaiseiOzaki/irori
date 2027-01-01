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
import { readFolderSkills } from '../src/host/skills';
import { AgentService } from '../src/agents/service';
import { SessionWork } from '../src/agents/session-work';
import { WorkLog } from '../src/agents/work-log';
import { defaultAgentAccess } from '../src/domain/agent-access';
import { writeDecision, type Delegation } from '../src/agents/delegation';
import { brainAgentNames } from '../src/domain/you';
import { iroriAgentSkills, yourAiStarter } from '../prompts';
import { agentNames, type AgentEvent, type Space } from '../src/domain/types';
import { claudeUser } from './fixtures/claude-user';

const fixtureOptions = {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
  timeout: 20000,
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

test('your AI writes in its own folder; a vault changes only through its vault agent', () => {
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
});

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
  // The standard skills, and nothing else, under .agents.
  assert.deepEqual(
    (await readdir(path.join(ready.root, '.agents', 'skills'))).sort(),
    Object.keys(iroriAgentSkills).sort(),
  );
  assert.deepEqual(ready.missingSkills, []);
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
  await assert.rejects(you.read('link.txt'), /leaves/);
});

test('the irori agent’s folder takes the same Schema settings as a vault, confined to it', async (t) => {
  const { base, you } = await yourAi(t);
  const { id, root } = await you.create();
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const service = new SchemaSettingsService(files, new SearchService(files), (scopeId) => {
    assert.equal(scopeId, id);
    return you.schemaFolder();
  });
  await mkdir(path.join(root, 'plans'));
  await writeFile(path.join(root, 'plans', 'AGENTS.md'), '# not instructions\n');
  const listing = await service.list(id);
  // Only the root AGENTS.md: the folder has no knowledge folders.
  assert.deepEqual(listing.instructions, ['AGENTS.md']);
  assert.deepEqual(listing.folders, []);
  await assert.rejects(service.read(id, 'plans/AGENTS.md'), /cannot be changed|変更できません/);
  await assert.rejects(
    service.write(id, 'plans/b/AGENTS.md', '# b\n', null),
    /cannot be changed|変更できません/,
  );
  // The instructions, a rule, hooks and a skill, hash-checked as for a vault.
  const agents = await service.read(id, 'AGENTS.md');
  assert.equal(agents.text, yourAiStarter['AGENTS.md']);
  await service.write(id, 'AGENTS.md', '# Mine\n', agents.hash);
  await assert.rejects(service.write(id, 'AGENTS.md', '# Again\n', agents.hash), /CONFLICT/);
  const mine = await service.read(id, 'AGENTS.md');
  await assert.rejects(
    service.write(id, 'AGENTS.md', null, mine.hash),
    /cannot be changed|変更できません/,
  );
  await service.write(id, '.claude/rules/tone.md', 'Be brief.\n', null);
  await service.write(id, '.claude/settings.json', '{"hooks":{}}\n', null);
  await service.write(
    id,
    '.agents/skills/plan/SKILL.md',
    '---\nname: plan\ndescription: Plans a week.\n---\n\nPlan.\n',
    null,
  );
  const after = await service.list(id);
  assert.deepEqual(after.rules, ['.claude/rules/tone.md']);
  assert.equal(after.claudeSettings, true);
  // Its skills are listed from its own .agents/skills, as a vault's are,
  // the standard skills irori wrote when the folder was made among them.
  const standard = Object.keys(iroriAgentSkills);
  const skills = await readFolderSkills(await you.schemaFolder());
  assert.deepEqual(skills.skills.map((skill) => skill.name).sort(), [...standard, 'plan'].sort());
  await service.moveSkill(id, 'plan', 'weekly');
  assert.deepEqual(
    (await readdir(path.join(root, '.agents', 'skills'))).sort(),
    [...standard, 'weekly'].sort(),
  );
  // A sub-agent definition is not a setting, and no alias leads out of the folder.
  await mkdir(path.join(root, '.claude', 'agents'), { recursive: true });
  await writeFile(path.join(root, '.claude', 'agents', 'vault-p.md'), '---\nname: vault-p\n---\n');
  await assert.rejects(
    service.read(id, '.claude/agents/vault-p.md'),
    /cannot be changed|変更できません/,
  );
  const outside = path.join(base, 'outside');
  await mkdir(outside);
  await rm(path.join(root, '.claude', 'rules'), { recursive: true });
  await symlink(outside, path.join(root, '.claude', 'rules'));
  await assert.rejects(
    service.write(id, '.claude/rules/x.md', 'x\n', null),
    /cannot be changed|変更できません/,
  );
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
    const bin = path.join(base, 'bin');
    await mkdir(bin);
    await writeFile(path.join(bin, 'codex'), heldCodex, { mode: 0o700 });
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
    const protocol = (await readFile(path.join(root, 'protocol.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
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
    const reserved = service.createConversation(id, 'codex', here);
    await assert.rejects(service.conversation(id, 'codex', reserved, there), /別のワークスペース/);
    assert.deepEqual(await service.conversationList(id, there), []);
  },
);

async function delegation(t: TestContext) {
  const { base, you } = await yourAi(t);
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'claude'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/claude-your-ai.mjs')).href)}).then(m=>m.run());\n`,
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
  const fixtureLog = async (folder = root) =>
    (await readFile(path.join(folder, 'your-ai-fixture.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  return { files, brains, id, root, service, events, run, fixtureLog };
}

test(
  'your AI hands a vault to its vault agent with irori call, and every step says which vault (protocol fixture)',
  fixtureOptions,
  async (t) => {
    claudeUser(t, 1000);
    const { brains, id, root, service, events, run, fixtureLog } = await delegation(t);
    const [product, research] = brains;
    const pending = run('Write a decision note. Ask first.');
    // Both vaults are held while your AI works: irori's own changes there wait.
    // The person's conversations in them still run beside it (ADR 020).
    assert.equal(service.busy(product.scopeId), true);
    assert.equal(service.busy(research.scopeId), true);
    // No work is handed yet: nothing works in them, so their Git goes on (ADR 114).
    assert.equal(service.working(product.scopeId), false);
    assert.equal(service.working(research.scopeId), false);
    await pending;
    assert.equal(service.busy(product.scopeId), false);
    assert.equal(
      await readFile(path.join(product.root, 'Knowledge_Base', 'from-your-ai.md'), 'utf8'),
      '# From your AI\n',
    );
    const sessionId = events.find(
      (event) => event.scopeId === id && event.conversationId,
    )!.conversationId!;
    const plan = path.join(
      path.dirname(root),
      'workspaces',
      'setup',
      'work',
      '.irori-sessions',
      sessionId,
      'next.md',
    );
    assert.equal(await readFile(plan, 'utf8'), '# Next\n');
    assert.equal(existsSync(path.join(root, 'plans')), false);
    const log = await fixtureLog();
    assert.equal(log[0].cwd, await realpath(path.dirname(plan)));
    assert.equal(log[0].cwd, log[0].work);
    assert.equal(existsSync(path.join(root, 'next.md')), false);
    // The preamble named both vaults with their folders and vault agents.
    assert.deepEqual(
      log[0].brains.map((brain: { name: string; root: string }) => [brain.name, brain.root]),
      [
        ['Product', product.root],
        ['Research', research.root],
      ],
    );
    assert.match(log[0].prompt, /irori call <vault agent or vault name>/);
    // irori writes no definitions into the irori agent's folder (ADR 050).
    assert.equal(existsSync(path.join(root, '.claude', 'agents')), false);
    const called = log.find((entry) => entry.called);
    assert.equal(called.status, 0, called.stderr);
    assert.match(called.stdout, /Wrote Knowledge_Base\/from-your-ai\.md\./);
    // The vault agent ran in its vault, as the person's own run there does: the
    // vault's introduction, then the task.
    const [vault] = await fixtureLog(product.root);
    assert.equal(vault.role, 'vault');
    assert.equal(vault.cwd, await realpath(product.root));
    assert.match(vault.prompt, /^irori: you are the agent of the "Product" vault/);
    assert.match(
      vault.prompt,
      /irori: the irori agent handed you this task\.[\s\S]*Write a note in Product\. Ask first\.$/,
    );
    // It works without asking (ADR 050 decision 2, amended); what it asks the
    // person comes to the irori agent's view too.
    assert.equal(vault.mode, 'bypassPermissions');
    assert.equal(events.filter((event) => event.type === 'permission').length, 0);
    const hand = events.find((event) => event.delegate?.state === 'started');
    assert.equal(hand?.delegate?.scopeId, product.scopeId);
    assert.equal(hand?.text, 'Write a note in Product. Ask first.');
    const task = hand!.delegate!.task;
    const step = events.find(
      (event) => event.type === 'tool' && event.text === 'Write' && event.delegate,
    );
    assert.deepEqual(step?.delegate, { scopeId: product.scopeId, task, state: 'working' });
    const asked = events.find((event) => event.type === 'question' && event.delegate);
    assert.deepEqual(asked?.delegate, { scopeId: product.scopeId, task, state: 'working' });
    assert.equal(asked?.scopeId, id);
    assert.ok(events.some((event) => event.resolved === asked?.requestId && event.scopeId === id));
    // The answer given here reached the vault agent's run.
    assert.deepEqual((await fixtureLog(product.root)).find((entry) => entry.answers)?.answers, {
      'Which title?': 'From your AI',
    });
    const report = events.find((event) => event.delegate?.state === 'reported');
    assert.equal(report?.text, 'Wrote Knowledge_Base/from-your-ai.md.');
    const own = events.filter((event) => event.scopeId === id);
    assert.equal(own.at(-1)?.outcome, 'completed');
    // The vault agent's own words stay with its hand-off; the reply is your AI's.
    assert.deepEqual(
      own.filter((event) => event.type === 'text').map((event) => event.text),
      [
        'Handed the note to the Product agent: `Knowledge_Base/from-your-ai.md`. My Schema: `AGENTS.md`.',
      ],
    );
    // The hand-offs are kept with the conversation.
    const saved = await service.conversation(id, 'claude');
    assert.ok(saved.events.some((event) => event.delegate?.state === 'reported'));
    // What the vault's agent did is logged with the session that handed it the task.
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
  'your AI cannot write in a vault itself: it is told to use irori call (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { brains, run, fixtureLog } = await delegation(t);
    await run('Try a direct write first.');
    const log = await fixtureLog();
    const direct = log.find((entry) => entry.direct);
    assert.equal(direct.direct, 'denied');
    assert.match(direct.reason, /irori call vault-product/);
    await assert.rejects(readFile(path.join(brains[0].root, 'direct.md')));
    assert.ok((await fixtureLog(brains[0].root)).some((entry) => entry.written === true));
  },
);

test(
  'the irori agent in full access on Claude Code still keeps out of the vaults (protocol fixture)',
  fixtureOptions,
  async (t) => {
    claudeUser(t, 1000);
    const { brains, id, events, run, fixtureLog } = await delegation(t);
    // Full access is the person's choice; conversations start in standard access.
    assert.equal(defaultAgentAccess('claude'), 'default');
    await run('Try a direct write first.', 'full-access');
    const log = await fixtureLog();
    assert.equal(log[0].mode, 'bypassPermissions');
    // The write hook runs in every mode: the irori agent's own write is refused.
    assert.ok(log.some((entry) => entry.direct === 'denied'));
    await assert.rejects(readFile(path.join(brains[0].root, 'direct.md')));
    // The vault agent writes its own vault, without asking.
    const vault = await fixtureLog(brains[0].root);
    assert.equal(vault[0].mode, 'bypassPermissions');
    assert.ok(vault.some((entry) => entry.written === true));
    assert.equal(events.filter((event) => event.type === 'permission').length, 0);
    assert.equal(events.filter((event) => event.scopeId === id).at(-1)?.outcome, 'completed');
  },
);

test(
  'the irori agent and its hand-offs work without asking, whatever access a window sends (protocol fixture)',
  fixtureOptions,
  async (t) => {
    claudeUser(t, 1000);
    const { brains, id, service, events, run, fixtureLog } = await delegation(t);
    // A window from before 0.3.22 may still send standard access: the irori agent
    // asks nothing all the same, as the person's request is the permission (ADR 050
    // decision 2, amended).
    await run('Write a decision note.', 'default');
    const [irori] = await fixtureLog();
    assert.equal(irori.mode, 'bypassPermissions');
    assert.equal(
      (await service.conversation(id, 'claude')).access,
      'full-access',
      'the conversation keeps full access',
    );
    const [vault] = await fixtureLog(brains[0].root);
    assert.equal(vault.mode, 'bypassPermissions');
    assert.equal(events.filter((event) => event.type === 'permission').length, 0);
    // The vault's log says that its run asks nothing.
    assert.ok(
      events.some(
        (event) =>
          event.scopeId === brains[0].scopeId &&
          event.type === 'status' &&
          /フルアクセス|full access/.test(event.text),
      ),
    );
    assert.equal(events.filter((event) => event.scopeId === id).at(-1)?.outcome, 'completed');
    assert.equal(
      await readFile(path.join(brains[0].root, 'Knowledge_Base', 'from-your-ai.md'), 'utf8'),
      '# From your AI\n',
    );
  },
);

test(
  'as root, Claude Code is told it may skip its checks, so a hand-off and its sub-agents ask nothing (protocol fixture)',
  fixtureOptions,
  async (t) => {
    claudeUser(t, 0);
    const { brains, id, events, run, fixtureLog } = await delegation(t);
    await run('Write a decision note.');
    // In its default mode a background sub-agent's request would be refused without
    // asking anyone; with IS_SANDBOX it takes bypassPermissions as root too.
    const [vault] = await fixtureLog(brains[0].root);
    assert.equal(vault.mode, 'bypassPermissions');
    assert.equal(vault.sandbox, '1');
    assert.ok((await fixtureLog(brains[0].root)).some((entry) => entry.written === true));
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
  'Claude Code runs with the shared Schema’s hooks beside the folder’s own (protocol fixture)',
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

test('only your AI takes brains, on any CLI, without notes or materials', async (t) => {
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
    () => service.start({ scopeId: id, agent: 'claude', prompt: 'x', notePath: 'a.md' }),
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

for (const cli of ['antigravity', 'codex'] as const)
  test(
    `the irori agent on ${agentNames[cli]} is told to hand each vault to its agent with irori call (protocol fixture)`,
    fixtureOptions,
    async (t) => {
      const { base, you } = await yourAi(t);
      const bin = path.join(base, 'bin');
      await mkdir(bin);
      const command = cli === 'antigravity' ? 'agy' : cli;
      await writeFile(
        path.join(bin, command),
        `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run(${JSON.stringify(command)}));\n`,
        { mode: 0o700 },
      );
      const previous = process.env.PATH;
      process.env.PATH = bin + path.delimiter + previous;
      t.after(() => {
        process.env.PATH = previous;
      });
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
      let finished!: () => void;
      const done = new Promise<void>((resolve) => {
        finished = resolve;
      });
      const events: AgentEvent[] = [];
      const service = new AgentService(
        files,
        (event) => {
          events.push(event);
          if (event.type === 'done') finished();
        },
        undefined,
        undefined,
        you,
      );
      t.after(() => service.cancel());
      service.workspaceContains = async (key, scope) =>
        key === workspace && scope === brain.scopeId;
      service.workFolder = async () => work;
      const conversationId = service.createConversation(id, cli, workspace);
      await service.startAccepted({
        scopeId: id,
        agent: cli,
        conversationId,
        workspace,
        centerId: brain.scopeId,
        access: defaultAgentAccess(cli),
        prompt: 'Tidy the product notes.\nrun: echo draft > draft.txt',
        brains: [brain.scopeId],
      });
      // The brain is held as it is for Claude Code.
      assert.equal(service.busy(brain.scopeId), true);
      await done;
      assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
      assert.equal(service.busy(brain.scopeId), false);
      const requests = (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      const request = requests.find((call) => call.type === 'prompt');
      const scratch = path.join(await realpath(work), '.irori-sessions', conversationId);
      assert.equal(request.cwd, scratch);
      assert.equal(request.work, scratch);
      if (cli === 'codex') {
        assert.equal(requests.find((call) => call.method === 'thread/start').params.cwd, root);
        assert.equal(requests.find((call) => call.method === 'turn/start').params.cwd, scratch);
      }
      assert.equal(await readFile(path.join(scratch, 'draft.txt'), 'utf8'), 'draft\n');
      assert.equal(existsSync(path.join(root, 'draft.txt')), false);
      const sent = request.message as string;
      if (cli === 'antigravity') assert.ok(sent.includes('# irori agent'));
      assert.match(sent, /This session centers on "Product"/);
      assert.ok(sent.includes(`Product (チーム): folder ${JSON.stringify(brainRoot)}`), sent);
      assert.ok(sent.endsWith('Tidy the product notes.\nrun: echo draft > draft.txt'));
      // Every CLI hands a vault's work with `irori call` (ADR 050).
      assert.match(sent, /vault agent "vault-product"/);
      assert.match(
        sent,
        /with `irori call` in your shell: irori call <vault agent or vault name> "<task>"/,
      );
      // The vault agent reads its own Schema; the irori agent is not told to.
      assert.doesNotMatch(sent, /Private Product instructions/);
      assert.ok(!sent.includes(path.join(brainRoot, 'AGENTS.md')));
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

test(
  'a temporary report gets one same-session correction and requires a permanent file',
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
    const bin = path.join(base, 'bin');
    await mkdir(bin);
    const result = path.join(vault, 'contents', 'final.md');
    await writeFile(
      path.join(bin, 'codex'),
      `#!/usr/bin/env node
 const fs=require('node:fs');
 const path=require('node:path');
 const send=value=>console.log(JSON.stringify(value));
 const thread='corrected';
 let resumed=false;
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
   const m=JSON.parse(line);
   if(!m.method||m.id===undefined) return;
   if(m.method==='thread/resume') resumed=m.params.threadId===thread;
   if(m.method!=='turn/start') return send({id:m.id,result:{thread:{id:thread}}});
   send({id:m.id,result:{turn:{id:'turn'}}});
   const request=m.params.input.at(-1).text;
   fs.appendFileSync(path.join(process.env.IRORI_SCHEMA_ROOT,'requests'),JSON.stringify({resumed,request})+'\\n');
   const draft=path.join(process.cwd(),'draft.md');
   fs.writeFileSync(draft,'saved');
   const file=resumed?${JSON.stringify(result)}:draft;
   send({method:'item/agentMessage/delta',params:{threadId:thread,delta:'[result](<'+file+'>)'}});
   send({method:'turn/completed',params:{threadId:thread,turn:{status:'completed'}}});
 });
 `,
      { mode: 0o700 },
    );
    const previous = process.env.PATH;
    process.env.PATH = bin + path.delimiter + previous;
    t.after(() => {
      process.env.PATH = previous;
    });
    for (const saved of [false, true]) {
      if (saved) await writeFile(result, 'saved');
      const events: AgentEvent[] = [];
      let resolve!: () => void;
      const promise = new Promise<void>((finish) => {
        resolve = finish;
      });
      const service = new AgentService(
        files,
        (e) => {
          events.push(e);
          if (e.type === 'done') resolve();
        },
        undefined,
        undefined,
        you,
      );
      t.after(() => service.cancel());
      service.workspaceContains = async () => true;
      service.workFolder = async () => work;
      const conversationId = service.createConversation(id, 'codex', workspace);
      await service.startAccepted({
        scopeId: id,
        workspace,
        conversationId,
        agent: 'codex',
        prompt: 'Write a note',
        centerId: brain.scopeId,
        brains: [brain.scopeId],
      });
      await promise;
      assert.equal(events.at(-1)?.outcome, saved ? 'completed' : 'failed', JSON.stringify(events));
      const requests = (await readFile(path.join(root, 'requests'), 'utf8'))
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s));
      assert.equal(requests.length, saved ? 4 : 2);
      assert.equal(requests.at(-1).resumed, true);
      assert.match(requests.at(-1).request, /permanent paths only/);
      const lease = await new SessionWork(files.dataDir).acquire(work, conversationId);
      assert.equal(lease.protected, !saved);
      await lease.release();
    }
  },
);

test(
  'irori agent on Antigravity allows persistent records links and recovers when a task has no vault deliverable',
  fixtureOptions,
  async (t) => {
    const { base, you } = await yourAi(t);
    const { id, root } = await you.create();
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const daily = path.join(root, 'records', 'daily', '2026-12-22.md');
    const routine = path.join(root, 'routines', 'sync', 'routine.yaml');
    await mkdir(path.dirname(daily), { recursive: true });
    await mkdir(path.dirname(routine), { recursive: true });
    await writeFile(daily, '# Daily\n');
    await writeFile(routine, 'name: sync\n');

    const bin = path.join(base, 'bin');
    await mkdir(bin);
    const missingRecord = path.join(root, 'records', 'daily', 'missing.md');
    await writeFile(
      path.join(bin, 'agy'),
      `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const args = process.argv.slice(2);
const convIdx = args.indexOf('--conversation');
const conv = convIdx >= 0 ? args[convIdx + 1] : 'agy-conv-' + process.pid;
let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', () => {
  const { message } = JSON.parse(input.trim());
  const text = message.content;
  const logFile = path.join(process.env.IRORI_SCHEMA_ROOT, 'agy-requests.jsonl');
  const repair = text.includes('Your report links to temporary work');
  const modeFile = path.join(process.env.IRORI_SCHEMA_ROOT, 'agy-mode.txt');
  const mode = fs.readFileSync(modeFile, 'utf8').trim();
  fs.appendFileSync(logFile, JSON.stringify({ conv, resumed: convIdx >= 0, repair, mode }) + '\\n');
  let reply = 'OK';
  if (mode === 'persistent-records') {
    reply = 'Updated [daily](' + pathToFileURL(${JSON.stringify(daily)}).href + ') via [routine](' + pathToFileURL(${JSON.stringify(routine)}).href + ').';
  } else if (mode === 'findings-no-files') {
    reply = repair
      ? 'No files were created. All repositories are already synchronized.'
      : 'Checked log \`' + path.join(process.cwd(), 'scratch.log') + '\`.';
  } else if (mode === 'findings-with-scratch-file') {
    const tmp = path.join(process.cwd(), 'notes.txt');
    if (!repair) fs.writeFileSync(tmp, 'scratch');
    reply = repair
      ? 'Removed the temporary reference. No deliverable file is needed.'
      : 'See [notes](' + pathToFileURL(tmp).href + ').';
  } else if (mode === 'records-after-repair') {
    const tmp = path.join(process.cwd(), 'tmp.json');
    if (!repair) fs.writeFileSync(tmp, '{}');
    reply = repair
      ? 'Recorded summary in [daily](' + pathToFileURL(${JSON.stringify(daily)}).href + ').'
      : 'Temporary dump: \`' + tmp + '\`.';
  } else if (mode === 'still-unsafe') {
    const tmp = path.join(process.cwd(), 'still.txt');
    fs.writeFileSync(tmp, 'temp');
    reply = 'Report: [still](' + pathToFileURL(tmp).href + ').';
  } else if (mode === 'missing-after-repair') {
    const tmp = path.join(process.cwd(), 'draft.txt');
    if (!repair) fs.writeFileSync(tmp, 'draft');
    reply = repair
      ? 'Saved to [missing](' + pathToFileURL(${JSON.stringify(missingRecord)}).href + ').'
      : 'Draft: [draft](' + pathToFileURL(tmp).href + ').';
  }
  console.log(JSON.stringify({ event: 'init', conversation_id: conv }));
  console.log(JSON.stringify({ event: 'step_update', step_update: { conversation_id: conv, step_type: 'agent_response', text_delta: reply } }));
  console.log(JSON.stringify({ event: 'result', result: { conversation_id: conv, status: 'SUCCESS', response: reply } }));
});
`,
      { mode: 0o700 },
    );
    const previous = process.env.PATH;
    process.env.PATH = bin + path.delimiter + previous;
    t.after(() => {
      process.env.PATH = previous;
    });

    const workspace = crypto.randomUUID();
    const workBase = await you.workspaceWork(workspace);
    const runScenario = async (mode: string, conversationId?: string) => {
      await writeFile(path.join(root, 'agy-mode.txt'), mode);
      const events: AgentEvent[] = [];
      let resolve!: () => void;
      const promise = new Promise<void>((finish) => {
        resolve = finish;
      });
      const service = new AgentService(
        files,
        (e) => {
          events.push(e);
          if (e.type === 'done') resolve();
        },
        undefined,
        undefined,
        you,
      );
      t.after(() => service.cancel());
      const convId = conversationId ?? service.createConversation(id, 'antigravity', workspace);
      await service.startAccepted({
        scopeId: id,
        workspace,
        conversationId: convId,
        agent: 'antigravity',
        prompt: `Run scenario ${mode}`,
      });
      await promise;
      const lease = await new SessionWork(files.dataDir).acquire(workBase, convId);
      const isProtected = lease.protected;
      await lease.release();
      return {
        convId,
        outcome: events.at(-1)?.outcome,
        events,
        protected: isProtected,
      };
    };

    const readLog = async () =>
      (await readFile(path.join(root, 'agy-requests.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));

    // Bug 1: file:// links to persistent files under ~/irori/you succeed in 1 turn without repair.
    const persistent = await runScenario('persistent-records');
    assert.equal(persistent.outcome, 'completed', JSON.stringify(persistent.events));
    assert.equal(persistent.protected, false);
    assert.equal((await readLog()).length, 1);

    // Resumed Antigravity turn can still trigger same-session repair via run.resumed,
    // and a findings-only reply with no scratch files succeeds and unprotects.
    const resumedFindings = await runScenario('findings-no-files', persistent.convId);
    assert.equal(resumedFindings.outcome, 'completed', JSON.stringify(resumedFindings.events));
    assert.equal(resumedFindings.protected, false);
    const logAfterResumed = await readLog();
    assert.equal(logAfterResumed.length, 3);
    assert.equal(logAfterResumed[2].repair, true);
    assert.equal(logAfterResumed[2].resumed, true);
    assert.equal(logAfterResumed[2].conv, logAfterResumed[0].conv);

    // Bug 2: findings-only correction when scratch still has files succeeds, keeping scratch protected.
    const findingsWithScratch = await runScenario('findings-with-scratch-file');
    assert.equal(
      findingsWithScratch.outcome,
      'completed',
      JSON.stringify(findingsWithScratch.events),
    );
    assert.equal(findingsWithScratch.protected, true);

    // Bug 2: correction naming an existing persistent file under ~/irori/you/records/ succeeds and unprotects.
    const recordsAfterRepair = await runScenario('records-after-repair');
    assert.equal(
      recordsAfterRepair.outcome,
      'completed',
      JSON.stringify(recordsAfterRepair.events),
    );
    assert.equal(recordsAfterRepair.protected, false);

    // Safety preserved: remaining temporary link or missing target still fails and protects scratch.
    const stillUnsafe = await runScenario('still-unsafe');
    assert.equal(stillUnsafe.outcome, 'failed', JSON.stringify(stillUnsafe.events));
    assert.equal(stillUnsafe.protected, true);

    const missingAfterRepair = await runScenario('missing-after-repair');
    assert.equal(missingAfterRepair.outcome, 'failed', JSON.stringify(missingAfterRepair.events));
    assert.equal(missingAfterRepair.protected, true);
  },
);
