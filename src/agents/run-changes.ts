import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { lineDiff } from '../domain/line-diff';
import {
  countLines,
  runChangeLimit,
  textLines,
  type EditedFile,
  type RunChange,
} from '../domain/run-changes';
import { within } from '../domain/scopes';
import { GitProcess } from '../git/process';

/** A folder a run may write, and where its files are in a vault. */
export interface WatchedFolder {
  dir: string;
  scopeId: string;
  /** Its path inside the vault, empty for the vault's root. */
  prefix: string;
}

/** A file's content, kept to compare and to show: its bytes when it is small enough. */
interface Content {
  /** As Git names a blob, so that a file and a commit compare. */
  oid: string;
  text?: string;
}
interface Repository {
  dir: string;
  top: string;
  head?: string;
  /** What differed from the commit when the run started. */
  dirty: Map<string, Content | undefined>;
}

/** A larger file is told apart by its size and time alone. */
const textLimit = 512 * 1024;
/** The text kept of what differed at the start; past it a file is told apart, not shown. */
const keptText = 32 * 1024 * 1024;
/** How long a run waits for its folders to be read before it starts without them. */
const openLimit = 3000;
/** A dirty tree larger than this is not compared: only what the run names is listed. */
const dirtyLimit = 2000;
const diffRows = 300;
const allDiffRows = 2000;

const git = new GitProcess();
const run = (cwd: string, args: string[]) => git.run(cwd, args, { inspection: true });

const textOf = (bytes: Buffer) =>
  bytes.subarray(0, 8000).includes(0) ? undefined : bytes.toString('utf8');

/**
 * A file under `root` as it is now. A link is never followed: what a run could point at is
 * not its work and may be private. The link itself is its target's path, as in Git.
 */
async function content(root: string, file: string): Promise<Content | undefined> {
  const info = await fs.lstat(file).catch(() => undefined);
  if (!info || !within(root, await real(path.dirname(file)))) return undefined;
  if (!info.isFile() && !info.isSymbolicLink()) return undefined;
  if (info.size > textLimit) return { oid: `${info.size}:${info.mtimeMs}` };
  const bytes = info.isFile()
    ? await fs.readFile(file, { flag: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) })
    : Buffer.from(await fs.readlink(file));
  const oid = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  return { oid, text: textOf(bytes) };
}

/** A path as Git and the folders know it, through links, also for a file that is gone. */
async function real(file: string): Promise<string> {
  try {
    return await fs.realpath(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(await real(parent), path.basename(file));
  }
}

/** Git's and irori's own files are not what a run made. */
const own = (file: string) =>
  file.split(path.sep).some((part) => part === '.git' || part === '.irori');

async function changedPaths(repository: Repository) {
  const rows = await run(repository.dir, [
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    '--ignore-submodules=all',
    '--',
    '.',
  ]);
  return rows
    .split('\0')
    .filter(Boolean)
    .map((row) => path.join(repository.top, row.slice(3)));
}
const headOf = (dir: string) =>
  run(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
    (oid) => oid.trim() || undefined,
    () => undefined,
  );

async function openRepository(dir: string): Promise<Repository | undefined> {
  try {
    const top = await real((await run(dir, ['rev-parse', '--show-toplevel'])).trim());
    const repository: Repository = { dir, top, head: await headOf(dir), dirty: new Map() };
    const paths = await changedPaths(repository);
    if (paths.length > dirtyLimit) return undefined;
    let kept = 0;
    for (let at = 0; at < paths.length; at += 32) {
      const files = paths.slice(at, at + 32);
      for (const [index, found] of (
        await Promise.all(files.map((file) => content(top, file)))
      ).entries()) {
        kept += found?.text?.length ?? 0;
        repository.dirty.set(files[index], kept > keptText && found ? { oid: found.oid } : found);
      }
    }
    return repository;
  } catch {
    // No repository, no Git, or Git the person has not allowed here.
    return undefined;
  }
}

async function openRepositories(folders: WatchedFolder[]) {
  const repositories: Repository[] = [];
  for (const { dir } of folders) {
    // A folder inside one already watched is watched with it, unless it has its own.
    if (
      repositories.some((item) => within(item.dir, dir)) &&
      !(await fs.stat(path.join(dir, '.git')).catch(() => undefined))
    )
      continue;
    const repository = await openRepository(dir);
    if (repository) repositories.push(repository);
  }
  return repositories;
}

/** A file as a commit held it. */
async function committed(repository: Repository, head: string | undefined, file: string) {
  if (!head) return undefined;
  const name = `${head}:${path.relative(repository.top, file).split(path.sep).join('/')}`;
  try {
    const oid = (await run(repository.dir, ['rev-parse', '--verify', '--quiet', name])).trim();
    const size = Number(await run(repository.dir, ['cat-file', '-s', oid]));
    if (size > textLimit) return { oid };
    const text = await run(repository.dir, ['cat-file', 'blob', oid]);
    return { oid, text: text.includes('\0') ? undefined : text };
  } catch {
    return undefined;
  }
}

/** Each file under the run's temporary folder, which Git ignores, by its size and time. */
async function listed(folder: string) {
  const files = new Map<string, string>();
  const queue = [folder];
  while (queue.length && files.size < dirtyLimit) {
    const dir = queue.shift()!;
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) queue.push(file);
      else if (entry.isFile() && entry.name !== '.gitignore') {
        const info = await fs.stat(file).catch(() => undefined);
        if (info) files.set(file, `${info.size}:${info.mtimeMs}`);
      }
    }
  }
  return files;
}

/**
 * What one run changes in its folders (ADR 105): the files its own edits name, and what
 * Git sees differ since it started. What another run or the person wrote meanwhile is not
 * its own, and while another run works in the same folders only what this one names is.
 */
export class RunWatch {
  private edits: EditedFile[] = [];
  private written: string[] = [];
  private named = new Map<string, EditedFile>();
  private others = new Set<string>();
  /** Another run worked in these folders meanwhile. */
  crowded = false;

  private constructor(
    readonly folders: WatchedFolder[],
    private repositories: Repository[],
    private scratch: { dir: string; files: Map<string, string> } | undefined,
    /** Folders irori itself writes while a run works, such as the conversations'. */
    private skipped: string[],
  ) {}

  static async open(folders: WatchedFolder[], scratch?: string, skipped: string[] = []) {
    const there: WatchedFolder[] = [];
    for (const folder of folders) there.push({ ...folder, dir: await real(folder.dir) });
    // A slow disk or a very large tree: only what the run's own steps name is listed.
    let slow: NodeJS.Timeout | undefined;
    const repositories = await Promise.race([
      openRepositories(there),
      new Promise<Repository[]>((resolve) => (slow = setTimeout(resolve, openLimit, []))),
    ]);
    clearTimeout(slow);
    const temporary = scratch ? await real(scratch) : undefined;
    return new RunWatch(
      there,
      repositories,
      temporary ? { dir: temporary, files: await listed(temporary) } : undefined,
      await Promise.all(skipped.map(real)),
    );
  }

  /** Whether two runs may write the same files. */
  overlaps(other: RunWatch) {
    return this.folders.some((a) =>
      other.folders.some((b) => within(a.dir, b.dir) || within(b.dir, a.dir)),
    );
  }

  /** A file this run's own step edited, by its absolute path. */
  name(edit: EditedFile) {
    this.edits.push(edit);
  }

  /** A file another run or the person wrote while this one worked. */
  foreign(file: string) {
    this.written.push(file);
  }

  /** The paths told of, as the folders know them. */
  private async resolve() {
    const sum = (a?: number, b?: number) =>
      a === undefined || b === undefined ? undefined : a + b;
    for (const edit of this.edits.splice(0)) {
      const file = await real(edit.path);
      const before = this.named.get(file);
      this.named.set(file, {
        path: file,
        kind: edit.kind === 'deleted' ? 'deleted' : (before?.kind ?? edit.kind),
        added: before ? sum(before.added, edit.added) : edit.added,
        removed: before ? sum(before.removed, edit.removed) : edit.removed,
      });
    }
    for (const file of this.written.splice(0)) this.others.add(await real(file));
  }

  private ignored(file: string) {
    return own(file) || this.skipped.some((folder) => within(folder, file));
  }

  private place(file: string): { scopeId: string; path: string } | undefined {
    const folder = this.folders
      .filter((item) => within(item.dir, file))
      .sort((a, b) => b.dir.length - a.dir.length)[0];
    if (!folder) return undefined;
    const inner = path.relative(folder.dir, file).split(path.sep).join('/');
    return { scopeId: folder.scopeId, path: folder.prefix ? `${folder.prefix}/${inner}` : inner };
  }

  async changes(): Promise<RunChange[]> {
    await this.resolve();
    const found = new Map<string, RunChange>();
    let rows = 0;
    const add = (file: string, kind: RunChange['kind'], before?: string, after?: string) => {
      const place = this.place(file);
      if (!place || this.ignored(file)) return;
      const change: RunChange = { ...place, kind };
      if (before !== undefined && after !== undefined) {
        const [a, b] = [textLines(before), textLines(after)];
        Object.assign(change, countLines(a, b));
        const diff = !a.length
          ? b.map((text) => ({ kind: '+' as const, text }))
          : !b.length
            ? a.map((text) => ({ kind: '-' as const, text }))
            : lineDiff(a.join('\n'), b.join('\n'));
        if (diff.length <= diffRows && rows + diff.length <= allDiffRows) {
          change.diff = diff;
          rows += diff.length;
        }
      }
      found.set(file, change);
    };
    const covered = new Set<string>();
    const mine = (file: string) =>
      this.named.has(file) || (!this.crowded && !this.others.has(file));
    for (const repository of this.repositories) {
      /** What Git lists as differing now, or as committed since the run started. */
      let listedNow: Set<string>;
      try {
        listedNow = new Set(await changedPaths(repository));
        const head = await headOf(repository.dir);
        if (repository.head && head && head !== repository.head)
          for (const name of (
            await run(repository.dir, [
              'diff',
              '--name-only',
              '--no-renames',
              '-z',
              repository.head,
              head,
              '--',
              '.',
            ])
          ).split('\0'))
            if (name) listedNow.add(path.join(repository.top, name));
      } catch {
        continue;
      }
      const named = [...this.named.keys()].filter((file) => within(repository.dir, file));
      for (const file of new Set([...repository.dirty.keys(), ...listedNow, ...named])) {
        if (covered.has(file) || !mine(file)) continue;
        const dirty = repository.dirty.has(file);
        const before = dirty
          ? repository.dirty.get(file)
          : await committed(repository, repository.head, file);
        const after = await content(repository.top, file);
        // Ignored by Git and there before: its state at the start is not known.
        if (!before && after && !dirty && !listedNow.has(file)) continue;
        covered.add(file);
        if (before?.oid === after?.oid) continue;
        const kind = !before ? 'added' : !after ? 'deleted' : 'modified';
        add(
          file,
          kind,
          before ? before.text : after?.text === undefined ? undefined : '',
          after ? after.text : before?.text === undefined ? undefined : '',
        );
      }
    }
    if (this.scratch) {
      const now = await listed(this.scratch.dir);
      for (const [file, stamp] of now)
        if (this.scratch.files.get(file) !== stamp && !covered.has(file)) {
          covered.add(file);
          const added = !this.scratch.files.has(file);
          const after = added ? (await content(this.scratch.dir, file))?.text : undefined;
          add(file, added ? 'added' : 'modified', after === undefined ? undefined : '', after);
        }
    }
    // Where neither could tell, the edit steps' own words do.
    for (const [file, edit] of this.named) {
      if (covered.has(file)) continue;
      const here = !!(await fs.stat(file).catch(() => undefined))?.isFile();
      const place = this.place(file);
      if (!place || this.ignored(file) || (!here && edit.kind !== 'deleted')) continue;
      found.set(file, {
        ...place,
        kind: here ? (edit.kind === 'added' ? 'added' : 'modified') : 'deleted',
        ...(edit.added !== undefined && { added: edit.added }),
        ...(edit.removed !== undefined && { removed: edit.removed }),
      });
    }
    return [...found.values()]
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, runChangeLimit);
  }
}
