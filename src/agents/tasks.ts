import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ifPresent, readLocalJson, writeLocalJson } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';
import { t } from '../domain/i18n';

const record = z.object({
  schemaVersion: z.literal(1),
  /** The conversation's id that began it: its Sandbox is that conversation's work folder. */
  id: z.uuid(),
  title: z.string().min(1).max(200),
  /** Named from the request it began with until the person names it. */
  titleSource: z.enum(['request', 'person']),
  createdAt: z.iso.datetime(),
  /**
   * Whose work its Sandbox is, settled as the task begins: a vault's (`vault:<id>`),
   * a workspace's for the irori agent with no centre (`workspace:<id>`), or the copy of
   * a vault on an SSH host for a workspace (`remote:<vault>@<workspace>`). A session
   * whose work is another's does not join the task.
   */
  place: z.string().min(1).max(200).optional(),
});
export type TaskRecord = z.infer<typeof record>;

/** A task's title as it is kept: one line, cut to what a record holds. */
export const taskTitle = (title: string) =>
  [...title.replace(/\s+/g, ' ').trim()].slice(0, 200).join('');

/**
 * What a device keeps of each task besides its Sandbox and its sessions (ADR 112): its
 * name. The Sandbox is the work folder of the same id, and the sessions are the
 * conversations that work there, so neither is written here. A record is a device's
 * own, as the folder it names is.
 */
export class TaskStore {
  private readonly folder: string;
  private readonly queue = new SerialQueue();

  constructor(
    dataDir: string,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {
    this.folder = path.join(dataDir, 'tasks');
  }

  private file(id: string) {
    return path.join(this.folder, z.uuid().parse(id).toLowerCase() + '.json');
  }
  private async read(id: string) {
    // A record that cannot be read is no record: the task is named again from what is known.
    const parsed = record.safeParse(await readLocalJson(this.file(id), null).catch(() => null));
    return parsed.success && parsed.data.id === id.toLowerCase() ? parsed.data : undefined;
  }

  get(id: string) {
    return this.queue.run(() => this.read(id));
  }
  /**
   * The task's record, made with this name when it has none: a task is named once,
   * from the request it began with. `made` says this call began it.
   */
  begin(id: string, title: string, place?: string) {
    return this.queue.run(async () => {
      const existing = await this.read(id);
      if (existing) return { record: existing, made: false };
      const made: TaskRecord = {
        schemaVersion: 1,
        id: id.toLowerCase(),
        title: taskTitle(title) || t('無題のタスク', 'Untitled task'),
        titleSource: 'request',
        createdAt: this.now(),
        ...(place && { place }),
      };
      await writeLocalJson(this.file(id), made);
      return { record: made, made: true };
    });
  }
  /** The name the person gives a task; one without a record yet gets it as its first. */
  rename(id: string, title: string) {
    return this.queue.run(async () => {
      const named = taskTitle(title);
      if (!named) throw Error('A task needs a name');
      const existing = await this.read(id);
      const next: TaskRecord = {
        schemaVersion: 1,
        id: id.toLowerCase(),
        createdAt: existing?.createdAt ?? this.now(),
        ...(existing?.place && { place: existing.place }),
        title: named,
        titleSource: 'person',
      };
      await writeLocalJson(this.file(id), next);
      return next;
    });
  }
  /**
   * Whose work a task's Sandbox is, on a record that is there: one that named none,
   * or a task that goes on in another place once its Sandbox here holds nothing.
   */
  setPlace(id: string, place: string) {
    return this.queue.run(async () => {
      const existing = await this.read(id);
      if (!existing || existing.place === place) return existing;
      const next: TaskRecord = { ...existing, place };
      await writeLocalJson(this.file(id), next);
      return next;
    });
  }
  /** Forgets a task whose Sandbox is gone. */
  remove(id: string) {
    return this.queue.run(async () => {
      await ifPresent(fs.unlink(this.file(id)));
    });
  }
}
