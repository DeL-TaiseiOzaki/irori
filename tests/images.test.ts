import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { ImageService, imageLimit, imagePath } from '../src/host/images';
import { imagesForNoteMove } from '../src/domain/note-operations';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6VEQAAAAASUVORK5CYII=',
  'base64',
);
test('Note images persist beside the note, deduplicate, reopen, and reject unsafe references', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-images-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Images', 'personal');
  const note = await files.createNote(space.scopeId, '画像');
  const images = new ImageService(files);
  const urls = await Promise.all(
    Array.from({ length: 3 }, () => images.save(space.scopeId, note.path, png)),
  );
  const url = urls[0];
  assert.ok(urls.every((item) => item === url));
  assert.match(url, /^_assets\/image-[a-f0-9]{64}\.png$/);
  assert.equal(await images.save(space.scopeId, note.path, png), url);
  assert.deepEqual(await readFile(path.join(root, imagePath(note.path, url))), png);
  await files.save({ ...note, text: `${note.text}![画像](${url})\n` });
  assert.equal(
    await new ImageService(files).read(space.scopeId, note.path, url),
    `data:image/png;base64,${png.toString('base64')}`,
  );
  assert.equal((await readdir(path.join(root, 'Knowledge_Base/Notes/_assets'))).length, 1);
  for (const unsafe of [
    'file:///etc/passwd',
    'https://example.invalid/a.png',
    '//host/image.png',
    '%2fetc/passwd',
    '../../../outside.png',
  ])
    await assert.rejects(images.read(space.scopeId, note.path, unsafe));
  await assert.rejects(
    images.save(space.scopeId, note.path, Buffer.from('<svg onload="alert(1)"/>')),
  );
  await assert.rejects(images.save(space.scopeId, 'contents/remote/note.md', png));
  if (process.platform !== 'win32') {
    const outside = path.join(base, 'outside');
    await mkdir(outside);
    await writeFile(path.join(root, 'other.md'), '# Other');
    await symlink(outside, path.join(root, '_assets'), 'dir');
    await assert.rejects(images.save(space.scopeId, 'other.md', png));
    assert.deepEqual(await readdir(outside), []);
  }
});

test('A web page added to a note is kept in _assets by its bytes and moves with the note', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-pages-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Pages', 'personal');
  const note = await files.createNote(space.scopeId, 'Charts');
  const images = new ImageService(files);
  const page = Buffer.from('<!doctype html><p>chart</p>');
  const url = await images.save(space.scopeId, note.path, page, 'html');
  assert.match(url, /^_assets\/page-[a-f0-9]{64}\.html$/);
  assert.equal(await images.save(space.scopeId, note.path, page, 'html'), url);
  assert.deepEqual(await readFile(path.join(root, imagePath(note.path, url))), page);
  // Without the ending a page is not a picture.
  await assert.rejects(images.save(space.scopeId, note.path, page));
  assert.deepEqual(imagesForNoteMove(`![chart.html](${url})\n`), [url]);
});

test('A note shows SVG, BMP and AVIF images it embeds, and still accepts only PNG, JPEG, GIF and WebP', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-images-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Images', 'personal');
  const note = await files.createNote(space.scopeId, '図');
  const folder = path.join(root, path.posix.dirname(note.path));
  const svg = Buffer.from(
    '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>\n',
  );
  const bmp = Buffer.concat([Buffer.from('BM'), Buffer.alloc(56)]);
  const avif = Buffer.concat([
    Buffer.from([0, 0, 0, 28]),
    Buffer.from('ftypavif'),
    Buffer.alloc(4),
    Buffer.from('avifmif1miaf'),
  ]);
  const shown = async (name: string, bytes: Buffer) => {
    await writeFile(path.join(folder, name), bytes);
    return new ImageService(files).read(space.scopeId, note.path, encodeURIComponent(name));
  };
  assert.equal(
    await shown('figure.svg', svg),
    `data:image/svg+xml;base64,${svg.toString('base64')}`,
  );
  assert.equal(await shown('figure.bmp', bmp), `data:image/bmp;base64,${bmp.toString('base64')}`);
  assert.equal(
    await shown('figure.avif', avif),
    `data:image/avif;base64,${avif.toString('base64')}`,
  );
  // SVG is known by its name and its element: other text, or SVG under another name, is not shown.
  await assert.rejects(shown('figure.png', svg), /SVG/);
  await assert.rejects(shown('text.svg', Buffer.from('not an image')), /SVG/);
  // Uploads stay PNG, JPEG, GIF and WebP.
  for (const bytes of [svg, bmp, avif])
    await assert.rejects(new ImageService(files).save(space.scopeId, note.path, bytes));
});

test('A picture or a web page over 20 MiB is refused as it is added, and a picture as it is shown', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-images-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Images', 'personal');
  const note = await files.createNote(space.scopeId, 'Large');
  const images = new ImageService(files);
  const folder = path.join(root, path.posix.dirname(note.path));
  const before = await readdir(folder);
  const sized = (head: Buffer, length: number) =>
    Buffer.concat([head, Buffer.alloc(length - head.length, ' ')]);
  const kinds = [
    ['a picture', png, undefined],
    ['a web page', Buffer.from('<!doctype html>'), 'html'],
  ] as const;
  for (const [what, head, page] of kinds)
    await assert.rejects(
      images.save(space.scopeId, note.path, sized(head, imageLimit + 1), page),
      /20 MiB/,
      what,
    );
  // Nothing was written, not even the folder it would have gone to.
  assert.deepEqual(await readdir(folder), before);
  assert.equal(imageLimit, 20 * 1024 * 1024);
  for (const [what, head, page] of kinds) {
    const url = await images.save(space.scopeId, note.path, sized(head, imageLimit), page);
    assert.equal((await stat(path.join(root, imagePath(note.path, url)))).size, imageLimit, what);
  }

  await writeFile(path.join(folder, 'most.png'), sized(png, imageLimit));
  assert.match(await images.read(space.scopeId, note.path, 'most.png'), /^data:image\/png;base64,/);
  await writeFile(path.join(folder, 'over.png'), sized(png, imageLimit + 1));
  await assert.rejects(images.read(space.scopeId, note.path, 'over.png'), /20 MiB/);
});
