import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { DraftService } from '../src/host/drafts';
import { SettingsService } from '../src/host/settings';
import { YourAiService } from '../src/host/you';
import type { DiffReviewNote } from '../src/domain/git-review';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// Real Git and Electron, with only draft response timing/storage failures controlled.
// No instruction may start or enter a provider queue during this review journey.
const base = await mkdtemp(path.join(tmpdir(), 'irori review UI '));
function git(root: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Review fixture',
      '-c',
      'user.email=review@example.invalid',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'protocol.file.allow=always',
      ...args,
    ],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trimEnd();
}
const files = new FileService(path.join(base, 'device'));
await files.init();
await new SettingsService(files.dataDir).save({ vaultAgent: true });
await chooseJapanese(files.dataDir);
const iroriAgent = await new YourAiService(files.dataDir, path.join(base, 'agent-home')).create();
const root = path.join(base, 'review-vault');
const otherRoot = path.join(base, 'other-vault');
const librarySeed = path.join(base, 'library-seed');
for (const directory of [root, otherRoot, librarySeed]) {
  await mkdir(directory);
  git(directory, 'init', '--quiet', '-b', 'main');
}
const space = await files.register(root, 'Review vault', 'personal');
const other = await files.register(otherRoot, 'Review other', 'team');
const original = '# Review topic\n\nOriginal claim.\nUnchanged passage.\n';
await writeFile(path.join(root, 'memo.md'), original);
await writeFile(path.join(root, 'a report.md'), '# Report\n\nOriginal report.\n');
await writeFile(path.join(otherRoot, 'other.md'), '# Other\n\nOther original.\n');
await writeFile(path.join(librarySeed, 'library.md'), '# Library\n\nLibrary original.\n');
git(librarySeed, 'add', '.');
git(librarySeed, 'commit', '--quiet', '-m', 'Library fixture');
git(root, 'submodule', 'add', '--quiet', librarySeed, 'projects/library');
git(root, 'add', '.');
git(root, 'commit', '--quiet', '-m', 'Review fixture');
git(otherRoot, 'add', '.');
git(otherRoot, 'commit', '--quiet', '-m', 'Other fixture');
await writeFile(path.join(root, 'memo.md'), original.replace('Original claim.', 'Updated claim.'));
await writeFile(path.join(root, 'new.md'), '# New\n\nUntracked result.\n');
await writeFile(path.join(root, 'a report.md'), '# Report\n\nUpdated report.\n');
await writeFile(path.join(otherRoot, 'other.md'), '# Other\n\nOther updated.\n');
await writeFile(path.join(root, 'projects/library/library.md'), '# Library\n\nLibrary updated.\n');
const initialComposer = 'Keep this unfinished instruction.\n  Preserve its trailing spaces.  ';
await new DraftService(files).write(
  { kind: 'composer', scopeId: space.scopeId, agent: 'codex' },
  { text: initialComposer },
  null,
);

const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type ReviewFixture = {
  original: Handler;
  scopeId: string;
  holdComposer: boolean;
  failComposerWrite: boolean;
  failReviewRead: boolean;
  pending: { value: unknown; resolve: (value: unknown) => void }[];
  executions: string[];
};
async function installFixture(
  app: ElectronApplication,
  holdComposer = false,
  failReviewRead = false,
) {
  await app.evaluate(
    ({ ipcMain }, { scopeId, holdComposer, failReviewRead }) => {
      const original = (
        ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
      )._invokeHandlers.get('irori')!;
      const fixture: ReviewFixture = {
        original,
        scopeId,
        holdComposer,
        failComposerWrite: false,
        failReviewRead,
        pending: [],
        executions: [],
      };
      (globalThis as unknown as { reviewSmokeFixture: ReviewFixture }).reviewSmokeFixture = fixture;
      ipcMain.removeHandler('irori');
      ipcMain.handle('irori', async (event, method, ...args) => {
        if (['start', 'queueAgentMessage', 'sendQueuedNow'].includes(method)) {
          fixture.executions.push(method);
          return { ok: false, error: 'Review fixture refuses provider execution.' };
        }
        const key = args[0] as { kind?: string; scopeId?: string; repository?: string } | undefined;
        const composer = key?.kind === 'composer' && key.scopeId === scopeId;
        if (method === 'draftWrite' && composer && fixture.failComposerWrite)
          return { ok: false, error: 'Review fixture: draft storage unavailable.' };
        if (
          method === 'draftRead' &&
          key?.kind === 'git-review' &&
          key.scopeId === scopeId &&
          !key.repository &&
          fixture.failReviewRead
        )
          return { ok: false, error: 'Review fixture: review storage unavailable.' };
        const value = await original(event, method, ...args);
        if (method === 'draftRead' && composer && fixture.holdComposer)
          return new Promise((resolve) => fixture.pending.push({ value, resolve }));
        return value;
      });
    },
    { scopeId: space.scopeId, holdComposer, failReviewRead },
  );
}
const notes = (page: Page) => page.getByRole('region', { name: 'レビューの指摘', exact: true });
const sidebar = (page: Page) => page.getByRole('region', { name: 'ソース管理', exact: true });
const composer = (page: Page) =>
  page.getByRole('complementary', { name: 'Review vault agent', exact: true });
const composerField = (page: Page) => composer(page).getByLabel('エージェントへの指示');
async function changes(page: Page) {
  await page
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: /^変更/ })
    .click();
  await expect(sidebar(page).locator('.git-repository-bar')).toBeVisible();
}
async function showDiff(page: Page, filename: string) {
  await sidebar(page).locator('.git-file').filter({ hasText: filename }).first().click();
  await expect(page.getByLabel('差分', { exact: true })).toContainText(filename);
}
async function addReview(
  page: Page,
  filename: string,
  side: 'old' | 'new',
  line: number,
  body: string,
) {
  await page
    .getByRole('button', {
      name: `${filename} の${side === 'old' ? '削除前の行' : '新しい行'} ${line} に指摘`,
      exact: true,
    })
    .click();
  const form = page.getByRole('form', { name: '差分への指摘', exact: true });
  await form.getByLabel('指摘の内容').fill(body);
  await form.getByRole('button', { name: '指摘を保存', exact: true }).click();
  await expect(form).toHaveCount(0);
}
const savedNotes = (page: Page, repository?: string) =>
  page.evaluate(
    async ({ scopeId, repository }) => {
      const record = await window.irori.draftRead({
        kind: 'git-review',
        scopeId,
        ...(repository ? { repository } : {}),
      });
      return JSON.parse(record?.text || '[]') as DiffReviewNote[];
    },
    { scopeId: space.scopeId, repository },
  );
async function noExecution(app: ElectronApplication, page: Page) {
  expect(
    await app.evaluate(
      () =>
        (globalThis as unknown as { reviewSmokeFixture: ReviewFixture }).reviewSmokeFixture
          .executions,
    ),
  ).toEqual([]);
  expect(
    await page.evaluate((scopeId) => window.irori.agentConversations(scopeId), space.scopeId),
  ).toEqual([]);
  await expect(page.locator('.message-queue')).toHaveCount(0);
}
const errors: string[] = [];
async function preparePage(app: ElectronApplication) {
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(String(error)));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000));
  return page;
}
let app = await launch();
try {
  let page = await preparePage(app);
  await installFixture(app);
  for (const name of ['Review vault', 'Review other'])
    await page.getByRole('checkbox', { name: new RegExp(name) }).check();
  await page.getByLabel('ワークスペース名').fill('Review workspace');
  await page.getByRole('button', { name: '選択したスペースを開く', exact: true }).click();
  await changes(page);
  await showDiff(page, 'memo.md');
  await addReview(page, 'memo.md', 'old', 3, 'Keep the original evidence.');
  await addReview(page, 'memo.md', 'new', 3, 'Cite the updated claim.');
  await expect(notes(page).locator('li')).toHaveCount(2);
  const updated = notes(page).locator('li').filter({ hasText: 'Cite the updated claim.' });
  await updated.getByRole('button', { name: '指摘を編集', exact: true }).click();
  await page.getByLabel('指摘の内容').fill('Cite the updated claim, including its date.');
  await page.getByRole('button', { name: '指摘を保存', exact: true }).click();
  await expect(notes(page)).toContainText('Cite the updated claim, including its date.');
  await showDiff(page, 'new.md');
  await addReview(page, 'new.md', 'new', 3, 'Explain the untracked result.');
  await addReview(page, 'new.md', 'new', 1, 'Temporary resolved feedback.');
  await notes(page)
    .locator('li')
    .filter({ hasText: 'Temporary resolved feedback.' })
    .getByRole('button', { name: '指摘を解決', exact: true })
    .click();
  await expect(notes(page).locator('li')).toHaveCount(3);
  await expect.poll(() => savedNotes(page)).toHaveLength(3);
  const anchors = await savedNotes(page);
  expect(anchors.map(({ path, side, line, excerpt }) => ({ path, side, line, excerpt }))).toEqual([
    { path: 'memo.md', side: 'before', line: 3, excerpt: 'Original claim.' },
    { path: 'memo.md', side: 'after', line: 3, excerpt: 'Updated claim.' },
    { path: 'new.md', side: 'after', line: 3, excerpt: 'Untracked result.' },
  ]);

  // A native Git prefix preference and delimiter tabs in a space-containing
  // filename must not change the canonical path recorded in the review note.
  git(root, 'config', 'diff.noprefix', 'true');
  await showDiff(page, 'a report.md');
  await addReview(page, 'a report.md', 'new', 3, 'Check this report path.');
  await expect.poll(() => savedNotes(page)).toHaveLength(4);
  expect((await savedNotes(page)).at(-1)).toMatchObject({
    path: 'a report.md',
    side: 'after',
    line: 3,
    excerpt: 'Updated report.',
  });
  await notes(page)
    .locator('li')
    .filter({ hasText: 'Check this report path.' })
    .getByRole('button', { name: '指摘を解決', exact: true })
    .click();
  await expect(notes(page).locator('li')).toHaveCount(3);
  git(root, 'config', '--unset', 'diff.noprefix');

  // Repository and vault navigation keep each set of notes separate.
  const picker = sidebar(page).getByRole('combobox', { name: 'リポジトリ' });
  await picker.selectOption('projects/library');
  await showDiff(page, 'library.md');
  await expect(notes(page).locator('li')).toHaveCount(0);
  await addReview(page, 'library.md', 'new', 3, 'Explain the library change.');
  await expect.poll(() => savedNotes(page, 'projects/library')).toHaveLength(1);
  await picker.selectOption('');
  await showDiff(page, 'memo.md');
  await expect(notes(page).locator('li')).toHaveCount(3);
  const rail = page.getByRole('navigation', { name: 'vault', exact: true });
  await rail.getByRole('button', { name: /^Review other・AI/ }).click();
  await changes(page);
  await showDiff(page, 'other.md');
  await expect(notes(page).locator('li')).toHaveCount(0);
  await rail.getByRole('button', { name: /^Review vault・AI/ }).click();
  await changes(page);
  await showDiff(page, 'memo.md');
  await expect(notes(page).locator('li')).toHaveCount(3);

  // A refreshed patch cannot silently retarget feedback to the latest words.
  await writeFile(
    path.join(root, 'memo.md'),
    original.replace('Original claim.', 'Revised after review.'),
  );
  await expect(page.getByLabel('差分', { exact: true })).toContainText('Revised after review.');
  await expect(notes(page)).toContainText('差分が更新されています');
  await expect(notes(page).locator('li').nth(1).locator('pre')).toHaveText('Updated claim.');
  await noExecution(app, page);
  await app.close();

  // The saved comments and an existing instruction survive restart. Hold the
  // composer read so the append must wait for hydration rather than replace it.
  app = await launch();
  page = await preparePage(app);
  await installFixture(app, true);
  await page.locator('.workspace-card').filter({ hasText: 'Review workspace' }).click();
  await changes(page);
  await showDiff(page, 'memo.md');
  await expect(notes(page).locator('li')).toHaveCount(3);
  await notes(page).getByRole('button', { name: '指摘を入力欄へ', exact: true }).click();
  await expect
    .poll(() =>
      app.evaluate(
        () =>
          (globalThis as unknown as { reviewSmokeFixture: ReviewFixture }).reviewSmokeFixture
            .pending.length,
      ),
    )
    .toBe(1);
  await expect(
    notes(page).getByRole('button', { name: '指摘を入力欄へ', exact: true }),
  ).toBeDisabled();
  await app.evaluate(() => {
    const fixture = (globalThis as unknown as { reviewSmokeFixture: ReviewFixture })
      .reviewSmokeFixture;
    fixture.holdComposer = false;
    for (const pending of fixture.pending.splice(0)) pending.resolve(pending.value);
  });
  await expect(notes(page).getByRole('status')).toContainText('入力欄に追加しました');
  const drafted = await composerField(page).inputValue();
  expect(drafted.startsWith(initialComposer + '\n\n')).toBe(true);
  const batch = JSON.parse(drafted.slice(drafted.indexOf('{', initialComposer.length)));
  expect(batch.vault).toEqual({ name: space.name, scopeId: space.scopeId });
  expect(
    batch.notes.map(({ path, side, line, excerpt }: DiffReviewNote) => ({
      path,
      side,
      line,
      excerpt,
    })),
  ).toEqual(anchors.map(({ path, side, line, excerpt }) => ({ path, side, line, excerpt })));
  await expect(notes(page).locator('li')).toHaveCount(3);
  await noExecution(app, page);
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-review-feedback.png' });

  // Committing the last current changes leaves the retained feedback reachable.
  git(root, 'add', 'memo.md', 'new.md', 'a report.md');
  git(root, 'commit', '--quiet', '-m', 'Reviewed changes');
  await sidebar(page).getByRole('button', { name: '更新', exact: true }).click();
  await sidebar(page).getByRole('button', { name: '指摘 3 件を開く', exact: true }).click();
  await expect(notes(page).locator('li')).toHaveCount(3);

  // A failed review-draft read remains reachable even with no changed files.
  // Restart discards the renderer cache, so this exercises actual hydration.
  await noExecution(app, page);
  await app.close();
  app = await launch();
  page = await preparePage(app);
  await installFixture(app, false, true);
  await page.locator('.workspace-card').filter({ hasText: 'Review workspace' }).click();
  await changes(page);
  await expect(sidebar(page).locator('.git-file')).toHaveCount(0);
  await sidebar(page).getByRole('button', { name: '保存された指摘', exact: true }).click();
  await expect(notes(page).getByRole('alert')).toContainText('review storage unavailable');
  await app.evaluate(() => {
    (
      globalThis as unknown as { reviewSmokeFixture: ReviewFixture }
    ).reviewSmokeFixture.failReviewRead = false;
  });
  await notes(page).getByRole('button', { name: '再試行', exact: true }).click();
  await expect(notes(page).locator('li')).toHaveCount(3);
  await expect(notes(page).getByRole('alert')).toHaveCount(0);

  // Existing Markdown comments use the same draft flow and stay unresolved.
  await page.getByRole('button', { name: 'ノートに戻る', exact: true }).click();
  await page
    .getByRole('radiogroup', { name: 'vault の表示' })
    .getByRole('radio', { name: 'ファイル', exact: true })
    .click();
  await page
    .getByRole('region', { name: 'Knowledge', exact: true })
    .getByRole('button', { name: 'memo', exact: true })
    .click();
  await expect(page.locator('.ProseMirror')).toContainText('Revised after review.');
  await page.getByRole('button', { name: 'コメント', exact: true }).click();
  const comments = page.locator('.comments-popover');
  await comments.getByLabel('新しいコメント').fill('Add the source to this note.');
  await comments.getByRole('button', { name: '追加', exact: true }).click();
  await expect(comments.locator('.comment-list li')).toHaveCount(1);
  await comments.getByRole('button', { name: 'コメントを入力欄へ', exact: true }).click();
  await expect(comments).toBeHidden();
  await expect(composerField(page)).toHaveValue(new RegExp('Add the source to this note\\.'));
  expect((await composerField(page).inputValue()).startsWith(drafted + '\n\n')).toBe(true);
  const kept = JSON.parse(await readFile(path.join(root, '.irori/comments/memo.md.json'), 'utf8'));
  expect(kept.comments).toHaveLength(1);
  expect(kept.comments[0].body).toBe('Add the source to this note.');

  // Failed composer persistence reports the failure and keeps repository notes.
  await changes(page);
  await sidebar(page)
    .getByRole('combobox', { name: 'リポジトリ' })
    .selectOption('projects/library');
  await showDiff(page, 'library.md');
  await expect(notes(page).locator('li')).toHaveCount(1);
  const durableBeforeFailure = await composerField(page).inputValue();
  await app.evaluate(() => {
    (
      globalThis as unknown as { reviewSmokeFixture: ReviewFixture }
    ).reviewSmokeFixture.failComposerWrite = true;
  });
  await notes(page).getByRole('button', { name: '指摘を入力欄へ', exact: true }).click();
  await expect(notes(page).getByRole('alert')).toContainText('指摘は保持されています');
  await expect(notes(page).locator('li')).toHaveCount(1);
  await expect.poll(() => savedNotes(page, 'projects/library')).toHaveLength(1);
  expect(
    await new DraftService(files).read({
      kind: 'composer',
      scopeId: space.scopeId,
      agent: 'codex',
    }),
  ).toMatchObject({ text: durableBeforeFailure });
  await expect(composerField(page)).toHaveValue(new RegExp('projects/library/library\\.md'));
  await app.evaluate(() => {
    (
      globalThis as unknown as { reviewSmokeFixture: ReviewFixture }
    ).reviewSmokeFixture.failComposerWrite = false;
  });
  await composer(page).getByRole('button', { name: '再試行', exact: true }).click();
  await expect(
    composer(page).getByText('Review fixture: draft storage unavailable.', { exact: false }),
  ).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (
          await new DraftService(files).read({
            kind: 'composer',
            scopeId: space.scopeId,
            agent: 'codex',
          })
        )?.text,
    )
    .toContain('projects/library/library.md');

  // Review feedback follows the selected first-column owner. Replacing an
  // irori column would lose its in-memory draft, even with vault agents enabled.
  await composer(page)
    .getByRole('button', { name: /^表示するエージェント/ })
    .click();
  await page.getByRole('menuitemradio', { name: 'irori agent', exact: true }).click();
  const iroriColumn = page.getByRole('complementary', { name: 'irori agent', exact: true });
  const iroriField = iroriColumn.getByLabel('irori agent への指示');
  const iroriWords = 'Keep this irori-agent thought.\n  Keep its trailing spaces.  ';
  await iroriField.fill(iroriWords);
  const iroriElement = await iroriField.elementHandle();
  await notes(page).getByRole('button', { name: '指摘を入力欄へ', exact: true }).click();
  await expect(notes(page).getByRole('status')).toContainText('入力欄に追加しました');
  await expect(iroriColumn).toBeVisible();
  await expect(composer(page)).toHaveCount(0);
  expect(await iroriElement!.evaluate((element) => element.isConnected)).toBe(true);
  expect((await iroriField.inputValue()).startsWith(iroriWords + '\n\n')).toBe(true);
  await expect(iroriField).toHaveValue(new RegExp('projects/library/library\\.md'));
  await noExecution(app, page);
  expect(await savedNotes(page)).toHaveLength(3);
  expect(
    await page.evaluate((scopeId) => window.irori.agentConversations(scopeId), other.scopeId),
  ).toEqual([]);
  expect(
    await page.evaluate((scopeId) => window.irori.agentConversations(scopeId), iroriAgent.id),
  ).toEqual([]);
  if (errors.length) throw Error(`Renderer errors: ${errors.join('\n')}`);
  console.log(
    'Review UI smoke passed: old/new anchors, untracked lines, canonical space-containing paths with diff.noprefix, batched edits and resolution, repository/vault isolation, stale excerpts, restart, delayed composer hydration, retained notes after commit, clean-tree review-read recovery, Markdown feedback, recoverable draft-write failure, and selected irori-owner draft preservation without provider execution.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
