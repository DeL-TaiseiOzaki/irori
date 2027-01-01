import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// A note's images as Obsidian keeps them: embeds `![[name.png]]` show the image
// beside the note or in its `_assets/`, alt text survives an edit, and an image
// pasted into a note in a folder without `_assets/` makes one there and shows
// where it was pasted. A click on an image shows it whole until closed. A link to a page
// file draws the page in the note, and a pasted .html file is kept and drawn too.
// No provider or model process is started.

/** A PNG of one colour, written without a library. */
function png(width: number, height: number, rgb: [number, number, number]) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(rgb, y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const base = await mkdtemp(path.join(tmpdir(), 'irori images UI 日本語 '));
const root = path.join(base, 'KB');
const projects = path.join(root, 'Knowledge_Base/projects');
const ideas = path.join(root, 'Knowledge_Base/ideas');
await mkdir(path.join(projects, '_assets'), { recursive: true });
await mkdir(ideas, { recursive: true });
await writeFile(path.join(projects, '_assets/kept.png'), png(10, 10, [60, 160, 60]));
await writeFile(
  path.join(projects, 'plan.md'),
  '# Plan\n\n![[figure.svg]]\n\n![[kept.png|80]]\n\n![[missing.png]]\n\n![a blue block](figure.svg)\n\nAfter\n',
);
await writeFile(path.join(ideas, 'idea.md'), '# Idea\n\nFirst line\n\nLast line\n');
await writeFile(
  path.join(projects, 'figure.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="15"><rect width="30" height="15" fill="#36c"/></svg>\n',
);

await writeFile(path.join(projects, 'chart.html'), '<!doctype html><h3>Monthly</h3>\n');
await writeFile(
  path.join(projects, 'pages.md'),
  '# Pages\n\n![By month](chart.html)\n\n![gone.html](gone.html)\n\nEnd\n',
);

const files = new FileService(path.join(base, 'device'));
await files.init();
await files.register(root, '画像KB', 'personal');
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
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  const editor = page.locator('.ProseMirror');
  const shown = (locator: ReturnType<typeof editor.locator>) =>
    locator.evaluateAll((images) =>
      images.map((image) => (image as HTMLImageElement).naturalWidth),
    );

  // Embeds show the image beside the note or in its `_assets/`, at a width when given;
  // one that names nothing stays its text. An SVG figure shows in an embed and a block (#928).
  await page.getByRole('button', { name: 'projects', exact: true }).click();
  await page.getByRole('button', { name: 'plan', exact: true }).click();
  await expect(editor).toContainText('After');
  const embeds = editor.locator('.wiki-embed-image img');
  await expect.poll(() => shown(embeds)).toEqual([30, 10]);
  await expect(embeds.nth(1)).toHaveCSS('width', '80px');
  await expect(editor.locator('.wiki-embed.missing')).toHaveText('missing.png');

  // A click on an image shows it whole over the page: Escape or a click closes it,
  // and the note is unchanged.
  const zoom = page.locator('dialog.image-zoom');
  await embeds.first().click();
  await expect.poll(() => shown(zoom.locator('img'))).toEqual([30]);
  await page.keyboard.press('Escape');
  await expect(zoom).toHaveCount(0);
  const block = editor.locator('.milkdown-image-block img');
  await expect.poll(() => shown(block)).toEqual([30]);
  await block.click();
  await expect(zoom.locator('img')).toHaveAttribute('alt', 'a blue block');
  await zoom.getByRole('button', { name: '閉じる' }).click();
  await expect(zoom).toHaveCount(0);

  // An edit keeps the alt text and the embeds as written.
  await editor.getByText('After').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' edited');
  await expect
    .poll(() => readFile(path.join(projects, 'plan.md'), 'utf8'))
    .toBe(
      '# Plan\n\n![[figure.svg]]\n\n![[kept.png|80]]\n\n![[missing.png]]\n\n![a blue block](figure.svg)\n\nAfter edited\n',
    );

  // A `!` typed right before a wiki link makes it an embed at once, between two links too.
  await page.keyboard.press('Enter');
  await page.keyboard.type('[[figure.svg]][[Notes]]');
  await expect(editor.locator('.wiki-link:not(.wiki-embed)')).toHaveText(['figure.svg', 'Notes']);
  // The arrow chooses the link first, then stands before it.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('!');
  const typed = editor.locator('p', { has: page.locator('.wiki-embed', { hasText: 'Notes' }) });
  await expect(typed).toHaveText('figure.svgNotes');
  await page.keyboard.press('Home');
  await page.keyboard.type('!');
  await expect.poll(() => shown(typed.locator('.wiki-embed-image img'))).toEqual([30]);
  await expect(typed).toHaveText('Notes');
  await expect
    .poll(() => readFile(path.join(projects, 'plan.md'), 'utf8'))
    .toMatch(/\n\nAfter edited\n\n!\[\[figure\.svg\]\]!\[\[Notes\]\]\n$/);

  // An image pasted into a note whose folder has no `_assets/` makes one there and
  // shows where it was pasted.
  await page.getByRole('button', { name: 'ideas', exact: true }).click();
  await page.getByRole('button', { name: 'idea', exact: true }).click();
  await expect(editor).toContainText('Last line');
  await editor.getByText('First line').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const pasted = png(24, 12, [40, 120, 220]);
  await app.evaluate(
    async ({ clipboard, ClipboardItem }, bytes) => {
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
        }),
      ]);
    },
    [...pasted],
  );
  await page.keyboard.press('ControlOrMeta+V');
  await expect.poll(() => shown(editor.locator('img'))).toEqual([24]);
  await expect
    .poll(() => readFile(path.join(ideas, 'idea.md'), 'utf8'))
    .toMatch(/^# Idea\n\nFirst line\n\n!\[\]\(_assets\/image-[a-f0-9]{64}\.png\)\n\nLast line\n$/);
  const assets = await readdir(path.join(ideas, '_assets'));
  expect(assets).toHaveLength(1);
  expect(assets[0]).toMatch(/^image-[a-f0-9]{64}\.png$/);

  // A link to a page file draws the page; a missing one is a quiet line, with no banner.
  await page.getByRole('button', { name: 'projects', exact: true }).click();
  await page.getByRole('button', { name: 'projects', exact: true }).click();
  await page.getByRole('button', { name: 'pages', exact: true }).click();
  const pages = editor.locator('.page-block');
  await expect(pages).toHaveCount(2);
  await expect(pages.first().frameLocator('iframe').locator('h3')).toHaveText('Monthly');
  await expect(pages.first().locator('figcaption')).toHaveText('By month');
  await expect(pages.nth(1).locator('.html-frame-quiet')).toHaveText('gone.html');
  await expect(page.locator('.image-errors')).toHaveCount(0);

  // The page's own buttons: over the whole window until Escape, and on the stage by its path
  // from the note.
  const width = () =>
    pages
      .first()
      .locator('.html-frame')
      .evaluate((e) => e.clientWidth);
  const inNote = await width();
  await pages.first().hover();
  await pages.first().getByRole('button', { name: '全画面', exact: true }).click();
  await expect.poll(width).toBe(await page.evaluate(() => innerWidth));
  await page.keyboard.press('Escape');
  await expect.poll(width).toBe(inNote);
  await pages.first().hover();
  await pages.first().getByRole('button', { name: 'ステージで開く', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'chart.html' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const onStage = page.locator('#editor-main .html-frame');
  await expect(onStage.frameLocator('iframe').locator('h3')).toHaveText('Monthly');
  await expect(pages).toHaveCount(0);
  await page.getByRole('button', { name: 'pages', exact: true }).click();
  await expect(pages.first().frameLocator('iframe').locator('h3')).toHaveText('Monthly');

  // An edit elsewhere keeps the links as written, and a pasted .html file is kept in
  // `_assets/` and drawn where it was pasted.
  await editor.getByText('End').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['<!doctype html><h3>Pasted</h3>'], 'r.html', { type: 'text/html' }));
    document
      .querySelector('.ProseMirror')!
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
  });
  await expect(pages.nth(2).frameLocator('iframe').locator('h3')).toHaveText('Pasted');
  await expect
    .poll(() => readFile(path.join(projects, 'pages.md'), 'utf8'))
    .toMatch(
      /^# Pages\n\n!\[By month\]\(chart\.html\)\n\n!\[gone\.html\]\(gone\.html\)\n\nEnd\n\n!\[r\.html\]\(_assets\/page-[a-f0-9]{64}\.html\)\n$/,
    );

  expect(errors).toEqual([]);
  console.log(
    'Images UI smoke passed: embeds shown beside the note and from _assets at a width, a missing one as text, an image shown whole on a click and closed again, alt text kept through an edit, a link made an embed by the ! typed before it, a pasted image saved in a new _assets/ beside its note and shown where it was pasted, page files drawn in a note, one of them over the whole window and on the stage, and a pasted one kept in _assets/.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
