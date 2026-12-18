# Remote control from a phone

A phone or tablet can follow and steer this computer's vault agent
conversations: see what each run is doing, send instructions, answer
permission requests and questions, and stop a run. irori on the computer does
the work; the phone is a window onto it. [ADR 092](decisions/092-remote-control.md)
records the decision.

## Use it

1. Open **Settings → Agents → Remote control** (設定 → エージェント → リモート操作).
2. Choose the **Address to listen on**:

   | Kind | When to choose it |
   | --- | --- |
   | Local network | The phone is on the same home or office Wi-Fi. |
   | Tailscale | The phone and the computer are on one Tailscale network, at home or away. |
   | This computer only | Testing on the same computer. |

   irori never listens on every network at once. The port is 47213 unless
   another app uses it; then choose another.
3. Turn on **Use remote control**. The row shows the address it listens at.
4. Press **Pair** and scan the QR code with the phone's camera. On the page
   that opens, name the device and press **Pair**. The code works for one
   device and for five minutes. **Open without a camera** shows the same link
   to open by hand; do not share it.
5. Add the page to the phone's home screen to open it like an app.

On Android, the irori app is the other way in ([ADR 095](decisions/095-an-android-app-that-connects-directly.md),
[`mobile/`](../mobile/README.md)). Choose a **Tailscale** address in step 2,
turn on Tailscale on the phone, and scan the QR code from the app's
**Scan the QR code** instead of the phone's camera. The app keeps each paired
computer, so one phone can control several. It shows the same screens as the
page. Its Google Play release is described in [`mobile/store/PLAY.md`](../mobile/store/PLAY.md).

The phone shows the requests waiting for an answer, the runs under way and the
vaults of this computer. In a conversation it shows the log as it happens, the
request cards, **Stop** while a run continues, and a box for the next
instruction. An instruction sent during a run waits in the queue, as in the
window. **New conversation** chooses one of the CLIs available on the
computer.

Each paired device is listed with when it paired, when it was last seen and
whether it is connected now. **Remove** ends its access at once. Turning remote
control off closes the listener and every phone's connection.

## What it covers

- Vaults on this computer, and their vault agent conversations. A vault on an
  SSH host and the irori agent stay on the computer for now.
- Reading conversations, sending, answering, stopping. There is no file, Git,
  terminal, Schema or settings operation from the phone.
- A conversation started from the phone runs in the **standard** access with
  the vault's configured model, whatever the computer's default access, so its
  permission requests reach the phone. An existing conversation keeps its own
  access, model and thinking level.
- Nothing arrives while the computer sleeps or irori is closed, and there are
  no push notifications.

## Security

Every request, reply and live event is sealed with a key the computer gave
that device at pairing (XChaCha20-Poly1305, with HKDF-SHA256 keys per
purpose). Another device on the network cannot read or forge them, a captured
request cannot be replayed to act twice, and a request from another website is
refused. Up to ten devices can be paired.

The page itself arrives over plain HTTP. Someone who can alter traffic on the
network could alter the page before it runs. Use remote control on a network
you trust, such as home or work, or over Tailscale, and not on public Wi-Fi.
The device key lives in the phone browser's storage, or, in the Android app,
in secure storage backed by the Android Keystore: anyone using the unlocked
phone can control irori until the device is removed. A key that
leaks reveals that device's recorded traffic (there is no forward secrecy).
Remove a phone you lose or give away.

Paired devices and the listening address are kept in
`<dataDir>/remote-control/state.json`, readable by this user only. They are
not synced, restored or exported with the environment.

## Protocol

The page in `src/remote-control/` is the reference client. The Android app in
`mobile/` speaks the same protocol, version `1`, with the same modules:
`src/domain/remote-envelope.ts` (pure JavaScript, no Node or DOM APIs),
`src/remote-control/protocol.ts` and the types in
`src/domain/remote-control.ts`, which `mobile/src/core/shared.ts` imports. A
change to them is checked against the app as well (`.github/workflows/mobile.yml`).
A native client sends no `Origin` header, which the listener accepts.

### Sealing

`seal(key, text, label)` is base64url (no padding) of a 24-byte random nonce
followed by the XChaCha20-Poly1305 ciphertext of the UTF-8 text, with the label
as associated data. Keys are 32 bytes:
`HKDF-SHA256(ikm = secret, salt = "irori remote control", info = "irori-remote/1 <purpose>")`
with purpose `pairing`, `call` or `answer`.

| Label | Sealed with | Carries |
| --- | --- | --- |
| `irori-remote/1 pair <pairingId>` | pairing key | `{ name }` |
| `irori-remote/1 paired <pairingId>` | pairing key | `{ deviceId, key, desktop }` |
| `irori-remote/1 call <deviceId>` | device call key | `{ id, at, op, input }` |
| `irori-remote/1 reply <deviceId> <id>` | device answer key | `{ ok: true, result }` or `{ ok: false, error: { code, message } }` |
| `irori-remote/1 event <deviceId> <streamId> <seq>` | device answer key | a `RemoteEvent` |

### Requests

Every request is a `POST` with a JSON body; a reply is JSON with `v: 1`. An
unsealed failure (`{ v, error: { code, message } }`) comes with an HTTP error
status: `UNAUTHORIZED` (401) means the device is no longer paired.

- **Pair.** The QR link is `http://<host>:<port>/#p=<pairingId>.<secret>`, the
  secret 32 random bytes. `POST /v1/pair` with
  `{ v: 1, pairing: pairingId, sealed }` returns `{ v: 1, sealed }`. The
  device key in it is base64url; keep it with `deviceId`.
- **Call.** `POST /v1/call` with header `x-irori-device: <deviceId>` and body
  `{ v: 1, sealed }`. `id` is a new UUID per call (send the same `id` again to
  retry: the same reply comes back and nothing is done twice), `at` the
  client's time in milliseconds (refused with `CLOCK` beyond five minutes).
- **Events.** `POST /v1/events`, sealed like a call with `op: "events"` and a
  fresh `id`, which becomes the stream id. The reply is NDJSON lines
  `{ seq, sealed }` with `seq` counting from 0. The first event is `ready` with
  the current activity; `ping` follows every 20 seconds; `closed` says the
  device was removed or remote control was turned off. A device keeps at most
  three streams; a fourth ends the oldest.

### Operations

| `op` | `input` | `result` |
| --- | --- | --- |
| `hello` | `{}` | The desktop's name, version and language; this device; the CLIs; the vaults; the activity (runs and waiting requests). |
| `conversations` | `{ scopeId }` | `{ rows }`: the vault's conversation summaries. |
| `conversation` | `{ scopeId, conversationId }` | The latest 300 events (details up to 2,000 characters), `earlier` (how many were left out), the active run, waiting requests, the queue and the access. |
| `send` | `{ scopeId, conversationId?, agent?, prompt }` | `{ conversationId, queued }`. Without `conversationId`, `agent` starts a new conversation. |
| `respond` | `{ requestId, allow, answers? }` | `{}`. `answers` maps a question's id to a string or strings, as the window sends them. |
| `cancel` | `{ scopeId, conversationId }` | `{}`. |

`agent` events carry the window's `AgentEvent`. A client merges them into a
conversation it loaded with `mergeHeldEvents` and `appendConversationEvents`
from `src/domain/event-merge.ts`, as the reference client does.
