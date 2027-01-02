import { promises as fs } from 'node:fs';
import path from 'node:path';
import { t } from '../domain/i18n';
import { sandboxFileLimit, type SandboxFile, type TaskSandbox } from '../domain/task';
import { copiedTree, heldDigest, type CopiedTree } from '../host/copy-across';

// The files of a task's Sandbox as the person sees and takes them (ADR 113 decision 10).
// What irori and a CLI keep there by themselves, at the top under a name that starts with
// a dot, is not the person's and is left out. Links are neither followed nor taken.

const notThere = () =>
  Error(t('Sandbox にこのファイルはありません。', 'This file is not in the Sandbox.'));

/** What a Sandbox holds, a folder before what is in it, as far as one answer names. */
export async function sandboxFiles(
  folder: string,
  limit = sandboxFileLimit,
): Promise<Pick<TaskSandbox, 'files' | 'more'>> {
  const files: SandboxFile[] = [];
  let more = false;
  const walk = async (dir: string, prefix: string) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort(
      (a, b) =>
        Number(b.isDirectory()) - Number(a.isDirectory()) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
    for (const entry of entries) {
      if (!prefix && entry.name.startsWith('.')) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;
      if (files.length >= limit) {
        more = true;
        return;
      }
      const at = path.join(dir, entry.name);
      const info = await fs.lstat(at).catch(() => undefined);
      if (!info) continue;
      files.push({
        path: prefix + entry.name,
        directory: info.isDirectory(),
        size: info.isDirectory() ? 0 : info.size,
        modifiedAt: info.mtime.toISOString(),
      });
      if (info.isDirectory()) await walk(at, `${prefix}${entry.name}/`);
    }
  };
  await walk(folder, '');
  return { files, ...(more ? { more: true as const } : {}) };
}

/** A file or folder of a Sandbox by its path inside it, reached through no link. */
export async function sandboxEntry(folder: string, file: string) {
  const parts = file.split('/');
  if (
    parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\')) ||
    parts[0].startsWith('.')
  )
    throw notThere();
  let at = folder;
  let info = await fs.lstat(at);
  for (const part of parts) {
    if (!info.isDirectory()) throw notThere();
    at = path.join(at, part);
    info = await fs.lstat(at).catch(() => {
      throw notThere();
    });
  }
  if (!info.isFile() && !info.isDirectory()) throw notThere();
  return { path: at, directory: info.isDirectory() };
}

/** How many files and folders a folder holds, links and hidden ones with them. */
async function held(folder: string): Promise<number> {
  let count = 0;
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    count++;
    if (entry.isDirectory()) count += await held(path.join(folder, entry.name));
  }
  return count;
}
const carried = (tree: CopiedTree): number =>
  tree.directory ? tree.entries.reduce((sum, item) => sum + 1 + carried(item), 0) : 0;
const hidden = (tree: CopiedTree): boolean =>
  tree.directory && tree.entries.some((item) => item.name.startsWith('.') || hidden(item));

/**
 * Removes what was taken out of a Sandbox, where it still holds what was saved (`saved`, its
 * `heldDigest`): what an agent changed or added meanwhile is nowhere else, and then all of it
 * stays. So does a folder that holds what a copy leaves behind, as a link or a hidden file.
 * The folders it was in go with it once nothing is left in them.
 */
export async function removeTaken(source: string, sandbox: string, saved: string) {
  if ((await heldDigest(source).catch(() => undefined)) !== saved) return false;
  const info = await fs.lstat(source);
  if (info.isDirectory()) {
    const tree = await copiedTree(source, path.basename(source));
    if (hidden(tree) || carried(tree) !== (await held(source))) return false;
  }
  await fs.rm(source, { recursive: true });
  for (let at = path.dirname(source); at !== sandbox; at = path.dirname(at))
    if (
      !(await fs.rmdir(at).then(
        () => true,
        () => false,
      ))
    )
      break;
  return true;
}
