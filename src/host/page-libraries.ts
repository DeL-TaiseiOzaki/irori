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
/**
 * Google's font files are fetched when the page asks: a style sheet names a hundred of them
 * for Japanese alone, and only Google could tell which were asked for.
 */
const onDemand = 'fonts.gstatic.com';

const addressLimit = 400;
const fileLimit = 16 * 1024 * 1024;
const cacheLimit = 64 * 1024 * 1024;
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
function writtenIn(text: string): Written[] {
  const found: Written[] = [];
  for (const match of text.matchAll(written)) {
    const start = match.index;
    const origin = start + match[0].length;
    const before = text.slice(Math.max(0, start - 8), start).trimEnd();
    const quoted = /["'`]$/.test(before);
    const bare = !/^https?:/i.test(match[0]);
    // `// esm.sh` in a comment is not an address; `"//esm.sh/x"` is.
    if (bare && !quoted && !/[(=]$/.test(before)) continue;
    let rest = /^[^\s"'`<>\\]*/.exec(text.slice(origin, origin + 4096))![0];
    if (before.endsWith('(')) rest = rest.split(')')[0];
    else if (!quoted) rest = rest.replace(/[).,;:!?]+$/, '');
    const host = /\/\/([^/:]+)/.exec(match[0])![1].toLowerCase();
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

/**
 * The parts of an HTML page where an address is loaded from: its tags, scripts and style
 * sheets. Its words are left as written, and so are the links a person presses.
 */
const loading =
  /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">])*>/g;
const linking = /^<(?:a|area|base|meta)[\s/>]/i;

/** A file's text with its library addresses pointing at the preview's copies, and which they are. */
export function rewritten(text: string, token: string, html: boolean) {
  const addresses: string[] = [];
  const rewrite = (part: string) => {
    const found = writtenIn(part);
    for (const { address } of found) if (address) addresses.push(address);
    return found.length ? replaced(part, found, token) : part;
  };
  const out = html
    ? text.replace(loading, (part) =>
        part.startsWith('<!--') || linking.test(part) ? part : rewrite(part),
      )
    : rewrite(text);
  return { text: out, addresses };
}

const specifiers = /(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])([^"'\n]{1,2048})\1/g;
const styleReferences =
  /url\(\s*(["']?)([^"')\s]{1,2048})\1\s*\)|@import\s+(["'])([^"']{1,2048})\3/g;

/** What a script imports and a style sheet names, as written in them. */
export function references(text: string, style: boolean) {
  return style
    ? [...text.matchAll(styleReferences)].map((match) => match[2] ?? match[4])
    : [...text.matchAll(specifiers)].map((match) => match[2]);
}

/** The files of its own vault a page or a file of it loads, as written in it. */
export function localReferences(text: string, kind: 'html' | 'script' | 'style') {
  const tags =
    kind === 'html'
      ? [
          ...text.matchAll(
            /<(?:script|link)\b[^>]*?\s(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi,
          ),
        ].map((match) => match[1] ?? match[2] ?? match[3])
      : [];
  const all = new Set([
    ...tags,
    ...(kind === 'style' ? [] : references(text, false)),
    ...(kind === 'script' ? [] : references(text, true)),
  ]);
  return [...all].filter(
    (value) =>
      !/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(value) && /\.(m?js|css)$/i.test(value.split(/[?#]/)[0]),
  );
}

/**
 * The library addresses a page's import map gives for what its own scripts import: a
 * name under a mapped folder (`react/` and `react/jsx-runtime`) is written nowhere whole.
 */
export function mappedImports(page: string, scripts: string[]) {
  const map = /<script\b[^>]*type\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script\s*>/i.exec(page);
  if (!map) return [];
  let imports: Record<string, unknown>;
  try {
    imports = (JSON.parse(map[1]) as { imports?: Record<string, unknown> }).imports ?? {};
  } catch {
    return [];
  }
  const prefixes = Object.keys(imports)
    .filter((key) => key.endsWith('/'))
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

  async get(address: string): Promise<Library | undefined> {
    const known = this.kept.get(address);
    if (known) return known;
    if (this.running >= atOnce) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.running++;
    try {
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
 * The libraries of one preview: those its files name, fetched as the page is served and
 * before any of its scripts run, so that what a script does changes nothing that is asked.
 */
export class PageLibraries {
  private asked = new Map<string, Promise<Library | undefined> | undefined>();
  constructor(private store: LibraryStore) {}

  add(addresses: Iterable<string>) {
    for (const value of addresses) {
      const address = allowed(value);
      if (!address || this.asked.has(address) || this.asked.size >= addressLimit) continue;
      this.asked.set(
        address,
        new URL(address).hostname === onDemand ? undefined : this.fetch(address),
      );
    }
  }

  /** The library at an address the page's files named; nothing for any other. */
  serve(address: string): Promise<Library | undefined> {
    const url = allowed(address);
    if (!url || !this.asked.has(url)) return Promise.resolve(undefined);
    let library = this.asked.get(url);
    if (!library) this.asked.set(url, (library = this.fetch(url)));
    return library;
  }

  /** Lets what could not be fetched be tried again, when the person draws the page anew. */
  async retry() {
    for (const [address, library] of this.asked)
      if (library && !(await library)) this.asked.delete(address);
  }

  private async fetch(address: string) {
    const library = await this.store.get(address);
    if (!library) return undefined;
    // A redirect's target is served where the frame is sent on to.
    if (library.address !== address && !this.asked.has(library.address))
      this.asked.set(library.address, Promise.resolve(library));
    // What a module imports and a style sheet names, written in what the CDN served.
    const style = /^text\/css/i.test(library.type);
    if (style || /script/i.test(library.type))
      this.add(
        references(new TextDecoder().decode(library.bytes), style)
          .filter((name) => style || /^(\.{0,2}\/|https?:)/.test(name))
          .flatMap((name) => allowed(name, library.address) ?? []),
      );
    return library;
  }
}
