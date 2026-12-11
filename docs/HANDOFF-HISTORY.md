# irori continuation handoff to 0.3.45 — history

Handoff entries up to 0.3.45 (2026-12-11), newest first, as they were kept until then.
Open threads now live in [HANDOFF](HANDOFF.md); [STATUS](STATUS.md) says where each
kind of record is kept.

**irori mode closes any column and hides its main part or agents, 0.3.45**
(owner request, 2026-12-11, [ADR 034](decisions/034-irori-mode-threads.md) D1
amended, [0.3.45-preview.1](releases/0.3.45-preview.1.md)).
- **What changed.** The first of several irori agent columns closes alone, as a
  vault's does, and the last hides the agents. The header's **メイン** and
  **エージェント** (Ctrl/⌘+Shift+P and A) hide and show the main part and the
  agents beside the map, the files and the routines; one always stays.
- **State.** Merged to `main` in #468 and published as v0.3.45-preview.1
  (2026-12-11).
- **Check.** In irori mode, open two columns and close the first: the second's
  conversation takes its place. Close the last, bring the agents back with
  **エージェント**, hide the map with **メイン** and bring it back from the
  column's button.

**Each conversation keeps its own model and thinking level, 0.3.44** (owner
request, 2026-12-11, [ADR 059](decisions/059-the-window-shows-the-work.md) D2
amended, [0.3.44-preview.1](releases/0.3.44-preview.1.md)).
- **What changed.** A model or level chosen in one conversation changed every
  conversation of that vault and CLI (the irori agent's, every window's). They
  are now kept per conversation in the window and, from its last run, in the
  conversation's metadata (`model`, `effort`). A new conversation starts with
  the last chosen for its CLI in the vault.
- **State.** Merged to `main` in #467 and published as v0.3.44-preview.1
  (2026-12-11).
- **Check.** In one vault, choose a model and level in a conversation, open a
  new conversation and choose others, then go back to the first tab: it keeps
  its own. Restart irori: each conversation shows what its last run used.

**A workspace opens with its lanes, 0.3.43** (owner request, 2026-12-10,
[ADR 089](decisions/089-vault-lanes.md) D7, [0.3.43-preview.1](releases/0.3.43-preview.1.md)).
- **What changed.** The device record keeps each workspace's lanes (`lanes`, by
  workspace ID: the lanes, the focused vault, the other lanes' parts). A
  workspace opened without a tab's memory, after a restart too, comes back with
  them.
- **State.** Merged to `main` in #465 and published as v0.3.43-preview.1
  (2026-12-10); dev-irori pins it (dev-irori#100). With D7, ADR 089 is
  implemented in full.
- **Check.** Open two lanes, fold the other lane's files, quit irori, start it
  and open the workspace: the same lanes, focus and folds.

**Vaults side by side in lanes, 0.3.42** (owner request, 2026-12-10,
[ADR 089](decisions/089-vault-lanes.md), [0.3.42-preview.1](releases/0.3.42-preview.1.md)).
- **What changed.** The vault screen is a lane with a header in the vault's
  colour that shows or hides its files, page and agents. Up to three lanes stand
  side by side, opened by dragging a vault from the rail onto a lane's half or
  from **横に vault を開く**. Only the focused lane edits; the others show their
  page read-only, their own agent columns and their files. Each lane has its own
  terminal at its foot, which keeps running as the focus moves (rendered
  through a portal into an element that moves between lanes). The vault beside
  (`SideBrainPanel`) is gone.
- **State.** Merged to `main` in #464 and published as v0.3.42-preview.1.
  Lanes kept across restarts followed in 0.3.43.
- **Check.** Open a workspace of two vaults, drag the second from the rail onto
  the right half, fold the lanes' parts from their headers, open a terminal in
  each, and click the other lane's page: the editor moves there, each lane keeps
  what it showed, and both shells keep running.

**A vault's terminal opens across the window, 0.3.41** (owner request,
2026-12-10, [0.3.41-preview.1](releases/0.3.41-preview.1.md)).
- **What changed.** A vault's terminal is a `TerminalDrawer` across the window's
  foot beside the rail, like irori mode's, instead of a pane under the page.
- **State.** Merged to `main` in #463 and published. With lanes (0.3.42) each
  lane has its own terminal at its foot; this drawer is the one-lane case.
- **Check.** Open a vault's terminal with the agents open and see it span the
  vault panel, the page and the agents.

**A routine runs beside a submodule the vault has not committed, 0.3.40**
(owner report, 2026-12-10, [0.3.40-preview.1](releases/0.3.40-preview.1.md)).
- **What changed.** A run noted each changed path's content before its first
  step by reading the file; a submodule the vault had not committed is a
  directory, so the run failed with `EISDIR` before any step. A submodule is now
  noted by its commit, and a path that cannot be read counts as missing.
- **State.** Merged to `main` in #462; `publish.yml` started on the merge.
- **Check.** Move a submodule of a vault one commit without committing the
  vault, run a routine of that vault, and see it reach its first step.

**Branches are chosen at clone and switched from the window, 0.3.39** (owner
request, 2026-12-09, [ADR 088](decisions/088-branches-are-chosen-at-clone-and-switched-from-the-window.md),
[0.3.39-preview.1](releases/0.3.39-preview.1.md)).
- **What changed.** **GitHub から取得** (start screen and setup guide) lists the
  repository's branches and clones the one chosen; `irori clone --branch` too.
  The branch name in **変更** switches the vault's or a submodule's branch; a
  Contents repository's card has **ブランチを切り替え**, which also records the
  branch for other devices. Switching refuses uncommitted changes and a branch
  without this vault's `.irori/scope.json`.
- **State.** Merged in [#460](https://github.com/DeL-TaiseiOzaki/irori/pull/460)
  and published as `v0.3.39-preview.1` by `publish.yml` with no hand step; its
  three assets match `SHA256SUMS.txt` and the download page offers 0.3.39. Not
  yet tried on macOS or Windows. The merged branches
  `claude/clone-branch-choice`, `claude/dock-columns-per-vault`,
  `claude/remote-git`, `claude/remote-schema-settings`,
  `claude/remote-knowledge-editing` and `claude/container-contents-parity`
  are still on GitHub: this environment may not delete a branch there.
- **Check.** Clone a vault on a non-default branch from the start screen; in
  **変更**, switch to a branch only the remote has and back; switch a Contents
  repository's branch and see `.irori/repositories.json` name it.
- **Next, if asked.** Creating branches from the window, and whether a switch
  made in a terminal in a Contents repository should update its record.

**Each vault keeps its own agent columns, 0.3.38** (owner report, 2026-12-08,
[ADR 021](decisions/021-optional-hibachi-agent-and-agent-dock.md) D2 amended,
[0.3.38-preview.1](releases/0.3.38-preview.1.md)).
- **What changed.** The agent dock's columns are kept per vault, not per
  workspace: another vault, Container or Corpus shows its own, one until it is
  split. Opening a vault's agent from irori mode changes that vault's first
  column, not the one left behind.
- **State.** Merged in [#458](https://github.com/DeL-TaiseiOzaki/irori/pull/458)
  and published as `v0.3.38-preview.1` by `publish.yml` with no hand step; its
  three assets match `SHA256SUMS.txt` and the download page offers 0.3.38. Not
  yet tried on macOS or Windows.
- **Check.** In a workspace with two vaults, split one into three columns,
  move to the other (one column) and back (three, with their drafts).
- **Next, if asked.** Whether the dock's width should also be kept per vault.

**A vault on an SSH host commits and syncs from the window, 0.3.37** (owner
request, 2026-12-08,
[ADR 087](decisions/087-a-vault-on-an-ssh-host-commits-and-syncs-from-the-window.md),
[0.3.37-preview.1](releases/0.3.37-preview.1.md)).
- **What changed.** **Changes** of a vault on an SSH host stages, commits,
  pushes, fetches, pulls, merges, resolves conflicts and adds submodules, with
  the host's Git, configuration and sign-in. The commit author is the host's;
  when it has none, **Set the author…** saves this computer's author there.
- **State.** Merged in [#456](https://github.com/DeL-TaiseiOzaki/irori/pull/456)
  and published as `v0.3.37-preview.1` by `publish.yml` with no hand step; its
  three assets match `SHA256SUMS.txt` and the download page offers 0.3.37. Not
  yet tried on a real SSH host.
- **Check.** On the owner's GPU host, open a vault with a remote: set the
  author if asked, commit, push, then pull a commit made elsewhere. A push the
  host's keys cannot make is refused in Git's words; fix it in the host's
  terminal.
- **Next, if asked.** **Publish to GitHub…** on a host (with the host's `gh`
  account shown), kept copies of materials, choosing the work folder there, and
  a GitHub repository or Drive connected on a host.

**A vault on an SSH host changes its Schema and settings from the window, and
Antigravity CLI hooks load, 0.3.36** (owner request, 2026-12-08,
[ADR 086](decisions/086-a-vault-on-an-ssh-host-changes-its-schema-and-settings-from-the-window.md),
[0.3.36-preview.1](releases/0.3.36-preview.1.md)).
- **What changed.** A vault's Schema on an SSH host is edited as one here
  (instructions, rules, skills, hooks, rename and delete), and **vault
  settings** opens for it (name, category, look, layers), written on the host.
  Antigravity CLI runs with Schema hooks no longer stop before their first
  tool: `SessionStart` and `PreInvocation` are written in the shape the CLI
  documents.
- **State.** Merged in [#454](https://github.com/DeL-TaiseiOzaki/irori/pull/454)
  and published as `v0.3.36-preview.1` by `publish.yml` with no hand step; its
  three assets match `SHA256SUMS.txt` and the download page offers 0.3.36. Not
  yet tried on a real SSH host or with a real Antigravity CLI.
- **Check.** On the owner's GPU host, open a vault: edit `AGENTS.md` from the
  Schema settings and rename the vault from its settings. Run the Antigravity
  CLI with a Schema hook; if it still stops before its first tool, the CLI is
  probably holding back the hooks of irori's untrusted `--add-dir` folder in
  headless mode (ADR 058, unverified).
- **Next, if asked.** Git's commit and sync on a host, kept copies of materials,
  choosing the work folder there, and a GitHub repository or Drive connected
  on a host.

**A vault on an SSH host edits its knowledge from the window, 0.3.35**
(owner request, 2026-12-08,
[ADR 085](decisions/085-a-vault-on-an-ssh-host-edits-its-knowledge-from-the-window.md),
[0.3.35-preview.1](releases/0.3.35-preview.1.md)).
- **What changed.** A vault's knowledge on an SSH host is edited as one here:
  **Create note**, today's note, edit and save, rename and move (links,
  comments, material IDs and authorship carried on the host), delete to the
  host's deleted notes or trash, **Restore deleted notes**, comments, copy, and
  a move into another vault on the same host. The Schema there stays
  read-only; the vault's settings and Git's commit and sync are not offered.
- **State.** Merged in [#452](https://github.com/DeL-TaiseiOzaki/irori/pull/452)
  and published as `v0.3.35-preview.1` by `publish.yml` with no hand step; its
  three assets match `SHA256SUMS.txt` and the download page offers 0.3.35. Not
  yet tried on a real SSH host.
- **Check.** On the owner's GPU host, open a vault: create a note in
  Knowledge, edit it, rename it with a link to it in another note (the link is
  rewritten), delete it and restore it from the vault's menu.
- **Next, if asked.** The Schema and the vault's settings on a host, Git's
  commit and sync there, kept copies of materials, and a GitHub repository or
  Drive connected on a host.

**A vault on an SSH host changes its Contents from the window, 0.3.34** (owner
request, 2026-12-08,
[ADR 084](decisions/084-a-vault-on-an-ssh-host-changes-its-contents-from-the-window.md),
[0.3.34-preview.1](releases/0.3.34-preview.1.md)).
- **What changed.** A vault's Contents on an SSH host takes every action a
  vault's Contents here takes: create, upload by drop or **Add files…**, edit
  and save, rename, move, delete to the host's trash, cut, copy and paste
  (across to a vault here too) and the path copies. **Download…** replaces
  **Show in the file manager** for such a vault. Knowledge and Schema there
  stay read-only.
- **State.** Merged in [#450](https://github.com/DeL-TaiseiOzaki/irori/pull/450)
  and published as `v0.3.34-preview.1` by `publish.yml` with no hand step; its
  three assets match `SHA256SUMS.txt` and the download page offers 0.3.34. Not
  yet tried on a real SSH host.
- **Check.** On the owner's GPU host, open the Container: make a folder in
  Contents, drop a file from this computer's file manager onto it, edit a
  note, rename and delete it (the host's `~/.local/share/Trash` holds it), and
  download a folder.
- **Next, if asked.** A GitHub repository or Drive connected on a host
  (ADR 083's "Not in this step"). Editing Knowledge there followed in 0.3.35.

**A vault on an SSH host connects folders of its host, 0.3.33** (owner
request, 2026-12-07,
[ADR 083](decisions/083-a-vault-on-an-ssh-host-connects-folders-of-its-host.md),
[0.3.33-preview.1](releases/0.3.33-preview.1.md)).
- **What changed.** A vault on an SSH host, a Container included, connects
  other folders of that host to Contents: the vault host answers the
  connection operations, links the folders there and relinks them as it
  starts. The dialog walks the host's folders; this computer's folders, GitHub
  and Drive are not offered.
- **State.** Merged in [#449](https://github.com/DeL-TaiseiOzaki/irori/pull/449)
  and published as `v0.3.33-preview.1` by `publish.yml` with no hand step; its
  three assets match `SHA256SUMS.txt` and the download page offers 0.3.33. Not
  yet tried on a real SSH host.
- **Check.** On the owner's GPU host, open the Container, choose the button
  beside Contents, pick another folder of the host and connect it: it heads
  Contents and its files open read-only; the vault agent there can use it.

**Automatic publishing catches up a lost push** (owner request, 2026-12-07,
[DISTRIBUTION](DISTRIBUTION.md)).
- **What changed.** `publish.yml` also runs every quarter hour and on dispatch.
  For `main`'s head it runs `node scripts/release-source.ts catch-up`: publish
  from the pull request's or `main`'s run, wait for `main`'s run, stop on a
  failed one, or dispatch `app.yml` on `main` when no run exists. A dispatched
  `main` run of `app.yml` publishes on completion as a pushed one does.
- **State.** Merged in [#447](https://github.com/DeL-TaiseiOzaki/irori/pull/447).
  Its push started `app.yml` and `publish.yml` at once, but the schedule started
  no run in its first half hour on `main`, so an agent that merges also checks
  that the push started `publish.yml` (AGENTS.md).
- **Check.** After the next merge that is due, nothing is needed by hand. If its
  push starts nothing, the next quarter-hour run of `publish.yml` names the
  run it publishes from, or the `app.yml` run it dispatched, in its summary.
  To act at once, dispatch `publish.yml` on `main`.

**A Container's connected folders show as a Vault's do, 0.3.32** (owner
request, 2026-12-07,
[ADR 082](decisions/082-a-containers-contents-shows-what-is-connected.md),
[0.3.32-preview.1](releases/0.3.32-preview.1.md)).
- **What changed.** In every vault, what a contents folder holds sits directly
  under Contents; a vault whose own files are Contents, as a Container's are,
  shows them below. The muted `contents` row among the own files is gone.
- **State.** Merged in [#445](https://github.com/DeL-TaiseiOzaki/irori/pull/445)
  and published as `v0.3.32-preview.1`; its three assets match `SHA256SUMS.txt`
  and the download page offers 0.3.32. The merge's push started no workflow, so
  the release and the page were dispatched by hand from the pull request's run.
  GitHub lost that push during an Actions disruption; `publish.yml`'s catch-up
  now publishes such a merge within a quarter hour.
- **Check.** In a Container with its own files, connect two folders: both head
  Contents, and the own files below still take a new folder from a right click
  under the last row.

**Background sub-agents' writes are not cancelled after ten minutes, 0.3.31**
(owner report, 2026-12-07, [ADR 050](decisions/050-vault-agents-and-their-sub-agents.md)
decision 2 amended, [0.3.31-preview.1](releases/0.3.31-preview.1.md)).
- **What changed.** `AgentService.claude` runs Claude Code with
  `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`. Before, the Agent SDK closed Claude
  Code's stdin ten minutes after a turn's result while background agents still
  worked, and Claude Code then cancelled every Write and Edit, the tools whose
  `PreToolUse` callback irori answers.
- **State.** Merged in [#443](https://github.com/DeL-TaiseiOzaki/irori/pull/443)
  and published as `v0.3.31-preview.1`; its three assets match `SHA256SUMS.txt`
  and the download page offers 0.3.31.
- **Check.** After updating, count new `"toolDenialKind":"cancelled"` entries
  in `~/.claude/projects` for a hand-off whose background sub-agents write more
  than ten minutes after its reply: none should be new. The 0.3.22 cancellations
  on the SSH host are thought to share this cause but were not checked again.

**Hidden files, terminal copy and paste, and the tab menu, 0.3.30** (owner
request, 2026-12-07, [0.3.30-preview.1](releases/0.3.30-preview.1.md)).
- **What changed.** `DeviceSettings.hiddenFiles` (on at first) and
  **設定 → 表示 → ファイル一覧** decide whether `shownEntries`
  (`src/domain/hidden-entries.ts`) keeps dot-named entries in the explorer's
  trees, a vault's home and the Overview; connections and a Space's declared
  contents stay, and the host and search are unchanged. The terminal copies
  with Ctrl+C on a selection and pastes with Ctrl+V off macOS
  (`terminalClipboardKey`), offers コピー / 貼り付け / すべて選択 on a right
  click, and pastes through `pasteText`, which runs the window's Paste. A tab
  menu drawn inside the title bar is now `no-drag`, so a real click chooses
  **タブを複製** and the other items.
- **State.** Merged in [#441](https://github.com/DeL-TaiseiOzaki/irori/pull/441)
  and published as `v0.3.30-preview.1`; its three assets match `SHA256SUMS.txt`
  and the download page offers 0.3.30.
- **Check.** Windows and macOS were not run by hand: the menu's clicks and the
  terminal's keys were checked with real X input on Linux only. On macOS, ⌘C
  and ⌘V rely on the Edit menu.

**Every conversation is one file in ~/irori/sessions, which every agent reads,
0.3.29** (owner request, 2026-12-05,
[ADR 081](decisions/081-session-files-for-every-agent.md),
[0.3.29-preview.1](releases/0.3.29-preview.1.md)).
- **What changed.** `ConversationStore` (`src/agents/conversations.ts`) keeps
  each conversation as `~/irori/sessions/<id>.jsonl` (beside the irori agent's
  folder; `<data>/sessions` on a vault host): metadata on the first line,
  events appended after it, a metadata change rewriting the file atomically.
  The owner asked that the old and new stores never coexist, so
  `moveConversationFolders` (`src/agents/conversation-migration.ts`) moves the
  `<data>/conversations/<id>/` folders at each start and removes them.
  `irori sessions [<id>]` (`src/agents/session-files.ts`) reads the folder for
  the irori agent and every vault agent.
- **State.** Merged in [#439](https://github.com/DeL-TaiseiOzaki/irori/pull/439)
  and published as `v0.3.29-preview.1`; its three assets match `SHA256SUMS.txt`
  and the download page offers 0.3.29.
- **Check.** No real CLI was run. The CLIs' own stores (Claude Code's
  `~/.claude/projects`, Codex's `~/.codex/sessions`, the Antigravity CLI's
  `~/.gemini/antigravity-cli`) are listed in ADR 081 and are not read.

**A selection made right after focusing a note holds, 0.3.28** (2026-12-04,
[0.3.28-preview.1](releases/0.3.28-preview.1.md)).
- **What changed.** The lockfile takes prosemirror-view 1.42.9. In 1.42.3, the
  focus handler's delayed write-back overwrote a keyboard selection made right
  after focus, which made `reading-position-ui-smoke` fail intermittently.
  prosemirror-model moves to 1.25.13 with it, and `package.json` is unchanged.
- **State.** Merged in [#436](https://github.com/DeL-TaiseiOzaki/irori/pull/436)
  and published as `v0.3.28-preview.1`; its three assets match `SHA256SUMS.txt`
  and the download page offers 0.3.28.
- **Check.** prosemirror-view 1.43 and later handle mouse selection in the
  library. Moving to them is a separate change with its own selection checks.

**A setting holds from the moment it is chosen, 0.3.26** (2026-12-04,
[0.3.26-preview.1](releases/0.3.26-preview.1.md)).
- **What changed.** The window's copy of the device settings lays the choices
  still being written over the host's last answer, so a choice (the properties
  fold, a pane's size) holds at once and an earlier answer cannot take it back.
- **State.** Merged in [#433](https://github.com/DeL-TaiseiOzaki/irori/pull/433)
  and published as `v0.3.26-preview.1`; its three assets match `SHA256SUMS.txt`
  and the download page offers 0.3.26.

**A first-run guide that sets up one vault, 0.3.25** (owner request, 2026-12-04,
[ADR 080](decisions/080-first-run-setup-guide.md),
[0.3.25-preview.1](releases/0.3.25-preview.1.md)).
- **What changed.** A device with no vault and no workspace opens
  `SetupGuide` instead of the start screen: language, whether Git is used,
  (with Git) a checklist of Git, GitHub and the commit author, then one vault
  made, cloned from the account's list or registered, opened in a workspace.
  `setupDone` in the device settings remembers it; a device that has had a
  vault is marked on its first start screen. New host requests: `setupCheck`,
  `prepareSetupFolder`, `githubRepositories`; `createSpace` takes `git: false`.
- **State.** Merged in [#429](https://github.com/DeL-TaiseiOzaki/irori/pull/429)
  and published as `v0.3.25-preview.1`; its three assets match `SHA256SUMS.txt`
  and the download page offers 0.3.25.
- **Check.** On a clean macOS and Windows device: the guide's GitHub sign-in,
  a real clone from the list, and a new vault with a real private repository.
  The guide asks nothing about AI CLIs or restoring an environment on purpose:
  the owner set the goal at one vault ready.

**Note editing and agent references, 0.3.24 preview 1.** The published desktop
build and its checks are recorded in [implementation status](STATUS-HISTORY.md).
For future layout work, the design study and its interactive prototype retain
the existing agent column. [Design study](UI-MIGRATION-PROPOSAL.md) · [Interactive prototype](prototypes/work-surface/index.html)

**An agent is called by its vault's kind, 0.3.23** (owner request, 2026-12-02,
[ADR 078](decisions/078-vault-container-corpus.md) decision 2 amended,
[0.3.23-preview.1](releases/0.3.23-preview.1.md)).
- **What changed.** A Container's agent is shown as container agent and a
  Corpus's as corpus agent where one vault's agent is named; five other places
  about one vault say its kind. A Vault reads as before.
- **State.** Merged in [#425](https://github.com/DeL-TaiseiOzaki/irori/pull/425)
  and published as `v0.3.23-preview.1`; its three assets match `SHA256SUMS.txt`.
- **Check.** Left as "vault" on purpose: routines (`agent: vault` and its step
  label), headings over several agents, the `irori` command's and the host's
  messages. Ask the owner before widening the change to them.
**The irori agent asks nothing, and its writes are not cancelled, 0.3.22**
(owner report, 2026-12-02, [ADR 050](decisions/050-vault-agents-and-their-sub-agents.md)
decision 2 amended again, [0.3.22-preview.1](releases/0.3.22-preview.1.md)).
- **What changed.** The irori agent always runs in full access. The write
  hook's person-lines check answers without Git (`AuthorshipStore.viewQuick`),
  with repository notes read when a file is read. Full-access Claude Code as
  root gets `IS_SANDBOX=1`.
- **State.** Merged in [#423](https://github.com/DeL-TaiseiOzaki/irori/pull/423)
  and published as `v0.3.22-preview.1`; its three assets match `SHA256SUMS.txt`.
  Its pull request CI failed once in `irori-threads-ui-smoke` at the vault
  column (`complementary` "Alpha agent" not found within 5 s after the rail
  click and `.ai-toggle`), a step this change did not touch; that group passed
  in two other runs of the same commit and on a rerun of the failed job.
- **Check.** On the owner's SSH host after updating, count Claude Code's
  `"toolDenialKind":"cancelled"` entries in `~/.claude/projects` from that date:
  none should be new. If some remain, read the tool result's text and the
  timing against the main agent's turn: the cause of the stop is not known.

**A hand-off asks nothing, 0.3.21** (owner request, 2026-12-02,
[ADR 050](decisions/050-vault-agents-and-their-sub-agents.md) decision 2
amended, [0.3.21-preview.1](releases/0.3.21-preview.1.md)).
- **What changed.** `irori call` runs the vault agent in full access on every
  CLI that has it, here and on an SSH host; its questions still reach the
  person. A full-access Claude Code run as root starts in its default mode and
  irori allows each request, since Claude Code ends on `bypassPermissions` there.
- **State.** Merged in [#421](https://github.com/DeL-TaiseiOzaki/irori/pull/421)
  and published as `v0.3.21-preview.1`; its three assets match `SHA256SUMS.txt`.
- **Check.** With a real CLI, hand a write to a vault on an SSH host (a
  container whose user is root, too): no permission request, and the file is
  written. If a person's own standard-access run in a vault on a host still
  shows no request in the window, that is a separate fault to reproduce.

**A Container's own files in the explorer, 0.3.20** (owner report, 2026-12-01,
[0.3.20-preview.1](releases/0.3.20-preview.1.md)).
- **What changed.** When a vault's own files are Contents, the Contents heading
  has new note and new folder, and the space below its rows takes a right click
  or a drop for the vault's root. The panel's menu leaves out the ontology and
  deleted notes without Knowledge, and the cloud connection without Contents.
- **State.** Merged in [#419](https://github.com/DeL-TaiseiOzaki/irori/pull/419)
  and published as `v0.3.20-preview.1`; its three assets match `SHA256SUMS.txt`.
- **Check.** In a Container, make a folder from the Contents heading and from a
  right click below the last row; both land at the vault's root.

**Skills linked within the Schema, 0.3.19** (owner report, 2026-12-01,
[ADR 079](decisions/079-skills-linked-within-the-schema.md)).
- **What changed.** A skill package reached through a link to a same-named
  package elsewhere in the vault's Schema (`.agents/skills` → `.claude/skills`)
  is listed, run and edited in the Schema settings; other aliases stay refused.
- **State.** Merged in [#417](https://github.com/DeL-TaiseiOzaki/irori/pull/417)
  and published as `v0.3.19-preview.1`; its three assets match `SHA256SUMS.txt`.
- **Check.** Register dev-irori as a Container: no `読み込めないスキル` line
  under the composer, and its skills open in the Schema settings.

**Notes in a Google Drive folder, 0.3.18** (owner report, 2026-11-30,
[#415](https://github.com/DeL-TaiseiOzaki/irori/pull/415)).
- **What changed.** `readSettled` reads a note or viewer file again when its
  read (not its open) fails, as Google Drive for desktop does while syncing.
- **State.** Merged in #415 and published as `v0.3.18-preview.1`; its three
  assets match `SHA256SUMS.txt`.
- **Check.** Open notes in a Google Drive for desktop vault on macOS and
  Windows; the `ENOENT …, read` banner should no longer appear.

**Watch videos in place, 0.3.17** (owner request, 2026-11-30,
[#413](https://github.com/DeL-TaiseiOzaki/irori/pull/413)).
- **What changed.** `.mp4`, `.m4v`, `.webm` and `.mov` open in the file viewer
  (`VideoView`, a blob URL in `<video controls>`); the CSP admits
  `media-src 'self' blob:`.
- **State.** Merged in #413 and published as `v0.3.17-preview.1`; its three
  assets match `SHA256SUMS.txt`.
- **Check.** Play an H.264 MP4 and a MOV on macOS and Windows; only Linux was
  tried by hand.

**Vault, Container and Corpus, 0.3.16** ([ADR 078](decisions/078-vault-container-corpus.md)).
- **What changed.** Schema + Contents is a Container and Schema + Knowledge
  a Corpus. The mark is an octagon with Schema/Knowledge/Contents lamps.
  Schema alone can no longer be chosen.
- **State.** Merged in [#411](https://github.com/DeL-TaiseiOzaki/irori/pull/411)
  and published as `v0.3.16-preview.1`; its three assets match `SHA256SUMS.txt`.
- **Check.** Look at the rail, home and settings with Japanese fonts; the
  lamps sit under marks of 28 px and up.

**Hide the session board, 0.3.15** (owner request, 2026-11-30,
[#409](https://github.com/DeL-TaiseiOzaki/irori/pull/409)).
- **What changed.** A header button on the session board and Ctrl/⌘+Shift+B
  set its `sessions` window item; see UI-DESIGN "Folding the layers".
- **State.** Merged in #409 and published as `v0.3.15-preview.1`; its three
  assets match `SHA256SUMS.txt`.
- **Check.** `session-board-ui-smoke` covers the button, the settings switch
  and the shortcut. Nobody has looked at it in the packaged app yet.

**Show, don't tell, 0.3.14** ([ADR 077](decisions/077-show-dont-tell-ui.md)).
- **What changed.** Explanatory prose, idle labels and hints left the
  window for [BEHAVIOR-NOTES](BEHAVIOR-NOTES.md); Settings show swatches,
  glyphs, a sample note and a window diagram; empty lists show "—".
- **State.** Merged in [#407](https://github.com/DeL-TaiseiOzaki/irori/pull/407)
  and published as `v0.3.14-preview.1`.
- **Check.** Look at the start screen and Settings with Japanese fonts
  present; a first-run start screen now shows "—" where it used to explain.

**Notes without Git, 0.3.13.**
- **What changed.** Without a `git` executable, vault creation and folder
  registration succeed as ordinary folders, and **変更** says Git is not
  installed (`GitMissingError`, `GitStatus.missing`). See [GIT](GIT.md)
  "Without Git installed".
- **State.** Merged in [#402](https://github.com/DeL-TaiseiOzaki/irori/pull/402)
  and published as `v0.3.13-preview.1`.
- **Check.** Run the packaged app on a Windows or macOS machine without Git:
  create a vault, open a folder, then install Git and use **Git を始める**.

**Fold the panels away, 0.3.12** (owner request, 2026-11-29,
[#400](https://github.com/DeL-TaiseiOzaki/irori/pull/400)).
- **What changed.** The vault panel is `collapsible` to 0 px: dragged past its
  minimum, by choosing the vault on show again in the rail, or Ctrl/⌘+Shift+E;
  a fold from the rail or the keyboard is saved with the island layout.
  Ctrl/⌘+Shift+A toggles the agents and Ctrl/⌘+Shift+P the page (opening the
  agents first). See UI-DESIGN "Folding the layers".
- **State.** Merged in #400 and published as `v0.3.12-preview.1`; its three
  assets match `SHA256SUMS.txt`. dev-irori pinned it in its #61.
- **Not covered.** No one has looked at the folds in the packaged app yet;
  only the smokes exercised them.
- **Check.** `dock-ui-smoke` covers each fold and the fold kept over a restart.

**Astryx design system, stage 4c: the website, 0.3.11**
([ADR 076](decisions/076-astryx-design-system.md) "Stage 4c").
- **What changed.** The download site and its documentation take Astryx's
  tokens and Figtree; the site's screenshots are retaken by
  `scripts/website-screens.ts`; Geist is removed; a hidden level no longer
  shows the ontology's boxes.
- **State.** Merged in [#399](https://github.com/DeL-TaiseiOzaki/irori/pull/399)
  and published as `v0.3.11-preview.1`. This ends ADR 076's stages.
- **Retaking screenshots.** After `npm run build`, run
  `tsx scripts/website-screens.ts` under a display. It writes the website's
  screens and og-image, the Japanese documentation's note screen and the
  READMEs' four images. On a machine without system fonts, give fontconfig
  a Japanese font (Noto Sans JP) and one with `↵` (DejaVu Sans), or those
  render as boxes. The website only redeploys with a release or a manual
  `website.yml` run.
- **Check.** Look at the packaged app with Japanese fonts present.

**Astryx design system, stage 4b: the agent column, the boards and the start
screen, 0.3.10** ([ADR 076](decisions/076-astryx-design-system.md) "Stage 4b"):
drawn after Astryx's `Chat` parts, `Token`, `Banner`, `ClickableCard` and
`Badge`. Merged in [#398](https://github.com/DeL-TaiseiOzaki/irori/pull/398)
and published as `v0.3.10-preview.1`.

**Astryx design system, stage 4a: navigation, 0.3.9**
([ADR 076](decisions/076-astryx-design-system.md) "Stage 4a"): tree rows,
tabs, the rail and the status bar are drawn after Astryx's `TreeList`, `Tab`
and `SideNav`. Merged in [#397](https://github.com/DeL-TaiseiOzaki/irori/pull/397)
and published as `v0.3.9-preview.1`.

**Astryx design system, stage 3b: the last of Base UI, 0.3.8**
([ADR 076](decisions/076-astryx-design-system.md) "Stage 3b"): the comment
popover is Astryx's and Base UI is gone; ⌘K keeps its search with Astryx's
parts. Merged in [#396](https://github.com/DeL-TaiseiOzaki/irori/pull/396) and
published as `v0.3.8-preview.1`.

**Astryx design system, stage 3: overlays, 0.3.7**
([ADR 076](decisions/076-astryx-design-system.md) "Stage 3"): menus, context
menus, popovers and dialogs are Astryx's. Merged in
[#395](https://github.com/DeL-TaiseiOzaki/irori/pull/395) and published as
`v0.3.7-preview.1`.

**Astryx design system, stage 2b: the other controls, 0.3.6**
([ADR 076](decisions/076-astryx-design-system.md) "Stage 2b"): checkboxes,
switches, view choices (`Segmented`), keys, counts, spinners and four empty
pages are Astryx's; fields take its input look. Merged in
[#394](https://github.com/DeL-TaiseiOzaki/irori/pull/394) and published as
`v0.3.6-preview.1`.

**Astryx design system, stage 2: buttons, 0.3.4**
([ADR 076](decisions/076-astryx-design-system.md) "Stage 2"): every styled
button is Astryx's `Button` or `IconButton` through `src/app/controls.tsx`;
irori's element defaults sit in an `irori-defaults` layer under Astryx's.
Merged in [#391](https://github.com/DeL-TaiseiOzaki/irori/pull/391) and
published as `v0.3.4-preview.1`.

**Astryx design system, stage 1, 0.3.3**
([ADR 076](decisions/076-astryx-design-system.md)): Astryx's neutral theme
gives every colour role, the type (Figtree, Geist Mono for code), the radii,
the rounded elevated stage and the monochrome focus ring; Hearth stays.
Merged in [#388](https://github.com/DeL-TaiseiOzaki/irori/pull/388) and
published as `v0.3.3-preview.1`.

**The contents folder as a folder in Contents, 0.3.2**
([ADR 071](decisions/071-a-vaults-own-files-in-contents.md) D3, amendment of
2026-11-28): in a vault whose own files are Contents, the contents folder is a
folder row (link icon, muted) among them instead of a separate heading. Merged
in [#389](https://github.com/DeL-TaiseiOzaki/irori/pull/389) and published as
`v0.3.2-preview.1`. Next: in the packaged app, open a Contents-only vault with
a connection and the work folder and check the row, its tooltip and its menu.

**Close a session from the session board, 0.3.1**
([ADR 069](decisions/069-session-board.md), amendment of 2026-11-25): a card's
× stops its run, closes the conversation in every column and takes the card
off; it shows again when opened again or run again. Merged in
[#386](https://github.com/DeL-TaiseiOzaki/irori/pull/386) and published as
`v0.3.1-preview.1`. Next: with a real CLI
agent, close a running card and check the CLI process ends and the history
keeps the conversation.

**Desktop UI redesign, 0.3.0**: calibrated slate-graphite chrome with a
neutral paper stage in all three themes, a 52 px rail with vector icons for
irori mode and Routines, explorer indentation guides, a vault settings button,
and a flat, filterable Settings sheet that `⌘,` / `Ctrl+,` opens and closes
(direction in [UI-DESIGN](UI-DESIGN.md)). Merged in
[#384](https://github.com/DeL-TaiseiOzaki/irori/pull/384) and published as
`v0.3.0-preview.1`. Next: review the packaged app's screens with Japanese
fonts present (CI's screen renders lack CJK fonts, so Japanese copy shows as
boxes there).

**The `irori` command has what the window has, 0.2.99**
([ADR 075](decisions/075-the-irori-command-has-what-the-window-has.md)):
`copy`, `stop`, `connection`, `strays`, `skills`, `install python`, `move`
across vaults, workspace rename/delete/groups, `set --icon-image`,
`hosts --add`. Merged in
[#382](https://github.com/DeL-TaiseiOzaki/irori/pull/382) and published as
`v0.2.99-preview.1`. Next: in the packaged app, have the irori agent run
`irori skills --update` (so its new-vault skill learns `--host`) and a move
across vaults.

**The irori agent makes vaults on SSH hosts, 0.2.99**
([ADR 074](decisions/074-the-irori-agent-makes-vaults-on-ssh-hosts.md)):
`irori add`, `create` and `clone` take `--host`, and `irori hosts` lists the
hosts and a folder's folders there. Published with the entry above in
`v0.2.99-preview.1`. Next: with a real CLI agent and a real SSH
host, ask the irori agent to make several folders there vaults and to create a
new one, and check they join the workspace and are handed from the next
request.

**Connections stay connected, 0.2.98**
([ADR 073](decisions/073-connections-belong-to-the-vault.md)): irori links every
vault's connections as it starts, and closing a tab or window no longer
disconnects them. Merged in
[#380](https://github.com/DeL-TaiseiOzaki/irori/pull/380) and published as
`v0.2.98-preview.1`. Next: check in a packaged app that a GitHub repository stays
接続済み across a restart and after closing its tab.

**Vaults work at once, 0.2.97**: the irori agent is told that different vaults
can work at the same time and to hand independent tasks to them in parallel
(irori already allowed it). Merged in
[#377](https://github.com/DeL-TaiseiOzaki/irori/pull/377) and published as
`v0.2.97-preview.1`. Next: check with a real
CLI agent that a request spanning two vaults runs both hand-offs at once.

**A new vault chooses its layers, 0.2.96**
([ADR 072](decisions/072-a-new-vault-chooses-its-layers.md)): the forms that
make a vault offer its layers and ask for no category; `irori clone`, `create`
and `add` take `--layers`. Merged in
[#376](https://github.com/DeL-TaiseiOzaki/irori/pull/376) and published as
`v0.2.96-preview.1`; UI smokes ran on Linux only. The SSH host's form was not
tried against a real host.

**A vault's own files can be its Contents, 0.2.95**
([ADR 071](decisions/071-a-vaults-own-files-in-contents.md)): a Schema +
Contents vault shows its own files in Contents, editable and in Git; a vault
with both layers may choose the same beside a named knowledge folder
(`rootLayer`, `irori set --own`). Merged in
[#375](https://github.com/DeL-TaiseiOzaki/irori/pull/375) and published as
`v0.2.95-preview.1`; UI smokes ran on Linux only. Next: try a repository of
code as a vault with a real CLI agent. Not covered: search in these files.

**A vault chooses its layers, 0.2.94**
([ADR 070](decisions/070-a-vault-chooses-its-layers.md)): Knowledge and
Contents are each kept or left out per vault (`layers` in `.irori/scope.json`,
the settings' 層, `irori set --layers`). Merged in
[#373](https://github.com/DeL-TaiseiOzaki/irori/pull/373) and published as
`v0.2.94-preview.1`; its UI smoke ran on Linux only.

**The latest 3 runs in a routine's history, 0.2.93**: an opened routine lists
its latest 3 runs; 20 are still kept on the device. Merged in #372 and
published as `v0.2.93-preview.1`; UI smokes ran on Linux only. Not tried on
macOS or Windows.

**The session board at the right, 0.2.92**: the board stands right of the
agents' columns; its panel opens to its left. Published as
`v0.2.92-preview.1`; UI smokes ran on Linux only. Not tried on macOS or Windows.

**Audit hardening, cleanup, and simplification, 0.2.91**: hardened Git/agent
config approval, path/IPC bounds, SSH wire/socket bounds and shutdown checks,
`SchemaHookRunner`, `AgentSetup`, and viewer sanitization; fixed
hollowed-out/broken UI and remote host paths and removed retired Drive migration
leftovers ([ADR 023](decisions/023-retire-drive-sign-in.md) amended);
consolidated `DeviceSettings` schemas, JSONL process streaming, OpenCode config
helpers, and `SerialQueue`/`local-json` usage. Merged in #369 and published as
`v0.2.91-preview.1` (CI `verify` and packages passed; superseded by `0.2.92`).

**Minimal session cards, 0.2.90**: a card is the icon, the request and the CLI;
hovering shows the request, ask, last reply, elapsed time and model. Published
as `v0.2.90-preview.1` after `v0.2.89-preview.1`; UI smokes ran on Linux only.
Next: try the board on the owner's Windows 11 and Mac. Not covered: a
sub-agent's card has no panel (its label and kind only, and only the first line
of what it was asked is kept); the board's width is saved with the dock's layout
but was not checked across a restart; a run read already going shows the time
since its last change, not since it began.

**Sub-sessions indented, 0.2.89**: the session board's hand-off and sub-agent
cards stand under their parent again (a CSS weight fix; see STATUS).

**The session board, 0.2.88** ([ADR 069](decisions/069-session-board.md)). Next:
Published as `v0.2.88-preview.1`; its UI smokes ran on Linux only, here and in CI.
1. Real Claude Code, Codex and Antigravity CLI sub-agents were checked in the
   app on 2026-11-20. OpenCode, Pi's extension and Hermes Agent are recognised
   from their protocol only. Antigravity's sub-agent shows working until its run
   ends, as nothing later names it.
2. Try the board on the owner's Windows 11 and Mac.
3. Not covered: a sub-agent's own steps, moving cards by hand, the board in its
   own window, keeping what was looked at across restarts. A vault on an SSH
   host whose list cannot be read keeps its last cards silently.

**Reading files in irori mode, 0.2.87**
([ADR 068](decisions/068-reading-files-in-irori-mode.md)). Next:
Published as `v0.2.87-preview.1`; its UI smokes passed in CI only, on Linux.
1. Try it on the owner's Windows 11 and Mac: a reply's path and a search hit
   opening in the files view, and **vault で編集**.
2. Not covered: the irori agent's own folder in the files view, find (Ctrl+F)
   and comments there, more than one file at a time.

**A tab's right click, and one workspace in several tabs, 0.2.85**
([ADR 067](decisions/067-tab-menu-and-duplicate-tabs.md)). Tabs are known by a key
of their own in the renderer; what a workspace shares stops only when its last tab
closes, here and in other windows. Run on Linux under Xvfb only. Not covered:
reopening a closed tab, a new tab to the right, pinning or grouping tabs.

**Shared skills are every CLI's own skills, 0.2.84** (see STATUS;
[ADR 066](decisions/066-shared-skills-are-every-clis-own.md)). Every shared
Schema setting now reaches every CLI as the vault's own does. Next:
1. Run a real Codex, OpenCode and Antigravity CLI once each with a shared skill
   and check that it is listed among their skills (`skills/list`, OpenCode's
   skill tool, `/skills` in agy). Only stand-ins have run it; that the
   Antigravity CLI reads `.agents/skills` in an `--add-dir` folder is read from
   its documentation, as its hooks folder was.
2. Not covered, for every CLI alike: a vault on an SSH host gets no shared
   Schema at all (ADR 061). Giving it there means carrying the shared Schema to
   the vault host per run and deciding whether shared hooks may run on the host;
   that is the owner's decision. A CLI's own sub-agents do not see irori's
   words, so shared instructions and rules reach them only when the agent passes
   them on.
3. Hermes Agent still hears skills listed, and the hook events each CLI cannot
   run stay as ADR 058 D5 lists them.

**Keep working while an agent runs, 0.2.81** (see STATUS;
[ADR 020](decisions/020-parallel-conversations.md) D5,
[ADR 042](decisions/042-waiting-folders-and-work-folders.md) D2 and D4). The rule
now: a run keeps what it was given when it started, so only what would move or
rewrite files it works on waits, and only for runs in that vault. New gates
should follow it: `addToVault` for edits and additions, `changeVault` for moves
and removals, `takeCloud` for a linked folder, and `GitService`'s
`canMutate(scopeId, tree)` with `tree` for operations that change files. Still
global and unchanged: `whenIdle` (environment restore, workspace removal) and
`git.busy` holding saves and agent starts in every vault. `comments-ui-smoke.ts`
failed twice inside a full `test:ui` on this change at `select(page, 'A claim')`
after a quote revealed its passage (passed standalone five times, and in a third
full run); if CI shows it, look at the editor re-applying the revealed selection.

**CI's intermittent failures, 0.2.80** (see STATUS). Two were app races (find in a
PDF, the vault host's place) and four were tests reading before a write ended;
all are fixed. A GitHub download timeout (504) on Nov 9 failed packaging twice
and is not a code issue. If `verify` fails again on code the change does not
touch, read the failing smoke's log before re-running: each of these failures
was a race that showed only on a loaded runner.

**A vault on an SSH host has its own agent and terminal, 0.2.79**
([ADR 061](decisions/061-vaults-on-ssh-hosts.md) decision 8, amended;
[SSH-HOSTS](SSH-HOSTS.md)). The owner connected a vault on an SSH host and
found its vault agent column and the terminal dimmed. The column now runs the
vault's agent on the host through the vault host's `AgentService`, with its
conversations kept there (`forwardedAgent`, `RemoteHosts.agent` and `relay`),
and the terminal is `ssh -t` into the vault's folder there (`sshTerminalArgs`).
Run on Linux only, with this machine standing in for the host and the
protocol fixtures as the CLIs. Next:
1. Try it on the owner's Windows 11 against a real host with a real CLI signed
   in there: the column's run, a permission asked there, and the terminal,
   which is `ssh.exe` in a ConPTY and asks for a password in the terminal.
2. Not done: the vault agent's `irori` command on the host (it needs the write
   guards of the editing step), opening a path a reply from the host names
   (shown as text now), and an attached image shown in such a conversation
   after this device's unsent copy is pruned a day later (`AttachmentStore.prune`).
3. Fish and zsh as the host's login shell were not run: the terminal's command
   is a POSIX script in single quotes without backslashes, as the starter's is.

**Workspace tabs move between windows and along the strip, 0.2.74 to 0.2.77**
([ADR 063](decisions/063-tab-out-to-a-new-window.md),
[ADR 064](decisions/064-tab-joins-another-window.md),
[ADR 065](decisions/065-tabs-reordered-by-dragging.md)). A tab dragged out opens in a
new window, or joins the tabs of the window it is let go on; a window's only tab
joins and its window closes; along the strip it is reordered. Run on Linux under
Xvfb only. Next:
1. Try it by hand on Windows and macOS, with the pointer let go outside the
   window, on another window's title bar and on a second screen; Chromium keeps
   the drag's pointer events there, but irori has not been seen doing it on
   those systems.
2. Not covered: a menu or keyboard way to reorder tabs or move them between
   windows.

**Signing in to GitHub from irori, 0.2.73** ([ADR 062](decisions/062-signing-in-to-github-from-irori.md)).
irori runs `gh auth login --web` from the account section, the restore sheet
and the publish sheet, and sets an unset Git author from the account. Still
open:
1. Run it once against github.com on Windows and macOS: the stand-in gh prints
   what gh 2.89 prints (checked against its `internal/authflow/flow.go`), but a
   real device flow, keychain and browser have not been exercised.
2. Left out on purpose (ADR 062 D5): installing gh, signing out,
   SSH, and `gh auth setup-git` (irori's own Git already falls back to gh's
   credentials; an agent's `git push` in a terminal does not).

**The guide follows the app again, 2026-11-15** ([#324](https://github.com/DeL-TaiseiOzaki/irori/pull/324)).
`website/docs` had been written at 0.1.61 and fell about 55 features behind;
it now matches 0.2.70, with a page for vaults on SSH hosts. To keep it from
falling behind again (a suggestion, not an owner decision), update the guide
page, in ja and en, in the pull request that changes what a person sees. A website-only change ships nothing, so
`publish.yml` does not deploy it: dispatch `website.yml` on `main` after the
merge. Still open from this round:
1. Removing an unregistered folder (`CloudService.removeStray`) has no
   permanent-delete fallback when the system trash refuses, as `deleteEntry`
   has had since 0.2.59. On Windows, a vault inside Google Drive for desktop or
   OneDrive may hit this. Not reproduced; the reported case (0.2.69) was the
   button disabled by another vault's run.
2. 0.2.69 and 0.2.70 were run on Linux and through CI's packaged-app smokes,
   not by hand on Windows or macOS.
3. A local `npm run test:website` once hung for 15 minutes with no output; the two
   later runs passed in about 20 seconds. Cause not found.
4. `docs/releases/0.2.7-preview.1.md` says a PDF, Office or image file over
   100 MiB opens in its own application; a reading of `open()` in
   `src/app/main.tsx` suggests it only shows an error. Not checked in the app.

**A vault can live on an SSH host, 0.2.68** ([ADR 061](decisions/061-vaults-on-ssh-hosts.md),
[SSH-HOSTS](SSH-HOSTS.md)). irori's own vault services run on the host as a
*vault host* (`src/remote/`), reached through the system's `ssh`. A workspace
mixes such vaults with this device's, and only the irori agent crosses them:
`irori call` runs the vault's agent on the host, and `irori ls`, `read`,
`search` and `send` read the vault and give it a file. This first step shows
such a vault without changing it. The owner decided: only the irori agent
crosses vaults, a vault registered in two places is refused, and a run goes on
when the connection is cut. Next, in this order:
1. Run it for real: from a Windows and a macOS client, across a real network,
   and with a real CLI signed in on the host. So far only Linux and the
   stand-in CLIs have run it.
2. Conversations with the vault's own agent on the host: done in 0.2.79,
   without its `irori` command and the shared Schema there.
3. Editing: the write operations move beside the reads with their guards
   (`src/host/vault-reads.ts` is where the main process and the vault host
   already share code).
4. Connected folders, and path links in replies for files on a host. (The
   terminal as `ssh -t` is done in 0.2.79.)

0.2.75 lists the hosts of the person's ssh configuration where a host is added
(`src/host/ssh-config.ts`; ADR 061 decision 3, amended), because the owner
expects what VS Code's Remote-SSH gives. Its Windows side
(`%ProgramData%\ssh\ssh_config`, `Include` paths with backslashes) has not been
run.

0.2.78 answers what `ssh` asks in the window, at the owner's request: a
password, a key's passphrase, a verification code and a host's key
(`src/host/ssh-askpass.ts`, the dialog `SshQuestions`; [SSH-HOSTS](SSH-HOSTS.md#what-ssh-asks)).
A connection is now one login. What to know before changing it:
1. The owner uses Windows 11, where the program `ssh` runs is
   `irori-askpass.exe` (`native/askpass/Askpass.cs`, built by
   `scripts/build-host.mjs` with the C# compiler of .NET Framework 4). It must
   stay a program and never become a script: Win32-OpenSSH writes the question
   after it unquoted and Windows runs a script through cmd.exe, so a host's
   words would be commands. `SSH_ASKPASS` is its name alone, found on the
   search path: `ssh.exe` 9.5 did not start it from a folder named in Japanese.
   Windows 10's inbox ssh (8.1) is older than what was tried; `ssh` there has
   no `SSH_ASKPASS_REQUIRE`, and `DISPLAY` is set for it.
2. On Windows this was run by CI's packaged-app smoke only, against a stand-in
   server that asks for a password and a code. A real host with two-step
   sign-in, a key with a passphrase and a jump host were run on Linux, by hand
   on macOS and Windows not at all.
3. irori keeps no password. If the owner asks for one to be remembered, the
   system's keychain is the place, and that is a decision of theirs to make.
4. A vault host from before 0.2.78 is replaced within the login that finds it;
   `$version` is how a newer one is asked without taking its device's place.

**The ontology is the declaration, 0.2.66** ([ADR 060](decisions/060-the-ontology-is-the-declaration.md),
[ONTOLOGY](ONTOLOGY.md)). `.property/property.json` is a knowledge base's
ontology; irori applies it to the pages (`checkOntology`), shows it
(`OntologyPanel`) and keeps no graph of the pages. `ontology/` CSV files and
`.irori/ontology.json` are no longer generated or read. 0.2.67 applies the
declaration where a page is written: the relation picker of
[ADR 015](decisions/015-page-properties.md) stage 2 and stage 3's new page
that starts from a type. Next: the pickers for `link` and `sources` and
**確認済みにする**, which complete stage 2. The template's change that writes
type lists in `to` is irori-templete's own pull request and needs 0.2.66 or
later.

**Publishing a preview, from 0.2.4** ([DISTRIBUTION](DISTRIBUTION.md#how-the-rule-is-held)).
`IRORI_AUTO_PUBLISH=on` is set, so merging a pull request that ships publishes
it by itself through `publish.yml`: release, page with a generated manifest,
drift check. Do not dispatch `release.yml` or `website.yml` by hand for it, and
do not open a manifest pull request. After a merge:
1. Watch the `publish.yml` run of the merge. The `push` run uses the pull
   request's packages when the trees match; otherwise the `workflow_run` run
   publishes after main's CI.
2. Download the three files anonymously and check them against
   `SHA256SUMS.txt`.
3. Record the release in STATUS and HANDOFF.
If a run fails, read its log, fix the cause, and publish by hand:
`release.yml` with a qualifying run id (`dry_run=true` first if unsure), then
`website.yml`. A ship-affecting PR still needs a version above the latest
published preview, and two open ones need distinct versions: renumber the later
one after the first is published. main's `app.yml` runs are no longer cancelled,
so pushing to main during a release is safe.

Published 2026-11-20: **0.2.86** ([#359](https://github.com/DeL-TaiseiOzaki/irori/pull/359),
the Schema checked on real CLIs; knowledge folders' AGENTS.md named to every CLI
and Claude Code's AGENTS.md check read from `init`; ADR 058 revised) as `2a09abe`,
by `publish.yml` alone from the pull request's run `44538178645` (push run
`44646393498`). Merged at 00:30:19 UTC, the release out at 00:32:26, the page
deployed by 00:38:40, and the drift check passed at 00:39:02. Anonymous downloads
of the Windows installer, the Mac image and `irori-0.2.86-full.nupkg` matched
`SHA256SUMS.txt`, and the live page links the 0.2.86 installers. main's own run
(`44646393501`) passed too. Seen on Linux and in CI's packaged-app smokes only;
not tried by hand on macOS or Windows.

Published 2026-11-19: **0.2.85** ([#354](https://github.com/DeL-TaiseiOzaki/irori/pull/354),
a workspace tab's right-click menu and one workspace in several tabs; ADR 067) as
`33997d5`. #357 was merged after the pull request's last run, so the push run
(`44511502953`) found no packaged run for main's tree and left it to main's own
run: `44511502958` passed, and publish run `44513052378` published it. Merged at
11:04:40 UTC, the release out at 11:16:47, the page deployed by 11:22:50, and the
drift check passed at 11:23:12. Anonymous downloads of the Windows installer, the
Mac image and `irori-0.2.85-full.nupkg` matched `SHA256SUMS.txt`, the live page
links the 0.2.85 installers, and the live guide (ja and en) lists the tab menu.
CI passed on the head (run `44509578354`). Seen on Linux under Xvfb and in CI's
packaged-app smokes only; not tried by hand on macOS or Windows.

Published 2026-11-19: **0.2.84** ([#356](https://github.com/DeL-TaiseiOzaki/irori/pull/356),
the shared Schema's skills given to Codex, OpenCode and the Antigravity CLI as
their own skills; ADR 066) as `ae7b88a`, by `publish.yml` alone (push run
`44507574758`). Merged at 10:38:39 UTC, the release out at 10:40:43, the page
deployed by 10:47:07, and the drift check passed at 10:47:32. Anonymous downloads
of the Windows installer, the Mac image and `irori-0.2.84-full.nupkg` matched
`SHA256SUMS.txt`, the live page links the 0.2.84 installers, and the live guide
says the shared skills are each CLI's own and that a vault on an SSH host does not
get the shared Schema yet. CI passed on the head (run `44505552143`). Seen on
Linux through the stand-in CLIs and CI's packaged-app smokes; no real Codex,
OpenCode or Antigravity CLI has run it.

Published 2026-11-19: **0.2.83** ([#353](https://github.com/DeL-TaiseiOzaki/irori/pull/353),
each SSH host's vaults in a box of their own on irori mode's mapping, and the view
renamed from 地図 to マッピング; ADR 061 decision 1 amended) as `00667d6`, by
`publish.yml` alone (push run `44502783090`). Merged at about 10:08 UTC, the release
out at 10:09:41, the page deployed by 10:11:52, and the drift check passed at
10:12:12. Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.83-full.nupkg` matched `SHA256SUMS.txt`, the live page links the 0.2.83
installers, and the live guide says マッピング. CI passed on the head (run
`44462615008`). Seen on Linux under Xvfb and through CI's packaged-app smokes; not
by hand on Windows or macOS, or against a real SSH host.

Published 2026-11-19: **0.2.82** ([#351](https://github.com/DeL-TaiseiOzaki/irori/pull/351),
the agent dock's columns kept per workspace; ADR 021 D2 amended) as `0c994a6`, by
`publish.yml` alone (push run `44442647421`). Merged at 02:12:51 UTC, the release
out at 02:14:31 (1:40), the page deployed by 02:16:46 (3:55), and the drift check
passed at 02:17:12. Anonymous downloads of the Windows installer, the Mac image
and `irori-0.2.82-full.nupkg` matched `SHA256SUMS.txt`, and the live page links
the 0.2.82 installers. CI passed on the head (run `44441044825`). Seen on Linux
under Xvfb and through CI's packaged-app smokes; not by hand on Windows or macOS.

Published 2026-11-19: **0.2.81** ([#349](https://github.com/DeL-TaiseiOzaki/irori/pull/349),
keep working while an agent runs: a run holds only what would move its files, in
its own vault; ADR 020 D5 and ADR 042 D2 and D4 amended) as `8dcee2e`, by
`publish.yml` alone (push run `44438407573`). Merged at 01:38:19 UTC, the release
out at 01:40:33 (2:14), the page deployed by 01:42:38 (4:19), and the drift check
passed at 01:42:53. Anonymous downloads of the Windows installer, the Mac image
and `irori-0.2.81-full.nupkg` matched `SHA256SUMS.txt`, and the live page links
the 0.2.81 installers. CI passed on the head, `comments-ui-smoke.ts` included.
Seen on Linux under Xvfb and through CI's packaged-app smokes; not by hand on
Windows or macOS.

Published 2026-11-18: **0.2.80** ([#344](https://github.com/DeL-TaiseiOzaki/irori/pull/344),
find in a PDF reaches its page, a vault host keeps its place, and the tests that
read before a write ended wait for it) as `10406b8`, by `publish.yml` alone (push
run `44256724659`). Merged at 07:09:46 UTC, the release out at 07:11:24 (1:38),
the page deployed by 07:12:54 (3:08), and the drift check passed at 07:13:09.
Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.80-full.nupkg` matched `SHA256SUMS.txt`, and the live page links the
0.2.80 installers. CI passed on both heads; the branch merged `main` once, as
0.2.79 was published meanwhile. Seen on Linux under Xvfb and through CI's
packaged-app smokes; not by hand on Windows or macOS.

Published 2026-11-17: **0.2.79** ([#345](https://github.com/DeL-TaiseiOzaki/irori/pull/345),
a vault on an SSH host has its own agent and terminal, ADR 061 decision 8
amended) as `6d1d81e`, by `publish.yml` alone (push run `44049135383`, packages
from the pull request's app run `44047685325`). Merged at 08:43:13 UTC, the
release out at 08:45:26 (2:13), the page deployed by 08:51:33 (8:20), and the
run finished with the drift check at 08:52:02. The step that checks what an
installed irori sees took five minutes again, as for 0.2.78. The live page
offered the 0.2.79 installers and the guide's SSH page its new sections. Anonymous
downloads of the Windows installer, the Mac image and
`irori-0.2.79-full.nupkg` matched `SHA256SUMS.txt`. Nothing of it has run on
Windows or macOS beyond CI's packaged-app smokes, and no real host with a real
CLI has run the vault agent's column or the terminal.

Published 2026-11-16: **0.2.78** ([#340](https://github.com/DeL-TaiseiOzaki/irori/pull/340),
what `ssh` asks while it signs in to an SSH host is answered in the window, and
a connection is one login) as `eb8e8ed`, by `publish.yml` alone (push run
`43968753306`, packages from app run `43966425848`). Merged at 22:18:17 UTC, the
release out at 22:20:25 (2:08), the page deployed by 22:26:34 (8:17), and the
run finished with the drift check at 22:27:01. The step that checks what an
installed irori sees took five minutes this time, where it takes a second. Anonymous downloads of the Windows installer, the Mac image
and `irori-0.2.78-full.nupkg` matched `SHA256SUMS.txt`, and the live page links
the 0.2.78 installers. CI failed once on the Windows and macOS packaged-app
smokes (see STATUS) and passed after the fix. On Windows and macOS only CI's
smoke ran it, against a stand-in server; a real host with two-step sign-in was
signed in to on Linux.

Published 2026-11-16: **0.2.77** ([#339](https://github.com/DeL-TaiseiOzaki/irori/pull/339),
workspace tabs reordered by dragging them along the strip, ADR 065) as `6836b1f`,
by `publish.yml` alone (push run `43964312005`). Merged at 21:51:37 UTC, the
release out at 21:53:04 (1:27), the page deployed by 21:54:43 (3:06), and the
drift check passed at 21:55:08. Anonymous downloads of the Windows installer,
the Mac image and `irori-0.2.77-full.nupkg` matched `SHA256SUMS.txt`, and the
live page links the 0.2.77 installers. CI passed on its first run; a local full
`test:ui` once failed in the remote hosts smoke's reconnect step (line 251),
which passed alone twice and in CI. Seen on Linux under Xvfb and through CI's
packaged-app smokes; not by hand on Windows or macOS.

Published 2026-11-16: **0.2.76** ([#337](https://github.com/DeL-TaiseiOzaki/irori/pull/337),
a workspace tab let go on another window's tabs joins them, ADR 064) as
`66fd122`, by `publish.yml` alone (push run `43953151069`). Merged at 20:45:58
UTC, the release out at 20:47:26 (1:28), the page deployed by 20:48:29 (2:31),
and the drift check passed at 20:48:50. Anonymous downloads of the Windows
installer, the Mac image and `irori-0.2.76-full.nupkg` matched
`SHA256SUMS.txt`, and the live page links the 0.2.76 installers. CI passed on
its first run. Seen on Linux under Xvfb and through CI's packaged-app smokes;
not by hand on Windows or macOS.

Published 2026-11-16: **0.2.75** ([#333](https://github.com/DeL-TaiseiOzaki/irori/pull/333),
the hosts of the person's ssh configuration are offered as SSH hosts, and a
stopped Codex no longer ends the turn of the one started in its place) as
`7eea894`, by `publish.yml` alone (push run `43832760271`, packages from app
run `43831403986`). Merged at 08:37:36 UTC, the release out at 08:39:31 (1:55),
the page deployed by 08:40:53 (3:17), and the drift check passed at 08:41:12.
Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.75-full.nupkg` matched `SHA256SUMS.txt`, and the live page links the
0.2.75 installers. CI failed once, on the Codex race this release fixes, and
passed after the fix. Seen on Linux and through CI's packaged-app smokes; not by
hand on Windows or macOS, and not with a real host from a real configuration.

Published 2026-11-16: **0.2.74** ([#331](https://github.com/DeL-TaiseiOzaki/irori/pull/331),
a workspace tab dragged out opens in a window of its own, ADR 063) as
`7473283`, by `publish.yml` alone (push run `43830837704`, packages from app
run `43829554251`). Merged at 08:23:36 UTC, the release out at 08:25:43 (2:07),
the page deployed by 08:27:51 (4:15), and the drift check passed at 08:28:12.
Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.74-full.nupkg` matched `SHA256SUMS.txt`, and the live page links the
0.2.74 installers. The branch merged `main` twice while waiting (0.2.73 and its
record landed first), and CI passed on each head. Seen on Linux under Xvfb and
through CI's packaged-app smokes; not by hand on Windows or macOS.

Published 2026-11-16: **0.2.73** ([#332](https://github.com/DeL-TaiseiOzaki/irori/pull/332),
irori signs the GitHub CLI in from the window and sets the Git author, ADR 062)
as `7b9c84a`, by `publish.yml` alone (push run `43826617176`, packages from app
run `43825139086`). Merged at 07:50:18 UTC, the release out at 07:51:50 (1:32),
the page deployed by 07:53:12 (2:54), and the drift check passed at 07:53:36.
Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.73-full.nupkg` matched `SHA256SUMS.txt`, and the live page links the
0.2.73 installers. CI passed on its first run. Seen on Linux with a stand-in gh
and through CI's packaged-app smokes; not against github.com, and not by hand
on Windows or macOS.

Published 2026-11-16: **0.2.72** ([#329](https://github.com/DeL-TaiseiOzaki/irori/pull/329),
shipped code no longer names irori-templete; irori behaves as in 0.2.71) as
`8f717aa`, by `publish.yml` alone (push run `43779775681`, packages from app run
`43734132905`). Merged at 00:20:20 UTC, the release out at 00:22:23 (2:03), the
page deployed by 00:28:27 (8:07), and the run finished with the drift check at
00:28:51. The release's check of what an installed irori sees took 5:00, against
about a minute for 0.2.71, which is why the page came late. Anonymous downloads
of the Windows installer, the Mac image and `irori-0.2.72-full.nupkg` matched
`SHA256SUMS.txt`; STATUS has the sizes. STATUS recorded it with #330; this
record was added on 2026-11-17.

Published 2026-11-15: **0.2.71** ([#325](https://github.com/DeL-TaiseiOzaki/irori/pull/325),
the Schema section's Rules and Hooks without their explanatory notes) as
`aadb321`, by `publish.yml` alone (push run `43675920837`, packages from app run
`43674971369`). Merged at 04:14:59 UTC, the release out at 04:16:35 (1:36), the
page deployed by 04:18:45 (3:46), and the run finished with the drift check at
04:19:02. Recorded late, on 2026-11-17: anonymous downloads of the Windows
installer, the Mac image and `irori-0.2.71-full.nupkg` then matched
`SHA256SUMS.txt`. The page has since moved on, so that it linked 0.2.71 is known
from the drift check alone. Run on Linux under Xvfb; not tried on Windows or
macOS.

Published 2026-11-15: **0.2.70** ([#326](https://github.com/DeL-TaiseiOzaki/irori/pull/326),
`irori call`'s help and refusal say it hands work on every CLI, and the shared
Schema's description names rules and hooks) as `adcc2e0`, by `publish.yml`
alone (push run `43673700042`, packages from app run `43672988230`). Merged at
03:44:27 UTC, the release out at 03:45:47 (1:20), the page deployed by 03:47:58
(3:31), and the run finished with the drift check at 03:48:14. Anonymous
downloads of the Windows installer, the Mac image and `irori-0.2.70-full.nupkg`
matched `SHA256SUMS.txt`, and the live page links the 0.2.70 installers. CI
passed on its first run.

Published 2026-11-14: **0.2.69** ([#322](https://github.com/DeL-TaiseiOzaki/irori/pull/322),
the connection sheet follows its own vault's runs, so a vault's unregistered
data can be removed while another vault's agent runs) as `fa39ced`, by
`publish.yml` alone (push run `43615087012`, packages from app run
`43614191663`). Merged at 16:20:36 UTC, the release out at 16:22:03 (1:27), the
page deployed by 16:23:02 (2:26), and the run finished with the drift check at
16:23:19. Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.69-full.nupkg` matched `SHA256SUMS.txt`, and the live page links the
0.2.69 installers. CI passed on its first run. Seen on Linux and through CI's
packaged-app smokes on the three platforms; not by hand on Windows or macOS.

Published 2026-11-13: **0.2.68** ([#320](https://github.com/DeL-TaiseiOzaki/irori/pull/320),
a vault can live on an SSH host, ADR 061) as `73028d8`, by `publish.yml` alone
(push run `43413589755`, packages from app run `43412285378`). Merged at
11:00:51 UTC, the release out at 11:02:47 (1:56), the page linking 0.2.68 by
11:04:21 (3:30), and the run finished with the drift check at 11:04:47.
Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.68-full.nupkg` matched `SHA256SUMS.txt`, and the live page links the
0.2.68 installers. See STATUS. Its CI failed twice before it passed, and both
causes were fixed in the change:
- `npm test`, in the new `tests/remote-hosts.test.ts`: a vault host ended once
  idle while a hand-off's report still waited for its device. It now stays
  until the report is collected, for up to a day.
- `scripts/harness-ui-smoke.ts`, where the `/` list showed no command after a
  choice. main's own run of 0.2.67 (`43388248293`) had failed the same way:
  the caret was placed a frame after the choice, and on a slow runner that
  frame fell inside the smoke's next `fill`. `useCommandMenu` now places it at
  once.

Seen on Linux and through CI's packaged-app smokes on the three platforms. Not
by hand on Windows or macOS, where the command irori gives `ssh.exe` has never
run, and not with a real CLI signed in on a host.

Published 2026-11-13: **0.2.67** ([#318](https://github.com/DeL-TaiseiOzaki/irori/pull/318),
a relation picked from the declared names and pages, and a new page that
starts from a type, ADR 015) as `7cd2cdc`, and **0.2.66**
([#316](https://github.com/DeL-TaiseiOzaki/irori/pull/316), the ontology is the
declaration and irori keeps no graph of the pages, ADR 060) as `cb3855c`. Both
by `publish.yml` alone, with the pull requests' packages:
- 0.2.66: push run `43385201693`, packages from app run `43382834347`. Merged
  at 07:21:38 UTC, the release out at 07:23:05 (1:27), the run finished with
  the page and the drift check at 07:25:18 (3:40).
- 0.2.67: push run `43386395208`, packages from app run `43384523816`. Merged
  at 07:31:43 UTC, the release out at 07:33:36 (1:53), the page linking 0.2.67
  by 07:35:48 (4:05), and the run finished with the drift check at 07:36:06.

Anonymous downloads of the Windows installer, the Mac image and the
`-full.nupkg` of each matched its `SHA256SUMS.txt`, and the live page links the
0.2.67 installers and shows the ontology view's screenshot. The template's side
merged the same day as irori-templete #19, after 0.2.66 was out. See STATUS.
Seen on Linux under Xvfb and through CI's packaged-app smokes on the three
platforms; not by hand on Windows or macOS, and not against a vault in real use.
#316's first CI run failed once in `tests/schema-reach.test.ts` (the Codex
hook-trust test, `1 !== 2` at its second start), which that change does not
touch; the next run passed. It is a test to watch.

Published 2026-11-13: **0.2.65** ([#315](https://github.com/DeL-TaiseiOzaki/irori/pull/315),
Ctrl/⌘+F finds words in the file on show in every main-stage view) as
`0395d4f`, by `publish.yml` alone (push run `43382121971`, with the pull
request's packages from app run `43379097307`): merge to release 1:19, to page
3:22, drift in step. Anonymous downloads of the Windows installer, the Mac image
and `irori-0.2.65-full.nupkg` matched `SHA256SUMS.txt`, and the live page linked
the 0.2.65 installers until 0.2.66 replaced them. See STATUS. Not seen on
Windows or macOS before publishing: the find bar was exercised on Linux under
Xvfb only. Written on 2026-11-13 in #317, which stayed open; carried here on
2026-11-17.

Published 2026-11-11: **0.2.64** ([#313](https://github.com/DeL-TaiseiOzaki/irori/pull/313),
a run in full access takes the configuration that runs without asking without
the dialog and names it in its log, ADR 009) as `64e86f2`, by `publish.yml`
alone (push run `42974838132`, with the pull request's packages from app run
`42973426346`): merge to release 1:39, to page 3:17, drift in step. Anonymous
downloads of the Windows installer, the Mac image and `irori-0.2.64-full.nupkg`
matched `SHA256SUMS.txt`, and the live page linked the 0.2.64 installers until
0.2.65 replaced them. See STATUS. Exercised through protocol fixtures only: not
tried with real CLI accounts, on Windows or on macOS.

Published 2026-11-10: **0.2.63** ([#311](https://github.com/DeL-TaiseiOzaki/irori/pull/311),
the window showing the work: one menu for how a conversation runs, the rest in
the settings, ADR 059) as `2eaf30f`, by `publish.yml` alone (push run
`42811969997`, with the pull request's packages from app run `42810240804`):
merge to release 1:47, to page 3:58, drift in step. Anonymous downloads of the
Windows installer, the Mac image and `irori-0.2.63-full.nupkg` matched
`SHA256SUMS.txt`, and the live page linked the 0.2.63 installers until 0.2.64
replaced them. See STATUS. Not seen on Windows or macOS before publishing: the
redrawn agent column and the settings part were inspected on Linux under Xvfb
only.

Published 2026-11-09: **0.2.62** ([#309](https://github.com/DeL-TaiseiOzaki/irori/pull/309),
the spreadsheet viewer's sheet tabs kept along the bottom as in Excel) as
`f2e683a`, by `publish.yml` from main's own run (workflow_run run
`42576849706`, from app run `42572915265`). GitHub release downloads answered
504 now and then that morning:
- The pull request's Windows package failed on two attempts. The push run
  therefore found no qualifying pull request run and left the release to main's
  run.
- main's macOS package failed once. Re-running that job let main's run succeed.

The merge was at 06:25:16 UTC. The release was out at 07:05:00, 39:44 after the
merge, and the page at 07:06:45, 41:29 after it; drift is in step. Anonymous
downloads of the Windows installer, the Mac image and `irori-0.2.62-full.nupkg`
matched `SHA256SUMS.txt`, and the live page linked the 0.2.62 installers until
0.2.63 replaced them. See STATUS.

Published 2026-11-07: **0.2.61** ([#307](https://github.com/DeL-TaiseiOzaki/irori/pull/307),
every Schema setting reaching every CLI, ADR 058) as `abc56b5`, by
`publish.yml` alone (push run `42393983599`): merge to release 2:09, to page
4:18, drift in step. Anonymous downloads of the Windows installer, the Mac image
and `irori-0.2.61-full.nupkg` matched `SHA256SUMS.txt`; the live page linked the
0.2.61 installers until 0.2.62 replaced them. See STATUS.

Published 2026-11-07: **0.2.60** ([#305](https://github.com/DeL-TaiseiOzaki/irori/pull/305),
settings shown one part at a time from framed groups, ADR 057) as `c1c340c`,
by `publish.yml` alone (push run `42381394803`): merge to release 1:51, to page
3:23, drift in step. Anonymous downloads of the Windows installer, the Mac image
and `irori-0.2.60-full.nupkg` matched `SHA256SUMS.txt`; the live page linked the
0.2.60 installers until 0.2.61 replaced them. See STATUS.

Published 2026-11-07: **0.2.59** ([#303](https://github.com/DeL-TaiseiOzaki/irori/pull/303),
deleting in connected folders where the system has no trash, ADR 019 D5
amended) as `6982897`, by `publish.yml` alone (push run `42357544124`): merge
to release 1:20, to page 3:19, drift in step. Anonymous downloads of the
Windows installer, the Mac image and `irori-0.2.59-full.nupkg` matched
`SHA256SUMS.txt`; the live page linked the 0.2.59 installers until 0.2.60
replaced them. See STATUS.

Published 2026-11-06: **0.2.58** ([#301](https://github.com/DeL-TaiseiOzaki/irori/pull/301),
editing a sent message and branching a conversation, ADR 017 D6 and D7) as
`aee8fd1`, by `publish.yml` alone (push run `42194396573`): merge to release
1:32, to page 3:34, drift in step. #301 was brought up to date with 0.2.57 and
kept 0.2.58. Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.58-full.nupkg` matched `SHA256SUMS.txt`; the live page links the
0.2.58 installers. See STATUS.

Published 2026-11-06: **0.2.57** ([#300](https://github.com/DeL-TaiseiOzaki/irori/pull/300),
each conversation keeps its access, and the settings choose where new ones
start, ADR 009) as `af52cd5`, by `publish.yml` alone (push run `42191733476`):
merge to release 1:37, to page 4:54, drift in step. Its first CI run failed in
the threads smoke (an access chosen before the new conversation was on show);
`f2235a2` waits for it and disables the select while a conversation loads.
Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.57-full.nupkg` matched `SHA256SUMS.txt`; the live page linked the
0.2.57 installers until 0.2.58 replaced them. See STATUS.

Published 2026-11-05: **0.2.56** ([#299](https://github.com/DeL-TaiseiOzaki/irori/pull/299),
a queued instruction sent now, ADR 056) as `8b5b2d5`, by `publish.yml` alone
(push run `41951502059`): merge to release 1:28, to page 3:12, drift in step.
Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.56-full.nupkg`, checked on 2026-11-06, matched `SHA256SUMS.txt`.
See STATUS.

Published 2026-11-03: **0.2.55** ([#297](https://github.com/DeL-TaiseiOzaki/irori/pull/297),
each connected folder named with its place on this device as one folder,
ADR 019 decision 8) as `9c1b54c`, by `publish.yml` alone (push run
`41657398146`): merge to release 1:46, to page 3:45, drift in step. Anonymous
downloads of the Windows installer, the Mac image and `irori-0.2.55-full.nupkg`
matched `SHA256SUMS.txt`; the live page links the 0.2.55 installers. #297 was
rebased onto 0.2.54 before merging and keeps its read-only folders. See STATUS.

Published 2026-11-03: **0.2.54** ([#296](https://github.com/DeL-TaiseiOzaki/irori/pull/296),
what the screen says is what agents get: standard access by default,
read-only connections, confirmation before configuration that acts without
asking, host hardening) as `66ef362`. The push run `41654669607` found no pull
request run that packaged the merged tree, so `publish.yml` published after
main's CI (`41654667667`, run `41656306060`): merge to release 11:34, to page
12:58, drift in step. Anonymous downloads of the Windows installer, the Mac
image and `irori-0.2.54-full.nupkg` matched `SHA256SUMS.txt`; the live page
linked the 0.2.54 installers until 0.2.55 replaced them. See STATUS.

Published 2026-11-03: **0.2.53** ([#294](https://github.com/DeL-TaiseiOzaki/irori/pull/294),
irori's own title bar and the settings as a sheet over the blurred window,
ADR 054 and 055) as `b7a25eb`, by `publish.yml` alone (push run
`41597519932`): merge to release 1:20, to page 2:52, drift in step. Anonymous
downloads of the Windows installer, the Mac image and `irori-0.2.53-full.nupkg`
matched `SHA256SUMS.txt`; the live page links the 0.2.53 installers. See STATUS.

Published 2026-11-01: **0.2.52** ([#291](https://github.com/DeL-TaiseiOzaki/irori/pull/291),
each screen given one subject and each colour one meaning, ADR 053) as
`de06c74`, by `publish.yml` alone (push run `41363945565`): merge to release
1:23, to page 2:37, drift in step. Anonymous downloads of the Windows
installer, the Mac image and `irori-0.2.52-full.nupkg` matched
`SHA256SUMS.txt`; the live page links the 0.2.52 installers. See STATUS.

Published 2026-11-01: **0.2.51** ([#290](https://github.com/DeL-TaiseiOzaki/irori/pull/290),
Codex's absolute file links opened through the host instead of the browser
route, and boundary refusals shown as words) as `a20a418`, by `publish.yml`
alone (push run `41362862802`): merge to release 1:17, to page 3:22, drift in
step. Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.51-full.nupkg` matched `SHA256SUMS.txt`; the live page links the
0.2.51 installers. See STATUS.

Published 2026-11-01: **0.2.50** ([#289](https://github.com/DeL-TaiseiOzaki/irori/pull/289),
a vault's GitHub repositories and branches listed from Knowledge) as
`d0b4115`, by `publish.yml` alone (push run `41324345621`): run start to
release 1:15, to page 2:19, drift in step. Downloads of the Windows installer,
the Mac image and `irori-0.2.50-full.nupkg` matched `SHA256SUMS.txt`.

Published 2026-11-01: **0.2.49** ([#287](https://github.com/DeL-TaiseiOzaki/irori/pull/287),
the open-file and conversation tabs restyled as plain underlined tabs) as
`1f0373d`, by `publish.yml` alone (push run `41296101041`): merge to release
2:20, to page 3:24, drift in step. Anonymous downloads of the Windows installer,
the Mac image and `irori-0.2.49-full.nupkg` matched `SHA256SUMS.txt`. Releases
0.2.43 to 0.2.48 are not recorded here. See STATUS.

Published 2026-10-20: **0.2.42** ([#278](https://github.com/DeL-TaiseiOzaki/irori/pull/278),
copy and paste in the explorer, Obsidian-style images, folded properties, Schema
deletion, closing the first agent column alone) as `4a08399`, by `publish.yml`
alone (push run `39429143791`): merge to release 1:24, to page 2:53, drift in
step. Anonymous downloads of the Windows installer, the Mac image and
`irori-0.2.42-full.nupkg` matched `SHA256SUMS.txt`. See STATUS.

Published 2026-10-20: **0.2.41** ([#276](https://github.com/DeL-TaiseiOzaki/irori/pull/276),
footnote marks and wiki links as pieces, so lists and tables holding them are
edited richly) as `716e79b`, by `publish.yml` alone (push run `39388542704`):
release, page and drift in one run. Anonymous downloads of the Windows installer,
the Mac image and `irori-0.2.41-full.nupkg` matched `SHA256SUMS.txt`; the live
page links the 0.2.41 installers. See STATUS.

Published 2026-10-18: **0.2.26** ([#258](https://github.com/DeL-TaiseiOzaki/irori/pull/258),
the shared Schema's settings and the irori agent's files, ADR 048) as `aab0882`,
from main's run (`workflow_run` `39097945691`): merge to release 9:47, to page
10:53. Downloads verified. See STATUS.

Published 2026-10-16: **0.2.24** ([#255](https://github.com/DeL-TaiseiOzaki/irori/pull/255),
GitHub repositories in contents, ADR 046) as `9155142`, by `publish.yml` alone
(push run `38880128620`): merge to release 1:19, to page 2:23. Downloads
verified. See STATUS.

Published 2026-10-16: **0.2.21** ([#249](https://github.com/DeL-TaiseiOzaki/irori/pull/249),
the work folder shows in Contents and reply paths into it open) as `c017608`, by
`publish.yml` alone (push run `38846531830`): merge to release 1:31, to page 3:24.
Downloads verified. See STATUS.

Published 2026-10-15: **0.2.20** ([#242](https://github.com/DeL-TaiseiOzaki/irori/pull/242),
skills with a description past 400 characters load) as `3bf7f38`, by `publish.yml`
alone (push run `38713761817`): merge to release 1:16, to page 3:19. Downloads
verified. See STATUS.

Published 2026-10-15: **0.2.19** ([#245](https://github.com/DeL-TaiseiOzaki/irori/pull/245),
reply paths open where their writer works, and the irori agent's folder per workspace)
as `0f7e242`, by `publish.yml` alone (push run `38712688678`): merge to release 1:19,
to page 3:28. Downloads verified. See STATUS.

Published 2026-10-15: **0.2.18** ([#246](https://github.com/DeL-TaiseiOzaki/irori/pull/246),
routines made from a form and the シークレット sheet) as `c1ae19d`, by the merge's own
`publish.yml` push run `38708411192`: merge to page 3:43. Anonymous downloads of the
Windows installer, the Mac image and `irori-0.2.18-full.nupkg` matched `SHA256SUMS.txt`;
the live page links the 0.2.18 installers. See STATUS.

Published 2026-10-15: **0.2.17** ([#243](https://github.com/DeL-TaiseiOzaki/irori/pull/243),
the saved environment carries the irori agent's routines) as `5cbbe91`, by
`publish.yml` alone (push run `38698886612`): merge to release 2:30. Downloads
verified. #242 (0.2.16) must be renumbered above 0.2.17. See STATUS.

Published 2026-10-14: **0.2.15** ([#240](https://github.com/DeL-TaiseiOzaki/irori/pull/240),
connected folders wait for their drive, and each vault has a work folder) as
`cc03813`, by `publish.yml` alone (push run `38468471480`): merge to release
1:34. Downloads verified. See STATUS.

Published 2026-10-13: **0.2.14** ([#238](https://github.com/DeL-TaiseiOzaki/irori/pull/238),
paths in an agent's reply open the file) as `df40849`, by `publish.yml` alone
(push run `38409559282`): merge to release 1:33. Downloads verified. See STATUS.

Published 2026-10-12: **0.2.6** ([#226](https://github.com/DeL-TaiseiOzaki/irori/pull/226),
a new device starts in English) as `dc4315b`, published by `publish.yml` alone
from the pull request's run: merge to page 2:31. Downloads verified. See STATUS.

Published 2026-10-12: **0.2.5** ([#222](https://github.com/DeL-TaiseiOzaki/irori/pull/222))
as `e76f209`, the first preview `publish.yml` published by itself (run
`38249205721`, after main's CI): merge to page 9:41. The push's own run failed
in `decide`; [#225](https://github.com/DeL-TaiseiOzaki/irori/pull/225) fixes it.
Downloads verified. See STATUS.

Published 2026-10-12: **0.2.4** ([#223](https://github.com/DeL-TaiseiOzaki/irori/pull/223),
faster publishing, with 0.2.2's explorer changes) as `37408d9`, by hand from the
pull request's run: merge to page 4:19. Downloads verified. See STATUS.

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

The [audit](AUDIT-2026-09-30.md) maps the current architecture, reproduced
failures and bounded-history memory measurements; STATUS records the fixes and
verification. Real provider inference and installed-device acceptance remain
unverified. Concurrent website documentation work stays in its own branch.

Current development, 2026-09-30: **0.1.60 is published** as
[v0.1.60-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.60-preview.1)
(#136, #139, #140; release run `36660235725` from main CI `36658865418` at `a6b53a0`). It
carries page comments ([ADR 018](decisions/018-comments.md), 0.1.58), the agent prompts
gathered in `prompts/` (0.1.59) and conversations
([ADR 017](decisions/017-conversation-history.md) stage 1, described in
[CONVERSATIONS](CONVERSATIONS.md)); STATUS has the details. Next for conversations, when the
owner asks: stage 2 (the **会話の保存先** setting and moving conversations, search over titles,
notes and text), then stage 3 (rewind, clone, rebuilt context, native fork per CLI). Still
unverified: real CLIs with the new store (Claude Code's `tool_result` capture in particular)
and an installed app. The old `agent-conversations`/`agent-sessions` files are removed in a
later release.

Current development, 2026-09-30: **0.1.57 is published** as
[v0.1.57-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.57-preview.1)
(#137; release run `36623266425` from main CI `36621924195` at `1c45665`). Routines are
[ADR 016](decisions/016-routines.md) stage 1, described in [ROUTINES](ROUTINES.md); the
view is irori mode → **ルーティン**. Agent steps ran on real Claude Code and Codex
(`npm run test:routines`, at the owner's word); STATUS has the results. Next, when the owner
asks: stage 2 secrets (`safeStorage`, given only to the `run` steps that name them, removed
from recorded output), stage 3 Python through uv (a pinned SHA-256, and
`PYTHONDONTWRITEBYTECODE` so `__pycache__` does not bring the review back), stage 4 the irori
agent's skill for writing a routine. Still unverified: an installed app, real Pi, OpenCode
and Hermes Agent steps, and a routine gathering real mail with the person's own OAuth
client. Page comments (#136, another session) becomes 0.1.58 after a rebase onto this.

Current development, 2026-09-29: **0.1.56 is published** as
[v0.1.56-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.56-preview.1)
(#131; release run `36560142606` from main CI `36559142972` at `71b8da6`). UI copy rule
from the owner: labels and values only, one-sentence errors, the shortest name that still
identifies an action, nothing shown twice. Write new UI text to that rule.

Current development, 2026-09-29: **0.1.55 is published** as
[v0.1.55-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.55-preview.1)
(#129; release run `36544049853` from main CI `36542859364` at `15f7c3d`). Explanatory
text across the app was cut to a minimum at the owner's request: keep new UI copy to a
heading or a few words, and fix the UI rather than add an explanation. The download
website is now English and short (#127, #128).

Current development, 2026-09-29: **0.1.54 is published** as
[v0.1.54-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.54-preview.1)
(#125; release run `36530029192` from main CI `36529091919` at `f46a187`). A knowledge
page's frontmatter now opens as properties above the note, driven by the KB's optional
`.property/property.json`, and saving records the person as the last change
([ADR 015](decisions/015-page-properties.md) stage 1). Next: stage 2 pickers for files,
sources and relations, **確認済みにする**, tag suggestions; stage 3 new page from a type.
Not yet tried with Japanese IME on an installed Windows or Mac build.

Current development, 2026-09-28: **0.1.53 is published** as
[v0.1.53-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.53-preview.1)
(#122; release run `36428007641` from main CI `36426700197` at `d54aae9`). A hibachi
can now start in irori and become a GitHub repository: **hibachi を追加 → 新しく作成**,
**Git を始める** and **GitHub に公開…** ([GIT](GIT.md#making-a-hibachi-here-and-publishing-it)).
Publishing runs the person's GitHub CLI (`gh repo create`, private by default).
Not yet tried with a real `gh` on github.com, nor on macOS or Windows 11.

Current development, 2026-09-28: **0.1.52 is published** as
[v0.1.52-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.52-preview.1)
(#120; release run `36376072906` from main CI `36375356486` at `b002eb2`). Every
Drive connection now mounts with rclone's full cache, 2 GiB / 7 days per mount
([ADR 012](decisions/012-drive-editing.md)), because the owner found opening a
file in `contents` slow. Not yet tried on a real mount. The owner also reported
an error dialog that blocks quitting; its text is still awaited. Only two
dialogs in `stop()` (`src/host/main.ts`) do that: the conversation-history save
and closing the cloud connections, where a failed unmount is retried forever.

Current development, 2026-09-28: **0.1.51 is published** as
[v0.1.51-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.51-preview.1)
(#118). The rail's irori mode button shows irori mode's own mark
(`assets/irori-mode-icon*.png`, made from the owner's artwork; `assets/README.md`
records how) instead of the map glyph. The same PR fixed the CI-only
`harness-ui-smoke.ts` race that had failed main at `d3f46b9`.

Current development, 2026-09-27 (evening): **0.1.50 is published** as
[v0.1.50-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.50-preview.1)
(#114–#116). Owner vocabulary from now on: a brain is a **hibachi**, its AI the
**hibachi agent**; "your AI" is the **irori agent**, and the overview is
**irori mode** (there is deliberately no "hibachi mode"). Code identifiers keep
`brain`/`you`. What shipped:
- hibachi agents and the irori agent run on Claude Code, Codex, OpenCode, Pi or
  Hermes Agent, with a model picked from the installed CLI, full access by
  default, and no run time limit;
- the irori agent hands work to `hibachi-<name>` sub-agents irori writes
  (Claude Code, Codex, OpenCode) or to the `hibachi` command (Pi, Hermes);
- the Schema layer, for a hibachi and for the irori agent, is edited as
  instructions, skills, rules and hooks.
The owner verifies the real CLIs; STATUS lists what is unverified.

Current development, 2026-09-27: **0.1.47 is published** as
[v0.1.47-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.47-preview.1)
(#112). It fixes:
- the stray "Unknown or ambiguous cloud owner" after removing the open workspace;
- clicks on the conflict resolve buttons that were lost during a re-read;
- Windows saves that failed while another program briefly held the file.

The Windows autosave fix is the likely one but unproven; watch `package-smoke`'s
new diagnostics if that check fails again. STATUS has the details.

Current development, 2026-09-26 (night): **0.1.46 is published** as
[v0.1.46-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.46-preview.1)
(#110). Clone, fetch, pull and push against `https://github.com` fall back to the
GitHub CLI's sign-in when Git's own credentials are refused. Git failures show
their redacted output under 詳細. STATUS has the details. The owner's own
private-repository clone from the installed Mac app is the open confirmation.

Current development, 2026-09-26 (evening): **0.1.45 is published** with file
viewers as
[v0.1.45-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.45-preview.1)
(#107). PDF, Word (`.docx`), PowerPoint (`.pptx`), spreadsheets
(`.xlsx/.xlsm/.xls/.ods`) and images open on the stage, view only, instead of in
the external application. STATUS has the design; the libraries and their limits
are in [file viewer libraries](libraries/file-viewers.md).

Current development, 2026-09-26: **the interface switched to v5.** The owner
approved the v5 design canvas on 2026-09-25 and asked for the whole interface to
switch to it, keeping every capability ([ADR 014](decisions/014-ui-v5.md), which
also records the owner's answers). The work went in six stages:

- **Published:** stages 1–4 and the your-AI spike (#97–#101) are merged and
  published together as
  [v0.1.41-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.41-preview.1)
  (release run `36155578107` from main CI `36154273703`, source `a49c1a4`,
  record #102). This covers the rail and brain panel, the brain views, brain
  identity, the Overview with brain AIs side by side, and search across brains.
  0.1.38–0.1.40 were never published on their own.
- **Merged on 2026-09-26** at the owner's word ("全部マージして"):
  - #103 (0.1.42), **your AI** (`docs/YOUR-AI.md`). It also fixes a 0.1.41 bug
    where a permission request could show as ended.
  - #104 (0.1.43), the zoom between levels and the finish against the canvas
    (`scripts/ui-screens.ts` captures the screens). It also shares one backlinks
    scan between the count and the list.
  - #96, the 0.1.37 handoff; its section follows.
- **Published:** [v0.1.44-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.44-preview.1)
  carries all of it, 0.1.42 and 0.1.43 folded in. #105 (0.1.44) re-reads a
  conflict when its resolution is refused; `git-ui-smoke` had failed on CI
  without it. STATUS gives the runs.
- **Later:** Codex for your AI; your AI's work shown in a brain's own AI panel;
  holding only the brains a hand-off reaches; and, with the owner, what your AI
  should typically ask of the brains.

The paragraphs below predate v5.

Current development, 2026-09-25: **0.1.37 is published** as
[v0.1.37-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.37-preview.1);
nothing is open. One session delivered 0.1.31–0.1.37 from the owner's reports
and requests: readable dialogs and choosing an opened Drive folder (#86),
resizable explorer rows (#87), an English/Japanese interface ([ADR 011](decisions/011-interface-language.md), #88),
the Windows WinFsp `realpath` failure (#90), editable Drive folders
([ADR 012](decisions/012-drive-editing.md), #91), rename/move/delete, images,
a save-time Drive version check and upload failure reasons (#92), and Drive
folders belonging to KBs with the separate Drive frame removed
([ADR 013](decisions/013-drive-folders-in-kbs.md), #94). 0.1.33 and 0.1.36 were
published on the way. None of the Drive work has been tried on the owner's
Windows 11 or macOS devices yet; see [HANDOFF-PROMPT](HANDOFF-PROMPT.md) for the
owner's first steps after updating and the next work.

Current development, 2026-09-23 (night): **0.1.30 is published** as
[v0.1.30-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.30-preview.1).
It reads a newer release's own file list when GitHub's release list omits it
(PR #84); releases are now published from a draft. The owner installs 0.1.30
once by hand, and the first real in-app update is 0.1.30 to the next version.

Earlier the same evening, **0.1.29 was published** as
[v0.1.29-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.29-preview.1).
It adds in-app updates with one button (PR #80, [ADR 010](decisions/010-in-app-updates.md),
[UPDATES](UPDATES.md)); PR #81 steadied their Windows smoke and PR #82 pointed the
download page at it. An installed 0.1.28 or earlier has to install 0.1.29 once by
hand; the first real in-app update is 0.1.29 to the next version, on the owner's
Windows 11 and macOS 26 devices. See STATUS for GitHub's stale release listing
right after publication.

Earlier, 2026-09-23: **0.1.28 was published** as
[v0.1.28-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.28-preview.1).
It carries the 0.1.27 access-policy work (PR #75) and the 0.1.28 code-assistance
toggle (PR #76); 0.1.27 was not published on its own. PR #77 added the notes and
download manifest, PR #78 the records, and main was `95fbc12`.
[HANDOFF-PROMPT](HANDOFF-PROMPT.md) carries the current next work.
Read the newest [STATUS](STATUS-HISTORY.md), [ADR 009](decisions/009-agent-access-and-extension-compatibility.md),
[real native acceptance](REAL-AGENT-ACCEPTANCE-2026-09-23.md) and
[VS Code compatibility evidence](research/VSCODE-EXTENSION-COMPATIBILITY-2026-09-23.md).

The owner chose user-selectable write permission, ordinary CLI capabilities,
and VS Code extension compatibility. These are no longer pending product
questions. Native permission selection and device outbox recovery are implemented
on main; Google writable transport and the compatible workbench integration
remain next work. A working VS Code API probe ran on isolated VSCodium; it did
not add an extension host to irori. Model authorization is present for native
acceptance using existing accounts, but it does not authorize account changes
or silently enabling experimental provider features. New feature merges still
need authorization. Earlier contrary delivery/decision statements are historical.

Current delivery, 2026-09-23: PR #73 is merged at `aa0bbfe` and
[v0.1.26-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.26-preview.1)
is published for Windows x64 and Mac arm64. The owner explicitly approved
real native CLI model acceptance on this date. Later work and decisions belong
in the newest STATUS entry; the earlier waiting-for-merge and model-approval
statements below describe their dated checkpoints.

Current continuation, 2026-09-22: main is `9c92f39`, with **0.1.25** published.
The owner's follow-up audit and implementation are on `fix/audit-recovery`,
prepared as **0.1.26**; they need pull-request review and an authorized merge.
Read [the audit and remaining work](AUDIT-2026-09-22.md), current
[STATUS](STATUS-HISTORY.md), and [HANDOFF-PROMPT](HANDOFF-PROMPT.md) before the historical
entries below. Note/reference and authorship preservation, graph regeneration,
Drive recovery, initial clone notes and exact cloud-preparation binding have
been addressed in that branch. Real device/model acceptance and the remainder
of writable cloud delivery remain open. No new installer has been published.

## Historical continuation records

Resume here, 2026-09-21 (evening, after the 0.1.19 delivery): `main` is `60eea4e`
and [v0.1.19-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.19-preview.1)
publishes it for both platforms, with the download page in step. **#61 (0.1.20)
is open** and is the first thing to check: publish it once the owner merges it.
Give the next session [HANDOFF-PROMPT](HANDOFF-PROMPT.md); it is current.

The session built backlinks (#53), their follow-ups (#55), link rewriting on
move (#56), a device-local search index (#57) and the skill reach check,
retirement markers and scopes (#58), most of it through Fable agents in separate
worktrees whose results the lead re-verified on the stacked base. The owner then
settled authorship: **the person's lines, one mark per line**, told to Claude
Code at edit time and to any agent on request, and shared later as Git AI
Standard `h_` entries alone — [ADR 006](decisions/006-person-lines.md), built in
#61; #59 closed. The workspace root became the private repository
`irori-workspace`.

Three things are easy to get wrong next time:

- **Never package from a worktree whose `node_modules` is a symlink.** Forge
  works on the shared tree: it emptied `node_modules/.bin`, rebuilt node-pty for
  Electron and deleted the other platforms' prebuilds and the Agent SDK's
  platform packages. `npm rebuild --ignore-scripts` and `npm pack` of the locked
  versions repaired it. CI's package jobs cover packaging.
- **A backgrounded Fable agent does not survive a session restart**, and after
  one it is reachable by its agent id, not its name. Check its worktree before
  assuming progress.
- **Host-side scans must stay linear in line length.** A lookahead with `.*` or a
  lazy backreference took minutes on a crafted line in the main process; a test
  in `tests/note-links.test.ts` holds crafted lines under a second.

Resume here, 2026-09-21 (after the 0.1.14 delivery): `main` is `ae6b0f9` and
[v0.1.14-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.14-preview.1)
publishes it for both platforms, with the download page in step. Give the next
session [HANDOFF-PROMPT](HANDOFF-PROMPT.md); it is current. The download is a
third smaller than 0.1.12: 215,796,224 bytes on Windows against 319,919,104,
and 182,424,344 on the Mac against 281,574,107.

That session merged four more pull requests. #49 stopped the package carrying
executables irori never runs — the Agent SDK's own ~220 MB Claude Code binary,
which the SDK resolves only when `pathToClaudeCodeExecutable` is unset while
`src/agents/service.ts` always passes the reader's installed `claude`, and
node-pty's prebuilds for other platforms. #50 made notes follow their own links
with Ctrl/Cmd + click. #51 pointed the download page at the new release and #52
records the delivery.

Four things are worth knowing before the next change:

- **The handoff's own premise about links was wrong.** It said `[[wiki link]]`
  resolution; the recommended template writes **relative Markdown links**, since
  a page's identity there is its path (`irori-templete` ADR 002 D3), and that
  repository contains no `[[` at all. #50 implements the relative form. See
  [NOTE-LINKS](NOTE-LINKS.md).
- **An index for search has a Japanese constraint.** `node:sqlite` with FTS5 is
  available in Electron 44 (SQLite 3.53.4), but `unicode61` makes a Japanese
  sentence one token, so a query inside it never matches, and `trigram` returns
  nothing for a query shorter than three characters. Two-character queries are
  ordinary in Japanese, so an index needs trigram plus a `LIKE` path for short
  ones. Measured, not assumed.
- **Every substantial change adds a section at the top of `docs/STATUS.md`**, so
  two branches cut from `main` conflict there whichever order they merge. Stack
  the later one on the earlier (`gh pr edit <n> --base <branch>`) and retarget
  it at `main` when the first merges; GitHub does not retarget by itself here.
- **The hourly drift check reads the live download page.** The scheduled run at
  01:17:04Z failed by 25 seconds because Pages was still deploying the new
  manifest; the dispatched run at 01:18:12Z reported `main` in step. Publish the
  website before the hour, or dispatch `release-sync.yml` after the deployment.

`gh workflow run release.yml` was allowed again, with the owner's explicit
instruction to merge. A `for` loop polling `gh run view` on that release run was
refused by the CLI's own classifier; single `gh run view` calls work.

Resume here, 2026-09-21: `main` is `96d0823` and
[v0.1.12-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.12-preview.1)
publishes it for both platforms, with the download page in step. Give the next
session [HANDOFF-PROMPT](HANDOFF-PROMPT.md); it is current and this paragraph
only adds what a resuming agent would otherwise have to rediscover.

That session merged five pull requests. #43 made agent runs per knowledge base
instead of per application. #44 removed 3.1 MB of unreachable code from the
package, chiefly KaTeX, which `features: { Latex: false }` never removed
because the flag is read after bundling. #45 records which lines an agent wrote,
keyed by the line's text rather than its position — read
[AUTHORSHIP](AUTHORSHIP.md) before extending it, especially for why irori does
not call `git ai checkpoint known_human`. #46 is
[ADR 005](decisions/005-host-and-references.md): irori is not built on orca,
and the four product directions the owner stated are recorded with their honest
current state.

Three things are easy to get wrong next time:

- **Stacked pull requests do not retarget themselves here.** #44 and #45 were
  opened against their parents. GitHub moves a PR to `main` only when its base
  branch is deleted, and these were not, so each had to be retargeted with
  `gh pr edit <n> --base main` before merging — merging as they were would have
  landed them on the parent branch instead of `main`.
- **A gap in published versions is deliberate.** 0.1.10 and 0.1.11 have notes
  but no package. Each PR had to advance the version to pass `release-sync.yml`;
  publishing the intermediate ones would make a reader upgrade twice to reach
  the same code.
- **`release.yml` dispatch worked** in this session with the owner's explicit
  instruction to merge, contrary to an earlier note that it is always refused.

Two decisions are the owner's and are not settled: what "taking in extensions"
is to mean, and whether the graph is drawn from the OKF bundle or the declared
CSV pair. The workspace root outside the three repositories is also under no
version control, which the owner has not yet been asked about.

Resume here, 2026-09-17: `main` and the published preview are to stay in sync.
The owner gave standing authorization for agents to publish a preview after an
authorized merge. That covers the prerelease, the website manifest and Pages
deployment, and the anonymous download check. Signing identities, notarization,
a non-preview release and account changes still need their own authorization.
The latest preview, [v0.1.9-preview.1](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.9-preview.1),
publishes `main` for both platforms. See [CHECKPOINT](CHECKPOINT.md) for the
order used and what the three releases under the checks showed. A branch opened
before the checks existed carries neither a version nor notes: add both while
rebasing it, and correct any verification numbers it states, rather than
discovering it when the pull request fails.

Template and daily notes, 2026-09-17: `irori-templete` `main` is now an OKF 0.2
bundle maintained by agents (its ADR 002); it ships no ontology files and expects
the KB to declare where notes go. irori 0.1.8 adds that declaration,
`.irori/notes.json`, and **今日のノート**; read [DAILY-NOTES](DAILY-NOTES.md)
before touching note creation. The decision left open then — whether the graph
view should read the bundle instead of a declared CSV pair — was taken on
2026-09-22: the pages are the source of truth and irori generates a graph index
the KB carries in Git ([ADR 008](decisions/008-graph-index-module.md),
[ONTOLOGY](ONTOLOGY.md)); a declared pair still wins.

After merging an app-affecting change, advance the package version and publish,
or report the drift explicitly. The update check never offers a newer preview of
the version a reader already runs. `release-sync.yml` enforces the version and
notes on pull requests, and flags `main` when a shipped change stays unpublished
for more than an hour; `scripts/release-policy.ts` decides what ships. Automatic
publication with a generated website manifest is the next step. Until it lands,
publish by hand as [DISTRIBUTION](DISTRIBUTION.md) describes.

Mac download, 2026-09-16: [v0.1.5-preview.3](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.5-preview.3)
was published before anyone had confirmed it starts on a Mac. On 2026-09-17 the
owner reported that it launches; it has only been used lightly, so installed-Mac
acceptance is still open. The first published Mac build was verified, hashed and
deployed, and still could not launch; see [CHECKPOINT](CHECKPOINT.md) for what
that cost and why CI missed it. Intel Mac is out of scope and its mechanism is
removed, not disabled.

Mac delivery, 2026-09-16: the Mac download is enabled. Read
[PACKAGING](PACKAGING.md) before touching `forge.config.cjs`: the Mac bundle must
stay signed, and `osxSign.continueOnError` must stay `false`, or Forge will
happily produce an unsigned package again and the download becomes unopenable
without failing any job. The Mac signature checks in `scripts/package-smoke.ts`
run against the built output and the copy inside the disk image, never the
relocated copy — Node's copy drops the extended attributes codesign writes for
non Mach-O members. Hardened runtime must stay off while the signature is
ad-hoc: its library validation compares Team IDs, an ad-hoc signature has none,
and macOS 26 then refuses to load Electron Framework into the app. It is
disabled through `optionsForFile`, because `@electron/osx-sign` silently
discards a top-level `hardenedRuntime` — check the published CodeDirectory flags
before believing any such setting. The Mac package job runs on `macos-26` to
match the acceptance device; an older runner accepted a build that cannot
start there. Published installer names
are part of the update-check contract in `src/host/updates.ts`; renaming a
release asset silently stops that platform from resolving an update.

Checkpoint, 2026-09-16: the renderer UI arc (PRs #9-#15) is merged and verified
on `main`; see [the UI checkpoint](CHECKPOINT-UI-2026-09-16.md) for the commit
and CI identities, what was fixed along the way, and what was deliberately left
for its own branch. Source only — the published Windows preview is unchanged.

Device preferences, 2026-09-16: theme and pane sizes live in
`device-settings.json` through `deviceSettings`/`saveDeviceSettings`, not in the
renderer. Browser storage is not durable here — the window is a file URL — so do
not reach for `localStorage` for anything that must survive a launch. When a
resizable group gains or loses a pane, update the identifier list passed to
`useDefaultLayout` with it, or the layout is written and read under different
names. The stylesheet follows `data-theme` on the root, which the renderer
resolves; `nativeTheme.themeSource` is set for the operating system and cannot be
relied on to change `prefers-color-scheme`.

Source-control reads, 2026-09-16: the dropped-read defects in `RepositoryPanel`
are fixed (commit diffs have their own generation, the status read depends on
`conflictDirty`, the review refreshes in place, a click during another operation
leaves a notice). Read [UI findings](UI-FINDINGS-2026-09-15.md) before touching
that panel: its guards are refs and derived state, and an early return in an
effect whose condition is not a dependency silently drops the read for good.
`aria-busy` on the review region is load-bearing — `git-ui-smoke` waits on it.
Open items there: a refresh still restarts an in-flight read for the same target,
assistant links stay inert until a validated URL route exists, and the dark
palette still follows the operating system only.

Renderer libraries, 2026-09-15: `feat/ui-library-adoption` follows the UI
foundation with Markdown assistant replies, Japanese Crepe chrome, Base UI toggle
groups and an application error boundary; see
[ADR 004](decisions/004-ui-library-adoption.md) and STATUS. Before proposing another
library, read that ADR's rejected list — TanStack Query, virtualisation, a tree
component, tooltips, toasts, a diff library and electron-updater were each examined
against this codebase. When agent output needs richer display, extend
`AgentMarkdown`'s component overrides rather than relaxing them: the renderer must
not navigate or fetch on untrusted output.

UI foundation, 2026-09-15: the renderer's design tokens, dark palette, icon set,
resizable panes and popup primitives are migrated on `feat/ui-foundation`; see
[ADR 003](decisions/003-ui-foundation.md) and STATUS for the verification. Build,
behaviour tests and all twelve UI suites pass locally. The branch changes no
product behaviour and no published bytes. When continuing, prefer extending the
token roles over adding literal colours, and reach for Base UI before writing a
new popup by hand. The follow-ups this foundation was built for — splitting the
assistant panel into conversation and activity surfaces, showing agent edits as a
reviewable diff in the note, and a ⌘K command palette — are product behaviour
changes and need their own branches.

Workflow update, 2026-09-14: the owner requires every future new feature to start
on a dedicated branch and be submitted through a PR to `main`. Verify and push
the feature branch, open the PR and leave it open unless merging is authorized.
This supersedes older direct-to-main feature commit/push instructions; earlier
checkpoint hashes below remain historical evidence.

Source 0.1.5 daily recovery work is merged into `main` as
`278f5a407e270752057dbe4a10574a9450644934` and published. Read
[RECOVERY-AND-NOTE-TOOLS](RECOVERY-AND-NOTE-TOOLS.md) for private composer/Git
drafts, manual update checks, image feedback, safe note organization and match
navigation. The public installer and website are now the verified 0.1.5 preview;
[its release notes](releases/0.1.5-preview.1.md) and [CHECKPOINT](CHECKPOINT.md)
hold the exact package and delivery evidence. The next device step is the
owner's installation of the 0.1.5 EXE over 0.1.4.

Local combined verification passes: build/typecheck, 127/131 behavior tests
(four explicit environment skips), all twelve UI suites, website build and
fixtures, Linux x64 Forge/relocated packaged smoke and documentation/format
checks. New packaged checks exercise private composer/conflict drafts and
recoverable deleted notes after restart without inference. Preserve the
reconciliation generation/hash guard: delayed file reads must not invent
conflicts after another read/save has updated the editor. Search mapping uses
original-source Markdown AST text positions; hidden URL matches do not map to
unrelated visible text. Native CI results belong to the PR, not a new release.

Windows 0.1.4 public delivery is verified, 2026-09-14. The owner authorized
merging and publishing; both PR #2 (application) and PR #3 (release metadata)
are merged. Pages run 34843640838 deployed website revision `e32ed4e`.
At `2026-09-14T12:31:36.870Z`, a fresh anonymous desktop/mobile browser downloaded
all 318,426,624 installer bytes and matched SHA-256
`ffaa1ba1afc3ee358af1aee55860cca83fc294d69819907d277de6c5424de16b`
against CI/release evidence. Page/HTTP errors were empty; Mac remains disabled.
See [CHECKPOINT](CHECKPOINT.md) for exact identities. Next device check: close the
old application, install the new EXE, verify **0.1.4 Preview**, then paste an image
and continue typing after save/undo. No successful owner-device test is implied.

A post-publication CI rerun (34843622651) exposed a timing assumption in the new
save/undo fixture: adjacent setup and tested edits within ProseMirror's default
500 ms history group can both be undone. The fixture now pauses 600 ms before
the tested edit, preserving immediate save/undo and every assertion. Three
focused UI runs, typecheck and formatting pass. This is a test-only correction;
the published executable and its verified source/bytes are unchanged.

Windows 0.1.4 publication, 2026-09-14: the owner authorized merging PR #2 and
publishing the Windows update. PR #2 is merged as
`e72a62b53950b2ddb3f9132f4e66f341a74f80fc`; its Git tree exactly matches native CI
34841807049's tested PR merge. The
[0.1.4 preview](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.4-preview.1)
is public with the unchanged verified EXE, checksum and Windows package evidence.
The EXE is 318,426,624 bytes with SHA-256
`ffaa1ba1afc3ee358af1aee55860cca83fc294d69819907d277de6c5424de16b`; GitHub's asset
digest matches. The website manifest is updated to 0.1.4, with Mac slots disabled.
Pages deployment and anonymous delivery still need their own completion record.
The previous installed version and installed 0.1.4 acceptance remain unknown;
the owner's approval is publication authorization, not a successful device test.

Daily-workflow branch, 2026-09-14: source version 0.1.4 on
`feat/daily-editing-workflow` implements the repeated installed-app feedback.
See [Daily workflow](DAILY-WORKFLOW.md) for the save/immediate-undo fix, native
clipboard tests, compact assistant, source-control sidebar and version display.
Production build, 85/88 behavior tests (three optional skips), all ten UI suites
and website checks pass locally. The Git UI preserves partial staging and
conflict drafts while allowing note editing beside source control. Linux package
smoke covers trusted OS paste and continuous editing outside the checkout;
native CI is recorded on the feature PR. Do not confuse this source change with
an update to the owner's Windows installation or public download: the published
Windows preview remains 0.1.3, and the reported installed version is unknown.
Leave the feature PR open until merging is authorized; a new installer release
requires verified native CI bytes and the existing publication procedure.

Verified search checkpoint, 2026-09-14: application commit `ac935a9160f5e0a0be3d77a23e71d24073e53fcb` is pushed. [CI 34810865845](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34810865845) succeeds in verification and all Linux x64/Windows x64/Mac arm64 package jobs, including relocated packaged-app smoke. Local build, 85/88 behavior tests (three optional skips), all ten Electron UI suites, formatting and documentation-link checks pass. This following documentation checkpoint records the completed verification; the public Windows installer remains `9b04ed2` / `v0.1.3-preview.1`.

Development continuation, 2026-09-14: [local KB text search](KB-SEARCH.md) is implemented after the source-navigation checkpoint. **KB内を検索** searches saved Knowledge_Base text in one current-workspace KB, displays matching lines and opens the current document through the editor/workspace/agent guards. The host enforces the existing scope boundaries, skips unreadable or oversized files, bounds traversal/read work and marks incomplete results. Query/scope changes and closing discard stale responses. No persistent index, cloud fetching or cross-KB search is included.

Continue D04 writable capability/re-consent/account binding or the remaining D06 portable identity, moves/backlinks/properties, indexed search and exact line navigation. Preserve completed local text search, record navigation/reconnection and conversation recovery. The public Windows installer remains `9b04ed2` / `v0.1.3-preview.1`; source changes do not update it. Shared development configuration now lives in KB_design; contributor guidance was committed separately as `9740f98`.

Local verification for text search: build, **85/88 behavior tests** (three optional native-control skips), all **ten Electron UI suites**, changed-source formatting, local documentation links and diff checks pass. Initial search-field focus was fixed after the first UI attempt; focus entry/restoration and the complete final suite pass. New fixtures exercise the real search IPC/filesystem path and controlled delayed replies without model inference or real Google access. User VM preview/data and the public installer/site were preserved. See STATUS for hosted verification of this continuation.

Verified source checkpoint, 2026-09-14: application commit `54eeee41b6c93d44297e5896613c70b0b271e9b0` is pushed. [CI 34776177942](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34776177942) succeeds in verification and all Linux x64/Windows x64/Mac arm64 package jobs, including relocated startup smoke. Local build, 78/81 behavior tests (three optional skips), all nine Electron UI suites and documentation-link checks pass. This following documentation-only checkpoint updates the continuation prompt; the public Windows installer remains `9b04ed2` / `v0.1.3-preview.1`. No model inference, real Google access or device acceptance was added.

For a new session, use the [copyable continuation prompt](HANDOFF-PROMPT.md). It separates the newer source from the published installer and names the next D04/D06 work. Current entries supersede the historical checkpoints below.

Development continuation after `1afe3bb`, 2026-09-14: [record search and source/artifact navigation](KNOWLEDGE-NAVIGATION.md) are implemented. Missing sources can be explicitly rebound to matching files in the same scope, retaining IDs across repeated moves and restart. Location inspection distinguishes changed/missing/unavailable files; artifact and exact-version reverse links navigate to runs; current files open through existing editor/workspace guards. Copies, occupied/unknown/duplicate IDs, changed destinations, invalid paths and cross-KB aliases fail without changing historical records or file bytes. This is device-local metadata search/reconnection, not portable shared identity or full-text KB search.

Next independent work remains D04 writable capability/re-consent/exact account binding and D06 portable identity/provenance, full-text search, file moves/backlinks/properties and real artifact acceptance. Do not reimplement the completed record-navigation UI or conversation recovery. No device failure, Google consent or new model-testing permission was supplied; no installer/site publication or preview/data reset is included.

Local validation for this continuation: production build, 78/81 behavior tests (three optional native-control skips), all nine Electron UI suites and changed-document local links pass. The UI checks include binary artifact navigation, rejected out-of-workspace navigation, successful navigation after explicit membership, wrong-version rejection and retained history after reconnection/restart. Fixtures do not establish real generated-artifact or native account/device acceptance. The inherited provider cancellation test now waits for fixture prompt receipt before stopping the turn; early startup cancellation remains valid app behavior.

Verified continuation checkpoint, 2026-09-14: application commit `9d79182e33eab11d1fcdff96d9d3961cf61ef3ee` is pushed. [CI 34773932413](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34773932413) passes verification and Linux x64, Windows x64 and Mac arm64 packaging, including packaged queue recovery after restart. Local build, 75/78 behavior tests (three optional skips), all eight Electron suites and relocated Linux package smoke also pass. The public Windows installer remains 0.1.3 from `9b04ed2`; no new release or Pages deployment was performed. Resume independent D04/D06 work from this source, keeping the pending device/account/model acceptance gates. The parent workspace routing now includes irori; neither reference repository was edited, and the existing VM preview/data were preserved.

Development continuation, 2026-09-14: implemented [device-local conversation recovery](CONVERSATIONS.md) after checkpoint `2c9396a`. Recent display history and accepted pending instructions now persist by exact checkout/KB/CLI. Restored queues wait for explicit resumption; interrupted runs are not replayed, restored requests have no live controls, and current hosts use Electron's single-instance lock per device profile. Existing native session handles and the published 0.1.3 installer are unchanged. Follow-up verification is recorded in STATUS; source changes and CI artifacts do not constitute a newly published installer.

Final delivery checkpoint, 2026-09-14 JST: [Pages run 34764740194](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34764740194) successfully deployed website commit `44bcd2bc8cf682cca257cee54a9dbe837cb4b601` to [the download site](https://del-taiseiozaki.github.io/irori/). At `2026-09-13T15:10:49.647Z`, a fresh anonymous desktop/mobile browser downloaded all **318,416,896 bytes** of the Windows 0.1.3 installer and matched SHA-256 `c6099224db0b6137824088e19e43976d573d823af150ead5350be7b6312f442d` with the native CI/release evidence. No page/HTTP errors occurred; both Mac downloads remained disabled. Application source is `9b04ed2`; implementation/follow-up commits and the publication commit are pushed. This final documentation-only commit records the completed delivery.

No Windows device/Google/IME/upgrade result was supplied, and no real model test was authorized or executed. Read-only Google access, complete-release gates, untouched neighboring repositories and preserved `.local/vm-preview/{samples,device}` data remain explicit boundaries. Continue from current main using [implementation details and remaining work](EDITING-AND-RECORDS.md), rather than repeating OAuth setup or the completed editor/Git/queue work.

Published update, 2026-09-14 JST: [Windows preview 0.1.3](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.3-preview.1) contains application commit `9b04ed263b88b4754d03c7b79ab78816f0d73b06`. [Native CI 34764163901](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/34764163901) passes verification and Linux x64, Windows x64 and Mac arm64 packages, including continuous editor save/image rendering and the existing configured OAuth handoff/cancellation. The unchanged CI EXE is **318,416,896 bytes (303.7 MiB)**, SHA-256 `c6099224db0b6137824088e19e43976d573d823af150ead5350be7b6312f442d`; GitHub's uploaded-asset digest matches. The website manifest now selects 0.1.3 and both Mac slots remain disabled. Pages deployment and anonymous delivery are recorded in the following checkpoint update.

Continuation after `d1b828c`: source version `0.1.3` addresses image paste, continuous document editing, bulk Git staging and queued conversations. It adds device-local source/run/artifact records and durable cloud-send preparation with an rclone delivery-engine test; Google remains read-only. See [implementation and limits](EDITING-AND-RECORDS.md). No new device result or real model permission was supplied. Native preview publication is recorded separately below when verified.

Checkpoint requested by the owner after delivery of Windows preview `0.1.2`, 2026-09-13. The owner's "OK" acknowledged delivery and requested this handoff; no successful Google login, mounted-folder access or new Windows device result was reported. This checkpoint changes documentation only. At its start, `main` was clean at `dc53e52`; the subsequent documentation commit contains this file.

## Immediate continuation after 0.1.3

Read [continuous editing and retained records](EDITING-AND-RECORDS.md) before extending the editor, conversation queue, D04 or D06. The implementation is already committed and packaged; do not restart those features. Collect explicit Windows 0.1.2/0.1.3 Google/WinFsp/read/reconnect and new editor/IME/upgrade evidence. None has been reported during this continuation. Next independent work is writable capability/re-consent and account binding for actual cloud delivery, portable knowledge identity/provenance, move/rebind/search UI and broader conversation history management. Keep the full release gates and original model-execution restrictions. The first 0.1.3 CI run at `31dcb46` was intentionally cancelled after a visual check found literal HTML empty lines; the successful final run targets `9b04ed2`. The website screenshot uses disposable examples and submits no model prompt.

## Start here

Continue development in `/workspace/KB_design/irori`, an independent Git repository on `main`, remote `https://github.com/DeL-TaiseiOzaki/irori.git`. Inspect `git status` and the relevant recent commits before making changes; check remote release/CI state when the task concerns delivery. Preserve any work added after this checkpoint. irori-extention provides irori capabilities in VS Code, and `irori-templete` is the recommended main-KB repository template under development. Each has an independent history; change a sibling only when the current task includes it.

Follow [AGENTS](../AGENTS.md) and use [STATUS](STATUS-HISTORY.md) to locate the current work. Load [DEVELOPMENT](DEVELOPMENT.md) for setup, the [host decision](decisions/001-initial-host.md) for architecture changes, [confirmed product decisions](decisions/002-release-and-workspace.md) for product constraints, and [CHECKPOINT](CHECKPOINT.md) / [RELEASE-PLAN](RELEASE-PLAN.md) for delivery. The current sections and actual code supersede historical milestone statements. Open only the topic needed from [DISTRIBUTOR-GOOGLE](DISTRIBUTOR-GOOGLE.md), [CLOUD-SETUP](CLOUD-SETUP.md), [TERMINAL](TERMINAL.md), [PACKAGING](PACKAGING.md), [ACCEPTANCE](ACCEPTANCE.md), [WORKSPACE-DRIVE](WORKSPACE-DRIVE.md) and [ONTOLOGY](ONTOLOGY.md). The [initial workspace specifications](../../docs/irori/) are historical; their old Q01/Q02 proposals are superseded by ADR 002.

Respond in Japanese. Write code, identifiers, technical documents and commit messages in English. The user prioritizes simple code and established libraries, expects implementation and verification, and has authorized feature-branch commit/push and PR creation. Every new feature must follow the branch/PR workflow above. Complete independent work while waiting for device/account input. Read [the completed reuse assessment](REUSE-COMPLETION-2026-09-13.md) before proposing another broad library migration; Git collaboration and native adapters already exist.

## Public delivery and exact identities

| Item               | Verified value                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| Download site      | https://del-taiseiozaki.github.io/irori/                                                               |
| Release            | `v0.1.12-preview.1`, unsigned Windows x64 and Apple silicon Mac prerelease                             |
| Application commit | `08900b05ee5ff5dcc82fd211e25e40e065ca8d04`                                                             |
| Native CI          | [35544793813](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/35544793813), all jobs successful  |
| Release run        | [35545248675](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/35545248675), successful           |
| Website commit     | `96d082352f94cea6fc4be3cb0c0756be8179bded` (#47)                                                       |
| Pages deployment   | [35545797228](https://github.com/DeL-TaiseiOzaki/irori/actions/runs/35545797228), successful           |
| Windows installer  | `irori-0.1.12-windows-x64-Setup.exe`, 319,919,104 bytes (305.1 MiB)                                    |
| Windows SHA-256    | `b516f7ecac2dc1e54b97a06e627dca3e97a3db8b24a0dd84832c3e1c4a143fd1`                                     |
| Mac disk image     | `irori-0.1.12-macos-arm64.dmg`, 281,574,107 bytes (268.5 MiB)                                          |
| Mac SHA-256        | `ca86e0956dadaae621503fad51b659d9a3f018ee3f7a2f274e3528e389276259`                                     |

On 2026-09-21 both installers were fetched without credentials straight from the
release URLs; both returned HTTP 200 with the byte counts and SHA-256 above,
matching `SHA256SUMS.txt` and GitHub's own asset digests. The deployed site's
bundle names both installers and the tag. Continue from current `main`; the
release commit identifies the binary, not the latest documentation. Earlier
identities are in [CHECKPOINT](CHECKPOINT.md) and the release notes.

Versions `0.1.0` and `0.1.1` have no compiled Google client configuration and cannot acquire the new settings automatically. The owner previously demonstrated that 0.1.0 reached the Windows workspace/cloud dialog after a SmartScreen unknown-publisher prompt. That is historical startup evidence, not 0.1.2 installation/upgrade/IME or Google acceptance. Signing remains open.

## Decisions to preserve

- Source license: MIT; dependency/provider terms remain separate. Devices available to the owner: Windows 11 / Ryzen 9 / x64 and MacBook M5 Pro / arm64. Exact macOS/minimum supported OS versions still need recording. Linux is an engineering test platform.
- Q01: CSV basic editing and note links, readable graphs with hierarchy/subgraph filtering. Native CLI agents build the ontology with people; irori visualizes it. Preserve unknown columns and IDs.
- Q02: one workspace joins multiple arbitrarily named GitHub KB repositories and multiple selected Drive folders, with multiple accounts. Drive ownership is independent of GitHub/KB membership; category selection is optional. Existing legacy KB attachments remain intact.
- The terminal uses xterm.js/FitAddon, node-pty, default-shell/which and tree-kill. It discovers installed shells and starts one in the selected KB. It is a native shell with the user's ordinary permissions, not a KB sandbox. Preserve typed HostAPI boundaries, session lifecycle, backpressure and child cleanup.
- rclone 1.75.1 is bundled from an official release with pinned archive hashes and its license. Packaged startup uses the bundled binary outside ASAR. Windows additionally requires WinFsp for mounting. Source checkout setup differs from installer setup.

## Google state: configured, real consent still pending

The owner completed the Google application registration and saved these repository Actions secrets:

- `IRORI_GOOGLE_CLIENT_ID`
- `IRORI_GOOGLE_CLIENT_SECRET`

Their names/update timestamps were verified; their values were not retrieved or printed. The workflow passes them to `IRORI_BUILD_GOOGLE_CLIENT_ID` / `IRORI_BUILD_GOOGLE_CLIENT_SECRET` during packaging. Build-time validation and all three native package jobs pass. The published Windows evidence records `oauthConfigured: true`. Do not ask the owner to repeat initial registration or paste values into chat. Use existing CI secrets for subsequent authorized builds. Ordinary users only use account selection and browser consent.

The owner reported declaring all Drive permissions to allow future writing. `src/cloud/accounts.ts` still requests only `drive.readonly`; mounts are also read-only. Broader console declarations neither expand the actual request nor implement uploads. D04 still requires durable staging, observed remote completion, recovery and the corresponding scope/re-consent work. No Google project/audience/test-user settings or real account access were independently accepted during this session.

`scripts/package-smoke.ts` starts account onboarding through the packaged HostAPI and actual bundled rclone, intercepts system-browser opening, checks only the local redirect to Google's authorization endpoint, validates the read-only scope and cancels. Evidence records booleans, not OAuth URLs, client values or tokens. This is not Google's validation of the client, a completed login, consent, refresh, shared-drive access or a mounted folder. Local package verification used synthetic client settings; CI used the owner's registered secrets.

Windows trial flow: close the old app, install 0.1.2, install/recheck WinFsp if prompted, then use **Google Drive → 接続** in the workspace sidebar (or header **クラウド接続**), name/add an account, complete consent, choose/register a folder and try reading it. Per-KB contents controls manage legacy connections. If the Google project is in testing, use its registered test users; testing-mode authorization expiry is described in DISTRIBUTOR-GOOGLE and the release notes.

## Next priorities

1. D03/D05: obtain the owner's exact 0.1.2 device result and fix any reproduced account, shell or mount issue. Verify real consent, WinFsp mounting, folder reads, restart/reconnect, a second account/shared drive, denial and expired credentials. Distinguish client setup from consent and filesystem readiness. Account/device input may be requested while independent engineering continues.
2. D04: implement recoverable cloud writes using established rclone capabilities where suitable. Preserve unsent bytes across restart/network failure and distinguish pending, uploading, confirmed and failed states. A scope/`readOnly` flag change alone is insufficient.
3. D06: stable note/artifact/run identities, explicit multiple-source selection, retained source versions/snapshots and provenance/reverse links; then search, rename/backlinks/properties. CSV/graph presentation and Git collaboration are already implemented. This work can proceed while device acceptance is pending.
4. D07–D10: native IME/editor/data safety and performance, provisional Electron/host assessment, credential protection, dependency/provider distribution review, signing/notarization, upgrade/rollback, supported-OS evidence and complete new-user acceptance. Full-release requirements remain intact.

D01's Q01/Q02/license/device choices and D02's native packaging foundation are implemented. The distributor client has also been supplied. Avoid restarting those setup/research tasks because an older milestone lists them as missing.

## Validation and implementation cautions

The published 0.1.3 application passed build, 69 of 72 behavior tests (three optional provider controls skipped), eight Electron UI suites and all three native package jobs. Subsequent source verification is recorded in STATUS. Website build and real/mixed/available/unavailable browser checks passed. These checks used no model inference. Documentation-only checkpointing does not rerun or extend that runtime evidence.

Node requirement is `^24.15.0 || >=26.0.0`; this workspace has Node 24.21.0 in `node_modules/.bin`, while the system Node may be 20. For code changes, use the appropriate existing scripts under a supported Node runtime:

```sh
cd /workspace/KB_design/irori
export PATH="$PWD/node_modules/.bin:$PATH"
npm run build
IRORI_TEST_RCLONE_PATH="$PWD/.local/rclone/linux-x64/rclone" npm test
# Renderer changes:
xvfb-run -a npm run test:ui
# Website changes:
npm run build:website
xvfb-run -a npm run test:website
```

The rclone path is an ignored local tool; use `npm run setup:cloud` if it is missing. Without the rclone opt-in, additional tests skip. `npm run make` / `npm run test:package` and `.github/workflows/app.yml` verify packages. Configured package checks require `IRORI_EXPECT_PACKAGED_OAUTH=1`; the workflow sets it from secret presence. Source-only changes do not update public installers.

Preserve Windows `rebuildConfig.ignoreModules: ['node-pty']` for the pinned version: official Node-API prebuilds avoid a broken MSVC rediscovery on the Windows runner. Keep native helpers and rclone unpacked outside ASAR. The host bundle externalizes runtime dependencies; copied packages must include dynamic SDK imports and be tested outside the checkout. default-shell's named export avoids CJS/ESM double-wrapping.

Use disposable KBs for mutation tests. Keep filesystem/process work behind the typed, validated HostAPI and trusted main-frame boundary. The native terminal's own commands run with user permissions; document content receives no raw IPC/Node/shell API.

## Authorization and local state

The owner authorized development, verification, feature-branch commit/push and PR creation, and separately requested the Windows testing download channel and the terminal/Google follow-ups. Every new feature now requires a dedicated branch and PR; previous commit/push authorization does not permit direct feature changes on `main` or imply merge authorization. Preserve authorization for necessary tested work without re-asking. The narrow unsigned Windows preview is not approval for a complete general release, a Mac release, unrelated external account changes, or paid native model execution. Follow AGENTS for real provider tests; do not run `test:agents` or real-model UI tests without the required authorization, or bypass provider authentication/permissions.

The old VM preview may still be running older code. `.local/vm-preview/samples` and `.local/vm-preview/device` contain untracked user data: preserve them and do not reset/delete them. This checkpoint did not restart that preview. `.local/publication/`, `.local/rclone/`, `.local/downloads/`, `out/` and `test-results/` hold ignored tools/test artifacts, including a synthetic-client local package; publish only the verified CI artifact for the exact intended commit. The anonymous download checker is `.local/publication/check-site.mjs`, not a tracked production dependency.

Desktop CI creates temporary engineering artifacts; it does not publish releases or Pages. Since 0.2.4, `publish.yml` publishes a merged preview and its website by itself; see the top of this file and DISTRIBUTION. A new published installer requires a distinct version, verified native bytes, notes/checksums, the matching manifest, and anonymous delivery verification. Keep live Google client values, account tokens, authorization URLs, user notes and transcripts out of tracked evidence.
