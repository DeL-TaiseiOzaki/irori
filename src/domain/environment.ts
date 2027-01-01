import type { DeviceSettings } from './types';

/**
 * A device's environment kept on the person's GitHub account (ADR 026): the
 * vaults that live on GitHub, the workspaces that combine them, the display
 * and agent preferences, the irori agent's folder when it is a repository,
 * the irori agent's routines (ADR 043) and its own files, the shared Schema
 * among them (ADR 048). It is files in a private
 * repository of that account, written and read with the GitHub CLI's sign-in;
 * notes and credentials never go there.
 */
export const environmentRepository = 'irori-settings';
export const environmentFile = 'environment.json';
/** The irori agent's routine folders, beside the environment. */
export const routinesFile = 'routines.json';
/** The irori agent's own files: its Schema, the shared Schema and the rest (ADR 048). */
export const agentFilesFile = 'irori-agent.json';
/** The routine secrets, sealed with the person's passphrase (ADR 047). */
export const keysFile = 'routine-keys.json';
/** The passphrase that seals the saved secrets; GitHub never sees it. */
export const passphraseLength = { min: 12, max: 1024 };

/** The preferences that follow the person from device to device. */
export const environmentPreferences = [
  'theme',
  'language',
  'markdownFont',
  'pageMargins',
  'textSize',
  'lineSpacing',
  'editorAssistance',
  'propertiesFolded',
  'hiddenFiles',
  'vaultAgent',
  'yourAi',
  'routineRuntimes',
  'windowItems',
] as const satisfies readonly (keyof DeviceSettings)[];
export type EnvironmentPreferences = Partial<
  Pick<DeviceSettings, (typeof environmentPreferences)[number]>
>;

/** A routine of the saved environment, and whether this device has its folder. */
export interface EnvironmentRoutine {
  /** The folder's name in the irori agent's `routines/`. */
  folder: string;
  name: string;
  here: boolean;
}

/** A vault of the saved environment, and whether this device has it. */
export interface EnvironmentVault {
  scopeId: string;
  name: string;
  /** owner/name on GitHub. */
  repository: string;
  here: boolean;
}

export interface EnvironmentState {
  /** The GitHub account the GitHub CLI is signed in to. */
  account: string;
  /** What saving would write from this device. */
  local: {
    /** How many vaults would be saved. */
    vaults: number;
    /** The names of vaults left out because they are not on GitHub. */
    left: string[];
    /** The irori agent's repository, when its folder is one on GitHub. */
    agent?: string;
    /** How many of the irori agent's routines would be saved. */
    routines: number;
    /** The names of routines left out because they do not fit. */
    routinesLeft: string[];
    /** How many of the irori agent's files would be saved; none where it is not set up. */
    agentFiles: number;
    /** The paths of its files left out: links, and what does not fit. */
    agentFilesLeft: string[];
    /** The names of this device's secrets, saved only with a passphrase. */
    secrets: string[];
    /** Whether this device can keep secrets (ADR 016 D5). */
    secretsAvailable: boolean;
  };
  /** The environment saved on the account, absent before the first save. */
  saved?: {
    savedAt: string;
    vaults: EnvironmentVault[];
    workspaces: string[];
    agent?: { repository: string; here: boolean };
    routines: EnvironmentRoutine[];
    /** The irori agent's saved files, and how many of them this device lacks. */
    agentFiles?: { files: number; missing: number };
    /** The saved secrets' names, absent when none were saved. */
    secrets?: { name: string; here: boolean }[];
  };
  /** Where restored vaults are cloned unless another folder is chosen. */
  parent: string;
}

/**
 * How much of the saved environment a save from this device drops, because this device does
 * not have it. The saved secrets are replaced only by a save with a passphrase.
 */
export function droppedBySave(saved: EnvironmentState['saved'], withPassphrase: boolean) {
  const notHere = (items: { here: boolean }[] = []) => items.filter((item) => !item.here).length;
  return {
    vaults: notHere(saved?.vaults),
    routines: notHere(saved?.routines),
    secrets: withPassphrase ? notHere(saved?.secrets) : 0,
  };
}

export interface RestoreEnvironment {
  /** The saved vaults to clone here; ones this device has are skipped. */
  scopeIds: string[];
  /** Clone the irori agent's folder when it is absent or empty here. */
  agent: boolean;
  /** The folders of the saved routines to add here; ones this device has are skipped. */
  routines?: string[];
  /** Add the irori agent's saved files that this device lacks. */
  agentFiles?: boolean;
  /** The names of the saved secrets to add here; ones this device has are skipped. */
  secrets?: string[];
  /** The passphrase the secrets were saved with. */
  passphrase?: string;
  /** The parent folder for the clones; the default when absent. */
  parent?: string;
}

export interface EnvironmentRestore {
  /** The names of the vaults cloned and registered. */
  restored: string[];
  failed: { name: string; message: string }[];
  /** How many workspaces were added or brought up to date. */
  workspaces: number;
  /** The names of the routines added to the irori agent's folder. */
  routines: string[];
  /** The irori agent's files written here. */
  agentFiles: string[];
  /** Its saved files left out because a different one is here. */
  agentFilesKept: string[];
  /** The names of the secrets added to this device. */
  secrets: string[];
  agent: 'restored' | 'unchanged' | 'failed';
}
