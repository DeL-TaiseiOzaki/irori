# 020 — Conversations run side by side

Date: 2026-10-02. Status: owner decision; implemented for 0.1.63.
D5 is revised by [ADR 114](114-a-hand-off-and-a-routine-do-not-wait.md) in
0.3.103: a routine's step does not wait for runs, and a vault that is only in
the irori agent's reach does not hold a pull or the undoing of a run.
Replaces the "one run per checkout" part of
[ADR 017 D4](017-conversation-history.md#d4--many-conversations-per-owner-one-run-per-checkout).

## Context

Since ADR 017 a hibachi had many conversations but ran one of them at a time:
a send in a second conversation was queued until the first conversation's run
ended, and the irori agent held every hibachi it was handed, so the person's
own conversation in that hibachi waited too. The reason given was that two
runs in one checkout could overwrite each other's edits.

On 2026-10-02 the owner asked for parallel sessions when using CLI agents, "the
same as Claudian". Claudian 2.3.1 (`references/claudian`, `src/features/chat/tabs`)
gives each tab its own conversation and runtime; any number of tabs stream at
once in one vault, a streaming tab cannot be closed without forcing it, and
nothing serializes tabs that work on the same files.

## Decisions

### D1 — One run per conversation

- A conversation has at most one run. A send to a conversation that is running,
  or whose queue is not empty, joins that conversation's queue; `begin` refuses a
  second claim of a running conversation even if two sends race.
- Any number of an owner's conversations run at once, in the same checkout, on
  the same or different CLIs. Each run has its own CLI process and native
  session. As in Claudian, irori does not coordinate their edits: the person
  who starts two runs on the same files accepts that one may overwrite the other.
- The irori agent no longer holds a hibachi against the person: the person's own
  conversations in a handed hibachi run beside the irori agent's work. A hand-off
  stays one at a time per irori-agent run and hibachi, and stopping it stops only
  the hand-off.

### D2 — Each queue waits for its own conversation

- A queue starts when its own conversation's run completes; a failed or stopped
  run pauses only that queue. Another conversation's run or queue never delays it.
- `startNextQueued(scopeId, conversationId?)` starts the named conversation's
  next instruction, or without a name the oldest among the owner's conversations
  that are not running. **送信を再開** in the Overview resumes every paused queue
  of the hibachi. *(Changed 2026-12-24 with the interface review, for the owner to
  confirm: it resumes the queue of the conversation the card follows, whose
  instructions and full access the card shows. The hibachi's other paused queues, which
  the card does not show, wait for their own **送信を再開** or a send. Before, one
  press could also run them in full access unseen.)*
  *Revised by [ADR 106](106-what-waits-failed-and-was-reviewed.md): held instructions of a
  conversation closed on the board do not hold the vault's routines.*

### D3 — Stopping is per conversation

**停止** stops the run of the conversation on show (or the one the Overview card
follows). `cancel(scopeId)` without a conversation still stops every run in the
space, and `cancel()` every run, for shutdown.

### D4 — Tabs in the hibachi agent's panel

> For irori mode, the irori agent's single panel was replaced on 2026-10-12 by
> columns with tabs ([ADR 034](034-irori-mode-threads.md)).

- The panel keeps the hibachi's open conversations as tabs, shown once there are
  two. **新しい会話**, choosing another CLI and opening a conversation from
  **履歴** add a tab; an empty conversation on show gives way instead of keeping a
  tab of its own.
- A tab shows whether its run is working or waiting for an answer. A running
  conversation's tab cannot be closed; a closed tab's conversation stays in
  履歴. A conversation that is running without a tab — after a reload, from the
  Overview, a hand-off or a routine's step — gets one.
- Tabs are not kept across restarts and have no limit. The irori agent's panel
  keeps one conversation on show with 履歴; its other conversations can still run.

### D5 — What still waits for the whole hibachi

Git operations, note and material reorganization, hibachi settings and Drive
changes still wait while any run works in the hibachi, as do routine steps
([ROUTINES](../ROUTINES.md)). These are irori's own changes, not a conversation's.

*(Amended 2026-11-18, 0.2.81, owner request: "too much cannot be done while an
agent runs".)* What waits is what would move or rewrite files a run works on, and
it waits only for runs in that vault. A run keeps what it was given when it
started, and an edit or an addition, like a save, goes on beside it:

- **Git.** Staging, commits, pushes, fetches, publishing and new vaults go on
  during runs; Git's index and history are not files the run works on, and
  irori's authorship note names only the person's lines. A pull or merge, a
  conflict resolution and a submodule checkout change the vault's files and
  wait for runs in that vault, not in others. Every Git operation still waits
  for a routine, whose change record compares Git's status before and after,
  and for saves and connection setup. Before this, any run anywhere held every
  Git operation in every vault.
- **Vaults.** A vault is registered, created or cloned during runs: it is out of
  every run's reach, as the irori agent's own `irori add` already was. Its name,
  category, look and layer names change during its runs (`irori set` too); its
  layer folders, its removal and `irori layer` still wait.
- **Notes and Schema.** Restoring a deleted note only writes where nothing
  stands, and Schema files are the person's instructions, edited as a note is,
  so both go on; the irori agent's Schema too, while it runs. A save that the
  agent's own write overtook is refused by the expected-content check, not lost. The ontology and materials views open during runs; rewriting
  the indexes waits, since the agent may be writing them. Moving, renaming and
  deleting notes and files still wait, as before.
- **Connections** follow ADR 042 D2 as amended.

## Consequences

- Scripts irori hands to CLIs (the person-lines hook, the `hibachi` command) are
  replaced atomically, since another run's CLI may be loading them.
- The renderer tracks runs by id with their conversation, not one flag per space.

## Later

- Showing two conversations side by side.
- Keeping open tabs across restarts.
- Tabs for the irori agent's panel.
