import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  loggedFileLimit,
  loggedLine,
  loggedRequestLimit,
  loggedSummaryLimit,
  workLogEntry,
  type WorkLogEntry,
} from '../domain/work-log';
import { isMissing, readLocalJson, writeLocalJson } from '../host/local-json';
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

/** A summary as an entry keeps it: its beginning when it is longer than that. */
export const loggedSummary = (text: string) => cut(text.trim(), loggedSummaryLimit);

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
export const plain = (text: string) => text.replace(/[\\`*_[\]<>~|&#]/g, '\\$&');
const unplain = (text: string) => text.replace(/\\([\\`*_[\]<>~|&#])/g, '$1');

/**
 * A path or an id as a code span, which shows it as it is whatever marks it holds.
 * A span is one line: a character that would break it is written as U+FFFD.
 */
export function span(text: string) {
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

/** A text as quoted lines, with the line ends a Markdown file has. */
export const quoted = (text: string) =>
  text.split(/\r\n?|\n/).map((line) => (line ? `> ${line}` : '>'));
const unquoted = (lines: string[] = []) =>
  lines
    .filter((line) => line.startsWith('>'))
    .map((line) => line.slice(line.startsWith('> ') ? 2 : 1))
    .join('\n');
type Place = { scopeId: string; vault?: string };
/** A vault as an entry names it: its name when that is known, and its id. */
const vaultName = ({ scopeId, vault }: Place) =>
  vault === undefined ? span(scopeId) : `${plain(vault)} · ${span(scopeId)}`;
function vaultNamed(text: string): Place {
  const [, named, scope] = /^(?:(.*) · )?(`.*)$/s.exec(text)!;
  return { scopeId: unspan(scope), ...(named !== undefined && { vault: unplain(named) }) };
}
const known = (word: string, value: string | undefined) =>
  value === undefined ? [] : [`- ${word}: ${span(value)}`];

/** An entry as the Markdown a log holds. */
export function logText(entry: WorkLogEntry) {
  const out = [`## ${entry.at} · ${entry.type}`, ''];
  if (entry.type === 'destination' || entry.type === 'taken-out') {
    out.push(
      ...(entry.type === 'destination' ? known('Session', entry.session) : [`- By: ${entry.by}`]),
      ...known('File', entry.file),
      `- Vault: ${vaultName(entry.to)}`,
      ...known('Path', entry.to.path),
      '',
      end,
    );
    return out.join('\n');
  }
  if (entry.type === 'closed') return [...out, end].join('\n');
  if (entry.type === 'summary') {
    out.push(...known('Session', entry.session), '', '### Summary', '', ...quoted(entry.text));
    return [...out, '', end].join('\n');
  }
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
    ...quoted(entry.request),
  );
  if (entry.changes.length || entry.more?.changes) {
    out.push('', '### Changed', '');
    let vault: string | undefined;
    for (const item of entry.changes) {
      // Files of one vault that follow each other are listed under it.
      const head = `- ${vaultName(item)}`;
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
  const facts = new Map<string, string>();
  const sections = new Map<string, string[]>();
  let section: string[] | undefined;
  for (const line of body) {
    const title = /^### (.+)$/.exec(line)?.[1];
    if (title) sections.set(title, (section = []));
    else if (section) section.push(line);
    else {
      const item = /^- ([A-Za-z ]+): (.*)$/s.exec(line);
      if (item) facts.set(item[1], item[2]);
    }
  }
  const fact = (word: string) => {
    const value = facts.get(word);
    return value === undefined ? undefined : unspan(value);
  };
  if (type === 'destination' || type === 'taken-out')
    return workLogEntry.parse({
      type,
      at,
      ...(type === 'destination' ? { session: fact('Session') } : { by: facts.get('By') }),
      ...(facts.has('File') && { file: fact('File') }),
      to: { ...vaultNamed(facts.get('Vault')!), path: fact('Path') },
    });
  if (type === 'closed') return workLogEntry.parse({ type, at });
  if (type === 'summary')
    return workLogEntry.parse({
      type,
      at,
      session: fact('Session'),
      text: unquoted(sections.get('Summary')),
    });
  if (type === 'deleted') {
    const { named, rest } = files(sections.get('Files') ?? []);
    const session = facts.get('Session');
    return workLogEntry.parse({
      type,
      at,
      files: named,
      ...(rest && { more: rest }),
      ...(session !== undefined && { session: unspan(session) }),
    });
  }
  const [, title, id] = /^(.*) · (`.*)$/s.exec(facts.get('Session')!)!;
  const [, agent, model] = /^([a-z-]+)(?: · (`.*))?$/.exec(facts.get('Agent')!)!;
  const [, kind, ownerName, ownerId] = /^([a-z-]+) · (.*) · (`.*)$/s.exec(facts.get('Owner')!)!;
  const workspace = facts.get('Workspace');
  const length = facts.get('Request length');
  const request = unquoted(sections.get('Request'));
  const changes: Extract<WorkLogEntry, { type: 'run' }>['changes'] = [];
  let vault: Place | undefined;
  let moreChanges: number | undefined;
  for (const line of sections.get('Changed') ?? []) {
    if (!line.trim()) continue;
    const count = more.exec(line);
    const made = /^ {2}- ([a-z]+) (`.*)$/s.exec(line);
    if (count) moreChanges = Number(count[1]);
    else if (made) changes.push({ ...vault!, kind: made[1] as never, path: unspan(made[2]) });
    else vault = vaultNamed(/^- (.*)$/s.exec(line)![1]);
  }
  const sandbox = files(sections.get('Sandbox') ?? []);
  const rest = {
    ...(moreChanges && { changes: moreChanges }),
    ...(sandbox.rest && { sandbox: sandbox.rest }),
  };
  return workLogEntry.parse({
    type,
    at,
    runId: unspan(facts.get('Run')!),
    session: {
      id: unspan(id),
      title: unplain(title),
      agent,
      model: model === undefined ? null : unspan(model),
      owner: { kind, id: unspan(ownerId), name: unplain(ownerName) },
      ...(workspace !== undefined && { workspace: unspan(workspace) }),
    },
    ...(facts.has('Origin') && { origin: facts.get('Origin') }),
    request,
    ...(length !== undefined && { requestLength: Number(length) }),
    outcome: facts.get('Outcome'),
    changes,
    ...(sandbox.named.length && { sandbox: sandbox.named }),
    ...(Object.keys(rest).length && { more: rest }),
  });
}

/** Whether two paths are one folder on the disk. */
async function sameFolder(a: string, b: string) {
  const [one, other] = await Promise.all(
    [a, b].map(async (folder) => ({
      real: await fs.realpath(folder).catch(() => folder),
      info: await fs.stat(folder, { bigint: true }).catch(() => undefined),
    })),
  );
  return (
    one.real === other.real ||
    // A file system that numbers no files gives each the number 0.
    (!!one.info?.ino && one.info.ino === other.info?.ino && one.info.dev === other.info.dev)
  );
}

export class WorkLog {
  private readonly queue = new SerialQueue();

  /** `usual` is where the logs are until the person chooses another folder, kept in `setting`. */
  constructor(
    readonly usual: string,
    private readonly setting?: string,
  ) {}
  /** The folder the logs are in. */
  async folder() {
    const kept =
      this.setting &&
      z
        .object({ folder: z.string().refine(path.isAbsolute) })
        .safeParse(await readLocalJson(this.setting, null).catch(() => null));
    return kept && kept.success ? kept.data.folder : this.usual;
  }
  /**
   * Keeps the logs in another folder from now on, or in the usual one, and takes those
   * there are along. One the new folder has already, as from before the logs were moved
   * away from it, is added to: a log is read in the order of its entries' times.
   */
  async move(to = this.usual) {
    if (!this.setting) throw Error('This device keeps its logs in one place.');
    const setting = this.setting;
    return this.queue.run(async () => {
      const from = await this.folder();
      if (path.resolve(from) === path.resolve(to)) return;
      await fs.mkdir(to, { recursive: true, mode: 0o700 });
      // One folder by two names, through a link or in another case: nothing to take along.
      if (await sameFolder(from, to)) return writeLocalJson(setting, { folder: to });
      const moved: string[] = [];
      for (const id of await this.ids(from)) {
        const [source, target] = [from, to].map((folder) => path.join(folder, `${id}.md`));
        if (!(await this.regular(source))) continue;
        const text = await fs.readFile(source, 'utf8');
        const there = (await this.regular(target)) ? await fs.readFile(target, 'utf8') : undefined;
        if (!there?.includes(text)) await fs.appendFile(target, text, { mode: 0o600 });
        moved.push(source);
      }
      // The old ones go once every log is in the new folder and irori reads it there.
      await writeLocalJson(setting, { folder: to });
      for (const source of moved) await fs.rm(source, { force: true });
    });
  }
  /** The file of a task's log, when there is one. */
  async fileOf(taskId: string) {
    const target = await this.file(taskId);
    return (await this.regular(target)) ? target : undefined;
  }

  /** The ids of the tasks that have a log, the one written last first. */
  async list() {
    const ids = await this.ids(await this.folder());
    const at = new Map<string, number>();
    for (const id of ids)
      at.set(id, (await fs.lstat(await this.file(id)).catch(() => undefined))?.mtimeMs ?? 0);
    return ids.sort((a, b) => at.get(b)! - at.get(a)!);
  }
  private async ids(folder: string) {
    const names = await fs.readdir(folder).catch(() => [] as string[]);
    return names
      .filter((name) => name.endsWith('.md') && z.uuid().safeParse(name.slice(0, -3)).success)
      .map((name) => name.slice(0, -3));
  }
  private async file(taskId: string) {
    return path.join(await this.folder(), z.uuid().parse(taskId).toLowerCase() + '.md');
  }
  /**
   * Adds one fact to a task's log. `title` is what the conversation the log is named
   * by is called, when that is known: a log that begins with this entry is headed with
   * it, for the person who opens a file named by an id. `once` is a fact that may have
   * been written down before, as one a vault's SSH host sends again when it was not heard
   * to be taken: one the log holds already is not added.
   */
  append(taskId: string, entry: WorkLogEntry, title?: string, once = false) {
    z.uuid().parse(taskId);
    // A blank line first: an entry begins on a line of its own, also after one cut short.
    const text = '\n' + logText(workLogEntry.parse(entry)) + '\n';
    const heading = loggedLine.optional().parse(title);
    return this.queue.run(async () => {
      const target = await this.file(taskId);
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      const begun = await this.regular(target);
      if (once && begun && (await fs.readFile(target, 'utf8')).includes(text)) return;
      await fs.appendFile(target, (begun || !heading ? '' : `# ${plain(heading)}\n`) + text, {
        mode: 0o600,
      });
    });
  }
  /** The newest entries of a task's log as their file has them, as far as `limit` characters. */
  async text(taskId: string, limit: number) {
    const { entries } = await this.read(taskId);
    const out: string[] = [];
    let length = 0;
    for (const entry of entries.reverse()) {
      const text = logText(entry);
      length += text.length;
      if (out.length && length > limit) break;
      out.unshift(cut(text, limit));
    }
    return out.join('\n\n');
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
    z.uuid().parse(taskId);
    return this.queue.run(async () => {
      const target = await this.file(taskId);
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
