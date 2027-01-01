import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs, {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { FileService } from '../src/host/files';
import { addNoteComment, moveFolderComments, readNoteComments } from '../src/host/comments';
import { brokenLinks, carriedImage, movedWith } from '../src/domain/vault-move';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori vault move '));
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
      all: async () => (await readdir(root, { recursive: true })).sort(),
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
  return { base, files, a: await vault('A'), b: await vault('B') };
}
const git = { userEmail: async () => 'person@example.com' };
const noTrash = async () => assert.fail('a move on one volume renames');

/** Makes every rename one between two disks, which the system refuses. */
const otherDisk = (t: TestContext) =>
  t.mock.method(fs, 'rename', async () => {
    throw Object.assign(Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
  });

test('Links between what moves to another vault and what stays are the ones that break', () => {
  const image = `_assets/image-${'a'.repeat(64)}.png`;
  const notes = [
    { path: 'K/a.md', text: '[b](b.md) [c](sub/c.md) [d](sub/d.md)' },
    { path: 'K/b.md', text: '[a](a.md)' },
    { path: 'K/sub/c.md', text: `[d](d.md) [a](../a.md) ![x](${image}) [web](https://x.test)` },
    { path: 'K/sub/d.md', text: '[c](c.md)' },
  ];
  // A folder: a.md's two links in and c.md's link out; links inside the folder hold.
  assert.equal(brokenLinks(notes, 'K/sub'), 3);
  // A note: its three links out, and b.md's and c.md's links in.
  assert.equal(brokenLinks(notes, 'K/a.md'), 5);
  // A note's managed image goes with it: two links out, two in.
  assert.equal(brokenLinks(notes, 'K/sub/c.md'), 4);
  assert.ok(carriedImage('K/sub/c.md', `K/sub/${image}`));
  assert.ok(!carriedImage('K/sub/c.md', `K/${image}`));
  assert.ok(movedWith('K/sub', 'K/sub/c.md') && !movedWith('K/sub', 'K/subway.md'));
});

test('A note moves into another vault with its managed images, comments and draft', async (t) => {
  const { files, a, b } = await fixture(t);
  const bytes = Buffer.from('png bytes');
  const image = `_assets/image-${createHash('sha256').update(bytes).digest('hex')}.png`;
  await a.write(`Knowledge_Base/${image}`, bytes);
  await a.write('Knowledge_Base/note.md', `# Note\n\n![x](${image})\n`);
  await b.write('Knowledge_Base/inbox/note.md', 'taken');
  await addNoteComment(files, git, a.id, 'Knowledge_Base/note.md', { body: 'keep this' });
  const note = await files.read(a.id, 'Knowledge_Base/note.md');
  await files.draft({ ...note, text: '# Note\n\nunsaved\n' });

  const moved = await files.moveAcross(
    a.id,
    'Knowledge_Base/note.md',
    b.id,
    'Knowledge_Base/inbox',
    noTrash,
  );
  assert.equal(moved.entry.path, 'Knowledge_Base/inbox/note 2.md');
  assert.deepEqual(moved.files, ['Knowledge_Base/note.md']);
  assert.equal(await b.read('Knowledge_Base/inbox/note.md'), 'taken');
  assert.match(await b.read('Knowledge_Base/inbox/note 2.md'), /!\[x\]/);
  assert.equal(await b.read(`Knowledge_Base/inbox/${image}`), 'png bytes');
  assert.ok(!(await a.exists('Knowledge_Base/note.md')));
  // The image stays for any other note that shows it.
  assert.ok(await a.exists(`Knowledge_Base/${image}`));
  assert.equal(
    (await files.read(b.id, 'Knowledge_Base/inbox/note 2.md')).draft?.text,
    '# Note\n\nunsaved\n',
  );

  const kept = await moveFolderComments(
    files,
    a.id,
    { from: 'Knowledge_Base/note.md', to: moved.entry.path },
    b.id,
  );
  assert.deepEqual(kept, []);
  assert.deepEqual(
    (await readNoteComments(files, b.id, moved.entry.path)).map((comment) => comment.body),
    ['keep this'],
  );
});

test('A folder moves whole; the knowledge folder, a move within one vault and a file outside Knowledge are refused', async (t) => {
  const { files, a, b } = await fixture(t);
  await a.write('Knowledge_Base/project/one.md', '[two](two.md)');
  await a.write('Knowledge_Base/project/data/table.csv', 'a,b');
  await b.write('Knowledge_Base/.keep', '');
  const moved = await files.moveAcross(
    a.id,
    'Knowledge_Base/project',
    b.id,
    'Knowledge_Base',
    noTrash,
  );
  assert.equal(moved.entry.path, 'Knowledge_Base/project');
  assert.deepEqual(moved.files.sort(), [
    'Knowledge_Base/project/data/table.csv',
    'Knowledge_Base/project/one.md',
  ]);
  assert.equal(await b.read('Knowledge_Base/project/data/table.csv'), 'a,b');
  assert.ok(!(await a.exists('Knowledge_Base/project')));
  await assert.rejects(files.moveAcross(a.id, 'Knowledge_Base', b.id, 'Knowledge_Base', noTrash));
  await a.write('Knowledge_Base/x.md', 'x');
  await assert.rejects(
    files.moveAcross(a.id, 'Knowledge_Base/x.md', a.id, 'Knowledge_Base', noTrash),
  );
  // Only knowledge: a hidden Schema file is not knowledge.
  await a.write('.irori/notes.json', '{}');
  await assert.rejects(
    files.moveAcross(a.id, '.irori/notes.json', b.id, 'Knowledge_Base', noTrash),
  );
});

test('A move to a vault on another disk copies everything before the original goes to the trash', async (t) => {
  const { base, files, a, b } = await fixture(t);
  otherDisk(t);
  await a.write('Knowledge_Base/project/one.md', '# One\n');
  await a.write('Knowledge_Base/project/data/table.csv', 'a,b');
  await b.write('Knowledge_Base/.keep', '');
  await files.draft({ ...(await files.read(a.id, 'Knowledge_Base/project/one.md')), text: 'mine' });
  const trashed = path.join(base, 'trash');
  const moved = await files.moveAcross(
    a.id,
    'Knowledge_Base/project',
    b.id,
    'Knowledge_Base',
    async (filename) => {
      // By now the other vault holds it whole.
      assert.equal(await b.read('Knowledge_Base/project/one.md'), '# One\n');
      assert.equal(await b.read('Knowledge_Base/project/data/table.csv'), 'a,b');
      await rename(filename, trashed);
    },
  );
  assert.equal(moved.entry.path, 'Knowledge_Base/project');
  assert.ok(!(await a.exists('Knowledge_Base/project')));
  assert.equal(await readFile(path.join(trashed, 'one.md'), 'utf8'), '# One\n');
  const note = await files.read(b.id, 'Knowledge_Base/project/one.md');
  assert.deepEqual([note.text, note.draft?.text], ['# One\n', 'mine']);
});

test('A move to another disk that fails leaves the original whole, with its draft, and nothing of itself in the other vault', async (t) => {
  const { files, a, b } = await fixture(t);
  otherDisk(t);
  await a.write('Knowledge_Base/project/one.md', '# One\n');
  await a.write('Knowledge_Base/project/two.md', '# Two\n');
  const before = await b.all();
  await files.draft({ ...(await files.read(a.id, 'Knowledge_Base/project/one.md')), text: 'mine' });
  const move = (trash: (filename: string) => Promise<void>) =>
    files.moveAcross(a.id, 'Knowledge_Base/project', b.id, 'Knowledge_Base', trash);
  const whole = async (what: string) => {
    const note = await files.read(a.id, 'Knowledge_Base/project/one.md');
    assert.deepEqual([note.text, note.draft?.text], ['# One\n', 'mine'], what);
    assert.equal(await a.read('Knowledge_Base/project/two.md'), '# Two\n', what);
    // Not even the knowledge folder made for it.
    assert.deepEqual(await b.all(), before, what);
  };
  const full = t.mock.method(fs, 'cp', async (from: string, to: string) => {
    await mkdir(to);
    await copyFile(path.join(from, 'one.md'), path.join(to, 'one.md'));
    throw Object.assign(Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  });
  await assert.rejects(
    move(async () => assert.fail('nothing is deleted before it is copied')),
    { code: 'ENOSPC' },
  );
  full.mock.restore();
  await whole('a copy cut short');
  await assert.rejects(
    move(async () => {
      throw Error('No trash here');
    }),
    /No trash here/,
  );
  await whole('a trash that refuses');

  // A read-only folder in it is copied as one.
  const locked = path.join(a.root, 'Knowledge_Base/project/locked');
  await a.write('Knowledge_Base/project/locked/three.md', '# Three\n');
  await chmod(locked, 0o555);
  try {
    await assert.rejects(
      move(async () => {
        throw Error('No trash here');
      }),
      /No trash here$/,
    );
  } finally {
    await chmod(locked, 0o755);
  }
  await whole('a read-only folder in what moves');
});

test('A note whose move to another disk fails leaves its image and their folders out of the other vault', async (t) => {
  const { files, a, b } = await fixture(t);
  otherDisk(t);
  const bytes = Buffer.from('png bytes');
  const image = `_assets/image-${createHash('sha256').update(bytes).digest('hex')}.png`;
  await a.write(`Knowledge_Base/${image}`, bytes);
  await a.write('Knowledge_Base/note.md', `![x](${image})\n`);
  const before = await b.all();
  const move = (trash: (filename: string) => Promise<void>) =>
    files.moveAcross(a.id, 'Knowledge_Base/note.md', b.id, 'Knowledge_Base', trash);
  await assert.rejects(
    move(async () => {
      throw Error('No trash here');
    }),
    /No trash here$/,
  );
  assert.deepEqual(await b.all(), before);
  assert.equal(await a.read('Knowledge_Base/note.md'), `![x](${image})\n`);

  // A trash that took the original and then reports a failure leaves the copy, with its image.
  await assert.rejects(
    move(async (filename) => {
      await rm(filename);
      throw Error('The trash went away');
    }),
    /The trash went away$/,
  );
  assert.equal(await b.read('Knowledge_Base/note.md'), `![x](${image})\n`);
  assert.equal(await b.read(`Knowledge_Base/${image}`), 'png bytes');
});
