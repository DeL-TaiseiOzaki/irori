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
import { remoteEventOf, remoteSnapshotBytes, type RemoteEvent } from '../src/domain/remote-control';
import { pairDevice, RemoteCallError, RemoteClient } from '../src/remote-control/protocol';
import { replyParts } from '../src/remote-control/rich-text';
import type { AgentEvent } from '../src/domain/types';
import { setLanguage } from '../src/domain/i18n';
import { fixture, summary, until } from './fixtures/remote-control-desktop';
import type { LocalRelay } from './fixtures/local-relay';
import { RelayLink } from '../src/host/remote-relay';
import type { SocketLike } from '../src/remote-control/protocol';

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

test('a phone receives the files a run changed without their lines (ADR 105)', () => {
  const file = { scopeId: randomUUID(), path: 'a.md', kind: 'modified' as const, added: 1 };
  const event: AgentEvent = {
    runId: 'run',
    agent: 'codex',
    type: 'done',
    text: '',
    changes: [{ ...file, diff: [{ kind: '+', text: 'line' }] }],
  };
  assert.deepEqual(remoteEventOf(event).changes, [file]);
  assert.equal(event.changes![0].diff!.length, 1);
});
test('a sub-session’s report reaches a client as an agent’s words, not the person’s', () => {
  const report: AgentEvent = {
    id: 'report',
    runId: 'run',
    type: 'status',
    role: 'user',
    text: 'The note is written.',
    preamble: 'irori: the report of Product',
    delegate: { scopeId: 'vault', task: 'task', state: 'reported' },
  };
  assert.deepEqual(remoteEventOf(report), {
    id: 'report',
    runId: 'run',
    type: 'text',
    text: 'The note is written.',
    delegate: { scopeId: 'vault', task: 'task', state: 'reported' },
  });
  const hook: AgentEvent = { id: 'hook', runId: 'run', type: 'status', text: 'x', hook: true };
  assert.deepEqual(remoteEventOf({ ...hook, role: 'user' }), hook, 'nor is what a hook said');
  // The person's own line is theirs.
  const own: AgentEvent = { id: 'own', runId: 'run', type: 'status', role: 'user', text: 'Go on.' };
  assert.deepEqual(remoteEventOf(own), own);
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

// Made from docs/REMOTE-CONTROL.md, *Sealing*, with Node's own HKDF and ChaCha20-Poly1305 instead
// of irori's code. An app on a phone keeps the version it was installed with: a value that changes
// here cuts it off.
test('the keys and seals of protocol 1 are the ones an installed app has', (t) => {
  const secret = Uint8Array.from({ length: 32 }, (_, at) => at);
  const keys = {
    pairing: 'kGjBZGF-HNSp9FNmVAiWysocrM_IVFXGgBkc3ZEiGoM',
    call: 'opTIh4x7D35e7vuRagGo4pfhFq9yfHRRyaQKFtXhpAc',
    answer: 'DRoa-wqof3Yax_QJXKL8FqHVRlv3OeZxp2q_gEOeCwo',
    relay: '7NKVuYuTQurCzhG0IZYk5KzqXO5MN73RjJTznCg_r7Y',
  };
  for (const [purpose, key] of Object.entries(keys))
    assert.equal(toBase64Url(deriveKey(secret, purpose as 'call')), key, purpose);
  assert.equal(relayToken(secret), keys.relay);

  const text = '{"op":"hello"} こんにちは';
  const label = 'irori-remote/1 call device';
  const sealed =
    'ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp72_l3n0o0wNejwxrTDOahDcztOJ-PD1I6pOenradlVmHu3cGYyVGt4Cn1WUkbkg';
  const key = fromBase64Url(keys.call)!;
  assert.equal(open(key, sealed, label), text);
  // Sealed here with the same nonce, it is the same.
  t.mock.method(globalThis.crypto, 'getRandomValues', (bytes: Uint8Array) => {
    bytes.forEach((_, at) => (bytes[at] = 100 + at));
    return bytes;
  });
  assert.equal(seal(key, text, label), sealed);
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
});

test('in development the relay and the page may be on this computer, never elsewhere in the clear', () => {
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

test('remote control is off until turned on, and its settings are private to the user', async (t) => {
  const lab = await fixture(t);
  assert.equal(lab.service.status().state, 'off');
  assert.throws(() => lab.service.pair(), /Turn remote control on/);
  const status = await lab.enable();
  assert.equal(status.state, 'online');
  assert.equal(status.relay, 'relay.test');
  const saved = path.join(lab.data, 'remote-control', 'state.json');
  if (process.platform !== 'win32') assert.equal((await stat(saved)).mode & 0o077, 0);
});

test('a lost connection comes back by itself, and the room stays the same when turned off and on', async (t) => {
  const lab = await fixture(t);
  let attempts = 0;
  const { socket } = lab.options;
  lab.options.socket = (url) => {
    attempts++;
    return socket(url);
  };
  await lab.enable();
  const saved = path.join(lab.data, 'remote-control', 'state.json');
  const room = (JSON.parse(await readFile(saved, 'utf8')) as { room: { id: string } }).room;
  assert.match(room.id, /^[A-Za-z0-9_-]{22}$/);
  const changes = lab.changes.count;
  lab.relay.dropAll();
  await until(
    () => lab.changes.count > changes && lab.service.status().state === 'online',
    'the reconnection',
  );
  lab.relay.down = true;
  lab.relay.dropAll();
  await until(() => lab.service.status().state === 'connecting', 'the drop');
  // It goes on trying while the relay takes no connection.
  const tried = attempts;
  await until(() => attempts >= tried + 3, 'further attempts');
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

test('an app that speaks protocol 1 as it was written down pairs, asks, sends and follows', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  // Its frames and labels are written out as docs/REMOTE-CONTROL.md has them, not taken from
  // the module both ends share, which could change for both at once.
  const connect = async (room: string, token: string) => {
    const socket = raw(lab.relay, `wss://relay.test/v1/device/${room}`, token);
    await until(() => socket.frames.some((frame) => frame.t === 'ready'), 'the connection');
    return socket;
  };
  const answer = async (socket: ReturnType<typeof raw>, at: number) => {
    await until(() => socket.answers().length > at, `answer ${at}`);
    return socket.answers()[at] as Record<string, string>;
  };
  const link =
    /^https:\/\/irori-ai\.com\/remote\/#r=wss%3A%2F%2Frelay\.test&h=([\w-]{22})&p=([\w-]+)\.([\w-]{43})$/;
  const [, room, pairingId, secret] = link.exec(lab.service.pair().url)!;
  const shared = fromBase64Url(secret)!;
  const keyOf = (from: Uint8Array, purpose: 'pairing' | 'call' | 'answer' | 'relay') =>
    deriveKey(from, purpose);

  const pairing = await connect(room, toBase64Url(keyOf(shared, 'relay')));
  const named = seal(
    keyOf(shared, 'pairing'),
    '{"name":"Old phone"}',
    `irori-remote/1 pair ${pairingId}`,
  );
  pairing.send({ v: 1, type: 'pair', rid: 'pair-1', pairing: pairingId, sealed: named });
  const { sealed: given, ...paired } = await answer(pairing, 0);
  assert.deepEqual(paired, { v: 1, type: 'reply', rid: 'pair-1' });
  const device = JSON.parse(
    open(keyOf(shared, 'pairing'), given, `irori-remote/1 paired ${pairingId}`)!,
  ) as { deviceId: string; key: string; desktop: string };
  assert.equal(device.desktop, 'Desk fixture');

  const own = fromBase64Url(device.key)!;
  const phone = await connect(room, toBase64Url(keyOf(own, 'relay')));
  const sealCall = (id: string, op: string, input: unknown) =>
    seal(
      keyOf(own, 'call'),
      JSON.stringify({ id, at: lab.clock.get(), op, input }),
      `irori-remote/1 call ${device.deviceId}`,
    );
  let answered = 0;
  const call = async (op: string, input: unknown) => {
    const id = randomUUID();
    phone.send({ v: 1, type: 'call', rid: id, sealed: sealCall(id, op, input) });
    const { sealed, ...reply } = await answer(phone, answered++);
    assert.deepEqual(reply, { v: 1, type: 'reply', rid: id }, op);
    const label = `irori-remote/1 reply ${device.deviceId} ${id}`;
    return JSON.parse(open(keyOf(own, 'answer'), sealed, label)!) as {
      ok: boolean;
      result: Record<string, any>;
      error: { code: string; message: string };
    };
  };
  const hello = await call('hello', {});
  assert.equal(hello.ok, true);
  assert.deepEqual(hello.result.desktop, {
    name: 'Desk fixture',
    version: '0.0.0',
    language: 'en',
  });
  assert.deepEqual(
    hello.result.vaults.map((vault: { scopeId: string; name: string }) => [
      vault.scopeId,
      vault.name,
    ]),
    [
      [lab.vault, 'Fixture vault'],
      [lab.sshVault, 'Far vault'],
    ],
  );
  const at = { scopeId: lab.vault, conversationId: lab.conversationId };
  const listed = await call('conversations', { scopeId: lab.vault });
  assert.equal(listed.result.rows[0].id, lab.conversationId);
  const shown = await call('conversation', at);
  assert.equal(shown.result.events.at(-1).id, 'e319');
  const sent = await call('send', { ...at, prompt: 'Go on.' });
  assert.deepEqual(sent, {
    ok: true,
    result: { conversationId: lab.conversationId, queued: false },
  });
  assert.equal(lab.calls.start[0].prompt, 'Go on.');
  assert.deepEqual(await call('cancel', at), { ok: true, result: {} });
  assert.deepEqual(lab.calls.cancel, [lab.conversationId]);
  const refused = await call('conversations', { scopeId: randomUUID() });
  assert.deepEqual([refused.ok, refused.error.code], [false, 'NOT_FOUND']);

  const stream = randomUUID();
  phone.send({ v: 1, type: 'events', rid: stream, sealed: sealCall(stream, 'events', {}) });
  const line = async (seq: number) => {
    const { sealed, ...frame } = await answer(phone, answered++);
    assert.deepEqual(frame, { v: 1, type: 'event', stream, seq });
    const label = `irori-remote/1 event ${device.deviceId} ${stream} ${seq}`;
    return JSON.parse(open(keyOf(own, 'answer'), sealed, label)!) as RemoteEvent;
  };
  assert.equal((await line(0)).type, 'ready');
  const event = { ...at, runId: 'run', type: 'text' as const, text: 'Done.' };
  lab.service.onAgentEvent(event);
  assert.deepEqual(await line(1), { type: 'agent', event });
  phone.send({ v: 1, type: 'close', stream });
  assert.deepEqual(await answer(phone, answered), { v: 1, type: 'end', stream });
  phone.close();
});

test('ten devices can be paired, and another only once one of them is removed', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const names = Array.from({ length: 10 }, (_, at) => `Device ${at + 1}`);
  for (const name of names) (await lab.paired(name)).close();
  const listed = () => lab.service.status().devices.map((device) => device.name);
  assert.deepEqual(listed(), names);
  assert.throws(() => lab.service.pair(), /Up to 10 devices can be paired/);
  assert.equal(lab.service.status().pairing, undefined);
  await lab.service.revoke(lab.service.status().devices[3].id);
  const next = await lab.paired('Device 11');
  assert.equal((await next.call('hello', {})).device.name, 'Device 11');
  next.close();
  assert.deepEqual(listed(), [...names.filter((name) => name !== 'Device 4'), 'Device 11']);
  assert.throws(() => lab.service.pair(), /Up to 10 devices can be paired/);
});

test('a pairing code pairs nobody once it is cancelled, replaced by another or remote control is off', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const cases: [says: string, end: () => unknown][] = [
    ['cancelled', () => lab.service.cancelPairing()],
    ['replaced', () => lab.code()],
    [
      'turned off, and on again',
      async () => {
        await lab.service.configure({ enabled: false });
        await lab.enable();
      },
    ],
  ];
  for (const [says, end] of cases) {
    // Someone kept a copy of its link.
    const copied = lab.code();
    await end();
    await assert.rejects(
      pairDevice(copied, 'Someone else', lab.client),
      code('PAIRING_EXPIRED'),
      says,
    );
    assert.deepEqual(lab.service.status().devices, [], says);
  }
  // Nothing but the code ended: the next one pairs.
  (await lab.paired()).close();
  assert.equal(lab.service.status().devices.length, 1);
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

test('a call is taken only from its own device, sealed and in time, and acts once', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const hello = await client.call('hello', {});
  assert.equal(hello.desktop.name, 'Desk fixture');
  assert.deepEqual(
    hello.vaults.map((vault) => vault.name),
    ['Fixture vault', 'Far vault'],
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
  // A vault that is not listed is out of reach.
  await assert.rejects(client.call('conversations', { scopeId: randomUUID() }), {
    code: 'NOT_FOUND',
    message: 'That vault is not on irori’s list.',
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

test('a call sent again after irori restarted acts no further, answered before or cut short', async (t) => {
  for (const [says, answers] of [
    ['answered', true],
    ['cut short', false],
  ] as const) {
    const lab = await fixture(t);
    const { start } = lab.host;
    lab.host.start = async (input) => {
      const runId = await start(input);
      return answers ? runId : new Promise<string>(() => {});
    };
    await lab.enable();
    const client = await lab.paired();
    const call = client.sealCall('send', {
      scopeId: lab.vault,
      agent: 'codex',
      prompt: 'Start from the phone',
    });
    const first = client.send<'send'>(call).catch(() => undefined);
    if (answers) await first;
    await until(() => lab.calls.start.length > 0, `the run, ${says}`);
    await lab.service.close();
    const saved = path.join(lab.data, 'remote-control', 'state.json');
    assert.doesNotMatch(await readFile(saved, 'utf8'), /Start from the phone/, says);
    const restarted = await lab.start();
    await until(() => restarted.status().state === 'online', 'the restart');
    const again = new RemoteClient(client.base, client.credential, lab.client);
    // The same sealed bytes, a second later.
    lab.clock.set(lab.clock.get() + 1000);
    if (answers) assert.deepEqual(await again.send<'send'>(call), await first);
    else await assert.rejects(again.send<'send'>(call), code('CONFLICT'));
    assert.equal(lab.calls.start.length, 1, says);
    // Another call is taken as ever.
    await again.call('cancel', { scopeId: lab.vault, conversationId: lab.conversationId });
    assert.deepEqual(lab.calls.cancel, [lab.conversationId], says);
    client.close();
    again.close();
  }
});

// A sealed call is good for five minutes, whatever number of others follows it.
for (const { says, acts, reads, restart } of [
  { says: 'five hundred that only read', acts: 0, reads: 500, restart: false },
  { says: 'a hundred that act and four hundred more', acts: 100, reads: 400, restart: false },
  { says: 'a hundred that act, and a restart', acts: 100, reads: 0, restart: true },
])
  test(`a call sent again within its five minutes acts once, after ${says}`, async (t) => {
    const lab = await fixture(t);
    await lab.enable();
    let client = await lab.paired();
    const began = lab.clock.get();
    const call = client.sealCall('send', {
      scopeId: lab.vault,
      agent: 'codex',
      prompt: 'Start from the phone',
    });
    const first = await client.send<'send'>(call);
    const at = { scopeId: lab.vault, conversationId: lab.conversationId };
    for (let sent = 0; sent < acts + reads; sent++) {
      // As fast as the relay lets a device call: 20 a second.
      lab.clock.set(lab.clock.get() + 50);
      await (sent < acts
        ? client.call('cancel', at)
        : client.call('conversations', { scopeId: lab.vault }));
    }
    if (restart) {
      const { base, credential } = client;
      client.close();
      await lab.service.close();
      const again = await lab.start();
      await until(() => again.status().state === 'online', 'the restart');
      client = new RemoteClient(base, credential, lab.client);
    }
    assert.ok(lab.clock.get() - began < 5 * 60_000);
    const repeated = await client.send<'send'>(call).catch((error: RemoteCallError) => error.code);
    assert.equal(lab.calls.start.length, 1);
    assert.deepEqual(repeated, first);
    client.close();
  });

test('the calls a device made are kept until they can no longer be repeated, and however many leave it paired', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  await lab.service.close();
  const file = path.join(lab.data, 'remote-control', 'state.json');
  type Saved = { devices: { answered?: { id: string; at: number; reply?: string }[] }[] };
  const saved = async () => JSON.parse(await readFile(file, 'utf8')) as Saved;
  // What ten minutes at the relay's 20 calls a second leave.
  const state = await saved();
  const at = lab.clock.get();
  state.devices[0].answered = Array.from({ length: 12_000 }, () => ({
    id: randomUUID(),
    at,
    reply: 'x'.repeat(200),
  }));
  await writeFile(file, JSON.stringify(state, null, 2));
  const again = await lab.start();
  assert.deepEqual([again.status().devices.length, again.status().notice], [1, undefined]);
  await until(() => again.status().state === 'online', 'the restart');
  const { base, credential } = client;
  const phone = new RemoteClient(base, credential, lab.client);
  const cancel = () =>
    phone.call('cancel', { scopeId: lab.vault, conversationId: lab.conversationId });
  // One written with its clock five minutes ahead is valid for ten.
  lab.clock.set(at + 10 * 60_000);
  await cancel();
  assert.equal((await saved()).devices[0].answered?.length, 12_001);
  lab.clock.set(at + 10 * 60_000 + 1);
  await cancel();
  assert.equal((await saved()).devices[0].answered?.length, 2);
  client.close();
  phone.close();
});

test('a damaged record of the calls a device made leaves it paired', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  (await lab.paired()).close();
  await lab.service.close();
  const file = path.join(lab.data, 'remote-control', 'state.json');
  const saved = JSON.parse(await readFile(file, 'utf8')) as { devices: object[] };
  saved.devices = saved.devices.map((device) => ({ ...device, answered: [{ id: 1 }] }));
  await writeFile(file, JSON.stringify(saved));
  const { devices, notice } = (await lab.start()).status();
  assert.equal(devices.length, 1);
  assert.equal(notice, undefined);
});

test("a new conversation in a vault starts in the standard access with the vault's model", async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const { conversationId } = await client.call('send', {
    scopeId: lab.vault,
    agent: 'codex',
    prompt: 'Start from the phone',
  });
  assert.deepEqual(lab.calls.start, [
    {
      scopeId: lab.vault,
      agent: 'codex',
      conversationId,
      access: 'default',
      model: 'fixed-model',
      prompt: 'Start from the phone',
    },
  ]);
  client.close();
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
  lab.state.running = false;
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

test('a send into a held queue only joins it: nothing starts, and the phone shows it waiting', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const events: RemoteEvent[] = [];
  const stop = new AbortController();
  const stream = client.events((event) => events.push(event), stop.signal).catch(() => {});
  await until(() => events.some((event) => event.type === 'ready'), 'the stream');
  // A stop or a failure left an instruction: nothing is sending this queue.
  lab.state.queued = [{ id: randomUUID(), prompt: 'left', queuedAt: '2026-12-17T00:00:00.000Z' }];
  const sent = await client.call('send', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    prompt: 'From the phone',
  });
  assert.deepEqual(sent, { conversationId: lab.conversationId, queued: false, held: true });
  assert.equal(lab.calls.queue.length, 1);
  assert.deepEqual(lab.calls.next, []);
  assert.deepEqual(lab.calls.start, []);
  // A paired client reads the conversation again, which shows what waits.
  await until(() => events.filter((event) => event.type === 'ready').length === 2, 'a resync');
  const view = await client.call('conversation', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
  });
  assert.deepEqual(
    view.events.slice(-2).map((event) => [event.role, event.type, event.text]),
    [
      ['user', 'status', 'left'],
      [undefined, 'status', 'Waiting for the computer'],
    ],
  );
  // A run's end does not send what joined the held queue.
  lab.service.onAgentEvent({
    runId: randomUUID(),
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    type: 'done',
    text: '',
    outcome: 'completed',
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(lab.calls.next, []);
  // The computer lets it go on: the phone reads again rather than keep the waiting lines.
  lab.service.onAgentEvent({
    runId: randomUUID(),
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    role: 'user',
    type: 'status',
    text: 'left',
  });
  await until(() => events.filter((event) => event.type === 'ready').length === 3, 'a resync');
  // A run under way takes a send as before, and shows no waiting line.
  lab.state.running = true;
  const behind = await client.call('send', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    prompt: 'Behind the run',
  });
  assert.deepEqual(behind, { conversationId: lab.conversationId, queued: true });
  const running = await client.call('conversation', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
  });
  assert.ok(!running.events.some((event) => event.text === 'Waiting for the computer'));
  assert.deepEqual(lab.calls.next, []);
  stop.abort();
  await stream;
  client.close();
});

test('a stop or a failure has the phone read again what it queued behind the run', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const events: RemoteEvent[] = [];
  const stop = new AbortController();
  const stream = client.events((event) => events.push(event), stop.signal).catch(() => {});
  await until(() => events.some((event) => event.type === 'ready'), 'the stream');
  for (const outcome of ['cancelled', 'failed'] as const) {
    lab.state.running = true;
    lab.state.queued = [];
    await client.call('send', {
      scopeId: lab.vault,
      conversationId: lab.conversationId,
      prompt: 'Behind the run',
    });
    lab.state.running = false;
    lab.state.queued = [{ id: randomUUID(), prompt: 'left', queuedAt: '2026-12-17T00:00:00.000Z' }];
    const read = events.filter((event) => event.type === 'ready').length;
    lab.service.onAgentEvent({
      runId: randomUUID(),
      scopeId: lab.vault,
      conversationId: lab.conversationId,
      type: 'done',
      text: '',
      outcome,
    });
    await until(
      () => events.filter((event) => event.type === 'ready').length === read + 1,
      `a resync after a run that ${outcome}`,
    );
    assert.deepEqual(lab.calls.next, [], outcome);
  }
  stop.abort();
  await stream;
  client.close();
});

test('a phone is not sent the runs a rewind replaced', async (t) => {
  const lab = await fixture(t, {
    conversation: async (_scopeId, _agent, id) => ({
      id,
      summary: summary(id),
      events: [
        {
          id: 'a',
          runId: 'old',
          role: 'user' as const,
          type: 'status' as const,
          text: 'old',
          redone: true,
        },
        { id: 'b', runId: 'new', role: 'user' as const, type: 'status' as const, text: 'new' },
      ],
      queued: [],
      pending: 0,
      earlier: 0,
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
  assert.deepEqual(
    view.events.map((event) => event.text),
    ['new'],
  );
  assert.equal(view.earlier, 0);
  client.close();
});

test('a phone is told under a message that it may not have arrived', async (t) => {
  const said = { runId: 'run', type: 'status' as const, role: 'user' as const };
  const lab = await fixture(t, {
    conversation: async (_scopeId, _agent, id) => ({
      id,
      summary: summary(id),
      events: [
        { ...said, id: 'first', text: 'First' },
        { ...said, id: 'handed', text: 'Sent now', unconfirmed: true },
        { ...said, id: 'next', text: 'Next' },
      ],
      queued: [],
      pending: 0,
      earlier: 0,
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
  assert.deepEqual(
    view.events.map((event) => [event.role, event.text]),
    [
      ['user', 'First'],
      ['user', 'Sent now'],
      [undefined, 'May not have arrived'],
      ['user', 'Next'],
    ],
  );
  client.close();
});

test('a long conversation leaves out its oldest events to fit one relay frame', async (t) => {
  const lab = await fixture(t, {
    conversation: async (_scopeId, _agent, id) => ({
      id,
      summary: summary(id),
      events: Array.from({ length: 50 }, (_, n) => ({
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
  assert.ok(view.events.length > 20 && view.events.length < 50, String(view.events.length));
  // The newest events are kept, and the rest are counted as earlier ones.
  assert.match(view.events.at(-1)!.text, /^49 /);
  assert.equal(view.earlier, 2 + 50 - view.events.length);
  client.close();
});

test('a request says what it is about and is answered only while it waits, for a listed vault only', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const received: RemoteEvent[] = [];
  const abort = new AbortController();
  const following = client.events((event) => received.push(event), abort.signal).catch(() => {});
  await until(() => received.some((event) => event.type === 'ready'), 'the stream');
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
    target: 'rm -rf data\nNetwork: example.invalid',
  };
  lab.service.onAgentEvent(permission);
  // A run of a vault that is not listed is not sent.
  lab.service.onAgentEvent({ ...permission, scopeId: randomUUID(), requestId: randomUUID() });
  await until(() => received.some((event) => event.type === 'agent'), 'the agent event');
  const agentEvents = received.filter((event) => event.type === 'agent');
  assert.equal(agentEvents.length, 1);
  assert.equal(agentEvents[0].event.details!.length, 2000);
  // Its words say what it is about, which is all an installed client shows of it.
  const asked = 'Run a command?\nrm -rf data\nNetwork: example.invalid';
  assert.equal(agentEvents[0].event.text, asked);
  assert.equal(permission.text, 'Run a command?', 'the window still has its own words');
  const hello = await client.call('hello', {});
  assert.equal(hello.activity.requests[0].text, asked);
  assert.deepEqual(
    hello.activity.requests.map((request) => request.requestId),
    [requestId],
  );
  await client.call('respond', { requestId, allow: true, answers: { q: 'yes' } });
  assert.deepEqual(lab.calls.respond, [[requestId, true, { q: 'yes' }]]);
  const closed = { decision: 'allowed' as const, target: permission.target };
  lab.service.onAgentEvent({
    runId,
    scopeId: lab.vault,
    type: 'status',
    text: '',
    resolved: requestId,
    ...closed,
  });
  await assert.rejects(client.call('respond', { requestId, allow: false }), code('ENDED'));
  // Its end only closes it, with no words of its own.
  await until(() => received.some((e) => e.type === 'agent' && e.event.resolved), 'its end');
  assert.equal(received.filter((e) => e.type === 'agent').at(-1)!.event.text, '');
  // Long words leave room for what it is about where the requests are listed.
  lab.service.onAgentEvent({ ...permission, text: 'why '.repeat(500), requestId: randomUUID() });
  const listed = (await client.call('hello', {})).activity.requests[0].text;
  assert.ok(listed.length <= 500 && listed.includes('rm -rf data'), listed);
  abort.abort();
  await following;
  client.close();
});

test('removing a device ends its stream, with a word why, and its access at once', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const received: RemoteEvent[] = [];
  const following = client.events((event) => received.push(event));
  await until(() => received.some((event) => event.type === 'ready'), 'the stream');
  assert.equal(lab.service.status().devices[0].connected, true);
  await lab.service.revoke(client.credential.deviceId);
  await following;
  assert.deepEqual(received.at(-1), { type: 'closed', reason: 'revoked' });
  await assert.rejects(client.call('hello', {}), code('UNAUTHORIZED'));
  assert.deepEqual(lab.service.status().devices, []);
  client.close();
});

test('a paired phone sees the images a conversation’s replies show, and no other file', async (t) => {
  const asked: string[] = [];
  const reply = (text: string, extra: Partial<AgentEvent> = {}): AgentEvent => ({
    runId: 'r',
    type: 'text',
    text,
    ...extra,
  });
  const other = randomUUID();
  const setup = await fixture(t, {
    conversation: async (_scopeId, _agent, id) => ({
      id,
      summary: summary(id),
      events: [
        reply('Look at ![mine](private.png)', { role: 'user' }),
        reply('See ![Loss](figures/loss.png) and ![b](<my figure.png>).'),
        reply('![far](far.png)', { delegate: { scopeId: other } as AgentEvent['delegate'] }),
      ],
      queued: [],
      pending: 0,
      earlier: 0,
      damaged: 0,
      session: { state: 'saved' },
    }),
    image: async (_scopeId, src) => {
      asked.push(src);
      return src === 'my figure.png' ? undefined : { type: 'image/png', data: 'AAAA' };
    },
  });
  await setup.enable();
  const client = await setup.paired();
  const at = { scopeId: setup.vault, conversationId: setup.conversationId };
  const see = (src: string) => client.call('image', { ...at, src });
  assert.deepEqual(await see('figures/loss.png'), { type: 'image/png', data: 'AAAA' });
  // Read again when asked again: nothing of it is kept.
  await see('figures/loss.png');
  // The person's own words, a file no reply names, one that cannot be sent, and one whose
  // writer's vault is not listed.
  for (const src of ['private.png', 'secret.png', 'my figure.png', 'far.png'])
    await assert.rejects(see(src), code('NOT_FOUND'));
  assert.deepEqual(asked, ['figures/loss.png', 'figures/loss.png', 'my figure.png']);
  await assert.rejects(
    client.call('image', { ...at, scopeId: randomUUID(), src: 'figures/loss.png' }),
    code('NOT_FOUND'),
  );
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

/** Connections to a relay that answers only what `says` gives; each can go silent. */
function silentRelay(says: (frame: { t: string }) => unknown) {
  const sockets: { sent: string[]; silent: boolean; closed: boolean }[] = [];
  const socket = (): SocketLike => {
    const state = { sent: [] as string[], silent: false, closed: false };
    sockets.push(state);
    const made: SocketLike = {
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send: (data) => {
        const frame = JSON.parse(data) as { t: string };
        state.sent.push(frame.t);
        const answer = !state.silent && says(frame);
        if (answer) queueMicrotask(() => made.onmessage?.({ data: JSON.stringify(answer) }));
      },
      // Such a connection is not told that it is gone either.
      close: () => (state.closed = true),
    };
    queueMicrotask(() => made.onopen?.({}));
    return made;
  };
  return { sockets, socket };
}
/** Lets what was answered be heard, with the clock standing still. */
const settled = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

test('irori notices a relay that is open but silent, and connects again', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const relay = silentRelay(({ t }) =>
    t === 'hello' ? { t: 'ready', devices: [] } : t === 'ping' && { t: 'pong' },
  );
  const states: string[] = [];
  const link: RelayLink = new RelayLink({
    url: 'wss://relay.test/v1/host/room',
    token: 'token',
    allow: () => [],
    onFrame: () => {},
    onState: () => states.push(link.state),
    socket: relay.socket,
  });
  t.after(() => link.stop());
  const pass = async (seconds: number) => {
    for (let second = 0; second < seconds; second++) {
      t.mock.timers.tick(1000);
      await settled();
    }
  };
  link.start();
  await settled();
  // One that answers stays, however long nothing else passes.
  await pass(10 * 60);
  assert.deepEqual([states, relay.sockets.length], [['connecting', 'online'], 1]);
  relay.sockets[0].silent = true;
  await pass(60);
  assert.equal(relay.sockets[0].closed, true);
  await pass(2);
  assert.deepEqual(states, ['connecting', 'online', 'connecting', 'online']);
  assert.equal(relay.sockets.length, 2);
  assert.equal(link.send({ t: 'send' }), true);
  assert.equal(relay.sockets[1].sent.at(-1), 'send');
});

test('a phone notices a relay that is open but silent, and can follow again', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const relay = silentRelay(({ t }) =>
    t === 'hello' ? { t: 'ready', online: true } : t === 'ping' && { t: 'pong' },
  );
  const client = new RemoteClient(
    'wss://relay.test/v1/device/room',
    { deviceId: randomUUID(), key: toBase64Url(randomBytes(32)), desktop: 'Desk' },
    { socket: relay.socket },
  );
  const pass = async (seconds: number) => {
    for (let second = 0; second < seconds; second++) {
      t.mock.timers.tick(1000);
      await settled();
    }
  };
  const follow = () => {
    const state = { ended: '' };
    client
      .events(() => {})
      .then(
        () => (state.ended = 'ended'),
        (error: RemoteCallError) => (state.ended = error.code),
      );
    return state;
  };
  const first = follow();
  await settled();
  await pass(10 * 60);
  assert.deepEqual([first.ended, relay.sockets.length], ['', 1]);
  relay.sockets[0].silent = true;
  await pass(60);
  assert.deepEqual([first.ended, relay.sockets[0].closed], ['NETWORK', true]);
  const again = follow();
  await settled();
  await pass(60);
  assert.deepEqual([again.ended, relay.sockets.length], ['', 2]);
  assert.ok(relay.sockets[1].sent.includes('msg'));
  client.close();
  await settled();
  assert.equal(again.ended, 'ABORTED');
});

test('a device’s fourth stream of events ends its oldest, and no other device’s', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const streams: { name: string; heard: string[]; ended?: string }[] = [];
  const follow = async (name: string, client: RemoteClient) => {
    const stream: (typeof streams)[number] = { name, heard: [] };
    streams.push(stream);
    let ready = false;
    client
      .events((event) => {
        if (event.type === 'ready') ready = true;
        else if (event.type === 'agent') stream.heard.push(event.event.text);
      })
      .then(
        () => (stream.ended = 'ended'),
        (error: RemoteCallError) => (stream.ended = error.code),
      );
    await until(() => ready, `the stream ${name}`);
  };
  const say = async (text: string, ended: string[]) => {
    lab.service.onAgentEvent({ runId: 'run', scopeId: lab.vault, type: 'text', text });
    const open = streams.filter(({ name }) => !ended.includes(name));
    await until(() => open.every(({ heard }) => heard.includes(text)), text);
    assert.deepEqual(
      streams.filter((stream) => stream.ended).map(({ name, ended }) => [name, ended]),
      ended.map((name) => [name, 'ended']),
      text,
    );
  };
  const other = await lab.paired('Other phone');
  const phone = await lab.paired();
  // The other device's is the oldest of all.
  await follow('other', other);
  for (const name of ['first', 'second', 'third']) await follow(name, phone);
  await say('three', []);
  await follow('fourth', phone);
  await say('four', ['first']);
  await follow('fifth', phone);
  await say('five', ['first', 'second']);
  assert.deepEqual(streams.find(({ name }) => name === 'first')!.heard, ['three']);
  other.close();
  phone.close();
});

test('a phone shows no event after one that was dropped, repeated or moved on the way', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const { base, credential } = await lab.paired();
  /** Each case: the order the lines arrive in, line 0 being `ready`, and what the phone shows. */
  const cases: { name: string; arrive: number[]; renumbered?: boolean; shown: string[] }[] = [
    { name: 'as sent', arrive: [0, 1, 2, 3], shown: ['one', 'two', 'three'] },
    { name: 'dropped', arrive: [0, 2, 3], shown: [] },
    { name: 'repeated', arrive: [0, 1, 1, 2, 3], shown: ['one'] },
    { name: 'moved', arrive: [0, 2, 1, 3], shown: [] },
    // The numbers are in the clear; the seal of a line is good for its own place only.
    { name: 'moved and renumbered', arrive: [0, 2, 1, 3], renumbered: true, shown: [] },
  ];
  for (const { name, arrive, renumbered, shown } of cases) {
    const lines: string[] = [];
    let hand!: (line: string) => void;
    const client = new RemoteClient(base, credential, {
      ...lab.client,
      // The connection as it is, with the stream's lines held back.
      socket: (url) => {
        const socket = lab.client.socket(url);
        return new Proxy(socket, {
          get: (target, key) => {
            const value = Reflect.get(target, key) as unknown;
            return typeof value === 'function' ? value.bind(target) : value;
          },
          set: (target, key, value) => {
            if (key !== 'onmessage') return Reflect.set(target, key, value);
            hand = (line) => value({ data: line });
            target.onmessage = (event) => {
              const line = String(event.data);
              const frame = JSON.parse(line) as { t: string; data?: string };
              if (frame.t === 'msg' && JSON.parse(frame.data!).type === 'event') lines.push(line);
              else hand(line);
            };
            return true;
          },
        });
      },
    });
    const seen: string[] = [];
    const stop = new AbortController();
    const stream = client.events(
      (event) => event.type === 'agent' && seen.push(event.event.text),
      stop.signal,
    );
    const ended = stream.then(
      () => 'ended',
      (error: RemoteCallError) => error.code,
    );
    await until(() => lines.length === 1, 'the stream');
    for (const text of ['one', 'two', 'three'])
      lab.service.onAgentEvent({
        runId: randomUUID(),
        scopeId: lab.vault,
        conversationId: lab.conversationId,
        type: 'text',
        text,
      });
    await until(() => lines.length === 4, 'the events');
    for (const [place, line] of arrive.entries()) {
      const frame = JSON.parse(lines[line]) as { data: string };
      if (renumbered) frame.data = JSON.stringify({ ...JSON.parse(frame.data), seq: place });
      hand(JSON.stringify(frame));
    }
    // A line that was refused has ended the stream by now; otherwise it ends here.
    stop.abort();
    assert.equal(await ended, name === 'as sent' ? 'ABORTED' : 'UNREADABLE', name);
    assert.deepEqual(seen, shown, name);
    client.close();
  }
});

test('a captured subscription to the events cannot be used again', async (t) => {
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
  socket.send(subscribe);
  await until(() => socket.answers().some((answer) => answer.type === 'error'), 'the refusal');
  const [first, refusal] = socket.answers() as [
    { type: string; stream: string },
    { error: { code: string } },
  ];
  assert.equal(first.type, 'event');
  assert.equal(first.stream, call.id);
  assert.equal(refusal.error.code, 'CONFLICT');
  // Nor after five hundred other calls, while it is still valid.
  for (let sent = 0; sent < 500; sent++) {
    lab.clock.set(lab.clock.get() + 50);
    await client.call('conversations', { scopeId: lab.vault });
  }
  socket.send(subscribe);
  await until(() => socket.answers().length === 3, 'the last answer');
  assert.equal(socket.answers()[2].type, 'error');
  socket.close();
  client.close();
});

test('a subscription to the events is taken only within five minutes of its writing', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const { base, credential } = await lab.paired();
  const minutes = 60_000;
  const cases: [says: string, skew: number, taken: boolean][] = [
    ['five minutes old', -5 * minutes, true],
    ['older', -5 * minutes - 1, false],
    ['five minutes ahead', 5 * minutes, true],
    ['further ahead', 5 * minutes + 1, false],
  ];
  for (const [says, skew, taken] of cases) {
    const client = new RemoteClient(base, credential, {
      ...lab.client,
      now: () => lab.clock.get() + skew,
    });
    const received: RemoteEvent[] = [];
    const stop = new AbortController();
    const ended = client
      .events((event) => {
        received.push(event);
        stop.abort();
      }, stop.signal)
      .then(
        () => 'ended',
        (error: RemoteCallError) => error.code,
      );
    assert.equal(await ended, taken ? 'ABORTED' : 'INVALID_REQUEST', says);
    assert.deepEqual(
      received.map((event) => event.type),
      taken ? ['ready'] : [],
      says,
    );
    client.close();
  }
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

test('a phone sees each workspace and the conversations of the irori agent there', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const hello = await client.call('hello', {});
  assert.deepEqual(hello.workspaces, [
    { id: lab.workspace, name: 'Lab', scopeIds: [lab.vault, lab.sshVault], iroriAgentReady: true },
  ]);
  assert.deepEqual(
    hello.vaults.map((vault) => vault.host),
    [undefined, 'box'],
  );
  assert.deepEqual(hello.iroriAgent, { scopeId: lab.iroriAgent, ready: true });

  // The list needs a workspace, and one that exists.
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
  client.close();
});

test('a client from before workspaces reads an irori agent conversation without naming its workspace', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const old = await client.call('conversation', {
    scopeId: lab.iroriAgent,
    conversationId: lab.iroriConversationId,
  });
  assert.equal(old.summary?.title, 'Workspace thread');
  await assert.rejects(
    client.call('conversation', { scopeId: lab.iroriAgent, conversationId: randomUUID() }),
    code('NOT_FOUND'),
  );
  client.close();
});

test('the irori agent works for a phone in full access with every vault of its workspace, and there only', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  const events: RemoteEvent[] = [];
  const abort = new AbortController();
  const stream = client.events((event) => events.push(event), abort.signal).catch(() => {});
  await until(() => events.some((event) => event.type === 'ready'), 'stream ready');

  // A conversation of a vault is not one of the irori agent's, to stop.
  await assert.rejects(
    client.call('cancel', {
      scopeId: lab.iroriAgent,
      workspaceId: lab.workspace,
      conversationId: lab.conversationId,
    }),
    code('NOT_FOUND'),
  );
  assert.deepEqual(lab.calls.cancel, []);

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

  // What waits behind a run keeps the workspace, and goes when the run completes.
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

  // What a handed vault's agent asks is told by its own run, and not again by the irori agent's.
  lab.service.onAgentEvent(
    {
      runId,
      scopeId: lab.iroriAgent,
      conversationId: lab.iroriConversationId,
      agent: 'codex',
      type: 'question',
      text: 'Which draft?',
      requestId: randomUUID(),
      delegate: { scopeId: lab.sshVault, task: 'task', state: 'working' },
    },
    lab.workspace,
  );
  const waiting = (await client.call('hello', {})).activity.requests;
  assert.ok(waiting.every((item) => item.text !== 'Which draft?'));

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
  abort.abort();
  await stream;
  client.close();
});

test('an irori agent that is not set up is not started from a phone', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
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
  assert.deepEqual(lab.calls.start, []);
  client.close();
});

test('a vault on an SSH host is worked with like the others while its host can be reached', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const client = await lab.paired();
  assert.deepEqual(await client.call('conversations', { scopeId: lab.sshVault }), { rows: [] });
  // Which CLIs the host has is the host's to say: this computer has no Claude Code.
  const started = await client.call('send', {
    scopeId: lab.sshVault,
    agent: 'claude',
    prompt: 'Work there',
  });
  assert.equal(started.queued, false);
  assert.equal(lab.calls.start.at(-1)?.scopeId, lab.sshVault);
  assert.equal(lab.calls.start.at(-1)?.access, 'default');
  const requestId = randomUUID();
  lab.service.onAgentEvent({
    runId: randomUUID(),
    scopeId: lab.sshVault,
    conversationId: started.conversationId,
    agent: 'claude',
    type: 'permission',
    text: 'Write a file?',
    requestId,
  });
  // A host that cannot be reached says so, and nothing is started or answered.
  lab.state.hostDown = true;
  const away = { code: 'UNAVAILABLE', message: 'The host is away.' };
  await assert.rejects(client.call('conversations', { scopeId: lab.sshVault }), away);
  await assert.rejects(
    client.call('send', { scopeId: lab.sshVault, agent: 'claude', prompt: 'Again' }),
    away,
  );
  await assert.rejects(client.call('respond', { requestId, allow: true }), away);
  assert.equal(lab.calls.start.length, 1);
  assert.equal(lab.calls.respond.length, 0);
  lab.state.hostDown = false;
  await client.call('respond', { requestId, allow: true });
  assert.equal(lab.calls.respond.length, 1);
  // One asked before irori started here is known from the conversation, and answered from there.
  const earlier = randomUUID();
  await assert.rejects(client.call('respond', { requestId: earlier, allow: true }));
  lab.state.running = true;
  lab.state.requests = [
    {
      runId: randomUUID(),
      scopeId: lab.sshVault,
      conversationId: lab.conversationId,
      agent: 'claude',
      type: 'permission',
      text: 'Write another?',
      requestId: earlier,
    },
  ];
  await client.call('conversation', {
    scopeId: lab.vault,
    conversationId: lab.conversationId,
  });
  await client.call('respond', { requestId: earlier, allow: true });
  assert.equal(lab.calls.respond.length, 2);
  client.close();
});
