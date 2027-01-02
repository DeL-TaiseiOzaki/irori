import { useSyncExternalStore } from 'react';
import { hostEvents } from './host-events';
import type { DeviceSettings } from '../domain/types';
import { defaultDeviceSettings, mergeDeviceSettings } from '../domain/settings';
import { setLanguage } from '../domain/i18n';
import type { SkillAudience } from '../domain/skills';
import type { KeptLanes } from '../domain/lanes';
import {
  windowItems,
  windowItemsShown,
  type WindowItemChoices,
  type WindowItems,
} from '../domain/window-items';

const host = window.irori;

/**
 * The renderer is loaded from a file URL, where the browser keeps no storage
 * between sessions. Preferences therefore live in the host's device record, and
 * this module holds the copy the running window reads from.
 */
let current: DeviceSettings = defaultDeviceSettings();
// What the device record last said, and the choices on their way to it. The window reads
// the record with those choices laid over it, so a choice holds from the moment it is made
// rather than from when the write is done, and an earlier write's answer cannot take back
// a later choice.
let stored = current;
const listeners = new Set<() => void>();
export function onDeviceSettingsChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDeviceSettings() {
  return useSyncExternalStore(onDeviceSettingsChange, () => current);
}

// Events carry the committed record in host write order. A slower IPC reply
// or startup read must not replace a newer notification.
let received = 0;
export function watchDeviceSettings() {
  return hostEvents.onEvent((event) => {
    if (event.type !== 'deviceSettings') return;
    received++;
    if (event.panelsReset) {
      clearTimeout(write);
      unsentLayouts = {};
    }
    stored = event.settings;
    refresh();
  });
}
const unsaved = new Set<Partial<DeviceSettings>>();
let unsentLayouts: Record<string, string> = {};
function shown() {
  const chosen = [...unsaved].reduce(mergeDeviceSettings, stored);
  return mergeDeviceSettings(chosen, { layouts: unsentLayouts });
}

// What the window shows of its optional controls (ADR 059). One object per
// state, replaced only when an item changes, so a reader re-renders only then.
let shownItems: WindowItems = windowItemsShown(current.windowItems);
const itemListeners = new Set<() => void>();
function applyWindowItems(settings: DeviceSettings = current) {
  const next = windowItemsShown(settings.windowItems);
  if (windowItems.every((item) => next[item] === shownItems[item])) return;
  shownItems = next;
  for (const listener of itemListeners) listener();
}

// Whether the file lists show hidden files, read by every tree; its readers re-render
// only when it changes.
let shownHiddenFiles = current.hiddenFiles;
const hiddenFilesListeners = new Set<() => void>();
function applyHiddenFiles(settings: DeviceSettings = current) {
  if (settings.hiddenFiles === shownHiddenFiles) return;
  shownHiddenFiles = settings.hiddenFiles;
  for (const listener of hiddenFilesListeners) listener();
}

/**
 * Writes a choice to the device record. It is read at once, undone if the record
 * refuses it, and kept as the record keeps it; one the window shows is applied each time.
 */
async function save(patch: Partial<DeviceSettings>) {
  unsaved.add(patch);
  refresh();
  const before = received;
  try {
    const saved = await host.saveDeviceSettings(patch);
    if (before === received) stored = saved;
  } finally {
    unsaved.delete(patch);
    refresh();
  }
  return current;
}

function refresh() {
  const previous = current;
  current = shown();
  if (previous.theme !== current.theme) applyTheme();
  if (previous.language !== current.language) applyLanguage();
  if (previous.markdownFont !== current.markdownFont) applyMarkdownFont();
  if (previous.pageMargins !== current.pageMargins) applyPageMargins();
  if (previous.textSize !== current.textSize || previous.lineSpacing !== current.lineSpacing)
    applyText();
  applyWindowItems();
  applyHiddenFiles();
  for (const listener of listeners) listener();
}

export async function loadDeviceSettings() {
  try {
    return await reloadDeviceSettings();
  } catch {
    // Defaults are a working application; a broken read must not block startup.
    return current;
  }
}

/** Each optional control of the window, shown or not: the person's choice or its default. */
export function currentWindowItems() {
  return shownItems;
}

export function onWindowItemsChange(listener: () => void) {
  itemListeners.add(listener);
  return () => {
    itemListeners.delete(listener);
  };
}

/** Puts items on the window or takes them off; the others keep their choice. */
export function chooseWindowItems(choices: WindowItemChoices) {
  return save({ windowItems: choices });
}

export function currentTheme() {
  return current.theme;
}

export function currentLanguageChoice() {
  return current.language;
}

/** Sets the interface language and the document's, which screen readers use. */
export function applyLanguage(language: DeviceSettings['language'] = current.language) {
  document.documentElement.lang = language;
  setLanguage(language);
}

export function chooseLanguage(language: DeviceSettings['language']) {
  return save({ language });
}

export function currentMarkdownFont() {
  return current.markdownFont;
}

export function currentEditorAssistance() {
  return current.editorAssistance;
}

export function chooseEditorAssistance(editorAssistance: boolean) {
  return save({ editorAssistance });
}

/** Whether the file lists show files and folders whose names begin with a dot. */
export function currentHiddenFiles() {
  return shownHiddenFiles;
}

export function onHiddenFilesChange(listener: () => void) {
  hiddenFilesListeners.add(listener);
  return () => {
    hiddenFilesListeners.delete(listener);
  };
}

export function chooseHiddenFiles(hiddenFiles: boolean) {
  return save({ hiddenFiles });
}

export function currentPropertiesFolded() {
  return current.propertiesFolded;
}

export function choosePropertiesFolded(propertiesFolded: boolean) {
  return save({ propertiesFolded });
}

/** A terminal reads the preference once when opening. Running shells stay as they are. */
export function currentTerminalShell() {
  return current.terminalShell;
}

export function chooseTerminalShell(terminalShell: string) {
  return save({ terminalShell });
}

export function chooseAutomaticUpdateChecks(automaticUpdateChecks: boolean) {
  return save({ automaticUpdateChecks });
}

/** Whether each vault's own agent and its Schema layer are offered (ADR 021). */
export function currentVaultAgent() {
  return current.vaultAgent;
}

export function chooseVaultAgent(vaultAgent: boolean) {
  return save({ vaultAgent });
}

/** The access a new vault agent conversation starts in (ADR 009). */
export function currentAgentAccess() {
  return current.agentAccess;
}

export function chooseAgentAccess(agentAccess: DeviceSettings['agentAccess']) {
  return save({ agentAccess });
}

/** The runtimes routines may use on this device (ADR 016 D3). */
export function currentRoutineRuntimes() {
  return current.routineRuntimes;
}

export function chooseRoutineRuntimes(routineRuntimes: DeviceSettings['routineRuntimes']) {
  return save({ routineRuntimes });
}

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)');

/**
 * The stylesheet reads one attribute. Electron's native theme does not reach
 * prefers-color-scheme on every platform, so the choice is resolved here and the
 * result is written down, rather than hoping the query answers correctly.
 */
export function applyTheme(theme: DeviceSettings['theme'] = current.theme) {
  document.documentElement.dataset.theme =
    theme === 'system' ? (systemDark().matches ? 'dark' : 'hearth') : theme;
}

/** Applies the reader's type choice only to rendered Markdown through CSS. */
export function applyMarkdownFont(font: DeviceSettings['markdownFont'] = current.markdownFont) {
  document.documentElement.dataset.markdownFont = font;
}

export function currentPageMargins() {
  return current.pageMargins;
}

/** Applies the side margins only to a note's page through CSS. */
export function applyPageMargins(margins: DeviceSettings['pageMargins'] = current.pageMargins) {
  document.documentElement.dataset.pageMargins = margins;
}

export function currentTextSize() {
  return current.textSize;
}
export function currentLineSpacing() {
  return current.lineSpacing;
}

/** Applies the text size and line spacing only to a note's page through CSS. */
export function applyText(
  size: DeviceSettings['textSize'] = current.textSize,
  spacing: DeviceSettings['lineSpacing'] = current.lineSpacing,
) {
  document.documentElement.dataset.textSize = size;
  document.documentElement.dataset.lineSpacing = spacing;
}

/** Keeps a system choice in step with the desktop while it is the choice. */
export function watchSystemTheme() {
  const media = systemDark();
  const update = () => {
    if (current.theme === 'system') applyTheme('system');
  };
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

// The host keeps it for the next launch, repaints the window's controls (ADR 054)
// and tells the operating system, which owns the native menus and dialogs.
export function chooseTheme(theme: DeviceSettings['theme']) {
  return save({ theme });
}

export function chooseMarkdownFont(markdownFont: DeviceSettings['markdownFont']) {
  return save({ markdownFont });
}

export function choosePageMargins(pageMargins: DeviceSettings['pageMargins']) {
  return save({ pageMargins });
}

export function chooseTextSize(textSize: DeviceSettings['textSize']) {
  return save({ textSize });
}

export function chooseLineSpacing(lineSpacing: DeviceSettings['lineSpacing']) {
  return save({ lineSpacing });
}

/** The reader's role and project for one KB; a KB without a choice is not narrowed. */
export function currentSkillAudience(scopeId: string): SkillAudience {
  return current.skillAudiences[scopeId] ?? {};
}

export function chooseSkillAudience(scopeId: string, audience: SkillAudience) {
  return save({ skillAudiences: { [scopeId]: audience } });
}

/** A workspace's lanes as this device last showed them (ADR 089). */
export function currentKeptLanes(workspaceId: string): KeptLanes | undefined {
  return current.lanes[workspaceId];
}

export function resetKeptLanes(workspaceId: string, focus: string) {
  return save({ lanes: { [workspaceId]: { lanes: [focus], focus } } });
}

/** Keeps a workspace's lanes for the next time it opens; the same lanes write nothing. */
export function keepLanes(workspaceId: string, kept: KeptLanes) {
  if (JSON.stringify(current.lanes[workspaceId]) === JSON.stringify(kept)) return;
  void save({ lanes: { [workspaceId]: kept } }).catch(() => undefined);
}

export function currentSetupDone() {
  return current.setupDone;
}

/** Records that the first-run guide was finished or put aside (ADR 080). */
export function chooseSetupDone(setupDone: boolean) {
  return save({ setupDone });
}

export function currentLastWorkspace() {
  return current.lastWorkspace;
}

/** Records the workspace on show, for the start screen to mark. */
export function keepLastWorkspace(lastWorkspace: string) {
  if (current.lastWorkspace === lastWorkspace) return;
  void save({ lastWorkspace }).catch(() => undefined);
}

/** The CLI your AI runs on and the model chosen for each CLI. */
export function currentYourAi() {
  return current.yourAi;
}

export function chooseYourAi(yourAi: DeviceSettings['yourAi']) {
  return save({ yourAi });
}

export function currentVaultModels() {
  return current.vaultModels;
}

/** Only the rows edited in the vault sheet or the current conversation. */
export function chooseVaultModels(vaultModels: DeviceSettings['vaultModels']) {
  return save({ vaultModels });
}

/** The web pages this device last had open (ADR 100). */
export function currentWebTabs() {
  return current.webTabs;
}

export function chooseWebTabs(webTabs: DeviceSettings['webTabs']) {
  return save({ webTabs });
}

/** The bookmarks of the web pages (ADR 119). */
export function currentWebBookmarks() {
  return current.webBookmarks;
}

export function useWebBookmarks() {
  return useSyncExternalStore(onDeviceSettingsChange, currentWebBookmarks);
}

export function chooseWebBookmarks(webBookmarks: DeviceSettings['webBookmarks']) {
  return save({ webBookmarks });
}

/** The order the person gave the window's columns (ADR 102). */
export function currentColumnOrder() {
  return current.columnOrder;
}

export function useColumnOrder() {
  return useSyncExternalStore(onDeviceSettingsChange, currentColumnOrder);
}

export function chooseColumnOrder(columnOrder: DeviceSettings['columnOrder']) {
  return save({ columnOrder });
}

let write: ReturnType<typeof setTimeout> | undefined;

/** Pane sizes as the resizable group writes them, kept on the device. */
export const layoutStorage = {
  getItem: (key: string) => current.layouts[key] ?? null,
  setItem: (key: string, value: string) => {
    unsentLayouts = { ...unsentLayouts, [key]: value };
    current = shown();
    clearTimeout(write);
    // One write per settled drag rather than one per frame.
    write = setTimeout(() => {
      const layouts = unsentLayouts;
      unsentLayouts = {};
      void save({ layouts }).catch(() => undefined);
    }, 250);
  },
};

/** Reads the device record again and applies it, after the host changed it (ADR 026). */
export async function reloadDeviceSettings() {
  const before = received;
  const record = await host.deviceSettings();
  if (before === received) {
    stored = record;
    refresh();
  }
  return current;
}
