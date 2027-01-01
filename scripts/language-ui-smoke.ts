import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Every name the fixture supplies is English, so any Japanese left on screen after
// switching to English is interface text that was not translated.
const base = await mkdtemp(path.join(tmpdir(), 'irori language UI '));
const root = path.join(base, 'Research');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(root, 'Knowledge_Base', 'welcome.md'), '# Welcome\n\nPlain notes.\n');
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const space = await files.register(root, 'Research', 'personal');
await new WorkspaceService(files).save('Lab', [space.scopeId]);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];
/** The screens looked at in English. */
const visited: string[] = [];

/**
 * Japanese interface text on screen: visible text and accessible names. Text
 * marked as Japanese, such as the button that offers 日本語, is meant to stay.
 */
async function japaneseLeft(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
    const marked = new Set(
      [...document.querySelectorAll<HTMLElement>('body [lang="ja"]')].map((element) =>
        element.innerText.trim(),
      ),
    );
    const hits: string[] = [];
    for (const line of document.body.innerText.split('\n'))
      if (japanese.test(line) && !marked.has(line.trim())) hits.push(line.trim());
    for (const element of document.querySelectorAll('[aria-label], [placeholder], [title]'))
      for (const name of ['aria-label', 'placeholder', 'title']) {
        const value = element.getAttribute(name);
        if (value && japanese.test(value)) hits.push(`${name}=${value}`);
      }
    return [...new Set(hits)];
  });
  expect(found, `Japanese interface text left on ${where}`).toEqual([]);
  visited.push(where);
}

/** The labels of the host's menu bar and of its menus. */
const menuLabels = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) =>
    (Menu.getApplicationMenu()?.items ?? []).flatMap((item) => [
      item.label,
      ...(item.submenu?.items ?? []).map((entry) => entry.label),
    ]),
  );

const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  // A new device starts in English (ADR 011).
  await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
  // A checked vault brings the form of a new workspace on screen.
  await page.getByRole('checkbox', { name: 'Research', exact: true }).check();
  await expect(page.getByRole('textbox', { name: 'Workspace name' })).toBeVisible();
  await japaneseLeft(page, 'the startup screen');

  // The startup screen has no rail, so it offers the language itself.
  await page.getByRole('button', { name: '日本語', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ワークスペースを選択' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('ja');

  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  await expect(page.getByRole('button', { name: 'エージェント', exact: true })).toBeVisible();

  // The switch is immediate: no restart, and the open workspace stays open.
  await page.getByRole('button', { name: /^設定（/ }).click();
  await page
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: '言語とテーマ', exact: true })
    .click();
  await page.getByRole('radio', { name: 'English', exact: true }).check();
  // The theme's tile shows a short name, and keeps the full one as its tooltip (ADR 055).
  await expect(
    page.locator('.settings-choices.theme .settings-tile').filter({ hasText: /^System$/ }),
  ).toHaveAttribute('title', 'Match system');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('en');
  await expect(page.getByRole('button', { name: 'Agents', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'welcome', exact: true }).click();
  await expect(page.locator('.document-editor')).toContainText('Plain notes.');
  await japaneseLeft(page, 'the workspace with a note open');

  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Materials and outputs' }).click();
  const records = page.getByRole('region', { name: 'Materials and outputs' });
  await expect(
    records.getByRole('searchbox', { name: 'Search materials and outputs' }),
  ).toBeVisible();
  await expect(records.getByRole('heading', { name: 'Registered outputs' })).toBeVisible();
  await expect(records.getByRole('heading', { name: 'Register an output' })).toBeVisible();
  await japaneseLeft(page, 'the materials and outputs');
  await records.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'Cloud connection for Research', exact: true }).click();
  const cloud = page.getByRole('dialog', { name: 'Cloud connection' });
  await expect(cloud).toBeVisible();
  await expect(cloud.locator('.connections')).toHaveAttribute('aria-busy', 'false');
  await japaneseLeft(page, 'the cloud connection dialog');
  await cloud.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: /^Search \(/ }).click();
  const search = page.getByRole('dialog', { name: 'Search in KB' });
  await expect(search).toBeVisible();
  await japaneseLeft(page, 'the search dialog');
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);

  await page.getByRole('button', { name: 'Create in Knowledge', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'New file', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'New note', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await japaneseLeft(page, 'the note creation dialog');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(page.locator('.agent-panel')).toBeVisible();
  await japaneseLeft(page, 'the vault agent');
  await page.getByRole('button', { name: 'Close vault agent' }).click();

  const modes = page.getByRole('radiogroup', { name: 'vault view' });
  await modes.getByRole('radio', { name: /^Changes/ }).click();
  await expect(page.locator('.git-sidebar')).toBeVisible();
  await japaneseLeft(page, 'source control');
  await modes.getByRole('radio', { name: 'Files', exact: true }).click();

  await page.getByRole('button', { name: 'vault menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'vault settings', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'vault settings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Color', exact: true })).toBeVisible();
  await japaneseLeft(page, 'the brain settings sheet');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The Overview, as a map and side by side.
  await page.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Vault mapping' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'irori agent' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up the irori agent' })).toBeVisible();
  await page.getByRole('radio', { name: 'vault agents', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'vault agents' })).toBeVisible();
  await japaneseLeft(page, 'the Overview map');
  await page.getByRole('radio', { name: 'Columns', exact: true }).click();
  await expect(page.getByRole('region', { name: 'vaults side by side' })).toBeVisible();
  await japaneseLeft(page, 'the Overview columns');

  // The host speaks the same language: a message it writes arrives in English.
  const hostMessage = await page.evaluate(() =>
    window.irori.openUrl('file:///etc/passwd').then(
      () => '',
      (error) => String(error),
    ),
  );
  expect(hostMessage).toContain('Only http or https links');
  // Its menu bar too, rebuilt when the language changed.
  await expect.poll(() => menuLabels(app)).toEqual(expect.arrayContaining(['Edit', 'Select All']));
  await page.screenshot({ path: 'test-results/irori-english.png' });
  expect(errors).toEqual([]);
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
console.log(`Language UI passed: English on ${visited.join(', ')}.`);
