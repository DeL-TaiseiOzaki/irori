import { promises as fs } from 'node:fs';
import path from 'node:path';
import { agentNames } from '../domain/types';
import { headerMeta, storedEvent, type StoredEvent } from './conversations';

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
const fileOf = (folder: string, id: string) => {
  if (!uuid.test(id)) throw Error(`"${id}" is not a session id. Run "irori sessions".`);
  return path.join(folder, `${id}.jsonl`);
};

/** What `irori sessions` says of a conversation. */
export interface SessionHeader {
  id: string;
  cliName: string;
  model: string | null;
  owner: { kind: 'vault' | 'irori-agent'; name: string };
  title: string;
  createdAt: string;
  updatedAt: string;
  /** The CLI's own session ids, oldest first: where its transcript is found. */
  nativeSessions: string[];
}
/** One event as `irori sessions <id>` shows it; the person's messages have the role `user`. */
export interface SessionLine {
  type: StoredEvent['type'];
  at: string;
  role: StoredEvent['role'];
  text: string;
}

function header(line: string, id: string, events: StoredEvent[] = []): SessionHeader {
  const meta = headerMeta(line, id);
  return {
    id,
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
}

/** A conversation file's first line, read without the rest. */
async function firstLine(file: string) {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(64 * 1024 + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString('utf8').split('\n', 1)[0];
  } finally {
    await handle.close();
  }
}

/** The conversations in `folder`, newest first; a file that is not one is left out. */
export async function readSessions(folder: string) {
  const names = await fs.readdir(folder).catch(() => [] as string[]);
  const sessions: SessionHeader[] = [];
  // One file at a time, so that thousands of them never exhaust the open files.
  for (const name of names) {
    const id = name.slice(0, -'.jsonl'.length);
    if (!name.endsWith('.jsonl') || !uuid.test(id)) continue;
    try {
      sessions.push(header(await firstLine(path.join(folder, name)), id));
    } catch {
      // Damaged or not a conversation: the window lists it for deletion.
    }
  }
  return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** One conversation: what it is, its file and its events, a streamed reply joined. */
export async function readSession(folder: string, id: string) {
  const file = fileOf(folder, id);
  const text = await fs.readFile(file, 'utf8').catch(() => {
    throw Error(`No session "${id}". Run "irori sessions".`);
  });
  const [first = '', ...rest] = text.split('\n').filter(Boolean);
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
    lines.push({ type: event.type, at: event.at, role: event.role, text: event.text });
  }
  let described: SessionHeader;
  try {
    described = header(first, id, events);
  } catch {
    throw Error(`The session "${id}" cannot be read.`);
  }
  return { header: described, file, lines };
}
