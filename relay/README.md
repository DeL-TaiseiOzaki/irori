# irori relay

The relay connects irori on a desktop with the phones and pages paired to it, wherever each
of them is, without opening a port on the desktop. Both ends connect out to this Cloudflare
Worker over WebSocket, and one Durable Object per desktop (a _room_) forwards frames between
them. It is versioned and deployed on its own; the desktop package never holds it.

## What it is and is not

- **It forwards sealed frames.** Every application message is sealed end to end with keys the
  desktop gives each device at pairing ([Sealing](../docs/REMOTE-CONTROL.md#sealing)). The
  relay holds none of those keys and never parses `data`: it cannot read a message, and it
  cannot forge or alter one, because a changed frame no longer opens. It can drop, delay or
  reorder frames, and it sees their sizes, timing, the host id and the clients' addresses.
- **It decides who reaches whom.** The first desktop to connect to a host id claims the room
  with its host token. The desktop then lists the clients it allows, each by the SHA-256 of
  that client's relay token. The relay stores only these hashes.
- **It is not a mailbox.** Nothing is queued while the desktop is offline, and there are no
  push notifications. A device hears `offline` and `online` instead.

## Layout

| Path | Contents |
| --- | --- |
| `src/room.ts` | The room logic: authentication, allow list, forwarding, limits, hello timeout. Plain TypeScript with no Cloudflare or Node imports, written against small socket, storage and clock interfaces, so Node tests can run a relay in-process (`tsconfig.room.json` keeps it that way). |
| `src/index.ts` | The Worker (routes, Origin checks) and the `RelayRoom` Durable Object, which adapts the Hibernation WebSocket API to `room.ts`. |
| `test/room.test.ts` | Unit tests of `room.ts` in Node, with fake sockets, storage, alarm and clock. |
| `test/worker.test.ts` | The Worker and Durable Object in workerd (`@cloudflare/vitest-plugin`), over real WebSockets. |
| `wrangler.jsonc` | The Worker's configuration. |

## Protocol (relay v1)

All frames are JSON text. `data` is always an opaque string the relay passes on unchanged.

### Routes

| Request | Answer |
| --- | --- |
| `GET /` | `200`, `text/plain`: `irori relay` |
| `GET /v1/host/<hostId>` with `Upgrade: websocket` | The desktop's WebSocket. Refused with `403` when the request has an `Origin` header. |
| `GET /v1/device/<hostId>` with `Upgrade: websocket` | A phone app's or browser page's WebSocket. An `Origin` header, when present, must be one of `ALLOWED_ORIGINS` (comma-separated, exact match) or the relay's own origin, else `403`. A native client sends none, or (React Native on Android and iOS) the relay's own origin, where no page is served. |
| Either WebSocket route without an upgrade | `426` |
| Anything else, or a `hostId` that is not 22 base64url characters (16 random bytes) | `404` |

Each `hostId` maps to one room, `ROOMS.idFromName(hostId)`.

### Tokens and hashes

A hash is the SHA-256 of the token string's UTF-8 bytes (the base64url text as sent, not its
decoded bytes), written as base64url without padding: 43 characters.

- The host token is 32 random bytes in base64url (43 characters).
- A device token is a base64url string of 16 to 128 characters.

### Host

| Frame from the host | Effect |
| --- | --- |
| `{"t":"hello","token","allow":[Entry, ...]}` | Must be the first frame, within 10 s (else close `4408`). An invalid hello closes `4401`. An unclaimed room stores the token's hash; a claimed one with another hash closes `4401`. The stored allow list becomes `allow`. A previous host socket closes `4409` "replaced". Connected devices that the new list no longer allows close `4403` without a `gone` to the new host. Then the host gets `{"t":"ready","devices":[{conn,id,kind}, ...]}` and every connected device gets `{"t":"online"}`. |
| `{"t":"allow",...Entry}` | Adds the entry, or replaces the one with its `id`. Beyond 16 entries, `{"t":"error","message"}`. |
| `{"t":"revoke","id"}` | Removes the entry and closes that id's device sockets with `4403`. |
| `{"t":"send","conn","data"}` | Sends `{"t":"msg","data"}` to that device socket, or answers `{"t":"gone","conn"}`. |
| `{"t":"drop","conn"}` | Closes that device socket with `1000`, or answers `{"t":"gone","conn"}`. |
| Anything else | `{"t":"error","message"}`; the socket stays open. |

`Entry` is `{"id","kind","hash","expires"?}`: `id` 1 to 64 characters of `[A-Za-z0-9_-]`,
unique in the list; `kind` `"device"` or `"pairing"`; `hash` as above; `expires` epoch
milliseconds. At most 16 entries; unknown fields are dropped.

| Frame to the host | When |
| --- | --- |
| `{"t":"open","conn","id","kind"}` | A device authenticated. `conn` is a random id of that connection. |
| `{"t":"msg","conn","id","kind","data"}` | A device sent `data`. |
| `{"t":"gone","conn"}` | A device socket closed, for any reason (including `drop`, `revoke`, `allow` and limits). |

When the host socket closes, every device gets `{"t":"offline"}`.

### Device

| Frame from the device | Effect |
| --- | --- |
| `{"t":"hello","token"}` | Must be the first frame, within 10 s (else close `4408`). The hash must match an entry whose `expires`, if any, is still ahead; otherwise close `4401`. With 32 devices already connected, close `4429`. Then `{"t":"ready","online":<host connected>}`, and the host gets `open`. |
| `{"t":"msg","data"}` | Forwarded to the host as `msg`; with no host, answered `{"t":"offline"}`. |
| Anything else | `{"t":"error","message"}`; the socket stays open. |

A connected device stays only while an entry with its `id` and the hash it authenticated with
remains: replacing a device's entry with a new hash closes its old connections. `expires` only
limits new hellos; it does not close a socket that authenticated in time.

### Both

- `{"t":"ping"}`, sent exactly so, is answered `{"t":"pong"}` by the runtime without waking the
  room. A ping the room does receive (for example with spaces) gets the same answer.
- A binary frame closes `1003`.
- A device frame over 256 KiB (UTF-8 bytes) closes `4413`. A host frame over 4 MiB is answered
  with an error and not forwarded.
- A device socket may send a burst of 60 frames, refilled at 20 per second; beyond that it
  closes `4429`. The limiter lives in memory and starts full when the room wakes.

### Close codes

| Code | Meaning |
| --- | --- |
| `1000` | Dropped by the host. |
| `1003` | Binary frame. |
| `4401` | Invalid hello, wrong host token, or a device token the host does not allow. |
| `4403` | Revoked, or left out of the host's allow list. |
| `4408` | No hello within 10 s. |
| `4409` | Replaced by a newer host connection. |
| `4413` | Device frame too large. |
| `4429` | Too many devices in the room, or frames sent too fast. |

`src/room.ts` exports them as `CLOSE`, the limits as `LIMITS` and the frame types.

### State

Storage holds `host` (the host token's hash) and `allow` (the entries). Each socket's
attachment holds its role, `conn`, when it opened and, once authenticated, its entry's id, kind
and hash. A room keeps nothing else, so it can hibernate between frames; a storage alarm closes
sockets that are still without a hello after 10 s. A claimed room stays claimed: a desktop that
loses its host token starts over with a new host id.

## Development

Node 24, as the desktop uses.

```sh
cd relay
npm ci
npm run dev        # wrangler dev at http://localhost:8787 (ws://localhost:8787/v1/...)
npm run typecheck  # the Worker, the tests, and room.ts on its own without platform types
npm test           # the room in Node, then the Worker and Durable Object in workerd
```

`npm run dev` and the tests run workerd locally; neither needs a Cloudflare account.

## Deployment

Run the **Verify and deploy the relay** workflow ([`relay.yml`](../.github/workflows/relay.yml))
by hand. Its `deploy` job runs only on that manual dispatch, after the checks pass, and runs
`wrangler deploy` with two repository secrets:

- `CLOUDFLARE_API_TOKEN`: an API token that may deploy Workers on the account (Cloudflare's
  _Edit Cloudflare Workers_ template); for the custom domain its Workers Routes permission
  must also cover the irori-ai.com zone. Leave its client IP filtering empty: GitHub-hosted
  runners change address, and a filtered token fails with `Cannot use the access token from
  location` (code 9109).
- `CLOUDFLARE_ACCOUNT_ID`: the account's ID.

The job stops with an error when either secret is empty. The first deployment creates the
`RelayRoom` class from migration `v1` as a SQLite-backed Durable Object, the kind the Workers
Free plan offers. Renaming or removing the class needs a new migration.

**Custom domain.** `relay.irori-ai.com` is a Workers Custom Domain: Cloudflare creates its DNS
record and certificate, which requires the irori-ai.com zone, with its DNS, on the same
Cloudflare account. Until the zone is there, remove the `routes` entry from `wrangler.jsonc`
and use the `workers.dev` address (`workers_dev` is on). Pages may connect from
`https://irori-ai.com`; list other origins in `ALLOWED_ORIGINS`.

## Cost notes

- **Hibernation.** The room accepts sockets with the Hibernation WebSocket API and keeps no
  state in memory, so between frames the runtime may evict it while the sockets stay open.
  Durable Objects are billed for the time an object is active, not for idle open sockets.
- **Keepalives.** `{"t":"ping"}` is registered as the room's WebSocket auto-response, so the
  runtime answers it without waking the room. Clients should send exactly that text.
- **Requests.** Each connection is one Worker request and one Durable Object request; each
  frame that reaches the room is billed as Durable Object usage. Storage is a few hundred bytes
  per room, plus one alarm write per new connection.

Check Cloudflare's current Workers and Durable Objects pricing and limits before relying on
these notes; they describe how the relay uses the platform, not the prices.
