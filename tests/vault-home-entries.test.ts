import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { Entry, Space } from '../src/domain/types';

// Both rules are in the home's component. What it asks of a window as it loads is left out:
// styles, irori's host and a frame to draw in.
registerHooks({
  load: (url, context, next) =>
    url.endsWith('.css')
      ? { format: 'module', source: '', shortCircuit: true }
      : next(url, context),
});
Object.assign(globalThis, { window: {}, requestAnimationFrame: () => 0 });
const { firstEntries, knowledgeInFolder } = await import('../src/app/BrainHome');

const entry = (path: string, directory = false): Entry => ({
  path,
  name: path,
  directory,
  layer: 'Knowledge_Base',
  note: !directory && path.endsWith('.md'),
});
const folder = entry('Knowledge_Base', true);

test("a vault's home lists the knowledge folder's entries while no note or folder lies beside it", () => {
  const space = { contents: [] } as unknown as Space;
  const cases: [beside: string, entries: Entry[], inFolder: boolean][] = [
    ['nothing', [folder], true],
    ['files of other kinds', [folder, entry('main.py'), entry('Makefile')], true],
    ['a note (#883)', [folder, entry('main.py'), entry('memo.md')], false],
    ['a folder', [folder, entry('drafts', true)], false],
    ['no knowledge folder', [entry('main.py')], false],
  ];
  for (const [beside, entries, inFolder] of cases)
    assert.equal(knowledgeInFolder(space, entries), inFolder, beside);
  // The folder is the one the vault names.
  const named = { contents: [], knowledge: 'notes' } as unknown as Space;
  assert.equal(knowledgeInFolder(named, [entry('notes', true)]), true);
  assert.equal(knowledgeInFolder(named, [folder]), false);
});

test("a home's short list has folders first, each by name, and counts the rest", () => {
  const entries = [entry('b.md'), entry('z', true), entry('a.md'), folder];
  const names = (limit: number) => {
    const { shown, more } = firstEntries(entries, limit);
    return [shown.map(({ name }) => name), more];
  };
  assert.deepEqual(names(8), [['Knowledge_Base', 'z', 'a.md', 'b.md'], 0]);
  assert.deepEqual(names(3), [['Knowledge_Base', 'z', 'a.md'], 1]);
});
