import { z } from 'zod';
import { agentIds } from './types';

/** A session of a task: a conversation that works in the task's Sandbox. */
export const taskSession = z.object({
  id: z.uuid(),
  agent: z.enum(agentIds),
  title: z.string().max(200),
  /** Whose conversation it is: a vault's own agent's, or the irori agent's. */
  owner: z.enum(['vault', 'irori-agent']),
  running: z.boolean(),
  archived: z.boolean(),
});
export type TaskSession = z.infer<typeof taskSession>;

/** A place a result is saved in: a path inside a vault, as its Knowledge or its Contents shows it. */
export const resultPlace = z.object({ scopeId: z.uuid(), path: z.string().min(1).max(4096) });
export type ResultPlace = z.infer<typeof resultPlace>;
/**
 * One result of a task (ADR 112 decision 4): the destination its agent named for it, and
 * where it went once it was taken out of the Sandbox.
 */
export const taskResult = z.object({
  /** The file or folder by its path inside the Sandbox, when the agent named one. */
  file: z.string().min(1).max(4096).optional(),
  /** Where the agent said it will go. Absent for a file the person took out with none named. */
  to: resultPlace.optional(),
  /** Where it is now, once it was taken out. */
  taken: z.object({ ...resultPlace.shape, at: z.iso.datetime() }).optional(),
});
export type TaskResult = z.infer<typeof taskResult>;
/** How many results irori keeps of one task. */
export const taskResultLimit = 200;

/**
 * A task as a list shows it (ADR 112): its name, its sessions and where its
 * Sandbox is. A task begins when a session's agent first leaves a file in its
 * work place; a session that only answers has none.
 */
export const taskSummary = z.object({
  /** The id of the conversation that began it. */
  id: z.uuid(),
  title: z.string().min(1).max(200),
  /** Whether the person named it; otherwise it is named from the request it began with. */
  named: z.boolean(),
  /** When its Sandbox was last used by any of its sessions. */
  lastUse: z.iso.datetime(),
  /**
   * Its Sandbox as a path inside the vault, where the vault shows its work folder;
   * absent for a Sandbox in a workspace's work place, which is in no vault.
   */
  path: z.string().max(4096).optional(),
  /**
   * On a vault's SSH host: the copy of a Sandbox whose sessions are the irori
   * agent's, on the person's device. The vault's own agent does not join it.
   */
  hosted: z.literal(true).optional(),
  /**
   * For the irori agent's task whose work is the copy of a vault on an SSH host: that
   * vault. A new session of the task takes the same centre.
   */
  centerId: z.uuid().optional(),
  /**
   * For the work folder of a task handed to a vault's agent: the task of the session
   * that handed it. The folder is that sub-session's and is shown as a part of that
   * task, not as a task of the vault it is in. The task named may be in no list: a
   * session that only hands work over has no used Sandbox of its own.
   */
  partOf: z.uuid().optional(),
  /** Newest first. Empty when every conversation that worked there was deleted. */
  sessions: z.array(taskSession).max(1000),
  /**
   * When its Sandbox is deleted, unless it is used or extended before; absent while a
   * session works there, and for one kept until an SSH host has its files.
   */
  deletesAt: z.iso.datetime().optional(),
  /** From when the person is reminded of that (ADR 112 decision 8). */
  remindsAt: z.iso.datetime().optional(),
  /** When the person closed it. A message to one of its sessions opens it again. */
  closedAt: z.iso.datetime().optional(),
  /** The destinations named and the results taken out. */
  results: z.array(taskResult).max(taskResultLimit).optional(),
});
export type TaskSummary = z.infer<typeof taskSummary>;
/** What a list of tasks holds at most: one answer of a host is read against this. */
export const taskSummaries = z.array(taskSummary).max(10000);

/** A file or folder in a Sandbox, by its path inside it. */
export const sandboxFile = z.object({
  path: z.string().min(1).max(4096),
  directory: z.boolean(),
  size: z.number().int().min(0),
  modifiedAt: z.iso.datetime(),
});
export type SandboxFile = z.infer<typeof sandboxFile>;
/** How many files and folders of a Sandbox one answer names. */
export const sandboxFileLimit = 2000;
/** A task with what its Sandbox holds now: what irori and a CLI keep there themselves is left out. */
export const taskSandbox = z.object({
  task: taskSummary,
  /** A folder before what it holds. */
  files: z.array(sandboxFile).max(sandboxFileLimit),
  /** There are more than are named. */
  more: z.literal(true).optional(),
});
export type TaskSandbox = z.infer<typeof taskSandbox>;

/** The days a Sandbox is kept after its last use (ADR 112 decision 7). */
export const sandboxDaysDefault = 7;
export const sandboxDays = z.number().int().min(1).max(365);
/** A device's choice, as it tells an SSH host that other devices attach to as well. */
export const deviceDays = z.object({ device: z.string().min(1).max(80), days: sandboxDays });
export type DeviceDays = z.infer<typeof deviceDays>;
const day = 24 * 60 * 60 * 1000;
/** The person is reminded two days before, or half the time before when that is shorter. */
export const remindedBefore = (days: number) => Math.min(2, days / 2) * day;
/** Whether the person is to be reminded now that a task's Sandbox goes soon. */
export const endsSoon = (task: Pick<TaskSummary, 'deletesAt' | 'remindsAt'>, now = Date.now()) =>
  !!task.deletesAt && !!task.remindsAt && Date.parse(task.remindsAt) <= now;
/** The whole days left until a Sandbox is deleted, the day it goes on being 0. */
export const daysLeft = (deletesAt: string, now = Date.now()) =>
  Math.max(0, Math.ceil((Date.parse(deletesAt) - now) / day - 1e-6));

/** Who answers for a task: its vault, or the irori agent for one in a workspace's work place. */
export interface TaskPlace {
  scopeId: string;
  workspaceId?: string;
}
export interface PlacedTask extends TaskPlace {
  task: TaskSummary;
}
/**
 * The Sandboxes a conversation works in, out of the tasks of the places it may reach: its
 * own task's, and the ones of the tasks it handed to vaults' agents, which are parts of it
 * (ADR 112). The place named first answers where two list the same task. A conversation opened
 * beside another has nothing in the list until its first instruction: `joined` is its task.
 */
export function sandboxesOf(
  conversationId: string,
  places: (TaskPlace & { tasks: TaskSummary[] })[],
  joined?: string,
): { own?: PlacedTask; parts: PlacedTask[] } {
  const placed = places.flatMap(({ tasks, ...place }) => tasks.map((task) => ({ ...place, task })));
  const own =
    placed.find(({ task }) => task.sessions.some(({ id }) => id === conversationId)) ??
    placed.find(({ task }) => task.id === joined);
  const whole = own?.task.id ?? conversationId;
  const parts = placed.filter(
    ({ scopeId, task }, index) =>
      task.partOf === whole &&
      task.id !== own?.task.id &&
      placed.findIndex((item) => item.scopeId === scopeId && item.task.id === task.id) === index,
  );
  return { ...(own && { own }), parts };
}

/** What becomes of one file of a Sandbox as its task is closed, or when it is taken out. */
export const resultOf = (task: Pick<TaskSummary, 'results'>, file: string) =>
  task.results?.filter((result) => result.file === file).at(-1);

/** A task with the list it is in: a vault's, or the irori agent's of one workspace. */
export type ListedTask = TaskSummary & { scopeId: string; workspaceId?: string };
/**
 * The tasks whose Sandbox goes soon, the next to go first. The copy of a task's Sandbox on a
 * vault's SSH host is listed with that vault too; it is one task and stands once.
 */
export const goingSoon = (tasks: readonly ListedTask[], now = Date.now()) =>
  tasks
    .filter(
      (task, index) =>
        endsSoon(task, now) && tasks.findIndex((other) => other.id === task.id) === index,
    )
    .sort((a, b) => Date.parse(a.deletesAt!) - Date.parse(b.deletesAt!));
