import { frontmatterSpan } from './bundle';
import { parseProperties } from './properties';
import { changedRuns, type ChangedRun } from './text-changes';

/*
 * Two versions of a note made from one: the person's unsaved words, and what another
 * program wrote to the file meanwhile. Where they changed different lines, both stand
 * (ADR 104).
 */

type Change = ChangedRun & { text: string };

const lines = (text: string) => text.split(/(?<=\n)/);

/** Two changes are of the same lines: they share one, or both add at the same place. */
const touch = (a: Change, b: Change) =>
  (a.from < b.to && b.from < a.to) || (a.from === a.to && b.from === b.to && a.from === b.from);

const unreadable = (text: string) => {
  const block = frontmatterSpan(text)?.block;
  return block !== undefined && !!parseProperties(block).error;
};

/**
 * What `ours` and `theirs` made of `base`, together. Undefined where both changed the
 * same lines, or where it cannot be told that putting them together keeps both.
 */
export function mergeTexts(base: string, ours: string, theirs: string): string | undefined {
  if (ours === theirs || theirs === base) return ours;
  if (ours === base) return theirs;
  const old = lines(base);
  const [mine, others] = [ours, theirs].map((side) => {
    const now = lines(side);
    return changedRuns(old, now).map((run): Change => ({
      ...run,
      text: now.slice(run.start, run.end).join(''),
    }));
  });
  const changes = [...mine];
  for (const other of others) {
    let same = false;
    for (const own of mine)
      if (own.from === other.from && own.to === other.to && own.text === other.text) same = true;
      else if (touch(own, other)) return undefined;
    // Both made it: it stands once.
    if (!same) changes.push(other);
  }
  const parts: string[] = [];
  let at = 0;
  for (const change of changes.sort((a, b) => a.from - b.from || a.to - b.to)) {
    parts.push(old.slice(at, change.from).join(''), change.text);
    at = change.to;
  }
  parts.push(old.slice(at).join(''));
  const written = parts.filter(Boolean);
  // A last line without its break would run into what follows it.
  if (written.slice(0, -1).some((part) => !part.endsWith('\n'))) return undefined;
  const merged = written.join('');
  // Lines that fit one by one may still make properties no reader can read.
  if (unreadable(merged) && !unreadable(ours) && !unreadable(theirs)) return undefined;
  return merged;
}

/**
 * `text` with these frontmatter keys as `base` has them. The stamp a save writes is not a
 * change of the person's, so it does not stand against another's (ADR 015).
 */
export function withKeysOf(text: string, base: string, keys: string[]) {
  const span = frontmatterSpan(text);
  const earlier = frontmatterSpan(base)?.block;
  if (!span || earlier === undefined) return text;
  let block = span.block;
  for (const key of keys) {
    // The key's line, and those indented under it.
    const lines = new RegExp(
      `^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:.*\\n?(?:[ \\t]+.*\\n?)*`,
      'm',
    );
    block = block.replace(lines, () => lines.exec(earlier)?.[0] ?? '');
  }
  return text.slice(0, span.start) + block + text.slice(span.start + span.block.length);
}
