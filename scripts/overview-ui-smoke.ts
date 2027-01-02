import { _electron as electron, type Locator, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AgentId } from '../src/domain/types';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { runSettings } from '../tests/fixtures/run-settings';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

// Two vaults' agents run at once: switching vaults while one runs, and irori mode (ADR 113),
// whose column of sessions opens each in the one dialogue to be answered, stopped and told
// more, with the vaults' files in the frame at its right. The CLIs are protocol fixtures; no
// model runs.
if (process.platform === 'win32') skip('The irori mode UI stand-in CLIs run on POSIX only.');
const base = await mkdtemp(path.join(tmpdir(), 'irori overview UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const roots: string[] = [];
for (const name of ['Product', 'Research']) {
  const root = path.join(base, name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', `${name} note.md`), `# ${name}\n\nlantern\n`);
  await writeFile(path.join(root, 'AGENTS.md'), `# ${name} agents\n`);
  roots.push(root);
}
const product = await files.register(roots[0], 'Product', 'team');
const research = await files.register(roots[1], 'Research', 'personal');
await new WorkspaceService(files).save('Lab', [product.scopeId, research.scopeId]);
await new WorkspaceService(files).save('Side', [research.scopeId]);
// A vault named with 120 letters and no space, beside the two.
const longName = 'Northregionquarterlyplanning'.repeat(5).slice(0, 120);
const longRoot = path.join(base, 'Long');
await mkdir(path.join(longRoot, 'Knowledge_Base'), { recursive: true });
const long = await files.register(longRoot, longName, 'team');
await new WorkspaceService(files).save('Long', [product.scopeId, long.scopeId, research.scopeId]);
const bin = path.join(base, 'bin');
await mkdir(bin);
for (const cli of ['codex', 'agy'])
  await writeFile(
    path.join(bin, cli),
    `#!/usr/bin/env node\nif (process.argv[2] === 'models') process.exit(0);\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('${cli}'));\n`,
    { mode: 0o700 },
  );
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      ...holdingRequests,
      '.',
    ],
    env,
  });
let app = await launch();
const requests = windowRequests(() => app);
/** irori mode's parts in a window. */
function iroriMode(page: Page) {
  const toggle = (name: string) =>
    page.locator('.overview-header').getByRole('button', { name, exact: true });
  const sessions = page.getByRole('complementary', { name: 'セッション', exact: true });
  const frame = page.locator('.overview-frame');
  const width = async (part: Locator) => (await part.boundingBox())?.width ?? 0;
  return {
    irori: page
      .getByRole('navigation', { name: 'vault' })
      .getByRole('button', { name: 'irori mode', exact: true }),
    sessions,
    frame,
    filesToggle: toggle('ファイル'),
    webToggle: toggle('Web'),
    /** The widths of the column, the dialogue and the frame. */
    panes: () =>
      Promise.all([sessions, page.locator('.overview .dock-column-pane'), frame].map(width)),
  };
}
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  const conversation = (scopeId: string) =>
    page.evaluate((id) => window.irori.agentConversation(id, 'codex'), scopeId);
  const turns = async (scopeId: string) =>
    (await conversation(scopeId)).events
      .filter((event) => event.role === 'user')
      .map((e) => e.text);
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  const rail = page.getByRole('navigation', { name: 'vault' });

  // Product's AI asks for permission and has a second instruction queued behind it.
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption('codex');
  await page.getByLabel('エージェントへの指示').fill('dialog');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.request')).toContainText('Fixture confirmation');
  // While the fixture waits for permission, the open history follows additions and cancellations.
  const historyButton = page.getByRole('button', { name: '履歴', exact: true });
  await historyButton.click();
  const inHistory = page.locator('.history-row').filter({ hasText: 'dialog' });
  await expect(inHistory).toContainText('要対応');
  await page.getByLabel('エージェントへの指示').fill('取り消す指示');
  await page.getByRole('button', { name: '送信待ちに追加', exact: true }).click();
  await expect(inHistory).toContainText('送信待ち 1');
  await expect(page.getByRole('button', { name: '送信待ち 1 を今すぐ送る' })).toBeVisible();
  await page.getByRole('button', { name: '送信待ち 1 を取消' }).click();
  await expect(inHistory).not.toContainText('送信待ち');
  await historyButton.click();
  await page.getByLabel('エージェントへの指示').fill('second turn');
  await page.getByRole('button', { name: '送信待ちに追加', exact: true }).click();
  await expect(page.getByLabel('送信待ち', { exact: true })).toContainText('second turn');

  // Another brain can be chosen while Product's AI waits, and run its own AI.
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');
  await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption('codex');
  await page.getByLabel('エージェントへの指示').fill('hold');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(rail.getByRole('button', { name: 'Research・AI 実行中' })).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Product・AI 要対応' })).toBeVisible();
  // The status bar counts as the session board's lanes do: a run waiting on the
  // person needs them and is not also counted as running.
  await expect(page.locator('.status-bar')).toContainText('要対応 1');
  await expect(page.locator('.status-bar')).toContainText('実行中 1');
  await expect(page.locator('.status-vault')).toHaveAttribute('title', 'Research');
  // Pressed, it opens what it counts: the request, though its vault is not the one on show.
  await page
    .locator('.status-bar')
    .getByRole('button', { name: /要対応 1/ })
    .click();
  await expect(page.locator('.brain-names strong')).toHaveText('Product');
  await expect(page.locator('.request')).toContainText('Fixture confirmation');
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');
  // Home stays reachable while an AI runs in any brain: it opens another workspace as a
  // tab, and the AIs of the one left go on.
  const tabs = page.getByRole('navigation', { name: 'ワークスペース' });
  await rail.getByRole('button', { name: 'ワークスペースを選択' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(tabs.getByRole('button', { name: 'Lab・要対応' })).toBeVisible();
  await page.locator('.workspace-card').filter({ hasText: 'Side' }).click();
  await expect(tabs.getByRole('button', { name: /^Side(・|$)/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(rail.getByRole('button', { name: /^Product/ })).toHaveCount(0);
  await expect(rail.getByRole('button', { name: 'Research・AI 実行中' })).toBeVisible();
  // Closing Lab would stop Product's AI, which no other tab has open: it asks first.
  await tabs.getByRole('button', { name: 'Lab を閉じる' }).click();
  const closeLab = page.getByRole('dialog', { name: 'Lab を閉じる' });
  await expect(closeLab).toContainText('実行中のエージェントを停止します。');
  await closeLab.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(closeLab).toHaveCount(0);
  await tabs.getByRole('button', { name: 'Lab・要対応' }).click();
  await expect(rail.getByRole('button', { name: 'Product・AI 要対応' })).toBeVisible();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');
  // Side shares its only vault with Lab, so it closes without stopping anything.
  await tabs.getByRole('button', { name: 'Side を閉じる' }).click();
  await expect(tabs.getByRole('button', { name: /^Side(・|$)/ })).toHaveCount(0);
  await expect(rail.getByRole('button', { name: 'Research・AI 実行中' })).toBeVisible();

  // Back in Product, the request is still answerable after the switch.
  await rail.getByRole('button', { name: /^Product・AI/ }).click();
  await expect(page.locator('.request').getByRole('button', { name: '拒否' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'エージェント', exact: true })).toHaveValue(
    'codex',
  );
  // Research stays the brain on show, so Product's queue has to go on in the background.
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');

  // irori mode: the sessions of every vault in a column, and one dialogue beside it.
  /** Starts a conversation of a vault's agent out of sight, as another window does. */
  const begin = (scopeId: string, agent: AgentId, prompt: string) =>
    page.evaluate(
      async ({ scopeId, agent, prompt }) => {
        const conversationId = await window.irori.createConversation(scopeId, agent);
        await window.irori.start({ scopeId, agent, conversationId, prompt, access: 'default' });
        return conversationId;
      },
      { scopeId, agent, prompt },
    );
  await begin(research.scopeId, 'codex', 'please fail');
  const ended = await begin(product.scopeId, 'codex', 'ends unseen');
  await begin(research.scopeId, 'antigravity', 'at work subagent hold');
  const { irori, sessions, frame, filesToggle, webToggle, panes } = iroriMode(page);
  await irori.click();
  await expect(page.locator('.status-vault')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'vault を追加', exact: true })).toHaveCount(1);
  await expect(rail.getByRole('button', { name: /^vault を検索/ })).toBeVisible();
  const lane = (name: string) => sessions.getByRole('region', { name, exact: true });
  /** The card of the session with this name. */
  const card = (title: string, place = sessions) =>
    place.getByRole('button', { name: new RegExp(`^${title} · `) });
  const dialogue = (name: string) => page.getByRole('complementary', { name, exact: true });
  // What needs the person is first, what ended unseen below it, then the work in hand.
  await expect(card('ends unseen', lane('完了'))).toBeVisible();
  await expect(card('hold', lane('実行中'))).toBeVisible();
  await expect(card('dialog', lane('要対応'))).toContainText('Fixture confirmation');
  await expect(card('please fail', lane('要対応'))).toContainText('失敗');
  expect(
    await sessions
      .getByRole('region')
      .evaluateAll((all) => all.map((item) => item.getAttribute('aria-label'))),
  ).toEqual(['要対応', '完了', '実行中']);
  // A CLI's own sub-agent is nested under the session it works for.
  await expect(
    lane('実行中').getByRole('list', { name: 'at work subagent hold のサブセッション' }),
  ).toContainText('Note Reader');
  await page.screenshot({ path: 'test-results/irori-mode.png' });
  // The irori agent has the dialogue until a card gives it to a vault's.
  await expect(dialogue('irori agent')).toBeVisible();

  // The board's key hides the column and brings it back, and its own button hides it.
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await expect(sessions).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  const hide = sessions.getByRole('button', { name: 'セッションを隠す', exact: true });
  await hide.click();
  await expect(sessions).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await expect(sessions).toBeVisible();

  // A narrow window keeps the header on one line, and gives the column, the dialogue and the
  // frame their room side by side.
  const fits = () =>
    page.locator('.overview-header').evaluate((element) => {
      const tall = [...element.querySelectorAll<HTMLElement>('h1, button')].filter(
        (item) => item.offsetHeight > 36,
      );
      return element.scrollWidth <= element.clientWidth + 1 && !tall.length;
    });
  expect(await fits()).toBe(true);
  await filesToggle.click();
  await expect(filesToggle).toHaveAttribute('aria-pressed', 'true');
  const wide = (await panes())[2];
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 800));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(980);
  await expect.poll(fits).toBe(true);
  await expect
    .poll(async () => {
      const [column, talk, files] = await panes();
      return column >= 211 && talk >= 299 && files >= 319 && column + talk + files <= 980;
    })
    .toBe(true);
  await page.screenshot({ path: 'test-results/irori-mode-narrow.png' });
  // Put away on the narrow window and opened on the wide one, the frame is as wide as it was.
  await filesToggle.click();
  await expect(frame).toHaveCount(0);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 940));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeGreaterThan(1400);
  await page.keyboard.press('ControlOrMeta+Shift+KeyP');
  await expect.poll(async () => Math.abs((await panes())[2] - wide)).toBeLessThan(2);
  // Files and Web take turns in the one frame, whose key closes whichever is open.
  await webToggle.click();
  await expect(webToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(filesToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(frame).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Shift+KeyP');
  await expect(frame).toHaveCount(0);

  // With the keyboard alone: from the column's own button to a card, and its session is in the
  // dialogue. Its requests are answered there; its queue then goes on by itself.
  await hide.focus();
  await page.keyboard.press('Tab');
  await expect(lane('要対応').locator('.session-card').first()).toBeFocused();
  // Each card is followed by its ×.
  while (!(await card('dialog').evaluate((item) => item === document.activeElement)))
    await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  const productAgent = dialogue('Product agent');
  await expect(productAgent.locator('.request')).toContainText('Fixture confirmation');
  await expect(card('dialog')).toHaveClass(/current/);
  await expect(dialogue('irori agent')).toHaveCount(0);
  await expect(productAgent.getByLabel('送信待ち', { exact: true })).toContainText('second turn');
  await page.screenshot({ path: 'test-results/irori-mode-question.png' });
  await productAgent.getByRole('button', { name: '拒否', exact: true }).press('Enter');
  await productAgent.getByLabel('Fixture answer', { exact: true }).fill('Choice');
  await productAgent.getByRole('button', { name: '回答する', exact: true }).press('Enter');
  await expect
    .poll(async () => {
      const value = await conversation(product.scopeId);
      return [value.queued.length, !!value.activeRunId, value.events.at(-1)?.outcome];
    })
    .toEqual([0, false, 'completed']);
  expect(await turns(product.scopeId)).toEqual(['dialog', 'second turn']);
  // Its end was seen here: the session needs nothing more, and leaves the column.
  await expect(card('dialog')).toHaveCount(0);

  // The vault's agent is told more here, with its vault's own composer.
  await productAgent.getByLabel('エージェントへの指示').fill('from irori mode');
  await page.keyboard.press('Enter');
  await expect(productAgent.getByRole('log')).toContainText('from irori mode');
  const told = async () =>
    !(await conversation(product.scopeId)).activeRunId && (await turns(product.scopeId));
  await expect.poll(told).toEqual(['dialog', 'second turn', 'from irori mode']);
  // What ended unseen is seen once it is in the dialogue.
  await card('ends unseen').click();
  await expect(productAgent.getByRole('log')).toContainText('ends unseen');
  await expect(lane('完了')).toHaveCount(0);
  // A name given in the history is the session's wherever it stands.
  await card('hold').click();
  const researchAgent = dialogue('Research agent');
  const researchHistory = researchAgent.getByRole('button', { name: '履歴', exact: true });
  await researchHistory.click();
  await researchAgent.getByRole('button', { name: 'hold の操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '名前を変更' }).click();
  await researchAgent.getByLabel('会話の名前', { exact: true }).fill('長い計算');
  await page.keyboard.press('Enter');
  await researchHistory.click();
  await expect(card('長い計算', lane('実行中'))).toBeVisible();

  // A Sandbox that goes soon stands among what needs the person, and opens its session. The
  // tasks are read as irori mode opens.
  const day = 86_400_000;
  const at = (days: number) => new Date(Date.now() + days * day).toISOString();
  await requests.answer({
    agentTasks: {
      ok: true,
      value: [
        {
          id: ended,
          title: '図を差し替える',
          named: true,
          lastUse: at(-5),
          deletesAt: at(2),
          remindsAt: at(-1),
          sessions: [
            {
              id: ended,
              agent: 'codex',
              title: 'ends unseen',
              owner: 'vault',
              running: false,
              archived: false,
            },
          ],
        },
      ],
    },
  });
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.overview')).toHaveCount(0);
  await irori.click();
  await lane('要対応')
    .getByRole('button', { name: '図を差し替える · Product · Sandbox · あと 2 日', exact: true })
    .click();
  await expect(productAgent.getByRole('log')).toContainText('ends unseen');
  await page.screenshot({ path: 'test-results/irori-mode-reminder.png' });
  await requests.answer({ agentTasks: { ok: true, value: [] } });

  // A session is stopped in the dialogue, or stopped and taken off by its card's ×.
  await card('長い計算').click();
  await researchAgent.getByRole('button', { name: '停止', exact: true }).click();
  await expect(researchAgent.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  const atWork = () =>
    page.evaluate(
      async (id) =>
        (await window.irori.agentConversations(id)).filter((row) => 'running' in row && row.running)
          .length,
      research.scopeId,
    );
  expect(await atWork()).toBe(1);
  await sessions
    .getByRole('button', { name: '停止して閉じる: at work subagent hold', exact: true })
    .click();
  await expect.poll(atWork).toBe(0);
  await expect(lane('実行中')).toHaveCount(0);
  await sessions.getByRole('button', { name: '閉じる: please fail', exact: true }).click();
  await expect(card('please fail')).toHaveCount(0);

  // The agent's mark gives the dialogue back to the irori agent, and a vault's own screen has
  // the conversations told more from here in its history.
  const owner = (agent: Locator) =>
    agent.getByRole('button', { name: /^表示するエージェント/ }).click();
  await owner(researchAgent);
  await page.getByRole('menuitemradio', { name: 'irori agent' }).click();
  await expect(dialogue('irori agent')).toBeVisible();
  await rail.getByRole('button', { name: /^Product・AI/ }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Product');
  const productHistory = productAgent.getByRole('button', { name: '履歴', exact: true });
  await productHistory.click();
  await expect(
    productAgent.getByRole('region', { name: '履歴' }).locator('.history-title'),
  ).toHaveText(['dialog', 'ends unseen']);
  await productHistory.click();

  // The rail's search covers every vault from irori mode, and a result found there is read
  // there, beside the dialogue (ADR 068).
  await irori.click();
  await page.getByRole('button', { name: /^vault を検索/ }).click();
  const palette = page.getByRole('dialog', { name: 'KB内を検索' });
  await expect(palette.getByRole('radio', { name: 'すべての vault', exact: true })).toBeChecked();
  await palette.getByLabel('本文を検索', { exact: true }).fill('lantern');
  await palette.getByRole('button', { name: '検索', exact: true }).click();
  const found = palette.getByRole('group', { name: 'Research', exact: true });
  await expect(found).toContainText('Research note');
  await expect(palette.getByRole('group', { name: 'Product', exact: true })).toContainText(
    'Product note',
  );
  await found.getByRole('option').first().click();
  await expect(palette).toHaveCount(0);
  await expect(filesToggle).toHaveAttribute('aria-pressed', 'true');
  const reading = page.getByRole('region', { name: 'ファイル', exact: true });
  await expect(reading.locator('.ProseMirror')).toContainText('lantern');
  await expect(reading.locator('.crumbs')).toContainText('Research note');
  await expect(reading.locator('[contenteditable="true"]')).toHaveCount(0);
  // The dialogue stays beside it, and the vault's trees below mark the file.
  await expect(dialogue('irori agent')).toBeVisible();
  const researchFiles = page.getByRole('region', { name: 'Research のファイル' });
  await expect(
    researchFiles.locator('[data-entry="Knowledge_Base/Research note.md"]'),
  ).toHaveAttribute('aria-current', 'page');
  // What changes on disk, as an agent's edit does, shows without opening the file again.
  await writeFile(
    path.join(roots[1], 'Knowledge_Base', 'Research note.md'),
    '# Research\n\nlantern\n\nA line an agent added.\n',
  );
  await expect(reading.locator('.ProseMirror')).toContainText('A line an agent added.');
  // A row's menu says why showing its file failed, here as in a vault: a link that leads
  // out of the vault cannot be shown.
  await writeFile(path.join(base, 'outside.md'), '# Outside\n');
  await symlink(path.join(base, 'outside.md'), path.join(roots[1], 'Knowledge_Base', 'link.md'));
  const link = researchFiles.locator('[data-entry="Knowledge_Base/link.md"]');
  await expect(link).toBeVisible();
  await link.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'ファイルマネージャーで表示', exact: true }).click();
  const failed = page.locator('.window-error');
  await expect(failed).toContainText('リンク先がこの vault の中にありません。');
  await failed.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(failed).toHaveCount(0);
  // Another vault's trees, and a file chosen in them, with the keyboard.
  const productFiles = page.getByRole('region', { name: 'Product のファイル' });
  const productFolder = productFiles.getByRole('button', { name: 'Product', exact: true });
  await expect(productFolder).toHaveAttribute('aria-expanded', 'false');
  await productFolder.press('Enter');
  await expect(productFolder).toHaveAttribute('aria-expanded', 'true');
  const productNote = productFiles.locator('[data-entry="Knowledge_Base/Product note.md"]');
  await productNote.press('Enter');
  await expect(reading.locator('.crumbs')).toContainText('Product note');
  await page.screenshot({ path: 'test-results/irori-mode-files.png' });
  // The frame is kept while irori mode is left and comes back.
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.overview')).toHaveCount(0);
  await irori.click();
  await expect(reading.locator('.crumbs')).toContainText('Product note');
  // Closing the file leaves the trees the whole frame; editing opens it in its vault.
  await reading.getByRole('button', { name: 'ファイルを閉じる' }).click();
  await expect(reading).toHaveCount(0);
  await productNote.click();
  await reading.getByRole('button', { name: 'vault で編集' }).click();
  await expect(page.locator('.overview')).toHaveCount(0);
  await expect(page.locator('.brain-names strong')).toHaveText('Product');
  await expect(page.locator('.stage .ProseMirror')).toContainText('lantern');

  // The board follows visible conversations, including the one in an adjacent lane.
  const focused = page.locator('.focused-lane .lane-header');
  const tree = focused.getByRole('button', { name: 'ツリー', exact: true });
  if ((await tree.getAttribute('aria-pressed')) === 'false') await tree.click();
  await page.getByRole('button', { name: '横に vault を開く' }).click();
  const firstAgents = focused.getByRole('button', { name: 'エージェント', exact: true });
  if ((await firstAgents.getAttribute('aria-pressed')) === 'false') await firstAgents.click();
  const adjacent = page.locator('.other-lane .lane-header');
  const secondAgents = adjacent.getByRole('button', { name: 'エージェント', exact: true });
  const current = page.locator('.session-card.current');
  await expect(current).toHaveCount(1);
  await secondAgents.click();
  await expect(current).toHaveCount(2);
  await secondAgents.click();
  await expect(current).toHaveCount(1);

  // A long vault name gives way to an ellipsis: in the frame's list, and in the dialogue with
  // its agent.
  await rail.getByRole('button', { name: 'ワークスペースを選択' }).click();
  await page.locator('.workspace-card').filter({ hasText: 'Long' }).click();
  await irori.click();
  await filesToggle.click();
  const cut = (box: Element) => box.scrollWidth > box.clientWidth;
  const longRow = page
    .getByRole('region', { name: `${longName} のファイル` })
    .getByRole('button', { name: longName, exact: true });
  expect(await longRow.locator('strong').evaluate(cut)).toBe(true);
  await begin(long.scopeId, 'codex', 'hold');
  await card('hold').click();
  const longAgent = dialogue(`${longName} agent`);
  const stopLong = longAgent.getByRole('button', { name: '停止', exact: true });
  await expect(stopLong).toBeVisible();
  expect(await longAgent.locator('.context-chip-label').first().evaluate(cut)).toBe(true);
  expect(await longAgent.evaluate(cut)).toBe(false);
  await page.screenshot({ path: 'test-results/irori-mode-long-name.png' });
  await stopLong.click();
  await expect(stopLong).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'ワークスペース' })
    .getByRole('button', { name: /^Lab(・|$)/ })
    .click();
  await irori.click();

  // What a stop left waiting stands among what needs the person; opened from there, the
  // dialogue shows it with the access it was given, and lets it go on.
  /** The last requests Product's CLI got, each with the access its run had. */
  const ran = async (count: number) => {
    const file = await readFile(path.join(roots[0], 'fixture-requests.jsonl'), 'utf8');
    const got: string[] = [];
    let access = '';
    // Up to its last whole line: the CLI may be writing the next.
    for (const line of file.split('\n').slice(0, -1)) {
      const { method, params, type, message } = JSON.parse(line);
      if (method === 'thread/start' || method === 'thread/resume') access = params.sandbox;
      if (type === 'prompt') got.push(`${access}: ${message.split('\n').at(-1)}`);
    }
    return got.slice(-count);
  };
  await begin(product.scopeId, 'codex', 'short answer');
  await card('short answer').click();
  const access = runSettings(productAgent);
  const queue = productAgent.locator('.message-queue');
  const instruct = async (text: string, button: string) => {
    await productAgent.getByLabel('エージェントへの指示').fill(text);
    await productAgent.getByRole('button', { name: button, exact: true }).click();
  };
  /** In a new conversation: an instruction in full access held by a stop, standard access since. */
  const hold = async (text: string) => {
    await productAgent.getByRole('button', { name: '新しい会話', exact: true }).click();
    await access.choose('フルアクセス');
    await instruct(`hold before ${text}`, '送信');
    await instruct(text, '送信待ちに追加');
    await expect(queue).toContainText('送信待ち 1');
    await productAgent.getByRole('button', { name: '停止', exact: true }).click();
    await expect(queue).toContainText('一時停止中 1');
    await expect(queue).toContainText(`${text}フルアクセス`);
    await access.choose('標準（必要時に承認）');
    await expect(card(`hold before ${text}`, lane('要対応'))).toContainText('一時停止中 1');
  };
  /** An instruction another window adds to the queue that waits. */
  const outside = (prompt: string) =>
    page.evaluate(
      async ([scopeId, prompt]) => {
        const held = (await window.irori.agentConversations(scopeId)).find(
          (row) => 'queued' in row && row.queued,
        );
        if (!held || !('agent' in held)) throw Error('No instruction waits');
        await window.irori.queueAgentMessage({
          scopeId,
          agent: held.agent,
          conversationId: held.id,
          prompt,
          access: 'full-access',
        });
      },
      [product.scopeId, prompt],
    );
  await hold('old instruction');
  await page.screenshot({ path: 'test-results/irori-mode-held.png' });
  await queue.getByRole('button', { name: '送信を再開', exact: true }).click();
  await expect(queue).toHaveCount(0);
  await expect.poll(() => ran(1)).toEqual(['danger-full-access: old instruction']);
  // Nothing runs unseen by any way the dialogue lets its queue go on: each shows it first, and
  // only then runs what is on show. What was added before it was opened is on show.
  const changed = page
    .getByRole('alert')
    .filter({ hasText: '送信待ちの指示が変わりました。' })
    .first();
  await hold('waiting instruction');
  await owner(productAgent);
  await page.getByRole('menuitemradio', { name: 'irori agent' }).click();
  await outside('one more');
  await outside('and another');
  await card('hold before waiting instruction').click();
  await expect(queue).toContainText('一時停止中 3');
  const closeNotice = () => changed.getByRole('button', { name: '閉じる', exact: true }).click();
  const ways = {
    'the resume': () => queue.getByRole('button', { name: '送信を再開', exact: true }).click(),
    'the send now': () =>
      queue.getByRole('button', { name: '送信待ち 1 を今すぐ送る', exact: true }).click(),
    'the send': () => instruct('last instruction', '送信待ちに追加'),
  };
  for (const [index, [way, act]] of Object.entries(ways).entries()) {
    await outside(`unseen by ${way}`);
    await act();
    await expect(changed).toBeVisible();
    await expect(queue).toContainText(`一時停止中 ${index + 4}`);
    await expect(queue).toContainText(`unseen by ${way}`);
    await closeNotice();
  }
  // Six leave the conversation its room: they scroll, their state and the resume in view.
  expect(
    await queue.evaluate((queue) => {
      const list = queue.querySelector('.message-queue-list')!;
      return [queue.clientHeight <= innerHeight * 0.3, list.scrollHeight > list.clientHeight];
    }),
  ).toEqual([true, true]);
  await queue.locator('.message-queue-list').evaluate((list) => (list.scrollTop = 1e4));
  await expect(queue.getByText('一時停止中 6')).toBeInViewport({ ratio: 1 });
  await expect(queue.getByRole('button', { name: '送信を再開' })).toBeInViewport({ ratio: 1 });
  // The refused words stay in the box, and sent again they run after all that is on show,
  // which had run nothing until then.
  await expect(productAgent.getByLabel('エージェントへの指示')).toHaveValue('last instruction');
  await productAgent.getByRole('button', { name: '送信待ちに追加', exact: true }).click();
  await expect
    .poll(() => ran(8), { timeout: 60_000 })
    .toEqual([
      'danger-full-access: hold before waiting instruction',
      'danger-full-access: waiting instruction',
      'danger-full-access: one more',
      'danger-full-access: and another',
      ...Object.keys(ways).map((way) => `danger-full-access: unseen by ${way}`),
      'workspace-write: last instruction',
    ]);
  await expect(queue).toHaveCount(0);

  // The widths a person chose, by handle or by key, are there after irori starts again.
  if ((await frame.count()) === 0) await filesToggle.click();
  const grip = async (name: string, by: number) => {
    const box = (await page.getByRole('separator', { name }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + by, box.y + 200, { steps: 8 });
    await page.mouse.up();
  };
  const [columnWas, , frameWas] = await panes();
  await grip('セッションの幅', 60);
  await expect.poll(async () => (await panes())[0]).toBeGreaterThan(columnWas + 40);
  await grip('右の枠の幅', -90);
  await expect.poll(async () => (await panes())[2]).toBeGreaterThan(frameWas + 60);
  const dragged = (await panes())[0];
  await page.getByRole('separator', { name: 'セッションの幅' }).press('ArrowLeft');
  await expect.poll(async () => (await panes())[0]).toBeLessThan(dragged);
  const chosen = await panes();
  const same = (widths: number[]) =>
    [0, 2].every((index) => Math.abs(widths[index] - chosen[index]) < 3);
  await expect
    .poll(async () => {
      const { layouts } = await page.evaluate(() => window.irori.deviceSettings());
      const kept = (name: string) => Number(layouts[`irori-pane:${name}`]);
      return same([kept('irori-sessions'), 0, kept('irori-frame')]);
    })
    .toBe(true);
  await quit(app);
  app = await launch();
  const again = await firstWindow(app);
  again.on('pageerror', (error) => errors.push(String(error)));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 940));
  await again.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  const reopened = iroriMode(again);
  await reopened.irori.click();
  await reopened.filesToggle.click();
  await expect.poll(async () => same(await reopened.panes())).toBe(true);
  expect(errors).toEqual([]);
  console.log(
    'irori mode UI passed: two agents running at once, switching during a run, a request answered after a switch, the sessions of every vault in their lanes, a question opened from the column and answered in the dialogue with the keyboard alone, its queue, a name, a stop and a close from there, a Sandbox that goes soon, the files and web pages in the frame, a search read there, editing in the vault, a narrow window, a long name, a held queue that runs nothing unseen, and the widths kept over a restart. Protocol fixtures only.',
  );
} finally {
  // A run left by a failure would hold the window open behind a confirmation.
  const [first] = app.windows();
  await first
    ?.evaluate(
      (ids) => Promise.all(ids.map((id) => window.irori.cancel(id))),
      [product.scopeId, research.scopeId, long.scopeId],
    )
    .catch(() => {});
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
