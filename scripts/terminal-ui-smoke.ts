import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

const base = await mkdtemp(path.join(tmpdir(), 'irori terminal UI 日本語 '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const kb = path.join(base, 'KB with spaces');
await mkdir(kb);
await files.register(kb, '端末のKB', 'personal');
// The irori agent's folder is set up, so irori mode has a terminal of its own.
const home = path.join(base, 'home');
const you = path.join(home, 'irori', 'you');
await mkdir(you, { recursive: true });
await writeFile(path.join(you, 'AGENTS.md'), '# irori agent\n');
await chooseJapanese(files.dataDir);
const settings = new SettingsService(files.dataDir);
await settings.save({ terminalShell: 'shell-no-longer-installed' });
const env = { ...process.env, HOME: home, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
// Desktop launchers may supply no locale. The shell still needs to read Japanese.
delete env.LANG;
delete env.LC_ALL;
delete env.LC_CTYPE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), '.'],
  env,
});
try {
  const page = await app.firstWindow();
  const settingsPart = (name: string) =>
    page.getByRole('navigation', { name: '設定の項目' }).getByRole('button', { name, exact: true });
  const sheet = page.locator('.settings-sheet');
  await page.getByRole('button', { name: /^設定/ }).click();
  await settingsPart('更新').click();
  const automatic = sheet.getByRole('switch', { name: '更新を自動で確認' });
  await expect(automatic).toBeChecked();
  await automatic.click();
  await expect(automatic).not.toBeChecked();
  await expect.poll(async () => (await settings.read()).automaticUpdateChecks).toBe(false);
  await expect(sheet.getByRole('button', { name: '更新を確認', exact: true })).toBeEnabled();
  await settingsPart('ターミナル').click();
  const preference = sheet.getByRole('combobox', { name: '既定のローカルシェル' });
  await expect(preference).toBeEnabled();
  await expect(sheet).toContainText('選んだシェルが見つからないため');
  const detected = await page.evaluate(() => window.irori.terminalShells());
  // A multiplexer listed in /etc/shells can leave a detached server after the test.
  const alternative =
    detected.slice(1).find((shell) => !['tmux', 'screen'].includes(shell.name)) ?? detected[0];
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('checkbox', { name: /端末のKB/ }).check();
  await page.getByRole('button', { name: '選択したスペースを開く' }).click();
  const vaultToggle = page.getByRole('button', { name: '端末のKB のターミナル', exact: true });
  await expect(vaultToggle).toHaveAttribute('aria-pressed', 'false');
  await vaultToggle.click();
  const panel = page.getByRole('region', { name: '端末のKB のターミナル' });
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');
  const selected = panel.getByLabel('ターミナルのシェル');
  await expect(selected).toHaveValue(detected[0].id);
  await panel.locator('.xterm-helper-textarea').focus();
  await page.keyboard.insertText(
    process.platform === 'win32'
      ? "Set-Content -LiteralPath 'terminal 日本語.txt' -Value '画面から保存' -Encoding utf8"
      : "printf '画面から保存\\n' > 'terminal 日本語.txt'",
  );
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => readFile(path.join(kb, 'terminal 日本語.txt'), 'utf8').catch(() => ''), {
      timeout: 10000,
    })
    .toContain('画面から保存');

  // The system's clipboard: the right-click menu and, off macOS (where ⌘C and ⌘V are the Edit
  // menu's), Ctrl+V paste; Ctrl+C copies a selection, and without one still interrupts.
  const screen = panel.locator('.xterm-helper-textarea');
  const written = (name: string) => () => readFile(path.join(kb, name), 'utf8').catch(() => '');
  const command = (name: string, text: string) =>
    process.platform === 'win32'
      ? `Set-Content -LiteralPath '${name}' -Value '${text}' -Encoding utf8`
      : `printf '${text}\\n' > '${name}'`;
  const clipboardText = () => app.evaluate(({ clipboard }) => clipboard.readText());
  const setClipboard = (text: string) =>
    app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text);
  const menu = page.getByRole('menu', { name: 'ターミナルの操作' });
  // An item's name carries its keys after the label, as the menu shows them.
  const menuItem = (name: string) => menu.getByRole('menuitem', { name: new RegExp(`^${name}`) });
  const keys = process.platform !== 'darwin';
  await setClipboard(command('menu.txt', 'メニューから貼り付け'));
  await panel.locator('.terminal-screen').click({ button: 'right' });
  await expect(menuItem('コピー')).toBeDisabled();
  await menuItem('貼り付け').click();
  await expect(menu).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect.poll(written('menu.txt'), { timeout: 10000 }).toContain('メニューから貼り付け');
  if (keys) {
    await setClipboard(command('keys.txt', 'Ctrl+V から貼り付け'));
    await screen.focus();
    await page.keyboard.press('Control+v');
    await page.keyboard.press('Enter');
    await expect.poll(written('keys.txt'), { timeout: 10000 }).toContain('Ctrl+V から貼り付け');
  }
  await screen.focus();
  await page.keyboard.insertText('echo copy-me-irori');
  await page.keyboard.press('Enter');
  await setClipboard('');
  await panel.locator('.terminal-screen').click({ button: 'right' });
  await menuItem('すべて選択').click();
  await expect(menu).toHaveCount(0);
  await panel.locator('.terminal-screen').click({ button: 'right' });
  await menuItem('コピー').click();
  await expect.poll(clipboardText).toContain('copy-me-irori');
  if (keys) {
    await setClipboard('');
    await panel.locator('.terminal-screen').click({ button: 'right' });
    await menuItem('すべて選択').click();
    await page.keyboard.press('Control+c');
    await expect.poll(clipboardText).toContain('copy-me-irori');
  }
  // With nothing selected, Ctrl+C is the shell's interrupt, as before.
  await screen.focus();
  await page.keyboard.insertText(process.platform === 'win32' ? 'Start-Sleep 60' : 'sleep 60');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  await page.keyboard.press('Control+c');
  await page.keyboard.insertText(command('interrupted.txt', '中断できた'));
  await page.keyboard.press('Enter');
  await expect.poll(written('interrupted.txt'), { timeout: 10000 }).toContain('中断できた');

  await page.setViewportSize({ width: 1000, height: 720 });
  await expect(panel).toBeVisible();
  // The terminal spans the window below the vault panel, the page and the agents.
  const islands = (await page.locator('.islands').boundingBox())!;
  const drawn = (await panel.boundingBox())!;
  expect(Math.abs(drawn.x - islands.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(drawn.x + drawn.width - (islands.x + islands.width))).toBeLessThanOrEqual(1);
  expect(drawn.y).toBeGreaterThanOrEqual(islands.y + islands.height - 1);
  const footer = await page.locator('.status-bar').boundingBox();
  expect(footer!.y + footer!.height).toBeLessThanOrEqual(720);
  const home = page.getByRole('button', { name: 'ワークスペースを選択', exact: true });
  // Home asks before it closes the terminal; cancelling keeps the shell.
  await home.click();
  const goHome = page.getByRole('dialog', { name: 'ホームに戻る' });
  await expect(goHome).toContainText('ターミナルを閉じます。');
  await goHome.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(goHome).toHaveCount(0);
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');
  await expect(vaultToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.status-bar').getByRole('button', { name: /ターミナル/ })).toHaveCount(
    0,
  );
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-terminal.png' });
  // A preference affects new terminals, leaving the shell already running alone.
  const chooseShell = async (id: string) => {
    await page.getByRole('button', { name: /^設定/ }).click();
    await settingsPart('ターミナル').click();
    await preference.selectOption({ value: id });
    await expect.poll(async () => (await settings.read()).terminalShell).toBe(id);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  };
  await chooseShell(alternative.id);
  await expect(selected).toHaveValue(detected[0].id);
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');
  await panel.getByRole('button', { name: 'プロセスを終了', exact: true }).click();
  await expect(panel.locator('.terminal-state')).toHaveText('終了');
  await expect(panel.getByLabel('ターミナルのシェル')).toBeEnabled();
  await panel.getByRole('button', { name: '開く', exact: true }).click();
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');
  // After a shell exits, fitting its scrollback must leave the closed session alone.
  await screen.focus();
  await page.keyboard.type('exit');
  await page.keyboard.press('Enter');
  await expect(panel.locator('.terminal-state')).toHaveText('終了');
  await page.setViewportSize({ width: 1150, height: 760 });
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await panel.getByRole('button', { name: '終了して閉じる' }).click();
  await expect(panel).toHaveCount(0);
  await expect(home).toBeEnabled();
  // Ctrl+` opens the drawer and closes it again, from inside the terminal too.
  await page.keyboard.press('Control+Backquote');
  await expect(panel.locator('.terminal-state')).toHaveText('実行中');
  await expect(selected).toHaveValue(alternative.id);
  await chooseShell('');
  await expect(selected).toHaveValue(alternative.id);
  await panel.locator('.xterm-helper-textarea').focus();
  await page.keyboard.press('Control+Backquote');
  await expect(panel).toHaveCount(0);

  // irori mode hides the vault's stage, so its terminal is a drawer of its own,
  // in the irori agent's folder, that outlives a visit to a vault.
  const rail = page.getByRole('navigation', { name: 'vault' });
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  const toggle = page
    .locator('.titlebar')
    .getByRole('button', { name: 'irori agent のターミナル', exact: true });
  await expect(toggle).toBeEnabled();
  await toggle.click();
  const irori = page.getByRole('region', { name: 'irori agent のターミナル' });
  await expect(irori).toBeVisible();
  await expect(irori.locator('.terminal-state')).toHaveText('実行中');
  await expect(irori.getByLabel('ターミナルのシェル')).toHaveValue(detected[0].id);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toHaveCount(0);
  await irori.locator('.xterm-helper-textarea').focus();
  await page.keyboard.insertText(
    process.platform === 'win32'
      ? "Set-Content -LiteralPath 'irori 日本語.txt' -Value 'irori mode から保存' -Encoding utf8"
      : "printf 'irori mode から保存\\n' > 'irori 日本語.txt'",
  );
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => readFile(path.join(you, 'irori 日本語.txt'), 'utf8').catch(() => ''), {
      timeout: 10000,
    })
    .toContain('irori mode から保存');
  await page.screenshot({ path: 'test-results/irori-mode-terminal.png' });
  await rail.getByRole('button', { name: /^端末のKB/ }).click();
  await expect(irori).toBeHidden();
  await expect(toggle).toHaveCount(0);
  await expect(vaultToggle).toHaveAttribute('aria-pressed', 'false');
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(irori).toBeVisible();
  await expect(irori.locator('.terminal-state')).toHaveText('実行中');
  await page.keyboard.press('Control+Backquote');
  await expect(irori).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  // From irori mode with its terminal open, home closes it once agreed.
  await toggle.click();
  await expect(irori.locator('.terminal-state')).toHaveText('実行中');
  await home.click();
  await goHome.getByRole('button', { name: '閉じて戻る', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ワークスペースを選択' })).toBeVisible();
  console.log(
    'Terminal UI passed: detected native shell, actual keyboard input/Japanese file, paste from the menu and Ctrl+V, copy from the menu and Ctrl+C, Ctrl+C still interrupting, resize, stop/reopen, irori mode drawer and cleanup. No model inference.',
  );
} catch (error) {
  const page = await app.firstWindow();
  console.error(
    await page
      .locator('.terminal-panel')
      .innerText()
      .catch(() => 'Terminal panel unavailable'),
  );
  throw error;
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
