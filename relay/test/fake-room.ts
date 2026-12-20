// An in-process room with fake sockets, storage, alarm and clock, for the unit tests.
import { Room, type Attachment, type Role, type RoomEnv, type RoomSocket } from '../src/room';

export function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return base64url(new Uint8Array(digest));
}

/** A fresh 32-byte token, as the desktop makes them. */
export function token(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export class FakeSocket implements RoomSocket {
  readonly sent: string[] = [];
  closedWith: { code: number; reason: string } | undefined;
  private attachment: string | null = null;

  constructor(readonly role: Role) {}

  send(text: string): void {
    if (!this.closedWith) this.sent.push(text);
  }

  close(code: number, reason: string): void {
    this.closedWith ??= { code, reason };
  }

  getAttachment(): Attachment | null {
    // Round-trips through JSON, as the platform's attachment serialization does.
    return this.attachment === null ? null : (JSON.parse(this.attachment) as Attachment);
  }

  setAttachment(value: Attachment): void {
    const text = JSON.stringify(value);
    // Far below workerd's 16 KiB cap; the room keeps attachments a few hundred bytes.
    if (text.length > 1024) throw new Error('attachment over 1 KiB');
    this.attachment = text;
  }

  /** Every frame received so far, parsed. */
  frames(): Record<string, unknown>[] {
    return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>);
  }

  /** Frames received since the last call. */
  take(): Record<string, unknown>[] {
    const frames = this.frames();
    this.sent.length = 0;
    return frames;
  }

  get conn(): string {
    return this.getAttachment()?.conn ?? '';
  }
}

export class FakeRelay {
  clock = Date.parse('2026-12-20T00:00:00Z');
  alarmAt: number | null = null;
  readonly store = new Map<string, string>();
  readonly sockets: FakeSocket[] = [];
  private ids = 0;
  room: Room;

  readonly env: RoomEnv = {
    sockets: () => this.sockets.filter((socket) => !socket.closedWith),
    storage: {
      get: async <T>(key: string) => {
        const value = this.store.get(key);
        return value === undefined ? undefined : (JSON.parse(value) as T);
      },
      put: async (key, value) => {
        this.store.set(key, JSON.stringify(value));
      },
      getAlarm: async () => this.alarmAt,
      setAlarm: async (at) => {
        this.alarmAt = at;
      },
    },
    now: () => this.clock,
    sha256,
    randomId: () => `conn-${++this.ids}`,
  };

  constructor() {
    this.room = new Room(this.env);
  }

  /** Drops the room's memory, as hibernation does; sockets and storage stay. */
  hibernate(): void {
    this.room = new Room(this.env);
  }

  async connect(role: Role): Promise<FakeSocket> {
    const socket = new FakeSocket(role);
    this.sockets.push(socket);
    await this.room.open(socket, role);
    return socket;
  }

  async send(socket: FakeSocket, frame: unknown): Promise<void> {
    await this.room.message(socket, typeof frame === 'string' ? frame : JSON.stringify(frame));
  }

  /** The other end closes the socket. */
  peerClose(socket: FakeSocket, code = 1000): void {
    socket.close(code, 'peer');
    this.room.closed(socket);
  }

  /** Runs the alarm if it is due, as the platform does. */
  async tick(ms: number): Promise<void> {
    this.clock += ms;
    if (this.alarmAt !== null && this.alarmAt <= this.clock) {
      this.alarmAt = null;
      await this.room.alarm();
    }
  }

  async host(hostToken: string, allow: unknown[] = []): Promise<FakeSocket> {
    const socket = await this.connect('host');
    await this.send(socket, { t: 'hello', token: hostToken, allow });
    return socket;
  }

  async device(deviceToken: string): Promise<FakeSocket> {
    const socket = await this.connect('device');
    await this.send(socket, { t: 'hello', token: deviceToken });
    return socket;
  }
}

export async function entry(
  id: string,
  deviceToken: string,
  kind: 'device' | 'pairing' = 'device',
  expires?: number,
) {
  const hash = await sha256(deviceToken);
  return expires === undefined ? { id, kind, hash } : { id, kind, hash, expires };
}
