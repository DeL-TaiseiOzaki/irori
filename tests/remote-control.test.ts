import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RemoteControlService, type RemoteControlHost } from '../src/host/remote-control';
import {
  deriveKey,
  fromBase64Url,
  open,
  randomBytes,
  randomId,
  readPairingFragment,
  remoteLabels,
  seal,
  toBase64Url,
} from '../src/domain/remote-envelope';
import { remoteAddressKind, type RemoteEvent } from '../src/domain/remote-control';
import { pairDevice, RemoteCallError, RemoteClient } from '../src/remote-control/protocol';
import { replyParts } from '../src/remote-control/rich-text';
import type { Conversation, ConversationSummary } from '../src/domain/conversation';
import type { AgentEvent, StartRun } from '../src/domain/types';
import { setLanguage } from '../src/domain/i18n';

setLanguage('en');

const work = path.resolve(
  process.env.IRORI_REMOTE_TEST_ROOT ?? 'contents/work/remote-control-tests',
);

async function freePort() {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const summary = (id: string, extra: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id,
  agent: 'codex',
  model: 'gpt-fixture',
  effort: 'high',
  title: 'A conversation',
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
  linkedNote: null,
  pinned: false,
  archived: false,
  running: false,
  queued: 0,
  ...extra,
});

async function fixture(t: TestContext, overrides: Partial<RemoteControlHost> = {}) {
  await mkdir(work, { recursive: true });
  const root = await mkdtemp(path.join(work, 'case-'));
  const assets = path.join(root, 'assets');
  await mkdir(assets);
  await writeFile(path.join(assets, 'index.html'), '<!doctype html><title>fixture</title>');
  await writeFile(path.join(assets, 'app.js'), 'console.log(1)');
  const vault = randomUUID(),
    sshVault = randomUUID(),
    conversationId = randomUUID();
  const calls = {
    start: [] as StartRun[],
    queue: [] as StartRun[],
    next: [] as string[],
    respond: [] as unknown[],
    cancel: [] as string[],
    created: [] as string[],
  };
  const state = {
    running: false,
    queued: [] as Conversation['queued'],
    access: 'full-access' as Conversation['access'],
  };
  const host: RemoteControlHost = {
    desktop: () => ({ name: 'Desk fixture', version: '0.0.0', language: 'en' }),
    agents: async () => [
      { id: 'codex', version: '1', available: true, detail: '' },
      { id: 'claude', version: '', available: false, detail: '' },
    ],
    vaults: async () => [{ scopeId: vault, name: 'Fixture vault', workspaces: ['Lab'] }],
    isLocalVault: (scopeId) => scopeId === vault,
    conversations: async (scopeId) =>
      scopeId === vault ? [summary(conversationId, { running: state.running })] : [],
    conversation: async (_scopeId, _agent, id) => ({
      id,
      summary: summary(id, { running: state.running }),
      events: Array.from({ length: 320 }, (_, n) => ({
        id: `e${n}`,
        runId: 'r',
        type: 'tool' as const,
        text: `tool ${n}`,
        details: 'x'.repeat(5000),
      })),
      queued: state.queued,
      pending: 0,
      earlier: 7,
      damaged: 0,
      ...(state.running && { activeRunId: randomUUID() }),
      session: { state: 'saved' },
      access: state.access,
    }),
    createConversation: (_scopeId, agent) => {
      const id = randomUUID();
      calls.created.push(`${agent}:${id}`);
      return id;
    },
    modelFor: async () => ({ model: 'fixed-model' }),
    start: async (input) => {
      calls.start.push(input);
      return randomUUID();
    },
    queue: async (input) => {
      calls.queue.push(input);
      return [];
    },
    startNextQueued: async (_scopeId, id) => {
      calls.next.push(id);
      return null;
    },
    respond: async (...args) => {
      calls.respond.push(args);
    },
    cancel: async (_scopeId, id) => {
      calls.cancel.push(id);
    },
    ...overrides,
  };
  const changes = { count: 0 };
  let now = Date.parse('2026-12-17T10:00:00.000Z');
  const options = {
    assets,
    addresses: () => [
      { address: '127.0.0.1', family: 4 as const, interface: 'lo', kind: 'loopback' as const },
    ],
    now: () => now,
    onChange: () => changes.count++,
  };
  const data = path.join(root, 'device');
  const service = new RemoteControlService(data, host, options);
  await service.init();
  t.after(async () => {
    await service.close();
    await rm(root, { recursive: true, force: true });
  });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  return {
    root,
    data,
    service,
    host,
    options,
    calls,
    state,
    changes,
    vault,
    sshVault,
    conversationId,
    port,
    base,
    clock: {
      set: (value: number) => {
        now = value;
      },
      get: () => now,
    },
    async enable() {
      return service.configure({ enabled: true, address: '127.0.0.1', port });
    },
    async paired(name = 'Phone fixture') {
      const { url } = service.pair();
      const pairing = readPairingFragment(new URL(url).hash)!;
      const credential = await pairDevice(base, pairing, name);
      return new RemoteClient(base, credential, { now: () => now });
    },
  };
}

test("the phone shows a reply's code blocks without blank lines around them", () => {
  assert.deepEqual(replyParts('text\n\n```sh\nls -la\n```\n\nmore text'), [
    { code: false, text: 'text' },
    { code: true, text: 'ls -la' },
    { code: false, text: 'more text' },
  ]);
  // A reply that starts or ends with a fence has no empty paragraph.
  assert.deepEqual(replyParts('```\na\n```\n'), [{ code: true, text: 'a' }]);
  assert.deepEqual(replyParts('\n```js\nx\n\n```\n\n\n```\ny\n```'), [
    { code: true, text: 'x\n' },
    { code: true, text: 'y' },
  ]);
  // Lines inside a paragraph, and its indentation, are kept.
  assert.deepEqual(replyParts('  one\n\ntwo\n'), [{ code: false, text: '  one\n\ntwo' }]);
});

test('seals bind their key and their label, and base64url round-trips every length', () => {
  const key = randomBytes(32);
  const sealed = seal(key, 'こんにちは', 'label a');
  assert.equal(open(key, sealed, 'label a'), 'こんにちは');
  assert.equal(open(key, sealed, 'label b'), undefined);
  assert.equal(open(randomBytes(32), sealed, 'label a'), undefined);
  const bytes = fromBase64Url(sealed)!;
  bytes[30] ^= 1;
  assert.equal(open(key, toBase64Url(bytes), 'label a'), undefined);
  for (let length = 0; length < 40; length++) {
    const value = randomBytes(length);
    assert.deepEqual(fromBase64Url(toBase64Url(value)), value);
  }
  assert.equal(fromBase64Url('a'), undefined);
  assert.equal(fromBase64Url('ab!c'), undefined);
  // Non-zero leftover bits would give one text two meanings.
  assert.equal(fromBase64Url('AB'), undefined);
  assert.notDeepEqual(deriveKey(key, 'call'), deriveKey(key, 'answer'));
  assert.match(randomId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(remoteAddressKind('192.168.1.4', 4), 'private');
  assert.equal(remoteAddressKind('100.101.2.3', 4), 'tailscale');
  assert.equal(remoteAddressKind('8.8.8.8', 4), 'other');
  assert.equal(remoteAddressKind('fd7a:115c:a1e0::1', 6), 'tailscale');
});

test('remote control is off until turned on, then serves its page with a strict policy', async (t) => {
  const lab = await fixture(t);
  assert.equal(lab.service.status().state, 'off');
  await assert.rejects(fetch(lab.base), /fetch failed/);
  assert.throws(() => lab.service.pair(), /Turn remote control on first/);
  const status = await lab.enable();
  assert.equal(status.state, 'listening');
  assert.equal(status.url, lab.base);
  const page = await fetch(`${lab.base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy')!, /script-src 'self'/);
  assert.match(page.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
  assert.equal((await fetch(`${lab.base}/app.js`)).status, 200);
  assert.equal((await fetch(`${lab.base}/state.json`)).status, 404);
  assert.equal((await fetch(`${lab.base}/../device/remote-control/state.json`)).status, 404);
  // The settings are kept private to the user.
  const saved = path.join(lab.data, 'remote-control', 'state.json');
  if (process.platform !== 'win32') assert.equal((await stat(saved)).mode & 0o077, 0);
  const off = await lab.service.configure({ enabled: false });
  assert.equal(off.state, 'off');
  await assert.rejects(fetch(lab.base), /fetch failed/);
  await assert.rejects(
    lab.service.configure({ enabled: true, address: '10.9.8.7' }),
    /does not belong to this device/,
  );
});

test('a pairing code pairs one device once and is refused after too many wrong tries', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const { url, expiresAt } = lab.service.pair();
  assert.ok(Date.parse(expiresAt) - lab.clock.get() === 5 * 60_000);
  const pairing = readPairingFragment(new URL(url).hash)!;
  assert.ok(pairing, 'the secret travels in the fragment, never to the server');
  assert.equal(new URL(url).pathname, '/');
  const credential = await pairDevice(lab.base, pairing, 'My phone');
  assert.equal(credential.desktop, 'Desk fixture');
  const status = lab.service.status();
  assert.deepEqual(
    status.devices.map((device) => device.name),
    ['My phone'],
  );
  assert.equal(status.pairing, undefined);
  // The key itself never reaches the window's status.
  assert.doesNotMatch(JSON.stringify(status), new RegExp(credential.key));
  await assert.rejects(pairDevice(lab.base, pairing, 'Second phone'), (error: RemoteCallError) => {
    assert.equal(error.code, 'PAIRING_EXPIRED');
    return true;
  });
  // A wrong secret five times ends the code.
  const next = readPairingFragment(new URL(lab.service.pair().url).hash)!;
  for (let attempt = 0; attempt < 5; attempt++)
    await assert.rejects(
      pairDevice(lab.base, { ...next, secret: randomBytes(32) }, 'Intruder'),
      (error: RemoteCallError) => error.code === 'UNAUTHORIZED',
    );
  await assert.rejects(
    pairDevice(lab.base, next, 'Too late'),
    (error: RemoteCallError) => error.code === 'PAIRING_EXPIRED',
  );
  // An expired code is refused.
  const late = readPairingFragment(new URL(lab.service.pair().url).hash)!;
  lab.clock.set(lab.clock.get() + 5 * 60_000 + 1);
  await assert.rejects(
    pairDevice(lab.base, late, 'Late'),
    (error: RemoteCallError) => error.code === 'PAIRING_EXPIRED',
  );
});

test('calls are sealed, bound to their device and answered once', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const hello = await client.call('hello', {});
  assert.equal(hello.desktop.name, 'Desk fixture');
  assert.deepEqual(
    hello.vaults.map((vault) => vault.name),
    ['Fixture vault'],
  );
  assert.deepEqual(
    hello.agents.map((agent) => [agent.id, agent.available]),
    [
      ['codex', true],
      ['claude', false],
    ],
  );
  // The same call sent again gets the same sealed reply and starts nothing more.
  const call = client.sealCall('send', {
    scopeId: lab.vault,
    agent: 'codex',
    prompt: 'Start from the phone',
  });
  const first = await client.send<'send'>(call);
  const again = await client.send<'send'>(call);
  assert.deepEqual(first, again);
  assert.equal(lab.calls.start.length, 1);
  // A new conversation starts in the standard access with the vault's model.
  assert.deepEqual(
    { ...lab.calls.start[0], conversationId: undefined },
    {
      scopeId: lab.vault,
      agent: 'codex',
      conversationId: undefined,
      access: 'default',
      model: 'fixed-model',
      prompt: 'Start from the phone',
    },
  );
  // Wire-level refusals: an unknown device, a changed body, another site.
  const post = (headers: Record<string, string>, body: string) =>
    fetch(`${lab.base}/v1/call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });
  const sealed = client.sealCall('hello', {});
  assert.equal((await post({ 'x-irori-device': randomUUID() }, sealed.body)).status, 401);
  const changed = JSON.parse(sealed.body) as { sealed: string };
  const bytes = fromBase64Url(changed.sealed)!;
  bytes[40] ^= 1;
  assert.equal(
    (
      await post(
        { 'x-irori-device': client.credential.deviceId },
        JSON.stringify({ ...changed, sealed: toBase64Url(bytes) }),
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await post(
        { 'x-irori-device': client.credential.deviceId, origin: 'http://evil.example' },
        sealed.body,
      )
    ).status,
    403,
  );
  // An operation outside the list, and a clock far off.
  await assert.rejects(
    client.send(client.sealCall('deleteConversation', {})),
    (error: RemoteCallError) => error.code === 'UNSUPPORTED_OPERATION',
  );
  const skewed = new RemoteClient(lab.base, client.credential, {
    now: () => lab.clock.get() - 6 * 60_000,
  });
  await assert.rejects(
    skewed.call('hello', {}),
    (error: RemoteCallError) => error.code === 'CLOCK',
  );
  // A vault not on this device is out of reach.
  await assert.rejects(
    client.call('conversations', { scopeId: lab.sshVault }),
    (error: RemoteCallError) => error.code === 'NOT_FOUND',
  );
});

test('a conversation keeps its own run settings and queues behind its run', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const view = await client.call('conversation', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
  });
  assert.equal(view.events.length, 300);
  assert.equal(view.earlier, 27);
  assert.equal(view.events[0].details!.length, 2000);
  await client.call('send', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    prompt: 'Go on',
  });
  assert.deepEqual(lab.calls.start.at(-1), {
    scopeId: lab.vault,
    agent: 'codex',
    conversationId: lab.conversationId,
    access: 'full-access',
    model: 'gpt-fixture',
    effort: 'high',
    prompt: 'Go on',
  });
  lab.state.running = true;
  const queued = await client.call('send', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    prompt: 'After that',
  });
  assert.equal(queued.queued, true);
  assert.equal(lab.calls.queue.length, 1);
  assert.equal(lab.calls.next.length, 0);
  // The run's end sends the queue on, as the window does after a completed run.
  lab.service.onAgentEvent({
    runId: randomUUID(),
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    type: 'done',
    text: '',
    outcome: 'completed',
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(lab.calls.next, [lab.conversationId]);
  // A queue a stop left goes on with the next send.
  lab.state.running = false;
  lab.state.queued = [{ id: randomUUID(), prompt: 'left', queuedAt: '2026-12-17T00:00:00.000Z' }];
  await client.call('send', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    prompt: 'Resume',
  });
  assert.equal(lab.calls.queue.length, 2);
  assert.deepEqual(lab.calls.next, [lab.conversationId, lab.conversationId]);
  await client.call('cancel', { scopeId: lab.vault, conversationId: lab.conversationId });
  assert.deepEqual(lab.calls.cancel, [lab.conversationId]);
  await assert.rejects(
    client.call('send', { scopeId: lab.vault, prompt: 'No CLI' }),
    (error: RemoteCallError) => error.code === 'INVALID_REQUEST',
  );
  await assert.rejects(
    client.call('send', { scopeId: lab.vault, agent: 'claude', prompt: 'Missing CLI' }),
    (error: RemoteCallError) => error.code === 'UNAVAILABLE',
  );
});

test('requests are answered only while they wait, and events reach paired streams', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const received: RemoteEvent[] = [];
  const abort = new AbortController();
  const following = client.events((event) => received.push(event), abort.signal).catch(() => {});
  const until = async (check: () => boolean) => {
    for (let n = 0; n < 200 && !check(); n++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(check());
  };
  await until(() => received.some((event) => event.type === 'ready'));
  assert.equal(lab.service.status().devices[0].connected, true);
  const runId = randomUUID();
  const requestId = randomUUID();
  const permission: AgentEvent = {
    runId,
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    agent: 'codex',
    type: 'permission',
    text: 'Run a command?',
    requestId,
    details: 'y'.repeat(10_000),
  };
  lab.service.onAgentEvent(permission);
  // Another vault's run (an SSH host's, or the irori agent's) is not sent.
  lab.service.onAgentEvent({ ...permission, scopeId: lab.sshVault, requestId: randomUUID() });
  await until(() => received.some((event) => event.type === 'agent'));
  const agentEvents = received.filter((event) => event.type === 'agent');
  assert.equal(agentEvents.length, 1);
  assert.equal(agentEvents[0].event.details!.length, 2000);
  const hello = await client.call('hello', {});
  assert.deepEqual(
    hello.activity.requests.map((request) => request.requestId),
    [requestId],
  );
  await client.call('respond', { requestId, allow: true, answers: { q: 'yes' } });
  assert.deepEqual(lab.calls.respond, [[requestId, true, { q: 'yes' }]]);
  lab.service.onAgentEvent({ runId, type: 'status', text: '', resolved: requestId });
  await assert.rejects(
    client.call('respond', { requestId, allow: false }),
    (error: RemoteCallError) => error.code === 'ENDED',
  );
  // Revoking ends the stream with a word why and stops the key working.
  const device = client.credential.deviceId;
  await lab.service.revoke(device);
  await until(() => received.some((event) => event.type === 'closed'));
  assert.deepEqual(received.at(-1), { type: 'closed', reason: 'revoked' });
  await following;
  await assert.rejects(
    client.call('hello', {}),
    (error: RemoteCallError) => error.code === 'UNAUTHORIZED',
  );
  abort.abort();
});

test('an event stream line cannot be replayed, dropped or moved', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const call = client.sealCall('events', {});
  const subscribe = () =>
    fetch(`${lab.base}/v1/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-irori-device': client.credential.deviceId },
      body: call.body,
    });
  const first = await subscribe();
  assert.equal(first.status, 200);
  // The same subscription sent again is refused.
  assert.equal((await subscribe()).status, 409);
  const reader = first.body!.pipeThrough(new TextDecoderStream()).getReader();
  const { value } = await reader.read();
  const frame = JSON.parse(value!.split('\n')[0]) as { seq: number; sealed: string };
  const key = deriveKey(fromBase64Url(client.credential.key)!, 'answer');
  const label = (seq: number) => remoteLabels.event(client.credential.deviceId, call.id, seq);
  assert.equal(frame.seq, 0);
  assert.match(open(key, frame.sealed, label(0))!, /"ready"/);
  assert.equal(open(key, frame.sealed, label(1)), undefined);
  await reader.cancel();
});

test('remote control comes back on at startup with its devices', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  await lab.service.close();
  const restarted = new RemoteControlService(lab.data, lab.host, lab.options);
  await restarted.init();
  t.after(() => restarted.close());
  assert.equal(restarted.status().state, 'listening');
  assert.equal((await client.call('hello', {})).device.name, 'Phone fixture');
  const saved = JSON.parse(
    await readFile(path.join(lab.data, 'remote-control', 'state.json'), 'utf8'),
  ) as { devices: { key: string }[] };
  assert.equal(saved.devices.length, 1);
  // A desktop whose chosen address is gone says so instead of listening elsewhere.
  const moved = new RemoteControlService(lab.data, lab.host, {
    ...lab.options,
    addresses: () => [],
  });
  await restarted.close();
  await moved.init();
  t.after(() => moved.close());
  assert.equal(moved.status().state, 'failed');
  assert.match(moved.status().error!, /not on this device/);
});
