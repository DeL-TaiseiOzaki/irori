import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { SearchService } from '../src/host/search';

async function fixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-edges-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  await mkdir(path.join(base, 'KB'));
  const space = await files.register(path.join(base, 'KB'), 'Edges', 'personal');
  return { base, files, id: space.scopeId, root: space.root };
}

test(
  'A named pipe or a socket is listed as unavailable and never opened as a note (#882)',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { files, id, root } = await fixture(t);
    execFileSync('mkfifo', [path.join(root, 'pipe.md')]);
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(path.join(root, 'sock.md'), resolve));
    t.after(() => server.close());
    await writeFile(path.join(root, 'plain.md'), 'needle\n');
    const entries = await files.entries(id, '');
    for (const name of ['pipe.md', 'sock.md']) {
      const entry = entries.find((item) => item.name === name)!;
      assert.match(entry.blocked ?? '', /通常のファイルではない/, name);
      assert.equal(entry.note, false, name);
    }
    assert.equal(entries.find((item) => item.name === 'plain.md')!.blocked, undefined);
    // Asked for directly, each is refused at once rather than waiting for a writer.
    for (const name of ['pipe.md', 'sock.md'])
      await assert.rejects(files.read(id, name), /ファイルではありません/, name);
    const found = await new SearchService(files).search(id, 'needle');
    assert.deepEqual(
      found.hits.map((hit) => hit.path),
      ['plain.md'],
    );
    // The thread pool is still free: ordinary files keep opening.
    assert.equal((await files.read(id, 'plain.md')).text, 'needle\n');
  },
);

test(
  'A name holding a backslash is listed as unavailable, and opening it says so in words (#914)',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { files, id, root } = await fixture(t);
    await writeFile(path.join(root, 'a\\b.md'), 'needle\n');
    await mkdir(path.join(root, 'dir\\back'));
    const entries = await files.entries(id, '');
    for (const name of ['a\\b.md', 'dir\\back'])
      assert.match(entries.find((item) => item.name === name)!.blocked ?? '', /「\\」/, name);
    for (const attempt of [() => files.read(id, 'a\\b.md'), () => files.entries(id, 'dir\\back')])
      await assert.rejects(attempt, (error: Error) => {
        assert.match(error.message, /扱えるパスではありません/);
        assert.doesNotMatch(error.message, /"code"/);
        return true;
      });
    // Renaming to such a name is refused in words too.
    await writeFile(path.join(root, 'plain.md'), '');
    await assert.rejects(files.moveEntry(id, 'plain.md', 'pl\\ain.md'), /扱えるパスではありません/);
  },
);
