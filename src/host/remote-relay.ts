import { t } from '../domain/i18n';
import type { SocketFactory, SocketLike } from '../remote-control/protocol';

/*
 * The desktop's side of the relay (ADR 096): one WebSocket from this computer to
 * its room, which phones and pages reach through the same relay. The desktop
 * says which clients the room lets in (the hash of each one's relay token) and
 * talks to each by the connection id the relay gives it. The relay carries text
 * it cannot read; the sealing that protects it is RemoteControlService's.
 */

/** A client the room lets in: the SHA-256 of its relay token, base64url. */
export interface RelayEntry {
  id: string;
  kind: 'device' | 'pairing';
  hash: string;
  /** Epoch milliseconds after which it no longer lets a new connection in. */
  expires?: number;
}

/** A client connected to the room, as the relay names it. */
export interface RelayPeer {
  conn: string;
  id: string;
  kind: 'device' | 'pairing';
}

/** What the relay sends the desktop. */
export type RelayInbound =
  | { t: 'ready'; devices: RelayPeer[] }
  | ({ t: 'open' } & RelayPeer)
  | ({ t: 'msg'; data: string } & RelayPeer)
  | { t: 'gone'; conn: string }
  | { t: 'error'; message: string };

export type RelayState = 'off' | 'connecting' | 'online' | 'failed';

export interface RelayLinkOptions {
  /** The room's address for the desktop, as `relayHostUrl` makes it. */
  url: string;
  /** The desktop's own token: the first connection to a room claims it with this. */
  token: string;
  /** Who the room lets in, sent whole on every connection. */
  allow: () => RelayEntry[];
  onFrame: (frame: RelayInbound) => void;
  /** The connection's state changed. */
  onState: () => void;
  socket?: SocketFactory;
  /** Waits before connecting again, doubling up to the second value. */
  retry?: [first: number, max: number];
  keepaliveMs?: number;
}

const defaultSocket: SocketFactory = (url) =>
  new (globalThis as unknown as { WebSocket: new (url: string) => SocketLike }).WebSocket(url);

function parse(text: unknown): Record<string, unknown> | undefined {
  if (typeof text !== 'string') return undefined;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const peer = (value: Record<string, unknown>) =>
  typeof value.conn === 'string' &&
  typeof value.id === 'string' &&
  (value.kind === 'device' || value.kind === 'pairing');

/** Keeps the desktop connected to its room, connecting again after a drop. */
export class RelayLink {
  state: RelayState = 'off';
  error?: string;
  private socket?: SocketLike;
  private running = false;
  private delay: number;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private keepalive?: ReturnType<typeof setInterval>;
  private answered = true;
  private readonly retry: [number, number];

  constructor(private readonly options: RelayLinkOptions) {
    this.retry = options.retry ?? [1000, 60_000];
    this.delay = this.retry[0];
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.error = undefined;
    this.delay = this.retry[0];
    this.connect();
  }

  stop() {
    this.running = false;
    clearTimeout(this.retryTimer);
    this.close(this.socket);
    this.setState('off');
  }

  /** Sends a frame to the relay; false when it is not connected. */
  send(frame: Record<string, unknown>): boolean {
    if (this.state !== 'online' || !this.socket) return false;
    try {
      this.socket.send(JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  private setState(state: RelayState, error?: string) {
    if (this.state === state && this.error === error) return;
    this.state = state;
    this.error = error;
    this.options.onState();
  }

  private connect() {
    if (!this.running) return;
    this.setState('connecting');
    let socket: SocketLike;
    try {
      socket = (this.options.socket ?? defaultSocket)(this.options.url);
    } catch {
      return this.later();
    }
    this.socket = socket;
    socket.onopen = () => {
      try {
        socket.send(
          JSON.stringify({ t: 'hello', token: this.options.token, allow: this.options.allow() }),
        );
      } catch {
        // Closed as it opened; its close reconnects.
      }
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.answered = true;
      const frame = parse(event.data);
      if (!frame) return;
      switch (frame.t) {
        case 'ready': {
          this.delay = this.retry[0];
          this.startKeepalive(socket);
          this.setState('online');
          const devices = Array.isArray(frame.devices)
            ? (frame.devices as Record<string, unknown>[]).filter(peer)
            : [];
          return this.options.onFrame({ t: 'ready', devices: devices as unknown as RelayPeer[] });
        }
        case 'open':
          if (peer(frame)) this.options.onFrame(frame as unknown as RelayInbound);
          return;
        case 'msg':
          if (peer(frame) && typeof frame.data === 'string')
            this.options.onFrame(frame as unknown as RelayInbound);
          return;
        case 'gone':
          if (typeof frame.conn === 'string') this.options.onFrame({ t: 'gone', conn: frame.conn });
          return;
        case 'error':
          return this.options.onFrame({ t: 'error', message: String(frame.message ?? '') });
      }
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      clearInterval(this.keepalive);
      if (!this.running) return;
      if (event.code === 4401) {
        this.running = false;
        return this.setState(
          'failed',
          t(
            'リレーがこのパソコンの接続を受け付けませんでした。リモート操作をオフにしてからオンにし、デバイスをペアリングし直してください。',
            "The relay refused this computer's connection. Turn remote control off and on, then pair your devices again.",
          ),
        );
      }
      if (event.code === 4409) {
        this.running = false;
        return this.setState(
          'failed',
          t(
            '別の irori が同じリモート操作の設定で接続したため、こちらの接続を止めました。',
            'Another irori connected with the same remote control settings, so this one stopped.',
          ),
        );
      }
      this.later();
    };
    socket.onerror = () => {
      // A close follows.
    };
  }

  private later() {
    if (!this.running) return;
    this.setState('connecting');
    // Spread reconnections, so many desktops do not return to the relay at the same moment.
    const wait = this.delay * (0.75 + Math.random() * 0.5);
    this.delay = Math.min(this.delay * 2, this.retry[1]);
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), wait);
  }

  private startKeepalive(socket: SocketLike) {
    clearInterval(this.keepalive);
    this.answered = true;
    this.keepalive = setInterval(() => {
      // Nothing heard since the last ping: the connection is gone, whatever the socket says.
      if (!this.answered) {
        const current = this.socket === socket;
        this.close(socket);
        if (current) this.later();
        return;
      }
      this.answered = false;
      try {
        socket.send('{"t":"ping"}');
      } catch {
        // The close that follows reconnects.
      }
    }, this.options.keepaliveMs ?? 30_000);
  }

  private close(socket: SocketLike | undefined) {
    clearInterval(this.keepalive);
    if (!socket) return;
    if (this.socket === socket) this.socket = undefined;
    try {
      socket.close(1000);
    } catch {
      // Already closed.
    }
  }
}
