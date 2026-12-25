import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdtemp, mkdir, readdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { sessionKey } from '../src/agents/sessions';
import { jsonLine, storedLine } from '../src/agents/conversations';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { runSettings } from '../tests/fixtures/run-settings';

// A vault's conversations (ADR 017 stage 1): a record from before is migrated,
// new conversations are listed, renamed, pinned, archived and deleted, a send in
// one conversation waits behind another's run, and the irori agent's history is
// its own. `agy` and `codex` are protocol fixtures. No model runs.
if (process.platform === 'win32') {
  console.log('Conversation UI executable fixtures are POSIX only.');
  process.exit(0);
}
const base = await mkdtemp(path.join(tmpdir(), 'irori conversations UI '));
const home = path.join(base, 'home');
await mkdir(home);
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const root = path.join(base, 'KB');
await mkdir(root);
await writeFile(path.join(root, 'note.md'), '# Conversation fixture\n');
const space = await files.register(root, '会話検証', 'personal');
// What 0.1.56 kept for this vault's conversation on one CLI.
const binding = { scopeId: space.scopeId, agent: 'antigravity' as const, root: space.root };
const runId = randomUUID();
await mkdir(path.join(files.dataDir, 'agent-conversations'), { recursive: true });
await writeFile(
  path.join(files.dataDir, 'agent-conversations', `${sessionKey(binding)}.json`),
  JSON.stringify({
    schemaVersion: 1,
    ...binding,
    events: [
      { runId, role: 'user', type: 'status', text: '以前に聞いたこと' },
      { runId, type: 'text', text: '以前の返事' },
      { runId, type: 'done', text: '完了', outcome: 'completed' },
    ],
    queued: [],
    truncated: false,
  }),
);
// A conversation of 399 events, one short of the window a column keeps: the next
// run's events push the oldest out, and the log must keep its nodes meanwhile. Its
// first run took eight steps, so the window reaches into that group of steps. It is
// kept as a folder, as before 0.3.29: the start moves it to ~/irori/sessions (ADR 081).
const longId = randomUUID();
const longAt = '2025-01-01T00:00:00.000Z';
await mkdir(path.join(files.dataDir, 'conversations', longId), { recursive: true });
await writeFile(
  path.join(files.dataDir, 'conversations', longId, 'meta.json'),
  JSON.stringify({
    schemaVersion: 1,
    id: longId,
    owner: { kind: 'vault', id: space.scopeId, name: '会話検証' },
    agent: 'antigravity',
    model: null,
    title: '長い会話',
    titleSource: 'first-message',
    createdAt: longAt,
    updatedAt: longAt,
    linkedNote: null,
    vaults: [],
    pinned: false,
    archived: false,
    forkedFrom: null,
    native: {},
  }),
);
await writeFile(
  path.join(files.dataDir, 'conversations', longId, 'events.jsonl'),
  Array.from({ length: 98 }, (_, n) => {
    const run = randomUUID();
    const lines = [
      { runId: run, role: 'user' as const, type: 'status' as const, text: `長い会話 ${n + 1}` },
      ...Array.from({ length: n === 0 ? 8 : 1 }, (_, step) => ({
        runId: run,
        type: 'tool' as const,
        text: '読む',
        details: JSON.stringify({ path: `note-${step}.md` }),
        call: `call-${n}-${step}`,
      })),
      // The last reply ends with a footnote, whose visually hidden heading sits
      // far below the window's bottom.
      {
        runId: run,
        type: 'text' as const,
        text: n === 97 ? `返事 ${n + 1}[^1]\n\n[^1]: 脚注` : `返事 ${n + 1}`,
      },
      { runId: run, type: 'done' as const, text: '完了', outcome: 'completed' as const },
    ];
    return lines.map((line) => jsonLine(storedLine(line, longAt))).join('');
  }).join(''),
);
const bin = path.join(base, 'bin');
await mkdir(bin);
for (const cli of ['agy', 'codex'])
  await writeFile(
    path.join(bin, cli),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('${cli}'));\n`,
    { mode: 0o700 },
  );
// An unavailable CLI must never receive a run through the Enter shortcut.
await writeFile(path.join(bin, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: home,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
const panel = (page: Page) => page.getByRole('complementary', { name: '会話検証 agent' });
const history = (page: Page) => panel(page).getByRole('region', { name: '履歴' });
const row = (page: Page, title: string) =>
  history(page).locator('.history-row').filter({ hasText: title });
async function act(page: Page, title: string, action: string) {
  await row(page, title)
    .getByRole('button', { name: `${title} の操作` })
    .click();
  // The row's own menu: another row's may still be closing.
  await page
    .getByRole('menu', { name: `${title} の操作` })
    .getByRole('menuitem', { name: action, exact: true })
    .click();
}
async function send(page: Page, text: string, label = '送信') {
  await panel(page).getByLabel('エージェントへの指示').fill(text);
  await panel(page).getByRole('button', { name: label, exact: true }).click();
}
/**
 * Quits irori. Quitting during a run asks first, and nobody answers that dialog
 * here, so a quit that does not finish fails the suite instead of hanging it.
 */
async function quit(app: ElectronApplication) {
  let stuck = false;
  const timer = setTimeout(() => {
    stuck = true;
    app.process().kill('SIGKILL');
  }, 15000);
  try {
    await app.close();
  } finally {
    clearTimeout(timer);
  }
  if (stuck) throw Error('irori did not quit within 15 s');
}
let app = await launch();
try {
  let page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.getByRole('checkbox', { name: /会話検証/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();

  // A file attached to the next instruction stays with its words while the agents
  // are hidden and shown again (#944).
  const composer = panel(page).getByLabel('エージェントへの指示');
  // A paste either fits in full, counting the selection it replaces, or leaves the draft intact.
  await composer.fill('残す');
  await app.evaluate(({ clipboard }) => clipboard.writeText('a'.repeat(32000)));
  await composer.press('End');
  await page.keyboard.press('ControlOrMeta+v');
  const tooLong = panel(page).getByRole('alert').filter({ hasText: '32,000' });
  await expect(tooLong).toBeVisible();
  await expect(composer).toHaveValue('残す');
  await composer.selectText();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(composer).toHaveValue('a'.repeat(32000));
  await expect(tooLong).toHaveCount(0);
  await composer.fill('添付を残す');
  await panel(page)
    .locator('.composer input[type=file]')
    .setInputFiles({ name: 'kept.txt', mimeType: 'text/plain', buffer: Buffer.from('kept') });
  const attached = panel(page).getByRole('list', { name: '添付ファイル' });
  await expect(attached).toContainText('kept.txt');
  await expect(attached.locator('.attachment.pending')).toHaveCount(0);
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await expect(composer).toHaveValue('添付を残す');
  await expect(attached).toContainText('kept.txt');
  await attached.getByRole('button', { name: 'kept.txt を外す' }).click();
  await expect(attached).toHaveCount(0);
  await composer.fill('');

  // The migrated conversations have no linked note. Filtering them must explain the empty list.
  await page.getByRole('button', { name: 'note', exact: true }).click();
  await expect(page.locator('.document-editor')).toContainText('Conversation fixture');

  // The record from before is one conversation, titled 以前の会話, with its events.
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await expect(row(page, '以前の会話')).toHaveCount(1);
  await expect(row(page, '以前の会話')).toContainText('Antigravity CLI');
  const thisNote = history(page).getByRole('button', { name: 'このノート' });
  await thisNote.click();
  await expect(history(page)).toContainText('このノートの会話はありません。');
  await thisNote.click();
  await row(page, '以前の会話').locator('.history-open').click();
  await expect(history(page)).toHaveCount(0);
  await expect(panel(page).getByLabel('エージェント', { exact: true })).toHaveValue('antigravity');
  await expect(panel(page).locator('.message.user')).toHaveText(['以前に聞いたこと']);

  // A new conversation starts empty on the same CLI; its first line is its title.
  await panel(page).getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(panel(page).locator('.message')).toHaveCount(0);
  await expect(panel(page).getByLabel('エージェント', { exact: true })).toHaveValue('antigravity');
  await send(page, '最初の話題\nrun: sleep 6');
  await expect(panel(page).locator('.message.user')).toHaveText(['最初の話題\nrun: sleep 6']);
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toBeVisible();
  // Another conversation of the same vault runs beside that run, in a tab of its own (ADR 020).
  await panel(page).getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  const tabs = panel(page).getByRole('tablist', { name: '開いている会話' });
  await expect(tabs.getByRole('tab')).toHaveCount(3);
  const first = tabs.getByRole('tab', { name: /最初の話題/ });
  await expect(first.getByRole('img', { name: '実行中' })).toHaveCount(1);
  // A running conversation keeps its tab.
  await expect(tabs.getByRole('button', { name: '最初の話題 のタブを閉じる' })).toHaveCount(0);
  await send(page, '二つ目の話題');
  await expect(panel(page).locator('.message.user')).toHaveText(['二つ目の話題']);
  await expect(panel(page).locator('.message.done')).toHaveCount(1);
  await expect(panel(page).getByLabel('送信待ち', { exact: true })).toHaveCount(0);
  await expect(first.getByRole('img', { name: '実行中' })).toHaveCount(1);
  await page.screenshot({ path: 'test-results/irori-parallel-conversations.png' });
  await first.click();
  await expect(panel(page).locator('.message.user')).toHaveText(['最初の話題\nrun: sleep 6']);
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toBeVisible();
  // The running label follows the run to its end without reopening history.
  const toggleHistory = panel(page).getByRole('button', { name: '履歴', exact: true });
  await toggleHistory.click();
  const running = row(page, '最初の話題');
  await expect(running).toContainText('実行中');
  await expect(running).not.toContainText('実行中', { timeout: 30000 });
  await toggleHistory.click();
  await expect(panel(page).locator('.message.done')).toHaveCount(1, { timeout: 30000 });
  await expect(first.getByRole('img')).toHaveCount(0);
  await tabs.getByRole('button', { name: '以前の会話 のタブを閉じる' }).click();
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  await tabs.getByRole('tab', { name: '二つ目の話題' }).click();
  await expect(panel(page).locator('.message.user')).toHaveText(['二つ目の話題']);

  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await expect(history(page).locator('.history-row')).toHaveCount(4);
  await expect(history(page).locator('.history-title')).toHaveText([
    '最初の話題',
    '二つ目の話題',
    '以前の会話',
    '長い会話',
  ]);
  await expect(row(page, '二つ目の話題')).toHaveAttribute('aria-current', 'true');
  // Rename, pin and archive.
  await act(page, '最初の話題', '名前を変更');
  const longTitle = 'とても長い会話のタイトル'.repeat(12);
  await history(page).getByLabel('会話の名前', { exact: true }).fill(longTitle);
  await history(page).getByLabel('会話の名前', { exact: true }).press('Enter');
  const title = row(page, longTitle).locator('.history-title span');
  await expect(title).toHaveAttribute('title', longTitle);
  await expect(title).toHaveCSS('text-overflow', 'ellipsis');
  expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(tabs.getByRole('tab', { name: longTitle })).toBeVisible();
  await act(page, longTitle, '名前を変更');
  await history(page).getByLabel('会話の名前', { exact: true }).fill('名前を変えた話題');
  await history(page).getByLabel('会話の名前', { exact: true }).press('Enter');
  await expect(row(page, '名前を変えた話題')).toHaveCount(1);
  // While Japanese is composed Escape is the input method's; after it, the old name stays.
  await act(page, '名前を変えた話題', '名前を変更');
  const naming = history(page).getByLabel('会話の名前', { exact: true });
  await naming.fill('へんかんちゅう');
  await naming.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(naming).toHaveValue('へんかんちゅう');
  await naming.press('Escape');
  await expect(naming).toHaveCount(0);
  await expect(row(page, '名前を変えた話題')).toHaveCount(1);
  await act(page, '以前の会話', 'ピン留め');
  await expect(history(page).locator('h3').first()).toHaveText('ピン留め');
  await expect(history(page).locator('.history-title').first()).toHaveText('以前の会話');
  await act(page, '以前の会話', 'アーカイブ');
  await expect(history(page).locator('details summary')).toHaveText('アーカイブ 1');
  await page.screenshot({ path: 'test-results/irori-conversation-history.png' });
  // Deleting the conversation on show: the vault shows its latest other one.
  await act(page, '二つ目の話題', '削除');
  await expect(history(page).getByRole('group', { name: '削除の確認' })).toContainText(
    'CLI 側の履歴は残ります',
  );
  const back = history(page).getByRole('button', { name: '戻る', exact: true });
  await expect(back).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(back).toHaveCount(0);
  await expect(history(page).getByRole('button', { name: '二つ目の話題 の操作' })).toBeFocused();
  await page.keyboard.press('Enter');
  // Keyboard opening focuses the first item on the next animation frame.
  const actions = page.getByRole('menu', { name: '二つ目の話題 の操作' });
  await expect(actions.getByRole('menuitem', { name: '名前を変更' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(actions.getByRole('menuitem', { name: '削除', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(back).toBeFocused();
  await history(page).getByRole('button', { name: '削除する', exact: true }).click();
  await expect(row(page, '二つ目の話題')).toHaveCount(0);
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await expect(panel(page).locator('.message.user')).toHaveText(['最初の話題\nrun: sleep 6']);
  await page.screenshot({ path: 'test-results/irori-conversations.png' });
  // Every conversation is one file in ~/irori/sessions, and the old folders are gone.
  expect((await readdir(path.join(home, 'irori', 'sessions'))).length).toBe(3);
  expect(await readdir(files.dataDir)).not.toContain('conversations');

  // The long conversation: its log keeps its nodes, and the details the person
  // opened, while a new run's events push the oldest out of the window.
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await row(page, '長い会話').locator('.history-open').click();
  await expect(history(page)).toHaveCount(0);
  await expect(panel(page).locator('.message.user')).toHaveCount(98);
  await expect(panel(page).locator('.message.user').first()).toHaveText('長い会話 1');
  // A long log's footnote does not make the window itself scroll.
  await expect(panel(page).locator('[data-footnotes]')).toHaveCount(1);
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight),
  ).toBe(0);
  const steps = panel(page).locator('details.step');
  await expect(steps).toHaveCount(105);
  // The last step of the first run's group: its first steps leave with the window.
  await steps.nth(7).locator('summary').click();
  await expect(steps.nth(7)).toHaveJSProperty('open', true);
  const keptMessage = (await panel(page).locator('.message.user').nth(1).elementHandle())!;
  const openedStep = (await steps.nth(7).elementHandle())!;
  await send(page, '窓を滑らせる');
  await expect(panel(page).locator('.message.user').last()).toHaveText('窓を滑らせる');
  await expect(panel(page).locator('.message.text').last()).toContainText('の応答');
  // The reply arrives before the run ends; quitting during a run would ask first.
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await expect(panel(page).getByText(/以前の \d+ 件を省略/)).toBeVisible();
  await expect(panel(page).locator('.message.user').first()).toHaveText('長い会話 2');
  // The window reached into the first group of steps, which kept its later steps.
  await expect(steps.first()).not.toContainText('note-0.md');
  await expect(steps.first()).toContainText('note-');
  expect(await keptMessage.evaluate((element) => element.isConnected)).toBe(true);
  expect(
    await openedStep.evaluate(
      (element) => element.isConnected && (element as HTMLDetailsElement).open,
    ),
  ).toBe(true);

  // Fix a different starting choice for each CLI on this device.
  const defaults = async () => {
    await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
    await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'vault の設定' });
    const section = sheet.getByRole('region', { name: 'vault agent の新しい会話' });
    return {
      codex: section.getByRole('group', { name: 'Codex', exact: true }),
      agy: section.getByRole('group', { name: 'Antigravity CLI', exact: true }),
      // Each choice is kept as it is made.
      close: async () => {
        await sheet.getByRole('button', { name: '閉じる', exact: true }).click();
        await expect(sheet).toHaveCount(0);
      },
    };
  };
  const fixed = await defaults();
  await fixed.codex.getByLabel('Codex の初期設定').selectOption('fixed');
  await fixed.codex.getByLabel('モデル').selectOption('gpt-other');
  await fixed.codex.getByLabel('思考量').selectOption('high');
  await fixed.agy.getByLabel('Antigravity CLI の初期設定').selectOption('fixed');
  await fixed.agy.getByLabel('モデル').selectOption('gemini-3.8-flash-high');
  await expect(fixed.agy.getByLabel('思考量')).toHaveCount(0);
  await fixed.close();
  await runSettings(panel(page)).model('');

  // Restarted, the conversations and their names are kept.
  await quit(app);
  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.locator('.workspace-card').filter({ hasText: '会話検証' }).click();
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await expect(history(page).locator('.history-title')).toHaveText([
    '長い会話',
    '名前を変えた話題',
    '以前の会話',
  ]);
  await expect(history(page).locator('details summary')).toHaveText('アーカイブ 1');

  await row(page, '長い会話').locator('.history-open').click();
  await expect(history(page)).toHaveCount(0);

  // Only the person's own scrolling takes the log off its end. One they did not make (set
  // here, as a log hidden or read again moves) leaves it following: back from irori mode,
  // which reads the conversation again, it is at its end.
  const log = panel(page).getByRole('log');
  const fromEnd = () =>
    log.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
  await expect.poll(fromEnd).toBeLessThan(2);
  // On a slow machine the conversation just opened still grows, which takes a followed log back
  // to its end: it is moved again until it stays.
  await expect
    .poll(async () => {
      await log.evaluate((element) => (element.scrollTop = 0));
      await page.waitForTimeout(200);
      return fromEnd();
    })
    .toBeGreaterThan(100);
  const vaults = page.getByRole('navigation', { name: 'vault' });
  await vaults.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(panel(page)).toBeHidden();
  await vaults.getByRole('button', { name: /^会話検証/ }).click();
  await expect(panel(page)).toBeVisible();
  await expect.poll(fromEnd).toBeLessThan(2);

  // Existing runs keep their own choice. New conversations use the saved
  // default, even after the person picks another model in one conversation.
  const run = runSettings(panel(page));
  await run.model('');
  const fresh = () => panel(page).getByRole('button', { name: '新しい会話', exact: true }).click();
  await fresh();
  await run.model('Gemini 3.8 Flash (High)');
  await panel(page).getByLabel('エージェント', { exact: true }).selectOption('codex');
  await run.model('gpt-other');
  await run.effort('high');
  await run.choose('gpt-fixture');
  await run.choose('low');
  await fresh();
  await run.model('gpt-other');
  await run.effort('high');
  const follow = await defaults();
  await follow.codex.getByLabel('Codex の初期設定').selectOption('recent');
  await follow.close();
  await fresh();
  await run.model('gpt-fixture');
  await run.effort('low');

  // Switching CLIs keeps independent drafts and tells the person where to find the old one.
  const field = panel(page).getByLabel('エージェントへの指示');
  const picker = panel(page).getByLabel('エージェント', { exact: true });
  await field.fill('Codex の下書き');
  await picker.selectOption('claude');
  await expect(panel(page).getByRole('status').filter({ hasText: 'Codex に下書き' })).toBeVisible();
  await expect(field).toHaveValue('');
  await field.fill('送信しない');
  await expect(panel(page).getByRole('button', { name: '送信', exact: true })).toBeDisabled();
  await field.press('Enter');
  await expect(panel(page).getByText(/CLI が見つかりません/)).toBeVisible();
  await expect(field).toHaveValue('送信しない');
  await picker.selectOption('codex');
  await expect(field).toHaveValue('Codex の下書き');
  await expect(
    panel(page).getByRole('status').filter({ hasText: 'Claude Code に下書き' }),
  ).toBeVisible();
  await picker.selectOption('claude');
  await expect(field).toHaveValue('送信しない');

  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await expect(history(page)).toContainText('名前を変えた話題');
  await expect(history(page)).not.toContainText('送信しない');

  // A run that changed a file and is edited and sent again stays in the log as one
  // closed, read-only line (ADR 106).
  await picker.selectOption('codex');
  await fresh();
  // Enough above that the log scrolls, with what is redone near its end.
  await send(page, `前の話\n${'行\n'.repeat(40)}`);
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await send(page, 'write: kept.md');
  const said = panel(page).getByRole('log');
  await expect(said).toContainText('kept.md を書きました。');
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  const written = said.locator('.message.user').filter({ hasText: 'write: kept.md' });
  await written.hover();
  await written.getByRole('button', { name: 'この指示を編集してやり直す' }).click();
  await expect(field).toHaveValue('write: kept.md');
  await expect(field).toBeFocused();
  await field.fill('やり直した指示');
  await panel(page).getByRole('button', { name: '送信', exact: true }).click();
  await expect(said.locator('.message.user').last()).toHaveText('やり直した指示');
  const redone = said.locator('.redone-run');
  await expect(redone.locator('summary')).toHaveAttribute(
    'aria-label',
    'やり直し前、変更したファイル 1 件',
  );
  await expect(said).not.toContainText('kept.md を書きました。');
  const top = async () => Math.round((await redone.locator(':scope > summary').boundingBox())!.y);
  // The run's end adds a line, and the log follows it: the place is read once it rests.
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  let pressed = NaN;
  await expect
    .poll(async () => {
      const before = pressed;
      pressed = await top();
      return pressed === before;
    })
    .toBe(true);
  await redone.locator(':scope > summary').press('Enter');
  await expect(redone).toContainText('kept.md を書きました。');
  // The pressed line stays where it was; the end is not followed to.
  await page.waitForTimeout(300);
  expect(await top()).toBe(pressed);
  await redone.locator('.message.user').hover();
  await expect(redone.getByRole('button', { name: 'この指示を編集してやり直す' })).toHaveCount(0);
  await expect(redone.getByRole('button', { name: 'ここから分岐' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-conversation-redone.png' });

  // The irori agent's history is its own: none of the vault's conversations.
  const rail = page.getByRole('navigation', { name: 'vault' });
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  const island = page.getByRole('complementary', { name: 'irori agent' });
  await island.getByRole('button', { name: 'irori agent を用意する' }).click();
  await expect(island.getByRole('button', { name: '新しい会話', exact: true })).toBeVisible();
  await island.getByRole('button', { name: '履歴', exact: true }).click();
  await expect(island.getByRole('region', { name: '履歴' })).toContainText(
    '会話はまだありません。',
  );
  await expect(island.locator('.history-row')).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log(
    JSON.stringify({
      migrated: 'one conversation from agent-conversations',
      listed: [
        'new conversation',
        'parallel conversations in tabs',
        'rename',
        'pin',
        'archive',
        'delete',
      ],
      restart: 'kept',
      longLog: 'nodes kept while the window slides; a footnote leaves the window unscrolled',
      iroriAgent: 'separate history',
      redone: 'a run that changed a file is kept, closed and read only',
    }),
  );
} finally {
  await quit(app);
}
