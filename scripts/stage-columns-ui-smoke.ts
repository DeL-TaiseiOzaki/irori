import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// The stage in columns with tabs (ADR 052): files open as tabs of the focused
// column, a column opens beside with the same file, the editor moves to the
// column clicked, the other columns show their files as saved, and each vault
// keeps its own columns.
const base = await mkdtemp(path.join(tmpdir(), 'irori stage columns UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const roots: Record<string, string> = {};
const ids: string[] = [];
for (const name of ['Home', 'Paper']) {
  roots[name] = path.join(base, name);
  await mkdir(path.join(roots[name], 'Knowledge_Base'), { recursive: true });
  ids.push((await files.register(roots[name], name, 'personal')).scopeId);
}
const knowledge = (vault: string, rel: string) => path.join(roots[vault], 'Knowledge_Base', rel);
await writeFile(
  knowledge('Home', 'alpha.md'),
  '# Alpha\n\nFirst page.\n' +
    Array.from({ length: 80 }, (_, i) => `\nParagraph ${i + 1} of a long page.\n`).join(''),
);
await writeFile(knowledge('Home', 'beta.md'), '# Beta\n');
await writeFile(knowledge('Home', 'gamma.md'), '# Gamma\n');
await writeFile(knowledge('Paper', 'paper.md'), '# Paper\n');
for (const note of ['delta', 'epsilon'])
  await writeFile(knowledge('Home', `${note}.md`), `# ${note}\n`);
// More notes than a column's tab strip holds.
const days = Array.from({ length: 16 }, (_, index) => `2026-12-${index + 10}`);
for (const day of days) await writeFile(knowledge('Home', `${day}.md`), `# ${day}\n`);
// Notes told apart by their folders alone, and by what follows a start they share.
for (const folder of ['projects', 'reading']) {
  await mkdir(knowledge('Home', folder));
  await writeFile(knowledge('Home', `${folder}/overview.md`), `# ${folder}\n`);
}
for (const team of ['alpha', 'beta'])
  await writeFile(knowledge('Home', `meeting-notes-team-${team}.md`), `# Team ${team}\n`);
await new WorkspaceService(files).save('Lab', ids);
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];

const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  const tree = page.getByRole('region', { name: 'Knowledge', exact: true });
  const row = (name: string) => tree.getByRole('button', { name, exact: true });
  // A row pressed twice keeps its tab; a single press is only a look (ADR 104).
  const openNote = (name: string) => row(name).dblclick();
  const columns = page.locator('.stage-column');
  const column = (n: number) => columns.nth(n - 1);
  const tabs = (scope: ReturnType<typeof column> | typeof page) =>
    scope.getByRole('tablist', { name: '開いているファイル' }).getByRole('tab');
  const editor = page.locator(
    '.stage-column.focused .ProseMirror, .note-surface > .document-scroll .ProseMirror',
  );
  const split = page.getByRole('button', { name: '横に並べて開く' });

  // One file shows as before; a second makes the open files tabs.
  await openNote('alpha');
  await expect(page.locator('.ProseMirror h1')).toHaveText('Alpha');
  await expect(page.locator('.stage-tabs')).toHaveCount(0);
  await openNote('beta');
  await expect(tabs(page)).toHaveText(['alpha', 'beta']);
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  // A tab's name stands on one line with its close button, centred in the tab (#988).
  const middle = (box: { y: number; height: number } | null) => box!.y + box!.height / 2;
  const current = page.locator('.stage-tab.current');
  const name = middle(await current.locator('[role="tab"] > span').boundingBox());
  expect(
    Math.abs(name - middle(await current.locator('.stage-tab-close').boundingBox())),
  ).toBeLessThan(1.5);
  expect(Math.abs(name - middle(await current.boundingBox()))).toBeLessThan(1.5);
  await tabs(page).first().click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Alpha');
  // The vault's home stands in for the note: no tab or tree row is marked as on show,
  // and the note's tab brings the note back with its marks.
  await page.locator('.crumbs').getByRole('button').first().click();
  await expect(page.locator('.crumbs')).toContainText('ホーム');
  await expect(tabs(page)).toHaveText(['alpha', 'beta']);
  await expect(page.getByRole('tab', { selected: true })).toHaveCount(0);
  await expect(tree.locator('[aria-current="page"]')).toHaveCount(0);
  await tabs(page).first().click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Alpha');
  await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(tree.locator('[aria-current="page"]')).toHaveText('alpha');

  // A column opens beside with the same file and takes the focus.
  await split.click();
  await expect(columns).toHaveCount(2);
  await expect(column(2)).toHaveClass(/focused/);
  await expect(tabs(column(2))).toHaveText(['alpha']);
  await expect(column(1).locator('.ProseMirror h1')).toHaveText('Alpha');
  await expect(column(1).locator('.ProseMirror')).toHaveAttribute('contenteditable', 'false');

  // A file opened now goes to the focused column.
  await openNote('gamma');
  await expect(tabs(column(2))).toHaveText(['alpha', 'gamma']);
  await expect(tabs(column(1))).toHaveText(['alpha', 'beta']);
  await expect(column(2).locator('.ProseMirror h1')).toHaveText('Gamma');
  await page.screenshot({ path: 'test-results/irori-stage-columns.png' });

  // An edit is saved when the editor moves to the column clicked, which shows it as read.
  await column(2).locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nWritten in the second column\n');
  await column(1).locator('.ProseMirror h1').click();
  await expect(column(1)).toHaveClass(/focused/);
  await expect(column(1).locator('.ProseMirror')).toHaveAttribute('contenteditable', 'true');
  await expect(column(2).locator('.ProseMirror')).toContainText('Written in the second column');
  expect(await readFile(knowledge('Home', 'gamma.md'), 'utf8')).toContain(
    'Written in the second column',
  );
  // A save in the focused column shows in another column showing the same file, which
  // keeps the place its reader scrolled to (#925).
  await tabs(column(2)).first().click();
  await expect(column(2)).toHaveClass(/focused/);
  await expect(column(1).locator('.ProseMirror h1')).toHaveText('Alpha');
  const reading = column(1).locator('.document-scroll');
  await reading.getByText('Paragraph 40 of a long page.', { exact: true }).scrollIntoViewIfNeeded();
  const place = await reading.evaluate((element) => element.scrollTop);
  expect(place).toBeGreaterThan(0);
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nShared between columns\n');
  await expect(column(1).locator('.ProseMirror')).toContainText('Shared between columns');
  await expect
    .poll(() => reading.evaluate((element, place) => Math.abs(element.scrollTop - place), place))
    .toBeLessThan(2);
  // Its tab in either column brings the editor and takes what is typed next, also while
  // the words before it are still being saved.
  for (const n of [1, 2]) {
    await page.keyboard.insertText('And on');
    await tabs(column(n)).first().click();
    await expect(column(n)).toHaveClass(/focused/);
    await expect(column(n).locator('.ProseMirror')).toBeFocused();
  }

  // Closing a tab of the column without the focus leaves the editor where it is.
  await column(1).getByRole('button', { name: 'alpha のタブを閉じる' }).click();
  await expect(tabs(column(1))).toHaveText(['beta']);
  await expect(column(1).locator('.ProseMirror h1')).toHaveText('Beta');
  await expect(column(2)).toHaveClass(/focused/);

  // Another vault has its own stage; coming back finds the columns as they were.
  const rail = page.getByRole('navigation', { name: 'vault' });
  await rail.getByRole('button', { name: /^Paper/ }).click();
  await expect(columns).toHaveCount(0);
  await tree.getByRole('button', { name: 'paper', exact: true }).click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Paper');
  await rail.getByRole('button', { name: /^Home/ }).click();
  await expect(columns).toHaveCount(2);
  await expect(column(2).locator('.ProseMirror')).toHaveAttribute('contenteditable', 'true');
  await expect(column(2).locator('.ProseMirror h1')).toHaveText('Alpha');
  await expect(column(1).locator('.ProseMirror h1')).toHaveText('Beta');

  // Up to four columns.
  await split.click();
  await split.click();
  await expect(columns).toHaveCount(4);
  await expect(split).toBeDisabled();
  for (const n of [4, 3]) await column(n).getByRole('button', { name: 'この列を閉じる' }).click();
  await expect(columns).toHaveCount(2);

  // Closing the focused column moves the editor to the one beside it.
  await column(2).getByRole('button', { name: 'この列を閉じる' }).click();
  await expect(columns).toHaveCount(0);
  await expect(page.locator('.stage-tabs')).toHaveCount(0);
  await expect(page.locator('.ProseMirror h1')).toHaveText('Beta');
  await expect(page.locator('.ProseMirror')).toHaveAttribute('contenteditable', 'true');
  await page.waitForTimeout(500);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // A file that cannot be read for the moment, its folder not connected yet, keeps its
  // place on the stage and comes back once it can be read (#927).
  await rail.getByRole('button', { name: /^Paper/ }).click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Paper');
  await rail.getByRole('button', { name: /^Home/ }).click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Beta');
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const original = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('irori')!;
    const fixture = { refuse: true };
    (globalThis as unknown as { stageFixture: typeof fixture }).stageFixture = fixture;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', (event, method, ...args) => {
      if (method === 'read' && fixture.refuse && String(args[1]).endsWith('paper.md'))
        return { ok: false, error: 'Error: クラウドフォルダは未接続です。' };
      return original(event, method, ...args);
    });
  });
  const unreadable = page.getByRole('alert').filter({ hasText: 'クラウドフォルダは未接続です。' });
  await rail.getByRole('button', { name: /^Paper/ }).click();
  await expect(unreadable).toBeVisible();
  await app.evaluate(() => {
    (globalThis as unknown as { stageFixture: { refuse: boolean } }).stageFixture.refuse = false;
  });
  await rail.getByRole('button', { name: /^Home/ }).click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Beta');
  await rail.getByRole('button', { name: /^Paper/ }).click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Paper');
  await expect(unreadable).toHaveCount(0);

  // Among more tabs than the strip holds, the tab on show stays in its view, whether
  // the file was opened from the tree or came back on show from it.
  await rail.getByRole('button', { name: /^Home/ }).click();
  for (const day of days) await openNote(day);
  const shownInStrip = () =>
    page.locator('.stage-tab-list').evaluate((strip) => {
      const shown = strip.getBoundingClientRect();
      const tab = strip.querySelector('.stage-tab.current')!.getBoundingClientRect();
      if (strip.scrollWidth <= strip.clientWidth) return 'no overflow';
      return tab.left >= shown.left - 1 && tab.right <= shown.right + 1 ? 'in view' : 'out of view';
    });
  await expect(page.locator('.ProseMirror h1')).toHaveText(days.at(-1)!);
  await expect.poll(shownInStrip).toBe('in view');
  await openNote(days[0]);
  await expect(page.locator('.ProseMirror h1')).toHaveText(days[0]);
  await expect.poll(shownInStrip).toBe('in view');
  // It stays in view when the strip narrows, as when a column opens beside it.
  await openNote(days.at(-1)!);
  await expect.poll(shownInStrip).toBe('in view');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  await expect.poll(shownInStrip).toBe('in view');
  // On that full strip a tab still shows what tells its note from another: the folder of a
  // name open twice, and the word after the start two names share, which an ellipsis stands for.
  for (const folder of ['projects', 'reading']) {
    await row(folder).click();
    await openNote('overview');
    await expect(page.locator('.ProseMirror h1')).toHaveText(folder);
    await row(folder).click();
  }
  await openNote('meeting-notes-team-alpha');
  await openNote('meeting-notes-team-beta');
  await expect(page.locator('.ProseMirror h1')).toHaveText('Team beta');
  const cut = (element: Element) => element.scrollWidth > element.clientWidth;
  const twice = tabs(page).filter({ hasText: 'overview' });
  await expect(twice).toHaveCount(2);
  for (const [index, folder] of ['projects', 'reading'].entries()) {
    await expect(twice.nth(index).locator('.stage-tab-folder')).toHaveText(folder);
    expect(await twice.nth(index).locator('.stage-tab-folder').evaluate(cut)).toBe(false);
    expect(await twice.nth(index).locator('span').first().evaluate(cut)).toBe(true);
  }
  for (const team of ['alpha', 'beta']) {
    const parts = page.getByRole('tab', { name: `meeting-notes-team-${team}`, exact: true });
    expect(
      await parts.locator('.stage-tab-name').evaluate((name) => {
        const [start, rest] = [...name.children].map((part) => part.getBoundingClientRect());
        const line = name.getBoundingClientRect();
        return {
          startOut: start.top >= line.bottom - 1,
          restWhole: name.lastElementChild!.scrollWidth <= name.lastElementChild!.clientWidth,
          ellipsisRoom: Math.round(rest.left - line.left) > 0,
        };
      }),
    ).toEqual({ startOut: true, restWhole: true, ellipsisRoom: true });
  }

  // A press is a look: it opens in the one preview tab, its name leaning, which the
  // next press takes (ADR 104).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  const preview = page.locator('.stage-tab.preview');
  const before = await tabs(page).count();
  await row('delta').click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('delta');
  await expect(preview).toHaveText(/delta/);
  await expect(preview.getByRole('tab')).toHaveCSS('font-style', 'italic');
  // A file with a tab is only shown; the next new one takes the preview's.
  await row('beta').click();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Beta');
  await expect(preview).toHaveText(/delta/);
  await row('epsilon').click();
  await expect(preview).toHaveText(/epsilon/);
  await expect(tabs(page)).toHaveCount(before + 1);
  // Its tab pressed twice keeps it.
  await preview.getByRole('tab').dblclick();
  await expect(preview).toHaveCount(0);
  // Words of one's own keep it.
  await row('delta').click();
  await expect(preview).toHaveText(/delta/);
  await expect(page.locator('.ProseMirror h1')).toHaveText('delta');
  await page.locator('.ProseMirror h1').click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(preview).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(before + 2);
  // Ctrl/⌘ and the middle button open one to stay.
  for (const [note, press] of [
    ['delta', { modifiers: ['ControlOrMeta'] }],
    ['epsilon', { button: 'middle' }],
  ] satisfies [string, Parameters<ReturnType<typeof row>['click']>[0]][]) {
    await page
      .getByRole('tab', { name: note, exact: true })
      .locator('..')
      .locator('.stage-tab-close')
      .click();
    // Words are selected: the middle button must not paste them into the note on show.
    await page.locator('.ProseMirror h1').click({ clickCount: 3 });
    await row(note).click({ ...press });
    await expect(page.locator('.ProseMirror h1')).toHaveText(new RegExp(note));
    await expect(page.getByRole('tab', { name: note, exact: true })).toHaveCount(1);
    await expect(preview).toHaveCount(0);
  }
  await page.waitForTimeout(1500);
  for (const note of ['delta', 'epsilon', 'beta'])
    expect(await readFile(knowledge('Home', `${note}.md`), 'utf8')).toMatch(
      new RegExp(`^# ${note}!?\n$`, 'i'),
    );
} finally {
  await app.close();
}
expect(errors).toEqual([]);
console.log(
  'Stage columns UI passed: files opened as tabs, none marked on show while the vault home stood in for the note, a column opened beside with the same file, new files went to the focused column, the editor moved to the column clicked after saving, another column showed the saved text at the place its reader had scrolled to, each vault kept its own columns, four was the limit, closing the focused column moved the editor beside it, a file that could not be read for the moment kept its place, the tab on show stayed in view among many and in a narrower strip, where tabs kept the folder or the word that tells them apart, and a single press opened in the one preview tab, kept by a second press, by writing, by Ctrl or the middle button.',
);
