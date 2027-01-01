import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isMissing } from '../host/local-json';
import { t } from '../domain/i18n';

type Git = (args: string[], options?: { limit?: number }) => Promise<string>;

/** What a change of many files lists, beyond what Git usually prints for irori. */
const limit = 64 * 1024 * 1024;

/**
 * Refuses, before Git brings `target` into a checkout of `head`, when that would write over
 * something here Git does not track, an ignored file most of all: nothing else holds a copy.
 * Git's own `--no-overwrite-ignore` is not enough, since a merge that is not a fast-forward
 * does not heed it. `base` is where the two histories part; a fast-forward has none.
 */
export async function keepUntracked(
  git: Git,
  root: string,
  { head, target, base = head }: { head: string; target: string; base?: string },
) {
  if (base === target) return;
  // What `target` has and `head` lacks, by path: whether it is a submodule.
  const incoming = new Map<string, boolean>();
  const added = await list(git, ['--raw', '--no-renames', '--diff-filter=A', head, target]);
  // `:old-mode new-mode old-oid new-oid status`, then the path.
  for (let i = 0; i + 1 < added.length; i += 2)
    incoming.set(added[i + 1], added[i].split(' ')[1] === '160000');
  if (base !== head) {
    // What only `head` deleted stays deleted.
    const changed = new Set(
      await list(git, ['--name-only', '--no-renames', '--diff-filter=d', base, target]),
    );
    for (const p of incoming.keys()) if (!changed.has(p)) incoming.delete(p);
    for (const p of await movedAlong(git, base, head, target))
      if (!incoming.has(p)) incoming.set(p, false);
  }
  const inTheWay = await onDisk(root, incoming);
  const found = new Set<string>();
  for (let i = 0; i < inTheWay.length; i += 50)
    for (const name of (
      await git(
        [
          ...['ls-files', '--others', '--directory', '--no-empty-directory', '-z', '--'],
          // On a disk that ignores letter case, the file there may be spelled another way.
          ...inTheWay.slice(i, i + 50).map((p) => `:(top,literal,icase)${p}`),
        ],
        { limit },
      )
    ).split('\0'))
      if (name) found.add(name);
  if (!found.size) return;
  const shown = [...found].slice(0, 5);
  const more = found.size - shown.length;
  throw Error(
    t(
      `Git が記録していないファイルを上書きするため、取り込みません。移動するか名前を変えてください: ${shown.join('、')}${more ? ` ほか ${more} 件` : ''}`,
      `It would overwrite files Git does not track, so nothing was brought in. Move or rename them: ${shown.join(', ')}${more ? ` and ${more} more` : ''}`,
    ),
  );
}

async function list(git: Git, args: string[]) {
  return (await git(['diff', '-z', ...args, '--'], { limit })).split('\0').filter(Boolean);
}

/**
 * Where a merge puts a file one side added to a folder the other side renamed: Git moves it
 * along. Every folder a file moved to counts, not only the one Git would settle on.
 */
async function movedAlong(git: Git, base: string, head: string, target: string) {
  const places = new Set<string>();
  for (const [renaming, adding] of [
    [head, target],
    [target, head],
  ]) {
    const folders = new Map<string, Set<string>>();
    // The status, the old path and the new one.
    const renames = await list(git, [
      '--name-status',
      '--find-renames',
      '--diff-filter=R',
      base,
      renaming,
    ]);
    for (let i = 0; i + 2 < renames.length; i += 3) {
      let from = path.posix.dirname(renames[i + 1]);
      let to = path.posix.dirname(renames[i + 2]);
      // `a/x/note.md` moved to `b/x/note.md` moves `a/x` to `b/x`, and `a` to `b`.
      while (from !== to && from !== '.') {
        folders.set(from, (folders.get(from) ?? new Set()).add(to));
        if (path.posix.basename(from) !== path.posix.basename(to)) break;
        from = path.posix.dirname(from);
        to = path.posix.dirname(to);
      }
    }
    if (!folders.size) continue;
    for (const p of await list(git, [
      '--name-only',
      '--no-renames',
      '--diff-filter=A',
      base,
      adding,
    ]))
      for (let from = path.posix.dirname(p); from !== '.'; from = path.posix.dirname(from))
        for (const to of folders.get(from) ?? [])
          places.add(path.posix.join(to, p.slice(from.length + 1)));
  }
  return places;
}

/** What is on disk where the paths go: the path itself, or a file where it needs a folder. */
async function onDisk(root: string, incoming: Map<string, boolean>) {
  const kinds = new Map<string, 'folder' | 'file' | 'none'>();
  const found = new Set<string>();
  for (const [p, submodule] of incoming) {
    let current = '';
    for (const name of p.split('/')) {
      current = current ? `${current}/${name}` : name;
      let kind = kinds.get(current);
      if (!kind) {
        try {
          kind = (await fs.lstat(path.join(root, current))).isDirectory() ? 'folder' : 'file';
        } catch (error) {
          if (!isMissing(error)) throw error;
          kind = 'none';
        }
        kinds.set(current, kind);
      }
      // Git leaves a folder where a submodule goes as it is.
      if (kind === 'file' || (kind === 'folder' && current === p && !submodule)) found.add(current);
      if (kind !== 'folder') break;
    }
  }
  return [...found];
}
