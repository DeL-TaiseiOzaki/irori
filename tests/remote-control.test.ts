import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { remoteControlEndpoints } from '../src/host/remote-control';
import {
  deriveKey,
  fromBase64Url,
  open,
  pairingFragment,
  randomBytes,
  randomId,
  readPairingFragment,
  readRelayOrigin,
  relayDeviceUrl,
  relayToken,
  relayTokenHash,
  remoteLabels,
  remoteProtocol,
  seal,
  toBase64Url,
} from '../src/domain/remote-envelope';
import { remoteSnapshotBytes, type RemoteEvent } from '../src/domain/remote-control';
import { pairDevice, RemoteCallError, RemoteClient } from '../src/remote-control/protocol';
import { replyParts } from '../src/remote-control/rich-text';
import type { AgentEvent } from '../src/domain/types';
import { setLanguage } from '../src/domain/i18n';
import { fixture, summary, until } from './fixtures/remote-control-desktop';
import type { LocalRelay } from './fixtures/local-relay';

setLanguage('en');

const code = (expected: string) => (error: RemoteCallError) => {
  assert.equal(error.code, expected);
  return true;
};

/** A connection to the relay that speaks its frames by hand, as a client that misbehaves would. */
function raw(relay: LocalRelay, url: string, token: string) {
  const frames: Record<string, unknown>[] = [];
  let closed: number | undefined;
  const socket = relay.socket(url);
  socket.onopen = () => socket.send(JSON.stringify({ t: 'hello', token }));
  socket.onmessage = (event) => frames.push(JSON.parse(String(event.data)) as never);
  socket.onclose = (event) => {
    closed = event.code;
  };
  return {
    frames,
    closed: () => closed,
    /** What the desktop answered, out of the relay's `msg` frames. */
    answers: () =>
      frames
        .filter((frame) => frame.t === 'msg')
        .map((frame) => JSON.parse(frame.data as string) as Record<string, unknown>),
    send: (data: unknown) => socket.send(JSON.stringify({ t: 'msg', data: JSON.stringify(data) })),
    close: () => socket.close(),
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
});

test('a pairing link names an encrypted relay, and the relay learns only a hash', () => {
  assert.equal(readRelayOrigin('wss://relay.irori-ai.com'), 'wss://relay.irori-ai.com');
  assert.equal(readRelayOrigin('wss://relay.example:8443'), 'wss://relay.example:8443');
  assert.equal(readRelayOrigin('ws://127.0.0.1:8787'), 'ws://127.0.0.1:8787');
  for (const refused of [
    'ws://relay.example',
    'wss://relay.example/path',
    'wss://relay.example:0',
    'https://relay.example',
    'wss://user@relay.example',
  ])
    assert.equal(readRelayOrigin(refused), undefined, refused);
  const pairing = {
    relay: 'wss://relay.irori-ai.com',
    hostId: toBase64Url(randomBytes(16)),
    pairingId: toBase64Url(randomBytes(16)),
    secret: randomBytes(32),
  };
  assert.deepEqual(readPairingFragment(pairingFragment(pairing)), pairing);
  // A link may not send the page to a relay in the clear, nor carry anything more.
  assert.equal(
    readPairingFragment(pairingFragment({ ...pairing, relay: 'ws://relay.example' })),
    undefined,
  );
  assert.equal(readPairingFragment(`${pairingFragment(pairing)}&x=1`), undefined);
  // The relay token is a separate derivation of the secret, and the relay keeps its SHA-256.
  const secret = randomBytes(32);
  assert.match(relayToken(secret), /^[A-Za-z0-9_-]{43}$/);
  for (const purpose of ['pairing', 'call', 'answer'] as const)
    assert.notEqual(relayToken(secret), toBase64Url(deriveKey(secret, purpose)));
  assert.equal(relayTokenHash('abc'), 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0');
  // Development may point irori at a relay and a page on this computer, never elsewhere in the clear.
  assert.deepEqual(
    remoteControlEndpoints({
      IRORI_REMOTE_RELAY: 'ws://localhost:8787',
      IRORI_REMOTE_PAGE: 'http://localhost:5173/remote/',
    }),
    { relay: 'ws://localhost:8787', page: 'http://localhost:5173/remote/' },
  );
  assert.deepEqual(
    remoteControlEndpoints({
      IRORI_REMOTE_RELAY: 'ws://relay.example',
      IRORI_REMOTE_PAGE: 'http://pages.example/remote/',
    }),
    {},
  );
  assert.deepEqual(remoteControlEndpoints({}), {});
});

test('remote control is off until turned on, then keeps its room on the relay', async (t) => {
  const lab = await fixture(t);
  assert.equal(lab.service.status().state, 'off');
  assert.throws(() => lab.service.pair(), /Turn remote control on/);
  const status = await lab.enable();
  assert.equal(status.state, 'online');
  assert.equal(status.relay, 'relay.test');
  // The settings are kept private to the user, with the room this computer claimed.
  const saved = path.join(lab.data, 'remote-control', 'state.json');
  if (process.platform !== 'win32') assert.equal((await stat(saved)).mode & 0o077, 0);
  const room = (JSON.parse(await readFile(saved, 'utf8')) as { room: { id: string } }).room;
  assert.match(room.id, /^[A-Za-z0-9_-]{22}$/);

  // A dropped connection comes back by itself, and so does one the relay could not take.
  const changes = lab.changes.count;
  lab.relay.dropAll();
  await until(
    () => lab.changes.count > changes && lab.service.status().state === 'online',
    'the reconnection',
  );
  lab.relay.down = true;
  lab.relay.dropAll();
  await until(() => lab.service.status().state === 'connecting', 'the drop');
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(lab.service.status().state, 'connecting');
  lab.relay.down = false;
  await until(() => lab.service.status().state === 'online', 'the relay coming back');

  const off = await lab.service.configure({ enabled: false });
  assert.equal(off.state, 'off');
  assert.equal(off.enabled, false);
  // Turned on again, it returns to the same room, so paired devices still reach it.
  await lab.enable();
  assert.equal(
    (JSON.parse(await readFile(saved, 'utf8')) as { room: { id: string } }).room.id,
    room.id,
  );
});

test('another irori with the same settings stops this one, which then starts a new room', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  await lab.paired();
  const copy = await lab.start();
  await until(() => lab.service.status().state === 'failed', 'the replaced connection');
  assert.match(lab.service.status().error!, /Another irori connected/);
  await copy.close();
  // Turned off and on after that, this computer takes a new room and pairs its devices again.
  const saved = path.join(lab.data, 'remote-control', 'state.json');
  const before = (JSON.parse(await readFile(saved, 'utf8')) as { room: { id: string } }).room.id;
  await lab.service.configure({ enabled: false });
  const status = await lab.enable();
  assert.deepEqual(status.devices, []);
  const after = (JSON.parse(await readFile(saved, 'utf8')) as { room: { id: string } }).room.id;
  assert.notEqual(after, before);
});

test('a pairing code pairs one device once, and the relay never sees a key', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const { url, expiresAt } = lab.service.pair();
  assert.equal(Date.parse(expiresAt) - lab.clock.get(), 5 * 60_000);
  assert.ok(url.startsWith('https://irori-ai.com/remote/#r='), url);
  const pairing = readPairingFragment(new URL(url).hash)!;
  assert.ok(pairing, 'the secret travels in the fragment, never to a server');
  assert.equal(pairing.relay, 'wss://relay.test');
  const { base, ...credential } = await pairDevice(pairing, 'My phone', lab.client);
  assert.equal(base, relayDeviceUrl('wss://relay.test', pairing.hostId));
  assert.equal(credential.desktop, 'Desk fixture');
  await until(() => lab.service.status().pairing === undefined, 'the pairing to end');
  const status = lab.service.status();
  assert.deepEqual(
    status.devices.map((device) => device.name),
    ['My phone'],
  );
  // The key itself never reaches the window's status.
  assert.doesNotMatch(JSON.stringify(status), new RegExp(credential.key));
  // Nothing the relay carried holds the pairing secret, the device key or what they protect.
  const client = new RemoteClient(base, credential, lab.client);
  await client.call('hello', {});
  const carried = lab.relay.sent.join('\n');
  for (const hidden of [toBase64Url(pairing.secret), credential.key, 'My phone', 'Desk fixture'])
    assert.ok(!carried.includes(hidden), `the relay saw ${hidden}`);
  // The code is used up.
  await assert.rejects(pairDevice(pairing, 'Second phone', lab.client), code('PAIRING_EXPIRED'));
  // A wrong secret does not even reach the desktop: the relay refuses it.
  const next = lab.code();
  await assert.rejects(
    pairDevice({ ...next, secret: randomBytes(32) }, 'Intruder', lab.client),
    code('PAIRING_EXPIRED'),
  );
  // An expired code is refused.
  lab.clock.set(lab.clock.get() + 5 * 60_000 + 1);
  await assert.rejects(pairDevice(next, 'Late', lab.client), code('PAIRING_EXPIRED'));
  assert.equal(lab.service.status().pairing, undefined);
});

test('a pairing request the desktop cannot open five times ends the code', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const pairing = lab.code();
  const socket = raw(
    lab.relay,
    relayDeviceUrl(pairing.relay, pairing.hostId),
    relayToken(pairing.secret),
  );
  await until(() => socket.frames.some((frame) => frame.t === 'ready'), 'the pairing connection');
  for (let attempt = 0; attempt < 5; attempt++)
    socket.send({
      v: remoteProtocol,
      type: 'pair',
      rid: randomId(),
      pairing: pairing.pairingId,
      sealed: seal(randomBytes(32), '{"name":"x"}', remoteLabels.pair(pairing.pairingId)),
    });
  await until(() => socket.closed() !== undefined, 'the code to end');
  assert.equal(socket.closed(), 4403);
  assert.deepEqual(
    socket.answers().map((answer) => (answer.error as { code: string }).code),
    ['UNAUTHORIZED', 'UNAUTHORIZED', 'UNAUTHORIZED', 'UNAUTHORIZED', 'UNAUTHORIZED'],
  );
  assert.equal(lab.service.status().pairing, undefined);
  await assert.rejects(pairDevice(pairing, 'Too late', lab.client), code('PAIRING_EXPIRED'));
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
  // A changed body, and another device's call sent over this device's connection, are refused.
  const sealed = client.sealCall('hello', {});
  const bytes = fromBase64Url(sealed.sealed)!;
  bytes[40] ^= 1;
  await assert.rejects(
    client.send({ id: sealed.id, sealed: toBase64Url(bytes) }),
    code('UNAUTHORIZED'),
  );
  const other = await lab.paired('Other phone');
  await assert.rejects(other.send(client.sealCall('hello', {})), code('UNAUTHORIZED'));
  // An operation outside the list, and a clock far off.
  await assert.rejects(
    client.send(client.sealCall('deleteConversation', {})),
    code('UNSUPPORTED_OPERATION'),
  );
  const { base } = client;
  const skewed = new RemoteClient(base, client.credential, {
    ...lab.client,
    now: () => lab.clock.get() - 6 * 60_000,
  });
  await assert.rejects(skewed.call('hello', {}), code('CLOCK'));
  // A vault not on this device is out of reach.
  await assert.rejects(client.call('conversations', { scopeId: lab.sshVault }), {
    code: 'NOT_FOUND',
    message: 'That vault is not on this computer.',
  });
  // A token the room does not let in gets no further than the relay.
  const stranger = new RemoteClient(
    base,
    { deviceId: randomUUID(), key: toBase64Url(randomBytes(32)), desktop: 'x' },
    lab.client,
  );
  await assert.rejects(stranger.call('hello', {}), code('UNAUTHORIZED'));
  for (const item of [client, other, skewed, stranger]) item.close();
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
    code('INVALID_REQUEST'),
  );
  await assert.rejects(
    client.call('send', { scopeId: lab.vault, agent: 'claude', prompt: 'Missing CLI' }),
    { code: 'UNAVAILABLE', message: /is not available on this computer\.$/ },
  );
  client.close();
});

test('a long conversation leaves out its oldest events to fit one relay frame', async (t) => {
  const lab = await fixture(t, {
    conversation: async (_scopeId, _agent, id) => ({
      id,
      summary: summary(id),
      events: Array.from({ length: 120 }, (_, n) => ({
        id: `e${n}`,
        runId: 'r',
        type: 'text' as const,
        text: `${n} ${'z'.repeat(60_000)}`,
      })),
      queued: [],
      pending: 0,
      earlier: 2,
      damaged: 0,
      session: { state: 'saved' },
    }),
  });
  await lab.enable();
  const client = await lab.paired();
  const view = await client.call('conversation', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
  });
  assert.ok(Buffer.byteLength(JSON.stringify(view.events)) <= remoteSnapshotBytes);
  assert.ok(view.events.length > 20 && view.events.length < 120, String(view.events.length));
  // The newest events are kept, and the rest are counted as earlier ones.
  assert.match(view.events.at(-1)!.text, /^119 /);
  assert.equal(view.earlier, 2 + 120 - view.events.length);
  client.close();
});

test('requests are answered only while they wait, and events reach paired streams', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const received: RemoteEvent[] = [];
  const abort = new AbortController();
  const following = client.events((event) => received.push(event), abort.signal);
  await until(() => received.some((event) => event.type === 'ready'), 'the stream');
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
  await until(() => received.some((event) => event.type === 'agent'), 'the agent event');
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
  await assert.rejects(client.call('respond', { requestId, allow: false }), code('ENDED'));
  // Revoking ends the stream with a word why, and the relay lets the device in no more.
  const device = client.credential.deviceId;
  await lab.service.revoke(device);
  await following;
  assert.deepEqual(received.at(-1), { type: 'closed', reason: 'revoked' });
  await assert.rejects(client.call('hello', {}), code('UNAUTHORIZED'));
  abort.abort();
  client.close();
});

test('turned off or closed, the desktop is offline to its devices until it returns', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const received: RemoteEvent[] = [];
  const following = client.events((event) => received.push(event));
  await until(() => received.some((event) => event.type === 'ready'), 'the stream');
  await lab.service.configure({ enabled: false });
  await following;
  assert.deepEqual(received.at(-1), { type: 'closed', reason: 'off' });
  await assert.rejects(client.call('hello', {}), code('OFFLINE'));
  // Back on, the same connection reaches it again.
  await lab.enable();
  let hello: Awaited<ReturnType<RemoteClient['call']>> | undefined;
  for (let attempt = 0; attempt < 50 && !hello; attempt++)
    hello = await client.call('hello', {}).catch(async (error: RemoteCallError) => {
      assert.equal(error.code, 'OFFLINE');
      await new Promise((resolve) => setTimeout(resolve, 5));
      return undefined;
    });
  assert.ok(hello);
  // A stream that loses its connection fails, so the client follows again.
  const heard: RemoteEvent[] = [];
  const lost = client.events((event) => heard.push(event));
  await until(() => heard.length > 0, 'the stream');
  lab.relay.dropAll();
  await assert.rejects(lost, code('NETWORK'));
  client.close();
});

test('an event stream line cannot be replayed, dropped or moved', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const secret = fromBase64Url(client.credential.key)!;
  const socket = raw(lab.relay, client.base, relayToken(secret));
  await until(() => socket.frames.some((frame) => frame.t === 'ready'), 'the connection');
  const call = client.sealCall('events', {});
  const subscribe = { v: remoteProtocol, type: 'events', rid: call.id, sealed: call.sealed };
  socket.send(subscribe);
  await until(() => socket.answers().length > 0, 'the first event');
  // The same subscription sent again is refused.
  socket.send(subscribe);
  await until(() => socket.answers().some((answer) => answer.type === 'error'), 'the refusal');
  const [frame, refusal] = socket.answers() as [
    { seq: number; sealed: string; stream: string },
    { error: { code: string } },
  ];
  assert.equal(refusal.error.code, 'CONFLICT');
  const key = deriveKey(secret, 'answer');
  const label = (seq: number) => remoteLabels.event(client.credential.deviceId, call.id, seq);
  assert.equal(frame.seq, 0);
  assert.equal(frame.stream, call.id);
  assert.match(open(key, frame.sealed, label(0))!, /"ready"/);
  assert.equal(open(key, frame.sealed, label(1)), undefined);
  socket.close();
  client.close();
});

test('remote control comes back on at startup with its devices', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  await lab.service.close();
  const restarted = await lab.start();
  await until(() => restarted.status().state === 'online', 'the restart');
  const fresh = new RemoteClient(client.base, client.credential, lab.client);
  assert.equal((await fresh.call('hello', {})).device.name, 'Phone fixture');
  const saved = JSON.parse(
    await readFile(path.join(lab.data, 'remote-control', 'state.json'), 'utf8'),
  ) as { devices: { key: string }[] };
  assert.equal(saved.devices.length, 1);
  client.close();
  fresh.close();
});

test('the settings of the version that listened on an address start over, off', async (t) => {
  const lab = await fixture(t);
  const file = path.join(lab.root, 'listener', 'remote-control', 'state.json');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      enabled: true,
      address: '100.101.2.3',
      port: 47213,
      devices: [
        {
          id: randomUUID(),
          name: 'Phone',
          key: 'A'.repeat(43),
          pairedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }),
  );
  const service = await lab.start(path.join(lab.root, 'listener'));
  const status = service.status();
  assert.equal(status.enabled, false);
  assert.equal(status.state, 'off');
  assert.deepEqual(status.devices, []);
  assert.match(status.notice!, /now connects through a relay/);
});

test('hello reports workspaces and irori agent, and workspace irori agent calls work', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const events: RemoteEvent[] = [];
  const abort = new AbortController();
  const stream = client.events((event) => events.push(event), abort.signal).catch(() => {});
  await until(() => events.some((event) => event.type === 'ready'), 'stream ready');

  const hello = await client.call('hello', {});
  assert.deepEqual(hello.workspaces, [
    { id: lab.workspace, name: 'Lab', scopeIds: [lab.vault], iroriAgentReady: true },
  ]);
  assert.deepEqual(hello.iroriAgent, { scopeId: lab.iroriAgent, ready: true });

  // Missing or unknown workspaceId is refused for the irori agent.
  await assert.rejects(
    client.call('conversations', { scopeId: lab.iroriAgent }),
    code('INVALID_REQUEST'),
  );
  await assert.rejects(
    client.call('conversations', { scopeId: lab.iroriAgent, workspaceId: randomUUID() }),
    code('NOT_FOUND'),
  );

  const list = await client.call('conversations', {
    scopeId: lab.iroriAgent,
    workspaceId: lab.workspace,
  });
  assert.deepEqual(
    list.rows.map((row) => row.id),
    [lab.iroriConversationId],
  );

  const opened = await client.call('conversation', {
    scopeId: lab.iroriAgent,
    workspaceId: lab.workspace,
    conversationId: lab.iroriConversationId,
  });
  assert.equal(opened.summary?.title, 'Workspace thread');

  // New irori agent conversation starts in full access with the workspace and all its vaults.
  const started = await client.call('send', {
    scopeId: lab.iroriAgent,
    workspaceId: lab.workspace,
    agent: 'codex',
    prompt: 'Coordinate the workspace',
  });
  assert.equal(started.queued, false);
  const startCall = lab.calls.start.at(-1)!;
  assert.equal(startCall.scopeId, lab.iroriAgent);
  assert.equal(startCall.workspace, lab.workspace);
  assert.equal(startCall.access, 'full-access');
  assert.deepEqual(startCall.brains, [lab.vault, lab.sshVault]);
  assert.match(lab.calls.created.at(-1)!, new RegExp(`@${lab.workspace}$`));

  // Follow-up queued message preserves workspaceId when draining on done.
  lab.state.running = true;
  const queued = await client.call('send', {
    scopeId: lab.iroriAgent,
    workspaceId: lab.workspace,
    conversationId: lab.iroriConversationId,
    prompt: 'Follow up',
  });
  assert.equal(queued.queued, true);
  const queueCall = lab.calls.queue.at(-1)!;
  assert.equal(queueCall.workspace, lab.workspace);
  assert.equal(queueCall.access, 'full-access');
  assert.deepEqual(queueCall.brains, [lab.vault, lab.sshVault]);

  const runId = randomUUID();
  const requestId = randomUUID();
  lab.service.onAgentEvent(
    {
      runId,
      scopeId: lab.iroriAgent,
      conversationId: lab.iroriConversationId,
      agent: 'codex',
      type: 'permission',
      text: 'Allow workspace tool?',
      requestId,
    },
    lab.workspace,
  );
  await until(
    () => events.some((event) => event.type === 'agent' && event.event.requestId === requestId),
    'irori agent event',
  );
  const received = events.find(
    (event) => event.type === 'agent' && event.event.requestId === requestId,
  );
  assert.equal(received?.type === 'agent' ? received.workspaceId : undefined, lab.workspace);
  await client.call('respond', { requestId, allow: true });
  assert.equal(lab.calls.respond.length, 1);

  lab.service.onAgentEvent(
    {
      runId,
      scopeId: lab.iroriAgent,
      conversationId: lab.iroriConversationId,
      agent: 'codex',
      type: 'done',
      text: '',
      outcome: 'completed',
    },
    lab.workspace,
  );
  await until(() => lab.calls.nextArgs.length === 1, 'next queued start');
  assert.deepEqual(lab.calls.nextArgs[0], {
    scopeId: lab.iroriAgent,
    conversationId: lab.iroriConversationId,
    workspaceId: lab.workspace,
  });

  await client.call('cancel', {
    scopeId: lab.iroriAgent,
    workspaceId: lab.workspace,
    conversationId: lab.iroriConversationId,
  });
  assert.deepEqual(lab.calls.cancel, [lab.iroriConversationId]);

  // Refuses sends when the irori agent is not set up.
  lab.state.iroriAgentReady = false;
  await assert.rejects(
    client.call('send', {
      scopeId: lab.iroriAgent,
      workspaceId: lab.workspace,
      agent: 'codex',
      prompt: 'Try anyway',
    }),
    code('UNAVAILABLE'),
  );

  abort.abort();
  await stream;
  client.close();
});
