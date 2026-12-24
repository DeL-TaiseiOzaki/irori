import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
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
