// What a paired phone reaches of a vault on an SSH host (ADR 110): the agents there, through the
// connection the window uses (tests/fixtures/remote-hosts.ts stands this machine in for the host).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentService } from '../src/agents/service';
import { remoteControlAgents } from '../src/host/remote-control-agents';
import { posixOnly, farHost, hub, until } from './fixtures/remote-hosts';

/** This computer's own agents, which nothing here may reach. */
const here = new Proxy({} as AgentService, {
  get: (_, name) => () => assert.fail(`${String(name)} was asked of this computer`),
});

test(
  "a phone starts, follows, queues in and stops a vault agent's conversation on its SSH host",
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, events } = await hub(t, far);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const agents = remoteControlAgents(here, remote, () =>
      assert.fail("a run there does not wait for this computer's files"),
    );
    const { scopeId } = vault;
    await agents.reach(scopeId);
    const id = await agents.createConversation(scopeId, 'antigravity');
    const run = { scopeId, agent: 'antigravity' as const, conversationId: id };
    const runId = await agents.start({ ...run, access: 'default', prompt: 'hold on' });
    const ended = (of: string) =>
      events.some(
        (event) =>
          event.type === 'agent' && event.event.runId === of && event.event.type === 'done',
      );
    await until(async () => (await agents.conversations(scopeId)).length === 1);
    await agents.queue({ ...run, access: 'default', prompt: 'run: echo from-the-queue' });
    const during = await agents.conversation(scopeId, 'antigravity', id);
    assert.equal(during.activeRunId, runId);
    assert.deepEqual(
      during.queued.map((item) => item.prompt),
      ['run: echo from-the-queue'],
    );
    await agents.cancel(scopeId, id);
    await until(() => ended(runId));
    const next = await agents.startNextQueued(scopeId, id);
    await until(() => ended(next!));
    const after = await agents.conversation(scopeId, 'antigravity', id);
    assert.ok(after.events.some((event) => event.text.includes('from-the-queue')));
  },
);

test(
  'a phone connects to a host that asks nothing, and is told of one that cannot be reached',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, dataDir } = await hub(t, far);
    const { scopeId } = await remote.register(host.id, far.code, 'Code', 'team');
    // As irori starts again: the host is known and not connected.
    const { RemoteHosts } = await import('../src/host/remote-hosts');
    const logins: string[] = [];
    const again = async () => {
      const later = new RemoteHosts({
        dataDir,
        launcher: (_, session) => {
          logins.push(session ? 'may ask' : 'asks nothing');
          return far.launcher;
        },
        logins: { session: () => ({ env: {}, close: () => {} }) as never },
        payload: far.payload,
        language: () => 'en',
        localScopes: () => [],
        emit: () => {},
        ask: async () => true,
      });
      await later.init();
      t.after(() => later.close());
      return later;
    };
    const up = await again();
    await remoteControlAgents(here, up, () => {}).reach(scopeId);
    assert.ok(up.connected(scopeId));

    far.network.down = true;
    const down = await again();
    await assert.rejects(remoteControlAgents(here, down, () => {}).reach(scopeId), /box/);
    // Nobody may be at the computer: no login of these could ask for a password there.
    assert.deepEqual([...new Set(logins)], ['asks nothing']);
    // One that takes long is not waited for past what a phone waits.
    far.network.down = false;
    const slow = await again();
    await assert.rejects(remoteControlAgents(here, slow, () => {}, 1).reach(scopeId), /box/);
    await until(() => slow.connected(scopeId));
  },
);
