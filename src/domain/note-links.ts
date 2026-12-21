import { z } from 'zod';
import { webAddress } from './links';
import { t } from './i18n';

/**
 * Where a link written in a note points. Pages link to each other with relative
 * Markdown links — a page's identity is its path in the bundle
 * ([NOTE-LINKS](../../docs/NOTE-LINKS.md)) — so a link is resolved against the
 * note that carries it, never against the knowledge base root.
 */
export type LinkTarget =
  | { kind: 'external'; url: string }
  | { kind: 'internal'; path: string }
  | { kind: 'anchor' }
  | { kind: 'rejected'; reason: string };

/** What the host found where an internal link points. */
export type ResolvedLink =
  | { kind: 'external'; url: string }
  | { kind: 'file'; path: string; note: boolean }
  | { kind: 'missing'; path: string }
  | { kind: 'anchor' }
  | { kind: 'rejected'; reason: string };

export const linkHref = z.string().min(1).max(4096);

function reject(reason: string): LinkTarget {
  return { kind: 'rejected', reason };
}

/**
 * Resolve `href` as written in the note at `from`. Pure string work on the
 * knowledge base's own `/` separated paths: the host applies the space, layer
 * and symlink guards, and only it knows whether the file exists.
 */
export function resolveNoteLink(from: string, href: string): LinkTarget {
  const raw = href.trim();
  if (!raw) return reject(t('リンク先が空です。', 'The link has no destination.'));
  if (raw.startsWith('#')) return { kind: 'anchor' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    const address = webAddress(raw);
    return address
      ? { kind: 'external', url: address.href }
      : reject(
          t('http と https 以外のリンクは開けません。', 'Only http and https links can be opened.'),
        );
  }
  // `//host/x` is an address without a scheme, not a path inside the KB.
  if (raw.startsWith('//'))
    return reject(
      t('http と https 以外のリンクは開けません。', 'Only http and https links can be opened.'),
    );
  if (raw.startsWith('/'))
    return reject(
      t(
        'KB の外を指す絶対パスのリンクは開けません。',
        'Links with an absolute path outside the KB cannot be opened.',
      ),
    );
  if (raw.includes('\\'))
    return reject(
      t(
        'リンク先のパスに使えない文字があります。',
        'The link path contains a character that is not allowed.',
      ),
    );
  const [withoutFragment] = raw.split('#');
  if (!withoutFragment) return { kind: 'anchor' };
  let target: string;
  try {
    target = decodeURIComponent(withoutFragment);
  } catch {
    return reject(t('リンク先のパスを読み取れません。', 'The link path cannot be read.'));
  }
  if (target.includes('\0'))
    return reject(
      t(
        'リンク先のパスに使えない文字があります。',
        'The link path contains a character that is not allowed.',
      ),
    );
  const segments = from.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (!segments.length)
        return reject(
          t('KB の外を指すリンクは開けません。', 'Links pointing outside the KB cannot be opened.'),
        );
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  if (!segments.length)
    return reject(t('リンク先が KB のルートです。', 'The link points to the root of the KB.'));
  // A trailing separator is a folder: an OKF index lists a subfolder as `name/`,
  // and what a reader opens there is the folder's own index (ADR 028).
  if (/[/]\s*$/.test(target)) segments.push('index.md');
  return { kind: 'internal', path: segments.join('/') };
}

// The destination after `](` of an inline link or image — `<…>`, or a run without
// spaces holding escapes and balanced parentheses, as the editor writes
// `file\(1\).md` — or of a reference definition `[id]: …` opening a line.
const destination =
  /\]\(\s*(?:<((?:[^<>\n\\]|\\.)*)>|((?:[^\s()\\]|\\.|\([^\s()]*\))+))|^ {0,3}\[[^\]]+\]:\s*(?:<([^<>\n]*)>|(\S+))/g;

/**
 * The line with its code spans blanked in place: a backtick run opens one and the
 * next run of the same length closes it. Pairing from a precomputed next run keeps
 * this linear, which a backtracking pattern is not on a crafted line.
 */
function withoutCode(line: string) {
  const parts = line.split(/(`+)/);
  const next: number[] = [];
  const seen = new Map<number, number>();
  for (let i = parts.length - 2; i > 0; i -= 2) {
    next[i] = seen.get(parts[i].length) ?? 0;
    seen.set(parts[i].length, i);
  }
  for (let i = 1; i < parts.length; i += 2)
    if (next[i]) {
      for (let j = i; j <= next[i]; j++) parts[j] = ' '.repeat(parts[j].length);
      i = next[i];
    }
  return parts.join('');
}

/**
 * Whether two KB paths name the same file. They compare in NFC, since a Mac may
 * store a Japanese name decomposed while a link is written composed, and in one
 * case where the disk reaches a file through either — the host observes that.
 */
export function samePath(a: string, b: string, foldCase = false) {
  const [x, y] = [a, b].map((p) =>
    foldCase ? p.normalize('NFC').toLowerCase() : p.normalize('NFC'),
  );
  return x === y;
}

/**
 * The match moved onto the link's label, so a hit can carry the text a reader
 * sees and where it starts. Brackets pair in one pass — a backtracking pattern
 * would not be linear on a crafted line. An image, a reference definition and a
 * `]` with no `[` have no visible label, and the plain destination match stands.
 */
function labelled(line: string, plain: string, found: RegExpExecArray) {
  if (found[1] === undefined && found[2] === undefined) return found;
  const opens: number[] = [];
  let escaped = -1;
  for (let i = 0; i < found.index; i++)
    if (plain[i] === '\\') escaped = ++i;
    else if (plain[i] === '[') opens.push(i);
    else if (plain[i] === ']') opens.pop();
  const open = opens.pop();
  if (open === undefined || (plain[open - 1] === '!' && escaped !== open - 1)) return found;
  return Object.assign([line.slice(open + 1, found.index + found[0].length)] as [string], {
    index: open + 1,
    input: line,
    groups: { label: line.slice(open + 1, found.index) },
  });
}

/** Track code blocks in one pass, leaving the original line and its offsets intact. */
function codeLines() {
  // A quote consumes a marker on each line, a list its item's indentation.
  const containers: ('>' | number)[] = [];
  const bullet = /(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/y;
  let fence = '';
  let paragraph = false;
  return (line: string) => {
    let at = line.startsWith('\uFEFF') ? 1 : 0;
    let column = 0;
    const spaces = () => {
      const start = column;
      while (line[at] === ' ' || line[at] === '\t')
        column += line[at++] === '\t' ? 4 - (column % 4) : 1;
      return column - start;
    };
    let indent = spaces();
    for (let depth = 0; ; depth++) {
      const parent = containers[depth];
      if (typeof parent === 'number') {
        if (at === line.length) break;
        if (indent >= parent) {
          indent -= parent;
          continue;
        }
      }
      const quote = indent < 4 && line[at] === '>';
      if (parent !== undefined && !(parent === '>' && quote)) {
        // Leaving a quote or list also ends any unclosed fence inside it.
        containers.length = depth;
        fence = '';
        paragraph = false;
      }
      if (quote && (!fence || parent === '>')) {
        if (parent !== '>') {
          containers.push('>');
          paragraph = false;
        }
        at++;
        column++;
        indent = Math.max(0, spaces() - 1);
        continue;
      }
      if (fence || indent >= 4) break;
      bullet.lastIndex = at;
      const item = bullet.exec(line);
      if (!item) break;
      at += item[0].length;
      column += item[0].length;
      const gap = spaces();
      const padding = gap > 4 || !gap ? 1 : gap;
      containers.push(indent + item[0].length + padding);
      indent = Math.max(0, gap - padding);
      paragraph = false;
    }
    if (at === line.length) {
      paragraph = false;
      return true;
    }
    // Four spaces start code only outside a paragraph, relative to its containers.
    if (indent >= 4) return !paragraph;
    const content = line.slice(at);
    const [, marker = '', info = ''] = /^(`{3,}|~{3,})(.*)/.exec(content) ?? [];
    if (fence) {
      if (marker.startsWith(fence) && !info.trim()) fence = '';
      return true;
    }
    // A backtick run whose info string holds a backtick is inline code, not a fence.
    if (marker && !(marker[0] === '`' && info.includes('`'))) {
      fence = marker;
      paragraph = false;
      return true;
    }
    paragraph = !/^(?:#{1,6}(?:[ \t]|$)|(?:-+|=+|\*{3,}|_{3,})[ \t]*$)/.test(content);
    return false;
  };
}

/** Read links to `target` line by line, outside code blocks and code spans. */
export function linksTo(from: string, target: string, foldCase = false) {
  const code = codeLines();
  return (line: string) => {
    if (code(line)) return null;
    const plain = withoutCode(line);
    for (const found of plain.matchAll(destination)) {
      const href = (found[1] ?? found[2] ?? found[3] ?? found[4]).replace(
        /\\([!-/:-@[-`{-~])/g,
        '$1',
      );
      const link = resolveNoteLink(from, href);
      if (link.kind === 'internal' && samePath(link.path, target, foldCase))
        return labelled(line, plain, found);
    }
    return null;
  };
}

/** What a move did to links: in the moved note and in the other notes that led to it. */
export interface LinkUpdate {
  /** Links rewritten in the moved note. */
  self: number;
  /** Other notes rewritten, and the links rewritten in them. */
  notes: number;
  links: number;
  /** Notes left alone: changed meanwhile, holding unsaved text, or unreadable. */
  skipped: string[];
  /** The scan for linking notes hit a limit, so some may not have been found. */
  incomplete: boolean;
}

const unescaped = (written: string) => written.replace(/\\([!-/:-@[-`{-~])/g, '$1');

// The same destinations, with offsets, so one can be replaced in place.
const destinations = new RegExp(destination.source, 'gd');

/**
 * Each destination in `text` as `linksTo` reads it — outside code blocks and
 * code spans — with its offsets, so that nothing else is touched.
 */
export function* noteDestinations(text: string) {
  const code = codeLines();
  let offset = 0;
  for (const [index, part] of text.split(/(\r\n|\n|\r)/).entries()) {
    const start = offset;
    offset += part.length;
    if (index % 2 || code(part)) continue;
    for (const found of withoutCode(part).matchAll(destinations)) {
      const group = [1, 2, 3, 4].find((group) => found[group] !== undefined)!;
      const [from, to] = found.indices![group]!;
      yield {
        start: start + from,
        end: start + to,
        written: found[group],
        angled: group % 2 === 1,
      };
    }
  }
}

/**
 * The link the note at `from` writes to reach the file at `target`: relative to
 * the note, with the characters a link reads as something else encoded, so that
 * `resolveNoteLink(from, linkTo(from, target))` is `target` again.
 */
export function linkTo(from: string, target: string) {
  const base = from.split('/').slice(0, -1);
  const parts = target.split('/');
  let shared = 0;
  while (shared < base.length && shared < parts.length - 1 && base[shared] === parts[shared])
    shared++;
  const link = [...base.slice(shared).map(() => '..'), ...parts.slice(shared)]
    .join('/')
    .replace(/[%#?]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  // A first segment with a colon would read as an address with a scheme.
  return /^[a-z][a-z0-9+.-]*:/i.test(link) ? `./${link}` : link;
}

/** The paths inside the knowledge base that the links in `text`, read at `from`, lead to. */
export function internalLinks(text: string, from: string): string[] {
  const paths: string[] = [];
  for (const { written } of noteDestinations(text)) {
    const link = resolveNoteLink(from, unescaped(written));
    if (link.kind === 'internal') paths.push(link.path.normalize('NFC'));
  }
  return paths;
}

/** How many links in `text`, read at `from`, resolve to `target`. */
export function linkCount(text: string, from: string, target: string, foldCase = false) {
  let count = 0;
  for (const { written } of noteDestinations(text)) {
    const link = resolveNoteLink(from, unescaped(written));
    if (link.kind === 'internal' && samePath(link.path, target, foldCase)) count++;
  }
  return count;
}

/** A relative destination, retaining a folder link while its target is still that folder's index. */
export function relativeDestination(at: string, to: string, href: string) {
  const base = at.split('/').slice(0, -1);
  const target = to.split('/');
  let shared = 0;
  while (
    shared < base.length &&
    shared < target.length - 1 &&
    samePath(base[shared], target[shared])
  )
    shared++;
  const relative = [...base.slice(shared).map(() => '..'), ...target.slice(shared)].join('/');
  if (href.split('#', 1)[0].endsWith('/') && to.endsWith('/index.md'))
    return relative.slice(0, -'index.md'.length) || './';
  return relative;
}

/**
 * A destination in the author's form: percent-encoded when they encoded, inside
 * their `<…>` when they wrote one (the brackets stay in place) or in new ones
 * when the path needs them, else bare with the editor's own `\(` `\)` escapes.
 * `#` and `%` in the path are encoded because the reader splits at the one and
 * decodes the other.
 */
function destinationText(path: string, fragment: string, written: string, angled: boolean) {
  if (!angled && /%[0-9a-f]{2}/i.test(written))
    return path.split('/').map(encodeURIComponent).join('/') + fragment;
  let literal = path.replace(/[%#<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  // A first segment with a colon would read as a scheme.
  if (/^[a-z][a-z0-9+.-]*:/i.test(literal)) literal = `./${literal}`;
  literal += fragment;
  if (angled) return literal;
  if (/\s/.test(literal)) return `<${literal}>`;
  return literal.replace(/[()]/g, '\\$&');
}

/**
 * `text` as read at `from`, with each link to a path that `moved` relocates
 * rewritten so that it resolves to the new path once the text is at `at`. Only
 * the destination changes — the fragment, the title and the author's form stay —
 * and a destination that already resolves right is left as it is.
 */
export function rewriteLinks(
  text: string,
  from: string,
  at: string,
  moved: (path: string) => string | undefined,
) {
  let out = '';
  let cursor = 0;
  let links = 0;
  for (const { start, end, written, angled } of noteDestinations(text)) {
    const href = unescaped(written).trim();
    const link = resolveNoteLink(from, href);
    if (link.kind !== 'internal') continue;
    const next = moved(link.path.normalize('NFC'));
    if (next === undefined) continue;
    const now = resolveNoteLink(at, href);
    if (now.kind === 'internal' && now.path.normalize('NFC') === next.normalize('NFC')) continue;
    const fragment = href.includes('#') ? href.slice(href.indexOf('#')) : '';
    out +=
      text.slice(cursor, start) +
      destinationText(relativeDestination(at, next, href), fragment, written, angled);
    cursor = end;
    links++;
  }
  return { text: out + text.slice(cursor), links };
}
