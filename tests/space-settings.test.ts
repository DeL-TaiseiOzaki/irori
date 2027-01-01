import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { hostArguments } from '../src/domain/host-requests';

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori brain settings '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Product');
  await mkdir(root);
  const space = await files.register(root, 'Product', 'team');
  const meta = path.join(root, '.irori', 'scope.json');
  return { base, files, root, space, meta };
}

test('a vault’s name, look and category, a preset or its own, are written to scope.json and read back', async (t) => {
  const { base, files, space, meta } = await fixture(t);
  // Another launch reads the same vault from its folder.
  const reopened = async () => {
    const again = new FileService(path.join(base, 'device'));
    await again.init();
    return again.get(space.scopeId);
  };
  const next = await files.update(space.scopeId, {
    name: '  プロダクト  ',
    category: 'organization',
    appearance: { icon: { kind: 'glyph', glyph: 'rocket' }, color: 'ai' },
  });
  assert.equal(next.name, 'プロダクト');
  assert.deepEqual(next.appearance, { icon: { kind: 'glyph', glyph: 'rocket' }, color: 'ai' });
  const stored = JSON.parse(await readFile(meta, 'utf8'));
  assert.equal(stored.category, 'organization');
  assert.equal(stored.scopeId, space.scopeId);
  assert.deepEqual(await reopened(), next);
  await files.update(space.scopeId, { category: '研究室' });
  assert.equal(JSON.parse(await readFile(meta, 'utf8')).category, '研究室');
  assert.deepEqual(await reopened(), { ...next, category: '研究室' });
});

test('fields irori does not know survive, and null removes a category or a look', async (t) => {
  const { base, files, space, meta } = await fixture(t);
  const raw = JSON.parse(await readFile(meta, 'utf8'));
  await writeFile(meta, JSON.stringify({ ...raw, laterField: { kept: true } }, null, 2));
  await files.update(space.scopeId, { appearance: { color: 'koke' } });
  const cleared = await files.update(space.scopeId, { category: null, appearance: null });
  assert.equal(cleared.category, undefined);
  assert.equal(cleared.appearance, undefined);
  const stored = JSON.parse(await readFile(meta, 'utf8'));
  assert.deepEqual(stored.laterField, { kept: true });
  assert.equal('category' in stored, false);
  assert.equal('appearance' in stored, false);
  // A declaration without a look opens, as one from before looks existed does.
  const again = new FileService(path.join(base, 'device'));
  await again.init();
  assert.equal(again.get(space.scopeId).appearance, undefined);
});

test('a setting changed on disk since irori read it stays when another is changed here', async (t) => {
  const { files, space, meta } = await fixture(t);
  // A pull brings the name another computer gave the vault; this irori still knows the old one.
  const pulled = {
    ...JSON.parse(await readFile(meta, 'utf8')),
    name: 'Pulled',
    category: '研究室',
  };
  await writeFile(meta, JSON.stringify(pulled, null, 2));
  assert.equal(files.get(space.scopeId).name, 'Product');
  const next = await files.update(space.scopeId, { appearance: { color: 'koke' } });
  assert.deepEqual(JSON.parse(await readFile(meta, 'utf8')), {
    ...pulled,
    appearance: { color: 'koke' },
  });
  assert.deepEqual([next.name, next.category], ['Pulled', '研究室']);
});

test('a look, a category or a folder outside what is offered is refused, and the file stays as it was', async (t) => {
  const { files, space, meta } = await fixture(t);
  const before = await readFile(meta, 'utf8');
  const accepts = (patch: object) =>
    hostArguments.saveVaultSettings.safeParse([space.scopeId, patch]).success;
  for (const patch of [
    { appearance: { icon: { kind: 'text', text: '👩‍🔬研' } } },
    { category: 'Lab 2026' },
  ])
    assert.equal(accepts(patch), true, JSON.stringify(patch));
  for (const patch of [
    { appearance: { color: 'orange' } },
    { appearance: { icon: { kind: 'text', text: 'ABC' } } },
    { root: '/elsewhere' },
    // A category is one short line.
    { category: '' },
    { category: ' lab' },
    { category: 'a\nb' },
    { category: 'x'.repeat(41) },
  ])
    assert.equal(accepts(patch), false, JSON.stringify(patch));
  await assert.rejects(
    files.update(space.scopeId, {
      appearance: { icon: { kind: 'image', path: '../outside.png' } },
    } as never),
  );
  assert.equal(await readFile(meta, 'utf8'), before);
});

test('an image icon is kept in .irori and only the named one stays', async (t) => {
  const { files, space, root } = await fixture(t);
  const first = await files.saveIcon(space.scopeId, png, 'png');
  assert.match(first, /^\.irori\/icon-[a-f0-9]{12}\.png$/);
  await files.update(space.scopeId, { appearance: { icon: { kind: 'image', path: first } } });
  const second = await files.saveIcon(space.scopeId, Uint8Array.from([...png, 1]), 'png');
  await files.update(space.scopeId, { appearance: { icon: { kind: 'image', path: second } } });
  const icons = (await readdir(path.join(root, '.irori'))).filter((name) =>
    name.startsWith('icon-'),
  );
  assert.deepEqual(icons, [path.basename(second)]);
  await files.update(space.scopeId, { appearance: { icon: { kind: 'text', text: 'P' } } });
  assert.deepEqual(
    (await readdir(path.join(root, '.irori'))).filter((name) => name.startsWith('icon-')),
    [],
  );
});

test(
  'a scope.json that is a link out of the KB is not written through',
  { skip: process.platform === 'win32' && 'Windows makes a link to a file only with a privilege' },
  async (t) => {
    const { base, files, space, meta } = await fixture(t);
    const outside = path.join(base, 'outside.json');
    await writeFile(outside, await readFile(meta, 'utf8'));
    await rm(meta);
    await symlink(outside, meta);
    await assert.rejects(files.update(space.scopeId, { name: 'Elsewhere' }));
    assert.equal(JSON.parse(await readFile(outside, 'utf8')).name, 'Product');
  },
);
