import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { CloudService } from '../src/cloud/service';
import { SettingsService } from '../src/host/settings';
import { broughtChunkBytes } from '../src/domain/connections';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

// The explorer as a file manager: folders and files of any kind in knowledge and in a
// connected folder, renamed in place, moved by dragging and deleted, with links
// following; Schema's files renamed in place too, and its folders deleted.
if (process.platform === 'win32')
  skip('Explorer UI fixture uses POSIX links; Windows remains unverified here.');
const base = await mkdtemp(path.join(tmpdir(), 'irori explorer UI 日本語 '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const root = path.join(base, 'KB');
await mkdir(path.join(root, 'Knowledge_Base/notes'), { recursive: true });
const space = await files.register(root, '整理KB', 'personal');
await writeFile(path.join(root, 'Knowledge_Base/notes/topic.md'), '# Topic\n');
await writeFile(path.join(root, 'Knowledge_Base/notes/memo.txt'), 'memo');
await writeFile(path.join(root, 'Knowledge_Base/home.md'), '# Home\n\n[topic](notes/topic.md)\n');
await mkdir(path.join(root, '.agents/skills/draft-skill'), { recursive: true });
await writeFile(path.join(root, '.agents/skills/draft-skill/SKILL.md'), '# Draft\n');
await writeFile(path.join(root, 'AGENTS.md'), '# Agents\n');
const shared = path.join(base, 'Box', '資料');
await mkdir(path.join(shared, '2026'), { recursive: true });
await writeFile(path.join(shared, '2026', 'a.txt'), 'before');
await writeFile(path.join(shared, 'old.md'), '# Old\n');
// Where the stand-in for the system's trash puts what is deleted.
const trash = path.join(base, 'trash');
await mkdir(trash);
await new CloudService(files).addLocal({
  scopeId: space.scopeId,
  path: shared,
  contentsRoot: 'contents',
  name: '共有',
  access: 'read-write',
});
// One that is connected to be read only.
const readOnly = path.join(base, 'Box', '参照');
await mkdir(readOnly);
await writeFile(path.join(readOnly, 'source.txt'), 'source');
await new CloudService(files).addLocal({
  scopeId: space.scopeId,
  path: readOnly,
  contentsRoot: 'contents',
  name: '参照',
  access: 'read-only',
});

// The Schema layer shows with the vault agent on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    ...holdingRequests,
    '.',
  ],
  env,
});
const requests = windowRequests(() => app);
const errors: string[] = [];
try {
  const page = await firstWindow(app);
  // Not every test machine has a system trash, and a person's clipboard is not the test's:
  // stand-ins take what irori hands to either.
  await app.evaluate(({ clipboard, shell }, trash) => {
    shell.trashItem = async (filename) => {
      const { rename } = process.getBuiltinModule('node:fs/promises');
      const { basename, join } = process.getBuiltinModule('node:path');
      await rename(filename, join(trash, basename(filename)));
    };
    const copies: string[] = [];
    const revealed: string[] = [];
    Object.assign(globalThis, { copies, revealed });
    shell.showItemInFolder = (filename) => void revealed.push(filename);
    clipboard.writeText = async (text) => void copies.push(text);
  }, trash);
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
  // Reads the lists again at once, for what the test itself wrote on disk.
  const refresh = () =>
    panel.getByRole('button', { name: 'エクスプローラーを更新', exact: true }).click();

  // The home offers files directly, anywhere in the vault. A new file takes no Markdown
  // extension or note template.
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
  // With no file open, ページ shows the vault's home.
  await page.getByRole('button', { name: 'ページ', exact: true }).click();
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

  // A right click on a folder makes a folder in it, then a file of any kind in that one.
  await expect(row(knowledge, 'notes')).toBeVisible();
  await row(knowledge, 'notes').click({ button: 'right' });
  await menuItem('新しいフォルダ').click();
  await page.getByRole('textbox', { name: 'フォルダ名' }).fill(' 図表 ');
  await page.getByRole('button', { name: '作成', exact: true }).click();
  await expect(row(knowledge, '図表')).toBeVisible();
  expect(await disk('Knowledge_Base/notes')).toEqual(['memo.txt', 'topic.md', '図表']);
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

  // Dragging a file onto a folder moves it there. The renamed folder opens again
  // by itself: the file on the page is inside it, and the explorer follows it.
  await expect(row(knowledge, 'data.csv')).toHaveAttribute('aria-current', 'page');
  await row(knowledge, 'data.csv').dragTo(row(knowledge, 'Knowledge_Base'));
  await expect.poll(() => disk('Knowledge_Base')).toEqual(['data.csv', 'home.md', 'topics']);

  // A note deleted from the keyboard goes to irori's deleted notes.
  await row(knowledge, 'home').focus();
  await page.keyboard.press('Delete');
  const deletion = page.getByRole('dialog', { name: '削除' });
  await expect(deletion).toContainText('home.md');
  await deletion.getByRole('button', { name: '削除済みに移す', exact: true }).click();
  await expect(row(knowledge, 'home')).toHaveCount(0);
  expect(await disk('Knowledge_Base')).toEqual(['data.csv', 'topics']);

  // ⌘+Backspace, a Mac's Delete, asks about the row in focus; given up, nothing is deleted.
  await row(knowledge, 'data.csv').focus();
  await page.keyboard.press('Meta+Backspace');
  await expect(deletion).toContainText('data.csv');
  await deletion.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(deletion).toHaveCount(0);
  expect(await disk('Knowledge_Base')).toEqual(['data.csv', 'topics']);
  expect(await readdir(trash)).toEqual([]);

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
  await expect(panel.getByRole('alert')).toContainText('使用できない文字');
  await expect(nameField('topics')).toBeVisible();
  // A name another entry has is refused by the host, and the field stays for another try.
  await nameField('topics').fill('table.csv');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('同じ名前');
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
  const focusedEntry = () =>
    page.evaluate(() => (document.activeElement as HTMLElement).dataset.entry);
  // Schema as settings holds a list for each kind that has rows.
  await mkdir(path.join(root, '.claude/rules'), { recursive: true });
  for (const name of ['first', 'second'])
    await writeFile(path.join(root, `.claude/rules/${name}.md`), `# ${name}\n`);
  await refresh();
  await expect(row(schema, 'second.md')).toBeVisible();
  await expect(row(contents, '共有')).toBeVisible();
  const lists = 5;
  const stops = await tabStops();
  const stopsAt = (kind: string) =>
    stops.filter((stop) => stop.kind === kind).map(({ list }) => list);
  expect(stopsAt('row')).toEqual([...Array(lists).keys()]);
  expect(new Set(stopsAt('action')).size).toBe(stopsAt('action').length);
  expect(await panel.locator('.tree-row').count()).toBeGreaterThan(lists);
  await row(schema, 'first.md').focus();
  await page.keyboard.press('ArrowDown');
  await expect(row(schema, 'second.md')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(row(schema, 'first.md')).toBeFocused();
  await rm(path.join(root, '.claude'), { recursive: true });
  await refresh();
  await expect(row(schema, 'first.md')).toHaveCount(0);

  // The arrows reach every row on screen, across the levels, and stay at the ends.
  await row(knowledge, 'topics').focus();
  const shown = await knowledge
    .locator('.tree-row')
    .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.entry));
  await page.keyboard.press('Home');
  for (const entry of shown) {
    await expect.poll(focusedEntry).toBe(entry);
    await page.keyboard.press('ArrowDown');
  }
  for (const entry of [...shown].reverse()) {
    await expect.poll(focusedEntry).toBe(entry);
    await page.keyboard.press('ArrowUp');
  }
  await expect.poll(focusedEntry).toBe(shown[0]);
  await page.keyboard.press('End');
  await expect.poll(focusedEntry).toBe(shown.at(-1));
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
  await expect.poll(async () => path.dirname((await focusedEntry()) ?? '')).toBe('Knowledge_Base');
  await row(knowledge, 'topics').focus();
  await page.keyboard.press('ArrowRight');
  await expect(row(knowledge, '話題')).toBeVisible();
  await expect(row(knowledge, 'topics')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => path.dirname((await focusedEntry()) ?? ''))
    .toBe('Knowledge_Base/topics');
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
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement!.closest('.tree-item')))
    .toBe(false);
  await page.keyboard.press('Shift+Tab');
  await expect(topicsActions).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(row(knowledge, 'topics')).toBeFocused();

  // Schema's files are renamed in place too.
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
  // The Delete key sends a Schema folder to the system trash, whole. The note deleted
  // above did not go there.
  await row(schema, '.agents').click();
  await row(schema, 'skills').click();
  await row(schema, 'draft-skill').focus();
  await page.keyboard.press('Delete');
  const schemaDeletion = page.getByRole('dialog', { name: '削除' });
  await expect(schemaDeletion).toContainText('フォルダを中身ごとシステムのゴミ箱に移します。');
  await schemaDeletion.getByRole('button', { name: 'ゴミ箱に移す', exact: true }).click();
  await expect(row(schema, 'draft-skill')).toHaveCount(0);
  expect(await disk('.agents/skills')).toEqual([]);
  expect(await readdir(trash)).toEqual(['draft-skill']);
  expect(await readFile(path.join(trash, 'draft-skill', 'SKILL.md'), 'utf8')).toBe('# Draft\n');
  await schema.getByRole('button', { name: 'ファイルとして表示', exact: true }).click();

  // Every row copies its path, as a file manager's menu does: in full, or from the vault.
  const copies = () => app.evaluate(() => (globalThis as unknown as { copies: string[] }).copies);
  const tablePath = path.join(root, 'Knowledge_Base', 'table.csv');
  await row(knowledge, 'topics').click({ button: 'right' });
  await expect(menuItem('開く')).toHaveCount(0);
  await menuItem('相対パスをコピー').click();
  await expect.poll(copies).toEqual(['Knowledge_Base/topics']);
  // The copy says it is done, as the other file actions do (#940).
  const statusLine = page.getByRole('contentinfo').getByRole('status');
  await expect(statusLine).toHaveText('相対パスをコピーしました');
  await row(knowledge, 'table.csv').click({ button: 'right' });
  await expect(menuItem('開く')).toBeVisible();
  await menuItem('パスをコピー').click();
  await expect.poll(copies).toEqual(['Knowledge_Base/topics', tablePath]);
  await expect(statusLine).toHaveText('パスをコピーしました');
  // A copy that fails tells its error instead of passing in silence.
  await requests.refuseNext('copyEntryPath', 'Error: クリップボードに書き込めません。');
  await row(knowledge, 'topics').click({ button: 'right' });
  await menuItem('パスをコピー').click();
  const copyError = page
    .locator('.error[role="alert"]')
    .filter({ hasText: 'クリップボードに書き込めません。' });
  await expect(copyError).toBeVisible();
  await copyError.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(copyError).toHaveCount(0);

  // The file manager is asked for the row's own file, one of a connected folder where it
  // really lies.
  const reveal = menuItem(
    process.platform === 'darwin' ? 'Finder で表示' : 'ファイルマネージャーで表示',
  );
  const revealed = () =>
    app.evaluate(() => (globalThis as unknown as { revealed: string[] }).revealed);
  await row(contents, '参照').click();
  await row(knowledge, 'table.csv').click({ button: 'right' });
  await reveal.click();
  await expect.poll(revealed).toEqual([tablePath]);
  await row(contents, 'source.txt').click({ button: 'right' });
  // A row that is to be read only offers to copy it and nothing that would change it, and
  // takes none of the keys that would.
  await expect(page.getByRole('menuitem')).toHaveText([
    '開く',
    'コピー',
    'パスをコピー',
    '相対パスをコピー',
    /で表示$/,
  ]);
  await reveal.click();
  await expect.poll(revealed).toEqual([tablePath, path.join(readOnly, 'source.txt')]);
  await row(contents, 'source.txt').focus();
  for (const key of ['F2', 'Delete', 'ControlOrMeta+X']) await page.keyboard.press(key);
  await page.keyboard.press('ArrowUp');
  await expect(row(contents, '参照')).toBeFocused();
  await expect(nameField('source.txt')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: '削除' })).toHaveCount(0);
  await expect(row(contents, 'source.txt')).not.toHaveClass(/\bcut\b/);
  await row(contents, '参照').click();

  // An entry irori cannot open says why, and what is on show stays.
  execFileSync('mkfifo', [path.join(root, 'Knowledge_Base/pipe.md')]);
  await refresh();
  const onShow = page.locator('.crumbs');
  const before = (await onShow.textContent())!;
  const pipe = knowledge.getByRole('button', { name: /^pipe 利用不可$/ });
  const why = (await pipe.locator('.badge').getAttribute('title'))!;
  expect(why).toContain('通常のファイルではない');
  await pipe.click();
  await expect(statusLine).toHaveText(why);
  await expect(onShow).toHaveText(before);
  await expect(pipe).not.toHaveAttribute('aria-current', 'page');
  await rm(path.join(root, 'Knowledge_Base/pipe.md'));

  // A folder with more entries than a list takes says how many it leaves out.
  await mkdir(path.join(root, 'Knowledge_Base/big'));
  await refresh();
  await requests.hold('entries', 'asked', 'Knowledge_Base/big');
  await row(knowledge, 'big').click();
  await requests.waiting(1);
  await requests.answerWaiting(0, {
    ok: true,
    value: [
      {
        name: 'first.txt',
        path: 'Knowledge_Base/big/first.txt',
        directory: false,
        layer: 'Knowledge_Base',
        note: false,
        more: 1234,
      },
    ],
  });
  await expect(row(knowledge, 'first.txt')).toBeVisible();
  await expect(knowledge).toContainText('ほか 1234 件は一覧に表示していません。');
  await requests.release();
  await rm(path.join(root, 'Knowledge_Base/big'), { recursive: true });
  await refresh();
  await expect(row(knowledge, 'big')).toHaveCount(0);

  // Held under a drag from the file manager, a closed folder opens; files dropped
  // there are copied in, keeping both where a name is taken.
  await row(contents, '共有').click();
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
  // A file crosses to the host in pieces, and comes in whole: two full pieces and a rest.
  // The page builds the same bytes as the check below.
  const large = 2 * broughtChunkBytes + 3;
  await row(contents, '2026').evaluate((target, size) => {
    const bytes = new Uint8Array(size);
    for (let index = 0; index < size; index++) bytes[index] = (index * 7) % 251;
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'deck.pptx'));
    target.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
    );
  }, large);
  await expect(page.getByRole('contentinfo')).toContainText('1 件のファイルを追加');
  const copied = await readFile(path.join(shared, '2026', 'deck.pptx'));
  expect(copied.length).toBe(large);
  expect(copied.every((byte, index) => byte === (index * 7) % 251)).toBe(true);
  // One that is cut short while it crosses is refused and leaves nothing: not half a file that
  // looks like the whole one.
  const held = (await readdir(path.join(shared, '2026'))).sort();
  await row(contents, '2026').evaluate((target, size) => {
    const slice = File.prototype.slice;
    File.prototype.slice = function (this: File, start = 0, end = this.size) {
      return slice.call(this, start, start ? end - 1 : end);
    };
    Object.assign(window, { wholeSlice: slice });
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(size)], 'shrinks.bin'));
    target.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
    );
  }, large);
  const shrank = page
    .locator('.error[role="alert"]')
    .filter({ hasText: 'shrinks.bin の大きさが変わりました。' });
  await expect(shrank).toBeVisible();
  await page.evaluate(() => {
    File.prototype.slice = (window as unknown as { wholeSlice: File['slice'] }).wholeSlice;
  });
  await shrank.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(shrank).toHaveCount(0);
  expect((await readdir(path.join(shared, '2026'))).sort()).toEqual(held);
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
  // A file is listed before its bytes are there.
  await expect
    .poll(() => readFile(path.join(shared, 'scan.pdf'), 'utf8').catch(() => undefined))
    .toBe('%PDF-1.4\n%fixture\n');
  expect((await readdir(shared)).sort()).toEqual(['2026', 'old.md', 'scan.pdf']);

  // Copy and paste, as in a file manager. The keyboard's copy puts the file's full
  // path on the system's clipboard too; a paste on a folder copies into it.
  const at = (region: typeof knowledge, entry: string) =>
    region.locator(`button[data-entry="${entry}"]`);
  await at(knowledge, 'Knowledge_Base/table.csv').focus();
  await page.keyboard.press('ControlOrMeta+C');
  await expect.poll(copies).toEqual(['Knowledge_Base/topics', tablePath, tablePath]);
  await at(knowledge, 'Knowledge_Base/topics').focus();
  await page.keyboard.press('ControlOrMeta+V');
  await expect
    .poll(() => disk('Knowledge_Base/topics'))
    .toEqual(['memo.txt', 'table.csv', '図表', '話題.md']);
  await expect(page.getByRole('contentinfo')).toContainText('table.csv をコピーしました');
  // A cut row dims until its paste moves it.
  await at(knowledge, 'Knowledge_Base/topics/table.csv').click({ button: 'right' });
  await menuItem('切り取り').click();
  await expect(at(knowledge, 'Knowledge_Base/topics/table.csv')).toHaveClass(/\bcut\b/);
  await at(knowledge, 'Knowledge_Base/topics/図表').focus();
  await page.keyboard.press('ControlOrMeta+V');
  await expect.poll(() => disk('Knowledge_Base/topics/図表')).toEqual(['table.csv']);
  expect(await disk('Knowledge_Base/topics')).toEqual(['memo.txt', '図表', '話題.md']);
  // Cut from the keyboard, a file moves with the first paste. A second one takes nothing,
  // not even another file that stands by then where the first was.
  const inTopics = (rel: string) => at(knowledge, `Knowledge_Base/topics/${rel}`);
  const cutFile = path.join(root, 'Knowledge_Base/topics/図表/cut.txt');
  await writeFile(cutFile, 'first');
  await refresh();
  await expect(inTopics('図表/cut.txt')).toBeVisible();
  await inTopics('図表/cut.txt').focus();
  await page.keyboard.press('ControlOrMeta+X');
  await expect(inTopics('図表/cut.txt')).toHaveClass(/\bcut\b/);
  await at(knowledge, 'Knowledge_Base/topics').focus();
  await page.keyboard.press('ControlOrMeta+V');
  await expect(inTopics('cut.txt')).toBeVisible();
  await expect(inTopics('図表/cut.txt')).toHaveCount(0);
  await writeFile(cutFile, 'second');
  await at(knowledge, 'Knowledge_Base').focus();
  await page.keyboard.press('ControlOrMeta+V');
  // A cut does not move between knowledge and a connected folder: it says so, and the file
  // stays where it is.
  await inTopics('memo.txt').focus();
  await page.keyboard.press('ControlOrMeta+X');
  await expect(inTopics('memo.txt')).toHaveClass(/\bcut\b/);
  await row(contents, '2026').focus();
  await page.keyboard.press('ControlOrMeta+V');
  const notHere = page
    .locator('.error[role="alert"]')
    .filter({ hasText: '切り取った項目はここには移動できません。コピーしてください。' });
  await expect(notHere).toBeVisible();
  await notHere.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(notHere).toHaveCount(0);
  // A file of a connected folder copies into knowledge.
  await at(contents, 'contents/共有/old.md').click({ button: 'right' });
  await menuItem('コピー').click();
  await at(knowledge, 'Knowledge_Base/topics').click({ button: 'right' });
  await menuItem('貼り付け').click();
  const topicsFile = (name: string) =>
    readFile(path.join(root, 'Knowledge_Base/topics', name), 'utf8').catch(() => undefined);
  await expect.poll(() => topicsFile('old.md')).toBe('# Old\n');
  // The vault's files change one after another, so what the pastes before it did is done.
  expect(await disk('Knowledge_Base/topics')).toEqual([
    'cut.txt',
    'memo.txt',
    'old.md',
    '図表',
    '話題.md',
  ]);
  expect(await topicsFile('cut.txt')).toBe('first');
  expect(await readFile(cutFile, 'utf8')).toBe('second');
  expect(await disk('Knowledge_Base/topics/図表')).toEqual(['cut.txt', 'table.csv']);
  expect((await readdir(path.join(shared, '2026'))).sort()).toEqual(held);
  // A file's menu pastes beside it, without offering what only a folder takes.
  await row(knowledge, 'memo.txt').click({ button: 'right' });
  await expect(menuItem('貼り付け')).toBeVisible();
  await expect(menuItem('新しいファイル')).toHaveCount(0);
  await menuItem('貼り付け').click();
  await expect.poll(() => topicsFile('old 2.md')).toBe('# Old\n');
  // Files copied in the file manager come in on a paste, as a drop's do. The page
  // stands in for the system's clipboard with the paste event it would send.
  await at(knowledge, 'Knowledge_Base/topics').evaluate((target) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['pasted'], 'clip.txt', { type: 'text/plain' }));
    target.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }),
    );
  });
  await expect.poll(() => topicsFile('clip.txt')).toBe('pasted');

  // A closed folder opens under a drag only while the drag stays on it: moving on to a
  // row of another level before it opens leaves it closed.
  await mkdir(path.join(root, 'Knowledge_Base/spring/inner'), { recursive: true });
  await refresh();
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
  // A folder of another tree, held under a drag from now on, opens after the first would have.
  await row(contents, '2026').click();
  await expect(row(contents, '2026')).toHaveAttribute('aria-expanded', 'false');
  await drag('dragover', ['x.txt']);
  await expect(row(contents, '2026')).toHaveAttribute('aria-expanded', 'true');
  await expect(row(knowledge, 'inner')).toHaveAttribute('aria-expanded', 'false');

  // A note twenty folders down still shows its name: the indentation narrows with depth.
  const chain = Array.from(
    { length: 20 },
    (_, index) => `level${String(index + 1).padStart(2, '0')}`,
  );
  await mkdir(path.join(root, 'Knowledge_Base', ...chain), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', ...chain, 'bottom.md'), '# Bottom\n');
  await refresh();
  for (const name of chain) await row(knowledge, name).click();
  await expect(row(knowledge, 'bottom')).toBeVisible();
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
  const textMenu = ['切り取り', 'コピー', '貼り付け', '', 'すべて選択'];
  await note.click({ button: 'right' });
  await expect.poll(shownMenus).toEqual([textMenu]);
  await row(knowledge, 'bottom').click({ button: 'right' });
  await expect(menuItem('名前を変更')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menuItem('名前を変更')).toHaveCount(0);
  // The note's next menu comes after any the row had shown.
  await note.click({ button: 'right' });
  await expect.poll(shownMenus).toEqual([textMenu, textMenu]);

  expect(errors).toEqual([]);
  console.log('Explorer UI checks passed.');
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
