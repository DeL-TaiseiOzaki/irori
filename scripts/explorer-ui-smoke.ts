import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { CloudService } from '../src/cloud/service';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// The explorer as a file manager: folders and files of any kind in knowledge and in a
// connected folder, renamed in place, moved by dragging and deleted, with links
// following; Schema's files and folders renamed in place too.
if (process.platform === 'win32') {
  console.log('Explorer UI fixture uses POSIX links; Windows remains unverified here.');
  process.exit(0);
}
const base = await mkdtemp(path.join(tmpdir(), 'irori explorer UI 日本語 '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const root = path.join(base, 'KB');
await mkdir(path.join(root, 'Knowledge_Base/notes'), { recursive: true });
const space = await files.register(root, '整理KB', 'personal');
await writeFile(path.join(root, 'Knowledge_Base/notes/topic.md'), '# Topic\n');
await writeFile(path.join(root, 'Knowledge_Base/home.md'), '# Home\n\n[topic](notes/topic.md)\n');
await mkdir(path.join(root, '.agents/skills/draft-skill'), { recursive: true });
await writeFile(path.join(root, '.agents/skills/draft-skill/SKILL.md'), '# Draft\n');
await writeFile(path.join(root, 'AGENTS.md'), '# Agents\n');
const shared = path.join(base, 'Box', '資料');
await mkdir(shared, { recursive: true });
await writeFile(path.join(shared, 'old.md'), '# Old\n');
await new CloudService(files).addLocal({
  scopeId: space.scopeId,
  path: shared,
  contentsRoot: 'contents',
  name: '共有',
  access: 'read-write',
});

// The Schema layer shows with the vault agent on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  const panel = page.locator('.brain-panel');
  const knowledge = panel.getByRole('region', { name: 'Knowledge', exact: true });
  const contents = panel.getByRole('region', { name: 'Contents', exact: true });
  const row = (region: typeof knowledge, name: string) =>
    region.getByRole('button', { name, exact: true });
  const menuItem = (name: string) => page.getByRole('menuitem', { name, exact: true });
  // The name field a row turns into while it is renamed.
  const nameField = (name: string) => panel.getByRole('textbox', { name: `${name} の新しい名前` });
  const disk = (relative: string) =>
    readdir(path.join(root, relative)).then((names) => names.sort());

  // The home and layer heading offer files directly, including in an empty
  // folder. A new file takes no Markdown extension or note template.
  const newFile = page.getByRole('dialog', { name: '新しいファイル', exact: true });
  const fileName = newFile.getByRole('textbox', { name: 'ファイル名', exact: true });
  const destination = newFile.getByLabel('保存先フォルダー', { exact: true });
  const createFile = async (name: string, folder: string) => {
    await fileName.fill(name);
    await fileName.press('Enter');
    await expect(newFile).toHaveCount(0);
    await expect
      .poll(() => readFile(path.join(root, folder, name), 'utf8').catch(() => undefined))
      .toBe('');
  };
  await page.getByRole('button', { name: '新規作成', exact: true }).click();
  await menuItem('新しいファイル').click();
  await expect(destination).toHaveValue('Knowledge_Base');
  await destination.fill('');
  await createFile('main.py', '');
  const code = page.locator('.document-editor.source .cm-content');
  await expect(code).toBeVisible();
  await code.click();
  await page.keyboard.insertText('print(42)');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(path.join(root, 'main.py'), 'utf8')).toBe('print(42)');
  await page.keyboard.press('ControlOrMeta+n');
  await expect(destination).toHaveValue('');
  await fileName.fill('main.py');
  await fileName.press('Enter');
  await expect(newFile.getByRole('alert')).toBeVisible();
  expect(await readFile(path.join(root, 'main.py'), 'utf8')).toBe('print(42)');
  await createFile('Makefile', '');
  await expect(row(knowledge, 'Makefile')).toHaveAttribute('aria-current', 'page');
  // A tree not entered yet takes Tab at the file on show.
  await expect(knowledge.locator('.tree-row[tabindex="0"]')).toHaveText('Makefile');
  // Code beside the knowledge folder leaves the vault's home listing the folder's notes.
  // A note beside it, as an opened folder of notes has, keeps the root's entries there,
  // with the folder among them, as the tree shows them (#883).
  await panel.locator('.brain-home-link').click();
  const homeKnowledge = page.locator('.home-card.Knowledge_Base');
  await expect(homeKnowledge).toContainText('notes');
  await expect(homeKnowledge).not.toContainText('main.py');
  await writeFile(path.join(root, 'memo.md'), '# Memo\n');
  await expect(homeKnowledge).toContainText('memo');
  await expect(homeKnowledge).toContainText('main.py');
  await expect(homeKnowledge).toContainText('Makefile');
  await expect(homeKnowledge).toContainText('Knowledge_Base');
  await rm(path.join(root, 'memo.md'));
  await expect(homeKnowledge).not.toContainText('memo');
  await knowledge.getByRole('button', { name: 'Knowledge に新規作成' }).click();
  await menuItem('新しいファイル').click();
  await expect(destination).toHaveValue('Knowledge_Base');
  await destination.fill('');
  await createFile('.env', '');
  await expect(page.locator('.crumbs')).toContainText('.env');
  expect(await disk('')).not.toContain('main.py.md');

  // A right click on a folder makes a folder in it, then a file of any kind in that one.
  await expect(row(knowledge, 'notes')).toBeVisible();
  // No row's menu holds its items before it is opened, so a long folder stays light.
  await expect(panel.locator('.tree [role="menuitem"]')).toHaveCount(0);
  await row(knowledge, 'notes').click({ button: 'right' });
  await menuItem('新しいフォルダ').click();
  const folderName = page.getByRole('textbox', { name: 'フォルダ名' });
  const createEntry = page.getByRole('button', { name: '作成', exact: true });
  await folderName.fill('   ');
  await expect(createEntry).toBeDisabled();
  await folderName.fill('bad:name');
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('使用できない文字');
  await expect(createEntry).toBeDisabled();
  await folderName.fill(' 図表 ');
  await page.getByRole('button', { name: '作成', exact: true }).click();
  await expect(row(knowledge, '図表')).toBeVisible();
  expect(await disk('Knowledge_Base/notes')).toEqual(['topic.md', '図表']);
  await row(knowledge, '図表').click({ button: 'right' });
  await menuItem('新しいファイル').click();
  await page.getByRole('textbox', { name: 'ファイル名' }).fill(' data.csv ');
  await page.getByRole('button', { name: '作成', exact: true }).click();
  await expect(row(knowledge, 'data.csv')).toBeVisible();
  expect(await disk('Knowledge_Base/notes/図表')).toEqual(['data.csv']);
  // An empty CSV, the start of a new one, offers to be written in its source (#982).
  await row(knowledge, 'data.csv').click();
  const emptyCsv = page.getByRole('region', { name: 'CSV の表', exact: true });
  await expect(emptyCsv).toContainText('空の CSV');
  await emptyCsv.getByRole('button', { name: 'ソースで書く', exact: true }).click();
  await code.click();
  await page.keyboard.insertText('name,count');
  await expect
    .poll(() => readFile(path.join(root, 'Knowledge_Base/notes/図表/data.csv'), 'utf8'))
    .toBe('name,count');

  // Renaming a folder from its row menu edits its name in place and rewrites the links into it.
  await knowledge.getByRole('button', { name: 'notes の操作', exact: true }).click();
  await menuItem('名前を変更').click();
  await expect(nameField('notes')).toBeFocused();
  await expect(nameField('notes')).toHaveValue('notes');
  await page.keyboard.type('topics');
  await page.keyboard.press('Enter');
  await expect(row(knowledge, 'topics')).toBeVisible();
  await expect(nameField('notes')).toHaveCount(0);
  await expect
    .poll(() => readFile(path.join(root, 'Knowledge_Base/home.md'), 'utf8'))
    .toBe('# Home\n\n[topic](topics/topic.md)\n');
  await expect(page.getByRole('contentinfo')).toContainText('1 件のリンクを更新しました');
  // A new empty CSV is not an error.
  await expect(page.getByRole('alert')).toHaveCount(0);

  // Dragging a file onto a folder moves it there. The renamed folder opens again
  // by itself: the file on the page is inside it, and the explorer follows it.
  await expect(row(knowledge, 'data.csv')).toHaveAttribute('aria-current', 'page');
  await row(knowledge, 'data.csv').dragTo(row(knowledge, 'Knowledge_Base'));
  await expect.poll(() => disk('Knowledge_Base')).toEqual(['data.csv', 'home.md', 'topics']);

  // A file dropped from the file manager onto a folder is copied into it.
  await row(knowledge, 'topics').evaluate((target) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['dropped'], 'memo.txt', { type: 'text/plain' }));
    for (const type of ['dragover', 'drop'])
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
  });
  await expect.poll(() => disk('Knowledge_Base/topics')).toEqual(['memo.txt', 'topic.md', '図表']);

  // A note deleted from the keyboard goes to irori's deleted notes.
  await row(knowledge, 'home').focus();
  await page.keyboard.press('Delete');
  const deletion = page.getByRole('dialog', { name: '削除' });
  await expect(deletion).toContainText('home.md');
  await deletion.getByRole('button', { name: '削除済みに移す', exact: true }).click();
  await expect(row(knowledge, 'home')).toHaveCount(0);
  expect(await disk('Knowledge_Base')).toEqual(['data.csv', 'topics']);

  // The knowledge folder itself keeps its name: the settings change it.
  await row(knowledge, 'Knowledge_Base').click({ button: 'right' });
  await expect(menuItem('新しいフォルダ')).toBeVisible();
  await expect(menuItem('名前を変更')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // F2 edits a name in place. A file's extension stays out of the selection, so
  // typing replaces its name alone; a note shows and keeps its title without `.md`.
  await row(knowledge, 'data.csv').focus();
  await page.keyboard.press('F2');
  await expect(nameField('data.csv')).toBeFocused();
  await page.keyboard.type('table');
  await page.keyboard.press('Enter');
  // The row takes the focus back, under its new name.
  await expect(row(knowledge, 'table.csv')).toBeFocused();
  await expect(row(knowledge, 'topic')).toBeVisible();
  await row(knowledge, 'topic').focus();
  await page.keyboard.press('F2');
  await expect(nameField('topic.md')).toHaveValue('topic');
  await nameField('topic.md').fill('話題');
  await page.keyboard.press('Enter');
  await expect(row(knowledge, '話題')).toBeVisible();
  // Escape keeps the name; a name a file cannot have is refused beside the field.
  await row(knowledge, 'topics').focus();
  await page.keyboard.press('F2');
  await nameField('topics').fill('kept');
  await page.keyboard.press('Escape');
  await expect(row(knowledge, 'topics')).toBeFocused();
  await page.keyboard.press('F2');
  await expect(nameField('topics')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(knowledge, 'topics')).toBeFocused();
  await page.keyboard.press('F2');
  await nameField('topics').fill('a/b');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(nameField('topics')).toBeVisible();
  // A name another entry has is refused by the host, and the field stays for another try.
  await nameField('topics').fill('table.csv');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row(knowledge, 'topics')).toBeVisible();
  expect(await disk('Knowledge_Base')).toEqual(['table.csv', 'topics']);
  expect(await disk('Knowledge_Base/topics')).toEqual(['memo.txt', '図表', '話題.md']);
  // On a Mac, where F2 is a brightness key, Return renames too, as in Finder.
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true }),
  );
  await row(knowledge, 'table.csv').focus();
  await page.keyboard.press('Enter');
  await expect(nameField('table.csv')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(row(knowledge, 'table.csv')).toBeVisible();
  await page.evaluate(() => delete (navigator as unknown as { platform?: string }).platform);

  // Tab stops once at each list of rows, however many it holds, and once more at the
  // actions of that row.
  const schema = panel.getByRole('region', { name: 'Schema', exact: true });
  const tabStops = async () => {
    const stops: { list: number; kind: string }[] = [];
    await panel.locator('.brain-home-link').focus();
    for (;;) {
      const stop = await page.evaluate(() => {
        const at = document.activeElement!;
        if (!at.closest('.brain-panel')) return undefined;
        const lists = [
          ...document.querySelectorAll('.brain-panel :is(.schema-group, .tree:not(.tree .tree))'),
        ].filter((list) => list.querySelector('.tree-row'));
        return {
          list: lists.findIndex((list) => list.contains(at)),
          kind: at.matches('.tree-row') ? 'row' : at.matches('.tree-action') ? 'action' : 'control',
        };
      });
      if (!stop) return stops;
      stops.push(stop);
      expect(stops.length).toBeLessThan(100);
      await page.keyboard.press('Tab');
    }
  };
  const expectOneStopEach = async (lists: number) => {
    const rows = await panel.locator('.tree-row').count();
    const stops = await tabStops();
    const at = (kind: string) => stops.filter((stop) => stop.kind === kind).map(({ list }) => list);
    console.log(`Explorer: ${stops.length} Tab stops, ${rows} rows in ${lists} lists`);
    expect(at('row')).toEqual([...Array(lists).keys()]);
    expect(new Set(at('action')).size).toBe(at('action').length);
    expect(rows).toBeGreaterThan(lists);
  };
  const focusedEntry = () =>
    page.evaluate(() => (document.activeElement as HTMLElement).dataset.entry);
  // The arrows reach every row on screen, across the levels, and stay at the ends.
  const expectArrowsReachAll = async (region: typeof knowledge) => {
    const shown = await region
      .locator('.tree-row')
      .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entry));
    await page.keyboard.press('Home');
    for (const entry of shown) {
      expect(await focusedEntry()).toBe(entry);
      await page.keyboard.press('ArrowDown');
    }
    expect(await focusedEntry()).toBe(shown.at(-1));
    for (const entry of [...shown].reverse()) {
      expect(await focusedEntry()).toBe(entry);
      await page.keyboard.press('ArrowUp');
    }
    expect(await focusedEntry()).toBe(shown[0]);
    await page.keyboard.press('End');
    expect(await focusedEntry()).toBe(shown.at(-1));
  };
  // Schema as settings holds a list for each kind that has rows.
  await mkdir(path.join(root, '.claude/rules'), { recursive: true });
  for (const name of ['first', 'second'])
    await writeFile(path.join(root, `.claude/rules/${name}.md`), `# ${name}\n`);
  await expect(row(schema, 'second.md')).toBeVisible();
  await expect(row(contents, '共有')).toBeVisible();
  await expectOneStopEach(5);
  await row(schema, 'first.md').focus();
  await page.keyboard.press('ArrowDown');
  await expect(row(schema, 'second.md')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(row(schema, 'first.md')).toBeFocused();
  await rm(path.join(root, '.claude'), { recursive: true });
  await expect(row(schema, 'first.md')).toHaveCount(0);

  await row(knowledge, 'topics').focus();
  await expectArrowsReachAll(knowledge);
  // Left closes an open folder and then goes to the one above; Right opens it and then
  // goes to its first row. A file has nothing to open.
  await row(knowledge, '話題').focus();
  await page.keyboard.press('ArrowRight');
  await expect(row(knowledge, '話題')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row(knowledge, 'topics')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row(knowledge, 'topics')).toHaveAttribute('aria-expanded', 'false');
  await expect(row(knowledge, '話題')).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(row(knowledge, 'Knowledge_Base')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  expect(path.dirname((await focusedEntry())!)).toBe('Knowledge_Base');
  await row(knowledge, 'topics').focus();
  await page.keyboard.press('ArrowRight');
  await expect(row(knowledge, '話題')).toBeVisible();
  await expect(row(knowledge, 'topics')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  expect(path.dirname((await focusedEntry())!)).toBe('Knowledge_Base/topics');
  // Enter and Space still press a row.
  await row(knowledge, 'topics').focus();
  await page.keyboard.press('Enter');
  await expect(row(knowledge, 'topics')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Space');
  await expect(row(knowledge, 'topics')).toHaveAttribute('aria-expanded', 'true');
  // Tab goes from the row to its own actions and then out of the tree, and back.
  await page.keyboard.press('Tab');
  const topicsActions = knowledge.getByRole('button', { name: 'topics の操作', exact: true });
  await expect(topicsActions).toBeFocused();
  await expect(topicsActions).toHaveCSS('opacity', '1');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement!.closest('.tree-item'))).toBe(false);
  await page.keyboard.press('Shift+Tab');
  await expect(topicsActions).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(row(knowledge, 'topics')).toBeFocused();

  // Schema's files and folders are renamed in place too; `.irori` keeps its name.
  await schema.getByRole('button', { name: 'ファイルとして表示', exact: true }).click();
  await expect(row(schema, 'AGENTS.md')).toBeVisible();
  // Without the file on show among its rows, a tree takes Tab at the first.
  await expect(schema.locator('.tree-row').first()).toHaveAttribute('tabindex', '0');
  await row(schema, 'AGENTS.md').click({ button: 'right' });
  await menuItem('名前を変更').click();
  await expect(nameField('AGENTS.md')).toBeFocused();
  await page.keyboard.type('CLAUDE');
  await page.keyboard.press('Enter');
  await expect(row(schema, 'CLAUDE.md')).toBeVisible();
  expect((await readdir(root)).includes('CLAUDE.md')).toBe(true);
  // Renaming and deleting are offered there: nothing is made or moved.
  await row(schema, '.agents').click({ button: 'right' });
  await expect(menuItem('名前を変更')).toBeVisible();
  await expect(menuItem('削除')).toBeVisible();
  await expect(menuItem('移動')).toHaveCount(0);
  await expect(menuItem('新しいフォルダ')).toHaveCount(0);
  await expect(menuItem('コピー')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await row(schema, '.agents').click();
  await row(schema, 'skills').click();
  await row(schema, 'draft-skill').focus();
  await page.keyboard.press('F2');
  await nameField('draft-skill').fill('review-skill');
  await page.keyboard.press('Enter');
  await expect(row(schema, 'review-skill')).toBeVisible();
  expect(await readdir(path.join(root, '.agents/skills'))).toEqual(['review-skill']);
  // Schema's files are one tree as the other layers are.
  await expectOneStopEach(3);
  await row(schema, 'skills').focus();
  await expectArrowsReachAll(schema);
  // The Delete key sends a Schema folder to the system trash.
  await row(schema, 'review-skill').focus();
  await page.keyboard.press('Delete');
  const schemaDeletion = page.getByRole('dialog', { name: '削除' });
  await expect(schemaDeletion).toContainText('フォルダを中身ごとシステムのゴミ箱に移します。');
  await schemaDeletion.getByRole('button', { name: 'ゴミ箱に移す', exact: true }).click();
  await expect(row(schema, 'review-skill')).toHaveCount(0);
  expect(await readdir(path.join(root, '.agents/skills'))).toEqual([]);
  await row(schema, '.irori').click({ button: 'right' });
  await expect(menuItem('パスをコピー')).toBeVisible();
  await expect(menuItem('名前を変更')).toHaveCount(0);
  await expect(menuItem('削除')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await schema.getByRole('button', { name: 'ファイルとして表示', exact: true }).click();

  // Every row copies its path, as a file manager's menu does: in full, or from the vault.
  const clipboardText = () => app.evaluate(({ clipboard }) => clipboard.readText());
  await row(knowledge, 'topics').click({ button: 'right' });
  await expect(menuItem('開く')).toHaveCount(0);
  await menuItem('相対パスをコピー').click();
  await expect.poll(clipboardText).toBe('Knowledge_Base/topics');
  // The copy says it is done, as the other file actions do (#940).
  const statusLine = page.getByRole('contentinfo').getByRole('status');
  await expect(statusLine).toHaveText('相対パスをコピーしました');
  await row(knowledge, 'table.csv').click({ button: 'right' });
  await expect(menuItem('開く')).toBeVisible();
  await menuItem('パスをコピー').click();
  await expect.poll(clipboardText).toBe(path.join(root, 'Knowledge_Base', 'table.csv'));
  await expect(statusLine).toHaveText('パスをコピーしました');
  // A copy that fails tells its error instead of passing in silence.
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const original = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('irori')!;
    let refuse = true;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', (event, method, ...args) => {
      if (method === 'copyEntryPath' && refuse) {
        refuse = false;
        return { ok: false, error: 'Error: クリップボードに書き込めません。' };
      }
      return original(event, method, ...args);
    });
  });
  await row(knowledge, 'topics').click({ button: 'right' });
  await menuItem('パスをコピー').click();
  const copyError = page
    .locator('.error[role="alert"]')
    .filter({ hasText: 'クリップボードに書き込めません。' });
  await expect(copyError).toBeVisible();
  await copyError.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(copyError).toHaveCount(0);

  // A connected folder takes folders too, and files brought in from elsewhere.
  await expect(row(contents, '共有')).toBeVisible();
  await row(contents, '共有').click({ button: 'right' });
  await menuItem('新しいフォルダ').click();
  await page.getByRole('textbox', { name: 'フォルダ名' }).fill('2026');
  await page.getByRole('button', { name: '作成', exact: true }).click();
  await expect.poll(async () => (await readdir(shared)).sort()).toEqual(['2026', 'old.md']);
  // Held under a drag from the file manager, a closed folder opens; files dropped
  // there are copied in, keeping both where a name is taken.
  await writeFile(path.join(shared, '2026', 'a.txt'), 'before');
  const drag = (type: string, names: string[]) =>
    row(contents, '2026').evaluate(
      (target, { type, names }) => {
        const transfer = new DataTransfer();
        for (const name of names) transfer.items.add(new File([name], name));
        target.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      },
      { type, names },
    );
  await expect(row(contents, '2026')).toHaveAttribute('aria-expanded', 'false');
  await drag('dragover', ['a.txt']);
  await expect(row(contents, '2026')).toHaveAttribute('aria-expanded', 'true');
  await drag('drop', ['a.txt', 'b.csv']);
  await expect
    .poll(async () => (await readdir(path.join(shared, '2026'))).sort())
    .toEqual(['a 2.txt', 'a.txt', 'b.csv']);
  expect(await readFile(path.join(shared, '2026', 'a.txt'), 'utf8')).toBe('before');
  await expect(page.getByRole('contentinfo')).toContainText('2 件のファイルを追加');
  // A file of any size comes in whole, past the 100 MiB once refused. The page
  // builds the same bytes as the check below.
  const large = 120 * 1024 * 1024 + 3;
  await row(contents, '2026').evaluate((target, size) => {
    const bytes = new Uint8Array(size);
    for (let index = 0; index < size; index++) bytes[index] = (index * 7) % 251;
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'deck.pptx'));
    target.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
    );
  }, large);
  await expect(page.getByRole('contentinfo')).toContainText('1 件のファイルを追加', {
    timeout: 60_000,
  });
  const copied = await readFile(path.join(shared, '2026', 'deck.pptx'));
  expect(copied.length).toBe(large);
  expect(copied.every((byte, index) => byte === (index * 7) % 251)).toBe(true);
  await row(contents, '共有').click({ button: 'right' });
  const chooser = page.waitForEvent('filechooser');
  await menuItem('ファイルを追加…').click();
  // Playwright hands Electron's file input bytes, not a path.
  await (
    await chooser
  ).setFiles({
    name: 'scan.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%fixture\n'),
  });
  await expect
    .poll(async () => (await readdir(shared)).sort())
    .toEqual(['2026', 'old.md', 'scan.pdf']);
  expect(await readFile(path.join(shared, 'scan.pdf'), 'utf8')).toBe('%PDF-1.4\n%fixture\n');

  // Copy and paste, as in a file manager. The keyboard's copy puts the file's full
  // path on the system's clipboard too; a paste on a folder copies into it.
  const at = (region: typeof knowledge, entry: string) =>
    region.locator(`button[data-entry="${entry}"]`);
  await at(knowledge, 'Knowledge_Base/table.csv').focus();
  await page.keyboard.press('ControlOrMeta+C');
  await expect.poll(clipboardText).toBe(path.join(root, 'Knowledge_Base', 'table.csv'));
  await at(knowledge, 'Knowledge_Base/topics').focus();
  await page.keyboard.press('ControlOrMeta+V');
  await expect
    .poll(() => disk('Knowledge_Base/topics'))
    .toEqual(['memo.txt', 'table.csv', '図表', '話題.md']);
  await expect(page.getByRole('contentinfo')).toContainText('table.csv をコピーしました');
  // On a file, the paste goes beside it under a free name; the original stays.
  await at(knowledge, 'Knowledge_Base/table.csv').focus();
  await page.keyboard.press('ControlOrMeta+V');
  await expect.poll(() => disk('Knowledge_Base')).toEqual(['table 2.csv', 'table.csv', 'topics']);
  // A folder copied from its menu and pasted from the knowledge folder's.
  await at(knowledge, 'Knowledge_Base/topics/図表').click({ button: 'right' });
  await menuItem('コピー').click();
  await row(knowledge, 'Knowledge_Base').click({ button: 'right' });
  await menuItem('貼り付け').click();
  await expect
    .poll(() => disk('Knowledge_Base'))
    .toEqual(['table 2.csv', 'table.csv', 'topics', '図表']);
  // A cut row dims until its paste moves it.
  await at(knowledge, 'Knowledge_Base/table 2.csv').click({ button: 'right' });
  await menuItem('切り取り').click();
  await expect(at(knowledge, 'Knowledge_Base/table 2.csv')).toHaveClass(/\bcut\b/);
  await at(knowledge, 'Knowledge_Base/図表').focus();
  await page.keyboard.press('ControlOrMeta+V');
  await expect.poll(() => disk('Knowledge_Base')).toEqual(['table.csv', 'topics', '図表']);
  expect(await disk('Knowledge_Base/図表')).toEqual(['table 2.csv']);
  // A file of a connected folder copies into knowledge.
  await at(contents, 'contents/共有/old.md').click({ button: 'right' });
  await menuItem('コピー').click();
  await at(knowledge, 'Knowledge_Base/topics').click({ button: 'right' });
  await menuItem('貼り付け').click();
  await expect.poll(() => disk('Knowledge_Base/topics')).toContain('old.md');
  expect(await readFile(path.join(root, 'Knowledge_Base/topics/old.md'), 'utf8')).toBe('# Old\n');
  // Both menus on a file paste beside it, without offering folder-only actions.
  await row(knowledge, 'memo.txt').click({ button: 'right' });
  await expect(menuItem('貼り付け')).toBeVisible();
  await expect(menuItem('新しいファイル')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await row(knowledge, 'memo.txt の操作').click();
  await menuItem('貼り付け').click();
  await expect.poll(() => disk('Knowledge_Base/topics')).toContain('old 2.md');
  expect(await readFile(path.join(root, 'Knowledge_Base/topics/old 2.md'), 'utf8')).toBe('# Old\n');
  // Files copied in the file manager come in on a paste, as a drop's do. The page
  // stands in for the system's clipboard with the paste event it would send.
  await at(knowledge, 'Knowledge_Base/topics').evaluate((target) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['pasted'], 'clip.txt', { type: 'text/plain' }));
    target.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }),
    );
  });
  await expect.poll(() => disk('Knowledge_Base/topics')).toContain('clip.txt');
  // The file is there before its bytes are.
  await expect
    .poll(() => readFile(path.join(root, 'Knowledge_Base/topics/clip.txt'), 'utf8'))
    .toBe('pasted');

  // A closed folder opens under a drag only while the drag stays on it: moving on to a
  // row of another level before it opens leaves it closed.
  await mkdir(path.join(root, 'Knowledge_Base/spring/inner'), { recursive: true });
  await panel.getByRole('button', { name: 'エクスプローラーを更新', exact: true }).click();
  await row(knowledge, 'spring').click();
  await expect(row(knowledge, 'inner')).toHaveAttribute('aria-expanded', 'false');
  const dragOver = (entry: string) =>
    at(knowledge, entry).evaluate((target) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['x'], 'x.txt'));
      target.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
    });
  await dragOver('Knowledge_Base/spring/inner');
  await dragOver('Knowledge_Base/table.csv');
  await page.waitForTimeout(1200);
  await expect(row(knowledge, 'inner')).toHaveAttribute('aria-expanded', 'false');

  // A note twenty folders down still shows its name: the indentation narrows with depth.
  const chain = Array.from(
    { length: 20 },
    (_, index) => `level${String(index + 1).padStart(2, '0')}`,
  );
  await mkdir(path.join(root, 'Knowledge_Base', ...chain), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', ...chain, 'bottom.md'), '# Bottom\n');
  await panel.getByRole('button', { name: 'エクスプローラーを更新', exact: true }).click();
  for (const name of chain) await row(knowledge, name).click();
  await expect(row(knowledge, 'bottom')).toBeVisible();
  // A nested row shows its full filename and reveals only its own action.
  const bottom = row(knowledge, 'bottom');
  await expect(bottom.locator('.filename')).toHaveAttribute('title', 'bottom.md');
  await bottom.hover();
  const action = row(knowledge, 'bottom.md の操作');
  await expect(action).toHaveCSS('opacity', '1');
  await expect(row(knowledge, 'level20 の操作')).toHaveCSS('opacity', '0');
  await action.hover();
  await expect(action).toHaveCSS('opacity', '1');
  const nameWidth = (name: string) =>
    row(knowledge, name)
      .locator('.filename')
      .evaluate((element) => element.getBoundingClientRect().width);
  expect(await nameWidth('bottom')).toBeGreaterThan(30);
  expect(await nameWidth('level20')).toBeGreaterThan(30);
  // Rows deeper than the full steps still step in.
  const left = (name: string) =>
    row(knowledge, name)
      .locator('.tree-icon')
      .evaluate((element) => element.getBoundingClientRect().left);
  expect(await left('level10')).toBeGreaterThan(await left('level09'));
  await page.screenshot({ path: 'test-results/explorer-deep.png' });

  // Select all outside a field or the note marks none of the interface: not the skip
  // link, the rail's labels, the tree's rows or the stage's tabs. The note still selects.
  await row(knowledge, 'bottom').click();
  const note = page.locator('.stage .ProseMirror');
  await expect(note).toContainText('Bottom');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ControlOrMeta+A');
  const selected = await page.evaluate(() => getSelection()!.toString());
  for (const chrome of ['編集領域へ移動', 'ワークスペースを選択', 'table.csv', 'level20'])
    expect(selected).not.toContain(chrome);
  expect(
    await note.evaluate((element) => {
      getSelection()!.selectAllChildren(element);
      return getSelection()!.toString();
    }),
  ).toContain('Bottom');
  await page.evaluate(() => getSelection()!.removeAllRanges());

  // A right click in the note shows the platform's text menu; one on a row keeps the
  // row's own menu and shows no other. The native menu is recorded, not shown.
  await app.evaluate(({ Menu }) => {
    const shown: string[][] = [];
    Object.assign(globalThis, { shownMenus: shown });
    Menu.prototype.popup = function (this: Electron.Menu) {
      shown.push(this.items.map((item) => item.label));
    };
  });
  const shownMenus = () =>
    app.evaluate(() => (globalThis as unknown as { shownMenus: string[][] }).shownMenus);
  await note.click({ button: 'right' });
  await expect.poll(shownMenus).toEqual([['切り取り', 'コピー', '貼り付け', '', 'すべて選択']]);
  await row(knowledge, 'bottom').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '名前を変更' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await shownMenus()).toHaveLength(1);

  expect(errors).toEqual([]);
  await writeFile(
    'test-results/explorer-ui-smoke.json',
    JSON.stringify(
      {
        checks: [
          'new files from home, the heading and the shortcut keep their names, open for editing and never replace a file',
          'a right click on a knowledge folder makes a folder and a file of any kind in it',
          'renaming a knowledge folder from its row menu edits its name in place and rewrites the links into it',
          'F2 renames a file in place with its extension outside the selection, and a note by its title',
          'on a Mac, Return renames a row in place as F2 does',
          'Escape keeps the name; an invalid or taken name is refused beside the field',
          "Schema's files and folders rename in place and delete to the trash; .irori offers neither",
          'dragging a file onto a folder moves it there',
          'a file dropped from the file manager is copied into the folder',
          "a note deleted with the Delete key goes to irori's deleted notes",
          'the knowledge folder itself offers no rename',
          'a connected folder takes a new folder and files brought in from elsewhere',
          'a closed folder opens under a drag; dropped files keep both on a taken name',
          'a dropped file over 100 MiB comes in whole',
          'the keyboard copies a file and pastes it into a folder, or beside a file under a free name',
          "a folder copied from its menu pastes from another folder's menu",
          'a cut row dims and its paste moves it',
          'a file of a connected folder copies into knowledge',
          'the file row menu and right click offer paste beside the file',
          'files pasted from the system clipboard come in as a drop does',
          'no row holds its menu items before the menu opens',
          'a closed folder left by a drag before it opens stays closed',
          'a note twenty folders deep shows its full filename on hover and only its own action',
          'select all marks none of the interface, and the note still selects',
          "a right click in a note shows the platform's text menu, and a row's keeps its own",
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log('Explorer UI checks passed.');
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
