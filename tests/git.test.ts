import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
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
import { GitService } from '../src/git/service';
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

test('stale diff and commit reviews are rejected; operations cannot overlap agents or saves', async (t) => {
  const { service, space, root, files } = await fixture(t);
  await writeFile(path.join(root, 'other.md'), 'First change\n');
  const diff = await service.diff(space.scopeId, 'other.md', false);
  await writeFile(path.join(root, 'other.md'), 'Second change\n');
  await assert.rejects(service.stage(space.scopeId, 'other.md', true, diff.version), /確認後/);
  await stage(service, space.scopeId, 'other.md');
  const state = await service.status(space.scopeId);
  await writeFile(path.join(root, '日本語 note.md'), 'Unexpected extra\n');
  git(root, 'add', '日本語 note.md');
  await assert.rejects(service.commit(space.scopeId, 'Stale review', state.version), /確認後/);
  const locked = new GitService(files, () => false);
  await assert.rejects(locked.commit(space.scopeId, 'Busy', state.version), /完了後/);
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Initial notes');
});

test('A run in a vault holds only the Git operations that change its files', async (t) => {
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
});

test('Git protects contents, nested scopes, aliases and pre-staged foreign files', async (t) => {
  const { service, space, root, files, base } = await fixture(t);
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
  assert.ok(status.changes.find((c) => c.path === 'contents/private.md')?.blocked);
  assert.ok(status.changes.find((c) => c.path === 'alias')?.blocked);
  assert.ok(!status.changes.some((c) => c.path.includes('team-only')));
  await assert.rejects(service.commit(space.scopeId, 'Wrong scope', status.version), /クラウド/);
  const diff = await service.diff(space.scopeId, 'contents/private.md', true);
  status = await service.stage(space.scopeId, 'contents/private.md', false, diff.version);
  assert.ok(!status.changes.some((c) => c.path.startsWith('contents/')));
  assert.equal(await readFile(path.join(root, 'contents/private.md'), 'utf8'), 'Cloud bytes');
  await assert.rejects(service.diff(space.scopeId, '../device/spaces.json', false));
});

test('A vault’s own files in Contents are committed; its contents folder still is not', async (t) => {
  const { service, space, root, files } = await fixture(t);
  // A workspace for code: Schema and Contents, its own files Contents (ADR 071).
  await files.update(space.scopeId, { layers: ['contents'] });
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'src/app.ts'), 'export const app = 1;\n');
  await mkdir(path.join(root, 'contents'));
  await writeFile(path.join(root, 'contents/private.md'), 'Cloud bytes');
  git(root, 'add', '-f', 'contents/private.md');
  let status = await service.status(space.scopeId);
  assert.equal(status.changes.find((c) => c.path === 'src/app.ts')?.blocked, undefined);
  assert.ok(status.changes.find((c) => c.path === 'contents/private.md')?.blocked);
  const diff = await service.diff(space.scopeId, 'contents/private.md', true);
  await service.stage(space.scopeId, 'contents/private.md', false, diff.version);
  await stage(service, space.scopeId, 'src/app.ts');
  status = await service.status(space.scopeId);
  status = await service.commit(space.scopeId, 'Add the app', status.version);
  assert.ok(!status.changes.some((c) => c.path === 'src/app.ts'));
  assert.match(
    git(root, 'show', '--stat', '--format=%s', 'HEAD'),
    /Add the app[\s\S]*src\/app\.ts/,
  );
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

test('receive refuses dirty work and incoming changes to cloud contents or scope identity', async (t) => {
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

test('a pulled scope declaration that keeps the identity is taken in; any other is refused', async (t) => {
  const { service, space, root, peer, files } = await remoteFixture(t);
  const peerMeta = path.join(peer, '.irori/scope.json');
  const original = JSON.parse(await readFile(peerMeta, 'utf8'));
  const publish = async (declaration: unknown, message: string) => {
    if (declaration === undefined) git(peer, 'rm', '-q', '.irori/scope.json');
    else {
      await writeFile(peerMeta, JSON.stringify(declaration, null, 2) + '\n');
      git(peer, 'add', '.irori/scope.json');
    }
    git(peer, 'commit', '-m', message);
    git(peer, 'push', '-f', 'origin', 'main');
  };
  const head = git(root, 'rev-parse', 'HEAD');
  const refuse = async (declaration: unknown, message: string) => {
    await publish(declaration, message);
    await assert.rejects(
      service.sync(space.scopeId, 'pull', (await service.status(space.scopeId)).version),
      /スペース定義/,
      message,
    );
    assert.equal(git(root, 'rev-parse', 'HEAD'), head, message);
    assert.equal(files.get(space.scopeId).knowledge, undefined, message);
    git(peer, 'reset', '-q', '--hard', 'HEAD~1');
    git(peer, 'push', '-f', 'origin', 'main');
  };
  await refuse({ ...original, scopeId: '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' }, 'New identity');
  await refuse(undefined, 'Removed declaration');
  await refuse({ ...original, knowledge: 'schema' }, 'Reserved folder name');
  await refuse({ ...original, knowledge: 'contents' }, 'Overlapping layers');
  await refuse({ ...original, contents: ['.hidden'] }, 'Hidden contents folder');
  await refuse({ ...original, schemaVersion: 2 }, 'Unknown schema');

  // A rename and new names from another device arrive with the pull and apply at once.
  const renamed = { ...original, knowledge: '知識', labels: { Knowledge_Base: 'ナレッジ' } };
  await publish(renamed, 'Rename the knowledge folder');
  const status = await service.sync(
    space.scopeId,
    'pull',
    (await service.status(space.scopeId)).version,
  );
  assert.equal(status.behind, 0);
  assert.deepEqual(
    JSON.parse(await readFile(path.join(root, '.irori/scope.json'), 'utf8')),
    renamed,
  );
  assert.equal(files.get(space.scopeId).knowledge, '知識');
  assert.deepEqual(files.get(space.scopeId).labels, { Knowledge_Base: 'ナレッジ' });

  // Both sides changed it: refused, whatever the incoming file says.
  await files.update(space.scopeId, { name: 'Local name' });
  git(root, 'add', '.irori/scope.json');
  git(root, 'commit', '-m', 'Local name');
  const local = git(root, 'rev-parse', 'HEAD');
  await publish({ ...renamed, name: 'Peer name' }, 'Peer name');
  await assert.rejects(
    service.sync(space.scopeId, 'merge', (await service.status(space.scopeId)).version),
    /スペース定義/,
  );
  assert.equal(git(root, 'rev-parse', 'HEAD'), local);
  assert.equal(files.get(space.scopeId).name, 'Local name');
});

test('clone validates URLs, reserved destinations and credentials without network side effects', async (t) => {
  const { service, base, root } = await fixture(t);
  for (const url of [
    'https://token@github.com/org/repo.git',
    'https://github.com/org/repo.git?token=secret',
    '--upload-pack=touch',
    'file:///private/repo',
    'https://example.com/org/repo.git',
  ]) {
    await assert.rejects(service.clone({ url, parent: base, name: 'new' }), /URL/);
  }
  await assert.rejects(
    service.clone({ url: 'https://github.com/org/repo.git', parent: base, name: 'KB' }),
    /同じ名前/,
  );
  await assert.rejects(
    service.clone({ url: 'https://github.com/org/repo.git', parent: root, name: 'nested' }),
    /スペースの内側/,
  );
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Initial notes');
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

  assert.deepEqual(await service.branches(id), {
    current: 'main',
    local: ['feature', 'main'],
    remote: ['before-irori', 'drafts/2026'],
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
  await assert.rejects(
    service.switchBranch(id, 'before-irori', (await service.status(id)).version),
    /scope\.json/,
  );
  assert.equal(git(root, 'branch', '--show-current'), 'drafts/2026');
  await assert.rejects(
    service.switchBranch(id, 'main..feature', (await service.status(id)).version),
    /ブランチ名|branch name/,
  );
  await assert.rejects(service.switchBranch(id, 'nowhere', (await service.status(id)).version));
  assert.equal(git(root, 'branch', '--show-current'), 'drafts/2026');
  state = await service.switchBranch(id, 'main', (await service.status(id)).version);
  assert.equal(state.branch, 'main');
  await assert.rejects(readFile(path.join(root, 'draft.md')), { code: 'ENOENT' });

  // Without the remote, its branches are those last fetched (the refused one was), and the list says so.
  git(root, 'remote', 'set-url', 'origin', path.join(remote, 'gone'));
  const offline = await service.branches(id);
  assert.deepEqual(offline.local, ['drafts/2026', 'feature', 'main']);
  assert.deepEqual(offline.remote, ['before-irori']);
  assert.match(offline.notice!, /前回取得|last fetched/);
});

test('duplicate commits serialize, native hook rejection preserves the index, and diagnostics omit credentials', async (t) => {
  const { service, space, root } = await fixture(t);
  await writeFile(path.join(root, 'other.md'), 'Reviewed bytes\n');
  await stage(service, space.scopeId, 'other.md');
  const hook = path.join(root, '.git/hooks/pre-commit');
  await writeFile(
    hook,
    '#!/bin/sh\nprintf "https://synthetic-secret@github.com/fixture/private\\n" >&2\nexit 1\n',
  );
  await chmod(hook, 0o700);
  const before = git(root, 'write-tree');
  await assert.rejects(
    service.commit(
      space.scopeId,
      'Blocked by native hook',
      (await service.status(space.scopeId)).version,
    ),
    (error: Error) => {
      assert.doesNotMatch(error.message, /synthetic-secret/);
      return true;
    },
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

test('an initial staged file can be unselected after further editing without deleting work', async (t) => {
  const { service, space, root } = await fixture(t, false);
  await stage(service, space.scopeId, 'other.md');
  await writeFile(path.join(root, 'other.md'), 'Keep latest work\n');
  const diff = await service.diff(space.scopeId, 'other.md', true);
  await service.stage(space.scopeId, 'other.md', false, diff.version);
  assert.equal(git(root, 'ls-files', '--', 'other.md'), '');
  assert.equal(await readFile(path.join(root, 'other.md'), 'utf8'), 'Keep latest work\n');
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

test('Bulk staging uses exact path lists, preserves unselected partial staging, and unstages without changing bytes', async (t) => {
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
});

test('past 4,000 changes the status lists staged files first, counts the rest and still commits', async (t) => {
  const { service, space, root } = await fixture(t);
  const id = space.scopeId;
  await mkdir(path.join(root, 'bulk'));
  for (let i = 0; i < 4005; i++)
    await writeFile(path.join(root, 'bulk', `${String(i).padStart(4, '0')}.md`), `${i}\n`);
  await writeFile(path.join(root, 'other.md'), 'staged elsewhere\n');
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
    ['3999', '4000', '4001', '4002', '4003', '4004'].map((n) => `bulk/${n}.md`),
  );
  assert.equal(git(root, 'show', 'HEAD:other.md'), 'staged elsewhere');

  // A staged file the list leaves out is still checked before a commit.
  for (let i = 0; i < 4000; i++)
    await writeFile(path.join(root, 'bulk', `more ${String(i).padStart(4, '0')}.md`), `${i}\n`);
  await symlink('other.md', path.join(root, 'zz link.md'));
  git(root, 'add', '-A');
  const large = await service.status(id);
  assert.equal(large.omitted, 7);
  assert.ok(!large.changes.some((c) => c.path === 'zz link.md'));
  await assert.rejects(
    service.commit(id, 'Includes a link', large.version),
    /zz link\.md: .*(リンク|link)/,
  );
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'First part of a large import');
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
