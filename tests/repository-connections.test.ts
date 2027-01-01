import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, mkdir, readdir, readFile, readlink, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RepositoryGit } from '../src/cloud/repositories';
import { GitProcess } from '../src/git/process';
import { CloudService } from '../src/cloud/service';
import { fixture } from './fixtures/cloud';

const run = promisify(execFile);
const url = 'https://github.com/owner/project.git';

/**
 * A vault, and a repository standing for github.com/owner/project: Git reaches it
 * through a global `insteadOf`, while the vault records the GitHub URL.
 */
async function repositoryFixture(t: any) {
  const value = await fixture(t);
  const remotes = path.join(value.base, 'remotes');
  const remote = path.join(remotes, 'owner', 'project.git');
  const work = path.join(value.base, 'author');
  const git = (cwd: string, ...args: string[]) =>
    run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd });
  await mkdir(remote, { recursive: true });
  await git(remote, 'init', '--bare', '--quiet', '--initial-branch=main');
  await mkdir(work);
  await git(work, 'init', '--quiet', '--initial-branch=main');
  await writeFile(path.join(work, 'README.md'), '# Project\n');
  await git(work, 'add', '.');
  await git(work, 'commit', '--quiet', '-m', 'First');
  await git(work, 'remote', 'add', 'origin', remote);
  await git(work, 'push', '--quiet', 'origin', 'main');
  const config = path.join(value.base, 'gitconfig');
  await writeFile(
    config,
    `[url "${pathToFileURL(remotes).href}/"]\n\tinsteadOf = https://github.com/\n` +
      '[protocol "file"]\n\tallow = always\n',
  );
  const before = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = config;
  t.after(() => {
    if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = before;
  });
  value.cloud.repositories = new RepositoryGit(new GitProcess(), ['https', 'ssh', 'file']);
  const clones = path.join(value.base, 'Code');
  await mkdir(clones);
  /** Adds a commit to the repository, as someone else pushing would. */
  async function push(file: string, text: string) {
    await writeFile(path.join(work, file), text);
    await git(work, 'add', '.');
    await git(work, 'commit', '--quiet', '-m', `Change ${file}`);
    await git(work, 'push', '--quiet', 'origin', 'main');
  }
  return { ...value, clones, push, git };
}

test('A GitHub repository is cloned where the person chose and shown read-only in contents', async (t) => {
  const { files, space, cloud, clones } = await repositoryFixture(t);
  const connection = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  assert.equal(connection.provider, 'github');
  assert.equal(connection.access, 'read-only');
  const clone = path.join(clones, 'project');
  assert.equal(await readFile(path.join(clone, 'README.md'), 'utf8'), '# Project\n');
  // The vault records where it comes from, never this device's path.
  const record = await readFile(path.join(space.root, '.irori', 'repositories.json'), 'utf8');
  assert.match(record, /"url": "https:\/\/github.com\/owner\/project.git"/);
  assert(!record.includes(clones));
  await assert.rejects(lstat(path.join(space.root, '.irori', 'local-folders.json')), {
    code: 'ENOENT',
  });
  await cloud.connect(space.scopeId, connection.mountId);
  const entry = path.join(space.root, 'contents', 'project');
  assert.equal(await readlink(entry), clone);
  assert.deepEqual(cloud.localFolders(space.scopeId), [clone]);
  const [listed] = await files.entries(space.scopeId, 'contents');
  assert.equal(listed.repository, true);
  assert.equal(listed.local, true);
  const doc = await files.read(space.scopeId, 'contents/project/README.md');
  assert.equal(doc.readOnly, true);
  // A folder of the repository's name already there is not cloned over.
  await assert.rejects(
    cloud.addRepository({
      scopeId: space.scopeId,
      url,
      folder: clones,
      existing: false,
      contentsRoot: 'contents',
      name: 'again',
    }),
    /already exists|すでにあります/,
  );
});

test('Update (最新にする) moves a clone forward, and changes nothing in one with uncommitted changes', async (t) => {
  const { space, cloud, clones, push } = await repositoryFixture(t);
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  const clone = path.join(clones, 'project');
  assert.deepEqual(await cloud.updateRepository(space.scopeId, mountId), {
    branch: 'main',
    commits: 0,
  });
  await push('README.md', '# Project\n\nNews\n');
  await push('guide.md', '# Guide\n');
  assert.deepEqual(await cloud.updateRepository(space.scopeId, mountId), {
    branch: 'main',
    commits: 2,
  });
  assert.equal(await readFile(path.join(clone, 'guide.md'), 'utf8'), '# Guide\n');
  await push('guide.md', '# Guide\n\nMore\n');
  await writeFile(path.join(clone, 'README.md'), 'Edited here\n');
  await assert.rejects(
    cloud.updateRepository(space.scopeId, mountId),
    /uncommitted|コミットしていない/,
  );
  assert.equal(await readFile(path.join(clone, 'README.md'), 'utf8'), 'Edited here\n');
  assert.equal(await readFile(path.join(clone, 'guide.md'), 'utf8'), '# Guide\n');
});

test('Update (最新にする) leaves a clone where it is, and says why, with no branch, one that tracks nothing or commits of its own, also when the remote has nothing new', async (t) => {
  const { space, cloud, clones, push, git } = await repositoryFixture(t);
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  const clone = path.join(clones, 'project');
  const head = async () => (await git(clone, 'rev-parse', 'HEAD')).stdout.trim();
  const cases: { reason: RegExp; make: string[][]; back: string[][] }[] = [
    {
      reason: /No branch is checked out|ブランチを checkout していない/,
      make: [['checkout', '--quiet', '--detach']],
      back: [['checkout', '--quiet', 'main']],
    },
    {
      reason: /main tracks no remote branch|main に追跡するリモートのブランチがありません/,
      make: [['branch', '--quiet', '--unset-upstream']],
      back: [['branch', '--quiet', '--set-upstream-to', 'origin/main']],
    },
    {
      reason: /main has commits the remote does not|main にリモートにないコミットがある/,
      make: [['commit', '--quiet', '--allow-empty', '-m', 'Mine']],
      back: [['reset', '--quiet', '--hard', 'HEAD~']],
    },
  ];
  for (const news of [false, true]) {
    if (news) await push('guide.md', '# Guide\n');
    for (const { reason, make, back } of cases) {
      const name = `${reason}, ${news ? 'with' : 'without'} news on the remote`;
      for (const args of make) await git(clone, ...args);
      const before = await head();
      await assert.rejects(cloud.updateRepository(space.scopeId, mountId), reason, name);
      assert.equal(await head(), before, name);
      assert.deepEqual(await readdir(clone), ['.git', 'README.md'], name);
      for (const args of back) await git(clone, ...args);
    }
  }
});

test('Update (最新にする) is refused when it would replace a file the clone ignores', async (t) => {
  const { space, cloud, clones, push, git, base } = await repositoryFixture(t);
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  const clone = path.join(clones, 'project');
  const head = async () => (await git(clone, 'rev-parse', 'HEAD')).stdout;
  await writeFile(path.join(clone, '.git', 'info', 'exclude'), 'local*\n');
  for (const [name, mine, theirs, named] of [
    ['the same path', 'local.txt', 'local.txt', /local\.txt$/],
    ['a file where a folder goes', 'local-a', 'local-a/guide.md', /local-a$/],
    ['a folder where a file goes', 'local-b/secret.txt', 'local-b', /local-b\/$/],
  ] as const) {
    const kept = path.join(clone, mine);
    await mkdir(path.dirname(kept), { recursive: true });
    await writeFile(kept, 'Mine\n');
    await mkdir(path.dirname(path.join(base, 'author', theirs)), { recursive: true });
    await push(theirs, 'Theirs\n');
    const before = await head();
    await assert.rejects(cloud.updateRepository(space.scopeId, mountId), named, name);
    assert.equal(await readFile(kept, 'utf8'), 'Mine\n', name);
    assert.equal(await head(), before, name);
    // With it out of the way the clone moves on.
    await rm(path.join(clone, mine.split('/')[0]), { recursive: true });
    await cloud.updateRepository(space.scopeId, mountId);
    assert.equal(await readFile(path.join(clone, theirs), 'utf8'), 'Theirs\n', name);
  }
});

test("A repository's clone switches to another branch, which the vault records for other devices", async (t) => {
  const { space, cloud, clones, git, base } = await repositoryFixture(t);
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  const clone = path.join(clones, 'project');
  // Someone pushes a branch with a guide main lacks.
  const work = path.join(base, 'author');
  await git(work, 'checkout', '--quiet', '-b', 'docs/v2');
  await writeFile(path.join(work, 'guide.md'), '# Guide v2\n');
  await git(work, 'add', '.');
  await git(work, 'commit', '--quiet', '-m', 'Guide v2');
  await git(work, 'push', '--quiet', 'origin', 'docs/v2');
  assert.deepEqual(await cloud.repositoryBranches(space.scopeId, mountId), {
    current: 'main',
    local: ['main'],
    remote: ['docs/v2'],
  });
  await cloud.switchRepositoryBranch(space.scopeId, mountId, 'docs/v2');
  assert.equal(await readFile(path.join(clone, 'guide.md'), 'utf8'), '# Guide v2\n');
  const branch = (await git(clone, 'branch', '--show-current')).stdout.trim();
  assert.equal(branch, 'docs/v2');
  const [connection] = await cloud.connections(space.scopeId);
  assert.equal(connection.provider === 'github' && connection.branch, 'docs/v2');
  // Back to a branch it has, then nothing moves over its own changes.
  await cloud.switchRepositoryBranch(space.scopeId, mountId, 'main');
  await assert.rejects(readFile(path.join(clone, 'guide.md')), { code: 'ENOENT' });
  await writeFile(path.join(clone, 'README.md'), 'Edited here\n');
  await assert.rejects(
    cloud.switchRepositoryBranch(space.scopeId, mountId, 'docs/v2'),
    /uncommitted|コミットしていない/,
  );
  assert.equal((await git(clone, 'branch', '--show-current')).stdout.trim(), 'main');
  await assert.rejects(
    cloud.switchRepositoryBranch(space.scopeId, mountId, '--orphan'),
    /branch name|ブランチ名/,
  );
});

test("Switching a clone's branch is refused when the branch would replace a file Git does not track there", async (t) => {
  const { space, cloud, clones, git, base } = await repositoryFixture(t);
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  const clone = path.join(clones, 'project');
  await writeFile(path.join(clone, '.git', 'info', 'exclude'), 'ignored.txt\n');
  const record = path.join(space.root, '.irori', 'repositories.json');
  const recorded = await readFile(record, 'utf8');
  const work = path.join(base, 'author');
  for (const name of ['ignored', 'untracked']) {
    const file = `${name}.txt`;
    await git(work, 'checkout', '--quiet', '-b', `with-${name}`, 'main');
    await writeFile(path.join(work, file), 'Theirs\n');
    await git(work, 'add', '.');
    await git(work, 'commit', '--quiet', '-m', `Track ${file}`);
    await git(work, 'push', '--quiet', 'origin', `with-${name}`);
    await writeFile(path.join(clone, file), 'Mine\n');
    // The refusal names the file.
    await assert.rejects(
      cloud.switchRepositoryBranch(space.scopeId, mountId, `with-${name}`),
      new RegExp(`\\b${name}\\.txt`),
    );
    assert.equal(await readFile(path.join(clone, file), 'utf8'), 'Mine\n', name);
    assert.equal((await git(clone, 'branch', '--show-current')).stdout.trim(), 'main', name);
    assert.equal(await readFile(record, 'utf8'), recorded, name);
  }
});

test('With the remote out of reach the branches offered are those last fetched, and the list says so', async (t) => {
  const { space, cloud, clones, git, base } = await repositoryFixture(t);
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  const work = path.join(base, 'author');
  await git(work, 'push', '--quiet', 'origin', 'main:docs');
  await cloud.updateRepository(space.scopeId, mountId);
  // Pushed since: only the remote could tell of it.
  await git(work, 'push', '--quiet', 'origin', 'main:later');
  const branches = { current: 'main', local: ['main'] };
  assert.deepEqual(await cloud.repositoryBranches(space.scopeId, mountId), {
    ...branches,
    remote: ['docs', 'later'],
  });
  await rename(path.join(base, 'remotes'), path.join(base, 'remotes-away'));
  const { notice, ...offered } = await cloud.repositoryBranches(space.scopeId, mountId);
  assert.deepEqual(offered, { ...branches, remote: ['docs'] });
  assert.match(notice!, /前回取得した|as last fetched/);
});

test('Another device clones the recorded repository on the recorded branch, or uses its own clone of it', async (t) => {
  const { files, space, cloud, clones, git, base } = await repositoryFixture(t);
  const work = path.join(base, 'author');
  await git(work, 'checkout', '--quiet', '-b', 'docs/v2');
  await writeFile(path.join(work, 'guide.md'), '# Guide v2\n');
  await git(work, 'add', '.');
  await git(work, 'commit', '--quiet', '-m', 'Guide v2');
  await git(work, 'push', '--quiet', 'origin', 'docs/v2');
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    branch: 'docs/v2',
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  // On a device without a clone, the record alone is there.
  await rm(path.join(files.dataDir, 'local-bindings', `${space.scopeId}-${mountId}.json`));
  let [connection] = await cloud.connections(space.scopeId);
  assert.equal(connection.state, 'unconfigured');
  const elsewhere = path.join(base, 'Elsewhere');
  await mkdir(elsewhere);
  await cloud.cloneRepository(space.scopeId, mountId, elsewhere);
  await cloud.connect(space.scopeId, mountId);
  [connection] = await cloud.connections(space.scopeId);
  assert.equal(connection.state, 'mounted');
  assert.equal(
    await readlink(path.join(space.root, 'contents', 'project')),
    path.join(elsewhere, 'project'),
  );
  const checkedOut = await git(path.join(elsewhere, 'project'), 'branch', '--show-current');
  assert.equal(checkedOut.stdout.trim(), 'docs/v2');
  assert.equal((await files.read(space.scopeId, 'contents/project/guide.md')).text, '# Guide v2\n');
  await cloud.disconnect(space.scopeId, mountId);
  // A folder that is not a clone of it is refused; the person's own clone is taken.
  const other = path.join(base, 'Other');
  await mkdir(other);
  await git(other, 'init', '--quiet');
  await git(other, 'remote', 'add', 'origin', 'https://github.com/owner/other.git');
  await assert.rejects(
    cloud.bindLocal(space.scopeId, mountId, other),
    /not a clone of owner\/project|owner\/project のクローンではありません/,
  );
  await assert.rejects(
    cloud.bindLocal(space.scopeId, mountId, path.join(clones, 'project', '.git')),
    /not a clone|クローンではありません/,
  );
  await cloud.bindLocal(space.scopeId, mountId, path.join(clones, 'project'));
  await cloud.connect(space.scopeId, mountId);
  assert.equal(
    await readlink(path.join(space.root, 'contents', 'project')),
    path.join(clones, 'project'),
  );
});

test('An existing clone is registered without cloning, and a non-GitHub URL is refused', async (t) => {
  const { space, cloud, clones, base } = await repositoryFixture(t);
  const clone = path.join(base, 'Mine');
  await run('git', ['clone', '--quiet', url, clone]);
  const connection = await cloud.addRepository({
    scopeId: space.scopeId,
    url: 'git@github.com:owner/project.git',
    folder: clone,
    existing: true,
    contentsRoot: 'contents',
    name: 'mine',
    access: 'read-write',
  });
  assert.equal(connection.folderName, 'Mine');
  assert.equal(connection.access, 'read-write');
  await assert.rejects(
    cloud.addRepository({
      scopeId: space.scopeId,
      url: 'https://gitlab.com/owner/project.git',
      folder: clones,
      existing: false,
      contentsRoot: 'contents',
      name: 'gitlab',
    }),
    /GitHub/,
  );
  // A clone inside a vault is refused, as any connected folder is.
  await assert.rejects(
    cloud.addRepository({
      scopeId: space.scopeId,
      url,
      folder: space.root,
      existing: false,
      contentsRoot: 'contents',
      name: 'inside',
    }),
    /overlaps|重なる/,
  );
});

test('A link left where a repository shows: one leading nowhere gives way, one to a folder is named before cloning', async (t) => {
  const { files, space, cloud, clones, base, trash } = await repositoryFixture(t);
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  await cloud.connect(space.scopeId, mountId);
  const entry = path.join(space.root, 'contents', 'project');
  // irori stops without disconnecting, and this device no longer knows the clone.
  const fresh = new CloudService(files, trash);
  fresh.repositories = cloud.repositories;
  files.cloud = fresh;
  await rm(path.join(files.dataDir, 'local-bindings', `${space.scopeId}-${mountId}.json`));
  assert.equal((await fresh.connections(space.scopeId))[0].state, 'unconfigured');
  // The link still leads to the clone: 取得 names it before cloning anything.
  const elsewhere = path.join(base, 'Elsewhere');
  await mkdir(elsewhere);
  await assert.rejects(
    fresh.cloneRepository(space.scopeId, mountId, elsewhere),
    /project へのリンクがあります|is a link to .*project/,
  );
  assert.deepEqual(await readdir(elsewhere), []);
  // Choosing that clone uses the link as it is.
  await fresh.bindLocal(space.scopeId, mountId, path.join(clones, 'project'));
  await fresh.connect(space.scopeId, mountId);
  assert.equal(await readlink(entry), path.join(clones, 'project'));
  // Stopped again, and the clone is gone: the link leads nowhere and gives way.
  const again = new CloudService(files, trash);
  again.repositories = cloud.repositories;
  files.cloud = again;
  await rm(path.join(files.dataDir, 'local-bindings', `${space.scopeId}-${mountId}.json`));
  await rm(path.join(clones, 'project'), { recursive: true, force: true });
  await again.cloneRepository(space.scopeId, mountId, elsewhere);
  await again.connect(space.scopeId, mountId);
  assert.equal(await readlink(entry), path.join(elsewhere, 'project'));
  // A folder of the person's at that place is never removed.
  await again.disconnect(space.scopeId, mountId);
  await mkdir(entry);
  await writeFile(path.join(entry, 'mine.md'), '# Mine\n');
  await assert.rejects(again.connect(space.scopeId, mountId), /同じ名前|same name/);
  assert.equal(await readFile(path.join(entry, 'mine.md'), 'utf8'), '# Mine\n');
});

test('A clone that failed leaves no record, and its folder only where files were left in it', async (t) => {
  const { space, cloud, clones } = await repositoryFixture(t);
  const add = (branch?: string) =>
    cloud.addRepository({
      scopeId: space.scopeId,
      url,
      ...(branch && { branch }),
      folder: clones,
      existing: false,
      contentsRoot: 'contents',
      name: 'project',
    });
  await assert.rejects(add('nowhere'), /Remote branch nowhere not found/);
  assert.deepEqual(await readdir(clones), []);
  assert.deepEqual(await cloud.connections(space.scopeId), []);
  // One that ends with files in the folder: they may be the person's, and are kept.
  const git = cloud.repositories!;
  const clone = git.clone.bind(git);
  git.clone = async (_url, _branch, destination) => {
    await writeFile(path.join(destination, 'partial'), 'kept\n');
    throw Error('The connection was lost');
  };
  await assert.rejects(add(), /The connection was lost/);
  assert.equal(await readFile(path.join(clones, 'project', 'partial'), 'utf8'), 'kept\n');
  assert.deepEqual(await cloud.connections(space.scopeId), []);
  // The name is free in the vault all along, and the folder once those files are gone.
  git.clone = clone;
  await rm(path.join(clones, 'project'), { recursive: true });
  assert.equal((await add()).name, 'project');
  assert.deepEqual(await readdir(path.join(clones, 'project')), ['.git', 'README.md']);
});

test('What the vault recorded while a repository was cloned stays, and a name taken meanwhile is not taken twice', async (t) => {
  const { files, space, cloud, clones, base } = await repositoryFixture(t);
  const { scopeId } = space;
  /** Git whose clone takes as long as something else the person does meanwhile. */
  class SlowClone extends RepositoryGit {
    meanwhile = async () => {};
    override async clone(...input: Parameters<RepositoryGit['clone']>) {
      await super.clone(...input);
      await this.meanwhile();
    }
  }
  const git = new SlowClone(new GitProcess(), ['https', 'ssh', 'file']);
  cloud.repositories = git;
  const own = path.join(base, 'Mine');
  await run('git', ['clone', '--quiet', url, own]);
  const add = (name: string, folder = clones, existing = false) =>
    cloud.addRepository({ scopeId, url, folder, existing, contentsRoot: 'contents', name });
  const recorded = async () => {
    const file = path.join(space.root, '.irori', 'repositories.json');
    return JSON.parse(await readFile(file, 'utf8')).map((item: { name: string }) => item.name);
  };
  git.meanwhile = async () => void (await add('mine', own, true));
  await add('project');
  assert.deepEqual(await recorded(), ['mine', 'project']);

  const elsewhere = path.join(base, 'Elsewhere');
  const papers = path.join(base, 'Papers');
  for (const folder of [elsewhere, papers]) await mkdir(folder);
  git.meanwhile = async () =>
    void (await cloud.addLocal({ scopeId, path: papers, contentsRoot: 'contents', name: 'guide' }));
  await assert.rejects(add('guide', elsewhere), /同じ名前の接続先|same name/);
  assert.deepEqual(await recorded(), ['mine', 'project']);
  assert.deepEqual(
    (await cloud.connections(scopeId)).map((item) => [item.name, item.provider]).sort(),
    [
      ['guide', 'local'],
      ['mine', 'github'],
      ['project', 'github'],
    ],
  );
  // Nothing on this device leads to the clone that was not registered.
  assert.equal((await readdir(path.join(files.dataDir, 'local-bindings'))).length, 3);
});

test('A clone whose origin is now another repository is neither updated nor switched', async (t) => {
  const { space, cloud, clones, git, base } = await repositoryFixture(t);
  const { mountId } = await cloud.addRepository({
    scopeId: space.scopeId,
    url,
    folder: clones,
    existing: false,
    contentsRoot: 'contents',
    name: 'project',
  });
  const clone = path.join(clones, 'project');
  // The other repository goes on from the same commit, so Git itself would take it in.
  const author = path.join(base, 'author');
  const other = path.join(base, 'remotes', 'owner', 'other.git');
  await writeFile(path.join(author, 'README.md'), '# Another project\n');
  await git(author, 'commit', '--quiet', '-am', 'Another');
  await git(author, 'branch', 'docs');
  await git(base, 'clone', '--quiet', '--bare', author, other);
  await git(clone, 'remote', 'set-url', 'origin', 'https://github.com/owner/other.git');
  const state = async () => [
    (await git(clone, 'rev-parse', 'HEAD')).stdout,
    (await git(clone, 'for-each-ref')).stdout,
    await readFile(path.join(clone, 'README.md'), 'utf8'),
  ];
  const before = await state();
  const refused = /not a clone of owner\/project|owner\/project のクローンではありません/;
  await assert.rejects(cloud.updateRepository(space.scopeId, mountId), refused);
  await assert.rejects(cloud.switchRepositoryBranch(space.scopeId, mountId, 'docs'), refused);
  assert.deepEqual(await state(), before);
  const [connection] = await cloud.connections(space.scopeId);
  assert.equal(connection.provider === 'github' && connection.branch, undefined);
});

test('Only HTTPS and SSH reach a repository, whatever its address is rewritten to', async (t) => {
  const { space, cloud, clones, push, git, base } = await repositoryFixture(t);
  const add = (name: string, folder: string) =>
    cloud.addRepository({
      scopeId: space.scopeId,
      url,
      folder,
      existing: false,
      contentsRoot: 'contents',
      name,
    });
  const { mountId } = await add('project', clones);
  await push('guide.md', '# Guide\n');
  // As the app runs it, with Git's own rules for which transports an address may name.
  cloud.repositories = new RepositoryGit();
  const config = process.env.GIT_CONFIG_GLOBAL!;
  const text = await readFile(config, 'utf8');
  await writeFile(config, text.slice(0, text.indexOf('[protocol')));
  const clone = path.join(clones, 'project');
  const head = async () => (await git(clone, 'rev-parse', 'HEAD', 'origin/main')).stdout;
  const before = await head();
  const refused = /transport 'file' not allowed/;
  await assert.rejects(cloud.updateRepository(space.scopeId, mountId), refused);
  assert.equal(await head(), before);
  const elsewhere = path.join(base, 'Elsewhere');
  await mkdir(elsewhere);
  await assert.rejects(add('again', elsewhere), refused);
  assert.deepEqual(await readdir(elsewhere), []);
  assert.deepEqual(
    (await cloud.connections(space.scopeId)).map((item) => item.name),
    ['project'],
  );
});
