import { z } from 'zod';
import { agentModel } from './conversation';
import { agentIds } from './types';

// What an entry of the work log holds (ADR 112 decision 9). How it is written as Markdown
// and read back is in `agents/work-log.ts`.

/** How much of a request an entry keeps, in characters. */
export const loggedRequestLimit = 2000;
/** How much of the closing summary an entry keeps, in characters. */
export const loggedSummaryLimit = 20_000;
/** How many files an entry names, of those changed and of those in the Sandbox. */
export const loggedFileLimit = 200;

const file = z.string().min(1).max(4096);
/** A name or a title: one line. */
export const loggedLine = z
  .string()
  .max(200)
  .regex(/^[^\n\r]*$/);
const kinds = ['added', 'modified', 'deleted'] as const;
const origins = ['routine', 'hand-off', 'report', 'hook'] as const;
const outcomes = ['completed', 'failed', 'cancelled'] as const;
const owners = ['vault', 'irori-agent'] as const;
const change = z.object({
  /** The vault the file is in, by its id and its name when the run ended. */
  scopeId: z.uuid(),
  vault: loggedLine.optional(),
  path: file,
  kind: z.enum(kinds),
});
const runEntry = z.object({
  type: z.literal('run'),
  at: z.iso.datetime(),
  runId: z.uuid(),
  /** The conversation the run was a turn of. */
  session: z.object({
    id: z.uuid(),
    title: loggedLine,
    agent: z.enum(agentIds),
    model: agentModel.nullable(),
    /** Whose conversation it is: a vault's agent's or the irori agent's, as it was named then. */
    owner: z.object({
      kind: z.enum(owners),
      id: z.uuid(),
      name: loggedLine,
    }),
    /** For the irori agent: the workspace the conversation was begun in, when in one. */
    workspace: z.uuid().optional(),
  }),
  /** What began the run when it was not the person: a routine, a hand-off, a report or a hook. */
  origin: z.enum(origins).optional(),
  request: z.string().max(loggedRequestLimit),
  /** The request's length when it was longer than what is kept. */
  requestLength: z.number().int().min(0).optional(),
  outcome: z.enum(outcomes),
  /** The files the run changed outside the Sandbox: what it saved, and where. */
  changes: z.array(change).max(loggedFileLimit),
  /** The files in the Sandbox when the run ended, by their paths inside it. */
  sandbox: z.array(file).max(loggedFileLimit).optional(),
  /** How many more there were than are named. */
  more: z
    .object({ changes: z.number().int().min(1), sandbox: z.number().int().min(1) })
    .partial()
    .optional(),
});
const deletedEntry = z.object({
  type: z.literal('deleted'),
  at: z.iso.datetime(),
  /** The files that went with the Sandbox, by their paths inside it. */
  files: z.array(file).max(loggedFileLimit),
  more: z.number().int().min(1).optional(),
  /**
   * The conversation whose own folder it was, when that is not the task's Sandbox:
   * a task handed to a vault's agent is logged with the session that handed it.
   */
  session: z.uuid().optional(),
});
/** A place in a vault, with the vault's name as it was then. */
const place = z.object({ scopeId: z.uuid(), vault: loggedLine.optional(), path: file });
/** Where an agent said a result will go (ADR 112 decision 4). */
const destinationEntry = z.object({
  type: z.literal('destination'),
  at: z.iso.datetime(),
  /** The conversation whose agent said so. */
  session: z.uuid(),
  /** The file by its path inside the Sandbox, which may not be there yet. */
  file,
  to: place,
});
/** A result that left the Sandbox: moved by the person, or saved by an agent where it said. */
const takenEntry = z.object({
  type: z.literal('taken-out'),
  at: z.iso.datetime(),
  by: z.enum(['person', 'agent']),
  file: file.optional(),
  to: place,
});
const closedEntry = z.object({ type: z.literal('closed'), at: z.iso.datetime() });
/** What the task came to, in the words of its agent when the task was closed. */
const summaryEntry = z.object({
  type: z.literal('summary'),
  at: z.iso.datetime(),
  session: z.uuid(),
  text: z.string().min(1).max(loggedSummaryLimit),
});
export const workLogEntry = z.discriminatedUnion('type', [
  runEntry,
  destinationEntry,
  takenEntry,
  closedEntry,
  summaryEntry,
  deletedEntry,
]);
export type WorkLogEntry = z.infer<typeof workLogEntry>;
export type RunLogEntry = z.infer<typeof runEntry>;

/** A task's log as a screen shows it, oldest first. */
export interface TaskLog {
  entries: WorkLogEntry[];
  /** How many entries did not read as irori writes them, as one a person changed. */
  damaged: number;
  /** The Markdown file on this device, when there is one. */
  file?: string;
}
