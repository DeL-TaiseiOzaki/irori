import './fixtures/own-git-config';
import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { EnvironmentService, type EnvironmentHost } from '../src/host/environment';
import { RoutineService, type RoutineHost } from '../src/host/routines';
import { YourAiService } from '../src/host/you';
import { openKeys } from '../src/host/environment-keys';
import { reversibleStorage, SecretStore } from '../src/host/keystore';
import { GitService } from '../src/git/service';
import { GitHubCli } from '../src/git/github';
import { GitProcess } from '../src/git/process';
import { setLanguage } from '../src/domain/i18n';
import { droppedBySave, type EnvironmentState } from '../src/domain/environment';
import type { DeviceSettings } from '../src/domain/types';
import { fakeGh, git, remote } from './fixtures/github';
import { hostArguments } from '../src/domain/host-requests';
import { iroriAgentSkills, yourAiStarter } from '../prompts';

// Messages are matched in English.
setLanguage('en');

type GitHub = EnvironmentHost['github'];

/**
 * The account `octo`, answered in this process as the program is by fixtures/github.ts: its
 * settings repository is a map of files, and a write must name the sha of the file it
 * replaces. Starting a program for every call made each test here seconds long: the first
 * saves through it, and the last two read and write a file with it.
 */
function octo() {
  const files = new Map<string, string>();
  const repository: { private?: boolean } = {};
  const sha = (text: string) => createHash('sha1').update(text).digest('hex');
  const github: GitHub = {
    login: async () => 'octo',
    protocol: async () => 'https',
    repository: async (name) => {
      assert.equal(name, 'octo/irori-settings');
      return repository.private === undefined ? undefined : { private: repository.private };
    },
    createPrivate: async () => {
      assert.equal(repository.private, undefined, 'the repository is made once');
      repository.private = true;
    },
    readFile: async (_repository, file) => {
      const text = files.get(file);
      return text === undefined ? undefined : { sha: sha(text), text };
    },
    writeFile: async (_repository, file, text, _message, replaces) => {
      const now = files.get(file);
      if (now !== undefined && sha(now) !== replaces) throw Error('Another device saved first.');
      files.set(file, text);
    },
  };
  const stored = (file = 'environment.json') => JSON.parse(files.get(file) ?? 'null');
  return { github, repository, files, stored };
}

const kbScope = {
  schemaVersion: 1,
  scopeId: '0f7d5a3c-2b1e-4c9a-8d6f-1a2b3c4d5e6f',
  name: 'Research',
  category: 'personal',
  contents: ['contents'],
};
// The repositories on GitHub, which every test only clones: made once, reached by their
// GitHub addresses through the Git configuration of this file.
let github: { base: string; kb: string; you: string };
before(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori environment remotes '));
  const kb = await remote(base, 'kb', {
    '.irori/scope.json': JSON.stringify(kbScope, null, 2) + '\n',
    '.gitignore': '/contents/\n',
    'knowledge/note.md': '# Note\n',
  });
  const you = await remote(base, 'you', { 'AGENTS.md': '# irori agent\n' });
  process.env.GIT_CONFIG_GLOBAL = path.join(base, 'gitconfig');
  // Git reads `\` in its configuration as an escape, and takes `/` on every system.
  const slashed = (p: string) => p.replaceAll('\\', '/');
  // irori looks into a repository without any GIT_ variable, so Git then reads the home
  // folder's configuration: held up on a network share, the look runs out of its eight
  // seconds and the repository counts as none.
  process.env.HOME = base;
  await writeFile(
    process.env.GIT_CONFIG_GLOBAL,
    `[user]\n\tname = Git fixture\n\temail = fixture@example.invalid\n[commit]\n\tgpgsign = false\n` +
      `[url "${slashed(kb.bare)}"]\n\tinsteadOf = ${kb.url}\n` +
      `[url "${slashed(you.bare)}"]\n\tinsteadOf = ${you.url}\n`,
  );
  github = { base, kb: kb.url, you: you.url };
});
after(() => rm(github.base, { recursive: true, force: true }));

/** One device: its own data folder, services and parent for clones. */
async function device(base: string, name: string, github: GitHub) {
  const dir = path.join(base, name);
  const files = new FileService(path.join(dir, 'data'));
  await files.init();
  const workspaces = new WorkspaceService(files);
  const settings = new SettingsService(files.dataDir);
  const service = new GitService(
    files,
    () => true,
    undefined,
    new GitProcess('git', async () => undefined),
    new GitHubCli(async () => undefined),
  );
  const agentRoot = path.join(dir, 'irori', 'you');
  // A store that protects nothing stands in for the OS key, as in the UI smokes.
  const secrets = new SecretStore(path.join(dir, 'data', 'secrets.json'), reversibleStorage);
  const environment = new EnvironmentService({
    secrets,
    files,
    workspaces,
    github,
    git: service,
    settings,
    agentRoot: async () => agentRoot,
    register: (root, label, category) => files.register(root, label, category),
    defaultParent: async () => path.join(dir, 'irori'),
    appVersion: '0.0.0-test',
    now: () => new Date('2026-10-06T00:00:00.000Z'),
  });
  return { dir, files, workspaces, settings, service, environment, agentRoot, secrets };
}

/** Two devices of the account, which `reach` answers for when given instead of `octo`. */
async function fixture(t: TestContext, reach?: (base: string) => Promise<GitHub>) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori environment 日本語 '));
  t.after(() => rm(base, { recursive: true, force: true }));
  await writeFile(path.join(base, 'elsewhere'), 'not the agent’s\n');
  const account = octo();
  const github = (await reach?.(base)) ?? account.github;
  const added = async (name: string) => {
    const value = await device(base, name, github);
    t.after(() => value.service.close());
    return value;
  };
  return { base, account, device: added, a: await added('a'), b: await added('b') };
}

/** Device A's irori agent folder, a clone of its repository. */
const agentA = (f: Awaited<ReturnType<typeof fixture>>) =>
  git(f.a.dir, 'clone', '--quiet', github.you, f.a.agentRoot);

/** Settings that say how one device starts programs and looks: they never leave it. */
const ownSettings = (scopeId: string): Partial<DeviceSettings> => ({
  layouts: { device: 'only' },
  terminalShell: '/opt/only-here/shell',
  automaticUpdateChecks: false,
  agentAccess: 'full-access',
  vaultModels: { [`${scopeId}:codex`]: { fixed: { model: 'only-here-model' } } },
});

/** Device A: a GitHub vault, a plain folder, a workspace and group, a dark theme, an agent repository. */
async function deviceA(f: Awaited<ReturnType<typeof fixture>>) {
  const checkout = path.join(f.a.dir, 'irori', 'kb');
  await mkdir(path.dirname(checkout), { recursive: true });
  git(f.a.dir, 'clone', '--quiet', github.kb, checkout);
  const research = await f.a.files.register(checkout, 'ignored', 'personal');
  const plainRoot = path.join(f.a.dir, 'Local notes');
  await mkdir(plainRoot, { recursive: true });
  const plain = await f.a.files.register(plainRoot, 'Local notes', 'personal');
  const lab = await f.a.workspaces.save('Lab', [research.scopeId, plain.scopeId]);
  await f.a.workspaces.saveGroups(lab.id, [
    {
      id: '6c1f0a52-8d3b-4e7a-9f21-0b5c4d3e2a19',
      name: 'Both',
      scopeIds: [research.scopeId, plain.scopeId],
      open: true,
    },
  ]);
  await f.a.settings.save({
    theme: 'dark',
    language: 'en',
    ...ownSettings(research.scopeId),
    windowItems: { branch: true },
    hiddenFiles: false,
  });
  agentA(f);
  return { research, plain, lab };
}

test('a device saves its GitHub vaults, workspaces and preferences to a private repository', async (t) => {
  let gh!: Awaited<ReturnType<typeof fakeGh>>;
  const f = await fixture(t, async (base) => {
    gh = await fakeGh(base);
    return new GitHubCli(async () => gh.gh);
  });
  const { research, plain, lab } = await deviceA(f);
  assert.equal(research.scopeId, kbScope.scopeId);

  const before = await f.a.environment.state();
  assert.equal(before.account, 'octo');
  assert.equal(before.saved, undefined);
  assert.deepEqual(before.local, {
    vaults: 1,
    left: ['Local notes'],
    agent: 'octo/you',
    routines: 0,
    routinesLeft: [],
    agentFiles: 1,
    agentFilesLeft: [],
    secrets: [],
    secretsAvailable: true,
  });
  // Looking creates nothing on the account.
  assert.ok(!(await gh.calls()).some((call) => call.includes('POST')));

  const after = await f.a.environment.save();
  assert.equal(
    await readFile(path.join(gh.github, 'octo', 'irori-settings', '.private'), 'utf8'),
    'true',
  );
  const saved = JSON.parse(await gh.stored());
  assert.deepEqual(saved.vaults, [
    { scopeId: research.scopeId, name: 'Research', repository: 'octo/kb' },
  ]);
  // The plain folder cannot be restored elsewhere, so it leaves the workspace and its group.
  assert.deepEqual(saved.workspaces, [
    {
      id: lab.id,
      name: 'Lab',
      scopeIds: [research.scopeId],
      groups: [
        {
          id: '6c1f0a52-8d3b-4e7a-9f21-0b5c4d3e2a19',
          name: 'Both',
          scopeIds: [research.scopeId],
          open: true,
        },
      ],
    },
  ]);
  assert.ok(!JSON.stringify(saved).includes(plain.scopeId));
  assert.equal(saved.preferences.theme, 'dark');
  // What the person put on the window follows them (ADR 059).
  assert.deepEqual(saved.preferences.windowItems, { branch: true });
  assert.equal(saved.preferences.hiddenFiles, false);
  assert.equal(saved.preferences.language, 'en');
  for (const own of Object.keys(ownSettings(research.scopeId)))
    assert.equal(own in saved.preferences, false, own);
  assert.doesNotMatch(JSON.stringify(saved), /only-here/);
  assert.deepEqual(saved.agent, { repository: 'octo/you' });
  // No folder of this device goes to GitHub.
  assert.ok(!JSON.stringify(saved).includes(f.base));
  assert.equal(after.saved?.savedAt, '2026-10-06T00:00:00.000Z');
  assert.deepEqual(
    after.saved?.vaults.map((item) => item.here),
    [true],
  );
  assert.deepEqual(after.saved?.workspaces, ['Lab']);
  // With no routine in the irori agent's folder, no routines file is made.
  await assert.rejects(gh.stored('routines.json'));

  // A save writes the environment and the irori agent's files, and makes the repository once.
  const calls = await gh.calls();
  const puts = calls.filter((call) => call.includes('PUT'));
  assert.equal(puts.filter((call) => call.includes('environment.json')).length, 1);
  assert.equal(puts.filter((call) => call.includes('irori-agent.json')).length, 1);
  assert.equal(puts.length, 2);
  assert.equal(calls.filter((call) => call.includes('POST')).length, 1);
});

test('another device restores the vaults, workspaces, preferences and irori agent', async (t) => {
  const f = await fixture(t);
  // Device B's own shell and access are not A's to change.
  const kept: Partial<DeviceSettings> = { terminalShell: '/bin/b-shell', agentAccess: 'default' };
  await f.b.settings.save({
    windowItems: { version: true },
    propertiesFolded: true,
    ...kept,
  });
  const { research, lab } = await deviceA(f);
  await f.a.environment.save();

  // Device B already has a workspace named Lab of its own.
  const ownRoot = path.join(f.b.dir, 'Own');
  await mkdir(ownRoot, { recursive: true });
  const own = await f.b.files.register(ownRoot, 'Own', 'personal');
  const ownLab = await f.b.workspaces.save('Lab', [own.scopeId]);

  const state = await f.b.environment.state();
  assert.deepEqual(state.saved?.vaults, [
    { scopeId: research.scopeId, name: 'Research', repository: 'octo/kb', here: false },
  ]);
  assert.deepEqual(state.saved?.agent, { repository: 'octo/you', here: false });
  assert.equal(state.parent, path.join(f.b.dir, 'irori'));

  const result = await f.b.environment.restore({ scopeIds: [research.scopeId], agent: true });
  assert.deepEqual(result, {
    restored: ['Research'],
    failed: [],
    workspaces: 1,
    routines: [],
    agentFiles: [],
    agentFilesKept: [],
    secrets: [],
    agent: 'restored',
  });
  const restored = f.b.files.list().find((space) => space.scopeId === research.scopeId);
  assert.equal(restored?.root, path.join(f.b.dir, 'irori', 'kb'));
  assert.equal(await readFile(path.join(f.b.agentRoot, 'AGENTS.md'), 'utf8'), '# irori agent\n');
  const profiles = await f.b.workspaces.list();
  assert.deepEqual(
    profiles.map((item) => [item.id, item.name, item.scopeIds]),
    [
      [ownLab.id, 'Lab', [own.scopeId]],
      [lab.id, 'Lab (2)', [research.scopeId]],
    ],
  );
  const settings = await f.b.settings.read();
  assert.equal(settings.theme, 'dark');
  assert.deepEqual(settings.windowItems, { branch: true });
  assert.equal(settings.propertiesFolded, false);
  assert.equal(settings.language, 'en');
  assert.deepEqual(settings.layouts, {});
  assert.deepEqual(settings.vaultModels, {});
  assert.equal(settings.automaticUpdateChecks, true);
  assert.equal(settings.terminalShell, kept.terminalShell);
  assert.equal(settings.agentAccess, kept.agentAccess);

  // Everything is here now: a second restore changes nothing.
  const again = await f.b.environment.restore({ scopeIds: [research.scopeId], agent: true });
  assert.deepEqual(again, {
    restored: [],
    failed: [],
    workspaces: 0,
    routines: [],
    agentFiles: [],
    agentFilesKept: [],
    secrets: [],
    agent: 'unchanged',
  });
  assert.deepEqual(
    (await f.b.environment.state()).saved?.vaults.map((item) => item.here),
    [true],
  );
});

test('restoring keeps what is in the way and reports it', async (t) => {
  const f = await fixture(t);
  const { research } = await deviceA(f);
  await f.a.environment.save();
  // A different folder where the clone would go, and an irori agent folder with other files.
  await mkdir(path.join(f.b.dir, 'irori', 'kb'), { recursive: true });
  await writeFile(path.join(f.b.dir, 'irori', 'kb', 'mine.md'), 'mine\n');
  await mkdir(f.b.agentRoot, { recursive: true });
  await writeFile(path.join(f.b.agentRoot, 'notes.md'), 'mine\n');

  const result = await f.b.environment.restore({ scopeIds: [research.scopeId], agent: true });
  assert.deepEqual(result.restored, []);
  assert.deepEqual(
    result.failed.map((item) => item.name),
    ['Research', 'irori agent'],
  );
  assert.equal(result.agent, 'failed');
  assert.equal(await readFile(path.join(f.b.dir, 'irori', 'kb', 'mine.md'), 'utf8'), 'mine\n');
  assert.equal(await readFile(path.join(f.b.agentRoot, 'notes.md'), 'utf8'), 'mine\n');

  // An unselected vault is not cloned; the workspace still comes, its vault unavailable.
  const other = await f.device('c');
  const skipped = await other.environment.restore({ scopeIds: [], agent: false });
  assert.deepEqual(skipped, {
    restored: [],
    failed: [],
    workspaces: 1,
    routines: [],
    agentFiles: [],
    agentFilesKept: [],
    secrets: [],
    agent: 'unchanged',
  });
  assert.equal(other.files.list().length, 0);
  assert.deepEqual((await other.workspaces.list())[0].scopeIds, [research.scopeId]);
});

test('a checkout of the saved repository already in the folder is registered as it is, with its uncommitted work', async (t) => {
  const f = await fixture(t);
  const { research } = await deviceA(f);
  await f.a.environment.save();
  // Device B cloned the repository without irori, and wrote in it since.
  const parent = path.join(f.b.dir, 'irori');
  const checkout = path.join(parent, 'kb');
  await mkdir(parent, { recursive: true });
  git(parent, 'clone', '--quiet', github.kb, checkout);
  await writeFile(path.join(checkout, 'knowledge', 'note.md'), '# Note\n\nNot committed\n');
  await writeFile(path.join(checkout, 'knowledge', 'new.md'), '# Not added\n');
  const before = git(checkout, 'status', '--porcelain');
  const clone = t.mock.method(f.b.service, 'clone');

  const result = await f.b.environment.restore({ scopeIds: [research.scopeId], agent: false });
  assert.deepEqual([result.restored, result.failed], [['Research'], []]);
  assert.equal(clone.mock.callCount(), 0);
  assert.equal(f.b.files.get(research.scopeId).root, await realpath(checkout));
  assert.equal(git(checkout, 'status', '--porcelain'), before);
  assert.equal(
    await readFile(path.join(checkout, 'knowledge', 'note.md'), 'utf8'),
    '# Note\n\nNot committed\n',
  );
  assert.equal(await readFile(path.join(checkout, 'knowledge', 'new.md'), 'utf8'), '# Not added\n');
});

test('a restored workspace and its groups name a vault here by its own id, when its repository is here under another', async (t) => {
  const f = await fixture(t);
  const { research, lab } = await deviceA(f);
  await f.a.environment.save();
  // Device B has the same repository, declared as another vault.
  const checkout = path.join(f.b.dir, 'Checkout');
  git(f.b.dir, 'clone', '--quiet', github.kb, checkout);
  const mine = '3b9d6f0e-5a41-4c7d-9e2b-8f1a0c6d7e55';
  await writeFile(
    path.join(checkout, '.irori', 'scope.json'),
    JSON.stringify({ ...kbScope, scopeId: mine }),
  );
  const own = await f.b.files.register(checkout, 'ignored');
  assert.equal(own.scopeId, mine);

  const result = await f.b.environment.restore({ scopeIds: [research.scopeId], agent: false });
  assert.deepEqual([result.restored, result.failed, result.workspaces], [[], [], 1]);
  assert.deepEqual(
    f.b.files.list().map((space) => space.scopeId),
    [mine],
  );
  const [profile] = await f.b.workspaces.list();
  assert.deepEqual([profile.id, profile.scopeIds], [lab.id, [mine]]);
  assert.deepEqual(
    profile.groups?.map((group) => [group.name, group.scopeIds]),
    [['Both', [mine]]],
  );
});

/** Routines in device A's irori agent folder: a script, a binary file, and one holding a link. */
async function routinesA(f: Awaited<ReturnType<typeof fixture>>) {
  const dir = path.join(f.a.agentRoot, 'routines');
  await mkdir(path.join(dir, 'Inbox', 'lib'), { recursive: true });
  await writeFile(
    path.join(dir, 'Inbox', 'routine.yaml'),
    'name: 受信箱\nsteps:\n  - run: fetch.sh\n',
  );
  await writeFile(path.join(dir, 'Inbox', 'fetch.sh'), '#!/bin/sh\necho ok\n');
  await chmod(path.join(dir, 'Inbox', 'fetch.sh'), 0o755);
  await writeFile(path.join(dir, 'Inbox', 'lib', 'icon.bin'), Buffer.from([0, 255, 1, 2]));
  await mkdir(path.join(dir, 'Linked'), { recursive: true });
  await writeFile(path.join(dir, 'Linked', 'routine.yaml'), 'name: Linked\nsteps: []\n');
  await symlink(path.join(f.base, 'elsewhere'), path.join(dir, 'Linked', 'config'));
  // A folder without routine.yaml is not a routine.
  await mkdir(path.join(dir, 'drafts'), { recursive: true });
  await writeFile(path.join(dir, 'drafts', 'note.md'), 'draft\n');
}

test("the irori agent's routines and runtimes travel, one already here stays, and saving with none left empties the list", async (t) => {
  const f = await fixture(t);
  agentA(f);
  await routinesA(f);
  await f.a.settings.save({ routineRuntimes: ['javascript'] });

  const before = await f.a.environment.state();
  assert.equal(before.local.routines, 1);
  // A routine holding a link is left out, as a run would refuse it.
  assert.deepEqual(before.local.routinesLeft, ['Linked']);
  await f.a.environment.save();
  const saved = f.account.stored('routines.json');
  assert.deepEqual(saved.routines, [
    {
      folder: 'Inbox',
      name: '受信箱',
      files: [
        { path: 'fetch.sh', text: '#!/bin/sh\necho ok\n', executable: true },
        { path: 'lib/icon.bin', base64: Buffer.from([0, 255, 1, 2]).toString('base64') },
        { path: 'routine.yaml', text: 'name: 受信箱\nsteps:\n  - run: fetch.sh\n' },
      ],
    },
  ]);
  assert.ok(!JSON.stringify(saved).includes(f.base));
  assert.deepEqual(f.account.stored().preferences.routineRuntimes, ['javascript']);

  // Device B restores the irori agent's folder by cloning it, then adds the routine to it.
  const state = await f.b.environment.state();
  assert.deepEqual(state.saved?.routines, [{ folder: 'Inbox', name: '受信箱', here: false }]);
  const result = await f.b.environment.restore({ scopeIds: [], agent: true, routines: ['Inbox'] });
  assert.deepEqual(result.routines, ['受信箱']);
  assert.deepEqual(result.failed, []);
  const added = path.join(f.b.agentRoot, 'routines', 'Inbox');
  assert.equal(await readFile(path.join(added, 'fetch.sh'), 'utf8'), '#!/bin/sh\necho ok\n');
  assert.deepEqual([...(await readFile(path.join(added, 'lib', 'icon.bin')))], [0, 255, 1, 2]);
  if (process.platform !== 'win32')
    assert.ok((await stat(path.join(added, 'fetch.sh'))).mode & 0o100);
  assert.deepEqual((await f.b.settings.read()).routineRuntimes, ['javascript']);
  assert.deepEqual(
    (await f.b.environment.state()).saved?.routines.map((item) => item.here),
    [true],
  );

  // A routine folder already here is left as it is.
  await writeFile(path.join(added, 'routine.yaml'), 'name: Mine\nsteps: []\n');
  const again = await f.b.environment.restore({ scopeIds: [], agent: true, routines: ['Inbox'] });
  assert.deepEqual(again.routines, []);
  assert.deepEqual(again.failed, []);
  assert.equal(await readFile(path.join(added, 'routine.yaml'), 'utf8'), 'name: Mine\nsteps: []\n');

  // Saving with no routines left empties the saved list instead of keeping the old one.
  await rm(path.join(f.a.agentRoot, 'routines'), { recursive: true });
  await f.a.environment.save();
  assert.deepEqual(f.account.stored('routines.json').routines, []);
});

test('a restored routine is unreviewed, and runs only once it was looked at on this device, though it was where it came from', async (t) => {
  const f = await fixture(t);
  agentA(f);
  const routines = async (on: Awaited<ReturnType<typeof device>>) => {
    const you = new YourAiService(on.files.dataDir, on.dir);
    const { id, root } = await you.load();
    assert.equal(root, on.agentRoot);
    const workspace = await on.workspaces.save(`Runs on ${path.basename(on.dir)}`, []);
    const service = new RoutineService({
      dataDir: on.files.dataDir,
      files: on.files,
      you,
      workspaces: () => on.workspaces.list(),
      settings: () => on.settings.read(),
      secrets: on.secrets,
      canStart: () => {},
      emit: () => {},
    } as unknown as RoutineHost);
    t.after(() => service.stopAll());
    return {
      service,
      id,
      review: async () => (await service.list(workspace.id)).map((routine) => routine.review),
      run: async (digest?: string) => {
        const ref = { owner: id, folder: 'Tidy' };
        await service.run(ref, { workspaceId: workspace.id, agents: {}, digest });
        for (const end = Date.now() + 20_000; service.busy;) {
          assert.ok(Date.now() < end, 'the routine to end');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return (await service.runs(ref)).map((run) => run.state);
      },
    };
  };
  const a = await routines(f.a);
  // What the person wrote in irori's form is reviewed, and runs without a question.
  await a.service.create(a.id, 'Tidy', 'name: Tidy\nsteps:\n  - run: [git, --version]\n');
  assert.deepEqual(await a.review(), ['reviewed']);
  assert.deepEqual(await a.run(), ['succeeded']);
  await f.a.environment.save();

  const result = await f.b.environment.restore({ scopeIds: [], agent: true, routines: ['Tidy'] });
  assert.deepEqual([result.routines, result.failed], [['Tidy'], []]);
  const b = await routines(f.b);
  assert.deepEqual(await b.review(), ['unreviewed']);
  await assert.rejects(b.run(), /Review the routine before running it\./);
  const { digest, files } = await b.service.review({ owner: b.id, folder: 'Tidy' });
  assert.deepEqual(
    files.map((file) => file.status),
    ['added'],
  );
  assert.deepEqual(await b.run(digest), ['succeeded']);
});

test('routines are not added where the irori agent is not set up', async (t) => {
  const f = await fixture(t);
  await put(f.a.agentRoot, { 'AGENTS.md': '# irori agent\n' });
  await routinesA(f);
  await f.a.environment.save();

  const result = await f.b.environment.restore({ scopeIds: [], agent: false, routines: ['Inbox'] });
  assert.deepEqual(result.routines, []);
  assert.deepEqual(
    result.failed.map((item) => item.name),
    ['受信箱'],
  );
  // The folder stays absent, so the irori agent can still be set up there.
  await assert.rejects(stat(f.b.agentRoot));
});

/** Writes files into a folder, making the folders on the way. */
async function put(root: string, files: Record<string, string | Buffer>) {
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), content);
  }
}

test("the irori agent's files and the shared Schema travel without a repository", async (t) => {
  const f = await fixture(t);
  // Device A's irori agent folder is not a repository.
  await put(f.a.agentRoot, {
    'AGENTS.md': '# My irori agent\n',
    '.agents/skills/irori-setup/SKILL.md':
      '---\nname: irori-setup\ndescription: Mine.\n---\n\nMine.\n',
    '.claude/rules/dates.md': 'Use YYYY-MM-DD.\n',
    '.irori/shared/AGENTS.md': '# Shared\n',
    '.irori/shared/.claude/rules/tone.md': 'Be brief.\n',
    '.irori/shared/.claude/settings.json': '{"hooks":{}}\n',
    'notes/plan.md': '# Plan\n',
    'bin/run.sh': '#!/bin/sh\necho ok\n',
    'assets/icon.bin': Buffer.from([0, 255, 1, 2]),
    // Past GitHub's limit for one file of the settings repository.
    'notes/big.txt': 'z'.repeat(950 * 1024),
    // Written for this device alone, or kept apart: these do not travel.
    '.claude/agents/vault-research.md': `---\nname: vault-research\n---\n\n${f.base}\n`,
    '.claude/settings.local.json': '{}\n',
    'node_modules/x/index.js': '',
    'routines/Inbox/routine.yaml': 'name: Inbox\nsteps: []\n',
  });
  await chmod(path.join(f.a.agentRoot, 'bin', 'run.sh'), 0o755);
  await symlink(path.join(f.base, 'elsewhere'), path.join(f.a.agentRoot, 'link.md'));

  const before = await f.a.environment.state();
  assert.equal(before.local.agent, undefined);
  assert.equal(before.local.agentFiles, 9);
  assert.deepEqual(before.local.agentFilesLeft, ['link.md', 'notes/big.txt']);
  await f.a.environment.save();
  const stored = f.account.stored('irori-agent.json');
  assert.deepEqual(
    stored.files.map((file: { path: string }) => file.path),
    [
      '.agents/skills/irori-setup/SKILL.md',
      '.claude/rules/dates.md',
      '.irori/shared/.claude/rules/tone.md',
      '.irori/shared/.claude/settings.json',
      '.irori/shared/AGENTS.md',
      'AGENTS.md',
      'assets/icon.bin',
      'bin/run.sh',
      'notes/plan.md',
    ],
  );
  assert.ok(!JSON.stringify(stored).includes(f.base));

  // Device B set its irori agent up with the starter, and wrote a plan of its own.
  for (const [rel, text] of Object.entries(yourAiStarter))
    await put(f.b.agentRoot, { [rel]: text });
  for (const [name, text] of Object.entries(iroriAgentSkills))
    await put(f.b.agentRoot, { [`.agents/skills/${name}/SKILL.md`]: text });
  await put(f.b.agentRoot, { 'notes/plan.md': '# Their plan\n' });
  const state = await f.b.environment.state();
  assert.deepEqual(state.saved?.agentFiles, { files: 9, missing: 6 });

  const result = await f.b.environment.restore({ scopeIds: [], agent: false, agentFiles: true });
  assert.deepEqual(result.failed, []);
  // What irori set up and nobody changed gives way; the person's own file stays.
  assert.deepEqual(result.agentFiles.sort(), [
    '.agents/skills/irori-setup/SKILL.md',
    '.claude/rules/dates.md',
    '.irori/shared/.claude/rules/tone.md',
    '.irori/shared/.claude/settings.json',
    '.irori/shared/AGENTS.md',
    'AGENTS.md',
    'assets/icon.bin',
    'bin/run.sh',
  ]);
  assert.deepEqual(result.agentFilesKept, ['notes/plan.md']);
  assert.equal(await readFile(path.join(f.b.agentRoot, 'AGENTS.md'), 'utf8'), '# My irori agent\n');
  assert.equal(
    await readFile(
      path.join(f.b.agentRoot, '.irori', 'shared', '.claude', 'rules', 'tone.md'),
      'utf8',
    ),
    'Be brief.\n',
  );
  assert.equal(
    await readFile(path.join(f.b.agentRoot, 'notes', 'plan.md'), 'utf8'),
    '# Their plan\n',
  );
  assert.deepEqual(
    [...(await readFile(path.join(f.b.agentRoot, 'assets', 'icon.bin')))],
    [0, 255, 1, 2],
  );
  if (process.platform !== 'win32')
    assert.ok((await stat(path.join(f.b.agentRoot, 'bin', 'run.sh'))).mode & 0o100);
  assert.deepEqual((await f.b.environment.state()).saved?.agentFiles, { files: 9, missing: 0 });

  // A device without the irori agent gets the whole folder, AGENTS.md included.
  const c = await f.device('c');
  const fresh = await c.environment.restore({ scopeIds: [], agent: false, agentFiles: true });
  assert.equal(fresh.agentFiles.length, 9);
  assert.equal(await readFile(path.join(c.agentRoot, 'AGENTS.md'), 'utf8'), '# My irori agent\n');

  // So does one that holds only routines, made where a workspace chose another folder.
  const e = await f.device('e');
  await put(e.agentRoot, { 'routines/Mail/routine.yaml': 'name: Mail\nsteps: []\n' });
  const beside = await e.environment.restore({ scopeIds: [], agent: false, agentFiles: true });
  assert.deepEqual([beside.failed, beside.agentFiles.length], [[], 9]);

  // A folder holding other files but no irori agent is not written into.
  const d = await f.device('d');
  await put(d.agentRoot, { 'mine.md': 'mine\n' });
  const blocked = await d.environment.restore({ scopeIds: [], agent: false, agentFiles: true });
  assert.deepEqual(
    blocked.failed.map((item) => item.name),
    ['irori agent'],
  );
  await assert.rejects(stat(path.join(d.agentRoot, 'AGENTS.md')));

  // Saving from a device without the irori agent keeps the saved files.
  await d.environment.save();
  assert.equal(f.account.stored('irori-agent.json').files.length, 9);
});

test('routine secrets travel sealed with a passphrase, never as their values', async (t) => {
  const f = await fixture(t);
  await deviceA(f);
  const token = 'xoxb-1111-2222-abcdefghijkl';
  await f.a.secrets.update({ SLACK_TOKEN: token, GMAIL_TOKEN: 'gmail-refresh-0123456789' });
  const passphrase = 'correct horse battery';

  // Without a passphrase the secrets stay on the device.
  await f.a.environment.save();
  assert.equal(f.account.files.has('routine-keys.json'), false);
  assert.deepEqual((await f.a.environment.state()).local.secrets, ['GMAIL_TOKEN', 'SLACK_TOKEN']);

  await f.a.environment.save(passphrase);
  const text = f.account.files.get('routine-keys.json')!;
  const sealed = JSON.parse(text);
  assert.deepEqual(sealed.names, ['GMAIL_TOKEN', 'SLACK_TOKEN']);
  assert.equal(sealed.cipher, 'aes-256-gcm');
  // Neither the values, the device's own sealing nor the passphrase reach GitHub.
  const device = JSON.parse(await readFile(path.join(f.a.dir, 'data', 'secrets.json'), 'utf8'));
  for (const hidden of [token, 'gmail-refresh', passphrase, device.values.SLACK_TOKEN])
    assert.ok(!text.includes(hidden));
  for (const encoding of ['base64', 'hex'] as const)
    assert.ok(!text.includes(Buffer.from(token).toString(encoding)));

  // Device B already keeps a GMAIL_TOKEN of its own.
  await f.b.secrets.update({ GMAIL_TOKEN: 'device-b-own-value' });
  const state = await f.b.environment.state();
  assert.deepEqual(state.saved?.secrets, [
    { name: 'GMAIL_TOKEN', here: true },
    { name: 'SLACK_TOKEN', here: false },
  ]);
  // A wrong passphrase stops the restore before anything is cloned.
  const wrong = f.b.environment.restore({
    scopeIds: [kbScope.scopeId],
    agent: false,
    secrets: ['SLACK_TOKEN'],
    passphrase: 'wrong horse battery',
  });
  // The names are sealed with the values: another list no longer opens. Each opening derives
  // a key for a good part of a second, so the two go side by side.
  const renamed = openKeys({ ...sealed, names: ['GMAIL_TOKEN', 'OTHER_TOKEN'] }, passphrase);
  await Promise.all([
    assert.rejects(wrong, /passphrase does not open/),
    assert.rejects(renamed, /passphrase does not open/),
  ]);
  assert.deepEqual(f.b.files.list(), []);
  await assert.rejects(
    f.b.environment.restore({ scopeIds: [], agent: false, secrets: ['SLACK_TOKEN'] }),
    /needs the passphrase/,
  );

  const result = await f.b.environment.restore({
    scopeIds: [],
    agent: false,
    secrets: ['SLACK_TOKEN', 'GMAIL_TOKEN'],
    passphrase,
  });
  assert.deepEqual(result.secrets, ['SLACK_TOKEN']);
  assert.deepEqual(await f.b.secrets.values(['SLACK_TOKEN', 'GMAIL_TOKEN']), {
    SLACK_TOKEN: token,
    GMAIL_TOKEN: 'device-b-own-value',
  });

  // A save without a passphrase leaves the saved set as it is, though this device keeps others.
  await f.b.environment.save();
  assert.equal(f.account.files.get('routine-keys.json'), text);

  // A file asking for an unbounded key derivation is refused as damaged.
  const costly = { ...sealed, kdf: { ...sealed.kdf, N: 2 ** 24 } };
  f.account.files.set('routine-keys.json', JSON.stringify(costly));
  await assert.rejects(f.b.environment.state(), /Could not read routine-keys\.json/);

  // Saving again with a passphrase replaces the saved set with this device's.
  f.account.files.set('routine-keys.json', text);
  await f.b.environment.save('another long passphrase');
  const replaced = f.account.stored('routine-keys.json');
  assert.deepEqual(replaced.names, ['GMAIL_TOKEN', 'SLACK_TOKEN']);
  assert.notEqual(replaced.data, sealed.data);
});

test('a passphrase for the saved secrets has at least 12 characters, as it seals them and as it opens them', () => {
  const restore = { scopeIds: [], agent: false, secrets: ['SLACK_TOKEN'] };
  for (const [passphrase, taken] of [
    ['x'.repeat(11), false],
    ['', false],
    ['x'.repeat(12), true],
    [undefined, true],
  ] as const) {
    const given = passphrase === undefined ? 'none' : `${passphrase.length} characters`;
    assert.equal(hostArguments.saveEnvironment.safeParse([passphrase]).success, taken, given);
    assert.equal(
      hostArguments.restoreEnvironment.safeParse([{ ...restore, passphrase }]).success,
      taken,
      given,
    );
  }
});

test('before a save the account counts what of another device it drops, the secrets only when a passphrase would replace them', () => {
  const vault = (name: string, here: boolean) => ({
    scopeId: name,
    name,
    repository: `octo/${name}`,
    here,
  });
  const saved: NonNullable<EnvironmentState['saved']> = {
    savedAt: '2026-10-06T00:00:00.000Z',
    vaults: [vault('here', true), vault('laptop', false), vault('office', false)],
    workspaces: [],
    routines: [
      { folder: 'here', name: 'Here', here: true },
      { folder: 'laptop', name: 'Laptop', here: false },
    ],
    secrets: [
      { name: 'HERE', here: true },
      { name: 'LAPTOP', here: false },
      { name: 'OFFICE', here: false },
      { name: 'PHONE', here: false },
    ],
  };
  const { secrets: _unsaved, ...withoutSecrets } = saved;
  for (const [what, held, withPassphrase, dropped] of [
    ['no passphrase', saved, false, { vaults: 2, routines: 1, secrets: 0 }],
    ['a passphrase', saved, true, { vaults: 2, routines: 1, secrets: 3 }],
    ['no saved secrets', withoutSecrets, true, { vaults: 2, routines: 1, secrets: 0 }],
    ['nothing saved yet', undefined, true, { vaults: 0, routines: 0, secrets: 0 }],
  ] as const)
    assert.deepEqual(droppedBySave(held, withPassphrase), dropped, what);
});

test('nothing is replaced in a settings repository that is public, by a save another device crossed, or where a file is damaged or of a newer irori', async (t) => {
  const f = await fixture(t);
  const { files, github, repository } = f.account;
  await assert.rejects(
    f.b.environment.restore({ scopeIds: [], agent: false }),
    /no saved environment/i,
  );
  await f.a.workspaces.save('Lab', []);
  await f.a.environment.save();
  const saved = files.get('environment.json')!;

  // Another device writes between this device's read and its write.
  const theirs = saved.replace('Lab', 'Lab B');
  assert.notEqual(theirs, saved);
  const write = github.writeFile;
  t.mock.method(
    github,
    'writeFile',
    (...args: Parameters<typeof write>) => {
      files.set('environment.json', theirs);
      return write(...args);
    },
    { times: 1 },
  );
  await assert.rejects(f.a.environment.save(), /Another device saved first/);
  assert.equal(files.get('environment.json'), theirs);

  // From here a save would write something new, were it not refused.
  await f.a.workspaces.save('Later', []);

  for (const [file, text, refusal] of [
    ['environment.json', '{"schemaVersion":2}', /newer irori/],
    ['environment.json', 'not json', /Could not read environment\.json/],
    [
      'routines.json',
      '{"schemaVersion":1,"routines":[{"folder":"../x"}]}',
      /Could not read routines\.json/,
    ],
  ] as const) {
    files.set('environment.json', saved);
    files.set(file, text);
    const before = [...files];
    await assert.rejects(f.b.environment.state(), refusal, text);
    await assert.rejects(f.a.environment.save(), refusal, text);
    assert.deepEqual([...files], before, text);
  }

  files.delete('routines.json');
  repository.private = false;
  const before = [...files];
  await assert.rejects(f.a.environment.save(), /is public/);
  await assert.rejects(f.b.environment.state(), /is public/);
  assert.deepEqual([...files], before);
});

test('a save that fails half way says so, and the next one leaves every file of the same save', async (t) => {
  const f = await fixture(t);
  await put(f.a.agentRoot, {
    'AGENTS.md': '# Before\n',
    'routines/Inbox/routine.yaml': 'name: Before\nsteps: []\n',
  });
  await f.a.environment.save();
  const { github, files, stored } = f.account;
  await f.a.workspaces.save('Lab', []);
  await put(f.a.agentRoot, {
    'AGENTS.md': '# After\n',
    'routines/Inbox/routine.yaml': 'name: After\nsteps: []\n',
  });
  const before = new Map(files);
  const write = github.writeFile;
  const names = ['environment.json', 'routines.json', 'irori-agent.json'];
  for (const [index, name] of names.entries()) {
    const cut = t.mock.method(github, 'writeFile', async (...args: Parameters<typeof write>) => {
      if (args[1] === name) throw Error(`The network went at ${name}`);
      return write(...args);
    });
    await assert.rejects(f.a.environment.save(), new RegExp(`The network went at ${name}`));
    cut.mock.restore();
    // What it did not reach is whole, as it was.
    for (const later of names.slice(index))
      assert.equal(files.get(later), before.get(later), later);
  }

  await f.a.environment.save();
  assert.deepEqual(
    stored().workspaces.map((item: { name: string }) => item.name),
    ['Lab'],
  );
  assert.equal(stored('routines.json').routines[0].name, 'After');
  assert.equal(stored('irori-agent.json').files[0].text, '# After\n');
});

test('a file on GitHub is replaced only in the version that was read; else another device saved first', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori gh write '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const fake = await fakeGh(base);
  const github = new GitHubCli(async () => fake.gh);
  t.after(() => github.close());
  const repository = 'octo/irori-settings';
  await github.createPrivate('irori-settings', 'settings');
  await github.writeFile(repository, 'environment.json', 'read', 'Save');
  const first = (await github.readFile(repository, 'environment.json'))!;
  await github.writeFile(repository, 'environment.json', 'mine', 'Save', first.sha);
  assert.equal(await fake.stored(), 'mine');
  await writeFile(path.join(fake.github, repository, 'environment.json'), 'theirs');
  await assert.rejects(
    github.writeFile(repository, 'environment.json', 'mine again', 'Save', first.sha),
    /Another device saved first/,
  );
  assert.equal(await fake.stored(), 'theirs');
});

test('a GitHub answer larger than 64 KB arrives whole, with its multibyte text intact', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori gh answer '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const fake = await fakeGh(base);
  await mkdir(path.join(fake.github, 'octo', 'irori-settings'), { recursive: true });
  const text = JSON.stringify({ notes: '日本語のメモ'.repeat(20000) });
  await writeFile(path.join(fake.github, 'octo', 'irori-settings', 'environment.json'), text);
  const github = new GitHubCli(async () => fake.gh);
  t.after(() => github.close());
  const file = await github.readFile('octo/irori-settings', 'environment.json');
  assert.equal(file?.text, text);
});
