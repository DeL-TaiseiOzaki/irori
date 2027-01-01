import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { GitProcess } from '../src/git/process';
import { GitService } from '../src/git/service';
import { refusedField, submoduleFolderProblem, type GitTarget } from '../src/domain/git';
import { hostArguments } from '../src/domain/host-requests';

function git(root: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

/** Bare repositories directly in `base` stand in for GitHub, fetched over `file`. */
async function device(t: any, base: string, name: string, process?: GitProcess) {
  const files = new FileService(path.join(base, name));
  await files.init();
  const service = new GitService(files, undefined, undefined, process, undefined, {
    accepts: (url: string) => path.dirname(url) === base && url.endsWith('.git'),
    protocols: ['file'],
  });
  t.after(() => service.close());
  return { files, service };
}

async function fixture(t: any) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori submodule 日本語 '));
  // One author for every repository the test makes, instead of settings in each.
  const config = path.join(base, 'gitconfig');
  await writeFile(
    config,
    '[user]\n\tname = Git fixture\n\temail = fixture@example.invalid\n[commit]\n\tgpgsign = false\n',
  );
  const previous = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = config;
  t.after(async () => {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previous;
    await rm(base, { recursive: true, force: true });
  });
  // The repository that becomes a submodule, with one note on `main`.
  const library = path.join(base, 'library.git'),
    seed = path.join(base, 'seed');
  git(base, 'init', '--bare', '--initial-branch=main', library);
  git(base, 'clone', library, seed);
  await writeFile(path.join(seed, 'doc.md'), '# Library\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-m', 'Library note');
  git(seed, 'push', 'origin', 'HEAD:main');
  // The vault, with a remote of its own.
  const vault = path.join(base, 'vault.git'),
    root = path.join(base, 'KB');
  git(base, 'init', '--bare', '--initial-branch=main', vault);
  await mkdir(root);
  git(root, 'init', '-b', 'main');
  const a = await device(t, base, 'device-a');
  const space = await a.files.register(root, 'Main', 'personal');
  await writeFile(path.join(root, 'index.md'), '# Main\n');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Main vault');
  git(root, 'remote', 'add', 'origin', vault);
  git(root, 'push', '-u', 'origin', 'main');
  return { base, library, vault, root, space, ...a };
}

/** Device B: a plain clone of the vault, registered on a device of its own. */
async function peer(t: any, f: Awaited<ReturnType<typeof fixture>>) {
  const root = path.join(f.base, 'peer');
  git(f.base, 'clone', f.vault, root);
  const b = await device(t, f.base, 'device-b');
  await b.files.register(root, 'Main', 'personal');
  return { root, ...b };
}

async function commitAll(service: GitService, target: GitTarget, message: string) {
  let state = await service.status(target);
  const paths = state.changes.filter((c) => c.worktree !== ' ').map((c) => c.path);
  if (paths.length) state = await service.stageMany(target, paths, true, state.version);
  return service.commit(target, message, state.version);
}
async function push(service: GitService, target: GitTarget) {
  return service.sync(target, 'push', (await service.status(target)).version);
}

test('a submodule is cloned into the vault, edited, committed and pushed in its own repository', async (t) => {
  const { service, space, root, library, base } = await fixture(t);
  const id = space.scopeId;
  const added = await service.addSubmodule(id, { url: library, path: 'projects/library' });
  assert.deepEqual(
    added.submodules.map(({ path, initialized, branch, changed }) => ({
      path,
      initialized,
      branch,
      changed,
    })),
    [{ path: 'projects/library', initialized: true, branch: 'main', changed: false }],
  );
  // The vault stages the submodule and its declaration, ready to commit.
  let main = await service.status(id);
  assert.deepEqual(main.changes.map((c) => [c.path, c.index, c.blocked]).sort(), [
    ['.gitmodules', 'A', undefined],
    ['projects/library', 'A', undefined],
  ]);
  await service.commit(id, 'Add the library', main.version);
  const sub = { scopeId: id, repository: 'projects/library' };
  await writeFile(path.join(root, 'projects/library/doc.md'), '# Library\n\nEdited here\n');
  // The edit is the submodule's; the vault does not list the file.
  assert.deepEqual((await service.status(id)).changes, []);
  let state = await service.status(sub);
  assert.equal(state.branch, 'main');
  assert.deepEqual(
    state.changes.map((c) => c.path),
    ['doc.md'],
  );
  assert.match((await service.diff(sub, 'doc.md', false)).patch, /Edited here/);
  await commitAll(service, sub, 'Edit the library');
  state = await push(service, sub);
  assert.equal(state.ahead, 0);
  assert.equal(
    git(base, `--git-dir=${library}`, 'log', '-1', '--format=%s', 'main'),
    'Edit the library',
  );
  // The vault now records a newer commit of the submodule, which it commits and pushes.
  main = await service.status(id);
  assert.deepEqual(
    main.changes.map((c) => [c.path, c.worktree, c.blocked]),
    [['projects/library', 'M', undefined]],
  );
  assert.match((await service.diff(id, 'projects/library', false)).patch, /Edit the library/);
  await commitAll(service, id, 'Move the library');
  main = await push(service, id);
  assert.equal(main.ahead, 0);
  assert.deepEqual(main.changes, []);
  // History is the submodule's own.
  assert.deepEqual(
    (await service.history(sub)).commits.map((c) => c.subject),
    ['Edit the library', 'Library note'],
  );
});

test('another device fetches the submodule on its branch; a pull moves it along, or leaves it where it cannot and says so', async (t) => {
  const f = await fixture(t);
  const id = f.space.scopeId;
  // Device A works with Git itself: what irori does there has its own test above.
  git(f.root, 'submodule', 'add', '--', f.library, 'library');
  git(f.root, 'commit', '-m', 'Add the library');
  git(f.root, 'push', 'origin', 'main');
  const b = await peer(t, f);
  let listed = await b.service.submodules(id);
  assert.deepEqual(
    listed.submodules.map((m) => [m.path, m.initialized]),
    [['library', false]],
  );
  assert.equal((await b.service.status({ scopeId: id, repository: 'library' })).available, false);
  listed = await b.service.initSubmodules(id, 'library');
  assert.equal(listed.notice, undefined);
  assert.deepEqual(
    listed.submodules.map((m) => [m.path, m.initialized, m.branch]),
    [['library', true, 'main']],
  );
  assert.equal(await readFile(path.join(b.root, 'library/doc.md'), 'utf8'), '# Library\n');
  assert.deepEqual((await b.service.status(id)).changes, []);
  // Nothing is left to fetch.
  assert.deepEqual(await b.service.initSubmodules(id), listed);
  /** Device A moves the submodule and records that in the vault. */
  const move = async (line: string) => {
    await writeFile(path.join(f.root, 'library/doc.md'), `# Library\n\n${line}\n`);
    for (const repository of [path.join(f.root, 'library'), f.root]) {
      git(repository, 'commit', '-a', '-m', line);
      git(repository, 'push', 'origin', 'main');
    }
  };
  await move('From device A');
  // Device B's pull of the vault fetches the submodule's commit and moves it there.
  let main = await b.service.sync(id, 'pull', (await b.service.status(id)).version);
  assert.equal(main.notice, undefined);
  assert.deepEqual(main.changes, []);
  assert.match(await readFile(path.join(b.root, 'library/doc.md'), 'utf8'), /From device A/);
  const state = await b.service.status({ scopeId: id, repository: 'library' });
  assert.equal(state.branch, 'main');
  assert.deepEqual(state.changes, []);

  const library = path.join(b.root, 'library');
  const seen = async () => [
    git(library, 'rev-parse', 'HEAD'),
    git(library, 'rev-parse', '--abbrev-ref', 'HEAD'),
    await readFile(path.join(library, 'doc.md'), 'utf8'),
    await readFile(path.join(library, 'local.md'), 'utf8').catch(() => 'none'),
  ];
  const edit = () => writeFile(path.join(library, 'doc.md'), '# Library\n\nUnfinished on B\n');
  for (const [name, prepare, record] of [
    ['uncommitted edits', edit, () => move('From device A again')],
    [
      'no branch',
      async () => void git(library, 'checkout', '-q', '--detach'),
      () => move('From device A once more'),
    ],
    [
      'the recorded commit does not follow its own',
      async () => {},
      async () => {
        git(path.join(f.root, 'library'), 'reset', '-q', '--hard', 'HEAD~1');
        git(path.join(f.root, 'library'), 'commit', '--allow-empty', '-m', 'Another line');
        git(path.join(f.root, 'library'), 'push', '-f', 'origin', 'main');
        git(f.root, 'commit', '-am', 'Another line');
        git(f.root, 'push', 'origin', 'main');
      },
    ],
    [
      'the recorded commit adds a file it ignores',
      async () => {
        const info = git(library, 'rev-parse', '--path-format=absolute', '--git-path', 'info');
        await writeFile(path.join(info, 'exclude'), 'local.md\n');
        await writeFile(path.join(library, 'local.md'), 'Only on this computer\n');
      },
      async () => {
        await writeFile(path.join(f.root, 'library/local.md'), 'From device A\n');
        git(path.join(f.root, 'library'), 'add', 'local.md');
        await move('With local.md');
      },
    ],
  ] as const) {
    await prepare();
    const before = await seen();
    await record();
    main = await b.service.sync(id, 'pull', (await b.service.status(id)).version);
    assert.match(main.notice ?? '', /library/, name);
    assert.deepEqual(await seen(), before, name);
    // The vault shows that its submodule is not on the recorded commit.
    assert.deepEqual(
      main.changes.map((c) => c.path),
      ['library'],
      name,
    );
    if (name === 'the recorded commit adds a file it ignores') {
      // The pull the notice advises names the file.
      const sub = { scopeId: id, repository: 'library' };
      await assert.rejects(
        b.service.sync(sub, 'pull', (await b.service.status(sub)).version),
        /\blocal\.md/,
      );
      assert.deepEqual(await seen(), before, name);
    }
    // The person puts it there, for the next case.
    await rm(path.join(library, 'local.md'), { force: true });
    git(library, 'fetch', '-q', 'origin');
    git(library, 'checkout', '-q', '-f', '-B', 'main', 'origin/main');
  }

  // Commits of its own are a change of the vault, which the pull does not go over.
  await edit();
  git(library, 'commit', '-am', 'Only on B');
  const before = await seen();
  await move('After the commit on B');
  await assert.rejects(
    b.service.sync(id, 'pull', (await b.service.status(id)).version),
    /commit していない変更/,
  );
  assert.deepEqual(await seen(), before);
});

test('a clone fetches its submodules, and names one it could not fetch while the rest is there', async (t) => {
  const { service, space, root, library, vault, base } = await fixture(t);
  const id = space.scopeId;
  // The repository of the first one goes away before anyone clones the vault.
  const gone = path.join(base, 'gone.git');
  git(base, 'clone', '--bare', library, gone);
  await service.addSubmodule(id, { url: gone, path: 'archive/gone' });
  await service.addSubmodule(id, { url: library, path: 'library' });
  await service.commit(id, 'Add both', (await service.status(id)).version);
  await push(service, id);
  await rm(gone, { recursive: true });
  const url = 'https://github.com/octo/vault.git';
  git(base, 'config', '--global', `url.${vault}.insteadOf`, url);
  const { path: clone, notice } = await service.clone({ url, parent: base, name: 'Clone' });
  assert.equal(notice, 'submodule archive/gone を取得できませんでした。');
  assert.equal(await readFile(path.join(clone, 'index.md'), 'utf8'), '# Main\n');
  assert.equal(await readFile(path.join(clone, 'library/doc.md'), 'utf8'), '# Library\n');
  assert.equal(git(path.join(clone, 'library'), 'symbolic-ref', '--short', 'HEAD'), 'main');
  assert.deepEqual(await readdir(path.join(clone, 'archive/gone')), []);
});

test("switching the vault's branch moves a clean submodule to the commit it records, and leaves one with edits or an ignored file in the way and says so", async (t) => {
  const { service, space, root, library } = await fixture(t);
  const id = space.scopeId;
  const names = ['clean', 'edited', 'ignoring'];
  for (const name of names) git(root, 'submodule', 'add', '--', library, `projects/${name}`);
  git(root, 'commit', '-m', 'Add three submodules');
  const sub = (name: string, ...args: string[]) => git(path.join(root, 'projects', name), ...args);
  const start = sub('clean', 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'next');
  const local = path.join(root, 'projects/ignoring/local.md');
  await writeFile(local, 'Incoming\n');
  sub('ignoring', 'add', 'local.md');
  for (const name of names) sub(name, 'commit', '--allow-empty', '-m', `Next of ${name}`);
  git(root, 'commit', '-am', 'Record the next commits');
  const next = sub('clean', 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', 'main');
  for (const name of names) sub(name, 'reset', '-q', '--hard', start);
  const note = path.join(root, 'projects/edited/doc.md');
  await writeFile(note, 'Unfinished\n');
  await writeFile(path.join(root, '.git/modules/projects/ignoring/info/exclude'), 'local.md\n');
  await writeFile(local, 'Only on this computer\n');

  const state = await service.switchBranch(id, 'next', (await service.status(id)).version);
  assert.equal(state.branch, 'next');
  assert.equal(sub('clean', 'rev-parse', 'HEAD'), next);
  assert.equal(sub('clean', 'branch', '--show-current'), 'main');
  assert.equal(sub('edited', 'rev-parse', 'HEAD'), start);
  assert.equal(await readFile(note, 'utf8'), 'Unfinished\n');
  assert.equal(sub('ignoring', 'rev-parse', 'HEAD'), start);
  assert.equal(await readFile(local, 'utf8'), 'Only on this computer\n');
  assert.match(state.notice ?? '', /projects\/edited/);
  assert.match(state.notice ?? '', /projects\/ignoring/);
  assert.doesNotMatch(state.notice ?? '', /projects\/clean/);
});

test("switching the vault's branch takes a clean submodule back to an older commit it records, and no commit is left where Git may clear it away", async (t) => {
  const { service, space, root, library } = await fixture(t);
  const id = space.scopeId;
  // Git would otherwise move the submodules itself, off their branches, without these checks.
  git(root, 'config', 'submodule.recurse', 'true');
  const names = ['here', 'pushed', 'detached', 'another line', 'edited', 'ignoring'];
  for (const name of names) git(root, 'submodule', 'add', '--', library, `projects/${name}`);
  git(root, 'commit', '-m', 'Add the submodules');
  const folder = (name: string) => path.join(root, 'projects', name);
  const sub = (name: string, ...args: string[]) => git(folder(name), ...args);
  const at = (name: string) => sub(name, 'rev-parse', 'HEAD');
  const start = at('here');
  const recorded = new Map(names.map((name) => [name, start]));
  // `main` records a commit of its own line here, which the commit of `next` does not follow.
  sub('another line', 'commit', '--allow-empty', '-m', 'Of main');
  recorded.set('another line', at('another line'));
  git(root, 'commit', '-am', 'Another line');
  git(root, 'checkout', '-q', '--no-recurse-submodules', '-b', 'next');
  sub('another line', 'reset', '-q', '--hard', start);
  sub('detached', 'checkout', '-q', '--detach');
  sub('ignoring', 'rm', '-q', 'doc.md');
  for (const name of names) sub(name, 'commit', '--allow-empty', '-m', `Next of ${name}`);
  sub('pushed', 'push', '-q', 'origin', 'HEAD:next');
  git(root, 'commit', '-am', 'Record the next commits');
  const next = new Map(names.map((name) => [name, at(name)]));
  const note = path.join(folder('edited'), 'doc.md');
  await writeFile(note, 'Unfinished\n');
  const info = sub('ignoring', 'rev-parse', '--path-format=absolute', '--git-path', 'info');
  await writeFile(path.join(info, 'exclude'), 'doc.md\n');
  await writeFile(path.join(folder('ignoring'), 'doc.md'), 'Only on this computer\n');

  let state = await service.switchBranch(id, 'main', (await service.status(id)).version);
  for (const name of names) {
    const stays = name === 'edited' || name === 'ignoring';
    assert.equal(at(name), (stays ? next : recorded).get(name), `${name}: ${state.notice}`);
    assert.equal(sub(name, 'branch', '--show-current'), name === 'detached' ? '' : 'main', name);
    assert.equal(state.notice?.includes(`projects/${name}`), stays, name);
    // Every commit it was on is still held by a ref.
    assert.notEqual(sub(name, 'for-each-ref', '--contains', next.get(name)!), '', name);
  }
  assert.deepEqual(state.changes.map((c) => c.path).sort(), [
    'projects/edited',
    'projects/ignoring',
  ]);
  assert.equal(await readFile(note, 'utf8'), 'Unfinished\n');
  assert.equal(
    await readFile(path.join(folder('ignoring'), 'doc.md'), 'utf8'),
    'Only on this computer\n',
  );
  // The file in the way is named, and what the notice says to do puts both there.
  assert.match(state.notice ?? '', /projects\/ignoring: [^）]*doc\.md/);
  assert.match(state.notice ?? '', /git submodule update/);
  await rm(path.join(folder('ignoring'), 'doc.md'));
  sub('edited', 'commit', '-am', 'Finished');
  git(root, 'submodule', 'update');
  for (const name of names) assert.equal(at(name), recorded.get(name), name);
  assert.deepEqual((await service.status(id)).changes, []);

  // Back on the other branch, each goes forward again.
  state = await service.switchBranch(id, 'next', (await service.status(id)).version);
  assert.equal(state.notice, undefined);
  for (const name of names) assert.equal(at(name), next.get(name), name);
  assert.deepEqual(state.changes, []);
});

test('a submodule with a commit of its own that no other branch keeps stays on it when the vault switches, and is named', async (t) => {
  const { base, root, space, library } = await fixture(t);
  const id = space.scopeId;
  const names = ['own', 'own detached', 'kept'];
  for (const name of names) git(root, 'submodule', 'add', '--', library, `projects/${name}`);
  git(root, 'commit', '-m', 'Add the submodules');
  const sub = (name: string, ...args: string[]) => git(path.join(root, 'projects', name), ...args);
  const start = sub('own', 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'next');
  for (const name of names) sub(name, 'commit', '--allow-empty', '-m', `Next of ${name}`);
  sub('own detached', 'checkout', '-q', '--detach');
  git(root, 'commit', '-am', 'Record the next commits');
  const own = new Map<string, string>();
  // Another program commits in the submodules after the vault was seen without changes.
  class Meanwhile extends GitProcess {
    override async run(...input: Parameters<GitProcess['run']>) {
      if (input[1][0] === 'switch' && !own.size)
        for (const name of names) {
          sub(name, 'commit', '--allow-empty', '-m', `Only in ${name}`);
          own.set(name, sub(name, 'rev-parse', 'HEAD'));
          if (name === 'kept') sub(name, 'branch', 'copy');
        }
      return super.run(...input);
    }
  }
  const { files, service } = await device(t, base, 'device-c', new Meanwhile());
  await files.register(root, 'Main', 'personal');
  const state = await service.switchBranch(id, 'main', (await service.status(id)).version);
  assert.equal(state.branch, 'main');
  for (const name of ['own', 'own detached']) {
    assert.equal(sub(name, 'rev-parse', 'HEAD'), own.get(name), name);
    assert.match(state.notice ?? '', new RegExp(`projects/${name}(?! detached)`), name);
  }
  assert.equal(sub('kept', 'rev-parse', 'HEAD'), start);
  assert.doesNotMatch(state.notice ?? '', /projects\/kept/);
});

test('a conflict, a submodule and a repository inside the vault are not discarded, nor a file of a submodule with unsaved words', async (t) => {
  const { service, files, space, root, library } = await fixture(t);
  const id = space.scopeId;
  git(root, 'submodule', 'add', '--', library, 'library');
  git(root, 'commit', '-m', 'Add the library');
  git(root, 'checkout', '-q', '-b', 'other');
  git(root, 'rm', '-q', 'index.md');
  git(root, 'commit', '-m', 'Remove the index');
  git(root, 'checkout', '-q', 'main');
  await writeFile(path.join(root, 'index.md'), '# Edited here\n');
  git(root, 'commit', '-am', 'Edit the index');
  assert.throws(() => git(root, 'merge', 'other'));
  const sub = path.join(root, 'library');
  git(sub, 'commit', '--allow-empty', '-m', 'Only here');
  const nested = path.join(root, 'nested');
  await mkdir(nested);
  git(nested, 'init', '-q', '-b', 'main');
  git(nested, 'commit', '--allow-empty', '-m', 'Of its own');

  const trashed: string[] = [];
  const discard = async (target: GitTarget, p: string) =>
    service.discard(target, p, (await service.status(target)).version, async (filename) => {
      trashed.push(filename);
    });
  const status = () => git(root, 'status', '--porcelain');
  const before = status();
  assert.deepEqual(before.split('\n').sort(), [' M library', '?? nested/', 'UD index.md']);
  for (const p of ['index.md', 'library', 'nested/']) {
    await assert.rejects(discard(id, p), /確認後/, p);
    assert.deepEqual(trashed, [], p);
    assert.equal(status(), before, p);
  }

  // The words typed into the submodule's note are kept under its path in the vault.
  const target = { scopeId: id, repository: 'library' };
  await writeFile(path.join(sub, 'doc.md'), 'Saved\n');
  const doc = await files.read(id, 'library/doc.md');
  await files.draft({ ...doc, text: 'Typed and not saved\n' });
  await assert.rejects(discard(target, 'doc.md'), /保存していない内容/);
  assert.deepEqual(trashed, []);
  assert.equal(await readFile(path.join(sub, 'doc.md'), 'utf8'), 'Saved\n');
});

test('a submodule switches to another branch of its repository, and the vault records its new commit', async (t) => {
  const { service, space, root, library, base } = await fixture(t);
  const id = space.scopeId;
  await service.addSubmodule(id, { url: library, path: 'projects/library' });
  await commitAll(service, id, 'Add the library');
  // A branch only the library's remote has, with a note main lacks.
  const seed = path.join(base, 'seed');
  git(seed, 'checkout', '-b', 'next');
  await writeFile(path.join(seed, 'next.md'), '# Next\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-m', 'Next note');
  git(seed, 'push', 'origin', 'next');
  const target = { scopeId: id, repository: 'projects/library' };
  assert.deepEqual(await service.branches(target), {
    current: 'main',
    local: ['main'],
    remote: ['next'],
  });
  const state = await service.switchBranch(target, 'next', (await service.status(target)).version);
  assert.equal(state.branch, 'next');
  assert.equal(await readFile(path.join(root, 'projects/library/next.md'), 'utf8'), '# Next\n');
  assert.deepEqual(
    (await service.status(id)).changes.map((change) => change.path),
    ['projects/library'],
  );
});

test('submodules come only from allowed remotes and never into contents, Schema or a file', async (t) => {
  const f = await fixture(t);
  const id = f.space.scopeId;
  await assert.rejects(
    f.service.addSubmodule(id, { url: 'https://example.com/library.git', path: 'library' }),
    /GitHub/,
  );
  await assert.rejects(
    f.service.addSubmodule(id, { url: f.library, path: 'contents/library' }),
    /Cloud materials|クラウド/,
  );
  await assert.rejects(
    f.service.addSubmodule(id, { url: f.library, path: '.agents/library' }),
    /Knowledge/,
  );
  await assert.rejects(
    f.service.addSubmodule(id, { url: f.library, path: 'index.md' }),
    /already exists|同じ名前/,
  );
  // A folder already there is told as one, and each refusal of the folder stands at its field.
  await mkdir(path.join(f.root, 'projects/taken'), { recursive: true });
  for (const [folder, words] of [
    ['projects/taken', /already exists|同じ名前/],
    ['schema/library', /Knowledge/],
    ['contents/library', /Cloud materials|クラウド/],
  ] as const)
    await assert.rejects(
      f.service.addSubmodule(id, { url: f.library, path: folder }),
      (error: Error) => words.test(error.message) && refusedField(error.message) === 'name',
    );
  assert.equal(submoduleFolderProblem('projects/library'), '');
  for (const folder of ['', '../out', '/out', '.agents/library', 'schema/library', 'a//b'])
    assert.notEqual(submoduleFolderProblem(folder), '');
  // The window's request names a submodule by a folder below the vault, whatever is asked of it.
  const named = (repository: string) => [
    hostArguments.gitSubmoduleAdd.safeParse([id, { url: f.library, path: repository }]).success,
    hostArguments.gitStatus.safeParse([{ scopeId: id, repository }]).success,
  ];
  assert.deepEqual(named('projects/library'), [true, true]);
  for (const folder of ['', '.', '../out', 'projects/../../out', '/out', 'a//b', 'a\\b', 'a\0b'])
    assert.deepEqual(named(folder), [false, false], JSON.stringify(folder));
  const unknown = await f.service.status({ scopeId: id, repository: 'index.md' });
  assert.equal(unknown.available, false);
  assert.match(unknown.detail ?? '', /not a submodule|submodule ではありません/);
  // A submodule declared with a remote that is not allowed is left unfetched.
  const elsewhere = path.join(f.base, 'elsewhere');
  await mkdir(elsewhere);
  git(elsewhere, 'clone', '--bare', f.library, 'library.git');
  git(f.root, 'submodule', 'add', '--', path.join(elsewhere, 'library.git'), 'library');
  git(f.root, 'commit', '-m', 'Library from elsewhere');
  git(f.root, 'push', 'origin', 'main');
  const b = await peer(t, f);
  const fetched = await b.service.initSubmodules(id);
  assert.match(fetched.notice ?? '', /library/);
  assert.deepEqual(
    fetched.submodules.map((m) => [m.path, m.initialized]),
    [['library', false]],
  );
  await assert.rejects(b.service.initSubmodules(id, 'library'), /library/);
});
