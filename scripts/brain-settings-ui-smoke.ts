import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// A brain's name, category, icon and colour are chosen in one sheet and kept in
// the KB's .irori/scope.json, so they survive a restart and travel with the KB.
const base = await mkdtemp(path.join(tmpdir(), 'irori brain settings UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const roots: string[] = [];
for (const name of ['Product', 'Research']) {
  const root = path.join(base, name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', 'note.md'), `# ${name}\n`);
  roots.push(root);
}
const product = await files.register(roots[0], 'Product', 'team');
const research = await files.register(roots[1], 'Research', 'personal');
await new WorkspaceService(files).save('Lab', [product.scopeId, research.scopeId]);
const scope = async () =>
  JSON.parse(await readFile(path.join(roots[0], '.irori', 'scope.json'), 'utf8'));
// A one-pixel PNG.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
const errors: string[] = [];
let app = await launch();
try {
  let page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  const rail = page.getByRole('navigation', { name: 'vault' });
  const sheet = page.getByRole('dialog', { name: 'vault の設定' });
  await expect(page.locator('.brain-panel').getByRole('button', { name: / の設定$/ })).toHaveCount(
    0,
  );
  const open = async () => {
    await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
    await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
    await expect(sheet).toBeVisible();
  };

  const close = async () => {
    await sheet.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(sheet).toHaveCount(0);
  };
  // A change applies as it is made; its row is ticked once the file holds it.
  const saved = () => expect(sheet.locator('.saved-mark')).toBeVisible();

  // Name, no category, a symbol and a colour, with no button to press.
  await open();
  await expect(sheet.getByRole('button', { name: /保存|キャンセル/ })).toHaveCount(0);
  const category = sheet.getByRole('combobox', { name: '分類', exact: true });
  await expect(category).toHaveValue('チーム');
  await sheet.getByRole('textbox', { name: '名前' }).fill('Product Lab');
  await category.fill('');
  await sheet.getByRole('radio', { name: '記号', exact: true }).check();
  await sheet.getByRole('radio', { name: 'ロケット', exact: true }).check();
  await sheet.getByRole('radio', { name: '藍', exact: true }).check();
  await expect(sheet.locator('.preview-map')).toContainText('Product Lab');
  await saved();
  await page.screenshot({ path: 'test-results/irori-brain-settings.png' });
  await expect.poll(async () => (await scope()).appearance?.color).toBe('ai');
  await close();
  await expect(rail.getByRole('button', { name: /^Product Lab・AI/ })).toBeVisible();
  await expect(page.locator('.brain-names')).toHaveText('Product Lab');
  const stored = await scope();
  expect(stored.name).toBe('Product Lab');
  expect('category' in stored).toBe(false);
  expect(stored.appearance).toEqual({ icon: { kind: 'glyph', glyph: 'rocket' }, color: 'ai' });
  expect(stored.scopeId).toBe(product.scopeId);

  // A category of the KB's own is typed, kept as written and shown beside the name: Enter
  // saves it, and so does leaving the field.
  await open();
  await category.fill('研究室');
  await category.press('Enter');
  await expect.poll(async () => (await scope()).category).toBe('研究室');
  await saved();
  await close();
  await expect(page.locator('.brain-names')).toHaveText('Product Lab研究室');
  // A preset typed in either language is stored as the preset.
  await open();
  await expect(category).toHaveValue('研究室');
  await category.fill('Team');
  await category.press('Tab');
  await expect.poll(async () => (await scope()).category).toBe('team');
  await expect(category).toHaveValue('チーム');
  await close();
  await expect(page.locator('.brain-names')).toHaveText('Product Labチーム');

  // A name taken out is said under it once it is left, or Enter is pressed; the old one stays
  // in force, and closing drops the wrong one.
  await open();
  const name = sheet.getByRole('textbox', { name: '名前', exact: true });
  await name.fill('  ');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await name.press('Enter');
  await expect(sheet.getByRole('alert')).toHaveText('名前を入力してください。');
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('名前を入力してください。');
  expect((await scope()).name).toBe('Product Lab');
  // Escape takes back what was typed, and only that: the sheet stays.
  await name.press('Escape');
  await expect(name).toHaveValue('Product Lab');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await name.fill('');
  await name.press('Tab');
  await expect(sheet.getByRole('alert')).toHaveText('名前を入力してください。');
  await close();
  expect((await scope()).name).toBe('Product Lab');
  await open();
  await expect(name).toHaveValue('Product Lab');
  await close();

  // Letters: two at most. Three are said under them once they are left, and nothing is
  // saved; it is gone as soon as they are right.
  await open();
  await sheet.getByRole('radio', { name: '文字', exact: true }).check();
  await saved();
  const letters = sheet.getByRole('textbox', { name: '表示する文字' });
  await letters.fill('ABC');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await letters.press('Enter');
  await expect(sheet.getByRole('alert')).toHaveText('1〜2 文字にしてください。');
  await expect(letters).toBeFocused();
  await expect(letters).toHaveAccessibleDescription('1〜2 文字にしてください。');
  expect((await scope()).appearance).toEqual({ icon: { kind: 'text', text: 'P' }, color: 'ai' });
  await letters.fill('PL');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await letters.press('Tab');
  await expect
    .poll(async () => (await scope()).appearance)
    .toEqual({ icon: { kind: 'text', text: 'PL' }, color: 'ai' });
  await close();
  await expect(rail.locator('.rail-brain .brain-tile').first()).toHaveText('PL');

  // The Knowledge layer's shown name applies when it is left.
  const brain = page.locator('.brain-panel');
  await expect(brain.getByRole('region', { name: 'Knowledge', exact: true })).toBeVisible();
  await open();
  const shownAs = sheet.getByRole('textbox', { name: 'Knowledge の表示名' });
  await shownAs.fill('知識');
  await shownAs.press('Tab');
  await expect.poll(async () => (await scope()).labels).toEqual({ Knowledge_Base: '知識' });

  // A folder's name moves files: nothing happens until its row's button is pressed and the
  // move confirmed. A name that cannot be a folder's is said under it, and offers no move.
  const contentsFolder = sheet.getByRole('textbox', { name: 'Contents のフォルダ' });
  const contentsRow = sheet.getByRole('group', { name: 'Contents', exact: true });
  const moveButton = (row = contentsRow) => row.getByRole('button', { name: '変更', exact: true });
  const confirm = page.getByRole('dialog', { name: 'フォルダを変更' });
  await expect(moveButton()).toHaveCount(0);
  await contentsFolder.fill('.hidden');
  await contentsFolder.press('Enter');
  await expect(sheet.getByRole('alert')).toBeVisible();
  await expect(contentsFolder).toHaveAttribute('aria-invalid', 'true');
  await expect(confirm).toHaveCount(0);
  await contentsFolder.press('Escape');
  await expect(contentsFolder).toHaveValue('contents');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect(moveButton()).toHaveCount(0);

  // What only the host can refuse stands under its field, in view at a small window, and
  // writes nothing.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  await mkdir(path.join(roots[0], 'contents'), { recursive: true });
  await mkdir(path.join(roots[0], 'taken'));
  const untouched = JSON.stringify(await scope());
  const nothingWritten = async () => {
    expect(JSON.stringify(await scope())).toBe(untouched);
    expect((await readdir(roots[0])).includes('Knowledge_Base')).toBe(true);
  };
  await contentsFolder.fill('taken');
  await moveButton().click();
  await expect(confirm).toContainText('contents/ → taken/');
  // It starts on the answer that moves nothing.
  await expect(confirm.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await nothingWritten();
  await moveButton().click();
  await confirm.getByRole('button', { name: '変更する', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  const refusal = sheet.getByRole('alert');
  await expect(refusal).toHaveText('同じ名前のファイルまたはフォルダが既にあります。');
  await expect(refusal).toBeInViewport();
  await expect(contentsFolder).toBeFocused();
  await nothingWritten();
  await contentsFolder.press('Escape');
  await expect(refusal).toHaveCount(0);

  // The daily notes' template is read by the host too.
  await sheet.getByRole('checkbox', { name: '日次ノートを使う' }).check();
  await expect
    .poll(async () => (await readdir(path.join(roots[0], '.irori'))).includes('notes.json'))
    .toBe(true);
  const template = sheet.getByRole('textbox', { name: 'テンプレート（任意）' });
  const declared = async () =>
    JSON.parse(await readFile(path.join(roots[0], '.irori', 'notes.json'), 'utf8'));
  await template.fill('.irori/none.md');
  await template.press('Enter');
  await expect(refusal).toContainText('テンプレート「.irori/none.md」を読み込めません');
  await expect(refusal).toBeInViewport();
  expect((await declared()).daily.template).toBeUndefined();
  await template.press('Escape');
  await expect(refusal).toHaveCount(0);
  await sheet.getByRole('checkbox', { name: '日次ノートを使う' }).uncheck();
  await expect.poll(async () => (await declared()).daily).toBeUndefined();
  // One change is written over what the file holds now, another program's words included.
  await writeFile(
    path.join(roots[0], '.irori', 'notes.json'),
    '{"schemaVersion":1,"newNoteDirectory":"Knowledge_Base/In"}\n',
  );
  await sheet.getByRole('checkbox', { name: '日次ノートを使う' }).check();
  await expect.poll(async () => (await declared()).daily?.path).toContain('{{date}}');
  expect((await declared()).newNoteDirectory).toBe('Knowledge_Base/In');
  await sheet.getByRole('checkbox', { name: '日次ノートを使う' }).uncheck();
  await expect.poll(async () => (await declared()).daily).toBeUndefined();
  // A field that is wrong keeps no other change from being saved.
  const directory = sheet.getByRole('textbox', { name: '新規ノートの既定フォルダ' });
  await directory.fill('../外');
  await directory.press('Tab');
  await sheet.getByRole('checkbox', { name: '日次ノートを使う' }).check();
  await expect.poll(async () => (await declared()).daily?.path).toContain('{{date}}');
  expect((await declared()).newNoteDirectory).toBe('Knowledge_Base/In');
  await directory.press('Escape');
  await expect(directory).toHaveValue('Knowledge_Base/In');
  await sheet.getByRole('checkbox', { name: '日次ノートを使う' }).uncheck();
  await expect.poll(async () => (await declared()).daily).toBeUndefined();
  await rm(path.join(roots[0], 'taken'), { recursive: true });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));

  // Renamed once confirmed: the files move, and the sheet stays for the next change.
  const knowledgeFolder = sheet.getByRole('textbox', { name: 'Knowledge のフォルダ' });
  const knowledgeRow = sheet.getByRole('group', { name: 'Knowledge', exact: true });
  await knowledgeFolder.fill('wiki');
  await knowledgeFolder.press('Enter');
  await confirm.getByRole('button', { name: '変更する', exact: true }).click();
  await expect.poll(async () => (await scope()).knowledge).toBe('wiki');
  await expect(moveButton(knowledgeRow)).toHaveCount(0);
  await expect(knowledgeFolder).toHaveValue('wiki');
  // The notes' own fields follow the move in the open sheet, as the file does.
  await expect(directory).toHaveValue('wiki/In');
  expect((await declared()).newNoteDirectory).toBe('wiki/In');
  await rm(path.join(roots[0], '.irori', 'notes.json'));
  await page.screenshot({ path: 'test-results/irori-brain-settings-layers.png' });
  await close();
  await expect(brain.getByRole('region', { name: '知識', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '知識', level: 2, exact: true })).toBeVisible();
  await expect(
    brain.getByRole('region', { name: '知識', exact: true }).getByText('note', { exact: true }),
  ).toBeVisible();
  expect(await readFile(path.join(roots[0], 'wiki', 'note.md'), 'utf8')).toBe('# Product\n');

  // A folder typed and not moved yet still waits for its button when the sheet is opened again.
  await open();
  await contentsFolder.fill('raw');
  await close();
  await open();
  await expect(contentsFolder).toHaveValue('raw');
  await expect(moveButton()).toBeVisible();
  expect((await readdir(roots[0])).includes('raw')).toBe(false);
  await contentsFolder.press('Escape');
  await expect(contentsFolder).toHaveValue('contents');
  await close();
  await open();
  await expect(contentsFolder).toHaveValue('contents');
  await close();

  // A change that fails once the sheet is closed is said in the window, with its vault.
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
      ._invokeHandlers;
    const original = handlers.get('irori')!;
    handlers.set('irori', async (event, method, ...args) => {
      if (method !== 'saveVaultSettings') return original(event, method, ...args);
      handlers.set('irori', original);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return { ok: false, error: 'Fixture disk is full' };
    });
  });
  await open();
  await sheet.getByRole('textbox', { name: '名前' }).fill('Never saved');
  await sheet.getByRole('textbox', { name: '名前' }).press('Enter');
  await close();
  const lateFailure = page.getByRole('main').getByRole('alert');
  await expect(lateFailure).toContainText('Product Lab — Fixture disk is full');
  expect((await scope()).name).toBe('Product Lab');
  await lateFailure.getByRole('button', { name: '閉じる' }).click();

  // The vault's root as the Knowledge folder: the pages move up beside Schema (ADR 035).
  await open();
  await sheet.getByRole('checkbox', { name: 'vault のルート' }).check();
  await expect(knowledgeFolder).toHaveValue('.');
  await expect(knowledgeFolder).toBeDisabled();
  expect((await scope()).knowledge).toBe('wiki');
  await moveButton(knowledgeRow).click();
  await confirm.getByRole('button', { name: '変更する', exact: true }).click();
  await expect.poll(async () => (await scope()).knowledge).toBe('.');
  await close();
  expect(await readFile(path.join(roots[0], 'note.md'), 'utf8')).toBe('# Product\n');
  await expect(
    brain.getByRole('region', { name: '知識', exact: true }).getByText('note', { exact: true }),
  ).toBeVisible();
  await open();
  await expect(sheet.getByRole('checkbox', { name: 'vault のルート' })).toBeChecked();
  await close();

  // The work folder: work in the vault's contents, or one chosen on this device (ADR 042, 044).
  await open();
  const work = sheet.getByRole('region', { name: '作業フォルダ' });
  await expect(work).toContainText('最終利用から 7 日後');
  await expect(work).toContainText(path.join(roots[0], 'contents', 'work'));
  await expect(work.getByRole('button', { name: '既定に戻す' })).toHaveCount(0);
  await close();
  const scratch = path.join(base, 'Scratch');
  await mkdir(scratch);
  await writeFile(
    path.join(files.dataDir, 'work-folders.json'),
    JSON.stringify({ [product.scopeId]: scratch }),
  );
  await open();
  await expect(work).toContainText(scratch);
  await work.getByRole('button', { name: '既定に戻す' }).click();
  await expect(work).toContainText(path.join(roots[0], 'contents', 'work'));
  expect(JSON.parse(await readFile(path.join(files.dataDir, 'work-folders.json'), 'utf8'))).toEqual(
    {},
  );
  await close();

  // An image, kept in .irori and shown on the rail; nothing changes until one is chosen.
  await open();
  await sheet.getByRole('radio', { name: '画像', exact: true }).check();
  expect((await scope()).appearance.icon).toEqual({ kind: 'text', text: 'PL' });
  await sheet.getByLabel('アイコンの画像').setInputFiles({
    name: 'icon.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await expect(sheet.locator('.brain-sheet-hero img')).toBeVisible();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect.poll(async () => (await scope()).appearance.icon.kind).toBe('image');
  await close();
  const image = (await scope()).appearance.icon;
  expect(image.kind).toBe('image');
  expect(image.path).toMatch(/^\.irori\/icon-[a-f0-9]{12}\.png$/);
  expect(await readFile(path.join(roots[0], image.path))).toEqual(png);
  await expect(rail.locator('.rail-brain .brain-tile img').first()).toBeVisible();
  // The other brain is untouched.
  expect(
    JSON.parse(await readFile(path.join(roots[1], '.irori', 'scope.json'), 'utf8')).appearance,
  ).toBeUndefined();
  await app.close();

  // The look travels with the KB: a restart reads it back.
  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await expect(
    page.locator('.workspace-card').filter({ hasText: 'Lab' }).locator('img'),
  ).toBeVisible();
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  await expect(
    page
      .getByRole('navigation', { name: 'vault' })
      .getByRole('button', { name: /^Product Lab・AI/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'vault' }).locator('.rail-brain .brain-tile img').first(),
  ).toBeVisible();
  expect(
    (await readdir(path.join(roots[0], '.irori'))).filter((name) => name.startsWith('icon-')),
  ).toHaveLength(1);

  // Removing a vault takes it off the rail and the workspace; its folder stays.
  const railAgain = page.getByRole('navigation', { name: 'vault' });
  await railAgain.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');
  await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
  const takeOff = page
    .getByRole('dialog', { name: 'vault の設定' })
    .getByRole('button', { name: '一覧から外す', exact: true });
  await takeOff.click();
  const removal = page.getByRole('dialog', { name: 'Research を一覧から外す' });
  // It asks over the sheet: cancelled, it leaves the sheet on the button that asked.
  await expect(removal.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(removal).toHaveCount(0);
  await expect(takeOff).toBeFocused();
  await takeOff.click();
  // It starts on the answer that keeps everything, and its button says what happens:
  // the vault leaves the list, and its folder goes to the trash only when asked.
  await expect(removal.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused();
  const trashToo = removal.getByRole('checkbox', { name: 'フォルダもゴミ箱に移す' });
  await expect(trashToo).not.toBeChecked();
  await trashToo.check();
  await expect(removal.getByRole('button', { name: 'ゴミ箱に移す', exact: true })).toBeVisible();
  await trashToo.uncheck();
  // It says in one line that the folder stays.
  await expect(removal).toContainText('ゴミ箱に移さない限り、フォルダとファイルは残ります。');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/irori-remove-vault.png' });
  await removal.getByRole('button', { name: '一覧から外す', exact: true }).click();
  await expect(removal).toHaveCount(0);
  await expect(railAgain.getByRole('button', { name: /^Research・AI/ })).toHaveCount(0);
  await expect(page.locator('.brain-names')).toHaveText('Product Labチーム');
  const bindings = JSON.parse(await readFile(path.join(files.dataDir, 'spaces.json'), 'utf8'));
  expect(bindings.map((item: { scopeId: string }) => item.scopeId)).toEqual([product.scopeId]);
  const profiles = JSON.parse(await readFile(path.join(files.dataDir, 'workspaces.json'), 'utf8'));
  expect(profiles[0].scopeIds).toEqual([product.scopeId]);
  expect(
    JSON.parse(await readFile(path.join(roots[1], '.irori', 'scope.json'), 'utf8')).scopeId,
  ).toBe(research.scopeId);

  // The start screen removes a vault without opening a workspace; its folder stays.
  await app.close();
  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  const chip = page.locator('.start-chip').filter({ hasText: 'Product Lab' });
  await chip.hover();
  await chip.getByRole('button', { name: 'Product Lab を一覧から外す', exact: true }).click();
  const startRemoval = page.getByRole('dialog', { name: 'Product Lab を一覧から外す' });
  await expect(startRemoval).toBeVisible();
  await expect(chip.getByRole('checkbox')).not.toBeChecked();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/irori-start-remove-vault.png' });
  await startRemoval.getByRole('button', { name: '一覧から外す', exact: true }).click();
  await expect(startRemoval).toHaveCount(0);
  await expect(page.locator('.start-chip')).toHaveCount(0);
  expect(JSON.parse(await readFile(path.join(files.dataDir, 'spaces.json'), 'utf8'))).toEqual([]);
  expect(
    JSON.parse(await readFile(path.join(files.dataDir, 'workspaces.json'), 'utf8'))[0].scopeIds,
  ).toEqual([]);
  expect((await scope()).scopeId).toBe(product.scopeId);

  // A vault whose folder is away at the start says which folder and why, and comes
  // back without a restart once the folder is back.
  await app.close();
  const offline = new FileService(files.dataDir);
  await offline.init();
  await offline.register(roots[1], 'Research');
  await new WorkspaceService(offline).save('Away', [research.scopeId]);
  await rename(roots[1], `${roots[1]}-moved`);
  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  const away = page.locator('.start-workspace').filter({ hasText: 'Away' });
  await expect(away.locator('.start-missing')).toHaveText('1 件は利用できません');
  await expect(away.locator('.start-missing')).toHaveAttribute('title', 'Research');
  // The one opened last is marked, in its place in the list, not the first or the newest.
  await expect(page.locator('.start-workspace strong')).toHaveText(['Lab', 'Away']);
  await expect(page.locator('.workspace-card[aria-current]')).toContainText('Lab');
  await away.getByRole('button', { name: 'Away を編集', exact: true }).click();
  const missing = page.locator('.start-chip.unavailable');
  await expect(missing).toContainText('Research');
  await expect(missing).toContainText(`フォルダが見つかりません: ${roots[1]}`);
  await page.screenshot({ path: 'test-results/irori-start-unavailable-vault.png' });
  await rename(`${roots[1]}-moved`, roots[1]);
  await missing.getByRole('button', { name: 'Research をもう一度開く', exact: true }).click();
  await expect(missing).toHaveCount(0);
  await expect(page.locator('.start-chip').filter({ hasText: 'Research' })).toHaveCount(1);
  // The card's vault list carries the whole list for when it is cut short.
  await expect(away.locator('.start-members')).toHaveAttribute('title', 'Research');
  // A workspace's registration goes only once asked, and a stray key keeps it; its vault stays.
  await away.getByRole('button', { name: 'Away の登録を削除', exact: true }).click();
  const forget = page.getByRole('dialog', { name: 'Away の登録を削除' });
  await expect(forget.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(forget).toHaveCount(0);
  await expect(away).toHaveCount(1);
  await away.getByRole('button', { name: 'Away の登録を削除', exact: true }).click();
  await forget.getByRole('button', { name: '削除', exact: true }).click();
  await expect(away).toHaveCount(0);
  await expect(page.locator('.start-chip').filter({ hasText: 'Research' })).toHaveCount(1);

  // Adding a vault is taken back whole (ADR 107): the workspace it made goes with it.
  const extra = path.join(base, 'Extra');
  await mkdir(extra);
  const card = page.locator('.start-workspace').filter({ hasText: 'Extra' });
  const add = async () => {
    await page.getByRole('button', { name: 'KBフォルダを開く', exact: true }).click();
    await page.getByRole('textbox', { name: 'KBフォルダ', exact: true }).fill(extra);
    await page.getByRole('button', { name: '登録して開く', exact: true }).click();
    await expect(page.locator('.brain-names strong')).toHaveText('Extra');
  };
  await add();
  const tabs = page.getByRole('navigation', { name: 'ワークスペース' });
  await expect(tabs.getByText('Extra', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'vault の設定' })
    .getByRole('button', { name: '一覧から外す', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Extra を一覧から外す' })
    .getByRole('button', { name: '一覧から外す', exact: true })
    .click();
  await expect(page.locator('.start-workspace')).not.toHaveCount(0);
  await expect(card).toHaveCount(0);
  await expect(page.getByText('Extra', { exact: true })).toHaveCount(0);

  // A vault just added is taken off from the start screen: its tab closes first.
  await add();
  await page.getByRole('button', { name: 'ワークスペースを選択', exact: true }).first().click();
  const extraChip = page.locator('.start-chip').filter({ hasText: 'Extra' });
  await extraChip.hover();
  await extraChip.getByRole('button', { name: 'Extra を一覧から外す', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Extra を一覧から外す' })
    .getByRole('button', { name: 'タブを閉じて外す', exact: true })
    .click();
  await expect(extraChip).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await expect(tabs.getByText('Extra', { exact: true })).toHaveCount(0);

  // Each way of adding keeps its own name, and the ways and first field stay in place.
  await page.getByRole('button', { name: '新しく作成', exact: true }).click();
  const ways = page.getByRole('dialog', { name: 'vault を追加' });
  await ways.getByRole('textbox', { name: 'vault の名前' }).fill('研究ノート');
  await ways.getByRole('radio', { name: '既存のフォルダ' }).click();
  const folderField = ways.getByRole('textbox', { name: 'KBフォルダ' });
  const fieldTop = async () => Math.round((await folderField.boundingBox())!.y);
  await page.waitForTimeout(300);
  const before = await fieldTop();
  await folderField.fill(extra);
  await expect(ways.getByRole('textbox', { name: 'vault の名前' })).toHaveValue('');
  expect(await fieldTop()).toBe(before);
  await expect(ways.getByRole('radio')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(ways).toHaveCount(0);

  // An open workspace is removed from the start screen once its tab is closed with it.
  await add();
  await page.getByRole('button', { name: 'ワークスペースを選択', exact: true }).first().click();
  await card.hover();
  await card.getByRole('button', { name: 'Extra の登録を削除', exact: true }).click();
  const closing = page.getByRole('dialog', { name: 'Extra の登録を削除' });
  await closing.getByRole('button', { name: 'タブを閉じて削除', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(tabs.getByText('Extra', { exact: true })).toHaveCount(0);
  await expect(page.locator('.start-chip').filter({ hasText: 'Extra' })).toHaveCount(1);

  // From inside a workspace, a vault irori knows shows what it is and only has to join
  // (ADR 025 D2, ADR 072 D2).
  await page
    .locator('.start-workspace')
    .filter({ hasText: 'Lab' })
    .locator('.workspace-card')
    .click();
  await page.getByRole('button', { name: 'vault を追加', exact: true }).first().click();
  const adding = page.getByRole('dialog', { name: 'vault を追加' });
  await adding.getByRole('textbox', { name: 'KBフォルダ', exact: true }).fill(extra);
  await expect(adding.getByRole('group', { name: 'Extra', exact: true })).toBeVisible();
  await expect(adding.getByRole('textbox', { name: 'vault の名前' })).toHaveCount(0);
  await adding.getByRole('button', { name: '開く', exact: true }).click();
  await expect(adding).toHaveCount(0);
  await expect(page.locator('.brain-names strong')).toHaveText('Extra');
  expect(
    await page.evaluate(async () => {
      const added = (await window.irori.spaces()).find((space) => space.name === 'Extra')!;
      const lab = (await window.irori.workspaces()).find((profile) => profile.name === 'Lab')!;
      return lab.scopeIds.includes(added.scopeId);
    }),
  ).toBe(true);
  expect(errors).toEqual([]);
  console.log(
    'Brain settings UI passed: name, no category, a category of its own, a preset typed in English, symbol, colour, letters with their limit, Escape and closing, layer name and folder with its confirmation, the vault root as Knowledge folder, image icon, restart, removal, removal from the start screen, a vault whose folder is away, a workspace removed only once asked, a known vault joining the open workspace.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
