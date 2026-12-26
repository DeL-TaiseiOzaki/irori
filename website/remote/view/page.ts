import { PageFiles, type PageFile } from './page-files';
import { pagePolicy } from './page-policy';

/*
 * The frame a page of a vault runs in (ADR 111). It is sandboxed without an origin, its
 * policy gives it no network, and the page that holds it refuses to let it leave. This runs
 * first: it takes the page with its files, puts it together and writes it in its own place.
 */

const up = parent;
const post = (message: unknown) => up.postMessage(message, '*');

/** Storage that lasts while the page is shown: a frame without an origin has none. */
function lendStorage() {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      void window[name];
      continue;
    } catch {
      // Refused, as expected.
    }
    const kept = new Map<string, string>();
    const api: Record<string, unknown> = {
      getItem: (key: string) => kept.get(String(key)) ?? null,
      setItem: (key: string, value: string) => void kept.set(String(key), String(value)),
      removeItem: (key: string) => void kept.delete(String(key)),
      clear: () => kept.clear(),
      key: (at: number) => [...kept.keys()][at] ?? null,
    };
    Object.defineProperty(window, name, {
      configurable: true,
      value: new Proxy(api, {
        get: (target, key) =>
          key === 'length'
            ? kept.size
            : key in target
              ? target[String(key)]
              : kept.get(String(key)),
        set: (_, key, value) => (kept.set(String(key), String(value)), true),
        deleteProperty: (_, key) => (kept.delete(String(key)), true),
        has: (target, key) => key in target || kept.has(String(key)),
      }),
    });
  }
}

/** What the page's scripts ask for while it runs is answered from what came with it. */
function serve(files: PageFiles, base: string) {
  const ask = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const found = files.find(input instanceof Request ? input.url : String(input), base);
    if (!found) return ask(input, init);
    return new Response(found.file.bytes, {
      headers: { 'content-type': found.file.type ?? 'application/octet-stream' },
    });
  };
  const own = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...own,
    set(value: string) {
      own.set!.call(this, files.source(String(value), base) ?? value);
    },
  });
  const media = 'img[src], source[src], video[src], audio[src]';
  const mend = (element: Element) => {
    const value = element.getAttribute('src')!;
    if (/^(?:blob|data):/i.test(value)) return;
    const made = files.source(value, base);
    if (made) element.setAttribute('src', made);
  };
  new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      if (target instanceof Element && target.matches(media)) mend(target);
      for (const node of addedNodes)
        if (node instanceof Element) {
          if (node.matches(media)) mend(node);
          node.querySelectorAll(media).forEach(mend);
        }
    }
  }).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['src'],
  });
}

function show(path: string, received: PageFile[]) {
  const files = new PageFiles(received, (bytes, type) =>
    URL.createObjectURL(new Blob([bytes], { type })),
  );
  const base = `vault://vault/${path.split('/').map(encodeURIComponent).join('/')}`;
  const html = files.open(path);
  const text = new TextDecoder();
  const turns = received.some(
    (file) =>
      (file.name === path || /javascript/.test(file.type ?? '')) &&
      /ArrowRight|PageDown|keyCode\s*={2,3}\s*39/.test(text.decode(file.bytes)),
  );
  // Written into this document, so the policy it has stays; it is said again for the page.
  document.open();
  lendStorage();
  // The one way out a policy may not close.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection'])
    Reflect.deleteProperty(window, name);
  serve(files, base);
  addEventListener('click', (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const link = event.target.closest('a[href], area[href]');
    const href = link?.getAttribute('href') ?? '';
    if (!link || href.startsWith('#') || /^javascript:/i.test(href)) return;
    // Nothing else is here to go to.
    event.preventDefault();
    if (/^https?:/i.test(href)) post({ irori: 'page-link', url: href });
  });
  addEventListener('message', (event) => {
    if (event.source !== up) return;
    const data = event.data as { irori?: string; key?: string } | undefined;
    if (data?.irori !== 'page-key' || !data.key) return;
    const code = data.key === 'ArrowRight' ? 39 : 37;
    for (const type of ['keydown', 'keyup'])
      (document.activeElement ?? document.body ?? document).dispatchEvent(
        new KeyboardEvent(type, {
          key: data.key,
          code: data.key,
          keyCode: code,
          which: code,
          bubbles: true,
          cancelable: true,
        } as KeyboardEventInit),
      );
  });
  const size = () => {
    const viewport = document.querySelector('meta[name="viewport" i]')?.getAttribute('content');
    post({
      irori: 'page-size',
      fits: /width\s*=\s*device-width/i.test(viewport ?? ''),
      at: innerWidth,
      width: (document.scrollingElement ?? document.documentElement).scrollWidth,
      turns,
    });
  };
  addEventListener('DOMContentLoaded', size);
  addEventListener('load', () => {
    size();
    setTimeout(size, 1000);
  });
  const policy = `<meta http-equiv="Content-Security-Policy" content="${pagePolicy}">`;
  document.write(html.replace(/<head[^>]*>/i, (head) => head + policy));
  document.close();
}

addEventListener('message', function take(event) {
  const data = event.data as { irori?: string; path: string; files: PageFile[] } | undefined;
  if (event.source !== up || data?.irori !== 'page-open') return;
  removeEventListener('message', take);
  show(data.path, data.files);
});
post({ irori: 'page-ready' });
