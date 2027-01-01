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

/** A file's content, kept to compare, to show and to put back: its bytes when it is small enough. */
interface Content {
  /** As Git names a blob, so that a file and a commit compare. */
  oid: string;
  bytes?: Buffer;
  /** A link's bytes are its target's path. Neither it nor a submodule is put back. */
  special?: boolean;
  executable?: boolean;
  /** `executable` is Git's word alone, in a repository where it does not look at that bit. */
  unseenBit?: boolean;
}
/** One file as a run found it and left it, for taking the run's changes back (ADR 105). */
export interface RunCopy {
  scopeId: string;
  path: string;
  /** Undefined where there was no file. */
  before?: { bytes: Buffer; executable?: boolean; unseenBit?: boolean };
  /** The sha256 of what the run left, undefined where it left no file. */
  after?: { hash: string; executable?: boolean };
}
interface Repository {
  dir: string;
  top: string;
  /** When it was looked at, in the milliseconds of a file's times. */
  at: number;
  head?: string;
  /** What differed from the commit when the run started. */
  dirty: Map<string, Content | undefined>;
}

/** A larger file is told apart by its size and time alone. */
const textLimit = 512 * 1024;
/** What is kept of what differed at the start; past it a file is told apart, not shown. */
const keptBytes = 32 * 1024 * 1024;
/** The largest file a run's change of is taken back, and what the files of one run may hold. */
export const copyLimit = 5 * 1024 * 1024;
const copiesLimit = 64 * 1024 * 1024;
/** How long a run waits for its folders to be read before it starts without them. */
const openLimit = 3000;
/** A dirty tree larger than this is not compared: only what the run names is listed. */
const dirtyLimit = 2000;
const diffRows = 300;
const allDiffRows = 2000;

const git = new GitProcess();
const run = (cwd: string, args: string[]) => git.run(cwd, args, { inspection: true });

const textOf = (content?: Content) =>
  !content?.bytes || content.bytes.length > textLimit || content.bytes.subarray(0, 8000).includes(0)
    ? undefined
    : content.bytes.toString('utf8');
const sameContent = (a?: Content, b?: Content) =>
  a?.oid === b?.oid ||
  !!(a?.bytes && b?.bytes && !a.special === !b.special && a.bytes.equals(b.bytes));
/** Whether a file's `mode`, as a number or as Git writes it, lets it run. */
const executable = (mode: number) => (mode & 0o111 ? { executable: true } : {});

/**
 * A file under `root` as it is now. A link is never followed: what a run could point at is
 * not its work and may be private. The link itself is its target's path, as in Git.
 */
async function content(root: string, file: string): Promise<Content | undefined> {
  const info = await fs.lstat(file).catch(() => undefined);
  if (!info || !within(root, await real(path.dirname(file)))) return undefined;
  if (!info.isFile() && !info.isSymbolicLink()) return undefined;
  if (info.size > textLimit)
    return { oid: `${info.size}:${info.mtimeMs}`, ...executable(info.mode) };
  const bytes = info.isFile()
    ? await fs.readFile(file, { flag: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) })
    : Buffer.from(await fs.readlink(file));
  const oid = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  return { oid, bytes, ...(info.isFile() ? executable(info.mode) : { special: true }) };
}

/** A path as Git and the folders know it, through links, also for a file that is gone. */
export async function real(file: string): Promise<string> {
  try {
    return await fs.realpath(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(await real(parent), path.basename(file));
  }
}

/**
 * Whether a file came to be after `at`. One only moved or renamed keeps the time it was
 * made, and where the disk does not tell that time, the time of its content.
 */
export const madeSince = (
  info: { ctimeMs: number; birthtimeMs: number; mtimeMs: number } | undefined,
  at: number,
) => !!info && info.ctimeMs >= at && (info.birthtimeMs > 0 ? info.birthtimeMs : info.mtimeMs) >= at;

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
    const at = Date.now();
    const repository: Repository = { dir, top, at, head: await headOf(dir), dirty: new Map() };
    const paths = await changedPaths(repository);
    if (paths.length > dirtyLimit) return undefined;
    let kept = 0;
    for (let at = 0; at < paths.length; at += 32) {
      const files = paths.slice(at, at + 32);
      for (const [index, found] of (
        await Promise.all(files.map((file) => content(top, file)))
      ).entries()) {
        kept += found?.bytes?.length ?? 0;
        repository.dirty.set(files[index], kept > keptBytes && found ? { oid: found.oid } : found);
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

/** What Git answers about `files`, asked by their paths from `base`, some at a time. */
async function* asked(
  repository: Repository,
  files: string[],
  args: string[],
  base = repository.dir,
) {
  const paths = files.map((file) => path.relative(base, file).split(path.sep).join('/'));
  while (paths.length) {
    // A command line has room for some of a long list.
    const batch: string[] = [];
    for (let size = 0; paths.length && (!batch.length || size + paths.at(-1)!.length < 16_000);) {
      size += paths.at(-1)!.length + 1;
      batch.push(paths.pop()!);
    }
    for (const row of (await run(repository.dir, [...args, '--', ...batch])).split('\0'))
      if (row) yield row;
  }
}

/** How the commit a run started from held `files`, by path; one it did not hold is left out. */
async function committedEntries(repository: Repository, files: string[]) {
  const entries = new Map<string, { mode: string; oid: string }>();
  if (!repository.head) return entries;
  const args = ['ls-tree', '-z', '--full-tree', repository.head];
  for await (const row of asked(repository, files, args, repository.top)) {
    const [, mode, oid, name] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(row) ?? [];
    if (name) entries.set(path.join(repository.top, name), { mode, oid });
  }
  return entries;
}

/**
 * Those of `files` Git was told not to look at (`skip-worktree`, `assume-unchanged`): it
 * never lists them, so what they held when the run started is not the commit's.
 */
async function unwatched(repository: Repository, files: string[]) {
  const found = new Set<string>();
  for await (const row of asked(repository, files, ['ls-files', '-v', '-z']))
    if (/^[a-zS] /.test(row)) found.add(path.join(repository.dir, row.slice(2)));
  return found;
}

/** Those of `files` a rule of Git ignores, also when Git lists them because they were added. */
async function ruledOut(repository: Repository, files: string[]) {
  const names = files.map((file) => path.relative(repository.dir, file));
  const rows = await git.run(repository.dir, ['check-ignore', '--no-index', '-z', '--stdin'], {
    inspection: true,
    input: names.join('\0'),
    // Git ends with 1 when it ignores none of them.
    codes: [0, 1],
  });
  return new Set(
    rows
      .split('\0')
      .filter(Boolean)
      .map((name) => path.join(repository.dir, name)),
  );
}

/**
 * Whether Git compares the bit that lets a file run. It does not on a disk that keeps none,
 * as on Windows, where a commit's word and what the disk shows may differ with no change.
 */
const seesBit = (repository: Repository) =>
  run(repository.dir, ['config', '--bool', 'core.filemode']).then(
    (value) => value.trim() !== 'false',
    () => true,
  );

/** A file as a commit held it, in the form a checkout gives it. */
async function committed(
  repository: Repository,
  file: string,
  entry: { mode: string; oid: string },
  bit: boolean,
): Promise<Content> {
  const { mode, oid } = entry;
  const plain = mode.startsWith('100');
  const found = {
    oid,
    ...(plain ? executable(parseInt(mode, 8)) : { special: true }),
    ...(plain && !bit && { unseenBit: true }),
  };
  if (!plain && mode !== '120000') return found;
  try {
    const name = path.relative(repository.top, file).split(path.sep).join('/');
    const bytes = await git.bytes(
      repository.dir,
      plain
        ? // Git LFS would fetch the file over the network: its pointer is told apart below.
          [
            ...['-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process='],
            ...['-c', 'filter.lfs.required=false'],
            ...['cat-file', '--filters', `--path=${name}`, oid],
          ]
        : ['cat-file', 'blob', oid],
      { inspection: true, limit: copyLimit },
    );
    return bytes.subarray(0, 40).toString().startsWith('version https://git-lfs.github.com/')
      ? { ...found, special: true }
      : { ...found, bytes };
  } catch {
    return found;
  }
}

/**
 * Whether Git may now list a file it ignored before: a rule went, or one that takes a file
 * back in came. Such a file looks new and is not.
 */
function unignores(before: string, after: string) {
  const [was, now] = [new Set(textLines(before)), new Set(textLines(after))];
  return (
    [...was].some((line) => line.trim() && !line.startsWith('#') && !now.has(line)) ||
    [...now].some((line) => line.startsWith('!') && !was.has(line))
  );
}

/**
 * Each file under the run's temporary folder, which Git ignores, by its size and time; and
 * which files they are, to know one of them again at another place.
 */
async function listed(folder: string, known?: Set<number>) {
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
        if (info) known?.add(info.ino);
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
  /**
   * Another session of the run's task worked in its work folder meanwhile (ADR 112):
   * there too, only what this run's own steps name is its own.
   */
  shared = false;
  /** The files `changes` listed that can be taken back, as they were and as they are. */
  copies: RunCopy[] = [];

  private constructor(
    readonly folders: WatchedFolder[],
    private repositories: Repository[],
    private scratch:
      { dir: string; files: Map<string, string>; at: number; known: Set<number> } | undefined,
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
    const [at, known] = [Date.now(), new Set<number>()];
    return new RunWatch(
      there,
      repositories,
      temporary ? { dir: temporary, at, known, files: await listed(temporary, known) } : undefined,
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

  private folder(file: string): WatchedFolder | undefined {
    return this.folders
      .filter((item) => within(item.dir, file))
      .sort((a, b) => b.dir.length - a.dir.length)[0];
  }
  private place(file: string): { scopeId: string; path: string } | undefined {
    const folder = this.folder(file);
    if (!folder) return undefined;
    const inner = path.relative(folder.dir, file).split(path.sep).join('/');
    return { scopeId: folder.scopeId, path: folder.prefix ? `${folder.prefix}/${inner}` : inner };
  }

  async changes(): Promise<RunChange[]> {
    await this.resolve();
    const found = new Map<string, RunChange>();
    let rows = 0;
    /** What each file was, where that is known; undefined for no file. */
    const was = new Map<string, Content | undefined>();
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
      let entries: Awaited<ReturnType<typeof committedEntries>>;
      let hidden: Set<string>;
      let files: Set<string>;
      let bit = true;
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
        const named = [...this.named.keys()].filter((file) => within(repository.dir, file));
        files = new Set([...repository.dirty.keys(), ...listedNow, ...named]);
        const clean = [...files].filter((file) => !repository.dirty.has(file));
        entries = await committedEntries(repository, clean);
        hidden = await unwatched(repository, clean);
        if (entries.size) bit = await seesBit(repository);
      } catch {
        continue;
      }
      const start = async (file: string) => {
        if (repository.dirty.has(file)) return repository.dirty.get(file);
        const entry = entries.get(file);
        return entry && committed(repository, file, entry, bit);
      };
      let rules = false;
      for (const file of files)
        if (path.basename(file) === '.gitignore') {
          const [before, after] = [await start(file), await content(repository.top, file)];
          if (sameContent(before, after)) continue;
          rules ||= unignores(textOf(before) ?? '', textOf(after) ?? '');
        }
      /** Files that look new, and the contents that Undo puts back at another place. */
      const fresh: { file: string; oid: string; made: boolean }[] = [];
      const returning = new Set<string>();
      for (const file of files) {
        // One Git does not look at is told of by the run's own edit alone, further down.
        if (covered.has(file) || !mine(file) || hidden.has(file)) continue;
        const dirty = repository.dirty.has(file);
        const before = await start(file);
        const after = await content(repository.top, file);
        // Ignored by Git and there before: its state at the start is not known.
        if (!before && after && !dirty && !listedNow.has(file)) continue;
        covered.add(file);
        if (sameContent(before, after)) continue;
        const kind = !before ? 'added' : !after ? 'deleted' : 'modified';
        const [old, now] = [textOf(before), textOf(after)];
        add(
          file,
          kind,
          before ? old : now === undefined ? undefined : '',
          after ? now : old === undefined ? undefined : '',
        );
        if (before || dirty) {
          was.set(file, before);
          if (before?.bytes && !before.special) returning.add(before.oid);
        } else if (after && !rules) {
          const info = await fs.lstat(file).catch(() => undefined);
          const made = madeSince(info, repository.at) && !this.scratch?.known.has(info!.ino);
          fresh.push({ file, oid: after.oid, made });
        }
      }
      // A file that looks new may have been there: moved out of a place Git ignores, or
      // ignored and added all the same. Taking the run back removes only one the run made,
      // or one whose content goes back to where the run took it from.
      const ignored = fresh.length
        ? await ruledOut(
            repository,
            fresh.map((item) => item.file),
          ).catch(() => undefined)
        : new Set<string>();
      for (const { file, oid, made } of fresh)
        if (ignored && !ignored.has(file) && (made || returning.has(oid))) was.set(file, undefined);
    }
    if (this.scratch) {
      const now = await listed(this.scratch.dir);
      for (const [file, stamp] of now)
        if (this.scratch.files.get(file) !== stamp && !covered.has(file)) {
          if (this.shared && !this.named.has(file)) continue;
          covered.add(file);
          const added = !this.scratch.files.has(file);
          const after = added ? textOf(await content(this.scratch.dir, file)) : undefined;
          // One moved here from elsewhere was there before the run, and one a command of
          // another session made meanwhile is that session's, whatever this run did to it.
          const made = !this.shared || this.named.get(file)?.kind === 'added';
          if (
            added &&
            made &&
            madeSince(await fs.lstat(file).catch(() => undefined), this.scratch.at)
          )
            was.set(file, undefined);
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
    // A run that changed more than its list shows is not taken back in part.
    if (found.size <= runChangeLimit) await this.copy(found, was);
    return [...found.values()]
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, runChangeLimit);
  }

  /** Copies what can be taken back: what is known whole, and was written by this run alone. */
  private async copy(found: Map<string, RunChange>, was: Map<string, Content | undefined>) {
    let size = 0;
    for (const [file, { scopeId, path: inner }] of found) {
      const before = was.get(file);
      // A connected folder's files are not the vault's own.
      if (!was.has(file) || this.others.has(file) || this.folder(file)?.prefix) continue;
      if (before && (!before.bytes || before.special)) continue;
      // Its folder is a link now: what is there is another file.
      if ((await real(path.dirname(file))) !== path.dirname(file)) continue;
      const info = await fs.lstat(file).catch(() => undefined);
      if (info && (!info.isFile() || info.size > copyLimit)) continue;
      const bytes = info && (await fs.readFile(file).catch(() => undefined));
      if (info && !bytes) continue;
      size += before?.bytes?.length ?? 0;
      if (size > copiesLimit) return;
      this.copies.push({
        scopeId,
        path: inner,
        ...(before && {
          before: {
            bytes: before.bytes!,
            ...(before.executable && { executable: true }),
            ...(before.unseenBit && { unseenBit: true }),
          },
        }),
        ...(bytes && {
          after: {
            hash: createHash('sha256').update(bytes).digest('hex'),
            ...executable(info!.mode),
          },
        }),
      });
    }
  }
}
