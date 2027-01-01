import test from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/domain/i18n';
import { roleItem, roleMenus, type MenuEntry, type MenuRole } from '../src/domain/app-menu';

const items = (entries: MenuEntry[]): { role: MenuRole; label: string }[] =>
  entries.flatMap((entry) =>
    'type' in entry ? [] : 'role' in entry ? [entry] : items(entry.submenu),
  );
const roles = (entries: MenuEntry[]) => items(entries).map((item) => item.role);

test("the menu holds each platform's own editing, view and window actions, named in the reader's language", (t) => {
  t.after(() => setLanguage('ja'));
  // On a Mac the menu is what carries ⌘C, ⌘V and the others to the window.
  const editing = ['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll'];
  const viewing = [
    'reload',
    'forceReload',
    'toggleDevTools',
    'resetZoom',
    'zoomIn',
    'zoomOut',
    'togglefullscreen',
  ];
  const macEditing = ['pasteAndMatchStyle', 'startSpeaking', 'stopSpeaking'];
  for (const [platform, mac] of [
    ['linux', false],
    ['win32', false],
    ['darwin', true],
  ] as const) {
    const { edit, view, window } = roleMenus('irori', platform);
    assert.deepEqual(
      roles(edit).sort(),
      [...editing, ...(mac ? macEditing : [])].sort(),
      `${platform}: edit`,
    );
    assert.deepEqual(roles(view), viewing, `${platform}: view`);
    assert.deepEqual(
      roles(window),
      ['minimize', 'zoom', mac ? 'front' : 'close'],
      `${platform}: window`,
    );
  }

  for (const [language, named, speech, ofPlatform] of [
    [
      'ja',
      ['元に戻す', '再読み込み', '最小化'],
      'スピーチ',
      [
        ['quit', 'win32', '終了'],
        ['quit', 'darwin', 'irori を終了'],
        ['close', 'linux', '閉じる'],
        ['close', 'darwin', 'ウィンドウを閉じる'],
        ['about', 'darwin', 'irori について'],
      ],
    ],
    [
      'en',
      ['Undo', 'Reload', 'Minimize'],
      'Speech',
      [
        ['quit', 'linux', 'Quit'],
        ['quit', 'win32', 'Exit'],
        ['quit', 'darwin', 'Quit irori'],
        ['close', 'linux', 'Close'],
        ['close', 'darwin', 'Close Window'],
        ['about', 'darwin', 'About irori'],
      ],
    ],
  ] as const) {
    setLanguage(language);
    const { edit, view, window } = roleMenus('irori', 'darwin');
    assert.deepEqual(
      [edit, view, window].map((menu) => items(menu)[0].label),
      named,
    );
    assert.ok(
      edit.some((entry) => 'submenu' in entry && entry.label === speech),
      speech,
    );
    for (const [role, platform, label] of ofPlatform)
      assert.deepEqual(
        roleItem(role, 'irori', platform),
        { role, label },
        `${language}: ${role} on ${platform}`,
      );
  }
});
