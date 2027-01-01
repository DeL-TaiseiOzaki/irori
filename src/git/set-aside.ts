import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { hash } from '../host/files';
import {
  ifPresent,
  isMissing,
  readLocalJson,
  replaceFile,
  writeLocalJson,
} from '../host/local-json';
import { within } from '../domain/scopes';

/**
 * irori's own folder in a vault's `.git`, beside Git's `modules`. The folder of a submodule the
 * checked-out branch does not have waits here, whole, for a branch that has it (ADR 088 D8):
 * `<folder>-<id>` holds it, and `<folder>-<id>.json` says what it is.
 */
const place = 'irori-set-aside';
const record = z.object({
  /** The submodule as `.gitmodules` named it, where it was and where it came from. */
  name: z.string().min(1),
  path: z.string().min(1),
  url: z.string(),
  /** The commit the vault recorded for it when it was set aside. */
  commit: z.string(),
});
export type LeavingSubmodule = z.infer<typeof record>;
export type SetAside = LeavingSubmodule & { folder: string };

const portable = (p: string) => p.replaceAll('\\', '/');
const present = (p: string) => ifPresent(fs.lstat(p)).then((found) => !!found);

/** What waits in the vault whose Git directory this is. */
export async function setAsides(gitDirectory: string): Promise<SetAside[]> {
  const found: SetAside[] = [];
  const root = path.join(gitDirectory, place);
  for (const file of (await ifPresent(fs.readdir(root))) ?? []) {
    if (!file.endsWith('.json')) continue;
    const folder = path.join(root, file.slice(0, -'.json'.length));
    const read = record.safeParse(
      await readLocalJson(path.join(root, file), undefined).catch(() => undefined),
    );
    // A record without its folder is what a move that was cut off left.
    if (read.success && (await present(folder))) found.push({ ...read.data, folder });
  }
  return found;
}

/** The place for a submodule's folder is taken by an earlier one. */
export class PlaceTaken extends Error {
  constructor(readonly folder: string) {
    super('The place is taken');
  }
}

/**
 * Moves a submodule's folder out of the vault's tree, as it is and with everything in it. An
 * empty folder stays in its place, as for a submodule not fetched: to Git nothing has changed.
 */
export async function setAside(root: string, gitDirectory: string, submodule: LeavingSubmodule) {
  const base = [...path.posix.basename(submodule.path)].slice(0, 40).join('');
  const folder = path.join(gitDirectory, place, `${base}-${hash(submodule.name).slice(0, 12)}`);
  const earlier = (await setAsides(gitDirectory)).find((held) => held.name === submodule.name);
  if (earlier) throw new PlaceTaken(earlier.folder);
  if (await present(folder)) throw new PlaceTaken(folder);
  const from = path.join(root, submodule.path);
  await writeLocalJson(`${folder}.json`, submodule);
  try {
    await replaceFile(from, folder);
  } catch (error) {
    await fs.rm(`${folder}.json`, { force: true }).catch(() => {});
    throw error;
  }
  await fs.mkdir(from).catch(() => {});
}

/** Moves a folder set aside to `at` in the vault. Only an empty folder there gives way. */
export async function putBack(root: string, aside: SetAside, at: string) {
  const to = path.join(root, at);
  await fs.mkdir(path.dirname(to), { recursive: true });
  const stood = await fs.rmdir(to).then(
    () => true,
    (error) => {
      if (isMissing(error)) return false;
      throw error;
    },
  );
  try {
    await replaceFile(aside.folder, to);
  } catch (error) {
    if (stood) await fs.mkdir(to).catch(() => {});
    throw error;
  }
  await fs.rm(`${aside.folder}.json`, { force: true }).catch(() => {});
}

/** The repository a submodule's folder leads to. `was` is where the folder stood then. */
export async function repositoryOf(folder: string, was: string) {
  const link = path.join(folder, '.git');
  if ((await fs.lstat(link)).isDirectory()) return link;
  const to = /^gitdir: (.+?)\r?\n?$/.exec(await fs.readFile(link, 'utf8'))?.[1];
  if (!to) throw Error('The link to the repository cannot be read');
  return path.resolve(was, to);
}

/**
 * After a submodule's files went from `was` to `root`, leads them and the repository Git keeps
 * for them in the vault's `.git` to each other again, and those of the submodules inside it.
 */
export async function relink(
  git: (args: string[]) => Promise<string>,
  was: string,
  root: string,
): Promise<void> {
  const link = path.join(root, '.git');
  const repository = await repositoryOf(root, was);
  // A repository that is in the folder itself came along with it.
  if (repository === link) return;
  // Written in place: Git hides the file on Windows, where a hidden one cannot be made anew.
  const file = await fs.open(link, 'r+');
  try {
    await file.truncate(0);
    await file.writeFile(`gitdir: ${portable(path.relative(root, repository))}\n`);
  } finally {
    await file.close();
  }
  await git([
    'config',
    '--file',
    path.join(repository, 'config'),
    'core.worktree',
    portable(path.relative(repository, root)),
  ]);
  for (const inner of await repositories(path.join(repository, 'modules'))) {
    const tree = await git([
      'config',
      '--file',
      path.join(inner, 'config'),
      '--get',
      'core.worktree',
    ]);
    const before = path.resolve(inner, tree.replace(/\r?\n$/, ''));
    const after = path.join(root, path.relative(was, before));
    if (within(was, before) && (await present(path.join(after, '.git'))))
      await relink(git, before, after);
  }
}

/** The repositories Git keeps below its `modules`, whose names may hold slashes. */
async function repositories(folder: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of (await ifPresent(fs.readdir(folder, { withFileTypes: true }))) ?? []) {
    if (!entry.isDirectory()) continue;
    const inner = path.join(folder, entry.name);
    if (await present(path.join(inner, 'HEAD'))) found.push(inner);
    else found.push(...(await repositories(inner)));
  }
  return found;
}
