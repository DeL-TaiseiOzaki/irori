import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// The rule is in the file of the dialogs that ask for a folder. What those ask of a window as
// they load is left out: styles, irori's host and a frame to draw in.
registerHooks({
  load: (url, context, next) =>
    url.endsWith('.css')
      ? { format: 'module', source: '', shortCircuit: true }
      : next(url, context),
});
Object.assign(globalThis, { window: {}, requestAnimationFrame: () => 0 });
const { destinationProblem } = await import('../src/app/EntryActions');

test('A move says what is wrong with the folder typed: its separators, or that it leaves the connected folder', () => {
  const separators = 'フォルダの区切りには / を使ってください。';
  const outside = 'contents/drive の中のフォルダを指定してください。';
  const cases: [folder: string, connection: string | undefined, problem: string][] = [
    // A note moves anywhere in its vault; the host answers for a folder that is not there.
    ['', undefined, ''],
    ['日常/移動先', undefined, ''],
    ['日常\\移動先', undefined, separators],
    // A connected folder's entry stays in that folder.
    ['contents/drive', 'contents/drive', ''],
    ['contents/drive/2026', 'contents/drive', ''],
    ['contents/drive-old', 'contents/drive', outside],
    ['', 'contents/drive', outside],
    ['contents/drive\\2026', 'contents/drive', separators],
  ];
  for (const [folder, connection, problem] of cases)
    assert.equal(destinationProblem(folder, connection), problem, `${folder} in ${connection}`);
});
