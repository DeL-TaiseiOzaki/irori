import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { agentIds } from '../domain/types';
import { agentModel } from '../domain/conversation';
import { isMissing } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';

// irori keeps what was done for each task as one JSONL file in `logs`, beside the
// irori agent's folder and the conversations (`~/irori/logs`, ADR 112 decision 9):
// one line per fact, appended as a run ends, whichever vault and CLI did the work.
// Every run that had a conversation leaves a line: what a run changed is not
// always seen, so a run is not left out for seeming to have changed nothing. A
// session that has no task yet is logged by its own id, which is its task's id
// once it has one, and a task handed to a vault's agent with the session that
// handed it. Nothing here is asked of a CLI.

/** The folder of work logs beside the irori agent's folder. */
export const logsFolder = (iroriAgentFolder: string) =>
  path.join(path.dirname(iroriAgentFolder), 'logs');

/** How much of a request a log line keeps, in characters. */
export const loggedRequestLimit = 2000;
/** How many files a log line names, of those changed and of those in the Sandbox. */
export const loggedFileLimit = 200;

const file = z.string().min(1).max(4096);
const change = z.object({
  /** The vault the file is in, by its id and its name when the run ended. */
  scopeId: z.string().max(200),
  vault: z.string().max(200).optional(),
  path: file,
  kind: z.enum(['added', 'modified', 'deleted']),
});
const runLine = z.object({
  type: z.literal('run'),
  at: z.iso.datetime(),
  runId: z.uuid(),
  /** The conversation the run was a turn of. */
  session: z.object({
    id: z.uuid(),
    title: z.string().max(200),
    agent: z.enum(agentIds),
    model: agentModel.nullable(),
    /** Whose conversation it is: a vault's agent's or the irori agent's, as it was named then. */
    owner: z.object({
      kind: z.enum(['vault', 'irori-agent']),
      id: z.string().max(200),
      name: z.string().max(200),
    }),
    /** For the irori agent: the workspace the conversation was begun in, when in one. */
    workspace: z.uuid().optional(),
  }),
  /** What began the run when it was not the person: a routine, a hand-off or a report. */
  origin: z.enum(['routine', 'hand-off', 'report']).optional(),
  request: z.string().max(loggedRequestLimit),
  /** The request's length when it was longer than what is kept. */
  requestLength: z.number().int().min(0).optional(),
  outcome: z.enum(['completed', 'failed', 'cancelled']),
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
const deletedLine = z.object({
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
export const workLogLine = z.discriminatedUnion('type', [runLine, deletedLine]);
export type WorkLogLine = z.infer<typeof workLogLine>;
export type RunLogLine = z.infer<typeof runLine>;

/**
 * As much of a text as a line holds, counted as the line's own limits count it and
 * cut between characters: never between the two halves of one outside the basic plane.
 */
function cut(text: string, limit: number) {
  if (text.length <= limit) return text;
  const last = text.charCodeAt(limit - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
}

/** A name or a title as a log line keeps it: one line, cut to what a line holds. */
export const loggedName = (name: string) => cut(name.replace(/\s+/g, ' ').trim(), 200);

/** A request as a log line keeps it: its beginning, and its whole length when that is more. */
export function loggedRequest(request: string) {
  const text = request.trim();
  return text.length > loggedRequestLimit
    ? { request: cut(text, loggedRequestLimit), requestLength: text.length }
    : { request: text };
}

/**
 * The files of a folder by their paths inside it, as far as a log line names them,
 * and how many more it holds. Links are named and not followed; irori's marker and
 * what a CLI keeps there by itself, at the top with a dot, are left out. A folder
 * too large to count is counted as far as `visits` goes.
 */
export async function listedFiles(folder: string, limit = loggedFileLimit, visits = 5000) {
  const files: string[] = [];
  let more = 0;
  let seen = 0;
  const walk = async (dir: string, prefix: string) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (seen >= visits) return;
      if (!prefix && entry.name.startsWith('.')) continue;
      seen++;
      const rel = prefix + entry.name;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel + '/');
      else if (files.length < limit) files.push(rel);
      else more++;
    }
  };
  await walk(folder, '');
  return { files, ...(more && { more }) };
}

export class WorkLog {
  private readonly queue = new SerialQueue();

  constructor(readonly folder: string) {}

  private file(taskId: string) {
    return path.join(this.folder, z.uuid().parse(taskId).toLowerCase() + '.jsonl');
  }
  /** Adds one fact to a task's log. A log is an ordinary file: a link in its place is refused. */
  append(taskId: string, line: WorkLogLine) {
    const target = this.file(taskId);
    const text = JSON.stringify(workLogLine.parse(line)) + '\n';
    return this.queue.run(async () => {
      await fs.mkdir(this.folder, { recursive: true, mode: 0o700 });
      const existing = await fs.lstat(target).catch((error) => {
        if (!isMissing(error)) throw error;
      });
      if (existing && !existing.isFile()) throw Error('A work log must be a regular file');
      await fs.appendFile(target, text, { mode: 0o600 });
    });
  }
  /** A task's log, oldest first; a line that cannot be read is left out and counted. */
  read(taskId: string) {
    const target = this.file(taskId);
    return this.queue.run(async () => {
      const text = await fs.readFile(target, 'utf8').catch((error) => {
        if (!isMissing(error)) throw error;
        return '';
      });
      const lines: WorkLogLine[] = [];
      let damaged = 0;
      for (const raw of text.split('\n')) {
        if (!raw.trim()) continue;
        let value: unknown;
        try {
          value = JSON.parse(raw);
        } catch {
          damaged++;
          continue;
        }
        const parsed = workLogLine.safeParse(value);
        if (parsed.success) lines.push(parsed.data);
        else damaged++;
      }
      return { lines, damaged };
    });
  }
}
