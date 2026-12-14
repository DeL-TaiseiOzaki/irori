import { _electron as electron, expect, type Locator } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// The settings' file lists part shows or leaves out hidden files, those whose names begin
// with a dot, in every tree and on the vault's home at once. The files stay on disk, and
// the device keeps the choice. No instruction is sent, so no CLI runs.
const base = await mkdtemp(path.join(tmpdir(), 'irori hidden files 日本語 '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const kb = path.join(base, 'KB with spaces');
await mkdir(path.join(kb, 'Knowledge_Base', '.cache'), { recursive: true });
await writeFile(path.join(kb, 'Knowledge_Base', 'note.md'), '# Note\n');
await writeFile(path.join(kb, 'Knowledge_Base', '.secret.txt'), 'kept\n');
await writeFile(path.join(kb, 'AGENTS.md'), '# Agents\n');
await writeFile(path.join(kb, '.gitignore'), 'build/\n');
await mkdir(path.join(kb, '.vscode'));
await writeFile(path.join(kb, '.vscode', 'settings.json'), '{}');
await files.register(kb, '隠しのKB', 'personal');
// The default vault agent setting leaves the Schema section off.
const settingsFile = new SettingsService(files.dataDir);
await chooseJapanese(files.dataDir);
const home = path.join(base, 'home');
await mkdir(home);
const record = () =>
  readFile(path.join(files.dataDir, 'device-settings.json'), 'utf8')
    .then((text) => JSON.parse(text).hiddenFiles)
    .catch(() => undefined);
const env = { ...process.env, HOME: home, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), '.'],
    env,
  });
let app = await launch();
const errors: string[] = [];
try {
  let page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /隠しのKB/ }).check();
  await page.getByRole('button', { name: '選択したスペースを開く' }).click();

  const initial = page.locator('.brain-panel').first();
  const initialRow = (name: string) => initial.getByRole('button', { name, exact: true });
  await expect(initial.getByRole('region', { name: 'Schema', exact: true })).toHaveCount(0);
  await expect(initialRow('.gitignore')).toBeVisible();
  await initialRow('.vscode').click();
  await initialRow('settings.json').click();
  const editor = page.locator('.document-editor.source .cm-content');
  await expect(editor).toHaveText('{}');

  // Make a real root dotfile, edit it, switch away and reopen from the tree.
  await page.keyboard.press('ControlOrMeta+n');
  const dialog = page.getByRole('dialog', { name: '新しいファイル' });
  await dialog.getByLabel('保存先フォルダー').fill('');
  await dialog.getByLabel('ファイル名').fill('.env');
  await dialog.getByRole('button', { name: '作成', exact: true }).click();
  await expect(initialRow('.env')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.crumbs .layer')).toHaveText('Knowledge');
  await editor.click();
  await page.keyboard.insertText('COLOR=blue');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(path.join(kb, '.env'), 'utf8')).toBe('COLOR=blue');
  await initialRow('.gitignore').click();
  await initialRow('.env').click();
  await expect(editor).toHaveText('COLOR=blue');
  await page.keyboard.press('ControlOrMeta+n');
  await expect(dialog.getByLabel('保存先フォルダー')).toHaveValue('');
  await page.keyboard.press('Escape');
  await app.close();

  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').first().click();
  const panel = page.locator('.brain-panel').first();
  const knowledge = panel.getByRole('region', { name: 'Knowledge', exact: true });
  const schema = panel.getByRole('region', { name: 'Schema', exact: true });
  const vaultHome = page.getByRole('main');
  const row = (area: Locator, name: string) => area.getByRole('button', { name, exact: true });
  await expect(row(knowledge, '.env')).toBeVisible();
  await expect(row(vaultHome, '.env')).toBeVisible();
  await row(knowledge, '.env').click();
  await expect(page.locator('.document-editor.source .cm-content')).toHaveText('COLOR=blue');
  await panel.locator('.brain-home-link').click();
  await page.getByRole('button', { name: /^設定（/ }).click();
  await page
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: 'vault agent', exact: true })
    .click();
  await page.getByRole('switch', { name: 'vault agent を使う' }).check();
  await expect.poll(async () => (await settingsFile.read()).vaultAgent).toBe(true);
  await page.keyboard.press('Escape');
  await expect(row(knowledge, '.env')).toBeVisible();
  await schema.getByRole('button', { name: 'ファイルとして表示', exact: true }).click();
  await expect(row(panel, '.env')).toHaveCount(1);
  await expect(row(knowledge, '.env')).toHaveCount(0);
  await row(schema, '.env').click();
  await expect(page.locator('.crumbs .layer')).toHaveText('Schema');
  await panel.locator('.brain-home-link').click();

  // A new device lists them, as before.
  await expect(row(knowledge, 'note')).toBeVisible();
  for (const name of ['.secret.txt', '.cache']) await expect(row(knowledge, name)).toBeVisible();
  for (const name of ['AGENTS.md', '.env', '.irori']) await expect(row(schema, name)).toBeVisible();
  await expect(row(vaultHome, '.env')).toBeVisible();

  const settings = page.getByRole('button', { name: /^設定（/ });
  const sheet = page.getByRole('dialog', { name: '設定', exact: true });
  const entry = sheet
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: /^ファイル一覧/ });
  const toggle = sheet.getByRole('switch', { name: '隠しファイルを表示', exact: true });
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  };
  await settings.click();
  await entry.click();
  await expect(entry).toContainText('隠しファイル：表示');
  await expect(toggle).toBeChecked();
  await expect(sheet).toContainText('名前が . で始まるファイルとフォルダ');
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-hidden-files-setting.png' });

  // Turned off, they leave every list at once; the other entries stay.
  await toggle.uncheck();
  await expect(entry).toContainText('隠しファイル：非表示');
  await expect.poll(record).toBe(false);
  await close();
  for (const name of ['.secret.txt', '.cache']) await expect(row(knowledge, name)).toHaveCount(0);
  for (const name of ['.env', '.irori']) await expect(row(schema, name)).toHaveCount(0);
  await expect(row(vaultHome, '.env')).toHaveCount(0);
  await expect(row(knowledge, 'note')).toBeVisible();
  await expect(row(schema, 'AGENTS.md')).toBeVisible();
  await page.screenshot({ path: 'test-results/irori-hidden-files-off.png' });
  // Only the lists changed.
  expect(await readFile(path.join(kb, '.env'), 'utf8')).toBe('COLOR=blue');
  expect(await readFile(path.join(kb, 'Knowledge_Base', '.secret.txt'), 'utf8')).toBe('kept\n');

  // A file created while hidden entries are off warns where to find it.
  await page.keyboard.press('ControlOrMeta+n');
  const hiddenCreation = page.getByRole('dialog', { name: '新しいファイル' });
  await hiddenCreation.getByLabel('ファイル名').fill('.env.local');
  await expect(hiddenCreation).toContainText('隠しファイルを表示');
  await page.keyboard.press('Escape');

  // And back.
  await settings.click();
  await entry.click();
  await toggle.check();
  await expect.poll(record).toBe(true);
  await close();
  for (const name of ['.secret.txt', '.cache']) await expect(row(knowledge, name)).toBeVisible();
  await expect(row(schema, '.env')).toBeVisible();

  expect(errors).toEqual([]);
  console.log(
    'Hidden files UI passed: the file lists setting left dot-named files and folders out of the Knowledge and Schema trees and the vault home at once, kept them on disk, recorded the choice, and brought them back.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
