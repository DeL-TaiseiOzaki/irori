import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SerialQueue } from './serial-queue';
import { GitMissingError, GitProcess } from '../git/process';
import { entryName, isMissing, readableEntries, readRecord, writeLocalJson } from './local-json';
import type { FileService } from './files';
import type { VaultGroup, WorkspaceProfile, RepositoryInfo } from '../domain/types';
import { normalizeGroups } from '../domain/vault-groups';
import { githubRepository } from '../domain/git';
import { t } from '../domain/i18n';
const group = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  scopeIds: z.array(z.uuid()).max(100),
  open: z.boolean(),
});
export const workspaceProfile = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  scopeIds: z.array(z.uuid()).max(100),
  groups: z.array(group).max(100).optional(),
  made: z.object({ scopeId: z.uuid(), name: z.string().max(120) }).optional(),
});

export class WorkspaceService {
  private queue = new SerialQueue();
  /** Whether a vault that is not on this device is one on an SSH host (ADR 061). */
  elsewhere: (scopeId: string) => boolean = () => false;
  /** Told of a workspace that is gone, so that nothing of it goes on by itself. */
  removed?: (id: string) => Promise<void>;
  constructor(private files: FileService) {}
  async list(): Promise<WorkspaceProfile[]> {
    // A workspace this version cannot read is left out and the file set aside with it;
    // the others stay on the start screen.
    return readRecord(path.join(this.files.dataDir, 'workspaces.json'), [], (value) =>
      readableEntries(value, workspaceProfile, entryName),
    );
  }
  save(name: string, scopeIds: string[], id?: string, forVault?: boolean) {
    return this.queue.run(async () => this.write(await this.list(), name, scopeIds, id, forVault));
  }
  /**
   * Saves a workspace from the one saved at this moment, so two changes made at
   * once both stay: `change` gets the workspace with that id (or, without one, that
   * name), or undefined when there is none, and returns its vaults, or undefined
   * to leave it as it is.
   */
  update(
    ref: { id?: string; name: string },
    change: (current?: WorkspaceProfile) => string[] | undefined,
  ): Promise<{ before?: WorkspaceProfile; saved?: WorkspaceProfile }> {
    return this.queue.run(async () => {
      const all = await this.list();
      const before = all.find((item) => (ref.id ? item.id === ref.id : item.name === ref.name));
      const scopeIds = change(before);
      if (!scopeIds) return { before };
      return {
        before,
        saved: await this.write(all, before?.name ?? ref.name, scopeIds, before?.id),
      };
    });
  }
  private async write(
    current: WorkspaceProfile[],
    name: string,
    scopeIds: string[],
    id?: string,
    forVault?: boolean,
  ) {
    scopeIds = [...new Set(scopeIds)];
    if (id && !current.some((item) => item.id === id))
      throw Error(t('ワークスペースが見つかりません。', 'Unknown workspace'));
    const previous = current.find((item) => item.id === id);
    // Editing a name must not discard temporarily unavailable repositories.
    scopeIds.forEach((scopeId) => {
      if (!previous?.scopeIds.includes(scopeId) && !this.elsewhere(scopeId))
        this.files.get(scopeId);
    });
    // Groups follow the vaults that stay; one left empty goes.
    const groups = normalizeGroups(previous?.groups ?? [], scopeIds);
    const value = workspaceProfile.parse({
      id: id ?? randomUUID(),
      name,
      scopeIds,
      ...(groups.length && { groups }),
      ...(previous?.made && { made: previous.made }),
    });
    if (forVault && !id && value.scopeIds.length === 1)
      value.made = { scopeId: value.scopeIds[0], name: value.name };
    if (current.some((item) => item.id !== id && item.name === value.name))
      throw Error(
        t('同じ名前のワークスペースがあります。', 'A workspace with the same name exists.'),
      );
    // An edited workspace keeps its place in the list; a new one goes last.
    await writeLocalJson(
      path.join(this.files.dataDir, 'workspaces.json'),
      id ? current.map((item) => (item.id === id ? value : item)) : [...current, value],
    );
    return value;
  }
  saveGroups(id: string, groups: VaultGroup[]) {
    return this.queue.run(async () => {
      const current = await this.list();
      const previous = current.find((item) => item.id === id);
      if (!previous) throw Error(t('ワークスペースが見つかりません。', 'Unknown workspace'));
      const kept = normalizeGroups(z.array(group).max(100).parse(groups), previous.scopeIds);
      const { name, scopeIds, made } = previous;
      const value = workspaceProfile.parse({
        id,
        name,
        scopeIds,
        ...(kept.length && { groups: kept }),
        ...(made && { made }),
      });
      await writeLocalJson(
        path.join(this.files.dataDir, 'workspaces.json'),
        current.map((item) => (item.id === id ? value : item)),
      );
      return value;
    });
  }
  /**
   * Takes a removed vault out of every workspace and its groups. A workspace that adding
   * it made, still holding only it under its first name, goes too (ADR 107).
   */
  forget(scopeId: string) {
    return this.queue.run(async () => {
      const current = await this.list();
      if (!current.some((item) => item.scopeIds.includes(scopeId))) return;
      const madeForIt = (item: WorkspaceProfile) =>
        item.made?.scopeId === scopeId &&
        item.made.name === item.name &&
        item.scopeIds.every((id) => id === scopeId);
      await writeLocalJson(
        path.join(this.files.dataDir, 'workspaces.json'),
        current
          .filter((item) => !madeForIt(item))
          .map((item) => {
            if (!item.scopeIds.includes(scopeId)) return item;
            const { groups: previous = [], ...rest } = item;
            const scopeIds = item.scopeIds.filter((id) => id !== scopeId);
            const groups = normalizeGroups(previous, scopeIds);
            return workspaceProfile.parse({ ...rest, scopeIds, ...(groups.length && { groups }) });
          }),
      );
    });
  }
  /**
   * Takes in workspaces saved on another device (ADR 026). A workspace this
   * device has under the same id keeps its own vaults beside the saved ones;
   * a different workspace with the same name keeps its name and the saved one
   * gets a numbered name. Vaults not on this device stay as unavailable.
   * Returns how many workspaces were added or changed.
   */
  adopt(saved: WorkspaceProfile[]) {
    return this.queue.run(async () => {
      const current = await this.list();
      let changed = 0;
      for (const incoming of saved) {
        const index = current.findIndex((item) => item.id === incoming.id);
        const previous = current[index];
        const scopeIds = [...new Set([...incoming.scopeIds, ...(previous?.scopeIds ?? [])])].slice(
          0,
          100,
        );
        const groups = normalizeGroups(
          [...(incoming.groups ?? []), ...(previous?.groups ?? [])],
          scopeIds,
        );
        let name = previous?.name ?? incoming.name;
        const taken = (candidate: string) =>
          current.some((item) => item.id !== incoming.id && item.name === candidate);
        for (let n = 2; taken(name); n++) name = `${incoming.name.slice(0, 110)} (${n})`;
        const value = workspaceProfile.parse({
          id: incoming.id,
          name,
          scopeIds,
          ...(groups.length && { groups }),
          ...((previous ?? incoming).made && { made: (previous ?? incoming).made }),
        });
        if (JSON.stringify(value) === JSON.stringify(previous)) continue;
        if (previous) current[index] = value;
        else current.push(value);
        changed++;
      }
      if (changed) await writeLocalJson(path.join(this.files.dataDir, 'workspaces.json'), current);
      return changed;
    });
  }
  remove(id: string) {
    return this.queue.run(async () => {
      const current = await this.list();
      if (!current.some((item) => item.id === id))
        throw Error(t('ワークスペースが見つかりません。', 'Unknown workspace'));
      await writeLocalJson(
        path.join(this.files.dataDir, 'workspaces.json'),
        current.filter((item) => item.id !== id),
      );
      await this.removed?.(id);
    });
  }
}

/** A folder as the person reads it: their home folder as `~`. */
export function homeShortened(folder: string, home = os.homedir()) {
  return folder === home || folder.startsWith(home + path.sep)
    ? `~${folder.slice(home.length)}`
    : folder;
}

export async function inspectRepository(
  root: string,
  runner = new GitProcess(),
): Promise<RepositoryInfo> {
  const git = async (cwd: string, args: string[]) =>
    (await runner.run(cwd, args, { inspection: true })).trimEnd();
  try {
    root = await fs.realpath(root);
    if (!(await fs.stat(root)).isDirectory())
      throw Error(t('フォルダを選択してください。', 'Choose a folder.'));
    let gitRoot: string;
    try {
      gitRoot = await git(root, ['rev-parse', '--show-toplevel']);
    } catch (error) {
      // Without Git installed every folder opens as an ordinary one; Git's features wait for it.
      if (error instanceof GitMissingError)
        return {
          root,
          kind: 'folder',
          detail: t(
            'Git が見つからないため、Git を使わずに開きます。',
            'Git was not found, so this opens without Git.',
          ),
        };
      // Distinguish ordinary folders from a broken/untrusted checkout or a Git that cannot start.
      try {
        await git(root, ['--version']);
      } catch {
        return {
          root,
          kind: 'unavailable',
          detail: t('Git を起動できません。', 'Could not start Git.'),
        };
      }
      try {
        await fs.lstat(path.join(root, '.git'));
        return {
          root,
          kind: 'unavailable',
          detail: t('このGitリポジトリを確認できません。', 'Could not check this Git repository.'),
        };
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
      return {
        root,
        kind: 'folder',
        detail: t('通常のフォルダです。', 'An ordinary folder.'),
      };
    }
    gitRoot = await fs.realpath(gitRoot);
    if (root !== gitRoot) {
      const repository = homeShortened(gitRoot);
      return {
        root: gitRoot,
        kind: 'unavailable',
        detail: t(
          `このフォルダは Git リポジトリ ${repository} の中にあるため、このままでは vault にできません。リポジトリのフォルダ（${repository}）を vault として開くか、ノートをリポジトリの外のフォルダへ移してから開いてください。`,
          `This folder is inside the Git repository ${repository}, so it cannot be a vault as it is. Open the repository's folder (${repository}) as the vault, or move the notes to a folder outside the repository and open that.`,
        ),
      };
    }
    const [remote, branch, changes] = await Promise.all([
      git(root, ['config', '--get', 'remote.origin.url']).catch(() => ''),
      git(root, ['symbolic-ref', '--short', 'HEAD']).catch(() => 'detached HEAD'),
      git(root, [
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=normal',
        '--ignore-submodules=all',
      ]),
    ]);
    const repository = githubRepository(remote);
    return { root, kind: repository ? 'github' : 'git', repository, branch, changed: !!changes };
  } catch {
    return {
      root,
      kind: 'unavailable',
      detail: t(
        'フォルダまたはGit情報を確認できません。',
        'Could not read the folder or its Git information.',
      ),
    };
  } finally {
    await runner.close();
  }
}
