import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { unavailableText } from '../src/domain/unavailable-vaults';

test('a vault whose folder or declaration is missing or cut off says where and why, and comes back without a restart, also from a new place', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori unavailable '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const data = path.join(base, 'device');
  const first = new FileService(data);
  await first.init();
  const root = path.join(base, 'notes');
  await mkdir(root);
  const space = await first.register(root, 'Notes');
  await rename(root, `${root}-moved`);
  const files = new FileService(data);
  await files.init();
  assert.deepEqual(files.list(), []);
  assert.deepEqual(files.unavailable(), [{ scopeId: space.scopeId, root, problem: 'folder' }]);
  await assert.rejects(files.retry(space.scopeId), /フォルダが見つかりません|folder was not found/);
  await rename(`${root}-moved`, root);
  assert.equal((await files.retry(space.scopeId)).name, 'Notes');
  assert.deepEqual(files.unavailable(), []);

  // A declaration cut off is told apart from a missing folder, and named.
  const meta = path.join(root, '.irori', 'scope.json');
  const declaration = await readFile(meta, 'utf8');
  await writeFile(meta, '{"schemaVersion": 1, "sco');
  const again = new FileService(data);
  await again.init();
  assert.equal(again.unavailable()[0].problem, 'unreadable');
  assert.match(unavailableText('unreadable', '~/notes'), /\.irori\/scope\.json.*~\/notes/);

  // A folder without its declaration is told apart too.
  await rm(meta);
  const third = new FileService(data);
  await third.init();
  assert.equal(third.unavailable()[0].problem, 'declaration');

  // A folder moved elsewhere, chosen in its new place, is the same vault again.
  await writeFile(meta, declaration);
  await rename(root, `${root}-moved`);
  const fourth = new FileService(data);
  await fourth.init();
  assert.equal(fourth.unavailable()[0].problem, 'folder');
  const located = await fourth.register(`${root}-moved`, 'ignored');
  assert.equal(located.scopeId, space.scopeId);
  assert.deepEqual(fourth.unavailable(), []);
});

test('a listed vault whose folder now holds another vault, is closed to irori, or overlaps another vault stays out, saying which, until that is put right', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori unavailable '));
  t.after(async () => {
    // Closed by its case below, a folder left so by a failure could not be removed.
    await chmod(path.join(base, 'access', 'Notes', '.irori'), 0o700).catch(() => {});
    await rm(base, { recursive: true, force: true });
  });
  const cases: {
    problem: 'identity' | 'access' | 'overlap';
    /** Where the vault is kept, in a folder of its own. */
    at?: string;
    spoil: (root: string, beside: string) => Promise<unknown>;
  }[] = [
    {
      problem: 'identity',
      spoil: async (root) => {
        const meta = path.join(root, '.irori', 'scope.json');
        const other = { ...JSON.parse(await readFile(meta, 'utf8')), name: 'Another' };
        other.scopeId = '7d2a4c1e-93b5-4f60-8a1d-2c5e6b7f8091';
        await writeFile(meta, JSON.stringify(other));
      },
    },
    { problem: 'access', spoil: (root) => chmod(path.join(root, '.irori'), 0) },
    {
      problem: 'overlap',
      // The vault beside it now declares the folder that holds it as its Contents.
      at: path.join('Beside', 'shelf', 'Notes'),
      spoil: async (_root, beside) => {
        const meta = path.join(beside, '.irori', 'scope.json');
        const declared = { ...JSON.parse(await readFile(meta, 'utf8')), contents: ['shelf'] };
        await writeFile(meta, JSON.stringify(declared));
      },
    },
  ];
  for (const { problem, at = 'Notes', spoil } of cases) {
    // Neither root nor Windows is kept out of a folder by its mode.
    if (problem === 'access' && (process.platform === 'win32' || process.getuid?.() === 0))
      continue;
    const device = path.join(base, problem);
    const beside = path.join(device, 'Beside');
    const root = path.join(device, at);
    await mkdir(root, { recursive: true });
    await mkdir(beside, { recursive: true });
    const first = new FileService(path.join(device, 'data'));
    await first.init();
    const other = await first.register(beside, 'Beside');
    const { scopeId } = await first.register(root, 'Notes');
    const metas = [beside, root].map((folder) => path.join(folder, '.irori', 'scope.json'));
    const before = await Promise.all(metas.map((meta) => readFile(meta, 'utf8')));
    await spoil(root, beside);

    const files = new FileService(path.join(device, 'data'));
    await files.init();
    const stays = () => {
      assert.deepEqual(
        files.list().map((space) => space.scopeId),
        [other.scopeId],
        problem,
      );
      assert.deepEqual(files.unavailable(), [{ scopeId, root, problem }]);
    };
    stays();
    const said = (error: Error) => error.message === unavailableText(problem, root);
    await assert.rejects(files.retry(scopeId), said, problem);
    stays();

    // Put right, the same registration opens again: it was never given up.
    if (problem === 'access') await chmod(path.join(root, '.irori'), 0o700);
    await Promise.all(metas.map((meta, index) => writeFile(meta, before[index])));
    const again = new FileService(path.join(device, 'data'));
    await again.init();
    assert.deepEqual(again.unavailable(), [], problem);
    assert.equal(again.get(scopeId).root, root);
  }
});
