import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import diskFs, { promises as fs } from 'node:fs';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SessionWork } from '../src/agents/session-work';
import { checkoutWork } from '../src/agents/remote-work';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { until } from './fixtures/remote-hosts';

const week = 7 * 24 * 60 * 60 * 1000;

async function device(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'irori session work ')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = path.join(root, 'data');
  const base = path.join(root, 'work');
  await mkdir(data);
  await mkdir(base);
  let now = Date.now();
  const start = () => new SessionWork(data, () => now);
  return { base, root, start, work: start(), advance: (ms: number) => (now += ms) };
}

test('A conversation reuses its own scratch and gets a fresh folder after seven idle days', async (t) => {
  const { work, base, advance, start } = await device(t);
  const id = randomUUID();
  await work.cleanup();
  const first = await work.acquire(base, id);
  const scratch = path.join(first.path, 'draft');
  await writeFile(scratch, 'notes');
  await first.release();
  advance(week - 1);
  const restarted = start();
  await restarted.cleanup();
  const again = await restarted.acquire(base, id);
  assert.equal(again.path, first.path);
  assert.equal(await readFile(scratch, 'utf8'), 'notes');
  await again.release();
  advance(week - 1);
  await restarted.cleanup();
  assert.ok((await lstat(first.path)).isDirectory());
  advance(1);
  await restarted.cleanup();
  await assert.rejects(lstat(first.path), { code: 'ENOENT' });
  const fresh = await restarted.acquire(base, id);
  assert.equal(fresh.path, first.path);
  await assert.rejects(lstat(scratch), { code: 'ENOENT' });
  await fresh.release();
});

test('Even a long-running session keeps its work until seven days after the last release', async (t) => {
  const { work, base, advance, start } = await device(t);
  const id = randomUUID();
  const [one, two, other] = await Promise.all([
    work.acquire(base, id),
    start().acquire(base, id),
    work.acquire(base, randomUUID()),
  ]);
  assert.equal(one.path, two.path);
  assert.notEqual(one.path, other.path);
  await Promise.all([one.release(), one.release(), other.release()]);
  advance(week * 2);
  await start().cleanup();
  await assert.rejects(lstat(other.path), { code: 'ENOENT' });
  await two.release();
  advance(week - 1);
  await work.cleanup();
  assert.ok((await lstat(two.path)).isDirectory());
  advance(1);
  await work.cleanup();
  await assert.rejects(lstat(two.path), { code: 'ENOENT' });
});

test('Cleanup and runs touch only a folder irori made: nothing that took its place, and nothing a link leads to', async (t) => {
  // What stands at the path of a conversation's work once irori let go of it, and what of
  // the person's must then be as it was.
  type At = { folder: string; root: string; base: string };
  const cases: Record<string, (at: At) => Promise<string>> = {
    'a copy in its place': async ({ folder, root }) => {
      await rename(folder, path.join(root, 'saved'));
      await cp(path.join(root, 'saved'), folder, { recursive: true });
      return path.join(folder, 'draft');
    },
    'a folder whose marker the person changed': async ({ folder }) => {
      await writeFile(path.join(folder, '.gitignore'), 'personal rules');
      return path.join(folder, 'draft');
    },
    'a link in place of the folder of every session': async ({ folder, root }) => {
      const outside = path.join(root, 'outside');
      await rename(path.dirname(folder), outside);
      await symlink(outside, path.dirname(folder), 'junction');
      return path.join(outside, path.basename(folder), 'draft');
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    const { work, base, root, advance } = await device(t);
    const id = randomUUID();
    const session = await work.acquire(base, id);
    await writeFile(path.join(session.path, 'draft'), 'keep');
    await session.release();
    const file = await change({ folder: session.path, root, base });
    await assert.rejects(work.acquire(base, id), name);
    advance(week);
    await work.cleanup();
    assert.equal(await readFile(file, 'utf8'), 'keep', name);
    // The marker itself is the person's too now.
    if (name.includes('marker'))
      assert.equal(await readFile(path.join(session.path, '.gitignore'), 'utf8'), 'personal rules');
    // Nor does a new conversation's work go through the link.
    if (name.includes('link')) await assert.rejects(work.acquire(base, randomUUID()), name);
  }

  const { work, base, advance } = await device(t);
  await assert.rejects(work.acquire(base, '../../escape'));
  // Work of irori before sessions had folders, and a folder that was there first.
  const legacy = path.join(base, 'draft');
  await writeFile(legacy, 'keep');
  const linked = await work.acquire(base, randomUUID());
  const preexisting = randomUUID();
  const unmanaged = path.join(path.dirname(linked.path), preexisting);
  await mkdir(unmanaged);
  await writeFile(path.join(unmanaged, 'draft'), 'keep');
  await assert.rejects(work.acquire(base, preexisting));
  // A link inside goes as a link, and what it leads to stays.
  await symlink(base, path.join(linked.path, 'link'), 'junction');
  await linked.release();
  advance(week);
  await work.cleanup();
  await assert.rejects(lstat(linked.path), { code: 'ENOENT' });
  assert.equal(await readFile(legacy, 'utf8'), 'keep');
  assert.equal(await readFile(path.join(unmanaged, 'draft'), 'utf8'), 'keep');
});

test('A conversation whose work folder could not be made has one at the next try, and what anyone put there stays', async (t) => {
  const full = () => Object.assign(Error('disk full'), { code: 'ENOSPC' });
  const { work, base, root, advance, start } = await device(t);
  const records = path.join(root, 'data', 'session-work');
  /** A folder as irori leaves it when it ends before the record is written; gives its marker. */
  const unrecorded = async (id: string) => {
    const before = new Set(await readdir(records).catch(() => []));
    const session = await work.acquire(base, id);
    await session.release();
    for (const name of await readdir(records))
      if (!before.has(name)) await rm(path.join(records, name));
    return path.join(session.path, '.gitignore');
  };
  /** The record of a folder just made is refused, after `first`. */
  const refuseRecord = (first = async () => {}) => {
    const refused = t.mock.method(
      diskFs,
      'fsync',
      (_: number, done: (error: Error) => void) => void first().then(() => done(full())),
    );
    return () => refused.mock.restore();
  };
  /** The next marker is refused: not made at all, or made and left empty, as a full disk does. */
  const refuseMarker = (made: boolean) => {
    const open = fs.open.bind(fs);
    const write = fs.writeFile.bind(fs);
    const mocks = [
      t.mock.method(fs, 'open', async (...input: Parameters<typeof open>) => {
        if (!made) throw full();
        const handle = await open(...input);
        t.mock.method(handle, 'writeFile', () => Promise.reject(full()));
        return handle;
      }),
      t.mock.method(fs, 'writeFile', async (file: string) => {
        if (made) await write(file, '');
        throw full();
      }),
    ];
    return () => mocks.forEach((mock) => mock.mock.restore());
  };
  const refusals: Record<string, () => () => void> = {
    'its marker was refused': () => refuseMarker(false),
    'its marker was made empty': () => refuseMarker(true),
    'its record was refused': () => refuseRecord(),
  };
  const left: Record<string, (id: string) => Promise<unknown>> = {
    'irori ended before the marker': (id) => mkdir(path.join(base, '.irori-sessions', id)),
    'irori ended with the marker made empty': async (id) => truncate(await unrecorded(id)),
    'irori ended within the marker': async (id) => truncate(await unrecorded(id), 30),
    'irori ended before the record': unrecorded,
  };
  const ids = new Map<string, string>();
  await mkdir(path.join(base, '.irori-sessions'));
  for (const [name, refuse] of Object.entries(refusals)) {
    const id = randomUUID();
    ids.set(name, id);
    const restore = refuse();
    await assert.rejects(work.acquire(base, id), { code: 'ENOSPC' }, name);
    restore();
    await assert.rejects(lstat(path.join(base, '.irori-sessions', id)), { code: 'ENOENT' }, name);
  }
  for (const [name, leave] of Object.entries(left)) {
    const id = randomUUID();
    ids.set(name, id);
    await leave(id);
  }
  for (const [name, id] of ids) {
    const session = await start()
      .acquire(base, id)
      .catch((error) => assert.fail(`${name}: ${error}`));
    await writeFile(path.join(session.path, 'draft'), name);
    await session.release();
    // It is this conversation's own from then on: used again, and gone at its time.
    await (await work.acquire(base, id)).release();
    assert.equal(await readFile(path.join(session.path, 'draft'), 'utf8'), name);
  }
  advance(week);
  await work.cleanup();
  assert.deepEqual(await readdir(path.join(base, '.irori-sessions')), []);

  // What is there of anyone's is neither removed nor taken for a folder of irori's.
  const others: Record<string, (id: string, folder: string) => Promise<string>> = {
    'a file beside the marker': async (id, folder) => {
      await unrecorded(id);
      await writeFile(path.join(folder, 'draft'), 'keep');
      return 'draft';
    },
    'a file that came as the record was refused': async (id, folder) => {
      const restore = refuseRecord(() => writeFile(path.join(folder, 'draft'), 'keep'));
      await assert.rejects(work.acquire(base, id), { code: 'ENOSPC' });
      restore();
      return 'draft';
    },
    "a .gitignore of the person's": async (_id, folder) => {
      await mkdir(folder);
      await writeFile(path.join(folder, '.gitignore'), 'keep');
      return '.gitignore';
    },
  };
  for (const [name, put] of Object.entries(others)) {
    const id = randomUUID();
    const folder = path.join(base, '.irori-sessions', id);
    const file = await put(id, folder);
    const message = `作業フォルダ .irori-sessions/${id} に、irori の記録にないファイルがあります。`;
    await assert.rejects(start().acquire(base, id), { message }, name);
    assert.equal(await readFile(path.join(folder, file), 'utf8'), 'keep', name);
  }
});

test('Cleanup waits for a disconnected custom work folder to return', async (t) => {
  const { work, base, root, advance } = await device(t);
  const session = await work.acquire(base, randomUUID());
  await session.release();
  advance(week);
  const elsewhere = path.join(root, 'elsewhere');
  await rename(base, elsewhere);
  await work.cleanup();
  await rename(elsewhere, base);
  await work.cleanup();
  await assert.rejects(lstat(session.path), { code: 'ENOENT' });
});

test('The days a folder is kept are a setting, and its time can be counted anew', async (t) => {
  const { work, base, advance, start } = await device(t);
  const day = 24 * 60 * 60 * 1000;
  assert.equal(await work.days(), 7);
  assert.equal(await work.chooseDays(2), 2);
  await assert.rejects(work.chooseDays(0));
  const [one, two] = await Promise.all([
    work.acquire(base, randomUUID()),
    work.acquire(base, randomUUID()),
  ]);
  await one.release();
  await two.release();
  advance(day);
  await start().touch(one.id);
  advance(day);
  assert.deepEqual(await start().cleanup(), [two.id]);
  assert.ok((await lstat(one.path)).isDirectory());
  advance(day);
  assert.deepEqual(await start().cleanup(), [one.id]);
});

test('A folder a version before kept for good gets its days from when it is first met', async (t) => {
  const { work, base, advance, start } = await device(t);
  const session = await work.acquire(base, randomUUID());
  await session.release();
  const records = path.join(path.dirname(base), 'data', 'session-work');
  const [name] = await readdir(records);
  const file = path.join(records, name);
  const before = { ...JSON.parse(await readFile(file, 'utf8')), protected: true };
  await writeFile(file, JSON.stringify(before));
  advance(10 * week);
  assert.deepEqual(await start().cleanup(), []);
  advance(week - 1);
  assert.deepEqual(await start().cleanup(), []);
  assert.ok((await lstat(session.path)).isDirectory());
  advance(1);
  assert.deepEqual(await start().cleanup(), [session.id]);
});

test('A host several devices attach to keeps folders as long as the longest of them asks', async (t) => {
  const { work, start } = await device(t);
  assert.equal(await work.chooseDays(30, 'desk'), 30);
  assert.equal(await work.chooseDays(2, 'laptop'), 30);
  assert.equal(await start().days(), 30);
  // Each device changes its own days alone, and is counted once.
  assert.equal(await start().chooseDays(3, 'desk'), 3);
  assert.equal(await start().chooseDays(1, 'desk'), 2);
});

test('The person deletes a folder at once, unless a session works there', async (t) => {
  const { work, base, start } = await device(t);
  const id = randomUUID();
  const held = await work.acquire(base, id);
  await writeFile(path.join(held.path, 'draft.md'), 'notes');
  await held.setPending('not sent yet');
  await assert.rejects(start().remove(id), /Sandbox/);
  assert.ok((await lstat(path.join(held.path, 'draft.md'))).isFile());
  await held.release();
  const heard: string[] = [];
  await start().remove(id, {
    before: async (item) => void heard.push(`before ${item.id}`),
    gone: async (gone) => void heard.push(`gone ${gone}`),
  });
  assert.deepEqual(heard, [`before ${id}`, `gone ${id}`]);
  await assert.rejects(lstat(held.path), { code: 'ENOENT' });
  // A folder that is no longer the one this device made is left alone.
  const other = await work.acquire(base, randomUUID());
  await other.release();
  await rm(other.path, { recursive: true });
  await mkdir(other.path);
  await start().remove(other.id);
  assert.ok((await lstat(other.path)).isDirectory());
  // A task has a second folder once its vault works elsewhere: only the one meant goes.
  const elsewhere = path.join(path.dirname(base), 'elsewhere');
  await mkdir(elsewhere);
  const [kept, meant] = [await work.acquire(base, id), await work.acquire(elsewhere, id)];
  await meant.release();
  await start().remove(id, {}, meant.path);
  await assert.rejects(lstat(meant.path), { code: 'ENOENT' });
  assert.ok((await lstat(kept.path)).isDirectory());
  await kept.release();
});

test('SSH copies keep unsent work on disconnect, retry and concurrent changes', async (t) => {
  const { work, base, advance, start } = await device(t);
  const id = randomUUID();
  const a = await work.acquire(base, id);
  const file = path.join(a.path, 'draft.txt');
  let connected = true;
  let host = 'remote';
  const remote = {
    async openWork() {
      return {
        path: '/remote/center',
        token: 'lease',
        files: [{ path: 'draft.txt', bytes: Buffer.from(host) }],
      };
    },
    async closeWork(scope: string, token: string, files?: { path: string; bytes: Uint8Array }[]) {
      assert.equal(scope, 'vault');
      assert.equal(token, 'lease');
      if (!connected) throw Error('disconnected');
      if (files) host = Buffer.from(files[0].bytes).toString();
    },
  };
  const sync = await checkoutWork(remote, 'vault', id, a);
  assert.equal(await readFile(file, 'utf8'), host);
  await writeFile(file, 'local');
  connected = false;
  await assert.rejects(sync(), /disconnected/);
  await a.release();
  advance(week);
  const next = start();
  await next.cleanup();
  const b = await next.acquire(base, id);
  assert.ok(b.pending);
  connected = true;
  host = 'diverged';
  await assert.rejects(checkoutWork(remote, 'vault', id, b), /SSH/);
  assert.equal(await readFile(file, 'utf8'), 'local');
  host = 'remote';
  const retry = await checkoutWork(remote, 'vault', id, b);
  await retry();
  assert.equal(host, 'local');
  assert.equal(b.pending, undefined);
  await b.release();
});

test('irori cleans up as it starts and every hour after, and spares work in use and work of this week', async (t) => {
  const { base, root } = await device(t);
  const files = new FileService(path.join(root, 'data'));
  await files.init();
  const work = (now = Date.now()) => new SessionWork(files.dataDir, () => now);
  /** The work of a conversation last used a week ago, with a file in it. */
  const old = async () => {
    const session = await work(Date.now() - week).acquire(base, randomUUID());
    await writeFile(path.join(session.path, 'draft'), 'notes');
    return session;
  };
  const gone = (folder: string) =>
    until(() =>
      lstat(folder).then(
        () => false,
        (error) => error.code === 'ENOENT',
      ),
    );
  const used = await old();
  const recent = await work().acquire(base, randomUUID());
  await writeFile(path.join(recent.path, 'draft'), 'notes');
  await recent.release();
  const first = await old();
  await first.release();

  t.mock.timers.enable({ apis: ['setInterval'] });
  const service = new AgentService(files, () => {});
  t.after(() => service.cancel());
  service.startWorkCleanup();
  await gone(first.path);

  const second = await old();
  await second.release();
  const hour = 60 * 60 * 1000;
  t.mock.timers.tick(hour - 1);
  // A cleanup that began by now would have taken its turn before this one.
  await work(0).cleanup();
  assert.equal(await readFile(path.join(second.path, 'draft'), 'utf8'), 'notes');
  t.mock.timers.tick(1);
  await gone(second.path);
  // One more over every record: whatever the hour's cleanup had left to do is done.
  await work().cleanup();
  for (const { path: folder } of [used, recent])
    assert.equal(await readFile(path.join(folder, 'draft'), 'utf8'), 'notes');
  await used.release();
});

test('Work of an SSH vault over 64 MiB, 2,048 entries or 32 levels is not sent, and stays on this computer', async (t) => {
  const { work, base, advance, start } = await device(t);
  const levels = (count: number) => [...Array(count - 1).fill('d'), 'file'].join('/');
  const sized = (bytes: number) => async (folder: string) => {
    await writeFile(path.join(folder, 'large'), 'kept');
    await truncate(path.join(folder, 'large'), bytes);
  };
  const deep = (count: number) => async (folder: string) => {
    await mkdir(path.join(folder, path.dirname(levels(count))), { recursive: true });
    await writeFile(path.join(folder, levels(count)), 'kept');
  };
  const many = (count: number) => async (folder: string) => {
    for (let i = 0; i < count; i++) await writeFile(path.join(folder, `${i}`), i ? '' : 'kept');
  };
  const limit = 64 * 1024 * 1024;
  const cases: [
    name: string,
    make: (folder: string) => Promise<void>,
    file: string,
    why?: RegExp,
  ][] = [
    ['64 MiB', sized(limit), 'large'],
    ['one byte over 64 MiB', sized(limit + 1), 'large', /64 MiB/],
    ['2,048 entries', many(2048), '0'],
    ['2,049 entries', many(2049), '0', /2048 件/],
    ['32 levels', deep(32), levels(32)],
    ['33 levels', deep(33), levels(33), /送れない名前/],
  ];
  for (const [name, make, file, why] of cases) {
    const session = await work.acquire(base, randomUUID());
    const sent: (number | undefined)[] = [];
    const remote = {
      openWork: async () => ({ path: '/remote/center', token: 'lease', files: [] }),
      closeWork: async (_scope: string, _token: string, files?: unknown[]) =>
        void sent.push(files?.length),
    };
    const sync = await checkoutWork(remote, 'vault', randomUUID(), session);
    await make(session.path);
    if (!why) {
      await sync();
      assert.deepEqual([sent.length, session.pending], [1, undefined], name);
      assert.ok(sent[0], name);
      await session.release();
      continue;
    }
    await assert.rejects(sync(), why, name);
    assert.deepEqual(sent, [undefined], `${name}: the host is told of no file`);
    // It is unsent work: no cleanup takes it, however long it waits.
    await session.release();
    advance(2 * week);
    await start().cleanup();
    const kept = await readFile(path.join(session.path, file));
    assert.equal(kept.subarray(0, 4).toString(), 'kept', name);
  }
});
