import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ifPresent, readLocalJson, writeLocalJson } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';
import { t } from '../domain/i18n';
import { taskResult, taskResultLimit, type ResultPlace, type TaskResult } from '../domain/task';

const record = z.object({
  schemaVersion: z.literal(1),
  /** The conversation's id that began it: its Sandbox is that conversation's work folder. */
  id: z.uuid(),
  title: z.string().min(1).max(200),
  /** Named from the request it began with until the person names it. */
  titleSource: z.enum(['request', 'person']),
  createdAt: z.iso.datetime(),
  /** The destinations its agents named and what was taken out of its Sandbox. */
  results: z.array(taskResult).max(taskResultLimit).optional(),
  /** When the person closed it, until a session of it is given something again. */
  closedAt: z.iso.datetime().optional(),
});
export type TaskRecord = z.infer<typeof record>;

/** A task's title as it is kept: one line, cut to what a record holds. */
export const taskTitle = (title: string) =>
  [...title.replace(/\s+/g, ' ').trim()].slice(0, 200).join('');

const samePlace = (a: ResultPlace | undefined, b: ResultPlace | undefined) =>
  !!a && !!b && a.scopeId === b.scopeId && a.path === b.path;
/** Whether two results are one: of the same file, or going to the same place. */
const sameResult = (a: TaskResult, b: TaskResult) =>
  (a.file !== undefined && a.file === b.file) || samePlace(a.to, b.to ?? b.taken);

/**
 * What a device keeps of each task besides its Sandbox and its sessions (ADR 112): its
 * name, where its results go and went, and whether it was closed. The Sandbox is the work folder of the same id, and the sessions are the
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
  begin(id: string, title: string) {
    return this.queue.run(async () => {
      const existing = await this.read(id);
      if (existing) return { record: existing, made: false };
      const made: TaskRecord = {
        schemaVersion: 1,
        id: id.toLowerCase(),
        title: taskTitle(title) || t('無題のタスク', 'Untitled task'),
        titleSource: 'request',
        createdAt: this.now(),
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
        ...existing,
        schemaVersion: 1,
        id: id.toLowerCase(),
        createdAt: existing?.createdAt ?? this.now(),
        title: named,
        titleSource: 'person',
      };
      await writeLocalJson(this.file(id), next);
      return next;
    });
  }
  /**
   * Writes down a result of a task that has a record: a destination named for a file, in
   * place of the one named before, or where it was taken. The oldest go past the limit,
   * those still in the Sandbox last.
   */
  result(id: string, result: TaskResult) {
    return this.change(id, (existing) => {
      const before = existing.results ?? [];
      const known = before.find((item) => sameResult(item, result));
      const merged = {
        ...known,
        ...result,
        // A new destination is for what will be made: where an earlier one went is past.
        ...(result.to && !result.taken && { taken: undefined }),
      };
      const results = [...before.filter((item) => item !== known), merged];
      while (results.length > taskResultLimit) {
        const taken = results.findIndex((item) => item.taken);
        results.splice(Math.max(0, taken), 1);
      }
      return { ...existing, results };
    });
  }
  /** Closes a task, or opens it again; says whether that changed it. */
  async setClosed(id: string, closed: boolean) {
    let changed = false;
    await this.change(id, (existing) => {
      changed = !!existing.closedAt !== closed;
      const { closedAt: _before, ...open } = existing;
      return changed ? { ...open, ...(closed && { closedAt: this.now() }) } : existing;
    });
    return changed;
  }
  private change(id: string, next: (existing: TaskRecord) => TaskRecord) {
    return this.queue.run(async () => {
      const existing = await this.read(id);
      if (!existing) return undefined;
      const made = next(existing);
      if (made !== existing) await writeLocalJson(this.file(id), record.parse(made));
      return made;
    });
  }
  /** Forgets a task whose Sandbox is gone. */
  remove(id: string) {
    return this.queue.run(async () => {
      await ifPresent(fs.unlink(this.file(id)));
    });
  }
}
