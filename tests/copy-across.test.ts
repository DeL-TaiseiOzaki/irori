// A copy between two places that share no file system (ADR 084): read as a tree and pieces
// of its files where it is, written piece by piece where it goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { broughtChunkBytes } from '../src/domain/connections';
import type { Entry } from '../src/domain/types';
import { copiedPiece, copiedTree, writeCopy, type CopyTarget } from '../src/host/copy-across';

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
