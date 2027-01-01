import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { t } from '../domain/i18n';

/** A bounded, portable set of regular files from a session's temporary work. */
export interface WorkFile {
  path: string;
  bytes: Uint8Array;
}

const maxBytes = 64 * 1024 * 1024;
const maxEntries = 2048;
const tooLarge = () =>
  Error(
    t(
      'セッションの作業が 64 MiB または 2048 件を超えています。',
      'Session work exceeds 64 MiB or 2048 entries.',
    ),
  );
const invalid = () =>
  Error(
    t(
      'セッションの作業に、送れない名前か、通常ではないファイルがあります。',
      'Session work requires ordinary files with portable relative paths.',
    ),
  );

function partsOf(relative: string) {
  if (typeof relative !== 'string' || relative.length > 4096) throw invalid();
  const parts = relative.split('/');
  if (
    parts.length > 32 ||
    /^(?:\.gitignore|\.git|\.mcp\.json|\.agents|\.claude|\.codex|\.gemini|AGENTS\.md|CLAUDE(?:\.local)?\.md)$/i.test(
      parts[0],
    ) ||
    parts[0].startsWith('.irori-transfer-') ||
    parts.some(
      (part) =>
        !part ||
        part.length > 255 ||
        /[\\:\0]|[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(part),
    )
  )
    throw invalid();
  return parts;
}

async function ordinary(folder: string) {
  if (!(await fs.lstat(folder)).isDirectory() || (await fs.realpath(folder)) !== folder)
    throw invalid();
}

/** Skip only the session's own ownership marker. Never read through links or special files. */
export async function readWorkSnapshot(folder: string): Promise<WorkFile[]> {
  const files: WorkFile[] = [];
  let entries = 0;
  let total = 0;
  async function visit(dir: string, prefix: string) {
    await ordinary(dir);
    const listing = await fs.opendir(dir);
    for await (const entry of listing) {
      if (!prefix && entry.name === '.gitignore' && entry.isFile()) continue;
      if (++entries > maxEntries) throw tooLarge();
      const relative = prefix + entry.name;
      partsOf(relative);
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(full, relative + '/');
        continue;
      }
      if (!entry.isFile() || (await fs.realpath(full)) !== full) throw invalid();
      const file = await fs.open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const info = await file.stat();
        if (!info.isFile() || info.nlink !== 1) throw invalid();
        total += info.size;
        if (total > maxBytes) throw tooLarge();
        const bytes = new Uint8Array(info.size);
        let offset = 0;
        while (offset < info.size) {
          const { bytesRead } = await file.read(bytes, offset, info.size - offset);
          if (!bytesRead) throw invalid();
          offset += bytesRead;
        }
        if ((await file.stat()).size !== info.size) throw invalid();
        files.push({ path: relative, bytes });
      } finally {
        await file.close();
      }
    }
  }
  await visit(folder, '');
  return files;
}

/** Detect edits on the host without retaining a copy of the session in memory. */
export function workRevision(files: WorkFile[]) {
  const hash = createHash('sha256');
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    hash.update(JSON.stringify([file.path, file.bytes.byteLength])).update(file.bytes);
  }
  return hash.digest('hex');
}

/**
 * Stage a whole snapshot before changing the old one. Keep the session directory
 * and its .gitignore in place so SessionWork can still verify its ownership.
 */
export async function writeWorkSnapshot(folder: string, files: WorkFile[], expected?: string) {
  if (!Array.isArray(files) || files.length > maxEntries) throw tooLarge();
  let total = 0;
  const entries = new Set<string>();
  for (const file of files) {
    if (!(file.bytes instanceof Uint8Array)) throw invalid();
    const parts = partsOf(file.path);
    for (let i = 1; i <= parts.length; i++) entries.add(parts.slice(0, i).join('/'));
    total += file.bytes.byteLength;
    if (total > maxBytes || entries.size > maxEntries) throw tooLarge();
  }

  // Refuse to replace a tree that cannot itself be mirrored safely.
  const current = await readWorkSnapshot(folder);
  if (expected && workRevision(current) !== expected)
    throw Error(
      t(
        'このターンの間に、SSH ホスト側の作業が変わりました。',
        'Session work changed on the SSH host during this turn.',
      ),
    );
  const original = (await fs.readdir(folder)).filter((name) => name !== '.gitignore');
  const stage = await fs.mkdtemp(path.join(folder, '.irori-transfer-'));
  const incoming = path.join(stage, 'new');
  const previous = path.join(stage, 'old');
  const moved: [string, string][] = [];
  let retain = false;
  async function move(from: string, to: string, name: string) {
    const source = path.join(from, name);
    const target = path.join(to, name);
    await fs.rename(source, target);
    moved.push([source, target]);
  }
  try {
    await fs.mkdir(incoming);
    await fs.mkdir(previous);
    for (const file of files) {
      const target = path.join(incoming, file.path);
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await fs.writeFile(target, file.bytes, { flag: 'wx', mode: 0o600 });
    }
    for (const name of original) await move(folder, previous, name);
    for (const name of await fs.readdir(incoming)) await move(incoming, folder, name);
  } catch (error) {
    // If the filesystem prevents rollback, leave the backup for recovery.
    retain = true;
    for (const [source, target] of moved.reverse()) await fs.rename(target, source);
    retain = false;
    throw error;
  } finally {
    if (!retain) await fs.rm(stage, { recursive: true });
  }
}
