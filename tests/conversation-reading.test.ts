import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changeReading,
  queueGoesOn,
  readingOf,
  unread,
  type Reading,
} from '../src/domain/conversation-reading';
import type { QueuedMessage } from '../src/domain/conversation';

const waiting = (id: string): QueuedMessage => ({ id, prompt: id, queuedAt: '' });
/** A conversation read while its run is under way, with one instruction behind it. */
const running: Reading = { ...unread, of: 'running', ready: true, held: false };
const read = changeReading(running, 'running', { queued: [waiting('behind')] });

test('what was read of a running conversation sends nothing of the one shown next', () => {
  assert.equal(queueGoesOn(readingOf(read, 'running'), true), undefined);
  assert.equal(queueGoesOn(readingOf(read, 'running'), false), 'follows');
  // The first drawing of another conversation, which has no run: nothing is known of it yet.
  const next = readingOf(read, 'held');
  assert.equal(queueGoesOn(next, false), undefined);
  assert.deepEqual([next.ready, next.held, next.queued], [false, true, []]);
  // Nor does an instruction the person let go on for the one before.
  const resumed = changeReading(read, 'running', { held: true, resumed: true });
  assert.equal(queueGoesOn(readingOf(resumed, 'held'), false), undefined);
});

test('a change to a conversation no longer on show is dropped', () => {
  const held = { ...unread, of: 'held', ready: true, queued: [waiting('kept')] };
  assert.equal(changeReading(held, 'running', { held: false, resumed: true }), held);
  assert.equal(queueGoesOn(held, false), undefined);
});

test('a held queue goes on once the person lets it, after the run that is ending', () => {
  const asked = changeReading(read, 'running', { held: true, resumed: true });
  assert.equal(queueGoesOn(asked, true), undefined);
  assert.equal(queueGoesOn(asked, false), 'asked');
  // With the last of it taken out, what comes later waits again.
  const emptied = changeReading(asked, 'running', { queued: [] });
  const later = changeReading(emptied, 'running', { queued: [waiting('later')] });
  assert.equal(queueGoesOn(later, false), undefined);
});
