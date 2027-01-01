import { _electron as electron, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { showEveryWindowItem } from '../tests/fixtures/window-items';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// ADR 021: the vault agent and the Schema layer are optional, and the agent dock
// shows conversations side by side beside the page.
const base = await mkdtemp(path.join(tmpdir(), 'irori dock UI '));
const root = path.join(base, 'Research');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(root, 'Knowledge_Base', 'welcome.md'), '# Welcome\n\nPlain notes.\n');
await writeFile(path.join(root, 'AGENTS.md'), '# Research\n');
const files = new FileService(path.join(base, 'device'));
await files.init();
const space = await files.register(root, 'Research', 'personal');
const fieldRoot = path.join(base, 'Field notes');
await mkdir(path.join(fieldRoot, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(fieldRoot, 'Knowledge_Base', 'site.md'), '# Site\n');
const field = await files.register(fieldRoot, 'Field notes', 'personal');
// A Container (Schema and Contents) beside Research in the same workspace.
const codeRoot = path.join(base, 'Code');
await mkdir(codeRoot, { recursive: true });
await writeFile(path.join(codeRoot, 'README.md'), '# Code\n');
const code = await files.register(codeRoot, 'Code', 'personal', ['contents']);
const workspaces = new WorkspaceService(files);
await workspaces.save('Lab', [space.scopeId, code.scopeId]);
await workspaces.save('Field', [field.scopeId]);
await chooseJapanese(files.dataDir);
await showEveryWindowItem(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
const width = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => element.getBoundingClientRect().width);

async function setVaultAgent(page: Page, on: boolean) {
  await page.getByRole('button', { name: /^設定（/ }).click();
  await page
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: 'vault agent', exact: true })
    .click();
  const box = page.getByRole('switch', { name: 'vault agent を使う', exact: true });
  if (on) await box.check();
  else await box.uncheck();
  await page.keyboard.press('Escape');
}

let app = await launch();
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();

  // Off by default: an editor of Knowledge and Contents, with the irori agent.
  const brain = page.locator('.brain-panel');
  await expect(brain.getByRole('region', { name: 'Knowledge', exact: true })).toBeVisible();
  await expect(brain.getByRole('region', { name: 'Schema', exact: true })).toHaveCount(0);
  await expect(page.locator('.home-card.schema')).toHaveCount(0);
  const showFiles = page.getByRole('button', { name: 'ツリー', exact: true });
  const agents = page.getByRole('button', { name: 'エージェント', exact: true });
  const showPage = page.getByRole('button', { name: 'ページ', exact: true });
  await expect(agents).toHaveAttribute('title', 'irori agent');
  await expect(page.locator('.stage-bar').getByRole('button', { name: 'irori agent' })).toHaveCount(
    0,
  );
  await agents.click();
  const columns = page.locator('.agent-panel');
  await expect(columns).toHaveCount(1);
  await expect(columns.first()).toHaveAttribute('aria-label', 'irori agent');
  await expect(page.getByRole('button', { name: 'irori agent を用意する' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^表示するエージェント/ })).toHaveCount(0);
  await expect(page.locator('.schema-line')).toHaveCount(0);

  // On: the Schema layer returns and the first column shows the vault's agent.
  await setVaultAgent(page, true);
  await expect(brain.getByRole('region', { name: 'Schema', exact: true })).toBeVisible();
  await expect(columns.first()).toHaveAttribute('aria-label', 'Research agent');
  await expect(columns.first().locator('[title*="AGENTS.md"]')).toHaveCount(1);

  // A second column widens the dock past the old limit and keeps its own draft.
  const agentsWidth = () =>
    columns.evaluateAll((all) => all.reduce((sum, item) => sum + item.clientWidth, 0));
  const before = await agentsWidth();
  await columns.first().getByRole('button', { name: '列を追加' }).click();
  await expect(columns).toHaveCount(2);
  await expect.poll(agentsWidth).toBeGreaterThan(before + 200);
  await expect(columns.nth(1)).toHaveAttribute('aria-label', 'Research agent');
  const first = columns.first().getByRole('textbox', { name: 'エージェントへの指示' });
  const second = columns.nth(1).getByRole('textbox', { name: 'エージェントへの指示' });
  await expect(second).toBeEnabled();
  await second.fill('二列目の下書き');
  await expect(first).toHaveValue('');

  // Each workspace keeps its own columns: another shows one, and coming back shows two.
  const tabStrip = page.getByRole('navigation', { name: 'ワークスペース', exact: true });
  await tabStrip.getByRole('button', { name: 'ワークスペースを開く' }).click();
  await page.locator('.workspace-card').filter({ hasText: 'Field' }).click();
  await expect(columns).toHaveCount(1);
  await expect(columns.first()).toHaveAttribute('aria-label', 'Field notes agent');
  await tabStrip.getByRole('button', { name: 'Lab', exact: true }).click();
  await expect(columns).toHaveCount(2);
  await expect(columns.nth(1)).toHaveAttribute('aria-label', 'Research agent');
  await expect(second).toHaveValue('二列目の下書き');

  // Each vault keeps its own columns too: the Container beside it in the workspace
  // shows one, and coming back to Research shows both, with the second's draft.
  const rail = page.getByRole('navigation', { name: 'vault' });
  await rail.getByRole('button', { name: /^Code・AI/ }).click();
  await expect(columns).toHaveCount(1);
  await expect(columns.first()).toHaveAttribute('aria-label', 'Code agent');
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(columns).toHaveCount(2);
  await expect(columns.first()).toHaveAttribute('aria-label', 'Research agent');
  await expect(columns.nth(1)).toHaveAttribute('aria-label', 'Research agent');
  await expect(second).toHaveValue('二列目の下書き');
  // Opening the Container's agent from irori mode shows it in the Container's first
  // column, though that column was left showing the irori agent; Research's stay.
  await rail.getByRole('button', { name: /^Code・AI/ }).click();
  await columns
    .first()
    .getByRole('button', { name: /^表示するエージェント/ })
    .click();
  await page.getByRole('menuitemradio', { name: 'irori agent' }).click();
  await expect(columns.first()).toHaveAttribute('aria-label', 'irori agent');
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(columns).toHaveCount(2);
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await page.getByRole('radio', { name: 'vault agent', exact: true }).click();
  await page
    .getByRole('complementary', { name: 'vault agent' })
    .getByRole('group', { name: 'Code agent' })
    .getByRole('button', { name: '会話を開く', exact: true })
    .click();
  await expect(columns).toHaveCount(1);
  await expect(columns.first()).toHaveAttribute('aria-label', 'Code agent');
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(columns).toHaveCount(2);
  await expect(columns.first()).toHaveAttribute('aria-label', 'Research agent');
  await expect(second).toHaveValue('二列目の下書き');

  // The column can show the irori agent instead.
  await columns
    .nth(1)
    .getByRole('button', { name: /^表示するエージェント/ })
    .click();
  await page.getByRole('menuitemradio', { name: 'irori agent' }).click();
  await expect(columns.nth(1)).toHaveAttribute('aria-label', 'irori agent 2');
  await expect(columns.first()).toHaveAttribute('aria-label', 'Research agent');

  // Closing a later column keeps the first; the second column's draft stays on the device.
  await columns.nth(1).getByRole('button', { name: 'この列を閉じる' }).click();
  await expect(columns).toHaveCount(1);
  // The note's find shortcuts leave a composer draft and its focus alone (#807).
  await brain.getByRole('button', { name: 'welcome', exact: true }).click();
  await expect(page.locator('.document-editor')).toContainText('Plain notes.');
  await first.fill('検索しても残る下書き');
  for (const key of ['ControlOrMeta+f', 'ControlOrMeta+g', 'F3']) {
    await page.keyboard.press(key);
    await expect(page.locator('.find-bar')).toBeHidden();
    await expect(first).toBeFocused();
  }

  // Settings owns the keyboard. Workspace keys cannot change the layout or
  // stack a search dialog on top of it (#801).
  await page.keyboard.press('ControlOrMeta+,');
  const settings = page.getByRole('dialog', { name: '設定', exact: true });
  await expect(settings).toBeVisible();
  for (const key of ['KeyE', 'KeyA', 'KeyP', 'KeyB'])
    await page.keyboard.press(`ControlOrMeta+Shift+${key}`);
  await page.keyboard.press('Control+Backquote');
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(showFiles).toHaveAttribute('aria-pressed', 'true');
  await expect(agents).toHaveAttribute('aria-pressed', 'true');
  await expect(showPage).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.session-board')).toBeVisible();
  await expect(page.locator('.terminal-panel')).toHaveCount(0);

  const resizeWindow = (w: number) =>
    app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), w);
  // A window made narrow and wide again behind irori mode has the vault's files as they were:
  // the vault out of sight measures nothing, which must not count as folding them.
  const vaults = page.getByRole('navigation', { name: 'vault' });
  await vaults.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(page.locator('.brain-pane')).toBeHidden();
  await resizeWindow(980);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(980);
  await resizeWindow(1440);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await vaults.getByRole('button', { name: /^Research/ }).click();
  await expect.poll(() => width(page, '.brain-pane')).toBeGreaterThan(200);
  await expect(showFiles).toHaveAttribute('aria-pressed', 'true');

  // Requesting the tree explicitly overrides the automatic fold on that narrow window. The
  // key turns round what the header's button says, which follows the fold by a moment.
  await resizeWindow(980);
  await expect(showFiles).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ControlOrMeta+Shift+KeyE');
  await expect.poll(() => width(page, '.brain-pane')).toBeGreaterThan(200);
  await resizeWindow(1440);
  await columns.first().getByRole('button', { name: '列を追加' }).click();
  await expect(columns.nth(1).getByRole('textbox', { name: 'エージェントへの指示' })).toHaveValue(
    '二列目の下書き',
  );
  // The first column closing, the one beside takes its place with its own draft; the
  // closed column's stays under the number it frees, as a later column's does (#892).
  await first.fill('一列目の下書き');
  await columns.first().getByRole('button', { name: 'この列を閉じる' }).click();
  await expect(columns).toHaveCount(1);
  await expect(first).toHaveValue('二列目の下書き');
  await columns.first().getByRole('button', { name: '列を追加' }).click();
  await expect(second).toHaveValue('一列目の下書き');

  await columns.nth(1).getByRole('button', { name: 'この列を閉じる' }).click();
  await expect(columns).toHaveCount(1);

  // Off again: the Schema layer leaves and the dock shows the irori agent alone.
  await setVaultAgent(page, false);
  await expect(brain.getByRole('region', { name: 'Schema', exact: true })).toHaveCount(0);
  await expect(columns.first()).toHaveAttribute('aria-label', 'irori agent');
  await columns.first().getByRole('button', { name: 'irori agent を閉じる' }).click();
  await expect(columns).toHaveCount(0);
  await expect(agents).toHaveAttribute('aria-pressed', 'false');
  await expect(agents).toHaveAttribute('title', 'irori agent');

  // The rail folds the vault panel away and brings it back; folded, it takes no focus.
  const research = rail.getByRole('button', { name: /^Research・AI/ });
  await page.keyboard.press('ControlOrMeta+Shift+KeyE');
  await expect.poll(() => width(page, '.brain-pane')).toBeLessThan(2);
  await expect(page.locator('#brain')).toHaveAttribute('inert', '');
  await research.click();
  await expect.poll(() => width(page, '.brain-pane')).toBeGreaterThan(200);
  await expect(page.locator('#brain')).not.toHaveAttribute('inert', '');
  await research.click();
  await expect.poll(() => width(page, '.brain-pane')).toBeLessThan(2);

  // The agents open and close with their key.
  await page.keyboard.press('ControlOrMeta+Shift+KeyA');
  await expect(columns).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Shift+KeyA');
  await expect(columns).toHaveCount(0);

  // The fold is written on the device before the restart that reads it.
  await expect
    .poll(
      async () =>
        JSON.parse(await readFile(path.join(files.dataDir, 'device-settings.json'), 'utf8'))
          .layouts['react-resizable-panels:irori-islands:brain:stage'],
      { message: 'The fold was not kept on the device.' },
    )
    .toContain('"brain":0');
} finally {
  await quit(app);
}

app = await launch();
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  // The folded vault panel stays folded, and the rail brings it back.
  await expect.poll(() => width(page, '.brain-pane')).toBeLessThan(2);
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: /^Research・AI/ })
    .click();
  await expect.poll(() => width(page, '.brain-pane')).toBeGreaterThan(200);
} finally {
  await quit(app);
}
if (errors.length) throw Error(errors.join('\n'));
console.log(
  'Dock UI smoke passed: optional vault agent, columns side by side and kept per vault, a fold kept over a restart',
);
