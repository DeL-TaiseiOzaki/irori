import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readWorkSnapshot, writeWorkSnapshot } from '../src/agents/work-snapshot';
import { FileService } from '../src/host/files';
import { WorkFolders } from '../src/host/work-folders';
import { HostedWork } from '../src/remote/session-work';

const bytes = new Uint8Array([0, 2, 255, 13]);
const data = [{ path: 'notes/調査.bin', bytes }];

test('A copy of session work keeps the ownership mark and takes no unsafe path, agent configuration or link along', async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'irori-mirror-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const marker = path.join(root, '.gitignore');
  await writeFile(marker, 'owner');
  await writeWorkSnapshot(root, data);
  for (const file of [
    '../escape',
    '/abs',
    'C:\\work',
    'a/../b',
    '.gitignore',
    '.GITIGNORE/file',
    '.agents/hooks.json',
    '.claude/settings.json',
    '.codex/config.toml',
    'AGENTS.md',
    './x',
    'dir//a',
    'a:b',
  ]) {
    await assert.rejects(
      writeWorkSnapshot(root, [{ path: file, bytes }]),
      /portable relative paths/,
      file,
    );
  }
  await assert.rejects(writeWorkSnapshot(root, [...data, ...data]));
  await assert.rejects(writeWorkSnapshot(root, Array(2049).fill(data[0])));
  assert.deepEqual(await readWorkSnapshot(root), data);
  const link = path.join(root, 'link');
  await symlink(path.dirname(root), link, 'junction');
  await assert.rejects(readWorkSnapshot(root));
  await assert.rejects(writeWorkSnapshot(root, []));
  await rm(link);
  assert.deepEqual(await readWorkSnapshot(root), data);
  await writeWorkSnapshot(root, []);
  assert.deepEqual(await readWorkSnapshot(root), []);
  assert.equal(await readFile(marker, 'utf8'), 'owner');
});

test("A host keeps each session's work apart and takes it back once, unless it changed there meanwhile", async (t) => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori hosted work ')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'Code');
  await mkdir(root);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const { scopeId } = await files.register(root, 'Code', 'team');
  const work = new HostedWork(files.dataDir, new WorkFolders(files));
  t.after(() => work.dispose());
  const session = randomUUID();
  const folder = path.join(root, 'contents', 'work', '.irori-sessions', session);

  const opened = await work.open(scopeId, session);
  assert.deepEqual(opened.files, []);
  assert.equal(opened.path, path.join(folder, 'center'));
  // What is sent while the session works stands beside its work, each under a name of its own.
  const sent = await work.send(scopeId, session, 'input.bin', bytes);
  assert.equal(sent, path.join(folder, 'incoming', 'input.bin'));
  assert.equal(
    await work.send(scopeId, session, 'input.bin', bytes),
    path.join(folder, 'incoming', 'input 2.bin'),
  );
  await work.close(scopeId, opened.token, data, true);
  assert.deepEqual(new Uint8Array(await readFile(sent)), bytes);
  await assert.rejects(work.close(scopeId, opened.token, []), /lease/, 'a lease already used');

  const other = await work.open(scopeId, randomUUID());
  assert.deepEqual(other.files, [], "another session's work");
  await work.close(scopeId, other.token);

  const reopened = await work.open(scopeId, session);
  assert.deepEqual(reopened.files, data);
  assert.equal(reopened.protected, true);
  const unsafe = [{ path: '../escaped', bytes }];
  await assert.rejects(work.close(scopeId, reopened.token, unsafe), /portable relative paths/);

  // Opened again after a lost connection: what the device before it still sends is too late.
  const lost = await work.open(scopeId, session);
  const again = await work.open(scopeId, session);
  await assert.rejects(work.close(scopeId, lost.token, []), /lease/, 'a lease that was replaced');
  assert.deepEqual(again.files, data);
  await work.close(scopeId, again.token, undefined, false);

  const last = await work.open(scopeId, session);
  assert.deepEqual(last.files, data);
  assert.equal(last.protected, false);
  const meanwhile = path.join(last.path, 'concurrent.txt');
  await writeFile(meanwhile, 'from a different process');
  await assert.rejects(work.close(scopeId, last.token, []), /changed on the SSH host/);
  assert.equal(await readFile(meanwhile, 'utf8'), 'from a different process');
  assert.equal((await work.open(scopeId, session)).files.length, 2);
});
