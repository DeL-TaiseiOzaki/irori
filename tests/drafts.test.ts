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
  iroriDraft,
  draftKey,
  sameDraft,
  type DraftBackend,
  type DraftKey,
  type DraftRecord,
  type DraftValue,
} from '../src/domain/drafts';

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

test('Device drafts survive host restart, preserve empty text, and retain acknowledged clears as tombstones', async (t) => {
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
  assert.deepEqual((await readdir(space.root)).sort(), ['.gitignore', '.irori']);
});

test('What is written to the irori agent waits by workspace and column, with no vault behind it', async (t) => {
  const { files, service } = await fixture(t);
  const [you, one, two] = [randomUUID(), randomUUID(), randomUUID()];
  const first = iroriDraft(you, one);
  const written = await service.write(first, { text: '依頼' }, null);
  const beside = iroriDraft(you, one, 'you-2');
  assert.equal(await service.read(beside), null);
  assert.equal(await service.read(iroriDraft(you, two)), null);
  await service.write(beside, { text: '2 列目' }, null);
  // Another start of irori finds it.
  const restarted = new DraftService(files);
  assert.equal((await restarted.read(first))?.text, '依頼');
  await restarted.write(first, { text: null }, written.revision);
  assert.equal((await restarted.read(first))?.text, null);
  assert.equal((await restarted.read(beside))?.text, '2 列目');
  assert.ok(sameDraft(first, draftKey.parse({ ...first })));
  assert.ok(!sameDraft(first, beside));
  assert.ok(!sameDraft(first, iroriDraft(you, two)));
});

test('Provider, scope, canonical checkout and conflict path are isolated; base version stays discoverable', async (t) => {
  const { base, files, space, service, key } = await fixture(t);
  await service.write(key, { text: 'Claude draft' }, null);
  assert.equal(await service.read({ ...key, kind: 'composer', agent: 'codex' }), null);
  // A second dock column keeps its own draft beside the first column's.
  assert.equal(await service.read({ ...key, kind: 'composer', column: 2 }), null);
  // irori mode's composer, which begins a new conversation, keeps words of its own.
  assert.equal(await service.read({ ...key, kind: 'composer', fresh: true }), null);
  await service.write({ ...key, kind: 'composer', column: 2 }, { text: 'Second column' }, null);
  assert.equal((await service.read(key))?.text, 'Claude draft');
  await mkdir(path.join(base, 'team'));
  const team = await files.register(path.join(base, 'team'), 'Team', 'team');
  assert.equal(
    await service.read({ kind: 'composer', scopeId: team.scopeId, agent: 'claude' }),
    null,
  );
  const conflict: DraftKey = { kind: 'git-resolution', scopeId: space.scopeId, path: 'README.md' };
  await service.write(conflict, { text: '', baseVersion: 'old-native-version' }, null);
  assert.equal((await service.read(conflict))?.baseVersion, 'old-native-version');
  assert.equal(await service.read({ ...conflict, path: 'another.md' }), null);
  assert.equal(await service.read({ kind: 'git-commit', scopeId: space.scopeId }), null);
  await mkdir(path.join(base, 'copied-checkout'));
  const copied = new DraftService({
    dataDir: files.dataDir,
    get: () => ({ ...space, root: path.join(base, 'copied-checkout') }),
  });
  assert.equal(await copied.read(key), null);
  await symlink(space.root, path.join(base, 'alias'), 'dir');
  const alias = new DraftService({
    dataDir: files.dataDir,
    get: () => ({ ...space, root: path.join(base, 'alias') }),
  });
  assert.equal((await alias.read(key))?.text, 'Claude draft');
});

test('Validation bounds records and rejects unknown targets, malformed keys, missing base versions and corrupt storage', async (t) => {
  const { files, service, key, space } = await fixture(t);
  for (const value of ['../escape', '/absolute', 'C:/windows', 'a\\b', 'a//b', 'a/./b', 'a\0b'])
    assert.equal(
      draftKey.safeParse({ kind: 'git-resolution', scopeId: space.scopeId, path: value }).success,
      false,
    );
  await assert.rejects(
    service.read({ kind: 'composer', scopeId: randomUUID(), agent: 'claude' }),
    /Unknown space/,
  );
  await assert.rejects(service.write(key, { text: 'あ'.repeat(800000) }, null), /too large/);
  await assert.rejects(
    service.write(
      { kind: 'git-resolution', scopeId: space.scopeId, path: 'file.md' },
      { text: '' },
      null,
    ),
    /base version/,
  );
  await service.write(key, { text: 'Recoverable' }, null);
  const dir = path.join(files.dataDir, 'drafts');
  const filename = path.join(dir, (await readdir(dir))[0]);
  await writeFile(filename, '{broken JSON');
  await assert.rejects(service.read(key));
  await assert.rejects(service.write(key, { text: 'Must not erase corruption' }, null));
  assert.equal(await readFile(filename, 'utf8'), '{broken JSON');
});

test('Concurrent stale draft writes cannot overwrite a later revision', async (t) => {
  const { service, key } = await fixture(t);
  const first = await service.write(key, { text: 'Initial' }, null);
  const results = await Promise.allSettled([
    service.write(key, { text: 'First writer' }, first.revision),
    service.write(key, { text: 'Stale writer' }, first.revision),
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.equal((await service.read(key))?.text, 'First writer');
});

test('Device draft reads and writes refuse aliased records and preserve their previous bytes on storage failure', async (t) => {
  const { files, service, key } = await fixture(t);
  const first = await service.write(key, { text: 'Keep the durable original' }, null);
  const dir = path.join(files.dataDir, 'drafts');
  const filename = path.join(dir, (await readdir(dir))[0]);
  const saved = `${filename}.saved`;
  await rename(filename, saved);
  await mkdir(filename);
  await assert.rejects(
    service.write(key, { text: 'Cannot persist' }, first.revision),
    /Invalid draft/,
  );
  assert.equal(JSON.parse(await readFile(saved, 'utf8')).text, 'Keep the durable original');
  await rm(filename, { recursive: true });
  await symlink(saved, filename);
  await assert.rejects(service.read(key), /Invalid draft/);
  await assert.rejects(
    service.write(key, { text: 'Cannot follow alias' }, first.revision),
    /Invalid draft/,
  );
  assert.equal(JSON.parse(await readFile(saved, 'utf8')).text, 'Keep the durable original');
});

test('Git review drafts survive restart and isolate repositories, other draft kinds and vaults', async (t) => {
  const { base, files, space, service, key: composer } = await fixture(t);
  const own: DraftKey = { kind: 'git-review', scopeId: space.scopeId };
  const child: DraftKey = { ...own, repository: 'projects/library with spaces' };
  const commit: DraftKey = { kind: 'git-commit', scopeId: space.scopeId };
  await service.write(own, { text: '[{"body":"Review the vault"}]' }, null);
  await service.write(child, { text: '[{"body":"Review the library"}]' }, null);
  await service.write(commit, { text: 'Unfinished commit message' }, null);
  await service.write(composer, { text: 'Existing agent instructions' }, null);

  const restartedFiles = new FileService(files.dataDir);
  await restartedFiles.init();
  const restarted = new DraftService(restartedFiles);
  assert.equal((await restarted.read(own))?.text, '[{"body":"Review the vault"}]');
  assert.equal((await restarted.read(child))?.text, '[{"body":"Review the library"}]');
  assert.equal((await restarted.read(commit))?.text, 'Unfinished commit message');
  assert.equal((await restarted.read(composer))?.text, 'Existing agent instructions');
  assert.equal(await restarted.read({ ...child, repository: 'projects/another' }), null);
  assert.equal(
    await restarted.read({
      kind: 'git-commit',
      scopeId: space.scopeId,
      repository: child.repository,
    }),
    null,
  );

  await mkdir(path.join(base, 'other-vault'));
  const other = await restartedFiles.register(path.join(base, 'other-vault'), 'Other', 'team');
  assert.equal(await restarted.read({ ...own, scopeId: other.scopeId }), null);
  for (const repository of ['../outside', '/absolute', 'C:/windows', 'a\\b', 'a//b', 'a/./b', '']) {
    assert.equal(draftKey.safeParse({ ...own, repository }).success, false);
    await assert.rejects(restarted.read({ ...own, repository }));
  }
});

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

test('Write failures remain visible and keep text until explicit retry succeeds; deleting all text is durable', async (t) => {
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
});

test('Explicit retry reloads a clean draft and preserves unsaved text after a stale-revision refusal', async (t) => {
  const { service, key } = await fixture(t);
  const controller = new DraftController(key, backend(service));
  await controller.load();
  controller.setText('Previously persisted');
  await controller.flush();
  let external = await service.write(
    key,
    { text: 'Newer external draft' },
    controller.snapshot().record!.revision,
  );
  assert.equal(await controller.retry(), true);
  assert.equal(controller.snapshot().text, 'Newer external draft');
  external = await service.write(key, { text: 'Another writer' }, external.revision);
  controller.setText('My unsaved local input');
  assert.equal(await controller.flush(), false);
  assert.equal(controller.snapshot().text, 'My unsaved local input');
  assert.equal((await service.read(key))?.revision, external.revision);
  assert.equal(await controller.retry(), true);
  assert.equal((await service.read(key))?.text, 'My unsaved local input');
});

test('An acknowledged clear that cannot reach disk reports failure until the tombstone is durably retried', async (t) => {
  const { service, key } = await fixture(t);
  let failClear = true;
  const controller = new DraftController(key, {
    ...backend(service),
    draftWrite: async (target, value, revision) => {
      if (value.text === null && failClear) throw Error('Fixture clear failure');
      return service.write(target, value, revision);
    },
  });
  await controller.load();
  controller.setText('Acknowledged message');
  await controller.flush();
  assert.equal(await controller.clear(controller.snapshot().record!.revision), false);
  assert.match(controller.snapshot().error, /clear failure/);
  assert.equal((await service.read(key))?.text, 'Acknowledged message');
  failClear = false;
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
  // Retry keeps the text shown in B, as it says, and A shows it too.
  assert.equal(await b.retry(), true);
  await settled();
  assert.equal((await service.read(key))?.text, 'B again');
  assert.equal(a.snapshot().text, 'B again');
  // A send acknowledged in one window empties the other's composer as well.
  assert.equal(await a.clear(a.snapshot().record!.revision), true);
  await settled();
  assert.equal(b.snapshot().text, '');
});

test('Draft keys compare by their fields, and a first column keeps the key it had before columns', () => {
  const scopeId = randomUUID();
  assert.deepEqual(composerDraft(scopeId, 'claude'), {
    scopeId,
    kind: 'composer',
    agent: 'claude',
  });
  assert.deepEqual(composerDraft(scopeId, 'claude', 1), composerDraft(scopeId, 'claude'));
  assert.equal(
    sameDraft(composerDraft(scopeId, 'codex', 2), {
      column: 2,
      agent: 'codex',
      kind: 'composer',
      scopeId,
    }),
    true,
  );
  assert.equal(
    sameDraft(composerDraft(scopeId, 'codex', 2), composerDraft(scopeId, 'codex')),
    false,
  );
  assert.equal(sameDraft(composerDraft(scopeId, 'codex'), composerDraft(scopeId, 'claude')), false);
  assert.equal(
    sameDraft({ scopeId, kind: 'git-commit' }, { scopeId, kind: 'git-commit', repository: 'sub' }),
    false,
  );
  assert.equal(sameDraft({ scopeId, kind: 'git-commit' }, { scopeId, kind: 'git-review' }), false);
});

test('What is typed in a Schema form waits by its owner, a vault or no vault at all', async (t) => {
  const { files, service, space } = await fixture(t);
  const agent = randomUUID();
  const vault: DraftKey = { kind: 'schema', scopeId: space.scopeId };
  const none: DraftKey = { kind: 'schema', scopeId: agent };
  await service.write(vault, { text: '{"rule:":{"name":"tone"}}' }, null);
  await service.write(none, { text: '{"instructions:AGENTS.md":{"text":"依頼"}}' }, null);
  const restarted = new DraftService(files);
  assert.equal((await restarted.read(vault))?.text, '{"rule:":{"name":"tone"}}');
  assert.equal((await restarted.read(none))?.text, '{"instructions:AGENTS.md":{"text":"依頼"}}');
  // A vault on an SSH host keeps them here, under its host and folder there.
  restarted.elsewhere = () => 'ssh:host:/srv/notes';
  assert.equal(await restarted.read(vault), null);
  assert.ok(sameDraft(vault, draftKey.parse({ ...vault })));
  assert.ok(!sameDraft(vault, none));
});
