import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SearchService } from '../src/host/search';
import { GitProcess } from '../src/git/process';
import { GitService } from '../src/git/service';
import {
  refusedField,
  submoduleFolderProblem,
  type GitStatus,
  type GitTarget,
} from '../src/domain/git';
import { hostArguments } from '../src/domain/host-requests';
import { setLanguage } from '../src/domain/i18n';

function git(root: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}
/** A path as Git writes it into its files, where it reads `\` as an escape. */
const escaped = (p: string) => p.replaceAll('\\', '\\\\');
/** The folder Git takes a repository's files to be in, as this system writes a path. */
const top = (folder: string) => path.resolve(git(folder, 'rev-parse', '--show-toplevel'));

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

test('a branch without a submodule is switched to and back: its folder goes away whole and comes back byte for byte, what only this disk has included', async (t) => {
  const { service, files, space, root, library } = await fixture(t);
  const id = space.scopeId;
  git(root, 'checkout', '-q', '-b', 'with');
  // One in a folder that goes with the branch, and one at the root.
  for (const name of ['projects/lib', 'other']) git(root, 'submodule', 'add', '--', library, name);
  const lib = path.join(root, 'projects/lib');
  // An inner vault: its Contents are on this disk only. It holds a submodule of its own too.
  await mkdir(path.join(lib, '.irori'));
  await writeFile(path.join(lib, '.irori/scope.json'), '{"schemaVersion":1,"scopeId":"inner"}\n');
  await writeFile(path.join(lib, '.gitignore'), '/contents/\n');
  git(lib, 'submodule', 'add', '--', library, 'nested');
  git(lib, 'add', '.');
  git(lib, 'commit', '-m', 'An inner vault');
  const bytes = Buffer.from([0, 1, 2, 255]);
  await mkdir(path.join(lib, 'contents/deep'), { recursive: true });
  await writeFile(path.join(lib, 'contents/deep/raw.bin'), bytes);
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Add the submodules');
  git(root, 'branch', 'also-without', 'main');
  const inode = (await stat(path.join(lib, 'contents/deep/raw.bin'))).ino;
  const head = git(lib, 'rev-parse', 'HEAD');
  const on = async (branch: string) =>
    service.switchBranch(id, branch, (await service.status(id)).version);

  const search = new SearchService(files);
  const hits = async () => (await search.search(id, 'Library')).hits.map((hit) => hit.path);
  assert.ok((await hits()).includes('projects/lib/doc.md'));

  // Gone for as long as no branch has them, however many are switched between.
  for (const branch of ['main', 'also-without']) {
    const state = await on(branch);
    assert.deepEqual(
      state.changes.map((change) => change.path),
      [],
      'the folder of a submodule the branch does not have is not a change of the person',
    );
    assert.deepEqual((await readdir(root)).sort(), ['.git', '.gitignore', '.irori', 'index.md']);
    assert.deepEqual((await service.submodules(id)).submodules, []);
    // Neither the tree nor search finds the place they wait in.
    const shown = (await files.entries(id, '')).map((entry) => entry.name);
    assert.deepEqual(
      shown.filter((name) => ['.git', 'projects', 'other'].includes(name)),
      [],
    );
    assert.deepEqual(await hits(), []);
  }
  // They belong to no branch's name: a branch made again at the commit brings them back.
  const commit = git(root, 'rev-parse', 'with');
  git(root, 'branch', '-D', 'with');
  git(root, 'branch', 'with', commit);
  const state = await on('with');
  assert.equal(git(root, 'branch', '--show-current'), 'with');
  assert.equal(state.notice, undefined);
  assert.deepEqual(state.changes, []);
  assert.equal(await readFile(path.join(lib, 'doc.md'), 'utf8'), '# Library\n');
  assert.equal(await readFile(path.join(root, 'other/doc.md'), 'utf8'), '# Library\n');
  const back = path.join(lib, 'contents/deep/raw.bin');
  assert.deepEqual(await readFile(back), bytes);
  assert.equal((await stat(back)).ino, inode, 'moved, not copied');
  assert.deepEqual(await readdir(path.join(root, '.git/irori-set-aside')), []);
  // Each repository and its folder lead to each other as before, and it can be worked in.
  for (const folder of ['projects/lib', 'projects/lib/nested', 'other'])
    assert.equal(top(path.join(root, folder)), path.join(root, folder));
  assert.equal(git(lib, 'rev-parse', 'HEAD'), head);
  assert.equal(git(lib, 'branch', '--show-current'), 'main');
  git(root, 'submodule', 'foreach', '--recursive', 'git fsck');
  await writeFile(path.join(lib, 'doc.md'), '# Edited\n');
  await commitAll(service, { scopeId: id, repository: 'projects/lib' }, 'Edit after the return');
});

test('a submodule with work Git does not have keeps the vault on its branch, and is named, with nothing moved', async (t) => {
  const { service, space, root, library } = await fixture(t);
  const id = space.scopeId;
  git(root, 'checkout', '-q', '-b', 'with');
  for (const name of ['a', 'b']) git(root, 'submodule', 'add', '--', library, `projects/${name}`);
  git(root, 'commit', '-m', 'Add two submodules');
  // The person's own setting does not hide a new file from the check.
  git(root, 'config', '--global', 'status.showUntrackedFiles', 'no');
  const b = path.join(root, 'projects/b');
  const refused = async (words: RegExp, name: string) => {
    await assert.rejects(
      service.switchBranch(id, 'main', (await service.status(id)).version),
      words,
      name,
    );
    assert.equal(git(root, 'branch', '--show-current'), 'with', name);
    for (const at of ['a', 'b'])
      assert.ok((await readdir(path.join(root, 'projects', at))).includes('doc.md'), name);
    await assert.rejects(
      readdir(path.join(root, '.git/irori-set-aside')),
      { code: 'ENOENT' },
      name,
    );
  };
  await writeFile(path.join(b, 'doc.md'), 'Unfinished\n');
  await refused(/submodule projects\/b /, 'an edit');
  assert.equal(await readFile(path.join(b, 'doc.md'), 'utf8'), 'Unfinished\n');
  git(b, 'checkout', '-q', '--', 'doc.md');
  await writeFile(path.join(b, 'new.md'), 'New\n');
  await refused(/submodule projects\/b /, 'an untracked file');
  await rm(path.join(b, 'new.md'));
  // Files put where a submodule was never fetched are in no repository either.
  await rename(path.join(b, '.git'), path.join(root, '.git/link'));
  await refused(/submodule projects\/b /, 'files without a checkout');
  await rename(path.join(root, '.git/link'), path.join(b, '.git'));
  await service.switchBranch(id, 'main', (await service.status(id)).version);
});

test('a submodule whose files are not here does not stop a switch away or back', async (t) => {
  const f = await fixture(t);
  const id = f.space.scopeId;
  git(f.root, 'checkout', '-q', '-b', 'with');
  for (const name of ['empty', 'missing']) git(f.root, 'submodule', 'add', '--', f.library, name);
  git(f.root, 'commit', '-m', 'Add two submodules');
  git(f.root, 'push', '-q', 'origin', 'with');
  const b = await peer(t, f);
  for (const branch of ['with', 'main', 'with']) {
    const state = await b.service.switchBranch(id, branch, (await b.service.status(id)).version);
    assert.deepEqual([state.branch, state.changes, state.notice], [branch, [], undefined]);
  }
  assert.deepEqual(await readdir(path.join(b.root, 'empty')), []);
});

test('a branch with something else at the place of a submodule gets its own, and the folder set aside is not mixed into it', async (t) => {
  const { base, service, space, root, library } = await fixture(t);
  const id = space.scopeId;
  const second = path.join(base, 'second.git');
  git(base, 'clone', '--bare', library, second);
  const elsewhere = path.join(base, 'elsewhere');
  git(base, 'clone', second, elsewhere);
  await writeFile(path.join(elsewhere, 'second.md'), '# Second\n');
  git(elsewhere, 'add', '.');
  git(elsewhere, 'commit', '-m', 'Only in the second');
  git(elsewhere, 'push', 'origin', 'main');
  const at = (name: string) => path.join(root, 'place', name);
  // `plain` has a folder of the vault's own files there.
  git(root, 'checkout', '-q', '-b', 'plain');
  await mkdir(path.join(root, 'place'));
  await writeFile(at('doc.md'), 'Of the vault\n');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'A folder');
  // `named` has another submodule there; `replaced` one of the same name, as `git submodule add`
  // gives it on another computer.
  const commit = git(elsewhere, 'rev-parse', 'HEAD');
  for (const [branch, name] of [
    ['named', 'second'],
    ['replaced', 'place'],
  ]) {
    git(root, 'checkout', '-q', '-b', branch, 'main');
    const modules = `[submodule "${name}"]\n\tpath = place\n\turl = ${escaped(second)}\n`;
    await writeFile(path.join(root, '.gitmodules'), modules);
    git(root, 'update-index', '--add', '--cacheinfo', `160000,${commit},place`);
    git(root, 'add', '.gitmodules');
    git(root, 'commit', '-m', `The second as ${name}`);
  }
  git(root, 'checkout', '-q', 'main');
  git(root, 'checkout', '-q', '-b', 'with');
  git(root, 'submodule', 'add', '--', library, 'place');
  await writeFile(path.join(root, '.git/modules/place/info/exclude'), 'local.md\n');
  await writeFile(at('local.md'), 'Only on this computer\n');
  git(root, 'commit', '-m', 'Add the submodule');
  const on = async (branch: string) => {
    const state = await service.switchBranch(id, branch, (await service.status(id)).version);
    assert.deepEqual([state.branch, state.changes, state.notice], [branch, [], undefined]);
  };
  const returned = async (name: string) => {
    await on('with');
    assert.equal(await readFile(at('local.md'), 'utf8'), 'Only on this computer\n', name);
    assert.equal(await readFile(at('doc.md'), 'utf8'), '# Library\n', name);
  };
  await on('plain');
  assert.deepEqual(await readdir(path.join(root, 'place')), ['doc.md']);
  assert.equal(await readFile(at('doc.md'), 'utf8'), 'Of the vault\n');
  await returned('plain');
  await on('named');
  assert.deepEqual(await readdir(path.join(root, 'place')), []);
  await service.initSubmodules(id, 'place');
  assert.deepEqual((await readdir(path.join(root, 'place'))).sort(), [
    '.git',
    'doc.md',
    'second.md',
  ]);
  await returned('named');
  await on('named');
  assert.equal(await readFile(at('second.md'), 'utf8'), '# Second\n');
  await returned('named again');
  await on('replaced');
  // Git keeps one repository for a name: fetching does not turn the one set aside into another.
  await assert.rejects(service.initSubmodules(id, 'place'), /place.*irori-set-aside/);
  assert.deepEqual(await readdir(path.join(root, 'place')), []);
  await returned('replaced');
});

test('a submodule another branch keeps at another place is taken there with what only its folder holds, and back', async (t) => {
  const { service, space, root, library } = await fixture(t);
  const id = space.scopeId;
  git(root, 'submodule', 'add', '--', library, 'projects/lib');
  const old = path.join(root, 'projects/lib');
  git(old, 'submodule', 'add', '--', library, 'nested');
  git(old, 'commit', '-m', 'One inside');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Add the submodule');
  await writeFile(path.join(root, '.git/modules/projects/lib/info/exclude'), 'local.md\n');
  await writeFile(path.join(old, 'local.md'), 'Only on this computer\n');
  git(root, 'checkout', '-q', '-b', 'moved');
  // Git moves it, as on another computer, and back: both links follow.
  git(root, 'mv', 'projects/lib', 'library');
  git(root, 'commit', '-am', 'Move the submodule');
  await mkdir(path.join(root, 'projects'), { recursive: true });
  git(root, 'mv', 'library', 'projects/lib');
  git(root, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  for (const [branch, at, gone] of [
    ['moved', 'library', 'projects'],
    ['main', 'projects/lib', 'library'],
  ]) {
    const state = await service.switchBranch(id, branch, (await service.status(id)).version);
    assert.deepEqual([state.changes, state.notice], [[], undefined], branch);
    const folder = path.join(root, at);
    assert.equal(await readFile(path.join(folder, 'local.md'), 'utf8'), 'Only on this computer\n');
    for (const inside of [folder, path.join(folder, 'nested')]) {
      assert.equal(top(inside), inside, branch);
      assert.equal(git(inside, 'status', '--porcelain'), '', branch);
    }
    await assert.rejects(stat(path.join(root, gone)), { code: 'ENOENT' }, branch);
  }
});

test('where a submodule cannot be moved out of the way the switch is refused and every folder is where it was', async (t) => {
  const { base, service, files, space, root, library } = await fixture(t);
  const id = space.scopeId;
  git(root, 'checkout', '-q', '-b', 'with');
  for (const name of ['a', 'b']) git(root, 'submodule', 'add', '--', library, `projects/${name}`);
  git(root, 'commit', '-m', 'Add two submodules');
  const refused = async (words: RegExp, name: string, from = service, at = root) => {
    await assert.rejects(
      from.switchBranch(id, 'main', (await from.status(id)).version),
      (error: Error) => {
        assert.match(error.message, words, name);
        return true;
      },
    );
    assert.equal(git(at, 'branch', '--show-current'), 'with', name);
    for (const folder of ['a', 'b'])
      assert.equal(
        await readFile(path.join(at, 'projects', folder, 'doc.md'), 'utf8'),
        '# Library\n',
        name,
      );
    assert.equal(git(at, 'status', '--porcelain'), '', name);
  };
  // The system refuses the second, after the first was moved: both are back.
  const real = fs.rename;
  const seen: string[] = [];
  t.mock.method(fs, 'rename', async (from: string, to: string) => {
    if (String(from).endsWith(path.join('projects', 'b'))) {
      seen.push(...(await readdir(path.join(root, 'projects/a'))));
      throw Object.assign(Error('busy'), { code: 'EBUSY' });
    }
    return real(from, to);
  });
  await refused(/submodule projects\/b .*動かせない/, 'busy');
  assert.deepEqual(seen, [], 'the first was away then');
  t.mock.restoreAll();
  assert.deepEqual(await readdir(path.join(root, '.git/irori-set-aside')), []);

  // An earlier folder of it is still there: it is named, and neither is touched.
  const held = path.join(root, '.git/irori-set-aside/earlier');
  await mkdir(held, { recursive: true });
  await writeFile(path.join(held, 'local.md'), 'Earlier\n');
  const record = { name: 'projects/b', path: 'projects/b', url: library, commit: '' };
  await writeFile(`${held}.json`, JSON.stringify(record));
  await refused(/submodule projects\/b .*\.git\/irori-set-aside\/earlier/, 'taken');
  assert.equal(await readFile(path.join(held, 'local.md'), 'utf8'), 'Earlier\n');
  await rm(path.join(root, '.git/irori-set-aside'), { recursive: true });

  // A registered vault inside one would be lost from the list with its folder.
  const inner = path.join(root, 'projects/a/inner');
  await writeFile(path.join(root, '.git/modules/projects/a/info/exclude'), 'inner/\n');
  await mkdir(inner);
  const registered = await files.register(inner, 'Inner', 'personal');
  await refused(/submodule projects\/a .*vault/, 'a registered vault');
  // Nor one that irori, started again, cannot open.
  await writeFile(path.join(inner, '.irori/scope.json'), '{');
  const restarted = await device(t, base, 'device-a');
  await refused(/submodule projects\/a .*vault/, 'one that cannot be opened', restarted.service);
  await files.unregister(registered.scopeId);

  // The submodule is itself a registered vault, whose Contents are on this disk only.
  const a = path.join(root, 'projects/a');
  const own = await files.register(a, 'A', 'personal');
  git(a, 'add', '.');
  git(a, 'commit', '-m', 'A vault of its own');
  git(root, 'commit', '-am', 'Record it');
  git(root, 'branch', 'also-with');
  await mkdir(path.join(a, 'contents'));
  await writeFile(path.join(a, 'contents/local.md'), 'Only on this computer\n');
  const { ino } = await stat(path.join(a, 'contents/local.md'));
  await refused(
    /^submodule projects\/a は登録済みの vault/,
    'a submodule that is a registered vault',
  );
  assert.equal((await stat(path.join(a, 'contents/local.md'))).ino, ino);
  await assert.rejects(readdir(path.join(root, '.git/irori-set-aside')), { code: 'ENOENT' });
  // The vault is not held on its branch by it: one that has the submodule too is switched to.
  for (const branch of ['also-with', 'with']) {
    const state = await service.switchBranch(id, branch, (await service.status(id)).version);
    assert.deepEqual([state.branch, state.changes, state.notice], [branch, [], undefined]);
  }
  await files.unregister(own.scopeId);

  // The vault's `.git` is elsewhere, as in a linked worktree, where it goes with the worktree.
  const apart = path.join(base, 'apart.git');
  await rename(path.join(root, '.git'), apart);
  await writeFile(path.join(root, '.git'), `gitdir: ${apart}\n`);
  for (const folder of ['a', 'b']) {
    const repository = path.join(apart, 'modules/projects', folder);
    // Made anew: Git hides the file on Windows, where a hidden one cannot be written over.
    await rm(path.join(root, 'projects', folder, '.git'));
    await writeFile(path.join(root, 'projects', folder, '.git'), `gitdir: ${repository}\n`);
    const tree = path.join(root, 'projects', folder);
    git(base, 'config', '--file', path.join(repository, 'config'), 'core.worktree', tree);
  }
  await refused(/\.git .*submodule projects\/a /, 'elsewhere');
});

/** A vault with a submodule that is registered as a vault of its own, and another computer. */
async function innerVault(t: any) {
  const f = await fixture(t);
  const { base, root, library, vault } = f;
  // Git's own recursion would move the submodules with the vault.
  git(root, 'config', 'submodule.recurse', 'true');
  git(root, 'submodule', 'add', '--', library, 'projects/a');
  const a = path.join(root, 'projects/a');
  const inner = await f.files.register(a, 'Inner', 'personal');
  git(a, 'add', '.');
  git(a, 'commit', '-m', 'A vault of its own');
  git(a, 'push', 'origin', 'HEAD:main');
  const start = git(a, 'rev-parse', 'HEAD');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Add the inner vault');
  await mkdir(path.join(a, 'contents'));
  await writeFile(path.join(a, 'contents/local.md'), 'Only on this computer\n');
  // The other computer has a newer commit of the inner vault, which this one has not fetched.
  const seed = path.join(base, 'seed');
  git(seed, 'pull', 'origin', 'main');
  await writeFile(path.join(seed, 'doc.md'), '# From elsewhere\n');
  git(seed, 'commit', '-am', 'From elsewhere');
  git(seed, 'push', 'origin', 'HEAD:main');
  const newer = git(seed, 'rev-parse', 'HEAD');
  git(root, 'push', 'origin', 'main');
  const other = path.join(base, 'other');
  git(base, 'clone', vault, other);
  /** The other computer commits what `change` stages on a new branch from `main`, and pushes it. */
  const elsewhere = async (branch: string, change: () => unknown) => {
    git(other, 'checkout', '-q', '-B', branch, 'origin/main');
    await change();
    git(other, 'commit', '-m', `On ${branch}`);
    git(other, 'push', 'origin', branch);
  };
  const record = (oid: string) =>
    git(other, 'update-index', '--cacheinfo', `160000,${oid},projects/a`);
  /** Every file of the inner vault and of its repository: which one it is and what it holds. */
  const inside = async () => {
    const found: string[] = [];
    const walk = async (folder: string) => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const at = path.join(folder, entry.name);
        if (entry.isDirectory()) await walk(at);
        else
          found.push(
            `${path.relative(root, at)} ${(await stat(at)).ino} ${(await readFile(at)).toString('base64')}`,
          );
      }
    };
    await walk(a);
    await walk(path.join(root, '.git/modules/projects/a'));
    return found.sort();
  };
  return { ...f, id: f.space.scopeId, a, inner, start, newer, other, elsewhere, record, inside };
}

test('a vault switches, pulls and merges over another commit of a submodule that is a registered vault, and the inner vault stays as it is', async (t) => {
  for (const [state, edited] of [
    ['behind', false],
    ['behind', true],
    ['at', true],
    ['ahead', false],
  ] as const) {
    const name = `${state}${edited ? ', with work not committed' : ''}`;
    const p = await innerVault(t);
    const { id, service, root, a } = p;
    await p.elsewhere('next', () => p.record(p.newer));
    for (const branch of ['pulled', 'merged']) git(root, 'branch', branch);
    if (state !== 'behind') git(a, 'pull', '--ff-only', 'origin', 'main');
    if (state === 'ahead') git(a, 'commit', '--allow-empty', '-m', 'Only here');
    if (edited) await writeFile(path.join(a, 'doc.md'), 'Unfinished\n');
    const before = await p.inside();
    const check = async (step: string, result: GitStatus, recorded: string, staged = false) => {
      assert.deepEqual(await p.inside(), before, `${name}: ${step}`);
      // Told only while the inner vault lacks the commit, as for a submodule to Pull in.
      const told = state === 'behind' && recorded === p.newer;
      if (told)
        assert.match(result.notice ?? '', /submodule projects\/a .*Pull/, `${name}: ${step}`);
      else assert.equal(result.notice, undefined, `${name}: ${step}`);
      if (staged) return;
      assert.deepEqual(result.changes, [], `${name}: ${step}`);
      assert.equal(git(root, 'rev-parse', 'HEAD:projects/a'), recorded, `${name}: ${step}`);
    };
    const version = async () => (await service.status(id)).version;
    const on = async (branch: string) => service.switchBranch(id, branch, await version());

    await check('switch', await on('next'), p.newer);
    await check('switch back', await on('main'), p.start);

    await on('pulled');
    git(root, 'config', 'branch.pulled.remote', 'origin');
    git(root, 'config', 'branch.pulled.merge', 'refs/heads/next');
    await check('Pull', await service.sync(id, 'pull', await version()), p.newer);

    await on('merged');
    git(root, 'config', 'branch.merged.remote', 'origin');
    git(root, 'config', 'branch.merged.merge', 'refs/heads/next');
    // A commit of the outer vault does not take the inner vault's present one with it.
    await writeFile(path.join(root, 'mine.md'), '# Mine\n');
    let now = await commitAll(service, id, 'Of this computer');
    assert.equal(git(root, 'rev-parse', 'HEAD:projects/a'), p.start, name);
    now = await service.sync(id, 'merge', now.version);
    await check('merge', now, p.newer, true);
    // What the merge records is shown, and can be looked at and committed.
    assert.deepEqual(
      now.changes.map((c) => [c.path, c.index, c.worktree, c.blocked]),
      [['projects/a', 'M', ' ', undefined]],
      name,
    );
    assert.notEqual((await service.diff(id, 'projects/a', true)).patch, '', name);
    now = await service.commit(id, 'Merge', now.version);
    assert.deepEqual([now.operation, now.changes], ['none', []], name);
    assert.equal(git(root, 'rev-parse', 'HEAD:projects/a'), p.newer, name);
    assert.deepEqual(await p.inside(), before, name);
  }
});

test('a merge where both sides moved a submodule that is a registered vault takes the later commit, and is refused when neither comes after the other', async (t) => {
  const p = await innerVault(t);
  const { id, service, root, a } = p;
  await p.elsewhere('next', () => p.record(p.newer));
  git(a, 'pull', '--ff-only', 'origin', 'main');
  git(a, 'commit', '--allow-empty', '-m', 'After it');
  const later = git(a, 'rev-parse', 'HEAD');
  const apart = git(a, 'commit-tree', `${p.start}^{tree}`, '-p', p.start, '-m', 'On another line');
  const before = await p.inside();
  t.after(() => setLanguage('ja'));
  for (const [branch, oid] of [
    ['later', later],
    ['apart', apart],
  ]) {
    git(root, 'checkout', '-q', '--no-recurse-submodules', '-b', branch, 'main');
    git(root, 'update-index', '--cacheinfo', `160000,${oid},projects/a`);
    git(root, 'commit', '-m', `Record ${branch}`);
    git(root, 'config', `branch.${branch}.remote`, 'origin');
    git(root, 'config', `branch.${branch}.merge`, 'refs/heads/next');
    const head = git(root, 'rev-parse', 'HEAD');
    const merge = async () => service.sync(id, 'merge', (await service.status(id)).version);
    if (branch === 'apart') {
      for (const [language, message] of [
        ['en', 'The submodule projects/a is also a registered vault, so nothing was brought in.'],
        ['ja', 'submodule projects/a は登録済みの vault でもあるため、取り込めません。'],
      ] as const) {
        setLanguage(language);
        await assert.rejects(merge(), { message });
      }
      const now = await service.status(id);
      assert.deepEqual([now.head, now.operation, now.changes], [head, 'none', []]);
    } else {
      const now = await merge();
      assert.deepEqual([now.operation, now.changes, now.notice], ['merge', [], undefined]);
      await service.commit(id, 'Merge', now.version);
      assert.equal(git(root, 'rev-parse', 'HEAD:projects/a'), later);
    }
    assert.deepEqual(await p.inside(), before, branch);
  }
});

test('a switch, a Pull and a merge that would change anything else of a registered vault inside are refused, with nothing moved', async (t) => {
  const p = await innerVault(t);
  const { base, id, service, files, root, other } = p;
  // A registered vault that is no submodule, which the outer one does not record.
  const apart = path.join(root, 'apart');
  await mkdir(apart);
  await files.register(apart, 'Apart', 'personal');
  await writeFile(path.join(apart, 'note.md'), 'Of the other vault\n');
  const second = path.join(base, 'second.git');
  const place = path.join(other, 'projects/a');
  const add = async (folder: string) => {
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'note.md'), 'From elsewhere\n');
    git(other, 'add', '--', folder);
  };
  const before = await p.inside();
  for (const [branch, change] of [
    ['gone', () => git(other, 'rm', 'projects/a')],
    // Taken out with its declaration left behind.
    ['gone-declared', () => git(other, 'update-index', '--force-remove', 'projects/a')],
    [
      'files',
      async () => {
        git(other, 'rm', 'projects/a');
        await add(place);
      },
    ],
    [
      'replaced',
      async () => {
        await writeFile(
          path.join(other, '.gitmodules'),
          `[submodule "second"]\n\tpath = projects/a\n\turl = ${escaped(second)}\n`,
        );
        git(other, 'add', '.gitmodules');
        p.record(p.newer);
      },
    ],
    ['beside', () => add(path.join(other, 'apart'))],
    [
      'beside-recorded',
      () => git(other, 'update-index', '--add', '--cacheinfo', `160000,${p.newer},apart`),
    ],
  ] as const) {
    await p.elsewhere(branch, change);
    git(root, 'config', 'branch.main.merge', `refs/heads/${branch}`);
    const head = git(root, 'rev-parse', 'HEAD');
    for (const act of ['switch', 'pull', 'merge'] as const) {
      const { version } = await service.status(id);
      await assert.rejects(
        act === 'switch'
          ? service.switchBranch(id, branch, version)
          : service.sync(id, act, version),
        {
          // A vault beside them that is no submodule has nothing to be named as one.
          message:
            branch === 'beside'
              ? '別のスペースが所有するファイルです。'
              : `submodule ${branch === 'beside-recorded' ? 'apart' : 'projects/a'} は登録済みの vault でもあるため、${act === 'switch' ? 'ブランチを切り替えられません。' : '取り込めません。'}`,
        },
        `${branch}: ${act}`,
      );
      const now = await service.status(id);
      assert.deepEqual(
        [now.branch, now.head, now.operation, now.changes],
        ['main', head, 'none', []],
        `${branch}: ${act}`,
      );
      assert.deepEqual(await p.inside(), before, `${branch}: ${act}`);
      assert.equal(await readFile(path.join(apart, 'note.md'), 'utf8'), 'Of the other vault\n');
    }
    await rm(place, { recursive: true, force: true });
    git(other, 'reset', '-q', '--hard');
  }
});

test('a submodule registered as a vault that irori cannot open is no ordinary submodule to a switch, a Pull or a merge', async (t) => {
  const p = await innerVault(t);
  const { base, id, root, a, other } = p;
  // Its latest commit, which both computers have, holds a declaration that cannot be read.
  const seed = path.join(base, 'seed');
  const meta = path.join(a, '.irori/scope.json');
  const declaration = await readFile(meta, 'utf8');
  git(a, 'pull', '--ff-only', 'origin', 'main');
  await writeFile(meta, '{');
  git(a, 'commit', '-am', 'Cut off');
  git(a, 'push', 'origin', 'HEAD:main');
  git(root, 'commit', '-am', 'Record it');
  git(root, 'push', 'origin', 'main');
  git(seed, 'pull', 'origin', 'main');
  git(seed, 'commit', '--allow-empty', '-m', 'After it');
  git(seed, 'push', 'origin', 'HEAD:main');
  const later = git(seed, 'rev-parse', 'HEAD');
  git(other, 'fetch', 'origin');
  await p.elsewhere('next', () => p.record(later));
  await p.elsewhere('gone', () => git(other, 'rm', 'projects/a'));
  const head = git(root, 'rev-parse', 'HEAD');
  const before = await p.inside();

  const { service, files } = await device(t, base, 'device-a');
  assert.deepEqual(
    files.unavailable().map((vault) => vault.scopeId),
    [p.inner.scopeId],
  );
  for (const branch of ['next', 'gone'])
    for (const act of ['switch', 'pull', 'merge'] as const) {
      const name = `${branch}: ${act}`;
      git(root, 'config', 'branch.main.merge', `refs/heads/${branch}`);
      const { version } = await service.status(id);
      await assert.rejects(
        act === 'switch'
          ? service.switchBranch(id, branch, version)
          : service.sync(id, act, version),
        /projects\/a にある登録済みの vault を開けないため/,
        name,
      );
      const now = await service.status(id);
      assert.deepEqual(
        [now.branch, now.head, now.operation, now.changes],
        ['main', head, 'none', []],
        name,
      );
      assert.deepEqual(await p.inside(), before, name);
    }

  // One set aside where it was not registered comes back, and is not moved along either.
  const elsewhere = await device(t, base, 'device-c');
  await elsewhere.files.register(root, 'Main', 'personal');
  const aside = elsewhere.service;
  await aside.switchBranch(id, 'gone', (await aside.status(id)).version);
  const back = await service.switchBranch(id, 'next', (await service.status(id)).version);
  assert.match(back.notice ?? '', /submodule projects\/a .*Pull/);
  assert.deepEqual(await p.inside(), before);
  git(root, 'switch', '-q', '--no-recurse-submodules', 'main');

  // Added again as the vault its folder now declares, it is open, whatever the list still has.
  const scopeId = '7d2a4c1e-93b5-4f60-8a1d-2c5e6b7f8091';
  await writeFile(meta, JSON.stringify({ ...JSON.parse(declaration), scopeId }));
  await files.register(a, 'Inner', 'personal');
  assert.equal(files.unavailable().length, 1);
  const on = await service.switchBranch(id, 'next', (await service.status(id)).version);
  assert.match(on.notice ?? '', /submodule projects\/a .*Pull/);
  await service.switchBranch(id, 'main', on.version);

  // Where its files are not here there is nothing to keep, and nothing is held up.
  await rm(a, { recursive: true });
  await mkdir(a);
  const empty = await device(t, base, 'device-a');
  const { version } = await empty.service.status(id);
  assert.equal((await empty.service.switchBranch(id, 'gone', version)).branch, 'gone');
});

test('a switch that fails puts the submodule back, and one that cannot be put back is named with its place and comes with Fetch', async (t) => {
  const { base, root, space, library } = await fixture(t);
  const id = space.scopeId;
  const lib = path.join(root, 'projects/lib');
  git(root, 'checkout', '-q', '-b', 'with');
  git(root, 'submodule', 'add', '--', library, 'projects/lib');
  git(root, 'commit', '-m', 'Add the submodule');
  await writeFile(path.join(root, '.git/modules/projects/lib/info/exclude'), 'local.md\n');
  await writeFile(path.join(lib, 'local.md'), 'Only on this computer\n');
  let before: (() => Promise<void>) | undefined;
  class Meanwhile extends GitProcess {
    override async run(...input: Parameters<GitProcess['run']>) {
      if (input[1][0] === 'switch') await before?.();
      return super.run(...input);
    }
  }
  const released: string[] = [];
  const files = new FileService(path.join(base, 'device-c'));
  await files.init();
  const service = new GitService(
    files,
    undefined,
    undefined,
    new Meanwhile(),
    undefined,
    undefined,
    // What watches the folders lets go for the move and takes them up after it.
    async (scopeId) => {
      assert.equal(scopeId, id);
      released.push((await readdir(lib).catch(() => [])).length ? 'let go' : 'late');
      return () => void released.push('taken up');
    },
  );
  t.after(() => service.close());
  await files.register(root, 'Main', 'personal');
  const on = async (branch: string) =>
    service.switchBranch(id, branch, (await service.status(id)).version);

  // Another Git program holds the index when the folder is away.
  const lock = path.join(root, '.git/index.lock');
  before = async () => {
    assert.deepEqual(await readdir(lib), []);
    await writeFile(lock, '');
  };
  await assert.rejects(on('main'), /index\.lock/);
  await rm(lock);
  assert.equal(git(root, 'branch', '--show-current'), 'with');
  assert.equal(await readFile(path.join(lib, 'local.md'), 'utf8'), 'Only on this computer\n');
  assert.deepEqual(released, ['let go', 'taken up']);
  before = undefined;
  // A hook of the vault fails after Git has switched: the folder is where that branch has it.
  const hook = path.join(root, '.git/hooks/post-checkout');
  await mkdir(path.dirname(hook), { recursive: true });
  await writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await assert.rejects(on('main'));
  await rm(hook);
  const there = await service.status(id);
  assert.deepEqual([there.branch, there.changes], ['main', []]);
  await on('with');
  assert.equal(await readFile(path.join(lib, 'local.md'), 'utf8'), 'Only on this computer\n');
  await on('main');

  // Something else stands at its place when the branch that has it is back.
  await mkdir(lib, { recursive: true });
  await writeFile(path.join(root, '.git/info/exclude'), 'taken.md\n');
  await writeFile(path.join(lib, 'taken.md'), 'In the way\n');
  const state = await on('with');
  const [, kept] = /(\.git\/irori-set-aside\/\S+) /.exec(state.notice ?? '') ?? [];
  assert.match(state.notice ?? '', /submodule projects\/lib /);
  assert.equal(
    await readFile(path.join(root, kept, 'local.md'), 'utf8'),
    'Only on this computer\n',
  );
  assert.equal(await readFile(path.join(lib, 'taken.md'), 'utf8'), 'In the way\n');
  await assert.rejects(service.initSubmodules(id, 'projects/lib'), /projects\/lib/);
  await rm(path.join(lib, 'taken.md'));
  const fetched = await service.initSubmodules(id, 'projects/lib');
  assert.equal(fetched.notice, undefined);
  assert.equal(await readFile(path.join(lib, 'local.md'), 'utf8'), 'Only on this computer\n');
  assert.deepEqual((await service.status(id)).changes, []);
});

test('a submodule put back goes to the commit its branch has come to record, and its own commit stays on a ref', async (t) => {
  const { service, space, root, library } = await fixture(t);
  const id = space.scopeId;
  git(root, 'checkout', '-q', '-b', 'with');
  git(root, 'submodule', 'add', '--', library, 'lib');
  const lib = path.join(root, 'lib');
  const start = git(lib, 'rev-parse', 'HEAD');
  git(root, 'commit', '-m', 'Add the submodule');
  git(root, 'branch', 'older');
  git(lib, 'commit', '--allow-empty', '-m', 'Not pushed');
  const own = git(lib, 'rev-parse', 'HEAD');
  git(root, 'commit', '-am', 'Record it');
  const on = async (branch: string) =>
    service.switchBranch(id, branch, (await service.status(id)).version);
  await on('main');
  const state = await on('older');
  assert.deepEqual([state.changes, state.notice], [[], undefined]);
  assert.equal(git(lib, 'rev-parse', 'HEAD'), start);
  assert.notEqual(git(lib, 'for-each-ref', '--contains', own), '');
  await on('with');
  assert.equal(git(lib, 'rev-parse', 'HEAD'), own);
});

test('a Pull or a merge that takes a submodule out keeps its folder aside and says where, and one the merge leaves in stays', async (t) => {
  const f = await fixture(t);
  const id = f.space.scopeId;
  const names = ['pulled', 'replaced', 'merged', 'disputed'];
  for (const name of names) git(f.root, 'submodule', 'add', '--', f.library, name);
  git(f.root, 'commit', '-m', 'Add the submodules');
  git(f.root, 'push', '-q', 'origin', 'main');
  const b = await peer(t, f);
  git(b.root, 'submodule', 'update', '--init');
  const local = (name: string) => path.join(b.root, name, 'local.md');
  for (const name of names) {
    await writeFile(path.join(b.root, '.git/modules', name, 'info/exclude'), 'local.md\n');
    await writeFile(local(name), `Only here: ${name}\n`);
  }
  const sync = async (action: 'pull' | 'merge') =>
    b.service.sync(id, action, (await b.service.status(id)).version);
  const kept = async (notice: string | undefined, name: string) => {
    const at = new RegExp(`submodule ${name} .*?(\\.git/irori-set-aside/${name}-\\w+)`);
    const [, folder] = at.exec(notice ?? '') ?? assert.fail(`${name}: ${notice}`);
    assert.equal(
      await readFile(path.join(b.root, folder, 'local.md'), 'utf8'),
      `Only here: ${name}\n`,
    );
  };
  git(f.root, 'rm', '-q', 'pulled', 'replaced');
  await mkdir(path.join(f.root, 'replaced'));
  await writeFile(path.join(f.root, 'replaced/doc.md'), 'Of the vault\n');
  git(f.root, 'add', '.');
  git(f.root, 'commit', '-m', 'Take one out and replace one');
  git(f.root, 'push', '-q', 'origin', 'main');
  // Work in one refuses the Pull before anything moves.
  await writeFile(path.join(b.root, 'replaced/new.md'), 'New\n');
  await assert.rejects(sync('pull'), /submodule replaced /);
  for (const name of names)
    assert.equal(await readFile(local(name), 'utf8'), `Only here: ${name}\n`);
  await rm(path.join(b.root, 'replaced/new.md'));
  let state = await sync('pull');
  assert.deepEqual(state.changes, []);
  for (const name of ['pulled', 'replaced']) await kept(state.notice, name);
  assert.deepEqual(await readdir(path.join(b.root, 'replaced')), ['doc.md']);
  // Nothing of it is left to refuse the next one.
  await sync('pull');

  git(f.root, 'rm', '-q', 'merged', 'disputed');
  git(f.root, 'commit', '-m', 'Take the others out');
  git(f.root, 'push', '-q', 'origin', 'main');
  git(path.join(b.root, 'disputed'), 'commit', '--allow-empty', '-m', 'Moved here');
  git(b.root, 'commit', '-am', 'Record the move');
  state = await sync('merge');
  assert.equal(state.operation, 'merge');
  assert.deepEqual(
    state.changes.filter((change) => change.index === '?').map((change) => change.path),
    [],
  );
  await kept(state.notice, 'merged');
  assert.doesNotMatch(state.notice ?? '', /disputed/);
  assert.equal(await readFile(local('disputed'), 'utf8'), 'Only here: disputed\n');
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
