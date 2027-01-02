import { _electron as electron } from '@playwright/test';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { read as readWorkbook, write as writeWorkbook } from 'xlsx';
import { textFileByteLimit } from '../src/domain/viewers';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// PDF, Word, PowerPoint, spreadsheets, images and videos open on the stage in a viewer,
// from a disposable KB holding the fixtures in tests/fixtures/viewers.
const base = await mkdtemp(path.join(tmpdir(), 'irori viewers UI '));
const root = path.join(base, 'Materials KB');
await mkdir(path.join(root, 'materials'), { recursive: true });
const fixtures = path.resolve('tests/fixtures/viewers');
for (const name of [
  'sample.pdf',
  'sample.docx',
  'sample.pptx',
  'inherited.pptx',
  'sample.xlsx',
  'picture.png',
])
  await copyFile(path.join(fixtures, name), path.join(root, 'materials', name));
// A second of plain colours, recorded once by Chromium.
await copyFile(
  path.resolve('tests/fixtures/page-parts-clip.webm'),
  path.join(root, 'materials', 'clip.webm'),
);
// Code opens in the editor as in VS Code; bytes that are not text go to their application.
await writeFile(
  path.join(root, 'materials', 'hello.py'),
  'def hello():\n    return "こんにちは"\n',
);
await writeFile(path.join(root, 'materials', 'blob.dat'), Buffer.from([0xff, 0xfe, 0x00, 0x81]));
// Text the editor does not take for its length.
for (const name of ['trace.log', 'minutes.md'])
  await writeFile(path.join(root, 'materials', name), 'a'.repeat(textFileByteLimit + 1));
const files = new FileService(path.join(base, 'device'));
await files.init();
await files.register(root, '資料のKB', 'personal');
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '.'],
  env,
});
const errors: string[] = [];
const alerts: string[] = [];
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('dialog', (dialog) => {
    alerts.push(dialog.message());
    void dialog.dismiss();
  });
  // Opening in the external application is answered here rather than by the OS.
  await app.evaluate(({ dialog, shell }) => {
    const asked: string[] = [];
    const outside: string[] = [];
    Object.assign(globalThis, { asked, outside });
    dialog.showMessageBox = (async (_window: unknown, options: { message: string }) => {
      asked.push(options.message);
      return { response: 0, checkboxChecked: false };
    }) as never;
    shell.openPath = async (filename) => {
      outside.push(filename.split(/[\\/]/).at(-1)!);
      return '';
    };
  });
  const answered = () =>
    app.evaluate(() => {
      const { asked, outside } = globalThis as unknown as { asked: string[]; outside: string[] };
      return { asked, outside };
    });
  await page.getByRole('checkbox', { name: /資料のKB/ }).check();
  await page.getByLabel('ワークスペース名').fill('Viewers');
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  await page.getByRole('button', { name: 'materials', exact: true }).click();
  const viewer = page.locator('.file-viewer');
  const bar = viewer.locator('.viewer-bar');
  const scroller = page.locator('#editor-main .document-scroll');

  // PDF: a Japanese page drawn with a bundled CMap, and a standard-font page.
  await page.getByRole('button', { name: 'sample.pdf', exact: true }).click();
  await expect(bar).toContainText('PDF');
  await expect(bar).toContainText('2 ページ');
  await expect(page.getByText('表示のみ', { exact: true })).toBeVisible();
  const pdfPages = viewer.locator('.pdf-page');
  await expect(pdfPages).toHaveCount(2);
  await expect(pdfPages.first().locator('canvas')).toBeVisible();
  await expect(pdfPages.first().locator('.textLayer')).toContainText('資料ビューアーの試験');
  await pdfPages.nth(1).scrollIntoViewIfNeeded();
  await expect(pdfPages.nth(1).locator('.textLayer')).toContainText('Second page in Helvetica');
  // A PDF rewritten on disk is read again where its reader is, not from its first page (#926).
  const pdfPlace = await scroller.evaluate((element) => element.scrollTop);
  expect(pdfPlace).toBeGreaterThan(0);
  const drawing = pdfPages.nth(1).locator('canvas');
  await drawing.evaluate((canvas) => canvas.setAttribute('data-before', ''));
  await copyFile(path.join(fixtures, 'sample.pdf'), path.join(root, 'materials', 'sample.pdf'));
  await expect(viewer.locator('canvas[data-before]')).toHaveCount(0);
  await expect(drawing).toBeVisible();
  await expect(pdfPages.nth(1).locator('.textLayer')).toContainText('Second page in Helvetica');
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(pdfPlace);
  const fitted = (await pdfPages.first().boundingBox())!.width;
  await viewer.getByRole('button', { name: '拡大', exact: true }).click();
  await expect(viewer.locator('.zoom-level')).toHaveText('110%');
  await expect
    .poll(async () => (await pdfPages.first().boundingBox())!.width)
    .toBeGreaterThan(fitted * 1.05);
  await viewer.locator('.zoom-level').click();
  await expect(viewer.locator('.zoom-level')).toHaveText('100%');
  await pdfPages.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/irori-viewer-pdf.png' });

  // Word: pages from the document, with a link that goes to the browser and one that goes nowhere.
  await page.getByRole('button', { name: 'sample.docx', exact: true }).click();
  await expect(bar).toContainText('Word');
  const word = viewer.locator('.word-document');
  await expect(word.locator('section.docx').first()).toContainText('議事録 2026-09-26');
  await expect(word.locator('section.docx')).toHaveCount(2);
  await expect(word).toContainText('<img src=x onerror=alert(1)>');
  await expect(word.locator('img[onerror]')).toHaveCount(0);
  await expect(word.locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(word.locator('a[href="https://example.com/irori"]')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/irori-viewer-word.png' });

  // PowerPoint: escaped text, a picture, a table and a chart. That a deck keeps every slide
  // is in tests/pptx-normalize.test.ts.
  await page.getByRole('button', { name: 'sample.pptx', exact: true }).click();
  const deck = viewer.locator('.slide-deck');
  await expect(deck.locator('section.frame').first()).toContainText(
    '四半期レビュー <script>alert(1)</script>',
  );
  await expect(deck.locator('script')).toHaveCount(0);
  await expect(deck.locator('section.frame').nth(1)).toContainText('赤い太字の注記');
  await expect(deck.locator('section.frame').nth(2).locator('table')).toContainText('大阪');
  await expect(deck.locator('section.frame').nth(2).locator('svg')).toHaveCount(1);
  const slideBox = (await deck.locator('section.frame').first().boundingBox())!;
  // A 4:3 deck keeps its shape with no letterbox.
  expect(Math.abs(slideBox.width / slideBox.height - 4 / 3)).toBeLessThan(0.02);
  await page.screenshot({ path: 'test-results/irori-viewer-slides.png' });

  // A template's title takes the master's size and is not cut at its box; a box
  // with an outline and no fill stays empty, one with its style's fill is filled.
  await page.getByRole('button', { name: 'inherited.pptx', exact: true }).click();
  await expect(bar).toContainText('1 枚のスライド');
  const inherited = deck.locator('section.frame').first();
  const title = inherited.locator('div', { hasText: /^社会実装$/ }).last();
  await expect
    .poll(() =>
      title.evaluate((node) => {
        const { fontSize, fontWeight, overflow } = getComputedStyle(node);
        return [Math.round(parseFloat(fontSize) * 100) / 100, fontWeight, overflow];
      }),
    )
    .toEqual([37.33, '400', 'visible']);
  const fills = await inherited.evaluate((frame) =>
    [...frame.querySelectorAll<HTMLElement>('.slide > div')]
      .filter((node) => /border:\s*\d+px solid/.test(node.getAttribute('style') ?? ''))
      .map((node) => [node.style.left, getComputedStyle(node).backgroundColor]),
  );
  expect(fills).toContainEqual(['960px', 'rgba(0, 0, 0, 0)']);
  expect(fills.find(([left]) => left === '96px')?.[1]).not.toMatch(/^rgba?\(0, 0, 0(, 1)?\)$/);
  await page.screenshot({ path: 'test-results/irori-viewer-slides-inherited.png' });

  // Spreadsheet: displayed values, a merge, paging and the second sheet.
  await page.getByRole('button', { name: 'sample.xlsx', exact: true }).click();
  await expect(bar).toContainText('2 シート');
  const sheet = viewer.locator('.sheet-view');
  await expect(sheet.getByRole('tab', { name: '売上' })).toHaveAttribute('aria-selected', 'true');
  await expect(sheet).toContainText('251 行 · 7 列');
  await expect(sheet.locator('tbody tr').nth(1)).toContainText('2026-09-02');
  await expect(sheet.locator('tbody tr').nth(1)).toContainText('1,235');
  await expect(sheet.locator('tbody tr').nth(1)).toContainText('0.1%');
  await expect(sheet.locator('td[rowspan="2"][colspan="2"]')).toHaveText('結合セル');
  await sheet.getByRole('button', { name: '次の 200 行' }).click();
  await expect(sheet.locator('tbody tr')).toHaveCount(51);
  // As in Excel, the sheet tabs stay along the grid's lower edge and in view, however far
  // the grid is scrolled or zoomed; the stage itself does not scroll them away.
  const grid = sheet.locator('.sheet-scroll');
  const tabs = sheet.getByRole('tablist', { name: 'シート' });
  const stage = viewer.locator('xpath=..');
  await bar.getByRole('button', { name: '拡大' }).click();
  await bar.getByRole('button', { name: '拡大' }).click();
  await expect(bar).toContainText('125%');
  const gridPlace = () => grid.evaluate((element) => element.scrollTop);
  await grid.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await expect.poll(gridPlace).toBeGreaterThan(0);
  await expect(async () => {
    const [gridBox, tabsBox, stageBox] = await Promise.all([
      grid.boundingBox(),
      tabs.boundingBox(),
      stage.boundingBox(),
    ]);
    expect(tabsBox!.y).toBeGreaterThanOrEqual(gridBox!.y + gridBox!.height - 1);
    expect(tabsBox!.y + tabsBox!.height).toBeLessThanOrEqual(stageBox!.y + stageBox!.height + 1);
    expect(await stage.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  }).toPass({ timeout: 5000 });
  await page.screenshot({ path: 'test-results/irori-viewer-sheet.png' });
  // A sheet chosen from deep in another starts at its first cell.
  await sheet.getByRole('tab', { name: 'メモ' }).click();
  await expect(sheet.locator('tbody')).toContainText('二枚目のシート');
  await expect.poll(gridPlace).toBe(0);
  // A workbook rewritten on disk stays on the sheet on show (#926).
  const workbook = readWorkbook(await readFile(path.join(fixtures, 'sample.xlsx')));
  workbook.Sheets['メモ']['A1'] = { t: 's', v: '書き換えたメモ' };
  await writeFile(
    path.join(root, 'materials', 'sample.xlsx'),
    writeWorkbook(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer,
  );
  await expect(sheet.locator('tbody')).toContainText('書き換えたメモ');
  await expect(sheet.getByRole('tab', { name: 'メモ' })).toHaveAttribute('aria-selected', 'true');

  // A code file opens in the editor, highlighted by its language.
  await page.getByRole('button', { name: 'hello.py', exact: true }).click();
  const code = page.locator('.cm-content').first();
  await expect(code).toContainText('def hello():');
  await expect(code.locator('span', { hasText: /^def$/ })).toHaveCount(1);
  await page.screenshot({ path: 'test-results/irori-code-file.png' });
  // What the page or the window says, not the agent beside it with no CLI installed.
  const said = page.locator('.stage-pane [role="alert"], .window-error');
  // Bytes that are not text go to their application, without an error.
  await page.getByRole('button', { name: 'blob.dat', exact: true }).click();
  const outward = '外部アプリで開きますか？';
  await expect.poll(answered).toEqual({ asked: [outward], outside: [] });
  await expect(code).toContainText('def hello():');
  await expect(said).toHaveCount(0);
  // So does text over 2 MiB, unless its name is one of a note's or its data's, which is said to
  // be too long (ADR 041). The file on show stays either way.
  await page.getByRole('button', { name: 'trace.log', exact: true }).click();
  await expect.poll(answered).toEqual({ asked: [outward, outward], outside: [] });
  await expect(said).toHaveCount(0);
  await page.getByRole('button', { name: 'minutes', exact: true }).click();
  await expect(said).toContainText('2 MiB');
  await expect(code).toContainText('def hello():');
  expect(await answered()).toEqual({ asked: [outward, outward], outside: [] });

  // An image, and the way out to the external application.
  await page.getByRole('button', { name: 'picture.png', exact: true }).click();
  await expect(bar).toContainText('120 × 80');
  await expect(viewer.locator('.image-view img')).toBeVisible();
  await viewer.locator('.image-view img').hover();
  await page.screenshot({ path: 'test-results/irori-viewer-picture.png', animations: 'disabled' });
  await bar.getByRole('button', { name: '外部アプリで開く' }).click();
  await expect.poll(answered).toEqual({ asked: [outward, outward], outside: ['picture.png'] });

  // An image changed on disk is read again. An unreadable one uses the existing failure
  // surface and one external-open action; replacing its bytes recovers without closing or
  // reopening the tab.
  await writeFile(
    path.join(root, 'materials', 'picture.png'),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  await expect(viewer.getByRole('alert')).toContainText('この画像の形式は表示できません');
  await expect(viewer.getByRole('button', { name: '外部アプリで開く' })).toHaveCount(1);
  await bar.getByRole('button', { name: '外部アプリで開く' }).click();
  await copyFile(path.join(fixtures, 'picture.png'), path.join(root, 'materials', 'picture.png'));
  await expect(bar).toContainText('120 × 80');
  await expect(viewer.locator('.image-view img')).toBeVisible();
  await expect(viewer.getByRole('alert')).toHaveCount(0);

  // A video plays in place.
  await page.getByRole('button', { name: 'clip.webm', exact: true }).click();
  await expect(bar).toContainText('動画');
  await expect(bar).toContainText('160 × 90');
  const video = viewer.locator('.video-view video');
  await expect(video).toBeVisible();
  await video.evaluate((element: HTMLVideoElement) => element.play());
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(0);
  await page.screenshot({ path: 'test-results/irori-viewer-video.png' });

  expect(alerts).toEqual([]);
  expect(errors).toEqual([]);
  console.log(
    'Viewers UI passed: Japanese PDF with a bundled CMap and its text layer, zoom, Word pages and links, slides (a template title at its master size, an outlined box left unfilled), a Python file in the editor, text too long for it offered to its application or refused, sheet values, merges, paging, sheet tabs kept along the lower edge of the grid, a rewritten PDF and workbook kept at the page and sheet on show, an image that cannot be read saying so and recovering, a video played in place, and no script or unsafe link carried into the page. No provider calls.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
