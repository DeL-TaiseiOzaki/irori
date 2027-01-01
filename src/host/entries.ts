import { promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { entryNameError, nameKey } from '../domain/connections';
import { t } from '../domain/i18n';
import { isSchemaPath } from '../domain/layers';
import { parentPath } from '../domain/paths';
import { nameConflict, namedError } from './file-errors';
import { isMissing, stableHash, writeExclusive } from './local-json';
import type { NewEntry } from '../domain/types';

export function isNewEmptyFile(entry: NewEntry) {
  return entry.kind === 'file' && entry.bytes === undefined && entry.size === undefined;
}

/** A name typed at the root (e.g. .env) can belong to Schema even when the
 * vault's own files are in Contents. Never route imports or folders this way. */
export function isNewRootSchemaFile(directory: string, entry: NewEntry) {
  return directory === '' && isNewEmptyFile(entry) && isSchemaPath(entry.name);
}

/**
 * What the explorer's own file and folder changes share between the vault's
 * knowledge and its connected folders: names usable on every file system, never
 * replacing an entry, and renames a case-insensitive volume does not lose.
 */

/** Whether `parent` holds `name` in any case or normalization, other than `except` itself. */
export async function nameTaken(parent: string, name: string, except?: string) {
  const key = nameKey(name);
  return (await fs.readdir(parent)).some(
    (item) => nameKey(item) === key && path.join(parent, item) !== except,
  );
}

/** `name`, or `name 2.ext`, `name 3.ext`… the first that `parent` does not hold. */
export async function freeName(parent: string, name: string, directory = false) {
  const held = new Set((await fs.readdir(parent)).map(nameKey));
  if (!held.has(nameKey(name))) return name;
  // Dots belong to folder names. Preserve a file's full suffix, including .tar.gz.
  const dot = directory ? -1 : name.indexOf('.', 1);
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${stem} ${n}${extension}`;
    if (!held.has(nameKey(candidate))) return candidate;
  }
  throw nameConflict();
}

/**
 * Copies the file or folder at `source` into the existing folder `parent` as
 * `name`, or the first free name after it, and returns the name it took. Nothing
 * is replaced. Inside a copied folder, aliases stay behind, and so do hidden
 * entries when `hidden` is false. A copy that fails partway is removed.
 */
export async function copyEntryInto(
  source: string,
  parent: string,
  name: string,
  hidden: boolean,
): Promise<{ name: string; directory: boolean }> {
  const problem = entryNameError(name);
  if (problem) throw Error(problem);
  const info = await fs.lstat(source);
  if (info.isSymbolicLink() || !(info.isFile() || info.isDirectory()))
    throw Error(
      t(
        'alias / シンボリックリンクはコピーできません。',
        'Aliases and symbolic links cannot be copied.',
      ),
    );
  if (!(await fs.stat(parent)).isDirectory())
    throw Error(t('フォルダを指定してください。', 'Choose a folder.'));
  if (info.isDirectory()) {
    const from = await fs.realpath(source);
    const into = await fs.realpath(parent);
    if (into === from || into.startsWith(`${from}${path.sep}`))
      throw Error(
        t(
          'フォルダを自分自身やその中のフォルダにはコピーできません。',
          'A folder cannot be copied into itself or into one of its own folders.',
        ),
      );
  }
  const free = await freeName(parent, name, info.isDirectory());
  const destination = path.join(parent, free);
  try {
    await fs.cp(source, destination, {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: async (item) =>
        item === source ||
        ((hidden || !path.basename(item).startsWith('.')) &&
          !(await fs.lstat(item)).isSymbolicLink()),
    });
  } catch (error) {
    // A name taken meanwhile holds someone else's entry; anything else is this copy's.
    if ((error as NodeJS.ErrnoException).code !== 'ERR_FS_CP_EEXIST')
      await removeCopy(destination).catch(() => {});
    throw namedError(error);
  }
  return { name: free, directory: info.isDirectory() };
}

/** Whether `original` still holds everything `copy` does, byte for byte. */
export async function holdsCopy(original: string, copy: string): Promise<boolean> {
  const [first, second] = await Promise.all([fs.lstat(original), fs.lstat(copy)]);
  if (second.isDirectory()) {
    if (!first.isDirectory()) return false;
    for (const name of await fs.readdir(copy))
      if (!(await holdsCopy(path.join(original, name), path.join(copy, name)))) return false;
    return true;
  }
  if (second.isSymbolicLink())
    return first.isSymbolicLink() && (await fs.readlink(original)) === (await fs.readlink(copy));
  if (!first.isFile() || first.size !== second.size) return false;
  const changed = () => Error('The file changed while it was read');
  const [was, is] = await Promise.all([stableHash(original, changed), stableHash(copy, changed)]);
  return was.hash === is.hash;
}

/** Removes a copy, whole or cut short. A read-only folder's copy is one too, and is opened first. */
export async function removeCopy(copy: string) {
  const open = async (folder: string) => {
    if (!(await fs.lstat(folder)).isDirectory()) return;
    await fs.chmod(folder, 0o700);
    for (const name of await fs.readdir(folder)) await open(path.join(folder, name));
  };
  // Nothing is there when the name itself was refused.
  if (!(await fs.lstat(copy).catch(() => undefined))) return;
  await open(copy);
  await fs.rm(copy, { recursive: true, force: true });
}

/**
 * Makes the file at `rel` again after it was deleted, with the folders that went with it.
 * `resolve` gives the place of a folder that may be written to. What stands at the path by
 * now is a version of its own: nothing is replaced.
 */
export async function writeAgain(
  rel: string,
  text: string,
  resolve: (folder: string) => Promise<string>,
) {
  const folder = async (at: string): Promise<string> => {
    try {
      return await resolve(at);
    } catch (error) {
      if (!at || !isMissing(error)) throw error;
      const made = path.join(await folder(parentPath(at)), path.posix.basename(at));
      await fs.mkdir(made);
      return made;
    }
  };
  const filename = path.join(await folder(parentPath(rel)), path.posix.basename(rel));
  await writeExclusive(filename, text, undefined, false).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
    throw Error(
      t('CONFLICT: ディスク上の変更を確認してください。', 'CONFLICT: Check the changes on disk.'),
    );
  });
}

/** Brought-in files still being written, by the id `appendUpload` takes. */
const uploads = new Map<
  string,
  { filename: string; handle: FileHandle; left: number; writing?: boolean }
>();

/**
 * Writes a new file or folder into the existing folder `parent` and returns the
 * name it took. A brought-in entry takes a free name; a new one refuses a taken name.
 * A brought-in file larger than its first piece stays open for the rest under
 * the returned `upload`.
 */
export async function writeNewEntry(
  parent: string,
  entry: NewEntry,
): Promise<{ name: string; upload?: string }> {
  const problem = entryNameError(entry.name);
  if (problem) throw Error(problem);
  if (!(await fs.stat(parent)).isDirectory())
    throw Error(t('フォルダを指定してください。', 'Choose a folder.'));
  const brought = entry.kind === 'file' ? !!entry.bytes : !!entry.brought;
  const name = brought ? await freeName(parent, entry.name, entry.kind === 'folder') : entry.name;
  if (!brought && (await nameTaken(parent, name))) throw nameConflict();
  const filename = path.join(parent, name);
  try {
    if (entry.kind === 'folder') await fs.mkdir(filename);
    else if (entry.bytes && entry.size !== undefined && entry.size > entry.bytes.length) {
      const handle = await fs.open(filename, 'wx');
      const upload = randomUUID();
      uploads.set(upload, { filename, handle, left: entry.size });
      await appendUpload(upload, entry.bytes);
      return { name, upload };
    } else await writeExclusive(filename, entry.bytes ?? '', undefined, false);
  } catch (error) {
    throw namedError(error);
  }
  return { name };
}

/**
 * Writes the next piece of a brought-in file. The piece that fills the size
 * announced completes it; a piece past that size removes the file.
 */
export async function appendUpload(upload: string, bytes: Uint8Array) {
  const open = uploads.get(upload);
  if (!open || open.writing)
    throw Error(t('追加中のファイルが見つかりません。', 'The file being added is gone.'));
  if (bytes.length > open.left) {
    await discardUpload(upload);
    throw Error(t('ファイルの大きさが変わりました。', 'The file changed size.'));
  }
  open.writing = true;
  try {
    // A handle's writeFile writes on from its position, all of the bytes.
    await open.handle.writeFile(bytes);
  } catch (error) {
    await discardUpload(upload);
    throw error;
  }
  open.writing = false;
  open.left -= bytes.length;
  if (open.left) return;
  uploads.delete(upload);
  await open.handle.close();
}

/** Removes a brought-in file that was not written whole. */
export async function discardUpload(upload: string) {
  const open = uploads.get(upload);
  if (!open) return;
  uploads.delete(upload);
  await open.handle.close().catch(() => {});
  await fs.rm(open.filename, { force: true });
}

/**
 * Renames `actual` to `destination` in place, refusing a name its folder holds in
 * any case or normalization. A change of case or normalization alone goes through
 * a name the volume tells apart, as a case-insensitive one takes both for one entry.
 */
export async function renameEntry(actual: string, destination: string) {
  const parent = path.dirname(destination);
  const name = path.basename(destination);
  if (await nameTaken(parent, name, actual)) throw nameConflict();
  if (destination === actual) return;
  const rename = (from: string, to: string) =>
    fs.rename(from, to).catch((error) => {
      throw namedError(error);
    });
  if (path.dirname(actual) === parent && nameKey(path.basename(actual)) === nameKey(name)) {
    const temporary = path.join(parent, `${name}.irori-${randomUUID().slice(0, 8)}`);
    await rename(actual, temporary);
    try {
      await rename(temporary, destination);
    } catch (error) {
      await fs.rename(temporary, actual).catch(() => {});
      throw error;
    }
  } else await rename(actual, destination);
}
