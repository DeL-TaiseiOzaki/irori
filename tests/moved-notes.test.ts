import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { movedNotes } from '../src/host/moved-notes';

const text = '# 会議\n\n一。\n';
/** A vault with `wiki/a.md`, which a window has read, and `at` for its files' places. */
async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori moved notes '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'vault');
  await mkdir(path.join(root, 'wiki', 'old'), { recursive: true });
  const { scopeId } = await files.register(root, 'Vault', 'personal');
  const at = (rel: string) => path.join(root, rel);
  await writeFile(at('wiki/a.md'), text);
  const notes = movedNotes(files);
  const doc = await notes.read(scopeId, 'wiki/a.md');
  /**
   * Files made from here on are later than the last look at a note, as this disk tells time:
   * by their birth or, where it keeps none, by their last change. Its clock can lag behind.
   */
  const later = async () => {
    const looked = Date.now();
    const probe = path.join(base, 'probe');
    for (const deadline = looked + 10_000; ;) {
      await writeFile(probe, '');
      const { birthtimeMs, ctimeMs } = await stat(probe, { bigint: true });
      await rm(probe);
      if (Number(birthtimeMs || ctimeMs) > looked) return;
      assert.ok(Date.now() < deadline, 'a new file has a later time than an old one');
    }
  };
  const find = async (rel = 'wiki/a.md') => {
    const { path, hash } = await notes.find(scopeId, rel, doc.hash);
    return hash ? path : undefined;
  };
  return { base, root, files, scopeId, at, notes, doc, find, later };
}

test('A note moved by another program is found where its file is', async (t) => {
  const { at, notes, scopeId, find, later } = await fixture(t);
  // A file with the same text at both ends of the move is not it.
  await later();
  await writeFile(at('wiki/twin.md'), text);
  await rename(at('wiki/a.md'), at('wiki/old/b.md'));
  assert.equal(await find(), 'wiki/old/b.md');
  // It is followed from there, now with its folder.
  assert.equal((await notes.read(scopeId, 'wiki/old/b.md')).text, text);
  await rename(at('wiki/old'), at('wiki/new'));
  assert.equal(await find('wiki/old/b.md'), 'wiki/new/b.md');
});

test('A note copied and deleted, as by a checkout, is found in its one new file', async (t) => {
  const { at, find, later } = await fixture(t);
  await copyFile(at('wiki/a.md'), at('wiki/old/b.md'));
  // The file is found as long as it is there.
  assert.equal(await find(), 'wiki/a.md');
  await later();
  await rm(at('wiki/a.md'));
  assert.equal(await find(), undefined, 'the copy stood there while the note did');
  await writeFile(at('wiki/c.txt'), text);
  await writeFile(at('wiki/d.md'), text);
  assert.equal(await find(), 'wiki/d.md');
  await writeFile(at('wiki/e.md'), text);
  assert.equal(await find(), undefined, 'two files cannot be told apart');
});

test('A note is not taken for another file with the same text', async (t) => {
  const { at, notes, scopeId, find, later } = await fixture(t);
  await later();
  // Copied to an archive, then moved and changed: its own file is there, as another version.
  await copyFile(at('wiki/a.md'), at('wiki/old/a.md'));
  await rename(at('wiki/a.md'), at('wiki/b.md'));
  await writeFile(at('wiki/b.md'), `${text}二。\n`);
  assert.equal(await find(), undefined);
  // Any empty note has the text of an empty one. Its own file is still found.
  await writeFile(at('wiki/empty.md'), '');
  const { hash } = await notes.read(scopeId, 'wiki/empty.md');
  await later();
  await writeFile(at('wiki/new.md'), '');
  await rename(at('wiki/empty.md'), at('wiki/old/empty.md'));
  assert.equal((await notes.find(scopeId, 'wiki/empty.md', hash)).path, 'wiki/old/empty.md');
  await rm(at('wiki/old/empty.md'));
  const gone = await notes.find(scopeId, 'wiki/empty.md', hash);
  assert.deepEqual([gone.path, gone.hash], ['wiki/empty.md', '']);
});

test('A deleted note is not looked for where it cannot have moved', async (t) => {
  const { base, root, at, files, scopeId, notes, find, later } = await fixture(t);
  await later();
  const inner = path.join(root, 'inner');
  await mkdir(path.join(root, '.trash'));
  await mkdir(inner);
  await files.register(inner, 'Inner', 'team');
  await symlink(base, at('wiki/link'));
  await rename(at('wiki/a.md'), at('.trash/a.md'));
  for (const place of ['inner/a.md', 'device/a.md'])
    await copyFile(at('.trash/a.md'), path.join(place.startsWith('inner') ? root : base, place));
  // The same words with one more line are another version.
  await writeFile(at('wiki/b.md'), `${text}二。\n`);
  assert.equal(await find(), undefined);
  // One of a file's two names tells nothing of the other.
  await link(at('wiki/b.md'), at('wiki/old/b.md'));
  const { hash } = await notes.read(scopeId, 'wiki/b.md');
  await rm(at('wiki/b.md'));
  assert.equal((await notes.find(scopeId, 'wiki/b.md', hash)).hash, '');
  // Nor does a vault whose folder is away tell anything of its notes.
  await rename(root, `${root} away`);
  await assert.rejects(notes.find(scopeId, 'wiki/b.md', hash), /vault/);
});

test('The unsaved words of a deleted note are kept and listed, with nothing open', async (t) => {
  const { root, at, files, scopeId, notes, doc, later } = await fixture(t);
  await rm(at('wiki/a.md'));
  await later();
  await writeFile(at('wiki/c.md'), text);
  await files.draft({ ...doc, text: `${text}書いた。\n` });
  // Without a version there is nothing to look for, only what this device keeps.
  const left = await notes.find(scopeId, 'wiki/a.md', '');
  assert.deepEqual(
    { ...left, draft: left.draft?.text },
    { scopeId, path: 'wiki/a.md', text: '', hash: '', draft: `${text}書いた。\n` },
  );
  // Words beside a file that is there are not lost.
  await files.draft({ ...(await notes.read(scopeId, 'wiki/c.md')), text: '書いた。\n' });
  assert.deepEqual(await notes.lost(scopeId), ['wiki/a.md']);
  // Nor are they when irori itself puts the folder of that file in the system's trash.
  await files.trashEntry(scopeId, 'wiki', (folder) => rename(folder, `${root} trash`));
  assert.equal((await notes.find(scopeId, 'wiki/c.md', '')).draft?.text, '書いた。\n');
  await rename(`${root} trash`, at('wiki'));
  // A vault whose folder is away has not lost its notes.
  await rename(root, `${root} away`);
  assert.deepEqual(await notes.lost(scopeId), []);
});

test('A note whose file is gone is saved at its place again, over nothing', async (t) => {
  const { at, files, notes, scopeId, doc } = await fixture(t);
  await notes.read(scopeId, 'wiki/a.md');
  await rm(at('wiki'), { recursive: true });
  const words = `${text}書いた。\n`;
  await assert.rejects(files.save({ ...doc, text: words }), /ENOENT/);
  const gone = await notes.find(scopeId, 'wiki/a.md', doc.hash);
  assert.equal(gone.draft?.text, words);
  const saved = await files.save({ ...gone, text: words }, 'editor', undefined, [gone.draft!]);
  assert.equal(await readFile(at('wiki/a.md'), 'utf8'), words);
  assert.deepEqual(await notes.read(scopeId, 'wiki/a.md'), saved);
  // A file that came back meanwhile is another version of the note, not one to replace.
  await writeFile(at('wiki/a.md'), text);
  await assert.rejects(files.save({ ...gone, text: words }), /CONFLICT/);
  assert.equal(await readFile(at('wiki/a.md'), 'utf8'), text);
  assert.equal((await files.readDraft(doc))?.text, words);
  // Words given up leave no draft, whatever they were written on.
  await files.draft(gone);
  assert.equal(await files.readDraft(doc), undefined);
});
