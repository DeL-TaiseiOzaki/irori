import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RemoteHosts } from '../src/host/remote-hosts';

test('an SSH host whose vaults are still listed is not removed, and one without vaults is', async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori remote list '));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const vault = {
    schemaVersion: 1,
    scopeId: '00000000-0000-4000-8000-0000000000a1',
    name: 'Notes',
    root: '/home/you/notes',
    contents: [],
  };
  const lab = { id: '00000000-0000-4000-8000-0000000000f1', name: 'lab', destination: 'lab' };
  const gpu = { id: '00000000-0000-4000-8000-0000000000f2', name: 'gpu', destination: 'gpu' };
  const file = path.join(dataDir, 'remote-hosts.json');
  await writeFile(
    file,
    JSON.stringify([
      { ...lab, vaults: [vault] },
      { ...gpu, vaults: [] },
    ]),
  );
  const never = () => assert.fail('the list needs no connection');
  const remote = new RemoteHosts({
    dataDir,
    launcher: never,
    payload: { bundle: never, nodeVersion: 'test', node: never },
    language: () => 'en',
    localScopes: () => [],
    emit: () => {},
    ask: never,
  });
  t.after(() => remote.close());
  await remote.init();

  await assert.rejects(remote.removeHost(lab.id), /一覧から外してから/);
  await remote.removeHost(gpu.id);
  assert.deepEqual(
    remote.hosts().map((host) => [host.name, host.vaults]),
    [['lab', 1]],
  );
  assert.ok(remote.has(vault.scopeId));
  const kept = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(kept, [{ ...lab, vaults: [vault] }]);
});
