import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ConversationMeta } from '../../src/domain/conversation';

/** Where a store without another folder keeps conversations: `<data>/sessions`. */
export const sessionsOf = (dataDir: string) => path.join(dataDir, 'sessions');
/** A conversation's one file. */
export const conversationFile = (folder: string, id: string) => path.join(folder, `${id}.jsonl`);
/** A conversation file's lines: its metadata first, then its events. */
export async function conversationLines(file: string) {
  return (await readFile(file, 'utf8')).split('\n').filter(Boolean);
}
/** The metadata on a conversation file's first line, without its `type`. */
export async function conversationHeader(file: string): Promise<ConversationMeta> {
  const { type, ...meta } = JSON.parse((await conversationLines(file))[0]);
  if (type !== 'session') throw Error('Not a conversation file');
  return meta;
}

/** Every conversation's metadata in a folder of conversations, as the files hold it. */
export async function conversationMetas(dataDir: string, folder = sessionsOf(dataDir)) {
  const names = await readdir(folder).catch(() => [] as string[]);
  const metas: ConversationMeta[] = [];
  for (const name of names)
    try {
      if (name.endsWith('.jsonl')) metas.push(await conversationHeader(path.join(folder, name)));
    } catch {
      // A file without readable metadata is not a conversation to inspect here.
    }
  return metas.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export async function deviceId(dataDir: string) {
  return (JSON.parse(await readFile(path.join(dataDir, 'device.json'), 'utf8')) as { id: string })
    .id;
}
/** The owner's latest conversation with a CLI, and this device's native session in it. */
export async function latestConversation(
  dataDir: string,
  scopeId: string,
  agent: string,
  folder = sessionsOf(dataDir),
) {
  const meta = (await conversationMetas(dataDir, folder)).find(
    (item) => item.owner.id === scopeId && item.agent === agent,
  );
  const native = meta ? meta.native[await deviceId(dataDir).catch(() => '')] : undefined;
  return { meta, native };
}
