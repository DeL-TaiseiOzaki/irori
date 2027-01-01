import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventHub } from '../src/domain/event-hub';
import type { HostEvent } from '../src/domain/types';

function bridge() {
  const callbacks = new Set<(event: HostEvent) => void>();
  return {
    subscriptions: () => callbacks.size,
    send: (event: HostEvent) => [...callbacks].forEach((callback) => callback(event)),
    onEvent(callback: (event: HostEvent) => void) {
      callbacks.add(callback);
      return () => {
        callbacks.delete(callback);
      };
    },
  };
}
const files = (scopeId: string) => ({ type: 'files', scopeId }) as HostEvent;

test('each listener present when an event arrives hears it once over one bridge subscription, whatever the others do', () => {
  const source = bridge();
  const reported: unknown[] = [];
  const hub = eventHub(source, (error) => reported.push((error as Error).message));
  assert.equal(source.subscriptions(), 0);
  const seen: string[] = [];
  let stopC = () => {};
  let stopLate: (() => void) | undefined;
  const stopA = hub.onEvent(() => {
    seen.push('a');
    // Leaving or joining during an event changes who hears the next one, not this one.
    stopC();
    stopLate ??= hub.onEvent((event) => seen.push(`late ${event.type}`));
  });
  const stopB = hub.onEvent(() => {
    seen.push('b');
    throw Error('broken listener');
  });
  stopC = hub.onEvent(() => seen.push('c'));
  assert.equal(source.subscriptions(), 1);
  source.send(files('one'));
  // In the order they subscribed, past the one that throws, which is reported.
  assert.deepEqual(seen.splice(0), ['a', 'b', 'c']);
  assert.deepEqual(reported, ['broken listener']);
  // A listener that has left, twice over, takes nobody else with it.
  stopA();
  stopA();
  source.send(files('two'));
  assert.deepEqual(seen.splice(0), ['b', 'late files']);
  assert.equal(source.subscriptions(), 1);
  // The subscription ends with the last listener, and the next one starts it again.
  stopB();
  stopLate!();
  assert.equal(source.subscriptions(), 0);
  hub.onEvent(() => seen.push('d'));
  assert.equal(source.subscriptions(), 1);
  source.send(files('three'));
  assert.deepEqual(seen, ['d']);
});
