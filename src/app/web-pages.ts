import { useSyncExternalStore } from 'react';
import type { WebviewTag } from 'electron';
import { t } from '../domain/i18n';
import {
  bookmarkGoes,
  closeWebTab,
  keptWebTabs,
  webPartition,
  webTabLimit,
  type PageReader,
  type WebTab,
} from '../domain/web-pages';
import { chooseWebTabs, currentWebTabs } from './device-settings';
import { hostEvents } from './host-events';

/** What a page is doing, beside its place in the tabs. */
export interface WebPageState {
  loading: boolean;
  back: boolean;
  forward: boolean;
  /** Why the page could not be shown. */
  error: string;
  /** The agents the person lets read it, as the host has them (ADR 101). */
  readers: PageReader[];
}
const resting: WebPageState = {
  loading: false,
  back: false,
  forward: false,
  error: '',
  readers: [],
};

interface WebPagesState {
  tabs: WebTab[];
  on?: string;
  /** Pages shown since the window opened; the others wait, and load when first shown. */
  loaded: string[];
  pages: Record<string, WebPageState>;
  /** Counts the times the address field was asked for. */
  addressAsked: number;
}

/**
 * The window's web pages (ADR 100). They outlive the view that shows them: moving to a note,
 * another vault or irori mode leaves a page loaded where it was.
 */
let state: WebPagesState = { tabs: [], loaded: [], pages: {}, addressAsked: 0 };
const views = new Map<string, WebviewTag>();
const listeners = new Set<() => void>();
let restored = false;
let keeping: ReturnType<typeof setTimeout> | undefined;

function change(next: Partial<WebPagesState>) {
  const before = state;
  state = { ...state, ...next };
  if (state.on && !state.loaded.includes(state.on))
    state = { ...state, loaded: [...state.loaded, state.on] };
  for (const listener of listeners) listener();
  if (before.tabs === state.tabs) return;
  clearTimeout(keeping);
  keeping = setTimeout(() => {
    const kept = keptWebTabs(state.tabs);
    if (JSON.stringify(kept) !== JSON.stringify(currentWebTabs()))
      void chooseWebTabs(kept).catch(() => undefined);
  }, 500);
}
const watch = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const useWebPages = () => useSyncExternalStore(watch, () => state);
export const pageState = (id?: string) => (id && state.pages[id]) || resting;
const shownView = () => (state.on ? views.get(state.on) : undefined);

/** Brings back the pages this device last had open; only the one on show loads. */
export function restoreWebPages() {
  if (restored) return;
  restored = true;
  const tabs = currentWebTabs().map((tab) => ({ ...tab, id: crypto.randomUUID() }));
  if (tabs.length) change({ tabs: [...tabs, ...state.tabs], on: state.on ?? tabs[0].id });
  else if (!state.tabs.length) openWebPage();
}

/** Opens a page after the one on show; without an address, an empty one to type it in. */
export function openWebPage(url = '', background = false, bookmark?: string) {
  if (state.tabs.length >= webTabLimit) return false;
  const tab = { id: crypto.randomUUID(), url, title: '', bookmark };
  const at = state.tabs.findIndex((item) => item.id === state.on) + 1 || state.tabs.length;
  change({
    tabs: [...state.tabs.slice(0, at), tab, ...state.tabs.slice(at)],
    on: background && state.on ? state.on : tab.id,
    addressAsked: state.addressAsked + (url ? 0 : 1),
  });
  return true;
}
export function showWebPage(id: string) {
  change({ on: id });
}
export function closeWebPage(id: string) {
  const { [id]: _closed, ...pages } = state.pages;
  change({ ...closeWebTab(state.tabs, state.on, id), pages });
  if (!state.tabs.length) openWebPage();
}
/** Takes the page on show to an address, and to the bookmark it is of, if any. */
export function goTo(url: string, bookmark?: string) {
  const id = state.on;
  if (!id) return void openWebPage(url, false, bookmark);
  patchPage(id, { error: '' });
  const view = views.get(id);
  change({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, url, bookmark } : tab)) });
  // A failure is told by the page's own `did-fail-load`.
  if (view) void view.loadURL(url).catch(() => undefined);
}
/** Goes to a bookmark (ADR 119); a page that could not open is tried again. */
export function goToBookmark(url: string) {
  const { id, load } = bookmarkGoes(state.tabs, state.on, url);
  if (!id) return void openWebPage(url, false, url);
  showWebPage(id);
  if (load || pageState(id).error) goTo(url, url);
}
/** The page on show is the one this bookmark brings back from now on. */
export function bookmarkShown(url: string) {
  if (state.on) patchTab(state.on, { bookmark: url });
}
export const goBack = () => shownView()?.goBack();
export const goForward = () => shownView()?.goForward();
export function reloadPage() {
  if (state.on) patchPage(state.on, { error: '' });
  shownView()?.reload();
}
export const stopPage = () => shownView()?.stop();
/** Loads every open page again, as after signing out. */
export function reloadPages() {
  for (const view of views.values()) view.reload();
}
/** The guest that shows a page, as the host knows it; none until it is there. */
function guestId(view?: WebviewTag) {
  try {
    return view?.getWebContentsId();
  } catch {
    return undefined;
  }
}
export const shownPageId = () => guestId(shownView());

function patchPage(id: string, patch: Partial<WebPageState>) {
  if (!state.tabs.some((tab) => tab.id === id)) return;
  change({ pages: { ...state.pages, [id]: { ...resting, ...state.pages[id], ...patch } } });
}
function patchTab(id: string, patch: Partial<WebTab>) {
  const tab = state.tabs.find((item) => item.id === id);
  if (!tab || Object.entries(patch).every(([key, value]) => tab[key as keyof WebTab] === value))
    return;
  change({ tabs: state.tabs.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
}

/** Puts a page in `box` and follows it until the returned function takes it away. */
export function mountPage(id: string, url: string, box: HTMLElement) {
  const view = document.createElement('webview') as unknown as WebviewTag;
  view.setAttribute('partition', webPartition);
  // A sign-in window; the host decides which windows open (`WebPages`).
  view.setAttribute('allowpopups', '');
  view.setAttribute('src', url);
  const moved = () => patchPage(id, { back: view.canGoBack(), forward: view.canGoForward() });
  view.addEventListener('did-start-loading', () => patchPage(id, { loading: true }));
  view.addEventListener('did-stop-loading', () => {
    patchPage(id, { loading: false });
    moved();
  });
  view.addEventListener('did-navigate', (event) => {
    patchTab(id, { url: event.url, title: '' });
    patchPage(id, { error: '' });
    moved();
  });
  view.addEventListener('did-navigate-in-page', (event) => {
    if (!event.isMainFrame) return;
    patchTab(id, { url: event.url });
    moved();
  });
  view.addEventListener('page-title-updated', (event) => patchTab(id, { title: event.title }));
  view.addEventListener('did-fail-load', (event) => {
    // -3 is a load given up for another one.
    if (!event.isMainFrame || event.errorCode === -3) return;
    patchPage(id, {
      loading: false,
      error: t(
        `ページを開けませんでした（${event.errorDescription || event.errorCode}）。`,
        `Could not open the page (${event.errorDescription || event.errorCode}).`,
      ),
    });
  });
  view.addEventListener('render-process-gone', () =>
    patchPage(id, {
      loading: false,
      error: t('ページが停止しました。', 'The page stopped working.'),
    }),
  );
  box.append(view);
  views.set(id, view);
  return () => {
    if (views.get(id) === view) views.delete(id);
    view.remove();
  };
}

// What a page asks of the window: another page, or a key the window answers.
hostEvents.onEvent((event) => {
  if (event.type === 'webOpen') openWebPage(event.url, event.background);
  else if (event.type === 'webReaders') {
    for (const [id, view] of views)
      if (guestId(view) === event.page) patchPage(id, { readers: event.readers });
  } else if (event.type === 'webKey') {
    if (event.key === 'close') {
      if (state.on) closeWebPage(state.on);
    } else if (event.key === 'new') openWebPage();
    else change({ addressAsked: state.addressAsked + 1 });
  }
});
