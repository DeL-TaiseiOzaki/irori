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
import {
  conversationFile,
  conversationLines,
  conversationMetas,
  deviceId,
  sessionsOf,
} from './fixtures/conversations';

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
  assert.equal(accounts.known(work.id), true);
  // Asked for as it is removed, it names no folder, and none is made for it again.
  const [, asked] = await Promise.all([
    accounts.remove('codex', work.id),
    accounts.env('codex', work.id),
  ]);
  assert.deepEqual(asked, {});
  assert.equal(existsSync(accounts.folder(work.id)), false);
  assert.equal(existsSync(accounts.folder(kept.id)), true);
  assert.equal(accounts.known(work.id), false);
  assert.deepEqual(
    (await accounts.of('codex')).map((account) => account.id),
    [kept.id],
  );
  // The list names it as removed until its folder is seen gone, whatever else is written meanwhile.
  const file = path.join(base, 'cli-accounts.json');
  const listed = async () => JSON.parse(await readFile(file, 'utf8'));
  await accounts.rename('codex', kept.id, 'Kept on');
  assert.deepEqual((await listed()).removed, [work.id]);
  // A folder that could not go then, as one a program held a file open in, or one the
  // CLI wrote again as its account went, goes when irori next starts.
  await mkdir(accounts.folder(work.id));
  await writeFile(path.join(accounts.folder(work.id), 'auth.json'), '{}');
  // A folder the list does not know is not irori's to remove: it may be an account's
  // whose list was lost. Nor is what is no account's folder by its name.
  const unknown = path.join(base, 'cli-accounts', '6f1c2a3e-58a1-4f0e-9a51-1d0f3f7f1c11');
  const other = path.join(base, 'cli-accounts', 'notes');
  await mkdir(unknown);
  await writeFile(path.join(unknown, 'auth.json'), '{}');
  await mkdir(other);
  await accounts.sweep();
  assert.equal(existsSync(accounts.folder(work.id)), false);
  assert.equal(existsSync(unknown), true);
  assert.equal(existsSync(other), true);
  assert.equal(existsSync(accounts.folder(kept.id)), true);
  assert.equal('removed' in (await listed()), false);
  assert.deepEqual(
    (await accounts.of('codex')).map((account) => [account.id, account.name]),
    [[kept.id, 'Kept on']],
  );
  // What is not an account's id names no folder: nothing outside irori's own is reached.
  assert.throws(() => accounts.folder('../elsewhere'));
  await assert.rejects(accounts.remove('codex', '../elsewhere'));
  // A list that cannot be read is not taken for an empty one: its folders hold sign-ins.
  await writeFile(file, '{"schemaVersion":2}');
  await assert.rejects(accounts.of('codex'), /cli-accounts\.json/);
  await assert.rejects(accounts.add('codex', 'New'), /cli-accounts\.json/);
  assert.equal(await readFile(file, 'utf8'), '{"schemaVersion":2}');
  assert.equal(existsSync(accounts.folder(kept.id)), true);
  // Nor is anything swept by it.
  await assert.rejects(accounts.sweep(), /cli-accounts\.json/);
  assert.equal(existsSync(unknown), true);
  assert.equal(existsSync(accounts.folder(kept.id)), true);
  // What is no JSON at all is said the same way, with the file's name.
  await writeFile(file, '{"schemaVersion":1,"accou');
  await assert.rejects(accounts.of('codex'), /cli-accounts\.json/);
  await assert.rejects(accounts.rename('codex', kept.id, 'Other'), /cli-accounts\.json/);
  // A list that is gone, as one taken away to be mended, and begun again by adding an
  // account: the folders it does not know stay, with their sign-ins.
  await rm(file);
  await accounts.sweep();
  const begun = await accounts.add('codex', 'New');
  await accounts.sweep();
  assert.equal(existsSync(unknown), true);
  assert.equal(existsSync(accounts.folder(kept.id)), true);
  assert.equal(existsSync(accounts.folder(begun.id)), true);
  // An id a mended list names both as an account and as removed is an account.
  await writeFile(
    file,
    JSON.stringify({
      schemaVersion: 1,
      accounts: [{ id: begun.id, agent: 'codex', name: 'New' }],
      removed: [begun.id],
    }),
  );
  await accounts.sweep();
  assert.equal(existsSync(accounts.folder(begun.id)), true);
  assert.deepEqual(
    (await accounts.of('codex')).map((account) => account.id),
    [begun.id],
  );
  // A device that has had no account has nothing to sweep, and is given no list.
  const none = path.join(base, 'fresh');
  await new CliAccounts(none).sweep();
  assert.equal(existsSync(path.join(none, 'cli-accounts.json')), false);
});

test('the account a place was last used with is kept by place and CLI, and goes with the account', async (t) => {
  const { base, accounts } = await store(t);
  const work = await accounts.add('codex', 'Work');
  const side = await accounts.add('claude', 'Side');
  const file = path.join(base, 'cli-account-uses.json');
  const kept = async () => JSON.parse(await readFile(file, 'utf8'));
  assert.equal(await accounts.lastIn('vault', 'codex'), undefined);
  // The CLI's own is what a place starts with: nothing is written for it.
  await accounts.usedIn('vault', 'codex', undefined);
  assert.equal(existsSync(file), false);
  await accounts.usedIn('vault', 'codex', work.id);
  await accounts.usedIn('vault', 'claude', side.id);
  await accounts.usedIn('agent\nworkspace', 'codex', work.id);
  assert.equal(await accounts.lastIn('vault', 'codex'), work.id);
  assert.equal(await accounts.lastIn('vault', 'claude'), side.id);
  assert.equal(await accounts.lastIn('agent\nworkspace', 'codex'), work.id);
  assert.equal(await accounts.lastIn('agent', 'codex'), undefined);
  assert.deepEqual(await kept(), {
    schemaVersion: 1,
    last: { vault: { codex: work.id, claude: side.id }, 'agent\nworkspace': { codex: work.id } },
  });
  // Used with the CLI's own again, the place names none for it.
  await accounts.usedIn('vault', 'claude', undefined);
  assert.equal(await accounts.lastIn('vault', 'claude'), undefined);
  assert.equal(await accounts.lastIn('vault', 'codex'), work.id);
  // An account that is removed is no place's last.
  await accounts.usedIn('vault', 'claude', side.id);
  await accounts.remove('codex', work.id);
  assert.deepEqual(await kept(), { schemaVersion: 1, last: { vault: { claude: side.id } } });
  // What cannot be read of it is as none, keeps nothing from being read of the
  // accounts, and is written over by the next use.
  await writeFile(file, 'not a record');
  assert.equal(await accounts.lastIn('vault', 'claude'), undefined);
  assert.equal(await accounts.has('claude', side.id), true);
  await accounts.usedIn('vault', 'claude', side.id);
  assert.deepEqual(await kept(), { schemaVersion: 1, last: { vault: { claude: side.id } } });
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
if (process.argv.includes('--version')) { console.log('codex-cli 0.0.0'); process.exit(0); }
const home = process.env.CODEX_HOME || '';
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
  const turn = m.method === 'turn/start' || m.method === 'review/start';
  // What a conversation asks is noted in its folder; a list is asked from elsewhere.
  if (turn || m.method.startsWith('thread/'))
    fs.appendFileSync('protocol.jsonl', JSON.stringify({...m, home}) + '\\n');
  // A request that is these words alone is not taken; told again later, they are material.
  if (m.method === 'turn/start' && m.params.input.at(-1).text.endsWith('Lost on the way')) {
    send({id:m.id,error:{code:-32000,message:'not taken'}});
    return;
  }
  // One that ends with these is taken, and nothing comes of it until it is stopped.
  const waits = m.method === 'turn/start' && m.params.input.at(-1).text.endsWith('Wait for me');
  const result = m.method.startsWith('thread/') ? {thread:{id:m.params.threadId || 'fixture-native-' + Date.now()}}
    : turn ? {turn:{id:'fixture-turn-' + Date.now()}}
    : m.method === 'model/list' ? {data:[{id: home ? 'gpt-of-the-account' : 'gpt-own'}]}
    : m.method === 'skills/list' ? {data:[{skills:[{name: home ? 'account-skill' : 'own-skill', description:'', path:'/skills/SKILL.md'}]}]}
    : {};
  send({id:m.id,result});
  if (turn && !waits) {
    send({method:'item/agentMessage/delta',params:{delta:'Done.'}});
    send({method:'turn/completed',params:{turn:{status:'completed'}}});
  }
});
`;

async function codex(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori account runs '));
  const oldPath = process.env.PATH;
  // The CLI's own account is the one with no folder named, whatever this shell names.
  const named = {
    CODEX_HOME: process.env.CODEX_HOME,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
  };
  delete process.env.CODEX_HOME;
  delete process.env.CLAUDE_CONFIG_DIR;
  t.after(async () => {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    for (const [name, value] of Object.entries(named))
      if (value !== undefined) process.env[name] = value;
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
      .map((line) => JSON.parse(line) as { method: string; home: string; params: any });
  const said = (list: AgentEvent[]) =>
    list.filter((e) => e.type === 'status' && e.role !== 'user').map((e) => e.text);
  /** A service that reads the device's files afresh, as irori does when it starts again. */
  function restarted() {
    let ended: (() => void) | undefined;
    const again = new AgentService(files, (event) => event.type === 'done' && ended?.());
    const run = async (input: Partial<StartRun> = {}) => {
      const completed = new Promise<void>((resolve) => {
        ended = resolve;
      });
      again.start({ scopeId: space.scopeId, agent: 'codex', prompt: 'Fixture', ...input });
      await completed;
    };
    return { service: again, run };
  }
  return { base, files, space, vault, service, events, run, asked, said, restarted };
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
    const device = await deviceId(files.dataDir);
    const own = (await conversationMetas(files.dataDir))[0].native[device];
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
    // The list of conversations says it too, for a window that has not read this one again.
    const listed = async () =>
      (await service.conversationList(space.scopeId)).map((row) => 'account' in row && row.account);
    assert.deepEqual(await listed(), [work.id]);
    const [meta] = await conversationMetas(files.dataDir);
    assert.deepEqual(meta.accounts, { [device]: work.id });
    assert.equal(meta.native[device].account, work.id);
    // The account is part of where a session is.
    assert.notEqual(meta.native[device].root, own.root);
    assert.equal('untold' in meta.native[device], false);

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
    const backed = (await conversationMetas(files.dataDir))[0];
    assert.equal('accounts' in backed, false);
    assert.deepEqual(await listed(), [false]);
    assert.equal(backed.native[device].root, own.root);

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
  'a new conversation starts with the account its vault was last used with',
  { ...posix, timeout: 60000 },
  async (t) => {
    const { files, space, vault, service, events, run, asked } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    const folder = service.accounts.folder(work.id);
    const begin = () => service.createConversation(space.scopeId, 'codex');
    const view = (id?: string, scopeId = space.scopeId) =>
      service.conversation(scopeId, 'codex', id);
    const home = async (root?: string) => (await asked(root)).at(-1)?.home;
    // Nothing was used here yet: one not begun shows no account, and takes the CLI's own.
    const first = begin();
    assert.equal('account' in (await view(first)), false);
    await run({ prompt: 'First', conversationId: first });
    assert.equal(await home(), '');
    // Changed in the middle of it: the vault was last used with that account.
    await run({ prompt: 'Second', conversationId: first, account: work.id });
    // The next one shows it before its first instruction, and takes it with none named.
    const second = begin();
    assert.equal((await view(second)).account, work.id);
    await run({ prompt: 'In a new one', conversationId: second });
    assert.equal(await home(), folder);
    assert.equal((await view(second)).account, work.id);
    // Another vault was not used with it.
    const other = await vault('Other');
    assert.equal('account' in (await view(undefined, other.scopeId)), false);
    await run({ scopeId: other.scopeId, prompt: 'Elsewhere' });
    assert.equal(await home(other.root), '');
    // One that names the CLI's own for its first instruction takes that, and the
    // vault was last used with the CLI's own.
    const third = begin();
    await run({ prompt: 'With its own', conversationId: third, account: ownAccount });
    assert.equal(await home(), '');
    assert.equal('account' in (await view(begin())), false);
    // A conversation that has begun keeps its own, whatever its vault was used with since.
    await run({ prompt: 'Again', conversationId: second });
    assert.equal((await view(begin())).account, work.id);
    await run({ prompt: 'Still its own', conversationId: third });
    assert.equal(await home(), '');
    assert.equal('account' in (await view(third)), false);
    assert.equal('account' in (await view(begin())), false);

    // An instruction that names no conversation where there is none yet, as one sent
    // from a phone: the conversation irori makes for it starts the same way.
    const fresh = await vault('Fresh');
    await service.accounts.usedIn(fresh.scopeId, 'codex', work.id);
    assert.equal((await view(undefined, fresh.scopeId)).account, work.id);
    await run({ scopeId: fresh.scopeId, prompt: 'From elsewhere' });
    assert.equal(await home(fresh.root), folder);
    // A routine's step in a vault takes the CLI's own, and is not the person's use of it.
    const step = service.startStep(
      { scopeId: fresh.scopeId, agent: 'codex', prompt: 'Routine step' },
      { preamble: 'A routine step.', directories: [], notice: 'Routine', env: {} },
    );
    await step.done;
    assert.equal(await home(fresh.root), '');
    assert.equal(await service.accounts.lastIn(fresh.scopeId, 'codex'), work.id);
    // A conversation made to hold its first instruction in its queue is made: it shows
    // the CLI's own, and an instruction of it that names no account takes that.
    const waiting = await vault('Waiting');
    await service.accounts.usedIn(waiting.scopeId, 'codex', work.id);
    await service.queueMessage({ scopeId: waiting.scopeId, agent: 'codex', prompt: 'Queued' });
    assert.equal('account' in (await view(undefined, waiting.scopeId)), false);
    const from = events.length;
    await service.startNextQueued(waiting.scopeId);
    for (let tries = 0; !events.slice(from).some((event) => event.type === 'done'); tries++) {
      assert.ok(tries < 400, 'the queued instruction did not run');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(await home(waiting.root), '');
    assert.equal('account' in (await view(undefined, waiting.scopeId)), false);

    // An account this device does not have is not shown, and is the CLI's own.
    await service.accounts.usedIn(space.scopeId, 'codex', '6f1c2a3e-58a1-4f0e-9a51-1d0f3f7f1c11');
    const fourth = begin();
    assert.equal('account' in (await view(fourth)), false);
    await run({ prompt: 'With one that is not here', conversationId: fourth });
    assert.equal(await home(), '');
    // With a list of accounts that cannot be read, a new conversation shows none and
    // starts with the CLI's own, as it did before a vault had a last account. One that
    // is made and kept with a further account does not start: a broken file moves none.
    await run({ prompt: 'Once more', conversationId: second });
    const list = path.join(files.dataDir, 'cli-accounts.json');
    const listed = await readFile(list, 'utf8');
    await writeFile(list, '{"schemaVersion":2}');
    const unread = begin();
    assert.equal('account' in (await view(unread)), false);
    await run({ prompt: 'While the list is broken', conversationId: unread });
    assert.equal(await home(), '');
    await assert.rejects(
      service.startAccepted({
        scopeId: space.scopeId,
        agent: 'codex',
        prompt: 'Kept with the account',
        conversationId: second,
      }),
      /cli-accounts\.json/,
    );
    await writeFile(list, listed);
    // Nor is one that was removed: the vault it was last used in starts with the CLI's own.
    await run({ prompt: 'Once more', conversationId: second });
    await service.accounts.remove('codex', work.id);
    const fifth = begin();
    assert.equal('account' in (await view(fifth)), false);
    await run({ prompt: 'After it went', conversationId: fifth });
    assert.equal(await home(), '');
  },
);

test(
  'a conversation that is made keeps its own account, whatever its first line holds',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { files, space, service, events, run, asked, restarted } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    await run({ prompt: 'Long ago' });
    const old = events.find((event) => event.conversationId)!.conversationId!;
    // The vault has been used with a further account since, in another conversation.
    await run({
      prompt: 'Since',
      conversationId: service.createConversation(space.scopeId, 'codex'),
      account: work.id,
    });
    // The first as an older version kept it, and as one whose run saved no session:
    // nothing on its first line says a request was ever taken.
    const file = conversationFile(sessionsOf(files.dataDir), old);
    const [head, ...rest] = await conversationLines(file);
    assert.ok(rest.length > 0);
    const { access: _access, request: _request, ...header } = JSON.parse(head);
    await writeFile(file, [JSON.stringify({ ...header, native: {} }), ...rest].join('\n') + '\n');
    const again = restarted();
    assert.equal(
      'account' in (await again.service.conversation(space.scopeId, 'codex', old)),
      false,
    );
    await again.run({ prompt: 'Now', conversationId: old });
    assert.equal((await asked()).at(-1)?.home, '');
    // Its first message written again leaves no line on show, and it is still made.
    const first = (await again.service.conversation(space.scopeId, 'codex', old)).events.find(
      (event) => event.role === 'user' && event.text === 'Long ago',
    )!;
    await again.service.rewind(space.scopeId, old, first.id!);
    const rewound = (await conversationLines(file))[0];
    const { access: _a, request: _r, ...bare } = JSON.parse(rewound);
    await writeFile(
      file,
      [JSON.stringify(bare), ...(await conversationLines(file)).slice(1)].join('\n') + '\n',
    );
    const later = restarted();
    assert.deepEqual(
      (await later.service.conversation(space.scopeId, 'codex', old)).events.filter(
        (event) => event.role === 'user',
      ),
      [],
    );
    // Its vault was last used with the further account once more: it still keeps its own.
    await service.accounts.usedIn(space.scopeId, 'codex', work.id);
    await later.run({ prompt: 'Long ago, again', conversationId: old });
    assert.equal((await asked()).at(-1)?.home, '');
  },
);

test('another device’s account is not this one’s', { ...posix, timeout: 30000 }, async (t) => {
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
});

test(
  'a copy and a rewind go on with the conversation’s account, in its folder',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { space, service, events, run, asked } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    const folder = service.accounts.folder(work.id);
    await run({ prompt: 'First question', account: work.id });
    await run({ prompt: 'Second question' });
    const id = events.find((event) => event.conversationId)!.conversationId!;
    const firstEnd = events.find((event) => event.type === 'done')!;
    const copy = await service.fork(space.scopeId, id, firstEnd.id!);
    assert.equal((await service.conversation(space.scopeId, 'codex', copy)).account, work.id);
    await run({ prompt: 'In the copy', conversationId: copy });
    // From the point of the session it was copied at, which is in the account's folder.
    assert.deepEqual(
      (await asked()).slice(-2).map((m) => [m.method, m.home]),
      [
        ['thread/fork', folder],
        ['turn/start', folder],
      ],
    );
    const second = (await service.conversation(space.scopeId, 'codex', id)).events.find(
      (event) => event.role === 'user' && event.text === 'Second question',
    )!;
    await service.rewind(space.scopeId, id, second.id!);
    await run({ prompt: 'Second question, again', conversationId: id });
    assert.deepEqual(
      (await asked()).slice(-2).map((m) => [m.method, m.home]),
      [
        ['thread/fork', folder],
        ['turn/start', folder],
      ],
    );
    assert.equal((await service.conversation(space.scopeId, 'codex', id)).account, work.id);
  },
);

test(
  'a session that began with a CLI’s own command, or never got its first request, is told the conversation with the next',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { files, space, service, events, run, asked, said } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    const folder = service.accounts.folder(work.id);
    await run({ prompt: 'First question' });
    const id = events.find((event) => event.conversationId)!.conversationId!;
    const device = await deviceId(files.dataDir);
    const native = async () => (await conversationMetas(files.dataDir))[0].native[device];
    // The account changes with a command, which goes alone: the new session has heard nothing.
    const command = await run({ prompt: '/review the notes', account: work.id });
    assert.deepEqual(said(command), ['アカウントが変わったため、新しいセッションで続けます。']);
    assert.deepEqual(
      (await asked()).slice(-2).map((m) => [m.method, m.home]),
      [
        ['thread/start', folder],
        ['review/start', folder],
      ],
    );
    assert.equal((await native()).untold, true);
    // The next request tells it, in the session the command began.
    const next = await run({ prompt: 'Second question' });
    assert.deepEqual(said(next), ['これまでの会話を新しいセッションに渡しました。']);
    const told = (await asked()).slice(-2);
    assert.deepEqual(
      told.map((m) => [m.method, m.home]),
      [
        ['thread/resume', folder],
        ['turn/start', folder],
      ],
    );
    assert.match(JSON.stringify(told[1].params), /First question/);
    assert.equal('untold' in (await native()), false);
    // Once.
    assert.deepEqual(said(await run({ prompt: 'Third question' })), []);
    assert.doesNotMatch(JSON.stringify((await asked()).at(-1)!.params), /First question/);
    // Gone back to the point the command left, by editing what followed it, the session
    // there has still heard nothing, and is told again. So is a copy made at that point.
    const shown = async () => (await service.conversation(space.scopeId, 'codex', id)).events;
    const reviewed = (await shown()).filter((event) => event.type === 'done')[1];
    const copy = await service.fork(space.scopeId, id, reviewed.id!);
    const second = (await shown()).find((event) => event.text === 'Second question')!;
    await service.rewind(space.scopeId, id, second.id!);
    assert.equal((await native()).untold, true);
    const edited = await run({ prompt: 'Second question, edited', conversationId: id });
    assert.deepEqual(said(edited), ['これまでの会話を新しいセッションに渡しました。']);
    const branched = (await asked()).slice(-2);
    assert.deepEqual(
      branched.map((m) => [m.method, m.home]),
      [
        ['thread/fork', folder],
        ['turn/start', folder],
      ],
    );
    assert.match(JSON.stringify(branched[1].params), /First question/);
    assert.equal('untold' in (await native()), false);
    const copied = await run({ prompt: 'In the copy', conversationId: copy });
    assert.deepEqual(said(copied), ['これまでの会話を新しいセッションに渡しました。']);
    assert.match(JSON.stringify((await asked()).at(-1)!.params), /First question/);
    // The original is the latest again for what follows.
    await run({ prompt: 'Third question, again', conversationId: id });

    // A request that told a new session the conversation and never reached it: the
    // session is kept, and is told again.
    const lost = await run({ prompt: 'Lost on the way', account: ownAccount, conversationId: id });
    assert.equal(lost.at(-1)?.outcome, 'failed');
    assert.equal((await native()).untold, true);
    const again = await run({ prompt: 'Fourth question', conversationId: id });
    assert.deepEqual(said(again), ['これまでの会話を新しいセッションに渡しました。']);
    const retold = (await asked()).slice(-2);
    assert.deepEqual(
      retold.map((m) => [m.method, m.home]),
      [
        ['thread/resume', ''],
        ['turn/start', ''],
      ],
    );
    assert.match(JSON.stringify(retold[1].params), /First question/);
    assert.equal('untold' in (await native()), false);
    // Codex has no command that empties its session: words that are Claude Code's for it
    // begin a session that is told as after any other.
    await run({ prompt: 'Fifth question', account: work.id, conversationId: id });
    await run({ prompt: '/new', account: ownAccount, conversationId: id });
    assert.equal((await native()).untold, true);
  },
);

test(
  'a conversation’s first request that never reached the CLI is told with the next',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { files, run, asked, said } = await codex(t);
    const lost = await run({ prompt: 'Lost on the way' });
    assert.equal(lost.at(-1)?.outcome, 'failed');
    const device = await deviceId(files.dataDir);
    const native = async () => (await conversationMetas(files.dataDir))[0].native[device];
    assert.equal((await native()).untold, true);
    const next = await run({ prompt: 'Second question' });
    assert.deepEqual(said(next), ['これまでの会話を新しいセッションに渡しました。']);
    const told = (await asked()).slice(-2);
    assert.deepEqual(
      told.map((m) => m.method),
      ['thread/resume', 'turn/start'],
    );
    assert.match(JSON.stringify(told[1].params), /Lost on the way/);
    assert.equal('untold' in (await native()), false);
    // A first request that arrived is not told again, nor is a first command's turn.
    assert.deepEqual(said(await run({ prompt: 'Third question' })), []);
    assert.doesNotMatch(JSON.stringify((await asked()).at(-1)!.params), /Lost on the way/);
  },
);

test(
  'a turn stopped before the CLI showed anything has not told its session the conversation',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { files, space, service, run, asked, said } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    await run({ prompt: 'First question' });
    const device = await deviceId(files.dataDir);
    const native = async () => (await conversationMetas(files.dataDir))[0].native[device];
    // The other account's session is told the conversation with a request the person
    // stops before anything came of it.
    const stopped = run({ prompt: 'Wait for me', account: work.id });
    for (let tries = 0; ; tries++) {
      if ((await asked()).some((m) => m.method === 'turn/start' && m.home)) break;
      assert.ok(tries < 400, 'the turn did not start');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await service.cancel(space.scopeId);
    assert.equal((await stopped).at(-1)?.outcome, 'cancelled');
    assert.equal((await native()).untold, true);
    // The next request goes on in that session and tells it, once.
    const next = await run({ prompt: 'Second question' });
    assert.deepEqual(said(next), ['これまでの会話を新しいセッションに渡しました。']);
    const told = (await asked()).slice(-2);
    assert.deepEqual(
      told.map((m) => [m.method, m.home]),
      [
        ['thread/resume', service.accounts.folder(work.id)],
        ['turn/start', service.accounts.folder(work.id)],
      ],
    );
    assert.match(JSON.stringify(told[1].params), /First question/);
    assert.equal('untold' in (await native()), false);
    assert.deepEqual(said(await run({ prompt: 'Third question' })), []);
  },
);

test(
  'a conversation begun with a CLI’s own command is not told that command again',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { files, run, asked, said } = await codex(t);
    await run({ prompt: '/review the notes' });
    const device = await deviceId(files.dataDir);
    assert.equal('untold' in (await conversationMetas(files.dataDir))[0].native[device], false);
    assert.deepEqual(said(await run({ prompt: 'Second question' })), []);
    assert.doesNotMatch(JSON.stringify((await asked()).at(-1)!.params), /review the notes/);
  },
);

test(
  'a session of a further account is not taken for the CLI’s own after a version that knows no accounts kept the conversation',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { files, service, run, asked, restarted } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    await run({ prompt: 'First question', account: work.id });
    const device = await deviceId(files.dataDir);
    const [meta] = await conversationMetas(files.dataDir);
    // Such a version writes a session back without what it does not know of it.
    const file = conversationFile(sessionsOf(files.dataDir), meta.id);
    const [head, ...rest] = await conversationLines(file);
    const header = JSON.parse(head);
    assert.equal(header.native[device].account, work.id);
    delete header.native[device].account;
    await writeFile(file, [JSON.stringify(header), ...rest].join('\n') + '\n');
    // Chosen back to the CLI's own, the conversation begins a session there: the kept
    // one is in the account's folder, which where it is still says.
    await restarted().run({ prompt: 'Second question', account: ownAccount });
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
  'no run starts with an account that is being signed out of or removed',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { space, service, run, asked } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    await run({ prompt: 'First question' });
    service.accountHeld = (agent, account) => agent === 'codex' && account === work.id;
    await assert.rejects(
      service.startAccepted({
        scopeId: space.scopeId,
        agent: 'codex',
        prompt: 'Second question',
        account: work.id,
      }),
      /ログアウトまたはアカウントの削除|signed out of, or its account removed/,
    );
    // Nothing was asked of the CLI, and the conversation keeps the account it had.
    assert.equal((await asked()).length, 2);
    assert.equal('account' in (await service.conversation(space.scopeId, 'codex')), false);
    // Its other accounts run meanwhile.
    await run({ prompt: 'Second question' });
    assert.equal((await asked()).at(-1)?.home, '');
    service.accountHeld = undefined;
    await run({ prompt: 'Third question', account: work.id });
    assert.equal((await asked()).at(-1)?.home, service.accounts.folder(work.id));
    // Named while its removal goes on, when its folder is already gone, it is still
    // refused: the instruction is not moved to the CLI's own account.
    const before = (await asked()).length;
    service.accountHeld = (agent, account) => agent === 'codex' && account === work.id;
    await service.accounts.remove('codex', work.id);
    await assert.rejects(
      service.startAccepted({
        scopeId: space.scopeId,
        agent: 'codex',
        prompt: 'Fourth question',
        account: work.id,
      }),
      /ログアウトまたはアカウントの削除|signed out of, or its account removed/,
    );
    // So is one that names none, in a conversation that has that account.
    await assert.rejects(
      service.startAccepted({ scopeId: space.scopeId, agent: 'codex', prompt: 'Fourth question' }),
      /ログアウトまたはアカウントの削除|signed out of, or its account removed/,
    );
    assert.equal((await asked()).length, before);
    // Once it is gone, the conversation goes on with the CLI's own.
    service.accountHeld = undefined;
    await run({ prompt: 'Fourth question' });
    assert.equal((await asked()).at(-1)?.home, '');
  },
);

test(
  'a further account has its own models and its own skills, asked for with its folder',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { space, service } = await codex(t);
    const work = await service.accounts.add('codex', 'Work');
    const ids = async (account?: string) =>
      (await service.models('codex', account)).models.map((model) => model.id);
    assert.deepEqual(await ids(), ['gpt-own']);
    assert.deepEqual(await ids(work.id), ['gpt-of-the-account']);
    // One this device does not have is the CLI's own.
    assert.deepEqual(await ids('6f1c2a3e-58a1-4f0e-9a51-1d0f3f7f1c11'), ['gpt-own']);
    const skills = async (account?: string) =>
      (await service.commands(space.scopeId, 'codex', account))
        .filter((command) => command.skill)
        .map((command) => command.name);
    assert.deepEqual(await skills(), ['own-skill']);
    assert.deepEqual(await skills(work.id), ['account-skill']);
    assert.deepEqual(await skills(ownAccount), ['own-skill']);
    const id = work.id;
    assert.equal(hostArguments.agentCommands.safeParse([space.scopeId, 'codex']).success, true);
    assert.equal(hostArguments.agentCommands.safeParse([space.scopeId, 'codex', id]).success, true);
    assert.equal(
      hostArguments.agentCommands.safeParse([space.scopeId, 'codex', '../x']).success,
      false,
    );
  },
);

test(
  'a task handed to a vault’s agent names its account, and one that names none takes the CLI’s own',
  { ...posix, timeout: 30000 },
  async (t) => {
    const { vault, service, asked } = await codex(t);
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
    await handed.result;
    assert.deepEqual(
      (await asked(other.root)).map((m) => [m.method, m.home]),
      [
        ['thread/start', service.accounts.folder(work.id)],
        ['turn/start', service.accounts.folder(work.id)],
      ],
    );
    assert.equal(service.runningWith('codex', work.id), false);
    // What was handed over is not what the person used the vault with: a new
    // conversation there starts with the CLI's own.
    assert.equal(await service.accounts.lastIn(other.scopeId, 'codex'), undefined);
    const next = service.createConversation(other.scopeId, 'codex');
    assert.equal('account' in (await service.conversation(other.scopeId, 'codex', next)), false);
    // One handed by a run on the CLI's own account takes the CLI's own.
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
