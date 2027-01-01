import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { processTree } from './process-metrics';
import { FileService } from '../src/host/files';
import { sessionKey } from '../src/agents/sessions';
import { SettingsService } from '../src/host/settings';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';
const base = await mkdtemp(path.join(tmpdir(), 'irori UI 日本語 '));
const kb = path.join(base, 'KB folder');
await mkdir(kb);
const input =
  '# 顧客インタビュー\n\n最初の成功体験を、もっと早く。\n\n- 最初の設定は少なく。\n- 具体例を見せる。\n\n| 観点 | 学び |\n| --- | --- |\n| 体験 | 小さく始める |\n';
await writeFile(path.join(kb, '日本語 note.md'), input);
const opaque =
  '\ufeff---\r\n# Keep this comment\r\nunknown: yes\r\n---\r\n# 互換ノート\r\n\r\n![[埋め込み]]\r\n';
await writeFile(path.join(kb, '互換.md'), opaque);
await writeFile(
  path.join(kb, 'CLAUDE.md'),
  'Only edit the note selected by the user in this disposable fixture KB. Do not access files outside it.\n',
);
await writeFile(
  path.join(kb, 'AGENTS.md'),
  'Only edit the note selected by the user in this disposable fixture KB. Do not access files outside it.\n',
);
// This suite exercises the vault agent, which is off until turned on (ADR 021), reads
// the interface in Japanese, which a new device no longer starts in (ADR 011), and adds
// its first vault from the start screen rather than the first-run guide (ADR 080).
await mkdir(path.join(base, 'device'), { recursive: true });
await new SettingsService(path.join(base, 'device')).save({
  vaultAgent: true,
  language: 'ja',
  setupDone: true,
});
const launchStart = Date.now();
const env: Record<string, string> = Object.fromEntries(
  Object.entries({ ...process.env, IRORI_DATA_DIR: path.join(base, 'device') }).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  ),
);
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
  timeout: 30000,
});
const errors: string[] = [];
// Measured before the restart and checked after it.
let chosenWidth = 0;
let peak: Awaited<ReturnType<typeof processTree>>;
let samples = 0;
let sampling = false;
const sampler = setInterval(() => {
  if (sampling) return;
  sampling = true;
  void processTree(app.process().pid!)
    .then((sample) => {
      samples++;
      if (sample && (!peak || sample.totalRssKiB > peak.totalRssKiB)) peak = sample;
    })
    .finally(() => {
      sampling = false;
    });
}, 500);
const page = await firstWindow(app);
page.on('pageerror', (error) => errors.push(String(error)));
// Display choices live in the rail's settings, which stay open for several choices;
// the side lists their parts, and a part shows when it is chosen.
async function openSettings(part: string) {
  await page.getByRole('button', { name: /^設定（/ }).click();
  await page
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: part, exact: true })
    .click();
}
async function choose(theme: string) {
  await openSettings('言語とテーマ');
  await page.getByRole('radio', { name: theme, exact: true }).check();
  await page.keyboard.press('Escape');
  // Measure resolved colours, including color-mix and translucent thumbs, on
  // the surfaces where they are used. The stage can differ from the chrome.
  const ratios = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const thumb = getComputedStyle(document.body, '::-webkit-scrollbar-thumb').backgroundColor;
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const pairs = [
      ['--field', '--tx-3', 4.5],
      ['--raised-2', '--tx-3', 4.5],
      ['--stage-3', '--ink-3', 4.5],
      ['--bg', '--attn', 3],
      ['--bg', 'scrollbar', 3],
    ] as const;
    return pairs.map(([surface, role, minimum]) => {
      const [bg, fg] = [surface, role].map((key) => {
        ctx.fillStyle = key === 'scrollbar' ? thumb : root.getPropertyValue(key).trim();
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      });
      return {
        surface,
        role,
        minimum,
        ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
      };
    });
  });
  for (const { surface, role, minimum, ratio } of ratios)
    expect(ratio, theme + ' ' + role + ' on ' + surface).toBeGreaterThanOrEqual(minimum);
}
try {
  await expect(page.getByRole('heading', { name: 'ワークスペースを選択' })).toBeVisible();
  await expect
    .poll(() =>
      page.locator('.brand-icon').evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    // The renderer carries a 256px mark; the full-resolution file stays for the
    // window, the dock and the installers.
    .toBe(256);
  const startupMs = Date.now() - launchStart;
  // A first launch has no vault to combine: nothing offers to make an empty workspace.
  await expect(page.getByRole('button', { name: 'ワークスペースを作成', exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/obsidian-startup.png', fullPage: true });
  await page.getByRole('button', { name: 'KBフォルダを開く' }).click();
  const registration = page.getByRole('dialog', { name: 'vault を追加' });
  await expect(registration).toBeVisible();
  await expect.poll(() => registration.evaluate((element) => element.matches(':modal'))).toBe(true);
  await expect(registration.getByLabel('KBフォルダ', { exact: true })).toBeFocused();
  // Astryx's segmented control is a radio group: one tab stop, and the arrow keys
  // move both the focus and the choice.
  const folderMode = registration.getByRole('radio', { name: '既存のフォルダ', exact: true });
  const cloneMode = registration.getByRole('radio', { name: 'GitHub から取得', exact: true });
  // Without a folder the button says so under the field, which keeps the focus.
  const kbField = registration.getByLabel('KBフォルダ', { exact: true });
  await registration.getByRole('button', { name: '登録して開く' }).click();
  await expect(kbField).toHaveAttribute('aria-invalid', 'true');
  await expect(kbField).toHaveAccessibleDescription('フォルダを選択してください。');
  await expect(kbField).toBeFocused();
  // Entered from the keyboard, the control shows no hint of its own over what is below it.
  await page.keyboard.press('Shift+Tab');
  await expect(folderMode).toBeFocused();
  await expect(page.locator('[popover]:popover-open')).toHaveCount(0);
  await expect(folderMode).toHaveAttribute('tabindex', '0');
  await expect(folderMode).toBeChecked();
  await page.keyboard.press('ArrowRight');
  await expect(cloneMode).toBeFocused();
  await expect(cloneMode).toBeChecked();
  await expect(registration.getByLabel('GitHub リポジトリ URL')).toBeVisible();
  // The OS setting takes effect while the dialog is already mounted.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(registration.locator('button[type="submit"]')).toHaveCSS(
    'transition-duration',
    '0s',
  );
  await page.keyboard.press('ArrowLeft');
  await expect(folderMode).toBeChecked();
  await expect(registration.getByLabel('KBフォルダ', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/obsidian-registration.png', fullPage: true });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    await expect
      .poll(() => registration.evaluate((element) => element.contains(document.activeElement)))
      .toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(registration).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'KBフォルダを開く' })).toBeFocused();
  await page.getByRole('button', { name: 'KBフォルダを開く' }).click();
  await page.getByLabel('KBフォルダ', { exact: true }).fill(kb);
  await page.getByLabel('vault の名前', { exact: true }).fill('プロダクト');
  // A new vault has all three layers unless chosen otherwise, and no category is asked (ADR 072).
  const layerChoice = page.getByRole('group', { name: 'この vault が持つ層' });
  await expect(layerChoice.getByRole('checkbox', { name: 'Knowledge' })).toBeChecked();
  // The Hearth registration form is on paper even though the start screen is dark.
  const paperInk = await registration.evaluate((el) => getComputedStyle(el).color);
  await expect(layerChoice.locator('.layer-kind')).toHaveCSS('color', paperInk);
  await expect(layerChoice.locator('.layer-icon.Knowledge_Base')).toHaveCSS('color', paperInk);
  await expect(layerChoice.getByRole('checkbox', { name: 'Contents' })).toBeChecked();
  await expect(page.getByText('分類', { exact: true })).toHaveCount(0);
  const register = registration.getByRole('button', { name: '登録して開く' });
  // On the dialog's paper the primary is ink, as Astryx's primary is on any paper.
  const luminance = (colour: string) => {
    const [r, g, b] = colour
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map((value) => {
        const c = Number(value) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [fill, paper] = await Promise.all(
    [register, registration].map(async (part) =>
      luminance(await part.evaluate((element) => getComputedStyle(element).backgroundColor)),
    ),
  );
  expect(
    (Math.max(fill, paper) + 0.05) / (Math.min(fill, paper) + 0.05),
    'the primary against the dialog',
  ).toBeGreaterThan(3);
  await register.click();
  // The button keeps its word: the vault opens at once, in a workspace of its name.
  await expect(page.getByRole('button', { name: '新規作成', exact: true })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'ワークスペース' }).getByText('プロダクト'),
  ).toBeVisible();
  await page.screenshot({ path: 'test-results/obsidian-workspace-hearth.png', fullPage: true });
  await choose('ダーク');
  await page.screenshot({
    path: 'test-results/obsidian-workspace-dark.png',
    fullPage: true,
    animations: 'disabled',
  });
  await choose('ライト');
  await page.screenshot({ path: 'test-results/obsidian-workspace-light.png', fullPage: true });
  await page.getByRole('button', { name: '日本語 note', exact: true }).click();
  await expect(page.locator('.ProseMirror')).toContainText('顧客インタビュー');
  await expect(page.locator('.ProseMirror table.children')).toBeVisible();
  // The reader's own light/dark choice, applied at once and kept for next launch.
  const dark = () => page.evaluate(() => document.documentElement.dataset.theme === 'dark');
  await expect.poll(dark).toBe(false);
  await choose('ダーク');
  await expect.poll(dark).toBe(true);
  // The rendered note typeface changes without replacing the editor and is
  // kept in the same device record as the theme and pane sizes.
  await openSettings('ノートの表示');
  for (const name of ['システム', '丸ゴシック', '教科書体'])
    await expect(page.getByRole('radio', { name, exact: true })).toBeAttached();
  await page.screenshot({ path: 'test-results/irori-settings.png', fullPage: true });
  await page.getByRole('radio', { name: '教科書体', exact: true }).check();
  const settingsFilter = page.getByRole('searchbox', { name: '設定を検索' });
  await settingsFilter.fill('python');
  await expect(page.getByRole('heading', { name: 'ルーティン', exact: true })).toBeVisible();
  await settingsFilter.fill('');
  // Cmd/Ctrl+, toggles preferences open and closed.
  await page.keyboard.press('ControlOrMeta+,');
  await expect(page.getByRole('dialog', { name: '設定' })).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+,');
  await expect(page.getByRole('dialog', { name: '設定' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.markdownFont))
    .toBe('textbook');
  await expect
    .poll(() =>
      page.locator('.ProseMirror').evaluate((element) => getComputedStyle(element).fontFamily),
    )
    .toContain('UD Digi Kyokasho N-R');
  await choose('システムに合わせる');
  await expect.poll(dark).toBe(false);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
    .toBe('hearth');
  await choose('ダーク');
  await expect.poll(dark).toBe(true);
  // Pane sizes are the reader's too, and the device record keeps both.
  const paneWidth = () =>
    page.locator('.brain-pane').evaluate((element) => element.getBoundingClientRect().width);
  const startWidth = await paneWidth();
  const handle = page.getByRole('separator', { name: 'vault パネルの幅', exact: true });
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 90, grip.y + grip.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(paneWidth).toBeGreaterThan(startWidth + 40);
  chosenWidth = await paneWidth();
  // Opening a rich document is not itself an edit.
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  if ((await readFile(path.join(kb, '日本語 note.md'), 'utf8')) !== input)
    throw Error('No-op changed Markdown bytes');
  await page.locator('.ProseMirror').evaluate((element) => {
    element.dataset.lifecycle = 'original';
  });
  await page.locator('.ProseMirror p').first().click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('リッチ編集を保存します。');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  if (
    !(await readFile(path.join(kb, '日本語 note.md'), 'utf8')).includes('リッチ編集を保存します。')
  )
    throw Error('Rich edit was not saved');
  await expect(page.locator('.ProseMirror')).toHaveAttribute('data-lifecycle', 'original');
  await expect(page.getByRole('button', { name: 'ソース', exact: true })).toHaveCount(0);
  const editor = page.locator('.ProseMirror');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nUIで編集しました。\n');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  // ProseMirror groups adjacent edits within its default 500 ms newGroupDelay.
  // Separate setup typing from the edit under test; saving does not close history.
  // Keep the following edit/save/undo immediate to catch the 200 ms listener race.
  await page.waitForTimeout(600);
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('保存後も入力を続けます。');
  const selection = () =>
    editor.evaluate((element) => {
      const selected = window.getSelection();
      return {
        focused: element === document.activeElement,
        text: selected?.anchorNode?.textContent,
        offset: selected?.anchorOffset,
      };
    });
  const beforeSave = await selection();
  expect(beforeSave.focused).toBe(true);
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  expect(await selection()).toEqual(beforeSave);
  await expect(editor).toHaveAttribute('data-lifecycle', 'original');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('保存後も入力を続けます。');
  await expect(editor).toContainText('UIで編集しました。');
  await expect
    .poll(async () =>
      (await readFile(path.join(kb, '日本語 note.md'), 'utf8')).includes(
        '保存後も入力を続けます。',
      ),
    )
    .toBe(false);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(editor).toContainText('保存後も入力を続けます。');
  await expect
    .poll(async () =>
      (await readFile(path.join(kb, '日本語 note.md'), 'utf8')).includes(
        '保存後も入力を続けます。',
      ),
    )
    .toBe(true);
  await page.keyboard.insertText('自動保存後も編集できます。');
  await expect
    .poll(async () =>
      (await readFile(path.join(kb, '日本語 note.md'), 'utf8')).includes(
        '自動保存後も編集できます。',
      ),
    )
    .toBe(true);
  await expect(editor).toHaveAttribute('data-lifecycle', 'original');
  await writeFile(path.join(kb, '日本語 note.md'), input + '\n外部の変更を反映しました。\n');
  await expect(page.locator('.document-editor')).toContainText('外部の変更を反映しました。');
  // It came into the editor that is there, which still has the focus.
  await expect(editor).toHaveAttribute('data-lifecycle', 'original');
  await expect(editor).toBeFocused();
  // On the line the agent rewrites, so the two cannot be joined.
  await editor.getByText('外部の変更を反映しました。', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('保持する下書き');
  await writeFile(path.join(kb, '日本語 note.md'), input + '\nエージェントの別の変更。\n');
  await expect(page.getByText('外部でノートが変更されました。')).toBeVisible();
  // Each side shows only its own lines, read from the version the edit started from: the
  // agent's line is the disk's own addition, not a line the edit removed.
  const conflict = page.locator('.conflict');
  const line = (side: '.added' | '.removed', text: string) =>
    conflict.locator(side, { hasText: text });
  await expect(line('.added', '保持する下書き')).toHaveCount(1);
  await expect(line('.added', 'エージェントの別の変更。')).toHaveCount(1);
  await expect(line('.removed', 'エージェントの別の変更。')).toHaveCount(0);
  const useDisk = conflict.getByRole('button', { name: 'ディスク版を使う', exact: true });
  await useDisk.click();
  // The edit the disk version replaced waits until the person takes it or throws it away:
  // what is typed and saved next leaves it there, and so do another note and back.
  const restore = page.getByRole('button', { name: '下書きを復元', exact: true });
  const onDisk = () => readFile(path.join(kb, '日本語 note.md'), 'utf8');
  await expect(conflict).toHaveCount(0);
  await expect(editor).toContainText('エージェントの別の変更。');
  await expect(editor).toBeFocused();
  await editor.getByText('エージェントの別の変更。', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('続けて書く。');
  await expect.poll(onDisk).toBe(`${input}\nエージェントの別の変更。続けて書く。\n`);
  await expect(restore).toBeVisible();
  await page.getByRole('button', { name: '互換', exact: true }).click();
  await expect(restore).toHaveCount(0);
  await page.getByRole('button', { name: '日本語 note', exact: true }).click();
  // Restored, it is settled with the version on disk; the hint is not offered meanwhile.
  await restore.click();
  await expect(line('.added', '保持する下書き')).toHaveCount(1);
  await expect(line('.removed', 'エージェントの別の変更。続けて書く。')).toHaveCount(1);
  await expect(restore).toHaveCount(0);
  await useDisk.click();
  await expect(editor).toContainText('続けて書く。');
  await page.getByRole('button', { name: '下書きを破棄', exact: true }).click();
  await expect(restore).toHaveCount(0);
  // An edit already undone when the disk version is chosen leaves nothing to restore.
  await editor.getByText('エージェントの別の変更。続けて書く。', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('取り消す文。');
  await writeFile(path.join(kb, '日本語 note.md'), input + '\nエージェントの三つめの変更。\n');
  await expect(conflict).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('取り消す文。');
  await useDisk.click();
  await expect(editor).toContainText('エージェントの三つめの変更。');
  await expect(restore).toHaveCount(0);
  await page.getByRole('button', { name: '互換', exact: true }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('互換編集');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  const compatible = await readFile(path.join(kb, '互換.md'), 'utf8');
  if (
    !compatible.startsWith('\ufeff---\r\n# Keep this comment\r\nunknown: yes\r\n---') ||
    !compatible.includes('![[埋め込み]]') ||
    !compatible.includes('互換編集') ||
    /(?<!\r)\n/.test(compatible)
  )
    throw Error('Document edit lost BOM, CRLF or opaque Markdown');
  await page.getByRole('button', { name: '日本語 note', exact: true }).click();
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  const clipboardPng = await app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }) => {
    const png = nativeImage
      .createFromBitmap(Buffer.from([0x22, 0x66, 0xcc, 0xff]), {
        width: 1,
        height: 1,
      })
      .toPNG();
    await clipboard.write([
      new ClipboardItem({
        'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }),
      }),
    ]);
    const item = (await clipboard.read())[0];
    const image = (await item.getType('image/png')) as Blob;
    return Buffer.from(await image.arrayBuffer()).toString('base64');
  });
  await page.locator('.ProseMirror').evaluate((element) => {
    element.addEventListener(
      'paste',
      (event) => {
        element.setAttribute('data-native-paste', String(event.isTrusted));
      },
      { once: true },
    );
  });
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.locator('.ProseMirror')).toHaveAttribute('data-native-paste', 'true');
  await expect
    .poll(() =>
      page
        .locator('.ProseMirror img')
        .evaluateAll((images) =>
          images.some((img) => (img as HTMLImageElement).naturalWidth === 1),
        ),
    )
    .toBe(true);
  await expect
    .poll(async () =>
      (await readFile(path.join(kb, '日本語 note.md'), 'utf8')).includes('_assets/image-'),
    )
    .toBe(true);
  const imageMarkdown = await readFile(path.join(kb, '日本語 note.md'), 'utf8');
  expect(imageMarkdown).not.toMatch(/blob:|data:image/);
  const imageRelative = imageMarkdown.match(/_assets\/image-[a-f0-9]+\.png/)![0];
  expect(await readFile(path.join(kb, imageRelative))).toEqual(Buffer.from(clipboardPng, 'base64'));
  await page.getByRole('button', { name: '互換', exact: true }).click();
  await page.getByRole('button', { name: '日本語 note', exact: true }).click();
  await expect
    .poll(() =>
      page
        .locator('.ProseMirror img')
        .evaluateAll((images) =>
          images.some((img) => (img as HTMLImageElement).naturalWidth === 1),
        ),
    )
    .toBe(true);
  await expect(page.locator('.literal-block').filter({ hasText: '<br' })).toHaveCount(0);
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  const realResults: unknown[] = [];
  if (process.env.IRORI_UI_REAL_AGENTS === '1') {
    for (const agent of ['codex', 'claude']) {
      await page.getByRole('combobox', { name: 'エージェント', exact: true }).selectOption(agent);
      const marker = `UI_${agent.toUpperCase()}_VERIFIED`;
      await page
        .getByLabel('エージェントへの指示')
        .fill(
          `Read the selected note and append exactly one paragraph: ${marker}. Use your native tools; shell reads and apply_patch are allowed. Only change this note. Preserve all existing Japanese text. Then report completion.`,
        );
      await page.getByRole('button', { name: '送信' }).click();
      if (agent === 'claude') {
        await page.locator('.ProseMirror').click();
        await page.keyboard.press('ControlOrMeta+End');
        await page.keyboard.insertText('\n実行中の下書き\n');
      }
      const deadline = Date.now() + 150000;
      let completed = false;
      while (Date.now() < deadline) {
        const permits = page.getByRole('button', { name: '今回のみ許可', exact: true });
        if (await permits.count()) {
          const request = page.locator('.request').filter({ has: permits.first() });
          const details = (await request.locator('pre').textContent()) ?? '';
          const safe =
            details.includes('日本語 note.md') && !/curl|wget|https?:|rm -|sudo/.test(details);
          await request
            .getByRole('button', { name: safe ? '今回のみ許可' : '拒否', exact: true })
            .click();
        }
        if (await page.getByRole('button', { name: '送信' }).isVisible()) {
          completed = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (!completed) {
        await page.getByRole('button', { name: '停止', exact: true }).click();
        throw Error(`${agent} UI run timed out`);
      }
      if (agent === 'claude') {
        await expect(conflict).toContainText(marker);
        await expect(conflict).toContainText('実行中の下書き');
        await conflict.getByRole('button', { name: 'ディスク版を使う', exact: true }).click();
      }
      await expect(page.locator('.document-editor')).toContainText(marker);
      const bytes = await readFile(path.join(kb, '日本語 note.md'), 'utf8');
      if (!bytes.includes(marker)) throw Error(`${agent} did not mutate the note`);
      realResults.push({
        agent,
        modified: true,
        editorReflected: true,
        dirtyAgentConflict: agent === 'claude',
      });
    }
  }
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-desktop.png', fullPage: true });
  const metrics = await app.evaluate(({ app }) =>
    app.getAppMetrics().map((m) => ({ type: m.type, pid: m.pid, memory: m.memory, cpu: m.cpu })),
  );
  const report = {
    fixture: base,
    startupMs,
    realResults,
    errors,
    metrics,
    processTreePeak: peak,
    processTreeSamples: samples,
    checks: [
      'folder registration',
      'dialog controls: keyboard switching, selected-value retention, native initial focus, disabled submit, an ink primary on paper, live reduced motion and light/dark themes',
      'rich Markdown table',
      'rich Japanese edit/save',
      'no-op bytes',
      'repeated document save retaining focus, selection, undo/redo and editing after autosave',
      'native clipboard image paste, automatic save, relative bytes and reopen',
      'edited BOM/CRLF/frontmatter preservation',
      'clean external refresh',
      'dirty conflict',
      'an edit set aside waiting through typing, saving and another note until restored or discarded',
    ],
    rootTestSandboxDisabled: process.platform === 'linux' && process.getuid?.() === 0,
  };
  await writeFile(
    process.env.IRORI_UI_REAL_AGENTS === '1'
      ? 'test-results/ui-smoke-real.json'
      : 'test-results/ui-smoke.json',
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
  expect(errors).toEqual([]);
} finally {
  clearInterval(sampler);
  await quit(app);
}

if (process.env.IRORI_UI_REAL_AGENTS !== '1') {
  // Seeded records from before ADR 017 exercise the migration, the history list and
  // deletion across process restarts. They do not represent a native provider resume.
  const files = new FileService(env.IRORI_DATA_DIR);
  await files.init();
  const space = files.list()[0];
  await rm(path.join(files.dataDir, 'conversations-migrated.json'), { force: true });
  for (const agent of ['codex', 'claude'] as const) {
    const binding = { scopeId: space.scopeId, root: space.root, agent };
    await mkdir(path.join(files.dataDir, 'agent-sessions'), { recursive: true });
    await writeFile(
      path.join(files.dataDir, 'agent-sessions', `${sessionKey(binding)}.json`),
      JSON.stringify({
        schemaVersion: 1,
        ...binding,
        handle: `fixture-${agent}-handle`,
        access: 'full-access',
        updatedAt: new Date().toISOString(),
      }),
    );
  }
  for (const cycle of [1, 2]) {
    const restarted = await electron.launch({
      args: [
        ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
        '.',
      ],
      env,
      timeout: 30000,
    });
    try {
      const window = await firstWindow(restarted);
      window.on('pageerror', (error) => errors.push(String(error)));
      // The chosen theme and pane width survive the restart, before a workspace
      // is opened: the renderer's own storage does not persist on a file URL.
      await expect
        .poll(() => window.evaluate(() => document.documentElement.dataset.theme === 'dark'))
        .toBe(true);
      await expect
        .poll(() => window.evaluate(() => document.documentElement.dataset.markdownFont))
        .toBe('textbook');
      await window.locator('.workspace-card').filter({ hasText: 'プロダクト' }).click();
      await expect
        .poll(() =>
          window
            .locator('.brain-pane')
            .evaluate((element) => element.getBoundingClientRect().width),
        )
        .toBeGreaterThan(chosenWidth - 12);
      await window.getByRole('button', { name: 'エージェント', exact: true }).click();
      await window.getByRole('button', { name: '履歴', exact: true }).click();
      const history = window.getByRole('region', { name: '履歴' });
      const earlier = history.locator('.history-row').filter({ hasText: '以前の会話' });
      if (cycle === 1) {
        await expect(earlier).toHaveCount(2);
        await expect(earlier.filter({ hasText: 'Claude Code' })).toHaveCount(1);
        await history.getByRole('button', { name: '以前の会話 の操作' }).last().click();
        await window.getByRole('menuitem', { name: '削除' }).click();
        await history.getByRole('button', { name: '削除する', exact: true }).click();
      }
      // Deleted in the first run, it stays deleted; the migration does not run twice.
      await expect(earlier).toHaveCount(1);
      if (cycle === 2) await window.screenshot({ path: 'test-results/irori-session-recovery.png' });
      expect(errors).toEqual([]);
    } finally {
      await quit(restarted);
    }
  }
  const report = {
    nativeProviderResume: 'not exercised',
    checks: [
      'saved handles migrated into conversations on restart',
      'conversation deleted through the history list',
      'deletion persists through a second restart without migrating again',
      'the other conversation retained',
    ],
    errors,
  };
  await writeFile('test-results/ui-sessions.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
