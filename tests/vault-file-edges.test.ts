import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs, type Dirent } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService, entryLimit } from '../src/host/files';
import { SearchService } from '../src/host/search';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-edges-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  await mkdir(path.join(base, 'KB'));
  const space = await files.register(path.join(base, 'KB'), 'Edges', 'personal');
  return { base, files, id: space.scopeId, root: space.root };
}

test(
  'A named pipe or a socket is listed as unavailable and never opened as a note (#882)',
  { skip: process.platform === 'win32' && 'Windows has no named pipe or socket in a folder' },
  async (t) => {
    const { files, id, root } = await fixture(t);
    execFileSync('mkfifo', [path.join(root, 'pipe.md')]);
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(path.join(root, 'sock.md'), resolve));
    t.after(() => server.close());
    await writeFile(path.join(root, 'plain.md'), 'needle\n');
    const entries = await files.entries(id, '');
    for (const name of ['pipe.md', 'sock.md']) {
      const entry = entries.find((item) => item.name === name)!;
      assert.match(entry.blocked ?? '', /通常のファイルではない/, name);
      assert.equal(entry.note, false, name);
    }
    assert.equal(entries.find((item) => item.name === 'plain.md')!.blocked, undefined);
    // Asked for directly, each is refused at once rather than waiting for a writer.
    for (const name of ['pipe.md', 'sock.md'])
      await assert.rejects(files.read(id, name), /ファイルではありません/, name);
    const found = await new SearchService(files).search(id, 'needle');
    assert.deepEqual(
      found.hits.map((hit) => hit.path),
      ['plain.md'],
    );
    // The thread pool is still free: ordinary files keep opening.
    assert.equal((await files.read(id, 'plain.md')).text, 'needle\n');
  },
);

test(
  'A name holding a backslash is listed as unavailable, and opening it says so in words (#914)',
  { skip: process.platform === 'win32' && 'a backslash is a separator on Windows' },
  async (t) => {
    const { files, id, root } = await fixture(t);
    await writeFile(path.join(root, 'a\\b.md'), 'needle\n');
    await mkdir(path.join(root, 'dir\\back'));
    const entries = await files.entries(id, '');
    for (const name of ['a\\b.md', 'dir\\back'])
      assert.match(entries.find((item) => item.name === name)!.blocked ?? '', /「\\」/, name);
    for (const attempt of [() => files.read(id, 'a\\b.md'), () => files.entries(id, 'dir\\back')])
      await assert.rejects(attempt, (error: Error) => {
        assert.match(error.message, /扱えるパスではありません/);
        assert.doesNotMatch(error.message, /"code"/);
        return true;
      });
    // Renaming to such a name is refused in words too.
    await writeFile(path.join(root, 'plain.md'), '');
    await assert.rejects(files.moveEntry(id, 'plain.md', 'pl\\ain.md'), /扱えるパスではありません/);
  },
);

test('A folder past the listing limit lists its first entries and says how many more (#916)', async (t) => {
  const { files, id, root } = await fixture(t);
  const big = path.join(root, 'big');
  await mkdir(path.join(big, 'a folder'), { recursive: true });
  await writeFile(path.join(big, 'item.bin'), '');
  const search = async () => (await new SearchService(files).search(id, 'needle')).incomplete;
  assert.equal(await search(), false);
  // The folder's one file stands for as many as pass the limit, so that they need not be made.
  // They come last name first, as a file system may hand them over.
  const readdir = fs.readdir as unknown as (folder: string, options: object) => Promise<Dirent[]>;
  t.mock.method(fs, 'readdir', async (folder: string, options: object) => {
    const entries = await readdir(folder, options);
    if (folder !== big) return entries;
    const file = entries.find((entry) => entry.isFile())!;
    const many = Array.from({ length: entryLimit + 2 }, (_, i) =>
      Object.create(file, { name: { value: `item ${String(i).padStart(5, '0')}.bin` } }),
    );
    return [...many.reverse(), ...entries.filter((entry) => entry !== file)];
  });
  const listed = await files.entries(id, 'big');
  assert.equal(listed.length, entryLimit);
  // The explorer's order: folders first, then names.
  assert.equal(listed[0].name, 'a folder');
  assert.equal(listed[1].name, 'item 00000.bin');
  assert.equal(listed.at(-1)!.name, `item ${String(entryLimit - 2).padStart(5, '0')}.bin`);
  assert.equal(listed.at(-1)!.more, 3);
  assert.equal(listed.filter((entry) => entry.more).length, 1);
  // A search walking it knows it did not see every file.
  assert.equal(await search(), true);
});

test('A vault folder gone while irori runs is named in words, and found again when back (#966)', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Kept');
  // A file missing from a vault that is there keeps its own error.
  await assert.rejects(files.read(id, 'Knowledge_Base/missing.md'), (error: Error) => {
    assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
    assert.doesNotMatch(error.message, /vault のフォルダ/);
    return true;
  });
  await rename(root, `${root} moved`);
  for (const attempt of [
    () => files.read(id, note.path),
    () => files.entries(id, ''),
    () => files.entries(id, 'Knowledge_Base'),
  ])
    await assert.rejects(attempt, (error: Error) => {
      assert.equal(error.message, `vault のフォルダが見つかりません: ${root}`);
      // Callers that take a missing file as absent still do.
      assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
      return true;
    });
  await rename(`${root} moved`, root);
  assert.equal((await files.read(id, note.path)).text, note.text);
});

test('A note protected against writing opens read-only and is never replaced (#911)', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Protected');
  const filename = path.join(root, note.path);
  await chmod(filename, 0o444);
  const doc = await files.read(id, note.path);
  assert.equal(doc.readOnly, true);
  await assert.rejects(
    files.writeExternalNote(id, note.path, '# Changed\n', doc.hash, async () => {}),
    /読み取り専用/,
  );
  await assert.rejects(files.save({ ...doc, text: '# Changed\n' }), /読み取り専用/);
  assert.equal(await readFile(filename, 'utf8'), note.text);
  // The text typed stays as the draft.
  assert.equal((await files.read(id, note.path)).draft?.text, '# Changed\n');
  // Once writing is allowed again, the note is editable and saves.
  await chmod(filename, 0o644);
  const writable = await files.read(id, note.path);
  assert.equal(writable.readOnly, undefined);
  await files.save({ ...writable, text: '# Changed\n' });
  assert.equal(await readFile(filename, 'utf8'), '# Changed\n');
});
