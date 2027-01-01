import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedCandidates } from '../src/editor/images';

test('An Obsidian embed looks beside the note, then in its _assets/, and only where a path says', () => {
  for (const [target, places] of [
    ['shot.png', ['shot.png', '_assets/shot.png']],
    ['図 1.png', ['%E5%9B%B3%201.png', '_assets/%E5%9B%B3%201.png']],
    ['charts/図 1.png', ['charts/%E5%9B%B3%201.png']],
  ] as const)
    assert.deepEqual(embedCandidates(target), places, target);
});
