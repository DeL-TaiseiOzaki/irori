import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readWorkSnapshot, writeWorkSnapshot } from '../src/agents/work-snapshot';
import { farHost, hub, posixOnly } from './fixtures/remote-hosts';

const bytes = new Uint8Array([0, 2, 255, 13]);
const data = [{ path: 'notes/調査.bin', bytes }];

test('Work snapshots keep the ownership marker, reject unsafe paths and roll back incomplete copies', async (t) => {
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
    await assert.rejects(writeWorkSnapshot(root, [{ path: file, bytes }]));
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

test(
  'An SSH center mirrors a single session and receives files without losing them on sync',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host } = await hub(t, far);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const id = vault.scopeId;
    const session = randomUUID();
    const opened = await remote.openWork(id, session);
    assert.deepEqual(opened.files, []);
    assert.equal(
      opened.path,
      path.join(far.code, 'contents', 'work', '.irori-sessions', session, 'center'),
    );
    const sent = await remote.send(id, 'input.bin', bytes, session);
    assert.equal(sent, `contents/work/.irori-sessions/${session}/incoming/input.bin`);
    assert.equal(
      await remote.send(id, 'input.bin', bytes, session),
      sent.replace('input.bin', 'input 2.bin'),
    );
    await remote.closeWork(id, opened.token, data, true);
    assert.deepEqual(new Uint8Array(await readFile(path.join(far.code, sent))), bytes);
    await assert.rejects(remote.closeWork(id, opened.token, []));
    const other = await remote.openWork(id, randomUUID());
    assert.deepEqual(other.files, []);
    await remote.closeWork(id, other.token);
    const reopened = await remote.openWork(id, session);
    assert.deepEqual(reopened.files, data);
    assert.equal(reopened.protected, true);
    await assert.rejects(remote.closeWork(id, reopened.token, [{ path: '../escaped', bytes }]));
    const again = await remote.openWork(id, session);
    assert.deepEqual(again.files, data);
    await remote.closeWork(id, again.token, [], false);
    const empty = await remote.openWork(id, session);
    assert.deepEqual(empty.files, []);
    await writeFile(path.join(empty.path, 'concurrent.txt'), 'from a different process');
    await assert.rejects(remote.closeWork(id, empty.token, data), /changed on the SSH host/);
    assert.equal(
      await readFile(path.join(empty.path, 'concurrent.txt'), 'utf8'),
      'from a different process',
    );
  },
);
