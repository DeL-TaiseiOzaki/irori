import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { sameStructure } from '../src/domain/structural';
import {
  anyRevision,
  bumpRevision,
  noRevisions,
  runEndScope,
  scopeRevision,
} from '../src/domain/revisions';

test('only values that read the same are taken as the same', () => {
  const at = new Date(0);
  // A false "same" would leave an old view on the screen.
  for (const [one, other, same] of [
    ['a', 'a', true],
    [null, null, true],
    [undefined, undefined, true],
    [NaN, NaN, true],
    [[], [], true],
    [{ a: [1, { b: 'c' }] }, { a: [1, { b: 'c' }] }, true],
    [Object.create(null), {}, true],
    [1, '1', false],
    [NaN, 0, false],
    [null, undefined, false],
    [null, {}, false],
    [[1], [1, 2], false],
    [[1], { 0: 1, length: 1 }, false],
    [{ a: 1 }, { a: 1, b: undefined }, false],
    [{ a: undefined }, { b: undefined }, false],
    [{ a: { b: 1 } }, { a: { b: 2 } }, false],
    // An instance is the same as itself alone, whatever it holds.
    [at, at, true],
    [new Date(0), new Date(0), false],
    [new Uint8Array([1]), new Uint8Array([1]), false],
    [new Map(), new Map(), false],
    [{ a: 1 }, Object.assign(Object.create({ p: 1 }), { a: 1 }), false],
  ])
    assert.equal(sameStructure(one, other), same, inspect([one, other]));
});

test("a change in one vault reaches that vault's views alone", () => {
  const once = bumpRevision(noRevisions, 'a');
  assert.equal(scopeRevision(once, 'a'), 1);
  assert.equal(scopeRevision(once, 'b'), 0);
  assert.equal(scopeRevision(once), 0);
  const twice = bumpRevision(bumpRevision(once, 'b'), 'a');
  assert.equal(scopeRevision(twice, 'a'), 2);
  assert.equal(scopeRevision(twice, 'b'), 1);
  // A change that may have reached every vault counts for each of them.
  const everywhere = bumpRevision(twice);
  assert.equal(scopeRevision(everywhere, 'a'), 3);
  assert.equal(scopeRevision(everywhere, 'c'), 1);
  assert.equal(scopeRevision(everywhere), 1);
  assert.equal(anyRevision(everywhere), 4);
});

test("a hand-off's end reaches its own vault; any other run's end, every vault", () => {
  // The irori agent's end follows its hand-offs' and reads every vault once.
  assert.equal(runEndScope({ scopeId: 'a', handed: true }), 'a');
  assert.equal(runEndScope({ scopeId: 'a' }), undefined);
  assert.equal(runEndScope({ scopeId: 'you' }), undefined);
  assert.equal(runEndScope({ handed: true }), undefined);
});
