import { _electron as electron, type Page } from '@playwright/test';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CloudService } from '../src/cloud/service';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';

// A vault's screen (ADR 113): its files, one agent, and a right frame with the page of what is
// open above the Sandbox of the session on show; and a task's Sandbox there from its first file
// to its end (ADR 112): the destination its agent names with irori's command, taking a file
// out, a session beside it, its days, its log, closing it and deleting it. `codex` is a protocol
// fixture that runs the one command a request holds. No model runs.
if (process.platform === 'win32') skip('The CLI fixture is POSIX only.');
const base = await mkdtemp(path.join(tmpdir(), 'irori sandbox UI '));
const home = path.join(base, 'home');
const bin = path.join(base, 'bin');
const root = path.join(base, '製品ノート');
const drive = path.join(base, '共有ドライブ');
for (const folder of [home, bin, root, drive, `${root}/Knowledge_Base`, `${root}/contents`])
  await mkdir(folder, { recursive: true });
await writeFile(
  path.join(root, 'Knowledge_Base', '売上の見方.md'),
  '# 売上の見方\n\n四半期ごとに見る。\n',
);
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node
if (process.argv[2] === 'models') process.exit(0);
import(${JSON.stringify(
    pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href,
  )}).then((m) => m.run('codex'));
`,
  { mode: 0o700 },
);
// What an agent does in one command, so that a request stays a line.
await writeFile(
  path.join(bin, 'make-report'),
  `#!/bin/sh
set -e
mkdir -p "$IRORI_SESSION_WORK/data"
printf '# 四半期の売上\\n\\nQ2 は Q1 の 1.5 倍。\\n' > "$IRORI_SESSION_WORK/四半期の売上.md"
printf 'quarter,sales\\nQ1,12\\nQ2,18\\n' > "$IRORI_SESSION_WORK/data/cleaned.csv"
printf '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#fff"/><rect x="50" y="90" width="80" height="90" fill="#8a7"/><rect x="190" y="45" width="80" height="135" fill="#586"/></svg>' > "$IRORI_SESSION_WORK/chart.svg"
irori destination 四半期の売上.md Knowledge_Base/
irori destination chart.svg contents/共有/2027-q2.svg
`,
  { mode: 0o700 },
);
const files = new FileService(path.join(base, 'device'));
await files.init();
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const { scopeId } = await files.register(root, '製品ノート', 'personal');
await new CloudService(files).addLocal({
  scopeId,
  contentsRoot: 'contents',
  name: '共有',
  path: drive,
});
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: home,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
await mkdir('test-results', { recursive: true });
/** The same state in the three themes and the two narrower widths, to be looked at. */
async function shots(page: Page, name: string) {
  const shot = (kind: string) =>
    page.screenshot({ path: `test-results/irori-sandbox-${name}-${kind}.png` });
  for (const theme of ['light', 'dark', 'hearth'] as const) {
    await page.evaluate((value) => void window.irori.saveDeviceSettings({ theme: value }), theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await shot(theme);
  }
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  for (const width of [1280, 980]) {
    await page.setViewportSize({ width, height: size.height });
    await shot(`${width}`);
  }
  await page.setViewportSize(size);
}
const errors: string[] = [];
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
  page.setDefaultTimeout(20000);
  await page.getByRole('checkbox', { name: /製品ノート/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  const column = page.getByRole('complementary', { name: '製品ノート agent' });
  const sandbox = page.getByRole('region', { name: 'Sandbox', exact: true });
  const row = (name: string) => sandbox.locator(`[data-entry="${name}"]`);
  const send = async (text: string) => {
    await column.getByLabel('エージェントへの指示').fill(text);
    await column.getByRole('button', { name: '送信', exact: true }).click();
  };

  // A vault opens with its files, its agent and an empty Sandbox; no page is over it.
  await expect(column).toBeVisible();
  await expect(sandbox).toContainText('フォルダやファイルはありません');
  await column.getByLabel('エージェント', { exact: true }).selectOption('codex');
  await shots(page, 'new');

  await send('四半期の売上をまとめてください。\nrun: make-report');
  await expect(row('四半期の売上.md')).toBeVisible();
  await expect(row('四半期の売上.md').locator('.sandbox-place')).toHaveText('四半期の売上.md');
  await expect(row('chart.svg').locator('.sandbox-place')).toHaveText('共有/2027-q2.svg');
  await expect(sandbox.locator('.sandbox-days')).toHaveText('7 日');
  await expect(column.locator('.message.done')).toContainText('完了');
  await shots(page, 'files');

  // A file of the Sandbox opens above it, named by its place there.
  const stage = page.locator('#editor-main');
  await row('chart.svg').click();
  await expect(row('chart.svg')).toHaveAttribute('aria-current', 'page');
  await expect(stage.getByRole('img', { name: 'chart.svg' })).toBeVisible();
  await expect(stage.getByRole('navigation', { name: '場所' })).toContainText('Sandbox');
  await shots(page, 'file');

  // Taken out where its agent said, the page goes on with it at its place.
  await sandbox.getByRole('button', { name: 'chart.svg を取り出す' }).click();
  const taken = sandbox.locator('.tree-row.muted');
  await expect(taken).toHaveText('chart.svg共有/2027-q2.svg');
  await expect(row('chart.svg')).toHaveCount(0);
  await expect(stage.getByRole('navigation', { name: '場所' })).toContainText('2027-q2.svg');
  await stat(path.join(drive, '2027-q2.svg'));
  // Carried to a folder of the files by hand.
  await row('data/cleaned.csv').dragTo(page.locator('.brain-panel [data-entry="Knowledge_Base"]'));
  await expect(taken).toHaveCount(2);
  await stat(path.join(root, 'Knowledge_Base/cleaned.csv'));
  // Or to a place the person writes.
  await sandbox
    .getByRole('button', { name: '四半期の売上.md を取り出す' })
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: '別の場所へ取り出す…' }).click();
  const taking = page.getByRole('dialog', { name: '取り出す' });
  await taking.getByLabel('取り出す先').fill('AGENTS.md');
  await taking.getByRole('button', { name: '取り出す', exact: true }).click();
  await expect(taking.getByRole('alert')).toBeVisible();
  await shots(page, 'taking');
  await taking.getByRole('button', { name: 'キャンセル' }).click();

  // A session beside the first works in the same Sandbox.
  await column.getByRole('button', { name: '同じ Sandbox で新しい会話' }).click();
  await expect(column.locator('.message.user')).toHaveCount(0);
  await expect(row('四半期の売上.md')).toBeVisible();
  await send('表も作ってください。\nrun: echo "| Q1 | 12 |" > "$IRORI_SESSION_WORK/表.md"');
  await expect(row('表.md')).toBeVisible();
  await expect(column.locator('.message.done')).toContainText('完了');
  await shots(page, 'beside');

  // The person names the task, and reads what was done for it.
  const menu = async (name: string) => {
    await sandbox.getByRole('button', { name: 'Sandbox の操作' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await menu('名前を変更');
  await sandbox.getByLabel('タスクの名前').fill('四半期の報告');
  await page.keyboard.press('Enter');
  await expect(sandbox.locator('.sandbox-task')).toHaveText('四半期の報告');
  await menu('ログ');
  const log = page.getByRole('region', { name: 'ログ' });
  await expect(log).toContainText('四半期の報告');
  await shots(page, 'log');

  // Near its end the Sandbox says so, and is kept longer when asked.
  const records = path.join(files.dataDir, 'session-work');
  for (const name of await readdir(records)) {
    const file = path.join(records, name);
    const record = JSON.parse(await readFile(file, 'utf8'));
    if (record.lastUse)
      await writeFile(file, JSON.stringify({ ...record, lastUse: Date.now() - 6 * 86_400_000 }));
  }
  await column.getByRole('tab').first().click();
  await expect(sandbox.getByRole('status')).toContainText('あと 1 日で消えます');
  await shots(page, 'soon');
  await sandbox.getByRole('status').getByRole('button', { name: '延長' }).click();
  await expect(sandbox.locator('.sandbox-days')).toHaveText('7 日');

  // Closing it: the named place is offered, the rest is left.
  await sandbox.getByRole('button', { name: 'タスクを閉じる' }).click();
  const closing = page.getByRole('dialog', { name: 'タスクを閉じる' });
  await expect(closing.getByLabel('四半期の売上.md の取り出す先')).toHaveValue('named');
  await expect(closing.getByLabel('表.md の取り出す先')).toHaveValue('leave');
  await expect(closing.getByRole('status')).toHaveCount(0);
  await shots(page, 'closing');
  await closing.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(sandbox.getByRole('img', { name: '閉じたタスク' })).toBeVisible();
  await stat(path.join(root, 'Knowledge_Base/四半期の売上.md'));
  await expect(row('表.md')).toBeVisible();
  await shots(page, 'closed');

  await menu('今すぐ消す');
  const deleting = page.getByRole('dialog', { name: 'Sandbox を今すぐ消す' });
  await shots(page, 'deleting');
  await deleting.getByRole('button', { name: '消す', exact: true }).click();
  await expect(sandbox).toContainText('フォルダやファイルはありません');
  expect(errors).toEqual([]);
  console.log(
    'Sandbox UI passed: a vault opens with its files, its agent and its Sandbox; a page over the Sandbox; the place an agent names; taking files out; a session beside another; its name, log, days, closing and deletion. No model inference.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
