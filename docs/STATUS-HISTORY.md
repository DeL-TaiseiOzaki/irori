# Implementation status to 0.3.45 — history

Entries up to 0.3.45 (2026-12-11), newest first, as they were kept until then. From
0.3.46 a change's record is its release notes or its pull request; [STATUS](STATUS.md)
says where each kind of record is kept.

Formerly: Implementation status — notes, native agents and connection onboarding.

irori mode closes any column and hides its main part or agents, 2026-12-11
(**0.3.45**, owner request, [ADR 034](decisions/034-irori-mode-threads.md) D1
amended, [0.3.45-preview.1](releases/0.3.45-preview.1.md)):
`closeYourColumn` closes the first column too: the next column's shown
conversation, tabs and status move into the first's slot, as `closeColumn` does
for a vault's `main`, and the last one calls `hideYourAgents`. `yourAgents` and
`yourMainHidden` (window state, not kept) say what irori mode shows where the
agents sit beside the main part (`yourBeside`: the map, the files, the
routines). `Overview` makes `overview-main` collapsible through `mainPanel`
while the agents show, marks its content `inert` while folded, and puts
**メイン** and **エージェント** (`overview-parts`, icon buttons) in its header,
whose labels now give way to their icons at 720 px of the main part instead of
620. Ctrl/⌘+Shift+P and A call `toggleYourMain` and `toggleYourAgents`. The
first irori column takes the stage button (**メインを表示**/**メインを隠す**), and
the vault agents' head carries it while the main part is hidden.
`AgentColumn`'s `closable` prop is gone.
- **Verification** (Linux). See the release notes.

Each conversation keeps its own model and thinking level, 2026-12-11 (**0.3.44**,
owner request, [ADR 059](decisions/059-the-window-shows-the-work.md) D2 amended,
[0.3.44-preview.1](releases/0.3.44-preview.1.md)): the window keeps `modelChoice`
and `effortChoice` by conversation id, as `accessChoice`; the per vault and CLI
maps (`modelStart`, `effortStart`) and the irori agent's device record only say
what a new conversation starts with. `ConversationStore.begin` writes the run's
`model` (null for the CLI's default) and `effort` into the metadata, the summary
returns both, and a copy keeps them. `AgentColumn` resolves each through
`conversationRun` (chosen, else the last run's, else, before the first
instruction, the start), and a conversation not begun takes its start values when
it is first shown, so a later choice elsewhere does not move it.
- **Verification** (Linux). See the release notes.

A workspace opens with its lanes, 2026-12-10 (**0.3.43**, owner request,
[ADR 089](decisions/089-vault-lanes.md) D7, [0.3.43-preview.1](releases/0.3.43-preview.1.md)):
`DeviceSettings.lanes` keeps `KeptLanes` per workspace ID (bounded: three lanes,
500 workspaces, merged by key). The renderer writes it through `keepLanes`
whenever the lanes, the focus or the parts change, and `openWorkspace` reads it
through `lanesToOpen` when no tab memory exists. Opening a workspace sets
`focusedBefore` to the vault shown, so the window's folds do not overwrite the
kept parts. The environment saved to GitHub leaves it out.
- **Verification** (Linux). See the release notes.

Vaults side by side in lanes, 2026-12-10 (**0.3.42**, owner request,
[ADR 089](decisions/089-vault-lanes.md), [0.3.42-preview.1](releases/0.3.42-preview.1.md)):
`src/domain/lanes.ts` keeps the list of lanes (at most `laneLimit`, three, from the
workspace on show, the focused vault among them). The focused lane is the islands
as before, under a `LaneHeader`; the other lanes are `OtherLane` (`LaneFiles`, a
`StagePreview` of the vault's focused stage column, and its `DockColumnView`
columns with the dock's actions bound to that vault through `actFor`). Lanes
are placed with CSS `order` so the islands never remount. The focus moving
stores the window's folds as the lane left's `LaneParts` and sets the islands'
whole layout for the lane coming. The rail's vault marks drag into a lane's
half. Vault terminals are `terminalIds`, each rendered through a portal into
its own element that a `LaneTerminal` at the lane's foot holds, so a shell
survives the focus moving; with no lane it waits in a hidden parking element.
`SideBrainPanel` and the side pane are gone; a tab stores `lanes`.
- **Verification** (Linux). See the release notes.

A vault's terminal opens across the window, 2026-12-10 (**0.3.41**, owner
request, [0.3.41-preview.1](releases/0.3.41-preview.1.md)): the vault's
`TerminalPanel` moves out of the stage's vertical pane group into a
`TerminalDrawer` in the `.app-body` grid's second row, as irori mode's; it is
hidden while irori mode shows. The stage's document pane is a plain element,
and `irori-document` layouts are no longer written.

A routine runs beside a submodule the vault has not committed, 2026-12-10
(**0.3.40**, owner report, [0.3.40-preview.1](releases/0.3.40-preview.1.md)):
`RoutineService.changes` hashed each path Git status lists with `fs.readFile`
after a successful `stat`, and only the `stat` failure was caught, so a
submodule (a directory) threw `EISDIR` and failed the run before its first
step. A directory is now noted as `commit:<HEAD>` from the vault's Git status of
that submodule (`RoutineHost.gitStatus` takes a `GitTarget`), and any failure
reads as `missing`. `changed()` uses the same notes after the run.
- **Verification** (Linux). See the release notes.

Branches are chosen at clone and switched from the window, 2026-12-09
(**0.3.39**, owner request, [ADR 088](decisions/088-branches-are-chosen-at-clone-and-switched-from-the-window.md),
[ADR 046](decisions/046-github-repositories-in-contents.md) D6 amended,
[0.3.39-preview.1](releases/0.3.39-preview.1.md),
[#460](https://github.com/DeL-TaiseiOzaki/irori/pull/460), published as
`v0.3.39-preview.1` from `363255f` by `publish.yml`: the merge's push started
it within seconds; verified by its pull request CI, its three assets,
downloaded anonymously, match `SHA256SUMS.txt`, and https://irori-ai.com/
offers 0.3.39): the
owner asked to choose the branch when making a vault from GitHub, and to switch
branches later for the vault, its knowledge (submodules) and the repositories
tied to its contents. `GitService.remoteBranches` reads a URL's branches with
`ls-remote --symref` (in the temporary directory, so no repository's config
applies) and `clone` takes `branch`; `CloneBranch.tsx` offers them on the start
screen and in the setup guide, falling back to a typed name, and `irori clone
--branch` and an SSH host's `newVault` pass it on. `GitService.branches` lists
local and remote branches (falling back to the remote-tracking refs with a
notice), and `switchBranch` runs in the files queue: it refuses an operation,
changes, an unborn HEAD and a stale token, fetches a remote-only branch, checks
the changed paths with `checkPaths` (split out of `checkIncoming`) and a changed
declaration with `checkSwitchedDeclaration`, then `git switch --no-guess
--no-overwrite-ignore`, reloads a changed declaration and moves submodules after
a vault switch. `gitBranches` and `gitSwitchBranch` are forwarded to an SSH
host's vault. The Git panel's branch name opens `SwitchBranch.tsx`'s dialog,
portaled out of the chrome. `RepositoryGit.branches`/`switch` and
`CloudService.repositoryBranches`/`switchRepositoryBranch` switch a Contents
repository from its card and write the branch to `.irori/repositories.json`.
The guide's `git.md#section-N` links, off by one since "Git がない場合" was
added, are renumbered.
- **Verification** (Linux). `npm run build`, `npm run format:check`, `npm test`
  and `npm run test:ui` pass; `npm run build:website` and
  `npm run test:website` pass. New behavior tests in `tests/git.test.ts`,
  `tests/git-submodules.test.ts`, `tests/repository-connections.test.ts`,
  `tests/irori-command.test.ts` and `tests/remote-hosts.test.ts`; the Git,
  setup-guide and cloud smokes choose a branch at clone and switch a vault and a
  Contents repository through the window. Not run: macOS, Windows and a clone
  from GitHub itself (local bare repositories through `insteadOf`).

Each vault keeps its own agent columns, 2026-12-08 (**0.3.38**, owner report,
[ADR 021](decisions/021-optional-hibachi-agent-and-agent-dock.md) D2 amended,
[0.3.38-preview.1](releases/0.3.38-preview.1.md),
[#458](https://github.com/DeL-TaiseiOzaki/irori/pull/458), published as
`v0.3.38-preview.1` from `7faf9bf` by `publish.yml`: the merge's push started
it within seconds; verified by its pull request CI, its three assets,
downloaded anonymously, match `SHA256SUMS.txt`, and https://irori-ai.com/
offers 0.3.38): the owner found
that a vault split into several agent columns showed as many in every other vault
or Container of its workspace; 0.2.82 had kept the columns per workspace only.
`main.tsx` keys `columnSets` by the vault on show (`active.scopeId`) instead of the
workspace, as the vault's conversation slots (`slot`) already were, and
`setColumns` takes the vault to change. `enterBrain` names the vault it chose to
`openDock`, since after its `await` this render still shows the vault left behind;
before, opening a vault's agent from irori mode changed the old vault's first
column. A dock column's references (`sources`) are kept under `sourcesAt(column,
vault)`, so another vault's column of the same number starts without them. The
irori agent's missing-tab check counts the dock columns of every vault, since a
column of a vault not on show may hold its tab. irori mode's columns stay per
workspace; the dock's open state, width and hidden page stay the window's.
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass; `npm run build:website` and `npm run test:website` pass.
  `scripts/dock-ui-smoke.ts` adds a Container to the Lab workspace: Research
  split in two shows one column in the Container and two again with the second's
  draft; with the Container's first column on the irori agent, its
  **container agent** button in irori mode brings the Container's agent there.
  Each step failed before the change (2 columns; `irori agent`). Not run:
  macOS, Windows and real agent runs.

A vault on an SSH host commits and syncs from the window, 2026-12-08
(**0.3.37**, owner request,
[ADR 087](decisions/087-a-vault-on-an-ssh-host-commits-and-syncs-from-the-window.md),
[0.3.37-preview.1](releases/0.3.37-preview.1.md),
[#456](https://github.com/DeL-TaiseiOzaki/irori/pull/456), published as
`v0.3.37-preview.1` from `fadf6e8` by `publish.yml`: the merge's push started
it within seconds; verified by its pull request CI, its three assets,
downloaded anonymously, match `SHA256SUMS.txt`, and https://irori-ai.com/
offers 0.3.37): the owner asked that Git's commit and sync
work for a vault on an SSH host too, done properly. `forwardedGit`
(`src/remote/protocol.ts`) sends `gitStage`, `gitStageMany`, `gitCommit`,
`gitSync`, `gitResolve`, `gitInit`, `gitSubmoduleInit`, `gitSubmoduleAdd` and
`saveHostGitAuthor` to the host's `gitWrites` (`src/remote/host.ts`), which run
the host's `GitService` under its own guards and announce the change; Git there
uses the host's configuration, keys and credential helpers. `gitIdentity` (a
new read, forwarded too) gives the author a commit in the repository carries;
the Git panel of such a vault names the host's Git (`HostGitNote`), shows that
author and holds **Commit** until one is set, and **Set the author…**
(`src/app/HostGitAuthor.tsx`) writes this device's author, once checked, to the
host's `git config --global`. `main.ts` wraps `gitSync` in `hosted` to reload
the host's vaults after a Pull or merge (a pulled `.irori/scope.json`), and
opens **Open on GitHub** here from the host's status. **Publish to GitHub…** is
not offered there; the window's `shownOnly` locks are gone, and the vault's
home says **Review and commit** for every vault.
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass; `npm run build:website` and `npm run test:website` pass.
  `tests/remote-hosts.test.ts` runs the whole journey against a stand-in host
  with its own global Git configuration: start, author, stage, commit, push to
  a bare remote, fetch and pull, a rejected push, a merge conflict resolved and
  pushed with its authorship notes, a pulled `.irori/scope.json` reloaded, and
  a non-GitHub submodule refused. `scripts/remote-hosts-ui-smoke.ts` does it
  through the window: **Start Git**, the missing author set from the dialog,
  **Stage all**, **Commit**, **Push**, **Fetch** and **Pull**. Not run: a real
  SSH host with its own keys or credential helper, macOS and Windows.

A vault on an SSH host changes its Schema and settings from the window, and
Antigravity CLI hooks load, 2026-12-08 (**0.3.36**, owner request,
[ADR 086](decisions/086-a-vault-on-an-ssh-host-changes-its-schema-and-settings-from-the-window.md),
[0.3.36-preview.1](releases/0.3.36-preview.1.md),
[#454](https://github.com/DeL-TaiseiOzaki/irori/pull/454), published as
`v0.3.36-preview.1` from `227f276` by `publish.yml`: the merge's push started
it within a second; verified by its pull request CI, its three assets,
downloaded anonymously, match `SHA256SUMS.txt`, and https://irori-ai.com/
offers 0.3.36): the owner asked that the Schema and the vault's settings on an SSH host
be editable too, and reported Antigravity CLI runs stopped with "Antigravity CLI
が irori のフックを読み込まなかったため…". `renameSchemaEntry` and
`trashSchemaEntry` moved into `src/host/knowledge-edits.ts`; the host's
`moveEntry` and `trashEntry` run them for the Schema instead of refusing it
(`notSchema` is gone). `forwardedSettings` (`src/remote/protocol.ts`) sends
`writeSchemaFile`, `moveSkill`, `updateSpace`, `renameLayerFolder` and
`saveSpaceIcon` to the host's `settings` handlers, under the main process's
guards; `main.ts` wraps `updateSpace` and `renameLayerFolder` in `hosted` to
re-read the host's vaults (`RemoteHosts.reload`) so the window shows the
host's record. The window drops its `host` locks on the Schema and opens
**vault settings** for such a vault, whose work folder shows the host's folder
and whose removal stays **Take off the list**. Antigravity: irori's
`.agents/hooks.json` gave `SessionStart` and `PreInvocation` the `{ matcher,
hooks }` shape, which the CLI documents only for the tool events and ignores
for those two; nothing reached irori before the first tool step, so the guard
stopped the run. They are now flat lists of handlers, and PostToolUse feedback
goes back as a `systemMessage` (ADR 058 amended).
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass; `npm run build:website` and `npm run test:website` pass.
  `tests/remote-hosts.test.ts` changes a stand-in host's Schema and settings;
  `tests/schema-reach.test.ts`'s stand-in Antigravity CLI reads the documented
  hook shape and shows its tool step before PreToolUse (it reproduced the
  owner's error against the old file). `scripts/remote-hosts-ui-smoke.ts`
  saves the instructions there and renames the vault and a layer from its
  settings. Not run: a real SSH host, a real Antigravity CLI (headless trust of
  an `--add-dir` folder's hooks is unverified), macOS and Windows.

A vault on an SSH host edits its knowledge from the window, 2026-12-08
(**0.3.35**, owner request, [ADR 085](decisions/085-a-vault-on-an-ssh-host-edits-its-knowledge-from-the-window.md),
[0.3.35-preview.1](releases/0.3.35-preview.1.md),
[#452](https://github.com/DeL-TaiseiOzaki/irori/pull/452), published as
`v0.3.35-preview.1` from `a8a3c73` by `publish.yml`: the merge's push started
it within seconds and it published from the pull request's run; verified by
its pull request CI, its three assets, downloaded anonymously, match
`SHA256SUMS.txt`, and https://irori-ai.com/ offers 0.3.35): the owner asked
that knowledge on an SSH host be editable too. The edits that carry a
note's links, comments, material IDs and authorship moved out of `main.ts`
into `src/host/knowledge-edits.ts`, which the main process and the vault host
both build from their own services. `forwardedKnowledge`
(`src/remote/protocol.ts`) sends new notes, today's note, note moves and
deletions, restoring a deleted note, comments, the links a move to another
vault would break, the indexes and material IDs to the host, whose `notes`
handlers run them under the main process's guards (`changeFiles` for Git,
`changeVault` for runs and connection setup, `addToVault` for connection
setup). The ADR 084 entry and document operations now reach knowledge there
too; the host refuses only the Schema (`notSchema`). A deleted note stays in
the host's deleted notes; knowledge moves into another vault only on the same
host. `RemoteHosts.forward` drops a trailing `undefined`, which JSON would turn
into `null` (found by the UI smoke: **Create note** without a type failed the
host's argument check). The panel and home offer such a vault's knowledge the
explorer, **Create note**, today's note and **Restore deleted notes**; the
vault's settings and Git's commit and sync stay off.
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass; `npm run build:website` and `npm run test:website` pass.
  `tests/remote-hosts.test.ts` edits a stand-in host's knowledge from the
  window: create, save, a move that rewrites a link, rename, comments, today's
  note, delete and restore, the host trash, a copy, the links a move would
  break, a move to another vault there, the indexes and refusals in the
  Schema. `scripts/remote-hosts-ui-smoke.ts` edits a note there and saves it,
  creates one, deletes it and restores it. Not run: a real SSH host, macOS and
  Windows.

A vault on an SSH host changes its Contents from the window, 2026-12-08
(**0.3.34**, owner request, [ADR 084](decisions/084-a-vault-on-an-ssh-host-changes-its-contents-from-the-window.md),
[0.3.34-preview.1](releases/0.3.34-preview.1.md),
[#450](https://github.com/DeL-TaiseiOzaki/irori/pull/450), published as
`v0.3.34-preview.1` from `ad58a42` by `publish.yml`: the merge's push started
it within seconds and handed it to `main`'s run, whose completion published;
verified by its pull request CI, its three assets, downloaded anonymously,
match `SHA256SUMS.txt`, and https://irori-ai.com/ offers 0.3.34): the owner
said a Vault's and a Container's Contents are the same thing, so every action
must work the same, on an SSH host as here, and that a file dropped from this
computer's file manager onto Contents on a host did nothing. Compared menu by
menu (a throwaway script over a Vault, a Container and a Container on a
stand-in host): a Vault and a Container here matched for connected folders, and
a Container's own files add only what ADR 071 gives them; a Container on a host
had only the path copies and read-only files. The HostAPI's entry and document
operations (`forwardedContents`, `src/remote/protocol.ts`) now go to the vault's
host, whose `contents` handlers in `src/remote/host.ts` run them in its
`CloudService` and `FileService` under the guards the main process keeps
(`changeFiles` for Git, `organize` for runs, `inContents` refusing anything
outside Contents). Deleting goes to the host's freedesktop trash
(`src/remote/trash.ts`), with the delete dialog naming the host. A copy between
a vault here and one on a host, an upload to a host and a download from it
cross through `src/host/copy-across.ts` (a tree, then 16 MiB pieces). A file of
a host opened in an application is a read-only copy in the temporary folder.
The panel gives such a vault's Contents the explorer a vault here has, and
replaces **Show in the file manager** with **Download…** (`downloadEntry`).
Knowledge and Schema stay read-only (ADR 061 D7).
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass; `npm run build:website` and `npm run test:website` pass.
  `tests/remote-hosts.test.ts` changes a stand-in host's Container from the
  window, including a chunked upload, the host trash, a copy from this
  computer and refusals outside Contents. `scripts/remote-hosts-ui-smoke.ts`
  edits, makes a folder, drops a file, copies a relative path, renames,
  deletes, pastes from a vault here and downloads on the stand-in host. The
  0.3.33 test of host-folder connections failed about one run in six: after
  the vault host was killed, its wait took a list the cut connection could not
  give as an empty list, which `every` passes; it now waits for both
  connections (10 of 10 runs pass). Not run: a real SSH host, macOS and Windows.

A vault on an SSH host connects folders of its host, 2026-12-07 (**0.3.33**,
owner request, [ADR 083](decisions/083-a-vault-on-an-ssh-host-connects-folders-of-its-host.md),
[0.3.33-preview.1](releases/0.3.33-preview.1.md),
[#449](https://github.com/DeL-TaiseiOzaki/irori/pull/449), published as
`v0.3.33-preview.1` from `137b543` by `publish.yml` on the merge's push, which
started within seconds; verified by its pull request CI, its three assets,
downloaded anonymously, match `SHA256SUMS.txt`, and https://irori-ai.com/
offers 0.3.33): the owner's Container that
ADR 082 was for lives on an SSH host, where Contents offered no connection and
`cloudConnections` was answered empty. The owner wants another folder of that
host in its Contents, not a folder of their computer. The HostAPI's connection
operations (`forwardedConnections`, `src/remote/protocol.ts`) now go to the
vault's host, whose `CloudService` answers them under the main process's
guards (`connections` in `src/remote/host.ts`). The host links its vaults'
connections as it starts and takes their links out when a vault leaves its
list. The panel shows the connection button and menu item for such a vault,
and the dialog chooses a folder by walking the host's folders
(`HostFolderList` and `HostFolderDialog` in `src/app/RemoteHosts.tsx`), with
no folder of this computer, GitHub or **Open folder** for it. The window does
not poll such a vault's connections and irori's start does not link them.
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass; `npm run build:website` and `npm run test:website` pass.
  `tests/remote-hosts.test.ts` connects two folders of a stand-in host to a
  Container there, reads through one, sees a new vault host link both again
  (it fails without the link at start), removes one, and checks the vault's
  folder keeps no link after it leaves the list. `scripts/remote-hosts-ui-smoke.ts`
  connects a host folder through the dialog and opens a file in it read-only.
  A Container on the stand-in host, checked with a throwaway script, showed
  the connected folder above its own folders. Not run: a real SSH host, macOS
  and Windows.

Automatic publishing catches up a merge whose push started nothing, 2026-12-07
(owner request, [DISTRIBUTION](DISTRIBUTION.md)): the merge of 0.3.32
(`3f67d4d`, 19:16 UTC) started no workflow run at all, and no run of that commit
exists. GitHub declared an Actions disruption at 19:29 UTC and resolved it at
20:09 (https://www.githubstatus.com/incidents/53t083fsgv4t); the next merge,
`fa9441c` at 19:50, started its runs 2.5 minutes late, and the merges before it
started theirs within seconds. Nothing in the repository recovered: only a push
or `main`'s run started `publish.yml`, and the drift check only reports.
`publish.yml` now also runs at minutes 4, 19, 34 and 49 and on dispatch. For
`main`'s head, `catchUp` (`scripts/release-source.ts`) picks the pull request's
run when its tree matches, else `main`'s own passed run (pushed or
dispatched); it waits while one is going, stops when they failed or hold no
packages, and asks for a build when none exists, which the new `build` job
answers by dispatching `app.yml` on `main`. A dispatched `main` run of `app.yml`
now publishes on completion as a pushed one does. A scheduled run whose head
cannot be published warns instead of failing.
- **Verification** (Linux). `tests/release-source.test.ts` covers each
  outcome. Against the real API, `catch-up` for `3f67d4d` chose run
  47898256420, the run published by hand, and for `fa9441c`, whose `main` run
  was record-only, it stopped on the missing packages. The workflow's step
  scripts were run with stubbed `node` and `gh`. Merged in
  [#447](https://github.com/DeL-TaiseiOzaki/irori/pull/447) as `5ce0816`, whose
  push ran `publish.yml` to `due=false`. Not run: a catch-up on GitHub. The
  schedule started no run in its first half hour, from 21:45 UTC, and the hourly
  drift check had run 6 to 12 hours apart, so agents now also check each
  merge's push (AGENTS.md).

A Container's connected folders show as a Vault's do, 2026-12-07 (**0.3.32**,
owner request, [ADR 082](decisions/082-a-containers-contents-shows-what-is-connected.md),
[0.3.32-preview.1](releases/0.3.32-preview.1.md),
[#445](https://github.com/DeL-TaiseiOzaki/irori/pull/445), published as
`v0.3.32-preview.1` from `3f67d4d`; verified by its pull request CI, its three
assets, downloaded anonymously, match `SHA256SUMS.txt`, and
https://irori-ai.com/ offers 0.3.32): a Container connected several folders, but its Contents section
kept them inside a closed, muted `contents` row among the Container's own
files, so it showed only the Container's own folder. `ContentsTrees`
(`src/app/BrainPanel.tsx`) now lists what each contents folder holds directly
under Contents in every vault, and, when the vault's own files are Contents,
their tree follows below inside `.contents-trees`, which keeps the empty space
below as the root's right click and drop target. `Tree` no longer lists a
contents folder as a row at any level, and its `quiet` leaves out the empty
mark so the section shows `—` once, when it holds nothing.
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass. `scripts/vault-layers-ui-smoke.ts` connects a folder before the vault
  becomes a Container and checks it is the first row of Contents with no
  `contents` row and no empty mark, opens a file in it, and removes it through
  the connection dialog before leaving Contents out; against the code before
  the change the first row was `contents`. On the Xvfb desktop a Container with
  no own files and two connected folders showed them as a Vault does. Not run:
  macOS and Windows.
- **Publishing.** The merge's push to `main` started no workflow run, neither
  `publish.yml` nor `app.yml`, for 18 minutes. `release.yml` was then
  dispatched by hand with the pull request's run 47898256420 (the same tree as
  `3f67d4d`), then `website.yml` and the drift check, as DISTRIBUTION's hand
  path says. GitHub lost the push; the catch-up entry above covers it.

Background sub-agents' writes are not cancelled after ten minutes, 2026-12-07
(**0.3.31**, owner report, [ADR 050](decisions/050-vault-agents-and-their-sub-agents.md)
decision 2 amended, [0.3.31-preview.1](releases/0.3.31-preview.1.md),
[#443](https://github.com/DeL-TaiseiOzaki/irori/pull/443), published as
`v0.3.31-preview.1` from `d1bd6c1`; verified by its pull request CI, its three
assets, downloaded anonymously, match `SHA256SUMS.txt`, and
https://irori-ai.com/ offers 0.3.31): on Windows with Claude Code 2.1.337, a hand-off's background
sub-agents had every write after 04:28 UTC cancelled in 5–31 ms with the
person's refusal as its text, ten minutes after the main turn's result. The
SDK closes Claude Code's stdin `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` (600000 by
default) after the last result when the session has not reported `idle`, which
Claude Code holds back while background agents work; irori's `PreToolUse`
callback on Write and Edit then fails with "control stream closed", and Claude
Code cancels the call. `AgentService.claude` now sets the variable to `0`, so
stdin closes only at `idle`.
- **Verification** (Linux). The new test in `tests/agents.test.ts` (a stand-in
  `claude`, the installed SDK, the wait shortened to 200 ms in the test's
  environment) failed before the change with the hook cancelled after stdin
  closed, and passes after it. `npm run build` and `npm test` pass. Not run: a
  real Claude Code turn; the cancellation path was read from the bundled
  Claude Code 2.1.284.

Hidden files can be left out of the file lists, the terminal copies and
pastes, and the tab menu takes clicks, 2026-12-07 (**0.3.30**,
[0.3.30-preview.1](releases/0.3.30-preview.1.md),
[#441](https://github.com/DeL-TaiseiOzaki/irori/pull/441), published as
`v0.3.30-preview.1` from `4447c7e`; verified by its pull request CI, its three
assets, downloaded anonymously, match `SHA256SUMS.txt`, and
https://irori-ai.com/ offers 0.3.30):
`DeviceSettings.hiddenFiles` (on at first, saved with the environment) decides
whether `shownEntries` (`src/domain/hidden-entries.ts`) keeps entries whose
names begin with a dot in the explorer's trees, a vault's home and the
Overview; connections and a Space's declared contents stay. **設定 → 表示 →
ファイル一覧** holds the switch. The terminal maps Ctrl+C with a selection and
Ctrl+V to copy and paste off macOS (`terminalClipboardKey`), offers コピー,
貼り付け and すべて選択 on a right click, and pastes through the host's
`pasteText`, which runs the window's Paste. The title bar's drag region no
longer covers a tab menu drawn inside it, so a real click chooses its item.
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass, with `tests/hidden-entries.test.ts`, `tests/terminal-keys.test.ts`, the
  setting in `tests/settings.test.ts` and `tests/environment.test.ts`, the new
  `scripts/hidden-files-ui-smoke.ts`, and the terminal and tab-menu smokes'
  new checks. On the Xvfb test desktop, X input from `xdotool` duplicated a tab
  from its menu, pasted with Ctrl+V and copied with Ctrl+C. Windows and macOS
  were not run by hand.

Every conversation is one file in ~/irori/sessions, which every agent reads,
2026-12-05 (**0.3.29**, [0.3.29-preview.1](releases/0.3.29-preview.1.md),
[ADR 081](decisions/081-session-files-for-every-agent.md),
[#439](https://github.com/DeL-TaiseiOzaki/irori/pull/439), published as
`v0.3.29-preview.1` from `3e1e414`; verified by its pull request CI, its three
assets, downloaded anonymously, match `SHA256SUMS.txt`, and
https://irori-ai.com/ offers 0.3.29): `ConversationStore` keeps each conversation as
`~/irori/sessions/<id>.jsonl`, its metadata on the first line and its events
appended after it, and nowhere else; a metadata change rewrites the file
atomically. Each start of irori and of a vault host moves the
`<data>/conversations/<id>/` folders of before into it and removes them.
`irori sessions [<id>]` lists them or shows one, for the irori agent and every
vault agent. The device's queue stays in `<data>/conversation-state/`.
- **Verification** (Linux). `npm run build` and `npm test` pass, including
  `tests/session-files.test.ts` (one file, the move of the old folders),
  `tests/conversations.test.ts`, a fixture run with the Antigravity CLI and Pi
  in `tests/harnesses.test.ts`, a vault host's in `tests/remote-hosts.test.ts`
  and the command in `tests/irori-command.test.ts`.
  `scripts/conversations-ui-smoke.ts` passes with a conversation folder of
  before moved at start. No real CLI was run.

A selection made right after focusing a note holds, 2026-12-04 (**0.3.28**,
[0.3.28-preview.1](releases/0.3.28-preview.1.md),
[#436](https://github.com/DeL-TaiseiOzaki/irori/pull/436), published as
`v0.3.28-preview.1` from `891c2c8`; verified by its pull request CI, its three
assets, downloaded anonymously, match `SHA256SUMS.txt`, and
https://irori-ai.com/ offers 0.3.28):
[#427](https://github.com/DeL-TaiseiOzaki/irori/pull/427)'s CI failed once in
`reading-position-ui-smoke`, line 77. After reopening `reading` and focusing it,
the remembered selection read `""`.
- **Cause.** prosemirror-view 1.42.3 handles focus with a timer that, 20 ms
  later, writes the editor's selection to the DOM whenever the DOM selection
  differs from the one it last read. The smoke focuses and presses Ctrl+End,
  Home and Shift+End at once. The next key forces the first two moves to be read;
  the Shift+End selection waits for `selectionchange`. Under load the timer fired
  33–56 ms after focus, before that event, and wrote the stale collapsed
  selection over it. Logs added to a local build showed both failures:
  - Line 65: the selection was wiped before the test read it.
  - Line 77: the test read the selection before it was wiped, so the collapsed
    selection was the one saved and brought back on reopening.
- **What it does.** The lockfile moves prosemirror-view to 1.42.9. Its focus
  timer writes back only if the DOM selection has not moved since focus
  ("Fix an issue that could cause a selection change right after focus to be
  overwritten by the old selection"). It requires prosemirror-model 1.25.12 or
  later, so the model moves from 1.25.11 to 1.25.13. Every dependent's range
  (`^1.41.3` and similar) already accepts both versions, so `package.json` keeps
  its dependencies. 1.43 and later were not taken because 1.43.0 moves mouse
  selection into the library.
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass. `scripts/reading-position-ui-smoke.ts` was run with three busy CPU
  cores:
  - 1.42.3: 7 of 20 runs failed, 6 at line 65 and 1 at line 77.
  - 1.42.9: 0 of 60 runs failed.

  Without load, 1.42.3 failed 3 of 22 runs, plus 2 of 30 more with the logs
  added.

**Note editor maintenance, 0.3.27 preview 1 (2026-12-04).** Reference searches
and previews share the existing request handling. The file pane and reading
position use fewer state checks. [PR #432](https://github.com/DeL-TaiseiOzaki/irori/pull/432)

The preview was published from `1be8899`. The Windows installer, Windows
update package and Mac disk image were downloaded anonymously and matched
`SHA256SUMS.txt`. [Release and checksums](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.3.27-preview.1) · [Publication and download page check](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/47334323482)

A setting holds from the moment it is chosen, 2026-12-04 (**0.3.26**,
[0.3.26-preview.1](releases/0.3.26-preview.1.md),
[#433](https://github.com/DeL-TaiseiOzaki/irori/pull/433), published as
`v0.3.26-preview.1` from `2f74ca7`; verified by its pull request CI, its three
assets, downloaded anonymously, match `SHA256SUMS.txt`, and
https://irori-ai.com/ offers 0.3.26): #429's CI
failed once in `properties-ui-smoke` with the fold open again on the next page.
- **Cause.** `src/app/device-settings.ts` replaced its copy of the device record
  with the host's answer, so a choice was read back only after its fsync'd write;
  `PageProperties` reads the fold when it mounts, and a page opened sooner showed
  it unfolded. An earlier write's answer could also replace a later choice, and
  `layoutStorage`'s unsent pane sizes, with the record as it was.
- **What it does.** The copy is the record the host last answered with the
  choices on their way to it laid over it (`mergeDeviceSettings`, now shared with
  `SettingsService.save`); pane sizes waiting for their debounced write are laid
  over it too, and go through the same `save`. A refused choice drops out, so it
  is undone while a choice made meanwhile stays.
- **Verification** (Linux). `npm run build`, `npm test` and `npm run test:ui`
  pass; `tests/device-settings-copy.test.ts` holds each write open with a
  stand-in host, and fails on the previous copy (4 of 5) and passes on this one.

A first-run guide that sets up one vault, 2026-12-04 (**0.3.25**, owner
request, [ADR 080](decisions/080-first-run-setup-guide.md),
[0.3.25-preview.1](releases/0.3.25-preview.1.md),
[#429](https://github.com/DeL-TaiseiOzaki/irori/pull/429), published as
`v0.3.25-preview.1` from `e6947fe`; its three assets, downloaded anonymously,
match `SHA256SUMS.txt`, and https://irori-ai.com/ offers 0.3.25): the owner
asked for a more careful first run — ask first whether the person uses Git, then
finish with clicks and minimal typing — and set the goal at one vault ready.
- **What it does.** `Startup` reads the device's workspaces and vaults
  (`host.spaces()`, not the window's copy, which may not be loaded yet) and
  shows `SetupGuide` when both are empty and `DeviceSettings.setupDone` is
  false; otherwise it sets `setupDone`. Until that is read, a device whose
  guide is not done renders nothing, so the start screen does not flash first. The guide's steps are language, Git
  (`SetupPath` `plain` or `git`), tools (git only: `setupCheck().git`,
  `githubStatus`, `gitAuthor`/`saveGitAuthor`, `GitHubSignIn`) and vault
  (`setupSources`: create, clone, folder). A new vault defaults to マイノート in
  `setupCheck().parent` (`path.dirname` of the irori agent's root, `~/irori`),
  made by `prepareSetupFolder` only on submit; the plain path passes
  `createSpace({ git: false })`, which skips `git init` and the first commit.
  With GitHub signed in, a new vault publishes through `gitPublish`, private,
  named by `suggestRepositoryName` or `notes`. A clone is chosen from
  `githubRepositories` (`GitHubCli.repositories`: `gh api user/repos`, one page
  of 100, pushed order, archived left out) or typed; a clone whose registration
  failed is registered, not cloned, on retry. On success the start screen saves
  a workspace of the vault and opens it.
- **Verification** (Linux, before the pull request). `npm run build`,
  `npm test` (the rclone cloud tests skipped, no local rclone) and
  `npm run test:ui` (44 smokes) pass, on Node 24.23.0 fetched for the run;
  `tests/setup-guide.test.ts` and `scripts/setup-guide-ui-smoke.ts` cover the
  guide. `scripts/ui-smoke.ts` and `account-ui-smoke`'s second device seed
  `setupDone: true`, since they add a vault or restore from the start screen.
  Not tried: the GitHub sign-in, a real clone and a real repository from the
  guide, macOS and Windows.

**0.3.24 preview 1, 2026-12-04.** The editor restores a note’s selection and
scroll position, groups changes since opening with links to their source
lines, and keeps the note readable beside the agent in narrow windows. The
vault agent previews a reference before it is attached. [Release notes](releases/0.3.24-preview.1.md) · [Implementation PR #430](https://github.com/DeL-TaiseiOzaki/irori/pull/430)

The release tag points to `fe9982f5`. The Windows installer, Windows update
package and macOS disk image downloaded from the public release matched
`SHA256SUMS.txt`. The deployed download page passed the preview check.
[Published files](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.3.24-preview.1) · [Publication and website check](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/47299713285)

An agent is called by its vault's kind, 2026-12-02 (**0.3.23**, owner request,
[ADR 078](decisions/078-vault-container-corpus.md) decision 2 amended,
[0.3.23-preview.1](releases/0.3.23-preview.1.md),
[#425](https://github.com/DeL-TaiseiOzaki/irori/pull/425), published as
`v0.3.23-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.23): the owner found the agent of
a Container or a Corpus still shown as "vault agent" and asked for the smallest
change that names such places by the kind.
- **What it does.** `agentWord` (`src/domain/layers.ts`) is `vault agent`,
  `container agent` or `corpus agent` by `vaultKind`. `AgentColumn` takes it as
  `vaultAgentName` for its label and its choice between the two agents, since an
  irori column has no vault of its own; the note bar's `AiToggle`, the
  ontology's and the Overview card's button and the `by` of a vault agent's
  `irori` command (`AgentService`) use it too. `kindWord` replaces "vault" in
  `VaultFiles` (**… で編集**), `SchemaSettings` (the whole-vault choice),
  `VaultRepositories` (the vault's own row), `GitPanel` (the note while an agent
  runs) and `Startup` (made but not published). Routines, headings over several
  agents and the host's and the `irori` command's messages are unchanged.
- **Verification** (Linux, before the pull request). `npm run build`,
  `npm test` and `npm run test:ui` pass, on Node 22 (older than `engines` asks
  for); `tests/vault-layers.test.ts` covers `agentWord` and
  `scripts/vault-layers-ui-smoke.ts` a Container's "container agent" button.
  Not tried by hand: a Corpus's button, the confirmation dialog and the five
  `kindWord` places in a Container or a Corpus.
The irori agent asks nothing, and its writes are not cancelled, 2026-12-02
(**0.3.22**, owner report, [ADR 050](decisions/050-vault-agents-and-their-sub-agents.md)
decision 2 amended again, [0.3.22-preview.1](releases/0.3.22-preview.1.md),
[#423](https://github.com/DeL-TaiseiOzaki/irori/pull/423), published as
`v0.3.22-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.22): after 0.3.21,
sub-agents still reported writes refused by the user.
On the owner's SSH host, 29 Write/Edit calls since 11-28 were recorded by Claude
Code as `cancelled` 50–80 ms after the call, 28 by background sub-agents, with
Claude Code in `bypassPermissions`; only Write/Edit carry irori's `PreToolUse`
hook, whose person-lines check ran Git (`GitService.noted`) behind the
authorship queue.
- **What it does.** `agentAccessOptions(agent, irori)` is full access alone for
  the irori agent; `AgentService.accessOf` gives its runs and queued messages
  full access whatever a window sends, and `start` keeps that on the
  conversation. `AgentColumn` passes `irori` to `conversationAccess` and
  `RunSettings.accessOptions`. `AuthorshipStore.viewQuick` and `prefetch` keep
  each file's noted lines (500 files) and read them again in the background;
  `personLinesNotice(..., { quick: true })` is the Claude Code hook's and the Pi
  and OpenCode bridges' check, and a `PostToolUse` hook on Read calls
  `warmPersonLines`. A full-access Claude Code run as root gets `IS_SANDBOX=1`
  and `bypassPermissions`.
- **Verification** (Linux, before the pull request). `npm run build`,
  `npm test` and `npm run test:ui` pass. Not tried: a real CLI on an SSH host;
  what stops a background sub-agent during the hook is not established, so the
  cancelled writes there must be counted again after updating.

A hand-off asks nothing, 2026-12-02 (**0.3.21**, owner request,
[ADR 050](decisions/050-vault-agents-and-their-sub-agents.md) decision 2
amended, [0.3.21-preview.1](releases/0.3.21-preview.1.md),
[#421](https://github.com/DeL-TaiseiOzaki/irori/pull/421), published as
`v0.3.21-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.21): in
a workspace with a vault on an SSH host the owner found every write of a vault
agent asking for permission, and writes there never happening with no request
in the window. They asked for no permission step: the request is the permission.
- **What it does.** `AgentService.handOff` gives the vault agent
  `defaultAgentAccess(agent, 'full-access')`, whatever the irori agent's and the
  settings' access; `preferredAccess` is gone. Questions still go to the person
  through `follow`. For Claude Code, `claudeRefusesBypass(env)` tells when it
  would end on `bypassPermissions` (root, no `IS_SANDBOX=1`, no bubblewrap):
  a full-access run then starts in `default` and `canUseTool` allows every tool
  but `AskUserQuestion` without asking.
- **Verification** (Linux, before the pull request). `npm run build` and
  `npm test` pass; `scripts/your-ai-ui-smoke.ts` passes, now answering a vault
  agent's question rather than a permission. `tests/fixtures/claude-user.ts`
  fixes the user id and clears `IS_SANDBOX` so the launch is the same on every
  machine. Not tried: a real CLI on an SSH host; the cause of the missing
  request there in standard access was not reproduced, and no longer arises for
  a hand-off.

A Container's own files in the explorer, 2026-12-01 (**0.3.20**, owner report,
[0.3.20-preview.1](releases/0.3.20-preview.1.md),
[#419](https://github.com/DeL-TaiseiOzaki/irori/pull/419), published as
`v0.3.20-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.20): in a Container the owner could
not make a folder at the vault's root, and the panel offered actions of the
layer the vault left out.
- **What it does.** `ContentsTrees` (`src/app/BrainPanel.tsx`) puts the tree of
  the vault's own Contents files directly in the section, as the knowledge tree
  is, so the existing `.section-body > [data-tree-menu]` rule stretches it and
  the space below its rows is the root's right click and drop target. With
  `ownLayer(space) === 'contents'` the Contents heading adds new note and new
  folder for `''`. The panel's menu shows the ontology and deleted notes only
  with Knowledge and the cloud connection only with Contents (ADR 070 D7).
- **Verification** (Linux, before the pull request). `npm run build`, `npm test`
  and `npm run test:ui` pass; `scripts/vault-layers-ui-smoke.ts` covers the
  heading, the empty space, a drop to the root and both menus, and stops at the
  heading without the change. Before the change a Corpus's knowledge tree
  already made, renamed, moved, copied and deleted entries as a Vault's does;
  the change leaves that tree as it was. Not tried: a drop from the system file
  manager.

Skills linked within the Schema, 2026-12-01 (**0.3.19**, owner report,
[ADR 079](decisions/079-skills-linked-within-the-schema.md),
[0.3.19-preview.1](releases/0.3.19-preview.1.md),
[#417](https://github.com/DeL-TaiseiOzaki/irori/pull/417), published as
`v0.3.19-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.19): a repository registered as a
Container keeps its skills in `.claude/skills` and links `.agents/skills` there;
irori listed every package under the composer as
`読み込めないスキル … (A skill package must not be an alias)`.
- **What it does.** `schemaPathOf` (`src/host/schema-folder.ts`) gives a real
  path's place in a folder's Schema. `readPackage` accepts an alias whose real
  path is there and ends in the same `<name>/<file>`. `ordinaryFolders` takes an
  optional `linked` check, and the Schema settings follow a folder link to a
  same-named folder in the Schema; `moveSkill` refuses a package that is itself
  a link, and `prune` stops at one.
- **Verification** (Linux, before the pull request). `npm run build` and
  `npm test` pass. New tests in `tests/skills.test.ts` and
  `tests/schema-settings.test.ts` cover a linked folder, a linked package and
  the links still refused; both fail without the change. Not tried: Windows
  junctions or symbolic links, and the app against the owner's repository.

Notes in a Google Drive folder, 2026-11-30 (**0.3.18**, owner report,
[0.3.18-preview.1](releases/0.3.18-preview.1.md),
[#415](https://github.com/DeL-TaiseiOzaki/irori/pull/415), published as
`v0.3.18-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.18): opening a note in a vault in
a Google Drive for desktop folder sometimes showed `ENOENT: no such file or
directory, read`. The path-less `read` means the file opened and the read
failed, which the sync client does while it fetches or replaces a file.
- **What it does.** `readSettled` reads a file again after an error whose
  syscall is `read`, up to five attempts with 100–800 ms waits. An `open` error
  (a missing file) is thrown at once. `readTextDocument` and
  `readViewerBytes` use it.
- **Verification** (Linux, before the pull request). `npm run build` passes;
  `tests/viewers.test.ts` covers both cases with an injected reader. Not
  tried: a real Google Drive for desktop folder.

Watch videos in place, 2026-11-30 (**0.3.17**, owner request,
[0.3.17-preview.1](releases/0.3.17-preview.1.md),
[#413](https://github.com/DeL-TaiseiOzaki/irori/pull/413), published as
`v0.3.17-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.17): videos opened only
in the external player.
- **What it does.** `viewerKind` names `.mp4`, `.m4v`, `.webm` and `.mov`
  `video`. `VideoView` plays the viewer's bytes from a blob URL in a
  `<video controls>`, fitted to the stage and scaled by the zoom. A format the
  player cannot decode throws to the viewer's error boundary, which offers the
  external app. The page's CSP admits `media-src 'self' blob:`.
- **Verification** (Linux, before the pull request). `npm run build` passes;
  `tests/viewers.test.ts` and `viewers-ui-smoke` (a WebM recorded by Chromium
  plays) pass. An H.264 MP4 played in the same build by hand.

Vault, Container and Corpus, 2026-11-30 (**0.3.16**,
[ADR 078](decisions/078-vault-container-corpus.md),
[0.3.16-preview.1](releases/0.3.16-preview.1.md),
[#411](https://github.com/DeL-TaiseiOzaki/irori/pull/411), published as
`v0.3.16-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.16): an owner request.
- **What it does.** `vaultKind` names a vault by its layers: Vault (all
  three), Container (Schema and Contents), Corpus (Schema and Knowledge).
  Places about one vault use the kind's word; "vault" stays the word for all
  of them. `BrainTile` draws an SVG octagon and, at 28 px and above, three
  lamps for Schema, Knowledge and Contents. The rail's slot is 46 px tall to
  fit them.
- **No vault of Schema alone.** `layerSelection` needs at least one of
  Knowledge and Contents. `storedLayers` and `hasLayer` read an old empty list
  as all three. `ownLayer` no longer returns Schema.
- **Agents.** `vaultIntro` says container or corpus for those kinds. A Vault's
  introduction is unchanged. `irori list` and `irori set` name the kind.
- **Verification** (Linux, before the pull request). `npm run build`
  passes. `npm test`: 857 tests, 3 failed, all known: `ssh -G`, plus two Git
  timeouts that pass alone. The UI smokes `vault-layers`, `brain-settings`,
  `ui`, `language`, `harness` and `search` pass. The dark and light screens
  were looked at.

Hide the session board, 2026-11-30 (**0.3.15**, owner request,
[#409](https://github.com/DeL-TaiseiOzaki/irori/pull/409), published as
`v0.3.15-preview.1`; verified by its pull request CI, and its three assets
match `SHA256SUMS.txt`): the board
could only be turned off in the settings.
- **Its own button** at the top right of the board hides it, and
  **Ctrl/⌘+Shift+B** hides it or brings it back, in a vault and in irori mode.
- Both set the `sessions` window item, so the settings show the same choice and
  it holds over a restart. The board is not made a collapsible pane: a saved
  0 px would fold it again each time it came back.
- **Verification** (Linux, before the pull request)
  - `npm run build` passes.
  - UI smokes: 42 of 43 pass. `session-board-ui-smoke` hides the board with its
    button, checks the settings switch, and toggles it with the keyboard.
    `explorer-ui-smoke` stops at the system trash, which that host lacks.
  - `npm test`: 856 tests, 846 passed, 7 skipped, 3 failed: `ssh -G` fails for
    that host's environment, and two Git tests timed out under load; their
    files pass when run alone.

Show, don't tell, 2026-11-29 (**0.3.14**,
[ADR 077](decisions/077-show-dont-tell-ui.md),
[0.3.14-preview.1](releases/0.3.14-preview.1.md),
[#407](https://github.com/DeL-TaiseiOzaki/irori/pull/407), published as
`v0.3.14-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves 0.3.14): an
unfinished pass, found uncommitted on a checkout at 0.3.6 and kept on the
local branch `wip/show-dont-tell-ui`, which the owner asked to bring onto
main and finish.
- **What it does.** Strips explanatory prose, idle labels and repeated
  hints from the window and moves them to [BEHAVIOR-NOTES](BEHAVIOR-NOTES.md).
  Settings gain `ThemeThumb`, `SpacingGlyph`, `MarginGlyph`, `NotePreview`
  and `WindowDiagram`. Empty lists show "—". The agent column's
  `.schema-line` becomes the mark's tooltip. Vault settings show layer chips
  and the ontology a `.ontology-metrics` bar.
- **Bringing it onto main.** Applied to 0.3.13. The agent column keeps
  Astryx's `DropdownMenu` (stage 3), with the WIP's Schema tooltip as its
  title. `.session-detail` keeps main's tokens and takes the WIP's column
  layout. The WIP's 0.3.7 notes gave way to main's 0.3.7, so this is 0.3.14.
- **Kept on purpose.** Disclosures a person needs when choosing stay or
  come back. They cover: that irori keeps nothing typed for ssh; what
  continuing past an unknown host key does; `~/.irori-host` and the files a
  vault on a host gets; the full-access warning; and that a deleted note can
  be restored. ADR 077 lists them.
- **Smokes.** `harness`, `links`, `irori-threads` and `remote-hosts` had
  still asserted the removed sentences. They now check the new labels.
- **Screens.** `scripts/ui-screens.ts` now also shoots each section of the
  app's settings (`AppSettings<n>`).
- **Verification** (Linux, before the pull request)
  - `npm run build` and `prettier --check` pass.
  - `npm test`: 856 tests, 846 passed, 7 skipped, 3 failed. One is the
    known `ssh -G` permission failure. Two Git tests timed out under load;
    `git.test.ts` and `git-host-load.test.ts` pass when run alone (26 of 26).
  - UI smokes: 42 of 43 pass. `explorer-ui-smoke` stops at the system trash,
    which that host lacks.
  - Every main screen was rendered in dark and light and looked at, and
    each settings section in dark. Japanese renders as boxes on that host, which has
    no CJK fonts.

README and documentation screenshots, 2026-11-29 (owner request,
[#404](https://github.com/DeL-TaiseiOzaki/irori/pull/404), merged; the site
redeployed by a manual `website.yml` run):
the READMEs' images and the Japanese documentation still showed the app before
ADR 076.
- **Retaken** by `scripts/website-screens.ts`, which now also runs in
  Japanese: `docs/images/readme/{en,ja}-note-and-ai.png` and
  `{en,ja}-overview.png` (PNG, 1440×900), and `website/public/screens/ja/note.webp`
  for the Japanese quickstart, which showed the English screen. The website's
  English screens and og-image are retaken with them from 0.3.13.
- The overview images' alt text no longer says the vaults are grouped by team
  and organization; the map does not group them.
- Nothing here ships, so there was no release. The website was redeployed by
  hand for `v0.3.13-preview.1`.
- **Verification**
  - Linux, before the pull request: `tsc --noEmit`, Prettier, the website build
    and `website-smoke` (44 articles in both languages) pass. All eight images
    were looked at.
  - The pull request's CI passed.
  - After the deploy, https://irori-ai.com/ serves `og-image.png`,
    `screens/note.webp` and `screens/ja/note.webp` byte for byte as on main.
    The Japanese quickstart shows the Japanese screen, and the page still
    offers 0.3.13.

Notes without Git, 2026-11-29 (**0.3.13**,
[0.3.13-preview.1](releases/0.3.13-preview.1.md),
[#402](https://github.com/DeL-TaiseiOzaki/irori/pull/402), published as
`v0.3.13-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ and its documentation serve
0.3.13): the owner asked for irori
to be usable without Git installed.
- **Missing Git is its own error.** `GitProcess` turns a spawn `ENOENT` into
  `GitMissingError`; other start failures keep "Git を起動できません".
- **Vaults.** `inspectRepository` (now taking an optional runner) reports
  any folder as `folder` without Git, so registration proceeds;
  `GitService.create` keeps the folder without `git init`; `firstCommit`
  returns a notice that the vault was made without Git.
- **Changes.** `GitStatus.missing` drives "Git が見つかりません" in `GitPanel`
  and hides **Git を始める**; `init` refuses with the same error. Clone,
  submodules, publish and environment restore still need Git.
- **Docs.** READMEs, the website's installation, quick start and Git pages,
  and [GIT](GIT.md) "Without Git installed" say Git is needed for history and
  sync, not for notes.
- **Verification** (Linux, before the pull request)
  - `tsc --noEmit` and `prettier --check` pass.
  - `tests/git-missing.test.ts` (2 tests) with `git.test.ts` and
    `git-publish.test.ts`: 28 of 28 pass.
  - `npm test`: 856 tests, 848 passed, 7 skipped, 1 failed: the known
    `ssh -G` permission failure of that host.
- **Not covered.** No Electron run on a machine without Git; the missing
  executable is simulated by a command name on no search path.

Fold the panels away, 2026-11-29 (**0.3.12**, owner request,
[#400](https://github.com/DeL-TaiseiOzaki/irori/pull/400), published as
`v0.3.12-preview.1`; verified by its pull request CI, and its three assets
match `SHA256SUMS.txt`): the vault panel,
the page and the agents could be resized but not put away.
- **The vault panel** folds to 0 px: drag its edge past the minimum, choose the
  vault on show again in the rail, or press Ctrl/⌘+Shift+E. The same, or a
  double-click on the edge, brings it back. The fold is saved with the layout
  and kept over a restart.
- **Keyboard.** Ctrl/⌘+Shift+A opens and closes the agents; Ctrl/⌘+Shift+P hides
  and shows the page, opening the agents first when they are closed.
- **No new window control** (ADR 059). A folded pane is `inert`.
- **Verification** (Linux, before the pull request)
  - `npm run build` passes (typecheck, vite build, host build).
  - UI smokes: 42 of 43 pass. `dock-ui-smoke` now folds and restores each
    layer and checks the fold after a restart. `explorer-ui-smoke` stops at the
    system trash, which that host lacks.
  - `npm test`: 854 tests, 844 passed, 7 skipped, 3 failed: `ssh -G` fails for
    that host's environment, and two Git tests timed out under load; their
    files pass when run alone.

Astryx design system, stage 4c: the website, 2026-11-29 (**0.3.11**,
[ADR 076](decisions/076-astryx-design-system.md) "Stage 4c",
[#399](https://github.com/DeL-TaiseiOzaki/irori/pull/399), published as
`v0.3.11-preview.1`; verified by its pull request CI, its three assets match
`SHA256SUMS.txt`, and https://irori-ai.com/ serves the new styles and
`og-image.png`): the owner
asked to go on to stage 4c after stage 4b merged, with the screenshots retaken.
- **Download site and documentation** import the neutral theme's `fonts.css`
  and `src/app/astryx-tokens.css`: Figtree, Astryx's dark side (both sides in
  the documentation), its radii, buttons and focus ring. The documentation
  keeps the ember as its brand accent.
- **Geist removed.** `Geist-Variable.woff2` is gone; Geist Mono stays.
  THIRD_PARTY_NOTICES follows.
- **Screenshots retaken** by the new `scripts/website-screens.ts` (exempt in
  `release-policy.ts`, like `ui-screens.ts`): `note`, `ontology`, `changes`,
  `irori-mode` (WebP, 2880×1800) and `og-image.png`.
- **Fix.** The ontology's React Flow boxes no longer show through a hidden
  level (`shell.css`).
- **Verification** (Linux, before the pull request)
  - `npm run build` and `prettier --check` pass.
  - `website-smoke` passes: the download page and all 44 documentation
    articles in both languages.
  - UI smokes: 42 of 43 pass. `explorer-ui-smoke` stops at the system trash,
    which that host lacks.
  - `npm test`: 854 tests, 840 passed, 7 skipped, 7 failed.
    - `ssh -G` and `remote-hosts`' hand-off stop fail for that host's
      environment.
    - Five Git and routine tests timed out under load; their files pass when
      run alone (47/47).
  - The site, the documentation and the retaken screenshots were looked at.
- **Not covered.** The READMEs' images (retaken afterwards, see above).

Astryx design system, stage 4b: the agent column, the boards and the start screen,
2026-11-29 (**0.3.10**, [ADR 076](decisions/076-astryx-design-system.md) "Stage 4b",
[#398](https://github.com/DeL-TaiseiOzaki/irori/pull/398), published as
`v0.3.10-preview.1`; verified by its pull request CI, and its three assets match
`SHA256SUMS.txt`): the owner asked to go on to stage 4b after stage 4a merged.
- **Restyled after Astryx's anatomy, with its tokens:**
  - the agent column: context chips and attachments (`Token`), the instruction
    box (`ChatComposer`), the person's bubble, steps (`ChatToolCalls`),
    requests and errors (`Banner`), conversation tabs (`Tab`);
  - session board cards (`ClickableCard`);
  - the Overview's map pills, column rows, counts and skills;
  - the start screen's workspace rows, vault chips and their checkboxes.
- **Now Astryx buttons:** the start screen's add-vault, edit, remove and cancel
  buttons, and the columns' "Connect a folder".
- **Behaviour is unchanged.**
- **Verification** (Linux, before the pull request)
  - `npm run build` passes.
  - UI smokes: 42 of 43 pass. `explorer-ui-smoke` stops at the system trash,
    which that host lacks.
  - `npm test`: 854 tests, 841 passed, 7 skipped, 6 failed.
    - `ssh -G` and `remote-hosts`' hand-off stop fail for that host's
      environment.
    - Four Git tests timed out under load; their files pass when run alone.
  - The screen renders in hearth, light and dark were looked at.
- **Not covered.** Stage 4c.

Astryx design system, stage 4a: navigation, 2026-11-29 (**0.3.9**,
[ADR 076](decisions/076-astryx-design-system.md) "Stage 4a",
[#397](https://github.com/DeL-TaiseiOzaki/irori/pull/397), published as
`v0.3.9-preview.1`; verified by its pull request CI, and its three assets match
`SHA256SUMS.txt`): the owner asked to
go on to stage 4 after stage 3b merged.
- **Restyled after Astryx's anatomy, with its tokens:**
  - explorer tree rows (`TreeList`);
  - workspace and stage tabs (`Tab`);
  - the rail (`SideNav`);
  - the status bar's items.
- **Behaviour is unchanged.**
- **Open menus.** `[data-popup-open]` selectors became `[aria-expanded='true']`.
- **Verification** (Linux, before the pull request)
  - `npm run build` passes.
  - UI smokes: 42 of 43 pass. `explorer-ui-smoke` stops at the system trash,
    which that host lacks.
  - `npm test`: 854 tests, 841 passed, 7 skipped, 5 failed.
    - `ssh -G` and `remote-hosts`' hand-off stop fail for that host's
      environment.
    - Four Git tests timed out under load; their files pass when run alone.
  - The screen renders in hearth, light and dark were looked at.
- **Not covered.** Stage 4b.

Astryx design system, stage 3b: the last of Base UI, 2026-11-29 (**0.3.8**,
[ADR 076](decisions/076-astryx-design-system.md) "Stage 3b",
[#396](https://github.com/DeL-TaiseiOzaki/irori/pull/396), published as
`v0.3.8-preview.1`; verified by its pull request CI, and its three assets match
`SHA256SUMS.txt`): the owner asked to
continue with stage 3b after stage 3 merged.
- **Comment popover.** It is Astryx's `Popover`. From the selection toolbar it
  anchors to `.comments-spot`, an unseen element fixed over the selection's
  rectangle; otherwise it anchors to the comment button. `@base-ui/react`
  leaves the dependencies.
- **⌘K.** The search keeps its own behaviour and is not Astryx's
  `CommandPalette` (ADR 076 "Stage 3b"):
  - Enter searches, and a second Enter opens the chosen hit.
  - It searches one vault or all of them, grouped by vault.
  - Hits are Astryx `Item`s (`aria-current` on the chosen one); Search and
    Close are Astryx buttons.
- **Smokes.** `comments-ui-smoke` checks that the closed popover is hidden.
- **Verification** (Linux, before the pull request)
  - `npm run build` passes.
  - UI smokes: 42 of 43 pass. `explorer-ui-smoke` stops at the system trash,
    which that host lacks.
  - `npm test`: 854 tests, 842 passed, 7 skipped, 5 failed.
    - `ssh -G` and `remote-hosts`' hand-off stop fail for that host's
      environment, as on the 0.3.6 tree.
    - Three Git tests timed out under load; their files pass when run alone.
  - The search renders were looked at.
- **Not covered.** Stage 4.

Astryx design system, stage 3: overlays, 2026-11-29 (**0.3.7**,
[ADR 076](decisions/076-astryx-design-system.md) "Stage 3",
[#395](https://github.com/DeL-TaiseiOzaki/irori/pull/395), published as
`v0.3.7-preview.1`; verified by its pull request CI, and its three assets match
`SHA256SUMS.txt`): the owner asked to
continue with stage 3 after stage 2b merged.
- **Menus and popovers.** 10 menus, 5 context menus and 3 popovers in 15
  files moved from Base UI to Astryx's `DropdownMenu`, `ContextMenu` and
  `Popover`.
  - The explorer's nested tree levels pick the innermost level for a
    right-click in a capture handler.
  - Wrapper-aware selectors: `[data-tree-menu]`, and
    `[data-workspace-tab-menu]` with `display: contents`.
- **Dialogs.** `Dialog.tsx` is Astryx's `Dialog`. irori's dialog CSS keeps
  only the form's layout, and the sheets' own shadows and the settings blur
  are gone.
- **What stays on Base UI.** The comment popover beside a selected passage.
  It and ⌘K's command palette are stage 3b.
- **Smokes changed.**
  - `tab-menu-ui-smoke` waits for a picked item's result, since Astryx runs
    it after the menu closes.
  - `harness-ui-smoke` checks that the note information popover is hidden,
    since Astryx keeps it mounted.
  - The conversation settings' radio groups are named "…の選択", inside
    groups titled モデル, 思考量 and アクセス.
- **Verification** (Linux, before the pull request)
  - `npm run build` passes.
  - UI smokes: 42 of 43 pass. `explorer-ui-smoke` stops at the system trash,
    which that host lacks, as on earlier trees.
  - `npm test`: 854 tests, 841 passed, 7 skipped, 6 failed.
    - `ssh -G` fails for environmental reasons.
    - Four timed out under load; their files pass when run alone.
    - `remote-hosts`' "stopping the irori agent stops its hand-off" fails on
      that host alone too, and on the 0.3.6 tree that CI passed.
  - The screen renders and a settled tab menu were looked at.
- **Not covered.** Stage 3b (⌘K, the comment popover, removing Base UI);
  stage 4.

Astryx design system, stage 2b: the other controls, 2026-11-28 (**0.3.6**,
[ADR 076](decisions/076-astryx-design-system.md) "Stage 2b",
[#394](https://github.com/DeL-TaiseiOzaki/irori/pull/394), published as
`v0.3.6-preview.1`; verified by its pull request CI, and its three assets match
`SHA256SUMS.txt`): the owner asked to continue with stage 2b after stage 2
merged.
- **Checkboxes and switches.** 14 checkboxes in 7 files are Astryx's
  `CheckboxInput`. Two switches (the settings rows, the connection's edit
  permission) are `Switch`; the settings row's title names its switch through
  `aria-labelledby`.
- **View choices.** `Segmented` in `controls.tsx` (Astryx's
  `SegmentedControl`) replaces the ObsidianUI `MagnetTabs` in 7 places, and
  `motion` leaves the dependencies. The smokes check the radio contract
  instead of a toggle group's: `radiogroup` and `radio`, `toBeChecked`, and
  an arrow key that also chooses.
- **Keys, counts, spinners, empty states.**
  - 9 shortcut hints are `Kbd`.
  - 3 counts are a neutral `Badge`.
  - 6 running marks are an `aria-hidden` `Spinner`.
  - 4 empty pages are `EmptyState`.
- **Fields.** Native fields take Astryx's input look in the `irori-defaults`
  layer.
- **Verification** (Linux, before the pull request)
  - `npm run build` passes.
  - `npm test`: 851 tests, 840 passed, 7 skipped, 4 failed. One is the
    known `ssh -G` permission failure. The other three are Git tests that
    timed out under load; their files pass when run alone.
  - UI smokes: 42 of 43 pass. `account-ui-smoke` now checks the restore
    row's count as the checkbox's accessible description, and passes.
    `explorer-ui-smoke` stops at the system trash, which that host lacks, as
    it does on earlier trees.
  - All 36 screen renders in hearth, light and dark were looked at.
    `scripts/ui-screens.ts` now reaches Changes, Columns and Mapping as
    radios.
- **Not covered.** Overlays (stage 3); irori's own parts (stage 4), including
  the start screen's vault chips and the person's-lines chip.

Astryx design system, stage 2: buttons, 2026-11-28 (**0.3.4**,
[ADR 076](decisions/076-astryx-design-system.md) "Stage 2",
[#391](https://github.com/DeL-TaiseiOzaki/irori/pull/391), published as
`v0.3.4-preview.1`): the owner asked to continue with stage 2 after stage 1
merged.
- **What changed.** 149 buttons in 33 renderer files are Astryx's, through
  `src/app/controls.tsx` (`Button`, `IconButton`): 101 `Button` and 48
  `IconButton`. Base UI menu and popover triggers render the adapter
  through `render`.
- **Cascade.** `src/app/layers.css` puts irori's element defaults in an
  `irori-defaults` layer under Astryx's. irori's 106 descendant-button rules
  now skip `.astryx-button`, and the old button families' CSS is gone.
- **Live region.** Each Astryx button's unused loading live region is hidden.
  It had made `getByRole('status')` ambiguous in 11 smokes and stalled
  `git-ui-smoke`.
- **Dependencies.** `@astryxdesign/core` and `@stylexjs/stylex` are runtime
  dependencies now that Astryx's component CSS and JavaScript are bundled.
- **Verification** (Linux, before the pull request).
  - `npm run build` passes.
  - `npm test`: 851 tests, 838 passed, 7 skipped, 5 failed. One is the
    known `ssh -G` permission failure. The other four are Git and remote-host
    tests that timed out under load; their files pass when run alone.
  - UI smokes: 42 of 43 pass. `explorer-ui-smoke` fails at moving a Schema
    folder to the system trash, which that host lacks; the 0.3.3 tree fails
    there the same way.
  - The screen renders were reviewed in hearth, light and dark.
  - The pull request's CI passed `verify` and packaging on all three systems.
    The merge was published by run `46127315814`. The three assets downloaded
    anonymously match `SHA256SUMS.txt`, and the live download page carries
    0.3.4.
- **Not covered.** Fields, switches, checkboxes, segmented controls, badges,
  keys, spinners and empty states (stage 2b); overlays (stage 3); irori's own
  parts (stage 4).

Astryx design system, stage 1, 2026-11-28 (**0.3.3**,
[ADR 076](decisions/076-astryx-design-system.md),
[#388](https://github.com/DeL-TaiseiOzaki/irori/pull/388), published as
`v0.3.3-preview.1`): the owner
asked to bring in the UI design of Astryx, Meta's open-source design system,
throughout irori without changing its functions, and chose Figtree, keeping
Hearth, Astryx's shapes and its monochrome focus ring.
- **Tokens.** `scripts/astryx-tokens.ts` writes `src/app/astryx-tokens.css` from
  the installed `@astryxdesign/core` (development dependency) and
  `@astryxdesign/theme-neutral` 0.7.17. Every role in `tokens.css` names an
  Astryx token; `--focus` is Astryx's accent, resolved where it is drawn.
- **Type.** Figtree comes from the theme's `fonts.css`; Geist Mono stays for
  code. The body carries 13 px, so the root's rem stays 16 px.
- **Shape.** 255 radii now use Astryx's radius tokens. The composer and the
  person's messages take its chat geometry, and `.stage` is rounded like
  Astryx's elevated surface.
- **Window controls.** `windowChrome` takes Astryx's body and secondary text.
- **Notices.** `scripts/third-party-notices.ts` now also reads licence files
  beside bundled assets, so Figtree's OFL ships in
  `dist/third-party-notices.txt`.
- **Verification.**
  - Tests: `tests/astryx-tokens.test.ts` (the generated file equals the
    installed Astryx, and every token the roles name exists) and
    `tests/window-frame.test.ts`.
  - Pull request run `46119190188` passed `verify` (UI smokes). Its screen
    renders were reviewed in hearth, light and dark.
  - That run's packaging failed because core was a runtime dependency that
    nothing bundles yet. Core became a development dependency, and the merged
    head's run `46122576150` passed `verify` and packaging on all three
    systems.
  - Published by run `46123415064` (packages of run `46122576150`). The
    Windows, Mac and `full.nupkg` assets downloaded anonymously match
    `SHA256SUMS.txt`, and the live download page carries 0.3.3.
- **Not covered.**
  - Astryx components (stages 2–4).
  - The download website, which keeps the earlier palette.
  - Japanese copy with real CJK fonts, which CI renders as boxes.

The contents folder as a folder in Contents, 2026-11-28 (**0.3.2**,
[ADR 071](decisions/071-a-vaults-own-files-in-contents.md) D3, amendment of
2026-11-28, [#389](https://github.com/DeL-TaiseiOzaki/irori/pull/389),
published as `v0.3.2-preview.1`): the owner found the `contents` heading below a Contents-only
vault's own files read as an extra layer holding only `work`. `ContentsTrees`
in `BrainPanel.tsx` now renders one `Tree` when `ownLayer` is Contents, keeping
the declared contents folders in its root listing (a nested one shows inside
its parent folder); `Tree` marks a contents-folder row with the `link` icon,
`muted` text and a tooltip. Its editing rules are unchanged: the host lists it
without `writable`, so it is neither renamed, moved nor deleted, and takes no
new entries at its top. An empty contents folder still says it has no
connected folders.
- Verified by `scripts/vault-layers-ui-smoke.ts` (the `contents` row in the
  Contents tree, no `.contents-root-name` heading); pull request run
  `46120293178` passed `verify` (UI smokes) on a rerun, after the first attempt
  failed in `remote-hosts.test.ts` on a generated host key ssh2 could not parse,
  and passed packaging.
- Published from `8f22bd2` (publish run `46122437953`): Windows 179,445,248
  bytes, Mac 145,710,004 bytes, `irori-0.3.2-full.nupkg` 178,615,158 bytes, with
  `SHA256SUMS.txt`; the three downloaded anonymously match it. The live download
  page links the 0.3.2 installers.
- Not covered: the packaged app with a real connection and work folder.

Close a session from the session board, 2026-11-25 (**0.3.1**,
[ADR 069](decisions/069-session-board.md), amendment of 2026-11-25,
[#386](https://github.com/DeL-TaiseiOzaki/irori/pull/386), published as
`v0.3.1-preview.1`): the owner
asked to end sessions from the board with a ×. `SessionBoard` puts a
`.session-close` button beside each card (not a sub-agent's), shown in the
state dot's place on hover or focus. `closeSession` in `main.tsx` calls
`host.cancel` for a running or waiting card, closes the conversation in every
column's tabs (a column it would leave empty gets `newConversation` instead of
the host's pick), and `useSessionBoard` keeps it in `closed` until it is opened
again or a new run begins; `sessionBoard` leaves closed conversations out, and
a hand-off whose maker is closed stands on its own.
- Verified by `tests/session-board.test.ts` and `scripts/session-board-ui-smoke.ts`
  (an idle card, a running Pi fixture card that stays gone after its run ends,
  then every card, leaving the column an empty conversation); pull request run
  `45563207494` passed `verify` (UI smokes) and packaging.
- Published from `0093e13` (publish run `45564657471`, packages of run
  `45563207494`): Windows 179,444,224 bytes, Mac 145,708,781 bytes,
  `irori-0.3.1-full.nupkg` 178,615,488 bytes, with `SHA256SUMS.txt`; the three
  downloaded anonymously match it. The live download page links the 0.3.1
  installers.
- Not covered: a real CLI agent's process ending on close.

Desktop UI redesign, 2026-11-25 (**0.3.0**,
[#384](https://github.com/DeL-TaiseiOzaki/irori/pull/384), published as
`v0.3.0-preview.1`; direction in [UI-DESIGN](UI-DESIGN.md)): the owner asked
for a calmer, less generic UI that VS Code, Obsidian and Notion users find
predictable. `tokens.css` recalibrates hearth, light and dark to slate-graphite
chrome and neutral paper (`windowChrome` and the download site follow); the
rail narrows to 52 px with `Icon` glyphs for irori mode and Routines; `Tree`
draws indentation guides and local vaults get a settings button in
`.brain-identity`; `Settings` toggles on `⌘,` / `Ctrl+,` outside the terminal
and filters its sections by name, summary, lead and keywords;
`ArrowFillButton`, the composer and the Overview's agent nodes use
rectilinear radii, with a reduced-motion aware arrow nudge.
- Verified by `scripts/ui-smoke.ts` (shortcut toggle and filter) and
  `scripts/routines-ui-smoke.ts` (vector rail icons); pull request run
  `45532423190` passed `verify` (UI smokes, screen renders uploaded as an
  artifact on pull requests) and packaging.
- Published from `b1f24b3` (publish run `45539360685`, packages of run
  `45532423190`): Windows 179,446,784 bytes, Mac 145,709,836 bytes,
  `irori-0.3.0-full.nupkg` 178,616,099 bytes, with `SHA256SUMS.txt`; the three
  downloaded anonymously match it. The live download page links the 0.3.0
  installers.
- Not covered: the screens with Japanese fonts installed (CI renders lack
  them, so Japanese copy shows as boxes there).

The `irori` command has what the window has, 2026-11-24 (**0.2.99**, with the
entry below; [ADR 075](decisions/075-the-irori-command-has-what-the-window-has.md),
[#382](https://github.com/DeL-TaiseiOzaki/irori/pull/382), published as
`v0.2.99-preview.1`):
the owner asked for every window action the irori agent could not reach.
`AgentSetup` gains `copy`, `stop`, `connection`, `strays`, `skills`,
`install python`, `move` across vaults, `workspace --rename/--delete/--group/--ungroup`,
`set --icon-image`, `hosts --add`, and vault-on-host names in `workspace` and
`remove`. Each calls what the window's action calls (`moveToVault`,
`copyEntry`, `RoutineService.stop`, `CloudService.edit`/`setAccess`/`strays`/
`adoptStray`/`removeStray`, `YourAiService.standardSkillState`/
`replaceStandardSkills`, `PythonRuntime.install`, `WorkspaceService.save`/
`remove`/`saveGroups`, `FileService.saveIcon`, `RemoteHosts.saveHost`/
`unregister`); deleting a workspace, removing a stray, renewing skills,
installing uv and adding a host wait for the person's 許可.
- Verified by `tests/irori-command.test.ts` and `tests/remote-hosts.test.ts`;
  pull request run `45418513073` passed `verify` (UI smokes) and packaging.
- Published from `8be5506` (publish run `45423824103`, packages of run
  `45418513073`): Windows 179,443,712 bytes, Mac 145,714,787 bytes,
  `irori-0.2.99-full.nupkg` 178,614,676 bytes, with `SHA256SUMS.txt`; the three
  downloaded anonymously match it. The live download page links the 0.2.99
  installers.
- Not covered: a real CLI agent using them; the move across vaults was run
  through `FileService.moveAcross` in the test, not through main's wrapper.

The irori agent makes vaults on SSH hosts, 2026-11-24 (**0.2.99**,
[ADR 074](decisions/074-the-irori-agent-makes-vaults-on-ssh-hosts.md),
published with the entry above): asked
for six vaults on an SSH host, the irori agent answered that only the window
could make a host's folder a vault. `irori clone`, `create` and `add` now take
`--host <host>` (`AgentSetup.onHost`): `add` goes through
`RemoteHosts.register`, and `create` and `clone` through the new vault host
operation `newVault` (`RemoteHosts.create`), which runs the host's own
`GitService.create`/`clone`, `FileService.register` and `firstCommit`. Folders
there are absolute or from the host's home, where new vaults go by default.
`irori hosts [<host> [<folder>]]` lists the hosts or a folder's folders there,
and `irori list` names the vaults on SSH hosts. The `new-vault` and
`add-vaults` skills mention `--host`; a folder made earlier gets them with
`irori skills --update` (ADR 075).
- Verified by `tests/remote-hosts.test.ts` (this machine standing in for the
  host: hosts and folders listed, a folder added and added again, a vault
  created on `main` with its first commit and refused a second time, a GitHub
  repository cloned through `insteadOf`, all three joining the workspace, a
  vault agent refused) and `tests/irori-command.test.ts` (the forms parsed).
- Not covered: a real SSH host, a real CLI agent using the forms, putting a
  vault on a host on GitHub from irori.

Connections stay connected, 2026-11-24 (**0.2.98**,
[ADR 073](decisions/073-connections-belong-to-the-vault.md),
[#380](https://github.com/DeL-TaiseiOzaki/irori/pull/380), published as
`v0.2.98-preview.1`): the owner saw
GitHub repositories turn 未接続 with no detail. irori disconnected a vault's
folders when it quit, when a tab or window closed and when a vault left a
workspace, and linked them only when a tab opened the workspace. The host now
links every vault's connections as it starts (`CloudService.connectAll`), and
closing a tab or window or editing a workspace disconnects nothing.
- Verified by `tests/local-folders.test.ts` and
  `tests/repository-connections.test.ts` (a restarted service links a folder and
  a clone again, waits for a missing folder, leaves an unchosen one); pull
  request run `45360916388` passed `verify` (UI smokes) and packaging.
- Published from `4b9ce6e` (publish run `45366028316`): Windows 179,434,496
  bytes, Mac 145,709,382 bytes, `irori-0.2.98-full.nupkg` 178,605,125 bytes,
  with `SHA256SUMS.txt`; the three downloaded anonymously match it. The live
  download page links the 0.2.98 installers.
- Not covered: by hand in a packaged app; vaults on an SSH host are still linked
  only when their workspace opens.

Vaults work at once, 2026-11-24 (**0.2.97**,
[#377](https://github.com/DeL-TaiseiOzaki/irori/pull/377), published as
`v0.2.97-preview.1`): the
owner asked whether irori mode can ask several vaults in parallel. `handOff`
refuses only a second hand-off to a vault already working, so different vaults
could already run at once, but `brainsCommandPreamble` said only "one task at a
time to a vault". It now adds that different vaults can work at once and that
calls for independent tasks run in parallel.
The irori mode page of the website says the same.
- Verified by `tests/vault-command.test.ts` (two hand-offs that each wait for
  the other's start, through the Pi protocol fixture) and `tests/prompts.test.ts`;
  pull request run `45348826221` passed `verify` and packaging.
- Published from `bce547f` (publish run `45350321941`): Windows 179,432,448
  bytes, Mac 145,709,188 bytes, `irori-0.2.97-full.nupkg` 178,603,262 bytes,
  with `SHA256SUMS.txt`. The live irori mode page, in Japanese and English,
  has the new sentence.
- Not covered: a real CLI agent choosing to run the calls in parallel.

A new vault chooses its layers, 2026-11-24 (**0.2.96**,
[ADR 072](decisions/072-a-new-vault-chooses-its-layers.md),
[#376](https://github.com/DeL-TaiseiOzaki/irori/pull/376), published as
`v0.2.96-preview.1`): the forms that make a vault (`RegisterSpace`, `RemoteFolderDialog`)
show the layer choice of the settings (`LayerChoice`) and no longer ask for a
category, which the owner called an empty form; a new vault carries none.
`register`, `registerRemote`, `createSpace` and the vault host's
`registerVault` take an optional category and the layers, applied only to a
declaration irori writes. `irori clone`, `create` and `add` take `--layers`.
- Published from `7182709` (publish run `45348355308`). Anonymous downloads
  matched `SHA256SUMS.txt`: Windows 179,433,472 bytes, Mac 145,710,511 bytes,
  `irori-0.2.96-full.nupkg` 178,603,299 bytes.
- Verified on Linux: `npm run build`, `npm run format:check`, `npm test` except
  the `ssh -G` test that fails on this shared host without the change.
- Not covered: the SSH host's form against a real host; macOS and Windows.

A vault's own files can be its Contents, 2026-11-24 (**0.2.95**,
[ADR 071](decisions/071-a-vaults-own-files-in-contents.md),
[#375](https://github.com/DeL-TaiseiOzaki/irori/pull/375), published as
`v0.2.95-preview.1`): asked which layer the files at the top of a Schema + Contents vault
belong to, the owner chose Contents, so that a repository of code is a vault as
it is. `ownLayer` in `src/domain/scopes.ts` gives the layer of a vault's own
files (Knowledge, else Contents, else Schema); `rootLayer: "contents"` in
`.irori/scope.json` chooses Contents in a vault with both layers, beside a named
knowledge folder. The cloud service serves the vault's root as one more editable
place (`own` in `src/cloud/service.ts`), so the explorer's operations and saves
work as in an editable connection; Git tracks these files (`boundary` blocks only
a contents folder). The settings' 層, `irori set --own` and the vault agent's
introduction follow.
- Published from `25528cf` (publish run `45346674563`). Anonymous downloads
  matched `SHA256SUMS.txt`: Windows 179,433,472 bytes, Mac 145,709,667 bytes,
  `irori-0.2.95-full.nupkg` 178,602,928 bytes.
- Verified on Linux: `npm run build`, `npm run format:check`, `npm test` except
  the `ssh -G` test that fails on this shared host without the change; the UI
  smokes in pull request CI. The pull request's `verify` job once ran into its
  20-minute limit in `test:website`, after every application check had passed,
  and passed when run again.
- Not covered: search in these files; a real CLI agent; macOS and Windows.

A vault chooses its layers, 2026-11-23 (**0.2.94**,
[ADR 070](decisions/070-a-vault-chooses-its-layers.md),
[#373](https://github.com/DeL-TaiseiOzaki/irori/pull/373), merged 2026-11-24): the owner asked for a vault of Schema and Contents alone, a
workspace for code beside a knowledge-base vault, and then for any vault to
choose its layers. `layers` in `.irori/scope.json` names the Knowledge and
Contents layers a vault has (`hasLayer` in `src/domain/layers.ts`); none
declared means both. Without Knowledge, `classify` puts the vault's own files
in Schema; a declared contents folder stays Contents while that layer is out.
The settings' 層, `irori set --layers`, `irori list`, the vault panel, the vault
beside, the home, the overview and the vault agent's introduction follow the
choice. Nothing on disk moves.
- Published as `v0.2.94-preview.1` from `9830e28` (publish run `45338254918`).
  Anonymous downloads matched `SHA256SUMS.txt`: Windows 179,431,424 bytes, Mac
  145,721,092 bytes, `irori-0.2.94-full.nupkg` 178,600,225 bytes.
- Verified on Linux: `npm run build`, `npm run format:check`, and `npm test`
  except the `ssh -G` test that fails on this shared host without the change.
  `scripts/vault-layers-ui-smoke.ts` is new and was not run here (no display);
  it passed with the other UI smokes in pull request CI run `45163225150`
  ([#373](https://github.com/DeL-TaiseiOzaki/irori/pull/373)).
- Not covered: the vault's root as a contents folder (code at the top level of a
  vault shows under Schema); creating or moving files in the Schema file view;
  a real CLI agent reading the changed introduction.

The latest 3 runs in a routine's history, 2026-11-24 (**0.2.93**,
[#372](https://github.com/DeL-TaiseiOzaki/irori/pull/372), published as `v0.2.93-preview.1`): the owner
asked for only the latest 3 runs in an opened routine's 成功/失敗 history.
`RoutinesView` lists `history.slice(0, 3)`; the host still keeps the last 20
records (ADR 016), so no record is deleted.
- Verified locally by `tsc --noEmit`, `vite build` and `build-host`; the UI
  smoke could not run on the authoring host (no display). Pull request run
  `45335572687` passed `verify` (full `npm test` and `test:ui`, including
  `routines-ui-smoke.ts` running Collect four times and seeing 3 runs listed)
  and Linux, macOS and Windows packaging.
- Published from `f570736` (publish run `45336799913`). The release lists
  Windows 179,425,792 bytes, Mac 145,737,051 bytes and `irori-0.2.93-full.nupkg`
  178,595,228 bytes with `SHA256SUMS.txt`; the live page links
  v0.2.93-preview.1. Downloads were not checked against the checksums.

The session board at the right, 2026-11-22 (**0.2.92**,
[#370](https://github.com/DeL-TaiseiOzaki/irori/pull/370), published as `v0.2.92-preview.1`;
ADR 069 amended): the
owner asked for the board right of the agents' columns rather than left of them.
`sessionPane` and its handle follow the columns in both docks, the board's rule
is on its left, and a card's panel opens leftwards. The window item already
turned it off; its place is now エージェントの列の右.
- Published from `60a1f41` (pull request run `45005372583`, publish run
  `45006839092`). Anonymous downloads matched `SHA256SUMS.txt`: Windows
  179,426,816 bytes, Mac 145,738,115 bytes, `irori-0.2.92-full.nupkg`
  178,596,501 bytes; the live page links v0.2.92-preview.1.

Security hardening, retired/broken cleanup, and core simplification, 2026-11-21
(**0.2.91**, [#369](https://github.com/DeL-TaiseiOzaki/irori/pull/369), published as `v0.2.91-preview.1`): audited the codebase for security gaps,
hollowed-out or broken paths, UI/CSS regressions, and duplicated core helpers.
- Security hardening (`tests/security-hardening.test.ts`): expanded Git and CLI
  config approvals (including Codex, Antigravity, OpenCode tools, symlink
  targets, `protocol.ext.allow`, `config.worktree`, and continuations); added
  `src/host/path-guard.ts`; hardened `SchemaHookRunner`, `AgentSetup`,
  `ssh-config` wildcard matching, SSH wire/socket bounds and shutdown checks,
  dropped-folder depth limits, `DeviceSettings` map bounds, and Office viewer
  DOM/style sanitization.
- Cleanup and fixes: removed retired Google Drive migration/leftover recovery
  paths (`CloudRecovery.tsx`, `src/cloud/leftovers.ts`; [ADR 023](decisions/023-retire-drive-sign-in.md)
  amended); fixed `PageProperties` custom property input (replacing
  `window.prompt`), `FindScope` visibility and hidden conditions, `AgentColumn`
  effect cleanup, `SchemaDialog` file open and remote locking, targeted new-note
  scope, CSS selector specificity regressions, and vault-host `$version` busy reporting (`host.running || host.waiting`); aligned
  [ADR 050](decisions/050-vault-agents-and-their-sub-agents.md) and
  [ADR 058](decisions/058-every-schema-setting-reaches-every-cli.md) wording
  with current behavior.
- Simplification (`tests/simplify-core.test.ts`): consolidated `DeviceSettings`
  schemas in `src/domain/settings.ts` (preserving IPC map bounds), shared JSONL
  process streaming in `src/agents/json-lines.ts`, shared OpenCode config
  helpers in `src/agents/opencode-config.ts`, and unified `SerialQueue` /
  `local-json` usage across approvals and keystore.
- Verified on Linux (`npm run build`, `npm run format:check`, and `npm test`
  with two shared-host environment failures) and in pull request CI run
  `44914053081` (`verify` including full `npm test`, all 42 `test:ui` smokes,
  and website checks, plus Linux, macOS, and Windows packaging).
- Published from `1c74947` (main verify run `44917291079`, publish run
  `44917291262`; later superseded by `v0.2.92-preview.1`). Release assets:
  Windows 179,428,352 bytes, Mac 145,736,591 bytes, `irori-0.2.91-full.nupkg`
  178,597,414 bytes. Not tried on macOS or Windows devices.

Minimal session cards, 2026-11-21 (**0.2.90**,
[#366](https://github.com/DeL-TaiseiOzaki/irori/pull/366), published as `v0.2.90-preview.1`;
ADR 069 decision 4 revised): the
owner asked for cards with only the vault's icon, the request and the CLI, and
the rest on hover. `SessionCard.request` (a hand-off's task), `model`,
`startedAt`, `reply` and `ask` feed a panel drawn in a portal beside the board;
the live state keeps the whole request and no longer a one-line step. The run's
start is when this device saw it; a run read already going shows time since its
last change. The board's handle drags its width, as `session-board-ui-smoke.ts`
now checks.
- Published from `380ec0b` (pull request run `44860283089`, publish run
  `44861225023`). Anonymous downloads matched `SHA256SUMS.txt`: Windows
  179,424,256 bytes, Mac 145,740,029 bytes, `irori-0.2.90-full.nupkg`
  178,593,651 bytes; the live page links v0.2.90-preview.1.

Sub-sessions indented, 2026-11-21 (**0.2.89**,
[#365](https://github.com/DeL-TaiseiOzaki/irori/pull/365), published as `v0.2.89-preview.1`):
screenshots of 0.2.88 showed a
hand-off's and a sub-agent's cards in line with their parent's.
`.session-lane ul` outweighed `.session-subs`, so the nested list lost its
indent and rule; `.session-lane .session-subs` restores them, and
`session-board-ui-smoke.ts` checks the indent and the rule.
- Published from `79f0a94` (pull request run `44856319548`, publish run
  `44860670677`). Anonymous downloads matched `SHA256SUMS.txt`: Windows
  179,424,256 bytes, Mac 145,741,514 bytes, `irori-0.2.89-full.nupkg`
  178,593,194 bytes.

The session board, 2026-11-20 (**0.2.88**,
[#363](https://github.com/DeL-TaiseiOzaki/irori/pull/363), published as `v0.2.88-preview.1`;
[ADR 069](decisions/069-session-board.md)):
the owner asked for a kanban of sessions modelled on Orca, a column left of the
agents' columns with a small card per conversation however many run, and the
work of sub-agents and sub-sessions as cards framed in another colour.
- `src/domain/session-board.ts` folds each conversation's events into a card
  (its request, step, last reply, open requests, outcome) and puts it in Orca's
  lanes: 要対応, 実行中, 完了 (ended since last looked at), 開いている. Hand-offs
  nest under the irori agent's conversation by the new
  `ConversationSummary.handedBy`; a CLI's own sub-agent is recognised from its
  tool call (`Task`/`Agent`, Codex `subAgentActivity` or `spawnAgent`,
  Antigravity `invoke_subagent`, OpenCode `task`, Pi's `subagent`, Hermes Agent
  `delegate_task`) and ends as each CLI reports it, or with its run. The
  Antigravity adapter now passes on the `subagent` step it used to drop.
- Real runs, 2026-11-20: Claude Code 2.1.316, Codex 0.166.0 and Antigravity CLI
  1.5.12 each started a sub-agent in the app, and its card worked and ended.
- `useSessionBoard` reads the workspace owners' lists when a run begins or ends
  and follows events between reads; `SessionBoard` is the first pane of the
  dock and of irori mode. Window item `sessions`, on by default. Sub-session
  frames use `--schema` (ADR 053's Identity role, amended).
- Verified on Linux under Xvfb: `npm run build`; `npm test` and `npm run test:ui`
  with the new `session-board-ui-smoke.ts` (Pi protocol fixtures) pass except
  `explorer-ui-smoke` (system trash), `ssh-config` and one `remote-hosts` test
  (SSH key permissions), which fail the same way on `main` on that machine.
  `your-ai` and `routines` smokes caught the board taking a share of a widened
  side; the board now keeps its pixel width. macOS and Windows not tried.
  Merged after 0.2.87 (#361), so it takes 0.2.88. After merging main, the whole
  `npm test` and `test:ui` ran again with the same three exceptions, and the
  pull request's CI run `44688971716` (verify, and packages for Linux, macOS and
  Windows) passed.
- `publish.yml` published
  [v0.2.88-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.88-preview.1)
  from `86483ea` (publish run `44690241636`: release, website and drift).
  Anonymous downloads matched `SHA256SUMS.txt`: Windows 179,422,720 bytes, Mac
  145,740,526 bytes and `irori-0.2.88-full.nupkg` 178,592,803 bytes; the live
  page links v0.2.88-preview.1.

Reading files in irori mode, 2026-11-20 (**0.2.87**,
[#361](https://github.com/DeL-TaiseiOzaki/irori/pull/361), published as `v0.2.87-preview.1`;
[ADR 068](decisions/068-reading-files-in-irori-mode.md)): the owner asked to read
files in irori mode while going on working there.
- `VaultFiles` is irori mode's third layout, **ファイル**: a vault's trees
  (`VaultSections`, shared with the vault beside) and the file read through
  `StagePreview`, whose `target` brings a line or hit into view once.
- `openPath` and the search's `onOpen` read a vault's file there while irori mode
  or the routines page is on show (`readInIrori`); `openInVault` keeps the old
  path for the vault, and **vault で編集** uses it. `TabPlace.overviewFile` keeps
  the file with the tab.
- Verified by `npm run build` and `npm test`. `overview-ui-smoke` and
  `your-ai-ui-smoke` were updated for the new behavior but could not run on the
  development machine (no display server; Electron lacks `libgbm`); the pull
  request's CI run `44665167189` ran them and the whole `test:ui`, and passed.
- `publish.yml` published
  [v0.2.87-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.87-preview.1)
  from `abd4b68` (the pull request's run `44665167189`, then publish run `44669965453`).
  Anonymous downloads matched `SHA256SUMS.txt`: Windows 179,417,088 bytes, Mac
  145,733,890 bytes and `irori-0.2.87-full.nupkg` 178,587,685 bytes; the live
  page links the 0.2.87 installers.

The Schema checked on real CLIs, 2026-11-19 (**0.2.86**,
[#359](https://github.com/DeL-TaiseiOzaki/irori/pull/359), published as `v0.2.86-preview.1`;
[ADR 058](decisions/058-every-schema-setting-reaches-every-cli.md) revised): the
owner asked to confirm that the shared and vault Schemas, skills and rules reach
each CLI agent, through irori's own launch paths, including knowledge folders'
AGENTS.md.
- `scripts/schema-reach-acceptance.ts` (`npm run test:schema-reach`) drives
  `AgentService` against the signed-in CLIs with canary tokens in every setting.
  On 0.2.85, Codex 0.166.0 and the Antigravity CLI 1.5.12 passed every check.
  Claude Code 2.1.316 found the knowledge folder's AGENTS.md only by searching,
  and treated it as material under the introduction's wording. irori also gave it
  the vault's AGENTS.md again with every request, with a false status line.
- Cause: 2.1.316's `InstructionsLoaded` names CLAUDE.md only and reaches no SDK
  callback, though `cc-plugin-agents-md` loads AGENTS.md. `claudeLoadsAgents` in
  `src/agents/service.ts` now records, per working folder, whether the session's
  `init` lists that plugin. `init` follows `UserPromptSubmit`, so a request goes by
  the folder's previous session; before any, AGENTS.md is given without a status.
- `folderSchemaParts` names knowledge folders' AGENTS.md to every CLI, and
  `vaultIntro` says such a file is Schema.
- Verified by `npm run build`, `npm test` (`tests/schema-reach.test.ts`'s Claude
  Code stand-in now behaves as 2.1.316, and its case fails without the change)
  and `npm run test:schema-reach claude codex antigravity`: all twelve checks on
  each. OpenCode, Pi and Hermes Agent not installed or run; Linux only.
- `publish.yml` published
  [v0.2.86-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.86-preview.1)
  from `2a09abe` (the pull request's run `44538178645`, then publish run `44646393498`).
  Anonymous downloads matched `SHA256SUMS.txt`: Windows 179,418,112 bytes, Mac
  145,731,365 bytes and `irori-0.2.86-full.nupkg` 178,588,307 bytes.

A tab's right click, and one workspace in several tabs, 2026-11-19 (**0.2.85**,
[#354](https://github.com/DeL-TaiseiOzaki/irori/pull/354), published as `v0.2.85-preview.1`;
[ADR 067](decisions/067-tab-menu-and-duplicate-tabs.md)): the owner asked to open
the same workspace more than once in a window, with a browser's tab menu.
- The renderer knows a tab by a key (`WorkspaceTab` in
  `src/domain/workspace-tabs.ts`); `shownTab` is the key on show and `tabViews`
  keeps each tab's place. `openTab`, `closeTabs`, `onlyIn`, `insertTab` and
  `reorderTab` work on keys; `replaceTab` updates every tab of a workspace.
- `WorkspaceTabs` wraps each tab in a Base UI context menu: duplicate, move to a
  new window (`moveOut` without a point), close, close others, close to the right.
  `closeTabsOf` closes several tabs, asking once for what would stop; a workspace's
  agents stop only when no tab here or in another window shows it.
- A tab dropped from another window is always a new tab (ADR 064 D3 changed), and
  the host's `WindowTabs.onlyTab` counts tabs, not workspaces.
- `scripts/tab-menu-ui-smoke.ts` (added to `test:ui`) and
  `tests/workspace-tabs.test.ts` cover it. Linux under Xvfb only.
- `publish.yml` published
  [v0.2.85-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.85-preview.1)
  from `33997d5` (main's run `44511502958`, then publish run `44513052378`).
  Anonymous downloads matched `SHA256SUMS.txt`: Windows 179,418,624 bytes, Mac
  145,730,297 bytes and `irori-0.2.85-full.nupkg` 178,587,914 bytes.

Shared skills are every CLI's own skills, 2026-11-19 (**0.2.84**,
[#356](https://github.com/DeL-TaiseiOzaki/irori/pull/356), published as `v0.2.84-preview.1`;
[ADR 066](decisions/066-shared-skills-are-every-clis-own.md)): the
owner asked whether what the shared Schema sets reaches Codex and the other CLIs,
with no part left half delivered. Instructions and rules were words for every
CLI and every CLI ran the hooks, but the shared skills were skills of Claude Code
(links) and Pi (`--skill`) only; Codex, OpenCode and the Antigravity CLI heard
them listed.
- `src/agents/given-skills.ts` makes `given-skills/<conversation>/.agents/skills`
  in the data directory: links for Codex, copies for OpenCode and the
  Antigravity CLI, either of which could change the shared Schema through a link
  (OpenCode allows edits in skill folders; the Antigravity CLI's `accept-edits`
  mode edits workspace folders). Copies hold what a link inside a skill leads
  to. The place is per conversation, as OpenCode writes it into its system
  prompt. `AgentService.giveSharedSkills` leaves out every folder name in the
  vault's `.agents/skills` (`skillFolderNames`), and for OpenCode those in
  `.claude/skills` and `.opencode/skills`.
- Codex: `skills/extraRoots/set` right after `initialize`, before the thread; a
  refusal is a status line and the words stay. OpenCode: irori's plugin
  (`IroriSkillPaths`) appends the folder to `skills.paths` in its `config` hook,
  as `OPENCODE_CONFIG_CONTENT` would replace the person's paths. Antigravity
  CLI: the folder is one more `--add-dir`. Hermes Agent: listed, unchanged.
- `sharedSkillReach` in `src/domain/schema-reach.ts` says how each CLI takes
  them; HARNESSES and SKILLS give the sources (Codex rust-v0.170.0, OpenCode
  v1.19.6 and v1.18.30, the Antigravity customization discovery page).
- An independent review (fable-advisor) of the first version found the
  OpenCode write path through links, malformed vault skills not keeping their
  names, a per-run place, and links kept inside copies; all four are fixed.
  It also found the guide claiming the shared Schema reaches every vault agent,
  which a vault on an SSH host does not get (ADR 061); the guide now says so.
- Tests: `given-skills.test.ts` (links, copies with links followed, replacing a
  conversation's folder, skipped names, prune, the plugin keeping the person's
  paths) and a `schema-reach` stand-in test across the three CLIs (resume
  order, stable OpenCode place, copies, malformed and `.claude/skills` names).
  Each fix was checked to fail the test without it. No real CLI was run.
- `publish.yml` published
  [v0.2.84-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.84-preview.1)
  from `ae7b88a` (push run `44507574758`). Anonymous downloads matched
  `SHA256SUMS.txt`: Windows 179,420,672 bytes, Mac 145,737,622 bytes and
  `irori-0.2.84-full.nupkg` 178,589,449 bytes.

Vaults on SSH hosts boxed on the mapping, 2026-11-19 (**0.2.83**,
[#353](https://github.com/DeL-TaiseiOzaki/irori/pull/353), published as `v0.2.83-preview.1`;
[ADR 061](decisions/061-vaults-on-ssh-hosts.md) decision 1, amended): the owner
found a vault on an SSH host drawn on irori mode's map like one of this computer's
and asked for a rectangle that says it is on another machine, and for the view not
to be called 地図 but マッピング. `mapLayout` (`src/domain/overview.ts`) now puts
this computer's vaults first and each host's after them, and returns `hosts`, one
box per host with room for its name at the top, and `rowStep`. Rows, names and gaps
shrink together to fit the 1000 × 640 board; `OverviewMap` keeps a row at least
140 px tall and lets the map scroll instead. The box is `--raised` with a hairline
(ADR 053: a place takes no colour); a node in it is described by the host's name
(`aria-describedby`). The tab, the region (`vault マッピング` / `Vault mapping`) and
the vault settings' preview are renamed; the view's id stays `map`, so a tab saved
on the map comes back to it. `tests/overview.test.ts` covers the boxes;
`scripts/remote-hosts-ui-smoke.ts` checks the box around the host's vault in the real
window (`test-results/remote-hosts-mapping.png`).
- `publish.yml` published
  [v0.2.83-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.83-preview.1)
  from `00667d6` (push run `44502783090`). Anonymous downloads matched
  `SHA256SUMS.txt`: Windows 179,416,064 bytes, Mac 145,749,221 bytes and
  `irori-0.2.83-full.nupkg` 178,586,128 bytes.

The agent dock's columns kept per workspace, 2026-11-19 (**0.2.82**,
[#351](https://github.com/DeL-TaiseiOzaki/irori/pull/351), published as `v0.2.82-preview.1`;
[ADR 021](decisions/021-optional-hibachi-agent-and-agent-dock.md) D2, amended): the
owner reported that splitting the dock in one workspace or vault showed the same split
in every other workspace. `main.tsx` held the dock's `columns` as one window-wide
state; it now keeps a set per workspace id (`columnSets`), as irori mode's
`yourColumnSets` already did, and `setColumns` changes only the set of the workspace
on show. Column ids, drafts (per vault and column number), tab slots and the dock's
open state and width are unchanged. `scripts/dock-ui-smoke.ts` splits the dock in one
workspace, opens a second from the tab strip and returns; it fails before the change
with two columns in the second workspace.
- `publish.yml` published
  [v0.2.82-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.82-preview.1)
  from `0c994a6` (push run `44442647421`). Anonymous downloads matched
  `SHA256SUMS.txt`: Windows 179,416,576 bytes, Mac 145,738,111 bytes and
  `irori-0.2.82-full.nupkg` 178,585,457 bytes.

Keep working while an agent runs, 2026-11-18 (**0.2.81**,
[#349](https://github.com/DeL-TaiseiOzaki/irori/pull/349), published as `v0.2.81-preview.1`;
[ADR 020](decisions/020-parallel-conversations.md) D5 and
[ADR 042](decisions/042-waiting-folders-and-work-folders.md) D2 and D4 amended):
the owner found contents connections showing 未接続 that could be neither
reconnected nor removed, and asked for a full review of what a run holds back.
- The pictured GitHub connections (フォルダ未選択) had every action greyed out:
  the connection sheet disabled all of them while any run held the vault. The
  host already let connecting go on during runs; the sheet and the automatic
  relinking of a waiting folder (`mayLink`) did not.
- Any run in any vault held every Git operation in every vault (`canMutate`
  checked `agents.anyBusy`). It now takes the vault and whether the operation
  changes its files: stage, commit, push, fetch and publish go on; pull, merge,
  conflict resolution and submodule checkout wait for runs in that vault only.
  Routines still hold every Git operation, for their change record.
- Also during runs now: adding, creating or cloning a vault; its name, look and
  layer names (`irori set` too); restoring a deleted note; a vault's and the
  irori agent's Schema; the vault home's new note and today's note; the
  ontology and materials views; reconnecting, cloning and rebinding connections
  and changing ones not linked (`irori connect` too). Still waiting: moves,
  renames and deletions, layer folders, vault removal, index rewrites, and
  taking out or changing the access of a linked folder (`CloudService.isLinked`).
- A GitHub connection whose folder this device lost kept irori's old link at
  `contents/<name>`, which refused every new folder; **取得** found that out
  after cloning. A link that leads nowhere now gives way (`makeWay`), one to a
  folder is named in the refusal, 取得 checks before cloning, and the sheet
  shows a note while a clone runs.
- `publish.yml` published
  [v0.2.81-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.81-preview.1)
  from `8dcee2e` (push run `44438407573`). Anonymous downloads matched
  `SHA256SUMS.txt`: Windows 179,418,624 bytes, Mac 145,740,403 bytes and
  `irori-0.2.81-full.nupkg` 178,587,315 bytes.

CI's intermittent failures traced, 2026-11-17 (**0.2.80**,
[#344](https://github.com/DeL-TaiseiOzaki/irori/pull/344), published as `v0.2.80-preview.1`): the owner asked why CI
failed now and then. Of 14 failed runs since Nov 6, two were the change's own,
two a GitHub download outage, and ten intermittent; four of those were races
already fixed (7bb425e, f50ade7). The rest:
- **Find in a PDF** (`find-in-file-ui-smoke.ts:163`, 2 runs): a race in the app.
  `PdfView` draws a page only in view, and `FindScope`'s refresh search, which does
  not scroll, could overtake the typed search or follow one that found nothing
  while the PDF loaded, so the occurrence on page 2 was counted but never shown.
  `FindTurns` (`src/domain/find.ts`) hands an overtaken search's scroll on, and the
  search a PDF makes once it has loaded starts as a new one (`changed(true)`); an
  edit's search still stays where the person is. The smoke now types while the PDF
  loads; it failed 3 of 3 before the change.
- **Vault host place** (`remote-hosts-ui-smoke.ts`, local): an ending vault host
  removed `host.sock` and `host.pid` after its slow close, which by then could be
  those of a host that had taken its place. The socket goes with `server.close()`;
  the pid file goes only while it names this host (`src/remote/host-place.ts`,
  `tests/vault-host-place.test.ts`).
- Test races: `markdown-ui-smoke.ts` read a saved setting once before the save
  ended, `explorer-ui-smoke.ts` read a pasted file before its bytes,
  `shared-schema-ui-smoke.ts` opened the start screen's settings while the
  workspace opened, and `tests/git-host-load.test.ts` counted between a child's
  two files. Each now waits for what it reads.
- `publish.yml` published
  [v0.2.80-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.80-preview.1)
  from `10406b8` (push run `44256724659`). Anonymous downloads matched
  `SHA256SUMS.txt`: Windows 179,411,968 bytes, Mac 145,743,050 bytes and
  `irori-0.2.80-full.nupkg` 178,581,086 bytes.

A vault on an SSH host has its own agent and terminal, 2026-11-17 (**0.2.79**,
[#345](https://github.com/DeL-TaiseiOzaki/irori/pull/345), published as
`v0.2.79-preview.1`;
[ADR 061](decisions/061-vaults-on-ssh-hosts.md) decision 8 amended,
[SSH-HOSTS](SSH-HOSTS.md)): with a vault on a host connected, the owner found
its vault agent column and the terminal dimmed and unusable.
- The window's operations on a vault's agent and its conversations
  (`forwardedAgent` in `src/remote/protocol.ts`) go to the vault host under
  their own names and argument checks; the vault host answers them with its
  `AgentService`, so the run is on the host on the CLI there and the
  conversation is kept in its data. The irori agent's workspace argument is not
  sent (`hostArity`): a protocol line is JSON, where an argument left out in
  the middle arrives as null, which the first UI smoke run caught.
- `RemoteHosts.relay` sends the host's events of its vaults' runs to the
  windows, notes which host keeps each conversation and asks each request, and
  keeps the runs in progress: while one is, a cut connection is retried
  without asking, and one the host no longer has once it answers with nothing
  running is ended in the window (`lost`). `main.ts` routes operations that
  name a conversation by it, and `respond` to the host that asked.
- An attached file is sent first (`attach`) and kept on the host under the id
  it was staged with (`AttachmentStore.keep`).
- The terminal is `ssh -t` started here (`TerminalService`'s `far`,
  `sshTerminalArgs`): the vault's folder goes as base64 inside the POSIX
  script, and the host's login shell starts there.
- Verified on Linux: `tests/remote-hosts.test.ts` (a conversation created,
  run, queued, copied, rewound, stopped, renamed and deleted on a stand-in host;
  an attachment; a permission answered here; a run lost by a killed vault host;
  the terminal's command under `sh`, `bash` and `dash`) and
  `scripts/remote-hosts-ui-smoke.ts` (an instruction from the column made a
  file there; a command typed in the terminal ran in the vault's folder there).
  Not run: a real host with a real CLI, Windows and macOS clients, fish and zsh.
- `publish.yml` published
  [v0.2.79-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.79-preview.1)
  from `6d1d81e` with the pull request's CI run `44047685325`. Anonymous
  downloads matched `SHA256SUMS.txt`: Windows 179,412,992 bytes, Mac
  145,742,749 bytes and `irori-0.2.79-full.nupkg` 178,583,109 bytes.

What ssh asks is answered in the window, 2026-11-16 (**0.2.78**,
[#340](https://github.com/DeL-TaiseiOzaki/irori/pull/340), published as
`v0.2.78-preview.1`;
[ADR 061](decisions/061-vaults-on-ssh-hosts.md) decision 3 amended, [SSH-HOSTS](SSH-HOSTS.md#what-ssh-asks)):
the owner asked that a verification code and a password be typed in irori's
window, as VS Code's Remote-SSH lets them.
- `SshAskpass` (`src/host/ssh-askpass.ts`) starts `ssh` without `BatchMode` and
  with `SSH_ASKPASS` naming a program of irori's, which hands each question to
  the main process through a socket in a folder of its own (a named pipe on
  Windows) and prints the answer. `RemoteHost.asking` carries the question to
  one window; `answerRemoteHost` takes the answer, which is kept nowhere.
- The dialog `SshQuestions` shows ssh's words: words to type unseen, a host's
  key to continue with or not, a notice. A wrong answer asked again says so,
  and the dialog stays from one question to the next.
- No answer ends the login, since `ssh` would ask again (`LoginCancelled`).
  After a login that asked and failed, nothing asks by itself until the person
  connects; a retry on a timer asks nothing.
- A connection is one login. The starter takes what is missing from the same
  login (`IRORI-NEEDS`, then `archive|binary|bundle <bytes>` and `go`), and
  `attach` makes a vault host of another version give way (`$version`,
  `IRORI-REPLACING`, `IRORI-BUSY`). Before, a first connection was four logins.
- Windows: `irori-askpass.exe` from `native/askpass/Askpass.cs`, built by
  `scripts/build-host.mjs` with the C# compiler of .NET Framework 4 and shipped
  outside the archive. A script would be run by cmd.exe with the host's words;
  Remote-SSH and the sources of OpenSSH and Win32-OpenSSH were read first.
- Verified on Linux with the system's `ssh` (OpenSSH 9.6): against a real
  `sshd` with PAM that asks for a password and a time-based code, driven
  through the window by hand-written Playwright (host key, a wrong password,
  the password, the code, connected, one connection seen by `sshd`); a key with
  a passphrase and a jump host where each hop asks, from the command line;
  `tests/remote-hosts.test.ts` and `tests/ssh-askpass.test.ts` against
  `tests/fixtures/ssh-server.ts`; `scripts/remote-hosts-ui-smoke.ts` with a
  stand-in `ssh` that asks as ssh does.
- Not verified by hand: Windows and macOS. `scripts/package-smoke.ts` runs the
  packaged app against the stand-in server on each system CI packages for.
  The Windows program was compiled here with Mono's C# 5 compiler and run under
  Mono against the same protocol; that is not Windows.
- CI's packaged-app smoke passed on all three (run `43966425848`): the host's
  key, the password and the code were answered in the window on Windows with
  OpenSSH_for_Windows_9.5p2 and `irori-askpass.exe`, on macOS with its own
  `ssh`, and on Linux. The first Windows run failed with `CreateProcessW failed
  error:2`: `ssh.exe` did not start the program from the folder named in
  Japanese that the smoke keeps the application in. `SSH_ASKPASS` is since the
  program's name alone, found on the search path. On macOS the question showed
  at once; its `ssh` words the fingerprint line with a colon, which the smoke
  now takes.
- `publish.yml` published
  [v0.2.78-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.78-preview.1)
  from `eb8e8ed` with the pull request's CI run `43966425848`. Anonymous
  downloads matched `SHA256SUMS.txt`: Windows 179,410,432 bytes, Mac
  145,725,849 bytes and `irori-0.2.78-full.nupkg` 178,579,919 bytes. The pull
  request was renumbered once while open: 0.2.77 went to #339.

Workspace tabs reordered by dragging, 2026-11-16 (**0.2.77**,
[#339](https://github.com/DeL-TaiseiOzaki/irori/pull/339), published as
`v0.2.77-preview.1`; [ADR 065](decisions/065-tabs-reordered-by-dragging.md)): the owner asked that a tab
dragged along its strip change the order.
- `WorkspaceTabs` measures the other tabs when a drag begins; along the strip it
  shows a mark (`.workspace-tab-slot`) in the gap the tab would take and, let go
  there, calls `onReorder`; the app moves it with `reorderTab`. Out of the strip
  the drag still moves the tab to another window (ADR 063, 064).
- The ghost hangs under the pointer along the strip so the mark stays seen.
- `scripts/windows-ui-smoke.ts` reorders two tabs with the mouse and lets one go
  where it stands; `tests/workspace-tabs.test.ts` covers `reorderTab`. Linux
  under Xvfb only.
- `publish.yml` published
  [v0.2.77-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.77-preview.1)
  from `6836b1f` (push run `43964312005`). Anonymous downloads matched
  `SHA256SUMS.txt`: Windows 179,404,288 bytes, Mac 145,697,641 bytes and
  `irori-0.2.77-full.nupkg` 178,572,072 bytes.

A workspace tab let go on another window's tabs joins them, 2026-11-16 (**0.2.76**,
[#337](https://github.com/DeL-TaiseiOzaki/irori/pull/337), published as
`v0.2.76-preview.1`; [ADR 064](decisions/064-tab-joins-another-window.md)): the owner asked that a tab
dragged out could go back, onto another window's tabs.
- `moveTab` now looks for the window whose title bar is at the drop point
  (`stripUnder`, with the windows in the order they were last focused) and hands
  it the tab with a `tabArrives` event; `movedTab` gives the point across it, and
  the window puts the tab there (`insertTab`, `stripIndexAt`) and shows it as a
  click would.
- While a tab is out of its strip, `WorkspaceTabs` sends `dragTab` once a frame;
  the host sends `tabOver` to the window under it, which shows the name outlined
  where the tab would go, and clears it when the tab leaves or is let go.
- A window's only tab can be dragged; it only joins another window's tabs, after
  its note is saved, and the host then closes the emptied window
  (`WindowTabs.onlyTab`). Changes ADR 063 D2.
- `scripts/windows-ui-smoke.ts` joins a window's only tab to another window and
  drops a tab on the title bar of a window at its start screen;
  `tests/window-frame.test.ts` and `tests/workspace-tabs.test.ts` cover
  `stripUnder`, `insertTab`, `onlyTab` and `dragTab`'s arguments. Linux under
  Xvfb only.
- `publish.yml` published
  [v0.2.76-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.76-preview.1)
  from `66fd122` (push run `43953151069`). Anonymous downloads matched
  `SHA256SUMS.txt`: Windows 179,399,168 bytes, Mac 145,691,978 bytes and
  `irori-0.2.76-full.nupkg` 178,568,897 bytes.

SSH hosts from the person's ssh configuration, 2026-11-16 (**0.2.75**,
[#333](https://github.com/DeL-TaiseiOzaki/irori/pull/333), published as
`v0.2.75-preview.1`;
[ADR 061](decisions/061-vaults-on-ssh-hosts.md) decision 3 amended, [SSH-HOSTS](SSH-HOSTS.md)):
the owner expects what VS Code's Remote-SSH gives, a host written in
`~/.ssh/config` chosen and not typed again.
- `src/host/ssh-config.ts` reads `~/.ssh/config`, what it includes and the
  system's file. `HostAPI.sshConfigHosts` gives the window each name on a `Host`
  line with the address, user and port `ssh` would obtain for it. Nothing is
  written there. A host added from it has the name as its destination, so `ssh`
  applies the configuration at each connection.
- The reading follows `ssh`, checked with `ssh -G` on OpenSSH 9.6: the first
  value wins, a pattern's block gives its values to the hosts it matches, and a
  file included inside a block is read for that block's hosts alone. A `Match`
  other than `Match all` is left to `ssh`: the hosts it names are not listed,
  and what it sets is shown for no host.
- Remote-SSH was read first, from its Marketplace package (pre-release 0.129)
  and its documents. It reads the same two files, lists the non-pattern words
  of `Host` lines and the `host` values of `Match` lines, follows includes at
  the top level and under a block with `*`, writes a `Host` block when a host
  is added, and answers ssh's prompts in its window through `SSH_ASKPASS`.
- The window (`ConfigHosts` in `src/app/RemoteHosts.tsx`): **ssh の設定にあるホスト**
  in **設定 › SSH ホスト** (**追加**) and where a vault is added (**フォルダを選ぶ**
  adds the host, connects and opens the folder dialog). More than eight hosts
  get a filter, and fifty rows show at a time. The form for any other host is
  **接続先を入力して追加**.
- Verified on Linux: `tests/ssh-config.test.ts` (13 tests; one compares eight
  hosts of a configuration with includes and patterns against `ssh -G` and is
  skipped where no `ssh` answers it, one reads 6,000 hosts) and
  `scripts/remote-hosts-ui-smoke.ts` with a 61-host configuration in a real
  Electron under Xvfb.
- Also in 0.2.75, found through this pull request's CI: `AgentService.codex`
  let a stopped Codex end the turn of the Codex started in its place. `killTree`
  waits for the process's `exit`, the `close` handler came later and called
  whatever `run.finish` then was, so the new turn's. It showed as
  `tests/schema-reach.test.ts` failing now and then (`1 !== 2`). The handler now
  returns when its process is no longer the run's, and the test holds the
  stopped process's pipes open so that the order is always the bad one. The
  same path for a next turn (`runCli`) was read, not reproduced.
- Not verified: a Windows client (`%ProgramData%\ssh\ssh_config`, an `Include`
  with backslashes), macOS, and a real host chosen from a real configuration.
  A file with a UTF-8 byte-order mark is listed here, but OpenSSH 9.6 on Linux
  refuses it, so its hosts would fail to connect with ssh's own message.
- `publish.yml` published
  [v0.2.75-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.75-preview.1)
  from `7eea894` with the pull request's CI run `43831403986`. Anonymous
  downloads matched `SHA256SUMS.txt`: Windows 179,400,192 bytes, Mac
  145,697,978 bytes and `irori-0.2.75-full.nupkg` 178,568,772 bytes. The pull
  request was renumbered twice while open: 0.2.73 went to #332 and 0.2.74 to
  #331.

A workspace tab dragged out opens in a new window, 2026-11-16 (**0.2.74**,
[#331](https://github.com/DeL-TaiseiOzaki/irori/pull/331), published as
`v0.2.74-preview.1`; [ADR 063](decisions/063-tab-out-to-a-new-window.md)): the owner asked that, with
several workspaces open, dragging one tab out makes it a window of its own.
- `WorkspaceTabs` follows a held tab with the pointer; let go more than 24 px
  below the strip or off the window, it calls `moveOut`. Only with two tabs or
  more; nothing happens within the strip.
- The host's `moveTab` opens a window at the drop point (`droppedWindowBounds`)
  and resolves once that window's `windowTabs` includes the workspace; the new
  window takes it with `movedTab`, with its level, Overview view and vaults
  (`TabPlace`). The window it left shows its next tab at once and drops the
  moving tab only then, so nothing stops; a terminal of the tab on show closes
  after the person agrees.
- `scripts/windows-ui-smoke.ts` drags a tab out with the mouse;
  `tests/window-frame.test.ts` and `tests/workspace-tabs.test.ts` check the
  placement and the validated arguments. Linux under Xvfb only.
- `publish.yml` published
  [v0.2.74-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.74-preview.1)
  from `7473283` with the pull request's CI run `43829554251`. Anonymous
  downloads matched `SHA256SUMS.txt`: Windows 179,394,560 bytes, Mac
  145,683,711 bytes and `irori-0.2.74-full.nupkg` 178,564,418 bytes.

Signing in to GitHub from irori, 2026-11-16 (**0.2.73**,
[#332](https://github.com/DeL-TaiseiOzaki/irori/pull/332), published as
`v0.2.73-preview.1`; [ADR 062](decisions/062-signing-in-to-github-from-irori.md)):
the owner could not sign in from **設定 → アカウント**, which named
`gh auth login` and offered only **再確認**, and asked that the GitHub name and
email be set in irori and connect by themselves.
- `GitHubCli.signIn` runs `gh auth login --web --hostname github.com`, reads the
  one-time code and GitHub's page from gh's stderr, and settles when gh exits;
  `status()` tells missing, signed out and signed in; `profile()` gives the
  account's name and its public or noreply email. gh keeps the token.
- `GitHubSignInService` (`src/host/github-sign-in.ts`) holds one waiting sign-in
  (start, open, finish, cancel) and fills in `user.name`/`user.email` that
  `git config --global` lacks; `GitAuthorStore` (`src/git/author.ts`) reads and
  writes them. Seven HostAPI methods: `githubStatus`, `startGitHubSignIn`,
  `openGitHubSignIn`, `finishGitHubSignIn`, `cancelGitHubSignIn`, `gitAuthor`,
  `saveGitAuthor`.
- `GitHubSignIn` (`src/app/GitHubSignIn.tsx`) replaces the signed-out error in
  the account section, the restore sheet and the publish sheet's account
  picker. The account section adds **Git の作成者**.
- Verified on Linux with a stand-in gh (`tests/github-sign-in.test.ts`,
  `scripts/account-ui-smoke.ts`). A real `gh auth login --web` against
  github.com, and Windows and macOS, were not run.
- `publish.yml` published
  [v0.2.73-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.73-preview.1)
  from `7b9c84a` with the pull request's CI run `43825139086`. Anonymous
  downloads matched `SHA256SUMS.txt`: Windows 179,394,560 bytes, Mac
  145,667,735 bytes and `irori-0.2.73-full.nupkg` 178,563,297 bytes.

irori-templete out of shipped code, 2026-11-16 (**0.2.72**,
[#329](https://github.com/DeL-TaiseiOzaki/irori/pull/329), published as
`v0.2.72-preview.1`): irori-templete
[#20](https://github.com/DeL-TaiseiOzaki/irori-templete/pull/20) (its ADR 010)
stopped restating the folder index rule and cites ADR 028, while comments in
`src/` still said the template states it. The owner asked that a change to the
template never need an irori release.
- Four comments in `src/` (`folder-index.ts`, `files.ts`, `note-links.ts`,
  `PageProperties.tsx`) cite irori's own decisions or say nothing of the
  template; no shipped file names irori-templete. irori behaves as in 0.2.71.
- `AGENTS.md`: what ships does not name irori-templete or restate its rules;
  how irori relates to the template is written in `docs/` only.
- ADR 028's consequence now says the rule is irori's and that the template's
  agents run `irori index` instead of writing indexes (docs only).
- irori-templete [#21](https://github.com/DeL-TaiseiOzaki/irori-templete/pull/21)
  (its ADR 011) adds a `review` skill; nothing in irori changes for it.
- `publish.yml` published
  [v0.2.72-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.72-preview.1)
  from `8f717aa` with the pull request's CI run `43734132905`. Anonymous
  downloads matched `SHA256SUMS.txt`: Windows 179,387,392 bytes, Mac
  145,636,980 bytes and `irori-0.2.72-full.nupkg` 178,557,997 bytes.

`irori call` in the irori agent's design note, 2026-11-15 (docs and tests only;
nothing ships): two sentences of [YOUR-AI](YOUR-AI.md) still spoke as before
ADR 050 and 0.2.70.
- The name `irori call` takes is a vault's vault agent name, not a sub-agent
  name; irori writes no `vault-*` sub-agent since 0.2.34.
- `callRefused` has two cases, and the note named one: a vault agent's
  `irori call`, and an irori agent's request that hands no vault.
- `tests/irori-command.test.ts` holds both refusals as `AgentSetup.run` gives
  them; `tests/vault-command.test.ts` names the vault agent name in its title.

Schema's Rules and Hooks without explanatory notes, 2026-11-15 (**0.2.71**,
[#325](https://github.com/DeL-TaiseiOzaki/irori/pull/325), published as
`v0.2.71-preview.1`): the owner found the Schema section's notes under Rules
and Hooks unneeded.
- `SchemaList` no longer shows the rules' and hooks' reach notes (ADR 058) or
  the hooks' note on other settings that run code; `hookReachNote` and its
  `schema-reach` import are gone. The reach table still drives the runs and
  the skill reach view. The instructions' limit note stays.
- The guide's `schema.md` (en, ja) no longer says the settings show each
  CLI's reach; its own explanation stays.
- `publish.yml` published
  [v0.2.71-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.71-preview.1)
  from `aadb321` with the pull request's CI run `43674971369`. Anonymous
  downloads, checked on 2026-11-17 when this was recorded, matched
  `SHA256SUMS.txt`: Windows 179,390,464 bytes, Mac 145,639,018 bytes and
  `irori-0.2.71-full.nupkg` 178,558,925 bytes.

Words that match what irori does, 2026-11-15 (**0.2.70**,
[#326](https://github.com/DeL-TaiseiOzaki/irori/pull/326), published as
`v0.2.70-preview.1`): found while the guide was brought up to date (#324).
- `prompts/irori-command.ts`: the `irori call` help and `callRefused(false)`
  still said hand-offs work only on Pi, Hermes Agent and the Antigravity CLI
  (ADR 033 D4, replaced by ADR 050 in 0.2.34). The help now says every CLI; the
  refusal, reached only when an irori agent's request hands no vault, says the
  handed vaults are the workspace's and what to do instead.
- `prompts/irori-agent-skills.ts`: `write-routine` hands a vault's routine to
  that vault's agent with `irori call`, not to its sub-agent. Skills already
  written into a folder are not rewritten (`flag: 'wx'`).
- `src/app/Settings.tsx`: the shared Schema's description names rules and hooks
  (ADR 048) and that its hooks run beside a folder's own.
- `tests/prompts.test.ts` checks the help and the refusal; it fails on 0.2.69.

The guide and landing page brought up to date, 2026-11-15
([#324](https://github.com/DeL-TaiseiOzaki/irori/pull/324), website only): the
owner asked that features missing from the landing page and the guide be added.
The guide was written at 0.1.61; an audit of every release note from 0.1.62 to
0.2.69 against it found about 55 user-visible features it never described and a
dozen sentences that had become wrong.
- New page `ssh-hosts` (vaults on SSH hosts); the other guide pages gained
  what was missing, in ja and en with the same sections. Labels were checked
  against the `t()` strings in `src/`.
- The landing page names SSH hosts where a vault is added, beside the irori
  agent, and under "Which computers?".
- `npm run build:website` and `npm run test:website` pass (44 articles, 288
  links). `website.yml` was dispatched by hand after the merge: a website-only
  change ships nothing, so `publish.yml` does not deploy it.

Unregistered data removable from any vault's connection sheet, 2026-11-14
(**0.2.69**, [#322](https://github.com/DeL-TaiseiOzaki/irori/pull/322), published
as `v0.2.69-preview.1`): the owner reported that a folder left unregistered in contents
(`contents/work/`) could not be removed: its **ゴミ箱に移動** was disabled.
`main.tsx` passed the connection sheet `running` for the active vault, while
the Overview opens the sheet for any vault, so a run elsewhere disabled every
change and removal there.
- The sheet's `running` is now its own vault's: a run or send there, or the
  irori agent's hold on it (`heldByYou`), as the host's `changeCloud` refuses
  with `agents.busy`.
- During such a run the sheet says why its controls wait, in a `role="status"`
  note above the registered connections.
- `overview-ui-smoke` opens Product's sheet from the Overview while Research
  runs and expects **ゴミ箱に移動** enabled (disabled on 0.2.68);
  `harness-ui-smoke` expects it disabled with the note during the vault's own
  run, and enabled after the run is stopped.

A vault can live on an SSH host, 2026-11-13 (**0.2.68**,
[#320](https://github.com/DeL-TaiseiOzaki/irori/pull/320), published as
`v0.2.68-preview.1`; [ADR 061](decisions/061-vaults-on-ssh-hosts.md), [SSH-HOSTS](SSH-HOSTS.md)):
the owner asked to talk with the second brain in one vault while code runs on
another machine, with the vault there in the same workspace and only the irori
agent crossing vaults. First step: such a vault is shown and its agent is
handed work; nothing in the window changes it yet.
- `src/remote/` is irori's vault host: one file (`dist-host/vault-host.cjs`)
  with every package inside it, run on the host by a Node irori sends. `attach`
  joins an `ssh` login's pipes to the vault host of `~/.irori-host/data` and
  starts one when none answers; `serve` stays, on a socket only its user opens,
  keeps the last 2,000 events and the open questions for a device that attaches
  again, keeps a hand-off's report for a day until its device collects it, and
  ends after fifteen minutes with nothing running, no report waiting and no
  device.
- `RemoteLink` (`src/host/remote-link.ts`) is one `ssh` login in `BatchMode`: it
  installs what is missing (the vault host, and Node v24.21.0 from nodejs.org,
  pinned by size and SHA-256 in `remote-payload.ts`) and replaces a vault host
  of another version once nothing runs on it. `RemoteHosts`
  (`src/host/remote-hosts.ts`) keeps the hosts and their vaults in
  `remote-hosts.json`, connects on demand and refuses a vault whose id is
  already registered here or on another host.
- The main process lists those vaults in `spaces` with `Space.host` and answers
  an operation that names one by sending a read to its host
  (`src/host/vault-reads.ts`, shared with the vault host), answering here
  (drafts, removal, the lists that stay empty) or refusing in words.
- `AgentService.startHanded` starts a hand-off where its vault is. For a vault
  on a host the irori agent's `irori call` runs the vault agent there; steps,
  permission requests and questions show in the irori agent's conversation,
  stopping it stops the run there, and the report is collected across a
  reconnection. `irori ls`, `read`, `search` and `send` (`vault-reach.ts`) reach
  a handed vault on a host; `prompts/remote-vault.ts` says how.
- Configuration that runs without asking in a vault on a host, and a Git
  repository's programs there, are approved in a dialog on this device.
- The window (`src/app/RemoteHosts.tsx`): **設定 › SSH ホスト** adds, connects,
  edits and removes hosts, lists each host's vaults with **一覧から外す**, and
  **vault を追加** opens a dialog that walks the host's folders. `RegisterSpace`
  has an **SSH ホスト** source. A vault on a host shows its host, has no editing
  in the explorer, the Schema, the Git view or its settings, no terminal and no
  composer of its own, and says to ask the irori agent in irori mode.
- `npm run build`, `npm run format:check` and `npm test` pass on Linux.
  `tests/remote-hosts.test.ts` stands this machine in for a host; the same ran
  over a real `ssh` to another account with Node downloaded from nodejs.org
  (`IRORI_TEST_SSH`). `scripts/remote-hosts-ui-smoke.ts` adds a host and a vault
  in a real Electron under Xvfb with a stand-in `ssh`.
- `useCommandMenu` places the caret after a chosen command at once
  (`flushSync`) instead of on the next frame. The harness smoke failed on
  main's own run of 0.2.67 and on this change's with the same message: on a
  slow runner the deferred caret ran between the two steps of the smoke's next
  `fill`, which then added its text after the name instead of replacing it.
- Not tried: a Windows or macOS client, a real network between the machines, a
  real CLI with an account on the host. Not done: editing in a vault on a host,
  conversations with its own agent and its `irori` command, the shared Schema
  there, the terminal, connected folders, routines, SSH prompts in the window.

Relations picked and pages started from a type, 2026-11-13 (**0.2.67**,
[#318](https://github.com/DeL-TaiseiOzaki/irori/pull/318), published as
`v0.2.67-preview.1`; [ADR 015](decisions/015-page-properties.md) stage 2's relation picker and stage
3, on top of [ADR 060](decisions/060-the-ontology-is-the-declaration.md)): the
declaration is applied where a page is written, not only checked afterwards.
- `PageProperties` shows `relations` as rows of a name and a target instead of a
  read-only list. The name is a select of `relationsFrom(declaration, type)`;
  the target an input with the pages of the types that relation points at
  (`HostAPI.ontologyPages`, from `BundleService.pages`, read on first use), or a
  URL field. `linkTo` writes the target relative to the page. A name the
  declaration lacks, or one this type may not state, stays and is marked.
- **ノートを作成** offers the vault's declared types and **種類なし**.
  `HostAPI.createNote` takes the type; `createTypedNote` writes
  `newPageText`: the type, the title from the file name, the person as the
  last change and the type's required keys, empty. An undeclared type is
  refused.
- `npm run build`, `npm run format:check` and `npm test` pass on Linux, with new
  cases in `tests/ontology.test.ts` and `tests/properties.test.ts`;
  `scripts/properties-ui-smoke.ts` picks a relation and starts a page from a
  type in a real Electron. Not seen on Windows or macOS.
- Not done: the pickers for `link` and `sources`, and **確認済みにする**.

The ontology is the declaration, 2026-11-13 (**0.2.66**,
[#316](https://github.com/DeL-TaiseiOzaki/irori/pull/316), published as
`v0.2.66-preview.1`; [ADR 060](decisions/060-the-ontology-is-the-declaration.md)): the owner asked
how irori handles the ontology and for the simplest mechanism, then corrected the
first answer: what is wanted is an ontology, not a knowledge graph. Until 0.2.65
the view called オントロジー drew a graph of the pages from generated CSV files,
and nothing in irori read the relations a knowledge base declares.
- The ontology is `.property/property.json`. A relation's `to` may now name the
  types it points at (`src/domain/properties.ts`); `page`, `url` and older
  declarations read as before.
- `checkOntology` (`src/domain/ontology.ts`) applies the declaration to the
  pages and returns eleven kinds of finding, counts per type and relation, and
  the names in use that are not declared. `BundleService` (`src/host/bundle.ts`,
  was `GraphIndexService`) walks the pages as before, remembers each page's facts
  by size and modification time, and now also keeps the keys a page carries.
- `OntologyPanel` draws the declared types and relations (React Flow, laid out
  top to bottom, with an arc for a relation from a type to itself) and lists
  types, relations, undeclared names and findings; a finding opens its page.
  The entry is **オントロジー** (was **グラフ**), and the prepared vault-agent
  request asks for a review of the declaration.
- Removed: the graph index module (`ontology/entities.csv`, `relations.csv`,
  its `index.md`), its freshness check, limits and repair; the declared CSV pair
  of `.irori/ontology.json`; the group and hierarchy filters and the entity
  list. `HostAPI.ontology` returns the report; `graphIndexStatus` and
  `updateGraphIndex` give way to `updateIndexes`. **索引を更新** and
  `irori index` write the folder indexes only (ADR 028), and say so for a vault
  that is not an OKF bundle. An `ontology/` folder left by an earlier irori is
  named in the view and otherwise untouched.
- `npm run build`, `npm run format:check` and `npm test` pass on Linux, with
  `tests/ontology.test.ts`, `tests/bundle.test.ts`, `tests/csv.test.ts` and
  `tests/bundle-host-load.test.ts` new or rewritten and the folder-index,
  root-layout, layer-name, move and command tests adapted.
  `scripts/ontology-ui-smoke.ts` passes in a real Electron under Xvfb. Not seen
  on Windows or macOS, and not tried against a real knowledge base.
- Not done: the relation picker and the new page that starts from a type
  (ADR 015 stages 2 and 3); a list, on a page, of the pages that name it in a
  relation.
Find in the file on show, 2026-11-13 (**0.2.65**,
[#315](https://github.com/DeL-TaiseiOzaki/irori/pull/315), published as
`v0.2.65-preview.1`): the owner asked for a keyword search inside each file on
the main stage.
- `src/app/FindBar.tsx` holds `FindScope`, the find bar above the focused
  column's `document-scroll`, and the `Finder` contract a view offers through
  `useFinder`: `find` returns the count and the occurrence to start from (the
  last one shown, else the cursor or the view), `show` marks one current and
  scrolls to it, `clear` takes the marks away and, in an editor, selects the
  current occurrence. Ctrl/⌘+F, F3 and Ctrl/⌘+G are taken in the capture phase
  while the file is on show and no `<dialog>` is open, so CodeMirror's search
  panel never opens; the terminal is left alone. The note's **…** menu offers it
  except for images.
- `src/domain/find.ts` folds case and full-width ASCII one code unit for one,
  so offsets carry over to what is drawn.
- Each view marks its own content: ProseMirror decorations from a plugin in the
  rich view (`renderedRanges` now takes a matcher), with code blocks marked by
  the CodeMirror field of `src/editor/find.ts`, which the source view uses too;
  React `<mark>`s in the CSV table and the spreadsheet, which search every row
  and every sheet and turn to the page and sheet of the one shown; the CSS
  Custom Highlight API over Word pages and slides (in their shadow roots) and
  over a PDF's text layers, whose items map back to `getTextContent` offsets of
  every page.
- `tests/find-in-file.test.ts` and `scripts/find-in-file-ui-smoke.ts` cover it.
  Not seen on Windows or macOS.

Full access asks nothing at the start, 2026-11-11 (**0.2.64**,
[#313](https://github.com/DeL-TaiseiOzaki/irori/pull/313), published as
`v0.2.64-preview.1`; [ADR 009](decisions/009-agent-access-and-extension-compatibility.md)):
the owner reported an unexplained permission window when a session started in
full access, and said full access had already allowed it. It was the
main-process dialog of `config-approval.ts` (0.2.54), which asked about
configuration that runs without asking whatever the run's access.
- `ConfigApprovals.allow` records what changed as allowed without asking and
  returns it; `check` and `allow` share one queue (`settle`). `AgentService`
  calls `allow` for a run in full access and `check` otherwise, and a full-access
  run's log names what it took (`configNames`: a label for what irori passes,
  paths for files).
- What a full-access run took counts as allowed for later runs in standard
  access, since it has already run here; a change asks again. The `/` command
  list therefore includes the folder's own settings after a full-access run too.
- Unchanged: questions, `AgentSetup`'s confirmation of `irori add`, `connect`,
  `work`, `remove` and `run`, `acceptMissingHooks` and Git's configuration
  approval.
- `tests/config-approval.test.ts` and `tests/schema-reach.test.ts` (OpenCode
  fixture in full access, then standard before and after a hook change) cover
  it. Not tried with real CLI accounts, on Windows or on macOS.

A window that shows the work, 2026-11-10 (**0.2.63**,
[#311](https://github.com/DeL-TaiseiOzaki/irori/pull/311), published as
`v0.2.63-preview.1`; [ADR 059](decisions/059-the-window-shows-the-work.md)): the owner
pointed to Antigravity's Knowledge Work layout and asked for its simplicity: no
settings on the basic interface, and everything that can be set, down to whether
a thing is shown, in the settings. Having seen the first version, the owner
asked for the model, the thinking level and the access back in the agent's
column, and for a more modern look.
- `src/domain/window-items.ts` names eight window items with their defaults:
  `access`, `model` and `skill` on; `personLines`, `columns`, `branch`,
  `terminal` and `version` off. `DeviceSettings.windowItems` keeps only what the
  person chose; the same schema serves the device record, the save request and
  the saved environment's preferences.
- `RunSettings` (was `ModelPicker`) is one button at the foot of the instruction
  box and a menu in three parts (モデル, 思考量, アクセス) built from Base UI's
  menu groups and radio items. `access` and `model` each take their part out;
  full access is said on the button whatever the items say. "Other…" opens the
  typed-name field after the menu has closed, and the menu stays mounted beside
  it, because unmounting it moved the focus off the field and committed it
  empty (found by `harness-ui-smoke`).
- `useWindowItems` is also read by `AgentColumn` for the skill, the person's
  lines, add a column and hide the page, by `StatusBar` (branch, terminal,
  version) and by `BrainHome` (terminal). An open terminal and a hidden page
  keep their control while the item is off. A skill and the person's lines are
  not sent while theirs is off.
- The agent's column is redrawn: the instruction box is a lifted card
  (`--composer`, `--composer-shadow`) ringed in the focus colour while written
  in, chips and pills are round (`--chip`, `--chip-2`), the send button is a
  circle that is an outline while disabled, an empty conversation says who the
  agent is, the Schema line is a pill, and alerts are rounded frames. `.menu`
  is translucent with a backdrop blur, with `.menu-label`, `.menu-text` and
  `.menu-note` for a menu in parts.
- `Settings` gains 表示 → 画面に出すもの (switches by area, すべて出す, 既定に戻す,
  表示中 n / 8 on the entry) and エージェント → 共通 → この端末の CLI, which
  replaces the conversation's 会話と接続 menu. The composer's 到達確認 is gone;
  the vault's home keeps it. The sheet is 720 px high.
- `window-items-ui-smoke` is new. Smokes about the optional controls turn every
  item on through `tests/fixtures/window-items.ts`, and those that choose a
  model, a level or an access use `tests/fixtures/run-settings.ts`.
  `harness-ui-smoke` reads the CLI's version from the settings and
  `skills-ui-smoke` checks reach from the home. Screens inspected under Xvfb in
  Japanese and English, hearth and light, with and without the vault agent; not
  seen on Windows or macOS.
- Open: the CLI is still a native select in the column's header, beside menus
  that are now drawn by irori. No default model is chosen in the settings. A
  note's actions and the vault panel's sections are not items.

Sheet tabs along the bottom, 2026-11-09 (**0.2.62**,
[#309](https://github.com/DeL-TaiseiOzaki/irori/pull/309), published as `v0.2.62-preview.1`):
the owner asked that a spreadsheet's sheet tabs always show along the bottom, as
in Excel. They sat above the grid. The grid's height was `calc(100vh - 260px)`,
and the viewer's zoom was applied to its scroll frame, so the stage scrolled a
little at 100 % and the grid ran past the window at 200 %.
- `FileViewer` marks its frame `file-viewer-<kind>`. For `sheet` the frame takes
  the stage's height, and `SheetView` lays out the counts and paging row, the grid
  (`flex: 1`, scrolling inside) and then the tab strip. The strip is one row that
  scrolls sideways when the sheets do not fit.
- Zoom scales the `<table>`, not `.sheet-scroll`, so the frame and the tabs stay
  put at any zoom. The scroll frame is keyed by sheet, so a chosen sheet starts
  at its first cell.
- `viewers-ui-smoke` checks after scrolling, zooming and switching sheets that
  the tabs lie below the grid and inside the stage, with no stage overflow.
  Before/after measurements under Xvfb at 1280×800 put the tabs at y 144–171
  (above the grid) and then 731–772 (directly below it), unchanged at 50 % and
  200 % and in a short window. Not seen on Windows or macOS.

Every Schema setting reaches every CLI, 2026-11-07 (**0.2.61**,
[#307](https://github.com/DeL-TaiseiOzaki/irori/pull/307), published as `v0.2.61-preview.1`;
[ADR 058](decisions/058-every-schema-setting-reaches-every-cli.md)): the owner
asked whether the shared Schema and each vault's Schema reach every CLI agent,
and found three faults fatal. A vault's rules reached Claude Code alone; hooks
ran on Claude Code alone; a session counted as having heard the shared Schema
before the CLI took the request.
- `src/domain/schema-reach.ts` holds what each CLI loads itself and the hook
  events irori runs for it. `AgentService.folderSchemaParts` builds the folder's
  rules, any AGENTS.md the CLI does not load, knowledge folders' AGENTS.md and
  skills into `prompts/folder-schema.ts`, said like the shared Schema (digest
  `schema`; Hermes gets `instructions` when AGENTS.md changed).
- Hooks:
  - `schema-hooks.ts` runs the shared and folder hooks with Claude Code's
    meaning. `run-hooks.ts` places the events.
  - `hook-bridge.ts` passes them on per CLI:
    - Pi: an extension with `-e`. OpenCode: a plugin.
    - Codex: thread `config.hooks` trusted by hash, checked with `hooks/list`
      before a turn, with one restart on another fingerprint.
    - Antigravity CLI: `.agents/hooks.json` in an `--add-dir` folder. A tool
      step before the handshake stops the run.
    - Hermes: PostToolUse after the call, with feedback in the next request.
  - Stop and feedback continuations are capped at 8. An event a CLI cannot run
    asks first.
- Heard digests are written in `rememberHeard` only after the run made progress.
  A compaction (all five signals) sets `compacted`: the next request is whole,
  and SessionStart hears `compact`. Hermes and Antigravity send everything whole
  every time.
- Codex gets `project_doc_max_bytes` 1 MiB, and an AGENTS.md missing from
  `instructionSources` goes as words. Claude Code 2.1.277+ gets
  `instructionFiles: claude-md-and-agents-md` beside a CLAUDE.md. Pi gets
  `--skill` per skill folder.
- The settings' Rules and Hooks notes come from the table. The skill reach view
  shows Pi `irori が渡す` and Hermes `irori が依頼の中で伝える`.
- An independent review found ten faults, all fixed in the same pull request:
  - A UserPromptSubmit block discarded the session; `NotSent` and `run.sending`
    now keep it.
  - SessionEnd had no limit after a stop.
  - Hook fields were dropped: `if`, `args`, `shell`, `async`, `asyncRewake`,
    `onFailure` and http `headers`.
  - Stop context and the cap reset were ignored.
  - Read errors were reported as removals (`…Unread` lines and per-file
    pointers now).
  - Claude Code's AGENTS.md was unchecked; it is now checked with
    `InstructionsLoaded`, with `UserPromptSubmit` as the backstop and
    `disableAllHooks` making it words.
  - The forwarder could fail open on timeout; it now has its own deadline
    within a 3600 s hook timeout.
  - OpenCode's plugin was unchecked; it now has a `Loaded` handshake.
  - Hooks a CLI cannot run asked every time; logging hooks are now only named,
    and answers are kept in `schema-hooks-without.json`.
  - A CLI command that moved session copied digests to the new session.
  - PermissionRequest, PostToolUseFailure, PostCompact and SubagentStart were
    added where the CLI shows them.
- Notification and PostCompact hooks no longer die with the run: it waits for
  them before it ends, unless stopped.
- Tests: `schema-reach` (stand-ins for all six CLIs) and `schema-hooks`
  (semantics, `if` rules, fields, SessionEnd budget, Codex hash vectors, the
  forwarder's fail-closed answers). Each review fix has a test case. No real
  CLI was run. Whether the Antigravity CLI reads hooks from an added folder
  is inferred from its docs. Not tried on Windows.
Settings shown one part at a time from framed groups, 2026-11-07 (**0.2.60**,
[#305](https://github.com/DeL-TaiseiOzaki/irori/pull/305), published as `v0.2.60-preview.1`;
[ADR 057](decisions/057-settings-by-part.md), superseding ADR 055 decisions 2
and 3): the owner found the settings hard to follow and asked that the side list
be designed first, with the irori agent and the vault agent apart.
- `Settings` (`src/app/Settings.tsx`): `parts` in `groups` (表示, エージェント,
  自動化, アカウントと更新); `SettingsSheet` draws each group as a framed list whose
  entries carry a `summary` (current value or role) and shows only the part
  chosen, remembered in `lastPart` for the window. Rows are `Choices` (tiles with
  a check, `detail`, `hint`, `tone`), `SwitchRow` (`role="switch"` with オン/オフ),
  `Row` with `OpenButton`, framed by `Group`. The notes part has `NotePreview`,
  which follows the root's `data-*` attributes and is sticky.
- A workspace passes `SettingsWorkspace` (id, the irori agent, its vaults,
  `onSchema(owner)`, `onIroriAgent`, `onCreateIroriAgent`, `onFolderChanged`);
  `SchemaDialog` takes `initialOwner`. The start screen passes none, and rows that
  need one say so.
- `useRuntime` keeps a runtime change under way across closing the sheet and
  shows uv's download. `AccountSection` takes `heading` and reads an error again
  when the language changes. Styles in `shell.css`; the error and its details in
  the settings are framed.
- The smokes choose a part through `navigation 設定の項目`; the vault agent and
  runtime switches are found by the `switch` role. README and guide paths name
  the entry (**設定 → エージェント → vault agent**), and the guide's settings
  page describes the groups. Verified on Linux/Xvfb in hearth, light and English
  and from the start screen; not yet seen on Windows or macOS.

Connected folders deletable where the system has no trash, 2026-11-07
(**0.2.59**, [#303](https://github.com/DeL-TaiseiOzaki/irori/pull/303), published as `v0.2.59-preview.1`;
[ADR 019](decisions/019-local-folder-connections.md) decision 5
amended): the owner reported that SharePoint and Google Drive data in contents
could not be deleted from irori. Electron's Windows `shell.trashItem` aborts an
item that cannot be recycled (`DeleteFileProgressSink::PreDeleteItem` returns
`E_ABORT` without `TSF_DELETE_RECYCLE_IF_POSSIBLE`, "Operation was aborted"), as
on Google Drive for desktop's drive, and `CloudService.deleteEntry` stopped there.
- `deleteEntry` tries the trash in the queue; on a refusal it leaves the queue,
  asks `confirmPermanentDelete` (name, file or folder, the system's reason), and
  only on yes checks the link and the entry again (`editable`, same real path)
  and removes it with `fs.rm` (recursive) and its draft. Without the hook, or on
  cancel, it throws `削除しませんでした（<reason>）` and keeps the entry.
- `main.ts` answers with a main-process warning dialog (キャンセル by default,
  **完全に削除**) saying it cannot be restored on this device and that the sync
  app passes the deletion on.
- Unchanged: the connected folder itself is only disconnected; read-only
  connections delete nothing; `irori trash` still reaches knowledge notes only.
- Guide (ja/en `sync-folders`) says so. Test: `local-folders` (refusal without
  the hook, cancel, file and folder deleted on yes, the connected folder
  refused). Not verified on Windows with a real Drive for desktop or OneDrive
  folder; whether OneDrive's online-only files can be recycled is unknown.

Edit a sent message and branch a conversation, 2026-11-05 (**0.2.58**,
[#301](https://github.com/DeL-TaiseiOzaki/irori/pull/301), published as `v0.2.58-preview.1`;
[ADR 017](decisions/017-conversation-history.md) D6, D7 — stage 3):
the owner asked for the edit-and-resume and fork that Claude Code and Codex
offer.
- `ConversationStore.rewind` sets a run-starting message and what follows aside
  (one atomic rewrite, `aside` mark; the view window, the earlier count, copies
  and `said` skip them) and points this device's native entry at the previous
  run's end (`branch`), dropping other devices'. `fork` writes a new
  conversation with the visible lines through the end of a run, `forkedFrom`,
  copied attachments (`AttachmentStore.copy`) and a `branch` entry. `said`
  gives the person's messages and the replies for a rebuilt context.
- `AgentService`: each run's `done` line records `native` (device, root,
  access, handle, at): Claude Code's last main entry uuid, Codex's turn id. A
  `branch` entry makes Claude Code resume with `resumeSessionAt` and
  `forkSession`, and Codex call `thread/fork` (`lastTurnId`, same overrides as
  `thread/start`). A fresh session in a conversation with messages gets
  `prompts/earlier-conversation.ts` after the introduction, with a status line.
  `rewind` / `fork` check the owner and the irori agent's workspace.
- Renderer: `AgentLog` actions (pencil on a run-starting message, ここから分岐 on
  a run's end); `AgentColumn` edit mode (composer bar, the message and its files
  restored, rewind on send, set-aside events trimmed from the view), copies
  opened as tabs with the list refreshed.
- Tests: `tests/rewind-fork.test.ts` (Codex, Claude Code and Hermes protocol
  fixtures); `scripts/irori-threads-ui-smoke.ts` edits and branches in the irori
  agent's column and a vault's. `tests/fixtures/harnesses.mjs` now acts on the
  request without the retold conversation (a fresh session after a failed resume
  hears earlier prompts such as `dialog`), and its Pi stand-in splits records
  at LF alone, as Pi does (the retold reply carried U+2028, which `readline`
  splits at). Verified with `npm run build`, `npm test` and
  `npm run test:ui`. Not verified with a real CLI: Codex's `thread/fork`
  parameters come from its documentation and binary strings, Claude Code's from
  the Agent SDK 0.3.284 types. Files are not restored on rewind; Pi's and
  OpenCode's own fork are not used yet.

Each conversation keeps its access, 2026-11-05 (**0.2.57**,
[#300](https://github.com/DeL-TaiseiOzaki/irori/pull/300), published as `v0.2.57-preview.1`;
[ADR 009](decisions/009-agent-access-and-extension-compatibility.md)): the
owner reported that full access chosen in a conversation went back to
standard on a later send, and the reverse. Reproduced with the Codex protocol
fixture: the composer held the access per column and CLI (`accessChoice` by
column slot, `yourAccessSelection` for the irori agent), so a new conversation
took the last one's full access, and standard chosen there showed and sent
the first conversation in standard once its tab was back, starting its native
session over (`thread/start` instead of `thread/resume`). The Overview's quick
send always used the standard access.
- `conversationAccess(agent, chosen, saved)`: the person's choice for the
  conversation, else the access its last run used, else standard; a mode the
  CLI does not offer is skipped.
- Host: `meta.json` keeps `access`, written by `begin` for every run;
  `Conversation.access` gives it, or this device's native session's for a
  conversation from before 0.2.57.
- Renderer: `accessChoice` is keyed by conversation id; `AgentColumn` reads the
  conversation's saved access with its log; the Overview's quick send and its
  footer use the same resolution (`BrainAi.access`).
- The owner then asked for a setting: `DeviceSettings.agentAccess` ('default' or
  'full-access', default 'default') is offered as 新しい会話のアクセス in the
  settings' エージェント part, with its meaning shown (in the attention colour
  for full access). `conversationAccess` and `defaultAgentAccess` take it as the
  last fallback; the composer, the Overview and `AgentService.preferredAccess`
  (hand-offs) use it. It is device-only (not in `environmentPreferences`);
  routine steps keep their own access; Pi keeps its settings.
- Tests: `tests/conversation-access.test.ts` (with the setting's storage);
  `tests/your-ai.test.ts` (a hand-off in full access from the setting, no
  request); `scripts/irori-threads-ui-smoke.ts`
  checks both columns (full access through later sends, a new conversation in
  standard, the first back in full access with `thread/resume`, then the
  setting starting a new conversation in full access while one in standard
  keeps it);
  `scripts/harness-ui-smoke.ts` now expects a new OpenCode conversation in
  standard access. Verified with `npm run build`, `npm test` and
  `npm run test:ui`. Not verified with a real CLI turn.

Send a queued instruction now, 2026-11-04 (**0.2.56**,
[#299](https://github.com/DeL-TaiseiOzaki/irori/pull/299), published as `v0.2.56-preview.1`;
[ADR 056](decisions/056-send-now.md)): the owner asked that an instruction
typed while a vault agent or the irori agent works can be sent at once, as
Claude Code and Codex allow, instead of waiting in the queue for the run's end.
- `AgentColumn`: each queued instruction has 今すぐ送る beside 取消, with a
  tooltip saying whether the CLI takes it mid-turn or stops for it. A stop it
  took lets the rest of the queue go on (ADR 034 D3).
- `HostAPI.sendQueuedNow` → `AgentService.sendNow`: a Claude Code or Codex run
  in progress takes the instruction when `joins` finds it asks for nothing the
  run was not started with (access, model, level, workspace and vaults,
  materials; no skill, attachments, person's lines of another note or `/`
  command). It leaves the queue first (`removeQueued`), then the run's
  `Steering` delivers it; the person's words are published and recorded in
  that run. Otherwise, or when the CLI refuses it, it goes to the queue's front
  (`promoteQueued`, `returnQueued`), the run stops, and `startNextQueued`
  starts it. A routine's step or a hand-off refuses; one send per conversation
  at a time; the owner is checked against the queue's.
- `src/agents/steering.ts`: `Steering` (opened by a CLI once its turn is under
  way, closed at its end, at a stop, and from the start for other CLIs, steps
  and hand-offs) and `MessageChannel`. Claude Code: every turn uses the SDK's
  streaming input; words sent now go as `priority: 'next'` user messages, and
  the input closes at the turn's result (the SDK then waits for the run's end,
  which Claude Code reports with its session state, before closing stdin).
  Codex: `turn/steer` with `expectedTurnId`; closed at `turn/completed`, for a
  compaction and a review.
- Sources: Agent SDK 0.3.284 types and stream handling, the installed Claude
  Code 2.1.318's queue priorities, codex-cli 0.160.0's binary strings for
  `TurnSteerParams` and its refusals (not run), Pi's RPC documentation (its
  `steer` left out: a steer sent as a run settles is queued with no run to take
  it on 0.85).
- Tests: `tests/send-now.test.ts` (Codex and Claude Code protocol fixtures;
  a stop for a different model and for a refused steer; without a run; another
  owner); `scripts/irori-threads-ui-smoke.ts` sends a queued instruction now in
  the irori agent's column and in a vault's. Verified with `npm run build`,
  `npm test` and `npm run test:ui`. Not verified with a real Claude Code or
  Codex turn, which needs the owner's authorization to run a provider CLI.

Connected folders named as one folder, 2026-11-03 (**0.2.55**,
[#297](https://github.com/DeL-TaiseiOzaki/irori/pull/297), published as `v0.2.55-preview.1`;
[ADR 019](decisions/019-local-folder-connections.md) decision 8): an owner
report showed a vault agent list a connected folder through `contents/<name>`,
find nothing newer than a date, and go on in the folder's place on this device,
which Claude Code lists as an additional directory with nothing tying it to the
link.
- `prompts/connected-folders.ts`: `ConnectedFolder` (`path`, `target`) and
  `namedFolder` name each folder as `"contents/<name>" (on this device "…")`;
  `connectedFolders` says the two are one folder, to go through the link and to
  write its path, not the place; the search advice adds `find "<link>/"` or
  `find -L` and that a named link showing nothing holds nothing.
  `handedConnectedFolders(root, path)` gives the irori agent the whole path
  through the vault's folder (forward slashes for a Windows folder).
- `AgentService` passes `CloudService.linkedFolders` (now ordered by path, so an
  unchanged introduction keeps its digest) to `vaultIntro` and the handed-vault
  list. `linkedPaths` is unchanged.
- Tests: `prompts` (wording, both agents, a Windows vault), `local-folders`
  (`linkedFolders`), `sessions` (a Codex request names the writable root as the
  link's folder). Verified with `npm run build` and `npm test`. Not verified
  with a real CLI turn, on Windows, or that Claude Code shows its additional
  directories as irori passes them.
- Joined with 0.2.54's read-only folders: `connectedFolders(folders, readOnly)`
  keeps the read-only sentence, the vault agent may change a folder unless it
  is read-only, and the handed list marks `(read-only)` after the place.

What the screen says is what agents get, 2026-11-03 (**0.2.54**,
[#296](https://github.com/DeL-TaiseiOzaki/irori/pull/296), published as `v0.2.54-preview.1`; a review of
irori against its own UI, docs and ADR 009's rule that no mode is offered which
cannot be enforced):
- Access: `defaultAgentAccess` is `default` for every CLI; hand-offs use it
  (`service.ts` `handOff`), a full-access run logs a status line, the composer's
  access select is disabled while a turn runs, and the Overview footer names the
  quick send's access. Labels: Pi 「承認なし」, Antigravity 「編集は自動で許可」.
- Read-only connections: `CloudService.localFolders(scopeId, writable)` and
  `linkedPaths(scopeId, writable)`; Codex `writable_roots` gets only read-write
  folders, Claude Code gets `permissions.deny` `Edit(//…/**)` rules
  (`claudeRulePath`) for each read-only target and its link, and the vault
  intro / handed list say which folders are read-only.
- `src/agents/config-approval.ts`: before a run, the files that act without
  asking (per CLI) in the working folder, handed vaults and connected folders'
  `.claude`, plus the shared Schema's hooks, are digested; a change asks the
  person (`approveConfig`, a main-process dialog) and a refusal stops the run.
  The `/` command list uses only user settings until the folder is allowed.
- `src/git/config-approval.ts`: `GitProcess.run` asks before Git runs where the
  repository's own config sets hooks, filters, drivers, helpers or includes, or
  `hooks/` holds a hook; a refusal is remembered for the session.
- `AgentSetup` asks (`confirm`) before an agent's `add`, `connect`, `work`,
  `remove` and `run`.
- Host: `launch` and `findExecutable` resolve on absolute PATH entries only
  (`onSearchPath`), and `agentEnv` drops empty and relative entries; `openFile`
  refuses programs, scripts and shortcuts and offers Show in folder;
  `file://` requests naming a host are cancelled; `carryImages` copies only
  regular files; terminal write/resize/acknowledge/close are per window;
  Windows paths with `:` are refused; a restored note's trash record is removed;
  `folderLabel` drops an account email; linking adds the contents root to
  `.git/info/exclude`; saving the environment leaves credential files out and
  a restore refuses `.git`; Word/slide viewers use `contain: paint`; inline
  piece patterns and the spreadsheet range and merges are bounded.
- Routines: the review hashes every file each time, `unchanged()` re-checks the
  digest before each program step, more reserved secret names (stored ones stay
  readable and removable via `storedSecretName`), and base64/percent-encoded
  secret forms are redacted.
- UI strings, README, website and docs now state the real limits (system trash
  and sync, data left by vault removal and conversation deletion, Git history of
  the settings repository, what is encrypted, update verification, the vault
  agent switch, secrets readable by same-user programs).
- Electron 44.9.3, zod 4.6.7 and in-range dependency updates (`npm audit
  --omit=dev` leaves five low KaTeX advisories that need a breaking upgrade).
- Not verified on Windows or macOS (PATH resolution, `file://` hosts, Claude
  Code deny rules on Windows paths), nor with real CLIs: the deny rules and the
  confirmation flows were checked with the protocol fixtures and unit tests.

irori's own title bar and the settings sheet, 2026-11-03 (**0.2.53**,
[#294](https://github.com/DeL-TaiseiOzaki/irori/pull/294), published as `v0.2.53-preview.1`;
[ADR 054](decisions/054-window-title-bar.md), [ADR 055](decisions/055-settings-sheet.md)):
- `createWindow` hides the system title bar (`titleBarStyle: 'hidden'`) and lays
  the system's controls over the top 36 px (`titleBarOverlay`, `titleBarHeight`)
  in `windowChrome(theme)` colours from `src/domain/window-frame.ts`;
  `saveSettings` repaints every window when the theme changes. macOS gets
  `trafficLightPosition`; Windows `accentColor: false`. The first paint is the
  chrome's `--bg`.
- `TitleBar` (`src/app/TitleBar.tsx`) is the `-webkit-app-region: drag` bar on
  every screen, the start screen included; buttons and tabs are `no-drag`, and
  the `titlebar-area-*` env values keep them clear of the controls. Tabs are
  26 px pills. On Windows and Linux its menu button calls the new window method
  `showMenu`, which pops up the application menu; Edit, View and Window are
  labelled in the reader's language.
- Tests: `window-frame` checks the colours against `tokens.css` and the bar's
  height against the overlay's. Verified on Linux/Xvfb by capturing the real X
  screen; not yet seen on Windows or macOS.
- Settings ([ADR 055](decisions/055-settings-sheet.md)): `Settings` opens a
  `Dialog` (`.settings-dialog`, new `closeOnBackdrop`) holding `SettingsSheet`:
  a side `nav` of `sections` that scrolls `.settings-body` to a part (`scrollTo`,
  not `scrollIntoView`, which also moved the sheet) and marks the part in view.
  `Choices` takes an optional `shown` label; the radio keeps the full one as its
  name. `account-ui-smoke` looks in `.settings-sheet`.

One subject per screen and colour roles, 2026-11-01 (**0.2.52**,
[#291](https://github.com/DeL-TaiseiOzaki/irori/pull/291), published as `v0.2.52-preview.1`;
[ADR 053](decisions/053-priority-and-colour-roles.md)):
- `tokens.css` replaces the ember family with single-meaning roles: `--brand`
  (mark only), `--focus`/`--act*`, `--run*`, `--attn*` (`--warn-*` alias it),
  `--danger*`, chrome diff `--add-tx`/`--del-tx`. A normal outcome is uncoloured;
  the source view's syntax is weight and grey. No `--ember*` token remains.
- Shell: panes are flat on the chrome, joined by 1px hairlines that are the
  resize handles (`.island-handle::before` widens the hit area); only the stage
  is lit. The Overview, your-AI screen, routines and the Schema dialog follow.
- `sparkles` is gone from `Icon`: `agent` (MessagesSquare) and `skill` (Wrench).
  `.ember-button` is `.primary-button`. The empty conversation's canned requests
  are removed (`layers-ui-smoke` now asserts there are none).
- `BrainHome` is two boxless columns; changes show only when there are some and
  carry the one solid button. `Startup` is one column without the diagram; its
  title is "irori - IDE for Second Brain"; a first launch puts adding a vault first.
- Real data: `countLabel` (badges stop at 99+), `shortWhen` returns `—` for a
  broken time, `src/domain/tab-labels.ts` tells same-named tabs apart, long
  vault names and paths are cut with a title. Tests: `tab-labels`, `display-counts`.
- Website and READMEs: "irori - IDE for Second Brain"; no glow, ember text or
  pill; `.button.primary` is solid paper. Screenshots retaken.

Codex's absolute file links open through the host, 2026-11-01 (**0.2.51**,
[#290](https://github.com/DeL-TaiseiOzaki/irori/pull/290), published as `v0.2.51-preview.1`):
- Owner report: clicking a file link in a Codex reply showed
  `Error: [ { "code": "custom", "path": [ 0 ], "message": "http または https のリンクだけを開けます。" } ]`.
  Codex's model instructions (`codex-rs/models-manager/models.json`, gpt-5.5
  and later) write each local file as `[app.py](/abs/path/app.py:12)`, in `<…>`
  when the path has spaces. A link whose absolute path no root the window had
  read held fell through to `openUrl`, and `String(ZodError)` reached the window.
- `usePathTarget` (`src/app/path-links.ts`) offers every link to an absolute
  path; `locateAgentPath` answers with the roots as they are when clicked, so a
  work folder a run made after `agentPathRoots` was read opens. A path in no
  root shows that it was not found and which folders irori opens
  (`AgentMarkdown.tsx`). Inline code naming an absolute path in no root stays code.
- `AgentMarkdown`'s `Link` makes an `<a>` only for `webAddress`; any other
  destination is a `.message-link-text` span. `dispatchHost`
  (`src/domain/host-requests.ts`) uses `safeParse` and throws the issues'
  messages, so every boundary refusal reads as words. ADR 044 decision 7 amended.
- Verified by `npm run build`, `npm test` (`tests/links.test.ts`) and
  `npm run test:ui`; `harness-ui-smoke` replies with Codex's link forms (an
  absolute path with spaces in `<…>`, one outside every folder, a folder,
  `mailto:`). Not tried with a real Codex run, macOS or Windows.

A vault's GitHub repositories in one list, 2026-11-01 (**0.2.50**,
[#289](https://github.com/DeL-TaiseiOzaki/irori/pull/289), published as `v0.2.50-preview.1`):
- `VaultRepositories` (`src/app/VaultRepositories.tsx`) is a popover on the
  Knowledge section's actions (`BrainPanel`) and the Knowledge card of
  `BrainHome`. When opened it reads `gitStatus` and `gitSubmodules` and lists
  `linkedRepositories` (`src/domain/git.ts`): the vault's own remote and branch,
  each submodule's repository and branch, and each `github` connection's URL and
  recorded branch. **GitHub で開く** calls `openUrl` with `githubPage`
  (`https://github.com/<owner>/<repo>/tree/<branch>`). No HostAPI change.
- Verified by `npm run build`, `npm test` (`tests/linked-repositories.test.ts`)
  and `npm run test:ui`, and in the CLI test desktop with a fixture vault
  holding a GitHub remote, a submodule and a contents connection (the system
  open call was intercepted). Not tried against github.com, macOS or Windows,
  or the dark and light themes.

File and conversation tabs restyled, 2026-11-01 (**0.2.49**,
[#287](https://github.com/DeL-TaiseiOzaki/irori/pull/287), published as `v0.2.49-preview.1`):
- `stage.css` (`.stage-tab*`) and `agent-panel.css` (`.conversation-tab*`) share
  one style: no filled block behind the current tab, a heavier weight and a
  2px `::after` line beneath it, `--ember` in the focused stage column and for
  the conversation on show, `--rule-2` in another stage column.
- Conversation tabs reset the global `:where(button)` `box-shadow` and
  `padding` (`style.css`), which had drawn a box around each tab and its close
  button. Close buttons show on the current tab, on hover and on
  `:focus-visible`; a running conversation still has none.
- Verified by `npm run build`, `npm test` and `npm run test:ui`; the
  screenshots of `stage-columns-ui-smoke` and `conversations-ui-smoke` and the
  CLI test desktop were inspected. Only the hearth theme was looked at; the
  dark and light themes use the same tokens and were not inspected.

Copy and paste in the explorer, Obsidian-style images, folded properties, Schema
deletion, closing the first agent column alone, 2026-10-20 (**0.2.42**,
[#278](https://github.com/DeL-TaiseiOzaki/irori/pull/278), published as `v0.2.42-preview.1`):
- HostAPI `copyEntry(scopeId, path, toScopeId, directory)` copies a file or
  folder of knowledge or contents into a folder of knowledge or an editable
  connection, in this vault or another (`changeFiles`, so it runs beside
  agents as adding does). `FileService.copySource` refuses the knowledge folder
  and a folder holding a vault or contents; `copyEntryInto` (`entries.ts`)
  takes a free name, never replaces, leaves aliases (and, into knowledge,
  hidden entries) behind and removes a partial copy. Within a vault a copied
  note's links are rewritten with `rewriteLinks`; into another vault a note's
  managed images come with it (`carryImages`, shared with `moveAcross`).
- Renderer: `Explorer.clip`/`paste`/`clipped`. Rows take the clipboard events
  (`onCopy`/`onCut`/`onPaste`), so the Edit menu's accelerators reach them. A
  cut pastes through `moveInto` or `moveFrom`; a paste whose system clipboard
  holds files and not irori's own path brings the files in through
  `readDropped`. `copyEntryPath` now returns the text it wrote.
- `PageProperties` folds its rows, raw YAML and actions under the title and
  description; the device setting `propertiesFolded` keeps the choice. Broken
  frontmatter stays open.
- `trashEntry` on a Schema path goes to `FileService.trashSchemaEntry` (system
  trash, the file's draft removed; `.irori`, `.git` and a folder holding the
  knowledge folder, contents or another vault refused). The Schema file view
  offers `rename` and `delete`.
- `src/editor/images.ts`: `imageAlt` extends crepe's `image-block` schema with
  an `alt` attribute, so alt text survives (a numeric alt is still the size;
  ratio 1 writes no alt). `embedView` renders an `irori_inline` image embed
  `![[x.png|W]]` as an image, resolved through `readImage` as `x.png` then
  `_assets/x.png`. `imageOnEmptyLine` deletes the empty paragraph Milkdown's
  upload plugin leaves beside a newly inserted image block.
- Closing the dock's first column (`main`) with others open no longer calls
  `closeDock`: the next column's conversation, tabs, references and status move
  into `main`'s slot and that column goes. The × says "この列を閉じる" unless the
  column is the only one.
- Verified by `npm run build`, `npm test` (`tests/entry-copy.test.ts`,
  `tests/explorer-entries.test.ts`, `tests/settings.test.ts`) and
  `npm run test:ui` (`explorer-ui-smoke`, `images-ui-smoke`, `dock-ui-smoke`,
  `properties-ui-smoke`). Pasting from Finder/Explorer on macOS and Windows is
  unchecked on a device.

Notes edited as pages, 2026-10-20 (**0.2.41**,
[#276](https://github.com/DeL-TaiseiOzaki/irori/pull/276), published as `v0.2.41-preview.1`): a block
holding a footnote mark or a wiki link is edited richly instead of turning into
source when the cursor enters it.
- `src/editor/pieces.ts`: `preserveTree` (the `preserveBlocks` remark step)
  keeps a top-level block literal only for what the editor cannot write back
  (frontmatter, HTML, `$$`, `:::`, `{{`/`{%`). Footnote marks, wiki links and a
  quote's opening `[!kind]` become `iroriInline` pieces of an ordinary block,
  and GFM `footnoteDefinition`s stay Milkdown's footnote blocks. The block stays
  literal unless its pieces match what the source writes, in order (`\|` in a
  table cell is kept as written; an escaped link or a marker past a quote's
  first line stays literal).
- `irori_inline` (`preservation.ts`) is an inline atom shown as its label and
  written back as an mdast `html` node with its exact text.
  `src/editor/piece-editing.ts`: `pieceTyping` turns text written as a piece
  into one when it closes or the cursor leaves it, and a double click opens a
  piece as its text. `calloutView` decorates a quote whose first piece is a
  callout marker as `.callout`, its first line as `.callout-title`.
- `Editor` reads a piece as its text in comment quotes and in `reveal`
  (`renderedRanges`), so a quote across a footnote mark matches the file.
  `writingStyle` sets remark-stringify's `bullet` and `rule` from the note, so
  an edit keeps `-` and `---` instead of writing `*` and `***`.
- Styles (`stage.css`): pieces, callouts, footnote definitions, a thin quote
  rule, code blocks as a rounded panel with hover tools (line numbers still follow
  code assistance), bordered
  tables in a literal preview, and literal text in the note's ink colour.
- Verified by `npm run build`, `npm test` (`tests/editor-pieces.test.ts`) and
  `npm run test:ui` (`markdown-ui-smoke` types into a list item and a table cell
  with footnotes, types, opens and deletes pieces, and saves the exact text;
  `comments-ui-smoke` quotes and reveals a passage across a footnote mark).

Adding during a run, 2026-10-20 (**0.2.40**,
[#275](https://github.com/DeL-TaiseiOzaki/irori/pull/275), published as `v0.2.40-preview.1`): while an
agent ran, the vault panel was locked whole, so neither a note, a folder, a
dropped file nor a new contents connection could be added.
- The renderer splits the lock: `locked` (Git or a connection in progress) still
  disables everything, while `held` (a run, a send, queued work or the irori
  agent's hold) leaves the explorer `addingOnly` — creation and bringing files
  in, with no move, rename, delete or cross-vault drop. Vault settings, the
  graph, materials and trash stay disabled while held. `organize` lets a
  bring-in through during a run.
- The host's `connectCloud`, `addLocalFolder` and `addRepository` wait only for
  Git (`addCloud`); disconnecting, removing, renaming, access, switching,
  cloning into and updating a connection still wait for the run
  (`changeCloud`). The connection sheet's registration form follows the same
  split.
- `harness-ui-smoke` checks the enabled creation buttons, a non-draggable note
  and the connection sheet's folder picker during a fixture run; that check
  fails on 0.2.39.

Text size and line spacing, 2026-10-19 (**0.2.39**,
[#274](https://github.com/DeL-TaiseiOzaki/irori/pull/274), published as `v0.2.39-preview.1`): two
new device settings beside the side margins.
- `textSize` (`small`, `standard`, `large`, `larger`: 14, 16, 18 and 20px) and
  `lineSpacing` (`compact`, `standard`, `relaxed`) are stored in
  `device-settings.json`, accepted by `saveDeviceSettings`, and saved and
  restored with the environment. A record without them reads as `standard`.
- `applyText` writes `data-text-size` and `data-line-spacing`.
  `--markdown-size` sets the note's font size, so headings (em) and the literal
  block scale with it. `--markdown-line` (1.3 / 1.5 / 1.9) replaces Crepe's 1.5
  paragraph line height, so `standard` shows as before (measured: 16px text on
  24px lines, 32px h1).
- A Mermaid diagram keeps 16px text and 1.5 lines, the size Mermaid measured its
  labels at. Without that, a larger size cut its labels off.
- Verified by `npm run build`, `npm test` (`tests/settings.test.ts`) and
  `npm run test:ui`. `markdown-ui-smoke` chooses 大 and 広い in Settings and
  measures 18px on 34.2px lines and a 36px h1. It checks that the diagram's
  labels are unchanged, and returns to 16px on 24px lines.

Notion-like Markdown, 2026-10-19 (**0.2.38**,
[#273](https://github.com/DeL-TaiseiOzaki/irori/pull/273), published as `v0.2.38-preview.1`): a note shows
Mermaid diagrams, footnotes, wiki links and callouts as a page would.
- `src/editor/literal-view.tsx`: an `irori_literal` block shows rendered text
  until the cursor enters it. These are the blocks `preserveBlocks` keeps as
  their exact text. A `literalEditing` node decoration shows the raw text while
  the selection is inside, and a click on the preview puts the cursor there.
  The preview is react-markdown with remark-gfm and `remarkLiteral`.
  `remarkLiteral` renders footnote marks as `sup.footnote-mark` (references
  without definitions too), `[^x]:` definitions with their name, `[[target|label]]`
  and `![[embed]]` as their labels, and `> [!type] Title` as a callout. Links
  and images do not leave the editor. Frontmatter, and a block that renders
  nothing (raw HTML), stay as text. What is saved is unchanged.
- `src/editor/mermaid.ts`: a `mermaid` code block's `renderPreview` draws its
  SVG with mermaid 12.1.0, loaded on first use, at `securityLevel: 'strict'`,
  in the `neutral` theme, or `dark` under the dark theme. Code blocks open as
  their preview (`previewOnlyByDefault`), with **編集** for the source.
- `.cm-editor`'s 450px minimum height no longer applies to code blocks inside a
  note.
- The selection toolbar (Crepe's, with bold and link) has **選択箇所にコメント**
  wherever the note bar offers comments. `Editor`'s `onComment` hands the
  selection's rectangle to `NoteComments` as a `CommentRequest`. The popover
  then opens anchored there, quoting the selection, with its field focused.
- Known and older than this change: saving a note whose last block is not a
  paragraph adds a final line break, from the editor's trailing paragraph.
- Verified by `npm run build`, `npm test` and `npm run test:ui`. The new
  `markdown-ui-smoke` covers footnote mark and definition, wiki links, callout,
  Mermaid SVG, a short code block's height, click to edit, and the saved text.
  `comments-ui-smoke` now comments from the selection toolbar.

Rename in place, 2026-10-19 (**0.2.37**,
[#272](https://github.com/DeL-TaiseiOzaki/irori/pull/272), published as `v0.2.37-preview.1`): every layer's
explorer renames a file or folder where its name is shown, as a file manager
does.
- `Tree` (`src/app/BrainPanel.tsx`) turns a row into `RenameField` on F2 or the
  menu's **名前を変更**. Enter or leaving the field renames, Escape keeps the
  name. A note is edited by its title, its `.md` kept. A file's extension starts
  outside the selection. A refusal (`entryNameError`, or the host's) shows below
  the field, which stays focused (read-only, not disabled, while it works).
  `Explorer.rename` runs `host.moveEntry` inside `organize` and follows with
  `entryChanged`. The open file's **その他** menu keeps the rename dialog, and
  move and delete keep theirs.
- Schema's file view gets an explorer limited to `actions: ['rename']`.
  `FileService.renameSchemaEntry` renames within the entry's folder only. It
  refuses `.irori`, `.git` and what is in them, and a name that would leave the
  Schema layer. `moveEntry` routes Schema paths there, and `carryMove` carries
  comments, drafts and links.
- Not changed: a connected folder's name (Connections) and a layer folder's
  name (vault settings). The Schema settings' category view and the irori
  agent's folder list do not rename in place.
- Verified by `npm run build`, `npm test` (`tests/explorer-entries.test.ts`) and
  `npm run test:ui` (`explorer-ui-smoke`: in-place rename by menu and F2, a
  note's title, Escape, an invalid and a taken name, Schema files and folders,
  `.irori` offering none).

Antigravity CLI, 2026-10-19 (**0.2.36**,
[#271](https://github.com/DeL-TaiseiOzaki/irori/pull/271), published as `v0.2.36-preview.1`): the sixth agent
CLI, `antigravity` (binary `agy`), for vault agents, the irori agent and
routine steps. See [HARNESSES](HARNESSES.md).
- `src/agents/antigravity.ts` runs one process per instruction over stream-json
  stdin/stdout. `agentCommand` maps an agent to its executable for `version`.
  `parseAntigravityModels` reads `agy models`; no thinking level is passed.
  Standard access is `--mode accept-edits`, full access
  `--dangerously-skip-permissions`. Skill reach: `.agents/skills` and
  `~/.gemini/config/skills`.
- Verified by `npm run build`, `npm test` (`tests/harnesses.test.ts`, protocol
  fixture in the shape of captured agy 1.2.2 records) and `npm run test:ui`
  (`harness-ui-smoke` selects it, picks a listed model and runs a turn). Not
  tried: a real signed-in agy turn, resume, refused actions and Windows/macOS
  install paths.

Open issues #267–#269, 2026-10-19 (**0.2.35**,
[#270](https://github.com/DeL-TaiseiOzaki/irori/pull/270), published as `v0.2.35-preview.1`):
- #267: `carryToVault` reloads the open note inside `organize`, as `moveInto`
  does. Before, the `reconcile` that ends `organize` read the note's old path
  while the move's reload was still in flight and reported ENOENT.
- #268: `watcherIgnored` lets a vault's watcher into its own `.git` for
  `index`, `HEAD`, `packed-refs` and `refs/heads/**` only, so a commit made
  elsewhere emits `files` and the Changes count and Home re-read Git status.
  irori's Git runs with `GIT_OPTIONAL_LOCKS=0`, so its status reads write none
  of these. A vault whose `.git` is a file (a linked worktree) still needs
  Refresh. There was no focus refresh to hide this on a real desktop.
- #269: `AgentColumn` shows a failed setup beside its button. The window's
  `error` banner shows over the window (`.window-error`) whenever the stage's
  top is out of sight: irori mode, routines, the irori agent's screen, a
  collapsed stage, and the graph, records, Schema and Git review views.
- `vault-split-ui-smoke` joins `npm run test:ui`; it had not run in CI.
- Verified by `npm run build`, `npm test` (`tests/watcher-host-load.test.ts`)
  and `npm run test:ui`. The new UI steps failed on the build before the change.

Vault agents and their sub-agents, 2026-10-18 (**0.2.34**,
[#266](https://github.com/DeL-TaiseiOzaki/irori/pull/266), published as `v0.2.34-preview.1`):
[ADR 050](decisions/050-vault-agents-and-their-sub-agents.md). The irori agent
hands every vault's work to that vault's own agent with `irori call`, on every
CLI, and a folder's sub-agent definitions work on any CLI.
- `AgentService.execute` gives every irori agent run with vaults the `irori call`
  bridge and `brainsCommandPreamble`. `handOff` starts the vault agent in the
  holder's access mode, forwards its permission and question events (and their
  `resolved`) to the holder with `delegate`, and adds the vault's own
  `vault-agent` definition (`handedTask`; its model only in its own CLI's format).
- `src/agents/agent-definitions.ts` reads `.claude/agents/*.md`,
  `.codex/agents/*.toml` (smol-toml 1.9.0) and `.opencode/agents/*.md`.
  `prepareSubAgents` gives a run the other formats: Claude Code through the SDK's
  `agents`, Codex through `agents.<name>.*` thread configuration with role files
  in `<data>/codex-agents/<run>/`, OpenCode through `OPENCODE_CONFIG_CONTENT`.
  Claude Code is refused `Agent(vault-agent)` in a vault and `Agent(vault-*)` in
  the irori agent's folder.
- Gone: `writeDefinitions`, `definitions`, `subAgentDefinition`, `subAgentFiles`,
  `brainsPreamble`, native-delegation tracking in the Claude adapter, and the
  definition cards on the irori agent's screen. The irori agent's Claude Code
  runs get `BASH_DEFAULT_TIMEOUT_MS`/`BASH_MAX_TIMEOUT_MS` of a day.
- Verified by `npm run build`, `npm test` (`tests/your-ai.test.ts`,
  `tests/agent-definitions.test.ts`), `npm run test:ui`, and `npm run test:your-ai`
  with real Claude Code 2.1.295 and Codex 0.160.0 in standard mode. Not tried:
  OpenCode, Pi and Hermes Agent with real models, and full access on Claude Code
  (root here).

Skills for Claude Code, 2026-10-18 (**0.2.33**,
[#262](https://github.com/DeL-TaiseiOzaki/irori/pull/262), published as `v0.2.33-preview.1`):
[ADR 049](decisions/049-skills-for-claude-code.md). Claude Code now gets the
`.agents/skills` of the run's folder and of the shared Schema.
- `src/agents/claude-skills.ts` links each skill folder as
  `<data>/claude-skills/<run>/.claude/skills/<name>`: a symbolic link, or a
  junction on Windows. `AgentService.linkSkills` chooses the skills: the folder's
  own first, then the shared Schema's, leaving out names the folder's
  `.claude/skills` holds and retired names. It passes the folder as an
  `additionalDirectories` entry and removes it in the run's `finally`. Leftovers
  are pruned when the service starts.
- `skillReachRules.claude.native` is `irori`; the `ignores` value is gone.
- Verified by `npm run build`, `npm test` (`tests/claude-skills.test.ts`) and
  `npm run test:ui`, and by a real Claude Code 2.1.295 (standard mode; root
  refuses full access here). It listed and ran a vault skill and a shared skill,
  the second time in a resumed session. Not tried on Windows.

Several windows, 2026-10-18 (**0.2.32**,
[#265](https://github.com/DeL-TaiseiOzaki/irori/pull/265), published as `v0.2.32-preview.1`):
[ADR 051](decisions/051-multiple-windows.md). **ファイル > 新しいウィンドウ**
(Ctrl/Cmd+Shift+N, and the Dock menu on macOS) opens another window over the same host.
- `src/host/main.ts` keeps a set of windows: `emit` goes to every window, a terminal's
  output only to the window that opened it. Each window reports its tabs
  (`windowTabs`, `WindowTabs` in `src/domain/workspace-tabs.ts`); closing a window
  that is not the last stops, once agreed, its terminals and the runs of vaults and
  irori agent workspaces only it has, and disconnects those vaults' clouds. The last
  window, Quit (`before-quit`) and an update's restart keep the old full shutdown.
- The renderer leaves alone what `otherWindows` reports when a tab closes or the
  start screen removes a registration. `AgentService.startNextQueued` checks again
  that the conversation is not running after reading its queue.
- Verified by `npm run build`, `npm test` and `npm run test:ui`
  (`scripts/windows-ui-smoke.ts`). Not tried on Windows or macOS.

The shared Schema's settings and the irori agent's files, 2026-10-18 (**0.2.26**,
published): [ADR 048](decisions/048-shared-schema-settings-and-irori-agent-files.md).
The shared Schema takes rules and hooks like the other Schemas, and **環境を保存**
saves the irori agent's files with the shared Schema.
- Published 2026-10-18, merged by the owner
  ([#258](https://github.com/DeL-TaiseiOzaki/irori/pull/258) as `aab0882` at 04:32:49 UTC)
  before its pull request run had finished, so the push run published nothing.
  `publish.yml` published it from main's run, `workflow_run` `39097945691`, after #256
  had also landed (`ffecd46`). The release (target `aab0882`) was public at 04:42:36
  (9:47), and the page deployed at 04:43:42 (10:53), with its drift check in step.
  Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,683,520 / 142,293,659 / 175,851,614.
- `YourAiService.shared()` adds the shared rules to the request words for every CLI;
  `sharedHooks()` gives the shared `hooks` to each Claude Code run as the SDK's
  `settings`. `SchemaFolder.settings` is gone: the shared folder takes every kind.
- `src/host/environment-agent.ts` packs the default irori agent folder into
  `irori-settings/irori-agent.json` (shared Schema, then Schema, then the rest,
  within 900 KB; no `.git`, `node_modules`, `routines/`, vault sub-agent
  definitions, `settings.local.json` or links) and restores absent files, replacing
  only files still as irori's starter wrote them. `restoreEnvironment`'s
  `agentFiles` is the `HostAPI` addition.
- Verified by `npm run build`, `npm test` (`tests/environment.test.ts`,
  `tests/shared-schema.test.ts`, `tests/your-ai.test.ts` with the Claude protocol
  fixture) and `npm run test:ui`. Not tried with a real Claude Code running a shared
  hook.

Routine secrets in the saved environment, 2026-10-18 (**0.2.25**,
[#257](https://github.com/DeL-TaiseiOzaki/irori/pull/257), published as `v0.2.25-preview.1`):
[ADR 047](decisions/047-routine-secrets-in-the-environment.md). With a passphrase,
**環境を保存** also saves this device's routine secrets, sealed with it.
- `src/host/environment-keys.ts` seals the values with scrypt (N = 2^17) and
  AES-256-GCM, names bound as associated data; `EnvironmentService` opens them with
  `SecretStore.values` and writes `routine-keys.json` before anything else is
  written, and on restore opens them first and seals the chosen absent names with
  `SecretStore.update`. `saveEnvironment(passphrase?)` and `restoreEnvironment`'s
  `secrets`/`passphrase` are the `HostAPI` additions.
- Verified by `npm run build`, `npm test` (`tests/environment.test.ts`) and
  `npm run test:ui` (`scripts/account-ui-smoke.ts`, with the reversible stand-in
  for the OS key). Not tried with a real Keychain, DPAPI or secret service.

Published 2026-10-16: **0.2.24**, merged at the owner's request
([#255](https://github.com/DeL-TaiseiOzaki/irori/pull/255) as `9155142` at 09:23:28 UTC).
`publish.yml` published it from its push run `38880128620`; the release was public at
09:24:47 (1:19) and the page deployed at 09:25:51 (2:23), with its drift check in step.
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,672,256 / 142,283,880 / 175,843,077. The page offers 0.2.24.

GitHub repositories in contents, 2026-10-16 (**0.2.24**, published):
[ADR 046](decisions/046-github-repositories-in-contents.md). The connection
dialog's **GitHub** source clones a repository where the person chooses, or
takes a clone already there, and links it at `contents/<name>`.
- `.irori/repositories.json` records the URL and branch (`repositoryDeclaration`);
  `CloudService` reads it with `local-folders.json` as one list of folder
  connections and writes each file only when its records change.
- `RepositoryGit` (`src/cloud/repositories.ts`) clones with `--filter=blob:none`
  over HTTPS/SSH only, checks that a chosen folder's `origin` is the same
  repository, and runs 最新にする (`updateRepository`): fetch, then fast-forward,
  refused with the reason when the clone has changes or commits of its own.
- `irori connect <vault> <GitHub URL> --into|--existing` does the same for agents;
  `irori list` names the repository and whether it is cloned here.
- Verified by `npm run build`, `npm test` (`tests/repository-connections.test.ts`
  against a local repository standing for github.com through `insteadOf`;
  `tests/irori-command.test.ts`) and `npm run test:ui`. Not tried against
  github.com itself or on macOS or Windows.

Published 2026-10-16: **0.2.23**, merged at the owner's request
([#253](https://github.com/DeL-TaiseiOzaki/irori/pull/253) as `84a94f1` at 08:32:25 UTC).
`publish.yml` published it from its push run `38874373532`; the release was public at
08:33:40 (1:15) and the page deployed at 08:35:51 (3:26), with its drift check in step.
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,667,136 / 142,300,772 / 175,837,267. The page offers 0.2.23.

Python for routines, 2026-10-16 (**0.2.23**, published): ADR 016 stage 3, the last stage
left unbuilt. A `.py` step runs through uv, which **Python を追加** (the row) or
**Python** (設定 → ルーティン) downloads into irori's data
([ROUTINES](ROUTINES.md#python), ADR 016 "Stage 3 as built").
- `PythonRuntime` (`src/host/python-runtime.ts`) pins uv 0.12.21 by each
  target's archive size and SHA-256, downloads over HTTPS only and keeps the
  executable in `<data>/runtimes/uv/<version>/`; `installPython` is its
  `HostAPI` method. `RoutineService` needs both the setting and uv on disk, and
  runs `uv run --no-project --script` with uv's folders under `<data>/runtimes/`.
- The irori agent's `write-routine` skill says `.py` runs once Python is added;
  a skill folder already written keeps its text, as for every standard skill.
- Verified by `npm run build`, `npm test` (`tests/python-runtime.test.ts`;
  `tests/routines.test.ts` with `IRORI_TEST_UV_PATH` set ran a PEP 723 script
  through the real uv, which fetched CPython into the data folder) and
  `npm run test:ui` (`scripts/routines-ui-smoke.ts` sees the row and the
  switch; it does not download). The real download from GitHub was checked on
  Linux x64 only. Not tried on macOS or Windows.
- `routineRuntimeList` now refuses a runtime named twice, which `max(1)` did
  before. An environment saved with Python chosen names a runtime 0.2.22 and
  earlier do not know, so those refuse to restore it.

Published 2026-10-16: **0.2.22**, merged at the owner's request
([#251](https://github.com/DeL-TaiseiOzaki/irori/pull/251) as `1418e1c` at 04:04:28 UTC).
`publish.yml` published it from its push run `38848711279`; the release was public at
04:05:46 (1:18) and the page deployed at 04:06:52 (2:24), with its drift check in step.
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,242,688 / 141,926,080 / 175,412,623. The page offers 0.2.22.

Side margins, 2026-10-16 (**0.2.22**, published):
the owner asked for less room at a note's sides. Settings has 左右の余白
(`pageMargins` in the device record and the saved environment): Standard keeps
the 696px reading column, Small widens it to 1000px, Minimal fills the stage and
keeps a 36px gutter for the editor's block handle. `--page-width` and
`--page-gutter` (`src/app/style.css`) set both the editor and the properties.
- Verified by `npm run build`, `npm test` (`tests/settings.test.ts`) and
  `npm run test:ui` (`scripts/properties-ui-smoke.ts` measures the page and the
  properties' alignment). Not tried on macOS or Windows.

Published 2026-10-16: **0.2.21**, merged at the owner's request
([#249](https://github.com/DeL-TaiseiOzaki/irori/pull/249) as `c017608` at 03:38:32 UTC).
`publish.yml` published it from its push run `38846531830`; the release was public at
03:40:03 (1:31) and the page deployed at 03:41:56 (3:24), with its drift check in step.
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,242,688 / 141,915,342 / 175,412,830. The page offers 0.2.21.
- Not tried on Windows or macOS, or with a real CLI's run.

The work folder in contents, 2026-10-16 (**0.2.21**, published): the owner saw
`work` as 未接続 in Contents and links into it not open. 0.2.19 put the default
work folder at `<contents>/work`, where only registered connections open
([ADR 045](decisions/045-work-folder-in-contents.md)).
- `CloudService` (`src/cloud/service.ts`) takes `workFolder` from `WorkFolders`;
  `work`/`findWork` give the folder as a `Place` beside the mounted ones, used by
  `locate`, `writable`, `editable` and `rootEntries`; `workPlace` gives its real
  place to `AgentPaths`, which also searches a chosen folder outside the vault
  by name. `locatePath` compares a folder's name in NFC when it does not match
  as written.
- Verified by `npm run build`, `npm test` (`tests/work-folder-contents.test.ts`,
  `tests/path-links.test.ts`) and `npm run test:ui`. Not tried on macOS.

Published 2026-10-15: **0.2.20**, merged at the owner's request
([#242](https://github.com/DeL-TaiseiOzaki/irori/pull/242) as `3bf7f38` at 09:33:00 UTC).
`publish.yml` published it from its push run `38713761817`; the release was public at
09:34:16 (1:16) and the page deployed at 09:36:19 (3:19), with its drift check in step.
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,245,248 / 141,902,589 / 175,413,623. The page offers 0.2.20.

Long skill descriptions, 2026-10-15 (**0.2.20**, published; written as 0.2.16 and
renumbered after 0.2.17 to 0.2.19 were published): six skills moved into the mtd
vault were missing from the list, because `skillMetadata` refused a `description`
past 400 characters. It now takes up to 1024, as the Agent Skills specification
says; a skill that still fails reads as `key: reason` instead of Zod's JSON, and the
composer names each failed package ([SKILLS](SKILLS.md), `src/domain/skills.ts`,
`src/host/skills.ts`).
- Verified by `npm run build`, `npm test` (`tests/skills.test.ts`) and the pull
  request's CI.

Published 2026-10-15: **0.2.19**, merged at the owner's request
([#245](https://github.com/DeL-TaiseiOzaki/irori/pull/245) as `0f7e242` at 09:24:19 UTC).
`publish.yml` published it from its push run `38712688678`; the release was public at
09:25:38 (1:19) and the page deployed at 09:27:47 (3:28), with its drift check in step.
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,243,712 / 141,901,369 / 175,411,535. The page offers 0.2.19.
- Not tried on Windows or macOS, or with a real CLI's run.

Where agents work, 2026-10-15 (**0.2.19**, published): the owner saw a
reply's path open another file or "not found", and asked that the irori agent's
folder be per workspace and a vault's work folder be in its contents
([ADR 044](decisions/044-where-agents-work.md)).
- `YourAiService` (`src/host/you.ts`) keeps `irori-agent-folders.json`;
  `folderOf`/`rootOf(id, workspace)` give the workspace's folder, `show` the one
  the window shows. Runs pass `input.workspace` (`src/agents/service.ts`); the
  shared Schema, routines and the environment use the default folder.
- `AgentPaths` (`src/host/agent-paths.ts`) answers `agentPathRoots` and
  `locateAgentPath`: candidates from `pathCandidates` (`src/domain/path-links.ts`),
  then a bounded search by name. `AgentMarkdown` asks it on click and offers
  several matches. `PathBase` of the irori column is its own id.
- `WorkFolders` (`src/host/work-folders.ts`) defaults to `<contents>/work`
  and moves `.irori/work` there.
- `IroriAgentFolderSection` (`src/app/IroriAgentFolder.tsx`) on the irori
  agent's screen and its setup.
- Verified by `npm run build`, `npm test` and `npm run test:ui`. No real CLI
  was run.

Routines from a form, 2026-10-15 (**0.2.18**, published as
[v0.2.18-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.18-preview.1)
by `publish.yml` run `38708411192` from the merge `c1ae19d`, 3:43 after it): the owner
asked how a routine's secrets are set, and found making a routine poor (a name
dialog, then `routine.yaml` by hand). See [ROUTINES](ROUTINES.md#making-one) and
ADR 016's "Stage 4 revised" ([ADR 016](decisions/016-routines.md)).
- `RoutineEditor` (`src/app/RoutineEditor.tsx`) edits the steps as a form or
  the text; `draftFromYaml`/`yamlFromDraft` (`src/domain/routine-file.ts`, now
  also holding `parseRoutine`) keep kept steps' comments. `createRoutine` takes
  the first text; `routineSource` lists the folder's files; `revealRoutine`
  opens the folder.
- `SecretsDialog` and `SecretDialog` (`src/app/RoutineKeys.tsx`, named without
  the word the workspace's read rule blocks) replace the list at the page's
  end; the header has シークレット.
- Verified by `npm run build`, `npm test` and `npm run test:ui`
  (`routines-ui-smoke`). Real keychains and a real CLI were not tried.

Published 2026-10-15: **0.2.17**, merged at the owner's request
([#243](https://github.com/DeL-TaiseiOzaki/irori/pull/243) as `5cbbe91` at 07:27:34 UTC).
`publish.yml` published it from its push run `38698886612`; the release was public at
07:30:04 (2:30), and the run's website and drift jobs passed.
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,234,496 / 141,863,589 / 175,402,485. The page offers 0.2.17.
- 0.2.16 (#242) was still open, so it needs a version above 0.2.17 to publish.

Routines in the saved environment, 2026-10-15 (**0.2.17**, published):
the owner asked what **環境を保存** keeps and that routines be kept too
([ADR 043](decisions/043-routines-in-the-environment.md)).
- `src/host/environment-routines.ts` packs the irori agent's routine folders
  into `routines.json` beside `environment.json` (text, base64, executable bit;
  about 900 KB in all) and adds a saved one where its folder is absent.
  `EnvironmentService` reads both files before writing either; the state names
  routines left out and the saved ones with `here`. `routineRuntimes` joined
  `environmentPreferences`.
- `AccountSync.tsx`: the restore dialog lists the saved routines; the account
  section names routines too large to save and saved ones a save would drop.
- Verified by `npm run build`, `npm test` (`tests/environment.test.ts`) and
  `npm run test:ui` (`account-ui-smoke` saves and restores a routine). Not tried
  with a real GitHub account.

Published 2026-10-14: **0.2.15**, merged at the owner's request
([#240](https://github.com/DeL-TaiseiOzaki/irori/pull/240) as `cc03813` at 21:09:40 UTC on 10-13).
`publish.yml` published it from its push run `38468471480`; the release was public at
21:11:14 (1:34), and the run's website and drift jobs passed.
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,229,888 / 141,855,686 / 175,398,353. The page offers 0.2.15.

Waiting folders and work folders, 2026-10-14 (**0.2.15**, published): on Windows
11 the owner's four Drive for desktop folders stayed `error` because irori
connected them before `J:` was mounted, and an agent worked in
`%TEMP%\irori-work` ([ADR 042](decisions/042-waiting-folders-and-work-folders.md)).
- `CloudService` (`src/cloud/service.ts`): a folder missing at its binding's
  path makes the connection `waiting` instead of `error`. `retry` looks again on
  a timer (5 s doubling to 2 min), from `connections()` and on window focus
  (`src/host/main.ts`), outside the queue, and links only when `mayLink` (no run
  or Git operation in the vault) allows. `refresh` → `relink` links a mounted
  connection again when its link or identity no longer checks out; something
  else at `contents/<name>` stays and is an error.
- `WorkFolders` (`src/host/work-folders.ts`): `.irori/work` with a `.gitignore`
  of `*` by default, or a chosen folder kept in `work-folders.json` in irori's
  data. Shown in the vault settings (作業フォルダ) and set with `irori work`.
  `prompts/work-folder.ts` tells both agents; `writeDecision` lets any agent of
  the run write in a handed vault's work folder.
- Verified by `npm run build`, `npm test` and `npm run test:ui`
  (`tests/local-folders.test.ts`, `tests/work-folders.test.ts`,
  `brain-settings-ui-smoke`). Not tried on Windows with Google Drive for
  desktop, or with a real CLI's run.

Published 2026-10-13: **0.2.14**, merged at the owner's request
([#238](https://github.com/DeL-TaiseiOzaki/irori/pull/238) as `df40849` at 13:59:38 UTC).
`publish.yml` published it from its push run `38409559282`; the release was public at
14:01:11 (1:33).
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,227,328 / 141,840,480 / 175,395,288. The page offers 0.2.14.

Paths in a reply open the file, 2026-10-13 (**0.2.14**, published): the owner
asked that a path a vault agent or the irori agent writes be a link that opens
the file on the page, as Claude Code and Codex do in VS Code.
- `writtenPath` and `locatePath` (`src/domain/path-links.ts`) read inline code
  and link destinations (`a.md#L12`, `/abs/a.md:12`, `file://`, Windows paths)
  and find the vault file. A relative path is read from the writing vault (a
  report's, from its vault; the irori agent's, from the vault on show); an
  absolute one from the innermost vault holding it. Inline code without a
  folder links only for knowledge-base extensions.
- `AgentMarkdown` renders them as `.path-link` buttons; `openPath` in
  `src/app/main.tsx` opens them and selects the line (`lineTarget`). A file
  irori cannot show is revealed in its folder, never launched.
- Verified by `npm run build`, `npm test` (`tests/path-links.test.ts`) and
  `npm run test:ui` (`harness-ui-smoke` clicks an inline-code path and an
  absolute link with a line). Not tried with a real CLI's reply, on Windows or
  on macOS.

Published 2026-10-13: **0.2.13**, merged at the owner's request
([#237](https://github.com/DeL-TaiseiOzaki/irori/pull/237) as `e61279f` at 05:07:27 UTC).
`publish.yml` published it from its push run `38349806817`; the release was public at
05:08:39 (1:12).
- Anonymous downloads matched `SHA256SUMS.txt`. Windows / Mac / `full.nupkg` bytes:
  176,224,768 / 141,835,500 / 175,393,072. The page offers 0.2.13.
- `main`'s CI run `38349806570` first ended cancelled: every UI smoke passed, then
  `website-smoke` stopped after its documentation check and the `verify` job hit its
  20-minute limit. Rerunning the failed job passed. The website was not changed by #237.
- Not tried with the owner's deck, on Windows or on macOS.

Slides and code files, 2026-10-13 (**0.2.13**, published): the owner
showed a template deck whose titles were cut off and a box drawn solid black,
and asked that `.py` and other files VS Code opens open in irori
([ADR 041](decisions/041-code-and-text-files.md)).
- `normalizeDeck` (`src/app/viewers/pptx-normalize.ts`) writes into a copy of
  each slide what it inherits from its layout, master and theme, and mends
  fills, before `pptx-to-html` reads it ([viewer libraries](libraries/file-viewers.md)).
  `SlidesView` lets text overflow its box at 1.2 spacing. `jszip` is now a
  direct dependency, `@xmldom/xmldom` a dev one for `tests/pptx-normalize.test.ts`.
- `opensInIrori` opens every file but a viewer format or `binaryFilePattern`;
  `readTextDocument` checks the bytes; `open` in `src/app/main.tsx` hands a file
  that is not text to its application.
- Verified by `npm run build`, `npm test` and `npm run test:ui`
  (`viewers-ui-smoke` with `tests/fixtures/viewers/inherited.pptx` and a `.py`).
  The owner's deck was not available; its symptoms were rebuilt in the fixture.

Published 2026-10-13: **0.2.11** and **0.2.12**, merged at the owner's request
([#231](https://github.com/DeL-TaiseiOzaki/irori/pull/231) as `2cdc79d` at 03:33:34 UTC,
[#235](https://github.com/DeL-TaiseiOzaki/irori/pull/235) as `e39970a` at 03:33:58).
#235 was stacked on #231 and retargeted to `main`; it was merged without waiting for
0.2.11 to be published. `publish.yml` published each from its push run:

| Version | Release public | Run |
| --- | --- | --- |
| [0.2.11](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.11-preview.1) | 03:34:54 (1:20) | `38342284860` |
| [0.2.12](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.12-preview.1) | 03:37:24 (3:26) | `38342316518` |

- Anonymous downloads matched `SHA256SUMS.txt` for both. Windows / Mac / `full.nupkg`
  bytes: 0.2.11 176,216,064 / 141,818,426 / 175,385,674; 0.2.12 176,221,184 /
  141,828,270 / 175,390,260. The page offers 0.2.12.
- The fallback run after main CI of `2cdc79d` (`38343290611`) failed at `decide`:
  `v0.2.12-preview.1` was already the latest tag and is not on that commit. Nothing
  was left unpublished; it is what merging the next PR before the previous preview
  is out leaves behind.
- Not tried on Windows or macOS, or with a real CLI.

The CLI's own commands, 2026-10-13 (**0.2.12**, published): the owner
asked that Claude Code's and Codex's commands and skills work through irori and
that the composer offer them on `/` ([ADR 040](decisions/040-cli-commands-and-skills.md)).
- `agentCommands` (`src/agents/commands.ts`, `CommandCatalog`): Claude Code's
  `supportedCommands()` from a session sent no message (`askClaude`, shared with
  the model list), Codex's `skills/list` (`askCodex`) after `compact` and
  `review`. Kept a minute per CLI version and folder.
- `useCommandMenu` (`src/app/CommandMenu.tsx`) shows the list above the box
  while the request is `/` and a name.
- `codex()` in `src/agents/service.ts`: `/compact` → `thread/compact/start`,
  `/review` → `review/start` inline (the `exitedReviewMode` text is the answer),
  a listed skill as `/name` or `$name` → a `skill` input item.
- Verified by `npm run build`, `npm test` (`tests/cli-commands.test.ts`) and
  `npm run test:ui` (`harness-ui-smoke` opens the list). No real CLI was run.

What a vault agent is told, 2026-10-13 (**0.2.11**, published): the
owner found the `irori` command's 2,000-character preamble on every request
wasteful and asked that the vault agent be told what irori is and which folders
are Knowledge and Contents ([ADR 039](decisions/039-what-a-vault-agent-is-told.md)).
- `vaultIntro` (`prompts/vault-intro.ts`) replaces `vaultCommandPreamble` and the
  separate connected-folders part; `vaultCommandPreamble` is now its short last
  paragraph. The service keeps its place in the request and chooses the whole
  text or `vaultIntroPointer` once the native session is known
  (`native[device].intro`, a digest like the shared Schema's).
- `iroriCommandPreamble` is shorter and has `iroriCommandPointer`; the handed
  vaults' lines name their knowledge and contents folders.
- `irori help` for a vault agent took over the file places the preamble listed.
- `cliCommand` (`src/agents/service.ts`): a request of the form `/name …` goes
  alone, so a CLI's own command (`/compact`, a Pi extension's) works; the old
  preamble had preceded it on every run with the command.
- Verified by `npm run build` and `npm test`. No real CLI was run.

Published 2026-10-13: **0.2.8**, **0.2.9** and **0.2.10**, merged one after another at
the owner's request ([#230](https://github.com/DeL-TaiseiOzaki/irori/pull/230) as `8ab51db`,
[#232](https://github.com/DeL-TaiseiOzaki/irori/pull/232) as `eeda029`,
[#233](https://github.com/DeL-TaiseiOzaki/irori/pull/233) as `5d09515`). #232 and #233 were
stacked on the previous branch and retargeted to `main` before their merges; each merge
waited for the previous preview to be published. `publish.yml` published every one by
itself, each with its drift check in step:

| Version | Merge (UTC) | Release public | Page deployed | Run |
| --- | --- | --- | --- | --- |
| [0.2.8](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.8-preview.1) | 02:43:19 | 02:44:36 (1:17) | 02:46:38 (3:19) | `38338238425` |
| [0.2.9](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.9-preview.1) | 02:47:17 | 02:48:41 (1:24) | 02:50:39 (3:22) | `38338563070` |
| [0.2.10](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.10-preview.1) | 02:51:54 | 02:53:50 (1:56) | 02:55:00 (3:06) | `38338929783` |

- Anonymous downloads matched `SHA256SUMS.txt` for all three. Windows / Mac /
  `full.nupkg` bytes: 0.2.8 176,215,040 / 141,847,532 / 175,385,009; 0.2.9
  176,216,064 / 141,827,755 / 175,385,071; 0.2.10 176,217,600 / 141,817,525 / 175,386,791.
  The page offers 0.2.10.
- Open [#231](https://github.com/DeL-TaiseiOzaki/irori/pull/231) also numbered itself 0.2.9
  and ADR 038; it needs a later version and ADR number before its merge.
- Not tried on Windows or macOS.

Copy path from every row, 2026-10-13 (**0.2.10**, published; built on 0.2.9,
PR #232): the owner asked for a right click on any file of any layer to copy its path,
as in Explorer or Finder ([ADR 036](decisions/036-explorer-as-file-manager.md), amendment).
- `ExplorerItems` (`src/app/EntryActions.tsx`) takes an optional explorer and orders
  open / create / rename-move-delete / copy path / show; `Tree` gives every row the
  menu and the ⋯ button. `SchemaList` rows with a file get it too.
- HostAPI `copyEntryPath` writes the full or vault-relative path with Electron's
  `clipboard`; it and `revealEntry` resolve the shared and irori agent Schema folders.
- Verified by `explorer-ui-smoke` (clipboard read back) and the CLI test desktop.
  Not tried on Windows or macOS.

Two vaults side by side, 2026-10-13 (**0.2.9**, published; built on 0.2.8's
workspace tabs, PR #230): the owner asked to open several vaults and drag files
between their knowledge ([ADR 038](decisions/038-vaults-side-by-side.md)). The owner
chose a horizontal split and asking before a move that breaks links.
- `SideBrainPanel` (`src/app/BrainPanel.tsx`) shows the vault beside: knowledge and
  contents trees with the same explorer. `main.tsx` keeps it in `side`, trades it
  with the vault on show when that one is chosen, and remembers it per tab.
- `Tree` accepts a knowledge entry from the other vault (`Explorer.moveFrom`).
  `moveFromVault` asks `vaultMoveLinks` (`brokenLinks` in `src/domain/vault-move.ts`)
  and shows the dialog when links would break; `carryToVault` calls `moveToVault`.
- The host's `FileService.moveAcross` renames (or copies and trashes between
  volumes), copies a note's managed images and moves kept drafts;
  `moveFolderComments`/`moveNoteComments` take the destination vault.
- Not carried: material IDs and person-line records. `irori move` stays in one vault.
- Verified by `tests/vault-move.test.ts`, `vault-split-ui-smoke` and a pass on the CLI
  test desktop (a linked note: dialog with one broken link, then moved). Not tried on
  Windows, macOS or between volumes.

Workspaces as tabs, 2026-10-13 (**0.2.8**, published): the owner asked to
open several workspaces at once, tab-like ([ADR 037](decisions/037-workspace-tabs.md)).
The owner chose a strip along the window's top and Home as the new-tab page.
- `src/app/WorkspaceTabs.tsx` draws the strip above `.app-body` and above the
  start screen while tabs are open; `src/domain/workspace-tabs.ts` keeps their
  order (`openTab`, `closeTab`, `replaceTab`) and the vaults only one tab has
  (`onlyIn`).
- `openWorkspace` remembers where the tab on show was left (`tabViews`: level,
  Overview view, vault, note) and restores the tab it opens. It no longer
  disconnects the previous workspace's clouds; closing a tab releases those of
  vaults no other tab has.
- Home (`leaveWorkspace`) shows the start screen without cancelling runs.
  `leave` handles Home, a switch and a close; the dialog (`leaving`) asks while a
  terminal of the tab on show is open, and before a close cancels runs: vault
  scopes only that tab has, and the irori agent's running conversations of that
  workspace (`agentConversations(you, workspace)` then `cancel(you, id)`).
- The status bar's workspace button is gone. The start screen disables removing a
  workspace open as a tab and a vault one of them has.
- Verified by `tests/workspace-tabs.test.ts` and `overview-ui-smoke` (a second
  tab while agents run and wait, a refused close, a close that stops nothing),
  plus a manual pass on the CLI test desktop (a note restored after switching).
  Not tried on Windows or macOS.

Files of any size, 2026-10-13 (**0.2.7**, published): the owner hit
"Not added, over 100 MiB" dropping a large deck into contents and asked for
no size limit ([ADR 036](decisions/036-explorer-as-file-manager.md)).
- `bringIn` (`src/app/main.tsx`) sends the first 16 MiB with `createEntry`
  (`size` announces the rest) and the remaining pieces with `appendEntry`;
  `discardEntry` removes a copy that failed. The host keeps the file open
  under a random id (`src/host/entries.ts`) and closes it when the announced
  size is written; a piece past it removes the file.
- The 100 MiB viewer limit (`viewerByteLimit`) is unchanged: it bounds what
  irori itself shows, not what a vault holds. The 2,000-file drop limit stays.
- A copy interrupted by quitting irori leaves a short file.
- Verified by `npm run build`, `npm test` and `explorer-ui-smoke` (a 120 MiB
  drop, compared byte for byte) on Linux. Not tried on Windows or macOS.
- Published 2026-10-13 at the owner's request: [#228](https://github.com/DeL-TaiseiOzaki/irori/pull/228)
  merged as `0e81a6a` at 01:03:37 UTC. The push's `publish.yml` run
  `38330300610` reused the pull request's packages (run `38329622851`):
  [v0.2.7-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.7-preview.1)
  public 01:06:17 (2:40), page 01:07:20 (3:43), drift green 01:07:30.
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,214,528 bytes,
  Mac 141,849,476 bytes and `irori-0.2.7-full.nupkg` 175,383,346 bytes; the
  live page offers the 0.2.7 installers.

Published 2026-10-12: **0.2.6** ([#226](https://github.com/DeL-TaiseiOzaki/irori/pull/226),
a new device starts in English) merged at the owner's request as `dc4315b`.
`publish.yml` published it by itself from the pull request's run `38263387209`,
whose test merge had `dc4315b`'s tree (run `38265505690`: release, page with a
generated manifest, drift in step). This is the first automatic use of that path.
- Merge 14:47:40 UTC, release public 14:48:59 (1:19), page deployed 14:50:11
  (2:31).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,213,504 bytes,
  Mac 141,850,724 bytes and `irori-0.2.6-full.nupkg` 175,381,461 bytes.
- Not tried on Windows or macOS.

English first, 2026-10-12 (**0.2.6**, published): the owner asked for
English as the default interface language ([ADR 011](decisions/011-interface-language.md)).
- A new device's record defaults to `en` (`src/host/settings.ts`,
  `src/app/device-settings.ts`). An installation with a saved language keeps
  it; every save writes the language, so only a device that never saved
  anything, or whose record is damaged and falls back to every default, changes.
- `src/domain/i18n.ts` still starts in Japanese, the source text; both
  processes apply the device language before showing anything.
- UI smokes choose Japanese first through `tests/fixtures/japanese-interface.ts`;
  `language-ui-smoke` checks the English first launch and both restarts, and
  `editor-assistance-ui-smoke` reads its damaged-record launch in English.
- In the full local `test:ui` run, `knowledge-ui-smoke` failed once at its Drive
  recovery file (ENOENT while polling); it passed twice alone, and nothing in it
  depends on the language.
- Verified by `npm run build`, `npm test` and `npm run test:ui` on Linux. Not
  tried on Windows or macOS.

Published 2026-10-12: **0.2.5** ([#222](https://github.com/DeL-TaiseiOzaki/irori/pull/222),
whole folders dropped from the file manager) merged at the owner's request as
`e76f209`. It is the first preview published by `publish.yml` with no hand
dispatch: run `38249205721` (after main's CI `38248567494`) released
[v0.2.5-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.5-preview.1),
deployed the page with a generated manifest and ran the drift check, in step.
- Merge 12:21:52 UTC, main's CI done 12:28:03 (6:09 with packaging beside
  verify), release public 12:29:47 (7:55), page 12:31:33 (9:41).
- The faster path missed: the push's own run `38248567848` failed in `decide`
  two seconds after the merge. The pull request lookup exited 1 and its reason
  was lost in `$(...)`; the same lookup found run `38246931584` a minute later.
  [#225](https://github.com/DeL-TaiseiOzaki/irori/pull/225) prints the reason,
  asks three times and otherwise leaves the release to main's run.
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,212,992 bytes,
  Mac 141,851,762 bytes and `irori-0.2.5-full.nupkg` 175,382,539 bytes.
- Not tried on Windows or macOS or with a real file manager drop.

Published 2026-10-12: **0.2.4** ([#223](https://github.com/DeL-TaiseiOzaki/irori/pull/223),
faster publishing; it also carries 0.2.2's explorer changes, never published on
their own) merged at the owner's request as `37408d9`. It is published as
[v0.2.4-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.4-preview.1)
by release run `38245938880` from the pull request's run `38244393093`, whose
test merge had `37408d9`'s tree, without waiting for main's run. Website run
`38246213364` generated the manifest; drift run `38246439692` is in step.
- Merge 11:56:34 UTC, release public 11:58:26 (1:52), page deployed 12:00:53
  (4:19), against 14 and 31 minutes for 0.2.0 and 0.2.1. Both dispatches were
  by hand; the owner had `IRORI_AUTO_PUBLISH=on` set afterwards (12:19 UTC).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,214,016 bytes,
  Mac 141,851,385 bytes and `irori-0.2.4-full.nupkg` 175,382,046 bytes.
- Not tried on Windows or macOS.

Faster publishing, 2026-10-12 (**0.2.4**): the owner asked
why a release took so long after a merge. Measured on 0.2.0 and 0.2.1: about 31
minutes from merge to the page (14 to the release). 24 of those were two more
runs of `app.yml`: `main` rebuilding the source its pull request had already
packaged (the trees were identical for 0.1.99 to 0.2.2), and the manifest pull
request. Changes, with the owner's agreement on all four:
- `release.yml` accepts the merged pull request's run when its test merge has
  `main`'s exact tree (`scripts/release-source.ts`); otherwise `main`'s run.
- `website.yml` writes `website/releases.json` from the published release
  (`website/manifest.ts`); no manifest pull request.
- `app.yml` packages alongside verify, and no longer cancels `main`'s runs.
- `publish.yml` publishes a due merge by itself (release, page, drift check)
  once the repository variable `IRORI_AUTO_PUBLISH` is `on`. The owner
  reviewed its write permissions and approved the merge.
- `release-policy.ts due` reports whether a commit is due a release. The list
  of paths that do not ship gained only `scripts/release-source.ts`, release
  tooling the build never reads.
- Verified by `npm run build`, `npm test` and dry runs of `release.yml` and
  `website.yml` on the branch. The automatic path runs only from `main` and
  cannot be tried before merge.

Published 2026-10-12: **0.2.1** ([#217](https://github.com/DeL-TaiseiOzaki/irori/pull/217),
less work behind the same screens: composer typing, irori mode streaming, one
bridge subscription for the renderer's listeners; nothing on screen changes)
merged at the owner's request as `5235b15`. It is published as
[v0.2.1-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.1-preview.1)
by release run `38206579080` from main's successful CI run `38205671421`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,206,848 bytes,
  Mac 141,844,720 bytes and `irori-0.2.1-full.nupkg` 175,376,329 bytes.
  The website manifest now offers 0.2.1.
- Not profiled. Not tried with real CLIs, on Windows or on macOS.

Folder drops, 2026-10-12 (**0.2.5**, published; written as 0.2.3 and
renumbered after 0.2.4 was published, carrying 0.2.2's changes): the owner asked for drag-and-drop uploads into
Knowledge and Contents. `src/app/dropped.ts` reads dropped folders whole
(hidden entries skipped, 2,000 files per drop); a brought-in folder takes a free
name like a file; a closed folder opens after 700 ms under a drag; the status
line counts progress.

Explorer as a file manager, 2026-10-12 (**0.2.2**, published with 0.2.4): the
owner asked for Knowledge and Contents to make folders and any file, as
Explorer or Finder do ([ADR 036](decisions/036-explorer-as-file-manager.md)).
- One menu (right click or ⋯) makes notes, files and folders, brings files in,
  renames, moves, deletes and shows an entry in the file manager. Rows drag
  onto folders; files dropped from the file manager are copied in.
- `createEntry`/`moveEntry`/`trashEntry`/`revealEntry` replace the cloud-only
  entry calls. A Knowledge move that is not a note's goes through `carryMove`
  (extracted from the layer folder rename) for links, comments, drafts and
  records; `irori move` uses the same path for files and folders.
- Verified by `tests/explorer-entries.test.ts` and `scripts/explorer-ui-smoke.ts`
  on Linux. Not tried on Windows or macOS or with a real file manager drop.

Lighter without UI change, 2026-10-12 (**0.2.1**): the owner asked for safe
speed-ups that change nothing on screen. Three code-reading audits (renderer,
host, agents) and an independent risk review chose these:
- App reads the vault composer's draft without subscribing (`useDraft(..., { watch: false })`),
  so typing re-renders only the column.
- `useBrainAi` applies streamed events once per frame. A snapshot or a `done`
  takes the held events first, as one-by-one updates did.
- `src/domain/event-hub.ts` makes one `onEvent` subscription across the bridge
  for the renderer's listeners. `UpdateNotice` keeps its injected host.
- Smaller fixes: `PageEditor` splits the page once, `PageProperties` memoises
  its parse, there is one shared `Intl.Segmenter`, and startup validation
  resolves each vault's contents once.

Considered and left out as unsafe or not worth it:
- A smaller host snapshot window: it moves requests whose status line falls
  outside 400 events.
- Recursive `fs.watch` instead of chokidar: event delivery differs on
  macOS/Windows, which CI does not run.
- Throttled editor serialisation: it reintroduces the quick save/undo race.
- Skipping `ps` in `killTree` for an exited child: it leaks detached
  grandchildren.
- Fewer fsyncs for conversations and drafts: durability after power loss.
- git status memoisation, keeping the search index open, the routines review
  cache, an IPC trust memo, and the `MagnetTabs`/map animation changes, whose
  timing could differ slightly.

Nothing was profiled.
Published 2026-10-12: **0.2.0** ([#216](https://github.com/DeL-TaiseiOzaki/irori/pull/216),
a vault's knowledge folder can be its root, [ADR 035](decisions/035-knowledge-at-the-vault-root.md))
merged at the owner's request as `23d9748`. The owner chose this release to
close the 0.1 series, so it carries 0.2.0 instead of 0.1.100. It is published
as [v0.2.0-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.2.0-preview.1)
by release run `38203575869` from main's successful CI run `38202689943`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,207,872 bytes,
  Mac 141,845,358 bytes and `irori-0.2.0-full.nupkg` 175,376,634 bytes.
  The website manifest now offers 0.2.0.
- irori-templete #16 (its bundle at the repository root) was merged after
  the release as `3d56655`.
- [#218](https://github.com/DeL-TaiseiOzaki/irori/pull/218) retook the README,
  website and Open Graph screenshots on 0.2.0.

Published 2026-10-12: **0.1.99** ([#214](https://github.com/DeL-TaiseiOzaki/irori/pull/214),
irori agent threads side by side in irori mode and kept per workspace, a
stopped thread takes the next instruction, [ADR 034](decisions/034-irori-mode-threads.md))
merged at the owner's request as `31b9903`, and is published as
[v0.1.99-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.99-preview.1)
by release run `38158919978` from main's successful CI run `38158080226`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,205,312 bytes,
  Mac 141,829,942 bytes and `irori-0.1.99-full.nupkg` 175,373,694 bytes.
  The website manifest now offers 0.1.99.
- Owner checks remain: real Claude Code and Codex threads at once in irori
  mode, and whether one conversation still shows in every workspace.

Knowledge at the vault's root, 2026-10-12 (**0.2.0**, [ADR 035](decisions/035-knowledge-at-the-vault-root.md)):
`knowledge: "."` in `.irori/scope.json` makes the vault's root its knowledge
folder (`knowledgeFolder()` returns `''`; join and test paths with `inFolder`
and `underFolder`). `irori layer <vault> knowledge .` and **vault のルート** in
the settings move the knowledge folder's entries to the root, refusing taken,
Schema or contents names; naming a folder again moves the top-level knowledge
entries back. Links, rooted `sources`, comments, drafts, material IDs,
person-line records and notes.json follow through `LayerMove`. The graph index,
OKF check and folder indexes work from the root, and a first registration of a
folder with an OKF root `index.md` and no `Knowledge_Base/` declares `.`.
irori-templete's move to this layout follows the release.

Threads in irori mode, 2026-10-12 (**0.1.99**, [ADR 034](decisions/034-irori-mode-threads.md)):
irori mode shows the irori agent in up to four columns of the dock's kind, so
its threads run side by side. A closed column's running thread comes back as a
tab. Its columns, tabs and conversations on show are kept per workspace, and the
host refuses to show a named irori agent conversation of another workspace.
Sending to a thread whose queue 停止 paused lets the queue go on, in a vault
column and from irori mode's vault list too. `YourAiPanel` is gone. Host fixes:
`YourAiService.folders()` tolerates a folder another run just made, and
`WorkspaceService.update` reads and saves a workspace in one step for `irori`.
The owner's report of one conversation in every workspace (Claude Code and
Codex) was not reproduced with protocol fixtures through the home screen, a
restart, the dock or a CLI change. Owner checks remain: real CLIs, and whether
the report still occurs. Routine steps of the irori agent still wait for any of
its runs (owner undecided).

Published 2026-10-12: **0.1.98** ([#212](https://github.com/DeL-TaiseiOzaki/irori/pull/212),
hibachis are vaults and a vault's agent is named after it, hand-off on Pi and
Hermes Agent through `irori call`, [ADR 033](decisions/033-vaults.md)) merged at
the owner's request as `a2e94b1`, and is published as
[v0.1.98-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.98-preview.1)
by release run `38156867675` from main's successful CI run `38156102890`
(verify plus Linux, Windows and macOS packages). irori-templete #15 renamed
its README to match.
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,208,384 bytes,
  Mac 141,837,605 bytes and `irori-0.1.98-full.nupkg` 175,375,790 bytes.
  The website manifest now offers 0.1.98.
- Owner checks remain: a device with data from an earlier version renamed on
  first start, and real Pi or Hermes Agent handing work over with `irori call`.

Hibachis are vaults, 2026-10-11 (**0.1.98**, [ADR 033](decisions/033-vaults.md)):
the owner renamed a hibachi to a vault, and a vault's agent to
`<vault name> agent`. The rename covers the app, website, prompts, `irori` command and code
with no alias; the hand-off on Pi and Hermes Agent is now `irori call`. A
one-time migration at start renames this device's records and the irori agent's
folder, and old saved environments and `routine.yaml` files are renamed when
read. Entries below keep the name of their time.

Published 2026-10-11: **0.1.97** ([#210](https://github.com/DeL-TaiseiOzaki/irori/pull/210),
a Codex run ends only with its own thread's turn, so a sub-agent or forked
thread finishing no longer stops the irori agent or a hibachi agent, and a
sub-agent's words stay out of the reply) merged at the owner's request as
`1693074`, and is published as
[v0.1.97-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.97-preview.1)
by release run `38144892600` from main's successful CI run `38144009003`
(verify plus Linux, Windows and macOS packages). A second dispatch for the same
tag (`38144902730`) stopped at its existing-tag check and published nothing.
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,202,752 bytes,
  Mac 141,827,218 bytes and `irori-0.1.97-full.nupkg` 175,372,196 bytes.
  The website manifest now offers 0.1.97.
- The PR's first CI run failed once in `routines-ui-smoke` (the Collect row's
  「変更あり」 label within 5 s); its rerun and two local runs passed.
- Owner check remains: a real Codex conversation that starts sub-agents keeps
  running until the parent's own turn ends.

Published 2026-10-11: **0.1.96** ([#208](https://github.com/DeL-TaiseiOzaki/irori/pull/208),
attachments, dictation and questions as choices in the agent chat,
[ADR 032](decisions/032-chat-attachments-dictation-questions.md)) merged at the
owner's request as `bcab916`, and is published as
[v0.1.96-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.96-preview.1)
by release run `38129353146` from main's successful CI run `38128636898`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,205,824 bytes,
  Mac 141,824,565 bytes and `irori-0.1.96-full.nupkg` 175,374,024 bytes.
  The website manifest now offers 0.1.96.
- Owner checks remain: real Claude Code and Codex shown an image and asking a
  question, macOS 音声入力 from the microphone, and Windows voice typing (Win+H).

Published 2026-10-11: **0.1.95** ([#206](https://github.com/DeL-TaiseiOzaki/irori/pull/206),
agents do through irori what the person does in irori, [ADR 031](decisions/031-agents-use-what-irori-does.md),
and irori mode's header fits a narrow pane) merged at the owner's request as
`dd28551`, and is published as
[v0.1.95-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.95-preview.1)
by release run `38117839427` from main's successful CI run `38117180653`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,194,560 bytes,
  Mac 141,837,204 bytes and `irori-0.1.95-full.nupkg` 175,363,120 bytes.
  The website manifest now offers 0.1.95.
- Owner checks remain: the installed Windows and Mac builds, a hibachi agent
  using `irori move`/`comment` with a real CLI, and the header at narrow widths.

Chat attachments, dictation and questions, 2026-10-11 (**0.1.96**, [ADR 032](decisions/032-chat-attachments-dictation-questions.md)):
the owner asked for Claudian's chat features: attaching images and any file,
voice input, and proper choices when Claude Code or Codex asks a question.
- `AttachmentStore` keeps files in `<data>/attachments/<id>/<name>`.
  `stageAttachment`, `discardAttachment`, `attachmentImage` and
  `openAttachment` are on the HostAPI. `StartRun.attachments` carries the
  references, and the person's event keeps them in `events.jsonl`.
- `attachedFiles` names each path in the request. Images also go to Claude Code
  (image blocks plus `--add-dir`), Codex (`localImage`), OpenCode (file parts)
  and Pi (RPC `images`).
- `dictate()` starts the system's dictation: `startDictation:` on macOS, Win+H
  through PowerShell on Windows. The owner chose this over a bundled Whisper
  or an API key. The button is hidden on Linux.
- `Question` keeps header, option descriptions/previews, other, secret,
  multiline and optional. MCP elicitation from Claude Code and Codex becomes
  questions (`src/domain/questions.ts`).
- Open: real CLI runs, macOS dictation and Windows voice typing.

Agents use what irori does, 2026-10-11 (**0.1.95**, [ADR 031](decisions/031-agents-use-what-irori-does.md)):
the owner said the irori agent and the hibachi agents should be able to use
everything irori offers. A review found the hibachi agent had no `irori` command,
and neither agent could move notes with their links, comment, or update indexes.
- Every hibachi agent run has the `irori` command, limited to its own hibachi
  (`SetupContext.hibachi`). The irori agent's forms (`clone`, `create`, `add`,
  `workspace`, `remove`, `run`) and other hibachis are refused.
- New forms for both agents:
  - `move` uses `moveNoteCarrying`, shared with the HostAPI's `moveNote`;
  - `trash`;
  - `comment`, signed as the agent;
  - `resolve` (`resolveNoteComment`);
  - `index`;
  - `set --color/--icon`.
- Agents are told: the hibachi agent through `hibachiCommandPreamble`; the
  irori agent through its preamble, `irori-guide` and new sub-agent definitions.
- What stays with the person: secret values, a routine's first review, accounts,
  updates and agent permissions.
- The irori mode header stays on one line: container queries on `.overview-main`
  hide the count at 760px and turn labels into icons at 620px. Each label stays
  as its control's accessible name. The owner reported tab labels wrapping
  letter by letter.
- Open: no real CLI run yet.

Published 2026-10-09: **0.1.94** ([#200](https://github.com/DeL-TaiseiOzaki/irori/pull/200)
0.1.92, routines open without a Keychain prompt on macOS;
[#201](https://github.com/DeL-TaiseiOzaki/irori/pull/201) 0.1.93, the irori agent
starts a reviewed routine with `irori run`, never seeing its secrets;
[#203](https://github.com/DeL-TaiseiOzaki/irori/pull/203) 0.1.94, the irori agent's
conversations kept per workspace) merged at the owner's request as `545577d`,
`27ee3ac` and `85ef2f2`, and published together as
[v0.1.94-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.94-preview.1)
by release run `37913998823` from main's successful CI run `37912840734`
(verify plus Linux, Windows and macOS packages). 0.1.92 and 0.1.93 were not
published on their own; their notes are in `docs/releases/`.
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,191,488 bytes,
  Mac 141,832,016 bytes and `irori-0.1.94-full.nupkg` 175,358,858 bytes.
  The website manifest now offers 0.1.94.
- Owner checks remain: the installed Mac build opening routines without the
  Keychain prompt, asking the irori agent to run a routine with a real CLI, and
  switching workspaces with irori agent history.

Published 2026-10-09: **0.1.91** ([#202](https://github.com/DeL-TaiseiOzaki/irori/pull/202),
moving in from other tools with the irori agent, [ADR 030](decisions/030-moving-in-with-the-irori-agent.md))
merged at the owner's request as `789f45b`, and is published as
[v0.1.91-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.91-preview.1)
by release run `37909583554` from main's successful CI run `37908295105`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,189,952 bytes,
  Mac 141,818,859 bytes and `irori-0.1.91-full.nupkg` 175,357,685 bytes.
  The website manifest now offers 0.1.91.
- 0.1.90 was never published: #200 was renumbered to 0.1.92 (and #201 to
  0.1.93, #203 to 0.1.94) after #202 merged first.
- Owner checks remain: the installed Windows and Mac builds, and a real move
  from an Obsidian vault or orca with a real CLI.

irori agent history per workspace, 2026-10-09 (**0.1.94**): the owner asked that the
irori agent's conversations be kept per workspace and the hibachi agent's per hibachi.
- Hibachis already had one history each; the owner kept it in the one conversations
  folder rather than a folder inside each hibachi.
- `conversationMeta.workspace` records the workspace an irori agent conversation began
  in (from `StartRun.workspace`, and the routine's workspace for an agent step).
  `ConversationStore` list, latest, current, queue and pending take a workspace and
  keep the irori agent's to it; `ensure` refuses continuing one elsewhere.
- `agentConversations`, `agentConversation`, `createConversation` and
  `startNextQueued` take an optional workspace id; the renderer passes the open one,
  and an irori column's requests now carry `workspace` too (before, hibachis the
  irori agent registered from a dock column joined no workspace). Opening another
  workspace drops the irori agent's tabs on show. A named conversation is still read
  wherever it is kept, so a routine record opens its step's conversation.
- Conversations from before have no workspace and show in no workspace (owner: not
  carried over); they stay on disk.

The irori agent runs routines, 2026-10-09 (**0.1.93**): the owner asked that the
person can tell an agent "run this routine", with the keys kept from the agent.
- `irori run <routine> [--hibachi <hibachi>]` on the irori agent's command calls
  `RoutineService.run` without a digest, so only a routine reviewed on this device
  and unchanged since starts; otherwise it names the missing secret, the review
  or the problem for the person to handle on the routines page (ADR 016 D6).
- It returns at once. Agent steps that need the irori agent wait for the request
  that started the run to end, so they cannot deadlock on it.
- Secrets still go only to `run` steps inside the host. The command reports that
  the run started; `irori routines` now adds "running now" or the last run's
  state and end time, never output. A routine's own agent steps and requests
  from no workspace are refused.
- Steps naming no CLI use the CLI and model of the irori agent's request.
- Hibachi agents have no `irori` command and cannot start routines; the person
  asks the irori agent.

Keychain prompt on routines, 2026-10-09 (**0.1.92**): the owner reported that opening
routines on macOS asked for the login password for "irori Safe Storage".
- Cause: listing secrets called `safeStorage.isEncryptionAvailable()`, which on macOS
  reads the key from the Keychain. The app is ad-hoc signed, so the Keychain does not
  recognise each build as the item's owner and asks for the password.
- On macOS `secureStorageAvailable` no longer calls it; the Keychain is only touched
  when a secret is saved or handed to a step. A refused Keychain on saving reports the
  device as lacking one instead of Electron's encryption error.
- Saving or using a secret still asks once per build until Developer ID signing.

Moving in with the irori agent, 2026-10-09 (**0.1.91**, [ADR 030](decisions/030-moving-in-with-the-irori-agent.md)):
the owner asked for people coming from Obsidian, orca or other tools to move in
agentically from irori mode, with the agent asking the person rather than
following rules, and knowing everything irori can do.
- Standard skills `irori-guide` (each capability, and whether the agent uses
  the command, writes a file, or the person acts in irori) and `move-to-irori`
  (look read-only, ask in rounds, write `moves/<date>.md`, wait for a yes,
  carry out, report). `irori-setup` points at both.
- `irori` command: `layer` (ADR 024's rename; `--also` declares an existing
  folder as contents in place, `FileService.declareContents`), `set`,
  `workspace`, `disconnect`, `remove [--trash]`; `list` shows layers,
  connections and workspaces. They wait for the hibachi's own agent only, and
  refuse during Git work or connection setup (`remove` also during a routine).
- Open: not tried with a real CLI, vault or orca data; taking back an `--also`
  contents folder has no command.

Published 2026-10-08: **0.1.89** ([#198](https://github.com/DeL-TaiseiOzaki/irori/pull/198),
irori mode's own terminal in the irori agent's folder, and home reachable from
anywhere) merged at the owner's request as `cff50b3`, and is published as
[v0.1.89-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.89-preview.1)
by release run `37749666965` from main's successful CI run `37748514168`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,177,664 bytes,
  Mac 141,804,900 bytes and `irori-0.1.89-full.nupkg` 175,345,694 bytes.
  The website manifest now offers 0.1.89.
- The PR's first CI run failed in `routines-ui-smoke` (line 287, **変更あり**), the
  same failure main's run `37713027054` had before this change; a rerun passed.
- Owner checks remain: the installed Windows and Mac builds, and irori mode's
  terminal with the shells there.

Published 2026-10-08: **0.1.88** ([#196](https://github.com/DeL-TaiseiOzaki/irori/pull/196),
settings on the start screen, so the environment can be saved before opening a
workspace) merged at the owner's request as `88dca0b`, and is published as
[v0.1.88-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.88-preview.1)
by release run `37710982525` from main's successful CI run `37709804336`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,176,640 bytes,
  Mac 141,799,439 bytes and `irori-0.1.88-full.nupkg` 175,344,703 bytes.
  The website manifest now offers 0.1.88.
- Owner checks remain: the installed Windows and Mac builds, and saving the
  environment from the start screen with a real GitHub account.

irori mode terminal and home, 2026-10-08 (**0.1.89**): the owner reported that the
terminal could not be used in irori mode and that home could not be reached from it.
- Cause: the terminal drawer lives in the hibachi's stage, which is `inert` and
  hidden under irori mode; **ターミナル** started a shell in the last hibachi out of
  sight, and that open terminal (like any run or unsaved note) disabled home.
- irori mode, routines and the irori agent screen have their own `TerminalDrawer`
  in the app body's second grid row. `TerminalService` takes the irori agent's id
  (owner's choice: its folder, not the last hibachi's) and refuses it until the
  folder exists. The drawer stays mounted, hidden, while a hibachi is on show.
- Home is disabled only while connecting or during Git work. `leaveWorkspace`
  saves the note, and with agents running or a terminal open asks first, then
  cancels those runs and closes the terminals (owner's choice: confirm and stop).

Settings on the start screen, 2026-10-08 (**0.1.88**, [#196](https://github.com/DeL-TaiseiOzaki/irori/pull/196)): the owner noted that
the settings, and with them **環境を保存** (ADR 026), could only be reached after
opening a workspace, although the save covers every workspace on the device.
- `Settings` takes `start`: the start screen's footer shows it as a **設定**
  button beside the language switch, opening upward. There it leaves out Schema
  (`onSchema` is optional and needs a workspace) and updates (the footer already
  shows them).
- `Startup` receives `hibachiAgent`, `onHibachiAgent` and `onRestored` from
  `main.tsx`. Both the start screen's restore button and the settings' restore
  call the window's `environmentRestored`, so a restored hibachi agent choice
  reaches the window, then reload the workspace list.
- `Settings` follows `useLanguage()`: the start screen's switch changes the
  language beside the open settings, and their label had kept the old one.
- `account-ui-smoke` saves from the start screen before opening a workspace and
  finds the saved state in the rail's settings afterwards.

Published 2026-10-08: **0.1.87** ([#193](https://github.com/DeL-TaiseiOzaki/irori/pull/193),
categories of your own and no category areas on the irori mode map,
[ADR 029](decisions/029-free-categories.md)) merged at the owner's request as
`f2af45e` together with irori-templete
[#14](https://github.com/DeL-TaiseiOzaki/irori-templete/pull/14) (ADR 007, `23ca9c4`),
and is published as
[v0.1.87-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.87-preview.1)
by release run `37661573075` from main's successful CI run `37659921133`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,177,664 bytes,
  Mac 141,801,562 bytes and `irori-0.1.87-full.nupkg` 175,345,006 bytes.
  The website manifest now offers 0.1.87.
- Owner checks remain: the installed Windows and Mac builds, and a real knowledge
  base with a category of its own (0.1.86 and earlier cannot open it).

Categories of your own, 2026-10-08 (**0.1.87**, [ADR 029](decisions/029-free-categories.md),
[#193](https://github.com/DeL-TaiseiOzaki/irori/pull/193)): the owner asked for categories beyond personal, team and organization.
- `Category` is a string (`src/domain/types.ts`); `categoryText` in `domain/brains.ts`
  validates it (1–40 characters, one line, no edge spaces) for `scope.json`, the
  HostAPI requests and the `irori` command. `presetCategories` keeps the three with
  their localized names and icons; `categoryValue` maps a preset's Japanese or
  English name to the preset, `categoryChoices` offers presets then the workspace's
  own, `categoryIcon` gives others a tag.
- `CategoryField` (input with a datalist) replaces the registration select and the
  settings segments. Empty is no category in the settings and `personal` at
  registration.
- The irori mode map no longer groups by category (owner, 2026-10-08): `mapLayout`
  places hibachis in the workspace's order, four to a row, and returns no groups;
  `.map-group` and the legend's 分類ごとのまとまり are gone.
- Verified: `npm run build`, `npm test` (509 tests: 504 passed, 5 skipped, 0 failed;
  new tests in `brains`, `space-settings`, `overview`, `irori-command`), and all 30
  UI suites (`brain-settings` types `研究室`, then `Team`; `overview` finds no
  category areas). Not verified: Windows and macOS, a real knowledge base.
- irori-templete [#14](https://github.com/DeL-TaiseiOzaki/irori-templete/pull/14)
  (ADR 007) gives a category of the scope's own the personal discipline in lint and init.

Published 2026-10-08: **0.1.86** ([#192](https://github.com/DeL-TaiseiOzaki/irori/pull/192),
generated folder indexes, [ADR 028](decisions/028-generated-indexes.md)) merged at
the owner's request as `8d131b5` together with irori-templete
[#13](https://github.com/DeL-TaiseiOzaki/irori-templete/pull/13) (one layout,
ADR 006, `1b17e19`), and is published as
[v0.1.86-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.86-preview.1)
by release run `37647491306` from main's successful CI run `37645927734`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,174,080 bytes,
  Mac 141,797,048 bytes and `irori-0.1.86-full.nupkg` 175,342,100 bytes.
  The website manifest now offers 0.1.86.
- The template's index rule and irori's generator were checked against each
  other: a disposable knowledge base made from irori-templete `feat/one-layout`
  gave byte-identical indexes from irori and from an independent implementation
  of the rule, and a second update wrote nothing.
- Owner checks remain: the installed Windows and Mac builds, a real knowledge
  base from the template, and pulling a renamed layer on a second device.

Generated folder indexes, 2026-10-07 (**0.1.86**, [ADR 028](decisions/028-generated-indexes.md),
[#192](https://github.com/DeL-TaiseiOzaki/irori/pull/192)):
the owner approved irori-templete's one layout (`journal/`, `wiki/`, `ontology/`)
on the principle that what follows from the pages is generated by irori and
committed by the person, and kept `.irori/ontology.json` declarations.
- **Folder indexes** (`src/domain/folder-index.ts`, `GraphIndexService`): in an
  OKF bundle (root `index.md` with `okf_version`, readable `.property/property.json`)
  **索引を更新** / **索引を作成** writes every folder's `index.md` with the graph
  module, or alone when a declaration exists. Folders with a page in or below
  them get one; `# Folders` also lists subfolders that already have an index
  (the template's `journal/` before its first entry). The format, escaping and
  percent-encoding follow the template's **Indexes** rule; root frontmatter and
  folder descriptions are kept, other prose is not. The status adds
  `indexes: { folders, added, changed }`, shown under the graph line. Submodule
  folders (holding `.git`), nested hibachis, hidden folders and `ontology/` are
  left out. A folder link (`name/`) now opens that folder's `index.md`.
- **Root `README.md` is Schema** (`classify`, `isRootReadme`): no properties
  block, not searched, shown in the Schema section, not a layer folder name.
- **Pulled `.irori/scope.json`**: taken when it keeps the `scopeId`, passes the
  rename/registration checks (`FileService.incomingDeclarationProblem`) and this
  side did not change it since the merge base; then `reloadDeclaration` and a
  `hibachis` event update the window. Otherwise refused as before.
- Measured on 2,000 pages in 40 folders: first check 1.09 s, repeated 69 ms,
  update 142 ms, no event-loop gap over 33 ms.
- Verified: `npm run build`, `npm run format:check`, `npm test` (507 tests,
  502 passed, 5 skipped; new `folder-index` tests and a Git test pulling accepted
  and refused declarations through a local remote) and all 30 UI suites with
  `xvfb-run -a npm run test:ui` (`ontology-ui-smoke` presses **索引を更新** once
  for folder indexes; `layers` and `git` smokes now use a root note other than
  `README.md`).
  Not verified: Windows and macOS, a real template knowledge base, and a pull
  of a renamed contents folder with connected folders on the UI.

Published 2026-10-07: **0.1.85** (copied code that had drifted, merged at the
owner's request: [#187](https://github.com/DeL-TaiseiOzaki/irori/pull/187) 0.1.82
fixes, [#190](https://github.com/DeL-TaiseiOzaki/irori/pull/190) host,
[#189](https://github.com/DeL-TaiseiOzaki/irori/pull/189) agents and domain,
[#188](https://github.com/DeL-TaiseiOzaki/irori/pull/188) renderer) is published as
[v0.1.85-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.85-preview.1)
by release run `37616904194` from main's successful CI run `37615484434` on
`ce68569` (verify plus Linux, Windows and macOS packages). 0.1.82–0.1.84 were
merged in sequence and not published on their own; the 0.1.85 notes cover them.
- Fixes: `within()` copies that refused `..name` children, the hibachi composer
  accepting 100,000 characters against the host's 32,000, `gh` answers cut at
  64 KB, doubled "Error: Error:", comment times ignoring the app language, and an
  untranslated register refusal. The rest consolidates helpers without changing
  behaviour.
- The `conversations-ui-smoke` CI hang is explained: the suite quit right after
  the fixture's reply, before its run ended, and quitting during a run opens a
  confirmation nobody answers. It now waits for **停止** to go and fails a quit
  that takes over 15 s (#187).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,170,496 bytes,
  Mac 141,797,159 bytes and `irori-0.1.85-full.nupkg` 175,339,160 bytes.
  The website manifest now offers 0.1.85.
- Left for an owner decision: one relative-path predicate (about 12 sites with
  different rules for `:`, drive letters and NUL) and the front-matter splitters
  whose edge cases differ.
- Owner checks remain: the installed Windows and Mac builds; real CLIs and a real
  GitHub account were not exercised.

Published 2026-10-07: **0.1.81** ([#182](https://github.com/DeL-TaiseiOzaki/irori/pull/182),
long agent sessions stay light) merged at the owner's request as `437164e` and
is published as
[v0.1.81-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.81-preview.1)
by release run `37605430358` from main's successful CI run `37595849519`
(verify plus Linux, Windows and macOS packages; its first attempt timed out in
`conversations-ui-smoke` and the rerun passed — six local runs of that suite
took 13–14 s each, so the hang is not yet explained).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,171,520 bytes,
  Mac 141,791,337 bytes and `irori-0.1.81-full.nupkg` 175,339,889 bytes.
  The website manifest now offers 0.1.81.
- Owner checks remain: a long session with a real CLI on the installed Windows
  and Mac builds (smoothness, **停止** ending the CLI's own servers), which was
  not measured here.

Long sessions stay light, 2026-10-07 (**0.1.81**): an audit of what grows with
long CLI-agent use found the load in three places, and each was fixed and then
reviewed by another model.
- Agents (`src/agents`): a conversation is read from the end of
  `events.jsonl`, with lines before the window counted by shape and cached;
  streamed text is coalesced for 32 ms in the main process and flushed before
  any other event and a run's end; Codex `item/started` details omit output and
  diffs; `killTree` signals the group and the descendants listed first, waits up
  to 2.5 s and SIGKILLs only processes whose start time is unchanged; launched
  children are killed on `process.on('exit')`; `--version` answers are cached
  per executable. History is still never trimmed, and the first open of a long
  conversation scans its bytes once per session.
- Host (`src/host`, `src/git`, `src/knowledge`): Git status and authorship
  reads are coalesced per repository (status no longer waits for mutations and
  rereads after them); at most four local and two network Git commands run at
  once; backlinks read only candidate notes from the search index (index
  version 2 rebuilds older caches) and reuse an unchanged result; search,
  backlinks and references no longer cancel each other; graph index checks are
  coalesced; knowledge history caches its records. The watcher ignores tool and
  cache folders and nested hibachis, and restarts only the affected watchers.
- Renderer: log items are keyed by event identity, streamed events apply once
  per frame and a reply still arriving re-parses its Markdown at most every
  150 ms; typing no longer re-renders the dock, rail, status bar or brain
  panel; hidden islands and windows defer work; polls skip unchanged data and
  pause while hidden; file events refresh only their hibachi (a run's end still
  refreshes all); events arriving during a snapshot read are merged into it.
- Verified: `npm run build`, `npm run format:check`, `npm test` and all 29 UI
  suites under `xvfb-run`, each run alone (`conversations-ui-smoke` keeps an
  opened step mounted while the 400-event window slides; `git-ui-smoke` checks
  that another hibachi's file event refreshes nothing). Not verified: the effect
  measured on a real long session, real CLIs, Windows and macOS.
- Each hibachi's CLI choice now survives a reload of the window
  (`sessionStorage`): a reload stops the runs it started, and once the stop no
  longer waited a fixed 300 ms the column fell back to the default CLI and an
  empty conversation (seen only in CI's `harness-ui-smoke`).

Published 2026-10-07: **0.1.80** ([#183](https://github.com/DeL-TaiseiOzaki/irori/pull/183),
a shared Schema for every agent, set from the settings, [ADR 027](decisions/027-shared-schema.md))
merged at the owner's request as `4f011e5` and is published as
[v0.1.80-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.80-preview.1)
by release run `37591763672` from main's successful CI run `37590465209`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,161,792 bytes,
  Mac 141,758,324 bytes and `irori-0.1.80-full.nupkg` 175,330,177 bytes.
  The website manifest now offers 0.1.80.
- Owner checks remain: a real CLI following the shared Schema, and
  **設定 → Schema** on the installed Windows and Mac builds.

Shared Schema, 2026-10-07 (**0.1.80**, [ADR 027](decisions/027-shared-schema.md),
[#183](https://github.com/DeL-TaiseiOzaki/irori/pull/183)): the owner asked for one Schema
every kind of agent in irori follows, kept in the irori agent's folder, with
instructions and skills, set from the settings screen like `.obsidian`, and
every hibachi's own Schema reachable there too.
- **設定 → Schema** opens `SchemaDialog`: 共通 (the shared Schema), irori agent
  and each hibachi of the workspace (while hibachi agents are on), edited with
  the existing Schema forms. The shared Schema is `.irori/shared/` in the irori
  agent's folder (`YourAiService.sharedFolder`, scope `sharedSchemaId`), with
  `AGENTS.md` and `.agents/skills/` only; the host refuses rules and hooks there.
- Every request of every agent starts with it (`prompts/shared-schema.ts`):
  whole on a native session's first request or after a change, otherwise one
  line; the session keeps the digest it heard (`native[device].shared`). New
  sub-agent definitions name it, and the irori agent is told to pass it on.
  The folder's own Schema wins where the two differ.
- A hibachi's composer offers the shared skills after its own (共通); its own or
  retired skill of the same name wins, and a run naming a skill its Schema
  lacks takes the shared one.
- Verified: `npm run build`, `npm run format:check`, `npm test` (432 tests,
  427 passed, 5 skipped; new `shared-schema` tests: the settings folder and its
  confinement, the words, and a Hermes protocol fixture across a new session,
  a resumed one, a change and a shared skill) and all 30 UI suites under
  `xvfb-run` (new `shared-schema-ui-smoke`: writes shared instructions and a
  skill and a hibachi's instructions from the dialog, checked on disk, and the
  shared skill in the composer). CI once failed `routines-ui-smoke` where the
  routines page reflects the JavaScript switch only on its 5 s poll; those two
  waits now cover a full poll. Not verified: a real CLI following the shared
  Schema, Windows and macOS.

Published 2026-10-07: **0.1.78** ([#181](https://github.com/DeL-TaiseiOzaki/irori/pull/181),
removing a hibachi from the start screen) merged at the owner's request as `45417e7`
and is published as
[v0.1.78-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.78-preview.1)
by release run `37587261904` from main's successful CI run `37585965134`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,159,744 bytes,
  Mac 141,761,146 bytes and `irori-0.1.78-full.nupkg` 175,327,231 bytes.
  The website manifest now offers 0.1.78.
- Owner checks remain: removing a hibachi from the start screen on the
  installed Windows and Mac builds, including moving its folder to the trash.

Removing a hibachi from the start screen, 2026-10-07 (**0.1.78**): the owner
asked to remove a hibachi from the start screen (workspace selection) rather
than only from **hibachi の設定**.
- Each chip under **hibachi を選んで組み合わせる** shows a trash button when
  pointed at or focused. It opens the existing `RemoveHibachi` dialog (now
  exported from `BrainSettings.tsx`), which calls `removeSpace` as before; the
  start screen then reads the hibachis and workspaces again and drops the
  hibachi from the selection. A workspace left without hibachis stays listed.
- Verified: `npm run build`, `npm run format:check`, `npm test` (429 tests,
  424 passed, 5 skipped) and every UI suite under `xvfb-run`. `brain-settings-ui-smoke` restarts on the
  start screen, removes a hibachi there without ticking its chip, and checks
  that `spaces.json` and the workspace no longer list it while its folder's
  `scope.json` remains.

Published 2026-10-06: **0.1.77** ([#179](https://github.com/DeL-TaiseiOzaki/irori/pull/179),
making routines from the routines page or through the irori agent, [ADR 016](decisions/016-routines.md)
stage 4) merged at the owner's request as `5bce1c6` and is published as
[v0.1.77-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.77-preview.1)
by release run `37420283467` from main's successful CI run `37419304421`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,158,720 bytes,
  Mac 141,762,918 bytes and `irori-0.1.77-full.nupkg` 175,326,801 bytes.
  The website manifest now offers 0.1.77.
- Owner checks remain: a real CLI writing a routine with `write-routine`, and
  the routines page on the installed Windows and Mac builds.

Making routines, 2026-10-06 (**0.1.77**, [ADR 016](decisions/016-routines.md) stage 4):
the owner found the routines page hard to use (no way to make a routine, a
JavaScript switch first, folder paths as the empty state) and chose both a
template on the page and the irori agent.
- The page's header has **irori agent に頼む** (the irori agent's message box
  gets **ルーティンを作って：**) and **新しいルーティン** (a name and a place:
  the irori agent or a hibachi). `RoutineService.create` makes a new folder
  with a `routine.yaml` whose prompt is empty and the editor opens; each row's
  pencil edits `routine.yaml` (`routineSource`, `saveRoutineSource`, refused
  after a crossing change, reporting why it still cannot run).
- The irori agent's standard skill `write-routine` and `irori routines`
  (each routine as the host reads it) are stage 4. The empty state is one
  line; the JavaScript switch is in **設定 → ルーティン**.
- Verified: `npm run build`, `npm run format:check`, `npm test` (429 tests,
  425 passed, 4 skipped; new routine creation/editing and `irori routines`
  tests) and all 29 UI suites under `xvfb-run` (`routines-ui-smoke` makes a
  routine from the template, saves it from the editor, asks the irori agent
  and switches JavaScript in the settings). Not verified: a real CLI writing a
  routine with the skill, Windows and macOS.

Published 2026-10-06: **0.1.76** ([#177](https://github.com/DeL-TaiseiOzaki/irori/pull/177),
the GitHub account carries the environment, [ADR 026](decisions/026-github-account-environment.md))
merged at the owner's request as `ab8a526` and is published as
[v0.1.76-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.76-preview.1)
by release run `37409479015` from main's successful CI run `37408526050`
(verify plus Linux, Windows and macOS packages).
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,153,600 bytes,
  Mac 141,759,614 bytes and `irori-0.1.76-full.nupkg` 175,323,089 bytes.
  The website manifest now offers 0.1.76.
- Owner checks remain: a real `gh` sign-in saving to and restoring from the
  account's `irori-settings` repository, on the installed Windows and Mac builds.

Account and environment, 2026-10-06 (**0.1.76**, [ADR 026](decisions/026-github-account-environment.md)):
the owner asked for account linking like VS Code's, and chose showing the
account plus carrying the environment to another device, through the GitHub
CLI's sign-in rather than an irori OAuth App.
- **設定 → アカウント** shows the account `gh` is signed in to, when the saved
  environment was written, **環境を保存** and **復元**. The start screen adds
  **GitHub から環境を復元** for a new device.
- `src/host/environment.ts` keeps `environment.json` in the account's private
  `irori-settings` repository (created on the first save, refused when public)
  through `gh api` contents calls added to `GitHubCli`. It holds GitHub
  hibachis, workspaces and groups limited to them, six preferences and the
  irori agent's repository; no paths, notes, conversations or secrets. A save
  names the blob it read, so a crossing save is refused.
- Restore clones the chosen hibachis beside the irori agent's folder (or a
  chosen folder), registers an existing checkout of the same repository as it
  is, keeps and reports any other folder in the way, clones the irori agent's
  folder only where it is absent or empty, adopts workspaces by id
  (`WorkspaceService.adopt`, numbered name on a collision) and applies the
  preferences.
- Verified: `npm run build`, `npm run format:check`, `npm test` (428 tests,
  424 passed, 4 skipped; new `environment` tests against a stand-in gh and
  bare repositories) and all 29 UI suites under `xvfb-run` (new `account-ui-smoke`: a save
  from the settings on one device, a restore from the start screen on a
  second). `links-ui-smoke` failed once on a link count and passed on rerun,
  as it does intermittently on main. Not verified: a real GitHub account and
  `gh` (the tests use a stand-in), Windows and macOS.

Published 2026-10-05: **0.1.75** ([#173](https://github.com/DeL-TaiseiOzaki/irori/pull/173),
routines in the rail) merged at the owner's request as `a49fad2` and is published
as [v0.1.75-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.75-preview.1)
by release run `37300125737` from main's successful CI run `37298872609`.
- Routines has its own button between irori mode and the hibachis, a GPT Image
  icon matching the existing paper/flame family, the device's JavaScript
  setting, secrets, review/run controls and history. Definitions remain
  `routine.yaml` and accompanying files.
- The agent pane stays beside routines without hibachis and retains its
  adjustable width across visits to irori mode. The map/columns choice also
  survives visits to routines. Hibachi removal (#172) and the resizable agent
  (#171) are preserved.
- Main CI passed build, formatting, unit tests (424 tests; 419 passed,
  5 skipped), all 28 UI suites, website build/smoke (42 articles, 224 links),
  and Linux, Windows and macOS package and native update checks.
- Anonymous downloads matched `SHA256SUMS.txt`: Windows 176,145,920 bytes,
  Mac 141,767,695 bytes and `irori-0.1.75-full.nupkg` 175,314,550 bytes.
  The website manifest now offers 0.1.75 and its four screenshots are fresh
  English UI captures at 2x, converted to WebP.
- Installed device acceptance and real CLI inference remain owner checks.

Published 2026-10-05: **0.1.74** (#171, resizable irori agent) is merged at
the owner's request and published as
[v0.1.74-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.74-preview.1)
by release run `37297909463` from main's successful CI run `37296848050`
(source `0287359`). The release carries Windows 174,688,768 bytes, Mac
140,342,048 bytes and `irori-0.1.74-full.nupkg` 173,857,520 bytes; anonymous
downloads of the three packages matched `SHA256SUMS.txt`. The website went
from 0.1.73 straight to 0.1.75 (#176), which includes this change, so its
manifest never offered 0.1.74. Owner checks remain: dragging the island on
the installed builds.

Resizable irori agent, 2026-10-05 (**0.1.74**). In irori mode the AI island
beside the map and the routines was a fixed 360px; it is now a
`react-resizable-panels` pane (default 360px, at least 300px; the map side
keeps at least 360px). The handle is the 8px gap, styled like the hibachi
islands' `island-handle`. Its layout is saved as
`irori-overview` with the other device layouts.
- Verified: `npm run build`, `npm run format:check`, and the `your-ai`,
  `overview`, `routines` and `dock` UI smokes under `xvfb-run`
  (`your-ai-ui-smoke` drags the handle and finds the saved layout). The whole
  `npm run test:ui` and `npm test` were not run for this renderer-only change.

Published 2026-10-05: **0.1.73** (#172, removing a hibachi) is merged at the
owner's request and published as
[v0.1.73-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.73-preview.1)
by release run `37296627070` from main's successful CI run `37295341200`
(source `32ca15c`). The release carries Windows 174,688,768 bytes, Mac
140,342,561 bytes and `irori-0.1.73-full.nupkg` 173,855,723 bytes; anonymous
downloads of the three packages matched `SHA256SUMS.txt`. The website manifest
now offers this release. Owner checks remain: moving a folder to a real system
trash, on the installed Windows and Mac builds.

Removing a hibachi, 2026-10-05 (**0.1.73**): the owner asked how to delete a
hibachi, learned irori had no way to, and asked for one.
- **hibachi の設定** gains **hibachi を削除**, which opens a confirmation with
  **フォルダもゴミ箱に移す** (off by default). `HostAPI.removeSpace(scopeId,
  trash)` refuses while that hibachi's run, a Git operation, a connection or a
  routine is in progress.
- `src/host/remove-space.ts` orders the removal: refuse the trash for a folder
  holding another registered hibachi, the irori agent's folder or irori's data;
  let go (close the hibachi's terminals, `cloud.suspend`, close its watcher);
  move the folder with `shell.trashItem`; then `FileService.unregister` and
  `WorkspaceService.forget` (every workspace and rail group). A failed trash
  watches and reconnects again and leaves the hibachi registered.
- The folder's `.irori/scope.json` is untouched, so adding a kept folder again
  brings back the same scope id, and with it the device's conversations, drafts
  and search index, which removal leaves in place.
- Verified: `npm run build`, `npm test` (424 tests, 419 passed, 5 skipped; new
  `remove-space` tests), `xvfb-run -a npm run test:ui` (all 28 suites; the
  brain-settings suite removes a hibachi, keeping its folder) and
  `npm run format:check`. Not verified: moving a folder to a real system
  trash (the tests use a stand-in), and Windows and macOS.

Published 2026-10-05: **0.1.72** (#169, routine secrets) is merged at the
owner's request and published as
[v0.1.72-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.72-preview.1)
by release run `37283036702` from main's successful CI run `37281943491`
(source `ad0f325`). The release carries Windows 174,687,232 bytes, Mac
140,314,782 bytes and `irori-0.1.72-full.nupkg` 173,855,977 bytes; anonymous
downloads of the three packages matched `SHA256SUMS.txt`. The website manifest
now offers this release. Owner checks remain: the installed builds with a real
OS keychain (macOS Keychain, Windows DPAPI) and a real token-refreshing routine.

Routine secrets, 2026-10-05 (**0.1.72**, ADR 016 stage 2). It follows the
[secrets spike](research/spike-external-tool-credentials.md) and the owner's
three answers: refuse on a device without an OS-held key, write-back in stage
2, and agent-side Slack/Teams left to each CLI's own MCP sign-in.
- `src/host/keystore.ts` holds `SecretStore` (`secrets.json`, values sealed
  with synchronous `safeStorage`). It refuses Linux `basic_text`/`unknown`,
  because the async API accepts those. The same file has `Redactor` (hides
  values in streamed output) and `readWriteBack`.
- `RoutineService` gives each named secret only to its `run` step, along with
  `IRORI_SECRETS_OUT` (under `routines/out/`, outside `IRORI_WORK`). It keeps
  declared `NAME=value` lines whether or not the step succeeded; a failed step
  drops an unfinished last line, and a refused line fails the step. Values are
  hidden in output, reports and details.
- `needs` names missing secrets, or a device without a keychain. The review
  lists the secrets a routine receives.
- `HostAPI` gains `secrets()`, `setSecret` and `deleteSecret`; none returns a
  value. The routines view adds **<NAME> を入力**, a password dialog, and the
  **シークレット** list with **置き換え**/**削除**.
- `IRORI_TEST_KEYSTORE=reversible` stands in a non-protecting store, and only
  on a source run, for the UI smoke.
- Verified: `npm run build`, `npm test` (419 tests, 415 passed, 4 skipped;
  new `keystore` tests and two routines tests), `xvfb-run -a npm run test:ui`
  (routines smoke enters, reviews, hides, writes back and deletes a secret).
  `harness-ui-smoke` failed once on `.message.done` (0 of 5), then passed twice
  alone, and the 24 suites after it passed.
  and `npm run format:check`. Not verified: macOS Keychain, Windows DPAPI and
  a Linux secret service on installed builds.

Published 2026-10-05: **0.1.71** (#167, the irori agent sets up hibachis) is
merged at the owner's request and published as
[v0.1.71-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.71-preview.1)
by release run `37275509637` from main's successful CI run `37274540132`
(source `ee07460`). The release carries Windows 174,684,160 bytes, Mac
140,282,202 bytes and `irori-0.1.71-full.nupkg` 173,852,302 bytes; anonymous
downloads of the three packages matched `SHA256SUMS.txt`. The website manifest
now offers this release. Owner checks remain: the installed builds and a real
CLI running the `irori` command.

The irori agent sets up hibachis, 2026-10-05 (**0.1.71**,
[ADR 025](decisions/025-irori-agent-setup.md)): the owner described the
journey (download, a working folder, GitHub and a cloud folder, connect them,
start) and asked for the irori agent to do the connecting, with standard
skills already in place.
- Every irori agent run, on every CLI, has an `irori` command on its PATH
  (`src/agents/irori-bridge.ts` over the bridge it now shares with the
  `hibachi` command, `command-bridge.ts`): `list`, `clone <GitHub URL or
  owner/name>`, `create <folder>`, `add <folder>`, `connect <hibachi> <folder>`.
  `AgentSetup` (`src/host/agent-setup.ts`) only adds: it registers the hibachi
  and adds it to the request's workspace (`StartRun.workspace`; a routine's
  for its irori agent steps), or links a folder into the hibachi's contents. A
  repository or folder already registered just joins. New hibachis go beside
  the irori agent's folder (`~/irori`) unless `--parent` says otherwise.
- Clone, new folder and first commit take `duringRuns` in `GitService`, since
  the irori agent's own run would otherwise hold them back. The window follows
  a `hibachis` host event.
- Standard skills `irori-setup`, `add-hibachis`, `new-hibachi` and
  `connect-folder` (`prompts/irori-agent-skills.ts`) are written with the
  starter; for an older folder the + beside Schema on the irori agent's screen
  (標準スキルを追加) writes the missing ones. None is ever replaced.
- Verified: `npm run build`, `npm test` (412 tests, 407 passed, 5 skipped;
  new `irori-command`: the command's forms, clone through a local stand-in for
  GitHub, create and add into the request's workspace while Git refuses other
  work, connect, the launcher, the standard skills, and the irori agent on Pi's
  protocol fixture running `irori add`), the UI suites with `your-ai-ui-smoke`
  offering a deleted standard skill again and registering a folder through the
  command into the rail and the map, and `npm run format:check`.
  `links-ui-smoke` failed at the rename dialog's reference count
  (参照するリンクなし・一部未確認) in 3 of 5 runs, the known intermittent
  failure on `main`; it passed on the others.
- Not verified: real CLIs running the command (PATH and environment kept by
  their shell tools; Codex's sandbox and the loopback connection), a real
  GitHub clone, installed Windows/macOS builds. `new-hibachi` uses
  `irori create` and `gh repo create --source`, not `irori-templete` (owner:
  the template is not used yet).

Published 2026-10-05: **0.1.70** (#165, layer names) is merged at the owner's
request and published as
[v0.1.70-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.70-preview.1)
by release run `37269397238` from main's successful CI run `37268658288`
(source `16389b7`). The release carries Windows 174,672,896 bytes, Mac
140,283,023 bytes and `irori-0.1.70-full.nupkg` 173,843,183 bytes; anonymous
downloads of the three packages matched `SHA256SUMS.txt`. The website manifest
now offers this release. Owner checks remain: the installed builds.

Layer names, 2026-10-05 (**0.1.70**, [ADR 024](decisions/024-layer-names.md)):
the owner asked for Knowledge and Contents to be renamable, Schema aside; both
the shown name and the folder, set separately, for each hibachi.
- **hibachi の設定 → 層**: 表示名 (`labels` in `.irori/scope.json`) and フォルダ
  (`knowledge`, absent meaning `Knowledge_Base`; the first `contents` entry).
  `src/domain/layers.ts` holds the defaults, the name rules and `layerLabel`.
- A rename (`renameLayerFolder`, `src/host/layer-folders.ts`) moves the folder
  when it exists (only the declaration otherwise), disconnects and relinks
  connected folders, rewrites the connection records, moves drafts, material
  IDs, person-line records, comments and `.irori/notes.json` paths, then rewrites
  links into the folder in every Markdown file outside contents. Skipped files
  are reported. `.gitignore` gains the new contents line and keeps the old one.
- The knowledge folder replaces `Knowledge_Base` in the new-note default, home
  and overview lists, tree, Changes view, OKF `sources` roots and the graph index
  (`<folder>/ontology/`).
- Verified with `npm run build`, `npm test` (new `layer-names`), the UI suites
  with `brain-settings-ui-smoke` renaming the Knowledge layer and its folder, and
  `npm run format:check`. `links-ui-smoke` fails intermittently at the rename
  dialog's reference count (参照するリンクなし・一部未確認), on `main` as often
  as on this branch (2 of 3 runs each); it passed on one run here. Not verified:
  installed Windows/macOS builds, a rename on a case-insensitive volume, a second
  device following a contents rename.

Published 2026-10-04: **0.1.69** (#163, groups of hibachis in the rail) is
merged at the owner's request and published as
[v0.1.69-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.69-preview.1)
by release run `37208653832` from main's successful CI run `37207993644`
(source `21d2a36`). The release carries Windows 174,666,240 bytes, Mac
140,265,537 bytes and `irori-0.1.69-full.nupkg` 173,836,041 bytes; anonymous
downloads of the three packages matched `SHA256SUMS.txt`. The website manifest
now offers this release. Owner checks remain: the installed builds.

Groups of hibachis in the rail, 2026-10-04 (**0.1.69**): the owner asked for
a toggle that gathers hibachis, each group with its own name.
- Right-click a hibachi in the rail: **新しいグループ** (named in a dialog),
  **「name」に入れる**, **グループから外す**. The group's button opens and
  closes it; right-click it to **名前を変更** or **グループを解除**. Closed, a
  group is one folder of small tiles that shows its hibachis' AI state (ring,
  approval dot) and the bar when it holds the hibachi on show.
- `WorkspaceProfile.groups` in the device's `workspaces.json`
  (`saveWorkspaceGroups`); a group stands where its first hibachi is in the
  workspace order (`src/domain/hibachi-groups.ts`). Editing the workspace keeps
  groups for the hibachis that stay; an empty group goes.
- Verified with `npm run build`, `npm test` (new `hibachi-groups`), the UI
  suites including the new `rail-groups-ui-smoke` (group, close, restart, rename,
  ungroup) and `npm run format:check`. Not verified: installed Windows/macOS
  builds.

Published 2026-10-04: **0.1.68** (#161, connected folders named for agents) is
merged at the owner's request and published as
[v0.1.68-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.68-preview.1)
by release run `37196539796` from main's successful CI run `37195900117`
(source `df6fe06`). The release carries Windows 174,664,192 bytes, Mac
140,264,124 bytes and `irori-0.1.68-full.nupkg` 173,832,931 bytes; anonymous
downloads of the three packages matched `SHA256SUMS.txt`. The website manifest
now offers this release. Owner checks remain: a real CLI searching a connected
Drive for desktop folder.

Connected folders named for agents, 2026-10-04 (**0.1.68**): a connected
folder appears in contents through a link, and searches that walk the hibachi
skip links. ripgrep 15.2 (which Claude Code's search and Codex use) found nothing
in a linked folder from the hibachi root or with `rg --files`; it did with the
link's path named or `rg -L`. With rclone the mount was a plain directory, so
this was new with ADR 023.
- `prompts/connected-folders.ts`: a hibachi agent's request names its connected
  folders (`CloudService.linkedPaths`, `contents/<name>` of each linked folder) and
  says to name the path or use `rg -L`; the irori agent hears each handed
  hibachi's folders in its line, and the advice once.
- Verified with `npm run build`, `npm test` (prompt wording, `linkedPaths`, a
  Codex protocol fixture whose requests carry the list). Not verified: a real
  CLI searching a Drive for desktop folder.
- Not addressed (owner: acceptable): Google Docs/Sheets are `.gdoc`/`.gsheet`
  links in a synced folder, so agents cannot read their content; a Google
  Workspace CLI may cover that later.

Published 2026-10-03: **0.1.67** (#159, Google Drive through Drive for desktop)
is merged at the owner's request and published as
[v0.1.67-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.67-preview.1)
by release run `37030081349` from main's successful CI run `37028344592`
(source `c0bd6f0`). Without rclone the release carries Windows 174,665,216 bytes,
Mac 140,262,803 bytes and `irori-0.1.67-full.nupkg` 173,833,979 bytes (about
28 MB less each); anonymous downloads of the three packages matched
`SHA256SUMS.txt`. The website manifest now offers this release. Draft #146 was
closed as superseded. Owner device checks remain: a real Drive for desktop
folder connected and edited, a retired Drive connection switched, and the
unsent-change notice on a tester's machine.

Drive through Drive for desktop, 2026-10-02 (**0.1.67**,
[ADR 023](decisions/023-retire-drive-sign-in.md)): the owner retired irori's own
Google Drive sign-in. Agents are optional and separate tools, as Claudian is
beside Obsidian, and a synced folder covers what the sign-in offered, so no
Google review or CASA is needed.
- Removed: the OAuth client and accounts, rclone and its mounts, upload counts
  and the quit wait, the materials panel's "prepare upload", workspace-level
  Drive connections, and the packaging, CI and build inputs for rclone and the
  Google client (`src/cloud/{accounts,oauth,outbox,rclone,upload-errors}.ts`,
  `scripts/prepare-rclone.mjs`, `workspace-cloud-ui-smoke`).
- `CloudService` keeps the folders on this computer (ADR 019). A hibachi's
  `.irori/cloud-mounts.json` records are listed as `retired`;
  `switchCloudToLocal` turns one into a folder connection under the same id,
  name, place and access, and removes its device record and the empty mount
  point irori made. `DriveLeftovers` lists rclone cache items with
  `Dirty: true` and saves them to a chosen folder without overwriting, and it
  still restores prepared copies. The start screen shows **Drive の未送信分**
  only while there is something to save.
- Verified with `npm run build`, `npm test` (391 tests, new `retired-drive`
  and `drive-leftovers`, folder tests ported from the Drive fixtures), the UI
  suites (`cloud-ui-smoke` rewritten for folders, retired switching and the
  unsent notice) and `npm run format:check`. Not verified: a real Drive for
  desktop folder, installed Windows/macOS builds.
- Draft #146 (public Drive sign-in readiness) is superseded.

Published 2026-10-03: **0.1.66** (#157, submodules in a hibachi) is merged at
the owner's request and published as
[v0.1.66-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.66-preview.1)
by release run `37023584666` from main's successful CI run `37021164413`
(source `e2f2a0d`; its verify job passed on the third attempt after unrelated
`harness-ui-smoke` and `links-ui-smoke` timing failures). The release carries
Windows 202,738,688 bytes, Mac 170,217,943 bytes and `irori-0.1.66-full.nupkg`
202,100,794 bytes; anonymous downloads of the three packages matched
`SHA256SUMS.txt`. The website manifest now offers this release. Owner checks
remain: submodules from github.com itself and the installed Mac and Windows
builds.

Submodules in a hibachi, 2026-10-02 (**0.1.66**,
[ADR 022](decisions/022-submodules.md)): the owner asked for one hibachi to hold
several GitHub repositories as submodules, cloned in, edited there and pushed.
- `GitTarget` (scope ID, or `{ scopeId, repository }`) names the repository of
  every Git HostAPI call; `GitService` resolves it to the hibachi's checkout or a
  submodule it declares in `.gitmodules` and records in its index, and checks
  layers and ownership on the hibachi-relative path.
- The hibachi's status ignores submodule-internal edits (`--ignore-submodules=dirty`)
  and lets a recorded submodule be staged, diffed (`--submodule=log`) and pulled
  as a gitlink. A pull follows each moved submodule by fast-forward when it is
  clean and on a branch, fetching the commit when needed; otherwise a notice.
- `gitSubmodules`, `gitSubmoduleAdd` and `gitSubmoduleInit`; clone fetches
  submodules. Fetched submodules are put on their branch at the recorded commit.
  Only GitHub HTTPS/SSH remotes, with `protocol.allow=never` except those two.
- Changes: a repository picker (shown once a hibachi has submodules), 未取得 with
  **取得**, and **その他 → submodule を追加…**. Commit drafts per submodule
  (`DraftKey.repository`).
- Verified with `npm run build`, `npm test` (new `git-submodules`), every
  `test:ui` suite under `xvfb-run` (new `submodules-ui-smoke`) and
  `npm run format:check`. Not verified: fetching submodules from github.com
  itself, installed Windows/macOS builds.

Published 2026-10-02: **0.1.65** (#155, hibachi agent optional and agents side
by side) is merged at the owner's request and published as
[v0.1.65-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.65-preview.1)
by release run `36988096815` from main's successful CI run `36986846360`
(source `1b7b281`). It also carries 0.1.64 (#154, startup language), which was
merged but never published. The release carries Windows 202,732,544 bytes, Mac
170,216,335 bytes and `irori-0.1.65-full.nupkg` 202,095,725 bytes; anonymous
downloads of the three packages matched `SHA256SUMS.txt`. The website manifest
now offers this release. Owner device checks remain: the dock's columns and the
hidden page on the installed Mac and Windows builds, and real CLI turns in two
columns.

Optional hibachi agent and the agent dock, 2026-10-02 (**0.1.65**,
[ADR 021](decisions/021-optional-hibachi-agent-and-agent-dock.md)): the owner
put irori first as an IDE for knowledge bases and contents, with the hibachi
agent as an option, and asked for agent sessions side by side in a sidebar that
widens easily, with the page hideable.
- `DeviceSettings.hibachiAgent` (default off, **設定 → エージェント**). Off, the
  explorer's Schema section, the home's Schema card, the Schema view, the irori
  mode columns' AI/Schema rows and hibachi agent tab, and the ontology's hibachi
  agent button are not shown; the dock shows the irori agent.
- The assistant pane is a dock of columns (`AgentColumn`), each with its own
  conversation state, tabs, history and composer; a column shows the hibachi
  agent of the hibachi on show or the irori agent. The first column keeps owners'
  conversations under the owner id (shared with the Overview); later columns use
  `<scope>#<column>`. Later columns' drafts use `DraftKey.column`. No dock width
  limit; **列を追加** widens it.
- The stage pane is collapsible while the dock is open (**本文を隠す**, or drag);
  opening a file or closing the dock restores it.
- Run tracking and requests stay in the window; a run's end sends the next queued
  instruction unless a column shows that conversation (`display` registry).
- The website and its docs lead with editing and reading KBs and contents; the
  hibachi agent and Schema read as optional (Settings → Agents).
- Verified with `npm run build`, `npm test`, every `test:ui` suite under
  `xvfb-run` (new `dock-ui-smoke`; suites that use the hibachi agent turn it on
  first, as does `package-smoke`), `npm run format:check`, `npm run build:website`
  and `npm run test:website`. Not verified: real CLI turns in two columns,
  installed Windows/macOS builds.

Startup language, 2026-10-02 (**0.1.64**,
[ADR 011](decisions/011-interface-language.md)): the language setting lived only
in the rail's settings popover, and the startup screen has no rail, so a first
launch was Japanese-only. `LanguageSwitch` (`src/app/Settings.tsx`) now sits in
the startup footer as one button naming the other language in itself (`lang`
set), using the same device setting. The startup's suggested workspace name is
derived at render time until edited, so it follows the switch. Verified with
`npm run build`, `npm test`, `xvfb-run -a npm run test:ui` (the language suite
switches on the startup screen first). Not verified: installed builds.

Published 2026-10-02: **0.1.63** (#152, conversations side by side) is merged at
the owner's request and published as
[v0.1.63-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.63-preview.1)
by release run `36957402030` from main's successful CI run `36956668641`
(source `dab3b85`). The release carries Windows 202,729,984 bytes, Mac
170,215,174 bytes and `irori-0.1.63-full.nupkg` 202,091,092 bytes; anonymous
downloads of all six release files matched GitHub's asset digests, and the three
packages matched `SHA256SUMS.txt`. The website manifest now offers this release.
Owner device checks remain: two Claude Code or Codex conversations of one hibachi
running at once on the installed Mac and Windows builds. main's CI for #149
(`76d08fa`, docs only) failed once in `harness-ui-smoke` (a reload during a
request showed no finished turns); the next run on `dab3b85` passed.

Parallel conversations, 2026-10-02 (**0.1.63**,
[ADR 020](decisions/020-parallel-conversations.md)): the owner asked for CLI
agent sessions to run in parallel, the same as Claudian's tabs. This replaces
ADR 017 D4's one run per checkout.
- `AgentService` keys runs by run id: one run per conversation (`begin` also
  refuses a second claim), any number per hibachi. Each conversation's queue waits
  only for its own run; `startNextQueued(scopeId, conversationId?)` and
  `cancel(scopeId?, conversationId?)` gain the conversation. The irori agent no
  longer keeps the person's runs out of a handed hibachi; a hand-off stays one at
  a time per irori-agent run and hibachi, and its stop stops only it. `busy(scope)`
  (any run) still holds Git, settings, reorganizing and routine steps.
- The hibachi agent's panel keeps open conversations as tabs (shown from two),
  marking running and waiting ones; running tabs cannot close; a running
  conversation without a tab gets one. The renderer tracks runs by id.
- The person-lines and `hibachi` scripts are now written atomically.
- Verified with `npm run build`, `npm test`, `xvfb-run -a npm run test:ui` and
  `npm run format:check`. Not verified: real CLI turns running side by side,
  installed Windows/macOS builds.

Published 2026-10-01: **0.1.62** (#150, folders on this computer) is merged at
the owner's request and published as
[v0.1.62-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.62-preview.1)
by release run `36841492770` from main's successful CI run `36840169441`
(source `57cf6be`). The release carries Windows 202,728,448 bytes, Mac
170,211,167 bytes and `irori-0.1.62-full.nupkg` 202,090,938 bytes; anonymous
downloads of all six release files matched GitHub's asset digests, and the three
packages matched `SHA256SUMS.txt`. The website manifest now offers this release.
Owner device checks remain: a real sync-app folder (Drive for desktop, Dropbox,
iCloud) connected on the installed Mac and Windows builds, editing there, and a
Claude Code or Codex turn reading and writing it.

Folders on this computer, 2026-10-01 (**0.1.62**,
[ADR 019](decisions/019-local-folder-connections.md)): Google's restricted-scope
review and yearly security assessment stand between Drive sign-in and people
outside the test users, and the owner wants no one to set up Google Cloud. The
owner chose the Obsidian approach: a provider's own sync app (Drive for desktop,
Dropbox, Box, iCloud, OneDrive) keeps the folder on the device, and irori shows
a folder from it in contents. The connection dialog offers **このコンピューター**
first and **Google Drive** second.
- `CloudService` keeps local connections in `.irori/local-folders.json` (no path)
  and `local-bindings/` in irori's data (the path). Connecting makes
  `contents/<name>` a symlink (a junction on Windows); `locate` checks the link's
  identity and target and the folder's device and inode before following it, and
  refuses links inside it. Folders overlapping a hibachi or irori's data are
  refused; deletion goes through `shell.trashItem`. `HostAPI` gains
  `addLocalFolder` and `bindLocalFolder`; the existing connection methods handle
  both kinds. Standard-access Claude Code gets the folders as
  `additionalDirectories`, Codex as `sandbox_workspace_write.writable_roots`.
- The website gains the bilingual synced-folders guide; the Drive guide says
  sign-in is for invited testers.
- Verified with `npm run build`, `npm test`, `xvfb-run -a npm run test:ui`, the
  website build and smoke, and `npm run format:check`. Codex 0.159.0's app server
  reported the writable root without running a model. Not verified: real sync
  apps, installed Windows/macOS builds, Windows junctions, real CLI turns.
- Google readiness draft PR #146 also claims 0.1.62; whichever merges second
  takes the next version.

Custom-domain deployment, 2026-09-30: the owner registered **irori-ai.com** at
XServerドメイン. Website-only [PR #147](https://github.com/DeL-TaiseiOzaki/irori/pull/147)
is merged at `cb1846b`; [Pages run 36691804740](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/36691804740)
successfully deployed the updated canonical/alternate, social and download URLs.
GitHub Pages is configured with `irori-ai.com`. The owner corrected nameservers
and entered DNS records: registry/Google confirm `ns1.xdomain.ne.jp`–`ns3.xdomain.ne.jp`,
and Google/Cloudflare return the four required A records plus the www CNAME.
HTTP homepage and the old-site redirect work. Anonymous HTTP browser checks
passed on rerun after a transient document 503: desktop/mobile, images, current
download targets, both languages, canonical metadata and search. **HTTPS is
live since 2026-10-02**: GitHub's DNS health check, which had reported a
DNS/CAA failure nobody could reproduce, began passing for both hosts; one more
remove/re-add of the custom domain then got a certificate for `irori-ai.com`
and `www.irori-ai.com` (until 2026-12-31), and **Enforce HTTPS** is on. HTTP and
`www` redirect to `https://irori-ai.com/`. GitHub Support was not contacted
([HTTPS diagnosis and resolution](CUSTOM-DOMAIN.md#https-diagnosis-and-resolution)).
[DNS and ownership steps](CUSTOM-DOMAIN.md) record the evidence.
The owner added the Google Domain Property TXT record; a fresh Google DNS
response matches the supplied value. On 2026-10-01 the owner reported that
Search Console confirmed ownership and opened the Domain Property.
The published desktop remains 0.1.61. Google readiness is separate draft
[PR #146](https://github.com/DeL-TaiseiOzaki/irori/pull/146); no Google publishing
or verification setting has changed.

Published 2026-09-30: **0.1.61** (#142) is merged at the owner's request and
published as [v0.1.61-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.61-preview.1)
by release run `36672845624` from main's successful CI run `36671463044`
(attempt 2, source `1d11447`). Windows and Mac package launch/update checks passed;
Linux package checks passed. The release carries Windows 202,725,888 bytes,
Mac 170,185,390 bytes and the Windows full update package
202,086,166 bytes. Anonymous downloads of all six release
files matched GitHub's asset digests; the three application packages also matched
`SHA256SUMS.txt` and native package evidence. The website manifest now offers this
release. Pages deployment and release-sync verification follow its merge.

The first main CI attempt caught an existing Schema UI smoke timing race: the
watcher could list a renamed skill before its metadata write completed. The
assertion now polls for the same exact file contents, preserving all checks;
the focused smoke passed locally. The unmodified source CI passed on attempt 2.

Correctness/performance audit, 2026-09-30: **0.1.61**, based on published
0.1.60 (`b91a1dd`).
The [audit](AUDIT-2026-09-30.md) records the current architecture, reproductions,
measurements and remaining candidates. Small changes across eight application
files recover transient search/graph read failures, preserve live permission/
question controls across delayed snapshots, avoid repeated history reads during
ordinary streaming and document reads for another hibachi's file events, and
repair differently cased body/frontmatter references during moves. Conversation
reads retain only the existing view window while preserving stored history.

Verification on the isolated branch: `npm run build`, `npm test` with local
rclone (**399 tests: 394 passed, zero failed, five environment-gated skips**),
all **26 Electron UI suites**, `npm run format:check`, changed documentation
links and `git diff --check` passed. The fifth skip is the optional sibling
irori-templete fixture, absent beside the temporary worktree; the shared checkout
passed 395 with four skips before isolation. New regressions failed before their
corrections, including a 64 MiB heap-limited history read. Five paired Node 24.21.0
measurements on a synthetic 100 MiB history reduced median heap growth from
148 MiB to 21 MiB and RSS from 201 MiB to 48 MiB; time was 270 ms versus 299 ms,
so this is a memory improvement rather than a history speedup. Real model
inference and installed Windows/macOS device acceptance were not run. Native CI
package launch and update checks passed before publication.

Published 2026-09-30: #136 (**0.1.58**, comments), #139 (**0.1.59**, prompts) and #140
(**0.1.60**, conversations) are merged in that order, by the owner's own `gh pr merge` after
this session's merge was refused by the classifier, and published together as
[v0.1.60-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.60-preview.1)
by release run `36660235725` from main's CI run `36658865418` (source `a6b53a0`). 0.1.58 and
0.1.59 were never published on their own; the release notes are 0.1.60's. The release carries
Windows 202,725,888 bytes, Mac 170,183,421 bytes and `irori-0.1.60-full.nupkg` 202,086,069
bytes; anonymous downloads matched `SHA256SUMS.txt`.

Conversations, 2026-09-30 (**0.1.60**, #140):
[ADR 017](decisions/017-conversation-history.md) stage 1 (D1, D2, D4, D5 without search, D6's
**新しい会話**, D8), described in [CONVERSATIONS](CONVERSATIONS.md). The owner approved the plan
on 2026-09-30 and chose, where the ADR was silent or the code differed from it: record tool
results (Claude Code's `tool_result`, Codex's finished items) with the 1 MiB mark, views still
getting 16,000 characters; the irori agent's hand-off through the `hibachi` command goes to one
hibachi conversation per irori agent conversation (`handedBy`); a resume that fails before the
agent does anything sets this device's handle aside, so the next turn starts a new session.
- `src/agents/conversations.ts` (`ConversationStore`) keeps `<data>/conversations/<id>/`
  (`meta.json` atomic, `events.jsonl` appended with fsync, U+2028/U+2029 escaped) and
  `<data>/conversation-state/<id>.json` (queue and run in progress), one `SerialQueue` per
  conversation, the 250 ms buffer, recovery of a claimed run from its claim, damage counted
  per line and per `meta.json`. `src/host/device.ts` makes `device.json`.
  `src/agents/conversation-migration.ts` moves `agent-conversations`/`agent-sessions` once
  (deterministic ids, `conversations-migrated.json`), leaving the old files.
- `AgentService` keeps the run map by space (one run per checkout), places each run in a
  conversation (named, the owner's latest for the CLI, a routine step's own, or a hand-off's),
  resumes `native[deviceId]` only with the same checkout digest and access, and gives every
  event an id and its conversation. `SessionStore`, `resetSession` and `newSession` are gone.
- `HostAPI`: `agentConversations`, `agentConversation(scopeId, agent, id?)`,
  `createConversation`, `renameConversation`, `pinConversation`, `archiveConversation`,
  `deleteConversation`, `removeQueuedMessage(conversationId, id)`, `startNextQueued`;
  `agentSession`, `resetAgentSession` and `startQueuedMessage` removed. Renderer:
  `src/app/ConversationHistory.tsx` (履歴) in the hibachi panel and `YourAiPanel`, whose header
  gains 新しい会話; the panel follows one conversation per owner and drains the owner's queue
  oldest first; `AgentLog` shows a tool's result under its call (by `call`), and a CLI's
  later updates of one call join its step. Routine records name their step's conversation.
- Verified with `npm run build`, `npm test` (393 tests with #136 and #139 below it: 386 passed, 0 failed, 7 skipped; new
  `tests/conversation-migration.test.ts`, rewritten `tests/conversations.test.ts` and
  `tests/sessions.test.ts`), `xvfb-run -a npm run test:ui` (exit 0; new
  `scripts/conversations-ui-smoke.ts`) and `npm run format:check`. Real CLIs were not run.
- Not done: stage 2 (a chosen folder, search) and stage 3 (rewind, clone, rebuilt context);
  a conversation continued on another device or folder starts a new native session without
  the earlier turns until then. Removing the old `agent-conversations`/`agent-sessions`
  files is for the release after this one.
Prompts in one place, 2026-09-30 (**0.1.59**): the owner asked to gather the words irori gives CLI agents
by situation and to have every mechanism take them from there. They now live in `prompts/` at the
repository root, one file per situation (the irori agent's handed hibachis and starter Schema, the
hibachi sub-agent definition and hand-off, selected note, person's lines, comments, sources, skill,
routine step, refusals), indexed with their order and channel in `prompts/README.md`; `AGENTS.md`
makes it the rule. The text is unchanged except that Claude Code now hears the same
"User declined to answer." as Codex. `tests/prompts.test.ts` fails when a prompt file or export is
missing from the index. Verified with `npm run build`, `npm test` and `xvfb-run -a npm run test:ui`.

Comments, 2026-09-30 (**0.1.58**; [ADR 018](decisions/018-comments.md)): the owner asked to comment
on any Markdown file and for the irori agent and hibachi agents to read the comments. **コメント** in
the note's bar (`src/app/NoteComments.tsx`) comments on the selected passage or the whole note;
choosing a quote selects it in the editor (`EditorHandle.selection` / `reveal`), and **解決** removes
a comment. Comments are kept in the hibachi as `.irori/comments/<path>.json`, committed with it
(the owner's choice), by `src/host/comments.ts` through the new `HostAPI` methods `noteComments`,
`addNoteComment` and `removeNoteComment`; unknown fields survive and a broken file is never
overwritten; a moved note's comments move with it. A hibachi agent's instruction carries the
comments of its note, or one line saying where the hibachi's comments are; the irori agent's
hibachi list gives each hibachi's count (`src/domain/comments.ts`, `src/domain/you.ts`). Verified
with `npm run build`, `npm test` (new `tests/comments.test.ts` and a harness test of the prompt Pi
receives) and `xvfb-run -a npm run test:ui` (new `scripts/comments-ui-smoke.ts`). Not done: a real
CLI reading the comments, highlighting passages in the editor, Drive files and the irori agent's folder.

Published 2026-09-30: #137 (**0.1.57**, routines) is merged at the owner's word
("mergeして公開まで行きましょう．") and published as
[v0.1.57-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.57-preview.1)
by release run `36623266425` from main's CI run `36621924195` (source `1c45665`).
The release carries Windows 202,709,504 bytes, Mac 170,162,875 bytes and
`irori-0.1.57-full.nupkg` 202,070,226 bytes; anonymous downloads matched
`SHA256SUMS.txt`. #133 (the design record alone) was closed as carried by #137.

Routines, 2026-09-30 (**0.1.57**, #137, which carried #133's design commits):
[ADR 016](decisions/016-routines.md)
stage 1, described in [ROUTINES](ROUTINES.md). The owner chose routines as irori's one
general way to gather what a person keeps in other tools and to run any defined job: a
folder with `routine.yaml` in the irori agent's `routines/` or a hibachi's
`.irori/routines/`, `run` and `agent` steps, started only by **実行**. The owner put the
list in irori mode, as a third view (**ルーティン**) beside the map and the columns.
- `src/host/routines.ts` (`RoutineService`) reads `routine.yaml` strictly (Zod, one-sentence
  reasons), finds routines for the open workspace, keeps the review (a digest of the folder
  and the confirmed text, so a change shows line by line; a changed routine runs only with the
  digest the review showed), runs `run` steps (`.js` with irori as Node once **JavaScript** is
  added, other files by their `#!` line, argv commands from `PATH`) with `IRORI_WORK`,
  `IRORI_STATE` and `IRORI_ROUTINE`, honours `{"continue": false}`, stops on **停止**, and
  records each run (last 20; output capped at 16 KiB; files changed per hibachi from Git
  status and content hashes). A run left running is marked unknown when irori opens.
- Agent steps go through `AgentService.startStep`: an ordinary run shown in its
  conversation, in a new native session that is never saved (the person's own session
  stays), with the preamble (gathered text is material, no routine edits, report changes,
  `[FAILED]`) and the variables in the CLI's environment. A step waits while its agent or a
  handed hibachi runs. Running routines hold Git operations as agent runs do; quitting asks.
- `HostAPI`: `routines`, `reviewRoutine`, `runRoutine`, `stopRoutine`, `routineRuns` and
  `routine` events; the device setting `routineRuntimes`. The renderer's
  `src/app/RoutinesView.tsx` lists routines by owner with **実行**/**停止**, the review
  dialog, steps with output or report, changed files, history, and an agent step's request
  answered in the step; the settings have the **JavaScript** switch.
- Verified with `npm run build`, `npm test` (377 tests: 370 passed, 0 failed, 7 skipped as
  before; new `tests/routines.test.ts`), `xvfb-run -a npm run test:ui` (exit 0; new
  `scripts/routines-ui-smoke.ts`) and `npm run format:check`.
- Real CLIs, at the owner's word (2026-09-30), with `npm run test:routines` on a disposable
  Git hibachi: Claude Code 2.1.280 in the standard mode (this container runs as root, where
  Claude Code refuses `bypassPermissions`; the script allowed its one write request as the
  person would in the step) and Codex 0.156.1 in full access (its sandbox cannot start
  here). On each, a `run` step wrote `$IRORI_WORK/items.txt` and an agent step turned it
  into `Knowledge_Base/inbox-<cli>.md` in about 15 s; the run's change record named exactly
  that file, the conversation showed the routine's line and the step's prompt without the
  preamble, and no native session was saved. A second routine whose agent could not do its
  task reported `[FAILED]` with a reason, and the step failed with that reason.
- Not done: secrets, Python and the irori agent's routine skill (stages 2–4); an installed
  macOS or Windows 11 app; real Pi, OpenCode and Hermes Agent steps; changes under a
  hibachi's contents folders are not in a run's record.

Published 2026-09-29: #131 (**0.1.56**, labels and values) is merged at the owner's word
("マージ公開までやって") and published as
[v0.1.56-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.56-preview.1)
by release run `36560142606` from main's CI run `36559142972` (source `71b8da6`).
The release carries Windows 202,697,216 bytes, Mac 170,115,058 bytes and
`irori-0.1.56-full.nupkg` 202,056,864 bytes; anonymous downloads matched
`SHA256SUMS.txt`. A second copy pass after 0.1.55: visible text is labels and values,
errors are one sentence, names are as short as they can be, and nothing is shown twice
on one screen. 送信待ち is the single term for changes waiting for Google Drive.

Published 2026-09-29: #129 (**0.1.55**, less explanatory text) is merged at the owner's
word ("マージ＋公開までやって") and published as
[v0.1.55-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.55-preview.1)
by release run `36544049853` from main's CI run `36542859364` (source `15f7c3d`).
The release carries Windows 202,705,408 bytes, Mac 170,161,478 bytes and
`irori-0.1.55-full.nupkg` 202,065,578 bytes; anonymous downloads matched
`SHA256SUMS.txt`. The owner's rule behind it: a well-designed screen needs no
explanation, so helper paragraphs, repeated tooltips and "where this is kept" notes
were removed, and only what prevents a wrong or irreversible action stays, in one
sentence. The download website was redesigned in English (#127) and cut down the same
way (#128).

Published 2026-09-29: #125 (**0.1.54**, page properties) is merged at the owner's word
("同じ字で公開してください") and published as
[v0.1.54-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.54-preview.1)
by release run `36530029192` from main's CI run `36529091919` (source `f46a187`).
The release carries Windows 202,713,600 bytes, Mac 170,175,782 bytes and
`irori-0.1.54-full.nupkg` 202,074,276 bytes; anonymous downloads matched
`SHA256SUMS.txt`. #124 (the design record alone) was closed as carried by #125.

Page properties, 2026-09-29 (**0.1.54**; [ADR 015](decisions/015-page-properties.md) stage 1): the owner asked for
Notion-like properties above a knowledge page instead of hand-written YAML
frontmatter. Every Markdown page of the knowledge layer except `index.md` now opens
with its title and description as the heading and one row per property
(`src/app/PageProperties.tsx`, `src/app/PageEditor.tsx`); irori assumes no folder
names. The optional `.property/property.json` (irori-templete ADR 005), read by the
new `HostAPI` method `pageProperties` with the person's actor from the KB's
`git config user.email`, supplies selects, required keys and the keys a type adds.
Edits rewrite one value in place in the YAML source (`src/domain/properties.ts`), so
comments, order, quoting and flow collections survive; broken frontmatter opens as
YAML and is left alone. Saving a changed page sets every `auto: last-change`
property to `{ by: human:<id>, at }` in the editor's own text first, so autosave
does not loop. Verified with `npm run build`, `npm test` (new
`tests/properties.test.ts`) and `xvfb-run -a npm run test:ui` (new
`scripts/properties-ui-smoke.ts`). Not done: pickers for `resource`, `sources` and
`relations`, **確認済みにする**, tag suggestions, a new page from a type (stages 2
and 3), and native IME in the property fields.

Published 2026-09-28: #122 (**0.1.53**) is merged at the owner's word ("マージして公開して")
and published as
[v0.1.53-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.53-preview.1)
by release run `36428007641` from main's CI run `36426700197` (source `d54aae9`).
The release carries Windows 202,679,296 bytes, Mac 170,128,671 bytes and
`irori-0.1.53-full.nupkg` 202,039,339 bytes; anonymous downloads matched
`SHA256SUMS.txt`.

Make a hibachi here and publish it, 2026-09-28 (**0.1.53**): the owner asked for the reverse of cloning — a hibachi
made in the app that becomes a GitHub repository. **hibachi を追加 → 新しく作成**
creates a folder, starts Git on `main`, registers it and commits only
`.irori/scope.json` and `.gitignore`; **GitHub にもリポジトリを作成する** publishes it in
the same step. In the 変更 view an ordinary-folder hibachi gets **Git を始める**, and a
hibachi without a remote gets **GitHub に公開…**, which runs `gh repo create`
(private by default), adds `origin` and pushes through the existing push path
with the authorship notes ([GIT](GIT.md#making-a-hibachi-here-and-publishing-it)).
New `HostAPI` methods: `createSpace`, `gitInit`, `githubAccount`, `gitPublish`;
`src/git/github.ts` runs gh. Verified with `npm run build`, `npm test`
(`tests/git-publish.test.ts`) and `scripts/git-ui-smoke.ts` with a stand-in gh.
Unverified: a real `gh` against github.com (repo creation, `git_protocol`,
organizations without `read:org`), macOS and Windows. The new hibachi does not
copy the irori-templete structure.

Published 2026-09-28: #120 (**0.1.52**) is merged at the owner's word ("マージ公開までやって")
and published as
[v0.1.52-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.52-preview.1)
by release run `36376072906` from main's CI run `36375356486` (source `b002eb2`).
The release carries Windows 202,672,128 bytes, Mac 170,114,421 bytes and
`irori-0.1.52-full.nupkg` 202,031,825 bytes; anonymous downloads matched
`SHA256SUMS.txt`. Drive mounts, editable and read-only, use rclone's full cache
(`CacheMode` 3, 2 GiB and 7 days per mount), so a file read once is not
downloaded again on reopening or on the 25 s re-read. Checked: build, unit tests
with rclone 1.75.1 and the option types in rclone's own `options/set`.
Unverified: a real mount on macOS or Windows 11.

Published 2026-09-28: #118 (**0.1.51**) is merged at the owner's word ("マージまでしていいよ",
then "公開して") and published as
[v0.1.51-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.51-preview.1)
by release run `36374442510` from main's CI run `36372933316` (source `79dcffa`).
It carries Windows 202,672,128 bytes, Mac 170,114,933 bytes and
`irori-0.1.51-full.nupkg` 202,030,746 bytes; anonymous downloads of all three
matched `SHA256SUMS.txt`.
- The irori mode rail button shows `assets/irori-mode-icon-256.png` at 40 px,
  dimmed unless hovered or current. The 2048 px master was upscaled from the
  owner's `irori-agent-mode.png` with Real-ESRGAN and given `irori-icon.png`'s
  tile silhouette. Checked in the dark theme's screenshots only; not yet seen
  in the light theme or an installed app.
- `harness-ui-smoke.ts:271` failed on every CI run of main at `d3f46b9` and of
  this PR: the done-message count could be taken before the OpenCode
  conversation's history loaded, so the check read the previous run's
  `default` session. Both OpenCode access checks now poll the session.

Published 2026-09-27: #114 (**0.1.48**), #115 (**0.1.49**) and #116 (**0.1.50**)
are merged at the owner's word ("全部マージしていいよ") and published together as
[v0.1.50-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.50-preview.1)
by release run `36322699549` from main's CI run `36322115768` (source `be6c046`).
0.1.48 and 0.1.49 were never published on their own. The release carries Windows
201,456,128 bytes, Mac 168,933,078 bytes and `irori-0.1.50-full.nupkg`
200,816,614 bytes. The three entries below describe the branches; "not yet
merged" in them is superseded. PR CI flakes seen on the way, both passing on
rerun: `harness-ui-smoke.ts:271` (an OpenCode session read as `default` once) and a
Linux `npm ci` headers download reset. The owner verifies real CLIs (Hermes, Pi
and Hermes running `hibachi`, Codex/OpenCode picking `hibachi-*` sub-agents,
Claude Code as the irori agent in full access).

irori agent parity, 2026-09-27 (branch `feat/irori-agent-parity`, stacked on
`feat/schema-settings` and `feat/hibachi-agent`, not yet merged; **0.1.50**): the
owner asked that the irori agent and hibachi agents have the same shape. There
is no "hibachi mode" label any more. The irori agent's screen edits its folder
with the same Schema settings as a hibachi (root `AGENTS.md` only as
instructions, never deleted; skills from its `.agents/skills`; rules; hooks),
through the same four `HostAPI` methods with its id as the scope;
`SchemaSettingsService` now resolves a `SchemaFolder` (a hibachi's checkout or
`YourAiService.schemaFolder`) and keeps the path, alias and hash rules; writes
wait while the irori agent runs. The irori agent starts in full access on every
CLI, Claude Code included (`yourAiAccess` removed), with the composer's access
pill; on Claude Code the `PreToolUse` write hook still decides in
`bypassPermissions` and sub-agents inherit the mode. Pi and Hermes Agent, which
load no sub-agents from files, get a `hibachi` command on the run's `PATH`
(`src/agents/hibachi-bridge.ts`): a loopback server with a per-run token, a
launcher in irori's data directory running irori's own executable as Node, and
a hand-off that starts that hibachi's own run (same CLI and model,
`defaultAgentAccess`) as the one run the irori agent's hold admits, reports its
words back and appears in both logs; `brainsCommandPreamble` replaces the
direct-work preamble. Verified with `npm run build`, `npm test` (new
`tests/hibachi-command.test.ts`) and `xvfb-run -a npm run test:ui` (the irori
agent smoke now covers the settings, the access pill and a Pi hand-off through
the real Electron-as-Node launcher). Unverified: real Claude Code in
`bypassPermissions` as the irori agent, real Pi/Hermes shells running `hibachi`
(environment and tool timeouts), `hibachi.cmd` on Windows, installed apps
([YOUR-AI](YOUR-AI.md#limits)).

Schema settings, 2026-09-27 (branch `feat/schema-settings`, not yet released):
the brain panel's Schema section lists 指示 / Instructions (`AGENTS.md` at the
root and in knowledge folders), スキル / Skills, ルール / Rules
(`.claude/rules/*.md`) and フック / Hooks (`hooks` in `.claude/settings.json`)
instead of the raw file tree, which stays behind a ファイルとして表示 toggle.
Each item opens a form on the stage; a skill is defined by name, description,
instructions and attached files rather than by writing `SKILL.md`. Storage is
unchanged. Four narrow `HostAPI` methods (`schemaSettings`, `readSchemaFile`,
`writeSchemaFile`, `moveSkill`) accept only those paths, inside the brain, with
no alias and hash-checked writes, and wait while a run, Git or a connection is
busy. Details and limits: [SKILLS](SKILLS.md#schema-settings). Verified with
`npm run build`, `npm test` and `xvfb-run -a npm run test:ui`, which gains
`scripts/schema-settings-ui-smoke.ts`. Not done: Codex/OpenCode/Pi hook formats,
binary attachments (text only, 2 MiB), and a real-agent check that Claude Code
picks up a rule or hook written this way.

Hibachi Agent, 2026-09-27 (branch `feat/hibachi-agent`, not yet merged or
published): the brain's AI panel and its entry points are called **Hibachi
Agent**. It starts in full access wherever the CLI offers it (`defaultAgentAccess`),
also for instructions sent from the Overview, and the open note's context chip
can be removed and put back. Runs no longer stop after 10 (your AI: 30) minutes;
Pi's `prompt` reply lost its 600-second deadline too, since an extension command
can hold it while the person answers. **Hermes Agent** is the fifth CLI
(`src/agents/hermes.ts`): `hermes chat --query-file - --format stream-json` with
the prompt on stdin, `--resume`, `-m` and `--yolo` (full access only), parsed per
Hermes's `stream_json.py`. It is exercised only by a protocol fixture; Hermes is
not installed here. Every composer has a **model pill** fed by the new HostAPI
`agentModels(agent)` (`src/agents/models.ts`, cached per CLI version): Codex
`model/list` and Claude Code `supportedModels()` were read live from codex-cli
0.156.1 and Claude Code 2.1.280 without generating text; OpenCode and Pi lists are
fixture-parsed; Hermes takes a typed name. The model travels as `StartRun.model`
(validated, never an option) to each CLI's own model setting. **Your AI** runs on
any CLI, chosen with its model in its panel and kept in the device settings.
Claude Code keeps sub-agent delegation, its write hook and standard access; other
CLIs get a preamble naming each brain's folder and telling them to read its
`AGENTS.md` first, and run in full access, with no enforced write boundary
([YOUR-AI](YOUR-AI.md)). UI smokes whose fixtures assumed the old standard access
or the old label now select or seed it explicitly. Details:
[HARNESSES](HARNESSES.md). Unverified: a real Hermes run, Hermes's field names
beyond its source, real OpenCode/Pi model lists, and model-switching resume on a
real CLI.

Names and sub-agents, same branch, 2026-09-27 (owner's decisions): all copy and
the text irori writes for agents now say **hibachi** for a brain, **hibachi
agent** for its AI, **irori agent** for "your AI", and **irori mode** for the
Overview level; "irori" alone is still the app, and code identifiers are
unchanged. Sub-agents are named `hibachi-<slug>`, and irori now writes each handed hibachi's definition itself,
only when the file is absent, for the irori agent's CLI: `.claude/agents/*.md`,
`.codex/agents/*.toml` (`name`, `description`, `developer_instructions`) or
`.opencode/agents/*.md` (`mode: subagent`). Codex and OpenCode therefore get the
delegating preamble; Pi and Hermes keep the direct one. The `brain-agents` skill
is no longer in the starter and the "update the definitions" request button is
gone; the irori agent's screen lists each hibachi's definition files. Unverified:
real Codex/OpenCode runs, including whether Codex loads project `.codex/agents`
for the untrusted irori agent folder ([YOUR-AI](YOUR-AI.md)).

Stray errors, 2026-09-27: #112 (**0.1.47**) is merged at the owner's word and
published as
[v0.1.47-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.47-preview.1)
by release run `36251799999` from main's CI run `36251195816` (source `e97e88e`).
The release carries Windows 201,437,696 bytes, Mac 168,944,269 bytes and
`irori-0.1.47-full.nupkg` 200,796,944 bytes. The owner's 0.1.46 clone of the
private mock KB worked, but the error bar showed "Unknown or ambiguous cloud owner".
Reproduced in Electron with the real repository (clone → open → remove that
workspace on the start screen → open another). `openWorkspace` asked
`cloudConnections` for the removed workspace's ID. It now skips that ID once the
host no longer lists it (removal already unregisters its connections). The
missing-owner error and an unreadable `.irori/cloud-mounts.json` now have wording
a person can act on. `git-ui-smoke`'s intermittent failure at the
refused-then-retried resolution was traced to a lost click. The resolve buttons
were disabled during any conflict re-read. `GitPanel` now keeps them enabled
while the conflict on screen is the selected file's (the host's version check
still refuses a stale one). Resolving drops a re-read in flight, which otherwise
reported the resolved file as changed. The smoke holds that re-read open to
prove both. Windows `test:package` once missed its autosave wait (about 1 in 60
runs, no detail). `replaceFile` (`src/host/local-json.ts`) now retries a temp-file
rename that Windows refuses with `EPERM`/`EACCES`/`EBUSY` for about 3 s; it is
used by note save, note move and conflict resolution. That is the likely cause,
not a proven one: 40 loaded Linux packaged runs never reproduced it. `package-smoke`
prints the file, the editor text and any messages if it recurs.

GitHub clone authentication, 2026-09-26: #110 (**0.1.46**) is merged at the
owner's word and published as
[v0.1.46-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.46-preview.1)
by release run `36238298132` from main's CI run `36237777808` (source `c1bdeb9`).
The release carries Windows 201,433,600 bytes, Mac 168,949,896 bytes and
`irori-0.1.46-full.nupkg` 200,795,381 bytes. The owner could not clone a private
repository after `gh auth login`: Git uses gh only after `gh auth setup-git`.
`GitProcess.run` (`src/git/process.ts`) now retries a network operation that
`https://github.com` refused (authentication, or "repository not found") once
with `-c credential.https://github.com.helper=` followed by gh's
`auth git-credential` helper, found on irori's child PATH. The empty value clears
other helpers for that host only, so a stale keychain entry cannot answer first.
Nothing is written to Git configuration. `GitError` appends Git's last lines
after a blank line, with URL credentials, GitHub tokens, `password=`/`token=`
values and the home directory removed. The renderer's `ErrorMessage` folds them
under 詳細, and `errorText` replaces `String(e)`, so messages no longer read
"Error: Error:". A failed clone removes the empty folder it made. The
registration dialog's empty preview is hidden. Tests: `tests/git-github-cli.test.ts`
(stand-in git/gh; real Git for helper precedence) and a failed clone first in
`git-ui-smoke`. On #110's CI, `git-ui-smoke`'s conflict resolution step (untouched)
and the Windows `test:package` autosave poll each failed once; unchanged reruns
passed, and three local `git-ui-smoke` runs passed. Not yet tried against a real
private repository from an installed app.

Delivery, 2026-09-26: #107 (file viewers) is merged with the owner's go-ahead,
and **0.1.45 is published** as
[v0.1.45-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.45-preview.1)
by release run `36233968176` from main's CI run `36233474364` (source `6e63563`).
The release carries Windows 201,434,624 bytes, Mac 168,938,194 bytes and
`irori-0.1.45-full.nupkg` 200,795,242 bytes. #107's first CI run failed once in
`links-ui-smoke`: the reference scan hit its time budget on the runner and
reported "not every note was checked". That suite does not touch the viewers.
An unchanged rerun passed.

File viewers, 2026-09-26: **0.1.45** is prepared on `feat/file-viewers`. The
owner asked to be able to see at least PDF, PPTX, DOCX and XLSX. Files with a
viewer (`src/domain/viewers.ts`: PDF, Word `.docx`, PowerPoint `.pptx`,
spreadsheets `.xlsx/.xlsm/.xls/.ods`, images) now open on the stage instead of in
the external application. `host.read`/`cloudRead` return them as a view-only
`Document` (`viewer` set, empty text, version from size and mtime, so the
existing reconcile reloads a changed file), and the new `viewerBytes` HostAPI
method hands the bytes over after the same scope/Drive resolution, an extension
check and a 100 MiB limit. The renderer draws them with pdf.js, docx-preview,
@jvmr/pptx-to-html and SheetJS 0.20.3 (from SheetJS's CDN; npm's `xlsx` is the
vulnerable 0.18.5), each loaded lazily (`src/app/FileViewer.tsx`,
`src/app/viewers/`). pdf.js's CMaps, standard fonts and decoders are bundled as
lazy chunks because the CSP refuses fetch; Office markup is neutralized
(`safe-dom.ts`) and rendered in shadow roots. The notices generator now also
copies licence files from package subfolders the bundle used (pdf.js fonts and
wasm). Details and limits: [file viewer libraries](libraries/file-viewers.md).
Tests: `tests/viewers.test.ts`, a Drive case in `connections.test.ts`, and
`viewers-ui-smoke` with fixtures in `tests/fixtures/viewers/`.

Delivery, 2026-09-26: #103, #104, #96 and #105 are merged with the owner's
go-ahead, and **0.1.44 is published** as
[v0.1.44-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.44-preview.1)
by release run `36212990477` from main's CI run `36212468170` (source `f31164d`).
It carries your AI (0.1.42), the motion and finish (0.1.43) and the conflict
re-read (0.1.44); 0.1.42 and 0.1.43 were not published on their own. The
release was published with 0.1.44's first notes, which described only the fix.
Its title and notes were then replaced with this repository's notes covering
everything since 0.1.41; the "Exact package" section was kept.

The release carries Windows 198,849,536 bytes, Mac 166,497,490 bytes and
`irori-0.1.44-full.nupkg` 198,210,248 bytes. Main CI on `8511b90`
(`36211591365`) had failed twice in `git-ui-smoke`, which is what #105 fixes. The
hourly drift check failed while main held unreleased changes.

Conflict re-read, 2026-09-26: **0.1.44** is prepared on `fix/git-resolve-reread`.
A refused **統合内容を保存して解決** (the conflicted file changed on disk) now reads the
conflict again at once (`GitPanel.resolveConflict`). Before, a conflicted file's
status stayed `UU`, so only the file watcher's event refreshed the conflict's
version; when that event came late, the second attempt was refused too. This is
what failed `git-ui-smoke` twice on CI (#103's first run and `main` CI
`36211591365`), each time passing on a rerun.

UI v5 motion, 2026-09-26: **0.1.43** is prepared on `feat/ui-v5-motion`, stacked
on your AI. Levels move with a zoom (`goToLevel`, 560 ms from the Overview into a
brain around the clicked brain, reversed going back, none under reduced motion);
sheets rise over a fading backdrop; a permission request arrives with an
overshoot. A screen-capture script (`scripts/ui-screens.ts`) produced the main
screens in hearth/ja, dark/en and light/ja for comparison with the canvas, which
led to: Schema files keeping their `.md` in the tree, the home's Schema card
listing instruction files first, a house on the home crumb, the graph fitting at
most at 1:1, and the Overview using the chrome button look and a two-line header
for your AI. The Overview smoke checks the zoom and its absence under reduced
motion. This completes the six stages of the v5 plan.

Your AI, 2026-09-26: **0.1.42** is prepared on `feat/your-ai`. Your AI is the
person's own Claude Code agent, run from `~/irori/you` (device record
`your-ai.json`, id reused for its conversations), set up from the Overview with
an irori-written starter (`AGENTS.md`, the `brain-agents` skill, an empty
`.claude/agents/`). A request carries the workspace's free brains (`brains` on
`StartRun`); the host resolves their folders as `additionalDirectories`, names
each brain's sub-agent (`brainAgentNames`) in a preamble, holds those brains for
the run (`busy`), and keeps writes in bounds with a `PreToolUse` rule
(`src/agents/delegation.ts`). Hand-offs are forced to the foreground, since a
background sub-agent's edits are refused without a prompt. Events carry
`delegate` (hand-off start, sub-agent steps and requests via `canUseTool`'s
`agentID`, the `task_notification` report). The host now announces the end of
every request (`resolved`), and every view uses that instead of "a later event
arrived", which also fixes Claude Code brain runs where the tool-call message
came after its request. Renderer: the Overview's island has **あなたの AI | Brain
の AI**, the map has the hearth orb with hand-off lines and sparks, and the Your
AI screen shows the folder and each brain's definition. Tests:
`tests/your-ai.test.ts`, a Claude protocol fixture
(`tests/fixtures/claude-your-ai.mjs`), `your-ai-ui-smoke`, and the opt-in real
run `npm run test:your-ai`, which passed with Claude Code 2.1.280 on 2026-09-26
(see [YOUR-AI](YOUR-AI.md)).

Delivery, 2026-09-26: PRs #97–#101 are merged with the owner's go-ahead, and
**0.1.41 is published** as
[v0.1.41-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.41-preview.1)
by release run `36155578107` from main's CI run `36154273703` (source `a49c1a4`),
which passed first time. It carries the whole v5 switch: 0.1.38, 0.1.39 and
0.1.40 were not published on their own, and the 0.1.41 notes cover everything
since 0.1.37. The release carries Windows 198,837,248 bytes, Mac 166,474,608
bytes and `irori-0.1.41-full.nupkg` 198,197,251 bytes. The hourly drift check
failed once while the stack was being merged (main held 0.1.39 for more than an
hour while the owner's answers were pending).

UI v5, 2026-09-25: the owner approved the v5 design canvas and asked to switch
the whole interface to it. [ADR 014](decisions/014-ui-v5.md) records the
decisions: the brain (one registered KB with its Schema, Knowledge and Contents)
is the unit, a workspace is any combination of brains, the levels are Overview →
Brain → Note, each brain's AI is its CLI agent, your AI is the person's own agent
that hands tasks to brain AIs, brains get an editable icon and colour, and ember
belongs to the AI alone. The owner answered the three questions (default language, your AI's
folder, where brain identity is stored) on 2026-09-26 with the defaults the ADR
used. The work lands as stacked pull requests.

UI v5 Overview, 2026-09-25: **0.1.41** is prepared on `feat/overview`, stacked
on brain identity. The renderer no longer holds the brain on show while its AI
runs or has a queue: another brain can be chosen and run its own AI (the host
already allowed one run per scope). A brain keeps the AI chosen for it. A queue
goes on when its brain's run completes even while another brain or the
Overview is on show (`sendNextQueued`); a stopped or failed run still pauses
it. The conversation snapshot carries the requests a run waits on now
(`Conversation.requests`, `withRequests`), since saved history keeps them only
as text, so a request can be answered after switching brains or from the
Overview. The rail's **全体** opens the Overview (`Overview.tsx`,
`overview.css`): a map (deterministic rows by category in `domain/overview.ts`,
reference lines from run records whose sources belong to another workspace
brain) with a **Brain の AI** island (state, request cards, stop, resume, and a
composer that sends or queues to a chosen brain), and a side-by-side view (AI /
Schema / Knowledge / Contents per brain). The ⌘K palette gains **すべての Brain**,
grouped by brain; the search host now supersedes a scan only within the same KB,
so scans of different KBs run side by side. The workspace cannot be left while
any brain's AI runs. New `overview-ui-smoke` (two fixture runs at once,
switching during a run, a background queue, answering, stop/resume, sending and
queueing from the Overview); unit tests for the layout, the reference lines, two
brains' runs with live requests and per-KB scans. Your AI (the hearth of the map)
is phase 5.

Brain identity, 2026-09-25: **0.1.40** is prepared on `feat/brain-identity`,
stacked on the brain views. `.irori/scope.json` gains an optional `appearance`
(`icon`: a glyph of 24, one or two characters, or an image `.irori/icon-<hash>.<ext>`;
`color`: one of eight) and `category` becomes optional, following the ADR's
default for the open question (identity shared through the KB). HostAPI adds
`updateSpace` (name, category, appearance; validated, atomic, keeping unknown
fields; refused while the brain's AI, Git or a connection is busy) and
`saveSpaceIcon`. `BrainSettings.tsx` is the sheet (name, category, previews,
icon kind and glyph grid, colours), opened from the brain menu and the home.
`BrainTile` draws glyphs, characters and images everywhere. New
`brain-settings-ui-smoke`; `space-settings.test.ts` covers the declaration.
A KB without a category cannot be opened by 0.1.39 and earlier.

UI v5 brain views, 2026-09-25: **0.1.39** is prepared on `feat/ui-v5-brain-views`,
stacked on the foundation. A brain's views take the stage instead of opening
dialogs: **Home** (`BrainHome.tsx`, replacing the welcome: identity, today's
note, new note, terminal, Schema / Knowledge / Contents cards, recent changes
and runs), the **graph** (`OntologyPanel` in a `StageView`: filters, dotted
canvas, detail card, legend, entity list behind the table button, index state
in the bar) and **materials and outputs** (`KnowledgePanel`, two columns). A
reload no longer switches views; only opening a document does (`show`). The
link button counts backlinks and lists them in a popover (`Backlinks.tsx`).
Search is a ⌘K palette with brain chips, arrow-key choice and marked matches.
Two delegated branches were merged: the Drive connection dialog as a two-column
sheet (`connections.css`, secondary actions in ⋯ menus) and the Start screen
(`startup.css`: workspace rows with brain tiles, the brains ↔ workspaces
diagram, combining brains, adding a brain from a folder or GitHub). The file
tree stays mounted behind Changes so open folders stay open. Smokes follow the
views (regions instead of dialogs, the palette's chips, the popover) and
disambiguate the home's duplicate actions.

UI v5 foundation, 2026-09-25: **0.1.38** is prepared on `feat/ui-v5-foundation`.
`src/app/tokens.css` carries the canvas's tokens for the hearth, light and dark
themes (the old role names remain as aliases), Geist and Geist Mono are bundled
as variable woff2, and the theme setting gains `hearth`, which the system choice
shows in a light desktop. The five-pane `LayerExplorer` is replaced by a 64 px
rail (`Rail.tsx`: brains in workspace order with running and waiting states,
the Overview's reserved place, add, search, settings) and one brain panel
(`BrainPanel.tsx`: header, search, Files | Changes, and resizable Schema,
Knowledge and Contents sections with Drive upload and read-only badges). The
stage carries a crumb bar (`NoteBar.tsx`) with the save state, backlinks, the
note's details (location, human lines) and its menu (rename and move, delete,
Drive actions, reload, save, table or source, code assistance, materials); the
terminal is a drawer at its foot. The AI panel shows the brain's Schema line,
steps as a timeline (`AgentLog.tsx`), permission cards and a composer with
brain-tiled references and **＋ 参照**. Git's Changes view serves the brain on show,
with numbered diff cards on the stage. Settings (theme, Markdown font, language,
updates, pending-upload recovery) moved to the rail; Ctrl+K opens search and
Ctrl+` the terminal. Brain tiles use the name's initial on a colour derived
from the scope ID until identity becomes editable. Every Electron UI smoke that
selected by the old structure was rewritten; `layers-ui-smoke` now proves the
rail and brain panel.

Delivery, 2026-09-25: PR #94 is merged with the owner's go-ahead, and **0.1.37
is published** as
[v0.1.37-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.37-preview.1)
by release run `36091671804` from main's CI run `36091077153` (source `5270ac9`),
which passed first time. The release carries Windows 198,651,392 bytes, Mac
166,238,512 bytes and `irori-0.1.37-full.nupkg` 198,011,147 bytes.

Drive folders in KBs, 2026-09-25: **0.1.37** is prepared on `feat/drive-in-kb`
from the owner's decision to drop the separate Google Drive frame
([ADR 013](decisions/013-drive-folders-in-kbs.md), superseding ADR 002 Q02's
workspace-owned connections). The sidebar's Drive row, its styles and the
workspace dialog entry points are removed; the header **クラウド接続** opens the
open KB's connections; workspace connections are no longer mounted on opening a
workspace; `CloudService.moveConnection` moves one into a KB keeping its mount
ID, folder, name and access (a duplicate folder only unregisters the workspace's
copy); `removeWorkspace` unregisters a workspace's own connections instead of
refusing; the materials panel prepares uploads for the open KB. The workspace
Drive UI smoke is rewritten for the move, and the layers smoke no longer drags a
Drive row.

Delivery, 2026-09-25: PRs #90 (0.1.34), #91 (0.1.35) and #92 (0.1.36) are
merged with the owner's go-ahead, and **0.1.36 is published** as
[v0.1.36-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.36-preview.1)
by release run `36070496716` from main's CI run `36069692901` (source
`7127111`). #92's pull-request verify first failed in `git-ui-smoke`'s five-second
wait for the resolved-conflict count, a known timing-sensitive step it does not
touch; the failed job alone passed on rerun, and main's CI passed first time.
The release carries Windows 198,652,416 bytes, Mac 166,234,704 bytes and
`irori-0.1.36-full.nupkg` 198,012,875 bytes. 0.1.34 and 0.1.35 were not published
on their own.

Drive editing completed, 2026-09-25: **0.1.36** is prepared on
`feat/drive-complete`, stacked on 0.1.35, from the owner's request to finish every
remaining Drive item at once. Four delegated branches (three on Fable) were
merged: rename/move/delete through the mount (`moveEntry`/`deleteEntry`,
`Entry.connection` for connection roots, a sidebar menu and document toolbar,
`CloudEntryActions.tsx`); images in editable Drive notes (`ImageService` takes the
cloud service; exclusive direct writes); a save-time Drive version check
(`operations/stat` MD5 against the editor's starting bytes, skipped for items in
`vfs/queue`, bounded to 5 s, `vfs/refresh` on conflict; a 25 s re-read of open
Drive documents); and upload failure reasons (`src/cloud/upload-errors.ts`
classifies rclone's stderr ERROR lines into path + category, matched to failing
`vfs/queue` items, shown as `CloudConnection.uploadError`). The lead added
leaving unsent changes when disconnecting or making a folder read-only, since a
permanent failure otherwise trapped the folder. [ADR 012](decisions/012-drive-editing.md)
is updated. Unit tests: 280 pass.

Drive editing, 2026-09-25: **0.1.35** is prepared on `feat/drive-editing`,
stacked on 0.1.34, from the owner's statement that materials in `contents` are
edited and added to, not read-only. [ADR 012](decisions/012-drive-editing.md)
records the design: per-connection `access` (new connections `read-write`,
older declarations stay `read-only` until switched), sign-in with the `drive`
scope and **書き込みを許可** to sign older accounts in again under the same
remote, rclone's write cache for editable mounts with a per-mount
`description`, in-place hash-checked saves (never temporary file and rename),
workspace Drive documents saved and drafted through the cloud service, pending
uploads from `vfs/stats` shown in the dialog and guarding disconnect, access
changes and quitting, notes added from the sidebar, and **フォルダを開く**.
Connection tests cover mount options, in-place saving with drafts and
conflicts, read-only refusals, added notes, pending uploads, workspace
documents and signing in again; the package smoke now expects the `drive` scope.

Windows Drive folders, 2026-09-25: **0.1.34** is prepared on
`fix/windows-drive-mount` from the owner's report that a connected Drive folder
showed `UNKNOWN: unknown error, realpath` on Windows, in both the workspace Drive
list and a KB's materials. The mount itself succeeded. `CloudService.resolve`
called `fs.realpath` on the path, and on Windows rclone's WinFsp volume mounted
on a folder is a junction to `\??\Volume{GUID}` with no DOS name, so libuv's
`GetFinalPathNameByHandleW(VOLUME_NAME_DOS)` fails and Node reports `UNKNOWN`
for every path in the mount (nodejs/node#50019, closed as not planned).
`resolve` now walks the components below the verified mount point with `lstat`
and refuses any link, as `parent()` already did above it. A connections test
models the Windows failure and fails on the old code with the same error. The
cloud dialog also stops showing `rclone <version> · …` when mounting is
available; the line appears only when a prerequisite is missing or mounting is
unusable.

Delivery, 2026-09-25: PRs #86 (0.1.31), #87 (0.1.32) and #88 (0.1.33) are
merged with the owner's go-ahead, and **0.1.33 is published** as
[v0.1.33-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.33-preview.1)
by release run `36049854031` from main's CI run `36048278155` (source
`8692623`). Its Windows package job first failed when the packaged app's first
heading took longer than the smoke's five seconds; the failed job alone passed
on rerun. The release carries Windows 198,637,056 bytes, Mac 166,244,038 bytes
and `irori-0.1.33-full.nupkg` 197,997,545 bytes. 0.1.31 and 0.1.32 were not
published on their own; an installed 0.1.29 or later is offered 0.1.33 in the app.

Interface language, 2026-09-25: **0.1.33** is prepared on `feat/ui-language`,
stacked on 0.1.32, from the owner's request to choose English or Japanese as
the system language. [ADR 011](decisions/011-interface-language.md) records the
design: a `language` device setting (`ja` default, `en`), chosen in the display
settings menu and applied live from the App root; `t(ja, en)` in
`src/domain/i18n.ts` at each use site in both processes, with the Japanese text
unchanged so existing tests keep selecting by it. About 1,100 `t()` calls across
60 files were written by five delegated agents with disjoint file ownership and
then reviewed. Knowledge-base content, agent prompts, matching strings and tool
output are not translated. The new `language-ui-smoke` visits the workspace, a
note, the cloud, search and note dialogs, the AI panel, source control, a host
error and the startup screen after a restart with English-named fixtures, and
fails on any Japanese interface text. Known limits: text already in component
state, and an open editor's own chrome, change language when shown again.

Resizable explorer panes, 2026-09-25: **0.1.32** is prepared on
`feat/resizable-explorer-panes`, stacked on 0.1.31, from the owner's request to
size each knowledge and materials frame freely. `LayerExplorer` replaces its CSS
grid with a vertical `react-resizable-panels` group (Schema, knowledge,
materials, and the workspace Drive list when present) and a horizontal group
per shared row (personal, team), saved through `layoutStorage` like the
workspace panes. Folds follow the reader's drags only (`isUserInteraction`); a
layout pass that squeezes a row re-applies the reader's folds. The rule meant to
stretch `.sidebar` in its pane selected `.workspace-panes > .explorer-pane`,
which never matched because the library wraps each pane in its own element; the
old grid's intrinsic height hid that, and the selectors now start at the pane. Folding both panes of a row collapses
the row to its heading, and a row dragged below its minimum folds both panes.
The settings schema and request validator allowed layout keys of 64 characters,
while the library writes `react-resizable-panels:<group>:<panel ids>`; the
three-pane workspace key is 67, so the sidebar and AI panel widths with the
panel open were never saved. The limit is 160. `layers-ui-smoke` drags each
border and checks the saved layouts; `settings.test` stores the 67-character key.

Dialog contrast and Drive folder choice, 2026-09-25: **0.1.31** is prepared on
`fix/dialog-contrast-cloud-folder` from the owner's report. `.modal` painted a
fixed white panel while inheriting the dark theme's light text (contrast 1.26:1
measured), so the cloud connection dialog was unreadable; panels now use
`--surface`/`--ink`, the remaining literal colours in dialogs and the Git panel
use tokens, and `CloudRecovery` gains its missing panel. The Drive folder list
could only choose a subfolder through its radio button, so a folder reached with
**開く** could never be connected. The opened folder now has
**「名前」を接続先にする**, the chosen row is highlighted and the form scrolls
into view. `cloud-ui-smoke` connects an opened shared-drive folder and asserts
dialog contrast above 4.5:1 in both themes; it fails on the old stylesheet.

Delivery, 2026-09-23 (night): PR #84 is merged and **0.1.30 is published** as
[v0.1.30-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.30-preview.1)
by release run `35851726103` from main's CI run `35850884875` (source
`2814b93`): Windows 198,617,600 bytes, Mac 166,267,685 bytes and
`irori-0.1.30-full.nupkg` 197,977,634 bytes. The release was published from a
draft, and the public list read with the app's headers named its six files on
the third check, a minute after publication. Install 0.1.30 rather than 0.1.29
by hand; it is the first version that finds a release the list shows without
files.

Release list fallback, 2026-09-23: **0.1.30** is prepared on
`fix/release-asset-fallback`, with the owner's go-ahead. After 0.1.29 was
published, GitHub's release list served it without files for over half an hour,
so an installed irori could not be offered it. The update check now reads a
newer release's own `/releases/<id>/assets` when the list names no files (at
most three per check, never for the installed or older releases). `release.yml`
publishes from a draft 30 seconds after every file is uploaded and then reports
whether the public list, read with the app's headers, names the files; the drift
check reads each release's own assets. Verification: build, formatting and
`npm test`; the new test fails without the lookup. The drift lookup was run by
hand against 0.1.29 and found all four required files.

Delivery, 2026-09-23 (evening): PRs #79 (handoff), #80 (0.1.29) and #81 are
merged, and **0.1.29 is published** as
[v0.1.29-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.29-preview.1)
by release run `35845216421` from main's CI run `35843823360` (source
`93951b9`). Its Windows job first failed in the new update smoke: renaming the
freshly installed folder returned `EPERM` before any update ran. It passed on its
second attempt, and #81 now waits for such locks. The release carries Windows
198,619,136 bytes, Mac 166,268,652 bytes, `irori-0.1.29-full.nupkg` 197,978,744
bytes, `SHA256SUMS.txt` and both evidence files. PR #82 pointed the download
manifest at it and Pages run `35845928596` deployed it. The site bundle offers
the tag, and all three files match `SHA256SUMS.txt` when downloaded anonymously.

GitHub then served stale asset lists for the new release. Fetching the release
by id listed all six files as uploaded from 09:50:10 UTC, and downloads worked.
The release list, the by-tag lookup and the release page's asset fragment
returned no files, or all but the Setup.exe, for a quarter of an hour, and
alternated between stale and current answers afterwards. An installed irori
reads that list, so it offers 0.1.29 only once GitHub serves the current one;
two drift runs (`35846151308`, `35846225239`) failed on the same stale answer
while reporting main in step. A whitespace-only edit of the release body and a
same-value `prerelease` update did not clear it; re-uploading `SHA256SUMS.txt`
was refused because the name exists, and nothing changed.

In-app updates, 2026-09-23: **0.1.29** is prepared on `feat/in-app-update`. The
owner asked for an installed irori to update itself with one button, like the
Codex and Claude desktop applications, without downloading or reinstalling it by
hand. An installed irori now checks the public releases 10 seconds after it
starts and hourly, shows a newer version without a click, and
**更新して再起動** downloads it, verifies its size and `SHA256SUMS.txt` digest
over HTTPS, stages it and restarts through the window's own shutdown. Windows
applies Squirrel's full package with the installed `Update.exe`; the Mac swaps
in the bundle from the published disk image after `codesign`, identifier and
version checks, because Squirrel.Mac cannot accept an ad-hoc signature.
Releases now also publish `irori-<version>-full.nupkg`, and the drift check
requires it from 0.1.29. [UPDATES](UPDATES.md) and
[ADR 010](decisions/010-in-app-updates.md) describe the design and its trust
limits. Versions up to 0.1.28 still need one manual install of 0.1.29. The same
version also gives **端末の送信準備を復元** the navigation colors: on the startup
screen and in the sidebar it was a white button with pale text in the light
theme.

Verification: production build, formatting, **251 tests (244 passed, seven
environment-gated skips)** and **all fifteen Electron UI suites**, including the
rewritten update suite, pass. Mutating the checksum comparison, the HTTPS rule,
the streaming size bound, the download removal, the Squirrel result check, the
Mac identifier check or either rollback makes a test fail. The Windows and Mac
package jobs gain `test:update-package`, which applies the build's own update
file with the real platform tools. In [CI 35839263045](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/35839263045)
Squirrel's `Update.exe` applied 0.1.29 over an installation made to look like
0.0.1 in 11.3 seconds, and `--processStartAndWait` started
`app-0.1.29\irori.exe` after its parent exited. On macOS 26 the disk image was
staged, verified and swapped into a temporary Applications folder in 5.8
seconds, and Launch Services opened the new bundle and the previous one was
removed. The first real update between two published versions, and macOS App
Management's response to it on an approved installation, need the owner's
devices.

Delivery, 2026-09-23: PRs #75 (0.1.27) and #76 (0.1.28) are merged, and
**0.1.28 is published** as
[v0.1.28-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.28-preview.1)
from main's CI run `35758758467` (source `e8b6d5d`): Windows x64 198,609,408
bytes and Mac arm64 166,285,874 bytes. 0.1.27 was not published on its own;
the 0.1.28 notes cover both. PR #77 added the notes and download manifest, the
download website serves 0.1.28, both installers match `SHA256SUMS.txt` when
downloaded anonymously, and the drift check passes. The entries below describe
the branches before merge.

Editor assistance, 2026-09-23: **0.1.28** is prepared on
`feat/editor-assistance-toggle`, stacked on the unmerged 0.1.27 branch
`feat/user-access-policy`. The owner asked for editor conveniences to be shown
or hidden with one button. **コード支援 ON / OFF** in the document toolbar
switches syntax coloring, line numbers, folding, bracket assistance and
completions together in source files and Markdown code blocks, as
[EDITOR-ASSISTANCE](EDITOR-ASSISTANCE.md) describes. Source files now pick a
language from the filename. The choice is a device setting that survives a
restart and reverts on a failed write. Switching keeps the same editor, text,
selection and Undo history, and writes nothing to the note. Diagnostics and
project run buttons are still not implemented.

Verification: production build, formatting, **235 tests (228 passed, seven
environment-gated skips: no local rclone, OpenCode or Pi binary, and a
case-sensitive filesystem)** and **all fifteen Electron UI suites**, including
the new editor-assistance suite, pass on the stacked branch.

Owner follow-up, 2026-09-23: **0.1.26 is published** from PR #73; main is
`7726a93` after the download-manifest PR #74. **0.1.27** is prepared on
`feat/user-access-policy`, pending review and a new merge authorization.

The owner selected user-controlled write access, ordinary native CLI
capabilities and VS Code extension compatibility; [ADR 009](decisions/009-agent-access-and-extension-compatibility.md)
records the resolved decisions. The composer now offers truthful native/default
and full-access modes for Codex/Claude/OpenCode, with Pi native-only. Queued
instructions keep their mode and a change starts a fresh native session without
losing display history. The device recovery screen restores staged cloud bytes
after the connection/workspace is removed, without overwriting existing files.
Google OAuth/mounts remain read-only; their separate user-selected write policy
still needs writable transport, re-consent and provider acceptance.

[Real native trials](REAL-AGENT-ACCEPTANCE-2026-09-23.md) on 0.1.26 confirm
Codex/Claude actual note edits, schema invariance, explicit denial, active
cancellation and continuity after recreating host services/native processes.
Claude questions and person-line context also passed. Codex default-mode
structured questions remain unavailable; Pi/OpenCode lack configured models.
The lifecycle script now fails for missing gate events instead of passing a
zero-question/zero-approval run. Full-access mode has SDK/protocol coverage
and an actual OpenCode permission roundtrip, not new real-model acceptance.

The [VS Code compatibility probe](research/VSCODE-EXTENSION-COMPATIBILITY-2026-09-23.md)
passed seven actual extension-host checks in isolated official VSCodium
1.135.06055 (API 1.135.0): edit/save, language services, configuration/storage,
theme contribution, Node child, terminal and webview messages. This demonstrates
a compatible foundation; irori integration, VSIX installation and actual
third-party extension acceptance remain open. Code-OSS workbench integration
is the recommendation, not a completed host migration.

Verification: production build, formatting, **232 tests (228 passed, four
environment-gated skips)** including local rclone, and **all fourteen Electron
UI suites** pass. New coverage includes SDK/native access mapping, queue/session
mode isolation, the mode selector and orphaned-byte restoration. Relative links
and diff checks pass. Device trials, signed distribution and general-release
acceptance remain open. The historical entries below retain their dated scope.

Preview publication, 2026-09-23: the owner authorized PR #73, merged at
`aa0bbfe5d60bb83fc307091f3259c91660d1f249`. **0.1.26 is published** for Windows
x64 and Mac arm64 through [release run 35749374357](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/35749374357),
using the installers tested by [main CI 35748469575](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/35748469575).
The earlier unmerged/unpublished statements below are historical. The website
manifest now targets this release; Pages deployment is the publication step.
No new signing identity or general-release channel is involved.

Recovery audit follow-up, 2026-09-22: **0.1.26** is prepared on
`fix/audit-recovery`, from main `9c92f39`. The published preview remains 0.1.25;
this change is awaiting pull-request review and an authorized merge.
[AUDIT-2026-09-22](AUDIT-2026-09-22.md) records each finding, the implemented
response and the outstanding acceptance work.

Application note moves carry the person's line marks and update OKF relation
and source references alongside Markdown links, preserving unrelated YAML,
comments, BOM and line endings. Shared authorship follows Git-detected renames,
and a new clone receives the notes immediately or displays a partial-failure
notice while preserving the checkout. Graph outputs are checked before any
write; damaged/oversized generated modules can be regenerated through the UI,
and NFC graph links resolve decomposed local names. Normal note saves now also
reject oversized or NUL-containing text before touching the file or draft.
Healthy cloud connections clear transient errors; shutdown handles an already
absent mount only after independent verification. D04 advances by retaining and
checking the exact account/shared-drive identity of every new preparation.
Google permissions and mounts remain read-only, with no delivery IPC exposed.

Verification: production build, formatting, **229 behavior tests (225 passed,
four environment-gated skips)** and **all fourteen Electron UI suites** pass.
New tests failed before their repairs; integrated UI checks cover initial-clone
notes, person marks and OKF references after rename, broken/oversized graph
regeneration, declared-CSV protection and decomposed-name navigation. The
concurrent-search fixture now waits for its first request to reach the gate,
removing the observed test hang without weakening the cancellation assertions.
Disposable local rclone copy/checksum checks passed. Changed-document relative
links and `git diff --check` pass. No real model turn, Google account/mount,
installed Windows/Mac trial, package build or publication was performed locally.
The first remote CI attempt exposed missing author identity in the new clone
fixture's notes setup. Its disposable repository now declares its own fixture
identity and disables signing, independent of global Git configuration.

Remaining: writable capability/re-consent/verified transport, orphaned outbox
recovery UI, portable source/run/artifact provenance, native device/model
acceptance and long-term template evidence. Unsupported YAML aliases/multiline
references are reported rather than guessed; graph files are not a multi-file
transaction. Older entries below retain their milestone-specific evidence.

ObsidianUI controls, 2026-09-22: **Magnet Tabs** now marks the selected workspace
view, Git view and folder/clone registration mode with a moving indicator and
hover background. **Arrow Fill Button** serves the registration and workspace
submit actions and the welcome screen's new-note action. Both are adaptations of
the official MIT source in `src/app/obsidian/`, using irori's light/dark tokens;
Motion 13.4.0 is the only new direct dependency. Base UI keeps the toggle groups'
keyboard behavior and busy guards, and reduced motion updates live. Registration
now gives its input native initial focus, fixing an existing dialog/ToggleGroup
initialization race that consumed the first arrow press. See
[ADR 007](decisions/007-obsidian-ui.md) for sources, scope and update policy.

Verification: production build, format check, **204 behavior tests (197 passed,
seven environment-gated skips)** and all **fourteen Electron UI suites**. The
focused UI additions exercise keyboard selection, repeated activation, disabled
submit, live reduced motion and light/dark rendering. The first behavior run
stalled in the existing concurrent-search test; its isolated run and the full
rerun passed. No provider inference, installed Windows/Mac trial or local package
build was performed on the branch. Version 0.1.25 and its release notes
accompany this change: it was renumbered twice while 0.1.22, then #67's 0.1.23
and #69's 0.1.24, merged first. After merging `main` with all three:
production build, format check, 209 behaviour tests (205 passed, four
environment-gated skips) and all fourteen Electron UI suites
pass.

The graph index the knowledge base carries, 2026-09-22: the owner settled the
decision left open on 2026-09-17 — the pages of an Open Knowledge Format bundle
are the source of truth, and the graph is a module the knowledge base carries in
Git, `Knowledge_Base/ontology/`, that irori generates deterministically on
request and the person commits, so every device shows the same graph for the
same commit ([ADR 008](decisions/008-graph-index-module.md)). A declared
`.irori/ontology.json` still wins and is never generated over.
`GraphIndexService` (`src/host/graph-index.ts`) walks the bundle through
search's own walk (`SearchService.walk`, the same layer rules, exclusions and
limits), reads only each page's leading frontmatter with the host's `yaml`,
resolves each relation's `target` with `resolveNoteLink`, keeps it when it names
a page of the bundle, and writes `entities.csv`
(`id,label,note,parentId,group`), `relations.csv` (`sourceId,relation,targetId`)
and a fixed `index.md` — NFC paths, code point order, `\n`, no BOM, Papa Parse
quoting — through `FileService.writeGenerated`, only when the bytes change.
`readOntology` reads the module with the built-in mapping when no declaration
exists, and the view says which source it came from. `graphIndexStatus`
generates in memory and reports whether the tables on disk match and how many
entity and relation rows an update would add and remove, plus the relations
left out; the panel shows the graph first and that line when the check returns,
with **グラフ索引を更新**, or **グラフ索引を作成** when neither a declaration
nor a module exists. See [ONTOLOGY](ONTOLOGY.md).

Measured on this container with a disposable bundle: 2,000 pages cost 1.15 s
for a cold status (walk, read and parse), 55 ms warm (stats only, facts
remembered by size and modification time), 81 ms for the update, and the
longest gap between event-loop turns during a cold walk was 32 ms; 15,000
pages cost 7.2 s cold before the 2,000-entity refusal, 0.35 s warm, with a
9.6 ms longest gap. A folder holding more than 4,000 entries makes the walk
incomplete, which the check reports as an error rather than an index missing a
folder.

Verification: production build, format check, **209 behaviour tests (205
passed, four environment-gated skips)** — `tests/graph-index.test.ts` covers
identical bytes for reversed input and a reversed second KB, a decomposed file
name linked composed, every exclusion with its count, the label fallback, a
title with a comma read back through the reader, a duplicate collapsing, the
refusal above 10,000 relations with nothing written, freshness after a body
edit (current) and after a relation edit (the exact counts), the module read
with and without its relation table, a declaration winning and refusing
generation, and the guarded writer's boundaries. Mutation check: with the
relation sort removed, the byte test fails; with NFC normalisation removed,
three tests fail; restored, all pass. All **fourteen Electron UI suites**
pass in one run, where the ontology suite generates the index from a bundle,
sees three nodes, reads the stale counts after a page's relations change on
disk, updates to four nodes and opens a node's page, with the declared-CSV
journey unchanged before it. The Linux package and its smoke pass: 21,938,554
bytes archived and 89,396,019 unpacked, the host set unchanged (`yaml` and
`papaparse` were already the host's). `test:agents` and `test:lifecycle` were
not run; no model inference was used. Version 0.1.24 with its notes accompanies
the change; publication follows the merge.

Not done: a page's ordinary body links are not relations, only the
`relations` list is; pages kept outside `Knowledge_Base/` are not in the graph;
the index is generated on request, not on save; and a folder with more than
4,000 entries stops the check. Implemented by a Fable agent in its own
worktree and re-verified by the lead.

The package stopped carrying packages the application never loads,
2026-09-22: the Linux x64 archive falls from 115,078,717 to 21,902,040 bytes
and the application directory from 500,379,979 to 407,203,302, with no feature
removed; the unpacked directory, node-pty and rclone, is unchanged at
89,396,019. Those figures are 0.1.19's code; rebased on 0.1.22 the archive is
21,919,228 bytes and the directory 407,220,490.

Forge copied every production dependency although Vite had already bundled
the renderer's into `dist/`: 271 top-level packages, from React and Milkdown
to the Vue compiler and Babel parser that nothing imports, plus npm's `.bin`
links and hidden lockfile. The kept set is now read from the built host rather
than maintained: `scripts/build-host.mjs` keeps every package external, so
`dist-host/main.cjs` and `preload.cjs` name what the host loads as
`require("name")` or `import("name")` — fourteen packages — and
`packageAfterPrune` walks their `dependencies` and `optionalDependencies`
with Node's resolution and removes everything else under `node_modules`.
Twenty-five package directories remain. Zod and papaparse are used on both
sides and stay. The renderer's packages are not moved to `devDependencies`,
which would restate the classification by hand and take them out of
`npm audit --omit=dev`.

Since the bundle no longer carries each package's LICENSE, the build writes
one: `scripts/third-party-notices.ts`, a Vite plugin, takes Rollup's module
graph in `generateBundle`, maps each module under `node_modules` to its
package and emits `dist/third-party-notices.txt` — 210 entries of name,
version, declared licence and licence-file text, 282,864 bytes inside
`app.asar`. The graph rather than the chunks' modules, because a package whose
modules only re-export another's, `@milkdown/kit`, is in no chunk yet is what
the source imports; the first draft read the chunks and the package smoke
caught it. See [PACKAGING](PACKAGING.md) and
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md).

Verification: production build, format check, **205 behaviour tests (201
passed, four environment-gated skips)** after rebasing on 0.1.22, all **fourteen Electron UI suites**,
and the Linux packaged smoke, which now derives the host set from the archived
bundles and asserts that each of those dependencies is packaged, that every
other production dependency is not, and that the notices file is present and
names each of them at its installed version — while still driving the editor,
graph, terminal and both SDK imports inside the packaged application, which is
what shows the kept set is the loadable one. The new assertions fail on the
0.1.19 package (no notices file), on a build with the removal disabled
(`@base-ui/react` packaged) and on a build whose plugin withheld `react`
(`react@19.3.0` missing). An in-memory build with sourcemaps attributes
rendered code to 202 packages, all named; the other eight named are barrels or
tree-shaken modules. `test:agents` and `test:lifecycle` were not run; no model
inference was used. Version 0.1.23 with its notes accompanies the change;
publication follows the merge.

Limits: Windows and Mac packages were not built here; their package jobs drop
the same files and print their own weights. The kept set follows the two host
bundles' bare specifiers; a package the host loaded by a computed path outside
its own directory would escape it, and none does today. The notices name a
package by its `license` field and licence files as published, without
verifying either.

Pi and OpenCode hear about the person's lines before an edit, 2026-09-22.
Neither protocol lets a hook add context and let the call run: Pi's extension
`tool_call` handler can return `{ block, reason }`, and an OpenCode plugin's
`tool.execute.before` can throw, whose message the model reads as the tool's
error. So `src/agents/person-lines.ts` writes one small script per CLI to
`<dataDir>/agents/` (never the KB), loaded with Pi's `-e` and through
`plugin` in `OPENCODE_CONFIG_CONTENT`, and starts a per-run loopback listener
with a random token; the script posts each `edit`/`write` and irori answers with
`personLinesNotice`. A notice holds that exact call once and the identical call
then runs; no notice, or irori unreachable, means no hold. `editedPath` and
`editedText` now read OpenCode's (`filePath`, `oldString`/`newString`,
`replaceAll`) and Pi's (`path`, `edits[]` of `oldText`/`newText`) inputs.
Codex is not told at edit time: its hooks load only from `~/.codex` or the
project's `.codex` after the person trusts each definition, irori writes
neither, and under `workspace-write` with `on-request` a patch inside the
checkout reaches irori as no approval request (whose decision carries no reason
anyway). `turn/steer` could only tell it afterwards. Investigated and
implemented by a delegated agent; the lead reviewed the diff and integrated it.

Verification: production build, format check, **205 behaviour tests (201
passed, four environment-gated skips)**, including one driving irori's actual
Pi and OpenCode scripts through the protocol fixtures — a person's line held
once with its text quoted, then run; an agent's line not held; both scripts in
the data directory and nothing in the KB — and the Electron UI suites. Real Pi
0.85.1 loaded the script with `--mode rpc -e` and no extension error; a real
OpenCode 1.18.30 `serve` listed the plugin path in `/config`, but its lazy
plugin import was not observed. No model turn was run.

Not done: how Pi's and OpenCode's models treat a held call is unobserved. Pi
matches `oldText` loosely, so an edit only that looseness applies is not seen.
Codex has no edit-time notice.

The person's lines travel with commits, 2026-09-22: a commit made in the Git
panel attaches a Git AI Standard v3 note under `refs/notes/ai` naming, for each
knowledge-layer Markdown file it adds or modifies, the committed file's person
lines as one `h_` entry — `h_` plus SHA-256 of the committer's `Name <email>`,
first 14 hex digits, with `metadata.humans` naming that identity. Only `h_` is
written, as the owner decided for 0.1.20; an agent's lines stay unattested.
`GitService.noted` reads the `h_` entries of the last 50 noted commits touching
a file, maps each named line of that commit's version to its line key, and
`AuthorshipStore.view` joins them with the device record, so the count, the
source-view marks, the summary and Claude Code's edit notice all include a
collaborator's or another device's lines. The note plumbing — `src/git/notes.ts`,
fast-import with the notes tip as parent, merge into an existing note, fetch
into `refs/notes/ai-remote/<remote>` then `git notes merge -s ours`, push never
forced — is #59's, which is closed; its agent (`s_`) writing and reading are
removed. Push carries the notes by default, as #59 did, because sharing is the
point of this change; the confirmation says so. The UI says
人が書いた・直した行 and 人の行を伝える instead of あなたが書いた・直した行 and
自分の行を伝える, since a line may now be a collaborator's.

Verification: production build, format check, **204 behaviour tests (200
passed, four environment-gated skips)** — four in `tests/git-notes.test.ts`
rewritten for `h_`: the note's exact attestation and metadata and none for an
agent-only commit; a device without a record reading a moved line back; `s_` and
legacy keys ignored and malformed notes skipped; a post-commit hook's note
merged with the person's entry last; Fetch, Pull, a refused Push and the merge
that follows — and the fourteen-suite Electron run, where `git-ui-smoke` shows a
seeded collaborator `h_` line counted, the commit naming the typed line under
the committer's key, and Push carrying the ref.

Not done: a commit made outside irori carries no note, and squash or rebase
merges on GitHub drop them. A collaborator's lines and this person's are not
told apart. Codex, OpenCode and Pi are still told only through the tickbox.

The person's lines, 2026-09-21: the authorship record keeps one mark per line —
the person wrote or revised it, or not — and nothing about an agent's lines.
The owner set the goal: which lines are the person's matters most, because an
agent working with the person needs them to understand what the person meant;
and a person who changes part of a line does so to make the whole sentence say
what they mean, so a line with any of their change is theirs. Sub-line tracking
was considered and judged more than the goal needs, and no existing tool records
it anyway — git-ai collapses its internal character ranges to one author per
line and drops the person's lines, and every other tool surveyed is line-level
or closed. See [ADR 006](decisions/006-person-lines.md) and
[the survey](research/2026-09-21-authorship-provenance.md).

A save now marks only the lines it introduced: the host reads the bytes it
replaces and marks the lines the old text did not carry, so a line that arrived
by pull, from another editor or from an agent is never claimed for the person,
as the 0.1.12 record did at the person's first save. Records from before 0.1.20
are not read. The watcher no longer attributes a batch of changes to the run
that owned the space, and `AgentService.current` goes with it. The note states
how many lines are the person's and source view marks them.

An agent is told when it matters. Before Claude Code's `Edit`, `MultiEdit` or
`Write` changes one of the person's lines, the Agent SDK's `PreToolUse` hook
adds which lines, quoted, as `additionalContext`; `editedText` applies the tool's
input as the tool would, and nothing is guessed when it does not recognise one.
Any agent is given the person's line ranges only when the person ticks
自分の行を伝える, which appears when the open note has such lines and starts
unticked — every request carried them before. Both are stated as a record, not
an instruction. When sharing is wanted, the record maps to the Git AI Standard's
`h_` entries alone, which the owner chose; #59, which wrote agent entries and no
`h_`, is closed.

Verification: production build, format check, **199 behaviour tests (195
passed, four environment-gated skips)** — six in `tests/authorship.test.ts`,
rewritten for the new record, and one in `tests/harnesses.test.ts` showing the
Pi fixture's request carries the person's lines only when asked — and the
Electron UI suites, where `harness-ui-smoke` shows the OpenCode fixture's
appended line uncounted, a typed and saved line counted, the count surviving a
restart and the tickbox starting unticked. Letting a save claim lines the file
already carried, taking a replacement string as a pattern, naming unchanged
lines in the notice, or adding the summary to every request each fails a test.
Version 0.1.20 with its notes accompanies the change; publication follows the
merge.

Not done: Codex, OpenCode and Pi are not told at edit time; the hook's effect on a
real Claude Code turn was not observed, since real model runs need separate
authorisation. Which words inside a line are the person's is not kept, pasted
text counts as the person's, and the record stays on the device.

Skills that say who they are for, why they left, and how far they reach,
2026-09-21: three techniques borrowed from teamai-cli after the
[reassessment](../../irori-extention/docs/research/teamai-cli-evaluation.md)
declined the tool itself. A skill's front matter may name `roles` and
`projects` under `metadata`, and the composer gains **役割** and
**プロジェクト** selectors that narrow the picker to the reader's own choice,
kept per KB in the device record and never in the KB; a skill naming neither
shows for everyone, and a reader who chose nothing sees everything. A KB
retires a skill by replacing `SKILL.md` with `RETIRED.md` — date, reason,
optional replacement, and deliberately no `name` or `description`, so no CLI
discovers it — and irori names the retirement under the composer, fails a run
(selected or queued) that names it with that reason, and flags a personal copy
that keeps the name alive. **到達確認** opens a reach view: for each declared
or retired name, whether Codex, Claude Code, OpenCode and Pi would find it
natively when launched in the KB, which user-scope directories hold a
same-named skill, and who wins — teamai's R7 lesson, where a personal skill
silently shadows the project's. The per-harness table cites each CLI's
documentation or source with its version (Codex 0.155.1, Claude Code 2.1.278,
OpenCode 1.18.30, Pi 0.86.1 documentation); the host reads only
`<dir>/<name>/SKILL.md` under the home directory for the five directories
those rows name and returns home-relative names. See [SKILLS](SKILLS.md).

irori writes none of it: markers come from the KB's own contract or the user,
the audience choice lives in `device-settings.json`, and the schema-layer
property in `tests/harnesses.test.ts` is unchanged. The new UI is in
`SkillPicker.tsx` and `SkillReach.tsx`; `main.tsx` only mounts the picker and
prints the retirement notices.

Verification: production build, format check, **197 behaviour tests (193
passed, four environment-gated skips)** — four new: roles and projects, the
retirement marker, the retired listing with the reach check against a
disposable home, and the per-KB audience record — the harness fixture refusing
a retired name with the KB's reason, and all **fourteen Electron UI suites**,
where `skills-ui-smoke` drives the role selector, the retirement notice and the
reach view under a disposable `HOME`, asserting that no machine path is shown
and that the KB's skill directory gains nothing. Each of seven mutations fails a test:
narrowing when no role is chosen, accepting a marker with `description`,
treating a retired name as unknown, counting a directory without `SKILL.md` as
a personal copy, retiring a package that keeps both files, the list bound, and
replacing rather than merging the per-KB audience record. `test:agents` and
`test:lifecycle` were not run; no model inference was used. Version 0.1.19 with
its notes accompanies the change; publication follows the merge.

Limits: the reach table describes documented versions and is not a probe of
the installed CLI; enterprise and admin scopes, `.claude/skills` or
`.codex/skills` inside the KB, a relocated `CODEX_HOME` and Pi's trust state
are not examined. A marker's `replacement` is not checked to exist. One role
and one project per KB per device. The matching `irori-templete` convention is
proposed with the change, not yet written into the template.

A device-local index for search and backlinks, 2026-09-21: a request to
**KB内を検索** or **リンク元** no longer reads every file. `SearchService` keeps
one SQLite database per knowledge base under the application's data directory,
through Electron's built-in `node:sqlite` (SQLite 3.53.4, no native dependency
to build), holding each eligible file's text with the size and modification
time it was read at, and an FTS5 trigram index over that text. The 2026-09-21
measurement shaped it: `trigram` narrows a query of three or more characters to
candidate files, and a shorter query — the ordinary two-character Japanese
word — is matched over the stored text of every checked file, as the backlink
reading is. `src/host/search-index.ts` owns the database; `src/host/search.ts`
keeps the walk, the guards and the per-line matcher.

The walk stays. A request lists the layer as before and stats each eligible
file; an unchanged file is taken from the index, a changed, added or renamed one
is read through the existing guards, and a removed one is forgotten once the
walk reaches the end. So an answer never comes from stale text and does not
depend on the watcher, and the hits come from the same per-line matcher over the
same text in the same order — previews, line numbers, `iu` case folding and the
200-hit cut-off are unchanged. FTS5 folds case with Unicode 6.1 tables, 899
pairs short of what the JS matcher accepts (Georgian Mtavruli, Cherokee, later
IPA letters), so each non-ASCII letter of a query is written in every case it
takes; a check over every cased code point found no miss. The database is a
cache: a file that is not one, one from another schema version or one whose
damage a query meets is deleted and rebuilt, nothing is written inside the KB,
and each write is a synchronous transaction of at most 64 files or 1 MiB never
held across an await, so a superseded request cannot hold the lock against its
successor. Such a batch holds the main process for about 80 ms, and a single
2 MiB file about 200 ms, while files are being indexed; the window keeps
painting, as it is a separate process.

Measured on disposable fixtures outside the repository, 2,000 and 15,118 mixed
Japanese/English notes (5.7 MB and 42.8 MB of text): the previous implementation
read every file in 471 ms and, with its limits raised, in 4.8–6.1 s (backlinks
7.6–9.4 s; at its 2,000-file limit the larger fixture was always incomplete).
The index builds in 768 ms, and in 7.2 s over two requests; a repeat request
then takes 74–77 ms and 508–540 ms (a two-character query with no match,
matched over every text: 149 ms and 1.1 s; backlinks: 244 ms and 1.7 s), and
88 ms and 823 ms after ten files changed. The databases are 9.1 MB and 69.4 MB.
The file and entry limits rise from 2,000 and 10,000 to 50,000 and 100,000,
because a checked file now costs a stat (about 36 µs, listing included) rather
than a read; the 32 MiB limit now bounds what one request reads into the index.
See [KB-SEARCH](KB-SEARCH.md).

Verification: production build, format check, **193 behaviour tests (189
passed, four environment-gated skips)** including six new ones in
`tests/search-index.test.ts` — a repeat request reads no file and writes
nothing in the KB, freshness across modify/add/delete/rename and a same-size
later-mtime edit, one- and two-character Japanese queries, case parity beyond
ASCII, a corrupt or mismatched database rebuilt, and backlinks from indexed
text — and all **fourteen Electron UI suites** against the built application,
where every search in the search and links suites goes through the index, which
is what shows `node:sqlite` loading in Electron's main process (`scripts/build-host.mjs` keeps it an external require). The packaged
application was not exercised locally — in a worktree whose `node_modules` is a
symlink, packaging operates on the shared tree — so the package smoke, which
now runs one search inside the packaged application, is left to the CI package
jobs on the pull request. Ignoring the
modification time, dropping the case expansion, narrowing short queries, keeping
a damaged database, keeping stale rows, re-reading every file or placing the
index inside the KB each fails a test; those tests count the files a request
reads through the scan's own reader. The budget test in `tests/search.test.ts`
now starts each budget from a cold index, since the byte budget counts what is
read into it. Version 0.1.18 with its notes accompanies the change; publication
follows the merge.

What is not done: search and backlinks still run when asked, not on every open,
and the first request on a large knowledge base reports incomplete until the
build finishes (two requests at 15,118 notes). A change that keeps a file's size
within the filesystem's modification-time resolution of the previous write is
not seen until the next change. Backlinks are matched over every note's stored
text, since a link's encodings defeat an exact narrower lookup, so at 15,118
notes they cost 1.7 s. This is the "Indexed search" item of the handoff's next
work.

Links follow a note when it moves, 2026-09-21: **名前・場所** now keeps relative
Markdown links correct across a rename or a move. Before the move, the dialog
counts what will change — 「参照元 2 件のノートにある 3 件のリンク」 — and
**リンクも更新する**, on by default, is the way to decline. After it, the status
line says what happened — 「このノート内 2 件と参照元 2 件のノートの 3 件のリンクを
更新しました。」 — names the notes it could not update, and says whether the scan
reached everything. A knowledge base is pages pointing at each other by
relative path, so until now every rename left the notes that led to the moved
one pointing at nothing, and a note with relative links refused to change
folder at all.

The move itself is unchanged: bytes copied and hash-checked, managed images
copied beside the note, the source record rebound to the bytes as moved — which
is why the rewrite comes after the rebind rather than inside the move. Then each
note is an ordinary hash-checked save: first the moved note, whose own links are
rewritten so they still lead where they did from the new folder, including links
to itself, while its copied images keep their text; then every Markdown note of
the knowledge layer whose link resolved to the old path, found by the backlink
scan. `rewriteLinks` and `linkCount` in `src/domain/note-links.ts` are pure text
work sharing the destination pattern, the fence and code-span reading and the
NFC comparison of the backlink list; `src/host/relink.ts` reads and writes. Only
the destination changes: the author's `<…>`, percent-encoding, fragment and
title stay, CRLF and a BOM survive, a new path with a space is bracketed,
parentheses are escaped as the editor does, and a destination that already
resolves right is left alone — so moving a note back restores the links by the
same mechanism. A note changed meanwhile, holding unsaved text, or unreadable is
skipped and named rather than overwritten, and the move stands. Trash and
restore rewrite nothing. See [NOTE-LINKS](NOTE-LINKS.md).

The option controls all rewriting: with it off, the move preserves every byte
and the conservative guard on cross-folder moves remains, now naming the
option. Wiki links and HTML `src`/`href` are not rewritten and refuse a folder
change either way. Reference definitions and reference-style links, which used
to block a folder change, are rewritten like any other link.

Verification: production build, format check, **187 behaviour tests (183
passed, four environment-gated skips)** including the eleven new ones in
`tests/move-links.test.ts`, and all **fourteen Electron UI suites**:
`links-ui-smoke` renames a page two notes link to and moves another into a
folder, reads the dialog's count and the status line, checks the rewritten
bytes and follows the rewritten links both ways; `daily-workflow-ui-smoke`
still moves a note with a pasted image byte for byte.
Breaking the fence reading, the code-span blanking, the NFC comparison, the
percent-encoded form, the parent steps of a relative path, the wiki/HTML guard
or the unsaved-text guard each fails a test, and replacing the stale hash with a
re-read overwrites a racing edit, which its test catches. Version 0.1.17 with
its notes accompanies the change; publication follows the merge.

The count shown before a move covers the other notes; the note's own links are
stated, not counted, and a referring note holding unsaved text is counted there
but skipped by the move. The rewrite reads every note of the layer as the scan
does, within the same limits, and says so when it hit one; the index remains the
next step for search, backlinks and this. A link whose case differs from the
file's name, a link from another registered KB, and frontmatter
`relations`/`sources` are not rewritten.

Backlinks land on the link, follow the disk's case and keep themselves current,
2026-09-21: the three limits the previous section recorded are closed. Choosing
a note from **リンク元** now opens it at the link. Each hit carries the link's
label as written and its column, found by pairing the line's brackets in one
pass in `linksTo`, and the editor selects that text through the search
navigation that already existed: `SearchTarget` gained an optional `column`, so
the link is chosen over earlier identical text on its line rather than the first
occurrence. Where the label is not on screen as written — a formatted or escaped
label, an image, a reference definition, an empty label, a label also inside a
code block, a file changed since — the note still opens and the notice says the
link could not be identified safely and names the line; search's own notices are
unchanged. The label rides on the matcher's existing `RegExpExecArray` contract
as a named group, so `scan` and `KnowledgeSearch` keep their shapes and a text
search hit is exactly what it was.

A link differing from the file's name only in case counts where the disk folds
case, as following it does there. `foldsCase` in `src/host/links.ts` asks the
disk rather than the platform: it looks the open note up under its name in the
other case through the same `resolve`, and the same device and inode is the same
file. `samePath` then compares in one case as well as NFC, both for the links
and for leaving the note itself out when it was reached through a link in the
other case.

The list follows the KB while it is open. The host's `files` event for that KB
starts another scan, an older answer is dropped, and what is shown stays until
the newer one arrives; the scan reads and writes nothing, so it raises no event
of its own. もう一度調べる and the update notice are gone with that.

Verification: production build, format check, **176 behaviour tests (172 passed,
four environment-gated skips)** with three new ones — the label a hit names and
the links that have none, the folded comparison beside the probe (asserting the
case-sensitive branch on this container and the other on a folding disk), and
the column preference — and all **fourteen Electron UI suites**, where
`links-ui-smoke` now sees a note written while the list is open join it with
nothing pressed, opens a formatted-label hit with the notice naming line 3, and
opens a plain one with `上の階層へ` selected. Version 0.1.16 with its notes
accompanies the change; publication follows the merge. Bracket
pairing on crafted lines: 2M `[` before a link 97 ms, 200k links before the
match 293 ms, 2M `](b.md)` with no `[` 2 ms. Breaking the image rule, the
bracket pairing, the case folding, the probe, the column preference or the
event subscription each fails a test.

The case probe reads the note's own folder; a KB spanning volumes of both kinds
answers for the folder the open note is in. The watcher follows six folder
levels and some volumes report nothing, so such a change reaches the list when
it is opened again. A formatted label is named, not selected. The index remains
the next step for search and backlinks alike.

The notes that link here, 2026-09-21: **リンク元** in the note's toolbar lists
the other notes in the same knowledge base whose links lead to the open one,
with the line and the text around each link, and opens the one chosen through
the ordinary open path. #50 made a link something to follow; this is the other
direction, which R03 and R08 both named as open.

A line counts when one of its links resolves to the open note through the same
`resolveNoteLink` that following uses, so `../wiki/x.md`, `./x.md#見出し`,
`<x y.md>`, a percent-encoded name and the editor's own `file\(1\).md` all
count. Inline links, images and reference definitions are read; a link inside a
code span or a fenced code block is text, not a link. Paths compare in NFC,
because a Mac may store a Japanese name decomposed while the link is written
composed.

There is no index. `SearchService`'s bounded walk now takes a per-file line
matcher, so text search and the backlink scan share one layer definition, one
set of reading guards and one set of limits; the scan reads Markdown only,
leaves out the note itself, writes nothing, and reports an incomplete answer as
search does. It runs when asked rather than on every open, because without an
index it reads every note. See [NOTE-LINKS](NOTE-LINKS.md).

The graph is untouched. Frontmatter `relations` and `sources` are not read as
links and the ontology panel still draws from the declared CSV pair; whether
irori reads the bundle's own graph remains the open decision recorded below.
If that is decided, `linksTo` in `src/domain/note-links.ts` is what the body
links of such a graph would use.

The reading is linear in a line's length. It runs in the main process, and the
first version's patterns backtracked — a lookahead for fences and a lazy
backreference for code spans took 236 seconds over two crafted lines, which would
have frozen the window. Fences are now one anchored match and code spans are
paired in one pass; the same lines take 10 ms, and a test holds them under a
second.

Verification: production build, format check, **173 behaviour tests (169 passed,
four environment-gated skips)** including five new ones in
`tests/note-links.test.ts`, and all **fourteen Electron UI suites**, where
`links-ui-smoke` now lists the note linking to a page, opens it from the list,
and shows the answer for a note nothing links to. In the last full run
`git-ui-smoke` hit its known intermittent `未解決 0 件` timeout; alone it passed,
and the eight suites after it passed in order. Breaking the fence opening or
closing, the info-string rule, the code-span pairing, the NFC comparison or the
escape handling each fails a test. Version 0.1.15 with its notes accompanies the
change; publication follows the merge.

A note chosen from the list opens at its top rather than at the link; the list
states the line. A link whose case differs from the file's name is not listed,
even on a case-insensitive disk where following it works. The list is not kept
current while it is open, and no link is rewritten when a note moves. The index
is the next step for both search and backlinks: `node:sqlite` with FTS5 trigram,
plus a `LIKE` path for queries under three characters, per the 2026-09-21
measurement.

Fifth release under the sync checks, 2026-09-21:
[v0.1.14-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.14-preview.1)
publishes #49's lighter package and #50's link following for Windows x64 and
Apple silicon Mac, from CI 35549385547 at `17c7aab` through release run
35549863218. The Windows installer is 215,796,224 bytes where 0.1.12's was
319,919,104, and the Mac disk image 182,424,344 where it was 281,574,107 — a
third less to download, with no feature removed. Anonymous downloads — no
credentials, straight from the release URL — returned those exact byte counts
and their SHA-256 matched `SHA256SUMS.txt`. Pages run 35550372058 deployed the
manifest from #51, and the deployed bundle names both installers, the tag and
the sizes.

The release came 16 minutes after the first shipped merge and the download page
25 minutes after it, inside the one-hour grace period. 0.1.13 has committed
notes but no package of its own: #49 had to advance past the published preview
to satisfy `release-sync.yml`, and #50 advanced again before either was
published, so one package carries both. The hourly drift run at 01:17:04Z failed
by 25 seconds — it read the download page while Pages was still deploying the
new manifest — and the dispatched run at 01:18:12Z reported `main` in step.
Publishing the website before the hour, or dispatching a re-check after the
deployment, avoids that false alarm.

Notes follow their own links, 2026-09-21: Ctrl/Cmd + click on a link in the rich
editor opens what it points at. A knowledge base is written as pages that point
at each other, and the recommended template writes those pointers as ordinary
relative Markdown links, because a page's identity there is its path in the
bundle (`irori-templete` ADR 002 D3) — there are no wiki links to resolve. Until
now irori displayed such a link and did nothing with it, so reading a knowledge
base meant finding every next page in the explorer.

A plain click still places the cursor: in an editor, clicking a link is how you
edit its text. Following one goes through the ordinary open path, so the note
being edited is saved with its usual conflict handling first, and a running
agent or a pending instruction still refuses a space change.

`src/domain/note-links.ts` resolves the target against the note that carries it,
as a Markdown reader would — `../decisions/x.md`, `./x.md`, a heading after `#`,
percent-encoded names — and `src/host/links.ts` answers what is there through
the same `resolve` every other file operation uses. A page that has not been
written yet is reported as missing while the note stays open, which is an
ordinary state in a knowledge base rather than a failure. An absolute path, a
`..` above the KB, a scheme other than http or https, a folder, a symlink
leaving the space, a path inside another registered KB and anything under
`contents/` are each refused. See [NOTE-LINKS](NOTE-LINKS.md).

Verification: production build, format check, **168 behaviour tests (164 passed,
four environment-gated skips)** including the new `tests/note-links.test.ts`,
and all **fourteen Electron UI suites**, where the new `links-ui-smoke` follows
a link down into a folder and back out of it, reports a missing page, carries
unsaved text through a link by saving it first, and checks that a plain click
opens nothing. Version 0.1.14 with its notes accompanies the change; publication
follows the merge.

Source view does not follow links; the gesture is the rich editor's. There is no
backlink list — R03 and R08 both name backlinks as open, and finding them needs
a scan or an index rather than this resolution. A heading is not scrolled to, a
missing page is not offered for creation, and no link is rewritten when a note
moves.

The package stopped carrying executables it never runs, 2026-09-21: the Linux
x64 application directory falls from 994,253,996 to 500,345,370 bytes and its
archive from 548,291,885 to 115,044,075, with no feature removed.

Most of it was a second copy of Claude Code. `@anthropic-ai/claude-agent-sdk`
declares one optional dependency per platform, each a complete executable of
about 220 MB, and npm installs whichever ones match the build machine — on Linux
the glibc and musl builds together, 433,217,072 bytes. The SDK resolves them
only when `pathToClaudeCodeExecutable` is unset, and `src/agents/service.ts`
always passes the reader's own installed `claude`, so nothing in irori ever
opened the bundled copy; a packaged application cannot spawn a file inside
`app.asar` in any case. The rest is node-pty's prebuilds for other platforms:
only `build/Release` or `prebuilds/<platform>-<arch>` can load, and the two
Windows ones alone are 58 MB. Both are removed in `packageAfterPrune`, after the
production dependency walk has seen the tree npm installed.

irori therefore redistributes no Claude Code executable, which is not MIT
licensed; what it still redistributes is rclone and node-pty's native code for
the target platform. See [PACKAGING](PACKAGING.md) and
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md).

Verification: production build, format check, **162 behaviour tests (158 passed,
four environment-gated skips)** and the Linux packaged smoke, which now asserts
that no `claude-agent-sdk-<platform>` entry and no prebuild for another platform
is in the archive, records the archived and unpacked weight in
`package-smoke.json` and prints it into the job log. That run also drives the
real terminal inside the packaged application, which is what shows the remaining
node-pty binary is the loadable one — it matters most on Windows, the one
platform that loads a prebuild instead of a rebuilt binary. Version 0.1.13 with
its notes accompanies the change; publication follows the merge.

All three platforms were measured by their own package jobs in CI
[35546734885](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/35546734885),
which now print the weight: 115,044,452 bytes archived and 89,418,890 unpacked on
linux/x64, 115,157,019 and 121,209,642 on win32/x64, 115,058,909 and 92,590,649 on
darwin/arm64. Each run's uploaded artifact holds two compressed copies of the
application — the installer and a zip or nupkg — and falls from 384,736,007 to
178,491,380 bytes on Linux, 638,848,363 to 430,525,885 on Windows and 565,979,157
to 366,045,824 on the Mac. That also answers what the packages carried: not
another platform's binary, but one of their own, since npm installs an optional
dependency only where its `os` and `cpu` match.

This is delivery weight, not memory in use. The next measurable item is the
renderer packages Forge copies because they are production dependencies although
Vite has already bundled them into `dist/`, about 50 MB: dropping them means
generating the notices their licences require, since the bundle does not carry
each package's LICENSE file.

Fourth release under the sync checks, 2026-09-21:
[v0.1.12-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.12-preview.1)
publishes #43's per-space runs, #44's lighter package and #45's authorship
record for Windows x64 and Apple silicon Mac, from CI 35544793813 at `08900b0`
through release run 35545248675. Anonymous downloads — no credentials, straight
from the release URL — returned 319,919,104 and 281,574,107 bytes whose SHA-256
matched `SHA256SUMS.txt` and GitHub's own asset digests. Pages run 35545797228
deployed the manifest from #47, and the site's bundle names both installers and
the tag. The release came 11 minutes after the first shipped merge and the page
23 minutes after it, inside the one-hour grace period.

The version advanced from 0.1.9 to 0.1.12 in one release. 0.1.10 and 0.1.11
have committed notes but no package of their own: each pull request had to
advance the version past the published preview to satisfy `release-sync.yml`,
and publishing the intermediate ones would offer a reader two upgrades to reach
the same code. The three sets of notes describe what this one package contains.

Which lines an agent wrote, 2026-09-21: irori records who typed each line of a
note and shows it. Two observations feed the record — `save` in
`src/host/main.ts` names the reader's lines with bytes it already holds for the
pre-save hash check, and the file watcher names an agent's, attributing a batch
of changes to the run that owned the space when that batch opened, because a run
can finish before the batch is handled. Markdown in the knowledge layer only. A
line neither observation saw is unattested rather than the reader's, so a note
that arrived through `git pull` carries no marks.

The record is keyed by the line's own normalised text, not by its position. A
line range is stale the moment a paragraph is inserted above it, and carrying
ranges across `rebase`, `squash` and `merge` is the expensive half of every tool
that does this; content identity removes the problem instead of solving it. A
line that moves keeps its author, a line that is rewritten becomes the writer's,
and no diff is computed, so [ADR 004](decisions/004-ui-library-adoption.md)
stands. Normalisation absorbs the spacing and bullet markers rich editing
rewrites on save. Lines under three characters once punctuation is removed carry
no key: a rule or a bare bullet is in every note.

Above the note, a line states how many lines each CLI contributed; source view
marks an agent's lines in the gutter. With a note selected, the request sent to
an agent states each writer's line ranges in the bytes it is told to read,
**as a record and not an instruction** — what an agent may do with the reader's
lines is the knowledge base's contract, not a sentence irori prepends. Nothing
is written into the KB: the record sits beside the existing device-local run and
source observations. `git ai checkpoint known_human` is deliberately not called;
it would report as the reader's every line no agent hook happened to claim,
which fails in the one direction that matters. See [AUTHORSHIP](AUTHORSHIP.md).

Verification: production build, format check, **162 behaviour tests (158 passed,
four environment-gated skips)** including the new `tests/authorship.test.ts`,
and all **thirteen Electron UI suites**, where `harness-ui-smoke` has a fixture
append to an open note during a run, restarts the application and reads the
attribution back. Version 0.1.12 with its notes accompanies the change;
publication follows the merge.

The record is device-local: it does not reach a collaborator, a second machine
or an agent running outside irori. Identical lines share one attribution. Any
write landing in a space during one of its runs is attributed to that run, so
editing the same checkout elsewhere during a run misattributes those lines. The
rich editor states a total rather than marking each block, because a Markdown
block and a ProseMirror node are not guaranteed to correspond one to one. The
next step, when wanted, is export and import of the Git AI Standard v3 note at
`refs/notes/ai`, reading first.

Less code reaches the window, 2026-09-21: the packaged front end falls from
6,946,180 to 3,828,368 bytes and from 183 files to 131, with no feature removed.

The largest single item was a maths engine the product never offered. Crepe's
entry point is one flattened bundle whose top-level imports pull KaTeX and its
fifty-nine font files in regardless of `features: { Latex: false }`, because
that flag is read at runtime, after bundling. `src/editor/Editor.tsx` now
composes `CrepeBuilder` with the nine features the editor uses and imports each
feature's stylesheet, which removes 1.4 MB. What the discarded default
configuration added is a CodeMirror theme this file already overrides with the
application's own tokens, so behaviour is unchanged; `@codemirror/language-data`
becomes a direct dependency because the default config was what supplied it.
The dead `math` entry in the block menu, hidden since Latex was disabled, is
gone with it.

Three smaller items follow the same shape — code loaded by every session for a
minority of them. `AgentMarkdown`, the source-control, connections, search and
knowledge panels now load on first use, each wrapped so the panels below read
unchanged; a reply's own text is the fallback while its renderer arrives.
`parseSkill` moves to `src/host/skills.ts`, which takes `yaml` out of the
renderer — `src/domain/conversation.ts` needed only the name rule, and the
parser is called from the host alone. `src/app/branding.ts` points at a new
256-pixel mark, since the renderer draws it at 40 and 80 pixels while the
window, dock and installers keep the full-resolution file. About 1.9 kB of
stylesheet for a Git dialog that became an inline panel, for font classes
superseded by `data-markdown-font`, and for a `.modal-backdrop` with no base
rule, is deleted.

What the window loads before anything is opened falls from 818.7 kB to 589.4 kB
(258.7 to 187.2 compressed); the editor's own code from 1,595.5 kB to 1,253.0 kB
(519.6 to 414.7 compressed). Verification: production build, format check,
**157 behaviour tests (153 passed, four environment-gated skips)** and all
**thirteen Electron UI suites**; `ui-smoke` now expects the 256-pixel mark.
Version 0.1.11 with its notes accompanies the change; publication follows the
merge.

The installer is not smaller in proportion: the front end is about one percent
of the package, and the agent SDK's platform binaries dominate it. Memory in use
was not compared against the earlier build. Code blocks still carry every
language CodeMirror ships, which is the next measurable item and a product
question rather than a mechanical one.

One run per knowledge base, 2026-09-21: a run now belongs to a space rather than
to the application. `AgentService` holds `Map<scopeId, Run>` instead of one
`active` run, so two spaces work at the same time while a second agent in one
space is still refused. Pending permission and question requests are held against
their own run, so cancelling one space no longer denies another space's waiting
requests — the previous `requests.clear()` did. The host's exclusions are split
accordingly: organising a note, restoring one and changing a space's cloud
connection consult `busy(scopeId)`, while registering a space, removing an
account, cloning and the close prompt consult `anyBusy`. `HostAPI.cancel` takes
an optional scope, and the renderer derives `running` from a `runningScopes`
list rather than holding a separate flag, which also lets the explorer switch
spaces during a run.

Verification: production build, format check, **157 behaviour tests (153 passed,
four environment-gated skips)** including a new `tests/agents.test.ts` case that
starts runs in two registered spaces, refuses a second agent in one of them and
cancels them one at a time, and all **thirteen Electron UI suites**. No provider
is launched by that test and no model inference was requested. Version 0.1.10
with its notes accompanies the change; publication follows the merge.

Two real CLI processes at once are not exercised against live accounts, and the
memory cost of simultaneous native agents is not measured. The conversation panel
still shows one space, so a queue left in another space waits until that space is
selected again.

Markdown font preference, 2026-09-18: the existing appearance menu now lets a
reader choose among six offline system-font stacks for rendered Markdown:
system, gothic, rounded gothic, mincho, textbook and monospace. Each item previews
its own type; editor controls, source views and the rest of the application keep
their established face. The choice applies without remounting the editor and is
stored in `device-settings.json`, with a gothic default for existing devices and
validated IPC/storage values. Which face a stack resolves to is the device's
answer, not irori's: nothing is downloaded, and every stack ends in a generic
family. Version 0.1.9 with its notes accompanies the change; publication follows
the merge. Verification after rebasing onto the release sync checks: production
build, format check, **156 behaviour tests (152 passed, four environment-gated
skips)**, and all **thirteen Electron UI suites**. `ui-smoke` verifies the
expanded menu, the computed Markdown font immediately after selection and the
saved choice after two process restarts; the same run continues through rich
editing, save, undo/redo and image paste.

Daily notes and a declared note directory, 2026-09-17: a KB may now carry
`.irori/notes.json`, tracked with the KB, declaring `newNoteDirectory` (offered
by the new-note dialog instead of `Knowledge_Base/Notes`) and `daily` (a path
with `{{yyyy}}`, `{{MM}}`, `{{dd}}` or `{{date}}` tokens plus an optional template
note). **今日のノート** in the KB toolbar and on the welcome screen opens today's
note, creating it from the template on first use with the tokens filled in; an
existing note is reopened unchanged. Declared locations must stay in the
knowledge layer, and a template must be a real file of the KB, never under
`contents/`. See [DAILY-NOTES](DAILY-NOTES.md). Verification: production build,
format check, behaviour tests including `tests/notes.test.ts`, and the daily
workflow UI suite with the new steps. Version 0.1.8 with its notes accompanies
the change; publication follows the merge.

**Decided 2026-09-22 (recorded here on 2026-09-17 as an open decision):** the
recommended template (`irori-templete`, ADR 002 D8) ships no
`.irori/ontology.json`; its `Knowledge_Base/` is an Open Knowledge Format 0.2
bundle whose pages carry `type`, `title` and `relations`. The owner decided that
the pages are the source of truth and that irori generates a graph index the
knowledge base carries in Git, `Knowledge_Base/ontology/`, with a declared pair
still winning — [ADR 008](decisions/008-graph-index-module.md), built in 0.1.24
(the newest section above).

Third release under the sync checks, 2026-09-18:
[v0.1.9-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.9-preview.1) publishes #17's Markdown
typeface choice for Windows x64 and Apple silicon Mac from CI 35325838150
through release run 35329571029. Anonymous downloads matched `SHA256SUMS.txt`,
Pages run 35330584063 deployed the manifest from #41, and release-sync run
35330692231 reported `main` in step. The site offered the release 56 minutes
after the merge, inside the grace period. The branch predated the checks, so the
version and its notes were added while rebasing it. See [CHECKPOINT](CHECKPOINT.md).

Second release under the sync checks, 2026-09-17:
[v0.1.8-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.8-preview.1) publishes #38's daily
notes for Windows x64 and Apple silicon Mac from CI 35233045070 through release
run 35234095227. Anonymous downloads matched `SHA256SUMS.txt`, Pages run
35235488093 deployed the manifest from #39, and release-sync run 35235628568
reported `main` in step. The site offered the release 23 minutes after
the merge, inside the grace period. See [CHECKPOINT](CHECKPOINT.md).

First release under the sync checks, 2026-09-17:
[v0.1.7-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.7-preview.1) publishes #33's skill
changes for Windows x64 and Apple silicon Mac. The pull request check predicted
the tag, and `release.yml` appended the exact package facts to prose-only notes.
Anonymous downloads matched `SHA256SUMS.txt`, and the hand-dispatched drift job
on `main` reported the release and download page in step.

The release came 73 minutes after the change merged, past the one-hour grace
period, and no check had fired yet to flag it. Automatic publication is next.
See [CHECKPOINT](CHECKPOINT.md).

Release sync checks, 2026-09-17: `scripts/release-policy.ts` decides whether a
change reaches the desktop package. It names what does not ship, and any other
path, including an unclassified one, counts as shipping. `release-sync.yml`
applies it in two ways:

- A pull request that changes what ships must advance `package.json` and
  `package-lock.json` beyond the latest published preview and add
  `docs/releases/<version>-preview.1.md` with a title.
- On an hourly schedule, the workflow fails when `main` has held such a change
  unpublished for more than 60 minutes, when the latest preview lacks an
  installer or `SHA256SUMS.txt`, or when the download website does not offer it.

`release.yml` now appends the exact package facts to the notes it publishes, so
notes can merge before the package exists. The READMEs no longer name a version,
size or digest. Verification: production build, format check, behaviour tests
including the new `tests/release-policy.test.ts`, which runs against disposable
Git repositories. Separately, the release and website check ran locally against
the live release and page, with both a passing tag and two failing ones.

Previews kept in step with main, 2026-09-17:
[v0.1.6-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.6-preview.1) publishes `main` for Windows
x64 and Apple silicon Mac from the artifacts of CI 35179494206. It went out
through the first real run of `release.yml` and Pages run 35181102993, and
anonymous downloads matched `SHA256SUMS.txt`. The package version advanced to
0.1.6 because the update check never offers a newer preview of an installed
version.

`release.yml` needed three fixes before that run: a full-history checkout for
its ancestry check, a release title from the notes, and the established evidence
file names. The owner gave standing authorization to publish previews after
authorized merges, and automatic publication is the planned next step. See
[CHECKPOINT](CHECKPOINT.md).

Claude Code leaves a KB's configuration alone, 2026-09-17: `scripts/real-agents.ts`
(`npm run test:agents`) now records every file in the KB's schema layer with its
hash before each turn. It fails when a turn adds, removes or rewrites one of
those files. With the owner's authorization:

- One real Claude Code turn (CLI 2.1.273, native account) edited its note after
  one granted permission. The schema layer was identical afterwards, and no
  `.claude/` directory or settings file appeared.
- A copy of the merged `irori-templete`, registered as a KB, listed its five
  skills. A Claude Code turn with `journal` selected changed only one file, a new
  entry under `Knowledge_Base/journal/`.

Codex was not run against the new check. Verification: production build, format
check, behaviour tests, and the two authorized turns. See [SKILLS](SKILLS.md).

Hidden entries are configuration, 2026-09-16: a top-level entry beginning with a
dot is classified as schema rather than knowledge. A KB is often also an Obsidian
vault, a Git checkout and another agent tool's vault — claudian creates `.claude/`
and `.claudian/` in a vault when its plugin loads, whether or not anything is
saved there — and naming each known agent directory left `.obsidian/`,
`.claudian/`, `.github/` and `.gitignore` displayed in the knowledge pane as the
user's notes. Search and note operations already skip hidden path components, so
the classifier now agrees with the rest of the host. Declared contents roots still
win, and an ontology declaration must still point inside the knowledge layer, so a
CSV under a hidden directory is refused. See
[layered explorer](LAYERED-EXPLORER.md). Verification: production build, 148
behaviour tests (144 passed, four environment-gated skips) including new
classification cases, and all thirteen Electron UI suites.

KB-declared skills, 2026-09-16: a knowledge base can carry its own procedures in
`.agents/skills/<name>/SKILL.md`, and the composer offers them beside the agent
selector. Choosing one prepends its instructions to the request, naming the
schema-layer path they came from and leaving the user's words last, so the same
skill reaches whichever of the four harnesses is selected rather than being
duplicated into one directory per CLI. A package that cannot be read is named
under the composer instead of disappearing; a package must resolve inside its own
KB's schema layer and must not be an alias; a run naming a skill the space does
not declare fails rather than running without it.

irori reads that directory and never creates it, and does not create `.claude/`,
`.codex/`, `.opencode/` or `.pi/` in a KB. A harness run now has to leave the
KB's schema-layer entries identical, checked for the Pi and OpenCode adapters
through real child processes; the Claude Code adapter is not covered, because
exercising it needs an authorized model turn. Verification: production build,
**148 behaviour tests (144 passed, four environment-gated skips)**
including the new `tests/skills.test.ts` and a Pi protocol fixture asserting
delivery ahead of the request, and all **thirteen Electron UI suites**, where the
new `scripts/skills-ui-smoke.ts` drives the picker, the unreadable-package notice
and space isolation. See [SKILLS](SKILLS.md). No installer, website or published
release changes, and no model inference. This is the irori half of
`irori-templete` ADR 001 D9; nothing about a user's KB content is assumed beyond
that directory.

Two published targets, 2026-09-16: the website manifest describes Windows x64
and macOS arm64 only. The `macos-x64` field is removed from the schema, the
manifest, the page and the grid rather than held open at `null`, because Intel
Mac is out of scope by [ADR 002](decisions/002-release-and-workspace.md). Browser
fixtures still cover a partially released manifest. Publishing a release is now a
manually dispatched workflow that validates the named run, its commit, the tag
and the committed notes, and republishes only the installers a package job
recorded; it has not been exercised yet.

Mac launch fix, 2026-09-16: the first published Mac build could not start on the
acceptance device. It cleared Gatekeeper and then aborted in dyld with
`mapping process and mapped file (non-platform) have different Team IDs` — the
hardened runtime's library validation refusing Electron Framework, because an
ad-hoc signature carries no Team ID for it to match. The runtime is now off,
set through the `optionsForFile` callback the signing library actually reads,
and the package smoke asserts the flag is absent instead of present.

The reason CI missed it is the more useful record. The Mac package job ran on
`macos-15` while the acceptance device runs macOS 26.7, so the job launched the
package, drove node-pty and bundled rclone, and passed against an operating
system that does not enforce this. That job now runs on `macos-26`. A package
check is only evidence about the platform it runs on; treat a passing job on an
older runner as untested for the target, not as verified.

Mac packaging and update targets, 2026-09-16: the Mac package is signed, so a
downloaded build can be opened. Forge had no `osxSign`, and `@electron/packager`
signs only when that option is present, so every Mac package shipped with no
bundle seal and Mach-O members still identifying themselves as `Electron`. That
build launches in CI, where no file carries a quarantine attribute, and is
rejected as damaged after a browser download. Packaging now signs ad-hoc, with
`continueOnError` off so a signing failure fails the build. The signing library
applies hardened runtime and Electron's entitlements by default and ignores a
top-level override, so that state is asserted instead of configured.
`test:package` verifies both the built bundle and the copy inside the disk
image — seal, deep strict verification, bundle identifier, an ad-hoc signature
and the hardened runtime flag — and records Gatekeeper's own verdict rather than
asserting it, because unnotarized code is rejected by design. The manual
update check no longer treats Windows x64 as the only distribution: it resolves
one published installer name per target, so an Apple silicon Mac finds the disk
image and every other target still reports that nothing is published for it.
Verification: [CI 35062273261](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/35062273261)
passes verification and all three package jobs for `6007508`. This is packaging
and delivery work; no installed-Mac acceptance is implied.

Appearance and device preferences, 2026-09-16: the sidebar carries a theme menu
(system, light, dark) and the choice is kept in a new device record,
`device-settings.json`, alongside pane sizes. Two faults behind that work are
also fixed: the renderer is loaded from a file URL, where browser storage is not
kept between sessions, so the pane sizes ADR 003 introduced never actually
survived a restart; and `useDefaultLayout` was given a fixed list of panel
identifiers while the group writes under the ones rendered, so a saved layout was
looked for under another name. Electron's `nativeTheme.themeSource` does not
reach `prefers-color-scheme` on this Linux environment, so the renderer resolves
the choice and writes `data-theme` for the stylesheet while the host still sets
`themeSource` for the window chrome. Verification: build/typecheck/format,
**141 behaviour tests (134 passed, seven environment-gated skips)** including the
new `tests/settings.test.ts`, and all **twelve Electron UI suites**, where
`ui-smoke` now asserts the chosen theme and a dragged sidebar width both survive
a restart. No installer, website or published release changes.

Assistant links, 2026-09-16: a reply's Markdown links open in the user's browser
through a new `openUrl` host route, and `AgentMarkdown` hands the address to it
instead of showing dead text. The address is validated twice — the request
validator in `src/domain/links.ts` keeps an invalid one from leaving the IPC
boundary, and the host parses it again before `shell.openExternal` — accepting
only `http` and `https` with a host, under 2048 characters. `file:`,
`javascript:`, `data:`, `mailto:` and application schemes are refused, and
react-markdown already neutralises a script URL before it reaches the page.
Nothing opens on its own: the click is the reader's and the target is in the
tooltip. Verification: build/typecheck/format, **136 behaviour tests (129 passed,
seven environment-gated skips)** including the new `tests/links.test.ts`, and all
**twelve Electron UI suites**, where `harness-ui-smoke` asserts a reply's link
carries its real address, a `javascript:` link does not, and `openUrl` rejects
one. No installer, website or published release changes.

Source-control read fixes, 2026-09-16: `fix/git-panel-reads` repairs the dropped
reads that [UI findings](UI-FINDINGS-2026-09-15.md) recorded. A status read
skipped because a merge draft was unsaved never happened, so the panel could keep
reporting the old unresolved count after the draft was resolved: `conflictDirty`
is now a dependency of that read. A file event no longer blanks the diff being
read — only a different file, side or view replaces what is shown, while
`aria-busy` still reports the read in flight — and `perform()` leaves a notice
instead of silently discarding a click that arrives during another operation.
`npm run format:check` now gates `src`, `scripts` and `tests` in CI, and the two
code files that had drifted are formatted. Verification: build/typecheck,
format check, **132 behaviour tests (125 passed, seven environment-gated skips)**,
the full **twelve Electron UI suites** and six consecutive `git-ui-smoke` runs,
which previously failed intermittently on `未解決 0 件`. No installer, website or
published release changes.

Renderer library adoption, 2026-09-15: `feat/ui-library-adoption` continues the
foundation work by using libraries the application already ships. Assistant replies
render as Markdown (`react-markdown` with `remark-gfm`) instead of one plain span,
with link and image overrides so untrusted model output can neither navigate the
application nor fetch anything. Crepe's slash menu, placeholder, link tooltip and
code-block panel carry Japanese copy through `featureConfigs`, and the same
configuration hands code blocks the token-driven CodeMirror theme, so code inside a
note follows the application theme. The source-control, workspace and registration
mode switches are Base UI toggle groups with roving focus rather than buttons
tracking `aria-pressed` by hand, and `react-error-boundary` turns a render failure
into a visible, retryable state instead of an empty window. See
[ADR 004](decisions/004-ui-library-adoption.md), which also records what was
considered and rejected (TanStack Query, virtualisation, a tree component, tooltips
and toasts, a diff library, electron-updater). Verification: build/typecheck,
**132 behaviour tests (125 passed, seven environment-gated skips)** and all
**twelve Electron UI suites** under Xvfb, including new `harness-ui-smoke`
assertions that a Markdown reply arrives as structure. `git-ui-smoke` is
timing-sensitive in the development container: it failed twice on a five second
diff expectation under load and passed alone and in quiet full chains.
No installer, website or published release changes.

UI foundation migration, 2026-09-15: `feat/ui-foundation` replaces the renderer's
hand-written UI machinery with third-party primitives without changing product
behaviour. Every colour now resolves through semantic design tokens, a designed
dark palette follows `prefers-color-scheme`, and the Crepe, CodeMirror and xterm
surfaces take their palette from those same tokens instead of three separate
built-in themes. Icons come from lucide-react; the sidebar, note and assistant
columns and the terminal split are resizable panes that remember the size the
user chose; the assistant settings popover and the source-control overflow menu
are Base UI components rather than `<details>` disclosures with hand-written
Escape and focus handling. The native `<dialog>` wrapper and the Milkdown editor
engine are kept deliberately. See [ADR 003](decisions/003-ui-foundation.md).
Local verification passes: build/typecheck, **132 behaviour tests (125 passed,
seven environment-gated skips)** and all **twelve Electron UI suites** under Xvfb,
plus light and dark screenshots of the running application. Source-control
overflow entries are menu items now, so `git-ui-smoke` queries them by menu-item
role and reopens the menu for the second entry; its assertions are unchanged.
No installer, website or published release changes.

Daily recovery continuation, source 0.1.5: [recovery and note tools](RECOVERY-AND-NOTE-TOOLS.md)
adds private unsent/commit/conflict drafts, explicit conflict recovery, manual
update checks, visible image-resolution failures, guarded note destination /
rename / move / recoverable deletion, and search match navigation. Work belongs
to the separate `feature/daily-workflow-recovery` branch; no merge or installer
publication is included. Production build/typecheck, **131 behavior tests
(127 passed; three optional native controls and one case-insensitive-filesystem
check skipped)**, all **twelve Electron UI suites**, website build/fixtures,
formatting, diff and local documentation links pass. Linux x64 Forge packaging
and relocated smoke pass, including draft and deleted-note recovery after
restart, note move/source identity, clipboard/save/undo and existing native
startup checks. All tests use disposable data without model inference.
Integrated testing reproduced and fixed stale external-file reads inventing a
conflict after a newer read, and a moved note leaving an obsolete-path error.
Deterministic reordered-read and successful note-operation UI checks pass.
That work is now merged into `main` and published as the Windows 0.1.5 preview
below.

Windows 0.1.5 delivery, 2026-09-15: the owner authorized publishing the merged
daily-recovery work. [PR #5](https://github.com/DeL-TaiseiOzaki/irori/pull/5)
merged application source as `278f5a407e270752057dbe4a10574a9450644934`, and
[CI 34853768104](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34853768104)
passed verification and all three package platforms for exactly that commit.
Its Windows artifact is published unchanged except for its download filename:
318,439,424 bytes, SHA-256
`847985f585977d596fb20605caa480c1b88b4dbb98745f8a96bf34e4d9a63491`, matching the
hash CI recorded in its own package smoke. [Pages 34896164099](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34896164099)
deployed website revision `4aa79c766c76eae557c091a9e03773e1e6c6bb36`, and the
live page was checked in a browser: it serves `v0.1.5-preview.1` with the Mac
slots disabled and no page errors. Its release-notes link is taken from the
manifest, so it cannot be left on an older release again. See [CHECKPOINT](CHECKPOINT.md) for the exact
identities and the deployment/download evidence. The owner's Windows
installation, upgrade from 0.1.4 and IME results remain pending.

Windows 0.1.4 delivery is complete. [Pages 34843640838](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34843640838)
deployed website revision `e32ed4e5aca7f4415f0f3e3e4008a44ba9caa703`; a fresh
anonymous desktop/mobile browser downloaded the complete installer at
`2026-09-14T12:31:36.870Z`, with its 318,426,624 bytes and SHA-256 matching native
CI and the public release. No page/HTTP errors occurred; Mac remains disabled.
[CHECKPOINT](CHECKPOINT.md) records the exact source, website and artifact
identities. The owner's Windows installation/upgrade result remains pending.

Post-publication test follow-up: CI 34843622651 hit an Undo history-group timing
assumption in the new fixture. A 600 ms pause before its tested edit separates
that edit from setup, while leaving immediate save/undo and all assertions
unchanged. Three focused UI runs pass. No application code or published bytes
change for this fixture correction.

Authorized publication, 2026-09-14: [PR #2](https://github.com/DeL-TaiseiOzaki/irori/pull/2)
is merged as `e72a62b53950b2ddb3f9132f4e66f341a74f80fc`. The
[Windows 0.1.4 preview](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.4-preview.1)
publishes the unchanged EXE from successful native CI 34841807049; the tested
PR-merge tree exactly matches the final merged tree. The installer is
318,426,624 bytes, SHA-256
`ffaa1ba1afc3ee358af1aee55860cca83fc294d69819907d277de6c5424de16b`, matching GitHub's
uploaded digest. [Release notes](releases/0.1.4-preview.1.md) record changes and
the exact identity. The website manifest selects 0.1.4; Pages deployment and
anonymous download verification are recorded separately when completed. Mac
downloads remain disabled. No Windows installed-device acceptance was supplied.

Daily-workflow follow-up, 2026-09-14: source version 0.1.4 addresses repeated
installed-app feedback. [Daily workflow](DAILY-WORKFLOW.md) records the reproduced
save/immediate-undo notification bug and its fix, native OS clipboard coverage,
the compact assistant and nonmodal Git source-control sidebar. App startup and
workspace branding now display the version. The exact Windows installation
that produced the report remains unidentified; image paste was not reproduced
as broken on the current Linux implementation.

Local verification: production build passes; **88 behavior tests, 85 passed
and three optional native controls skipped**; all **ten Electron UI suites**
pass on the final renderer. Website build and real/mixed/available/unavailable
fixtures also pass. Focused package verification exercises native clipboard
paste, saved asset bytes/reopening and continuous editing outside the checkout.
The UI suites cover save/undo/redo/autosave, source-control editing, partial
staging, sync/conflict recovery and assistant settings/queue recovery. The first
full UI attempts exposed old layer-test selectors; those now target accessible
names without weakening behavior assertions. No real model inference, Google
account operation, user-data reset or installer/site publication occurred.
This work uses a feature branch/PR; public Windows remains 0.1.3 until a
separately approved release. Native CI results belong to the PR checks.

Verified search checkpoint, 2026-09-14: application commit `ac935a9160f5e0a0be3d77a23e71d24073e53fcb` is pushed. [CI 34810865845](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34810865845) passes verification (build, behavior/UI suites and website fixtures) and Linux x64, Windows x64 and Mac arm64 package jobs with relocated packaged-app smoke. These are engineering checks; actual installed-device, Google-account and model acceptance remain open. No new installer or website release was published.

Development continuation, 2026-09-14: [local KB text search](KB-SEARCH.md) adds on-demand literal body search within one workspace KB. The sidebar dialog saves the editor before querying, shows paths/line previews, opens current files through existing guards, and discards responses after query/scope changes or closing. Search excludes schema, contents/Drive, hidden entries, links and registered nested KBs; file/result/I/O limits and unreadable files produce explicit incomplete results. Indexed large-vault and cross-KB/cloud search, exact cursor navigation, portable identities, backlinks/properties/file moves and D04 Google writes remain open. The public Windows installer remains the separate `9b04ed2` build.

Local verification for text search: production build passes; **88 behavior tests, 85 passed and three optional native controls skipped**; all **ten Electron UI suites** pass. The new search suite checks saved edits, KB/layer isolation, literal matching, incomplete/refresh notices, file opening, stale query/scope/close responses, retry, conflict preservation and keyboard focus. Initial dialog focus was corrected after the first UI run; the complete final run passes. Changed-source formatting, diff and local documentation links pass. Tests use disposable KBs and protocol/local-rclone fixtures. No real model turn, Google consent, user preview/data change or installer/site publication occurred. Hosted verification is recorded separately.

Verified source checkpoint, 2026-09-14: application commit `54eeee41b6c93d44297e5896613c70b0b271e9b0` is pushed. [CI 34776177942](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34776177942) succeeds in verification (build, behavior/UI suites and website fixtures) and Linux x64, Windows x64 and Mac arm64 package jobs, including relocated packaged-app smoke. The source-navigation continuation below is verified as engineering work; no new installer or website release was published. Real Google, native-model and installed-device acceptance remain open.

Source continuation after `1afe3bb`, 2026-09-14: [record search and source/artifact navigation](KNOWLEDGE-NAVIGATION.md) implement the next bounded D06 slice. Users can inspect current locations, open files through existing workspace/editor guards, follow version-specific run/artifact links, and explicitly reconnect missing sources to matching moved files. Historical bytes/paths remain immutable; copies, wrong versions, occupied IDs and cross-scope destinations are rejected. Records remain device-local. D04 Google writes/re-consent, portable identity/provenance, full-text search and native device/model acceptance remain open.

Local verification: production build passes; **81 behavior tests, 78 passed and three optional native controls skipped**; all **nine Electron UI suites** pass on the final build. New reconnection/record-navigation checks use disposable files and synthetic run/artifact records; the rclone opt-in uses a local backend. The provider fixture now waits for actual prompt receipt before testing dispatched-turn cancellation, fixing a startup timing assumption. One intermediate Git UI run stopped on its post-merge warning check; the final unchanged Git suite passes. No model inference, Google consent/mount/upload, installer publication or VM preview/data change occurred. Hosted package verification is recorded separately when available.

Remote verification completed, 2026-09-14: [CI 34773932413](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34773932413) passes the verification job (build, behavior/UI suites and website fixtures) and all three native package jobs at application commit `9d79182e33eab11d1fcdff96d9d3961cf61ef3ee`. Packaged pending-instruction restoration/removal and device-profile ownership pass on Windows x64, Mac arm64 and Linux x64. These are engineering checks without model inference; Windows/Google/IME/installed-device acceptance is still outstanding. No new installer was published.

Source continuation, 2026-09-14: implemented [conversation recovery](CONVERSATIONS.md) after `2c9396a`. Recent display history and accepted pending instructions persist by exact checkout/KB/CLI; restart requires explicit queue resumption, interrupted runs are not replayed, expired requests restore as text, and current hosts hold a single-instance lock per device profile. Existing native session handles and the public Windows 0.1.3 installer are unchanged.

Local verification for this continuation: production build passes; **78 behavior tests, 75 passed and three optional native controls skipped**; all eight Electron UI suites pass. Linux x64 Forge packaging and relocated packaged-app smoke pass, including pending-instruction restoration/removal after restart without model execution. Duplicate-claim, persistence-failure, interrupted-run and two-restart regressions pass. The first UI run stopped on a test locator that used a button's visible text instead of its accessible name; the corrected complete run passes. No Google consent, native mount or real model turn was performed. Remote native CI is a separate gate; no updated installer has been published.

Public delivery is complete for Windows testing preview 0.1.3: Pages deployment and fresh anonymous desktop/mobile download of all installer bytes pass, with the same SHA-256 as native CI and the release asset. [CHECKPOINT](CHECKPOINT.md) records the exact identity and timestamps. Google/Windows device and real-model acceptance remain unverified.

Published update, 2026-09-14 JST: [Windows preview 0.1.3](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.3-preview.1) contains application commit `9b04ed263b88b4754d03c7b79ab78816f0d73b06`. [Native CI 34764163901](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34764163901) passes verification and Linux x64, Windows x64 and Mac arm64 packages, including continuous editor save/image rendering and the existing configured OAuth handoff/cancellation. The unchanged CI EXE is **318,416,896 bytes (303.7 MiB)**, SHA-256 `c6099224db0b6137824088e19e43976d573d823af150ead5350be7b6312f442d`; GitHub's uploaded-asset digest matches. The website manifest now selects 0.1.3 and both Mac slots remain disabled. Pages deployment and anonymous delivery are recorded in the following checkpoint update.

Continuation after `d1b828c`: source version `0.1.3` addresses image paste, continuous document editing, bulk Git staging and queued conversations. It adds device-local source/run/artifact records and durable cloud-send preparation with an rclone delivery-engine test; Google remains read-only. See [implementation and limits](EDITING-AND-RECORDS.md). No new device result or real model permission was supplied. Native preview publication is recorded separately below when verified.

Local validation for this continuation: production build passes; 72 behavior tests ran, 69 passed and three optional native provider controls were skipped. All eight Electron suites and website real/mixed/available/unavailable fixtures pass. Actual rclone copy/hash verification used only disposable local directories. No real model inference, Google consent or native mount was performed. The VM preview and its samples/device data were not restarted or modified.

Google configuration follow-up: the owner registered both distributor repository secrets and reported declaring broader Drive permissions for future writing. Version `0.1.2` still requests only `drive.readonly`; [native CI 34761095540](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34761095540) passes all three platforms with the compiled client, including real rclone local browser handoff/scope/cancellation checks. Google does not receive consent during these tests; real account acceptance, token refresh, shared-drive mounts and cloud writes remain open. [CHECKPOINT](CHECKPOINT.md) records exact publication and device status. Earlier client-missing statements below describe older builds.

Terminal/Google follow-up: version `0.1.1` implements an on-demand xterm/node-pty terminal with shell discovery and native cleanup, bundled official rclone, WinFsp prerequisite guidance and distributor OAuth secrets in CI. Build, 64/67 tests (three optional native provider controls skipped) and eight UI suites pass; actual rclone browser handoff/cancellation passes without consent. [Native CI 34755088101](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34755088101) passes Linux x64, Mac arm64 and Windows x64 packaged terminal/file creation and bundled rclone startup at `3d5678c`. The verified Windows EXE is published as [0.1.1 preview 1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.1-preview.1). Google client/account consent and installed-device acceptance remain pending. [CHECKPOINT](CHECKPOINT.md) records exact publication and validation evidence; older entries below retain their historical results.

Publication follow-up, 2026-09-13: [the download website](https://del-taiseiozaki.github.io/irori/) and [unsigned Windows x64 testing preview](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.0-preview.1) are public at the owner's request. Pages run `34753093494` deploys website commit `de0a60b`; the installer retains CI-tested application commit `8683900`. Fresh anonymous desktop/mobile browser checks and a full EXE download/hash verification pass. Mac downloads remain disabled; Windows 11 installation/IME/native CLI acceptance and the full release gates are pending. See [CHECKPOINT](CHECKPOINT.md) for exact evidence. Earlier no-publication statements below describe their original milestones.

Ontology follow-up: [CSV tables and declared ontology graphs](ONTOLOGY.md) now support basic source editing, note links, parent/descendant and group filters, invalid-data feedback and a prepared native-agent setup request. Build, 64 behavior tests with all native controls enabled, all seven UI suites, Linux make/packaged CSV graph and website checks pass. The forced-renderer-crash shutdown regression also passes. Stable note/artifact/run identity, retained source versions and provenance remain D06 work. [Native CI 34752136969](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34752136969) passes all three package platforms, including the CSV graph, at implementation commit `8683900`.

Workspace follow-up: implemented direct workspace-owned Drive connections, empty workspaces, optional category selection, shared lazy cloud browsing/text reads and guarded profile removal. Existing KB-owned attachments remain usable without moving data. Build, 60 tests with native controls and all six UI suites pass; [WORKSPACE-DRIVE](WORKSPACE-DRIVE.md) records evidence and remaining legacy-transfer/provider gates. This ownership change alone does not complete the knowledge/provenance requirements; the later ontology follow-up is recorded above.

Distribution follow-up: the first remote CI clean build/tests/website and Linux packaging pass. EXE/DMG generation and Mac arm64 relocated startup pass; Windows exposed equivalent-file-URL rejection, now fixed by main-frame/canonical-file validation and awaiting native CI. Distributor OAuth build inputs now embed validated desktop client configuration only in the host; installed builds ignore developer OAuth environment settings. The 57-test suite passes locally with the usual four native controls skipped in this pass. See [PACKAGING](PACKAGING.md) for remote run evidence and remaining acceptance.

Packaging follow-up, 2026-09-13: implemented Electron Forge application/installer packaging, verification/native-package CI, an outside-checkout packaged-app smoke with SDK imports and dependency/checksum inventory, and unavailable/mixed/available website tests. Local Linux make/package, 55 tests with native controls, five UI suites and website checks pass. [PACKAGING](PACKAGING.md) distinguishes this evidence from native installer acceptance. The user selected MIT, Windows 11 x64 and MacBook M5 Pro arm64, CSV/graph ontology presentation and independent workspace-level GitHub/Drive connections; [ADR 002](decisions/002-release-and-workspace.md) supersedes unresolved Q01/Q02 and records the required ownership migration. No release/Pages deployment or model inference is included.

Checkpoint follow-up, 2026-09-13: the user authorized committing and pushing the Git collaboration and implementation reuse changes to `origin/main`. See [the current checkpoint](CHECKPOINT.md). Earlier working-tree statements below describe their original milestones.

Reuse completion, 2026-09-13: finished the remaining host/metadata/dialog/transport work and recorded outcomes for every audit candidate. OpenCode now uses its matching official SDK; Codex/Pi share bounded JSONL; metadata writes use write-file-atomic. Production source is 118 physical lines smaller than the audit baseline. Build, 54 tests with all native controls enabled, and all five Electron UI scripts pass. ACP was tried against native OpenCode and rejected as a blanket replacement for the current feature set. See [complete decisions and evidence](REUSE-COMPLETION-2026-09-13.md). Earlier dated entries retain their historical results.

Simplification follow-up, 2026-09-13: implemented the audit's high-priority Git, SSE and asynchronous UI changes with one new dependency (`eventsource-parser`). Shared production code is 71 physical lines smaller; measured Git stage process launches fell from 92 to 64 while retaining final index verification. Build, 46 behavior tests and all five UI scripts pass; four native controls remain opt-in/skipped. See [implementation and evidence](SIMPLIFICATION-2026-09-13.md). The audit paragraph below describes the preceding research, not the current implementation state.

Reuse audit, 2026-09-13: reviewed the current implementation and 15 published library candidates. Disposable probes measured Git metadata batching (stage: 92 to 60 native Git processes), SSE parser compatibility, scoped query caching and OpenCode SDK subscription readiness. Recommended next steps are Git consolidation, small protocol/query reuse and an ACP compatibility trial. Production code and application dependencies were not changed by this audit. See [reuse findings and priorities](REUSE-AUDIT-2026-09-13.md) and [recorded evidence](measurements/2026-09-13-reuse-audit.json).

Git follow-up, 2026-09-13: resumed from `9c04abb` at the user's request and implemented per-space change/index review, exact staging/unstaging, paginated history/diffs, reviewed local commits, fetch, clean fast-forward receive, explicit native merge with conflict-version review/recovery, exact-branch push and GitHub clone onboarding. Build and 42 behavior tests pass (four opt-in native controls skipped). The Electron Git journey exercises real disposable repositories/local bare remotes; live GitHub authentication and native-platform acceptance remain open. These changes are working-tree additions after `9c04abb`, not a published checkpoint. See [Git workflow and evidence](GIT.md). Dated milestone sections below retain their original evidence and limitations.

Date: 2026-09-12. Repository: `irori`, independent of both KB_design reference repositories. The implementation is saved as a Git checkpoint; see [CHECKPOINT](CHECKPOINT.md) for restart instructions. Checkpoint `2914ec4` was subsequently pushed to `origin/main` with user authorization; no deployment or release has been performed.

UI follow-up, 2026-09-13: applied the locally installed Anthropic frontend-design and Vercel web-design-guidelines skills to modernize startup, the five-pane workspace and the assistant. Graphite navigation, a paper writing surface, restrained amber accents and consistent SVG controls preserve the existing scope model. Build, 30 behavior tests and all four UI scripts pass; see [UI direction and review](UI-DESIGN.md). These UI/branding follow-ups are included in the next checkpoint after `2914ec4`, with commit and push authorized by the user.

Branding follow-up, 2026-09-13: the user-selected PNG is now the shared icon for app branding, the desktop window/Dock configuration, website branding/favicons and VM viewer. The original bytes are preserved in `assets/irori-icon.png`; see [asset notes](../assets/README.md). Native installer packaging remains open.

Pause checkpoint, 2026-09-13: the user successfully opened and explored the layered UI in Chrome and requested a checkpoint. The local checkpoint now includes workspace/cloud lifecycle management, all four harness adapters, the layered explorer and VM preview. Final UI-change evidence is build pass, 30 behavior tests passed with four native probes skipped, and all four UI scripts passed. The audit's earlier opt-in native control run passed all 34 tests without inference. [CHECKPOINT](CHECKPOINT.md) is the current restart entry; later sections retain chronological milestone evidence and their then-current limitations.

Latest implementation: 2026-09-13. Startup workspace profiles, existing-checkout inspection, read-only cloud connection services/UI and OpenCode/Pi adapters are implemented locally. See the follow-ups below, [CLOUD-SETUP](CLOUD-SETUP.md) and [HARNESSES](HARNESSES.md). Earlier dated evidence remains historical; it does not establish native acceptance of these additions.

Latest audit: workspace edit/removal, offline scope retention, attachment rename/removal and unused account removal are now implemented. Connection polling and cross-scope failure handling, placeholder recovery, attachment limits and read-only shortcuts were corrected. See [audit evidence and remaining gaps](AUDIT-2026-09-13.md).

## Implemented and exercised

- Actual Electron window with Japanese UI, native KB folder chooser, explicit personal/team/organization registration and lazy explorer.
- irori-extention reference layout: schema across the top, personal/team Knowledge Base panes in the middle and personal/team contents panes below. Repository ownership stays explicit; independent scroll/collapse and per-scope note/cloud actions are implemented. See [LAYERED-EXPLORER](LAYERED-EXPLORER.md) for the four-space renderer regression.
- Portable UUID scope declarations in the KB, absolute path bindings in device data, contents override, nested scope ownership, alias rejection in both registration orders, and reference-derived regression scenarios.
- Milkdown Crepe rich editor plus CodeMirror source mode, note creation, save, external invalidation, recovery drafts, conflict versions and explicit manual reconciliation. Save/source switching/shutdown use a current editor snapshot rather than only the delayed rich-editor change callback.
- Both **Codex and Claude Code selectable in the ordinary AI panel**, actual locally installed processes in the selected fixture KB, native account authentication left intact, streamed output and tool events, allow/deny requests and cancellation.
- A real Electron UI test selected each provider, submitted the instruction from the panel, approved fixture-local operations, observed the note's bytes change, and observed the editor refresh. The Claude run also changed the note while an unsaved editor buffer existed; the conflict UI retained both versions. This was not a mock, a model-API chat demo, or a terminal-only test.
- Independent native session continuation per scope/provider; device-local handles now survive application restart (2026-09-13 follow-up below). Conversation display history remains in memory and is separated by scope/provider. SDK and CLIs start on demand.
- Electron isolated/sandboxed renderer configuration, narrow Zod-validated IPC, blocked remote navigation, no renderer filesystem or process API.

## Verification evidence

| Check                                      | Result                                                                                                                                                                                                                      |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`                            | TypeScript checks and production frontend/host bundles pass                                                                                                                                                                 |
| `npm test`                                 | Nine behavior tests pass: isolation, aliases, conflicts/drafts, byte preservation, scope regressions, RPC crash, cancellation lock                                                                                          |
| `npm run test:ui` under Xvfb               | Actual rich Japanese edit/save, source save, unchanged bytes, edited BOM/CRLF/frontmatter/unknown syntax retention, table display, clean refresh and dirty conflicts pass                                                   |
| `npm run test:agents`                      | Both real agents append requested markers while preserving Japanese; stream/tool/permission events observed                                                                                                                 |
| `IRORI_UI_REAL_AGENTS=1 … npm run test:ui` | Both real agents modify the selected note through the normal UI and the editor reflects the result                                                                                                                          |
| Lifecycle probe                            | Claude real deny leaves note unchanged; Claude real structured question answered and same-session continuation completes; both native processes cancelled and mutation lock released                                        |
| Codex lifecycle limitations                | Denial probe produced no approval request; structured-question probe produced no request and timed out/cancelled. Neither counts as passed. The transport branches are implemented but real Codex verification remains open |
| Reference repositories                     | Both inspected revisions match handoff; both working trees remain unchanged                                                                                                                                                 |

Raw logs/screenshots and fixture paths are kept in ignored `test-results/`. Sanitized durable summaries are in [measurements](measurements/2026-09-12.md). Failure exploration was retained in the report rather than represented as a passed gate.

## Material limitations

This is a development preview, not the complete irori release. Native Windows/MacBook setup, IME, permissions, processes and installers remain unverified. Linux memory exceeds the proposed editing budget; the host is provisional. Read-only mount management and identity checks are implemented in the 2026-09-13 follow-up, with actual Google/native mount acceptance open. GitHub collaboration, cloud uploads/recovery, optional terminal, ontology editor, artifact registry and versioned provenance remain unimplemented. Unverified contents attachments remain visibly unavailable.

Codex's normal workspace sandbox could not initialize in this container (namespace restrictions); fixture mutations succeeded after native approval requests. No unsafe-mode fallback was silently added to the product. Linux root Electron automation and the explicit container-development launcher pass `--no-sandbox`; normal application configuration retains renderer sandboxing. Neither result proves native-platform OS isolation.

Per-file pre-save hash checks/atomic replace and drafts protect against observed conflicts, but there is a narrow external-writer race between the final hash check and rename. Watchers have a six-level bound. Source fallback is conservative rather than exhaustive; native Japanese IME, unusual dialects, mixed newlines and crash/power-loss recovery need more coverage. See [compatibility](compatibility/MATRIX.md).

## Next concrete work

Verify the new onboarding against an irori-configured Google OAuth application and actual native mount facilities, then implement upload observation and durable pending-write recovery before enabling write access. Complete native parity and real model acceptance for all four now-implemented harness adapters. Preserve the remaining native restart, editor, host comparison, Git recovery and full-release gates in [ACCEPTANCE.md](ACCEPTANCE.md); Q01/Q02 remain open.

## Startup follow-up — Linux root development shell

The reported installation and build completed. Startup failed because Electron rejected root execution without an explicit `--no-sandbox` flag; Node 20 engine warnings and Vite chunk-size warnings were not that failure.

Added `npm run start:container` as an explicit Linux-only development entry point. Standard startup now diagnoses root use and absent display variables before spawning Electron. It still does not disable the sandbox automatically. The launcher resolves the application directory independently of the caller's working directory and reports missing Electron binaries with the setup command.

Verified: build and all nine behavior tests pass; root/default and missing-display paths return actionable errors; the container command created the actual irori window (1440 × 940); the Xvfb UI smoke passes. No provider calls were needed for this startup fix. README now distinguishes a visible desktop session from a virtual Xvfb test display; no browser UI or remote-desktop server was added.

## Distribution website follow-up

Added a Japanese static landing/download page with the actual fixture screenshot, feature descriptions, responsive layout, setup FAQ and three platform slots. Unavailable installers are explicitly disabled; published HTTPS installer URLs can be supplied through the validated release manifest. A separate Vite build and manual GitHub Pages workflow prepare website publication without changing the desktop host boundary. No new library dependency was needed.

Verified locally: website and desktop production builds pass, all nine application behavior tests pass, and the website smoke passes in a real Electron/Chromium window. The smoke checks anchor navigation, FAQ expansion, all three unavailable download buttons, the screenshot asset and a 390px mobile layout without horizontal overflow. Desktop and mobile screenshots were visually inspected. No provider call was needed for this website work. Website publication, native installer production, signing, native tests and first-run CLI setup remain outstanding; the page does not turn the desktop app into a browser application. See [distribution](DISTRIBUTION.md).

## Session recovery follow-up — 2026-09-13

Resumed from local checkpoint `095edd0`. Native session handles are now saved under the device's `agent-sessions/` directory, bound to scope UUID, provider and canonical checkout root. Records are validated and replaced atomically with owner-only permissions on POSIX. No handles, absolute paths or transcripts are written into the portable KB. A copied/rebound checkout does not automatically inherit the previous checkout's conversation.

Codex passes the saved handle to `thread/resume`; Claude passes it through the existing SDK `resume` option and saves the handle from its primary initialization event. Malformed records stop execution before provider launch. A failed resumed run retains its handle and offers retry/reset guidance; it does not automatically start a new session. Reset is blocked during execution. The ordinary panel shows saved/empty/unavailable state and offers **会話の継続をリセット**, preserving notes and the native CLI's history. **新しい会話** resets before the next run and clears the panel's old conversation display.

Verified: `npm run build`, all 12 behavior tests, and `xvfb-run -a npm run test:ui` pass. New tests cover restart reads, scope/provider/checkout isolation, corrupt/mismatched records, and a clearly labeled Codex protocol fixture covering persisted resume, failed resume without fallback, and explicit reset. The real Electron smoke additionally restarts the host twice with seeded handles, resets Claude through the ordinary panel, and verifies that the reset persists while Codex remains selected for continuation. No page errors were observed; the session panel screenshot was visually inspected. Local UI evidence is in ignored `test-results/ui-sessions.json` and `test-results/irori-session-recovery.png`.

These new tests make no native-account inference requests and are not native-provider acceptance evidence. Actual Codex/Claude continuation after an irori restart, expired-login/provider-version recovery, native OS tests, and conversation transcript redisplay remain outstanding. Atomic replacement is not a power-loss durability guarantee; multiple irori instances do not coordinate session writes. Existing agent/editor and release gates remain in [ACCEPTANCE](ACCEPTANCE.md).

## Storage-first product clarification — 2026-09-13

Recorded the user's emphasis on multiple GitHub repositories and cloud folders as irori's core, guided account/folder setup hiding rclone configuration, native Codex/Claude behavior, and additional OpenCode/Pi support. Added a concrete proposed onboarding/ownership/connection design and reordered ACCEPTANCE accordingly. Official rclone, Google, OpenCode and Pi documentation was inspected and linked in [WORKSPACE-CONNECTIONS](WORKSPACE-CONNECTIONS.md). No physical-layout decision was inferred.

This follow-up changes documentation only. No cloud account was connected, no mount was created and no provider inference was requested. The container has no discovered rclone executable or `/dev/fuse`; native mount verification remains a separate gate. The previous 12-test/UI results belong to the session-recovery implementation and do not verify these proposed features.

## Connection onboarding implementation — 2026-09-13

Implemented an Obsidian-like startup selector with named device-local collections of existing scopes. Registration inspects actual Git roots, sanitized GitHub identity, branch and local changes; existing checkouts retain their files and location. Selected scopes remain independently owned. Saved profiles survive application restart.

The new per-space cloud screen supports named Google accounts, native browser-consent orchestration, My Drive/shared-drive folder browsing, editable contents mount names and path previews. Same-name Drive folders are distinguished by provider ID. Portable attachment declarations retain the user's Japanese/space-containing name independently of account bindings and Drive-side renames. Collisions, existing user bytes and aliases are rejected without overwriting them. Native tokens remain in irori's private device-local rclone config.

The host supervises an authenticated loopback rclone service, verifies child identity, checks native prerequisites and implements read-only mount/reconnect/disconnect operations. Access requires provider folder ID validation and a live mount with verified filesystem identity. An empty ordinary directory does not count as a mount. App cloud reads use source mode and cloud saves are rejected. Reopening a workspace reconnects its bound attachments; switching away disconnects scopes no longer selected. Unavailable clouds leave local notes usable. OAuth cancellation stops unfinished jobs and removes only the unfinished remote. Missing deployment OAuth parameters disable account creation with an explanation.

Verified on the final implementation:

| Check                                                     | Result and boundary                                                                                                                                            |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`                                           | Pass; existing bundle-size warning remains                                                                                                                     |
| Behavior suite with `IRORI_TEST_RCLONE_PATH`              | 21 passed, zero failures/skips; plain `npm test` skips the one explicitly opt-in native rclone probe                                                           |
| Native rclone v1.75.1, official archive checksum verified | Real child startup/PID, authenticated RC, unauthorized request rejection, native Drive config question and shutdown; no Google consent or mount                |
| `xvfb-run -a npm run test:ui`                             | Both actual Electron scripts pass: original editor/session regression plus explicit cloud protocol fixture                                                     |
| Cloud UI fixture                                          | Two-space workspace, two accounts, My/shared-drive selection, same-name folder IDs, user aliases, collision error, restart persistence; no actual remote/mount |
| Visual inspection                                         | Startup and cloud connection screenshots inspected; artifacts remain ignored                                                                                   |

No native agent inference was requested for this slice. Actual Google consent, FUSE/Windows/macOS mounts, cloud files through native harnesses and interruption/crash recovery remain unverified. This container lacks `/dev/fuse` and deployment OAuth configuration. Read/write cloud operations, pending uploads, attachment rename/removal, ready-account removal, Git collaboration and OpenCode/Pi are not implemented. [CLOUD-SETUP](CLOUD-SETUP.md) records setup, device/portable boundaries and the remaining gates. No installer, deployment, commit or push was produced by this implementation turn.

## OpenCode and Pi implementation — 2026-09-13

The ordinary AI panel now selects all four native harnesses. OpenCode uses a fresh authenticated loopback server and event stream; Pi uses its native JSONL RPC. Both use the owning checkout's native configuration and existing provider setup. The renderer never receives arbitrary HTTP/process operations. Session handles, reset, run locking and process-tree cancellation are shared with Codex/Claude. OpenCode validates the session checkout and filters foreign conversation events; native permission replies are one-time. Pi validates resumed session files and waits for settled runs, including native retries, while command-only extension invocations can finish without invoking a model. Files not yet persisted by native Pi are not presented as saved sessions.

Added native extension dialogs and single/multiple-choice replies, with accessible question grouping and selection state. Pi's lack of standard tool approval popups and its native project-trust dependency are visible in the panel. No `--approve` or permission bypass is introduced. Schema classification now includes `.opencode`, `.pi`, `.agents`, `opencode.json` and `opencode.jsonc`, retaining contents precedence.

Verified: production build and 29 tests pass with the four opt-in native controls enabled (plain tests skip those controls). Actual OpenCode 1.18.30 verifies authenticated health, unauthorized rejection, checkout/session identity, SSE connection and shutdown. Actual Pi 0.85.1 verifies RPC discovery/abort plus native extension confirmation, lazy persistence and two fresh-process resumptions of a seeded session. None of these calls a model. Explicit executable fixtures separately cover streamed text, denial, questions, errors/crashes, cancellation, reset and failed resume without fallback. New Electron coverage exercises both adapters through the panel, multiple answers and restart/reset; original editor/cloud checks remain required. Full details and test configuration are in [HARNESSES](HARNESSES.md).

Native model inference, model-based editing/resume, full rules/skills/extensions/MCP parity and mounted-file access remain open for the new adapters. Windows/macOS testing, native Google consent/mounts and cloud uploads remain separate gates. The standalone `test:agents` and `test:lifecycle` scripts still target Codex/Claude. No credentials, transcripts, generated binaries or machine paths were added to tracked evidence. No commit, deployment or release was made.

## Interactive Linux VM preview — 2026-09-13

Added `setup:preview` and `preview:vm` development commands. A separate authenticated Xvfb desktop runs the actual Electron app; noVNC 1.7.0 and websockify provide a password-protected browser viewer over loopback. Access uses a private forwarded port. The launcher creates persistent personal/team sample KBs in ignored local state without overwriting edits, and leaves ordinary native CLI configuration/authentication intact. Closing a browser disconnects the viewer; closing irori finishes the preview services.

The browser toolbar includes a Japanese composition field that sends Unicode keystrokes to the selected app input. Verified in an actual browser: password login, desktop rendering, workspace opening, pointer/ASCII input, Japanese helper input and creation of a Markdown note with its Japanese name preserved on disk. Screenshots were inspected and stay in ignored test output. Listener inspection confirmed loopback-only addresses. Build and behavior checks pass (25 passed, four opt-in native controls skipped); no native model inference or Google login was invoked. The user's own laptop connection still depends on forwarding the VM port. This viewer is a development utility, not an installed-platform release or full native IME acceptance. See [VM-PREVIEW](VM-PREVIEW.md).
