import type { BrowserWindow, Session, WebContents, WebPreferences } from 'electron';
import { z } from 'zod';
import { webPageText } from '../../prompts';
import type { HostEvent } from '../domain/types';
import { t } from '../domain/i18n';
import { isWebPage, webFileName, webKey, webPartition, type WebCapture } from '../domain/web-pages';

/** The longest text taken from a page, in characters. */
const textLimit = 2_000_000;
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
const reading = (part: 'text' | 'selection') => `(() => {
  const text = ${part === 'selection' ? 'String(getSelection() ?? "")' : 'document.body?.innerText ?? ""'};
  return {
    url: location.href.slice(0, 65536),
    title: document.title.slice(0, 300),
    text: text.slice(0, ${textLimit}),
    cut: text.length > ${textLimit},
  };
})()`;

/**
 * The web pages shown in irori's windows (ADR 100). Each is a guest of its window in a
 * session of its own: a sandboxed process without irori's bridge, which goes only to web
 * addresses. irori reads one only when the person hands it to an agent.
 */
export class WebPages {
  private pages = new WeakMap<BrowserWindow, Set<WebContents>>();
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
    window.webContents.on('will-attach-webview', (event, preferences, params) => {
      if (!admitPage(preferences, params)) event.preventDefault();
    });
    window.webContents.on('did-attach-webview', (_event, page) => {
      open.add(page);
      page.once('destroyed', () => open.delete(page));
      this.contain(page, window);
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

  /** A page, or a window a page opened, stays on the web and opens others only as irori does. */
  private contain(page: WebContents, window: BrowserWindow) {
    let popups = 0;
    page.on('will-navigate', (event) => {
      if (!isWebPage(event.url)) event.preventDefault();
    });
    page.setWindowOpenHandler(({ url, disposition }) => {
      if (!isWebPage(url)) return { action: 'deny' };
      // A sign-in opens a window of its own and answers the page that opened it.
      if (disposition === 'new-window') {
        if (popups >= popupLimit) return { action: 'deny' };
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
      popups++;
      popup.once('closed', () => popups--);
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
      this.contain(popup.webContents, window);
    });
  }

  private page(window: BrowserWindow, id: number) {
    const page = [...(this.pages.get(window) ?? [])].find(
      (item) => !item.isDestroyed() && item.id === id,
    );
    if (!page) throw Error(t('ページが開いていません。', 'The page is not open.'));
    return page;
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
    let timer: NodeJS.Timeout | undefined;
    const read = answer.parse(
      await Promise.race([
        page.executeJavaScriptInIsolatedWorld(readWorld, [{ code: reading(part) }]),
        new Promise((_resolve, reject) => {
          timer = setTimeout(
            () => reject(Error(t('ページが応答しません。', 'The page does not answer.'))),
            readLimit,
          );
        }),
      ]).finally(() => clearTimeout(timer)),
    );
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
    await this.session.clearStorageData();
    await this.session.clearCache();
    await this.session.clearAuthCache();
  }
}
