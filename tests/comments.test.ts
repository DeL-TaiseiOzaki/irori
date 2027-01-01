import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import {
  addNoteComment,
  commentsCount,
  keepDeletedComments,
  moveNoteComments,
  readNoteComments,
  removeNoteComment,
} from '../src/host/comments';
import { carryMove } from '../src/host/layer-folders';
import { commentBodyLimit, commentsFile, commentsFileLimit } from '../src/domain/comments';
import { brainsCommandPreamble, commentsPointer, commentsSummary } from '../prompts';
import { hostArguments } from '../src/domain/host-requests';
import { nearest, positionsOf, quoteHead, sourceLineOf } from '../src/editor/search-navigation';
import { connectedFixture, connectionRoot } from './fixtures/cloud';
import { fullDisk } from './fixtures/full-disk';

const git = { userEmail: async () => 'alice@example.com' };

async function vault(t: { after: (fn: () => unknown) => void }) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori comments '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'コメントの KB');
  await mkdir(path.join(root, 'wiki'), { recursive: true });
  await writeFile(path.join(root, 'wiki', 'topic.md'), '# Topic\n\nA claim.\nAnother claim.\n');
  await writeFile(path.join(root, 'AGENTS.md'), '# Rules\n');
  const space = await files.register(root, 'Comments', 'personal');
  return { root, files, scopeId: space.scopeId };
}

test('A comment is kept in the vault beside the file it is about, with who and when', async (t) => {
  const { root, files, scopeId } = await vault(t);
  assert.deepEqual(await readNoteComments(files, scopeId, 'wiki/topic.md'), []);
  const [first] = await addNoteComment(files, git, scopeId, 'wiki/topic.md', {
    body: '  Cite a source here.  ',
    quote: 'A claim.',
    line: 3,
  });
  assert.equal(first.body, 'Cite a source here.');
  assert.equal(first.quote, 'A claim.');
  assert.equal(first.line, 3);
  assert.equal(first.by, 'human:alice');
  assert.ok(!Number.isNaN(Date.parse(first.at)));
  const whole = await addNoteComment(files, git, scopeId, 'wiki/topic.md', {
    body: 'Split this note.',
    line: 9,
  });
  // Without a quote the comment is about the whole file, and a line means nothing.
  assert.equal(whole[1].quote, undefined);
  assert.equal(whole[1].line, undefined);

  const file = path.join(root, '.irori', 'comments', 'wiki', 'topic.md.json');
  assert.equal(commentsFile('wiki/topic.md'), '.irori/comments/wiki/topic.md.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.note, 'wiki/topic.md');
  assert.deepEqual(
    saved.comments.map((comment: { body: string }) => comment.body),
    ['Cite a source here.', 'Split this note.'],
  );
  // The note itself is untouched.
  assert.equal(
    await readFile(path.join(root, 'wiki', 'topic.md'), 'utf8'),
    '# Topic\n\nA claim.\nAnother claim.\n',
  );
  // Any Markdown file of the vault takes comments, the Schema's included.
  await addNoteComment(files, git, scopeId, 'AGENTS.md', { body: 'Too long.' });
  assert.deepEqual(await commentsCount(files, scopeId), { comments: 3, files: 2 });
  // Those that wait for a deleted note's return are not counted.
  await keepDeletedComments(files, scopeId, 'AGENTS.md', 'deleted');
  assert.deepEqual(await commentsCount(files, scopeId), { comments: 2, files: 1 });
});

test('Resolving the last comment removes its file and the folders it leaves empty', async (t) => {
  const { root, files, scopeId } = await vault(t);
  const [comment] = await addNoteComment(files, git, scopeId, 'wiki/topic.md', { body: 'One.' });
  const [, second] = await addNoteComment(files, git, scopeId, 'wiki/topic.md', { body: 'Two.' });
  assert.deepEqual(
    (await removeNoteComment(files, scopeId, 'wiki/topic.md', comment.id)).map((c) => c.body),
    ['Two.'],
  );
  assert.deepEqual(await removeNoteComment(files, scopeId, 'wiki/topic.md', 'unknown'), [second]);
  assert.deepEqual(await removeNoteComment(files, scopeId, 'wiki/topic.md', second.id), []);
  await assert.rejects(stat(path.join(root, '.irori', 'comments', 'wiki')), { code: 'ENOENT' });
  await stat(path.join(root, '.irori', 'comments'));
  await stat(path.join(root, '.irori', 'scope.json'));
});

test('Comments written and resolved at the same moment lose none of the others', async (t) => {
  const { files, scopeId } = await vault(t);
  const note = 'wiki/topic.md';
  const [resolved] = await addNoteComment(files, git, scopeId, note, { body: 'Resolved.' });
  const words = Array.from({ length: 8 }, (_, index) => `Comment ${index}`);
  await Promise.all([
    // The person's and an agent's, in turn.
    ...words.map((body, index) =>
      addNoteComment(files, git, scopeId, note, { body }, index % 2 ? 'agent:claude' : undefined),
    ),
    removeNoteComment(files, scopeId, note, resolved.id),
  ]);
  assert.deepEqual(
    (await readNoteComments(files, scopeId, note)).map(({ body }) => body).sort(),
    words,
  );
});

test('What irori does not know in a comments file is kept, and a broken one is never overwritten', async (t) => {
  const { root, files, scopeId } = await vault(t);
  const file = path.join(root, '.irori', 'comments', 'wiki', 'topic.md.json');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    JSON.stringify({
      note: 'wiki/topic.md',
      schema: 2,
      comments: [
        {
          id: 'agent1',
          body: 'Done.',
          at: '2026-09-30T00:00:00.000Z',
          by: 'agent:claude',
          replies: [{ body: 'ok' }],
        },
      ],
    }),
  );
  const [kept, added] = await addNoteComment(files, git, scopeId, 'wiki/topic.md', {
    body: 'Thanks.',
  });
  assert.deepEqual(kept.replies, [{ body: 'ok' }]);
  assert.equal(added.body, 'Thanks.');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).schema, 2);
  // Removing every comment keeps a file that says more than its comments.
  await removeNoteComment(files, scopeId, 'wiki/topic.md', kept.id);
  await removeNoteComment(files, scopeId, 'wiki/topic.md', added.id);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {
    schema: 2,
    note: 'wiki/topic.md',
    comments: [],
  });

  await writeFile(file, '{ "comments": [ oops');
  await assert.rejects(readNoteComments(files, scopeId, 'wiki/topic.md'), /comments file|コメント/);
  await assert.rejects(
    addNoteComment(files, git, scopeId, 'wiki/topic.md', { body: 'More.' }),
    /comments file|コメント/,
  );
  assert.equal(await readFile(file, 'utf8'), '{ "comments": [ oops');
  // An unreadable file is not counted for an agent, and nothing fails.
  assert.deepEqual(await commentsCount(files, scopeId), { comments: 0, files: 0 });
  // A pull that left a conflict is told as one, naming the file inside the vault.
  await writeFile(file, '<<<<<<< HEAD\n{ "comments": [] }\n=======\n{}\n>>>>>>> main\n');
  await assert.rejects(readNoteComments(files, scopeId, 'wiki/topic.md'), (error: Error) => {
    assert.match(error.message, /[(（]\.irori\/comments\/wiki\/topic\.md\.json[)）]/);
    assert.match(
      error.message,
      /Git (の競合が残っています（1 行目）|conflict markers are left in it \(line 1\))/,
    );
    assert.match(error.message, /「変更」で競合を解決|Resolve the conflict in Changes/);
    assert.doesNotMatch(error.message, /Unexpected token|is not valid JSON/);
    return true;
  });
});

test('A comment is taken only while the note’s comments can still be read with it', async (t) => {
  const { root, files, scopeId } = await vault(t);
  const note = 'wiki/topic.md';
  const file = path.join(root, commentsFile(note));
  // The longest a comment may be, in letters of three bytes: 12 kB each.
  const body = 'あ'.repeat(commentBodyLimit);
  let taken = 0;
  let before = '';
  let refused: Error | undefined;
  // 1,000 comments are allowed; irori's own limit of 1 MiB for the file comes long before.
  for (; taken < 1000; taken++) {
    refused = await addNoteComment(files, git, scopeId, note, { body }).then(
      () => undefined,
      (error) => error,
    );
    if (refused) break;
    const read = await readNoteComments(files, scopeId, note).catch((error) => error);
    assert.ok(Array.isArray(read), `after comment ${taken + 1} was taken: ${read}`);
    before = await readFile(file, 'utf8');
  }
  assert.match(
    refused?.message ?? '',
    /^(コメントは 1 ファイル 1 MiB まで|A file takes at most 1 MiB)/,
  );
  // The one refused changed nothing.
  assert.equal(await readFile(file, 'utf8'), before);
  const kept = await readNoteComments(files, scopeId, note);
  assert.equal(kept.length, taken);
  // One resolved makes room for another.
  await removeNoteComment(files, scopeId, note, kept[0].id);
  assert.equal((await addNoteComment(files, git, scopeId, note, { body })).length, taken);
});

test('Comments an agent wrote on one line, as large as irori reads, are resolved and stay readable', async (t) => {
  const { root, files, scopeId } = await vault(t);
  const note = 'wiki/topic.md';
  const file = path.join(root, commentsFile(note));
  const at = '2026-09-30T00:00:00.000Z';
  const comments = Array.from({ length: 1000 }, (_, id) => ({ id: `a${id}`, body: 'x', at }));
  const text = (fill: number) =>
    JSON.stringify({
      comments: [...comments.slice(1), { ...comments[0], fill: 'x'.repeat(fill) }],
      note,
    });
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text(commentsFileLimit - text(0).length));
  assert.equal((await stat(file)).size, commentsFileLimit);
  // A longer path would take them past it: they stay where they can be read.
  await assert.rejects(moveNoteComments(files, scopeId, note, 'wiki/a-longer-name.md'), /1 MiB/);
  assert.deepEqual(await commentsCount(files, scopeId), { comments: 1000, files: 1 });
  assert.equal((await removeNoteComment(files, scopeId, note, 'a1')).length, 999);
  assert.equal((await readNoteComments(files, scopeId, note)).length, 999);
});

test('Comments stay inside the vault and only Markdown files take them', async (t) => {
  const { root, files, scopeId } = await vault(t);
  await writeFile(path.join(root, 'wiki', 'data.csv'), 'a,b\n');
  await assert.rejects(
    addNoteComment(files, git, scopeId, 'wiki/data.csv', { body: 'x' }),
    /Markdown/,
  );
  await assert.rejects(
    addNoteComment(files, git, scopeId, '../outside.md', { body: 'x' }),
    /Markdown/,
  );
  await assert.rejects(addNoteComment(files, git, scopeId, 'wiki/absent.md', { body: 'x' }));
  await assert.rejects(addNoteComment(files, git, scopeId, 'wiki/topic.md', { body: '   ' }));
  // A symbolic link where comments are kept would lead writes out of the vault.
  const elsewhere = await mkdtemp(path.join(tmpdir(), 'irori comments elsewhere '));
  t.after(() => rm(elsewhere, { recursive: true, force: true }));
  await symlink(elsewhere, path.join(root, '.irori', 'comments'));
  await assert.rejects(
    addNoteComment(files, git, scopeId, 'wiki/topic.md', { body: 'x' }),
    /not a folder|フォルダ/,
  );
  // The host refuses malformed requests before they reach the store.
  assert.equal(
    hostArguments.addNoteComment.safeParse([scopeId, 'wiki/topic.md', { body: 'x'.repeat(4001) }])
      .success,
    false,
  );
  assert.equal(
    hostArguments.addNoteComment.safeParse([scopeId, 'wiki/topic.md', { body: 'x', line: 0 }])
      .success,
    false,
  );
});

test('A document of a connected folder takes no comment, whoever leaves it; the vault’s own files do', async (t) => {
  const { files, space, target } = await connectedFixture(t, { writable: true });
  const { scopeId, root } = space;
  await writeFile(path.join(target, 'minutes.md'), '# Minutes\n\nA salary.\n');
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', 'note.md'), '# Note\n');
  await writeFile(path.join(root, 'AGENTS.md'), '# Rules\n');
  // The person's, and as `irori comment` signs what an agent leaves.
  for (const [index, signer] of [undefined, 'agent:claude'].entries()) {
    const comment = (rel: string) =>
      addNoteComment(files, git, scopeId, rel, { body: 'Check this.', quote: 'A salary.' }, signer);
    for (const own of ['Knowledge_Base/note.md', 'AGENTS.md'])
      assert.equal((await comment(own)).length, index + 1, own);
    await assert.rejects(
      comment(`${connectionRoot}/minutes.md`),
      /^Error: (接続したフォルダのファイルには|Files in a connected folder)/,
      signer,
    );
  }
  // What Git would commit of the vault: nothing of the connected folder's document.
  const kept = await readdir(path.join(root, '.irori', 'comments'), { recursive: true });
  assert.deepEqual(kept.filter((name) => name.endsWith('.json')).sort(), [
    'AGENTS.md.json',
    path.join('Knowledge_Base', 'note.md.json'),
  ]);
});

test('A folder moved to where comments are already kept loses neither set, and says how many stayed', async (t) => {
  const { root, files, scopeId } = await vault(t);
  const kept = (note: string) => readFile(path.join(root, commentsFile(note)), 'utf8');
  await writeFile(path.join(root, 'wiki', 'free.md'), '# Free\n');
  for (const note of ['wiki/topic.md', 'wiki/free.md'])
    await addNoteComment(files, git, scopeId, note, { body: `On ${note}.` });
  // Comments of a note that another program removed.
  await mkdir(path.join(root, 'archive'));
  await writeFile(path.join(root, 'archive', 'topic.md'), '# Old\n');
  await addNoteComment(files, git, scopeId, 'archive/topic.md', { body: 'There before.' });
  await rm(path.join(root, 'archive'), { recursive: true });
  const [moving, there] = [await kept('wiki/topic.md'), await kept('archive/topic.md')];

  const move = { from: 'wiki', to: 'archive' };
  const moved = await files.moveEntry(scopeId, move.from, move.to);
  const { notices } = await carryMove({ files }, scopeId, move, moved.files);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /^(1 件のファイルのコメントを移せません|Comments on 1 files could not)/);
  assert.equal(await kept('wiki/topic.md'), moving);
  assert.equal(await kept('archive/topic.md'), there);
  assert.deepEqual(
    (await readNoteComments(files, scopeId, 'archive/free.md')).map(({ body }) => body),
    ['On wiki/free.md.'],
  );
});

test('Comments the disk cannot finish beside their moved note stay where they were, and can still be moved', async (t) => {
  const { root, files, scopeId } = await vault(t);
  await addNoteComment(files, git, scopeId, 'wiki/topic.md', { body: 'Look here.' });
  const kept = await readNoteComments(files, scopeId, 'wiki/topic.md');
  const note = await files.read(scopeId, 'wiki/topic.md');
  await mkdir(path.join(root, 'archive'));
  const moved = await files.moveNote(note, 'archive/topic.md');
  const carry = () => moveNoteComments(files, scopeId, note.path, moved.path);
  const room = fullDisk(t, (file) => path.basename(file) === 'topic.md.json');
  await assert.rejects(carry(), { code: 'ENOSPC' });
  room();
  // The moved note has none yet, rather than a file that cannot be read.
  assert.deepEqual(await readNoteComments(files, scopeId, moved.path), []);
  assert.deepEqual(await readdir(path.join(root, '.irori/comments')), ['wiki']);
  await carry();
  assert.deepEqual(await readNoteComments(files, scopeId, moved.path), kept);
});

test('An agent is given the comments of its note, or where the vault keeps them', () => {
  const comments = [
    { id: 'a', body: 'Cite a source.', quote: 'A claim.', line: 3, by: 'human:alice', at: 'x' },
    { id: 'b', body: 'Split\nthis note.', at: 'y' },
  ];
  const summary = commentsSummary('wiki/topic.md', comments)!;
  assert.match(
    summary,
    /2 comments from people, kept in "\.irori\/comments\/wiki\/topic\.md\.json"/,
  );
  assert.match(summary, /- line 3, on "A claim\." \(human:alice\): Cite a source\./);
  assert.match(summary, /- on the whole note: Split this note\./);
  assert.match(summary, /not part of this instruction unless it says so/);
  assert.equal(commentsSummary('wiki/topic.md', []), undefined);
  const many = Array.from({ length: 200 }, (_, index) => ({
    id: String(index),
    body: 'x'.repeat(500),
    at: 'z',
  }));
  const clipped = commentsSummary('wiki/topic.md', many)!;
  assert.ok(clipped.length <= 4100, String(clipped.length));
  assert.match(clipped, /more in the file\.$/);
  assert.match(
    commentsPointer(1, 1),
    /1 comment from people on 1 file, kept in \.irori\/comments\//,
  );
});

test('The irori agent hears which handed vaults carry comments and where', () => {
  const brains = [
    { name: 'Work', agent: 'vault-work', root: '/kb/work' },
    { name: 'Home', agent: 'vault-home', root: '/kb/home' },
  ];
  const quiet = brainsCommandPreamble(brains);
  assert.ok(!quiet.includes('comment'), quiet);
  const told = brainsCommandPreamble(brains, [0, 4]);
  assert.match(told, /vault agent "vault-home", 4 comments from people/);
  assert.ok(!told.includes('"vault-work", '), told);
  assert.match(told, /\.irori\/comments\/<file path>\.json/);
  assert.match(brainsCommandPreamble(brains, [1, 0]), /"vault-work", 1 comment from people/);
});

test('A selection in the rendered note finds its line in the source', () => {
  const source = '---\ntitle: x\n---\n# A\n\nSame words.\n\nSame words, **bold** here.\n';
  assert.equal(quoteHead('\n  Same words.\nnext'), 'Same words.');
  assert.equal(sourceLineOf(source, 'Same words', 0), 6);
  assert.equal(sourceLineOf(source, 'Same words', 1), 8);
  // Formatting the source carries and the rendering does not: no line is guessed.
  assert.equal(sourceLineOf(source, 'Same words, bold here.', 0), undefined);
  const at = positionsOf(source, 'Same words');
  assert.equal(nearest(source, at, 8), at[1]);
  assert.equal(nearest(source, at, undefined), at[0]);
});
