# 113 — The home, irori mode and a vault's screen are built around sessions

Date: 2026-12-29, with decisions 11 and 12 added on 2026-12-30. Status: the
owner's three wireframes, answers in interviews of 2026-12-28 and 29, and what
they said on seeing the prototype. **Everything but decision 7 is built**, as "irori
mode as built", "A vault's screen as built" and "The home as built" say. Decision 7,
irori's own proposals, is a draft. What is listed under "Assumed, to confirm" is still
to be confirmed.
Revises [ADR 037](037-workspace-tabs.md) decision 2 and
[ADR 107](107-settings-apply-and-adding-asks-less.md) decisions 6 to 8 (the
start screen), [ADR 034](034-irori-mode-threads.md) D1 and
[ADR 068](068-reading-files-in-irori-mode.md) (irori mode's layouts),
[ADR 069](069-session-board.md) (the session board) and
[ADR 102](102-columns-in-any-order.md) (a vault's columns). Its units are
[ADR 112](112-a-task-holds-sessions-and-one-sandbox.md).

A picture to click through is in
[`docs/prototypes/session-centric/`](../prototypes/session-centric/index.html):
one file, made-up data, no agent. It is a picture, not irori's code: its frame
copies the sizes, colours and wording of irori 0.3.102 and adds the new parts.
**仮** at its bottom right shows marks for the assumptions listed below.

## Context

On 2026-12-28 the owner asked to rethink what irori mode is and what irori's UX
should be. Their premise: work with CLI agents now proceeds session by session,
with the right second brain attached to a session, a personal-agent-like
dialogue beside it, and tasks that hold a session or a group of them. This is
not about setting irori apart: it is where conversation with agents is going,
and irori is to take it in. irori's screens are centred on the vault and its
page, with the agents beside them
([ADR 021](021-optional-hibachi-agent-and-agent-dock.md)).

The owner drew three screens and said what each is:

1. **The home**: a new session, the row of vaults, the list of existing
   sessions, archive and trash. No vault rail.
2. **irori mode**: the vault list; a column of sessions that need the person,
   suggested tasks and running tasks; the dialogue surface.
3. **The screen of one vault, container or corpus**, reached by pressing its
   icon: the vault list, irori's usual explorer, the session, and the Sandbox to
   its right.

Workspaces stay as they are. A session has one vault or several; several is
what irori mode was.

What irori does now (0.3.102):

- It starts on the start screen, which chooses or makes a workspace and adds
  vaults (`src/app/Startup.tsx`; ADR 037, ADR 080, ADR 107). It lists no
  conversations.
- irori mode has four layouts, マッピング, 並列, ファイル and Web
  (`overviewViews`; ADR 034, 068,
  [100](100-web-pages-beside-the-agents.md)), with the irori agent's columns and
  the session board beside them.
- A vault's lane is columns in an order the person chooses: files, page, web,
  agent columns, the board (ADR 089, ADR 102). A file
  beside a conversation is the page column.
- The board (ADR 069) lists a workspace's conversations by state. Nothing
  proposes work, and nothing is above a conversation.
- A conversation can be renamed, pinned and archived. Deleting one is immediate
  and there is no trash.

## Decisions

1. **Work is organized around sessions**, not around the vault as today. The
   three screens below are where a session is started, watched and continued.
   Workspaces and their tabs stay.
2. **The home takes the place of the start screen.** It holds a box for a new
   session, the row of vaults, the list of existing sessions, and archive and
   trash.
3. **The row of vaults is grouped by workspace.** One vault or several of one
   workspace are chosen for a new session. The session belongs to that workspace
   and opens in its tab: with one vault on that vault's screen, with several in
   irori mode's dialogue surface, where the place of its Sandbox is chosen
   before the first send (ADR 112 decision 5).
4. **The list of existing sessions covers every workspace and is grouped by
   task.** A task is a row that opens to its sessions. A session without a task
   is a row of its own. The newest comes first, and what needs the person is
   marked.
5. **A session or a task dragged onto the archive box is archived.**
6. **irori mode is a column and one dialogue.** The column holds, from the top,
   the sessions that need the person (the largest part), suggested tasks, and
   running tasks. The dialogue surface shows one session at a time, as it does
   today ([ADR 106](106-what-waits-failed-and-was-reviewed.md) decision 4).
7. **irori proposes tasks and reminds, from what several sessions hold.** This
   is "very important" to the owner. It runs at set times as a rule, and when it
   proposes is a setting. A proposal's card offers both: open a draft of a new
   session, with its vaults and request filled in, for the person to send; or
   run it at once.
8. **Of irori mode's layouts, only ファイル is needed.** マッピング and 並列 go;
   the owner has never used either.
9. **A vault's screen is the explorer, the session and a right frame.** The
   session is the wide part. The right frame holds the Sandbox of the session's
   task. A file opened from the explorer is shown there as the main thing, and
   the Sandbox moves down.
10. **The Sandbox's frame** shows its files; for each, the destination the agent
    named and a mark once it was taken out; the days left, with a way to extend;
    moving a file into Contents or Knowledge by hand; and a button that closes
    the task.
11. **The details keep the feel of today's irori.** This is a large change of
    screens, and the owner's condition on it is that the feel is not lost: the
    title bar and its workspace tabs, the rail, the explorer, the conversation
    column and its composer, the session cards and the settings stay as they
    are drawn today, and the new parts are made in the same manner.
12. **The screens do not explain themselves.** No sentence says what a part is
    for or what a gesture does: the home has no line telling the person to
    choose a vault, and the archive and the trash carry their name only. An
    empty Sandbox says that it has no folder or files, and no more. A vault's
    kind and label are seen in the vault's settings, not written on its screen.
    The owner named these as examples of a rule, "見せない美学".

## Assumed, to confirm

The owner has not confirmed these. The prototype shows the numbered ones.

- (1) The trash is a second place to drop onto. A conversation there can be
  brought back for 30 days and is then removed. A task there takes its Sandbox
  with it. The log and results already taken out stay. The owner answered about
  the gesture only.
- (2) In irori mode a file is read in a right frame like a vault's, closed
  until **ファイル** in the header is pressed. Its lower part switches between
  the workspace's files, each vault as a folder, and the session's Sandbox; an
  opened file is the main thing above it.
- (5) A session with one vault is that vault's agent; a session with several is
  the irori agent with those vaults handed to it, not every vault of the
  workspace as today. The vault agent is off by default now (ADR 021), which
  makes the panel beside a note an irori agent centred on that vault; whether
  that default changes is open.
- (6) Proposals are refreshed once a day at 9:00 while irori is open, at the
  next start when it was closed then, and by a button. Each refresh uses the
  allowance of the irori agent's CLI. Nothing runs while irori is closed, as
  now; [ADR 016](016-routines.md)'s "Later: running at set times" sketched the
  same rule for routines, which the owner deferred on 2026-09-30.
- (9) The phone stays by workspace
  ([ADR 110](110-the-phone-works-by-workspace.md)) until these screens exist on
  the computer. The home comes to it after.
- (14) A session that needs the person opens in irori mode's dialogue surface
  whichever vaults it has. It is also in the history of its vault's screen;
  no button moves it there.
- (16) The Web layout was not asked about and stays.
- (17) The board's 完了 lane, a run that ended and was not looked at yet, has no
  part in the owner's column. Assumed: it shows among the sessions that need
  the person, quieter than a question or a failure.
- (18) A note is edited in the right frame, whose width can be dragged. Whether
  a vault's columns can still be put in any order (ADR 102) is open.

## Not decided

- Where the routines page and the settings are reached from on each screen.
- Where what the start screen does today goes: making a workspace, adding a
  vault, the first-run guide ([ADR 080](080-first-run-setup-guide.md)). The home
  is assumed to stay the new-tab page that stops nothing (ADR 037 decision 2).
- Whether several vaults can still stand side by side as lanes
  ([ADR 089](089-vault-lanes.md)).
- What the board's sub-agent cards (ADR 069 decision 5) become in the column.
- How a provider and an account are chosen for a session. The owner asked on
  2026-12-29 for providers set in the settings, with sign-in and updates there;
  that is planned and has no record yet.

## Consequences

- The page stops being the middle of a vault's screen. A person who mainly
  writes notes gets them in the right frame, so its width matters (18).
- irori mode loses the map as the way to see a workspace's vaults. The vault
  list's marks and the running tasks carry what the map showed.
- A conversation of the irori agent and a conversation of a vault's agent become
  the same thing with a different number of vaults, started from the same box.
- The home needs every workspace's conversations at once. They are already one
  folder of session files per device (ADR 081); a vault on an SSH host keeps its
  own, so the list has to ask the hosts that are connected.

## irori mode as built

Decisions 6 and 8, in the manner decisions 11 and 12 ask for. Assumptions 2, 14, 16
and 17 are built as they are written above and are still to be confirmed.

- **The column** (`SessionColumn`) is the session board's cards (ADR 069, ADR 118) in
  the lanes `columnLanes` names: 要対応, 完了 below it and quieter, then 実行中. An
  empty part is not drawn. A session that is only open is in the dialogue's tabs and its
  history, not in the column. Proposals (decision 7) have their place above 実行中, as one
  more entry of that list. The window item and the key of the board show and hide it.
- **The sub-agents' cards** (not decided above) stay under the session they work for,
  with the hand-offs.
- **A Sandbox that goes soon** (ADR 112 decision 8) is an entry of 要対応 after the
  sessions: the task's name, its vault's tile, あと N 日, and **延長**. Pressed, it opens
  the task's newest session. It counts in the lane and not in the status bar, which counts
  sessions.
- **The dialogue** has an owner, the irori agent or a vault's agent. A card gives it to
  the card's agent, and its mark gives it back to the irori agent. A vault's agent is
  there as the first column of its vault has it: conversation, tabs, CLI, access, and the
  words and files not sent. It is not in the vault agent setting's hands (ADR 021): a
  session that exists can be answered. The note open in the vault is not added to what
  is sent from here, since it is out of sight.
- **One dialogue** is all there is: no second column and no closing it. On the routines
  page, where the same column and dialogue stand beside the routines, it can be put away.
- **The right frame** (`FilesFrame`) is closed until **ファイル** or **Web** opens it, and
  Ctrl/⌘+Shift+P closes what is open or opens the files. The list has the vaults as folders;
  the first is open until a file is. The Sandbox's half is an element the frame is given,
  and without one there is no switch.
- **Widths** of the column and the frame are kept in pixels (`useSidePane`), per device.
  What was kept for the earlier layouts is not read.
- **What went** with マッピング and 並列: the map's hand-off lines (the nested cards show
  a hand-off), the vault agents' list and its composer (a vault's agent is told more in
  the dialogue, and asked anew with **新しい会話** there or on its vault's screen), and
  resuming a vault's queue from its card there (its card in the column opens it in the
  dialogue, which has **送信を再開** and **停止**).

## A vault's screen as built

Decisions 9 and 10, in the manner decisions 11 and 12 ask for. Assumption 18 is built as it
is written above: a note is edited in the right frame, and the order of the columns can
still be changed (ADR 102).

- **A vault opens with its files, its agent and the Sandbox of the session on show.** The
  agents' columns take the room that is left, as the page did; the files and the right frame
  keep their widths. **ツリー**, **エージェント**, **ページ**, **Sandbox** and the terminal are
  switched in the lane's header.
- **The right frame is one column**: a page that is opened stands above the Sandbox, and the
  line between them is dragged. With no page the Sandbox fills the frame. The vault's home
  is a page like another, shown by pressing the vault's name or **ページ**; it no longer
  opens by itself.
- **The Sandbox follows the agent column last used.** A session with no task shows an empty
  one. A session opened with **＋** beside a task's session belongs to that task from its
  first instruction, and shows its Sandbox at once. The Sandboxes of the tasks a session
  handed to vaults' agents follow its own, each under its vault's name.
- **The frame** has the task's name, which is renamed in its menu, the days left, its files
  as a tree, and **タスクを閉じる**. A file's row names the destination its agent declared,
  and one button takes it out there; with none, the button asks for a place. A file can be
  dragged onto a folder of the explorer. What was taken out stays as a quiet row that opens
  the result. The menu has the log, **延長** and **今すぐ消す**.
- **The session's tabs are the sessions of its task**, with **＋** for one more.
- **The session board left the vault's screen** (ADR 069). The same cards stand in irori
  mode's column and on the home, and Ctrl/⌘+Shift+B goes to irori mode.
- **A page of the work folder** says Sandbox in its path, and is not in the explorer's
  Contents (decision 1 of ADR 112).

## The home as built

Decisions 2 to 5, 11 and 12 and the assumptions 1, 4 and 7 in part. What
follows was settled by whoever built it, where the decisions left it open. None
of it is confirmed by the owner.

**The box**

- It is the agent column's composer: attachments, the CLI, `RunSettings`
  (account, model, effort, access) and the command menu. What is written there is
  a draft of the device, kept over a restart.
- **Which agent has the session.** With one vault it is the vault's own agent
  when those are on, otherwise the irori agent centred on that vault, as the panel
  beside the vault's page is today (assumption 5 stays open). With several it is
  the irori agent, and `chosen` in the conversation's metadata keeps which:
  every later run is handed those alone. With none it is the irori agent with all
  the vaults of the workspace used last, whose name the box shows.
- **作業の中心** is asked with several vaults and with none, and not with one.
- **Where it opens.** One vault: that vault's screen. Otherwise irori mode.
- Vaults in no workspace are a group of their own. A session begun with them
  makes a workspace of them first.
- A session that could not start leaves its words and files in the box, with the
  reason. Nothing of it is listed.

**The list**

- One host operation, `homeSessions`, answers every workspace's conversations
  and tasks at once, from the index of the session files. Connected SSH hosts are
  asked too, and no sign-in is begun for it. Sessions of a vault or workspace this
  device no longer lists are left out, since they could not be opened.
- A task with several sessions is a row that opens; one with a single session
  looks like a session. Pinned rows come first, then the newest. A sub-session
  handed to a vault's agent is under what handed it. A hundred rows are drawn at a
  time.
- A row's state is its card's (ADR 118). A task takes the state that most needs
  the person. **あと N 日** shows once `endsSoon` says so.
- An irori agent's session with one vault as its centre opens on that vault's screen,
  another in irori mode. A vault agent's opens in the workspace used last that has the
  vault, or in one made for it. While vault agents are off, a sub-session opens what
  handed it, and a session begun with the vault's agent opens in irori mode, whose
  dialogue shows either kind.
- What a row's menu does is done to every session of it. Renaming a task with one
  session renames that session too.
- A session of no task is added to one by dragging its row onto the task's, or with
  **タスクに加える…** in its menu (0.5.6, assumption 4). Only a task it can join takes the
  drop or is listed: one whose Sandbox is where the session works, so of the same vault, or
  of the same workspace for the irori agent. A task of an SSH host's vault takes the
  sessions of that vault's own agent and none of the irori agent's.

**The archive and the trash**

- `trashed` in the metadata is when it was put there. A conversation in the
  trash is in no other list, and cannot be one that runs. After 30 days it is
  deleted for good, checked when the app starts and once an hour; a vault's host
  does so for its own.
- A task's Sandbox goes with its last session, and not while anything uses it.
  Until then its own days go on. The log and what was taken out stay.
- **削除** in the history menus is now **ゴミ箱に移す** and asks nothing. Deleting
  for good is in the trash alone and asks once, naming the Sandbox when one goes.
  A damaged record, which has nothing to bring back, is still deleted from the
  history.

**What the start screen did**

- A workspace is made, renamed and given its vaults in one dialog, from **＋** or
  the pen beside its name; its registration is removed there as before. A vault
  that could not be opened is explained in that dialog. The ways to add a vault,
  the restore and the guide are under **＋**. A device with nothing yet shows the
  ways to add a vault alone, after the guide (ADR 080) or without it.

**Not built**

- The phone (assumption 9).
