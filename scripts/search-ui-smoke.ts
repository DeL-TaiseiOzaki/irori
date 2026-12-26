import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import type { KnowledgeSearch } from '../src/domain/search';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// Disposable local KBs exercise the actual renderer/HostAPI/filesystem path.
// No provider/model or external cloud process is started.
const base = await mkdtemp(path.join(tmpdir(), 'irori search UI '));
const root = path.join(base, 'Notes');
const otherRoot = path.join(base, 'Reference');
await mkdir(root);
await mkdir(otherRoot);
const files = new FileService(path.join(base, 'device'));
await files.init();
const space = await files.register(root, '検索対象KB', 'personal');
const other = await files.register(otherRoot, '参照KB', 'team');
for (const directory of ['notes', 'schema', 'contents', 'nested'])
  await mkdir(path.join(root, directory));
await files.register(path.join(root, 'nested'), '独立した子KB', 'team');
await writeFile(
  path.join(root, 'notes/body.md'),
  '# A quiet note\n\nORBITAL insight lives in the body.\nLiteral a.*b example.\n',
);
await writeFile(path.join(root, 'editing.md'), '# Editing\n');
// Enough wide rows to overflow the palette vertically and exercise clipping on both lines,
// also in the narrower boxes a machine without Japanese fonts draws.
const wide = path.join(root, 'notes', '長いフォルダ名'.repeat(11));
await mkdir(wide);
for (let i = 0; i < 30; i++)
  await writeFile(
    path.join(wide, '長い名前'.repeat(18) + i + '.md'),
    ('今日の会議では' + '議題'.repeat(60) + '\n').repeat(5),
  );
await writeFile(path.join(root, 'unicode.md'), 'ÉCLAIR and éclair\naſb asb\nİstanbul\n');
await writeFile(
  path.join(root, 'navigation.md'),
  '# Navigation\n\nWaypoint first\n\nWaypoint second\n\n**ambig**uous [other](ambiguous)\n',
);
// A hit in a list item far down the page: each item, a frame after it is drawn, puts
// back the selection the editor had then.
await writeFile(
  path.join(root, 'list.md'),
  `# List\n\n${Array.from({ length: 60 }, (_, index) => `- 項目 ${index + 1}\n`).join('')}- 深い所の LISTMARK\n`,
);
await writeFile(
  path.join(root, 'wrapped.md'),
  `# Wrapped\n\n${Array.from({ length: 30 }, (_, index) => `Line ${index + 1}.\n\n`).join('')}> The first FOLDMARK word,\n> and the second FOLDMARK one.\n\n- An item that goes on\n  to its own FOLDMARK word.\n\nBefore it.\n\n\`\`\`mermaid\ngraph TD; A-->FOLDMARK\n\`\`\`\n\n${Array.from({ length: 30 }, (_, index) => `After ${index + 1}.\n\n`).join('')}`,
);
await writeFile(path.join(root, 'line-endings.txt'), 'First\r\n\r\nCRLFMatch\r\n');
await writeFile(path.join(root, 'cr-line-endings.txt'), 'First\r\rCRMatch\r');
await writeFile(path.join(root, 'orbital-filename.md'), '# Filename only\n');
for (const name of [
  'AGENTS.md',
  'schema/policy.md',
  'contents/raw.md',
  '.hidden.md',
  'nested/child.md',
])
  await writeFile(path.join(root, name), 'ORBITAL excluded content\n');
await writeFile(path.join(otherRoot, 'reference.md'), '# Reference\n\nORBITAL in another KB.\n');

await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
const errors: string[] = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /検索対象KB/ }).check();
  await page.getByRole('checkbox', { name: /参照KB/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  await page.getByRole('button', { name: 'editing', exact: true }).click();
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('Editing');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nAutosaveSearchToken\n');
  const launcher = page.getByRole('button', { name: /^検索（/ });
  await expect(page.getByRole('button', { name: /^検索(?:（|$)/ })).toHaveCount(1);
  await launcher.click();
  const panel = page.getByRole('dialog', { name: 'KB内を検索', exact: true });
  const query = panel.getByRole('combobox', { name: '本文を検索', exact: true });
  // The brain to search is one chip each; the brain on show is chosen first.
  const scope = (name: string) => panel.getByRole('radio', { name, exact: true });
  const submit = panel.getByRole('button', { name: '検索', exact: true });
  const results = panel.getByRole('region', { name: '本文の検索結果', exact: true });
  await expect(query).toBeFocused();
  // One radio per brain plus the "all brains" chip; the active KB is chosen first.
  await expect(panel.getByRole('radio')).toHaveCount(3);
  await expect(scope('検索対象KB')).toBeChecked();
  await query.fill('AutosaveSearchToken');
  await query.press('Enter');
  await expect(results.locator('li')).toHaveCount(1);
  await expect(results).toContainText('editing');
  expect(await readFile(path.join(root, 'editing.md'), 'utf8')).toContain('AutosaveSearchToken');

  await query.fill('会議');
  await query.press('Enter');
  const list = results.getByRole('listbox');
  const options = list.getByRole('option');
  await expect(options).toHaveCount(30);
  await expect(query).toHaveAttribute('aria-expanded', 'true');
  await expect(query).toHaveAttribute('aria-controls', (await list.getAttribute('id'))!);
  await expect(panel.getByRole('status')).toHaveText(/^検索結果 30 件（\d+ ファイルを検索）$/);
  for (const selector of [
    '.search-result-path strong',
    '.search-result-folder',
    '.search-result-preview',
  ]) {
    const line = options.first().locator(selector);
    await expect(line).toHaveCSS('text-overflow', 'ellipsis');
    await expect
      .poll(() => line.evaluate((el) => el.clientWidth && el.scrollWidth - el.clientWidth), {
        message: `${selector} is cut short`,
      })
      .toBeGreaterThan(0);
  }
  expect(await results.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const mark = options.first().locator('mark');
  await expect(mark).toHaveText('会議');
  await expect(mark).toHaveCSS('padding-left', '0px');
  await expect(mark).toHaveCSS('padding-right', '0px');
  const selected = list.getByRole('option', { selected: true });
  const checkChosen = async (index: number) => {
    const id = (await options.nth(index).getAttribute('id'))!;
    await expect(query).toBeFocused();
    await expect(query).toHaveAttribute('aria-activedescendant', id);
    await expect(selected).toHaveAttribute('id', id);
    await expect(selected).toBeInViewport({ ratio: 0.99 });
  };
  // The passage starts where the title does: one left edge beside the icon.
  const left = (selector: string) =>
    options
      .first()
      .locator(selector)
      .evaluate((element) => element.getBoundingClientRect().left);
  expect(await left('.search-result-preview')).toBe(await left('.search-result-path'));
  await checkChosen(0);
  await expect(selected).toHaveAccessibleName(/今日の会議では/);
  await query.dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true });
  await checkChosen(0);
  for (let i = 0; i < 30; i++) await query.press('ArrowDown');
  await checkChosen(29);
  await query.press('ArrowUp');
  await checkChosen(28);
  await query.fill('orbital');
  await expect(query).toHaveAttribute('aria-expanded', 'false');
  await expect(query).not.toHaveAttribute('aria-activedescendant');
  await expect(results).toHaveCount(0);
  await submit.click();
  // A file whose title holds the query comes first, found by its name (#938); one row a file.
  await expect(results.locator('li')).toHaveCount(2);
  await expect(panel.getByRole('status')).toHaveText(/^検索結果 2 件（\d+ ファイルを検索）$/);
  await expect(results.locator('li').first()).toContainText('orbital-filename');
  await expect(results.locator('li').first().locator('.search-result-preview')).toHaveCount(0);
  await expect(results.locator('li').last()).toContainText('bodynotes');
  await expect(results).toContainText('ORBITAL insight lives in the body.');
  await expect(results).not.toContainText('excluded');
  await expect(results).not.toContainText('reference');
  await results.getByRole('option').filter({ hasText: 'body' }).click();
  await expect(panel).toHaveCount(0);
  await expect(editor).toContainText('ORBITAL insight');
  await expect(page.getByText('3 行目の一致箇所を選択しました。', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('ORBITAL');
  await expect(editor).toBeFocused();
  // The passage is there to be read: the formatting toolbar Crepe keeps for a selection
  // stays out of the way until the person extends it.
  const formatting = page.locator('.milkdown-toolbar');
  await expect(formatting).toHaveAttribute('data-show', 'true');
  await expect(formatting).toBeHidden();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(formatting).toBeVisible();
  // The status line said which passage was selected; once it is not, the line goes.
  await expect(page.getByText('3 行目の一致箇所を選択しました。', { exact: true })).toHaveCount(0);

  await launcher.click();
  // Both words are in the file; it opens at the passage that holds them both.
  await query.fill('Waypoint second');
  await submit.click();
  await expect(results.locator('li')).toHaveCount(1);
  await expect(results.locator('mark')).toHaveText(['Waypoint', 'second']);
  await results.getByRole('option').click();
  await expect(page.getByText('5 行目の一致箇所を選択しました。', { exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.anchorNode?.parentElement?.textContent))
    .toBe('Waypoint second');
  await launcher.click();
  await query.fill('LISTMARK');
  await submit.click();
  await results.getByRole('option').click();
  await expect(page.getByText('63 行目の一致箇所を選択しました。', { exact: true })).toBeVisible();
  // The match stays selected once the list's items are drawn, and the page shows it.
  const listMark = () =>
    page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const selection = getSelection();
      if (selection?.toString() !== 'LISTMARK') return 'not selected';
      const scroller = document.querySelector('#editor-main .document-scroll')!;
      const shown = scroller.getBoundingClientRect();
      const mark = selection.getRangeAt(0).getBoundingClientRect();
      return scroller.scrollTop > 0 && mark.top >= shown.top && mark.bottom <= shown.bottom
        ? 'in view'
        : 'out of view';
    });
  await expect.poll(listMark).toBe('in view');
  await expect(editor).toBeFocused();
  await expect(formatting).toHaveAttribute('data-show', 'true');
  await expect(formatting).toBeHidden();
  await launcher.click();
  await query.fill('ambiguous');
  await submit.click();
  await results.getByRole('option').click();
  // The word is only the link's destination: its paragraph is what there is to go to.
  await expect(page.getByText('7 行目に移動しました。', { exact: true })).toBeVisible();
  await page.keyboard.type('Here: ');
  await expect
    .poll(() => readFile(path.join(root, 'navigation.md'), 'utf8'))
    .toContain('\n**Here: ambig**uous [other](ambiguous)\n');
  // Every passage of a word that hard-wrapped quotes and items hold is landed on its own line;
  // one inside a diagram's code, which is not on show, on the diagram.
  const passage = () =>
    page.evaluate(() => {
      const scroller = document.querySelector('#editor-main .document-scroll')!;
      const shown = scroller.getBoundingClientRect();
      const diagram = document.querySelector('.milkdown-code-block');
      const selection = getSelection()!;
      const place = selection.toString()
        ? selection.getRangeAt(0).getBoundingClientRect()
        : diagram!.getBoundingClientRect();
      return `${place.top >= shown.top && place.bottom <= shown.bottom ? 'in view' : 'out of view'}: ${selection}`;
    });
  // A second word picks the passage.
  for (const [words, notice, selected] of [
    ['FOLDMARK first', '63 行目の一致箇所を選択しました。', 'first'],
    ['FOLDMARK one.', '64 行目の一致箇所を選択しました。', 'FOLDMARK'],
    ['FOLDMARK word.', '67 行目の一致箇所を選択しました。', 'FOLDMARK'],
    ['FOLDMARK -->', '72 行目に移動しました。', ''],
  ]) {
    await launcher.click();
    await query.fill(words);
    await submit.click();
    await expect(results.locator('li')).toHaveCount(1);
    await results.getByRole('option').click();
    await expect(page.getByText(notice, { exact: true })).toBeVisible();
    await expect.poll(passage).toBe(`in view: ${selected}`);
  }
  // What is typed on such a diagram goes beside it, not into its code.
  await page.keyboard.type('Beside');
  await expect
    .poll(() => readFile(path.join(root, 'wrapped.md'), 'utf8'))
    .toContain('Before it.Beside\n\n```mermaid\ngraph TD; A-->FOLDMARK\n```\n');
  await launcher.click();
  await query.fill('CRLFMatch');
  await submit.click();
  await results.getByRole('option').click();
  await expect(page.getByText('3 行目の一致箇所を選択しました。', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('CRLFMatch');
  expect(await readFile(path.join(root, 'line-endings.txt'), 'utf8')).toBe(
    'First\r\n\r\nCRLFMatch\r\n',
  );

  await launcher.click();
  await query.fill('CRMatch');
  await submit.click();
  await results.getByRole('option').click();
  await expect(page.getByText('3 行目の一致箇所を選択しました。', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('CRMatch');
  expect(await readFile(path.join(root, 'cr-line-endings.txt'), 'utf8')).toBe('First\r\rCRMatch\r');

  await launcher.click();
  await query.fill('orbital');
  await scope('参照KB').check();
  await submit.click();
  await expect(results.locator('li')).toHaveCount(1);
  await expect(results).toContainText('reference');
  await expect(results).not.toContainText('body');
  await results.getByRole('option').click();
  await expect(panel).toHaveCount(0);
  await expect(editor).toContainText('ORBITAL in another KB.');
  await launcher.click();
  await expect(scope('参照KB')).toBeChecked();
  await scope('検索対象KB').check();
  // Full-width letters read as the ASCII they fold to, and the text as written is marked (#974).
  await query.fill('ＯＲＢＩＴＡＬ');
  await submit.click();
  await expect(results.locator('li')).toHaveCount(2);
  await expect(results.locator('mark')).toHaveText(['ORBITAL']);
  await query.fill('a.*b');
  await submit.click();
  await expect(results.locator('li')).toHaveCount(1);
  await expect(results).toContainText('Literal a.*b example.');
  await expect(results.locator('mark')).toHaveText(['a.*b']);
  // Highlight precisely what the host matched, without folding away original text
  // or shifting offsets when a Unicode lower-case form has another length.
  for (const [input, matches] of [
    ['éclair', ['ÉCLAIR', 'éclair']],
    ['asb', ['aſb', 'asb']],
    ['İ', ['İ']],
  ] as const) {
    await query.fill(input);
    await submit.click();
    await expect(results.locator('li')).toHaveCount(1);
    await expect(results.locator('mark')).toHaveText([...matches]);
  }

  // Cross-brain search: one query against every brain, grouped by brain with a
  // BrainTile, name and hit count per group.
  await scope('すべての vault').check();
  await query.fill('orbital');
  await submit.click();
  await expect(results.locator('li')).toHaveCount(3);
  const targetGroup = results.getByRole('group', { name: '検索対象KB', exact: true });
  const referenceGroup = results.getByRole('group', { name: '参照KB', exact: true });
  await expect(targetGroup).toContainText('orbital-filename');
  await expect(targetGroup).toContainText('bodynotes');
  await expect(referenceGroup).toContainText('reference');
  await expect(referenceGroup).toContainText('ORBITAL in another KB.');
  await expect(targetGroup.locator('h3.palette-group > span:not(.brain-tile)')).toHaveText('2');
  await expect(referenceGroup.locator('h3.palette-group > span:not(.brain-tile)')).toHaveText('1');
  // The keyboard choice moves across every group in display order.
  await query.press('ArrowDown');
  await query.press('ArrowDown');
  await checkChosen(2);
  await expect(referenceGroup.getByRole('option', { selected: true })).toHaveCount(1);
  await query.press('Enter');
  await expect(panel).toHaveCount(0);
  await expect(editor).toContainText('ORBITAL in another KB.');
  // Opening one result does not cost the others: the panel is as it was left, its words
  // ready to be typed over.
  await launcher.click();
  await expect(scope('すべての vault')).toBeChecked();
  await expect(query).toHaveValue('orbital');
  await expect(results.locator('li')).toHaveCount(3);
  await checkChosen(2);
  expect(
    await query.evaluate((input: HTMLInputElement) =>
      input.value.slice(input.selectionStart!, input.selectionEnd!),
    ),
  ).toBe('orbital');
  // What is shown again is read again: a file written since is there without another search.
  await query.press('Escape');
  await expect(panel).toHaveCount(0);
  await writeFile(path.join(otherRoot, 'later.md'), 'ORBITAL written later.\n');
  await launcher.click();
  await expect(results.locator('li')).toHaveCount(4);
  await expect(selected).toContainText('ORBITAL in another KB.');
  await rm(path.join(otherRoot, 'later.md'));
  await query.fill('ＯＲＢＩＴＡＸ');
  await submit.click();
  await expect(results).toContainText('一致する本文はありません。');
  await scope('検索対象KB').check();
  await query.fill('a.*b');
  await submit.click();
  await expect(results.locator('li')).toHaveCount(1);

  // Real files exercise incomplete search and refresh notices; the index records the
  // oversized file as unreadable and the walk reports it on every request.
  await writeFile(path.join(root, 'oversized.txt'), 'x'.repeat(3 * 1024 * 1024));
  await expect(results).toContainText('ファイルが更新されました');
  await query.fill('not-present');
  await submit.click();
  await expect(results).toContainText('検索した範囲に一致なし');
  await expect(results).toContainText('1 件スキップ');
  // The skipped file is named with the reason (#979).
  await results.getByText('1 件スキップ').click();
  await expect(results).toContainText('oversized.txt — 大きすぎます（2 MiB 超）');
  await query.fill('orbital');
  await submit.click();
  await expect(results).toContainText('bodynotes');
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-search.png' });

  // Hold only search responses in Electron's main-process fixture. The existing
  // application IPC handler continues to handle every non-search request.
  // Electron's private handler map is used only here, never exposed to renderer code.
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const original = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('irori')!;
    const fixture = {
      original,
      pending: [] as { scopeId: string; query: string; resolve: (value: unknown) => void }[],
    };
    (globalThis as unknown as { searchUiFixture: typeof fixture }).searchUiFixture = fixture;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', (event, method, ...args) => {
      if (method !== 'search') return original(event, method, ...args);
      return new Promise((resolve) =>
        fixture.pending.push({ scopeId: args[0], query: args[1], resolve }),
      );
    });
  });
  const pendingCount = () =>
    app.evaluate(
      () =>
        (globalThis as unknown as { searchUiFixture: { pending: unknown[] } }).searchUiFixture
          .pending.length,
    );
  const release = async (index: number, preview: string, error = false, empty = false) => {
    await app.evaluate(
      (_electron, { index, preview, error, empty }) => {
        const fixture = (
          globalThis as unknown as {
            searchUiFixture: {
              pending: { scopeId: string; query: string; resolve: (value: unknown) => void }[];
            };
          }
        ).searchUiFixture;
        const [pending] = fixture.pending.splice(index, 1);
        const value: KnowledgeSearch = {
          scopeId: pending.scopeId,
          query: pending.query,
          hits: empty ? [] : [{ path: 'notes/body.md', line: 3, preview }],
          files: empty
            ? []
            : [
                {
                  path: 'notes/body.md',
                  hit: { path: 'notes/body.md', line: 3, preview },
                  passage: preview,
                },
              ],
          scannedFiles: 1,
          skippedFiles: 0,
          incomplete: false,
          hitsTruncated: pending.query === 'capped',
        };
        pending.resolve(error ? { ok: false, error: preview } : { ok: true, value });
      },
      { index, preview, error, empty },
    );
    // Flush a following round trip before inspecting the renderer's next frame.
    await page.evaluate(() => window.irori.spaces());
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
  };
  await query.fill('capped');
  await submit.click();
  await expect.poll(pendingCount).toBe(1);
  await release(0, 'capped result');
  await expect(results).toContainText('最初の 1 件を表示しています。');
  await expect(results).not.toContainText('一部確認できていません');
  await expect(panel.getByRole('status')).toHaveText('検索結果 1 件（1 ファイルを検索）');
  await query.fill('first');
  await submit.click();
  await expect.poll(pendingCount).toBe(1);
  await query.fill('second');
  await expect(results).toHaveCount(0);
  await submit.click();
  await expect.poll(pendingCount).toBe(2);
  await release(1, 'Current query result');
  await expect(results).toContainText('Current query result');
  await release(0, 'Late query result');
  await expect(results).toContainText('Current query result');
  await expect(results).not.toContainText('Late query result');

  await query.fill('pending scope');
  await submit.click();
  await expect.poll(pendingCount).toBe(1);
  await scope('参照KB').check();
  await submit.click();
  await expect.poll(pendingCount).toBe(2);
  await release(1, 'Current KB result');
  await release(0, 'Late previous KB result');
  await expect(results).toContainText('Current KB result');
  await expect(results).not.toContainText('Late previous KB result');

  await query.fill('pending close');
  await submit.click();
  await expect.poll(pendingCount).toBe(1);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(launcher).toBeFocused();
  await launcher.click();
  await release(0, 'Late closed panel result');
  // The words are kept, not a result that came after the panel was closed.
  await expect(query).toHaveValue('pending close');
  await expect(results).toHaveCount(0);
  await query.fill('error');
  await submit.click();
  await expect.poll(pendingCount).toBe(1);
  await release(0, 'Search fixture unavailable', true);
  await expect(panel.getByRole('alert')).toContainText('Search fixture unavailable');
  await expect(submit).toBeEnabled();
  await query.fill('recovered');
  await submit.click();
  await expect.poll(pendingCount).toBe(1);
  await release(0, 'Recovered search result');
  await expect(results).toContainText('Recovered search result');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  // Failed vaults are unknown, not proof that the query has no matches.
  await scope('すべての vault').check();
  await query.fill('partial failure');
  await submit.click();
  await expect.poll(pendingCount).toBe(2);
  await release(0, '', false, true);
  await release(0, 'One vault unavailable', true);
  await expect(results.getByRole('alert')).toHaveText('One vault unavailable');
  await expect(results.locator('.palette-empty')).toHaveCount(0);
  await query.fill('all failed');
  await submit.click();
  await expect.poll(pendingCount).toBe(2);
  await release(0, 'First vault unavailable', true);
  await release(0, 'Second vault unavailable', true);
  await expect(results.getByRole('alert')).toHaveCount(2);
  await expect(results.locator('.palette-empty')).toHaveCount(0);
  await panel.getByRole('button', { name: '閉じる', exact: true }).click();
  await app.evaluate(({ ipcMain }) => {
    const fixture = (
      globalThis as unknown as {
        searchUiFixture: {
          original: (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
        };
      }
    ).searchUiFixture;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', fixture.original);
  });

  // An unresolved external edit does not hold a search, which reads the files. A result in
  // the open note leads back to it, and selects the words where the edit has them. The panel
  // shows one brain at a time, so the search target's brain is chosen first.
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: /^検索対象KB・AI/ })
    .click();
  await page.getByRole('button', { name: 'editing', exact: true }).click();
  await expect(editor).toContainText('AutosaveSearchToken');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nRetain this draft\n');
  // Both write at the end, which cannot be joined, so it waits to be asked about.
  const externalEdit =
    '# External edit\n\nOne more line.\n\nAutosaveSearchToken\n\nAdded outside.\n';
  await writeFile(path.join(root, 'editing.md'), externalEdit);
  const conflict = page.locator('.conflict');
  await expect(conflict).toContainText('Retain this draft');
  const goHome = () =>
    page
      .getByRole('navigation', { name: '場所' })
      .getByRole('button', { name: '検索対象KB', exact: true })
      .click();
  await goHome();
  await expect(conflict).toBeHidden();
  await launcher.click();
  await query.fill('AutosaveSearchToken');
  await submit.click();
  await results.getByRole('option', { name: /^editing/ }).click();
  await expect(panel).toHaveCount(0);
  await expect(conflict).toContainText('Retain this draft');
  await expect(editor).toContainText('Retain this draft');
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString()))
    .toBe('AutosaveSearchToken');
  expect(await readFile(path.join(root, 'editing.md'), 'utf8')).toBe(externalEdit);
  expect(errors).toEqual([]);
  console.log(
    'Search UI passed: saved edits, literal body search, KB/layer isolation, result opening, incomplete/refresh notices, stale query/scope/close responses, retry, and a result in a note that waits on an outside change. No model execution.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
