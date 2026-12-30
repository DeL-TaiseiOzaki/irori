# 114 — A hand-off and a routine do not wait for other sessions

Date: 2026-12-29. Status: the owner's answer in an interview of 2026-12-29. On
2026-12-30 the owner asked for the plan to be built and released. **Decision 2
is implemented in 0.3.103** ("Decision 2 as built" below); decision 1 is not
implemented.
Decision 2 revises [ADR 016](016-routines.md) D6 (when a routine's step waits),
what [ADR 020](020-parallel-conversations.md) D5 holds while a run works, and
[ADR 106](106-what-waits-failed-and-was-reviewed.md) decision 7. Decision 1
would revise [ADR 050](050-vault-agents-and-their-sub-agents.md) decisions 1 and 6
and [ADR 094](094-one-call-hands-tasks-to-several-vaults.md) decision 4 (a
hand-off waits). It is needed for the running tasks of
[ADR 113](113-the-home-irori-mode-and-a-vaults-screen.md).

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

## Assumed, to confirm

How the two decisions are carried out is proposed here, and the owner has not
confirmed it. The number is the one the prototype's notes use. The two points
about a vault being busy and a routine's step are built as written, in 0.3.103.

- **The result comes back to the session that handed it** when the work ends,
  and what then needs the person is listed among the sessions that need them.
- (20) When a result comes back, the irori agent takes a turn to read it and
  continue, after whatever that conversation is doing then. This uses its CLI's
  allowance without the person sending anything.
- **A session makes busy only the vaults where its work is running.** A vault
  that is merely within a session's reach is not held, so a routine's step, a
  pull and the undoing of a run there go on.
- **A routine's agent step runs beside other sessions** of its vault and its
  agent, as the person's own conversations do. It still waits while Git, a save
  or a connection is in progress, since those keep any agent from starting.
- Within one session a vault still takes one hand-off at a time, and a second
  one is refused until the first reports, as `mayHandOff` does now.
- Handed work is capped, as outside jobs are at eight.

## Not decided

- The form of the command: a hand-off that returns at once by default with a
  waiting form kept for a result needed in the same turn, or the reverse.
- Whether stopping the handing conversation still stops what it handed, as it
  does now.
- ~~Whether a routine's step should still wait for instructions queued for its
  own agent.~~ Settled in building decision 2: it does not ("Decision 2 as
  built").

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
  turns.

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
