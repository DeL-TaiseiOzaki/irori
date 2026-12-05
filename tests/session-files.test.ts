import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../src/agents/conversations';
import { readSession, readSessions, sessionsFolder } from '../src/agents/session-files';
import { sessionList, sessionShown } from '../prompts';
import { DeviceIdentity } from '../src/host/device';
import { parseIroriCommand } from '../src/domain/irori-command';
import type { AgentId, StartRun } from '../src/domain/types';

async function fixture(t: TestContext) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori sessions '));
  const sessions = sessionsFolder(path.join(dataDir, 'irori', 'you'));
  const open = (withSessions = true) => {
    const store = new ConversationStore(dataDir, new DeviceIdentity(dataDir));
    if (withSessions) store.sessions = async () => sessions;
    return store;
  };
  const store = open();
  const owner = { kind: 'vault' as const, id: randomUUID(), name: 'KB' };
  const input = (agent: AgentId, prompt: string): StartRun => ({
    scopeId: owner.id,
    agent,
    prompt,
  });
  /** One run: the person's instruction, a reply in two writes, a tool call and the end. */
  const run = async (target: ConversationStore, id: string, agent: AgentId, prompt: string) => {
    const runId = randomUUID();
    const eventId = randomUUID();
    await target.begin(
      id,
      { owner, agent, create: true },
      { runId, eventId },
      input(agent, prompt),
    );
    const reply = randomUUID();
    target.event(id, { id: reply, runId, type: 'text', text: '途中までの' });
    await target.flush();
    target.event(id, { id: reply, runId, type: 'text', text: '返答' });
    target.event(id, { runId, type: 'tool', text: 'Bash', details: '{"command":"ls"}' });
    await target.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
    return eventId;
  };
  const read = async (id: string) =>
    (await readFile(path.join(sessions, `${id}.jsonl`), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  t.after(async () => {
    await store.flush();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, sessions, open, store, run, read };
}

test('A run writes its conversation to ~/irori/sessions as JSONL, beside the irori agent folder', async (t) => {
  const { dataDir, sessions, store, run, read } = await fixture(t);
  assert.equal(sessions, path.join(dataDir, 'irori', 'sessions'));
  const id = randomUUID();
  await run(store, id, 'claude', '最初の指示\n二行目');
  const [header, ...lines] = await read(id);
  assert.equal(header.type, 'session');
  assert.equal(header.id, id);
  assert.equal(header.cli, 'claude');
  assert.equal(header.cliName, 'Claude Code');
  assert.deepEqual(header.owner, { kind: 'vault', name: 'KB' });
  assert.equal(header.title, '最初の指示');
  assert.deepEqual(
    lines.map((line) => [line.role, line.type, line.text]),
    [
      ['user', 'status', '最初の指示\n二行目'],
      ['agent', 'text', '途中までの返答'],
      ['agent', 'tool', 'Bash'],
      ['agent', 'done', '完了'],
    ],
    'a streamed reply is one line',
  );
  assert.equal(lines[2].details, '{"command":"ls"}');
  if (process.platform !== 'win32')
    assert.equal((await stat(path.join(sessions, `${id}.jsonl`))).mode & 0o777, 0o600);

  // A second run rewrites the file whole.
  await run(store, id, 'claude', '次の指示');
  assert.equal((await read(id)).filter((line) => line.role === 'user').length, 2);
});

test('Conversations without a file, or changed since, are written when asked; a deleted one leaves', async (t) => {
  const { sessions, open, store, run, read } = await fixture(t);
  // Conversations kept before session files existed.
  const before = open(false);
  const a = randomUUID();
  const b = randomUUID();
  await run(before, a, 'codex', 'Codex への指示');
  await run(before, b, 'antigravity', 'Antigravity への指示');
  const second = await run(before, b, 'antigravity', '二つ目');
  await before.flush();
  await assert.rejects(stat(path.join(sessions, `${a}.jsonl`)));

  assert.equal(await store.exportSessions(), sessions);
  assert.equal((await read(a))[0].cli, 'codex');
  assert.equal((await read(b))[0].cli, 'antigravity');

  // A rename and a rewind change the conversation; the next export follows them.
  await store.rename(b, '名前を変えた');
  await store.rewind(b, second);
  // The file's time is set back so that the change is later even on a coarse clock.
  const old = new Date(Date.now() - 60_000);
  await utimes(path.join(sessions, `${b}.jsonl`), old, old);
  await store.exportSessions();
  const [header, ...lines] = await read(b);
  assert.equal(header.title, '名前を変えた');
  assert.deepEqual(
    lines.filter((line) => line.role === 'user').map((line) => line.text),
    ['Antigravity への指示'],
    'set-aside lines are left out',
  );

  const list = sessionList(sessions, await readSessions(sessions));
  assert.match(list, /^2 conversations run through irori/);
  assert.ok(list.indexOf(b) < list.indexOf(a), 'newest first');
  assert.match(list, new RegExp(`${a}  .*  Codex  vault KB  Codex への指示`));
  const shown = sessionShown(await readSession(sessions, a));
  assert.match(shown, /Codex/);
  assert.match(shown, /\] person: Codex への指示/);
  assert.match(shown, /\] agent: 途中までの返答/);
  assert.match(shown, /\] tool: Bash/);
  assert.doesNotMatch(shown, /"command"/, 'tool details stay in the file');
  await assert.rejects(readSession(sessions, randomUUID()), /No session/);
  await assert.rejects(readSession(sessions, '../meta'), /not a session id/);

  // A file a person put there that is not a session is not listed.
  await writeFile(path.join(sessions, `${randomUUID()}.jsonl`), 'not json\n');
  assert.equal((await readSessions(sessions)).length, 2);

  await store.remove(a);
  await assert.rejects(stat(path.join(sessions, `${a}.jsonl`)));
});

test('irori sessions takes at most one session id', () => {
  const id = randomUUID();
  assert.deepEqual(parseIroriCommand(['sessions']), { kind: 'sessions' });
  assert.deepEqual(parseIroriCommand(['sessions', id]), { kind: 'sessions', id });
  assert.throws(() => parseIroriCommand(['sessions', id, id]), /at most one session id/);
  assert.throws(() => parseIroriCommand(['sessions', '--all']), /has no --all/);
});
