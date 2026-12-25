import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import type { Space } from '../src/domain/types';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

async function checkUnrelatedFileEvent(
  app: ElectronApplication,
  page: Page,
  scopeId: string,
  otherScopeId: string,
) {
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  await app.evaluate(({ ipcMain }, scopeId) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const original = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('irori')!;
    const fixture = { original, reads: 0, declarations: 0 };
    (globalThis as unknown as { unrelatedReadFixture: typeof fixture }).unrelatedReadFixture =
      fixture;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', (event, method, ...args) => {
      if (method === 'read' && args[0] === scopeId && args[1] === 'memo.md') fixture.reads++;
      if (method === 'notesDeclaration' && args[0] === scopeId) fixture.declarations++;
      return original(event, method, ...args);
    });
  }, scopeId);
  const counts = () =>
    app.evaluate(() => {
      const { reads, declarations } = (
        globalThis as unknown as { unrelatedReadFixture: { reads: number; declarations: number } }
      ).unrelatedReadFixture;
      return { reads, declarations };
    });
  const send = (scopeId: string) =>
    app.evaluate(({ BrowserWindow }, scopeId) => {
      BrowserWindow.getAllWindows()[0].webContents.send('irori:event', { type: 'files', scopeId });
    }, scopeId);
  // The reads one event starts land at different times; wait until none arrive.
  const settled = async () => {
    let last = JSON.stringify(await counts());
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(500);
      const now = JSON.stringify(await counts());
      if (now === last) return JSON.parse(now) as { reads: number; declarations: number };
      last = now;
    }
    throw Error(`File event reads did not settle: ${last}`);
  };
  try {
    // What one event of this vault refreshes here.
    await send(scopeId);
    await expect.poll(async () => (await counts()).reads).toBe(1);
    const own = await settled();
    expect(own.declarations).toBeGreaterThan(0);
    // Events reach the renderer in the order they are sent, so the other
    // vault's event has been handled once this vault's next event is.
    await send(otherScopeId);
    await send(scopeId);
    await expect.poll(async () => (await counts()).reads).toBe(2);
    // A file in another vault refreshes nothing here: neither the document
    // open in this one nor its notes declaration.
    expect((await settled()).declarations).toBe(own.declarations * 2);
  } finally {
    await app.evaluate(({ ipcMain }) => {
      const fixture = (
        globalThis as unknown as {
          unrelatedReadFixture: { original: (...args: unknown[]) => unknown };
        }
      ).unrelatedReadFixture;
      ipcMain.removeHandler('irori');
      ipcMain.handle('irori', fixture.original);
    });
  }
}

async function checkConcurrentReconcile(
  app: ElectronApplication,
  page: Page,
  root: string,
  scopeId: string,
) {
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  // Hold actual read responses in the main-process fixture, never replacing the renderer's HostAPI.
  await app.evaluate(({ ipcMain }, scopeId) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const original = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('irori')!;
    const fixture = {
      original,
      holding: true,
      pending: [] as { value: unknown; resolve: (value: unknown) => void }[],
    };
    (globalThis as unknown as { gitReadFixture: typeof fixture }).gitReadFixture = fixture;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', async (event, method, ...args) => {
      const result = await original(event, method, ...args);
      if (method !== 'read' || args[0] !== scopeId || args[1] !== 'memo.md' || !fixture.holding)
        return result;
      return new Promise((resolve) => fixture.pending.push({ value: result, resolve }));
    });
  }, scopeId);
  try {
    const text = await readFile(path.join(root, 'memo.md'), 'utf8');
    await writeFile(path.join(root, 'memo.md'), `${text}\nConcurrent reconcile fixture\n`);
    await app.evaluate(({ BrowserWindow }, scopeId) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.webContents.send('irori:event', { type: 'files', scopeId });
      window.webContents.send('irori:event', { type: 'files', scopeId });
    }, scopeId);
    await expect
      .poll(() =>
        app.evaluate(
          () =>
            (globalThis as unknown as { gitReadFixture: { pending: unknown[] } }).gitReadFixture
              .pending.length,
        ),
      )
      .toBeGreaterThanOrEqual(2);
    await app.evaluate(() => {
      const fixture = (
        globalThis as unknown as {
          gitReadFixture: {
            holding: boolean;
            pending: { value: unknown; resolve: (value: unknown) => void }[];
          };
        }
      ).gitReadFixture;
      fixture.holding = false;
      const newest = fixture.pending.pop()!;
      newest.resolve(newest.value);
    });
    await expect(page.locator('.document-editor')).toContainText('Concurrent reconcile fixture');
    await app.evaluate(() => {
      const fixture = (
        globalThis as unknown as {
          gitReadFixture: {
            pending: { value: unknown; resolve: (value: unknown) => void }[];
          };
        }
      ).gitReadFixture;
      for (const pending of fixture.pending.splice(0)) pending.resolve(pending.value);
    });
    await page.evaluate(async (scopeId) => {
      await window.irori.gitStatus(scopeId);
      await new Promise(requestAnimationFrame);
    }, scopeId);
    await expect(page.locator('.conflict')).toHaveCount(0);
    await expect(page.locator('.document-editor')).toContainText('Concurrent reconcile fixture');
    await page.locator('.ProseMirror').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.insertText('Saved after concurrent refresh\n');
    await page.keyboard.press('ControlOrMeta+s');
    await expect
      .poll(() => readFile(path.join(root, 'memo.md'), 'utf8'))
      .toContain('Saved after concurrent refresh');
  } finally {
    await app.evaluate(({ ipcMain }) => {
      type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
      const fixture = (
        globalThis as unknown as {
          gitReadFixture: {
            original: Handler;
            pending: { value: unknown; resolve: (value: unknown) => void }[];
          };
        }
      ).gitReadFixture;
      for (const pending of fixture.pending) pending.resolve(pending.value);
      ipcMain.removeHandler('irori');
      ipcMain.handle('irori', fixture.original);
    });
  }
}

const base = await mkdtemp(path.join(tmpdir(), 'irori git UI '));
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
      ...args,
    ],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trimEnd();
}
const files = new FileService(path.join(base, 'device'));
await files.init();
const spaces: Space[] = [];
for (const [name, category] of [
  ['個人KB', 'personal'],
  ['チームKB', 'team'],
] as const) {
  const root = path.join(base, name);
  await mkdir(root);
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'UI fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'commit.gpgsign', 'false');
  spaces.push(await files.register(root, name, category));
  await writeFile(path.join(root, 'memo.md'), `# ${name}\n\nOriginal 日本語\n`);
  git(root, 'add', '.');
  git(root, 'commit', '-m', `${name} initial`);
}
const root = spaces[0].root,
  remote = path.join(base, 'remote.git'),
  peer = path.join(base, 'peer');
git(base, 'init', '--bare', '--initial-branch=main', remote);
git(root, 'remote', 'add', 'origin', remote);
git(root, 'push', '-u', 'origin', 'main');
git(base, 'clone', remote, peer);
// The repository carries a Git AI Standard note naming memo.md's third line as a collaborator's.
const initial = git(root, 'rev-parse', 'HEAD');
execFileSync('git', ['notes', '--ref=ai', 'add', '-F', '-', initial], {
  cwd: root,
  input:
    'memo.md\n  h_0123456789abcd 3\n---\n' +
    JSON.stringify({
      schema_version: 'authorship/3.0.0',
      base_commit_sha: initial,
      prompts: {},
      humans: { h_0123456789abcd: { author: 'Collaborator <c@example.invalid>' } },
    }),
  stdio: ['pipe', 'pipe', 'pipe'],
});
// URL rewriting is confined to this disposable test config. The product runs real Git clone.
const seed = path.join(base, 'seed'),
  cloneRemote = path.join(base, 'catalog.git');
await mkdir(seed);
git(seed, 'init', '-b', 'main');
git(seed, 'config', 'user.name', 'UI fixture');
git(seed, 'config', 'user.email', 'fixture@example.invalid');
git(seed, 'config', 'commit.gpgsign', 'false');
await writeFile(path.join(seed, 'memo.md'), '# Catalog\n');
git(seed, 'add', '.');
git(seed, 'commit', '-m', 'Catalog initial');
const catalogCommit = git(seed, 'rev-parse', 'HEAD');
execFileSync('git', ['notes', '--ref=ai', 'add', '-F', '-', catalogCommit], {
  cwd: seed,
  input:
    'memo.md\n  h_0123456789abcd 1\n---\n' +
    JSON.stringify({
      schema_version: 'authorship/3.0.0',
      base_commit_sha: catalogCommit,
      prompts: {},
      humans: { h_0123456789abcd: { author: 'Collaborator <c@example.invalid>' } },
    }),
  stdio: ['pipe', 'pipe', 'pipe'],
});
// A second branch, with a file main lacks, to clone by choosing it.
git(seed, 'checkout', '-q', '-b', 'drafts');
await writeFile(path.join(seed, 'draft.md'), '# Draft\n');
git(seed, 'add', 'draft.md');
git(seed, 'commit', '-m', 'Catalog draft');
git(seed, 'checkout', '-q', 'main');
git(base, 'clone', '--bare', seed, cloneRemote);
git(seed, 'push', cloneRemote, 'refs/notes/ai:refs/notes/ai');
const globalConfig = path.join(base, 'gitconfig');
git(
  base,
  'config',
  '--file',
  globalConfig,
  `url.${cloneRemote}.insteadOf`,
  'https://github.com/irori-fixture/catalog.git',
);
git(
  base,
  'config',
  '--file',
  globalConfig,
  `url.${path.join(base, 'missing.git')}.insteadOf`,
  'https://github.com/irori-fixture/missing.git',
);
// A repository over SSH that never answers, for a clone to be stopped.
git(base, 'config', '--file', globalConfig, 'core.sshCommand', 'sleep 20 #');
// Vaults made in the app commit with the person's own identity.
git(base, 'config', '--file', globalConfig, 'user.name', 'UI fixture');
git(base, 'config', '--file', globalConfig, 'user.email', 'fixture@example.invalid');
git(base, 'config', '--file', globalConfig, 'commit.gpgsign', 'false');
// A stand-in for the GitHub CLI, signed in as `octo` with the organization `team-a`.
// `repo create` makes a bare repository and points the new github.com URL at it,
// except for `octo/taken`, which GitHub refuses as an existing name.
const ghBin = path.join(base, 'bin'),
  ghLog = path.join(base, 'gh.log'),
  github = path.join(base, 'github');
await mkdir(ghBin);
await writeFile(
  path.join(ghBin, 'gh'),
  `#!/bin/sh
printf '%s|%s\\n' "$GH_HOST" "$*" >> '${ghLog}'
case "$*" in
  "api user --jq .login") echo octo ;;
  "api user/orgs --paginate --jq .[].login") echo team-a ;;
  "config get git_protocol --host github.com") echo https ;;
  "repo create octo/taken "*)
    echo 'GraphQL: Name already exists on this account (createRepository)' >&2; exit 1 ;;
  "repo create "*)
    bare='${github}'/"$3.git"
    git init --quiet --bare "$bare" &&
      git config --file "$GIT_CONFIG_GLOBAL" "url.$bare.insteadOf" "https://github.com/$3.git" || exit 1
    echo "https://github.com/$3" ;;
  *) echo "unknown command $*" >&2; exit 1 ;;
esac
`,
);
await chmod(path.join(ghBin, 'gh'), 0o755);
const ghCalls = async () =>
  (await readFile(ghLog, 'utf8').catch(() => '')).split('\n').filter(Boolean);
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  IRORI_DATA_DIR: files.dataDir,
  // A system-wide author would mask the missing-identity scenario.
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: globalConfig,
  PATH: [ghBin, process.env.PATH].filter(Boolean).join(path.delimiter),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
/** A change is discarded from its row or its menu, after being asked (ADR 107). */
async function checkDiscard(app: ElectronApplication, page: Page, root: string) {
  const panel = page.locator('.git-sidebar, .git-workspace-detail');
  const refresh = panel.getByRole('button', { name: '更新', exact: true });
  const committed = await readFile(path.join(root, 'memo.md'), 'utf8');
  await writeFile(path.join(root, 'memo.md'), 'To be discarded\n');
  await writeFile(path.join(root, 'thrown.md'), 'A new file\n');
  await refresh.click();
  // There is no system trash on every test machine: the request is what is checked.
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (filename) => {
      const fs = process.getBuiltinModule('node:fs/promises');
      // Out of the repository, as the system's trash is.
      await fs.rename(filename, filename.replace(/[^/]+\/([^/]+)$/, '$1.trashed'));
      // A slow trash: the file is away for longer than the window waits for a replaced one.
      await new Promise((done) => setTimeout(done, 1200));
    };
  });
  // The note open in a tab only shows the restored words; nothing says it was gone meanwhile.
  await page.evaluate(() => {
    new MutationObserver(() => {
      const alert = document.querySelector('[role="alert"]')?.textContent;
      if (alert) Object.assign(window, { alerted: alert });
    }).observe(document.body, { childList: true, subtree: true });
  });
  await expect(page.locator('.ProseMirror')).toContainText('To be discarded');
  const button = panel.getByRole('button', { name: 'memo.md の変更を破棄', exact: true });
  await expect(button).toHaveCSS('opacity', '0');
  // While the list is read again the button is disabled, and Tab would pass it by.
  await expect(button).toBeEnabled();
  await panel.locator('.git-file').filter({ hasText: 'memo.md' }).focus();
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '変更を破棄' });
  await expect(dialog).toContainText('memo.md');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await readFile(path.join(root, 'memo.md'), 'utf8')).toBe('To be discarded\n');
  await button.click();
  await dialog.getByRole('button', { name: '破棄', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('破棄しました');
  // Said, not shown: nothing pushes the list down.
  await expect(panel.locator('.git-notice[role="status"]')).toHaveCount(0);
  expect(await readFile(path.join(root, 'memo.md'), 'utf8')).toBe(committed);
  await expect(page.locator('.ProseMirror')).not.toContainText('To be discarded');
  expect(await page.evaluate(() => (window as { alerted?: string }).alerted)).toBeUndefined();
  // What was given up is kept, and can be taken back from the trash.
  expect(await readFile(path.join(root, '..', 'memo.md.trashed'), 'utf8')).toBe(
    'To be discarded\n',
  );

  await panel.locator('.git-file').filter({ hasText: 'thrown.md' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '破棄', exact: true }).click();
  await dialog.getByRole('button', { name: '破棄', exact: true }).click();
  await expect(panel.locator('.git-file').filter({ hasText: 'thrown.md' })).toHaveCount(0);
  expect(await readFile(path.join(root, '..', 'thrown.md.trashed'), 'utf8')).toBe('A new file\n');
}
let app = await launch();
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  let page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  await expect(page.getByRole('checkbox')).toHaveCount(2);
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  await page
    .getByRole('region', { name: 'Knowledge', exact: true })
    .getByRole('button', { name: 'memo', exact: true })
    .click();
  await page.getByRole('button', { name: /^ノートの情報/ }).click();
  await expect(page.locator('.note-info')).toContainText('人が書いた行 1');
  await expect(
    page.getByRole('dialog', { name: 'ノートの情報' }).getByRole('button', { name: '閉じる' }),
  ).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nUI saved 日本語\n');
  const modes = page.getByRole('radiogroup', { name: 'vault の表示' });
  const notesView = modes.getByRole('radio', { name: 'ファイル', exact: true });
  const gitView = modes.getByRole('radio', { name: /^変更/ });
  await notesView.focus();
  await expect(notesView).toHaveAttribute('tabindex', '0');
  await page.keyboard.press('ArrowRight');
  await expect(gitView).toBeFocused();
  await expect(gitView).toBeChecked();
  let sidebar = page.getByRole('region', { name: 'ソース管理' });
  let panel = page.locator('.git-sidebar, .git-workspace-detail');
  await expect(sidebar).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('Editing with source control open\n');
  await expect
    .poll(() => readFile(path.join(root, 'memo.md'), 'utf8'))
    .toContain('Editing with source control open');
  await checkUnrelatedFileEvent(app, page, spaces[0].scopeId, spaces[1].scopeId);
  await checkConcurrentReconcile(app, page, root, spaces[0].scopeId);
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await panel.locator('.git-file').filter({ hasText: 'memo.md' }).click();
  await expect(panel.getByLabel('差分', { exact: true })).toContainText('+UI saved 日本語');
  await expect(panel.getByLabel('差分', { exact: true })).toContainText(
    'Editing with source control open',
  );
  await panel.getByRole('button', { name: 'ノートに戻る' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await expect(sidebar).toBeVisible();
  await panel.getByRole('button', { name: 'memo.md をステージする', exact: true }).click();
  await expect(
    panel.getByRole('button', { name: 'memo.md をステージから外す', exact: true }),
  ).toBeEnabled();
  expect(git(root, 'diff', '--cached', '--', 'memo.md')).toContain('UI saved 日本語');
  await panel.getByRole('button', { name: 'memo.md をステージから外す', exact: true }).click();
  await expect(
    panel.getByRole('button', { name: 'memo.md をステージする', exact: true }),
  ).toBeEnabled();
  await page.screenshot({ path: 'test-results/irori-source-control.png' });
  await writeFile(path.join(root, 'extra.md'), '# Extra staged note');
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await panel.getByRole('button', { name: 'すべて追加', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('すべて追加しました');
  await panel.getByRole('button', { name: 'すべて解除', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('すべて外しました');
  await panel.getByRole('button', { name: 'すべて追加', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('すべて追加しました');
  await writeFile(path.join(root, 'extra.md'), '# Extra after staging');
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await expect(panel.locator('.git-file').filter({ hasText: 'extra.md' })).toHaveCount(2);
  // A burst of file events must refresh the open diff rather than restart it:
  // the view keeps its content and still ends on the newest bytes.
  await panel.locator('.git-file').filter({ hasText: 'extra.md' }).last().click();
  await expect(panel.getByLabel('差分', { exact: true })).toContainText('Extra after staging');
  for (const line of ['burst one', 'burst two', 'burst three'])
    await writeFile(path.join(root, 'extra.md'), `# Extra after staging\n\n${line}\n`);
  await expect(panel.getByLabel('差分', { exact: true })).toContainText('burst three');
  await expect(panel.getByLabel('差分', { exact: true })).not.toContainText('差分を読み込み中');
  await writeFile(path.join(root, 'extra.md'), '# Extra after staging');
  await expect(panel.getByLabel('差分', { exact: true })).not.toContainText('burst three');
  await panel.getByRole('button', { name: 'ノートに戻る' }).click();
  await panel.getByRole('textbox', { name: 'commit メッセージ' }).fill('UI note update');
  await panel.getByRole('button', { name: 'コミット', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('コミットしました');
  expect(git(root, 'show', 'HEAD:memo.md')).toContain('UI saved 日本語');
  expect(git(root, 'show', 'HEAD:extra.md')).toBe('# Extra staged note');
  // The line typed here is named as the committer's in the commit's own note.
  expect(git(root, 'notes', '--ref=ai', 'list').split('\n').filter(Boolean)).toHaveLength(2);
  expect(git(root, 'notes', '--ref=ai', 'show', 'HEAD')).toMatch(/^memo\.md\n  h_[0-9a-f]{14} /);
  expect(await readFile(path.join(root, 'extra.md'), 'utf8')).toBe('# Extra after staging');
  await writeFile(path.join(root, 'extra.md'), '# Extra staged note');
  expect(git(remote, 'show', 'main:memo.md')).not.toContain('UI saved 日本語');
  const changesView = panel.getByRole('radio', { name: /^変更 \d+$/ });
  const historyView = panel.getByRole('radio', { name: '履歴', exact: true });
  await changesView.focus();
  await expect(changesView).toHaveAttribute('tabindex', '0');
  await page.keyboard.press('ArrowRight');
  await expect(historyView).toBeFocused();
  await expect(historyView).toBeChecked();
  const historyItem = panel.locator('.git-history-item').filter({ hasText: 'UI note update' });
  await expect(historyItem).toHaveAttribute('title', 'UI note update');
  await expect(historyItem.locator('small')).toContainText(/\d{1,2}:\d{2}/);
  await historyItem.click();
  // Refreshing (or any file event) while the commit diff is in flight must not
  // discard the patch and leave the loading text on screen.
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await expect(panel.getByLabel('差分', { exact: true })).toContainText('UI saved 日本語');
  await page.screenshot({ path: 'test-results/irori-git-history.png' });
  // Changes belong to the brain on show; choosing another brain shows its repository.
  const rail = page.getByRole('navigation', { name: 'vault' });
  await rail.getByRole('button', { name: /^チームKB・AI/ }).click();
  await expect(panel.locator('.git-repository-bar')).toContainText('リモート未設定');
  await panel.getByRole('radio', { name: '履歴', exact: true }).click();
  await expect(panel.locator('.git-history-item')).toHaveCount(1);
  await expect(panel.locator('.git-history-item')).toContainText('チームKB initial');
  await rail.getByRole('button', { name: /^個人KB・AI/ }).click();
  await panel.getByRole('button', { name: 'Push', exact: true }).click();
  const confirmation = panel.getByRole('region', { name: 'Git 操作の確認' });
  await expect(confirmation).toContainText('origin / main');
  await confirmation.getByRole('button', { name: 'Push', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('送信しました');
  expect(git(remote, 'show', 'main:memo.md')).toContain('UI saved 日本語');
  expect(git(remote, 'rev-parse', 'refs/notes/ai')).toBe(git(root, 'rev-parse', 'refs/notes/ai'));

  // A file irori leaves alone says why, and what to do instead (#981).
  await symlink('memo.md', path.join(root, 'link.md'));
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  const excluded = panel.locator('.git-file').filter({ hasText: 'link.md' });
  await expect(excluded).toContainText('対象外');
  await expect(excluded.locator('.git-excluded')).toHaveAttribute(
    'title',
    /リンクを経由する.*ターミナルなどの Git/,
  );
  await expect(
    panel.getByRole('button', { name: 'link.md をステージする', exact: true }),
  ).toBeDisabled();
  await rm(path.join(root, 'link.md'));
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await expect(panel.locator('.git-file').filter({ hasText: 'link.md' })).toHaveCount(0);
  await checkDiscard(app, page, root);
  // Off a branch, the commit form says why nothing can be committed (#969).
  git(root, 'checkout', '-q', '--detach');
  await writeFile(path.join(root, 'detached.md'), '# Detached\n');
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await expect(panel.locator('.git-detached')).toContainText('detached HEAD');
  await rm(path.join(root, 'detached.md'));
  git(root, 'checkout', '-q', 'main');
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await expect(panel.locator('.git-detached')).toHaveCount(0);
  await expect(panel.locator('.git-branch')).toContainText('main');
  // A lock file an interrupted Git left says so, and goes after a confirmation (#910).
  const lockFile = path.join(root, '.git', 'index.lock');
  const longAgo = new Date(Date.now() - 10 * 60_000);
  await writeFile(lockFile, '');
  await utimes(lockFile, longAgo, longAgo);
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  const lockNotice = panel.getByRole('region', { name: 'Git のロックファイル' });
  await expect(lockNotice).toContainText('中断された Git 操作');
  const askRemoval = lockNotice.getByRole('button', { name: 'ロックファイルを削除…', exact: true });
  await askRemoval.click();
  await expect(lockNotice).toContainText('リポジトリが壊れる');
  // Going back keeps the lock and returns to the button that asked.
  await lockNotice.getByRole('button', { name: '戻る', exact: true }).click();
  await expect(askRemoval).toBeFocused();
  await askRemoval.click();
  await lockNotice.getByRole('button', { name: 'ロックファイルを削除', exact: true }).click();
  await expect(lockNotice).toHaveCount(0);
  await expect(readFile(lockFile)).rejects.toMatchObject({ code: 'ENOENT' });
  // Without a commit author, Changes asks for one in place, saved as this computer's (#884).
  git(root, 'config', '--unset', 'user.name');
  git(base, 'config', '--file', globalConfig, '--unset', 'user.name');
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  const authorNote = panel.locator('.git-author-missing');
  await expect(authorNote).toContainText('commit の作成者');
  await authorNote.getByRole('button', { name: '作成者を設定…', exact: true }).click();
  const authorForm = page.getByRole('form', { name: 'commit の作成者' });
  await expect(authorForm.getByRole('textbox', { name: 'メールアドレス' })).toHaveValue(
    'fixture@example.invalid',
  );
  await authorForm.getByRole('textbox', { name: '名前' }).fill('UI fixture');
  await authorForm.getByRole('button', { name: '保存', exact: true }).click();
  await expect(authorForm).toHaveCount(0);
  await expect(authorNote).toHaveCount(0);
  expect(git(base, 'config', '--file', globalConfig, 'user.name')).toBe('UI fixture');

  // The branch's name switches the vault to another branch, here one only its remote has,
  // made from the peer's older main, and back.
  git(peer, 'push', '-q', 'origin', 'main:review');
  const switcher = page.getByRole('form', { name: 'ブランチを切り替え' });
  await panel.getByRole('button', { name: 'ブランチを切り替え', exact: true }).click();
  const branchChoice = switcher.getByRole('combobox', { name: 'ブランチ', exact: true });
  await expect(branchChoice.locator('option')).toHaveText([
    'ブランチを選んでください',
    'main（現在）',
    'review',
  ]);
  await branchChoice.selectOption('review');
  // Let the dialog's entrance settle before the evidence image.
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/irori-switch-branch.png' });
  await switcher.getByRole('button', { name: '切り替え', exact: true }).click();
  await expect(switcher).toHaveCount(0);
  await expect(panel.getByRole('status')).toContainText('review に切り替えました');
  await expect(panel.locator('.git-branch')).toContainText('review');
  expect(git(root, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('origin/review');
  expect(await readFile(path.join(root, 'memo.md'), 'utf8')).not.toContain('UI saved 日本語');
  await panel.getByRole('button', { name: 'ブランチを切り替え', exact: true }).click();
  await switcher.getByRole('combobox', { name: 'ブランチ', exact: true }).selectOption('main');
  await switcher.getByRole('button', { name: '切り替え', exact: true }).click();
  await expect(switcher).toHaveCount(0);
  await expect(panel.locator('.git-branch')).toContainText('main');
  expect(git(root, 'branch', '--show-current')).toBe('main');
  expect(await readFile(path.join(root, 'memo.md'), 'utf8')).toContain('UI saved 日本語');

  git(peer, 'pull', '--ff-only');
  await writeFile(path.join(peer, 'memo.md'), '# Peer 日本語\n');
  git(peer, 'add', '.');
  git(peer, 'commit', '-m', 'Peer competing change');
  git(peer, 'push');
  await writeFile(path.join(root, 'memo.md'), '# Local 日本語\n');
  // The vault's count follows a commit made outside irori, without Refresh (#268).
  await expect(gitView).toHaveAccessibleName(/^変更\s*1$/);
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Local competing change');
  await expect(gitView).toHaveAccessibleName(/^変更$/);
  await panel.getByRole('button', { name: '更新', exact: true }).click();
  await panel.getByLabel('その他の Git 操作').click();
  await expect(panel.getByRole('menuitem', { name: 'Fetch', exact: true })).toBeEnabled();
  await panel.getByRole('menuitem', { name: 'Fetch', exact: true }).click();
  await expect(panel.locator('.git-repository-bar')).toContainText(
    '送信待ち 1 commit ・ 受信待ち 1 commit',
  );
  await panel.getByRole('button', { name: 'Pull', exact: true }).click();
  await confirmation.getByRole('button', { name: 'Pull', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('分岐');
  await panel.getByLabel('その他の Git 操作').click();
  await panel.getByRole('menuitem', { name: '履歴を統合', exact: true }).click();
  await confirmation.getByRole('button', { name: '統合', exact: true }).click();
  await expect(panel.locator('.git-warning')).toContainText('未解決 1 件');
  await panel.locator('.git-file').filter({ hasText: 'memo.md' }).click();
  await expect(panel.getByRole('textbox', { name: '統合する内容' })).toContainText('<<<<<<<');
  await expect(panel.locator('.git-conflict-versions')).toContainText('Local 日本語');
  await expect(panel.locator('.git-conflict-versions')).toContainText('Peer 日本語');
  await panel
    .getByRole('textbox', { name: '統合する内容' })
    .fill('# Combined\n\nLocal 日本語\nPeer 日本語\n');
  await panel.getByRole('textbox', { name: 'commit メッセージ' }).fill('Unfinished merge message');
  await expect
    .poll(() =>
      page.evaluate(
        async (scopeId) =>
          (await window.irori.draftRead({ kind: 'git-resolution', scopeId, path: 'memo.md' }))
            ?.text,
        spaces[0].scopeId,
      ),
    )
    .toBe('# Combined\n\nLocal 日本語\nPeer 日本語\n');
  await expect
    .poll(() =>
      page.evaluate(
        async (scopeId) => (await window.irori.draftRead({ kind: 'git-commit', scopeId }))?.text,
        spaces[0].scopeId,
      ),
    )
    .toBe('Unfinished merge message');
  await app.close();
  await writeFile(path.join(root, 'memo.md'), 'Native content changed while irori was closed\n');
  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  await page.locator('.workspace-card').filter({ hasText: '個人KB・チームKB' }).click();
  await page
    .getByRole('region', { name: 'Knowledge', exact: true })
    .getByRole('button', { name: 'memo', exact: true })
    .click();
  await page
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: /^変更/ })
    .click();
  sidebar = page.getByRole('region', { name: 'ソース管理' });
  panel = page.locator('.git-sidebar, .git-workspace-detail');
  await expect(panel.getByRole('textbox', { name: 'commit メッセージ' })).toHaveValue(
    'Unfinished merge message',
  );
  await panel.locator('.git-file').filter({ hasText: 'memo.md' }).click();
  await expect(panel.getByRole('region', { name: '統合の下書きの復元' })).toContainText(
    'Git の状態が変わりました',
  );
  await expect(panel.getByRole('textbox', { name: '統合する内容' })).toHaveValue(
    'Native content changed while irori was closed\n',
  );
  await panel.getByRole('button', { name: '下書きを編集に戻す', exact: true }).click();
  await expect(panel.getByRole('textbox', { name: '統合する内容' })).toHaveValue(
    '# Combined\n\nLocal 日本語\nPeer 日本語\n',
  );
  expect(await readFile(path.join(root, 'memo.md'), 'utf8')).toBe(
    'Native content changed while irori was closed\n',
  );
  await page.screenshot({ path: 'test-results/irori-git-conflict.png' });
  // An unresolved merge keeps the Changes view and the brain in place.
  await expect(page.getByRole('radio', { name: 'ファイル', exact: true })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'ノートに戻る' })).toBeDisabled();
  await expect(
    page.getByRole('navigation', { name: 'vault' }).getByRole('button', { name: /^チームKB・AI/ }),
  ).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(sidebar).toBeVisible();
  await writeFile(path.join(root, 'memo.md'), 'External conflict working copy\n');
  // A refused resolution reads the conflict again at once, and again after the status
  // refresh that follows. Hold that second read so it is still in flight when the
  // person resolves: the button stays usable (a click was once lost to it being
  // disabled), and the held read, answered late, does not report the resolved file.
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const original = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('irori')!;
    const fixture = { original, reads: 0, held: [] as (() => void)[] };
    (globalThis as unknown as { conflictReads: typeof fixture }).conflictReads = fixture;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', async (event, method, ...args) => {
      if (method !== 'gitConflict' || ++fixture.reads < 2) return original(event, method, ...args);
      await new Promise<void>((resolve) => fixture.held.push(resolve));
      return original(event, method, ...args);
    });
  });
  await panel.getByRole('button', { name: '統合内容を保存して解決' }).click();
  await expect(panel.getByRole('alert')).toContainText('確認後');
  await expect
    .poll(() =>
      app.evaluate(
        () =>
          (globalThis as unknown as { conflictReads: { held: unknown[] } }).conflictReads.held
            .length,
      ),
    )
    .toBe(1);
  const review = page.getByRole('region', { name: 'Git の差分' });
  await expect(review).toHaveAttribute('aria-busy', 'true');
  await expect(panel.getByRole('textbox', { name: '統合する内容' })).toHaveValue(
    '# Combined\n\nLocal 日本語\nPeer 日本語\n',
  );
  expect(await readFile(path.join(root, 'memo.md'), 'utf8')).toBe(
    'External conflict working copy\n',
  );
  const resolve = panel.getByRole('button', { name: '統合内容を保存して解決' });
  await expect(resolve).toBeEnabled();
  await resolve.click();
  await expect(panel.locator('.git-warning')).toContainText('未解決 0 件');
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const fixture = (
      globalThis as unknown as { conflictReads: { original: Handler; held: (() => void)[] } }
    ).conflictReads;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', fixture.original);
    for (const release of fixture.held.splice(0)) release();
  });
  // Host replies arrive in order, so this round trip follows the released read's answer.
  await page.evaluate(async (scopeId) => {
    await window.irori.gitStatus(scopeId);
    await new Promise(requestAnimationFrame);
  }, spaces[0].scopeId);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(review).toHaveAttribute('aria-busy', 'false');
  await expect
    .poll(() =>
      page.evaluate(
        async (scopeId) =>
          (await window.irori.draftRead({ kind: 'git-resolution', scopeId, path: 'memo.md' }))
            ?.text,
        spaces[0].scopeId,
      ),
    )
    .toBe(null);
  await panel.getByRole('textbox', { name: 'commit メッセージ' }).fill('Merge reviewed versions');
  await panel.getByRole('button', { name: 'コミット', exact: true }).click();
  try {
    await expect(panel.getByRole('status').filter({ hasText: 'コミットしました。' })).toBeVisible();
  } catch (error) {
    console.error(
      JSON.stringify({
        mergeCommitDiagnostics: {
          alerts: await page.getByRole('alert').allTextContents(),
          status: await page.getByRole('status').allTextContents(),
          head: git(root, 'log', '-1', '--format=%s'),
          changes: git(root, 'status', '--porcelain'),
          document: await readFile(path.join(root, 'memo.md'), 'utf8'),
          editor: await page.locator('.document-editor').allTextContents(),
        },
      }),
    );
    throw error;
  }
  await expect(panel.locator('.git-warning')).toHaveCount(0);
  expect(git(root, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ')).toHaveLength(3);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 800));
  const bounds = await sidebar.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(1024);
  await page.getByRole('radio', { name: 'ファイル', exact: true }).click();
  await expect(sidebar).toHaveCount(0);
  await expect(page.locator('.document-editor')).toContainText('Combined');

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  await page.getByRole('button', { name: 'vault を追加', exact: true }).click();
  await page.getByRole('radio', { name: 'GitHub から取得', exact: true }).click();
  const registration = page.getByRole('form', { name: 'vault を追加' });
  // Nothing to preview yet, so no empty panel sits under the form.
  await expect(registration.locator('.repository-preview')).toBeHidden();
  await page
    .getByRole('textbox', { name: 'GitHub リポジトリ URL' })
    .fill('https://github.com/irori-fixture/missing.git');
  // The address is all there is to give; the rest is folded, with where it goes beside it.
  await expect(registration.getByRole('textbox')).toHaveCount(1);
  await expect(registration.locator('.register-more code')).toContainText('missing');
  await registration.locator('.register-more > summary').click();
  // The folder takes the repository's name, as `git clone` gives it, until it is edited.
  await expect(page.getByRole('textbox', { name: '新しいフォルダ名' })).toHaveValue('missing');
  await page.getByRole('textbox', { name: '保存先の親フォルダ' }).fill(base);
  await page.getByRole('textbox', { name: '新しいフォルダ名' }).fill('取得した KB');
  // A repository whose branches cannot be read takes a typed branch name instead.
  const typedBranch = registration.getByRole('textbox', { name: 'ブランチ', exact: true });
  await expect(typedBranch).toBeVisible();
  await expect(registration.getByRole('note')).toContainText('名前を入力できます');
  // A name no branch can have is said under it once it is left, not while it is typed.
  await typedBranch.fill('main..drafts');
  await expect(registration.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: '取得して開く', exact: true }).click();
  await expect(typedBranch).toHaveAttribute('aria-invalid', 'true');
  await expect(typedBranch).toHaveAccessibleDescription('ブランチ名を確認してください。');
  await expect(typedBranch).toBeFocused();
  await typedBranch.fill('');
  await expect(registration.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: '取得して開く', exact: true }).click();
  // A failed clone gives advice once, folds Git's own output, and leaves no folder behind.
  const failure = registration.getByRole('alert');
  await expect(failure.locator('p')).toHaveText(
    '接続先・ネットワーク・アクセス権を確認してから再試行してください。',
  );
  await expect(failure).not.toContainText('Error:');
  await expect(failure).not.toContainText('保持');
  await expect(failure.locator('pre')).toBeHidden();
  await failure.getByText('詳細', { exact: true }).click();
  await expect(failure.locator('pre')).toContainText('missing.git');
  await expect(failure.locator('pre')).not.toContainText('Cloning into');
  await expect(readFile(path.join(base, '取得した KB'))).rejects.toMatchObject({ code: 'ENOENT' });
  // A URL that is not GitHub's is said under its field, which takes the focus, and goes with
  // the next change to it; nothing is said at the foot then.
  const cloneURL = page.getByRole('textbox', { name: 'GitHub リポジトリ URL' });
  await cloneURL.fill('https://example.invalid/irori-fixture/catalog.git');
  await page.getByRole('button', { name: '取得して開く', exact: true }).click();
  await expect(cloneURL).toHaveAttribute('aria-invalid', 'true');
  await expect(cloneURL).toHaveAccessibleDescription(
    'GitHub の HTTPS または SSH のリポジトリ URL を入力してください。',
  );
  await expect(cloneURL).toBeFocused();
  await expect(registration.getByRole('alert')).toHaveCount(1);
  // A clone under way can be stopped: the form is back as it was, without the folder. The
  // address is taken without its user or scheme, as `git clone` or a browser shows it.
  await cloneURL.fill('github.com:irori-fixture/slow.git');
  await page.getByRole('button', { name: '取得して開く', exact: true }).click();
  const cloningNow = registration.getByText('リポジトリを取得しています…', { exact: true });
  await expect(cloningNow).toBeVisible();
  await expect.poll(() => existsSync(path.join(base, '取得した KB'))).toBe(true);
  await page.screenshot({ path: 'test-results/irori-clone-under-way.png' });
  await registration.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(cloningNow).toHaveCount(0);
  await expect(registration.getByRole('alert')).toHaveCount(0);
  await expect(cloneURL).toHaveValue('github.com:irori-fixture/slow.git');
  await expect(stat(path.join(base, '取得した KB'))).rejects.toMatchObject({ code: 'ENOENT' });
  // The same folder name works on the next attempt.
  await cloneURL.fill('github.com/irori-fixture/catalog');
  await expect(cloneURL).not.toHaveAttribute('aria-invalid', 'true');
  await expect(registration.getByRole('alert')).toHaveCount(0);
  // The repository's branches are offered, the default first and chosen.
  const branch = registration.getByRole('combobox', { name: 'ブランチ', exact: true });
  await expect(branch.locator('option')).toHaveText(['main（既定）', 'drafts']);
  await expect(branch).toHaveValue('');
  await branch.selectOption('drafts');
  await page.screenshot({ path: 'test-results/irori-clone-branch.png' });
  // Cloned and added in one step, as the guide does (ADR 107).
  await page.getByRole('button', { name: '取得して開く', exact: true }).click();
  await expect(page.getByRole('form', { name: 'vault を追加' })).toHaveCount(0);
  expect(await readFile(path.join(base, '取得した KB/memo.md'), 'utf8')).toBe('# Catalog\n');
  expect(await readFile(path.join(base, '取得した KB/draft.md'), 'utf8')).toBe('# Draft\n');
  expect(git(path.join(base, '取得した KB'), 'branch', '--show-current')).toBe('drafts');
  expect(git(path.join(base, '取得した KB'), 'notes', '--ref=ai', 'show', catalogCommit)).toContain(
    'h_0123456789abcd 1',
  );
  expect(JSON.parse(await readFile(path.join(files.dataDir, 'spaces.json'), 'utf8'))).toHaveLength(
    3,
  );

  // A vault made in the app, published in the same step. GitHub refuses the
  // first name; the vault stays created and is published from Source control.
  await page.getByRole('button', { name: 'vault を追加', exact: true }).click();
  const creation = page.getByRole('form', { name: 'vault を追加' });
  await page.getByRole('radio', { name: '新しく作成', exact: true }).click();
  // One field and one button: the name may be left as offered, and the folder follows it.
  await expect(creation.getByRole('textbox')).toHaveCount(1);
  await expect(creation.locator('.register-more code')).toContainText('マイノート');
  await creation.locator('.register-more > summary').click();
  await creation.getByRole('textbox', { name: '保存先の親フォルダ' }).fill(base);
  // A folder that is taken gets the next free name.
  await creation.getByRole('textbox', { name: 'vault の名前' }).fill('取得した KB');
  await expect(creation.getByRole('textbox', { name: '新しいフォルダ名' })).toHaveValue(
    '取得した KB 2',
  );
  await creation.getByRole('textbox', { name: 'vault の名前' }).fill('');
  // A parent folder that is not there is said under it, without the system's own words.
  const parentFolder = creation.getByRole('textbox', { name: '保存先の親フォルダ' });
  await parentFolder.fill(path.join(base, 'nowhere'));
  await creation.getByRole('textbox', { name: '新しいフォルダ名' }).fill('new-vault');
  await creation.getByRole('button', { name: '作成して開く', exact: true }).click();
  await expect(parentFolder).toHaveAccessibleDescription('保存先の親フォルダを選択してください。');
  await parentFolder.fill(base);
  await expect(creation.getByRole('alert')).toHaveCount(0);
  await creation.getByRole('textbox', { name: '新しいフォルダ名' }).fill('new-vault');
  await creation.getByRole('textbox', { name: 'vault の名前' }).fill('新しい vault');
  await expect(creation.getByRole('button', { name: '作成して開く', exact: true })).toBeEnabled();
  // A folder that is there already is said under the name, until the name changes.
  const newFolder = creation.getByRole('textbox', { name: '新しいフォルダ名' });
  await newFolder.fill('取得した KB');
  await creation.getByRole('button', { name: '作成して開く', exact: true }).click();
  await expect(newFolder).toHaveAttribute('aria-invalid', 'true');
  await expect(newFolder).toHaveAccessibleDescription('同じ名前のフォルダがあります。');
  await expect(newFolder).toBeFocused();
  await newFolder.fill('new-vault');
  await expect(newFolder).not.toHaveAttribute('aria-invalid', 'true');
  await expect(creation.getByRole('alert')).toHaveCount(0);
  await creation.getByRole('checkbox', { name: 'GitHub にも作成' }).check();
  await expect(creation.getByRole('combobox', { name: 'GitHub アカウント' })).toHaveValue('octo');
  await expect(creation.getByRole('combobox', { name: '公開範囲' })).toHaveValue('private');
  const repositoryName = creation.getByRole('textbox', { name: 'リポジトリ名' });
  await expect(repositoryName).toHaveValue('new-vault');
  // A name GitHub would not take is said at its field, and nothing is made.
  await repositoryName.fill('bad name');
  await creation.getByRole('button', { name: '作成して公開', exact: true }).click();
  await expect(repositoryName).toHaveAttribute('aria-invalid', 'true');
  await expect(repositoryName).toHaveAccessibleDescription(/使える文字は英数字/);
  await expect(repositoryName).toBeFocused();
  const created = path.join(base, 'new-vault');
  await expect(readFile(path.join(created, '.irori/scope.json'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  await repositoryName.fill('taken');
  await creation.getByRole('button', { name: '作成して公開', exact: true }).click();
  // The vault is made; the name GitHub has already is said at its field, which can be
  // changed there, and the vault is published again without being made again.
  const partial = creation.locator('.error-message');
  await expect(partial).toHaveText('vault は作成しましたが、GitHub への公開は完了していません。');
  const refusedName = '同じ名前のリポジトリが GitHub にすでにあります。';
  await expect(repositoryName).toHaveAccessibleDescription(refusedName);
  await expect(repositoryName).toBeFocused();
  await expect(newFolder).toBeDisabled();
  await repositoryName.fill('');
  await creation.getByRole('button', { name: 'GitHub に公開', exact: true }).click();
  await expect(repositoryName).toHaveAccessibleDescription('リポジトリ名を入力してください。');
  await repositoryName.fill('taken');
  await expect(repositoryName).not.toHaveAttribute('aria-invalid', 'true');
  await creation.getByRole('button', { name: 'GitHub に公開', exact: true }).click();
  await expect(repositoryName).toHaveAccessibleDescription(refusedName);
  await expect(partial).toContainText('vault は作成しましたが');
  expect(git(created, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort()).toEqual([
    '.gitignore',
    '.irori/scope.json',
  ]);
  expect(git(created, 'log', '-1', '--format=%s')).toBe('vault「新しい vault」を作成');
  expect(git(created, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
  expect(git(created, 'remote')).toBe('');
  await creation.getByRole('button', { name: 'このまま開く', exact: true }).click();
  await expect(page.getByRole('form', { name: 'vault を追加' })).toHaveCount(0);
  await page
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: /^変更/ })
    .click();
  panel = page.locator('.git-sidebar, .git-workspace-detail');
  await expect(panel.locator('.git-remote')).toContainText('リモート未設定');
  await panel.getByRole('button', { name: 'GitHub に公開…', exact: true }).click();
  let publication = page.getByRole('form', { name: 'GitHub に公開' });
  await expect(publication.getByRole('combobox', { name: 'GitHub アカウント' })).toHaveValue(
    'octo',
  );
  await expect(publication.getByRole('textbox', { name: 'リポジトリ名' })).toHaveValue('new-vault');
  await publication.getByRole('button', { name: '作成して送信', exact: true }).click();
  await expect(page.getByRole('form', { name: 'GitHub に公開' })).toHaveCount(0);
  // The publish dialog's own progress line is a status too; read the panel's notice.
  await expect(panel.locator('.git-notice[role="status"]')).toContainText(
    'octo/new-vault を公開しました。',
  );
  expect(git(created, 'config', '--get', 'remote.origin.url')).toBe(
    'https://github.com/octo/new-vault.git',
  );
  expect(git(created, 'config', '--get', 'branch.main.merge')).toBe('refs/heads/main');
  expect(git(path.join(github, 'octo/new-vault.git'), 'rev-parse', 'main')).toBe(
    git(created, 'rev-parse', 'HEAD'),
  );
  await expect(panel.locator('.git-ahead')).toHaveText('↑0 ↓0');
  await expect(panel.getByRole('button', { name: 'GitHub に公開…' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Push', exact: true })).toBeEnabled();

  // A vault registered as an ordinary folder starts Git, commits, and goes to an organization.
  const plain = path.join(base, 'plain KB');
  await mkdir(plain);
  await writeFile(path.join(plain, 'note.md'), '# Plain\n\nWritten before Git\n');
  await page.getByRole('button', { name: 'vault を追加', exact: true }).click();
  // A vault irori knows shows its own name in place of the fields, and only has to be opened.
  const kbFolder = page.getByRole('textbox', { name: 'KBフォルダ', exact: true });
  await kbFolder.fill(created);
  const vaultName = page.getByRole('textbox', { name: 'vault の名前' });
  const adding = page.getByRole('dialog', { name: 'vault を追加' });
  await expect(adding.locator('.vault-card')).toBeVisible();
  await expect(vaultName).toHaveCount(0);
  await expect(adding.getByRole('button', { name: '開く', exact: true })).toBeVisible();
  // A copy of it elsewhere is refused, said under the field in the window's language, and
  // that goes with the next change.
  const copy = path.join(base, 'copy of new-vault');
  await mkdir(path.join(copy, '.irori'), { recursive: true });
  await writeFile(
    path.join(copy, '.irori/scope.json'),
    await readFile(path.join(created, '.irori/scope.json')),
  );
  await kbFolder.fill(copy);
  await expect(adding.locator('.vault-card')).toBeVisible();
  await page.getByRole('button', { name: '登録して開く', exact: true }).click();
  await expect(kbFolder).toHaveAttribute('aria-invalid', 'true');
  await expect(kbFolder).toHaveAccessibleDescription('この vault はすでに登録されています。');
  await expect(kbFolder).toBeFocused();
  await kbFolder.fill(plain);
  await expect(kbFolder).not.toHaveAttribute('aria-invalid', 'true');
  // The name follows the folder until one is typed.
  await expect(vaultName).toHaveValue('');
  await expect(vaultName).toHaveAttribute('placeholder', 'plain KB');
  await expect(page.getByRole('form', { name: 'vault を追加' })).toContainText(
    'ローカルのKBフォルダ',
  );
  await page.getByRole('textbox', { name: 'vault の名前' }).fill('Plain');
  await page.getByRole('button', { name: '登録して開く', exact: true }).click();
  await expect(page.getByRole('form', { name: 'vault を追加' })).toHaveCount(0);
  await page
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: /^変更/ })
    .click();
  await expect(panel.getByRole('heading', { name: 'Git 未設定' })).toBeVisible();
  await panel.getByRole('button', { name: 'Git を始める', exact: true }).click();
  await expect(panel.getByText('Git を始めました。')).toBeVisible();
  expect(git(plain, 'symbolic-ref', 'HEAD')).toBe('refs/heads/main');
  await expect(panel.locator('.git-file').filter({ hasText: 'note.md' })).toHaveCount(1);
  await panel.getByRole('button', { name: 'すべて追加', exact: true }).click();
  await panel.getByRole('textbox', { name: 'commit メッセージ' }).fill('Start the plain vault');
  await panel.getByRole('button', { name: 'コミット', exact: true }).click();
  await expect(panel.locator('.git-notice[role="status"]')).toContainText('コミットしました');
  await panel.getByRole('button', { name: 'GitHub に公開…', exact: true }).click();
  publication = page.getByRole('form', { name: 'GitHub に公開' });
  const account = publication.getByRole('combobox', { name: 'GitHub アカウント' });
  await expect(account).toHaveValue('octo');
  await account.selectOption('team-a');
  await expect(publication.getByRole('textbox', { name: 'リポジトリ名' })).toHaveValue('plain-KB');
  await publication.getByRole('combobox', { name: '公開範囲' }).selectOption('public');
  await expect(publication).toContainText('公開リポジトリは誰でも閲覧できます');
  await publication.getByRole('button', { name: '作成して送信', exact: true }).click();
  // The publish dialog's own progress line is a status too; read the panel's notice.
  await expect(panel.locator('.git-notice[role="status"]')).toContainText(
    'team-a/plain-KB を公開しました。',
  );
  expect(git(path.join(github, 'team-a/plain-KB.git'), 'show', 'main:note.md')).toContain(
    'Written before Git',
  );
  expect(await ghCalls()).toEqual(
    expect.arrayContaining([
      'github.com|repo create octo/taken --private',
      'github.com|repo create octo/new-vault --private',
      'github.com|repo create team-a/plain-KB --public',
    ]),
  );
  expect((await ghCalls()).filter((call) => call.includes('repo create'))).toHaveLength(4);

  // Inside a workspace, cloning a repository that is a vault here already only opens that vault
  // (ADR 025 D2).
  const listed = () => page.evaluate(async () => (await window.irori.spaces()).length);
  const before = await listed();
  await page.getByRole('button', { name: 'vault を追加', exact: true }).click();
  await adding.getByRole('radio', { name: 'GitHub から取得' }).click();
  await adding
    .getByRole('textbox', { name: 'GitHub リポジトリ URL' })
    .fill('https://github.com/Octo/New-Vault');
  await adding.getByRole('button', { name: '取得して開く', exact: true }).click();
  await expect(adding).toHaveCount(0);
  await expect(page.locator('.brain-names strong')).toHaveText('新しい vault');
  expect(await listed()).toBe(before);
  expect(errors).toEqual([]);
  await writeFile(
    'test-results/git-ui-smoke.json',
    JSON.stringify(
      {
        checks: [
          'Git review flushes the current editor',
          'late duplicate file-read responses cannot invent an external conflict or block a later save',
          'nonmodal source control keeps the note editable and autosaving',
          'diff returns to the mounted note without closing source control',
          'row and bulk stage/unstage and direct local commit through reviewed file list',
          'partial staging commits the index and preserves later worktree edits',
          'per-space history isolation',
          "the vault's Changes count follows a commit made outside irori without Refresh",
          'explicit single-branch push to disposable bare remote',
          "the branch's name switches the vault to a branch only its remote has, tracking it, and back",
          'fetch and divergent receive refusal',
          'native merge, both conflict versions, manual resolution and merge commit',
          'dirty conflict blocks closing, repository switching and returning to the note',
          'a conflict stays resolvable while it is re-read, and the late re-read reports nothing',
          'unsent commit message and conflict resolution draft survive a full Electron restart',
          'stale conflict draft restores only explicitly and never overwrites the native file until resolution',
          'successful conflict resolution acknowledges and durably clears its draft',
          'editor refresh after source control closes',
          '1024px sidebar bounds',
          'a failed clone folds redacted Git output under one advice line and removes its empty folder',
          "a URL that is not GitHub's and a folder that exists are said under their fields, which take the focus, until they change",
          'real Git clone with fixture-only URL rewrite and normal scope registration',
          "the clone offers the repository's branches with its default chosen and checks out the one chosen; a repository whose branches cannot be read takes a typed name, refusing one Git could misread",
          'a vault created in the app is a repository on main whose first commit holds only .irori/scope.json and .gitignore',
          'a GitHub refusal while creating keeps the vault and its form open, and Source control publishes it afterwards through a fake gh',
          'an ordinary-folder vault starts Git, commits, and publishes to an organization as a public repository',
          'inside a workspace a known vault shows its card and only opens, by its folder or by its repository URL; a copy of it is refused',
          "a collaborator's h_ line in refs/notes/ai counts for the open note, a commit names the lines typed here as the committer's, and Push carries the ref",
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    'Git UI checks passed with real disposable Git repositories and a fake gh; no live GitHub or model calls.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
