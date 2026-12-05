import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { agentIds } from '../domain/types';
import {
  conversationMeta,
  conversationOwner,
  messageInput,
  queuedMessage,
} from '../domain/conversation';
import { t } from '../domain/i18n';
import { writeLocalFile, writeLocalJson } from '../host/local-json';
import {
  dataSessionsFolder,
  deviceState,
  jsonLine,
  newMeta,
  rootDigest,
  sessionHeader,
  stateFolder,
  storedEvent,
  storedLine,
  unconfirmedRun,
  type StoredEvent,
} from './conversations';
import { legacySession, sessionKey } from './sessions';

// The display history irori kept per space, CLI and checkout before ADR 017.
const legacyEvent = storedEvent
  .pick({ type: true, text: true, details: true, outcome: true, delegate: true })
  .extend({ runId: z.string(), role: z.literal('user').optional() });
const legacyConversation = z
  .object({
    schemaVersion: z.literal(1),
    scopeId: z.uuid(),
    agent: z.enum(agentIds),
    root: z.string().min(1),
    events: z.array(legacyEvent).max(400),
    queued: z
      .array(messageInput.extend({ id: z.uuid(), newSession: z.boolean().optional() }))
      .max(20),
    truncated: z.boolean(),
    activeRunId: z.uuid().optional(),
  })
  .strict();

/** The same old record always becomes the same conversation, so a second attempt adds nothing. */
export function migratedId(key: string) {
  const bytes = createHash('sha256').update(`irori-conversation-migration\0${key}`).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function jsonKeys(dir: string) {
  const names = await fs.readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[];
    throw error;
  });
  return names.filter((name) => /^[0-9a-f]{64}\.json$/.test(name)).map((name) => name.slice(0, -5));
}
async function readRecord<T>(filename: string, schema: z.ZodType<T>) {
  const stat = await fs.lstat(filename).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error('Not a readable record');
  return { value: schema.parse(JSON.parse(await fs.readFile(filename, 'utf8'))) };
}

export interface Migration {
  migrated: number;
  /** Old records that could not be read; they stay where they are. */
  skipped: string[];
}

/**
 * ADR 017 D8: on the first start of this version, each conversation irori kept
 * per space, CLI and checkout becomes one conversation titled 以前の会話, with
 * its events, its queue and its native handle under this device. The old files
 * are left in place and nothing is sent to a model.
 */
export async function migrateConversations(
  dataDir: string,
  options: {
    deviceId: () => Promise<string>;
    /** The irori agent's id: its records become its conversations. */
    youId?: string;
    /** A registered vault's name, for the conversation's owner. */
    spaceName: (scopeId: string) => string | undefined;
    /** Where conversations are kept (ADR 081). */
    folder?: string;
  },
): Promise<Migration | undefined> {
  const folder = options.folder ?? dataSessionsFolder(dataDir);
  const marker = path.join(dataDir, 'conversations-migrated.json');
  if (
    await fs.lstat(marker).then(
      () => true,
      () => false,
    )
  )
    return undefined;
  const conversations = path.join(dataDir, 'agent-conversations');
  const sessions = path.join(dataDir, 'agent-sessions');
  const keys = [...new Set([...(await jsonKeys(conversations)), ...(await jsonKeys(sessions))])];
  const result: Migration = { migrated: 0, skipped: [] };
  if (keys.length) {
    const deviceId = await options.deviceId();
    for (const key of keys.sort())
      try {
        const record = await readRecord(
          path.join(conversations, `${key}.json`),
          legacyConversation,
        );
        // A handle that cannot be read is left behind; the conversation still moves.
        const session = await readRecord(path.join(sessions, `${key}.json`), legacySession).catch(
          () => undefined,
        );
        const binding = record?.value ?? session?.value;
        if (!binding) continue;
        if (sessionKey(binding) !== key) throw Error('The record does not match its file name');
        const handle = session && sessionKey(session.value) === key ? session.value : undefined;
        if (await migrate(dataDir, folder, key, binding, record?.value, handle, deviceId, options))
          result.migrated++;
      } catch (error) {
        result.skipped.push(key);
        console.warn('A saved conversation could not be migrated', key, String(error));
      }
  }
  await writeLocalJson(marker, { schemaVersion: 1, at: new Date().toISOString(), ...result });
  return result;
}

async function migrate(
  dataDir: string,
  folder: string,
  key: string,
  binding: { scopeId: string; agent: (typeof agentIds)[number]; root: string },
  record: z.infer<typeof legacyConversation> | undefined,
  session: z.infer<typeof legacySession> | undefined,
  deviceId: string,
  options: { youId?: string; spaceName: (scopeId: string) => string | undefined },
) {
  const id = migratedId(key);
  const file = path.join(folder, `${id}.jsonl`);
  // The file is written at once: one that is there was migrated by an earlier start.
  if (
    await fs.lstat(file).then(
      () => true,
      () => false,
    )
  )
    return false;
  const source = path.join(
    dataDir,
    record ? 'agent-conversations' : 'agent-sessions',
    `${key}.json`,
  );
  const at = (await fs.stat(source)).mtime.toISOString();
  const lines: StoredEvent[] = [];
  if (record?.truncated)
    lines.push(
      storedLine(
        {
          runId: 'migration',
          type: 'status',
          text: t('これより前の出来事は保存されていません。', 'Earlier events were not kept.'),
        },
        at,
      ),
    );
  for (const event of record?.events ?? []) lines.push(storedLine(event, at));
  if (record?.activeRunId)
    lines.push(
      storedLine({ runId: record.activeRunId, type: 'error', text: unconfirmedRun() }, at),
    );
  const queued = (record?.queued ?? []).map((item, index) =>
    queuedMessage.parse({
      ...item,
      queuedAt: new Date(Date.parse(at) + index).toISOString(),
    }),
  );
  const state = path.join(stateFolder(dataDir), `${id}.json`);
  if (queued.length)
    await writeLocalJson(
      state,
      deviceState.parse({
        schemaVersion: 1,
        conversationId: id,
        owner: binding.scopeId,
        agent: binding.agent,
        queued,
      }),
    );
  const you = binding.scopeId === options.youId;
  const meta = conversationMeta.parse(
    newMeta({
      id,
      owner: conversationOwner(
        binding.scopeId,
        you ? undefined : (options.spaceName(binding.scopeId) ?? path.basename(binding.root)),
      ),
      agent: binding.agent,
      model: null,
      title: t('以前の会話', 'Earlier conversation'),
      titleSource: 'migration',
      createdAt: at,
      linkedNote: null,
      native: session
        ? {
            [deviceId]: {
              handle: session.handle,
              access: session.access,
              root: rootDigest(session.root),
            },
          }
        : {},
    }),
  );
  await writeLocalFile(file, sessionHeader(meta) + lines.map(jsonLine).join(''));
  return true;
}

const uuidName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A regular file's bytes, or undefined when there is none. */
const ordinaryFile = async (file: string) =>
  (await fs.lstat(file).catch(() => undefined))?.isFile() ? fs.readFile(file) : undefined;

/**
 * ADR 081: the conversations irori kept as folders in `<data>/conversations`
 * (`meta.json` and `events.jsonl`, 0.1.60 to 0.3.28) become one file each in
 * `folder`, the metadata on its first line, and the old folder is removed, so
 * that they are kept in one place only. A file that is there already was
 * written by an earlier start that stopped before removing the folder. A
 * damaged `meta.json` stays damaged, kept whole on the first line, and is
 * listed for deletion as before. What cannot be moved stays for the next start
 * and is returned; nothing is sent to a model.
 */
export async function moveConversationFolders(dataDir: string, folder: string) {
  const old = path.join(dataDir, 'conversations');
  const entries = await fs.readdir(old, { withFileTypes: true }).catch((error) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  });
  if (!entries) return [];
  const failed: string[] = [];
  for (const entry of entries) {
    const from = path.join(old, entry.name);
    const to = path.join(folder, `${entry.name}.jsonl`);
    try {
      const moved = await fs.lstat(to).then(
        () => true,
        () => false,
      );
      // Anything but a conversation's folder was never one irori could read; a link goes as a link.
      if (entry.isDirectory() && uuidName.test(entry.name) && !moved) {
        const meta = await ordinaryFile(path.join(from, 'meta.json'));
        const events = (await ordinaryFile(path.join(from, 'events.jsonl'))) ?? Buffer.alloc(0);
        // A folder whose creation stopped before its metadata holds nothing.
        if (meta || events.length) {
          let header: string;
          try {
            const value: unknown = JSON.parse(meta!.toString('utf8'));
            if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
            header = jsonLine({ type: 'session', ...value });
          } catch {
            header = jsonLine({
              type: 'session',
              id: entry.name,
              unreadable: meta?.toString('utf8') ?? null,
            });
          }
          await writeLocalFile(to, Buffer.concat([Buffer.from(header), events]));
        }
      }
      await fs.rm(from, { recursive: true, force: true });
    } catch (error) {
      failed.push(entry.name);
      console.warn('A conversation could not be moved', entry.name, String(error));
    }
  }
  if (!failed.length) await fs.rm(old, { recursive: true, force: true });
  return failed;
}
