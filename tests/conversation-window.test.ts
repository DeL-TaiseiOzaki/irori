import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, open as openFile, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore, jsonLine, storedLine } from '../src/agents/conversations';
import { DeviceIdentity } from '../src/host/device';
import type { StartRun } from '../src/domain/types';

async function fixture(t: TestContext) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori conversation window '));
  const open = () => new ConversationStore(dataDir, new DeviceIdentity(dataDir));
  const store = open();
  const owner = { kind: 'vault' as const, id: randomUUID(), name: 'KB' };
  const placement = { owner, agent: 'antigravity' as const, create: true };
  const input = (prompt: string): StartRun => ({ scopeId: owner.id, agent: 'antigravity', prompt });
  const id = randomUUID();
  const runId = randomUUID();
  await store.begin(id, placement, { runId, eventId: randomUUID() }, input('first'));
  await store.finish(id, { runId, type: 'done', text: 'done', outcome: 'completed' });
  const file = path.join(dataDir, 'sessions', `${id}.jsonl`);
  t.after(async () => {
    await store.flush();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { store, open, id, runId, file, placement, input };
}

/** Lines a conversation shows, as they are stored, named by their number. */
const notices = (runId: string, count: number) =>
  Array.from({ length: count }, (_, n) =>
    jsonLine(storedLine({ runId, type: 'status', text: `notice ${n}` })),
  );
/** Steps of its work (ADR 117), the same. */
const steps = (runId: string, count: number, details?: string) =>
  Array.from({ length: count }, (_, n) =>
    jsonLine(storedLine({ runId, type: 'tool', text: `step ${n}`, details })),
  );

test('A long conversation opens with its newest 1,000 events, telling how many came before and how many lines could not be read', async (t) => {
  const reply = randomUUID();
  const fragments = (runId: string) =>
    Array.from({ length: 5 }, (_, n) =>
      jsonLine(storedLine({ id: reply, runId, type: 'text', text: `part ${n} ` })),
    ).join('');
  const crlf = (runId: string) => notices(runId, 3).join('').replaceAll('\n', '\r\n');
  const broken = '{broken}\n';
  const cut = '{"id":"cut off\n';
  const long = '{"id":"' + 'x'.repeat(9 * 1024 * 1024) + '"}\n';
  type Lines = { before?: (runId: string) => string; inside?: string; last?: string };
  const cases: [name: string, lines: Lines, events: number, damaged: number][] = [
    ['a reply written in five lines', { before: fragments }, 1, 0],
    ['lines ending in CRLF', { before: crlf }, 3, 0],
    ['a blank line', { before: () => '\n' }, 0, 0],
    ['a broken line before the window', { before: () => broken }, 0, 1],
    ['a line without its end before the window', { before: () => cut }, 0, 1],
    ['a line over the limit before the window', { before: () => long }, 0, 1],
    [
      'each of them',
      { before: (runId) => fragments(runId) + broken + long + crlf(runId) + cut },
      4,
      3,
    ],
    ['a broken line inside the window', { inside: broken }, 0, 1],
    ['a line over the limit inside the window', { inside: long }, 0, 1],
    ['a file a crash cut in its last line', { last: '{"id":"half' }, 0, 1],
  ];
  for (const [name, { before, inside = '', last = '' }, events, damaged] of cases) {
    const { open, id, runId, file } = await fixture(t);
    const newest = notices(runId, 1000);
    newest.splice(999, 0, inside);
    await appendFile(file, (before?.(runId) ?? '') + newest.join('') + last);
    const written = await readFile(file);
    const value = await open().read(id);
    assert.equal(value.events.length, 1000, name);
    assert.equal(value.events[0].text, 'notice 0', name);
    assert.equal(value.events.at(-1)?.text, 'notice 999', name);
    assert.equal(value.earlier, 2 + events, `${name}: after the first instruction and its end`);
    assert.equal(value.damaged, damaged, name);
    assert.ok(written.equals(await readFile(file)), `${name}: nothing is rewritten`);
  }
});

test('A conversation read while it is written joins what waits to be written, and counts each event once', async (t) => {
  const { store, id, runId, file } = await fixture(t);
  const reply = randomUUID();
  await appendFile(file, '{broken}\n');
  store.event(id, { id: reply, runId, type: 'text', text: 'saved' });
  await store.flush();
  store.event(id, { id: reply, runId, type: 'text', text: ' and buffered' });
  let value = await store.read(id);
  assert.deepEqual(
    value.events.map((event) => event.text),
    ['first', 'done', 'saved and buffered'],
  );
  assert.deepEqual([value.earlier, value.damaged], [0, 1]);
  // Read before the buffer is written: the window is the buffered notices alone.
  for (let n = 0; n < 1000; n++) store.event(id, { runId, type: 'status', text: `notice ${n}` });
  value = await store.read(id);
  assert.equal(value.events.length, 1000);
  assert.equal(value.events[0].text, 'notice 0');
  assert.equal(value.earlier, 3, 'first, done, the reply');
  assert.equal(value.damaged, 1);
  // Written, and one more: the window moves on by it.
  await store.flush();
  store.event(id, { runId, type: 'status', text: 'one more' });
  value = await store.read(id);
  assert.equal(value.events.length, 1000);
  assert.equal(value.events[0].text, 'notice 1');
  assert.equal(value.events.at(-1)?.text, 'one more');
  assert.equal(value.earlier, 4, 'first, done, the reply once, notice 0');
  assert.equal(value.damaged, 1);
});

test('A reply cut in two by a line that could not be read is counted once, while its other half waits and when it is written', async (t) => {
  const { store, open, id, runId, file } = await fixture(t);
  const reply = randomUUID();
  store.event(id, { id: reply, runId, type: 'text', text: 'one half' });
  await store.flush();
  await appendFile(file, '{broken}\n');
  store.event(id, { id: reply, runId, type: 'text', text: ', the other' });
  for (let n = 0; n < 1000; n++) store.event(id, { runId, type: 'status', text: `notice ${n}` });
  // Read while the other half and all of the window still wait: the lines so far are counted,
  // and the next read goes on from that count.
  const waiting = await store.read(id);
  assert.equal(waiting.events[0].text, 'notice 0');
  assert.equal(waiting.earlier, 3, 'its other half waits: first, done, the reply once');
  assert.equal(waiting.damaged, 1);
  await store.flush();
  for (const [name, of] of [
    ['counted on', store],
    ['counted anew', open()],
  ] as const) {
    const value = await of.read(id);
    assert.equal(value.events[0].text, 'notice 0', name);
    assert.equal(value.earlier, 3, `${name}: first, done, the reply once`);
    assert.equal(value.damaged, 1, name);
  }
});

test('A reply crossing the edge of the view is whole, at 1,000 events and at 8 MiB', async (t) => {
  const { store, open, id, runId, file, placement, input } = await fixture(t);
  const reply = randomUUID();
  const lines = [
    jsonLine(storedLine({ runId, type: 'status', text: 'before' })),
    ...Array.from({ length: 3 }, (_, n) =>
      jsonLine(storedLine({ id: reply, runId, type: 'text', text: `${n}` })),
    ),
    ...notices(runId, 999),
  ];
  await appendFile(file, lines.join(''));
  let value = await open().read(id);
  assert.equal(value.events.length, 1000);
  assert.equal(value.events[0].id, reply);
  assert.equal(value.events[0].text, '012', 'all of its lines, though the window began among them');
  assert.equal(value.earlier, 3);
  // A later turn says two replies of 6 MiB in UTF-8, each written in lines of its own: the
  // older one crosses the limit and stays; everything before it is earlier.
  const next = randomUUID();
  const said = ['あ', 'い'].map((letter) => letter.repeat(2 * 1024 * 1024));
  await store.begin(id, placement, { runId: next, eventId: randomUUID() }, input('again'));
  for (const text of said) store.event(id, { runId: next, type: 'text', text });
  await store.finish(id, { runId: next, type: 'done', text: 'done', outcome: 'completed' });
  value = await store.read(id);
  assert.deepEqual(
    value.events.map((event) => event.type),
    ['text', 'text', 'done'],
  );
  assert.ok(said.every((text, n) => value.events[n].text === text));
  assert.equal(value.earlier, 3 + 1 + 999 + 1, 'first, done, before, reply, 999 notices, again');
  assert.equal(value.damaged, 0);
});

test('A second read of a long history counts only what was written since', async (t) => {
  const { store, open, id, runId, file } = await fixture(t);
  const prefix = Array.from({ length: 3000 }, (_, n) =>
    jsonLine(storedLine({ runId, type: 'status', text: `old ${n}` })),
  ).join('');
  // The conversation's first line and run come before the prefix.
  const start = (await stat(file)).size;
  await appendFile(file, prefix);
  const first = await store.read(id);
  assert.equal(first.earlier, 2002);
  assert.equal(first.damaged, 0);
  // Prove the older lines are not read again: once counted, their bytes are overwritten in place.
  const handle = await openFile(file, 'r+');
  try {
    await handle.write(Buffer.alloc(Buffer.byteLength(prefix) / 2, 0x78), 0, undefined, start);
  } finally {
    await handle.close();
  }
  await appendFile(file, jsonLine(storedLine({ runId, type: 'status', text: 'new' })));
  const second = await store.read(id);
  assert.equal(second.earlier, 2003);
  assert.equal(second.damaged, 0);
  assert.equal(second.events.at(-1)?.text, 'new');
  // A fresh store has no count yet and sees the file as it is now.
  const fresh = await open().read(id);
  assert.ok(fresh.damaged >= 1);
  assert.equal(fresh.events.at(-1)?.text, 'new');
});

test('However many steps a conversation took, it opens with the messages before them, as far back as is read', async (t) => {
  const { store, open, id, runId, file } = await fixture(t);
  const words = (value: { events: { type: string; text: string }[] }) =>
    value.events.filter((event) => event.type !== 'tool').map((event) => event.text);
  // A call that starts a sub-agent is its row, and not one of the steps; that sub-agent's are.
  const agent = (parent?: string) =>
    jsonLine(storedLine({ runId, type: 'tool', text: 'Agent', call: 'a1', parent }));
  await appendFile(file, [agent(), agent('a0'), ...steps(runId, 1500)].join(''));
  for (let n = 0; n < 200; n++) store.event(id, { runId, type: 'tool', text: `waiting ${n}` });
  let value = await store.read(id);
  assert.deepEqual(words(value), ['first', 'done']);
  assert.equal(value.events.length, 2 + 1 + 1000);
  assert.deepEqual([value.events[2].text, value.events[2].parent], ['Agent', undefined]);
  assert.equal(value.events[3].text, 'step 700');
  assert.deepEqual([value.earlier, value.earlierSteps], [0, 1 + 700]);
  // Past 32 MiB of steps the messages are not looked for, and are counted as earlier ones.
  await store.flush();
  await appendFile(
    file,
    [...steps(runId, 36, 'x'.repeat(1024 * 1024)), ...steps(runId, 1000)].join(''),
  );
  value = await open().read(id);
  assert.deepEqual(words(value), []);
  assert.deepEqual([value.earlier, value.earlierSteps], [3, 1 + 1700 + 36]);
  // Counted once, a later read says the same.
  const again = await store.read(id);
  assert.deepEqual([again.earlier, again.earlierSteps], [3, 1 + 1700 + 36]);
});
