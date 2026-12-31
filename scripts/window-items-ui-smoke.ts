import { _electron as electron, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { agentIds } from '../src/domain/types';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { runSettings } from '../tests/fixtures/run-settings';

// A new device's window shows the work and, in one menu under the instruction box, how the
// conversation runs (ADR 059). Column addition, the branch and the version join it
// from the settings, each on its own; the menu's parts leave it the same way. No instruction
// is sent, so no CLI runs.
const base = await mkdtemp(path.join(tmpdir(), 'irori window items 日本語 '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const kb = path.join(base, 'KB with spaces');
await mkdir(path.join(kb, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(kb, 'Knowledge_Base', 'note.md'), '# Note\n');
const git = (...args: string[]) =>
  execFileSync('git', args, {
    cwd: kb,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'irori',
      GIT_AUTHOR_EMAIL: 'irori@example.invalid',
      GIT_COMMITTER_NAME: 'irori',
      GIT_COMMITTER_EMAIL: 'irori@example.invalid',
    },
  });
git('init', '-q', '-b', 'trunk');
git('add', '-A');
git('commit', '-q', '-m', 'Start');
await writeFile(path.join(kb, 'Knowledge_Base', 'note.md'), '# Note\n\nA change to review.\n');
await files.register(kb, '画面のKB', 'personal');
// The vault agent's column shows the access a conversation can change; the irori
// agent's is always full access (ADR 050 decision 2, amended for 0.3.22).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
// The irori agent's folder is set up, so its column is ready to take an instruction.
const home = path.join(base, 'home');
const you = path.join(home, 'irori', 'you');
await mkdir(you, { recursive: true });
await writeFile(path.join(you, 'AGENTS.md'), '# irori agent\n');
await chooseJapanese(files.dataDir);
const record = () =>
  readFile(path.join(files.dataDir, 'device-settings.json'), 'utf8')
    .then((text) => JSON.parse(text).windowItems)
    .catch(() => undefined);
const env = { ...process.env, HOME: home, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), '.'],
  env,
});
const errors: string[] = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /画面のKB/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();

  // An idle window has no agent or terminal shortcut at its foot.
  const bar = page.locator('.status-bar');
  const terminalButton = page.getByRole('button', { name: '画面のKB のターミナル', exact: true });
  await expect(bar).toContainText('画面のKB');
  await expect(bar.getByRole('button')).toHaveCount(0);
  await expect(bar).not.toContainText('trunk');
  await expect(bar.locator('.status-version')).toHaveCount(0);
  await expect(terminalButton).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: /ターミナル/ })).toHaveCount(1);

  // The review button on the vault home reveals Changes even with Files folded.
  const tree = page.getByRole('button', { name: 'ツリー', exact: true });
  const review = page.getByRole('button', { name: '確認してコミット', exact: true });
  await expect(review).toBeVisible();
  await tree.click();
  await expect(tree).toHaveAttribute('aria-pressed', 'false');
  await review.click();
  await expect(tree).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('region', { name: 'ソース管理' })).toBeVisible();
  await page.getByRole('radio', { name: 'ファイル', exact: true }).click();

  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  const column = page.locator('.agent-panel');
  const run = runSettings(column);
  const show = async (owner: string) => {
    await column.getByRole('button', { name: /^表示するエージェント/ }).click();
    await page.getByRole('menuitemradio', { name: owner }).click();
  };
  // The irori agent asks nothing: in the column it shows full access and offers no other.
  await show('irori agent');
  await expect(column.getByLabel('irori agent への指示')).toBeVisible();
  await run.access('full-access');
  await run.open();
  await expect(run.choice('フルアクセス')).toHaveAttribute('aria-checked', 'true');
  await expect(run.choice('フルアクセス')).toBeDisabled();
  await run.close();
  // The vault agent's conversation is the one whose access can change.
  await show('vault agent');
  const addColumn = column.getByRole('button', { name: '列を追加', exact: true });
  await expect(column.getByLabel('エージェントへの指示')).toBeVisible();
  await expect(column.getByRole('button', { name: '新しい会話', exact: true })).toBeVisible();
  await expect(column.getByRole('button', { name: '履歴', exact: true })).toBeVisible();
  await expect(column.getByRole('button', { name: '送信', exact: true })).toBeVisible();
  await expect(addColumn).toHaveCount(0);
  // How the conversation runs is one button: the model in use, and a menu with its parts.
  await run.model('');
  await run.access('default');
  await run.open();
  const part = (name: string) => run.menu.getByRole('group', { name, exact: true });
  await expect(part('モデル')).toBeVisible();
  await expect(part('アクセス')).toBeVisible();
  await expect(run.choice('フルアクセス')).toHaveAttribute('aria-checked', 'false');
  await run.close();
  // The CLI's version left the conversation for the settings.
  await expect(column.getByRole('button', { name: '会話と接続', exact: true })).toHaveCount(0);
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-window-default.png' });

  // The settings list every item with where it appears; one turned on joins the window at once.
  const settings = page.getByRole('button', { name: /^設定（/ });
  const sheet = page.getByRole('dialog', { name: '設定', exact: true });
  const nav = sheet.getByRole('navigation', { name: '設定の項目' });
  const entry = nav.getByRole('button', { name: '画面に出すもの' });
  const openItems = async () => {
    await settings.click();
    await entry.click();
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  };
  for (const [part, target] of [
    ['ノートの表示', 'ノート'],
    ['vault agent', 'vault agent の新しい会話'],
  ]) {
    await settings.click();
    await nav.getByRole('button', { name: part, exact: true }).click();
    const vaultSettings = sheet.getByRole('button', { name: '画面のKB の設定を開く' });
    await vaultSettings.click();
    const section = page.getByRole('region', { name: target, exact: true });
    await expect(section).toBeFocused();
    await expect(page.getByRole('heading', { name: 'vault の設定', exact: true })).toBeInViewport();
    await expect(
      page.getByRole('dialog', { name: 'vault の設定' }).getByRole('button', { name: '閉じる' }),
    ).toBeInViewport();
    await expect(section.getByRole('heading', { name: target, exact: true })).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(section).toHaveCount(0);
    // The vault's settings opened over these, which are back where they were.
    await expect(vaultSettings).toBeFocused();
    await close();
  }
  await openItems();
  const query = sheet.getByRole('searchbox', { name: '設定を検索' });
  const find = async (section: string, labels: string[]) => {
    for (const label of labels) {
      await query.fill(label);
      await expect(nav.getByRole('button', { name: section, exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
    }
  };
  await find('ノートの表示', [
    '文字の大きさ',
    '左右の余白',
    'コード支援',
    'Fold properties',
    'Side margins',
    '日次ノート',
    '日次ノートの保存パターン',
    'Default folder for new notes',
  ]);
  await find('ファイル一覧', ['隠しファイルを表示', 'Show hidden files', '.env', '.gitignore']);
  await find('ターミナル', ['既定のローカルシェル', 'Default local shell']);
  await find('レイアウト', ['パネル幅', 'Reset layout']);
  await find('アカウント', ['Git の作成者', '環境を復元', 'Restore environment']);
  await find('共通', [
    '新しい会話のアクセス',
    'Antigravity',
    'Access for new vault agent conversations',
  ]);
  await find('更新', ['更新を確認', 'Check for updates automatically']);
  await find('画面に出すもの', [
    'アクセス',
    'モデルと思考量',
    'スキル',
    '人が書いた行を伝える',
    '列を追加',
    'セッションボード',
    'ブランチ',
    'バージョン',
    'Access',
    'Model and effort',
    'thinking level',
    '人の行を伝える',
    'Skill',
    'Share human-written lines',
    'Add a column',
    'Session board',
    'Branch',
    'Version',
  ]);
  await query.fill('');
  await expect(entry).toContainText('4 / 8');
  for (const group of ['入力欄', '会話ヘッダー', '会話の横', 'ステータスバー'])
    await expect(sheet.getByRole('heading', { name: group, exact: true })).toBeVisible();
  const item = (name: string) => sheet.getByRole('switch', { name, exact: true });
  for (const name of ['アクセス', 'モデルと思考量', 'スキル', 'セッションボード'])
    await expect(item(name)).toBeChecked();
  for (const name of ['人が書いた行を伝える', '列を追加', 'ブランチ', 'バージョン'])
    await expect(item(name)).not.toBeChecked();
  await expect(sheet.getByRole('button', { name: '既定に戻す', exact: true })).toBeDisabled();
  await expect(item('ターミナル')).toHaveCount(0);
  await item('ブランチ').check();
  await expect(entry).toContainText('5 / 8');
  await expect(bar).toContainText('trunk');
  await expect.poll(record).toEqual({ branch: true });
  await item('ブランチ').uncheck();
  await expect(bar).not.toContainText('trunk');
  await expect.poll(record).toEqual({ branch: false });
  await page.screenshot({ path: 'test-results/irori-window-items.png' });

  // Everything at once, for a person who wants the whole window back.
  await sheet.getByRole('button', { name: 'すべて出す', exact: true }).click();
  await expect(entry).toContainText('8 / 8');
  await expect(sheet.getByRole('button', { name: 'すべて出す', exact: true })).toBeDisabled();
  await close();
  await expect(run.button).toBeVisible();
  await expect(addColumn).toBeVisible();
  await expect(bar).toContainText('trunk');
  await expect(bar.locator('.status-version')).toHaveText(/^\d+\.\d+\.\d+/);
  await expect(terminalButton).toBeVisible();
  await expect(page.getByRole('button', { name: /ターミナル/ })).toHaveCount(1);
  await expect.poll(async () => Object.keys(await record())).toHaveLength(8);
  await page.screenshot({ path: 'test-results/irori-window-all.png' });

  // And back to what a new device shows.
  await openItems();
  await sheet.getByRole('button', { name: '既定に戻す', exact: true }).click();
  await expect(entry).toContainText('4 / 8');
  await expect(item('スキル')).toBeChecked();
  await close();
  await expect(addColumn).toHaveCount(0);
  await expect(terminalButton).toBeVisible();
  await expect(run.button).toBeVisible();
  await expect(bar).not.toContainText('trunk');
  await expect(bar.locator('.status-version')).toHaveCount(0);

  // Each part of the menu leaves the window on its own; with neither, the button goes too.
  await openItems();
  await item('モデルと思考量').uncheck();
  await expect(entry).toContainText('3 / 8');
  await close();
  await expect(run.button).not.toHaveAccessibleName(/モデル/);
  await run.access('default');
  await run.open();
  await expect(part('モデル')).toHaveCount(0);
  await expect(part('アクセス')).toBeVisible();
  await run.close();
  await openItems();
  await item('アクセス').uncheck();
  await close();
  await expect(run.button).toHaveCount(0);

  // What is in use stays in view while its item is off. Full access is chosen in the
  // settings, and the conversation that starts in it says so (ADR 053).
  await settings.click();
  await nav.getByRole('button', { name: '共通' }).click();
  await sheet.getByRole('radio', { name: 'フルアクセス', exact: true }).check();
  // Each CLI is listed here with its version, or as not found on this device. One that is
  // found says whether an account is signed in.
  await expect(sheet.getByRole('heading', { name: 'この端末の CLI', exact: true })).toBeVisible();
  for (const name of ['Codex', 'Claude Code', 'Antigravity CLI'])
    await expect(sheet.getByText(name, { exact: true })).toBeVisible();
  await expect(sheet.getByText(/^(使えます|未ログイン|未検出|起動できません)$/)).toHaveCount(
    agentIds.length,
  );
  await close();
  await run.access('full-access');
  await expect(run.button).toContainText('フルアクセス');
  await settings.click();
  await sheet.getByRole('radio', { name: '標準（CLI の承認に従う）', exact: true }).check();
  await close();
  await expect(run.button).toHaveCount(0);

  // Opening with the shortcut updates the lane header without adding a second toggle.
  await page.keyboard.press('Control+Backquote');
  const panel = page.getByRole('region', { name: '画面のKB のターミナル' });
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');
  await expect(terminalButton).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('button')).toHaveCount(0);
  await terminalButton.click();
  await expect(panel).toHaveCount(0);
  await expect(terminalButton).toHaveAttribute('aria-pressed', 'false');

  expect(errors).toEqual([]);
  console.log(
    "Window items UI passed: default window with the conversation's menu, each item from the settings, all at once and back, full access kept in view, a single lane terminal toggle, the irori agent in full access alone. No model inference.",
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
