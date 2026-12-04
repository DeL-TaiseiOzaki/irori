/**
 * The first-run setup guide (ADR 080): what the host tells it about this device
 * before any vault exists, and the names it suggests so a person can start
 * without typing.
 */
export interface SetupCheck {
  /** Whether a `git` executable starts on this device. */
  git: boolean;
  /**
   * Where a new vault's folder goes unless the person chooses another: beside the
   * irori agent's folder, `~/irori` by default, as the `irori` command does (ADR 025).
   * It may not exist yet; `prepareSetupFolder` makes it.
   */
  parent: string;
}

/** How a person keeps their notes, chosen first: with Git, or as ordinary folders. */
export type SetupPath = 'git' | 'plain';

/** Where the vault comes from. */
export type SetupSource = 'create' | 'clone' | 'folder';

/** The sources each path offers, in the order the guide shows them. */
export const setupSources: Record<SetupPath, readonly SetupSource[]> = {
  plain: ['create', 'folder'],
  git: ['create', 'clone', 'folder'],
};

/** The sources that need the GitHub CLI signed in. */
export const githubSources: readonly SetupSource[] = ['clone'];

/**
 * A folder name for a new vault from the name the person gave it: what the
 * host's new-folder rules and Windows accept, the name itself when it already is.
 */
export function vaultFolderName(name: string) {
  const folder = name
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120)
    .replace(/[.\s]+$/, '');
  return folder;
}

/** The repository's own name from `owner/name`, as the folder a clone goes into. */
export function repositoryFolder(repository: string) {
  return (
    repository
      .replace(/\.git$/i, '')
      .split(/[/:]/)
      .filter(Boolean)
      .at(-1) ?? ''
  );
}
