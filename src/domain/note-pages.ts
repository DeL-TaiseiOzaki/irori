import { newNoteFilename } from './note-operations';

/** A page of a vault as the tree, the tabs and the link picker show it (ADR 104). */
export interface NotePage {
  path: string;
  /** Its frontmatter's emoji and title, where it has them. */
  icon?: string;
  title?: string;
  /** When its file last changed, the newest pages being offered first. */
  modified: number;
}

/**
 * The page a wiki link's target names, as Obsidian reads it: by its path where the
 * target has folders, else by its file name, the one in the writing note's folder first.
 */
export function wikiPage<Page extends Pick<NotePage, 'path'>>(
  pages: Page[],
  from: string,
  target: string,
): Page | undefined {
  const plain = (path: string) => path.normalize('NFC').replace(/\.md$/i, '').toLowerCase();
  const name = plain(target.trim());
  if (!name) return undefined;
  const folder = plain(from).replace(/[^/]*$/, '');
  const named = pages.filter(({ path }) => `/${plain(path)}`.endsWith(`/${name}`));
  return (
    named.find(({ path }) => plain(path) === folder + name) ??
    named.sort((a, b) => a.path.length - b.path.length)[0]
  );
}

/**
 * The page to be, named `name`, that a link in the note at `from` can lead to before it
 * is there: beside the note, or for a wiki link with folders where it says. Undefined
 * where no note can have the name.
 */
export function pageToBe(from: string, name: string): string | undefined {
  const folders = name.trim().split('/');
  const last = folders.pop()!;
  try {
    const file = newNoteFilename(last);
    if (folders.some((folder) => !folder || folder.startsWith('.'))) return undefined;
    return [...(folders.length ? folders : from.split('/').slice(0, -1)), file].join('/');
  } catch {
    return undefined;
  }
}

/** What a page is called: its title, or else its file's name. */
export const pageName = (page: Pick<NotePage, 'path' | 'title'>) =>
  page.title ?? page.path.split('/').at(-1)!.replace(/\.md$/i, '');

const folded = (text: string) => text.normalize('NFKC').toLowerCase();

/**
 * The pages to offer for `query` to the note at `from`, by their titles and file names:
 * those a name begins with it first, then the most lately written.
 */
export function pickPages<Page extends NotePage>(
  pages: Page[],
  query: string,
  from: string,
  limit = 50,
): Page[] {
  const start = folded(query.trim());
  const words = start.split(/\s+/).filter(Boolean);
  return pages
    .flatMap((page) => {
      if (page.path === from) return [];
      const [title, file, path] = [pageName(page), pageName({ path: page.path }), page.path].map(
        folded,
      );
      if (!words.every((word) => title.includes(word) || path.includes(word))) return [];
      const begins = !!start && (title.startsWith(start) || file.startsWith(start));
      return [{ page, begins }];
    })
    .sort((a, b) => Number(b.begins) - Number(a.begins) || b.page.modified - a.page.modified)
    .slice(0, limit)
    .map(({ page }) => page);
}
