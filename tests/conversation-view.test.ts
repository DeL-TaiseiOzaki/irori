import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendConversationEvent,
  appendConversationEvents,
  hasUnseen,
  mergeHeldEvents,
  refuseUnseen,
  trimConversation,
  viewTextLimit,
  viewWindow,
  type QueuedMessage,
} from '../src/domain/conversation';
import type { AgentEvent } from '../src/domain/types';

const event = (overrides: Partial<AgentEvent> & { id: string }): AgentEvent => ({
  runId: 'run',
  type: 'status',
  text: overrides.id,
  ...overrides,
});
const fragment = (id: string, text: string, runId = 'run'): AgentEvent => ({
  id,
  runId,
  type: 'text',
  text,
});

test('streamed words join their own reply alone, whether they come one by one or in a batch', () => {
  const user = event({ id: 'a', role: 'user' });
  const cases: [name: string, incoming: AgentEvent[], shown: string[]][] = [
    ['two parts of one reply', [fragment('t', 'one'), fragment('t', ' two')], ['one two']],
    ['another reply after it', [fragment('t', 'one'), fragment('v', 'two')], ['one', 'two']],
    [
      'the same id in another run',
      [fragment('t', 'a'), fragment('t', 'b', 'other-run')],
      ['a', 'b'],
    ],
    [
      'a tool and another reply between',
      [
        fragment('t', 'Hel'),
        fragment('t', 'lo'),
        event({ id: 'tool', type: 'tool' }),
        fragment('u', 'Next'),
        fragment('t', ' late', 'other'),
      ],
      ['Hello', 'tool', 'Next', ' late'],
    ],
  ];
  for (const [name, incoming, shown] of cases) {
    const start = [user];
    const given = structuredClone(incoming);
    const batched = appendConversationEvents(start, incoming);
    assert.deepEqual(
      batched.map((item) => item.text),
      ['a', ...shown],
      name,
    );
    assert.deepEqual(incoming.reduce(appendConversationEvent, start), batched, name);
    // What was given is left as it was: a merged reply is a new record.
    assert.deepEqual(start, [user], name);
    assert.deepEqual(incoming, given, name);
  }
});

test('a queue goes on only when every instruction in it was on show', () => {
  const item = (id: string): QueuedMessage => ({
    id,
    prompt: id,
    queuedAt: '2026-12-24T00:00:00.000Z',
    access: 'full-access',
  });
  const [a, b, c] = ['a', 'b', 'c'].map(item);
  assert.equal(hasUnseen([a, b], [a, b]), false);
  // One taken back or sent meanwhile leaves only what was on show.
  assert.equal(hasUnseen([b], [a, b]), false);
  assert.doesNotThrow(() => refuseUnseen([b], [a, b]));
  assert.equal(hasUnseen([a, c], [a, b]), true);
  assert.equal(hasUnseen([a], []), true);
  assert.throws(() => refuseUnseen([a, c], [a, b]), /送信待ちの指示が変わりました|have changed/);
});

test('trimming keeps the newest events and the end of the newest reply', () => {
  const events = Array.from({ length: viewWindow + 25 }, (_, index) => event({ id: `e${index}` }));
  const trimmed = trimConversation(events);
  assert.equal(trimmed.dropped, 25);
  assert.equal(trimmed.events.length, viewWindow);
  assert.equal(trimmed.events[0].id, 'e25');
  assert.equal(trimmed.events.at(-1)!.id, `e${viewWindow + 24}`);

  const long = [event({ id: 'a' }), fragment('t', 'x'.repeat(viewTextLimit + 10) + 'END')];
  const cut = trimConversation(long);
  assert.equal(cut.dropped, 0);
  assert.equal(cut.events[1].text.length, viewTextLimit);
  assert.ok(cut.events[1].text.endsWith('END'));
  // Only the newest reply is cut; an earlier long one stays whole.
  const earlier = [fragment('t', 'y'.repeat(viewTextLimit + 5)), event({ id: 'z' })];
  assert.equal(trimConversation(earlier).events[0].text.length, viewTextLimit + 5);
  // Nothing to trim or to add gives the same list back, so the column does not draw again.
  assert.equal(trimConversation(earlier).events, earlier);
  assert.equal(appendConversationEvents(earlier, []), earlier);
});

test('events held while the snapshot was read join it once', () => {
  const user = event({ id: 'u', role: 'user' });
  const snapshot = [user, event({ id: 'tool', type: 'tool' }), fragment('t', 'Hello, wor')];
  // Fragments the snapshot already read, the fragment it did not, and events after its history.
  const held = [
    event({ id: 'tool', type: 'tool' }),
    fragment('t', 'wor'),
    fragment('t', 'ld'),
    event({ id: 'done', type: 'done', outcome: 'completed' }),
  ];
  const merged = mergeHeldEvents(snapshot, appendConversationEvents([], held));
  assert.deepEqual(
    merged.map((item) => item.text),
    ['u', 'tool', 'Hello, world', 'done'],
  );
  assert.equal(merged.length, 4);
  // Nothing held: the snapshot as it is. Everything held already read: the snapshot's text alone.
  assert.equal(mergeHeldEvents(snapshot, []), snapshot);
  assert.deepEqual(
    mergeHeldEvents(snapshot, [fragment('t', 'Hello, wor')]).map((item) => item.text),
    ['u', 'tool', 'Hello, wor'],
  );
  // A reply the snapshot has not seen at all, and one that ended before the read, are whole/left out.
  assert.deepEqual(
    mergeHeldEvents(snapshot, [fragment('v', 'New')]).map((item) => item.text),
    ['u', 'tool', 'Hello, wor', 'New'],
  );
  const closed = [fragment('t', 'Hello'), event({ id: 'done', type: 'done' })];
  assert.equal(mergeHeldEvents(closed, [fragment('t', 'llo')]).length, 2);
  // The fragments of the same reply arriving in one batch count as one.
  assert.deepEqual(
    mergeHeldEvents([fragment('t', 'ab')], [fragment('t', 'b'), fragment('t', 'c')]).map(
      (item) => item.text,
    ),
    ['abc'],
  );
});
