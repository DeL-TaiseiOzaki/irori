# ADR 096 — Remote control through a relay

Date: 2026-12-20. Status: owner decision; implemented for 0.3.70, relay deployed
2026-12-21.
Supersedes in part [ADR 092](092-remote-control.md) (decisions 1, 2, 3 and 7:
the listener, its address and port, the page it served, the pairing link and the
HTTP transport) and [ADR 095](095-an-android-app-that-connects-directly.md)
(decisions 2 and 4: the direct connection over Tailscale and cleartext traffic).
The sealing, the operations and what a phone may do stay as ADR 092 decided.

## Context

On 2026-12-20 the owner tried the Android app and found it tiresome: the app
said Tailscale was needed, and irori's settings asked them to choose a network
address. They asked for a simpler experience in which devices the person has
allowed connect to each other on whatever network each is on, and then for
what a server would cost.

A relay both ends connect out to removes the network question: nothing listens
on the computer, and the phone needs only the internet. Its cost depends on
WebSockets that stay open for hours while carrying little. Cloudflare Workers
with Durable Objects bill a hibernating WebSocket for neither memory nor time,
and count incoming messages at 20 to a request: the Free plan gives 100,000
requests and 13,000 GB-s a day, the Paid plan ($5 a month) 1 million requests
and 400,000 GB-s, then $0.15 per million requests and $12.50 per million GB-s.
Cloud Run, the other candidate, bills an instance for as long as a WebSocket
is open, ends connections after 60 minutes at most, and keeps a session on
one instance only as a best effort.

The owner decided the same day: switch entirely to Cloudflare Durable Objects,
and discard the other ways of connecting. irori-ai.com moved its DNS to
Cloudflare, so the relay is `relay.irori-ai.com`, and the page a phone's
browser opens moved to the website, `irori-ai.com/remote/`.

## Decision

1. **One relay, run by irori.** `relay/` is a Cloudflare Worker that routes
   `/v1/host/<room>` and `/v1/device/<room>` WebSockets to one SQLite-backed
   Durable Object per room, using the WebSocket Hibernation API, so a quiet
   room costs nothing. It authenticates both ends and forwards text it never
   parses ([relay protocol](../../relay/README.md#protocol-relay-v1)). It is
   versioned and deployed on its own by `.github/workflows/relay.yml`, which
   the owner dispatches with their Cloudflare secrets; the desktop package
   never holds it.
2. **The desktop keeps one connection out.** Turning remote control on gives
   this computer a room: a random 16-byte id and a 32-byte token, kept with the
   devices in `<dataDir>/remote-control/state.json`. The first connection
   claims the room with the token's SHA-256. The desktop reconnects after a
   drop, waiting 1 second at first and up to 60, with jitter, and checks a
   quiet connection every 30 seconds. If the relay refuses the token, or
   another irori connects with the same settings, the settings say so;
   turning remote control off and on then makes a new room, and devices pair
   again. There is no address, port or network to choose.
3. **The desktop says who may enter.** It sends the relay the SHA-256 of each
   client's relay token: one per paired device, and one for the pairing code
   on show, which expires with it. A relay token is
   `HKDF-SHA256(secret, info "irori-remote/1 relay")` of the pairing secret or
   the device key, so the relay learns neither. Removing a device closes its
   connections at the relay and keeps it out. A used pairing code is revoked
   once its answer is on its way.
4. **The messages are those of ADR 092, framed for the relay.** Pairing,
   calls, replies and events are sealed as before; a client sends `pair`,
   `call`, `events` and `close` frames, and the desktop answers with `reply`,
   `error`, `event` and `end`, matched by request id or stream id
   ([protocol](../REMOTE-CONTROL.md#protocol)). A conversation's snapshot
   leaves out its oldest events to stay within 2 MiB, so a sealed reply fits
   one relay frame.
5. **The pairing link names the relay and the room.** The QR code is
   `https://irori-ai.com/remote/#r=<relay>&h=<room>&p=<pairingId>.<secret>`.
   The fragment never reaches a server. The app reads it; a phone's camera
   opens the page, which reads it the same way. A link may name only a
   `wss://` relay, or a `ws://` relay on the same computer for development.
6. **The page is part of the website.** `website/remote/` is built with the
   website and published with it, at each published preview or a dispatch of
   the website workflow. Its policy lets it load only its own files and
   connect only to `wss://relay.irori-ai.com`. It keeps its device key in the
   browser's storage for irori-ai.com.
7. **The app uses TLS only.** The Android app connects to the relay over
   `wss://`, no longer allows cleartext traffic, and forgets pairings made with
   a computer's address, with their keys. It closes its connection when it
   leaves the screen. React Native's WebSocket sends no `Origin`, or the
   relay's own, where no page is served; the relay admits both, and a
   browser's page only from irori-ai.com.
8. **Offline is said, not guessed.** A device in a room hears `offline` when
   the desktop's connection ends and `online` when it returns. The app and the
   page say that irori on the computer is not connected, and follow it again
   as soon as it is back.
9. **Development points elsewhere explicitly.** `IRORI_REMOTE_RELAY`
   (`wss://…`, or `ws://` to this computer) and `IRORI_REMOTE_PAGE` name
   another relay and page; any other value is ignored. The settings offer no
   choice of relay.

## Consequences

- Remote control works wherever the computer and the phone each have the
  internet, with no Tailscale and no network choice. The page now arrives over
  HTTPS from irori-ai.com, which closes ADR 092's open risk of a page altered
  on the local network; it trusts the website's hosting and domain instead.
- The relay cannot read or alter a message, but it sees metadata: the IP
  addresses of the computer and the devices, when they connect, the room id,
  and the size and timing of frames. The privacy policy and Google Play's
  data safety answers say so. Cloudflare processes that traffic.
- Remote control needs the relay. When it is down there is no other way in,
  by the owner's decision. irori pays for it: the Free plan suffices for
  development, and the Paid plan is recommended before public release.
- Settings from the listener version start over, off, with a notice to turn
  remote control on and pair devices again.
- A room admits at most 32 device connections and the desktop at most ten
  paired devices; a device frame is at most 256 KiB and a desktop frame 4 MiB.
  The production WebSocket message limit was not measured; local workerd
  accepted 5 MiB.
- `ws` (MIT) is a new development dependency for the loopback relay the UI
  smoke runs; nothing new ships in the desktop package.

## Not in this step

Push notifications, an iOS build, SSH-host vaults and the irori agent (as in
ADR 092), a relay chosen in the settings, and the deployment itself, which
needs the owner's Cloudflare account and secrets.
