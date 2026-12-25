import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { runSettings } from '../tests/fixtures/run-settings';

// Two brains' AIs run at once: switching brains while one runs, a queue per
// brain that goes on in the background, and the Overview answering, stopping,
// resuming and sending. The CLIs are protocol fixtures; no model runs.
if (process.platform === 'win32') {
  console.log('Overview UI executable fixtures are POSIX only.');
  process.exit(0);
}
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
// A vault named with 120 letters and no space, beside the two, for irori mode's layout.
const longName = 'Northregionquarterlyplanning'.repeat(5).slice(0, 120);
const longRoot = path.join(base, 'Long');
await mkdir(path.join(longRoot, 'Knowledge_Base'), { recursive: true });
const long = await files.register(longRoot, longName, 'team');
await new WorkspaceService(files).save('Long', [product.scopeId, long.scopeId, research.scopeId]);
const bin = path.join(base, 'bin');
await mkdir(bin);
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
  { mode: 0o700 },
);
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  const page = await app.firstWindow();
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

  // The Overview: a map of both brains and their AIs.
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  const map = page.getByRole('region', { name: 'vault マッピング' });
  await expect(page.locator('.status-vault')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'vault を追加', exact: true })).toHaveCount(1);
  await expect(rail.getByRole('button', { name: /^vault を検索/ })).toBeVisible();
  await expect(map.getByRole('button', { name: 'Product を開く' })).toContainText('要対応');
  await expect(map.getByRole('button', { name: 'Research を開く' })).toContainText('実行中');
  // The map does not group vaults by category.
  await expect(map.locator('.map-group')).toHaveCount(0);
  // Beside the map, your AI comes first; each brain's own AI is the other tab.
  await expect(page.getByRole('complementary', { name: 'irori agent' })).toBeVisible();
  await page.getByRole('radio', { name: 'vault agent', exact: true }).click();
  const ais = page.getByRole('complementary', { name: 'vault agent' });
  const productAi = ais.getByRole('group', { name: 'Product agent' });
  // The session board stands after either tab's agents; its key hides it and brings it
  // back where it is, and a switch of tab leaves it as it was. It is irori mode's own:
  // the vault's board still shows for a moment as the vault's page fades out.
  const sessions = page
    .locator('.overview-ai-pane')
    .getByRole('complementary', { name: 'セッションボード' });
  await expect(sessions).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await expect(sessions).toHaveCount(0);
  await page.getByRole('radio', { name: 'irori agent', exact: true }).click();
  await expect(sessions).toHaveCount(0);
  await page.getByRole('radio', { name: 'vault agent', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await expect(sessions).toBeVisible();
  await page.getByRole('radio', { name: 'irori agent', exact: true }).click();
  await expect(sessions).toBeVisible();
  await page.getByRole('radio', { name: 'vault agent', exact: true }).click();
  await page.screenshot({ path: 'test-results/irori-overview-map.png' });
  // A narrow window keeps the header on one line: labels give way to icons, not to wrapping.
  const header = page.locator('.overview-header');
  const fits = () =>
    header.evaluate((element) => {
      const tall = [...element.querySelectorAll('h1, [role="radio"], button')].filter(
        (item) => (item as HTMLElement).offsetHeight > 36,
      );
      return element.scrollWidth <= element.clientWidth + 1 && !tall.length;
    });
  expect(await fits()).toBe(true);
  for (const width of [1100, 980]) {
    await app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size, 800),
      width,
    );
    await expect.poll(fits).toBe(true);
    // The map fits its frame: its vaults take more rows rather than run off its side.
    await expect.poll(() => map.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // The board hidden and shown again leaves the map as wide as it was, however little of the
    // board's room the narrow window had given the agents' side.
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(width);
    const mapWidth = () => map.evaluate((el) => el.clientWidth);
    const wide = await mapWidth();
    await page.keyboard.press('ControlOrMeta+Shift+KeyB');
    await expect(sessions).toHaveCount(0);
    await expect.poll(mapWidth).toBeGreaterThan(wide);
    await page.keyboard.press('ControlOrMeta+Shift+KeyB');
    await expect(sessions).toBeVisible();
    await expect.poll(async () => Math.abs((await mapWidth()) - wide)).toBeLessThanOrEqual(1);
  }
  await expect(page.locator('.overview-sub')).toBeHidden();
  await expect(page.getByRole('button', { name: /^vault を検索/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/irori-overview-narrow.png' });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 940));
  // The rail search covers every vault from irori mode.
  await page.getByRole('button', { name: /^vault を検索/ }).click();
  await expect(page.getByRole('radio', { name: 'すべての vault', exact: true })).toBeChecked();
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Answering Product's requests here; its queue then goes on by itself.
  await productAi.getByRole('button', { name: '拒否', exact: true }).click();
  await productAi.getByLabel('Fixture answer', { exact: true }).fill('Choice');
  await productAi.getByRole('button', { name: '回答する', exact: true }).click();
  await expect
    .poll(async () => {
      const value = await conversation(product.scopeId);
      return [value.queued.length, !!value.activeRunId, value.events.at(-1)?.outcome];
    })
    .toEqual([0, false, 'completed']);
  expect(await turns(product.scopeId)).toEqual(['dialog', 'second turn']);
  // Its run ended out of sight: the card says how, as the session board does.
  await expect(productAi).toContainText('完了');

  // Sending from irori mode begins a conversation of its own beside Research's run (ADR 106).
  await ais.getByRole('radio', { name: 'Research', exact: true }).check();
  await ais.getByLabel('Research agent への指示').fill('queued from overview');
  // The words and the vault chosen stay through a switch to the irori agent and back (#893).
  await page.getByRole('radio', { name: 'irori agent', exact: true }).click();
  await expect(ais).toHaveCount(0);
  await page.getByRole('radio', { name: 'vault agent', exact: true }).click();
  await expect(ais.getByRole('radio', { name: 'Research', exact: true })).toBeChecked();
  const overviewPrompt = ais.getByLabel('Research agent への指示');
  await expect(overviewPrompt).toHaveValue('queued from overview');
  await overviewPrompt.press('End');
  await app.evaluate(({ clipboard }) => clipboard.writeText('a'.repeat(32000)));
  await page.keyboard.press('ControlOrMeta+v');
  await expect(ais.getByRole('alert').filter({ hasText: '32,000' })).toBeVisible();
  await expect(overviewPrompt).toHaveValue('queued from overview');
  await page.keyboard.press('Enter');
  const titles = (scopeId: string) =>
    page.evaluate(
      async (id) =>
        (await window.irori.agentConversations(id)).map((row) =>
          'title' in row ? `${row.title}${row.queued ? ` (${row.queued} waiting)` : ''}` : '',
        ),
      scopeId,
    );
  await expect
    .poll(async () => (await titles(research.scopeId)).sort())
    .toEqual(['hold', 'queued from overview']);
  await expect(overviewPrompt).toHaveValue('');
  await expect(overviewPrompt).toBeFocused();
  // The card tells of what was sent from it while the earlier run goes on (ADR 106).
  const researchCard = ais.getByRole('group', { name: 'Research agent' });
  await expect(researchCard.locator('.ai-card-line.last')).toHaveAttribute(
    'title',
    'queued from overview',
  );
  await expect(researchCard.getByRole('button', { name: '会話を開く' })).toBeVisible();
  // Its state is that conversation's too, and the earlier run's stands beside it.
  await expect(researchCard.locator('.ai-state')).toHaveText(['完了', '実行中']);
  await page.keyboard.insertText('次の指示');
  await expect(overviewPrompt).toHaveValue('次の指示');
  await overviewPrompt.fill('');
  // An instruction waits behind Research's run, for the side by side view below.
  await page.evaluate(async (scopeId) => {
    const { id } = await window.irori.agentConversation(scopeId, 'codex');
    await window.irori.queueAgentMessage({
      scopeId,
      agent: 'codex',
      conversationId: id!,
      prompt: 'queued behind',
      access: 'default',
    });
  }, research.scopeId);

  // Once its end was seen, the card tells of the run that goes on.
  await researchCard.getByRole('button', { name: '会話を開く' }).click();
  await expect(page.getByRole('complementary', { name: 'Research agent' })).toContainText(
    'queued from overview',
  );
  await page.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(researchCard.locator('.ai-state')).toHaveText('実行中');

  // Side by side: stop Research's run, then resume its queue.
  await page.getByRole('radio', { name: '並列', exact: true }).click();
  const columns = page.getByRole('region', { name: 'vault を並べて表示' });
  const researchColumn = columns.getByRole('region', { name: 'Research', exact: true });
  await expect(researchColumn).toContainText('実行中');
  await expect(researchColumn).toContainText('Research note');
  await expect(researchColumn).toContainText('AGENTS.md');
  await page.screenshot({ path: 'test-results/irori-overview-columns.png' });
  // Product's connection sheet, opened here while Research runs, waits only for
  // Product's runs: its unregistered data can be removed.
  await mkdir(path.join(roots[0], 'contents', 'leftover'), { recursive: true });
  const productColumn = columns.getByRole('region', { name: 'Product', exact: true });
  await productColumn.getByRole('button', { name: 'フォルダを接続', exact: true }).click();
  const connections = page.getByRole('dialog', { name: 'クラウド接続', exact: true });
  await expect(
    connections
      .locator('.stray-card')
      .filter({ hasText: 'leftover' })
      .getByRole('button', { name: 'ゴミ箱に移動', exact: true }),
  ).toBeEnabled();
  await expect(connections.getByRole('status').filter({ hasText: '実行が終わると' })).toHaveCount(
    0,
  );
  await page.keyboard.press('Escape');
  await expect(connections).toHaveCount(0);
  await rm(path.join(roots[0], 'contents', 'leftover'), { recursive: true });
  await researchColumn.getByRole('button', { name: '停止', exact: true }).click();
  await expect(researchColumn.getByRole('button', { name: '送信を再開' })).toBeVisible();
  // A stopped run leaves its queue for the person, not sent on its own.
  expect((await conversation(research.scopeId)).queued.length).toBe(1);
  await researchColumn.getByRole('button', { name: '送信を再開', exact: true }).click();
  await expect
    .poll(async () => {
      const value = await conversation(research.scopeId);
      return [value.queued.length, !!value.activeRunId, value.events.at(-1)?.outcome];
    })
    .toEqual([0, false, 'completed']);
  expect(await turns(research.scopeId)).toEqual(['hold', 'queued behind']);

  // A brain with nothing running takes an instruction from the Overview at once.
  await page.getByRole('radio', { name: 'マッピング', exact: true }).click();
  await ais.getByRole('radio', { name: 'Product', exact: true }).check();
  await ais.getByLabel('Product agent への指示').fill('from overview');
  await ais.getByRole('button', { name: '送信', exact: true }).click();
  await expect.poll(() => turns(product.scopeId)).toEqual(['from overview']);
  await expect.poll(async () => !!(await conversation(product.scopeId)).activeRunId).toBe(false);
  expect((await titles(product.scopeId)).sort()).toEqual(['dialog', 'from overview']);

  // Opening a note from a column shows that brain with the note.
  await page.getByRole('radio', { name: '並列', exact: true }).click();
  await researchColumn.getByRole('button', { name: 'Research note', exact: true }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');
  await expect(page.locator('.ProseMirror')).toContainText('Research');
  await expect(rail.getByRole('button', { name: /^Research・AI/ })).toHaveAttribute(
    'aria-current',
    'true',
  );
  // The panel shows Research's finished conversation, not a stale queue.
  await expect(page.getByLabel('送信待ち', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ワークスペースを選択' })).toBeEnabled();

  // And back to the map, then into a brain from it.
  // The Overview comes back as it was left: side by side.
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(columns).toBeVisible();
  await page.getByRole('radio', { name: 'マッピング', exact: true }).click();
  await map.getByRole('button', { name: 'Product を開く' }).click();
  // The Overview zooms away around the brain while the brain settles in.
  await expect(page.locator('.lanes.level-enter')).toHaveCount(1);
  await expect(page.locator('.brain-names strong')).toHaveText('Product');
  await expect(map).toHaveCount(0);
  await expect(page.locator('.lanes.level-enter')).toHaveCount(0);
  // Asked for less motion, the levels change at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(map).toBeVisible();
  expect(await page.locator('.lanes.level-exit, .overview.level-return').count()).toBe(0);
  await map.getByRole('button', { name: 'Product を開く' }).click();
  expect(await page.locator('.overview.level-leave, .lanes.level-enter').count()).toBe(0);
  await expect(map).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // A result found from irori mode is read there, beside the agents (ADR 068).
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await page.getByRole('button', { name: /^vault を検索/ }).click();
  const palette = page.getByRole('dialog', { name: 'KB内を検索' });
  await palette.getByLabel('本文を検索', { exact: true }).fill('lantern');
  await palette.getByRole('button', { name: '検索', exact: true }).click();
  const found = palette.getByRole('group', { name: 'Research', exact: true });
  await expect(found).toContainText('Research note');
  await expect(palette.getByRole('group', { name: 'Product', exact: true })).toContainText(
    'Product note',
  );
  await found.getByRole('option').first().click();
  await expect(palette).toHaveCount(0);
  await expect(map).toHaveCount(0);
  const views = page.getByRole('radiogroup', { name: 'irori mode の表示' });
  await expect(views.getByRole('radio', { name: 'ファイル', exact: true })).toBeChecked();
  const reading = page.getByRole('region', { name: 'ファイル', exact: true });
  await expect(reading.locator('.ProseMirror')).toContainText('lantern');
  await expect(reading.locator('.crumbs')).toContainText('Research note');
  await expect(reading.locator('[contenteditable="true"]')).toHaveCount(0);
  // The agents stay beside it, and the vault's trees mark the file.
  await expect(page.locator('.overview-ai-pane')).toBeVisible();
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
  await expect(failed).toContainText('Path alias crosses a space boundary');
  await failed.getByRole('button', { name: '閉じる', exact: true }).click();
  // Another vault's trees, and a file chosen in them.
  await page.getByRole('button', { name: '表示中の vault: Research' }).click();
  await page.getByRole('menuitem', { name: 'Product' }).click();
  const productFiles = page.getByRole('region', { name: 'Product のファイル' });
  await productFiles.locator('[data-entry="Knowledge_Base/Product note.md"]').click();
  await expect(reading.locator('.crumbs')).toContainText('Product note');
  await page.screenshot({ path: 'test-results/irori-overview-files.png' });
  // The view is kept while irori mode is left and comes back.
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.overview')).toHaveCount(0);
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(reading.locator('.crumbs')).toContainText('Product note');
  // Closing the file leaves the trees; editing opens it in its vault.
  await reading.getByRole('button', { name: 'ファイルを閉じる' }).click();
  await expect(reading.locator('.vault-files-empty')).toBeVisible();
  await productFiles.locator('[data-entry="Knowledge_Base/Product note.md"]').click();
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

  // A long vault name gives way to an ellipsis in irori mode: on the map (#918), at the
  // head of its column (#972), and in the files view's vault picker (#980).
  await rail.getByRole('button', { name: 'ワークスペースを選択' }).click();
  await page.locator('.workspace-card').filter({ hasText: 'Long' }).click();
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  const cut = (box: Element) => box.scrollWidth > box.clientWidth;
  await page.getByRole('radio', { name: 'マッピング', exact: true }).click();
  const nodes = map.locator('.map-node');
  await expect(nodes).toHaveCount(3);
  const longNode = map.getByRole('button', { name: `${longName} を開く` });
  await expect(longNode.locator('strong')).toHaveAttribute('title', longName);
  expect(await longNode.locator('strong').evaluate(cut)).toBe(true);
  // No name on the map runs into another's.
  const names = await nodes.locator('strong').evaluateAll((items) =>
    items.map((item) => {
      const box = item.getBoundingClientRect();
      return [box.left, box.right];
    }),
  );
  for (const [index, [, right]] of names.slice(0, -1).entries())
    expect(right).toBeLessThanOrEqual(names[index + 1][0]);
  await page.screenshot({ path: 'test-results/irori-overview-long-map.png' });
  await page.getByRole('radio', { name: '並列', exact: true }).click();
  const longColumn = columns.getByRole('region', { name: longName, exact: true });
  const columnWidth = (await longColumn.boundingBox())!.width;
  expect(await longColumn.locator('.column-brain strong').evaluate(cut)).toBe(true);
  for (const part of ['.column-head', '.column-cell'])
    for (const box of await longColumn.locator(part).all())
      expect((await box.boundingBox())!.width).toBeLessThanOrEqual(columnWidth + 1);
  await expect(longColumn.locator('.ai-card')).toContainText('待機');
  const connect = longColumn.getByRole('button', { name: 'フォルダを接続' });
  await expect(connect).toBeVisible();
  expect((await connect.boundingBox())!.width).toBeLessThanOrEqual(columnWidth);
  await page.screenshot({ path: 'test-results/irori-overview-long-columns.png' });
  await page.getByRole('radio', { name: 'ファイル', exact: true }).click();
  const picker = page.locator('.vault-files-tree .brain-home-link');
  if ((await picker.getAttribute('aria-label'))?.includes(longName)) {
    await picker.click();
    await page.getByRole('menuitem', { name: 'Product' }).click();
  }
  await picker.click();
  const menu = page.locator('.vault-picker');
  await expect(menu.getByRole('menuitem', { name: longName })).toBeVisible();
  const menuWidth = (await menu.boundingBox())!.width;
  expect(menuWidth).toBeLessThanOrEqual(Math.max(320, (await picker.boundingBox())!.width) + 1);
  await page.screenshot({ path: 'test-results/irori-overview-long-picker.png' });
  await page.keyboard.press('Escape');

  // The card follows the run begun last, not what was sent from here before it nor the
  // conversation the vault has on show: 停止 and 会話を開く are that run's.
  await rail.getByRole('button', { name: /^Product/ }).click();
  const productAgents = page
    .locator('.focused-lane .lane-header')
    .getByRole('button', { name: 'エージェント', exact: true });
  if ((await productAgents.getAttribute('aria-pressed')) === 'false') await productAgents.click();
  const productPanel = page.getByRole('complementary', { name: 'Product agent', exact: true });
  await productPanel.getByLabel('エージェントへの指示').fill('hold');
  await productPanel.getByRole('button', { name: '送信', exact: true }).click();
  await expect.poll(async () => !!(await conversation(product.scopeId)).activeRunId).toBe(true);
  await productPanel.getByRole('button', { name: '新しい会話', exact: true }).click();
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await page.getByRole('radio', { name: 'vault agent', exact: true }).click();
  await ais.getByRole('radio', { name: 'Product', exact: true }).check();
  await expect(productAi).toContainText('実行中');
  await expect(ais.getByRole('button', { name: '送信', exact: true })).toBeVisible();
  await productAi.getByRole('button', { name: '停止', exact: true }).click();
  await expect.poll(async () => !!(await conversation(product.scopeId)).activeRunId).toBe(false);
  await expect(productAi.locator('.ai-state').first()).toContainText('中断');
  await productAi.getByRole('button', { name: '会話を開く', exact: true }).click();
  await expect(productPanel.getByRole('tab', { selected: true })).toHaveAttribute(
    'title',
    /^dialog/,
  );

  // What a stop left waiting is not irori mode's composer's to send: its send begins a new
  // conversation (ADR 106), and the card shows what waits, with the access it was given.
  /** The last requests Product's CLI got, each with the access its run had. */
  const ran = async (count: number) => {
    const file = await readFile(path.join(roots[0], 'fixture-requests.jsonl'), 'utf8');
    const got: string[] = [];
    let access = '';
    for (const line of file.trim().split('\n')) {
      const { method, params, type, message } = JSON.parse(line);
      if (method === 'thread/start' || method === 'thread/resume') access = params.sandbox;
      if (type === 'prompt') got.push(`${access}: ${message.split('\n').at(-1)}`);
    }
    return got.slice(-count);
  };
  const access = runSettings(productPanel);
  const instruct = async (text: string, button: string) => {
    await productPanel.getByLabel('エージェントへの指示').fill(text);
    await productPanel.getByRole('button', { name: button, exact: true }).click();
  };
  const form = ais.locator('form.overview-composer');
  /** In a new conversation: an instruction in full access held by a stop, standard access since. */
  const hold = async (text: string) => {
    await rail.getByRole('button', { name: /^Product/ }).click();
    await productPanel.getByRole('button', { name: '新しい会話', exact: true }).click();
    await access.choose('フルアクセス');
    await instruct(`hold before ${text}`, '送信');
    await instruct(text, '送信待ちに追加');
    await expect(productPanel.locator('.message-queue')).toContainText('送信待ち 1');
    await productPanel.getByRole('button', { name: '停止', exact: true }).click();
    await expect(productPanel.locator('.message-queue')).toContainText('一時停止中 1');
    await access.choose('標準（必要時に承認）');
    await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
    await expect(productAi).toContainText('一時停止中 1');
    await expect(productAi).toContainText(`${text}フルアクセス`);
    await expect(form.getByRole('group', { name: '送信待ち', exact: true })).toHaveCount(0);
    await expect(form.locator('footer')).toContainText('標準（必要時に承認）');
  };
  await hold('old instruction');
  await page.screenshot({ path: 'test-results/irori-overview-held.png' });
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
  await ais.getByLabel('Product agent への指示').fill('new instruction');
  await form.getByRole('button', { name: '送信', exact: true }).click();
  await expect
    .poll(() => ran(2))
    .toEqual([
      'danger-full-access: hold before old instruction',
      'workspace-write: new instruction',
    ]);
  // The card tells of what was just sent, and what waited before it stands beside its state.
  await expect(productAi.locator('.ai-state')).toHaveText(['完了', '一時停止中 1']);
  await expect(productAi.locator('.ai-card-line.last')).toHaveAttribute('title', 'new instruction');
  await rail.getByRole('button', { name: /^Product/ }).click();
  await productPanel.getByRole('button', { name: '送信待ち 1 を取消', exact: true }).click();
  await expect(productPanel.locator('.message-queue')).toHaveCount(0);
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  // Nor does one run unseen by 送信を再開, on the card, or by any way a column lets its
  // queue go on: each shows it first, and only then runs what is on show.
  const changed = page
    .getByRole('alert')
    .filter({ hasText: '送信待ちの指示が変わりました。' })
    .first();
  await hold('waiting instruction');
  const still = ['danger-full-access: hold before waiting instruction'];
  await outside('unseen by the card');
  await productAi.getByRole('button', { name: '送信を再開', exact: true }).click();
  await expect(changed).toBeVisible();
  await expect(productAi).toContainText('unseen by the cardフルアクセス');
  expect(await ran(1)).toEqual(still);
  await page.locator('.window-error').getByRole('button', { name: '閉じる' }).click();
  await outside('one more');
  await rail.getByRole('button', { name: /^Product/ }).click();
  const columnQueue = productPanel.locator('.message-queue');
  await expect(columnQueue).toContainText('一時停止中 3');
  const closeNotice = () => changed.getByRole('button', { name: '閉じる', exact: true }).click();
  const ways = {
    'the resume': () =>
      columnQueue.getByRole('button', { name: '送信を再開', exact: true }).click(),
    'the send now': () =>
      columnQueue.getByRole('button', { name: '送信待ち 1 を今すぐ送る', exact: true }).click(),
    'the send': () => instruct('column instruction', '送信待ちに追加'),
  };
  for (const [index, [way, act]] of Object.entries(ways).entries()) {
    await outside(`unseen by ${way}`);
    await act();
    await expect(changed).toBeVisible();
    await expect(columnQueue).toContainText(`一時停止中 ${index + 4}`);
    await expect(columnQueue).toContainText(`unseen by ${way}`);
    expect(await ran(1)).toEqual(still);
    await closeNotice();
  }
  // Six leave the conversation its room: they scroll, their state and the resume in view.
  expect(
    await columnQueue.evaluate((queue) => {
      const list = queue.querySelector('.message-queue-list')!;
      return [queue.clientHeight <= innerHeight * 0.3, list.scrollHeight > list.clientHeight];
    }),
  ).toEqual([true, true]);
  // They fade while more are below, in their own column alone: not over irori mode, which hides it.
  const fade = () =>
    page
      .locator('.agent-panel .message-queue-list')
      .evaluate((list) => getComputedStyle(list, '::after').visibility);
  await expect.poll(fade).toBe('visible');
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect.poll(fade).toBe('hidden');
  await rail.getByRole('button', { name: /^Product/ }).click();
  await expect.poll(fade).toBe('visible');
  await columnQueue.locator('.message-queue-list').evaluate((list) => (list.scrollTop = 1e4));
  await expect(columnQueue.getByText('一時停止中 6')).toBeInViewport({ ratio: 1 });
  await expect(columnQueue.getByRole('button', { name: '送信を再開' })).toBeInViewport({
    ratio: 1,
  });
  // The refused words stay in the box, and sent again they run after all that is on show.
  await expect(productPanel.getByLabel('エージェントへの指示')).toHaveValue('column instruction');
  await productPanel.getByRole('button', { name: '送信待ちに追加', exact: true }).click();
  await expect
    .poll(() => ran(7))
    .toEqual([
      'danger-full-access: waiting instruction',
      'danger-full-access: unseen by the card',
      'danger-full-access: one more',
      ...Object.keys(ways).map((way) => `danger-full-access: unseen by ${way}`),
      'workspace-write: column instruction',
    ]);
  await expect(columnQueue).toHaveCount(0);

  // Asked again after a failure, the card stays with the new conversation: its state, its
  // words and its button are that one's.
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  const ask = async (text: string, state: string) => {
    await ais.getByLabel('Product agent への指示').fill(text);
    await form.getByRole('button', { name: '送信', exact: true }).click();
    await expect(productAi.locator('.ai-card-line.last')).toHaveAttribute('title', text);
    await expect(productAi.locator('.ai-state').first()).toHaveText(state);
  };
  await ask('please fail', '失敗');
  await ask('asked again', '完了');
  await page.waitForTimeout(1500);
  await expect(productAi.locator('.ai-state').first()).toHaveText('完了');
  await expect(productAi.locator('.ai-card-line.last')).toHaveAttribute('title', 'asked again');
  await productAi.getByRole('button', { name: '会話を開く', exact: true }).click();
  await expect(productPanel.locator('.message.user')).toHaveText(/asked again/);

  // Pointed at, the workspace opened last keeps its arrow readable.
  await rail.getByRole('button', { name: 'ワークスペースを選択' }).click();
  const lastOpened = page.locator('.start-workspace[data-last]');
  const arrow = () =>
    lastOpened.locator('.start-open').evaluate((mark) => {
      const { color, backgroundColor } = getComputedStyle(mark);
      return { color, backgroundColor };
    });
  const resting = await arrow();
  expect(resting.color).not.toBe(resting.backgroundColor);
  await lastOpened.locator('.workspace-card').hover();
  await page.waitForTimeout(300);
  expect(await arrow()).toEqual(resting);
  expect(errors).toEqual([]);
  console.log(
    'Overview UI passed: two brains running at once, switching during a run, a request answered after a switch and from the Overview, a background queue, stop/resume, sending and queueing from the Overview, map and columns, all-brains search read in the irori mode files view, its trees and editing in the vault. Protocol fixture only.',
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
  await app.close();
  await rm(base, { recursive: true, force: true });
}
