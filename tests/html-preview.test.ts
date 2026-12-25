import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  HtmlPreviews,
  previewContentType,
  previewPath,
  previewPolicy,
  withPageScript,
} from '../src/host/html-preview';
import { readPreviewBytes } from '../src/host/files';
import { LibraryStore } from '../src/host/page-libraries';
import { htmlPreviewPattern, viewerKind, opensInIrori } from '../src/domain/viewers';

const scope = '00000000-0000-4000-8000-000000000001';
const noLibraries = new LibraryStore(async () => new Response('', { status: 404 }));

test('A web page opens as text in the editor, with a preview beside its source (ADR 098)', () => {
  for (const name of ['index.html', 'docs/Report.HTM', 'page.xhtml'])
    assert.ok(htmlPreviewPattern.test(name) && opensInIrori(name) && !viewerKind(name));
  for (const name of ['note.md', 'style.css', 'html.txt'])
    assert.ok(!htmlPreviewPattern.test(name));
});

test("A preview serves the editor's text, and the vault's other files under its own address", async () => {
  const previews = new HtmlPreviews(noLibraries);
  const reads: string[] = [];
  const read = async (owner: number, scopeId: string, file: string) => {
    reads.push(`${owner}:${scopeId}:${file}`);
    if (file.endsWith('missing.png')) throw Error('ENOENT');
    if (file.endsWith('.html')) return new TextEncoder().encode('<p>other</p>');
    return new Uint8Array([1, 2, 3]);
  };
  const { address, proof } = await previews.show(
    7,
    scope,
    'reports/日本語 page.html',
    '<html><head></head><body>unsaved</body></html>',
    'a',
    read,
  );
  const url = new URL(address);
  assert.equal(url.protocol, 'irori-preview:');
  assert.match(url.hostname, /^[0-9a-f]{32}$/);
  assert.equal(previewPath(url.pathname), 'reports/日本語 page.html');

  const page = await previews.respond(address, read, true);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  const policy = page.headers.get('content-security-policy')!;
  assert.match(policy, /connect-src irori-preview:\/\/[0-9a-f]{32} /);
  // Libraries come from irori's own copies, so no address of the network is admitted.
  assert.ok(!/https?:/.test(policy), 'the network is never admitted');
  assert.match(policy, /script-src [^;]*irori-preview:\/\/esm\.sh\.[0-9a-f]{32}/);
  assert.ok(!/(connect|img|frame)-src [^;]*esm\.sh/.test(policy));
  const body = await page.text();
  assert.match(body, /^<script>.*<\/script><html><head><\/head><body>unsaved<\/body>/s);
  // The drawn page holds the proof a press is told with: no script may read it as a file,
  // and what a script reads of the page holds none.
  assert.ok(body.includes(proof));
  assert.equal(page.headers.get('access-control-allow-origin'), null);
  const fetched = await previews.respond(address, read);
  assert.equal(fetched.headers.get('access-control-allow-origin'), '*');
  assert.ok(!(await fetched.text()).includes(proof));
  assert.deepEqual(reads, [], 'the page itself is the text given, not the file on disk');

  // Relative addresses resolve within the vault, as on the web.
  const image = await previews.respond(new URL('../assets/chart.png', address).href, read);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.deepEqual(reads, [`7:${scope}:assets/chart.png`]);
  // Another page of the vault is served too, with the same link handling.
  const other = await previews.respond(new URL('other.html', address).href, read, true);
  assert.match(await other.text(), /^<script>.*<\/script><p>other<\/p>$/s);
  assert.equal((await previews.respond(new URL('missing.png', address).href, read)).status, 404);

  // A later call replaces the text under the same address with a new revision.
  const { address: next } = await previews.show(
    7,
    scope,
    'reports/日本語 page.html',
    'second',
    'a',
    read,
  );
  assert.equal(new URL(next).hostname, url.hostname);
  assert.notEqual(next, address);
  assert.match(await (await previews.respond(next, read)).text(), /second$/);

  // Another window's slot of the same name is another preview.
  const other8 = await previews.show(8, scope, 'reports/日本語 page.html', 'there', 'a', read);
  const elsewhere = other8.address;
  assert.notEqual(other8.proof, proof);
  assert.notEqual(new URL(elsewhere).hostname, url.hostname);

  previews.close(7, 'a');
  assert.equal((await previews.respond(next, read)).status, 404);
  previews.forget(8);
  assert.equal((await previews.respond(elsewhere, read)).status, 404);
});

test('A preview address never names a file outside its vault, nor an unknown preview', async () => {
  const previews = new HtmlPreviews(noLibraries);
  const read = async () => new Uint8Array([0]);
  const { address } = await previews.show(1, scope, 'index.html', 'x', 'slot', read);
  const token = new URL(address).hostname;
  for (const pathname of [
    '/',
    '/a//b',
    '/%2e%2e/secret',
    '/a%2Fb',
    '/a%5Cb',
    '/a%00b',
    '/%E0%A4%A',
  ])
    assert.equal(previewPath(pathname), undefined, pathname);
  assert.equal(
    (await previews.respond(`irori-preview://${token}/%2e%2e%2fsecret`, read)).status,
    404,
  );
  assert.equal(
    (await previews.respond(`irori-preview://${'0'.repeat(32)}/index.html`, read)).status,
    404,
  );
  assert.equal((await previews.respond('https://example.com/index.html', read)).status, 404);
  await assert.rejects(previews.show(1, scope, 'notes.md', 'x', 'slot', read));
  await assert.rejects(previews.show(1, scope, '../outside.html', 'x', 'slot', read));
});

test('A page keeps its address until its words or a file it loaded change', async () => {
  const previews = new HtmlPreviews(noLibraries);
  const files = new Map([['style.css', 'a {}']]);
  const read = async (_owner: number, _scope: string, file: string) => {
    const text = files.get(file);
    if (text === undefined) throw Error('ENOENT');
    return new TextEncoder().encode(text);
  };
  const show = async () =>
    (await previews.show(1, scope, 'index.html', 'page', 'slot', read)).address;
  const first = await show();
  await previews.respond(new URL('style.css', first).href, read);
  await previews.respond(new URL('later.png', first).href, read);
  assert.equal(await show(), first);
  // A file the page does not load changes nothing.
  files.set('other.css', 'b {}');
  assert.equal(await show(), first);
  files.set('style.css', 'a { color: red }');
  const second = await show();
  assert.notEqual(second, first);
  assert.equal(await show(), second);
  // A file the page asked for and did not find is drawn once it is there.
  await previews.respond(new URL('later.png', second).href, read);
  files.set('later.png', 'now');
  assert.notEqual(await show(), second);
});

test("irori's script stands before anything a page can run, and keeps its document mode", () => {
  const at = (html: string) => withPageScript(html, 'p').indexOf('<script>(function');
  assert.equal(at('<!DOCTYPE html><html lang="ja"><head><title>t</title>'), 15);
  assert.equal(at('<!doctype html>\n<p>no head</p>'), 15);
  assert.equal(at('\ufeff <!-- made --> <!DOCTYPE html><p>b</p>'), 31);
  assert.equal(at('<html><body>b</body></html>'), 0);
  assert.equal(at('<p>fragment</p>'), 0);
  // What XML begins with is a comment to HTML, up to its first `>`.
  assert.equal(at('<?xml version="1.0"?>\n<!DOCTYPE html><p>b</p>'), 37);
  assert.equal(at('<?a><script>a()</script>?><!doctype html>'), 0);
  // Comments of dashes alone, or with more of them, are comments still.
  assert.equal(at('<!--><!---><!---- x ----><!----><!doctype html><p>b</p>'), 47);
  // A script before the head, or one a parser does not take for part of a comment, is after.
  assert.equal(at('<!doctype html><script>a()</script><head>'), 15);
  for (const sly of [
    '<!--><script>a()</script>--><!doctype html>',
    '<!---><script>a()</script>--><!doctype html>',
    '<!-- x --!><script>a()</script>--><!doctype html>',
  ])
    assert.equal(at(sly), 0, sly);
});

test('A page is answered a few requests at a time, and ended when it asks without rest', async () => {
  const ended: string[] = [];
  const previews = new HtmlPreviews(noLibraries, (token) => ended.push(token));
  let reading = 0;
  let most = 0;
  const read = async () => {
    most = Math.max(most, ++reading);
    await new Promise((resolve) => setTimeout(resolve, 2));
    reading--;
    return new Uint8Array(3 * 1024 * 1024);
  };
  const { address } = await previews.show(1, scope, 'a.html', '<p>x</p>', 'slot', read);
  const ask = (name: string) => previews.respond(new URL(name, address).href, read);
  const many = await Promise.all(Array.from({ length: 40 }, (_, n) => ask(`${n}.png`)));
  assert.ok(most <= 4, String(most));
  for (const answer of many) {
    assert.equal(answer.status, 200);
    assert.equal((await answer.arrayBuffer()).byteLength, 3 * 1024 * 1024);
  }
  assert.deepEqual(ended, []);
  const flood = await Promise.all(Array.from({ length: 1100 }, () => ask('.hidden')));
  assert.ok(flood.every(({ status }) => status === 404));
  assert.deepEqual(ended, [new URL(address).hostname]);
  assert.equal((await ask('1.png')).status, 404, 'it is answered nothing more');
  // Drawn at the person's word, it is a page like any other again.
  previews.close(1, 'slot');
  const { address: again } = await previews.show(1, scope, 'a.html', '<p>x</p>', 'slot', read);
  assert.equal((await previews.respond(again, read, true)).status, 200);
});

test('The pages together ask no more than one may, and the one that asked most ends', async () => {
  const ended: string[] = [];
  const previews = new HtmlPreviews(noLibraries, (token) => ended.push(token));
  const read = async () => new Uint8Array(3);
  const quiet = await previews.show(1, scope, 'a.html', '<p>a</p>', 'a', read);
  const loud = await previews.show(1, scope, 'b.html', '<p>b</p>', 'b', read);
  const ask = (address: string) => previews.respond(new URL('x.png', address).href, read);
  await Promise.all([
    ...Array.from({ length: 300 }, () => ask(quiet.address)),
    ...Array.from({ length: 800 }, () => ask(loud.address)),
  ]);
  assert.deepEqual(ended, [new URL(loud.address).hostname]);
  assert.equal((await ask(quiet.address)).status, 200);
  assert.equal((await ask(loud.address)).status, 404);
  // Other words may be right where those were not: mended, it is answered again.
  const mended = await previews.show(1, scope, 'b.html', '<p>mended</p>', 'b', read);
  assert.equal((await previews.respond(mended.address, read, true)).status, 200);
});

test('A long script goes to the page as written, unread at each request', async () => {
  const previews = new HtmlPreviews(noLibraries);
  const short = 'import "https://esm.sh/x";';
  const long = short + ' '.repeat(3 * 1024 * 1024);
  let hashed = 0;
  const read = async (_owner: number, _scope: string, file: string) => {
    hashed++;
    return new TextEncoder().encode(file === 'long.js' ? long : short);
  };
  const { address } = await previews.show(1, scope, 'a.html', '<p>x</p>', 'slot', read);
  const text = async (name: string) =>
    (await previews.respond(new URL(name, address).href, read)).text();
  assert.match(await text('short.js'), /^import "irori-preview:\/\/esm\.sh\./);
  // None of it was read for libraries, so none is fetched: its addresses stay, and reach nothing.
  assert.equal(await text('long.js'), long);
  assert.ok(hashed >= 2);
});

test('A library that failed is asked again for other words, not for a file a script chose', async () => {
  const asked: string[] = [];
  const previews = new HtmlPreviews(
    new LibraryStore(async (address) => {
      asked.push(address);
      return new Response('', { status: 404 });
    }),
  );
  let data = 'one';
  const read = async () => new TextEncoder().encode(data);
  const page = '<script src="https://esm.sh/gone"></script>';
  const first = await previews.show(1, scope, 'a.html', page, 'slot', read);
  await previews.respond(first.address, read, true);
  await previews.respond(new URL('data.json', first.address).href, read);
  assert.deepEqual(asked, ['https://esm.sh/gone']);
  // The file the script read changed: the page is drawn again, and nobody is asked again.
  data = 'two';
  const second = await previews.show(1, scope, 'a.html', page, 'slot', read);
  assert.notEqual(second.address, first.address);
  await previews.respond(second.address, read, true);
  assert.deepEqual(asked, ['https://esm.sh/gone']);
  const third = await previews.show(1, scope, 'a.html', `${page}<p>more</p>`, 'slot', read);
  await previews.respond(third.address, read, true);
  assert.deepEqual(asked, ['https://esm.sh/gone', 'https://esm.sh/gone']);
});

test('An address is looked for in a page whole, and for no longer than it is worth', async () => {
  const previews = new HtmlPreviews(noLibraries);
  const read = async () => new Uint8Array();
  const wrote = async (text: string, web: string) => {
    await previews.show(1, scope, 'a.html', text, 'slot', read);
    return previews.wrote(1, 'slot', web);
  };
  const page = '<a href="https://example.com/a?b=1&amp;c=2">x</a> (https://example.com/d)';
  assert.ok(await wrote(page, 'https://example.com/a?b=1&c=2'));
  assert.ok(await wrote(page, 'https://example.com/d'));
  for (const part of ['https://example.com/a', 'https://example.com/a?b=1', 'https://example.com/'])
    assert.ok(!(await wrote(page, part)), part);
  const start = performance.now();
  const long = `https://${'a'.repeat(2000)}`;
  assert.ok(!(await wrote(`"${long.slice(0, -1)} `.repeat(4000), long)));
  assert.ok(!(await wrote('"https:'.repeat(1_000_000), `https:${'"https:'.repeat(250)}x`)));
  assert.ok(performance.now() - start < 5000, String(performance.now() - start));
});

test('Any file of a vault is read for a preview, within the viewer limit', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'irori preview '));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'folder'));
  await writeFile(path.join(root, 'font.woff2'), Buffer.from([0x77, 0x4f, 0x46, 0x32]));
  assert.deepEqual(
    await readPreviewBytes(path.join(root, 'font.woff2')),
    new Uint8Array([0x77, 0x4f, 0x46, 0x32]),
  );
  await assert.rejects(readPreviewBytes(path.join(root, 'folder')));
});
