import { promises as fs } from 'node:fs';
import path from 'node:path';
import { owner } from '../domain/scopes';
import type { Document } from '../domain/types';
import type { FileService } from './files';
import { isMissing } from './local-json';

/** The most entries looked through for a note that is gone. */
const searchLimit = 100_000;

/**
 * The notes the windows read, so that one another program moves is found at its new place:
 * its path alone only says that nothing is there.
 */
export function movedNotes(files: FileService) {
  // Which file a path held when it was last read, and when that was.
  const seen = new Map<string, { file?: string; at: number }>();
  const read = async (id: string, rel: string) => {
    const at = Date.now();
    const key = `${id}/${rel}`;
    try {
      const doc = await files.read(id, rel);
      if (!doc.cloud) {
        const filename = await files.resolve(id, rel).catch(() => undefined);
        seen.set(key, { at, file: filename && (await stat(filename))?.file });
      }
      return doc;
    } catch (error) {
      if (!seen.has(key)) seen.set(key, { at });
      throw error;
    }
  };
  /**
   * The one file of the vault that holds the version `hash` of a note and did not before: the
   * note's own file at another place, or, where that is nowhere, one made since, as by a copy
   * or a Git checkout. Connected folders are left out: one may be too large to look through.
   */
  const movedTo = async (id: string, rel: string, hash: string) => {
    const space = files.get(id);
    const known = seen.get(`${id}/${rel}`);
    if (!known) return;
    const spaces = files.list();
    // What a program deletes into a hidden folder is not a note that moved there.
    const parts = rel.split('/');
    const hidden = (name: string) => name.startsWith('.') && !parts.includes(name);
    const moved: string[] = [];
    const made: string[] = [];
    let left = searchLimit;
    const look = async (folder: string): Promise<void> => {
      const entries = await fs
        .readdir(path.join(space.root, folder), { withFileTypes: true })
        .catch(() => []);
      left -= entries.length;
      if (left < 0) return;
      const at = (name: string) => (folder ? `${folder}/${name}` : name);
      await Promise.all(
        entries.map(async (entry) => {
          if (!entry.isFile()) return;
          const found = await stat(path.join(space.root, at(entry.name)));
          if (!found) return;
          if (found.file && found.file === known.file) moved.push(at(entry.name));
          else if (found.made > known.at && path.extname(entry.name) === path.extname(rel))
            made.push(at(entry.name));
        }),
      );
      for (const entry of entries)
        if (
          entry.isDirectory() &&
          entry.name !== 'node_modules' &&
          !hidden(entry.name) &&
          !space.contents.includes(at(entry.name)) &&
          owner(spaces, path.join(space.root, at(entry.name)))?.scopeId === id
        )
          await look(at(entry.name));
    };
    await look('');
    if (left < 0) return;
    const same: string[] = [];
    // The note's own file, changed as it moved, is still not another one with its old text.
    for (const candidate of moved.length ? moved : made) {
      const doc = await files.read(id, candidate).catch(() => undefined);
      if (doc?.hash !== hash || doc.readOnly || doc.viewer) continue;
      // Every empty note has the same text.
      if (moved.length || doc.text.trim()) same.push(candidate);
    }
    return same.length === 1 ? same[0] : undefined;
  };
  return {
    read,
    async find(id: string, rel: string, hash: string): Promise<Document> {
      try {
        return await read(id, rel);
      } catch (error) {
        // A vault's folder that is gone itself says nothing of its notes.
        if (!isMissing(error) || !(await stat(files.get(id).root))) throw error;
      }
      const moved = hash && (await movedTo(id, rel, hash));
      if (moved) return read(id, moved);
      const draft = await files.readDraft({ scopeId: id, path: rel });
      return { scopeId: id, path: rel, text: '', hash: '', ...(draft && { draft }) };
    },
    async lost(id: string) {
      if (!(await stat(files.get(id).root))) return [];
      const lost: string[] = [];
      for (const rel of await files.draftedFiles(id))
        if (await files.resolve(id, rel).then(() => false, isMissing)) lost.push(rel);
      return lost;
    },
  };
}

/**
 * What tells a file from others wherever it lies, unless it has several names, and when it was
 * made: the number of a deleted file is given to a new one.
 */
async function stat(filename: string) {
  const found = await fs.stat(filename, { bigint: true }).catch(() => undefined);
  return (
    found && {
      file: found.nlink === 1n ? [found.dev, found.ino, found.birthtimeNs].join() : undefined,
      // Some file systems keep no time of birth.
      made: Number(found.birthtimeMs || found.ctimeMs),
    }
  );
}
