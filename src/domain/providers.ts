import { z } from 'zod';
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
  /** The further account `task` is about; absent when it is about the CLI's own. */
  taskAccount?: string;
  /** The further accounts the person added, for a CLI that takes several. */
  accounts?: ProviderAccount[];
  /**
   * This device's list of further accounts could not be read: that none is listed
   * here does not say the CLI has none.
   */
  accountsUnread?: true;
}

/**
 * The CLIs that take several accounts side by side, each with the variable that
 * names a configuration folder to it, as its vendor documents (ADR 115). A further
 * account is such a folder in irori's data; the first is the CLI's own folder, the
 * one a terminal uses. The Antigravity CLI has one account.
 */
export const accountFolderVariables = {
  claude: 'CLAUDE_CONFIG_DIR',
  codex: 'CODEX_HOME',
} as const satisfies Partial<Record<AgentId, string>>;
export type AccountAgent = keyof typeof accountFolderVariables;
export const takesAccounts = (id: AgentId): id is AccountAgent => id in accountFolderVariables;
/** How many further accounts one CLI may have on a device. */
export const accountLimit = 8;
/** The name the person gives an account: one line of their own words. */
export const accountName = z
  .string()
  .trim()
  .min(1)
  .max(40)
  // eslint-disable-next-line no-control-regex
  .regex(/^[^\u0000-\u001f\u007f]+$/);
/** irori's own name for an account's folder; never shown. */
export const accountId = z.uuid();
/** Names the CLI's own account where a further one could be named: the folder a terminal uses. */
export const ownAccount = 'own';
/**
 * The account an instruction is sent with: a further one, or the CLI's own. An
 * instruction that names none keeps the one its conversation last ran with.
 */
export const accountChoice = z.union([accountId, z.literal(ownAccount)]);
/** The further accounts of each CLI by the names the person gave them. */
export type AccountNames = Partial<Record<AgentId, Pick<ProviderAccount, 'id' | 'name'>[]>>;
/** The names in a list of the CLIs as the settings keep it. */
export const accountNamesOf = (list: Provider[]): AccountNames =>
  Object.fromEntries(
    list.flatMap((cli) =>
      cli.accounts?.length
        ? [[cli.id, cli.accounts.map(({ id, name }) => ({ id, name }))] as const]
        : [],
    ),
  );
/** A further account of a CLI on this device, as the settings keep it. */
export interface ProviderAccount {
  id: string;
  /** The name the person gave it. irori knows nothing else of the account. */
  name: string;
  /** As for the CLI's own account: its answer when asked its status under this folder. */
  signedIn?: boolean;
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
