import { constants as fsConstants, promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import writeFileAtomic from 'write-file-atomic';
import { t } from '../domain/i18n';

export function isMissing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}
/** What `read` finds, or undefined when nothing is there. */
export async function ifPresent<T>(read: Promise<T>) {
  try {
    return await read;
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}
/** A declaration file's JSON, a leading BOM allowed. */
export const parseJsonText = (text: string): unknown => JSON.parse(text.replace(/^\uFEFF/, ''));
/** The index of the first line a Git conflict left in a text, or -1. */
const conflictLine = (text: string) =>
  text.split(/\r?\n/).findIndex((line) => /^(?:<{7}|>{7})(?:\s|$)/.test(line));
/** Whether a pull left Git's conflict markers in a text. */
export const hasConflictMarkers = (text: string) => conflictLine(text) >= 0;
/**
 * Why a JSON file does not parse, in a few words for the person: Git conflict
 * markers left by a pull, an empty or cut-off file, or where the JSON goes wrong.
 */
export function jsonProblem(text: string, error: unknown) {
  const conflict = conflictLine(text);
  if (conflict >= 0)
    return t(
      `Git の競合が残っています（${conflict + 1} 行目）`,
      `Git conflict markers are left in it (line ${conflict + 1})`,
    );
  if (!text.trim()) return t('ファイルが空です', 'The file is empty');
  const message = error instanceof Error ? error.message : '';
  if (/end of JSON input|Unterminated/i.test(message))
    return t('ファイルが途中で切れています', 'The file is cut off');
  const at = /line (\d+) column (\d+)/.exec(message);
  const position = /position (\d+)/.exec(message);
  let line = at ? Number(at[1]) : undefined;
  let column = at ? Number(at[2]) : undefined;
  if (!at && position) {
    const before = text.slice(0, Number(position[1]));
    line = before.split('\n').length;
    column = before.length - before.lastIndexOf('\n');
  }
  return line
    ? t(
        `${line} 行目 ${column} 文字目が JSON として正しくありません`,
        `It is not valid JSON at line ${line}, column ${column}`,
      )
    : t('JSON として正しくありません', 'It is not valid JSON');
}
/** The first problems a schema found in a declaration, for the message naming its file. */
export function issueSummary(issues: readonly { path: PropertyKey[]; message: string }[]) {
  return issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

export async function writeLocalJson(filename: string, value: unknown) {
  await writeLocalFile(filename, JSON.stringify(value, null, 2) + '\n');
}
export async function writeLocalFile(filename: string, text: string | Buffer) {
  await fs.mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  // The library follows an existing symlink; device records must remain ordinary files.
  const existing = await fs.lstat(filename).catch((error) => {
    if (!isMissing(error)) throw error;
  });
  if (existing && !existing.isFile())
    throw Error(
      t('irori の記録が通常のファイルではありません。', 'Local metadata must be a regular file'),
    );
  await writeFileAtomic(filename, text, {
    mode: 0o600,
    fsync: true,
  });
}
const recordLimit = 2 * 1024 * 1024;
export async function readLocalJson(filename: string, fallback: unknown) {
  try {
    if ((await fs.stat(filename)).size > recordLimit)
      throw Error(t('irori の記録が大きすぎます。', 'Local metadata is too large'));
    return JSON.parse(await fs.readFile(filename, 'utf8')) as unknown;
  } catch (error) {
    if (isMissing(error)) return fallback;
    throw error;
  }
}

/**
 * A device record irori could not read. `backup` is the damaged file, set aside
 * beside it; without one the file was left where it is. `dropped` names the
 * entries left out when the rest of the record could be read.
 */
export interface DamagedRecord {
  file: string;
  backup?: string;
  dropped?: string[];
  /** What the record holds, as the person knows it, and what happens now; else known by its file. */
  what?: string;
  next?: string;
}
const damagedListeners = new Set<(record: DamagedRecord) => void>();
/** Hears of every device record found damaged, so that the person can be told. */
export function onDamagedRecord(listener: (record: DamagedRecord) => void) {
  damagedListeners.add(listener);
  return () => {
    damagedListeners.delete(listener);
  };
}
export function reportDamaged(record: DamagedRecord) {
  for (const listener of damagedListeners) listener(record);
}

/**
 * Copies a damaged record beside itself as `<name>.damaged-<time><ext>`, never
 * over another file, and returns where. The caller then replaces or removes it.
 */
export async function setAside(filename: string, now = new Date()) {
  const extension = path.extname(filename);
  const stem = filename.slice(0, filename.length - extension.length);
  const stamp = now.toISOString().slice(0, 19).replace(/:/g, '-');
  for (let n = 1; ; n++) {
    const backup = `${stem}.damaged-${stamp}${n > 1 ? `-${n}` : ''}${extension}`;
    try {
      await fs.copyFile(filename, backup, fsConstants.COPYFILE_EXCL);
      return backup;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 100) throw error;
    }
  }
}

/** What a record's reader made of its JSON: the value, and the entries it left out. */
export type RecordRead<T> = { value: T; dropped?: string[] } | undefined;

/** The record's text; `null` when it is too large to be one, `undefined` when there is none. */
async function recordText(filename: string, limit = recordLimit) {
  try {
    if ((await fs.stat(filename)).size > limit) return null;
    return await fs.readFile(filename, 'utf8');
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}
function understood<T>(text: string | null, parse: (value: unknown) => RecordRead<T>) {
  if (text === null) return undefined;
  try {
    return parse(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch {
    return undefined;
  }
}
// Reads that found a record damaged set it aside one at a time, so two never both do.
const settling = new Map<string, Promise<unknown>>();
function oneAtATime<T>(key: string, run: () => Promise<T>): Promise<T> {
  const next = (settling.get(key) ?? Promise.resolve()).then(run, run);
  const done = next.catch(() => undefined);
  settling.set(key, done);
  void done.then(() => {
    if (settling.get(key) === done) settling.delete(key);
  });
  return next;
}

/**
 * Reads a device record without ever failing on what it holds, so that irori
 * starts and keeps working. A file that is not JSON, or that `parse` cannot use
 * (it returns undefined or throws), is set aside and `fallback` stands in. When
 * `parse` keeps part of it, the damaged file is set aside and the part kept is
 * written in its place. Either way the next save cannot overwrite what was
 * there, and `onDamagedRecord` listeners hear of it. A file that cannot be read
 * at all, such as one without permission, still throws.
 */
export async function readRecord<T>(
  filename: string,
  fallback: T,
  parse: (value: unknown) => RecordRead<T>,
  options: {
    /** What the record holds and what happens now, for the person, when not known by its file. */
    about?: () => Pick<DamagedRecord, 'what' | 'next'>;
    /** Hears of this record set aside, besides every listener. */
    damaged?: (record: DamagedRecord) => void;
    /** The largest file taken for this record, in bytes; 2 MiB unless given. */
    limit?: number;
  } = {},
): Promise<T> {
  const text = await recordText(filename, options.limit);
  if (text === undefined) return fallback;
  const found = understood(text, parse);
  if (found && !found.dropped?.length) return found.value;
  return oneAtATime(filename, async () => {
    // Another read may have set it aside meanwhile: what is there now decides.
    const current = await recordText(filename, options.limit);
    if (current === undefined) return fallback;
    const kept = understood(current, parse);
    if (kept && !kept.dropped?.length) return kept.value;
    const backup = await setAside(filename);
    if (kept) await writeLocalJson(filename, kept.value);
    else await fs.rm(filename, { force: true });
    const record: DamagedRecord = {
      file: filename,
      backup,
      ...(kept?.dropped && { dropped: kept.dropped }),
      ...options.about?.(),
    };
    options.damaged?.(record);
    reportDamaged(record);
    return kept ? kept.value : fallback;
  });
}

/**
 * Reads a record that is a list, keeping each entry `entry` accepts and
 * leaving out the rest, named by `describe` for the person. Undefined when the
 * value is not a list.
 */
export function readableEntries<T>(
  value: unknown,
  entry: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  describe: (raw: unknown, index: number) => string,
  limit = Infinity,
): RecordRead<T[]> {
  if (!Array.isArray(value)) return undefined;
  const kept: T[] = [];
  const dropped: string[] = [];
  value.forEach((raw, index) => {
    const parsed = entry.safeParse(raw);
    if (parsed.success && kept.length < limit) kept.push(parsed.data);
    else dropped.push(describe(raw, index));
  });
  return { value: kept, ...(dropped.length && { dropped }) };
}
/** An entry's `name` (or `key`) as the person knows it, or its place in the list. */
export function entryName(raw: unknown, index: number, key = 'name') {
  const name = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined;
  return typeof name === 'string' && name.trim()
    ? `「${name.trim().slice(0, 60)}」`
    : t(`${index + 1} 番目`, `#${index + 1}`);
}

const busyCodes = ['EPERM', 'EACCES', 'EBUSY'];
/**
 * Moves a finished temporary file over the one it replaces. Windows refuses the
 * replacement for a moment while another process holds the target open (a file
 * watcher, the search indexer, antivirus), so there a refusal is retried briefly
 * instead of failing the save.
 */
export async function replaceFile(
  temporary: string,
  target: string,
  {
    platform = process.platform,
    rename = fs.rename as (from: string, to: string) => Promise<void>,
  }: { platform?: NodeJS.Platform; rename?: (from: string, to: string) => Promise<void> } = {},
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(temporary, target);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (platform !== 'win32' || attempt >= 7 || !busyCodes.includes(code)) throw error;
      // 25 ms doubling: about three seconds in all.
      await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** attempt));
    }
  }
}

/**
 * Creates a file that must not exist yet and flushes its bytes before closing it. One that
 * cannot be written whole is removed, so that its place is free for the next try. Without
 * `flush` the bytes are not waited for, as where the folder may be a mounted cloud one.
 */
export async function writeExclusive(
  filename: string,
  data: string | Uint8Array,
  mode?: number,
  flush = true,
) {
  const file = await fs.open(filename, 'wx', mode);
  let made: number | undefined;
  try {
    try {
      made = (await file.stat()).ino;
      await file.writeFile(data);
      if (flush) await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    // A file that took the name meanwhile is another program's.
    const there = await fs.lstat(filename).catch(() => undefined);
    if (there && there.ino === made) await fs.unlink(filename).catch(() => {});
    throw error;
  }
}

/**
 * Replaces `target` through a temporary file beside it, made with `mode`. `check`
 * runs once the new bytes are on disk, so a target changed meanwhile is refused
 * rather than overwritten.
 */
export async function replaceChecked(
  target: string,
  data: string | Uint8Array,
  mode: number,
  check: () => Promise<void>,
) {
  const temp = path.join(path.dirname(target), `.irori-save-${randomUUID()}.tmp`);
  try {
    await writeExclusive(temp, data, mode);
    await check();
    await replaceFile(temp, target);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

/**
 * The sha256 of a regular file's bytes, streamed so a large file is never held
 * in memory; `changed` is thrown when the file changes while it is read. `chunk`
 * sees each piece and the size read so far.
 */
export async function stableHash(
  filename: string,
  changed: () => Error,
  chunk?: (bytes: Buffer, size: number) => void,
) {
  const digest = createHash('sha256');
  const file = await fs.open(filename, 'r');
  try {
    const before = await file.stat();
    if (!before.isFile())
      throw Error(
        t('生成先が通常のファイルではありません。', 'The output is not an ordinary file.'),
      );
    let size = 0;
    for await (const bytes of file.createReadStream({ autoClose: false, end: before.size })) {
      digest.update(bytes);
      size += bytes.length;
      chunk?.(bytes, size);
    }
    const after = await file.stat();
    if (size !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs)
      throw changed();
    return { hash: digest.digest('hex'), size };
  } finally {
    await file.close();
  }
}

/**
 * Walks the folders of `relative` one at a time, making a missing one when
 * `create` is set. Each must be an ordinary folder, not a link or a file, that
 * `resolve` finds where `location` says it is. With `linked`, a link to a folder
 * is followed when `linked` accepts where `resolve` finds it, and the folders
 * after it must be where that folder holds them. Returns the folders it made;
 * refused on the way, it leaves none of them.
 */
export async function ordinaryFolders(
  relative: string,
  create: boolean,
  check: {
    location(prefix: string): string;
    resolve(prefix: string): Promise<string>;
    notFolder(): Error;
    moved(): Error;
    linked?(prefix: string, actual: string): boolean;
  },
): Promise<string[]> {
  const made: string[] = [];
  let prefix = '';
  // The real path so far, once a link was followed.
  let real: string | undefined;
  try {
    for (const part of relative.split('/').filter(Boolean)) {
      prefix = prefix ? `${prefix}/${part}` : part;
      const filename = check.location(prefix);
      let stat = await fs.lstat(filename).catch((error) => {
        if (!isMissing(error) || !create) throw error;
      });
      if (!stat) {
        await fs.mkdir(filename);
        made.push(filename);
        stat = await fs.lstat(filename);
      }
      if (stat.isSymbolicLink() && check.linked) {
        const actual = await check.resolve(prefix).catch(() => undefined);
        if (!actual || !check.linked(prefix, actual) || !(await fs.stat(actual)).isDirectory())
          throw check.notFolder();
        real = actual;
        continue;
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw check.notFolder();
      const expected = real ? path.join(real, part) : filename;
      if ((await check.resolve(prefix)) !== expected) throw check.moved();
      if (real) real = expected;
    }
  } catch (error) {
    // One that holds something by now is another program's as well.
    for (const folder of made.reverse()) await fs.rmdir(folder).catch(() => {});
    throw error;
  }
  return made;
}
