import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { CloudService, folderLabel, localLinkKind, type WaitTiming } from '../src/cloud/service';
import { connectedFixture, fixture } from './fixtures/cloud';

/** A vault with a folder outside it, standing for one a sync app keeps on this device. */
async function local(t: any) {
  const value = await fixture(t);
  const folder = path.join(value.base, 'Sync 同期', 'Research');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'note.md'), '# Synced\n');
  return { ...value, folder };
}

test('a network folder on Windows is linked with a symbolic link, as a junction cannot reach it', () => {
  assert.equal(localLinkKind('C:\\Users\\me\\Dropbox\\Research', 'win32'), 'junction');
  assert.equal(localLinkKind('\\\\nas\\share\\Team', 'win32'), 'dir');
  assert.equal(localLinkKind('/Volumes/share/Team', 'darwin'), 'dir');
  assert.equal(localLinkKind('/home/me/Sync', 'linux'), 'dir');
});

test('A local folder appears in contents through a link and is edited in place', async (t) => {
  const { files, space, cloud, folder } = await local(t);
  const connection = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: '調査',
  });
  assert.equal(connection.provider, 'local');
  assert.equal(connection.state, 'disconnected');
  assert.equal(connection.folderName, 'Research');
  // The vault's record names the connection, never the device's path.
  const record = await readFile(path.join(space.root, '.irori', 'local-folders.json'), 'utf8');
  assert(!record.includes(folder));
  await cloud.connect(space.scopeId, connection.mountId);
  const entry = path.join(space.root, 'contents', '調査');
  assert((await lstat(entry)).isSymbolicLink());
  assert.equal(await readlink(entry), folder);
  assert.deepEqual(cloud.localFolders(space.scopeId), [folder]);
  // Agents are told where it appears: searches that walk the vault skip the link.
  assert.deepEqual(cloud.linkedPaths(space.scopeId), ['contents/調査']);
  // And that it is the folder their CLI is also allowed into (ADR 019 D6).
  assert.deepEqual(cloud.linkedFolders(space.scopeId), [{ path: 'contents/調査', target: folder }]);
  const [listed] = await files.entries(space.scopeId, 'contents');
  assert.equal(listed.blocked, undefined);
  assert.equal(listed.writable, true);
  const rel = 'contents/調査/note.md';
  const doc = await files.read(space.scopeId, rel);
  assert.equal(doc.readOnly, false);
  await files.save({ ...doc, text: '# Synced\n\nEdited\n' });
  assert.equal(await readFile(path.join(folder, 'note.md'), 'utf8'), '# Synced\n\nEdited\n');
  await cloud.createNote(space.scopeId, 'contents/調査', 'Idea');
  await cloud.moveEntry(space.scopeId, 'contents/調査/Idea.md', 'contents/調査/Plan.md');
  assert.deepEqual((await readdir(folder)).sort(), ['Plan.md', 'note.md']);
  // Disconnecting removes only the link; the folder and its files stay.
  await cloud.disconnect(space.scopeId, connection.mountId);
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
  assert.deepEqual((await readdir(folder)).sort(), ['Plan.md', 'note.md']);
  assert.deepEqual(cloud.localFolders(space.scopeId), []);
  assert.deepEqual(cloud.linkedPaths(space.scopeId), []);
  assert.deepEqual(cloud.linkedFolders(space.scopeId), []);
  await assert.rejects(files.read(space.scopeId, rel), /未接続/);
});

test('Disconnect, suspend and quit tolerate a missing contents folder or vault (#494)', async (t) => {
  for (const action of ['disconnect', 'suspend', 'close']) {
    const { space, cloud, connection, entry, target } = await connectedFixture(t);
    const { scopeId } = space;
    const missing = action === 'close' ? space.root : path.dirname(entry);
    await rename(missing, missing + '-moved');
    if (action === 'disconnect') await cloud.disconnect(scopeId, connection.mountId);
    if (action === 'suspend') assert.deepEqual(await cloud.suspend(scopeId), [connection.mountId]);
    await cloud.close();
    assert.equal(cloud.isLinked(scopeId, connection.mountId), false);
    assert.deepEqual(cloud.localFolders(scopeId), []);
    await assert.rejects(lstat(missing), { code: 'ENOENT' });
    assert.ok((await lstat(target)).isDirectory());
  }
});

test('Cleanup leaves a former contents root alone after the declaration changed (#494)', async (t) => {
  const { files, space, cloud, connection, entry, target } = await connectedFixture(t);
  // The storage layer already serves the new declaration when cleanup starts.
  t.mock.method(files, 'get', () => ({ ...space, contents: ['materials'] }));
  await cloud.close();
  assert.equal(cloud.isLinked(space.scopeId, connection.mountId), false);
  assert.equal(await readlink(entry), target);
  await assert.rejects(lstat(path.join(space.root, 'materials')), { code: 'ENOENT' });
});

test('A waiting connection can be suspended after its vault disappears', async (t) => {
  const { space, cloud, connection, target } = await connectedFixture(t);
  await rename(target, target + '-away');
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'waiting');
  await rename(space.root, space.root + '-moved');
  assert.deepEqual(await cloud.suspend(space.scopeId), [connection.mountId]);
  assert.deepEqual(await cloud.suspend(space.scopeId), []);
  await cloud.close();
});

test('Suspending removed roots uses the waiting connection from before the pull', async (t) => {
  const { space, cloud, connection, target, entry } = await connectedFixture(t);
  const { scopeId } = space;
  assert.deepEqual(await cloud.suspend(scopeId, ['other']), []);
  assert.equal(cloud.isLinked(scopeId, connection.mountId), true);
  await rename(target, target + '-away');
  assert.equal((await cloud.connections(scopeId))[0].state, 'waiting');
  const declaration = path.join(space.root, '.irori', 'local-folders.json');
  const [record] = JSON.parse(await readFile(declaration, 'utf8'));
  await writeFile(declaration, JSON.stringify([{ ...record, contentsRoot: 'materials' }]));
  assert.deepEqual(await cloud.suspend(scopeId, ['other']), []);
  assert.deepEqual(await cloud.suspend(scopeId, ['contents']), [connection.mountId]);
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
  await cloud.close();
});

test('Quit leaves a replacement link to the same target alone', async (t) => {
  const { cloud, entry, target } = await connectedFixture(t);
  await rename(entry, entry + '-original');
  await symlink(target, entry, localLinkKind(target));
  await cloud.close();
  assert.equal(await readlink(entry), target);
});

test('A waiting connection refuses cleanup through a replacement vault link', async (t) => {
  const { space, cloud, connection, entry, target } = await connectedFixture(t);
  await rename(target, target + '-away');
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'waiting');
  await rename(space.root, space.root + '-moved');
  await symlink(space.root + '-moved', space.root, localLinkKind(space.root));
  await assert.rejects(cloud.suspend(space.scopeId), /Path alias/);
  assert.equal(await readlink(entry), target);
  await rm(space.root);
  await rename(space.root + '-moved', space.root);
  assert.deepEqual(await cloud.suspend(space.scopeId), [connection.mountId]);
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
  await cloud.close();
});

test('An unsafe parent still blocks cleanup and can be fixed before retrying', async (t) => {
  const { space, cloud, connection, entry, target } = await connectedFixture(t);
  const parent = path.dirname(entry);
  await rename(parent, parent + '-moved');
  await symlink(parent + '-moved', parent, localLinkKind(parent));
  await assert.rejects(cloud.close(), /親フォルダ|parent folder/);
  assert.equal(cloud.isLinked(space.scopeId, connection.mountId), true);
  assert.equal(await readlink(entry), target);
  await rm(parent);
  await rename(parent + '-moved', parent);
  await cloud.close();
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
});

test('A read-only local folder refuses changes, and access changes reconnect it', async (t) => {
  const { files, space, cloud, folder } = await local(t);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
    access: 'read-only',
  });
  await cloud.connect(space.scopeId, mountId);
  // Agents get it to read, never as a place to write; the link is named with it.
  assert.deepEqual(cloud.localFolders(space.scopeId, true), []);
  assert.deepEqual(cloud.localFolders(space.scopeId, false), [
    folder,
    path.join(space.root, 'contents', 'Research'),
  ]);
  assert.deepEqual(cloud.linkedPaths(space.scopeId, false), ['contents/Research']);
  const doc = await files.read(space.scopeId, 'contents/Research/note.md');
  assert.equal(doc.readOnly, true);
  await assert.rejects(files.save({ ...doc, text: 'Changed' }), /読み取り専用/);
  await cloud.setAccess(space.scopeId, mountId, 'read-write');
  const [connection] = await cloud.connections(space.scopeId);
  assert.equal(connection.state, 'mounted');
  assert.equal(connection.writable, true);
  assert.equal((await files.read(space.scopeId, 'contents/Research/note.md')).readOnly, false);
  assert.deepEqual(cloud.localFolders(space.scopeId, true), [folder]);
  assert.deepEqual(cloud.localFolders(space.scopeId, false), []);
});

test('Folders overlapping a vault or irori data, and taken names, are refused', async (t) => {
  const { base, files, space, cloud, folder } = await local(t);
  const add = (chosen: string, name = 'Other') =>
    cloud.addLocal({ scopeId: space.scopeId, path: chosen, contentsRoot: 'contents', name });
  await mkdir(path.join(space.root, 'contents'));
  await assert.rejects(add(space.root), /重なる/);
  await assert.rejects(add(path.join(space.root, 'contents')), /重なる/);
  await assert.rejects(add(base), /重なる/);
  await assert.rejects(add(files.dataDir), /重なる/);
  await assert.rejects(add(path.join(base, 'missing')), /見つかりません/);
  await assert.rejects(add('relative/path'), /見つかりません/);
  await mkdir(path.join(space.root, 'contents', 'Kept'), { recursive: true });
  await assert.rejects(add(folder, 'kept'), /同じ名前/);
  const { mountId } = await add(folder, 'Research');
  await assert.rejects(add(folder, 'RESEARCH'), /同じ名前/);
  await add(folder, 'Taken');
  await assert.rejects(cloud.edit(space.scopeId, mountId, 'TAKEN'), /同じ名前/);
});

test('A replaced link or folder is refused, and links inside the folder are not followed', async (t) => {
  const { base, files, space, cloud, folder } = await local(t);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  await cloud.connect(space.scopeId, mountId);
  const outside = path.join(base, 'Outside');
  await mkdir(outside);
  await writeFile(path.join(outside, 'secret.md'), 'secret');
  await symlink(outside, path.join(folder, 'escape'));
  const inner = await files.entries(space.scopeId, 'contents/Research');
  assert(inner.find((item) => item.name === 'escape')?.blocked);
  await assert.rejects(files.read(space.scopeId, 'contents/Research/escape/secret.md'), /alias/);
  // The folder moved and another took its place: nothing is read from the newcomer
  // until the connection is checked and linked again to the folder now at its path,
  // as a sync app's drive mounted again gives its folders new identities.
  await rename(folder, `${folder}-moved`);
  await mkdir(folder);
  await writeFile(path.join(folder, 'note.md'), 'newcomer');
  await assert.rejects(files.read(space.scopeId, 'contents/Research/note.md'), /識別情報/);
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'mounted');
  assert.equal((await files.read(space.scopeId, 'contents/Research/note.md')).text, 'newcomer');
  // The link was replaced: it is not linked again, and is left alone on disconnect.
  const entry = path.join(space.root, 'contents', 'Research');
  await rm(entry);
  await symlink(outside, entry);
  const [replaced] = await cloud.connections(space.scopeId);
  assert.equal(replaced.state, 'error');
  // The refusal names where the link at its place leads (ADR 042 D4).
  assert.match(replaced.detail!, /へのリンクがあります/);
  assert.ok(replaced.detail!.includes(outside));
  assert.deepEqual(cloud.localFolders(space.scopeId), []);
  assert.equal(await readlink(entry), outside);
  await cloud.disconnect(space.scopeId, mountId);
  assert.equal(await readlink(entry), outside);
  await assert.rejects(cloud.connect(space.scopeId, mountId), /へのリンクがあります/);
  assert.equal(await readlink(entry), outside);
});

test('A link left by a stop without disconnecting is used again or cleared', async (t) => {
  const { files, space, cloud, folder } = await local(t);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  await cloud.connect(space.scopeId, mountId);
  // A new service stands for the next start after a crash: the link is still there.
  const restarted = new CloudService(files);
  files.cloud = restarted;
  assert.equal((await restarted.connections(space.scopeId))[0].state, 'disconnected');
  await restarted.connect(space.scopeId, mountId);
  assert.equal((await files.read(space.scopeId, 'contents/Research/note.md')).text, '# Synced\n');
  const again = new CloudService(files);
  files.cloud = again;
  await again.edit(space.scopeId, mountId, 'Renamed');
  await assert.rejects(lstat(path.join(space.root, 'contents', 'Research')), { code: 'ENOENT' });
  await again.edit(space.scopeId, mountId);
  assert.deepEqual(await again.connections(space.scopeId), []);
  assert.deepEqual(await readdir(folder), ['note.md']);
});

test('Another device binds its own folder, and deletion uses the system trash', async (t) => {
  const { base, space, cloud, folder, files, trashed } = await local(t);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  // Without this device's binding the connection waits for a folder to be chosen.
  await rm(path.join(files.dataDir, 'local-bindings'), { recursive: true });
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'unconfigured');
  await assert.rejects(cloud.connect(space.scopeId, mountId), /フォルダを選んで/);
  const elsewhere = path.join(base, 'Dropbox', 'Papers');
  await mkdir(elsewhere, { recursive: true });
  await writeFile(path.join(elsewhere, 'old.md'), 'old');
  await cloud.bindLocal(space.scopeId, mountId, elsewhere);
  assert.equal((await cloud.connections(space.scopeId))[0].folderName, 'Papers');
  await cloud.connect(space.scopeId, mountId);
  await assert.rejects(cloud.bindLocal(space.scopeId, mountId, folder), /接続を解除/);
  await cloud.deleteEntry(space.scopeId, 'contents/Research/old.md');
  assert.deepEqual(trashed, [path.join(elsewhere, 'old.md')]);
  // A place the system trash refuses (Google Drive for desktop's drive on Windows)
  // is deleted for good only once the person agrees.
  const refusing = new CloudService(files, async () => {
    throw Error('Operation was aborted');
  });
  files.cloud = refusing;
  await refusing.connect(space.scopeId, mountId);
  await mkdir(path.join(elsewhere, 'Drafts'));
  await writeFile(path.join(elsewhere, 'Drafts', 'a.md'), 'a');
  await writeFile(path.join(elsewhere, 'gone.md'), 'gone');
  await assert.rejects(
    refusing.deleteEntry(space.scopeId, 'contents/Research/gone.md'),
    /削除しませんでした（Operation was aborted）/,
  );
  const asked: { name: string; directory: boolean; reason: string }[] = [];
  let answer = false;
  refusing.confirmPermanentDelete = async (entry) => {
    asked.push(entry);
    return answer;
  };
  await assert.rejects(
    refusing.deleteEntry(space.scopeId, 'contents/Research/gone.md'),
    /削除しませんでした/,
  );
  assert.deepEqual((await readdir(elsewhere)).sort(), ['Drafts', 'gone.md']);
  answer = true;
  await refusing.deleteEntry(space.scopeId, 'contents/Research/gone.md');
  await refusing.deleteEntry(space.scopeId, 'contents/Research/Drafts');
  assert.deepEqual(await readdir(elsewhere), []);
  assert.deepEqual(asked, [
    { name: 'gone.md', directory: false, reason: 'Operation was aborted' },
    { name: 'gone.md', directory: false, reason: 'Operation was aborted' },
    { name: 'Drafts', directory: true, reason: 'Operation was aborted' },
  ]);
  // The connected folder itself is never deleted, only disconnected.
  await assert.rejects(refusing.deleteEntry(space.scopeId, 'contents/Research'));
  assert.equal(asked.length, 3);
  // Without a trash nothing local is deleted.
  const plain = new CloudService(files);
  files.cloud = plain;
  await plain.connect(space.scopeId, mountId);
  await writeFile(path.join(elsewhere, 'kept.md'), 'kept');
  await assert.rejects(plain.deleteEntry(space.scopeId, 'contents/Research/kept.md'), /ごみ箱/);
  assert.deepEqual(await readdir(elsewhere), ['kept.md']);
});

/** A service that waits a few milliseconds, as irori waits seconds, for a folder. */
function waiting(files: any, timing: Partial<WaitTiming> = {}) {
  const linked: string[] = [];
  const cloud = new CloudService(files, undefined, {
    first: 60_000,
    longest: 60_000,
    nudge: 0,
    ...timing,
  });
  cloud.onLinked = (scopeId) => linked.push(scopeId);
  files.cloud = cloud;
  return { cloud, linked };
}

test('A folder not there yet is waited for, and linked once it appears', async (t) => {
  const { files, space, folder } = await local(t);
  const { cloud, linked } = waiting(files);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  // The drive is not mounted yet when irori connects at its start.
  const away = `${folder}-unmounted`;
  await rename(folder, away);
  await cloud.connect(space.scopeId, mountId);
  const [shown] = await cloud.connections(space.scopeId);
  assert.equal(shown.state, 'waiting');
  assert.match(shown.detail!, /待っています/);
  assert.deepEqual(cloud.linkedPaths(space.scopeId), []);
  assert.deepEqual(cloud.localFolders(space.scopeId), []);
  const [entry] = await files.entries(space.scopeId, 'contents');
  assert.match(entry.blocked!, /待っています/);
  // Nothing is made in its place while it waits.
  await assert.rejects(lstat(path.join(space.root, 'contents', 'Research')), { code: 'ENOENT' });
  // The drive is ready: looking at the connections links it, and agents are told.
  await rename(away, folder);
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'mounted');
  assert.deepEqual(cloud.linkedPaths(space.scopeId), ['contents/Research']);
  assert.deepEqual(cloud.localFolders(space.scopeId), [folder]);
  assert.deepEqual(linked, [space.scopeId]);
  assert.equal((await files.read(space.scopeId, 'contents/Research/note.md')).text, '# Synced\n');
  await cloud.close();
});

test('A waiting folder is looked for again by itself, not during a Git operation in its vault', async (t) => {
  const { files, space, folder } = await local(t);
  const { cloud, linked } = waiting(files, { first: 20, longest: 40 });
  let gitBusy = true;
  cloud.mayLink = () => !gitBusy;
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  const away = `${folder}-unmounted`;
  await rename(folder, away);
  await cloud.connect(space.scopeId, mountId);
  await rename(away, folder);
  await new Promise((resolve) => setTimeout(resolve, 150));
  // A Git operation works in the vault: the folder is linked after it, not under it.
  assert.deepEqual(cloud.linkedPaths(space.scopeId), []);
  assert.equal(cloud.isLinked(space.scopeId, mountId), false);
  gitBusy = false;
  const deadline = Date.now() + 2_000;
  while (!cloud.linkedPaths(space.scopeId).length && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(cloud.linkedPaths(space.scopeId), ['contents/Research']);
  assert.deepEqual(linked, [space.scopeId]);
  // Linked now: runs may be given it, so taking it out waits for them.
  assert.equal(cloud.isLinked(space.scopeId, mountId), true);
  assert.equal((await cloud.connections(space.scopeId))[0].linked, true);
  await cloud.disconnect(space.scopeId, mountId);
  assert.equal(cloud.isLinked(space.scopeId, mountId), false);
  assert.equal((await cloud.connections(space.scopeId))[0].linked, undefined);
  await cloud.close();
});

test('A connected folder that goes away waits, and comes back through its own link', async (t) => {
  const { files, space, folder } = await local(t);
  const { cloud } = waiting(files);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  await cloud.connect(space.scopeId, mountId);
  const entry = path.join(space.root, 'contents', 'Research');
  const link = await lstat(entry);
  const away = `${folder}-unmounted`;
  await rename(folder, away);
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'waiting');
  assert.deepEqual(cloud.localFolders(space.scopeId), []);
  await assert.rejects(files.read(space.scopeId, 'contents/Research/note.md'), /未接続/);
  // The drive comes back with new identities for its folders.
  await mkdir(folder);
  await writeFile(path.join(folder, 'note.md'), 'remounted');
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'mounted');
  assert.equal((await lstat(entry)).ino, link.ino);
  assert.equal((await files.read(space.scopeId, 'contents/Research/note.md')).text, 'remounted');
  await cloud.close();
});

test('A waiting folder finds something else in its place and is not linked', async (t) => {
  const { base, files, space, folder } = await local(t);
  const { cloud } = waiting(files);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  const away = `${folder}-unmounted`;
  await rename(folder, away);
  await cloud.connect(space.scopeId, mountId);
  // While it waits, the person puts a folder of their own at its place in contents.
  const own = path.join(space.root, 'contents', 'Research');
  await mkdir(own, { recursive: true });
  await writeFile(path.join(own, 'mine.md'), 'mine');
  await rename(away, folder);
  const [shown] = await cloud.connections(space.scopeId);
  assert.equal(shown.state, 'error');
  assert.match(shown.detail!, /同じ名前/);
  assert.deepEqual(await readdir(own), ['mine.md']);
  assert.deepEqual(cloud.localFolders(space.scopeId), []);
  // A link to another folder there is left alone as well.
  await rm(own, { recursive: true });
  const other = path.join(base, 'Other');
  await mkdir(other);
  await symlink(other, own);
  await rename(folder, away);
  await cloud.connect(space.scopeId, mountId);
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'waiting');
  await cloud.disconnect(space.scopeId, mountId);
  assert.equal(await readlink(own), other);
  await cloud.close();
});

test('Disconnecting a waiting folder stops the wait and clears only its own link', async (t) => {
  const { files, space, folder } = await local(t);
  const { cloud } = waiting(files, { first: 20, longest: 20 });
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  await cloud.connect(space.scopeId, mountId);
  const away = `${folder}-unmounted`;
  await rename(folder, away);
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'waiting');
  await cloud.disconnect(space.scopeId, mountId);
  const entry = path.join(space.root, 'contents', 'Research');
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
  await rename(away, folder);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'disconnected');
  assert.deepEqual(cloud.linkedPaths(space.scopeId), []);
  assert.deepEqual(await readdir(folder), ['note.md']);
  await cloud.close();
});

test('A link whose record went is listed, registered again, or removed alone', async (t) => {
  const { base, files, space, cloud, folder, trash, trashed } = await local(t);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  await cloud.connect(space.scopeId, mountId);
  // The record goes as a Git pull of another device's removal takes it; the link stays.
  const restarted = new CloudService(files, trash);
  files.cloud = restarted;
  await writeFile(path.join(space.root, '.irori', 'local-folders.json'), '[]\n');
  const entry = path.join(space.root, 'contents', 'Research');
  assert.deepEqual(await restarted.connections(space.scopeId), []);
  assert.deepEqual(await restarted.strays(space.scopeId), [
    { contentsRoot: 'contents', name: 'Research', kind: 'link', target: folder },
  ]);
  const [shown] = await files.entries(space.scopeId, 'contents');
  assert.equal(shown.stray, true);
  assert(shown.blocked);
  // Registered again under its name, it connects through the same link.
  const adopted = await restarted.adoptStray(space.scopeId, 'contents', 'Research');
  assert.equal(adopted.folderName, 'Research');
  assert.deepEqual(await restarted.strays(space.scopeId), []);
  await restarted.connect(space.scopeId, adopted.mountId);
  assert.equal(await readlink(entry), folder);
  assert.equal((await files.read(space.scopeId, 'contents/Research/note.md')).text, '# Synced\n');
  await restarted.disconnect(space.scopeId, adopted.mountId);
  await restarted.edit(space.scopeId, adopted.mountId);
  // A link to a folder that moved away takes a chosen folder; removing a link leaves its folder.
  const moved = path.join(base, 'Moved');
  await symlink(path.join(base, 'Gone'), entry);
  const [missing] = await restarted.strays(space.scopeId);
  assert.equal(missing.missing, true);
  await assert.rejects(
    restarted.adoptStray(space.scopeId, 'contents', 'Research'),
    /見つかりません/,
  );
  await rename(folder, moved);
  const chosen = await restarted.adoptStray(space.scopeId, 'contents', 'Research', moved);
  await restarted.connect(space.scopeId, chosen.mountId);
  assert.equal(await readlink(entry), moved);
  await restarted.disconnect(space.scopeId, chosen.mountId);
  await restarted.edit(space.scopeId, chosen.mountId);
  await symlink(moved, entry);
  await restarted.removeStray(space.scopeId, 'contents', 'Research');
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
  assert.deepEqual(await readdir(moved), ['note.md']);
  assert.deepEqual(trashed, []);
  // Anything else there goes to the system trash, and only a link can be registered.
  await mkdir(path.join(space.root, 'contents', 'Own'));
  await assert.rejects(restarted.adoptStray(space.scopeId, 'contents', 'Own'), /リンクだけ/);
  await restarted.removeStray(space.scopeId, 'contents', 'Own');
  assert.deepEqual(trashed, [path.join(space.root, 'contents', 'Own')]);
  await assert.rejects(restarted.removeStray(space.scopeId, 'contents', 'Own'), /見つからない/);
});

test('A connected folder keeps its name without an email address, and its links stay out of Git', async (t) => {
  assert.equal(
    folderLabel('/Users/me/Library/CloudStorage/GoogleDrive-me@example.com'),
    'GoogleDrive-…',
  );
  assert.equal(folderLabel('/Users/me/Sync/Research'), 'Research');
  const { space, cloud, folder } = await local(t);
  await mkdir(path.join(space.root, '.git', 'info'), { recursive: true });
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  await cloud.connect(space.scopeId, mountId);
  const exclude = await readFile(path.join(space.root, '.git', 'info', 'exclude'), 'utf8');
  assert.ok(exclude.split('\n').includes('/contents/'));
});

test('removeStray falls back to permanent deletion only when trash fails and the user confirms', async (t) => {
  const { files, space } = await local(t);
  const stray = path.join(space.root, 'contents', 'Stuck');
  await mkdir(stray, { recursive: true });
  await writeFile(path.join(stray, 'file.md'), 'data');
  let allow = false;
  const cloud = new CloudService(files, async () => {
    throw Error('trash unavailable');
  });
  cloud.confirmPermanentDelete = async () => allow;
  await assert.rejects(cloud.removeStray(space.scopeId, 'contents', 'Stuck'), /trash unavailable/);
  assert.equal(await readFile(path.join(stray, 'file.md'), 'utf8'), 'data');
  allow = true;
  await cloud.removeStray(space.scopeId, 'contents', 'Stuck');
  await assert.rejects(lstat(stray), { code: 'ENOENT' });
});

test('As irori starts, every connection with a folder here is linked again (ADR 073)', async (t) => {
  const { files, space, cloud, folder, base } = await local(t);
  const other = path.join(base, 'Sync 同期', 'Later');
  await mkdir(other, { recursive: true });
  const kept = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  const away = await cloud.addLocal({
    scopeId: space.scopeId,
    path: other,
    contentsRoot: 'contents',
    name: 'Later',
  });
  const unchosen = await cloud.addLocal({
    scopeId: space.scopeId,
    path: path.join(base, 'Sync 同期'),
    contentsRoot: 'contents',
    name: 'Unchosen',
  });
  await cloud.connect(space.scopeId, kept.mountId);
  // Quitting takes the links away.
  await cloud.close();
  const entry = path.join(space.root, 'contents', 'Research');
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
  // The next start: one folder is there, one is not yet, and one was never chosen here.
  await rename(other, `${other}-unmounted`);
  await rm(path.join(files.dataDir, 'local-bindings', `${space.scopeId}-${unchosen.mountId}.json`));
  const { cloud: started } = waiting(files);
  assert.equal(await started.connectAll(space.scopeId), true);
  assert.equal(await readlink(entry), folder);
  const states = Object.fromEntries(
    (await started.connections(space.scopeId)).map((item) => [item.mountId, item.state]),
  );
  assert.deepEqual(states, {
    [kept.mountId]: 'mounted',
    [away.mountId]: 'waiting',
    [unchosen.mountId]: 'unconfigured',
  });
  assert.equal((await files.read(space.scopeId, 'contents/Research/note.md')).text, '# Synced\n');
  // Linking them again changes nothing that is already linked or waiting.
  assert.equal(await started.connectAll(space.scopeId), false);
  await started.close();
});
