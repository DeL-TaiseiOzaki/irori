// The irori relay Worker: routes WebSocket upgrades to one Durable Object per desktop (host id)
// and adapts the Durable Object Hibernation WebSocket API to the room logic in room.ts.
import { DurableObject } from 'cloudflare:workers';
import { KEEPALIVE, Room, type Attachment, type Role, type RoomSocket } from './room';

export interface Env {
  ROOMS: DurableObjectNamespace<RelayRoom>;
  /** Comma-separated origins a browser page may connect to the device route from. */
  ALLOWED_ORIGINS: string;
}

const ROUTE = /^\/v1\/(host|device)\/([^/]*)$/;
/** 16 random bytes in base64url. */
const HOST_ID = /^[A-Za-z0-9_-]{22}$/;

function text(status: number, body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...headers },
  });
}

function isUpgrade(request: Request): boolean {
  return request.method === 'GET' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
}

function route(url: URL): { role: Role; hostId: string } | undefined {
  const match = ROUTE.exec(url.pathname);
  if (!match || !HOST_ID.test(match[2])) return undefined;
  return { role: match[1] as Role, hostId: match[2] };
}

/**
 * Whether a request with this `Origin` header (null when absent) may open `role`'s route.
 * `own` is the relay's own origin, which React Native's WebSocket sends on Android and iOS.
 */
export function originAllowed(
  role: Role,
  origin: string | null,
  allowed: string,
  own: string,
): boolean {
  // The desktop is a native client and sends no Origin; a page claiming to be it is refused.
  if (role === 'host') return origin === null;
  // A native app sends none, or the relay's own origin, where no page is ever served. A browser
  // always sends its page's origin, and only the listed sites may connect.
  if (origin === null || origin === own) return true;
  return allowed
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .includes(origin);
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/')
      return request.method === 'GET' ? text(200, 'irori relay\n') : text(404, 'Not found\n');
    const target = route(url);
    if (!target) return text(404, 'Not found\n');
    if (!isUpgrade(request)) return text(426, 'Upgrade required\n', { Upgrade: 'websocket' });
    if (
      !originAllowed(target.role, request.headers.get('Origin'), env.ALLOWED_ORIGINS, url.origin)
    )
      return text(403, 'Forbidden\n');
    return env.ROOMS.get(env.ROOMS.idFromName(target.hostId)).fetch(request);
  },
} satisfies ExportedHandler<Env>;

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return base64url(new Uint8Array(digest));
}

function randomId(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(12)));
}

/** A hibernatable WebSocket seen through the room's interface. Holds nothing of its own. */
function wrap(ws: WebSocket): RoomSocket {
  return {
    send(value) {
      try {
        ws.send(value);
      } catch {
        // Closed meanwhile; its close event tells the room.
      }
    },
    close(code, reason) {
      try {
        ws.close(code, reason);
      } catch {
        // Already closing or closed.
      }
    },
    getAttachment() {
      return (ws.deserializeAttachment() as Attachment | null) ?? null;
    },
    setAttachment(value) {
      try {
        ws.serializeAttachment(value);
      } catch {
        // A closed socket cannot take an attachment; it no longer counts as open either.
      }
    },
  };
}

/**
 * One room per host id. It keeps nothing in memory that correctness depends on: the sockets'
 * roles and identities are in their attachments and the room's claim and allow list in storage,
 * so the object can hibernate between frames. Keepalive pings are answered by the runtime.
 */
export class RelayRoom extends DurableObject<Env> {
  private readonly room: Room;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(KEEPALIVE.request, KEEPALIVE.response),
    );
    this.room = new Room({
      sockets: () =>
        ctx
          .getWebSockets()
          .filter((ws) => ws.readyState === WebSocket.OPEN)
          .map(wrap),
      storage: {
        get: (key) => ctx.storage.get(key),
        put: (key, value) => ctx.storage.put(key, value),
        getAlarm: () => ctx.storage.getAlarm(),
        setAlarm: (at) => ctx.storage.setAlarm(at),
      },
      now: () => Date.now(),
      sha256,
      randomId,
    });
  }

  async fetch(request: Request): Promise<Response> {
    const target = route(new URL(request.url));
    if (!target || !isUpgrade(request)) return text(404, 'Not found\n');
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    await this.room.open(wrap(server), target.role);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.room.message(wrap(ws), message);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.room.closed(wrap(ws));
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.room.closed(wrap(ws));
  }

  async alarm(): Promise<void> {
    await this.room.alarm();
  }
}
