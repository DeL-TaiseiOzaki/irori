import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import writeFileAtomic from 'write-file-atomic';
import type { FileService } from './files';
import {
  hasConflictMarkers,
  isMissing,
  issueSummary,
  jsonProblem,
  parseJsonText,
  writeExclusive,
} from './local-json';
import type { GitService } from '../git/service';
import { SerialQueue } from './serial-queue';
import { movedPath, type LayerMove } from '../domain/layers';
import { actorFromEmail } from '../domain/properties';
import { inContentsFolder } from '../domain/scopes';
import {
  commentsFileLimit,
  commentsText,
  newComment,
  noteComments,
  type NewComment,
  type NoteComment,
  type NoteComments,
} from '../domain/comments';
import { t } from '../domain/i18n';

// Comment writes read, change and replace one file; one queue keeps two of them
// from losing each other's comment.
const queue = new SerialQueue();

/** Why a comments file cannot be read, naming it inside its vault, and what to do about it. */
const unreadable = (shown: string, detail: string, conflict = false) =>
  Error(
    t(
      `コメントのファイル（${shown}）を読めません: ${detail}。${conflict ? '「変更」で競合を解決すると、コメントをまた使えます。' : 'ファイルを直すか取り除くと、コメントをまた使えます。'}`,
      `The comments file (${shown}) cannot be read: ${detail}. ${conflict ? 'Resolve the conflict in Changes to use comments again.' : 'Fix or remove the file to use comments again.'}`,
    ),
  );
/** A comments file's place inside its vault, as the person finds it there. */
const shownIn = (root: string, filename: string) =>
  path.relative(root, filename).split(path.sep).join('/');

/**
 * The comments file of a Markdown file in a vault, under its `.irori/comments/`.
 * Each folder on the way must be an ordinary folder, created when `create` is
 * set; an alias or symbolic link is refused, so a write never leaves the vault.
 */
async function location(
  files: FileService,
  scopeId: string,
  notePath: string,
  { create = false, present = true } = {},
) {
  const parts = notePath.split('/');
  if (!/\.md$/i.test(notePath) || parts.some((part) => !part || part === '.' || part === '..'))
    throw Error(
      t('コメントできるのは Markdown ファイルです。', 'Only Markdown files take comments.'),
    );
  // Confirms the file is in this vault and not another's, as any read would.
  if (present) await files.resolve(scopeId, notePath);
  const root = files.get(scopeId).root;
  let directory = root;
  for (const part of ['.irori', 'comments', ...parts.slice(0, -1)]) {
    directory = path.join(directory, part);
    let stat = await fs.lstat(directory).catch((error) => {
      if (!isMissing(error)) throw error;
    });
    // A folder not there yet holds no comments file.
    if (!stat && !create) return path.join(root, '.irori', 'comments', `${notePath}.json`);
    if (!stat) {
      await fs.mkdir(directory);
      stat = await fs.lstat(directory);
    }
    if (stat.isSymbolicLink() || !stat.isDirectory())
      throw Error(
        t(
          'コメントの保存先がフォルダではありません。',
          'The place comments are kept is not a folder.',
        ),
      );
  }
  return path.join(directory, `${parts.at(-1)}.json`);
}

/** The file's raw object and its comments; a missing file has none. `root` is its vault's. */
async function readFile(
  filename: string,
  root: string,
): Promise<{ raw: NoteComments; exists: boolean }> {
  const shown = shownIn(root, filename);
  const stat = await fs.lstat(filename).catch((error) => {
    if (!isMissing(error)) throw error;
  });
  if (!stat) return { raw: { comments: [] }, exists: false };
  if (!stat.isFile() || stat.isSymbolicLink())
    throw unreadable(shown, t('通常のファイルではありません', 'It is not an ordinary file'));
  if (stat.size > commentsFileLimit)
    throw unreadable(shown, t('1 MiB を超えています', 'It is larger than 1 MiB'));
  const text = await fs.readFile(filename, 'utf8');
  let value: unknown;
  try {
    value = parseJsonText(text);
  } catch (error) {
    throw unreadable(shown, jsonProblem(text, error), hasConflictMarkers(text));
  }
  const parsed = noteComments.safeParse(value);
  if (!parsed.success) throw unreadable(shown, issueSummary(parsed.error.issues));
  return { raw: parsed.data, exists: true };
}

/**
 * What a comments file is to hold, never more than `readFile` takes back. One that an agent
 * wrote on fewer lines may pass that by irori's line breaks alone, and goes without them.
 */
function readableText(notePath: string, comments: NoteComment[], rest: object) {
  const text = commentsText(notePath, comments, rest);
  for (const written of [text, JSON.stringify(JSON.parse(text)) + '\n'])
    if (Buffer.byteLength(written) <= commentsFileLimit) return written;
  throw Error(
    t('コメントは 1 ファイル 1 MiB までです。', 'A file takes at most 1 MiB of comments.'),
  );
}

/** The comments on a Markdown file of a vault, oldest first. */
export async function readNoteComments(
  files: FileService,
  scopeId: string,
  notePath: string,
): Promise<NoteComment[]> {
  const filename = await location(files, scopeId, notePath);
  return (await readFile(filename, files.get(scopeId).root)).raw.comments;
}

/** Adds the person's comment to the file's and returns them all. */
export async function addNoteComment(
  files: FileService,
  git: Pick<GitService, 'userEmail'>,
  scopeId: string,
  notePath: string,
  input: NewComment,
  /** Who signs it when not the person: an agent leaving a comment through the `irori` command. */
  signer?: string,
): Promise<NoteComment[]> {
  const value = newComment.parse(input);
  // Their words and quotes would go into this vault's Git, and the window shows none there.
  if (inContentsFolder(files.get(scopeId), notePath))
    throw Error(
      t(
        '接続したフォルダのファイルにはコメントできません。',
        'Files in a connected folder take no comments.',
      ),
    );
  const by =
    signer?.trim().slice(0, 200) || actorFromEmail(await git.userEmail(scopeId).catch(() => ''));
  return queue.run(async () => {
    const filename = await location(files, scopeId, notePath, { create: true });
    const { raw } = await readFile(filename, files.get(scopeId).root);
    const { note: _note, comments, ...rest } = raw;
    const comment: NoteComment = {
      id: randomBytes(6).toString('hex'),
      body: value.body.trim(),
      ...(value.quote?.trim() ? { quote: value.quote } : {}),
      ...(value.quote?.trim() && value.line ? { line: value.line } : {}),
      ...(by ? { by } : {}),
      at: new Date().toISOString(),
    };
    const next = [...comments, comment];
    if (next.length > 1000)
      throw Error(
        t('コメントは 1 ファイル 1000 件までです。', 'A file takes at most 1,000 comments.'),
      );
    await writeFileAtomic(filename, readableText(notePath, next, rest));
    return next;
  });
}

/**
 * Removes one comment. The last one gone removes the file and the folders it
 * leaves empty, so a vault without comments carries nothing for them.
 */
export async function removeNoteComment(
  files: FileService,
  scopeId: string,
  notePath: string,
  id: string,
): Promise<NoteComment[]> {
  return queue.run(async () => {
    const filename = await location(files, scopeId, notePath);
    const { raw, exists } = await readFile(filename, files.get(scopeId).root);
    if (!exists) return [];
    const { note: _note, comments, ...rest } = raw;
    const next = comments.filter((comment) => comment.id !== id);
    if (next.length === comments.length) return comments;
    if (next.length || Object.keys(rest).length)
      await writeFileAtomic(filename, readableText(notePath, next, rest));
    else {
      await fs.rm(filename);
      await pruneFolders(files.get(scopeId).root, path.dirname(filename));
    }
    return next;
  });
}

/**
 * Carries the comments on the files of a renamed layer folder to their new paths
 * (ADR 024), or of the entries a move to or from the vault's root took (ADR 035),
 * one file at a time as a note move does. Returns the files whose comments
 * stayed behind: their file is gone, or a comments file is already there.
 */
export async function moveFolderComments(
  files: FileService,
  scopeId: string,
  move: LayerMove,
  /** The vault the files moved into, when another (ADR 038). */
  toScopeId = scopeId,
): Promise<string[]> {
  const top = path.join(files.get(scopeId).root, '.irori', 'comments');
  const notes: string[] = [];
  const visit = async (directory: string, prefix: string) => {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error) => {
      if (!isMissing(error)) throw error;
      return [];
    });
    for (const entry of entries) {
      const p = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(path.join(directory, entry.name), p);
      else if (entry.isFile() && /\.md\.json$/i.test(entry.name)) notes.push(p.slice(0, -5));
    }
  };
  const roots = move.from ? [move.from] : (move.entries ?? []);
  for (const root of roots) {
    const stat = await fs.lstat(path.join(top, root)).catch(() => undefined);
    if (stat?.isDirectory() && !stat.isSymbolicLink()) await visit(path.join(top, root), root);
    // A page at the root keeps its comments beside the folders.
    else if (
      /\.md$/i.test(root) &&
      (await fs.lstat(path.join(top, `${root}.json`)).catch(() => undefined))?.isFile()
    )
      notes.push(root);
  }
  const kept: string[] = [];
  for (const note of notes) {
    const next = movedPath(move, note);
    if (next === undefined) continue;
    await moveNoteComments(files, scopeId, note, next, toScopeId).catch(() => kept.push(note));
  }
  return kept;
}

/** Removes empty folders from `directory` up to, not including, `.irori/comments`. */
async function pruneFolders(root: string, directory: string) {
  const top = path.join(root, '.irori', 'comments');
  while (directory !== top && directory.startsWith(top + path.sep)) {
    try {
      await fs.rmdir(directory);
    } catch {
      return;
    }
    directory = path.dirname(directory);
  }
}

/**
 * Carries a moved note's comments to its new path. A note without comments has
 * nothing to carry; a comments file already at the destination is left alone.
 * Comments that cannot be written there whole stay where they were.
 */
export async function moveNoteComments(
  files: FileService,
  scopeId: string,
  from: string,
  to: string,
  /** The vault the note moved into, when another (ADR 038). */
  toScopeId = scopeId,
) {
  return queue.run(async () => {
    const source = await location(files, scopeId, from, { present: false });
    const { raw, exists } = await readFile(source, files.get(scopeId).root);
    if (!exists) return;
    const { note: _note, comments, ...rest } = raw;
    const text = readableText(to, comments, rest);
    const destination = await location(files, toScopeId, to, { create: true });
    await writeExclusive(destination, text).catch(async (error) => {
      await pruneFolders(files.get(toScopeId).root, path.dirname(destination));
      throw error;
    });
    await fs.rm(source);
    await pruneFolders(files.get(scopeId).root, path.dirname(source));
  });
}

/** Where a deleted note's comments wait for it, beside where they were. */
const keptFor = (filename: string, trashId: string) =>
  filename.replace(/\.json$/, `.deleted-${trashId}.json`);

/**
 * Sets a deleted note's comments aside under the deleted note's id. They stay in
 * `.irori/comments/` and return with the note if it is restored (ADR 018), but a
 * new note made at its path starts without them.
 */
export async function keepDeletedComments(
  files: FileService,
  scopeId: string,
  notePath: string,
  trashId: string,
) {
  return queue.run(async () => {
    const filename = await location(files, scopeId, notePath, { present: false });
    const stat = await fs.lstat(filename).catch(() => undefined);
    if (!stat?.isFile()) return;
    await fs.rename(filename, keptFor(filename, trashId));
  });
}

/**
 * Brings a restored note's comments back to its path. False when they could not
 * come back because the path took comments of its own meanwhile.
 */
export async function restoreDeletedComments(
  files: FileService,
  scopeId: string,
  notePath: string,
  trashId: string,
) {
  return queue.run(async () => {
    const filename = await location(files, scopeId, notePath, { present: false });
    const kept = keptFor(filename, trashId);
    const stat = await fs.lstat(kept).catch(() => undefined);
    if (!stat?.isFile()) return true;
    if (await fs.lstat(filename).then(Boolean, () => false)) return false;
    await fs.rename(kept, filename);
    return true;
  });
}

/**
 * How many comments a vault holds and on how many files, for the words before
 * an agent's instruction. Files that cannot be read are not counted; the walk
 * stops after `limit` files.
 */
export async function commentsCount(files: FileService, scopeId: string, limit = 2000) {
  const top = path.join(files.get(scopeId).root, '.irori', 'comments');
  let comments = 0;
  let commented = 0;
  let seen = 0;
  async function walk(directory: string) {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (seen >= limit) return;
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(filename);
      else if (entry.isFile() && /\.md\.json$/i.test(entry.name)) {
        seen++;
        const count = await readFile(filename, files.get(scopeId).root).then(
          ({ raw }) => raw.comments.length,
          () => 0,
        );
        if (count) {
          comments += count;
          commented++;
        }
      }
    }
  }
  const stat = await fs.lstat(top).catch(() => undefined);
  if (stat?.isDirectory() && !stat.isSymbolicLink()) await walk(top);
  return { comments, files: commented };
}

/** Removes one comment an agent names by id, refusing an id the file does not hold. */
export async function resolveNoteComment(
  files: FileService,
  scopeId: string,
  notePath: string,
  id: string,
): Promise<NoteComment[]> {
  const before = await readNoteComments(files, scopeId, notePath);
  if (!before.some((comment) => comment.id === id))
    throw Error(`${notePath} has no comment ${id}.`);
  return removeNoteComment(files, scopeId, notePath, id);
}
