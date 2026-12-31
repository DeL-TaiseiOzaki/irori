import { _electron as electron } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileView } from '../src/domain/file-views';
import { phoneFile } from '../src/host/conversation-file';
import { LibraryStore } from '../src/host/page-libraries';
import type { ToFileView } from '../src/remote-control/file-view';
import { buildRemotePage } from '../website/remote/build';
import { startNetworkRelay } from '../tests/fixtures/network-relay';
import { expect, quit } from '../tests/fixtures/smoke';

/*
 * The page that shows a conversation's files on a phone (ADR 111), with real files made ready
 * as the desktop makes them, in a phone-sized window. The page and a frame that holds it are
 * served over loopback; nothing here reaches the network.
 */

const base = await mkdtemp(path.join(tmpdir(), 'irori file view UI '));
const artifacts = path.resolve('test-results');
await mkdir(artifacts, { recursive: true });

// What a page shown must never reach.
const reached: string[] = [];
const outside = http.createServer((request, response) => {
  reached.push(request.url ?? '');
  response.end('outside');
});
await new Promise<void>((resolve) => outside.listen(0, '127.0.0.1', resolve));
const away = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`;

const pageDir = path.join(base, 'remote-page');
const relay = await startNetworkRelay({ pageDir });
await buildRemotePage(pageDir, [relay.origin]);
await writeFile(
  path.join(pageDir, 'holder.html'),
  `<!doctype html><meta name="viewport" content="width=device-width"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style>
<iframe sandbox="allow-scripts" src="view/index.html"></iframe><script src="holder.js"></script>`,
);
await writeFile(
  path.join(pageDir, 'holder.js'),
  `window.heard = [];
const frame = document.querySelector('iframe');
addEventListener('message', (event) => { if (event.source === frame.contentWindow) heard.push(event.data); });
window.show = (open, pieces) => { for (const message of [open, ...pieces.map((data) => ({ irori: 'view-piece', data }))]) frame.contentWindow.postMessage(message, '*'); };`,
);

const picture = await readFile('assets/irori-icon-256.png');
const vault: Record<string, string | Uint8Array> = {
  'notes/計画.md': [
    '---',
    'title: 計画',
    'tags: [a, b]',
    '---',
    '# 計画',
    '',
    '本文 **強調** と [[別のノート|別ノート]]、[公式](https://example.com/a?b=1)。<!-- 見えない -->',
    '',
    '> [!warning] 注意',
    '> 期限は金曜です。',
    '',
    '![囲炉裏](図/icon%20a.png)',
    '',
    '![[icon b.png]]',
    '',
    '| 項目 | 値 |',
    '| --- | --- |',
    '| A | 1 |',
    '',
    '$$E = mc^2$$',
    '',
    '```mermaid',
    'graph TD; A-->B',
    '```',
    '',
    '- [x] 済み',
  ].join('\n'),
  'notes/図/icon a.png': picture,
  'icon b.png': picture,
  'site/index.html': `<!doctype html><html><head><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="script-src 'none'">
<link rel="stylesheet" href="css/main.css">
<script type="importmap">{"imports":{"kit/":"https://cdn.jsdelivr.net/npm/kit@1/"}}</script></head>
<body><h1>Site</h1><img id="still" src="img/a.png"><div id="out"></div>
<a id="link" href="https://example.com/x">link</a>
<iframe src="part.html"></iframe>
<script src="js/classic.js"></script><script type="module" src="js/app.js"></script></body></html>`,
  'site/part.html': '<!doctype html><p id="part">part</p><img src="img/a.png">',
  'site/css/main.css': '@import "more.css"; h1{background:url(../img/a.png)}',
  'site/css/more.css': 'h1{color:rgb(1, 2, 3)}',
  'site/img/a.png': picture,
  'site/data/d.json': '{"words":"from data"}',
  'site/js/classic.js': `localStorage.setItem('k','kept'); document.body.dataset.kept = localStorage.getItem('k');
const later = new Image(); later.id = 'later'; later.src = 'img/a.png'; document.body.append(later);`,
  'site/js/app.js': `import { word } from './lib/word.js'; import { lib } from 'kit/index.js';
const data = await (await fetch('data/d.json')).json();
document.getElementById('out').textContent = [word, lib, data.words].join(' / ');`,
  'site/js/lib/word.js': "import '../app2.js'; export const word = 'from module';",
  'site/js/app2.js': "import './lib/word.js';",
  'deck.html': `<!doctype html><html><head><style>body{margin:0}.s{width:1280px;height:720px;font-size:80px}</style></head>
<body><div class="s" id="s">Slide 1</div><script>let n=1;addEventListener('keydown',(e)=>{if(e.key==='ArrowRight')n++;if(e.key==='ArrowLeft')n--;document.getElementById('s').textContent='Slide '+n})</script></body></html>`,
  'leave.html': `<!doctype html><p id="here">here</p><img src="${away}/img"><link rel="stylesheet" href="${away}/css"><script src="${away}/js"></script>
<script>document.getElementById('here').textContent = 'ran';fetch('${away}/fetch').catch(()=>{});navigator.sendBeacon&&navigator.sendBeacon('${away}/beacon');
const f=document.createElement('iframe');f.src='${away}/frame';document.body.append(f);
try{top.location='${away}/top'}catch(_){}setTimeout(()=>{location.href='${away}/go'},300);</script>`,
  'values.csv': '名前,値\n"あ, い",1\n',
  'code.ts': 'export const a: number = 1;\n',
};
for (const name of ['sample.pdf', 'sample.docx', 'sample.pptx', 'sample.xlsx'])
  vault[name] = await readFile(path.join('tests/fixtures/viewers', name));
const libraries = new LibraryStore(
  async () =>
    new Response("export const lib = 'from library';", {
      headers: { 'content-type': 'text/javascript' },
    }),
);

const harness = path.join(base, 'phone.cjs');
await writeFile(
  harness,
  `const { app, BrowserWindow } = require('electron');
app.setPath('userData', ${JSON.stringify(path.join(base, 'profile'))});
app.whenReady().then(() => new BrowserWindow({ width: 390, height: 780, useContentSize: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }}).loadURL('about:blank'));
app.on('window-all-closed', () => app.quit());`,
);
const env = { ...process.env } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const phone = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '--lang=ja-JP',
    harness,
  ],
  env,
});
try {
  const mobile = await phone.firstWindow();
  mobile.setDefaultTimeout(20000);
  const errors: string[] = [];
  mobile.on('pageerror', (error) => errors.push(String(error)));
  const view = mobile.frameLocator('iframe');
  const page = view.frameLocator('.page-holder iframe');
  const heard = () =>
    mobile.evaluate(() => (window as unknown as { heard: { irori: string }[] }).heard);
  /** A file as the desktop sends it: what it is, then its bytes in pieces. */
  const ready = async (name: string) => {
    const file = await phoneFile(
      name,
      fileView(name)!,
      async (beside) => {
        const found = vault[beside];
        if (found === undefined) throw Error('Not there');
        return typeof found === 'string' ? new TextEncoder().encode(found) : new Uint8Array(found);
      },
      {
        image: (bytes) => ({ type: 'image/png', data: Buffer.from(bytes).toString('base64') }),
        libraries,
      },
    );
    const pieces: string[] = [];
    // An uneven piece, as the last one is.
    for (let at = 0; at < file.bytes.length; at += 50_001)
      pieces.push(Buffer.from(file.bytes.subarray(at, at + 50_001)).toString('base64'));
    const open: ToFileView = {
      irori: 'view-open',
      view: file.view,
      path: name,
      parts: file.parts,
      total: file.bytes.length,
      language: 'ja',
    };
    return { open, pieces };
  };
  const show = async (name: string) => {
    const { open, pieces } = await ready(name);
    await mobile.goto(`${relay.page}holder.html`);
    await expect.poll(async () => (await heard()).some((m) => m.irori === 'view-ready')).toBe(true);
    await mobile.evaluate(
      ([first, rest]) =>
        (window as unknown as { show(a: unknown, b: unknown): void }).show(first, rest),
      [open, pieces] as const,
    );
  };
  const shoot = (name: string) =>
    mobile.screenshot({ path: path.join(artifacts, `file-view-${name}.png`) });
  const drawn = (locator: ReturnType<typeof view.locator>) =>
    expect
      .poll(() => locator.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);

  await show('notes/計画.md');
  const note = view.locator('.note');
  await expect(note.getByRole('heading', { name: '計画' })).toBeVisible();
  await expect(note).toContainText('別ノート');
  await expect(note).not.toContainText('見えない');
  await expect(note).not.toContainText('[[');
  await expect(note.locator('.callout-warning')).toContainText('期限は金曜です。');
  await expect(note.locator('.katex').first()).toBeVisible();
  await expect(note.locator('.reply-diagram img')).toBeVisible();
  for (const name of ['囲炉裏', 'icon b.png'])
    await drawn(note.getByRole('img', { name, exact: true }));
  await shoot('note');
  await note.getByRole('link', { name: '公式' }).click();
  await expect
    .poll(async () => (await heard()).at(-1))
    .toEqual({
      irori: 'view-link',
      url: 'https://example.com/a?b=1',
    });

  await show('site/index.html');
  await expect(page.locator('#out')).toHaveText('from module / from library / from data');
  await expect(page.locator('body')).toHaveAttribute('data-kept', 'kept');
  await expect(page.locator('h1')).toHaveCSS('color', 'rgb(1, 2, 3)');
  await drawn(page.locator('#still'));
  await drawn(page.locator('#later'));
  await expect(page.frameLocator('iframe').locator('#part')).toHaveText('part');
  await drawn(page.frameLocator('iframe').locator('img'));
  // One made for phones is as wide as this one.
  await expect.poll(() => page.locator('body').evaluate(() => innerWidth)).toBe(390);
  // Drawn smaller or not, the frame leaves nothing beside it to scroll to.
  await expect
    .poll(() =>
      view
        .locator('.page-holder')
        .evaluate((holder) => [
          holder.scrollWidth - holder.clientWidth,
          holder.scrollHeight - holder.clientHeight,
        ]),
    )
    .toEqual([0, 0]);
  await shoot('page');
  await page.locator('#link').click();
  await expect
    .poll(async () => (await heard()).at(-1))
    .toEqual({
      irori: 'view-link',
      url: 'https://example.com/x',
    });

  // A deck made for a wide window is drawn whole, and turned with buttons for its keys.
  await show('deck.html');
  await expect(page.locator('#s')).toHaveText('Slide 1');
  await expect.poll(() => page.locator('body').evaluate(() => innerWidth)).toBe(1280);
  await expect
    .poll(async () => Math.round((await page.locator('#s').boundingBox())!.width))
    .toBeLessThanOrEqual(390);
  for (const [button, slide] of [
    ['次へ ›', 'Slide 2'],
    ['次へ ›', 'Slide 3'],
    ['‹ 前へ', 'Slide 2'],
  ]) {
    await view.getByRole('button', { name: button }).click();
    await expect(page.locator('#s')).toHaveText(slide);
  }
  await shoot('deck');

  // The last thing the page tries is to go away itself. Once that is refused, a request of
  // the window's own arrives, and it is the only one: what the page sent would be before it.
  await phone.evaluate(({ BrowserWindow }) => {
    const refused: string[] = [];
    Object.assign(globalThis, { refused });
    BrowserWindow.getAllWindows()[0].webContents.on('did-fail-load', (_event, _code, why, url) => {
      if (why === 'ERR_BLOCKED_BY_CSP') refused.push(url);
    });
  });
  await show('leave.html');
  await expect(page.locator('#here')).toHaveText('ran');
  await expect
    .poll(() => phone.evaluate(() => (globalThis as unknown as { refused: string[] }).refused))
    .toContain(`${away}/go`);
  await phone.evaluate(async ({ net }, url) => void (await net.fetch(url)), `${away}/control`);
  expect(reached).toEqual(['/control']);
  expect(mobile.url()).toBe(`${relay.page}holder.html`);

  await show('sample.pdf');
  await expect(view.locator('.pdf-page canvas').first()).toBeVisible();
  await expect(view.locator('.pdf-page .textLayer').first()).toContainText('資料ビューアーの試験');
  await shoot('pdf');
  const wide = async () => (await view.locator('.pdf-page').first().boundingBox())!.width;
  const before = await wide();
  await view.getByRole('button', { name: '拡大' }).click();
  await expect.poll(wide).toBeGreaterThan(before);

  await show('sample.docx');
  await expect(view.locator('section.docx').first()).toContainText('議事録 2026-09-26');
  // A sheet of paper is drawn as wide as the phone.
  await expect
    .poll(async () => (await view.locator('section.docx').first().boundingBox())!.width)
    .toBeLessThanOrEqual(390);
  await shoot('word');
  await show('sample.pptx');
  await expect(view.getByText(/枚のスライド/)).toBeVisible();
  await shoot('slides');
  await show('sample.xlsx');
  await expect(view.locator('.sheet-scroll table')).toBeVisible();
  await shoot('sheet');
  await show('values.csv');
  await expect(view.locator('table')).toContainText('あ, い');
  await show('code.ts');
  await expect(view.locator('.reply-code')).toContainText('export const a');
  await show('icon b.png');
  await drawn(view.locator('.image-view img'));

  // In the Android app the page stands by itself: the app speaks through the page's own window
  // and hears it by a bridge, which every frame has.
  await mobile.addInitScript({
    content: `window.said = [];
window.ReactNativeWebView = { postMessage: (text) => window.said.push(JSON.parse(text)) };`,
  });
  const site = await ready('site/index.html');
  await mobile.goto(`${relay.page}view/index.html`);
  const said = () => mobile.evaluate(() => (window as unknown as { said: unknown[] }).said);
  await expect.poll(said).toEqual([{ irori: 'view-ready' }]);
  await mobile.evaluate(
    ([open, pieces]) => {
      window.postMessage(open, location.origin);
      for (const data of pieces) window.postMessage({ irori: 'view-piece', data }, location.origin);
    },
    [site.open, site.pieces] as const,
  );
  const inApp = mobile.frameLocator('.page-holder iframe');
  await expect(inApp.locator('#out')).toHaveText('from module / from library / from data');
  await mobile.screenshot({ path: path.join(artifacts, 'file-view-app.png') });
  await inApp.locator('#link').click();
  await expect
    .poll(async () => (await said()).at(-1))
    .toEqual({ irori: 'view-link', url: 'https://example.com/x' });
  expect(errors).toEqual([]);
  console.log('File view UI smoke passed.');
} finally {
  await quit(phone);
  await relay.close();
  outside.close();
  await rm(base, { recursive: true, force: true });
}
