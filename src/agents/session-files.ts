import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ConversationMeta } from '../domain/conversation';
import { agentNames } from '../domain/types';
import type { WorkLogEntry } from '../domain/work-log';
import { headerMeta, storedEvent, type StoredEvent } from './conversations';
import { logText, type WorkLog } from './work-log';

// irori keeps every conversation, with every CLI, as one JSONL file in
// `sessions`, beside the irori agent's folder (`~/irori/sessions`, ADR 081):
// its metadata on the first line (`type: "session"`), then one event per line.
// `ConversationStore` writes them; this reads them for `irori sessions`, which
// lists them and shows one (`sessionList` and `sessionShown` in
// prompts/irori-command.ts). The CLIs' own transcripts are never read.

/** The folder of conversations beside the irori agent's folder. */
export const sessionsFolder = (iroriAgentFolder: string) =>
  path.join(path.dirname(iroriAgentFolder), 'sessions');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What `irori sessions` says of a conversation. */
export interface SessionHeader {
  id: string;
  cliName: string;
  model: string | null;
  owner: { kind: 'vault' | 'irori-agent'; name: string };
  title: string;
  createdAt: string;
  updatedAt: string;
}
/**
 * One event as `irori sessions <id>` shows it; the person's messages have the role
 * `user`, and so has a sub-session's report that irori gave the agent (`irori`).
 */
export interface SessionLine {
  type: StoredEvent['type'];
  at: string;
  role: StoredEvent['role'];
  text: string;
  irori?: true;
}

function header(meta: ConversationMeta): SessionHeader {
  return {
    id: meta.id,
    cliName: agentNames[meta.agent],
    model: meta.model,
    owner: { kind: meta.owner.kind, name: meta.owner.name },
    title: meta.title,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
  };
}

/** The vaults here are both current workspace members and handed to this request. */
export type SessionScope =
  { vault: string } | { workspace: string | undefined; vaults: ReadonlySet<string> };

/** Read the first line before any events, keeping the same file open for an allowed read. */
async function openSession(folder: string, id: string) {
  // All ids reaching here are validated by the command, directory listing or headerMeta.
  const file = path.join(folder, `${id}.jsonl`);
  if (!(await fs.lstat(file)).isFile()) throw Error('Not a session file');
  return fs.open(file, 'r');
}

async function firstLine(handle: fs.FileHandle) {
  const buffer = Buffer.alloc(64 * 1024 + 1);
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
  return buffer.subarray(0, bytesRead).toString('utf8').split('\n', 1)[0];
}

async function metadata(folder: string, id: string) {
  const handle = await openSession(folder, id);
  try {
    return headerMeta(await firstLine(handle), id);
  } finally {
    await handle.close();
  }
}

async function visible(folder: string, scope: SessionScope, meta: ConversationMeta) {
  // In no list but the trash's own (ADR 113).
  if (meta.trashed) return false;
  if ('vault' in scope) return meta.owner.kind === 'vault' && meta.owner.id === scope.vault;
  if (meta.owner.kind === 'irori-agent') return meta.workspace === scope.workspace;
  if (!scope.workspace || !scope.vaults.has(meta.owner.id)) return false;

  // A vault can belong to several workspaces. A copy drops handedBy, so check
  // the original as well. Missing, damaged or cyclic ancestry grants no access.
  const visited = new Set<string>();
  let source = meta;
  while (source.forkedFrom) {
    if (visited.has(source.id)) return false;
    visited.add(source.id);
    source = await metadata(folder, source.forkedFrom.conversationId);
    if (source.owner.kind !== 'vault' || source.owner.id !== meta.owner.id) return false;
  }
  if (!source.handedBy) return true;
  const parent = await metadata(folder, source.handedBy.conversationId);
  return parent.owner.kind === 'irori-agent' && parent.workspace === scope.workspace;
}

/** Says of a conversation by its id whether this request may read it, looking at each once. */
function visibleSessions(folder: string, scope: SessionScope) {
  const known = new Map<string, Promise<boolean>>();
  return (id: string) => {
    const found =
      known.get(id) ??
      metadata(folder, id)
        .then((meta) => visible(folder, scope, meta))
        // A conversation that is gone or damaged says no more whose it was.
        .catch(() => false);
    known.set(id, found);
    return found;
  };
}

/** What `irori log` says of a task in its list. */
export interface LogHeader {
  id: string;
  /** When its last entry was written. */
  at: string;
  title: string;
}
/** How many logs `irori log` looks through for its list, latest first. */
const logsLookedAt = 500;

/**
 * The entries of a task's log this request may read: those that name a conversation
 * it may read, and the ones that name none where the log is that of such a
 * conversation. A task can have sessions of several places (ADR 112 decision 9).
 */
async function visibleEntries(
  logs: WorkLog,
  id: string,
  readable: (session: string) => Promise<boolean>,
) {
  const out: WorkLogEntry[] = [];
  for (const entry of (await logs.read(id)).entries) {
    const session =
      entry.type === 'run'
        ? entry.session.id
        : entry.type === 'destination' || entry.type === 'summary' || entry.type === 'deleted'
          ? entry.session
          : undefined;
    if (await readable(session ?? id)) out.push(entry);
  }
  return out;
}

/** The logs this agent may read, latest first. */
export async function readLogs(folder: string, logs: WorkLog, scope: SessionScope) {
  const readable = visibleSessions(folder, scope);
  const out: LogHeader[] = [];
  for (const id of (await logs.list()).slice(0, logsLookedAt)) {
    const entries = await visibleEntries(logs, id, readable).catch(() => []);
    const last = entries.at(-1);
    if (!last) continue;
    const [run] = entries.flatMap((entry) => (entry.type === 'run' ? [entry] : []));
    out.push({ id, at: last.at, title: run?.session.title ?? '' });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** One task's log as its file has it, without what this request may not read. */
export async function readLog(folder: string, logs: WorkLog, id: string, scope: SessionScope) {
  const entries = uuid.test(id)
    ? await visibleEntries(logs, id, visibleSessions(folder, scope)).catch(() => [])
    : [];
  if (!entries.length) throw Error(`No work log "${id}". Run "irori log".`);
  return entries.map(logText).join('\n\n');
}

/** The conversations available to this agent, newest first. */
export async function readSessions(folder: string, scope: SessionScope) {
  const names = await fs.readdir(folder).catch(() => [] as string[]);
  const sessions: SessionHeader[] = [];
  // One file at a time, so that thousands of them never exhaust the open files.
  for (const name of names) {
    const id = name.slice(0, -'.jsonl'.length);
    if (!name.endsWith('.jsonl') || !uuid.test(id)) continue;
    try {
      const meta = await metadata(folder, id);
      if (await visible(folder, scope, meta)) sessions.push(header(meta));
    } catch {
      // Damaged or not a conversation: the window lists it for deletion.
    }
  }
  return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** A guessed id outside this request's scope is indistinguishable from a missing one. */
export async function readSession(folder: string, id: string, scope: SessionScope) {
  if (!uuid.test(id)) throw Error(`"${id}" is not a session id. Run "irori sessions".`);
  const unavailable = () => Error(`No session "${id}". Run "irori sessions".`);
  const handle = await openSession(folder, id).catch(() => {
    throw unavailable();
  });
  let meta: ConversationMeta;
  let rest: string[];
  try {
    const first = await firstLine(handle);
    meta = headerMeta(first, id);
    if (!(await visible(folder, scope, meta))) throw unavailable();
    const [current, ...events] = (await handle.readFile('utf8')).split('\n');
    if (current !== first) throw unavailable();
    rest = events;
  } catch {
    throw unavailable();
  } finally {
    await handle.close();
  }
  const events = rest.flatMap((raw) => {
    try {
      const event = storedEvent.parse(JSON.parse(raw));
      return event.aside ? [] : [event];
    } catch {
      return [];
    }
  });
  const lines: SessionLine[] = [];
  let streamed: string | undefined;
  for (const event of events) {
    const last = lines.at(-1);
    // A streamed reply is written in several lines under one id.
    if (event.type === 'text' && last?.type === 'text' && streamed === event.id) {
      last.text += event.text;
      continue;
    }
    streamed = event.type === 'text' ? event.id : undefined;
    lines.push({
      type: event.type,
      at: event.at,
      role: event.role,
      text: event.text,
      ...(event.role === 'user' && (event.delegate || event.hook) && { irori: true as const }),
    });
  }
  return { header: header(meta), lines };
}
