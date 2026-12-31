import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { KnowledgeStore } from '../src/knowledge/store';

async function fixture(t: TestContext) {
  const base = await fs.mkdtemp(path.join(tmpdir(), 'irori-host-knowledge-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const store = new KnowledgeStore(base, async () => {
    throw Error('No source access');
  });
  const scopeId = randomUUID();
  const file = (kind: string, id: string) =>
    path.join(store.directory, kind, scopeId, `${id}.json`);
  const write = async (kind: string, id: string, value: unknown) => {
    const filename = file(kind, id);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, JSON.stringify(value));
  };
  return { store, scopeId, file, write };
}

test(
  'The newest 100 runs and outputs are listed by their own dates, and each record is read once, eight at a time',
  { timeout: 30000 },
  async (t) => {
    const { store, scopeId, file, write } = await fixture(t);
    const ids = Array.from({ length: 101 }, () => randomUUID());
    for (const [i, id] of ids.entries()) {
      const at = new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();
      await write('runs', id, { id, scopeId, agent: 'codex', createdAt: at, sources: [] });
      // The outcome of the run that is left out cannot be read, and is not opened.
      await write('outcomes', id, i ? { outcome: 'completed' } : 'not an outcome');
      await write('artifacts', id, {
        id,
        runId: id,
        source: { id, scopeId, path: 'note.md', hash: 'a'.repeat(64), size: 1, capturedAt: at },
        registeredAt: at,
        evidence: 'manual-registration',
      });
      // The files' own times say the opposite.
      const stamp = new Date(Date.UTC(2030, 0, 1) - i * 1000);
      await fs.utimes(file('runs', id), stamp, stamp);
      await fs.utimes(file('artifacts', id), stamp, stamp);
    }
    const readFile = fs.readFile;
    const reads = { runs: 0, artifacts: 0, outcomes: 0 };
    let active = 0;
    let most = 0;
    let eight!: () => void;
    const together = new Promise<void>((resolve) => {
      eight = resolve;
    });
    t.mock.method(fs, 'readFile', async (...args: any[]) => {
      const kind = path.basename(path.dirname(path.dirname(String(args[0])))) as keyof typeof reads;
      if (!(kind in reads)) return Reflect.apply(readFile, fs, args);
      reads[kind]++;
      most = Math.max(most, ++active);
      if (active === 8) eight();
      try {
        // The first ones wait for each other, so that a ninth has every chance to join them.
        await together;
        return await Reflect.apply(readFile, fs, args);
      } finally {
        active--;
      }
    });
    // Several views that ask at once share the reading.
    const [history] = await Promise.all(Array.from({ length: 10 }, () => store.history(scopeId)));
    const newest = ids.slice(1).reverse();
    assert.deepEqual(
      history.runs.map((run) => run.id),
      newest,
    );
    assert.deepEqual(
      history.artifacts.map((artifact) => artifact.id),
      newest,
    );
    assert.ok(history.runs.every((run) => run.outcome === 'completed'));
    assert.equal(most, 8);
    assert.deepEqual(reads, { runs: 101, artifacts: 101, outcomes: 100 });
    await store.history(scopeId);
    assert.deepEqual(reads, { runs: 101, artifacts: 101, outcomes: 100 });

    // A run that has begun since comes first, and has its outcome once it ends.
    const added = randomUUID();
    const createdAt = '2026-10-07T00:00:00.000Z';
    await write('runs', added, { id: added, scopeId, agent: 'codex', createdAt, sources: [] });
    const { runs } = await store.history(scopeId);
    assert.deepEqual(
      runs.map((run) => run.id),
      [added, ...newest.slice(0, 99)],
    );
    assert.equal(runs[0].outcome, undefined);
    await store.finish(runs[0], 'failed');
    assert.equal((await store.history(scopeId)).runs[0].outcome, 'failed');
    assert.deepEqual(reads, { runs: 102, artifacts: 101, outcomes: 101 });
  },
);

test('Changed record stamps invalidate summaries, old corrupt records still fail and errors are retryable', async (t) => {
  const { store, scopeId, file, write } = await fixture(t);
  const id = randomUUID();
  const record = {
    id,
    scopeId,
    agent: 'codex',
    createdAt: '2026-01-01T00:00:00.000Z',
    sources: [],
  };
  await write('runs', id, record);
  assert.equal((await store.history(scopeId)).runs[0].createdAt, record.createdAt);
  const changed = { ...record, createdAt: '2026-02-01T00:00:00.000Z' };
  await write('runs', id, changed);
  const later = new Date(2030, 0, 1);
  await fs.utimes(file('runs', id), later, later);
  assert.equal((await store.history(scopeId)).runs[0].createdAt, changed.createdAt);
  const old = randomUUID();
  await write('runs', old, { ...record, id: old, createdAt: '2020-01-01T00:00:00.000Z' });
  await store.history(scopeId);
  await fs.writeFile(file('runs', old), '{corrupt');
  await assert.rejects(store.history(scopeId));
  await write('runs', old, { ...record, id: old, createdAt: '2020-01-01T00:00:00.000Z' });
  assert.equal((await store.history(scopeId)).runs.length, 2);
});
