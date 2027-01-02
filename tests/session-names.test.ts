// What a session is called (ADR 118): the person's name, else the CLI's own, else the first
// line of its first instruction.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { claudeTitle } from '../src/agents/claude-title';
import { ConversationStore } from '../src/agents/conversations';
import { DeviceIdentity } from '../src/host/device';

async function folder(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'irori session names '));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const line = (entry: object) => JSON.stringify(entry) + '\n';

test('Claude Code’s name for a session is the newest in the session’s file, wherever it ran', async (t) => {
  const config = await folder(t);
  const session = randomUUID();
  assert.equal(await claudeTitle(config, session), undefined);
  for (const place of ['-home-me-Other', '-home-me-KB'])
    await mkdir(path.join(config, 'projects', place), { recursive: true });
  assert.equal(await claudeTitle(config, session), undefined);
  const file = path.join(config, 'projects', '-home-me-KB', `${session}.jsonl`);
  // A session with no name yet, which says the word in what was said.
  await writeFile(
    file,
    line({ type: 'user', message: 'Write "ai-title" into the "custom-title"' }),
  );
  assert.equal(await claudeTitle(config, session), undefined);
  await appendFile(file, line({ type: 'ai-title', aiTitle: ' 直近の\n作業 ', sessionId: session }));
  assert.equal(await claudeTitle(config, session), '直近の 作業');
  // A long turn after it: the name is found at the beginning of the file, and a newer one
  // at its end, though a line there is cut in two.
  const long = line({ type: 'assistant', message: 'x'.repeat(1000) }).repeat(200);
  await appendFile(file, long);
  assert.equal(await claudeTitle(config, session), '直近の 作業');
  await appendFile(file, line({ type: 'ai-title', aiTitle: 'テストの整理' }));
  assert.equal(await claudeTitle(config, session), 'テストの整理');
  await appendFile(file, line({ type: 'ai-title', aiTitle: '' }) + '{"type":"ai-title","aiTi');
  assert.equal(await claudeTitle(config, session), 'テストの整理');
  // The name the person gave it in the CLI goes before the CLI's own, an earlier one too.
  await appendFile(
    file,
    '\n' +
      line({ type: 'custom-title', customTitle: 'Suppliers' }) +
      line({ type: 'ai-title', aiTitle: 'X' }),
  );
  assert.equal(await claudeTitle(config, session), 'Suppliers');
  // An id is a file's name there and leads nowhere else.
  assert.equal(await claudeTitle(config, `../-home-me-KB/${session}`), undefined);
});

test('the CLI names a conversation until the person does, and never a routine’s', async (t) => {
  const dataDir = await folder(t);
  const store = new ConversationStore(dataDir, new DeviceIdentity(dataDir));
  t.after(() => store.flush());
  const owner = { kind: 'vault' as const, id: randomUUID(), name: 'KB' };
  const begun = async (named: { title?: string; titleSource?: 'routine' } = {}) => {
    const id = randomUUID();
    const runId = randomUUID();
    await store.begin(
      id,
      { owner, agent: 'claude', create: true, ...named },
      { runId, eventId: runId },
      { scopeId: owner.id, agent: 'claude', prompt: 'Look back at the last five sessions, please' },
    );
    await store.finish(id, { runId, type: 'done', text: '', outcome: 'completed' });
    return id;
  };
  const called = async (id: string) => {
    const { title, titleSource } = await store.meta(id);
    return [title, titleSource];
  };
  const id = await begun();
  assert.deepEqual(await called(id), [
    'Look back at the last five sessions, please',
    'first-message',
  ]);
  await store.nameFromCli(id, 'Last five sessions');
  assert.deepEqual(await called(id), ['Last five sessions', 'first-message']);
  // The work goes on to something else, and so does the name.
  await store.nameFromCli(id, 'A log for SSH hosts');
  assert.deepEqual(await called(id), ['A log for SSH hosts', 'first-message']);
  // Claude Code calls a copy as it calls the original: the copy stays marked.
  const copy = randomUUID();
  const [first] = (await store.read(id)).events;
  await store.fork(id, first.id!, copy, async (refs) => refs);
  await store.nameFromCli(copy, 'A log for SSH hosts');
  assert.deepEqual(await called(copy), ['A log for SSH hosts（分岐）', 'first-message']);
  await store.rename(id, 'Mine');
  await store.nameFromCli(id, 'Another');
  assert.deepEqual(await called(id), ['Mine', 'person']);
  const routine = await begun({ title: 'Weekly · Collect', titleSource: 'routine' });
  await store.nameFromCli(routine, 'Collecting');
  assert.deepEqual(await called(routine), ['Weekly · Collect', 'routine']);
});
