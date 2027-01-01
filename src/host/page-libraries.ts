/**
 * The libraries a drawn page takes from a CDN (ADR 105). The page's frame has no network:
 * irori reads the addresses that stand in the page's own files, fetches those itself,
 * and serves them from the preview's scheme. What a script computes is asked of nobody.
 */
import { previewScheme } from '../domain/viewers';

/** The only hosts a page's scripts, styles and fonts may come from. */
export const libraryHosts: readonly string[] = [
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'esm.sh',
  'cdn.tailwindcss.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
];

/** How many addresses one page's libraries may have, where a redirect leads among them. */
const addressLimit = 400;
/**
 * How much of one file is read for the libraries it names, and how many are looked at there.
 * Every pass below takes time by the length alone, whatever a page is made of: irori's one
 * thread does the reading, and a page is drawn unasked.
 */
const readLimit = 8 * 1024 * 1024;
const writtenLimit = 1000;
/** How many more are pointed at irori's copies unread; a page of nothing else would grow manyfold. */
const pointedLimit = 20_000;
const referenceLimit = 1000;
const tagLimit = 8 * 1024;
const mapLimit = 256 * 1024;
const fileLimit = 16 * 1024 * 1024;
const cacheLimit = 64 * 1024 * 1024;
/**
 * What one page's libraries may come to; what is asked for after that is not fetched, and what
 * was on its way then is not served. What is fetched and refused may come to as much.
 */
const pageLimit = 64 * 1024 * 1024;
const redirectLimit = 5;
const atOnce = 8;

/** Where the frame of a preview finds its copy of a library host. */
export const libraryOrigin = (host: string, token: string) => `${previewScheme}://${host}.${token}`;

/** The library address a request of a preview's frame means, when its host names one. */
export function libraryAddress(url: URL) {
  const dot = url.hostname.lastIndexOf('.');
  const host = url.hostname.slice(0, dot);
  return dot > 0 && libraryHosts.includes(host)
    ? { token: url.hostname.slice(dot + 1), address: `https://${host}${url.pathname}${url.search}` }
    : undefined;
}

/** An absolute `https` address on a library host, written one way; undefined for any other. */
function allowed(value: string, base?: string) {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return undefined;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return undefined;
  if (!libraryHosts.includes(url.hostname)) return undefined;
  url.hash = '';
  return url.href;
}

const hostPattern = libraryHosts.map((host) => host.replaceAll('.', '\\.')).join('|');
const written = new RegExp(
  `(?:https?:)?//(?:${hostPattern})(?![\\w.-])(?::443(?!\\d))?(?!:\\d)`,
  'gi',
);

interface Written {
  start: number;
  /** Where its host ends: what a preview replaces with its own. */
  origin: number;
  host: string;
  address?: string;
}

/** The library addresses written in a script or a style sheet, or inside a tag. */
function writtenIn(text: string, budget: { left: number }): Written[] {
  const found: Written[] = [];
  for (const match of text.matchAll(written)) {
    const start = match.index;
    const origin = start + match[0].length;
    const before = text.slice(Math.max(0, start - 8), start).trimEnd();
    const quoted = /["'`]$/.test(before);
    const bare = !/^https?:/i.test(match[0]);
    // `// esm.sh` in a comment is not an address; `"//esm.sh/x"` is.
    if (bare && !quoted && !/[(=]$/.test(before)) continue;
    const host = /\/\/([^/:]+)/.exec(match[0])![1].toLowerCase();
    if (budget.left-- <= 0) {
      if (budget.left < -pointedLimit) break;
      found.push({ start, origin, host });
      continue;
    }
    let rest = /^[^\s"'`<>\\]*/.exec(text.slice(origin, origin + 2048))![0];
    if (before.endsWith('(')) rest = rest.split(')')[0];
    else if (!quoted) {
      let end = rest.length;
      while (end && ').,;:!?'.includes(rest[end - 1])) end--;
      rest = rest.slice(0, end);
    }
    // A template's placeholder makes the address a computed one.
    const address =
      rest.includes('${') || (rest && !/^[/?#]/.test(rest))
        ? undefined
        : allowed(`https://${host}${rest.replaceAll('&amp;', '&')}`);
    found.push({ start, origin, host, address });
  }
  return found;
}

function replaced(text: string, found: Written[], token: string) {
  let out = '';
  let at = 0;
  for (const { start, origin, host } of found) {
    out += text.slice(at, start) + libraryOrigin(host, token);
    at = origin;
  }
  return out + text.slice(at);
}

/** A tag of a page, with the words of a script or a style sheet up to where it closes. */
interface Part {
  name: string;
  start: number;
  /** Where the tag itself ends, and where its words do. */
  tag: number;
  words: number;
  end: number;
}
const closing: Record<string, RegExp> = {
  script: /<\/script(?=[\s/>])[^>]*>?/gi,
  style: /<\/style(?=[\s/>])[^>]*>?/gi,
};

/** Where the tag that starts at `start` ends, past the `>` of any quoted value; -1 for one that does not. */
function tagEnd(html: string, start: number) {
  let value: 'none' | 'next' | 'bare' = 'none';
  for (let at = start; at < html.length; at++) {
    const char = html[at];
    if (char === '>') return at + 1;
    if (value === 'next' && (char === '"' || char === "'")) {
      at = html.indexOf(char, at + 1);
      if (at < 0) return -1;
      value = 'none';
    } else if (char <= ' ') value = value === 'bare' ? 'none' : value;
    else if (value === 'none') value = char === '=' ? 'next' : 'none';
    else value = 'bare';
  }
  return -1;
}

/**
 * The tags of a page in order, as a browser reads them: past comments, and with a script or
 * a style sheet whole. Its words are not among them. One pass, from the start to the end.
 */
function* partsOf(html: string): Generator<Part> {
  let at = html.indexOf('<');
  while (at >= 0) {
    let next = at + 1;
    if (html.startsWith('!--', next)) {
      const close = html.indexOf('-->', at + 2);
      if (close < 0) return;
      next = close + 3;
    } else if (/[a-z]/i.test(html[next] ?? '')) {
      const tag = tagEnd(html, next);
      if (tag < 0) return;
      const name = /^[^\s/>]+/.exec(html.slice(next, next + 16))![0].toLowerCase();
      const close = closing[name];
      let words = tag;
      next = tag;
      if (close) {
        close.lastIndex = tag;
        const end = close.exec(html);
        words = end ? end.index : html.length;
        next = end ? close.lastIndex : html.length;
      }
      yield { name, start: at, tag, words, end: next };
    }
    at = html.indexOf('<', next);
  }
}
/** A tag that names what a person goes to, or says something of the page: it loads nothing. */
const linking = ['a', 'area', 'base', 'meta'];

/** A file's text with its library addresses pointing at the preview's copies, and which they are. */
export function rewritten(text: string, token: string, html: boolean) {
  const addresses: string[] = [];
  const budget = { left: writtenLimit };
  const rewrite = (part: string) => {
    const found = writtenIn(part, budget);
    for (const { address } of found) if (address) addresses.push(address);
    return found.length ? replaced(part, found, token) : part;
  };
  // What is past the limit is left as written, and so reaches nothing.
  const read = text.slice(0, readLimit);
  let out = '';
  let at = 0;
  if (html)
    for (const { name, start, end } of partsOf(read)) {
      if (linking.includes(name)) continue;
      out += read.slice(at, start) + rewrite(read.slice(start, end));
      at = end;
    }
  else {
    out = rewrite(read);
    at = read.length;
  }
  return { text: out + text.slice(at), addresses };
}

const specifiers = /(?:\bfrom\s{0,64}|\bimport\s{0,64}(?:\(\s{0,64})?)(["'])([^"'\n]{1,2048})\1/g;
const styleReferences =
  /url\(\s*(["']?)([^"'()\s]{1,2048})\1\s*\)|@import\s+(["'])([^"']{1,2048})\3/g;

/** What a script imports and a style sheet names, as written in them. */
export function references(text: string, style: boolean) {
  const found = new Set<string>();
  for (const match of text.slice(0, readLimit).matchAll(style ? styleReferences : specifiers)) {
    found.add(match[2] ?? match[4]);
    if (found.size >= referenceLimit) break;
  }
  return [...found];
}

const source = /\s(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i;

/** The files of its own vault a page or a file of it loads, as written in it. */
export function localReferences(text: string, kind: 'html' | 'script' | 'style') {
  const all = new Set<string>();
  if (kind === 'html') {
    const html = text.slice(0, readLimit);
    for (const { name, start, tag } of partsOf(html)) {
      const frame = name === 'iframe' || name === 'frame';
      if (!frame && name !== 'script' && name !== 'link') continue;
      const match = source.exec(html.slice(start, Math.min(tag, start + tagLimit)));
      const value = match?.[1] ?? match?.[2] ?? match?.[3];
      if (value && /\.x?html?$/i.test(value.split(/[?#]/)[0]) === frame) all.add(value);
      if (all.size >= referenceLimit) break;
    }
  }
  const frames = new Set(all);
  if (kind !== 'style') for (const value of references(text, false)) all.add(value);
  if (kind !== 'script') for (const value of references(text, true)) all.add(value);
  return [...all].filter(
    (value) =>
      !/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(value) &&
      (/\.(m?js|css)$/i.test(value.split(/[?#]/)[0]) || frames.has(value)),
  );
}

/**
 * The library addresses a page's import map gives for what its own scripts import: a
 * name under a mapped folder (`react/` and `react/jsx-runtime`) is written nowhere whole.
 */
export function mappedImports(page: string, scripts: string[]) {
  const html = page.slice(0, readLimit);
  let map = '';
  for (const { name, start, tag, words } of partsOf(html))
    if (
      name === 'script' &&
      /\stype\s*=\s*["']?importmap\b/i.test(html.slice(start, Math.min(tag, start + tagLimit)))
    ) {
      map = html.slice(tag, Math.min(words, tag + mapLimit));
      break;
    }
  if (!map) return [];
  let imports: Record<string, unknown>;
  try {
    imports = (JSON.parse(map) as { imports?: Record<string, unknown> }).imports ?? {};
  } catch {
    return [];
  }
  const prefixes = Object.keys(imports)
    .filter((key) => key.endsWith('/'))
    .slice(0, 100)
    .sort((a, b) => b.length - a.length);
  return scripts.flatMap((script) =>
    references(script, false).flatMap((name) => {
      const prefix = !(name in imports) && prefixes.find((key) => name.startsWith(key));
      const target = prefix ? imports[prefix] : undefined;
      if (typeof target !== 'string') return [];
      return allowed(name.slice((prefix as string).length), target) ?? [];
    }),
  );
}

/**
 * A style sheet without the copies of its fonts in older formats, which the frame never takes
 * where a newer one stands beside them.
 */
const newestFonts = (css: string) =>
  css
    .slice(0, readLimit)
    .replace(/@font-face\s{0,64}\{[^{}]*\}/gi, (face) =>
      /format\(\s{0,8}["']?woff2/i.test(face)
        ? face.replace(
            /url\([^()]{0,2048}\)\s{0,8}format\(\s{0,8}["']?(?!woff2)[\w-]{1,32}["']?\s{0,8}\)/gi,
            '',
          )
        : face,
    );

/**
 * Google cuts a font into parts by the characters they hold, a Japanese one into more than a
 * hundred. Its style sheet names them all, and the frame asks for those it draws a character
 * of, as any browser does: Google alone learns which, and no one a page could choose.
 */
const partsLater = (sheet: string, part: string) =>
  new URL(sheet).hostname === 'fonts.googleapis.com' &&
  new URL(part).hostname === 'fonts.gstatic.com';
const partLimit = 4000;

export interface Library {
  /** Where it came from, after any redirect. */
  address: string;
  type: string;
  bytes: Uint8Array;
}
export type LibraryFetch = (address: string, init: RequestInit) => Promise<Response>;

const usable = (type: string, address: string) =>
  /javascript|ecmascript|^text\/css|^font\/|^application\/(x-)?font|^application\/vnd\.ms-fontobject/i.test(
    type,
  ) ||
  (/^application\/octet-stream/i.test(type) && /\.(woff2?|ttf|otf)$/i.test(address));

/**
 * Libraries fetched by irori itself: a plain GET with no cookie and no referrer, followed
 * only among the library hosts, and kept in memory for the next page that names it.
 */
export class LibraryStore {
  private kept = new Map<string, Library>();
  private size = 0;
  private running = 0;
  private waiting: (() => void)[] = [];
  constructor(
    private fetcher: LibraryFetch,
    private agent: () => string = () => 'Mozilla/5.0',
  ) {}

  /** `wanted` is asked again when its turn comes. */
  async get(address: string, wanted = () => true): Promise<Library | undefined> {
    const known = this.kept.get(address);
    if (known) return known;
    if (this.running >= atOnce) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.running++;
    try {
      if (!wanted()) return undefined;
      const found = await this.download(address);
      if (found) this.keep(address, found);
      return found;
    } catch {
      return undefined;
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }

  private async download(address: string): Promise<Library | undefined> {
    let at = address;
    const signal = AbortSignal.timeout(20_000);
    for (let hop = 0; hop < redirectLimit; hop++) {
      const response = await this.fetcher(at, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'user-agent': this.agent(), accept: '*/*' },
        signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const next = allowed(response.headers.get('location') ?? '', at);
        await response.body?.cancel();
        if (!next) return undefined;
        at = next;
        continue;
      }
      const type = response.headers.get('content-type') ?? '';
      if (
        response.status !== 200 ||
        !usable(type, new URL(at).pathname) ||
        Number(response.headers.get('content-length') ?? 0) > fileLimit
      ) {
        await response.body?.cancel();
        return undefined;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      return bytes.length > fileLimit ? undefined : { address: at, type, bytes };
    }
    return undefined;
  }

  private keep(address: string, library: Library) {
    if (this.kept.has(address)) return;
    this.kept.set(address, library);
    this.size += library.bytes.length;
    for (const [oldest, value] of this.kept) {
      if (this.size <= cacheLimit) break;
      this.kept.delete(oldest);
      this.size -= value.bytes.length;
    }
  }
}

/**
 * The libraries of one preview: those its files name, all asked for as the page is served and
 * before any of its scripts run. What a script does then changes nothing that is asked.
 */
export class PageLibraries {
  private asked = new Map<string, Promise<Library | undefined>>();
  /** The parts of Google's fonts not asked for yet. */
  private parts = new Set<string>();
  /** What the page was given: its bytes, and the addresses it has them at. */
  private size = 0;
  private given = 0;
  /** The bytes that came and would have passed a limit. */
  private refused = 0;
  constructor(private store: LibraryStore) {}

  /** Asks for what the files of one drawing name, and for what those need in turn. */
  add(addresses: Iterable<string>) {
    for (const value of addresses) {
      if (this.asked.size >= addressLimit) return;
      const address = allowed(value);
      if (!address || this.asked.has(address)) continue;
      this.asked.set(address, this.fetch(address));
    }
  }

  /** The library at an address already asked for, or a font's part; nothing for any other. */
  async serve(address: string): Promise<Library | undefined> {
    const url = allowed(address);
    if (!url) return undefined;
    if (this.parts.delete(url)) this.add([url]);
    return this.asked.get(url);
  }

  /** What was asked for and has come within `wait`, with what that needed in turn. */
  async all(wait: number): Promise<[string, Library][]> {
    const found = new Map<string, Library>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, wait)));
    const everything = async () => {
      for (const [address, asked] of this.asked) {
        // One that came adds those it names behind it, where this still goes.
        const library = await asked;
        if (library) found.set(address, library);
      }
    };
    await Promise.race([everything(), late]);
    clearTimeout(timer);
    return [...found];
  }

  /** Lets what could not be fetched be tried again, when the page's own words changed. */
  async retry() {
    for (const [address, library] of this.asked) if (!(await library)) this.asked.delete(address);
  }

  private async fetch(address: string) {
    const library = await this.store.get(
      address,
      () => this.size < pageLimit && this.refused < pageLimit,
    );
    if (!library) return undefined;
    const size = library.bytes.length;
    // A redirect's target is served where the frame is sent on to.
    const onward = library.address !== address && !this.asked.has(library.address);
    const addresses = onward ? 2 : 1;
    // Looked at again now that it is here: others may have come while it was on its way.
    if (this.size + size > pageLimit || this.given + addresses > addressLimit) {
      this.refused += size;
      return undefined;
    }
    this.size += size;
    this.given += addresses;
    if (onward) this.asked.set(library.address, Promise.resolve(library));
    // What a module imports and a style sheet names, written in what the CDN served.
    const style = /^text\/css/i.test(library.type);
    if (style || /script/i.test(library.type)) {
      const text = new TextDecoder().decode(library.bytes);
      const named = references(style ? newestFonts(text) : text, style)
        .filter((name) => style || /^(\.{0,2}\/|https?:)/.test(name))
        .flatMap((name) => allowed(name, library.address) ?? []);
      const now: string[] = [];
      for (const name of named)
        if (!partsLater(library.address, name)) now.push(name);
        else if (this.parts.size < partLimit && !this.asked.has(name)) this.parts.add(name);
      this.add(now);
    }
    return library;
  }
}
