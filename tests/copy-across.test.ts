// A copy between two places that share no file system (ADR 084): read as a tree and pieces
// of its files where it is, written piece by piece where it goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { broughtChunkBytes } from '../src/domain/connections';
import type { Entry } from '../src/domain/types';
import {
  copiedEntryLimit,
  copiedPiece,
  copiedTree,
  digestedSource,
  heldDigest,
  writeCopy,
  type CopyTarget,
} from '../src/host/copy-across';
import { appendUpload, discardUpload, writeNewEntry } from '../src/host/entries';

test('a folder is copied to another place whole, a large file piece by piece, and nothing outside it is read', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori copy across '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const here = path.join(base, 'here');
  await mkdir(path.join(here, 'inner'), { recursive: true });
  const big = Buffer.alloc(broughtChunkBytes + 5, 7);
  await writeFile(path.join(here, 'inner', 'big.bin'), big);
  await writeFile(path.join(here, 'note.md'), '# Note\n');
  await writeFile(path.join(base, 'secret.txt'), 'secret');
  const links = process.platform !== 'win32';
  if (links) await symlink(path.join(base, 'secret.txt'), path.join(here, 'link.txt'));

  // An alias stays behind.
  const tree = await copiedTree(here, 'here');
  assert.deepEqual(tree, {
    name: 'here',
    directory: true,
    entries: [
      {
        name: 'inner',
        directory: true,
        entries: [{ name: 'big.bin', directory: false, size: big.length }],
      },
      { name: 'note.md', directory: false, size: 7 },
    ],
  });
  const piece = (inner: string, offset: number, length: number) =>
    copiedPiece(here, inner, offset, length);
  await assert.rejects(piece('../secret.txt', 0, 6), /コピーの中のパスではありません/);
  if (links) await assert.rejects(piece('link.txt', 0, 6), /シンボリックリンク/);
  // One file is its own tree, read by pieces of itself.
  const note = path.join(here, 'note.md');
  assert.deepEqual(await copiedTree(note, 'note.md'), tree.directory && tree.entries[1]);
  assert.equal(Buffer.from(await copiedPiece(note, '', 2, 4)).toString(), 'Note');

  // The other place, which takes a file larger than one piece as an upload.
  const written = new Map<string, Buffer | 'folder'>();
  const pieces: number[] = [];
  const target: CopyTarget = {
    create: async (directory, entry) => {
      const at = `${directory}/${entry.name}`;
      const bytes = entry.kind === 'file' ? Buffer.from(entry.bytes!) : undefined;
      written.set(at, bytes ?? 'folder');
      return {
        name: entry.name,
        path: at,
        directory: !bytes,
        ...(bytes && entry.kind === 'file' && bytes.length < entry.size! && { upload: at }),
      } as Entry;
    },
    append: async (upload, bytes) => {
      pieces.push(bytes.length);
      written.set(upload, Buffer.concat([written.get(upload) as Buffer, bytes]));
    },
    discard: async () => assert.fail('nothing went wrong'),
  };
  const made = await writeCopy({ tree, piece }, target, 'contents');
  assert.equal(made.path, 'contents/here');
  assert.deepEqual(
    [...written.keys()],
    [
      'contents/here',
      'contents/here/inner',
      'contents/here/inner/big.bin',
      'contents/here/note.md',
    ],
  );
  assert.deepEqual(pieces, [5]);
  assert.ok(big.equals(written.get('contents/here/inner/big.bin') as Buffer));
  assert.equal(String(written.get('contents/here/note.md')), '# Note\n');
  // A large file copied by itself is returned as an entry that is done, not as an open upload.
  const alone = await writeCopy(
    {
      tree: await copiedTree(path.join(here, 'inner', 'big.bin'), 'big.bin'),
      piece: (_inner, offset, length) => piece('inner/big.bin', offset, length),
    },
    target,
    'again',
  );
  assert.deepEqual([alone.path, alone.upload], ['again/big.bin', undefined]);
});

test('a copy that fails partway leaves no unfinished file, and what it had copied stays', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori copy fails '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const here = path.join(base, 'here');
  await mkdir(here);
  // In the order a copy takes them: a whole file, the one that fails, and one after it.
  await writeFile(path.join(here, 'a.md'), '# First\n');
  await writeFile(path.join(here, 'z.md'), '# Last\n');
  const big = path.join(here, 'big.bin');
  // Files of this computer, written as those brought in from the file manager are.
  const target: CopyTarget = {
    create: async (folder, entry) => {
      const { name, upload } = await writeNewEntry(folder, entry);
      return { name, path: path.join(folder, name), ...(upload && { upload }) } as Entry;
    },
    append: appendUpload,
    discard: discardUpload,
  };
  const piece = (inner: string, offset: number, length: number) =>
    copiedPiece(here, inner, offset, length);
  const cases: { says: string; piece: typeof piece; refused: RegExp }[] = [
    {
      says: 'the connection ends after the first piece',
      piece: async (inner, offset, length) => {
        if (offset) throw Error('The connection to the SSH host ended.');
        return piece(inner, offset, length);
      },
      refused: /connection to the SSH host ended/,
    },
    {
      says: 'the file is cut short after the first piece',
      piece: async (inner, offset, length) => {
        if (offset) await truncate(big, broughtChunkBytes + 1);
        return piece(inner, offset, length);
      },
      refused: /ファイルの大きさが変わりました/,
    },
    {
      says: 'the file is cut short before the first piece',
      piece: async (inner, offset, length) => {
        if (inner === 'big.bin') await truncate(big, 1);
        return piece(inner, offset, length);
      },
      refused: /ファイルの大きさが変わりました/,
    },
  ];
  for (const [at, { says, piece, refused }] of cases.entries()) {
    await writeFile(big, Buffer.alloc(broughtChunkBytes + 5, 7));
    const there = path.join(base, `there ${at}`);
    await mkdir(there);
    const tree = await copiedTree(here, 'here');
    await assert.rejects(writeCopy({ tree, piece }, target, there), refused, says);
    assert.deepEqual(await readdir(path.join(there, 'here')), ['a.md'], says);
    assert.equal(await readFile(path.join(there, 'here', 'a.md'), 'utf8'), '# First\n', says);
  }
});

test('a folder of more than 20,000 items is refused before any of it is copied', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori copy many '));
  t.after(() => rm(base, { recursive: true, force: true }));
  // The folder itself is one of the items.
  const names = Array.from({ length: copiedEntryLimit }, (_, at) => path.join(base, `${at}`));
  for (let at = 0; at < names.length; at += 500)
    await Promise.all(names.slice(at, at + 500).map((name) => writeFile(name, '')));
  await assert.rejects(copiedTree(base, 'many'), /20000 項目まで/);
  await rm(names[0]);
  const tree = await copiedTree(base, 'many');
  assert.equal(tree.directory && tree.entries.length, copiedEntryLimit - 1);
});

test('a copy knows what it carried, so that what changed meanwhile is told apart', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori copy digest '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const here = path.join(base, 'here');
  await mkdir(path.join(here, 'inner', 'nothing'), { recursive: true });
  await writeFile(path.join(here, 'inner', 'big.bin'), Buffer.alloc(broughtChunkBytes + 5, 7));
  await writeFile(path.join(here, 'empty.txt'), '');
  await writeFile(path.join(here, 'note.md'), '# Note\n');
  const before = await heldDigest(here);
  const source = digestedSource({
    tree: await copiedTree(here, 'here'),
    piece: (inner, offset, length) => copiedPiece(here, inner, offset, length),
  });
  const there = path.join(base, 'there');
  await mkdir(there);
  const target: CopyTarget = {
    create: async (folder, entry) => {
      const { name, upload } = await writeNewEntry(folder, entry);
      return { name, path: path.join(folder, name), directory: !upload, upload } as Entry;
    },
    append: appendUpload,
    discard: discardUpload,
  };
  const made = await writeCopy(source, target, there);
  assert.equal(source.digest(), before);
  // Its name is no part of it, and what it holds is.
  assert.equal(await heldDigest(made.path), before);
  await writeFile(path.join(here, 'note.md'), '# Note!');
  assert.notEqual(await heldDigest(here), before);
  await writeFile(path.join(here, 'note.md'), '# Note\n');
  await writeFile(path.join(here, 'inner', 'later.md'), 'later');
  assert.notEqual(await heldDigest(here), before);
});
