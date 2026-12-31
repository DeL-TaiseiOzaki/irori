import type { AgentId } from './types';

/** What irori does to a CLI when the person asks in the settings (ADR 115). */
export type ProviderTask = 'install' | 'update' | 'signIn' | 'signOut';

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
  /**
   * Whether the CLI says an account is signed in: its own answer when asked its
   * status, of which irori takes nothing else. Absent when it was not asked or did
   * not answer.
   */
  signedIn?: boolean;
  /** In progress since the button was pressed, in whichever window. */
  task?: ProviderTask;
}

/**
 * Each CLI's own commands for its account, as its vendor's pages give them (ADR 115,
 * read on 2026-12-31). Signing in opens the vendor's page in the person's browser and
 * ends when they have signed in there. The status command ends with 0 when an account
 * is signed in and with 1 when none is.
 */
export const accountCommands: Record<
  AgentId,
  { signIn: string[]; signOut: string[]; status: string[] }
> = {
  claude: { signIn: ['auth', 'login'], signOut: ['auth', 'logout'], status: ['auth', 'status'] },
  codex: { signIn: ['login'], signOut: ['logout'], status: ['login', 'status'] },
  antigravity: { signIn: ['login'], signOut: ['logout'], status: ['login', '--status'] },
};
/** The command a button for the account runs, as a person would type it in a terminal. */
export const accountCommandLine = (id: AgentId, what: 'signIn' | 'signOut') =>
  [id === 'antigravity' ? 'agy' : id, ...accountCommands[id][what]].join(' ');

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
