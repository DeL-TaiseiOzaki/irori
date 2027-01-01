import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CloudService } from '../src/cloud/service';
import { addNoteComment, readNoteComments } from '../src/host/comments';
import { FileService } from '../src/host/files';
import { knowledgeEdits } from '../src/host/knowledge-edits';
import { SearchService } from '../src/host/search';
import { AuthorshipStore } from '../src/knowledge/authorship';
import { KnowledgeStore } from '../src/knowledge/store';

test('A renamed note takes its comments, the marks of the person’s lines and every reference to it along, and no other byte changes', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori knowledge edits '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Knowledge');
  await mkdir(path.join(root, 'wiki'), { recursive: true });
  const { scopeId } = await files.register(root, 'リンクのKB', 'personal');
  const search = new SearchService(files);
  const knowledge = new KnowledgeStore(files.dataDir, (ref) => files.resolve(scopeId, ref.path));
  const authorship = new AuthorshipStore(files.dataDir);
  const cloud = new CloudService(files);
  const edits = knowledgeEdits({
    files,
    search,
    knowledge,
    authorship,
    cloud,
    trash: async () => assert.fail('a rename uses no trash'),
  });
  const note = '# 到着点\n\nAn agent wrote this.\n';
  // One reference in the text, one behind a formatted name, two in frontmatter.
  const referring = {
    'wiki/deep.md': '# 深いページ\n\n[上の階層へ](../arrival.md)\n\nMine too.\n',
    'late.md': '# 遅れて書いたページ\r\n\r\n[**到着点**](arrival.md)\r\n',
    'metadata.md':
      '---\nrelations: [{rel: uses, target: arrival.md}]\nsources: [{resource: arrival.md}]\n---\nReference page\n',
  };
  for (const [name, text] of Object.entries({ 'arrival.md': note, ...referring }))
    await writeFile(path.join(root, name), text);
  const deep = { scopeId, path: 'wiki/deep.md' };
  await authorship.observe({ scopeId, path: 'arrival.md' }, note, note.replace('# 到着点', ''));
  await authorship.observe(deep, referring['wiki/deep.md'], '# 深いページ\n');
  await addNoteComment(files, { userEmail: async () => '' }, scopeId, 'arrival.md', {
    body: 'Cite a source here.',
  });

  const { hash } = await files.read(scopeId, 'arrival.md');
  const moved = await edits.moveNoteCarrying(
    { scopeId, path: 'arrival.md', hash },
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
      text.replaceAll('arrival.md', '到着.md'),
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
  assert.deepEqual(
    (await readNoteComments(files, scopeId, '到着.md')).map(({ body }) => body),
    ['Cite a source here.'],
  );
});
