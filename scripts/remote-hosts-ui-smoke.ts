import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import {
  chmod,
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { alive, farHostOnly, until } from '../tests/fixtures/remote-hosts';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';

// A vault on an SSH host (ADR 061), through the real stack with no network and no
// real SSH: a stand-in `ssh` runs the command irori gives it as another home on this
// machine, where irori installs its vault host with the Node of this checkout. The
// window adds the host in the settings, connects, makes a folder there a vault, works
// with it beside a vault of this computer, and takes it off the list again.
// Run `npm run build` first: the built `dist-host/vault-host.cjs` is what is installed.
if (farHostOnly.skip) skip(farHostOnly.skip);
const base = await mkdtemp(path.join(tmpdir(), 'irori remote hosts UI '));
const remoteHome = path.join(base, 'remote home');
const notes = path.join(remoteHome, 'notes');
await mkdir(path.join(notes, 'Knowledge_Base'), { recursive: true });
await writeFile(
  path.join(notes, 'Knowledge_Base', 'welcome.md'),
  '# Welcome\n\nThis note lives on the SSH host.\n',
);
await writeFile(path.join(notes, 'AGENTS.md'), '# Remote notes\n\nUse the GPU.\n');
// Another folder of the host, which the vault connects to its Contents.
const datasets = path.join(remoteHome, 'datasets');
await mkdir(path.join(datasets, 'results'), { recursive: true });
await writeFile(
  path.join(datasets, 'labels.md'),
  '# Labels\n\nKept on the host beside the vault.\n',
);
const bin = path.join(base, 'bin');
await mkdir(bin);
// irori runs `ssh [options] -- <destination> <command>`, where the command is one
// POSIX `sh -c '…'` string. Every destination fails as ssh does while the file `down`
// exists. One named `asks` wants a password and a verification code, asked as ssh asks
// them: through the program SSH_ASKPASS names, the question as its argument and the
// answer on its output, three tries at the password.
// Told to ask nothing (BatchMode), or with no such program, it is refused at once.
const down = path.join(base, 'down');
// A web page opened in the window, which the vault's agent on the host may read.
const pages = http.createServer((_request, response) => {
  response.setHeader('content-type', 'text/html; charset=utf-8');
  response.end('<!doctype html><title>Plan</title><p>Read from the SSH host.</p>');
});
await new Promise<void>((resolve) => pages.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${(pages.address() as AddressInfo).port}`;
await writeFile(
  path.join(bin, 'ssh'),
  [
    '#!/bin/sh',
    'if [ -e "$IRORI_FAKE_SSH_DOWN" ]; then',
    '  echo "ssh: connect to host lab port 22: Connection refused" >&2',
    '  exit 255',
    'fi',
    'for last; do :; done',
    'asks=; batch=',
    'for arg; do',
    '  [ "$arg" = asks ] && asks=1',
    '  [ "$arg" = BatchMode=yes ] && batch=1',
    'done',
    'if [ -n "$asks" ]; then',
    '  denied() { echo "you@asks: Permission denied (publickey,keyboard-interactive)." >&2; exit 255; }',
    '  [ -z "$batch" ] && [ -n "$SSH_ASKPASS" ] || denied',
    '  ok=; for try in 1 2 3; do',
    '    [ "$("$SSH_ASKPASS" "(you@asks) Password: ")" = "open sesame" ] && { ok=1; break; }',
    '  done',
    '  [ -n "$ok" ] || denied',
    '  [ "$("$SSH_ASKPASS" "(you@asks) Verification code: ")" = 123456 ] || denied',
    'fi',
    'HOME="$IRORI_FAKE_SSH_HOME" exec sh -c "$last"',
    '',
  ].join('\n'),
);
await chmod(path.join(bin, 'ssh'), 0o755);
// The vault agent's CLI on the host: the `agy` protocol fixture, on the PATH its vault host inherits.
await writeFile(
  path.join(bin, 'agy'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
  { mode: 0o700 },
);

const files = new FileService(path.join(base, 'device'));
await files.init();
const local = path.join(base, 'Home');
await mkdir(path.join(local, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(local, 'Knowledge_Base', 'here.md'), '# Here\n');
const home = await files.register(local, 'Home', 'personal');
await new WorkspaceService(files).save('Lab', [home.scopeId]);
// The vault agent's column is where its agent would be asked.
await new SettingsService(files.dataDir).save({
  vaultAgent: true,
  yourAi: { agent: 'antigravity', models: {} },
});
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: path.join(base, 'home'),
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  IRORI_DATA_DIR: files.dataDir,
  IRORI_FAKE_SSH_HOME: remoteHome,
  IRORI_FAKE_SSH_DOWN: down,
  IRORI_VAULT_HOST_NODE: path.resolve('node_modules/node/bin/node'),
  IRORI_VAULT_HOST_IDLE_MS: '2000',
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
// What the host deletes goes to the trash in its home, never to this machine's own.
delete env.XDG_DATA_HOME;
// Git reads each side's own home: this computer has an author, the host none yet.
delete env.GIT_CONFIG_GLOBAL;
env.GIT_CONFIG_NOSYSTEM = '1';
const gitDefaults = '[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n';
await mkdir(env.HOME, { recursive: true });
await writeFile(
  path.join(env.HOME, '.gitconfig'),
  `[user]\n\tname = Device Person\n\temail = device@example.invalid\n${gitDefaults}`,
);
await writeFile(path.join(remoteHome, '.gitconfig'), gitDefaults);
/** Git on the host's side, as someone working there outside irori would run it. */
const gitThere = (cwd: string, ...args: string[]) => {
  const done = spawnSync(
    'git',
    ['-c', 'user.name=Elsewhere', '-c', 'user.email=elsewhere@example.invalid', ...args],
    { cwd, encoding: 'utf8', env: { ...env, HOME: remoteHome } },
  );
  if (done.status !== 0) throw Error(`git ${args.join(' ')}: ${done.stderr}`);
  return done.stdout.trim();
};
// The person's own ssh configuration: a host by name, sixty more in an included file, and
// patterns, which are no hosts but say where the hosts they match are.
await mkdir(path.join(env.HOME, '.ssh'), { recursive: true });
await writeFile(
  path.join(env.HOME, '.ssh', 'config'),
  [
    'Include cluster',
    'Host lab-gpu',
    '  HostName gpu.lab.example.com',
    '  User taro',
    '  Port 2222',
    'Host node*',
    '  HostName %h.cluster.example.com',
    'Host *.internal !bastion.internal',
    '  User ops',
    '',
  ].join('\n'),
);
await writeFile(
  path.join(env.HOME, '.ssh', 'cluster'),
  Array.from({ length: 60 }, (_, at) => `Host node${String(at + 1).padStart(2, '0')}\n`).join(''),
);
await mkdir('test-results', { recursive: true });
const errors: string[] = [];
const launch = () =>
  electron.launch({
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), '.'],
    env,
  });
const rail = (page: Page) => page.getByRole('navigation', { name: 'vault' });
const tile = (page: Page, name: string) =>
  rail(page).getByRole('button', { name: new RegExp(`^${name}・AI`) });
// A red banner on the stage or over the window.
const banner = (page: Page) => page.locator('.error[role="alert"]');
type Asked = { asked: { message: string; detail: string }[]; answer: number };
/**
 * Answers irori's own message boxes in place of the person, with the button at `answer`, and
 * gives those asked since the last call.
 */
const answering = (app: ElectronApplication, answer: number) =>
  app.evaluate(({ dialog }, answer) => {
    const boxes = globalThis as unknown as { boxes?: Asked };
    if (!boxes.boxes) {
      boxes.boxes = { asked: [], answer };
      dialog.showMessageBox = (async (...args: { message: string; detail: string }[]) => {
        const { message, detail } = args.at(-1)!;
        boxes.boxes!.asked.push({ message, detail });
        return { response: boxes.boxes!.answer, checkboxChecked: false };
      }) as unknown as typeof dialog.showMessageBox;
    }
    boxes.boxes.answer = answer;
    return boxes.boxes.asked.splice(0);
  }, answer);
async function openLab(page: Page) {
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  await expect(tile(page, 'Home')).toBeVisible();
}

let app = await launch();
try {
  const page = await firstWindow(app);
  await openLab(page);

  // The settings part: a host added, connected, and a folder there made a vault.
  await page.getByRole('button', { name: /^設定（/ }).click();
  const settings = page.getByRole('dialog', { name: '設定' });
  await settings.getByRole('button', { name: 'SSH ホスト' }).click();
  await expect(settings.getByText('~/.irori-host').first()).toBeVisible();
  // The hosts of ~/.ssh/config and of the file it includes are offered by name, with what
  // ssh would obtain for each; a pattern is not a host. A long list shows its first rows
  // and is filtered by typing.
  const offered = settings.getByRole('region', { name: 'ssh の設定にあるホスト' });
  const filter = offered.getByRole('searchbox', { name: 'ssh の設定のホストを絞り込む' });
  await expect(offered.getByRole('button')).toHaveCount(50);
  await expect(offered).toContainText('+11');
  await filter.fill('GPU');
  await expect(offered.getByRole('button')).toHaveCount(1);
  await expect(offered.getByRole('button', { name: /^lab-gpu/ })).toContainText(
    'taro@gpu.lab.example.com:2222',
  );
  await filter.fill('');
  await offered.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/remote-hosts-config.png' });
  await settings.getByRole('button', { name: '接続先を入力して追加' }).click();
  // The destination is checked before anything is saved.
  await settings.getByRole('textbox', { name: 'SSH ホストの名前' }).fill('Lab server');
  const destination = settings.getByRole('textbox', { name: 'SSH の接続先' });
  const port = settings.getByRole('textbox', { name: 'SSH のポート' });
  await destination.fill('-oProxyCommand=x');
  await port.fill('99999');
  await settings.getByRole('button', { name: '追加', exact: true }).click();
  // Each field says what is wrong with it, under it, until it is right.
  await expect(destination).toHaveAttribute('aria-invalid', 'true');
  await expect(destination).toHaveAccessibleDescription(/user@host/);
  await expect(destination).toBeFocused();
  await expect(port).toHaveAccessibleDescription('1〜65535 の数にしてください。');
  await expect(settings.getByRole('alert')).toHaveCount(2);
  await destination.fill('lab');
  await port.fill('');
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await settings.getByRole('button', { name: '追加', exact: true }).click();
  const server = settings.getByRole('region', { name: 'Lab server' });
  await expect(server).toContainText('未接続');
  await server.getByRole('button', { name: '接続', exact: true }).click();
  // The first connection installs the vault host, with the progress on show.
  await expect(server).toContainText('接続済み', { timeout: 120_000 });
  await expect(server).toContainText('linux');

  // A host that asks for a password and a verification code: ssh's own words are asked
  // in the window, a wrong answer is asked again with a word about it, and the connection
  // opens once both are given. What is typed is unseen until the person asks to see it.
  await settings.getByRole('button', { name: '接続先を入力して追加' }).click();
  await settings.getByRole('textbox', { name: 'SSH ホストの名前' }).fill('Asks');
  await settings.getByRole('textbox', { name: 'SSH の接続先' }).fill('asks');
  await settings.getByRole('button', { name: '追加', exact: true }).click();
  const asks = settings.getByRole('region', { name: 'Asks' });
  await asks.getByRole('button', { name: '接続', exact: true }).click();
  const question = page.getByRole('dialog', { name: 'Asks に接続' });
  const words = question.locator('.ssh-question-text');
  const typed = question.getByRole('textbox', { name: 'ssh への答え' });
  await expect(words).toHaveText('(you@asks) Password:');
  await expect(typed).toHaveAttribute('type', 'password');
  await expect(typed).toBeFocused();
  await expect(asks).toContainText('入力を待っています');
  await typed.fill('not this');
  await question.getByRole('checkbox', { name: '入力を表示' }).check();
  await expect(typed).toHaveAttribute('type', 'text');
  await question.getByRole('button', { name: '送信' }).click();
  await expect(question).toContainText('前の入力は受け付けられませんでした');
  await expect(typed).toHaveValue('');
  await expect(typed).toHaveAttribute('type', 'password');
  await typed.fill('open sesame');
  await page.screenshot({
    path: 'test-results/remote-hosts-question.png',
    animations: 'disabled',
  });
  await typed.press('Enter');
  await expect(words).toHaveText('(you@asks) Verification code:');
  await expect(question).not.toContainText('前の入力は受け付けられませんでした');
  await typed.fill('123456');
  await question.getByRole('button', { name: '送信' }).click();
  await expect(question).toHaveCount(0);
  await expect(asks).toContainText('接続済み', { timeout: 60_000 });
  // Given no answer, the login ends and says so.
  await asks.getByRole('button', { name: '編集' }).click();
  await asks.getByRole('textbox', { name: 'SSH のポート' }).fill('2200');
  await asks.getByRole('button', { name: '保存' }).click();
  await asks.getByRole('button', { name: '接続', exact: true }).click();
  await expect(words).toHaveText('(you@asks) Password:');
  await page.keyboard.press('Escape');
  await expect(asks.getByRole('status')).toHaveText('エラー');
  await expect(asks.getByRole('alert')).toContainText('入力を取り消した');
  await expect(asks.getByText('入力を取り消した')).toHaveCount(1);
  await expect(question).toHaveCount(0);
  await asks.getByRole('button', { name: 'Asks を削除' }).click();
  await expect(asks).toHaveCount(0);

  await server.getByRole('button', { name: 'Lab server に vault を追加' }).click();
  const chooser = page.getByRole('dialog', { name: 'Lab server のフォルダを vault にする' });
  await expect(chooser.getByRole('textbox', { name: 'ホストのフォルダのパス' })).toHaveValue(
    remoteHome,
  );
  await chooser.getByRole('listitem').filter({ hasText: 'notes' }).click();
  await expect(chooser.getByRole('textbox', { name: 'ホストのフォルダのパス' })).toHaveValue(notes);
  await expect(chooser).toContainText('.irori/scope.json');
  await chooser.getByRole('textbox', { name: 'vault の名前' }).fill('Remote notes');
  await page.screenshot({ path: 'test-results/remote-hosts-folder.png' });
  await chooser.getByRole('button', { name: 'vault にする' }).click();
  await expect(chooser).toHaveCount(0);
  await expect(server.getByRole('list', { name: 'Lab server の vault' })).toContainText(
    'Remote notes',
  );
  await page.screenshot({ path: 'test-results/remote-hosts-settings.png' });
  await settings.getByRole('button', { name: '閉じる', exact: true }).click();

  // The vault joined the workspace and is on show, its host named where it is.
  await expect(tile(page, 'Remote notes')).toBeVisible();
  const panel = page.locator('.brain-panel').first();
  await expect(panel).toHaveAttribute('aria-label', 'Remote notes');
  await expect(panel.locator('.brain-header')).toContainText('Lab server');
  const knowledge = panel.getByRole('region', { name: 'Knowledge', exact: true });
  const welcome = knowledge.getByRole('button', { name: 'welcome', exact: true });
  await expect(welcome).toBeVisible();

  // Contents connects another folder of the host (ADR 083), chosen by walking the host's
  // folders and linked there; it shows beside what Contents holds.
  const contents = panel.getByRole('region', { name: 'Contents', exact: true });
  await contents.getByRole('button', { name: 'Remote notes のクラウド接続', exact: true }).click();
  const connect = page.getByRole('dialog', { name: 'クラウド接続' });
  await expect(connect.getByRole('button', { name: 'GitHub', exact: true })).toHaveCount(0);
  await connect.getByRole('button', { name: 'フォルダを選ぶ', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Lab server のフォルダを Remote notes に接続' });
  await picker.getByRole('listitem').filter({ hasText: 'datasets' }).click();
  await expect(picker.getByRole('textbox', { name: 'ホストのフォルダのパス' })).toHaveValue(
    datasets,
  );
  await picker.getByRole('button', { name: 'このフォルダを選ぶ', exact: true }).click();
  await expect(picker).toHaveCount(0);
  await connect.getByRole('button', { name: '登録して接続', exact: true }).click();
  const card = connect.locator('.connection-card').filter({ hasText: 'datasets' });
  await expect(card).toContainText('接続済み');
  await expect(card).toContainText('Lab server');
  await expect(card.getByRole('button', { name: 'フォルダを開く' })).toHaveCount(0);
  await connect.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(connect).toHaveCount(0);
  const linked = contents.locator('.tree-row[data-entry="contents/datasets"]');
  await expect(linked).toBeVisible();
  await linked.click();
  // Contents changes from the window as a vault's of this computer does (ADR 084): a file
  // there opens editable and is saved on the host.
  const row = (entry: string) => contents.locator(`.tree-row[data-entry="${entry}"]`);
  const menuItem = (name: string) => page.getByRole('menuitem', { name, exact: true });
  await row('contents/datasets/labels.md').click();
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('Kept on the host beside the vault.');
  await expect(page.locator('.stage-bar')).not.toContainText('読み取り専用');
  await editor.getByText('Kept on the host beside the vault.').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Edited here.');
  await expect
    .poll(() => readFile(path.join(datasets, 'labels.md'), 'utf8'))
    .toContain('Kept on the host beside the vault. Edited here.');
  // A file of this computer is dropped into a folder there, its path copied, and it is
  // deleted to the trash on the host.
  await row('contents/datasets/results').evaluate((target) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x,y\n'], 'local.csv', { type: 'text/csv' }));
    for (const type of ['dragover', 'drop'])
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
  });
  await expect
    .poll(() => readFile(path.join(datasets, 'results', 'local.csv'), 'utf8').catch(() => ''))
    .toBe('x,y\n');
  const dropped = row('contents/datasets/results/local.csv');
  await expect(dropped).toBeVisible();
  // Its path is the one on the host.
  await dropped.click({ button: 'right' });
  await menuItem('パスをコピー').click();
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe(`${notes}/contents/datasets/results/local.csv`);
  await dropped.click({ button: 'right' });
  await menuItem('削除').click();
  const deletion = page.getByRole('dialog', { name: '削除' });
  await expect(deletion).toContainText('SSH ホスト「Lab server」のゴミ箱');
  await deletion.getByRole('button', { name: 'ゴミ箱に移す', exact: true }).click();
  await expect(dropped).toHaveCount(0);
  expect(await readdir(path.join(remoteHome, '.local', 'share', 'Trash', 'files'))).toEqual([
    'local.csv',
  ]);
  // A note copied in a vault of this computer is pasted into the folder on the host.
  await tile(page, 'Home').click();
  await expect(panel).toHaveAttribute('aria-label', 'Home');
  await panel.locator('.tree-row[data-entry="Knowledge_Base/here.md"]').click({ button: 'right' });
  await menuItem('コピー').click();
  await tile(page, 'Remote notes').click();
  await expect(panel).toHaveAttribute('aria-label', 'Remote notes');
  await row('contents/datasets/results').click({ button: 'right' });
  await menuItem('貼り付け').click();
  await expect
    .poll(() => readFile(path.join(datasets, 'results', 'here.md'), 'utf8').catch(() => ''))
    .toBe('# Here\n');
  // Cut there, the note does not move to the host's knowledge: it is refused in words and stays.
  await tile(page, 'Home').click();
  await panel.locator('.tree-row[data-entry="Knowledge_Base/here.md"]').click({ button: 'right' });
  await menuItem('切り取り').click();
  await tile(page, 'Remote notes').click();
  await expect(panel).toHaveAttribute('aria-label', 'Remote notes');
  await welcome.click({ button: 'right' });
  await menuItem('貼り付け').click();
  await expect(banner(page)).toContainText('別のコンピューターにある vault へは移動できません');
  await banner(page).getByRole('button', { name: '閉じる' }).click();
  await expect(banner(page)).toHaveCount(0);
  expect(await readFile(path.join(local, 'Knowledge_Base', 'here.md'), 'utf8')).toBe('# Here\n');
  expect(await readdir(path.join(notes, 'Knowledge_Base'))).toEqual(['welcome.md']);
  // A folder there comes down to a folder of this computer, as VS Code's download does.
  const downloads = path.join(base, 'downloads');
  await mkdir(downloads);
  await app.evaluate(({ dialog, shell }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as unknown as typeof dialog.showOpenDialog;
    shell.showItemInFolder = () => {};
  }, downloads);
  await row('contents/datasets/results').click({ button: 'right' });
  // The file manager here cannot show a host's file.
  await expect(menuItem('ダウンロード…')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /で表示$/ })).toHaveCount(0);
  await menuItem('ダウンロード…').click();
  await expect
    .poll(() => readFile(path.join(downloads, 'results', 'here.md'), 'utf8').catch(() => ''))
    .toBe('# Here\n');

  // Opened in an application of this computer, it is a copy that takes no edit: nothing would
  // bring one back to the host.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openPath = async (file) => (opened.push(file), '');
  });
  await page.evaluate(async () => {
    const vault = (await window.irori.spaces()).find(({ name }) => name === 'Remote notes')!;
    await window.irori.openExternal(vault.scopeId, 'contents/datasets/labels.md', true);
  });
  const [copied] = await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
  expect(path.basename(copied)).toBe('labels.md');
  expect(copied.startsWith(datasets)).toBe(false);
  expect(await readFile(copied, 'utf8')).toBe(
    await readFile(path.join(datasets, 'labels.md'), 'utf8'),
  );
  expect((await stat(copied)).mode & 0o222).toBe(0);
  await rm(path.dirname(copied), { recursive: true, force: true });

  // Its note opens with its text from the host, and takes the stage from the file.
  await welcome.click();
  await expect(editor).toContainText('This note lives on the SSH host.');

  // Its own agent runs on the host, in a conversation kept there (ADR 061, amended 0.2.79).
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  const column = page.getByRole('complementary', { name: 'Remote notes agent' });
  await expect(column.getByRole('note')).toContainText('Lab server');
  await expect(column.getByRole('note')).toHaveAttribute('title', /Lab server/);
  await column.getByLabel('エージェント', { exact: true }).selectOption('antigravity');
  const instruction =
    "run: echo from-the-column > made-there.txt && echo '[Labels](contents/datasets/labels.md#L1)'";
  await column.getByLabel('エージェントへの指示').fill(instruction);
  await column.getByRole('button', { name: '送信', exact: true }).click();
  await expect(column.locator('.message.user')).toHaveText([instruction]);
  await expect
    .poll(() => readFile(path.join(notes, 'made-there.txt'), 'utf8').catch(() => ''))
    .toContain('from-the-column');
  await expect(column.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  // A relative path from the remote agent opens through that vault's connection.
  await column.locator('.path-link').filter({ hasText: 'Labels' }).click();
  await expect(editor).toContainText('Kept on the host beside the vault.');
  // What its steps saw: the vault's own picture from its file there, and one that is in no
  // folder of irori's, which the host keeps and this device asks it for (ADR 105).
  await copyFile(path.resolve('tests/fixtures/viewers/picture.png'), path.join(notes, 'shot.png'));
  await column.getByLabel('エージェントへの指示').fill('look fixture');
  await column.getByRole('button', { name: '送信', exact: true }).click();
  await expect(column.locator('.message.user').last()).toHaveText('look fixture');
  await expect(column.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await column.getByRole('button', { name: '作業の詳細', exact: true }).last().click();
  const seen = column.locator('.step-pictures img');
  await expect(seen).toHaveCount(2);
  await expect(seen.first()).toHaveJSProperty('naturalWidth', 120);
  await expect(seen.nth(1)).toHaveJSProperty('naturalWidth', 2);
  await page.screenshot({ path: 'test-results/remote-hosts-vault.png' });
  await column.getByRole('button', { name: '会話に戻る', exact: true }).click();

  // What the vault there would run unasked is asked about on this computer first, naming the
  // host (ADR 061 D9): refused, the run does not go on; allowed, it does.
  const hooks = path.join(notes, '.agents', 'hooks.json');
  await mkdir(path.dirname(hooks), { recursive: true });
  await writeFile(hooks, '{"hooks":{}}');
  const after = path.join(notes, 'after-the-hooks.txt');
  for (const allow of [false, true]) {
    await answering(app, allow ? 1 : 0);
    await column.getByLabel('エージェントへの指示').fill('run: echo ran > after-the-hooks.txt');
    await column.getByRole('button', { name: '送信', exact: true }).click();
    if (allow) await expect.poll(() => readFile(after, 'utf8').catch(() => '')).toBe('ran\n');
    else await expect(column).toContainText('許可しなかったため、実行しませんでした');
    await expect(column.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
    expect(await readFile(after, 'utf8').catch(() => 'nothing ran')).toBe(
      allow ? 'ran\n' : 'nothing ran',
    );
    const [box, ...more] = await answering(app, 0);
    expect(more).toEqual([]);
    expect(box.message).toContain('確認なしで動く部分があります');
    expect(box.detail).toContain('SSH ホスト「Lab server」');
    expect(box.detail).toContain(hooks);
  }

  // It reads a web page open in this window once the person lets it (ADR 101).
  const web = rail(page).getByRole('button', { name: 'Web ページ', exact: true });
  const pane = page.getByRole('region', { name: 'Web ページ' });
  await web.click();
  const address = pane.getByRole('textbox', { name: 'アドレスまたは検索' });
  await address.fill(site);
  await address.press('Enter');
  await expect(address).toHaveValue(`${site}/`);
  await pane.getByRole('button', { name: 'vault agent に渡す' }).click();
  await page.getByRole('menuitem', { name: /^読むことを許可/ }).click();
  await expect(pane.getByRole('button', { name: 'このページを読めるエージェント' })).toBeVisible();
  await column
    .getByLabel('エージェントへの指示')
    .fill('run: irori page > pages.txt && irori page $(tail -n 1 pages.txt | cut -d" " -f1)');
  await column.getByRole('button', { name: '送信', exact: true }).click();
  await expect(column).toContainText('Read from the SSH host.');
  await expect(column.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await web.click();
  await expect(pane).toHaveCount(0);

  // Its terminal is the host's, reached by ssh, in the vault's folder there.
  await page.keyboard.press('Control+Backquote');
  const terminal = page.getByRole('region', { name: 'Remote notes のターミナル' });
  await expect(terminal.locator('.terminal-remote')).toHaveText('ssh Lab server');
  await expect(terminal.getByLabel('ターミナルのシェル')).toHaveCount(0);
  await expect(terminal.locator('.terminal-state')).toHaveText('実行中');
  await terminal.locator('.xterm-helper-textarea').focus();
  await page.keyboard.insertText('pwd > from-the-terminal.txt');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => readFile(path.join(notes, 'from-the-terminal.txt'), 'utf8').catch(() => ''))
    .toBe(`${notes}\n`);
  await page.screenshot({ path: 'test-results/remote-hosts-terminal.png' });
  await terminal.getByRole('button', { name: '終了して閉じる' }).click();
  await expect(terminal).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);

  // irori mode's mapping draws the host's vault in a box named after the host, apart
  // from this computer's vault, and reads the host with the vault's name.
  await rail(page).getByRole('button', { name: 'irori mode', exact: true }).click();
  const mapping = page.getByRole('region', { name: 'vault マッピング' });
  await expect(mapping).toBeVisible();
  await expect(page.locator('.lanes.level-exit, .overview.level-return')).toHaveCount(0);
  const area = mapping.locator('.map-host');
  await expect(area).toHaveCount(1);
  await expect(area).toContainText('Lab server');
  const remoteNode = mapping.getByRole('button', { name: 'Remote notes を開く', exact: true });
  const homeNode = mapping.getByRole('button', { name: 'Home を開く', exact: true });
  await expect(remoteNode).toHaveAccessibleDescription(/Lab server/);
  await expect(homeNode).toHaveAccessibleDescription('');
  await page.screenshot({ path: 'test-results/remote-hosts-mapping.png' });

  // The irori agent repeats an absolute path from the host in a Markdown link.
  const island = page.getByRole('complementary', { name: 'irori agent', exact: true });
  await island.getByRole('button', { name: 'irori agent を用意する' }).click();
  await writeFile(path.join(notes, 'data.bin'), 'remote data');
  await island
    .getByLabel('irori agent への指示')
    .fill(
      `run: echo '[Remote file](${pathToFileURL(path.join(notes, 'Knowledge_Base', 'welcome.md')).href}#L3) [Labels](contents/datasets/labels.md) [Data](notes/data.bin)' && printf '\\n![shot](<%s>)\\n' '${path.join(notes, 'shot.png')}'`,
    );
  await island.getByRole('button', { name: '送信', exact: true }).click();
  await island.locator('.path-link').filter({ hasText: 'Remote file' }).click();
  const reading = page.getByRole('region', { name: 'ファイル', exact: true });
  await expect(reading.locator('.ProseMirror')).toContainText('This note lives on the SSH host.');
  await expect(island).toBeVisible();
  // Without a vault name, choose the host before sending it the relative path.
  await island.locator('.path-link').filter({ hasText: 'Labels' }).click();
  await island.getByRole('button', { name: 'Remote notes (Lab server) で探す' }).click();
  await expect(reading.locator('.ProseMirror')).toContainText('Kept on the host beside the vault.');
  await island.locator('.path-link').filter({ hasText: 'Data' }).click();
  await expect
    .poll(() => readFile(path.join(downloads, 'data.bin'), 'utf8').catch(() => ''))
    .toBe('remote data');
  // The irori agent's picture names its vault by where it is on the host.
  await expect(island.locator('.reply-image img')).toHaveJSProperty('naturalWidth', 120);
} catch (error) {
  await app
    .windows()[0]
    ?.screenshot({ path: 'test-results/remote-hosts-failure.png' })
    .catch(() => {});
  throw error;
} finally {
  await quit(app);
}

// Opened again while its host cannot be reached, the workspace shows the vault with
// no banner: its panel says so and connects once the host answers. Then the vault
// leaves the list. The vault declares a skill, which its column lists once the host
// answers; an unreachable host is no skill that failed to load.
const gpuCheck = path.join(notes, '.agents', 'skills', 'gpu-check');
await mkdir(gpuCheck, { recursive: true });
await writeFile(
  path.join(gpuCheck, 'SKILL.md'),
  '---\nname: gpu-check\ndescription: Checks the GPU before a run.\n---\n\nRun nvidia-smi.\n',
);
await writeFile(down, '');
app = await launch();
try {
  const page = await firstWindow(app);
  await openLab(page);
  // The workspace opens on the vault it was left on (ADR 089 D7).
  const panel = page.locator('.brain-panel').first();
  await expect(panel).toHaveAttribute('aria-label', 'Remote notes');
  const offline = panel.locator('.remote-vault-state');
  await expect(offline).toContainText('接続していません');
  await expect(offline).toContainText('Connection refused');
  // The vault panel owns the connection's failure: the column does not repeat it as
  // the vault's skills failing to load. The vault a workspace opens on has it closed.
  const column = page.getByRole('complementary', { name: 'Remote notes agent' });
  const agents = page.getByRole('button', { name: 'エージェント', exact: true });
  await expect(agents).toHaveAttribute('aria-pressed', 'false');
  await agents.click();
  await expect(column).toContainText('Connection refused');
  await expect(column.getByText('読み込めないスキル')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/remote-hosts-offline.png' });
  await expect(banner(page)).toHaveCount(0);
  // The irori agent's picture of a file on the host waits for it, as a quiet frame that
  // starts no login (ADR 105).
  await rail(page).getByRole('button', { name: 'irori mode', exact: true }).click();
  const island = page.getByRole('complementary', { name: 'irori agent', exact: true });
  const waiting = island.locator('.reply-image');
  await expect(waiting.getByRole('button')).toHaveAttribute('title', /接続して表示/);
  await expect(waiting.locator('img')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/remote-hosts-picture-waiting.png' });
  await rail(page)
    .getByRole('button', { name: /^Remote notes/ })
    .click();
  await rm(down);
  await offline.getByRole('button', { name: '接続', exact: true }).click();
  await expect(
    panel
      .getByRole('region', { name: 'Knowledge', exact: true })
      .getByRole('button', { name: 'welcome', exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(offline).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);
  // Once the host answers, the vault's skills are read from it, with no reload.
  await expect(page.locator('.home-skills')).toContainText('gpu-check');
  await expect(column.getByText('読み込めないスキル')).toHaveCount(0);
  // The column reads its conversation again by itself, with no press of its 再試行.
  await expect(column.getByLabel('エージェント', { exact: true })).toBeEnabled();
  await expect(column).not.toContainText('Connection refused');
  await expect(column.getByRole('button', { name: '再試行', exact: true })).toHaveCount(0);

  // Where vaults are added, an SSH host is a source beside a folder, a clone and a new one.
  await rail(page).getByRole('button', { name: 'vault を追加' }).click();
  const register = page.getByRole('dialog', { name: 'vault を追加' });
  // Reached with the arrow keys, the chosen way keeps the focus as what is under it changes.
  await register.getByRole('radio', { name: '既存のフォルダ', exact: true }).focus();
  for (const way of ['GitHub から取得', '新しく作成', 'SSH ホスト']) {
    await page.keyboard.press('ArrowRight');
    await expect(register.getByRole('radio', { name: way, exact: true })).toBeFocused();
    await expect(register.getByRole('radio', { name: way, exact: true })).toBeChecked();
  }
  await register.getByRole('button', { name: /^Lab server/ }).click();
  const again = page.getByRole('dialog', { name: 'Lab server のフォルダを vault にする' });
  await expect(again.getByRole('listitem').filter({ hasText: 'notes' })).toContainText('vault');
  // What the host refuses of a folder is said under its path, until another is on show.
  const inside = path.join(notes, 'contents/inside');
  await mkdir(inside, { recursive: true });
  const typed = again.getByRole('textbox', { name: 'ホストのフォルダのパス' });
  await typed.fill(inside);
  await typed.press('Enter');
  await expect(again.locator('.remote-chosen')).toContainText('inside');
  await again.getByRole('button', { name: 'vault にする' }).click();
  await expect(typed).toHaveAccessibleDescription(
    '別の vault の Contents の中にあるフォルダは vault にできません。',
  );
  await expect(typed).toBeFocused();
  await again.getByRole('listitem').filter({ hasText: '上のフォルダへ' }).click();
  await expect(again.getByRole('alert')).toHaveCount(0);
  await again.getByRole('button', { name: 'キャンセル' }).click();
  // A host of the ssh configuration is chosen by its name alone: it is added, connected
  // and its folders are on show, as with Remote-SSH. It is then a host like the others.
  const configured = register.getByRole('region', { name: 'ssh の設定にあるホスト' });
  await configured.getByRole('searchbox', { name: 'ssh の設定のホストを絞り込む' }).fill('lab');
  await page.screenshot({ path: 'test-results/remote-hosts-choice.png' });
  await configured.getByRole('button', { name: /^lab-gpu/ }).click();
  const chosen = page.getByRole('dialog', { name: 'lab-gpu のフォルダを vault にする' });
  await expect(chosen.getByRole('textbox', { name: 'ホストのフォルダのパス' })).toHaveValue(
    remoteHome,
    { timeout: 60_000 },
  );
  await chosen.getByRole('button', { name: 'キャンセル' }).click();
  // Added, it is no longer offered.
  await expect(configured.getByRole('button', { name: /^lab-gpu/ })).toHaveCount(0);
  await expect(
    register.getByRole('list', { name: 'SSH ホスト' }).getByRole('button', { name: /^lab-gpu/ }),
  ).toContainText('接続済み');
  await page
    .getByRole('dialog', { name: 'vault を追加' })
    .getByRole('button', { name: 'キャンセル' })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Its settings change there, and the window follows.
  await panel.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'vault の設定' });
  await sheet.getByRole('textbox', { name: '名前' }).fill('Remote lab');
  await sheet.getByRole('textbox', { name: 'Knowledge の表示名' }).fill('Lab notes');
  // Each is saved as it is left.
  await sheet.getByRole('textbox', { name: 'Knowledge の表示名' }).press('Tab');
  await expect(panel).toHaveAttribute('aria-label', 'Remote lab');
  await expect
    .poll(async () => readFile(path.join(notes, '.irori', 'scope.json'), 'utf8'))
    .toContain('Lab notes');
  await sheet.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(panel).toHaveAttribute('aria-label', 'Remote lab');
  await expect(panel.locator('.brain-header')).toContainText('Lab server');
  await expect(panel.getByRole('region', { name: 'Lab notes', exact: true })).toBeVisible();
  const declared = JSON.parse(await readFile(path.join(notes, '.irori', 'scope.json'), 'utf8'));
  expect(declared.name).toBe('Remote lab');
  expect(declared.labels).toEqual({ Knowledge_Base: 'Lab notes' });

  // Its Git is written there by the host's Git (ADR 087): started, committed with the
  // author set there, offered as this computer's, then pushed and pulled.
  await panel
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: /^変更/ })
    .click();
  const source = page.locator('.git-sidebar');
  await source.getByRole('button', { name: 'Git を始める', exact: true }).click();
  await expect(source.getByRole('note')).toContainText('Lab server の Git');
  await expect(source).toContainText('Lab server の Git に commit の作成者');
  await expect(source.getByRole('button', { name: 'コミット', exact: true })).toBeDisabled();
  await source.getByRole('button', { name: '作成者を設定…', exact: true }).click();
  const authorDialog = page.getByRole('dialog', { name: 'Lab server の commit の作成者' });
  await expect(authorDialog.getByRole('textbox', { name: '名前' })).toHaveValue('Device Person');
  await expect(authorDialog.getByRole('textbox', { name: 'メールアドレス' })).toHaveValue(
    'device@example.invalid',
  );
  await authorDialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(authorDialog).toHaveCount(0);
  await expect(source).toContainText('作成者: Device Person <device@example.invalid>');
  expect(await readFile(path.join(remoteHome, '.gitconfig'), 'utf8')).toContain('Device Person');
  await source.getByRole('button', { name: 'すべて追加', exact: true }).click();
  await expect(source.getByRole('status').last()).toContainText('すべて追加しました');
  await source.getByRole('textbox', { name: 'commit メッセージ' }).fill('Notes from the window');
  await source.getByRole('button', { name: 'コミット', exact: true }).click();
  await expect(source.getByRole('status').last()).toContainText('コミットしました');
  expect(gitThere(notes, 'log', '-1', '--format=%an <%ae> %s')).toBe(
    'Device Person <device@example.invalid> Notes from the window',
  );
  // With a commit and no remote, a vault of this computer is offered to GitHub here; one there
  // is not, since it would be published with this computer's account (ADR 087 D6).
  await expect(source.locator('.git-remote')).toBeVisible();
  await expect(source.getByRole('button', { name: /^GitHub に公開/ })).toHaveCount(0);
  // Pushed with the host's own access to its remote.
  const bare = path.join(base, 'notes.git');
  gitThere(base, 'init', '-q', '--bare', bare);
  gitThere(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitThere(notes, 'remote', 'add', 'origin', bare);
  gitThere(notes, 'config', 'branch.main.remote', 'origin');
  gitThere(notes, 'config', 'branch.main.merge', 'refs/heads/main');
  await source.getByRole('button', { name: '更新', exact: true }).click();
  await source.getByRole('button', { name: 'Push', exact: true }).click();
  const confirmation = source.getByRole('region', { name: 'Git 操作の確認' });
  await confirmation.getByRole('button', { name: 'Push', exact: true }).click();
  await expect(source.getByRole('status').last()).toContainText('送信しました');
  expect(gitThere(bare, 'log', '-1', '--format=%s', 'main')).toBe('Notes from the window');
  // What was pushed elsewhere is fetched and pulled into the files there.
  const elsewhere = path.join(base, 'elsewhere');
  gitThere(base, 'clone', '-q', bare, elsewhere);
  await writeFile(path.join(elsewhere, 'Knowledge_Base', 'from-elsewhere.md'), '# Elsewhere\n');
  const declaration = path.join(elsewhere, '.irori', 'scope.json');
  await writeFile(
    declaration,
    (await readFile(declaration, 'utf8')).replace('"Remote lab"', '"Remote bench"'),
  );
  gitThere(elsewhere, 'add', '.');
  gitThere(elsewhere, 'commit', '-qm', 'From elsewhere');
  gitThere(elsewhere, 'push', '-q', 'origin', 'main');
  await source.getByRole('button', { name: 'その他の Git 操作' }).click();
  await page.getByRole('menuitem', { name: 'Fetch', exact: true }).click();
  await expect(source.getByRole('status').last()).toContainText('取得しました');
  await expect(source.locator('.git-ahead')).toHaveText('↑0 ↓1');
  await source.getByRole('button', { name: 'Pull', exact: true }).click();
  await confirmation.getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(source.getByRole('status').last()).toContainText('受信しました');
  expect(await readFile(path.join(notes, 'Knowledge_Base', 'from-elsewhere.md'), 'utf8')).toBe(
    '# Elsewhere\n',
  );
  // The vault's name came with it, and the window follows (ADR 087 D4).
  await expect(panel).toHaveAttribute('aria-label', 'Remote bench');
  await expect(tile(page, 'Remote bench')).toBeVisible();
  await page.screenshot({ path: 'test-results/remote-hosts-git.png' });
  // So does a branch's: switched there, the vault is on show as that branch declares it.
  gitThere(elsewhere, 'switch', '-qc', 'review');
  await writeFile(
    declaration,
    (await readFile(declaration, 'utf8')).replace('"Remote bench"', '"Review bench"'),
  );
  gitThere(elsewhere, 'commit', '-qam', 'A name for the review');
  gitThere(elsewhere, 'push', '-q', 'origin', 'review');
  const switcher = page.getByRole('form', { name: 'ブランチを切り替え' });
  for (const [branch, name] of [
    ['review', 'Review bench'],
    ['main', 'Remote bench'],
  ]) {
    await source.getByRole('button', { name: 'ブランチを切り替え', exact: true }).click();
    await switcher.getByRole('combobox', { name: 'ブランチ', exact: true }).selectOption(branch);
    await switcher.getByRole('button', { name: '切り替え', exact: true }).click();
    await expect(source.locator('.git-branch')).toContainText(branch);
    await expect(panel).toHaveAttribute('aria-label', name);
    await expect(tile(page, name)).toBeVisible();
  }
  // The programs its repository names are asked about here before its Git runs them.
  const hook = path.join(notes, '.git', 'hooks', 'pre-commit');
  for (const allow of [true, false]) {
    await answering(app, allow ? 1 : 0);
    await writeFile(hook, `#!/bin/sh\n# ${allow}\n`);
    // The window reads Git again by itself too: whichever is first asks, and the other waits.
    const status = await page.evaluate(async () => {
      const vault = (await window.irori.spaces()).find(({ name }) => name === 'Remote bench')!;
      return window.irori.gitStatus(vault.scopeId);
    });
    expect(status.available).toBe(allow);
    if (!allow) expect(status.detail).toContain('許可されていないため、Git を実行しませんでした');
    const [box, ...more] = await answering(app, 0);
    expect(more).toEqual([]);
    expect(box.message).toContain('Git リポジトリの設定はプログラムを実行します');
    expect(box.detail).toContain(`SSH ホスト「Lab server」\n${path.join(notes, '.git')}`);
    expect(box.detail).toContain('hooks/pre-commit');
  }
  await rm(hook);
  await panel
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: 'ファイル', exact: true })
    .click();
  await expect(
    panel
      .getByRole('region', { name: 'Lab notes', exact: true })
      .getByRole('button', { name: 'from-elsewhere', exact: true }),
  ).toBeVisible();

  // Taken off the list from its settings; the folder on the host stays.
  await panel.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
  await sheet.getByRole('button', { name: '一覧から外す' }).click();
  const leave = page.getByRole('dialog', { name: 'Remote bench を一覧から外す' });
  await expect(leave).toContainText('フォルダとファイルは残ります');
  await leave.getByRole('button', { name: '一覧から外す' }).click();
  await expect(tile(page, 'Remote bench')).toHaveCount(0);
  await expect(page.locator('.brain-panel').first()).toHaveAttribute('aria-label', 'Home');
  await expect(banner(page)).toHaveCount(0);

  const workspaces = path.join(files.dataDir, 'workspaces.json');
  await expect
    .poll(async () => JSON.parse(await readFile(workspaces, 'utf8'))[0].scopeIds)
    .toEqual([home.scopeId]);

  // Chosen again, the folder is a vault already: a card says which, in place of the name and
  // the layers it keeps (ADR 107 D9), and it comes back under its own name.
  const settings = page.getByRole('dialog', { name: '設定', exact: true });
  const server = settings.getByRole('region', { name: 'Lab server' });
  const chooser = page.getByRole('dialog', { name: 'Lab server のフォルダを vault にする' });
  await page.getByRole('button', { name: /^設定（/ }).click();
  await settings.getByRole('button', { name: 'SSH ホスト' }).click();
  await server.getByRole('button', { name: 'Lab server に vault を追加' }).click();
  await chooser.getByRole('listitem').filter({ hasText: 'notes' }).click();
  await expect(chooser.getByRole('group', { name: 'Remote bench', exact: true })).toBeVisible();
  await expect(chooser.getByRole('textbox', { name: 'vault の名前' })).toHaveCount(0);
  await expect(chooser.getByRole('checkbox')).toHaveCount(0);
  await expect(chooser).not.toContainText('.irori/scope.json');
  await page.screenshot({ path: 'test-results/remote-hosts-vault-card.png' });
  await chooser.getByRole('button', { name: '登録', exact: true }).click();
  await expect(chooser).toHaveCount(0);
  await expect(server.getByRole('list', { name: 'Lab server の vault' })).toContainText(
    'Remote bench',
  );
  await settings.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(tile(page, 'Remote bench')).toBeVisible();
} catch (error) {
  await app
    .windows()[0]
    ?.screenshot({ path: 'test-results/remote-hosts-failure.png' })
    .catch(() => {});
  throw error;
} finally {
  pages.close();
  pages.closeAllConnections();
  await quit(app);
}

// The vault host ends on its own once idle; one still running is stopped here, and its
// folder goes once it writes there no more.
const pid = Number(
  await readFile(path.join(remoteHome, '.irori-host', 'data', 'host.pid'), 'utf8').catch(() => ''),
);
if (pid && (await alive(pid))) {
  try {
    process.kill(pid);
  } catch {
    // Already gone.
  }
  await until(async () => !(await alive(pid)), 10_000);
}
await rm(base, { recursive: true, force: true });
expect(errors).toEqual([]);
console.log(
  'Remote hosts UI passed: host added and connected, folder made a vault, its Contents and settings changed from the window, its agent and terminal run there, its Git started, committed with the author set there, pushed and pulled, taken off the list.',
);
