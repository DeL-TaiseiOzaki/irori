import { t } from './i18n';

/** Electron's roles that irori's application menu holds. */
export type MenuRole =
  | 'about'
  | 'services'
  | 'hide'
  | 'hideOthers'
  | 'unhide'
  | 'quit'
  | 'close'
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'pasteAndMatchStyle'
  | 'delete'
  | 'selectAll'
  | 'startSpeaking'
  | 'stopSpeaking'
  | 'reload'
  | 'forceReload'
  | 'toggleDevTools'
  | 'resetZoom'
  | 'zoomIn'
  | 'zoomOut'
  | 'togglefullscreen'
  | 'minimize'
  | 'zoom'
  | 'front';

export type RoleItem = { role: MenuRole; label: string };
export type MenuEntry = RoleItem | { type: 'separator' } | { label: string; submenu: MenuEntry[] };

/**
 * A role in the reader's language. Electron gives a role its action, its shortcut and an
 * English name, which is the English here; only the name changes with the language.
 */
export function roleItem(role: MenuRole, app: string, platform: string): RoleItem {
  const mac = platform === 'darwin';
  const names: Record<MenuRole, [string, string]> = {
    about: [`${app} について`, `About ${app}`],
    services: ['サービス', 'Services'],
    hide: [`${app} を非表示`, `Hide ${app}`],
    hideOthers: ['ほかを非表示', 'Hide Others'],
    unhide: ['すべてを表示', 'Show All'],
    quit: mac ? [`${app} を終了`, `Quit ${app}`] : ['終了', platform === 'win32' ? 'Exit' : 'Quit'],
    close: mac ? ['ウィンドウを閉じる', 'Close Window'] : ['閉じる', 'Close'],
    undo: ['元に戻す', 'Undo'],
    redo: ['やり直し', 'Redo'],
    cut: ['切り取り', 'Cut'],
    copy: ['コピー', 'Copy'],
    paste: ['貼り付け', 'Paste'],
    pasteAndMatchStyle: ['スタイルを合わせて貼り付け', 'Paste and Match Style'],
    delete: ['削除', 'Delete'],
    selectAll: ['すべて選択', 'Select All'],
    startSpeaking: ['読み上げを開始', 'Start Speaking'],
    stopSpeaking: ['読み上げを停止', 'Stop Speaking'],
    reload: ['再読み込み', 'Reload'],
    forceReload: ['強制的に再読み込み', 'Force Reload'],
    toggleDevTools: ['開発者ツールの切り替え', 'Toggle Developer Tools'],
    resetZoom: ['実際のサイズ', 'Actual Size'],
    zoomIn: ['拡大', 'Zoom In'],
    zoomOut: ['縮小', 'Zoom Out'],
    togglefullscreen: ['全画面表示の切り替え', 'Toggle Full Screen'],
    minimize: ['最小化', 'Minimize'],
    zoom: ['拡大/縮小', 'Zoom'],
    front: ['すべてを手前に移動', 'Bring All to Front'],
  };
  const [ja, en] = names[role];
  return { role, label: t(ja, en) };
}

const separator = { type: 'separator' } as const;

/**
 * Electron's Edit, View and Window menus item for item, for the platform, each item named
 * in the reader's language. A role menu given its items shows these instead of its own.
 */
export function roleMenus(app: string, platform: string) {
  const mac = platform === 'darwin';
  const item = (role: MenuRole) => roleItem(role, app, platform);
  const edit: MenuEntry[] = [
    item('undo'),
    item('redo'),
    separator,
    item('cut'),
    item('copy'),
    item('paste'),
  ];
  if (mac)
    edit.push(item('pasteAndMatchStyle'), item('delete'), item('selectAll'), separator, {
      label: t('スピーチ', 'Speech'),
      submenu: [item('startSpeaking'), item('stopSpeaking')],
    });
  else edit.push(item('delete'), separator, item('selectAll'));
  const view: MenuEntry[] = [
    item('reload'),
    item('forceReload'),
    item('toggleDevTools'),
    separator,
    item('resetZoom'),
    item('zoomIn'),
    item('zoomOut'),
    separator,
    item('togglefullscreen'),
  ];
  const window: MenuEntry[] = [
    item('minimize'),
    item('zoom'),
    ...(mac ? [separator, item('front')] : [item('close')]),
  ];
  return { edit, view, window };
}
