import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryNameError } from '../src/domain/connections';
import { setLanguage } from '../src/domain/i18n';
import { pageFileName, pageFolders } from '../src/domain/kept-pages';
import type { Space } from '../src/domain/types';

const vault = (more: Partial<Space> = {}) =>
  ({ scopeId: 'v', name: 'V', root: '/v', contents: [], ...more }) as unknown as Space;

test('a kept page goes beside the note its reply is about', () => {
  assert.equal(
    pageFolders(vault(), 'Knowledge_Base/Notes/2026/a.md')[0],
    'Knowledge_Base/Notes/2026',
  );
  // A Schema file's folder and a connected one take no deliverables.
  assert.equal(pageFolders(vault(), 'AGENTS.md')[0], 'Knowledge_Base/Notes');
  assert.equal(
    pageFolders(vault({ contents: ['contents'] }), 'contents/x/a.md')[0],
    'Knowledge_Base/Notes',
  );
  assert.deepEqual(pageFolders(vault(), undefined, 'Knowledge_Base/inbox'), [
    'Knowledge_Base/inbox',
    'Knowledge_Base',
  ]);
  assert.deepEqual(pageFolders(vault({ knowledge: '.' }), 'a.md', '.'), ['']);
});

test("a page's title gives its file a name every system takes", () => {
  setLanguage('en');
  assert.equal(pageFileName('比較表: A / B?'), '比較表 A B.html');
  assert.equal(pageFileName('  ../.hidden  '), 'hidden.html');
  for (const title of ['', '...', '///', 'CON', 'x'.repeat(500), '絵'.repeat(500), 'a\u0000b\nc'])
    assert.equal(entryNameError(pageFileName(title)), undefined, title);
  assert.equal(pageFileName(''), 'Page.html');
});
