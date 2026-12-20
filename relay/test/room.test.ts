import { describe, expect, it } from 'vitest';
import { CLOSE, KEEPALIVE, KEYS, LIMITS } from '../src/room';
import { FakeRelay, entry, sha256, token } from './fake-room';

describe('host', () => {
  it('claims an empty room with its token and refuses another token', async () => {
    const relay = new FakeRelay();
    const hostToken = token();
    const host = await relay.host(hostToken);
    expect(host.take()).toEqual([{ t: 'ready', devices: [] }]);
    expect(JSON.parse(relay.store.get(KEYS.host)!)).toBe(await sha256(hostToken));

    const intruder = await relay.host(token());
    expect(intruder.closedWith?.code).toBe(CLOSE.unauthorized);
    expect(intruder.frames()).toEqual([]);
    expect(host.closedWith).toBeUndefined();
    expect(JSON.parse(relay.store.get(KEYS.host)!)).toBe(await sha256(hostToken));
  });

  it('is replaced by a new connection with the same token', async () => {
    const relay = new FakeRelay();
    const hostToken = token();
    const deviceToken = token();
    const first = await relay.host(hostToken, [await entry('phone', deviceToken)]);
    const device = await relay.device(deviceToken);
    device.take();

    const second = await relay.host(hostToken, [await entry('phone', deviceToken)]);
    expect(first.closedWith).toEqual({ code: CLOSE.replaced, reason: 'replaced' });
    expect(second.take()).toEqual([
      { t: 'ready', devices: [{ conn: device.conn, id: 'phone', kind: 'device' }] },
    ]);
    // The device hears that the host is online, never that it went away.
    expect(device.take()).toEqual([{ t: 'online' }]);
    relay.room.closed(first);
    expect(device.take()).toEqual([]);
  });

  it('closes on an invalid hello', async () => {
    const relay = new FakeRelay();
    const good = await entry('a', token());
    const hellos: unknown[] = [
      { t: 'hello', token: 'short', allow: [] },
      { t: 'hello', token: token() },
      { t: 'hello', token: token(), allow: [{ ...good, kind: 'other' }] },
      { t: 'hello', token: token(), allow: [{ ...good, id: 'x'.repeat(65) }] },
      { t: 'hello', token: token(), allow: [{ ...good, hash: 'abc' }] },
      { t: 'hello', token: token(), allow: [{ ...good, expires: 'soon' }] },
      { t: 'hello', token: token(), allow: [good, good] },
      {
        t: 'hello',
        token: token(),
        allow: Array.from({ length: 17 }, (_, i) => ({ ...good, id: `d${i}` })),
      },
      { t: 'send', conn: 'x', data: 'y' },
      'not json',
    ];
    for (const hello of hellos) {
      const host = await relay.connect('host');
      await relay.send(host, hello);
      expect(host.closedWith?.code, JSON.stringify(hello)).toBe(CLOSE.unauthorized);
    }
    expect(relay.store.has(KEYS.host)).toBe(false);
  });

  it('accepts sixteen entries with expiry times', async () => {
    const relay = new FakeRelay();
    const allow = await Promise.all(
      Array.from({ length: 16 }, (_, i) => entry(`d${i}`, token(), 'pairing', relay.clock + i)),
    );
    const host = await relay.host(token(), allow);
    expect(host.take()).toEqual([{ t: 'ready', devices: [] }]);
    expect(JSON.parse(relay.store.get(KEYS.allow)!)).toEqual(allow);
  });

  it('keeps only the known fields of an entry', async () => {
    const relay = new FakeRelay();
    const allowed = await entry('phone', token());
    await relay.host(token(), [{ ...allowed, extra: 'x'.repeat(100) }]);
    expect(JSON.parse(relay.store.get(KEYS.allow)!)).toEqual([allowed]);
  });
});

describe('device', () => {
  it('authenticates with an allowed token and is announced to the host', async () => {
    const relay = new FakeRelay();
    const deviceToken = token();
    const host = await relay.host(token(), [await entry('phone', deviceToken)]);
    host.take();
    const device = await relay.device(deviceToken);
    expect(device.take()).toEqual([{ t: 'ready', online: true }]);
    expect(device.getAttachment()).toMatchObject({
      role: 'device',
      state: 'ready',
      id: 'phone',
      kind: 'device',
    });
    expect(host.take()).toEqual([{ t: 'open', conn: device.conn, id: 'phone', kind: 'device' }]);
  });

  it('is refused with an unknown, invalid or expired token', async () => {
    const relay = new FakeRelay();
    const pairingToken = token();
    const host = await relay.host(token(), [
      await entry('pair-1', pairingToken, 'pairing', relay.clock + 1000),
    ]);
    host.take();

    for (const hello of [
      { t: 'hello', token: token() },
      { t: 'hello', token: 'x'.repeat(15) },
      { t: 'hello', token: 'x'.repeat(129) },
      { t: 'hello', token: 'not base64url!!!!!' },
      { t: 'msg', data: 'x' },
    ]) {
      const device = await relay.connect('device');
      await relay.send(device, hello);
      expect(device.closedWith?.code, JSON.stringify(hello)).toBe(CLOSE.unauthorized);
    }

    const before = await relay.device(pairingToken);
    expect(before.take()).toEqual([{ t: 'ready', online: true }]);
    expect(host.take()).toEqual([{ t: 'open', conn: before.conn, id: 'pair-1', kind: 'pairing' }]);

    relay.clock += 1000;
    const after = await relay.device(pairingToken);
    expect(after.closedWith?.code).toBe(CLOSE.unauthorized);
    expect(host.take()).toEqual([]);
  });

  it('waits for an offline host and hears when it comes online', async () => {
    const relay = new FakeRelay();
    const hostToken = token();
    const deviceToken = token();
    const host = await relay.host(hostToken, [await entry('phone', deviceToken)]);
    relay.peerClose(host);

    const device = await relay.device(deviceToken);
    expect(device.take()).toEqual([{ t: 'ready', online: false }]);
    await relay.send(device, { t: 'msg', data: 'sealed' });
    expect(device.take()).toEqual([{ t: 'offline' }]);

    const back = await relay.host(hostToken, [await entry('phone', deviceToken)]);
    expect(back.take()).toEqual([
      { t: 'ready', devices: [{ conn: device.conn, id: 'phone', kind: 'device' }] },
    ]);
    expect(device.take()).toEqual([{ t: 'online' }]);

    relay.peerClose(back);
    expect(device.take()).toEqual([{ t: 'offline' }]);
  });

  it('accepts at most 32 connections in a room', async () => {
    const relay = new FakeRelay();
    const deviceToken = token();
    await relay.host(token(), [await entry('phone', deviceToken)]);
    for (let i = 0; i < LIMITS.devices; i++) {
      const device = await relay.device(deviceToken);
      expect(device.closedWith).toBeUndefined();
    }
    const extra = await relay.device(deviceToken);
    expect(extra.closedWith?.code).toBe(CLOSE.tooMany);
  });
});

describe('forwarding', () => {
  async function pair() {
    const relay = new FakeRelay();
    const phoneToken = token();
    const pageToken = token();
    const host = await relay.host(token(), [
      await entry('phone', phoneToken),
      await entry('pair-7', pageToken, 'pairing', relay.clock + 60_000),
    ]);
    const phone = await relay.device(phoneToken);
    const page = await relay.device(pageToken);
    host.take();
    phone.take();
    page.take();
    return { relay, host, phone, page };
  }

  it('carries device frames to the host with their connection', async () => {
    const { relay, host, phone, page } = await pair();
    // `data` is opaque: not JSON, and passed on exactly.
    await relay.send(phone, { t: 'msg', data: 'sealed:{"not":"parsed"}\u3042' });
    await relay.send(page, { t: 'msg', data: '' });
    expect(host.take()).toEqual([
      {
        t: 'msg',
        conn: phone.conn,
        id: 'phone',
        kind: 'device',
        data: 'sealed:{"not":"parsed"}\u3042',
      },
      { t: 'msg', conn: page.conn, id: 'pair-7', kind: 'pairing', data: '' },
    ]);
  });

  it('carries host frames to one device', async () => {
    const { relay, host, phone, page } = await pair();
    await relay.send(host, { t: 'send', conn: phone.conn, data: 'reply' });
    expect(phone.take()).toEqual([{ t: 'msg', data: 'reply' }]);
    expect(page.take()).toEqual([]);
    expect(host.take()).toEqual([]);
  });

  it('answers a send to an unknown connection with gone', async () => {
    const { relay, host } = await pair();
    await relay.send(host, { t: 'send', conn: 'nobody', data: 'x' });
    expect(host.take()).toEqual([{ t: 'gone', conn: 'nobody' }]);
  });

  it('tells the host when a device goes, once', async () => {
    const { relay, host, phone } = await pair();
    relay.peerClose(phone);
    relay.room.closed(phone);
    expect(host.take()).toEqual([{ t: 'gone', conn: phone.conn }]);
    await relay.send(host, { t: 'send', conn: phone.conn, data: 'late' });
    expect(host.take()).toEqual([{ t: 'gone', conn: phone.conn }]);
  });

  it('drops a device for the host', async () => {
    const { relay, host, phone } = await pair();
    await relay.send(host, { t: 'drop', conn: phone.conn });
    expect(phone.closedWith).toEqual({ code: CLOSE.normal, reason: 'dropped' });
    expect(host.take()).toEqual([{ t: 'gone', conn: phone.conn }]);
    // The platform's later close event does not repeat it.
    relay.room.closed(phone);
    expect(host.take()).toEqual([]);
    await relay.send(host, { t: 'drop', conn: phone.conn });
    expect(host.take()).toEqual([{ t: 'gone', conn: phone.conn }]);
  });

  it('answers malformed host frames with an error and keeps the socket', async () => {
    const { relay, host } = await pair();
    for (const frame of [
      'not json',
      '[]',
      '{"no":"type"}',
      { t: 'unknown' },
      { t: 'send', conn: 'x' },
      { t: 'send', conn: 'x', data: 3 },
      { t: 'drop' },
      { t: 'allow', id: 'x' },
      { t: 'revoke' },
      { t: 'hello', token: token(), allow: [] },
    ]) {
      await relay.send(host, frame);
      const frames = host.take();
      expect(frames, JSON.stringify(frame)).toHaveLength(1);
      expect(frames[0]).toMatchObject({ t: 'error', message: expect.any(String) });
    }
    expect(host.closedWith).toBeUndefined();
  });

  it('answers unexpected device frames with an error and keeps the socket', async () => {
    const { relay, host, phone } = await pair();
    for (const frame of ['not json', { t: 'hello', token: token() }, { t: 'msg' }, { t: 'x' }]) {
      await relay.send(phone, frame);
      expect(phone.take(), JSON.stringify(frame)).toEqual([
        { t: 'error', message: expect.any(String) },
      ]);
    }
    expect(phone.closedWith).toBeUndefined();
    expect(host.take()).toEqual([]);
  });

  it('answers a keepalive that reaches it', async () => {
    const { relay, host, phone } = await pair();
    await relay.send(host, KEEPALIVE.request);
    await relay.send(phone, KEEPALIVE.request);
    const waiting = await relay.connect('device');
    await relay.send(waiting, KEEPALIVE.request);
    expect([host.take(), phone.take(), waiting.take()]).toEqual([
      [{ t: 'pong' }],
      [{ t: 'pong' }],
      [{ t: 'pong' }],
    ]);
    expect(waiting.getAttachment()?.state).toBe('hello');
  });

  it('keeps routing after hibernation', async () => {
    const { relay, host, phone } = await pair();
    relay.hibernate();
    await relay.send(phone, { t: 'msg', data: 'after' });
    expect(host.take()).toEqual([
      { t: 'msg', conn: phone.conn, id: 'phone', kind: 'device', data: 'after' },
    ]);
    await relay.send(host, { t: 'send', conn: phone.conn, data: 'back' });
    expect(phone.take()).toEqual([{ t: 'msg', data: 'back' }]);
  });
});

describe('allow list', () => {
  it('closes devices a new hello leaves out, without telling the new host', async () => {
    const relay = new FakeRelay();
    const hostToken = token();
    const keptToken = token();
    const removedToken = token();
    const first = await relay.host(hostToken, [
      await entry('kept', keptToken),
      await entry('removed', removedToken),
    ]);
    const kept = await relay.device(keptToken);
    const removed = await relay.device(removedToken);
    first.take();

    const second = await relay.host(hostToken, [await entry('kept', keptToken)]);
    expect(removed.closedWith?.code).toBe(CLOSE.revoked);
    expect(kept.closedWith).toBeUndefined();
    expect(second.take()).toEqual([
      { t: 'ready', devices: [{ conn: kept.conn, id: 'kept', kind: 'device' }] },
    ]);
    expect(first.take()).toEqual([]);
  });

  it('closes a device whose token the host replaced', async () => {
    const relay = new FakeRelay();
    const oldToken = token();
    const newToken = token();
    const host = await relay.host(token(), [await entry('phone', oldToken)]);
    const device = await relay.device(oldToken);
    host.take();

    await relay.send(host, { t: 'allow', ...(await entry('phone', newToken)) });
    expect(device.closedWith?.code).toBe(CLOSE.revoked);
    expect(host.take()).toEqual([{ t: 'gone', conn: device.conn }]);
    expect((await relay.device(oldToken)).closedWith?.code).toBe(CLOSE.unauthorized);
    expect((await relay.device(newToken)).closedWith).toBeUndefined();
  });

  it('adds entries up to sixteen', async () => {
    const relay = new FakeRelay();
    const host = await relay.host(token());
    host.take();
    for (let i = 0; i < LIMITS.allowEntries; i++)
      await relay.send(host, { t: 'allow', ...(await entry(`d${i}`, token())) });
    expect(host.take()).toEqual([]);
    // Replacing an existing id fits; a seventeenth id does not.
    await relay.send(host, { t: 'allow', ...(await entry('d0', token())) });
    expect(host.take()).toEqual([]);
    await relay.send(host, { t: 'allow', ...(await entry('d16', token())) });
    expect(host.take()).toEqual([{ t: 'error', message: expect.stringContaining('16') }]);
    expect(JSON.parse(relay.store.get(KEYS.allow)!)).toHaveLength(16);
  });

  it('revokes a device and its open connections', async () => {
    const relay = new FakeRelay();
    const deviceToken = token();
    const otherToken = token();
    const host = await relay.host(token(), [
      await entry('phone', deviceToken),
      await entry('tablet', otherToken),
    ]);
    const a = await relay.device(deviceToken);
    const b = await relay.device(deviceToken);
    const other = await relay.device(otherToken);
    host.take();

    await relay.send(host, { t: 'revoke', id: 'phone' });
    expect(a.closedWith?.code).toBe(CLOSE.revoked);
    expect(b.closedWith?.code).toBe(CLOSE.revoked);
    expect(other.closedWith).toBeUndefined();
    expect(host.take()).toEqual([
      { t: 'gone', conn: a.conn },
      { t: 'gone', conn: b.conn },
    ]);
    expect((await relay.device(deviceToken)).closedWith?.code).toBe(CLOSE.unauthorized);
  });
});

describe('limits', () => {
  async function room() {
    const relay = new FakeRelay();
    const deviceToken = token();
    const host = await relay.host(token(), [await entry('phone', deviceToken)]);
    const device = await relay.device(deviceToken);
    host.take();
    device.take();
    relay.clock += 1000; // refills the token the hello took
    return { relay, host, device };
  }

  it('closes a device frame over 256 KiB, counted in UTF-8 bytes', async () => {
    const { relay, host, device } = await room();
    const envelope = JSON.stringify({ t: 'msg', data: '' }).length;
    await relay.send(device, { t: 'msg', data: 'x'.repeat(LIMITS.deviceFrameBytes - envelope) });
    expect(host.take()).toHaveLength(1);
    expect(device.closedWith).toBeUndefined();

    // Fewer characters than the limit, but three bytes each.
    const wide = '\u3042'.repeat(Math.ceil(LIMITS.deviceFrameBytes / 3));
    await relay.send(device, { t: 'msg', data: wide });
    expect(device.closedWith?.code).toBe(CLOSE.tooLarge);
    expect(host.take()).toEqual([{ t: 'gone', conn: device.conn }]);
  });

  it('refuses a host frame over 4 MiB and keeps the socket', async () => {
    const { relay, host, device } = await room();
    await relay.send(host, {
      t: 'send',
      conn: device.conn,
      data: 'x'.repeat(LIMITS.hostFrameBytes),
    });
    expect(host.take()).toEqual([{ t: 'error', message: 'frame too large' }]);
    expect(device.take()).toEqual([]);
    expect(host.closedWith).toBeUndefined();

    await relay.send(host, { t: 'send', conn: device.conn, data: 'x'.repeat(3 * 1024 * 1024) });
    expect(device.take()).toHaveLength(1);
  });

  it('closes a device that sends faster than its bucket refills', async () => {
    const { relay, host, device } = await room();
    for (let i = 0; i < LIMITS.deviceBurst; i++)
      await relay.send(device, { t: 'msg', data: `${i}` });
    expect(host.take()).toHaveLength(LIMITS.deviceBurst);

    relay.clock += 500; // ten tokens back
    for (let i = 0; i < 10; i++) await relay.send(device, { t: 'msg', data: `${i}` });
    expect(device.closedWith).toBeUndefined();
    await relay.send(device, { t: 'msg', data: 'one too many' });
    expect(device.closedWith?.code).toBe(CLOSE.tooMany);
    expect(host.take()).toEqual([
      ...Array.from({ length: 10 }, (_, i) => expect.objectContaining({ data: `${i}` })),
      { t: 'gone', conn: device.conn },
    ]);
  });

  it('closes on a binary frame', async () => {
    const { relay, host, device } = await room();
    await relay.room.message(device, new ArrayBuffer(4));
    expect(device.closedWith?.code).toBe(CLOSE.binary);
    await relay.room.message(host, new Uint8Array(4));
    expect(host.closedWith?.code).toBe(CLOSE.binary);
  });
});

describe('hello timeout', () => {
  it('closes sockets still without a hello after ten seconds', async () => {
    const relay = new FakeRelay();
    const start = relay.clock;
    const early = await relay.connect('device');
    expect(relay.alarmAt).toBe(start + LIMITS.helloTimeoutMs);
    await relay.tick(4000);
    const late = await relay.connect('host');
    expect(relay.alarmAt).toBe(start + LIMITS.helloTimeoutMs);

    await relay.tick(6000);
    expect(early.closedWith).toEqual({ code: CLOSE.helloTimeout, reason: 'hello timeout' });
    expect(late.closedWith).toBeUndefined();
    expect(relay.alarmAt).toBe(start + 4000 + LIMITS.helloTimeoutMs);

    await relay.tick(4000);
    expect(late.closedWith?.code).toBe(CLOSE.helloTimeout);
    expect(relay.alarmAt).toBeNull();
  });

  it('leaves authenticated sockets alone', async () => {
    const relay = new FakeRelay();
    const host = await relay.host(token());
    await relay.tick(LIMITS.helloTimeoutMs);
    expect(host.closedWith).toBeUndefined();
    expect(relay.alarmAt).toBeNull();
  });

  it('refuses a hello that arrives after the timeout before the alarm runs', async () => {
    const relay = new FakeRelay();
    const socket = await relay.connect('host');
    relay.clock += LIMITS.helloTimeoutMs;
    await relay.send(socket, { t: 'hello', token: token(), allow: [] });
    expect(socket.closedWith?.code).toBe(CLOSE.helloTimeout);
    expect(relay.store.has(KEYS.host)).toBe(false);
  });

  it('does not finish a hello for a socket that closed meanwhile', async () => {
    const relay = new FakeRelay();
    const socket = await relay.connect('host');
    const pending = relay.send(socket, { t: 'hello', token: token(), allow: [] });
    relay.peerClose(socket);
    await pending;
    expect(socket.frames()).toEqual([]);
    expect(socket.getAttachment()?.state).toBe('closed');
    expect(relay.store.has(KEYS.host)).toBe(false);
  });
});
