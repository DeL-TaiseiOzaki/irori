import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  writeFile,
  symlink,
  rm,
  rename,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService, draftFile, hash } from '../src/host/files';
import { textFileByteLimit } from '../src/domain/viewers';
import { owner } from '../src/domain/scopes';
import type { Space } from '../src/domain/types';
import { fullDisk } from './fixtures/full-disk';
import { symbolicLinks } from './fixtures/links';

async function fixture(t: any) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori test 日本語 '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  return { base, files };
}
async function add(
  base: string,
  files: FileService,
  name: string,
  category: Space['category'] = 'team',
) {
  const root = path.join(base, name);
  await mkdir(root, { recursive: true });
  return files.register(root, name, category);
}
test('Vaults with the same paths stay apart, and each keeps its ID and category after a restart and its ID on another device', async (t) => {
  const { base, files } = await fixture(t);
  const spaces = [];
  for (let i = 0; i < 5; i++) {
    const s = await add(
      base,
      files,
      `KB ${i}`,
      i === 0 ? 'personal' : i === 4 ? 'organization' : 'team',
    );
    spaces.push(s);
    const d = await files.createNote(s.scopeId, '同じ名前');
    await files.save({ ...d, text: `# 空間 ${i}\n` });
  }
  assert.equal(new Set(spaces.map((s) => s.scopeId)).size, 5);
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await files.read(spaces[i].scopeId, 'Knowledge_Base/Notes/同じ名前.md')).text,
      `# 空間 ${i}\n`,
    );
  const reopened = new FileService(files.dataDir);
  await reopened.init();
  assert.deepEqual(reopened.list(), spaces);
  const portable = JSON.parse(
    await readFile(path.join(spaces[0].root, '.irori/scope.json'), 'utf8'),
  );
  assert(!('root' in portable));
  const moved = path.join(base, 'moved');
  await rename(spaces[0].root, moved);
  const other = new FileService(path.join(base, 'other-device'));
  await other.init();
  assert.equal((await other.register(moved, 'ignored', 'team')).scopeId, spaces[0].scopeId);
});
test('A file belongs to the innermost vault, and no path of a vault reaches another or out of it', async (t) => {
  const { base, files } = await fixture(t);
  const parent = await add(base, files, 'personal', 'personal');
  const nested = await add(parent.root, files, 'team');
  assert.equal(owner(files.list(), path.join(nested.root, 'AGENTS.md'))?.scopeId, nested.scopeId);
  assert(!(await files.entries(parent.scopeId, '')).some((e) => e.path === 'team'));
  await assert.rejects(files.resolve(parent.scopeId, 'team'), /別の vault の中です/);
  await mkdir(path.join(base, 'selected folder'));
  await assert.rejects(files.resolve(parent.scopeId, '../selected folder'), /Path|Invalid|パス/);
});
test(
  'No vault lies in the Contents of another, added before it, after it or by a pulled declaration',
  symbolicLinks,
  async (t) => {
    const { base, files } = await fixture(t);
    const parent = await add(base, files, 'parent', 'personal');
    // A folder linked in Contents is in it, and so is one reached by another name.
    const cloud = path.join(base, 'selected folder');
    await mkdir(path.join(cloud, 'nested'), { recursive: true });
    await mkdir(path.join(parent.root, 'contents'));
    await symlink(cloud, path.join(parent.root, 'contents', 'drive'), 'dir');
    const alias = path.join(base, 'alias');
    await symlink(path.join(parent.root, 'contents'), alias, 'dir');
    for (const folder of [cloud, path.join(cloud, 'nested'), alias])
      await assert.rejects(
        files.register(folder, 'Inside', 'team'),
        /Contents の中にあるフォルダは|inside another vault's Contents/,
        folder,
      );
    // A vault that would take a listed one into its Contents is refused in the same words
    // when it is added and when a pull moves its Contents there.
    const message =
      /^(このフォルダの Contents の中に別の vault があります。|Another vault is inside the Contents of this folder\.)$/;
    const around = path.join(base, 'around');
    await add(path.join(around, 'contents'), files, 'child');
    await assert.rejects(files.register(around, 'Around', 'personal'), { message });
    await add(path.join(parent.root, 'shared'), files, 'child');
    const meta = JSON.parse(await readFile(path.join(parent.root, '.irori/scope.json'), 'utf8'));
    const pulled = JSON.stringify({ ...meta, contents: ['shared'] });
    assert.match((await files.incomingDeclarationProblem(parent.scopeId, pulled))!, message);
  },
);
test('A save over a note changed on disk is refused and keeps both: the file, and the words as a draft, after a restart too', async (t) => {
  const { base, files } = await fixture(t);
  const s = await add(base, files, 'my KB');
  const d = await files.createNote(s.scopeId, '日本語 note');
  await writeFile(path.join(s.root, d.path), '# Agent edited 日本語\n');
  await assert.rejects(files.save({ ...d, text: '# My dirty draft\n' }), /CONFLICT/);
  const current = await files.read(s.scopeId, d.path);
  assert.equal(current.text, '# Agent edited 日本語\n');
  assert.equal(current.draft?.text, '# My dirty draft\n');
  const restart = new FileService(files.dataDir);
  await restart.init();
  assert.equal((await restart.read(s.scopeId, d.path)).draft?.text, '# My dirty draft\n');
  const merged = await files.save({ ...current, text: current.text + '\nMy merged draft\n' });
  assert.equal(merged.draft, undefined);
});
test('A link in a vault gives a drawn page no hidden file', symbolicLinks, async (t) => {
  const { base, files } = await fixture(t);
  const { scopeId, root } = await add(base, files, 'Pages');
  await mkdir(path.join(root, '.git'), { recursive: true });
  await writeFile(path.join(root, '.git', 'config'), 'token');
  await writeFile(path.join(root, '.env'), 'token');
  await writeFile(path.join(root, 'data.json'), '{}');
  await symlink(path.join(root, '.git'), path.join(root, 'git'), 'dir');
  await symlink(path.join(root, 'data.json'), path.join(root, 'linked.json'));
  await symlink(path.join(root, '.env'), path.join(root, 'env.txt'));
  for (const file of ['git/config', 'env.txt'])
    await assert.rejects(files.resolveOpen(scopeId, file), /hidden/, file);
  for (const file of ['data.json', 'linked.json', '.env']) await files.resolveOpen(scopeId, file);
});
test(
  'A save does not write through a link that took the place of the note',
  symbolicLinks,
  async (t) => {
    const { base, files } = await fixture(t);
    const s = await add(base, files, 'KB');
    const d = await files.createNote(s.scopeId, 'safe');
    const outside = path.join(base, 'outside.md');
    await writeFile(outside, 'outside');
    await rm(path.join(s.root, d.path));
    await symlink(outside, path.join(s.root, d.path));
    await assert.rejects(
      files.save({ ...d, text: 'changed' }),
      /リンク先がこの vault の中にありません/,
    );
    assert.equal(await readFile(outside, 'utf8'), 'outside');
  },
);

test('Text over 2 MiB in UTF-8 or holding NUL is refused with the file and its draft as they were; 2 MiB is saved', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'text limits');
  const note = await files.createNote(space.scopeId, 'retained');
  await files.draft({ ...note, text: 'Existing recoverable draft' });
  const oversized = '資'.repeat(Math.floor(textFileByteLimit / 3) + 1);
  assert(oversized.length < textFileByteLimit, 'The limit counts UTF-8 bytes, not characters');
  for (const [text, error] of [
    [oversized, /2 MiB/],
    ['Binary\0text', /バイナリファイル/],
  ] as const) {
    await assert.rejects(files.save({ ...note, text }), error);
    assert(
      (await readFile(path.join(space.root, note.path), 'utf8')) === note.text,
      'Rejected save keeps the original bytes',
    );
    assert.equal(
      (await files.read(space.scopeId, note.path)).draft?.text,
      'Existing recoverable draft',
    );
  }
  const boundary =
    '資'.repeat(Math.floor(textFileByteLimit / 3)) + 'x'.repeat(textFileByteLimit % 3);
  assert.equal(Buffer.byteLength(boundary), textFileByteLimit);
  const saved = await files.save({ ...note, text: boundary });
  assert(saved.text === boundary, 'An exact-limit UTF-8 file remains readable');
  assert.equal(saved.draft, undefined);
});

test('A save answers with what it wrote, also when another program answers at once', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'answered KB');
  const note = await files.createNote(space.scopeId, 'answered');
  const filename = path.join(space.root, note.path);
  const outside = '# answered\n\nTyped, tidied by a formatter.\n';
  const replaced = t.mock.method(fs, 'rename', async (from: string, to: string) => {
    await rename(from, to);
    if (to === filename) await writeFile(filename, outside);
  });
  const text = '# answered\n\nTyped.  \n';
  const saved = await files.save({ ...note, text });
  replaced.mock.restore();
  const written = { scopeId: space.scopeId, path: note.path, text, hash: hash(text) };
  assert.deepEqual(saved, written);
  assert.equal(await readFile(filename, 'utf8'), outside);
  // What the other program wrote is an outside version: the next save is refused, not written over it.
  await assert.rejects(files.save({ ...saved, text: `${text}More.\n` }), /CONFLICT/);
  assert.equal(await readFile(filename, 'utf8'), outside);
});

test('A save the disk cannot finish leaves the old file whole and the words as a draft', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'full disk KB');
  let note = await files.createNote(space.scopeId, 'full');
  const filename = path.join(space.root, note.path);
  for (const step of ['writeFile', 'sync'] as const) {
    const open = fs.open;
    const opened = t.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
      const handle = await open(...args);
      if (path.dirname(String(args[0])) === path.dirname(filename))
        t.mock.method(handle, step, async () => {
          throw Object.assign(Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
        });
      return handle;
    });
    const text = `${note.text}Typed before ${step}.\n`;
    await assert.rejects(files.save({ ...note, text }), { code: 'ENOSPC' }, step);
    opened.mock.restore();
    assert.equal(await readFile(filename, 'utf8'), note.text, step);
    assert.deepEqual(await readdir(path.dirname(filename)), [path.basename(filename)], step);
    const { draft, ...shown } = await files.read(space.scopeId, note.path);
    assert.deepEqual(shown, note, step);
    assert.deepEqual(draft, { text, baseHash: note.hash }, step);
    // Once there is room, the same words are saved.
    note = await files.save({ ...note, text });
    assert.equal(await readFile(filename, 'utf8'), text, step);
  }
});

test('A vault whose .gitignore the disk cannot finish gets its contents line by the next try, after the lines already there', async (t) => {
  const { base, files } = await fixture(t);
  for (const [what, before] of [
    ['none yet', undefined],
    // Not UTF-8, and without an end to its last line.
    ['lines of its own', Buffer.from([0x23, 0x83, 0x81, 0x0a, 0x62, 0x75, 0x69, 0x6c, 0x64])],
  ] as const) {
    await mkdir(path.join(base, `ignores ${what}`));
    const root = await fs.realpath(path.join(base, `ignores ${what}`));
    const ignore = path.join(root, '.gitignore');
    if (before) await writeFile(ignore, before);
    const entries = await readdir(root);
    const room = fullDisk(t, (file) => path.dirname(file) === root);
    await assert.rejects(files.register(root, 'KB', 'personal'), { code: 'ENOSPC' }, what);
    room();
    assert.deepEqual(await readdir(root), entries, what);
    if (before) assert.deepEqual(await readFile(ignore), before, what);
    await files.register(root, 'KB', 'personal');
    assert.deepEqual(
      await readFile(ignore),
      Buffer.concat([...(before ? [before, Buffer.from('\n')] : []), Buffer.from('/contents/\n')]),
      what,
    );
  }
});

test('A folder that could not be registered is as it was, and becomes a vault by the next try', async (t) => {
  const { base, files } = await fixture(t);
  const list = path.join(files.dataDir, 'spaces.json');
  const before = { 'note.md': '# Mine\n', '.gitignore': 'build/\n' };
  for (const what of ['its declaration', 'the list of vaults']) {
    await mkdir(path.join(base, what));
    const root = await fs.realpath(path.join(base, what));
    for (const [name, text] of Object.entries(before)) await writeFile(path.join(root, name), text);
    const kept = files.list();
    const register = () => files.register(root, what, 'personal');
    if (what === 'its declaration') {
      const room = fullDisk(t, (file) => path.basename(file) === 'scope.json');
      await assert.rejects(register(), { code: 'ENOSPC' });
      room();
    } else {
      // Nothing can be written where a folder is.
      await rename(list, `${list}.aside`);
      await mkdir(list);
      await assert.rejects(register(), /通常のファイルではありません/);
      await rm(list, { recursive: true });
      await rename(`${list}.aside`, list);
    }
    assert.deepEqual(files.list(), kept, what);
    assert.deepEqual((await readdir(root)).sort(), ['.gitignore', 'note.md'], what);
    for (const [name, text] of Object.entries(before))
      assert.equal(await readFile(path.join(root, name), 'utf8'), text, `${what}: ${name}`);
    const made = await register();
    assert.equal(made.name, what);
    const restarted = new FileService(files.dataDir);
    await restarted.init();
    assert.deepEqual(restarted.list(), [...kept, made], what);
  }
});

test('A note keeps every byte, saved unchanged or edited', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'bytes KB');
  let note = await files.createNote(space.scopeId, 'bytes');
  const original =
    '\ufeff---\r\n# YAML comment\r\nunknown: "kept"\r\n---\r\n# 日本語\r\n\r\n![[埋め込み]]\r\n';
  await writeFile(path.join(space.root, note.path), original);
  await files.save(await files.read(space.scopeId, note.path));
  assert.equal(await readFile(path.join(space.root, note.path), 'utf8'), original);
  note = await files.read(space.scopeId, note.path);
  for (const text of [
    '\ufeff# Mark\n',
    '# Windows\r\n\r\nText.\r\n',
    '# Mixed\r\n\nText.\rOld.\n',
    'No last line end',
    '',
  ]) {
    const saved = await files.save({ ...note, text });
    assert.deepEqual(saved, { ...note, text, hash: hash(text) });
    assert.deepEqual(await files.read(space.scopeId, note.path), saved);
    // The bytes it replaced stay on this device, for a program that wrote just before it.
    const replaced = path.join(files.dataDir, `backup-${note.hash}.txt`);
    assert.equal(await readFile(replaced, 'utf8'), note.text);
    note = saved;
  }
  // Half of an emoji is no text a file can hold. The save says what it was given, so the
  // editor's words are saved, and the version is the file's.
  const saved = await files.save({ ...note, text: 'Half \ud83d.\n' });
  assert.equal(saved.text, 'Half \ud83d.\n');
  assert.equal((await files.read(space.scopeId, note.path)).hash, saved.hash);
});

test('Queued recovery writes cannot replace the final shutdown snapshot with an older draft', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'draft KB');
  const note = await files.createNote(space.scopeId, 'draft');
  await Promise.all([
    files.draft({ ...note, text: 'older draft' }),
    files.draft({ ...note, text: 'latest shutdown snapshot' }),
  ]);
  assert.equal(
    (await files.read(space.scopeId, note.path)).draft?.text,
    'latest shutdown snapshot',
  );
  await files.save({ ...note, text: 'saved snapshot' });
  assert.equal((await files.read(space.scopeId, note.path)).draft, undefined);
});

test('An edit undone to the text it was made on leaves no draft; one on another version stays', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'draft KB');
  const note = await files.createNote(space.scopeId, 'undone');
  // A BOM and CRLF line ends are the version's own text too.
  await writeFile(path.join(space.root, note.path), '\ufeff# Undone\r\n\r\nText.\r\n');
  const shown = await files.read(space.scopeId, note.path);
  await files.draft({ ...shown, text: `${shown.text}x` });
  assert.equal((await files.read(space.scopeId, note.path)).draft?.text, `${shown.text}x`);
  await files.draft(shown);
  assert.equal((await files.read(space.scopeId, note.path)).draft, undefined);
  // The edit the disk version replaced is kept on the version it was made on.
  await files.draft({ ...shown, hash: hash('# Undone\n'), text: shown.text });
  assert.equal((await files.read(space.scopeId, note.path)).draft?.text, shown.text);
});

test('A draft set aside outlives later edits, saves, a refused save and a restart until it is let go', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'draft KB');
  const note = await files.createNote(space.scopeId, 'aside');
  const aside = { text: `${note.text}Written before.\n`, baseHash: note.hash };
  await writeFile(path.join(space.root, note.path), '# Changed outside\n');
  const disk = await files.read(space.scopeId, note.path);
  const kept = async (service = files) => (await service.read(space.scopeId, note.path)).draft;
  // The disk version is on show, and the edit it replaced waits.
  await files.draft(disk, aside);
  assert.deepEqual(await kept(), aside);
  // What is typed next is kept beside it, and leaves it there once saved or undone.
  const typing = { text: `${disk.text}Typed.\n`, baseHash: disk.hash };
  await files.draft({ ...disk, text: typing.text }, aside);
  assert.deepEqual(await kept(), { ...typing, earlier: aside });
  await files.draft(disk, aside);
  assert.deepEqual(await kept(), aside);
  const saved = await files.save({ ...disk, text: typing.text }, 'editor', aside);
  assert.equal(await readFile(path.join(space.root, note.path), 'utf8'), typing.text);
  assert.deepEqual(saved.draft, aside);
  const restart = new FileService(files.dataDir);
  await restart.init();
  assert.deepEqual(await kept(restart), aside);
  // A refused save keeps its words over it.
  await writeFile(path.join(space.root, note.path), '# Changed again\n');
  await assert.rejects(files.save({ ...saved, text: 'More.\n' }, 'editor', aside), /CONFLICT/);
  assert.deepEqual(await kept(), { text: 'More.\n', baseHash: saved.hash, earlier: aside });
  await files.draft(await files.read(space.scopeId, note.path));
  assert.equal(await kept(), undefined);
});

test('What another window keeps of the same note stays until that window lets it go', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'draft KB');
  const note = await files.createNote(space.scopeId, 'windows');
  const kept = async () => (await files.read(space.scopeId, note.path)).draft;
  const aside = { text: 'Set aside in one.\n', baseHash: hash('An earlier version\n') };
  await files.draft(note, aside, []);
  // The other window, which knows nothing of it, types, goes on typing and saves.
  const typing = (text: string) => ({ text: `${note.text}${text}`, baseHash: note.hash });
  const half = typing('Ty');
  await files.draft({ ...note, text: half.text }, undefined, []);
  assert.deepEqual(await kept(), { ...half, earlier: aside });
  const whole = typing('Typed.\n');
  await files.draft({ ...note, text: whole.text }, undefined, [half]);
  assert.deepEqual(await kept(), { ...whole, earlier: aside });
  const saved = await files.save({ ...note, text: whole.text }, 'editor', undefined, [whole]);
  assert.deepEqual(saved.draft, aside);
  // A save that is refused keeps its words over both.
  await writeFile(path.join(space.root, note.path), '# Changed outside\n');
  const refused = { text: 'Typed on.\n', baseHash: saved.hash };
  await assert.rejects(
    files.save({ ...saved, text: refused.text }, 'editor', undefined, []),
    /CONFLICT/,
  );
  assert.deepEqual(await kept(), { ...refused, earlier: aside });
  // Each window gives up its own.
  const disk = await files.read(space.scopeId, note.path);
  await files.draft(disk, undefined, [aside]);
  assert.deepEqual(await kept(), refused);
  await files.draft(disk, undefined, [refused]);
  assert.equal(await kept(), undefined);
});

test('A draft that waits under one the file already holds still refuses changes from outside the editor', async (t) => {
  const { base, files } = await fixture(t);
  const space = await add(base, files, 'draft KB');
  const note = await files.createNote(space.scopeId, 'waiting');
  const doc = await files.read(space.scopeId, note.path);
  const waiting = { text: 'Written before.\n', baseHash: hash('An earlier version\n') };
  // As a stop between writing the file and its draft leaves it.
  await writeFile(
    draftFile(files.dataDir, space.scopeId, note.path),
    JSON.stringify({ text: doc.text, baseHash: hash('before the save'), earlier: waiting }),
  );
  await assert.rejects(files.save({ ...doc, text: 'Relinked\n' }, 'relink'), /Unsaved text/);
  await assert.rejects(files.moveNote(doc, 'Knowledge_Base/Notes/moved.md'), /下書き/);
  await assert.rejects(files.trashNote(doc), /下書き/);
  await assert.rejects(
    files.writeExternalNote(space.scopeId, note.path, 'Outside\n', doc.hash, async () => {}),
    /下書き/,
  );
  const after = await files.read(space.scopeId, note.path);
  assert.equal(after.text, doc.text);
  assert.deepEqual(after.draft?.earlier, waiting);
});

test('A folder says what vault it declares itself to be, and whether it is listed here', async (t) => {
  const { base, files } = await fixture(t);
  const listed = await add(base, files, 'listed');
  assert.deepEqual(await files.declared(listed.root), { space: listed, registered: true });
  const elsewhere = new FileService(path.join(base, 'other-device'));
  await elsewhere.init();
  assert.deepEqual(await elsewhere.declared(listed.root), { space: listed, registered: false });
  const plain = path.join(base, 'plain');
  await mkdir(plain);
  assert.equal(await files.declared(plain), undefined);
  assert.equal(await files.declared(path.join(base, 'missing')), undefined);
});
