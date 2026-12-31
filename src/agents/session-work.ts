import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { t } from '../domain/i18n';
import { ifPresent, isMissing, readLocalJson, writeLocalJson } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';

export const sessionWorkNamespace = '.irori-sessions';
const lifetime = 7 * 24 * 60 * 60 * 1000;
const record = z.object({
  base: z.string(),
  id: z.uuid(),
  identity: z.string(),
  token: z.uuid(),
  lastUse: z.number(),
  protected: z.boolean().optional(),
  pending: z.string().optional(),
});
type WorkRecord = z.infer<typeof record>;

const directory = ({ base, id }: Pick<WorkRecord, 'base' | 'id'>) =>
  path.join(base, sessionWorkNamespace, id);
const marker = (token: string) => `# irori session work ${token}\n*\n`;
const unsafe = () =>
  Error(
    t(
      'セッションの作業フォルダを安全に使用できません。',
      'The session work folder cannot be used safely.',
    ),
  );

/** Make just one level. Never accept a link where a directory should be. */
async function ensureDirectory(folder: string) {
  try {
    await fs.mkdir(folder, { mode: 0o700 });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (!(await fs.lstat(folder)).isDirectory()) throw unsafe();
    return false;
  }
}

async function identity(folder: string) {
  const info = await fs.lstat(folder, { bigint: true });
  if (!info.isDirectory() || (await fs.realpath(folder)) !== folder) throw unsafe();
  return `${info.dev}:${info.ino}:${info.birthtimeNs}`;
}

/** A directory replaced at the same name, even with copied files, is left alone. */
async function owned(item: WorkRecord) {
  const folder = directory(item);
  if ((await identity(folder)) !== item.identity) return false;
  const file = path.join(folder, '.gitignore');
  const info = await fs.lstat(file);
  return (
    info.isFile() &&
    info.size === marker(item.token).length &&
    (await fs.readFile(file, 'utf8')) === marker(item.token)
  );
}

// Host services sharing a data directory must agree on which sessions are running.
const queue = new SerialQueue();
const active = new Map<string, number>();

/**
 * Whether a work folder has been used: it holds something besides what irori and a
 * CLI keep there by themselves, whose names start with a dot. A task and its Sandbox
 * begin with the first such file (ADR 112 decision 3).
 */
export async function sandboxUsed(folder: string) {
  const names = await fs.readdir(folder).catch(() => [] as string[]);
  return names.some((name) => !name.startsWith('.'));
}

/** A work folder this device keeps: a task's Sandbox once it is used. */
export interface KeptWork {
  id: string;
  base: string;
  path: string;
  lastUse: number;
}

/**
 * One temporary folder per task, including in user-chosen work folders: its id is
 * the conversation's that began it, and a conversation that joined a task works in
 * that task's folder (ADR 112 decision 2).
 * Only the device's own records enumerate deletion candidates. Never scan work.
 */
export class SessionWork {
  private readonly records: string;

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.records = path.join(dataDir, 'session-work');
  }

  private file(folder: string) {
    return path.join(this.records, createHash('sha256').update(folder).digest('hex') + '.json');
  }

  private async read(file: string) {
    if (!(await fs.lstat(file)).isFile()) throw unsafe();
    const item = record.parse(await readLocalJson(file, null));
    if (!path.isAbsolute(item.base) || this.file(directory(item)) !== file) throw unsafe();
    return item;
  }

  /** The folders this device keeps that `accept` takes, each still the one it made. */
  private async kept(accept: (item: WorkRecord) => boolean) {
    const out: KeptWork[] = [];
    if (!(await ifPresent(fs.lstat(this.records)))?.isDirectory()) return out;
    for (const name of await fs.readdir(this.records)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = path.join(this.records, name);
      await queue.run(async () => {
        try {
          const item = await this.read(file);
          if (!accept(item) || !(await owned(item))) return;
          out.push({ id: item.id, base: item.base, path: directory(item), lastUse: item.lastUse });
        } catch {
          // A folder that is away, replaced or damaged is not listed; cleanup decides on it.
        }
      });
    }
    return out;
  }
  /** The folders kept in one work folder. */
  async under(base: string): Promise<KeptWork[]> {
    const real = await ifPresent(fs.realpath(base));
    return real ? this.kept((item) => item.base === real) : [];
  }
  /** The folders kept by one id, whichever work folder holds each. */
  find(id: string) {
    const wanted = id.toLowerCase();
    return this.kept((item) => item.id === wanted);
  }
  acquire(base: string, workId: string) {
    return queue.run(async () => {
      const id = z.uuid().parse(workId).toLowerCase();
      if (!path.isAbsolute(base) || !(await fs.lstat(base)).isDirectory()) throw unsafe();
      base = await fs.realpath(base);
      const folder = directory({ base, id });
      const file = this.file(folder);
      await ensureDirectory(this.records);
      await ensureDirectory(path.dirname(folder));
      let item: WorkRecord;
      if (await ensureDirectory(folder)) {
        item = {
          base,
          id,
          identity: await identity(folder),
          token: randomUUID(),
          lastUse: this.now(),
        };
        await fs.writeFile(path.join(folder, '.gitignore'), marker(item.token), { flag: 'wx' });
      } else {
        item = await this.read(file);
        if (!(await owned(item))) throw unsafe();
        item.lastUse = this.now();
      }
      await writeLocalJson(file, item);
      active.set(file, (active.get(file) ?? 0) + 1);
      let released = false;
      // A reported deliverable is not disposable until the destination is verified.
      const update = (changes: Partial<Pick<WorkRecord, 'protected' | 'pending'>>) =>
        queue.run(async () => {
          if (released) throw unsafe();
          const latest = await this.read(file);
          if (latest.token !== item.token || !(await owned(latest))) throw unsafe();
          await writeLocalJson(file, { ...latest, ...changes });
          Object.assign(item, changes);
        });
      return {
        id,
        path: folder,
        get protected() {
          return !!item.protected;
        },
        get pending() {
          return item.pending;
        },
        setPending: (pending?: string) => update({ pending }),
        protect: () => update({ protected: true }),
        unprotect: () => update({ protected: false }),
        release: () =>
          queue.run(async () => {
            if (released) return;
            released = true;
            const remaining = active.get(file)! - 1;
            if (remaining) {
              active.set(file, remaining);
              return;
            }
            active.delete(file);
            const latest = await this.read(file);
            await writeLocalJson(file, { ...latest, lastUse: this.now() });
          }),
      };
    });
  }

  /** Removes the folders past their time, and gives the ids of those that went. */
  async cleanup() {
    const gone: string[] = [];
    if (!(await ifPresent(fs.lstat(this.records)))?.isDirectory()) return gone;
    for (const name of await fs.readdir(this.records)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = path.join(this.records, name);
      await queue.run(async () => {
        if (active.has(file)) return;
        try {
          const item = await this.read(file);
          if (item.pending || item.protected || this.now() - item.lastUse < lifetime) return;
          const folder = directory(item);
          // The work folder may be on a removable drive. Keep its ownership
          // record until the drive is present, even when a mount point remains.
          if (!(await fs.lstat(path.dirname(folder))).isDirectory()) return;
          if (await ifPresent(fs.lstat(folder))) {
            if (!(await owned(item))) return;
            await fs.rm(folder, { recursive: true });
          }
          await fs.unlink(file);
          gone.push(item.id);
        } catch (error) {
          // A disconnected drive or damaged record must not stop the other cleanups.
          if (!isMissing(error)) console.warn('Could not clean up session work', String(error));
        }
      });
    }
    return gone;
  }
}
