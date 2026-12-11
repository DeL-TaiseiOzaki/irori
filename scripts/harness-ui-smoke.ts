import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm, lstat } from 'node:fs/promises';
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
const bin = path.join(base, 'bin');
await mkdir(bin);
for (const id of ['pi', 'opencode', 'hermes', 'agy'])
  await writeFile(
    path.join(bin, id),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run(${JSON.stringify(id)}));\n`,
    { mode: 0o700 },
  );
// Codex's app server, enough to list its skills for the composer's commands (ADR 040).
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 9.9.9'); process.exit(0); }
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  send({ id: m.id, result: m.method === 'skills/list'
    ? { data: [{ cwd: '', errors: [], skills: [{ name: 'weekly', description: 'Writes the weekly review.', path: '/skills/weekly/SKILL.md', enabled: true }] }] }
    : {} });
});
`,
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
  await page.getByRole('button', { name: '選択したスペースを開く' }).click();
  await page.getByRole('button', { name: 'vault agent', exact: true }).click();
  // A CLI's version is in the settings, not on the conversation (ADR 059).
  await expect(page.getByRole('button', { name: '会話と接続', exact: true })).toHaveCount(0);
  const settings = page.getByRole('button', { name: /^設定（/ });
  await settings.click();
  const sheet = page.getByRole('dialog', { name: '設定', exact: true });
  await sheet
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: '共通' })
    .click();
  // Each fixture CLI answers `--version` with its name and "fixture".
  await expect(sheet.getByText(/\d fixture$/).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(page.getByLabel('エージェントへの指示')).toBeFocused();
  // The conversation's model, thinking level and access, in one menu under the instruction box.
  // The window is replaced when irori restarts below, so the menu is looked up each time.
  const run = () => runSettings(page);
  for (const agent of ['pi', 'opencode']) {
    await page.getByLabel('エージェント', { exact: true }).selectOption(agent);
    // This pass is about native approvals, so each CLI runs in its standard access.
    await run().access('default');
    if (agent === 'pi') {
      // Pi has one access only: the menu says it and offers no other.
      await run().open();
      await expect(run().menu.getByRole('menuitemradio', { name: /承認なし/ })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await expect(run().choice('フルアクセス')).toHaveCount(0);
      await run().close();
    }
    await page.getByLabel('エージェントへの指示').fill('dialog');
    await page.getByRole('button', { name: '送信', exact: true }).click();
    if (agent === 'pi') {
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
    if (agent === 'opencode') {
      // A question offering several choices takes them as checkboxes, beside an answer of one's own.
      const question = page.getByRole('group', { name: 'エージェントからの質問' });
      await question.getByRole('checkbox', { name: 'Choice', exact: true }).click();
      await question.getByRole('checkbox', { name: 'Second', exact: true }).click();
      await expect(question.getByRole('checkbox', { name: 'Second', exact: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(question.getByRole('checkbox', { name: /^その他/ })).toBeVisible();
      await page.screenshot({ path: 'test-results/irori-question.png' });
    } else await page.getByLabel('Fixture answer', { exact: true }).fill('Choice');
    await page.getByRole('button', { name: '回答する', exact: true }).click();
    await expect(page.locator('.message.done').last()).toContainText('完了');
    if (agent === 'pi') {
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
      await expect(page.getByRole('button', { name: 'ハーネス検証 にノートを作成' })).toBeEnabled();
      await expect(page.getByRole('button', { name: '新しいフォルダ', exact: true })).toBeEnabled();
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
      await expect(settings.getByRole('status')).toContainText('実行中のため層と削除はロック');
      await expect(settings.getByRole('textbox', { name: 'Contents のフォルダ' })).toBeDisabled();
      await expect(
        settings.getByRole('button', { name: 'vault を削除', exact: true }),
      ).toBeDisabled();
      await settings.getByRole('textbox', { name: '名前' }).fill('ハーネス検証 実行中');
      await settings.getByRole('button', { name: '保存', exact: true }).click();
      await expect(settings).toHaveCount(0);
      expect(
        (await page.evaluate(() => window.irori.spaces())).find(
          (item) => item.scopeId === space.scopeId,
        )?.name,
      ).toBe('ハーネス検証 実行中');
      await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
      await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
      await settings.getByRole('textbox', { name: '名前' }).fill('ハーネス検証');
      await settings.getByRole('button', { name: '保存', exact: true }).click();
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
        await page.locator('.workspace-card').filter({ hasText: 'マイワークスペース' }).click();
        await page.getByRole('button', { name: 'vault agent', exact: true }).click();
        await page.getByLabel('エージェント', { exact: true }).selectOption('pi');
        await expect(page.getByLabel('送信待ち', { exact: true })).toContainText(
          'after cancellation',
        );
        await expect(page.locator('.message.done')).toHaveCount(3);
        await expect(page.locator('.message.user').first()).toHaveText('dialog');
        await expect(page.locator('.conversation')).toContainText('日本語');
        await expect(page.locator('.request')).toHaveCount(0);
        await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
        expect((await requests()).length).toBe(3);
        const pending = await page.evaluate(
          (id) => window.irori.agentConversation(id, 'pi'),
          space.scopeId,
        );
        expect(pending.queued[0].notePath).toBe('second.md');
        if (cycle === 1) {
          await page
            .getByLabel('送信待ち', { exact: true })
            .locator('div')
            .filter({ hasText: 'discard queued message' })
            .getByRole('button', { name: /を削除$/ })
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
      await expect(page.locator('.request')).toBeVisible();
      await page.reload();
      await page.locator('.workspace-card').filter({ hasText: 'マイワークスペース' }).click();
      await page.getByRole('button', { name: 'vault agent', exact: true }).click();
      await page.getByLabel('エージェント', { exact: true }).selectOption('pi');
      await expect(page.locator('.message.done')).toHaveCount(5);
      await expect(page.locator('.request')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
    }
  }
  expect(await readFile(path.join(root, 'note.md'), 'utf8')).toContain('Fixture OpenCode edit');
  // The person's line from earlier in the conversation is counted and the line
  // the OpenCode fixture appended is not; a line the person types and saves is.
  await page.getByRole('button', { name: 'note', exact: true }).click();
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('Fixture OpenCode edit');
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
  await page.locator('.workspace-card').filter({ hasText: 'マイワークスペース' }).click();
  // The record outlives the process that observed it, and a note with such lines
  // offers to hand them to the agent, off until the person asks.
  await page.getByRole('button', { name: 'note', exact: true }).click();
  await expect.poll(() => authorship(page)).toContain('人が書いた行 2');
  await page.getByRole('button', { name: 'vault agent', exact: true }).click();
  await expect(page.getByLabel('人の行を伝える', { exact: true })).not.toBeChecked();
  // An assistant reply is Markdown: it reaches the conversation as structure, not
  // as the characters the model wrote.
  await page.getByLabel('エージェント', { exact: true }).selectOption('pi');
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
  // A file outside every folder is the host's to refuse, in words and not as a web address.
  await pathLinks.filter({ hasText: 'outside.md' }).click();
  await expect(page.locator('.message-link-error')).toHaveText(
    '/etc/irori-outside.md が見つかりません。irori が開くのは vault とその接続先・作業フォルダ、irori agent のフォルダの中のファイルです。',
  );
  await pathLinks.filter({ hasText: 'note.md' }).first().click();
  await expect(page.locator('.ProseMirror')).toContainText('Harness fixture');
  await page.screenshot({ path: 'test-results/irori-path-links.png' });
  // Files go with an instruction, picked or pasted as an image; Pi is shown the picture.
  await page.locator('.composer input[type=file]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('attached words'),
  });
  await page.getByLabel('エージェントへの指示').evaluate((box, data) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    transfer.items.add(new File([bytes], '', { type: 'image/png' }));
    box.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, onePixel);
  await expect(page.locator('.composer-attachments .attachment')).toHaveCount(2);
  await expect(page.locator('.composer-attachments .attachment.pending')).toHaveCount(0);
  await expect(page.locator('.composer-attachments img')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/irori-attachments-composer.png' });
  // Files alone can be sent; the message says what they are for.
  const finished = await page.locator('.message.done').count();
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.done')).toHaveCount(finished + 1);
  await expect(page.locator('.composer-attachments')).toHaveCount(0);
  const sent = page.locator('.message.user').last();
  await expect(sent).toContainText('添付したファイルを見てください。');
  await expect(sent).toContainText('notes.txt');
  await expect(sent.locator('img.attachment-image')).toBeVisible();
  const prompt = (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.type === 'prompt')
    .at(-1);
  expect(prompt.images).toEqual([{ type: 'image', data: onePixel, mimeType: 'image/png' }]);
  expect(prompt.message).toContain('notes.txt');
  await page.screenshot({ path: 'test-results/irori-attachments-sent.png' });
  await page.getByLabel('エージェント', { exact: true }).selectOption('opencode');
  // A brain's vault agent starts in standard access; full access is the person's choice.
  await run().access('default');
  await run().choose('フルアクセス');
  await run().access('full-access');
  // In use, full access is said on the button itself (ADR 053).
  await expect(run().button).toContainText('フルアクセス');
  await page.getByLabel('エージェントへの指示').fill('access fixture');
  // Count only once OpenCode's saved conversation has loaded.
  await expect(page.getByText('保存した会話を読み込んでいます…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '送信', exact: true })).toBeEnabled();
  let doneCount = await page.locator('.message.done').count();
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.done')).toHaveCount(++doneCount);
  // The conversation's history can load after the count above; wait for the run's own session.
  await expect
    .poll(
      async () =>
        (await page.evaluate((id) => window.irori.agentConversation(id, 'opencode'), space.scopeId))
          .session.access,
    )
    .toBe('full-access');
  // Another CLI is another conversation (ADR 017 D2): back on OpenCode, the log is empty,
  // and the new conversation starts in the standard access, not the last one's.
  await page.getByLabel('エージェント', { exact: true }).selectOption('pi');
  await page.getByLabel('エージェント', { exact: true }).selectOption('opencode');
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
        (await page.evaluate((id) => window.irori.agentConversation(id, 'opencode'), space.scopeId))
          .session.access,
    )
    .toBe('default');
  // Typing `/` offers the CLI's commands and skills; a choice fills the box (ADR 040).
  await page.getByLabel('エージェント', { exact: true }).selectOption('codex');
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
  await page.getByLabel('エージェント', { exact: true }).selectOption('pi');
  await run().model('');
  await run().open();
  await expect(run().choice('openai/gpt-fixture')).toHaveCount(1);
  await run().choice('anthropic/claude-fixture').click();
  // Under it, the thinking level Pi takes for every model; the menu stays open for both.
  await expect(levels().getByRole('menuitemradio', { name: 'xhigh', exact: true })).toHaveCount(1);
  await run().choice('high').click();
  await run().close();
  await run().model('anthropic/claude-fixture');
  await run().effort('high');
  // The button names both in its own words.
  await expect(run().button).toContainText('anthropic/claude-fixture');
  await expect(run().button).toContainText('high');
  await page.getByLabel('エージェントへの指示').fill('model fixture');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.user').last()).toHaveText('model fixture');
  const settled = (agent: string) =>
    expect
      .poll(async () => {
        const value = await page.evaluate(
          ([id, cli]) => window.irori.agentConversation(id, cli as 'pi'),
          [space.scopeId, agent],
        );
        return !value.activeRunId && value.events.at(-1)?.type === 'done';
      })
      .toBe(true);
  await settled('pi');
  expect(
    (await fixtureLog())
      .filter((call) => call.type === 'launch')
      .at(-1)
      .args.slice(2, 6),
  ).toEqual(['--provider', 'anthropic', '--model', 'claude-fixture']);
  expect(
    (await fixtureLog()).filter((call) => call.type === 'set_thinking_level').at(-1)?.level,
  ).toBe('high');
  // The model and level are the conversation's own (ADR 059 D2): the host keeps those its
  // last run used, a new conversation starts with those last chosen for its CLI, and a
  // choice made there leaves the other conversation as it was.
  const rows = await page.evaluate((id) => window.irori.agentConversations(id), space.scopeId);
  const [chosen] = rows.flatMap((row) =>
    'model' in row && row.model === 'anthropic/claude-fixture' ? [row] : [],
  );
  expect(chosen?.effort).toBe('high');
  await page.getByRole('button', { name: '新しい会話', exact: true }).click();
  await expect(page.locator('.message.user')).toHaveCount(0);
  await run().model('anthropic/claude-fixture');
  await run().effort('high');
  await run().open();
  await run().choice('openai/gpt-fixture').click();
  await run().choice('既定').click();
  await run().close();
  await run().model('openai/gpt-fixture');
  await run().effort('');
  const openTabs = page.getByRole('tablist', { name: '開いている会話' });
  await openTabs.getByRole('tab', { name: chosen!.title, exact: true }).click();
  await expect(page.locator('.message.user').last()).toHaveText('model fixture');
  await run().model('anthropic/claude-fixture');
  await run().effort('high');
  await openTabs.getByRole('tab', { name: '新しい会話', exact: true }).click();
  await expect(page.locator('.message.user')).toHaveCount(0);
  await run().model('openai/gpt-fixture');
  await run().effort('');
  // Hermes Agent lists no models: a name is typed in. It starts in standard access.
  await page.getByLabel('エージェント', { exact: true }).selectOption('hermes');
  await run().access('default');
  await run().choose('フルアクセス');
  await run().model('');
  // It takes no thinking level, so none is offered.
  await run().open();
  await expect(levels()).toHaveCount(0);
  await run().menu.getByRole('menuitem', { name: 'その他…', exact: true }).click();
  await page.getByLabel('モデル名', { exact: true }).fill('vendor/model-x');
  await page.getByLabel('モデル名', { exact: true }).press('Enter');
  await run().model('vendor/model-x');
  await page.getByLabel('エージェントへの指示').fill('hermes fixture');
  await page.getByRole('button', { name: '送信', exact: true }).click();
  await expect(page.locator('.message.user').last()).toHaveText('hermes fixture');
  await settled('hermes');
  await expect(page.locator('.message.done').last()).toContainText('完了');
  await expect(page.locator('.conversation')).toContainText('の応答');
  const hermesCall = (await fixtureLog()).filter((call) => call.kind === 'hermes').at(-1);
  expect(hermesCall.prompt).toContain('hermes fixture');
  expect(hermesCall.args.slice(5)).toEqual(['-m', 'vendor/model-x', '--yolo']);
  expect(
    (await page.evaluate((id) => window.irori.agentConversation(id, 'hermes'), space.scopeId))
      .session.state,
  ).toBe('saved');
  // The Antigravity CLI lists its models, each naming its own level, so no level is offered.
  await page.getByLabel('エージェント', { exact: true }).selectOption('antigravity');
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
  await expect(history.locator('.history-row').filter({ hasText: 'Hermes Agent' })).toHaveCount(1);
  await history
    .locator('.history-row')
    .filter({ hasText: /^dialog/ })
    .filter({ hasText: 'Pi' })
    .getByRole('button')
    .first()
    .click();
  await expect(page.getByLabel('エージェント', { exact: true })).toHaveValue('pi');
  await expect(page.locator('.message.user').first()).toHaveText('dialog');
  expect(errors).toEqual([]);
  await writeFile(
    'test-results/harness-ui-smoke.json',
    JSON.stringify(
      {
        evidence: 'Explicit protocol fixtures; no native model inference',
        checks: [
          'Pi/OpenCode panel selection',
          'models from the CLI list in the conversation menu, and a typed Hermes model with its full access',
          'Antigravity CLI selection, its listed model and full access over stream-json stdin',
          'thinking level for Pi reaching set_thinking_level, absent for Hermes',
          'native access selection, unsupported Pi modes hidden, and fresh session after downgrade',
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
