import { _electron as electron, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';

// The first-run guide (ADR 080) on a device with no vault, through the real app. Each
// launch has its own home folder, so `~/irori` and Git's own configuration are
// disposable, and a stand-in GitHub CLI answers as a signed-in account would.
const base = await mkdtemp(path.join(tmpdir(), 'irori setup guide 日本語 '));
const errors: string[] = [];
const screens: string[] = [];

async function device(name: string, extraPath?: string) {
  const root = path.join(base, name);
  const home = path.join(root, 'home');
  await mkdir(home, { recursive: true });
  const env: Record<string, string> = Object.fromEntries(
    Object.entries({
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      IRORI_DATA_DIR: path.join(root, 'device'),
      GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
      PATH: extraPath ? `${extraPath}${path.delimiter}${process.env.PATH}` : process.env.PATH,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () =>
    electron.launch({
      args: [
        ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
        '.',
      ],
      env,
      timeout: 30000,
    });
  return { home, data: path.join(root, 'device'), launch };
}

async function open(app: Awaited<ReturnType<typeof electron.launch>>) {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  return page;
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `test-results/setup-guide-${name}.png`, fullPage: true });
  screens.push(name);
}

/** The device record as the host wrote it; none yet reads as empty. */
async function settingsOf(data: string): Promise<Record<string, unknown>> {
  const text = await readFile(path.join(data, 'device-settings.json'), 'utf8').catch(() => '{}');
  return JSON.parse(text) as Record<string, unknown>;
}

// 1. Without Git: language, the answer, and a vault made and opened with no typing.
{
  const { home, data, launch } = await device('plain');
  let app = await launch();
  try {
    const page = await open(app);
    // A new device starts in English (ADR 011); the guide's first question is the language.
    await expect(page.getByRole('heading', { name: 'Welcome to irori' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Setup steps' })).toContainText('Language');
    // No language is shown as chosen before one is: pressing English is the answer too.
    await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await shot(page, 'language');
    await page.getByRole('button', { name: '日本語' }).click();
    await expect(page.getByRole('heading', { name: 'Git を使いますか？' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('ja');
    await expect(page.getByText(/迷ったら「Git を使わずに始める」/)).toBeVisible();
    await shot(page, 'path');
    await page.getByRole('button', { name: /Git を使わずに始める/ }).click();
    // Without Git the guide skips the tools: the vault, its goal, comes next.
    await expect(page.getByRole('heading', { name: '最初の vault を用意する' })).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'セットアップの手順' }).getByRole('listitem'),
    ).toContainText(['言語', 'Git', 'vault']);
    // Only what ordinary folders can do is offered.
    const sources = page.getByRole('radiogroup', { name: '始め方' });
    await expect(sources.getByRole('radio')).toHaveText(['新しく作る', '手元のフォルダを開く']);
    await expect(sources.getByRole('radio', { name: '新しく作る' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByLabel('vault の名前')).toHaveValue('マイノート');
    const folder = path.join(home, 'irori', 'マイノート');
    await expect(page.locator('.setup-location code')).toHaveText(folder);
    await shot(page, 'vault-plain');
    // A folder inside a repository is refused; choosing another folder clears the reason.
    // The system folder dialog cannot be driven, so the main process answers it.
    // Without a folder it answers as a dialog put aside.
    const choose = (chosen?: string) =>
      app.evaluate(({ dialog }, chosen) => {
        dialog.showOpenDialog = (async () => ({
          canceled: !chosen,
          filePaths: chosen ? [chosen] : [],
        })) as unknown as typeof dialog.showOpenDialog;
      }, chosen);
    const repository = path.join(base, 'plain', 'repository');
    const loose = path.join(base, 'plain', 'loose');
    await mkdir(path.join(repository, 'inner'), { recursive: true });
    await mkdir(loose);
    execFileSync('git', ['init', '-q', repository]);
    // Opening a folder asks for the folder as it is chosen; a dialog put aside changes nothing.
    await choose();
    await sources.getByRole('radio', { name: '手元のフォルダを開く' }).click();
    await expect(sources.getByRole('radio', { name: '新しく作る' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await choose(path.join(repository, 'inner'));
    await sources.getByRole('radio', { name: '手元のフォルダを開く' }).click();
    await expect(page.getByLabel('vault の名前')).toHaveValue('inner');
    await page.getByRole('button', { name: '登録して始める' }).click();
    // The refusal names the repository the folder is inside (#887).
    await expect(page.getByRole('alert')).toContainText(
      /Git リポジトリ .*plain\/repository の中にあるため、このままでは vault にできません。/,
    );
    await choose(loose);
    await page.getByRole('button', { name: '変更' }).click();
    await expect(page.getByLabel('vault の名前')).toHaveValue('loose');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await sources.getByRole('radio', { name: '新しく作る' }).click();
    await expect(page.locator('.setup-location code')).toHaveText(folder);
    await page.getByRole('button', { name: '作成して始める' }).click();
    // The workspace of the new vault opens with the vault on show: its home, and its tile
    // chosen in the rail, never a workspace that says it has no vault.
    await expect(
      page.getByRole('navigation', { name: 'ワークスペース' }).getByText('マイワークスペース'),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: '最初の vault を用意する' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '新規作成', exact: true })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'vault' }).getByRole('button', { name: /^マイノート/ }),
    ).toHaveAttribute('aria-current', 'true');
    await expect(page.getByText('このワークスペースに vault がありません。')).toHaveCount(0);
    await shot(page, 'opened');
    // An ordinary folder, as asked: no repository even though Git is installed here.
    expect((await readdir(folder)).sort()).not.toContain('.git');
    expect((await readdir(folder)).sort()).toContain('.irori');
    expect((await settingsOf(data)).setupDone).toBe(true);
  } finally {
    await app.close();
  }
  // The guide is done on this device: the next launch is the start screen.
  app = await launch();
  try {
    const page = await open(app);
    await expect(page.getByRole('heading', { name: 'ワークスペースを選択' })).toBeVisible();
    await expect(page.locator('.workspace-card')).toContainText('マイワークスペース');
    // Combining proposes the vaults' own name, which no workspace has; a name that is
    // taken marks the field and says why under it, until the name changes.
    await page.getByRole('checkbox', { name: 'マイノート', exact: true }).check();
    const name = page.getByRole('textbox', { name: 'ワークスペース名' });
    await expect(name).toHaveValue('マイノート');
    await name.fill('マイワークスペース');
    await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('.start-create').getByRole('alert')).toHaveText(
      '同じ名前のワークスペースがあります。',
    );
    await name.fill('マイワークスペース 2');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(name).not.toHaveAttribute('aria-invalid');
  } finally {
    await app.close();
  }
}

// 2. With Git: the checklist finds Git and the GitHub account, saves the commit author,
// lists the account's repositories, and makes a repository.
{
  const bin = path.join(base, 'gh-bin');
  await mkdir(bin, { recursive: true });
  const gh = path.join(bin, 'gh');
  await writeFile(
    gh,
    [
      '#!/bin/sh',
      'case "$*" in',
      '  "api user --jq .login") echo octo ;;',
      `  "api user --jq {login: .login, id: .id, name: .name, email: .email}") echo '{"login":"octo","id":42,"name":"Octo Cat","email":null}' ;;`,
      `  "api user/repos"*) echo '[{"name":"octo/notes","private":true,"description":"Team notes"},{"name":"octo/site","private":false,"description":""}]' ;;`,
      '  "api user/orgs"*) echo "" ;;',
      '  *) echo "unexpected gh $*" >&2; exit 1 ;;',
      'esac',
      '',
    ].join('\n'),
  );
  await chmod(gh, 0o755);
  const { home, launch } = await device('git', bin);
  // octo/notes is a folder here, with a second branch to choose; no request reaches GitHub.
  const notesSeed = path.join(base, 'notes-seed'),
    notesRemote = path.join(base, 'notes.git');
  const fixtureGit = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  await mkdir(notesSeed);
  fixtureGit(notesSeed, 'init', '-q', '-b', 'main');
  await writeFile(path.join(notesSeed, 'README.md'), '# Notes\n');
  fixtureGit(notesSeed, 'add', '.');
  fixtureGit(notesSeed, 'commit', '-qm', 'Notes', '--no-gpg-sign');
  fixtureGit(notesSeed, 'branch', 'drafts');
  fixtureGit(base, 'clone', '-q', '--bare', notesSeed, notesRemote);
  fixtureGit(
    base,
    'config',
    '--file',
    path.join(home, '.gitconfig'),
    `url.${notesRemote}.insteadOf`,
    'https://github.com/octo/notes.git',
  );
  const app = await launch();
  try {
    const page = await open(app);
    await page.getByRole('button', { name: '日本語' }).click();
    await page.getByRole('button', { name: /Git を使う/ }).click();
    await expect(page.getByRole('heading', { name: 'Git の準備' })).toBeVisible();
    const checks = page.locator('.setup-check');
    await expect(checks.filter({ hasText: 'Git' }).first()).toHaveAttribute('data-state', 'ok');
    await expect(checks.filter({ hasText: 'GitHub' })).toContainText('octo でログイン中');
    // Git has no author yet: the account's are offered, and Next waits for them.
    const author = checks.filter({ hasText: 'コミットの作成者' });
    await expect(author.getByLabel('作成者名')).toHaveValue('Octo Cat');
    await expect(author.getByLabel('メールアドレス')).toHaveValue(
      '42+octo@users.noreply.github.com',
    );
    const next = page.getByRole('button', { name: '次へ' });
    await expect(next).toBeDisabled();
    await expect(next).toHaveAccessibleDescription('コミットの作成者を保存すると、次へ進めます。');
    await shot(page, 'tools');
    // Saved from the keyboard, the focus goes on to Next.
    await author.getByLabel('メールアドレス').press('Enter');
    await expect(author).toHaveAttribute('data-state', 'ok');
    await expect(next).toBeFocused();
    await expect(page.getByText('コミットの作成者を保存すると、次へ進めます。')).toHaveCount(0);
    await expect(author).toContainText('Octo Cat <42+octo@users.noreply.github.com>');
    expect(
      execFileSync('git', ['config', '--global', 'user.name'], {
        env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig') },
        encoding: 'utf8',
      }).trim(),
    ).toBe('Octo Cat');
    await page.getByRole('button', { name: '次へ' }).click();
    const sources = page.getByRole('radiogroup', { name: '始め方' });
    await expect(sources.getByRole('radio')).toHaveText([
      '新しく作る',
      'GitHub から取得',
      '手元のフォルダを開く',
    ]);
    // The account's repositories are chosen with a click; the clone goes beside the others.
    await sources.getByRole('radio', { name: 'GitHub から取得' }).click();
    const list = page.getByRole('radiogroup', { name: 'リポジトリ' });
    await expect(list.getByRole('radio')).toHaveCount(2);
    // A filter that names none says so in the list, and clearing it brings them back.
    const filter = page.getByLabel('リポジトリを絞り込む、または URL を入力');
    await filter.fill('zzzz-nothing');
    await expect(list.getByText('None', { exact: true })).toBeVisible();
    await filter.fill('');
    await expect(list.getByRole('radio')).toHaveCount(2);
    await list.getByRole('radio', { name: /octo\/notes/ }).click();
    // Its branches are offered, the default first and chosen.
    const branch = page.getByRole('combobox', { name: 'ブランチ' });
    await expect(branch.locator('option')).toHaveText(['main（既定）', 'drafts']);
    await expect(branch).toHaveValue('');
    await branch.selectOption('drafts');
    await expect(page.getByLabel('vault の名前')).toHaveValue('notes');
    await expect(page.locator('.setup-location code')).toHaveText(
      path.join(home, 'irori', 'notes'),
    );
    await expect(page.getByRole('button', { name: '取得して始める' })).toBeEnabled();
    await shot(page, 'vault-clone');
    // A new vault offers a private GitHub repository; without it, a local repository.
    await sources.getByRole('radio', { name: '新しく作る' }).click();
    const publish = page.getByRole('checkbox', { name: 'GitHub にもリポジトリを作る' });
    await expect(publish).toBeChecked();
    await expect(page.getByLabel('リポジトリ名')).toHaveValue('notes');
    await expect(page.getByLabel('公開範囲')).toHaveValue('private');
    await shot(page, 'vault-create-git');
    await publish.uncheck();
    await page.getByLabel('vault の名前').fill('Research');
    await page.getByRole('button', { name: '作成して始める' }).click();
    await expect(
      page.getByRole('navigation', { name: 'ワークスペース' }).getByText('マイワークスペース'),
    ).toBeVisible({ timeout: 15000 });
    const folder = path.join(home, 'irori', 'Research');
    expect(await readdir(folder)).toContain('.git');
    expect(
      execFileSync('git', ['log', '-1', '--format=%an <%ae>'], {
        cwd: folder,
        env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig') },
        encoding: 'utf8',
      }).trim(),
    ).toBe('Octo Cat <42+octo@users.noreply.github.com>');
  } finally {
    await app.close();
  }
}

// 3. Put aside: the start screen as before, kept so across a restart, and the guide again on request.
{
  const { data, launch } = await device('skipped');
  let app = await launch();
  try {
    const page = await open(app);
    await expect(page.getByRole('heading', { name: 'Welcome to irori' })).toBeVisible();
    await page.getByRole('button', { name: 'Set up later' }).click();
    await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
    await expect.poll(async () => (await settingsOf(data)).setupDone).toBe(true);
  } finally {
    await app.close();
  }
  app = await launch();
  try {
    const page = await open(app);
    await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
    await page.getByRole('button', { name: 'Guided setup' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to irori' })).toBeVisible();
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.getByText(/If unsure, choose “Start without Git”/)).toBeVisible();
    await page.getByRole('button', { name: /Start without Git/ }).click();
    await expect(page.getByRole('heading', { name: 'Set up your first vault' })).toBeVisible();
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('heading', { name: 'Do you use Git?' })).toBeVisible();
    await page.getByRole('button', { name: 'Set up later' }).click();
    await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
  } finally {
    await app.close();
  }
}

// 4. A device that already has a vault, from before the guide existed, is past its first run.
{
  const { data, launch } = await device('existing');
  const files = new FileService(data);
  await files.init();
  const root = path.join(base, 'existing', 'Old notes');
  await mkdir(root, { recursive: true });
  await files.register(root, 'Old notes', 'personal');
  const app = await launch();
  try {
    const page = await open(app);
    await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Welcome to irori' })).toHaveCount(0);
    await expect.poll(async () => (await settingsOf(data)).setupDone).toBe(true);
  } finally {
    await app.close();
  }
}

// 5. A name that is taken is said at its field: a folder's before the vault is made, a GitHub
// repository's after, when only the repository's name is left to change.
{
  const bin = path.join(base, 'gh-taken');
  await mkdir(bin);
  const remotes = path.join(base, 'octo-remotes');
  await mkdir(remotes);
  const gh = path.join(bin, 'gh');
  await writeFile(
    gh,
    [
      '#!/bin/sh',
      'case "$*" in',
      '  "api user --jq .login") echo octo ;;',
      '  "api user/orgs"*) echo "" ;;',
      '  "api user"*) echo \'{"login":"octo","id":42,"name":"Octo Cat","email":null}\' ;;',
      '  "config get git_protocol"*) echo https ;;',
      '  "repo create octo/taken "*) echo \'GraphQL: Name already exists on this account (createRepository)\' >&2; exit 1 ;;',
      `  "repo create "*) git init --quiet --bare '${remotes}/research.git'; echo "https://github.com/$3" ;;`,
      '  *) echo "unexpected gh $*" >&2; exit 1 ;;',
      'esac',
      '',
    ].join('\n'),
  );
  await chmod(gh, 0o755);
  const { home, launch } = await device('taken', bin);
  await writeFile(
    path.join(home, '.gitconfig'),
    `[user]\n\tname = Fixture\n\temail = fixture@example.invalid\n[commit]\n\tgpgsign = false\n[url "${remotes}/"]\n\tinsteadOf = https://github.com/octo/\n`,
  );
  const vaults = path.join(home, 'irori');
  await mkdir(path.join(vaults, 'マイノート'), { recursive: true });
  const app = await launch();
  try {
    const page = await open(app);
    await page.getByRole('button', { name: '日本語' }).click();
    await page.getByRole('button', { name: /Git を使う/ }).click();
    await page.getByRole('button', { name: '次へ' }).click();
    const name = page.getByLabel('vault の名前');
    const repository = page.getByLabel('リポジトリ名');
    await expect(repository).toHaveValue('notes');
    // The folder of that name is taken: the next free one is offered (ADR 107).
    await expect(page.locator('.setup-location code')).toContainText('マイノート 2');
    await name.fill('研究');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await repository.fill('taken');
    await page.getByRole('button', { name: '作成して始める' }).click();
    await expect(repository).toHaveAccessibleDescription(
      '同じ名前のリポジトリが GitHub にすでにあります。',
    );
    await expect(repository).toBeFocused();
    await expect(page.locator('.error-message')).toHaveText(
      'vault は作成しましたが、GitHub への公開は完了していません。',
    );
    // The vault is there: it is not named or made again, and there is no way back to that.
    await expect(name).toBeDisabled();
    await expect(page.getByRole('button', { name: '戻る' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'このまま開く' })).toBeEnabled();
    await shot(page, 'repository-taken');
    await repository.fill('research');
    await expect(repository).not.toHaveAttribute('aria-invalid', 'true');
    await page.getByRole('button', { name: 'GitHub に公開' }).click();
    await expect(
      page.getByRole('navigation', { name: 'ワークスペース' }).getByText('マイワークスペース'),
    ).toBeVisible({ timeout: 15000 });
    expect((await readdir(vaults)).sort()).toEqual(['マイノート', '研究'].sort());
    const head = (cwd: string) =>
      execFileSync('git', ['rev-parse', 'main'], { cwd, encoding: 'utf8' }).trim();
    expect(head(path.join(remotes, 'research.git'))).toBe(head(path.join(vaults, '研究')));
  } finally {
    await app.close();
  }
}

expect(errors).toEqual([]);
await writeFile(
  'test-results/setup-guide-ui-smoke.json',
  JSON.stringify({ screens, errors }, null, 2),
);
console.log(
  "Setup guide UI passed: without Git a vault is made and opened with no typing; with Git the checklist, author, repository list with the chosen repository's branches and a new repository work; putting the guide aside is kept and it opens again on request; a device that has a vault skips it; a name that is taken is said at its field, and a repository's is changed and published from there.",
);
