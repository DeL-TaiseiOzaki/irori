import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeName } from '../src/domain/workspace-names';

test('A name offered for a workspace is one none has, cut to what the host keeps, its number included', () => {
  const long = 'あ'.repeat(130);
  for (const [name, taken, offered] of [
    ['Research', [], 'Research'],
    [' Research ', ['Notes'], 'Research'],
    ['仕事', ['仕事'], '仕事 (2)'],
    ['仕事', ['仕事', '仕事 (2)'], '仕事 (3)'],
    // Names differ only as the host compares them: exactly.
    ['research', ['Research'], 'research'],
    // The host keeps 120 characters.
    [long, [], 'あ'.repeat(120)],
    [long, ['あ'.repeat(120)], `${'あ'.repeat(110)} (2)`],
  ] as [string, string[], string][])
    assert.equal(freeName(name, taken), offered, `${name} beside ${taken.join()}`);
});
