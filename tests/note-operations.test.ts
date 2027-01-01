import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { promises as fs } from 'node:fs';
import { FileService } from '../src/host/files';
import { ImageService } from '../src/host/images';
import { newNoteFilename } from '../src/domain/note-operations';
import { connectedFixture, connectionRoot } from './fixtures/cloud';
import { symbolicLinks } from './fixtures/links';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-note-operations-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'KB');
  await mkdir(root);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const space = await files.register(root, 'Notes', 'personal');
  // Use the registered spelling so I/O mocks also match Windows' canonical paths.
  return { base, root: space.root, files, id: space.scopeId, space };
}

/**
 * Makes the disk full for a new file at `filename`, until `restore`: halfway through its bytes,
 * or with all of them written and not yet flushed. A file written in one call is cut off halfway.
 */
function cutOff(t: TestContext, filename: string, at: 'writeFile' | 'sync') {
  const open = fs.open.bind(fs);
  const write = fs.writeFile.bind(fs);
  const full = () => Object.assign(Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  const opened = t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    const handle = await open(...args);
    if (args[0] === filename && args[1] === 'wx')
      t.mock.method(handle, at, async (data = '') => {
        await handle.write(data.slice(0, data.length / 2));
        throw full();
      });
    return handle;
  });
  const written = t.mock.method(
    fs,
    'writeFile',
    async (...args: Parameters<typeof fs.writeFile>) => {
      if (args[0] !== filename) return write(...args);
      const data = args[1] as string | Uint8Array;
      await write(filename, data.slice(0, data.length / 2), args[2]);
      throw full();
    },
  );
  return {
    restore() {
      opened.mock.restore();
      written.mock.restore();
    },
  };
}

test('Create notes in a selected folder or root, keeping the default and existing bytes', async (t) => {
  const { files, id } = await fixture(t);
  const original = await files.createNote(id, 'First');
  assert.equal(original.path, 'Knowledge_Base/Notes/First.md');
  const custom = await files.createNote(id, '日本語.md', 'Knowledge_Base/Projects/顧客');
  assert.equal(custom.path, 'Knowledge_Base/Projects/顧客/日本語.md');
  assert.equal((await files.createNote(id, 'Root', '')).path, 'Root.md');
  await assert.rejects(files.createNote(id, 'First'), {
    code: 'EEXIST',
    message: /^同じ名前のファイルまたはフォルダが既にあります。$/,
  });
  assert.equal((await files.read(id, original.path)).text, original.text);
  for (const dir of [
    'schema',
    'contents',
    '.git',
    '../outside',
    'Knowledge_Base/../schema',
    '/tmp',
    'Knowledge_Base/alias\\child',
  ])
    await assert.rejects(files.createNote(id, 'Blocked', dir));
  for (const name of ['../escape', 'CON', 'trailing.', 'space ', 'bad\0name', '.hidden'])
    await assert.rejects(files.createNote(id, name));
});

test('Move preserves Markdown bytes and managed images; rename retains uppercase extensions', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Images');
  const imageBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6VEQAAAAASUVORK5CYII=',
    'base64',
  );
  const url = await new ImageService(files).save(id, note.path, imageBytes);
  const text = `\ufeff# 画像\r\n\r\n![caption](${url})\r\n[web](https://example.invalid)\r\n`;
  const saved = await files.save({ ...note, text });
  await mkdir(path.join(root, 'Knowledge_Base/Archive'));
  const moved = await files.moveNote(saved, 'Knowledge_Base/Archive/画像.MD');
  assert.equal(moved.hash, saved.hash);
  assert.equal(moved.text, text);
  await assert.rejects(readFile(path.join(root, note.path)), { code: 'ENOENT' });
  assert.deepEqual(await readFile(path.join(root, 'Knowledge_Base/Archive', url)), imageBytes);
  assert.deepEqual(await readFile(path.join(root, 'Knowledge_Base/Notes', url)), imageBytes);
  const renamed = await files.moveNote(moved, 'Knowledge_Base/Archive/Renamed.md');
  assert.equal(renamed.hash, saved.hash);
});

test('Moving refuses occupied destinations and preserves the source and destination', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Source');
  const occupied = await files.createNote(id, 'Occupied');
  await assert.rejects(
    files.moveNote(note, occupied.path),
    /同じ名前のファイルまたはフォルダが既にあります/,
  );
  assert.equal((await files.read(id, note.path)).hash, note.hash);
  assert.equal((await files.read(id, occupied.path)).hash, occupied.hash);
  await mkdir(path.join(root, 'Knowledge_Base/Notes/Directory.md'));
  await assert.rejects(files.moveNote(note, 'Knowledge_Base/Notes/Directory.md'), /既に/);
  await assert.rejects(files.moveNote(note, 'Knowledge_Base/Missing/Destination.md'), {
    code: 'ENOENT',
    message: /^移動先のフォルダがありません。$/,
  });
  await assert.rejects(files.moveNote(note, 'schema/Blocked.md'));
  await assert.rejects(files.moveNote(note, 'contents/Blocked.md'));
});

test('Changes or unresolved drafts block move and trash without deleting the note', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Changed');
  await writeFile(path.join(root, note.path), 'External changes');
  await assert.rejects(files.moveNote(note, 'Knowledge_Base/Notes/New.md'), /CONFLICT/);
  await assert.rejects(files.trashNote(note), /CONFLICT/);
  const current = await files.read(id, note.path);
  await files.draft({ ...current, text: 'Retained unsaved draft' });
  await assert.rejects(files.moveNote(current, 'Knowledge_Base/Notes/New.md'), /下書き/);
  await assert.rejects(files.trashNote(current), /下書き/);
  assert.equal((await files.read(id, note.path)).text, 'External changes');
  assert.deepEqual(await files.trashedNotes(id), []);
});

test(
  'Create, move, trash and restore reject aliases, whether they lead out of the vault or stay in it',
  symbolicLinks,
  async (t) => {
    const { files, id, root, base } = await fixture(t);
    const note = await files.createNote(id, 'Safe');
    await symlink(path.join(root, 'Knowledge_Base/Notes'), path.join(root, 'Alias'), 'dir');
    await symlink(base, path.join(root, 'Outside'), 'dir');
    for (const alias of ['Alias', 'Outside']) {
      await assert.rejects(files.createNote(id, 'Aliased', alias), /alias/, alias);
      await assert.rejects(files.moveNote(note, `${alias}/New.md`), /alias/, alias);
    }
    await symlink(path.join(root, note.path), path.join(root, 'Linked.md'));
    await assert.rejects(files.trashNote({ ...note, path: 'Linked.md' }), /通常/);
    await assert.rejects(files.moveNote(note, 'Linked.md'), /既に/);
    const deleted = await files.trashNote(note);
    await rename(path.join(root, 'Knowledge_Base/Notes'), path.join(root, 'Actual'));
    await symlink(path.join(root, 'Actual'), path.join(root, 'Knowledge_Base/Notes'), 'dir');
    await assert.rejects(files.restoreNote(id, deleted.id), /alias/);
    assert.deepEqual(await readdir(path.join(root, 'Actual')), []);
  },
);

test('Nested registered scopes and custom contents remain ownership boundaries', async (t) => {
  const { files, id, root, space } = await fixture(t);
  const note = await files.createNote(id, 'Parent');
  await mkdir(path.join(root, 'Knowledge_Base/Team'));
  const nested = await files.register(path.join(root, 'Knowledge_Base/Team'), 'Team', 'team');
  const nestedNote = await files.createNote(nested.scopeId, 'Nested');
  await assert.rejects(files.createNote(id, 'Wrong owner', 'Knowledge_Base/Team'));
  await assert.rejects(files.moveNote(note, 'Knowledge_Base/Team/Wrong.md'));
  await assert.rejects(
    files.trashNote({ ...nestedNote, scopeId: id, path: `Knowledge_Base/Team/${nestedNote.path}` }),
  );
  space.contents.push('Knowledge_Base/Cloud');
  await assert.rejects(files.createNote(id, 'Cloud', 'Knowledge_Base/Cloud'));
  await assert.rejects(files.moveNote(note, 'Knowledge_Base/Cloud/Cloud.md'));
});

test('Trash survives restart and restores exact bytes into an unoccupied original location', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Recoverable');
  const saved = await files.save({ ...note, text: '\ufeff# Keep\r\n\r\n日本語\r\n' });
  const deleted = await files.trashNote(saved);
  await assert.rejects(readFile(path.join(root, note.path)), { code: 'ENOENT' });
  const restarted = new FileService(files.dataDir);
  await restarted.init();
  assert.deepEqual(await restarted.trashedNotes(id), [deleted]);
  await writeFile(path.join(root, note.path), 'A different note now owns this path');
  await assert.rejects(restarted.restoreNote(id, deleted.id), {
    code: 'EEXIST',
    message: '同じ名前のファイルまたはフォルダが既にあります。',
  });
  assert.equal(
    await readFile(path.join(root, note.path), 'utf8'),
    'A different note now owns this path',
  );
  await rename(path.join(root, note.path), path.join(root, 'Occupied.md'));
  const restored = await restarted.restoreNote(id, deleted.id);
  assert.equal(restored.hash, saved.hash);
  assert.equal(restored.text, saved.text);
  assert.deepEqual(await restarted.trashedNotes(id), []);
  await assert.rejects(restarted.restoreNote(id, deleted.id), /確認/);
});

test('A deleted note whose folders are gone comes back with them', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Nested', 'Knowledge_Base/Projects/Client');
  const deleted = await files.trashNote(note);
  await rm(path.join(root, 'Knowledge_Base/Projects'), { recursive: true });
  // Not from a restore that fails.
  const full = cutOff(t, path.join(root, note.path), 'writeFile');
  await assert.rejects(files.restoreNote(id, deleted.id), { code: 'ENOSPC' });
  full.restore();
  await assert.rejects(readdir(path.join(root, 'Knowledge_Base/Projects')), { code: 'ENOENT' });
  assert.deepEqual(await files.restoreNote(id, deleted.id), note);
  assert.equal(await readFile(path.join(root, note.path), 'utf8'), note.text);
});

test('A restore, a move, a new note or a file brought in that the disk cannot finish leaves nothing in its place, so the next try succeeds', async (t) => {
  const { files, id, root } = await fixture(t);
  await mkdir(path.join(root, 'Knowledge_Base/Elsewhere'), { recursive: true });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6VEQAAAAASUVORK5CYII=',
    'base64',
  );
  for (const at of ['writeFile', 'sync'] as const) {
    const gone = await files.createNote(id, `Kept ${at}`);
    const deleted = await files.trashNote(gone);
    const moving = await files.createNote(id, `Moved ${at}`);
    const shown = await files.createNote(id, `Shown ${at}`);
    const image = await new ImageService(files).save(
      id,
      shown.path,
      Buffer.concat([png, Buffer.from(at)]),
    );
    const pictured = await files.save({ ...shown, text: `![image](${image})\n` });
    const elsewhere = (note: { path: string }) =>
      `Knowledge_Base/Elsewhere/${path.posix.basename(note.path)}`;
    const placed = `Knowledge_Base/Notes/Placed ${at}.md`;
    for (const [what, cut, place, text, act] of [
      ['a restore', gone.path, gone.path, gone.text, () => files.restoreNote(id, deleted.id)],
      [
        'a move',
        elsewhere(moving),
        elsewhere(moving),
        moving.text,
        () => files.moveNote(moving, elsewhere(moving)),
      ],
      [
        "a move, at the note's image",
        `Knowledge_Base/Elsewhere/${image}`,
        elsewhere(pictured),
        pictured.text,
        () => files.moveNote(pictured, elsewhere(pictured)),
      ],
      [
        'a new note',
        placed,
        placed,
        `# Placed ${at}\n\n`,
        () => files.createNote(id, `Placed ${at}`),
      ],
      [
        'a new note written from outside',
        `Knowledge_Base/Notes/Sent ${at}.md`,
        `Knowledge_Base/Notes/Sent ${at}.md`,
        'Sent\n',
        () =>
          files.writeExternalNote(
            id,
            `Knowledge_Base/Notes/Sent ${at}.md`,
            'Sent\n',
            null,
            async () => {},
          ),
      ],
    ] as const) {
      const message = `${what}, ${at}`;
      const full = cutOff(t, path.join(root, cut), at);
      await assert.rejects(act(), { code: 'ENOSPC' }, message);
      full.restore();
      await assert.rejects(readFile(path.join(root, cut)), { code: 'ENOENT' }, message);
      // A note whose restore failed is still there to be restored.
      if (what === 'a restore') assert.deepEqual(await files.trashedNotes(id), [deleted], message);
      assert.equal((await act()).text, text, message);
      assert.equal(await readFile(path.join(root, place), 'utf8'), text, message);
    }
  }
  // These are written without a flush, so only the bytes themselves are cut off.
  const again = await files.createNote(id, 'Again');
  await rm(path.join(root, again.path));
  const connected = await connectedFixture(t, { writable: true });
  for (const [what, filename, text, act] of [
    [
      'a note saved again after its file went',
      path.join(root, again.path),
      again.text,
      () => files.save({ ...again, hash: '' }),
    ],
    [
      'a file brought in',
      path.join(root, 'Knowledge_Base/Notes/Brought.txt'),
      'Brought in',
      () =>
        files.createEntry(id, 'Knowledge_Base/Notes', {
          kind: 'file',
          name: 'Brought.txt',
          bytes: Buffer.from('Brought in'),
        }),
    ],
    [
      'a new note of a connected folder',
      path.join(connected.target, 'Idea.md'),
      '# Idea\n\n',
      () => connected.cloud.createNote(connected.space.scopeId, connectionRoot, 'Idea'),
    ],
  ] as const) {
    const full = cutOff(t, filename, 'writeFile');
    await assert.rejects(act(), { code: 'ENOSPC' }, what);
    full.restore();
    await assert.rejects(readFile(filename), { code: 'ENOENT' }, what);
    await act();
    assert.equal(await readFile(filename, 'utf8'), text, what);
  }
});

test('A move the disk cannot finish after the note’s image was copied leaves the note and its image, and the next try takes the copy made before', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Shown');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6VEQAAAAASUVORK5CYII=',
    'base64',
  );
  const image = await new ImageService(files).save(id, note.path, png);
  const shown = await files.save({ ...note, text: `![image](${image})\n` });
  const folder = path.join(root, 'Knowledge_Base/Elsewhere');
  await mkdir(folder);
  const to = 'Knowledge_Base/Elsewhere/Shown.md';
  const full = cutOff(t, path.join(root, to), 'writeFile');
  await assert.rejects(files.moveNote(shown, to), { code: 'ENOSPC' });
  full.restore();
  assert.equal((await files.read(id, note.path)).text, shown.text);
  assert.deepEqual(await readFile(path.join(root, 'Knowledge_Base/Notes', image)), png);
  // The copied image may stay (docs/RECOVERY-AND-NOTE-TOOLS.md); no second one joins it.
  assert.equal((await files.moveNote(shown, to)).text, shown.text);
  assert.deepEqual((await readdir(folder)).sort(), ['Shown.md', '_assets']);
  assert.deepEqual(await readdir(path.join(folder, '_assets')), [path.posix.basename(image)]);
});

test('A deleted note comes back only in its own vault folder, with the bytes it was deleted with', async (t) => {
  const { files, id, root, base } = await fixture(t);
  const note = await files.createNote(id, 'Retained');
  const deleted = await files.trashNote(note);
  // Another vault does not list it.
  await mkdir(path.join(base, 'Other'));
  const other = await files.register(path.join(base, 'Other'), 'Other', 'team');
  assert.deepEqual(await files.trashedNotes(other.scopeId), []);
  await assert.rejects(files.restoreNote(other.scopeId, deleted.id), /確認/);
  // Nor does a copy of the vault's folder, which has the same vault ID.
  const copy = path.join(base, 'Copy');
  await mkdir(path.join(copy, '.irori'), { recursive: true });
  await writeFile(
    path.join(copy, '.irori/scope.json'),
    await readFile(path.join(root, '.irori/scope.json')),
  );
  await writeFile(
    path.join(files.dataDir, 'spaces.json'),
    JSON.stringify([{ root: copy, scopeId: id }]),
  );
  const rebound = new FileService(files.dataDir);
  await rebound.init();
  assert.deepEqual(await rebound.trashedNotes(id), []);
  await assert.rejects(rebound.restoreNote(id, deleted.id), /確認/);
  assert.deepEqual(await readdir(copy), ['.irori']);
  // In its own vault, a record whose text was altered is refused.
  const filename = path.join(files.dataDir, 'note-trash', `${deleted.id}.json`);
  const record = JSON.parse(await readFile(filename, 'utf8'));
  await writeFile(filename, JSON.stringify({ ...record, text: 'Tampered bytes' }));
  await assert.rejects(files.restoreNote(id, deleted.id), /一致/);
  await assert.rejects(readFile(path.join(root, note.path)), { code: 'ENOENT' });
  await assert.rejects(files.restoreNote(id, '../escape'));
});

test('Changed or conflicting managed image assets stop a move before source deletion', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Image');
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6VEQAAAAASUVORK5CYII=',
    'base64',
  );
  const url = await new ImageService(files).save(id, note.path, bytes);
  const saved = await files.save({ ...note, text: `![image](${url})\n` });
  await mkdir(path.join(root, 'Knowledge_Base/Archive/_assets'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base/Archive', url), 'Occupied image');
  await assert.rejects(files.moveNote(saved, 'Knowledge_Base/Archive/Image.md'), /一致/);
  assert.equal((await files.read(id, note.path)).hash, saved.hash);
  await writeFile(path.join(root, 'Knowledge_Base/Notes', url), 'Changed source image');
  await assert.rejects(files.moveNote(saved, 'Knowledge_Base/Archive/Image.md'), /画像が変更/);
  assert.equal((await files.read(id, note.path)).hash, saved.hash);
});

test('Trash record write failure leaves the original note intact', async (t) => {
  const { files, id } = await fixture(t);
  const note = await files.createNote(id, 'Retained');
  await writeFile(
    path.join(files.dataDir, 'note-trash'),
    'A fixture blocks the recovery directory',
  );
  await assert.rejects(files.trashNote(note));
  assert.equal((await files.read(id, note.path)).hash, note.hash);
});

test('Restore reports successful recovery when its subsequent ledger update fails', async (t) => {
  const { files, id } = await fixture(t);
  const note = await files.createNote(id, 'Restore');
  const deleted = await files.trashNote(note);
  const recordPath = path.join(files.dataDir, 'note-trash', `${deleted.id}.json`);
  const remove = fs.rm.bind(fs);
  t.mock.method(fs, 'rm', async (...args: Parameters<typeof fs.rm>) => {
    if (args[0] === recordPath)
      throw Object.assign(Error('Fixture ledger write failure'), { code: 'EIO' });
    return remove(...args);
  });
  const restored = await files.restoreNote(id, deleted.id);
  assert.equal(restored.hash, note.hash);
  assert.match(restored.notice ?? '', /復元しましたが/);
  assert.equal((await files.read(id, note.path)).text, note.text);
  assert.equal(JSON.parse(await readFile(recordPath, 'utf8')).restored, false);
});

test('A destination occupied after preflight is never overwritten by move', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Original');
  const destination = 'Knowledge_Base/Notes/Destination.md';
  const filename = path.join(root, destination);
  const open = fs.open.bind(fs);
  t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    if (args[0] === filename && args[1] === 'wx')
      await writeFile(filename, 'A racing external file', { flag: 'wx' });
    return open(...args);
  });
  await assert.rejects(files.moveNote(note, destination), {
    code: 'EEXIST',
    message: /^同じ名前のファイルまたはフォルダが既にあります。$/,
  });
  assert.equal((await files.read(id, note.path)).hash, note.hash);
  assert.equal(await readFile(filename, 'utf8'), 'A racing external file');
});

test('A failed destination flush cannot delete the move source', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Original');
  const destination = 'Knowledge_Base/Notes/Destination.md';
  const filename = path.join(root, destination);
  const open = fs.open.bind(fs);
  t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    const handle = await open(...args);
    if (args[0] === filename && args[1] === 'wx')
      t.mock.method(handle, 'sync', async () => {
        throw Error('Fixture flush failure');
      });
    return handle;
  });
  await assert.rejects(files.moveNote(note, destination), /flush failure/);
  assert.equal((await files.read(id, note.path)).hash, note.hash);
});

test('A move refuses a name taken in another case, on a disk that folds case', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Original');
  const occupied = await files.createNote(id, 'Occupied');
  const variant = 'Knowledge_Base/Notes/OCCUPIED.md';
  const aliases = await readFile(path.join(root, variant))
    .then(() => true)
    .catch(() => false);
  if (!aliases) {
    t.skip(
      'This disk tells the cases of a name apart; the package job runs this on Windows and macOS',
    );
    return;
  }
  await assert.rejects(files.moveNote(note, variant));
  assert.equal((await files.read(id, occupied.path)).hash, occupied.hash);
  assert.equal((await files.read(id, note.path)).hash, note.hash);
});

/** Makes `unlink` refuse `filename` as a folder that does not let entries go would. */
function refuseUnlink(t: TestContext, filename: string) {
  const unlink = fs.unlink.bind(fs);
  t.mock.method(fs, 'unlink', async (...args: Parameters<typeof fs.unlink>) => {
    if (args[0] === filename)
      throw Object.assign(Error(`EACCES: permission denied, unlink '${filename}'`), {
        code: 'EACCES',
      });
    return unlink(...args);
  });
}

test('A move that cannot finish leaves the note once, where it was, and says why (#902)', async (t) => {
  const { files, id, root } = await fixture(t);
  await mkdir(path.join(root, 'Knowledge_Base/Elsewhere'), { recursive: true });
  const staysOnce = async (name: string, text: string) => {
    const source = path.join(root, `Knowledge_Base/Notes/${name}.md`);
    assert.equal(await readFile(source, 'utf8'), text, name);
    const copy = path.join(root, `Knowledge_Base/Elsewhere/${name}.md`);
    await assert.rejects(readFile(copy), { code: 'ENOENT' }, name);
  };

  // Its folder does not let it go. A second try does not find a copy of the first.
  const locked = await files.createNote(id, 'Locked');
  refuseUnlink(t, path.join(root, locked.path));
  for (let attempt = 0; attempt < 2; attempt++)
    await assert.rejects(
      files.moveNote(locked, 'Knowledge_Base/Elsewhere/Locked.md'),
      (error: Error) => {
        assert.match(error.message, /読み取り専用のため、移動できませんでした/);
        assert.ok(!error.message.includes(root));
        return true;
      },
    );
  await staysOnce('Locked', locked.text);

  // Another program edits it while its copy is made.
  const edited = await files.createNote(id, 'Edited');
  const copy = path.join(root, 'Knowledge_Base/Elsewhere/Edited.md');
  const open = fs.open.bind(fs);
  t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    if (args[0] === copy && args[1] === 'wx')
      await writeFile(path.join(root, edited.path), 'External edit during move');
    return open(...args);
  });
  await assert.rejects(files.moveNote(edited, 'Knowledge_Base/Elsewhere/Edited.md'), /CONFLICT/);
  await staysOnce('Edited', 'External edit during move');
});

test('A deletion its folder refuses leaves the note out of the deleted notes (#903)', async (t) => {
  const { files, id, root } = await fixture(t);
  const note = await files.createNote(id, 'Locked');
  refuseUnlink(t, path.join(root, note.path));
  for (let attempt = 0; attempt < 2; attempt++)
    await assert.rejects(files.trashNote(note), /読み取り専用のため、削除できませんでした/);
  assert.deepEqual(await files.trashedNotes(id), []);
  assert.equal((await files.read(id, note.path)).hash, note.hash);
});

test('A damaged record of a deleted note hides no other and is named (#904)', async (t) => {
  const { files, id } = await fixture(t);
  const first = await files.trashNote(await files.createNote(id, 'First'));
  const second = await files.trashNote(await files.createNote(id, 'Second'));
  const damaged = '00000000-0000-4000-8000-000000000000';
  await writeFile(path.join(files.dataDir, 'note-trash', `${damaged}.json`), '');
  const listed = await files.trashedNotes(id);
  assert.deepEqual(
    listed
      .filter((note) => !('damaged' in note))
      .map((note) => note.id)
      .sort(),
    [first.id, second.id].sort(),
  );
  assert.deepEqual(
    listed.filter((note) => 'damaged' in note),
    [{ id: damaged, file: `${damaged}.json`, damaged: true }],
  );
  assert.equal((await files.restoreNote(id, first.id)).path, first.path);
});

test('A new note name over 200 UTF-8 bytes is refused in words before anything is written (#917)', async (t) => {
  const { files, id, root } = await fixture(t);
  // About 90 Japanese characters, as a meeting title pasted from a calendar.
  const long = '長い会議メモ'.repeat(15);
  await assert.rejects(files.createNote(id, long), (error: Error) => {
    assert.match(error.message, /200バイト/);
    assert.ok(!error.message.includes(root));
    return true;
  });
  const note = await files.createNote(id, 'Short');
  await assert.rejects(files.moveNote(note, `Knowledge_Base/Notes/${long}.md`), /200バイト/);
  assert.equal((await files.read(id, note.path)).hash, note.hash);
  assert.throws(() => newNoteFilename(long), /200バイト/);
  const fits = '長い会議メモ'.repeat(10);
  assert.equal(newNoteFilename(fits), `${fits}.md`);
  assert.equal((await files.createNote(id, fits)).path, `Knowledge_Base/Notes/${fits}.md`);
  // A note already named past the limit, as another tool can make it, still moves as it is.
  const named = 'メモ'.repeat(36);
  const placed = path.join(root, 'Knowledge_Base', 'Notes', `${named}.md`);
  await writeFile(placed, '# Kept\n');
  const existing = await files.read(id, `Knowledge_Base/Notes/${named}.md`);
  const moved = await files.moveNote(existing, `Knowledge_Base/${named}.md`);
  assert.equal(moved.path, `Knowledge_Base/${named}.md`);
});

test(
  'A folder name or a whole path too long for the system is refused in words when a note, file or folder is made, copied or moved, with nothing half made',
  { skip: process.platform === 'win32' && 'Windows says that such a path does not exist' },
  async (t) => {
    const { base, files, id, root } = await fixture(t);
    const note = await files.createNote(id, 'Short');
    const long = 'x'.repeat(300);
    // A folder that can be reached, in which no name of 190 bytes can.
    const limit = process.platform === 'darwin' ? 1024 : 4096;
    let deep = 'Knowledge_Base';
    while (path.join(root, deep).length < limit - 150)
      deep += `/${'d'.repeat(Math.min(100, limit - 101 - path.join(root, deep).length))}`;
    await mkdir(path.join(root, deep), { recursive: true });
    const name = 'n'.repeat(190);
    await mkdir(path.join(root, 'Knowledge_Base/Folder'));
    await mkdir(path.join(base, 'Other', 'Knowledge_Base', name), { recursive: true });
    const other = await files.register(path.join(base, 'Other'), 'Other', 'team');
    const noTrash = async () => assert.fail('nothing was moved');
    const before = (await readdir(root, { recursive: true })).sort();
    for (const [what, act] of [
      ['a new note in such a folder', () => files.createNote(id, 'New', `Knowledge_Base/${long}`)],
      ['a new note there', () => files.createNote(id, name, deep)],
      ['a move to such a folder', () => files.moveNote(note, `Knowledge_Base/${long}/Short.md`)],
      ['a move there', () => files.moveNote(note, `${deep}/${name}.md`)],
      [
        'a new note whose folder is made on the way to such a name',
        () => files.createNote(id, 'New', `Knowledge_Base/New/${long}`),
      ],
      [
        'a new note too long in a folder made for it',
        () => files.createNote(id, name, `${deep}/New`),
      ],
      ['a new folder there', () => files.createEntry(id, deep, { kind: 'folder', name })],
      ['a new file there', () => files.createEntry(id, deep, { kind: 'file', name })],
      [
        'a copy there',
        () => files.copyEntry(id, deep, path.join(root, 'Knowledge_Base/Folder'), name),
      ],
      [
        'a folder moved there',
        () => files.moveEntry(id, 'Knowledge_Base/Folder', `${deep}/${name}`),
      ],
      [
        'a folder of another vault moved there',
        () => files.moveAcross(other.scopeId, `Knowledge_Base/${name}`, id, deep, noTrash),
      ],
    ] as const) {
      await assert.rejects(
        act(),
        { message: '名前が長すぎます。UTF-8で200バイト以内にしてください。' },
        what,
      );
      assert.deepEqual((await readdir(root, { recursive: true })).sort(), before, what);
    }
    assert.equal((await files.read(id, note.path)).hash, note.hash);
  },
);
