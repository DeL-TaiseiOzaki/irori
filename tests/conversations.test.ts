import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import diskFs, { promises as fs } from 'node:fs';
import {
  appendFile,
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ConversationStore,
  jsonLine,
  storedEvent,
  storedLine,
  viewDetails,
} from '../src/agents/conversations';
import { AttachmentStore } from '../src/agents/attachments';
import { DeviceIdentity } from '../src/host/device';
import type { StartRun } from '../src/domain/types';
import { isDamaged } from '../src/domain/conversation';

const posix = process.platform !== 'win32';

async function fixture(t: TestContext) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori conversation '));
  const open = () => new ConversationStore(dataDir, new DeviceIdentity(dataDir));
  const store = open();
  const owner = { kind: 'vault' as const, id: randomUUID(), name: 'KB' };
  const placement = { owner, agent: 'antigravity' as const, create: true };
  const input = (prompt: string, extra: Partial<StartRun> = {}): StartRun => ({
    scopeId: owner.id,
    agent: 'antigravity',
    prompt,
    ...extra,
  });
  /** A conversation's one file: its metadata on the first line, then its events (ADR 081). */
  const file = (id: string) => path.join(dataDir, 'sessions', `${id}.jsonl`);
  t.after(async () => {
    await store.flush();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, open, store, owner, placement, input, file };
}
/** The event lines of a conversation's file, after its first line. */
async function lines(file: string) {
  return (await readFile(file, 'utf8')).split('\n').filter(Boolean).slice(1);
}
/** The metadata on a conversation file's first line. */
async function header(file: string) {
  return JSON.parse((await readFile(file, 'utf8')).split('\n')[0]);
}
const diskFull = () => Object.assign(Error('disk full'), { code: 'ENOSPC' });
/** The disk refuses what replaces a file of `folder`, after `taken` such writes, until restored. */
function refuseFilesOf(t: TestContext, folder: string, taken = 0) {
  const { rename } = diskFs;
  let writes = 0;
  const refusal = t.mock.method(diskFs, 'rename', ((from, to, done) =>
    path.basename(path.dirname(String(to))) === folder && ++writes > taken
      ? done(diskFull())
      : rename(from, to, done)) as typeof rename);
  return () => {
    refusal.mock.restore();
    assert.ok(writes > taken, `a write in ${folder} was refused`);
  };
}
/** What follows a conversation file's first line. */
const afterHeader = (text: string) => text.slice(text.indexOf('\n') + 1);

test('A conversation is written with its first instruction and titled by that instruction’s first line; only its owner and CLI write to it, under an id the host gave', async (t) => {
  const { dataDir, open, store, owner, placement, input, file } = await fixture(t);
  const id = store.reserve(owner.id, 'antigravity');
  // A reserved id writes nothing until an instruction arrives.
  await assert.rejects(stat(path.join(dataDir, 'sessions')));
  const title = 'あ'.repeat(48) + '👨‍👩‍👧' + 'い'.repeat(10);
  const sources = [{ scopeId: randomUUID(), path: '資料/出典.md' }];
  const queue = await store.enqueue(
    id,
    { owner, agent: 'antigravity' },
    input(`\n  ${title}\n次の行  `, { notePath: 'Wiki/選択.md', sources }),
  );
  queue[0].prompt = 'changed';
  sources[0].path = 'changed.md';
  const meta = await header(file(id));
  assert.equal(meta.type, 'session');
  assert.equal(meta.id, id);
  assert.deepEqual(meta.owner, owner);
  assert.equal(meta.agent, 'antigravity');
  assert.equal(meta.title, 'あ'.repeat(48) + '👨‍👩‍👧' + 'い', 'cut at 50 characters, never inside one');
  assert.equal(meta.titleSource, 'first-message');
  assert.equal(meta.linkedNote, 'Wiki/選択.md');
  assert.deepEqual(meta.native, {});
  assert.deepEqual(await readdir(path.join(dataDir, 'sessions')), [`${id}.jsonl`]);
  assert.ok(!(await readdir(dataDir)).includes('conversations'));
  // The queue is this device's: it stays in the data directory, never in the conversation.
  assert.doesNotMatch(await readFile(file(id), 'utf8'), /次の行/);
  const restarted = open();
  const saved = await restarted.read(id);
  assert.equal(saved.queued[0].prompt, `\n  ${title}\n次の行  `);
  assert.equal(saved.queued[0].notePath, 'Wiki/選択.md');
  assert.equal(saved.queued[0].sources?.[0].path, '資料/出典.md');
  if (posix) {
    assert.equal((await stat(file(id))).mode & 0o777, 0o600);
    assert.equal(
      (await stat(path.join(dataDir, 'conversation-state', `${id}.json`))).mode & 0o777,
      0o600,
    );
  }
  // An id nobody reserved, another owner's, or another CLI's is refused.
  await assert.rejects(
    store.enqueue(randomUUID(), { owner, agent: 'antigravity' }, input('x')),
    /ありません/,
  );
  await assert.rejects(
    store.enqueue(id, { owner: { ...owner, id: randomUUID() }, agent: 'antigravity' }, input('x')),
    /持ち主/,
  );
  await assert.rejects(
    store.enqueue(id, { ...placement, agent: 'codex' }, input('x')),
    /Antigravity CLI/,
  );
  const [row] = await restarted.list(owner.id);
  assert.ok(row && !('damaged' in row));
  assert.equal(row.queued, 1);
  assert.equal(row.running, false);
  assert.deepEqual(await restarted.list(randomUUID()), []);
});

test('Events are appended, a streamed reply keeps one id across writes, and details over 1 MiB keep a marker', async (t) => {
  const { open, store, owner, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const runId = randomUUID();
  const eventId = randomUUID();
  await store.begin(id, placement, { runId, eventId }, input('最初の指示'));
  // What the run was asked is kept, for a board drawn after a restart.
  const [summary] = await store.list(owner.id);
  assert.equal(!('damaged' in summary) && summary.request, '最初の指示');
  const path_ = file(id);
  const first = afterHeader(await readFile(path_, 'utf8'));
  const reply = randomUUID();
  store.event(id, { id: reply, runId, type: 'text', text: '途中までの' });
  await store.flush();
  store.event(id, { id: reply, runId, type: 'text', text: '日本語' });
  const details = '日本語'.repeat(200000); // 1.8 MB of UTF-8
  store.event(id, { runId, type: 'tool', text: 'read', details, call: 'call-1' });
  store.event(id, {
    runId,
    type: 'tool',
    text: 'read の結果',
    details: 'ok',
    call: 'call-1',
    result: true,
  });
  const long = randomUUID();
  store.event(id, { id: long, runId, type: 'text', text: 'x'.repeat(2.5 * 1024 * 1024) });
  store.event(id, {
    runId,
    type: 'question',
    text: '質問',
    requestId: randomUUID(),
    questions: [{ id: 'q', title: '選択' }],
  });
  await store.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
  // Events are appended only: what was written stays byte for byte after the first line.
  assert.ok(afterHeader(await readFile(path_, 'utf8')).startsWith(first));
  const stored = (await lines(path_)).map((line) => JSON.parse(line));
  assert.equal(stored.filter((line) => line.id === reply).length, 2, 'two writes, one id');
  assert.ok(stored.filter((line) => line.id === long).length >= 3, 'a long reply spans lines');
  const tool = stored.find((line) => line.call === 'call-1' && !line.result);
  assert.equal(tool.cut, Buffer.byteLength(details));
  assert.ok(Buffer.byteLength(tool.details) <= 1024 * 1024);
  assert.ok(tool.details.startsWith('日本語'));
  const { events, earlier, damaged, activeRunId, meta } = await open().read(id);
  assert.equal(earlier, 0);
  assert.equal(damaged, 0);
  assert.equal(activeRunId, undefined);
  assert.equal(meta.updatedAt > meta.createdAt, true);
  assert.deepEqual(
    events.map((event) => [event.role ?? '', event.type]),
    [
      ['user', 'status'],
      ['', 'text'],
      ['', 'tool'],
      ['', 'tool'],
      ['', 'text'],
      ['', 'status'],
      ['', 'done'],
    ],
  );
  assert.equal(events[0].id, eventId);
  assert.equal(events[1].text, '途中までの日本語');
  assert.equal(events[1].id, reply);
  assert.equal(events[2].details?.length, viewDetails, 'a view gets the first 16,000');
  assert.equal(events[2].cut, Buffer.byteLength(details));
  assert.equal(events[3].result, true);
  assert.equal(events[4].text.length, 2.5 * 1024 * 1024, 'text is kept whole');
  assert.ok(events.every((event) => !event.requestId && !event.questions));
  assert.ok(events.every((event) => event.conversationId === id && event.agent === 'antigravity'));
});

test('A request is kept as a status line saying what was decided about what; an older one reads as before', async (t) => {
  const { open, store, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const runId = randomUUID();
  await store.begin(id, placement, { runId, eventId: randomUUID() }, input('指示'));
  store.event(id, {
    runId,
    type: 'permission',
    text: '確認',
    requestId: randomUUID(),
    details: 'rm -rf data',
    target: 'rm -rf data',
    decision: 'denied',
  });
  store.event(id, {
    runId,
    type: 'question',
    text: '質問',
    requestId: randomUUID(),
    questions: [{ id: 'q', title: '選択' }],
    decision: 'answered',
    target: 'x'.repeat(500),
  });
  // An earlier version's record of a request: the words it was asked with, nothing more.
  store.event(id, { runId, type: 'status', text: '古い確認' });
  await store.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
  const stored = (await lines(file(id))).map((line) => JSON.parse(line));
  // No new kind of line: an earlier version, whose reader drops keys it does not know,
  // reads each as the status line it always was.
  assert.ok(stored.every((line) => ['status', 'done'].includes(line.type)));
  const earlier = storedEvent.omit({ decision: true, target: true });
  for (const line of stored) assert.equal(earlier.safeParse(line).success, true);
  const { events, damaged } = await open().read(id);
  assert.equal(damaged, 0);
  const [denied, answered, older] = events.filter((event) => event.text !== '指示').slice(0, 3);
  assert.deepEqual(
    [denied.type, denied.decision, denied.target],
    ['status', 'denied', 'rm -rf data'],
  );
  assert.equal(answered.decision, 'answered');
  assert.equal(answered.target?.length, 400, 'a long answer keeps its start');
  assert.equal(older.decision, undefined);
  assert.equal(older.target, undefined);
  assert.equal(older.text, '古い確認');
});

test('A damaged first line is listed and never replaced; a damaged line is skipped and later turns still append', async (t) => {
  const { open, store, owner, placement, input, file } = await fixture(t);
  const a = randomUUID();
  const b = randomUUID();
  for (const id of [a, b]) {
    const runId = randomUUID();
    await store.begin(id, placement, { runId, eventId: randomUUID() }, input(`about ${id}`));
    store.event(id, { runId, type: 'text', text: 'reply' });
    store.event(id, { runId, type: 'tool', text: 'tool' });
    await store.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
  }
  const written = (await readFile(file(a), 'utf8')).split('\n').filter(Boolean);
  written[2] = '{broken';
  await writeFile(file(a), written.join('\n') + '\n');
  // A crash in the middle of a write leaves a line without its end.
  await appendFile(file(a), '{"id":"half a line');
  let restarted = open();
  const read = await restarted.read(a);
  assert.equal(read.damaged, 2);
  assert.deepEqual(
    read.events.map((event) => event.type),
    ['status', 'tool', 'done'],
  );
  const runId = randomUUID();
  await restarted.begin(a, placement, { runId, eventId: randomUUID() }, input('again'));
  await restarted.finish(a, { runId, type: 'done', text: '完了', outcome: 'completed' });
  const after = await open().read(a);
  assert.equal(after.damaged, 2, 'the cut line stays apart from the next write');
  assert.equal(after.events.at(-2)?.text, 'again');
  assert.equal(after.events.at(-1)?.outcome, 'completed');

  const events = afterHeader(await readFile(file(b), 'utf8'));
  for (const first of [
    '{broken',
    JSON.stringify({ type: 'session', schemaVersion: 1, id: b, owner: { id: owner.id }, title: 3 }),
    JSON.stringify({ ...(await header(file(a))), type: 'other' }),
  ]) {
    const content = `${first}\n${events}`;
    await writeFile(file(b), content);
    restarted = open();
    const rows = await restarted.list(owner.id);
    const row = rows.find((item) => item.id === b);
    assert.ok(row && 'damaged' in row, JSON.stringify(rows));
    assert.match(row.damaged, /1 行目|first line/);
    await assert.rejects(restarted.read(b), /1 行目|first line/);
    await assert.rejects(restarted.enqueue(b, placement, input('new')), /1 行目|first line/);
    assert.equal(await readFile(file(b), 'utf8'), content);
  }
  // Its owner still readable, a damaged row stays out of another owner's list.
  assert.equal((await restarted.list(randomUUID())).length, 0);
  await restarted.remove(b);
  await assert.rejects(stat(file(b)));
  assert.deepEqual(
    (await restarted.list(owner.id)).map((row) => row.id),
    [a],
  );
});

test('Rewriting a conversation’s file keeps every line irori cannot read, and changes nothing when the disk refuses it', async (t) => {
  const { dataDir, open, store, placement, input, file } = await fixture(t);
  await new DeviceIdentity(dataDir).id();
  const id = randomUUID();
  const eventIds = [randomUUID(), randomUUID()];
  for (const [n, eventId] of eventIds.entries()) {
    const runId = randomUUID();
    await store.begin(id, placement, { runId, eventId }, input(`message ${n}`));
    await store.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
  }
  // One damaged line before the message done again, one after it, and a last line cut by a
  // crash in the middle of a character.
  const written = (await readFile(file(id), 'utf8')).split('\n');
  written.splice(2, 0, '{"text":"damaged before');
  written.splice(5, 0, '{"text":"damaged after"}');
  const damaged = Buffer.concat([
    Buffer.from(`${written.join('\n')}{"text":"半分`),
    Buffer.from('の').subarray(0, 2),
  ]);
  await writeFile(file(id), damaged);
  const rest = (bytes: Buffer) => bytes.subarray(bytes.indexOf(10) + 1);
  const rewrites: [name: string, rewrite: (of: ConversationStore) => Promise<unknown>][] = [
    ['rename', (of) => of.rename(id, 'renamed')],
    ['rewind', (of) => of.rewind(id, eventIds[1])],
  ];
  for (const [name, rewrite] of rewrites) {
    const before = await readFile(file(id));
    const of = open();
    const { title } = (await of.read(id)).meta;
    const full = t.mock.method(diskFs, 'fsync', (_: number, done: (error: Error) => void) =>
      done(Object.assign(Error('disk full'), { code: 'ENOSPC' })),
    );
    await assert.rejects(rewrite(of), { code: 'ENOSPC' }, name);
    full.mock.restore();
    assert.ok(before.equals(await readFile(file(id))), `${name}: the old file is whole`);
    assert.deepEqual(await readdir(path.dirname(file(id))), [`${id}.jsonl`], name);
    const kept = await of.read(id);
    assert.equal(kept.meta.title, title, name);
    assert.equal(kept.events.length, 4, name);
    await rewrite(of);
    const after = await readFile(file(id));
    if (name === 'rename') assert.ok(rest(before).equals(rest(after)), 'the events, byte for byte');
    const [was, now] = [before, after].map((bytes) => rest(bytes).toString('utf8').split('\n'));
    for (const [n, line] of was.entries())
      if (!line.includes('"id"') || n < 3) assert.equal(now[n], line, `${name}: line ${n + 2}`);
  }
  const value = await open().read(id);
  assert.equal(value.meta.title, 'renamed');
  assert.equal(value.damaged, 3);
  assert.deepEqual(
    value.events.map((event) => event.text),
    ['message 0', '完了'],
  );
});

test('What a later version adds to the first line, or inside an entry of it, is kept when this one rewrites it', async (t) => {
  const { dataDir, open, store, owner, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const about = { notePath: 'note.md' };
  await store.enqueue(id, placement, input('from a later version', about));
  const later = { nested: [1, 2] };
  const device = randomUUID();
  const added = {
    folder: '研究',
    later,
    owner: { ...owner, later },
    notes: [{ scopeId: owner.id, path: 'note.md', later }],
    forkedFrom: { conversationId: randomUUID(), eventId: randomUUID(), later },
    routine: { runId: randomUUID(), step: 0, later },
    handedBy: { conversationId: randomUUID(), later },
    // Another device's session.
    native: {
      [device]: {
        handle: 'session',
        access: 'default',
        root: 'a'.repeat(64),
        branch: { at: 'turn', later },
        later,
      },
    },
  };
  await writeFile(file(id), JSON.stringify({ ...(await header(file(id))), ...added }) + '\n');
  const kept = async () => {
    const meta = await header(file(id));
    return Object.fromEntries(Object.keys(added).map((key) => [key, meta[key]]));
  };
  const restarted = open();
  await restarted.rename(id, 'renamed');
  assert.equal((await header(file(id))).title, 'renamed');
  assert.deepEqual(await kept(), added);
  // A run about the same note, too.
  const [item] = await restarted.queuedItems(id);
  const run = { runId: randomUUID(), eventId: randomUUID() };
  await restarted.begin(id, placement, run, input(item.prompt, about), item.id);
  await restarted.finish(id, { runId: run.runId, type: 'done', text: '', outcome: 'completed' });
  assert.deepEqual(await kept(), added);
  // This device's own session, saved by a run: what this version knows of it is said anew.
  const own = await new DeviceIdentity(dataDir).id();
  const session = { handle: 'mine', access: 'default' as const, root: 'b'.repeat(64) };
  const before = { ...session, compacted: true, branch: { at: 'turn' }, later };
  const meta = await header(file(id));
  await writeFile(
    file(id),
    JSON.stringify({ ...meta, native: { ...added.native, [own]: before } }) + '\n',
  );
  const saving = open();
  for (const handle of ['mine', 'another']) {
    await saving.saveNative(id, { ...session, handle });
    assert.deepEqual(await kept(), {
      ...added,
      native: { ...added.native, [own]: { ...session, handle, later } },
    });
  }
});

test('What a later version adds to an event is kept when it is set aside, and in a copy', async (t) => {
  const { dataDir, open, store, owner, placement, input, file } = await fixture(t);
  const attachments = new AttachmentStore(dataDir);
  const sent = await attachments.stage('sent.txt', Buffer.from('sent'));
  const id = randomUUID();
  const run = { runId: randomUUID(), eventId: randomUUID() };
  await store.begin(id, placement, run, input('read this', { attachments: [sent] }));
  store.event(id, { runId: run.runId, type: 'text', text: 'reply' });
  await store.finish(id, {
    runId: run.runId,
    type: 'done',
    text: '',
    outcome: 'completed',
    changes: [{ scopeId: owner.id, path: 'Wiki/Note.md', kind: 'modified' }],
  });
  const eventsOf = async (of: string) =>
    (await lines(file(of))).map((line) => JSON.parse(line) as Record<string, any>);
  // On the event itself, and on what it holds.
  const later = { nested: [1, 2] };
  const written = (await eventsOf(id)).map((event) => ({ ...event, later }) as typeof event);
  Object.assign(written[0].attachments[0], { later });
  Object.assign(written[2].changes[0], { later });
  await writeFile(
    file(id),
    jsonLine(await header(file(id))) + written.map((event) => jsonLine(event)).join(''),
  );

  const copy = randomUUID();
  await open().fork(id, run.eventId, copy, (refs) => attachments.copy(refs, copy));
  const copied = await eventsOf(copy);
  const own = copied[0].attachments[0].id;
  assert.notEqual(own, sent.id, 'the copy has a file of its own');
  const [message, ...others] = written;
  const withOwn = { ...message, attachments: [{ ...message.attachments[0], id: own }] };
  assert.deepEqual(copied, [withOwn, ...others], 'in the copy');

  await open().rewind(id, run.eventId);
  const aside = await eventsOf(id);
  const marks = { aside: aside[0].aside, kept: true };
  assert.deepEqual(
    aside,
    [
      { ...message, ...marks, changed: [`${owner.id}/Wiki/Note.md`] },
      ...others.map((event) => ({ ...event, ...marks })),
    ],
    'set aside',
  );
});

test('A conversation is neither done again from a message nor copied through a run while that run goes on', async (t) => {
  const { dataDir, store, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const earlier = { runId: randomUUID(), eventId: randomUUID() };
  await store.begin(id, placement, earlier, input('earlier'));
  await store.finish(id, { runId: earlier.runId, type: 'done', text: '', outcome: 'completed' });
  const now = { runId: randomUUID(), eventId: randomUUID() };
  await store.begin(id, placement, now, input('at work'));
  const before = await readFile(file(id), 'utf8');
  for (const { eventId } of [earlier, now])
    await assert.rejects(store.rewind(id, eventId), /実行中/);
  await assert.rejects(
    store.fork(id, now.eventId, randomUUID(), async (refs) => refs),
    /実行中/,
  );
  assert.equal(await readFile(file(id), 'utf8'), before);
  assert.deepEqual(await readdir(path.join(dataDir, 'sessions')), [`${id}.jsonl`]);
});

test('A conversation with instructions waiting is not done again from an earlier message', async (t) => {
  const { store, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const first = { runId: randomUUID(), eventId: randomUUID() };
  await store.begin(id, placement, first, input('first'));
  const [item] = await store.enqueue(id, placement, input('goes on from the first'));
  const end = { runId: first.runId, type: 'done', text: '', outcome: 'completed' } as const;
  // Being handed to the run as it ends, the instruction may still come back to wait.
  await store.handOver(id, item.id, first.runId);
  await store.finish(id, end);
  const before = await readFile(file(id), 'utf8');
  const refused = async (what: string) => {
    await assert.rejects(store.rewind(id, first.eventId), /送信待ちがあるとき/, what);
    assert.equal(await readFile(file(id), 'utf8'), before, `${what}: nothing was set aside`);
  };
  await refused('on its way to a run that ended');
  await store.returnQueued(id, item);
  await refused('waiting');
  assert.deepEqual(await store.queuedItems(id), [item], 'it waits as it did');
  await store.removeQueued(id, item.id);
  assert.equal((await store.rewind(id, first.eventId)).prompt, 'first');
});

test('A conversation where nothing waits is done again from an earlier message, also when the disk once refused to note that an instruction was taken or that a run ended', async (t) => {
  const { open, store, placement, input } = await fixture(t);
  /** The disk refuses what `step` writes of one kind, and takes every later write. */
  const refuse = async (what: 'state' | 'lines' | 'details', step: () => Promise<unknown>) => {
    const lines =
      what === 'lines' && t.mock.method(fs, 'open', () => Promise.reject(diskFull())).mock;
    const restore = lines
      ? () => lines.restore()
      : refuseFilesOf(t, what === 'state' ? 'conversation-state' : 'sessions');
    await assert.rejects(step(), { code: 'ENOSPC' });
    restore();
  };
  const cases = [
    ['taken', 'state'],
    ['taken', 'lines'],
    ['ended', 'state'],
    ['ended', 'lines'],
    ['ended', 'details'],
  ] as const;
  for (const [came, what] of cases) {
    const says = `the instruction or run has ${came}, the disk refused the ${what}`;
    const id = randomUUID();
    const first = { runId: randomUUID(), eventId: randomUUID() };
    await store.begin(id, placement, first, input('first'));
    const [item] = await store.enqueue(id, placement, input('sent now'));
    const [other] = await store
      .enqueue(id, placement, input('not after all'))
      .then((queued) => queued.filter((entry) => entry.id !== item.id));
    await store.handOver(id, item.id, first.runId);
    const words = { id: item.id, runId: first.runId, type: 'status', role: 'user' } as const;
    store.event(id, { ...words, text: 'sent now' });
    const end = (runId: string) =>
      store.finish(id, { runId, type: 'done', text: 'end', outcome: 'completed' });
    const taken = () => store.taken(id, item.id);
    const ended = () => end(first.runId);
    if (came === 'taken') await refuse(what, taken).then(ended);
    else await taken().then(() => refuse(what, ended));
    await store.removeQueued(id, other.id);
    const second = { runId: randomUUID(), eventId: randomUUID() };
    await store.begin(id, placement, second, input('second'));
    await end(second.runId);
    for (const of of [store, open()]) {
      const { queued, events, activeRunId } = await of.read(id);
      assert.deepEqual([queued, activeRunId], [[], undefined], says);
      assert.deepEqual(
        events.map((event) => event.text),
        ['first', 'sent now', 'end', 'second', 'end'],
        says,
      );
    }
    assert.equal((await store.rewind(id, second.eventId)).prompt, 'second', says);
  }
});

test('Pending instructions stay on this device, come back paused and run oldest first across conversations', async (t) => {
  const { dataDir, open, store, owner, placement, input } = await fixture(t);
  const x = randomUUID();
  const y = randomUUID();
  const [x1] = await store.enqueue(x, placement, input('x1\nbody of x1'));
  const [y1] = await store.enqueue(y, placement, input('y1\nbody of y1'));
  await store.enqueue(x, placement, input('x2\nbody of x2'));
  assert.equal(await store.pending(owner.id), 3);
  assert.equal((await store.nextQueued(owner.id))?.item.prompt, 'x1\nbody of x1');
  assert.equal(
    await store.current(owner.id, 'antigravity'),
    x,
    'the conversation queued longest is shown',
  );
  // An instruction cannot pass the queue it waits behind, or take another's place.
  await assert.rejects(
    store.begin(x, placement, { runId: randomUUID(), eventId: randomUUID() }, input('now')),
    /送信待ちがあります/,
  );
  await assert.rejects(
    store.begin(x, placement, { runId: randomUUID(), eventId: randomUUID() }, input('y1'), y1.id),
    /順序/,
  );
  const runId = randomUUID();
  await store.begin(x, placement, { runId, eventId: randomUUID() }, input(x1.prompt), x1.id);
  assert.equal(
    await store.current(owner.id, 'antigravity'),
    x,
    'the running conversation is shown',
  );
  const running = (await store.list(owner.id)).find((row) => row.id === x);
  assert.ok(running && !('damaged' in running) && running.running);
  await store.finish(x, { runId, type: 'done', text: '完了', outcome: 'completed' });
  // The oldest waiting instruction is now in the other conversation.
  const restarted = open();
  assert.equal(await restarted.pending(owner.id), 2);
  const next = await restarted.nextQueued(owner.id);
  assert.equal(next?.conversationId, y);
  assert.equal(next?.item.prompt, 'y1\nbody of y1');
  assert.equal((await restarted.read(x)).queued[0].prompt, 'x2\nbody of x2');
  // Nothing about the queue is in the conversations' files.
  for (const id of [x, y])
    assert.doesNotMatch(
      await readFile(path.join(dataDir, 'sessions', `${id}.jsonl`), 'utf8'),
      /body of (x2|y1)/,
    );
  await restarted.removeQueued(y, y1.id);
  await assert.rejects(restarted.removeQueued(y, y1.id), /送信待ちにありません/);
  await assert.rejects(stat(path.join(dataDir, 'conversation-state', `${y}.json`)));
});

test('A run a crash interrupted is never sent again, and its instruction is not lost', async (t) => {
  const { dataDir, open, store, placement, input, file } = await fixture(t);
  const prompt = 'the instruction that was sent';
  const afterCrash: [
    name: string,
    left: (text: string, eventId: string) => string,
    damaged: number,
  ][] = [
    ['its message and a part of the reply were written', (text) => text, 0],
    ['the host stopped before the message was written', (text) => text.split('\n')[0] + '\n', 0],
    [
      'the line of its message was cut after its id',
      (text, eventId) => text.slice(0, text.indexOf('"text":', text.indexOf(eventId)) + 20),
      1,
    ],
  ];
  for (const [name, left, damaged] of afterCrash) {
    const id = randomUUID();
    const eventId = randomUUID();
    const runId = randomUUID();
    const [first] = await store.enqueue(id, placement, input(prompt));
    await store.enqueue(id, placement, input('second'));
    await store.begin(id, placement, { runId, eventId }, input(prompt), first.id);
    store.event(id, { runId, type: 'text', text: '途中まで' });
    await store.flush();
    const text = await readFile(file(id), 'utf8');
    const crashed = left(text, eventId);
    await writeFile(file(id), crashed);

    const restarted = open();
    const recovered = await restarted.read(id);
    assert.equal(recovered.activeRunId, undefined, name);
    assert.equal(recovered.damaged, damaged, name);
    assert.deepEqual(
      recovered.queued.map((item) => item.prompt),
      ['second'],
      name,
    );
    const [message, ...rest] = recovered.events;
    assert.deepEqual([message.id, message.role, message.text], [eventId, 'user', prompt], name);
    assert.deepEqual(
      rest.map((event) => event.type),
      crashed === text ? ['text', 'error'] : ['error'],
      name,
    );
    if (crashed === text) assert.equal(rest[0].text, '途中まで', name);
    assert.match(rest.at(-1)!.text, /未確認.*再送していません/, name);
    // With the queue empty too, nothing is left to recover or send.
    await restarted.removeQueued(id, recovered.queued[0].id);
    const state = path.join(dataDir, 'conversation-state', `${id}.json`);
    await assert.rejects(stat(state), { code: 'ENOENT' }, name);
  }
});

test('A run a crash interrupted leaves its conversation in use when the disk is full as irori starts, and the next write says what the disk refuses', async (t) => {
  const { open, store, placement, input, file } = await fixture(t);
  /** The disk refuses lines added to a conversation, or the record of what waits. */
  const refuse = (what: 'lines' | 'state') => {
    if (what === 'state') return refuseFilesOf(t, 'conversation-state');
    const at = fs.open.bind(fs);
    const refused = t.mock.method(fs, 'open', async (...of: Parameters<typeof at>) => {
      const handle = await at(...of);
      t.mock.method(handle, 'appendFile', () => Promise.reject(diskFull()));
      return handle;
    });
    return () => refused.mock.restore();
  };
  const next = { runId: randomUUID(), eventId: randomUUID() };
  const sent = ['the instruction that was sent', 'the words sent now'];
  type Left = { id: string; of: ConversationStore; item: string };
  const writes: [name: string, write: (left: Left) => Promise<unknown>, after: string[][]][] = [
    [
      'another is queued',
      ({ id, of }) => of.enqueue(id, placement, input('third')),
      [sent, ['second', 'third']],
    ],
    [
      'the one that waits is cancelled',
      ({ id, of, item }) => of.removeQueued(id, item),
      [sent, []],
    ],
    [
      'the one that waits is sent',
      ({ id, of, item }) => of.begin(id, placement, next, input('second'), item),
      [[...sent, 'second'], []],
    ],
  ];
  for (const what of ['lines', 'state'] as const)
    for (const [name, write, after] of writes) {
      const says = `${what}: ${name}`;
      const id = randomUUID();
      const run = { runId: randomUUID(), eventId: randomUUID() };
      await store.begin(id, placement, run, input(sent[0]));
      const [now] = await store.enqueue(id, placement, input(sent[1]));
      const item = (await store.enqueue(id, placement, input('second')))[1].id;
      await store.handOver(id, now.id, run.runId);
      // The host stopped before the message was written.
      await writeFile(file(id), (await readFile(file(id), 'utf8')).split('\n')[0] + '\n');
      const messages = async (of: ConversationStore) => {
        const { events, queued, activeRunId } = await of.read(id);
        const unconfirmed = events.filter((event) => event.type === 'error');
        assert.equal(unconfirmed.length, 1, says);
        assert.match(unconfirmed[0].text, /未確認.*再送していません/, says);
        return [
          events.filter((event) => event.role === 'user').map((event) => event.text),
          queued.map((entry) => entry.prompt),
          activeRunId,
        ];
      };
      const room = refuse(what);
      const of = open();
      assert.deepEqual(await messages(of), [sent, ['second'], undefined], says);
      const left = { id, of, item };
      await assert.rejects(write(left), { code: 'ENOSPC' }, says);
      assert.deepEqual(await messages(of), [sent, ['second'], undefined], says);
      room();
      await write(left);
      const began = name === 'the one that waits is sent';
      assert.deepEqual(await messages(of), [...after, began ? next.runId : undefined], says);
      if (began) await of.finish(id, { runId: next.runId, type: 'done', text: '' });
      assert.deepEqual(await messages(open()), [...after, undefined], says);
    }
});

test('Words being handed to a run when irori stops are in the conversation once, marked unless the run had them', async (t) => {
  const { open, store, placement, input, file } = await fixture(t);
  const words = 'the words sent now';
  type Left = { id: string; runId: string; item: string };
  const end = { type: 'done', text: '', outcome: 'completed' } as const;
  const said = ({ id, runId, item }: Left) =>
    store.event(id, { id: item, runId, type: 'status', role: 'user', text: words });
  const stops: [name: string, before: (left: Left) => Promise<unknown>, end: string[]][] = [
    ['the run goes on', async () => {}, ['words, marked', 'error']],
    [
      'the run has just ended',
      ({ id, runId }) => store.finish(id, { runId, ...end }),
      ['done', 'words, marked'],
    ],
    [
      'the run took them, and they were written',
      (left) => {
        said(left);
        return store.flush();
      },
      ['words', 'error'],
    ],
    [
      'they were written, and another run has begun since',
      async (left) => {
        said(left);
        await store.finish(left.id, { runId: left.runId, ...end });
        const [next] = await store.queuedItems(left.id);
        const run = { runId: randomUUID(), eventId: randomUUID() };
        await store.begin(left.id, placement, run, input(next.prompt), next.id);
        await store.enqueue(left.id, placement, input('waits'));
      },
      ['words', 'done', 'status', 'error'],
    ],
    [
      'the line that says so was cut short',
      async (left) => {
        said(left);
        await store.flush();
        const text = await readFile(file(left.id), 'utf8');
        await writeFile(file(left.id), text.slice(0, text.indexOf(words) + 5));
      },
      ['words, marked', 'error'],
    ],
  ];
  for (const [name, before, expected] of stops) {
    const id = randomUUID();
    const runId = randomUUID();
    await store.begin(id, placement, { runId, eventId: randomUUID() }, input('first'));
    const [{ id: item }] = await store.enqueue(id, placement, input(words));
    await store.enqueue(id, placement, input('waits'));
    const handed = await store.handOver(id, item, runId);
    assert.deepEqual(
      handed.map((entry) => entry.prompt),
      ['waits'],
      name,
    );
    await assert.rejects(store.removeQueued(id, item), /送信待ちにありません/, name);
    await before({ id, runId, item });
    for (const next of [open(), open()]) {
      const { events, queued } = await next.read(id);
      assert.deepEqual(
        events
          .slice(1)
          .map((event) =>
            event.text === words ? `words${event.unconfirmed ? ', marked' : ''}` : event.type,
          ),
        expected,
        name,
      );
      assert.deepEqual(
        queued.map((entry) => entry.prompt),
        ['waits'],
        name,
      );
      // A new session hears what was said, not what may never have been.
      assert.equal(
        (await next.said(id)).some((entry) => entry.text === words),
        !expected.includes('words, marked'),
        name,
      );
    }
  }
});

test('The list tells a failed last run and a closed conversation after a restart, until its next run (ADR 106)', async (t) => {
  const { dataDir, open, store, owner, placement, input } = await fixture(t);
  const older = randomUUID();
  const id = randomUUID();
  const run = async (
    of: ConversationStore,
    conversationId: string,
    outcome: 'completed' | 'failed',
  ) => {
    const runId = randomUUID();
    await of.begin(conversationId, placement, { runId, eventId: randomUUID() }, input('go'));
    if (outcome === 'failed') of.event(conversationId, { runId, type: 'error', text: ' locked ' });
    await of.finish(conversationId, { runId, type: 'done', text: '', outcome });
  };
  const rowOf = async (of: ConversationStore) => {
    const row = (await of.list(owner.id)).find((item) => item.id === id);
    assert.ok(row && !isDamaged(row));
    return [row.failed, row.closed];
  };
  await run(store, older, 'completed');
  await run(store, id, 'failed');
  assert.deepEqual(await rowOf(open()), [{ error: 'locked' }, undefined]);
  // What failed before this device began to tell of failures is not brought up.
  const since = path.join(dataDir, 'conversation-state', 'failures-since');
  const began = await readFile(since, 'utf8');
  await writeFile(since, new Date(Date.now() + 60_000).toISOString());
  assert.deepEqual(await rowOf(open()), [undefined, undefined]);
  await writeFile(since, began);

  await store.setClosed(id, true);
  const restarted = open();
  assert.deepEqual(await rowOf(restarted), [{ error: 'locked' }, true]);
  // A column does not come back to it by itself.
  assert.equal(await restarted.current(owner.id, 'antigravity'), older);
  assert.equal(await restarted.latest(owner.id, 'antigravity'), id);

  await run(restarted, id, 'completed');
  assert.deepEqual(await rowOf(restarted), [undefined, undefined]);
  assert.deepEqual(await rowOf(open()), [undefined, undefined]);
  // Sent another instruction while closed, it is open again.
  await restarted.setClosed(id, true);
  await restarted.enqueue(id, placement, input('later'));
  assert.deepEqual(await rowOf(open()), [undefined, undefined]);
});

test('Queue count and byte limits refuse additions without dropping accepted instructions', async (t) => {
  const { open, store, placement, input } = await fixture(t);
  const id = randomUUID();
  for (let i = 0; i < 20; i++) await store.enqueue(id, placement, input(String(i)));
  await assert.rejects(store.enqueue(id, placement, input('overflow')), /20/);
  assert.equal((await open().read(id)).queued.length, 20);
  const another = randomUUID();
  for (let i = 0; i < 5; i++) await store.enqueue(another, placement, input('\0'.repeat(32000)));
  await assert.rejects(store.enqueue(another, placement, input('\0'.repeat(32000))), /保存容量/);
  assert.equal((await open().read(another)).queued.length, 5);
});

test('An instruction a run did not take goes back to the front of its queue, whatever became of the queue meanwhile', async (t) => {
  const { open, store, placement, input } = await fixture(t);
  for (const [says, waiting, meanwhile, refused] of [
    ['nothing else waits and no run goes on', 0, 0],
    ['others wait', 2, 0],
    ['the queue was filled again', 19, 1],
    ['the disk once refuses to note it', 1, 0, true],
  ] as const) {
    const id = randomUUID();
    const [item] = await store.enqueue(id, placement, input('the one sent now'));
    for (let i = 0; i < waiting; i++) await store.enqueue(id, placement, input(`waits ${i}`));
    await store.handOver(id, item.id, randomUUID());
    for (let i = 0; i < meanwhile; i++) await store.enqueue(id, placement, input(`new ${i}`));
    const others = await store.queuedItems(id);
    const restore = refused && refuseFilesOf(t, 'conversation-state');
    await store.returnQueued(id, item);
    if (restore) {
      restore();
      assert.deepEqual(await store.queuedItems(id), [item, ...others], says);
      // Sent at once, it is the next write.
      await store.promoteQueued(id, item.id);
    }
    for (const of of [store, open()])
      assert.deepEqual(await of.queuedItems(id), [item, ...others], says);
  }
});

test('Rename, pin, archive and delete change only irori’s copy', async (t) => {
  const { dataDir, open, store, owner, placement, input, file } = await fixture(t);
  const ids: string[] = [];
  for (const prompt of ['one', 'two', 'three']) {
    const id = randomUUID();
    const runId = randomUUID();
    await store.begin(id, placement, { runId, eventId: randomUUID() }, input(prompt));
    await store.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
    ids.push(id);
  }
  const [one, two, three] = ids;
  assert.deepEqual(
    (await store.list(owner.id)).map((row) => row.id),
    [three, two, one],
    'newest first',
  );
  const renamed = await store.rename(one, '  名前を\n変えた  ');
  assert.equal(renamed.title, '名前を 変えた');
  await assert.rejects(store.rename(one, '   '));
  await store.pin(one, true);
  await store.archive(three, true);
  const rows = await open().list(owner.id);
  assert.deepEqual(
    rows.map((row) => row.id),
    [one, three, two],
    'pinned first; an archived row is still listed, marked',
  );
  assert.equal((await header(file(one))).titleSource, 'person');
  assert.equal(
    await store.latest(owner.id, 'antigravity'),
    two,
    'the latest not archived; pins do not count',
  );
  // Sending in an archived conversation brings it back.
  await store.enqueue(three, placement, input('back'));
  assert.equal((await header(file(three))).archived, false);
  await assert.rejects(store.remove(three), /取り消して/);
  const [item] = (await store.read(three)).queued;
  await store.removeQueued(three, item.id);
  await store.remove(three);
  await assert.rejects(stat(file(three)));
  const runId = randomUUID();
  await store.begin(two, placement, { runId, eventId: randomUUID() }, input('busy'));
  await assert.rejects(store.remove(two), /停止/);
  await store.finish(two, { runId, type: 'done', text: '完了', outcome: 'completed' });
  if (posix) {
    // A conversation file that is a link is removed as a link.
    const outside = path.join(dataDir, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'keep.txt'), 'keep');
    const linked = randomUUID();
    await symlink(outside, file(linked));
    const fresh = open();
    assert.ok((await fresh.list(owner.id)).some((row) => row.id === linked && 'damaged' in row));
    await fresh.remove(linked);
    assert.equal(await readFile(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
  }
});

test('A conversation whose file is lost or replaced ends its run, keeps its queue, is not made again and holds up no other', async (t) => {
  const { dataDir, placement, input, file, open } = await fixture(t);
  const failed: (string | undefined)[] = [];
  const store = new ConversationStore(dataDir, new DeviceIdentity(dataDir), (_, id) =>
    failed.push(id),
  );
  const good = randomUUID();
  const runId = randomUUID();
  await store.begin(good, placement, { runId, eventId: randomUUID() }, input('keep working'));
  /** Lost while the run went on: told at once. At the last write, ending the run tells it. */
  const told: string[] = [];
  let lostRuns = 0;
  for (const replacement of [
    'missing',
    'missing at the last write',
    'directory',
    ...(posix ? ['link'] : []),
  ]) {
    const lastWrite = replacement === 'missing at the last write';
    const id = randomUUID();
    lostRuns++;
    const lost = randomUUID();
    await store.begin(id, placement, { runId: lost, eventId: randomUUID() }, input('lost'));
    const queued = lastWrite
      ? undefined
      : (await store.enqueue(id, placement, input('keep queued')))[0];
    await rm(file(id));
    if (replacement === 'directory') await mkdir(file(id));
    if (replacement === 'link') await symlink(file(good), file(id));
    store.event(good, { runId, type: 'tool', text: replacement });
    if (!lastWrite) {
      told.push(id);
      store.event(id, { runId: lost, type: 'text', text: 'never write here' });
      await store.flush();
      store.event(id, { runId: lost, type: 'text', text: 'late output' });
      await store.flush();
      assert.deepEqual(failed, told, replacement);
    }
    await assert.rejects(store.finish(id, { runId: lost, type: 'done', text: 'end' }), replacement);
    await store.flush();
    assert.deepEqual(failed, told, replacement);
    await assert.rejects(store.saveNative(id, undefined), replacement);
    if (replacement.startsWith('missing'))
      await assert.rejects(stat(file(id)), { code: 'ENOENT' }, replacement);
    const state = path.join(dataDir, 'conversation-state', `${id}.json`);
    if (queued) {
      const saved = JSON.parse(await readFile(state, 'utf8'));
      assert.equal(saved.active, undefined, replacement);
      assert.equal(saved.queued[0].id, queued.id, replacement);
      await store.removeQueued(id, queued.id);
    } else {
      // With nothing waiting, neither its run nor itself is left for the next instruction.
      await assert.rejects(stat(state), { code: 'ENOENT' }, replacement);
      assert.equal(await store.latest(placement.owner.id, placement.agent), good, replacement);
    }
    await store.remove(id);
  }
  await store.finish(good, { runId, type: 'done', text: 'done', outcome: 'completed' });
  await store.flush();
  const events = (await open().read(good)).events;
  assert.equal(events.length, lostRuns + 2);
  assert.ok(events.every((event) => event.runId === runId));
});

test('A device write error keeps buffered lines for the next flush', async (t) => {
  const { store, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const runId = randomUUID();
  await store.begin(id, placement, { runId, eventId: randomUUID() }, input('start'));
  store.event(id, { runId, type: 'tool', text: 'first' });
  t.mock.method(
    fs,
    'open',
    async () => {
      throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
    },
    { times: 1 },
  );
  await assert.rejects(store.flush(), { code: 'ENOSPC' });
  store.event(id, { runId, type: 'tool', text: 'second' });
  await store.flush();
  assert.deepEqual(
    (await lines(file(id))).map((line) => JSON.parse(line).text),
    ['start', 'first', 'second'],
  );
});

test('A failed claim leaves its queued instruction where it was', async (t) => {
  const { open, store, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const [queued] = await store.enqueue(id, placement, input('Keep me'));
  // The store knows its metadata; the file it appends to is no longer a file.
  await rm(file(id));
  await mkdir(file(id));
  await assert.rejects(
    store.begin(
      id,
      placement,
      { runId: randomUUID(), eventId: randomUUID() },
      input('Keep me'),
      queued.id,
    ),
    /通常のファイル|ordinary file|EISDIR/,
  );
  const restarted = open();
  assert.equal(await restarted.pending(placement.owner.id), 1);
  assert.equal((await restarted.nextQueued(placement.owner.id))?.item.id, queued.id);

  // A disk that refuses the message refuses to note that nothing was claimed as well.
  const other = randomUUID();
  const [kept] = await store.enqueue(other, placement, input('Keep me too'));
  const claim = () =>
    store.begin(
      other,
      placement,
      { runId: randomUUID(), eventId: randomUUID() },
      input('Keep me too'),
      kept.id,
    );
  const lines = t.mock.method(fs, 'open', () => Promise.reject(diskFull()));
  const restore = refuseFilesOf(t, 'conversation-state', 1);
  await assert.rejects(claim(), { code: 'ENOSPC' });
  restore();
  lines.mock.restore();
  const { queued: waiting, activeRunId } = await store.read(other);
  assert.deepEqual([waiting, activeRunId], [[kept], undefined]);
  await claim();
  assert.deepEqual(await store.queuedItems(other), []);
});

test('Line and paragraph separators and lone carriage returns stay inside their event', async (t) => {
  const { open, store, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const runId = randomUUID();
  await store.begin(id, placement, { runId, eventId: randomUUID() }, input('区切り を含む指示'));
  store.event(id, { runId, type: 'text', text: '日本語 の 応答\rです' });
  store.event(id, { runId, type: 'tool', text: 'read', details: '{"a":" "}' });
  await store.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
  const raw = await readFile(file(id), 'utf8');
  assert.ok(!raw.includes(' ') && !raw.includes(' '));
  const { events, damaged } = await open().read(id);
  assert.equal(damaged, 0);
  assert.equal(events[0].text, '区切り を含む指示');
  assert.equal(events[1].text, '日本語 の 応答\rです');
  assert.equal(events[2].details, '{"a":" "}');
});

test('Large tool histories open within a bounded heap while their full details stay on disk', async (t) => {
  const { dataDir, store, placement, input, file } = await fixture(t);
  const id = randomUUID();
  const runId = randomUUID();
  await store.begin(id, placement, { runId, eventId: randomUUID() }, input('first'));
  await store.finish(id, { runId, type: 'done', text: 'done', outcome: 'completed' });
  const details = 'x'.repeat(256 * 1024);
  for (let batch = 0; batch < 10; batch++)
    await appendFile(
      file(id),
      Array.from({ length: 20 }, () =>
        jsonLine(storedLine({ runId, type: 'tool', text: 'tool', details })),
      ).join(''),
    );
  // Held whole, this is more than the heap below; without the copy in `ViewWindow` it was.
  assert.ok((await stat(file(id))).size > 50 * 1024 * 1024);
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      '--max-old-space-size=40',
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `import { ConversationStore } from ${JSON.stringify(new URL('../src/agents/conversations.ts', import.meta.url).href)};
       import { DeviceIdentity } from ${JSON.stringify(new URL('../src/host/device.ts', import.meta.url).href)};
       const dataDir = ${JSON.stringify(dataDir)};
       const value = await new ConversationStore(dataDir, new DeviceIdentity(dataDir)).read(${JSON.stringify(id)});
       console.log(JSON.stringify({ count: value.events.length, earlier: value.earlier, damaged: value.damaged,
         details: value.events.filter(event => event.type === 'tool').map(event => event.details.length) }));`,
    ],
    { timeout: 30000 },
  );
  const value = JSON.parse(stdout);
  assert.equal(value.count, 202);
  assert.equal(value.earlier, 0);
  assert.equal(value.damaged, 0);
  assert.deepEqual(value.details, Array(200).fill(viewDetails));
});

test('Workspace activity follows only the vaults of each active turn', async (t) => {
  const { store, input } = await fixture(t);
  const owner = { kind: 'irori-agent' as const, id: randomUUID(), name: 'irori agent' };
  const [a, b, alpha, beta] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const start = async (workspace: string, brains?: string[]) => {
    const id = randomUUID();
    const runId = randomUUID();
    const placement = { owner, agent: 'antigravity' as const, workspace, create: true };
    const turn = input('now', { scopeId: owner.id, workspace, brains });
    await store.begin(id, placement, { runId, eventId: randomUUID() }, turn);
    await store.enqueue(id, placement, { ...turn, prompt: 'later', brains: [alpha, beta] });
    return () => store.finish(id, { runId, type: 'done', text: 'done', outcome: 'completed' });
  };
  const activity = async (workspace: string) =>
    (await store.list(owner.id, workspace)).flatMap((row) =>
      'activeVaultIds' in row ? [row.activeVaultIds] : [],
    );
  const stopAlpha = await start(a, [alpha]);
  const stopEmpty = await start(a);
  const stopBeta = await start(b, [beta]);
  assert.deepEqual(await activity(a), [[], [alpha]]);
  assert.deepEqual(await activity(b), [[beta]]);
  await stopBeta();
  assert.deepEqual(await activity(b), []);
  assert.deepEqual(await activity(a), [[], [alpha]]);
  await stopAlpha();
  assert.deepEqual(await activity(a), [[]]);
  await stopEmpty();
  assert.deepEqual(await activity(a), []);
});

test('The irori agent keeps a history per workspace; a vault keeps one wherever it is opened', async (t) => {
  const { open, store, owner: vault, input } = await fixture(t);
  const you = { kind: 'irori-agent' as const, id: randomUUID(), name: 'irori agent' };
  const [a, b] = [randomUUID(), randomUUID()];
  const yours = (prompt: string, workspace?: string) => ({
    ...input(prompt, { scopeId: you.id, workspace }),
  });
  const inA = { owner: you, agent: 'antigravity' as const, workspace: a };
  const inB = { ...inA, workspace: b };
  // Conversations made in each workspace, and one from before workspaces were kept.
  const first = store.reserve(you.id, 'antigravity', a);
  await store.enqueue(first, inA, yours('in a', a));
  const second = randomUUID();
  await store.enqueue(second, { ...inB, create: true }, yours('in b', b));
  const older = randomUUID();
  await store.enqueue(older, { owner: you, agent: 'antigravity', create: true }, yours('before'));
  const theirs = randomUUID();
  await store.enqueue(theirs, { owner: vault, agent: 'antigravity', create: true }, input('vault'));

  const restarted = open();
  const ids = async (workspace?: string) =>
    (await restarted.list(you.id, workspace)).map((row) => row.id);
  assert.deepEqual(await ids(a), [first]);
  assert.deepEqual(await ids(b), [second]);
  assert.deepEqual(await ids(), [older], 'one begun in no workspace stays out of every workspace');
  assert.equal((await header(path.join(restarted.folder, `${first}.jsonl`))).workspace, a);
  assert.equal(await restarted.latest(you.id, 'antigravity', a), first);
  assert.equal(await restarted.current(you.id, 'antigravity', b), second);
  assert.equal(await restarted.pending(you.id, a), 1);
  assert.equal((await restarted.nextQueued(you.id, undefined, b))?.conversationId, second);
  assert.equal(restarted.workspaceOf(first), a);
  // A conversation continues only in its own workspace.
  await assert.rejects(restarted.enqueue(first, inB, yours('moved', b)), /別のワークスペース/);
  await assert.rejects(restarted.enqueue(older, inA, yours('moved', a)), /別のワークスペース/);
  // An id reserved in one workspace is not made in another.
  const reserved = restarted.reserve(you.id, 'antigravity', a);
  await assert.rejects(restarted.enqueue(reserved, inB, yours('x', b)), /ありません/);
  // A view that names a conversation opens it only in its own workspace.
  const fresh = open();
  assert.equal(await fresh.belongs(first, a), true);
  assert.equal(await fresh.belongs(first, b), false);
  assert.equal(await fresh.belongs(older, a), false);
  assert.equal(await fresh.belongs(theirs, b), true, "a vault's is everywhere");
  assert.equal(await restarted.belongs(reserved, a), true);
  assert.equal(await restarted.belongs(reserved, b), false);
  // A vault's history is the same whatever workspace is asked for.
  assert.deepEqual(
    (await restarted.list(vault.id, a)).map((row) => row.id),
    [theirs],
  );
  assert.equal(await restarted.pending(vault.id, b), 1);
});

test('Each conversation goes on with the model, thinking level and access its last run used, after a restart and in a copy', async (t) => {
  const { open, store, placement, input, file } = await fixture(t);
  const deep = randomUUID();
  const plain = randomUUID();
  const run = async (id: string, extra: Partial<StartRun>) => {
    const runId = randomUUID();
    await store.begin(id, placement, { runId, eventId: randomUUID() }, input('x', extra));
    await store.finish(id, { runId, type: 'done', text: '完了', outcome: 'completed' });
  };
  await run(deep, { model: 'openai/gpt-deep', effort: 'high', access: 'full-access' });
  await run(plain, { access: 'default' });
  // One conversation's choice is its own: the other keeps the CLI's default.
  assert.equal((await header(file(deep))).model, 'openai/gpt-deep');
  assert.equal((await header(file(deep))).effort, 'high');
  assert.equal((await header(file(plain))).model, null);
  assert.equal((await header(file(plain))).effort, undefined);
  const restarted = open();
  const rows = await restarted.list(placement.owner.id);
  const row = (id: string) => rows.find((item) => item.id === id);
  assert.ok(row(deep) && !('damaged' in row(deep)!));
  assert.deepEqual(
    [row(deep)!, row(plain)!].map((item) => 'model' in item && [item.model, item.effort]),
    [
      ['openai/gpt-deep', 'high'],
      [null, undefined],
    ],
  );
  const { events, meta } = await restarted.read(deep);
  assert.equal(meta.access, 'full-access');
  assert.equal((await restarted.read(plain)).meta.access, 'default');
  // A copy goes on with what the conversation had.
  const copy = await restarted.fork(deep, events.at(-1)!.id!, randomUUID(), async (refs) => refs);
  assert.deepEqual([copy.model, copy.effort], ['openai/gpt-deep', 'high']);
  assert.equal((await restarted.read(copy.id)).meta.access, 'full-access');
  // Going back to the CLI's default is kept too, rather than the last one named.
  await run(deep, { effort: 'low', access: 'default' });
  assert.equal((await header(file(deep))).model, null);
  assert.equal((await header(file(deep))).effort, 'low');
  assert.equal((await header(file(deep))).access, 'default');
  await run(deep, {});
  assert.equal((await header(file(deep))).effort, undefined);
});
