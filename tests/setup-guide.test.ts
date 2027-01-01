import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, rm, chmod } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { GitHubCli } from '../src/git/github';
import { GitService } from '../src/git/service';
import { FileService } from '../src/host/files';
import { GitProcess, gitInstalled } from '../src/git/process';
import { repositoryFolder, vaultFolderName } from '../src/domain/setup';
import { githubRepositoryURL } from '../src/domain/irori-command';
import {
  githubCloneURL,
  githubRepository,
  repositoryFolder as contentsFolder,
} from '../src/domain/git';

const posix = {
  skip: process.platform === 'win32' && 'the stand-in CLI is a POSIX shell script',
};

async function base(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'irori setup 日本語 '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('a vault name becomes a folder name the new-folder rules accept', () => {
  assert.equal(vaultFolderName('マイノート'), 'マイノート');
  assert.equal(vaultFolderName('My notes'), 'My notes');
  assert.equal(vaultFolderName('  team/notes: 2026?  '), 'team-notes- 2026-');
  assert.equal(vaultFolderName('.hidden.'), 'hidden');
  assert.equal(vaultFolderName('...'), '');
  assert.equal(vaultFolderName('a'.repeat(130)).length, 120);
  // What the host refuses: separators, reserved characters, a leading dot, a trailing dot or space.
  for (const name of ['a/b', 'a\\b', 'x:y', '<k>', '"q"', 'p|q', '.git', 'end.', 'end '])
    assert.doesNotMatch(vaultFolderName(name), /[\\/:*?"<>|]|^\.|[. ]$/, name);
});

test('a clone goes into a folder named after the repository', () => {
  assert.equal(repositoryFolder('team/knowledge'), 'knowledge');
  // The guide and the start screen name a vault's folder; contents name a connection's.
  for (const named of [repositoryFolder, contentsFolder]) {
    assert.equal(named('https://github.com/team/knowledge.git'), 'knowledge');
    assert.equal(named('git@github.com:team/kb.git'), 'kb');
  }
  // `..` is no repository of GitHub's and names no folder.
  assert.equal(githubRepository('git@github.com:octo/..'), undefined);
  assert.equal(contentsFolder('git@github.com:octo/..'), '');
  // A repository chosen from the list is cloned over HTTPS, which irori's Git signs in to with gh.
  assert.ok(githubCloneURL(githubRepositoryURL('team/knowledge')));
});

test(
  'the repositories the account reaches come from one page of GitHub, invalid ones left out',
  posix,
  async (t) => {
    const dir = await base(t);
    const log = path.join(dir, 'gh.log');
    const answer = JSON.stringify([
      { name: 'me/notes', private: true, description: ' My notes ' },
      { name: 'team/knowledge', private: false, description: '' },
      { name: 'bad/na me', private: false, description: '' },
      { name: '-bad/repo', private: false, description: '' },
      { name: 'a/b/c', private: false, description: '' },
      { name: 7 },
    ]);
    const gh = path.join(dir, 'gh');
    await writeFile(
      gh,
      `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\ncat <<'JSON'\n${answer}\nJSON\n`,
    );
    await chmod(gh, 0o755);
    const repositories = await new GitHubCli(async () => gh).repositories();
    assert.deepEqual(repositories, [
      { name: 'me/notes', private: true, description: 'My notes' },
      { name: 'team/knowledge', private: false, description: '' },
    ]);
    const args = (await readFile(log, 'utf8')).split('\n');
    assert.equal(args[0], 'api');
    assert.match(args[1], /^user\/repos\?per_page=100&sort=pushed&affiliation=/);
    assert.match(args[3], /select\(\.archived \| not\)/);
  },
);

test('the guide finds Git when it starts and none when it is missing', posix, async (t) => {
  const dir = await base(t);
  const git = async (status: number) => {
    const file = path.join(dir, `git-${status}`);
    await writeFile(file, `#!/bin/sh\nexit ${status}\n`);
    await chmod(file, 0o755);
    return gitInstalled(dir, new GitProcess(file, async () => undefined));
  };
  assert.equal(await git(0), true);
  assert.equal(
    await gitInstalled(dir, new GitProcess('irori-git-not-installed', async () => undefined)),
    false,
  );
  assert.equal(await git(1), false, 'one that does not start');
});

test('a person who keeps notes without Git gets an ordinary folder even where Git is installed', async (t) => {
  const dir = await base(t);
  const files = new FileService(path.join(dir, 'device'));
  await files.init();
  const service = new GitService(files);
  t.after(() => service.close());
  const plain = await service.create({ parent: dir, folder: 'マイノート', git: false });
  assert.deepEqual(await readdir(plain), []);
  const space = await files.register(plain, 'マイノート');
  assert.deepEqual((await readdir(plain)).sort(), ['.gitignore', '.irori']);
  const status = await service.status(space.scopeId);
  assert.equal(status.available, false);
  assert.equal(status.initializable, true, 'Git can be started there later');
});
