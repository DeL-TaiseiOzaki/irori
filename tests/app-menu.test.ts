import test from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/domain/i18n';
import { roleItem, roleMenus, type MenuEntry } from '../src/domain/app-menu';

const shape = (entries: MenuEntry[]): unknown[] =>
  entries.map((entry) =>
    'type' in entry ? '—' : 'role' in entry ? entry.role : { [entry.label]: shape(entry.submenu) },
  );
const labels = (entries: MenuEntry[]): unknown[] =>
  entries.map((entry) =>
    'type' in entry
      ? '—'
      : 'role' in entry
        ? entry.label
        : { [entry.label]: labels(entry.submenu) },
  );

test("the role menus hold Electron's own items for each platform", () => {
  const linux = roleMenus('irori', 'linux');
  assert.deepEqual(shape(linux.edit), [
    'undo',
    'redo',
    '—',
    'cut',
    'copy',
    'paste',
    'delete',
    '—',
    'selectAll',
  ]);
  assert.deepEqual(shape(linux.view), [
    'reload',
    'forceReload',
    'toggleDevTools',
    '—',
    'resetZoom',
    'zoomIn',
    'zoomOut',
    '—',
    'togglefullscreen',
  ]);
  assert.deepEqual(shape(linux.window), ['minimize', 'zoom', 'close']);
  assert.deepEqual(shape(roleMenus('irori', 'win32').edit), shape(linux.edit));
  const mac = roleMenus('irori', 'darwin');
  assert.deepEqual(shape(mac.edit), [
    'undo',
    'redo',
    '—',
    'cut',
    'copy',
    'paste',
    'pasteAndMatchStyle',
    'delete',
    'selectAll',
    '—',
    { スピーチ: ['startSpeaking', 'stopSpeaking'] },
  ]);
  assert.deepEqual(shape(mac.window), ['minimize', 'zoom', '—', 'front']);
});

test('the menu speaks Japanese, with the text menu’s words for the same actions', () => {
  const linux = roleMenus('irori', 'linux');
  assert.deepEqual(labels(linux.edit), [
    '元に戻す',
    'やり直し',
    '—',
    '切り取り',
    'コピー',
    '貼り付け',
    '削除',
    '—',
    'すべて選択',
  ]);
  assert.deepEqual(labels(linux.view), [
    '再読み込み',
    '強制的に再読み込み',
    '開発者ツールの切り替え',
    '—',
    '実際のサイズ',
    '拡大',
    '縮小',
    '—',
    '全画面表示の切り替え',
  ]);
  assert.deepEqual(labels(linux.window), ['最小化', '拡大/縮小', '閉じる']);
  assert.deepEqual(roleItem('quit', 'irori', 'win32'), { role: 'quit', label: '終了' });
  assert.equal(roleItem('quit', 'irori', 'darwin').label, 'irori を終了');
  assert.equal(roleItem('close', 'irori', 'darwin').label, 'ウィンドウを閉じる');
  assert.equal(roleItem('about', 'irori', 'darwin').label, 'irori について');
});

test("in English each item keeps Electron's own name", () => {
  setLanguage('en');
  try {
    const linux = roleMenus('irori', 'linux');
    assert.deepEqual(labels(linux.edit), [
      'Undo',
      'Redo',
      '—',
      'Cut',
      'Copy',
      'Paste',
      'Delete',
      '—',
      'Select All',
    ]);
    assert.deepEqual(labels(linux.view), [
      'Reload',
      'Force Reload',
      'Toggle Developer Tools',
      '—',
      'Actual Size',
      'Zoom In',
      'Zoom Out',
      '—',
      'Toggle Full Screen',
    ]);
    assert.deepEqual(labels(linux.window), ['Minimize', 'Zoom', 'Close']);
    assert.deepEqual(labels(roleMenus('irori', 'darwin').edit).at(-1), {
      Speech: ['Start Speaking', 'Stop Speaking'],
    });
    assert.equal(roleItem('quit', 'irori', 'linux').label, 'Quit');
    assert.equal(roleItem('quit', 'irori', 'win32').label, 'Exit');
    assert.equal(roleItem('quit', 'irori', 'darwin').label, 'Quit irori');
    assert.equal(roleItem('close', 'irori', 'darwin').label, 'Close Window');
    assert.equal(roleItem('hideOthers', 'irori', 'darwin').label, 'Hide Others');
  } finally {
    setLanguage('ja');
  }
});
