import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SerialQueue } from '../host/serial-queue';
import {
  entryNameError,
  localDeclaration,
  mountNameError,
  nameKey,
  repositoryDeclaration,
} from '../domain/connections';
import { ownGitFolders } from '../git/config-approval';
import { githubCloneURL, isBranchName, repositoryFolder, type GitBranches } from '../domain/git';
import type { RepositoryGit } from './repositories';
import { ownContents, ownLayer, owner, within } from '../domain/scopes';
import {
  ifPresent,
  isMissing,
  readLocalJson,
  writeExclusive,
  writeLocalFile,
  writeLocalJson,
} from '../host/local-json';
import { draftFile, editableText, hash, readDocument } from '../host/files';
import { destinationError, namedError } from '../host/file-errors';
import { copyEntryInto, renameEntry, writeAgain, writeNewEntry } from '../host/entries';
import { replaceFrom } from '../host/put-back';
import { newNoteFilename } from '../domain/note-operations';
import type { CloudStorage } from './storage';
import type {
  AddLocalFolder,
  AddRepository,
  Attachment,
  CloudAccess,
  CloudConnection,
  CloudRoot,
  Document,
  Entry,
  FolderAttachment,
  NewEntry,
  RepositoryAttachment,
  RepositoryUpdate,
  StrayEntry,
  WorkFolder,
} from '../domain/types';
import { t } from '../domain/i18n';
import { hasLayer, noLayer } from '../domain/layers';

// Where a local connection's folder is on this device: a path names the person, and
// often their account, so it stays here and out of the vault's records.
const localBindingSchema = z.object({
  scopeId: z.uuid(),
  mountId: z.uuid(),
  root: z.string(),
  path: z.string().min(1),
});
type LocalBinding = z.infer<typeof localBindingSchema>;
/** `name` inside `directory`, where `''` is the vault's root (ADR 071). */
const inDirectory = (directory: string, name: string) =>
  directory ? `${directory}/${name}` : name;
function assertCloudPath(rel: string) {
  if (
    !rel ||
    rel.includes('\\') ||
    rel.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw Error(t('クラウドのパスが正しくありません。', 'Invalid cloud path'));
}
const leavesOwnFiles = () =>
  t(
    'その場所や名前では、vault 自身の Contents のファイルではなくなります。',
    "That place or name would take it out of the vault's own Contents files.",
  );
const connectionFolderError = () =>
  Error(
    t(
      '接続フォルダ自体はここでは変更できません。',
      'The connection folder itself cannot be changed here.',
    ),
  );
/**
 * The chosen folder is not there: a drive not mounted yet, or a sync app still
 * starting. Such a connection waits for it instead of failing.
 */
class FolderMissing extends Error {}
/**
 * How long a waiting connection waits before it looks for its folder again, at
 * first and at most, and how often looking at it checks again (`nudge`).
 */
export type WaitTiming = { first: number; longest: number; nudge: number };
const waitTiming: WaitTiming = { first: 5_000, longest: 120_000, nudge: 2_000 };
type Waiting = FolderAttachment & { delay: number; tried: number; due: number };
type Mounted = {
  attachment: FolderAttachment;
  /** Where the connection appears: `contents/<name>` in its vault. */
  entry: string;
  /** Where its files are: the chosen local folder. */
  target: string;
  /** The identity of `target`, checked before each use. */
  device: number;
  inode: number;
  /** The link at `entry`, as irori made it. */
  link: { device: number; inode: number };
  /** Files may be changed: the connection allows it. */
  writable: boolean;
};
/**
 * A folder shown in contents whose files may be read and changed there: a
 * connection, or the vault's work folder (ADR 045).
 */
type Place = Pick<Mounted, 'entry' | 'target' | 'writable'>;
/** The legacy work folder alias inside the first contents folder. */
const workName = 'work';
/**
 * The folders in a vault's contents. Each is a folder on this device, often one
 * a sync app (Drive for desktop, Dropbox, Box, iCloud, OneDrive) keeps, shown at
 * `contents/<name>` through a link (ADR 019). Google Drive connections irori made
 * itself before 0.1.67 are listed as retired, to be switched to such a folder
 * (ADR 023).
 */

/**
 * A connected folder's own name as the vault keeps it (ADR 019 D3): never its path,
 * and without an email address, which a sync app's account folder carries
 * (`GoogleDrive-name@example.com`).
 */
export function folderLabel(target: string) {
  const name = path.basename(target) || target;
  const account = /^(GoogleDrive|OneDrive|Dropbox|Box)-.*@/i.exec(name);
  return account ? `${account[1]}-…` : name.replace(/[^\s@/\\]+@[^\s@/\\]+/g, '…');
}

/**
 * The link that shows a local folder in contents (ADR 019 D2): a directory symbolic
 * link, or on Windows a junction, which needs no privilege but reaches only a folder
 * on a drive of this computer. A network folder (`\\server\share\…`) takes a
 * directory symbolic link there too, which Windows makes with Developer Mode on.
 */
export const localLinkKind = (target: string, platform = process.platform) =>
  platform === 'win32' && /^[A-Za-z]:[\\/]/.test(target) ? 'junction' : 'dir';

/** Where a file is written that may be a link, also one to a file that is not there yet. */
async function linkedFile(file: string): Promise<string> {
  const there = await ifPresent(fs.realpath(file));
  if (there) return there;
  if (!(await ifPresent(fs.lstat(file)))?.isSymbolicLink()) return file;
  const folder = await fs.realpath(path.dirname(file));
  return linkedFile(path.resolve(folder, await fs.readlink(file)));
}

/**
 * Keeps a contents folder of links out of the vault's Git history on this device,
 * whatever its `.gitignore` says: a link records the folder's path on this device.
 */
async function excludeFromGit(root: string, contentsRoot: string) {
  // A linked worktree shares its repository's, and a submodule's lies in its parent's `.git`.
  const git = (await ownGitFolders(root))?.folder;
  // A `.git` can name a repository of another device: nothing is made where it was.
  if (!git || !(await fs.stat(git).catch(() => undefined))?.isDirectory()) return;
  const listed = path.join(git, 'info', 'exclude');
  // One that is a link stays a link: what it leads to is written.
  const file = await linkedFile(listed);
  const line = `/${contentsRoot}/`;
  const was = await ifPresent(fs.readFile(file));
  const before = was?.toString('utf8') ?? '';
  if (before.split(/\r?\n/).includes(line)) return;
  const added = `${before && !before.endsWith('\n') ? '\n' : ''}${line}\n`;
  if (was) return replaceFrom(file, was, Buffer.concat([was, Buffer.from(added)]));
  await fs.mkdir(path.dirname(listed), { recursive: true });
  await writeExclusive(file, added);
}

export class CloudService {
  private queue = new SerialQueue();
  private mounted = new Map<string, Mounted>();
  // Each owner's root, as last read, so writability can be answered without I/O.
  private roots = new Map<string, string>();
  /** The vaults as last looked at, for what sorts their own files into Contents (ADR 071). */
  private vaults = new Map<string, CloudRoot>();
  private states = new Map<string, { state: CloudConnection['state']; detail?: string }>();
  /** Connections waiting for their folder to appear, looked for again with a growing delay. */
  private waiting = new Map<string, Waiting>();
  private timer?: ReturnType<typeof setTimeout>;
  private stopping = false;
  /**
   * Whether a vault's folders may be linked by themselves now: no Git operation works
   * in it. A run does not stop them: it keeps the folders it was given (ADR 042 D2).
   */
  mayLink?: (scopeId: string) => boolean;
  /** A waiting or lost folder was linked again without anyone asking. */
  onLinked?: (scopeId: string) => void;
  /**
   * Asks the person whether an entry the system trash refused may be deleted for good;
   * without it, such an entry is not deleted.
   */
  confirmPermanentDelete?: (entry: {
    name: string;
    directory: boolean;
    reason: string;
  }) => Promise<boolean>;
  /** Where a vault's agents work (ADR 044), reachable by older `<contents>/work` links (ADR 045). */
  workFolder?: (scopeId: string) => Promise<WorkFolder>;
  /** Clones, updates and switches the branch of GitHub repositories in contents (ADR 046). */
  repositories?: Pick<RepositoryGit, 'clone' | 'check' | 'update' | 'branches' | 'switch'>;
  /** Repository connections being cloned or updated now, outside the queue. */
  private fetching = new Set<string>();
  // Each vault's work folder as last looked at, so writability can be answered without I/O.
  private works = new Map<string, Place | undefined>();
  constructor(
    private files: CloudStorage,
    /** Moves a local folder's file to the system trash; without it, nothing local is deleted. */
    private trash?: (filename: string) => Promise<void>,
    private timing = waitTiming,
  ) {}
  get busy() {
    return this.queue.busy;
  }
  private key(scopeId: string, mountId: string) {
    return `${scopeId}:${mountId}`;
  }
  private mutate<T>(fn: () => Promise<T>): Promise<T> {
    if (this.stopping)
      return Promise.reject(
        Error(t('クラウドサービスは終了中です。', 'The cloud service is stopping.')),
      );
    return this.queue.run(fn);
  }
  private async metadataFile(scopeId: string, name: string) {
    const space = await this.files.get(scopeId);
    const dir = await this.files.resolve(scopeId, '.irori');
    if (dir !== path.join(space.root, '.irori'))
      throw Error(
        t(
          '.irori フォルダに alias / シンボリックリンクは使えません。',
          'Cloud metadata directory must not be an alias',
        ),
      );
    const filename = path.join(dir, name);
    try {
      if ((await fs.lstat(filename)).isSymbolicLink())
        throw Error(
          t(
            'クラウド接続の記録に alias / シンボリックリンクは使えません。',
            'Cloud metadata must not be a symlink',
          ),
        );
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    return filename;
  }
  /**
   * Folders on this device and connected GitHub repositories.
   * A folder this vault waits for, or one whose link no longer checks out, is
   * looked for again first, so the screen and `irori list` show it as it now is.
   */
  async connections(scopeId: string): Promise<CloudConnection[]> {
    await this.retry((item) => item.scopeId === scopeId, true);
    return this.list(scopeId, true);
  }
  /** `relink`: a mounted folder whose link no longer checks out is linked again. Never from inside the queue. */
  private async list(scopeId: string, relink: boolean): Promise<CloudConnection[]> {
    const local = await this.localDeclarations(scopeId);
    return Promise.all(
      local.map(async (record) => {
        const key = this.key(scopeId, record.mountId);
        await this.refresh(key, relink);
        const binding = await this.localBinding(scopeId, record.mountId);
        const current = this.mounted.get(key);
        const known = this.states.get(key);
        return {
          ...record,
          // Disconnected from a folder this device no longer names: none is chosen here.
          ...(known && (binding || known.state !== 'disconnected')
            ? known
            : { state: binding ? ('disconnected' as const) : ('unconfigured' as const) }),
          ...(current ? { writable: current.writable, linked: true } : {}),
        };
      }),
    );
  }
  /**
   * Checks a mounted connection's link and folder. When they no longer check out,
   * for example because a sync app mounted its drive again and the folder got a
   * new identity, the folder is linked again (`relink`); until then, or when
   * that is not allowed now, the connection shows as lost.
   */
  private async refresh(key: string, relink: boolean) {
    const mounted = this.mounted.get(key);
    if (!mounted) return;
    try {
      await this.assertLinked(mounted);
      if (this.mounted.get(key) === mounted) this.states.set(key, { state: 'mounted' });
      return;
    } catch {
      if (this.mounted.get(key) !== mounted) return;
      this.states.set(key, {
        state: 'error',
        detail: t(
          '接続が失われました。再接続してください。',
          'The connection was lost. Connect again.',
        ),
      });
    }
    const { scopeId } = mounted.attachment;
    if (!relink || this.stopping || this.mayLink?.(scopeId) === false) return;
    const linked = await this.mutate(() => this.relink(key, mounted)).catch(() => false);
    if (linked) this.onLinked?.(scopeId);
  }
  /**
   * Links a mounted connection again to the folder its binding names now. irori's
   * own link, unchanged since irori made it, is removed first when it leads to the
   * folder as it was then rather than as it is now; anything else at `contents/<name>`
   * stays, and the connection then shows the error. A folder not there at all waits.
   */
  private async relink(key: string, mounted: Mounted) {
    if (this.mounted.get(key) !== mounted) return false;
    try {
      await this.assertLinked(mounted);
      this.states.set(key, { state: 'mounted' });
      return false;
    } catch {
      this.mounted.delete(key);
    }
    const record = mounted.attachment;
    const binding = await this.localBinding(record.scopeId, record.mountId);
    const target = binding && (await this.localTarget(binding.path).catch(() => undefined));
    if (target && target !== mounted.target) await this.unlink(record, mounted.target, mounted);
    await this.link(record).catch(() => {});
    return this.mounted.has(key);
  }
  /** Waits for a connection's folder: looks again after a delay that doubles each time, up to a limit. */
  private wait(key: string, record: FolderAttachment) {
    const before = this.waiting.get(key);
    const delay = before ? Math.min(before.delay * 2, this.timing.longest) : this.timing.first;
    const now = Date.now();
    this.waiting.set(key, { ...record, delay, tried: now, due: now + delay });
    this.states.set(key, {
      state: 'waiting',
      detail: t(
        'フォルダを待っています。ドライブや同期アプリの準備ができると自動で接続します。',
        'Waiting for the folder. It connects by itself once its drive or sync app is ready.',
      ),
    });
    this.schedule();
  }
  private stopWaiting(key: string) {
    if (this.waiting.delete(key)) this.schedule();
  }
  private schedule() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.stopping || !this.waiting.size) return;
    const due = Math.min(...[...this.waiting.values()].map((item) => item.due));
    this.timer = setTimeout(
      () => void this.retry((item) => item.due <= Date.now()),
      Math.max(0, due - Date.now()),
    );
    this.timer.unref?.();
  }
  /**
   * Looks again for the folders of the waiting connections `pick` chooses, and
   * links those that are there. Called when their delay is up and, with `nudge`,
   * when someone looks at them: the screen, `irori list` or the window coming
   * back to the front. A folder still missing is found so without the queue, so
   * waiting never makes irori busy.
   */
  async retry(pick: (item: Waiting) => boolean = () => true, nudge = false) {
    const now = Date.now();
    const keys = [...this.waiting]
      .filter(([, item]) => pick(item) && (!nudge || now - item.tried >= this.timing.nudge))
      .map(([key]) => key);
    const linked = new Set<string>();
    for (const key of keys) {
      const item = this.waiting.get(key);
      if (!item || this.stopping) break;
      if (this.mayLink?.(item.scopeId) === false) {
        // A Git operation works in the vault: looked for after it, at the same pace.
        this.waiting.set(key, { ...item, due: now + item.delay });
        continue;
      }
      const binding = await this.localBinding(item.scopeId, item.mountId).catch(() => undefined);
      const there =
        binding &&
        (await fs.stat(binding.path).then(
          (info) => info.isDirectory(),
          () => false,
        ));
      if (binding && !there) {
        if (this.waiting.get(key) === item) this.wait(key, item);
        continue;
      }
      await this.mutate(async () => {
        if (this.waiting.get(key) !== item) return;
        const record = (await this.localDeclarations(item.scopeId)).find(
          (entry) => entry.mountId === item.mountId,
        );
        if (!record || !binding) {
          // Unregistered, or its folder unchosen, since it began to wait.
          this.stopWaiting(key);
          this.states.delete(key);
          return;
        }
        await this.link(record).catch(() => {});
        if (this.mounted.has(key)) linked.add(item.scopeId);
      }).catch(() => {});
    }
    this.schedule();
    for (const scopeId of linked) this.onLinked?.(scopeId);
  }
  private async parent(
    record: Pick<Attachment, 'scopeId' | 'contentsRoot'>,
    mode: 'existing' | 'create' | 'cleanup' = 'existing',
  ) {
    const space = await this.files.get(record.scopeId);
    if (!space.contents.includes(record.contentsRoot)) {
      // A pull may have removed the root. Cleanup must leave the old path alone.
      if (mode === 'cleanup') return undefined;
      throw Error(t('contentsの登録先を指定してください。', 'Declared contents root required'));
    }
    let current = space.root;
    if (mode === 'cleanup') {
      // The registered vault is a real path. Never follow a replacement alias to its links.
      const actual = await ifPresent(fs.realpath(current));
      if (!actual) return undefined;
      if (path.relative(current, actual) !== '')
        throw Error(
          t(
            'vault のフォルダが alias / シンボリックリンクに置き換わっています。',
            'Path alias crosses a space boundary',
          ),
        );
    }
    for (const part of record.contentsRoot.split('/')) {
      if (!part || part === '.' || part === '..' || part.includes('\\'))
        throw Error(t('Contents のフォルダの指定が正しくありません。', 'Invalid contents root'));
      current = path.join(current, part);
      const roots = await this.files.list();
      if (
        owner([...roots.filter((root) => root.scopeId !== space.scopeId), space], current)
          ?.scopeId !== space.scopeId
      )
        throw Error(
          t('Contents のフォルダが別の vault のものです。', 'Contents belongs to another scope'),
        );
      let stat;
      try {
        stat = await fs.lstat(current);
      } catch (error) {
        if (!isMissing(error)) throw error;
        if (mode !== 'create') return undefined;
        await fs.mkdir(current, { mode: 0o700 });
        stat = await fs.lstat(current);
      }
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw Error(
          t(
            'contentsの親フォルダにリンクやファイルがあります。',
            'The parent folder of contents contains a link or a file.',
          ),
        );
    }
    return current;
  }
  private async checkVacant(record: Attachment) {
    const parent = await this.parent(record);
    if (!parent) return;
    const siblings = await fs.readdir(parent);
    if (siblings.some((name) => nameKey(name) === nameKey(record.name)))
      throw Error(
        t(
          '同じ名前のフォルダ・ファイルまたは接続先があります。',
          'A folder, file or connection with the same name exists.',
        ),
      );
  }
  /**
   * Makes way at `contents/<name>` for a registered connection's link. A link there
   * that leads nowhere is removed: nothing is behind it, and it is what a stop without
   * disconnecting leaves once its clone or folder has moved. Anything else stays; for a
   * link to a folder, the refusal names that folder, for the person to choose it
   * (手元のクローンを選ぶ, フォルダを選び直す) or remove the link (ADR 042 D4).
   */
  private async makeWay(record: FolderAttachment) {
    const parent = await this.parent(record);
    if (!parent) return;
    for (const name of await fs.readdir(parent)) {
      if (nameKey(name) !== nameKey(record.name)) continue;
      const entry = path.join(parent, name);
      const info = await fs.lstat(entry).catch(() => undefined);
      if (!info) continue;
      if (info.isSymbolicLink()) {
        const missing = await fs.stat(entry).then(
          () => false,
          (error) => isMissing(error),
        );
        if (missing) {
          await fs.unlink(entry);
          continue;
        }
        const value = await fs.readlink(entry).catch(() => undefined);
        if (value !== undefined) {
          const leads = path.resolve(parent, value.replace(/^\\\\\?\\/, ''));
          throw Error(
            t(
              `${record.contentsRoot}/${name} には ${leads} へのリンクがあります。そのフォルダを使うなら「手元のクローンを選ぶ」または「フォルダを選び直す」で選び、使わないならリンクを削除してください。`,
              `${record.contentsRoot}/${name} is a link to ${leads}. To use that folder, choose it with "Choose a clone" or "Choose folder again"; otherwise remove the link.`,
            ),
          );
        }
      }
      throw Error(
        t(
          '同じ名前のフォルダ・ファイルまたは接続先があります。',
          'A folder, file or connection with the same name exists.',
        ),
      );
    }
  }
  /** Renames a folder connection, or unregisters it when no name is given. */
  edit(scopeId: string, mountId: string, name?: string) {
    return this.mutate(async () => {
      const key = this.key(scopeId, mountId);
      if (this.mounted.has(key))
        throw Error(
          t(
            '接続を解除してから名前変更・登録解除してください。',
            'Disconnect before renaming or unregistering.',
          ),
        );
      const local = (await this.localDeclarations(scopeId)).find(
        (item) => item.mountId === mountId,
      );
      if (!local) throw Error(t('クラウド接続が見つかりません。', 'Unknown cloud connection'));
      return this.editLocal(local, name);
    });
  }
  /**
   * The vault's connections whose files are a folder on this device: folders
   * (`.irori/local-folders.json`), then GitHub repositories (`.irori/repositories.json`).
   */
  async localDeclarations(scopeId: string): Promise<FolderAttachment[]> {
    const space = await this.files.get(scopeId);
    const read = async <T extends FolderAttachment>(
      file: string,
      schema: z.ZodType<T>,
      unreadable: () => string,
    ) => {
      try {
        return z
          .array(schema)
          .max(100)
          .parse(await readLocalJson(await this.metadataFile(scopeId, file), []));
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
        throw Error(unreadable());
      }
    };
    const records: FolderAttachment[] = [
      ...(await read('local-folders.json', localDeclaration, () =>
        t(
          `「${space.name}」のフォルダ接続の記録（.irori/local-folders.json）を読み取れません。`,
          `Cannot read the folder connection record (.irori/local-folders.json) of "${space.name}".`,
        ),
      )),
      ...(await read('repositories.json', repositoryDeclaration, () =>
        t(
          `「${space.name}」のリポジトリ接続の記録（.irori/repositories.json）を読み取れません。`,
          `Cannot read the repository connection record (.irori/repositories.json) of "${space.name}".`,
        ),
      )),
    ];
    const ids = new Set<string>();
    const paths = new Set<string>();
    for (const record of records) {
      const name = nameKey(`${record.contentsRoot}/${record.name}`);
      if (
        record.scopeId !== scopeId ||
        !space.contents.includes(record.contentsRoot) ||
        ids.has(record.mountId) ||
        paths.has(name)
      )
        throw Error(
          t(
            'フォルダ接続の記録の識別情報またはパスが重複・不一致です。',
            'A folder connection record has a duplicate or mismatched identity or path.',
          ),
        );
      ids.add(record.mountId);
      paths.add(name);
    }
    return records;
  }
  /** Refuses a name another connection already uses in that contents folder. */
  private async assertNameFree(record: Attachment) {
    const key = nameKey(`${record.contentsRoot}/${record.name}`);
    const others = await this.localDeclarations(record.scopeId);
    if (
      others.some(
        (item) =>
          item.mountId !== record.mountId && nameKey(`${item.contentsRoot}/${item.name}`) === key,
      )
    )
      throw Error(t('同じ名前の接続先があります。', 'A connection with the same name exists.'));
  }
  private localBindingFile(scopeId: string, mountId: string) {
    return path.join(this.files.dataDir, 'local-bindings', `${scopeId}-${mountId}.json`);
  }
  private async localBinding(scopeId: string, mountId: string): Promise<LocalBinding | undefined> {
    const value = await readLocalJson(this.localBindingFile(scopeId, mountId), null);
    if (!value) return;
    const binding = localBindingSchema.parse(value);
    if (
      binding.scopeId !== scopeId ||
      binding.mountId !== mountId ||
      binding.root !== (await this.files.get(scopeId)).root
    )
      return;
    return binding;
  }
  /**
   * The folder a local connection may use: an existing directory, by its real path,
   * that neither holds nor lies inside a vault or irori's own data. A vault in
   * it would appear inside another's contents, and irori's data is not material.
   */
  private async localTarget(chosen: string) {
    const message = t('フォルダが見つかりません。', 'The folder was not found.');
    const missing = () => new FolderMissing(message);
    if (!path.isAbsolute(chosen)) throw Error(message);
    let target: string;
    try {
      target = await fs.realpath(chosen);
    } catch (error) {
      if (isMissing(error)) throw missing();
      // A sync app's virtual drive may not report a final path; the chosen one is used.
      target = path.resolve(chosen);
    }
    const info = await fs.lstat(target).catch(() => {
      throw missing();
    });
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error(message);
    await this.assertApart(target, true);
    return target;
  }
  /**
   * Refuses a folder inside a vault or irori's own data and, with `holding`, one
   * that holds either.
   */
  private async assertApart(target: string, holding: boolean) {
    const overlaps = (root: string) => within(root, target) || (holding && within(target, root));
    for (const root of [
      ...(await this.files.list()).map((item) => item.root),
      this.files.dataDir,
    ]) {
      const actual = await fs.realpath(root).catch(() => root);
      if (overlaps(root) || overlaps(actual))
        throw Error(
          t(
            'vault や irori のデータと重なるフォルダは選べません。',
            "This folder overlaps a vault or irori's data.",
          ),
        );
    }
  }
  /** Registers a folder on this device; it appears in contents once connected. */
  addLocal(input: AddLocalFolder) {
    return this.mutate(async () => {
      const error = mountNameError(input.name);
      if (error) throw Error(error);
      const space = await this.files.get(input.scopeId);
      if (!hasLayer(space, 'contents')) throw noLayer(space, 'contents');
      if (!space.contents.includes(input.contentsRoot))
        throw Error(
          t('contentsの登録先を選択してください。', 'Choose where in contents to register it.'),
        );
      const records = await this.localDeclarations(input.scopeId);
      if (records.length >= 100)
        throw Error(
          t(
            '接続先は1スペースにつき100件まで登録できます。',
            'Each space can register up to 100 connections.',
          ),
        );
      const target = await this.localTarget(input.path);
      const record = localDeclaration.parse({
        schemaVersion: 1,
        mountId: randomUUID(),
        scopeId: input.scopeId,
        provider: 'local',
        folderName: folderLabel(target),
        contentsRoot: input.contentsRoot,
        name: input.name,
        access: input.access ?? 'read-write',
      });
      await this.assertNameFree(record);
      await this.checkVacant(record);
      await this.writeLocal(input.scopeId, records, [...records, record]);
      await writeLocalJson(this.localBindingFile(record.scopeId, record.mountId), {
        scopeId: record.scopeId,
        mountId: record.mountId,
        root: space.root,
        path: target,
      });
      return (await this.list(record.scopeId, false)).find(
        (item) => item.mountId === record.mountId,
      )!;
    });
  }
  private repositoryGit() {
    if (!this.repositories)
      throw Error(t('リポジトリを取得できません。', 'Repositories cannot be fetched here.'));
    return this.repositories;
  }
  /**
   * Registers a GitHub repository in contents (ADR 046). Its clone on this device
   * is the folder the person chose (`existing`), or a new one irori clones inside
   * it. The clone happens outside the queue, since it may take minutes; the record
   * is checked again before it is written, and a clone that cannot be registered stays.
   */
  async addRepository(input: AddRepository) {
    const git = this.repositoryGit();
    if (!githubCloneURL(input.url))
      throw Error(
        t(
          'GitHub の HTTPS または SSH のリポジトリ URL を入力してください。',
          'Enter a GitHub HTTPS or SSH repository URL.',
        ),
      );
    if (input.branch !== undefined && !isBranchName(input.branch))
      throw Error(t('ブランチ名を確認してください。', 'Check the branch name.'));
    const record = await this.mutate(async () => {
      const error = mountNameError(input.name);
      if (error) throw Error(error);
      const space = await this.files.get(input.scopeId);
      if (!hasLayer(space, 'contents')) throw noLayer(space, 'contents');
      if (!space.contents.includes(input.contentsRoot))
        throw Error(
          t('contentsの登録先を選択してください。', 'Choose where in contents to register it.'),
        );
      const records = await this.localDeclarations(input.scopeId);
      if (records.length >= 100)
        throw Error(
          t(
            '接続先は1スペースにつき100件まで登録できます。',
            'Each space can register up to 100 connections.',
          ),
        );
      const record: RepositoryAttachment = repositoryDeclaration.parse({
        schemaVersion: 1,
        mountId: randomUUID(),
        scopeId: input.scopeId,
        provider: 'github',
        url: input.url,
        ...(input.branch && { branch: input.branch }),
        folderName: repositoryFolder(input.url),
        contentsRoot: input.contentsRoot,
        name: input.name,
        access: input.access ?? 'read-only',
      });
      await this.assertNameFree(record);
      await this.checkVacant(record);
      return record;
    });
    let target: string;
    if (input.existing) {
      target = await this.localTarget(input.folder);
      await git.check(target, record.url);
    } else target = await this.cloneInto(input.folder, record);
    return this.mutate(async () => {
      const space = await this.files.get(input.scopeId);
      const records = await this.localDeclarations(input.scopeId);
      const final = { ...record, folderName: folderLabel(target) };
      await this.assertNameFree(final);
      await this.checkVacant(final);
      await this.writeLocal(input.scopeId, records, [...records, final]);
      await writeLocalJson(this.localBindingFile(final.scopeId, final.mountId), {
        scopeId: final.scopeId,
        mountId: final.mountId,
        root: space.root,
        path: target,
      });
      return (await this.list(final.scopeId, false)).find(
        (item) => item.mountId === final.mountId,
      )!;
    });
  }
  /**
   * Clones a repository into a new folder inside `parent`, named after the
   * repository. The folder must not lie in a vault or irori's data; a folder of
   * that name already there is refused, since it may be a clone to choose instead.
   */
  private async cloneInto(parent: string, record: RepositoryAttachment) {
    const git = this.repositoryGit();
    const message = t('フォルダが見つかりません。', 'The folder was not found.');
    if (!path.isAbsolute(parent)) throw Error(message);
    const folder = await fs.realpath(parent).catch(() => {
      throw Error(message);
    });
    if (!(await fs.stat(folder)).isDirectory()) throw Error(message);
    await this.assertApart(folder, false);
    const destination = path.join(folder, repositoryFolder(record.url));
    const key = this.key(record.scopeId, record.mountId);
    try {
      await fs.mkdir(destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      throw Error(
        t(
          `${destination} がすでにあります。クローンなら「手元のクローンを選ぶ」で選んでください。`,
          `${destination} already exists. If it is a clone, choose it with "Choose a clone".`,
        ),
      );
    }
    this.fetching.add(key);
    try {
      await git.clone(record.url, record.branch, destination);
    } catch (error) {
      // Git empties a folder it could not clone into; one left with files is kept.
      await fs.rmdir(destination).catch(() => {});
      throw error;
    } finally {
      this.fetching.delete(key);
    }
    return this.localTarget(destination);
  }
  /**
   * Clones a registered repository on this device, as another device's record
   * asks, and uses that clone for it here.
   */
  async cloneRepository(scopeId: string, mountId: string, parent: string) {
    const record = await this.repository(scopeId, mountId);
    if (this.mounted.has(this.key(scopeId, mountId)))
      throw Error(
        t('接続を解除してからフォルダを選び直してください。', 'Disconnect before choosing again.'),
      );
    // What stands at contents/<name> is found before minutes of cloning, not after.
    await this.mutate(() => this.makeWay(record));
    const target = await this.cloneInto(parent, record);
    await this.bindLocal(scopeId, mountId, target);
  }
  private async repository(scopeId: string, mountId: string) {
    const record = (await this.localDeclarations(scopeId)).find((item) => item.mountId === mountId);
    if (record?.provider !== 'github')
      throw Error(t('リポジトリの接続が見つかりません。', 'Unknown repository connection'));
    return record;
  }
  /**
   * Brings a repository's clone up to date: fetches, and moves its branch forward
   * when nothing stands in the way (最新にする). Outside the queue, as a clone is.
   */
  async updateRepository(scopeId: string, mountId: string): Promise<RepositoryUpdate> {
    const git = this.repositoryGit();
    const record = await this.repository(scopeId, mountId);
    const binding = await this.localBinding(scopeId, mountId);
    if (!binding)
      throw Error(t('この端末のフォルダを選んでください。', 'Choose the folder on this device.'));
    const key = this.key(scopeId, mountId);
    if (this.fetching.has(key))
      throw Error(t('このリポジトリは取得中です。', 'This repository is being fetched.'));
    this.fetching.add(key);
    try {
      const target = await this.localTarget(binding.path);
      await git.check(target, record.url);
      return await git.update(target);
    } finally {
      this.fetching.delete(key);
    }
  }
  /** The branches a repository's clone on this device can switch to. */
  async repositoryBranches(scopeId: string, mountId: string): Promise<GitBranches> {
    const record = await this.repository(scopeId, mountId);
    const binding = await this.localBinding(scopeId, mountId);
    if (!binding)
      throw Error(t('この端末のフォルダを選んでください。', 'Choose the folder on this device.'));
    const target = await this.localTarget(binding.path);
    const git = this.repositoryGit();
    await git.check(target, record.url);
    return git.branches(target);
  }
  /**
   * Checks out another branch in a repository's clone on this device, and records
   * it as the branch the connection shows, which a clone on another device checks
   * out. Outside the queue, as a clone is; the record is written in it.
   */
  async switchRepositoryBranch(scopeId: string, mountId: string, branch: string) {
    if (!isBranchName(branch))
      throw Error(t('ブランチ名を確認してください。', 'Check the branch name.'));
    const git = this.repositoryGit();
    const record = await this.repository(scopeId, mountId);
    const binding = await this.localBinding(scopeId, mountId);
    if (!binding)
      throw Error(t('この端末のフォルダを選んでください。', 'Choose the folder on this device.'));
    const key = this.key(scopeId, mountId);
    if (this.fetching.has(key))
      throw Error(t('このリポジトリは取得中です。', 'This repository is being fetched.'));
    this.fetching.add(key);
    try {
      const target = await this.localTarget(binding.path);
      await git.check(target, record.url);
      await git.switch(target, branch);
    } finally {
      this.fetching.delete(key);
    }
    await this.mutate(async () => {
      const records = await this.localDeclarations(scopeId);
      const current = records.find((item) => item.mountId === mountId);
      if (current?.provider !== 'github' || current.branch === branch) return;
      await this.writeLocal(
        scopeId,
        records,
        records.map((item) => (item.mountId === mountId ? { ...item, branch } : item)),
      );
    });
  }
  /** Chooses the folder a local connection uses on this device, for example after a move. */
  bindLocal(scopeId: string, mountId: string, chosen: string) {
    return this.mutate(async () => {
      const key = this.key(scopeId, mountId);
      if (this.mounted.has(key))
        throw Error(
          t(
            '接続を解除してからフォルダを選び直してください。',
            'Disconnect before choosing again.',
          ),
        );
      const records = await this.localDeclarations(scopeId);
      const record = records.find((item) => item.mountId === mountId);
      if (!record) throw Error(t('クラウド接続が見つかりません。', 'Unknown cloud connection'));
      const target = await this.localTarget(chosen);
      if (record.provider === 'github') await this.repositoryGit().check(target, record.url);
      await this.dropStaleLink(record);
      await writeLocalJson(this.localBindingFile(scopeId, mountId), {
        scopeId,
        mountId,
        root: (await this.files.get(scopeId)).root,
        path: target,
      });
      const folderName = folderLabel(target);
      if (folderName !== record.folderName)
        await this.writeLocal(
          scopeId,
          records,
          records.map((item) => (item.mountId === mountId ? { ...item, folderName } : item)),
        );
      this.forget(key);
    });
  }
  /**
   * Writes the folder connections, each kind to its own file and only when it
   * changed, so a vault without repositories gets no `.irori/repositories.json`.
   */
  private async writeLocal(scopeId: string, before: FolderAttachment[], after: FolderAttachment[]) {
    if (JSON.stringify(await this.localDeclarations(scopeId)) !== JSON.stringify(before))
      throw Error(
        t(
          '接続情報が外部で変更されました。再読み込みしてください。',
          'The connection information changed outside irori. Reload it.',
        ),
      );
    for (const [file, provider] of [
      ['local-folders.json', 'local'],
      ['repositories.json', 'github'],
    ] as const) {
      const kept = (records: FolderAttachment[]) =>
        records.filter((record) => record.provider === provider);
      if (JSON.stringify(kept(before)) !== JSON.stringify(kept(after)))
        await writeLocalJson(await this.metadataFile(scopeId, file), kept(after));
    }
  }
  /** Renames a local connection, or unregisters it when no name is given. It must not be connected. */
  private async editLocal(record: FolderAttachment, name?: string) {
    const { scopeId, mountId } = record;
    const records = await this.localDeclarations(scopeId);
    let replacement: FolderAttachment | undefined;
    if (name !== undefined) {
      const error = mountNameError(name);
      if (error) throw Error(error);
      if (name === record.name) return;
      replacement = { ...record, name };
      await this.assertNameFree(replacement);
      await this.checkVacant(replacement);
    }
    await this.dropStaleLink(record);
    await this.writeLocal(
      scopeId,
      records,
      records.flatMap((item) =>
        item.mountId !== mountId ? [item] : replacement ? [replacement] : [],
      ),
    );
    if (!replacement) await fs.rm(this.localBindingFile(scopeId, mountId), { force: true });
    this.forget(this.key(scopeId, mountId));
  }
  /** Forgets a connection's state, and stops waiting for its folder. */
  private forget(key: string) {
    this.states.delete(key);
    this.stopWaiting(key);
  }
  private async setLocalAccess(record: FolderAttachment, access: CloudAccess) {
    if (record.access === access) return;
    const { scopeId, mountId } = record;
    const wasMounted = this.mounted.has(this.key(scopeId, mountId));
    if (wasMounted) await this.unmount(scopeId, mountId);
    const records = await this.localDeclarations(scopeId);
    await this.writeLocal(
      scopeId,
      records,
      records.map((item) => (item.mountId === mountId ? { ...item, access } : item)),
    );
    if (wasMounted) await this.mount(scopeId, mountId);
  }
  /** Whether the link at `entry` leads to `target`. */
  private async pointsTo(entry: string, target: string) {
    const value = await ifPresent(fs.readlink(entry));
    if (value === undefined) return false;
    // Windows reports a junction's target with its \\?\ prefix.
    const normal = (item: string) => {
      const resolved = path.resolve(path.dirname(entry), item.replace(/^\\\\\?\\/, ''));
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    return normal(value) === normal(target);
  }
  /**
   * Shows a local folder at `contents/<name>` through a link (a junction on Windows),
   * so the person's tools and CLI agents find it there. irori itself reaches it only
   * through `locate`, which checks the link and the folder first. A folder that is
   * not there yet is waited for (`retry`) rather than reported as an error.
   */
  private async link(record: FolderAttachment) {
    const { scopeId, mountId } = record;
    const key = this.key(scopeId, mountId);
    const current = this.mounted.get(key);
    if (current) {
      try {
        await this.assertLinked(current);
        this.states.set(key, { state: 'mounted' });
        return;
      } catch {
        this.mounted.delete(key);
      }
    }
    const binding = await this.localBinding(scopeId, mountId);
    if (!binding)
      throw Error(t('この端末のフォルダを選んでください。', 'Choose the folder on this device.'));
    this.states.set(key, { state: 'connecting' });
    let made: string | undefined;
    try {
      const target = await this.localTarget(binding.path);
      const folder = await fs.lstat(target);
      const entry = path.join((await this.parent(record, 'create'))!, record.name);
      const existing = await fs.lstat(entry).catch((error) => {
        if (!isMissing(error)) throw error;
        return undefined;
      });
      // A link irori left when it last stopped without disconnecting is used again.
      if (!(existing?.isSymbolicLink() && (await this.pointsTo(entry, target)))) {
        await this.makeWay(record);
        const kind = localLinkKind(target);
        await fs.symlink(target, entry, kind).catch((error: NodeJS.ErrnoException) => {
          if (process.platform !== 'win32' || kind !== 'dir' || error.code !== 'EPERM') throw error;
          throw Error(
            t(
              'Windows でネットワーク上のフォルダを接続するには、設定の「開発者向け」で開発者モードをオンにしてください。',
              'To connect a network folder on Windows, turn on Developer Mode in Settings, under For developers.',
            ),
          );
        });
        made = entry;
        await excludeFromGit((await this.files.get(scopeId)).root, record.contentsRoot);
      }
      const link = await fs.lstat(entry);
      const mounted: Mounted = {
        attachment: record,
        entry,
        target,
        device: folder.dev,
        inode: folder.ino,
        link: { device: link.dev, inode: link.ino },
        writable: record.access === 'read-write',
      };
      await this.assertLinked(mounted);
      this.mounted.set(key, mounted);
      this.states.set(key, { state: 'mounted' });
      this.stopWaiting(key);
    } catch (error) {
      if (made) await fs.unlink(made).catch(() => {});
      if (error instanceof FolderMissing) return this.wait(key, record);
      this.stopWaiting(key);
      this.states.set(key, { state: 'error', detail: (error as Error).message });
      throw error;
    }
  }
  private async assertLinked(mounted: Mounted) {
    const changed = () =>
      Error(t('フォルダの識別情報が変わりました。', 'The identity of the folder has changed.'));
    const [link, folder] = await Promise.all([
      fs.lstat(mounted.entry),
      fs.lstat(mounted.target),
    ]).catch(() => {
      throw Error(t('フォルダが見つかりません。', 'The folder was not found.'));
    });
    if (
      !link.isSymbolicLink() ||
      link.dev !== mounted.link?.device ||
      link.ino !== mounted.link.inode ||
      !folder.isDirectory() ||
      folder.isSymbolicLink() ||
      folder.dev !== mounted.device ||
      folder.ino !== mounted.inode ||
      !(await this.pointsTo(mounted.entry, mounted.target))
    )
      throw changed();
  }
  /** Removes irori's link to a local folder; anything that replaced it stays. */
  private async unlink(record: FolderAttachment, target: string, mounted?: Mounted) {
    const parent = await this.parent(record, 'cleanup');
    if (!parent) return;
    const entry = path.join(parent, record.name);
    const info = await ifPresent(fs.lstat(entry));
    if (!info?.isSymbolicLink()) return;
    if (
      mounted &&
      (entry !== mounted.entry ||
        info.dev !== mounted.link.device ||
        info.ino !== mounted.link.inode)
    )
      return;
    if (await this.pointsTo(entry, target)) await ifPresent(fs.unlink(entry));
  }
  /** Removes a link a stop without disconnecting left behind, before a rename or removal. */
  private async dropStaleLink(record: FolderAttachment) {
    const binding = await this.localBinding(record.scopeId, record.mountId);
    if (binding) await this.unlink(record, binding.path);
  }
  /**
   * Where a vault's connected folders appear, as paths inside it, for CLI agents to be
   * told; with `writable`, only the read-write (true) or read-only (false) connections.
   */
  linkedPaths(scopeId: string, writable?: boolean) {
    return this.mountedIn(scopeId, writable)
      .map((item) => `${item.attachment.contentsRoot}/${item.attachment.name}`)
      .sort();
  }
  private mountedIn(scopeId: string, writable?: boolean) {
    return [...this.mounted.values()].filter(
      (item) =>
        item.attachment.scopeId === scopeId &&
        (writable === undefined || item.writable === writable),
    );
  }
  /**
   * Each connected folder of a vault: its path inside the vault and its real
   * place on this device, for a path an agent wrote by the latter (ADR 044)
   * and for CLI agents to be told the two are one folder (ADR 019 D6). In the
   * order of their paths, so an unchanged vault's introduction stays the same.
   */
  linkedFolders(scopeId: string) {
    return [...this.mounted.values()]
      .filter((item) => item.attachment.scopeId === scopeId)
      .map((item) => ({
        path: `${item.attachment.contentsRoot}/${item.attachment.name}`,
        target: item.target,
      }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
  /** The local folders and repository clones connected in a vault, for CLI agents to be allowed into. */
  /**
   * The real places of a vault's connected folders. Agents get only the read-write
   * ones as places they may write (`writable: true`); a read-only one is refused.
   */
  localFolders(scopeId: string, writable?: boolean) {
    return this.mountedIn(scopeId, writable).flatMap((item) => [
      item.target,
      // The link an agent may name instead, inside the vault.
      ...(writable === false ? [item.entry] : []),
    ]);
  }
  connect(scopeId: string, mountId: string) {
    return this.mutate(() => this.mount(scopeId, mountId));
  }
  /**
   * Links every connection of a vault that has a folder or clone on this device and
   * is neither linked nor waiting, as irori starts (ADR 073): a connection belongs to
   * the vault on this device, not to a tab. A folder not there yet waits as one a
   * person connects would; one that cannot be linked shows its error and the others
   * go on. A connection with no folder chosen here, or one being cloned, is left.
   * Returns whether any was linked.
   */
  async connectAll(scopeId: string): Promise<boolean> {
    let linked = false;
    for (const record of await this.localDeclarations(scopeId)) {
      const key = this.key(scopeId, record.mountId);
      if (this.stopping) break;
      if (this.mounted.has(key) || this.waiting.has(key) || this.fetching.has(key)) continue;
      if (this.mayLink?.(scopeId) === false) break;
      if (!(await this.localBinding(scopeId, record.mountId).catch(() => undefined))) continue;
      await this.mutate(async () => {
        if (this.mounted.has(key) || this.waiting.has(key)) return;
        await this.link(record);
      }).catch(() => {});
      if (this.mounted.has(key)) linked = true;
    }
    return linked;
  }
  /**
   * Whether a connection's folder is linked now, or was and its link no longer checks
   * out: the folder runs of its vault may have been given.
   */
  isLinked(scopeId: string, mountId: string) {
    return this.mounted.has(this.key(scopeId, mountId));
  }
  private async mount(scopeId: string, mountId: string) {
    const local = (await this.localDeclarations(scopeId)).find((item) => item.mountId === mountId);
    if (local) return this.link(local);
    throw Error(t('クラウド接続が見つかりません。', 'Unknown cloud connection'));
  }
  disconnect(scopeId: string, mountId: string) {
    return this.mutate(() => this.unmount(scopeId, mountId));
  }
  /**
   * Disconnects connected or waiting folders before a contents rename (ADR 024),
   * optionally only in roots removed by a pull. Returns their IDs for `resume`.
   */
  suspend(scopeId: string, removedRoots?: string[]) {
    return this.mutate(async () => {
      const ids = [
        ...[...this.mounted.values()].map((item) => item.attachment),
        ...this.waiting.values(),
      ]
        .filter(
          (item) =>
            item.scopeId === scopeId && (!removedRoots || removedRoots.includes(item.contentsRoot)),
        )
        .map((item) => item.mountId);
      for (const mountId of ids) await this.unmount(scopeId, mountId);
      return ids;
    });
  }
  /** Links again, under the contents folder's current name, the folders `suspend` disconnected. */
  resume(scopeId: string, mountIds: string[]) {
    return this.mutate(async () => {
      const failed: string[] = [];
      for (const mountId of mountIds)
        await this.mount(scopeId, mountId).catch(() => failed.push(mountId));
      return failed;
    });
  }
  /** Whether a connection may change its folder; a connected folder is linked again. */
  setAccess(scopeId: string, mountId: string, access: CloudAccess) {
    return this.mutate(async () => {
      const local = (await this.localDeclarations(scopeId)).find(
        (item) => item.mountId === mountId,
      );
      if (local) return this.setLocalAccess(local, access);
      throw Error(t('クラウド接続が見つかりません。', 'Unknown cloud connection'));
    });
  }
  /** The vault's connected folders that can be changed, whether or not each is there now. */
  async changeable(scopeId: string) {
    return (await this.localDeclarations(scopeId))
      .filter((record) => record.access === 'read-write')
      .map((record) => `${record.contentsRoot}/${record.name}`);
  }
  /** The folder a connection is mounted on, for the system file manager. */
  async folder(scopeId: string, mountId: string) {
    const mounted = this.mounted.get(this.key(scopeId, mountId));
    if (!mounted)
      throw Error(t('クラウドフォルダは未接続です。', 'The cloud folder is not connected.'));
    await this.assertLinked(mounted);
    return mounted.target;
  }
  /** Whether a path lies inside a folder mounted so that it can be changed. */
  writable(scopeId: string, rel: string) {
    const root = this.roots.get(scopeId);
    if (!root) return false;
    const target = path.join(root, rel);
    if (this.places(scopeId).some((item) => item.writable && within(item.entry, target)))
      return true;
    // The vault's own files in Contents are its to change (ADR 071).
    const vault = this.vaults.get(scopeId);
    return !!vault && ownContents(vault, rel);
  }
  /** The vault's connected folders and its work folder, as last looked at. */
  private places(scopeId: string): Place[] {
    const work = this.works.get(scopeId);
    return [
      ...[...this.mounted.values()].filter((item) => item.attachment.scopeId === scopeId),
      ...(work ? [work] : []),
    ];
  }
  /**
   * The vault's work folder for older links: `work` in its first contents
   * folder, holding the files of the folder its agents work in, which is that
   * folder itself by default or the one the person chose (ADR 045). None while
   * the folder is not there, while a connection has the name, or when the chosen
   * folder already shows in the vault or one of its connections.
   */
  private async work(scopeId: string): Promise<Place | undefined> {
    const place = await this.findWork(scopeId).catch(() => undefined);
    this.works.set(scopeId, place);
    return place;
  }
  private async findWork(scopeId: string): Promise<Place | undefined> {
    if (!this.workFolder) return;
    const space = await this.files.get(scopeId);
    const contentsRoot = space.contents[0];
    if (!contentsRoot) return;
    const taken = (await this.list(scopeId, false)).some(
      (record) =>
        record.contentsRoot === contentsRoot && nameKey(record.name) === nameKey(workName),
    );
    if (taken) return;
    const target = (await this.workFolder(scopeId)).path;
    const info = await fs.lstat(target).catch(() => undefined);
    if (!info?.isDirectory() || info.isSymbolicLink()) return;
    const parent = await this.parent({ scopeId, contentsRoot });
    const entry = path.join(space.root, ...contentsRoot.split('/'), workName);
    if (target === entry) return parent ? { entry, target, writable: true } : undefined;
    if (
      within(space.root, target) ||
      [...this.mounted.values()].some(
        (item) => item.attachment.scopeId === scopeId && within(item.target, target),
      )
    )
      return;
    return { entry, target, writable: true };
  }
  /**
   * The vault's work folder as a path inside the vault and its real place, for a
   * path an agent wrote by the latter (ADR 045).
   */
  async workPlace(scopeId: string) {
    const work = await this.work(scopeId);
    if (!work) return undefined;
    const root = await this.rootOf(scopeId);
    return { path: path.relative(root, work.entry).split(path.sep).join('/'), target: work.target };
  }
  private async assertWritable(scopeId: string, rel: string) {
    await this.rootOf(scopeId);
    if (!this.writable(scopeId, rel))
      throw Error(
        t(
          'このクラウドフォルダは読み取り専用で接続されています。',
          'This cloud folder is connected read-only.',
        ),
      );
  }
  private async rootOf(scopeId: string) {
    return (await this.vault(scopeId)).root;
  }
  private async vault(scopeId: string) {
    const vault = await this.files.get(scopeId);
    this.roots.set(scopeId, vault.root);
    this.vaults.set(scopeId, vault);
    return vault;
  }
  /**
   * The vault's own files as a place (ADR 071): its root, for a path irori sorts
   * into Contents outside its contents folders. `''` is the root itself, as the
   * folder a new entry goes into. A path inside another vault kept in this one's
   * folder is that vault's.
   */
  private async own(scopeId: string, rel: string): Promise<Place | undefined> {
    const vault = await this.vault(scopeId);
    if (rel ? !ownContents(vault, rel) : ownLayer(vault) !== 'contents') return;
    const target = path.join(vault.root, rel);
    const others = (await this.files.list()).filter((other) => other.scopeId !== scopeId);
    if (owner([...others, vault], target)?.scopeId !== scopeId) return;
    return { entry: vault.root, target: vault.root, writable: true };
  }
  /**
   * Refuses a change to one of the vault's own folders that would take a contents
   * folder, the knowledge folder or another vault with it.
   */
  private async holdsNoBoundary(scopeId: string, rel: string) {
    const vault = await this.vault(scopeId);
    const folder = path.join(vault.root, rel);
    const inside = (other: string) => other.startsWith(`${rel}/`);
    if (
      vault.contents.some(inside) ||
      (vault.knowledge !== undefined && inside(vault.knowledge)) ||
      (await this.files.list()).some(
        (other) => other.scopeId !== scopeId && within(folder, other.root),
      )
    )
      throw Error(
        t(
          'このフォルダには別の vault か、ほかの層のフォルダが入っています。',
          "This folder holds another vault or another layer's folder.",
        ),
      );
  }
  /** Writes an edited text file in place, keeping the previous version on this device. */
  write(doc: Document) {
    return this.mutate(async () => {
      editableText(doc.text);
      if (!doc.hash)
        return writeAgain(doc.path, doc.text, (folder) =>
          this.target(doc.scopeId, folder, path.posix.basename(doc.path)),
        );
      const { filename } = await this.locate(doc.scopeId, doc.path);
      await this.assertWritable(doc.scopeId, doc.path);
      const conflict = () =>
        Error(
          t(
            'CONFLICT: ディスク上の変更を確認してください。',
            'CONFLICT: Check the changes on disk.',
          ),
        );
      const before = await fs.readFile(filename);
      if (hash(before) !== doc.hash) throw conflict();
      if (hash(doc.text) === doc.hash) return;
      await writeLocalFile(
        path.join(this.files.dataDir, `backup-${hash(before)}.txt`),
        before.toString('utf8'),
      );
      if (hash(await fs.readFile(filename)) !== doc.hash) throw conflict();
      // Written in place, so a sync app sends a new version of the same file.
      await fs.writeFile(filename, doc.text);
    });
  }
  /**
   * A file in a connected folder, with whether it may be edited and any kept draft.
   * A format irori shows with a viewer opens view-only, without a draft.
   */
  async document(scopeId: string, rel: string): Promise<Document> {
    await this.vault(scopeId);
    const doc = await readDocument(await this.resolve(scopeId, rel), scopeId, rel);
    const writable = this.writable(scopeId, rel);
    const draft = writable && !doc.viewer ? await this.files.readDraft(doc) : undefined;
    return { ...doc, readOnly: !writable, cloud: true, ...(draft && { draft }) };
  }
  /** A path inside a verified folder that may be changed, with the folder it lies in. */
  private async editable(scopeId: string, rel: string) {
    const { filename: actual, mounted } = await this.locate(scopeId, rel);
    await this.assertWritable(scopeId, rel);
    if (actual === mounted.target) throw connectionFolderError();
    // One of the vault's own folders goes nowhere with another layer's folder in it.
    const own = mounted.target === (await this.rootOf(scopeId));
    if (own) await this.holdsNoBoundary(scopeId, rel);
    return { actual, mounted, own };
  }
  /**
   * Renames or moves a file or folder inside one editable connection, in place, so
   * a sync app sees a rename rather than a new file. `to` is the full new path; an
   * existing entry is never replaced, and neither is a name that differs only in
   * case or normalization.
   */
  moveEntry(scopeId: string, from: string, to: string): Promise<Entry> {
    return this.mutate(async () => {
      const { actual, mounted, own } = await this.editable(scopeId, from);
      assertCloudPath(to);
      const name = path.posix.basename(to);
      const invalid = entryNameError(name);
      if (invalid) throw Error(invalid);
      const info = await fs.lstat(actual);
      const directory = path.posix.dirname(to) === '.' ? '' : path.posix.dirname(to);
      // The vault's own file stays one: not into Schema, Knowledge or a connected folder.
      if (own && !(await this.own(scopeId, to))) throw Error(leavesOwnFiles());
      if (!within(mounted.entry, path.join(await this.rootOf(scopeId), directory)))
        throw Error(
          t(
            '同じ接続フォルダの中にだけ移動できます。',
            'An entry can only be moved within its own connected folder.',
          ),
        );
      const parent = await this.resolve(scopeId, directory).catch(destinationError);
      if (!(await fs.stat(parent)).isDirectory())
        throw Error(
          t('移動先にはフォルダを指定してください。', 'Choose a folder as the destination.'),
        );
      if (info.isDirectory() && within(actual, parent))
        throw Error(
          t(
            'フォルダを自分自身やその中のフォルダには移動できません。',
            'A folder cannot be moved into itself or into one of its own folders.',
          ),
        );
      const destination = path.join(parent, name);
      // In place, so a sync app sees a rename rather than a new file.
      await renameEntry(actual, destination);
      if (destination !== actual) {
        // A kept draft follows its file. One already under the new path belonged to a file
        // that is gone.
        await fs.rm(draftFile(this.files.dataDir, scopeId, to), { force: true });
        await this.files.moveDrafts(scopeId, from, to);
      }
      return {
        path: to,
        name,
        directory: info.isDirectory(),
        layer: 'contents',
        note: /\.md$/i.test(name),
        writable: true,
      };
    });
  }
  /**
   * Moves a file or folder of an editable connection to the system trash. Where the
   * system has no trash for it (Google Drive for desktop's drive on Windows, a network
   * share), the person is asked, and only then is it deleted for good (ADR 019 D5).
   */
  async deleteEntry(scopeId: string, target: string): Promise<void> {
    const refused = await this.mutate(async () => {
      const { actual } = await this.editable(scopeId, target);
      // A plain folder has no Drive trash behind it: the system's trash keeps the entry.
      if (!this.trash) throw Error(t('ごみ箱を使えません。', 'The trash is not available.'));
      try {
        await this.trash(actual);
      } catch (error) {
        const directory = (await fs.lstat(actual)).isDirectory();
        return { actual, directory, error: error instanceof Error ? error : Error(String(error)) };
      }
      await fs.rm(draftFile(this.files.dataDir, scopeId, target), { force: true });
      return undefined;
    });
    if (!refused) return;
    // Asked outside the queue, so other connections are not held while the person reads.
    const confirmed = await this.confirmPermanentDelete?.({
      name: path.posix.basename(target),
      directory: refused.directory,
      reason: refused.error.message,
    });
    if (!confirmed)
      throw Error(
        t(
          `ゴミ箱に移せなかったため、削除しませんでした（${refused.error.message}）。`,
          `Not deleted: it could not be moved to the trash (${refused.error.message}).`,
        ),
      );
    await this.mutate(async () => {
      // The link and the entry are checked again: either may have changed while the person read.
      const { actual } = await this.editable(scopeId, target);
      if (actual !== refused.actual)
        throw Error(t('削除する項目が変わりました。', 'The entry changed.'));
      await fs.rm(actual, { recursive: true });
      await fs.rm(draftFile(this.files.dataDir, scopeId, target), { force: true });
    });
  }
  /**
   * The folder a new entry named `name` goes into: one that may be changed, in a
   * connection or among the vault's own files in Contents, where the entry must
   * be one of them too (a hidden name at the top would be Schema).
   */
  private async target(scopeId: string, directory: string, name: string) {
    const { filename, mounted } = await this.locate(scopeId, directory);
    if (directory) await this.assertWritable(scopeId, directory);
    const own = mounted.target === (await this.rootOf(scopeId));
    if (own && !(await this.own(scopeId, inDirectory(directory, name))))
      throw Error(leavesOwnFiles());
    return filename;
  }
  /** Adds a file or folder to a folder of an editable connection; an existing entry is never replaced. */
  createEntry(scopeId: string, directory: string, entry: NewEntry): Promise<Entry> {
    return this.mutate(async () => {
      const folder = await this.target(scopeId, directory, entry.name);
      const { name, upload } = await writeNewEntry(folder, entry);
      return {
        path: inDirectory(directory, name),
        name,
        directory: entry.kind === 'folder',
        layer: 'contents',
        note: entry.kind === 'file' && /\.md$/i.test(name),
        writable: true,
        ...(upload && { upload }),
      };
    });
  }
  /**
   * Copies the file or folder at `source`, named `name`, into a folder of an
   * editable connection under a free name; nothing is replaced.
   */
  copyEntry(scopeId: string, directory: string, source: string, name: string): Promise<Entry> {
    return this.mutate(async () => {
      const folder = await this.target(scopeId, directory, name);
      const copied = await copyEntryInto(source, folder, name, true);
      return {
        path: inDirectory(directory, copied.name),
        name: copied.name,
        directory: copied.directory,
        layer: 'contents',
        note: !copied.directory && /\.md$/i.test(copied.name),
        writable: true,
      };
    });
  }
  /** Adds an empty Markdown note to an editable connected folder; an existing file is never replaced. */
  createNote(scopeId: string, directory: string, name: string) {
    return this.mutate(async () => {
      const filename = newNoteFilename(name);
      const folder = await this.target(scopeId, directory, filename);
      if (!(await fs.stat(folder)).isDirectory())
        throw Error(
          t('新しいノートを置くフォルダを選んでください。', 'Choose a folder for the new note'),
        );
      await writeExclusive(
        path.join(folder, filename),
        `# ${filename.slice(0, -3)}\n\n`,
        undefined,
        false,
      ).catch((error) => {
        throw namedError(error);
      });
      return this.document(scopeId, inDirectory(directory, filename));
    });
  }
  private async unmount(scopeId: string, mountId: string) {
    const key = this.key(scopeId, mountId);
    const mounted = this.mounted.get(key);
    const waiting = this.waiting.get(key);
    if (mounted) {
      await this.unlink(mounted.attachment, mounted.target, mounted);
      this.mounted.delete(key);
    } else if (waiting) {
      // A pull may already have changed the on-disk declaration. Only clean up the old link.
      await this.dropStaleLink(waiting);
      this.stopWaiting(key);
    }
    this.states.set(key, { state: 'disconnected' });
  }
  async resolve(scopeId: string, rel: string) {
    return (await this.locate(scopeId, rel)).filename;
  }
  /** The verified mount holding a path, and the path's location on it. */
  private async locate(scopeId: string, rel: string) {
    // The vault's root, as the folder its own files in Contents go into (ADR 071).
    if (rel === '') {
      const root = await this.own(scopeId, rel);
      if (!root) throw Error(t('クラウドのパスが正しくありません。', 'Invalid cloud path'));
      return { mounted: root, filename: root.target };
    }
    assertCloudPath(rel);
    const target = path.join(await this.rootOf(scopeId), rel);
    const mounted = [...this.mounted.values()].find(
      (item) => item.attachment.scopeId === scopeId && within(item.entry, target),
    );
    const work = mounted ? undefined : await this.work(scopeId);
    const entry: Place | undefined =
      mounted ??
      (work && within(work.entry, target) ? work : undefined) ??
      (await this.own(scopeId, rel));
    if (!entry)
      throw Error(t('クラウドフォルダは未接続です。', 'The cloud folder is not connected.'));
    if (mounted) await this.assertLinked(mounted);
    // The mount point's identity is verified above; below it no component may be
    // a link, checked one component at a time as parent() does above it. realpath
    // cannot be used: on Windows a WinFsp volume mounted on a folder has no DOS
    // name, so GetFinalPathNameByHandleW fails and Node reports UNKNOWN for every
    // path inside the mount.
    // A local folder's link is followed only here, to the folder verified above;
    // the work folder was checked to be a folder, not a link, as it was looked at.
    let actual = entry.target;
    for (const part of path.relative(entry.entry, target).split(path.sep).filter(Boolean)) {
      actual = path.join(actual, part);
      if ((await fs.lstat(actual)).isSymbolicLink())
        throw Error(
          t('リンク先が接続したフォルダの中にありません。', 'Cloud path alias escapes its mount'),
        );
    }
    return { mounted: entry, filename: actual };
  }
  async rootEntries(scopeId: string, rel: string): Promise<Entry[] | undefined> {
    // Every listing starts here, so `writable` below it reads the vault as it is now.
    const space = await this.vault(scopeId);
    if (!space.contents.includes(rel)) return;
    const entries: Entry[] = (await this.list(scopeId, false))
      .filter((record) => record.contentsRoot === rel)
      .map((record) => ({
        path: `${rel}/${record.name}`,
        name: record.name,
        directory: true,
        layer: 'contents',
        note: false,
        blocked:
          record.state === 'mounted' ? undefined : (record.detail ?? t('未接続', 'Not connected')),
        ...(record.state === 'mounted' && record.writable ? { writable: true } : {}),
        connection: true,
        local: true,
        ...(record.provider === 'github' ? { repository: true } : {}),
      }));
    // Keep the alias for earlier links, but omit scratch from the explorer.
    // A real connection named work owns its row and disables the alias.
    const taken = entries.map((entry) => entry.name);
    if (rel === space.contents[0] && (await this.work(scopeId))) taken.push(workName);
    for (const item of await this.straysIn(scopeId, rel, taken))
      entries.push({
        path: `${rel}/${item.name}`,
        name: item.name,
        directory: item.kind !== 'file',
        layer: 'contents',
        note: false,
        blocked: t('登録されていないローカルデータです。', 'Unregistered local data.'),
        stray: true,
      });
    return entries;
  }
  /**
   * What a vault's contents folders hold besides its connections and its work
   * folder: a link a connection left when its record went (unregistered on
   * another device, replaced by a Git pull, or unregistered here once its folder
   * or the vault had moved), or something put there by hand. The connection
   * dialog lists them, to be registered as connections or removed.
   */
  async strays(scopeId: string): Promise<StrayEntry[]> {
    const space = await this.files.get(scopeId);
    const records = await this.list(scopeId, false);
    const work = await this.work(scopeId);
    const out: StrayEntry[] = [];
    for (const contentsRoot of space.contents) {
      const taken = records
        .filter((record) => record.contentsRoot === contentsRoot)
        .map((record) => record.name);
      if (work && contentsRoot === space.contents[0]) taken.push(workName);
      out.push(...(await this.straysIn(scopeId, contentsRoot, taken)));
    }
    return out;
  }
  /** The entries of a contents folder not named in `taken`. */
  private async straysIn(
    scopeId: string,
    contentsRoot: string,
    taken: string[],
  ): Promise<StrayEntry[]> {
    const parent = await this.parent({ scopeId, contentsRoot });
    if (!parent) return [];
    const names = new Set(taken.map(nameKey));
    const out: StrayEntry[] = [];
    for (const name of await fs.readdir(parent)) {
      if (names.has(nameKey(name))) continue;
      const entry = path.join(parent, name);
      const info = await fs.lstat(entry).catch(() => undefined);
      if (!info) continue;
      if (!info.isSymbolicLink()) {
        out.push({ contentsRoot, name, kind: info.isDirectory() ? 'folder' : 'file' });
        continue;
      }
      // Windows reports a junction's target with its \\?\ prefix.
      const value = (await fs.readlink(entry)).replace(/^\\\\\?\\/, '');
      const found = await fs.stat(entry).then(
        (item) => item.isDirectory(),
        () => false,
      );
      out.push({
        contentsRoot,
        name,
        kind: 'link',
        target: path.resolve(parent, value),
        ...(!found && { missing: true }),
      });
    }
    return out;
  }
  /** A stray as it is now, refusing a name a connection or the work folder has taken since. */
  private async stray(scopeId: string, contentsRoot: string, name: string) {
    const stray = (await this.strays(scopeId)).find(
      (item) => item.contentsRoot === contentsRoot && item.name === name,
    );
    if (!stray)
      throw Error(
        t(
          'この項目は見つからないか、接続として登録されています。',
          'This item is gone or registered as a connection.',
        ),
      );
    return { stray, entry: path.join((await this.parent({ scopeId, contentsRoot }))!, name) };
  }
  /**
   * Registers a stray link as a local connection under its own name, to the
   * folder it leads to or, when given, to `chosen`. The link stays when it
   * already leads to that folder, so connecting uses it again; otherwise it goes.
   */
  adoptStray(scopeId: string, contentsRoot: string, name: string, chosen?: string) {
    return this.mutate(async () => {
      const error = mountNameError(name);
      if (error) throw Error(error);
      const { stray, entry } = await this.stray(scopeId, contentsRoot, name);
      if (stray.kind !== 'link')
        throw Error(
          t(
            '接続として登録できるのはリンクだけです。',
            'Only a link can be registered as a connection.',
          ),
        );
      const records = await this.localDeclarations(scopeId);
      if (records.length >= 100)
        throw Error(
          t(
            '接続先は1スペースにつき100件まで登録できます。',
            'Each space can register up to 100 connections.',
          ),
        );
      const target = await this.localTarget(chosen ?? stray.target!);
      const record = localDeclaration.parse({
        schemaVersion: 1,
        mountId: randomUUID(),
        scopeId,
        provider: 'local',
        folderName: folderLabel(target),
        contentsRoot,
        name,
        access: 'read-write',
      });
      await this.assertNameFree(record);
      if (!(await this.pointsTo(entry, target))) await fs.unlink(entry);
      await this.writeLocal(scopeId, records, [...records, record]);
      await writeLocalJson(this.localBindingFile(scopeId, record.mountId), {
        scopeId,
        mountId: record.mountId,
        root: (await this.files.get(scopeId)).root,
        path: target,
      });
      return (await this.list(scopeId, false)).find((item) => item.mountId === record.mountId)!;
    });
  }
  /** Removes a stray: a link by itself, never what it leads to; anything else to the system trash. */
  async removeStray(scopeId: string, contentsRoot: string, name: string) {
    const refused = await this.mutate(async () => {
      const { stray, entry } = await this.stray(scopeId, contentsRoot, name);
      if (stray.kind === 'link') {
        await fs.unlink(entry);
        return undefined;
      }
      if (!this.trash) throw Error(t('ごみ箱を使えません。', 'The trash is not available.'));
      try {
        await this.trash(entry);
      } catch (error) {
        return {
          entry,
          directory: stray.kind === 'folder',
          error: error instanceof Error ? error : Error(String(error)),
        };
      }
      return undefined;
    });
    if (!refused) return;
    const confirmed = await this.confirmPermanentDelete?.({
      name,
      directory: refused.directory,
      reason: refused.error.message,
    });
    if (!confirmed)
      throw Error(
        t(
          `ゴミ箱に移せなかったため、削除しませんでした（${refused.error.message}）。`,
          `Not deleted: it could not be moved to the trash (${refused.error.message}).`,
        ),
      );
    await this.mutate(async () => {
      const { entry } = await this.stray(scopeId, contentsRoot, name);
      if (entry !== refused.entry)
        throw Error(t('削除する項目が変わりました。', 'The entry changed.'));
      await fs.rm(entry, { recursive: true });
    });
  }
  async close() {
    this.stopping = true;
    this.schedule();
    try {
      await this.queue.idle();
      for (const mounted of this.mounted.values())
        await this.unmount(mounted.attachment.scopeId, mounted.attachment.mountId);
    } catch (error) {
      this.stopping = false;
      this.schedule();
      throw error;
    }
  }
}
