import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { KEEPALIVE, Room, type Attachment, type Role, type RoomSocket } from '../../relay/src/room';

/*
 * The relay (ADR 096) on this computer's loopback address, for what connects over a
 * real network: the Electron app's main process and a browser page. It runs the
 * room logic the Durable Object runs (relay/src/room.ts) and checks origins as the
 * Worker does. It can also serve the built remote control page at /remote/, so the
 * page, like the one at irori-ai.com, is a site the relay admits.
 */

export interface NetworkRelay {
  /** The relay's origin, `ws://127.0.0.1:<port>`. */
  origin: string;
  /** The page's address, when one is served. */
  page: string;
  close(): Promise<void>;
}

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

interface RoomState {
  room: Room;
  sockets: Map<WebSocket, RoomSocket>;
  store: Map<string, string>;
  chain: Promise<void>;
  alarm?: ReturnType<typeof setTimeout>;
  alarmAt: number | null;
}

export async function startNetworkRelay(options: { pageDir?: string } = {}): Promise<NetworkRelay> {
  const rooms = new Map<string, RoomState>();
  const run = (state: RoomState, work: () => void | Promise<void>) => {
    state.chain = state.chain.then(work).catch((error: unknown) => {
      console.error('network relay', error);
    });
  };
  const roomOf = (hostId: string) => {
    const known = rooms.get(hostId);
    if (known) return known;
    const state: RoomState = {
      sockets: new Map(),
      store: new Map(),
      chain: Promise.resolve(),
      alarmAt: null,
      room: undefined as unknown as Room,
    };
    state.room = new Room({
      sockets: () => [...state.sockets.values()],
      storage: {
        get: async <T>(key: string) => {
          const value = state.store.get(key);
          return value === undefined ? undefined : (JSON.parse(value) as T);
        },
        put: async (key, value) => {
          state.store.set(key, JSON.stringify(value));
        },
        getAlarm: async () => state.alarmAt,
        setAlarm: async (at) => {
          state.alarmAt = at;
          clearTimeout(state.alarm);
          state.alarm = setTimeout(
            () => {
              state.alarmAt = null;
              run(state, () => state.room.alarm());
            },
            Math.max(0, at - Date.now()),
          );
          state.alarm.unref();
        },
      },
      now: Date.now,
      sha256: async (text) => createHash('sha256').update(text, 'utf8').digest('base64url'),
      randomId: () => randomUUID(),
    });
    rooms.set(hostId, state);
    return state;
  };

  const port = await new Promise<number>((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port: free } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(free));
    });
  });
  const origin = `ws://127.0.0.1:${port}`;
  const pageOrigin = `http://127.0.0.1:${port}`;

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', pageOrigin);
    const name = url.pathname.startsWith('/remote/') && (url.pathname.slice(8) || 'index.html');
    if (
      options.pageDir &&
      name &&
      /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(name)
    ) {
      void readFile(path.join(options.pageDir, name)).then(
        (body) => {
          response.writeHead(200, {
            'content-type': types[path.extname(name)] ?? 'application/octet-stream',
            // As GitHub Pages: a frame without an origin loads its modules across origins.
            'access-control-allow-origin': '*',
          });
          response.end(body);
        },
        () => {
          response.writeHead(404);
          response.end();
        },
      );
      return;
    }
    response.writeHead(url.pathname === '/' ? 200 : 404, { 'content-type': 'text/plain' });
    response.end(url.pathname === '/' ? 'irori relay\n' : 'Not found\n');
  });
  const sockets = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', pageOrigin);
    const found = /^\/v1\/(host|device)\/([A-Za-z0-9_-]{22})$/.exec(url.pathname);
    const from = request.headers.origin ?? null;
    // As the Worker: the desktop sends no Origin, and a page must be one the relay admits.
    const admitted =
      found &&
      (found[1] === 'host'
        ? from === null
        : from === null || from === pageOrigin || from === origin);
    if (!admitted) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const state = roomOf(found[2]);
      let attachment: string | null = null;
      const wrapped: RoomSocket = {
        send: (text) => {
          if (ws.readyState === ws.OPEN) ws.send(text);
        },
        close: (code, reason) => {
          state.sockets.delete(ws);
          ws.close(code, reason);
        },
        getAttachment: () => (attachment === null ? null : (JSON.parse(attachment) as Attachment)),
        setAttachment: (value) => {
          attachment = JSON.stringify(value);
        },
      };
      state.sockets.set(ws, wrapped);
      run(state, () => state.room.open(wrapped, found[1] as Role));
      ws.on('message', (data, binary) => {
        const text = binary ? undefined : data.toString();
        // Answered without waking the room, as the Durable Object's auto-response does.
        if (text === KEEPALIVE.request) return ws.send(KEEPALIVE.response);
        run(state, () => state.room.message(wrapped, text ?? new Uint8Array(data as Buffer)));
      });
      ws.on('close', () => {
        state.sockets.delete(ws);
        run(state, () => state.room.closed(wrapped));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    origin,
    page: `${pageOrigin}/remote/`,
    async close() {
      for (const state of rooms.values()) {
        clearTimeout(state.alarm);
        for (const ws of state.sockets.keys()) ws.terminate();
      }
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
