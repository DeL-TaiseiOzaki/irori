# ADR 092 — Remote control from a paired phone

Date: 2026-12-17. Status: implemented for 0.3.58. Decisions 1, 2, 3 and 7
(the listener, the page it served, the pairing link and the HTTP transport)
are superseded by [ADR 096](096-remote-control-through-a-relay.md): remote
control now connects through irori's relay.
Builds on [ADR 005](005-host-and-references.md),
[ADR 009](009-agent-access-and-extension-compatibility.md),
[ADR 020](020-parallel-conversations.md) and
[ADR 034](034-irori-mode-threads.md). Adds, for this one opt-in surface, the
remote listener that [External tools](../EXTERNAL-TOOLS.md) leaves out.

Revised by [ADR 106](106-what-waits-failed-and-was-reviewed.md): an instruction sent into a held queue
only joins it.
Decisions 5 and 6 are revised by [ADR 110](110-the-phone-works-by-workspace.md)
(0.3.100): the phone works by workspace and reaches the irori agent.

## Context

The owner asked for remote control of irori, developed in parallel with mobile
support. A vault agent run often outlasts the person's time at the desk: it
stops on a permission request or a question, or it finishes and waits for the
next instruction. Without the computer in front of them the person cannot see
it, answer it or stop it.

irori's existing external surface, [External tools](../EXTERNAL-TOOLS.md), is
a loopback service for tools on the same computer. It deliberately adds no relay, remote listener or offline
delivery. A phone is another device, so remote control needs a listener another
device can reach, with its own pairing and protection.

The comparison point was Orca's mobile pairing, read at
[`ee61e3bd418fee71b483f4f3db8fb2ed931d42a2`](https://github.com/stablyai/orca/tree/ee61e3bd418fee71b483f4f3db8fb2ed931d42a2):
a LAN listener chosen by the person, a QR code that
carries a one-time secret in the URL fragment, per-device keys, end-to-end
encryption in pure JavaScript (a page served over LAN HTTP has no
`crypto.subtle`), revocable devices, idempotent requests and resync by
snapshot. Orca also offers a cloud relay; irori does not add one now.

## Decision

1. **Off until turned on, per device.** Settings → Agents → Remote control
   turns it on. The listener binds to one address of this computer that the
   person chooses — a home or office network, a Tailscale address, or loopback —
   and never to every interface. The default port is 47213. The choice and the
   paired devices are device state in a 0600 file
   (`<dataDir>/remote-control/state.json`), never synced or exported.
2. **The desktop serves the phone's page.** `GET /` serves a small page built
   from `src/remote-control/` into `dist-host/remote-control/`: plain DOM code,
   no framework, everything the agent wrote rendered as text. It has a strict
   CSP (`default-src 'none'`, scripts and connections to itself only), no
   referrer and no framing. A native mobile client may replace it; the
   [protocol](../REMOTE-CONTROL.md#protocol) is the contract between the two
   workstreams.
3. **Pairing is a one-time code.** The settings show a QR code of
   `http://<address>:<port>/#p=<pairingId>.<secret>`, good for five minutes and
   one device, replaced by the next. The secret stays in the fragment, which a
   browser does not send; the page removes it from the address bar and history
   at once. Five unreadable attempts end the code. A paired device receives a
   random 32-byte key of its own. At most ten devices are paired, each listed
   with when it paired, when it was last seen and whether it is connected, and
   each can be removed. Removing a device ends its open streams immediately.
4. **Every message is sealed.** Requests, replies and stream events are sealed
   with XChaCha20-Poly1305 (`@noble/ciphers`). HKDF-SHA256 derives separate
   keys for pairing, calls and answers from the pairing secret or device key.
   Each seal binds a label naming its kind, device, request and stream
   position, so a message cannot be replayed under another meaning. A call
   carries its time; one more than five minutes off is refused. A call repeated
   within ten minutes gets the same sealed reply and acts once. Requests from
   another site's page are refused by Origin.
5. **The phone does what a person does at a conversation, and no more.** The
   operations are `hello`, `conversations`, `conversation`, `send`, `respond`
   and `cancel`, each validated by a strict schema. There is no file, Git,
   terminal, settings or Schema operation. They cover local vaults only: a
   vault on an SSH host and the irori agent stay on the computer in this first
   version. _Extended by [ADR 099](099-replies-as-a-page.md) (0.3.92): `image`
   reads an image file that a reply of the conversation shows._
6. **Runs keep the computer's rules.** A conversation started from the phone
   uses standard access (ADR 009) and the vault's configured model, whatever
   the device's default access, so its permission requests reach the person.
   An existing conversation keeps its own access, model and thinking level.
   A message sent while a run continues is queued as in the window (ADR 020),
   and the queue goes on after a completed run; after a stop or a failure it
   waits for the next send, which lets it go on (ADR 034). Requests answered on the phone
   or in the window settle in both.
7. **Live view by stream and snapshot.** `POST /v1/events` streams NDJSON
   frames, each a sealed event with a sequence number bound into its label,
   with a ping every 20 seconds. A conversation is read as a snapshot of its
   latest 300 events, with long details shortened. The page merges events that
   arrive while a snapshot loads, reconnects with backoff and reloads the view
   it shows when it returns from the background.

## Consequences

- The page itself travels over plain HTTP. An attacker who can actively alter
  traffic on the network can alter the page before it runs, and so the keys it
  holds. Sealing protects the messages against passive observers and other
  devices on the network, not against such an active attacker. The settings
  say to use a trusted network or Tailscale; the documentation says so too.
- The device key is the only credential, held in the phone browser's storage.
  Anyone with the unlocked phone controls the paired desktop until the device
  is removed. There is no forward secrecy: a leaked key reveals recorded
  traffic of that device.
- Nothing is delivered while the computer sleeps or irori is closed, and there
  are no push notifications. A relay, notifications and a native client are
  separate decisions that can reuse this protocol.
- `@noble/ciphers`, `@noble/hashes` (MIT, bundled into the host and the phone
  page) and `uqr` (MIT, bundled into the window for the QR code) are added.
