import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ConversationStore } from '../src/agents/conversations';
import { DeviceIdentity } from '../src/host/device';
import type { Delegate } from '../src/domain/types';
import { conversationFile, sessionsOf } from './fixtures/conversations';

test('Only what the person wrote to start a turn is done again: not words sent into a turn, nor a sub-session’s report', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori conversation rewind '));
  const store = new ConversationStore(dataDir, new DeviceIdentity(dataDir));
  t.after(async () => {
    await store.flush();
    await rm(dataDir, { recursive: true, force: true });
  });
  const owner = { kind: 'vault' as const, id: randomUUID(), name: 'KB' };
  const id = randomUUID();
  /** A turn to its end, with the words sent into it meanwhile; gives its first message's id. */
  const turn = async (prompt: string, into?: { id: string; text: string }, report?: Delegate) => {
    const run = { runId: randomUUID(), eventId: randomUUID() };
    const input = { scopeId: owner.id, agent: 'codex' as const, prompt };
    const placement = { owner, agent: 'codex' as const, create: true };
    await store.begin(id, placement, run, input, undefined, report);
    if (into) store.event(id, { ...into, runId: run.runId, type: 'status', role: 'user' });
    store.event(id, { runId: run.runId, type: 'text', text: `reply to ${prompt}` });
    await store.finish(id, { runId: run.runId, type: 'done', text: '', outcome: 'completed' });
    return run.eventId;
  };
  await turn('first');
  const sentInto = randomUUID();
  const second = await turn('second', { id: sentInto, text: 'and this too' });
  const report = await turn('What the vault found', undefined, {
    scopeId: randomUUID(),
    task: randomUUID(),
    state: 'reported',
  });
  const file = conversationFile(sessionsOf(dataDir), id);
  const before = await readFile(file, 'utf8');
  for (const [what, message] of [
    ['words sent into a turn, which the turn goes on with', sentInto],
    ['a report, which would be sent again as the person’s own words', report],
  ])
    await assert.rejects(store.rewind(id, message), /やり直せません/, what);
  assert.equal(await readFile(file, 'utf8'), before, 'nothing was set aside');
  // From the message that started the turn, all of it goes: what was sent into it too.
  assert.equal((await store.rewind(id, second)).prompt, 'second');
  assert.deepEqual((await store.read(id)).events.map((event) => event.text).filter(Boolean), [
    'first',
    'reply to first',
  ]);
});
