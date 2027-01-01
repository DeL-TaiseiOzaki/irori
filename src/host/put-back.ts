import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { t } from '../domain/i18n';
import { freeName } from './entries';
import { nameConflict } from './file-errors';
import { ifPresent, parseJsonText, replaceChecked, writeExclusive } from './local-json';

/*
 * The way back of a change that is refused part way. Another program may have written in the
 * same places meanwhile: nothing it wrote is replaced, what is no longer as the change left
 * it stays, and what cannot go back is named.
 */

/** One step of a change and its way back: false when it stays, or the names of what does. */
export interface Undo {
  name: string;
  back: () => Promise<boolean | string[]>;
}

/** A change that was refused, of which something could not go back: `left` names it. */
export class NotPutBack extends Error {
  constructor(
    readonly reason: Error,
    readonly left: string[],
  ) {
    const shown = left.slice(0, 5);
    const more = left.length - shown.length;
    super(
      t(
        `${reason.message} 元に戻せなかったもの: ${shown.join('、')}${more ? ` ほか ${more} 件` : ''}`,
        `${reason.message} Could not be put back: ${shown.join(', ')}${more ? ` and ${more} more` : ''}`,
      ),
      { cause: reason },
    );
  }
}
/** The refusal of a change, with the names of what stays of it. */
export function notPutBack(error: unknown, left: string[]) {
  const [reason, names] =
    error instanceof NotPutBack ? [error.reason, [...error.left, ...left]] : [error, left];
  if (!names.length) return reason;
  return new NotPutBack(reason instanceof Error ? reason : Error(String(reason)), [
    ...new Set(names),
  ]);
}

/**
 * Does `work` whole or not at all: refused part way, each step in `done` goes back, the last
 * one first, and one that cannot does not keep the rest. `run` is what the way back runs in.
 */
export async function whole<T>(
  work: (done: Undo[]) => Promise<T>,
  run = (back: () => Promise<string[]>) => back(),
): Promise<T> {
  const done: Undo[] = [];
  try {
    return await work(done);
  } catch (error) {
    const left = await run(async () => {
      const names: string[] = [];
      for (const { name, back } of done.reverse()) {
        const went = await back().catch(() => false);
        if (Array.isArray(went)) names.push(...went);
        else if (!went) names.push(name);
      }
      return names;
    });
    throw notPutBack(error, left);
  }
}

const taken = (error: unknown) =>
  ['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '');

/** Renames an entry to a name that has to be free: a file's own rename would replace another. */
export async function moveNew(from: string, to: string) {
  const info = await fs.lstat(from);
  if (info.isFile()) {
    // Not every volume has hard links; one that has them refuses a name taken just now.
    const linked = await fs.link(from, to).then(
      () => true,
      (error) => {
        if (taken(error)) throw nameConflict();
        return false;
      },
    );
    if (linked)
      return fs.unlink(from).catch(async (error) => {
        await fs.unlink(to).catch(() => {});
        throw error;
      });
  }
  const there = await ifPresent(fs.lstat(to));
  // On a case-insensitive volume another case of the name finds the entry itself.
  if (there && (there.ino !== info.ino || there.dev !== info.dev)) throw nameConflict();
  await fs.rename(from, to).catch((error) => {
    throw taken(error) ? nameConflict() : error;
  });
}

/**
 * Moves an entry back to where it was. Where that place is taken again, a folder's entries go
 * into the folder there, and a file goes beside the other one under a free name, which
 * `beside` hears; `stays` hears of an entry in the folder that cannot go back.
 */
export async function moveBack(
  from: string,
  to: string,
  beside: (place: string, name: string) => void,
  stays: (entry: string) => void,
): Promise<void> {
  try {
    return await moveNew(from, to);
  } catch (error) {
    if (!taken(error)) throw error;
  }
  const [ours, theirs] = await Promise.all([fs.lstat(from), fs.lstat(to)]);
  if (ours.isDirectory() && theirs.isDirectory()) {
    for (const entry of await fs.readdir(from)) {
      const at = path.join(from, entry);
      await moveBack(at, path.join(to, entry), beside, stays).catch(() => stays(at));
    }
    // What stays keeps the folder.
    await fs.rmdir(from).catch(() => {});
    return;
  }
  if (ours.isFile() && theirs.isFile() && ours.size === theirs.size)
    if ((await fs.readFile(from)).equals(await fs.readFile(to))) return fs.unlink(from);
  const parent = path.dirname(to);
  const free = path.join(parent, await freeName(parent, path.basename(to), ours.isDirectory()));
  await moveNew(from, free);
  beside(to, free);
}

class Changed extends Error {}
/** Replaces what a file holds where that is still `from`. */
export async function replaceFrom(filename: string, from: string | Buffer, to: string | Buffer) {
  await replaceChecked(filename, to, (await fs.stat(filename)).mode, async () => {
    const is = await fs.readFile(filename);
    if (typeof from === 'string' ? is.toString('utf8') !== from : !is.equals(from))
      throw new Changed(
        t(
          `保存中に「${path.basename(filename)}」が変更されました。もう一度お試しください。`,
          `"${path.basename(filename)}" changed during the save. Try again.`,
        ),
      );
  });
}
/**
 * Puts back what a file held before it was written, `undefined` for no file. False when the
 * file is no longer what was written: another program's words stay.
 */
export async function restoreFile(
  filename: string,
  was: Buffer | undefined,
  wrote: Buffer | undefined,
) {
  const is = await ifPresent(fs.readFile(filename));
  const same = (a?: Buffer, b?: Buffer) => (a && b ? a.equals(b) : a === b);
  if (same(is, was)) return true;
  if (!same(is, wrote)) return false;
  if (!was) await fs.rm(filename);
  else if (!is) await fs.writeFile(filename, was, { flag: 'wx' });
  else await replaceFrom(filename, is, was);
  return true;
}

/**
 * Changes the top-level fields of a JSON file that differ between two texts of it, and
 * returns what the file holds then. A field that is no longer as `from` has it is another
 * program's, and stays.
 */
export async function changeFields(filename: string, from: string, to: string): Promise<string> {
  const is = await fs.readFile(filename, 'utf8');
  let text = to;
  if (is !== from) {
    const [was, next, now] = [from, to, is].map(
      (text) => parseJsonText(text) as Record<string, unknown>,
    );
    for (const key of new Set([...Object.keys(was), ...Object.keys(next)]))
      if (!isDeepStrictEqual(was[key], next[key]) && isDeepStrictEqual(now[key], was[key])) {
        if (key in next) now[key] = next[key];
        else delete now[key];
      }
    if (isDeepStrictEqual(now, parseJsonText(is))) return is;
    if (!isDeepStrictEqual(now, next)) text = JSON.stringify(now, null, 2) + '\n';
  }
  if (text === is) return is;
  try {
    await replaceFrom(filename, is, text);
    return text;
  } catch (error) {
    if (error instanceof Changed) return changeFields(filename, from, to);
    throw error;
  }
}

/** Makes a folder that must not exist yet; its way back takes it away unless something is in it. */
export async function newFolder(folder: string, done: Undo[]) {
  await fs.mkdir(folder);
  done.push({
    name: path.basename(folder),
    back: () =>
      fs.rmdir(folder).then(
        () => true,
        // One that holds something by now is another program's as well.
        () => true,
      ),
  });
}
/** Makes the folders on the way to `folder` that are not there, and itself. */
export async function foldersTo(folder: string, done: Undo[]): Promise<void> {
  const there = () =>
    fs.stat(folder).then(
      (stat) => stat.isDirectory(),
      () => false,
    );
  if (await there()) return;
  const parent = path.dirname(folder);
  if (parent !== folder) await foldersTo(parent, done);
  await newFolder(folder, done).catch(async (error) => {
    // Another program may have made it a moment ago.
    if (!taken(error) || !(await there())) throw error;
  });
}
/** Writes a file that must not exist yet; its way back takes it away while it holds just that. */
export async function newFile(
  filename: string,
  data: string | Uint8Array,
  done: Undo[],
  mode?: number,
) {
  await writeExclusive(filename, data, mode);
  const wrote = Buffer.from(data);
  done.push({
    name: path.basename(filename),
    back: () => restoreFile(filename, undefined, wrote),
  });
}
