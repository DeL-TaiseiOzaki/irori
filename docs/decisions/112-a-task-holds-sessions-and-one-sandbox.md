# 112 — A task holds sessions and one Sandbox, and its work is logged

Date: 2026-12-29. Status: the owner's answers in an interview of 2026-12-29.
**Every decision is built.** Decisions 2 and 3 and the run entries of decision 9 are
out since 0.3.114 preview 1, as "A task and its Sandbox as built" says; the rest, with
its screens, as "Destinations, closing, days and the board as built" says. What is
listed under "Assumed, to confirm" is built as it is written there and is still to be
confirmed.
Revises decisions 1, 2, 4, 5 and 7 of [ADR 097](097-session-work.md) and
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
   them beside the Sandbox's files (ADR 113 decision 10). The agent declares a
   destination with a form of the `irori` command, and irori records it with
   the task and in the log, so that at closing it can show which results were
   taken out (the owner, 2027-01-01, asked against reading the reply's words).
   The form is `irori destination <file> <path> [--vault <vault>]`.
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
  the connection. The owner confirmed it on 2027-01-02, and it is built.
- (15) One file per task, holding the run entries, the results taken out and the
  summary. When a Sandbox is deleted, the entry lists the files that went with it.
- (19) On disk a Sandbox stays under the vault's work folder (ADR 045's setting),
  one folder per task in place of one per conversation. Whether the default
  moves out of `contents/` is open.
- (21) A message in a closed task opens it again.
- (22) An SSH vault's unsent copy is still kept until it is delivered or the
  person discards it.

## Not decided

- Whether one device-wide log needs a size limit or an archive of its own.

## A task and its Sandbox as built

The first part to be built is decisions 2 and 3 and the owner's later answer on
where a Sandbox is (2026-12-31): it stays under the vault's work folder, one
folder per task, no vault is migrated, and irori shows it as a part of its own.
What follows was settled by whoever built it, where the decisions left it open.

- **A task's id is the id of the conversation that began it, and its Sandbox is
  that conversation's work folder**, `<work folder>/.irori-sessions/<id>`. So no
  folder moves: every folder from before tasks is its conversation's task, and a
  saved CLI session that was started in one still finds it.
- **A conversation that joins a task keeps the task's id** (`task` in its
  metadata) and works in that folder from its first request. The window asks for
  such a conversation with `createTaskConversation`.
- **A conversation already begun joins a task when the person adds it** (0.5.6,
  `joinTask`): it is at rest, in no task, and its work is where the task's
  Sandbox is. One whose own work folder holds files, that another conversation
  works beside, or that was handed on by another is refused, since it is a task
  or a part of one. Its next run works in the task's Sandbox and is logged with
  the task; what it did before stays in its own log file. Its CLI is given the
  conversation so far in a new session, as whenever a work folder changes.
- **A task begins when its folder first holds a file.** The folder is still
  made as a run starts, since a CLI needs a place to start in. irori's marker
  and what a CLI keeps there by itself, at the top under a name that starts with
  a dot, do not count, and neither does an empty folder. This is read as a run
  ends and when tasks are listed, so a session that only answers has no task,
  and nothing is asked of the agent.
- **The task is named from the request of the run that left the first file**,
  once, also when it is listed while that run is still at work. A folder that
  held files before tasks is named as its conversation is,
  whichever comes first to it, a list or a run. The person renames it
  (`renameTask`). The name is all irori keeps of a task besides its Sandbox and
  its sessions, in `tasks/<id>.json` of the device's data: the Sandbox is the
  work folder's own record (ADR 097), and the sessions are the conversations
  that name the task.
- **A vault's tasks are the used folders in its work folder now** (`agentTasks`),
  latest first, each with its sessions and its path inside the vault. For the
  irori agent they are those of the workspace's work place, which no vault
  shows: the tasks of its sessions with no centre, and of those centred on a
  vault on an SSH host, each of which names that vault.
- **A work folder is one kind of work for as long as it is there.** The kind is
  written in the folder's own record as the folder is made: work done on this
  computer; on the person's device, the copy of a Sandbox that a vault on an SSH
  host keeps; or, on that host, the copy it keeps for the device. A copy is
  written over by its other side, and work done here is not, so a session that
  would use a folder as another kind is refused, whatever the folder holds then:
  emptied, or holding only what a CLI keeps there, it is still the copy or the
  work it was. The kind ends with the folder, at its time.
- **A session joins a task where the task's Sandbox is.** The first instruction
  of a conversation that joins is checked before the conversation is made,
  started or left to wait: the work folder it would use holds the task's
  Sandbox, and as the kind of work it would do there. Sent with another centre
  it is refused with a sentence that says so, is not left a session of the task,
  and can be sent again with the task's centre. When a vault's work folder is
  changed, or the vault is reached another way, its tasks go on in new folders
  there, as conversations did; what an earlier folder holds stays where it is.
  Two vaults that were given the same work folder share its tasks.
- **A folder from before kinds were kept is read from what is known of it.** One
  with an unsent state is the copy of the vault that state names. One that
  holds nothing takes the kind of the session that uses it next. Otherwise, on
  the device, one in a workspace's work place is what its conversation was: the
  copy of the vault it was centred on, or the workspace's own work. One anywhere
  else, in a vault's work folder of now or of before, is work done there: only
  a workspace's work place ever held a copy. On a host, one that no
  conversation there began and that holds nothing but what a copy is laid out
  as is a copy for a device. A kind read this way is written down as soon as it
  is read, when tasks are listed or a session is begun for one: the conversation
  that says it may be gone the next time.
- **A used folder nobody is known to have worked in takes no new session.** One
  left in a workspace's work place by a conversation deleted before kinds were
  kept is the workspace's own work or the copy of a vault on an SSH host, and
  nothing says which. It is listed, named and kept until its time.
- **A copy of a conversation is a session of its task** and works in the same
  Sandbox (the owner, 2027-01-01): of the task its conversation is in, or of
  the one that conversation begins when it has none yet, whose first file then
  begins the task for both. Until this part a copy had a folder of its own
  (ADR 097); a copy made before keeps that folder. Both write to the one
  folder, so a copy can change a file the original left. As a copy is made,
  the kind of a folder from before is written down, since the copy goes on
  there once the conversation that says it is deleted.
- **The folder of a task handed to a vault's agent is a part of the task of the
  session that handed it** (the owner, 2027-01-01): it is that sub-session's,
  in the vault's work folder, and a list of the vault's tasks names the task it
  is part of instead of presenting it as a task of the vault. The folder's
  record says which task, as it says for the log; a vault's SSH host names the
  conversation that handed the task, and the person's device, where that
  conversation is, names its task. The task named may be in no list: a session
  that only hands work over has no used Sandbox of its own, and a screen that
  groups by the part shows it under that session all the same. What is logged
  of such a folder on an SSH host goes to the log of that task on the device.
- **Deleting a conversation leaves its task**: the Sandbox, its name and its
  other sessions stay until the folder's time is over. Then the task's name
  goes with the last folder kept under its id, before any session can take a
  folder of that id again, and no name is written for an id once no folder of
  it is kept.
- **An agent is told when other sessions of its task work in its folder**, to
  look at what is there first and to leave what another session made, and where the
  board is that says what they did (below).
- **Sessions at work in the Sandbox at once each list there only what their
  own steps name** (ADR 105), as in a vault two runs work in. Of those, a run
  takes back as made by itself only a file one of its steps is seen to have
  made: one a command of another session made meanwhile is that session's,
  whatever this run did to it afterwards.
- **A vault on an SSH host keeps its tasks on its host**, as it keeps its
  conversations; the three operations are answered there. For the irori agent's
  sessions centred on such a vault, whose conversations are on the person's
  device, the host keeps the copy of the Sandbox's files, marks it as the
  device's, and lists it once the copy holds a file, which what was only sent
  to the vault is not; the device adds the sessions and the name, which is kept
  on the device wherever it is given, also when the device has only the folder
  and no name yet. The vault's own agent does not join such
  a task: its files are the copy's. The host keeps one copy, so two sessions of
  one task do not work there at the same time: the second is refused until the
  first ends, however it ends, and before anything of its turn is taken. An
  instruction that waited stays in its queue, and a report for it waits for the
  copy and is given then. What a session could not send stays on the device as
  unsent, and the task's next session sends it. On a device whose own copy went
  with its time, a task that goes on in the host's copy is named as its
  conversation is.
- **Every run leaves an entry in the work log** (decision 9), written by irori
  as the run ends and asked of no CLI: the session, its CLI, whose it is and
  for the irori agent its workspace, the request as far as 2,000 characters,
  how the run ended, the files it is seen to have changed outside the Sandbox,
  with their vaults, and the files the Sandbox holds then, each list as far as 200. A run that only answered leaves an entry too, since what a run changed
  is not always seen. The log of a task is one file,
  `~/irori/logs/<task id>.md`; a session with no task is logged by its own id,
  which is its task's once it has one, and a task handed to a vault's agent
  with the session that handed it. Deleting a conversation leaves the log.
- **The log of a vault on an SSH host is on the person's device too** (the
  owner, 2027-01-02; built in 0.5.2, until which the host logged in its own
  data). A run there ends whether a device is attached or not, so the host
  keeps each entry, a file for each, until a device has written it down: one
  that lists the vault asks for what waits as it connects, as an entry is
  added and before it takes the vault off its list, and the host forgets an
  entry once told that it was taken. An entry sent twice is written once. The
  device gives an entry to the log of its task, which for handed work only the
  device knows. It stands in the file where it arrived, which can be after what
  was done here later, and irori reads the log in the order of the entries'
  times. A device takes entries of the vaults it lists on that host and no
  others. With several devices on one host, an entry is in the log of the one
  that took it. What goes with a Sandbox whose session is on the device is
  named by the device alone, not again for the host's copy. The logs a host
  had kept in its own data are sent the same way.
- **The log is Markdown throughout** (the owner, 2027-01-01: the facts of a
  run and the summary at closing in one form). An entry is a second-level
  heading with its time and kind, a list of what is known of it, and a section
  for the request, the files changed and the files in the Sandbox. A person
  reads it as it is, and irori reads back what it wrote: the request is quoted
  line by line, a name has its Markdown marks escaped, and a path or an id is a
  code span, so nothing an entry holds is taken for a part of the form. The
  words of the form are English whatever language irori shows, which the
  owner confirmed on 2027-01-01. An entry ends
  with a rule, so one cut short as it was written, wherever the cut fell, is
  not taken for a whole one. An entry a person changed, or one cut short, is
  passed over when irori reads the log, and what stands before the first entry
  or after an entry's rule is the person's own. The file is named by an id, so
  it begins with the title of the conversation of that id, whichever session's
  run begins the log, when that conversation is known as the file is made; a
  link in a log's place is neither written to nor read.
- **What goes with a Sandbox is named in the log first**: as a folder past its
  time is deleted, its files are listed in an entry of their own, in the log its
  runs are in, which for the folder of a handed task is that of the session
  that handed it; the folder's record says which, so it holds once the vault
  agent's conversation is deleted, and the entry then says whose folder it was.
  The record is written from the conversation the folder began with, and
  every run in the folder is logged where the record says: a session that
  joins the task, and an instruction the person gives the vault agent's
  conversation. A folder whose
  entry cannot be written stays. One that cannot be removed whole, or whose
  removal was cut short as irori was quit, gets irori's marker back while it
  is still the directory irori made, is removed by a later cleanup, and is
  said to have gone once: its record says that the entry is written, until a
  session uses the folder again. A session that comes for such a folder works
  in what is left of it.
- **A folder that could not be made whole does not stand in its session's way.**
  One whose marker or record the disk refuses is taken back, and the next
  instruction makes it anew. One that irori left without a record, as when it was
  quit in between, is taken as new while it holds nothing but irori's marker. A
  folder without a record that holds anything else is not irori's to use or remove:
  the instruction is refused, naming the folder.
- **A run is told its own work folder or none.** irori may be started from
  inside a run of another irori, as a test or an agent starts it, and then has
  that run's `IRORI_SESSION_WORK`, `IRORI_SCHEMA_ROOT` and `IRORI_COMMAND` in
  its own environment, and a routine step's variables likewise. None of them is
  passed on to what this irori starts: a run with no work folder was told the
  other session's until 0.3.114, and wrote there.

## Destinations, closing, days and the board as built

What decisions 1, 4 and 6 to 9 left open was settled by whoever built it, on 2027-01-02.
The owner has not confirmed any of it.

- **The agent declares a destination with `irori destination`** (decision 4), for a file
  as it is or will be called in its work folder. The place is in the Knowledge or the
  Contents of a vault at hand; in Contents only inside a folder that is connected and can
  be changed, since irori shows nothing else there (ADR 071). Anything else is refused
  with what can be named instead. A folder that is there already takes the result into it.
  Naming one begins the task, before its first file. The task's record keeps up to 200
  results: the file, where it is to go, and where and when it was taken out.
- **Taking out is a move.** The file or folder goes to the place under the first free
  name, and a folder it leaves empty goes too. A folder that holds links or hidden files
  is saved without them and stays in the Sandbox as well, and so does one that changed
  while it was being saved. An open page follows its file. A file the agent saves itself
  at the place it declared counts as taken out. With no destination named, a note is
  offered Knowledge and any other file the first connected folder of Contents that can be
  changed.
- **Closing** opens a dialog with what is still in the Sandbox. irori asks the task's
  latest session where those files should go, in a turn of its own; the person confirms or
  changes each, the files move, and the task is closed. The same session is then asked for
  the summary, which it writes from the log's entries and from the board, and its reply is
  what the log keeps. No skill is installed for it: the words are a request
  (`prompts/task-closing.ts`), so every CLI's agent gets them. When that session cannot run,
  the task closes without proposals or a summary. The Sandbox stays until its time. The next
  message to one of its sessions opens the task again.
- **The days** (decision 7) are a setting of the device, 1 to 365, 7 by default, and hold
  on its SSH hosts as well: a device says them when it attaches and when they change, and
  a host that several devices attach to goes by the longest. There is no exception to the
  deletion but a session at work there, a copy an SSH host does not have yet, and a folder
  that is not the one irori made. The protection of ADR 097 decision 7 is gone; its check
  of a reply stays. A folder an earlier version kept by it gets its days from when this
  version first meets it, so that it is announced as any other. **延長** counts the days
  anew. **今すぐ消す** deletes at once, for a vault on an SSH host there too, and is refused
  while a session works there.
- **The reminder** (decision 8) comes two days before, or half the days before when they are
  fewer than four: in the Sandbox's frame, in irori mode's column and on the home, each with
  **延長**.
- **The log** is read from the Sandbox's menu as a page, and by an agent with `irori log`,
  as far as `irori sessions` reaches. Where it is kept is a setting of the device; logs
  already written go along, and join what is there.
- **The board: what the sessions of a task know of each other** (the owner's idea of
  2027-01-01). irori writes `.sessions/board.md` in the Sandbox of a task that has several
  sessions: for each of the twelve latest its name, its CLI, its state, what it was last
  asked, its last reply, what the person answered it, and its sub-agents with the files that
  hold what each was asked and reported; and the task's results. Each session's agent keeps
  its notes for the others in `.sessions/<session>/notes.md`, which the board holds as well.
  It is written from the conversations as a run begins and ends, and never read back, so a
  conversation in the trash or deleted is gone from it. An answer marked secret is not in it. A run is told
  where it is and, in one line, when the others have gone on since it last read of them. It
  is a file an agent reads, so it says that it is a record and not instructions. No screen
  shows it. The folder's dot keeps it out of the person's files, of what a run changed and
  of what begins a task; an SSH host's copy carries it.

## Consequences

- The work folder is no longer hidden scratch of one conversation but a visible place of
  one task. `session-work.ts` keys its record by task; no new folder is kept past its time
  by the `protected` flag.
- A result left in a Sandbox past its time is lost. The stated destination, the
  closing skill, the reminder and the log's list of what was deleted are what
  stand against that, in place of today's protection of a folder.
- The log gathers every vault's work on the device. It is outside every vault,
  so it does not travel with a vault's repository and is not searched as
  Knowledge.
