/**
 * Sent: in the vault agent's introduction and on each irori agent request,
 * even when the person hands it no vaults.
 * Channel: the request text.
 */

const scratch = (folder: string) =>
  `Work folder: ${JSON.stringify(folder)}. Keep scratch files, plans, downloads, trial scripts and intermediate results here, never in the system's temporary folder (such as /tmp or %TEMP%). irori may delete this session's work after seven days of inactivity.`;

const deliverables =
  'Deliverables and their dependencies belong outside work, in a writable Knowledge or Contents location. If none is suitable, ask for a destination. Before reporting completion, verify that the saved files work without the scratch files. Give the person only the permanent paths.';

/** A session of a task that has others: the folder is the task's, not this session's alone (ADR 112). */
const shared =
  'Other sessions of the same task work in this folder too. Look at what is there before you start, build on it, and leave what another session made in place.';

/** The vault agent receives its own session directory, or its task's when it joined one. */
export function workFolder(folder: string, withOthers = false) {
  return [scratch(folder), ...(withOthers ? [shared] : []), deliverables].join(' ');
}

/** The irori agent keeps its own Schema even when the work folder is inside a vault. */
export function sessionWork(
  folder: string,
  center?: { name: string; root: string; host?: { name: string } },
  withOthers = false,
) {
  return [
    scratch(folder),
    ...(withOthers ? [shared] : []),
    'Use this session folder (IRORI_SESSION_WORK) as your working directory, including for notes and plans, even if earlier instructions say otherwise. Resolve paths to your Schema, skills and routines from IRORI_SCHEMA_ROOT. Never create a vault or a persistent connection inside session work.',
    ...(center?.host
      ? [
          `The center is on SSH host ${JSON.stringify(center.host.name)}. Its root is remote. Work in the local session copy, synchronized after this run. Use ordinary files only (64 MiB total, 2048 entries). Use irori send for immediate hand-offs.`,
        ]
      : []),
    center
      ? `This session centers on ${JSON.stringify(center.name)} at ${JSON.stringify(center.root)}. Its agent handles deliverables by default.`
      : 'This session covers the workspace. If a deliverable has no clear destination, ask which vault, container or corpus to use.',
    'Use `irori call` to have the destination agent save any deliverables, and check its report when it comes.',
    deliverables,
  ].join('\n');
}

/** The listed work folders belong to the agents receiving hand-offs. */
export const handedWorkFolders =
  "Each listed work folder holds temporary files for that vault's agent. Let each agent use its own session directory there, never the system's temporary folder.";
