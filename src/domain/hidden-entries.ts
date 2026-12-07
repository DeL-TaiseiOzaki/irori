import type { Entry, Space } from './types';

/** A file or folder hidden by convention: its name begins with a dot, as `.env`'s does. */
export function isHiddenEntry(entry: Pick<Entry, 'name'>) {
  return entry.name.startsWith('.');
}

/**
 * The entries a file list shows. With hidden files off they leave out those whose names
 * begin with a dot, but never a connected folder or a declared contents folder: places
 * the person registered stay reachable whatever they are named. Only the lists change;
 * search and note operations already pass over hidden paths of their own accord.
 */
export function shownEntries<T extends Pick<Entry, 'name' | 'path' | 'connection'>>(
  entries: T[],
  hiddenFiles: boolean,
  space?: Pick<Space, 'contents'>,
): T[] {
  if (hiddenFiles) return entries;
  return entries.filter(
    (entry) => !isHiddenEntry(entry) || entry.connection || space?.contents.includes(entry.path),
  );
}
