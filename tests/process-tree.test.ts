import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  descendantsOf,
  killTree,
  launch,
  liveChildren,
  parseListing,
  version,
} from '../src/agents/process';
import { Tail } from '../src/agents/tail';

const posix = { skip: process.platform === 'win32' && 'POSIX process groups and ps' };
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  return true;
};
/** Whether the process is still running, apart from a zombie its reaper has not collected. */
async function running(pid: number) {
  if (!alive(pid)) return false;
  const { stdout } = await promisify(execFile)('ps', ['-o', 'stat=', '-p', String(pid)]).catch(
    () => ({ stdout: '' }),
  );
  return stdout.trim() !== '' && !stdout.trim().startsWith('Z');
}
async function until(check: () => Promise<boolean> | boolean, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return check();
}
/**
 * A child that starts a grandchild in its own session, which prints its pid, and then waits.
 * With `ignores`, neither ends when asked to, and the child prints that it was asked.
 */
const parentScript = (ignores: boolean) => `
  const { spawn } = require('node:child_process');
  ${ignores ? "process.on('SIGTERM', () => console.log('asked to stop'));" : ''}
  const script = ${JSON.stringify(`${ignores ? "trap '' TERM; " : ''}echo $$; exec sleep 600`)};
  spawn('/bin/sh', ['-c', script], { detached: true, stdio: ['ignore', 'inherit', 'ignore'] }).unref();
  setInterval(() => {}, 1000);
`;
/** Launches `parentScript` and gives the grandchild's pid; neither outlives the test. */
async function family(t: TestContext, ignores: boolean) {
  const child = launch(process.execPath, ['-e', parentScript(ignores)], process.cwd());
  const grandchild = Number(await line(child, /^\d+$/));
  t.after(() => {
    for (const pid of [child.pid!, grandchild])
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Ended, as it should have.
      }
  });
  assert.ok(await running(grandchild));
  return { child, grandchild };
}
/** The first line the child prints that matches. */
function line(child: ReturnType<typeof launch>, pattern: RegExp) {
  return new Promise<string>((resolve) => {
    let text = '';
    child.stdout!.on('data', (chunk) => {
      text += chunk;
      const found = text
        .split('\n')
        .slice(0, -1)
        .find((item) => pattern.test(item));
      if (found) resolve(found);
    });
  });
}

test(
  'What a process started is found in a ps listing, each with the start time that tells it from a later one with its pid',
  posix,
  async () => {
    const listing = parseListing(
      '  1 0 Tue Oct  7 05:00:00 2026\n 10 1 Tue Oct  7 05:01:00 2026\n 11 10 Tue Oct  7 05:02:00 2026\n 12 10 Tue Oct  7 05:02:00 2026\n 20 11 Tue Oct  7 05:03:00 2026\n 30 2 Tue Oct  7 05:04:00 2026\n',
    );
    assert.deepEqual(listing.get(11), { ppid: 10, start: 'Tue Oct  7 05:02:00 2026' });
    // A ps that cannot print the start time still says what started what.
    const without = parseListing('  1 0\n 10 1\n 11 10\n 12 10\n 20 11\n 30 2\n');
    assert.deepEqual(without.get(11), { ppid: 10, start: '' });
    for (const [pid, under] of [
      [10, [11, 12, 20]],
      [30, []],
      [99, []],
    ] as const)
      for (const text of [listing, without])
        assert.deepEqual(
          descendantsOf(pid, text).sort((a, b) => a - b),
          under,
          `under ${pid}`,
        );
    // The ps of this system gives this process a start time.
    const { stdout } = await promisify(execFile)('ps', ['-A', '-o', 'pid=,ppid=,lstart=']);
    const me = parseListing(stdout).get(process.pid);
    assert.ok(me && me.start.length > 0, stdout.slice(0, 200));
  },
);

// The grace period passes only when a test lets it: `killTree` waits on the clock below.
test(
  'Stopping a child also stops a grandchild that moved to its own session, without waiting once the child has ended',
  { ...posix, timeout: 15000 },
  async (t) => {
    const { child, grandchild } = await family(t, false);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    await killTree(child);
    t.mock.timers.reset();
    assert.ok(child.exitCode !== null || child.signalCode !== null, 'the child has ended');
    assert.ok(await until(async () => !(await running(grandchild)), 5000), 'the grandchild too');
    assert.ok(!liveChildren().includes(child), 'its pid is not killed again when irori ends');
  },
);

test(
  'A child that ignores SIGTERM is killed when the grace period ends, with what it started',
  { ...posix, timeout: 15000 },
  async (t) => {
    const { child, grandchild } = await family(t, true);
    const asked = line(child, /^asked to stop$/);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const stopped = killTree(child);
    await asked;
    // It has two seconds at least to end by itself.
    t.mock.timers.tick(2000);
    assert.ok(await running(child.pid!), 'not killed within the grace period');
    assert.ok(await running(grandchild));
    t.mock.timers.tick(4000);
    await stopped;
    t.mock.timers.reset();
    assert.ok(await until(async () => !(await running(child.pid!)), 5000), 'the child is gone');
    assert.ok(
      await until(async () => !(await running(grandchild)), 5000),
      'the grandchild is gone',
    );
  },
);

test(
  'Children still running when the process ends are killed by its exit handler',
  { ...posix, timeout: 20000 },
  async () => {
    const script = `
      import { launch } from ${JSON.stringify(new URL('../src/agents/process.ts', import.meta.url).href)};
      const child = launch(process.execPath, ['-e', ${JSON.stringify(parentScript(true))}], process.cwd());
      child.stdout.once('data', (chunk) =>
        process.stdout.write(child.pid + ' ' + chunk, () => process.exit(0)));
    `;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      { timeout: 15000 },
    );
    const [child, grandchild] = stdout.trim().split(/\s+/).map(Number);
    assert.ok(child > 0 && grandchild > 0, stdout);
    assert.ok(await until(async () => !(await running(child)), 3000), 'the child is gone');
    assert.ok(
      await until(async () => !(await running(grandchild)), 3000),
      'the grandchild is gone',
    );
  },
);

test('A CLI is asked its version once per installed executable', posix, async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori version cache '));
  const previous = process.env.PATH;
  process.env.PATH = base + path.delimiter + previous;
  t.after(async () => {
    process.env.PATH = previous;
    await rm(base, { recursive: true, force: true });
  });
  const tool = path.join(base, 'irori-fixture-cli');
  const log = path.join(base, 'asked.log');
  const install = (answer: string) =>
    writeFile(
      tool,
      `#!/bin/sh\necho asked >> ${JSON.stringify(log)}\necho ${JSON.stringify(answer)}\n`,
      { mode: 0o700 },
    );
  await install('1.0.0');
  assert.equal(await version('irori-fixture-cli'), '1.0.0');
  assert.equal(await version('irori-fixture-cli'), '1.0.0');
  assert.equal((await readFile(log, 'utf8')).trim().split('\n').length, 1, 'asked once');
  // An updated executable, here one of another size, is asked again.
  await install('1.1.0-updated');
  assert.equal(await version('irori-fixture-cli'), '1.1.0-updated');
  assert.equal((await readFile(log, 'utf8')).trim().split('\n').length, 2);
  // A failing one is not remembered.
  await rm(tool);
  await assert.rejects(version('irori-fixture-cli'));
  await install('2.0.0');
  assert.equal(await version('irori-fixture-cli'), '2.0.0');
});

test('However much a program printed, its last characters are kept, in order', () => {
  const tail = new Tail(10);
  tail.add('abc');
  assert.equal(tail.toString(), 'abc');
  for (let n = 0; n < 1000; n++) tail.add(String(n % 10));
  assert.equal(tail.toString().length, 10);
  assert.equal(tail.toString(), '0123456789');
  tail.add('xyz');
  assert.equal(tail.toString(), '3456789xyz');
  tail.clear();
  assert.equal(tail.toString(), '');
});
