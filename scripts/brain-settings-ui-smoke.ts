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

  // Name, no category, a symbol and a colour.
  await open();
  const category = sheet.getByRole('combobox', { name: '分類', exact: true });
  await expect(category).toHaveValue('チーム');
  await sheet.getByRole('textbox', { name: '名前' }).fill('Product Lab');
  await category.fill('');
  await sheet.getByRole('radio', { name: '記号', exact: true }).check();
  await sheet.getByRole('radio', { name: 'ロケット', exact: true }).check();
  await sheet.getByRole('radio', { name: '藍', exact: true }).check();
  await expect(sheet.locator('.preview-map')).toContainText('Product Lab');
  await page.screenshot({ path: 'test-results/irori-brain-settings.png' });
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(rail.getByRole('button', { name: /^Product Lab・AI/ })).toBeVisible();
  await expect(page.locator('.brain-names')).toHaveText('Product Lab');
  const stored = await scope();
  expect(stored.name).toBe('Product Lab');
  expect('category' in stored).toBe(false);
  expect(stored.appearance).toEqual({ icon: { kind: 'glyph', glyph: 'rocket' }, color: 'ai' });
  expect(stored.scopeId).toBe(product.scopeId);

  // A category of the KB's own is typed, kept as written and shown beside the name. That the
  // settings were saved is no longer said once they are open again.
  const said = page.locator('.status-message');
  await expect(said).toHaveText('vault の設定を保存しました。');
  await open();
  await expect(said).toHaveText('');
  await category.fill('研究室');
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.brain-names')).toHaveText('Product Lab研究室');
  expect((await scope()).category).toBe('研究室');
  // A preset typed in either language is stored as the preset.
  await open();
  await expect(category).toHaveValue('研究室');
  await category.fill('Team');
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.brain-names')).toHaveText('Product Labチーム');
  expect((await scope()).category).toBe('team');

  // A name taken out is said under it when saving is pressed, from wherever the sheet is
  // scrolled to; Enter in it says the same.
  await open();
  const name = sheet.getByRole('textbox', { name: '名前', exact: true });
  await name.fill('  ');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await sheet.locator('.brain-sheet-body').evaluate((body) => body.scrollTo(0, body.scrollHeight));
  for (const press of [
    () => sheet.getByRole('button', { name: '保存', exact: true }).click(),
    () => name.press('Enter'),
  ]) {
    await press();
    await expect(sheet.getByRole('alert')).toHaveText('名前を入力してください。');
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport();
    await expect(name).toHaveAccessibleDescription('名前を入力してください。');
    await name.fill('Product Lab');
    await expect(sheet.getByRole('alert')).toHaveCount(0);
    await name.fill('');
  }
  await sheet.getByRole('button', { name: 'キャンセル', exact: true }).click();
  expect((await scope()).name).toBe('Product Lab');

  // Letters: two at most. The sheet says so under them, not while they are typed but once
  // saving is pressed, and saves nothing; it is gone as soon as they are right.
  await open();
  await sheet.getByRole('radio', { name: '文字', exact: true }).check();
  const letters = sheet.getByRole('textbox', { name: '表示する文字' });
  await letters.fill('ABC');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet.getByRole('alert')).toHaveText('1〜2 文字にしてください。');
  await expect(sheet.getByRole('alert')).toBeInViewport();
  await expect(letters).toBeFocused();
  await expect(letters).toHaveAccessibleDescription('1〜2 文字にしてください。');
  expect((await scope()).appearance).toEqual({
    icon: { kind: 'glyph', glyph: 'rocket' },
    color: 'ai',
  });
  await letters.fill('PL');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(rail.locator('.rail-brain .brain-tile').first()).toHaveText('PL');
  expect((await scope()).appearance).toEqual({ icon: { kind: 'text', text: 'PL' }, color: 'ai' });

  // Cancelling leaves the brain as it was.
  await open();
  await sheet.getByRole('radio', { name: '桜', exact: true }).check();
  await sheet.getByRole('button', { name: 'キャンセル', exact: true }).click();
  expect((await scope()).appearance.color).toBe('ai');

  // The Knowledge layer's shown name and folder; a folder name is checked before saving.
  const brain = page.locator('.brain-panel');
  await expect(brain.getByRole('region', { name: 'Knowledge', exact: true })).toBeVisible();
  await open();
  const save = sheet.getByRole('button', { name: '保存', exact: true });
  await sheet.getByRole('textbox', { name: 'Knowledge の表示名' }).fill('知識');
  const contentsFolder = sheet.getByRole('textbox', { name: 'Contents のフォルダ' });
  await contentsFolder.fill('.hidden');
  await contentsFolder.press('Tab');
  await expect(sheet.getByRole('alert')).toBeVisible();
  await expect(contentsFolder).toHaveAttribute('aria-invalid', 'true');
  await contentsFolder.fill('contents');
  await expect(sheet.getByRole('alert')).toHaveCount(0);

  // What only the host can refuse stands under its field too, in view at a small window, and
  // a refused save writes nothing: not the name, nor the notes, nor the folder before it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  await mkdir(path.join(roots[0], 'contents'), { recursive: true });
  await mkdir(path.join(roots[0], 'taken'));
  const untouched = JSON.stringify(await scope());
  const nothingWritten = async () => {
    expect(JSON.stringify(await scope())).toBe(untouched);
    expect((await readdir(roots[0])).includes('Knowledge_Base')).toBe(true);
    expect((await readdir(path.join(roots[0], '.irori'))).includes('notes.json')).toBe(false);
  };
  await sheet.getByRole('textbox', { name: 'Knowledge のフォルダ' }).fill('wiki');
  await contentsFolder.fill('taken');
  await sheet.getByRole('checkbox', { name: '日次ノートを使う' }).check();
  await save.click();
  const refusal = sheet.getByRole('alert');
  await expect(refusal).toHaveText('同じ名前のファイルまたはフォルダが既にあります。');
  await expect(refusal).toBeInViewport();
  await expect(contentsFolder).toBeFocused();
  await nothingWritten();
  await contentsFolder.fill('contents');
  await expect(refusal).toHaveCount(0);
  const template = sheet.getByRole('textbox', { name: 'テンプレート（任意）' });
  await template.fill('.irori/none.md');
  await save.click();
  await expect(refusal).toContainText('テンプレート「.irori/none.md」を読み込めません');
  await expect(refusal).toBeInViewport();
  await expect(template).toBeFocused();
  await nothingWritten();
  await template.fill('');
  await expect(refusal).toHaveCount(0);
  // One that is no field's stands beside the button that asked, until something changes.
  await writeFile(path.join(roots[0], '.irori', 'notes.json'), '{"schemaVersion":1}\n');
  await save.click();
  await expect(sheet.locator('.brain-sheet-footer').getByRole('alert')).toHaveText(
    'ノート設定が変更されました。設定を開き直してください。',
  );
  expect(JSON.stringify(await scope())).toBe(untouched);
  await sheet.getByRole('checkbox', { name: '日次ノートを使う' }).uncheck();
  await expect(refusal).toHaveCount(0);
  await rm(path.join(roots[0], '.irori', 'notes.json'));
  await rm(path.join(roots[0], 'taken'), { recursive: true });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  await page.screenshot({ path: 'test-results/irori-brain-settings-layers.png' });
  await save.click();
  await expect(sheet).toHaveCount(0);
  await expect(brain.getByRole('region', { name: '知識', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '知識', level: 2, exact: true })).toBeVisible();
  await expect(
    brain.getByRole('region', { name: '知識', exact: true }).getByText('note', { exact: true }),
  ).toBeVisible();
  const layers = await scope();
  expect(layers.knowledge).toBe('wiki');
  expect(layers.labels).toEqual({ Knowledge_Base: '知識' });
  expect(await readFile(path.join(roots[0], 'wiki', 'note.md'), 'utf8')).toBe('# Product\n');

  // The vault's root as the Knowledge folder: the pages move up beside Schema (ADR 035).
  await open();
  await sheet.getByRole('checkbox', { name: 'vault のルート' }).check();
  await expect(sheet.getByRole('textbox', { name: 'Knowledge のフォルダ' })).toHaveValue('.');
  await expect(sheet.getByRole('textbox', { name: 'Knowledge のフォルダ' })).toBeDisabled();
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect((await scope()).knowledge).toBe('.');
  expect(await readFile(path.join(roots[0], 'note.md'), 'utf8')).toBe('# Product\n');
  await expect(
    brain.getByRole('region', { name: '知識', exact: true }).getByText('note', { exact: true }),
  ).toBeVisible();
  await open();
  await expect(sheet.getByRole('checkbox', { name: 'vault のルート' })).toBeChecked();
  await sheet.getByRole('button', { name: 'キャンセル', exact: true }).click();

  // The work folder: work in the vault's contents, or one chosen on this device (ADR 042, 044).
  await open();
  const work = sheet.getByRole('region', { name: '作業フォルダ' });
  await expect(work).toContainText('最終利用から 7 日後');
  await expect(work).toContainText(path.join(roots[0], 'contents', 'work'));
  await expect(work.getByRole('button', { name: '既定に戻す' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'キャンセル', exact: true }).click();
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
  await sheet.getByRole('button', { name: 'キャンセル', exact: true }).click();

  // An image, kept in .irori and shown on the rail; the sheet asks for it until it is chosen.
  await open();
  await sheet.getByRole('radio', { name: '画像', exact: true }).check();
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet.getByRole('alert')).toContainText('画像を選択してください。');
  await expect(sheet.getByLabel('アイコンの画像')).toBeFocused();
  await sheet.getByLabel('アイコンの画像').setInputFiles({
    name: 'icon.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await expect(sheet.locator('.brain-sheet-hero img')).toBeVisible();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(sheet).toHaveCount(0);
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
  // It says what leaves and what stays: the folder, and irori's records of the vault.
  await expect(removal).toContainText('すべてのワークスペースから外します');
  await expect(removal).toContainText('そのまま残り');
  await expect(removal).toContainText('irori のデータフォルダに残ります');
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
  expect(errors).toEqual([]);
  console.log(
    'Brain settings UI passed: name, no category, a category of its own, a preset typed in English, symbol, colour, letters with their limit, cancel, layer name and folder, the vault root as Knowledge folder, image icon, restart, removal, removal from the start screen, a vault whose folder is away, a workspace removed only once asked.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
