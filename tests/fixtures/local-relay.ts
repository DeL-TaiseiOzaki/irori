import { createHash, randomUUID } from 'node:crypto';
import { Room, type Attachment, type Role, type RoomSocket } from '../../relay/src/room';
import type { SocketFactory, SocketLike } from '../../src/remote-control/protocol';

/*
 * The relay (ADR 096) in this process: the room logic the Durable Object runs
 * (relay/src/room.ts), with sockets that pass frames in memory. The desktop's
 * RelayLink and the clients' RemoteClient connect to it through `socket`, as they
 * connect to the real relay through the platform's WebSocket.
 */

export const localRelayOrigin = 'wss://relay.test';

interface RoomState {
  room: Room;
  store: Map<string, string>;
  alarm?: ReturnType<typeof setTimeout>;
  alarmAt: number | null;
  sockets: Set<ServerSocket>;
  /** The Durable Object handles one event at a time. */
  chain: Promise<void>;
}

class ServerSocket implements RoomSocket {
  closed = false;
  private attachment: string | null = null;
  constructor(
    private readonly client: ClientSocket,
    private readonly state: RoomState,
  ) {}
  send(text: string) {
    if (this.closed) return;
    setImmediate(() => this.client.deliver(text));
  }
  close(code: number, reason: string) {
    if (this.closed) return;
    this.closed = true;
    this.state.sockets.delete(this);
    setImmediate(() => this.client.closedBy(code, reason));
  }
  getAttachment(): Attachment | null {
    return this.attachment === null ? null : (JSON.parse(this.attachment) as Attachment);
  }
  setAttachment(value: Attachment) {
    this.attachment = JSON.stringify(value);
  }
}

class ClientSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  server?: ServerSocket;
  private done = false;
  constructor(
    private readonly relay: LocalRelay,
    private readonly state: RoomState | undefined,
  ) {}
  send(data: string) {
    if (this.done) throw new Error('The socket is closed.');
    const server = this.server!;
    this.relay.sent.push(data);
    this.relay.run(this.state!, () => this.state!.room.message(server, data));
  }
  close(code = 1000, reason = '') {
    if (this.done) return;
    const server = this.server;
    if (server && !server.closed) {
      server.closed = true;
      this.state!.sockets.delete(server);
      this.relay.run(this.state!, () => Promise.resolve(this.state!.room.closed(server)));
    }
    this.closedBy(code, reason);
  }
  deliver(text: string) {
    if (!this.done) this.onmessage?.({ data: text });
  }
  /** A socket closed while it was connecting never opens, as the platform's does. */
  opened() {
    if (!this.done) this.onopen?.({});
  }
  closedBy(code: number, reason: string) {
    if (this.done) return;
    this.done = true;
    setImmediate(() => this.onclose?.({ code, reason }));
  }
}

export class LocalRelay {
  readonly origin = localRelayOrigin;
  /** Every frame a client sent, for tests that look at what crossed the relay. */
  readonly sent: string[] = [];
  /** While true, connections are refused, as when the relay cannot be reached. */
  down = false;
  private readonly rooms = new Map<string, RoomState>();
  private readonly now: () => number;

  /** `now` is the relay's clock, which a pairing code's expiry is measured against. */
  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? Date.now;
  }

  private roomOf(hostId: string): RoomState {
    let state = this.rooms.get(hostId);
    if (!state) {
      const store = new Map<string, string>();
      const sockets = new Set<ServerSocket>();
      const created: RoomState = {
        store,
        sockets,
        alarmAt: null,
        chain: Promise.resolve(),
        room: undefined as unknown as Room,
      };
      created.room = new Room({
        sockets: () => [...sockets],
        storage: {
          get: async <T>(key: string) => {
            const value = store.get(key);
            return value === undefined ? undefined : (JSON.parse(value) as T);
          },
          put: async (key, value) => {
            store.set(key, JSON.stringify(value));
          },
          getAlarm: async () => created.alarmAt,
          setAlarm: async (at) => {
            created.alarmAt = at;
            clearTimeout(created.alarm);
            created.alarm = setTimeout(
              () => {
                created.alarmAt = null;
                this.run(created, () => created.room.alarm());
              },
              Math.max(0, at - this.now()),
            );
            created.alarm.unref?.();
          },
        },
        now: () => this.now(),
        sha256: async (text) => createHash('sha256').update(text, 'utf8').digest('base64url'),
        randomId: () => randomUUID(),
      });
      state = created;
      this.rooms.set(hostId, state);
    }
    return state;
  }

  run(state: RoomState, work: () => Promise<void>) {
    state.chain = state.chain.then(work).catch((error: unknown) => {
      console.error('local relay', error);
    });
  }

  /** Opens a connection as the platform's WebSocket does. */
  socket: SocketFactory = (url) => {
    const found = /^wss:\/\/relay\.test\/v1\/(host|device)\/([A-Za-z0-9_-]{22})$/.exec(url);
    const state = found ? this.roomOf(found[2]) : undefined;
    const client = new ClientSocket(this, state);
    if (!found || this.down) {
      client.closedBy(1006, 'unreachable');
      return client;
    }
    const role = found[1] as Role;
    const server = new ServerSocket(client, state!);
    client.server = server;
    state!.sockets.add(server);
    this.run(state!, async () => {
      await state!.room.open(server, role);
      setImmediate(() => client.opened());
    });
    return client;
  };

  /** Drops every connection, as when the network goes away. */
  dropAll() {
    for (const state of this.rooms.values())
      for (const server of [...state.sockets]) {
        server.close(1006, 'dropped');
        this.run(state, () => Promise.resolve(state.room.closed(server)));
      }
  }

  /** Ends every connection and timer, so a test leaves nothing running. */
  close() {
    this.down = true;
    this.dropAll();
    for (const state of this.rooms.values()) clearTimeout(state.alarm);
  }
}
