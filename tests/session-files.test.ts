import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../src/agents/conversations';
import { moveConversationFolders } from '../src/agents/conversation-migration';
import { readSession, readSessions, sessionsFolder } from '../src/agents/session-files';
import { DeviceIdentity } from '../src/host/device';
import { parseIroriCommand } from '../src/domain/irori-command';
import { sessionList, sessionShown } from '../prompts';
import type { AgentId, StartRun } from '../src/domain/types';
import { conversationHeader, conversationLines } from './fixtures/conversations';

async function fixture(t: TestContext) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori sessions '));
  const sessions = sessionsFolder(path.join(dataDir, 'irori', 'you'));
  const open = () =>
    new ConversationStore(dataDir, new DeviceIdentity(dataDir), () => {}, sessions);
  const store = open();
  const owner = { kind: 'vault' as const, id: randomUUID(), name: 'KB' };
  /** One run: the person's instruction, a reply in two writes, a tool call and the end. */
  const run = async (target: ConversationStore, id: string, agent: AgentId, prompt: string) => {
    const runId = randomUUID();
    const eventId = randomUUID();
    const input: StartRun = { scopeId: owner.id, agent, prompt };
    await target.begin(id, { owner, agent, create: true }, { runId, eventId }, input);
    const reply = randomUUID();
    target.event(id, { id: reply, runId, type: 'text', text: '途中までの' });
    await target.flush();
    target.event(id, { id: reply, runId, type: 'text', text: '返答' });
    target.event(id, { runId, type: 'tool', text: 'Bash', details: '{"command":"ls"}' });
    await target.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
    return eventId;
  };
  const file = (id: string) => path.join(sessions, `${id}.jsonl`);
  t.after(async () => {
    await store.flush();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, sessions, open, store, owner, scope: { vault: owner.id }, run, file };
}

test('A conversation is one JSONL file in ~/irori/sessions: its metadata, then its events', async (t) => {
  const { dataDir, sessions, open, store, run, file, scope } = await fixture(t);
  assert.equal(sessions, path.join(dataDir, 'irori', 'sessions'));
  const id = randomUUID();
  await run(store, id, 'claude', '最初の指示\n二行目');
  // Nothing else is kept of it: no folder of its own anywhere.
  assert.deepEqual(await readdir(sessions), [`${id}.jsonl`]);
  // The data directory holds only this device's queue, never the conversation.
  assert.ok(!(await readdir(dataDir)).includes('conversations'));
  const [first, ...events] = (await conversationLines(file(id))).map((line) => JSON.parse(line));
  assert.equal(first.type, 'session');
  assert.equal(first.id, id);
  assert.equal(first.agent, 'claude');
  assert.equal(first.title, '最初の指示');
  assert.deepEqual(
    events.map((line) => [line.role, line.type, line.text]),
    [
      ['user', 'status', '最初の指示\n二行目'],
      ['agent', 'text', '途中までの'],
      ['agent', 'text', '返答'],
      ['agent', 'tool', 'Bash'],
      ['agent', 'done', '完了'],
    ],
  );
  if (process.platform !== 'win32') assert.equal((await stat(file(id))).mode & 0o777, 0o600);

  // A rename rewrites the first line and keeps the events byte for byte.
  const before = (await readFile(file(id), 'utf8')).split('\n').slice(1).join('\n');
  await store.rename(id, '名前を変えた');
  assert.equal((await conversationHeader(file(id))).title, '名前を変えた');
  assert.equal((await readFile(file(id), 'utf8')).split('\n').slice(1).join('\n'), before);

  // Another store reads it back, and the view joins the streamed reply.
  const opened = await open().read(id);
  assert.equal(opened.meta.title, '名前を変えた');
  assert.deepEqual(
    opened.events.map((event) => event.text),
    ['最初の指示\n二行目', '途中までの返答', 'Bash', '完了'],
  );

  // irori sessions reads the same file.
  const list = sessionList(await readSessions(sessions, scope));
  assert.match(list, /^1 conversations available/);
  assert.match(list, new RegExp(`${id}  .*  Claude Code  vault KB  名前を変えた`));
  const shown = sessionShown(await readSession(sessions, id, scope));
  assert.match(shown, /\] person: 最初の指示/);
  assert.match(shown, /\] agent: 途中までの返答/);
  assert.match(shown, /\] tool: Bash/);
  assert.doesNotMatch(shown, /"command"/, 'tool details stay in the file');
  await assert.rejects(readSession(sessions, randomUUID(), scope), /No session/);
  await assert.rejects(readSession(sessions, '../meta', scope), /not a session id/);

  await store.remove(id);
  assert.deepEqual(await readdir(sessions), []);
});

test('A rewind and a copy keep one file each; set-aside lines are not shown', async (t) => {
  const { sessions, store, run, file, scope } = await fixture(t);
  const id = randomUUID();
  await run(store, id, 'codex', '一つ目');
  const second = await run(store, id, 'codex', '二つ目');
  await store.rewind(id, second);
  const set = (await conversationLines(file(id))).slice(1).map((line) => JSON.parse(line));
  assert.equal(set.filter((line) => line.aside).length, 5, 'the second run is kept, set aside');
  const shown = sessionShown(await readSession(sessions, id, scope));
  assert.match(shown, /一つ目/);
  assert.doesNotMatch(shown, /二つ目/);
  const copy = randomUUID();
  const events = (await store.read(id)).events;
  await store.fork(id, events.at(-1)!.id!, copy, async (refs) => refs);
  assert.equal((await conversationHeader(file(copy))).forkedFrom?.conversationId, id);
  assert.equal((await readdir(sessions)).length, 2);
});

test('Conversations kept as folders in the data directory move to sessions and the folders go', async (t) => {
  const { dataDir, sessions, open, owner } = await fixture(t);
  const old = path.join(dataDir, 'conversations');
  const meta = (id: string) => ({
    schemaVersion: 1,
    id,
    owner,
    agent: 'antigravity',
    model: null,
    title: '以前の保存',
    titleSource: 'first-message',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:05:00.000Z',
    linkedNote: null,
    vaults: [],
    pinned: false,
    archived: false,
    forkedFrom: null,
    native: {},
  });
  const runId = randomUUID();
  const line = (text: string) =>
    JSON.stringify({
      id: randomUUID(),
      runId,
      at: '2026-12-01T10:00:00.000Z',
      role: 'user',
      type: 'status',
      text,
    }) + '\n';
  const kept = randomUUID();
  const damaged = randomUUID();
  const empty = randomUUID();
  await mkdir(path.join(old, kept), { recursive: true });
  await writeFile(path.join(old, kept, 'meta.json'), JSON.stringify(meta(kept), null, 2));
  await writeFile(path.join(old, kept, 'events.jsonl'), line('前の指示'));
  await mkdir(path.join(old, damaged));
  await writeFile(path.join(old, damaged, 'meta.json'), '{broken');
  await writeFile(path.join(old, damaged, 'events.jsonl'), line('壊れた会話の指示'));
  await mkdir(path.join(old, empty));
  const outside = path.join(dataDir, 'outside');
  await mkdir(outside);
  await writeFile(path.join(outside, 'keep.txt'), 'x');
  if (process.platform !== 'win32') await symlink(outside, path.join(old, randomUUID()));

  assert.deepEqual(await moveConversationFolders(dataDir, sessions), []);
  await assert.rejects(stat(old), 'the old folder is gone');
  assert.equal(
    await readFile(path.join(outside, 'keep.txt'), 'utf8'),
    'x',
    'a link goes as a link',
  );
  assert.deepEqual((await readdir(sessions)).sort(), [`${damaged}.jsonl`, `${kept}.jsonl`].sort());

  const store = open();
  const rows = await store.list(owner.id);
  const moved = rows.find((row) => row.id === kept);
  assert.equal(moved && 'title' in moved && moved.title, '以前の保存');
  assert.equal((await store.read(kept)).events[0].text, '前の指示');
  const broken = rows.find((row) => row.id === damaged);
  assert.ok(broken && 'damaged' in broken && broken.damaged, 'a damaged record stays damaged');
  assert.match(
    await readFile(path.join(sessions, `${damaged}.jsonl`), 'utf8'),
    /\{broken[\s\S]*壊れた会話の指示/,
    'kept whole',
  );
  // A second start finds nothing left to move.
  assert.deepEqual(await moveConversationFolders(dataDir, sessions), []);
});

test('irori sessions takes at most one session id', () => {
  const id = randomUUID();
  assert.deepEqual(parseIroriCommand(['sessions']), { kind: 'sessions' });
  assert.deepEqual(parseIroriCommand(['sessions', id]), { kind: 'sessions', id });
  assert.throws(() => parseIroriCommand(['sessions', id, id]), /at most one session id/);
  assert.throws(() => parseIroriCommand(['sessions', '--all']), /has no --all/);
});
