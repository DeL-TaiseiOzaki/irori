import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { GitService } from '../src/git/service';
import { GitMissingError, GitProcess, noDeveloperTools } from '../src/git/process';
import { inspectRepository } from '../src/host/workspaces';

/** A Git executable that is on no search path: what a computer without Git has. */
const missing = () => new GitProcess('irori-git-not-installed', async () => undefined);

async function fixture(t: any) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori no git 日本語 '));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const service = new GitService(files, () => true, undefined, missing());
  t.after(async () => {
    await service.close();
    await rm(base, { recursive: true, force: true });
  });
  return { base, files, service };
}

test('without Git a new vault is an ordinary folder that registers and says why', async (t) => {
  const f = await fixture(t);
  const root = await f.service.create({ parent: f.base, folder: 'New KB' });
  assert.deepEqual(await readdir(root), []);
  const space = await f.files.register(root, '新しい vault', 'personal');
  assert.match(await readFile(path.join(root, '.irori/scope.json'), 'utf8'), /新しい vault/);
  const notice = await f.service.firstCommit(space.scopeId);
  assert.match(notice!, /Git was not found|Git が見つからない/);
  assert.deepEqual((await readdir(root)).sort(), ['.gitignore', '.irori']);

  const status = await f.service.status(space.scopeId);
  assert.equal(status.available, false);
  assert.equal(status.missing, true);
  assert.notEqual(status.initializable, true);
  assert.match(status.detail!, /Git was not found|Git が見つかりません/);
  await assert.rejects(f.service.init(space.scopeId), GitMissingError);

  // The destination rules still hold without Git.
  await assert.rejects(
    f.service.create({ parent: f.base, folder: 'New KB' }),
    /already exists|同じ名前のフォルダ/,
  );
});

test('without Git an existing folder, even a checkout, can be registered as a folder', async (t) => {
  const f = await fixture(t);
  const plain = path.join(f.base, 'Plain');
  await mkdir(plain);
  await writeFile(path.join(plain, 'note.md'), '# Note\n');
  const checkout = path.join(f.base, 'Checkout');
  await mkdir(path.join(checkout, '.git'), { recursive: true });
  for (const folder of [plain, checkout]) {
    const info = await inspectRepository(folder, missing());
    assert.equal(info.kind, 'folder');
    assert.match(info.detail!, /without Git|Git を使わず/);
  }
  const file = path.join(f.base, 'file.md');
  await writeFile(file, '# File\n');
  assert.equal((await inspectRepository(file, missing())).kind, 'unavailable');

  const space = await f.files.register(plain, 'Plain', 'personal');
  assert.equal((await f.service.status(space.scopeId)).missing, true);
  await assert.rejects(
    f.service.clone({ url: 'https://github.com/octo/kb.git', parent: f.base, name: 'Clone' }),
    GitMissingError,
  );
});

test("macOS's git without the Command Line Tools reads as Git not installed", () => {
  const invalidPath = [
    'xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun',
  ].join('\n');
  const requested = [
    'xcode-select: note: No developer tools were found, requesting install.',
    'If developer tools are located at a non-default location on disk, use `sudo xcode-select --switch path/to/Xcode.app` to specify the Xcode that you wish to use for command line developer tools, and cancel the installation dialog.',
    'See `man xcode-select` for more details.',
  ].join('\n');
  const removedXcode =
    'xcrun: error: active developer path ("/Applications/Xcode.app/Contents/Developer") does not exist';
  for (const diagnostic of [invalidPath, requested, removedXcode]) {
    assert.equal(noDeveloperTools(['--version'], diagnostic, 'darwin'), true);
    assert.equal(noDeveloperTools(['rev-parse', '--show-toplevel'], diagnostic, 'darwin'), true);
    assert.equal(
      noDeveloperTools(['-c', 'credential.helper=', 'ls-remote', 'origin'], diagnostic, 'darwin'),
      true,
    );
    // Elsewhere, and from a command whose hooks may run such a tool, it is Git's own failure.
    assert.equal(noDeveloperTools(['--version'], diagnostic, 'linux'), false);
    assert.equal(noDeveloperTools(['commit', '--file=-'], diagnostic, 'darwin'), false);
    assert.equal(noDeveloperTools(['-c', 'x=y', 'push', 'origin'], diagnostic, 'darwin'), false);
  }
  assert.equal(
    noDeveloperTools(
      ['status'],
      'fatal: not a git repository (or any of the parent directories): .git',
      'darwin',
    ),
    false,
  );
  assert.equal(noDeveloperTools(['status'], `warning: something\n${invalidPath}`, 'darwin'), false);
  assert.match(
    new GitMissingError(true).message,
    /Command Line Developer Tools|コマンドライン・デベロッパ・ツール/,
  );
});
