import './fixtures/own-git-config';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { FileService } from '../src/host/files';
import { GitProcess } from '../src/git/process';
import { GitService } from '../src/git/service';
import { lineKey } from '../src/knowledge/authorship';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

class CountingGit extends GitProcess {
  calls: string[][] = [];
  pause?: { started: ReturnType<typeof gate>; resume: ReturnType<typeof gate> };
  pauseLog?: { started: ReturnType<typeof gate>; resume: ReturnType<typeof gate> };
  pauseFetch?: { started: ReturnType<typeof gate>; resume: ReturnType<typeof gate> };
  failStatus = false;
  override async run(cwd: string, args: string[], options?: Parameters<GitProcess['run']>[2]) {
    this.calls.push(args);
    if (args[0] === 'fetch' && options?.network && this.pauseFetch) {
      const pause = this.pauseFetch;
      this.pauseFetch = undefined;
      pause.started.release();
      await pause.resume.wait;
    }
    if (args[0] === 'status' && this.failStatus) {
      this.failStatus = false;
      throw Error('Temporary status failure');
    }
    const output = await super.run(cwd, args, options);
    if (args[0] === 'status' && this.pause) {
      const pause = this.pause;
      this.pause = undefined;
      pause.started.release();
      await pause.resume.wait;
    }
    if (args[0] === 'log' && this.pauseLog) {
      const pause = this.pauseLog;
      this.pauseLog = undefined;
      pause.started.release();
      await pause.resume.wait;
    }
    return output;
  }
  count(command: string) {
    return this.calls.filter((args) => args[0] === command).length;
  }
}

function git(root: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd: root, encoding: 'utf8' },
  ).trimEnd();
}

function attach(root: string, line: number) {
  const oid = git(root, 'rev-parse', 'HEAD');
  const text = `note.md\n  h_0123456789abcd ${line}\n---\n${JSON.stringify({
    schema_version: 'authorship/3.0.0',
    base_commit_sha: oid,
    prompts: {},
    humans: { h_0123456789abcd: { author: 'Fixture <fixture@example.invalid>' } },
  })}\n`;
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'notes',
      '--ref=ai',
      'add',
      '-f',
      '-F',
      '-',
      oid,
    ],
    { cwd: root, input: text, stdio: ['pipe', 'pipe', 'pipe'] },
  );
}

/** The files stand-ins wrote in `base`, once they show the state asked for. */
async function waitFor(base: string, predicate: (names: string[]) => boolean) {
  const deadline = Date.now() + 40_000;
  for (;;) {
    const names = await readdir(base);
    if (predicate(names)) return names;
    if (Date.now() > deadline) throw Error(`The stand-ins did not get there: ${names.join(', ')}`);
    await delay(10);
  }
}

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-host-git-'));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  git(root, 'init', '-b', 'main');
  const space = await files.register(root, 'Fixture', 'personal');
  await writeFile(path.join(root, 'note.md'), 'Original paragraph.\nSecond paragraph.\n');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Initial');
  const process = new CountingGit();
  const service = new GitService(files, () => true, undefined, process);
  t.after(async () => {
    await service.close();
    await rm(base, { recursive: true, force: true });
  });
  return { root, space, process, service };
}

test('A burst of status requests costs one read, one that arrives during a read gets a newer one, and a failure can be retried', async (t) => {
  const { root, space, process, service } = await fixture(t);
  const burst = () => Array.from({ length: 20 }, () => service.status(space.scopeId));
  const together = await Promise.all(burst());
  assert.equal(process.count('status'), 1);
  assert.ok(together.every((result) => result.version === together[0].version));

  // Requests during a read share one follow-up, and requests during that one share another.
  const firstPause = { started: gate(), resume: gate() };
  const secondPause = { started: gate(), resume: gate() };
  t.after(firstPause.resume.release);
  t.after(secondPause.resume.release);
  process.pause = firstPause;
  const first = service.status(space.scopeId);
  await firstPause.started.wait;
  await writeFile(path.join(root, 'note.md'), 'Edited paragraph.\n');
  const during = burst();
  process.pause = secondPause;
  firstPause.resume.release();
  await secondPause.started.wait;
  await writeFile(path.join(root, 'last-write.md'), 'The agent finished writing.\n');
  const later = burst();
  secondPause.resume.release();
  for (const result of await Promise.all([first, ...during, ...later]))
    assert.deepEqual(result.changes.map((change) => change.path).sort(), [
      'last-write.md',
      'note.md',
    ]);
  assert.equal(process.count('status'), 1 + 3);

  process.failStatus = true;
  await assert.rejects(service.status(space.scopeId), /Temporary status failure/);
  assert.equal((await service.status(space.scopeId)).available, true);
  assert.equal(process.count('status'), 1 + 3 + 2);
});

test('A status read overlapping a mutation never returns its pre-mutation index', async (t) => {
  const { root, space, process, service } = await fixture(t);
  await writeFile(path.join(root, 'note.md'), 'Edited paragraph.\n');
  const before = await service.status(space.scopeId);
  const diff = await service.diff(space.scopeId, 'note.md', false);
  const pause = { started: gate(), resume: gate() };
  t.after(pause.resume.release);
  process.pause = pause;
  const pending = service.status(space.scopeId);
  await pause.started.wait;
  const staged = await service.stage(space.scopeId, 'note.md', true, diff.version);
  assert.equal(staged.changes.find((change) => change.path === 'note.md')!.index, 'M');
  const after = service.status(space.scopeId);
  pause.resume.release();
  for (const status of await Promise.all([pending, after])) {
    const change = status.changes.find((change) => change.path === 'note.md')!;
    assert.equal(change.index, 'M');
    assert.equal(change.worktree, ' ');
    assert.notEqual(status.version, before.version);
  }
});

test(
  'Status answers while fetches wait on the network, one read each time, and shows when they are done',
  { timeout: 60_000 },
  async (t) => {
    const firstPause = { started: gate(), resume: gate() };
    const secondPause = { started: gate(), resume: gate() };
    t.after(firstPause.resume.release);
    t.after(secondPause.resume.release);
    const { root, space, process, service } = await fixture(t);
    const remote = path.join(path.dirname(root), 'origin.git');
    git(root, 'clone', '--bare', root, remote);
    git(root, 'remote', 'add', 'origin', remote);
    git(root, 'fetch', 'origin');
    git(root, 'branch', '--set-upstream-to=origin/main');
    const before = await service.status(space.scopeId);
    process.pauseFetch = firstPause;
    const first = service.sync(space.scopeId, 'fetch', before.version);
    await firstPause.started.wait;
    process.pauseFetch = secondPause;
    const second = service.sync(space.scopeId, 'fetch', before.version);

    // A status that waited for the fetch would never answer here. Nor does a waiting
    // fetch make it read again and again: two questions are two reads.
    const count = process.count('status');
    for (const asked of [1, 2]) {
      const status = await service.status(space.scopeId);
      assert.equal(status.version, before.version);
      assert.equal(status.fetchedAt, undefined);
      assert.equal(process.count('status'), count + asked);
    }
    firstPause.resume.release();
    await secondPause.started.wait;
    const between = await service.status(space.scopeId);
    assert.ok(between.available && between.fetchedAt);
    secondPause.resume.release();
    for (const status of await Promise.all([first, second])) assert.ok(status.fetchedAt);
    assert.ok((await service.status(space.scopeId)).fetchedAt! >= between.fetchedAt);
  },
);

test('The lines a person wrote are read again only when the commit, the notes or the path changes', async (t) => {
  const { root, space, process, service } = await fixture(t);
  const noted = () => service.noted(space.scopeId, 'note.md');
  const original = new Set([lineKey('Original paragraph.')!]);
  const second = new Set([lineKey('Second paragraph.')!]);
  attach(root, 1);
  const results = await Promise.all(Array.from({ length: 12 }, noted));
  for (const keys of results) assert.deepEqual(keys, original);
  assert.equal(process.count('log'), 1);
  assert.equal(process.count('cat-file'), 1);
  results[0].clear();
  await writeFile(path.join(root, 'note.md'), 'Working copy edit.\n');
  assert.deepEqual(await noted(), original);
  assert.equal(process.count('log'), 1);
  attach(root, 2);
  assert.deepEqual(await noted(), second);
  assert.equal(process.count('log'), 2);

  // Notes that move during a read: everyone waiting gets the newest, for one more read.
  attach(root, 1);
  const pause = { started: gate(), resume: gate() };
  t.after(pause.resume.release);
  process.pauseLog = pause;
  const reading = noted();
  await pause.started.wait;
  attach(root, 2);
  const joined = noted();
  pause.resume.release();
  for (const keys of await Promise.all([reading, joined])) assert.deepEqual(keys, second);
  assert.equal(process.count('log'), 4);
  assert.deepEqual(await noted(), second);
  assert.equal(process.count('log'), 4);

  await service.noted(space.scopeId, 'other.md');
  assert.equal(process.count('log'), 5);
  git(root, 'add', 'note.md');
  git(root, 'commit', '-m', 'Changed HEAD');
  await noted();
  assert.equal(process.count('log'), 6);
});

test(
  'At most four Git processes run at once, and closing ends those running and refuses those waiting',
  { skip: process.platform === 'win32' && 'the stand-in for Git is a script', timeout: 60_000 },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori-git-process-'));
    const command = path.join(base, 'git-fixture');
    await writeFile(
      command,
      `#!/usr/bin/env node
const fs = require('node:fs');
const label = process.argv.at(-1);
fs.writeFileSync('started-' + label, '');
const active = 'active-' + process.pid;
fs.writeFileSync(active, '');
setInterval(() => {
  if (fs.existsSync('release')) {
    fs.unlinkSync(active);
    process.stdout.write('done');
    process.exit(0);
  }
}, 10);
`,
    );
    await chmod(command, 0o700);
    const first = new GitProcess(command),
      second = new GitProcess(command);
    t.after(async () => {
      await first.close();
      await second.close();
      await rm(base, { recursive: true, force: true });
    });
    const calls = [
      ...Array.from({ length: 8 }, (_, index) => first.run(base, [`a${index}`])),
      ...Array.from({ length: 8 }, (_, index) => second.run(base, [`b${index}`])),
    ];
    const settled = Promise.allSettled(calls);
    // A child writes its `started-` file, then its `active-` one: both are waited for.
    const started = await waitFor(
      base,
      (names) =>
        names.filter((name) => name.startsWith('started-')).length === 4 &&
        names.filter((name) => name.startsWith('active-')).length >= 4,
    );
    assert.equal(started.filter((name) => name.startsWith('active-')).length, 4);
    await first.close();
    const resumed = await waitFor(
      base,
      (names) => names.filter((name) => name.startsWith('started-b')).length === 4,
    );
    assert.equal(resumed.filter((name) => name.startsWith('started-a')).length, 4);
    await assert.rejects(first.run(base, ['closed']), /closed/);
    await writeFile(path.join(base, 'release'), '');
    const results = await settled;
    assert.ok(results.slice(0, 8).every((result) => result.status === 'rejected'));
    assert.ok(
      results.slice(8).every((result) => result.status === 'fulfilled' && result.value === 'done'),
    );
  },
);

test(
  'Waiting network operations leave local reads of Git runnable',
  { skip: process.platform === 'win32' && 'the stand-in for Git is a script', timeout: 60_000 },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori-git-network-slots-'));
    const command = path.join(base, 'git-fixture');
    await writeFile(
      command,
      `#!/usr/bin/env node
const fs = require('node:fs');
const label = process.argv.at(-1);
fs.writeFileSync('started-' + label, '');
if (label.startsWith('network')) setInterval(() => {}, 1000);
else { process.stdout.write('local'); process.exit(0); }
`,
    );
    await chmod(command, 0o700);
    const network = new GitProcess(command),
      local = new GitProcess(command);
    t.after(async () => {
      await network.close();
      await local.close();
      await rm(base, { recursive: true, force: true });
    });
    const calls = Array.from({ length: 4 }, (_, index) =>
      network.run(base, [`network${index}`], { network: true }),
    );
    const settled = Promise.allSettled(calls);
    const started = (names: string[]) =>
      names.filter((name) => name.startsWith('started-network')).length;
    await waitFor(base, (names) => started(names) >= 2);
    assert.equal(await local.run(base, ['status']), 'local');
    assert.equal(await local.run(base, ['inspectRepository'], { inspection: true }), 'local');
    assert.equal(started(await readdir(base)), 2);
    await network.close();
    await settled;
  },
);

test(
  'A Git that hangs, or prints more than irori takes in, is ended with its reason',
  { skip: process.platform === 'win32' && 'the stand-in for Git is a script', timeout: 60_000 },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori-git-bounds-'));
    const command = path.join(base, 'git-fixture');
    await writeFile(
      command,
      `#!/usr/bin/env node
const fs = require('node:fs');
const [label, count] = process.argv.at(-1).split('=');
fs.writeFileSync('pid-' + label + '.part', String(process.pid));
fs.renameSync('pid-' + label + '.part', 'pid-' + label);
if (label.startsWith('print')) {
  let left = Number(count);
  const print = () => {
    while (left > 0) {
      const size = Math.min(left, 65536);
      left -= size;
      if (!process.stdout.write(Buffer.alloc(size, 'x'))) return process.stdout.once('drain', print);
    }
  };
  print();
} else setInterval(() => {
  if (label.startsWith('slow') && fs.existsSync('answer')) {
    process.stdout.write('done');
    process.exit(0);
  }
}, 10);
`,
    );
    await chmod(command, 0o700);
    const fixture = new GitProcess(command);
    t.after(async () => {
      await fixture.close();
      await rm(base, { recursive: true, force: true });
    });
    /** The stand-in has ended, and not only irori's wait for it. */
    const ended = async (label: string) => {
      const pid = Number(await readFile(path.join(base, `pid-${label}`), 'utf8'));
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, label);
    };
    const MiB = 1024 * 1024;
    for (const { says, options, time, most } of [
      { says: 'here', options: {}, time: 30_000, most: 4 * MiB },
      { says: 'network', options: { network: true }, time: 90_000, most: 4 * MiB },
      { says: 'inspection', options: { inspection: true }, time: 8_000, most: MiB },
    ]) {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const slow = fixture.run(base, [`slow-${says}`], options);
      const hung = assert.rejects(fixture.run(base, [`hang-${says}`], options), /時間切れ/, says);
      await waitFor(
        base,
        (names) => names.includes(`pid-slow-${says}`) && names.includes(`pid-hang-${says}`),
      );
      // One that answers at the last moment is not cut off.
      t.mock.timers.tick(time - 1);
      await writeFile(path.join(base, 'answer'), '');
      assert.equal(await slow, 'done', says);
      t.mock.timers.tick(1);
      await hung;
      await ended(`hang-${says}`);
      t.mock.timers.reset();
      await rm(path.join(base, 'answer'));

      const all = await fixture.run(base, [`print-all-${says}=${most}`], options);
      assert.equal(all.length, most, says);
      for (const [much, count] of [
        ['more', most + 1],
        ['endless', Infinity],
      ] as const) {
        const label = `print-${much}-${says}`;
        await assert.rejects(
          fixture.run(base, [`${label}=${count}`], options),
          /表示上限を超えました/,
          label,
        );
        await ended(label);
      }
    }
  },
);
