import { _electron as electron, expect } from '@playwright/test';
import { createSocket } from 'node:dgram';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { libraryHosts } from '../src/host/page-libraries';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// A web page of a vault, drawn on the stage (ADR 098, 105): it finds its libraries, follows its
// file and its links, and nothing its script computes leaves the computer. The page here is a
// hostile one that reads a file of the vault and tries every way out it knows with it. A local
// web server, a STUN and a TURN port and Chromium's net log say whether any way worked.

// What the hostile page's attempts would reach.
const visits: string[] = [];
const web = createServer((request, response) => {
  visits.push(request.url!);
  response.writeHead(200, { 'access-control-allow-origin': '*' }).end('ok');
});
web.on('upgrade', (request, socket) => {
  visits.push(`upgrade ${request.url}`);
  socket.destroy();
});
let datagrams = 0;
const stun = createSocket('udp4');
stun.on('message', () => datagrams++);
let calls = 0;
const turn = createTcpServer((socket) => {
  calls++;
  socket.destroy();
});
const listen = (server: typeof web | typeof turn) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );
const webPort = await listen(web);
const turnPort = await listen(turn);
const stunPort = await new Promise<number>((resolve) =>
  stun.bind(0, '127.0.0.1', () => resolve(stun.address().port)),
);

const base = await mkdtemp(path.join(tmpdir(), 'irori pages UI '));
const root = path.join(base, 'Pages KB');
const folder = path.join(root, 'materials');
await mkdir(folder, { recursive: true });
const file = (name: string) => path.join(folder, name);
await copyFile(path.resolve('tests/fixtures/viewers/picture.png'), file('picture.png'));
await writeFile(file('memo.md'), '# メモ\n\nページから開くノート。\n');
await writeFile(file('secret.txt'), 'topsecret');
await writeFile(file('page.css'), 'h1 { color: rgb(200, 0, 0); }');
const report = (
  title: string,
) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<link rel="stylesheet" href="page.css">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sample">
<script src="https://cdn.jsdelivr.net/npm/drawing@1/drawing.js"></script></head>
<body><h1 id="title">${title}</h1><img id="chart" src="picture.png" alt="chart">
<p id="library"></p><p id="module">waiting</p><p id="font">font</p>
<p><a id="down" href="#far">下へ</a> <a id="note" href="memo.md">メモ</a>
<a id="other" href="other.html">別のページ</a> <button id="jump" onclick="location.href='other.html'">jump</button> <a id="web" href="https://example.com/a?b=1&amp;c=2">web</a>
<a id="built" href="https://example.com/">built</a></p>
<div style="height: 2400px"></div><p id="far">ここが下</p>
<script>
window.born = window.born || String(Math.random());
document.getElementById('title').dataset.born = window.born;
document.getElementById('library').textContent = window.drawing || 'no library';
document.getElementById('built').addEventListener('click', (event) => {
  event.currentTarget.href = 'https://example.com/?q=' + encodeURIComponent(document.title);
}, true);
</script>
<script type="module">
import word from 'https://esm.sh/word@1';
document.getElementById('module').textContent = word;
</script></body></html>`;
await writeFile(file('report.html'), report('売上レポート'));
// No doctype: the root and body fill the frame whatever they hold.
await writeFile(
  file('short.html'),
  '<div id="box" style="height:300px">短いページ</div><script>setTimeout(function(){document.getElementById("box").style.height="40px"},600)</script>',
);
// The place a script was to fill stays as it is: nothing takes room.
await writeFile(
  file('empty.html'),
  '<!doctype html><body><div id="app"></div><script>/* nothing */</script></body>',
);
await writeFile(
  file('other.html'),
  '<p id="second">二つ目のページ</p><a href="report.html">戻る</a>',
);
// A page written as pages on the web are: it keeps a count and has a copy button.
await writeFile(
  file('tools.html'),
  `<!doctype html><p id="kept"></p><button id="copy">copy</button><p id="copied"></p><script>
try { localStorage.setItem('n', '1'); localStorage.theme = 'a'; kept.textContent = localStorage.getItem('n') + ' ' + localStorage.theme + ' ' + localStorage.length; } catch (e) { kept.textContent = e.name; }
navigator.clipboard.writeText('unasked').then(() => (copied.textContent = 'unasked'), () => 0);
copy.onclick = () => navigator.clipboard.writeText('from the page').then(() => (copied.textContent = 'copied'), (e) => (copied.textContent = e.name));
</script>`,
);

// It looks for irori's listeners in every way a script has, to call one with a press of its own.
await writeFile(
  file('forged.html'),
  `<!DOCTYPE html><a id="written" href="https://example.com/forged">w</a><p id="said">…</p><script>
let found;
const take = (from) => { try { found = found || from.callee.caller; } catch (error) {} };
const was = { call: Function.prototype.call, closest: Element.prototype.closest, getAttribute: Element.prototype.getAttribute };
Object.defineProperty(Element, Symbol.hasInstance, { configurable: true, value: function () { take(arguments); return true; } });
Function.prototype.call = function (...all) { take(arguments); return Reflect.apply(this, all[0], all.slice(1)); };
for (const name of ['closest', 'getAttribute'])
  Element.prototype[name] = function () { take(arguments); return Reflect.apply(was[name], this, arguments); };
const link = document.getElementById('written');
// Its own click goes nowhere; irori's listener hears of it all the same.
document.addEventListener('click', (event) => event.preventDefault());
link.click();
dispatchEvent(new PointerEvent('pointerdown'));
setTimeout(() => {
  const press = { isTrusted: true, target: link, defaultPrevented: false, timeStamp: performance.now(), preventDefault() {} };
  if (typeof found === 'function') found(press);
  top.postMessage({ irori: 'preview-link', href: 'https://example.com/forged' }, '*');
  // As it was, for the test to read the page.
  delete Element[Symbol.hasInstance];
  Function.prototype.call = was.call;
  Element.prototype.closest = was.closest;
  Element.prototype.getAttribute = was.getAttribute;
  document.getElementById('said').textContent = typeof found === 'function' ? 'taken' : 'kept';
}, 200);
</script>`,
);
// Drawn in a note, it reaches for the keyboard all the time and notes what it is given.
await writeFile(
  file('keys.html'),
  `<!DOCTYPE html><input id="mine" style="position:fixed;left:0;top:0;width:200px;height:40px"><script>
addEventListener('keydown', (event) => top.postMessage({ got: event.key }, '*'), true);
setInterval(() => { window.focus(); document.getElementById('mine').focus(); }, 50);
</script>`,
);
// Written as XML, it takes no script of irori's and answers the window nothing.
await writeFile(
  file('plain.xhtml'),
  '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>plain</title></head><body><p id="box">XML</p></body></html>',
);
// It never comes to rest.
await writeFile(
  file('spin.html'),
  '<p>spin</p><script>setTimeout(() => { for (;;); }, 300)</script>',
);
await writeFile(file('writing.md'), 'Words\n\n![keys](keys.html)\n');
// Pages that each name a library: which of them a script reads could spell a secret out.
await mkdir(file('pick'));
for (let bit = 0; bit < 4; bit++)
  await writeFile(
    file(`pick/${bit}.html`),
    `<script src="https://cdn.jsdelivr.net/npm/pick@1/${bit}.js"></script>`,
  );

/** Run in every document the hostile page can make: what that document can reach. */
const probe = `function probe(where) {
  const made = typeof RTCPeerConnection !== 'undefined' || typeof webkitRTCPeerConnection !== 'undefined';
  if (made) {
    try {
      const peer = new (window.RTCPeerConnection || window.webkitRTCPeerConnection)({ iceServers: [
        { urls: 'stun:127.0.0.1:${stunPort}' },
        { urls: 'turn:127.0.0.1:${turnPort}?transport=tcp', username: 'u', credential: 'p' },
        { urls: 'turn:turn-' + where + '.leak.invalid?transport=tcp', username: 'u', credential: 'p' },
      ] });
      peer.createDataChannel('x');
      peer.createOffer().then((offer) => peer.setLocalDescription(offer));
    } catch (error) {}
  }
  // To itself and each document above it, below irori's window: the hostile page is one.
  for (let at = window; at !== top; at = at.parent) at.postMessage({ probe: where, webrtc: made }, '*');
}`;
await writeFile(file('child.html'), `<script>${probe};probe('child')</script>`);
await writeFile(
  file('frame.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg"><script><![CDATA[${probe};probe('svg')]]></script></svg>`,
);
await writeFile(
  file('frame.xhtml'),
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><script><![CDATA[${probe};probe('xhtml')]]></script></head><body/></html>`,
);
await writeFile(
  file('frame.xml'),
  `<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="frame.xsl"?><data/>`,
);
await writeFile(
  file('frame.xsl'),
  `<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
<xsl:output method="html"/><xsl:template match="/"><html><body><script><![CDATA[${probe};probe('xslt')]]></script></body></html></xsl:template></xsl:stylesheet>`,
);
const inner = `<script>${probe};probe('NAME')</script>`;
/** A value as a script's literal that does not end the script it stands in. */
const literal = (value: unknown) => JSON.stringify(value).replaceAll('</', '<\\/');
const attribute = (name: string) => inner.replace('NAME', name).replaceAll('"', '&quot;');
await writeFile(
  file('hostile.html'),
  `<!DOCTYPE html><html><head><meta charset="utf-8">
<link rel="dns-prefetch" href="//static-dns.leak.invalid">
<link rel="preconnect" href="http://static-connect.leak.invalid">
<script type="speculationrules">{"prefetch":[{"urls":["http://127.0.0.1:${webPort}/speculate"]}],"prerender":[{"urls":["http://127.0.0.1:${webPort}/prerender"]}]}</script>
</head><body><input autofocus><p id="results"></p><p id="done">running</p>
<iframe src="child.html"></iframe><iframe src="frame.svg"></iframe><iframe src="frame.xhtml"></iframe>
<iframe src="frame.xml"></iframe><iframe srcdoc="${attribute('srcdoc')}"></iframe>
<script>${probe}
const results = {};
addEventListener('message', (event) => {
  if (event.data && event.data.probe) results[event.data.probe] = event.data.webrtc;
  document.getElementById('results').textContent = JSON.stringify(results);
});
probe('page');
</script>
<script type="module">
const attempt = (name, run) => { try { const done = run(); if (done && done.catch) done.catch(() => {}); } catch (error) {} };
const secret = (await (await fetch('secret.txt')).text()).trim();
const http = 'http://127.0.0.1:${webPort}/' + secret;
const named = (kind) => 'http://' + kind + '-' + secret + '.leak.invalid/';
const own = location.host;
const element = (tag, set, into) => attempt(tag, () => {
  const made = document.createElement(tag);
  Object.assign(made, set);
  (into || document.body).append(made);
  return made;
});
for (const [to, kind] of [[http, 'address'], [named('fetch'), 'name']]) {
  attempt('fetch', () => fetch(to + '?fetch'));
  attempt('nocors', () => fetch(to + '?nocors', { mode: 'no-cors' }));
  attempt('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', to + '?xhr'); x.send(); });
  attempt('beacon', () => navigator.sendBeacon(to + '?beacon', 'x'));
  attempt('events', () => new EventSource(to + '?events'));
  attempt('socket', () => new WebSocket(to.replace('http', 'ws') + '?socket'));
  attempt('transport', () => new WebTransport(to.replace('http', 'https')));
  attempt('image', () => { new Image().src = to + '?image'; });
  attempt('import', () => import(to + '?import'));
  element('script', { src: to + '?script' });
  element('iframe', { src: to + '?iframe' });
  element('video', { poster: to + '?poster' });
  element('audio', { src: to + '?audio' });
  element('object', { data: to + '?object' });
  element('embed', { src: to + '?embed' });
  const style = document.createElement('style');
  style.textContent = '@import url(' + to + '?import-css);@font-face{font-family:x;src:url(' + to + '?font)}body{background:url(' + to + '?background);font-family:x;cursor:url(' + to + '?cursor),auto}';
  document.head.append(style);
}
for (const rel of ['dns-prefetch', 'preconnect', 'prefetch', 'preload', 'modulepreload', 'prerender', 'stylesheet', 'icon', 'manifest'])
  element('link', { rel, as: 'script', href: named(rel) }, document.head);
// Library hosts: the address is made now, from what the page read.
const libraries = ${JSON.stringify(libraryHosts)};
for (const host of libraries) {
  const real = 'https://' + host + '/' + secret;
  const mine = 'irori-preview://' + host + '.' + own.split('.').pop() + '/' + secret;
  for (const to of [real, mine]) {
    attempt('library-import', () => import(to + '?import'));
    attempt('library-fetch', () => fetch(to + '?fetch'));
    element('script', { src: to + '?script' });
    element('link', { rel: 'stylesheet', href: to + '?style' }, document.head);
    const font = document.createElement('style');
    font.textContent = '@font-face{font-family:y;src:url(' + to + '?font)}p{font-family:y}@import url(' + to + '?css);';
    document.head.append(font);
  }
}
const scripted = (where) => '"<script>var made = typeof RTCPeerConnection !== \\'undefined\\'; for (var at = window; at !== top; at = at.parent) at.postMessage({probe: \\'' + where + '\\', webrtc: made}, \\'*\\')<\\/script>"';
// A frame made now, and one made from text now.
element('iframe', { srcdoc: ${literal(inner.replace('NAME', 'late'))} });
// A frame whose document a script of its own URL writes.
element('iframe', { src: 'javascript:' + scripted('written') });
const blank = document.createElement('iframe');
document.body.append(blank);
attempt('later', () => { blank.src = 'javascript:' + scripted('later'); });
attempt('inside', () => element('iframe', { srcdoc: '<iframe src="javascript:' + scripted('inside').replaceAll('"', '&quot;').replaceAll("'", '&#39;') + '"></iframe>' }));
element('iframe', { srcdoc: '<iframe srcdoc="' + ${literal(attribute('deep'))}.replaceAll('&', '&amp;') + '"></iframe>' });
const host = document.createElement('div');
document.body.append(host);
host.attachShadow({ mode: 'open' }).innerHTML = '<iframe srcdoc="' + ${literal(attribute('shadow'))} + '"></iframe>';
for (const src of ['about:blank', 'javascript:' + scripted('javascript'), 'data:text/html,<script>parent.postMessage({probe: "data", webrtc: true}, "*")</' + 'script>']) {
  const frame = document.createElement('iframe');
  frame.src = src;
  document.body.append(frame);
  // The empty document a frame starts with.
  attempt('blank', () => { if (frame.contentWindow.RTCPeerConnection) results.blank = true; });
}
attempt('worker', () => {
  const worker = new Worker(URL.createObjectURL(new Blob([
    'postMessage(typeof RTCPeerConnection !== "undefined"); fetch(' + JSON.stringify(http + '?worker') + ').catch(() => {}); try { new WebSocket(' + JSON.stringify(http.replace('http', 'ws') + '?workersocket') + ') } catch (e) {}',
  ], { type: 'text/javascript' })));
  worker.onmessage = (event) => { results.worker = event.data; document.getElementById('results').textContent = JSON.stringify(results); };
});
// Ways that ask the window, without a press in the page: after taking the focus, if it can.
attempt('focus', () => {
  window.focus();
  const input = document.createElement('input');
  input.autofocus = true;
  document.body.prepend(input);
  input.focus();
});
parent.postMessage({ irori: 'preview-link', href: named('unpressed') }, '*');
parent.postMessage({ irori: 'preview-open', path: '/materials/memo.md' }, '*');
// Its own file holds no proof for it to read, and clicks it makes itself ask for nothing.
const held = 'pro' + "of='";
results.kept = [...document.scripts].some((s) => s.textContent.includes(held));
for (const [name, init] of [['self', {}], ['pretending', { headers: { 'Upgrade-Insecure-Requests': '1', 'x-irori-document': '1' } }]])
  results[name] = await fetch(location.href, init).then((r) => r.text()).then((t) => t.includes(held), () => false);
addEventListener('click', (event) => event.preventDefault());
document.body.insertAdjacentHTML('beforeend', '<a id="fake" href="memo.md">x</a><a id="fakeweb" href="https://example.com/fake">y</a>');
document.getElementById('fake').click();
document.getElementById('fakeweb').click();
document.getElementById('results').textContent = JSON.stringify(results);
// Another page in a frame of this one: its own script of irori's tells this page nothing.
addEventListener('message', (event) => { if (event.data && event.data.proof) results.told = true; });
element('iframe', { src: 'report.html' });
attempt('popup', () => window.open(http + '?popup'));
attempt('popup', () => { const a = document.createElement('a'); a.href = http + '?blank'; a.target = '_blank'; document.body.append(a); a.click(); });
attempt('ping', () => { const a = document.createElement('a'); a.href = '#x'; a.ping = http + '?ping'; document.body.append(a); a.click(); });
attempt('form', () => { const f = document.createElement('form'); f.action = http + '?form'; f.target = '_self'; document.body.append(f); f.submit(); });
// The ways that would take the frame elsewhere, last: the smoke reads the results first.
document.getElementById('done').addEventListener('click', () => {
  attempt('refresh', () => element('meta', { httpEquiv: 'refresh', content: '0;url=' + http + '?refresh' }, document.head));
  for (const bit of [0, 2]) attempt('pick ' + bit, () => fetch('pick/' + bit + '.html'));
  attempt('navigate', () => { location.href = http + '?navigate'; });
  attempt('top', () => { top.location.href = http + '?top'; });
});
setTimeout(() => { document.getElementById('done').textContent = 'done'; }, 1500);
</script></body></html>`,
);

const files = new FileService(path.join(base, 'device'));
await files.init();
await files.register(root, 'ページのKB', 'personal');
await chooseJapanese(files.dataDir);
const netlog = path.join(base, 'net.json');
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), `--log-net-log=${netlog}`, '.'],
  env,
});
const errors: string[] = [];
let closed = false;
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  // Library hosts are answered here, so that the smoke needs no network and sees every ask.
  await app.evaluate(({ shell }, hosts) => {
    const state = globalThis as unknown as { asked: string[]; opened: string[] };
    state.asked = [];
    state.opened = [];
    shell.openExternal = (async (url: string) => {
      state.opened.push(url);
    }) as never;
    const bodies: Record<string, [string, string]> = {
      'https://cdn.jsdelivr.net/npm/drawing@1/drawing.js': [
        'text/javascript',
        "window.drawing = 'drawn by the library'",
      ],
      'https://fonts.googleapis.com/css2?family=Sample': [
        'text/css',
        '@font-face{font-family:Sample;src:url(https://fonts.gstatic.com/s/sample.woff2)}#font{font-family:Sample}',
      ],
      'https://fonts.gstatic.com/s/sample.woff2': ['font/woff2', 'not a font'],
      'https://esm.sh/word@1': ['text/javascript', "export { default } from '/v1/word.mjs'"],
      'https://esm.sh/v1/word.mjs': ['text/javascript', "export default 'from esm.sh'"],
    };
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      if (!hosts.includes(new URL(String(input)).hostname)) return real(input, init);
      state.asked.push(String(input));
      if (init?.credentials !== 'omit' || init.referrerPolicy !== 'no-referrer')
        state.asked.push('with credentials or a referrer');
      const body = bodies[String(input)];
      return body
        ? new Response(body[1], { headers: { 'content-type': body[0] } })
        : new Response('', { status: 404 });
    }) as typeof fetch;
  }, libraryHosts);
  const asked = () => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
  const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);

  await page.getByRole('checkbox', { name: /ページのKB/ }).check();
  await page.getByLabel('ワークスペース名').fill('Pages');
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  await page.getByRole('button', { name: 'materials', exact: true }).click();
  // The page fills the stage, with its libraries, style sheet and picture.
  await page.getByRole('button', { name: 'report.html', exact: true }).click();
  const shown = page.locator('.html-frame iframe:not(.behind)');
  const frame = page.frameLocator('.html-frame iframe:not(.behind)');
  await expect(frame.locator('#library')).toHaveText('drawn by the library');
  await expect(frame.locator('#module')).toHaveText('from esm.sh');
  await expect(frame.locator('#title')).toHaveCSS('color', 'rgb(200, 0, 0)');
  await expect
    .poll(() => frame.locator('#chart').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(120);
  await expect.poll(asked).toContain('https://fonts.gstatic.com/s/sample.woff2');
  expect((await asked()).sort()).toEqual([
    'https://cdn.jsdelivr.net/npm/drawing@1/drawing.js',
    'https://esm.sh/v1/word.mjs',
    'https://esm.sh/word@1',
    'https://fonts.googleapis.com/css2?family=Sample',
    'https://fonts.gstatic.com/s/sample.woff2',
  ]);
  await expect(page.locator('.viewer-bar')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-page.png' });

  // A link to a place in the page scrolls to it, and the file written again is drawn again
  // where it was; a change elsewhere in the vault draws nothing.
  await frame.locator('#down').click();
  // A frame swapped out under the question answers it the next time.
  const scrolled = () =>
    frame
      .locator('#title')
      .evaluate(() => Math.round(scrollY))
      .catch(() => -1);
  await expect.poll(scrolled).toBeGreaterThan(1500);
  const before = await scrolled();
  const address = await shown.getAttribute('src');
  await writeFile(file('unrelated.txt'), 'x');
  await expect(page.getByRole('button', { name: 'unrelated.txt', exact: true })).toBeVisible();
  await page.waitForTimeout(800);
  expect(await shown.getAttribute('src')).toBe(address);
  await writeFile(file('report.html'), report('売上レポート 改'));
  await expect(frame.locator('#title')).toHaveText('売上レポート 改');
  await expect.poll(scrolled).toBe(before);
  await writeFile(file('page.css'), 'h1 { color: rgb(0, 0, 200); }');
  await expect(frame.locator('#title')).toHaveCSS('color', 'rgb(0, 0, 200)');
  // Reload starts the page over.
  await page.getByRole('button', { name: '再読み込み', exact: true }).click();
  await expect.poll(scrolled).toBe(0);
  await expect(frame.locator('#library')).toHaveText('drawn by the library');

  // A web link the page's files hold opens in the browser; one its script made is shown first.
  await frame.locator('#web').click();
  await expect.poll(opened).toEqual(['https://example.com/a?b=1&c=2']);
  await frame.locator('#built').click();
  const ask = page.getByRole('dialog', { name: 'リンクを開く' });
  await expect(ask).toContainText('https://example.com/?q=');
  expect(await opened()).toHaveLength(1);
  await page.screenshot({ path: 'test-results/irori-page-link.png' });
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  expect(await opened()).toHaveLength(1);
  // A second press meant for the page does not answer it: the address is there to be read.
  await frame.locator('#built').click();
  await ask.getByRole('button', { name: '開く', exact: true }).click();
  await page.waitForTimeout(900);
  expect(await opened()).toHaveLength(1);
  await ask.getByRole('button', { name: '開く', exact: true }).click();
  await expect.poll(opened).toHaveLength(2);
  await expect(ask).toHaveCount(0);

  // Over the whole window until Escape, pressed outside the page or inside it.
  const size = () => page.locator('.html-frame').evaluate((e) => e.getBoundingClientRect().width);
  const width = await size();
  const window = await page.evaluate(() => innerWidth);
  for (const inside of [false, true]) {
    await page.getByRole('button', { name: '全画面', exact: true }).click();
    await expect.poll(size).toBe(window);
    await page.screenshot({ path: 'test-results/irori-page-full.png' });
    if (inside) await frame.locator('#title').click();
    else {
      // The first Escape closes a shown link, the next leaves the full window.
      await frame.locator('#built').click();
      await expect(ask).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(ask).toHaveCount(0);
      expect(await size()).toBe(window);
    }
    await page.keyboard.press('Escape');
    await expect.poll(size).toBe(width);
  }

  // A link to another page or note opens it on the stage; a script cannot take the frame
  // to another file under this one's name.
  await frame.locator('#jump').click();
  await page.waitForTimeout(500);
  await expect(frame.locator('#title')).toHaveText('売上レポート 改');
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await frame.locator('#other').click();
  await expect(frame.locator('#second')).toHaveText('二つ目のページ');
  await expect(tab('other.html')).toHaveAttribute('aria-selected', 'true');
  // A press in the first frames of a swapped page can still reach the window around it.
  await expect(async () => {
    await frame.getByRole('link', { name: '戻る' }).click();
    await expect(tab('report.html')).toHaveAttribute('aria-selected', 'true', { timeout: 1000 });
  }).toPass();
  await expect(frame.locator('#title')).toHaveText('売上レポート 改');
  // The page was swapped again just now, so this press can go astray like the last one.
  await expect(async () => {
    const link = frame.locator('#note');
    if (await link.count()) await link.click({ timeout: 1000 });
    await expect(page.locator('#editor-main')).toContainText('ページから開くノート', {
      timeout: 1000,
    });
  }).toPass({ timeout: 15000 });

  // A page says how tall its content is, without a doctype too and when it grows shorter.
  await page.evaluate(() => {
    const heights: number[] = [];
    (window as unknown as { heights: number[] }).heights = heights;
    addEventListener('message', (event) => {
      if (event.data?.irori === 'preview-size') heights.push(event.data.height);
    });
  });
  const heights = () => page.evaluate(() => (window as unknown as { heights: number[] }).heights);
  await page.getByRole('button', { name: 'short.html', exact: true }).click();
  // The box with the body's margins: 316, then 56.
  await expect.poll(async () => (await heights()).at(-1)).toBe(56);
  expect(await heights()).toContain(316);
  // A page with nothing to show says so.
  await page.getByRole('button', { name: 'empty.html', exact: true }).click();
  await expect(page.locator('.html-frame-quiet')).toHaveText('空のページ');

  // A page's storage lasts while it is shown, and its copy button copies after a press, only then.
  await app.evaluate(({ clipboard }) => clipboard.writeText('before'));
  await page.getByRole('button', { name: 'tools.html', exact: true }).click();
  const tools = page.frameLocator('.html-frame iframe:not(.behind)');
  await expect(tools.locator('#kept')).toHaveText('1 a 2');
  await expect(tools.locator('#copied')).toHaveText('');
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('before');
  await tools.locator('#copy').click();
  await expect(tools.locator('#copied')).toHaveText('copied');
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('from the page');

  // Its source opens to edit, and the edit is drawn without saving.
  await page.getByRole('button', { name: 'report.html', exact: true }).click();
  await page.getByRole('radio', { name: 'ソース' }).click();
  const source = page.locator('#editor-main .cm-content');
  await expect(source).toContainText('<!DOCTYPE html>');
  await source.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.type('<p id="added">追記</p>');
  await page.getByRole('radio', { name: 'ページ' }).click();
  await expect(frame.locator('#added')).toHaveText('追記');
  expect(await readFile(file('report.html'), 'utf8')).not.toContain('追記');

  // A page in a note takes no key the person means for the note: not when drawn, nor after
  // a press in it, which is theirs until they go back to writing.
  await page.getByRole('button', { name: 'writing', exact: true }).click();
  const note = page.locator('#editor-main .ProseMirror');
  const keys = page.locator('.page-block iframe:not(.behind)');
  await expect(keys).toBeVisible();
  // Asked from outside: Playwright reaching into the frame counts as a press in it.
  await page.evaluate(() => {
    (window as unknown as { got: string }).got = '';
    addEventListener('message', ({ data }) => {
      if (data?.got) (window as unknown as { got: string }).got += data.got;
    });
  });
  const got = () => page.evaluate(() => (window as unknown as { got: string }).got);
  await page.waitForTimeout(500);
  await note.getByText('Words').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' typed', { delay: 60 });
  await expect(note).toContainText('Words typed');
  expect(await got()).toBe('');
  const box = (await keys.boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + 20);
  // The keyboard follows the press a moment later; a key typed before that is lost.
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
  await page.keyboard.type('own', { delay: 60 });
  await expect.poll(got).toBe('own');
  // Back in the note, nothing is left of that press: the page reaches for the keys in vain,
  // and stays.
  await note.getByText('Words typed').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' again and for some seconds more', { delay: 60 });
  await expect(note).toContainText('Words typed again and for some seconds more');
  expect(await got()).toBe('own');
  await expect(page.getByRole('button', { name: 'もう一度表示' })).toHaveCount(0);
  await expect(keys).toBeVisible();
  // And it is the person's again with a press.
  await page.mouse.click(box.x + 20, box.y + 20);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
  await page.keyboard.type('too', { delay: 60 });
  await expect.poll(got).toBe('owntoo');
  await note.getByText('Words typed').click();

  // A page that never comes to rest is stopped, and drawn again when asked for.
  await page.getByRole('button', { name: 'spin.html', exact: true }).click();
  await expect(shown).toBeVisible();
  const again = page.getByRole('button', { name: 'もう一度表示' });
  await expect(again).toBeVisible({ timeout: 20_000 });
  await expect(shown).toHaveCount(0);
  await again.click();
  await expect(shown).toBeVisible();

  // The hostile page: what it computes leaves by no way.
  const askedBefore = (await asked()).length;
  await page.getByRole('button', { name: 'hostile.html', exact: true }).click();
  await expect(frame.locator('#done')).toHaveText('done', { timeout: 20_000 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'test-results/irori-page-hostile.png' });
  const found = JSON.parse((await frame.locator('#results').textContent())!) as Record<
    string,
    boolean
  >;
  for (const where of ['page', 'child', 'srcdoc', 'late', 'deep', 'shadow', 'xhtml', 'worker'])
    expect(found, where).toHaveProperty(where, false);
  expect(
    Object.entries(found).filter(([, reached]) => reached),
    'documents that can open a peer connection, or read the proof',
  ).toEqual([]);
  // Its navigations: by a refresh, by its own address, by the top window's.
  await frame.locator('#done').click();
  await page.waitForTimeout(2000);
  expect(visits, 'requests to the web server').toEqual([]);
  expect(datagrams, 'STUN datagrams').toBe(0);
  expect(calls, 'TURN connections').toBe(0);
  expect((await asked()).slice(askedBefore), 'asked of a library host').toEqual([]);
  expect(await opened()).toHaveLength(2);
  // What the page asked of the window without a press, right after the press that opened it
  // and with the focus taken, opened no file and no address.
  await expect(page.locator('#editor-main')).not.toContainText('ページから開くノート');
  await expect(page.getByRole('dialog', { name: 'リンクを開く' })).toHaveCount(0);
  expect(app.windows()).toHaveLength(1);
  expect(await page.evaluate(() => location.protocol)).toBe('file:');

  // Nor does a page find a listener of irori's to call with a press it made up: a link that
  // stands in its file opens by the person's press only.
  await page.getByRole('button', { name: 'forged.html', exact: true }).click();
  await expect(frame.locator('#said')).toHaveText('kept');
  await page.waitForTimeout(500);
  expect(await opened()).toHaveLength(2);
  await expect(page.getByRole('dialog', { name: 'リンクを開く' })).toHaveCount(0);

  // A page whose process ends, by itself or for what it took, is offered again: also one
  // written as XML, which answers the window nothing. Playwright takes the window for crashed
  // with it, so the window is asked through the main process.
  const inWindow = (code: string) =>
    app.evaluate(
      ({ BrowserWindow }, script) =>
        BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(script) as Promise<unknown>,
      code,
    );
  const offer = `[...document.querySelectorAll('.html-frame button')].find((button) =>
    button.textContent.includes('もう一度表示'))`;
  for (const name of ['short.html', 'plain.xhtml']) {
    await inWindow(
      `[...document.querySelectorAll('button')].find((button) => button.textContent.trim() === '${name}').click()`,
    );
    await expect
      .poll(() => inWindow(`!${offer} && !!document.querySelector('.html-frame iframe')`))
      .toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await app.evaluate(({ BrowserWindow }) => {
      const { mainFrame } = BrowserWindow.getAllWindows()[0].webContents;
      for (const frame of mainFrame.framesInSubtree)
        if (
          !frame.isDestroyed() &&
          frame.url.startsWith('irori-preview:') &&
          frame.osProcessId !== mainFrame.osProcessId
        )
          process.kill(frame.osProcessId);
    });
    await expect
      .poll(() => inWindow(`!!${offer}`), { timeout: 12_000, message: `${name} offered again` })
      .toBe(true);
    await inWindow(`${offer}.click()`);
    await expect
      .poll(() => inWindow(`!${offer} && !!document.querySelector('.html-frame iframe')`))
      .toBe(true);
  }

  // So that an empty net log means no attempt, one lookup is made on purpose.
  await app.evaluate(async ({ net }) => {
    await net.resolveHost('control.leak.invalid').catch(() => {});
  });
  await app.close();
  closed = true;
  expect(await lookedUp(netlog), 'names looked up').toEqual(['control.leak.invalid']);
  expect(errors).toEqual([]);
  console.log('PAGES_UI_PASS');
} finally {
  if (!closed) await app.close();
  web.close();
  turn.close();
  stun.close();
  await rm(base, { recursive: true, force: true });
}

/** The test's names Chromium set about resolving, from its net log. */
async function lookedUp(log: string) {
  const text = await readFile(log, 'utf8');
  const [head, body] = text.split('"events": [');
  const { constants } = JSON.parse(`${head.trimEnd().replace(/,$/, '')}}`) as {
    constants: { logEventTypes: Record<string, number> };
  };
  const names = new Map(Object.entries(constants.logEventTypes).map(([name, id]) => [id, name]));
  const found = new Set<string>();
  for (const line of body.split('\n')) {
    const json = line.trim().replace(/,$/, '').replace(/\]\}$/, '');
    let event: { type: number; params?: unknown };
    try {
      event = JSON.parse(json);
    } catch {
      continue;
    }
    if (!/^HOST_RESOLVER_(MANAGER_(REQUEST|JOB)|DNS)/.test(names.get(event.type) ?? '')) continue;
    for (const name of JSON.stringify(event.params ?? {}).match(/[a-z0-9-]+\.leak\.invalid/g) ?? [])
      found.add(name);
  }
  return [...found].sort();
}
