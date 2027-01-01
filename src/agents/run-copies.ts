import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { t } from '../domain/i18n';
import { unsavedDraft } from '../domain/note-drafts';
import type { RunFile, RunSide } from '../domain/run-changes';
import { owner } from '../domain/scopes';
import { writeProtected, type FileService } from '../host/files';
import { ifPresent, writeLocalFile, writeLocalJson } from '../host/local-json';
import { restoreFile } from '../host/put-back';
import { copyLimit, real, type RunCopy } from './run-changes';

/**
 * What one conversation keeps to take its runs back; the oldest runs go first, and none
 * stays past `age`: a copy holds what a file said before a run took it out.
 */
export const runCopiesLimit = { runs: 100, bytes: 200 * 1024 * 1024, age: 30 * 24 * 3600_000 };
/** A run's folder with no list in it is one being written, for this long. */
const unfinished = 3600_000;

const side = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  executable: z.boolean().optional(),
  unseenBit: z.boolean().optional(),
});
const copiedRun = z.object({
  scopeId: z.string(),
  conversationId: z.string(),
  /** The folders its files are in, by vault; the irori agent's is not a registered one. */
  roots: z.record(z.string(), z.string()),
  files: z.array(
    z.object({
      scopeId: z.string(),
      path: z.string(),
      before: side.optional(),
      after: side.optional(),
    }),
  ),
});
type CopiedRun = z.infer<typeof copiedRun>;
type CopiedFile = CopiedRun['files'][number];

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const id = /^[0-9a-f-]{36}$/;
/** The folders in `dir` named as a run or a conversation is. */
const folders = async (dir: string) =>
  (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => id.test(name));
/** A file with the bits that let it run, where it can be read, or without them. */
const runnable = (mode: number, on: boolean) => (on ? mode | ((mode & 0o444) >> 2) : mode & ~0o111);

/**
 * What runs' files held before them, kept on this device so that all a run changed can be
 * taken back (ADR 109): `<conversation>/<run>/run.json` and each content under its hash.
 * What a run left is copied only when it is taken back, to come again. Nothing here says
 * where a file stands: the file itself does, so one changed since is never written over.
 */
export class RunCopies {
  readonly root: string;
  /** Hashes of the files looked at, while their times and sizes stay the same. */
  private hashes = new Map<string, { stamp: string; hash: string }>();
  /** The conversation each kept run is of, read from the folders once. */
  private kept?: Promise<Map<string, string>>;
  constructor(private files: FileService) {
    this.root = path.join(files.dataDir, 'run-copies');
  }
  private conversation(conversationId: string) {
    if (!id.test(conversationId)) throw Error('Not a conversation');
    return path.join(this.root, conversationId);
  }
  private known() {
    return (this.kept ??= (async () => {
      const found = new Map<string, string>();
      for (const conversation of await folders(this.root))
        for (const run of await folders(path.join(this.root, conversation)))
          found.set(run, conversation);
      return found;
    })());
  }
  /** A kept run's folder. */
  private async dir(runId: string) {
    const conversation = id.test(runId) && (await this.known()).get(runId);
    if (!conversation) throw Error('Not a kept run');
    return path.join(this.root, conversation, runId);
  }

  async keep(
    runId: string,
    run: Pick<CopiedRun, 'scopeId' | 'conversationId' | 'roots'>,
    copies: RunCopy[],
  ) {
    if (!copies.length) return;
    if (!id.test(runId)) throw Error('Not a run');
    const dir = path.join(this.conversation(run.conversationId), runId);
    const known = await this.known();
    try {
      const files: CopiedFile[] = [];
      for (const { before, ...file } of copies) {
        const { bytes, ...rest } = before ?? {};
        const hash = bytes && sha256(bytes);
        if (hash) await writeLocalFile(path.join(dir, hash), bytes);
        files.push({ ...file, ...(hash && { before: { hash, ...rest } }) });
      }
      // Last, so that a run whose copies are not all here has none.
      await writeLocalJson(path.join(dir, 'run.json'), { ...run, files } satisfies CopiedRun);
      known.set(runId, run.conversationId);
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    await this.trim(run.conversationId);
  }
  private async read(runId: string): Promise<CopiedRun | undefined> {
    try {
      const text = await fs.readFile(path.join(await this.dir(runId), 'run.json'), 'utf8');
      return copiedRun.parse(JSON.parse(text));
    } catch {
      return undefined;
    }
  }
  private async drop(conversationId: string, runId?: string) {
    const dir = this.conversation(conversationId);
    await fs.rm(runId ? path.join(dir, runId) : dir, { recursive: true, force: true });
    const known = await this.known();
    for (const [run, conversation] of known)
      if (conversation === conversationId && (!runId || run === runId)) known.delete(run);
  }
  removeConversation(conversationId: string) {
    return this.drop(conversationId);
  }
  /**
   * Keeps of one conversation what the limits allow. A folder whose list is not there is
   * one a stop left half written, once it is old enough not to be one being written.
   */
  private async trim(conversationId: string, limit = runCopiesLimit, now = Date.now()) {
    const dir = this.conversation(conversationId);
    const kept: { id: string; size: number; at: number }[] = [];
    for (const run of await folders(dir)) {
      const at = (await ifPresent(fs.stat(path.join(dir, run, 'run.json'))))?.mtimeMs;
      const made = (await ifPresent(fs.stat(path.join(dir, run))))?.mtimeMs ?? now;
      if (at === undefined ? now - made > unfinished : now - at > limit.age) {
        await this.drop(conversationId, run);
        continue;
      }
      if (at === undefined) continue;
      let size = 0;
      for (const name of await fs.readdir(path.join(dir, run)))
        size += (await fs.stat(path.join(dir, run, name))).size;
      kept.push({ id: run, size, at });
    }
    let bytes = 0;
    for (const [index, run] of kept.sort((a, b) => b.at - a.at).entries()) {
      bytes += run.size;
      // The newest run stays whatever its size.
      if (index && (index >= limit.runs || bytes > limit.bytes))
        await this.drop(conversationId, run.id);
    }
    // Nothing left of it: its folder goes too.
    await fs.rmdir(dir).catch(() => {});
  }
  /**
   * At startup: drops what is too old and what a stop left half written. What is kept of a
   * conversation deleted elsewhere goes by its age: its history may only be out of reach.
   */
  async prune(now = Date.now()) {
    for (const conversation of await folders(this.root))
      await this.trim(conversation, runCopiesLimit, now);
  }

  /** Where a file is now; undefined when its vault is gone or a link leads elsewhere. */
  private async place(run: CopiedRun, file: CopiedFile) {
    const spaces = this.files.list();
    const space = spaces.find((item) => item.scopeId === file.scopeId);
    const folder = space?.root ?? (file.scopeId === run.scopeId && run.roots[file.scopeId]);
    if (!folder) return undefined;
    const root = await real(folder);
    const filename = path.join(root, file.path);
    // Another vault inside this one keeps its own files.
    const holder = owner(spaces, path.join(folder, file.path));
    if (holder ? holder !== space : space) return undefined;
    return (await real(path.dirname(filename))) === path.dirname(filename) ? filename : undefined;
  }
  /** The file there as a side is, null where there is none, undefined for anything else. */
  private async look(filename: string) {
    const info = await ifPresent(fs.lstat(filename));
    if (!info) return null;
    if (!info.isFile() || info.size > copyLimit) return undefined;
    const stamp = `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
    const executable = !!(info.mode & 0o111);
    const known = this.hashes.get(filename);
    if (known?.stamp === stamp) return { hash: known.hash, executable };
    const hash = sha256(await fs.readFile(filename));
    if (this.hashes.size > 5000) this.hashes.clear();
    this.hashes.set(filename, { stamp, hash });
    return { hash, executable };
  }
  /** Whether a side can be put there: no file, or one whose content is here. */
  private async has(runId: string, wanted: CopiedFile['before']) {
    return !wanted || !!(await ifPresent(fs.stat(path.join(await this.dir(runId), wanted.hash))));
  }
  private async at(
    runId: string,
    file: CopiedFile,
    filename: string | undefined,
  ): Promise<RunFile['at']> {
    if (!filename) return 'changed';
    const now = await this.look(filename).catch(() => undefined);
    if (now === undefined) return 'changed';
    // Whether it may run is the person's to change too, with its content as it was.
    const is = (side: CopiedFile['before']) =>
      now && side
        ? now.hash === side.hash && (!!side.unseenBit || now.executable === !!side.executable)
        : !now && !side;
    const at = is(file.after) ? 'after' : is(file.before) ? 'before' : undefined;
    if (!at || !(await this.has(runId, at === 'after' ? file.before : file.after)))
      return 'changed';
    // Words typed into it and not saved would be lost with it, or come back.
    const draft = await this.files.readDraft(file);
    if (draft && unsavedDraft(draft, now ? await fs.readFile(filename, 'utf8') : ''))
      return 'changed';
    return at;
  }

  /** Where a run's files stand; none when nothing was kept of it. */
  async list(scopeId: string, runId: string): Promise<RunFile[]> {
    const run = await this.read(runId);
    if (run?.scopeId !== scopeId) return [];
    return Promise.all(
      run.files.map(async (file) => ({
        scopeId: file.scopeId,
        path: file.path,
        at: await this.at(runId, file, await this.place(run, file).catch(() => undefined)),
      })),
    );
  }
  /** The vaults a run changed files of. */
  async scopes(scopeId: string, runId: string) {
    const run = await this.read(runId);
    if (run?.scopeId !== scopeId)
      throw Error(
        t('この実行の変更の控えがありません。', "There is no copy of this run's changes."),
      );
    return [...new Set(run.files.map((file) => file.scopeId))];
  }
  /**
   * Puts each file that still stands on the other side to `to`, and leaves the rest.
   * What the run left is kept before it goes. Those that could not be written are named.
   */
  async put(scopeId: string, runId: string, to: RunSide) {
    await this.scopes(scopeId, runId);
    const run = (await this.read(runId))!;
    const dir = await this.dir(runId);
    const from = to === 'before' ? 'after' : 'before';
    const failed: string[] = [];
    // What goes makes room first: a name may have changed only its letters' case.
    const files = [...run.files].sort((a, b) => Number(!!a[to]) - Number(!!b[to]));
    for (const file of files)
      await this.files
        .inTurn(async () => {
          const filename = await this.place(run, file);
          if ((await this.at(runId, file, filename)) !== from) return;
          const now = file[from] && (await fs.readFile(filename!));
          if (now && sha256(now) !== file[from]!.hash) return;
          if (now && (await writeProtected(filename!))) throw Error('read-only');
          const target = file[to];
          const bytes = target && (await fs.readFile(path.join(dir, target.hash)));
          if (bytes && sha256(bytes) !== target!.hash) throw Error('damaged');
          const kept = now && path.join(dir, file[from]!.hash);
          if (kept && !(await ifPresent(fs.stat(kept)))) await writeLocalFile(kept, now);
          if (bytes && !now) await fs.mkdir(path.dirname(filename!), { recursive: true });
          if (!(await restoreFile(filename!, bytes, now))) return;
          // Whether it may run goes with the side, as its content does.
          const runs = !!target?.executable;
          if (bytes && (now ? runs !== !!file[from]!.executable : runs))
            await fs.chmod(filename!, runnable((await fs.stat(filename!)).mode, runs));
        })
        .catch((error) => {
          console.warn('A run’s file could not be put back', String(error));
          failed.push(file.path);
        });
    if (failed.length) {
      const names = failed.slice(0, 5).join(t('、', ', '));
      const more = failed.length - 5;
      throw Error(
        t(
          `書き込めなかったファイル: ${names}${more > 0 ? ` ほか ${more} 件` : ''}`,
          `Could not be written: ${names}${more > 0 ? ` and ${more} more` : ''}`,
        ),
      );
    }
  }
}
