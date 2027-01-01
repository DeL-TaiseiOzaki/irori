import { _electron as electron, type Locator } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

// The settings install and update the CLIs, and sign in to them and out (ADR 115).
// Stand-in installers put stand-in CLIs in a disposable home, so nothing real is fetched,
// installed, updated or signed in to, and no CLI runs an instruction.
if (process.platform === 'win32')
  skip('Providers UI executable fixtures are POSIX only; native Windows acceptance remains open.');
// A CLI of the person's own is never the one a button here acts on: the folders that hold
// one leave the search path, and where irori would still find one the smoke does not run.
const names = ['claude', 'codex', 'agy'];
const holdsCli = (dir: string) => names.some((name) => existsSync(path.join(dir, name)));
if (['/opt/homebrew/bin', '/usr/local/bin'].some(holdsCli))
  skip('Providers UI: a real CLI is installed where irori always looks.');
const searchPath = (process.env.PATH ?? '')
  .split(path.delimiter)
  .filter((dir) => dir && !holdsCli(dir))
  .join(path.delimiter);

/** What every stand-in does first: it is at work until the smoke lets it go on. */
const work = 'while [ -e "$HOME/hold" ]; do sleep 0.05; done';
/**
 * A stand-in CLI. Its update rewrites the file, as a real one is replaced. One given
 * `account` answers for an account too; the others say nothing of one, as a version
 * without those commands does.
 */
const cli = (version: string, update: string, account = '') => `#!/bin/sh
case "$*" in
  --version) echo "${version}" ;;
  update) ${work}; ${update} ;;
${account}  *) exit 64 ;;
esac
`;
/**
 * Codex's commands for its account: signed in while a file is there, in the folder
 * `CODEX_HOME` names when it names one. Started as the server a conversation talks to, it
 * notes where and with which folder, and ends.
 */
const codexAccount = `  "login status") [ -e "\${CODEX_HOME:-$HOME}/codex-account" ] ;;
  login) [ -e "$HOME/codex-refuse" ] && exit 7
    ${work}; touch "\${CODEX_HOME:-$HOME}/codex-account" ;;
  logout) ${work}; rm "\${CODEX_HOME:-$HOME}/codex-account" ;;
  app-server*) echo "$PWD|\${CODEX_HOME:-}" >> "$HOME/codex-started"; exit 64 ;;
`;
const installer = (name: string, body: string) => `#!/bin/sh
set -e
${work}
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
  ${work}
  echo "Downloading Codex" >&2
  echo "This system is not supported yet" >&2
  exit 3
fi
${installer('codex', cli('codex-cli 0.1.0', 'echo "Up to date"', codexAccount)).replace('#!/bin/sh\n', '')}`,
  '/agy.sh': installer('agy', cli('3.1.0', 'echo "Already the latest"')),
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
/** Keeps what is started next at work, and lets it go on once its busy state was seen. */
const held = path.join(home, 'hold');
const hold = () => writeFile(held, '');
const letGo = () => rm(held, { force: true });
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
  args: [
    ...(process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
    ...holdingRequests,
    '.',
  ],
  env,
});
const requests = windowRequests(() => app);
const errors: string[] = [];
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /画面のKB/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();

  // With no CLI on this device, the agent's column says the one it would run is missing.
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  const missing = page.locator('.agent-panel').getByText(/^CLI が見つかりません/);
  await expect(missing).toBeVisible();
  // So does a second window's, which is left as it is while the first one installs.
  const [beside] = await Promise.all([
    app.waitForEvent('window'),
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('new-window')!.click()),
  ]);
  beside.on('pageerror', (error) => errors.push(String(error)));
  await beside.locator('.workspace-card').filter({ hasText: '画面のKB' }).click();
  await beside.getByRole('button', { name: 'エージェント', exact: true }).click();
  const missingBeside = beside.locator('.agent-panel').getByText(/^CLI が見つかりません/);
  await expect(missingBeside).toBeVisible();
  await page.bringToFront();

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
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-providers-missing.png' });

  // Installing shows on the button while it runs, then the version the CLI answers.
  await hold();
  await button('Claude Code', 'インストール').click();
  await expect(button('Claude Code', 'インストール中…')).toBeDisabled();
  await letGo();
  await expect(button('Claude Code', '更新')).toBeEnabled();
  await expect(row('Claude Code')).toContainText('1.0.0');
  await expect(row('Claude Code')).toContainText('使えます');
  await expect(row('Claude Code')).not.toContainText('Claude Code)');
  await expect(button('Claude Code', '更新')).toHaveAttribute('title', 'claude update');

  // A failed installer says so under its row, its own words folded; the row can be tried
  // again. It failed while another part of the settings was on show, as the window's banner
  // says then, and is still said.
  const banner = page.locator('.error[role="alert"]');
  await hold();
  await button('Codex', 'インストール').click();
  await nav.getByRole('button', { name: '言語とテーマ' }).click();
  await expect(sheet.getByRole('heading', { name: 'この端末の CLI', exact: true })).toHaveCount(0);
  await letGo();
  await expect(banner).toContainText('Codex のインストーラーが失敗しました（終了コード 3）。');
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
  // The second window, whose column is on Codex, offers it too, with nothing done there.
  await expect(missingBeside).toHaveCount(0);
  await beside.close();

  // Codex says that nobody is signed in: its row says so and offers its own sign-in, whose
  // hint is the command. A CLI that says nothing of an account is offered none.
  const status = row('Codex').getByRole('status');
  await expect(status).toHaveText('未ログイン');
  await expect(button('Codex', 'ログイン')).toHaveAttribute('title', 'codex login');
  await expect(row('Claude Code').getByRole('button')).toHaveCount(1);
  // What an update came to is said also of a CLI nobody is signed in to: here, that it
  // left the same version.
  await button('Codex', '更新').click();
  await expect(status).toHaveText('変更なし');
  // A sign-in waits for the person in their browser, and the button turns into the one that
  // gives it up. The second press of a double click is not taken as that.
  await hold();
  await button('Codex', 'ログイン').dblclick();
  await expect(status).toHaveText('ログイン中…');
  await expect(button('Codex', '中止')).toBeEnabled();
  await expect(button('Codex', '更新')).toBeDisabled();
  await page.screenshot({ path: 'test-results/irori-providers-signing-in.png' });
  await letGo();
  await expect(button('Codex', 'ログアウト')).toHaveAttribute('title', 'codex logout');
  await expect(status).toHaveText('使えます');
  expect(await requests.asked('stopProviderSignIn')).toBe(0);
  // The account's button takes no press just after it has turned into another, and shows no
  // sign of that: it is pressed until irori is asked.
  const press = async (target: Locator, method: string) => {
    const before = await requests.asked(method);
    await expect
      .poll(async () => {
        if (await target.isVisible()) await target.click();
        return requests.asked(method);
      })
      .toBeGreaterThan(before);
  };
  await hold();
  await press(button('Codex', 'ログアウト'), 'signOutProvider');
  await expect(button('Codex', 'ログアウト中…')).toBeDisabled();
  await letGo();
  await expect(status).toHaveText('未ログイン');
  // One given up has not failed.
  await hold();
  await press(button('Codex', 'ログイン'), 'signInProvider');
  await press(button('Codex', '中止'), 'stopProviderSignIn');
  await expect(status).toHaveText('未ログイン');
  await expect(button('Codex', '更新')).toBeEnabled();
  await expect(failure).toHaveCount(0);
  await letGo();
  // One that fails says so, with the command to see why in place of the CLI's own words.
  await writeFile(path.join(home, 'codex-refuse'), '');
  await press(button('Codex', 'ログイン'), 'signInProvider');
  await expect(failure).toContainText('Codex にログインできませんでした（終了コード 7）。');
  await expect(failure.locator('pre')).toHaveText('codex login');

  // A further account of a CLI that takes several is added from the row's menu under a name
  // the person gives. The field takes the keys: Escape closes it, not the settings.
  const add = async () => {
    await sheet.getByRole('button', { name: 'Codex の操作', exact: true }).click();
    await page.getByRole('menuitem', { name: 'アカウントを追加', exact: true }).click();
  };
  const naming = sheet.getByRole('textbox', { name: 'Codex: アカウントの名前' });
  await add();
  await expect(naming).toBeFocused();
  await expect(sheet.getByRole('button', { name: '追加', exact: true })).toBeDisabled();
  await naming.press('Escape');
  await expect(naming).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await add();
  await naming.fill('仕事用');
  await naming.press('Enter');
  const account = (name: string) =>
    row('Codex')
      .locator('.cli-account')
      .filter({ has: page.getByText(name, { exact: true }) });
  const accountButton = (name: string, label: string) =>
    sheet.getByRole('button', { name: `Codex（${name}）: ${label}`, exact: true });
  const own = row('Codex').locator('.settings-row').first().getByRole('status');
  await expect(account('仕事用').getByRole('status')).toHaveText('未ログイン');
  // Its button has no hint: the bare command is the CLI's own account's.
  await expect(accountButton('仕事用', 'ログイン')).not.toHaveAttribute('title');
  // It is signed in to on its own row, where that can be given up, and the CLI's own account
  // stays as it was.
  await rm(path.join(home, 'codex-refuse'));
  await hold();
  await accountButton('仕事用', 'ログイン').click();
  await expect(account('仕事用').getByRole('status')).toHaveText('ログイン中…');
  await expect(own).toHaveText('未ログイン');
  await expect(button('Codex', 'ログイン')).toBeDisabled();
  await page.screenshot({ path: 'test-results/irori-providers-account-signing-in.png' });
  await press(accountButton('仕事用', '中止'), 'stopProviderSignIn');
  await expect(account('仕事用').getByRole('status')).toHaveText('未ログイン');
  await letGo();
  await press(accountButton('仕事用', 'ログイン'), 'signInProvider');
  await expect(accountButton('仕事用', 'ログアウト')).toBeEnabled();
  await expect(account('仕事用').getByRole('status')).toHaveText('使えます');
  await expect(own).toHaveText('未ログイン');
  // A name that is not taken is said under the field, and stays in it to be mended.
  await add();
  await naming.fill('仕事用');
  await naming.press('Enter');
  await expect(failure).toContainText('「仕事用」という名前のアカウントはすでにあります。');
  await expect(naming).toHaveValue('仕事用');
  await naming.fill('個人');
  await naming.press('Enter');
  await expect(failure).toHaveCount(0);
  await expect(account('個人').getByRole('status')).toHaveText('未ログイン');
  // Named again in the place of its row.
  const onAccount = async (name: string, action: string) => {
    await sheet.getByRole('button', { name: `Codex（${name}） の操作`, exact: true }).click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  await onAccount('個人', '名前を変更');
  await expect(naming).toHaveValue('個人');
  await naming.fill('検証');
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  await expect(account('検証')).toBeVisible();
  await expect(account('個人')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-providers-accounts.png' });

  // A conversation chooses its account in its own menu, and its button names a further one.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const panel = page.locator('.agent-panel');
  const settings = panel.getByRole('button', { name: /^会話の設定（/ });
  const shown = settings.locator('.composer-settings-account');
  const choice = page.getByRole('group', { name: 'アカウント', exact: true });
  const choose = async (name: string) => {
    await settings.click();
    await choice.getByRole('menuitemradio', { name, exact: true }).click();
    await expect(choice.getByRole('menuitemradio', { name, exact: true })).toBeChecked();
  };
  await expect(settings).toHaveAccessibleName(/アカウント: 既定/);
  await settings.click();
  await expect(choice.getByRole('menuitemradio')).toHaveText(['既定', '仕事用', '検証']);
  await expect(choice.getByRole('menuitemradio', { name: '既定' })).toBeChecked();
  await page.keyboard.press('Escape');
  await choose('仕事用');
  await page.screenshot({ path: 'test-results/irori-providers-conversation-account.png' });
  await page.keyboard.press('Escape');
  await expect(settings).toHaveAccessibleName(/アカウント: 仕事用/);
  await expect(shown).toHaveText('仕事用');
  // An instruction starts the CLI in the vault with the account's folder named. The stand-in
  // is no server: it notes how it was started and ends, and the run with it.
  const started = async () =>
    (await readFile(path.join(home, 'codex-started'), 'utf8').catch(() => ''))
      .split('\n')
      .map((line) => line.split('|'))
      .filter(([cwd]) => path.basename(cwd) === 'KB')
      .map(([, folder]) => folder);
  const send = async (prompt: string, runs: number) => {
    await panel.getByRole('textbox', { name: 'エージェントへの指示' }).fill(prompt);
    await panel.getByRole('button', { name: '送信', exact: true }).click();
    await expect(panel.locator('.message.user').filter({ hasText: prompt })).toBeVisible();
    await expect.poll(async () => (await started()).length).toBe(runs);
    await expect(panel.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  };
  await send('アカウントで実行', 1);
  const [folder] = await started();
  expect(folder).toMatch(/[\\/]cli-accounts[\\/][0-9a-f-]{36}$/);
  await expect(shown).toHaveText('仕事用');
  // The vault's next conversation shows the account the vault was last used with, and keeps
  // it while the first one takes another.
  const tabs = panel.getByRole('tablist', { name: '開いている会話' });
  const fresh = tabs.getByRole('tab', { name: '新しい会話', exact: true });
  await panel.getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(fresh).toHaveAttribute('aria-selected', 'true');
  await expect(shown).toHaveText('仕事用');
  await tabs.getByRole('tab', { name: 'アカウントで実行' }).click();
  await expect(panel.locator('.message.user')).toHaveText(['アカウントで実行']);
  await choose('検証');
  await page.keyboard.press('Escape');
  await expect(shown).toHaveText('検証');
  await send('別のアカウントで実行', 2);
  await fresh.click();
  await expect(panel.locator('.message.user')).toHaveCount(0);
  await expect(shown).toHaveText('仕事用');
  await send('新しい会話で実行', 3);
  const [, other, third] = await started();
  expect(other).toMatch(/[\\/]cli-accounts[\\/][0-9a-f-]{36}$/);
  expect(other).not.toBe(folder);
  expect(third).toBe(folder);

  // Removing an account asks once, in the place of its row. Escape turns back from the
  // question, not from the settings, and the account and its folder stay.
  await page.getByRole('button', { name: /^設定（/ }).click();
  await onAccount('仕事用', '削除');
  const asking = (name: string) =>
    sheet.getByRole('group', { name: `Codex（${name}） の削除の確認`, exact: true });
  await expect(asking('仕事用')).toContainText(
    '「仕事用」を削除しますか？ログインと CLI のセッションも消えます。',
  );
  await expect(asking('仕事用').getByRole('button', { name: '戻る', exact: true })).toBeFocused();
  await page.screenshot({ path: 'test-results/irori-providers-account-removing.png' });
  await page.keyboard.press('Escape');
  await expect(asking('仕事用')).toHaveCount(0);
  await expect(account('仕事用')).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: 'Codex（仕事用） の操作', exact: true }),
  ).toBeFocused();
  expect(existsSync(folder)).toBe(true);
  // Confirmed, it goes with its folder, and its conversation is on the CLI's own again.
  const remove = async (name: string) => {
    await onAccount(name, '削除');
    await asking(name).getByRole('button', { name: '削除する', exact: true }).click();
    await expect(account(name)).toHaveCount(0);
  };
  await remove('仕事用');
  await expect.poll(() => existsSync(folder)).toBe(false);
  await expect(account('検証')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(settings).toHaveAccessibleName(/アカウント: 既定/);
  await expect(shown).toHaveCount(0);
  // With the last one gone, a conversation is offered no account.
  await page.getByRole('button', { name: /^設定（/ }).click();
  await remove('検証');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(settings).not.toHaveAccessibleName(/アカウント/);
  await page.getByRole('button', { name: /^設定（/ }).click();

  // An update that leaves another version says so, and shows it.
  await hold();
  await button('Claude Code', '更新').click();
  await expect(button('Claude Code', '更新中…')).toBeDisabled();
  // Its files come and go meanwhile. Read again while the program is away, and another CLI
  // there, which shows that it was read, the row stays as it was.
  const installed = (name: string) => path.join(home, '.local', 'bin', name);
  await rename(installed('claude'), path.join(home, 'claude-away'));
  await writeFile(installed('agy'), cli('3.0.0', 'exit 1'), { mode: 0o700 });
  await nav.getByRole('button', { name: '言語とテーマ' }).click();
  await nav.getByRole('button', { name: '共通' }).click();
  await expect(row('Antigravity CLI')).toContainText('3.0.0');
  await expect(row('Claude Code')).toContainText('1.0.0');
  await expect(row('Claude Code').getByRole('status')).toHaveText('使えます');
  await expect(button('Claude Code', '更新中…')).toBeDisabled();
  await rm(installed('agy'));
  await rename(path.join(home, 'claude-away'), installed('claude'));
  await letGo();
  await expect(row('Claude Code').getByRole('status')).toHaveText('更新しました');
  await expect(row('Claude Code')).toContainText('2.0.0');

  // Closing the window while an installer runs asks first, and going back leaves it running.
  await app.evaluate(({ dialog }) => {
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    dialog.showMessageBox = (async (_window: unknown, options: { message: string }) => {
      asked.push(options.message);
      return { response: 0, checkboxChecked: false };
    }) as never;
  });
  await hold();
  await button('Antigravity CLI', 'インストール').click();
  await expect(button('Antigravity CLI', 'インストール中…')).toBeDisabled();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked))
    .toEqual(['CLI のインストール・更新を中止して閉じますか？']);
  await expect(button('Antigravity CLI', 'インストール中…')).toBeDisabled();
  await letGo();
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('使えます');
  await expect(row('Antigravity CLI')).toContainText('3.1.0');
  await page.screenshot({ path: 'test-results/irori-providers.png' });

  // The column offers a CLI at once, with no restart.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(missing).toHaveCount(0);
  // Opening the settings again reads the list again: what was shown is not shown twice, a
  // sign-in made in a terminal shows, and a CLI that is there but no longer starts is not
  // called missing, and is offered its update, not its installer, which would not run over it.
  await writeFile(path.join(home, 'codex-account'), '');
  await writeFile(
    path.join(home, '.local', 'bin', 'agy'),
    '#!/bin/sh\necho "agy: cannot start" >&2\nexit 1\n',
  );
  await page.getByRole('button', { name: /^設定（/ }).click();
  for (const name of ['Claude Code', 'Codex'])
    await expect(row(name).getByRole('status')).toHaveText('使えます');
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('起動できません');
  await expect(button('Antigravity CLI', '更新')).toHaveAttribute('title', 'agy update');
  await expect(button('Antigravity CLI', 'インストール')).toHaveCount(0);
  // One a package manager keeps works as any, and has no button: irori could not update it.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const managed = path.join(home, 'WinGet', 'agy');
  await mkdir(path.dirname(managed));
  await writeFile(managed, cli('3.2.0', 'exit 1'), { mode: 0o700 });
  await rm(installed('agy'));
  await symlink(managed, installed('agy'));
  await page.getByRole('button', { name: /^設定（/ }).click();
  await expect(row('Antigravity CLI')).toContainText('3.2.0');
  await expect(row('Antigravity CLI').getByRole('status')).toHaveText('使えます');
  await expect(row('Antigravity CLI').getByRole('button')).toHaveCount(0);

  // An update that fails after the settings were closed is said by the window, and the
  // row says it, with the program's own words, when the settings are opened.
  await writeFile(
    path.join(home, '.local', 'bin', 'claude'),
    cli('2.0.0 (Claude Code)', 'echo "No connection" >&2; exit 7'),
  );
  await hold();
  await button('Claude Code', '更新').click();
  await expect(button('Claude Code', '更新中…')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await letGo();
  await expect(banner).toContainText('Claude Code の更新が失敗しました（終了コード 7）。');
  await expect(banner).not.toContainText('No connection');
  await banner.getByRole('button', { name: '閉じる' }).click();
  await page.getByRole('button', { name: /^設定（/ }).click();
  await expect(row('Claude Code').getByRole('alert').locator('pre')).toHaveText('No connection');
  await expect(row('Claude Code').getByRole('status')).toHaveText('使えます');

  expect(errors).toEqual([]);
  console.log(
    'Providers UI passed: three CLIs not found, installed by stand-in installers, one of them offered at once in a second window, a failed installer shown after another part was on show and tried again, a CLI nobody is signed in to, an update of it that changes nothing, a double click that signs in, a sign-out, a sign-in given up and one that fails, a further account added under a name, a sign-in to it given up and one that ends apart from the CLI’s own, a name already there refused, another account named again, an account chosen in the menu of a conversation, taken by the vault’s next conversation and kept by it while the first took another, and removed after a question turned back from once, an update that changes the version and shows nothing else of itself meanwhile, closing the window during an installer asking first, the column offering the CLI at once, a sign-in made elsewhere shown on opening, a CLI that does not start offered its update, one a package manager keeps offered none, a failure after the settings closed said by the window and then by its row. Nothing real installed or signed in to; no model inference.',
  );
} finally {
  // A stand-in still held would have irori ask before it closes.
  await letGo();
  await quit(app);
  server.close();
  await rm(base, { recursive: true, force: true });
}
