import path from 'node:path';
import { lstat } from 'node:fs/promises';
import { t } from '../domain/i18n';
import { classify, keepsResult } from '../domain/scopes';
import { brokenLinks } from '../domain/vault-move';
import type { NoteRef } from '../domain/note-operations';
import type { ResultPlace } from '../domain/task';
import type { EntryMove } from '../domain/types';
import type { KnowledgeStore } from '../knowledge/store';
import type { AuthorshipStore } from '../knowledge/authorship';
import type { CloudService } from '../cloud/service';
import type { FileService } from './files';
import type { SearchService } from './search';
import { relink } from './relink';
import { carryMove } from './layer-folders';
import {
  keepDeletedComments,
  moveFolderComments,
  moveNoteComments,
  restoreDeletedComments,
} from './comments';

/** What edits a vault's knowledge and Schema, on the person's device or on the vault's SSH host. */
export interface KnowledgeEditServices {
  files: FileService;
  search: SearchService;
  knowledge: KnowledgeStore;
  authorship: AuthorshipStore;
  cloud: CloudService;
  /** Moves a file or folder that is not a note to the trash of the machine the vault is on. */
  trash(filename: string): Promise<void>;
}

/** The folder and the name a result is saved under. */
export const resultName = ({ path: file }: ResultPlace) => {
  const directory = path.posix.dirname(file);
  return { directory: directory === '.' ? '' : directory, name: path.posix.basename(file) };
};
/** Makes the folders of `directory` that are not there, outermost first. */
export async function makeFolders(
  directory: string,
  {
    there,
    make,
  }: {
    /** Settles when the folder is there. */
    there: (folder: string) => Promise<unknown>;
    make: (parent: string, name: string) => Promise<unknown>;
  },
) {
  const parts = directory ? directory.split('/') : [];
  let known = parts.length;
  const isThere = (folder: string) =>
    there(folder).then(
      () => true,
      () => false,
    );
  while (known > 0 && !(await isThere(parts.slice(0, known).join('/')))) known--;
  for (; known < parts.length; known++) await make(parts.slice(0, known).join('/'), parts[known]);
}

/**
 * The edits of knowledge and the Schema that carry what names a file with it:
 * material IDs, comments, the record of human-written lines and links. The main
 * process and a vault host (ADR 085, 086) make them the same way; each wraps them in
 * its own guards.
 */
export function knowledgeEdits({
  files,
  search,
  knowledge,
  authorship,
  cloud,
  trash,
}: KnowledgeEditServices) {
  /**
   * Moves a note and carries what names it: material IDs, comments, the record of
   * human-written lines and, with `links`, the links into it.
   */
  async function moveNoteCarrying(ref: NoteRef, destination: string, links: boolean) {
    const source = await knowledge.capture(ref);
    if (source.hash !== ref.hash)
      throw Error(t('ノートが変更されています。', 'The note has changed.'));
    const next = await files.moveNote(ref, destination, links);
    if (next.path === ref.path) return next;
    // The record is rebound to the bytes as moved, before any link is rewritten.
    let notice = await knowledge.rebind(source, { scopeId: next.scopeId, path: next.path }).then(
      () => undefined,
      () =>
        t(
          'ノートは移動しましたが、資料 ID を再接続できませんでした。',
          'The note moved, but its material IDs could not be reconnected.',
        ),
    );
    const addNotice = (more: string) => {
      notice = [notice, more].filter(Boolean).join(' ');
    };
    try {
      await moveNoteComments(files, ref.scopeId, ref.path, next.path);
    } catch {
      addNotice(
        t(
          'ノートは移動しましたが、コメントを移せませんでした。',
          'The note moved, but its comments could not be moved with it.',
        ),
      );
    }
    try {
      await authorship.carry(ref, next, next.text);
    } catch {
      addNotice(
        t(
          'ノートは移動しましたが、人が書いた行の記録を引き継げませんでした。',
          'The note moved, but the record of human-written lines could not be carried over.',
        ),
      );
    }
    if (!links) return { ...next, notice };
    const update = await relink(files, search, next, ref.path, async (before, after) => {
      try {
        await authorship.carry(before, after, before.text, after.text);
      } catch {
        addNotice(
          t(
            `${after.path} のリンクは更新しましたが、人が書いた行の記録を引き継げませんでした。`,
            `Links in ${after.path} were updated, but the record of human-written lines could not be carried over.`,
          ),
        );
      }
    });
    return { ...update.doc, notice, links: update.links };
  }
  /** Whether a path of knowledge is a Markdown note: a file whose name ends in `.md`. */
  async function isNote(scopeId: string, rel: string) {
    if (!/\.md$/i.test(rel)) return false;
    return (await lstat(await files.resolve(scopeId, rel))).isFile();
  }
  /**
   * Moves a file or folder within knowledge, as the explorer does. A note that
   * stays a note moves as one (`moveNoteCarrying`); anything else moves as it
   * is, and what names its paths follows it (`carryMove`).
   */
  async function moveKnowledgeEntry(scopeId: string, from: string, to: string): Promise<EntryMove> {
    if (/\.md$/i.test(to) && (await isNote(scopeId, from))) {
      const doc = await files.read(scopeId, from);
      const moved = await moveNoteCarrying({ scopeId, path: from, hash: doc.hash }, to, true);
      return {
        entry: {
          path: moved.path,
          name: path.posix.basename(moved.path),
          directory: false,
          layer: 'Knowledge_Base',
          note: true,
        },
        notice: 'notice' in moved ? moved.notice : undefined,
        links: 'links' in moved ? moved.links : undefined,
      };
    }
    const { entry, files: moved } = await files.moveEntry(scopeId, from, to);
    if (from === to) return { entry };
    const carried = await carryMove({ files, knowledge, authorship }, scopeId, { from, to }, moved);
    return {
      entry,
      links: { self: 0, ...carried.links, incomplete: false },
      ...(carried.notices.length ? { notice: carried.notices.join(' ') } : {}),
    };
  }
  /**
   * The links a move of `rel` into another vault would break (ADR 038), from
   * the vault's Markdown in knowledge; `incomplete` past 5,000 notes.
   */
  async function vaultMoveLinks(scopeId: string, rel: string) {
    const notes: { path: string; text: string }[] = [];
    const folders = [''];
    let incomplete = false;
    for (let at = 0; at < folders.length && !incomplete; at++)
      for (const entry of await files.entries(scopeId, folders[at], false)) {
        if (entry.blocked || entry.layer !== 'Knowledge_Base') continue;
        if (entry.directory) folders.push(entry.path);
        else if (entry.note) {
          if (notes.length >= 5000) {
            incomplete = true;
            break;
          }
          const doc = await files.read(scopeId, entry.path).catch(() => undefined);
          if (doc && !doc.viewer) notes.push({ path: entry.path, text: doc.text });
        }
      }
    return { links: brokenLinks(notes, rel), incomplete };
  }
  /** Moves a file or folder of knowledge into another vault's, with its comments (ADR 038). */
  async function moveToVault(scopeId: string, from: string, toScopeId: string, directory: string) {
    const { entry } = await files.moveAcross(scopeId, from, toScopeId, directory, trash);
    const kept = await moveFolderComments(
      files,
      scopeId,
      { from, to: entry.path },
      toScopeId,
    ).catch(() => [from]);
    return {
      entry,
      ...(kept.length && {
        notice: t(
          `${kept.length} 件のファイルのコメントを移せませんでした。`,
          `Comments on ${kept.length} files could not be moved.`,
        ),
      }),
    };
  }
  /**
   * Copies a file or folder of knowledge or contents into a folder of either, in
   * this vault or another; it only adds, so it does not wait for runs.
   */
  async function copyEntry(scopeId: string, from: string, toScopeId: string, directory: string) {
    const source = await files.copySource(scopeId, from);
    const name = path.posix.basename(from);
    if (classify(files.get(toScopeId), directory) === 'contents')
      return cloud.copyEntry(toScopeId, directory, source, name);
    const knowledge = classify(files.get(scopeId), from) === 'Knowledge_Base';
    return files.copyEntry(
      toScopeId,
      directory,
      source,
      name,
      knowledge ? { scopeId, path: from } : undefined,
    );
  }
  /**
   * Saves a file or folder of a Sandbox at `to`, a place in knowledge or contents, under the
   * first free name there. Folders on the way that are not there are made.
   */
  async function saveResult(source: string, to: ResultPlace): Promise<ResultPlace> {
    const { scopeId } = to;
    const { directory, name } = resultName(to);
    const connected = await cloud.changeable(scopeId);
    if (!keepsResult(files.get(scopeId), to.path, connected))
      throw Error(
        t(
          'Contents では、接続した書き込めるフォルダの中を指定してください。',
          'In Contents, choose a place inside a connected folder that can be changed.',
        ),
      );
    const into = (folder: string) =>
      classify(files.get(scopeId), folder) === 'contents' ? cloud : files;
    await makeFolders(directory, {
      there: (folder) => files.entries(scopeId, folder),
      make: (parent, name) => into(parent).createEntry(scopeId, parent, { kind: 'folder', name }),
    });
    const entry = await into(directory).copyEntry(scopeId, directory, source, name);
    return { scopeId, path: entry.path };
  }
  /**
   * Deletes a note to irori's deleted notes. Its comments wait under the deleted
   * note's id (ADR 018), so a new note made at its path starts without them.
   */
  async function trashNote(ref: NoteRef) {
    const trashed = await files.trashNote(ref);
    await keepDeletedComments(files, ref.scopeId, ref.path, trashed.id).catch(() => undefined);
    return trashed;
  }
  /** Restores a deleted note with its comments, unless its path took comments meanwhile. */
  async function restoreNote(scopeId: string, trashId: string) {
    const doc = await files.restoreNote(scopeId, trashId);
    if (await restoreDeletedComments(files, scopeId, doc.path, trashId).catch(() => false))
      return doc;
    const notice = t(
      'ノートは復元しましたが、そのノートのコメントは戻せませんでした。同じ場所にほかのコメントがあります。',
      'The note was restored, but its comments could not come back: there are other comments in their place.',
    );
    return { ...doc, notice: doc.notice ? `${doc.notice} ${notice}` : notice };
  }
  /** Deletes a file or folder of knowledge: a note to irori's deleted notes, the rest to the trash. */
  async function trashKnowledgeEntry(scopeId: string, target: string) {
    if (await isNote(scopeId, target)) {
      const doc = await files.read(scopeId, target);
      await trashNote({ scopeId, path: target, hash: doc.hash });
    } else await files.trashEntry(scopeId, target, trash);
  }
  /** Renames a file or folder of the Schema layer; its comments and drafts follow it. */
  async function renameSchemaEntry(scopeId: string, from: string, to: string): Promise<EntryMove> {
    const { entry, files: moved } = await files.renameSchemaEntry(scopeId, from, to);
    if (from === to) return { entry };
    const carried = await carryMove({ files, authorship }, scopeId, { from, to }, moved);
    return carried.notices.length ? { entry, notice: carried.notices.join(' ') } : { entry };
  }
  /** Deletes a file or folder of the Schema layer to the trash of the vault's machine. */
  async function trashSchemaEntry(scopeId: string, target: string) {
    await files.trashSchemaEntry(scopeId, target, trash);
  }
  return {
    moveNoteCarrying,
    trashNote,
    restoreNote,
    isNote,
    moveKnowledgeEntry,
    vaultMoveLinks,
    moveToVault,
    copyEntry,
    saveResult,
    trashKnowledgeEntry,
    renameSchemaEntry,
    trashSchemaEntry,
  };
}
