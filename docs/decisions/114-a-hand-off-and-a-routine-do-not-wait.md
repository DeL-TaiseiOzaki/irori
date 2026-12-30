# 114 — A hand-off and a routine do not wait for other sessions

Date: 2026-12-29. Status: the owner's answers in an interview of 2026-12-29 and
on 2026-12-30, when the owner asked for the plan to be built and released.
**Decision 2 is implemented in 0.3.103** ("Decision 2 as built" below), and
**decisions 1, 3 and 4 in 0.3.104** ("Decisions 1, 3 and 4 as built").
Decision 2 revises [ADR 016](016-routines.md) D6 (when a routine's step waits),
what [ADR 020](020-parallel-conversations.md) D5 holds while a run works, and
[ADR 106](106-what-waits-failed-and-was-reviewed.md) decision 7. Decisions 1, 3
and 4 revise [ADR 050](050-vault-agents-and-their-sub-agents.md) decisions 1, 2
and 6 and [ADR 094](094-one-call-hands-tasks-to-several-vaults.md) decision 4 (a
hand-off waits) for a turn a person follows. They are needed for the running
tasks of [ADR 113](113-the-home-irori-mode-and-a-vaults-screen.md).

## Context

Asked whether a conversation should go on while handed work runs, the owner
said: make it usable without waiting; routines too, which stop while another
session is running; "this is a problem".

What irori did through 0.3.102:

- **A hand-off holds the conversation that made it.** `irori call` answers only
  when the handed work has ended: `AgentService.call` awaits it, and the irori
  agent is told it "waits until it finishes, however long that takes"
  (`prompts/irori-agent.ts`). The irori agent's run stays open for that time, so
  a new message in that conversation queues behind it. Other conversations go on.
- **One run of the irori agent makes every vault of its workspace busy.** The
  window hands the irori agent all of the workspace's vaults, and a vault handed
  to a running irori agent counts as busy (`AgentService.busy`), whether or not
  any work was handed to it.
- **A routine's agent step waits while its vault is busy**, while its agent has
  queued instructions, and while Git, a save or a connection is in progress
  (`RoutineService.blocked`). With the point above, any conversation of the irori
  agent holds the agent steps of every vault in its workspace. A step of the
  irori agent itself waits for an irori run in any workspace.
- The same busy state refuses a pull and the undoing of a run in those vaults
  (ADR 020 D5, [ADR 109](109-a-run-is-taken-back-and-loose-ends-of-0.3.97.md)).
- **The person's own conversations already run side by side in one vault**, and
  irori does not coordinate their edits (ADR 020 D1).
- Work that outside tools start through irori-cli is already asynchronous, with
  states from `accepted` to `awaiting_user` and at most eight at once
  (`src/host/external-access.ts`). The `irori` command an agent uses has no such
  form.

## Decisions

1. **A hand-off does not make its conversation wait.** When the irori agent
   hands work to a vault, the person goes on using that conversation, and the
   handed work is listed among the running tasks (ADR 113 decision 6).
2. **A routine does not stop because another session is running.**
3. **A vault agent called in a session is a sub-session of that session**
   (owner, 2026-12-30). It belongs to the session that called it. No session of
   its own is defined for it.
4. **When a sub-session's report arrives, the session's agent goes on by
   itself** (owner, 2026-12-30, chosen over waiting for the person's next
   message). This uses its CLI's allowance without the person sending anything.

Asked on 2026-12-30 whether a hand-off should return at once by default with a
waiting form beside it, the owner asked why a waiting form existed at all. It
is withdrawn: a person's conversation is never offered one.

## Assumed, to confirm

How the decisions are carried out is proposed here, and the owner has not
confirmed it. The two points about a vault being busy and a routine's step are
built as written, in 0.3.103; the others are built in 0.3.104 as "Decisions 1,
3 and 4 as built" describes. Point 20 of the prototype's notes (the irori agent
takes a turn when a result comes back) is now decision 4.

- **A sub-session shows nested in its session, stops when its session is
  stopped, and can be stopped alone.** The owner said it belongs to the
  session; these three are what whoever built it took that to mean.
- **A turn that nobody follows still waits for its reports**: a routine's agent
  step and a job an external tool started are one turn each, with no later turn
  to read a report in.
- **A conversation that goes on by itself stops handing work after twelve
  turns**, until the person writes in it.
- **A session makes busy only the vaults where its work is running.** A vault
  that is merely within a session's reach is not held, so a routine's step, a
  pull and the undoing of a run there go on.
- **A routine's agent step runs beside other sessions** of its vault and its
  agent, as the person's own conversations do. It still waits while Git, a save
  or a connection is in progress, since those keep any agent from starting.
- Within one session a vault takes one task at a time, and a second one is
  refused until the session's agent has been given the first one's report.
- No cap on handed work was added: a session has at most one sub-session for
  each vault in its reach, as a call could already name every vault.

## Not decided

- ~~The form of the command: a hand-off that returns at once by default with a
  waiting form kept for a result needed in the same turn, or the reverse.~~
  Settled on 2026-12-30: it returns at once, and no waiting form is offered.
- ~~Whether stopping the handing conversation still stops what it handed, as it
  does now.~~ Read from decision 3: it does (listed above as assumed).
- ~~Whether a routine's step should still wait for instructions queued for its
  own agent.~~ Settled in building decision 2: it does not ("Decision 2 as
  built").
- Where a sub-session's steps show while it works. The session's log names the
  task, its state and what it asks; the steps are in the sub-session's own log,
  under the session's card. Showing them inside the session belongs to the
  screens of ADR 113.
- Whether a report that had come but was not yet given should be given after
  irori is restarted. It is not: see below.
- The phone lists a sub-session as a run of its vault and can stop that one;
  it has no control that stops a session whose own turn has ended.
- An instruction sent in the instant a report's turn starts is refused as
  already running, and stays in the box to be sent again.

## Consequences

- More runs work in one vault at once. Each task has a Sandbox of its own
  ([ADR 112](112-a-task-holds-sessions-and-one-sandbox.md)), so work in progress
  does not collide; results written into Knowledge or Contents still can, and
  irori still does not coordinate them.
- Undoing a run takes back the files that changed while it worked, and irori
  cannot always tell which run changed a file (ADR 109 decision 1). With more
  runs side by side this matters more often.
- The irori agent no longer has a handed vault's report in the turn that handed
  the work, so a request that needs the report before it can go on takes two
  turns. The second starts by itself (decision 4).

## Decision 2 as built (0.3.103)

- **A routine's agent step starts beside whatever is running**: other
  conversations of its vault and its agent, and the irori agent's conversations
  that have its vault in reach. It waits only while Git, a save or a connection
  setup is in progress, which keep any agent from starting, and its record then
  reads **待機中** with that reason.
- **It does not wait for queued instructions.** A queue belongs to one
  conversation and the step is a conversation of its own. A queue holds
  instructions mostly because its conversation is running, so a step that waited
  for it still stopped for another session. This point was listed as undecided;
  it was settled by whoever built the decision, from the owner's words, and the
  owner has not been asked. With it, ADR 106 decision 7 has nothing left to
  exempt: no held instruction holds a routine, on show or closed.
- A routine the irori agent starts with `irori run` no longer has its agent
  steps wait for that request to end (ADR 016 D6), and the command's answer no
  longer says they do.
- **A vault is worked in, or only in reach.** `AgentService.working` is true
  while a run works in the vault: its agent's own, a routine's step, or a task
  handed to its agent, here or on its SSH host. `AgentService.busy` is true as
  well while the vault is handed to a run of the irori agent in progress, with
  or without work handed there.
  - What rewrites the vault's files now waits only for runs working in it: a
    pull, a merge, a conflict resolution, a submodule checkout and a switch of
    branch; undoing a run; and moving a note into the vault from another. The Git
    panel no longer holds **Pull**, merge and switch because a conversation of
    the irori agent is running.
  - What moves, renames or deletes the vault's notes and files, changes its
    layer folders or its connections, or removes the vault still waits for every
    session that can reach it. A session was told where these are when it
    started.
- **A hand-off starts once Git, a save and a connection setup have ended**, here
  and on an SSH host (`AgentService.mayStart`, checked in the same step that
  starts the run). Before, a pull could not start in a vault in the irori
  agent's reach; now it can, so the hand-off is what waits. While a hand-off
  waits to start, its vault takes no second one of the same run.
- Every Git operation still waits while a routine runs, as before.

Consequences of the build:

- A routine's change record compares each vault's Git status before and after
  (ADR 016). With sessions working beside it, the record lists what they changed
  in that time as well.
- A step and another session can change the same file, as two of the person's
  conversations already can (ADR 020 D1).

## Decisions 1, 3 and 4 as built (0.3.104)

- **In a turn a person follows, `irori call` answers once the vault agents have
  started** (`AgentService.handLater`): a conversation's turn sent from the
  window or from the phone. The answer names each vault that took its task and
  says the report comes later (`handedLater` in `prompts/irori-command.ts`); the
  irori agent's request says the same and to end the turn
  (`brainsCommandPreamble`). A hand-off that could not start is answered there,
  as before. Every check of ADR 094 decision 3 still comes first.
- **Each vault agent is a sub-session of the calling conversation**
  (`AgentService.subSessions`). It runs as before: in its vault, in that vault's
  one conversation of this session (`handedBy`), on this device or on the
  vault's SSH host, with the access of ADR 050 decision 2. The session's log
  lists it as a task with its state, the session board keeps it under the
  session's card, and both follow it while no turn of the session is in
  progress (`Conversation.subSessions` and the `subSessions` host event).
- **What a sub-session asks shows at the end of its session's log**, labelled
  with its vault, and is answered there or in its own conversation; the
  session's card then stands under 要対応. Before, the turn that waited carried
  these requests (ADR 050 decision 2).
- **Its report comes to the session as a message from irori, in a turn irori
  starts** (`AgentService.deliver`; `subSessionReport` in
  `prompts/irori-agent.ts`): when it ended, failed or was stopped. The turn runs
  on what the handing turn ran on (CLI, model, effort, vaults). It starts once
  the conversation has no turn in progress, no instruction of the person's is
  waiting in its queue, and nothing keeps an agent from starting; several
  reports are given one turn each, oldest first. A held queue therefore holds
  the reports too. The log shows the report as an item of its own, not as the
  person's words, and it cannot be rewound to or edited. At most 24,000
  characters are given; the whole report stays in the sub-session's
  conversation.
- **Stopping the session stops its sub-sessions** (`AgentService.cancel` with
  the conversation): 停止 in the session, which stays on show while a
  sub-session works after the session's own turn has ended, and × on its card
  of the session board. A report that had come but was not yet given is then
  shown in the stopped turn, and no turn starts for it. Stopping one turn's run
  alone (as 今すぐ送る does) leaves the sub-sessions working.
- **A session with a sub-session at work is at work**, though no turn of its
  own runs (`subSessionsAtWork` on its row, `AgentService.anyBusy`). Closing
  the last tab or window of its workspace stops it with its sub-sessions, and
  no report's turn follows. Quitting asks first. An earlier message of it is
  not edited, and it is not deleted, until the sub-sessions have reported or
  been stopped: a report would otherwise come to a conversation without the
  turn that handed its task. Its tab in a column closes like any conversation's
  that is not running, and it stays on the session board.
- A vault whose runs are stopped alone, as when its last tab closes while the
  session's workspace stays open elsewhere, leaves the session going: it is
  told, as for one sub-session stopped alone.
- **One sub-session is stopped alone** from its task's row in the session's
  log (`stopSubSession`), or by stopping its own conversation. The session's
  agent is then told it was stopped and not to hand the task again unless the
  person asks.
- **A vault takes one task of a session at a time**: a second is refused until
  the session's agent has been given the first one's report
  (`subSessionWorking`).
- **A conversation that goes on by itself hands no more work after twelve
  turns** irori started since the person last wrote in it
  (`ownTurnsReached`): a report that brings a hand-off that brings a report
  could otherwise go on with nobody there. The turns themselves still run, so
  every report is read. What the person sends into such a turn with 今すぐ送る
  counts as writing.
- **A routine's agent step and a job an external tool started still wait** for
  the reports of what they hand, as ADR 050 and ADR 094 decide
  (`waitsForReports`): each is one turn. Their request says so.
- **Quitting irori stops sub-sessions as it stops every run.** A report that had
  come but was not yet given is not given after the restart; the session's log
  then shows the task as stopped, and the report is in the sub-session's
  conversation.

Consequences of the build:

- While a sub-session works, the session's log no longer shows its steps, and
  the files it changed are listed with its own run, not with a turn of the
  session.
- Undoing a turn of the session takes back what changed while that turn ran
  (ADR 109). A sub-session now mostly works after the turn that handed it has
  ended, so its changes are undone from its own run.
- A turn irori starts spends the CLI's allowance like any other. Twelve of them
  can follow one message of the person's.
- Verified with protocol fixtures of Claude Code, Codex and the Antigravity
  CLI, on this device and with a vault on an SSH host. Real CLIs have not been
  tried: whether a real model ends its turn after handing, and how it goes on
  from a report, is not known.
