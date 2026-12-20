// The Worker and its Durable Object in workerd, over real WebSockets.
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { RelayRoom } from '../src/index';
import { CLOSE, KEYS, LIMITS, type Attachment, type Entry } from '../src/room';

const BASE = 'https://relay.test';

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return base64url(new Uint8Array(digest));
}

const random = (bytes: number) => base64url(crypto.getRandomValues(new Uint8Array(bytes)));
const hostId = () => random(16);
const token = () => random(32);

function request(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(new Request(`${BASE}${path}`, init));
}

type Frame = Record<string, unknown>;

class Client {
  private readonly queue: string[] = [];
  private readonly waiters: ((text: string) => void)[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;

  constructor(readonly ws: WebSocket) {
    ws.accept();
    ws.addEventListener('message', (event) => {
      const text = typeof event.data === 'string' ? event.data : '<binary>';
      const waiter = this.waiters.shift();
      if (waiter) waiter(text);
      else this.queue.push(text);
    });
    this.closed = new Promise((resolve) =>
      ws.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason })),
    );
  }

  send(frame: Frame | string): void {
    this.ws.send(typeof frame === 'string' ? frame : JSON.stringify(frame));
  }

  async next(): Promise<Frame> {
    const queued = this.queue.shift();
    if (queued !== undefined) return JSON.parse(queued) as Frame;
    const text = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no frame within 5 s')), 5000);
      this.waiters.push((value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
    return JSON.parse(text) as Frame;
  }

  async closedWith(): Promise<{ code: number; reason: string }> {
    return Promise.race([
      this.closed,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('not closed within 5 s')), 5000),
      ),
    ]);
  }
}

async function connect(
  role: 'host' | 'device',
  id: string,
  headers: Record<string, string> = {},
): Promise<Client> {
  const response = await request(`/v1/${role}/${id}`, {
    headers: { Upgrade: 'websocket', ...headers },
  });
  expect(response.status).toBe(101);
  return new Client(response.webSocket!);
}

async function host(id: string, hostToken: string, allow: Entry[]): Promise<Client> {
  const client = await connect('host', id);
  client.send({ t: 'hello', token: hostToken, allow });
  return client;
}

async function device(id: string, deviceToken: string): Promise<Client> {
  const client = await connect('device', id);
  client.send({ t: 'hello', token: deviceToken });
  return client;
}

const stub = (id: string) => env.ROOMS.get(env.ROOMS.idFromName(id));

describe('routing', () => {
  it('answers the root and nothing else', async () => {
    const root = await request('/');
    expect(root.status).toBe(200);
    expect(root.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(await root.text()).toBe('irori relay\n');

    const id = hostId();
    for (const path of [
      '/nope',
      '/v1/host',
      '/v1/host/',
      '/v1/host/short',
      `/v1/host/${id}x`,
      `/v1/host/${id.slice(0, 21)}+`,
      `/v1/host/${id}/more`,
      `/v1/other/${id}`,
    ]) {
      const response = await request(path, { headers: { Upgrade: 'websocket' } });
      expect(response.status, path).toBe(404);
      await response.arrayBuffer();
    }
    const post = await request('/', { method: 'POST' });
    expect(post.status).toBe(404);
    await post.arrayBuffer();
  });

  it('asks for an upgrade on the WebSocket routes', async () => {
    for (const role of ['host', 'device']) {
      const response = await request(`/v1/${role}/${hostId()}`);
      expect(response.status).toBe(426);
      expect(response.headers.get('Upgrade')).toBe('websocket');
      await response.arrayBuffer();
    }
  });

  it('admits only the allowed origins, and the native apps, on the device route', async () => {
    const id = hostId();
    const status = async (role: string, origin?: string) => {
      const headers: Record<string, string> = { Upgrade: 'websocket' };
      if (origin !== undefined) headers.Origin = origin;
      const response = await request(`/v1/${role}/${id}`, { headers });
      response.webSocket?.accept();
      response.webSocket?.close(1000, 'done');
      return response.status;
    };
    expect(env.ALLOWED_ORIGINS).toBe('https://irori-ai.com');
    expect(await status('device')).toBe(101);
    expect(await status('device', 'https://irori-ai.com')).toBe(101);
    expect(await status('device', 'https://irori-ai.com.example')).toBe(403);
    expect(await status('device', 'http://irori-ai.com')).toBe(403);
    expect(await status('device', 'null')).toBe(403);
    // React Native's WebSocket sends the relay's own origin, where no page is served.
    expect(await status('device', BASE)).toBe(101);
    expect(await status('host', BASE)).toBe(403);
    expect(await status('host')).toBe(101);
    expect(await status('host', 'https://irori-ai.com')).toBe(403);
  });
});

describe('room', () => {
  it('relays between a host and a device, across hibernation', async () => {
    const id = hostId();
    const hostToken = token();
    const deviceToken = token();
    const entry: Entry = { id: 'phone', kind: 'device', hash: await sha256(deviceToken) };

    const desktop = await host(id, hostToken, [entry]);
    expect(await desktop.next()).toEqual({ t: 'ready', devices: [] });

    const phone = await device(id, deviceToken);
    expect(await phone.next()).toEqual({ t: 'ready', online: true });
    const opened = await desktop.next();
    expect(opened).toEqual({ t: 'open', conn: expect.any(String), id: 'phone', kind: 'device' });
    const conn = opened.conn as string;

    phone.send({ t: 'msg', data: 'sealed-call' });
    expect(await desktop.next()).toEqual({
      t: 'msg',
      conn,
      id: 'phone',
      kind: 'device',
      data: 'sealed-call',
    });
    desktop.send({ t: 'send', conn, data: 'sealed-reply' });
    expect(await phone.next()).toEqual({ t: 'msg', data: 'sealed-reply' });

    // The room's state is in storage and in the sockets' attachments, not in the object.
    await runInDurableObject(stub(id), async (_instance: RelayRoom, state) => {
      expect(await state.storage.get(KEYS.host)).toBe(await sha256(hostToken));
      expect(await state.storage.get(KEYS.allow)).toEqual([entry]);
      const attachments = state
        .getWebSockets()
        .map((ws) => ws.deserializeAttachment() as Attachment);
      expect(attachments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ role: 'host', state: 'ready' }),
          expect.objectContaining({ role: 'device', state: 'ready', conn, id: 'phone' }),
        ]),
      );
    });

    type Marked = { marker?: string };
    await runInDurableObject(stub(id), (instance: RelayRoom) => {
      (instance as unknown as Marked).marker = 'before eviction';
    });
    await evictDurableObject(stub(id));

    phone.send({ t: 'msg', data: 'after-eviction' });
    expect(await desktop.next()).toEqual({
      t: 'msg',
      conn,
      id: 'phone',
      kind: 'device',
      data: 'after-eviction',
    });
    desktop.send({ t: 'send', conn, data: 'still-here' });
    expect(await phone.next()).toEqual({ t: 'msg', data: 'still-here' });
    // A fresh instance handled those frames.
    await runInDurableObject(stub(id), (instance: RelayRoom) => {
      expect((instance as unknown as Marked).marker).toBeUndefined();
    });

    // Keepalives are answered by the runtime.
    phone.send('{"t":"ping"}');
    expect(await phone.next()).toEqual({ t: 'pong' });
    desktop.send('{"t":"ping"}');
    expect(await desktop.next()).toEqual({ t: 'pong' });

    phone.ws.close(1000, 'bye');
    expect(await desktop.next()).toEqual({ t: 'gone', conn });
    desktop.ws.close(1000, 'bye');
  });

  it('tells devices when the host goes and comes back', async () => {
    const id = hostId();
    const hostToken = token();
    const deviceToken = token();
    const allow: Entry[] = [{ id: 'phone', kind: 'device', hash: await sha256(deviceToken) }];

    const first = await host(id, hostToken, allow);
    await first.next();
    const phone = await device(id, deviceToken);
    await phone.next();
    await first.next();

    first.ws.close(1000, 'quit');
    expect(await phone.next()).toEqual({ t: 'offline' });
    phone.send({ t: 'msg', data: 'anyone?' });
    expect(await phone.next()).toEqual({ t: 'offline' });

    const second = await host(id, hostToken, allow);
    expect(await second.next()).toEqual({
      t: 'ready',
      devices: [{ conn: expect.any(String), id: 'phone', kind: 'device' }],
    });
    expect(await phone.next()).toEqual({ t: 'online' });

    const third = await host(id, hostToken, allow);
    expect(await third.next()).toMatchObject({ t: 'ready' });
    expect(await second.closedWith()).toEqual({ code: CLOSE.replaced, reason: 'replaced' });
    expect(await phone.next()).toEqual({ t: 'online' });
    third.ws.close(1000, 'done');
    phone.ws.close(1000, 'done');
  });

  it('refuses a wrong host token and an unknown device token', async () => {
    const id = hostId();
    const desktop = await host(id, token(), []);
    await desktop.next();

    const intruder = await host(id, token(), []);
    expect((await intruder.closedWith()).code).toBe(CLOSE.unauthorized);
    const stranger = await device(id, token());
    expect((await stranger.closedWith()).code).toBe(CLOSE.unauthorized);
    desktop.ws.close(1000, 'done');
  });

  it('revokes a device', async () => {
    const id = hostId();
    const deviceToken = token();
    const desktop = await host(id, token(), [
      { id: 'phone', kind: 'device', hash: await sha256(deviceToken) },
    ]);
    await desktop.next();
    const phone = await device(id, deviceToken);
    await phone.next();
    const { conn } = await desktop.next();

    desktop.send({ t: 'revoke', id: 'phone' });
    expect((await phone.closedWith()).code).toBe(CLOSE.revoked);
    expect(await desktop.next()).toEqual({ t: 'gone', conn });
    desktop.ws.close(1000, 'done');
  });

  it('closes on a binary frame and on a device frame over the limit', async () => {
    const id = hostId();
    const deviceToken = token();
    const desktop = await host(id, token(), [
      { id: 'phone', kind: 'device', hash: await sha256(deviceToken) },
    ]);
    await desktop.next();

    const large = await device(id, deviceToken);
    await large.next();
    await desktop.next();
    large.send({ t: 'msg', data: 'x'.repeat(LIMITS.deviceFrameBytes) });
    expect((await large.closedWith()).code).toBe(CLOSE.tooLarge);
    expect(await desktop.next()).toMatchObject({ t: 'gone' });

    const binary = await device(id, deviceToken);
    await binary.next();
    await desktop.next();
    binary.ws.send(new Uint8Array([1, 2, 3]));
    expect((await binary.closedWith()).code).toBe(CLOSE.binary);
    desktop.ws.close(1000, 'done');
  });

  it('refuses a host frame over the limit without closing', async () => {
    const id = hostId();
    const deviceToken = token();
    const desktop = await host(id, token(), [
      { id: 'phone', kind: 'device', hash: await sha256(deviceToken) },
    ]);
    await desktop.next();
    const phone = await device(id, deviceToken);
    await phone.next();
    const { conn } = await desktop.next();

    desktop.send({ t: 'send', conn: conn as string, data: 'x'.repeat(LIMITS.hostFrameBytes) });
    expect(await desktop.next()).toEqual({ t: 'error', message: 'frame too large' });
    const big = 'y'.repeat(3 * 1024 * 1024);
    desktop.send({ t: 'send', conn: conn as string, data: big });
    expect(await phone.next()).toEqual({ t: 'msg', data: big });
    desktop.ws.close(1000, 'done');
    phone.ws.close(1000, 'done');
  });

  it('closes a socket that sends no hello, by the storage alarm', async () => {
    const id = hostId();
    const silent = await connect('device', id);
    const room = stub(id);
    await runInDurableObject(room, async (_instance: RelayRoom, state) => {
      expect(await state.storage.getAlarm()).not.toBeNull();
      // Pretend the socket opened more than the timeout ago.
      for (const ws of state.getWebSockets()) {
        const att = ws.deserializeAttachment() as Attachment;
        ws.serializeAttachment({ ...att, opened: att.opened - LIMITS.helloTimeoutMs });
      }
    });
    expect(await runDurableObjectAlarm(room)).toBe(true);
    expect(await silent.closedWith()).toEqual({
      code: CLOSE.helloTimeout,
      reason: 'hello timeout',
    });
  });
});
