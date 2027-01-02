import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  agentAccessModes,
  agentIds,
  agentNames,
  delegateStates,
  requestDecisions,
  runOutcomes,
  type AgentEvent,
  type AgentId,
  type Delegate,
  type StartRun,
} from '../domain/types';
import {
  conversationMeta,
  aboutFile,
  messageAbout,
  conversationName,
  conversationTitle,
  messageInput,
  notWhileQueued,
  queuedMessage,
  type ConversationMeta,
  type ConversationOwner,
  type ConversationRow,
  type ConversationSummary,
  type QueuedMessage,
} from '../domain/conversation';
import { isStep, isSubAgentCall } from '../domain/log-step';
import { readLocalJson, writeLocalFile, writeLocalJson } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';
import type { DeviceIdentity } from '../host/device';
import { t } from '../domain/i18n';
import { clipStart } from '../domain/clip-text';
import { accountId } from '../domain/providers';
import { attachmentLimit, attachmentRef, type AttachmentRef } from '../domain/attachments';
import { changedFiles, runChange, runChangeLimit } from '../domain/run-changes';

const MiB = 1024 * 1024;
/** A tool's details are kept to their first 1 MiB (ADR 017 D1). */
export const detailLimit = MiB;
/** What a view gets of an event's details; the conversation keeps up to `detailLimit`. */
export const viewDetails = 16000;
/** Streamed text is written in lines of at most this many characters, all under one id. */
const lineText = MiB;
/** A longer line is not read. */
const lineLimit = 8 * MiB;
const metaLimit = 64 * 1024;
const queueLimit = MiB;
/** How many instructions a conversation's queue takes in. */
const queueCount = 20;
/**
 * The newest events a view is sent, those a conversation shows and the steps of its work
 * each up to this many and this size (ADR 117); the file keeps all of them.
 */
const viewEvents = 1000;
const viewBytes = 8 * MiB;
/** How much of a file is read past the last step a view gets, for what came before the steps. */
const viewReach = 32 * MiB;
/** A conversation's file is read from its end this many bytes at a time. */
const chunkSize = 256 * 1024;
/** How many conversations keep the count of the lines before their view window. */
const countedLimit = 256;

const delegate = z.object({ scopeId: z.string(), task: z.string(), state: z.enum(delegateStates) });
/**
 * One line of `events.jsonl`. Permission and question requests are kept as status
 * text, never as something to answer. Lines of a streamed reply share its id and
 * are joined when read.
 */
const nativePoint = z.object({
  device: z.uuid(),
  root: z.string().regex(/^[0-9a-f]{64}$/),
  access: z.enum(agentAccessModes),
  /** The further account whose folder holds the session (ADR 115). */
  account: accountId.optional(),
  /** At this point the session had not been shown to have heard the conversation. */
  untold: z.literal(true).optional(),
  handle: z.string().min(1).max(4096),
  at: z.string().min(1).max(400),
});
export const storedEvent = z.object({
  id: z.uuid(),
  runId: z.string().min(1).max(200),
  at: z.iso.datetime(),
  role: z.enum(['user', 'agent']),
  type: z.enum(['status', 'text', 'tool', 'error', 'done']),
  text: z.string(),
  details: z.string().optional(),
  /** The bytes `details` had before being kept to their first 1 MiB. */
  cut: z.number().int().positive().optional(),
  outcome: z.enum(runOutcomes).optional(),
  delegate: delegate.optional(),
  /** The message is a background hook's, which began the turn (ADR 058). */
  hook: z.literal(true).optional(),
  call: z.string().max(400).optional(),
  result: z.literal(true).optional(),
  /** The call that started the CLI's own sub-agent which took this step (ADR 117). */
  parent: z.string().max(400).optional(),
  /** Files the person attached to the message. */
  attachments: z.array(attachmentRef).max(attachmentLimit).optional(),
  changes: z.array(runChange).max(runChangeLimit).optional(),
  about: z.array(aboutFile).max(21).optional(),
  /**
   * On a run's end: where its CLI's own session stood, so that a later turn can
   * go on from there (ADR 017 D6). Claude Code's last entry of the turn, Codex's
   * turn; kept for the device and checkout it was made on.
   */
  native: nativePoint.optional(),
  /**
   * Set aside by a rewind (its id): kept in the file, left out of copies and of what a
   * CLI is told, and of the view unless `kept`.
   */
  aside: z.uuid().optional(),
  /** Set aside, but of a run that changed files: the view shows it, read only (ADR 106). */
  kept: z.literal(true).optional(),
  /** On the first message of such a run: the files it changed. */
  changed: z.array(z.string()).optional(),
  /**
   * A permission's or a question's record, saved as it ended: what was decided, and
   * about what (the file or command, or the answer). Older records say neither.
   */
  decision: z.enum(requestDecisions).optional(),
  target: z.string().max(viewDetails).optional(),
  /** Words irori was handing to the run when it stopped: the CLI may not have them (ADR 056). */
  unconfirmed: z.literal(true).optional(),
});
export type StoredEvent = z.infer<typeof storedEvent>;
export type NativePoint = z.infer<typeof nativePoint>;

/**
 * What only this device knows of a conversation (ADR 017 D2): the instructions
 * waiting to be sent and the run in progress. Kept in irori's data directory,
 * never in the conversations folder.
 */
export const deviceState = z
  .object({
    schemaVersion: z.literal(1),
    conversationId: z.uuid(),
    owner: z.uuid(),
    agent: z.enum(agentIds),
    // One more than a queue takes in: an instruction handed back joins a queue filled meanwhile.
    queued: z
      .array(
        queuedMessage.extend({
          /**
           * The run that is being handed the instruction (ADR 056): it waits no more, and is
           * kept here until its words are in the conversation or it waits again. An irori
           * from before this reads it as one that waits, in a queue a start leaves paused.
           */
          handing: z.uuid().optional(),
        }),
      )
      .max(queueCount + 1),
    active: z
      .object({
        runId: z.uuid(),
        /** The id of the person's message that started it. */
        eventId: z.uuid(),
        at: z.iso.datetime(),
        input: messageInput,
        /** The message is a sub-session's report, which irori gave the agent (ADR 114). */
        reported: delegate.optional(),
        /** The message is a background hook's (ADR 058). */
        hook: z.literal(true).optional(),
      })
      .optional(),
  })
  .strict();
export type DeviceState = z.infer<typeof deviceState>;
/** The instructions that wait: not the one being handed to a run. */
const waiting = (state?: DeviceState): QueuedMessage[] =>
  state?.queued.filter((item) => !item.handing) ?? [];

/**
 * Where conversations are kept when no other folder is given: on a vault host, and in
 * tests. On the person's device it is `~/irori/sessions` (`sessionsFolder`, ADR 081).
 */
export const dataSessionsFolder = (dataDir: string) => path.join(dataDir, 'sessions');
/** A conversation's first line: its metadata, marked as the session's (ADR 081). */
export const sessionHeader = (meta: ConversationMeta) => jsonLine({ type: 'session', ...meta });
/** The metadata a first line holds, or why it holds none. */
export function headerMeta(line: string, id: string) {
  const raw: unknown = JSON.parse(line);
  const { type, ...value } = (raw ?? {}) as Record<string, unknown>;
  if (type !== 'session') throw Error('The first line is not the session');
  const meta = conversationMeta.parse(value);
  if (meta.id !== id) throw Error('The first line names another conversation');
  return meta;
}
/**
 * The first line of a conversation's file and where its events start, read
 * without the rest; undefined when no line ends within `metaLimit`.
 */
async function readHead(handle: fs.FileHandle, size: number) {
  const buffer = Buffer.alloc(Math.min(size, metaLimit + 1));
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
  const newline = buffer.subarray(0, bytesRead).indexOf(10);
  return newline < 0
    ? undefined
    : { line: buffer.subarray(0, newline).toString('utf8'), start: newline + 1 };
}
export const stateFolder = (dataDir: string) => path.join(dataDir, 'conversation-state');
/** A checkout path as a conversation records it, so no local path enters its folder. */
export const rootDigest = (root: string) => createHash('sha256').update(root).digest('hex');
const uuidName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Runs `act` on every item, at most `width` at a time. */
async function inTurns<T>(items: readonly T[], width: number, act: (item: T) => Promise<void>) {
  const left = items.values();
  await Promise.all(
    Array.from({ length: width }, async () => {
      for (const item of left) await act(item);
    }),
  );
}
/** What `operation` gives, or undefined when the file it reaches is missing. */
const ifExists = <T>(operation: Promise<T>) =>
  operation.catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });

export const otherWorkspace = () =>
  t(
    'この会話は別のワークスペースの irori agent の会話です。',
    "This conversation is the irori agent's in another workspace.",
  );
export const notYours = () =>
  t('この会話は別の持ち主のものです。', 'This conversation belongs to someone else.');
const noConversation = () => t('この会話はありません。', 'This conversation no longer exists.');
/** A conversation lost its file. Device write errors must still be retried. */
class LostHistory extends Error {}
function historyFileError(error: NodeJS.ErrnoException): never {
  if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EISDIR'].includes(error.code ?? ''))
    throw new LostHistory(noConversation(), { cause: error });
  throw error;
}
const notQueued = () =>
  t('この指示は送信待ちにありません。', 'This instruction is not in the queue.');
export const stopFirst = () => t('実行を停止してから行ってください。', 'Stop the run first.');
const emptyFirst = () =>
  t('送信待ちを取り消してから行ってください。', 'Cancel the queued instructions first.');
/** Said in place of the end of a run an earlier host left unfinished. */
export const unconfirmedRun = () =>
  t(
    '前回の実行結果は未確認です。この指示は再送していません。',
    'The previous run did not report its result. This instruction was not sent again.',
  );

/** The files a conversation is found by, with these added: the latest 200. */
function noted(meta: ConversationMeta, files?: { scopeId: string; path: string }[]) {
  if (!files?.length) return {};
  const all = new Map((meta.notes ?? []).map((file) => [`${file.scopeId}/${file.path}`, file]));
  for (const { scopeId, path } of files) {
    const key = `${scopeId}/${path}`;
    all.set(key, { ...all.get(key), scopeId, path });
  }
  return { notes: [...all.values()].slice(-200) };
}

/** A new conversation's metadata: none of it pinned, archived, forked, handed on or resumed yet. */
export const newMeta = (
  meta: Pick<
    ConversationMeta,
    'id' | 'owner' | 'agent' | 'model' | 'title' | 'titleSource' | 'createdAt' | 'linkedNote'
  > &
    Partial<ConversationMeta>,
): ConversationMeta => ({
  schemaVersion: 1,
  updatedAt: meta.createdAt,
  vaults: [],
  pinned: false,
  archived: false,
  forkedFrom: null,
  native: {},
  ...meta,
});

const nativeKeys = conversationMeta.shape.native.valueType.shape;
/** What a later version added to a native entry, which one saved by this version keeps. */
const addedLater = (entry: NativeSession | undefined) =>
  Object.fromEntries(
    Object.entries(entry ?? {}).filter(([key]) => !Object.hasOwn(nativeKeys, key)),
  );
/** A session's point as the native entry that goes on from it as a new branch. */
const branchFrom = (point: NativePoint): NativeSession => ({
  handle: point.handle,
  access: point.access,
  root: point.root,
  ...(point.account && { account: point.account }),
  ...(point.untold && { untold: true as const }),
  branch: { at: point.at },
});
/** A copy's title: the original's, marked. */
const forkTitle = (title: string) =>
  [...t(`${title}（分岐）`, `${title} (branch)`)].slice(0, 200).join('');
const runningNow = () =>
  t(
    'この会話は実行中です。終わってから操作してください。',
    'This conversation is running. Try again when it ends.',
  );

/** Keeps a value to its first `limit` UTF-8 bytes, on a character boundary. */
export function cutBytes(value: string, limit: number): { value: string; cut?: number } {
  if (value.length * 3 <= limit) return { value };
  const bytes = Buffer.from(value);
  if (bytes.length <= limit) return { value };
  let end = limit;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return { value: bytes.subarray(0, end).toString('utf8'), cut: bytes.length };
}

/**
 * One line of `events.jsonl`. JSON leaves U+2028 and U+2029 unescaped, and some
 * line readers split at them; escaped, a line ends only at its newline.
 */
export const jsonLine = (value: unknown) =>
  JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029') + '\n';
/** A line that parsed as an event, as it was written: with the keys a later version added. */
const asWritten = (raw: string) => JSON.parse(raw) as StoredEvent;
/** An event as `events.jsonl` keeps it. */
export function storedLine(
  event: AgentEvent,
  at = event.at ?? new Date().toISOString(),
): StoredEvent {
  const details = event.details === undefined ? undefined : cutBytes(event.details, detailLimit);
  return storedEvent.parse({
    id: event.id ?? randomUUID(),
    runId: event.runId,
    at,
    role: event.role === 'user' ? 'user' : 'agent',
    type: event.type === 'permission' || event.type === 'question' ? 'status' : event.type,
    text: event.text,
    details: details?.value,
    cut: details?.cut ?? event.cut,
    outcome: event.outcome,
    delegate: event.delegate,
    hook: event.hook || undefined,
    call: event.call,
    result: event.result || undefined,
    parent: event.parent,
    attachments: event.attachments?.length ? event.attachments : undefined,
    changes: event.changes?.length ? event.changes : undefined,
    about: event.about,
    unconfirmed: event.unconfirmed || undefined,
    decision: event.decision,
    // What was allowed is kept whole, every file of it; a long answer keeps its start.
    target: event.target
      ? clipStart(event.target, event.type === 'question' ? 400 : viewDetails)
      : undefined,
  });
}

/**
 * The lines of `[start, end)` in a file, newest first, each with the byte it starts
 * at: `start` and `end` lie on line boundaries. A line over `lineLimit` is given
 * without its text, and a blank line is left out. The file is read from the end
 * a chunk at a time, so a caller that stops early never reads the rest.
 */
async function* linesBackward(
  handle: fs.FileHandle,
  start: number,
  end: number,
): AsyncGenerator<{ line?: string; offset: number }> {
  let tail: Buffer[] = [];
  let tailSize = 0;
  let skipping = false;
  const give = (bytes: Buffer, offset: number) => {
    const line = bytes.toString('utf8');
    return line.trim() ? { line, offset } : undefined;
  };
  while (end > start) {
    const from = Math.max(start, end - chunkSize);
    const chunk = Buffer.allocUnsafe(end - from);
    for (let read = 0; read < chunk.length;) {
      const { bytesRead } = await handle.read(chunk, read, chunk.length - read, from + read);
      if (!bytesRead) throw Error('events.jsonl ended before its recorded size');
      read += bytesRead;
    }
    let stop = chunk.length;
    while (stop > 0) {
      const newline = chunk.lastIndexOf(10, stop - 1);
      if (newline < 0) break;
      const offset = from + newline + 1;
      if (skipping) {
        skipping = false;
        yield { offset };
      } else {
        const head = chunk.subarray(newline + 1, stop);
        const given = give(tail.length ? Buffer.concat([head, ...tail]) : head, offset);
        if (given) yield given;
      }
      tail = [];
      tailSize = 0;
      stop = newline;
    }
    if (!skipping && stop > 0) {
      tail.unshift(chunk.subarray(0, stop));
      tailSize += stop;
      // A line longer than the limit is counted once and skipped without holding it.
      if (tailSize > lineLimit) {
        skipping = true;
        tail = [];
        tailSize = 0;
      }
    }
    end = from;
  }
  if (skipping) yield { offset: start };
  else if (tail.length) {
    const given = give(Buffer.concat(tail), start);
    if (given) yield given;
  }
}

/**
 * What a stored line says of itself without being parsed: its id and kind, and whether it
 * is a step of the work, when it has the shape of an event.
 */
const lineShape = (line: string) => {
  line = line.trimEnd();
  if (line[0] !== '{' || !line.endsWith('}')) return undefined;
  const id = /"id":"([0-9a-f-]{36})"/.exec(line);
  const type = /"type":"(status|text|tool|error|done)"/.exec(line);
  return id && type
    ? {
        id: id[1],
        type: type[1],
        // A sub-agent's step names its call after its words, wherever its details end.
        step:
          type[1] === 'tool' &&
          (!isSubAgentCall(/"text":"([^"\\]*)/.exec(line)?.[1] ?? '') ||
            /"(?:parent|delegate)":["{]/.test(line)),
        // Left out of the view: set aside, and not kept in it.
        aside: /"aside":"[0-9a-f-]{36}"/.test(line) && !line.includes('"kept":true'),
      }
    : undefined;
};

/**
 * The newest events as a view gets them, taken newest first. Lines of one streamed
 * reply join into its event; an older event is taken while fewer than `viewEvents`
 * of its sort are kept and those are within `viewBytes`, so the event crossing the
 * byte limit stays, as it did when the file was read from its start. Once the steps
 * are full the ones before them are only counted, so that the messages before a long
 * stretch of work are still found.
 */
class ViewWindow {
  private kept: StoredEvent[] = [];
  private sizes = { shown: { count: 0, bytes: 0 }, steps: { count: 0, bytes: 0 } };
  /** Steps left out between events that are kept. */
  skipped = 0;
  get full() {
    return this.isFull(this.sizes.steps);
  }
  private isFull(size: { count: number; bytes: number }) {
    return size.count >= viewEvents || size.bytes > viewBytes;
  }
  /** False when the window is complete and `line` begins an older event. */
  take(line: StoredEvent) {
    const oldest = this.kept.at(-1);
    if (line.type === 'text' && oldest?.type === 'text' && oldest.id === line.id) {
      oldest.text = line.text + oldest.text;
      this.sizes.shown.bytes += Buffer.byteLength(line.text);
      return true;
    }
    const step = isStep(line);
    if (step && this.full) {
      this.skipped++;
      return true;
    }
    const size = step ? this.sizes.steps : this.sizes.shown;
    if (this.isFull(size)) return false;
    // Copy the shortened string: a slice can keep the full tool output alive.
    const details =
      line.details && line.details.length > viewDetails
        ? structuredClone(line.details.slice(0, viewDetails))
        : line.details;
    this.kept.push({ ...line, details });
    size.count++;
    size.bytes += Buffer.byteLength(line.text) + (details?.length ?? 0);
    return true;
  }
  get events() {
    return [...this.kept].reverse();
  }
}

function viewEvent(line: StoredEvent, meta: ConversationMeta): AgentEvent {
  const { role, details, native: _native, aside: _aside, kept, ...rest } = line;
  return {
    ...rest,
    ...(kept && { redone: true }),
    conversationId: meta.id,
    scopeId: meta.owner.id,
    agent: meta.agent,
    ...(role === 'user' && { role: 'user' as const }),
    ...(details !== undefined && {
      details: details.length > viewDetails ? details.slice(0, viewDetails) : details,
    }),
  };
}

/** How a run's conversation is found or made, and what a new one says about itself. */
export interface Placement {
  owner: ConversationOwner;
  agent: AgentId;
  /** The irori agent's workspace for this request; none for a vault's. */
  workspace?: string;
  /** A new conversation may be made under this id: one the host chose, not one a view named. */
  create?: boolean;
  title?: string;
  titleSource?: ConversationMeta['titleSource'];
  routine?: ConversationMeta['routine'];
  handedBy?: ConversationMeta['handedBy'];
}
export interface OpenConversation {
  meta: ConversationMeta;
  events: AgentEvent[];
  earlier: number;
  earlierSteps: number;
  damaged: number;
  queued: QueuedMessage[];
  activeRunId?: string;
}
export type NativeSession = ConversationMeta['native'][string];

/**
 * The conversations irori keeps (ADR 017): a folder per conversation with its
 * metadata and its events, and beside them, in the data directory, what this
 * device is doing with each. Writes to one conversation go through one queue;
 * different conversations write independently.
 */
export class ConversationStore {
  readonly folder: string;
  private stateDir: string;
  private queues = new Map<string, SerialQueue>();
  private metas = new Map<string, ConversationMeta>();
  private damagedMetas = new Map<string, { owner?: string; reason: string }>();
  private states = new Map<string, DeviceState>();
  private damagedStates = new Map<string, Error>();
  /**
   * What the disk refused of a recovery as irori started: the lines still to write, and
   * the state without the earlier run. It goes ahead of the conversation's next write.
   */
  private unrecovered = new Map<string, { lines: StoredEvent[]; state: DeviceState }>();
  /**
   * Conversations closed on the board, and those whose failure a later routine run
   * settled, each marked by an empty `<id>.closed` or `.settled` beside the state.
   */
  private closed = new Set<string>();
  private settled = new Set<string>();
  /** When this device began to tell of failures: what failed before is not brought up. */
  private failuresSince = '';
  /** How each conversation's last run failed, read from the end of its file once. */
  private failures = new Map<string, ConversationSummary['failed'] | null>();
  /** Ids given to new conversations that have not had an instruction yet. */
  private reserved = new Map<
    string,
    { owner: string; agent: AgentId; workspace?: string; task?: string; chosen?: string[] }
  >();
  private buffers = new Map<string, StoredEvent[]>();
  /** Ignore late output while the run whose history disappeared is stopping. */
  private lost = new Set<string>();
  /** Conversations whose file is known to end with a newline. */
  private terminated = new Set<string>();
  /**
   * What the lines before a conversation's view window add up to, as far as `offset`:
   * the events they hold and the damaged ones among them. The file is append-only
   * and the window only moves on, so a later read counts from there.
   */
  private counted = new Map<
    string,
    { offset: number; events: number; steps: number; damaged: number; lastText?: string }
  >();
  private scanned?: Promise<void>;
  private loaded?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private clock = 0;
  constructor(
    dataDir: string,
    private device: DeviceIdentity,
    private onError: (error: unknown, conversationId?: string) => void = () => {},
    folder = dataSessionsFolder(dataDir),
  ) {
    this.folder = folder;
    this.stateDir = stateFolder(dataDir);
  }
  /** Runs `operation` after the conversation's earlier ones; a conversation at rest keeps no queue. */
  private queued<T>(id: string, operation: () => Promise<T>) {
    let queue = this.queues.get(id);
    if (!queue) this.queues.set(id, (queue = new SerialQueue()));
    return queue.run(operation).finally(() => {
      if (queue.busy || this.queues.get(id) !== queue) return;
      this.queues.delete(id);
      // Its file's end is checked again before the next write, unless a run is still adding to it.
      if (!this.states.get(id)?.active && !this.buffers.has(id)) this.terminated.delete(id);
    });
  }
  /** A time never earlier than the last one given, so queue order and last update are strict. */
  private now() {
    this.clock = Math.max(Date.now(), this.clock + 1);
    return new Date(this.clock).toISOString();
  }
  /** A conversation's one file: its metadata on the first line, then its events (ADR 081). */
  private file(id: string) {
    if (!uuidName.test(id)) throw Error('Invalid conversation id');
    return path.join(this.folder, `${id}.jsonl`);
  }
  private async openHistory(id: string, flags: number) {
    const file = this.file(id);
    const stat = await fs.lstat(file);
    if (!stat.isFile())
      throw new LostHistory(
        t(
          '会話のファイルが通常のファイルではありません。',
          'The conversation file is not an ordinary file.',
        ),
      );
    const handle = await fs.open(file, flags | (constants.O_NOFOLLOW ?? 0)).catch(historyFileError);
    return { handle, size: stat.size };
  }

  /** Reads this device's queues and recovers runs an earlier host left unfinished. */
  private init() {
    this.loaded ??= (async () => {
      const names = (await ifExists(fs.readdir(this.stateDir))) ?? [];
      for (const name of names) {
        const [marked, mark] = name.split('.', 2);
        if ((mark === 'closed' || mark === 'settled') && uuidName.test(marked))
          this[mark].add(marked);
        const id = name.replace(/\.json$/, '');
        if (!name.endsWith('.json') || !uuidName.test(id)) continue;
        try {
          const value = deviceState.parse(
            await readLocalJson(path.join(this.stateDir, name), undefined),
          );
          if (value.conversationId !== id)
            throw Error('The pending record names another conversation');
          this.states.set(id, value);
        } catch (error) {
          this.damagedStates.set(id, error as Error);
        }
      }
      this.failuresSince = await this.sinceWhen();
      // A new host cannot establish whether the old native turn completed. Never requeue it.
      // Every operation waits for this first, so it needs no conversation's queue.
      for (const [id, state] of this.states)
        if (state.active || waiting(state).length < state.queued.length)
          await this.recover(id, state).catch((error) =>
            this.damagedStates.set(id, error as Error),
          );
    })();
    return this.loaded;
  }
  private async recover(id: string, state: DeviceState) {
    const { active } = state;
    const handed = state.queued.filter((item) => item.handing);
    // The messages the file may lack: the one that started the run, and one handed to it.
    const missing = new Set(handed.map((item) => item.id));
    if (active) missing.add(active.eventId);
    // Handed to an earlier run, its words are before the message that started this one.
    const elsewhere = handed.some((item) => item.handing !== active?.runId);
    // They are among the newest lines, the one that started the run first; older ones are not
    // read. A line the crash cut short is not the message, even if its id survived the cut.
    await this.withEvents(id, async (handle, size, start) => {
      for await (const { line } of linesBackward(handle, start, size)) {
        const found = [...missing].find((eventId) => line?.includes(`"id":"${eventId}"`));
        if (!found) continue;
        try {
          if (storedEvent.parse(JSON.parse(line!)).id !== found) continue;
        } catch {
          continue;
        }
        missing.delete(found);
        if (!missing.size || (found === active?.eventId && !elsewhere)) break;
      }
    });
    const lines: StoredEvent[] = [];
    // The run was claimed and its message not yet written: the message comes back from the claim.
    if (active && missing.has(active.eventId))
      lines.push(
        storedLine(
          {
            id: active.eventId,
            runId: active.runId,
            type: 'status',
            role: 'user',
            text: active.input.prompt,
            attachments: active.input.attachments,
            about: messageAbout({ ...active.input, scopeId: state.owner }),
            ...(active.reported && { delegate: active.reported }),
            hook: active.hook,
          },
          active.at,
        ),
      );
    // Handed to the run, and irori stopped before it knew whether the CLI took it: kept where
    // it was said, marked, and never sent again by irori (ADR 056).
    for (const item of handed)
      if (missing.has(item.id))
        lines.push(
          storedLine({
            id: item.id,
            runId: item.handing!,
            type: 'status',
            role: 'user',
            text: item.prompt,
            about: messageAbout({ ...item, scopeId: state.owner }),
            unconfirmed: true,
          }),
        );
    if (active)
      lines.push(storedLine({ runId: active.runId, type: 'error', text: unconfirmedRun() }));
    const recovered = { ...state, queued: waiting(state), active: undefined };
    this.unrecovered.set(id, { lines, state: recovered });
    try {
      await this.settleRecovery(id);
    } catch (error) {
      if (error instanceof LostHistory) {
        this.unrecovered.delete(id);
        throw error;
      }
      // The queue was read, whatever the disk refuses to write of it.
      this.holdState(recovered);
    }
  }
  /** Writes what the disk refused of a recovery, if anything, before anything else is written. */
  private async settleRecovery(id: string) {
    const left = this.unrecovered.get(id);
    if (!left) return;
    await this.append(id, left.lines);
    left.lines = [];
    await this.putState(left.state);
    this.unrecovered.delete(id);
  }
  /** Written once, by the first irori that tells of failures after a restart (ADR 106). */
  private async sinceWhen() {
    const file = path.join(this.stateDir, 'failures-since');
    const known = await ifExists(fs.readFile(file, 'utf8')).catch(() => undefined);
    if (known) return known;
    const now = new Date().toISOString();
    await fs
      .mkdir(this.stateDir, { recursive: true, mode: 0o700 })
      .then(() => fs.writeFile(file, now, { mode: 0o600 }))
      // Unwritable, it starts from now at every launch: older failures stay untold.
      .catch(() => {});
    return now;
  }
  private marker(id: string, mark: 'closed' | 'settled') {
    return path.join(this.stateDir, `${id}.${mark}`);
  }
  /** Within a conversation's turn. One not yet begun has nothing to keep a mark by. */
  private async mark(id: string, mark: 'closed' | 'settled', on: boolean) {
    if (!on) {
      if (this[mark].delete(id)) await fs.rm(this.marker(id, mark), { force: true });
      return;
    }
    if (!(await this.loadMeta(id).catch(() => undefined))) return;
    await fs.mkdir(this.stateDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(this.marker(id, mark), '', { mode: 0o600 });
    this[mark].add(id);
  }
  /** Another instruction, or none ever again: what was marked no longer holds. */
  private async unmark(id: string) {
    await this.mark(id, 'closed', false);
    await this.mark(id, 'settled', false);
  }
  /** The person closed a conversation on the board, or brought it back (ADR 106). */
  setClosed(id: string, closed: boolean) {
    return this.queued(id, async () => {
      await this.init();
      await this.mark(id, 'closed', closed);
    });
  }
  /** A later run of the routine step that failed here succeeded (ADR 106). */
  settle(id: string) {
    return this.queued(id, async () => {
      await this.init();
      await this.mark(id, 'settled', true);
    });
  }
  /** Why the conversation's last run failed; undefined when it did not. */
  private async failure(id: string) {
    let known = this.failures.get(id);
    if (known !== undefined) return known ?? undefined;
    known = null;
    let runId: string | undefined;
    await this.withEvents(id, async (handle, size, start) => {
      for await (const { line } of linesBackward(handle, start, size)) {
        let event: StoredEvent;
        try {
          event = storedEvent.parse(JSON.parse(line!));
        } catch {
          continue;
        }
        if (event.aside) continue;
        if (!runId) {
          if (event.type === 'done' && event.outcome === 'failed') {
            if (event.at < this.failuresSince) break;
            known = {};
            runId = event.runId;
          } else if (event.type === 'done' || event.role === 'user') break;
          continue;
        }
        if (event.runId !== runId || event.role === 'user') break;
        if (event.type === 'error' && event.text.trim()) {
          known = { error: clipStart(event.text.trim(), 1000) };
          break;
        }
      }
    });
    this.failures.set(id, known);
    return known ?? undefined;
  }
  private usable(id: string) {
    const damaged = this.damagedStates.get(id);
    if (damaged)
      throw Error(
        t(
          'この会話の送信待ちの記録を読み込めません。',
          "Could not read this conversation's queued instructions.",
        ),
        { cause: damaged },
      );
  }
  private async writeState(state: DeviceState) {
    await this.settleRecovery(state.conversationId);
    await this.putState(state);
  }
  private async putState(state: DeviceState) {
    const file = path.join(this.stateDir, `${state.conversationId}.json`);
    const value = deviceState.parse(state);
    if (value.queued.length || value.active) await writeLocalJson(file, value);
    else await fs.rm(file, { force: true });
    this.holdState(value);
  }
  private holdState(state: DeviceState) {
    if (state.queued.length || state.active) this.states.set(state.conversationId, state);
    else this.states.delete(state.conversationId);
  }
  /**
   * Writes what has come about already, such as the end of a run. It holds here also when
   * the disk refuses it, and the conversation's next write says it.
   */
  private async settleState(state: DeviceState) {
    await this.writeState(state).finally(() => this.holdState(state));
  }
  private stateOf(meta: ConversationMeta): DeviceState {
    return (
      this.states.get(meta.id) ?? {
        schemaVersion: 1,
        conversationId: meta.id,
        owner: meta.owner.id,
        agent: meta.agent,
        queued: [],
      }
    );
  }

  /** Reads every conversation's metadata once; later writes keep the index current. */
  private scan() {
    this.scanned ??= (async () => {
      const entries = (await ifExists(fs.readdir(this.folder, { withFileTypes: true }))) ?? [];
      await inTurns(entries, 8, async (entry) => {
        const id = entry.name.slice(0, -'.jsonl'.length);
        if (entry.name.endsWith('.jsonl') && uuidName.test(id))
          await this.loadMeta(id).catch(() => {});
      });
    })().catch((error) => {
      this.scanned = undefined;
      throw error;
    });
    return this.scanned;
  }
  private async loadMeta(id: string): Promise<ConversationMeta | undefined> {
    const cached = this.metas.get(id);
    if (cached) return cached;
    const file = this.file(id);
    const stat = await ifExists(fs.lstat(file));
    // An empty file holds nothing yet: the first line is written with the file.
    if (!stat || (stat.isFile() && !stat.size)) return undefined;
    let raw: unknown;
    try {
      if (!stat.isFile()) throw Error('The conversation file is not a regular file');
      const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const head = await readHead(handle, stat.size).finally(() => handle.close());
      if (!head) throw Error('The first line is missing or too long');
      raw = JSON.parse(head.line);
      const meta = headerMeta(head.line, id);
      this.metas.set(id, meta);
      this.damagedMetas.delete(id);
      return meta;
    } catch (error) {
      // Its owner, when that much can still be read, keeps the row in the right list.
      const owner = (raw as { owner?: { id?: unknown } } | undefined)?.owner?.id;
      const reason = t(
        '会話の情報（ファイルの 1 行目）を読み込めません。',
        "Could not read the conversation's details (its file's first line).",
      );
      this.damagedMetas.set(id, { owner: typeof owner === 'string' ? owner : undefined, reason });
      throw Error(reason, { cause: error });
    }
  }
  async meta(id: string) {
    const meta = await this.loadMeta(id);
    if (!meta) throw Error(noConversation());
    return meta;
  }
  /**
   * Writes the conversation's first line, and with `events` its events too. The
   * file is replaced at once, so a crash leaves the old one or the new one; the
   * events it already holds are kept as they are unless given.
   */
  private async writeMeta(meta: ConversationMeta, events?: string) {
    const value = conversationMeta.parse(meta);
    if (this.lost.has(value.id)) throw new LostHistory(noConversation());
    const kept =
      events === undefined
        ? await this.withEvents(value.id, async (handle, size, start) => {
            const rest = Buffer.alloc(size - start);
            await handle.read(rest, 0, rest.length, start);
            return rest;
          })
        : Buffer.from(events);
    // Only a new conversation supplies an empty set of events explicitly. A
    // metadata update must never recreate a deleted file with just a header.
    if (kept === undefined) throw new LostHistory(noConversation());
    await writeLocalFile(
      this.file(value.id),
      Buffer.concat([Buffer.from(sessionHeader(value)), kept]),
    );
    this.metas.set(value.id, value);
    // The events moved with a first line of another length.
    this.counted.delete(value.id);
    return value;
  }
  /**
   * Whether a conversation belongs to the workspace asked for. A vault's
   * history is the vault's wherever it is opened; the irori agent's is kept per
   * workspace (ADR 017 D4).
   */
  private inWorkspace(id: string, workspace: string | undefined) {
    const meta = this.metas.get(id);
    if (meta) return meta.owner.kind === 'vault' || meta.workspace === workspace;
    const reserved = this.reserved.get(id);
    return !reserved || reserved.workspace === workspace;
  }
  /**
   * Whether a conversation, made or reserved, belongs to the workspace asked for,
   * for a view that names it: the irori agent's opens only in its own workspace.
   */
  async belongs(id: string, workspace: string | undefined) {
    await this.loadMeta(id).catch(() => undefined);
    return this.inWorkspace(id, workspace);
  }
  /** Clients resuming a thread may omit its center. Never accept a changed one. */
  async centerOf(id: string) {
    return this.queued(id, async () => {
      await this.init();
      return (await this.loadMeta(id))?.centerId;
    });
  }
  /** The conversation a run or a queued instruction goes to, made on its first instruction. */
  private async ensure(id: string, placement: Placement, input: StartRun) {
    const meta = await this.loadMeta(id);
    if (meta) {
      if (meta.owner.id !== placement.owner.id) throw Error(notYours());
      if (!this.inWorkspace(id, placement.workspace)) throw Error(otherWorkspace());
      if (meta.centerId !== input.centerId)
        throw Error(
          t(
            '作業の中心を変えるには新しい会話を始めてください。',
            'Start a new conversation to change the work center.',
          ),
        );
      if (meta.agent !== placement.agent)
        throw Error(
          t(
            `この会話は ${agentNames[meta.agent]} の会話です。`,
            `This conversation is with ${agentNames[meta.agent]}.`,
          ),
        );
      return meta;
    }
    const reserved = this.reserved.get(id);
    if (
      !placement.create &&
      !(
        reserved?.owner === placement.owner.id &&
        reserved.agent === placement.agent &&
        reserved.workspace === placement.workspace
      )
    )
      throw Error(noConversation());
    const created = await this.writeMeta(
      newMeta({
        id,
        owner: placement.owner,
        agent: placement.agent,
        model: input.model ?? null,
        ...(input.effort && { effort: input.effort }),
        title: placement.title ?? conversationTitle(input.prompt),
        titleSource: placement.titleSource ?? 'first-message',
        createdAt: this.now(),
        linkedNote: input.notePath ?? null,
        ...(placement.routine && { routine: placement.routine }),
        ...(placement.workspace &&
          placement.owner.kind === 'irori-agent' && { workspace: placement.workspace }),
        ...(input.centerId && { centerId: input.centerId }),
        ...(placement.handedBy && { handedBy: placement.handedBy }),
        // A conversation begun in a task works in that task's Sandbox (ADR 112).
        ...(reserved?.task && { task: reserved.task }),
        ...(reserved?.chosen && { chosen: reserved.chosen }),
      }),
      '',
    );
    this.reserved.delete(id);
    return created;
  }

  /**
   * Opens the conversation's file for `use`, with its size and the byte its events
   * start at, after the first line; a missing file is an empty one.
   */
  private async withEvents<T>(
    id: string,
    use: (handle: fs.FileHandle, size: number, start: number) => Promise<T>,
  ): Promise<T | undefined> {
    const opened = await ifExists(this.openHistory(id, constants.O_RDONLY)).catch(historyFileError);
    if (!opened) return undefined;
    const { handle, size } = opened;
    try {
      const head = await readHead(handle, size);
      return await use(handle, size, head?.start ?? size);
    } finally {
      await handle.close();
    }
  }
  /**
   * The events of the conversation's file a view gets, read from its end until
   * the window is full, with how many events come before them and how many lines
   * could not be read. The lines before the window are counted by their shape
   * rather than parsed: a line that is not a JSON object naming an id and a kind
   * is damaged, and the lines of one streamed reply are one event. A count made
   * once is kept, so a later read counts only the lines written since.
   */
  private async readWindow(id: string, window: ViewWindow, newerText?: string) {
    let damaged = 0;
    const result = await this.withEvents(id, async (handle, size, first) => {
      let start = size;
      let full: number | undefined;
      for await (const { line, offset } of linesBackward(handle, first, size)) {
        // Past the steps a view gets, the messages before them are looked for a while longer.
        if (window.full) {
          full ??= start;
          if (full - offset > viewReach) break;
          const shape = line === undefined ? undefined : lineShape(line);
          if (shape?.step) {
            if (!shape.aside) window.skipped++;
            start = offset;
            continue;
          }
        }
        let parsed: StoredEvent | undefined;
        if (line !== undefined)
          try {
            parsed = storedEvent.parse(JSON.parse(line));
          } catch {
            // Counted below as damaged, in the window or before it.
          }
        // A line a rewind set aside is neither shown nor counted, unless kept on show.
        if (parsed && (!parsed.aside || parsed.kept) && !window.take(parsed)) break;
        if (!parsed) damaged++;
        start = offset;
      }
      // A count kept for a file that has since been replaced by a shorter one starts over.
      const cached = this.counted.get(id);
      const kept = cached && cached.offset <= start ? cached : undefined;
      const count = kept ? { ...kept } : { offset: first, events: 0, steps: 0, damaged: 0 };
      // A reply can straddle the window's edge or the counted part's. An unwritten reply
      // that did not fit the window joins its lines here, also past damaged ones: the
      // window then has nothing from the file. The newest line counted here is kept, so
      // the lines a later turn adds to its reply join it then.
      let lastText = newerText;
      let newest: string | undefined;
      let oldest: { id: string; type: string } | undefined;
      for await (const { line } of linesBackward(handle, count.offset, start)) {
        const shape = line === undefined ? undefined : lineShape(line);
        if (!shape) {
          count.damaged++;
          continue;
        }
        if (shape.aside) continue;
        oldest = shape;
        newest ??= shape.type === 'text' && shape.id !== lastText ? shape.id : '';
        if (shape.type === 'text' && shape.id === lastText) continue;
        if (shape.step) count.steps++;
        else count.events++;
        lastText = shape.type === 'text' ? shape.id : undefined;
      }
      // The oldest line here may continue the reply the counted part ends with.
      if (kept && oldest?.type === 'text' && oldest.id === kept.lastText) count.events--;
      if (newest !== undefined) count.lastText = newest || undefined;
      count.offset = start;
      this.counted.delete(id);
      this.counted.set(id, count);
      if (this.counted.size > countedLimit) this.counted.delete(this.counted.keys().next().value!);
      return count;
    });
    return {
      earlier: result?.events ?? 0,
      earlierSteps: (result?.steps ?? 0) + window.skipped,
      damaged: damaged + (result?.damaged ?? 0),
    };
  }
  private async append(id: string, lines: StoredEvent[]) {
    if (!lines.length) return;
    this.failures.delete(id);
    let text = lines.map(jsonLine).join('');
    const { handle } = await this.openHistory(id, constants.O_RDWR | constants.O_APPEND).catch(
      historyFileError,
    );
    try {
      if (!this.terminated.has(id)) {
        const { size } = await handle.stat();
        if (size) {
          const last = Buffer.alloc(1);
          await handle.read(last, 0, 1, size - 1);
          // A line a crash cut short stays a line of its own, read as damaged.
          if (last[0] !== 0x0a) text = '\n' + text;
        }
      }
      await handle.appendFile(text);
      await handle.sync();
      this.terminated.add(id);
    } catch (error) {
      this.terminated.delete(id);
      throw error;
    } finally {
      await handle.close();
    }
  }

  summary(meta: ConversationMeta, deviceId?: string): ConversationSummary {
    const state = this.states.get(meta.id);
    const account = deviceId && meta.accounts?.[deviceId];
    return {
      id: meta.id,
      ...(meta.centerId && { centerId: meta.centerId }),
      agent: meta.agent,
      model: meta.model,
      ...(meta.effort && { effort: meta.effort }),
      ...(account && { account }),
      title: meta.title,
      ...(meta.request && { request: meta.request }),
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      linkedNote: meta.linkedNote,
      ...(meta.notes && {
        notes: meta.notes.flatMap((file) => (file.scopeId === meta.owner.id ? [file.path] : [])),
      }),
      pinned: meta.pinned,
      archived: meta.archived,
      ...(meta.chosen && { chosen: meta.chosen }),
      ...(meta.routine
        ? { origin: 'routine' as const }
        : meta.handedBy
          ? { origin: 'hand-off' as const, handedBy: meta.handedBy.conversationId }
          : {}),
      ...(meta.task && { task: meta.task }),
      running: !!state?.active,
      ...(state?.active && { activeRunId: state.active.runId }),
      ...(meta.owner.kind === 'irori-agent' &&
        state?.active && {
          activeVaultIds: [...(state.active.input.brains ?? [])],
        }),
      queued: waiting(state).length,
      ...(this.closed.has(meta.id) && { closed: true as const }),
      ...(this.settled.has(meta.id) && { settled: true as const }),
    };
  }
  /**
   * The owner's conversations, pinned first and then by last update; damaged ones
   * last. The irori agent's are those of `workspace`.
   */
  async list(owner: string, workspace?: string): Promise<ConversationRow[]> {
    await this.init();
    await this.scan();
    const rows = (
      await this.rows(
        [...this.metas.values()].filter(
          (meta) =>
            meta.owner.id === owner && !meta.trashed && this.inWorkspace(meta.id, workspace),
        ),
      )
    ).map(({ row }) => row);
    rows.sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt),
    );
    // A folder whose owner cannot be read is listed everywhere, so it can be deleted.
    const damaged = [...this.damagedMetas]
      .filter(([, value]) => !value.owner || value.owner === owner)
      .map(([id, value]) => ({ id, damaged: value.reason }));
    return [...rows, ...damaged];
  }
  /** Each of these conversations as a list shows it, with how its last run failed. */
  private async rows(metas: readonly ConversationMeta[]) {
    const deviceId = await this.device.id();
    const rows: { meta: ConversationMeta; row: ConversationSummary }[] = [];
    // A few at a time: the files are not all opened at once.
    await inTurns(metas, 8, async (meta) => {
      const failed =
        this.states.get(meta.id)?.active || this.settled.has(meta.id)
          ? undefined
          : await this.failure(meta.id).catch(() => undefined);
      rows.push({ meta, row: { ...this.summary(meta, deviceId), ...(failed && { failed }) } });
    });
    return rows;
  }
  /** Every conversation kept here, in the trash too, whoever's it is: `owner` names one. */
  async everywhere(owner?: string) {
    await this.init();
    await this.scan();
    return this.rows([...this.metas.values()].filter((meta) => !owner || meta.owner.id === owner));
  }
  /** The owner's latest conversation of its own with this CLI: not a routine's or a hand-off's. */
  async latest(
    owner: string,
    agent: AgentId,
    workspace?: string,
    accept: (conversationId: string) => boolean = () => true,
  ) {
    await this.scan();
    return [...this.metas.values()]
      .filter(
        (meta) =>
          meta.owner.id === owner &&
          this.inWorkspace(meta.id, workspace) &&
          accept(meta.id) &&
          meta.agent === agent &&
          !meta.archived &&
          !meta.trashed &&
          !meta.routine &&
          !meta.handedBy,
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id;
  }
  /** The conversation to show for an owner: the one running, the one queued longest, or the latest. */
  async current(owner: string, agent: AgentId, workspace?: string) {
    await this.init();
    await this.scan();
    for (const state of this.states.values())
      if (
        state.owner === owner &&
        state.active &&
        this.metas.has(state.conversationId) &&
        this.inWorkspace(state.conversationId, workspace)
      )
        return state.conversationId;
    // One closed on the board does not come back to a column by itself (ADR 106).
    const open = (conversationId: string) => !this.closed.has(conversationId);
    return (
      this.next(owner, open, workspace)?.conversationId ??
      (await this.latest(owner, agent, workspace, open))
    );
  }
  /** The vault conversation that work from one of the irori agent's conversations went to. */
  async handed(owner: string, agent: AgentId, from: string) {
    await this.scan();
    return [...this.metas.values()].find(
      (meta) =>
        meta.owner.id === owner &&
        meta.agent === agent &&
        !meta.trashed &&
        meta.handedBy?.conversationId === from,
    )?.id;
  }
  /** The conversations kept here that work from this one went to. */
  async handedFrom(id: string) {
    await this.init();
    await this.scan();
    return [...this.metas.values()]
      .filter((meta) => meta.handedBy?.conversationId === id)
      .map((meta) => meta.id);
  }
  /**
   * A conversation to be made by its first instruction; `task` begins it in that task, and
   * `chosen` are the vaults the irori agent is handed in it.
   */
  reserve(owner: string, agent: AgentId, workspace?: string, task?: string, chosen?: string[]) {
    const id = randomUUID();
    this.reserved.set(id, {
      owner,
      agent,
      ...(workspace && { workspace }),
      ...(task && { task }),
      ...(chosen?.length && { chosen }),
    });
    return id;
  }
  /** The task a conversation, made or reserved, joined: none when it works in its own folder. */
  async taskOf(id: string) {
    return (await this.loadMeta(id))?.task ?? this.reserved.get(id)?.task;
  }
  /** The task a conversation is about to join with its first instruction: none once it is made. */
  async joining(id: string) {
    return (await this.loadMeta(id)) ? undefined : this.reserved.get(id)?.task;
  }
  /**
   * The conversations that work in each of these tasks' Sandboxes, newest first: the
   * one that began the task, while it is kept, and those that joined it.
   */
  async sessionsOf(tasks: ReadonlySet<string>) {
    await this.init();
    await this.scan();
    const out = new Map<string, ConversationMeta[]>();
    for (const meta of this.metas.values()) {
      const task = meta.task ?? meta.id;
      if (!tasks.has(task)) continue;
      out.set(task, [...(out.get(task) ?? []), meta]);
    }
    for (const sessions of out.values())
      sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return out;
  }
  /** Whether a run of the conversation is going on. */
  running(id: string) {
    return !!this.states.get(id)?.active;
  }
  /** The workspace a conversation, made or reserved, is kept in. */
  workspaceOf(id: string) {
    return (this.metas.get(id) ?? this.reserved.get(id))?.workspace;
  }
  reservation(id: string) {
    return this.metas.has(id) ? undefined : this.reserved.get(id);
  }
  private next(
    owner: string,
    accept: (conversationId: string) => boolean = () => true,
    workspace?: string,
  ) {
    let best: { conversationId: string; agent: AgentId; item: QueuedMessage } | undefined;
    for (const state of this.states.values()) {
      const item = waiting(state)[0];
      if (
        state.owner === owner &&
        this.inWorkspace(state.conversationId, workspace) &&
        item &&
        !state.active &&
        accept(state.conversationId) &&
        !this.damagedStates.has(state.conversationId) &&
        (!best || item.queuedAt < best.item.queuedAt)
      )
        best = { conversationId: state.conversationId, agent: state.agent, item };
    }
    return best;
  }
  /**
   * The owner's oldest queued instruction in a conversation not running now, of
   * those `accept` allows. Each conversation's queue waits only for its own run.
   */
  async nextQueued(
    owner: string,
    accept?: (conversationId: string) => boolean,
    workspace?: string,
  ) {
    await this.init();
    await this.scan();
    const next = this.next(owner, accept, workspace);
    return next && structuredClone(next);
  }
  /**
   * Instructions waiting across the owner's conversations (the irori agent's in `workspace`).
   * Those of a conversation closed on the board are no longer in anyone's way (ADR 106).
   */
  async pending(owner: string, workspace?: string) {
    await this.init();
    await this.scan();
    let count = 0;
    for (const state of this.states.values())
      if (
        state.owner === owner &&
        !this.closed.has(state.conversationId) &&
        this.inWorkspace(state.conversationId, workspace)
      )
        count += waiting(state).length;
    return count;
  }

  /** The newest events of a conversation for a view, with its queue and run. */
  read(id: string): Promise<OpenConversation> {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      const meta = await this.meta(id);
      // The lines not yet written are the newest; the file is read behind them, from its end.
      const window = new ViewWindow();
      let full = false;
      let skipped = 0;
      let skippedSteps = 0;
      let lastText: string | undefined;
      const unwritten = [
        ...(this.unrecovered.get(id)?.lines ?? []),
        ...(this.buffers.get(id) ?? []),
      ];
      for (const line of unwritten.reverse()) {
        if (!full && window.take(line)) continue;
        full = true;
        if (line.type === 'text' && line.id === lastText) continue;
        if (isStep(line)) skippedSteps++;
        else skipped++;
        lastText = line.type === 'text' ? line.id : undefined;
      }
      const { earlier, earlierSteps, damaged } = await this.readWindow(id, window, lastText);
      const state = this.states.get(id);
      return {
        meta,
        events: window.events.map((line) => viewEvent(line, meta)),
        earlier: earlier + skipped,
        earlierSteps: earlierSteps + skippedSteps,
        damaged,
        queued: structuredClone(waiting(state)),
        activeRunId: state?.active?.runId,
      };
    });
  }
  enqueue(id: string, placement: Placement, input: StartRun) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      const message = queuedMessage.parse({ ...input, id: randomUUID(), queuedAt: this.now() });
      const queued = [...waiting(this.states.get(id)), message];
      if (queued.length > queueCount)
        throw Error(t('送信待ちは 20 件までです。', 'The queue holds up to 20 instructions.'));
      // Refused before anything is written, so accepted instructions stay as they were.
      if (Buffer.byteLength(JSON.stringify(queued)) > queueLimit)
        throw Error(
          t(
            '送信待ちの保存容量を超えています。指示や参照資料を減らしてください。',
            'The queue is out of storage. Shorten the instructions or reference fewer materials.',
          ),
        );
      const meta = await this.ensure(id, placement, input);
      const state = this.stateOf(meta);
      await this.writeState({ ...state, queued: [...state.queued, message] });
      await this.unmark(id);
      if (meta.archived || meta.trashed) {
        const { trashed: _, ...kept } = meta;
        await this.writeMeta({ ...kept, archived: false });
      }
      return structuredClone(queued);
    });
  }
  removeQueued(id: string, queuedId: string) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      const { state } = this.waitingItem(id, queuedId);
      await this.writeState({
        ...state,
        queued: state.queued.filter((item) => item.id !== queuedId),
      });
      return this.waitingNow(id);
    });
  }
  private waitingNow(id: string) {
    return structuredClone(waiting(this.states.get(id)));
  }
  /** An instruction that waits in the conversation, with this device's state of it. */
  private waitingItem(id: string, queuedId: string) {
    const state = this.states.get(id);
    const item = waiting(state).find((entry) => entry.id === queuedId);
    if (!state || !item) throw Error(notQueued());
    return { state, item };
  }
  /** A conversation's queued instructions, oldest first. */
  queuedItems(id: string) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      return this.waitingNow(id);
    });
  }
  /** One queued instruction of a conversation, with the queue's owner. */
  queuedItem(id: string, queuedId: string) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      const { state, item } = this.waitingItem(id, queuedId);
      return { owner: state.owner, item: structuredClone(item) };
    });
  }
  /** Moves a queued instruction to the front, to be the next to start (ADR 056). */
  promoteQueued(id: string, queuedId: string) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      const { state, item } = this.waitingItem(id, queuedId);
      await this.writeState({
        ...state,
        queued: [item, ...state.queued.filter((entry) => entry.id !== queuedId)],
      });
      return this.waitingNow(id);
    });
  }
  /**
   * Takes an instruction out of what waits, to hand it to a run in progress (ADR 056). The
   * same write keeps it as being handed over, until `taken` or `returnQueued`: a start that
   * still finds it so keeps its words in the conversation. Answers what waits.
   */
  handOver(id: string, queuedId: string, runId: string) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      const { state } = this.waitingItem(id, queuedId);
      await this.writeState({
        ...state,
        queued: state.queued.map((entry) =>
          entry.id === queuedId ? { ...entry, handing: runId } : entry,
        ),
      });
      return this.waitingNow(id);
    });
  }
  /**
   * The run took the instruction handed to it, recorded as the event of the same id: once that
   * is in the conversation's file, nothing is being handed over.
   */
  taken(id: string, queuedId: string) {
    return this.queued(id, async () => {
      await this.drain(id);
      const state = this.states.get(id);
      if (state)
        await this.writeState({
          ...state,
          queued: state.queued.filter((entry) => entry.id !== queuedId),
        });
    });
  }
  /**
   * Puts an instruction handed to a run in progress back at the front of the queue: the
   * run did not take it after all, so it is the next to start. It waits here also when
   * the disk refuses that; what goes on with it writes it again, or is refused in turn.
   */
  returnQueued(id: string, item: QueuedMessage) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      // Taken as the only one waiting, it left no state once the run ended.
      const state = this.states.get(id) ?? this.stateOf(await this.meta(id));
      const message = queuedMessage.parse(item);
      await this.settleState({
        ...state,
        queued: [message, ...state.queued.filter((entry) => entry.id !== message.id)],
      }).catch(() => {});
      return this.waitingNow(id);
    });
  }
  /**
   * Claims a run for the conversation before the CLI starts: the queued instruction
   * leaves the queue and the run is recorded in one durable write, then the
   * person's message is added to the events.
   */
  begin(
    id: string,
    placement: Placement,
    /**
     * With the further account of the CLI the run takes on this device, none for the CLI's
     * own. `hook`: the message is a background hook's (ADR 058), not the person's.
     */
    run: { runId: string; eventId: string; account?: string; hook?: true },
    input: StartRun,
    queuedId?: string,
    /** The message is a sub-session's report that irori gives the agent (ADR 114), not the person's. */
    reported?: Delegate,
  ) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      const message = messageInput.parse(input);
      // One run per conversation; the owner's other conversations run beside it.
      if (this.states.get(id)?.active)
        throw Error(t('この会話は実行中です。', 'This conversation is already running.'));
      const queued = waiting(this.states.get(id));
      if (queuedId) {
        if (queued[0]?.id !== queuedId)
          throw Error(t('送信待ちの順序が変わりました。', 'The queue order has changed.'));
      } else if (queued.length)
        throw Error(t('送信待ちがあります。', 'There are queued instructions.'));
      // What the disk refused of the run before goes ahead of this one's message.
      await this.drain(id);
      const meta = await this.ensure(id, placement, input);
      const state = this.stateOf(meta);
      const at = this.now();
      await this.writeState({
        ...state,
        queued: state.queued.filter((entry) => entry.id !== queuedId),
        active: {
          runId: run.runId,
          eventId: run.eventId,
          at,
          input: message,
          ...(reported && { reported }),
          ...(run.hook && { hook: run.hook }),
        },
      });
      try {
        await this.append(id, [
          storedLine(
            {
              id: run.eventId,
              runId: run.runId,
              type: 'status',
              role: 'user',
              text: input.prompt,
              attachments: input.attachments,
              about: messageAbout(input),
              ...(reported && { delegate: reported }),
              hook: run.hook,
            },
            at,
          ),
        ]);
        await this.unmark(id);
        // The run's model and level are the conversation's own from now on, the
        // CLI's default included: the next run keeps them (ADR 059 D2).
        // An instruction takes it out of the archive and the trash.
        const { effort: _, accounts: kept, trashed: _trashed, ...rest } = meta;
        // So is its account, on this device: other devices' stay as they are (ADR 115).
        const device = await this.device.id();
        const { [device]: _before, ...accounts } = kept ?? {};
        if (run.account) accounts[device] = run.account;
        return await this.writeMeta({
          ...rest,
          ...(Object.keys(accounts).length > 0 && { accounts }),
          updatedAt: at,
          archived: false,
          ...noted(meta, messageAbout(input)),
          // What the person last asked stays: a report or a hook's words are no request of theirs.
          ...(!reported && !run.hook && { request: input.prompt.trim().slice(0, 400) }),
          model: input.model ?? null,
          ...(input.effort && { effort: input.effort }),
          access: input.access ?? 'default',
        });
      } catch (error) {
        // The claim is undone, so the instruction stays in the queue it came from.
        await this.settleState(state).catch(() => {});
        throw error;
      }
    });
  }
  /** Buffers an event of a run in progress; it is written within 250 ms. */
  event(id: string, event: AgentEvent) {
    if (this.lost.has(id)) return;
    const line = storedLine(event);
    const buffer = this.buffers.get(id) ?? [];
    if (line.type !== 'text') buffer.push(line);
    else
      for (let index = 0; index < line.text.length || index === 0; index += lineText) {
        const text = line.text.slice(index, index + lineText);
        const last = buffer.at(-1);
        if (
          last?.type === 'text' &&
          last.id === line.id &&
          last.text.length + text.length <= lineText
        )
          last.text += text;
        else buffer.push({ ...line, text });
      }
    this.buffers.set(id, buffer);
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush().catch(this.onError);
      }, 250);
      this.timer.unref();
    }
  }
  private async drain(id: string) {
    await this.settleRecovery(id);
    const lines = this.buffers.get(id);
    if (!lines?.length) return;
    this.buffers.delete(id);
    try {
      await this.append(id, lines);
    } catch (error) {
      if (error instanceof LostHistory) {
        this.buffers.delete(id);
        this.terminated.delete(id);
        this.counted.delete(id);
        if (this.states.get(id)?.active) this.lost.add(id);
        this.onError(error, id);
        throw error;
      }
      // Kept for the next attempt, ahead of what arrived meanwhile.
      this.buffers.set(id, [...lines, ...(this.buffers.get(id) ?? [])]);
      throw error;
    }
    // An instruction whose words are in the file now is handed over, whether or not the
    // disk takes the write that says so (`taken`): the next one leaves it out as well.
    const state = this.states.get(id);
    const said = (item: DeviceState['queued'][number]) =>
      !!item.handing && lines.some((line) => line.id === item.id);
    if (state?.queued.some(said))
      this.states.set(id, { ...state, queued: state.queued.filter((item) => !said(item)) });
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    return Promise.all(
      [...this.buffers.keys()].map((id) =>
        this.queued(id, () => this.drain(id)).catch((error) => {
          if (!(error instanceof LostHistory)) throw error;
        }),
      ),
    ).then(() => {});
  }
  /** Writes the run's last events and its end before the end is reported. */
  finish(id: string, event: AgentEvent, vaults: string[] = [], native?: NativePoint) {
    return this.queued(id, async () => {
      let failure: LostHistory | undefined;
      let end: StoredEvent | undefined = { ...storedLine(event), ...(native && { native }) };
      try {
        if (this.lost.has(id)) throw new LostHistory(noConversation());
        await this.drain(id);
        await this.append(id, [end]);
        end = undefined;
        const meta = await this.meta(id);
        await this.writeMeta({
          ...meta,
          updatedAt: this.now(),
          vaults: [...new Set([...meta.vaults, ...vaults])],
          ...noted(
            meta,
            event.changes?.filter((change) => change.kind !== 'deleted'),
          ),
        });
      } catch (error) {
        if (!(error instanceof LostHistory)) {
          // The run is over though the disk refused to note it: its end goes with the lines
          // kept for the next attempt, and the conversation is not held as running.
          if (end) this.buffers.set(id, [...(this.buffers.get(id) ?? []), end]);
          const state = this.states.get(id);
          if (state?.active) this.holdState({ ...state, active: undefined });
          throw error;
        }
        this.lost.delete(id);
        failure = error;
      }
      // Even when the history is gone, release the run and keep queued instructions.
      const state = this.states.get(id);
      if (state?.active) await this.settleState({ ...state, active: undefined });
      if (failure) {
        // Do not select a vanished conversation for the next run. Its workspace
        // must still be known while the person has pending messages to cancel.
        if (!state?.queued.length) this.metas.delete(id);
        throw failure;
      }
    });
  }
  private update(id: string, change: (meta: ConversationMeta) => ConversationMeta) {
    return this.queued(id, async () => {
      await this.init();
      return this.summary(await this.writeMeta(change(await this.meta(id))));
    });
  }
  async rename(id: string, title: string) {
    const name = conversationName.parse(title);
    return this.update(id, (meta) => ({ ...meta, title: name, titleSource: 'person' }));
  }
  /**
   * Takes the CLI's own name for the session (ADR 118), which may change as the work does.
   * A name the person gave stays, and so does a routine's; a copy's stays marked as one.
   * Where the name came from is left as it was: an earlier irori reads no other source.
   */
  nameFromCli(id: string, title: string) {
    return this.queued(id, async () => {
      const meta = await this.meta(id);
      if (meta.titleSource === 'person' || meta.titleSource === 'routine') return;
      const name = conversationName.parse(meta.forkedFrom ? forkTitle(title) : title);
      if (meta.title !== name) await this.writeMeta({ ...meta, title: name });
    });
  }
  pin(id: string, pinned: boolean) {
    return this.update(id, (meta) => ({ ...meta, pinned }));
  }
  archive(id: string, archived: boolean) {
    return this.update(id, (meta) => ({ ...meta, archived }));
  }
  /** Has a conversation at rest go on as a session of a task (ADR 112). */
  join(id: string, task: string) {
    return this.update(id, (meta) => {
      this.rested(id);
      return { ...meta, task };
    });
  }
  /** Puts a conversation in the trash as of `at`, or without it takes it out (ADR 113). */
  trash(id: string, at?: string) {
    return this.queued(id, async () => {
      await this.init();
      if (at) this.rested(id);
      const { trashed, ...meta } = await this.meta(id);
      if (!at === !trashed) return;
      await this.writeMeta(at ? { ...meta, trashed: at } : meta);
    });
  }
  /** The conversations in the trash since before `at`. */
  async trashedBefore(at: string) {
    await this.scan();
    return [...this.metas.values()].flatMap((meta) =>
      meta.trashed && meta.trashed < at ? [meta.id] : [],
    );
  }
  /** Whether a conversation is in the trash, as far as it was read. */
  inTrash(id: string) {
    return !!this.metas.get(id)?.trashed;
  }
  /** Refuses while the conversation runs or has instructions waiting. */
  rested(id: string) {
    const state = this.states.get(id);
    if (state?.active) throw Error(stopFirst());
    if (waiting(state).length) throw Error(emptyFirst());
  }
  /** The event lines of the conversation's file as written, oldest first, each with what it parses to. */
  private async rawLines(id: string) {
    const text =
      (await this.withEvents(id, async (handle, size, start) => {
        const rest = Buffer.alloc(size - start);
        await handle.read(rest, 0, rest.length, start);
        return rest.toString('utf8');
      })) ?? '';
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    return lines.map((raw) => {
      try {
        return { raw, line: storedEvent.parse(JSON.parse(raw)) as StoredEvent | undefined };
      } catch {
        return { raw, line: undefined };
      }
    });
  }
  /**
   * Sets aside the person's message that started a run and everything after it
   * (ADR 017 D6): the lines stay in the conversation's file, marked, and leave the view,
   * except those of a run that changed files, which stay on show (ADR 106).
   * This device's next turn goes on from where the session stood at the end of
   * the run before, when that run left a point here; otherwise it starts a new
   * session. Other devices' sessions, which hold the set-aside turns, are dropped.
   * Refused while the conversation runs or has instructions waiting.
   * Answers the message, to be edited and sent again.
   */
  rewind(id: string, eventId: string) {
    return this.queued(id, async () => {
      await this.init();
      this.usable(id);
      const state = this.states.get(id);
      if (state?.active) throw Error(runningNow());
      // What waits follows what would be set aside; one being handed to a run may come back to wait.
      if (state?.queued.length) throw Error(notWhileQueued());
      await this.drain(id);
      const lines = await this.rawLines(id);
      const index = lines.findIndex(({ line }) => line && !line.aside && line.id === eventId);
      const message = lines[index]?.line;
      const before = lines
        .slice(0, Math.max(index, 0))
        .flatMap(({ line }) => (line && !line.aside ? [line] : []));
      if (
        !message ||
        message.role !== 'user' ||
        // A sub-session's report or a hook's words are not the person's to write again.
        message.delegate ||
        message.hook ||
        before.some((line) => line.runId === message.runId)
      )
        throw Error(
          t(
            'この指示からはやり直せません。実行を始めた指示を選んでください。',
            'This message cannot be edited. Choose a message that started a run.',
          ),
        );
      const mark = randomUUID();
      // Each set-aside run's changed files, and the line that says them: its first.
      const runs = new Map<string, StoredEvent[]>();
      for (const { line } of lines.slice(index))
        if (line && !line.aside) runs.set(line.runId, [...(runs.get(line.runId) ?? []), line]);
      const changed = new Map(
        [...runs].map(([runId, run]) => [runId, { first: run[0], files: changedFiles(run) }]),
      );
      const text = lines
        .map(({ raw, line }, at) => {
          if (at < index || !line || line.aside) return `${raw}\n`;
          const { first, files } = changed.get(line.runId)!;
          return jsonLine({
            ...asWritten(raw),
            aside: mark,
            ...(files.length && { kept: true }),
            ...(files.length && line === first && { changed: files }),
          });
        })
        .join('');
      const deviceId = await this.device.id();
      const point = [...before].reverse().find((line) => line.type === 'done')?.native;
      const meta = await this.meta(id);
      await this.writeMeta(
        {
          ...meta,
          updatedAt: this.now(),
          native: point?.device === deviceId ? { [deviceId]: branchFrom(point) } : {},
        },
        text,
      );
      this.failures.delete(id);
      this.terminated.delete(id);
      return { prompt: message.text, attachments: message.attachments };
    });
  }
  /**
   * A new conversation holding a copy of this one through the end of the run
   * that `eventId` belongs to (ADR 017 D6), with `forkedFrom` set; this one is
   * unchanged. Its first turn goes on from where the session stood at the end of
   * that run, when the run left a point on this device. `copy` gives each copied
   * message's attached files to the new conversation.
   */
  fork(
    id: string,
    eventId: string,
    newId: string,
    copy: (refs: AttachmentRef[]) => Promise<AttachmentRef[]>,
  ) {
    return this.queued(id, async () => {
      await this.init();
      await this.drain(id);
      const meta = await this.meta(id);
      const lines = (await this.rawLines(id)).flatMap(({ raw, line }) =>
        line && !line.aside ? [{ raw, line }] : [],
      );
      const index = lines.findIndex(({ line }) => line.id === eventId);
      if (index < 0)
        throw Error(t('この発言は会話にありません。', 'This message is not in the conversation.'));
      const runId = lines[index].line.runId;
      if (this.states.get(id)?.active?.runId === runId) throw Error(runningNow());
      let end = index;
      while (end + 1 < lines.length && lines[end + 1].line.runId === runId) end++;
      const copied = lines.slice(0, end + 1);
      let text = '';
      for (const { raw, line } of copied) {
        if (!line.attachments?.length) text += `${raw}\n`;
        else {
          const written = asWritten(raw);
          text += jsonLine({ ...written, attachments: await copy(written.attachments!) });
        }
      }
      const deviceId = await this.device.id();
      const point = [...copied].reverse().find(({ line }) => line.type === 'done')?.line.native;
      const at = this.now();
      const { kind, id: ownerId, name } = meta.owner;
      const created = await this.writeMeta(
        newMeta({
          // A first line of its own, without what a later version added to this one's.
          id: newId,
          owner: { kind, id: ownerId, name },
          agent: meta.agent,
          model: meta.model,
          ...(meta.effort && { effort: meta.effort }),
          title: forkTitle(meta.title),
          titleSource: meta.titleSource,
          createdAt: at,
          linkedNote: meta.linkedNote,
          ...(meta.notes && { notes: meta.notes.map(({ scopeId, path }) => ({ scopeId, path })) }),
          vaults: meta.vaults,
          ...(meta.chosen && { chosen: meta.chosen }),
          ...(meta.centerId && { centerId: meta.centerId }),
          ...(meta.workspace !== undefined && { workspace: meta.workspace }),
          // A copy keeps the access the conversation had (ADR 009), and its accounts.
          ...(meta.access && { access: meta.access }),
          ...(meta.accounts && { accounts: meta.accounts }),
          forkedFrom: { conversationId: id, eventId: lines[end].line.id },
          // A copy is a session of the task its conversation is in, and works in the same
          // Sandbox: of the task that conversation begins, when it joined none (ADR 112).
          task: meta.task ?? meta.id,
          native: point?.device === deviceId ? { [deviceId]: branchFrom(point) } : {},
        }),
        text,
      );
      return this.summary(created);
    });
  }
  /**
   * What was said in the conversation, oldest first: the person's messages and the
   * agent's replies, without tool output, set-aside lines, or the run `except`.
   */
  said(id: string, except?: string) {
    return this.queued(id, async () => {
      await this.drain(id);
      const said: { role: 'person' | 'agent'; text: string }[] = [];
      let reply: string | undefined;
      for (const { line } of await this.rawLines(id)) {
        // Words that may not have arrived reach a CLI only when the person sends them again.
        if (!line || line.aside || line.runId === except || line.delegate || line.unconfirmed)
          continue;
        if (line.hook) continue;
        if (line.type === 'text' && line.role === 'agent') {
          const last = said.at(-1);
          if (reply === line.id && last) last.text += line.text;
          else said.push({ role: 'agent', text: line.text });
          reply = line.id;
          continue;
        }
        reply = undefined;
        if (line.role === 'user') said.push({ role: 'person', text: line.text });
      }
      return said.filter((entry) => entry.text.trim());
    });
  }
  /** Removes the conversation's file; the CLI's own transcript is not touched. */
  remove(id: string) {
    return this.queued(id, async () => {
      await this.init();
      this.rested(id);
      const file = this.file(id);
      const stat = await ifExists(fs.lstat(file));
      // A link is removed as a link; what it points to is not irori's to delete.
      if (stat?.isDirectory()) await fs.rm(file, { recursive: true, force: true });
      else if (stat) await fs.unlink(file);
      await fs.rm(path.join(this.stateDir, `${id}.json`), { force: true });
      await this.unmark(id);
      this.failures.delete(id);
      for (const map of [
        this.metas,
        this.damagedMetas,
        this.damagedStates,
        this.unrecovered,
        this.states,
      ])
        map.delete(id);
      this.buffers.delete(id);
      this.lost.delete(id);
      this.terminated.delete(id);
      this.counted.delete(id);
      this.reserved.delete(id);
    });
  }

  /**
   * The further account of the CLI the conversation last ran with on this device, if
   * any; none too for a conversation that has not begun.
   */
  async account(id: string) {
    const deviceId = await this.device.id();
    const meta = await this.meta(id).catch(() => undefined);
    return meta?.accounts?.[deviceId];
  }
  /**
   * Whether the conversation is made: it has a file, as from the first instruction it
   * took or queued, a copy, or what an older version kept. One a view reserved, or one
   * about to be made for an instruction that names none, is not. Asked of the file's
   * being there and of nothing in it, which older versions wrote differently.
   */
  async made(id: string) {
    return !!(await this.loadMeta(id));
  }
  /** Where a conversation a view reserved will be kept: its owner and its workspace. */
  reservedPlace(id: string) {
    const reserved = this.reservation(id);
    return reserved && { owner: reserved.owner, workspace: reserved.workspace };
  }
  /** This device's native session for the conversation, and whether other devices have one. */
  async native(id: string) {
    const deviceId = await this.device.id();
    const meta = await this.meta(id);
    return {
      entry: meta.native[deviceId] as NativeSession | undefined,
      elsewhere: Object.keys(meta.native).some((key) => key !== deviceId),
    };
  }
  /** Records this device's native session; other devices' entries stay as they are. */
  saveNative(id: string, entry: NativeSession | undefined) {
    return this.queued(id, async () => {
      const deviceId = await this.device.id();
      const meta = await this.meta(id);
      const native = { ...meta.native };
      if (entry) native[deviceId] = { ...addedLater(native[deviceId]), ...entry };
      else delete native[deviceId];
      await this.writeMeta({ ...meta, native });
    });
  }
}
