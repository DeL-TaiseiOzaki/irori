import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentService } from '../src/agents/service';
import { CliAccounts } from '../src/host/cli-accounts';
import { FileService } from '../src/host/files';
import { hostArguments } from '../src/domain/host-requests';
import { messageInput } from '../src/domain/conversation';
import { accountLimit, accountNamesOf, ownAccount } from '../src/domain/providers';
import type { AgentEvent, StartRun } from '../src/domain/types';
import { conversationMetas, deviceId } from './fixtures/conversations';

const posix = { skip: process.platform === 'win32' && 'POSIX protocol fixture executable' };

async function store(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori accounts '));
  t.after(() => rm(base, { recursive: true, force: true }));
  return { base, accounts: new CliAccounts(base) };
}

test('a further account is a named, empty folder in irori’s data, and nothing else', async (t) => {
  const { base, accounts } = await store(t);
  assert.deepEqual(await accounts.of('claude'), []);
  const work = await accounts.add('claude', '  Work  ');
  assert.equal(work.name, 'Work');
  assert.match(work.id, /^[0-9a-f-]{36}$/);
  const folder = accounts.folder(work.id);
  assert.equal(folder, path.join(base, 'cli-accounts', work.id));
  // Empty: nothing of the person's own CLI setup is put in it.
  assert.deepEqual(await readdir(folder), []);
  if (process.platform !== 'win32') assert.equal((await stat(folder)).mode & 0o777, 0o700);
  // The list keeps the name the person gave and which CLI it is of, and no more.
  assert.deepEqual(JSON.parse(await readFile(path.join(base, 'cli-accounts.json'), 'utf8')), {
    schemaVersion: 1,
    accounts: [{ id: work.id, agent: 'claude', name: 'Work' }],
  });
  // Each CLI's accounts are its own, and are named to it by its own variable.
  const side = await accounts.add('codex', 'Work');
  assert.deepEqual(await accounts.env('claude', work.id), { CLAUDE_CONFIG_DIR: folder });
  assert.deepEqual(await accounts.env('codex', side.id), {
    CODEX_HOME: accounts.folder(side.id),
  });
  // The CLI's own account, another CLI's, and one this device does not have name no folder.
  assert.deepEqual(await accounts.env('claude', undefined), {});
  assert.deepEqual(await accounts.env('claude', side.id), {});
  assert.deepEqual(await accounts.env('claude', '6f1c2a3e-58a1-4f0e-9a51-1d0f3f7f1c11'), {});
  assert.equal(await accounts.has('claude', work.id), true);
  assert.equal(await accounts.has('codex', work.id), false);
  // A folder taken away under irori is there again when the CLI is given it: Codex takes none that is not.
  await rm(accounts.folder(side.id), { recursive: true });
  await accounts.env('codex', side.id);
  assert.equal(existsSync(accounts.folder(side.id)), true);
});

test('an account’s name is the person’s: one line, one of a kind for its CLI', async (t) => {
  const { accounts } = await store(t);
  const work = await accounts.add('claude', 'Work');
  await assert.rejects(accounts.add('claude', 'work'), /すでにあります|already there/);
  await assert.rejects(accounts.add('claude', '   '), /1〜40|1 to 40/);
  await assert.rejects(accounts.add('claude', 'x'.repeat(41)), /1〜40|1 to 40/);
  await assert.rejects(accounts.add('claude', 'two\nlines'), /1〜40|1 to 40/);
  // The Antigravity CLI has one account.
  await assert.rejects(accounts.add('antigravity', 'Work'), /1 つ|one account/);
  const home = await accounts.add('claude', '個人');
  await assert.rejects(accounts.rename('claude', home.id, 'WORK'), /すでにあります|already there/);
  // Its own name in other letters is no other account's.
  await accounts.rename('claude', work.id, 'WORK');
  assert.deepEqual(
    (await accounts.of('claude')).map((account) => account.name),
    ['WORK', '個人'],
  );
  await assert.rejects(accounts.rename('codex', work.id, 'Other'), /もうありません|no longer/);
  for (let count = 2; count < accountLimit; count++) await accounts.add('claude', `n${count}`);
  await assert.rejects(accounts.add('claude', 'one more'), /まで|at most/);
  // Another CLI's are counted apart.
  await accounts.add('codex', 'Work');
});

test('removing an account removes its folder, and a list that cannot be read is left alone', async (t) => {
  const { base, accounts } = await store(t);
  const work = await accounts.add('codex', 'Work');
  const kept = await accounts.add('codex', 'Kept');
  await writeFile(path.join(accounts.folder(work.id), 'auth.json'), '{}');
  await assert.rejects(accounts.remove('claude', work.id), /もうありません|no longer/);
  await accounts.remove('codex', work.id);
  assert.equal(existsSync(accounts.folder(work.id)), false);
  assert.equal(existsSync(accounts.folder(kept.id)), true);
  assert.deepEqual(
    (await accounts.of('codex')).map((account) => account.id),
    [kept.id],
  );
  // What is not an account's id names no folder: nothing outside irori's own is reached.
  assert.throws(() => accounts.folder('../elsewhere'));
  await assert.rejects(accounts.remove('codex', '../elsewhere'));
  // A list that cannot be read is not taken for an empty one: its folders hold sign-ins.
  const file = path.join(base, 'cli-accounts.json');
  await writeFile(file, '{"schemaVersion":2}');
  await assert.rejects(accounts.of('codex'), /cli-accounts\.json/);
  await assert.rejects(accounts.add('codex', 'New'), /cli-accounts\.json/);
  assert.equal(await readFile(file, 'utf8'), '{"schemaVersion":2}');
  assert.equal(existsSync(accounts.folder(kept.id)), true);
});

test('a window names an account by irori’s id for it, or the CLI’s own', () => {
  const id = '6f1c2a3e-58a1-4f0e-9a51-1d0f3f7f1c11';
  for (const method of ['signInProvider', 'signOutProvider'] as const) {
    assert.equal(hostArguments[method].safeParse(['claude']).success, true);
    assert.equal(hostArguments[method].safeParse(['claude', id]).success, true);
    assert.equal(hostArguments[method].safeParse(['claude', '../x']).success, false);
  }
  assert.equal(hostArguments.providerAccounts.safeParse([]).success, true);
  assert.equal(hostArguments.addProviderAccount.safeParse(['codex', 'Work']).success, true);
  assert.equal(hostArguments.addProviderAccount.safeParse(['codex', '']).success, false);
  assert.equal(hostArguments.addProviderAccount.safeParse(['gpt', 'Work']).success, false);
  assert.equal(hostArguments.renameProviderAccount.safeParse(['codex', id, 'Home']).success, true);
  assert.equal(
    hostArguments.renameProviderAccount.safeParse(['codex', 'x', 'Home']).success,
    false,
  );
  assert.equal(hostArguments.removeProviderAccount.safeParse(['codex', id]).success, true);
  assert.equal(hostArguments.removeProviderAccount.safeParse(['codex']).success, false);
  // An instruction names a further account, the CLI's own, or none: its conversation's.
  const said = (account?: string) =>
    messageInput.safeParse({ prompt: 'x', ...(account !== undefined && { account }) }).success;
  assert.equal(said(), true);
  assert.equal(said(id), true);
  assert.equal(said(ownAccount), true);
  assert.equal(said('Work'), false);
  // The names a conversation's menu offers come with the list of the CLIs.
  assert.deepEqual(
    accountNamesOf([
      { id: 'claude', found: true, available: true, version: '1', accounts: [] },
      {
        id: 'codex',
        found: true,
        available: true,
        version: '1',
        accounts: [{ id, name: 'Work', signedIn: true }],
      },
    ]),
    { codex: [{ id, name: 'Work' }] },
  );
});

// This executable is a protocol fixture, not a native-provider acceptance test. It
// notes the configuration folder it was started with beside each request.
const codexFixture = `#!/usr/bin/env node
const fs = require('node:fs');
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  fs.appendFileSync('protocol.jsonl', JSON.stringify({...m, home: process.env.CODEX_HOME || ''}) + '\\n');
  const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
  const result = m.method.startsWith('thread/') ? {thread:{id:m.params.threadId || 'fixture-native-' + Date.now()}}
    : m.method === 'turn/start' ? {turn:{id:'fixture-turn'}} : {};
  send({id:m.id,result});
  if (m.method === 'turn/start') {
    send({method:'item/agentMessage/delta',params:{delta:'Done.'}});
    send({method:'turn/completed',params:{turn:{status:'completed'}}});
  }
});
`;

async function codex(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori account runs '));
  const oldPath = process.env.PATH;
  t.after(async () => {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    await rm(base, { recursive: true, force: true });
  });
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  await writeFile(path.join(bin, 'codex'), codexFixture, { mode: 0o700 });
  process.env.PATH = bin + path.delimiter + oldPath;
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const vault = async (name: string) => {
    const root = path.join(base, name);
    await mkdir(root);
    return files.register(root, name, 'personal');
  };
  const space = await vault('KB');
  const events: AgentEvent[] = [];
  let done: (() => void) | undefined;
  const service = new AgentService(files, (event) => {
    events.push(event);
    if (event.type === 'done') done?.();
  });
  /** One run of the vault's latest conversation, or of a new one. */
  async function run(input: Partial<StartRun> = {}) {
    const from = events.length;
    const completed = new Promise<void>((resolve) => {
      done = resolve;
    });
    service.start({ scopeId: space.scopeId, agent: 'codex', prompt: 'Fixture', ...input });
    await completed;
    return events.slice(from);
  }
  /** What the CLI was asked in a vault's folder: each thread request, and the folder it was started with. */
  const asked = async (root = space.root) =>
    (await readFile(path.join(root, 'protocol.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { method: string; home: string; params: any })
      .filter((m) => m.method.startsWith('thread/') || m.method === 'turn/start');
  const said = (list: AgentEvent[]) =>
    list.filter((e) => e.type === 'status' && e.role !== 'user').map((e) => e.text);
  return { base, files, space, vault, service, events, run, asked, said };
}

test(
  'a conversation runs with the account chosen for it, keeps it, and is retold when it changes',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { files, space, service, run, asked, said } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    const folder = service.accounts.folder(work.id);
    // With none chosen a conversation takes the CLI's own: no folder is named to it.
    assert.deepEqual(said(await run({ prompt: 'First question' })), []);
    assert.deepEqual(
      (await asked()).map((m) => [m.method, m.home]),
      [
        ['thread/start', ''],
        ['turn/start', ''],
      ],
    );
    const view = () => service.conversation(space.scopeId, 'codex');
    assert.equal('account' in (await view()), false);
    assert.equal(service.runningWith('codex'), false);

    // Changed in the middle of the conversation: its session is in another account's
    // folder, so a new one begins there and hears what was said so far.
    const changed = await run({ prompt: 'Second question', account: work.id });
    assert.deepEqual(said(changed), [
      'アカウントが変わったため、新しいセッションで続けます。',
      'これまでの会話を新しいセッションに渡しました。',
    ]);
    const second = (await asked()).slice(2);
    assert.deepEqual(
      second.map((m) => [m.method, m.home]),
      [
        ['thread/start', folder],
        ['turn/start', folder],
      ],
    );
    assert.match(JSON.stringify(second[1].params), /First question/);
    assert.equal((await view()).account, work.id);
    const device = await deviceId(files.dataDir);
    const [meta] = await conversationMetas(files.dataDir);
    assert.deepEqual(meta.accounts, { [device]: work.id });
    assert.equal(meta.native[device].account, work.id);

    // An instruction that names none keeps the conversation's, and goes on in its session.
    assert.deepEqual(said(await run({ prompt: 'Third question' })), []);
    assert.deepEqual(
      (await asked()).slice(4).map((m) => [m.method, m.home]),
      [
        ['thread/resume', folder],
        ['turn/start', folder],
      ],
    );

    // Back to the CLI's own, by its name.
    const back = await run({ prompt: 'Fourth question', account: ownAccount });
    assert.equal(said(back)[0], 'アカウントが変わったため、新しいセッションで続けます。');
    assert.deepEqual(
      (await asked()).slice(6).map((m) => [m.method, m.home]),
      [
        ['thread/start', ''],
        ['turn/start', ''],
      ],
    );
    assert.equal('account' in (await view()), false);
    assert.equal('accounts' in (await conversationMetas(files.dataDir))[0], false);

    // An account since removed is the CLI's own: the conversation goes on there.
    await run({ prompt: 'Fifth question', account: work.id });
    await service.accounts.remove('codex', work.id);
    const after = await run({ prompt: 'Sixth question' });
    assert.equal(said(after)[0], 'アカウントが変わったため、新しいセッションで続けます。');
    assert.deepEqual(
      (await asked()).slice(-2).map((m) => [m.method, m.home]),
      [
        ['thread/start', ''],
        ['turn/start', ''],
      ],
    );
  },
);

test(
  'another device’s account is not this one’s, and a copy keeps its conversation’s',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { files, space, service, run, asked } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    await run({ account: work.id });
    const here = await deviceId(files.dataDir);
    // The same conversation read by another device, which has no such account.
    const there = '0b0f6a4e-3f0f-4c56-9d0c-3c1c8f0a7b21';
    await writeFile(
      path.join(files.dataDir, 'device.json'),
      JSON.stringify({ schemaVersion: 1, id: there }),
    );
    const elsewhere = new AgentService(files, () => {});
    assert.equal('account' in (await elsewhere.conversation(space.scopeId, 'codex')), false);
    let ended!: () => void;
    const completed = new Promise<void>((resolve) => {
      ended = resolve;
    });
    const other = new AgentService(files, (event) => event.type === 'done' && ended());
    other.start({ scopeId: space.scopeId, agent: 'codex', prompt: 'From the other device' });
    await completed;
    assert.equal((await asked()).at(-1)?.home, '');
    // The first device's choice stays its own.
    const [meta] = await conversationMetas(files.dataDir);
    assert.deepEqual(meta.accounts, { [here]: work.id });
    await writeFile(
      path.join(files.dataDir, 'device.json'),
      JSON.stringify({ schemaVersion: 1, id: here }),
    );
    assert.equal((await service.conversation(space.scopeId, 'codex')).account, work.id);
  },
);

test(
  'a task handed to a vault’s agent takes the account of the run that hands it',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { vault, service, asked, events } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    const other = await vault('Other');
    const handed = await service.startHanded(
      {
        scopeId: other.scopeId,
        agent: 'codex',
        access: 'full-access',
        task: 'Tidy',
        account: work.id,
      },
      {},
    );
    // While it runs, the account is in use: signing it out or removing it waits.
    assert.equal(
      service.runningWith('codex', work.id) || events.some((e) => e.type === 'done'),
      true,
    );
    await handed.result;
    assert.deepEqual(
      (await asked(other.root)).map((m) => [m.method, m.home]),
      [
        ['thread/start', service.accounts.folder(work.id)],
        ['turn/start', service.accounts.folder(work.id)],
      ],
    );
    assert.equal(service.runningWith('codex', work.id), false);
    // One handed by a run on the CLI's own account takes the CLI's own, whatever its vault's last took.
    const again = await service.startHanded(
      {
        scopeId: other.scopeId,
        agent: 'codex',
        access: 'full-access',
        task: 'Tidy again',
        account: ownAccount,
      },
      {},
    );
    await again.result;
    assert.equal((await asked(other.root)).at(-1)?.home, '');
  },
);
