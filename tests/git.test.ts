import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  lstat,
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  rename,
  symlink,
  readdir,
  chmod,
  utimes,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { GitProcess } from '../src/git/process';
import { GitService } from '../src/git/service';
import { githubCloneURL } from '../src/domain/git';
import { CloudService } from '../src/cloud/service';
import { syncedFolder } from './fixtures/cloud';

function git(root: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Git fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trimEnd();
}
async function fixture(t: any, initial = true) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori git 日本語 '));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Git fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'commit.gpgsign', 'false');
  const space = await files.register(root, 'Personal', 'personal');
  await writeFile(path.join(root, '日本語 note.md'), '# Notes\n\nOriginal\n');
  await writeFile(path.join(root, 'other.md'), '# Other\n');
  if (initial) {
    git(root, 'add', '.');
    git(root, 'commit', '-m', 'Initial notes');
  }
  const service = new GitService(files);
  t.after(async () => {
    await service.close();
    await rm(base, { recursive: true, force: true });
  });
  return { base, root, files, space, service };
}
async function stage(service: GitService, id: string, p: string) {
  const diff = await service.diff(id, p, false);
  return service.stage(id, p, true, diff.version);
}
async function remoteFixture(t: any) {
  const f = await fixture(t);
  const remote = path.join(f.base, 'remote.git'),
    peer = path.join(f.base, 'peer');
  git(f.base, 'init', '--bare', '--initial-branch=main', remote);
  git(f.root, 'remote', 'add', 'origin', remote);
  git(f.root, 'push', '-u', 'origin', 'main');
  git(f.base, 'clone', remote, peer);
  return { ...f, remote, peer };
}
/** Git that waits before the next run of `command`: what happens meanwhile is the test's. */
class HeldGit extends GitProcess {
  private held?: { command: string; begun: () => void; goOn: Promise<void> };
  hold(command: string) {
    let begun!: () => void, release!: () => void;
    const started = new Promise<void>((resolve) => (begun = resolve));
    const goOn = new Promise<void>((resolve) => (release = resolve));
    this.held = { command, begun, goOn };
    return { started, release };
  }
  override async run(...input: Parameters<GitProcess['run']>) {
    const { held } = this;
    if (held && input[1].includes(held.command)) {
      this.held = undefined;
      held.begun();
      await held.goOn;
    }
    return super.run(...input);
  }
}

test('Git review preserves partial staging and commits only the displayed index in the owning repository', async (t) => {
  const { service, space, root, files, base } = await fixture(t);
  const team = path.join(base, 'Team');
  await mkdir(team);
  git(team, 'init', '-b', 'main');
  const other = await files.register(team, 'Team', 'team');
  await writeFile(path.join(team, 'other.md'), 'Team bytes');
  await writeFile(path.join(root, '日本語 note.md'), '# Notes\n\nStaged 日本語\n');
  await stage(service, space.scopeId, '日本語 note.md');
  await writeFile(path.join(root, '日本語 note.md'), '# Notes\n\nLater unstaged\n');
  await writeFile(path.join(root, 'other.md'), '# Other pending\n');
  const state = await service.status(space.scopeId);
  assert.equal(state.available, true);
  assert.equal(state.branch, 'main');
  assert.equal(state.remote, undefined);
  assert.equal(state.changes.find((c) => c.path === '日本語 note.md')?.index, 'M');
  assert.match((await service.diff(space.scopeId, '日本語 note.md', true)).patch, /Staged 日本語/);
  assert.match(
    (await service.diff(space.scopeId, '日本語 note.md', false)).patch,
    /Later unstaged/,
  );
  await service.commit(space.scopeId, '保存した日本語の変更', state.version);
  assert.match(git(root, 'show', 'HEAD:日本語 note.md'), /Staged 日本語/);
  assert.match(await readFile(path.join(root, '日本語 note.md'), 'utf8'), /Later unstaged/);
  assert.equal(git(root, 'show', 'HEAD:other.md'), '# Other');
  assert.equal((await service.status(other.scopeId)).head, undefined);
  const history = await service.history(space.scopeId);
  assert.equal(history.commits[0].subject, '保存した日本語の変更');
  assert.match(await service.commitDiff(space.scopeId, history.commits[0].oid), /Staged 日本語/);
});

test('literal Git paths, untracked files, initial commit, rename and deletion remain exact', async (t) => {
  const { service, space, root } = await fixture(t, false);
  for (const name of ['[set]*.md', '--flag.md', 'line\nbreak.md']) {
    await writeFile(path.join(root, name), 'Literal 日本語\n');
    await stage(service, space.scopeId, name);
  }
  let state = await service.status(space.scopeId);
  await service.commit(space.scopeId, 'Three exact paths', state.version);
  assert.deepEqual(
    git(root, 'ls-tree', '--name-only', '-z', 'HEAD').split('\0').filter(Boolean).sort(),
    ['[set]*.md', '--flag.md', 'line\nbreak.md'].sort(),
  );
  await rename(path.join(root, '[set]*.md'), path.join(root, 'renamed.md'));
  await stage(service, space.scopeId, '[set]*.md');
  await stage(service, space.scopeId, 'renamed.md');
  const unstage = await service.diff(space.scopeId, 'renamed.md', true);
  await service.stage(space.scopeId, 'renamed.md', false, unstage.version);
  assert.equal(await readFile(path.join(root, 'renamed.md'), 'utf8'), 'Literal 日本語\n');
  state = await service.status(space.scopeId);
  await service.commit(space.scopeId, 'Delete only original', state.version);
  assert.doesNotMatch(git(root, 'ls-tree', '--name-only', 'HEAD'), /renamed/);
});

test('staging or committing is refused when the file or the index changed after it was looked at', async (t) => {
  const { service, space, root } = await fixture(t);
  await writeFile(path.join(root, 'other.md'), 'First change\n');
  const diff = await service.diff(space.scopeId, 'other.md', false);
  await writeFile(path.join(root, 'other.md'), 'Second change\n');
  await assert.rejects(service.stage(space.scopeId, 'other.md', true, diff.version), /確認後/);
  await stage(service, space.scopeId, 'other.md');
  const state = await service.status(space.scopeId);
  await writeFile(path.join(root, '日本語 note.md'), 'Unexpected extra\n');
  git(root, 'add', '日本語 note.md');
  await assert.rejects(service.commit(space.scopeId, 'Stale review', state.version), /確認後/);
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Initial notes');
});

test('a commit is refused while no branch is checked out, and what is staged stays staged', async (t) => {
  const { service, space, root } = await fixture(t);
  git(root, 'checkout', '-q', '--detach');
  await writeFile(path.join(root, 'other.md'), 'On no branch\n');
  const { version } = await stage(service, space.scopeId, 'other.md');
  await assert.rejects(service.commit(space.scopeId, 'Lost later', version), /ブランチがない/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), git(root, 'rev-parse', 'main'));
  assert.equal(git(root, 'show', ':other.md'), 'On no branch');
});

test("Git acts on the vault's repository, whatever repository irori's own environment names", async (t) => {
  const { service, space, root, base } = await fixture(t);
  const other = path.join(base, 'Other repository');
  await mkdir(other);
  git(other, 'init', '-b', 'main');
  await writeFile(path.join(other, 'other.md'), 'Of the other repository\n');
  git(other, 'add', '.');
  git(other, 'commit', '-m', 'Other');
  const seen = () => [
    git(other, 'rev-parse', 'HEAD'),
    git(other, 'ls-files', '--stage'),
    git(other, 'status', '--porcelain'),
  ];
  const before = seen();
  for (const [name, value] of [
    ['GIT_DIR', path.join(other, '.git')],
    ['GIT_INDEX_FILE', path.join(other, '.git', 'index')],
    ['GIT_WORK_TREE', other],
  ]) {
    await writeFile(path.join(root, 'other.md'), `Under ${name}\n`);
    const saved = process.env[name];
    process.env[name] = value;
    try {
      const { version } = await stage(service, space.scopeId, 'other.md');
      await service.commit(space.scopeId, name, version);
    } finally {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    }
    assert.equal(git(root, 'show', 'HEAD:other.md'), `Under ${name}`, name);
    assert.deepEqual(seen(), before, name);
  }
});

test('closing the service lets the Git operation under way finish', async (t) => {
  const { files, space, root } = await fixture(t);
  const held = new HeldGit();
  const service = new GitService(files, undefined, undefined, held);
  t.after(() => service.close());
  await writeFile(path.join(root, 'other.md'), 'Committed while irori ends\n');
  const { version } = await stage(service, space.scopeId, 'other.md');
  const { started, release } = held.hold('commit');
  const committing = service.commit(space.scopeId, 'Finished', version);
  await started;
  const closing = service.close();
  release();
  await committing;
  await closing;
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Finished');
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('A run in a vault holds only the Git operations that change its files; a routine holds them all', async (t) => {
  const { files, space, root } = await fixture(t);
  // The host's rule (ADR 020 D5): a run holds what would change its vault's files.
  const asked: [string | undefined, boolean][] = [];
  const service = new GitService(files, (scopeId, tree) => {
    asked.push([scopeId, tree]);
    return !(tree && scopeId === space.scopeId);
  });
  t.after(() => service.close());
  await writeFile(path.join(root, 'other.md'), 'Written during the run\n');
  await stage(service, space.scopeId, 'other.md');
  const state = await service.status(space.scopeId);
  await service.commit(space.scopeId, 'Committed during a run', state.version);
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Committed during a run');
  // A pull or merge would change the files under the run: it waits for it.
  const now = await service.status(space.scopeId);
  await assert.rejects(
    service.sync(space.scopeId, 'pull', now.version),
    /ファイルを書き換える Git 操作/,
  );
  assert.deepEqual(
    [...new Set(asked.map(([scopeId, tree]) => `${scopeId === space.scopeId}:${tree}`))].sort(),
    ['true:false', 'true:true'],
  );

  const held = new GitService(files, () => false);
  t.after(() => held.close());
  await writeFile(path.join(root, 'other.md'), 'Written during the routine\n');
  const { version } = await held.diff(space.scopeId, 'other.md', false);
  await assert.rejects(held.stage(space.scopeId, 'other.md', true, version), /完了後/);
  git(root, 'add', 'other.md');
  await assert.rejects(
    held.commit(space.scopeId, 'Busy', (await held.status(space.scopeId)).version),
    /完了後/,
  );
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Committed during a run');
});

test('Git takes a vault’s own files, never its contents, a vault inside it, a link or a path outside', async (t) => {
  // The vault's own files are Knowledge and Schema, or Contents in a workspace for code (ADR 071).
  for (const own of ['knowledge', 'contents'] as const) {
    const { service, space, root, files, base } = await fixture(t);
    if (own === 'contents') await files.update(space.scopeId, { layers: ['contents'] });
    await mkdir(path.join(root, 'src'));
    await writeFile(path.join(root, 'src/app.ts'), 'export const app = 1;\n');
    await mkdir(path.join(root, 'contents'));
    await writeFile(path.join(root, 'contents/private.md'), 'Cloud bytes');
    git(root, 'add', '-f', 'contents/private.md');
    const nested = path.join(root, 'team');
    await mkdir(nested);
    git(nested, 'init', '-b', 'main');
    await files.register(nested, 'Nested', 'team');
    await writeFile(path.join(nested, 'team-only.md'), 'Team bytes');
    await symlink(path.join(base, 'device'), path.join(root, 'alias'));

    let status = await service.status(space.scopeId);
    const change = (p: string) => status.changes.find((c) => c.path === p);
    assert.ok(change('contents/private.md')?.blocked, own);
    assert.ok(change('alias')?.blocked, own);
    assert.ok(!status.changes.some((c) => c.path.includes('team-only')), own);
    await assert.rejects(service.diff(space.scopeId, '../device/spaces.json', false), own);
    await assert.rejects(
      service.commit(space.scopeId, 'Wrong scope', status.version),
      /クラウド/,
      own,
    );
    // One staged by another program can be unstaged, and keeps its bytes.
    const diff = await service.diff(space.scopeId, 'contents/private.md', true);
    status = await service.stage(space.scopeId, 'contents/private.md', false, diff.version);
    assert.ok(!status.changes.some((c) => c.path.startsWith('contents/')), own);
    assert.equal(
      await readFile(path.join(root, 'contents/private.md'), 'utf8'),
      'Cloud bytes',
      own,
    );

    assert.equal(change('src/app.ts')?.blocked, undefined, own);
    status = await stage(service, space.scopeId, 'src/app.ts');
    status = await service.commit(space.scopeId, 'Add the app', status.version);
    assert.ok(!change('src/app.ts'), own);
    assert.equal(
      git(root, 'show', '--name-only', '--format=%s', 'HEAD'),
      'Add the app\n\nsrc/app.ts',
      own,
    );
  }
});

test('fetch, fast-forward receive and exact-branch push use real local remotes', async (t) => {
  const { service, space, root, remote, peer } = await remoteFixture(t);
  await writeFile(path.join(peer, 'other.md'), 'Peer update\n');
  git(peer, 'add', 'other.md');
  git(peer, 'commit', '-m', 'Peer change');
  git(peer, 'push', 'origin', 'main');
  let status = await service.status(space.scopeId);
  status = await service.sync(space.scopeId, 'fetch', status.version);
  assert.equal(status.behind, 1);
  assert.ok(status.fetchedAt);
  assert.equal(await readFile(path.join(root, 'other.md'), 'utf8'), '# Other\n');
  status = await service.sync(space.scopeId, 'pull', status.version);
  assert.equal(await readFile(path.join(root, 'other.md'), 'utf8'), 'Peer update\n');
  await writeFile(path.join(root, '日本語 note.md'), 'Local change\n');
  await stage(service, space.scopeId, '日本語 note.md');
  status = await service.status(space.scopeId);
  status = await service.commit(space.scopeId, 'Local share', status.version);
  git(root, 'branch', 'private');
  git(root, 'tag', '-a', 'private-tag', '-m', 'Private annotated tag');
  git(root, 'config', 'remote.origin.push', 'refs/heads/private:refs/heads/private');
  git(root, 'config', 'push.followTags', 'true');
  status = await service.status(space.scopeId);
  await service.sync(space.scopeId, 'push', status.version);
  assert.equal(git(remote, 'rev-parse', 'main'), git(root, 'rev-parse', 'HEAD'));
  assert.equal(git(remote, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main');
});

test('divergent edits survive rejected push and resolve through native merge with durable copies', async (t) => {
  const { service, space, root, peer, files, remote } = await remoteFixture(t);
  await writeFile(path.join(root, '日本語 note.md'), '# Local 日本語\n');
  await stage(service, space.scopeId, '日本語 note.md');
  await service.commit(space.scopeId, 'Local', (await service.status(space.scopeId)).version);
  await writeFile(path.join(peer, '日本語 note.md'), '# Peer 日本語\n');
  git(peer, 'add', '.');
  git(peer, 'commit', '-m', 'Peer');
  git(peer, 'push', 'origin', 'main');
  const localHead = git(root, 'rev-parse', 'HEAD');
  await assert.rejects(
    service.sync(space.scopeId, 'push', (await service.status(space.scopeId)).version),
    /受け付け|Git 操作/,
  );
  assert.equal(git(root, 'rev-parse', 'HEAD'), localHead);
  await assert.rejects(
    service.sync(space.scopeId, 'pull', (await service.status(space.scopeId)).version),
    /分岐/,
  );
  let status = await service.sync(
    space.scopeId,
    'merge',
    (await service.status(space.scopeId)).version,
  );
  assert.equal(status.operation, 'merge');
  assert.ok(status.changes.some((c) => c.conflict));
  const conflict = await service.conflict(space.scopeId, '日本語 note.md');
  assert.equal(conflict.ours, '# Local 日本語\n');
  assert.equal(conflict.theirs, '# Peer 日本語\n');
  assert.match(conflict.base!, /Original/);
  await assert.rejects(
    service.resolve(space.scopeId, conflict.path, conflict.working!, conflict.version),
    /マーカー/,
  );
  status = await service.resolve(
    space.scopeId,
    conflict.path,
    '# Combined\n\nLocal 日本語\nPeer 日本語\n',
    conflict.version,
  );
  const backups = await readdir(path.join(files.dataDir, 'git-recovery'));
  assert.equal(backups.length, 1);
  assert.match(
    await readFile(path.join(files.dataDir, 'git-recovery', backups[0]), 'utf8'),
    /Local 日本語/,
  );
  assert.ok(!status.changes.some((c) => c.conflict));
  status = await service.commit(space.scopeId, 'Combine both notes', status.version);
  assert.equal(status.operation, 'none');
  assert.equal(git(root, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, 3);
  await service.sync(space.scopeId, 'push', status.version);
  assert.match(git(remote, 'show', 'main:日本語 note.md'), /Local 日本語\nPeer 日本語/);
});

test('a merge without a conflict is left staged for the person to look at and commit', async (t) => {
  const { service, space, root, peer } = await remoteFixture(t);
  await writeFile(path.join(root, '日本語 note.md'), '# Local\n');
  await stage(service, space.scopeId, '日本語 note.md');
  await service.commit(space.scopeId, 'Local', (await service.status(space.scopeId)).version);
  await writeFile(path.join(peer, 'other.md'), '# Peer\n');
  git(peer, 'commit', '-am', 'Peer');
  git(peer, 'push', 'origin', 'main');
  const head = git(root, 'rev-parse', 'HEAD');
  const status = await service.sync(
    space.scopeId,
    'merge',
    (await service.status(space.scopeId)).version,
  );
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(status.operation, 'merge');
  assert.deepEqual(
    status.changes.map(({ path, index, conflict }) => [path, index, !!conflict]),
    [['other.md', 'M', false]],
  );
  const merged = await service.commit(space.scopeId, 'Take in the peer', status.version);
  assert.equal(merged.operation, 'none');
  assert.equal(git(root, 'log', '-1', '--format=%P'), `${head} ${git(peer, 'rev-parse', 'HEAD')}`);
});

test('a pull is refused over uncommitted work, and a merge that would write into contents changes nothing', async (t) => {
  const { service, space, root, peer } = await remoteFixture(t);
  await writeFile(path.join(root, 'other.md'), 'Keep dirty bytes\n');
  await assert.rejects(
    service.sync(space.scopeId, 'pull', (await service.status(space.scopeId)).version),
    /commit/,
  );
  assert.equal(await readFile(path.join(root, 'other.md'), 'utf8'), 'Keep dirty bytes\n');
  git(root, 'add', 'other.md');
  git(root, 'commit', '-m', 'Keep dirty bytes');
  await mkdir(path.join(peer, 'contents'));
  await writeFile(path.join(peer, 'contents/injected.md'), 'Wrong layer');
  git(peer, 'add', '-f', 'contents/injected.md');
  git(peer, 'commit', '-m', 'Invalid cloud storage');
  git(peer, 'push');
  const before = git(root, 'rev-parse', 'HEAD');
  await assert.rejects(
    service.sync(space.scopeId, 'merge', (await service.status(space.scopeId)).version),
    /クラウド/,
  );
  assert.equal(git(root, 'rev-parse', 'HEAD'), before);
});

test('a pull, a merge or a switch that would replace a file Git ignores is refused, and nothing is stashed', async (t) => {
  const { service, space, root, peer } = await remoteFixture(t);
  const id = space.scopeId;
  const secret = path.join(root, 'local.md');
  await writeFile(path.join(root, '.git/info/exclude'), 'local.md\n');
  await writeFile(secret, 'Only on this computer\n');
  await writeFile(path.join(peer, 'local.md'), 'From the peer\n');
  git(peer, 'add', 'local.md');
  git(peer, 'commit', '-m', 'Add local.md');
  git(peer, 'push', 'origin', 'main', 'main:only-there');
  git(root, 'fetch', 'origin', 'main:here');
  const head = git(root, 'rev-parse', 'HEAD');
  for (const [name, change] of [
    ['pull', (version: string) => service.sync(id, 'pull', version)],
    ['merge', (version: string) => service.sync(id, 'merge', version)],
    ['switch', (version: string) => service.switchBranch(id, 'here', version)],
    [
      'switch to a remote branch',
      (version: string) => service.switchBranch(id, 'only-there', version),
    ],
  ] as const) {
    // The refusal names the file.
    await assert.rejects(change((await service.status(id)).version), /\blocal\.md/, name);
    assert.equal(await readFile(secret, 'utf8'), 'Only on this computer\n', name);
    assert.equal(git(root, 'rev-parse', 'HEAD'), head, name);
    assert.equal(git(root, 'branch', '--show-current'), 'main', name);
  }

  // With the file out of the way the pull goes on. A changed file of Contents, which irori does
  // not list, stays as it is and is put in no stash, though this repository asks Git for one.
  await rm(secret);
  await mkdir(path.join(root, 'contents'), { recursive: true });
  const material = path.join(root, 'contents/kept.md');
  await writeFile(material, 'Committed\n');
  git(root, 'add', '-f', 'contents/kept.md');
  git(root, 'commit', '-m', 'Material');
  git(root, 'push', '-f', 'origin', 'main');
  git(peer, 'fetch', 'origin');
  git(peer, 'reset', '--hard', 'origin/main');
  await writeFile(path.join(peer, 'other.md'), 'From the peer\n');
  git(peer, 'commit', '-am', 'Peer');
  git(peer, 'push', 'origin', 'main');
  git(root, 'config', 'merge.autoStash', 'true');
  await writeFile(material, 'Changed here\n');
  await service.sync(id, 'pull', (await service.status(id)).version);
  assert.equal(await readFile(path.join(root, 'other.md'), 'utf8'), 'From the peer\n');
  assert.equal(await readFile(material, 'utf8'), 'Changed here\n');
  // Git keeps the commit of a stash it made and gave back, reachable from nothing.
  assert.equal(git(root, 'fsck', '--no-reflogs', '--unreachable'), '');
});

test('a merge of diverged history replaces no file Git ignores, wherever it would put the incoming one', async (t) => {
  const { service, space, root, peer } = await remoteFixture(t);
  const id = space.scopeId;
  const mine = 'Only on this computer\n';
  const write = async (at: string, p: string, text: string) => {
    await mkdir(path.dirname(path.join(at, p)), { recursive: true });
    await writeFile(path.join(at, p), text);
  };
  for (const p of ['shared.md', 'old/one.md', 'old/two.md']) await write(root, p, `# ${p}\n`);
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Start');
  const start = git(root, 'rev-parse', 'HEAD');
  await writeFile(path.join(root, '.git/info/exclude'), 'local.md\nshared.md\n');
  for (const { name, here, there, file, stops } of [
    {
      name: 'added there',
      here: () => write(root, 'here.md', 'Here\n'),
      there: () => write(peer, 'local.md', 'From the peer\n'),
      file: 'local.md',
      stops: true,
    },
    {
      name: 'no longer tracked here, changed there',
      here: async () => void git(root, 'rm', '-q', '--cached', 'shared.md'),
      there: () => write(peer, 'shared.md', 'From the peer\n'),
      file: 'shared.md',
      stops: true,
    },
    {
      name: 'added there to a folder renamed here',
      here: async () => void git(root, 'mv', 'old', 'new'),
      there: () => write(peer, 'old/local.md', 'From the peer\n'),
      file: 'new/local.md',
      stops: true,
    },
    {
      name: 'added here to a folder renamed there',
      here: async () => {
        await write(root, 'old/local.md', 'Here\n');
        git(root, 'add', '-f', 'old/local.md');
      },
      there: async () => void git(peer, 'mv', 'old', 'new'),
      file: 'new/local.md',
      stops: true,
    },
    {
      name: 'no longer tracked here, as it was there',
      here: async () => void git(root, 'rm', '-q', '--cached', 'shared.md'),
      there: () => write(peer, 'other.md', 'From the peer\n'),
      file: 'shared.md',
      stops: false,
    },
  ]) {
    git(root, 'reset', '-q', '--hard', start);
    git(root, 'push', '-q', '-f', 'origin', 'main');
    git(peer, 'fetch', '-q', 'origin');
    git(peer, 'reset', '-q', '--hard', 'origin/main');
    await here();
    git(root, 'add', '-A');
    git(root, 'commit', '-m', 'Here');
    await there();
    git(peer, 'add', '-A');
    git(peer, 'commit', '-m', 'There');
    git(peer, 'push', '-q', 'origin', 'main');
    await write(root, file, mine);
    const merge = service.sync(id, 'merge', (await service.status(id)).version);
    if (stops) await assert.rejects(merge, new RegExp(`${file}$`), name);
    else assert.equal((await merge).operation, 'merge', name);
    assert.equal(await readFile(path.join(root, file), 'utf8'), mine, name);
    if (stops) assert.equal((await service.status(id)).operation, 'none', name);
    await rm(path.join(root, file));
  }
});

test('what is written or committed while a pull, a merge or a switch fetches stops it', async (t) => {
  const { files, space, root, peer } = await remoteFixture(t);
  const id = space.scopeId;
  const held = new HeldGit();
  const service = new GitService(files, undefined, undefined, held);
  t.after(() => service.close());
  await writeFile(path.join(peer, '日本語 note.md'), 'From the peer\n');
  git(peer, 'commit', '-am', 'Peer');
  git(peer, 'push', 'origin', 'main', 'main:only-there');
  // Not the file the other side changed, so Git itself would go on.
  const other = path.join(root, 'other.md');
  const write = () => writeFile(other, 'Written meanwhile\n');
  const commit = async () => {
    await write();
    git(root, 'commit', '-am', 'Meanwhile');
  };
  for (const [name, change, meanwhile] of [
    ['pull', (version: string) => service.sync(id, 'pull', version), write],
    ['merge', (version: string) => service.sync(id, 'merge', version), write],
    ['switch', (version: string) => service.switchBranch(id, 'only-there', version), write],
    ['merge after a commit', (version: string) => service.sync(id, 'merge', version), commit],
  ] as const) {
    const { version } = await service.status(id);
    const { started, release } = held.hold('fetch');
    const changing = assert.rejects(change(version), /確認後/, name);
    await started;
    await meanwhile();
    const head = git(root, 'rev-parse', 'HEAD');
    release();
    await changing;
    assert.equal(await readFile(other, 'utf8'), 'Written meanwhile\n', name);
    assert.match(await readFile(path.join(root, '日本語 note.md'), 'utf8'), /Original/, name);
    assert.equal(git(root, 'rev-parse', 'HEAD'), head, name);
    assert.equal(git(root, 'branch', '--show-current'), 'main', name);
    if (meanwhile === write) git(root, 'checkout', '--', 'other.md');
  }
});

test('while a rebase, a cherry-pick or a revert started elsewhere is under way, irori changes nothing', async (t) => {
  const { service, space, root, peer, remote } = await remoteFixture(t);
  const id = space.scopeId;
  await writeFile(path.join(peer, '日本語 note.md'), 'From the peer\n');
  git(peer, 'commit', '-am', 'Peer');
  git(peer, 'push', 'origin', 'main');
  await writeFile(path.join(root, 'ahead.md'), 'To push\n');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Ahead');
  git(root, 'branch', 'feature');
  const version = async () => (await service.status(id)).version;
  const trashed: string[] = [];
  const clean = {
    pull: async () => service.sync(id, 'pull', await version()),
    merge: async () => service.sync(id, 'merge', await version()),
    push: async () => service.sync(id, 'push', await version()),
    switch: async () => service.switchBranch(id, 'feature', await version()),
  };
  const changed = {
    stage: () => stage(service, id, 'other.md'),
    unstage: async () =>
      service.stage(id, 'staged.md', false, (await service.diff(id, 'staged.md', true)).version),
    'stage many': async () => service.stageMany(id, ['other.md'], true, await version()),
    'unstage many': async () => service.stageMany(id, ['staged.md'], false, await version()),
    commit: async () => service.commit(id, 'Refused', await version()),
    discard: async () =>
      service.discard(id, 'other.md', await version(), async (filename) => {
        trashed.push(filename);
      }),
  };
  const seen = async () => [
    git(root, 'rev-parse', 'HEAD'),
    git(root, 'branch', '--show-current'),
    git(root, 'ls-files', '--stage'),
    git(root, 'status', '--porcelain'),
    await readFile(path.join(root, 'other.md'), 'utf8'),
    git(remote, 'rev-parse', 'main'),
  ];
  const refuseAll = async (operations: Record<string, () => Promise<unknown>>, words: RegExp) => {
    for (const marker of ['rebase-merge', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
      const file = path.join(root, '.git', marker);
      if (marker === 'rebase-merge') await mkdir(file);
      else await writeFile(file, git(root, 'rev-parse', 'HEAD') + '\n');
      const before = await seen();
      for (const [name, operation] of Object.entries(operations)) {
        await assert.rejects(operation(), words, `${marker}: ${name}`);
        assert.deepEqual(await seen(), before, `${marker}: ${name}`);
      }
      await rm(file, { recursive: true });
    }
  };
  await refuseAll(clean, /別の Git 操作が進行中/);
  await writeFile(path.join(root, 'staged.md'), 'Staged\n');
  git(root, 'add', 'staged.md');
  await writeFile(path.join(root, 'other.md'), 'Not staged\n');
  await refuseAll(changed, /他の Git 操作が進行中|確認後|未解決の競合/);
  assert.deepEqual(trashed, []);
  // It was the operation under way that held them.
  await changed.stage();
  await changed.commit();
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Refused');
});

test('Git disconnects links only under retired contents roots on pull and branch switch', async (t) => {
  const { service, space, root, peer, files, base } = await remoteFixture(t);
  const id = space.scopeId;
  const cloud = new CloudService(files);
  files.cloud = cloud;
  const scope = '.irori/scope.json';
  const connections = '.irori/local-folders.json';
  const declaration = JSON.parse(await readFile(path.join(root, scope), 'utf8'));
  await writeFile(
    path.join(root, scope),
    JSON.stringify({ ...declaration, contents: ['contents', 'other'] }),
  );
  await files.reloadDeclaration(id);
  const connect = async (contentsRoot: string) => {
    const target = await syncedFolder(base, contentsRoot);
    const connection = await cloud.addLocal({
      scopeId: id,
      path: target,
      contentsRoot,
      name: 'linked',
    });
    await cloud.connect(id, connection.mountId);
    return connection.mountId;
  };
  const moved = await connect('contents');
  const kept = await connect('other');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Connect two folders');
  git(root, 'branch', 'before');
  git(root, 'push');
  git(peer, 'pull', '--ff-only');
  const renamed = { ...declaration, contents: ['materials', 'other'] };
  await writeFile(path.join(peer, scope), JSON.stringify(renamed));
  const records = JSON.parse(await readFile(path.join(peer, connections), 'utf8'));
  records.find((item: { mountId: string }) => item.mountId === moved).contentsRoot = 'materials';
  await writeFile(path.join(peer, connections), JSON.stringify(records));
  git(peer, 'commit', '-am', 'Rename contents on another device');
  git(peer, 'push');
  const status = await service.sync(id, 'pull', (await service.status(id)).version);
  assert.deepEqual(files.get(id).contents, renamed.contents);
  assert.equal(cloud.isLinked(id, moved), false);
  assert.equal(cloud.isLinked(id, kept), true);
  assert.deepEqual(await readdir(path.join(root, 'contents')), []);
  await cloud.connect(id, moved);
  assert.equal(cloud.isLinked(id, moved), true);
  await service.switchBranch(id, 'before', status.version);
  assert.equal(cloud.isLinked(id, moved), false);
  assert.equal(cloud.isLinked(id, kept), true);
  assert.deepEqual(await readdir(path.join(root, 'materials')), []);
  await cloud.close();
});

test('a pulled vault definition that keeps the identity is taken in; a removed, foreign or both-sides-changed one is refused', async (t) => {
  const { service, space, root, peer, files } = await remoteFixture(t);
  const id = space.scopeId;
  const peerMeta = path.join(peer, '.irori/scope.json');
  const original = JSON.parse(await readFile(peerMeta, 'utf8'));
  const publish = async (declaration: object | undefined, message: string) => {
    if (declaration) await writeFile(peerMeta, JSON.stringify(declaration, null, 2) + '\n');
    else await rm(peerMeta);
    git(peer, 'commit', '-a', '-m', message);
    git(peer, 'push', '-f', 'origin', 'main');
  };
  const receive = async (how: 'pull' | 'merge') =>
    service.sync(id, how, (await service.status(id)).version);

  const head = git(root, 'rev-parse', 'HEAD');
  for (const [message, declaration] of [
    ['New identity', { ...original, scopeId: '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' }],
    ['Removed definition', undefined],
  ] as const) {
    await publish(declaration, message);
    await assert.rejects(receive('pull'), /スペース定義/, message);
    assert.equal(git(root, 'rev-parse', 'HEAD'), head, message);
    assert.deepEqual(
      JSON.parse(await readFile(path.join(root, '.irori/scope.json'), 'utf8')),
      original,
      message,
    );
    git(peer, 'reset', '-q', '--hard', 'HEAD~1');
  }

  // A rename and new names from another device arrive with the pull and apply at once.
  const renamed = { ...original, knowledge: '知識', labels: { Knowledge_Base: 'ナレッジ' } };
  await publish(renamed, 'Rename the knowledge folder');
  const status = await receive('pull');
  assert.equal(status.behind, 0);
  assert.deepEqual(
    JSON.parse(await readFile(path.join(root, '.irori/scope.json'), 'utf8')),
    renamed,
  );
  assert.equal(files.get(id).knowledge, '知識');
  assert.deepEqual(files.get(id).labels, { Knowledge_Base: 'ナレッジ' });

  // Both sides changed it: refused, whatever the incoming file says.
  await files.update(id, { name: 'Local name' });
  git(root, 'add', '.irori/scope.json');
  git(root, 'commit', '-m', 'Local name');
  const local = git(root, 'rev-parse', 'HEAD');
  await publish({ ...renamed, name: 'Peer name' }, 'Peer name');
  await assert.rejects(receive('merge'), /スペース定義/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), local);
  assert.equal(files.get(id).name, 'Local name');
});

test('an incoming vault definition is refused for a layer folder a rename would refuse, or a form irori does not know', async (t) => {
  const { files, space, root } = await fixture(t, false);
  const text = await readFile(path.join(root, '.irori/scope.json'), 'utf8');
  const problem = (change: object) =>
    files.incomingDeclarationProblem(
      space.scopeId,
      JSON.stringify({ ...JSON.parse(text), ...change }),
    );
  assert.equal(await problem({ knowledge: '知識' }), undefined);
  for (const [change, reason] of [
    [{ knowledge: 'schema' }, /does not parse/],
    [{ contents: ['schema'] }, /「schema」は Schema やツールが使う名前/],
    [{ knowledge: 'contents' }, /overlaps its layers/],
    [{ contents: ['.hidden'] }, /先頭に \./],
    [{ schemaVersion: 2 }, /does not parse/],
  ] as const)
    assert.match((await problem(change)) ?? 'taken in', reason, JSON.stringify(change));
  assert.match(
    (await files.incomingDeclarationProblem(space.scopeId, text.slice(0, -5)))!,
    /does not parse/,
  );
});

test('only a GitHub HTTPS or SSH address without credentials or options can be cloned', () => {
  for (const url of [
    'https://github.com/org/repo.git',
    'git@github.com:org/repo.git',
    'ssh://git@github.com/org/repo.git',
  ])
    assert.equal(githubCloneURL(url), true, url);
  for (const url of [
    'https://token@github.com/org/repo.git',
    'https://github.com/org/repo.git?token=secret',
    '--upload-pack=touch',
    'file:///private/repo',
    'https://example.com/org/repo.git',
  ])
    assert.equal(githubCloneURL(url), false, url);
});

test("clone lists a repository's branches, HEAD's first, and checks out the one chosen", async (t) => {
  const { service, base, root } = await fixture(t);
  const remote = path.join(base, 'remote.git');
  git(base, 'init', '--bare', '--initial-branch=main', remote);
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', 'origin', 'main', 'main:archive');
  git(root, 'checkout', '-b', 'drafts/2026');
  await writeFile(path.join(root, 'draft.md'), '# Draft\n');
  git(root, 'add', 'draft.md');
  git(root, 'commit', '-m', 'Draft');
  git(root, 'push', 'origin', 'drafts/2026');
  const url = 'https://github.com/fixture/kb.git';
  const config = path.join(base, 'fixture.gitconfig');
  git(base, 'config', '--file', config, `url.${remote}.insteadOf`, url);
  const original = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = config;
  t.after(() => {
    if (original === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = original;
  });

  assert.deepEqual(await service.remoteBranches(url), {
    head: 'main',
    branches: ['main', 'archive', 'drafts/2026'],
  });
  await assert.rejects(service.remoteBranches('file:///private/repo'), /URL/);

  const chosen = await service.clone({ url, parent: base, name: 'drafts', branch: 'drafts/2026' });
  assert.equal(git(chosen.path, 'branch', '--show-current'), 'drafts/2026');
  assert.equal(git(chosen.path, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/drafts/2026');
  assert.equal(await readFile(path.join(chosen.path, 'draft.md'), 'utf8'), '# Draft\n');
  const plain = await service.clone({ url, parent: base, name: 'plain' });
  assert.equal(git(plain.path, 'branch', '--show-current'), 'main');

  // A name Git could read as an option or a range is refused before any folder is made.
  for (const branch of ['--upload-pack=touch', 'main..archive', 'main.lock', ''])
    await assert.rejects(
      service.clone({ url, parent: base, name: 'refused', branch }),
      /ブランチ名|branch name/,
    );
  // A branch the repository lacks fails the clone and leaves no folder behind.
  await assert.rejects(service.clone({ url, parent: base, name: 'missing', branch: 'missing' }));
  const left = await readdir(base);
  assert.ok(!left.includes('refused') && !left.includes('missing'), left.join(', '));
});

test('a vault switches to a branch here or one only its remote has, with nothing uncommitted and its definition kept', async (t) => {
  const { service, space, root, peer, remote } = await remoteFixture(t);
  const id = space.scopeId;
  git(root, 'branch', 'feature');
  git(peer, 'checkout', '-b', 'drafts/2026');
  await writeFile(path.join(peer, 'draft.md'), '# Draft\n');
  git(peer, 'add', 'draft.md');
  git(peer, 'commit', '-m', 'Draft');
  git(peer, 'push', 'origin', 'drafts/2026');
  // A branch made before the folder was a vault has no definition to switch to.
  git(peer, 'checkout', '--orphan', 'before-irori');
  git(peer, 'rm', '-rq', '--cached', '.');
  await rm(path.join(peer, '.irori'), { recursive: true, force: true });
  git(peer, 'add', 'other.md');
  git(peer, 'commit', '-m', 'Before irori');
  git(peer, 'push', 'origin', 'before-irori');
  // Nor is one that holds another vault's switched to.
  git(peer, 'checkout', '-f', '-b', 'other-vault', 'main');
  const definition = path.join(peer, '.irori/scope.json');
  const own = JSON.parse(await readFile(definition, 'utf8'));
  const foreign = { ...own, scopeId: '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' };
  await writeFile(definition, JSON.stringify(foreign));
  git(peer, 'commit', '-am', 'Another vault');
  git(peer, 'push', 'origin', 'other-vault');

  assert.deepEqual(await service.branches(id), {
    current: 'main',
    local: ['feature', 'main'],
    remote: ['before-irori', 'drafts/2026', 'other-vault'],
  });

  let state = await service.switchBranch(id, 'feature', (await service.status(id)).version);
  assert.equal(state.branch, 'feature');
  state = await service.switchBranch(id, 'drafts/2026', state.version);
  assert.equal(state.branch, 'drafts/2026');
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/drafts/2026');
  assert.equal(await readFile(path.join(root, 'draft.md'), 'utf8'), '# Draft\n');
  assert.equal(state.remote?.branch, 'drafts/2026');

  // Not over uncommitted work, an old view of the repository, or the vault's definition.
  await writeFile(path.join(root, 'other.md'), '# Changed\n');
  await assert.rejects(
    service.switchBranch(id, 'main', (await service.status(id)).version),
    /commit していない変更|uncommitted/,
  );
  git(root, 'checkout', '--', 'other.md');
  await assert.rejects(service.switchBranch(id, 'main', state.version), /確認後に|changed after/);
  for (const branch of ['before-irori', 'other-vault']) {
    await assert.rejects(
      service.switchBranch(id, branch, (await service.status(id)).version),
      /scope\.json/,
      branch,
    );
    assert.equal(git(root, 'branch', '--show-current'), 'drafts/2026', branch);
    assert.deepEqual(
      JSON.parse(await readFile(path.join(root, '.irori/scope.json'), 'utf8')),
      own,
      branch,
    );
  }
  await assert.rejects(
    service.switchBranch(id, 'main..feature', (await service.status(id)).version),
    /ブランチ名|branch name/,
  );
  await assert.rejects(service.switchBranch(id, 'nowhere', (await service.status(id)).version));
  assert.equal(git(root, 'branch', '--show-current'), 'drafts/2026');
  state = await service.switchBranch(id, 'main', (await service.status(id)).version);
  assert.equal(state.branch, 'main');
  await assert.rejects(readFile(path.join(root, 'draft.md')), { code: 'ENOENT' });

  // Without the remote, its branches are those last fetched (the refused ones were), and the list says so.
  git(root, 'remote', 'set-url', 'origin', path.join(remote, 'gone'));
  const offline = await service.branches(id);
  assert.deepEqual(offline.local, ['drafts/2026', 'feature', 'main']);
  assert.deepEqual(offline.remote, ['before-irori', 'other-vault']);
  assert.match(offline.notice!, /前回取得|last fetched/);
});

test('a commit a hook rejects keeps the index as it was, and a second click does not commit twice', async (t) => {
  const { service, space, root } = await fixture(t);
  await writeFile(path.join(root, 'other.md'), 'Reviewed bytes\n');
  await stage(service, space.scopeId, 'other.md');
  const hook = path.join(root, '.git/hooks/pre-commit');
  await writeFile(hook, '#!/bin/sh\necho "The hook says no" >&2\nexit 1\n');
  await chmod(hook, 0o700);
  const before = git(root, 'write-tree');
  await assert.rejects(
    service.commit(
      space.scopeId,
      'Blocked by native hook',
      (await service.status(space.scopeId)).version,
    ),
    /The hook says no/,
  );
  assert.equal(git(root, 'write-tree'), before);
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Initial notes');
  await rm(hook);
  const state = await service.status(space.scopeId);
  const results = await Promise.allSettled([
    service.commit(space.scopeId, 'Reviewed once', state.version),
    service.commit(space.scopeId, 'Duplicate click', state.version),
  ]);
  assert.deepEqual(
    results.map((r) => r.status),
    ['fulfilled', 'rejected'],
  );
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '2');
  assert.equal(service.busy, false);
});

test('a conflict irori cannot show whole as text is not resolved there, nor one both sides have as a deletion', async (t) => {
  const { service, space, root } = await fixture(t, false);
  const id = space.scopeId;
  // As on Windows: Git writes a link as a file that holds its target.
  git(root, 'config', 'core.symlinks', 'false');
  await mkdir(path.join(root, 'library'));
  await writeFile(
    path.join(root, '.gitmodules'),
    '[submodule "library"]\n\tpath = library\n\turl = https://github.com/octo/library.git\n',
  );
  const large = 'A line of a long note.\n'.repeat(95_000);
  const side = async (name: string, change: Record<string, string | Buffer> = {}) => {
    const texts = ['binary.md', 'latin-1.md', 'long.md', 'long before.md', 'both.md', 'over.md'];
    for (const file of texts) await writeFile(path.join(root, file), change[file] ?? `${name}\n`);
    git(root, 'add', '.');
    for (const file of ['link', 'real link']) {
      await writeFile(path.join(root, file), `${name}.md`);
      const blob = git(root, 'hash-object', '-w', '--', file);
      git(root, 'update-index', '--add', '--cacheinfo', `120000,${blob},${file}`);
    }
    // A commit of a submodule not fetched here; Git asks nothing of it.
    const commit = Buffer.from(name.padEnd(20, '.')).toString('hex');
    git(root, 'update-index', '--add', '--cacheinfo', `160000,${commit},library`);
    git(root, 'commit', '-m', name);
  };
  await side('Base', { 'long before.md': large });
  git(root, 'checkout', '-b', 'other');
  await side('Theirs', {
    'binary.md': Buffer.from('Their\0picture\n'),
    'latin-1.md': Buffer.from('caf\xe9\n', 'latin1'),
    'long.md': large,
  });
  git(root, 'checkout', 'main');
  await side('Ours');
  assert.throws(() => git(root, 'merge', 'other'));
  // Text on disk does not make the sides whole, nor do text sides what is on disk.
  await writeFile(path.join(root, 'latin-1.md'), 'Rewritten as text\n');
  await writeFile(path.join(root, 'over.md'), Buffer.from([0, 1, 2]));
  await rm(path.join(root, 'real link'));
  await symlink('both.md', path.join(root, 'real link'));

  const files = (await readdir(root)).filter(
    (name) => !['.git', '.irori', 'library'].includes(name),
  );
  const seen = async () => [
    git(root, 'ls-files', '--stage'),
    ...(await Promise.all(files.map((name) => readFile(path.join(root, name), 'base64')))),
    (await lstat(path.join(root, 'real link'))).isSymbolicLink(),
    await readdir(path.join(root, 'library')),
  ];
  const before = await seen();
  for (const [file, words, resolution] of [
    ['binary.md', /バイナリ・UTF-8 以外/, 'Resolved\n'],
    ['latin-1.md', /バイナリ・UTF-8 以外/, 'Resolved\n'],
    ['long.md', /2 MiB/, 'Resolved\n'],
    ['long before.md', /2 MiB/, 'Resolved\n'],
    ['over.md', /作業ファイル/, 'Resolved\n'],
    ['link', /リンク・submodule/, 'Resolved\n'],
    ['real link', /リンクを経由/, 'Resolved\n'],
    ['library', /リンク・submodule/, 'Resolved\n'],
    ['both.md', /双方にある/, null],
  ] as const) {
    // One that cannot be read at all is refused with the reason, too.
    const conflict = await service
      .conflict(id, file)
      .catch((error: Error) => ({ editable: false, detail: error.message, version: '' }));
    assert.equal(conflict.editable, file === 'both.md', file);
    if (!conflict.editable) assert.match(conflict.detail!, words, file);
    await assert.rejects(service.resolve(id, file, resolution, conflict.version), words, file);
    assert.deepEqual(await seen(), before, file);
  }
});

test('delete/modify conflict preserves the deleted version in recovery and completes a native merge', async (t) => {
  const { service, space, root, peer, files } = await remoteFixture(t);
  await writeFile(path.join(root, 'other.md'), 'Keep in recovery 日本語\n');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Local edit');
  git(peer, 'rm', 'other.md');
  git(peer, 'commit', '-m', 'Peer deletion');
  git(peer, 'push');
  await service.sync(space.scopeId, 'merge', (await service.status(space.scopeId)).version);
  const conflict = await service.conflict(space.scopeId, 'other.md');
  assert.equal(conflict.theirs, undefined);
  assert.equal(conflict.editable, true);
  const status = await service.resolve(space.scopeId, 'other.md', null, conflict.version);
  await assert.rejects(readFile(path.join(root, 'other.md')), { code: 'ENOENT' });
  const [backup] = await readdir(path.join(files.dataDir, 'git-recovery'));
  assert.match(
    await readFile(path.join(files.dataDir, 'git-recovery', backup), 'utf8'),
    /Keep in recovery 日本語/,
  );
  await service.commit(space.scopeId, 'Accept reviewed deletion', status.version);
  assert.equal((await service.status(space.scopeId)).operation, 'none');
});

test('remote retargeting invalidates a share review and multiple destinations cannot broaden a push', async (t) => {
  const { service, space, root, base } = await remoteFixture(t);
  const second = path.join(base, 'other-remote.git');
  git(base, 'init', '--bare', second);
  const status = await service.status(space.scopeId);
  git(root, 'remote', 'set-url', '--push', 'origin', second);
  await assert.rejects(service.sync(space.scopeId, 'push', status.version), /確認後/);
  git(root, 'remote', 'set-url', '--add', '--push', 'origin', second + '-unavailable');
  await assert.rejects(
    service.sync(space.scopeId, 'push', (await service.status(space.scopeId)).version),
    /複数/,
  );
  assert.equal(git(second, 'for-each-ref', '--format=%(refname)'), '');
});

test('a push to a remote set up as a mirror is refused, since it would publish and delete other branches', async (t) => {
  const { service, space, root, remote } = await remoteFixture(t);
  // Only the remote has one of these branches and only this vault the other.
  git(remote, 'branch', 'theirs', 'main');
  git(root, 'branch', 'private');
  await writeFile(path.join(root, 'other.md'), '# Other, changed here\n');
  await stage(service, space.scopeId, 'other.md');
  await service.commit(space.scopeId, 'Local', (await service.status(space.scopeId)).version);
  git(root, 'config', 'remote.origin.mirror', 'true');
  const refs = git(remote, 'for-each-ref');
  await assert.rejects(
    service.sync(space.scopeId, 'push', (await service.status(space.scopeId)).version),
    /ミラー/,
  );
  assert.equal(git(remote, 'for-each-ref'), refs);
});

test('the page opened on GitHub is that of the repository a push goes to, without what its address carries', async (t) => {
  const { service, space, root } = await remoteFixture(t);
  const cases: [says: string, fetch: string, push: string | undefined, page: string | undefined][] =
    [
      ['one address', 'https://github.com/owner/notes.git', undefined, 'owner/notes'],
      [
        'pushed elsewhere than fetched from',
        'https://github.com/upstream/notes.git',
        'https://github.com/owner/fork.git',
        'owner/fork',
      ],
      [
        'a name and a token',
        'https://me:s3cret@github.com/owner/notes.git',
        undefined,
        'owner/notes',
      ],
      [
        'a query',
        'https://github.com/owner/notes.git?token=s3cret#s3cret',
        undefined,
        'owner/notes',
      ],
      ['SSH', 'git@github.com:owner/notes.git', undefined, 'owner/notes'],
      ['SSH as an address', 'ssh://git@github.com/owner/notes.git', undefined, 'owner/notes'],
      ['another host', 'https://me:s3cret@example.com/owner/notes.git', undefined, undefined],
      ['a host named like it', 'https://github.com.example.com/owner/notes', undefined, undefined],
      [
        'pushed to another host',
        'https://github.com/owner/notes.git',
        'https://example.com/owner/notes.git',
        undefined,
      ],
    ];
  for (const [says, fetch, push, page] of cases) {
    git(root, 'config', '--replace-all', 'remote.origin.url', fetch);
    if (push) git(root, 'config', '--replace-all', 'remote.origin.pushurl', push);
    else if (git(root, 'config', '--list').includes('remote.origin.pushurl='))
      git(root, 'config', '--unset-all', 'remote.origin.pushurl');
    const opened = service.repositoryURL(space.scopeId);
    if (page) assert.equal(await opened, `https://github.com/${page}`, says);
    else
      await assert.rejects(opened, (error: Error) => {
        assert.match(error.message, /GitHub のリポジトリ URL/, says);
        assert.doesNotMatch(error.message, /s3cret/, says);
        return true;
      });
  }
});

test('linked worktrees keep their own index and operation markers', async (t) => {
  const { root, base, service: original, space: originalSpace } = await fixture(t);
  const linked = path.join(base, 'Linked 日本語');
  git(root, 'worktree', 'add', '-b', 'linked', linked);
  // A separate device registration can open the same portable KB identity in a worktree.
  const files = new FileService(path.join(base, 'linked-device'));
  await files.init();
  const space = await files.register(linked, 'Linked', 'personal');
  const service = new GitService(files);
  t.after(() => service.close());
  await writeFile(path.join(linked, 'other.md'), 'Linked change 日本語\n');
  await stage(service, space.scopeId, 'other.md');
  assert.equal(git(linked, 'show', ':other.md'), 'Linked change 日本語');
  assert.equal(git(root, 'show', ':other.md'), '# Other');
  const directory = git(linked, 'rev-parse', '--absolute-git-dir');
  for (const marker of [
    'rebase-merge',
    'rebase-apply',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'sequencer',
    'MERGE_HEAD',
  ]) {
    await writeFile(path.join(directory, marker), git(linked, 'rev-parse', 'HEAD') + '\n');
    assert.equal(
      (await service.status(space.scopeId)).operation,
      marker === 'MERGE_HEAD' ? 'merge' : 'other',
    );
    assert.equal((await original.status(originalSpace.scopeId)).operation, 'none');
    await rm(path.join(directory, marker));
  }
  const review = await service.diff(space.scopeId, 'other.md', true);
  await service.stage(space.scopeId, 'other.md', false, review.version);
  assert.equal(await readFile(path.join(linked, 'other.md'), 'utf8'), 'Linked change 日本語\n');
  assert.equal((await original.status(originalSpace.scopeId)).changes.length, 0);
});

test('Staging takes exactly the files listed, and unstaging changes no bytes, before the first commit too', async (t) => {
  const { service, space, root } = await fixture(t);
  const id = space.scopeId;
  await writeFile(path.join(root, 'other.md'), 'staged');
  await stage(service, id, 'other.md');
  await writeFile(path.join(root, 'other.md'), 'unstaged');
  const names = ['--日本語.md', 'image.png', '日本語 note.md'];
  for (const name of names)
    await writeFile(
      path.join(root, name),
      name === 'image.png' ? Buffer.from([0, 1, 2]) : 'changed',
    );
  const before = await service.status(id);
  const added = await service.stageMany(id, names, true, before.version);
  assert.equal(git(root, 'show', ':other.md'), 'staged');
  assert.equal(added.changes.filter((c) => c.index !== ' ').length, 4);
  await assert.rejects(service.stageMany(id, names, false, before.version), /確認後/);
  const unstaged = await service.stageMany(id, names, false, added.version);
  assert.equal(unstaged.changes.find((c) => c.path === 'other.md')?.index, 'M');
  assert.deepEqual(await readFile(path.join(root, 'image.png')), Buffer.from([0, 1, 2]));
  await assert.rejects(service.stageMany(id, ['contents/private.md'], true, unstaged.version));

  // With no commit to restore the index from, words written after staging are still kept.
  const fresh = await fixture(t, false);
  await stage(fresh.service, fresh.space.scopeId, 'other.md');
  await writeFile(path.join(fresh.root, 'other.md'), 'Keep latest work\n');
  const diff = await fresh.service.diff(fresh.space.scopeId, 'other.md', true);
  await fresh.service.stage(fresh.space.scopeId, 'other.md', false, diff.version);
  assert.equal(git(fresh.root, 'ls-files', '--', 'other.md'), '');
  assert.equal(await readFile(path.join(fresh.root, 'other.md'), 'utf8'), 'Keep latest work\n');
});

test('past 4,000 changes the status lists staged files first, counts the rest and still commits', async (t) => {
  const { service, space, root } = await fixture(t);
  const id = space.scopeId;
  await mkdir(path.join(root, 'bulk'));
  const bulk = Array.from({ length: 4005 }, (_, i) => `bulk/${String(i).padStart(4, '0')}.md`);
  for (let i = 0; i < bulk.length; i += 100)
    await Promise.all(bulk.slice(i, i + 100).map((p) => writeFile(path.join(root, p), `${p}\n`)));
  await writeFile(path.join(root, 'other.md'), 'staged elsewhere\n');

  // A staged file the list leaves out is still checked before a commit.
  await symlink('other.md', path.join(root, 'zz link.md'));
  git(root, 'add', '-A');
  const large = await service.status(id);
  assert.equal(large.omitted, 7);
  assert.ok(!large.changes.some((c) => c.path === 'zz link.md'));
  await assert.rejects(
    service.commit(id, 'Includes a link', large.version),
    /zz link\.md: .*(リンク|link)/,
  );
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Initial notes');
  git(root, 'reset', '--quiet');
  await rm(path.join(root, 'zz link.md'));

  git(root, 'add', 'other.md');
  const first = await service.status(id);
  assert.equal(first.available, true);
  assert.equal(first.changes.length, 4000);
  assert.equal(first.omitted, 6);
  // What is staged leads the list, though Git's order puts it after the bulk folder.
  assert.equal(first.changes[0].path, 'other.md');
  const shown = first.changes.filter((c) => c.index === '?').map((c) => c.path);
  const staged = await service.stageMany(id, shown, true, first.version);
  assert.equal(staged.changes.length, 4000);
  assert.equal(staged.omitted, 6);
  assert.ok(staged.changes.every((c) => ![' ', '?'].includes(c.index)));
  const committed = await service.commit(id, 'First part of a large import', staged.version);
  assert.equal(committed.omitted, undefined);
  assert.deepEqual(
    committed.changes.map((c) => c.path),
    bulk.slice(-6),
  );
  assert.equal(git(root, 'show', 'HEAD:other.md'), 'staged elsewhere');
});

test('a lock file an interrupted Git left is shown and removed only as seen, once quiet and not during a run', async (t) => {
  const { files, space, root } = await fixture(t);
  const id = space.scopeId;
  let running = false;
  const service = new GitService(files, (scopeId, tree) => !(running && tree && scopeId === id));
  t.after(() => service.close());
  const lock = path.join(root, '.git', 'index.lock');
  await writeFile(path.join(root, 'other.md'), 'Changed while locked\n');
  await writeFile(lock, '');
  const long = new Date(Date.now() - 10 * 60_000);
  await utimes(lock, long, long);
  let state = await service.status(id);
  assert.equal(state.lock, long.toISOString());
  // Git's own refusal names the lock and what to do.
  const diff = await service.diff(id, 'other.md', false);
  await assert.rejects(service.stage(id, 'other.md', true, diff.version), /index\.lock/);

  // Only the lock the person saw, never while an agent may be running Git in the vault.
  await assert.rejects(service.removeLock(id, new Date().toISOString()), /確認後に|changed after/);
  running = true;
  await assert.rejects(service.removeLock(id, state.lock!), /エージェント|agent/);
  running = false;
  // A lock changed moments ago may be a running Git's.
  await writeFile(lock, '');
  state = await service.status(id);
  await assert.rejects(service.removeLock(id, state.lock!), /少し前|moments ago/);
  await readFile(lock);

  await utimes(lock, long, long);
  state = await service.removeLock(id, (await service.status(id)).lock!);
  assert.equal(state.lock, undefined);
  await assert.rejects(readFile(lock), { code: 'ENOENT' });
  await stage(service, id, 'other.md');
  assert.equal(git(root, 'diff', '--cached', '--name-only'), 'other.md');
  // Gone already is fine.
  assert.equal((await service.removeLock(id, long.toISOString())).lock, undefined);
});

test('without a commit author a new vault says where to set one, and commits once it is set', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori git author 日本語 '));
  const global = path.join(base, 'gitconfig');
  // No author, and none made up from the user and host names.
  await writeFile(global, '[user]\n\tuseConfigOnly = true\n[commit]\n\tgpgsign = false\n');
  const saved = Object.fromEntries(
    ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'EMAIL'].map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' });
  delete process.env.EMAIL;
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const service = new GitService(files);
  t.after(async () => {
    await service.close();
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    await rm(base, { recursive: true, force: true });
  });
  const root = await service.create({ parent: base, folder: 'New KB' });
  const space = await files.register(root, 'New KB', 'personal');
  const notice = await service.firstCommit(space.scopeId);
  assert.match(notice!, /作成者（名前とメールアドレス）が未設定|no commit author/);
  assert.match(notice!, /作成者を設定…|Set the author…/);
  assert.match(notice!, /設定 → アカウント → Git の作成者|Settings → Account → Git author/);
  assert.deepEqual(await service.identity(space.scopeId), { name: '', email: '' });
  // A commit from the panel says the same.
  let state = await service.status(space.scopeId);
  state = await service.stageMany(
    space.scopeId,
    state.changes.map((c) => c.path),
    true,
    state.version,
  );
  await assert.rejects(
    service.commit(space.scopeId, 'First', state.version),
    /作成者を設定…|Set the author…/,
  );
  git(base, 'config', '--file', global, 'user.name', 'New author');
  git(base, 'config', '--file', global, 'user.email', 'author@example.invalid');
  assert.deepEqual(await service.identity(space.scopeId), {
    name: 'New author',
    email: 'author@example.invalid',
  });
  state = await service.commit(
    space.scopeId,
    'First',
    (await service.status(space.scopeId)).version,
  );
  assert.equal(state.changes.length, 0);
});

test('discarding gives up only what is not staged of one file, which goes to the trash first', async (t) => {
  const { files, space, root, service, base } = await fixture(t);
  const id = space.scopeId;
  const trashed = path.join(base, 'trash');
  await mkdir(trashed);
  const trash = (filename: string) => rename(filename, path.join(trashed, path.basename(filename)));
  const discard = async (p: string) =>
    service.discard(id, p, (await service.status(id)).version, trash);
  const read = (name: string) => readFile(path.join(root, name), 'utf8');

  await writeFile(path.join(root, 'other.md'), 'Staged\n');
  await stage(service, id, 'other.md');
  await writeFile(path.join(root, 'other.md'), 'Not staged\n');
  await rm(path.join(root, '日本語 note.md'));
  await writeFile(path.join(root, '[new]*.md'), 'New\n');
  await writeFile(path.join(root, 'meant.md'), 'Meant to be added\n');
  git(root, 'add', '-N', 'meant.md');

  const seen = (await service.status(id)).version;
  await discard('other.md');
  assert.equal(await read('other.md'), 'Staged\n');
  assert.equal(git(root, 'diff', '--cached', '--name-only'), 'other.md');
  await assert.rejects(service.discard(id, '[new]*.md', seen, trash), /確認後/);
  await discard('日本語 note.md');
  assert.match(await read('日本語 note.md'), /Original/);
  await discard('[new]*.md');
  await discard('meant.md');
  // The words that were given up are in the trash, as new files are.
  assert.deepEqual((await readdir(trashed)).sort(), ['[new]*.md', 'meant.md', 'other.md']);
  assert.equal(await readFile(path.join(trashed, 'other.md'), 'utf8'), 'Not staged\n');
  // Only what was staged is left.
  assert.deepEqual(
    (await service.status(id)).changes.map((c) => c.path),
    ['other.md'],
  );
  // Nothing left to give up of a staged file.
  await assert.rejects(discard('other.md'), /確認後/);

  // What another program writes after the change was seen goes to the trash with the rest.
  await writeFile(path.join(root, 'other.md'), 'Changed\n');
  const asked = (await service.status(id)).version;
  await writeFile(path.join(root, 'other.md'), 'Written while the dialog was open\n');
  await service.discard(id, 'other.md', asked, trash);
  assert.equal(await read('other.md'), 'Staged\n');
  assert.equal(
    await readFile(path.join(trashed, 'other.md'), 'utf8'),
    'Written while the dialog was open\n',
  );

  // Where the trash refuses, nothing is written over.
  await writeFile(path.join(root, 'other.md'), 'Kept\n');
  await assert.rejects(
    service.discard(id, 'other.md', (await service.status(id)).version, async () => {
      throw Error('No trash here');
    }),
    /No trash here/,
  );
  assert.equal(await read('other.md'), 'Kept\n');

  // A file that cannot come back is said to be in the trash.
  await assert.rejects(
    service.discard(id, 'other.md', (await service.status(id)).version, async (filename) => {
      await trash(filename);
      git(root, 'rm', '--cached', '--quiet', '--', 'other.md');
    }),
    /内容はゴミ箱にあります/,
  );
  assert.equal(await readFile(path.join(trashed, 'other.md'), 'utf8'), 'Kept\n');
  git(root, 'reset', '--quiet', '--', 'other.md');

  // Not under words that are typed into the note and not in its file.
  await writeFile(path.join(root, 'other.md'), 'Saved\n');
  const doc = await files.read(id, 'other.md');
  await files.draft({ ...doc, text: 'Typed and not saved\n' });
  await assert.rejects(discard('other.md'), /保存していない内容/);
  assert.equal(await read('other.md'), 'Saved\n');

  const busy = new GitService(files, (_, tree) => !tree);
  t.after(() => busy.close());
  await assert.rejects(
    busy.discard(id, 'other.md', (await busy.status(id)).version, trash),
    /ファイルを書き換える Git 操作/,
  );
});

test('the history comes 30 commits at a time, each commit once and the newest first', async (t) => {
  const { service, space, root } = await fixture(t);
  const pages = async () => {
    const found: string[][] = [];
    for (let offset = 0, more = true; more; offset += found.at(-1)!.length) {
      const page = await service.history(space.scopeId, offset);
      found.push(page.commits.map((commit) => commit.subject));
      more = page.more;
    }
    return found;
  };
  const subjects = ['Initial notes'];
  for (const [total, sizes] of [
    [30, [30]],
    [31, [30, 1]],
    [61, [30, 30, 1]],
  ] as const) {
    while (subjects.length < total) {
      const subject = `Change ${subjects.length}`;
      git(root, 'commit', '--quiet', '--allow-empty', '-m', subject);
      subjects.unshift(subject);
    }
    const found = await pages();
    assert.deepEqual(
      found.map((page) => page.length),
      sizes,
    );
    assert.deepEqual(found.flat(), subjects);
  }
});

test('a changed file that is binary or over 2 MiB says so in place of its text, and is staged as it is', async (t) => {
  const { service, space, root } = await fixture(t);
  const large = 2 * 1024 * 1024;
  await writeFile(path.join(root, 'tracked.bin'), Buffer.from([0, 1, 2]));
  await writeFile(path.join(root, 'tracked-large.md'), 'small\n');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Binary');
  const binary = /新規のバイナリファイルです/;
  const over = /2 MiB の差分・編集上限を超えています/;
  const files: [name: string, bytes: Buffer, says: RegExp, refused?: boolean][] = [
    ['new.bin', Buffer.from([0, 255, 254, 10, 13]), binary],
    ['not-utf-8.md', Buffer.from([0x83, 0x65, 0x83, 0x58]), binary],
    ['tracked.bin', Buffer.from([0, 9, 9]), /^Binary files .* differ$/m],
    ['at-the-limit.md', Buffer.alloc(large, 'a'), /^\+a{100}/m],
    ['new-large.md', Buffer.alloc(large + 1, 'b'), over, true],
    ['tracked-large.md', Buffer.alloc(large + 1, 'c'), over, true],
  ];
  for (const [name, bytes, says, refused] of files) {
    await writeFile(path.join(root, name), bytes);
    const diff = service.diff(space.scopeId, name, false);
    if (refused) await assert.rejects(diff, says, name);
    else assert.match((await diff).patch, says, name);
  }
  const { version } = await service.status(space.scopeId);
  const names = files.map(([name]) => name);
  await service.stageMany(space.scopeId, names, true, version);
  for (const [name, bytes] of files) {
    const staged = execFileSync('git', ['show', `:${name}`], {
      cwd: root,
      maxBuffer: 2 * large,
    });
    assert.ok(staged.equals(bytes), name);
  }
});

test("a merge's diff in the history is what it brought in, not what was here already", async (t) => {
  const { service, space, root } = await fixture(t);
  git(root, 'switch', '--quiet', '-c', 'theirs');
  await writeFile(path.join(root, 'other.md'), '# Brought in\n');
  git(root, 'commit', '--quiet', '-am', 'Theirs');
  git(root, 'switch', '--quiet', 'main');
  await writeFile(path.join(root, '日本語 note.md'), '# Written here\n');
  git(root, 'commit', '--quiet', '-am', 'Ours');
  git(root, 'merge', '--quiet', '--no-ff', '-m', 'Merge theirs', 'theirs');
  const [merge] = (await service.history(space.scopeId)).commits;
  assert.equal(merge.subject, 'Merge theirs');
  const patch = await service.commitDiff(space.scopeId, merge.oid);
  assert.match(patch, /^-# Other\n\+# Brought in$/m);
  assert.doesNotMatch(patch, /Written here/);
});

test('the diff of a commit or a merge in the history leaves out Contents and a vault inside the vault', async (t) => {
  const { service, files, space, root } = await fixture(t);
  await mkdir(path.join(root, 'Inner'));
  await files.register(path.join(root, 'Inner'), 'Inner', 'team');
  await mkdir(path.join(root, 'contents'));
  git(root, 'switch', '--quiet', '-c', 'theirs');
  // Committed outside irori, which stages neither.
  for (const name of ['other.md', 'contents/drive.md', 'Inner/inner.md'])
    await writeFile(path.join(root, name), `Words of ${name}\n`);
  git(root, 'add', '--force', 'other.md', 'contents', 'Inner');
  git(root, 'commit', '--quiet', '-m', 'All three');
  git(root, 'switch', '--quiet', 'main');
  git(root, 'merge', '--quiet', '--no-ff', '-m', 'Merge all three', 'theirs');
  const { commits } = await service.history(space.scopeId);
  for (const subject of ['Merge all three', 'All three']) {
    const { oid } = commits.find((commit) => commit.subject === subject)!;
    const patch = await service.commitDiff(space.scopeId, oid);
    assert.deepEqual(patch.match(/Words of .*/g), ['Words of other.md'], subject);
    assert.doesNotMatch(patch, /drive\.md|inner\.md/, subject);
  }
});

test('a commit or a merge in the history with no diff to show still says who made it, when and why', async (t) => {
  const { service, files, space, root } = await fixture(t);
  await mkdir(path.join(root, 'Inner'));
  await files.register(path.join(root, 'Inner'), 'Inner', 'team');
  await mkdir(path.join(root, 'contents'));
  const commit = async (subject: string, name?: string) => {
    if (name) await writeFile(path.join(root, name), `Words of ${name}\n`);
    git(root, 'add', '--force', '.');
    git(root, 'commit', '--quiet', '--allow-empty', '-m', subject);
  };
  git(root, 'switch', '--quiet', '-c', 'theirs');
  await commit('Contents alone', 'contents/drive.md');
  await commit('Inner vault alone', 'Inner/inner.md');
  git(root, 'switch', '--quiet', 'main');
  await commit('Nothing at all');
  git(root, 'merge', '--quiet', '--no-ff', '-m', 'Merge of neither', 'theirs');
  const { commits } = await service.history(space.scopeId);
  for (const subject of [
    'Contents alone',
    'Inner vault alone',
    'Nothing at all',
    'Merge of neither',
  ]) {
    const { oid } = commits.find((commit) => commit.subject === subject)!;
    const patch = await service.commitDiff(space.scopeId, oid);
    assert.match(patch, new RegExp(`^commit ${oid}$`, 'm'), subject);
    assert.match(patch, /^Author: +Git fixture <fixture@example\.invalid>$/m, subject);
    assert.match(patch, /^AuthorDate: .*\d{4}/m, subject);
    assert.match(patch, new RegExp(`^ {4}${subject}$`, 'm'), subject);
    assert.doesNotMatch(patch, /^diff |drive\.md|inner\.md/m, subject);
  }
});
