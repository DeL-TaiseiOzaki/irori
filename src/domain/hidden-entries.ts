import type { Entry, Layer, Space } from './types';
import { ownLayer } from './scopes';
import { skillRoots } from './schema-sources';

export type SchemaView = 'off' | 'settings' | 'files';

// Keep the whole agent folder in Schema, including rules, hooks and CLI settings (ADR 090).
const schemaOnlyRoots = new Set([
  '.irori',
  '.git',
  ...skillRoots.map((path) => path.split('/')[0]),
]);

/**
 * A vault's top-level dotfiles belong to Schema, but a project file like .env
 * must also be reachable while the Schema tree isn't on screen. Show a
 * single row with the vault's own files until the file tree takes over.
 * Only presentation changes. Entry.layer still governs every file operation.
 */
export function treeSection(
  space: Parameters<typeof ownLayer>[0],
  layer: Layer,
  path: string,
  view: SchemaView,
): Layer {
  if (layer !== 'schema' || view === 'files') return layer;
  const root = path.split(/[\\/]/, 1)[0];
  if (schemaOnlyRoots.has(root)) return layer;
  return view === 'off' || root.startsWith('.') ? ownLayer(space) : layer;
}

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
