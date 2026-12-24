import { _electron as electron, expect } from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { fakeDeviceCode, fakeGh, git, remote } from '../tests/fixtures/github';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// The environment kept on the GitHub account (ADR 026): one device saves its
// vaults, workspaces, preferences and the irori agent's routines (ADR 043) from
// the start screen's settings, before opening any workspace, and a new device
// restores them from the start screen. A's routine secret goes along sealed with a
// passphrase (ADR 047) and is sealed again with B's key.
// gh is a stand-in answering from a folder. It starts signed out: device A signs
// in from the settings, and its unset Git author is taken from the account (ADR 062).
const base = await mkdtemp(path.join(tmpdir(), 'irori account UI '));
const scope = {
  schemaVersion: 1,
  scopeId: '2d4c6e8a-1b3d-4f5a-9c7e-0a1b2c3d4e5f',
  name: 'Research',
  category: 'personal',
  contents: ['contents'],
};
const kb = await remote(base, 'kb', {
  '.irori/scope.json': JSON.stringify(scope, null, 2) + '\n',
  '.gitignore': '/contents/\n',
  'knowledge/note.md': '# Note\n',
});
const globalConfig = path.join(base, 'gitconfig');
// No author yet: signing in gives it one.
await writeFile(
  globalConfig,
  `[commit]\n\tgpgsign = false\n[url "${kb.bare}"]\n\tinsteadOf = ${kb.url}\n`,
);
const fake = await fakeGh(base, { signedOut: true });
const bin = path.dirname(fake.gh);

// Device A has the vault, a workspace and a dark theme.
const homeA = path.join(base, 'home-a'),
  homeB = path.join(base, 'home-b');
const checkout = path.join(homeA, 'irori', 'kb');
await mkdir(path.dirname(checkout), { recursive: true });
await mkdir(homeB, { recursive: true });
process.env.GIT_CONFIG_GLOBAL = globalConfig;
git(base, 'clone', '--quiet', kb.url, checkout);
const filesA = new FileService(path.join(base, 'device-a'));
await filesA.init();
const research = await filesA.register(checkout, 'Research', 'personal');
await new WorkspaceService(filesA).save('Lab', [research.scopeId]);
await new SettingsService(filesA.dataDir).save({
  theme: 'dark',
  language: 'ja',
  textSize: 'large',
  editorAssistance: false,
  propertiesFolded: true,
});
// Both devices have an irori agent folder that is not a repository; A's has a routine.
const routineYaml =
  'name: 受信箱\nsteps:\n  - agent: irori\n    access: default\n    prompt: 受信箱をまとめて\n';
await mkdir(path.join(homeA, 'irori', 'you', 'routines', 'Inbox'), { recursive: true });
await writeFile(path.join(homeA, 'irori', 'you', 'AGENTS.md'), '# irori agent\n');
await writeFile(path.join(homeA, 'irori', 'you', 'routines', 'Inbox', 'routine.yaml'), routineYaml);
// A's shared Schema is a file B lacks (ADR 048).
await mkdir(path.join(homeA, 'irori', 'you', '.irori', 'shared'), { recursive: true });
await writeFile(path.join(homeA, 'irori', 'you', '.irori', 'shared', 'AGENTS.md'), 'Be brief.\n');
await mkdir(path.join(homeB, 'irori', 'you'), { recursive: true });
// The reversible store stands in for the OS key on a display without a keychain.
const token = 'xoxb-account-smoke-0123456789';
const sealedHere = (value: string) => Buffer.from(`test:${value}`, 'utf8').toString('base64');
await writeFile(
  path.join(filesA.dataDir, 'secrets.json'),
  JSON.stringify({ schemaVersion: 1, values: { SLACK_TOKEN: sealedHere(token) } }),
);
const passphrase = 'account smoke passphrase';
await writeFile(path.join(homeB, 'irori', 'you', 'AGENTS.md'), '# irori agent\n');

const launch = (data: string, home: string) => {
  const env = {
    ...process.env,
    IRORI_DATA_DIR: data,
    HOME: home,
    GIT_CONFIG_GLOBAL: globalConfig,
    PATH: [bin, process.env.PATH].filter(Boolean).join(path.delimiter),
    IRORI_TEST_KEYSTORE: 'reversible',
  } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
};
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
let app = await launch(filesA.dataDir, homeA);
try {
  let page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('button', { name: /^設定/ }).click();
  const parts = page.getByRole('navigation', { name: '設定の項目' });
  const part = (name: string) => parts.getByRole('button', { name, exact: true });
  const account = page.getByRole('region', { name: 'アカウント' });
  // Automatic checks and the terminal can be configured before opening a workspace.
  await expect(part('更新')).toBeVisible();
  await expect(part('ターミナル')).toBeVisible();
  await part('共通').click();
  await expect(page.locator('.settings-sheet')).toContainText('要ワークスペース');
  await expect(page.getByRole('button', { name: '共通 Schema を開く' })).toHaveCount(0);
  await part('アカウント').click();
  // Signed out, the section offers to sign in instead of naming `gh auth login`.
  await expect(account).toContainText('GitHub にログインしていません');
  await expect(account).not.toContainText('gh auth login');
  const author = account.getByRole('form', { name: 'Git の作成者' });
  await expect(author.getByLabel('名前')).toHaveValue('');
  await expect(author.getByLabel('メールアドレス')).toHaveValue('');
  // The browser is the system's; the main process records what it would open.
  await app.evaluate(({ shell }) => {
    shell.openExternal = (async (url: string) => {
      (globalThis as { opened?: string[] }).opened = [
        ...((globalThis as { opened?: string[] }).opened ?? []),
        url,
      ];
    }) as typeof shell.openExternal;
  });
  await account.getByRole('button', { name: 'GitHub にログイン' }).click();
  await expect(account.getByLabel('ワンタイムコード')).toHaveText(fakeDeviceCode);
  await expect(account).toContainText('GitHub での承認を待っています');
  await page.screenshot({ path: 'test-results/irori-account-sign-in.png' });
  await account.getByRole('button', { name: 'コードをコピーして GitHub を開く' }).click();
  await expect
    .poll(() => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []))
    .toEqual(['https://github.com/login/device']);
  if ((await app.evaluate(({ clipboard }) => clipboard.readText())) !== fakeDeviceCode)
    throw Error('The one-time code was not copied');
  // The person approves on GitHub's page; the section follows by itself.
  await fake.approve();
  await expect(account).toContainText('GitHub: octo');
  await expect(account).toContainText(
    'GitHub に octo としてログインしました。Git の作成者を「Octo Cat <583231+octo@users.noreply.github.com>」にしました。',
  );
  await expect(author.getByLabel('名前')).toHaveValue('Octo Cat');
  await expect(author.getByLabel('メールアドレス')).toHaveValue(
    '583231+octo@users.noreply.github.com',
  );
  const written = await readFile(globalConfig, 'utf8');
  if (!written.includes('name = Octo Cat') || !written.includes('583231+octo@users.noreply'))
    throw Error(`The Git author was not set: ${written}`);
  // The author can be changed here too.
  await author.getByLabel('名前').fill('Octo Writer');
  await author.getByRole('button', { name: '作成者を保存' }).click();
  await expect(author.getByRole('status')).toHaveText('作成者を保存しました。');
  if (!(await readFile(globalConfig, 'utf8')).includes('name = Octo Writer'))
    throw Error('The Git author was not saved');
  await page.screenshot({ path: 'test-results/irori-account-signed-in.png' });
  await expect(account).toContainText('未保存');
  await expect(account.getByRole('button', { name: '復元' })).toHaveCount(0);
  const phrase = account.getByLabel('シークレット 1 件の合言葉');
  await phrase.fill('short');
  await expect(account.getByRole('button', { name: '環境を保存' })).toBeDisabled();
  await phrase.fill(passphrase);
  await account.getByRole('button', { name: '環境を保存' }).click();
  await expect(account.getByText('保存しました。', { exact: true })).toBeVisible();
  await expect(phrase).toHaveValue('');
  await expect(account).toContainText('環境を保存：');
  await page.screenshot({ path: 'test-results/irori-account-settings.png' });
  // Restoring opens over the settings, and closing it goes back to them.
  await account.getByRole('button', { name: '復元', exact: true }).click();
  const restoring = page.getByRole('dialog', { name: '環境を復元' });
  await expect(restoring).toBeVisible();
  await expect(page.getByRole('dialog', { name: '設定' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(restoring).toHaveCount(0);
  await expect(account.getByRole('button', { name: '復元', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  await page.getByRole('button', { name: /^設定/ }).click();
  // The part last shown opens again.
  await expect(account).toContainText('環境を保存：');
  await expect(part('更新')).toBeVisible();
  await part('共通').click();
  await expect(page.locator('.settings-sheet')).not.toContainText('要ワークスペース');
  const saved = JSON.parse(await fake.stored());
  if (saved.vaults[0]?.repository !== 'octo/kb' || saved.preferences.theme !== 'dark')
    throw Error(`Unexpected saved environment: ${JSON.stringify(saved)}`);
  if (JSON.stringify(saved).includes(base)) throw Error('A device path reached GitHub');
  const routines = JSON.parse(await fake.stored('routines.json'));
  if (routines.routines[0]?.files[0]?.text !== routineYaml)
    throw Error(`Unexpected saved routines: ${JSON.stringify(routines)}`);
  const agentFiles = JSON.parse(await fake.stored('irori-agent.json'));
  if (
    agentFiles.files.map((file: { path: string }) => file.path).join() !==
    '.irori/shared/AGENTS.md,AGENTS.md'
  )
    throw Error(`Unexpected saved irori agent files: ${JSON.stringify(agentFiles)}`);
  const keys = await fake.stored('routine-keys.json');
  if (JSON.parse(keys).names?.join() !== 'SLACK_TOKEN')
    throw Error(`Unexpected saved secrets: ${keys}`);
  if ([token, sealedHere(token), passphrase].some((value) => keys.includes(value)))
    throw Error('A secret value or the passphrase reached GitHub');
  await app.close();

  // Device B starts empty and restores from the start screen, read in Japanese like device A.
  // Its first-run guide is put aside, as "Set up later" does (ADR 080).
  await chooseJapanese(path.join(base, 'device-b'));
  await new SettingsService(path.join(base, 'device-b')).save({
    setupDone: true,
    theme: 'light',
    editorAssistance: true,
    windowItems: { version: true },
  });
  app = await launch(path.join(base, 'device-b'), homeB);
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await expect(page.locator('.workspace-card')).toHaveCount(0);
  await page.getByRole('button', { name: 'GitHub から環境を復元' }).click();
  const sheet = page.getByRole('dialog', { name: '環境を復元' });
  await expect(sheet.getByRole('checkbox', { name: /Research/ })).toBeChecked();
  await expect(sheet).toContainText('octo/kb');
  await expect(sheet).toContainText('ワークスペース: Lab');
  await expect(sheet.getByRole('checkbox', { name: /受信箱/ })).toBeChecked();
  // B's AGENTS.md is the same; only the shared Schema is missing.
  await expect(sheet.getByRole('checkbox', { name: /irori agent のファイル/ })).toBeChecked();
  // What is missing is the checkbox's description (Astryx's CheckboxInput), not part of its name.
  await expect(
    sheet.getByRole('checkbox', { name: /irori agent のファイル/ }),
  ).toHaveAccessibleDescription(/1 件/);
  await expect(sheet.getByRole('checkbox', { name: /SLACK_TOKEN/ })).toBeChecked();
  const restoreButton = sheet.getByRole('button', { name: '復元', exact: true });
  await expect(restoreButton).toBeDisabled();
  // A wrong passphrase stops the restore before anything is cloned.
  await sheet.getByLabel('合言葉').fill('not the passphrase');
  await restoreButton.click();
  await expect(sheet).toContainText('合言葉が違うため、シークレットを開けません。');
  await sheet.getByLabel('合言葉').fill(passphrase);
  await expect(sheet.locator('.restore-parent code')).toHaveText(path.join(homeB, 'irori'));
  await page.screenshot({ path: 'test-results/irori-account-restore.png' });
  await restoreButton.click();
  await expect(sheet.getByRole('status')).toHaveText(
    'vault 1 件・ワークスペース 1 件・irori agent のファイル 1 件・ルーティン 1 件・シークレット 1 件を取り込みました。',
  );
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await sheet.getByRole('button', { name: '閉じる' }).click();
  await expect(sheet).toHaveCount(0);
  // These choices were mounted before restore. Their visible values,
  // effective CSS and the workspace that opens next must agree.
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'large');
  await page.getByRole('button', { name: /^設定/ }).click();
  const restored = page.locator('.settings-sheet');
  await restored.getByRole('button', { name: '言語とテーマ', exact: true }).click();
  await expect(restored.getByRole('radio', { name: 'ダーク', exact: true })).toBeChecked();
  await restored.getByRole('button', { name: 'ノートの表示', exact: true }).click();
  await expect(
    restored
      .getByRole('group', { name: '文字の大きさ' })
      .getByRole('radio', { name: '大', exact: true }),
  ).toBeChecked();
  await expect(restored.getByRole('switch', { name: 'コード支援' })).not.toBeChecked();
  await expect(restored.getByRole('switch', { name: 'プロパティを折りたたむ' })).toBeChecked();
  await restored.getByRole('button', { name: '画面に出すもの' }).click();
  await expect(restored.getByRole('switch', { name: 'バージョン' })).not.toBeChecked();
  expect((await page.evaluate(() => window.irori.deviceSettings())).windowItems).toEqual({});
  await page.keyboard.press('Escape');
  const card = page.locator('.workspace-card').filter({ hasText: 'Lab' });
  await expect(card).toContainText('Research');
  const cloned = await readFile(path.join(homeB, 'irori', 'kb', 'knowledge', 'note.md'), 'utf8');
  if (cloned !== '# Note\n') throw Error('The vault was not cloned');
  const added = await readFile(
    path.join(homeB, 'irori', 'you', 'routines', 'Inbox', 'routine.yaml'),
    'utf8',
  );
  if (added !== routineYaml) throw Error('The routine was not added');
  const sharedB = await readFile(
    path.join(homeB, 'irori', 'you', '.irori', 'shared', 'AGENTS.md'),
    'utf8',
  );
  if (sharedB !== 'Be brief.\n') throw Error('The shared Schema was not restored');
  const keptB = JSON.parse(await readFile(path.join(base, 'device-b', 'secrets.json'), 'utf8'));
  if (keptB.values.SLACK_TOKEN !== sealedHere(token))
    throw Error('The secret was not sealed on device B');
  await card.click();
  await expect(page.getByRole('navigation', { name: 'vault' })).toContainText('Research');
  await page.getByRole('button', { name: /^設定/ }).click();
  await page
    .locator('.settings-sheet')
    .getByRole('button', { name: 'ノートの表示', exact: true })
    .click();
  await expect(page.getByRole('switch', { name: 'コード支援' })).not.toBeChecked();
  // Restored over the settings, the account page behind reads this device again: it no longer
  // says that the next save leaves the routine out.
  await rm(path.join(homeB, 'irori', 'you', 'routines', 'Inbox'), { recursive: true });
  await restored.getByRole('button', { name: 'アカウント', exact: true }).click();
  const accountB = page.getByRole('region', { name: 'アカウント' });
  const leftOut = accountB.getByText('保存時に除外（この端末外）：ルーティン 1 件');
  await expect(leftOut).toBeVisible();
  await accountB.getByRole('button', { name: '復元', exact: true }).click();
  await sheet.getByRole('button', { name: '復元', exact: true }).click();
  await expect(sheet.getByRole('status')).toContainText('ルーティン 1 件');
  await sheet.getByRole('button', { name: '閉じる' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(leftOut).toHaveCount(0);
  await expect(accountB.getByRole('button', { name: '復元', exact: true })).toBeFocused();
  if (errors.length) throw Error(errors.join('\n'));
  console.log('Account UI smoke passed');
} finally {
  await app.close().catch(() => {});
  await rm(base, { recursive: true, force: true });
}
