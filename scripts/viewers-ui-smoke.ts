import { _electron as electron, expect } from '@playwright/test';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { read as readWorkbook, write as writeWorkbook } from 'xlsx';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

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
// Code opens in the editor as in VS Code; bytes that are not text go to their application.
await writeFile(
  path.join(root, 'materials', 'hello.py'),
  'def hello():\n    return "こんにちは"\n',
);
// A web page with a script, a relative image and a stylesheet, and one that tries the network.
await writeFile(
  path.join(root, 'materials', 'report.html'),
  `<!DOCTYPE html><html><head><link rel="stylesheet" href="report.css"></head><body>
<h1 id="title">売上レポート</h1><img id="chart" src="picture.png" alt="chart">
<a id="web" href="https://example.com/">web</a><p id="net">waiting</p>
<script>document.getElementById('title').dataset.ran = 'yes';
document.getElementById('title').textContent += ' (script ran)';
fetch('https://example.com/').then(() => { document.getElementById('net').textContent = 'reached'; },
() => { document.getElementById('net').textContent = 'blocked'; });</script></body></html>`,
);
await writeFile(path.join(root, 'materials', 'report.css'), 'h1 { color: rgb(200, 0, 0); }');
await writeFile(path.join(root, 'materials', 'blob.dat'), Buffer.from([0xff, 0xfe, 0x00, 0x81]));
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
  const page = await app.firstWindow();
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
  // Counts the viewer's reads of a file's bytes, to know a rewritten file was read again.
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const original = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('irori')!;
    const fixture = { bytes: 0 };
    (globalThis as unknown as { viewerFixture: typeof fixture }).viewerFixture = fixture;
    ipcMain.removeHandler('irori');
    ipcMain.handle('irori', (event, method, ...args) => {
      if (method === 'viewerBytes') fixture.bytes++;
      return original(event, method, ...args);
    });
  });
  const byteReads = () =>
    app.evaluate(
      () => (globalThis as unknown as { viewerFixture: { bytes: number } }).viewerFixture.bytes,
    );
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
  const pdfReads = await byteReads();
  await copyFile(path.join(fixtures, 'sample.pdf'), path.join(root, 'materials', 'sample.pdf'));
  await expect.poll(byteReads).toBeGreaterThan(pdfReads);
  await expect(pdfPages.nth(1).locator('.textLayer')).toContainText('Second page in Helvetica');
  await page.waitForTimeout(500);
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(pdfPlace);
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

  // PowerPoint: every slide, escaped text, a picture, a table and a chart.
  await page.getByRole('button', { name: 'sample.pptx', exact: true }).click();
  await expect(bar).toContainText('3 枚のスライド');
  const deck = viewer.locator('.slide-deck');
  await expect(deck.locator('section.frame')).toHaveCount(3);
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
  const titleStyle = await title.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      size: Math.round(parseFloat(style.fontSize) * 100) / 100,
      weight: style.fontWeight,
      overflow: style.overflow,
    };
  });
  expect(titleStyle).toEqual({ size: 37.33, weight: '400', overflow: 'visible' });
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
  const tabsInView = async () => {
    const [gridBox, tabsBox, stageBox] = await Promise.all([
      grid.boundingBox(),
      tabs.boundingBox(),
      stage.boundingBox(),
    ]);
    expect(tabsBox!.y).toBeGreaterThanOrEqual(gridBox!.y + gridBox!.height - 1);
    expect(tabsBox!.y + tabsBox!.height).toBeLessThanOrEqual(stageBox!.y + stageBox!.height + 1);
    expect(await stage.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  };
  await grid.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await tabsInView();
  await page.screenshot({ path: 'test-results/irori-viewer-sheet.png' });
  await bar.getByRole('button', { name: '拡大' }).click();
  await bar.getByRole('button', { name: '拡大' }).click();
  await expect(bar).toContainText('125%');
  await tabsInView();
  await bar.locator('.zoom-level').click();
  // A sheet chosen from deep in another starts at its first cell.
  await sheet.getByRole('tab', { name: 'メモ' }).click();
  await expect(sheet.locator('tbody')).toContainText('二枚目のシート');
  expect(await grid.evaluate((element) => element.scrollTop)).toBe(0);
  await tabsInView();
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
  // Bytes that are not text go to their application, without an error.
  // A web page opens drawn in its sandboxed frame: its script runs, its relative image and
  // stylesheet load from the vault, the network does not answer, and a link click only asks
  // the window. Its source opens to edit, and the edit is drawn without saving.
  await page.getByRole('button', { name: 'report.html', exact: true }).click();
  // The page fills the stage without a viewer's bar; its tools are in the note bar (ADR 105).
  const frame = page.frameLocator('.html-frame iframe');
  await expect(viewer).toHaveCount(0);
  await expect(frame.locator('#title')).toHaveText('売上レポート (script ran)');
  await expect(frame.locator('#title')).toHaveCSS('color', 'rgb(200, 0, 0)');
  await expect
    .poll(() => frame.locator('#chart').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(120);
  await expect(frame.locator('#net')).toHaveText('blocked');
  expect(
    await page.locator('.html-frame iframe').evaluate((element: HTMLIFrameElement) => {
      try {
        return String(element.contentWindow!.document);
      } catch {
        return 'isolated';
      }
    }),
  ).toBe('isolated');
  await app.evaluate(({ shell }) => {
    (globalThis as unknown as { opened: string[] }).opened = [];
    shell.openExternal = (async (url: string) => {
      (globalThis as unknown as { opened: string[] }).opened.push(url);
    }) as never;
  });
  await frame.locator('#web').click();
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened))
    .toEqual(['https://example.com/']);
  await expect(frame.locator('#title')).toHaveText('売上レポート (script ran)');
  await page.getByRole('radio', { name: 'ソース' }).click();
  await expect(page.locator('#editor-main .cm-content')).toContainText('売上レポート');
  await page.locator('#editor-main .cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('<p id="added">追記</p>');
  await page.getByRole('radio', { name: 'ページ' }).click();
  await expect(frame.locator('#added')).toHaveText('追記');
  await page.screenshot({ path: 'test-results/irori-viewer-html.png' });
  // The button that says where it opens is the answer; a file's own row asks first.
  await page.getByRole('button', { name: 'ブラウザで開く', exact: true }).click();
  await expect.poll(answered).toEqual({ asked: [], outside: ['report.html'] });
  await page.getByRole('button', { name: 'hello.py', exact: true }).click();
  await expect(code).toContainText('def hello():');
  await page.getByRole('button', { name: 'blob.dat', exact: true }).click();
  await expect
    .poll(answered)
    .toEqual({ asked: ['外部アプリで開きますか？'], outside: ['report.html'] });
  await expect(code).toContainText('def hello():');
  await expect(page.getByRole('alert')).toHaveCount(0);

  // An image, and the way out to the external application.
  await page.getByRole('button', { name: 'picture.png', exact: true }).click();
  await expect(bar).toContainText('120 × 80');
  await expect(viewer.locator('.image-view img')).toBeVisible();
  await viewer.locator('.image-view img').hover();
  await page.screenshot({ path: 'test-results/irori-viewer-picture.png', animations: 'disabled' });
  await bar.getByRole('button', { name: '外部アプリで開く' }).click();
  await expect
    .poll(answered)
    .toEqual({ asked: ['外部アプリで開きますか？'], outside: ['report.html', 'picture.png'] });

  // A file changed on disk is read again.
  await writeFile(
    path.join(root, 'materials', 'picture.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  await expect(bar).toContainText('1 × 1');

  // An unreadable image uses the existing failure surface and one external-open
  // action; replacing its bytes recovers without closing or reopening the tab.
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

  // A video, recorded here by Chromium so no binary fixture is needed, plays in place.
  const recorded = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
    const context = canvas.getContext('2d')!;
    const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    for (let frame = 0; frame < 10; frame++) {
      context.fillStyle = `hsl(${frame * 36} 80% 50%)`;
      context.fillRect(0, 0, 160, 90);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    recorder.stop();
    await stopped;
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  await writeFile(path.join(root, 'materials', 'clip.webm'), Buffer.from(recorded));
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
    'Viewers UI passed: Japanese PDF with a bundled CMap and its text layer, zoom, Word pages and links, slides (a template title at its master size, an outlined box left unfilled), a Python file in the editor, a web page drawn with its script, stylesheet and image but no network, its link handed to the browser and its unsaved edit drawn, sheet values, merges, paging, sheet tabs kept along the lower edge of the grid, a rewritten PDF and workbook kept at the page and sheet on show, an image reloaded after a change, a video played in place, and no script or unsafe link carried into the page. No provider calls.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
