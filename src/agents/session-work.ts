import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { t } from '../domain/i18n';
import { sessionWorkNamespace } from '../domain/paths';
import { sandboxDays, sandboxDaysDefault } from '../domain/task';
import {
  ifPresent,
  isMissing,
  readLocalJson,
  writeExclusive,
  writeLocalJson,
} from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';

const day = 24 * 60 * 60 * 1000;
const record = z.object({
  base: z.string(),
  id: z.uuid(),
  identity: z.string(),
  token: z.uuid(),
  lastUse: z.number(),
  /**
   * The copy of a Sandbox on an SSH host that holds files the host does not have yet:
   * it is kept past its time until they are sent or the person deletes it.
   */
  pending: z.string().optional(),
  /**
   * What kind of work the folder is, from when it is made until it is gone (ADR 112
   * decision 5): work done here (`local`), this device's copy of a Sandbox kept by a
   * vault on an SSH host (`remote:<vault>`), or on that host the copy it keeps for
   * the person's device (`hosted`). A copy is written over by its other side, and
   * work done here is not: no session takes a folder as another kind.
   */
  place: z.string().min(1).max(200).optional(),
  /**
   * The task whose log the folder's facts are in, when it is not the folder's own id:
   * the folder of a task handed to a vault's agent is logged with the session that
   * handed it, also once that agent's conversation is deleted (ADR 112 decision 9).
   */
  log: z.uuid().optional(),
  /**
   * Kept past its time by a version before ADR 112 decision 7. Cleanup counts its days from
   * when it first meets it here, so that it goes as any folder does, announced and not at once.
   */
  protected: z.boolean().optional(),
  /** Cleanup has said what goes with the folder: it says so once for one going. */
  told: z.literal(true).optional(),
});
type WorkRecord = z.infer<typeof record>;

const directory = ({ base, id }: Pick<WorkRecord, 'base' | 'id'>) =>
  path.join(base, sessionWorkNamespace, id);
const marker = (token: string) => `# irori session work ${token}\n*\n`;
/** Whether a text is irori's marker, or as much of one as a disk took before it was full. */
const markerBegun = (text: string) => {
  const at = marker('').indexOf('\n');
  const token = text.slice(at, at + 36);
  return /^[0-9a-f-]*$/.test(token) && marker(token).startsWith(text);
};
const unsafe = () =>
  Error(
    t(
      'セッションの作業フォルダを安全に使用できません。',
      'The session work folder cannot be used safely.',
    ),
  );
/** What is said of a folder that is there without a record and holds more than irori's marker. */
const workUnrecorded = (folder: string) =>
  t(
    `作業フォルダ ${folder} に、irori の記録にないファイルがあります。`,
    `The work folder ${folder} holds files that irori has no record of.`,
  );
/** What a session is told when its work is not the kind its task's Sandbox is. */
export const workElsewhere = () =>
  t(
    'このタスクの Sandbox は、この会話の作業場所にありません。新しい会話で始めてください。',
    "This task's Sandbox is not where this conversation works. Start a new conversation.",
  );
/** What is said of a used folder that nobody is known to have worked in. */
export const workUnplaced = () =>
  t(
    'このタスクを始めた会話が残っていないため、新しいセッションを加えられません。',
    'No session can be added to this task: the conversation it began with is gone.',
  );
/** The vault a copy's unsent state names, for a record from before kinds were kept. */
const pendingPlace = (pending?: string) =>
  pending?.includes('/') ? `remote:${pending.slice(0, pending.indexOf('/'))}` : undefined;
/** Whether a work folder holds nothing but irori's own marker. */
export const sandboxEmpty = async (folder: string) =>
  (await fs.readdir(folder)).every((name) => name === '.gitignore');

/** Make just one level. Never accept a link where a directory should be. */
export async function ensureDirectory(folder: string) {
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

/**
 * Puts the marker back in a folder that is still the directory this device made. A
 * removal of its own took the marker with the first files it removed: one that was
 * refused or cut short leaves a folder that `owned` would not know again.
 */
async function remark(item: WorkRecord) {
  const folder = directory(item);
  if ((await identity(folder).catch(() => undefined)) !== item.identity) return;
  await fs
    .writeFile(path.join(folder, '.gitignore'), marker(item.token), { flag: 'wx' })
    .catch(() => {});
}

/**
 * Whether a folder that has no record is one whose making was cut short: nothing is in
 * it, or only irori's marker, whole or not. One with anything else is not irori's to take.
 */
async function begun(folder: string) {
  const names = await fs.readdir(folder);
  if (!names.length) return true;
  const file = path.join(folder, '.gitignore');
  if (!(await sandboxEmpty(folder)) || !(await fs.lstat(file)).isFile()) return false;
  return markerBegun(await fs.readFile(file, 'utf8'));
}

/** Makes a folder irori's own, under a marker of its own, for the record that is to follow. */
async function claim(base: string, id: string, lastUse: number): Promise<WorkRecord> {
  const folder = directory({ base, id });
  const item = { base, id, identity: await identity(folder), token: randomUUID(), lastUse };
  const file = path.join(folder, '.gitignore');
  // What a making cut short left of its marker.
  await fs.rm(file, { force: true });
  await writeExclusive(file, marker(item.token), undefined, false);
  return item;
}

/**
 * Takes back a folder just made that gets no record, so that the next try makes it anew.
 * Only irori's marker goes with it: one that holds anything else by now stays.
 */
async function unmake(folder: string, item?: WorkRecord) {
  try {
    if (item && (await sandboxEmpty(folder)) && (await owned(item)))
      await fs.unlink(path.join(folder, '.gitignore'));
    await fs.rmdir(folder);
  } catch {
    // Left with nothing but the marker, it is taken as new all the same.
  }
}

// Host services sharing a data directory must agree on which sessions are running.
const queue = new SerialQueue();
const active = new Map<string, number>();
/** Each record as last written here: the sessions of a task hold one folder and one record. */
const written = new Map<string, WorkRecord>();

/**
 * Whether a work folder has been used: it holds a file. What irori and a CLI keep
 * there by themselves, at the top under a name that starts with a dot, does not
 * count, and neither does an empty folder. A task and its Sandbox begin with the
 * first file (ADR 112 decision 3). A folder with more folders than `visits` is used.
 */
export async function sandboxUsed(folder: string, visits = 2000) {
  const pending = [folder];
  for (let seen = 0; pending.length; seen++) {
    if (seen >= visits) return true;
    const dir = pending.pop()!;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (dir === folder && entry.name.startsWith('.')) continue;
      if (!entry.isDirectory()) return true;
      pending.push(path.join(dir, entry.name));
    }
  }
  return false;
}

/** Who is told of the folders that go. */
interface Going {
  before?: (item: KeptWork) => Promise<void>;
  gone?: (id: string) => Promise<void>;
}
/** A work folder this device keeps: a task's Sandbox once it is used. */
export interface KeptWork {
  id: string;
  base: string;
  path: string;
  lastUse: number;
  /** What kind of work it is; unknown yet for a folder from before kinds were kept. */
  place?: string;
  /** The task whose log its facts are in, when that is not its own id. */
  log?: string;
  /** A session works there now. */
  busy?: true;
  /** It holds files its SSH host does not have yet, and is kept until they are sent. */
  unsent?: true;
}
const keptOf = (item: WorkRecord, file?: string): KeptWork => ({
  id: item.id,
  base: item.base,
  path: directory(item),
  lastUse: item.lastUse,
  ...((item.place ?? pendingPlace(item.pending)) && {
    place: item.place ?? pendingPlace(item.pending),
  }),
  ...(item.log && { log: item.log }),
  ...(file && active.has(file) && { busy: true as const }),
  ...(item.pending && { unsent: true as const }),
});
/** Why a Sandbox is not deleted now: a session works there. */
export const workInUse = () =>
  t(
    'セッションが Sandbox を使っています。終わってから行ってください。',
    'A session is using this Sandbox. Try again when it ends.',
  );
/** What is told of each folder that goes, and may refuse it. */
interface Going {
  /**
   * Hears of each folder that is there before it goes, once for one going; one it
   * refuses stays.
   */
  before?: (item: KeptWork) => Promise<void>;
  /**
   * Hears of an id once no folder of it is recorded any more, before any session can
   * take a folder of that id again.
   */
  gone?: (id: string) => Promise<void>;
}

/**
 * One temporary folder per task, including in user-chosen work folders: its id is
 * the conversation's that began it, and a conversation that joined a task works in
 * that task's folder (ADR 112 decision 2).
 * Only the device's own records enumerate deletion candidates. Never scan work.
 */
export class SessionWork {
  private readonly records: string;
  private readonly settings: string;

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.records = path.join(dataDir, 'session-work');
    this.settings = path.join(dataDir, 'sandbox.json');
  }
  /**
   * How many days a folder is kept after its last use: a setting of the device. On an SSH
   * host it is the longest of those the devices that attach to it have.
   */
  async days() {
    const { days, devices } = await this.chosen();
    return Math.max(...Object.values(devices ?? {}), days ?? 0) || sandboxDaysDefault;
  }
  private async chosen() {
    const kept = z
      .object({
        days: sandboxDays.optional(),
        devices: z.record(z.string(), sandboxDays).optional(),
      })
      .safeParse(await readLocalJson(this.settings, null).catch(() => null));
    return kept.success ? kept.data : {};
  }
  /** `device` is the one whose days these are, on a host that several attach to. */
  async chooseDays(days: number, device?: string) {
    sandboxDays.parse(days);
    await queue.run(async () => {
      const { devices } = await this.chosen();
      await writeLocalJson(
        this.settings,
        device === undefined ? { days } : { devices: { ...devices, [device]: days } },
      );
    });
    return this.days();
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

  /**
   * The folders this device keeps that `accept` takes. With `present`, only those
   * that are there and still the ones it made; without, also one whose drive is away.
   */
  private async kept(accept: (item: WorkRecord) => boolean, present = true) {
    const out: KeptWork[] = [];
    if (!(await ifPresent(fs.lstat(this.records)))?.isDirectory()) return out;
    for (const name of await fs.readdir(this.records)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = path.join(this.records, name);
      await queue.run(async () => {
        try {
          const item = await this.read(file);
          if (!accept(item) || (present && !(await owned(item)))) return;
          out.push(keptOf(item, file));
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
  /** Every folder kept that is there. */
  all() {
    return this.kept(() => true);
  }
  /** The folders kept by one id that are there, whichever work folder holds each. */
  find(id: string) {
    const wanted = id.toLowerCase();
    return this.kept((item) => item.id === wanted);
  }
  /**
   * Does `write` while a folder of the id is kept, and nothing once none is: in one
   * turn with the cleanup, which says that an id is gone inside its own.
   */
  whileKept<T>(id: string, write: () => Promise<T>) {
    return queue.run(async () => ((await this.left(id.toLowerCase())) ? write() : undefined));
  }
  /**
   * Writes down what a folder's record does not say yet, once somebody knows it: the
   * kind of a folder from before kinds were kept, and the task whose log its facts are
   * in. What says so, a conversation, may be gone the next time it is asked.
   */
  learn(known: KeptWork, facts: { place?: string; log?: string }) {
    return queue.run(async () => {
      const file = this.file(known.path);
      const item = await this.read(file);
      if (item.id !== known.id || !(await owned(item))) return;
      const log = facts.log?.toLowerCase();
      const next = {
        ...item,
        ...(!item.place && facts.place && { place: facts.place }),
        ...(!item.log && log && log !== item.id && { log }),
      };
      if (next.place === item.place && next.log === item.log) return;
      await writeLocalJson(file, next);
      written.set(file, next);
    });
  }
  /**
   * The folder of a task, or of a conversation that is in none. `place` is the kind
   * of work the session does there: a folder of another kind is refused, whatever
   * it holds, and a new one is of this kind for good. A folder from before kinds
   * were kept is of the kind its unsent state names; holding nothing, of the kind
   * asked for; otherwise of the kind `legacy` knows, and refused when nobody does.
   * `log` is the task whose log the folder's facts are in, when not its own id.
   * `shown` gives the folder's path inside its vault, for a refusal that names it.
   */
  acquire(
    base: string,
    workId: string,
    options: {
      place?: string;
      legacy?: (item: KeptWork) => Promise<string | undefined>;
      log?: string;
      shown?: (folder: string) => Promise<string | undefined>;
    } = {},
  ) {
    return queue.run(async () => {
      const id = z.uuid().parse(workId).toLowerCase();
      if (!path.isAbsolute(base) || !(await fs.lstat(base)).isDirectory()) throw unsafe();
      base = await fs.realpath(base);
      const folder = directory({ base, id });
      const file = this.file(folder);
      await ensureDirectory(this.records);
      await ensureDirectory(path.dirname(folder));
      const made = await ensureDirectory(folder);
      /** A folder made here whose marker or record the disk refuses does not stay without one. */
      const orUnmake = async <T>(step: Promise<T>, marked?: WorkRecord) => {
        try {
          return await step;
        } catch (error) {
          if (made) await unmake(folder, marked);
          throw error;
        }
      };
      let item: WorkRecord;
      if (made || !(await ifPresent(fs.lstat(file)))) {
        if (!made && !(await begun(folder)))
          throw Error(
            workUnrecorded((await options.shown?.(folder)) ?? `${sessionWorkNamespace}/${id}`),
          );
        item = await orUnmake(claim(base, id, this.now()));
      } else {
        item = await this.read(file);
        // A removal that was cut short is taken back by the session that comes for it.
        if (item.told) await remark(item);
        if (!(await owned(item))) throw unsafe();
        if (options.place) {
          const known =
            item.place ??
            pendingPlace(item.pending) ??
            ((await sandboxEmpty(folder)) ? options.place : await options.legacy?.(keptOf(item)));
          if (!known) throw Error(workUnplaced());
          if (known !== options.place) throw Error(workElsewhere());
        }
        item.lastUse = this.now();
        delete item.protected;
        // Used again: what goes with it at a later time is said then.
        delete item.told;
      }
      if (options.place) item.place = options.place;
      if (options.log && options.log.toLowerCase() !== id) item.log = options.log.toLowerCase();
      const write = async (next: WorkRecord) => {
        await writeLocalJson(file, next);
        written.set(file, next);
      };
      await orUnmake(write(item), item);
      active.set(file, (active.get(file) ?? 0) + 1);
      let released = false;
      const { token } = item;
      const update = (change: (latest: WorkRecord) => WorkRecord) =>
        queue.run(async () => {
          if (released) throw unsafe();
          const latest = await this.read(file);
          if (latest.token !== token || !(await owned(latest))) throw unsafe();
          await write(change(latest));
        });
      const now = () => written.get(file) ?? item;
      return {
        id,
        path: folder,
        get pending() {
          return now().pending;
        },
        /** The task whose log the folder's facts are in. */
        get log() {
          return now().log ?? id;
        },
        setPending: (pending?: string) => update((latest) => ({ ...latest, pending })),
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
            await write({ ...(await this.read(file)), lastUse: this.now() });
            written.delete(file);
          }),
      };
    });
  }

  /** Whether a record of the id is left, read with no turn of the queue taken. */
  private async left(id: string) {
    if (!(await ifPresent(fs.lstat(this.records)))?.isDirectory()) return false;
    for (const name of await fs.readdir(this.records)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const item = await this.read(path.join(this.records, name)).catch(() => undefined);
      if (item?.id === id) return true;
    }
    return false;
  }
  /**
   * Removes a folder this device made, and its record. The caller holds the queue's turn
   * and has looked at whether the folder may go.
   */
  private async removeFolder(file: string, item: WorkRecord, hears: Going) {
    const folder = directory(item);
    // The work folder may be on a removable drive. Keep its ownership
    // record until the drive is present, even when a mount point remains.
    if (!(await fs.lstat(path.dirname(folder))).isDirectory()) return false;
    if (await ifPresent(fs.lstat(folder))) {
      // A removal begun here and cut short, as when irori was quit, is gone on with.
      if (item.told) await remark(item);
      if (!(await owned(item))) return false;
      if (!item.told) {
        await hears.before?.(keptOf(item));
        // Said once: a folder that cannot be removed now is not said to go again.
        item.told = true;
        await writeLocalJson(file, item);
        // What stands there is looked at again after the wait: a link put in the
        // folder's place meanwhile is not this device's to remove.
        if (!(await owned(item))) return false;
      }
      try {
        await fs.rm(folder, { recursive: true });
      } catch (error) {
        // What could not be removed whole is still this device's own. Its marker is
        // put back where the removal took it, so that a later cleanup knows the
        // folder and removes the rest.
        await remark(item);
        throw error;
      }
    }
    await fs.unlink(file);
    written.delete(file);
    if (hears.gone && !(await this.left(item.id))) await hears.gone(item.id);
    return true;
  }
  /** Each record's file, as far as the device has any. */
  private async recordFiles() {
    if (!(await ifPresent(fs.lstat(this.records)))?.isDirectory()) return [];
    return (await fs.readdir(this.records))
      .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
      .map((name) => path.join(this.records, name));
  }
  /**
   * Removes the folders past their time, and gives the ids of those that went. Nothing
   * but a session at work there, and what its SSH host does not have yet, keeps one longer
   * (ADR 112 decision 7).
   */
  async cleanup(hears: Going = {}) {
    const gone: string[] = [];
    const lifetime = (await this.days()) * day;
    for (const file of await this.recordFiles())
      await queue.run(async () => {
        if (active.has(file)) return;
        try {
          const item = await this.read(file);
          if (item.protected) {
            const { protected: _before, ...rest } = item;
            await writeLocalJson(file, { ...rest, lastUse: this.now() });
            return;
          }
          if (item.pending || this.now() - item.lastUse < lifetime) return;
          if (await this.removeFolder(file, item, hears)) gone.push(item.id);
        } catch (error) {
          // A disconnected drive or damaged record must not stop the other cleanups.
          if (!isMissing(error)) console.warn('Could not clean up session work', String(error));
        }
      });
    return gone;
  }
  /** Runs `act` on each record of an id, in the queue's turn. */
  private async each(id: string, act: (file: string, item: WorkRecord) => Promise<void>) {
    const wanted = id.toLowerCase();
    for (const file of await this.recordFiles())
      await queue.run(async () => {
        const item = await this.read(file).catch(() => undefined);
        if (item?.id === wanted) await act(file, item);
      });
  }
  /** Counts the time of a task's folders from now. */
  touch(id: string) {
    return this.each(id, async (file, item) => {
      if (!(await owned(item).catch(() => false))) return;
      item.lastUse = this.now();
      await writeLocalJson(file, item);
      if (written.has(file)) written.set(file, item);
    });
  }
  /**
   * Removes a task's folders at once, as the person asks, also with files an SSH host
   * does not have yet. Refused while a session works in one; one that is no longer the
   * folder this device made is left alone. With `only`, the folder at that path and no other:
   * a task has another one where its vault's work folder was changed.
   */
  async remove(id: string, hears: Going = {}, only?: string) {
    const meant = (item: WorkRecord) => only === undefined || directory(item) === only;
    await this.each(id, async (file, item) => {
      if (meant(item) && active.has(file)) throw Error(workInUse());
    });
    await this.each(id, async (file, item) => {
      if (!meant(item)) return;
      if (active.has(file)) throw Error(workInUse());
      await this.removeFolder(file, item, hears);
    });
  }
}
