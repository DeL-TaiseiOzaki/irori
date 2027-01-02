# 034 — irori mode runs the irori agent's threads side by side

Date: 2026-10-12. Status: owner request; implemented for 0.1.99. Decision 1
amended on 2026-12-11 for 0.3.45 (every column closes, and the main part and
the agents hide).
Replaces, for irori mode, the last bullet of
[ADR 020 D4](020-parallel-conversations.md#d4--tabs-in-the-hibachi-agents-panel)
("The irori agent's panel keeps one conversation on show with 履歴") and its
Later item "Tabs for the irori agent's panel", and extends
[ADR 021 D2](021-optional-hibachi-agent-and-agent-dock.md#d2--the-agent-dock-holds-columns)
to irori mode. Builds on [ADR 017 D4](017-conversation-history.md) (the irori
agent's history per workspace).

> irori mode is a column of sessions, one dialogue and a right frame since
> [ADR 113](113-the-home-irori-mode-and-a-vaults-screen.md) ("irori mode as built"):
> its conversations still run side by side and are kept per workspace, with one on show at a
> time. The split columns, and hiding the main part or the agents, are gone.

## Context

On 2026-10-11 the owner asked to open several threads with the irori agent in
irori mode, as a vault's column already allows. irori mode showed one irori
agent conversation with 履歴. A second conversation could run, but only out of
sight. The host already ran any number of an owner's conversations at once
(ADR 020 D1).

The owner also reported that irori mode showed the same irori agent
conversation in every workspace, on Claude Code and on Codex. Since 0.1.94 the
host keeps the irori agent's history per workspace. The renderer, however, kept
the conversation on show under the irori agent's id alone and cleared it when
another workspace opened. A conversation named by a view was also read without
checking its workspace: the routines page could open another workspace's
routine conversation in irori mode, and any stale id would show there. A
disposable run with the Claude Code and Codex protocol fixtures, through the
home screen, a restart, a vault's dock and a change of CLI, kept the threads
apart, so the owner's exact path was not reproduced. The fix makes every
irori-mode view per workspace and has the host refuse a named conversation of
another workspace.

The owner also reported that after 停止 a thread took no more instructions. 停止
pauses the conversation's queue (ADR 020 D2). A later send joined the paused
queue and waited there. irori mode's panel had no **送信を再開**, and a vault
column showed one only as a small button under the queue.

## Decisions

### D1 — irori mode shows the irori agent in columns

- Beside the map and on the routines page, the irori agent is shown in the
  same columns as the dock: each column has its own tabs, 履歴, log and
  composer. **列を追加** adds a column with a new conversation. There are at
  most four columns, because the map keeps its width. A later column's ✕ closes
  it; the first column has none.
- Closing a tab or a column never stops its run. A conversation that runs
  without a tab gets a tab in the first column. This covers a closed column, a
  routine's step and a reload.
- The first column of irori mode and the dock's first column show the same
  irori agent conversation. Later columns keep their own.
- The map draws hand-off lines from every irori agent conversation on show in a
  column or running in the workspace, and the hearth glows while any of them
  runs.
- The irori agent's screen opens from the map's hearth, and from the mark at
  the start of each irori mode column.

*Amended 2026-12-11 (0.3.45), owner request: every column closes, and the main
part and the agents hide, as in a vault.* With several columns open, every
column but the first had a ✕. A vault's dock let its first column close alone
since 0.2.42, and a vault's lane hides its page or its agents (ADR 089 D2); the
owner asked for both in irori mode.
- Every column has a ✕. The first closes alone, as a vault's does: the column
  beside it takes its place with its conversation and tabs. The last one's ✕
  (**irori agent を閉じる**) hides the agents.
- Beside the map, the files and the routines, the header's **メイン** and
  **エージェント** buttons show or hide the main part and the agents, pressed while
  shown. Ctrl/⌘+Shift+P and A do the same. irori mode never empties: hiding the
  main part with the agents hidden opens them, and hiding the agents with the
  main part hidden brings it back. With the main part hidden, the first column
  (or, on the vault agents' tab, its head) holds **メインを表示**. The main part
  comes back as wide as it was. The vaults' columns view (並列) has no agents
  beside it, so neither button is there.
- What the buttons and keys hide shows again when irori starts. A main part
  dragged closed by its edge stays closed, as every dragged width is kept.

### D2 — Everything the irori agent shows is per workspace

- The conversations the irori agent's columns show, their tabs and irori
  mode's set of columns are kept under the irori agent's id and the workspace's.
  Opening another workspace shows that workspace's own threads. Returning to a
  workspace shows its threads and columns as they were. They are not kept
  across restarts.
- The host refuses to show an irori agent conversation from another workspace,
  even when a view names it: "この会話は別のワークスペースの irori agent の会話です。"
  The routines page opens an irori agent step's conversation only in its own
  workspace. A vault's conversations stay one history wherever the vault is
  opened.

### D3 — Sending to a stopped thread continues it

A send to a conversation whose queue was paused by 停止 or a failure joins the
queue and lets it go on, oldest first, as **送信を再開** does. This also works
while the stopped run is still ending. The order of ADR 020 D2 holds: a queued
instruction still goes before a later one. The queue says **一時停止中** while it
waits. The same applies to a send from irori mode to a vault's agent.

*Revised by [ADR 106](106-what-waits-failed-and-was-reviewed.md): a send from irori mode begins a new
conversation, so it joins no queue; a send from the phone joins a held queue and
leaves it held.*

*Amended 2026-12-24.* irori mode's composer shows what waits in the conversation
a send enters as a column does: each instruction in the order it runs, with its
access and **取消**, and **送信を再開** for a held queue. A send is refused while a
held queue has an instruction the composer has not shown, as when another window
added it. The composer had said only the access of the new instruction, and a send
could first run an older one in full access that the screen did not show. A
column's send, **送信を再開** in either place or on the vault's card, and **今すぐ送る**
hold to the same: nothing runs, the queue is shown as it is now, and the person
decides again.

### D4 — Runs at once in the irori agent's folder

Two threads may start together in a folder that lacks a CLI's definition
folder: a run that finds the folder made a moment ago by another run goes on.
Vaults that two runs add to one workspace through `irori` both stay, because
the workspace is read and saved in one step.

## Consequences

- `YourAiPanel` is gone. irori mode, the dock and the vault columns share
  `AgentColumn`.
- Routine steps of the irori agent still wait while any of its runs works
  (ADR 020 D5). The owner has not decided whether they should wait less.

## Later

- Keeping irori mode's columns and tabs across restarts.
