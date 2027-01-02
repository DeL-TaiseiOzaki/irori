import { _electron as electron, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { isDamaged } from '../src/domain/conversation';
import { runSettings } from '../tests/fixtures/run-settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { nativeAttentionDesktop } from '../tests/fixtures/native-attention-desktop';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

// irori mode's column of sessions (ADR 069, 113): every conversation of the workspace that
// is doing something shows as a card in its lane, left of the dialogue. A run moves
// its card from 実行中 to 完了 while another conversation is on show, a card opens
// its conversation, a request puts its card under 要対応, a CLI's own sub-agent
// shows as a framed card under its conversation, and the settings take the column
// off the window. `agy` and `codex` are protocol fixtures; no model runs.
if (process.platform === 'win32') skip('Session board UI executable fixtures are POSIX only.');
const base = await mkdtemp(path.join(tmpdir(), 'irori session board UI '));
const home = path.join(base, 'home');
await mkdir(home);
const files = new FileService(path.join(base, 'device'));
await files.init();
// The vault agent's columns are off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const root = path.join(base, 'KB');
await mkdir(root);
await writeFile(path.join(root, 'note.md'), '# Board fixture\n');
const { scopeId } = await files.register(root, 'ボード検証', 'personal');
// A second workspace to be in while the first one's runs go on: a Git vault with changes.
const awayRoot = path.join(base, 'Away');
await mkdir(path.join(awayRoot, 'Knowledge_Base'), { recursive: true });
execFileSync('git', ['init', '-q', awayRoot]);
for (const name of ['meeting', 'weekly-review'])
  await writeFile(path.join(awayRoot, 'Knowledge_Base', `${name}.md`), `# ${name}\n`);
const away = await files.register(awayRoot, 'よそ', 'personal');
await new WorkspaceService(files).save('よそ', [away.scopeId]);
const bin = path.join(base, 'bin');
await mkdir(bin);
// `run: wait-for <name>` works until the smoke lets it go on, and at most a minute.
const releases = path.join(base, 'releases');
await mkdir(releases);
const release = (name: string) => writeFile(path.join(releases, name), '');
await writeFile(
  path.join(bin, 'wait-for'),
  `#!/bin/sh\nn=0\nwhile [ ! -e "${releases}/$1" ]; do\n  n=$((n + 1))\n  [ $n -gt 600 ] && exit 1\n  sleep 0.1\ndone\n`,
  { mode: 0o700 },
);
// While this file is there, what a stand-in would ask the person waits.
const heldAsks = path.join(base, 'held-asks');
for (const cli of ['agy', 'codex'])
  await writeFile(
    path.join(bin, cli),
    `#!/usr/bin/env node
if (process.argv[2] === 'models') process.exit(0);
const { existsSync } = require('node:fs');
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (line) => {
  if (!line.includes('/requestApproval')) return write(line);
  const ask = () => (existsSync(${JSON.stringify(heldAsks)}) ? setTimeout(ask, 50) : write(line));
  ask();
  return true;
};
import(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then((m) => m.run(${JSON.stringify(cli)}));
`,
    { mode: 0o700 },
  );
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: home,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];
await mkdir('test-results', { recursive: true });

const panel = (page: Page) => page.getByRole('complementary', { name: 'ボード検証 agent' });
const board = (page: Page) => page.getByRole('complementary', { name: 'セッション', exact: true });
const iroriMode = (page: Page) =>
  page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: 'irori mode', exact: true });
const lane = (page: Page, name: string) => board(page).getByRole('region', { name, exact: true });
const card = (page: Page, title: string) =>
  board(page).locator('.session-card:not(.sub-agent)').filter({ hasText: title });
async function send(page: Page, text: string) {
  await panel(page).getByLabel('エージェントへの指示').fill(text);
  await panel(page).getByRole('button', { name: '送信', exact: true }).click();
}
/** Starts a conversation, and waits for the column to show it: words sent before go to the last one. */
async function startNew(page: Page) {
  await panel(page).getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(panel(page).getByLabel('エージェントへの指示')).toBeFocused();
  await expect(panel(page).locator('.message.user')).toHaveCount(0);
}
/** The conversations of the vault, as the host lists them. */
const listed = async (page: Page) =>
  (await page.evaluate((id) => window.irori.agentConversations(id), scopeId)).flatMap((row) =>
    isDamaged(row) ? [] : [row],
  );
/** Waits until the host says that a conversation's run has ended. */
const runEnded = (page: Page, title: string) =>
  expect
    .poll(async () => (await listed(page)).find((row) => row.title === title)?.running)
    .toBe(false);
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      ...holdingRequests,
      '.',
    ],
    env,
  });
// Before irori's own window opens: on a small screen it would cover this step's window,
// and a covered window counts as a hidden one.
await delayedState();
const app = await launch();
const requests = windowRequests(() => app);
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.getByRole('checkbox', { name: /ボード検証/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  // The column says so while nothing is doing anything.
  await iroriMode(page).click();
  await expect(board(page).locator('.session-empty')).toBeVisible();
  await expect(board(page).getByRole('status').filter({ hasText: '待機' })).toHaveCount(1);
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: /^ボード検証/ })
    .click();
  await panel(page).getByLabel('エージェント', { exact: true }).selectOption('antigravity');

  // The fixture lists no models, so the name can be entered by hand.
  const run = runSettings(panel(page));
  const custom = panel(page).getByRole('textbox', { name: 'モデル名', exact: true });
  const typeModel = async () => {
    await run.open();
    await run.menu.getByRole('menuitem', { name: 'その他…' }).click();
    await expect(custom).toBeFocused();
  };
  await typeModel();
  await custom.fill('my-model');
  await custom.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(custom).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(run.button).toBeFocused();
  await run.model('my-model');
  await typeModel();
  await custom.fill('discard-this');
  await page.keyboard.press('Escape');
  await expect(run.button).toBeFocused();
  await run.model('my-model');
  await run.choose('CLI の既定');

  // A run shows as a card under 実行中, with what was asked and the step it takes. Opened
  // from there, its conversation is in irori mode's dialogue, left of which the column stands.
  await send(page, '最初の話題\nrun: wait-for first');
  await expect(panel(page).locator('.message.user')).toHaveCount(1);
  await iroriMode(page).click();
  await expect(lane(page, '実行中')).toBeVisible();
  await expect(card(page, '最初の話題')).toHaveCount(1);
  await expect(
    lane(page, '実行中').locator('.session-card').filter({ hasText: '最初の話題' }),
  ).toHaveCount(1);
  await expect(card(page, '最初の話題').getByRole('img', { name: '実行中' })).toHaveCount(1);
  await card(page, '最初の話題').click();
  await expect(panel(page).locator('.message.user')).toHaveCount(1);
  const boardBox = await board(page).boundingBox();
  const panelBox = await panel(page).boundingBox();
  if (!boardBox || !panelBox || boardBox.x >= panelBox.x)
    throw Error('The column of sessions is not left of the dialogue');
  // A card says its name, its state and its CLI; pointing at it shows the rest beside it.
  await expect(card(page, '最初の話題').locator('.session-card-state')).toHaveText('実行中');
  await expect(card(page, '最初の話題').locator('.session-card-cli')).toHaveText('Antigravity CLI');
  await expect(card(page, '最初の話題')).not.toContainText('ボード検証');
  const detail = page.getByRole('tooltip');
  await card(page, '最初の話題').hover();
  await expect(detail).toContainText('最初の話題\nrun: wait-for first');
  await expect(detail.locator('.session-detail-meta')).toBeVisible();
  // The column stands at the window's left: the panel opens to its right, and never
  // covers the card it tells about.
  await expect
    .poll(async () => {
      const cardBox = await card(page, '最初の話題').boundingBox();
      const detailBox = await detail.boundingBox();
      return !!cardBox && !!detailBox && detailBox.x >= cardBox.x + cardBox.width;
    }, 'the panel stands right of its card')
    .toBe(true);
  const cardBox = (await card(page, '最初の話題').boundingBox())!;
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height + 400);
  await expect(detail).toHaveCount(0);

  // Another conversation runs beside it; its CLI's own sub-agent is a card under it.
  await startNew(page);
  await send(page, '二つ目 subagent hold');
  await expect(card(page, '二つ目 subagent hold')).toHaveCount(1);
  const subs = board(page).getByRole('list', { name: '二つ目 subagent hold のサブセッション' });
  const sub = subs.locator('.session-card.sub-agent');
  await expect(sub).toHaveCount(1);
  await expect(sub).toContainText('Note Reader');
  await expect(sub).toContainText('research');
  await expect(sub.getByRole('img', { name: '実行中' })).toHaveCount(1);
  // It stands indented under its parent.
  await expect
    .poll(async () => {
      const parentBox = await card(page, '二つ目 subagent hold').boundingBox();
      const subBox = await sub.boundingBox();
      return parentBox && subBox ? subBox.x - parentBox.x : 0;
    }, "a sub-agent's card is indented under its parent")
    .toBeGreaterThanOrEqual(8);
  await page.screenshot({ path: 'test-results/irori-session-board-running.png' });

  // A pull would change the vault's files under the runs working there, so it waits for
  // them; a vault where nothing works is refused only for what this pull has not seen.
  const pull = (id: string) =>
    page.evaluate(
      ([id, unseen]) => window.irori.gitSync(id, 'pull', unseen).then(() => 'pulled', String),
      [id, '0'.repeat(64)],
    );
  const working = 'この vault のエージェント';
  expect(await pull(scopeId)).toContain(working);
  expect(await pull(away.scopeId)).toContain('確認後');

  // The first run ends while the second is on show: its card moves to 完了.
  await release('first');
  await expect(
    lane(page, '完了').locator('.session-card').filter({ hasText: '最初の話題' }),
  ).toHaveCount(1);
  await expect(card(page, '最初の話題').getByRole('img', { name: '完了' })).toHaveCount(1);
  // A card opens its conversation in the dialogue, and what it did is then seen: it needs
  // the column no more.
  await card(page, '最初の話題').click();
  await expect(panel(page).locator('.message.user')).toHaveText([
    '最初の話題\nrun: wait-for first',
  ]);
  await expect(card(page, '最初の話題')).toHaveCount(0);

  // A follow-up leaves the card's name and says under it what was asked since, until the
  // agent has said something.
  await send(page, '続きの依頼\nrun: wait-for follow-up && echo 直しました');
  const first = card(page, '最初の話題');
  await expect(first.locator('.session-card-request')).toHaveText(/^続きの依頼/);
  await expect(first.locator('.session-card-title')).toHaveText('最初の話題');
  await expect(first).toHaveAccessibleName(/^最初の話題 · 続きの依頼/);
  await expect(first).toHaveClass(/current/);
  await card(page, '二つ目 subagent hold').click();
  await release('follow-up');
  await expect(first.locator('.session-card-says')).toHaveText('直しました');
  await expect(first.locator('.session-card-request')).toHaveCount(0);
  await expect(
    lane(page, '完了').locator('.session-card').filter({ hasText: '最初の話題' }),
  ).toHaveCount(1);

  // Stopping the second run ends its sub-agent with it.
  await panel(page).getByLabel('エージェントへの指示').fill('queued follow-up');
  await panel(page).getByRole('button', { name: '送信待ちに追加' }).click();
  await expect(panel(page).locator('.message-queue')).toContainText('queued follow-up');
  await panel(page).getByRole('button', { name: '停止', exact: true }).click();
  await expect(
    lane(page, '実行中').locator('.session-card').filter({ hasText: '二つ目' }),
  ).toHaveCount(0);
  await expect(sub.getByRole('img', { name: '実行中' })).toHaveCount(0);
  // A held queue needs the person until the queued instruction is removed, and the card
  // says that it is held, not that its run was stopped.
  const heldCard = lane(page, '要対応').locator('.session-card.paused.current');
  await expect(heldCard).toContainText('二つ目');
  await expect(heldCard.getByRole('img', { name: '一時停止中 1' })).toHaveCount(1);
  // It stays held when the person comes to it from a run with a queue of its own, by the
  // column or as the neighbour of that run closed there, which takes its card with it.
  const waits = panel(page).locator('.message-queue');
  const heldStill = async () => {
    await expect(waits).toContainText('一時停止中 1');
    await expect(waits).toContainText('queued follow-up');
    await expect(panel(page).locator('.message.user')).toHaveCount(1);
    await expect(heldCard).toHaveAccessibleName(/一時停止中 1$/);
  };
  await startNew(page);
  await send(page, '隣の実行 hold');
  await expect(card(page, '隣の実行').getByRole('img', { name: '実行中' })).toHaveCount(1);
  await panel(page).getByLabel('エージェントへの指示').fill('behind the run');
  await panel(page).getByRole('button', { name: '送信待ちに追加' }).click();
  await expect(waits).toContainText('behind the run');
  await card(page, '二つ目').first().click();
  await heldStill();
  await card(page, '隣の実行').click();
  await expect(waits).toContainText('behind the run');
  await board(page)
    .getByRole('button', { name: /^停止して閉じる: 隣の実行/ })
    .click();
  // The neighbour's end is the last thing that could send it.
  await runEnded(page, '隣の実行 hold');
  await heldStill();
  await expect(card(page, '隣の実行')).toHaveCount(0);
  await panel(page).getByRole('button', { name: '送信待ち 1 を取消' }).click();
  await expect(card(page, '二つ目')).toHaveCount(0);

  // A run that asks the person is under 要対応 with its request.
  await startNew(page);
  // A CLI change waits for its new conversation. Typing into the old CLI's draft
  // during that read would disappear when the new, empty draft takes its place.
  await requests.hold('createConversation');
  const provider = panel(page).getByLabel('エージェント', { exact: true });
  const prompt = panel(page).getByLabel('エージェントへの指示');
  await provider.selectOption('codex');
  await requests.waiting(1);
  await expect(provider).toBeDisabled();
  await expect(provider).toHaveValue('codex');
  await expect(prompt).toBeDisabled();
  await expect(panel(page).getByRole('button', { name: '送信', exact: true })).toBeDisabled();
  await requests.release();
  await expect(provider).toHaveValue('codex');
  await expect(prompt).toBeEnabled();
  await prompt.fill('三つ目 dialog');
  await expect(prompt).toHaveValue('三つ目 dialog');
  await panel(page).getByRole('button', { name: '送信', exact: true }).click();
  await expect(
    lane(page, '要対応').locator('.session-card').filter({ hasText: '三つ目 dialog' }),
  ).toHaveCount(1);
  await expect(card(page, '三つ目 dialog').getByRole('img', { name: '要対応' })).toHaveCount(1);
  // By now the CLIs were asked something later than the instruction that was held above:
  // neither coming to its conversation nor the end of its neighbour sent it.
  const prompts = (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
    .split('\n')
    .slice(0, -1)
    .map((line) => JSON.parse(line) as { type?: string; message?: string })
    .flatMap((request) => (request.type === 'prompt' ? [request.message ?? ''] : []));
  expect(prompts.some((prompt) => prompt.includes('三つ目 dialog'))).toBe(true);
  expect(prompts.filter((prompt) => prompt.includes('queued follow-up'))).toEqual([]);
  // The history says it as the tab and the card do.
  const inHistory = async (title: string, words: string) => {
    const toggle = panel(page).getByRole('button', { name: '履歴', exact: true });
    await toggle.click();
    await expect(
      panel(page)
        .getByRole('region', { name: '履歴' })
        .locator('.history-row')
        .filter({ hasText: title })
        .locator('small'),
    ).toHaveText(new RegExp(` · ${words}$`));
    await toggle.click();
  };
  await inHistory('三つ目 dialog', '要対応');
  await card(page, '三つ目 dialog').hover();
  await expect(page.getByRole('tooltip').locator('.session-detail-ask')).toContainText(
    'Fixture confirmation',
  );
  await page.screenshot({ path: 'test-results/irori-session-board-attention.png' });
  await panel(page).getByRole('button', { name: '停止', exact: true }).click();
  await expect(lane(page, '要対応')).toHaveCount(0);

  // A failure needs the person, and its panel says why (ADR 069 D3).
  await startNew(page);
  await send(page, '五つ目 fail');
  const failure = lane(page, '要対応').locator('.session-card').filter({ hasText: '五つ目 fail' });
  await expect(failure.getByRole('img', { name: '失敗' })).toHaveCount(1);
  await card(page, '五つ目 fail').hover();
  const failureDetail = page.getByRole('tooltip');
  await expect(failureDetail.locator('.session-detail-error')).toContainText(
    'Fixture provider error',
  );
  await expect(failureDetail.locator('.session-detail-meta')).toContainText('失敗');
  // Its column says so too, in its header and on its tab, with the column's word.
  const failedTab = panel(page).getByRole('tab', { name: /五つ目 fail/ });
  await expect(failedTab.getByRole('img', { name: '失敗' })).toHaveCount(1);
  await expect(panel(page).getByRole('status').filter({ hasText: '失敗' })).toHaveCount(1);
  await inHistory('五つ目 fail', '失敗');

  // The settings take the column off the window, and put it back.
  const settings = page.getByRole('button', { name: /^設定（/ });
  const sheet = page.getByRole('dialog', { name: '設定', exact: true });
  await settings.click();
  // The column behind Settings follows a change of language immediately.
  await sheet.getByRole('button', { name: '言語とテーマ', exact: true }).click();
  await sheet.getByRole('radio', { name: 'English', exact: true }).check();
  await expect(page.locator('.session-board:visible')).toHaveAttribute('aria-label', 'Sessions');
  await page.getByRole('radio', { name: '日本語', exact: true }).check();
  await expect(page.locator('.session-board:visible')).toHaveAttribute('aria-label', 'セッション');
  await sheet
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: '画面に出すもの' })
    .click();
  await sheet.getByRole('switch', { name: 'irori mode のセッション一覧', exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await expect(board(page)).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await settings.click();
  await sheet.getByRole('switch', { name: 'irori mode のセッション一覧', exact: true }).check();
  await page.keyboard.press('Escape');
  await expect(card(page, '最初の話題')).toHaveCount(1);

  // Its own button hides it, the keyboard brings it back, and the settings follow.
  await board(page).getByRole('button', { name: 'セッションを隠す' }).click();
  await expect(board(page)).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await settings.click();
  await expect(
    sheet.getByRole('switch', { name: 'irori mode のセッション一覧', exact: true }),
  ).not.toBeChecked();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await expect(card(page, '最初の話題')).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await expect(board(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await expect(card(page, '最初の話題')).toHaveCount(1);

  // A card's × closes its conversation, here one that failed: the card goes, nothing needs
  // the person any more, and the column shows another.
  // `has` matches inside each row, so its locator starts from the row, not the board.
  const row = (title: string) =>
    board(page)
      .locator('.session-card-row')
      .filter({ has: page.locator('.session-card:not(.sub-agent)', { hasText: title }) });
  const userMessage = (text: string) =>
    panel(page).locator('.message.user').filter({ hasText: text });
  await expect(userMessage('五つ目 fail')).toHaveCount(1);
  await row('五つ目 fail').hover();
  await expect(row('五つ目 fail').locator('.session-close')).toHaveCSS('opacity', '1');
  await row('五つ目 fail')
    .getByRole('button', { name: /^閉じる: / })
    .click();
  await expect(card(page, '五つ目 fail')).toHaveCount(0);
  await expect(lane(page, '要対応')).toHaveCount(0);
  await expect(failedTab).toHaveCount(0);
  await expect(userMessage('五つ目 fail')).toHaveCount(0);
  // On a run in progress it stops the run too, and the run's end does not bring it back.
  await startNew(page);
  await send(page, '四つ目 hold');
  await expect(
    lane(page, '実行中').locator('.session-card').filter({ hasText: '四つ目 hold' }),
  ).toHaveCount(1);
  await row('四つ目 hold').hover();
  await row('四つ目 hold')
    .getByRole('button', { name: /^停止して閉じる: / })
    .click();
  await expect(card(page, '四つ目 hold')).toHaveCount(0);
  await expect(userMessage('四つ目 hold')).toHaveCount(0);
  await runEnded(page, '四つ目 hold');
  await expect(board(page).getByRole('img', { name: '実行中' })).toHaveCount(0);
  // Among more tabs than its strip holds, the conversation on show keeps its tab in view,
  // with some of its name to read: a new one, one opened from the column, a narrower window.
  const shownTab = () =>
    panel(page)
      .getByRole('tablist', { name: '開いている会話' })
      .evaluate((strip) => {
        const shown = strip.getBoundingClientRect();
        const tab = strip.querySelector('.conversation-tab.current')!;
        const name = tab.querySelector('[role="tab"] > span')!;
        const box = tab.getBoundingClientRect();
        if (strip.scrollWidth <= strip.clientWidth) return 'no overflow';
        if (box.left < shown.left - 1 || box.right > shown.right + 1) return 'out of view';
        return name.clientWidth >= Math.min(name.scrollWidth, 70) ? 'in view' : 'cut short';
      });
  const topics = [
    '添付の一覧を整理する',
    '添付の一覧を消してよいか確かめる',
    '週次の下書き',
    '方針の要約',
  ];
  // The files beside the dialogue leave its strip less room than its tabs take.
  const filesToggle = page
    .locator('.overview-header')
    .getByRole('button', { name: 'ファイル', exact: true });
  await filesToggle.click();
  for (const topic of topics) {
    await startNew(page);
    await send(page, `${topic}\nrun: wait-for topics`);
    await expect(lane(page, '実行中')).toContainText(topic);
  }
  // The column has read the list again for each of these since that run ended.
  await expect(card(page, '四つ目 hold')).toHaveCount(0);
  await expect.poll(shownTab).toBe('in view');
  await card(page, topics[0]).click();
  await expect(userMessage(topics[0])).toHaveCount(1);
  await expect.poll(shownTab).toBe('in view');
  await startNew(page);
  await expect(panel(page).getByRole('tab', { name: '新しい会話' })).toHaveCount(1);
  await expect.poll(shownTab).toBe('in view');
  const [width, height] = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getSize(),
  );
  await card(page, topics[3]).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  await expect.poll(shownTab).toBe('in view');
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]),
    [width, height],
  );
  await filesToggle.click();
  await release('topics');
  for (const topic of topics) await runEnded(page, topic);

  // What ends while the start page is on show, and what starts to wait while another
  // workspace is, stands so everywhere on return: on the board, the rail and the status bar.
  await startNew(page);
  await send(page, '離れて終わる\nrun: wait-for away');
  await expect(lane(page, '実行中')).toContainText('離れて終わる');
  await startNew(page);
  await panel(page).getByLabel('エージェント', { exact: true }).selectOption('codex');
  await writeFile(heldAsks, '');
  await send(page, '離れて尋ねる dialog');
  await expect(lane(page, '実行中')).toContainText('離れて尋ねる dialog');
  const rail = page.getByRole('navigation', { name: 'vault' });
  const workspaces = page.getByRole('navigation', { name: 'ワークスペース' });
  await rail.getByRole('button', { name: 'ワークスペースを選択' }).click();
  await expect(board(page)).toHaveCount(0);
  await release('away');
  await runEnded(page, '離れて終わる');
  await page.locator('.workspace-card').filter({ hasText: 'よそ' }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('よそ');
  await rm(heldAsks);
  await expect(workspaces.getByRole('button', { name: 'ボード検証・要対応' })).toBeVisible();

  // Meanwhile, in the smallest window: beside the tree and the agents the vault's home
  // still reads.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  const tree = page.getByRole('button', { name: 'ツリー', exact: true });
  await expect(page.getByRole('button', { name: 'エージェント', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'ページ', exact: true }).click();
  await expect(tree).toHaveAttribute('aria-pressed', 'true');
  const treeWidth = () =>
    page.locator('.brain-pane').evaluate((pane) => pane.getBoundingClientRect().width);
  await expect.poll(treeWidth).toBeGreaterThan(200);
  const homePage = page.locator('.brain-home');
  await expect(homePage.getByRole('heading', { name: '変更' })).toBeVisible();
  await page.screenshot({ path: 'test-results/irori-home-980.png' });
  expect(
    await homePage.evaluate((home) => {
      const review = home.querySelector('.home-changes header button')!;
      return {
        home: home.scrollWidth <= home.clientWidth,
        review:
          review.scrollWidth <= review.clientWidth && review.getBoundingClientRect().height < 40,
        names: [...home.querySelectorAll('.home-changes .home-row-name')].every(
          (name) => name.clientWidth >= 60,
        ),
      };
    }),
  ).toEqual({ home: true, review: true, names: true });
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]),
    [width, height],
  );

  await workspaces.getByRole('button', { name: 'ボード検証・要対応' }).click();
  await expect(lane(page, '要対応')).toContainText('離れて尋ねる dialog');
  await expect(lane(page, '完了')).toContainText('離れて終わる');
  await expect(lane(page, '実行中')).toHaveCount(0);
  await expect(rail.getByRole('button', { name: 'ボード検証・AI 要対応' })).toBeVisible();
  await expect(page.locator('.status-bar')).toContainText('要対応 1');
  await expect(page.locator('.status-bar')).not.toContainText('実行中');

  // Closing the dialogue's last conversation leaves it an empty one, not that one again.
  const cards = board(page).locator('.session-card-row');
  // Closed by their ×: these three above, then every card still standing.
  const dismissed = ['五つ目 fail', '四つ目 hold', '隣の実行 hold'];
  for (let left = await cards.count(), closes = 0; left > 0; left = await cards.count()) {
    if (++closes > 20) throw Error('Closed cards come back to the column');
    await cards.first().hover();
    dismissed.push(await cards.first().locator('.session-card-title').innerText());
    await cards.first().locator('.session-close').click();
    await expect.poll(() => cards.count()).toBeLessThan(left);
  }
  // What was seen has no card: its tab closes it.
  const closers = panel(page).getByRole('button', { name: /^(?!新しい会話 ).* のタブを閉じる$/ });
  for (let left = await closers.count(), closes = 0; left > 0; left = await closers.count()) {
    if (++closes > 20) throw Error('Closed tabs come back to the dialogue');
    await closers.first().click();
    await expect.poll(() => closers.count()).toBeLessThan(left);
  }
  await expect(panel(page).locator('.message.user')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-session-board-closed.png' });
  // What is asked next is all that conversation holds, and all that stands on the board.
  await send(page, 'また fail');
  await expect(lane(page, '要対応').getByRole('img', { name: '失敗' })).toHaveCount(1);
  await expect(panel(page).locator('.message.user')).toHaveText(['また fail']);
  await expect(cards).toHaveCount(1);
  await expect
    .poll(async () =>
      (await listed(page))
        .filter((row) => row.closed)
        .map((row) => row.title)
        .sort(),
    )
    .toEqual(dismissed.sort());
  if (errors.length) throw Error(`Renderer errors:\n${errors.join('\n')}`);
} catch (error) {
  // A run may still hold the app open; the failure is what matters.
  await quit(app).catch(() => {});
  throw error;
}
await quit(app);

// After a restart what was closed stays closed, a failure among it, and one left open still
// needs the person until its card is closed (ADR 106).
const again = await launch();
try {
  const page = await firstWindow(again);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.locator('.workspace-card').filter({ hasText: 'ボード検証' }).click();
  await iroriMode(page).click();
  const row = lane(page, '要対応').locator('.session-card-row');
  await expect(row).toContainText('また fail');
  await expect(row.getByRole('img', { name: '失敗' })).toHaveCount(1);
  await expect(board(page).locator('.session-card-row')).toHaveCount(1);
  await card(page, 'また fail').hover();
  await expect(page.getByRole('tooltip').locator('.session-detail-error')).toContainText(
    'Fixture provider error',
  );
  await page.screenshot({ path: 'test-results/irori-session-board-restarted.png' });
  await row.hover();
  await row.getByRole('button', { name: /^閉じる: / }).click();
  await expect(lane(page, '要対応')).toHaveCount(0);
  await expect
    .poll(async () => (await listed(page)).find((row) => row.title === 'また fail')?.closed)
    .toBe(true);
} finally {
  await quit(again);
}
if (errors.length) throw Error(`Renderer errors:\n${errors.join('\n')}`);
console.log('Session board UI smoke passed.');

/** Drive the real hooks with delayed host answers, isolated from the application window. */
async function delayedState() {
  const bundle = await build({
    stdin: {
      contents: `import { createRoot } from 'react-dom/client';
import { useState } from 'react';
const fixture = window.stateFixture = {
  reads: [], listeners: new Set(),
  emit() {
    for (const listener of fixture.listeners) listener({ type: 'agent', event: {
      scopeId: 'scope', conversationId: 'conversation', type: 'done', text: '' } });
  },
  answerRead(index, title) {
    fixture.reads[index]([{ id: 'conversation', agent: 'codex', model: null,
      title, createdAt: '', updatedAt: '', linkedNote: null, pinned: false,
      archived: false, running: false, queued: 0 }]);
  },
};
window.irori = {
  onEvent: listener => { fixture.listeners.add(listener); return () => fixture.listeners.delete(listener); },
  agentConversations: () => new Promise(resolve => fixture.reads.push(resolve)),
};
const { useSessionBoard } = await import('./src/app/useSessionBoard');
function Fixture() {
  const [workspaceId, workspace] = useState('first');
  const [visible, show] = useState(false);
  const board = useSessionBoard({ enabled: true, workspaceId,
    owners: [{ scopeId: 'scope', irori: true }], open: new Set(['conversation']),
    visible: visible ? ['conversation'] : [] });
  return <><button onClick={() => workspace('second')}>Workspace</button>
    <button onClick={() => show(value => !value)}>Show conversation</button>
    <button onClick={() => board.acknowledge('conversation')}>Acknowledge</button>
    <output id="cards">{Object.values(board.lanes).flat().map(card => card.title).join('|')}</output>
    <output id="done">{board.lanes.done.map(card => card.id).join('|')}</output>
    <output id="open">{board.lanes.open.map(card => card.id).join('|')}</output></>;
}
createRoot(document.getElementById('app')).render(<Fixture />);`,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
  });
  const desktop = await nativeAttentionDesktop(base, env);
  const page = desktop.page;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  type StateFixture = {
    reads: unknown[];
    emit(): void;
    answerRead(index: number, title: string): void;
  };
  const state = () =>
    page.evaluateHandle(() => (window as unknown as { stateFixture: StateFixture }).stateFixture);
  try {
    await page.setContent('<div id="app"></div>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text, type: 'module' });
    await page.waitForFunction(
      () => !!(window as unknown as { stateFixture?: unknown }).stateFixture,
    );
    const fixture = await state();
    const reads = () => fixture.evaluate((value) => value.reads.length);
    const settle = () =>
      page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      });
    await expect.poll(reads).toBe(1);
    await fixture.evaluate((value) => value.emit());
    await expect.poll(reads).toBe(2);
    await fixture.evaluate((value) => value.answerRead(1, 'Current'));
    await expect(page.locator('#cards')).toHaveText('Current');
    await fixture.evaluate((value) => value.answerRead(0, 'Stale'));
    await settle();
    await expect(page.locator('#cards')).toHaveText('Current');

    await fixture.evaluate((value) => value.emit());
    await expect.poll(reads).toBe(3);
    await page.getByRole('button', { name: 'Workspace', exact: true }).click();
    await expect.poll(reads).toBe(4);
    await fixture.evaluate((value) => value.answerRead(3, 'Second workspace'));
    await expect(page.locator('#cards')).toHaveText('Second workspace');
    await fixture.evaluate((value) => value.answerRead(2, 'First workspace'));
    await settle();
    await expect(page.locator('#cards')).toHaveText('Second workspace');

    // This desktop opts out of Playwright's focus/visibility emulation, so
    // a displayed column in a background window stays unread until it is viewed.
    const focus = async () => {
      await desktop.window('focus');
      await expect
        .poll(() =>
          page.evaluate(() => document.visibilityState === 'visible' && document.hasFocus()),
        )
        .toBe(true);
    };
    await focus();
    await page.getByRole('button', { name: 'Show conversation', exact: true }).click();
    await expect(page.locator('#open')).toHaveText('conversation');
    await desktop.window('background');
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
    await fixture.evaluate((value) => value.emit());
    await expect(page.locator('#done')).toHaveText('conversation');
    await expect.poll(reads).toBe(5);
    await fixture.evaluate((value) => value.answerRead(4, 'Second workspace'));
    await expect(page.locator('#done')).toHaveText('conversation');
    await focus();
    await expect(page.locator('#open')).toHaveText('conversation');
    await expect(page.locator('#done')).toBeEmpty();

    // Hiding the native window has the same rule; showing it reads only the
    // conversation whose column is visible, never another open conversation.
    await desktop.window('hide');
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('hidden');
    await fixture.evaluate((value) => value.emit());
    await expect(page.locator('#done')).toHaveText('conversation');
    await expect.poll(reads).toBe(6);
    await fixture.evaluate((value) => value.answerRead(5, 'Second workspace'));
    await expect(page.locator('#done')).toHaveText('conversation');
    await focus();
    await expect(page.locator('#open')).toHaveText('conversation');
    await page.getByRole('button', { name: 'Show conversation', exact: true }).click();
    await desktop.window('background');
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
    await fixture.evaluate((value) => value.emit());
    await expect(page.locator('#done')).toHaveText('conversation');
    await focus();
    await expect(page.locator('#done')).toHaveText('conversation');
    // Explicitly opening a card continues to acknowledge it independently.
    await page.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await expect(page.locator('#open')).toHaveText('conversation');
    await expect(page.locator('#done')).toBeEmpty();
    expect(errors).toEqual([]);
  } finally {
    await desktop.close();
  }
}
