import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs, {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { draftFile, FileService } from '../src/host/files';
import { carryMove, renameLayerFolder } from '../src/host/layer-folders';
import { addNoteComment, readNoteComments } from '../src/host/comments';
import { appendUpload, discardUpload, freeName } from '../src/host/entries';
import { KnowledgeStore } from '../src/knowledge/store';
import { hostArguments } from '../src/domain/host-requests';
import { broughtChunkBytes } from '../src/domain/connections';
import type { NewEntry } from '../src/domain/types';

async function fixture(t: TestContext, contents?: string[]) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori explorer '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  // A vault that declares its own contents folders, as one from another computer does.
  if (contents) {
    await mkdir(path.join(root, '.irori'));
    await writeFile(
      path.join(root, '.irori/scope.json'),
      JSON.stringify({ schemaVersion: 1, scopeId: randomUUID(), name: 'Explorer', contents }),
    );
  }
  const space = await files.register(root, 'Explorer', 'personal');
  const write = async (relative: string, text: string) => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  const read = (relative: string) => readFile(path.join(root, relative), 'utf8');
  const exists = (relative: string) =>
    lstat(path.join(root, relative)).then(
      () => true,
      () => false,
    );
  return { base, root, files, id: space.scopeId, write, read, exists };
}

/** One name as two spellings Unicode holds equal: a Mac's files often carry the second. */
const composed = 'Caf\u00e9';
const decomposed = 'Cafe\u0301';

const git = { userEmail: async () => 'person@example.com' };

test('What is copied or brought in under a taken name takes the first free one, and nothing is replaced', async (t) => {
  const { files, id, root, write, read } = await fixture(t);
  const folder = 'Knowledge_Base';
  await write('Knowledge_Base/v1.2/item.txt', 'kept');
  await write('Knowledge_Base/archive.tar.gz', 'archive');
  await write('Knowledge_Base/plan.md', '# Plan\n');
  await write('Knowledge_Base/.env', 'hidden');
  await write('Knowledge_Base/report.pdf', 'first');
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
  const copy = (name: string) => files.copyEntry(id, folder, path.join(root, folder, name), name);
  const file = (name: string) => files.createEntry(id, folder, { kind: 'file', name, bytes });
  const named = async (made: Promise<{ name: string }>, name: string) =>
    assert.equal((await made).name, name);
  // The dots of a folder's name are its own; a file keeps its whole suffix.
  await named(copy('v1.2'), 'v1.2 2');
  await named(
    files.createEntry(id, folder, { kind: 'folder', name: 'v1.2', brought: true }),
    'v1.2 3',
  );
  await named(copy('archive.tar.gz'), 'archive 2.tar.gz');
  await named(copy('plan.md'), 'plan 2.md');
  await named(copy('plan.md'), 'plan 3.md');
  // A name that differs only in case is the same name on a Mac or Windows.
  await named(file('Report.pdf'), 'Report 2.pdf');
  await named(file('README'), 'README');
  // So is one that differs only in Unicode normalization.
  await named(file(`${composed}.pdf`), `${composed}.pdf`);
  await named(file(`${decomposed}.pdf`), `${decomposed} 2.pdf`);
  // Hidden entries are neither copied nor brought in here; a connected folder takes them.
  assert.equal(await freeName(path.join(root, folder), '.env'), '.env 2');

  assert.equal(await read('Knowledge_Base/v1.2 2/item.txt'), 'kept');
  assert.equal(await read('Knowledge_Base/archive 2.tar.gz'), 'archive');
  assert.deepEqual(new Uint8Array(await readFile(path.join(root, folder, 'Report 2.pdf'))), bytes);
  assert.equal(await read('Knowledge_Base/report.pdf'), 'first');
  assert.equal(await read('Knowledge_Base/plan.md'), '# Plan\n');
});

test('A new file or folder of any kind gets the name typed, never over one taken and never outside its layer', async (t) => {
  const { base, files, id, read } = await fixture(t);
  const folder = 'Knowledge_Base/資料';
  assert.deepEqual(
    await files.createEntry(id, 'Knowledge_Base', { kind: 'folder', name: '資料' }),
    { path: folder, name: '資料', directory: true, layer: 'Knowledge_Base', note: false },
  );
  for (const name of ['data.v2.json', 'Makefile', '.env', 'empty.md', composed]) {
    const entry = await files.createEntry(id, folder, { kind: 'file', name });
    assert.deepEqual(entry, {
      path: `${folder}/${name}`,
      name,
      directory: false,
      layer: 'Knowledge_Base',
      note: name === 'empty.md',
    });
    assert.equal(await read(entry.path), '', name);
  }
  // At the root, a dotfile is Schema's.
  const env = await files.createEntry(id, '', { kind: 'file', name: '.env' });
  assert.equal(env.layer, 'schema');
  assert.equal(env.path, '.env');
  await files.save({ ...(await files.read(id, env.path)), text: 'COLOR=green' });

  const everything = async () => (await readdir(base, { recursive: true })).sort();
  const before = await everything();
  const refused: [directory: string, entry: NewEntry, reason?: RegExp][] = [
    // A name that differs only in case is the same name on a Mac or Windows.
    [folder, { kind: 'folder', name: 'DATA.v2.json' }, /同じ名前/],
    ['', { kind: 'file', name: '.ENV' }, /同じ名前/],
    // Nor does one that differs only in Unicode normalization name another file.
    [folder, { kind: 'file', name: decomposed }, /同じ名前/],
    ['Knowledge_Base', { kind: 'folder', name: '.hidden' }, /「\.」/],
    ['Knowledge_Base', { kind: 'file', name: 'a/b.txt' }, /パス区切り/],
    // A folder that is not there is not made on the way.
    ['Knowledge_Base/none', { kind: 'file', name: 'x.txt' }],
    // Contents and Schema's folders are not knowledge.
    ['contents', { kind: 'file', name: 'x.txt' }, /ナレッジ/],
    ['.agents', { kind: 'file', name: 'x.txt' }],
    // Nothing goes into a protected folder, out of the vault or under a name Windows keeps.
    ...['.GIT', '.irori', '..', '../outside', 'nul.txt'].map((name): [string, NewEntry] => [
      '',
      { kind: 'file', name },
    ]),
    ...['.git', '.irori', '../outside', 'Knowledge_Base/..'].map(
      (directory): [string, NewEntry] => [directory, { kind: 'file', name: 'unsafe.js' }],
    ),
    // Only an empty file is made in Schema; what is brought in is not.
    ['', { kind: 'file', name: '.config', bytes: new Uint8Array([42]) }],
  ];
  for (const [directory, entry, reason = /./] of refused)
    await assert.rejects(
      files.createEntry(id, directory, entry),
      reason,
      `${entry.kind} ${entry.name} in ${directory || 'the root'}`,
    );
  assert.deepEqual(await everything(), before);
  assert.equal(await read('.env'), 'COLOR=green');
});

test('A file of any size comes in piece by piece, and one not written whole is removed', async (t) => {
  const { files, id, root } = await fixture(t);
  await mkdir(path.join(root, 'Knowledge_Base'));
  const whole = new Uint8Array(10).map((_, index) => index);
  const made = await files.createEntry(id, 'Knowledge_Base', {
    kind: 'file',
    name: 'deck.pptx',
    bytes: whole.slice(0, 4),
    size: whole.length,
  });
  assert.equal(made.name, 'deck.pptx');
  assert.ok(made.upload);
  // The name is held while the rest comes, so a second copy keeps both.
  const second = await files.createEntry(id, 'Knowledge_Base', {
    kind: 'file',
    name: 'deck.pptx',
    bytes: whole.slice(0, 4),
    size: whole.length,
  });
  assert.equal(second.name, 'deck 2.pptx');
  await appendUpload(made.upload, whole.slice(4, 8));
  await appendUpload(made.upload, whole.slice(8));
  assert.deepEqual(
    new Uint8Array(await readFile(path.join(root, 'Knowledge_Base', 'deck.pptx'))),
    whole,
  );
  // A completed file takes no more pieces.
  await assert.rejects(appendUpload(made.upload, whole.slice(0, 1)), /gone|見つかりません/);
  // A piece past the announced size, or a discarded copy, leaves nothing behind.
  await assert.rejects(appendUpload(second.upload!, whole), /size|大きさ/);
  const third = await files.createEntry(id, 'Knowledge_Base', {
    kind: 'file',
    name: 'deck.pptx',
    bytes: whole.slice(0, 4),
    size: whole.length,
  });
  await discardUpload(third.upload!);
  assert.deepEqual((await readdir(path.join(root, 'Knowledge_Base'))).sort(), ['deck.pptx']);
  // A file that fits its first piece is written at once.
  const small = await files.createEntry(id, 'Knowledge_Base', {
    kind: 'file',
    name: 'memo.txt',
    bytes: whole,
    size: whole.length,
  });
  assert.equal(small.upload, undefined);
});

test('Moving or renaming in knowledge carries the links, comments, drafts and note places that name what moved', async (t) => {
  const { files, id, write, read, exists } = await fixture(t);
  await write('Knowledge_Base/wiki/a.md', '# A\n\n[B](b.md) [top](../../index.md)\n');
  await write('Knowledge_Base/wiki/b.md', '# B\n');
  await write('Knowledge_Base/wiki/chart.png', 'png');
  await write(
    'index.md',
    '# Index\n\n- [A](Knowledge_Base/wiki/a.md)\n- ![chart](Knowledge_Base/wiki/chart.png)\n',
  );
  await write(
    '.irori/notes.json',
    JSON.stringify({ schemaVersion: 1, newNoteDirectory: 'Knowledge_Base/wiki' }),
  );
  await addNoteComment(files, git, id, 'Knowledge_Base/wiki/a.md', { body: 'Check this' });
  const draft = await files.read(id, 'Knowledge_Base/wiki/b.md');
  await files.draft({ ...draft, text: '# B\n\nunsaved\n' });
  await mkdir(path.join(files.get(id).root, 'Knowledge_Base/archive'));

  const from = 'Knowledge_Base/wiki';
  const to = 'Knowledge_Base/archive/wiki';
  const moved = await files.moveEntry(id, from, to);
  assert.deepEqual(moved.entry, {
    path: to,
    name: 'wiki',
    directory: true,
    layer: 'Knowledge_Base',
    note: false,
  });
  assert.deepEqual(moved.files.sort(), [
    'Knowledge_Base/wiki/a.md',
    'Knowledge_Base/wiki/b.md',
    'Knowledge_Base/wiki/chart.png',
  ]);
  const carried = await carryMove({ files }, id, { from, to }, moved.files);
  assert.deepEqual(carried.notices, []);
  assert.equal(await exists(from), false);
  assert.equal(
    await read('index.md'),
    '# Index\n\n- [A](Knowledge_Base/archive/wiki/a.md)\n- ![chart](Knowledge_Base/archive/wiki/chart.png)\n',
  );
  // A link inside the folder stays; one out of it now climbs one more level.
  assert.equal(await read(`${to}/a.md`), '# A\n\n[B](b.md) [top](../../../index.md)\n');
  assert.deepEqual(
    (await readNoteComments(files, id, `${to}/a.md`)).map((comment) => comment.body),
    ['Check this'],
  );
  assert.equal((await files.read(id, `${to}/b.md`)).draft?.text, '# B\n\nunsaved\n');
  assert.equal(JSON.parse(await read('.irori/notes.json')).newNoteDirectory, to);

  // One file that is not a note: the links to it follow as well.
  const chart = { from: `${to}/chart.png`, to: `${to}/figure.png` };
  const renamed = await files.moveEntry(id, chart.from, chart.to);
  assert.equal((await carryMove({ files }, id, chart, renamed.files)).links.links, 1);
  assert.equal(
    await read('index.md'),
    '# Index\n\n- [A](Knowledge_Base/archive/wiki/a.md)\n- ![chart](Knowledge_Base/archive/wiki/figure.png)\n',
  );
});

test('A move in knowledge refuses a taken name, a missing folder, itself, another layer and a folder holding a vault or contents', async (t) => {
  const { base, files, id, write } = await fixture(t, ['contents', 'Knowledge_Base/data/shared']);
  await write('Knowledge_Base/a/x.txt', 'x');
  await write('Knowledge_Base/b.txt', 'b');
  await write(`Knowledge_Base/${composed}`, 'c');
  await write('Knowledge_Base/data/shared/paper.pdf', 'pdf');
  // A vault kept inside this one's knowledge goes nowhere with the folder around it.
  await write('Knowledge_Base/shelf/inner/readme.md', '# Inner\n');
  await files.register(path.join(base, 'KB/Knowledge_Base/shelf/inner'), 'Inner', 'personal');
  const everything = async () => (await readdir(base, { recursive: true })).sort();
  const before = await everything();
  const refused: [from: string, to: string, reason: RegExp | object][] = [
    ['Knowledge_Base/b.txt', 'Knowledge_Base/A', /同じ名前/],
    ['Knowledge_Base/b.txt', `Knowledge_Base/${decomposed}`, /同じ名前/],
    // Said without the path on this computer.
    [
      'Knowledge_Base/b.txt',
      'Knowledge_Base/missing/b.txt',
      { code: 'ENOENT', message: /^移動先のフォルダがありません。$/ },
    ],
    ['Knowledge_Base/a', 'Knowledge_Base/a/inner/a', /自分自身/],
    ['Knowledge_Base', 'Knowledge', /vault の設定/],
    ['Knowledge_Base/b.txt', 'contents/b.txt', /ナレッジ/],
    ['Knowledge_Base/shelf', 'Knowledge_Base/moved', /別の vault/],
    ['Knowledge_Base/data', 'Knowledge_Base/moved', /コンテンツが入って/],
  ];
  for (const [from, to, reason] of refused)
    await assert.rejects(files.moveEntry(id, from, to), reason, `${from} to ${to}`);
  assert.deepEqual(await everything(), before);
});

test("Schema's files and folders rename in their folder; .irori, .git and other layers refuse", async (t) => {
  const { files, id, read, exists, write } = await fixture(t);
  await write('AGENTS.md', '# Agents\n');
  await write('.agents/skills/draft/SKILL.md', '# Draft\n');
  await write('.git/HEAD', 'ref: refs/heads/main\n');
  const renamed = await files.renameSchemaEntry(id, 'AGENTS.md', 'CLAUDE.md');
  assert.deepEqual(renamed, {
    entry: { path: 'CLAUDE.md', name: 'CLAUDE.md', directory: false, layer: 'schema', note: true },
    files: ['AGENTS.md'],
  });
  assert.equal(await read('CLAUDE.md'), '# Agents\n');
  const folder = await files.renameSchemaEntry(id, '.agents/skills/draft', '.agents/skills/review');
  assert.deepEqual(folder.files, ['.agents/skills/draft/SKILL.md']);
  assert.equal(await read('.agents/skills/review/SKILL.md'), '# Draft\n');
  // A change of case alone works; a root file whose new name is not a Schema name is refused.
  await files.renameSchemaEntry(id, '.agents/skills/review', '.agents/skills/Review');
  assert.equal(await exists('.agents/skills/Review/SKILL.md'), true);
  await assert.rejects(() => files.renameSchemaEntry(id, 'CLAUDE.md', 'claude.md'), /Schema/);
  const refused = async (from: string, to: string, pattern: RegExp) =>
    assert.rejects(() => files.renameSchemaEntry(id, from, to), pattern);
  await refused('.irori', '.irori-old', /\.irori/);
  await refused('.irori/scope.json', '.irori/scope2.json', /\.irori/);
  await refused('.git/HEAD', '.git/HEAD2', /\.git/);
  await refused('CLAUDE.md', '.git', /\.git/);
  // Into another folder, or out of the Schema layer, is not a rename here.
  await refused('CLAUDE.md', '.agents/CLAUDE.md', /同じフォルダ|within its folder/);
  await refused('CLAUDE.md', 'Knowledge_Base', /Schema/);
  await refused('CLAUDE.md', '.a/b', /./);
  // An existing name is never replaced.
  await write('.other.md', '# Other\n');
  await assert.rejects(() => files.renameSchemaEntry(id, 'CLAUDE.md', '.other.md'));
  assert.equal(await read('.other.md'), '# Other\n');
  assert.equal(await read('CLAUDE.md'), '# Agents\n');
});

test("Schema's files and folders go to the trash; .irori, .git and other layers stay", async (t) => {
  const { files, id, write, root, exists } = await fixture(t);
  await write('AGENTS.md', '# Agents\n');
  await write('.agents/skills/draft/SKILL.md', '# Draft\n');
  await write('.git/HEAD', 'ref: refs/heads/main\n');
  const trashed: string[] = [];
  const trash = async (filename: string) => {
    trashed.push(filename);
    await rm(filename, { recursive: true });
  };
  const doc = await files.read(id, 'AGENTS.md');
  await files.draft({ ...doc, text: '# Agents\n\nunsaved\n' });
  await files.trashSchemaEntry(id, 'AGENTS.md', trash);
  await files.trashSchemaEntry(id, '.agents/skills/draft', trash);
  assert.deepEqual(trashed, [
    path.join(await realpath(root), 'AGENTS.md'),
    path.join(await realpath(root), '.agents/skills/draft'),
  ]);
  assert.equal(await exists('AGENTS.md'), false);
  assert.equal(await exists('.agents/skills'), true);
  // The draft of a deleted file does not come back with a new one of that name.
  await rm(draftFile(files.dataDir, id, 'AGENTS.md')).then(
    () => assert.fail('the draft stayed'),
    () => {},
  );
  const refused = (rel: string, pattern: RegExp) =>
    assert.rejects(() => files.trashSchemaEntry(id, rel, trash), pattern);
  await refused('.irori', /\.irori/);
  await refused('.irori/scope.json', /\.irori/);
  await refused('.git/HEAD', /\.git/);
  await refused('Knowledge_Base', /Schema/);
  assert.equal(trashed.length, 2);
});

test('Deleting in knowledge hands the file or folder to the system trash, never the knowledge folder or one holding a vault or contents', async (t) => {
  const { base, files, id, write, root, exists } = await fixture(t, [
    'contents',
    'Knowledge_Base/data/shared',
  ]);
  await write('Knowledge_Base/old/x.txt', 'x');
  await write('Knowledge_Base/y.pdf', 'y');
  const trashed: string[] = [];
  const trash = async (filename: string) => {
    trashed.push(filename);
    await rm(filename, { recursive: true });
  };
  await files.trashEntry(id, 'Knowledge_Base/old', trash);
  await files.trashEntry(id, 'Knowledge_Base/y.pdf', trash);
  assert.deepEqual(trashed, [
    path.join(await realpath(root), 'Knowledge_Base/old'),
    path.join(await realpath(root), 'Knowledge_Base/y.pdf'),
  ]);
  assert.equal(await exists('Knowledge_Base/old'), false);
  await assert.rejects(files.trashEntry(id, 'Knowledge_Base', trash), /vault の設定/);
  await assert.rejects(files.trashEntry(id, '.irori', trash));
  await write('Knowledge_Base/shelf/inner/readme.md', '# Inner\n');
  await files.register(path.join(base, 'KB/Knowledge_Base/shelf/inner'), 'Inner', 'personal');
  await assert.rejects(files.trashEntry(id, 'Knowledge_Base/shelf', trash), /別の vault/);
  await write('Knowledge_Base/data/shared/paper.pdf', 'pdf');
  await assert.rejects(files.trashEntry(id, 'Knowledge_Base/data', trash), /コンテンツが入って/);
  assert.equal(trashed.length, 2);
});

test('A folder of the Schema that holds another vault or a contents folder is neither renamed nor deleted', async (t) => {
  const { base, files, id, write } = await fixture(t, ['contents', '.data/shared']);
  await write('.data/shared/paper.pdf', 'pdf');
  await write('.agents/vaults/inner/readme.md', '# Inner\n');
  await files.register(path.join(base, 'KB/.agents/vaults/inner'), 'Inner', 'personal');
  const everything = async () => (await readdir(base, { recursive: true })).sort();
  const before = await everything();
  const trash = async (filename: string) => assert.fail(`${filename} went to the trash`);
  for (const [folder, renamed] of [
    ['.data', '.materials'],
    ['.agents/vaults', '.agents/others'],
  ]) {
    const reason = /別の vault かコンテンツが入って/;
    await assert.rejects(files.renameSchemaEntry(id, folder, renamed), reason, folder);
    await assert.rejects(files.trashSchemaEntry(id, folder, trash), reason, folder);
  }
  assert.deepEqual(await everything(), before);
});

test('A file the system trash refuses stays where it is with its unsaved draft', async (t) => {
  const { files, id, write, read } = await fixture(t);
  const refuses = async () => {
    throw Error('no trash on this volume');
  };
  for (const [rel, remove] of [
    ['Knowledge_Base/table.csv', () => files.trashEntry(id, 'Knowledge_Base/table.csv', refuses)],
    ['AGENTS.md', () => files.trashSchemaEntry(id, 'AGENTS.md', refuses)],
  ] as const) {
    await write(rel, 'saved\n');
    const doc = await files.read(id, rel);
    await files.draft({ ...doc, text: 'saved\nunsaved\n' });
    await assert.rejects(remove(), /no trash on this volume/, rel);
    assert.equal(await read(rel), 'saved\n', rel);
    const draft = (await files.read(id, rel)).draft;
    assert.deepEqual(draft, { text: 'saved\nunsaved\n', baseHash: doc.hash }, rel);
  }
});

test('A rename that changes only the case gives the file its old name back when it cannot be finished', async (t) => {
  const { files, id, root, write, read } = await fixture(t);
  await write('Knowledge_Base/Plan.csv', 'saved\n');
  const doc = await files.read(id, 'Knowledge_Base/Plan.csv');
  await files.draft({ ...doc, text: 'unsaved\n' });
  // The file goes through a name of its own, which a volume that ignores case tells apart.
  const names: string[] = [];
  const stopped = t.mock.method(fs, 'rename', async (from: string, to: string) => {
    names.push(path.basename(to));
    if (path.basename(to) === 'plan.csv') throw Object.assign(Error('EIO'), { code: 'EIO' });
    await rename(from, to);
  });
  await assert.rejects(files.moveEntry(id, 'Knowledge_Base/Plan.csv', 'Knowledge_Base/plan.csv'), {
    code: 'EIO',
  });
  stopped.mock.restore();
  assert.match(names[0], /^plan\.csv\.irori-/);
  assert.deepEqual(await readdir(path.join(root, 'Knowledge_Base')), ['Plan.csv']);
  assert.equal(await read('Knowledge_Base/Plan.csv'), 'saved\n');
  assert.equal((await files.read(id, 'Knowledge_Base/Plan.csv')).draft?.text, 'unsaved\n');
});

test('A material is found by its ID after a folder around it, or the knowledge folder, takes another name', async (t) => {
  const { files, id, write } = await fixture(t);
  const knowledge = new KnowledgeStore(files.dataDir, (ref) =>
    files.resolve(ref.scopeId, ref.path),
  );
  await write('Knowledge_Base/papers/2026/study.pdf', 'study');
  // Its name begins like the folder's: it stays.
  await write('Knowledge_Base/papers.pdf', 'list');
  const capture = (rel: string) => knowledge.capture({ scopeId: id, path: rel });
  const study = await capture('Knowledge_Base/papers/2026/study.pdf');
  const list = await capture('Knowledge_Base/papers.pdf');
  const at = async (version: typeof study) => {
    const found = await knowledge.locate(version);
    return [found.state, 'current' in found ? found.current?.path : undefined];
  };

  const move = { from: 'Knowledge_Base/papers', to: 'Knowledge_Base/sources' };
  const moved = await files.moveEntry(id, move.from, move.to);
  assert.deepEqual((await carryMove({ files, knowledge }, id, move, moved.files)).notices, []);
  assert.deepEqual(await at(study), ['matching', 'Knowledge_Base/sources/2026/study.pdf']);
  assert.deepEqual(await at(list), ['matching', 'Knowledge_Base/papers.pdf']);

  await renameLayerFolder({ files, knowledge }, id, 'Knowledge_Base', 'wiki');
  assert.deepEqual(await at(study), ['matching', 'wiki/sources/2026/study.pdf']);
  assert.deepEqual(await at(list), ['matching', 'wiki/papers.pdf']);
});

test('The host takes a request to add, move, copy or delete only in its exact shape and size', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const bytes = (length: number) => new Uint8Array(length);
  const file = { kind: 'file', name: 'big.bin' };
  const cases: [request: keyof typeof hostArguments, args: unknown[], taken: boolean][] = [
    ['createEntry', [id, 'Knowledge_Base', { kind: 'folder', name: 'a' }], true],
    ['createEntry', [id, 'Knowledge_Base', { kind: 'folder', name: 'a', bytes: bytes(1) }], false],
    ['createEntry', [id, 'Knowledge_Base', { kind: 'link', name: 'a' }], false],
    // A file of any size crosses in pieces; no single piece is larger than the limit.
    ['createEntry', [id, '', { ...file, bytes: bytes(broughtChunkBytes + 1) }], false],
    ['createEntry', [id, '', { ...file, bytes: bytes(1), size: 2 ** 40 }], true],
    ['createEntry', [id, '', { ...file, bytes: bytes(1), size: 0 }], false],
    ['createEntry', [id, '', { ...file, bytes: bytes(1), size: 1.5 }], false],
    ['createEntry', [id, '', { ...file, bytes: bytes(1), size: -1 }], false],
    ['createEntry', [id, '', { ...file, size: 2 }], false],
    ['appendEntry', [id, bytes(broughtChunkBytes)], true],
    ['appendEntry', [id, bytes(broughtChunkBytes + 1)], false],
    ['discardEntry', ['not an id'], false],
    ['moveEntry', [id, '', 'a'], false],
    ['trashEntry', [id, ''], false],
    ['copyEntry', [id, 'Knowledge_Base/a.md', id, 'Knowledge_Base'], true],
    ['copyEntry', [id, '', id, 'Knowledge_Base'], false],
    ['copyEntry', [id, 'a.md', 'not an id', ''], false],
  ];
  for (const [index, [request, args, taken]] of cases.entries())
    assert.equal(
      hostArguments[request].safeParse(args).success,
      taken,
      `case ${index + 1}: ${request}`,
    );
});
