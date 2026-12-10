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
async function save(patch: Partial<DeviceSettings>, apply?: (shown: DeviceSettings) => void) {
  unsaved.add(patch);
  current = shown();
  apply?.(current);
  try {
    stored = await host.saveDeviceSettings(patch);
  } finally {
    unsaved.delete(patch);
    current = shown();
    apply?.(current);
  }
  return current;
}

export async function loadDeviceSettings() {
  try {
    stored = await host.deviceSettings();
    current = shown();
  } catch {
    // Defaults are a working application; a broken read must not block startup.
  }
  applyWindowItems();
  applyHiddenFiles();
  return current;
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
  return save({ windowItems: { ...current.windowItems, ...choices } }, applyWindowItems);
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
  return save({ language }, (shown) => applyLanguage(shown.language));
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
  return save({ hiddenFiles }, applyHiddenFiles);
}

export function currentPropertiesFolded() {
  return current.propertiesFolded;
}

export function choosePropertiesFolded(propertiesFolded: boolean) {
  return save({ propertiesFolded });
}

/** Whether each vault's own agent and its Schema layer are offered (ADR 021). */
export function currentVaultAgent() {
  return current.vaultAgent;
}

export function chooseVaultAgent(vaultAgent: boolean) {
  return save({ vaultAgent });
}

/** The access every agent's new conversation starts in (ADR 009). */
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
  return save({ theme }, (shown) => applyTheme(shown.theme));
}

export function chooseMarkdownFont(markdownFont: DeviceSettings['markdownFont']) {
  return save({ markdownFont }, (shown) => applyMarkdownFont(shown.markdownFont));
}

export function choosePageMargins(pageMargins: DeviceSettings['pageMargins']) {
  return save({ pageMargins }, (shown) => applyPageMargins(shown.pageMargins));
}

export function chooseTextSize(textSize: DeviceSettings['textSize']) {
  return save({ textSize }, (shown) => applyText(shown.textSize, shown.lineSpacing));
}

export function chooseLineSpacing(lineSpacing: DeviceSettings['lineSpacing']) {
  return save({ lineSpacing }, (shown) => applyText(shown.textSize, shown.lineSpacing));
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

/** The CLI your AI runs on and the model chosen for each CLI. */
export function currentYourAi() {
  return current.yourAi;
}

export function chooseYourAi(yourAi: DeviceSettings['yourAi']) {
  return save({ yourAi });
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
  stored = await host.deviceSettings();
  current = shown();
  applyTheme();
  applyMarkdownFont();
  applyPageMargins();
  applyText();
  applyLanguage();
  applyWindowItems();
  applyHiddenFiles();
  return current;
}
