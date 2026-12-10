import { _electron as electron, expect, type Page } from '@playwright/test';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { showEveryWindowItem } from '../tests/fixtures/window-items';

// ADR 089: a vault lane's header shows or hides its files, page and agents on the spot.
const base = await mkdtemp(path.join(tmpdir(), 'irori lanes UI '));
const root = path.join(base, 'Research');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(root, 'Knowledge_Base', 'welcome.md'), '# Welcome\n\nPlain notes.\n');
const files = new FileService(path.join(base, 'device'));
await files.init();
const space = await files.register(root, 'Research', 'personal');
await new WorkspaceService(files).save('Lab', [space.scopeId]);
await chooseJapanese(files.dataDir);
await showEveryWindowItem(files.dataDir);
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
const width = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => element.getBoundingClientRect().width);

try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();

  const header = page.locator('.lane-header');
  await expect(header).toContainText('Research');
  const parts = header.getByRole('group', { name: 'Research に出すもの' });
  const filesButton = parts.getByRole('button', { name: 'ツリー', exact: true });
  const pageButton = parts.getByRole('button', { name: 'ページ', exact: true });
  const agentsButton = parts.getByRole('button', { name: 'エージェント', exact: true });
  // A vault opens with its files and page, and the agents closed.
  await expect(filesButton).toHaveAttribute('aria-pressed', 'true');
  await expect(pageButton).toHaveAttribute('aria-pressed', 'true');
  await expect(agentsButton).toHaveAttribute('aria-pressed', 'false');

  // Files and agents, all three, then the agents alone.
  await agentsButton.click();
  await expect(agentsButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.agent-panel').first()).toBeVisible();
  await pageButton.click();
  await expect(pageButton).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => width(page, '.stage-pane')).toBeLessThan(1);
  await filesButton.click();
  await expect(filesButton).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => width(page, '.brain-pane')).toBeLessThan(1);
  await expect(page.locator('.agent-panel').first()).toBeVisible();

  // Closing the agents with the page hidden brings the page back: the lane never empties.
  await agentsButton.click();
  await expect(agentsButton).toHaveAttribute('aria-pressed', 'false');
  await expect(pageButton).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => width(page, '.stage-pane')).toBeGreaterThan(200);
  // The lane without its agents comes back as it was laid out, files and all, and says so.
  await expect.poll(() => width(page, '.brain-pane')).toBeGreaterThan(200);
  await expect(filesButton).toHaveAttribute('aria-pressed', 'true');
  // Hiding the page with the agents closed opens them beside it.
  await pageButton.click();
  await expect(agentsButton).toHaveAttribute('aria-pressed', 'true');
  await expect(pageButton).toHaveAttribute('aria-pressed', 'false');
  // With the agents, the files are as they were left beside them: folded, and not pressed.
  await expect.poll(() => width(page, '.brain-pane')).toBeLessThan(1);
  await expect(filesButton).toHaveAttribute('aria-pressed', 'false');
  await filesButton.click();
  await expect.poll(() => width(page, '.brain-pane')).toBeGreaterThan(200);
  await expect(filesButton).toHaveAttribute('aria-pressed', 'true');

  expect(errors).toEqual([]);
  console.log(
    'Lanes UI passed: the lane header shows the vault, and its files, page and agents are shown and hidden from it in every combination that leaves the page or the agents.',
  );
} finally {
  await app.close();
}
