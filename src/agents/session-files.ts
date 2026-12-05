import { promises as fs } from 'node:fs';
import path from 'node:path';
import { agentIds, agentNames } from '../domain/types';
import type { ConversationMeta } from '../domain/conversation';
import { writeLocalFile } from '../host/local-json';
import type { StoredEvent } from './conversations';

// Every conversation irori keeps is also written as one JSONL file in
// `sessions`, beside the irori agent's folder (`~/irori/sessions`), so that
// any agent, on any CLI, reads what was said with every CLI in one format:
// `irori sessions` lists them and `irori sessions <id>` shows one
// (`sessionList` and `sessionShown` in prompts/irori-command.ts). The file is
// rewritten whole when a run ends; the conversation's own folder stays the
// record (ADR 017), and the CLIs' own transcripts are never read.

/** The folder of session files beside the irori agent's folder. */
export const sessionsFolder = (iroriAgentFolder: string) =>
  path.join(path.dirname(iroriAgentFolder), 'sessions');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fileOf = (folder: string, id: string) => {
  if (!uuid.test(id)) throw Error(`"${id}" is not a session id. Run "irori sessions".`);
  return path.join(folder, `${id}.jsonl`);
};

/** The first line of a session file. */
export interface SessionHeader {
  type: 'session';
  id: string;
  cli: string;
  cliName: string;
  model: string | null;
  owner: { kind: 'vault' | 'irori-agent'; name: string };
  title: string;
  createdAt: string;
  updatedAt: string;
  /** The CLI's own session ids, oldest first: where its transcript is found. */
  nativeSessions: string[];
}
/**
 * Every later line: one message, tool call, status, error or end of a run. The
 * person's messages have the role `user`; the rest are the agent's.
 */
export interface SessionLine {
  type: StoredEvent['type'];
  at: string;
  runId: string;
  role: StoredEvent['role'];
  text: string;
  details?: string;
  outcome?: StoredEvent['outcome'];
}

/** Writes a conversation's session file from its metadata and the lines in its view. */
export async function writeSession(folder: string, meta: ConversationMeta, events: StoredEvent[]) {
  const header: SessionHeader = {
    type: 'session',
    id: meta.id,
    cli: meta.agent,
    cliName: agentNames[meta.agent],
    model: meta.model,
    owner: { kind: meta.owner.kind, name: meta.owner.name },
    title: meta.title,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    nativeSessions: [
      ...new Set([
        ...events.flatMap((event) => (event.native ? [event.native.handle] : [])),
        ...Object.values(meta.native).map((entry) => entry.handle),
      ]),
    ],
  };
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
      runId: event.runId,
      role: event.role,
      text: event.text,
      ...(event.details !== undefined && { details: event.details }),
      ...(event.outcome && { outcome: event.outcome }),
    });
  }
  await writeLocalFile(
    fileOf(folder, meta.id),
    [header, ...lines].map((line) => JSON.stringify(line) + '\n').join(''),
  );
}

/** Whether the session file is at least as new as every file of its conversation. */
export async function sessionCurrent(folder: string, id: string, sources: string[]) {
  const written = await fs.stat(fileOf(folder, id)).catch(() => undefined);
  if (!written) return false;
  for (const source of sources) {
    const changed = await fs.stat(source).catch(() => undefined);
    if (changed && changed.mtimeMs > written.mtimeMs) return false;
  }
  return true;
}

export const removeSession = (folder: string, id: string) =>
  fs.rm(fileOf(folder, id), { force: true });

/** A session file's first line, read without the rest. */
async function readHeader(file: string): Promise<SessionHeader | undefined> {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const first = buffer.subarray(0, bytesRead).toString('utf8').split('\n', 1)[0];
    const header = JSON.parse(first) as SessionHeader;
    return header?.type === 'session' && agentIds.includes(header.cli as never)
      ? header
      : undefined;
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/** The session files of `folder`, newest first; files that are not sessions are left out. */
export async function readSessions(folder: string) {
  const names = await fs.readdir(folder).catch(() => [] as string[]);
  const headers: SessionHeader[] = [];
  // One file at a time, so that thousands of them never exhaust the open files.
  for (const name of names) {
    if (!name.endsWith('.jsonl') || !uuid.test(name.slice(0, -6))) continue;
    const header = await readHeader(path.join(folder, name)).catch(() => undefined);
    if (header) headers.push(header);
  }
  return headers.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** One session file: its header, its path and its readable lines. */
export async function readSession(folder: string, id: string) {
  const file = fileOf(folder, id);
  const text = await fs.readFile(file, 'utf8').catch(() => {
    throw Error(`No session "${id}". Run "irori sessions".`);
  });
  const [first, ...rest] = text.split('\n').filter(Boolean);
  const header = JSON.parse(first) as SessionHeader;
  const lines = rest.flatMap((raw) => {
    try {
      return [JSON.parse(raw) as SessionLine];
    } catch {
      return [];
    }
  });
  return { header, file, lines };
}
