import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  truncate,
  utimes,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService, readDocument, readSettled, readViewerBytes } from '../src/host/files';
import { vaultReads, type VaultReadServices } from '../src/host/vault-reads';
import {
  htmlPreviewPattern,
  opensInIrori,
  textFileByteLimit,
  viewerByteLimit,
  viewerKind,
} from '../src/domain/viewers';

test('A file opens in the view its name gives it: a viewer, a page, the editor or its own application', () => {
  const views: [string, string[]][] = [
    ['pdf', ['a/Report.PDF']],
    ['word', ['memo.docx']],
    ['slides', ['deck.pptx']],
    ['sheet', ['book.xlsx', 'macro.xlsm', 'old.xls', 'calc.ods']],
    ['image', ['a.png', 'b.JPG', 'c.jpeg', 'd.gif', 'e.webp', 'f.svg']],
    ['video', ['a.mp4', 'b.M4V', 'c.webm', 'd.mov']],
    // Text in the editor, with a preview beside its source (ADR 098).
    ['page', ['index.html', 'docs/Report.HTM', 'page.xhtml']],
    // Code and any other file that could be text, as in VS Code (ADR 041).
    ['text', ['note.md', 'style.css', 'html.txt', 'main.py', 'lib.rs', 'App.tsx', 'run.sh']],
    ['text', ['Makefile', '.gitignore', 'a.ipynb', 'q.sql']],
    ['external', ['old.doc', 'old.ppt', 'movie.avi', 'archive.zip', 'font.woff2', 'app.exe']],
    ['external', ['data.sqlite', '.DS_Store', 'talk.mp3', 'memo.m4a']],
    // A Google document's file holds only its address: edited as text it would lead nowhere.
    ['external', ['Plan.gdoc', 'Budget.gsheet', 'Deck.gslides']],
  ];
  for (const [view, names] of views)
    for (const name of names) {
      const viewer = viewerKind(name);
      const page = htmlPreviewPattern.test(name);
      assert.ok(!(viewer && page), name);
      const editor = opensInIrori(name) ? 'text' : 'external';
      assert.equal(viewer ?? (page ? 'page' : editor), view, name);
      assert.equal(opensInIrori(name), view !== 'external', name);
    }
});

test('A file that could be text opens in the editor when it is UTF-8 text up to 2 MiB, and a known binary format is not read (ADR 041)', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-code-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const read = async (name: string, content: string | Buffer) => {
    await writeFile(path.join(base, name), content);
    return readDocument(path.join(base, name), 'scope', name);
  };
  assert.equal((await read('main.py', 'print("こんにちは")\n')).text, 'print("こんにちは")\n');
  const longest = 'a'.repeat(textFileByteLimit);
  assert.equal((await read('long.log', longest)).text.length, longest.length);
  await assert.rejects(read('longer.log', `${longest}a`), /2 MiB/);
  // Bytes that are not UTF-8 text, under a name that could be text, are refused;
  // the window then hands the file to its application.
  await assert.rejects(read('blob.dat', Buffer.from([0xff, 0xfe, 0x00, 0x81])), {
    code: 'ERR_ENCODING_INVALID_ENCODED_DATA',
    message: 'このファイルは UTF-8 のテキストではありません。',
  });
  await assert.rejects(read('nul.txt2', 'a\0b'), /バイナリファイル/);
  await assert.rejects(read('archive.zip', 'PK'), /external application/);
});

test('A viewer file opens as a view-only document whose version follows the file', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-viewers-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(path.join(root, 'materials'), { recursive: true });
  const space = await files.register(root, 'Viewers', 'personal');
  const pdf = path.resolve('tests/fixtures/viewers/sample.pdf');
  const target = path.join(root, 'materials', 'sample.pdf');
  await writeFile(target, await readFile(pdf));

  const doc = await files.read(space.scopeId, 'materials/sample.pdf');
  assert.equal(doc.viewer, 'pdf');
  assert.equal(doc.text, '');
  assert.match(doc.hash, /^[a-f0-9]{64}$/);
  assert.equal(doc.draft, undefined);
  assert.deepEqual(
    Buffer.from(await readViewerBytes(await files.resolve(space.scopeId, doc.path), doc.path)),
    await readFile(pdf),
  );

  // A changed file is a new version, so the open viewer reads it again.
  await writeFile(target, Buffer.concat([await readFile(pdf), Buffer.from('\n% appended\n')]));
  const later = new Date(Date.now() + 5000);
  await utimes(target, later, later);
  assert.notEqual((await files.read(space.scopeId, doc.path)).hash, doc.hash);

  // The limit holds for both the document and the bytes.
  await truncate(target, viewerByteLimit + 1);
  await assert.rejects(files.read(space.scopeId, doc.path), /100 MiB/);
  await assert.rejects(readViewerBytes(target, doc.path), /100 MiB/);

  // Only viewer formats hand out bytes; the editor's formats and others do not.
  await writeFile(path.join(root, 'secret.env'), 'TOKEN=1');
  await assert.rejects(
    readViewerBytes(path.join(root, 'secret.env'), 'secret.env'),
    /external application/,
  );
  await writeFile(path.join(root, 'note.md'), '# note\n');
  const note = await readDocument(path.join(root, 'note.md'), space.scopeId, 'note.md');
  assert.equal(note.text, '# note\n');
  assert.equal('viewer' in note, false);
  await assert.rejects(readViewerBytes(path.join(root, 'note.md'), 'note.md'), /external/);
});

test('A viewer and a drawn page are given the bytes of their own vault’s files only', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-viewers-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  const pdf = '%PDF-1.4 ';
  // A vault inside the vault, and a folder beside it, are not the vault's own.
  for (const folder of ['KB', 'KB/inner', 'outside']) {
    await mkdir(path.join(base, folder), { recursive: true });
    await writeFile(path.join(base, folder, 'plan.pdf'), pdf + folder);
  }
  const { scopeId } = await files.register(root, 'Viewers', 'personal');
  await files.register(path.join(root, 'inner'), 'Inner', 'team');
  await symlink(path.join(base, 'outside'), path.join(root, 'link'), 'junction');
  // Only the files are asked; the other services are not reached.
  const reads = vaultReads({ files } as VaultReadServices);
  for (const read of [reads.viewerBytes, reads.previewBytes]) {
    assert.equal(Buffer.from(await read(scopeId, 'plan.pdf')).toString(), `${pdf}KB`);
    for (const outside of ['../outside/plan.pdf', 'link/plan.pdf', 'inner/plan.pdf'])
      await assert.rejects(
        read(scopeId, outside),
        /扱えるパスではありません|別の vault の中です|リンク先がこの vault の中にありません/,
        outside,
      );
    await assert.rejects(read(scopeId, path.join(base, 'outside', 'plan.pdf')));
  }
});

test('A file that opened but failed to read is read again; a missing file is not', async () => {
  const failure = (syscall: string) =>
    Object.assign(Error(`ENOENT: no such file or directory, ${syscall}`), {
      code: 'ENOENT',
      syscall,
    });
  let calls = 0;
  const syncing = async () => {
    if (++calls < 3) throw failure('read');
    return Buffer.from('note');
  };
  assert.equal(String(await readSettled('note.md', syncing)), 'note');
  assert.equal(calls, 3);
  calls = 0;
  const missing = async () => {
    calls++;
    throw failure('open');
  };
  await assert.rejects(readSettled('gone.md', missing), /open/);
  assert.equal(calls, 1);
});
