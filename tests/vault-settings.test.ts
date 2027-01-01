import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import {
  appendFile,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { saveVaultSettings } from '../src/host/vault-settings';
import { connectedFixture, connectionName } from './fixtures/cloud';
import { fullDisk } from './fixtures/full-disk';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Every file under a folder with its bytes, and every folder and link by its name. */
async function tree(root: string, prefix = ''): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(path.join(root, prefix), { withFileTypes: true })) {
    const rel = path.posix.join(prefix, entry.name);
    const at = path.join(root, rel);
    if (entry.isSymbolicLink()) out[rel] = `-> ${await readlink(at)}`;
    else if (entry.isDirectory()) Object.assign(out, { [rel]: 'folder' }, await tree(root, rel));
    else out[rel] = (await readFile(at)).toString('base64');
  }
  return out;
}

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori vault settings '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const id = (await files.register(root, 'Settings', 'personal')).scopeId;
  const write = async (relative: string, text: string | Buffer) => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  await write('Knowledge_Base/a.md', '# A\n\n[B](sub/b.md) [paper](../contents/paper.pdf)\n');
  await write('Knowledge_Base/sub/b.md', '---\nsources:\n  - resource: contents/paper.pdf\n---\n');
  await write('Knowledge_Base/.gitkeep', '');
  await write('contents/paper.pdf', 'paper');
  await write('taken/other.txt', 'other');
  await write('README.md', '# Own\n\n[A](Knowledge_Base/a.md)\n');
  // Text of a note not saved yet, which irori keeps by the note's path.
  const note = await files.read(id, 'Knowledge_Base/a.md');
  await files.draft({ ...note, text: 'typed' });
  return { files, root, id, write, device: path.join(base, 'device') };
}

const sheet = {
  name: 'Renamed',
  category: 'team',
  labels: { Knowledge_Base: 'Notes' },
  appearance: { color: 'koke' as const },
  icon: new Uint8Array(png),
  notes: {
    fields: { schemaVersion: 1 as const, newNoteDirectory: 'Knowledge_Base/sub' },
    expected: null,
  },
};

test('A refused save of a vault’s settings leaves every file and record as it was', async (t) => {
  const { files, root, id, device } = await fixture(t);
  const [before, kept, space] = [await tree(root), await tree(device), files.get(id)];
  const same = async () => {
    assert.deepEqual(await tree(root), before);
    assert.deepEqual(files.get(id), space);
    assert.deepEqual(Object.keys(await tree(device)).sort(), Object.keys(kept).sort());
    assert.equal((await files.read(id, 'Knowledge_Base/a.md')).draft?.text, 'typed');
  };
  // The second folder is refused after the first moved: the answer names its field.
  const taken = await saveVaultSettings({ files }, id, {
    ...sheet,
    folders: { Knowledge_Base: 'wiki', contents: 'taken' },
  });
  assert('refused' in taken);
  assert.equal(taken.field, 'contents');
  assert.match(taken.refused, /同じ名前|same name|already/);
  await same();
  // The knowledge folder emptied into the root goes back with what only kept it.
  const root2 = await saveVaultSettings({ files }, id, {
    ...sheet,
    folders: { Knowledge_Base: '.', contents: 'taken' },
  });
  assert('refused' in root2);
  assert.equal(root2.field, 'contents');
  await same();
  // A template that cannot be read, before anything is written.
  const template = await saveVaultSettings({ files }, id, {
    ...sheet,
    notes: {
      fields: {
        schemaVersion: 1,
        daily: { path: 'Knowledge_Base/{{date}}.md', template: '.irori/none.md' },
      },
      expected: null,
    },
  });
  assert('refused' in template);
  assert.equal(template.field, 'template');
  assert.match(template.refused, /none\.md/);
  await same();
  // What is no one field's is thrown, and nothing is kept either.
  await assert.rejects(
    saveVaultSettings({ files }, id, { ...sheet, icon: new Uint8Array([1, 2, 3]) }),
    /PNG/,
  );
  await assert.rejects(
    saveVaultSettings({ files }, id, {
      ...sheet,
      notes: { ...sheet.notes, expected: 'a'.repeat(64) },
    }),
  );
  await same();
});

test('A save of a vault’s settings writes all of it, and links follow both folders', async (t) => {
  const { files, root, id } = await fixture(t);
  const saved = await saveVaultSettings({ files }, id, {
    ...sheet,
    folders: { Knowledge_Base: 'wiki', contents: 'materials' },
    rootLayer: 'contents',
  });
  assert('space' in saved);
  assert.deepEqual(
    saved.renamed.map(({ layer, previous }) => [layer, previous]),
    [
      ['Knowledge_Base', 'Knowledge_Base'],
      ['contents', 'contents'],
    ],
  );
  const read = (relative: string) => readFile(path.join(root, relative), 'utf8');
  const { space } = saved;
  assert.equal(space.name, 'Renamed');
  assert.equal(space.rootLayer, 'contents');
  assert.deepEqual(space.contents, ['materials']);
  assert.equal(space.appearance?.color, 'koke');
  assert(space.appearance?.icon?.kind === 'image');
  assert(png.equals(await readFile(path.join(root, space.appearance.icon.path))));
  assert.deepEqual(files.get(id), space);
  assert.equal(JSON.parse(await read('.irori/notes.json')).newNoteDirectory, 'wiki/sub');
  assert.match(await read('wiki/sub/b.md'), /resource: "?materials\/paper\.pdf/);
  assert.equal(await read('materials/paper.pdf'), 'paper');
  // The note with unsaved text keeps it; its links are reported, not rewritten over it.
  assert.equal((await files.read(id, 'wiki/a.md')).draft?.text, 'typed');
  assert.deepEqual(saved.renamed[1].skipped, ['wiki/a.md']);
  assert.match(await read('README.md'), /\(wiki\/a\.md\)/);
  // A folder left as it is moves nothing and is not told of.
  const again = await saveVaultSettings({ files }, id, { folders: { Knowledge_Base: 'wiki' } });
  assert.deepEqual('space' in again && again.renamed, []);
});

/** A save refused at its last step, after both folders moved, once `meanwhile` has run. */
async function refusedLate(
  { files, id }: Awaited<ReturnType<typeof fixture>>,
  meanwhile: () => Promise<unknown>,
  expected: string | null = null,
) {
  const update = files.update.bind(files);
  files.update = async (scopeId, change, ...rest) => {
    if (!change.rootLayer) return update(scopeId, change, ...rest);
    await meanwhile();
    throw Error('No space left');
  };
  const refusal = await saveVaultSettings({ files }, id, {
    ...sheet,
    notes: { ...sheet.notes, expected },
    folders: { Knowledge_Base: 'wiki', contents: 'materials' },
    rootLayer: 'contents',
  }).then(
    () => assert.fail('saved'),
    (error: Error) => error.message,
  );
  files.update = update;
  return refusal;
}

test('A save refused late leaves what was written meanwhile, and names what is not as it was', async (t) => {
  const vault = await fixture(t);
  const { files, root, id, write } = vault;
  await write('.gitignore', '/contents/\n');
  await write('.irori/notes.json', '{"schemaVersion":1}\n');
  const expected = (await files.read(id, '.irori/notes.json')).hash;
  const b = await files.read(id, 'Knowledge_Base/sub/b.md');
  await files.draft({ ...b, text: 'b, typed first' });
  const before = await tree(root);
  const meanwhile = async () => {
    await write('Knowledge_Base/a.md', 'another a');
    await write('wiki/new.md', 'new there');
    await appendFile(path.join(root, '.gitignore'), 'build/\n');
    await write('.irori/notes.json', '{"schemaVersion":1,"other":true}\n');
    const scope = JSON.parse(await readFile(path.join(root, '.irori/scope.json'), 'utf8'));
    await write('.irori/scope.json', JSON.stringify({ ...scope, other: true }));
    await files.draft({ ...b, text: 'b, typed since' });
  };
  const refusal = await refusedLate(vault, meanwhile, expected);
  assert.match(refusal, /^No space left /);
  for (const name of ['Knowledge_Base/a 2.md', '.gitignore', '.irori/notes.json'])
    assert(refusal.includes(name), refusal);
  const read = (relative: string) => readFile(path.join(root, relative), 'utf8');
  assert.equal(await read('Knowledge_Base/a.md'), 'another a');
  assert.match(await read('Knowledge_Base/a 2.md'), /^# A/);
  assert.equal(await read('Knowledge_Base/new.md'), 'new there');
  assert.match(await read('.gitignore'), /build/);
  assert.equal(await read('.irori/notes.json'), '{"schemaVersion":1,"other":true}\n');
  // The declaration is as it was, with the field another program added.
  const scope = JSON.parse(Buffer.from(before['.irori/scope.json'], 'base64').toString());
  assert.deepEqual(JSON.parse(await read('.irori/scope.json')), { ...scope, other: true });
  assert.equal(files.get(id).name, 'Settings');
  assert.deepEqual(files.get(id).contents, ['contents']);
  assert.equal(await read('contents/paper.pdf'), 'paper');
  // Text not saved yet is with its note, the later over the earlier.
  assert.equal((await files.read(id, 'Knowledge_Base/a 2.md')).draft?.text, 'typed');
  const { draft } = await files.read(id, 'Knowledge_Base/sub/b.md');
  assert.deepEqual([draft?.text, draft?.earlier?.text], ['b, typed since', 'b, typed first']);
});

test('A folder that cannot go back keeps the name the vault declares, and the rest goes back', async (t) => {
  const vault = await fixture(t);
  const { files, root, id } = vault;
  const before = await tree(root);
  const refusal = await refusedLate(vault, async () => {
    const rename = fs.rename.bind(fs);
    t.mock.method(fs, 'rename', async (from: string, to: string) => {
      if (path.basename(from) === 'materials')
        throw Object.assign(Error('EACCES'), { code: 'EACCES', syscall: 'rename' });
      return rename(from, to);
    });
  });
  t.mock.restoreAll();
  assert.match(refusal, /materials/);
  assert.doesNotMatch(refusal, /wiki/);
  assert.deepEqual(files.get(id).contents, ['materials']);
  const now = await tree(root);
  assert.equal(now['materials/paper.pdf'], before['contents/paper.pdf']);
  assert.equal(now['Knowledge_Base/a.md'], before['Knowledge_Base/a.md']);
  assert.equal(files.get(id).knowledge, undefined);
  assert.equal(files.get(id).name, 'Settings');
  // The declaration on disk says the same.
  assert.deepEqual((await files.reloadDeclaration(id)).contents, ['materials']);
});

test('A refused save names the unsaved text that cannot follow a folder that stays', async (t) => {
  const { files, root, id, device } = await fixture(t);
  const b = await files.read(id, 'Knowledge_Base/sub/b.md');
  await files.draft({ ...b, text: 'b, typed' });
  const refuse = (code: string) => {
    throw Object.assign(Error(code), { code, syscall: 'write' });
  };
  // The folder cannot go back once it moved, and this device has room for no draft.
  const [rename, lstat] = [fs.rename.bind(fs), fs.lstat.bind(fs)];
  t.mock.method(fs, 'rename', async (from: string, to: string) =>
    path.basename(from) === 'wiki' ? refuse('EACCES') : rename(from, to),
  );
  t.mock.method(fs, 'lstat', async (file: string) =>
    path.dirname(file) === device && path.basename(file).startsWith('draft-')
      ? refuse('ENOSPC')
      : lstat(file),
  );
  await assert.rejects(
    saveVaultSettings({ files }, id, { folders: { Knowledge_Base: 'wiki' } }),
    ({ message }: Error) => {
      for (const name of ['wiki', 'wiki/a.md の下書き', 'wiki/sub/b.md の下書き'])
        assert(message.includes(name), message);
      return true;
    },
  );
  t.mock.restoreAll();
  assert.equal(files.get(id).knowledge, 'wiki');
  assert((await tree(root))['wiki/a.md']);
});

test('A layer folder’s rename is refused before anything moves, or goes back as a whole', async (t) => {
  const { files, root, id, write } = await fixture(t);
  // Not UTF-8, and without an end to its last line.
  const lines = Buffer.concat([Buffer.from([0x23, 0x83, 0x81, 0x0a]), Buffer.from('/contents/')]);
  await write('.gitignore', lines);
  const before = await tree(root);
  const ignore = path.join(root, '.gitignore');
  const moved = t.mock.method(fs, 'rename');
  // Root writes a read-only file all the same, so only another user sees this refusal.
  if (process.getuid?.() !== 0) {
    await chmod(ignore, 0o444);
    await assert.rejects(files.renameLayerFolder(id, 'contents', 'materials'), /「.gitignore」/);
    assert.equal(moved.mock.callCount(), 0);
    await chmod(ignore, 0o644);
  }
  moved.mock.restore();
  const vault = files.get(id).root;
  let full = false;
  for (const [what, at] of [
    // From then on nothing can be written, the way back included.
    ['full as .gitignore is written', (file) => (full ||= path.dirname(file) === vault)],
    ['no room for the declaration', (file) => path.dirname(file) === path.join(vault, '.irori')],
  ] as [string, (file: string) => boolean][]) {
    const room = fullDisk(t, at);
    // Refused for the disk alone: nothing is named as left behind.
    await assert.rejects(
      files.renameLayerFolder(id, 'contents', 'materials'),
      { code: 'ENOSPC' },
      what,
    );
    room();
    assert.deepEqual(await tree(root), before, what);
    assert.deepEqual(files.get(id).contents, ['contents'], what);
  }
  await files.renameLayerFolder(id, 'contents', 'materials');
  assert.deepEqual(await readFile(ignore), Buffer.concat([lines, Buffer.from('\n/materials/\n')]));
});

test('A refused save links the connected folders again where they were', async (t) => {
  const { files, space, cloud, target } = await connectedFixture(t);
  const id = space.scopeId;
  await mkdir(path.join(space.root, 'taken'));
  const saved = await saveVaultSettings({ files, cloud }, id, {
    name: 'Renamed',
    folders: { contents: 'taken' },
  });
  assert('refused' in saved);
  assert.equal(files.get(id).name, space.name);
  const entry = path.join(space.root, 'contents', connectionName);
  assert((await lstat(entry)).isSymbolicLink());
  assert.equal(await readlink(entry), target);
  assert.deepEqual(cloud.linkedPaths(id), [`contents/${connectionName}`]);
});
