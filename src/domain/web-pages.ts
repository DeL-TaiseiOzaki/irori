import { z } from 'zod';
import { attachmentName } from './attachments';
import { webAddress } from './links';

/**
 * Web pages shown in the window (ADR 100): Slack, a mail service or any site, beside the
 * agents. Their sign-ins live in a session of their own, apart from irori's own page.
 */
export const webPartition = 'persist:irori-web';
/** The most pages one window keeps open. */
export const webTabLimit = 20;

/**
 * An agent the person lets read a page (ADR 101): a vault's own, named by its vault, or the
 * irori agent of one workspace. The CLI it runs on makes no difference.
 */
export const pageReader = z.object({ scopeId: z.uuid(), workspace: z.uuid().optional() }).strict();
export type PageReader = z.infer<typeof pageReader>;
export const sameReader = (a: PageReader, b: PageReader) =>
  a.scopeId === b.scopeId && a.workspace === b.workspace;

/** A page an agent may read, as `irori page` lists it. */
export const readablePage = z.object({
  id: z.number().int().positive(),
  site: z.string(),
  url: z.string(),
  title: z.string(),
});
export type ReadablePage = z.infer<typeof readablePage>;

/** The site a page is on, its origin: a permission to read the page holds while it stays there. */
export function webSite(url: string): string | undefined {
  try {
    const { origin } = new URL(url);
    return /^https?:/.test(origin) ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** What of a page the person hands to an agent. */
export const webCaptures = ['text', 'selection', 'image'] as const;
export type WebCapture = (typeof webCaptures)[number];

/** A page open in the window; `url` is empty until an address is chosen. */
export interface WebTab {
  id: string;
  url: string;
  title: string;
  /** The address of the bookmark it was opened from, or that was made of it (ADR 119). */
  bookmark?: string;
}

const address = z.string().refine((value) => !!webAddress(value));

/** A page the person goes back to by its name (ADR 119); its address tells it from the others. */
export const webBookmark = z.object({ url: address, name: z.string().trim().min(1).max(300) });
export type WebBookmark = z.infer<typeof webBookmark>;
/** The most bookmarks a device keeps. */
export const webBookmarkLimit = 100;

/** Adds a bookmark after the others, or names anew the one its address has. */
export function keepBookmark(list: WebBookmark[], bookmark: WebBookmark) {
  return list.some((item) => item.url === bookmark.url)
    ? list.map((item) => (item.url === bookmark.url ? bookmark : item))
    : [...list, bookmark];
}

/** Moves a bookmark one place among the others; at the end of them it stays. */
export function moveBookmark(list: WebBookmark[], url: string, by: -1 | 1) {
  const at = list.findIndex((item) => item.url === url);
  const other = list[at + by];
  if (at < 0 || !other) return list;
  const moved = [...list];
  moved[at + by] = list[at];
  moved[at] = other;
  return moved;
}

/**
 * Where a bookmark goes: the page to bring on show, none for a new one, and whether that
 * page then loads the bookmark's address. A page already open for it comes back as it was
 * left, on another channel of the same Slack say; pressed again there, it returns to the
 * address.
 */
export function bookmarkGoes(
  tabs: WebTab[],
  on: string | undefined,
  url: string,
): { id?: string; load: boolean } {
  const shown = tabs.find((tab) => tab.id === on);
  if (shown?.url === url) return { id: shown.id, load: false };
  if (shown && (!shown.url || shown.bookmark === url)) return { id: shown.id, load: true };
  const open =
    tabs.find((tab) => tab.url === url) ??
    tabs.find((tab) => tab.bookmark === url && webSite(tab.url) === webSite(url));
  if (open) return { id: open.id, load: false };
  return shown && tabs.length >= webTabLimit ? { id: shown.id, load: true } : { load: true };
}

/** A page as the device keeps it, to open again after a restart. */
export const keptWebTab = z
  .object({ url: address, title: z.string().max(300), bookmark: address.optional() })
  .strict();
export type KeptWebTab = z.infer<typeof keptWebTab>;

/** The pages worth keeping: those with an address short enough to be one, not a sign-in's long hop. */
export function keptWebTabs(tabs: WebTab[]): KeptWebTab[] {
  return tabs
    .filter((tab) => webAddress(tab.url))
    .slice(0, webTabLimit)
    .map((tab) => ({
      url: tab.url,
      title: tab.title.slice(0, 300),
      ...(tab.bookmark && { bookmark: tab.bookmark }),
    }));
}

/**
 * Where a page may go. A sign-in's address can be longer than a link irori would open
 * (`webAddress`), so only its scheme is asked about; `blob:` is a page's own document.
 */
export function isWebPage(url: string) {
  if (url === 'about:blank') return true;
  try {
    const { protocol, origin } = new URL(url);
    return (
      protocol === 'http:' ||
      protocol === 'https:' ||
      (protocol === 'blob:' && /^https?:/.test(origin))
    );
  } catch {
    return false;
  }
}

const local = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;

/**
 * What the address field opens: a web address as typed, a host without its scheme, or a
 * search for anything else. A scheme that is not the web's is searched for, never opened.
 */
export function webDestination(typed: string): string | undefined {
  const text = typed.trim();
  if (!text) return undefined;
  if (/^https?:\/\//i.test(text)) {
    const address = webAddress(text);
    if (address) return address.href;
  } else if (!/\s/.test(text)) {
    const [, host] = /^(\[[^\]]+\]|[^/:?#@]+)(?::\d{1,5})?(?:[/?#].*)?$/.exec(text) ?? [];
    if (host && (local.test(host) || /^[^.]+(\.[^.]+)+$/.test(host))) {
      const address = webAddress(`${local.test(host) ? 'http' : 'https'}://${text}`);
      if (address) return address.href;
    }
  }
  return `https://www.google.com/search?q=${encodeURIComponent(text.slice(0, 1000))}`;
}

/** What a page is called on its tab: its title, or the site before it has one. */
export function webTabName(tab: Pick<WebTab, 'url' | 'title'>) {
  if (tab.title) return tab.title;
  try {
    return new URL(tab.url).host;
  } catch {
    return '';
  }
}

/** Closes a page. When it was on show, the one after it comes on show, or the one before it. */
export function closeWebTab(tabs: WebTab[], on: string | undefined, id: string) {
  const at = tabs.findIndex((tab) => tab.id === id);
  if (at < 0) return { tabs, on };
  const left = tabs.filter((tab) => tab.id !== id);
  return { tabs: left, on: on === id ? (left[at] ?? left[at - 1])?.id : on };
}

/** The file a captured page becomes, named after its title. */
export function webFileName(title: string, url: string, extension: 'md' | 'png') {
  const name = webTabName({ url, title: title.replace(/\s+/g, ' ').trim() }) || 'web page';
  return attachmentName(`${name.replace(/[\\/]/g, ' ').slice(0, 80).trim()}.${extension}`);
}

/** A key pressed in a page that irori answers, so that it never reloads or closes the window. */
export type WebKey =
  'reload' | 'close' | 'new' | 'address' | 'back' | 'forward' | 'zoomIn' | 'zoomOut' | 'zoomReset';
export function webKey(
  input: {
    type: string;
    key: string;
    control: boolean;
    meta: boolean;
    alt: boolean;
    shift: boolean;
  },
  mac: boolean,
): WebKey | undefined {
  if (input.type !== 'keyDown') return undefined;
  const key = input.key.toLowerCase();
  if (key === 'f5') return 'reload';
  const mod = mac ? input.meta && !input.control : input.control && !input.meta;
  if (!mac && input.alt && !input.control && !input.meta && !input.shift)
    return key === 'arrowleft' ? 'back' : key === 'arrowright' ? 'forward' : undefined;
  if (!mod || input.alt) return undefined;
  // The menu's reload also answers with Shift held.
  if (key === 'r') return 'reload';
  if (key === '+' || key === '=') return 'zoomIn';
  if (key === '-') return 'zoomOut';
  if (key === '0') return 'zoomReset';
  if (input.shift) return undefined;
  if (key === 'w') return 'close';
  if (key === 't') return 'new';
  if (key === 'l') return 'address';
  if (mac && key === '[') return 'back';
  if (mac && key === ']') return 'forward';
  return undefined;
}
