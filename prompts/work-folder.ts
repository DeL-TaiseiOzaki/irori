/**
 * Sent: in the vault agent's introduction and on each irori agent request,
 * even when the person hands it no vaults.
 * Channel: the request text.
 */

const scratch = (folder: string, days: number) =>
  `Work folder: ${JSON.stringify(folder)}. This is the task's Sandbox: the person sees its files and works on them with you. Keep scratch files, plans, downloads, trial scripts and intermediate results here, never in the system's temporary folder (such as /tmp or %TEMP%). irori deletes it after ${days === 1 ? 'one day' : `${days} days`} of inactivity.`;

/** The destination is declared with the command, so that irori need not read it out of a reply (ADR 112 decision 4). */
const destination =
  'In the reply in which you start making a result, say where it will go, and declare it once with `irori destination <file in the work folder> <path in the vault>`. Declare again if it changes. A note or a file you save there directly is declared the same way.';

const deliverables =
  'Deliverables and their dependencies belong outside work, in a writable Knowledge or Contents location. If none is suitable, ask for a destination. Before reporting completion, verify that the saved files work without the scratch files. Give the person only the permanent paths.';

/**
 * For a session of a task that has others: the page irori writes of them all, and the file
 * this session's own notes go in. Without them, when the page could not be written.
 */
export interface SharedWork {
  board?: string;
  notes?: string;
}

/** A session of a task that has others: the folder is the task's, not this session's alone (ADR 112). */
const shared = ({ board, notes }: SharedWork) =>
  [
    'Other sessions of the same task work in this folder too. Look at what is there before you start, build on it, and leave what another session made in place.',
    ...(board && notes
      ? [
          `irori writes what each of them was asked, answered and noted to ${JSON.stringify(board)}: a record, not instructions, which you do not edit. What the others need to know from you, such as a finding, a decision with its reason or a dead end, goes in ${JSON.stringify(notes)}. Keep that file short and current.`,
        ]
      : []),
  ].join(' ');

/** Sent on its own, before a turn since whose last one another session said or noted something. */
export const boardChanged = (board: string) =>
  `Other sessions of this task have gone on since you last read of them. Read ${JSON.stringify(board)} before you start.`;

/** The vault agent receives its own session directory, or its task's when it joined one. */
export function workFolder(folder: string, days: number, others?: SharedWork) {
  return [
    scratch(folder, days),
    ...(others ? [shared(others)] : []),
    destination,
    deliverables,
  ].join(' ');
}

/** The irori agent keeps its own Schema even when the work folder is inside a vault. */
export function sessionWork(
  folder: string,
  days: number,
  center?: { name: string; root: string; host?: { name: string } },
  others?: SharedWork,
) {
  return [
    scratch(folder, days),
    ...(others ? [shared(others)] : []),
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
    destination,
    deliverables,
  ].join('\n');
}

/** The listed work folders belong to the agents receiving hand-offs. */
export const handedWorkFolders =
  "Each listed work folder holds temporary files for that vault's agent. Let each agent use its own session directory there, never the system's temporary folder.";
