import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, rm, chmod } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { GitHubCli } from '../src/git/github';
import { GitService } from '../src/git/service';
import { FileService } from '../src/host/files';
import { GitProcess, gitInstalled } from '../src/git/process';
import { repositoryFolder, setupSources, vaultFolderName } from '../src/domain/setup';
import { githubRepositoryURL } from '../src/domain/irori-command';
import { githubCloneURL } from '../src/domain/git';

async function base(t: any) {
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
  assert.equal(repositoryFolder('https://github.com/team/knowledge.git'), 'knowledge');
  assert.equal(repositoryFolder('git@github.com:team/kb.git'), 'kb');
  // A repository chosen from the list is cloned over HTTPS, which irori's Git signs in to with gh.
  assert.ok(githubCloneURL(githubRepositoryURL('team/knowledge')));
});

test('the guide prepares one vault: without Git only what ordinary folders can do', () => {
  assert.deepEqual(setupSources.plain, ['create', 'folder']);
  assert.deepEqual(setupSources.git, ['create', 'clone', 'folder']);
});

test('the repositories the account reaches come from one page of GitHub, invalid ones left out', async (t) => {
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
  await writeFile(gh, `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\ncat <<'JSON'\n${answer}\nJSON\n`);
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
});

test('signed out, the repository list says how to sign in', async (t) => {
  const dir = await base(t);
  const gh = path.join(dir, 'gh');
  await writeFile(
    gh,
    `#!/bin/sh\necho 'To get started with GitHub CLI, please run:  gh auth login' >&2\nexit 4\n`,
  );
  await chmod(gh, 0o755);
  await assert.rejects(new GitHubCli(async () => gh).repositories(), /gh auth login/);
  await assert.rejects(new GitHubCli(async () => undefined).repositories(), /gh auth login/);
});

test('the guide finds Git when it starts and none when it is missing', async (t) => {
  const dir = await base(t);
  assert.equal(await gitInstalled(dir), true);
  assert.equal(
    await gitInstalled(dir, new GitProcess('irori-git-not-installed', async () => undefined)),
    false,
  );
  const broken = path.join(dir, 'git');
  await writeFile(broken, '#!/bin/sh\nexit 1\n');
  await chmod(broken, 0o755);
  assert.equal(await gitInstalled(dir, new GitProcess(broken, async () => undefined)), false);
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
  // Without the choice a new vault is still a repository.
  const repository = await service.create({ parent: dir, folder: 'Repo' });
  assert.deepEqual(await readdir(repository), ['.git']);
});
