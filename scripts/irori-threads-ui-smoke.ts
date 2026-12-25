import { _electron as electron, expect, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { realpath, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { YourAiService } from '../src/host/you';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { showEveryWindowItem } from '../tests/fixtures/window-items';
import { runSettings } from '../tests/fixtures/run-settings';

// irori mode's threads (ADR 034): the irori agent's conversations run side by side
// in columns, a closed column's run goes on in a tab, each workspace keeps its own
// threads and columns, a conversation of another workspace is never shown, a
// stopped conversation takes a new instruction after its queued one, and a queued
// instruction sent now joins the running turn (ADR 056), in irori mode and in a
// vault's column. The first column closes alone, the last hides the agents, and the
// main part and the agents hide and come back (ADR 089 D2). `codex` is a protocol
// fixture; no model runs.
if (process.platform === 'win32') {
  console.log('irori mode thread UI executable fixtures are POSIX only.');
  process.exit(0);
}
// A Codex app server that answers each turn with the instruction's last line. A turn
// whose instruction says `hold:NAME` waits until `release-NAME` is in the fixture log folder,
// or until words are steered into it, which it answers and then ends.
const codexFixture = `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 0.154.0 fixture'); process.exit(0); }
const fs = require('node:fs');
const path = require('node:path');
const logFolder = process.env.IRORI_SCHEMA_ROOT || process.cwd();
const log = path.join(logFolder, 'codex-turns.jsonl');
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
let held;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  if (m.method === 'turn/steer') {
    const steered = m.params.input.map((part) => part.text ?? '').join('\\n');
    fs.appendFileSync(log, JSON.stringify({ steered }) + '\\n');
    send({ id: m.id, result: { turnId: m.params.expectedTurnId } });
    clearInterval(held);
    setTimeout(() => {
      send({ method: 'item/agentMessage/delta', params: { delta: 'steered: ' + steered } });
      send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    }, 50);
    return;
  }
  if (m.method === 'turn/start') {
    const text = m.params.input.map((part) => part.text ?? '').join('\\n');
    const said = text.trim().split('\\n').at(-1);
    fs.appendFileSync(log, JSON.stringify({ said, cwd: m.params.cwd, processCwd: process.cwd(), work: process.env.IRORI_SESSION_WORK }) + '\\n');
    send({ id: m.id, result: { turn: { id: 'fixture-turn' } } });
    const hold = /hold:(\\w+)/.exec(said)?.[1];
    const finish = () => {
      send({ method: 'item/agentMessage/delta', params: { delta: 'reply to ' + said } });
      send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    };
    if (!hold) return finish();
    const timer = (held = setInterval(() => {
      if (!fs.existsSync(path.join(logFolder, 'release-' + hold))) return;
      clearInterval(timer);
      finish();
    }, 100));
    return;
  }
  if (m.method.startsWith('thread/'))
    fs.appendFileSync(log, JSON.stringify({ thread: m.method + ':' + m.params.approvalPolicy }) + '\\n');
  if (m.method === 'thread/fork') {
    fs.appendFileSync(log, JSON.stringify({ fork: m.params.lastTurnId }) + '\\n');
    send({ id: m.id, result: { thread: { id: 'fixture-fork-' + Date.now() + Math.random() } } });
    return;
  }
  const result = m.method.startsWith('thread/')
    ? { thread: { id: m.params.threadId || 'fixture-thread-' + Date.now() + Math.random() } }
    : {};
  send({ id: m.id, result });
});
`;
const base = await mkdtemp(path.join(tmpdir(), 'irori threads UI '));
const home = path.join(base, 'home');
await mkdir(home);
const files = new FileService(path.join(base, 'device'));
await files.init();
// The vault agent is on for the vault column's part (ADR 021); the irori agent runs on Codex.
await new SettingsService(files.dataDir).save({
  vaultAgent: true,
  yourAi: { agent: 'codex', models: {} },
});
const you = new YourAiService(files.dataDir, home);
await you.create();
const youRoot = (await you.load()).root;
const roots: Record<string, string> = {};
const ids: Record<string, string> = {};
for (const name of ['Alpha', 'Beta']) {
  const root = path.join(base, name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', `${name}.md`), `# ${name}\n`);
  roots[name] = root;
  ids[name] = (await files.register(root, name, 'team')).scopeId;
}
const workspaces = new WorkspaceService(files);
const first = await workspaces.save('First', [ids.Alpha]);
const second = await workspaces.save('Second', [ids.Beta]);
// A cached vault on an offline host shares its name with one on this device.
const remoteId = randomUUID();
await writeFile(
  path.join(files.dataDir, 'remote-hosts.json'),
  JSON.stringify([
    {
      id: randomUUID(),
      name: 'Lab',
      destination: 'lab.invalid',
      vaults: [{ ...files.get(ids.Alpha), scopeId: remoteId, root: '/srv/Alpha' }],
    },
  ]),
);
workspaces.elsewhere = (id) => id === remoteId;
await workspaces.save('Mixed', [ids.Alpha, remoteId]);
const bin = path.join(base, 'bin');
await mkdir(bin);
await writeFile(path.join(bin, 'ssh'), '#!/bin/sh\nexit 255\n', { mode: 0o700 });
await writeFile(path.join(bin, 'codex'), codexFixture, { mode: 0o700 });
await chooseJapanese(files.dataDir);
await showEveryWindowItem(files.dataDir);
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
let app = await launch();
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
/** What the fixture was told, in order, in a folder: turns' last lines, or words steered in. */
const told = async (
  folder: string,
  key: 'cwd' | 'processCwd' | 'work' | 'said' | 'steered' | 'thread' | 'fork',
) =>
  (await readFile(path.join(folder, 'codex-turns.jsonl'), 'utf8').catch(() => ''))
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line)[key] as string | undefined)
    .filter((value) => value !== undefined);
const said = (folder: string) => told(folder, 'said');
const release = (folder: string, name: string) =>
  writeFile(path.join(folder, `release-${name}`), '');
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  const rail = page.getByRole('navigation', { name: 'vault' });
  const vaultRing = (name: string) =>
    rail.getByRole('button', { name: new RegExp('^' + name) }).locator('.rail-ring');
  const tabMark = (name: string, view: Page = page) =>
    view.locator('.workspace-tab-name').filter({ hasText: name }).locator('.workspace-tab-ai');
  const open = async (name: string) => {
    await page.locator('.workspace-card').filter({ hasText: name }).click();
    await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  };
  const goHome = async () => {
    await rail.getByRole('button', { name: 'ワークスペースを選択' }).click();
    await expect(page.locator('.workspace-card').first()).toBeVisible();
  };
  const column = (n: number) =>
    page.getByRole('complementary', {
      name: n === 1 ? 'irori agent' : `irori agent ${n}`,
      exact: true,
    });
  const box = (panel: Locator) => panel.getByLabel('irori agent への指示', { exact: true });
  const send = async (panel: Locator, label: string, text: string, button = '送信') => {
    await panel.getByLabel(label).fill(text);
    await panel.getByRole('button', { name: button, exact: true }).click();
  };
  /** Opens a new conversation in a column and waits until it is the one on show. */
  const fresh = async (panel: Locator) => {
    await panel.getByRole('button', { name: '新しい会話', exact: true }).click();
    await expect(panel.getByRole('log').locator('.message')).toHaveCount(0);
  };
  const conversations = (workspaceId: string) =>
    page.evaluate(
      async ([workspace]) => {
        const id = (await window.irori.yourAi()).id;
        return window.irori.agentConversations(id, workspace);
      },
      [workspaceId],
    );
  /** Waits until no conversation of the irori agent in the workspace is running. */
  const settled = (workspaceId: string) =>
    expect
      .poll(async () =>
        (await conversations(workspaceId)).some((row) => 'running' in row && row.running),
      )
      .toBe(false);
  const titled = async (workspaceId: string, title: string) =>
    (await conversations(workspaceId)).find(
      (row) => 'title' in row && row.title.startsWith(title),
    ) as { id: string; running: boolean } | undefined;

  /**
   * A sent message is edited and sent again: it and what came after leave the view,
   * and the session goes on from before it, as a fork of the thread. A run's end
   * branches into a copy, opened as a tab (ADR 017 D6).
   */
  const editAndBranch = async (panel: Locator, label: string, folder: string, name: string) => {
    const idle = () =>
      expect(panel.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
    const log = panel.getByRole('log');
    const forks = (await told(folder, 'fork')).length;
    await fresh(panel);
    for (const word of ['keep', 'change']) {
      await send(panel, label, `${name} ${word}`);
      await expect(log).toContainText(`reply to ${name} ${word}`);
      await idle();
    }
    const field = panel.getByLabel(label);
    await field.fill(`${name} not sent yet`);
    const message = log.locator('.message.user').filter({ hasText: `${name} change` });
    await message.hover();
    await message.getByRole('button', { name: 'この指示を編集してやり直す' }).click();
    await expect(field).toHaveValue(`${name} change`);
    await expect(panel.locator('.composer-editing')).toBeVisible();
    // The message it is taken from is marked, and no other.
    await expect(log.locator('.message.user[data-editing]')).toHaveText(`${name} change`);
    await panel.screenshot({ path: `test-results/${name}-editing.png` });
    await field.fill(`${name} changed`);
    // The edit is its conversation's: another one has the words that were in the box before it.
    await fresh(panel);
    await expect(field).toHaveValue(`${name} not sent yet`);
    await expect(panel.locator('.composer-editing')).toHaveCount(0);
    await panel
      .getByRole('tablist', { name: '開いている会話' })
      .getByRole('tab', { name: new RegExp(`${name} keep`) })
      .click();
    await expect(panel.locator('.composer-editing')).toBeVisible();
    await expect(field).toHaveValue(`${name} changed`);
    await panel.getByRole('button', { name: '送信', exact: true }).click();
    await expect(log).toContainText(`reply to ${name} changed`);
    await idle();
    await expect(log).not.toContainText(new RegExp(`reply to ${name} change(?!d)`));
    await expect(log.locator('.message.user')).toHaveText([`${name} keep`, `${name} changed`]);
    await expect(panel.locator('.composer-editing')).toHaveCount(0);
    await expect(log.locator('[data-editing]')).toHaveCount(0);
    await expect(field).toHaveValue(`${name} not sent yet`);
    expect((await told(folder, 'fork')).length).toBe(forks + 1);
    // The first run's end branches into a copy holding it alone.
    const end = log.locator('.message.done').first();
    await end.hover();
    await panel.screenshot({ path: `test-results/${name}-branch-button.png` });
    await end.getByRole('button', { name: 'ここから分岐' }).click();
    await expect(
      panel.getByRole('tablist', { name: '開いている会話' }).getByRole('tab', { name: /（分岐）/ }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(log.locator('.message.user')).toHaveText([`${name} keep`]);
    await send(panel, label, `${name} in the branch`);
    await expect(log).toContainText(`reply to ${name} in the branch`);
    await idle();
    expect((await told(folder, 'fork')).length).toBe(forks + 2);
  };

  /**
   * The irori agent asks nothing (ADR 050 decision 2, amended for 0.3.22): a new
   * thread shows full access, its menu offers no other, and it sends so.
   */
  const alwaysFull = async (panel: Locator, label: string, folder: string, name: string) => {
    const run = runSettings(panel);
    const before = (await told(folder, 'thread')).length;
    await fresh(panel);
    await run.access('full-access');
    await run.open();
    await expect(run.menu.getByRole('menuitemradio', { name: /^標準/ })).toHaveCount(0);
    await expect(run.choice('フルアクセス')).toBeDisabled();
    await run.close();
    await send(panel, label, `${name} always full`);
    await expect(panel.getByRole('log')).toContainText(`reply to ${name} always full`);
    await expect(panel.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
    expect((await told(folder, 'thread')).slice(before)).toEqual(['thread/start:never']);
  };

  /**
   * Each conversation keeps its own access (ADR 009): full access chosen in one stays
   * through its later sends, a new conversation starts standard, and back on the
   * first it shows and sends with full access, its native session going on.
   */
  const ownAccess = async (panel: Locator, label: string, folder: string, name: string) => {
    const run = runSettings(panel);
    const idle = () =>
      expect(panel.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
    const before = (await told(folder, 'thread')).length;
    await fresh(panel);
    await run.access('default');
    await run.choose('フルアクセス');
    for (const word of ['full one', 'full two', 'standard one', 'full three']) {
      if (word === 'standard one') {
        await fresh(panel);
        await run.access('default');
      }
      if (word === 'full three') {
        await panel
          .getByRole('tablist', { name: '開いている会話' })
          .getByRole('tab', { name: new RegExp(`${name} full one`) })
          .click();
        await run.access('full-access');
      }
      await send(panel, label, `${name} ${word}`);
      await expect(panel.getByRole('log')).toContainText(`reply to ${name} ${word}`);
      await idle();
      await run.access(word === 'standard one' ? 'default' : 'full-access');
    }
    expect((await told(folder, 'thread')).slice(before)).toEqual([
      'thread/start:never',
      'thread/resume:never',
      'thread/start:on-request',
      'thread/resume:never',
    ]);
  };

  const center = (n: number) => column(n).getByRole('combobox', { name: '作業の中心' });
  // Two threads of the irori agent run at once, each with its own work center.
  await open('First');
  await expect(column(1)).toBeVisible();
  await expect(column(1).getByRole('button', { name: 'この列を閉じる' })).toHaveCount(0);
  await expect(center(1)).toHaveValue('');
  await expect(center(1).locator('option')).toHaveText(['Workspace', 'Alpha · Vault']);
  await center(1).selectOption(ids.Alpha);
  await send(column(1), 'irori agent への指示', 'first thread hold:one');
  await expect(center(1)).toBeDisabled();
  await expect(center(1)).toHaveValue(ids.Alpha);
  await expect(column(1).getByRole('button', { name: '停止', exact: true })).toBeVisible();
  const island = page.locator('.overview-ai-pane');
  const narrow = (await island.boundingBox())!.width;
  await column(1).getByRole('button', { name: '列を追加' }).click();
  await expect(column(2)).toBeVisible();
  // The island widens for the new column.
  await expect.poll(async () => (await island.boundingBox())!.width).toBeGreaterThan(narrow + 200);
  await expect(center(2)).toHaveValue('');
  await send(column(2), 'irori agent への指示', 'second thread hold:two');
  await expect(column(2).getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await expect(column(1).getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await conversations(first.id)).filter((row) => 'running' in row && row.running).length,
    )
    .toBe(2);
  expect(await titled(first.id, 'first thread')).toMatchObject({ centerId: ids.Alpha });
  // Both the CLI process and its turn run in scratch. Only fixture logs and flags use youRoot.
  const firstRun = (await titled(first.id, 'first thread'))!;
  const secondRun = (await titled(first.id, 'second thread'))!;
  const expectedWork = [
    path.join(roots.Alpha, 'contents', 'work', '.irori-sessions', firstRun.id),
    path.join(home, 'irori', 'workspaces', first.id, 'work', '.irori-sessions', secondRun.id),
  ];
  await expect.poll(async () => (await told(youRoot, 'cwd')).length).toBe(2);
  const canonicalWork = (await Promise.all(expectedWork.map((folder) => realpath(folder)))).sort();
  const work = await told(youRoot, 'work');
  expect(await told(youRoot, 'cwd')).toEqual(work);
  expect(await told(youRoot, 'processCwd')).toEqual(work);
  expect(work.sort()).toEqual(canonicalWork);
  await page.screenshot({ path: 'test-results/irori-threads.png' });

  // Up to four columns.
  await column(2).getByRole('button', { name: '列を追加' }).click();
  await column(3).getByRole('button', { name: '列を追加' }).click();
  await expect(column(4)).toBeVisible();
  for (const n of [1, 2, 3, 4])
    await expect(column(n).getByRole('button', { name: '列を追加' })).toBeDisabled();
  for (const n of [4, 3]) await column(n).getByRole('button', { name: 'この列を閉じる' }).click();
  await expect(column(3)).toHaveCount(0);

  // Closing a column never stops its run: the conversation comes back as a tab of the
  // first column, still running, and ends when its turn does.
  await column(2).getByRole('button', { name: 'この列を閉じる' }).click();
  await expect(column(2)).toHaveCount(0);
  const tabs = column(1).getByRole('tablist', { name: '開いている会話' });
  await expect(tabs.getByRole('tab', { name: /second thread/ })).toBeVisible();
  expect((await titled(first.id, 'second thread'))?.running).toBe(true);
  await release(youRoot, 'two');
  await expect.poll(async () => (await titled(first.id, 'second thread'))?.running).toBe(false);
  await expect(tabMark('First')).toHaveAttribute('data-ai', 'running');
  // A vault handed to the irori agent is not its own agent at work: no ring (ADR 014 D8).
  await expect(vaultRing('Alpha')).toHaveCount(0);
  await tabs.getByRole('tab', { name: /second thread/ }).click();
  await expect(column(1).getByRole('log')).toContainText('reply to second thread hold:two');
  await expect(center(1)).toHaveValue('');
  await tabs.getByRole('tab', { name: /first thread/ }).click();
  await expect(center(1)).toHaveValue(ids.Alpha);
  await expect(center(1)).toBeDisabled();

  // A stopped thread takes a new instruction: the one queued behind it goes first,
  // then the new one, without resuming by hand.
  await send(column(1), 'irori agent への指示', 'queued follow-up', '送信待ちに追加');
  const queue = column(1).getByLabel('送信待ち', { exact: true });
  await expect(queue).toContainText('queued follow-up');
  await column(1).getByRole('button', { name: '停止', exact: true }).click();
  await expect(queue).toContainText('一時停止中');
  await send(column(1), 'irori agent への指示', 'after the stop', '送信待ちに追加');
  await expect(queue).toHaveCount(0);
  await expect(column(1).getByRole('log')).toContainText('reply to after the stop');
  expect((await said(youRoot)).slice(-2)).toEqual(['queued follow-up', 'after the stop']);

  // A queued instruction sent now joins the turn under way, which goes on with it;
  // the one queued before it still waits, and goes when the turn ends (ADR 056).
  await send(column(1), 'irori agent への指示', 'steered thread hold:steer');
  await expect(column(1).getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await send(column(1), 'irori agent への指示', 'waits behind', '送信待ちに追加');
  await send(column(1), 'irori agent への指示', 'join now', '送信待ちに追加');
  await expect(queue).toContainText('join now');
  await column(1).screenshot({ path: 'test-results/irori-send-now.png' });
  await queue
    .locator('.message-queue-list > div')
    .filter({ hasText: 'join now' })
    .getByRole('button', { name: /今すぐ送る/ })
    .click();
  await expect(column(1).getByRole('log')).toContainText('steered: join now');
  await expect(column(1).getByRole('log')).toContainText('reply to waits behind');
  await expect(queue).toHaveCount(0);
  expect(await told(youRoot, 'steered')).toEqual(['join now']);
  expect((await said(youRoot)).slice(-2)).toEqual(['steered thread hold:steer', 'waits behind']);

  await editAndBranch(column(1), 'irori agent への指示', youRoot, 'irori');
  await tabs.getByRole('tab', { name: /first thread/ }).click();
  await expect(column(1).getByRole('log')).toContainText('after the stop');
  await page.screenshot({ path: 'test-results/irori-edit-branch.png' });
  await alwaysFull(column(1), 'irori agent への指示', youRoot, 'irori');
  await tabs.getByRole('tab', { name: /first thread/ }).click();
  await expect(column(1).getByRole('log')).toContainText('after the stop');

  // 「irori agent に頼む」 on the routines page begins a conversation for the request (ADR 106).
  const vaultRail = page.getByRole('navigation', { name: 'vault' });
  await box(column(1)).fill('half written');
  const before = await tabs.getByRole('tab').count();
  for (const round of [1, 2]) {
    await vaultRail.getByRole('button', { name: /^ルーティン/ }).click();
    await page.getByRole('button', { name: 'irori agent に頼む', exact: true }).click();
    // The request alone, in one new conversation however often it is asked.
    await expect(box(column(1)), `asked ${round}`).toHaveValue('ルーティンを作って：');
    await expect(box(column(1))).toBeFocused();
    await expect(tabs.getByRole('tab', { selected: true })).toHaveAccessibleName('新しい会話');
    await expect(tabs.getByRole('tab')).toHaveCount(before + 1);
    await expect(column(1).locator('.message.user')).toHaveCount(0);
    await vaultRail.getByRole('button', { name: 'irori mode', exact: true }).click();
    await tabs.getByRole('tab', { name: /first thread/ }).click();
    await expect(column(1).getByRole('log')).toContainText('after the stop');
    // What was half written stays where it was.
    await expect(box(column(1))).toHaveValue('half written');
  }
  // What was written in it stays, its first words changed too, also once its tab is closed.
  const askIrori = async (of: Page) => {
    await of
      .getByRole('navigation', { name: 'vault' })
      .getByRole('button', { name: /^ルーティン/ })
      .click();
    await of.getByRole('button', { name: 'irori agent に頼む', exact: true }).click();
  };
  const reworded = '毎朝の要約のルーティンを作って';
  await askIrori(page);
  await expect(box(column(1))).toHaveValue('ルーティンを作って：');
  await expect(box(column(1))).toBeFocused();
  await box(column(1)).fill(reworded);
  const asked = tabs.locator('.conversation-tab.current');
  await asked.hover();
  await asked.getByRole('button', { name: '新しい会話 のタブを閉じる' }).click();
  await expect(tabs.getByRole('tab')).toHaveCount(before);
  await askIrori(page);
  await expect(box(column(1))).toHaveValue(reworded);
  await vaultRail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await tabs.getByRole('tab', { name: /first thread/ }).click();
  await expect(column(1).getByRole('log')).toContainText('after the stop');
  await box(column(1)).fill('');

  // Each workspace keeps its own threads and columns.
  await column(1).getByRole('button', { name: '列を追加' }).click();
  await expect(column(2)).toBeVisible();
  await settled(first.id);
  // What is written and not sent yet waits in its column, of its workspace.
  await box(column(2)).fill('Waits in First');
  // Leave a run in First while a second workspace starts and finishes its own.
  await send(column(1), 'irori agent への指示', 'background hold:firstWorkspace');
  await expect(tabMark('First')).toHaveAttribute('data-ai', 'running');
  await expect(vaultRing('Alpha')).toHaveCount(0);
  await goHome();
  await expect(tabMark('First')).toBeVisible();
  await open('Second');
  await expect(column(1)).toBeVisible();
  await expect(column(2)).toHaveCount(0);
  await expect(column(1).getByRole('log')).not.toContainText('first thread');
  await expect(column(1).getByRole('tablist', { name: '開いている会話' })).toHaveCount(0);
  await expect(box(column(1))).toHaveValue('');
  await expect(center(1)).toHaveValue('');
  await expect(center(1).locator('option')).toHaveText(['Workspace', 'Beta · Vault']);
  await expect(vaultRing('Beta')).toHaveCount(0);
  await expect(tabMark('First')).toHaveAttribute('data-ai', 'running');
  await expect(tabMark('Second')).toHaveCount(0);
  await send(column(1), 'irori agent への指示', 'second workspace hold:secondWorkspace');
  await expect(tabMark('Second')).toHaveAttribute('data-ai', 'running');
  await expect(vaultRing('Beta')).toHaveCount(0);
  await expect(tabMark('First')).toBeVisible();
  await release(youRoot, 'secondWorkspace');
  await expect(column(1).getByRole('log')).toContainText('reply to second workspace');
  await settled(second.id);
  await expect(vaultRing('Beta')).toHaveCount(0);
  await expect(tabMark('Second')).toHaveCount(0);
  await expect(tabMark('First')).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Beta・AI 待機' })).toBeVisible();
  // A window that missed the start can still see the run and follow its end.
  const [observer] = await Promise.all([
    app.waitForEvent('window'),
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('new-window')!.click()),
  ]);
  observer.on('pageerror', (error) => errors.push(String(error)));
  await observer.locator('.workspace-card').filter({ hasText: 'First' }).click();
  await expect(tabMark('First', observer)).toHaveAttribute('data-ai', 'running');
  await page.bringToFront();
  await goHome();
  await open('First');
  await expect(tabMark('First')).toHaveAttribute('data-ai', 'running');
  await expect(vaultRing('Alpha')).toHaveCount(0);
  await release(youRoot, 'firstWorkspace');
  await settled(first.id);
  await expect(vaultRing('Alpha')).toHaveCount(0);
  await expect(tabMark('First')).toHaveCount(0);
  await expect(tabMark('First', observer)).toHaveCount(0);
  await observer.getByRole('button', { name: 'ワークスペースを選択', exact: true }).click();
  await expect(observer.locator('.workspace-card').first()).toBeVisible();
  await expect(box(column(2))).toHaveValue('Waits in First');
  await expect(box(column(1))).toHaveValue('');
  await expect(column(1).getByRole('log')).toContainText('after the stop');
  await expect(column(1).getByRole('log')).not.toContainText('second workspace');
  await expect(center(1)).toHaveValue(ids.Alpha);
  await column(1).getByRole('button', { name: '履歴', exact: true }).click();
  const history = column(1).getByRole('region', { name: '履歴' });
  await expect(history).toContainText('first thread');
  await expect(history).not.toContainText('second workspace');
  await column(1).getByRole('button', { name: '履歴', exact: true }).click();
  // The host never shows one workspace's conversation in another, even named.
  const firstThread = (await titled(first.id, 'first thread'))!;
  const refused = await page.evaluate(
    async ([id, workspace]) => {
      const you = (await window.irori.yourAi()).id;
      return window.irori.agentConversation(you, 'codex', id, workspace).then(
        () => '',
        (error: Error) => error.message,
      );
    },
    [firstThread.id, second.id],
  );
  expect(refused).toContain('別のワークスペース');

  // At Home the second window tracks new runs from events alone.
  await send(column(2), 'irori agent への指示', 'moves first hold:observed');
  await expect(tabMark('First', observer)).toHaveAttribute('data-ai', 'running');
  await release(youRoot, 'observed');
  await expect(column(2).getByRole('log')).toContainText('reply to moves first');
  await settled(first.id);
  await expect(tabMark('First', observer)).toHaveCount(0);
  await observer.close();
  await expect(box(column(2))).toHaveValue('');
  // The first of two columns closes alone, as a vault's does: the one beside it
  // takes its place with its conversation, and with what it has not sent.
  await box(column(2)).fill('Not sent yet');
  await column(2)
    .locator('input[type=file]')
    .setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('plan') });
  const unsent = async () => {
    await expect(box(column(1))).toHaveValue('Not sent yet');
    await expect(column(1).getByRole('button', { name: 'plan.txt を外す' })).toBeVisible();
  };
  await expect(column(2).getByRole('button', { name: 'plan.txt を外す' })).toBeVisible();
  await column(1).getByRole('button', { name: 'この列を閉じる' }).click();
  await expect(column(2)).toHaveCount(0);
  await expect(column(1).getByRole('log')).toContainText('reply to moves first');
  await unsent();
  // The vault agents beside it, the vaults side by side and a vault leave them as they are.
  const choice = (name: string) => page.getByRole('radio', { name, exact: true });
  for (const [there, back] of [
    [choice('vault agent'), choice('irori agent')],
    [choice('並列'), choice('マッピング')],
    [
      rail.getByRole('button', { name: /^Alpha/ }),
      rail.getByRole('button', { name: 'irori mode', exact: true }),
    ],
  ]) {
    await there.click();
    await expect(column(1)).toBeHidden();
    await back.click();
    await unsent();
  }
  // Its card on the session board brings the conversation back on show from beside them.
  await choice('vault agent').click();
  await expect(column(1)).toBeHidden();
  await page.locator('.session-card').filter({ hasText: 'moves first' }).click();
  await unsent();
  // The last one hides the agents; the map stays, and they come back from the header.
  const parts = page.getByRole('group', { name: 'irori mode に出すもの' });
  const agents = parts.getByRole('button', { name: 'エージェント', exact: true });
  const main = parts.getByRole('button', { name: 'メイン', exact: true });
  const mainInner = page.locator('.overview-main-inner');
  const overviewMap = page.getByRole('region', { name: 'vault マッピング' });
  await expect(column(1).getByRole('button', { name: 'この列を閉じる' })).toHaveCount(0);
  await column(1).getByRole('button', { name: 'irori agent を閉じる', exact: true }).click();
  await expect(column(1)).toHaveCount(0);
  await expect(agents).toHaveAttribute('aria-pressed', 'false');
  await expect(overviewMap).toBeVisible();
  await agents.click();
  await expect(column(1)).toBeVisible();
  await expect(column(1).getByRole('log')).toContainText('reply to moves first');
  await unsent();
  // The main part hides beside the agents; the first column brings it back.
  await expect(column(1).getByRole('button', { name: 'メインを隠す' })).toHaveCount(0);
  await main.click();
  await expect(mainInner).toHaveAttribute('inert', '');
  await expect
    .poll(async () => (await page.locator('.overview-main').boundingBox())?.width ?? 0)
    .toBeLessThan(1);
  await page.screenshot({ path: 'test-results/irori-main-hidden.png' });
  await column(1).getByRole('button', { name: 'メインを表示', exact: true }).click();
  await expect(mainInner).not.toHaveAttribute('inert', '');
  await expect(main).toHaveAttribute('aria-pressed', 'true');
  // Ctrl/⌘+Shift+A and P do the same; P with the agents hidden opens them first.
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+Shift+KeyA`);
  await expect(column(1)).toHaveCount(0);
  await page.keyboard.press(`${mod}+Shift+KeyP`);
  await expect(column(1)).toBeVisible();
  await expect(mainInner).toHaveAttribute('inert', '');
  await page.keyboard.press(`${mod}+Shift+KeyP`);
  await expect(mainInner).not.toHaveAttribute('inert', '');
  await expect(overviewMap).toBeVisible();

  // The same in a vault's own column: stopped with an instruction queued, the next
  // send lets both go, in order.
  await rail.getByRole('button', { name: /^Alpha/ }).click();
  const vault = page.getByRole('complementary', { name: 'Alpha agent', exact: true });
  await page
    .locator('.focused-lane .lane-header')
    .getByRole('button', { name: 'エージェント', exact: true })
    .click();
  await expect(vault).toBeVisible();
  await vault.getByLabel('エージェント', { exact: true }).selectOption('codex');
  await send(vault, 'エージェントへの指示', 'vault thread hold:vault');
  await expect(vault.getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await send(vault, 'エージェントへの指示', 'vault follow-up', '送信待ちに追加');
  const vaultQueue = vault.getByLabel('送信待ち', { exact: true });
  await expect(vaultQueue).toContainText('vault follow-up');
  await vault.getByRole('button', { name: '停止', exact: true }).click();
  await expect(vaultQueue).toContainText('一時停止中');
  await send(vault, 'エージェントへの指示', 'vault again', '送信待ちに追加');
  await expect(vaultQueue).toHaveCount(0);
  await expect(vault.getByRole('log')).toContainText('reply to vault again');
  expect((await said(roots.Alpha)).slice(-2)).toEqual(['vault follow-up', 'vault again']);
  // The vault agent's running turn takes an instruction sent now as well.
  await send(vault, 'エージェントへの指示', 'vault steered hold:vaultsteer');
  await expect(vault.getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await send(vault, 'エージェントへの指示', 'vault join now', '送信待ちに追加');
  await expect(vaultQueue).toContainText('vault join now');
  await vaultQueue.getByRole('button', { name: /今すぐ送る/ }).click();
  await expect(vaultQueue).toHaveCount(0);
  await expect(vault.getByRole('log')).toContainText('steered: vault join now');
  expect(await told(roots.Alpha, 'steered')).toEqual(['vault join now']);
  await expect(vault.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await editAndBranch(vault, 'エージェントへの指示', roots.Alpha, 'vault');
  await ownAccess(vault, 'エージェントへの指示', roots.Alpha, 'vault');
  // The settings choose the access every agent's new conversation starts in; one a
  // conversation already has stays (ADR 009).
  const chooseAccess = async (name: RegExp) => {
    await page.getByRole('button', { name: /^設定（/ }).click();
    const sheet = page.getByRole('dialog');
    await sheet
      .getByRole('navigation', { name: '設定の項目' })
      .getByRole('button', { name: '共通', exact: true })
      .click();
    await sheet
      .getByRole('group', { name: '新しい会話のアクセス' })
      .getByRole('radio', { name })
      .check();
    // Full access carries its warning; standard says nothing.
    if (name.test('フルアクセス'))
      await expect(sheet).toContainText('すべてフルアクセスで始まります');
    else await expect(sheet).not.toContainText('すべてフルアクセスで始まります');
    if (name.test('フルアクセス'))
      await page.screenshot({ path: 'test-results/settings-access.png' });
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  };
  const vaultRun = runSettings(vault);
  await vaultRun.access('full-access');
  await chooseAccess(/^フルアクセス$/);
  await fresh(vault);
  await vaultRun.access('full-access');
  await send(vault, 'エージェントへの指示', 'vault from settings');
  await expect(vault.getByRole('log')).toContainText('reply to vault from settings');
  await expect(vault.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  expect((await told(roots.Alpha, 'thread')).at(-1)).toBe('thread/start:never');
  // A conversation that ran in standard keeps it.
  await vault
    .getByRole('tablist', { name: '開いている会話' })
    .getByRole('tab', { name: /vault standard one/ })
    .click();
  await vaultRun.access('default');
  await chooseAccess(/^標準/);
  await fresh(vault);
  await vaultRun.access('default');
  await expect
    .poll(async () =>
      (await page.evaluate(([id]) => window.irori.agentConversations(id), [ids.Alpha])).some(
        (row) => 'running' in row && row.running,
      ),
    )
    .toBe(false);

  // A new irori agent conversation opened beside a vault defaults to that vault.
  await vault.getByRole('button', { name: /^表示するエージェント/ }).click();
  await page.getByRole('menuitemradio', { name: 'irori agent' }).click();
  await expect(center(1)).toBeDisabled();
  await expect(center(1)).toHaveValue('');
  await fresh(column(1));
  await expect(center(1)).toBeEnabled();
  await expect(center(1)).toHaveValue(ids.Alpha);

  // SSH centers are selectable independently of the local vault with the same name.
  await goHome();
  await open('Mixed');
  await expect(center(1).locator('option')).toHaveText([
    'Workspace',
    'Alpha · Vault',
    'Alpha · SSH Lab · Vault',
  ]);
  await center(1).selectOption(remoteId);
  await expect(center(1)).toHaveValue(remoteId);
  await expect(column(1)).toContainText('作業ファイルを SSH ホスト「Lab」に同期します。');

  // The reworded request is First's still, after irori starts again.
  await app.close();
  app = await launch();
  const again = await app.firstWindow();
  again.on('pageerror', (error) => errors.push(String(error)));
  await again.locator('.workspace-card').filter({ hasText: 'First' }).click();
  await askIrori(again);
  await expect(again.getByLabel('irori agent への指示', { exact: true }).first()).toHaveValue(
    reworded,
  );

  expect(errors).toEqual([]);
  console.log(
    'irori mode threads UI passed: two irori agent threads running at once in columns, at most four columns, a closed column’s run kept as a tab, a stopped thread taking a new send after its queued one and a queued instruction sent now joining the running turn, the first of two columns closing alone and the last hiding the agents, the main part and the agents hidden and shown by their buttons and keys, a sent message edited and resent and a run branched into a copy, the irori agent’s threads always in full access, and each vault conversation keeping its own access with the settings choosing where new ones start, and threads, columns and history kept per workspace with another workspace’s conversation refused. Protocol fixtures only.',
  );
} finally {
  // A turn still held would keep its run, and the app, open.
  for (const [folder, name] of [
    [youRoot, 'one'],
    [youRoot, 'two'],
    [youRoot, 'steer'],
    [youRoot, 'firstWorkspace'],
    [youRoot, 'secondWorkspace'],
    [youRoot, 'observed'],
    [roots.Alpha, 'vault'],
    [roots.Alpha, 'vaultsteer'],
  ])
    await release(folder, name);
  await app
    .windows()[0]
    ?.evaluate(() => window.irori.cancel())
    .catch(() => {});
  await app.close();
}
