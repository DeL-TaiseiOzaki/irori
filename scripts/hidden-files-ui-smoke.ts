import { _electron as electron, type Locator } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// The settings' file lists part shows or leaves out hidden files, those whose names begin
// with a dot, in every tree and on the vault's home at once, and the device keeps the
// choice. No instruction is sent, so no CLI runs.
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
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), '.'],
  env,
});
const errors: string[] = [];
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /隠しのKB/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();

  const panel = page.locator('.brain-panel').first();
  const knowledge = panel.getByRole('region', { name: 'Knowledge', exact: true });
  const schema = panel.getByRole('region', { name: 'Schema', exact: true });
  const vaultHome = page.getByRole('main');
  const row = (area: Locator, name: string) => area.getByRole('button', { name, exact: true });
  await expect(schema).toHaveCount(0);
  await expect(row(knowledge, '.gitignore')).toBeVisible();
  await row(knowledge, '.vscode').click();
  await row(knowledge, 'settings.json').click();
  const editor = page.locator('.document-editor.source .cm-content');
  await expect(editor).toHaveText('{}');

  // A dotfile made at the root is a file of the ordinary tree, edited as any other.
  await page.keyboard.press('ControlOrMeta+n');
  const dialog = page.getByRole('dialog', { name: '新しいファイル' });
  await dialog.getByLabel('保存先フォルダー').fill('');
  await dialog.getByLabel('ファイル名').fill('.env');
  await dialog.getByRole('button', { name: '作成', exact: true }).click();
  await expect(row(knowledge, '.env')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.crumbs .layer')).toHaveText('Knowledge');
  await editor.click();
  await page.keyboard.insertText('COLOR=blue');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(path.join(kb, '.env'), 'utf8')).toBe('COLOR=blue');

  // With the vault agent on, Schema showing its files lists them there instead.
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
  await expect(toggle).toBeChecked();
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-hidden-files-setting.png' });

  // Turned off, they leave every list at once; the other entries stay.
  await toggle.uncheck();
  await expect.poll(record).toBe(false);
  await close();
  for (const name of ['.secret.txt', '.cache']) await expect(row(knowledge, name)).toHaveCount(0);
  for (const name of ['.env', '.irori']) await expect(row(schema, name)).toHaveCount(0);
  await expect(row(vaultHome, '.env')).toHaveCount(0);
  await expect(row(knowledge, 'note')).toBeVisible();
  await expect(row(schema, 'AGENTS.md')).toBeVisible();
  await page.screenshot({ path: 'test-results/irori-hidden-files-off.png' });

  // A file created while hidden entries are off warns where to find it.
  await page.keyboard.press('ControlOrMeta+n');
  const hiddenCreation = page.getByRole('dialog', { name: '新しいファイル' });
  await hiddenCreation.getByLabel('ファイル名').fill('.env.local');
  await expect(hiddenCreation).toContainText('隠しファイルを表示');
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
  console.log(
    'Hidden files UI passed: dot-named files were made, edited and listed in the ordinary tree, moved to Schema when it showed its files, and left both trees and the vault home at once when the file lists setting was turned off.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
