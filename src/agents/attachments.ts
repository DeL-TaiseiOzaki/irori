import { promises as fs, mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import writeFileAtomic from 'write-file-atomic';
import {
  attachmentByteLimit,
  attachmentImageType,
  attachmentName,
  inlineImageByteLimit,
  type AttachmentRef,
} from '../domain/attachments';
import { t } from '../domain/i18n';

/** How long a file attached and never sent is kept. */
const unsentLifetime = 24 * 60 * 60 * 1000;
/** What irori remembers of a kept file: the conversation that sent it, or whose tool made it. */
interface Sent {
  conversationId: string;
  tool?: true;
}
/** What one conversation keeps of the pictures its tools saw or made; the oldest go first. */
export const toolPictureLimit = { count: 200, bytes: 200 * 1024 * 1024 };
const missing = () =>
  t(
    '添付ファイルがこの端末に見つかりません。もう一度添付してください。',
    'An attached file is not on this device. Attach it again.',
  );

/**
 * Files the person attaches to instructions, one folder each in irori's data
 * directory: `<id>/<name>` and, once an instruction carried it, `sent.json`
 * naming its conversation. They never enter the conversations folder, which
 * may be synced; deleting the conversation deletes them.
 */
export class AttachmentStore {
  readonly root: string;
  constructor(dataDir: string) {
    this.root = path.join(dataDir, 'attachments');
  }
  private dir(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw Error(missing());
    return path.join(this.root, id);
  }
  async stage(name: string, bytes: Uint8Array): Promise<AttachmentRef> {
    if (bytes.length > attachmentByteLimit)
      throw Error(
        t('添付できるファイルは 1 つ 25 MiB までです。', 'Each attached file can be up to 25 MiB.'),
      );
    const id = randomUUID();
    const safe = attachmentName(name);
    await fs.mkdir(this.dir(id), { recursive: true });
    await writeFileAtomic(path.join(this.dir(id), safe), Buffer.from(bytes));
    return { id, name: safe, size: bytes.length };
  }
  /**
   * Keeps a file another device staged, under the id and name it was given there,
   * so that an instruction sent from that device names it here (ADR 061). One
   * already kept is left as it is.
   */
  async keep(ref: AttachmentRef, bytes: Uint8Array) {
    if (bytes.length !== ref.size || bytes.length > attachmentByteLimit) throw Error(missing());
    if (
      await this.path(ref).then(
        () => true,
        () => false,
      )
    )
      return;
    await fs.mkdir(this.dir(ref.id), { recursive: true });
    await writeFileAtomic(
      path.join(this.dir(ref.id), attachmentName(ref.name)),
      Buffer.from(bytes),
    );
  }
  /**
   * Keeps a picture a tool saw or made that is in no file (ADR 105), with its
   * conversation's attachments. Written at once, so the event that names it can follow.
   */
  keepPicture(
    conversationId: string | undefined,
    extension: string,
    bytes: Uint8Array,
  ): AttachmentRef | undefined {
    if (!bytes.length || bytes.length > inlineImageByteLimit) return undefined;
    const id = randomUUID();
    const name = `image.${extension}`;
    try {
      mkdirSync(this.dir(id), { recursive: true });
      writeFileAtomic.sync(path.join(this.dir(id), name), Buffer.from(bytes));
      if (conversationId)
        writeFileAtomic.sync(
          path.join(this.dir(id), 'sent.json'),
          JSON.stringify({ conversationId, tool: true } satisfies Sent),
        );
    } catch (error) {
      console.warn('Could not keep a picture', String(error));
      return undefined;
    }
    return { id, name, size: bytes.length };
  }
  /** Removes a conversation's oldest tool pictures past the limits. */
  async trim(conversationId: string, limit = toolPictureLimit) {
    const kept: { id: string; size: number; at: number }[] = [];
    for (const id of await fs.readdir(this.root).catch(() => [] as string[])) {
      const sent = await this.sent(id);
      if (!sent?.tool || sent.conversationId !== conversationId) continue;
      const file = await this.file(id);
      const info = file && (await fs.stat(file).catch(() => undefined));
      if (info) kept.push({ id, size: info.size, at: info.mtimeMs });
    }
    let bytes = 0;
    for (const [index, item] of kept.sort((a, b) => b.at - a.at).entries()) {
      bytes += item.size;
      if (index >= limit.count || bytes > limit.bytes)
        await fs.rm(path.join(this.root, item.id), { recursive: true, force: true });
    }
  }
  /** The file's absolute path, after checking it is the one referenced. */
  async path(ref: Pick<AttachmentRef, 'id' | 'name'>) {
    const file = path.join(this.dir(ref.id), attachmentName(ref.name));
    const info = await fs.stat(file).catch(() => undefined);
    if (!info?.isFile()) throw Error(missing());
    return file;
  }
  /** The folder holding a file, which an agent is allowed to read. */
  folder(id: string) {
    return this.dir(id);
  }
  private async file(id: string) {
    const names = await fs.readdir(this.dir(id)).catch(() => []);
    const name = names.find((entry) => entry !== 'sent.json');
    return name ? path.join(this.dir(id), name) : undefined;
  }
  private async sent(id: string): Promise<Sent | undefined> {
    try {
      return JSON.parse(await fs.readFile(path.join(this.dir(id), 'sent.json'), 'utf8'));
    } catch {
      return undefined;
    }
  }
  /** Ties sent files to their conversation, so they stay as long as it does. */
  async claim(refs: AttachmentRef[] | undefined, conversationId: string) {
    for (const ref of refs ?? []) {
      await this.path(ref);
      if (await this.sent(ref.id)) continue;
      await writeFileAtomic(
        path.join(this.dir(ref.id), 'sent.json'),
        JSON.stringify({ conversationId } satisfies Sent),
      );
    }
  }
  /**
   * Copies sent files for another conversation, a copy of theirs (ADR 017 D6), so
   * each conversation keeps its own; a file no longer here keeps its reference.
   */
  async copy(refs: AttachmentRef[], conversationId: string) {
    const copies: AttachmentRef[] = [];
    for (const ref of refs) {
      const from = await this.path(ref).catch(() => undefined);
      if (!from) {
        copies.push(ref);
        continue;
      }
      const id = randomUUID();
      await fs.mkdir(this.dir(id), { recursive: true });
      await fs.copyFile(from, path.join(this.dir(id), attachmentName(ref.name)));
      const tool = (await this.sent(ref.id))?.tool;
      await writeFileAtomic(
        path.join(this.dir(id), 'sent.json'),
        JSON.stringify({ conversationId, ...(tool && { tool }) } satisfies Sent),
      );
      copies.push({ ...ref, id });
    }
    return copies;
  }
  /** Forgets a file the person removed before sending; a sent one is kept. */
  async discard(id: string) {
    if (await this.sent(id)) return;
    await fs.rm(this.dir(id), { recursive: true, force: true });
  }
  /** The bytes of an attached image, or null when it is not one or not here. */
  async image(id: string) {
    const file = await this.file(id);
    if (!file || !attachmentImageType(file)) return null;
    const info = await fs.stat(file);
    if (info.size > attachmentByteLimit) return null;
    return new Uint8Array(await fs.readFile(file));
  }
  /** Whether the file is still kept on this device. */
  async here(id: string) {
    return !!(await this.file(id).catch(() => undefined));
  }
  /** The file to open for the person. */
  async opened(id: string) {
    const file = await this.file(id);
    if (!file) throw Error(missing());
    return file;
  }
  /** Removes the files a conversation sent, when it is deleted. */
  async removeConversation(conversationId: string) {
    for (const id of await fs.readdir(this.root).catch(() => [] as string[]))
      if ((await this.sent(id).catch(() => undefined))?.conversationId === conversationId)
        await fs.rm(path.join(this.root, id), { recursive: true, force: true });
  }
  /** Removes files attached and never sent, after a day. */
  async prune(now = Date.now()) {
    for (const id of await fs.readdir(this.root).catch(() => [] as string[])) {
      const dir = path.join(this.root, id);
      const info = await fs.stat(dir).catch(() => undefined);
      if (!info?.isDirectory() || now - info.mtimeMs < unsentLifetime) continue;
      if (await this.sent(id)) continue;
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}
