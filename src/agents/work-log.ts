import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { agentIds } from '../domain/types';
import { agentModel } from '../domain/conversation';
import { isMissing } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';

// irori keeps what was done for each task as one Markdown file in `logs`, beside the
// irori agent's folder and the conversations (`~/irori/logs`, ADR 112 decision 9):
// one entry per fact, appended as a run ends, whichever vault and CLI did the work.
// Every run that had a conversation leaves an entry: what a run changed is not
// always seen, so a run is not left out for seeming to have changed nothing. A
// session that has no task yet is logged by its own id, which is its task's id
// once it has one, and a task handed to a vault's agent with the session that
// handed it. Nothing here is asked of a CLI.
//
// An entry is a second-level heading with its time and kind, a list of what is
// known of it, and a section for each thing it names:
//
//     ## 2027-01-01T03:04:05.678Z · run
//
//     - Session: Suppliers · `<conversation id>`
//     - Agent: codex · `<model>`
//     - Owner: vault · KB · `<vault id>`
//     - Outcome: completed
//     - Run: `<run id>`
//
//     ### Request
//
//     > Compare the three suppliers
//
//     ### Changed
//
//     - KB · `<vault id>`
//       - added `contents/suppliers.md`
//
//     ### Sandbox
//
//     - `draft.md`
//     - and 3 more
//
//     ---
//
// A person reads it as it is, and irori reads back what it wrote. A request is
// quoted line by line and a path or an id is a code span, so nothing an entry
// holds is taken for a part of the form; a name has its Markdown marks escaped,
// so a viewer shows it as it is. An entry ends with a rule: one cut short as it
// was written has none and is not taken for a whole one. A log begins with the
// title of the conversation it is named by, for the person who opens the file.

/** The folder of work logs beside the irori agent's folder. */
export const logsFolder = (iroriAgentFolder: string) =>
  path.join(path.dirname(iroriAgentFolder), 'logs');

/** How much of a request an entry keeps, in characters. */
export const loggedRequestLimit = 2000;
/** How many files an entry names, of those changed and of those in the Sandbox. */
export const loggedFileLimit = 200;

const file = z.string().min(1).max(4096);
/** A name or a title: one line. */
const name = z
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
  vault: name.optional(),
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
    title: name,
    agent: z.enum(agentIds),
    model: agentModel.nullable(),
    /** Whose conversation it is: a vault's agent's or the irori agent's, as it was named then. */
    owner: z.object({
      kind: z.enum(owners),
      id: z.uuid(),
      name,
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
export const workLogEntry = z.discriminatedUnion('type', [runEntry, deletedEntry]);
export type WorkLogEntry = z.infer<typeof workLogEntry>;
export type RunLogEntry = z.infer<typeof runEntry>;

/**
 * As much of a text as an entry holds, counted as its own limits count it and cut
 * between characters: never between the two halves of one outside the basic plane.
 */
function cut(text: string, limit: number) {
  if (text.length <= limit) return text;
  const last = text.charCodeAt(limit - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
}

/** A name or a title as an entry keeps it: one line, cut to what an entry holds. */
export const loggedName = (name: string) => cut(name.replace(/\s+/g, ' ').trim(), 200);

/** A request as an entry keeps it: its beginning, and its whole length when that is more. */
export function loggedRequest(request: string) {
  const text = request.trim();
  return text.length > loggedRequestLimit
    ? { request: cut(text, loggedRequestLimit), requestLength: text.length }
    : { request: text };
}

/**
 * The files of a folder by their paths inside it, as far as an entry names them,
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

/** A name as Markdown shows it as it is: its marks are escaped. */
const plain = (text: string) => text.replace(/[\\`*_[\]<>~|&#]/g, '\\$&');
const unplain = (text: string) => text.replace(/\\([\\`*_[\]<>~|&#])/g, '$1');

/**
 * A path or an id as a code span, which shows it as it is whatever marks it holds.
 * A span is one line: a character that would break it is written as U+FFFD.
 */
function span(text: string) {
  const clean = text.replace(/[\u0000-\u001f\u007f]/g, '\ufffd');
  const longest = Math.max(0, ...(clean.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = '`'.repeat(longest + 1);
  const pad = clean.trim() && /^[ `]|[ `]$/.test(clean) ? ' ' : '';
  return ticks + pad + clean + pad + ticks;
}
function unspan(text: string) {
  const ticks = /^`+/.exec(text)![0];
  if (text.length <= ticks.length * 2 || !text.endsWith(ticks)) throw Error('Not a code span');
  const inner = text.slice(ticks.length, -ticks.length);
  return inner.trim() && inner.startsWith(' ') && inner.endsWith(' ') ? inner.slice(1, -1) : inner;
}

/** The rule an entry ends with. Nothing an entry holds is a line of this alone. */
const end = '---';

const listed = (files: string[], more?: number) => [
  ...files.map((name) => `- ${span(name)}`),
  ...(more ? [`- and ${more} more`] : []),
];

/** An entry as the Markdown a log holds. */
function written(entry: WorkLogEntry) {
  const out = [`## ${entry.at} · ${entry.type}`, ''];
  if (entry.type === 'deleted') {
    if (entry.session) out.push(`- Session: ${span(entry.session)}`, '');
    out.push('### Files', '', ...listed(entry.files, entry.more), '', end);
    return out.join('\n');
  }
  const { session } = entry;
  out.push(
    `- Session: ${plain(session.title)} · ${span(session.id)}`,
    `- Agent: ${session.agent}${session.model ? ` · ${span(session.model)}` : ''}`,
    `- Owner: ${session.owner.kind} · ${plain(session.owner.name)} · ${span(session.owner.id)}`,
    ...(session.workspace ? [`- Workspace: ${span(session.workspace)}`] : []),
    ...(entry.origin ? [`- Origin: ${entry.origin}`] : []),
    `- Outcome: ${entry.outcome}`,
    `- Run: ${span(entry.runId)}`,
    ...(entry.requestLength === undefined ? [] : [`- Request length: ${entry.requestLength}`]),
    '',
    '### Request',
    '',
    // Quoted line by line, with the line ends a Markdown file has.
    ...entry.request.split(/\r\n?|\n/).map((line) => (line ? `> ${line}` : '>')),
  );
  if (entry.changes.length || entry.more?.changes) {
    out.push('', '### Changed', '');
    let vault: string | undefined;
    for (const item of entry.changes) {
      // Files of one vault that follow each other are listed under it.
      const head =
        item.vault === undefined
          ? `- ${span(item.scopeId)}`
          : `- ${plain(item.vault)} · ${span(item.scopeId)}`;
      if (head !== vault) out.push((vault = head));
      out.push(`  - ${item.kind} ${span(item.path)}`);
    }
    if (entry.more?.changes) out.push(`- and ${entry.more.changes} more`);
  }
  if (entry.sandbox?.length || entry.more?.sandbox)
    out.push('', '### Sandbox', '', ...listed(entry.sandbox ?? [], entry.more?.sandbox));
  out.push('', end);
  return out.join('\n');
}

const more = /^- and ([1-9]\d*) more$/;

/** The files a section lists, and how many more it says there were. */
function files(lines: string[]) {
  const named: string[] = [];
  let rest: number | undefined;
  for (const line of lines) {
    if (!line.trim()) continue;
    const count = more.exec(line);
    if (count) rest = Number(count[1]);
    else named.push(unspan(/^- (`.*)$/s.exec(line)![1]));
  }
  return { named, rest };
}

/**
 * The entry a heading and the lines under it hold, as far as the rule it ends with:
 * what follows that is the person's own. What does not read as irori writes it
 * throws, one with no end too, and what reads is checked as what is written is.
 */
function entryOf(heading: string, under: string[]): WorkLogEntry {
  const [, at, type] = /^## (\S+) · (\S+)$/.exec(heading)!;
  const ended = under.indexOf(end);
  if (ended < 0) throw Error('The entry has no end');
  const body = under.slice(0, ended);
  // What is known of the entry comes first; each section begins with its own heading.
  const known = new Map<string, string>();
  const sections = new Map<string, string[]>();
  let section: string[] | undefined;
  for (const line of body) {
    const title = /^### (.+)$/.exec(line)?.[1];
    if (title) sections.set(title, (section = []));
    else if (section) section.push(line);
    else {
      const item = /^- ([A-Za-z ]+): (.*)$/s.exec(line);
      if (item) known.set(item[1], item[2]);
    }
  }
  if (type === 'deleted') {
    const { named, rest } = files(sections.get('Files') ?? []);
    const session = known.get('Session');
    return workLogEntry.parse({
      type,
      at,
      files: named,
      ...(rest && { more: rest }),
      ...(session !== undefined && { session: unspan(session) }),
    });
  }
  const [, title, id] = /^(.*) · (`.*)$/s.exec(known.get('Session')!)!;
  const [, agent, model] = /^([a-z-]+)(?: · (`.*))?$/.exec(known.get('Agent')!)!;
  const [, kind, ownerName, ownerId] = /^([a-z-]+) · (.*) · (`.*)$/s.exec(known.get('Owner')!)!;
  const workspace = known.get('Workspace');
  const length = known.get('Request length');
  const request = (sections.get('Request') ?? [])
    .filter((line) => line.startsWith('>'))
    .map((line) => line.slice(line.startsWith('> ') ? 2 : 1))
    .join('\n');
  const changes: z.infer<typeof change>[] = [];
  let vault: { scopeId: string; vault?: string } | undefined;
  let moreChanges: number | undefined;
  for (const line of sections.get('Changed') ?? []) {
    if (!line.trim()) continue;
    const count = more.exec(line);
    const made = /^ {2}- ([a-z]+) (`.*)$/s.exec(line);
    if (count) moreChanges = Number(count[1]);
    else if (made) changes.push({ ...vault!, kind: made[1] as never, path: unspan(made[2]) });
    else {
      const [, named, scope] = /^- (?:(.*) · )?(`.*)$/s.exec(line)!;
      vault = { scopeId: unspan(scope), ...(named !== undefined && { vault: unplain(named) }) };
    }
  }
  const sandbox = files(sections.get('Sandbox') ?? []);
  const rest = {
    ...(moreChanges && { changes: moreChanges }),
    ...(sandbox.rest && { sandbox: sandbox.rest }),
  };
  return workLogEntry.parse({
    type,
    at,
    runId: unspan(known.get('Run')!),
    session: {
      id: unspan(id),
      title: unplain(title),
      agent,
      model: model === undefined ? null : unspan(model),
      owner: { kind, id: unspan(ownerId), name: unplain(ownerName) },
      ...(workspace !== undefined && { workspace: unspan(workspace) }),
    },
    ...(known.has('Origin') && { origin: known.get('Origin') }),
    request,
    ...(length !== undefined && { requestLength: Number(length) }),
    outcome: known.get('Outcome'),
    changes,
    ...(sandbox.named.length && { sandbox: sandbox.named }),
    ...(Object.keys(rest).length && { more: rest }),
  });
}

export class WorkLog {
  private readonly queue = new SerialQueue();

  constructor(readonly folder: string) {}

  private file(taskId: string) {
    return path.join(this.folder, z.uuid().parse(taskId).toLowerCase() + '.md');
  }
  /**
   * Adds one fact to a task's log. `title` is what the conversation the log is named
   * by is called, when that is known: a log that begins with this entry is headed with
   * it, for the person who opens a file named by an id. `once` is a fact that may have
   * been written down before, as one a vault's SSH host sends again when it was not heard
   * to be taken: one the log holds already is not added.
   */
  append(taskId: string, entry: WorkLogEntry, title?: string, once = false) {
    const target = this.file(taskId);
    // A blank line first: an entry begins on a line of its own, also after one cut short.
    const text = '\n' + written(workLogEntry.parse(entry)) + '\n';
    const heading = name.optional().parse(title);
    return this.queue.run(async () => {
      await fs.mkdir(this.folder, { recursive: true, mode: 0o700 });
      const begun = await this.regular(target);
      if (once && begun && (await fs.readFile(target, 'utf8')).includes(text)) return;
      await fs.appendFile(target, (begun || !heading ? '' : `# ${plain(heading)}\n`) + text, {
        mode: 0o600,
      });
    });
  }
  /** Whether the log is there. A log is an ordinary file: a link in its place is refused. */
  private async regular(target: string) {
    const existing = await fs.lstat(target).catch((error) => {
      if (!isMissing(error)) throw error;
    });
    if (existing && !existing.isFile()) throw Error('A work log must be a regular file');
    return !!existing;
  }
  /**
   * A task's log, oldest first: what came from an SSH host stands in the file where it
   * arrived, which may be after what was done here later. An entry that does not read as irori writes it, as
   * one a person changed or one cut short, is left out and counted; what stands
   * before the first entry or after an entry's end is the person's own.
   */
  read(taskId: string) {
    const target = this.file(taskId);
    return this.queue.run(async () => {
      // One that goes between the two is not there.
      const text = (await this.regular(target))
        ? await fs.readFile(target, 'utf8').catch((error) => {
            if (!isMissing(error)) throw error;
            return '';
          })
        : '';
      const entries: WorkLogEntry[] = [];
      let damaged = 0;
      // An editor may have saved the file with the line ends of its system.
      const lines = text.split(/\r?\n/);
      const starts = lines.flatMap((line, index) => (line.startsWith('## ') ? [index] : []));
      starts.forEach((start, index) => {
        try {
          entries.push(entryOf(lines[start], lines.slice(start + 1, starts[index + 1])));
        } catch {
          damaged++;
        }
      });
      entries.sort((a, b) => a.at.localeCompare(b.at));
      return { entries, damaged };
    });
  }
}
