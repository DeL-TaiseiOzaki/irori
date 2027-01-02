import { _electron as electron, type Page } from '@playwright/test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';

// A turn as its conversation shows it (ADR 117): one line while a command runs, a row per
// sub-agent of Claude Code's own, and the turn folded once it has ended; its steps, and one
// sub-agent's assignment, steps and report, in the details; the session's name and, on its
// card, its state and newest message (ADR 118). `claude` is a protocol fixture
// held between the parts of its turn. No model runs.
if (process.platform === 'win32') skip('The CLI fixture is POSIX only.');
const base = await mkdtemp(path.join(tmpdir(), 'irori work details UI '));
const home = path.join(base, 'home');
const bin = path.join(base, 'bin');
const go = path.join(base, 'go');
const root = path.join(base, 'KB');
for (const folder of [home, bin, go, root]) await mkdir(folder);
await writeFile(path.join(root, 'note.md'), '# Note\n');
await writeFile(
  path.join(bin, 'claude'),
  `#!/usr/bin/env node
import(${JSON.stringify(
    pathToFileURL(path.resolve('tests/fixtures/claude-sub-agents.mjs')).href,
  )}).then((m) => m.run(${JSON.stringify(go)}));
`,
  { mode: 0o700 },
);
const files = new FileService(path.join(base, 'device'));
await files.init();
await new SettingsService(files.dataDir).save({ vaultAgent: true });
await files.register(root, '製品ノート', 'personal');
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: home,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
  IRORI_FIXTURE_TITLE: '設定画面の文言の統一',
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const on = (part: string) => writeFile(path.join(go, part), '');
await mkdir('test-results', { recursive: true });
/** The same state in the three themes and the two narrower widths, to be looked at. */
async function shots(page: Page, name: string) {
  const shot = (kind: string) =>
    page.screenshot({ path: `test-results/irori-work-${name}-${kind}.png` });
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
  await column.getByLabel('エージェント', { exact: true }).selectOption('claude');
  await column.getByLabel('エージェントへの指示').fill('設定画面の文言を揃えてください。');
  await column.getByRole('button', { name: '送信', exact: true }).click();

  // While a command runs: what was said, and one line with the command and its time.
  const log = column.getByRole('log');
  const live = column.locator('.live-line');
  await expect(log).toContainText('まず、設定画面の文言がどこにあるかを探します。');
  await expect(live.locator('.step-verb')).toHaveText('Bash');
  await expect(live.locator('.step-target')).toHaveText('npm run build -- --mode production');
  await expect(live.locator('time')).toHaveText(/^0:0[1-9]$/);
  await expect(log.locator('.step')).toHaveCount(0);
  // The column is headed with the session's name, the first line of its request until Claude
  // Code has named it; its card says under its state what the agent has just said (ADR 118).
  const name = column.locator('.agent-session-name');
  // Its card stands in irori mode's column of sessions (ADR 113 decision 6).
  const rail = page.getByRole('navigation', { name: 'vault' });
  const card = page
    .getByRole('complementary', { name: 'セッション', exact: true })
    .locator('.session-card:not(.sub)');
  const onCard = async (check: () => Promise<void>) => {
    await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
    await check();
    await rail.getByRole('button', { name: /^製品ノート・AI/ }).click();
    await expect(log).toBeVisible();
  };
  await expect(name).toHaveText('設定画面の文言を揃えてください。');
  await onCard(async () => {
    await expect(card.locator('.session-card-state')).toHaveText('実行中');
    await expect(card.locator('.session-card-says')).toHaveText(
      'まず、設定画面の文言がどこにあるかを探します。',
    );
  });
  await shots(page, 'live');
  // Its details follow the run, and the keyboard opens and leaves them.
  await live.press('Enter');
  const details = column.getByRole('region', { name: '作業の詳細' });
  await expect(details.locator('.step')).toHaveCount(1);
  await expect(details.locator('select')).toHaveCount(0);

  // Two sub-agents, a row each with what it does now; the one in the background is at work
  // though its call was answered.
  await on('built');
  await expect(details.locator('.step .step-agent')).toHaveCount(2);
  await page.keyboard.press('Escape');
  const rows = column.getByRole('list', { name: '依頼' });
  await expect(rows.locator('.task')).toHaveCount(2);
  await expect(rows.locator('.task').first()).toContainText('アカウントと接続の文言を点検');
  await expect(rows.locator('.task').first()).toContainText('Account.tsx を読んでいます');
  await expect(rows.locator('.task').last()).toContainText('連携 を探しています');
  await expect(rows.locator('.task-state.working')).toHaveCount(2);
  await expect(live).toHaveCount(0);
  await shots(page, 'agents');
  // One row's part: its assignment, its steps, and no other's.
  await rows.getByRole('button', { name: /アカウントと接続/ }).click();
  await expect(details.locator('.work-part')).toHaveText([/^依頼設定の「アカウント」/]);
  await expect(details.locator('.step')).toHaveText([/^ReadAccount\.tsx|^Readsrc\/settings/]);
  await on('reported');
  await expect(details.locator('.work-part').last()).toContainText('直した方がよいもの 12 組');
  await shots(page, 'details-agent');
  const whose = details.getByLabel('表示する agent');
  await whose.selectOption({ label: 'Claude Code' });
  await expect(details.locator('.step')).toHaveCount(4);
  await expect(details.locator('.step-agent')).toHaveCount(0);
  await whose.selectOption({ label: 'すべて' });
  await expect(details.locator('.step')).toHaveCount(6);
  // Nothing of an agent that has reported is at work, though a result never came.
  await expect(details.locator('.step-icon.running')).toHaveCount(1);
  await shots(page, 'details');
  await details.getByRole('button', { name: '会話に戻る' }).click();

  // Both have reported and the session goes on: whom it asked is one row.
  const asked = column.locator('.log-fold > summary', { hasText: '依頼 2 件' });
  await expect(asked).toBeVisible();
  await expect(live.locator('.step-target')).toHaveText('note.md');

  // Ended, the turn is request and reply. It ends while irori mode is on show, where a run
  // not looked at yet keeps its card.
  await onCard(async () => {
    await on('edited');
    await expect(card.locator('.session-card-title')).toHaveText('設定画面の文言の統一');
    await expect(card.locator('.session-card-says')).toHaveText(/^設定画面の文言を 23 か所直し/);
  });
  await expect(log.locator('.message.done')).toContainText('完了');
  await expect(live).toHaveCount(0);
  await expect(log.locator(':scope > .message.text')).toHaveText(
    '設定画面の文言を 23 か所直し、「連携」は「接続」に統一しました。',
  );
  await expect(name).toHaveText('設定画面の文言の統一');
  const before = log.locator(':scope > .log-fold');
  await expect(before.locator(':scope > summary')).toHaveText('途中 3 件');
  await shots(page, 'ended');
  await before.locator(':scope > summary').click();
  await expect(before).toContainText('2 つに分けて点検します。');
  await expect(asked).toBeVisible();
  // Nothing a person presses here is under the smallest target, and nothing scrolls sideways.
  for (const button of await log.locator('button, summary').all())
    if (await button.isVisible())
      expect(Math.round((await button.boundingBox())!.height)).toBeGreaterThanOrEqual(24);
  expect(await log.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await shots(page, 'opened');
  expect(errors).toEqual([]);
  console.log(
    'Work details UI passed: one line for a command and its time, a row per sub-agent with what it does now, its assignment, steps and report, whose steps are shown, and a turn folded to request and reply. No model inference.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
