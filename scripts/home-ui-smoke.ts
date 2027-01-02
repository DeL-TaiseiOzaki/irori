import { _electron as electron, type Locator } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';

// The home (ADR 113): the box that begins a session in the vaults chosen under it, and the
// sessions of every workspace with the archive and the trash. What the host lists, keeps in
// the trash and deletes is in tests/home.test.ts and tests/tasks.test.ts; workspaces and
// vaults are changed in scripts/brain-settings-ui-smoke.ts, and a first start is in
// scripts/setup-guide-ui-smoke.ts. `codex` is a protocol fixture; no model runs.
if (process.platform === 'win32') skip('Home UI executable fixtures are POSIX only.');
const base = await mkdtemp(path.join(tmpdir(), 'irori home UI '));
const home = path.join(base, 'home');
await mkdir(home);
const files = new FileService(path.join(base, 'device'));
await files.init();
const vault = async (name: string) => {
  const root = path.join(base, name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', `${name}.md`), `# ${name}\n`);
  return (await files.register(root, name, 'personal')).scopeId;
};
const [notes, papers, team] = [await vault('ノート'), await vault('論文'), await vault('チーム')];
const workspaces = new WorkspaceService(files);
await workspaces.save('研究', [notes, papers]);
await workspaces.save('仕事', [team, notes]);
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
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then((m) => m.run('codex'));\n`,
  { mode: 0o700 },
);
await chooseJapanese(files.dataDir);
await new SettingsService(files.dataDir).save({ yourAi: { agent: 'codex', models: {} } });
const env = {
  ...process.env,
  HOME: home,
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
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  const box = page.getByRole('region', { name: '新規セッション' });
  const field = box.getByLabel('新規セッションへの指示');
  const send = box.getByRole('button', { name: '送信', exact: true });
  const tick = (name: string, workspace = '研究') =>
    box
      .getByRole('group', { name: workspace, exact: true })
      .getByRole('checkbox', { name, exact: true });
  const chips = box.getByLabel('相談の対象').locator('.context-chip-label');
  const center = box.getByLabel('作業の中心');
  const attached = box.getByRole('list', { name: '添付ファイル' });
  const list = page.getByRole('list', { name: 'セッション' });
  const row = (title: string) =>
    list.locator('.start-session').filter({
      has: page.locator('strong').getByText(title, { exact: true }),
    });
  const state = (title: string, words: string) =>
    row(title).locator('.start-session-open').first().getByRole('img', { name: words });
  const goHome = () => page.getByRole('button', { name: 'ワークスペースを開く' }).click();
  const bin = (name: string) => page.locator('.start-bin').filter({ hasText: name });
  const agent = page.getByRole('complementary', { name: 'irori agent', exact: true });
  const iroriMode = page.getByRole('heading', { name: 'irori mode', level: 1 });
  const asked = agent.locator('.message.user');
  const sent = (text: string) => asked.filter({ hasText: text });

  // The home opens on its box, with no rail and no status bar. With no vault chosen a
  // session is about the workspace used last.
  await expect(field).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'vault' })).toHaveCount(0);
  await expect(chips).toHaveText('研究');
  await expect(send).toBeDisabled();

  // The keyboard alone chooses a vault, writes and sends; with a file, the session begins on
  // that vault's screen, at work.
  await tick('ノート').focus();
  await page.keyboard.press('Space');
  await expect(chips).toHaveText('ノート');
  await expect(center).toHaveCount(0);
  await box.locator('input[type=file]').setInputFiles({
    name: '資料.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('資料'),
  });
  await expect(attached).toHaveText(/資料\.txt/);
  await expect(attached).not.toContainText('準備中');
  await field.focus();
  await page.keyboard.insertText(
    '下書きを作って\nrun: wait-for draft && echo done > "$IRORI_SESSION_WORK/draft.md"',
  );
  await page.keyboard.press('Enter');
  await expect(sent('下書きを作って')).toHaveCount(1);
  await expect(sent('下書きを作って')).toContainText('資料.txt');
  await expect(page.getByRole('navigation', { name: 'vault' })).toBeVisible();
  await expect(agent.getByLabel('作業の中心')).toHaveValue(notes);
  await expect(agent.getByRole('button', { name: '停止' })).toBeVisible();

  // The home lists it at work, and tells when it has ended.
  await goHome();
  await expect(field).toHaveValue('');
  await expect(state('下書きを作って', '実行中')).toBeVisible();
  await expect(row('下書きを作って').getByRole('img', { name: 'ノート' })).toBeVisible();
  await release('draft');
  await expect(state('下書きを作って', '完了')).toBeVisible();

  // Vaults are of one workspace at a time: one of another starts the choice anew. Several are
  // handed to the irori agent in irori mode, which works where the box says.
  await tick('チーム', '仕事').check();
  await tick('ノート').check();
  await expect(tick('チーム', '仕事')).not.toBeChecked();
  await expect(tick('ノート', '仕事')).not.toBeChecked();
  await tick('論文').check();
  await expect(chips).toHaveText(['ノート', '論文']);
  await center.selectOption({ value: papers });
  await field.fill('二つを比べて\nrun: echo compared');
  await page.screenshot({ path: 'test-results/irori-home.png' });
  await send.click();
  await expect(iroriMode).toBeVisible();
  await expect(sent('二つを比べて')).toHaveCount(1);
  await expect(agent.getByLabel('作業の中心')).toHaveValue(papers);
  // Its answer is seen here, so the list has nothing to tell of it.
  await expect(agent.locator('.message.done')).toHaveCount(1);

  // What could not start keeps its words and its files, and says why.
  await goHome();
  await expect(state('二つを比べて', '待機')).toBeVisible();
  await box.locator('input[type=file]').setInputFiles({
    name: '消える.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('消える'),
  });
  await expect(attached).not.toContainText('準備中');
  // The file goes from the device before it is sent: a folder each, until one was sent.
  const kept = path.join(files.dataDir, 'attachments');
  for (const id of await readdir(kept))
    if (!existsSync(path.join(kept, id, 'sent.json')))
      await rm(path.join(kept, id), { recursive: true });
  await field.fill('届かない依頼');
  await send.click();
  await expect(box.getByRole('alert')).toContainText('もう一度添付してください');
  await expect(field).toHaveValue('届かない依頼');
  await expect(attached).toContainText('消える.txt');
  await expect(row('届かない依頼')).toHaveCount(0);

  // A row opens its session where it belongs.
  await row('下書きを作って').locator('.start-session-open').click();
  await expect(sent('下書きを作って')).toHaveCount(1);
  await expect(iroriMode).toHaveCount(0);
  await goHome();
  await expect(state('下書きを作って', '待機')).toBeVisible();
  await row('二つを比べて').locator('.start-session-open').click();
  await expect(sent('二つを比べて')).toHaveCount(1);
  await expect(iroriMode).toBeVisible();
  await goHome();

  // Its menu renames, pins and archives, by the keyboard too.
  const act = async (title: string, name: string) => {
    await row(title)
      .getByRole('button', { name: `${title} の操作` })
      .first()
      .focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await act('下書きを作って', '名前を変更');
  await expect(list.getByLabel('会話の名前')).toBeFocused();
  await page.keyboard.insertText('来月の下書き');
  await page.keyboard.press('Enter');
  await expect(row('来月の下書き')).toHaveCount(1);
  const first = () => list.locator('strong').first();
  await expect(first()).toHaveText('二つを比べて');
  await act('来月の下書き', 'ピン留め');
  await expect(first()).toHaveText('来月の下書き');
  await act('二つを比べて', 'アーカイブ');
  await expect(row('二つを比べて')).toHaveCount(0);
  await bin('アーカイブ').click();
  const put = (name: string) => page.getByRole('list', { name, exact: true });
  await expect(put('アーカイブ').getByRole('listitem')).toHaveCount(1);
  await put('アーカイブ').getByRole('button', { name: '二つを比べて を戻す' }).click();
  await expect(row('二つを比べて')).toHaveCount(1);

  // A session of no task goes on in a task's Sandbox: dragged onto it, or from its menu.
  await box.getByRole('button', { name: '消える.txt を外す' }).click();
  await tick('論文').uncheck();
  for (const words of ['図も描いて', '表も作って']) {
    await tick('ノート').check();
    await field.fill(`${words}\nrun: echo ok`);
    await send.click();
    await expect(sent(words)).toHaveCount(1);
    await expect(agent.locator('.message.done')).toHaveCount(1);
    await goHome();
  }
  await row('図も描いて').dragTo(row('来月の下書き'));
  await expect(row('図も描いて')).toHaveCount(0);
  await act('表も作って', 'タスクに加える…');
  const adding = page.getByRole('dialog', { name: '表も作って をタスクに加える' });
  await page.screenshot({ path: 'test-results/irori-home-join.png' });
  await adding.getByRole('button', { name: '来月の下書き' }).click();
  await expect(adding).toHaveCount(0);
  await expect(row('表も作って')).toHaveCount(0);
  const fold = row('来月の下書き').getByRole('button', { name: '来月の下書き の会話' });
  await fold.click();
  await expect(row('来月の下書き').getByRole('listitem')).toHaveText([
    /表も作って/,
    /図も描いて/,
    /下書き/,
  ]);
  await fold.click();

  // What is dragged onto the trash leaves the list, comes back from it, and is deleted for
  // good from there alone, once asked: a task's Sandbox goes with it.
  const sandboxes = async () => {
    const all = await page.evaluate(() => window.irori.homeSessions());
    return all.tasks.map((task) => task.title);
  };
  expect(await sandboxes()).toEqual(['来月の下書き']);
  const drop = (from: Locator, to: Locator) => from.dragTo(to);
  await drop(row('来月の下書き'), bin('ゴミ箱'));
  await expect(row('来月の下書き')).toHaveCount(0);
  await bin('ゴミ箱').click();
  await expect(put('ゴミ箱')).toContainText('あと 30 日');
  await page.screenshot({ path: 'test-results/irori-home-trash.png' });
  await put('ゴミ箱').getByRole('button', { name: '来月の下書き を戻す' }).click();
  await expect(row('来月の下書き')).toHaveCount(1);
  await act('来月の下書き', 'ゴミ箱に移す');
  await put('ゴミ箱').getByRole('button', { name: '来月の下書き を完全に削除' }).click();
  const sure = page.getByRole('dialog', { name: '来月の下書き を完全に削除' });
  await expect(sure).toContainText('Sandbox');
  await expect(sure.getByRole('button', { name: 'キャンセル' })).toBeFocused();
  await sure.getByRole('button', { name: '削除', exact: true }).click();
  await expect(sure).toHaveCount(0);
  await expect(put('ゴミ箱')).toHaveText('None');
  expect(await sandboxes()).toEqual([]);

  // A vault's own agent, when it is on, has the session of its vault, and a run that asks is
  // marked in the list.
  await page.evaluate(() => window.irori.saveDeviceSettings({ vaultAgent: true }));
  await tick('チーム', '仕事').check();
  await box.getByLabel('エージェント', { exact: true }).selectOption('codex');
  await field.fill('dialog を出して');
  await send.click();
  const teamAgent = page.getByRole('complementary', { name: 'チーム agent' });
  await expect(teamAgent.locator('.message.user')).toHaveText('dialog を出して');
  await goHome();
  await expect(state('dialog を出して', '要対応')).toBeVisible();

  // A workspace's name opens it.
  await box.getByRole('button', { name: '仕事', exact: true }).click();
  await expect(teamAgent).toBeVisible();
  await teamAgent.getByRole('button', { name: '停止' }).click();
  await expect(teamAgent.getByRole('button', { name: '停止' })).toHaveCount(0);

  // With the vaults' own agents off again, what one of them said is in irori mode's dialogue.
  await page.evaluate(() => window.irori.saveDeviceSettings({ vaultAgent: false }));
  await goHome();
  await row('dialog を出して').locator('.start-session-open').first().click();
  await expect(iroriMode).toBeVisible();
  await expect(teamAgent.locator('.message.user')).toHaveText('dialog を出して');
  expect(errors).toEqual([]);
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true, maxRetries: 5 });
}
console.log('Home UI smoke passed');
