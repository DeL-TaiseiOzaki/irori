# ADR 095 — An Android app that connects directly

Date: 2026-12-18. Status: implemented. Decisions 2 and 4 (a
direct connection over Tailscale, cleartext traffic) are superseded by
[ADR 096](096-remote-control-through-a-relay.md): the app reaches the computer
through irori's relay over TLS.
Builds on [ADR 092](092-remote-control.md).

**Repository update, 2026-12-22.** The app, Android builds and Play listing
moved from `mobile/` to [irori-mobile](https://github.com/DeL-TaiseiOzaki/irori-mobile).
The paths below describe the original layout. The app now imports the same
modules from the sibling `irori/` checkout. Its integration tests run against
the desktop in both repositories. The Play workflow now requires an explicit
versionCode because its run numbers restarted.

## Context

ADR 092 gave the phone a page that the desktop serves, and left a native
client for later. The owner decided on 2026-12-18 to build one: both platforms
are the aim, Expo is the way to build both with little effort, Android comes
first, and Tailscale is the network to assume.

A native app adds what a page served over HTTP cannot keep: the device key in
the system's secure storage instead of a browser's, several computers paired
from one phone, the QR code read inside the app, and a home for notifications
later. It needs nothing new from the desktop. The protocol already seals every
call and reply, and the listener accepts a client that sends no `Origin`.

The comparison point was Orca's mobile app, read at
[`ee61e3bd418fee71b483f4f3db8fb2ed931d42a2`](https://github.com/stablyai/orca/tree/ee61e3bd418fee71b483f4f3db8fb2ed931d42a2):
an Expo app in the desktop's repository that talks to the desktop on the local
network or through Orca's relay, with a separate push service.

## Decision

1. **An Expo app in `irori/mobile/`.** Expo SDK 58, React Native 0.88 and
   Expo Router, in TypeScript. It lives beside the desktop because it speaks
   the desktop's protocol with the desktop's own code:
   `mobile/src/core/shared.ts` imports `src/domain/remote-envelope.ts`,
   `src/remote-control/protocol.ts`, the event merging the window uses and
   the types, and nothing else of `src/`. Metro resolves the packages those
   files import from `mobile/node_modules`.
2. **A direct connection, assumed over Tailscale.** The app calls the
   listener at the address the QR code carries, as the page does. The person
   chooses the computer's Tailscale address in Settings and runs Tailscale on
   the phone; a home network works the same way. There is no relay.
3. **Pairing and keys.** The app reads the QR code with its own camera
   (`expo-camera`), or a pasted link. Each computer's device key is one
   `expo-secure-store` item (the Android Keystore), kept apart from the list
   of computers. Pairing again with an address already paired replaces that
   pairing.
4. **Plain HTTP to the listener.** Every call, reply and event is already
   sealed with the device's keys, and Tailscale encrypts the link. The app is
   allowed cleartext traffic for that (`expo-build-properties`,
   `usesCleartextTraffic`).
5. **While the app is in front.** The event stream is followed only while the
   app is in the foreground: it pauses in the background, and on return it
   reconnects and reloads the vault and conversation on the screen. A failed
   connection says why: the computer cannot be reached, or the clocks differ.
6. **The page's screens and words.** Home (requests waiting, runs under way,
   vaults), a vault's conversations, a new conversation with a choice of CLI,
   and a conversation with its transcript, request cards, **Stop** and an
   instruction box. Labels, colours and the standard access of a conversation
   started from the phone are the page's; the app speaks the desktop's
   language once it has said hello.
7. **What Hermes lacks is filled at start.** `crypto.getRandomValues` comes
   from `expo-crypto`. A UTF-8 decoder that refuses malformed input replaces
   `TextDecoder` if the engine's ignores `fatal`.
8. **Built apart from the desktop.** The release policy leaves `mobile/` out
   of the desktop's releases, and the app has its own version (0.1.0).
   `.github/workflows/mobile.yml` type-checks and tests it, builds an arm64
   APK signed with the generated project's debug key, and keeps it as a
   workflow artifact for testing. Publishing an APK with a GitHub release and
   the application id (`io.github.deltaiseiozaki.irori`, provisional) need the
   owner's decision.
9. **Google Play, with Play App Signing.** Google keeps the key that signs the
   app on phones; the owner's upload key lives only in the repository's
   secrets. `.github/workflows/mobile-release.yml`, dispatched by the owner,
   builds the app bundle, signs it with that key
   (`mobile/plugins/with-upload-signing.js`) and refuses a bundle signed by
   anything else; the versionCode is its run number unless given.
   `mobile/store/` holds the listing, its graphics and the answers Play
   Console asks for ([PLAY.md](https://github.com/DeL-TaiseiOzaki/irori-mobile/blob/main/store/PLAY.md)); the privacy policy
   is a page of the website. The developer account, the upload key and every
   submission are the owner's.

## Consequences

- A change to the protocol's modules must keep the app working. The mobile
  workflow runs on changes to `src/domain/` and `src/remote-control/`, and the
  desktop's tests drive the app's session (`mobile/src/core/session.ts`)
  against the real listener.
- iOS uses the same code. It still needs an App Transport Security exception
  for HTTP to Tailscale addresses and Apple signing.

## Not in this step

An iOS build, notifications, a relay, SSH-host vaults and the irori agent
(as in ADR 092), the store release itself, and opening the app from the
phone's own camera: the QR code carries the page's `http` link, which opens
the browser.
