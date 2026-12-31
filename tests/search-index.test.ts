import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
  rename,
  stat,
  utimes,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { FileService } from '../src/host/files';
import { SearchService } from '../src/host/search';
import { SearchIndex } from '../src/host/search-index';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori search index '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Knowledge');
  await mkdir(root);
  const space = await files.register(root, '索引のKB', 'personal');
  const write = async (relative: string, text: string) => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  // Every file the scan takes into the index passes through its `read`.
  let reads = 0;
  const scan = SearchService.prototype as unknown as {
    read: (...args: unknown[]) => Promise<string>;
  };
  const read = scan.read;
  scan.read = function (...args) {
    reads++;
    return read.apply(this, args);
  };
  t.after(() => {
    scan.read = read;
  });
  const listing = async () => (await readdir(root, { recursive: true })).sort();
  const indexFile = path.join(files.dataDir, 'search-index', `${space.scopeId}.sqlite`);
  return { files, space, write, reads: () => reads, listing, indexFile };
}

test('A repeat request reads no file; the index is on the device, never in the KB', async (t) => {
  const { files, space, write, reads, listing, indexFile } = await fixture(t);
  await write('a.md', 'needle one\n');
  await write('sub/b.txt', 'needle two\n');
  const before = await listing();
  const service = new SearchService(files);
  await service.search(space.scopeId, 'needle');
  assert.equal(reads(), 2);
  const result = await service.search(space.scopeId, 'needle');
  assert.equal(reads(), 2);
  assert.deepEqual(
    result.hits.map((hit) => [hit.path, hit.line, hit.preview]),
    [
      ['a.md', 1, 'needle one'],
      ['sub/b.txt', 1, 'needle two'],
    ],
  );
  assert.equal(result.scannedFiles, 2);
  assert.equal(result.incomplete, false);
  assert.deepEqual(await listing(), before);
  assert.ok((await stat(indexFile)).size > 0);
});

test('A temporary read failure is retried after restart without changing the file', async (t) => {
  const { files, space, write, reads } = await fixture(t);
  await write('note.md', 'needle\n');
  const resolve = files.resolve.bind(files);
  let unavailable = true;
  files.resolve = async (id, relative, allowRoot) => {
    if (relative === 'note.md' && unavailable) throw Error('Temporary read failure');
    return resolve(id, relative, allowRoot);
  };
  const failed = await new SearchService(files).search(space.scopeId, 'needle');
  assert.deepEqual(failed.hits, []);
  assert.equal(failed.skippedFiles, 1);
  assert.equal(failed.incomplete, true);
  assert.equal(reads(), 1);

  unavailable = false;
  const restarted = new SearchService(files);
  const recovered = await restarted.search(space.scopeId, 'needle');
  assert.deepEqual(
    recovered.hits.map((hit) => hit.path),
    ['note.md'],
  );
  assert.equal(recovered.incomplete, false);
  assert.equal(reads(), 2);
  await restarted.search(space.scopeId, 'needle');
  assert.equal(reads(), 2);
});

test('Files modified, added, removed or renamed since they were indexed are read afresh', async (t) => {
  const { files, space, write, reads, indexFile } = await fixture(t);
  await write('keep.md', 'needle stays\n');
  await write('edit.md', 'needle before\n');
  await write('gone.md', 'needle gone\n');
  await write('old-name.md', 'needle renamed\n');
  const service = new SearchService(files);
  assert.equal((await service.search(space.scopeId, 'needle')).hits.length, 4);
  await write('edit.md', 'changed after\n');
  await write('added.md', 'needle added\n');
  await rm(path.join(space.root, 'gone.md'));
  await rename(path.join(space.root, 'old-name.md'), path.join(space.root, 'new-name.md'));
  const result = await service.search(space.scopeId, 'needle');
  assert.deepEqual(result.hits.map((hit) => [hit.path, hit.preview]).sort(), [
    ['added.md', 'needle added'],
    ['keep.md', 'needle stays'],
    ['new-name.md', 'needle renamed'],
  ]);
  assert.equal(result.scannedFiles, 4);
  assert.equal(reads(), 7);
  // A complete walk drops the rows of files it did not meet.
  const rows = new DatabaseSync(indexFile);
  assert.equal((rows.prepare('SELECT count(*) AS n FROM notes').get() as { n: number }).n, 4);
  rows.close();
  // The same size with a later modification time is a change too.
  await write('edit.md', 'needle after!\n');
  const later = new Date(Date.now() + 5000);
  await utimes(path.join(space.root, 'edit.md'), later, later);
  const edited = await service.search(space.scopeId, 'needle');
  assert.ok(edited.hits.some((hit) => hit.path === 'edit.md' && hit.preview === 'needle after!'));
  assert.equal(reads(), 8);
});

test('The index hides nothing the text holds, whatever the length or the case of a word', async (t) => {
  const { files, space, write } = await fixture(t);
  await write('a.md', '日本語の文章です。\nEnglish line\nÉCLAIR ＯＲＢＩＴＡＬ\nᲐᲑᲒ\n');
  await write('b.md', 'ただの本\nsay "hi"\na 24"wide screen\néclair ｏｒｂｉｔａｌ\nაბგ\n');
  const service = new SearchService(files);
  for (const [query, lines] of [
    // One or two characters narrow nothing: every indexed text is read.
    ['本', ['a.md:1', 'b.md:1']],
    ['日本', ['a.md:1']],
    ['"hi"', ['b.md:2']],
    ['É', ['a.md:3', 'b.md:4']],
    // From three on, the index is asked first.
    ['日本語', ['a.md:1']],
    ['"lish li"', ['a.md:2']],
    ['24"wide', ['b.md:3']],
    ['éclair', ['a.md:3', 'b.md:4']],
    ['ｏｒｂｉｔａｌ', ['a.md:3', 'b.md:4']],
    // SQLite's own table of cases is older than these letters' capitals.
    ['აბგ', ['a.md:4', 'b.md:5']],
    ['ᲐᲑᲒ', ['a.md:4', 'b.md:5']],
  ] as const)
    assert.deepEqual(
      (await service.search(space.scopeId, query)).hits
        .map((hit) => `${hit.path}:${hit.line}`)
        .sort(),
      lines,
      query,
    );
});

test('An index that is damaged, or that another version of irori wrote, is rebuilt and never believed', async (t) => {
  const { files, space, write, indexFile } = await fixture(t);
  await write('note.md', 'needle [link](target.md)\n');
  // A new service each time: irori started again.
  const search = () => new SearchService(files).search(space.scopeId, 'needle');
  const backlinks = () => new SearchService(files).backlinks(space.scopeId, 'target.md');
  const alter = (statement: string) => {
    const db = new DatabaseSync(indexFile);
    db.exec(statement);
    db.close();
  };
  await search();
  for (const { name, damage, fails } of [
    { name: 'not a database', damage: () => writeFile(indexFile, 'not a database at all') },
    {
      name: 'a later version',
      damage: () => alter("UPDATE notes SET text = 'other'; PRAGMA user_version = 99"),
    },
    // The first version kept no list of the notes that can hold a link.
    {
      name: 'an older version',
      damage: () => alter('DELETE FROM link_candidates; PRAGMA user_version = 1'),
    },
    // Damage in a page only a query reads — the trigram index's own b-tree — fails the
    // request that meets it; the next one starts from a fresh database.
    {
      name: 'a damaged page',
      damage: async () => {
        const db = new DatabaseSync(indexFile);
        const { rootpage } = db
          .prepare("SELECT rootpage FROM sqlite_master WHERE name = 'notes_idx'")
          .get() as { rootpage: number };
        db.close();
        const bytes = await readFile(indexFile);
        await writeFile(indexFile, bytes.fill(0xff, (rootpage - 1) * 4096, rootpage * 4096));
      },
      fails: /malformed/,
    },
  ]) {
    await damage();
    if (fails) await assert.rejects(search(), fails, name);
    assert.equal((await search()).hits.length, 1, name);
    assert.equal((await backlinks()).hits.length, 1, name);
  }
});

test('A row’s title is the one its note has now, whatever the index was left with', async (t) => {
  const { files, space, write, reads, indexFile } = await fixture(t);
  await write('plan.md', '---\ntitle: 計画書\n---\nneedle\n');
  await write('plain.md', 'needle\n');
  await write('data.txt', '---\ntitle: Not a page\n---\nneedle\n');
  // A new service with nothing open is irori started again.
  const titles = async (query = 'needle') =>
    Object.fromEntries(
      (await new SearchService(files).search(space.scopeId, query)).files!.map((file) => [
        file.path,
        file.title,
      ]),
    );
  const named = { 'plan.md': '計画書', 'plain.md': undefined, 'data.txt': undefined };
  assert.deepEqual(await titles(), named);
  for (const [left, statement] of [
    ['as it was', ''],
    // Read of a file since replaced, or under an id an older irori gave another file.
    [
      'with the title of another file',
      "UPDATE titles SET mtime = mtime - 1, title = 'Another file'",
    ],
    ['without titles, by an older irori', 'DELETE FROM titles'],
  ]) {
    const db = new DatabaseSync(indexFile);
    db.exec(statement);
    db.close();
    assert.deepEqual(await titles(), named, left);
  }
  // The notes were opened once each: what an index lacks comes from the texts it holds.
  assert.equal(reads(), 3);
  await write('plan.md', '---\ntitle: 新しい計画\n---\nneedle\n');
  assert.deepEqual(await titles('新しい計画'), { 'plan.md': '新しい計画' });
});

test('Backlinks follow the notes that link, in every form of link, and read again only what changed', async (t) => {
  const { files, space, write, reads } = await fixture(t);
  // The encodings of a destination are in note-links.test.ts; here, what a link can look like.
  await write('target.md', '# 対象\n');
  await write('image.md', '![対象](target.md)\n');
  await write('inline.md', '[対象](target.md)\n');
  await write('sub/reference.md', '[対象]: ../target.md\n');
  await write('code.md', '`[対象](target.md)`\n');
  await write('prose.md', 'no link yet\n');
  await write('notes.txt', '[対象](target.md)\n');
  let texts = 0;
  const text = SearchIndex.prototype.text;
  SearchIndex.prototype.text = function (id) {
    texts++;
    return text.call(this, id);
  };
  t.after(() => {
    SearchIndex.prototype.text = text;
  });
  const service = new SearchService(files);
  const linking = async () =>
    (await service.backlinks(space.scopeId, 'target.md')).hits.map((hit) => hit.path);
  assert.deepEqual(await linking(), ['image.md', 'inline.md', 'sub/reference.md']);
  // Six notes are opened, and only the four that can hold a link are looked through.
  assert.deepEqual([reads(), texts], [6, 4]);
  assert.deepEqual(await linking(), ['image.md', 'inline.md', 'sub/reference.md']);
  assert.deepEqual([reads(), texts], [6, 4]);
  await write('inline.md', 'link removed\n');
  await write('prose.md', 'now [対象](./target.md#見出し)\n');
  assert.deepEqual(await linking(), ['image.md', 'prose.md', 'sub/reference.md']);
  assert.deepEqual([reads(), texts], [8, 8]);
  // A text search shares the index: only the file the backlinks had no use for is opened.
  assert.ok(
    (await service.search(space.scopeId, 'target')).hits.some((hit) => hit.path === 'notes.txt'),
  );
  assert.equal(reads(), 9);
});
