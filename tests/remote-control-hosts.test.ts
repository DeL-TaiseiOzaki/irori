// What a paired phone reaches of a vault on an SSH host (ADR 110): the agents there, through the
// connection the window uses. Stand-ins take the place of both sides, so nothing is started; the
// same operations on a real vault host are in tests/remote-hosts-agents.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { AgentService } from '../src/agents/service';
import { setLanguage } from '../src/domain/i18n';
import type { StartRun } from '../src/domain/types';
import { remoteControlAgents } from '../src/host/remote-control-agents';
import { RemoteHosts } from '../src/host/remote-hosts';
import type { LoginSession } from '../src/host/ssh-askpass';

setLanguage('en');

const farVault = 'far vault';
const nearVault = 'near vault';

type Call = [name: string, ...args: unknown[]];

/** This computer's agents and the SSH hosts, each keeping what it was asked. */
function sides(own: Partial<RemoteHosts> = {}) {
  const here: Call[] = [];
  const there: Call[] = [];
  const recording = <T extends object>(calls: Call[], known: Partial<T>) =>
    new Proxy(known as T, {
      get: (target, name) =>
        Reflect.get(target, name) ??
        (async (...args: unknown[]) => {
          calls.push([String(name), ...args]);
          return `${String(name)} answered`;
        }),
    });
  return {
    here,
    there,
    agents: recording<AgentService>(here, {}),
    remote: recording<RemoteHosts>(there, {
      has: ((scopeId: unknown) => scopeId === farVault) as RemoteHosts['has'],
      asks: ((id: unknown) => id === `asked in ${farVault}`) as RemoteHosts['asks'],
      where: () => ({ name: 'box', destination: 'box', root: '/far' }),
      connected: () => false,
      ...own,
    }),
  };
}

const run = (scopeId: string): StartRun => ({
  scopeId,
  agent: 'codex',
  conversationId: 'talk',
  access: 'default',
  prompt: 'Go on',
});

test('what a phone does in a vault goes to the agents where the vault is, and only there', async () => {
  const canStart = () => {};
  /** Each operation, and what this computer's agents and the vault's SSH host are asked for it. */
  const operations: {
    name: string;
    act(agents: ReturnType<typeof remoteControlAgents>, scopeId: string): unknown;
    here: Call;
    there: Call;
  }[] = [
    {
      name: 'list',
      act: (agents, scopeId) => agents.conversations(scopeId, 'lab'),
      here: ['conversationList', nearVault, 'lab'],
      there: ['agent', 'agentConversations', [farVault]],
    },
    {
      name: 'read',
      act: (agents, scopeId) => agents.conversation(scopeId, 'codex', 'talk', 'lab'),
      here: ['conversation', nearVault, 'codex', 'talk', 'lab'],
      there: ['agent', 'agentConversation', [farVault, 'codex', 'talk']],
    },
    {
      name: 'create',
      act: (agents, scopeId) => agents.createConversation(scopeId, 'codex', 'lab'),
      here: ['createConversation', nearVault, 'codex', 'lab'],
      there: ['agent', 'createConversation', [farVault, 'codex']],
    },
    {
      name: 'start',
      act: (agents, scopeId) => agents.start(run(scopeId)),
      here: ['startAccepted', run(nearVault)],
      there: ['agent', 'start', [run(farVault)]],
    },
    {
      name: 'queue',
      act: (agents, scopeId) => agents.queue(run(scopeId)),
      here: ['queueMessage', run(nearVault)],
      there: ['agent', 'queueAgentMessage', [run(farVault)]],
    },
    {
      name: 'send the queue on',
      act: (agents, scopeId) => agents.startNextQueued(scopeId, 'talk', 'lab'),
      here: ['startNextQueued', nearVault, 'talk', canStart, 'lab'],
      there: ['agent', 'startNextQueued', [farVault, 'talk']],
    },
    {
      name: 'answer',
      act: (agents, scopeId) => agents.respond(`asked in ${scopeId}`, true, { q: 'yes' }),
      here: ['respond', `asked in ${nearVault}`, true, { q: 'yes' }],
      there: ['respond', `asked in ${farVault}`, true, { q: 'yes' }],
    },
    {
      name: 'stop',
      act: (agents, scopeId) => agents.cancel(scopeId, 'talk'),
      here: ['cancel', nearVault, 'talk'],
      there: ['agent', 'cancel', [farVault, 'talk']],
    },
  ];
  for (const { name, act, ...asked } of operations) {
    const far = sides();
    await act(remoteControlAgents(far.agents, far.remote, canStart), farVault);
    assert.deepEqual(far.there, [asked.there], `${name} in a vault on an SSH host`);
    assert.deepEqual(far.here, [], `${name} in a vault on an SSH host`);
    const near = sides();
    await act(remoteControlAgents(near.agents, near.remote, canStart), nearVault);
    assert.deepEqual(near.here, [asked.here], `${name} in a vault of this computer`);
    assert.deepEqual(near.there, [], `${name} in a vault of this computer`);
  }
});

test("a phone's start waits for this computer's files, and not for them on an SSH host", async () => {
  const { agents, remote, here, there } = sides();
  const phone = remoteControlAgents(agents, remote, () => {
    throw Error('A Git operation is in progress.');
  });
  await assert.rejects(async () => phone.start(run(nearVault)), /Git operation/);
  assert.deepEqual(here, []);
  await phone.start(run(farVault));
  assert.equal(there.length, 1);
});

test('a phone is told that a host cannot be reached, and to try again when connecting takes long', async () => {
  const reached: string[] = [];
  const reach = (answer: () => Promise<void>, connected = false, wait?: number) => {
    const { agents, remote } = sides({
      connected: () => connected,
      reach: (scopeId) => {
        reached.push(scopeId);
        return answer();
      },
    });
    return remoteControlAgents(agents, remote, () => {}, wait);
  };
  const refuses = async () => {
    throw Error('Permission denied.');
  };
  // Nothing is connected for a vault of this computer, nor for a host that is connected.
  await reach(refuses).reach(nearVault);
  await reach(refuses, true).reach(farVault);
  assert.deepEqual(reached, []);

  await reach(async () => {}).reach(farVault);
  assert.deepEqual(reached, [farVault]);

  await assert.rejects(reach(refuses).reach(farVault), {
    message:
      'The SSH host "box" could not be reached. If it asks for a password or a code, ' +
      'connect to it in irori on the computer.\nPermission denied.',
  });

  let fail!: (error: Error) => void;
  const slow = new Promise<void>((_, reject) => (fail = reject));
  await assert.rejects(reach(() => slow, false, 1).reach(farVault), {
    message: 'Connecting to the SSH host "box". Try again in a moment.',
  });
  // The connection goes on after that, and its failure then is nobody's to handle.
  fail(Error('Refused at last.'));
  await new Promise((resolve) => setImmediate(resolve));
});

test("a login for a phone asks nothing at the computer, where the person's own may", async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori phone login '));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const hostId = randomUUID();
  const scopeId = randomUUID();
  await writeFile(
    path.join(dataDir, 'remote-hosts.json'),
    JSON.stringify([
      {
        id: hostId,
        name: 'box',
        destination: 'box',
        vaults: [{ schemaVersion: 1, scopeId, name: 'Code', root: '/far/code', contents: [] }],
      },
    ]),
  );
  /** An `ssh` that ends at once, as when the host refuses. */
  const refused = () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => true,
    });
    setImmediate(() => child.emit('close', 255));
    return child as unknown as ChildProcess;
  };
  const session: LoginSession = {
    env: {},
    asking: () => false,
    cancelled: () => false,
    onCancel: () => {},
    settle: () => {},
  };
  const logins: (LoginSession | undefined)[] = [];
  const remote = new RemoteHosts({
    dataDir,
    launcher: (_host, given) => {
      logins.push(given);
      return { run: refused };
    },
    logins: { session: () => session },
    payload: {
      bundle: async () => ({ version: 'test', bytes: Buffer.alloc(0) }),
      nodeVersion: 'test',
      node: async () => assert.fail('nothing is installed on a host that refuses'),
    },
    language: () => 'en',
    sandboxDays: async () => ({ device: 'here', days: 7 }),
    localScopes: () => [],
    emit: () => {},
    ask: async () => assert.fail('nobody is asked'),
  });
  await remote.init();
  t.after(() => remote.close());
  await assert.rejects(remote.reach(scopeId), /Could not connect over SSH/);
  assert.deepEqual(logins, [undefined]);
  await assert.rejects(remote.connect(hostId), /Could not connect over SSH/);
  assert.equal(logins[1], session);
});
