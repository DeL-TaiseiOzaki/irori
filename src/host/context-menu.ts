import { BrowserWindow, Menu, type MenuItemConstructorOptions, type WebContents } from 'electron';
import { textMenu, type TextMenuAction } from '../domain/text-menu';

const shortcuts = {
  cut: 'CmdOrCtrl+X',
  copy: 'CmdOrCtrl+C',
  paste: 'CmdOrCtrl+V',
  selectAll: 'CmdOrCtrl+A',
} as const;

/**
 * Shows the platform's text menu on a right click in a window's text: notes, composers
 * and fields. Chromium shows none of its own. A right click irori answers with its own
 * menu (a row, a tab) never reaches here, since the page cancels it.
 */
export function attachTextMenu(contents: WebContents) {
  contents.on('context-menu', (_event, place) => {
    const entries = textMenu(place, process.platform === 'darwin');
    if (!entries.length) return;
    const run = (action: TextMenuAction) => {
      if (action.do === 'replace') contents.replaceMisspelling(action.word);
      else if (action.do === 'learn') contents.session.addWordToSpellCheckerDictionary(action.word);
      else if (action.do === 'lookUp') contents.showDefinitionForSelection();
      else contents[action.do]();
    };
    const template = entries.map((entry): MenuItemConstructorOptions => {
      if (entry === 'separator') return { type: 'separator' };
      const action = entry.action;
      return {
        label: entry.label,
        enabled: entry.enabled,
        ...(action && action.do in shortcuts
          ? {
              accelerator: shortcuts[action.do as keyof typeof shortcuts],
              registerAccelerator: false,
            }
          : {}),
        ...(action && { click: () => run(action) }),
      };
    });
    Menu.buildFromTemplate(template).popup({
      window: BrowserWindow.fromWebContents(contents) ?? undefined,
    });
  });
}
