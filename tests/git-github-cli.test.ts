import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { cloneStopped } from '../src/domain/git';
import { FileService } from '../src/host/files';
import { GitService } from '../src/git/service';
import { GitProcess, findGitHubCli, gitDetail, githubCredentialConfig } from '../src/git/process';

const refused =
  "fatal: could not read Username for 'https://github.com': terminal prompts disabled";

async function base(t: any) {
  const dir = await mkdtemp(path.join(tmpdir(), 'irori gh 日本語 '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function executable(file: string, body: string) {
  await writeFile(file, `#!/bin/sh\n${body}`);
  await chmod(file, 0o755);
  return file;
}

/**
 * A stand-in for git that records each invocation and answers the way GitHub answers:
 * refused without gh's credential helper, `withGh` once that helper is configured.
 */
async function fakeGit(
  dir: string,
  withGh: { code: number; stderr?: string },
  first = { code: 128, stderr: refused },
) {
  const log = path.join(dir, 'git.log');
  const answer = (a: { code: number; stderr?: string }) =>
    `${a.stderr ? `printf '%s\\n' '${a.stderr.replace(/'/g, `'\\''`)}' >&2; ` : ''}exit ${a.code}`;
  const git = await executable(
    path.join(dir, 'git'),
    `printf '%s\\n' "$*" >> '${log}'\n` +
      `case "$*" in\n  *"credential.https://github.com.helper=!"*) ${answer(withGh)} ;;\n` +
      `  *) ${answer(first)} ;;\nesac\n`,
  );
  const calls = async () =>
    (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean);
  return { git, calls };
}

test('the GitHub CLI fallback explains itself when gh is missing or cannot access the repository', async (t) => {
  const dir = await base(t);
  const missing = await fakeGit(dir, { code: 0 });
  const withoutGh = new GitProcess(missing.git, async () => undefined);
  await assert.rejects(
    withoutGh.run(dir, ['fetch', 'origin'], { network: true }),
    (error: Error) => {
      assert.match(error.message, /gh auth login/);
      assert.match(error.message, /\n\nfatal: could not read Username/);
      return true;
    },
  );
  assert.equal((await missing.calls()).length, 1, 'no retry without gh');

  const other = path.join(dir, 'denied');
  await mkdir(other);
  const denied = await fakeGit(other, {
    code: 128,
    stderr:
      "remote: Repository not found.\nfatal: repository 'https://github.com/org/private.git/' not found",
  });
  const tried = new GitProcess(denied.git, async () => '/opt/gh');
  await assert.rejects(tried.run(dir, ['fetch', 'origin'], { network: true }), /gh auth status/);
  assert.equal((await denied.calls()).length, 2);
});

test("only a network operation HTTPS GitHub refused is tried again, once, with the GitHub CLI's sign-in", async (t) => {
  const dir = await base(t);
  for (const [name, first, options, retried] of [
    ['refused by GitHub', { code: 128, stderr: refused }, { network: true }, true],
    ['not a network operation', { code: 128, stderr: refused }, {}, false],
    [
      'another host',
      {
        code: 128,
        stderr:
          "fatal: could not read Username for 'https://gitlab.com': terminal prompts disabled",
      },
      { network: true },
      false,
    ],
    [
      'over SSH',
      { code: 128, stderr: 'git@github.com: Permission denied (publickey).' },
      { network: true },
      false,
    ],
    [
      'refused for another reason',
      { code: 1, stderr: 'error: failed to push some refs (non-fast-forward)' },
      { network: true },
      false,
    ],
  ] as const) {
    const run = path.join(dir, name);
    await mkdir(run);
    const { git, calls } = await fakeGit(run, { code: 0 }, first);
    const gh = path.join(run, 'gh');
    let asked = false;
    const process = new GitProcess(git, async () => {
      asked = true;
      return gh;
    });
    t.after(() => process.close());
    const operation = process.run(run, ['fetch', 'origin'], options);
    if (retried) await operation;
    else await assert.rejects(operation, name);
    assert.equal(asked, retried, name);
    const [firstCall, retry, ...rest] = await calls();
    assert.doesNotMatch(firstCall, /credential/, name);
    assert.deepEqual(rest, [], name);
    if (!retried) assert.equal(retry, undefined, name);
    else
      assert.ok(
        retry.endsWith(
          `credential.https://github.com.helper= -c credential.https://github.com.helper=!'${gh}' auth git-credential fetch origin`,
        ),
        retry,
      );
  }
});

test("gh's helper replaces a stale helper for github.com only, in real Git", async (t) => {
  const dir = await base(t);
  const gh = await executable(
    path.join(dir, "gh's bin"),
    "cat >/dev/null\nprintf 'username=x-access-token\\npassword=from-gh\\n'\n",
  );
  const global = path.join(dir, 'gitconfig');
  await writeFile(
    global,
    '[credential]\n\thelper = "!f() { cat >/dev/null; echo username=stale; echo password=stale; }; f"\n',
  );
  const fill = (host: string) =>
    execFileSync('git', [...githubCredentialConfig(gh), 'credential', 'fill'], {
      cwd: dir,
      input: `protocol=https\nhost=${host}\n\n`,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: global,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  assert.match(fill('github.com'), /^password=from-gh$/m);
  assert.match(fill('example.com'), /^password=stale$/m);
});

test('Git output shown to a person has credentials and the home directory removed', () => {
  for (const [home, written, shown] of [
    [
      '/home/person',
      [
        'progress\rremote: Counting objects',
        'fatal: unable to access https://person:hunter2@github.com/org/kb.git/',
        'helper said token=abc123 and ghp_0123456789abcdefghijklmnop',
        'github_pat_0123456789abcdefghij_klmn',
        'error: /home/person/KB/.git/config is locked',
      ],
      [
        'fatal: unable to access https://***@github.com/org/kb.git/',
        'helper said token=*** and ***',
        '***',
        'error: ~/KB/.git/config is locked',
      ],
    ],
    // Git for Windows writes the home with either slash, in any letter case.
    [
      'C:\\Users\\Person',
      [
        "Cloning into 'C:/Users/Person/Documents/vault'...",
        "fatal: detected dubious ownership in repository at 'C:/Users/Person/Documents/vault'",
        "error: c:/users/person/Documents/vault/.git/index: unable to open; '/c/Users/Person/vault'",
        'hint: C:\\Users\\Person\\vault and C:\\Users\\Other\\vault',
      ],
      [
        "fatal: detected dubious ownership in repository at '~/Documents/vault'",
        "error: ~/Documents/vault/.git/index: unable to open; '~/vault'",
        'hint: ~\\vault and C:\\Users\\Other\\vault',
      ],
    ],
    // Elsewhere another letter case is another folder.
    ['/home/person', ['at /Home/person/KB and /home/person/KB'], ['at /Home/person/KB and ~/KB']],
  ] as const)
    assert.equal(gitDetail(written.join('\n'), home), shown.join('\n'), home);
});

test('the GitHub CLI is found only as an executable file on the PATH', async (t) => {
  const dir = await base(t);
  const empty = path.join(dir, 'empty'),
    notExecutable = path.join(dir, 'plain'),
    installed = path.join(dir, 'installed');
  await Promise.all([empty, notExecutable, installed].map((d) => mkdir(d)));
  await mkdir(path.join(empty, 'gh'));
  await writeFile(path.join(notExecutable, 'gh'), '');
  await executable(path.join(installed, 'gh'), 'exit 0\n');
  const PATH = ['relative', empty, notExecutable, installed].join(path.delimiter);
  assert.equal(await findGitHubCli({ PATH }, 'linux'), path.join(installed, 'gh'));
  assert.equal(await findGitHubCli({ PATH: empty }, 'linux'), undefined);
});

test('a failed clone removes the empty folder it made; one with files in it is kept, and said to be', async (t) => {
  const dir = await base(t);
  const files = new FileService(path.join(dir, 'device'));
  await files.init();
  const parent = path.join(dir, 'parent');
  await mkdir(parent);
  for (const [name, writes, failure] of [
    ['Empty', '', refused],
    ['Partial', 'touch "$last/partial"', 'fatal: early EOF'],
  ]) {
    const git = await executable(
      path.join(dir, `git ${name}`),
      `for last; do :; done\n${writes}\nprintf '%s\\n' ${JSON.stringify(failure)} >&2\nexit 128\n`,
    );
    const service = new GitService(
      files,
      () => true,
      undefined,
      new GitProcess(git, async () => undefined),
    );
    t.after(() => service.close());
    await assert.rejects(
      service.clone({ url: 'https://github.com/org/kb.git', parent, name }),
      (error: Error) => {
        const [advice, detail] = error.message.split('\n\n');
        assert.equal(/保持|kept/.test(advice), !!writes, name);
        assert.ok(detail.includes(failure), name);
        return true;
      },
    );
  }
  assert.deepEqual(await readdir(parent), ['Partial']);
  assert.deepEqual(await readdir(path.join(parent, 'Partial')), ['partial']);
});

test('a clone that is stopped takes the folder it made with it, and nothing else', async (t) => {
  const dir = await base(t);
  const files = new FileService(path.join(dir, 'device'));
  await files.init();
  const parent = path.join(dir, 'parent');
  await mkdir(path.join(parent, 'Mine'), { recursive: true });
  // It has written something, and would go on for a minute.
  const git = await executable(
    path.join(dir, 'git'),
    `for last; do :; done\ntouch "$last/partial"\nexec sleep 60\n`,
  );
  const service = new GitService(
    files,
    () => true,
    undefined,
    new GitProcess(git, async () => undefined),
  );
  t.after(() => service.close());
  const into = { parent, name: 'KB' };
  const stopped = assert.rejects(
    service.clone({ url: 'https://github.com/org/kb.git', ...into }),
    (error: Error) => error.message === cloneStopped(),
  );
  while (!(await stat(path.join(parent, 'KB', 'partial')).catch(() => undefined)))
    await new Promise((resolve) => setTimeout(resolve, 20));
  // Another folder's clone is not this one.
  service.cancelClone({ parent, name: 'Mine' });
  assert.ok(service.busy);
  service.cancelClone(into);
  await stopped;
  assert.equal(service.busy, false);
  assert.deepEqual(await readdir(parent), ['Mine']);
  // With none under way there is nothing to stop.
  service.cancelClone(into);
});
