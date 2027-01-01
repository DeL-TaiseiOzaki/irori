import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, {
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
import { setTimeout as delay } from 'node:timers/promises';
import type { RepositoryGit } from '../src/cloud/repositories';
import { CloudService, folderLabel, localLinkKind, type WaitTiming } from '../src/cloud/service';
import { connectedFixture, connectionRoot, fixture } from './fixtures/cloud';
import { fullDisk } from './fixtures/full-disk';
import { symbolicLinks } from './fixtures/links';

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

test('Disconnecting, suspending and quitting go through when the place of the link is gone (#494)', async (t) => {
  const cases: {
    name: string;
    act: 'disconnect' | 'suspend' | 'close';
    gone: 'contents' | 'vault';
    waiting?: boolean;
  }[] = [
    { name: 'disconnecting without the contents folder', act: 'disconnect', gone: 'contents' },
    { name: 'suspending without the contents folder', act: 'suspend', gone: 'contents' },
    { name: 'quitting without the vault', act: 'close', gone: 'vault' },
    {
      name: 'suspending a waiting connection without the vault',
      act: 'suspend',
      gone: 'vault',
      waiting: true,
    },
  ];
  for (const { name, act, gone, waiting } of cases)
    await t.test(name, async (t) => {
      const { space, cloud, connection, entry, target } = await connectedFixture(t);
      const { scopeId } = space;
      const folder = waiting ? `${target}-away` : target;
      if (waiting) {
        await rename(target, folder);
        assert.equal((await cloud.connections(scopeId))[0].state, 'waiting');
      }
      const missing = gone === 'vault' ? space.root : path.dirname(entry);
      await rename(missing, `${missing}-moved`);
      if (act === 'disconnect') await cloud.disconnect(scopeId, connection.mountId);
      if (act === 'suspend') {
        assert.deepEqual(await cloud.suspend(scopeId), [connection.mountId]);
        assert.deepEqual(await cloud.suspend(scopeId), []);
      }
      await cloud.close();
      assert.equal(cloud.isLinked(scopeId, connection.mountId), false);
      assert.deepEqual(cloud.localFolders(scopeId), []);
      await assert.rejects(lstat(missing), { code: 'ENOENT' });
      assert.ok((await lstat(folder)).isDirectory());
    });
  await t.test('quitting after the vault declares another contents folder', async (t) => {
    const { files, space, cloud, connection, entry, target } = await connectedFixture(t);
    // The storage layer already serves the new declaration when cleanup starts.
    t.mock.method(files, 'get', () => ({ ...space, contents: ['materials'] }));
    await cloud.close();
    assert.equal(cloud.isLinked(space.scopeId, connection.mountId), false);
    // The former folder is left as it is, and no new one is made.
    assert.equal(await readlink(entry), target);
    await assert.rejects(lstat(path.join(space.root, 'materials')), { code: 'ENOENT' });
  });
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

test('No link is removed through a link that stands in for the vault or its contents folder, and cleanup goes on once that is put right', async (t) => {
  /** Puts a link to it in a folder's place; the answer puts the folder back. */
  const standIn = async (folder: string) => {
    await rename(folder, `${folder}-moved`);
    await symlink(`${folder}-moved`, folder, localLinkKind(folder));
    return async () => {
      await rm(folder);
      await rename(`${folder}-moved`, folder);
    };
  };
  await t.test('the vault, for a waiting connection being suspended', async (t) => {
    const { space, cloud, connection, entry, target } = await connectedFixture(t);
    await rename(target, `${target}-away`);
    assert.equal((await cloud.connections(space.scopeId))[0].state, 'waiting');
    const putRight = await standIn(space.root);
    await assert.rejects(cloud.suspend(space.scopeId), /シンボリックリンクに置き換わっています/);
    assert.equal(await readlink(entry), target);
    await putRight();
    assert.deepEqual(await cloud.suspend(space.scopeId), [connection.mountId]);
    await assert.rejects(lstat(entry), { code: 'ENOENT' });
    await cloud.close();
  });
  await t.test('the contents folder, for a connected folder as irori quits', async (t) => {
    const { space, cloud, connection, entry, target } = await connectedFixture(t);
    const putRight = await standIn(path.dirname(entry));
    await assert.rejects(cloud.close(), /親フォルダ|parent folder/);
    assert.equal(cloud.isLinked(space.scopeId, connection.mountId), true);
    assert.equal(await readlink(entry), target);
    await putRight();
    await cloud.close();
    await assert.rejects(lstat(entry), { code: 'ENOENT' });
  });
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
  await assert.rejects(
    files.read(space.scopeId, 'contents/Research/escape/secret.md'),
    /接続したフォルダの中にありません/,
  );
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

test("Nothing is written, moved or deleted in a folder that took the connected one's place", async (t) => {
  const { files, space, cloud, target, trashed } = await connectedFixture(t, { writable: true });
  const id = space.scopeId;
  const note = `${connectionRoot}/note.md`;
  await writeFile(path.join(target, 'note.md'), '# Same\n');
  const opened = await files.read(id, note);
  // The newcomer holds the same note, so only the folder's identity tells them apart.
  await rename(target, `${target}-moved`);
  await mkdir(target);
  await writeFile(path.join(target, 'note.md'), '# Same\n');
  const changes: [string, () => Promise<unknown>][] = [
    ['save', () => files.save({ ...opened, text: '# Edited\n' })],
    ['new file', () => cloud.createEntry(id, connectionRoot, { kind: 'file', name: 'new.txt' })],
    ['new folder', () => cloud.createEntry(id, connectionRoot, { kind: 'folder', name: 'New' })],
    ['new note', () => cloud.createNote(id, connectionRoot, 'New')],
    ['copy', () => cloud.copyEntry(id, connectionRoot, path.join(target, 'note.md'), 'copy.md')],
    ['move', () => cloud.moveEntry(id, note, `${connectionRoot}/moved.md`)],
    ['deletion', () => cloud.deleteEntry(id, note)],
  ];
  for (const [change, run] of changes) {
    await assert.rejects(run(), /識別情報/, change);
    assert.deepEqual(await readdir(target), ['note.md'], change);
    assert.equal(await readFile(path.join(target, 'note.md'), 'utf8'), '# Same\n', change);
  }
  assert.deepEqual(trashed, []);
  assert.deepEqual(await readdir(`${target}-moved`), ['note.md']);
});

test('A change that reaches a connected file while irori saves it stays, and the edit waits as a draft', async (t) => {
  const { files, space, target } = await connectedFixture(t, { writable: true });
  const note = `${connectionRoot}/note.md`;
  const filename = path.join(target, 'note.md');
  await writeFile(filename, '# Opened\n');
  const opened = await files.read(space.scopeId, note);
  // The sync app writes just after irori looked at the file, before irori writes.
  let looks = 0;
  const read = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof readFile>) => {
    const bytes = await readFile(...args);
    if (args[0] === filename && ++looks === 1) await writeFile(filename, '# Another device\n');
    return bytes;
  });
  await assert.rejects(files.save({ ...opened, text: '# Edited\n' }), /CONFLICT/);
  read.mock.restore();
  assert.equal(await readFile(filename, 'utf8'), '# Another device\n');
  const reopened = await files.read(space.scopeId, note);
  assert.deepEqual(reopened.draft, { text: '# Edited\n', baseHash: opened.hash });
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

test('Another device chooses its own folder for a recorded connection', async (t) => {
  const { base, space, cloud, folder, files } = await local(t);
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
  await cloud.bindLocal(space.scopeId, mountId, elsewhere);
  assert.equal((await cloud.connections(space.scopeId))[0].folderName, 'Papers');
  await cloud.connect(space.scopeId, mountId);
  assert.equal(await readlink(path.join(space.root, 'contents', 'Research')), elsewhere);
  await assert.rejects(cloud.bindLocal(space.scopeId, mountId, folder), /接続を解除/);
});

test('A vault at another place on this device asks again which folder its connection shows', async (t) => {
  const { base, space, cloud, folder, files, trash } = await local(t);
  const { scopeId } = space;
  const { mountId } = await cloud.addLocal({
    scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  await cloud.connect(scopeId, mountId);
  await cloud.close();
  // Someone else's copy of the vault, by its identity the same one, is opened instead.
  const root = path.join(base, 'Received KB');
  await fs.cp(path.join(space.root, '.irori'), path.join(root, '.irori'), { recursive: true });
  await files.unregister(scopeId);
  const received = await files.register(root, 'Received', 'team');
  assert.equal(received.scopeId, scopeId);
  const there = new CloudService(files, trash);
  files.cloud = there;
  t.after(() => there.close());
  await there.connectAll(scopeId);
  assert.equal((await there.connections(scopeId))[0].state, 'unconfigured');
  await assert.rejects(there.connect(scopeId, mountId), /フォルダを選んで/);
  assert.deepEqual(there.localFolders(scopeId), []);
  await assert.rejects(lstat(path.join(root, 'contents', 'Research')), { code: 'ENOENT' });
});

test('Where the system trash refuses an entry of a connected folder, it is deleted for good only once the person agrees', async (t) => {
  const {
    files,
    space,
    connection,
    target: folder,
  } = await connectedFixture(t, { writable: true });
  // As Google Drive for desktop's drive on Windows does.
  const cloud = new CloudService(files, async () => {
    throw Error('Operation was aborted');
  });
  files.cloud = cloud;
  await cloud.connect(space.scopeId, connection.mountId);
  await mkdir(path.join(folder, 'Drafts'));
  await writeFile(path.join(folder, 'Drafts', 'a.md'), 'a');
  await writeFile(path.join(folder, 'gone.md'), 'gone');
  const remove = (name: string) => cloud.deleteEntry(space.scopeId, `${connectionRoot}/${name}`);
  // Nobody to ask.
  await assert.rejects(remove('gone.md'), /削除しませんでした（Operation was aborted）/);
  const asked: { name: string; directory: boolean; reason: string }[] = [];
  let answer = false;
  cloud.confirmPermanentDelete = async (entry) => {
    asked.push(entry);
    return answer;
  };
  await assert.rejects(remove('gone.md'), /削除しませんでした/);
  assert.deepEqual((await readdir(folder)).sort(), ['Drafts', 'gone.md']);
  answer = true;
  await remove('gone.md');
  await remove('Drafts');
  assert.deepEqual(await readdir(folder), []);
  assert.deepEqual(asked, [
    { name: 'gone.md', directory: false, reason: 'Operation was aborted' },
    { name: 'gone.md', directory: false, reason: 'Operation was aborted' },
    { name: 'Drafts', directory: true, reason: 'Operation was aborted' },
  ]);
  // The connected folder itself is never deleted, only disconnected.
  await assert.rejects(cloud.deleteEntry(space.scopeId, connectionRoot), /接続フォルダ自体/);
  assert.equal(asked.length, 3);
  // Without a trash nothing local is deleted.
  const plain = new CloudService(files);
  files.cloud = plain;
  await plain.connect(space.scopeId, connection.mountId);
  await writeFile(path.join(folder, 'kept.md'), 'kept');
  await assert.rejects(plain.deleteEntry(space.scopeId, `${connectionRoot}/kept.md`), /ごみ箱/);
  assert.deepEqual(await readdir(folder), ['kept.md']);
});

test('Nothing is deleted for good when the folder was disconnected or replaced while the person was asked', async (t) => {
  const { files, space, connection, target } = await connectedFixture(t, { writable: true });
  const cloud = new CloudService(files, async () => {
    throw Error('Operation was aborted');
  });
  files.cloud = cloud;
  const away = `${target}-moved`;
  const meanwhile: [string, RegExp, () => Promise<unknown>][] = [
    ['disconnected', /未接続/, () => cloud.disconnect(space.scopeId, connection.mountId)],
    [
      'replaced',
      /識別情報/,
      async () => {
        await rename(target, away);
        await mkdir(target);
        await writeFile(path.join(target, 'kept.md'), 'newcomer');
      },
    ],
  ];
  await writeFile(path.join(target, 'kept.md'), 'kept');
  for (const [change, refusal, happen] of meanwhile) {
    await cloud.connect(space.scopeId, connection.mountId);
    let asked = 0;
    cloud.confirmPermanentDelete = async () => {
      asked++;
      await happen();
      return true;
    };
    await assert.rejects(cloud.deleteEntry(space.scopeId, `${connectionRoot}/kept.md`), refusal);
    assert.equal(asked, 1, change);
    assert.equal(
      await readFile(path.join(target, 'kept.md'), 'utf8'),
      change === 'replaced' ? 'newcomer' : 'kept',
      change,
    );
  }
  assert.equal(await readFile(path.join(away, 'kept.md'), 'utf8'), 'kept');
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

/**
 * Waits for what irori's own timers bring about; those keep no process alive, so this does.
 */
async function until(ready: () => boolean) {
  for (const end = Date.now() + 10_000; !ready(); await delay(5))
    assert.ok(Date.now() < end, 'waited ten seconds');
}

test('A folder that is away, at the start or later, is waited for and linked at its place once it is there', async (t) => {
  const { files, space, folder } = await local(t);
  const { cloud, linked } = waiting(files);
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  const note = 'contents/Research/note.md';
  const entry = path.join(space.root, 'contents', 'Research');
  // The drive is not mounted yet when irori connects at its start.
  const away = `${folder}-unmounted`;
  await rename(folder, away);
  await cloud.connect(space.scopeId, mountId);
  const [shown] = await cloud.connections(space.scopeId);
  assert.equal(shown.state, 'waiting');
  assert.match(shown.detail!, /待っています/);
  assert.deepEqual(cloud.linkedPaths(space.scopeId), []);
  assert.deepEqual(cloud.localFolders(space.scopeId), []);
  assert.match((await files.entries(space.scopeId, 'contents'))[0].blocked!, /待っています/);
  // Nothing is made in its place while it waits.
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
  // The drive is ready: looking at the connections links it, and agents are told.
  await rename(away, folder);
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'mounted');
  assert.deepEqual(cloud.linkedPaths(space.scopeId), ['contents/Research']);
  assert.deepEqual(cloud.localFolders(space.scopeId), [folder]);
  assert.deepEqual(linked, [space.scopeId]);
  assert.equal((await files.read(space.scopeId, note)).text, '# Synced\n');
  // It goes away while connected: nothing is read through its link, which stays.
  const link = await lstat(entry);
  await rename(folder, away);
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'waiting');
  assert.deepEqual(cloud.localFolders(space.scopeId), []);
  await assert.rejects(files.read(space.scopeId, note), /未接続/);
  // The drive comes back with new identities for its folders.
  await mkdir(folder);
  await writeFile(path.join(folder, 'note.md'), 'remounted');
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'mounted');
  assert.equal((await lstat(entry)).ino, link.ino);
  assert.equal((await files.read(space.scopeId, note)).text, 'remounted');
  assert.deepEqual(linked, [space.scopeId, space.scopeId]);
  await cloud.close();
});

test('A waiting folder is looked for again by itself, not during a Git operation in its vault', async (t) => {
  const { files, space, folder } = await local(t);
  const { cloud, linked } = waiting(files, { first: 20, longest: 40 });
  let gitBusy = true;
  let looked = 0;
  cloud.mayLink = () => {
    looked++;
    return !gitBusy;
  };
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
  // A Git operation works in the vault: the folder is linked after it, not under it. The
  // second look since the folder is back comes only after the first left it alone.
  looked = 0;
  await until(() => looked >= 2);
  assert.deepEqual(cloud.linkedPaths(space.scopeId), []);
  await assert.rejects(lstat(path.join(space.root, 'contents', 'Research')), { code: 'ENOENT' });
  gitBusy = false;
  await until(() => linked.length > 0);
  assert.deepEqual(linked, [space.scopeId]);
  assert.deepEqual(cloud.linkedPaths(space.scopeId), ['contents/Research']);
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

test('Disconnecting a waiting folder ends the wait and takes its own link: the folder is not linked when it is back', async (t) => {
  const { files, space, folder } = await local(t);
  const { cloud, linked } = waiting(files);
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
  // Looked for now, as irori's timer would, it would be linked if it were still waited for.
  await cloud.retry();
  assert.equal((await cloud.connections(space.scopeId))[0].state, 'disconnected');
  assert.deepEqual(cloud.linkedPaths(space.scopeId), []);
  assert.deepEqual(linked, []);
  await assert.rejects(lstat(entry), { code: 'ENOENT' });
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

test("A connected folder's name in the vault's record holds no email address", () => {
  for (const [folder, name] of [
    ['/Users/me/Library/CloudStorage/GoogleDrive-me@example.com', 'GoogleDrive-…'],
    ['/Users/me/Library/CloudStorage/OneDrive-me@example.com', 'OneDrive-…'],
    ['/Users/me/Library/CloudStorage/Dropbox-Team of me@example.com', 'Dropbox-…'],
    ['/Users/me/Library/CloudStorage/Box-me@example.com', 'Box-…'],
    ['/home/me/Notes of me@example.com (old)', 'Notes of … (old)'],
    ['/Users/me/OneDrive - Contoso', 'OneDrive - Contoso'],
    ['/Users/me/Sync/Research', 'Research'],
    // A whole drive has no name of its own.
    ['/', '/'],
  ])
    assert.equal(folderLabel(folder), name, folder);
});

test('Connecting keeps the contents folder of links out of Git on this device, once, beside what was excluded', async (t) => {
  const { space, cloud, folder } = await local(t);
  const exclude = path.join(space.root, '.git', 'info', 'exclude');
  await mkdir(path.dirname(exclude), { recursive: true });
  // The person's own line, without a line break at its end.
  await writeFile(exclude, '# mine\n/private/');
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  for (const time of ['first', 'second']) {
    await cloud.connect(space.scopeId, mountId);
    assert.equal(await readFile(exclude, 'utf8'), '# mine\n/private/\n/contents/\n', time);
    await cloud.disconnect(space.scopeId, mountId);
  }
  // A repository without that file, or its folder, gets one.
  await rm(path.dirname(exclude), { recursive: true });
  await cloud.connect(space.scopeId, mountId);
  assert.equal(await readFile(exclude, 'utf8'), '/contents/\n');
});

test('A list of what Git leaves out that the disk cannot finish stays as it was, and gets its line at the next try', async (t) => {
  const { space, cloud, folder } = await local(t);
  const info = path.join(space.root, '.git', 'info');
  const exclude = path.join(info, 'exclude');
  await mkdir(info, { recursive: true });
  const { mountId } = await cloud.addLocal({
    scopeId: space.scopeId,
    path: folder,
    contentsRoot: 'contents',
    name: 'Research',
  });
  // Not UTF-8, and without an end to its last line.
  const own = Buffer.from([0x23, 0x83, 0x81, 0x0a, 0x62, 0x75, 0x69, 0x6c, 0x64]);
  for (const before of [undefined, own]) {
    await rm(exclude, { force: true });
    if (before) await writeFile(exclude, before);
    const room = fullDisk(t, (file) => path.basename(path.dirname(file)) === 'info');
    await assert.rejects(cloud.connect(space.scopeId, mountId), { code: 'ENOSPC' });
    room();
    assert.deepEqual(await readdir(info), before ? ['exclude'] : []);
    if (before) assert.deepEqual(await readFile(exclude), before);
    await cloud.connect(space.scopeId, mountId);
    assert.deepEqual(
      await readFile(exclude),
      Buffer.concat([...(before ? [before, Buffer.from('\n')] : []), Buffer.from('/contents/\n')]),
    );
    await cloud.disconnect(space.scopeId, mountId);
  }
});

test(
  'A list of what Git leaves out that is a link to one kept elsewhere stays a link',
  symbolicLinks,
  async (t) => {
    const { base, space, cloud, folder } = await local(t);
    const info = path.join(space.root, '.git', 'info');
    await mkdir(info, { recursive: true });
    const shared = path.join(base, 'ignored');
    await writeFile(shared, '/private/\n');
    await symlink(shared, path.join(info, 'exclude'));
    const { mountId } = await cloud.addLocal({
      scopeId: space.scopeId,
      path: folder,
      contentsRoot: 'contents',
      name: 'Research',
    });
    await cloud.connect(space.scopeId, mountId);
    assert.equal(await readlink(path.join(info, 'exclude')), shared);
    assert.equal(await readFile(shared, 'utf8'), '/private/\n/contents/\n');
  },
);

test(
  'A list of what Git leaves out that is a link to one not made yet is made where the link leads',
  symbolicLinks,
  async (t) => {
    const { base, space, cloud, folder } = await local(t);
    const info = path.join(space.root, '.git', 'info');
    await mkdir(info, { recursive: true });
    const shared = path.join(base, 'ignored');
    // By way of another link beside it, named from where the first one is.
    await symlink('kept', path.join(info, 'exclude'));
    await symlink(shared, path.join(info, 'kept'));
    const { mountId } = await cloud.addLocal({
      scopeId: space.scopeId,
      path: folder,
      contentsRoot: 'contents',
      name: 'Research',
    });
    await cloud.connect(space.scopeId, mountId);
    assert.equal(await readlink(path.join(info, 'exclude')), 'kept');
    assert.equal(await readlink(path.join(info, 'kept')), shared);
    assert.equal(await readFile(shared, 'utf8'), '/contents/\n');
  },
);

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

test('An unregistered item is not deleted for good when a connection took its place while the person was asked', async (t) => {
  const { base, files, space, folder } = await local(t);
  const place = path.join(space.root, 'contents', 'Research');
  await mkdir(place, { recursive: true });
  await writeFile(path.join(place, 'mine.md'), 'mine');
  const cloud = new CloudService(files, async () => {
    throw Error('trash unavailable');
  });
  files.cloud = cloud;
  const elsewhere = path.join(base, 'Elsewhere');
  cloud.confirmPermanentDelete = async () => {
    await rename(place, elsewhere);
    const { mountId } = await cloud.addLocal({
      scopeId: space.scopeId,
      path: folder,
      contentsRoot: 'contents',
      name: 'Research',
    });
    await cloud.connect(space.scopeId, mountId);
    return true;
  };
  await assert.rejects(
    cloud.removeStray(space.scopeId, 'contents', 'Research'),
    /接続として登録されています/,
  );
  assert.equal(await readlink(place), folder);
  assert.deepEqual(await readdir(folder), ['note.md']);
  assert.deepEqual(await readdir(elsewhere), ['mine.md']);
});

test('As irori starts, every connection with a folder or a clone here is linked again (ADR 073)', async (t) => {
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
  // A clone of a GitHub repository is recorded in a file of its own.
  const clone = path.join(base, 'Code', 'project');
  await mkdir(clone, { recursive: true });
  cloud.repositories = { check: async () => {} } as unknown as RepositoryGit;
  const repository = await cloud.addRepository({
    scopeId: space.scopeId,
    url: 'https://github.com/owner/project.git',
    folder: clone,
    existing: true,
    contentsRoot: 'contents',
    name: 'project',
  });
  const entry = path.join(space.root, 'contents', 'Research');
  const cloneEntry = path.join(space.root, 'contents', 'project');
  for (const { mountId } of [kept, repository]) await cloud.connect(space.scopeId, mountId);
  // Quitting takes the links away.
  await cloud.close();
  for (const link of [entry, cloneEntry]) await assert.rejects(lstat(link), { code: 'ENOENT' });
  // The next start: two folders are there, one is not yet, and one was never chosen here.
  await rename(other, `${other}-unmounted`);
  await rm(path.join(files.dataDir, 'local-bindings', `${space.scopeId}-${unchosen.mountId}.json`));
  const { cloud: started } = waiting(files);
  assert.equal(await started.connectAll(space.scopeId), true);
  assert.equal(await readlink(entry), folder);
  assert.equal(await readlink(cloneEntry), clone);
  const states = Object.fromEntries(
    (await started.connections(space.scopeId)).map((item) => [item.mountId, item.state]),
  );
  assert.deepEqual(states, {
    [kept.mountId]: 'mounted',
    [away.mountId]: 'waiting',
    [unchosen.mountId]: 'unconfigured',
    [repository.mountId]: 'mounted',
  });
  assert.equal((await files.read(space.scopeId, 'contents/Research/note.md')).text, '# Synced\n');
  // Linking them again changes nothing that is already linked or waiting.
  assert.equal(await started.connectAll(space.scopeId), false);
  await started.close();
});
