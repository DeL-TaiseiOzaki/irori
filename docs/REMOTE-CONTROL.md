# Remote control from a phone

A phone or tablet can follow and steer this computer's agent
conversations: see what each run is doing, send instructions, answer
permission requests and questions, and stop a run. irori on the computer does
the work; the phone is a window onto it. The computer and the phone meet at
irori's relay, so each needs only the internet, on any network.
[ADR 092](decisions/092-remote-control.md) records the decision and
[ADR 096](decisions/096-remote-control-through-a-relay.md) the relay.

## Use it

1. Open **Settings → Agents → Remote control** (設定 → エージェント → リモート操作).
2. Turn on **Use remote control**. The row shows **Connected via
   relay.irori-ai.com** once this computer has reached the relay.
3. Press **Pair** and scan the QR code with the irori app, or with the phone's
   camera to open the page at `irori-ai.com/remote/`. Name the device and press
   **Pair**. The code works for one device and for five minutes. **Open without
   a camera** shows the same link to open by hand; do not share it.
4. On the page, add it to the home screen to open it like an app.

On Android, the irori app keeps each paired computer, so one phone can control
several ([ADR 095](decisions/095-an-android-app-that-connects-directly.md),
[`irori-mobile`](https://github.com/DeL-TaiseiOzaki/irori-mobile)). It shows the same screens as the page. Its
Google Play release is described in [the Google Play guide](https://github.com/DeL-TaiseiOzaki/irori-mobile/blob/main/store/PLAY.md).

The phone shows the requests waiting for an answer, the runs under way and the
workspaces of this computer, each with its irori agent and its vaults. In a conversation it shows the log as it happens, the
request cards, **Stop** while a run continues, and a box for the next
instruction. An instruction sent during a run waits in the queue, as in the
window. While a queue is held (a stop or a failure left it, or irori has
restarted), an instruction sent from the phone only joins it: the phone shows it
as waiting for the computer, and it runs when you let the queue go on there
([ADR 106](decisions/106-what-waits-failed-and-was-reviewed.md)). **New conversation** chooses one of the CLIs available on the
computer.

Each paired device is listed with when it paired, when it was last seen and
whether it is connected now. **Remove** ends its access at once. Turning remote
control off ends this computer's connection to the relay; the phones then say
that irori on the computer is not connected.

## What it covers

- Each workspace's irori agent, and the vaults with their vault agent
  conversations ([ADR 110](decisions/110-the-phone-works-by-workspace.md)). Those of a
  vault on an SSH host are on that host: the computer connects to it when the phone
  asks, unless `ssh` asks for a password or a code, which is answered at the computer.
- Reading conversations, sending, answering, stopping. There is no Git,
  terminal, Schema or settings operation from the phone, and no file is changed there.
- Reading the files a conversation made, changed or links to
  ([ADR 111](decisions/111-the-phone-reads-what-a-conversation-made.md)): notes, web pages,
  PDF, Word, slides, spreadsheets, images and text. **Files** in a conversation lists them, and
  the end of a run shows what it made. Other files of a vault cannot be read, apart from an image
  that a reply shows ([ADR 099](decisions/099-replies-as-a-page.md)) and what a listed note or
  page is shown with.
- A vault agent conversation started from the phone runs in the **standard** access with
  the vault's configured model, whatever the computer's default access, so its
  permission requests reach the phone. An existing conversation keeps its own
  access, model and thinking level.
- The irori agent runs as in the window: in full access without asking for
  permission (ADR 050), with the model set for it and its workspace's vaults
  handed to it, those on an SSH host included.
- Nothing arrives while the computer sleeps or irori is closed, and there are
  no push notifications. The relay holds no messages for later.

## Security and privacy

Every request, reply and live event is sealed with a key the computer gave
that device at pairing (XChaCha20-Poly1305, with HKDF-SHA256 keys per
purpose). The relay carries them but cannot read or alter them; it cannot
pair a device or act as one either, because it holds only the SHA-256 of each
device's relay token, itself derived from the key. A captured request cannot
be replayed to act twice. Up to ten devices can be paired.

The relay does see metadata: the IP addresses of the computer and the devices,
when they connect, this computer's room id, and the size and timing of what
passes. irori runs it on Cloudflare.

A file opened on the phone is shown by a second page, `irori-ai.com/remote/view/`, which may
connect to nothing: the client hands it the file. A web page of the vault runs its scripts there
in a frame with no origin and no network, so it reaches neither the device key nor a server. A
link pressed in a file is shown whole, and opens only when the person presses **Open**.

The page arrives over HTTPS from irori-ai.com, and may connect only to the
relay. The device key lives in the browser's storage for irori-ai.com, or, in
the Android app, in secure storage backed by the Android Keystore: anyone
using the unlocked phone can control irori until the device is removed. A key
that leaks reveals that device's recorded traffic (there is no forward
secrecy). Remove a phone you lose or give away.

This computer's room, its token and the paired devices are kept in
`<dataDir>/remote-control/state.json`, readable by this user only. So that
nothing is done twice after a restart, it also holds the ids and sealed replies
of each device's sends, answers and stops, however many, for the ten minutes in
which one could still be valid, not the words sent. They are not synced,
restored or exported with the environment. If another irori connects with the
same file, the first one stops and says so; turning remote control off and on
gives it a new room, and its devices pair again.

## Protocol

The page in `website/remote/` and the Android app in `irori-mobile/` are the
clients. They speak protocol version `1` with the same modules:
`src/domain/remote-envelope.ts` (pure JavaScript, no Node or DOM APIs),
`src/remote-control/protocol.ts` and the types in
`src/domain/remote-control.ts`. The Android app imports these from the sibling
desktop checkout through [its shared module](https://github.com/DeL-TaiseiOzaki/irori-mobile/blob/main/src/core/shared.ts).
[Mobile compatibility CI](../.github/workflows/mobile.yml) checks a pinned app
commit against desktop changes. To run the same checks, follow the
[mobile setup instructions](https://github.com/DeL-TaiseiOzaki/irori-mobile#develop) with this checkout as `../irori`.
The desktop's side is `src/host/remote-control.ts` and its connection to the
relay, `src/host/remote-relay.ts`.

### The relay

The relay's own frames, routes, limits and close codes are in
[`relay/README.md`](../relay/README.md#protocol-relay-v1). In short, both ends
open a WebSocket to `<relay>/v1/host/<room>` or `<relay>/v1/device/<room>` and
send `hello` with a token. The desktop's `allow` frames list the SHA-256
(base64url) of each client's relay token. A client then sends
`{ t: "msg", data }` and receives `{ t: "msg", data }`, `offline` and
`online`; the desktop sends and receives the same `data` addressed by
connection. `{"t":"ping"}` is answered with `{"t":"pong"}`. The relay never
parses `data`, which carries the frames below as JSON text.

### Sealing

`seal(key, text, label)` is base64url (no padding) of a 24-byte random nonce
followed by the XChaCha20-Poly1305 ciphertext of the UTF-8 text, with the label
as associated data. Keys are 32 bytes:
`HKDF-SHA256(ikm = secret, salt = "irori remote control", info = "irori-remote/1 <purpose>")`
with purpose `pairing`, `call`, `answer` or `relay`. The relay token is the
base64url of the `relay` key; it is never used to seal.

| Label                                              | Sealed with       | Carries                                                             |
| -------------------------------------------------- | ----------------- | ------------------------------------------------------------------- |
| `irori-remote/1 pair <pairingId>`                  | pairing key       | `{ name }`                                                          |
| `irori-remote/1 paired <pairingId>`                | pairing key       | `{ deviceId, key, desktop }`                                        |
| `irori-remote/1 call <deviceId>`                   | device call key   | `{ id, at, op, input }`                                             |
| `irori-remote/1 reply <deviceId> <id>`             | device answer key | `{ ok: true, result }` or `{ ok: false, error: { code, message } }` |
| `irori-remote/1 event <deviceId> <streamId> <seq>` | device answer key | a `RemoteEvent`                                                     |

### Frames

Every frame is JSON with `v: 1`. A client sends:

| `type`   | Fields                                                    | Answered by                             |
| -------- | --------------------------------------------------------- | --------------------------------------- |
| `pair`   | `rid`, `pairing`, `sealed`                                | `reply` (sealed as `paired`) or `error` |
| `call`   | `rid` (the call's `id`), `sealed`                         | `reply` or `error`                      |
| `events` | `rid` (the call's `id`, which names the stream), `sealed` | `event` frames until `end`, or `error`  |
| `close`  | `stream`                                                  | nothing; the desktop stops the stream   |

The desktop sends `reply { rid, sealed }`, `error { rid, error: { code,
message } }`, `event { stream, seq, sealed }` and `end { stream }`. An
`error` is unsealed and says only why the desktop refused to read the request:
`UNAUTHORIZED` means the device is no longer paired, `PAIRING_EXPIRED` that
the code is used or gone, `CONFLICT` that a stream's request was used before.
A refusal of the operation itself is a sealed reply with `ok: false`.

- **Pair.** The QR link is
  `https://irori-ai.com/remote/#r=<relay>&h=<room>&p=<pairingId>.<secret>`,
  with the relay URL-encoded, the room 16 random bytes and the secret 32, both
  base64url. The client connects to `<relay>/v1/device/<room>` with the
  pairing secret's relay token and sends `pair`. The device key in the reply
  is base64url; keep it with `deviceId` and the room's address. The relay then
  closes the pairing connection.
- **Call.** Connect with the device key's relay token. `id` is a new UUID per
  call (send the same `id` again to retry: the same reply comes back and
  nothing is done twice, also after irori restarted; `CONFLICT` when irori
  stopped before it had a reply to keep), `at` the client's time in
  milliseconds (refused with `CLOCK` beyond five minutes).
- **Events.** An `events` frame is sealed like a call with `op: "events"` and
  a fresh `id`. `seq` counts from 0. The first event is `ready` with the
  current activity; a later `ready` asks the client to read what it shows again;
  `ping` follows every 20 seconds; `closed` says the device
  was removed or remote control was turned off. A device keeps at most three
  streams; a fourth ends the oldest. A stream ends with its connection.

The clients map the connection's failures to codes of their own: `NETWORK`
(the relay could not be reached), `OFFLINE` (the desktop is not connected),
`BUSY` (the relay refused more traffic for now) and `TOO_LARGE`.

### Operations

| `op`            | `input`                                                      | `result`                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hello`         | `{}`                                                         | The desktop's name, version and language; this device; the CLIs; the vaults (from 0.3.101 `host` names the SSH host of one that is on one); the workspaces (`id`, `name`, the `scopeIds` of their vaults, `iroriAgentReady`); `iroriAgent` (`scopeId`, and `ready` when any workspace's is set up); the activity (runs and waiting requests, with the `workspaceId` of the irori agent's). |
| `conversations` | `{ scopeId, workspaceId? }`                                  | `{ rows }`: the conversation summaries of the vault, or of the irori agent in that workspace.                                                                                                                                                                                                                                                                                              |
| `conversation`  | `{ scopeId, conversationId, workspaceId? }`                  | The latest events, up to 300 and 2 MiB of JSON (details up to 2,000 characters), `earlier` (how many were left out), the active run, waiting requests, the queue and the access.                                                                                                                                                                                                           |
| `send`          | `{ scopeId, conversationId?, workspaceId?, agent?, prompt }` | `{ conversationId, queued, held? }`. Without `conversationId`, `agent` starts a new conversation. `held` (with `queued` false) means it joined a queue only the computer sends; nothing started.                                                                                                                                                                                           |
| `respond`       | `{ requestId, allow, answers? }`                             | `{}`. `answers` maps a question's id to a string or strings, as the window sends them.                                                                                                                                                                                                                                                                                                     |
| `cancel`        | `{ scopeId, conversationId, workspaceId? }`                  | `{}`.                                                                                                                                                                                                                                                                                                                                                                                      |
| `image`         | `{ scopeId, conversationId, workspaceId?, src }`             | `{ type, data }`: the MIME type and the base64 bytes (at most 1.5 MiB, drawn smaller when the file is larger) of the image a reply shows as `![…](src)`. `NOT_FOUND` when no reply of the conversation shows `src`, or it is not one image file of a vault on this computer that can be sent. From desktop 0.3.92; an older one answers `UNSUPPORTED_OPERATION`.                           |

From desktop 0.3.102; an older one answers both with `UNSUPPORTED_OPERATION`:

- `files` `{ scopeId, conversationId, workspaceId? }` returns `{ files }`, the newest first and at
  most 100: `scopeId` and `path` name the file, `vault` its vault, `view` how a client shows it
  (absent when only the computer opens it), `size` and `changedAt` when it is on this computer,
  and `linked` when only a reply links to it. Hidden files, deleted ones and those of a vault the
  phone does not see are left out.
- `file` `{ scopeId, conversationId, workspaceId?, file: { scopeId, path }, next? }` returns a
  piece of one of those files: `{ id, view, parts, total, offset, data }`. The bytes of all pieces,
  up to `total`, are those of `parts` end to end: the file, then what it is shown with. Ask for
  the next piece with `next: { id, offset }`. A piece is at most 1.5 MiB and a file, with what
  comes with it, 24 MiB. The computer keeps the last three files it made ready for two minutes
  after their last piece. `NOT_FOUND`: `files` does not tell of it. `TOO_LARGE`: open it on the
  computer. `ENDED`: ask again from the start.

A client passes the pieces to the page that shows them with `sendFile` from
`src/remote-control/file-view.ts`, which also has the messages the two exchange.

From desktop 0.3.100 the irori agent is addressed by `iroriAgent.scopeId` with the
`workspaceId` of the workspace. `conversations` and a `send` that starts a
conversation need it; the others use the conversation's own workspace when it is
absent. With a vault's `scopeId` it is ignored. An older desktop reports neither
`workspaces` nor `iroriAgent` and refuses a `workspaceId`.

`agent` events carry the window's `AgentEvent`, and `workspaceId` beside it for the irori agent's. A request's `text`, here, in a
conversation and in the activity, ends with what it is about (the command, the
files of a patch, what it grants), since a client shows the text alone. In a conversation, a message
with `unconfirmed` (irori stopped while handing it to a run, ADR 056) is followed by a `status` line that says
so. A client merges them into a
conversation it loaded with `mergeHeldEvents` and `appendConversationEvents`
from `src/domain/event-merge.ts`, as the page does.

## Development

`IRORI_REMOTE_RELAY` (`wss://…`, or `ws://` to this computer) and
`IRORI_REMOTE_PAGE` (`https://…`, or `http://` to this computer) point irori
at another relay and page; any other value is ignored. `relay/README.md`
describes running the relay with `wrangler dev`. The tests run the relay's
room in the test process (`tests/fixtures/local-relay.ts`), and the UI smoke
on a loopback relay that also serves the built page
(`tests/fixtures/network-relay.ts`).
