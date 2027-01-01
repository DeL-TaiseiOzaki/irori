import { _electron as electron, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { SettingsService } from '../src/host/settings';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { YourAiService } from '../src/host/you';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

// Several windows over one irori (ADR 051): each has its own tabs, what one has
// open the others leave alone, and closing one leaves the rest running. A tab
// dragged out of its window opens in a window of its own (ADR 063), or joins the
// tabs of another window it is let go on (ADR 064); along its strip it is reordered
// (ADR 065). Closing one window, or all of them, saves what was typed there and asks before
// it stops what runs (ADR 051 D4, D5). `codex` is a protocol fixture; no model runs.
const base = await mkdtemp(path.join(tmpdir(), 'irori windows UI 日本語 '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const settings = new SettingsService(files.dataDir);
await settings.save({ vaultAgent: true, windowItems: { version: false, branch: false } });
const kb = path.join(base, 'KB one');
const other = path.join(base, 'KB two');
await mkdir(kb);
await mkdir(other);
await writeFile(path.join(kb, 'alpha.md'), 'First query [next](beta.md)\n');
await writeFile(path.join(kb, 'beta.md'), 'Second query [back](alpha.md)\n');
const memos = { 一つ目のKB: path.join(kb, 'memo.md'), 二つ目のKB: path.join(other, 'memo.md') };
for (const memo of Object.values(memos)) await writeFile(memo, 'Saved.\n');
const first = await files.register(kb, '一つ目のKB', 'personal');
const second = await files.register(other, '二つ目のKB', 'personal');
// A third vault, whose workspace has the second one too, and in it a routine that goes on
// until it is stopped, or this smoke ends.
const alone = path.join(base, 'KB three');
const routineGoesOn = path.join(base, 'routine goes on');
const waiting = path.join(alone, '.irori', 'routines', 'wait');
await mkdir(waiting, { recursive: true });
await writeFile(path.join(waiting, 'routine.yaml'), 'name: Wait\nsteps:\n  - run: wait.sh\n');
await writeFile(
  path.join(waiting, 'wait.sh'),
  `#!/bin/sh\nwhile [ ! -e '${routineGoesOn}' ]; do sleep 0.05; done\n`,
  { mode: 0o755 },
);
const third = await files.register(alone, '三つ目のKB', 'personal');
const workspaces = new WorkspaceService(files);
const firstProfile = await workspaces.save('最初の作業', [first.scopeId]);
const secondProfile = await workspaces.save('次の作業', [second.scopeId]);
const bothProfile = await workspaces.save('両方の作業', [third.scopeId, second.scopeId]);
await chooseJapanese(files.dataDir);
const home = path.join(base, 'home');
await mkdir(home);
const you = new YourAiService(files.dataDir, home);
const fallback = (await you.load()).root;
const agentFolder = async (workspace: string, name: string) => {
  const folder = path.join(base, name);
  await mkdir(folder);
  await writeFile(path.join(folder, 'AGENTS.md'), name);
  return (await you.choose(workspace, folder, [kb, other])).path;
};
const agentA = await agentFolder(firstProfile.id, 'agent A');
const agentB = await agentFolder(secondProfile.id, 'agent B');
const env = { ...process.env, HOME: home, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
// The installed Git, whose commit begins and then waits until it is let go.
const bin = path.join(base, 'bin');
await mkdir(bin);
const commitBegun = path.join(base, 'commit begun');
const commitGoesOn = path.join(base, 'commit goes on');
await writeFile(
  path.join(bin, 'git'),
  `#!/bin/sh
PATH='${env.PATH}'
case " $* " in *' commit --file=- '*)
  : > '${commitBegun}'
  while [ ! -e '${commitGoesOn}' ]; do sleep 0.05; done
esac
exec git "$@"
`,
  { mode: 0o755 },
);
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
  { mode: 0o755 },
);
const answerGoesOn = path.join(base, 'answer goes on');
env.PATH = [bin, env.PATH].join(path.delimiter);
const app = await electron.launch({
  args: [
    ...(process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
    ...holdingRequests,
    '.',
  ],
  env,
});
const requests = windowRequests(() => app);
const errors: string[] = [];
let left = false;
const windowCount = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const widen = async (where: Page) =>
  (await app.browserWindow(where)).evaluate((window) => window.setContentSize(1440, 960));
const closeWindow = async (where: Page) =>
  (await app.browserWindow(where)).evaluate((window) => window.close());
/** From now on irori's questions get this answer, and are kept. */
const answer = (response: number) =>
  app.evaluate(({ BrowserWindow, dialog }, response) => {
    const state = globalThis as unknown as { questions: string[]; windowsAsked: number[] };
    state.questions = [];
    state.windowsAsked = [];
    dialog.showMessageBox = (async (_window: unknown, options: { message: string }) => {
      state.questions.push(options.message);
      state.windowsAsked.push(BrowserWindow.getAllWindows().length);
      return { response, checkboxChecked: false };
    }) as never;
  }, response);
const questions = () =>
  app.evaluate(() => (globalThis as unknown as { questions: string[] }).questions);
/** How many windows were open at each question. */
const windowsAsked = () =>
  app.evaluate(() => (globalThis as unknown as { windowsAsked: number[] }).windowsAsked);
const askToQuit = () => app.evaluate(({ app }) => app.quit());
const quitQuestion = '実行中のエージェント・ルーティン・ターミナルを停止して閉じますか？';
/** An agent's run in a vault, started from one window. */
const start = (where: Page, scopeId: string, prompt = 'hold') =>
  where.evaluate((run) => window.irori.start({ ...run, agent: 'codex' }), { scopeId, prompt });
const conversation = (where: Page, scopeId: string) =>
  where.evaluate((id) => window.irori.agentConversation(id, 'codex'), scopeId);
const works = async (where: Page, scopeId: string) =>
  !!(await conversation(where, scopeId)).activeRunId;
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: '最初の作業' }).click();
  const terminalButton = page.getByRole('button', { name: '一つ目のKB のターミナル', exact: true });
  await terminalButton.click();
  const panel = page.getByRole('region', { name: '一つ目のKB のターミナル' });
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');

  // File > New Window opens a second window at the start screen.
  const [next] = await Promise.all([
    app.waitForEvent('window'),
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('new-window')!.click()),
  ]);
  next.on('pageerror', (error) => errors.push(String(error)));
  await expect(next.getByRole('heading', { name: 'ワークスペースを選択' })).toBeVisible();
  expect(await windowCount()).toBe(2);
  // The workspace open in the first window cannot be removed from the second, and says why.
  const inUse = next.getByRole('button', { name: '最初の作業 の登録を削除' });
  await expect(inUse).toBeDisabled();
  await expect(inUse).toHaveAttribute('title', 'タブで開いている間は削除できません');
  await expect(next.getByRole('button', { name: '次の作業 の登録を削除' })).toBeEnabled();
  // Both windows opened with explicit false values. A different choice in
  // the second must keep the first window's change, even with both sheets open.
  const setting = (where: typeof page, label: string) =>
    where.locator('.settings-sheet').getByRole('switch', { name: label, exact: true });
  for (const where of [page, next]) {
    await where.getByRole('button', { name: /^設定/ }).click();
    await where
      .getByRole('navigation', { name: '設定の項目' })
      .getByRole('button', { name: '画面に出すもの' })
      .click();
    await expect(setting(where, 'バージョン')).not.toBeChecked();
  }
  await setting(page, 'バージョン').check();
  await expect(setting(next, 'バージョン')).toBeChecked();
  await setting(next, 'ブランチ').check();
  await expect(setting(page, 'ブランチ')).toBeChecked();
  await expect
    .poll(async () => (await settings.read()).windowItems)
    .toEqual({ branch: true, version: true });
  for (const where of [next, page]) await where.keyboard.press('Escape');
  // The title bar's menu button opens irori's menu under it, in its own window: outside a
  // Mac there is no other way to it (ADR 054 D4). The native menu is recorded, not shown.
  if (process.platform !== 'darwin') {
    await app.evaluate(({ Menu }) => {
      const { popup } = Menu.prototype;
      Object.assign(globalThis, { menusShown: [] });
      Menu.prototype.popup = function (this: Electron.Menu, options) {
        (globalThis as unknown as { menusShown: unknown[] }).menusShown.push({
          irori: this === Menu.getApplicationMenu(),
          window: (options?.window as Electron.BrowserWindow | undefined)?.id,
          x: options?.x,
          y: options?.y,
        });
        Menu.prototype.popup = popup;
      };
    });
    const button = next.getByRole('button', { name: 'メニュー', exact: true });
    const under = (await button.boundingBox())!;
    await button.click();
    await expect
      .poll(() =>
        app.evaluate(() => (globalThis as unknown as { menusShown: unknown[] }).menusShown),
      )
      .toEqual([
        {
          irori: true,
          window: await (await app.browserWindow(next)).evaluate((window) => window.id),
          x: Math.round(under.x),
          y: Math.round(under.y + under.height + 4),
        },
      ]);
  }

  await next.locator('.workspace-card').filter({ hasText: '最初の作業' }).click();
  const nextTabs = next.getByRole('navigation', { name: 'ワークスペース' });
  await expect(nextTabs).toContainText('最初の作業');
  // Two windows on one instruction: what either has typed is in the other's box, which
  // writes on from it instead of being refused (#877).
  const instruction = (where: Page) => where.getByLabel('エージェントへの指示');
  await widen(next);
  for (const where of [page, next]) {
    await where.getByRole('button', { name: 'エージェント', exact: true }).click();
    await expect(instruction(where)).toBeVisible();
  }
  await instruction(page).fill('From the first');
  await expect(instruction(next)).toHaveValue('From the first');
  await instruction(next).press('End');
  await next.keyboard.insertText(', and the second');
  await expect(instruction(page)).toHaveValue('From the first, and the second');
  await instruction(page).fill('');
  await expect(instruction(next)).toHaveValue('');
  // A column moved in one window moves in the other, and goes back there too (ADR 102 D4).
  const agentFirst = (where: Page) =>
    where.evaluate(() => {
      const [agent, note] = ['main', 'page'].map(
        (column) =>
          document.querySelector(`.islands > [data-column="${column}"]`)!.getBoundingClientRect()
            .left,
      );
      return agent < note;
    });
  const moveColumn = async (where: Page, move: string) => {
    await where.getByRole('button', { name: 'ページの列を動かす', exact: true }).focus();
    await where.keyboard.press('Enter');
    await where.getByRole('menuitem', { name: move, exact: true }).click();
  };
  const both = () => Promise.all([page, next].map(agentFirst));
  await expect.poll(both).toEqual([false, false]);
  await moveColumn(page, '右へ移動');
  await expect.poll(both).toEqual([true, true]);
  await moveColumn(next, '列の並びを元に戻す');
  await expect.poll(both).toEqual([false, false]);
  for (const where of [page, next]) {
    await where.getByRole('button', { name: 'エージェント', exact: true }).click();
    await expect(instruction(where)).toHaveCount(0);
  }
  // Each window can search and refresh its backlinks in the same vault (#508). One round is
  // over in a few milliseconds: many in a row make the two windows' searches overlap.
  const rounds = 40;
  const find = (where: typeof page, query: string, target: string) =>
    where.evaluate(
      async ({ id, query, target, rounds }) => {
        const answers = new Set<string>();
        for (let round = 0; round < rounds; round++) {
          const results = await Promise.all([
            window.irori.search(id, query),
            window.irori.backlinks(id, target),
          ]);
          answers.add(results.map((result) => result.hits.map((hit) => hit.path)).join(' < '));
        }
        return [...answers];
      },
      { id: firstProfile.scopeIds[0], query, target, rounds },
    );
  expect(
    await Promise.all([
      find(page, 'First query', 'alpha.md'),
      find(next, 'Second query', 'beta.md'),
    ]),
  ).toEqual([['alpha.md < beta.md'], ['beta.md < alpha.md']]);

  // A changed folder for the same workspace reaches an already open settings page.
  await next.getByRole('button', { name: /^設定/ }).click();
  await next
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: 'irori agent', exact: true })
    .click();
  const folder = next.locator('.settings-sheet .agent-folder-path');
  const setup = next
    .locator('.settings-sheet')
    .getByRole('button', { name: '用意する', exact: true });
  await expect(folder).toHaveText(agentA);
  const choose = (target: string | null) =>
    page.evaluate(({ id, target }) => window.irori.setIroriAgentFolder(id, target), {
      id: firstProfile.id,
      target,
    });
  await choose(null);
  await expect(folder).toHaveText(fallback);
  await expect(setup).toBeVisible();
  await choose(agentA);
  await expect(folder).toHaveText(agentA);
  await expect(setup).toHaveCount(0);
  await next.keyboard.press('Escape');
  await next.getByRole('button', { name: 'ワークスペースを選択', exact: true }).click();
  await next.locator('.workspace-card').filter({ hasText: '次の作業' }).click();
  await expect(nextTabs).toContainText('次の作業');
  // The host knows which workspace each window is in.
  const agentOf = (where: typeof page) =>
    where.evaluate(async () => (await window.irori.yourAi()).root);
  await expect.poll(() => Promise.all([agentOf(page), agentOf(next)])).toEqual([agentA, agentB]);
  // The same irori agent id resolves against the requesting window. Both
  // terminals start through the host's serial queue while window B is in front.
  const inspect = (where: typeof page) =>
    where.evaluate(async () => {
      const api = window.irori;
      const { id } = await api.yourAi();
      const file = await api.yourAiRead('AGENTS.md');
      const schema = await api.readSchemaFile(id, 'AGENTS.md');
      const session = await api.openTerminal(id, (await api.terminalShells())[0].id, 80, 24);
      await api.closeTerminal(session.id);
      return { file: file.text, schema: schema.text, cwd: session.cwd };
    });
  expect(await Promise.all([inspect(page), inspect(next)])).toEqual([
    { file: 'agent A', schema: 'agent A', cwd: agentA },
    { file: 'agent B', schema: 'agent B', cwd: agentB },
  ]);
  await page.evaluate(async () => {
    const api = window.irori;
    const { id } = await api.yourAi();
    const { hash } = await api.readSchemaFile(id, 'AGENTS.md');
    await api.writeSchemaFile(id, 'AGENTS.md', 'updated A', hash);
  });
  expect(await readFile(path.join(agentA, 'AGENTS.md'), 'utf8')).toBe('updated A');
  expect(await readFile(path.join(agentB, 'AGENTS.md'), 'utf8')).toBe('agent B');
  // Each window keeps its own tabs.
  await expect(page.getByRole('navigation', { name: 'ワークスペース' })).not.toContainText(
    '次の作業',
  );
  // A workspace saved in one window renames its tab in the other as well (#891).
  const rename = (name: string) =>
    page.evaluate(
      ({ name, profile }) => window.irori.saveWorkspace(name, profile.scopeIds, profile.id),
      { name, profile: firstProfile },
    );
  await rename('最初の作業（改）');
  await expect(nextTabs).toContainText('最初の作業（改）');
  await rename('最初の作業');
  await expect(nextTabs).not.toContainText('最初の作業（改）');
  await expect(nextTabs).toContainText('最初の作業');

  // Closing the second window, which runs nothing of its own, asks nothing and
  // leaves the first window and its terminal as they were.
  await app.evaluate(({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id);
    windows.at(-1)!.close();
  });
  await expect.poll(windowCount).toBe(1);
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-windows.png' });
  // With the second window gone, its workspace may be removed from the first.
  await panel.getByRole('button', { name: '終了して閉じる' }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'ワークスペースを選択', exact: true }).click();
  await expect(page.getByRole('button', { name: '次の作業 の登録を削除' })).toBeEnabled();

  // A tab dragged below the strip opens in a window of its own (ADR 063), on the vault it
  // showed, and leaves this window once that one shows it. Nothing of it stops.
  await page.locator('.workspace-card').filter({ hasText: '次の作業' }).click();
  const strip = page.getByRole('navigation', { name: 'ワークスペース' });
  const tabOf = (where: typeof strip, name: string) =>
    where.getByRole('button', { name, exact: true });
  await expect(tabOf(strip, '次の作業')).toHaveAttribute('aria-current', 'page');
  const held = (await tabOf(strip, '次の作業').boundingBox())!;
  await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2);
  await page.mouse.down();
  // Along the strip it is not out yet; below it, it says where it goes.
  await page.mouse.move(held.x + held.width / 2 + 30, held.y + held.height / 2 + 4, { steps: 4 });
  await expect(page.locator('.workspace-tab-drag')).toBeVisible();
  await expect(page.locator('.workspace-tab-drag')).not.toContainText('新しいウィンドウで開く');
  await page.mouse.move(held.x + held.width / 2 + 60, held.y + 240, { steps: 8 });
  await expect(page.locator('.workspace-tab-drag')).toContainText('新しいウィンドウで開く');
  const [moved] = await Promise.all([app.waitForEvent('window'), page.mouse.up()]);
  moved.on('pageerror', (error) => errors.push(String(error)));
  const movedStrip = moved.getByRole('navigation', { name: 'ワークスペース' });
  await expect(tabOf(movedStrip, '次の作業')).toHaveAttribute('aria-current', 'page');
  await expect(moved.getByRole('heading', { name: '二つ目のKB' }).first()).toBeVisible();
  await expect(strip).not.toContainText('次の作業');
  await expect(tabOf(strip, '最初の作業')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.workspace-tab-drag')).toHaveCount(0);
  expect(await windowCount()).toBe(2);
  await moved.screenshot({ path: 'test-results/irori-windows-moved.png' });
  // A window's only tab moves only onto another window's tabs (ADR 064): let go
  // anywhere else, it stays and nothing opens.
  const only = (await tabOf(movedStrip, '次の作業').boundingBox())!;
  await moved.mouse.move(only.x + only.width / 2, only.y + only.height / 2);
  await moved.mouse.down();
  await moved.mouse.move(only.x + only.width / 2, only.y + 240, { steps: 8 });
  await expect(moved.locator('.workspace-tab-drag')).toContainText(
    'ほかのウィンドウのタブの上で離す',
  );
  await moved.mouse.up();
  await expect(moved.locator('.workspace-tab-drag')).toHaveCount(0);
  await expect(tabOf(movedStrip, '次の作業')).toBeVisible();
  expect(await windowCount()).toBe(2);

  // Let go on the first window's tabs, it joins them where it was let go, comes on show
  // there, and its emptied window closes. The first window shows where while it is over.
  // The windows are placed so the second overlaps the first below its title bar.
  const overlap = { x: 300, y: 344 };
  const place = async (other: typeof page) => {
    await app.evaluate(({ BrowserWindow }, overlap) => {
      const [first, other] = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id);
      first.setBounds({ x: 0, y: 0, width: 980, height: 680 });
      other.setBounds({ ...overlap, width: 980, height: 680 });
      other.focus();
    }, overlap);
    // Tabs are measured, and points taken from them, once both windows stand there.
    const stands = (where: typeof page) =>
      where.evaluate(() => ({ x: screenX, y: screenY, width: innerWidth }));
    await expect.poll(() => stands(page)).toEqual({ x: 0, y: 0, width: 980 });
    await expect.poll(() => stands(other)).toEqual({ ...overlap, width: 980 });
  };
  await place(moved);
  const firstTab = (await tabOf(strip, '最初の作業').boundingBox())!;
  const held2 = (await tabOf(movedStrip, '次の作業').boundingBox())!;
  await moved.mouse.move(held2.x + held2.width / 2, held2.y + held2.height / 2);
  await moved.mouse.down();
  // The first window's title bar, after its tab, seen from the second window's page.
  const ontoFirst = {
    x: firstTab.x + firstTab.width + 40 - overlap.x,
    y: firstTab.y + 10 - overlap.y,
  };
  await moved.mouse.move(ontoFirst.x, ontoFirst.y, { steps: 10 });
  await expect(strip.locator('.workspace-tab[data-incoming]')).toHaveText('次の作業');
  await page.screenshot({
    path: 'test-results/irori-windows-joining.png',
    clip: { x: 0, y: 0, width: 600, height: 60 },
  });
  await moved.mouse.up();
  await expect.poll(windowCount).toBe(1);
  await expect(strip.locator('.workspace-tab[data-incoming]')).toHaveCount(0);
  await expect(tabOf(strip, '次の作業')).toHaveAttribute('aria-current', 'page');
  expect(await strip.locator('.workspace-tab').allInnerTexts()).toEqual(['最初の作業', '次の作業']);

  // A tab dragged along the strip takes the place it is let go at (ADR 065): a mark shows
  // the gap while it moves, and the tab on show and the windows stay as they were.
  const firstAt = (await tabOf(strip, '最初の作業').boundingBox())!;
  const along = (await tabOf(strip, '次の作業').boundingBox())!;
  await page.mouse.move(along.x + along.width / 2, along.y + along.height / 2);
  await page.mouse.down();
  await page.mouse.move(firstAt.x + 4, along.y + along.height / 2 + 6, { steps: 8 });
  await expect(strip.locator('.workspace-tab-slot')).toBeVisible();
  await expect(page.locator('.workspace-tab-drag')).not.toContainText('新しいウィンドウで開く');
  await page.mouse.up();
  await expect(strip.locator('.workspace-tab-slot')).toHaveCount(0);
  expect(await strip.locator('.workspace-tab').allInnerTexts()).toEqual(['次の作業', '最初の作業']);
  await expect(tabOf(strip, '次の作業')).toHaveAttribute('aria-current', 'page');
  expect(await windowCount()).toBe(1);
  // Escape puts a dragged tab back (#987): letting go past the other tab, or below the
  // strip, then moves nothing and opens no window.
  for (const to of ['along', 'out'] as const) {
    const from = (await tabOf(strip, '次の作業').boundingBox())!;
    const past = (await tabOf(strip, '最初の作業').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      to === 'along' ? past.x + past.width - 4 : from.x + from.width / 2,
      to === 'along' ? from.y + from.height / 2 : from.y + 220,
      { steps: 8 },
    );
    await expect(page.locator('.workspace-tab-drag')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.workspace-tab-drag')).toHaveCount(0);
    await expect(strip.locator('.workspace-tab-slot')).toHaveCount(0);
    await page.mouse.move(past.x + past.width - 2, from.y + from.height / 2 + 2, { steps: 2 });
    await expect(page.locator('.workspace-tab-drag')).toHaveCount(0);
    await page.mouse.up();
    expect(await strip.locator('.workspace-tab').allInnerTexts()).toEqual([
      '次の作業',
      '最初の作業',
    ]);
    await expect(tabOf(strip, '次の作業')).toHaveAttribute('aria-current', 'page');
    expect(await windowCount()).toBe(1);
  }

  // A window at its start screen takes a tab let go on its title bar, and the window it
  // came from keeps its other tab.
  const [empty] = await Promise.all([
    app.waitForEvent('window'),
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('new-window')!.click()),
  ]);
  empty.on('pageerror', (error) => errors.push(String(error)));
  await expect(empty.getByRole('heading', { name: 'ワークスペースを選択' })).toBeVisible();
  await place(empty);
  const secondAt = (await tabOf(strip, '次の作業').boundingBox())!;
  await page.mouse.move(secondAt.x + secondAt.width / 2, secondAt.y + secondAt.height / 2);
  await page.mouse.down();
  // Its title bar where it covers the first window: the window in front is the one joined.
  const bar = (await empty.locator('.titlebar').boundingBox())!;
  await page.mouse.move(overlap.x + bar.x + bar.width / 2, overlap.y + bar.y + bar.height / 2, {
    steps: 10,
  });
  await expect(empty.locator('.workspace-tab[data-incoming]')).toHaveText('次の作業');
  await page.mouse.up();
  const emptyStrip = empty.getByRole('navigation', { name: 'ワークスペース' });
  await expect(tabOf(emptyStrip, '次の作業')).toHaveAttribute('aria-current', 'page');
  await expect(strip).not.toContainText('次の作業');
  await expect(tabOf(strip, '最初の作業')).toHaveAttribute('aria-current', 'page');
  expect(await windowCount()).toBe(2);

  const shell = async (where: Page, vault: string) => {
    await where.evaluate(() => {
      const heard = { id: '', text: '' };
      Object.assign(window, { heard });
      window.irori.onEvent((event) => {
        if (event.type !== 'terminal' || event.event.type !== 'data') return;
        heard.id = event.event.id;
        heard.text += event.event.data;
      });
    });
    await where.getByRole('button', { name: `${vault} のターミナル`, exact: true }).click();
    const drawer = where.getByRole('region', { name: `${vault} のターミナル` });
    // What is typed before the shell has read its start files can be lost.
    await expect(drawer.locator('.xterm-rows')).toHaveText(/[$%#>]\s*$/);
    await drawer.locator('.xterm-helper-textarea').focus();
    await where.keyboard.insertText('echo "shell $$."');
    await where.keyboard.press('Enter');
    await expect.poll(async () => (await shellsHeard(where)).length).toBeGreaterThan(0);
    return Number((await shellsHeard(where)).at(-1));
  };
  /** The process of each shell whose words reached the window. */
  const shellsHeard = (where: Page) =>
    where.evaluate(() =>
      [
        ...(window as unknown as { heard: { text: string } }).heard.text.matchAll(/shell (\d+)\./g),
      ].map(([, id]) => id),
    );
  const running = (shell: number) => {
    try {
      return process.kill(shell, 0);
    } catch {
      return false;
    }
  };
  /** The tab of a workspace, whose name says too when an agent works or waits there. */
  const tabNamed = (where: Page, name: string) =>
    where
      .getByRole('navigation', { name: 'ワークスペース' })
      .getByRole('button', { name: new RegExp(`^${name}(・|$)`) });
  const working = (where: Page, vault: string) =>
    where
      .getByRole('navigation', { name: 'vault' })
      .getByRole('button', { name: `${vault}・AI 実行中`, exact: true });
  const openBoth = async () => {
    await page.getByRole('button', { name: 'ワークスペースを開く' }).click();
    await page.locator('.workspace-card').filter({ hasText: '両方の作業' }).click();
    await expect(tabNamed(page, '両方の作業')).toHaveAttribute('aria-current', 'page');
    // The vault left on show in the other tab is the one shown here, when this one has it.
    const rail = page.getByRole('navigation', { name: 'vault' });
    await rail.getByRole('button', { name: /^三つ目のKB/ }).click();
    await expect(page.getByRole('heading', { name: '三つ目のKB' }).first()).toBeVisible();
  };
  for (const where of [page, empty]) await widen(where);

  // Closing a tab whose agents work asks first, and then stops those of the vaults no other
  // tab has: the vault open in the other window too works on (ADR 037 D4, 051 D3).
  await openBoth();
  await start(page, third.scopeId);
  await start(empty, second.scopeId);
  for (const vault of ['三つ目のKB', '二つ目のKB'])
    await expect(working(page, vault)).toBeVisible();
  await page.getByRole('button', { name: '両方の作業 を閉じる' }).click();
  await page
    .getByRole('dialog', { name: '両方の作業 を閉じる' })
    .getByRole('button', { name: '停止して閉じる', exact: true })
    .click();
  await expect(tabNamed(page, '両方の作業')).toHaveCount(0);
  await expect.poll(() => works(page, third.scopeId)).toBe(false);
  expect(await works(empty, second.scopeId)).toBe(true);
  await empty.evaluate((id) => window.irori.cancel(id), second.scopeId);
  await expect.poll(() => works(empty, second.scopeId)).toBe(false);

  // Moving out the tab on show closes its terminal, so it asks first: going back leaves the
  // shell and the tab (ADR 063 D4).
  await openBoth();
  const leftShell = await shell(page, '三つ目のKB');
  await start(
    page,
    third.scopeId,
    `run: while [ ! -e '${answerGoesOn}' ]; do sleep 0.05; done; echo finished`,
  );
  await expect(working(page, '三つ目のKB')).toBeVisible();
  const moveOut = async () => {
    await tabNamed(page, '両方の作業').click({ button: 'right' });
    await page
      .getByRole('menu', { name: '両方の作業 のタブ' })
      .getByRole('menuitem', { name: '新しいウィンドウに移動', exact: true })
      .click();
  };
  const moving = page.getByRole('dialog', { name: '両方の作業 を別のウィンドウに移す' });
  await moveOut();
  await moving.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(moving).toHaveCount(0);
  await expect(tabNamed(page, '両方の作業')).toHaveAttribute('aria-current', 'page');
  expect(running(leftShell)).toBe(true);
  expect(await windowCount()).toBe(2);
  // Agreed, but the window it goes to closes before it shows the tab: the tab is where it
  // was, with what runs there, and the failure is said (ADR 063 D5).
  await requests.hold('movedTab');
  await moveOut();
  const [unshown] = await Promise.all([
    app.waitForEvent('window'),
    moving.getByRole('button', { name: '閉じて移す', exact: true }).click(),
  ]);
  await requests.waiting(1);
  await expect.poll(() => running(leftShell)).toBe(false);
  await closeWindow(unshown);
  const failed = page
    .locator('.error[role="alert"]')
    .filter({ hasText: '両方の作業 を別のウィンドウで開けませんでした。' });
  await expect(failed).toBeVisible();
  await requests.release();
  expect(await windowCount()).toBe(2);
  await tabNamed(page, '両方の作業').click();
  await expect(tabNamed(page, '両方の作業')).toHaveAttribute('aria-current', 'page');
  await expect(working(page, '三つ目のKB')).toBeVisible();
  await failed.getByRole('button', { name: '閉じる', exact: true }).click();
  // Moved, its agent works on, and is heard in the window the tab is in now (ADR 063 D4).
  const [taken] = await Promise.all([app.waitForEvent('window'), moveOut()]);
  taken.on('pageerror', (error) => errors.push(String(error)));
  await expect(tabNamed(taken, '両方の作業')).toHaveAttribute('aria-current', 'page');
  await expect(tabNamed(page, '両方の作業')).toHaveCount(0);
  await expect(working(taken, '三つ目のKB')).toBeVisible();
  await writeFile(answerGoesOn, '');
  await expect(working(taken, '三つ目のKB')).toHaveCount(0);
  expect((await conversation(taken, third.scopeId)).events.map(({ text }) => text)).toContain(
    'finished\n',
  );
  await closeWindow(taken);
  await expect.poll(windowCount).toBe(2);

  // Quitting asks also when an agent alone or a routine alone runs, and going back leaves it.
  await answer(0);
  await start(page, first.scopeId);
  await expect.poll(() => works(page, first.scopeId)).toBe(true);
  await askToQuit();
  await expect.poll(questions).toEqual([quitQuestion]);
  expect(await works(page, first.scopeId)).toBe(true);
  await page.evaluate((id) => window.irori.cancel(id), first.scopeId);
  await expect.poll(() => works(page, first.scopeId)).toBe(false);
  await answer(0);
  const routine = { owner: third.scopeId, folder: 'wait' };
  await page.evaluate(
    async ({ routine, workspaceId }) => {
      const { digest } = await window.irori.reviewRoutine(routine);
      await window.irori.runRoutine(routine, { workspaceId, digest, agents: {} });
    },
    { routine, workspaceId: bothProfile.id },
  );
  const routineState = () =>
    page.evaluate(async (ref) => (await window.irori.routineRuns(ref))[0]?.state, routine);
  await expect.poll(routineState).toBe('running');
  await askToQuit();
  await expect.poll(questions).toEqual([quitQuestion]);
  expect(await routineState()).toBe('running');
  await page.evaluate((ref) => window.irori.stopRoutine(ref), routine);
  await expect.poll(routineState).not.toBe('running');

  // A terminal's output goes to its own window alone (ADR 051 D6).
  let otherShell = await shell(empty, '二つ目のKB');
  const firstShell = await shell(page, '一つ目のKB');
  await empty.keyboard.press('Enter');
  await empty.keyboard.insertText('echo "shell $$."');
  await empty.keyboard.press('Enter');
  await expect.poll(async () => (await shellsHeard(empty)).length).toBeGreaterThan(1);
  expect(await shellsHeard(empty)).toEqual([String(otherShell), String(otherShell)]);
  // Nor can another window type into it, size it or close it.
  const firstTerminal = await page.evaluate(
    () => (window as unknown as { heard: { id: string } }).heard.id,
  );
  const refused = await empty.evaluate(async (id) => {
    const api = window.irori;
    const answers = [];
    for (const act of [
      () => api.writeTerminal(id, 'exit\r'),
      () => api.resizeTerminal(id, 20, 5),
      () => api.acknowledgeTerminal(id, 1),
      () => api.closeTerminal(id),
    ])
      answers.push(await act().then(() => 'done', String));
    return answers;
  }, firstTerminal);
  for (const said of refused) expect(said).toContain('このウィンドウのターミナルではありません。');
  await page.keyboard.insertText('echo "shell $$."');
  await page.keyboard.press('Enter');
  await expect.poll(() => shellsHeard(page)).toEqual([String(firstShell), String(firstShell)]);

  // A window that loads again beside another leaves nothing of its own running that nobody
  // can reach, and stops nothing of the other's (ADR 051 D7).
  await start(page, first.scopeId);
  await start(empty, second.scopeId);
  for (const [where, vault] of [
    [page, '一つ目のKB'],
    [empty, '二つ目のKB'],
  ] as const)
    await expect(working(where, vault)).toBeVisible();
  await empty.reload();
  await expect.poll(() => running(otherShell)).toBe(false);
  await expect.poll(() => works(empty, second.scopeId)).toBe(false);
  expect(running(firstShell)).toBe(true);
  expect(await works(page, first.scopeId)).toBe(true);
  await page.evaluate((id) => window.irori.cancel(id), first.scopeId);
  await expect.poll(() => works(page, first.scopeId)).toBe(false);
  await empty.locator('.workspace-card').filter({ hasText: '次の作業' }).click();
  otherShell = await shell(empty, '二つ目のKB');

  // Closing one of two windows saves what was typed there, asks once about what it alone
  // runs, and stops only that (ADR 051 D4).
  /**
   * Opens the vault's memo. From here on the window's own timers for a draft (250 ms) and
   * a save (1 s) do not run: what is typed is kept only if irori asks for it on the way out.
   */
  const openMemo = async (where: Page) => {
    // A narrow window folded the tree of what it showed.
    const tree = where.getByRole('button', { name: 'ツリー', exact: true });
    if ((await tree.getAttribute('aria-pressed')) !== 'true') await tree.click();
    await where.locator('.brain-panel').getByRole('button', { name: 'memo', exact: true }).click();
    await expect(where.locator('.ProseMirror')).toContainText('Saved.');
    await where.evaluate(() => {
      const { setTimeout: once, setInterval: repeat } = window;
      window.setTimeout = ((act: () => void, ms = 0) => (ms < 250 ? once(act, ms) : 0)) as never;
      window.setInterval = ((act: () => void, ms = 0) => (ms < 250 ? repeat(act, ms) : 0)) as never;
    });
  };
  const type = async (where: Page, words: string) => {
    await where.locator('.ProseMirror p').last().click();
    await where.keyboard.press('End');
    await where.keyboard.insertText(words);
    await expect(where.locator('.ProseMirror')).toContainText(words.trim());
  };
  const memo = (vault: keyof typeof memos) => readFile(memos[vault], 'utf8');
  const closeQuestion =
    'このウィンドウだけで開いているエージェント・ターミナルを停止して閉じますか？';
  await openMemo(empty);
  await type(empty, ' Typed.');
  expect(await memo('二つ目のKB')).toBe('Saved.\n');
  await answer(0);
  await closeWindow(empty);
  await expect.poll(questions).toEqual([closeQuestion]);
  expect(await memo('二つ目のKB')).toBe('Saved. Typed.\n');
  // Going back leaves the window, its words and its shell.
  await type(empty, ' More.');
  expect(running(otherShell)).toBe(true);
  await answer(1);
  await closeWindow(empty);
  await expect.poll(windowCount).toBe(1);
  expect(await questions()).toEqual([closeQuestion]);
  expect(await memo('二つ目のKB')).toBe('Saved. Typed. More.\n');
  await expect.poll(() => running(otherShell)).toBe(false);
  expect(running(firstShell)).toBe(true);
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');

  // Two windows on a vault whose agent works, told to close at once as the taskbar's "Close all
  // windows" does: one closes, and the last is asked as the last. Going back leaves it, with
  // the agent (ADR 051 D5).
  const [beside] = await Promise.all([
    app.waitForEvent('window'),
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('new-window')!.click()),
  ]);
  beside.on('pageerror', (error) => errors.push(String(error)));
  await widen(beside);
  await beside.locator('.workspace-card').filter({ hasText: '最初の作業' }).click();
  await start(page, first.scopeId);
  for (const where of [page, beside]) await expect(working(where, '一つ目のKB')).toBeVisible();
  await answer(0);
  await app.evaluate(
    ({ BrowserWindow }, [first, last]) => {
      for (const id of [first, last]) BrowserWindow.fromId(id)!.close();
    },
    await Promise.all(
      [beside, page].map(async (where) =>
        (await app.browserWindow(where)).evaluate((window) => window.id),
      ),
    ),
  );
  await expect.poll(questions).toEqual([quitQuestion]);
  expect(await windowsAsked()).toEqual([1]);
  expect(await windowCount()).toBe(1);
  expect(await works(page, first.scopeId)).toBe(true);
  expect(running(firstShell)).toBe(true);
  await page.evaluate((id) => window.irori.cancel(id), first.scopeId);
  await expect.poll(() => works(page, first.scopeId)).toBe(false);

  // Quitting is refused while Git works. After that it saves what was typed in every window
  // and asks once (ADR 051 D5).
  const [last] = await Promise.all([
    app.waitForEvent('window'),
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('new-window')!.click()),
  ]);
  last.on('pageerror', (error) => errors.push(String(error)));
  await widen(last);
  await last.locator('.workspace-card').filter({ hasText: '次の作業' }).click();
  await openMemo(last);
  await type(last, ' Last.');
  await openMemo(page);
  await type(page, ' Typed.');
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: kb, encoding: 'utf8', env: { ...process.env, HOME: home } });
  git('init', '--quiet');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('add', 'alpha.md');
  const commit = page.evaluate(async (id) => {
    const { version } = await window.irori.gitStatus(id);
    await window.irori.gitCommit(id, 'Kept whole', version);
  }, firstProfile.scopeIds[0]);
  await expect
    .poll(() =>
      access(commitBegun).then(
        () => true,
        () => false,
      ),
    )
    .toBe(true);
  await answer(1);
  await askToQuit();
  await expect.poll(questions).toEqual(['Git 操作の完了後にウィンドウを閉じてください。']);
  await writeFile(commitGoesOn, '');
  await commit;
  expect(git('log', '--format=%s')).toBe('Kept whole\n');
  expect(await windowCount()).toBe(2);
  await answer(0);
  await askToQuit();
  await expect.poll(questions).toEqual([quitQuestion]);
  expect(await memo('一つ目のKB')).toBe('Saved. Typed.\n');
  expect(await memo('二つ目のKB')).toBe('Saved. Typed. More. Last.\n');
  // Going back leaves both windows and what runs.
  await type(page, ' At the end.');
  await type(last, ' At the end.');
  expect(running(firstShell)).toBe(true);
  expect(await windowCount()).toBe(2);
  expect(errors).toEqual([]);
  // A setting chosen just before is still being written, on a disk that takes three seconds.
  await app.evaluate(() => {
    const fs = process.getBuiltinModule('node:fs');
    const { rename } = fs;
    fs.rename = ((from: string, to: string, done: (error: Error | null) => void) => {
      if (!to.endsWith('device-settings.json')) return rename(from, to, done);
      (globalThis as { settingsWriting?: boolean }).settingsWriting = true;
      setTimeout(() => rename(from, to, done), 3000);
    }) as typeof fs.rename;
  });
  await page.evaluate(() => void window.irori.saveDeviceSettings({ theme: 'dark' }));
  await expect
    .poll(() => app.evaluate(() => (globalThis as { settingsWriting?: boolean }).settingsWriting))
    .toBe(true);
  expect((await settings.read()).theme).toBe('system');
  await answer(1);
  await quit(app);
  left = true;
  expect((await settings.read()).theme).toBe('dark');
  expect(await memo('一つ目のKB')).toBe('Saved. Typed. At the end.\n');
  expect(await memo('二つ目のKB')).toBe('Saved. Typed. More. Last. At the end.\n');
  await expect.poll(() => running(firstShell)).toBe(false);
  console.log(
    'Windows UI passed: new window from the menu, separate tabs, protection of what another window has open, terminal kept when another window closes, a tab dragged out to a window of its own, dropped on the tabs of another window to join them, and reordered along its strip; a tab closed or moved out, a window loaded again and a quit, each with agents, a routine or a terminal at work; one instruction typed in two windows; a terminal heard and driven by its own window alone; closing a window and quitting save what was typed and ask before stopping what runs, windows told to close at once ask it of the last one, quitting keeps a setting still being written, and it is refused while Git works. No model inference.',
  );
} finally {
  if (!left) {
    // A commit still held would keep irori from quitting; an agent's command or a routine
    // that outlives irori would keep this smoke from ending.
    for (const held of [commitGoesOn, answerGoesOn, routineGoesOn]) await writeFile(held, '');
    await quit(app);
  }
  await rm(base, { recursive: true, force: true });
}
