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
  withLinkScript,
} from '../src/host/html-preview';
import { readPreviewBytes } from '../src/host/files';
import { htmlPreviewPattern, viewerKind, opensInIrori } from '../src/domain/viewers';

const scope = '00000000-0000-4000-8000-000000000001';

test('A web page opens as text in the editor, with a preview beside its source (ADR 098)', () => {
  for (const name of ['index.html', 'docs/Report.HTM', 'page.xhtml'])
    assert.ok(htmlPreviewPattern.test(name) && opensInIrori(name) && !viewerKind(name));
  for (const name of ['note.md', 'style.css', 'html.txt'])
    assert.ok(!htmlPreviewPattern.test(name));
});

test("A preview serves the editor's text, and the vault's other files under its own address", async () => {
  const previews = new HtmlPreviews();
  const reads: string[] = [];
  const read = async (owner: number, scopeId: string, file: string) => {
    reads.push(`${owner}:${scopeId}:${file}`);
    if (file.endsWith('missing.png')) throw Error('ENOENT');
    if (file.endsWith('.html')) return new TextEncoder().encode('<p>other</p>');
    return new Uint8Array([1, 2, 3]);
  };
  const address = previews.show(
    7,
    scope,
    'reports/日本語 page.html',
    '<html><head></head><body>unsaved</body></html>',
    'a',
  );
  const url = new URL(address);
  assert.equal(url.protocol, 'irori-preview:');
  assert.match(url.hostname, /^[0-9a-f]{32}$/);
  assert.equal(previewPath(url.pathname), 'reports/日本語 page.html');

  const page = await previews.respond(address, read);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  const policy = page.headers.get('content-security-policy')!;
  assert.match(policy, /connect-src irori-preview:\/\/[0-9a-f]{32} /);
  assert.ok(!/https?:/.test(policy), 'the network is never admitted');
  const body = await page.text();
  assert.match(body, /^<html><head><script>.*<\/script><\/head><body>unsaved<\/body>/);
  assert.deepEqual(reads, [], 'the page itself is the text given, not the file on disk');

  // Relative addresses resolve within the vault, as on the web.
  const image = await previews.respond(new URL('../assets/chart.png', address).href, read);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.deepEqual(reads, [`7:${scope}:assets/chart.png`]);
  // Another page of the vault is served too, with the same link handling.
  const other = await previews.respond(new URL('other.html', address).href, read);
  assert.match(await other.text(), /^<script>.*<\/script><p>other<\/p>$/);
  assert.equal((await previews.respond(new URL('missing.png', address).href, read)).status, 404);

  // A later call replaces the text under the same address with a new revision.
  const next = previews.show(7, scope, 'reports/日本語 page.html', 'second', 'a');
  assert.equal(new URL(next).hostname, url.hostname);
  assert.notEqual(next, address);
  assert.match(await (await previews.respond(next, read)).text(), /second$/);

  // Another window's slot of the same name is another preview.
  const elsewhere = previews.show(8, scope, 'reports/日本語 page.html', 'there', 'a');
  assert.notEqual(new URL(elsewhere).hostname, url.hostname);

  previews.close(7, 'a');
  assert.equal((await previews.respond(next, read)).status, 404);
  previews.forget(8);
  assert.equal((await previews.respond(elsewhere, read)).status, 404);
});

test('A preview address never names a file outside its vault, nor an unknown preview', async () => {
  const previews = new HtmlPreviews();
  const read = async () => new Uint8Array([0]);
  const address = previews.show(1, scope, 'index.html', 'x', 'slot');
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
  assert.throws(() => previews.show(1, scope, 'notes.md', 'x', 'slot'));
  assert.throws(() => previews.show(1, scope, '../outside.html', 'x', 'slot'));
});

test('The link script keeps the page in its document mode', () => {
  assert.match(
    withLinkScript('<!DOCTYPE html><html lang="ja"><head><title>t</title>'),
    /^<!DOCTYPE html><html lang="ja"><head><script>/,
  );
  assert.match(withLinkScript('<!doctype html>\n<p>no head</p>'), /^<!doctype html><script>/);
  assert.match(withLinkScript('<html><body>b</body></html>'), /^<html><script>/);
  assert.match(withLinkScript('<p>fragment</p>'), /^<script>.*<\/script><p>fragment<\/p>$/);
  assert.equal(previewContentType('a/b.CSS'), 'text/css; charset=utf-8');
  assert.equal(previewContentType('a/b.unknown'), 'application/octet-stream');
  assert.match(previewPolicy('abc'), /form-action 'none'/);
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
