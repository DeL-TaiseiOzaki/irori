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
});
export type TaskSummary = z.infer<typeof taskSummary>;
/** What a list of tasks holds at most: one answer of a host is read against this. */
export const taskSummaries = z.array(taskSummary).max(10000);
