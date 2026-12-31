import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FileService } from '../src/host/files';
import { SearchService } from '../src/host/search';
import { SearchIndex } from '../src/host/search-index';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-host-search-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Fixture', 'personal');
  const write = async (file: string, text: string) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  };
  return { files, space, write };
}

test('Identical in-flight backlinks share one layer walk', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('target.md', '# Target');
  await write('note.md', '[link](target.md)');
  const entries = files.entries.bind(files);
  const started = gate(),
    resume = gate();
  t.after(resume.release);
  let walks = 0;
  files.entries = async (id, directory) => {
    if (!directory) {
      walks++;
      started.release();
      await resume.wait;
    }
    return entries(id, directory);
  };
  const service = new SearchService(files);
  const first = service.backlinks(space.scopeId, 'target.md');
  await started.wait;
  const rest = Array.from({ length: 20 }, () => service.backlinks(space.scopeId, 'target.md'));
  resume.release();
  const results = await Promise.all([first, ...rest]);
  assert.equal(walks, 1);
  assert.ok(results.every((result) => result.hits.length === 1));
});

test('Only a new search in the same window replaces the one in progress', async (t) => {
  const { files, space, write } = await fixture(t);
  const otherRoot = path.join(files.dataDir, '..', 'Other');
  await mkdir(otherRoot);
  await writeFile(path.join(otherRoot, 'c.md'), 'beta [d](d.md)');
  const other = await files.register(otherRoot, 'Other', 'team');
  await write('a.md', 'alpha [b](b.md)');
  await write('b.md', 'beta [a](a.md)');
  const { scopeId } = space;
  const entries = files.entries.bind(files);
  let hold: ReturnType<typeof gate> | undefined;
  let started = gate();
  files.entries = async (id, directory) => {
    const held = hold;
    hold = undefined;
    if (held) {
      started.release();
      await held.wait;
    }
    return entries(id, directory);
  };
  for (const { name, ask, finds, replaces } of [
    {
      name: 'a search in the same window',
      ask: (service: SearchService) => service.search(scopeId, 'beta', 1),
      finds: 'b.md',
      replaces: true,
    },
    {
      name: 'a search in another window',
      ask: (service: SearchService) => service.search(scopeId, 'beta', 2),
      finds: 'b.md',
    },
    {
      name: 'a search in another vault',
      ask: (service: SearchService) => service.search(other.scopeId, 'beta', 1),
      finds: 'c.md',
    },
    {
      name: 'the backlinks of a note',
      ask: (service: SearchService) => service.backlinks(scopeId, 'a.md'),
      finds: 'b.md',
    },
    {
      name: 'the backlinks of a note in another vault',
      ask: (service: SearchService) => service.backlinks(other.scopeId, 'd.md'),
      finds: 'c.md',
    },
    {
      name: 'the references to a note, for a move',
      ask: (service: SearchService) => service.references(scopeId, 'b.md'),
      finds: 'a.md',
    },
  ]) {
    // Both begin on an index that is not there yet.
    await rm(path.join(files.dataDir, 'search-index'), { recursive: true, force: true });
    const service = new SearchService(files);
    const resume = gate();
    t.after(resume.release);
    started = gate();
    hold = resume;
    const first = service.search(scopeId, 'alpha', 1).then(
      (result) => result.hits.map((hit) => hit.path),
      (error: Error) => error.message,
    );
    // The other is asked for once the first is certainly under way.
    await started.wait;
    const second = await ask(service);
    resume.release();
    assert.deepEqual(
      second.hits.map((hit) => hit.path),
      [finds],
      name,
    );
    const outcome = await first;
    if (replaces) assert.match(String(outcome), /新しい検索/, name);
    else assert.deepEqual(outcome, ['a.md'], name);
  }
});

test('Superseding a scan preserves the validated file it just read and its buffered rows', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('a.md', 'old phrase');
  await write('b.md', 'new phrase');
  const service = new SearchService(files);
  const reader = service as unknown as { read: (...args: any[]) => Promise<string> };
  const read = reader.read.bind(service);
  const started = gate(),
    resume = gate();
  t.after(resume.release);
  let reads = 0;
  reader.read = async (...args) => {
    const text = await read(...args);
    if (++reads === 1) {
      started.release();
      await resume.wait;
    }
    return text;
  };
  const old = service.search(space.scopeId, 'old');
  const rejected = assert.rejects(old, /新しい検索|newer search/);
  await started.wait;
  const entries = files.entries.bind(files);
  const nextStarted = gate(),
    nextResume = gate();
  t.after(nextResume.release);
  files.entries = async (id, directory) => {
    nextStarted.release();
    await nextResume.wait;
    return entries(id, directory);
  };
  const newer = service.search(space.scopeId, 'new');
  await nextStarted.wait;
  resume.release();
  await rejected;
  const db = new DatabaseSync(path.join(files.dataDir, 'search-index', `${space.scopeId}.sqlite`));
  assert.deepEqual(
    db
      .prepare('SELECT path FROM notes')
      .all()
      .map((row) => row.path),
    ['a.md'],
  );
  db.close();
  nextResume.release();
  assert.equal((await newer).hits.length, 1);
  // The successor listed before the old read finished, so it may reread a.md.
  // A later request must still reuse both rows, including that cancelled read.
  const before = reads;
  assert.equal((await service.search(space.scopeId, 'old')).hits.length, 1);
  assert.equal(reads, before);
});

test('A note changed while a search runs keeps its place in that search and is found as it is now afterwards', async (t) => {
  for (const { name, warm } of [
    { name: 'changed after the search had checked it', warm: true },
    { name: 'changed after the search had read it', warm: false },
  ]) {
    const { files, space, write } = await fixture(t);
    await write('a.md', 'needle old [link](old.md)');
    await mkdir(path.join(space.root, 'later'));
    const service = new SearchService(files);
    if (warm) await service.search(space.scopeId, 'needle');
    const started = gate(),
      resume = gate();
    t.after(resume.release);
    let paused = false;
    const pause = async () => {
      if (paused) return;
      paused = true;
      started.release();
      await resume.wait;
    };
    // An indexed note is only checked, and the walk goes on to the next folder; one that is
    // not is read.
    const entries = files.entries.bind(files);
    files.entries = async (id, directory) => {
      if (warm && directory === 'later') await pause();
      return entries(id, directory);
    };
    const reader = service as unknown as { read: (...args: any[]) => Promise<string> };
    const read = reader.read.bind(service);
    let reads = 0;
    reader.read = async (...args) => {
      reads++;
      const text = await read(...args);
      if (!warm) await pause();
      return text;
    };
    const searching = service.search(space.scopeId, 'needle');
    await started.wait;
    await write('a.md', 'needle fresh [link](target.md)');
    // The open note's backlinks refresh the index under the search.
    const linking = async (target: string) =>
      (await service.backlinks(space.scopeId, target)).hits.map((hit) => hit.path);
    assert.deepEqual(await linking('target.md'), ['a.md'], name);
    assert.deepEqual(await linking('old.md'), [], name);
    const before = reads;
    resume.release();
    assert.deepEqual(
      (await searching).hits.map((hit) => hit.preview),
      ['needle old [link](old.md)'],
      name,
    );
    assert.deepEqual(
      (await service.search(space.scopeId, 'needle')).hits.map((hit) => hit.preview),
      ['needle fresh [link](target.md)'],
      name,
    );
    assert.deepEqual((await service.search(space.scopeId, 'old')).hits, [], name);
    assert.deepEqual(await linking('target.md'), ['a.md'], name);
    // The older text did not take the newer one's place, which would have to be read again.
    assert.equal(reads, before, name);
  }
});

test('A damaged index that two requests share is rebuilt once both have ended', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('note.md', 'needle [link](target.md)');
  const service = new SearchService(files);
  await service.search(space.scopeId, 'needle');
  const entries = files.entries.bind(files);
  const started = gate(),
    resume = gate();
  t.after(resume.release);
  let paused = false;
  files.entries = async (id, directory) => {
    if (!paused) {
      paused = true;
      started.release();
      await resume.wait;
    }
    return entries(id, directory);
  };
  const searching = service.search(space.scopeId, 'needle');
  const rejected = assert.rejects(searching, /cache must be rebuilt/);
  await started.wait;
  const filename = path.join(files.dataDir, 'search-index', `${space.scopeId}.sqlite`);
  const db = new DatabaseSync(filename);
  db.exec('DROP TABLE link_candidates');
  db.close();
  await assert.rejects(service.backlinks(space.scopeId, 'target.md'), /no such table/);
  resume.release();
  await rejected;
  assert.equal((await service.search(space.scopeId, 'needle')).hits.length, 1);
});

test('Retired rows are reclaimed when their readers finish while other scans remain active', async (t) => {
  const { files, space } = await fixture(t);
  const first = await SearchIndex.open(files.dataDir, space.scopeId);
  const second = await SearchIndex.open(files.dataDir, space.scopeId);
  const third = await SearchIndex.open(files.dataDir, space.scopeId);
  t.after(() => {
    first.close();
    second.close();
    third.close();
  });
  const old = first.put('note.md', 3, 1, 'old');
  first.retain(old);
  second.retain(old);
  const newer = second.put('note.md', 3, 2, 'new', old);
  second.retain(newer);
  third.retain(newer);
  first.flush();
  first.release(new Set([old]));
  first.flush();
  first.close();
  assert.equal(third.text(old), 'old');
  second.release(new Set([old, newer]));
  second.flush();
  second.close();
  assert.equal(third.text(old), null);
  assert.equal(third.text(newer), 'new');
  assert.equal(third.files().size, 1);
  third.release(new Set([newer]));
  third.close();
});
