# irori continuation handoff

The threads still open, as of 2026-12-11 after 0.3.45. What changed is in the
[release notes](releases/) and pull requests, not here; [STATUS](STATUS.md) says
where each kind of record is kept, and [HANDOFF-HISTORY](HANDOFF-HISTORY.md)
holds the handoff entries up to 0.3.45.

Add a thread when work is handed over unfinished, the owner is asked something,
or the owner wants a follow-up kept, and remove it when it closes. Open pull
requests are on GitHub and are not listed here.

## For the owner

- **Merged branches stay on GitHub.** The repository holds over a hundred
  branches, most of them merged; agents here may not delete a branch there. The
  repository setting **Automatically delete head branches** would remove each
  one at its merge.

## Follow-ups to take up when asked

- **Branches** (0.3.39, [ADR 088](decisions/088-branches-are-chosen-at-clone-and-switched-from-the-window.md)):
  creating a branch from the window, and whether a switch made in a terminal
  inside a Contents repository should update `.irori/repositories.json`.
- **The agent dock** (0.3.38): whether its width should also be kept per vault.
- **A vault on an SSH host** (0.3.37, [ADR 083](decisions/083-a-vault-on-an-ssh-host-connects-folders-of-its-host.md)'s
  "Not in this step"): **Publish to GitHub…** there, with the host's `gh` account
  shown; kept copies of materials; choosing the work folder there; a GitHub
  repository or Drive connected on a host.
- **Remote control and mobile support** (0.3.58, [ADR 092](decisions/092-remote-control.md)):
  remote control is developed alongside mobile support, and a mobile client
  builds on its [protocol](REMOTE-CONTROL.md#protocol). Not in the first
  version: SSH-host vaults and the irori agent from the phone, notifications,
  and a relay for use without a shared network. The native client is an Expo
  app in `mobile/` ([ADR 095](decisions/095-an-android-app-that-connects-directly.md)),
  Android first over Tailscale. Google Play release is prepared in
  [`mobile/store/PLAY.md`](../mobile/store/PLAY.md): a signed bundle workflow,
  the listing and the privacy policy. The Play Console account, the upload key,
  the final application id and iOS wait for the owner.

## Not yet verified

- **macOS and Windows.** The release notes of the 0.3 series were verified on
  Linux, and most list macOS and Windows as not run. CI builds and launches the
  packages on both; no trial of those changes on the owner's devices is recorded.
- **Tests that fail on some machines without any change.** Each is reported in
  release notes and not yet fixed:
  - `scripts/vault-split-ui-smoke.ts`, at closing the third lane: another lane
    covers its button (0.3.45's machine and a Linux cloud container; it passes
    in CI).
  - `tests/ssh-config.test.ts`, "what is shown of each host is what ssh itself
    resolves (ssh -G)": "Bad owner or permissions" (0.3.42 and 0.3.43).
  - `scripts/explorer-ui-smoke.ts`, at the system trash (0.3.43).
- **A folder's existing Schema on real CLIs** (0.3.47,
  [ADR 090](decisions/090-the-schema-a-folder-already-has.md)): skills in
  `.claude/skills` and `.codex/skills`, `CLAUDE.md`, `GEMINI.md` and
  `.agents/rules` reaching Claude Code, Codex and the Antigravity CLI were
  checked with the protocol stand-ins only. That the Antigravity CLI reads
  `GEMINI.md` and `.agents/rules` by itself is unconfirmed.
- **Remote control on real phones** (0.3.58): pairing and operation were
  checked with Playwright's emulated iPhone against loopback only, not with
  iOS Safari or Android Chrome over a home network or Tailscale. The Android
  app (ADR 095) was built into an APK and its logic tested against the real
  listener, but not yet run on a phone.
- **Older gates.** Google consent and real Drive mounts, Japanese IME on an
  installed build, a real `gh` on github.com and real model runs on every CLI
  are tracked in [ACCEPTANCE](ACCEPTANCE.md) and the history. Check whether a
  later release closed one before relying on it.
