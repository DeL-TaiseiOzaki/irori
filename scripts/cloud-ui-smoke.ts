import { _electron as electron, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { CloudService } from '../src/cloud/service';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';

// Folders on this computer, shown in contents through a link (ADR 019).
if (process.platform === 'win32')
  skip('The cloud UI fixture uses POSIX links; it runs on Linux and macOS.');
const base = await mkdtemp(path.join(tmpdir(), 'irori cloud UI 日本語 '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const roots = [path.join(base, 'Personal KB'), path.join(base, 'Team KB')];
const spaces: Awaited<ReturnType<typeof files.register>>[] = [];
for (const [i, root] of roots.entries()) {
  await mkdir(root);
  spaces.push(
    await files.register(root, i === 0 ? '個人KB' : 'チームKB', i === 0 ? 'personal' : 'team'),
  );
}
await new WorkspaceService(files).save(
  '連携確認',
  spaces.map((space) => space.scopeId),
);
// A folder a sync app keeps on this device, and where it shows in contents.
const drive = path.join(base, 'Google Drive 同期', 'マイドライブ', '共有 資料');
const link = path.join(spaces[0].root, 'contents', '共有 資料');
await mkdir(drive, { recursive: true });
await writeFile(path.join(drive, 'memo.md'), '# 共有メモ\n');
// A clone on this computer of github.com/owner/project, with a second branch. Git reaches
// the repository through a disposable configuration's URL rewrite to a folder, which irori's
// HTTPS- and SSH-only transports refuse, so no request leaves this computer.
const gitConfig = path.join(base, 'gitconfig');
const projectSeed = path.join(base, 'project-seed'),
  projectRemote = path.join(base, 'remotes', 'project.git'),
  projectClone = path.join(base, 'Code', 'project');
const fixtureGit = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_CONFIG_GLOBAL: gitConfig },
    },
  );
await writeFile(gitConfig, '');
await mkdir(projectSeed);
fixtureGit(projectSeed, 'init', '-q', '-b', 'main');
await writeFile(path.join(projectSeed, 'README.md'), '# Project\n');
fixtureGit(projectSeed, 'add', '.');
fixtureGit(projectSeed, 'commit', '-qm', 'First');
fixtureGit(projectSeed, 'checkout', '-q', '-b', 'docs');
await writeFile(path.join(projectSeed, 'guide.md'), '# Guide\n');
fixtureGit(projectSeed, 'add', '.');
fixtureGit(projectSeed, 'commit', '-qm', 'Guide');
fixtureGit(projectSeed, 'checkout', '-q', 'main');
await mkdir(path.dirname(projectRemote), { recursive: true });
await mkdir(path.dirname(projectClone), { recursive: true });
fixtureGit(base, 'clone', '-q', '--bare', projectSeed, projectRemote);
fixtureGit(base, 'clone', '-q', projectRemote, projectClone);
fixtureGit(projectClone, 'branch', '-q', 'docs', 'origin/docs');
fixtureGit(projectClone, 'remote', 'set-url', 'origin', 'https://github.com/owner/project.git');
fixtureGit(
  base,
  'config',
  '--file',
  gitConfig,
  `url.${projectRemote}.insteadOf`,
  'https://github.com/owner/project.git',
);
await chooseJapanese(files.dataDir);
// The vault agent's CLI is the `agy` protocol fixture. No model runs.
const bin = path.join(base, 'bin'),
  home = path.join(base, 'home');
for (const folder of [bin, home]) await mkdir(folder);
await writeFile(
  path.join(bin, 'agy'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
  { mode: 0o755 },
);
const env = {
  ...process.env,
  HOME: home,
  PATH: [bin, process.env.PATH].filter(Boolean).join(path.delimiter),
  IRORI_DATA_DIR: files.dataDir,
  GIT_CONFIG_GLOBAL: gitConfig,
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
/** While an agent works in the vault, the clone it reads is neither updated nor switched. */
async function checkRunHoldsClone(page: Page) {
  const { scopeId } = spaces[0];
  const [began, go] = ['began', 'go'].map((name) => path.join(base, name));
  const checkout = () =>
    fixtureGit(projectClone, 'log', '-1', '--format=%H %D').toString() +
    fixtureGit(projectClone, 'status', '--porcelain').toString();
  const before = checkout();
  await page.evaluate(
    ([scopeId, prompt]) => window.irori.start({ scopeId, agent: 'antigravity', prompt }),
    [scopeId, `run: touch '${began}'; until [ -e '${go}' ]; do sleep 0.05; done`] as const,
  );
  try {
    await expect.poll(() => existsSync(began)).toBe(true);
    // The buttons are off; what another window or an earlier click still asks is refused too.
    const project = page.locator('.connection-card').filter({ hasText: 'owner/project' });
    for (const name of ['最新にする', 'ブランチを切り替え'])
      await expect(project.getByRole('button', { name, exact: true })).toBeDisabled();
    const refused = await page.evaluate(async (scopeId) => {
      const { mountId } = (await window.irori.cloudConnections(scopeId)).find(
        (item) => item.provider === 'github',
      )!;
      return Promise.all(
        [
          window.irori.updateRepository(scopeId, mountId),
          window.irori.switchRepositoryBranch(scopeId, mountId, 'main'),
        ].map((asked) =>
          asked.then(
            () => 'done',
            (error: Error) => error.message,
          ),
        ),
      );
    }, scopeId);
    for (const message of refused)
      expect(message).toContain('実行を停止してからクラウド接続を変更してください。');
    expect(checkout()).toBe(before);
  } finally {
    await writeFile(go, '');
  }
  // The run over, the clone can be changed again.
  await expect(
    page
      .locator('.connection-card')
      .filter({ hasText: 'owner/project' })
      .getByRole('button', { name: '最新にする', exact: true }),
  ).toBeEnabled();
}
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
let app = await launch();
// The system folder dialog cannot be driven, so the main process answers it.
const choose = (folder: string) =>
  app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as any;
  }, folder);
/** The window of the app as it is now, with the workspace open. */
const open = async () => {
  const page = await firstWindow(app);
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.locator('.workspace-card').filter({ hasText: '連携確認' }).click();
  return page;
};
try {
  let page = await open();
  const connections = () =>
    page.getByRole('button', { name: '個人KB のクラウド接続', exact: true }).click();
  await connections();
  let dialog = page.getByRole('dialog', { name: 'クラウド接続' });
  const cards = () => dialog.locator('.connection-card:not(.stray-card)');
  const shared = () => cards().filter({ hasText: 'contents/共有 資料/' });
  // A GitHub repository (ADR 046) is asked for by its address, before where to clone it.
  const github = dialog.getByRole('button', { name: 'GitHub', exact: true });
  await github.click();
  await expect(github).toHaveAttribute('aria-pressed', 'true');
  const cloneHere = dialog.getByRole('button', { name: '保存先を選ぶ', exact: true });
  const ownClone = dialog.getByRole('button', { name: '手元のクローンを選ぶ', exact: true });
  await dialog.getByLabel('URL').fill('https://gitlab.com/owner/project');
  await expect(dialog.getByRole('alert')).toContainText('GitHub の HTTPS または SSH');
  await expect(cloneHere).toBeDisabled();
  await expect(ownClone).toBeDisabled();
  await dialog.getByLabel('URL').fill('git@github.com:owner/project.git');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(cloneHere).toBeEnabled();
  await expect(ownClone).toBeEnabled();
  await dialog.getByRole('button', { name: 'このコンピューター', exact: true }).click();
  // The form of a chosen folder comes into view by itself, in a window too enlarged for all
  // the steps to show at once. Keys, since the pointer's place is not the enlarged one.
  const enlarge = async (factor: number) => {
    await app.evaluate(({ BrowserWindow }, factor) => {
      BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor);
    }, factor);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440 / factor);
  };
  const form = dialog.locator('.attachment-form');
  const formInView = () =>
    form.evaluate((element) => {
      const part = element.getBoundingClientRect();
      const seen = element.closest('.connect-body')!.getBoundingClientRect();
      return part.height > 0 && part.top >= seen.top - 1 && part.bottom <= seen.bottom + 1;
    });
  // A folder on this computer is offered under its own name, to be edited, and connected.
  await enlarge(2);
  await choose(drive);
  await dialog.getByRole('button', { name: 'フォルダを選ぶ', exact: true }).press('Enter');
  await expect.poll(formInView).toBe(true);
  await enlarge(1);
  await expect(dialog.locator('.local-path')).toHaveText(drive);
  await expect(dialog.getByLabel('フォルダ名')).toHaveValue('共有 資料');
  await expect(dialog.locator('.mount-preview')).toContainText('contents/共有 資料/');
  await expect(dialog.getByRole('switch', { name: '編集を許可' })).toBeChecked();
  await dialog.getByRole('button', { name: '登録して接続', exact: true }).click();
  await expect(shared().locator('.connection-state')).toHaveText('接続済み');
  await expect(shared()).toContainText('このコンピューター');
  await expect(shared()).toContainText('編集可');
  expect(await readlink(link)).toBe(drive);
  await page.screenshot({ path: 'test-results/irori-cloud-connections.png' });
  // Dialog text must stay readable on the dialog's own surface in every theme.
  const luminance = (colour: string) => {
    const [r, g, b] = colour
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map((value) => {
        const c = Number(value) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const theme of ['light', 'dark', 'hearth']) {
    await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
    const surface = await page
      .locator('.connections')
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    const text = await page
      .locator('.connections h3')
      .first()
      .evaluate((element) => getComputedStyle(element).color);
    const [light, dark] = [luminance(surface), luminance(text)].sort((a, b) => b - a);
    expect((light + 0.05) / (dark + 0.05), `${theme} dialog contrast`).toBeGreaterThan(4.5);
  }
  // Disconnecting removes only the link, and unregistering keeps the folder's files.
  await shared().getByRole('button', { name: '接続先の操作' }).click();
  await page.getByRole('menuitem', { name: '接続を解除' }).click();
  await expect(shared().locator('.connection-state')).toHaveText('未接続');
  expect(await lstat(link).catch(() => undefined)).toBeUndefined();
  await shared().getByRole('button', { name: '接続先の操作' }).click();
  await page.getByRole('menuitem', { name: '登録を解除', exact: true }).click();
  await expect(shared()).toHaveCount(0);
  expect(await readFile(path.join(drive, 'memo.md'), 'utf8')).toBe('# 共有メモ\n');
  // Links whose records went (another device's removal, a Git pull) are listed as
  // unregistered: registered again under their name, or removed without their folder.
  const leftover = path.join(spaces[0].root, 'contents', '残り');
  for (const entry of [link, leftover]) await symlink(drive, entry);
  await dialog.getByRole('button', { name: '閉じる', exact: true }).click();
  await connections();
  const strays = dialog.locator('.stray-card');
  await expect(strays).toHaveCount(2);
  const lost = strays.filter({ hasText: 'contents/共有 資料/' });
  await expect(lost.locator('.connection-state')).toHaveText('未登録');
  await expect(lost).toContainText(drive);
  await page.screenshot({
    path: 'test-results/irori-cloud-strays.png',
    animations: 'disabled',
  });
  await lost.getByRole('button', { name: '接続として登録', exact: true }).click();
  await expect(shared().locator('.connection-state')).toHaveText('接続済み');
  expect(await readlink(link)).toBe(drive);
  await expect(strays).toHaveCount(1);
  await strays.getByRole('button', { name: 'リンクを削除', exact: true }).click();
  await expect(strays).toHaveCount(0);
  expect(await lstat(leftover).catch(() => undefined)).toBeUndefined();
  expect(await readFile(path.join(drive, 'memo.md'), 'utf8')).toBe('# 共有メモ\n');
  // A clone on this computer is registered, and switches to another branch from its card.
  await dialog.getByRole('button', { name: 'GitHub', exact: true }).click();
  await dialog.getByLabel('URL').fill('https://github.com/owner/project.git');
  await enlarge(2);
  await choose(projectClone);
  await dialog.getByRole('button', { name: '手元のクローンを選ぶ', exact: true }).press('Enter');
  await expect.poll(formInView).toBe(true);
  await enlarge(1);
  await dialog.getByRole('button', { name: '登録して接続', exact: true }).click();
  const project = cards().filter({ hasText: 'owner/project' });
  await expect(project.locator('.connection-state')).toHaveText('接続済み');
  await project.getByRole('button', { name: 'ブランチを切り替え', exact: true }).click();
  const switcher = page.getByRole('form', { name: 'ブランチを切り替え' });
  const branchChoice = switcher.getByRole('combobox', { name: 'ブランチ', exact: true });
  await expect(branchChoice.locator('option')).toHaveText([
    'ブランチを選んでください',
    'docs',
    'main（現在）',
  ]);
  await branchChoice.selectOption('docs');
  await switcher.getByRole('button', { name: '切り替え', exact: true }).click();
  await expect(switcher).toHaveCount(0);
  await expect(project).toContainText('owner/project · docs');
  await expect(project.getByRole('status')).toHaveText('docs に切り替えました。');
  // What a card allows is changed for its own folder alone, as the vault records it.
  const allowed = () =>
    page.evaluate(
      async (scopeId) =>
        Object.fromEntries(
          (await window.irori.cloudConnections(scopeId)).map((item) => [item.name, item.access]),
        ),
      spaces[0].scopeId,
    );
  expect(await allowed()).toEqual({ '共有 資料': 'read-write', project: 'read-only' });
  await shared().getByRole('button', { name: '読み取り専用にする', exact: true }).click();
  await expect(shared().locator('.connection-access')).toHaveText('読み取り専用');
  expect(await allowed()).toEqual({ '共有 資料': 'read-only', project: 'read-only' });
  await project.getByRole('button', { name: '編集を許可', exact: true }).click();
  await expect(project.locator('.connection-access')).toHaveText('編集可');
  expect(await allowed()).toEqual({ '共有 資料': 'read-only', project: 'read-write' });
  await checkRunHoldsClone(page);
  await quit(app);

  // After a restart, one vault's unreadable record does not stop another's folder connecting.
  const team = path.join(base, 'Box', 'チーム');
  await mkdir(team, { recursive: true });
  const teamConnection = await new CloudService(files).addLocal({
    scopeId: spaces[1].scopeId,
    path: team,
    contentsRoot: 'contents',
    name: 'チーム資料',
  });
  const localFile = path.join(spaces[0].root, '.irori/local-folders.json');
  const original = await readFile(localFile, 'utf8');
  await writeFile(localFile, '{ malformed fixture');
  app = await launch();
  page = await open();
  await expect
    .poll(() =>
      page.evaluate(
        async ([id, mountId]) =>
          (await window.irori.cloudConnections(id)).find((item) => item.mountId === mountId)?.state,
        [spaces[1].scopeId, teamConnection.mountId],
      ),
    )
    .toBe('mounted');
  expect(await readlink(path.join(spaces[1].root, 'contents', 'チーム資料'))).toBe(team);
  // The record can be read again: its connection is there, and connects by its button.
  await writeFile(localFile, original);
  await connections();
  dialog = page.getByRole('dialog', { name: 'クラウド接続' });
  await shared().getByRole('button', { name: '再接続', exact: true }).click();
  await expect(shared().locator('.connection-state')).toHaveText('接続済み');
  expect(await readlink(link)).toBe(drive);

  // Closing the last tab that has the vault leaves its folders connected (ADR 073): agents
  // outside irori go on finding them.
  await dialog.getByRole('button', { name: '閉じる', exact: true }).click();
  const tabs = page.getByRole('navigation', { name: 'ワークスペース' });
  await tabs.getByRole('button', { name: '連携確認 を閉じる', exact: true }).click();
  await expect(page.locator('.workspace-card').filter({ hasText: '連携確認' })).toBeVisible();
  await expect(tabs.getByRole('button', { name: '連携確認 を閉じる', exact: true })).toHaveCount(0);
  for (const [space, name, folder] of [
    [spaces[0], '共有 資料', drive],
    [spaces[1], 'チーム資料', team],
  ] as const) {
    const state = await page.evaluate(
      async ([id, name]) =>
        (await window.irori.cloudConnections(id)).find((item) => item.name === name)?.state,
      [space.scopeId, name] as const,
    );
    expect(state, name).toBe('mounted');
    expect(await readlink(path.join(space.root, 'contents', name))).toBe(folder);
  }

  expect(errors).toEqual([]);
  console.log(
    "Cloud UI passed: a GitHub address asked for, a folder registered and connected through a link, readable in every theme, disconnected and unregistered with its files kept, leftover links registered again or removed alone, a clone that switches branch from its card and stays as it is during a run, what a card allows changed for its folder alone, and after a restart a folder connected past another vault's unreadable record, and folders still connected once the last tab is closed. Folders on this computer only.",
  );
} finally {
  await quit(app).catch(() => {});
  await rm(base, { recursive: true, force: true }).catch(() => {});
}
