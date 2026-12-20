import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SessionWork } from '../src/agents/session-work';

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

test('No existing folder, replacement, linked destination or legacy work is adopted or deleted', async (t) => {
  const { work, base, root, advance } = await device(t);
  const legacy = path.join(base, 'draft');
  await writeFile(legacy, 'keep');
  const id = randomUUID();
  const original = await work.acquire(base, id);
  await original.release();
  const saved = path.join(root, 'saved');
  await rename(original.path, saved);
  await cp(saved, original.path, { recursive: true });
  await assert.rejects(work.acquire(base, id));
  const preexisting = randomUUID();
  const unmanaged = path.join(path.dirname(original.path), preexisting);
  await mkdir(unmanaged);
  await assert.rejects(work.acquire(base, preexisting));
  const linked = await work.acquire(base, randomUUID());
  await linked.release();
  await symlink(base, path.join(linked.path, 'link'), 'junction');
  advance(week);
  await work.cleanup();
  await assert.rejects(lstat(linked.path), { code: 'ENOENT' });
  assert.equal(await readFile(legacy, 'utf8'), 'keep');
  assert.ok((await lstat(original.path)).isDirectory());
  assert.ok((await lstat(unmanaged)).isDirectory());
});

test('A symlink swapped into the work tree never leads cleanup or a run outside it', async (t) => {
  const { work, root, base, advance } = await device(t);
  await assert.rejects(work.acquire(base, '../../escape'));
  const id = randomUUID();
  const original = await work.acquire(base, id);
  await original.release();
  const sessions = path.dirname(original.path);
  const outside = path.join(root, 'outside');
  await rename(sessions, outside);
  await symlink(outside, sessions, 'junction');
  await assert.rejects(work.acquire(base, id));
  await assert.rejects(work.acquire(base, randomUUID()));
  advance(week);
  await work.cleanup();
  assert.ok((await lstat(path.join(outside, id))).isDirectory());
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

test('An expired folder whose ownership marker is gone is left alone', async (t) => {
  const { work, base, advance } = await device(t);
  const id = randomUUID();
  const session = await work.acquire(base, id);
  await session.release();
  const marker = path.join(session.path, '.gitignore');
  await writeFile(marker, 'personal rules');
  advance(week);
  await work.cleanup();
  await assert.rejects(work.acquire(base, id));
  assert.equal(await readFile(marker, 'utf8'), 'personal rules');
});
