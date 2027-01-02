import path from 'node:path';
import { createHash, type Hash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { t } from '../domain/i18n';
import { broughtChunkBytes } from '../domain/connections';
import type { Entry, NewEntry } from '../domain/types';
import { stableHash } from './local-json';

/**
 * A file or folder as a copy between two places that share no file system carries it
 * (ADR 084): a folder with what it holds, or a file with its size. Aliases stay
 * behind, as they do in a copy on one device (`copyEntryInto`).
 */
export type CopiedTree =
  | { name: string; directory: true; entries: CopiedTree[] }
  | { name: string; directory: false; size: number };

/** The most files and folders one copy carries. */
export const copiedEntryLimit = 20_000;

const tooMany = () =>
  Error(
    t(
      `一度にコピーできるのは ${copiedEntryLimit} 項目までです。`,
      `Up to ${copiedEntryLimit} items can be copied at once.`,
    ),
  );

/** The file or folder at `source`, named `name`, as a copy carries it. */
export async function copiedTree(source: string, name: string): Promise<CopiedTree> {
  const top = await fs.lstat(source);
  if (top.isSymbolicLink() || !(top.isFile() || top.isDirectory()))
    throw Error(
      t(
        'alias / シンボリックリンクはコピーできません。',
        'Aliases and symbolic links cannot be copied.',
      ),
    );
  let count = 0;
  const walk = async (filename: string, called: string): Promise<CopiedTree | undefined> => {
    if (++count > copiedEntryLimit) throw tooMany();
    const info = await fs.lstat(filename);
    if (info.isFile()) return { name: called, directory: false, size: info.size };
    if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
    const entries: CopiedTree[] = [];
    for (const child of (await fs.readdir(filename)).sort()) {
      const item = await walk(path.join(filename, child), child);
      if (item) entries.push(item);
    }
    return { name: called, directory: true, entries };
  };
  return (await walk(source, name))!;
}

/**
 * Reads `length` bytes from `offset` of a file a copy carries: `source` itself, or
 * the file at `inner` below it, reached through no alias.
 */
export async function copiedPiece(
  source: string,
  inner: string,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  const parts = inner ? inner.split('/') : [];
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\')))
    throw Error(t('コピーの中のパスではありません。', 'Not a path inside the copy.'));
  let filename = source;
  for (const part of [undefined, ...parts]) {
    if (part !== undefined) filename = path.join(filename, part);
    if ((await fs.lstat(filename)).isSymbolicLink())
      throw Error(
        t(
          'alias / シンボリックリンクはコピーできません。',
          'Aliases and symbolic links cannot be copied.',
        ),
      );
  }
  const handle = await fs.open(filename, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(length, broughtChunkBytes));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
    return new Uint8Array(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

/** Where a copy is read from: its tree, and a piece of one of its files. */
export interface CopySource {
  tree: CopiedTree;
  piece(inner: string, offset: number, length: number): Promise<Uint8Array>;
}
/** Where a copy is written, as files brought in from the file manager are. */
export interface CopyTarget {
  create(directory: string, entry: NewEntry): Promise<Entry>;
  append(upload: string, bytes: Uint8Array): Promise<void>;
  discard(upload: string): Promise<void>;
}

const below = (inner: string, name: string) => (inner ? `${inner}/${name}` : name);
/** One thing a digest counts: where it is below the top, what it is, and what a file holds. */
const heldLine = (inner: string, kind: 'folder' | 'file' | 'other', hash = '') =>
  JSON.stringify([inner, kind, hash]);

/**
 * What a file or folder holds, in one digest: the same for two that hold the same, whatever
 * they are called themselves. An alias counts as one, which no copy has.
 */
export async function heldDigest(target: string): Promise<string> {
  const digest = createHash('sha256');
  const walk = async (at: string, inner: string) => {
    const info = await fs.lstat(at);
    if (info.isFile()) {
      const { hash } = await stableHash(at, () =>
        Error(t('ファイルが書き換えられています。', 'The file is being changed.')),
      );
      digest.update(heldLine(inner, 'file', hash));
    } else if (info.isDirectory()) {
      digest.update(heldLine(inner, 'folder'));
      for (const name of (await fs.readdir(at)).sort())
        await walk(path.join(at, name), below(inner, name));
    } else digest.update(heldLine(inner, 'other'));
  };
  await walk(target, '');
  return digest.digest('hex');
}

/** A copy's source that knows, once it was copied, the `heldDigest` of what it gave. */
export function digestedSource(source: CopySource): CopySource & { digest(): string } {
  const given = new Map<string, { hash: Hash; size: number }>();
  return {
    tree: source.tree,
    async piece(inner, offset, length) {
      const bytes = await source.piece(inner, offset, length);
      const file = given.get(inner) ?? { hash: createHash('sha256'), size: 0 };
      if (offset !== file.size) throw Error('A copy reads each file once, in order.');
      file.hash.update(bytes);
      file.size += bytes.length;
      given.set(inner, file);
      return bytes;
    },
    digest() {
      const digest = createHash('sha256');
      const walk = (item: CopiedTree, inner: string) => {
        if (!item.directory)
          return digest.update(heldLine(inner, 'file', given.get(inner)?.hash.digest('hex')));
        digest.update(heldLine(inner, 'folder'));
        for (const child of item.entries) walk(child, below(inner, child.name));
      };
      walk(source.tree, '');
      return digest.digest('hex');
    },
  };
}

/**
 * Writes a copy into `directory` of its target under free names, a file piece by
 * piece, and returns the entry it made at the top. A file that fails partway is
 * removed; what was already copied stays, as with files brought in.
 */
export async function writeCopy(
  source: CopySource,
  target: CopyTarget,
  directory: string,
): Promise<Entry> {
  const read = async (inner: string, start: number, size: number) => {
    const length = Math.min(broughtChunkBytes, size - start);
    const bytes = await source.piece(inner, start, length);
    if (bytes.length !== length)
      throw Error(t('ファイルの大きさが変わりました。', 'The file changed size.'));
    return bytes;
  };
  const place = async (item: CopiedTree, inner: string, folder: string): Promise<Entry> => {
    if (item.directory) {
      const made = await target.create(folder, { kind: 'folder', name: item.name, brought: true });
      for (const child of item.entries) await place(child, below(inner, child.name), made.path);
      return made;
    }
    const first = await read(inner, 0, item.size);
    const made = await target.create(folder, {
      kind: 'file',
      name: item.name,
      bytes: first,
      size: item.size,
    });
    if (!made.upload) return made;
    try {
      for (let start = first.length; start < item.size; start += broughtChunkBytes)
        await target.append(made.upload, await read(inner, start, item.size));
    } catch (error) {
      await target.discard(made.upload).catch(() => {});
      throw error;
    }
    const { upload: _done, ...entry } = made;
    return entry;
  };
  return place(source.tree, '', directory);
}
