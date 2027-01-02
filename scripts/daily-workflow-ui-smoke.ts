import { _electron as electron, type Page } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm, access, readdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import type { Space } from '../src/domain/types';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Exercise the actual desktop bridge and disk persistence in disposable KBs.
// Provider discovery is stubbed; model starts and update requests are rejected, but for the
// one run of a stand-in at the end.
const base = await mkdtemp(path.join(tmpdir(), 'irori daily UI 日本語 '));
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const spaces: Space[] = [];
for (const [name, category] of [
  ['日常の個人KB', 'personal'],
  ['日常のチームKB', 'team'],
] as const) {
  const root = path.join(base, name);
  await mkdir(root);
  spaces.push(await files.register(root, name, category));
  await writeFile(path.join(root, '作業.md'), `# ${name}\n\nDaily fixture note.\n`);
}
const root = spaces[0].root;
// One mistyped date token must not silently change the ordinary note destination.
await mkdir(path.join(root, '.irori/templates'), { recursive: true });
await writeFile(path.join(root, '.irori/templates/daily.md'), '# Daily {{date}}\n\n## Log\n');
await writeFile(
  path.join(root, '.irori/notes.json'),
  JSON.stringify({
    schemaVersion: 1,
    newNoteDirectory: 'Knowledge_Base/journal',
    daily: {
      path: 'Knowledge_Base/journal/{{typo}}.md',
    },
  }),
);
const customDirectory = '日常/下書き';
const destination = '整理先';
await mkdir(path.join(root, customDirectory), { recursive: true });
await mkdir(path.join(root, destination));
// A note with a picture irori keeps beside it, to be moved, deleted and restored.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const picture = `_assets/image-${createHash('sha256').update(png).digest('hex')}.png`;
const illustrated = `# 図のあるノート\n\n整理しても保持する本文\n\n![図](${picture})\n`;
await mkdir(path.join(root, customDirectory, '_assets'));
await writeFile(path.join(root, customDirectory, picture), png);
await writeFile(path.join(root, customDirectory, '図.md'), illustrated);
const brokenMarkdown =
  '# Missing image fixture\n\n![Missing](missing-image.png)\n\n![Unreadable](invalid-image.png)\n';
await writeFile(path.join(root, '画像エラー.md'), brokenMarkdown);
await writeFile(path.join(root, 'invalid-image.png'), 'This is not an image.\n');
await new WorkspaceService(files).save(
  '日常操作の検証',
  spaces.map((space) => space.scopeId),
);
await chooseJapanese(files.dataDir);
// A stand-in that works on what it is sent until it is stopped.
const bin = path.join(base, 'bin');
await mkdir(bin);
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
  { mode: 0o700 },
);
const env = {
  ...process.env,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
const requests = windowRequests(() => app!);

const modelCalls = ['start', 'startQueuedMessage', 'queueAgentMessage'];
const updateCalls = ['checkForUpdates', 'openUpdatePage'];
async function launch() {
  app = await electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      ...holdingRequests,
      '.',
    ],
    env,
  });
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await expect(
    page.getByRole('heading', { name: 'ワークスペースを選択', exact: true }),
  ).toBeVisible();
  const refused = { ok: false, error: 'Disabled in this UI fixture.' };
  await requests.answer({
    ...Object.fromEntries([...modelCalls, ...updateCalls].map((method) => [method, refused])),
    agents: {
      ok: true,
      value: ['codex', 'claude', 'antigravity'].map((id) => ({
        id,
        version: 'UI fixture',
        available: true,
        tested: true,
        detail: 'No model is executed by this fixture.',
      })),
    },
  });
  await page.reload();
  await expect(page.getByRole('button', { name: '更新を確認', exact: true })).toBeVisible();
  await page.locator('.workspace-card').filter({ hasText: '日常操作の検証' }).click();
  await page
    .getByRole('region', { name: 'Knowledge', exact: true })
    .getByRole('button', { name: '作業', exact: true })
    .click();
  await expect(page.locator('.ProseMirror')).toContainText('Daily fixture note');
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await expect(page.getByLabel('エージェントへの指示', { exact: true })).toBeEnabled();
  return page;
}
async function close(starts = 0) {
  expect(await requests.asked(...modelCalls, ...updateCalls)).toBe(starts);
  await quit(app!);
  app = undefined;
}
/** A brain's tile on the rail. */
function brainButton(page: Page, space: Space) {
  const name = space.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: new RegExp(`^${name}・AI`) });
}
/** Opens the note's menu and takes one of its actions. */
async function noteMenu(page: Page, name: string) {
  await page.getByRole('button', { name: 'その他', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}
/** Makes it noon on 2 January 2026 for `new Date()`; clocks and timers go on as they do. */
function sameDay() {
  globalThis.Date = class extends Date {
    constructor(...at: unknown[]) {
      super(...((at.length ? at : [2026, 0, 2, 12]) as []));
    }
  } as unknown as DateConstructor;
}
async function exists(filename: string) {
  return access(filename).then(
    () => true,
    () => false,
  );
}
async function imageIsVisible(page: Page) {
  await expect
    .poll(() =>
      page
        .locator('.ProseMirror img')
        .evaluateAll((images) =>
          images.some((image) => (image as HTMLImageElement).naturalWidth === 1),
        ),
    )
    .toBe(true);
}
try {
  let page = await launch();
  let composer = page.getByLabel('エージェントへの指示', { exact: true });
  const personalCodex = '個人 Codex の未送信下書き';
  await expect(composer).toHaveValue('');
  await composer.fill(personalCodex);
  const send = page.getByRole('button', { name: '送信', exact: true });
  await expect(send).toBeEnabled();
  const draftDirectory = path.join(files.dataDir, 'drafts');
  let draftFile: string | undefined;
  await expect
    .poll(async () => {
      for (const name of await readdir(draftDirectory).catch(() => [])) {
        if (!name.endsWith('.json')) continue;
        const candidate = path.join(draftDirectory, name);
        if (JSON.parse(await readFile(candidate, 'utf8')).text === personalCodex) {
          draftFile = candidate;
          return true;
        }
      }
      return false;
    })
    .toBe(true);
  expect(draftFile).toBeDefined();
  const recordPath = draftFile!;
  const backup = `${recordPath}.fixture-backup`;
  await rename(recordPath, backup);
  await mkdir(recordPath);
  const failedText = `${personalCodex}\n保存失敗中も保持する追記`;
  try {
    await composer.fill(failedText);
    await expect(page.locator('.composer [role="alert"]')).toContainText(
      '下書きを保存できませんでした',
    );
    await expect(composer).toHaveValue(failedText);
    await expect(send).toBeDisabled();
    await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption('claude');
    await expect(page.getByRole('combobox', { name: 'エージェント', exact: true })).toHaveValue(
      'codex',
    );
    // A draft that cannot be saved does not hold the window: another vault opens, and
    // coming back finds the draft in its column with its text and its error (#878).
    await brainButton(page, spaces[1]).click();
    await expect(page.locator('.composer-context')).toContainText(spaces[1].name);
    await brainButton(page, spaces[0]).click();
    await expect(page.locator('.composer-context')).toContainText(spaces[0].name);
    await expect(composer).toHaveValue(failedText);
    await expect(page.locator('.composer [role="alert"]')).toContainText(
      '下書きを保存できませんでした',
    );
  } finally {
    // Restore the exact disposable record before exercising the user's retry action.
    await rm(recordPath, { recursive: true });
    await rename(backup, recordPath);
    await page.getByRole('button', { name: '再試行', exact: true }).click();
    await expect(page.locator('.composer [role="alert"]')).toHaveCount(0);
  }
  await expect
    .poll(async () => JSON.parse(await readFile(recordPath, 'utf8')).text)
    .toBe(failedText);
  await expect(send).toBeEnabled();
  // Words typed just before the window closes are there after a restart.
  const finalPersonalCodex = `${personalCodex}\n終了直前の追記`;
  await composer.fill(finalPersonalCodex);
  await close();

  page = await launch();
  // The day is the same in the window and the main process, whenever this runs.
  await page.evaluate(sameDay);
  await app!.evaluate(sameDay);
  composer = page.getByLabel('エージェントへの指示', { exact: true });
  await expect(composer).toHaveValue(finalPersonalCodex);
  await page
    .locator('.agent-panel')
    .getByRole('button', { name: 'vault agent を閉じる', exact: true })
    .click();

  const startNote = async () => {
    await page.getByRole('button', { name: / に新規作成$/ }).click();
    await page.getByRole('menuitem', { name: '新しいノート', exact: true }).click();
  };
  const create = page.getByRole('dialog', { name: 'ノートを作成', exact: true });
  const folder = create.getByLabel('保存先フォルダー', { exact: true });
  await startNote();
  await expect(create.getByRole('alert')).toContainText('.irori/notes.json');
  await expect(create.getByRole('alert')).toContainText('daily.path');
  await expect(folder).toHaveValue('Knowledge_Base/journal');
  const noteName = create.getByLabel('ノート名', { exact: true });
  await create.getByRole('button', { name: 'キャンセル' }).click();

  const sheet = page.getByRole('dialog', { name: 'vault の設定', exact: true });
  await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
  const notes = sheet.getByRole('region', { name: 'ノート', exact: true });
  const pattern = notes.getByLabel('日次ノートの保存パターン');
  const closeSheet = async () => {
    await sheet.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(sheet).toHaveCount(0);
  };
  await expect(pattern).toHaveValue('Knowledge_Base/journal/{{typo}}.md');
  await notes.getByLabel('新規ノートの既定フォルダ').fill('Knowledge_Base/inbox');
  await notes.getByLabel('新規ノートの既定フォルダ').press('Enter');
  await pattern.fill('Knowledge_Base/journal/{{yyyy}}/{{date}}.md');
  const template = notes.getByLabel('テンプレート（任意）');
  await template.fill('.irori/templates/daily.md');
  await expect(notes).toContainText('Knowledge_Base/journal/2026/2026-01-02.md');
  await template.press('Tab');
  await expect
    .poll(async () => JSON.parse(await readFile(path.join(root, '.irori/notes.json'), 'utf8')))
    .toEqual({
      schemaVersion: 1,
      newNoteDirectory: 'Knowledge_Base/inbox',
      daily: {
        path: 'Knowledge_Base/journal/{{yyyy}}/{{date}}.md',
        template: '.irori/templates/daily.md',
      },
    });
  await closeSheet();
  await expect(page.getByRole('button', { name: '今日のノート', exact: true })).toBeVisible();
  await startNote();
  await expect(create.getByRole('alert')).toHaveCount(0);
  await expect(folder).toHaveValue('Knowledge_Base/inbox');
  const existing = path.join(root, customDirectory, '作成済み.md');
  await writeFile(existing, 'keep me');
  // A name that is taken is refused in the dialog, which waits for another.
  await folder.fill(customDirectory);
  await noteName.fill('作成済み');
  await create.getByRole('button', { name: '作成', exact: true }).click();
  await expect(create.getByRole('alert')).toHaveText(
    '同じ名前のファイルまたはフォルダが既にあります。',
  );
  expect(await readFile(existing, 'utf8')).toBe('keep me');
  await noteName.fill('整理前');
  await create.getByRole('button', { name: '作成', exact: true }).click();
  await expect(create).toHaveCount(0);
  const originalPath = path.join(root, customDirectory, '整理前.md');
  await expect.poll(() => exists(originalPath)).toBe(true);
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('整理前');
  // The new note has the focus, not the button that opened the dialog (#889).
  await expect(editor).toBeFocused();
  // On a slower machine the closed dialog may give the focus back to the button that
  // opened it only after the editor took it; the new note takes it back.
  await page
    .locator('button.section-action')
    .first()
    .evaluate((button) => button.focus());
  await expect(editor).toBeFocused();

  const knowledge = page.getByRole('region', { name: 'Knowledge', exact: true });
  await knowledge.getByRole('button', { name: '図', exact: true }).click();
  await imageIsVisible(page);
  const illustratedPath = path.join(root, customDirectory, '図.md');
  await noteMenu(page, '名前・場所');
  const move = page.getByRole('dialog', { name: '名前と場所', exact: true });
  const change = move.getByRole('button', { name: '変更する', exact: true });
  await expect(change).toBeDisabled();
  await move.getByLabel('移動先', { exact: true }).fill(destination);
  await change.click();
  await expect(move).toHaveCount(0);
  const movedPath = path.join(root, destination, '図.md');
  expect(await exists(illustratedPath)).toBe(false);
  expect(await readFile(movedPath, 'utf8')).toBe(illustrated);
  expect(await readFile(path.join(root, destination, picture))).toEqual(png);
  expect(await exists(path.join(root, customDirectory, picture))).toBe(true);
  await imageIsVisible(page);
  await expect(page.locator('.stage .error[role="alert"]')).toHaveCount(0);

  await noteMenu(page, '削除');
  const trash = page.getByRole('dialog', { name: 'ノートを削除', exact: true });
  await trash.getByRole('button', { name: '削除済みに移す', exact: true }).click();
  await expect(trash).toHaveCount(0);
  expect(await exists(movedPath)).toBe(false);
  expect(await exists(path.join(root, destination, picture))).toBe(true);
  await expect(page.locator('.stage .error[role="alert"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: '削除したノートを復元', exact: true }).click();
  const restore = page.getByRole('dialog', { name: '削除済みノート', exact: true });
  await restore.getByRole('button', { name: `${destination}/図.md を復元`, exact: true }).click();
  await expect(restore).toHaveCount(0);
  expect(await readFile(movedPath, 'utf8')).toBe(illustrated);
  await imageIsVisible(page);
  await expect(page.locator('.stage .error[role="alert"]')).toHaveCount(0);
  expect(
    await page.evaluate((scopeId) => window.irori.trashedNotes(scopeId), spaces[0].scopeId),
  ).toEqual([]);
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-daily-workflow.png' });

  await page.getByRole('button', { name: '画像エラー', exact: true }).click();
  await expect(page.locator('.image-errors')).toContainText('表示できない画像があります。');
  await expect(page.locator('.image-errors')).toContainText('missing-image.png');
  await expect(page.locator('.image-errors')).toContainText('invalid-image.png');
  await page.keyboard.press('ControlOrMeta+s');
  await page.screenshot({ path: 'test-results/irori-missing-images.png' });
  await knowledge.getByRole('button', { name: '作業', exact: true }).click();
  await expect(page.locator('.image-errors')).toHaveCount(0);
  // Neither that save nor leaving the note wrote anything.
  expect(await readFile(path.join(root, '画像エラー.md'), 'utf8')).toBe(brokenMarkdown);

  // Today's note: created from the declared template on first use, reopened as is afterwards.
  const dailyPath = path.join(root, 'Knowledge_Base/journal/2026/2026-01-02.md');
  expect(await exists(dailyPath)).toBe(false);
  await page.getByRole('button', { name: '今日のノート', exact: true }).click();
  await expect.poll(() => exists(dailyPath)).toBe(true);
  await expect(page.locator('.crumbs')).toContainText('2026-01-02');
  await expect(page.locator('.ProseMirror')).toContainText('Daily 2026-01-02');
  expect(await readFile(dailyPath, 'utf8')).toBe('# Daily 2026-01-02\n\n## Log\n');
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('今日の記録');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(dailyPath, 'utf8')).toContain('今日の記録');
  const note = page.locator('.ProseMirror');
  await knowledge.getByRole('button', { name: '作業', exact: true }).click();
  await expect(note).toContainText('Daily fixture note.');
  await page.getByRole('button', { name: '今日のノート', exact: true }).click();
  await expect(page.locator('.crumbs')).toContainText('2026-01-02');
  await expect(note).toContainText('今日の記録');
  expect(await readFile(dailyPath, 'utf8')).toContain('# Daily ');
  await expect(page.locator('.stage .error[role="alert"]')).toHaveCount(0);
  // Another note chosen while today's is on its way stays on show.
  await requests.hold('dailyNote', 'done');
  await page.getByRole('button', { name: '今日のノート', exact: true }).click();
  await requests.waiting(1);
  await knowledge.getByRole('button', { name: '作業', exact: true }).click();
  await expect(note).toContainText('Daily fixture note.');
  await requests.release();
  // The answer to a later request comes after that of today's note.
  await page.evaluate((scopeId) => window.irori.trashedNotes(scopeId), spaces[0].scopeId);
  await expect(note).toContainText('Daily fixture note.');
  // What is typed while the tree renames the open note goes on in the same editor, and is
  // saved under the new name; nothing is left under the old one.
  const crumbs = page.locator('.crumbs');
  const renameRow = async (from: string, to: string) => {
    await knowledge.getByRole('button', { name: from, exact: true }).focus();
    await page.keyboard.press('F2');
    await page.getByRole('textbox', { name: `${from}.md の新しい名前` }).fill(to);
    await page.keyboard.press('Enter');
  };
  // A vault with many links takes a moment to rename a note in: the file has its new name
  // before the rename is through.
  await requests.hold('moveEntry', 'done');
  await renameRow('作業', '仮の名');
  await requests.waiting(1);
  // Renamed again as soon as the tree has the first name.
  await renameRow('仮の名', '改名後');
  // The status bar says that it waits, for as long as it does.
  const waits = page.getByText('前の変更が終わるのを待っています…', { exact: true });
  await expect(waits).toBeVisible();
  await note.getByText('Daily fixture note.').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('改名の');
  await requests.release(false);
  await expect(crumbs).toContainText('仮の名');
  await requests.waiting(1);
  await expect(waits).toHaveCount(0);
  await page.keyboard.insertText('あいだの言葉');
  await requests.release();
  await expect(crumbs).toContainText('改名後');
  await page.keyboard.insertText('と続き');
  await knowledge.getByRole('button', { name: '改名後', exact: true }).waitFor();
  await expect
    .poll(() => readFile(path.join(root, '改名後.md'), 'utf8'))
    .toContain('Daily fixture note.改名のあいだの言葉と続き\n');
  for (const former of ['作業.md', '仮の名.md'])
    expect(await exists(path.join(root, former))).toBe(false);
  // The note's file has the words first and its draft goes after: no draft keeps them.
  await expect
    .poll(async () => {
      const kept: string[] = [];
      for (const name of await readdir(files.dataDir)) {
        if (!name.startsWith('draft-')) continue;
        const draft = await readFile(path.join(files.dataDir, name), 'utf8').catch(() => '');
        if (draft.includes('改名の')) kept.push(name);
      }
      return kept;
    })
    .toEqual([]);
  // Left alone after Enter, the open note's row has the focus under its new name.
  await requests.hold('moveEntry', 'done');
  await renameRow('改名後', '作業');
  const renamed = knowledge.getByRole('button', { name: '作業', exact: true });
  await expect(renamed).toBeVisible();
  await requests.release();
  await expect(crumbs).toContainText('作業');
  await expect(renamed).toBeFocused();
  await expect(page.locator('.stage .error[role="alert"]')).toHaveCount(0);
  // A note cut here and pasted into the other vault breaks its links there. When not all of
  // the vault's notes could be looked through for them, none found is no reason not to ask.
  await requests.answer({ vaultMoveLinks: { ok: true, value: { links: 0, incomplete: true } } });
  await renamed.focus();
  await page.keyboard.press('ControlOrMeta+X');
  await expect(renamed).toHaveClass(/\bcut\b/);
  await brainButton(page, spaces[1]).click();
  await expect(page.locator('.brain-names strong')).toHaveText(spaces[1].name);
  await renamed.focus();
  await page.keyboard.press('ControlOrMeta+V');
  const leaving = page.getByRole('dialog', { name: `${spaces[1].name} へ移動`, exact: true });
  await expect(leaving).toContainText('リンクが切れる可能性があります');
  await leaving.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(leaving).toHaveCount(0);
  expect(await requests.asked('moveToVault')).toBe(0);
  expect(await exists(path.join(root, '作業.md'))).toBe(true);
  await brainButton(page, spaces[0]).click();
  await expect(page.locator('.brain-names strong')).toHaveText(spaces[0].name);
  // While the vault's agent runs, nothing it may be working on moves, goes or comes from
  // another vault; adding goes on, and a deleted note comes back (ADR 020, 071). The stand-in
  // CLI runs on POSIX only.
  const starts = process.platform === 'win32' ? 0 : 1;
  if (starts) {
    await app!.evaluate(() => void delete globalThis.windowRequests.answers.start);
    const [busy, other] = spaces.map((space) => space.scopeId);
    await writeFile(path.join(root, '戻す.md'), '# 戻す\n');
    const back = await files.read(busy, '戻す.md');
    await page.evaluate((ref) => window.irori.trashNote(ref), {
      scopeId: busy,
      path: back.path,
      hash: back.hash,
    });
    const deleted = await page.evaluate((scopeId) => window.irori.trashedNotes(scopeId), busy);
    const trashed = deleted.find((note) => 'path' in note && note.path === '戻す.md')!;
    await page.evaluate(
      (scopeId) => window.irori.start({ scopeId, agent: 'codex', prompt: 'hold' }),
      busy,
    );
    const { hash } = await files.read(busy, '作業.md');
    const ref = { scopeId: busy, path: '作業.md', hash };
    /** The files of both vaults, but for what the run itself writes: its log and its session. */
    const kept = async () =>
      (await Promise.all(spaces.map((space) => readdir(space.root, { recursive: true })))).map(
        (names) => names.filter((name) => !/^(fixture-requests|contents)\b/.test(name)).sort(),
      );
    const before = await kept();
    /** Asks irori itself, whatever the window would let the person press. */
    const ask = (method: string, ...args: unknown[]) =>
      page.evaluate(
        ([method, args]) =>
          (window.irori as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)
            [method](...args)
            .then(
              () => 'done',
              (error) => String(error),
            ),
        [method, args] as const,
      );
    for (const [method, ...args] of [
      ['moveEntry', busy, '作業.md', '移した.md'],
      ['moveEntry', busy, destination, '別の整理先'],
      ['trashEntry', busy, '作業.md'],
      ['trashEntry', busy, destination],
      ['moveNote', ref, `${destination}/作業.md`, true],
      ['trashNote', ref],
      ['moveToVault', busy, '作業.md', other, ''],
      ['moveToVault', other, '作業.md', busy, destination],
      ['saveVaultSettings', busy, { folders: { contents: '資料' } }],
    ])
      expect(await ask(method as string, ...args), `${method} ${JSON.stringify(args)}`).toContain(
        '実行と接続の準備が終わってから',
      );
    expect(await kept()).toEqual(before);
    expect(await ask('createEntry', busy, '', { kind: 'file', name: '実行中.md' })).toBe('done');
    expect(await ask('restoreNote', busy, trashed.id)).toBe('done');
    expect(await readFile(path.join(root, '戻す.md'), 'utf8')).toBe('# 戻す\n');
    await page.evaluate((scopeId) => window.irori.cancel(scopeId), busy);
    await expect
      .poll(() => ask('moveEntry', busy, '実行中.md', `${destination}/実行後.md`))
      .toBe('done');
    expect(await exists(path.join(root, destination, '実行後.md'))).toBe(true);
  }
  expect(errors).toEqual([]);
  await close(starts);
  console.log(
    "Daily workflow UI smoke passed: a message that cannot be stored and its retry, one typed just before closing, the notes settings, a new note's folder and focus, a move with its picture, trash/restore, missing-image warning, preserved Markdown, today's note from the declared template, typing while a note is renamed twice, a move to another vault that asks when its links are not all known, and moves and deletions that wait for the vault's agent.",
  );
} finally {
  if (app) await quit(app);
  await rm(base, { recursive: true, force: true });
}
