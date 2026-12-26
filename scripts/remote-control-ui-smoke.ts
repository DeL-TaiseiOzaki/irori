import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { YourAiService } from '../src/host/you';
import { readPairingFragment } from '../src/domain/remote-envelope';
import { pairDevice } from '../src/remote-control/protocol';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { startNetworkRelay } from '../tests/fixtures/network-relay';
import { buildRemotePage } from '../website/remote/build';

// Remote control (ADR 092, ADR 096) end to end, through a relay on this computer's
// loopback address that also serves the website's remote page: the settings turn it
// on and show a pairing code; a phone-sized window pairs with it, starts a vault
// agent conversation, answers the agent's permission request and question, and sees
// the reply, and then does the same with the workspace's irori agent and with a vault on
// an SSH host; removing the device ends its session, and turning remote control off
// leaves the relay. `codex` is a protocol fixture. No model runs.
if (process.platform === 'win32') {
  console.log('Remote control UI executable fixtures are POSIX only.');
  process.exit(0);
}
const base = await mkdtemp(path.join(tmpdir(), 'irori remote control UI '));
const artifacts = path.resolve('test-results');
await mkdir(artifacts, { recursive: true });
const home = path.join(base, 'home');
await mkdir(home);
const files = new FileService(path.join(base, 'device'));
await files.init();
await new SettingsService(files.dataDir).save({ vaultAgent: true, automaticUpdateChecks: false });
const root = path.join(base, 'KB');
await mkdir(root);
await writeFile(path.join(root, 'note.md'), '# Remote control fixture\n');
await writeFile(
  path.join(root, 'report.html'),
  '<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="report.css"><h1>売上レポート</h1><p id="ran"></p><script>document.getElementById("ran").textContent = "動きました"</script>',
);
await writeFile(path.join(root, 'report.css'), 'h1 { color: rgb(200, 0, 0); }');
await files.register(root, '📚 リモート検証', 'personal');
await new YourAiService(files.dataDir, home).create();
const bin = path.join(base, 'bin');
await mkdir(bin);
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
  { mode: 0o700 },
);
// An SSH host with a vault, stood in for by another home folder (as in remote-hosts-ui-smoke):
// `ssh` runs its last argument there, and refuses while the file `down` exists.
const farHome = path.join(base, 'far home');
const farRoot = path.join(farHome, 'notes');
await mkdir(farRoot, { recursive: true });
await writeFile(path.join(farRoot, 'AGENTS.md'), '# Far notes\n');
const down = path.join(base, 'down');
await writeFile(
  path.join(bin, 'ssh'),
  [
    '#!/bin/sh',
    'if [ -e "$IRORI_FAKE_SSH_DOWN" ]; then',
    '  echo "ssh: connect to host lab port 22: Connection refused" >&2',
    '  exit 255',
    'fi',
    'for last; do :; done',
    'HOME="$IRORI_FAKE_SSH_HOME" exec sh -c "$last"',
    '',
  ].join('\n'),
  { mode: 0o700 },
);
await chooseJapanese(files.dataDir);

const pageDir = path.join(base, 'remote-page');
const relay = await startNetworkRelay({ pageDir });
await buildRemotePage(pageDir, [relay.origin]);

const env = {
  ...process.env,
  HOME: home,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
  IRORI_FAKE_SSH_HOME: farHome,
  IRORI_FAKE_SSH_DOWN: down,
  IRORI_VAULT_HOST_NODE: path.resolve('node_modules/node/bin/node'),
  IRORI_VAULT_HOST_IDLE_MS: '2000',
  IRORI_REMOTE_RELAY: relay.origin,
  IRORI_REMOTE_PAGE: relay.page,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.XDG_DATA_HOME;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
// The phone is a second Electron process with its own profile: a phone-sized
// sandboxed window with a phone's user agent and Japanese as its language. Like the
// website smoke, it needs no browser download beyond Electron.
const phoneAgent =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const phoneHarness = path.join(base, 'phone.cjs');
await writeFile(
  phoneHarness,
  `const { app, BrowserWindow } = require('electron');
app.setPath('userData', ${JSON.stringify(path.join(base, 'phone-profile'))});
app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 390, height: 844, useContentSize: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }});
  window.webContents.setUserAgent(${JSON.stringify(phoneAgent)});
  window.loadURL('about:blank');
});
app.on('window-all-closed', () => app.quit());`,
);
const phone = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '--lang=ja-JP',
    phoneHarness,
  ],
  env,
});
const errors: string[] = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(`desktop: ${error}`));
  page.setDefaultTimeout(20000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  await page.getByRole('checkbox', { name: /リモート検証/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  // The start screen has settings of its own, which go with it as the workspace opens.
  await expect(page.getByRole('navigation', { name: 'vault' })).toContainText('リモート検証');

  // The part is found by what a person would call it, and starts off.
  await page.getByRole('button', { name: /^設定（/ }).click();
  const settings = page.getByRole('dialog', { name: '設定', exact: true });
  const search = settings.getByRole('searchbox', { name: '設定を検索', exact: true });
  await search.fill('スマホ');
  const section = settings.getByRole('button', { name: 'リモート操作', exact: true });
  await expect(section).toBeVisible();
  await expect(section).toContainText('オフ');
  await section.click();
  await search.fill('');
  const onOff = settings.getByRole('switch', { name: 'リモート操作を使う' });
  await expect(onOff).not.toBeChecked();
  // The row's title turns the switch as a label would, and looks like it.
  const onOffLabel = settings.locator('.remote-switch-label');
  expect(await onOffLabel.evaluate((element) => getComputedStyle(element).cursor)).toBe('pointer');
  await expect(
    settings.getByRole('heading', { name: 'ペアリングしたデバイスはありません' }),
  ).toBeVisible();
  await expect(settings.getByRole('button', { name: 'ペアリング', exact: true })).toBeDisabled();

  // Turned on, it connects to the relay; there is no network to choose.
  await expect(settings.getByRole('combobox')).toHaveCount(0);
  await onOff.click();
  await expect(onOff).toBeChecked();
  const relayHost = new URL(relay.origin.replace(/^ws/, 'http')).host;
  await expect(settings.getByText(`接続済み・${relayHost}`)).toBeVisible();
  await expect(section).toContainText('オン');

  // A pairing code, as a QR code and as a link for a device without a camera.
  await settings.getByRole('button', { name: 'ペアリング', exact: true }).click();
  const pairing = settings.getByTestId('remote-pairing');
  await expect(pairing.getByRole('img', { name: 'ペアリング用の QR コード' })).toBeVisible();
  await expect(pairing.getByRole('timer')).toContainText('あと 4:5');
  await pairing.getByText('カメラを使わずに開く').click();
  const link = (await pairing.getByTestId('remote-pairing-url').textContent()) ?? '';
  expect(link.startsWith(`${relay.page}#r=`)).toBe(true);

  // The phone pairs, and the computer lists it as connected.
  const mobile = await phone.firstWindow();
  mobile.on('pageerror', (error) => errors.push(`phone: ${error}`));
  mobile.setDefaultTimeout(20000);
  await mobile.goto(link);
  // The code leaves the address bar before anything else happens.
  expect(mobile.url()).toBe(relay.page);
  // The page reaches its own files and the relay, nothing else.
  expect(
    await mobile.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'),
  ).toContain(`connect-src ${relay.origin};`);
  await expect(mobile.getByRole('heading', { name: 'irori とペアリング' })).toBeVisible();
  await mobile.getByLabel('このデバイスの名前').fill('検証用 iPhone');
  await mobile.getByRole('button', { name: 'ペアリング', exact: true }).click();
  const vaultRow = mobile.locator('a.row').filter({ hasText: 'リモート検証' });
  await expect(vaultRow).toBeVisible();
  await expect(vaultRow.locator('.tile')).toHaveText('📚');
  // A long name or title wraps to two lines in a list, as a phone's lists do.
  expect(
    await vaultRow
      .locator('.row-title')
      .evaluate((element) => getComputedStyle(element).webkitLineClamp),
  ).toBe('2');
  await expect(pairing).toHaveCount(0);
  const device = settings.locator('[data-device="検証用 iPhone"]');
  await expect(device).toContainText('接続済み');
  await expect(section).toContainText('接続 1');
  // The used code is gone: the same link no longer pairs.
  const code = readPairingFragment(new URL(link).hash);
  expect(code).toBeTruthy();
  const again = await pairDevice(code!, 'Second use').then(
    () => 'paired',
    () => 'refused',
  );
  expect(again).toBe('refused');
  await page.screenshot({ path: path.join(artifacts, 'remote-control-settings.png') });

  // A new conversation from the phone: the agent asks, the phone answers.
  await vaultRow.click();
  // The page's controls are a thumb's size, 44 px at least (Apple HIG), and show a press.
  const thumbSized = async (locator: ReturnType<typeof mobile.locator>) => {
    const box = (await locator.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  };
  const newConversation = mobile.getByRole('link', { name: '新しい会話', exact: true });
  expect((await newConversation.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await newConversation.click();
  const send = mobile.getByRole('button', { name: '送信', exact: true });
  await thumbSized(send);
  const field = mobile.getByLabel('エージェントへの指示');
  await expect(send).toBeDisabled();
  await field.fill('   ');
  await expect(send).toBeDisabled();
  await field.fill('first line');
  await field.press('Enter');
  await expect(field).toHaveValue('first line\n');
  await expect(field).not.toHaveAttribute('enterkeyhint', 'send');
  await expect(send).toBeEnabled();
  await expect(mobile.getByRole('combobox', { name: 'CLI' })).toHaveCSS('font-size', '16px');
  // Pressed and let go elsewhere, so nothing is sent.
  await send.hover();
  await mobile.mouse.down();
  expect(await send.evaluate((element) => getComputedStyle(element).boxShadow)).toContain('inset');
  await mobile.mouse.move(195, 300);
  await mobile.mouse.up();
  await mobile.getByRole('combobox', { name: 'CLI' }).selectOption('codex');
  await mobile.getByLabel('エージェントへの指示').fill('dialog from the phone');
  await mobile.getByRole('button', { name: '送信', exact: true }).click();
  await expect(mobile.locator('.msg.user')).toHaveText(['dialog from the phone']);
  const permission = mobile.getByRole('form', { name: '許可の要求' });
  // Its words name the command, which installed clients show without the details.
  await expect(permission.locator('.request-title')).toHaveText(
    /^Fixture confirmation\s+rm -rf data$/,
  );
  await expect(mobile.getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await thumbSized(mobile.getByRole('button', { name: '停止', exact: true }));
  await thumbSized(send);
  await expect(send).toBeDisabled();
  await field.fill('next');
  await expect(send).toBeEnabled();
  await field.fill('');
  await expect(send).toBeDisabled();
  await expect(mobile.locator('.earlier')).toHaveCount(1);
  await expect(mobile.locator('.earlier')).toBeHidden();
  // A long title wraps to two lines at the top, where a tap shows it whole.
  const heading = mobile.locator('.bar h1');
  expect(await heading.evaluate((element) => getComputedStyle(element).webkitLineClamp)).toBe('2');
  await heading.click();
  expect(await heading.evaluate((element) => getComputedStyle(element).webkitLineClamp)).toBe(
    'none',
  );
  await permission.getByRole('button', { name: '今回のみ許可', exact: true }).click();
  const question = mobile.getByRole('form', { name: 'エージェントからの質問' });
  await expect(question).toContainText('Fixture answer');
  await question.getByRole('textbox').fill('スマホからの回答');
  // A tool step is a thumb's height to tap, like the rows.
  const toolStep = mobile.locator('.tool summary').first();
  await expect(toolStep).toBeVisible();
  expect((await toolStep.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-phone.png') });
  await question.getByRole('button', { name: '回答する', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(mobile.getByRole('log', { name: '会話' })).toContainText('の応答');
  await expect(mobile.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  const requests = (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { type?: string; result?: unknown });
  expect(requests.find((item) => item.type === 'approval')?.result).toEqual({
    decision: 'accept',
  });
  expect(JSON.stringify(requests.find((item) => item.type === 'answer')?.result)).toContain(
    'スマホからの回答',
  );

  // A held queue is the computer's to send: the phone's words join it and say so (ADR 106).
  const sendFromPhone = async (words: string) => {
    await field.fill(words);
    await send.click();
    await expect(field).toHaveValue('');
  };
  await sendFromPhone('hold here');
  await expect(mobile.getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await sendFromPhone('after the run');
  await mobile.getByRole('button', { name: '停止', exact: true }).click();
  await expect(mobile.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  const waiting = mobile.getByText('パソコン待ち', { exact: true });
  await expect(waiting).toHaveCount(1);
  await sendFromPhone('into the held queue');
  await expect(waiting).toHaveCount(2);
  await expect(mobile.getByRole('log', { name: '会話' })).toContainText('into the held queue');
  await expect(mobile.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-held.png') });

  // The workspace's irori agent stands before its vaults, and runs as in the window (ADR 110).
  await mobile.getByRole('link', { name: '戻る' }).click();
  await mobile.getByRole('link', { name: '戻る' }).click();
  const rows = mobile.locator('a.row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('irori agent');
  await expect(rows.last()).toContainText('リモート検証');
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-workspaces.png') });
  await rows.first().click();
  await mobile.getByRole('link', { name: '新しい会話', exact: true }).click();
  await expect(mobile.locator('.hint')).toContainText('フルアクセス');
  await mobile.getByRole('combobox', { name: 'CLI' }).selectOption('codex');
  await field.fill('run: echo from-the-workspace');
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-irori-agent.png') });
  await send.click();
  await expect(mobile.locator('.msg.user')).toHaveText(['run: echo from-the-workspace']);
  await expect(mobile.locator('.msg.agent').last()).toContainText('from-the-workspace');
  await expect(mobile.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);

  // A vault on an SSH host: its agent runs there, and what it asks and says comes here.
  await page.evaluate(async (folder) => {
    const host = await window.irori.saveRemoteHost({ name: 'Lab server', destination: 'lab' });
    await window.irori.registerRemote(host.id, folder, 'Far notes');
  }, farRoot);
  await mobile.goto(relay.page);
  const farRow = mobile.locator('a.row').filter({ hasText: 'Far notes' });
  await expect(farRow).toContainText('SSH: Lab server');
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-far-vault.png') });
  await farRow.click();
  await mobile.getByRole('link', { name: '新しい会話', exact: true }).click();
  await expect(mobile.locator('.hint')).toContainText('標準のアクセス');
  await mobile.getByRole('combobox', { name: 'CLI' }).selectOption('codex');
  await field.fill('dialog on the host');
  await send.click();
  await permission.getByRole('button', { name: '今回のみ許可', exact: true }).click();
  await question.getByRole('textbox').fill('ホストへの回答');
  await question.getByRole('button', { name: '回答する', exact: true }).click();
  await expect(mobile.getByRole('log', { name: '会話' })).toContainText('の応答');
  await expect(mobile.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  expect(await readFile(path.join(farRoot, 'fixture-requests.jsonl'), 'utf8')).toContain(
    'ホストへの回答',
  );

  // What a run made opens on the phone, from its host too (ADR 111).
  const shown = mobile.frameLocator('iframe.viewer');
  await field.fill('write: AGENTS.md');
  await send.click();
  await mobile.getByRole('link', { name: 'AGENTS.md' }).click();
  await expect(shown.getByRole('heading', { name: 'Far notes' })).toBeVisible();
  await mobile.goto(relay.page);
  await vaultRow.click();
  await mobile.getByRole('link', { name: '新しい会話', exact: true }).click();
  await mobile.getByRole('combobox', { name: 'CLI' }).selectOption('codex');
  await field.fill('write: report.html');
  await send.click();
  const made = mobile.getByRole('list', { name: '作ったファイル' });
  await expect(made.getByRole('link')).toHaveText(/report\.html/);
  await thumbSized(made.getByRole('link'));
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-made.png') });
  await made.getByRole('link').click();
  const drawn = shown.frameLocator('.page-holder iframe');
  await expect(drawn.locator('#ran')).toHaveText('動きました');
  await expect(drawn.locator('h1')).toHaveCSS('color', 'rgb(200, 0, 0)');
  await expect(mobile.locator('.viewer-holder .hint')).toHaveCount(0);
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-file.png') });
  await mobile.getByRole('link', { name: '戻る' }).click();
  const fileRows = mobile.getByRole('region', { name: '作った・変更したファイル' });
  await expect(fileRows.locator('a.row')).toHaveText(/report\.html.*ウェブページ/);
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-files.png') });
  await mobile.getByRole('link', { name: '戻る' }).click();
  await expect(mobile.getByRole('link', { name: 'ファイル', exact: true })).toBeVisible();

  // The conversation is the computer's own: the window lists it with the others.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  const panel = page.getByRole('complementary', { name: '📚 リモート検証 agent' });
  await panel.getByRole('button', { name: '履歴', exact: true }).click();
  await expect(
    panel.getByRole('region', { name: '履歴' }).locator('.history-row').filter({
      hasText: 'dialog from the phone',
    }),
  ).toHaveCount(1);

  // Removing the device ends its session at once; turning off leaves the relay.
  await page.getByRole('button', { name: /^設定（/ }).click();
  await search.fill('リモート操作');
  await section.click();
  await search.fill('');
  await device.getByRole('button', { name: '解除', exact: true }).click();
  await expect(device).toHaveCount(0);
  await expect(mobile.getByRole('heading', { name: 'irori リモート操作' })).toBeVisible();
  await onOffLabel.click();
  await expect(onOff).not.toBeChecked();
  await expect(section).toContainText('オフ');
  if (errors.length) throw Error(errors.join('\n'));
  console.log('Remote control UI smoke passed.');
} finally {
  await phone.close();
  await app.close();
  await relay.close();
}
