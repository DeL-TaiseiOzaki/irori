import { constants, type Stats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { frontmatterBlock } from '../domain/bundle';
import type { NotePage } from '../domain/note-pages';
import { iconInHead } from '../domain/page-icon';
import { parseProperties } from '../domain/properties';
import type { FileService } from './files';
import type { SearchService } from './search';

/*
 * What a note says of itself in its first lines: its icon and its title (ADR 104). Only
 * the head of the file is read, and that once for as long as its size and time stand,
 * so a listing costs a `stat` a note.
 */

export type PageHead = Pick<NotePage, 'icon' | 'title'>;

/** What is read at first, and at most for a frontmatter longer than that. */
const first = 4 * 1024;
const most = 64 * 1024;
const remembered = new Map<string, { size: number; mtimeMs: number; head: PageHead }>();

async function readHead(filename: string): Promise<PageHead> {
  // Never a link or a pipe that took the note's place since it was listed.
  const file = await open(
    filename,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    for (let limit = first; ; limit = most) {
      const buffer = Buffer.alloc(limit);
      const { bytesRead } = await file.read(buffer, 0, limit, 0);
      const text = buffer.toString('utf8', 0, bytesRead);
      if (!/^\uFEFF?---/.test(text)) return {};
      const block = frontmatterBlock(text);
      if (block !== undefined) return headOf(block);
      if (bytesRead < limit || limit === most) return {};
    }
  } finally {
    await file.close();
  }
}

/** Each key's own line, so a long frontmatter is not parsed for two words. */
function headOf(block: string): PageHead {
  const icon = iconInHead(block);
  const line = /^title:[ \t].*$/m.exec(block)?.[0].trimEnd();
  const title = line === undefined ? undefined : parseProperties(line).values.title;
  return {
    ...(icon && { icon }),
    ...(typeof title === 'string' && title.trim() && { title: title.trim() }),
  };
}

/** The title of a note whose text is at hand, as its head read from the file says it. */
export function titleIn(text: string): string | undefined {
  const block = text.startsWith('---') ? frontmatterBlock(text.slice(0, most)) : undefined;
  return block === undefined ? undefined : headOf(block).title;
}

/** The head of the note at `filename`; nothing of one that cannot be read. */
export async function pageHead(filename: string, stat?: Stats): Promise<PageHead> {
  try {
    stat ??= await lstat(filename);
    if (!stat.isFile()) return {};
    const known = remembered.get(filename);
    if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.head;
    const head = await readHead(filename);
    remembered.set(filename, { size: stat.size, mtimeMs: stat.mtimeMs, head });
    return head;
  } catch {
    return {};
  }
}

/** A few at a time, so a long folder does not run out of open files. */
export async function eachFew<T>(items: T[], work: (item: T) => Promise<void>, few = 32) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(few, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

/** Every note of a vault's knowledge, with what its head says. */
export async function notePages(
  files: FileService,
  search: SearchService,
  scopeId: string,
): Promise<NotePage[]> {
  const { root } = files.get(scopeId);
  const pages: NotePage[] = [];
  await search.walk(
    scopeId,
    (file) => /\.md$/i.test(file),
    () => true,
    async ({ path: file, stat }) => {
      const head = await pageHead(path.join(root, file), stat);
      pages.push({ path: file, ...head, modified: stat.mtimeMs });
    },
  );
  return pages;
}
