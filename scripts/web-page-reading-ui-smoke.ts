import { _electron as electron, type Locator } from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';
import { YourAiService } from '../src/host/you';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// An agent reads a web page itself once the person lets it (ADR 101): allowed from the page's
// menu, with the page out of sight too, shown on the bar and the tab, until the permission is
// taken back or the page leaves its site. The site is a local server and
// the CLI a protocol fixture that runs the command it is given; no model runs.
const site = http.createServer((request, response) => {
  response.setHeader('content-type', 'text/html; charset=utf-8');
  response.end(
    `<!doctype html><title>general | Slack 風</title><h1>${request.url}</h1><p>明日の会議は 10 時からです。</p>`,
  );
});
await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
const { port } = site.address() as AddressInfo;
const home = `127.0.0.1:${port}`;

const base = await mkdtemp(path.join(tmpdir(), 'irori page reading UI '));
const userHome = path.join(base, 'home');
await mkdir(userHome);
const bin = path.join(base, 'bin');
await mkdir(bin);
await writeFile(
  path.join(bin, 'agy'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
  { mode: 0o700 },
);
const root = path.join(base, 'Web KB');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(root, 'Knowledge_Base', 'note.md'), '# ノート\n');
const files = new FileService(path.join(base, 'device'));
await files.init();
await new SettingsService(files.dataDir).save({
  vaultAgent: true,
  yourAi: { agent: 'antigravity', models: {} },
});
await new YourAiService(files.dataDir, userHome).create();
const space = await files.register(root, 'Web KB', 'personal');
await new WorkspaceService(files).save('Pages', [space.scopeId]);
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: userHome,
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
await mkdir('test-results', { recursive: true });
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
const errors: string[] = [];
const goTo = (url: string) =>
  app.evaluate(async ({ webContents }, to) => {
    const page = webContents.getAllWebContents().find((item) => item.getType() === 'webview')!;
    await page.executeJavaScript(`void (location.href = ${JSON.stringify(to)})`, true);
  }, url);
/** Where the page itself is, which the address field shows before the page gets there. */
const at = () =>
  app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .find((item) => item.getType() === 'webview')
      ?.getURL(),
  );
try {
  const page = await firstWindow(app);
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Pages' }).click();
  const rail = page.getByRole('navigation', { name: 'vault' });
  const pane = page.getByRole('region', { name: 'Web ページ' });
  const address = page.getByRole('textbox', { name: 'アドレスまたは検索' });
  const web = rail.getByRole('button', { name: 'Web ページ', exact: true });
  const handMenu = (agent: string) => pane.getByRole('button', { name: `${agent} に渡す` });
  const allow = page.getByRole('menuitem', { name: /^読むことを許可/ });
  const readers = pane.getByRole('button', { name: 'このページを読めるエージェント' });
  /** Sends a command to an agent's column and waits for what it answers that with. */
  const ask = async (column: Locator, command: string, printed: string) => {
    const box = column.getByLabel(/への指示$/);
    await box.fill(`run: ${command}`);
    await column.getByRole('button', { name: '送信', exact: true }).click();
    const sent = column.locator('.message.user').last();
    await expect(sent).toHaveText(`run: ${command}`);
    // Only what stands below the request answers it.
    await expect(sent.locator('~ .message.text')).toContainText(printed);
    await expect(column.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  };
  /** The last request the stand-in CLI got in a folder, whole. */
  const lastRequest = async (folder: string) =>
    (await readFile(path.join(folder, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; message?: string })
      .filter((call) => call.type === 'prompt')
      .at(-1)!.message!;

  await web.click();
  // Without a page there is nothing to allow.
  await expect(handMenu('vault agent')).toBeDisabled();
  await address.fill(`${home}/general`);
  await address.press('Enter');
  // The first page also waits for its session to start, seconds on a busy machine.
  await expect.poll(at).toBe(`http://${home}/general`);
  const agents = page.getByRole('button', { name: 'エージェント', exact: true }).first();
  await expect(agents).toHaveAttribute('aria-pressed', 'false');
  await agents.click();
  const vault = page.getByRole('complementary', { name: 'Web KB agent' });
  await vault.getByLabel('エージェント', { exact: true }).selectOption('antigravity');

  // Allowed from the menu that hands it over: the bar says so, and the agent reads it.
  await expect(readers).toHaveCount(0);
  await handMenu('vault agent').click();
  await expect(allow).toContainText(`このタブが ${home} にある間`);
  await page.screenshot({ path: 'test-results/irori-page-allow.png' });
  await allow.click();
  await expect(readers).toBeVisible();
  await ask(vault, 'irori page', `http://${home}/general`);
  const id = /lets you read: (\d+) \(http:\/\/127\.0\.0\.1:\d+\)/.exec(
    await lastRequest(root),
  )?.[1];
  expect(id).toBeTruthy();
  // Another tab shows which one may be read.
  await pane.getByRole('button', { name: '新しいページ' }).click();
  await expect(readers).toHaveCount(0);
  const tabs = pane.getByRole('tablist', { name: '開いているページ' }).getByRole('tab');
  await expect(tabs.first().locator('.web-read')).toBeVisible();
  await expect(tabs.nth(1).locator('.web-read')).toHaveCount(0);
  await tabs.first().click();
  await expect(readers).toBeVisible();

  // The same site keeps it, and so does putting the page out of sight.
  await goTo(`http://${home}/random`);
  await expect(address).toHaveValue(`http://${home}/random`);
  await expect(readers).toBeVisible();
  await web.click();
  await expect(pane).toHaveCount(0);
  await ask(vault, `irori page ${id} | grep /random`, `Address: http://${home}/random`);

  // The irori agent of irori mode is let in as well: the bar names both, and takes one back.
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await web.click();
  await expect(readers).toBeVisible();
  await handMenu('irori agent').click();
  await allow.click();
  await readers.click();
  const taken = page.getByRole('menuitem', { name: /の許可を取り消す$/ });
  await expect(taken).toHaveText([
    'Web KB の vault agent の許可を取り消す',
    'irori agent の許可を取り消す',
  ]);
  await page.screenshot({ path: 'test-results/irori-page-readers.png' });
  await taken.last().click();
  await expect(taken).toHaveCount(0);
  await readers.click();
  await expect(taken).toHaveText(['Web KB の vault agent の許可を取り消す']);
  await page.keyboard.press('Escape');

  // Leaving the site ends the rest, and coming back does not bring it back.
  await goTo(`http://localhost:${port}/elsewhere`);
  await expect(address).toHaveValue(`http://localhost:${port}/elsewhere`);
  await expect(readers).toHaveCount(0);
  await goTo(`http://${home}/general`);
  await expect(address).toHaveValue(`http://${home}/general`);
  await expect(readers).toHaveCount(0);

  expect(errors).toEqual([]);
  console.log(
    'Web page reading UI passed: a vault agent reads with "irori page" the page it was allowed, also out of sight and after moving within its site; the bar and the tab show who may, one is taken back from the bar, and leaving the site ends the rest. Local server and protocol fixture only.',
  );
} finally {
  // A failure during a run leaves the agent working, and irori would ask before it quits.
  await app
    .evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    })
    .catch(() => {});
  await quit(app).catch(() => {});
  site.closeAllConnections();
  site.close();
  await rm(base, { recursive: true, force: true }).catch(() => {});
}
