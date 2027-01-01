import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  migrateConversations,
  migratedId,
  moveConversationFolders,
} from '../src/agents/conversation-migration';
import { ConversationStore } from '../src/agents/conversations';
import { sessionKey } from '../src/agents/sessions';
import { DeviceIdentity } from '../src/host/device';
import { conversationMetas } from './fixtures/conversations';

test('Conversations kept before ADR 017 become conversations once, with their events, queue and handle', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori migration '));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const conversations = path.join(dataDir, 'agent-conversations');
  const sessions = path.join(dataDir, 'agent-sessions');
  await mkdir(conversations);
  await mkdir(sessions);
  const vault = { scopeId: randomUUID(), agent: 'antigravity' as const, root: '/work/研究' };
  const you = { scopeId: randomUUID(), agent: 'claude' as const, root: '/home/me/irori/you' };
  const gone = { scopeId: randomUUID(), agent: 'codex' as const, root: '/old/place/archive' };
  const runId = randomUUID();
  const activeRunId = randomUUID();
  const record = (binding: typeof vault | typeof you, extra: object = {}) => ({
    schemaVersion: 1,
    ...binding,
    events: [
      { runId, role: 'user', type: 'status', text: '最初の指示' },
      { runId, type: 'text', text: '日本語の返事' },
      { runId, type: 'tool', text: 'read', details: '{"path":"note.md"}' },
      { runId, type: 'done', text: '完了', outcome: 'completed' },
    ],
    queued: [],
    truncated: false,
    ...extra,
  });
  const write = (dir: string, binding: object, value: unknown) =>
    writeFile(
      path.join(dir, `${sessionKey(binding as typeof vault)}.json`),
      typeof value === 'string' ? value : JSON.stringify(value),
    );
  const queuedId = randomUUID();
  await write(
    conversations,
    vault,
    record(vault, {
      truncated: true,
      activeRunId,
      queued: [
        { id: queuedId, prompt: '待っていた指示', notePath: 'a.md', newSession: true },
        { id: randomUUID(), prompt: '二つ目' },
      ],
    }),
  );
  const session = (binding: object, handle: string) => ({
    schemaVersion: 1,
    ...binding,
    handle,
    access: 'full-access',
    updatedAt: new Date().toISOString(),
  });
  await write(sessions, vault, session(vault, 'agy-handle'));
  await write(conversations, you, record(you));
  // A handle alone, from a checkout no longer registered.
  await write(sessions, gone, session(gone, 'codex-handle'));
  // A damaged record and one filed under another binding's name.
  const damaged = { ...vault, agent: 'codex' as const };
  await write(conversations, damaged, '{broken');
  await writeFile(
    path.join(conversations, `${createHash('sha256').update('elsewhere').digest('hex')}.json`),
    JSON.stringify(record(vault)),
  );
  const before = await Promise.all(
    [conversations, sessions].flatMap(async (dir) =>
      Promise.all(
        (await readdir(dir)).map(async (name) => [
          name,
          await readFile(path.join(dir, name), 'utf8'),
        ]),
      ),
    ),
  );
  const device = new DeviceIdentity(dataDir);
  const options = {
    deviceId: () => device.id(),
    youId: you.scopeId,
    spaceName: (scopeId: string) => (scopeId === vault.scopeId ? '研究' : undefined),
  };
  const result = await migrateConversations(dataDir, options);
  assert.equal(result?.migrated, 3);
  assert.equal(result?.skipped.length, 2);
  const metas = await conversationMetas(dataDir);
  const deviceId = await device.id();
  const own = metas.find((meta) => meta.owner.id === vault.scopeId)!;
  assert.equal(own.id, migratedId(sessionKey(vault)));
  assert.deepEqual(own.owner, { kind: 'vault', id: vault.scopeId, name: '研究' });
  assert.equal(own.title, '以前の会話');
  assert.equal(own.titleSource, 'migration');
  assert.equal(own.agent, 'antigravity');
  assert.equal(own.native[deviceId].handle, 'agy-handle');
  assert.equal(own.native[deviceId].access, 'full-access');
  assert.equal(own.native[deviceId].root, createHash('sha256').update(vault.root).digest('hex'));
  const yours = metas.find((meta) => meta.owner.id === you.scopeId)!;
  assert.deepEqual(yours.owner, { kind: 'irori-agent', id: you.scopeId, name: 'irori agent' });
  assert.deepEqual(yours.native, {});
  const old = metas.find((meta) => meta.owner.id === gone.scopeId)!;
  assert.equal(old.owner.name, 'archive', 'a vault no longer registered keeps its folder name');
  assert.equal(old.native[deviceId].handle, 'codex-handle');
  for (const meta of metas) assert.ok(!JSON.stringify(meta).includes('/work/'), 'no local path');

  // The store reads what the migration wrote: the events, the queue and the unconfirmed run.
  const store = new ConversationStore(dataDir, device);
  const read = await store.read(own.id);
  assert.deepEqual(
    read.events.map((event) => [event.role ?? '', event.type, event.text.slice(0, 6)]),
    [
      ['', 'status', 'これより前の'],
      ['user', 'status', '最初の指示'],
      ['', 'text', '日本語の返事'],
      ['', 'tool', 'read'],
      ['', 'done', '完了'],
      ['', 'error', '前回の実行結'],
    ],
  );
  assert.deepEqual(
    read.queued.map((item) => [item.id, item.prompt]),
    [
      [queuedId, '待っていた指示'],
      [read.queued[1].id, '二つ目'],
    ],
  );
  assert.equal(read.activeRunId, undefined, 'a run of the old version is never sent again');
  assert.equal((await store.nextQueued(vault.scopeId))?.item.id, queuedId);
  assert.deepEqual(
    (await store.list(vault.scopeId)).map((row) => row.id),
    [own.id],
  );
  assert.equal((await store.read(old.id)).events.length, 0);

  // The old files are left as they were.
  const after = await Promise.all(
    [conversations, sessions].flatMap(async (dir) =>
      Promise.all(
        (await readdir(dir)).map(async (name) => [
          name,
          await readFile(path.join(dir, name), 'utf8'),
        ]),
      ),
    ),
  );
  assert.deepEqual(after, before);
  // It runs once; run again after the mark is lost, it adds nothing.
  assert.equal(await migrateConversations(dataDir, options), undefined);
  await rm(path.join(dataDir, 'conversations-migrated.json'));
  assert.equal((await migrateConversations(dataDir, options))?.migrated, 0);
  assert.equal((await conversationMetas(dataDir)).length, 3);
});

test('A first start, with no records of before ADR 017, goes through and is not looked at again', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori migration empty '));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const options = { deviceId: async () => randomUUID(), spaceName: () => undefined };
  assert.deepEqual(await migrateConversations(dataDir, options), { migrated: 0, skipped: [] });
  assert.deepEqual(await readdir(dataDir), ['conversations-migrated.json']);
});

/** Conversations kept as folders, as from 0.1.60 to 0.3.28, each with one event. */
async function oldFolders(t: TestContext, count: number) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori folder move '));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const sessions = path.join(dataDir, 'sessions');
  const ids = Array.from({ length: count }, () => randomUUID());
  const folder = (id: string) => path.join(dataDir, 'conversations', id);
  const event = (id: string) => `{"text":"said in ${id}"}\n`;
  for (const id of ids) {
    await mkdir(folder(id), { recursive: true });
    await writeFile(path.join(folder(id), 'meta.json'), JSON.stringify({ id }));
    await writeFile(path.join(folder(id), 'events.jsonl'), event(id));
  }
  const moved = (id: string) => `{"type":"session","id":"${id}"}\n${event(id)}`;
  const file = (id: string) => path.join(sessions, `${id}.jsonl`);
  return { dataDir, sessions, ids, folder, moved, file };
}

test('A conversation moved by a start that stopped before removing its old folder keeps what was said since', async (t) => {
  const { dataDir, sessions, ids, moved, file } = await oldFolders(t, 2);
  const [interrupted, waiting] = ids;
  const since = moved(interrupted) + '{"text":"said after the move"}\n';
  await mkdir(sessions);
  await writeFile(file(interrupted), since);
  // The disk does not say for a moment that the file is there.
  const { lstat } = fs;
  let asked = 0;
  t.mock.method(console, 'warn', () => {});
  const failing = t.mock.method(fs, 'lstat', (async (...args: Parameters<typeof lstat>) => {
    if (args[0] === file(interrupted) && !asked++)
      throw Object.assign(Error('input/output error'), { code: 'EIO' });
    return lstat(...args);
  }) as typeof lstat);
  assert.deepEqual(await moveConversationFolders(dataDir, sessions), [interrupted]);
  failing.mock.restore();
  assert.equal(await readFile(file(interrupted), 'utf8'), since);
  assert.deepEqual(await moveConversationFolders(dataDir, sessions), []);
  assert.equal(await readFile(file(interrupted), 'utf8'), since);
  assert.equal(await readFile(file(waiting), 'utf8'), moved(waiting));
  await assert.rejects(readdir(path.join(dataDir, 'conversations')), { code: 'ENOENT' });
});

test('An old conversation folder that cannot be moved stays, is named, and moves at the next start', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const [call, refused] of [
    ['readFile', 'events.jsonl'],
    ['lstat', 'events.jsonl'],
    ['lstat', 'meta.json'],
  ] as const) {
    const { dataDir, sessions, ids, folder, moved, file } = await oldFolders(t, 2);
    const [stuck, other] = ids;
    const says = `${call} of ${refused}`;
    const given = fs[call] as (...args: unknown[]) => Promise<unknown>;
    const failing = t.mock.method(fs, call, (async (...args: unknown[]) => {
      if (args[0] === path.join(folder(stuck), refused))
        throw Object.assign(Error('input/output error'), { code: 'EIO' });
      return given(...args);
    }) as never);
    const failed = await moveConversationFolders(dataDir, sessions);
    failing.mock.restore();
    assert.deepEqual(failed, [stuck], says);
    assert.deepEqual(await readdir(sessions), [`${other}.jsonl`], `nothing half moved: ${says}`);
    assert.deepEqual((await readdir(folder(stuck))).sort(), ['events.jsonl', 'meta.json'], says);
    assert.deepEqual(await moveConversationFolders(dataDir, sessions), [], says);
    for (const id of ids) assert.equal(await readFile(file(id), 'utf8'), moved(id), says);
    await assert.rejects(readdir(path.join(dataDir, 'conversations')), { code: 'ENOENT' }, says);
  }
});
