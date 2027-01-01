import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs, {
  copyFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { FileService } from '../src/host/files';
import { connectedFixture, connectionRoot } from './fixtures/cloud';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori copy '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const vault = async (name: string) => {
    const root = path.join(base, name);
    await mkdir(root);
    const space = await files.register(root, name, 'personal');
    return {
      id: space.scopeId,
      root,
      write: async (relative: string, text: string | Buffer) => {
        const file = path.join(root, relative);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, text);
      },
      read: (relative: string) => readFile(path.join(root, relative), 'utf8'),
      exists: (relative: string) =>
        lstat(path.join(root, relative)).then(
          () => true,
          () => false,
        ),
    };
  };
  const a = await vault('A');
  /** Copies as the host's paste does, from knowledge. */
  const copy = async (id: string, from: string, toId: string, directory: string) =>
    files.copyEntry(toId, directory, await files.copySource(id, from), path.posix.basename(from), {
      scopeId: id,
      path: from,
    });
  return { base, files, a, vault, copy };
}

test("A copied note leads where the original's links led, and within the copy when its folder was copied", async (t) => {
  const { a, copy } = await fixture(t);
  /** A page whose body, relation and source name others; the rest of its YAML is only text. */
  const page = (two: string, top: string, folder = 'Knowledge_Base/project') =>
    `---\nrelations: [{rel: uses, target: ${two}}]\nsources:\n  - resource: ${folder}/two.md\n` +
    `summary: "[two](two.md)"\n---\n[two](${two}) [top](${top}#part) [web](https://example.com)\n`;
  const original = page('two.md', '../top.md');
  await a.write('Knowledge_Base/top.md', '# Top\n');
  await a.write('Knowledge_Base/project/one.md', original);
  await a.write('Knowledge_Base/project/two.md', '[one](one.md)\n');
  await a.write('Knowledge_Base/project/.hidden', 'stays');
  await a.write('Knowledge_Base/archive/2026/.keep', '');

  // One note: every relative link is rewritten for where the copy is.
  const note = await copy(a.id, 'Knowledge_Base/project/one.md', a.id, 'Knowledge_Base');
  assert.equal(note.path, 'Knowledge_Base/one.md');
  assert.equal(await a.read(note.path), page('project/two.md', 'top.md'));

  // A folder: links inside it lead within the copy, links out still lead out.
  const folder = await copy(a.id, 'Knowledge_Base/project', a.id, 'Knowledge_Base/archive/2026');
  const to = 'Knowledge_Base/archive/2026/project';
  assert.deepEqual(folder, {
    path: to,
    name: 'project',
    directory: true,
    layer: 'Knowledge_Base',
    note: false,
  });
  assert.equal(await a.read(`${to}/one.md`), page('two.md', '../../../top.md', to));
  assert.equal(await a.read(`${to}/two.md`), '[one](one.md)\n');
  // Hidden entries would be Schema in knowledge; they stay behind.
  assert.equal(await a.exists(`${to}/.hidden`), false);

  // Beside the original, the links are right as they are.
  assert.deepEqual(
    await copy(a.id, 'Knowledge_Base/project/one.md', a.id, 'Knowledge_Base/project'),
    {
      path: 'Knowledge_Base/project/one 2.md',
      name: 'one 2.md',
      directory: false,
      layer: 'Knowledge_Base',
      note: true,
    },
  );
  assert.equal(await a.read('Knowledge_Base/project/one 2.md'), original);
  assert.equal(await a.read('Knowledge_Base/project/one.md'), original);
});

test('A copy refuses a folder into itself, the knowledge folder, a folder holding a vault and aliases', async (t) => {
  const { base, files, a, copy } = await fixture(t);
  await a.write('Knowledge_Base/a/x.txt', 'x');
  await assert.rejects(copy(a.id, 'Knowledge_Base/a', a.id, 'Knowledge_Base/a'), /自分自身/);
  await a.write('Knowledge_Base/a/inner/y.txt', 'y');
  await assert.rejects(copy(a.id, 'Knowledge_Base/a', a.id, 'Knowledge_Base/a/inner'), /自分自身/);
  await assert.rejects(files.copySource(a.id, 'Knowledge_Base'), /vault の設定/);
  await assert.rejects(files.copySource(a.id, '.irori/scope.json'), /ナレッジかコンテンツ/);
  await a.write('Knowledge_Base/shelf/inner/readme.md', '# Inner\n');
  await files.register(path.join(base, 'A/Knowledge_Base/shelf/inner'), 'Inner', 'personal');
  await assert.rejects(copy(a.id, 'Knowledge_Base/shelf', a.id, 'Knowledge_Base'), /別の vault/);
  // An alias inside a copied folder stays behind; one copied by itself is refused.
  await symlink(
    path.join(a.root, 'Knowledge_Base/a/x.txt'),
    path.join(a.root, 'Knowledge_Base/a/link.txt'),
  );
  const copied = await copy(a.id, 'Knowledge_Base/a', a.id, 'Knowledge_Base');
  assert.equal(copied.name, 'a 2');
  assert.equal(await a.exists('Knowledge_Base/a 2/x.txt'), true);
  assert.equal(await a.exists('Knowledge_Base/a 2/link.txt'), false);
  await assert.rejects(
    files.copyEntry(
      a.id,
      'Knowledge_Base',
      path.join(a.root, 'Knowledge_Base/a/link.txt'),
      'link.txt',
    ),
    /シンボリックリンク/,
  );
  assert.equal(await a.exists('Knowledge_Base/link.txt'), false);
});

/** Copies one file of a folder and then finds the disk full. */
const fullAfterOne = async (from: string, to: string) => {
  await mkdir(to);
  await copyFile(path.join(from, 'one.csv'), path.join(to, 'one.csv'));
  throw Object.assign(Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
};

test('A copy that fails partway leaves nothing of itself, and what took its name meanwhile stays', async (t) => {
  const { a, copy } = await fixture(t);
  await a.write('Knowledge_Base/project/one.csv', '1\n');
  await a.write('Knowledge_Base/project/two.csv', '2\n');
  await a.write('Knowledge_Base/memo.txt', 'mine');
  const into = path.join(a.root, 'Knowledge_Base/archive');
  await mkdir(into);
  const cut = t.mock.method(fs, 'cp', fullAfterOne);
  await assert.rejects(
    copy(a.id, 'Knowledge_Base/project', a.id, 'Knowledge_Base/archive'),
    /ENOSPC/,
  );
  cut.mock.restore();
  assert.deepEqual(await readdir(into), []);
  assert.equal(await a.read('Knowledge_Base/project/two.csv'), '2\n');

  // Another program writes a file of that name once irori has found the name free.
  t.mock.method(fs, 'cp', async (...args: Parameters<typeof cp>) => {
    await writeFile(args[1] as string, 'theirs');
    await cp(...args);
  });
  await assert.rejects(copy(a.id, 'Knowledge_Base/memo.txt', a.id, 'Knowledge_Base/archive'), {
    code: 'EEXIST',
    message: /^同じ名前のファイルまたはフォルダが既にあります。$/,
  });
  assert.equal(await a.read('Knowledge_Base/archive/memo.txt'), 'theirs');
});

test('A note copied into another vault brings its managed images, never one that is a link to another file', async (t) => {
  const { base, a, vault, copy } = await fixture(t);
  const b = await vault('B');
  const bytes = Buffer.from('png bytes');
  const image = `_assets/image-${createHash('sha256').update(bytes).digest('hex')}.png`;
  await a.write(`Knowledge_Base/${image}`, bytes);
  const outside = path.join(base, 'outside-secret.txt');
  await writeFile(outside, 'not for the other vault');
  const linked = `_assets/image-${'0'.repeat(64)}.png`;
  await symlink(outside, path.join(a.root, 'Knowledge_Base', linked));
  const text = `# Note\n\n![x](${linked})\n![y](${image})\n`;
  await a.write('Knowledge_Base/note.md', text);
  await b.write('Knowledge_Base/inbox/.keep', '');
  const copied = await copy(a.id, 'Knowledge_Base/note.md', b.id, 'Knowledge_Base/inbox');
  assert.equal(copied.path, 'Knowledge_Base/inbox/note.md');
  assert.equal(await b.read('Knowledge_Base/inbox/note.md'), text);
  assert.equal(await b.read(`Knowledge_Base/inbox/${image}`), 'png bytes');
  assert.equal(await b.exists(`Knowledge_Base/inbox/${linked}`), false);
  assert.equal(await a.exists('Knowledge_Base/note.md'), true);
});

test('Copies go between knowledge and connected folders; a read-only one is only read', async (t) => {
  const { files, cloud, space, target } = await connectedFixture(t, { writable: true });
  const id = space.scopeId;
  await mkdir(path.join(space.root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(space.root, 'Knowledge_Base/memo.md'), '# Memo\n');
  await mkdir(path.join(target, 'shared/deep'), { recursive: true });
  await writeFile(path.join(target, 'shared/deep/data.csv'), 'a,b\n');
  await writeFile(path.join(target, 'shared/.sync'), 'sync state');

  const out = await cloud.copyEntry(
    id,
    connectionRoot,
    await files.copySource(id, 'Knowledge_Base/memo.md'),
    'memo.md',
  );
  assert.deepEqual(out, {
    path: `${connectionRoot}/memo.md`,
    name: 'memo.md',
    directory: false,
    layer: 'contents',
    note: true,
    writable: true,
  });
  assert.equal(await readFile(path.join(target, 'memo.md'), 'utf8'), '# Memo\n');

  const into = await files.copyEntry(
    id,
    'Knowledge_Base',
    await files.copySource(id, `${connectionRoot}/shared`),
    'shared',
  );
  assert.equal(into.path, 'Knowledge_Base/shared');
  assert.equal(
    await readFile(path.join(space.root, 'Knowledge_Base/shared/deep/data.csv'), 'utf8'),
    'a,b\n',
  );
  await assert.rejects(lstat(path.join(space.root, 'Knowledge_Base/shared/.sync')));

  const readOnly = await connectedFixture(t);
  const source = await readOnly.files.copySource(readOnly.space.scopeId, connectionRoot);
  await assert.rejects(
    readOnly.cloud.copyEntry(readOnly.space.scopeId, connectionRoot, source, 'again'),
    /読み取り専用/,
  );
});
