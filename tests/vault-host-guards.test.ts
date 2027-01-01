// What waits for what in the vaults of an SSH host (ADR 083 D2, 084 D3, 085 D3, 086 D3,
// 087 D1, 114). The vault host keeps these guards by itself (src/remote/host.ts), so it runs
// here in this process, with no login; the person's device is `ask`. That a run holds the
// moves and deletions of a vault's files is in tests/organize-during-runs.test.ts.
import './fixtures/own-git-config';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createVaultHost, type HostQuestion } from '../src/remote/host';
import type { GitStatus, GitSubmodules } from '../src/domain/git';
import type { CloudConnection, Document, Space } from '../src/domain/types';
import { posixOnly, until } from './fixtures/remote-hosts';

/** A vault host in this process, its trash and its vaults' folders in one of this test. */
async function vaultHost(
  t: TestContext,
  ask: (question: HostQuestion) => Promise<unknown> = async () => false,
) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori-vault-host-')));
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'agy'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
    { mode: 0o700 },
  );
  const previous = { PATH: process.env.PATH, XDG_DATA_HOME: process.env.XDG_DATA_HOME };
  process.env.PATH = bin + path.delimiter + previous.PATH;
  process.env.XDG_DATA_HOME = path.join(base, 'share');
  const host = await createVaultHost({ dataDir: path.join(base, 'host'), emit: () => {}, ask });
  t.after(async () => {
    await host.close();
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    await rm(base, { recursive: true, force: true, maxRetries: 5 });
  });
  const call = <T = unknown>(method: string, ...args: unknown[]) =>
    host.call(method, args) as Promise<T>;
  /** A vault holding `files`, registered there. */
  const vault = async (name: string, files: Record<string, string>, layers?: string[]) => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(base, name, file)), { recursive: true });
      await writeFile(path.join(base, name, file), text);
    }
    return call<Space>('registerVault', path.join(base, name), name, null, layers ?? null);
  };
  return { base, host, call, vault };
}

/** Every file, folder and link below `root` with what it holds, apart from Git's own. */
async function everything(root: string) {
  const found: Record<string, string> = {};
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    const at = path.join(entry.parentPath, entry.name);
    const name = path.relative(root, at);
    if (name.split(path.sep).includes('.git')) continue;
    found[name] = entry.isSymbolicLink()
      ? `-> ${await readlink(at)}`
      : entry.isDirectory()
        ? 'folder'
        : await readFile(at, 'utf8');
  }
  return found;
}

/** Vaults with something of every kind that is changed from the window. */
async function furnished(t: TestContext) {
  const there = await vaultHost(t);
  const { base, call, vault } = there;
  const lab = await vault('lab', {
    'AGENTS.md': '# Lab\n',
    '.claude/rules/seed.md': 'Fix the seed.\n',
    'Knowledge_Base/a.md': '# A\n',
    'Knowledge_Base/b.md': '# B\n',
    'contents/unregistered/old.csv': 'a,b\n',
  });
  const box = await vault('box', { 'data.csv': 'a,b\n' }, ['contents']);
  const other = await vault('other', { 'Knowledge_Base/c.md': '# C\n' });
  const far = path.join(base, 'far');
  await mkdir(far);
  await writeFile(path.join(far, 'paper.md'), '# Paper\n');
  const connection = await call<CloudConnection>('addLocalFolder', {
    scopeId: lab.scopeId,
    path: far,
    contentsRoot: 'contents',
    name: 'far',
  });
  await call('connectCloud', lab.scopeId, connection.mountId);
  await call('gitInit', lab.scopeId);
  return {
    ...there,
    lab: lab.scopeId,
    box: box.scopeId,
    other: other.scopeId,
    mount: connection.mountId,
    doc: await call<Document>('read', lab.scopeId, 'Knowledge_Base/a.md'),
    version: async () => (await call<GitStatus>('gitStatus', lab.scopeId)).version,
    vaults: async () =>
      Promise.all(['lab', 'box', 'other', 'far'].map((name) => everything(path.join(base, name)))),
  };
}

type Case = [says: string, method: string, ...args: unknown[]];
/** What each case is refused with, or that it was done; all are asked at once, in this turn. */
const refusals = (call: (method: string, ...args: unknown[]) => Promise<unknown>, cases: Case[]) =>
  Promise.all(
    cases.map(([, method, ...args]) =>
      call(method, ...args).then(
        () => 'done',
        (error: Error) => error.message,
      ),
    ),
  );

test(
  "while Git works in a vault on a host, no change to the host's vaults is taken",
  posixOnly,
  async (t) => {
    const { base, call, lab, box, other, mount, doc, version, vaults } = await furnished(t);
    const plain = path.join(base, 'plain');
    await mkdir(plain);
    const cases: Case[] = [
      ['a save', 'save', { ...doc, text: '# Saved\n' }],
      ['a new folder', 'createEntry', lab, 'Knowledge_Base', { kind: 'folder', name: 'new' }],
      ['a new note', 'createNote', lab, 'New', 'Knowledge_Base'],
      ['a new note in Contents', 'createCloudNote', box, '', 'New'],
      ["today's note", 'dailyNote', lab],
      ['a comment', 'addNoteComment', lab, doc.path, { body: 'Check this.' }],
      ['a rename in Knowledge', 'moveEntry', lab, doc.path, 'Knowledge_Base/c.md'],
      ['a rename in the Schema', 'moveEntry', lab, '.claude/rules/seed.md', '.claude/rules/s.md'],
      ['a rename in Contents', 'moveEntry', box, 'data.csv', 'moved.csv'],
      ["a note's move from its title", 'moveNote', doc, 'Knowledge_Base/c.md', true],
      ['a copy into another vault', 'copyEntry', lab, doc.path, other, 'Knowledge_Base'],
      ['a move into another vault', 'moveToVault', lab, doc.path, other, 'Knowledge_Base'],
      ['a deletion in Knowledge', 'trashEntry', lab, doc.path],
      ['a deletion in the Schema', 'trashEntry', lab, '.claude/rules/seed.md'],
      ['a deletion in Contents', 'trashEntry', box, 'data.csv'],
      ["a note's deletion", 'trashNote', doc],
      ['the indexes', 'updateIndexes', lab],
      ["a run's undoing", 'putRunFiles', lab, randomUUID(), 'before'],
      ['a rule', 'writeSchemaFile', lab, '.claude/rules/new.md', 'New.\n', null],
      ["a vault's name", 'saveVaultSettings', lab, { name: 'Renamed' }],
      ["a layer's folder", 'saveVaultSettings', lab, { folders: { contents: 'materials' } }],
      ['disconnecting a folder', 'disconnectCloud', lab, mount],
      ["a connected folder's name", 'renameCloud', lab, mount, 'papers'],
      ["a connected folder's access", 'setCloudAccess', lab, mount, 'read-only'],
      ['an unregistered item', 'removeStray', lab, 'contents', 'unregistered'],
      ['a new vault', 'registerVault', plain, 'Plain', null, null],
      ['a vault off the list', 'unregisterVault', other],
    ];
    const before = await vaults();
    const seen = await version();
    // Asked in the turn that starts Git, so it is at work for all of them.
    const staging = call<GitStatus>('gitStageMany', lab, ['AGENTS.md'], true, seen);
    const refused = await refusals(call, cases);
    const status = await staging;
    for (const [at, [says]] of cases.entries())
      assert.match(refused[at], /この SSH ホストで実行中の処理が終わってから/, says);
    assert.equal(status.changes.find((change) => change.path === 'AGENTS.md')?.index, 'A');
    assert.deepEqual(await vaults(), before);
    assert.deepEqual(await readdir(plain), []);
    // Git done, a change is taken.
    await call('save', { ...doc, text: '# Saved\n' });
    assert.equal(await readFile(path.join(base, 'lab', doc.path), 'utf8'), '# Saved\n');
  },
);

test(
  "Git waits for a change to a host's files, and for a connection being set up there",
  posixOnly,
  async (t) => {
    const { base, call, lab, box, mount, doc, version } = await furnished(t);
    const seen = await version();
    const cases: Case[] = [
      ['staging', 'gitStageMany', lab, ['AGENTS.md'], true, seen],
      ['a commit', 'gitCommit', lab, 'Too early', seen],
      ['a pull', 'gitSync', lab, 'pull', seen],
      ['a switch of branch', 'gitSwitchBranch', lab, 'drafts', seen],
      ['a discard', 'gitDiscard', lab, 'Knowledge_Base/b.md', seen],
    ];
    const changes: Case[] = [
      ['a save', 'save', { ...doc, text: '# Saved\n' }],
      ['a deletion in another vault', 'trashEntry', box, 'data.csv'],
      ['a connection', 'setCloudAccess', lab, mount, 'read-only'],
    ];
    for (const [change, method, ...args] of changes) {
      const changing = call(method, ...args);
      const refused = await refusals(call, cases);
      await changing;
      for (const [at, [says]] of cases.entries())
        assert.match(refused[at], /の完了後に.*Git 操作/, `${says} during ${change}`);
    }
    assert.equal(await readFile(path.join(base, 'lab/Knowledge_Base/b.md'), 'utf8'), '# B\n');
    // The changes done, Git goes on, and nothing had been staged.
    const status = await call<GitStatus>(
      'gitStageMany',
      lab,
      ['Knowledge_Base/a.md'],
      true,
      await version(),
    );
    assert.deepEqual(
      status.changes.filter((change) => change.index === 'A').map((change) => change.path),
      ['Knowledge_Base/a.md'],
    );
  },
);

test(
  "a run in a vault on a host holds that vault's connected folders, layer folders, indexes and pulls, and not what only adds or records (protocol fixture)",
  posixOnly,
  async (t) => {
    const { base, host, call, lab, other, mount, version, vaults } = await furnished(t);
    const started = path.join(base, 'started');
    const go = path.join(base, 'go');
    await mkdir(path.join(base, 'more'));
    await call('start', {
      scopeId: lab,
      agent: 'antigravity',
      prompt: `run: touch ${started}; while [ ! -e ${go} ]; do sleep 0.05; done`,
    });
    await until(() => existsSync(started));
    const seen = await version();
    const files = /実行と接続の準備が終わってから/;
    const connected = /実行中のエージェントが使っている接続です/;
    const git = /この vault のエージェント.*の完了後に、ファイルを書き換える Git 操作/;
    const busy = /この SSH ホストで実行中の処理が終わってから/;
    const cases: [refused: RegExp, ...Case][] = [
      [files, "a layer's folder", 'saveVaultSettings', lab, { folders: { contents: 'materials' } }],
      [files, 'the indexes', 'updateIndexes', lab],
      [
        files,
        'a move into another vault',
        'moveToVault',
        lab,
        'Knowledge_Base/b.md',
        other,
        'Knowledge_Base',
      ],
      [connected, 'disconnecting a folder', 'disconnectCloud', lab, mount],
      [connected, "a connected folder's access", 'setCloudAccess', lab, mount, 'read-only'],
      [busy, 'an unregistered item', 'removeStray', lab, 'contents', 'unregistered'],
      [busy, 'the vault off the list', 'unregisterVault', lab],
      [git, 'a pull', 'gitSync', lab, 'pull', seen],
      [git, 'a merge', 'gitSync', lab, 'merge', seen],
      [git, 'a switch of branch', 'gitSwitchBranch', lab, 'drafts', seen],
      [git, 'a discard', 'gitDiscard', lab, 'Knowledge_Base/b.md', seen],
      [git, 'a conflict', 'gitResolve', lab, 'Knowledge_Base/b.md', '# Resolved\n', seen],
      [git, 'a submodule', 'gitSubmoduleInit', lab],
    ];
    const before = await vaults();
    // One after another: a change under way would hold Git by itself.
    for (const [expected, says, method, ...args] of cases)
      await assert.rejects(call(method, ...args), expected, says);
    assert.deepEqual(await vaults(), before);

    // What adds, edits or only records goes on, and so does another vault.
    await call('writeSchemaFile', lab, '.claude/rules/new.md', 'New.\n', null);
    await call('saveVaultSettings', lab, { name: 'Renamed' });
    await call('addLocalFolder', {
      scopeId: lab,
      path: path.join(base, 'more'),
      contentsRoot: 'contents',
      name: 'more',
    });
    await call('gitStageMany', lab, ['AGENTS.md'], true, await version());
    await call('trashEntry', other, 'Knowledge_Base/c.md');
    assert.equal(host.running, true);

    // The run over, what waited is taken.
    await writeFile(go, '');
    await until(() => !host.running);
    await call('disconnectCloud', lab, mount);
    await call('saveVaultSettings', lab, { folders: { contents: 'materials' } });
    assert.ok(existsSync(path.join(base, 'lab/materials/unregistered/old.csv')));
    assert.equal(await readFile(path.join(base, 'far/paper.md'), 'utf8'), '# Paper\n');
  },
);

test(
  "no run starts in a host's vault while Git works there, its files are changed or a connection is set up (protocol fixture)",
  posixOnly,
  async (t) => {
    const { base, host, call, vault, lab, mount } = await furnished(t);
    const { scopeId } = await vault('runs', { 'contents/data.csv': 'a,b\n' });
    const done = path.join(base, 'done');
    const input = { scopeId, agent: 'antigravity', prompt: `run: touch ${done}` };
    const conversationId = await call<string>('createConversation', scopeId, 'antigravity');
    const [item] = await call<{ id: string }[]>('queueAgentMessage', { ...input, conversationId });
    const cases: Case[] = [
      ['a new instruction', 'start', input],
      ['the next one waiting', 'startNextQueued', scopeId, conversationId],
      ['one sent now', 'sendQueuedNow', scopeId, conversationId, item.id],
    ];
    const changes: Case[] = [
      ['Git', 'gitInit', scopeId],
      [
        "a rename of a layer's folder",
        'saveVaultSettings',
        scopeId,
        { folders: { contents: 'm' } },
      ],
      ['a connection', 'setCloudAccess', lab, mount, 'read-only'],
    ];
    for (const [change, method, ...args] of changes) {
      // Asked in the turn that starts the change, so it is under way.
      const changing = call(method, ...args);
      const refused = await refusals(call, cases);
      await changing;
      for (const [at, [says]] of cases.entries())
        assert.match(
          refused[at],
          /この SSH ホストで実行中の処理が終わってから/,
          `${says} during ${change}`,
        );
      assert.equal(host.running, false, change);
    }
    assert.equal(existsSync(done), false);
    // The changes over, what waited is still there and starts.
    const sent = await call<{ runId: string | null }>(
      'sendQueuedNow',
      scopeId,
      conversationId,
      item.id,
    );
    assert.ok(sent.runId);
    await until(() => existsSync(done) && !host.running);
  },
);

test(
  "a submodule's fetch and a lock's removal on a host reach the repository they name, and no other",
  posixOnly,
  async (t) => {
    const { base, call, vault } = await vaultHost(t);
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=Elsewhere', '-c', 'user.email=elsewhere@example.invalid', ...args],
        { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ).trim();
    // GitHub over SSH, stood in for by repositories below `base`.
    await writeFile(
      path.join(base, 'bin', 'ssh'),
      `#!/bin/sh\nfor last; do :; done\ncd '${base}' && exec git shell -c "$last"\n`,
      { mode: 0o700 },
    );
    const seed = path.join(base, 'seed');
    await mkdir(seed);
    git(seed, 'init', '-q', '-b', 'main');
    await writeFile(path.join(seed, 'doc.md'), '# Library\n');
    git(seed, 'add', '.');
    git(seed, 'commit', '-qm', 'Library');
    const commit = git(seed, 'rev-parse', 'HEAD');
    const names = ['one', 'two'];
    // Two vaults that hold the same two submodules, neither fetched yet.
    const vaults: Record<string, string> = {};
    for (const name of ['lab', 'other']) {
      const { scopeId } = await vault(name, {
        'Knowledge_Base/a.md': '# A\n',
        '.gitmodules': names
          .map(
            (sub) =>
              `[submodule "${sub}"]\n\tpath = ${sub}\n\turl = git@github.com:octo/${sub}.git\n`,
          )
          .join(''),
      });
      vaults[name] = scopeId;
      const root = path.join(base, name);
      git(root, 'init', '-q', '-b', 'main');
      git(root, 'add', '.');
      for (const sub of names)
        git(root, 'update-index', '--add', '--cacheinfo', `160000,${commit},${sub}`);
      git(root, 'commit', '-qm', 'Vault');
    }
    for (const sub of names) git(base, 'clone', '-q', '--bare', seed, `octo/${sub}.git`);

    const fetched = () =>
      ['lab/one', 'lab/two', 'other/one', 'other/two'].filter((at) =>
        existsSync(path.join(base, at, 'doc.md')),
      );
    const { submodules } = await call<GitSubmodules>('gitSubmoduleInit', vaults.lab, 'two');
    assert.deepEqual(
      submodules.map((sub) => [sub.path, sub.initialized]),
      [
        ['one', false],
        ['two', true],
      ],
    );
    assert.deepEqual(fetched(), ['lab/two']);
    await call('gitSubmoduleInit', vaults.other);
    assert.deepEqual(fetched(), ['lab/two', 'other/one', 'other/two']);

    const locks = ['lab/.git', 'lab/.git/modules/two', 'other/.git', 'other/.git/modules/two'];
    const long = new Date(Date.now() - 10 * 60_000);
    for (const at of locks) {
      await writeFile(path.join(base, at, 'index.lock'), '');
      await utimes(path.join(base, at, 'index.lock'), long, long);
    }
    const locked = () => locks.filter((at) => existsSync(path.join(base, at, 'index.lock')));
    const left = [...locks];
    for (const [target, at] of [
      [{ scopeId: vaults.lab, repository: 'two' }, 'lab/.git/modules/two'],
      [vaults.lab, 'lab/.git'],
      [vaults.other, 'other/.git'],
    ] as const) {
      const { lock } = await call<GitStatus>('gitStatus', target);
      assert.equal(lock, long.toISOString(), at);
      assert.equal((await call<GitStatus>('gitRemoveLock', target, lock)).lock, undefined, at);
      left.splice(left.indexOf(at), 1);
      assert.deepEqual(locked(), left, at);
    }
  },
);

test(
  "what a host's trash does not take is deleted for good only once the person agrees on their device",
  posixOnly,
  async (t) => {
    const asked: HostQuestion[] = [];
    let answer!: (value: unknown) => void;
    const { base, call, vault } = await vaultHost(t, (question) => {
      asked.push(question);
      return new Promise((resolve) => (answer = resolve));
    });
    // A trash that can hold no record of what it takes, so nothing goes there.
    const trash = path.join(base, 'share', 'Trash');
    await mkdir(trash, { recursive: true });
    await writeFile(path.join(trash, 'info'), '');
    const box = await vault('box', { 'data.csv': 'a,b\n', 'runs/1.csv': 'c\n' }, ['contents']);
    const cases: [says: string, answer: unknown, entry: string, stays: boolean][] = [
      ['no', false, 'data.csv', true],
      // A device that shows no such question answers with nothing.
      ['no answer', undefined, 'data.csv', true],
      ['something else', 'yes', 'data.csv', true],
      ['yes, to a file', true, 'data.csv', false],
      ['no, to a folder', false, 'runs', true],
      ['yes, to a folder', true, 'runs', false],
    ];
    for (const [says, value, entry, stays] of cases) {
      const file = path.join(base, 'box', entry);
      const deleting = call('trashEntry', box.scopeId, entry).then(
        () => 'deleted',
        (error: Error) => error.message,
      );
      await until(() => asked.length);
      const [question] = asked.splice(0);
      assert.equal(question.question, 'confirmPermanentDelete', says);
      const { reason, ...of } = question.params as { reason: string };
      assert.deepEqual(of, { name: entry, directory: entry === 'runs' }, says);
      assert.match(reason, /ENOTDIR/, says);
      // While no device answers, it stays.
      assert.ok(existsSync(file), says);
      answer(value);
      assert.match(await deleting, stays ? /削除しませんでした/ : /^deleted$/, says);
      assert.equal(existsSync(file), stays, says);
    }
  },
);

test(
  'what a vault on a host would run unasked, for its agent or for Git, runs only once the person agrees on their device (protocol fixture)',
  posixOnly,
  async (t) => {
    const asked: HostQuestion[] = [];
    let answer: unknown;
    const { base, host, call, vault } = await vaultHost(t, async (question) => {
      // Of web pages nobody is asked: the device answers by itself.
      if (question.question === 'webPages') return undefined;
      asked.push(question);
      return answer;
    });
    const { scopeId } = await vault('lab', { 'notes/a.md': '# A\n' });
    const root = path.join(base, 'lab');
    await call('gitInit', scopeId);
    const hooks = path.join(root, '.agents', 'hooks.json');
    await mkdir(path.dirname(hooks), { recursive: true });
    const cases: [says: string, answer: unknown, runs: boolean][] = [
      ['no', false, false],
      // A device that shows no such question answers with nothing.
      ['no answer', undefined, false],
      ['something else', 'yes', false],
      ['yes', true, true],
    ];
    for (const [says, value, runs] of cases) {
      answer = value;
      // Another configuration each time, so it is asked about each time.
      await writeFile(hooks, JSON.stringify({ hooks: {}, says }));
      const made = path.join(base, says);
      const prompt = `run: touch '${made}'`;
      await call('start', { scopeId, agent: 'antigravity', prompt }).catch(() => {});
      await until(() => !host.running);
      assert.equal(existsSync(made), runs, says);
      const [config, ...more] = asked.splice(0);
      assert.equal(config.question, 'approveConfig', says);
      assert.deepEqual(
        (config.params as { files: string[] }[]).map(({ files }) => files),
        [[hooks]],
        says,
      );
      assert.deepEqual(more, [], says);

      await writeFile(path.join(root, '.git', 'hooks', 'pre-commit'), `#!/bin/sh\n# ${says}\n`);
      const { available, detail } = await call<GitStatus>('gitStatus', scopeId);
      assert.equal(available, runs, says);
      if (!runs) assert.match(detail ?? '', /許可されていないため、Git を実行しませんでした/, says);
      assert.deepEqual(
        asked.splice(0),
        [
          {
            question: 'approveGitConfig',
            params: { folder: path.join(root, '.git'), found: ['hooks/pre-commit'] },
          },
        ],
        says,
      );
    }
  },
);

test(
  "a finished hand-off's report is kept on its host for a day from the end of its run, and no longer (protocol fixture)",
  posixOnly,
  async (t) => {
    // The clock of what waits for hours: `pass` moves it, and everything shorter runs as ever.
    const hour = 60 * 60_000;
    let now = 0;
    const waits = new Set<{ at: number; due(): void }>();
    const real = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', ((due: () => void, ms?: number, ...rest: unknown[]) => {
      const timer = real(due, ms, ...rest);
      if ((ms ?? 0) < hour) return timer;
      clearTimeout(timer);
      waits.add({ at: now + ms!, due });
      return timer;
    }) as typeof setTimeout);
    const pass = (ms: number) => {
      now += ms;
      for (const wait of waits)
        if (wait.at <= now) {
          waits.delete(wait);
          wait.due();
        }
    };

    const { base, host, call, vault } = await vaultHost(t);
    const { scopeId } = await vault('lab', { 'notes/a.md': '# A\n' });
    const go = path.join(base, 'go');
    const { runId } = await call<{ runId: string }>('handOff', {
      scopeId,
      agent: 'antigravity',
      access: 'full-access',
      task: `run: until [ -f '${go}' ]; do sleep 0.05; done; echo the-report`,
    });
    const state = () => call<{ state: string; report?: string }>('handOffState', runId);
    // A run may take longer than a report is kept.
    pass(30 * hour);
    assert.equal((await state()).state, 'running');
    await writeFile(go, '');
    await until(async () => (await state()).state === 'done');
    pass(24 * hour - 1);
    assert.match((await state()).report ?? '', /the-report/);
    assert.equal(host.waiting, true);
    pass(1);
    assert.equal((await state()).state, 'unknown');
    assert.equal(host.waiting, false);
  },
);
