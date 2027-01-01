import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// A vault holding another repository as a submodule (ADR 022): it is added from
// Source control, edited, committed and pushed in its own repository, and fetched
// again from the picker after its files are gone.
const base = await mkdtemp(path.join(tmpdir(), 'irori submodules ui '));
function git(root: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=UI fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'protocol.file.allow=always',
      ...args,
    ],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trimEnd();
}
const library = path.join(base, 'library.git'),
  seed = path.join(base, 'seed');
git(base, 'init', '--bare', '--initial-branch=main', library);
await mkdir(seed);
git(seed, 'init', '-b', 'main');
await writeFile(path.join(seed, 'doc.md'), '# Library\n');
git(seed, 'add', '.');
git(seed, 'commit', '-m', 'Library note');
git(seed, 'push', library, 'HEAD:main');
const files = new FileService(path.join(base, 'device'));
await files.init();
const root = path.join(base, 'サブモジュールのKB');
await mkdir(root);
git(root, 'init', '-b', 'main');
await files.register(root, 'サブモジュールのKB', 'personal');
await writeFile(path.join(root, 'README.md'), '# Main\n');
git(root, 'add', '.');
git(root, 'commit', '-m', 'Main vault');
// The GitHub URL reaches the disposable bare repository only through this test's config.
const globalConfig = path.join(base, 'gitconfig');
for (const [key, value] of [
  [`url.${library}.insteadOf`, 'https://github.com/irori-fixture/library.git'],
  ['protocol.file.allow', 'always'],
  ['user.name', 'UI fixture'],
  ['user.email', 'fixture@example.invalid'],
  ['commit.gpgsign', 'false'],
])
  git(base, 'config', '--file', globalConfig, key, value);
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  IRORI_DATA_DIR: files.dataDir,
  GIT_CONFIG_GLOBAL: globalConfig,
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
  await page.getByRole('checkbox', { name: /サブモジュールのKB/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  await page
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: /^変更/ })
    .click();
  const panel = page.getByRole('region', { name: 'ソース管理' });
  const picker = panel.getByRole('combobox', { name: 'リポジトリ' });
  await expect(panel.locator('.git-repository-bar')).toBeVisible();
  await expect(picker).toHaveCount(0);

  // Add: the folder follows the repository's name, and Git stages the submodule.
  await panel.getByLabel('その他の Git 操作').click();
  await page.getByRole('menuitem', { name: 'submodule を追加…' }).click();
  const dialog = page.getByRole('dialog', { name: 'submodule を追加' });
  const url = dialog.getByRole('textbox', { name: 'GitHub のリポジトリ URL' });
  const folder = dialog.getByRole('textbox', { name: 'フォルダ' });
  // What is wrong is told at its field, and goes as soon as the value is right.
  await url.fill('https://example.invalid/irori-fixture/library.git');
  await dialog.getByRole('button', { name: '追加', exact: true }).click();
  await expect(url).toBeFocused();
  await expect(url).toHaveAccessibleDescription(
    'GitHub の HTTPS または SSH のリポジトリ URL を入力してください。',
  );
  await url.fill('https://github.com/irori-fixture/library.git');
  await expect(url).not.toHaveAttribute('aria-invalid', 'true');
  await expect(folder).toHaveValue('library');
  await folder.fill('projects/library');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: '追加', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(picker).toBeVisible();
  await expect(panel.locator('.git-file')).toHaveCount(2);
  await panel.getByRole('textbox', { name: 'commit メッセージ' }).fill('Add the library');
  await panel.getByRole('button', { name: 'コミット', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('コミットしました');
  expect(git(root, 'ls-tree', 'HEAD', 'projects/library')).toMatch(/^160000 commit /);

  // Edit inside the submodule: the vault lists nothing, the submodule lists the file.
  await writeFile(path.join(root, 'projects/library/doc.md'), '# Library\n\nEdited in irori\n');
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await expect(panel.locator('.git-file')).toHaveCount(0);
  await expect(picker.locator('option', { hasText: 'projects/library' })).toContainText('●');
  await picker.selectOption('projects/library');
  await expect(panel.locator('.git-branch')).toContainText('main');
  await expect(panel.locator('.git-file').filter({ hasText: 'doc.md' })).toBeVisible();
  await expect(panel.getByRole('menuitem', { name: 'submodule を追加…' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'すべて追加', exact: true }).click();
  await panel.getByRole('textbox', { name: 'commit メッセージ' }).fill('Edit the library');
  await panel.getByRole('button', { name: 'コミット', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('コミットしました');
  await panel.getByRole('button', { name: 'Push', exact: true }).click();
  const confirmation = panel.getByRole('region', { name: 'Git 操作の確認' });
  await expect(confirmation).toContainText('サブモジュールのKB / projects/library');
  await confirmation.getByRole('button', { name: 'Push', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('送信しました');
  expect(git(base, `--git-dir=${library}`, 'log', '-1', '--format=%s', 'main')).toBe(
    'Edit the library',
  );
  await page.screenshot({ path: 'test-results/irori-submodule.png' });

  // A submodule whose files are gone is fetched again from the picker, on its branch.
  await picker.selectOption('');
  git(root, 'commit', '--all', '-m', 'Record the library');
  git(root, 'submodule', 'deinit', '--force', '--', 'projects/library');
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await expect(picker.locator('option', { hasText: 'projects/library' })).toContainText('未取得');
  await picker.selectOption('projects/library');
  await panel.getByRole('button', { name: '取得', exact: true }).click();
  await expect(panel.locator('.git-branch')).toContainText('main');
  expect(await readFile(path.join(root, 'projects/library/doc.md'), 'utf8')).toContain(
    'Edited in irori',
  );

  // The list of the vault's repositories opens the page of the one clicked, at the branch
  // checked out as the list opens. The browser is the system's: what it would open is kept.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = async (url) => void opened.push(url);
  });
  const opened = () =>
    app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened.splice(0));
  git(root, 'remote', 'add', 'origin', 'https://github.com/irori-fixture/kb.git');
  await page
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: /^ファイル/ })
    .click();
  const listButton = page
    .locator('.brain-panel')
    .getByRole('button', { name: 'GitHub リポジトリとブランチ', exact: true });
  const openRow = async (repository: string, url: string) => {
    await page
      .locator('.vault-repositories-list li')
      .filter({ hasText: repository })
      .getByRole('button', { name: 'GitHub で開く', exact: true })
      .click();
    await expect.poll(opened).toEqual([url]);
  };
  await listButton.click();
  await expect(page.locator('.vault-repositories-name')).toHaveText([
    'irori-fixture/kb',
    'irori-fixture/library',
  ]);
  await openRow('irori-fixture/library', 'https://github.com/irori-fixture/library/tree/main');
  await openRow('irori-fixture/kb', 'https://github.com/irori-fixture/kb/tree/main');
  await page
    .locator('.vault-repositories')
    .getByRole('button', { name: '閉じる', exact: true })
    .click();
  await expect(page.locator('.vault-repositories-list')).toHaveCount(0);
  git(path.join(root, 'projects/library'), 'switch', '-c', 'draft');
  await listButton.click();
  await openRow('irori-fixture/library', 'https://github.com/irori-fixture/library/tree/draft');
  expect(errors).toEqual([]);
  console.log('Submodule UI checks passed with disposable Git repositories; no live GitHub.');
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
