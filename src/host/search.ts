import type { Stats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { linksTo, samePath } from '../domain/note-links';
import { classify } from '../domain/scopes';
import {
  foldedText,
  searchQuery,
  textFinder,
  type KnowledgeSearch,
  type SkippedFile,
} from '../domain/search';
import type { Entry, Space } from '../domain/types';
import { FileService, hash, textFilePattern, utf8Text } from './files';
import { textFileByteLimit } from '../domain/viewers';
import { foldsCase } from './links';
import { SearchIndex, trigramQuery } from './search-index';
import { referencesTo } from './note-references';
import { layerRoots } from '../domain/layers';
import { t } from '../domain/i18n';

export const searchLimits = {
  files: 50000,
  entries: 100000,
  bytes: 32 * 1024 * 1024,
  fileBytes: textFileByteLimit,
  hits: 1000,
  /** Lines shown for one file, so a long note cannot take every result (#973). */
  fileHits: 5,
  milliseconds: 5000,
};
/** The skipped files named, and the file names matched, in one result. */
const skippedListed = 100;
const namesListed = 50;
const namesKept = 1000;

/** The file names that hold `query`: the query itself first, then those starting with it (#938). */
function closestNames(paths: string[], query: string) {
  const wanted = foldedText(query).toLowerCase();
  const rank = (file: string) => {
    const name = foldedText(path.posix.basename(file)).toLowerCase();
    return name === wanted || name.replace(/\.[^.]*$/, '') === wanted
      ? 0
      : name.startsWith(wanted)
        ? 1
        : 2;
  };
  return paths
    .map((file, index) => ({ file, index, rank: rank(file) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, namesListed)
    .map(({ file }) => file);
}

/** A match on one line: where it starts, what it reads, and a link's label. */
interface LineMatch {
  index: number;
  0: string;
  groups?: { label?: string };
  /** Only folding made the query match (#974). */
  folded?: boolean;
}

/** Expand the context by one code unit when a preview edge falls inside a surrogate pair. */
function preview(line: string, match: LineMatch) {
  let start = Math.max(0, match.index - 60);
  let end = Math.min(line.length, match.index + match[0].length + 120);
  if (start > 0 && line.codePointAt(start - 1)! > 0xffff) start--;
  if (end > 0 && line.codePointAt(end - 1)! > 0xffff) end++;
  return `${start ? '…' : ''}${line.slice(start, end)}${end < line.length ? '…' : ''}`;
}

function searchable(space: Space, relative: string) {
  return (
    classify(space, relative) === 'Knowledge_Base' &&
    relative.split('/').every((part) => !part.startsWith('.') && part !== 'node_modules')
  );
}

/** Search saved local text through the same scope boundaries as the explorer. */
export class SearchService {
  // Text queries replace only the issuing window's query. Link reads share
  // an in-flight scan only when they ask about the same target.
  private pending = new Map<
    string,
    { input: string; controller: AbortController; result: Promise<KnowledgeSearch> }
  >();
  private backlinksCache = new Map<string, { signature: string; result: KnowledgeSearch }>();
  constructor(
    private readonly files: FileService,
    private readonly limits = searchLimits,
  ) {}

  async search(scopeId: string, input: string, windowId?: number): Promise<KnowledgeSearch> {
    const query = searchQuery.parse(input);
    // The query is a literal string, including regex punctuation, matched as typed
    // and folded (#974).
    const find = textFinder(query);
    const match = (line: string): LineMatch | null => {
      const found = find(line);
      return found ? { index: found.index, 0: found.text, folded: found.folded } : null;
    };
    // Trigrams need three characters; a shorter query reads every indexed text.
    // Both forms narrow: the index holds each text as written and folded.
    const forms = [...new Set([query, foldedText(query)])];
    const narrow = forms.every((form) => Array.from(form).length >= 3)
      ? forms.map((form) => `(${trigramQuery(form)})`).join(' OR ')
      : undefined;
    const named = (name: string) => !!find(name);
    return this.request(JSON.stringify([scopeId, 'search', windowId]), query, async (signal) => {
      const result = await this.scan(
        scopeId,
        'search',
        signal,
        query,
        textFilePattern,
        () => match,
        narrow,
        undefined,
        named,
      );
      return result.names ? { ...result, names: closestNames(result.names, query) } : result;
    });
  }

  /** Independent callers must not supersede the window's query or one another. */
  searchDetached(scopeId: string, input: string): Promise<KnowledgeSearch> {
    return new SearchService(this.files, this.limits).search(scopeId, input);
  }

  /** Lines of the other Markdown notes in this KB whose links resolve to `target`. */
  async backlinks(scopeId: string, target: string): Promise<KnowledgeSearch> {
    return this.request(JSON.stringify([scopeId, 'backlinks', target]), target, async (signal) => {
      const foldCase = await foldsCase(this.files, scopeId, target);
      return this.scan(
        scopeId,
        'backlinks',
        signal,
        target,
        /\.md$/i,
        (from) => (samePath(from, target, foldCase) ? () => null : linksTo(from, target, foldCase)),
        undefined,
        JSON.stringify([scopeId, this.files.get(scopeId).root, target, foldCase]),
      );
    });
  }

  /** Include OKF fields as well as body links. An update always reads a fresh snapshot. */
  async references(
    scopeId: string,
    target: string,
    foldCase?: boolean,
    mode: 'preview' | 'update' = 'preview',
  ): Promise<KnowledgeSearch> {
    const scan = async (signal?: AbortSignal) => {
      const fold = foldCase ?? (await foldsCase(this.files, scopeId, target));
      const roots = layerRoots(this.files.get(scopeId));
      let incomplete = false;
      const result = await this.scan(
        scopeId,
        'references',
        signal,
        target,
        /\.md$/i,
        (from, text) => {
          if (samePath(from, target, fold)) return () => null;
          const references = referencesTo(text, from, target, fold, roots);
          incomplete ||= references.incomplete;
          return references.match;
        },
      );
      result.incomplete ||= incomplete;
      return result;
    };
    if (mode === 'update') return scan();
    return this.request(JSON.stringify([scopeId, 'references', target, foldCase]), target, scan);
  }

  private request(
    key: string,
    input: string,
    scan: (signal: AbortSignal) => Promise<KnowledgeSearch>,
  ) {
    const pending = this.pending.get(key);
    if (pending?.input === input) return pending.result;
    pending?.controller.abort();
    const controller = new AbortController();
    const result = scan(controller.signal).finally(() => {
      if (this.pending.get(key)?.result === result) this.pending.delete(key);
    });
    this.pending.set(key, { input, controller, result });
    return result;
  }

  /**
   * Walks the layer to check the index against the files on disk — reading only
   * those added or changed since they were indexed, forgetting those gone — then
   * runs the matcher over the checked text in walk order, as the scan did when
   * it read every file.
   */
  private async scan(
    scopeId: string,
    kind: string,
    signal: AbortSignal | undefined,
    query: string,
    include: RegExp,
    matcher: (path: string, text: string) => (line: string) => LineMatch | null,
    narrow?: string,
    backlinkKey?: string,
    named?: (name: string) => boolean,
  ): Promise<KnowledgeSearch> {
    const space = this.files.get(scopeId);
    let deadline = performance.now() + this.limits.milliseconds;
    const result: KnowledgeSearch = {
      scopeId,
      query,
      hits: [],
      scannedFiles: 0,
      skippedFiles: 0,
      incomplete: false,
    };
    const skip = (file: string, reason: SkippedFile['reason']) => {
      result.skippedFiles++;
      result.incomplete = true;
      if ((result.skipped ??= []).length < skippedListed)
        result.skipped.push({ path: file, reason });
    };
    const names: string[] = [];
    const current = () => {
      if (signal?.aborted)
        throw Error(t('新しい検索に切り替わりました。', 'A newer search replaced this one.'));
      if (performance.now() >= deadline) {
        result.incomplete = true;
        return false;
      }
      return true;
    };
    const index = await SearchIndex.open(this.files.dataDir, scopeId);
    const retained = new Set<number>();
    const retain = (id: number) => {
      if (!retained.has(id)) {
        retained.add(id);
        index.retain(id);
      }
    };
    try {
      const known = index.files();
      for (const row of known.values()) retain(row.id);
      const seen: { id: number; path: string; size: number; mtime: number }[] = [];
      const directories = [''];
      let position = 0;
      let visited = 0;
      let bytes = 0;

      scan: for (; position < directories.length; position++) {
        if (!current()) break;
        const directory = directories[position];
        let entries;
        try {
          entries = await this.files.entries(scopeId, directory, false);
        } catch (error) {
          if (!directory) throw error;
          result.incomplete = true;
          continue;
        }
        const pending: Entry[] = [];
        let more = true;
        for (const entry of entries) {
          if (++visited > this.limits.entries) {
            result.incomplete = true;
            more = false;
            break;
          }
          // A folder listed in part leaves the rest unsearched (#916).
          if (entry.more) result.incomplete = true;
          if (entry.blocked || !searchable(space, entry.path)) continue;
          if (entry.directory) directories.push(entry.path);
          else if (include.test(entry.path)) {
            pending.push(entry);
            if (named && names.length < namesKept && named(entry.name)) names.push(entry.path);
          }
        }
        // One directory's files are stat'ed together: a checked file costs a stat,
        // not a read, and the stats overlap instead of taking turns.
        const stats = await Promise.all(
          pending.map((entry) => lstat(path.join(space.root, entry.path)).catch(() => undefined)),
        );
        for (const [slot, entry] of pending.entries()) {
          if (!current()) break scan;
          if (result.scannedFiles >= this.limits.files) {
            result.incomplete = true;
            break scan;
          }
          const stat = stats[slot];
          if (!stat) {
            skip(entry.path, 'unreadable');
            continue;
          }
          // A link or special file replaced after listing is not a text search target.
          if (!stat.isFile()) {
            result.incomplete = true;
            continue;
          }
          const row = known.get(entry.path);
          known.delete(entry.path);
          // A failed read may be temporary even when size and mtime stay the
          // same. Retry it; only oversized failures remain known from the stat.
          if (
            row &&
            row.size === stat.size &&
            row.mtime === stat.mtimeMs &&
            (!row.unreadable || stat.size > this.limits.fileBytes)
          ) {
            if (row.unreadable)
              skip(entry.path, stat.size > this.limits.fileBytes ? 'large' : 'unreadable');
            else {
              result.scannedFiles++;
              seen.push(row);
            }
            continue;
          }
          let text: string | null = null;
          if (stat.size <= this.limits.fileBytes) {
            if (bytes + stat.size > this.limits.bytes) {
              result.incomplete = true;
              break scan;
            }
            bytes += stat.size;
            text = await this.read(space, scopeId, entry.path, stat).catch(() => null);
          }
          const id = index.put(entry.path, stat.size, stat.mtimeMs, text, row?.id);
          retain(id);
          if (!current()) break scan;
          if (text === null)
            skip(entry.path, stat.size > this.limits.fileBytes ? 'large' : 'unreadable');
          else {
            result.scannedFiles++;
            seen.push({ id, path: entry.path, size: stat.size, mtime: stat.mtimeMs });
          }
        }
        if (!more) break;
      }
      // Rows the walk did not meet are files gone, renamed or excluded since
      // they were indexed — known only when the walk reached the end.
      if (position === directories.length) {
        let removed = 0;
        for (const row of known.values()) {
          if (!include.test(row.path)) continue;
          index.remove(row.id);
          if (++removed % 64 === 0) {
            await setImmediate();
            if (!current()) break;
          }
        }
      }
      index.flush();

      // Reading had the budget; matching over the checked text gets its own.
      deadline = performance.now() + this.limits.milliseconds;
      const signature = hash(
        JSON.stringify(seen.map(({ id, path, size, mtime }) => ({ id, path, size, mtime }))),
      );
      const cached = backlinkKey ? this.backlinksCache.get(backlinkKey) : undefined;
      if (!result.incomplete && cached?.signature === signature) {
        current();
        return structuredClone(cached.result);
      }
      const candidates = backlinkKey
        ? index.linking()
        : narrow === undefined
          ? undefined
          : index.matching(narrow);
      matching: for (const { id, path: file } of seen) {
        if (candidates && !candidates.has(id)) continue;
        await setImmediate();
        if (!current()) break;
        const text = index.text(id);
        if (text === null) continue;
        const lines = text.split(/\r\n|\n|\r/);
        let match;
        try {
          match = matcher(file, text);
        } catch {
          skip(file, 'unreadable');
          continue;
        }
        // A file shows its first lines; the rest are counted on its last one shown (#973).
        let shown = 0;
        let more = 0;
        for (let line = 0; line < lines.length; line++) {
          if (!current()) break matching;
          const found = match(lines[line]);
          if (!found) continue;
          if (shown >= this.limits.fileHits) {
            more++;
            continue;
          }
          // Only a further match proves truncation. Link scans still need to report
          // incomplete coverage to callers that rewrite references.
          if (result.hits.length >= this.limits.hits) {
            if (kind === 'search') result.hitsTruncated = true;
            else result.incomplete = true;
            break matching;
          }
          shown++;
          const label = found.groups?.label;
          result.hits.push({
            path: file,
            line: line + 1,
            preview: preview(lines[line], found),
            ...(label !== undefined && { label, column: found.index }),
            ...(found.folded && { match: found[0] }),
          });
        }
        if (more) result.hits[result.hits.length - 1].more = more;
      }
      if (named) result.names = names;
      if (backlinkKey && !result.incomplete) {
        this.backlinksCache.delete(backlinkKey);
        this.backlinksCache.set(backlinkKey, { signature, result: structuredClone(result) });
        if (this.backlinksCache.size > 100)
          this.backlinksCache.delete(this.backlinksCache.keys().next().value!);
      }
    } catch (error) {
      // A damaged database is a lost cache, not a lost answer: the next request rebuilds it.
      if ((error as { code?: unknown }).code === 'ERR_SQLITE_ERROR') await index.discard();
      throw error;
    } finally {
      try {
        index.release(retained);
        index.flush();
      } finally {
        index.close();
      }
    }
    return result;
  }

  /**
   * Walks the knowledge layer as the scan does — the same layer rules,
   * exclusions and entry and file limits — entering the directories `descend`
   * accepts, and hands each regular file `include` accepts to `visit` with its
   * stats and a reader under the scan's guards. Says whether the walk was cut
   * short (`incomplete`): by one of its limits (`limited`), or by the folders and
   * files it could not read or list whole (`unchecked`, #976).
   */
  async walk(
    scopeId: string,
    include: (path: string) => boolean,
    descend: (path: string) => boolean,
    visit: (file: { path: string; stat: Stats; read: () => Promise<string> }) => Promise<void>,
  ): Promise<{ incomplete: boolean; limited?: boolean; unchecked?: string[] }> {
    const space = this.files.get(scopeId);
    const directories = [''];
    let visited = 0;
    let files = 0;
    const unchecked: string[] = [];
    const outcome = (limited: boolean) => ({
      incomplete: limited || unchecked.length > 0,
      ...(limited && { limited }),
      ...(unchecked.length && { unchecked }),
    });
    for (let position = 0; position < directories.length; position++) {
      const directory = directories[position];
      let entries;
      try {
        entries = await this.files.entries(scopeId, directory, false);
      } catch (error) {
        if (!directory) throw error;
        unchecked.push(directory);
        continue;
      }
      const pending: Entry[] = [];
      for (const entry of entries) {
        if (++visited > this.limits.entries) return outcome(true);
        // A folder listed in part was not checked whole (#916).
        if (entry.more) unchecked.push(directory);
        if (entry.blocked || !searchable(space, entry.path)) continue;
        if (entry.directory) {
          if (descend(entry.path)) directories.push(entry.path);
        } else if (include(entry.path)) pending.push(entry);
      }
      const stats = await Promise.all(
        pending.map((entry) => lstat(path.join(space.root, entry.path)).catch(() => undefined)),
      );
      for (const [slot, entry] of pending.entries()) {
        if (++files > this.limits.files) return outcome(true);
        const stat = stats[slot];
        if (!stat?.isFile()) {
          unchecked.push(entry.path);
          continue;
        }
        await visit({
          path: entry.path,
          stat,
          read: () =>
            stat.size > this.limits.fileBytes
              ? Promise.reject(Error('File exceeds the text limit'))
              : this.read(space, scopeId, entry.path, stat),
        });
      }
    }
    return outcome(false);
  }

  /**
   * One regular file's text, read as the scan always has: at most the observed
   * size plus one byte, rejected when it changes underneath, is not UTF-8 or
   * holds a NUL.
   */
  private async read(space: Space, scopeId: string, relative: string, observed: Stats) {
    const filename = await this.files.resolve(scopeId, relative);
    const actualRelative = path.relative(space.root, filename).split(path.sep).join('/');
    if (!searchable(space, actualRelative)) throw Error('Outside the searched layer');
    const file = await open(filename, 'r');
    try {
      const before = await file.stat();
      if (!before.isFile()) throw Error('Not a regular file');
      // Read at most the observed size plus one byte, even if an external writer grows it.
      const buffer = Buffer.alloc(observed.size + 1);
      let length = 0;
      while (length < buffer.length) {
        const read = await file.read(buffer, length, buffer.length - length, length);
        if (!read.bytesRead) break;
        length += read.bytesRead;
      }
      const after = await file.stat();
      if (
        length !== observed.size ||
        [before, after].some(
          (stat) => stat.size !== observed.size || stat.mtimeMs !== observed.mtimeMs,
        ) ||
        (await this.files.resolve(scopeId, relative)) !== filename
      )
        throw Error('File changed during search');
      // Unlike the editor's read, a leading BOM is not part of the searched text.
      const text = utf8Text(buffer.subarray(0, length), false);
      if (text === undefined) throw Error('File is not UTF-8 text');
      return text;
    } finally {
      await file.close();
    }
  }
}
