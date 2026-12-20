import {
  deriveKey,
  fromBase64Url,
  open,
  randomId,
  relayDeviceUrl,
  relayToken,
  remoteLabels,
  remoteProtocol,
  seal,
  type PairingCode,
} from '../domain/remote-envelope';
import type {
  RemoteEvent,
  RemoteInput,
  RemoteOperation,
  RemotePaired,
  RemoteReply,
  RemoteResponseFrame,
  RemoteResults,
} from '../domain/remote-control';

/*
 * The client side of remote control's protocol (ADR 092, ADR 096), used by the
 * phone's page, the Android app and the tests. A client reaches its desktop
 * through the relay: one WebSocket to the desktop's room, entered with a token
 * derived from its key, which carries sealed calls, replies and events. It
 * imports no zod and no Node, and uses only the WebSocket every platform has.
 */

export interface RemoteCredential {
  deviceId: string;
  /** The device's key, base64url; it never leaves the device again. */
  key: string;
  /** The desktop's name when it paired. */
  desktop: string;
}

/** A failure the desktop explained, or one of the connection. */
export class RemoteCallError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RemoteCallError';
  }
}

/** The part of a WebSocket a client uses; browsers, React Native and Node all have it. */
export interface SocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
export type SocketFactory = (url: string) => SocketLike;

export interface ClientOptions {
  /** Opens a WebSocket; the platform's by default. */
  socket?: SocketFactory;
  /** The clock each call carries; the desktop refuses one far from its own. */
  now?: () => number;
  /** How long a call waits for its reply. */
  timeoutMs?: number;
  /** How often the connection is checked while open. */
  keepaliveMs?: number;
  /** The desktop has connected to the relay again, so a client waiting to retry can go now. */
  onOnline?: () => void;
}

const defaultSocket: SocketFactory = (url) =>
  new (globalThis as unknown as { WebSocket: new (url: string) => SocketLike }).WebSocket(url);

const networkError = () =>
  new RemoteCallError('NETWORK', 'The relay could not be reached. Check the connection.');
const offlineError = () =>
  new RemoteCallError(
    'OFFLINE',
    'irori on the computer is not connected: it is closed, asleep, or remote control is off.',
  );
const unpairedError = () =>
  new RemoteCallError(
    'UNAUTHORIZED',
    "This device isn't paired. Pair it again in irori's settings.",
  );
const unreadable = (what: string) =>
  new RemoteCallError('UNREADABLE', `${what} could not be read.`);
const abortError = () => new RemoteCallError('ABORTED', 'The request was stopped.');

/** What a relay close code means to a client. */
function closeError(code: number): RemoteCallError {
  if (code === 4401 || code === 4403) return unpairedError();
  if (code === 4429) return new RemoteCallError('BUSY', 'The relay refused more traffic for now.');
  if (code === 4413) return new RemoteCallError('TOO_LARGE', 'The request was too large.');
  return networkError();
}

function parse(text: unknown): Record<string, unknown> | undefined {
  if (typeof text !== 'string') return undefined;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

type Handler = (frame: RemoteResponseFrame) => void;

/**
 * One client's connection to its desktop's room on the relay. It connects when first used,
 * says hello with its token, and fails everything waiting on it when it drops, so the caller
 * sees why and connects again.
 */
class RelayConnection {
  private socket?: SocketLike;
  private ready?: Promise<void>;
  private online = false;
  private keepalive?: ReturnType<typeof setInterval>;
  private answered = true;
  private readonly waiting = new Map<string, { handle: Handler; fail: (error: Error) => void }>();
  private readonly streams = new Map<string, { handle: Handler; fail: (error: Error) => void }>();

  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly options: Required<
      Pick<ClientOptions, 'socket' | 'timeoutMs' | 'keepaliveMs'>
    > &
      Pick<ClientOptions, 'onOnline'>,
  ) {}

  connect(): Promise<void> {
    if (this.ready) return this.ready;
    const ready = new Promise<void>((resolve, reject) => {
      let settled = false;
      let socket: SocketLike;
      const settle = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => {
        settle(networkError());
        this.drop(socket, networkError());
        try {
          socket.close();
        } catch {
          // Already closed.
        }
      }, this.options.timeoutMs);
      try {
        socket = this.options.socket(this.url);
      } catch {
        clearTimeout(timer);
        return reject(networkError());
      }
      this.socket = socket;
      socket.onopen = () => {
        try {
          socket.send(JSON.stringify({ t: 'hello', token: this.token }));
        } catch {
          // Closed as it opened; its close says why.
        }
      };
      socket.onmessage = (event) => {
        const frame = parse(event.data);
        if (!frame || this.socket !== socket) return;
        if (!settled) {
          if (frame.t !== 'ready') return;
          this.online = frame.online === true;
          this.startKeepalive(socket);
          return settle();
        }
        this.receive(frame);
      };
      socket.onclose = (event) => {
        const error = closeError(event.code);
        settle(error);
        this.drop(socket, error);
      };
      socket.onerror = () => {
        // A close follows, which says what happened.
      };
    });
    this.ready = ready;
    ready.catch(() => {
      if (this.ready === ready) this.ready = undefined;
    });
    return ready;
  }

  /** Closes the connection; the next call opens another. */
  close() {
    const socket = this.socket;
    if (!socket) return;
    this.drop(socket, abortError());
    try {
      socket.close(1000);
    } catch {
      // Already closed.
    }
  }

  private startKeepalive(socket: SocketLike) {
    clearInterval(this.keepalive);
    this.answered = true;
    this.keepalive = setInterval(() => {
      // No answer since the last ping: the connection is gone, whatever the socket says.
      if (!this.answered) {
        this.drop(socket, networkError());
        try {
          socket.close();
        } catch {
          // Already closed.
        }
        return;
      }
      this.answered = false;
      try {
        socket.send('{"t":"ping"}');
      } catch {
        this.drop(socket, networkError());
      }
    }, this.options.keepaliveMs);
  }

  private drop(socket: SocketLike | undefined, error: Error) {
    if (!socket || this.socket !== socket) return;
    clearInterval(this.keepalive);
    this.socket = undefined;
    this.ready = undefined;
    this.online = false;
    this.failAll(error);
  }

  private failAll(error: Error) {
    const all = [...this.waiting.values(), ...this.streams.values()];
    this.waiting.clear();
    this.streams.clear();
    for (const item of all) item.fail(error);
  }

  private receive(frame: Record<string, unknown>) {
    this.answered = true;
    switch (frame.t) {
      case 'offline':
        this.online = false;
        this.failAll(offlineError());
        return;
      case 'online':
        this.online = true;
        this.options.onOnline?.();
        return;
      case 'msg': {
        const data = parse(frame.data) as RemoteResponseFrame | undefined;
        if (!data || data.v !== remoteProtocol) return;
        if (data.type === 'reply' || data.type === 'error')
          this.waiting.get(data.rid)?.handle(data);
        else if (data.type === 'event' || data.type === 'end')
          this.streams.get(data.stream)?.handle(data);
        return;
      }
    }
  }

  /**
   * Sends one request and waits for what answers `rid`. Events of a stream, when `stream` is
   * given, go to its handler until it ends.
   */
  async request(
    frame: Record<string, unknown> & { rid: string },
    signal?: AbortSignal,
  ): Promise<RemoteResponseFrame & { type: 'reply' }> {
    if (signal?.aborted) throw abortError();
    await this.connect();
    if (!this.online) throw offlineError();
    const socket = this.socket!;
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        this.waiting.delete(frame.rid);
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => {
        finish();
        reject(abortError());
      };
      const timer = setTimeout(() => {
        finish();
        reject(networkError());
      }, this.options.timeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      this.waiting.set(frame.rid, {
        handle: (answer) => {
          finish();
          if (answer.type === 'reply') resolve(answer);
          else if (answer.type === 'error')
            reject(new RemoteCallError(answer.error.code, answer.error.message));
        },
        fail: (error) => {
          finish();
          reject(error);
        },
      });
      try {
        socket.send(JSON.stringify({ t: 'msg', data: JSON.stringify(frame) }));
      } catch {
        finish();
        reject(networkError());
      }
    });
  }

  /** Opens a stream: `handle` gets its events, `fail` why it stopped; `stop` ends it here. */
  async follow(
    frame: Record<string, unknown> & { rid: string },
    stream: { handle: Handler; fail: (error: Error) => void },
  ) {
    await this.connect();
    if (!this.online) throw offlineError();
    const socket = this.socket!;
    this.streams.set(frame.rid, stream);
    // A refusal answers the request itself; events go to the stream.
    this.waiting.set(frame.rid, {
      handle: (answer) => {
        this.waiting.delete(frame.rid);
        if (answer.type === 'error') {
          this.streams.delete(frame.rid);
          stream.fail(new RemoteCallError(answer.error.code, answer.error.message));
        }
      },
      fail: () => this.waiting.delete(frame.rid),
    });
    socket.send(JSON.stringify({ t: 'msg', data: JSON.stringify(frame) }));
    return () => {
      this.waiting.delete(frame.rid);
      if (!this.streams.delete(frame.rid)) return;
      try {
        socket.send(
          JSON.stringify({
            t: 'msg',
            data: JSON.stringify({ v: remoteProtocol, type: 'close', stream: frame.rid }),
          }),
        );
      } catch {
        // The connection is gone, and with it the stream.
      }
    };
  }

  /** The stream has ended on the desktop's side. */
  forget(stream: string) {
    this.streams.delete(stream);
    this.waiting.delete(stream);
  }
}

function withDefaults(options: ClientOptions) {
  return {
    socket: options.socket ?? defaultSocket,
    timeoutMs: options.timeoutMs ?? 30_000,
    keepaliveMs: options.keepaliveMs ?? 25_000,
    ...(options.onOnline && { onOnline: options.onOnline }),
  };
}

/**
 * Pairs this device with the code of a QR code: the desktop gives it its own id and key.
 * Returns the credential and the address the device reaches the desktop at from now on.
 */
export async function pairDevice(
  code: PairingCode,
  name: string,
  options: ClientOptions = {},
): Promise<RemoteCredential & { base: string }> {
  const key = deriveKey(code.secret, 'pairing');
  const base = relayDeviceUrl(code.relay, code.hostId);
  const connection = new RelayConnection(base, relayToken(code.secret), withDefaults(options));
  try {
    const rid = randomId();
    const reply = await connection.request({
      v: remoteProtocol,
      type: 'pair',
      rid,
      pairing: code.pairingId,
      sealed: seal(key, JSON.stringify({ name }), remoteLabels.pair(code.pairingId)),
    });
    const text = open(key, reply.sealed, remoteLabels.paired(code.pairingId));
    if (!text) throw unreadable('The desktop’s answer');
    const paired = JSON.parse(text) as RemotePaired;
    return { deviceId: paired.deviceId, key: paired.key, desktop: paired.desktop, base };
  } catch (error) {
    // The pairing token stops working once the desktop has answered; say why it failed.
    if (error instanceof RemoteCallError && error.code === 'UNAUTHORIZED')
      throw new RemoteCallError(
        'PAIRING_EXPIRED',
        "This pairing code can't be used. Show a new QR code in irori's settings.",
      );
    throw error;
  } finally {
    connection.close();
  }
}

/** Calls a paired desktop: each call and its reply sealed with this device's keys. */
export class RemoteClient {
  private readonly keys: { call: Uint8Array; answer: Uint8Array };
  private readonly now: () => number;
  private readonly connection: RelayConnection;
  constructor(
    /** The desktop's room on the relay, as `relayDeviceUrl` makes it. */
    readonly base: string,
    readonly credential: RemoteCredential,
    options: ClientOptions = {},
  ) {
    const secret = fromBase64Url(credential.key);
    if (!secret) throw new RemoteCallError('UNPAIRED', 'The saved pairing is damaged.');
    this.keys = { call: deriveKey(secret, 'call'), answer: deriveKey(secret, 'answer') };
    this.now = options.now ?? Date.now;
    this.connection = new RelayConnection(base, relayToken(secret), withDefaults(options));
  }

  /** The sealed body of a call; `id` names it, so sending it again gets the same reply. */
  sealCall(op: string, input: unknown, id = randomId()) {
    return {
      id,
      sealed: seal(
        this.keys.call,
        JSON.stringify({ id, at: this.now(), op, input }),
        remoteLabels.call(this.credential.deviceId),
      ),
    };
  }

  /** Sends a sealed call as it is, and opens the reply. */
  async send<O extends RemoteOperation>(
    call: { id: string; sealed: string },
    signal?: AbortSignal,
  ): Promise<RemoteResults[O]> {
    const answer = await this.connection.request(
      { v: remoteProtocol, type: 'call', rid: call.id, sealed: call.sealed },
      signal,
    );
    const text = open(
      this.keys.answer,
      answer.sealed,
      remoteLabels.reply(this.credential.deviceId, call.id),
    );
    if (!text) throw unreadable('The desktop’s answer');
    const reply = JSON.parse(text) as RemoteReply<O>;
    if (!reply.ok) throw new RemoteCallError(reply.error.code, reply.error.message);
    return reply.result;
  }

  call<O extends RemoteOperation>(
    op: O,
    input: RemoteInput<O>,
    signal?: AbortSignal,
  ): Promise<RemoteResults[O]> {
    return this.send<O>(this.sealCall(op, input), signal);
  }

  /**
   * Follows the desktop's events until the stream ends, fails, or `signal` aborts. Each event
   * is sealed for its place in this stream, so one dropped, repeated or moved ends the stream
   * rather than being shown.
   */
  async events(onEvent: (event: RemoteEvent) => void, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw abortError();
    const call = this.sealCall('events', {});
    let expected = 0;
    let stop: (() => void) | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = (error: Error) => {
          stop?.();
          reject(error);
        };
        const abort = () => fail(abortError());
        signal?.addEventListener('abort', abort, { once: true });
        const done = () => signal?.removeEventListener('abort', abort);
        this.connection
          .follow(
            { v: remoteProtocol, type: 'events', rid: call.id, sealed: call.sealed },
            {
              handle: (frame) => {
                if (frame.type === 'end') {
                  this.connection.forget(call.id);
                  done();
                  return resolve();
                }
                if (frame.type !== 'event') return;
                const text =
                  frame.seq === expected &&
                  open(
                    this.keys.answer,
                    frame.sealed,
                    remoteLabels.event(this.credential.deviceId, call.id, expected),
                  );
                if (!text) {
                  done();
                  return fail(unreadable('An event'));
                }
                expected++;
                onEvent(JSON.parse(text) as RemoteEvent);
              },
              fail: (error) => {
                done();
                reject(error);
              },
            },
          )
          .then(
            (stopper) => {
              stop = stopper;
              if (signal?.aborted) abort();
            },
            (error: unknown) => {
              done();
              reject(error);
            },
          );
      });
    } finally {
      stop?.();
    }
  }

  /** Closes the connection to the relay, as when the app leaves the screen. */
  close() {
    this.connection.close();
  }
}
