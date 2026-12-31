import type { AgentId } from './types';

/** A session of a task: a conversation that works in the task's Sandbox. */
export interface TaskSession {
  id: string;
  agent: AgentId;
  title: string;
  /** Whose conversation it is: a vault's own agent's, or the irori agent's. */
  owner: 'vault' | 'irori-agent';
  running: boolean;
  archived: boolean;
}

/**
 * A task as a list shows it (ADR 112): its name, its sessions and where its
 * Sandbox is. A task begins when a session's agent first leaves a file in its
 * work place; a session that only answers has none.
 */
export interface TaskSummary {
  /** The id of the conversation that began it. */
  id: string;
  title: string;
  /** Whether the person named it; otherwise it is named from the request it began with. */
  named: boolean;
  /** When its Sandbox was last used by any of its sessions. */
  lastUse: string;
  /**
   * Its Sandbox as a path inside the vault, where the vault shows its work folder;
   * absent for a Sandbox in a workspace's work place, which is in no vault.
   */
  path?: string;
  /** Newest first. Empty when every conversation that worked there was deleted. */
  sessions: TaskSession[];
}
