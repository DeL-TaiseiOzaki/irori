import { _electron as electron } from '@playwright/test';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { YourAiService } from '../src/host/you';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { startNetworkRelay } from '../tests/fixtures/network-relay';
import { buildRemotePage } from '../website/remote/build';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';

// Remote control (ADR 092, ADR 096) end to end, through a relay on this computer's
// loopback address that also serves the website's remote page: the settings turn it
// on and show a pairing code; a phone-sized window pairs with it, starts a vault
// agent conversation, answers the agent's permission request and question, and sees
// the reply, and then does the same with the workspace's irori agent and with a vault on
// an SSH host; removing the device ends its session, and turning remote control off
// leaves the relay. `codex` is a protocol fixture. No model runs.
if (process.platform === 'win32') skip('Remote control UI executable fixtures are POSIX only.');
// The stand-in for the SSH host runs its vault host on this Node, which `npm ci` installs.
const hostNode = path.resolve('node_modules/node/bin/node');
await access(hostNode).catch(() => {
  throw Error(`${hostNode} is missing: install the development dependencies with npm ci.`);
});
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
// A page an agent's run makes, with a link that could carry something out.
const outside = `${relay.page}licenses.txt?from=the-report`;
await writeFile(
  path.join(root, 'report.html'),
  `<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="report.css"><h1>売上レポート</h1><p id="ran"></p><a id="out" href="${outside}">詳細</a><script>document.getElementById("ran").textContent = "動きました"</script>`,
);

const env = {
  ...process.env,
  HOME: home,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
  IRORI_FAKE_SSH_HOME: farHome,
  IRORI_FAKE_SSH_DOWN: down,
  IRORI_VAULT_HOST_NODE: hostNode,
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
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(`desktop: ${error}`));
  page.setDefaultTimeout(20000);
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

  // Turned on, it connects to the relay.
  await onOff.click();
  await expect(onOff).toBeChecked();
  const relayHost = new URL(relay.origin.replace(/^ws/, 'http')).host;
  await expect(settings.getByText(`接続済み・${relayHost}`)).toBeVisible();
  await expect(section).toContainText('オン');

  // A pairing code, as a QR code and as a link for a device without a camera.
  await settings.getByRole('button', { name: 'ペアリング', exact: true }).click();
  const pairing = settings.getByTestId('remote-pairing');
  await expect(pairing.getByRole('img', { name: 'ペアリング用の QR コード' })).toBeVisible();
  await expect(pairing.getByRole('timer')).toContainText(/あと [45]:\d\d/);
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
  await expect(pairing).toHaveCount(0);
  const device = settings.locator('[data-device="検証用 iPhone"]');
  await expect(device).toContainText('接続済み');
  await expect(section).toContainText('接続 1');
  await page.screenshot({ path: path.join(artifacts, 'remote-control-settings.png') });

  // A new conversation from the phone: the agent asks, the phone answers.
  await vaultRow.click();
  // The page's controls are a thumb's size, 44 px at least (Apple HIG).
  const thumbSized = async (...controls: ReturnType<typeof mobile.locator>[]) => {
    for (const control of controls) {
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height), String(control)).toBeGreaterThanOrEqual(44);
    }
  };
  const newConversation = mobile.getByRole('link', { name: '新しい会話', exact: true });
  await thumbSized(newConversation);
  await newConversation.click();
  const send = mobile.getByRole('button', { name: '送信', exact: true });
  const stop = mobile.getByRole('button', { name: '停止', exact: true });
  const field = mobile.getByLabel('エージェントへの指示');
  await expect(send).toBeDisabled();
  await field.fill('   ');
  await expect(send).toBeDisabled();
  await field.fill('first line');
  await field.press('Enter');
  await expect(field).toHaveValue('first line\n');
  await expect(send).toBeEnabled();
  const cli = mobile.getByRole('combobox', { name: 'CLI' });
  // A field of 16 px is not zoomed into.
  await expect(cli).toHaveCSS('font-size', '16px');
  await cli.selectOption('codex');
  // Its first line is the conversation's title, too long for two lines of the phone.
  const firstWords =
    'dialog from the phone と、二行に収まらない長さの題名になるように続けて書いた最初の指示';
  await field.fill(firstWords);
  await send.click();
  await expect(mobile.locator('.msg.user')).toHaveText([firstWords]);
  const permission = mobile.getByRole('form', { name: '許可の要求' });
  await expect(permission).toBeVisible();
  await expect(stop).toBeVisible();
  // A long title is cut at two lines at the top, and a tap shows it whole.
  const heading = mobile.locator('.bar h1');
  await expect(heading).toContainText('dialog from the phone');
  const titleLines = () =>
    heading.evaluate((element) => {
      const line = parseFloat(getComputedStyle(element).lineHeight);
      return {
        shown: Math.round(element.clientHeight / line),
        written: Math.round(element.scrollHeight / line),
      };
    });
  const cut = await titleLines();
  expect(cut.shown).toBe(2);
  expect(cut.written).toBeGreaterThan(2);
  await heading.click();
  await expect.poll(titleLines).toEqual({ shown: cut.written, written: cut.written });
  await permission.getByRole('button', { name: '今回のみ許可', exact: true }).click();
  const question = mobile.getByRole('form', { name: 'エージェントからの質問' });
  await expect(question).toContainText('Fixture answer');
  await question.getByRole('textbox').fill('スマホからの回答');
  // A tool step is as easy to tap as the buttons.
  const toolStep = mobile.locator('.tool summary').first();
  await expect(toolStep).toBeVisible();
  await thumbSized(stop, send, toolStep);
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-phone.png') });
  await question.getByRole('button', { name: '回答する', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(mobile.getByRole('log', { name: '会話' })).toContainText('の応答');
  await expect(stop).toHaveCount(0);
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
  await expect(stop).toBeVisible();
  await sendFromPhone('after the run');
  await stop.click();
  await expect(stop).toHaveCount(0);
  const waiting = mobile.getByText('パソコン待ち', { exact: true });
  await expect(waiting).toHaveCount(1);
  await sendFromPhone('into the held queue');
  await expect(waiting).toHaveCount(2);
  await expect(mobile.getByRole('log', { name: '会話' })).toContainText('into the held queue');
  await expect(stop).toHaveCount(0);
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
  await newConversation.click();
  await expect(mobile.locator('.hint')).toContainText('フルアクセス');
  await cli.selectOption('codex');
  await field.fill('run: echo from-the-workspace');
  await mobile.screenshot({ path: path.join(artifacts, 'remote-control-irori-agent.png') });
  await send.click();
  await expect(mobile.locator('.msg.user')).toHaveText(['run: echo from-the-workspace']);
  await expect(mobile.locator('.msg.agent').last()).toContainText('from-the-workspace');
  await expect(stop).toHaveCount(0);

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
  await newConversation.click();
  await expect(mobile.locator('.hint')).toContainText('標準のアクセス');
  await cli.selectOption('codex');
  await field.fill('dialog on the host');
  await send.click();
  await permission.getByRole('button', { name: '今回のみ許可', exact: true }).click();
  await question.getByRole('textbox').fill('ホストへの回答');
  await question.getByRole('button', { name: '回答する', exact: true }).click();
  await expect(mobile.getByRole('log', { name: '会話' })).toContainText('の応答');
  await expect(stop).toHaveCount(0);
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
  await newConversation.click();
  await cli.selectOption('codex');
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
  // What the file runs there reaches nothing this page keeps: the phone's key is out of its reach.
  const keyName = 'irori.remote.v2';
  expect(await mobile.evaluate((name) => localStorage.getItem(name), keyName)).toContain('"key"');
  // The page drawn is lent an empty storage of its own while it is shown (ADR 111).
  for (const [says, frame, own] of [
    ['the viewer', shown.locator('body'), 'SecurityError'],
    ['the page it draws', drawn.locator('body'), 'nothing'],
  ] as const)
    expect(
      await frame.evaluate(
        (_body, name) =>
          [window, parent, top!].map((place) => {
            try {
              return place.localStorage.getItem(name) ?? 'nothing';
            } catch (error) {
              return (error as Error).name;
            }
          }),
        keyName,
      ),
      says,
    ).toEqual([own, 'SecurityError', 'SecurityError']);
  // A link of the file says where it leads, whole, and opens only by the person's own press.
  const offer = mobile.getByRole('dialog', { name: 'リンクを開く' });
  await drawn.locator('#out').click();
  await expect(offer).toContainText(outside);
  await offer.getByRole('button', { name: '閉じる' }).click();
  await expect(offer).toHaveCount(0);
  await drawn.locator('#out').click();
  await expect(offer).toContainText(outside);
  expect(phone.windows()).toHaveLength(1);
  expect(mobile.url()).toContain(relay.page);
  const opening = phone.waitForEvent('window');
  await offer.getByRole('link', { name: '開く' }).click();
  const opened = await opening;
  await expect.poll(() => opened.url()).toBe(outside);
  await expect(offer).toHaveCount(0);
  await opened.close();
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

  // Removing the device ends its session at once; turning off leaves the relay. The row's
  // title turns the switch as a label would.
  await page.getByRole('button', { name: /^設定（/ }).click();
  await search.fill('リモート操作');
  await section.click();
  await search.fill('');
  await device.getByRole('button', { name: '解除', exact: true }).click();
  await expect(device).toHaveCount(0);
  await expect(mobile.getByRole('heading', { name: 'irori リモート操作' })).toBeVisible();
  await settings.locator('.remote-switch-label').click();
  await expect(onOff).not.toBeChecked();
  await expect(section).toContainText('オフ');
  if (errors.length) throw Error(errors.join('\n'));
  console.log('Remote control UI smoke passed.');
} finally {
  await quit(phone);
  await quit(app);
  await relay.close();
  // The vault host outlives its connection for a while; it is stopped before its home goes.
  const pid = await readFile(path.join(farHome, '.irori-host/data/host.pid'), 'utf8').catch(
    () => '',
  );
  if (Number(pid) > 0)
    try {
      process.kill(Number(pid), 'SIGTERM');
    } catch {
      // It has ended by itself.
    }
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
