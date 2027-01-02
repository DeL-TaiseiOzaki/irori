import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CloudService } from '../src/cloud/service';
import { addNoteComment, readNoteComments } from '../src/host/comments';
import { FileService, hash } from '../src/host/files';
import { knowledgeEdits } from '../src/host/knowledge-edits';
import { SearchService } from '../src/host/search';
import { AuthorshipStore } from '../src/knowledge/authorship';
import { KnowledgeStore } from '../src/knowledge/store';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori knowledge edits '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Knowledge');
  await mkdir(path.join(root, 'wiki'), { recursive: true });
  const { scopeId } = await files.register(root, 'リンクのKB', 'personal');
  const search = new SearchService(files);
  const knowledge = new KnowledgeStore(files.dataDir, (ref) =>
    files.resolve(ref.scopeId, ref.path),
  );
  const authorship = new AuthorshipStore(files.dataDir);
  const cloud = new CloudService(files);
  const edits = knowledgeEdits({
    files,
    search,
    knowledge,
    authorship,
    cloud,
    trash: async () => assert.fail('none of these edits uses the trash'),
  });
  const comment = (rel: string, body: string) =>
    addNoteComment(files, { userEmail: async () => '' }, scopeId, rel, { body });
  const comments = async (rel: string, id = scopeId) =>
    (await readNoteComments(files, id, rel)).map(({ body }) => body);
  return { base, root, files, scopeId, cloud, knowledge, authorship, edits, comment, comments };
}

test('A note moved under another name takes its comments, the marks of the person’s lines and every reference to it along, and no other byte changes', async (t) => {
  const { root, files, scopeId, authorship, edits, comment, comments } = await fixture(t);
  const note = '# 到着点\n\nAn agent wrote this.\n';
  // One reference in the text, one behind a formatted name, two in frontmatter.
  const referring = {
    'wiki/deep.md': '# 深いページ\n\n[上の階層へ](../inbox/arrival.md)\n\nMine too.\n',
    'late.md': '# 遅れて書いたページ\r\n\r\n[**到着点**](inbox/arrival.md)\r\n',
    'metadata.md':
      '---\nrelations: [{rel: uses, target: inbox/arrival.md}]\nsources: [{resource: inbox/arrival.md}]\n---\nReference page\n',
  };
  await mkdir(path.join(root, 'inbox'));
  for (const [name, text] of Object.entries({ 'inbox/arrival.md': note, ...referring }))
    await writeFile(path.join(root, name), text);
  const deep = { scopeId, path: 'wiki/deep.md' };
  await authorship.observe(
    { scopeId, path: 'inbox/arrival.md' },
    note,
    note.replace('# 到着点', ''),
  );
  await authorship.observe(deep, referring['wiki/deep.md'], '# 深いページ\n');
  await comment('inbox/arrival.md', 'Cite a source here.');

  const { hash } = await files.read(scopeId, 'inbox/arrival.md');
  const moved = await edits.moveNoteCarrying(
    { scopeId, path: 'inbox/arrival.md', hash },
    '到着.md',
    true,
  );
  assert.equal(moved.text, note);
  assert.ok('links' in moved && moved.links);
  assert.equal(moved.notice, undefined);
  assert.deepEqual(
    [moved.links.notes, moved.links.links, moved.links.skipped, moved.links.incomplete],
    [3, 4, [], false],
  );
  for (const [name, text] of Object.entries(referring))
    assert.equal(
      await readFile(path.join(root, name), 'utf8'),
      text.replaceAll('inbox/arrival.md', '到着.md'),
      name,
    );
  const renamed = { scopeId, path: '到着.md' };
  assert.deepEqual((await authorship.view(renamed, note)).lines, [true, false, false, false]);
  const { text } = await files.read(scopeId, deep.path);
  assert.deepEqual((await authorship.view(deep, text)).lines, [
    false,
    false,
    true,
    false,
    true,
    false,
  ]);
  assert.deepEqual(await comments('到着.md'), ['Cite a source here.']);
  // Their file names the note's new place, and leaves no empty folder at the old one.
  const kept = path.join(root, '.irori/comments');
  assert.equal(JSON.parse(await readFile(path.join(kept, '到着.md.json'), 'utf8')).note, '到着.md');
  assert.deepEqual(await readdir(kept), ['到着.md.json']);
});

test('A move whose note cannot take one of its records along says which one, and the others follow', async (t) => {
  const { files, root, scopeId, knowledge, authorship, edits, comment, comments } =
    await fixture(t);
  const text = 'Mine.\n\nAn agent wrote this.\n';
  const carried = { material: true, comments: ['Cite this.'], marks: [true, false, false, false] };
  for (const [name, inTheWay, lost, notice] of [
    [
      'material',
      // A material that was at the new place is registered there still.
      async (to: string) => {
        await writeFile(path.join(root, to), 'Another\n');
        await knowledge.capture({ scopeId, path: to });
        await rm(path.join(root, to));
      },
      { material: false },
      /^ノートは移動しましたが、資料 ID を再接続できませんでした。$/,
    ],
    [
      'comments',
      // The comments of a note that was there wait for it.
      async (to: string) => {
        await writeFile(path.join(root, to), 'Another\n');
        await comment(to, 'On another note.');
        await rm(path.join(root, to));
      },
      { comments: ['On another note.'] },
      /^ノートは移動しましたが、コメントを移せませんでした。$/,
    ],
    [
      'marks',
      (to: string) =>
        mkdir(path.join(authorship.directory, scopeId, `${hash(to)}.json`), { recursive: true }),
      { marks: [false, false, false, false] },
      /^ノートは移動しましたが、人が書いた行の記録を引き継げませんでした。$/,
    ],
  ] as const) {
    const [from, to] = [`${name}.md`, `wiki/${name}.md`];
    await writeFile(path.join(root, from), text);
    await comment(from, 'Cite this.');
    await authorship.observe({ scopeId, path: from }, text, text.replace('Mine.', ''));
    const { id } = await knowledge.capture({ scopeId, path: from });
    await inTheWay(to);
    const { hash } = await files.read(scopeId, from);
    const moved = await edits.moveNoteCarrying({ scopeId, path: from, hash }, to, true);
    assert.match(('notice' in moved && moved.notice) || '', notice, name);
    assert.equal(await readFile(path.join(root, to), 'utf8'), text, name);
    const ref = { scopeId, path: to };
    assert.deepEqual(
      {
        material: (await knowledge.capture(ref)).id === id,
        comments: await comments(to),
        marks: (await authorship.view(ref, text)).lines,
      },
      { ...carried, ...lost },
      name,
    );
    if (name !== 'comments') continue;
    // Comments left behind are there for a note that comes back to the old place.
    await writeFile(path.join(root, from), text);
    assert.deepEqual(await comments(from), ['Cite this.']);
  }
});

test('A folder moved while one of its records cannot be written says which one, and the folder is moved', async (t) => {
  const { files, root, scopeId, knowledge, edits } = await fixture(t);
  const text = 'Mine.\n';
  for (const [name, damaged, notice] of [
    [
      'materials',
      path.join(knowledge.directory, `index-${scopeId}.json`),
      /^資料 ID を新しい場所に再接続できませんでした。$/,
    ],
    [
      'places',
      path.join(root, '.irori/notes.json'),
      /^\.irori\/notes\.json のノートの場所を更新できませんでした。$/,
    ],
  ] as const) {
    await mkdir(path.join(root, name));
    await writeFile(path.join(root, name, 'note.md'), text);
    await knowledge.capture({ scopeId, path: `${name}/note.md` });
    await mkdir(path.dirname(damaged), { recursive: true });
    const was = await readFile(damaged, 'utf8').catch(() => undefined);
    // Cut off, as a full disk or a merge leaves one.
    await writeFile(damaged, '{ "newNoteDirectory": ');
    const moved = await edits.moveKnowledgeEntry(scopeId, name, `wiki/${name}`);
    assert.match(moved.notice ?? '', notice, name);
    assert.equal(await readFile(path.join(root, 'wiki', name, 'note.md'), 'utf8'), text, name);
    // What could not be read is left as it was, for the person to put right.
    assert.equal(await readFile(damaged, 'utf8'), '{ "newNoteDirectory": ', name);
    await (was === undefined ? rm(damaged) : writeFile(damaged, was));
  }
  assert.deepEqual((await files.entries(scopeId, 'wiki')).map(({ name }) => name).sort(), [
    'materials',
    'places',
  ]);
});

test('A folder moved while the record of the person’s lines cannot follow it says so', async (t) => {
  const { files, root, scopeId, authorship, edits } = await fixture(t);
  const text = 'Mine.\n\nAn agent wrote this.\n';
  const view = async (rel: string) =>
    (await authorship.view({ scopeId, path: rel }, (await files.read(scopeId, rel)).text)).lines;
  const mine = [true, false, false, false];
  const none = [false, false, false, false];
  for (const [name, refused, marks] of [
    ['moved', 'wiki/moved/a.md', { a: none, b: mine, link: [true, false] }],
    // A note outside the folder, whose link into it is the person's line.
    ['linked', 'linked-link.md', { a: mine, b: mine, link: [false, false] }],
  ] as const) {
    await mkdir(path.join(root, name));
    for (const note of [`${name}/a.md`, `${name}/b.md`]) {
      await writeFile(path.join(root, note), text);
      await authorship.observe({ scopeId, path: note }, text, text.replace('Mine.', ''));
    }
    const link = `${name}-link.md`;
    const linking = `[A page](${name}/b.md)\n`;
    await writeFile(path.join(root, link), linking);
    await authorship.observe({ scopeId, path: link }, linking, '');
    // The device's disk refuses one record, as a full or read-only one does, or another
    // program on Windows that holds the file.
    const record = path.join(authorship.directory, scopeId, `${hash(refused)}.json`);
    await rm(record, { force: true });
    await mkdir(record);
    const moved = await edits.moveKnowledgeEntry(scopeId, name, `wiki/${name}`);
    assert.equal(moved.notice, '人が書いた行の記録を引き継げませんでした。', name);
    assert.equal(moved.links?.links, 1, name);
    // Those of the other notes follow.
    assert.deepEqual(
      {
        a: await view(`wiki/${name}/a.md`),
        b: await view(`wiki/${name}/b.md`),
        link: await view(link),
      },
      marks,
      name,
    );
  }
  // A note that never had a record has none to lose.
  await mkdir(path.join(root, 'unmarked'));
  await writeFile(path.join(root, 'unmarked', 'note.md'), text);
  const { notice } = await edits.moveKnowledgeEntry(scopeId, 'unmarked', 'wiki/unmarked');
  assert.equal(notice, undefined);
});

test('A deleted note is restored with its comments and the marks of the person’s lines, or says that others took their place', async (t) => {
  const { files, root, scopeId, authorship, edits, comment, comments } = await fixture(t);
  const text = 'Mine.\n\nAn agent wrote this.\n';
  const ref = { scopeId, path: 'wiki/note.md' };
  const filename = path.join(root, ref.path);
  await writeFile(filename, text);
  await comment(ref.path, 'Cite this.');
  await authorship.observe(ref, text, text.replace('Mine.', ''));
  const { hash } = await files.read(scopeId, ref.path);
  const trash = async () => (await edits.trashNote({ ...ref, hash })).id;
  const first = await trash();
  // A new note in its place starts without them.
  await writeFile(filename, 'Another\n');
  assert.deepEqual(await comments(ref.path), []);
  await rm(filename);
  const restored = await edits.restoreNote(scopeId, first);
  assert.deepEqual([restored.text, restored.notice], [text, undefined]);
  assert.deepEqual(await comments(ref.path), ['Cite this.']);
  assert.deepEqual((await authorship.view(ref, text)).lines, [true, false, false, false]);

  const second = await trash();
  await writeFile(filename, 'Another\n');
  await comment(ref.path, 'On another note.');
  await rm(filename);
  const again = await edits.restoreNote(scopeId, second);
  assert.equal(again.text, text);
  assert.match(
    again.notice ?? '',
    /^ノートは復元しましたが、そのノートのコメントは戻せませんでした。/,
  );
  assert.deepEqual(await comments(ref.path), ['On another note.']);
  // The note's own are still kept under its deletion.
  const kept = path.join(root, '.irori/comments/wiki', `note.md.deleted-${second}.json`);
  assert.match(await readFile(kept, 'utf8'), /Cite this\./);
});

test('A folder moved to another vault says how many files’ comments stayed behind', async (t) => {
  const { base, files, root, scopeId, edits, comment, comments } = await fixture(t);
  await mkdir(path.join(base, 'Other', '.irori/comments/wiki'), { recursive: true });
  for (const name of ['a.md', 'b.md']) {
    await writeFile(path.join(root, 'wiki', name), 'Text\n');
    await comment(`wiki/${name}`, `On ${name}.`);
  }
  // Comments whose own note is gone are in the way of one of the two.
  const taken = path.join(base, 'Other', '.irori/comments/wiki/b.md.json');
  await writeFile(taken, '{"comments":[]}');
  const other = await files.register(path.join(base, 'Other'), 'Other', 'team');
  const moved = await edits.moveToVault(scopeId, 'wiki', other.scopeId, '');
  assert.equal(moved.entry.path, 'wiki');
  assert.equal(moved.notice, '1 件のファイルのコメントを移せませんでした。');
  assert.deepEqual(await comments('wiki/a.md', other.scopeId), ['On a.md.']);
  assert.equal(await readFile(taken, 'utf8'), '{"comments":[]}');
  const left = path.join(root, '.irori/comments/wiki/b.md.json');
  assert.match(await readFile(left, 'utf8'), /On b\.md\./);
});

test('The links a move to another vault would break are counted in the first 5,000 notes, and past them it says so', async (t) => {
  const { files, scopeId, edits } = await fixture(t);
  let count = 0;
  // The vault's lists and texts stand in for thousands of files; the last note links to the moved one.
  t.mock.method(files, 'entries', async () =>
    Array.from({ length: count }, (_, at) => ({
      name: `n${at}.md`,
      path: `n${at}.md`,
      directory: false,
      layer: 'Knowledge_Base',
      note: true,
    })),
  );
  t.mock.method(files, 'read', async (_id: string, rel: string) => ({
    scopeId,
    path: rel,
    text: rel === 'n4999.md' || rel === 'n5000.md' ? '[moved](n0.md)\n' : '',
    hash: '',
  }));
  for (const [notes, expected] of [
    [5000, { links: 1, incomplete: false }],
    [5001, { links: 1, incomplete: true }],
  ] as const) {
    count = notes;
    assert.deepEqual(await edits.vaultMoveLinks(scopeId, 'n0.md'), expected, `${notes} notes`);
  }
});

test('A result is saved in Knowledge or a connected folder under a free name, and nowhere irori could not open it again', async (t) => {
  const { base, root, files, scopeId, cloud, edits } = await fixture(t);
  files.cloud = cloud;
  const [made, shared] = [path.join(base, 'made'), path.join(base, 'shared')];
  for (const folder of [made, shared, path.join(root, 'contents', 'loose')])
    await mkdir(folder, { recursive: true });
  const source = path.join(made, 'report.md');
  await writeFile(source, 'made\n');
  const save = async (to: string) => (await edits.saveResult(source, { scopeId, path: to })).path;
  // The folders on the way are made, and what is there already is not written over.
  assert.equal(await save('wiki/new/report.md'), 'wiki/new/report.md');
  const second = await save('wiki/new/report.md');
  assert.notEqual(second, 'wiki/new/report.md');
  assert.equal(await readFile(path.join(root, second), 'utf8'), 'made\n');

  const { mountId } = await cloud.addLocal({
    scopeId,
    contentsRoot: 'contents',
    name: 'shared',
    path: shared,
  });
  await cloud.connect(scopeId, mountId);
  assert.equal(await save('contents/shared/2027/report.md'), 'contents/shared/2027/report.md');
  assert.equal(await readFile(path.join(shared, '2027', 'report.md'), 'utf8'), 'made\n');
  for (const unconnected of ['contents/loose/report.md', 'contents/report.md'])
    await assert.rejects(save(unconnected), /Contents/, unconnected);
  assert.deepEqual(await readdir(path.join(root, 'contents', 'loose')), []);
});
