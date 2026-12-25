import { baseName, parentPath } from './paths';

export interface TabLabel {
  name: string;
  /**
   * The end of the folder path that tells this tab from another with the same
   * name: as few folders as do it. Absent when the name is unique; '/' for a
   * file at the top.
   */
  folder?: string;
  /**
   * The name starts as another open name does and parts from it only in its
   * numbers, as dated notes do: cut short, it keeps its end.
   */
  tail?: boolean;
  /**
   * The words this name shares from its start with another open name, as `the-`
   * in `the-design-of-everyday-things`: cut short, the name gives them up first
   * and shows the word that tells it apart.
   */
  lead?: string;
}

/** How many characters two names share from their start that make one look like the other. */
const alike = 4;

const sharedStart = (one: string, other: string) => {
  const [a, b] = [[...one], [...other]];
  let index = 0;
  while (index < a.length && a[index] === b[index]) index++;
  return index;
};
const word = /[\p{L}\p{N}]/u;

/** How a name that starts as `others` do is kept recognisable when its tab is cut short. */
function telling(name: string, others: string[]): Pick<TabLabel, 'tail' | 'lead'> {
  const shared = Math.max(0, ...others.map((other) => sharedStart(name, other)));
  if (shared < alike) return {};
  const letters = [...name];
  // The extension ends every name alike.
  const stem = letters.slice(0, letters.length - (/(?<=.)\.[^.]*$/u.exec(name)?.[0].length ?? 0));
  const rest = stem.slice(shared);
  if (!rest.length) return {};
  if (!rest.some((letter) => /\p{L}/u.test(letter))) return { tail: true };
  // Words part the names: the shared ones go, and the word they part in stays whole.
  let start = shared;
  if (word.test(letters[start - 1]) && word.test(letters[start]))
    while (start > 0 && word.test(letters[start - 1])) start--;
  else while (start < stem.length && !word.test(letters[start])) start++;
  return start ? { lead: letters.slice(0, start).join('') } : {};
}

/** A label on one line: the name after just enough of its folder, as `a/README.md` or `/README.md`. */
export function labelText({ name, folder }: TabLabel) {
  return !folder ? name : folder === '/' ? `/${name}` : `${folder}/${name}`;
}

/**
 * Labels for open files, as an editor's tabs show them: the file's name, and
 * for names open more than once, just enough of each folder to tell them apart.
 * A name that starts as another open name does is marked to keep what tells it.
 */
export function tabLabels(paths: string[]): Map<string, TabLabel> {
  const labels = new Map<string, TabLabel>();
  const byName = new Map<string, string[]>();
  for (const path of new Set(paths)) {
    const name = baseName(path);
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }
  for (const [name, group] of byName) {
    const told = telling(
      name,
      [...byName.keys()].filter((other) => other !== name),
    );
    if (group.length === 1) {
      labels.set(group[0], { name, ...told });
      continue;
    }
    const folders = group.map((path) => {
      const parent = parentPath(path);
      return parent ? parent.split('/') : [];
    });
    const deepest = Math.max(...folders.map((parts) => parts.length));
    // Take one more folder from the end until every hint differs.
    let depth = 1;
    const hint = (parts: string[]) => (parts.length ? parts.slice(-depth).join('/') : '/');
    while (depth < deepest && new Set(folders.map(hint)).size < group.length) depth++;
    group.forEach((path, index) =>
      labels.set(path, { name, folder: hint(folders[index]), ...told }),
    );
  }
  return labels;
}
