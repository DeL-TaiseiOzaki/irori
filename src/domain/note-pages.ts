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
