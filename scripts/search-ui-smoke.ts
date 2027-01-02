import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import type { KnowledgeSearch } from '../src/domain/search';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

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
await mkdir(path.join(root, 'notes'));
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
// A hit in a diagram's code, which the page does not show, far down as well.
await writeFile(
  path.join(root, 'diagram.md'),
  `# Diagram\n\n${Array.from({ length: 30 }, (_, index) => `Line ${index + 1}.\n\n`).join('')}Before it.\n\n\`\`\`mermaid\ngraph TD; A-->FOLDMARK\n\`\`\`\n\n${Array.from({ length: 30 }, (_, index) => `After ${index + 1}.\n\n`).join('')}`,
);
await writeFile(path.join(root, 'orbital-filename.md'), '# Filename only\n');
await writeFile(path.join(otherRoot, 'reference.md'), '# Reference\n\nORBITAL in another KB.\n');

await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    ...holdingRequests,
    '.',
  ],
  env,
});
const requests = windowRequests(() => app);
const errors: string[] = [];
try {
  const page = await firstWindow(app);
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
  await expect(options.first().locator('mark')).toHaveText('会議');
  const selected = list.getByRole('option', { selected: true });
  const checkChosen = async (index: number) => {
    const id = (await options.nth(index).getAttribute('id'))!;
    await expect(query).toBeFocused();
    await expect(query).toHaveAttribute('aria-activedescendant', id);
    await expect(selected).toHaveAttribute('id', id);
    await expect(selected).toBeInViewport({ ratio: 0.99 });
  };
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
  // A hit in a diagram's code leads to the diagram, and what is typed there goes beside it,
  // not into its code.
  await launcher.click();
  await query.fill('FOLDMARK');
  await submit.click();
  await results.getByRole('option').click();
  await expect(page.getByText('66 行目に移動しました。', { exact: true })).toBeVisible();
  await expect(page.locator('.milkdown-code-block')).toBeInViewport();
  await page.keyboard.type('Beside');
  await expect
    .poll(() => readFile(path.join(root, 'diagram.md'), 'utf8'))
    .toContain('Before it.Beside\n\n```mermaid\ngraph TD; A-->FOLDMARK\n```\n');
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
  // Highlight precisely what the host matched, without folding away original text
  // or shifting offsets when a Unicode lower-case form has another length.
  for (const [input, matches] of [
    ['a.*b', ['a.*b']],
    ['éclair', ['ÉCLAIR', 'éclair']],
    ['asb', ['aſb', 'asb']],
    // Typed full-width, it marks the text as written (#974).
    ['ａｓｂ', ['aſb', 'asb']],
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
  await scope('検索対象KB').check();
  await query.fill('orbital');
  await submit.click();
  await expect(results.locator('li')).toHaveCount(2);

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

  // Hold the answers to searches in the main process: every other request goes on.
  await requests.hold('search');
  const answer = async (index: number, answer: unknown) => {
    await requests.answerWaiting(index, answer);
    // Flush a following round trip before inspecting the renderer's next frame.
    await page.evaluate(() => window.irori.spaces());
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
  };
  const release = (
    index: number,
    query: string,
    preview: string,
    more: Partial<KnowledgeSearch> = {},
  ) => {
    const hit = { path: 'notes/body.md', line: 3, preview };
    const value: KnowledgeSearch = {
      scopeId: space.scopeId,
      query,
      hits: [hit],
      files: [{ path: hit.path, hit, passage: preview }],
      scannedFiles: 1,
      skippedFiles: 0,
      incomplete: false,
      hitsTruncated: false,
      ...more,
    };
    return answer(index, { ok: true, value });
  };
  const refuse = (index: number, error: string) => answer(index, { ok: false, error });
  await query.fill('capped');
  await submit.click();
  await requests.waiting(1);
  await release(0, 'capped', 'capped result', { hitsTruncated: true });
  await expect(results).toContainText('最初の 1 件を表示しています。');
  await expect(results).not.toContainText('一部確認できていません');
  await expect(panel.getByRole('status')).toHaveText('検索結果 1 件（1 ファイルを検索）');
  // A file that changed meanwhile is not said to be no text.
  await query.fill('meanwhile');
  await submit.click();
  await requests.waiting(1);
  await release(0, 'meanwhile', 'meanwhile result', {
    incomplete: true,
    skippedFiles: 1,
    skipped: [{ path: 'notes/synced.md', reason: 'changed' }],
  });
  await results.getByText('1 件スキップ').click();
  await expect(results).toContainText('notes/synced.md — 検索中に変更・削除されました');
  await page.screenshot({ path: 'test-results/irori-search-changed.png' });
  await query.fill('first');
  await submit.click();
  await requests.waiting(1);
  await query.fill('second');
  await expect(results).toHaveCount(0);
  await submit.click();
  await requests.waiting(2);
  await release(1, 'second', 'Current query result');
  await expect(results).toContainText('Current query result');
  await release(0, 'first', 'Late query result');
  await expect(results).toContainText('Current query result');
  await expect(results).not.toContainText('Late query result');
  await query.fill('pending close');
  await submit.click();
  await requests.waiting(1);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(launcher).toBeFocused();
  await launcher.click();
  await release(0, 'pending close', 'Late closed panel result');
  // The words are kept, not a result that came after the panel was closed.
  await expect(query).toHaveValue('pending close');
  await expect(results).toHaveCount(0);
  await query.fill('error');
  await submit.click();
  await requests.waiting(1);
  await refuse(0, 'Search fixture unavailable');
  await expect(panel.getByRole('alert')).toContainText('Search fixture unavailable');
  await expect(submit).toBeEnabled();
  await query.fill('recovered');
  await submit.click();
  await requests.waiting(1);
  await release(0, 'recovered', 'Recovered search result');
  await expect(results).toContainText('Recovered search result');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  // Failed vaults are unknown, not proof that the query has no matches.
  await scope('すべての vault').check();
  await query.fill('partial failure');
  await submit.click();
  await requests.waiting(2);
  await release(0, 'partial failure', '', { hits: [], files: [] });
  await refuse(0, 'One vault unavailable');
  await expect(results.getByRole('alert')).toHaveText('One vault unavailable');
  await expect(results.locator('.palette-empty')).toHaveCount(0);
  // What the other vaults found stays beside the failure, and opens in its own vault: the
  // one on show is another.
  await query.fill('one of two');
  await submit.click();
  await requests.waiting(2);
  await refuse(1, 'One vault unavailable');
  await release(0, 'one of two', 'ORBITAL insight lives in the body.');
  await expect(referenceGroup.getByRole('alert')).toHaveText('One vault unavailable');
  await expect(targetGroup.getByRole('alert')).toHaveCount(0);
  await expect(results.getByRole('option')).toHaveCount(1);
  await expect(page.locator('.brain-names strong')).toHaveText('参照KB');
  await targetGroup.getByRole('option').filter({ hasText: 'body' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.brain-names strong')).toHaveText('検索対象KB');
  await expect(editor).toContainText('ORBITAL insight lives in the body.');
  await requests.release();

  // The last search goes with the vaults it was made in: once one has left the workspace,
  // neither its words nor what that vault held come back.
  await launcher.click();
  await scope('すべての vault').check();
  await query.fill('orbital');
  await submit.click();
  await expect(referenceGroup.getByRole('option')).toHaveCount(2);
  await query.press('Escape');
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'ワークスペースを選択', exact: true }).click();
  await page.getByRole('button', { name: /を編集$/ }).click();
  const workspace = page.getByRole('dialog', { name: 'ワークスペースを編集' });
  await workspace.getByRole('checkbox', { name: '参照KB' }).uncheck();
  await workspace.getByRole('button', { name: '変更を保存して開く', exact: true }).click();
  await launcher.click();
  await expect(scope('検索対象KB')).toBeVisible();
  await expect(scope('参照KB')).toHaveCount(0);
  await expect(query).toHaveValue('');
  await expect(results).toHaveCount(0);
  await panel.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(panel).toHaveCount(0);

  // An unresolved external edit does not hold a search, which reads the files. A result in
  // the open note leads back to it, and selects the words where the edit has them.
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
    'Search UI passed: saved edits, one vault and all of them, keyboard choice, result opening, marks, incomplete/refresh notices, stale query/close responses, the results of one vault beside the failure of another, retry, a search that goes with its vaults, and a result in a note that waits on an outside change. No model execution.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
