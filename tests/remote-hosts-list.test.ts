import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RemoteHosts } from '../src/host/remote-hosts';
import type { AgentEvent } from '../src/domain/types';
import { until } from './fixtures/remote-hosts';
import { deviceWith, standIn, type StandIn } from './fixtures/ssh-hosts-stand-in';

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

test('a host whose destination or port is edited is reached there from then on, and one renamed stays as it is', async (t) => {
  const old = standIn('old');
  const moved = standIn('moved');
  const port = standIn('moved:2222');
  // The same vault, wherever its host is said to be.
  for (const host of [moved, port]) Object.assign(host.vault, old.vault);
  const { remote, id } = await deviceWith(t, [old], [moved, port]);
  const { scopeId } = old;
  const reads = () =>
    [old, moved, port].map(({ calls }) => calls.filter(([m]) => m === 'read').length);
  const open = () => [old, moved, port].map((host) => host.open());

  await remote.read(scopeId, 'a.md');
  assert.deepEqual(
    [reads(), open()],
    [
      [1, 0, 0],
      [1, 0, 0],
    ],
  );
  await remote.saveHost({ id: id(old), name: 'renamed', destination: 'old' });
  await remote.read(scopeId, 'a.md');
  assert.deepEqual([reads(), old.logins.length], [[2, 0, 0], 1]);

  await remote.saveHost({ id: id(old), name: 'renamed', destination: 'moved' });
  await remote.read(scopeId, 'a.md');
  assert.deepEqual(reads(), [2, 1, 0]);
  await remote.saveHost({ id: id(old), name: 'renamed', destination: 'moved', port: 2222 });
  await remote.read(scopeId, 'a.md');
  assert.deepEqual(reads(), [2, 1, 1]);
  // Nothing goes on over a connection to where it was.
  await until(() => open().join() === '0,0,1');
});

test('a vault its SSH host does not let go of stays on the list, and one the host no longer has goes off', async (t) => {
  const why = 'Do this after what is running on this SSH host finishes.';
  let gone = false;
  const host = standIn('box', {
    unregisterVault: () => {
      throw Error(gone ? 'The vault was not found.' : why);
    },
    spaces: () => (gone ? [] : [host.vault]),
  });
  const { remote, file } = await deviceWith(t, [host]);
  const { scopeId } = host;
  const kept = async () =>
    (JSON.parse(await readFile(file, 'utf8')) as { vaults: unknown[] }[])[0].vaults.length;

  await assert.rejects(remote.unregister(scopeId), { message: why });
  assert.deepEqual([remote.has(scopeId), await kept()], [true, 1]);
  // Another device of the person's took it off there.
  gone = true;
  await remote.unregister(scopeId);
  assert.deepEqual([remote.has(scopeId), await kept()], [false, 0]);
});

test('what a host says of a request or a conversation of another host changes where neither is answered', async (t) => {
  const owner = standIn('owner');
  const other = standIn('other');
  const { remote } = await deviceWith(t, [owner, other]);
  await Promise.all([owner, other].map(({ scopeId }) => remote.read(scopeId, 'a.md')));
  const conversationId = randomUUID();
  const requestId = randomUUID();
  const says = (host: StandIn, event: Partial<AgentEvent>) =>
    host.emit({
      type: 'agent',
      event: {
        scopeId: host.scopeId,
        conversationId,
        runId: randomUUID(),
        type: 'permission',
        text: '',
        ...event,
      } as AgentEvent,
    });
  says(owner, { requestId });
  await until(() => remote.asks(requestId));
  // The other host names both as its own, then says the request is over; its last word tells
  // that all of it has been heard.
  says(other, { requestId });
  says(other, { type: 'question', requestId });
  says(other, { type: 'status', resolved: requestId });
  const last = randomUUID();
  says(other, { conversationId: randomUUID(), requestId: last });
  await until(() => remote.asks(last));

  assert.ok(remote.asks(requestId));
  await remote.agent('renameConversation', [conversationId, 'Mine']);
  await remote.respond(requestId, false);
  assert.deepEqual(
    owner.calls.filter(([method]) => method !== 'spaces' && method !== 'read'),
    [
      ['renameConversation', conversationId, 'Mine'],
      ['respond', requestId, false],
    ],
  );
  assert.deepEqual(
    other.calls.filter(([method]) => method !== 'spaces' && method !== 'read'),
    [],
  );
});
