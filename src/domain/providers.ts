import type { AgentId } from './types';

/** What irori does to a CLI when the person asks in the settings (ADR 115). */
export type ProviderTask = 'install' | 'update';

/** A CLI as the settings keep it: found or not, and what is being done to it. */
export interface Provider {
  id: AgentId;
  /** A program by the CLI's name is on the search path, whether or not it starts. */
  found: boolean;
  /** It answered when asked its version. */
  available: boolean;
  version: string;
  /**
   * What the row's button runs, as a person would type it: the installer of a CLI
   * that is not found, the update of one that is. Absent for a found CLI irori cannot
   * update, which a package manager or an administrator keeps.
   */
  command?: string;
  /** In progress since the button was pressed, in whichever window. */
  task?: ProviderTask;
}

/** What an update came to, by the CLI before and after it. */
export type UpdateOutcome = 'updated' | 'same';
/**
 * Whether an update left another version. A CLI that no longer answers has no
 * outcome to name: its row says that it does not start.
 */
export function updateOutcome(
  before: Pick<Provider, 'version'>,
  after: Pick<Provider, 'available' | 'version'> | undefined,
): UpdateOutcome | undefined {
  if (!after?.available) return undefined;
  return after.version === before.version ? 'same' : 'updated';
}
