# 112 — A task holds sessions and one Sandbox, and its work is logged

Date: 2026-12-29. Status: the owner's answers in an interview of 2026-12-29;
**a draft, not implemented.** Nothing ships with this record.
Would revise decisions 1, 2, 4, 5 and 7 of [ADR 097](097-session-work.md) and
[ADR 045](045-work-folder-in-contents.md), and adds a log beside the sessions of
[ADR 081](081-session-files-for-every-agent.md). The screens are
[ADR 113](113-the-home-irori-mode-and-a-vaults-screen.md); hand-offs that do not
wait are [ADR 114](114-a-hand-off-and-a-routine-do-not-wait.md).

## Context

The owner now works mainly by talking with CLI agents, session by session, and
on 2026-12-25 defined a second brain as four parts: Schema, Knowledge, Contents,
and a **Sandbox**, "the place where agents and the person work together,
temporary, deleted by itself after a set time". Today's `contents/work` is the
nearest thing, and the owner named the fault: work in progress and results sit
together in Contents. Two guarantees make a place that deletes itself safe, and
the owner calls the model meaningless without them: results really move into
Contents, Knowledge or sometimes Schema, and the work done in the Sandbox is
logged with its session.

On 2026-12-29 the owner added the unit above a session, "one task has several
sessions", with one Sandbox per task, so a vault can hold several.

What irori does now (0.3.102):

- Scratch belongs to a conversation: `<work folder>/.irori-sessions/<conversation id>`,
  under the vault's work folder (`contents/work` by default) or, for an irori
  agent conversation centred on `Workspace`, under `workspaces/<workspace id>/work`
  (ADR 097 decisions 1 and 2). Nothing ties two conversations to one folder.
- It is removed after seven idle days, checked at start and hourly. Nothing
  lists what went and nobody is told beforehand. A folder is kept without limit
  when the reply's check failed (`protected`, ADR 097 decision 7) or an SSH
  copy is unsent (`pending`). Deleting a conversation leaves its folder to expire.
- The explorer leaves the work folder out (ADR 097 decision 4), so what an agent
  is making does not show there until it is saved elsewhere.
- The agent is told that deliverables belong outside work
  (`prompts/work-folder.ts`). It is not asked to say where they will go before
  it starts.
- A run's end lists the files it changed (`changes` on the `done` line,
  [ADR 105](105-pictures-and-pages-in-the-conversation.md) decision 6). The
  conversation itself is the only record of the work, raw, on the device.

## Decisions

1. **A second brain has four parts: Schema, Knowledge, Contents and the
   Sandbox.** The Sandbox is where the person and the agents work together. It
   is temporary, it is shown as a part of its own, and it is never listed under
   Contents. It is not a code worktree and not a permission sandbox.
2. **A task is the unit above a session.** A task has one Sandbox and one or
   more sessions, and all of them read and write that one Sandbox. A vault can
   hold several Sandboxes, one for each task that works there.
3. **A session can exist without a task.** A question that makes no file has no
   task and no Sandbox. When a session's agent first uses a work place, irori
   makes the task and its Sandbox by itself. The task is named from the request
   and can be renamed. The person sets nothing.
4. **The agent says where the result will go.** In the reply in which the task
   begins, the agent states the destination, such as "I plan to put this in
   Contents at …". irori keeps the stated destinations with the task and shows
   them beside the Sandbox's files (ADR 113 decision 10).
5. **Where the Sandbox lives is settled when the session starts.** A session
   with one vault works in that vault. A session with several chooses before the
   first send, as **作業の中心** does today, and the first send fixes it. The
   Sandbox is inside that vault and inside its boundary.
6. **The person closes a task.** A closing skill proposes where each file not
   yet taken out should go. The person confirms or corrects, the files move, and
   the log is tidied (decision 9). The Sandbox is not deleted by closing.
7. **One rule deletes a Sandbox: N days after its last use**, by any session of
   its task, whether the task was closed or not. N is 7 by default and a setting
   of the device. The deletion is complete. A button deletes at once.
8. **A reminder comes before the deletion.**
9. **The work is logged in one place, `~/irori/logs`**, beside `~/irori/you` and
   `~/irori/sessions`, whichever vault and whichever CLI did the work. The path
   is one setting of the device, not a setting of each vault.
   - At the end of every run irori appends the facts by itself: the session and
     its CLI, the request, the files changed (the run's `changes`), and what was
     taken out and where. This uses no CLI allowance.
   - When the task is closed, the agent tidies those entries into an abstracted
     summary, as a checkpoint does. Only this step uses the CLI.

## Assumed, to confirm

The owner has not confirmed these. Numbers are those of the prototype's notes
(ADR 113) where one shows it.

- (3) `Workspace` stays a choice of 作業の中心. That task's Sandbox is in the
  workspace's work place, in no vault, with the same life.
- (4) A session joins a task from the **+** beside the conversation's tabs,
  which are the task's sessions, or by dragging a session without a task onto
  the task in the home's list.
- (7) The reminder comes two days before, where sessions that need the person
  are listed and in the Sandbox's frame, and offers to extend. Opening it shows
  the Sandbox, where the task can be closed.
- (8) ADR 097 decision 7 keeps checking a reply for temporary paths and asks for
  a correction, but no longer protects the folder: deletion has no exception.
  What still stops a deletion is only what guards against deleting the wrong
  thing: a session running there, a changed folder identity, a missing marker, a
  link.
- (10) An agent reads the log as far as `irori sessions` reaches today (ADR 097
  decision 8): a vault's agent reads its own vault's tasks. Writing to the log
  crosses no boundary between vaults, since it is on the device and in no vault.
- (11) A vault on an SSH host logs to the same folder on the person's device.
  Its conversations are on its host today, so the facts have to come back over
  the connection.
- (15) One file per task, holding the run entries, the results taken out and the
  summary. When a Sandbox is deleted, the entry lists the files that went with it.
- (19) On disk a Sandbox stays under the vault's work folder (ADR 045's setting),
  one folder per task in place of one per conversation. Whether the default
  moves out of `contents/` is open.
- (21) A message in a closed task opens it again.
- (22) An SSH vault's unsent copy is still kept until it is delivered or the
  person discards it.

## Not decided

- How the agent's stated destination reaches irori as data: a form of the
  `irori` command, or reading the reply.
- How the closing skill reaches every CLI's agent: as one of the standard
  skills, or through the shared Schema.
- How irori knows an agent has started to use a work place, so that a session
  that only answers makes no task: the folder made on first write, not at the
  run's start as `SessionWork.acquire` does now.
- What happens to the conversations' folders that exist when this is built.
- Whether one device-wide log needs a size limit or an archive of its own.

## Consequences

- The work folder stops being hidden scratch of one conversation and becomes a
  visible place of one task. `session-work.ts` keys its record by task; the
  `protected` flag goes.
- A result left in a Sandbox past its time is lost. The stated destination, the
  closing skill, the reminder and the log's list of what was deleted are what
  stand against that, in place of today's protection of a folder.
- The log gathers every vault's work on the device. It is outside every vault,
  so it does not travel with a vault's repository and is not searched as
  Knowledge.
