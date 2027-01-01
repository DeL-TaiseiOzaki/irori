import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { spokenFiles } from '../src/domain/conversation-files';
import { fileView } from '../src/domain/file-views';
import {
  remoteFileBytes,
  remotePieceBytes,
  type RemoteFilePiece,
} from '../src/domain/remote-control';
import type { AgentEvent } from '../src/domain/types';
import { noteImages, phoneFile } from '../src/host/conversation-file';
import { LibraryStore } from '../src/host/page-libraries';
import { fixture, summary } from './fixtures/remote-control-desktop';

const event = (runId: string, extra: Partial<AgentEvent>): AgentEvent => ({
  runId,
  type: 'text',
  text: '',
  ...extra,
});
const done = (runId: string, changes: AgentEvent['changes']) =>
  event(runId, { type: 'done', outcome: 'completed', changes });

test('a conversation’s files are what its runs left and its replies link to, newest first', () => {
  const events = [
    event('a', { role: 'user', text: 'See [mine](mine.md)' }),
    event('a', {
      text: 'Read [a source](<notes/a source.md>), [web](https://x.test/a.md), [dir](notes/).',
    }),
    done('a', [
      { scopeId: 'v', path: 'old.md', kind: 'added' },
      { scopeId: 'v', path: 'gone.md', kind: 'added' },
    ]),
    event('r', { redone: true, text: '[no](redone.md)' }),
    event('b', { text: '![Loss](figures/loss.png)' }),
    done('b', [
      { scopeId: 'v', path: 'gone.md', kind: 'deleted' },
      { scopeId: 'v', path: 'deck.pptx', kind: 'modified' },
    ]),
    // A run cut off lists nothing: its edit steps say what it wrote.
    event('c', {
      type: 'tool',
      text: 'Write',
      call: '1',
      details: '{"file_path":"/v/page.html","content":"x"}',
    }),
    event('c', {
      type: 'tool',
      text: 'Write',
      call: '1',
      result: true,
      details: 'File created successfully',
    }),
    event('c', { text: '[far](far.md)', delegate: { scopeId: 'w' } as AgentEvent['delegate'] }),
  ];
  assert.deepEqual(spokenFiles(events, 'v'), [
    { written: '/v/page.html', from: 'v', made: true },
    { written: 'far.md', from: 'w', made: false },
    { scopeId: 'v', path: 'deck.pptx', made: true },
    { written: 'figures/loss.png', from: 'v', made: false },
    { scopeId: 'v', path: 'old.md', made: true },
    { written: 'notes/a source.md', from: 'v', made: false },
  ]);
});

test('each format has its view, and what only the computer opens has none', () => {
  const views = ['a.md', 'a.html', 'a.csv', 'a.pptx', 'a.docx', 'a.pdf', 'a.xlsx', 'a.png', 'a.ts'];
  assert.deepEqual(views.map(fileView), [
    'note',
    'page',
    'table',
    'slides',
    'word',
    'pdf',
    'sheet',
    'image',
    'text',
  ]);
  for (const name of ['a.mp4', 'a.zip', 'a.key']) assert.equal(fileView(name), undefined);
});

const tools = {
  image: (bytes: Uint8Array) => ({
    type: 'image/png',
    data: Buffer.from(bytes).toString('base64'),
  }),
  libraries: new LibraryStore(async (address) =>
    address === 'https://cdn.jsdelivr.net/npm/x@1/x.js'
      ? new Response('import "./y.js"', { headers: { 'content-type': 'text/javascript' } })
      : address.endsWith('/y.js')
        ? new Response('1', { headers: { 'content-type': 'text/javascript' } })
        : new Response('', { status: 404 }),
  ),
};
function disk(files: Record<string, string>) {
  const read: string[] = [];
  return {
    read,
    beside: async (name: string) => {
      read.push(name);
      if (!(name in files)) throw Error('Not there');
      return new TextEncoder().encode(files[name]);
    },
  };
}
const textOf = (file: Awaited<ReturnType<typeof phoneFile>>) => {
  let at = 0;
  return Object.fromEntries(
    file.parts.map((part) => [
      part.name,
      new TextDecoder().decode(file.bytes.subarray(at, (at += part.length))),
    ]),
  );
};

test('a note travels with the images it shows, and with nothing out of its vault', async () => {
  const text =
    '![a](figs/a%20b.png) ![[c.png|300]] <img alt="" src="d.png"> ![x](https://x.test/x.png) ![up](../../../e.png) ![h](.git/f.png)';
  assert.deepEqual(noteImages(text), [
    'figs/a%20b.png',
    'https://x.test/x.png',
    '../../../e.png',
    '.git/f.png',
    'c.png',
    'd.png',
  ]);
  const { beside, read } = disk({
    'n/note.md': text,
    'n/figs/a b.png': 'A',
    'c.png': 'C',
    'n/d.png': 'D',
    '.git/f.png': 'secret',
  });
  const file = await phoneFile('n/note.md', 'note', beside, tools);
  assert.deepEqual(textOf(file), {
    'n/note.md': text,
    'figs/a%20b.png': 'A',
    'c.png': 'C',
    'd.png': 'D',
  });
  assert.ok(!read.some((name) => name.includes('.git') || name.includes('..')));
});

test('a page travels with its own files and the libraries its files name', async () => {
  const page =
    '<link rel="stylesheet" href="s/m.css"><script type="module" src="app.js"></script><img src="i.png"><script src="https://cdn.jsdelivr.net/npm/x@1/x.js"></script><img src="/.env.json"><script>fetch("https://x.test/q.json")</script>';
  const files = {
    'p/index.html': page,
    'p/s/m.css': 'a{background:url(../bg.png)}',
    'p/bg.png': 'BG',
    'p/app.js': 'import "./lib/l.js"; fetch("data/d.json")',
    'p/lib/l.js': 'L',
    'p/data/d.json': '{}',
    'p/i.png': 'I',
    '.env.json': 'secret',
    'other.md': 'not named',
  };
  const { beside } = disk(files);
  const file = await phoneFile('p/index.html', 'page', beside, tools);
  const { '.env.json': _, 'other.md': __, ...own } = files;
  assert.deepEqual(textOf(file), {
    ...own,
    'https://cdn.jsdelivr.net/npm/x@1/x.js': 'import "./y.js"',
    'https://cdn.jsdelivr.net/npm/x@1/y.js': '1',
  });
});

test('a paired phone opens the files of a conversation in pieces, and no other', async (t) => {
  // One byte more than a piece holds.
  const big = new Uint8Array(remotePieceBytes + 1).map((_, at) => at % 251);
  const opened: string[] = [];
  const lab = await fixture(t, {
    conversation: async (_scopeId, _agent, id) => ({
      id,
      summary: summary(id),
      events: [
        event('a', { text: '[l](linked.md) [other](elsewhere.md)' }),
        done('a', [
          { scopeId: lab.vault, path: 'deck.pdf', kind: 'added' },
          { scopeId: lab.vault, path: 'big.html', kind: 'added' },
          { scopeId: lab.vault, path: 'film.mp4', kind: 'added' },
          { scopeId: lab.vault, path: 'gone.md', kind: 'added' },
          { scopeId: lab.vault, path: '.claude/settings.json', kind: 'added' },
          { scopeId: randomUUID(), path: 'unlisted.md', kind: 'added' },
          { scopeId: lab.sshVault, path: 'far.md', kind: 'added' },
        ]),
      ],
      queued: [],
      pending: 0,
      earlier: 0,
      damaged: 0,
      session: { state: 'saved' },
    }),
    locate: async (_from, written) =>
      written === 'linked.md'
        ? { scopeId: lab.vault, path: 'notes/linked.md' }
        : { scopeId: randomUUID(), path: written },
    fileState: async (scopeId, name) =>
      scopeId === lab.sshVault ? {} : name === 'gone.md' ? undefined : { size: 3 },
    file: async (_scopeId, name, view) => {
      opened.push(name);
      if (name === 'big.html')
        return phoneFile(name, view, async () => new Uint8Array(remoteFileBytes + 1), tools);
      return { view, parts: [{ name, length: big.length }], bytes: big };
    },
  });
  await lab.enable();
  const client = await lab.paired();
  const at = { scopeId: lab.vault, conversationId: lab.conversationId };
  const { files } = await client.call('files', at);
  assert.deepEqual(
    files.map(({ path, view, linked, vault }) => [path, view, linked, vault]),
    [
      ['deck.pdf', 'pdf', undefined, 'Fixture vault'],
      ['big.html', 'page', undefined, 'Fixture vault'],
      ['film.mp4', undefined, undefined, 'Fixture vault'],
      ['far.md', 'note', undefined, 'Far vault'],
      ['notes/linked.md', 'note', true, 'Fixture vault'],
    ],
  );
  const code = (value: string) => (error: unknown) => (error as { code?: string }).code === value;
  const open = (path: string, next?: { id: string; offset: number }, scopeId = lab.vault) =>
    client.call('file', { ...at, file: { scopeId, path }, ...(next && { next }) });
  let piece: RemoteFilePiece = await open('deck.pdf');
  const pieces = [Buffer.from(piece.data, 'base64')];
  for (let read = pieces[0].length; read < piece.total; read += pieces.at(-1)!.length) {
    piece = await open('deck.pdf', { id: piece.id, offset: read });
    pieces.push(Buffer.from(piece.data, 'base64'));
  }
  assert.deepEqual(
    pieces.map((bytes) => bytes.length),
    [remotePieceBytes, 1],
  );
  assert.ok(Buffer.concat(pieces).equals(Buffer.from(big)));
  for (const path of ['gone.md', 'film.mp4', '.claude/settings.json', 'linked.md', '../x.md'])
    await assert.rejects(open(path), code('NOT_FOUND'));
  await assert.rejects(open('big.html'), code('TOO_LARGE'));
  // What is under way is one file's: its id opens no other.
  await assert.rejects(open('far.md', { id: piece.id, offset: 0 }, lab.sshVault), code('ENDED'));
  await assert.rejects(open('deck.pdf', { id: randomUUID(), offset: 0 }), code('ENDED'));
  assert.deepEqual(opened, ['deck.pdf', 'big.html']);
  lab.state.hostDown = true;
  await assert.rejects(open('far.md', undefined, lab.sshVault), code('UNAVAILABLE'));
});
