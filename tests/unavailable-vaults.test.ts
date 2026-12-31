import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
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
