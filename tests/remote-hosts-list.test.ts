import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RemoteHosts } from '../src/host/remote-hosts';
import type { Conversation } from '../src/domain/conversation';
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
    sandboxDays: async () => ({ device: 'here', days: 7 }),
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

test('two SSH hosts do not have one name, and a host keeps its own', async (t) => {
  const lab = standIn('lab');
  const gpu = standIn('gpu');
  const { remote, id, file } = await deviceWith(t, [lab, gpu]);
  const listed = () => remote.hosts().map(({ name, destination }) => [name, destination]);
  const kept = await readFile(file, 'utf8');
  for (const [says, input] of [
    ['a new host', { name: 'lab', destination: 'elsewhere' }],
    ['a new host, with a space after its name', { name: 'lab ', destination: 'elsewhere' }],
    ['another one renamed', { id: id(gpu), name: 'lab', destination: 'gpu' }],
  ] as const)
    await assert.rejects(remote.saveHost(input), /同じ名前の SSH ホストがあります/, says);
  assert.deepEqual(listed(), [
    ['lab', 'lab'],
    ['gpu', 'gpu'],
  ]);
  assert.equal(await readFile(file, 'utf8'), kept);
  // Its own name is not another's, and a name given up is free.
  await remote.saveHost({ id: id(lab), name: 'lab', destination: 'lab2' });
  await remote.saveHost({ id: id(lab), name: 'old lab', destination: 'lab2' });
  await remote.saveHost({ id: id(gpu), name: 'lab', destination: 'gpu' });
  assert.deepEqual(listed(), [
    ['old lab', 'lab2'],
    ['lab', 'gpu'],
  ]);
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

test('a vault stays on the list while another version of irori runs an agent on its SSH host, and goes off one that is not reached', async (t) => {
  // With and without a sign-in that asked the person, which is not asked again by itself.
  for (const asks of [false, true]) {
    const host = standIn('box');
    const gone = new AbortController();
    const device = await deviceWith(t, [host], [], {
      session: (ask) => {
        if (asks) void ask({ text: 'Code:', hint: '' }, gone.signal);
        return undefined;
      },
    });
    const { remote } = device;
    const { scopeId } = host;
    host.found.login = 'busy';
    await assert.rejects(
      remote.unregister(scopeId),
      /この SSH ホストでの実行が終わってから外してください。/,
      `asks: ${asks}`,
    );
    assert.ok(remote.has(scopeId));
    // The run has ended: the person asks again, and the host lets it go.
    host.found.login = 'attached';
    await remote.unregister(scopeId);
    assert.equal(remote.has(scopeId), false);
    assert.equal(host.calls.filter(([method]) => method === 'unregisterVault').length, 1);
    gone.abort();
  }
  const away = standIn('away');
  away.found.login = 'none';
  const { remote } = await deviceWith(t, [away]);
  await remote.unregister(away.scopeId);
  assert.equal(remote.has(away.scopeId), false);
});

test('what a host says of a request or a conversation of another host is not shown and changes where neither is answered', async (t) => {
  const owner = standIn('owner');
  const other = standIn('other');
  const { remote, events } = await deviceWith(t, [owner, other]);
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
  says(owner, { requestId, text: 'Delete a.md' });
  await until(() => remote.asks(requestId));
  // The other host names both as its own, then says the request is over; its last word tells
  // that all of it has been heard.
  says(other, { requestId, text: 'Read a.md' });
  says(other, { type: 'question', requestId });
  says(other, { type: 'status', resolved: requestId });
  const last = randomUUID();
  says(other, { conversationId: randomUUID(), requestId: last });
  await until(() => remote.asks(last));

  // The person is shown the request as its own host sent it, and nothing takes it back.
  assert.deepEqual(
    events.flatMap((event) =>
      event.type === 'agent' && [event.event.requestId, event.event.resolved].includes(requestId)
        ? [event.event.text]
        : [],
    ),
    ['Delete a.md'],
  );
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

// A request of a run on `owner` waits for the person. `other` names the same request id.
for (const { says, way } of [
  { says: 'a run handed to it', way: 'hand-off' },
  { says: 'a conversation it is asked for', way: 'conversation' },
] as const)
  test(`a request another host names in ${says} is not shown, and its answer goes to the host whose run asked it`, async (t) => {
    const requestId = randomUUID();
    const runId = randomUUID();
    const request = { runId, type: 'permission', text: 'Read a.md', requestId } as AgentEvent;
    const own = { ...request, requestId: randomUUID() };
    const said = { runId, type: 'text', text: 'Reading.' } as AgentEvent;
    const owner = standIn('owner');
    const other = standIn('other', {
      handOff: () => ({ runId }),
      awaitHandOff: () => new Promise(() => {}),
      agentConversation: (_scopeId, _agent, id) => ({
        id,
        events: [request, said],
        requests: [request, own],
      }),
    });
    const { remote } = await deviceWith(t, [owner, other]);
    await Promise.all([owner, other].map(({ scopeId }) => remote.read(scopeId, 'a.md')));
    owner.emit({
      type: 'agent',
      event: { ...request, runId: randomUUID(), scopeId: owner.scopeId },
    });
    await until(() => remote.asks(requestId));
    if (way === 'hand-off') {
      const heard: AgentEvent[] = [];
      await remote.handOff(
        { scopeId: other.scopeId, agent: 'codex', access: 'default', task: 'Look.' },
        undefined,
        (event) => heard.push(event),
      );
      // It also says the request is over, which is not its to say. What is its own is heard.
      other.emit({ type: 'agent', event: request });
      other.emit({
        type: 'agent',
        event: { runId, type: 'status', text: '', resolved: requestId },
      });
      other.emit({ type: 'agent', event: said });
      other.emit({ type: 'agent', event: own });
      await until(() => heard.some((event) => event.requestId === own.requestId));
      assert.deepEqual(heard, [said, own]);
    } else {
      const shown = await remote.agent<Conversation>('agentConversation', [
        other.scopeId,
        'codex',
        randomUUID(),
      ]);
      assert.deepEqual([shown.events, shown.requests], [[said], [own]]);
    }
    await remote.respond(requestId, true);
    const answered = [owner, other].map(
      ({ calls }) => calls.filter(([method]) => method === 'respond').length,
    );
    assert.deepEqual(answered, [1, 0]);
  });

test('a conversation stays its host’s though another lists its id, and goes with its vault and what it asks to another host', async (t) => {
  const id = randomUUID();
  const owner = standIn('owner', {
    agentConversations: () => [{ id }],
    agentConversation: () => conversation(),
  });
  const request = { runId: randomUUID(), type: 'permission', text: '', requestId: randomUUID() };
  const conversation = () => ({ id, events: [], requests: [request] });
  const other = standIn('other', {
    agentConversations: () => [{ id }],
    agentConversation: conversation,
    registerVault: () => owner.vault,
  });
  const device = await deviceWith(t, [owner, other]);
  const { remote } = device;
  const asked = (method: string) =>
    [owner, other].map(({ calls }) => calls.filter(([name]) => name === method).length);
  for (const { scopeId } of [owner, other]) await remote.agent('agentConversations', [scopeId]);
  await remote.agent('agentConversation', [owner.scopeId, 'codex', id]);
  await remote.agent('renameConversation', [id, 'Mine']);
  assert.deepEqual(asked('renameConversation'), [1, 0]);

  // The same folder, served by another host from then on.
  await remote.unregister(owner.scopeId);
  await remote.register(device.id(other), owner.vault.root, 'Moved');
  const there = await remote.agent<Conversation>('agentConversation', [owner.scopeId, 'codex', id]);
  assert.deepEqual(there.requests, [request]);
  await remote.respond(request.requestId, true);
  assert.deepEqual(asked('respond'), [0, 1]);
  await remote.agent('deleteConversation', [id]);
  assert.deepEqual(asked('deleteConversation'), [0, 1]);
});

test('what a host says of a vault on another host is not heard', async (t) => {
  const owner = standIn('owner');
  const other = standIn('other');
  const { remote, events } = await deviceWith(t, [owner, other]);
  await Promise.all([owner, other].map(({ scopeId }) => remote.read(scopeId, 'a.md')));
  const says = (scopeId: string, requestId: string) => {
    other.emit({ type: 'files', scopeId });
    other.emit({
      type: 'agent',
      event: { scopeId, runId: randomUUID(), type: 'permission', text: '', requestId },
    });
  };
  const foreign = randomUUID();
  says(owner.scopeId, foreign);
  // Its own vault's are, which tells that all of it has arrived.
  const own = randomUUID();
  says(other.scopeId, own);
  await until(() => remote.asks(own));
  assert.equal(remote.asks(foreign), false);
  assert.deepEqual(
    events.flatMap((event) =>
      event.type === 'files'
        ? [event.scopeId]
        : event.type === 'agent'
          ? [event.event.scopeId]
          : [],
    ),
    [other.scopeId, other.scopeId],
  );
});
