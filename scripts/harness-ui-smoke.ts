import { execFileSync } from 'node:child_process';
import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { showEveryWindowItem } from '../tests/fixtures/window-items';
import { runSettings } from '../tests/fixtures/run-settings';

/** The note's human-line count, read from its details popover. */
async function authorship(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /^ノートの情報/ }).click();
  const text = (await page.locator('.note-info').textContent()) ?? '';
  await page.keyboard.press('Escape');
  await expect(page.locator('.note-info')).toBeHidden();
  return text;
}
if (process.platform === 'win32') {
  console.log(
    'Harness UI executable fixtures are POSIX only; native Windows acceptance remains open.',
  );
  process.exit(0);
}
// A one-pixel PNG, pasted into the message box.
const onePixel =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const base = await mkdtemp(path.join(tmpdir(), 'irori harness UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const root = path.join(base, 'KB');
await mkdir(root);
const space = await files.register(root, 'ハーネス検証', 'personal');
await writeFile(path.join(root, 'note.md'), '# Harness fixture\n');
await writeFile(path.join(root, 'second.md'), '# Other note\n');
await writeFile(path.join(root, 'My Note.md'), '# Spaced note\n');
await writeFile(path.join(root, 'figure.png'), Buffer.from(onePixel, 'base64'));
const bin = path.join(base, 'bin');
await mkdir(bin);
for (const id of ['codex', 'agy', 'claude'])
  await writeFile(
    path.join(bin, id),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run(${JSON.stringify(id)}));\n`,
    { mode: 0o700 },
  );
await chooseJapanese(files.dataDir);
await showEveryWindowItem(files.dataDir);
const env = {
  ...process.env,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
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
let app = await launch();
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  let page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /ハーネス検証/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  // A CLI's version is in the settings, not on the conversation (ADR 059).
  await expect(page.getByRole('button', { name: '会話と接続', exact: true })).toHaveCount(0);
  const settings = page.getByRole('button', { name: /^設定（/ });
  await settings.click();
  const sheet = page.getByRole('dialog', { name: '設定', exact: true });
  await sheet
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: '共通' })
    .click();
  // The CLI rows show the version alone, even when the CLI includes its name.
  for (const version of ['0.167.0', '1.18.30', '1.4.2'])
    await expect(sheet.getByText(version, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(page.getByLabel('エージェントへの指示')).toBeFocused();
  // The conversation's model, thinking level and access, in one menu under the instruction box.
  // The window is replaced when irori restarts below, so the menu is looked up each time.
  const run = () => runSettings(page);
  for (const agent of ['codex', 'antigravity'] as const) {
    await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption(agent);
    // This pass is about native approvals, so each CLI runs in its standard access.
    await run().access('default');
    if (agent === 'antigravity') {
      // The Antigravity CLI asks nothing during a turn; its edit of the note is read below.
      await page.getByLabel('エージェントへの指示').fill('ordinary request');
      await page.getByRole('button', { name: '送信', exact: true }).click();
      await expect(page.locator('.message.done').last()).toContainText('完了');
      // A step names its file as the vault does, with its whole path on hover.
      const step = page.locator('.step', { hasText: 'Read' }).last().locator('.step-target');
      await expect(step).toHaveText('note.md');
      await expect(step).toHaveAttribute('title', path.join(root, 'note.md'));
      continue;
    }
    await page.getByLabel('エージェントへの指示').fill('dialog');
    await page.getByRole('button', { name: '送信', exact: true }).click();
    if (agent === 'codex') {
      await page.getByRole('button', { name: 'note', exact: true }).click();
      await page.locator('.ProseMirror').click();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.press('Enter');
      await page.keyboard.insertText('会話中も編集を続けます');
      await page.getByLabel('エージェントへの指示').fill('next queued message');
      await page.getByRole('button', { name: '送信待ちに追加', exact: true }).click();
      await expect(page.getByLabel('送信待ち', { exact: true })).toContainText(
        'next queued message',
      );
      expect(await readFile(path.join(root, 'note.md'), 'utf8')).toContain(
        '会話中も編集を続けます',
      );
      const observations = await page.evaluate(
        (id) => window.irori.knowledgeHistory(id),
        space.scopeId,
      );
      // The first turn started before a note was selected; the queued turn captures its own note.
      expect(observations.runs.length).toBeGreaterThanOrEqual(1);
      await page.getByRole('button', { name: 'second', exact: true }).click();
      await expect(page.locator('.ProseMirror')).toContainText('Other note');
    }
    await page.locator('.request').getByRole('button', { name: '拒否', exact: true }).click();
    // Enter in a one-line answer answers it.
    await page.getByLabel('Fixture answer', { exact: true }).fill('Choice');
    await page.getByLabel('Fixture answer', { exact: true }).press('Enter');
    await expect(page.locator('.message.done').last()).toContainText('完了');
    // Closed, a request says what was decided about what.
    await expect(page.locator('.request.resolved')).toHaveText([
      /拒否.*rm -rf data/,
      /回答済み.*Choice/,
    ]);
    if (agent === 'codex') {
      await expect(page.locator('.message.done')).toHaveCount(2);
      const observations = await page.evaluate(
        (id) => window.irori.knowledgeHistory(id),
        space.scopeId,
      );
      expect(
        observations.runs.some((run) => run.sources.some((source) => source.path === 'note.md')),
      ).toBe(true);
      await expect(page.getByLabel('送信待ち', { exact: true })).toHaveCount(0);
      const requests = async () =>
        (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
          .filter((entry) => entry.type === 'prompt');
      await page.getByLabel('エージェントへの指示').fill('hold');
      await page.getByRole('button', { name: '送信', exact: true }).click();
      await expect(page.getByRole('button', { name: '停止', exact: true })).toBeVisible();
      // The UI becomes stoppable during startup. Wait until this fixture actually receives
      // the prompt before testing cancellation/restart of a dispatched turn.
      await expect.poll(async () => (await requests()).length).toBe(3);
      // A run holds what would move under the agent, but notes, files and connections may be added.
      const addEntry = page.getByRole('button', { name: 'Knowledge に新規作成' });
      await expect(addEntry).toBeEnabled();
      await addEntry.click();
      for (const name of ['新しいファイル', '新しいノート', '新しいフォルダ'])
        await expect(page.getByRole('menuitem', { name, exact: true })).toBeEnabled();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'note', exact: true })).toHaveAttribute(
        'draggable',
        'false',
      );
      // Views and edits stay open during the run; what would move its files waits
      // (ADR 020 D5).
      await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
      for (const item of ['資料と成果物', 'オントロジー', '削除したノートを復元'])
        await expect(page.getByRole('menuitem', { name: item, exact: true })).toBeEnabled();
      await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
      const settings = page.getByRole('dialog', { name: 'vault の設定' });
      await expect(
        settings.getByRole('status').filter({ hasText: '実行中のため層と削除はロック' }),
      ).toBeVisible();
      await expect(settings.getByRole('textbox', { name: 'Contents のフォルダ' })).toBeDisabled();
      await expect(
        settings.getByRole('button', { name: '一覧から外す', exact: true }),
      ).toBeDisabled();
      const nameVault = async (name: string) => {
        await settings.getByRole('textbox', { name: '名前' }).fill(name);
        await settings.getByRole('textbox', { name: '名前' }).press('Enter');
        await expect
          .poll(async () =>
            (await page.evaluate(() => window.irori.spaces())).find(
              (item) => item.scopeId === space.scopeId,
            ),
          )
          .toMatchObject({ name });
      };
      await nameVault('ハーネス検証 実行中');
      await nameVault('ハーネス検証');
      await settings.getByRole('button', { name: '閉じる', exact: true }).click();
      await expect(settings).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'ハーネス検証 のクラウド接続' })).toBeVisible();
      // Connecting goes on during the run (ADR 042 D2): a folder is connected and another
      // registered; a connected folder the run may have been given is not taken out.
      const kept = path.join(base, 'Kept folder');
      const later = path.join(base, 'Later folder');
      await mkdir(kept);
      await mkdir(later);
      const [given, unlinked] = await page.evaluate(
        async ({ scopeId, folders }) => {
          const made = [];
          for (const [name, folder] of folders)
            made.push(
              await window.irori.addLocalFolder({
                scopeId,
                path: folder,
                contentsRoot: 'contents',
                name,
                access: 'read-write',
              }),
            );
          await window.irori.connectCloud(scopeId, made[0].mountId);
          return made;
        },
        {
          scopeId: space.scopeId,
          folders: [
            ['kept', kept],
            ['later', later],
          ],
        },
      );
      expect((await lstat(path.join(root, 'contents', 'kept'))).isSymbolicLink()).toBe(true);
      await expect(
        page.evaluate(({ scopeId, mountId }) => window.irori.disconnectCloud(scopeId, mountId), {
          scopeId: space.scopeId,
          mountId: given.mountId,
        }),
      ).rejects.toThrow(/実行中のエージェント/);
      await expect(
        page.evaluate(
          ({ scopeId, mountId }) => window.irori.setCloudAccess(scopeId, mountId, 'read-only'),
          { scopeId: space.scopeId, mountId: given.mountId },
        ),
      ).rejects.toThrow(/実行中のエージェント/);
      // One not connected is only a record: its access changes during the run.
      await page.evaluate(
        ({ scopeId, mountId }) => window.irori.setCloudAccess(scopeId, mountId, 'read-only'),
        { scopeId: space.scopeId, mountId: unlinked.mountId },
      );
      await page.getByRole('button', { name: 'ハーネス検証 のクラウド接続' }).click();
      const keptCard = page.locator('.connection-card').filter({ hasText: 'contents/kept/' });
      const laterCard = page.locator('.connection-card').filter({ hasText: 'contents/later/' });
      await expect(keptCard.locator('.connection-state')).toHaveText('接続済み');
      await expect(keptCard.getByRole('button', { name: 'フォルダを開く' })).toBeEnabled();
      await expect(keptCard.getByRole('button', { name: '読み取り専用にする' })).toBeDisabled();
      await keptCard.getByRole('button', { name: '接続先の操作' }).click();
      await expect(page.getByRole('menuitem', { name: '接続を解除' })).toBeDisabled();
      await keptCard.getByRole('button', { name: '接続先の操作' }).click();
      await expect(page.getByRole('menuitem')).toHaveCount(0);
      await expect(laterCard.locator('.connection-state')).toHaveText('未接続');
      await expect(laterCard.getByRole('button', { name: '編集を許可' })).toBeEnabled();
      await laterCard.getByRole('button', { name: '再接続', exact: true }).click();
      await expect(laterCard.locator('.connection-state')).toHaveText('接続済み');
      expect((await lstat(path.join(root, 'contents', 'later'))).isSymbolicLink()).toBe(true);
      await page.keyboard.press('Escape');
      await expect(page.locator('.connect-sheet')).toHaveCount(0);
      // Removing unregistered data waits for the run too, and the sheet says why.
      await mkdir(path.join(root, 'contents', 'leftover'));
      await page.getByRole('button', { name: 'ハーネス検証 のクラウド接続' }).click();
      await expect(page.getByRole('button', { name: 'フォルダを選ぶ', exact: true })).toBeEnabled();
      const leftover = page.locator('.stray-card').filter({ hasText: 'leftover' });
      await expect(leftover.getByRole('button', { name: 'ゴミ箱に移動' })).toBeDisabled();
      await expect(
        page.getByRole('status').filter({ hasText: '実行中のため接続の変更不可' }),
      ).toBeVisible();
      await page.screenshot({ path: 'test-results/irori-connections-during-run.png' });
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'フォルダを選ぶ', exact: true })).toHaveCount(
        0,
      );
      await page.getByLabel('エージェントへの指示').fill('after cancellation');
      await page.getByRole('button', { name: '送信待ちに追加', exact: true }).click();
      await page.getByLabel('エージェントへの指示').fill('discard queued message');
      await page.getByRole('button', { name: '送信待ちに追加', exact: true }).click();
      await page.getByRole('button', { name: '停止', exact: true }).click();
      await expect(page.getByRole('button', { name: '送信を再開', exact: true })).toBeEnabled();
      await expect(page.getByLabel('送信待ち', { exact: true })).toContainText(
        'after cancellation',
      );
      expect((await requests()).length).toBe(3);
      await page.getByRole('button', { name: 'ハーネス検証 のクラウド接続' }).click();
      await expect(leftover.getByRole('button', { name: 'ゴミ箱に移動' })).toBeEnabled();
      await expect(
        page.getByRole('status').filter({ hasText: '実行中のため接続の変更不可' }),
      ).toHaveCount(0);
      await page.keyboard.press('Escape');
      await rm(path.join(root, 'contents', 'leftover'), { recursive: true });
      // After the run, the connected folders are taken out and unregistered.
      await page.evaluate(
        async ({ scopeId, mountIds }) => {
          for (const mountId of mountIds) {
            await window.irori.disconnectCloud(scopeId, mountId);
            await window.irori.removeCloud(scopeId, mountId);
          }
        },
        { scopeId: space.scopeId, mountIds: [given.mountId, unlinked.mountId] },
      );
      expect(
        await lstat(path.join(root, 'contents', 'kept')).catch(() => undefined),
      ).toBeUndefined();
      for (const cycle of [1, 2]) {
        await app.close();
        app = await launch();
        page = await app.firstWindow();
        page.on('pageerror', (error) => errors.push(String(error)));
        await page.locator('.workspace-card').filter({ hasText: 'ハーネス検証' }).click();
        await page.getByRole('button', { name: 'エージェント', exact: true }).click();
        await page
          .getByRole('combobox', { name: 'エージェント', exact: true })
          .selectOption('codex');
        await expect(page.getByLabel('送信待ち', { exact: true })).toContainText(
          'after cancellation',
        );
        await expect(page.locator('.message.done')).toHaveCount(3);
        await expect(page.locator('.message.user').first()).toHaveText('dialog');
        await expect(page.locator('.conversation')).toContainText('日本語');
        // No request is open after a restart, and those that closed still say how.
        await expect(page.locator('.request:not(.resolved)')).toHaveCount(0);
        await expect(page.locator('.request.resolved')).toHaveText([
          /拒否.*rm -rf data/,
          /回答済み.*Choice/,
        ]);
        await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
        expect((await requests()).length).toBe(3);
        const pending = await page.evaluate(
          (id) => window.irori.agentConversation(id, 'codex'),
          space.scopeId,
        );
        expect(pending.queued[0].notePath).toBe('second.md');
        if (cycle === 1) {
          await page
            .getByLabel('送信待ち', { exact: true })
            .locator('.message-queue-list > div')
            .filter({ hasText: 'discard queued message' })
            .getByRole('button', { name: '送信待ち 2 を取消', exact: true })
            .click();
          await expect(page.getByLabel('送信待ち', { exact: true })).not.toContainText(
            'discard queued message',
          );
        } else expect(pending.queued).toHaveLength(1);
      }
      await page.getByRole('button', { name: '送信を再開', exact: true }).click();
      await expect(page.locator('.message.done')).toHaveCount(4);
      expect((await requests()).length).toBe(4);
      await page.getByLabel('エージェントへの指示').fill('dialog reload');
      await page.getByRole('button', { name: '送信', exact: true }).click();
      await expect(page.locator('.request:not(.resolved)')).toBeVisible();
      await page.reload();
      await page.locator('.workspace-card').filter({ hasText: 'ハーネス検証' }).click();
      await page.getByRole('button', { name: 'エージェント', exact: true }).click();
      await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption('codex');
      await expect(page.locator('.message.done')).toHaveCount(5);
      // The run ended with its request unanswered, and the request says so.
      await expect(page.locator('.request:not(.resolved)')).toHaveCount(0);
      await expect(page.locator('.request.resolved').last()).toHaveText(/未回答.*rm -rf data/);
      await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
    }
  }
  expect(await readFile(path.join(root, 'note.md'), 'utf8')).toContain('Fixture Antigravity edit');
  // The person's line from earlier in the conversation is counted and the line
  // the Antigravity fixture appended is not; a line the person types and saves is.
  await page.getByRole('button', { name: 'note', exact: true }).click();
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('Fixture Antigravity edit');
  await expect.poll(() => authorship(page)).toContain('人が書いた行 1');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('自分で書いた一文です。');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect.poll(() => authorship(page)).toContain('人が書いた行 2');
  await page.screenshot({ path: 'test-results/irori-harnesses.png' });
  await app.close();
  app = await launch();
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'ハーネス検証' }).click();
  // The record outlives the process that observed it, and a note with such lines
  // offers to hand them to the agent, off until the person asks.
  await page.getByRole('button', { name: 'note', exact: true }).click();
  await expect.poll(() => authorship(page)).toContain('人が書いた行 2');
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await expect(page.getByLabel('人が書いた行を伝える', { exact: true })).not.toBeChecked();
  // An assistant reply is Markdown: it reaches the conversation as structure, not
  // as the characters the model wrote.
  await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption('codex');
  await page.getByLabel('エージェントへの指示').fill('markdown fixture');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message-markdown li').first()).toContainText('note.md を開く');
  await expect(page.locator('.message-markdown li').nth(1)).toContainText('見出しを追加');
  await expect(page.locator('.message-markdown h3').first()).toHaveText('手順');
  await expect(page.locator('.message-markdown pre code').first()).toContainText(
    'const ok = true;',
  );
  await expect(page.locator('.message-markdown').first()).not.toContainText('###');
  // A reply's link is opened through the host, which allows only web addresses,
  // and the renderer must not hand a script URL to the page in the first place.
  await expect(page.getByRole('link', { name: '公開ページ', exact: true })).toHaveAttribute(
    'href',
    'https://example.com/irori',
  );
  // A destination that is no web address is no link at all, rather than one the host refuses.
  for (const name of ['危険', 'メール', 'KB']) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
    await expect(
      page.locator('.message-markdown .message-link-text').filter({ hasText: name }),
    ).toHaveCount(1);
  }
  await expect(page.evaluate(() => window.irori.openUrl('javascript:alert(1)'))).rejects.toThrow();
  // A path in a reply opens on the stage, at the line it names, as Claude Code
  // and Codex do in VS Code; inline code naming a vault's file does too.
  const pathLinks = page.locator('.message-markdown .path-link');
  await expect(pathLinks).toHaveCount(6);
  await pathLinks.filter({ hasText: /^second\.md$/ }).click();
  await expect(page.locator('.ProseMirror')).toContainText('Other note');
  await expect(page.getByText('1 行目を選択しました。', { exact: true })).toBeVisible();
  // A name with its line is a path, not a scheme `second.md:`; the host finds it (ADR 044).
  await pathLinks.filter({ hasText: 'second.md:1' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('Other note');
  // A file not there says so instead of opening something else.
  await pathLinks.filter({ hasText: 'missing.md' }).click();
  await expect(page.getByText('missing.md が見つかりません。', { exact: true })).toBeVisible();
  // Codex writes every file it names as a link to its absolute path, in `<…>` when it has spaces.
  await pathLinks.filter({ hasText: 'My Note.md' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('Spaced note');
  await expect(page.locator('.message-link-error')).toHaveCount(0);
  // A file outside every folder is the host's to refuse, in words and not as a web address.
  await pathLinks.filter({ hasText: 'outside.md' }).click();
  await expect(page.locator('.message-link-error')).toHaveText(
    '/etc/irori-outside.md が見つかりません。irori が開くのは vault とその接続先・作業フォルダ、irori agent のフォルダの中のファイルです。',
  );
  await pathLinks.filter({ hasText: 'note.md' }).first().click();
  await expect(page.locator('.ProseMirror')).toContainText('Harness fixture');
  await page.screenshot({ path: 'test-results/irori-path-links.png' });
  // A reply is set as a page (ADR 099): headings by level, formulas, a table, a figure of the
  // vault, marked code and a diagram.
  await page.getByLabel('エージェントへの指示').fill('typeset');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  const typeset = page.locator('.message-markdown').last();
  await expect(typeset.locator('h1')).toHaveText('学習率の見直し');
  const sizes = await typeset.evaluate((reply) =>
    ['h1', 'h2', 'h3', 'h4', 'p'].map((name) =>
      parseFloat(getComputedStyle(reply.querySelector(name)!).fontSize),
    ),
  );
  expect(sizes[0]).toBeGreaterThan(sizes[1]);
  expect(sizes[1]).toBeGreaterThan(sizes[2]);
  expect(sizes[2]).toBeGreaterThan(sizes[3]);
  expect(sizes[3]).toBeGreaterThanOrEqual(sizes[4]);
  await expect(typeset.locator('.katex')).toHaveCount(5);
  await expect(typeset.locator('.reply-math.apart')).toHaveCount(2);
  await expect(typeset.locator('.reply-math-source')).toHaveCount(0);
  // A price is no formula.
  await expect(typeset).toContainText('費用は $5 から $10 です。');
  await expect(typeset.locator('table .katex')).toHaveCount(1);
  // A figure that is not there and one on the web are only links.
  const figure = typeset.locator('.reply-image');
  await expect(typeset.locator('.message-image')).toHaveText(['ない図', '外部の図']);
  await expect(typeset.getByRole('link', { name: '外部の図' })).toHaveAttribute(
    'href',
    'https://example.com/chart.png',
  );
  await expect(typeset.locator('.reply-code .tok-keyword').first()).toHaveText('def');
  await expect(typeset.locator('.patch-add')).toHaveText('+ lr = 0.001');
  await expect(typeset.locator('.reply-diagram img')).toHaveCount(1);
  await expect(typeset.locator('.reply-diagram img')).not.toHaveJSProperty('naturalWidth', 0);
  // What grew after the reply arrived stays in view.
  await expect
    .poll(() =>
      page
        .locator('.conversation[role=log]')
        .evaluate((log) => log.scrollHeight - log.scrollTop - log.clientHeight),
    )
    .toBeLessThan(2);
  await typeset.getByRole('button', { name: 'コードをコピー' }).nth(1).click();
  await expect(typeset.getByRole('button', { name: 'コピーしました' })).toHaveCount(1);
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    '- lr = 0.01\n+ lr = 0.001',
  );
  await page.screenshot({ path: 'test-results/irori-typeset-reply.png' });
  // The vault's file is drawn once it is on show. Whether the end of the reply leaves it there
  // is a matter of a few pixels of layout, so it is brought there.
  await figure.scrollIntoViewIfNeeded();
  await expect(figure.locator('img')).toHaveCount(1);
  await expect(figure.locator('img')).toHaveJSProperty('naturalWidth', 1);
  await figure.getByRole('button').click();
  await expect(page.locator('.image-view img')).toBeVisible();
  await page.getByRole('button', { name: 'note', exact: true }).click();
  await expect(page.locator('.ProseMirror')).toContainText('Harness fixture');
  // A picture or page linked alone is drawn, a page named in a sentence after its paragraph,
  // and a finished block that is a whole page; a piece of HTML stays code (ADR 105).
  await writeFile(
    path.join(root, 'report.html'),
    '<!DOCTYPE html><html><head><title>学習曲線</title></head><body><h1>曲線</h1></body></html>',
  );
  await writeFile(
    path.join(root, 'shown.md'),
    [
      '[図](figure.png)',
      '',
      'まとめは [report.html](report.html) にあります。',
      '',
      '```html',
      '<!DOCTYPE html><html><head><title>比較表</title></head><body><p id="b">block page</p></body></html>',
      '```',
      '',
      '```html',
      '<div>部品</div>',
      '```',
      '',
    ].join('\n'),
  );
  await page.getByLabel('エージェントへの指示').fill('run: cat shown.md');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  const drawn = page.locator('.message-markdown').filter({ hasText: 'まとめは' });
  await expect(drawn.locator('.reply-image img')).toHaveJSProperty('naturalWidth', 1);
  const cards = drawn.locator('.reply-page');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('学習曲線');
  await expect(cards.nth(1)).toContainText('比較表');
  await expect(drawn.locator('.reply-code')).toHaveCount(1);
  await expect(drawn.locator('.path-link')).toHaveText(['report.html']);
  await page.screenshot({ path: 'test-results/irori-reply-pages.png' });
  // A press on a card opens the file on the stage; a block's page opens over the window,
  // with its code behind コード.
  await cards.first().getByRole('button').click();
  await expect(
    page.locator('#editor-main').frameLocator('.html-frame iframe').locator('h1'),
  ).toHaveText('曲線');
  await cards.nth(1).getByRole('button').click();
  const large = page.getByRole('dialog', { name: '比較表' });
  await expect(large.frameLocator('iframe').locator('#b')).toHaveText('block page');
  await page.screenshot({
    path: 'test-results/irori-reply-page-large.png',
    animations: 'disabled',
  });
  await large.getByRole('radio', { name: 'ソース' }).click();
  await expect(large.locator('.reply-code')).toContainText('block page');
  await page.keyboard.press('Escape');
  await expect(large).toHaveCount(0);
  // 保存 keeps it as a file beside the note the message was about and shows it; the same
  // page kept again is the same file.
  for (let time = 0; time < 2; time++) {
    await cards.nth(1).getByRole('button').click();
    await large.getByRole('button', { name: '保存', exact: true }).click();
    await expect(large).toHaveCount(0);
    await expect(
      page.locator('#editor-main').frameLocator('.html-frame iframe').locator('#b'),
    ).toHaveText('block page');
  }
  expect(await readFile(path.join(root, '比較表.html'), 'utf8')).toContain('block page');
  expect((await readdir(root)).filter((name) => name.startsWith('比較表'))).toHaveLength(1);
  // What a step saw or made shows small under it: the file it viewed, and a tool's own
  // picture, which is kept with the conversation and leaves the step's details.
  await page.getByLabel('エージェントへの指示').fill('look fixture');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  const seen = page.locator('.step-pictures img');
  await expect(seen).toHaveCount(2);
  await expect(seen.first()).toHaveJSProperty('naturalWidth', 1);
  await expect(seen.nth(1)).toHaveJSProperty('naturalWidth', 2);
  await expect(page.locator('.step', { hasText: 'screenshot' })).not.toContainText('iVBOR');
  // Large, the arrows go through all the run's pictures, named by their steps; a file of the
  // vault opens on the stage and the viewer goes.
  await seen.first().click();
  const viewer = page.locator('dialog.lightbox');
  await expect(viewer.locator('footer')).toContainText('Read figure.png');
  await expect(viewer.locator('footer small')).toHaveText('1 / 2');
  await page.keyboard.press('ArrowRight');
  await expect(viewer.locator('footer')).toContainText('web: screenshot');
  await expect(viewer.getByRole('button', { name: '外部で開く' })).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await viewer.getByRole('button', { name: 'figure.png を開く' }).click();
  await expect(viewer).toHaveCount(0);
  await expect(page.locator('.image-view img')).toBeVisible();
  await page.locator('[data-entry="report.html"]').click();
  await page.screenshot({ path: 'test-results/irori-step-pictures.png' });
  await seen.nth(1).click();
  const shot = page.getByRole('dialog');
  await expect(shot.locator('img')).toHaveJSProperty('naturalWidth', 2);
  await page.keyboard.press('Escape');
  await expect(shot).toHaveCount(0);
  // The end of a run lists what it changed: the page and the picture first, drawn, then
  // the files with their lines, the rest folded; a press shows one's difference.
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
      cwd: root,
      stdio: 'pipe',
    });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'before');
  await page.getByLabel('エージェントへの指示').fill('make fixture');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  const madeList = page.getByRole('list', { name: 'この実行で変わったファイル' });
  // The reply draws the page, so the end's list names it in a line; the picture it did not
  // show is drawn there.
  await expect(page.locator('.message-markdown').last().locator('.reply-page')).toContainText(
    '結果',
  );
  await expect(madeList.locator('.reply-page')).toHaveCount(0);
  await expect(madeList.locator('.reply-image img')).toHaveJSProperty('naturalWidth', 1);
  await expect(madeList.locator('.run-change:not(.more)')).toHaveCount(4);
  await expect(madeList.locator('.run-change').first()).toContainText('result.html');
  await madeList.getByRole('button', { name: /^ほか 4 件$/ }).click();
  // The page, the five notes, the appended one and the stand-in's own log.
  await expect(madeList.locator('.run-change:not(.more)')).toHaveCount(8);
  // A row's hidden words stay inside it, not stretching the column it scrolls in.
  expect(
    await madeList
      .locator('.run-change .sr-only')
      .first()
      .evaluate((words: HTMLElement) => words.offsetParent?.classList.contains('run-change')),
  ).toBe(true);
  const second = madeList.locator('.run-change', { hasText: 'second.md' });
  await expect(second).toContainText('+2');
  await page.screenshot({ path: 'test-results/irori-run-changes.png' });
  await second.click();
  const diff = page.getByRole('dialog', { name: 'second.md の変更' });
  await expect(diff.locator('.added', { hasText: '足した行' })).toBeVisible();
  await page.screenshot({ path: 'test-results/irori-run-diff.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(diff).toHaveCount(0);
  await second.click();
  await diff.getByRole('button', { name: 'ファイルを開く' }).click();
  await expect(diff).toHaveCount(0);
  await expect(page.locator('.ProseMirror')).toContainText('足した行');
  // Two files of one name say their folders.
  await expect(madeList.locator('.run-change', { hasText: 'a.md' })).toHaveText([
    /a\.md\s*\//,
    /a\.md\s*sub/,
  ]);
  // All a run changed goes back with one press, but not a file changed since, which says so;
  // the same place puts it there again.
  await writeFile(path.join(root, 'b.md'), 'by the person\n');
  await expect(madeList.locator('.run-change', { hasText: 'b.md' })).toContainText('あとで変更');
  await madeList.getByRole('button', { name: '9 件中 8 件を元に戻す', exact: true }).click();
  const redo = madeList.getByRole('button', { name: 'もう一度反映', exact: true });
  await expect(redo).toBeVisible();
  await expect(page.locator('.ProseMirror')).not.toContainText('足した行');
  expect(await readFile(path.join(root, 'second.md'), 'utf8')).toBe('# Other note\n');
  expect(await readFile(path.join(root, 'b.md'), 'utf8')).toBe('by the person\n');
  for (const gone of ['result.html', 'plot.png', 'a.md', 'sub/a.md'])
    await expect(lstat(path.join(root, gone))).rejects.toThrow('ENOENT');
  await page.screenshot({ path: 'test-results/irori-run-undone.png' });
  await redo.click();
  await expect(madeList.getByRole('button', { name: /元に戻す$/ })).toBeVisible();
  await expect(page.locator('.ProseMirror')).toContainText('足した行');
  expect(await readFile(path.join(root, 'result.html'), 'utf8')).toContain('結果');
  expect(await readFile(path.join(root, 'b.md'), 'utf8')).toBe('by the person\n');
  // In the run's record, Escape on a difference closes it alone; the record is still open.
  await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: '資料と成果物', exact: true }).click();
  const agentColumn = page.getByRole('button', { name: 'エージェント', exact: true });
  await agentColumn.click();
  const records = page.getByRole('region', { name: '資料と成果物', exact: true });
  const recorded = records.locator('details').filter({ hasText: 'second.md' }).first();
  await recorded.locator('summary').first().click();
  await recorded.locator('.run-change', { hasText: 'second.md' }).click();
  await expect(diff).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(diff).toHaveCount(0);
  await expect(records).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(records).toHaveCount(0);
  await agentColumn.click();
  // A message keeps what it was about under it, and the history finds the conversation by
  // the note its run changed.
  const about = page.getByRole('list', { name: 'この指示の対象' }).last();
  await expect(about.getByRole('button')).toContainText(['report.html']);
  await page.getByRole('button', { name: '履歴', exact: true }).click();
  await page.getByRole('button', { name: 'このノート', exact: true }).click();
  await expect(page.locator('.history-row')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/irori-history-note.png' });
  await page.getByRole('button', { name: 'このノート', exact: true }).click();
  await page.getByRole('button', { name: '履歴', exact: true }).click();
  await about.getByRole('button', { name: /report\.html/ }).click();
  await expect(
    page.locator('#editor-main').frameLocator('.html-frame iframe').locator('h1'),
  ).toHaveText('曲線');
  await page.getByRole('button', { name: 'note', exact: true }).click();
  await expect(page.locator('.ProseMirror')).toContainText('Harness fixture');
  // Files go with an instruction, picked or pasted as an image; Codex is given the picture as a file.
  await page.locator('.composer input[type=file]').setInputFiles({
    name: '.notes:meeting?.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('attached words'),
  });
  await page.getByLabel('エージェントへの指示').evaluate((box, data) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    transfer.items.add(new File([bytes], '', { type: 'image/png' }));
    transfer.items.add(new File([bytes], 'second.png', { type: 'image/png' }));
    box.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, onePixel);
  await expect(page.locator('.composer-attachments .attachment')).toHaveCount(3);
  await expect(page.locator('.composer-attachments .attachment.pending')).toHaveCount(0);
  await expect(page.locator('.composer-attachments img')).toHaveCount(2);
  const stagedName = page.locator('.composer-attachments .attachment-name').first();
  await expect(stagedName).toHaveText('notes_meeting_.txt');
  await expect(stagedName).toHaveAttribute('title', 'notes_meeting_.txt');
  await page.screenshot({ path: 'test-results/irori-attachments-composer.png' });
  // Files alone can be sent; the message says what they are for.
  const finished = await page.locator('.message.done').count();
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.done')).toHaveCount(finished + 1);
  await expect(page.locator('.composer-attachments')).toHaveCount(0);
  const sent = page.locator('.message.user').last();
  await expect(sent).toContainText('添付したファイルを見てください。');
  await expect(sent).toContainText('notes_meeting_.txt');
  // Pictures show as pictures, side by side; a press shows one large (ADR 105).
  await expect(sent.locator('.sent-pictures img')).toHaveCount(2);
  await expect(sent.locator('.attachment')).toHaveCount(1);
  await sent.getByRole('button', { name: 'second.png を大きく表示' }).click();
  const picture = page.getByRole('dialog', { name: 'second.png' });
  await expect(picture).toContainText('2 / 2');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog')).toContainText('1 / 2');
  await page.screenshot({ path: 'test-results/irori-sent-picture-large.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await sent.getByRole('button', { name: 'second.png を大きく表示' }).click();
  await page.mouse.click(20, 20);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const prompt = (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.type === 'prompt')
    .at(-1);
  expect(prompt.images).toHaveLength(2);
  expect((await readFile(prompt.images[0].path)).toString('base64')).toBe(onePixel);
  expect(prompt.message).toContain('notes_meeting_.txt');
  await page.screenshot({ path: 'test-results/irori-attachments-sent.png' });
  await page
    .getByRole('combobox', { name: 'エージェント', exact: true })
    .selectOption('antigravity');
  // A brain's vault agent starts in standard access; full access is the person's choice.
  await run().access('default');
  await run().choose('フルアクセス');
  await run().access('full-access');
  // In use, full access is said on the button itself (ADR 053).
  await expect(run().button).toContainText('フルアクセス');
  await page.getByLabel('エージェントへの指示').fill('access fixture');
  // Count only once the saved conversation has loaded.
  await expect(page.getByText('保存した会話を読み込んでいます…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '送信', exact: true })).toBeEnabled();
  let doneCount = await page.locator('.message.done').count();
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.done')).toHaveCount(++doneCount);
  // The conversation's history can load after the count above; wait for the run's own session.
  await expect
    .poll(
      async () =>
        (
          await page.evaluate(
            (id) => window.irori.agentConversation(id, 'antigravity'),
            space.scopeId,
          )
        ).session.access,
    )
    .toBe('full-access');
  // Another CLI is another conversation (ADR 017 D2): back on the Antigravity CLI, the log is empty,
  // and the new conversation starts in the standard access, not the last one's.
  await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption('codex');
  await page
    .getByRole('combobox', { name: 'エージェント', exact: true })
    .selectOption('antigravity');
  await run().access('default');
  await expect(page.locator('.message.done')).toHaveCount(0);
  doneCount = 0;
  await page.getByLabel('エージェントへの指示').fill('standard again');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.done')).toHaveCount(++doneCount);
  // The conversation's history can load after the count above; wait for the run's own session.
  await expect
    .poll(
      async () =>
        (
          await page.evaluate(
            (id) => window.irori.agentConversation(id, 'antigravity'),
            space.scopeId,
          )
        ).session.access,
    )
    .toBe('default');
  // Typing `/` offers the CLI's commands and skills; a choice fills the box (ADR 040).
  await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption('codex');
  const instruction = page.getByLabel('エージェントへの指示');
  await instruction.fill('/');
  const commands = page.getByRole('listbox', { name: 'コマンド' });
  await expect(commands.getByRole('option')).toHaveText([
    /\/compact/,
    /\/review/,
    /\/weekly.*スキル.*Writes the weekly review\./,
  ]);
  await page.screenshot({ path: 'test-results/irori-command-menu.png' });
  await instruction.fill('/we');
  await expect(commands.getByRole('option')).toHaveCount(1);
  await instruction.press('Enter');
  await expect(instruction).toHaveValue('/weekly ');
  await expect(commands).toHaveCount(0);
  await instruction.fill('/re');
  // What is typed after a choice replaces it; it is not added after the name.
  await expect(instruction).toHaveValue('/re');
  await expect(commands.getByRole('option')).toHaveCount(1);
  await instruction.press('Escape');
  await expect(commands).toHaveCount(0);
  await expect(instruction).toHaveValue('/re');
  await instruction.fill('');
  // The menu lists the models the installed CLI prints, and the choice reaches it.
  const fixtureLog = async () =>
    (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  const levels = () => run().menu.getByRole('group', { name: '思考量', exact: true });
  await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption('codex');
  await run().model('');
  await run().open();
  await expect(run().choice('gpt-fixture')).toHaveCount(1);
  await run().choice('gpt-other').click();
  // Under it, the thinking levels the model takes; the menu stays open for both.
  await expect(levels().getByRole('menuitemradio', { name: 'xhigh', exact: true })).toHaveCount(1);
  await run().choice('high').click();
  await run().close();
  await run().model('gpt-other');
  await run().effort('high');
  // The button names both in its own words.
  await expect(run().button).toContainText('gpt-other');
  await expect(run().button).toContainText('high');
  await page.getByLabel('エージェントへの指示').fill('model fixture');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.user').last()).toHaveText('model fixture');
  const settled = (agent: string) =>
    expect
      .poll(async () => {
        const value = await page.evaluate(
          ([id, cli]) => window.irori.agentConversation(id, cli as 'codex'),
          [space.scopeId, agent],
        );
        return !value.activeRunId && value.events.at(-1)?.type === 'done';
      })
      .toBe(true);
  await settled('codex');
  const turn = (await fixtureLog()).filter((call) => call.type === 'prompt').at(-1);
  expect(turn.model).toBe('gpt-other');
  expect(turn.effort).toBe('high');
  // The model and level are the conversation's own (ADR 059 D2): the host keeps those its
  // last run used, a new conversation starts with those last chosen for its CLI, and a
  // choice made there leaves the other conversation as it was.
  const rows = await page.evaluate((id) => window.irori.agentConversations(id), space.scopeId);
  const [chosen] = rows.flatMap((row) =>
    'model' in row && row.model === 'gpt-other' ? [row] : [],
  );
  expect(chosen?.effort).toBe('high');
  await page.getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(page.locator('.message.user')).toHaveCount(0);
  await run().model('gpt-other');
  await run().effort('high');
  await run().open();
  await run().choice('gpt-fixture').click();
  await run().choice('既定').click();
  await run().close();
  await run().model('gpt-fixture');
  await run().effort('');
  const openTabs = page.getByRole('tablist', { name: '開いている会話' });
  await openTabs.getByRole('tab', { name: chosen!.title, exact: true }).click();
  await expect(page.locator('.message.user').last()).toHaveText('model fixture');
  await run().model('gpt-other');
  await run().effort('high');
  await openTabs.getByRole('tab', { name: '新しい会話', exact: true }).click();
  await expect(page.locator('.message.user')).toHaveCount(0);
  await run().model('gpt-fixture');
  await run().effort('');
  // The Antigravity CLI lists its models, each naming its own level, so no level is offered.
  await page
    .getByRole('combobox', { name: 'エージェント', exact: true })
    .selectOption('antigravity');
  await run().access('default');
  await run().choose('フルアクセス');
  await run().open();
  await expect(levels()).toHaveCount(0);
  // A model is chosen by the name the CLI shows for it.
  await run().choice('Gemini 3.8 Flash (High)').click();
  await run().close();
  await run().model('Gemini 3.8 Flash (High)');
  await page.getByLabel('エージェントへの指示').fill('antigravity fixture');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.user').last()).toHaveText('antigravity fixture');
  await settled('antigravity');
  await expect(page.locator('.message.done').last()).toContainText('完了');
  await expect(page.locator('.conversation')).toContainText('の応答');
  const agyCall = (await fixtureLog()).filter((call) => call.kind === 'agy').at(-1);
  expect(agyCall.prompt).toContain('antigravity fixture');
  expect(agyCall.args.slice(7)).toEqual([
    '--model',
    'gemini-3.8-flash-high',
    '--dangerously-skip-permissions',
  ]);
  // Each CLI's conversations are in the vault's history; opening one shows its log.
  await page.getByRole('button', { name: '履歴', exact: true }).click();
  const history = page.getByRole('region', { name: '履歴' });
  await expect(
    history.locator('.history-row').filter({ hasText: 'Antigravity CLI' }).first(),
  ).toBeVisible();
  await history
    .locator('.history-row')
    .filter({ hasText: /^dialog/ })
    .filter({ hasText: 'Codex' })
    .getByRole('button')
    .first()
    .click();
  await expect(page.getByRole('combobox', { name: 'エージェント', exact: true })).toHaveValue(
    'codex',
  );
  await expect(page.locator('.message.user').first()).toHaveText('dialog');
  expect(errors).toEqual([]);
  await writeFile(
    'test-results/harness-ui-smoke.json',
    JSON.stringify(
      {
        evidence: 'Explicit protocol fixtures; no native model inference',
        checks: [
          'Codex/Antigravity CLI panel selection',
          'models from the CLI list in the conversation menu',
          'Antigravity CLI selection, its listed model and full access over stream-json stdin',
          'thinking level for Codex reaching its turn, absent for the Antigravity CLI',
          'native access selection and fresh session after downgrade',
          'compact assistant with optional session diagnostics and keyboard dismissal',
          'new conversation intent and cancellation preserve the composer',
          'native-shaped denial and question responses',
          'stream completion',
          'fixture mutation',
          'session status after restart',
          'per-provider reset',
          'history and queue retained across two host restarts',
          'no automatic replay, exact queued note selection and durable removal',
          'renderer reload stops native work and never restores live approval controls',
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log('Harness UI protocol fixtures pass; native model inference remains unverified.');
} catch (error) {
  await (
    await app.firstWindow()
  )
    .screenshot({ path: 'test-results/irori-harness-failure.png' })
    .catch(() => {});
  throw error;
} finally {
  await (await app.firstWindow()).evaluate(() => window.irori.cancel()).catch(() => {});
  await app.close();
  await rm(base, { recursive: true, force: true });
}
