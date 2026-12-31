import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { promises } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { WorkFolders } from '../src/host/work-folders';

async function device(t: any) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori work 作業 ')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Lab');
  await mkdir(root);
  const lab = await files.register(root, 'Lab', 'personal');
  const otherRoot = path.join(base, 'Other');
  await mkdir(otherRoot);
  const other = await files.register(otherRoot, 'Other', 'personal');
  return { base, files, lab, other, work: new WorkFolders(files) };
}

test("A vault's agents work in contents/work, which Git ignores, until another folder is chosen", async (t) => {
  const { base, files, lab, other, work } = await device(t);
  const fallback = path.join(lab.root, ...lab.contents[0].split('/'), 'work');
  assert.deepEqual(await work.folder(lab.scopeId), { path: fallback, chosen: false });
  // Nothing is made until a run or the person needs it.
  await assert.rejects(lstat(fallback), { code: 'ENOENT' });
  assert.deepEqual(await Promise.all([work.prepare(lab.scopeId), work.prepare(lab.scopeId)]), [
    fallback,
    fallback,
  ]);
  assert.match(await readFile(path.join(fallback, '.gitignore'), 'utf8'), /^\*$/m);
  assert.equal(await work.prepare(lab.scopeId), fallback);
  // A folder elsewhere on this device, kept in irori's data rather than the vault.
  const chosen = path.join(base, 'Documents', 'Lab work');
  await mkdir(chosen, { recursive: true });
  assert.deepEqual(await work.choose(lab.scopeId, chosen), { path: chosen, chosen: true });
  assert.equal(await work.prepare(lab.scopeId), chosen);
  assert.ok(
    (await readFile(path.join(files.dataDir, 'work-folders.json'), 'utf8')).includes(chosen),
  );
  assert.doesNotMatch(
    await readFile(path.join(lab.root, '.irori', 'scope.json'), 'utf8'),
    /Lab work/,
  );
  // Another vault keeps its own.
  assert.equal((await work.folder(other.scopeId)).chosen, false);
  // A chosen folder not there now, such as on a drive not mounted yet, gives way to the default.
  await rm(chosen, { recursive: true });
  assert.deepEqual(await work.folder(lab.scopeId), {
    path: fallback,
    chosen: true,
    missing: chosen,
  });
  // A folder inside the vault itself is the person's to choose.
  const inside = path.join(lab.root, 'scratch');
  await mkdir(inside);
  assert.equal((await work.choose(lab.scopeId, inside)).path, inside);
  assert.deepEqual(await work.choose(lab.scopeId, null), { path: fallback, chosen: false });
});

test('A work folder overlapping a vault or irori data, or not there, is refused', async (t) => {
  const { base, files, lab, other, work } = await device(t);
  await assert.rejects(work.choose(lab.scopeId, lab.root), /重なる/);
  await assert.rejects(work.choose(lab.scopeId, base), /重なる/);
  await assert.rejects(work.choose(lab.scopeId, other.root), /重なる/);
  await mkdir(path.join(other.root, 'scratch'));
  await assert.rejects(work.choose(lab.scopeId, path.join(other.root, 'scratch')), /重なる/);
  await assert.rejects(work.choose(lab.scopeId, files.dataDir), /重なる/);
  await assert.rejects(work.choose(lab.scopeId, path.join(base, 'missing')), /見つかりません/);
  await assert.rejects(work.choose(lab.scopeId, 'relative'), /見つかりません/);
  // A link where the default goes is not followed out of the vault.
  const outside = path.join(base, 'Outside');
  await mkdir(outside);
  await mkdir(path.join(lab.root, lab.contents[0]), { recursive: true });
  await symlink(outside, path.join(lab.root, lab.contents[0], 'work'));
  await assert.rejects(work.prepare(lab.scopeId), /リンクやファイル/);
  await assert.rejects(lstat(path.join(outside, '.gitignore')), { code: 'ENOENT' });
});

test('What the agents left in .irori/work moves to contents/work; a folder the person made stays theirs', async (t) => {
  const { lab, other, work } = await device(t);
  const former = path.join(lab.root, '.irori', 'work');
  await mkdir(path.join(former, 'task-1'), { recursive: true });
  await writeFile(path.join(former, '.gitignore'), '*\n');
  await writeFile(path.join(former, 'task-1', 'draft.md'), 'draft');
  const moved = await work.prepare(lab.scopeId);
  assert.equal(moved, path.join(lab.root, lab.contents[0], 'work'));
  assert.equal(await readFile(path.join(moved, 'task-1', 'draft.md'), 'utf8'), 'draft');
  assert.match(await readFile(path.join(moved, '.gitignore'), 'utf8'), /^\*$/m);
  await assert.rejects(lstat(former), { code: 'ENOENT' });
  // A `work` folder the person made in contents is used as it is, its Git left alone.
  const theirs = path.join(other.root, other.contents[0], 'work');
  await mkdir(theirs, { recursive: true });
  await writeFile(path.join(theirs, 'mine.md'), 'mine');
  assert.equal(await work.prepare(other.scopeId), theirs);
  await assert.rejects(lstat(path.join(theirs, '.gitignore')), { code: 'ENOENT' });
});

test('When .irori/work cannot be moved, it stays whole and the agents get a new contents/work', async (t) => {
  const { lab, work } = await device(t);
  const former = path.join(lab.root, '.irori', 'work');
  await mkdir(path.join(former, 'task-1'), { recursive: true });
  await writeFile(path.join(former, '.gitignore'), '# mine\n*\n');
  await writeFile(path.join(former, 'task-1', 'draft.md'), 'draft');
  // As where contents is on another disk than the vault.
  const rename = promises.rename;
  const refused = t.mock.method(promises, 'rename', async (from: string, to: string) => {
    if (from !== former) return rename(from, to);
    throw Object.assign(Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
  });
  const made = path.join(lab.root, lab.contents[0], 'work');
  // The first run makes the folder; the next finds it, and leaves the former as it is too.
  for (const run of ['first', 'next']) {
    assert.equal(await work.prepare(lab.scopeId), made, run);
    assert.deepEqual(await readdir(made), ['.gitignore'], run);
    assert.match(await readFile(path.join(made, '.gitignore'), 'utf8'), /^\*$/m);
    assert.deepEqual((await readdir(former)).sort(), ['.gitignore', 'task-1'], run);
    assert.equal(await readFile(path.join(former, '.gitignore'), 'utf8'), '# mine\n*\n', run);
    assert.equal(await readFile(path.join(former, 'task-1', 'draft.md'), 'utf8'), 'draft', run);
  }
  assert.equal(refused.mock.calls.filter((call) => call.arguments[0] === former).length, 1);
});
