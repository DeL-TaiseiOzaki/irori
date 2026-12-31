import { _electron as electron, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// The settings install and update the CLIs (ADR 115). Stand-in installers put stand-in
// CLIs in a disposable home, so nothing real is fetched, installed or updated, and no
// CLI runs an instruction.
if (process.platform === 'win32') {
  console.log(
    'Providers UI executable fixtures are POSIX only; native Windows acceptance remains open.',
  );
  process.exit(0);
}
// A CLI of the person's own is never the one a button here acts on: the folders that hold
// one leave the search path, and where irori would still find one the smoke does not run.
const names = ['claude', 'codex', 'agy'];
const holdsCli = (dir: string) => names.some((name) => existsSync(path.join(dir, name)));
if (['/opt/homebrew/bin', '/usr/local/bin'].some(holdsCli)) {
  console.log('Providers UI skipped: a real CLI is installed where irori always looks.');
  process.exit(0);
}
const searchPath = (process.env.PATH ?? '')
  .split(path.delimiter)
  .filter((dir) => dir && !holdsCli(dir))
  .join(path.delimiter);

/**
 * A stand-in CLI. Its update rewrites the file, as a real one is replaced. One given
 * `account` answers for an account too; the others say nothing of one, as a version
 * without those commands does.
 */
const cli = (version: string, update: string, account = '') => `#!/bin/sh
case "$*" in
  --version) echo "${version}" ;;
  update) sleep 1; ${update} ;;
${account}  *) exit 64 ;;
esac
`;
/**
 * Codex's commands for its account: signed in while a file is there, in the folder
 * `CODEX_HOME` names when it names one. Its sign-in prints what a vendor's would,
 * waits while `codex-wait` is there and fails while `codex-refuse` is. Started as the
 * server a conversation talks to, it notes where and with which folder, and ends.
 */
const codexAccount = `  "login status") [ -e "\${CODEX_HOME:-$HOME}/codex-account" ] ;;
  login) echo "Paste this code: secret-code-123"
    [ -e "$HOME/codex-refuse" ] && exit 7
    while [ -e "$HOME/codex-wait" ]; do sleep 0.1; done
    touch "\${CODEX_HOME:-$HOME}/codex-account" ;;
  logout) rm -f "\${CODEX_HOME:-$HOME}/codex-account" ;;
  app-server*) echo "$PWD|\${CODEX_HOME:-}" >> "$HOME/codex-started"; exit 64 ;;
`;
const installer = (name: string, body: string) => `#!/bin/sh
set -e
sleep 1
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/${name}" <<'CLI'
${body}CLI
chmod +x "$HOME/.local/bin/${name}"
echo "${name} installed"
`;
const scripts: Record<string, string> = {
  '/claude.sh': installer(
    'claude',
    cli('1.0.0 (Claude Code)', `sed -i.bak 's/1\\.0\\.0/2.0.0/' "$0"; echo "Updated"`),
  ),
  // Fails the first time, in its own words, and works the second.
  '/codex.sh': `#!/bin/sh
if [ ! -e "$HOME/codex-tried" ]; then
  touch "$HOME/codex-tried"
  sleep 1
  echo "Downloading Codex" >&2
  echo "This system is not supported yet" >&2
  exit 3
fi
${installer('codex', cli('codex-cli 0.1.0', 'echo "Up to date"', codexAccount)).replace('#!/bin/sh\n', '')}`,
  // Waits to be let go on once the smoke asks it to, so that it is at work for sure.
  '/agy.sh': `#!/bin/sh
while [ -e "$HOME/agy-wait" ] && [ ! -e "$HOME/agy-go" ]; do sleep 0.1; done
${installer('agy', cli('3.1.0', 'echo "Already the latest"')).replace('#!/bin/sh\n', '')}`,
};
const server = createServer((request, response) => {
  const script = scripts[request.url ?? ''];
  if (script === undefined) response.writeHead(404).end();
  else response.writeHead(200, { 'content-type': 'text/plain' }).end(script);
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const base = await mkdtemp(path.join(tmpdir(), 'irori providers UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const kb = path.join(base, 'KB');
await mkdir(path.join(kb, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(kb, 'Knowledge_Base', 'note.md'), '# Note\n');
await files.register(kb, '画面のKB', 'personal');
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const home = path.join(base, 'home');
await mkdir(home);
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: home,
  PATH: searchPath,
  IRORI_DATA_DIR: files.dataDir,
  IRORI_TEST_CLI_INSTALLERS: JSON.stringify({
    claude: { url: `${address}/claude.sh`, shell: 'sh' },
    codex: { url: `${address}/codex.sh`, shell: 'sh' },
    antigravity: { url: `${address}/agy.sh`, shell: 'sh' },
  }),
} as Record<string, string>;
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

  // With no CLI on this device, the agent's column says the one it would run is missing.
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  const missing = page.locator('.agent-panel').getByText(/^CLI が見つかりません/);
  await expect(missing).toBeVisible();

  await page.getByRole('button', { name: /^設定（/ }).click();
  const sheet = page.getByRole('dialog', { name: '設定', exact: true });
  const nav = sheet.getByRole('navigation', { name: '設定の項目' });
  await nav.getByRole('button', { name: '共通' }).click();
  await expect(sheet.getByRole('heading', { name: 'この端末の CLI', exact: true })).toBeVisible();
  const row = (name: string) =>
    sheet.locator('.settings-item').filter({ has: page.getByText(name, { exact: true }) });
  const button = (name: string, label: string) =>
    sheet.getByRole('button', { name: `${name}: ${label}`, exact: true });

  // Each CLI that is not found offers its installer; the hint is the command it runs.
  for (const [name, script] of [
    ['Claude Code', 'claude.sh'],
    ['Codex', 'codex.sh'],
    ['Antigravity CLI', 'agy.sh'],
  ] as const) {
    await expect(row(name)).toContainText('未検出');
    await expect(button(name, 'インストール')).toHaveAttribute(
      'title',
      `curl -fsSL ${address}/${script} | sh`,
    );
  }
  // No sentence explains the list: a row is its name, its state and its button.
  await expect(
    sheet
      .locator('.settings-block')
      .filter({ has: page.getByText('Antigravity CLI', { exact: true }) })
      .locator('p'),
  ).toHaveCount(0);
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-providers-missing.png' });

  // Installing shows on the button while it runs, then the version the CLI answers.
  await button('Claude Code', 'インストール').click();
  await expect(button('Claude Code', 'インストール中…')).toBeDisabled();
  await expect(button('Claude Code', '更新')).toBeEnabled();
  await expect(row('Claude Code')).toContainText('1.0.0');
  await expect(row('Claude Code')).toContainText('使えます');
  await expect(row('Claude Code')).not.toContainText('Claude Code)');
  await expect(button('Claude Code', '更新')).toHaveAttribute('title', 'claude update');
  // The others are as they were.
  await expect(row('Codex')).toContainText('未検出');

  // A failed installer says so under its row, its own words folded; the row can be tried
  // again. It failed while another part of the settings was on show, and is still said.
  await button('Codex', 'インストール').click();
  await nav.getByRole('button', { name: '言語とテーマ' }).click();
  await expect(sheet.getByRole('heading', { name: 'この端末の CLI', exact: true })).toHaveCount(0);
  await page.waitForTimeout(1500);
  await nav.getByRole('button', { name: '共通' }).click();
  const failure = row('Codex').getByRole('alert');
  await expect(failure).toContainText('Codex のインストーラーが失敗しました（終了コード 3）。');
  await expect(failure.locator('pre')).toHaveText(
    'Downloading Codex\nThis system is not supported yet',
  );
  await expect(row('Codex')).toContainText('未検出');
  await page.screenshot({ path: 'test-results/irori-providers-failed.png' });
  await button('Codex', 'インストール').click();
  await expect(button('Codex', '更新')).toBeEnabled();
  await expect(failure).toHaveCount(0);
  await expect(row('Codex')).toContainText('0.1.0');
  await expect(row('Codex')).not.toContainText('codex-cli');

  // Codex says nobody is signed in: its row says so and offers its own sign-in, whose
  // hint is the command. A CLI that says nothing of an account is offered none.
  await expect(row('Codex').getByRole('status')).toHaveText('未ログイン');
  await expect(button('Codex', 'ログイン')).toHaveAttribute('title', 'codex login');
  await expect(row('Claude Code').getByRole('button')).toHaveCount(1);
  // The account's button changes what it does in place, and takes no press just after.
  const account = async (label: string) => {
    await expect(button('Codex', label)).toBeEnabled();
    await page.waitForTimeout(800);
    await button('Codex', label).click();
  };
  // An update of a CLI nobody is signed in to still says what it came to.
  await button('Codex', '更新').click();
  await expect(row('Codex').getByRole('status')).toHaveText('変更なし');
  await expect(button('Codex', 'ログイン')).toBeEnabled();
  // The sign-in waits for the person in their browser: the row says so, and it can be given
  // up. The second press of a double click is not taken as giving it up.
  await writeFile(path.join(home, 'codex-wait'), '');
  await button('Codex', 'ログイン').dblclick();
  await expect(row('Codex').getByRole('status')).toHaveText('ログイン中…');
  await expect(button('Codex', '更新')).toBeDisabled();
  await expect(button('Claude Code', '更新')).toBeEnabled();
  await page.screenshot({ path: 'test-results/irori-providers-signing-in.png' });
  await page.waitForTimeout(800);
  await expect(row('Codex').getByRole('status')).toHaveText('ログイン中…');
  await button('Codex', '中止').click();
  await expect(row('Codex').getByRole('status')).toHaveText('未ログイン');
  await expect(row('Codex').getByRole('alert')).toHaveCount(0);
  await expect(button('Codex', '更新')).toBeEnabled();
  // One that ends with an account signed in: the row offers the sign-out.
  await unlink(path.join(home, 'codex-wait'));
  await account('ログイン');
  await expect(button('Codex', 'ログアウト')).toHaveAttribute('title', 'codex logout');
  await expect(row('Codex').getByRole('status')).toHaveText('使えます');
  await account('ログアウト');
  await expect(row('Codex').getByRole('status')).toHaveText('未ログイン');
  // One that fails says so with the command to see why: nothing the CLI printed is shown.
  await writeFile(path.join(home, 'codex-refuse'), '');
  await account('ログイン');
  const refused = row('Codex').getByRole('alert');
  await expect(refused).toContainText('Codex にログインできませんでした（終了コード 7）。');
  await expect(refused.locator('pre')).toHaveText('codex login');
  await expect(row('Codex')).not.toContainText('secret-code');
  await unlink(path.join(home, 'codex-refuse'));
  await account('ログイン');
  await expect(button('Codex', 'ログアウト')).toBeEnabled();
  await expect(refused).toHaveCount(0);

  // A further account of a CLI that takes several: added from the row's menu under a
  // name the person gives, and shown under the CLI by that name. The Antigravity CLI
  // has one account, and a CLI that says nothing of its account is offered none.
  const more = (name: string) => sheet.getByRole('button', { name: `${name} の操作`, exact: true });
  await expect(more('Claude Code')).toHaveCount(0);
  await more('Codex').click();
  await page.getByRole('menuitem', { name: 'アカウントを追加', exact: true }).click();
  const naming = sheet.getByRole('textbox', { name: 'Codex: アカウントの名前' });
  await expect(naming).toBeFocused();
  await expect(sheet.getByRole('button', { name: '追加', exact: true })).toBeDisabled();
  // Escape closes the field, not the settings.
  await naming.press('Escape');
  await expect(naming).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await more('Codex').click();
  await page.getByRole('menuitem', { name: 'アカウントを追加', exact: true }).click();
  await naming.fill('仕事用');
  await naming.press('Enter');
  const further = (name: string) =>
    row('Codex')
      .locator('.cli-account')
      .filter({ has: page.getByText(name, { exact: true }) });
  const own = row('Codex').locator('.settings-row').first().getByRole('status');
  // Nobody is signed in to it: the CLI's own account is as it was.
  await expect(further('仕事用').getByRole('status')).toHaveText('未ログイン');
  await expect(own).toHaveText('使えます');
  // No sentence explains the rows: each is its name, its state and its buttons.
  await expect(row('Codex').locator('p:not(.settings-description)')).toHaveCount(0);
  const its = (name: string, label: string) =>
    sheet.getByRole('button', { name: `Codex（${name}）: ${label}`, exact: true });
  await expect(its('仕事用', 'ログイン')).toHaveAttribute('title', 'codex login');
  // Its sign-in is the CLI's own, in its own folder: it waits, can be given up, and
  // leaves the CLI's own account signed in.
  await writeFile(path.join(home, 'codex-wait'), '');
  await its('仕事用', 'ログイン').click();
  await expect(further('仕事用').getByRole('status')).toHaveText('ログイン中…');
  await expect(own).toHaveText('使えます');
  await expect(button('Codex', 'ログアウト')).toBeDisabled();
  await page.screenshot({ path: 'test-results/irori-providers-account-signing-in.png' });
  await page.waitForTimeout(800);
  await its('仕事用', '中止').click();
  await expect(further('仕事用').getByRole('status')).toHaveText('未ログイン');
  await unlink(path.join(home, 'codex-wait'));
  await expect(its('仕事用', 'ログイン')).toBeEnabled();
  await page.waitForTimeout(800);
  await its('仕事用', 'ログイン').click();
  await expect(further('仕事用').getByRole('status')).toHaveText('使えます');
  await expect(its('仕事用', 'ログアウト')).toBeEnabled();
  expect(existsSync(path.join(home, 'codex-account'))).toBe(true);
  // A second name that is the first's is refused under the rows, and stays in the field.
  await more('Codex').click();
  await page.getByRole('menuitem', { name: 'アカウントを追加', exact: true }).click();
  await naming.fill('仕事用');
  await naming.press('Enter');
  await expect(row('Codex').getByRole('alert')).toContainText(
    '「仕事用」という名前のアカウントはすでにあります。',
  );
  await expect(naming).toHaveValue('仕事用');
  await naming.fill('個人');
  await naming.press('Enter');
  await expect(row('Codex').getByRole('alert')).toHaveCount(0);
  await expect(further('個人').getByRole('status')).toHaveText('未ログイン');
  // Named again in the place of its row.
  await sheet.getByRole('button', { name: 'Codex（個人） の操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '名前を変更', exact: true }).click();
  await expect(naming).toHaveValue('個人');
  await naming.fill('検証');
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(further('検証')).toBeVisible();
  await expect(further('個人')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-providers-accounts.png' });

  // A conversation of that CLI chooses its account in its own menu, and its button names
  // a further one in use. A CLI with its own account alone offers no such choice.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const panel = page.locator('.agent-panel');
  const settings = panel.getByRole('button', { name: /^会話の設定（/ });
  await expect(settings).toHaveAccessibleName(/アカウント: 既定/);
  await settings.click();
  const choice = page.getByRole('group', { name: 'アカウント', exact: true });
  await expect(choice.getByRole('menuitemradio')).toHaveText(['既定', '仕事用', '検証']);
  await expect(choice.getByRole('menuitemradio', { name: '既定' })).toBeChecked();
  await choice.getByRole('menuitemradio', { name: '仕事用' }).click();
  await expect(choice.getByRole('menuitemradio', { name: '仕事用' })).toBeChecked();
  await page.screenshot({ path: 'test-results/irori-providers-conversation-account.png' });
  await page.keyboard.press('Escape');
  await expect(settings).toHaveAccessibleName(/アカウント: 仕事用/);
  await expect(settings.locator('.composer-settings-account')).toHaveText('仕事用');
  // An instruction starts the CLI in the vault with the account's folder named. The
  // stand-in is no server: it notes how it was started and ends, which the column says.
  await panel.getByRole('textbox', { name: 'エージェントへの指示' }).fill('アカウントで実行');
  await panel.getByRole('button', { name: '送信', exact: true }).click();
  const started = async () =>
    (await readFile(path.join(home, 'codex-started'), 'utf8').catch(() => ''))
      .split('\n')
      .filter((line) => line && !line.startsWith(`${home}|`))
      .map((line) => line.split('|')[1]);
  await expect
    .poll(started)
    .toEqual([expect.stringMatching(/[\\/]cli-accounts[\\/][0-9a-f-]{36}$/)]);
  // The run ends there, and the conversation keeps the account it took.
  await expect(panel.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await expect(settings).toHaveAccessibleName(/アカウント: 仕事用/);
  await expect(settings.locator('.composer-settings-account')).toHaveText('仕事用');
  // The vault's next conversation starts with the account the vault was last used with:
  // its menu names it before anything is sent.
  const tabs = panel.getByRole('tablist', { name: '開いている会話' });
  await panel.getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(tabs.getByRole('tab', { name: '新しい会話', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(settings).toHaveAccessibleName(/アカウント: 仕事用/);
  await expect(settings.locator('.composer-settings-account')).toHaveText('仕事用');
  // It keeps what it showed. The first conversation is given another account meanwhile,
  // which is then the one the vault was last used with.
  await tabs.getByRole('tab', { name: 'アカウントで実行' }).click();
  await expect(panel.locator('.message.user')).toHaveText(['アカウントで実行']);
  await settings.click();
  await choice.getByRole('menuitemradio', { name: '検証' }).click();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveAccessibleName(/アカウント: 検証/);
  await panel.getByRole('textbox', { name: 'エージェントへの指示' }).fill('別のアカウントで実行');
  await panel.getByRole('button', { name: '送信', exact: true }).click();
  await expect.poll(async () => (await started()).length).toBe(2);
  await expect(panel.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await tabs.getByRole('tab', { name: '新しい会話', exact: true }).click();
  await expect(panel.locator('.message.user')).toHaveCount(0);
  await expect(settings).toHaveAccessibleName(/アカウント: 仕事用/);
  await panel.getByRole('textbox', { name: 'エージェントへの指示' }).fill('新しい会話で実行');
  await panel.getByRole('button', { name: '送信', exact: true }).click();
  await expect.poll(async () => (await started()).length).toBe(3);
  const [folder, other, third] = await started();
  expect(other).not.toBe(folder);
  expect(third).toBe(folder);
  await expect(panel.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await expect(settings).toHaveAccessibleName(/アカウント: 仕事用/);

  // Removed from its row's menu after being asked once, in the row's place. Turned back
  // from, the account and its folder stay, and so do the settings.
  await page.getByRole('button', { name: /^設定（/ }).click();
  await sheet.getByRole('button', { name: 'Codex（仕事用） の操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '削除', exact: true }).click();
  const asking = sheet.getByRole('group', { name: 'Codex（仕事用） の削除の確認', exact: true });
  await expect(asking).toContainText(
    '「仕事用」を削除しますか？ログインと CLI のセッションも消えます。',
  );
  await expect(asking.getByRole('button', { name: '戻る', exact: true })).toBeFocused();
  await page.screenshot({ path: 'test-results/irori-providers-account-removing.png' });
  await page.keyboard.press('Escape');
  await expect(asking).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(further('仕事用')).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: 'Codex（仕事用） の操作', exact: true }),
  ).toBeFocused();
  expect(existsSync(folder)).toBe(true);
  // Confirmed, it goes with its folder: the conversation is on the CLI's own again, and
  // the last one gone leaves no choice to offer.
  await sheet.getByRole('button', { name: 'Codex（仕事用） の操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '削除', exact: true }).click();
  await asking.getByRole('button', { name: '削除する', exact: true }).click();
  await expect(further('仕事用')).toHaveCount(0);
  await expect.poll(() => existsSync(folder)).toBe(false);
  await expect(further('検証')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(settings).toHaveAccessibleName(/アカウント: 既定/);
  await expect(settings.locator('.composer-settings-account')).toHaveCount(0);
  await page.getByRole('button', { name: /^設定（/ }).click();
  await sheet.getByRole('button', { name: 'Codex（検証） の操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '削除', exact: true }).click();
  await sheet
    .getByRole('group', { name: 'Codex（検証） の削除の確認', exact: true })
    .getByRole('button', { name: '削除する', exact: true })
    .click();
  await expect(row('Codex').locator('.cli-account')).toHaveCount(0);
  await expect(own).toHaveText('使えます');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(settings).not.toHaveAccessibleName(/アカウント/);
  await page.getByRole('button', { name: /^設定（/ }).click();

  // An update that leaves another version says so, and shows it.
  await button('Claude Code', '更新').click();
  await expect(button('Claude Code', '更新中…')).toBeDisabled();
  await expect(row('Claude Code').getByRole('status')).toHaveText('更新しました');
  await expect(row('Claude Code')).toContainText('2.0.0');
  // One that leaves the same version says that.
  await button('Antigravity CLI', 'インストール').click();
  await expect(row('Antigravity CLI')).toContainText('3.1.0');
  await button('Antigravity CLI', '更新').click();
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('変更なし');
  await expect(row('Antigravity CLI')).toContainText('3.1.0');
  await page.screenshot({ path: 'test-results/irori-providers.png' });
  // Another part and back, with the settings still open: what the updates came to is still said.
  await nav.getByRole('button', { name: '言語とテーマ' }).click();
  await nav.getByRole('button', { name: '共通' }).click();
  await expect(row('Claude Code').getByRole('status')).toHaveText('更新しました');
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('変更なし');

  // Closing the settings and opening them reads the list again; what was shown is not shown twice.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  // The column offers the CLI at once, with no restart.
  await expect(missing).toHaveCount(0);
  await page.getByRole('button', { name: /^設定（/ }).click();
  for (const name of ['Claude Code', 'Codex', 'Antigravity CLI'])
    await expect(row(name).getByRole('status')).toHaveText('使えます');
  // A sign-out made in a terminal shows when the settings are opened again.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await unlink(path.join(home, 'codex-account'));
  await page.getByRole('button', { name: /^設定（/ }).click();
  await expect(row('Codex').getByRole('status')).toHaveText('未ログイン');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await writeFile(path.join(home, 'codex-account'), '');
  await page.getByRole('button', { name: /^設定（/ }).click();
  await expect(row('Codex').getByRole('status')).toHaveText('使えます');

  // A CLI that is there but does not start is not called missing, and is offered its
  // update, not its installer, which would not run over it.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await writeFile(
    path.join(home, '.local', 'bin', 'agy'),
    '#!/bin/sh\necho "agy: cannot start" >&2\nexit 1\n',
  );
  await page.getByRole('button', { name: /^設定（/ }).click();
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('起動できません');
  await expect(button('Antigravity CLI', '更新')).toHaveAttribute('title', 'agy update');
  await expect(button('Antigravity CLI', 'インストール')).toHaveCount(0);
  await button('Antigravity CLI', '更新').click();
  await expect(row('Antigravity CLI').getByRole('alert')).toContainText(
    'Antigravity CLI の更新が失敗しました（終了コード 1）。',
  );
  await expect(row('Antigravity CLI').getByRole('alert').locator('pre')).toHaveText(
    'agy: cannot start',
  );
  // Gone from the search path, it is missing again and its installer is offered.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await unlink(path.join(home, '.local', 'bin', 'agy'));
  await page.getByRole('button', { name: /^設定（/ }).click();
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('未検出');
  await expect(button('Antigravity CLI', 'インストール')).toBeEnabled();
  await expect(row('Antigravity CLI').getByRole('alert')).toHaveCount(0);

  // Closing the window while an installer runs asks first, and going back leaves it running.
  await app.evaluate(({ dialog }) => {
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    dialog.showMessageBox = (async (_window: unknown, options: { message: string }) => {
      asked.push(options.message);
      return { response: 0, checkboxChecked: false };
    }) as never;
  });
  await writeFile(path.join(home, 'agy-wait'), '');
  await button('Antigravity CLI', 'インストール').click();
  await expect(button('Antigravity CLI', 'インストール中…')).toBeDisabled();
  // The row stays as it was while its installer works.
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('未検出');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked))
    .toEqual(['CLI のインストール・更新を中止して閉じますか？']);
  await expect(button('Antigravity CLI', 'インストール中…')).toBeDisabled();
  await writeFile(path.join(home, 'agy-go'), '');
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('使えます');
  await expect(row('Antigravity CLI')).toContainText('3.1.0');

  // An update that fails after the settings were closed is said by the window, and the
  // row says it, with the program's own words, when the settings are opened; once.
  await writeFile(
    path.join(home, '.local', 'bin', 'claude'),
    '#!/bin/sh\nif [ "$1" = update ]; then sleep 1; echo "No connection" >&2; exit 7; fi\necho "2.0.0 (Claude Code)"\n',
  );
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: /^設定（/ }).click();
  await button('Claude Code', '更新').click();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const banner = page.locator('.error[role="alert"]');
  await expect(banner).toContainText('Claude Code の更新が失敗しました（終了コード 7）。');
  await expect(banner).not.toContainText('No connection');
  await banner.getByRole('button', { name: '閉じる' }).click();
  await page.getByRole('button', { name: /^設定（/ }).click();
  await expect(row('Claude Code').getByRole('alert').locator('pre')).toHaveText('No connection');
  await expect(row('Claude Code').getByRole('status')).toHaveText('使えます');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: /^設定（/ }).click();
  await expect(row('Claude Code')).toContainText('2.0.0');
  await expect(row('Claude Code').getByRole('alert')).toHaveCount(0);

  expect(errors).toEqual([]);
  console.log(
    'Providers UI passed: three CLIs not found, installed by stand-in installers, a failed installer shown after another part was on show and tried again, a sign-in given up, one that signs in, a sign-out and a sign-in that fails with none of the CLI output, a sign-out made elsewhere shown on opening, a further account added under a name, signed in to apart from the first, named again, chosen in the menu of a conversation, taken by the next conversation of the vault and kept by it while another conversation changed accounts, and removed after a question turned back from once, an update that changes the version and one that does not, a CLI that does not start offered its update, closing the window during an installer asking first, a failure after the settings closed said by the window and then by its row, the column offering the CLI at once. Nothing real installed; no model inference.',
  );
} finally {
  await app.close();
  server.close();
  await rm(base, { recursive: true, force: true });
}
