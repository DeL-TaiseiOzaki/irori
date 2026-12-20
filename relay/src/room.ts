// The relay's room: one desktop (the host) and the phones and pages it allows (devices).
// It authenticates both ends and forwards opaque strings between them; it never parses `data`,
// which the two ends seal with keys the relay never sees (docs/REMOTE-CONTROL.md, "Sealing").
//
// Plain TypeScript with no Cloudflare or Node imports: the Durable Object in index.ts adapts the
// Hibernation WebSocket API to the small interfaces below, and Node tests can run the same room
// in-process with fake sockets. Everything the room must remember lives in socket attachments
// and storage, never in this object, because a hibernating Durable Object loses its memory.
// The only in-memory state is the best-effort per-socket rate limiter.

/** WebSocket close codes the relay uses. */
export const CLOSE = {
  /** The host dropped the device socket. */
  normal: 1000,
  /** A binary frame; the relay speaks JSON text only. */
  binary: 1003,
  /** An invalid hello, a wrong host token or a device token the host does not allow. */
  unauthorized: 4401,
  /** The host revoked the device or left it out of a new allow list. */
  revoked: 4403,
  /** No hello within the hello timeout. */
  helloTimeout: 4408,
  /** Another host connection authenticated for the same room. */
  replaced: 4409,
  /** A device frame over the device frame limit. */
  tooLarge: 4413,
  /** Too many device connections in the room, or a device sending too fast. */
  tooMany: 4429,
} as const;

export type CloseCode = (typeof CLOSE)[keyof typeof CLOSE];

export const LIMITS = {
  /** How long a new socket has to send its hello. */
  helloTimeoutMs: 10_000,
  /** Entries in a room's allow list. */
  allowEntries: 16,
  /** Authenticated device sockets in one room. */
  devices: 32,
  /** UTF-8 bytes of one device frame; a larger one closes the socket. */
  deviceFrameBytes: 256 * 1024,
  /** UTF-8 bytes of one host frame; a larger one is refused with an error frame. */
  hostFrameBytes: 4 * 1024 * 1024,
  /** Token bucket for device frames: the burst, and tokens refilled per second. */
  deviceBurst: 60,
  deviceRefillPerSecond: 20,
} as const;

/**
 * The keepalive frames. The Durable Object registers them as its WebSocket auto-response, so a
 * ping is answered without waking it; the room answers the same frame itself when it does arrive.
 */
export const KEEPALIVE = { request: '{"t":"ping"}', response: '{"t":"pong"}' } as const;

export type Role = 'host' | 'device';
export type EntryKind = 'device' | 'pairing';

/** A client the host allows: the SHA-256 (base64url) of that client's relay token. */
export interface Entry {
  id: string;
  kind: EntryKind;
  hash: string;
  /** Epoch milliseconds after which the entry no longer authenticates a new socket. */
  expires?: number;
}

/** What a socket carries across hibernation: a few hundred bytes (workerd caps it at 16 KiB). */
export interface Attachment {
  role: Role;
  /** Random id of this connection, unique within the room. The host addresses devices by it. */
  conn: string;
  /** When the socket was accepted (epoch ms), for the hello timeout. */
  opened: number;
  state: 'hello' | 'ready' | 'closed';
  /** A ready device's allow entry, and the hash it authenticated with. */
  id?: string;
  kind?: EntryKind;
  hash?: string;
}

// Frames on the wire. `data` is always an opaque, sealed string.

export type HostToRelay =
  | { t: 'hello'; token: string; allow: Entry[] }
  | ({ t: 'allow' } & Entry)
  | { t: 'revoke'; id: string }
  | { t: 'send'; conn: string; data: string }
  | { t: 'drop'; conn: string }
  | { t: 'ping' };

export interface DeviceInfo {
  conn: string;
  id: string;
  kind: EntryKind;
}

export type RelayToHost =
  | { t: 'ready'; devices: DeviceInfo[] }
  | ({ t: 'open' } & DeviceInfo)
  | ({ t: 'msg'; data: string } & DeviceInfo)
  | { t: 'gone'; conn: string }
  | { t: 'error'; message: string }
  | { t: 'pong' };

export type DeviceToRelay =
  { t: 'hello'; token: string } | { t: 'msg'; data: string } | { t: 'ping' };

export type RelayToDevice =
  | { t: 'ready'; online: boolean }
  | { t: 'msg'; data: string }
  | { t: 'online' }
  | { t: 'offline' }
  | { t: 'error'; message: string }
  | { t: 'pong' };

/** One accepted WebSocket. `send` and `close` must not throw on a socket that already closed. */
export interface RoomSocket {
  send(text: string): void;
  close(code: number, reason: string): void;
  getAttachment(): Attachment | null;
  setAttachment(value: Attachment): void;
}

/** Durable storage for the room, and its single alarm. */
export interface RoomStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  getAlarm(): Promise<number | null>;
  /** Replaces the alarm; the owner calls `Room.alarm()` at or after `at`. */
  setAlarm(at: number): Promise<void>;
}

export interface RoomEnv {
  /** Every open socket of the room, including ones still waiting for their hello. */
  sockets(): RoomSocket[];
  storage: RoomStorage;
  /** Epoch milliseconds. */
  now(): number;
  /** SHA-256 of the UTF-8 text, base64url without padding. */
  sha256(text: string): Promise<string>;
  /** A fresh random id, safe to show the host. */
  randomId(): string;
}

/** Storage keys. */
export const KEYS = { host: 'host', allow: 'allow' } as const;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const HASH = /^[A-Za-z0-9_-]{43}$/;
const HOST_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const DEVICE_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

type Frame = Record<string, unknown> & { t: string };

export class Room {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(private readonly env: RoomEnv) {}

  /** A socket was accepted for `role`; it has the hello timeout to authenticate. */
  async open(socket: RoomSocket, role: Role): Promise<void> {
    const opened = this.env.now();
    socket.setAttachment({ role, conn: this.env.randomId(), opened, state: 'hello' });
    const due = opened + LIMITS.helloTimeoutMs;
    const alarm = await this.env.storage.getAlarm();
    if (alarm === null || alarm > due) await this.env.storage.setAlarm(due);
  }

  /** A frame arrived on `socket`. */
  async message(socket: RoomSocket, frame: string | ArrayBuffer | ArrayBufferView): Promise<void> {
    const att = socket.getAttachment();
    if (!att || att.state === 'closed') return;
    if (typeof frame !== 'string') {
      this.terminate(socket, CLOSE.binary, 'binary frames are not accepted');
      return;
    }
    if (att.role === 'device') {
      if (exceeds(frame, LIMITS.deviceFrameBytes)) {
        this.terminate(socket, CLOSE.tooLarge, 'frame too large');
        return;
      }
      if (!this.take(att.conn)) {
        this.terminate(socket, CLOSE.tooMany, 'too many frames');
        return;
      }
    } else if (exceeds(frame, LIMITS.hostFrameBytes)) {
      send(socket, { t: 'error', message: 'frame too large' });
      return;
    }
    const parsed = parse(frame);
    if (parsed?.t === 'ping') {
      socket.send(KEEPALIVE.response);
      return;
    }
    if (att.state === 'hello') {
      if (this.env.now() >= att.opened + LIMITS.helloTimeoutMs) {
        this.terminate(socket, CLOSE.helloTimeout, 'hello timeout');
        return;
      }
      if (att.role === 'host') await this.hostHello(socket, att, parsed);
      else await this.deviceHello(socket, att, parsed);
      return;
    }
    if (att.role === 'host') await this.hostFrame(socket, parsed);
    else this.deviceFrame(socket, att, parsed);
  }

  /** `socket` closed or failed from the other end. */
  closed(socket: RoomSocket): void {
    const att = socket.getAttachment();
    if (!att) return;
    this.buckets.delete(att.conn);
    if (att.state === 'closed') return;
    socket.setAttachment({ ...att, state: 'closed' });
    this.retire(att);
  }

  /** The storage alarm fired: close sockets whose hello is overdue, and schedule the next one. */
  async alarm(): Promise<void> {
    const now = this.env.now();
    let next = Infinity;
    for (const socket of this.env.sockets()) {
      const att = socket.getAttachment();
      if (att?.state !== 'hello') continue;
      const due = att.opened + LIMITS.helloTimeoutMs;
      if (due <= now) this.terminate(socket, CLOSE.helloTimeout, 'hello timeout');
      else next = Math.min(next, due);
    }
    if (next !== Infinity) await this.env.storage.setAlarm(next);
  }

  private async hostHello(socket: RoomSocket, att: Attachment, frame: Frame | undefined) {
    const hello = parseHostHello(frame);
    if (!hello) {
      this.terminate(socket, CLOSE.unauthorized, 'invalid hello');
      return;
    }
    const hash = await this.env.sha256(hello.token);
    const claimed = await this.env.storage.get<string>(KEYS.host);
    if (!this.waiting(socket, att)) return;
    if (claimed !== undefined && claimed !== hash) {
      this.terminate(socket, CLOSE.unauthorized, 'wrong host token');
      return;
    }
    if (claimed === undefined) await this.env.storage.put(KEYS.host, hash);
    await this.env.storage.put(KEYS.allow, hello.allow);
    if (!this.waiting(socket, att)) return;

    // Ready first, so closing the host this one replaces does not tell devices it went offline.
    socket.setAttachment({ ...att, state: 'ready' });
    for (const other of this.env.sockets()) {
      const o = other.getAttachment();
      if (o?.role === 'host' && o.state === 'ready' && o.conn !== att.conn)
        this.terminate(other, CLOSE.replaced, 'replaced');
    }
    // The new host never saw these connections, so it is not told they went.
    this.enforce(hello.allow, false);
    const devices = this.devices();
    send(socket, {
      t: 'ready',
      devices: devices.map(({ att: d }) => info(d)),
    } satisfies RelayToHost);
    for (const { socket: device } of devices) send(device, { t: 'online' } satisfies RelayToDevice);
  }

  private async deviceHello(socket: RoomSocket, att: Attachment, frame: Frame | undefined) {
    const token = frame?.t === 'hello' ? frame.token : undefined;
    if (typeof token !== 'string' || !DEVICE_TOKEN.test(token)) {
      this.terminate(socket, CLOSE.unauthorized, 'invalid hello');
      return;
    }
    const hash = await this.env.sha256(token);
    const allow = (await this.env.storage.get<Entry[]>(KEYS.allow)) ?? [];
    if (!this.waiting(socket, att)) return;
    const now = this.env.now();
    const entry = allow.find(
      (e) => e.hash === hash && (e.expires === undefined || e.expires > now),
    );
    if (!entry) {
      this.terminate(socket, CLOSE.unauthorized, 'unauthorized');
      return;
    }
    if (this.devices().length >= LIMITS.devices) {
      this.terminate(socket, CLOSE.tooMany, 'too many devices');
      return;
    }
    const ready: Attachment = {
      ...att,
      state: 'ready',
      id: entry.id,
      kind: entry.kind,
      hash: entry.hash,
    };
    socket.setAttachment(ready);
    const host = this.host();
    send(socket, { t: 'ready', online: host !== undefined } satisfies RelayToDevice);
    if (host) send(host, { t: 'open', ...info(ready) } satisfies RelayToHost);
  }

  private async hostFrame(socket: RoomSocket, frame: Frame | undefined) {
    const error = (message: string) => send(socket, { t: 'error', message } satisfies RelayToHost);
    if (!frame) return error('malformed frame');
    switch (frame.t) {
      case 'send': {
        const { conn, data } = frame;
        if (typeof conn !== 'string' || typeof data !== 'string')
          return error('send needs a conn and a string data');
        const target = this.device(conn);
        if (!target) return send(socket, { t: 'gone', conn } satisfies RelayToHost);
        return send(target, { t: 'msg', data } satisfies RelayToDevice);
      }
      case 'drop': {
        const { conn } = frame;
        if (typeof conn !== 'string') return error('drop needs a conn');
        const target = this.device(conn);
        if (!target) return send(socket, { t: 'gone', conn } satisfies RelayToHost);
        // Closing tells the host `gone`, as any other close does.
        return this.terminate(target, CLOSE.normal, 'dropped');
      }
      case 'allow': {
        const entry = parseEntry(frame);
        if (!entry) return error('invalid allow entry');
        const allow = ((await this.env.storage.get<Entry[]>(KEYS.allow)) ?? []).filter(
          (e) => e.id !== entry.id,
        );
        allow.push(entry);
        if (allow.length > LIMITS.allowEntries)
          return error(`the allow list holds at most ${LIMITS.allowEntries} entries`);
        await this.env.storage.put(KEYS.allow, allow);
        return this.enforce(allow, true);
      }
      case 'revoke': {
        const { id } = frame;
        if (typeof id !== 'string' || !ID.test(id)) return error('revoke needs an id');
        const allow = ((await this.env.storage.get<Entry[]>(KEYS.allow)) ?? []).filter(
          (e) => e.id !== id,
        );
        await this.env.storage.put(KEYS.allow, allow);
        return this.enforce(allow, true);
      }
      case 'hello':
        return error('already authenticated');
      default:
        return error(`unknown frame type ${JSON.stringify(frame.t).slice(0, 40)}`);
    }
  }

  private deviceFrame(socket: RoomSocket, att: Attachment, frame: Frame | undefined) {
    if (frame?.t !== 'msg' || typeof frame.data !== 'string') {
      send(socket, {
        t: 'error',
        message: frame?.t === 'hello' ? 'already authenticated' : 'expected a msg frame',
      } satisfies RelayToDevice);
      return;
    }
    const host = this.host();
    if (!host) send(socket, { t: 'offline' } satisfies RelayToDevice);
    else send(host, { t: 'msg', ...info(att), data: frame.data } satisfies RelayToHost);
  }

  /** Closes device sockets whose id and token hash are no longer in `allow`. */
  private enforce(allow: Entry[], notify: boolean) {
    for (const { socket, att } of this.devices()) {
      if (!allow.some((e) => e.id === att.id && e.hash === att.hash))
        this.terminate(socket, CLOSE.revoked, 'revoked', notify);
    }
  }

  /** Closes a socket from the relay's side and tells the other end, unless `notify` is false. */
  private terminate(socket: RoomSocket, code: number, reason: string, notify = true) {
    const att = socket.getAttachment();
    if (att && att.state !== 'closed') {
      socket.setAttachment({ ...att, state: 'closed' });
      this.buckets.delete(att.conn);
      if (notify) this.retire(att);
    }
    socket.close(code, reason);
  }

  /** Tells the other end that a ready socket went away. */
  private retire(att: Attachment) {
    if (att.state !== 'ready') return;
    if (att.role === 'device') {
      const host = this.host(att.conn);
      if (host) send(host, { t: 'gone', conn: att.conn } satisfies RelayToHost);
    } else if (!this.host(att.conn)) {
      for (const { socket } of this.devices(att.conn))
        send(socket, { t: 'offline' } satisfies RelayToDevice);
    }
  }

  /** Whether `socket` is still open and still waiting for the hello it began with `att`. */
  private waiting(socket: RoomSocket, att: Attachment): boolean {
    const now = socket.getAttachment();
    if (now?.state !== 'hello' || now.conn !== att.conn) return false;
    return this.env.sockets().some((s) => s.getAttachment()?.conn === att.conn);
  }

  private host(exclude?: string): RoomSocket | undefined {
    return this.env.sockets().find((socket) => {
      const att = socket.getAttachment();
      return att?.role === 'host' && att.state === 'ready' && att.conn !== exclude;
    });
  }

  private devices(exclude?: string): { socket: RoomSocket; att: Attachment }[] {
    const devices: { socket: RoomSocket; att: Attachment }[] = [];
    for (const socket of this.env.sockets()) {
      const att = socket.getAttachment();
      if (att?.role === 'device' && att.state === 'ready' && att.conn !== exclude)
        devices.push({ socket, att });
    }
    return devices;
  }

  private device(conn: string): RoomSocket | undefined {
    return this.devices().find(({ att }) => att.conn === conn)?.socket;
  }

  /** Takes one token from the socket's bucket; false when it is empty. */
  private take(conn: string): boolean {
    const now = this.env.now();
    const bucket = this.buckets.get(conn) ?? { tokens: LIMITS.deviceBurst, at: now };
    bucket.tokens = Math.min(
      LIMITS.deviceBurst,
      bucket.tokens + (Math.max(0, now - bucket.at) * LIMITS.deviceRefillPerSecond) / 1000,
    );
    bucket.at = now;
    this.buckets.set(conn, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }
}

function send(socket: RoomSocket, frame: RelayToHost | RelayToDevice) {
  socket.send(JSON.stringify(frame));
}

function info(att: Attachment): DeviceInfo {
  return { conn: att.conn, id: att.id ?? '', kind: att.kind ?? 'device' };
}

function parse(text: string): Frame | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const frame = value as Record<string, unknown>;
  return typeof frame.t === 'string' ? (frame as Frame) : undefined;
}

/** Validates one allow entry and keeps only its known fields. */
export function parseEntry(value: unknown): Entry | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { id, kind, hash, expires } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !ID.test(id)) return undefined;
  if (kind !== 'device' && kind !== 'pairing') return undefined;
  if (typeof hash !== 'string' || !HASH.test(hash)) return undefined;
  if (expires === undefined) return { id, kind, hash };
  if (typeof expires !== 'number' || !Number.isFinite(expires)) return undefined;
  return { id, kind, hash, expires };
}

function parseHostHello(frame: Frame | undefined): { token: string; allow: Entry[] } | undefined {
  if (frame?.t !== 'hello') return undefined;
  const { token, allow } = frame;
  if (typeof token !== 'string' || !HOST_TOKEN.test(token)) return undefined;
  if (!Array.isArray(allow) || allow.length > LIMITS.allowEntries) return undefined;
  const entries: Entry[] = [];
  for (const value of allow) {
    const entry = parseEntry(value);
    if (!entry || entries.some((e) => e.id === entry.id)) return undefined;
    entries.push(entry);
  }
  return { token, allow: entries };
}

/** Whether the UTF-8 encoding of `text` is longer than `limit` bytes. */
function exceeds(text: string, limit: number): boolean {
  if (text.length > limit) return true;
  if (text.length * 3 <= limit) return false;
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
    if (bytes > limit) return true;
  }
  return false;
}
