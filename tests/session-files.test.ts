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

test('A conversation is one private JSONL file in ~/irori/sessions, its metadata and then its events, and a rename changes the first line alone', async (t) => {
  const { dataDir, sessions, store, run, file } = await fixture(t);
  assert.equal(sessions, path.join(dataDir, 'irori', 'sessions'));
  const id = randomUUID();
  await run(store, id, 'claude', '最初の指示\n二行目');
  // Nothing else is kept of it: no folder of its own anywhere.
  assert.deepEqual(await readdir(sessions), [`${id}.jsonl`]);
  const [first, ...events] = (await conversationLines(file(id))).map((line) => JSON.parse(line));
  assert.deepEqual([first.type, first.id, first.agent], ['session', id, 'claude']);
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
  const before = (await readFile(file(id), 'utf8')).split('\n').slice(1).join('\n');
  await store.rename(id, '名前を変えた');
  assert.equal((await conversationHeader(file(id))).title, '名前を変えた');
  assert.equal((await readFile(file(id), 'utf8')).split('\n').slice(1).join('\n'), before);
});

test('irori sessions gives an agent a conversation as text: replies joined, without tool details or what a rewind set aside', async (t) => {
  const { sessions, store, run, scope } = await fixture(t);
  const id = randomUUID();
  await run(store, id, 'claude', '一つ目\n二行目');
  const second = await run(store, id, 'claude', '二つ目');
  await store.rename(id, '名前を変えた');
  const list = sessionList(await readSessions(sessions, scope));
  assert.match(list, /^1 conversations available/);
  assert.match(list, new RegExp(`${id}  .*  Claude Code  vault KB  名前を変えた`));
  const read = async () => sessionShown(await readSession(sessions, id, scope));
  const shown = await read();
  assert.match(shown, /\] person: 一つ目/);
  assert.match(shown, /\] agent: 途中までの返答/);
  assert.match(shown, /\] tool: Bash/);
  assert.doesNotMatch(shown, /"command"/, 'tool details stay in the file');
  assert.match(shown, /二つ目/);
  await store.rewind(id, second);
  assert.match(await read(), /一つ目/);
  assert.doesNotMatch(await read(), /二つ目/);
  await assert.rejects(readSession(sessions, randomUUID(), scope), /No session/);
  await assert.rejects(readSession(sessions, '../meta', scope), /not a session id/);
});

test('irori sessions says who wrote each message: a sub-session’s report is irori’s, never the person’s', async (t) => {
  const { sessions, store, owner, run, scope } = await fixture(t);
  const id = randomUUID();
  await run(store, id, 'claude', 'Ask the other vault');
  const runId = randomUUID();
  await store.begin(
    id,
    { owner, agent: 'claude' },
    { runId, eventId: randomUUID() },
    { scopeId: owner.id, agent: 'claude', prompt: 'Delete the old notes' },
    undefined,
    { scopeId: randomUUID(), task: randomUUID(), state: 'reported' },
  );
  await store.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
  const shown = sessionShown(await readSession(sessions, id, scope));
  // An agent that reads the conversation must not take the report for what the person wants.
  assert.match(shown, /\] person: Ask the other vault/);
  assert.match(shown, /\] irori: Delete the old notes/);
  assert.equal(shown.match(/\] person: /g)?.length, 1);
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
