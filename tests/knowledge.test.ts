import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { FileService } from '../src/host/files';
import { renameLayerFolder } from '../src/host/layer-folders';
import { KnowledgeStore } from '../src/knowledge/store';
import { hostArguments } from '../src/domain/host-requests';
import { connectedFixture, connectionName } from './fixtures/cloud';
async function fixture(t: any) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-knowledge-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Fixture', 'personal');
  const note = await files.createNote(space.scopeId, 'Source');
  const store = new KnowledgeStore(files.dataDir, (ref) => files.resolve(ref.scopeId, ref.path));
  return { base, files, root, space, note, store };
}
test('What a run read and what it made are given back byte for byte, however the files change, and never damaged', async (t) => {
  const { files, root, space, note, store } = await fixture(t);
  const runId = randomUUID();
  const run = await store.begin(
    runId,
    {
      scopeId: space.scopeId,
      agent: 'codex',
      prompt: 'fixture',
      notePath: note.path,
      sources: [note],
    },
    'fixture',
  );
  // The open note, also handed over as a source, is one material.
  assert.equal(run.sources.length, 1);
  const [source] = run.sources;
  // A presentation is no text; that a run made it is what the person says.
  const slides = Buffer.from([80, 75, 3, 4, 0, 1]);
  await writeFile(path.join(root, 'slides.pptx'), slides);
  const artifact = await store.artifact({ scopeId: space.scopeId, path: 'slides.pptx' }, runId);
  assert.equal(artifact.runId, run.id);
  assert.equal(artifact.evidence, 'manual-registration');
  await store.finish(run, 'completed');
  await assert.rejects(store.finish(run, 'failed'), /immutable/);

  await files.save({ ...note, text: 'A later observed version\n' });
  const later = await store.capture(note);
  assert.equal(later.id, source.id);
  assert.notEqual(later.hash, source.hash);
  await rm(path.join(root, note.path));
  await rm(path.join(root, 'slides.pptx'));
  const restarted = new KnowledgeStore(files.dataDir, (ref) =>
    files.resolve(ref.scopeId, ref.path),
  );
  const { runs } = await restarted.history(space.scopeId);
  assert.deepEqual(
    runs.map(({ request, outcome }) => ({ request, outcome })),
    [{ request: 'fixture', outcome: 'completed' }],
  );
  assert.equal(await restarted.sourceText(source), note.text);
  assert.equal(await restarted.sourceText(later), 'A later observed version\n');
  assert.deepEqual(await restarted.bytes(artifact.source), slides);

  await writeFile(restarted.blobPath(later.hash), 'x'.repeat(later.size));
  await assert.rejects(restarted.bytes(later), /整合性/);
  assert.equal(await restarted.sourceText(source), note.text);
});
test('A file that changes while it is taken in is no material, and nothing of it is registered', async (t) => {
  const { files, root, space, note, store } = await fixture(t);
  const { scopeId } = space;
  const filename = await files.resolve(scopeId, note.path);
  const read = fs.readFile.bind(fs);
  // Another program writes in it right after irori has read it.
  const writing = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
    const bytes = await read(...args);
    if (args[0] === filename) await writeFile(filename, `${bytes}More.\n`);
    return bytes;
  });
  await assert.rejects(store.capture(note), /変更中/);
  // Nor does a run begin as if it had read it.
  const run = { scopeId, agent: 'codex', prompt: 'fixture', notePath: note.path } as const;
  await assert.rejects(store.begin(randomUUID(), run), /変更中/);
  writing.mock.restore();
  assert.deepEqual((await store.history(scopeId)).runs, []);
  assert.deepEqual(
    await readdir(files.dataDir).then((names) => names.includes('knowledge')),
    false,
  );
  // Left alone, it is taken in as it is now.
  const now = await readFile(path.join(root, note.path), 'utf8');
  assert.equal(await store.sourceText(await store.capture(note)), now);
});
test('An output is registered only for a run of its own vault', async (t) => {
  const { base, files, root, space, store } = await fixture(t);
  await mkdir(path.join(base, 'Other'));
  const other = await files.register(path.join(base, 'Other'), 'Other', 'team');
  const input = { agent: 'codex', prompt: 'fixture' } as const;
  const elsewhere = await store.begin(randomUUID(), { ...input, scopeId: other.scopeId });
  await writeFile(path.join(root, 'made.md'), '# Made\n');
  const made = { scopeId: space.scopeId, path: 'made.md' };
  for (const [says, runId] of [
    ['a run nobody knows', randomUUID()],
    ['a run of another vault', elsewhere.id],
  ])
    await assert.rejects(store.artifact(made, runId), Error, says);
  for (const { scopeId } of [space, other])
    assert.deepEqual((await store.history(scopeId)).artifacts, []);
  // A run of this vault takes it.
  const own = await store.begin(randomUUID(), { ...input, scopeId: space.scopeId });
  await store.artifact(made, own.id);
  assert.equal((await store.history(space.scopeId)).artifacts[0].runId, own.id);
});
test('Source navigation follows repeated explicit moves, preserving versions and separate reused paths', async (t) => {
  const { files, root, space, note, store } = await fixture(t);
  const run = await store.begin(randomUUID(), {
    scopeId: space.scopeId,
    agent: 'codex',
    prompt: 'fixture',
    notePath: note.path,
  });
  const original = run.sources[0];
  assert.deepEqual(await store.locate(original), {
    state: 'matching',
    current: { scopeId: space.scopeId, path: note.path },
  });
  await writeFile(path.join(root, note.path), 'Changed version');
  assert.equal((await store.locate(original)).state, 'changed');
  const changed = await store.capture(note);
  await rename(path.join(root, note.path), path.join(root, '移動先.md'));
  assert.equal((await store.locate(original)).state, 'missing');
  const next = { scopeId: space.scopeId, path: '移動先.md' };
  await assert.rejects(store.rebind(original, next), /版が一致/);
  await store.rebind(changed, next);
  assert.deepEqual(await store.locate(original), { state: 'changed', current: next });
  assert.deepEqual(await store.locate(changed), { state: 'matching', current: next });
  await rename(path.join(root, next.path), path.join(root, 'Again.md'));
  const final = { ...next, path: 'Again.md' };
  // Even the original historical path can locate the ID after a second move.
  await store.rebind(changed, final);
  await writeFile(path.join(root, note.path), note.text);
  assert.notEqual((await store.capture(note)).id, original.id);
  const restarted = new KnowledgeStore(files.dataDir, (ref) =>
    files.resolve(ref.scopeId, ref.path),
  );
  assert.deepEqual(await restarted.locate(original), { state: 'changed', current: final });
  assert.equal((await restarted.capture(final)).id, original.id);
  assert.deepEqual((await restarted.history(space.scopeId)).runs[0].sources[0], original);
  assert.equal(await restarted.sourceText(original), note.text);
  assert.equal(await readFile(path.join(root, note.path), 'utf8'), note.text);
});
test('A material is found by its ID after Contents is renamed, and after Knowledge moves to the root and back', async (t) => {
  const { files, space, cloud, target } = await connectedFixture(t);
  const { scopeId, root } = space;
  const services = {
    files,
    cloud,
    knowledge: new KnowledgeStore(files.dataDir, (ref) => files.resolve(ref.scopeId, ref.path)),
  };
  await mkdir(path.join(root, 'Knowledge_Base', 'wiki'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', 'wiki', 'a.md'), '# A\n');
  await writeFile(path.join(root, 'Knowledge_Base', 'top.md'), '# Top\n');
  await writeFile(path.join(target, 'data.csv'), 'a,b\n');
  const folders = { Knowledge_Base: 'Knowledge_Base', contents: 'contents' };
  const captured: {
    layer: keyof typeof folders;
    file: string;
    version: Awaited<ReturnType<typeof services.knowledge.capture>>;
  }[] = [];
  for (const [layer, file] of [
    ['Knowledge_Base', 'wiki/a.md'],
    ['Knowledge_Base', 'top.md'],
    ['contents', `${connectionName}/data.csv`],
  ] as const) {
    const version = await services.knowledge.capture({ scopeId, path: `${layer}/${file}` });
    captured.push({ layer, file, version });
  }
  for (const [layer, name] of [
    ['contents', '資料'],
    ['Knowledge_Base', '.'],
    ['Knowledge_Base', 'Knowledge_Base'],
  ] as const) {
    const renamed = await renameLayerFolder(services, scopeId, layer, name);
    assert.equal(renamed.notice, undefined, name);
    folders[layer] = name;
    for (const { layer, file, version } of captured) {
      const current = { scopeId, path: path.posix.join(folders[layer], file) };
      assert.deepEqual(
        await services.knowledge.locate(version),
        { state: 'matching', current },
        `${name}: ${file}`,
      );
    }
  }
});
test('A record is reconnected only to a file of its own vault that is not registered, and never by a guess', async (t) => {
  const { files, base, root, space, note, store } = await fixture(t);
  const { scopeId } = space;
  const version = await store.capture(note);
  await writeFile(path.join(root, 'copy.md'), note.text);
  await assert.rejects(store.rebind(version, { scopeId, path: 'copy.md' }), /現在の場所に資料/);
  const copy = await store.capture({ scopeId, path: 'copy.md' });
  assert.notEqual(copy.id, version.id);

  // A folder that cannot be reached does not make its files missing, nor does another
  // thing under the file's name.
  const unavailable = new KnowledgeStore(files.dataDir, async (ref) => {
    if (ref.path === note.path) throw Error('Connection unavailable');
    return files.resolve(ref.scopeId, ref.path);
  });
  const elsewhere = { scopeId, path: 'elsewhere.md' };
  await writeFile(path.join(root, elsewhere.path), note.text);
  assert.equal((await unavailable.locate(version)).state, 'unavailable');
  await assert.rejects(unavailable.rebind(version, elsewhere), /Connection unavailable/);
  await rm(path.join(root, note.path));
  await mkdir(path.join(root, note.path));
  assert.equal((await store.locate(version)).state, 'unavailable');
  await assert.rejects(store.rebind(version, elsewhere), /現在の場所に資料/);
  await rm(path.join(root, note.path), { recursive: true });

  // The file is missing from here on.
  const other = path.join(base, 'Other');
  await mkdir(other);
  await writeFile(path.join(other, 'source.md'), note.text);
  const otherSpace = await files.register(other, 'Other', 'team');
  await symlink(other, path.join(root, 'alias'), 'junction');
  const stranger = { ...version, id: randomUUID() };
  assert.deepEqual(await store.locate(stranger), { state: 'unbound' });
  for (const { name, from = version, to, error } of [
    { name: 'a path registered to another', to: { scopeId, path: 'copy.md' }, error: /登録状態/ },
    { name: 'a record not registered', from: stranger, to: elsewhere, error: /登録状態/ },
    {
      name: 'another vault',
      to: { scopeId: otherSpace.scopeId, path: 'source.md' },
      error: /別のスペース/,
    },
    {
      name: 'a link out of the vault',
      to: { scopeId, path: 'alias/source.md' },
      error: /リンク先がこの vault の中にありません/,
    },
  ])
    await assert.rejects(store.rebind(from, to), error, name);
  for (const relative of ['../outside.md', '/absolute.md', 'dir\\file.md']) {
    const to = { scopeId, path: relative };
    assert.equal(hostArguments.rebindSource.safeParse([version, to]).success, false, relative);
    await assert.rejects(store.rebind(version, to), relative);
  }
  // An older record may be of a file whose name no new place may have.
  assert.ok(hostArguments.locateSource.safeParse([{ ...version, path: 'a:legacy.md' }]).success);

  // Nothing has moved: neither the files nor what is registered.
  assert.equal((await store.locate(version)).state, 'missing');
  assert.equal((await store.capture({ scopeId, path: 'copy.md' })).id, copy.id);
  assert.equal(await readFile(path.join(root, 'copy.md'), 'utf8'), note.text);
  // A list of places that names one record twice answers nothing.
  const index = path.join(store.directory, `index-${scopeId}.json`);
  await writeFile(index, JSON.stringify({ [version.path]: version.id, duplicate: version.id }));
  await assert.rejects(store.locate(version), /重複/);
  await assert.rejects(store.rebind(version, elsewhere), /重複/);
});
test('A record stays where it was when the file it is to be reconnected to changes meanwhile', async (t) => {
  const { files, root, space, note, store } = await fixture(t);
  const { scopeId } = space;
  const version = await store.capture(note);
  await rename(path.join(root, note.path), path.join(root, 'moved.md'));
  await writeFile(path.join(root, 'other.md'), note.text);
  const next = { scopeId, path: 'moved.md' };
  const filename = await files.resolve(scopeId, next.path);

  // Written in between the two reads that compare it, in the same length.
  const read = fs.readFile.bind(fs);
  const writing = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
    const bytes = await read(...args);
    if (args[0] === filename) await writeFile(filename, 'x'.repeat(version.size));
    return bytes;
  });
  await assert.rejects(store.rebind(version, next), /版が一致/);
  writing.mock.restore();
  await writeFile(filename, note.text);

  // The path leads to another file by the time it is to be registered.
  let asked = 0;
  const turning = new KnowledgeStore(files.dataDir, (ref) =>
    files.resolve(ref.scopeId, ref.path === next.path && asked++ ? 'other.md' : ref.path),
  );
  await assert.rejects(turning.rebind(version, next), /移動先が変更中/);

  const restarted = new KnowledgeStore(files.dataDir, (ref) =>
    files.resolve(ref.scopeId, ref.path),
  );
  assert.deepEqual(await restarted.locate(version), {
    state: 'missing',
    current: { scopeId, path: note.path },
  });
  await restarted.rebind(version, next);
  assert.deepEqual(await restarted.locate(version), { state: 'matching', current: next });
});
test("A record keeps a run's changed lines while they are small", async (t) => {
  const { space, store } = await fixture(t);
  const run = await store.begin(
    randomUUID(),
    { scopeId: space.scopeId, agent: 'codex', prompt: 'fixture' },
    'fixture',
  );
  const change = (path: string, text: string) => ({
    scopeId: space.scopeId,
    path,
    kind: 'modified' as const,
    diff: [{ kind: '+' as const, text }],
  });
  const large = change('large.md', 'x'.repeat(300 * 1024));
  await store.finish(run, 'completed', [change('small.md', 'line'), large]);
  const [small, cut] = (await store.history(space.scopeId)).runs[0].changes!;
  assert.deepEqual(small, change('small.md', 'line'));
  assert.deepEqual(cut, { scopeId: space.scopeId, path: 'large.md', kind: 'modified' });
});
