import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { htmlPreviewPattern, previewScheme } from '../domain/viewers';

/** A page on show in a window's preview frame, and where its relative addresses resolve. */
interface Preview {
  owner: number;
  slot: string;
  token: string;
  scopeId: string;
  path: string;
  text: string;
  revision: number;
}

/** Reads a file of a vault for the window that owns a preview, wherever that vault is. */
export type PreviewRead = (owner: number, scopeId: string, path: string) => Promise<Uint8Array>;

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
};
export const previewContentType = (file: string) =>
  types[path.posix.extname(file).toLowerCase()] ?? 'application/octet-stream';

/**
 * What a preview may do: run its own scripts and styles and load files of its vault through
 * its own address, and nothing over the network. The frame's sandbox gives it an opaque
 * origin, so it reaches neither the window nor irori's bridge.
 */
export function previewPolicy(token: string) {
  const own = `${previewScheme}://${token}`;
  return [
    "default-src 'none'",
    `script-src ${own} 'unsafe-inline' 'unsafe-eval' data: blob:`,
    `style-src ${own} 'unsafe-inline' data:`,
    `img-src ${own} data: blob:`,
    `media-src ${own} data: blob:`,
    `font-src ${own} data:`,
    `connect-src ${own} data: blob:`,
    `frame-src ${own}`,
    'worker-src blob:',
    `base-uri ${own}`,
    "form-action 'none'",
  ].join('; ');
}

/**
 * Sent with each page: a click on an http(s) link is handed to the window, which opens it
 * in the browser only while the person's click is still active; the frame never leaves.
 */
const linkScript = `<script>addEventListener('click',(e)=>{const l=e.target instanceof Element&&e.target.closest('a[href]');const h=l?l.getAttribute('href')||'':'';if(/^https?:/i.test(h)){e.preventDefault();parent.postMessage({irori:'preview-link',href:h},'*');}},true);</script>`;

/** Puts the link script first in the page's head without changing its document mode. */
export function withLinkScript(html: string) {
  const at =
    html.match(/<head\b[^>]*>/i) ??
    html.match(/<html\b[^>]*>/i) ??
    html.match(/^\s*<!doctype\b[^>]*>/i);
  if (!at || at.index === undefined) return linkScript + html;
  const end = at.index + at[0].length;
  return html.slice(0, end) + linkScript + html.slice(end);
}

/** The vault path a preview address names, or undefined when it names none. */
export function previewPath(pathname: string) {
  const parts = pathname.split('/').slice(1);
  let decoded: string[];
  try {
    decoded = parts.map((part) => decodeURIComponent(part));
  } catch {
    return undefined;
  }
  if (
    !decoded.length ||
    decoded.some(
      (part) => !part || part === '.' || part === '..' || /[\\\0]/.test(part) || part.includes('/'),
    )
  )
    return undefined;
  return decoded.join('/');
}

const encodePath = (file: string) => file.split('/').map(encodeURIComponent).join('/');

/**
 * The page previews of every window (ADR 098). Each preview has an address of its own,
 * `irori-preview://<token>/<path in the vault>`, under which the page's text — the editor's,
 * saved or not — and the vault's other files are served to its frame.
 */
export class HtmlPreviews {
  private bySlot = new Map<string, Preview>();
  private byToken = new Map<string, Preview>();

  show(owner: number, scopeId: string, file: string, text: string, slot: string) {
    if (!htmlPreviewPattern.test(file) || !previewPath(`/${file}`))
      throw Error('Only a web page in a vault can be previewed');
    const key = `${owner}\0${slot}`;
    let preview = this.bySlot.get(key);
    if (preview && preview.scopeId !== scopeId) {
      this.byToken.delete(preview.token);
      preview = undefined;
    }
    if (!preview) {
      preview = {
        owner,
        slot,
        token: randomBytes(16).toString('hex'),
        scopeId,
        path: file,
        text,
        revision: 0,
      };
      this.bySlot.set(key, preview);
      this.byToken.set(preview.token, preview);
    }
    Object.assign(preview, { path: file, text, revision: preview.revision + 1 });
    return `${previewScheme}://${preview.token}/${encodePath(file)}?r=${preview.revision}`;
  }

  close(owner: number, slot: string) {
    const key = `${owner}\0${slot}`;
    const preview = this.bySlot.get(key);
    if (!preview) return;
    this.bySlot.delete(key);
    this.byToken.delete(preview.token);
  }

  /** Forgets every preview of a window that closed or loaded again. */
  forget(owner: number) {
    for (const [key, preview] of this.bySlot)
      if (preview.owner === owner) {
        this.bySlot.delete(key);
        this.byToken.delete(preview.token);
      }
  }

  async respond(address: string, read: PreviewRead): Promise<Response> {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return new Response('Not found', { status: 404 });
    }
    const preview =
      url.protocol === `${previewScheme}:` ? this.byToken.get(url.hostname) : undefined;
    const file = previewPath(url.pathname);
    if (!preview || !file) return new Response('Not found', { status: 404 });
    const headers = {
      'Content-Type': previewContentType(file),
      'Content-Security-Policy': previewPolicy(preview.token),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    const page = htmlPreviewPattern.test(file);
    if (file === preview.path) return new Response(withLinkScript(preview.text), { headers });
    try {
      const bytes = await read(preview.owner, preview.scopeId, file);
      return new Response(
        page ? withLinkScript(new TextDecoder().decode(bytes)) : (bytes as Uint8Array<ArrayBuffer>),
        { headers },
      );
    } catch {
      return new Response('Not found', { status: 404, headers });
    }
  }
}
