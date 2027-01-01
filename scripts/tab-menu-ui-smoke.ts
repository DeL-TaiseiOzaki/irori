import { _electron as electron, type Page } from '@playwright/test';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// A workspace tab's right click (ADR 067): a tab is duplicated, the same workspace then
// open in two tabs that each keep their own place; one, the others or those to the right
// close; and a tab moves to a new window.
const base = await mkdtemp(path.join(tmpdir(), 'irori tab menu UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const vault = async (name: string) => {
  const folder = path.join(base, name);
  await mkdir(folder);
  return (await files.register(folder, name, 'personal')).scopeId;
};
const one = await vault('一つ目のKB');
const two = await vault('二つ目のKB');
// A link out of the vault is listed and does not open.
await writeFile(path.join(base, 'elsewhere.md'), '# Elsewhere\n');
await mkdir(path.join(base, '二つ目のKB', 'Knowledge_Base'), { recursive: true });
await symlink(
  path.join(base, 'elsewhere.md'),
  path.join(base, '二つ目のKB', 'Knowledge_Base', 'outside.md'),
);
const three = await vault('三つ目のKB');
const workspaces = new WorkspaceService(files);
await workspaces.save('調べもの', [one, two]);
await workspaces.save('書きもの', [three]);
await chooseJapanese(files.dataDir);
const home = path.join(base, 'home');
await mkdir(home);
const env = { ...process.env, HOME: home, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), '.'],
  env,
});
const errors: string[] = [];
const windowCount = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const strip = (page: Page) => page.getByRole('navigation', { name: 'ワークスペース' });
const names = (page: Page) => strip(page).locator('.workspace-tab').allInnerTexts();
const tabs = (page: Page, name: string) => strip(page).getByRole('button', { name, exact: true });
const shownVault = (page: Page) => page.locator('.brain-panel').first();
/**
 * Right-clicks the `nth` tab named `name` and picks `item` from its menu. Astryx's menu
 * runs the item after it closes, so what follows waits for the result.
 */
async function choose(page: Page, name: string, nth: number, item: string) {
  await expect(tabs(page, name).nth(nth)).toBeEnabled();
  await tabs(page, name).nth(nth).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: `${name} のタブ` });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: item, exact: true }).click();
  await expect(menu).toHaveCount(0);
}
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: '調べもの' }).click();
  // The workspace's second vault on show is where its tab is left.
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: /^二つ目のKB/ })
    .click();
  await expect(shownVault(page)).toHaveAttribute('aria-label', '二つ目のKB');
  // Something said of this vault: why an entry of it does not open.
  await shownVault(page).locator('.tree-row', { hasText: 'outside' }).click();
  const said = page.locator('.status-message');
  await expect(said).not.toHaveText('');
  await page.getByRole('button', { name: 'ワークスペースを開く' }).click();
  await page.locator('.workspace-card').filter({ hasText: '書きもの' }).click();
  await expect(tabs(page, '書きもの')).toHaveAttribute('aria-current', 'page');
  // What was said of a vault is not said beside another workspace's.
  await expect(said).toHaveText('');

  // The menu offers what a browser's does; a window's tabs can all be closed but one.
  await tabs(page, '調べもの').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: '調べもの のタブ' });
  for (const item of [
    'タブを複製',
    '新しいウィンドウに移動',
    'タブを閉じる',
    '他のタブを閉じる',
    '右側のタブを閉じる',
  ])
    await expect(menu.getByRole('menuitem', { name: item, exact: true })).toBeEnabled();
  // The menu is drawn inside the title bar. Playwright's clicks do not pass the system's
  // hit test, so this checks what that test reads: no item lies in the bar's drag region,
  // where a person's click would move the window instead of choosing the item.
  expect(
    await menu
      .getByRole('menuitem')
      .evaluateAll((items) =>
        items.map((item) => getComputedStyle(item).getPropertyValue('-webkit-app-region')),
      ),
  ).toEqual(Array(5).fill('no-drag'));
  await mkdir('test-results', { recursive: true });
  await menu.evaluate((popup) => Promise.all(popup.getAnimations().map((done) => done.finished)));
  await page.screenshot({ path: 'test-results/irori-tab-menu.png' });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // Duplicated, it opens after itself and on show, where the tab was left.
  await choose(page, '調べもの', 0, 'タブを複製');
  await expect.poll(() => names(page)).toEqual(['調べもの', '調べもの', '書きもの']);
  await expect(tabs(page, '調べもの').nth(1)).toHaveAttribute('aria-current', 'page');
  await expect(shownVault(page)).toHaveAttribute('aria-label', '二つ目のKB');
  // Each tab keeps its own place.
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: /^一つ目のKB/ })
    .click();
  await expect(shownVault(page)).toHaveAttribute('aria-label', '一つ目のKB');
  await tabs(page, '調べもの').nth(0).click();
  await expect(tabs(page, '調べもの').nth(0)).toHaveAttribute('aria-current', 'page');
  await expect(shownVault(page)).toHaveAttribute('aria-label', '二つ目のKB');
  await tabs(page, '調べもの').nth(1).click();
  await expect(shownVault(page)).toHaveAttribute('aria-label', '一つ目のKB');

  // Those to the right of the first close; the copy was on show, so the first comes on show.
  await choose(page, '調べもの', 0, '右側のタブを閉じる');
  await expect.poll(() => names(page)).toEqual(['調べもの']);
  await expect(tabs(page, '調べもの')).toHaveAttribute('aria-current', 'page');
  await expect(shownVault(page)).toHaveAttribute('aria-label', '二つ目のKB');
  // A window's one tab can be closed but not moved, and has no others to close.
  await tabs(page, '調べもの').click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: '新しいウィンドウに移動' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: '他のタブを閉じる' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: '右側のタブを閉じる' })).toBeDisabled();
  await page.keyboard.press('Escape');

  // The others close, the one right-clicked stays and comes on show.
  await page.getByRole('button', { name: 'ワークスペースを開く' }).click();
  await page.locator('.workspace-card').filter({ hasText: '書きもの' }).click();
  await expect(tabs(page, '書きもの')).toHaveAttribute('aria-current', 'page');
  await choose(page, '調べもの', 0, '他のタブを閉じる');
  await expect.poll(() => names(page)).toEqual(['調べもの']);
  await expect(tabs(page, '調べもの')).toHaveAttribute('aria-current', 'page');
  // One of a workspace's two tabs closes from its menu.
  await choose(page, '調べもの', 0, 'タブを複製');
  await choose(page, '調べもの', 1, 'タブを閉じる');
  await expect.poll(() => names(page)).toEqual(['調べもの']);

  // Moved to a new window from its menu, the copy opens there; this window keeps the first.
  await choose(page, '調べもの', 0, 'タブを複製');
  const [moved] = await Promise.all([
    app.waitForEvent('window'),
    choose(page, '調べもの', 1, '新しいウィンドウに移動'),
  ]);
  moved.on('pageerror', (error) => errors.push(String(error)));
  await expect(tabs(moved, '調べもの')).toHaveAttribute('aria-current', 'page');
  await expect(shownVault(moved)).toHaveAttribute('aria-label', '二つ目のKB');
  await expect.poll(() => names(page)).toEqual(['調べもの']);
  expect(await windowCount()).toBe(2);

  expect(errors).toEqual([]);
  console.log(
    'Tab menu UI passed: a tab duplicated with its place, two tabs of one workspace each keeping theirs, one, the others and those to the right closed, and a tab moved to a new window from its menu.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
