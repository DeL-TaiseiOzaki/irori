// Adding, renaming, moving and deleting files and folders inside an editable connected
// folder, reached through the link irori makes in contents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { draftFile } from '../src/host/files';
import { renameLayerFolder } from '../src/host/layer-folders';
import { connectedFixture, connectionRoot as root, syncedFolder } from './fixtures/cloud';

const exists = (filename: string) =>
  stat(filename).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return false;
    },
  );

test('Renaming or moving a file or folder keeps the same one with all it holds, also when only the case changes', async (t) => {
  const { cloud, space, target } = await connectedFixture(t, { writable: true });
  await writeFile(path.join(target, 'note.md'), '# Remote\n');
  await mkdir(path.join(target, 'Folder', 'Inner'), { recursive: true });
  await writeFile(path.join(target, 'Folder', 'Inner', 'deep.md'), '# Deep\n');
  await mkdir(path.join(target, 'Archive'));
  // The same file under a new name, so a sync app keeps its identity, history and sharing.
  const inode = async (...names: string[]) => (await stat(path.join(target, ...names))).ino;
  const file = await inode('note.md');
  const folder = await inode('Folder');
  const move = (from: string, to: string) =>
    cloud.moveEntry(space.scopeId, `${root}/${from}`, `${root}/${to}`);
  assert.deepEqual(await move('note.md', 'renamed.md'), {
    path: `${root}/renamed.md`,
    name: 'renamed.md',
    directory: false,
    layer: 'contents',
    note: true,
    writable: true,
  });
  assert.equal(await inode('renamed.md'), file);
  assert.equal(await exists(path.join(target, 'note.md')), false);
  assert.equal((await move('renamed.md', 'Folder/renamed.md')).path, `${root}/Folder/renamed.md`);
  assert.equal(await inode('Folder', 'renamed.md'), file);
  assert.deepEqual((await readdir(target)).sort(), ['Archive', 'Folder']);
  // A change of case alone is a rename as well, whatever the file system makes of case,
  // and a move to where the file already is leaves it there.
  for (const from of ['Folder/renamed.md', 'Folder/Renamed.md']) {
    assert.equal((await move(from, 'Folder/Renamed.md')).name, 'Renamed.md');
    assert.deepEqual((await readdir(path.join(target, 'Folder'))).sort(), ['Inner', 'Renamed.md']);
    assert.equal(await inode('Folder', 'Renamed.md'), file);
  }
  assert.deepEqual(await move('Folder', 'Archive/Project'), {
    path: `${root}/Archive/Project`,
    name: 'Project',
    directory: true,
    layer: 'contents',
    note: false,
    writable: true,
  });
  assert.deepEqual(await readdir(target), ['Archive']);
  const project = path.join(target, 'Archive', 'Project');
  assert.equal(await inode('Archive', 'Project'), folder);
  assert.equal(await inode('Archive', 'Project', 'Renamed.md'), file);
  assert.equal(await readFile(path.join(project, 'Renamed.md'), 'utf8'), '# Remote\n');
  assert.equal(await readFile(path.join(project, 'Inner', 'deep.md'), 'utf8'), '# Deep\n');
});

test('Moves refuse occupied, foreign and impossible destinations and leave everything in place', async (t) => {
  const { base, cloud, space, target } = await connectedFixture(t, { writable: true });
  await writeFile(path.join(target, 'a.md'), 'A');
  await writeFile(path.join(target, 'b.md'), 'B');
  await writeFile(path.join(target, 'Équipe.md'), 'E');
  await mkdir(path.join(target, 'Folder', 'Inner'), { recursive: true });
  const rejects = (to: string, pattern: RegExp, from = `${root}/a.md`) =>
    assert.rejects(cloud.moveEntry(space.scopeId, from, to), pattern);
  await rejects(`${root}/b.md`, /同じ名前/);
  await rejects(`${root}/B.MD`, /同じ名前/);
  await rejects(`${root}/équipe.md`, /同じ名前/);
  await rejects(`${root}/Folder`, /同じ名前/);
  await rejects('contents/a.md', /同じ接続フォルダ/);
  await rejects('Knowledge_Base/a.md', /同じ接続フォルダ/);
  await rejects(`${root}/Missing/a.md`, /移動先のフォルダ/);
  await rejects(`${root}/b.md/a.md`, /フォルダを指定/);
  await rejects(`${root}/bad:name.md`, /使用できない文字/);
  await rejects(`${root}/../a.md`, /クラウドのパスが正しくありません/);
  await rejects(`${root}/Folder/Inner/Folder`, /自分自身/, `${root}/Folder`);
  await rejects(`${root}/Folder/Folder`, /自分自身/, `${root}/Folder`);
  // The connection folder itself belongs to the connection dialog.
  await rejects('contents/Renamed', /接続フォルダ自体/, root);
  await assert.rejects(cloud.deleteEntry(space.scopeId, root), /接続フォルダ自体/);
  // Another connection of the same vault is a different folder.
  const otherTarget = await syncedFolder(base, 'Other');
  const other = await cloud.addLocal({
    scopeId: space.scopeId,
    path: otherTarget,
    contentsRoot: 'contents',
    name: 'Other fixture',
  });
  await cloud.connect(space.scopeId, other.mountId);
  await rejects(`contents/${other.name}/a.md`, /同じ接続フォルダ/);
  assert.deepEqual((await readdir(target)).sort(), ['Folder', 'a.md', 'b.md', 'Équipe.md']);
  assert.deepEqual(await readdir(otherTarget), []);
  assert.equal(await readFile(path.join(target, 'a.md'), 'utf8'), 'A');
  assert.equal(await exists(path.join(target, 'Folder', 'Inner')), true);
});

test('Files and folders go to the system trash, and so does the draft of a removed file', async (t) => {
  const { cloud, files, space, target, trashed } = await connectedFixture(t, { writable: true });
  await writeFile(path.join(target, 'note.md'), '# Remote\n');
  await mkdir(path.join(target, 'Folder', 'Inner'), { recursive: true });
  await writeFile(path.join(target, 'Folder', 'Inner', 'deep.md'), '# Deep\n');
  await writeFile(path.join(target, 'Folder', 'kept.txt'), 'x');
  const doc = await files.read(space.scopeId, `${root}/note.md`);
  await files.draft({ ...doc, text: 'Unsaved' });
  assert.equal((await files.read(space.scopeId, `${root}/note.md`)).draft?.text, 'Unsaved');
  await cloud.deleteEntry(space.scopeId, `${root}/note.md`);
  assert.equal(await exists(path.join(target, 'note.md')), false);
  assert.equal(await exists(draftFile(files.dataDir, space.scopeId, `${root}/note.md`)), false);
  await cloud.deleteEntry(space.scopeId, `${root}/Folder`);
  assert.deepEqual(await readdir(target), []);
  // The trash is handed the folder's own paths, never the link in contents.
  assert.deepEqual(trashed, [path.join(target, 'note.md'), path.join(target, 'Folder')]);
  await assert.rejects(cloud.deleteEntry(space.scopeId, `${root}/note.md`), { code: 'ENOENT' });
});

test('Kept drafts follow their files when a file or a folder around it is renamed or moved', async (t) => {
  const { cloud, files, space, target } = await connectedFixture(t, { writable: true });
  await mkdir(path.join(target, 'Folder', 'Inner'), { recursive: true });
  await mkdir(path.join(target, 'Other'));
  const id = space.scopeId;
  const offered = async (rel: string) => (await files.read(id, rel)).draft;
  const move = (from: string, to: string) =>
    cloud.moveEntry(id, `${root}/${from}`, `${root}/${to}`);
  const aside = { text: 'Set aside.\n', baseHash: 'an earlier version' };
  for (const name of ['Folder/Inner/deep.md', 'Folder too.md']) {
    await writeFile(path.join(target, name), '# Remote\n');
    await files.draft(await files.read(id, `${root}/${name}`), aside);
  }
  await writeFile(path.join(target, 'note.md'), '# Remote\n');
  const doc = await files.read(id, `${root}/note.md`);
  await files.draft({ ...doc, text: 'Unsaved' });
  const typed = { text: 'Unsaved', baseHash: doc.hash };
  // A draft left under the destination path belonged to a file that is gone.
  await files.draft({ ...doc, path: `${root}/Folder/renamed.md`, text: 'Stale' });

  await move('note.md', 'Folder/renamed.md');
  assert.equal(await exists(draftFile(files.dataDir, id, `${root}/note.md`)), false);
  assert.deepEqual(await offered(`${root}/Folder/renamed.md`), typed);
  // A change of case alone carries the draft along too.
  await move('Folder/renamed.md', 'Folder/Renamed.md');
  assert.deepEqual(await offered(`${root}/Folder/Renamed.md`), typed);

  // The folder around them; the file beside it, whose name begins alike, stays.
  await move('Folder', 'Second');
  await move('Second', 'Other/Second');
  assert.deepEqual(await offered(`${root}/Other/Second/Renamed.md`), typed);
  assert.deepEqual(await offered(`${root}/Other/Second/Inner/deep.md`), aside);
  assert.deepEqual(await offered(`${root}/Folder too.md`), aside);
  // The whole Contents folder, with the connected folder in it.
  await renameLayerFolder({ files, cloud }, id, 'contents', 'materials');
  const now = root.replace('contents', 'materials');
  assert.deepEqual(await offered(`${now}/Other/Second/Inner/deep.md`), aside);
  assert.deepEqual(await offered(`${now}/Folder too.md`), aside);
  const kept = (await readdir(files.dataDir)).filter((name) => name.startsWith('draft-'));
  assert.equal(kept.length, 3);
});

test('The entries of an editable connection are marked as changeable and new ones are added; a read-only one refuses every change', async (t) => {
  const { cloud, files, space, target } = await connectedFixture(t, { writable: true });
  const folder = await cloud.createEntry(space.scopeId, root, { kind: 'folder', name: '2026' });
  assert.equal(folder.path, `${root}/2026`);
  assert.equal(folder.writable, true);
  await cloud.createEntry(space.scopeId, `${root}/2026`, {
    kind: 'file',
    name: 'notes.txt',
    bytes: new TextEncoder().encode('kept'),
  });
  assert.equal(await readFile(path.join(target, '2026', 'notes.txt'), 'utf8'), 'kept');
  await writeFile(path.join(target, 'note.md'), '# Remote\n');
  // The connection's own row is told apart, as it is not an entry of the folder.
  const [connection] = await files.entries(space.scopeId, 'contents');
  assert.equal(connection.name, 'Connected fixture');
  assert.equal(connection.writable, true);
  assert.equal(connection.connection, true);
  assert.equal(connection.local, true);
  assert.deepEqual(
    (await files.entries(space.scopeId, root)).map((entry) => [
      entry.name,
      entry.writable,
      entry.connection,
    ]),
    [
      ['2026', true, undefined],
      ['note.md', true, undefined],
    ],
  );

  const kept = await connectedFixture(t);
  const id = kept.space.scopeId;
  await writeFile(path.join(kept.target, 'note.md'), '# Remote\n');
  const [readOnly] = await kept.files.entries(id, 'contents');
  assert.equal(readOnly.blocked, undefined);
  assert.equal(readOnly.writable, undefined);
  assert.deepEqual(
    (await kept.files.entries(id, root)).map((entry) => [entry.name, entry.writable]),
    [['note.md', undefined]],
  );
  const changes: Record<string, () => Promise<unknown>> = {
    'adding a folder': () => kept.cloud.createEntry(id, root, { kind: 'folder', name: 'x' }),
    'renaming a file': () => kept.cloud.moveEntry(id, `${root}/note.md`, `${root}/renamed.md`),
    'deleting a file': () => kept.cloud.deleteEntry(id, `${root}/note.md`),
  };
  for (const [change, attempt] of Object.entries(changes))
    await assert.rejects(attempt, /読み取り専用/, change);
  assert.deepEqual(await readdir(kept.target), ['note.md']);
  assert.deepEqual(kept.trashed, []);
});
