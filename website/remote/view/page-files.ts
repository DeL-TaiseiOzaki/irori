/*
 * A page of a vault put together for a frame without a network (ADR 111): each file and
 * library it names is replaced by the bytes that came with it.
 */

export interface PageFile {
  /** A path in the vault, or a library's `https:` address. */
  name: string;
  type?: string;
  /** Where a library was sent on to. */
  at?: string;
  bytes: Uint8Array<ArrayBuffer>;
}

const own = 'vault://vault/';
const addressOf = (name: string) =>
  /^https:/.test(name) ? name : own + name.split('/').map(encodeURIComponent).join('/');

/** Bytes as an address any frame can load. */
function dataAddress(bytes: Uint8Array | string, type: string) {
  const raw = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  let text = '';
  for (let at = 0; at < raw.length; at += 0x8000)
    text += String.fromCharCode(...raw.subarray(at, at + 0x8000));
  return `data:${type.replace(/\s/g, '')};base64,${btoa(text)}`;
}

const imports = /(\bfrom\s{0,64}|\bimport\s{0,64}(?:\(\s{0,64})?)(["'])([^"'\n]{1,2048})\2/g;
const styleUrls = /url\(\s*(["']?)([^"'()\s]{1,2048})\1\s*\)/g;
const styleImports = /(@import\s+)(["'])([^"']{1,2048})\2/g;

export class PageFiles {
  private files = new Map<string, PageFile>();
  private made = new Map<string, string>();
  private making = new Set<string>();
  /** What modules import, by the names their sources are given here. */
  private modules = new Map<string, string>();
  constructor(
    private all: PageFile[],
    /** The address of bytes this page can load. */
    private put: (bytes: Uint8Array<ArrayBuffer> | string, type: string) => string,
    /** How many pages this one stands in. */
    private depth = 0,
  ) {
    for (const file of all) this.files.set(addressOf(file.name), file);
  }

  /** The address and file `value` means where it is written; undefined for one not here. */
  find(value: string, base: string) {
    let url: URL;
    try {
      url = new URL(value, base);
    } catch {
      return undefined;
    }
    const hash = url.hash;
    url.hash = '';
    if (url.protocol === 'http:') url.protocol = 'https:';
    let file = this.files.get(url.href);
    if (!file && url.protocol === 'vault:') {
      url.search = '';
      file = this.files.get(url.href);
    }
    return file && { address: url.href, file, hash };
  }

  /** Where the page finds what `value` means; undefined for what did not come with it. */
  source(value: string, base: string, as?: 'page' | 'module'): string | undefined {
    const found = this.find(value, base);
    if (!found) return undefined;
    const { address, file, hash } = found;
    const key = `${as ?? ''}\0${address}`;
    const known = this.made.get(key);
    if (known) return known + hash;
    // A style sheet or a page that names itself, however far round.
    if (this.making.has(key)) return undefined;
    this.making.add(key);
    const text = () => new TextDecoder().decode(file.bytes);
    const base2 = file.at ?? address;
    const type = file.type ?? 'application/octet-stream';
    const made =
      as === 'page'
        ? this.inner(text(), base2)
        : as === 'module'
          ? this.put(this.module(text(), base2), 'text/javascript;charset=utf-8')
          : /^text\/css/i.test(type)
            ? this.put(this.style(text(), base2), 'text/css;charset=utf-8')
            : this.put(file.bytes, type);
    this.making.delete(key);
    this.made.set(key, made);
    return made + hash;
  }

  /** A page in a frame of this one. It has no origin in common, so its files are in its words. */
  private inner(html: string, base: string) {
    if (this.depth >= 2) return 'about:blank';
    const files = new PageFiles(this.all, dataAddress, this.depth + 1);
    return dataAddress(files.page(html, base), 'text/html;charset=utf-8');
  }

  style(text: string, base: string) {
    return text
      .replace(styleImports, (whole, start: string, _, value: string) => {
        const made = this.source(value, base);
        return made ? `${start}"${made}"` : whole;
      })
      .replace(styleUrls, (whole, _, value: string) => {
        const made = /^(?:data:|blob:|#)/i.test(value) ? undefined : this.source(value, base);
        return made ? `url("${made}")` : whole;
      });
  }

  /** Imports of what is here are named, and the import map says where each is. */
  private module(text: string, base: string) {
    return text.replace(imports, (whole, start: string, quote: string, value: string) => {
      if (!/^(?:\.{0,2}\/|https?:)/.test(value)) return whole;
      const name = this.named(value, base);
      return name ? start + quote + name + quote : whole;
    });
  }
  private named(value: string, base: string) {
    const found = this.find(value, base);
    if (!found) return undefined;
    const name = `irori-module:${encodeURIComponent(found.address)}`;
    if (!this.modules.has(name)) {
      // Named before it is made, so modules may import each other.
      this.modules.set(name, '');
      this.modules.set(name, this.source(value, base, 'module') ?? '');
    }
    return name;
  }

  /** A page's HTML with what it loads in place. */
  page(html: string, base: string): string {
    const page = new DOMParser().parseFromString(html, 'text/html');
    const each = (selector: string, change: (element: Element) => void) =>
      page.querySelectorAll(selector).forEach(change);
    // The frame has the one policy, and goes nowhere by itself.
    each('meta[http-equiv]', (meta) => {
      if (/^(content-security-policy|refresh)$/i.test(meta.getAttribute('http-equiv')!.trim()))
        meta.remove();
    });
    each('base', (element) => element.remove());
    each('[integrity]', (element) => element.removeAttribute('integrity'));
    each('[crossorigin]', (element) => element.removeAttribute('crossorigin'));
    const replace = (selector: string, name: string, as?: 'page' | 'module') =>
      each(selector, (element) => {
        const made = this.source(element.getAttribute(name)!, base, as);
        if (made) element.setAttribute(name, made);
      });
    replace('script[type="module"][src]', 'src', 'module');
    replace('script[src]:not([type="module"])', 'src');
    each('link[href]', (element) => {
      const rel = (element.getAttribute('rel') ?? '').toLowerCase();
      if (/preload|prefetch|preconnect/.test(rel)) return element.remove();
      const made = this.source(element.getAttribute('href')!, base);
      if (made) element.setAttribute('href', made);
    });
    replace('img[src], source[src], video[src], audio[src], input[src]', 'src');
    replace('video[poster]', 'poster');
    replace('image[href]', 'href');
    replace('iframe[src], frame[src]', 'src', 'page');
    each('[srcset]', (element) =>
      element.setAttribute(
        'srcset',
        element.getAttribute('srcset')!.replace(/(^|,\s*)([^\s,]+)/g, (whole, start, value) => {
          const made = this.source(value, base);
          return made ? start + made : whole;
        }),
      ),
    );
    each('style', (element) => (element.textContent = this.style(element.textContent!, base)));
    each('[style*="url("]', (element) =>
      element.setAttribute('style', this.style(element.getAttribute('style')!, base)),
    );
    each('script[type="module"]:not([src])', (element) => {
      element.textContent = this.module(element.textContent!, base);
    });
    this.map(page, base);
    return `${page.doctype ? '<!doctype html>\n' : ''}${page.documentElement.outerHTML}`;
  }

  /** The page's import map, with where its names and those given here are. */
  private map(page: Document, base: string) {
    const written = page.querySelector('script[type="importmap"]');
    let map: { imports?: Record<string, string>; scopes?: unknown } = {};
    try {
      map = JSON.parse(written?.textContent ?? '{}') ?? {};
    } catch {
      // A map the browser could not read either.
    }
    const found: Record<string, string> = {};
    for (const [name, target] of Object.entries(map.imports ?? {})) {
      if (typeof target !== 'string') continue;
      found[name] = this.source(target, base, 'module') ?? target;
      if (!name.endsWith('/')) continue;
      // Each file under a mapped folder is named by itself: no folder is anywhere here.
      let folder: string;
      try {
        folder = new URL(target, base).href;
      } catch {
        continue;
      }
      for (const address of this.files.keys())
        if (address.startsWith(folder))
          found[name + address.slice(folder.length)] = this.source(address, base, 'module')!;
    }
    // Read last: making the modules above names more of them.
    for (const [name, address] of this.modules) if (address) found[name] = address;
    if (!Object.keys(found).length) return;
    const element = written ?? page.createElement('script');
    element.setAttribute('type', 'importmap');
    element.textContent = JSON.stringify({ imports: found }).replaceAll('<', '\\u003c');
    page.head.prepend(element);
  }

  /** The page itself, by its path in the vault. */
  open(path: string) {
    const address = addressOf(path);
    return this.page(new TextDecoder().decode(this.files.get(address)!.bytes), address);
  }
}
