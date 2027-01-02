# irori continuation handoff

The threads still open, as of 2027-01-02 after 0.5.0. What changed is in the
[release notes](releases/) and pull requests, not here; [STATUS](STATUS.md) says
where each kind of record is kept, and [HANDOFF-HISTORY](HANDOFF-HISTORY.md)
holds the handoff entries up to 0.3.45.

Add a thread when work is handed over unfinished, the owner is asked something,
or the owner wants a follow-up kept, and remove it when it closes. Open pull
requests are on GitHub and are not listed here.

## For the owner

- **Signing** (asked 2026-12-24): the install commands avoid the security prompt;
  the browser download still meets it. The owner ruled out the Microsoft Store
  for Windows. Waiting for the owner: joining the Apple Developer Program for the
  Mac, and whether to buy a Windows certificate, which ends the prompt only once
  reputation builds. [DISTRIBUTION](DISTRIBUTION.md#installing-without-a-security-prompt)
  compares the routes.
- **Merged branches stay on GitHub.** The repository holds over a hundred
  branches, most of them merged; agents here may not delete a branch there. The
  repository setting **Automatically delete head branches** would remove each
  one at its merge.
- **Product choices made while fixing the third bug sweep** (0.3.64,
  [#1025](https://github.com/DeL-TaiseiOzaki/irori/pull/1025), under
  "Decisions to confirm"): a single `~` is not strikethrough (#894); typed
  inline math becomes a piece once it is closed (#895); the vault home lists
  the root when a note or folder sits beside the knowledge folder (#883); the
  start screen has no "without Git" choice (#884); closing the first agent
  column brings the second column's draft along (#892); a merged spreadsheet
  cell repeats its value on the next page (#924); a long title wraps to two
  lines on the phone (#992); untracked files still block a branch switch, as
  ADR 088 D3 decides (#885). Each can be changed on its own. Still undecided:
  where the first new note goes in an opened notes folder (#883).

- **Session-centric screens, tasks and the Sandbox** (interview of 2026-12-29,
  the owner's reading of the prototype on 2026-12-30):
  [ADR 112](decisions/112-a-task-holds-sessions-and-one-sandbox.md),
  [113](decisions/113-the-home-irori-mode-and-a-vaults-screen.md) and
  [114](decisions/114-a-hand-off-and-a-routine-do-not-wait.md) record what the
  owner answered. On 2026-12-30 the owner asked for the plan to be built and
  released, so each step ships as its own preview. Built so far: routines that
  do not wait for other sessions (ADR 114 decision 2, 0.3.103), and vault
  agents that work as sub-sessions of the conversation that called them, whose
  reports bring a turn of their own (ADR 114 decisions 1, 3 and 4, 0.3.104),
  and on the host a task with its Sandbox and a log entry for every run (ADR
  112 decisions 2 and 3 and the run entries of 9, 0.3.114), which no screen
  shows yet.
  Each record lists under "Assumed, to confirm" what the owner has not
  confirmed; the [prototype](prototypes/session-centric/index.html) marks the
  same points 仮 with the same numbers once its 仮 button is pressed. A step is
  built on those assumptions until the owner corrects them.

- **What notes should gain next** (asked 2026-12-26): of what Notion has and
  irori's notes lack, text colour, columns, a page cover, and table or board
  views of pages are not built. Waiting for the owner to say which.

## Handed over unfinished

- **Bug sweep issues** (filed 2026-12-17 and 18; each sweep's issues are listed
  in [#685](https://github.com/DeL-TaiseiOzaki/irori/issues/685),
  [#874](https://github.com/DeL-TaiseiOzaki/irori/issues/874) and
  [#1022](https://github.com/DeL-TaiseiOzaki/irori/issues/1022)). On
  2026-12-20 the first sweep's 197 issues (#488 to #684) and the second's 187
  (#687 to #873) were all open. 0.3.64 closed 133 of the third sweep's 146;
  [its release notes](releases/0.3.64-preview.1.md) list the 13 still open:
  eight partly fixed and five Windows or macOS items not started.

- **The session-centric plan** (2026-12-29), in the order the owner chose:
  (1) providers chosen in the settings, with install, sign-in and updates of the
  CLIs there and no terminal, and (2) hand-offs and routines that do not wait
  (ADR 114), both possible on today's screens; (3) the task, its Sandbox and
  the log (ADR 112); (4) the three screens (ADR 113); (5) proposals and
  reminders (ADR 113 decision 7); (6) the Drive folder connection and labels on
  vaults. Step 2 is done (routines in 0.3.103, sub-sessions in 0.3.104), with
  real CLIs not yet tried. Of step 1
  ([ADR 115](decisions/115-the-clis-are-kept-from-the-settings.md)), installing
  and updating are out in 0.3.105 and signing in and out in 0.3.106, where no
  real sign-in was completed: the owner tries one in the preview. Several
  accounts of Claude Code and Codex, chosen per conversation, are out in
  0.3.107, also with no real sign-in completed; step 1 is then built, with the
  owner's answers to it in 0.3.108 (a new conversation takes the account its vault
  was last used with, and removing an account asks once). Of step
  3, the host part is out in 0.3.114: a work folder is its task's and shared by
  the task's sessions, and every run leaves an entry in the work log under
  `~/irori/logs`, those of a vault on an SSH host included since 0.5.2. What
  shows a task, its Sandbox and the log, the closing summary, the destination an agent states, the number of days and the reminder
  are not built. Decided for them on 2027-01-01: the agent declares a result's
  destination with a form of the `irori` command (ADR 112 decision 4), and the
  words of the log's form stay English. The owner gives the rest of step 3 to
  another session. What a session shows was decided by the owner on 2027-01-02
  ([ADR 117](decisions/117-a-session-shows-what-is-said.md)) and is out in 0.5.1,
  ahead of the rest of step 3: what is said, one line of work, a row per
  sub-agent, and the steps in 作業の詳細. Whether each CLI's agents keep to the
  asked rhythm of messages is not measured, and a turn whose steps have all left
  the view cannot open them. A session's name and its state with what it says are out in
  0.5.3 ([ADR 118](decisions/118-a-sessions-name-and-what-it-says.md)). Next of that
  study, in the dev-irori workspace (`_research/session-design-2027-01-01/`): the
  share board and `files/` in the Sandbox. Step 6
  has no decision record yet and needs one before it is built.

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
  builds on its [protocol](REMOTE-CONTROL.md#protocol). The owner's direction
  since 2026-12-26 is that the phone does what the computer does, by workspace
  ([ADR 110](decisions/110-the-phone-works-by-workspace.md)); the irori agent came
  in 0.3.100, vaults on SSH hosts in 0.3.101 and reading what a conversation made in
  0.3.102 ([ADR 111](decisions/111-the-phone-reads-what-a-conversation-made.md)), and the decision lists what is left and a proposed order. Since 0.3.70 every client reaches the desktop through irori's
  relay ([ADR 096](decisions/096-remote-control-through-a-relay.md)): a
  Cloudflare Worker in `relay/` that the owner deploys with the **Relay**
  workflow to `relay.irori-ai.com` (first deployed 2026-12-21), and the browser
  page is served at `irori-ai.com/remote/`. The native client is an Expo app in
  [irori-mobile](https://github.com/DeL-TaiseiOzaki/irori-mobile)
  ([ADR 095](decisions/095-an-android-app-that-connects-directly.md)), Android
  first. Before the next [Google Play build](https://github.com/DeL-TaiseiOzaki/irori-mobile/blob/main/store/PLAY.md),
  the owner needs to set the existing upload key secrets in irori-mobile and
  supply a versionCode above all previous uploads. Waiting for the owner: trying a phone
  through the deployed relay, a Play upload of an app built for the relay, the
  Workers Paid plan before public release, iOS, and setting the irori-ai.com
  records that GitHub Pages serves back to DNS only (they came into
  Cloudflare proxied when the zone moved there).

- **Left from the review of 0.3.97** (0.3.98,
  [ADR 109](decisions/109-a-run-is-taken-back-and-loose-ends-of-0.3.97.md)'s
  "Not done"; what 0.3.96 itself left out is under "Not included" in pull
  request #1068): a title shown twice when
  the frontmatter and the first heading both give one; blank lines saved in a
  nested list; dragging a block into a list item of one line; stopping the clone
  in the setup guide; a
  picture's size known before it is carried from an SSH host
  ([ADR 108](decisions/108-a-page-never-has-the-keyboard-unasked.md)).

- **Left from hooks and Windows paths** (0.3.123, 0.3.124; "Good to know" of their release
  notes): the phone shows no Stop for a conversation whose background hook alone still runs,
  which needs a change to the protocol the mobile app shares; and a hook's rule on a file of
  a Windows network share does not match, as how Claude Code writes such a rule was not
  looked up.

## Not yet verified

- **macOS and Windows.** The release notes of the 0.3 series were verified on
  Linux, and most list macOS and Windows as not run. CI builds and launches the
  packages on both; no trial of those changes on the owner's devices is recorded.
- **A smoke that failed on two machines, on those machines.**
  `scripts/vault-split-ui-smoke.ts` failed at closing the third lane, whose button
  another lane covered (0.3.45's machine and a Linux cloud container). Since then
  three lane headers fit the narrowest window, and every smoke opens its window at
  one width whatever the screen ([TESTING](TESTING.md)). The failure did not come
  back on screens from 640 x 480 up, but it was not tried on those two machines.
- **A folder's existing Schema on real CLIs** (0.3.47,
  [ADR 090](decisions/090-the-schema-a-folder-already-has.md)): skills in
  `.claude/skills` and `.codex/skills`, `CLAUDE.md`, `GEMINI.md` and
  `.agents/rules` reaching Claude Code, Codex and the Antigravity CLI were
  checked with the protocol stand-ins only. That the Antigravity CLI reads
  `GEMINI.md` and `.agents/rules` by itself is unconfirmed.
- **Remote control on real phones and the deployed relay** (0.3.58, 0.3.70):
  pairing and operation were checked with Playwright's emulated iPhone and an
  in-process or loopback relay only. The relay runs on Cloudflare since
  2026-12-21, but neither iOS Safari, Android Chrome nor the Android app
  (ADR 095) has reached a desktop through it yet.
- **Signing in inside web pages** (0.3.93,
  [ADR 100](decisions/100-web-pages-beside-the-agents.md)): the sign-in pages of
  Slack, Google and Notion load, but nobody has signed in with an account yet.
  Google may refuse an embedded browser after the address is entered.
- **Older gates.** Google consent and real Drive mounts, Japanese IME on an
  installed build, a real `gh` on github.com and real model runs on every CLI
  are tracked in [ACCEPTANCE](ACCEPTANCE.md) and the history. Check whether a
  later release closed one before relying on it.
