import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FileService } from '../src/host/files';
import { DraftService } from '../src/host/drafts';
import {
  DraftController,
  composerDraft,
  homeDraft,
  iroriDraft,
  newConversationDraft,
  draftKey,
  sameDraft,
  type DraftBackend,
  type DraftKey,
  type DraftRecord,
  type DraftValue,
} from '../src/domain/drafts';
import { symbolicLinks } from './fixtures/links';

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori drafts '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  await mkdir(path.join(base, 'notes'));
  const space = await files.register(path.join(base, 'notes'), 'Draft fixture', 'personal');
  const service = new DraftService(files);
  const key: DraftKey = { kind: 'composer', scopeId: space.scopeId, agent: 'claude' };
  return { base, files, space, service, key };
}
const backend = (service: DraftService): DraftBackend => ({
  draftRead: (key) => service.read(key),
  draftWrite: (key, value, revision) => service.write(key, value, revision),
});

test('Unsent words survive a restart, emptied or sent ones too, and a late write over a newer version is refused', async (t) => {
  const { files, service, key, space } = await fixture(t);
  const first = await service.write(key, { text: 'Unsent 日本語' }, null);
  const restartedFiles = new FileService(files.dataDir);
  await restartedFiles.init();
  const restarted = new DraftService(restartedFiles);
  assert.equal((await restarted.read(key))?.text, 'Unsent 日本語');
  const empty = await restarted.write(key, { text: '' }, first.revision);
  assert.equal((await new DraftService(restartedFiles).read(key))?.text, '');
  const cleared = await restarted.write(key, { text: null }, empty.revision);
  assert.equal((await new DraftService(restartedFiles).read(key))?.text, null);
  await assert.rejects(
    service.write(key, { text: 'Delayed stale text' }, first.revision),
    /下書きが変更/,
  );
  assert.equal((await service.read(key))?.revision, cleared.revision);
  // Of two writers from the same version, only the first is taken.
  const results = await Promise.allSettled([
    service.write(key, { text: 'First writer' }, cleared.revision),
    service.write(key, { text: 'Stale writer' }, cleared.revision),
  ]);
  assert.deepEqual(
    results.map((result) => result.status),
    ['fulfilled', 'rejected'],
  );
  assert.equal((await service.read(key))?.text, 'First writer');
  assert.deepEqual((await readdir(space.root)).sort(), ['.gitignore', '.irori']);
});

test('Every column, CLI, vault, repository, conflict file and form keeps a draft of its own over a restart', async (t) => {
  const { base, files, space, service } = await fixture(t);
  await mkdir(path.join(base, 'team'));
  const team = await files.register(path.join(base, 'team'), 'Team', 'team');
  const { scopeId } = space;
  const [you, one, two, agent] = Array.from({ length: 4 }, () => randomUUID());
  const conflict = { kind: 'git-resolution', scopeId, path: 'README.md' } as const;
  const commit = { kind: 'git-commit', scopeId } as const;
  const review = { kind: 'git-review', scopeId } as const;
  const repository = 'projects/library with spaces';
  const keys: Record<string, DraftKey> = {
    // As it is stored since before there were columns.
    'a CLI in the first column': { scopeId, kind: 'composer', agent: 'claude' },
    'another CLI': composerDraft(scopeId, 'codex'),
    'the second column': composerDraft(scopeId, 'claude', 2),
    'another CLI in the second column': composerDraft(scopeId, 'codex', 2),
    'a new conversation in irori mode': newConversationDraft(scopeId, 'claude'),
    'another vault': composerDraft(team.scopeId, 'claude'),
    // The irori agent has no vault behind it.
    'the irori agent': iroriDraft(you, one),
    'the irori agent beside it': iroriDraft(you, one, 'you-2'),
    'the irori agent in another workspace': iroriDraft(you, two),
    'a conflict file': conflict,
    'another conflict file': { ...conflict, path: 'another.md' },
    'a commit message': commit,
    'a commit message of a repository inside': { ...commit, repository },
    'review notes': review,
    'review notes of a repository inside': { ...review, repository },
    'review notes of another repository': { ...review, repository: 'projects/another' },
    'review notes of another vault': { ...review, scopeId: team.scopeId },
    // The home's box has no vault either, whichever agent its session goes to (ADR 113).
    "the home's new session": homeDraft(agent),
    'the Schema forms of a vault': { kind: 'schema', scopeId },
    'the Schema forms of no vault': { kind: 'schema', scopeId: agent },
  };
  const value = (name: string): DraftValue => ({
    text: `Words of ${name}`,
    // The version an edit of a conflict began on stays with it.
    baseVersion: keys[name].kind === 'git-resolution' ? `version for ${name}` : undefined,
  });
  for (const [name, key] of Object.entries(keys)) {
    // None of the drafts written before this one answers for it.
    assert.equal(await service.read(key), null, name);
    await service.write(key, value(name), null);
    const reordered = Object.fromEntries(Object.entries(key).reverse()) as DraftKey;
    assert.deepEqual(
      Object.keys(keys).filter((other) => sameDraft(keys[other], reordered)),
      [name],
    );
  }
  assert.deepEqual(composerDraft(scopeId, 'claude'), keys['a CLI in the first column']);
  assert.deepEqual(composerDraft(scopeId, 'claude', 1), keys['a CLI in the first column']);

  const restartedFiles = new FileService(files.dataDir);
  await restartedFiles.init();
  const restarted = new DraftService(restartedFiles);
  for (const [name, key] of Object.entries(keys)) {
    const { text, baseVersion, revision } = (await restarted.read(key))!;
    assert.deepEqual({ text, baseVersion }, value(name), name);
    // Sent, it is empty, and those after it still have their words.
    await restarted.write(key, { text: null }, revision);
    assert.equal((await restarted.read(key))?.text, null, name);
  }
});

test(
  "A vault's draft stays with its folder, on this computer or on an SSH host",
  symbolicLinks,
  async (t) => {
    const { base, files, space, service, key } = await fixture(t);
    await service.write(key, { text: 'Claude draft' }, null);
    const from = (root: string) =>
      new DraftService({ dataDir: files.dataDir, get: () => ({ ...space, root }) });
    await mkdir(path.join(base, 'copied-checkout'));
    assert.equal(await from(path.join(base, 'copied-checkout')).read(key), null);
    await symlink(space.root, path.join(base, 'alias'), 'dir');
    assert.equal((await from(path.join(base, 'alias')).read(key))?.text, 'Claude draft');

    // A vault on an SSH host keeps them here, under its host and folder there.
    const schema: DraftKey = { kind: 'schema', scopeId: space.scopeId };
    await service.write(schema, { text: '{"rule:":{"name":"tone"}}' }, null);
    service.elsewhere = () => 'ssh:host:/srv/notes';
    for (const vault of [key, schema]) assert.equal(await service.read(vault), null, vault.kind);
  },
);

test('A draft too large, of an unknown vault or path, or without its Git version is refused, and a damaged one is never written over', async (t) => {
  const { files, service, key, space } = await fixture(t);
  const paths = ['../escape', '/absolute', 'C:/windows', 'a\\b', 'a//b', 'a/./b', 'a\0b', ''];
  for (const value of paths)
    for (const bad of [
      { kind: 'git-resolution', scopeId: space.scopeId, path: value },
      { kind: 'git-commit', scopeId: space.scopeId, repository: value },
      { kind: 'git-review', scopeId: space.scopeId, repository: value },
    ] as const) {
      assert.equal(draftKey.safeParse(bad).success, false, `${bad.kind} ${value}`);
      await assert.rejects(service.read(bad), `${bad.kind} ${value}`);
    }
  await assert.rejects(
    service.read({ kind: 'composer', scopeId: randomUUID(), agent: 'claude' }),
    /vault が見つかりません/,
  );
  await assert.rejects(
    service.write(key, { text: 'あ'.repeat(800000) }, null),
    /2 MiB を超えています/,
  );
  await assert.rejects(
    service.write(
      { kind: 'git-resolution', scopeId: space.scopeId, path: 'file.md' },
      { text: '' },
      null,
    ),
    /元の Git の版/,
  );
  await service.write(key, { text: 'Recoverable' }, null);
  const dir = path.join(files.dataDir, 'drafts');
  const filename = path.join(dir, (await readdir(dir))[0]);
  await writeFile(filename, '{broken JSON');
  await assert.rejects(service.read(key), /下書きの記録が正しくありません/);
  await assert.rejects(service.write(key, { text: 'Must not erase corruption' }, null));
  assert.equal(await readFile(filename, 'utf8'), '{broken JSON');
});

test(
  'Device draft reads and writes refuse aliased records and preserve their previous bytes on storage failure',
  symbolicLinks,
  async (t) => {
    const { files, service, key } = await fixture(t);
    const first = await service.write(key, { text: 'Keep the durable original' }, null);
    const dir = path.join(files.dataDir, 'drafts');
    const filename = path.join(dir, (await readdir(dir))[0]);
    const saved = `${filename}.saved`;
    await rename(filename, saved);
    await mkdir(filename);
    await assert.rejects(
      service.write(key, { text: 'Cannot persist' }, first.revision),
      /下書きの記録が正しくありません/,
    );
    assert.equal(JSON.parse(await readFile(saved, 'utf8')).text, 'Keep the durable original');
    await rm(filename, { recursive: true });
    await symlink(saved, filename);
    await assert.rejects(service.read(key), /下書きの記録が正しくありません/);
    await assert.rejects(
      service.write(key, { text: 'Cannot follow alias' }, first.revision),
      /下書きの記録が正しくありません/,
    );
    assert.equal(JSON.parse(await readFile(saved, 'utf8')).text, 'Keep the durable original');
  },
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const record = (text: string | null): DraftRecord => ({
  text,
  revision: randomUUID(),
  updatedAt: new Date().toISOString(),
});

test('Delayed loads remain bound to their target and cannot replace typing that arrived after the read began', async () => {
  const reads = { claude: deferred<DraftRecord | null>(), codex: deferred<DraftRecord | null>() };
  const writes: { key: DraftKey; value: DraftValue }[] = [];
  const api: DraftBackend = {
    draftRead: (key) => reads[(key as { agent: 'claude' | 'codex' }).agent].promise,
    draftWrite: async (key, value) => {
      writes.push({ key, value });
      return { ...record(value.text), ...value };
    },
  };
  const scopeId = randomUUID();
  const old = new DraftController({ scopeId, kind: 'composer', agent: 'claude' }, api);
  const current = new DraftController({ scopeId, kind: 'composer', agent: 'codex' }, api);
  const oldLoad = old.load(),
    currentLoad = current.load();
  current.setText('New typing while loading');
  reads.codex.resolve(record('Older saved Codex input'));
  await currentLoad;
  assert.equal(await current.flush(), true);
  reads.claude.resolve(record('Late Claude response'));
  await oldLoad;
  assert.equal(current.snapshot().text, 'New typing while loading');
  assert.equal(old.snapshot().text, 'Late Claude response');
  assert.deepEqual(
    writes.map((write) => write.key),
    [{ scopeId, kind: 'composer', agent: 'codex' }],
  );
});

test('Acknowledged send clears only its captured revision and preserves later typing, including repeated identical text', async (t) => {
  const { service, key } = await fixture(t);
  const controller = new DraftController(key, backend(service));
  await controller.load();
  controller.setText('Send this');
  assert.equal(await controller.flush(), true);
  const sent = controller.snapshot().record!.revision;
  controller.setText('Next thought');
  controller.setText('Send this');
  assert.equal(await controller.clear(sent), true);
  await controller.flush();
  assert.equal((await service.read(key))?.text, 'Send this');
  assert.equal(await controller.clear(controller.snapshot().record!.revision), true);
  assert.equal((await service.read(key))?.text, null);
  assert.equal(new DraftController(key, backend(service)).snapshot().text, '');
});

test('A draft, an emptied or a sent one that cannot be stored says so and keeps its words until Retry stores it', async (t) => {
  const { service, key } = await fixture(t);
  let fail = true;
  const controller = new DraftController(key, {
    ...backend(service),
    draftWrite: async (...args) => {
      if (fail) throw Error('Fixture disk unavailable');
      return service.write(...args);
    },
  });
  await controller.load();
  controller.setText('Do not lose this');
  assert.equal(await controller.flush(), false);
  assert.match(controller.snapshot().error, /disk unavailable/);
  assert.equal(controller.snapshot().text, 'Do not lose this');
  assert.equal(await controller.clear(), false);
  fail = false;
  assert.equal(await controller.retry(), true);
  assert.equal((await service.read(key))?.text, 'Do not lose this');
  controller.setText('');
  assert.equal(await controller.flush(), true);
  assert.equal((await service.read(key))?.text, '');
  assert.equal(controller.snapshot().error, '');
  // A sent message whose clearing failed would come back after a restart.
  controller.setText('Acknowledged message');
  assert.equal(await controller.flush(), true);
  fail = true;
  assert.equal(await controller.clear(controller.snapshot().record!.revision), false);
  assert.match(controller.snapshot().error, /disk unavailable/);
  assert.equal((await service.read(key))?.text, 'Acknowledged message');
  fail = false;
  assert.equal(await controller.retry(), true);
  assert.equal((await service.read(key))?.text, null);
});

test('Two windows on one draft show what either saved; a write both raced for says plainly what retry replaces (#877)', async (t) => {
  const { service, key } = await fixture(t);
  // Through the bridge a host failure arrives as an Error whose message is `String(error)`.
  const bridged: DraftBackend = {
    draftRead: (target) => service.read(target),
    draftWrite: (...args) =>
      service.write(...args).catch((error) => {
        throw Error(String(error));
      }),
  };
  const [a, b] = [new DraftController(key, bridged), new DraftController(key, bridged)];
  const heard: Promise<void>[] = [];
  service.onWrite = (written, revision) => {
    for (const window of [a, b])
      if (sameDraft(window.key, written)) heard.push(window.changed(revision));
  };
  const settled = async () => {
    while (heard.length) await heard.shift();
  };
  await Promise.all([a.load(), b.load()]);
  a.setText('From A');
  assert.equal(await a.flush(), true);
  await settled();
  assert.equal(b.snapshot().text, 'From A');
  b.setText('From A, then B');
  assert.equal(await b.flush(), true);
  await settled();
  assert.equal(a.snapshot().text, 'From A, then B');
  assert.equal(a.snapshot().error, '');
  // Both type before either hears of the other: the later write is refused, and says why.
  a.setText('A again');
  b.setText('B again');
  assert.equal(await a.flush(), true);
  assert.equal(await b.flush(), false);
  await settled();
  assert.equal(b.snapshot().text, 'B again');
  assert.match(b.snapshot().error, /別のウィンドウか操作で下書きが変更されました/);
  assert.doesNotMatch(b.snapshot().error, /Error:/);
  assert.equal((await service.read(key))?.text, 'A again');
  // Retry keeps the text shown in B, as it says, and A shows it too.
  assert.equal(await b.retry(), true);
  await settled();
  assert.equal((await service.read(key))?.text, 'B again');
  assert.equal(a.snapshot().text, 'B again');
  // A send acknowledged in one window empties the other's composer as well.
  assert.equal(await a.clear(a.snapshot().record!.revision), true);
  await settled();
  assert.equal(b.snapshot().text, '');
  // With nothing typed here, Retry takes in what another writer saved unheard.
  service.onWrite = () => {};
  await service.write(key, { text: 'Saved elsewhere' }, a.snapshot().record!.revision);
  assert.equal(await a.retry(), true);
  assert.equal(a.snapshot().text, 'Saved elsewhere');
  assert.equal((await service.read(key))?.text, 'Saved elsewhere');
});
