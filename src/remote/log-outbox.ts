import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { WorkLog } from '../agents/work-log';
import { workLogEntry } from '../domain/work-log';
import { ifPresent, readRecord, setAside, writeLocalJson } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';

// The work log of a vault on an SSH host is on the person's device, with that of their
// other vaults (ADR 112 decision 9). Its runs end on the host, whether a device is
// attached or not, so the host keeps each fact here until a device has written it down.

/** One fact on its way from a vault's host to the log on the person's device. */
export const sentLogEntry = z.object({
  /** The vault whose agent did the work: a device takes the facts of the vaults it lists. */
  scopeId: z.uuid(),
  /**
   * The log it belongs in, as the host knows it: a task of the vault's own, or the
   * conversation on the person's device that handed the work.
   */
  task: z.uuid(),
  /** What the conversation the log is named by is called, when it is one of the host's. */
  title: z.string().max(200).optional(),
  entry: workLogEntry,
});
export type SentLogEntry = z.infer<typeof sentLogEntry>;

/** Named by its time, so that the files of the folder stand in the order things happened. */
const fileName = /^\d{4}-\d{2}-\d{2}T[\d-]+Z-[0-9a-f-]{36}$/;
export const waitingLogId = z.string().max(100).regex(fileName);
export const waitingLogEntry = sentLogEntry.extend({ id: waitingLogId });
export type WaitingLogEntry = z.infer<typeof waitingLogEntry>;

/** How much is sent at once, in bytes of the files it is read from. */
const sentAtOnce = 4 * 1024 * 1024;

export class LogOutbox {
  private readonly queue = new SerialQueue();
  constructor(private readonly folder: string) {}

  private file(id: string) {
    return path.join(this.folder, `${waitingLogId.parse(id)}.json`);
  }
  async add(item: SentLogEntry) {
    const value = sentLogEntry.parse(item);
    const id = `${value.entry.at.replace(/[:.]/g, '-')}-${randomUUID()}`;
    await writeLocalJson(this.file(id), value);
  }
  /** What waits of these vaults, oldest first: as much as is sent at once, and at least one. */
  waiting(scopeIds: readonly string[]) {
    return this.queue.run(async () => {
      const names = (await ifPresent(fs.readdir(this.folder))) ?? [];
      const found: WaitingLogEntry[] = [];
      let bytes = 0;
      for (const name of names.sort()) {
        const id = name.endsWith('.json') ? name.slice(0, -'.json'.length) : '';
        if (!fileName.test(id)) continue;
        const item = await readRecord(
          this.file(id),
          undefined,
          (value) => ({ value: sentLogEntry.parse(value) as SentLogEntry | undefined }),
          { limit: sentAtOnce },
        );
        if (!item || !scopeIds.includes(item.scopeId)) continue;
        bytes += Buffer.byteLength(JSON.stringify(item));
        if (found.length && bytes > sentAtOnce) break;
        found.push({ id, ...item });
      }
      return found;
    });
  }
  /** Forgets what a device has written down. */
  taken(ids: readonly string[]) {
    return this.queue.run(async () => {
      for (const id of ids) await fs.rm(this.file(id), { force: true });
    });
  }
  /**
   * Takes over the logs a vault host kept in its own data before it sent them to the
   * person's device. Cut short, it begins again with the files that are left: a fact sent
   * twice is written down once. A log that holds more than irori reads is kept beside.
   */
  async adopt(folder: string) {
    const log = new WorkLog(folder);
    for (const name of (await ifPresent(fs.readdir(folder))) ?? []) {
      const task = name.endsWith('.md') ? name.slice(0, -'.md'.length) : '';
      if (!z.uuid().safeParse(task).success) continue;
      const { entries, damaged } = await log.read(task);
      const runs = entries.filter((entry) => entry.type === 'run');
      // An entry of a deletion names no vault: it is of the vault its log's runs are of.
      const scopeId = runs[0]?.session.owner.id;
      if (!scopeId) continue;
      const title = runs.filter((entry) => entry.session.id === task).at(-1)?.session.title;
      for (const entry of entries)
        await this.add({
          scopeId: entry.type === 'run' ? entry.session.owner.id : scopeId,
          task,
          ...(title && { title }),
          entry,
        });
      const file = path.join(folder, name);
      if (damaged) await setAside(file);
      await fs.rm(file, { force: true });
    }
  }
}
