import type { BrowserWindow, Session, WebContents, WebPreferences } from 'electron';
import { z } from 'zod';
import { pageRefused, webPageText } from '../../prompts';
import type { AgentPages } from '../agents/web-pages';
import type { HostEvent } from '../domain/types';
import { t } from '../domain/i18n';
import {
  isWebPage,
  sameReader,
  webFileName,
  webKey,
  webPartition,
  webSite,
  type PageReader,
  type ReadablePage,
  type WebCapture,
} from '../domain/web-pages';

/** The longest text taken from a page for a file, in characters. */
const textLimit = 2_000_000;
/** The longest text of a page an agent's command prints, as `irori read` does of a file. */
const printLimit = 400_000;
/** How long a page may take to answer; a page whose script never rests does not hold irori. */
const readLimit = 10_000;
/** The sign-in windows one irori window may have open at once. */
const popupLimit = 3;
/** Apart from the page's own world and Electron's (999): its scripts cannot change what is read. */
const readWorld = 1100;

/** The browser a page is told of: Chromium as it is, without irori's and Electron's names. */
export function browserAgent(agent: string) {
  return agent.replace(/(like Gecko\)) .*?(?=Chrome\/)/, '$1 ').replace(/ Electron\/\S+/, '');
}

/** What every page runs with, whatever the element that made it asked for. */
const contained = {
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
  enableBlinkFeatures: '',
  webviewTag: false,
} satisfies WebPreferences;

/**
 * Whether a `<webview>` may be made, and made contained: only one of irori's web pages, in
 * their session, without a preload.
 */
export function admitPage(preferences: WebPreferences, params: Record<string, unknown>) {
  if (params.partition !== webPartition || !isWebPage(String(params.src ?? ''))) return false;
  delete preferences.preload;
  Object.assign(preferences, contained, { partition: webPartition });
  return true;
}

/** What a page may ask the device for: to put what the person copies on the clipboard. */
const granted = new Set(['clipboard-sanitized-write']);

const answer = z.object({
  url: z.string().max(65_536),
  title: z.string(),
  text: z.string(),
  cut: z.boolean(),
});
const reading = (part: 'text' | 'selection', limit: number) => `(() => {
  const text = ${part === 'selection' ? 'String(getSelection() ?? "")' : 'document.body?.innerText ?? ""'};
  return {
    url: location.href.slice(0, 65536),
    title: document.title.slice(0, 300),
    text: text.slice(0, ${limit}),
    cut: text.length > ${limit},
  };
})()`;

/**
 * The web pages shown in irori's windows (ADR 100). Each is a guest of its window in a
 * session of its own: a sandboxed process without irori's bridge, which goes only to web
 * addresses. irori reads one only when the person hands it to an agent, or when an agent
 * they let read it asks (ADR 101).
 */
export class WebPages implements AgentPages {
  private pages = new WeakMap<BrowserWindow, Set<WebContents>>();
  /**
   * The pages agents may read, each with the site it holds for. Kept in memory alone: it
   * ends when the page leaves the site or closes, on signing out, and with irori.
   */
  private allowed = new Map<
    WebContents,
    { window: BrowserWindow; site: string; readers: PageReader[] }
  >();
  constructor(
    private session: Session,
    private emit: (event: HostEvent, window: BrowserWindow) => void,
    private mac = process.platform === 'darwin',
  ) {
    session.setUserAgent(browserAgent(session.getUserAgent()));
    // A camera, a location, a notification or another application's link is refused.
    session.setPermissionRequestHandler((_page, permission, callback) =>
      callback(granted.has(permission)),
    );
    session.setPermissionCheckHandler((_page, permission) => granted.has(permission));
  }

  /** Lets a window show pages. */
  serve(window: BrowserWindow) {
    const open = new Set<WebContents>();
    this.pages.set(window, open);
    const popups = new Set<BrowserWindow>();
    window.webContents.on('will-attach-webview', (event, preferences, params) => {
      if (!admitPage(preferences, params)) event.preventDefault();
    });
    window.webContents.on('did-attach-webview', (_event, page) => {
      open.add(page);
      page.once('destroyed', () => {
        open.delete(page);
        this.allowed.delete(page);
      });
      // Of the page itself, not a frame in it.
      page.on('did-navigate', (_event, url) => {
        const allowed = this.allowed.get(page);
        if (allowed && webSite(url) !== allowed.site) this.setReaders(page, window, []);
      });
      this.contain(page, window, popups);
      page.on('before-input-event', (event, input) => {
        const key = webKey(input, this.mac);
        if (!key) return;
        event.preventDefault();
        if (key === 'reload') page.reload();
        else if (key === 'back') page.navigationHistory.goBack();
        else if (key === 'forward') page.navigationHistory.goForward();
        else if (key === 'zoomIn') page.setZoomLevel(Math.min(page.getZoomLevel() + 0.5, 5));
        else if (key === 'zoomOut') page.setZoomLevel(Math.max(page.getZoomLevel() - 0.5, -3));
        else if (key === 'zoomReset') page.setZoomLevel(0);
        else {
          // The key is the window's from here: its address field or the next page.
          if (key !== 'close') window.webContents.focus();
          this.emit({ type: 'webKey', key }, window);
        }
      });
    });
  }

  /**
   * A page, or a window a page opened, stays on the web and opens others only as irori does.
   * `popups` are the sign-in windows open from any page of the window.
   */
  private contain(page: WebContents, window: BrowserWindow, popups: Set<BrowserWindow>) {
    page.on('will-navigate', (event) => {
      if (!isWebPage(event.url)) event.preventDefault();
    });
    page.setWindowOpenHandler(({ url, disposition }) => {
      if (!isWebPage(url)) return { action: 'deny' };
      // A sign-in opens a window of its own and answers the page that opened it.
      if (disposition === 'new-window') {
        if (popups.size >= popupLimit) return { action: 'deny' };
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: window,
            autoHideMenuBar: true,
            webPreferences: { ...contained, partition: webPartition },
          },
        };
      }
      if (url !== 'about:blank')
        this.emit({ type: 'webOpen', url, background: disposition === 'background-tab' }, window);
      return { action: 'deny' };
    });
    page.on('did-create-window', (popup) => {
      popups.add(popup);
      popup.once('closed', () => popups.delete(popup));
      if (!this.mac) popup.removeMenu();
      // The window has no address field, so its title is the site it is on, never the page's words.
      const named = () => {
        if (popup.isDestroyed()) return;
        const url = popup.webContents.getURL();
        popup.setTitle(url && url !== 'about:blank' ? new URL(url).origin : 'irori');
      };
      popup.on('page-title-updated', (event) => event.preventDefault());
      popup.webContents.on('did-navigate', named);
      named();
      this.contain(popup.webContents, window, popups);
    });
  }

  private page(window: BrowserWindow, id: number) {
    const page = [...(this.pages.get(window) ?? [])].find(
      (item) => !item.isDestroyed() && item.id === id,
    );
    if (!page) throw Error(t('ページが開いていません。', 'The page is not open.'));
    return page;
  }

  /** What a page says; nothing when it does not answer in time. */
  private async said(page: WebContents, part: 'text' | 'selection', limit: number) {
    let timer: NodeJS.Timeout | undefined;
    const said = await Promise.race([
      page.executeJavaScriptInIsolatedWorld(readWorld, [{ code: reading(part, limit) }]),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), readLimit);
      }),
    ]).finally(() => clearTimeout(timer));
    return said === undefined ? undefined : answer.parse(said);
  }

  private setReaders(page: WebContents, window: BrowserWindow, readers: PageReader[]) {
    const site = webSite(page.getURL());
    if (readers.length && site) this.allowed.set(page, { window, site, readers });
    else this.allowed.delete(page);
    this.emit({ type: 'webReaders', page: page.id, readers }, window);
  }

  /** Lets an agent read a page of the window while the page stays on its site, or takes it back. */
  allow(window: BrowserWindow, id: number, reader: PageReader, on: boolean) {
    const page = this.page(window, id);
    const site = webSite(page.getURL());
    if (on && !site) throw Error(t('このページは許可できません。', 'This page cannot be allowed.'));
    const before = this.allowed.get(page);
    const others = (before?.site === site ? before!.readers : []).filter(
      (item) => !sameReader(item, reader),
    );
    this.setReaders(page, window, on ? [...others, reader] : others);
  }

  private readable(page: WebContents, reader: PageReader) {
    const allowed = this.allowed.get(page);
    return (
      !!allowed && !page.isDestroyed() && allowed.readers.some((item) => sameReader(item, reader))
    );
  }

  /** The pages of every window an agent may read. */
  async list(reader: PageReader): Promise<ReadablePage[]> {
    return [...this.allowed]
      .filter(([page]) => this.readable(page, reader))
      .map(([page, { site }]) => ({
        id: page.id,
        site,
        url: page.getURL().slice(0, 2048),
        title: page.getTitle().slice(0, 300),
      }));
  }

  /** The text of a page an agent may read, as words for it. */
  async read(reader: PageReader, id: number): Promise<string> {
    const page = [...this.allowed.keys()].find(
      (item) => this.readable(item, reader) && item.id === id,
    );
    if (!page) throw Error(pageRefused.notAllowed);
    const { site } = this.allowed.get(page)!;
    const said = await this.said(page, 'text', printLimit).catch(() => undefined);
    // Meanwhile the person may have taken it back, and the page may have gone elsewhere.
    if (!this.readable(page, reader) || (said && webSite(said.url) !== site))
      throw Error(pageRefused.notAllowed);
    if (!said) throw Error(pageRefused.noAnswer);
    if (!said.text.trim()) throw Error(pageRefused.noText);
    return webPageText({ ...said, at: new Date(), selection: false });
  }

  /** A page of the window as a file to attach: its text, what is selected on it, or its picture. */
  async capture(
    window: BrowserWindow,
    id: number,
    part: WebCapture,
  ): Promise<{ name: string; bytes: Uint8Array }> {
    const page = this.page(window, id);
    if (part === 'image') {
      const image = await page.capturePage();
      if (image.isEmpty())
        throw Error(t('ページを撮影できませんでした。', 'Could not take a picture of the page.'));
      return {
        name: webFileName(page.getTitle(), page.getURL(), 'png'),
        bytes: new Uint8Array(image.toPNG()),
      };
    }
    const read = await this.said(page, part, textLimit);
    if (!read) throw Error(t('ページが応答しません。', 'The page does not answer.'));
    if (!read.text.trim())
      throw Error(
        part === 'selection'
          ? t('ページで文字が選択されていません。', 'No text is selected on the page.')
          : t(
              'このページから文字を読み取れません。スクリーンショットで渡してください。',
              'No text can be read from this page. Hand over a screenshot instead.',
            ),
      );
    const text = webPageText({ ...read, at: new Date(), selection: part === 'selection' });
    return {
      name: webFileName(read.title, read.url, 'md'),
      bytes: new TextEncoder().encode(text),
    };
  }

  /** Signs out of every site: cookies, storage and caches of the pages' session go. */
  async clear() {
    for (const [page, { window }] of [...this.allowed]) this.setReaders(page, window, []);
    await this.session.clearStorageData();
    await this.session.clearCache();
    await this.session.clearAuthCache();
  }
}
