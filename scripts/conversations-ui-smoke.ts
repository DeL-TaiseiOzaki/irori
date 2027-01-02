import { _electron as electron, type Locator, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { ConversationStore, jsonLine, storedLine } from '../src/agents/conversations';
import { DeviceIdentity } from '../src/host/device';
import type { AgentEvent } from '../src/domain/types';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { runSettings } from '../tests/fixtures/run-settings';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';

// A vault's conversations (ADR 017 stage 1) in its column: opened from the history, side by
// side in tabs, renamed, pinned, archived and deleted, and there after a restart; a long log
// while it slides and scrolls; the model a new one starts with; a run done again; words a
// stop left on their way to the CLI; a hook stopped after its run; and one that quitting stops. `agy` and `codex` are
// protocol fixtures. No model runs.
if (process.platform === 'win32') skip('Conversation UI executable fixtures are POSIX only.');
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
// Two notes of one name, told apart by their folders.
for (const folder of ['a', 'b']) {
  await mkdir(path.join(root, folder));
  await writeFile(path.join(root, folder, 'plan.md'), `# Plan ${folder}\n`);
}
const space = await files.register(root, '会話検証', 'personal');
// Conversations kept as folders, as before 0.3.29: the start moves them to ~/irori/sessions
// (ADR 081), so opening one shows that it did.
async function plant(title: string, at: string, events: AgentEvent[]) {
  const id = randomUUID();
  const folder = path.join(files.dataDir, 'conversations', id);
  await mkdir(folder, { recursive: true });
  await writeFile(
    path.join(folder, 'meta.json'),
    JSON.stringify({
      schemaVersion: 1,
      id,
      owner: { kind: 'vault', id: space.scopeId, name: '会話検証' },
      agent: 'antigravity',
      model: null,
      title,
      titleSource: 'first-message',
      createdAt: at,
      updatedAt: at,
      linkedNote: null,
      vaults: [],
      pinned: false,
      archived: false,
      forkedFrom: null,
      native: {},
    }),
  );
  await writeFile(
    path.join(folder, 'events.jsonl'),
    events.map((event) => jsonLine(storedLine(event, at))).join(''),
  );
}
const runId = randomUUID();
await plant('以前の会話', '2025-01-02T00:00:00.000Z', [
  { runId, role: 'user', type: 'status', text: '以前に聞いたこと' },
  { runId, type: 'text', text: '以前の返事' },
  { runId, type: 'done', text: '完了', outcome: 'completed' },
]);
// A conversation of 399 events, one short of the window a column keeps: the next
// run's events push the oldest out, and the log must keep its nodes meanwhile. Its
// first run took eight steps, which its details hold.
await plant(
  '長い会話',
  '2025-01-01T00:00:00.000Z',
  Array.from({ length: 133 }, (_, n) => {
    const run = randomUUID();
    return [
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
        text: n === 132 ? `返事 ${n + 1}[^1]\n\n[^1]: 脚注` : `返事 ${n + 1}`,
      },
      { runId: run, type: 'done' as const, text: '完了', outcome: 'completed' as const },
    ];
  }).flat(),
);
const bin = path.join(base, 'bin');
await mkdir(bin);
for (const cli of ['agy', 'codex'])
  await writeFile(
    path.join(bin, cli),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('${cli}'));\n`,
    { mode: 0o700 },
  );
// `run: wait-for-release` works until the smoke lets it go on, and at most a minute.
const released = path.join(base, 'released');
await writeFile(
  path.join(bin, 'wait-for-release'),
  `#!/bin/sh\nn=0\nwhile [ ! -e "${released}" ]; do\n  n=$((n + 1))\n  [ $n -gt 600 ] && exit 1\n  sleep 0.1\ndone\n`,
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
/** The end line of the run that an instruction began. */
const endOf = (page: Page, text: string) =>
  panel(page)
    .locator('.message.user')
    .filter({ hasText: text })
    .locator('xpath=following-sibling::*[contains(concat(" ", @class, " "), " done ")]');
/** Lets the page lay out and draw what it was given last. */
const drawn = (element: Locator) =>
  element.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
let app = await launch();
try {
  let page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.getByRole('checkbox', { name: /会話検証/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();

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
  await composer.fill('');

  // The conversations here have no linked note. Filtering them must explain the empty list.
  await page.getByRole('button', { name: 'note', exact: true }).click();
  await expect(page.locator('.document-editor')).toContainText('Conversation fixture');

  // A conversation opened from the history shows its events, on its own CLI.
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await expect(row(page, '以前の会話')).toContainText('Antigravity CLI');
  const thisNote = history(page).getByRole('button', { name: 'このノート' });
  await thisNote.click();
  await expect(history(page)).toContainText('None');
  await thisNote.click();
  await row(page, '以前の会話').locator('.history-open').click();
  await expect(history(page)).toHaveCount(0);
  await expect(panel(page).getByLabel('エージェント', { exact: true })).toHaveValue('antigravity');
  await expect(panel(page).locator('.message.user')).toHaveText(['以前に聞いたこと']);

  // A new conversation starts empty on the same CLI; its first line is its title.
  await panel(page).getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(panel(page).locator('.message')).toHaveCount(0);
  await expect(panel(page).getByLabel('エージェント', { exact: true })).toHaveValue('antigravity');
  await send(page, '最初の話題\nrun: wait-for-release');
  await expect(panel(page).locator('.message.user')).toHaveText([
    '最初の話題\nrun: wait-for-release',
  ]);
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
  await expect(panel(page).locator('.message.user')).toHaveText([
    '最初の話題\nrun: wait-for-release',
  ]);
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await writeFile(released, '');
  await expect(panel(page).locator('.message.done')).toHaveCount(1);
  await expect(first.getByRole('img')).toHaveCount(0);
  await tabs.getByRole('button', { name: '以前の会話 のタブを閉じる' }).click();
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  await tabs.getByRole('tab', { name: '二つ目の話題' }).click();
  await expect(panel(page).locator('.message.user')).toHaveText(['二つ目の話題']);

  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await expect(row(page, '二つ目の話題')).toHaveAttribute('aria-current', 'true');
  // Rename, pin and archive.
  await act(page, '最初の話題', '名前を変更');
  await history(page).getByLabel('会話の名前', { exact: true }).fill('名前を変えた話題');
  await history(page).getByLabel('会話の名前', { exact: true }).press('Enter');
  await expect(row(page, '名前を変えた話題')).toHaveCount(1);
  await expect(tabs.getByRole('tab', { name: '名前を変えた話題' })).toBeVisible();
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
  await expect(panel(page).locator('.message.user')).toHaveText([
    '最初の話題\nrun: wait-for-release',
  ]);
  await page.screenshot({ path: 'test-results/irori-conversations.png' });

  // The long conversation: its log keeps its nodes while a new run's events push the oldest
  // out of the window, and lists none of the steps.
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await row(page, '長い会話').locator('.history-open').click();
  await expect(history(page)).toHaveCount(0);
  await expect(panel(page).locator('.message.user')).toHaveCount(133);
  await expect(panel(page).locator('.message.user').first()).toHaveText('長い会話 1');
  await expect(panel(page).locator('details.step')).toHaveCount(0);
  // A long log's footnote does not make the window itself scroll.
  await expect(panel(page).locator('[data-footnotes]')).toHaveCount(1);
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight),
  ).toBe(0);
  // A run's details (ADR 117) take the log's place, each step opening to its call, and the
  // log is where it was on the way back.
  const openDetails = panel(page).getByRole('button', { name: '作業の詳細', exact: true });
  await panel(page).getByRole('log').hover();
  await page.mouse.wheel(0, -1_000_000);
  await expect(panel(page).locator('.message.user').first()).toBeInViewport();
  const place = async () => Math.round((await openDetails.nth(1).boundingBox())!.y);
  const before = await place();
  await openDetails.first().click();
  const work = panel(page).getByRole('region', { name: '作業の詳細' });
  await expect(work.locator('.message.user')).toHaveText('長い会話 1');
  await expect(work.locator('details.step')).toHaveCount(8);
  await expect(work.getByRole('button', { name: '会話に戻る' })).toBeFocused();
  await expect(panel(page).getByRole('log')).toBeHidden();
  await work.locator('details.step').nth(7).locator('summary').click();
  await expect(work.locator('details.step').nth(7).locator('pre')).toContainText('note-7.md');
  await page.screenshot({ path: 'test-results/irori-work-details.png' });
  await page.keyboard.press('Escape');
  await expect(work).toHaveCount(0);
  await expect(openDetails.first()).toBeFocused();
  await expect.poll(place).toBe(before);
  const keptMessage = (await panel(page).locator('.message.user').nth(1).elementHandle())!;
  // Sent from the details, an instruction brings the conversation back.
  await openDetails.nth(1).click();
  await send(page, '窓を滑らせる');
  await expect(work).toHaveCount(0);
  await expect(panel(page).locator('.message.user').last()).toHaveText('窓を滑らせる');
  await expect(endOf(page, '窓を滑らせる')).toHaveCount(1);
  await expect(panel(page).locator('.message.text').last()).toContainText('の応答');
  await expect(panel(page).getByText(/以前の \d+ 件を省略/)).toBeVisible();
  await expect(panel(page).locator('.message.user').first()).toHaveText('長い会話 2');
  expect(await keptMessage.evaluate((element) => element.isConnected)).toBe(true);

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
  // The last choice is on the device before the restart that reads it.
  await expect
    .poll(() => readFile(path.join(files.dataDir, 'device-settings.json'), 'utf8'))
    .toContain('gemini-3.8-flash-high');

  // Restarted, the conversations and their names are kept.
  await quit(app);
  // One more is left as by a stop while an instruction sent now was on its way to the CLI.
  const handed = randomUUID();
  const handedTo = randomUUID();
  const sessions = path.join(home, 'irori', 'sessions');
  const store = new ConversationStore(
    files.dataDir,
    new DeviceIdentity(files.dataDir),
    undefined,
    sessions,
  );
  const placement = {
    owner: { kind: 'vault' as const, id: space.scopeId, name: '会話検証' },
    agent: 'codex' as const,
    create: true,
  };
  const words = (prompt: string) => ({ scopeId: space.scopeId, agent: 'codex' as const, prompt });
  await store.begin(
    handed,
    placement,
    { runId: handedTo, eventId: randomUUID() },
    words('止まる前の仕事'),
  );
  const [sentNow] = await store.enqueue(handed, placement, words('今すぐ送った指示'));
  await store.handOver(handed, sentNow.id, handedTo);
  // Others are about a note: begun on it, asked about it later, or changing it in a run.
  const talk = async (title: string, turns: { notePath?: string; changed?: string }[]) => {
    const id = randomUUID();
    for (const { notePath, changed } of turns) {
      const ran = randomUUID();
      const input = { ...words(title), ...(notePath && { notePath }) };
      await store.begin(id, placement, { runId: ran, eventId: randomUUID() }, input);
      await store.finish(id, {
        runId: ran,
        type: 'done',
        text: '完了',
        outcome: 'completed',
        ...(changed && {
          changes: [{ scopeId: space.scopeId, path: changed, kind: 'modified' as const }],
        }),
      });
    }
    return path.join(sessions, `${id}.jsonl`);
  };
  const begun = await talk('a で始めた', [{ notePath: 'a/plan.md' }]);
  await talk('b で始めた', [{ notePath: 'b/plan.md' }]);
  await talk('あとで a について', [{}, { notePath: 'a/plan.md' }]);
  await talk('a を変えた', [{ changed: 'a/plan.md' }]);
  // An irori from before a conversation named every note it was about kept only the one it was
  // begun on. A line of it cannot be read; of another file, not even whose conversation it is.
  const [details, ...lines] = (await readFile(begun, 'utf8')).split('\n');
  const { notes, ...older } = JSON.parse(details);
  expect(notes).toHaveLength(1);
  await writeFile(begun, [JSON.stringify(older), '{broken', ...lines].join('\n'));
  const unreadable = path.join(sessions, `${randomUUID()}.jsonl`);
  await writeFile(unreadable, '{broken\n');
  app = await launch();
  page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.locator('.workspace-card').filter({ hasText: '会話検証' }).click();
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  const titles = history(page).locator('.history-title');
  const everyTitle = [
    'a を変えた',
    'あとで a について',
    'b で始めた',
    'a で始めた',
    '止まる前の仕事',
    '長い会話',
    '名前を変えた話題',
    '読み込めない会話',
    '以前の会話',
  ];
  await expect(titles).toHaveText(everyTitle);
  await expect(history(page).locator('details summary')).toHaveText('アーカイブ 1');

  // Grouped by note, each stands under the note it was begun on, and two notes of one name
  // are told apart; the rest stand together.
  const byNote = history(page).getByRole('button', { name: 'ノート別', exact: true });
  await byNote.click();
  await expect
    .poll(() =>
      history(page)
        .locator('h3')
        .evaluateAll((heads) =>
          heads.map((head) => [
            head.textContent,
            ...[...head.parentElement!.querySelectorAll('.history-title')].map(
              (title) => title.textContent,
            ),
          ]),
        ),
    )
    .toEqual([
      [
        'ノートなし',
        'a を変えた',
        'あとで a について',
        '止まる前の仕事',
        '長い会話',
        '読み込めない会話',
      ],
      ['b/plan.md', 'b で始めた'],
      ['a/plan.md', 'a で始めた'],
      ['note.md', '名前を変えた話題'],
    ]);
  await page.screenshot({ path: 'test-results/irori-conversation-history-by-note.png' });
  await byNote.click();
  // The open note's are those begun on it, asked about it or whose runs changed it.
  await page.locator('[data-entry="a"]').click();
  await page.locator('[data-entry="a/plan.md"]').click();
  await expect(page.locator('.document-editor')).toContainText('Plan a');
  const ofNote = history(page).getByRole('button', { name: 'このノート', exact: true });
  await ofNote.click();
  await expect(titles).toHaveText(['a を変えた', 'あとで a について', 'a で始めた']);
  await ofNote.click();
  await expect(titles).toHaveText(everyTitle);

  // One whose first line cannot be read says so and can only be deleted; its file goes.
  const broken = history(page).locator('.history-row').filter({ hasText: '読み込めない会話' });
  await expect(broken).toContainText('会話の情報（ファイルの 1 行目）を読み込めません。');
  await expect(broken.getByRole('button')).toHaveText(['削除']);
  await broken.getByRole('button', { name: '削除', exact: true }).click();
  expect(existsSync(unreadable)).toBe(true);
  await broken.getByRole('button', { name: '削除する', exact: true }).click();
  await expect(broken).toHaveCount(0);
  await expect.poll(() => existsSync(unreadable)).toBe(false);
  // One that can be read but for a line opens, and says how many lines are missing.
  await row(page, 'a で始めた').locator('.history-open').click();
  await expect(panel(page).locator('.message.user')).toHaveText(['a で始めた']);
  await expect(panel(page).getByRole('alert').filter({ hasText: '読み込めない行' })).toHaveText(
    '読み込めない行 1',
  );
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();

  await row(page, '長い会話').locator('.history-open').click();
  await expect(history(page)).toHaveCount(0);

  // Only the person's own scrolling takes the log off its end. One they did not make (set
  // here, as a log hidden or read again moves) leaves it following: back from irori mode,
  // which reads the conversation again, it is at its end.
  const log = panel(page).getByRole('log');
  const fromEnd = () =>
    log.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
  await expect.poll(fromEnd).toBeLessThan(2);
  // The conversation just opened may still grow, which takes a followed log back to its end:
  // it is moved again until it stays through a drawing.
  await expect
    .poll(async () => {
      await log.evaluate((element) => (element.scrollTop = 0));
      await drawn(log);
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

  // A run that changed a file and is edited and sent again stays in the log as one
  // closed, read-only line (ADR 106).
  await picker.selectOption('codex');
  await fresh();
  // Enough above that the log scrolls, with what is redone near its end.
  await send(page, `前の話\n${'行\n'.repeat(40)}`);
  await expect(endOf(page, '前の話')).toHaveCount(1);
  await send(page, 'write: kept.md');
  const said = panel(page).getByRole('log');
  await expect(endOf(page, 'write: kept.md')).toHaveCount(1);
  await expect(said).toContainText('kept.md を書きました。');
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
  // The run's end adds a line and takes the stop button away, and the log follows: the place
  // is read once both are drawn.
  await expect(endOf(page, 'やり直した指示')).toHaveCount(1);
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await drawn(said);
  const pressed = await top();
  await redone.locator(':scope > summary').press('Enter');
  await expect(redone).toContainText('kept.md を書きました。');
  // The pressed line stays where it was; the end is not followed to.
  await drawn(said);
  expect(await top()).toBe(pressed);
  await redone.locator('.message.user').hover();
  await expect(redone.getByRole('button', { name: 'この指示を編集してやり直す' })).toHaveCount(0);
  await expect(redone.getByRole('button', { name: 'ここから分岐' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-conversation-redone.png' });

  // Words that were on their way to the CLI when irori stopped are where they were said, marked,
  // and nothing waits. Sent again from there, through the composer and beside a draft, they run
  // once (ADR 056).
  await fresh();
  await field.fill('まだ送らない');
  await panel(page).getByRole('button', { name: '履歴', exact: true }).click();
  await row(page, '止まる前の仕事').locator('.history-open').click();
  await expect(said.locator('.message.user')).toHaveText(['止まる前の仕事', '今すぐ送った指示']);
  const doubted = said.locator('.message-unconfirmed');
  await expect(doubted).toHaveCount(1);
  await expect(doubted).toContainText('届いたか不明');
  await expect(panel(page).getByLabel('送信待ち', { exact: true })).toHaveCount(0);
  await expect(panel(page).getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-conversation-unconfirmed.png' });
  await doubted.getByRole('button', { name: 'もう一度送る', exact: true }).click();
  await expect(field).toHaveValue('今すぐ送った指示');
  await expect(field).toBeFocused();
  await panel(page).getByRole('button', { name: '送信', exact: true }).click();
  await expect(said.locator('.message.user')).toHaveText([
    '止まる前の仕事',
    '今すぐ送った指示',
    '今すぐ送った指示',
  ]);
  await expect(said.locator('.message.done')).toHaveCount(1);
  await expect(doubted).toHaveCount(1);
  await expect(field).toHaveValue('まだ送らない');

  // A hook that outlasts its run keeps the stop button; pressed, the hook ends, its words
  // start no turn, and the button goes (ADR 058).
  const stop = panel(page).getByRole('button', { name: '停止', exact: true });
  const settings = path.join(root, '.claude', 'settings.json');
  const hookPid = path.join(base, 'hook-pid');
  const spoken = path.join(base, 'hook-speaks');
  await mkdir(path.dirname(settings), { recursive: true });
  await writeFile(
    settings,
    JSON.stringify({
      hooks: {
        UserPromptSubmit: [
          {
            hooks: [
              {
                type: 'command',
                command: `echo $$ > "${hookPid}"; until [ -e "${spoken}" ]; do sleep 0.1; done; echo SPOKE >&2; exit 2`,
                asyncRewake: true,
                timeout: 120,
              },
            ],
          },
        ],
      },
    }),
  );
  // The questions from here on are answered with yes: whether the hook may run, and the quit's.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
  await fresh();
  await send(page, 'フックが残る');
  await expect(endOf(page, 'フックが残る')).toHaveCount(1);
  await expect(stop).toBeVisible();
  await page.screenshot({ path: 'test-results/irori-conversation-hook.png' });
  const hook = Number(await readFile(hookPid, 'utf8'));
  await stop.click();
  await expect
    .poll(() => {
      try {
        return process.kill(hook, 0);
      } catch {
        return false;
      }
    })
    .toBe(false);
  await expect(stop).toHaveCount(0);
  await writeFile(spoken, '');
  await rm(settings);

  // Quitting during a run asks first, then stops it and writes its end before irori goes:
  // left unwritten, the next start would say that the run's result is not known.
  await send(page, 'hold: 終了するまで');
  await expect(stop).toBeVisible();
  // The stopped hook began none in between.
  await expect(said.locator('.message.user')).toHaveText(['フックが残る', 'hold: 終了するまで']);
  await expect(said.locator('.message.done')).toHaveCount(1);
  await quit(app);
  const kept = await Promise.all(
    (await readdir(sessions)).map((name) => readFile(path.join(sessions, name), 'utf8')),
  );
  const [stopped] = kept.filter((text) => text.includes('hold: 終了するまで'));
  expect(JSON.parse(stopped.trim().split('\n').at(-1)!)).toMatchObject({
    type: 'done',
    outcome: 'cancelled',
  });

  expect(errors).toEqual([]);
  console.log(
    'Conversations UI passed: a paste that fits or leaves the draft, a conversation opened from the history, two running side by side in tabs, one renamed, pinned, archived and deleted by pointer and keyboard, kept over a restart, found by the note they are about, one that cannot be read deleted and one with an unreadable line opened, a long log that keeps its nodes, its opened step and its end, the model a new one starts with, a draft for each CLI, a run that changed a file kept closed and read only once done again, words that may not have arrived sent again from where they were said, a hook that outlasts its run stopped, and one stopped by quitting written to its end. Protocol fixtures only.',
  );
} catch (error) {
  // Said here: a run left under way can keep irori from quitting below, which fails in its place.
  console.error(error);
  process.exitCode = 1;
  await app
    .windows()[0]
    ?.screenshot({ path: 'test-results/irori-conversations-failure.png' })
    .catch(() => {});
} finally {
  await quit(app);
}
