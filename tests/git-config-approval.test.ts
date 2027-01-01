import './fixtures/own-git-config';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  approveGitConfig,
  configEntries,
  GitConfigApprovals,
  gitConfigRuns,
} from '../src/git/config-approval';
import { GitProcess } from '../src/git/process';

async function repository(t: test.TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori git config '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  await mkdir(root);
  execFileSync('git', ['init', '--quiet', root]);
  return { base, root };
}

test('a plain repository needs no leave; one whose configuration or hooks run programs is named with them', async (t) => {
  // Keys as Git compares them: sections and names in lower case, a subsection as written.
  for (const [text, entries] of [
    ['[core]\n\thooksPath = .h\n', [['core.hookspath', '.h']]],
    ['[filter "LFS"]\n  clean = x %f\n', [['filter.LFS.clean', 'x %f']]],
    ['[includeIf "gitdir:~/"]\npath = a\n', [['includeif.gitdir:~/.path', 'a']]],
    ['[credential] helper\n', [['credential.helper', 'true']]],
    ['[core]\n\tsshCommand = foo \\\nbar\n', [['core.sshcommand', 'foo bar']]],
  ] as const)
    assert.deepEqual(configEntries(text), entries, text);

  const { root } = await repository(t);
  assert.equal(await gitConfigRuns(root), undefined);
  await writeFile(
    path.join(root, '.git', 'config'),
    '[filter "x"]\n\tclean = run-me\n[protocol "ext"]\n\tallow = always\n',
    { flag: 'a' },
  );
  await writeFile(path.join(root, '.git', 'config.worktree'), '[core]\n\thooksPath = elsewhere\n');
  await writeFile(path.join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n');
  assert.deepEqual((await gitConfigRuns(root))?.found, [
    'filter.x.clean = run-me',
    'protocol.ext.allow = always',
    'core.hookspath = elsewhere',
    'hooks/pre-commit',
  ]);

  // A command longer than what is shown of it still counts whole.
  const digest = async (command: string) => {
    await writeFile(
      path.join(root, '.git', 'config.worktree'),
      `[core]\n\tsshCommand = ${command}\n`,
    );
    return (await gitConfigRuns(root))?.digest;
  };
  const long = 'x'.repeat(220);
  assert.notEqual(await digest(long + 'A'), await digest(long + 'B'));
});

test('Git does not run where the person refused, and asks once when they allow', async (t) => {
  const { base, root } = await repository(t);
  await writeFile(path.join(root, '.git', 'config'), '[core]\n\tsshCommand = run-me\n', {
    flag: 'a',
  });
  const asked: string[][] = [];
  let answer = false;
  approveGitConfig(
    new GitConfigApprovals(path.join(base, 'data', 'git.json'), async (_folder, found) => {
      asked.push(found);
      return answer;
    }),
  );
  t.after(() => approveGitConfig(undefined));
  const git = new GitProcess();
  t.after(() => git.close());
  await assert.rejects(git.run(root, ['status', '--porcelain']), /許可されていない|not allowed/);
  // A refusal is remembered for the session: automatic reads do not ask again.
  await assert.rejects(git.run(root, ['status', '--porcelain']), /許可されていない|not allowed/);
  assert.equal(asked.length, 1);
  approveGitConfig(
    new GitConfigApprovals(path.join(base, 'data', 'git.json'), async (_folder, found) => {
      asked.push(found);
      return (answer = true);
    }),
  );
  assert.equal(await git.run(root, ['status', '--porcelain']), '');
  assert.equal(await git.run(root, ['status', '--porcelain']), '');
  assert.equal(asked.length, 2);
});

test('Git asks again, and does not run, once what the person allowed has changed', async (t) => {
  const { base, root } = await repository(t);
  const ran = path.join(base, 'ran');
  const hook = path.join(root, '.git', 'hooks', 'pre-commit');
  const configured = (command: string) =>
    execFileSync('git', ['-C', root, 'config', 'core.sshCommand', command]);
  const hooked = (word: string) =>
    writeFile(hook, `#!/bin/sh\necho ${word} >> '${ran}'\n`, { mode: 0o755 });
  for (const [key, value] of [
    ['user.name', 'Fixture'],
    ['user.email', 'fixture@example.invalid'],
    ['commit.gpgsign', 'false'],
  ])
    execFileSync('git', ['-C', root, 'config', key, value]);
  configured('ssh -4');
  await hooked('first');
  const asked: string[][] = [];
  let answer = true;
  approveGitConfig(
    new GitConfigApprovals(path.join(base, 'data', 'git.json'), async (_folder, found) => {
      asked.push(found);
      return answer;
    }),
  );
  t.after(() => approveGitConfig(undefined));
  const git = new GitProcess();
  t.after(() => git.close());
  const commit = () => git.run(root, ['commit', '--allow-empty', '-m', 'One more']);
  const commits = () =>
    execFileSync('git', ['-C', root, 'rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim();
  await commit();
  assert.equal(await readFile(ran, 'utf8'), 'first\n');

  answer = false;
  // The hook keeps its name and its command its key: only what they run is another.
  await hooked('second');
  await assert.rejects(commit(), /許可されていない|not allowed/);
  await hooked('first');
  configured('ssh -4 -o ProxyCommand=other');
  await assert.rejects(commit(), /許可されていない|not allowed/);
  assert.equal(await readFile(ran, 'utf8'), 'first\n');
  assert.equal(commits(), '1');
  assert.deepEqual(asked, [
    ['core.sshcommand = ssh -4', 'hooks/pre-commit'],
    ['core.sshcommand = ssh -4', 'hooks/pre-commit'],
    ['core.sshcommand = ssh -4 -o ProxyCommand=other', 'hooks/pre-commit'],
  ]);
});
