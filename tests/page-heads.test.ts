import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { wikiPage } from '../src/domain/note-pages';
import { FileService } from '../src/host/files';
import { notePages, pageHead } from '../src/host/page-heads';
import { SearchService } from '../src/host/search';

test('A listing carries each note’s icon, read again once the note changes', async (context) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-page-heads-'));
  context.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'Vault');
  await mkdir(path.join(root, 'wiki'), { recursive: true });
  const note = path.join(root, 'wiki', 'idea.md');
  await writeFile(note, '---\ntitle: "An idea"  # why\nicon: 💡\n---\n\n# Idea\n');
  await writeFile(path.join(root, 'wiki', 'plain.md'), '# Plain\n');
  await writeFile(path.join(root, 'wiki', 'worded.md'), '---\nicon: rocket\n---\n');
  // A frontmatter longer than the first read, with the icon at its end.
  await writeFile(
    path.join(root, 'wiki', 'long.md'),
    `\uFEFF---\r\nnotes: ${'x'.repeat(6000)}\r\nicon: "🔥"\r\n---\r\n`,
  );
  await writeFile(path.join(root, 'wiki', 'open.md'), '---\nicon: 💡\n');
  await symlink(note, path.join(root, 'wiki', 'link.md'));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const space = await files.register(root, 'Vault', 'personal');
  const icons = async () =>
    Object.fromEntries(
      (await files.entries(space.scopeId, 'wiki')).map((entry) => [entry.name, entry.icon]),
    );
  assert.deepEqual(await icons(), {
    'idea.md': '💡',
    'link.md': undefined,
    'long.md': '🔥',
    'open.md': undefined,
    'plain.md': undefined,
    'worded.md': undefined,
  });
  assert.deepEqual(await pageHead(note), { icon: '💡', title: 'An idea' });

  await writeFile(note, '---\nicon: 🚀\n---\n');
  // A file system with a coarse clock still tells the two apart by size or by this.
  await utimes(note, new Date(), new Date(Date.now() + 2000));
  assert.equal((await icons())['idea.md'], '🚀');

  const pages = await notePages(files, new SearchService(files), space.scopeId);
  assert.deepEqual(pages.map((page) => [page.path, page.icon]).sort(), [
    ['wiki/idea.md', '🚀'],
    ['wiki/long.md', '🔥'],
    ['wiki/open.md', undefined],
    ['wiki/plain.md', undefined],
    ['wiki/worded.md', undefined],
  ]);
});

test('A wiki link names a page by its file, the one beside it first', () => {
  const pages = ['a/Note.md', 'b/Note.md', 'b/deep/Other.md', 'Annote.md'].map((path) => ({
    path,
  }));
  const found = (from: string, target: string) => wikiPage(pages, from, target)?.path;
  assert.equal(found('b/from.md', 'note'), 'b/Note.md');
  assert.equal(found('from.md', 'Note'), 'a/Note.md');
  assert.equal(found('from.md', 'deep/other.md'), 'b/deep/Other.md');
  assert.equal(found('from.md', 'missing'), undefined);
  assert.equal(found('from.md', '  '), undefined);
});
