# Conversations

What irori keeps of the conversations with vault agents and the irori agent,
as of **0.1.60** ([ADR 017](decisions/017-conversation-history.md) stage 1), with
stage 3's rewind, copy and rebuilt context from **0.2.58** (ADR 017 D6), each
conversation one file in `~/irori/sessions` from **0.3.29**
([ADR 081](decisions/081-session-files-for-every-agent.md)). Stage 2,
the choice of folder and search, is still to come. Earlier behavior (a bounded
display window per space, CLI and checkout) is described in the history of this
file.

## What the person sees

- The **session board** right of the agents' columns lists the workspace's
  conversations that run, wait, ended unseen or are open, as cards in the lanes
  要対応, 実行中, 完了 and 開いている; a hand-off and a CLI's own sub-agent show
  under their conversation's card ([ADR 069](decisions/069-session-board.md)).
  A hand-off's row names the conversation that handed it (`handedBy`). That
  conversation's card stands under 要対応 or 実行中 while a hand-off of it does,
  also after its own turn has ended. In irori mode the same cards are the column at
  the left: 要対応, 完了 below it, then 実行中; a conversation that is only open is not
  in it ([ADR 113](decisions/113-the-home-irori-mode-and-a-vaults-screen.md)).
- A failed run stays under 要対応 after a restart, until the conversation runs
  again or its card is closed; a closed card stays closed
  ([ADR 106](decisions/106-what-waits-failed-and-was-reviewed.md)).
- A vault and the irori agent each have any number of conversations, and they
  run side by side ([ADR 020](decisions/020-parallel-conversations.md)). Each
  column keeps the open ones as tabs, shown once there are two. irori mode shows one
  conversation at a time, the irori agent's or the one of a vault whose card was
  pressed, as the first column of its owner has it: the same tabs, draft and files
  not sent yet. A conversation running without a tab gets one there
  ([ADR 034](decisions/034-irori-mode-threads.md)). **新しい会話** starts an empty one on the same CLI; nothing
  is written until its first instruction. **履歴** lists the owner's own
  conversations: a vault's list never holds the irori agent's, and the reverse.
- **irori agent に頼む** begins a new conversation. To go on with a conversation,
  open it and send there (ADR 106).
- The irori agent keeps a history per workspace (0.1.94). Its 履歴, the
  conversation a panel opens on, its queue and a new conversation are those of
  the workspace open; opening another workspace shows that one's. A conversation
  continues only in the workspace it began in. Since 0.1.99 the columns, tabs and
  conversations on show are also kept per workspace, and the host refuses to
  show a named irori agent conversation in another workspace (ADR 034 D2). Conversations from before 0.1.94
  have no workspace and appear in none; their files stay. A vault keeps one
  history wherever it is opened, and a routine's irori agent step is kept in the
  routine's workspace.
- **この指示を編集してやり直す** on a person's message that started a run puts
  it back in the composer with its files. Sending sets that message and
  everything after it aside (kept in its file, out of the view) and goes
  on from before it. The host refuses it while the conversation runs or has
  instructions waiting. **ここから分岐** on a run's end copies the conversation
  through that run into a new one, opened as a tab ([ADR 017](decisions/017-conversation-history.md) D6).
  Files the agent changed are not restored, so a run that changed files stays
  as one folded line, 「やり直し前」 with their count, which opens to the old
  exchange, read only. It is not sent to the CLI again (ADR 106).
- Each conversation keeps its access ([ADR 009](decisions/009-agent-access-and-extension-compatibility.md),
  0.2.57). The composer shows the access chosen for it in this window, else the
  one its last run used, else, for a new one, the access the settings give new
  conversations (standard unless the person chose full access). A change
  applies to that conversation alone, and every send to it keeps it, from its
  column or its queue.
- Choosing another CLI in the panel starts a new conversation: a conversation's
  CLI is fixed. Opening a conversation from 履歴 switches the panel to its CLI.
- Opening a panel shows the owner's conversation that is running, else the one
  whose queued instruction is oldest, else its latest with the chosen CLI
  (not archived, not a routine's or a hand-off's).
- **履歴** rows show the title, the CLI, the time of the last turn and the linked
  note, pinned rows first, then by last update, archived rows in their own
  section. **ノート別** groups rows by linked note; **このノート** shows only the
  conversations linked to the note open beside the panel. Each row can be
  renamed, pinned, archived and deleted. Deleting asks first and says that the
  CLI's own history stays, and so do the copies of notes and materials its runs
  used, which irori keeps in its data folder; it removes the conversation's own
  file only. Sending in an archived
  conversation brings it back.
- The title is the first line of the first instruction, cut at 50 characters
  (whole characters, emoji included). A renamed title is never replaced. A
  routine's step is titled with the routine and step; a hand-off with its task.
- The separate **会話をリセット** is gone: 新しい会話 replaces it.

## Storage

```
~/irori/sessions/<id>.jsonl          the conversation: its metadata, then its events
<data>/conversation-state/<id>.json  this device's queue and run in progress
<data>/conversation-state/<id>.closed   its card was closed on this device
<data>/conversation-state/<id>.settled  a later run of its routine step succeeded
<data>/device.json                   this device's id
```

- **One file per conversation**, beside the irori agent's folder
  (`~/irori/sessions`, [ADR 081](decisions/081-session-files-for-every-agent.md)),
  and nowhere else. A vault host keeps its vaults' in `<data>/sessions` on its
  host ([SSH-HOSTS](SSH-HOSTS.md)).
- **The first line** is the metadata, with `type: "session"`
  (`conversationMeta` in `src/domain/conversation.ts`): owner
  (`vault` or `irori-agent`, its id and its name then), CLI, model, title and
  where it came from, times, linked note, the vaults the irori agent's
  hand-offs reached, pin and archive, `forkedFrom` (null until stage 3), a
  routine step's `routine` or a hand-off's `handedBy`, the irori agent's
  `workspace` (the id of the workspace it began in), `access` (the access its
  last run used, from 0.2.57) and `native`. Keys a later version adds, also
  inside one of these, are read and kept. A change to it (a run's start and end,
  a rename, a pin) rewrites the file once, atomically, the events byte for byte.
- **Every later line** is an event (`storedEvent` in
  `src/agents/conversations.ts`): each line
  has an id, the run's id, a time, a role (`user` or `agent`), a type and the
  text and details. Permission and question requests are kept as status text,
  never as something to answer. A streamed reply keeps one id; when it spans
  several writes, its lines share the id and are joined when read. A run's
  `done` line holds `native`, where its CLI's session stood (device, checkout
  digest, access, handle and Claude Code's entry or Codex's turn). A rewind
  rewrites the file once, atomically, marking the set-aside lines with `aside`.
  Keys a later version adds to a line are kept there and in a copy.
- **Event ids** are given when irori sends an event to the views, so the view and
  the file name the same event.
- **Details over 1 MiB** (a tool's input or result) are kept to their first
  1 MiB on a character boundary, with `cut` holding the original byte count; the
  view shows the first 16,000 characters. Text is kept whole. Claude Code's tool
  results and Codex's finished items (a command's output, a file change) are
  recorded as results of their calls. The log shows a result under its call.
- **Writes** to one conversation go through one queue; conversations write
  independently. Events are buffered and appended every 250 ms, at the end of a
  turn before its end is reported, and at shutdown, each append followed by
  fsync. A line a crash cut short stays a line of its own and is read as damaged.
- **Device state** stays in the data directory: the instructions waiting to be
  sent (up to 20 and 1 MiB per conversation) and the run in progress. It is
  deleted when empty. Claiming a queued instruction removes it from the queue
  and records the run, with the instruction, in one atomic write before the
  person's message is appended and the CLI starts. An instruction sent now
  stays in the record while it is handed to the run in progress, with that
  run's id (`handing`), and does not wait: it is out of the queue, its count and
  what starts next until the run took it or it is put back. What has come about
  already (the run took it or refused it, or ended, also with an earlier irori) holds for
  the conversation also when the disk refuses to note it; its next write says it.
- Files are private (0600, folders 0700) and must be ordinary files; a file
  that is a link is listed as damaged and deleted as a link only.

## Native sessions

- A conversation keeps its CLI's session handle per device:
  `native[<deviceId>] = { handle, access, root }`, where `root` is the SHA-256 of
  the checkout path, so no local path enters the folder. `deviceId` is a random
  UUID in `device.json`, made once.
- A turn resumes the handle only on the same device, checkout and access mode.
  Otherwise it starts a new native session in the same conversation and says
  why in one line (another device, another folder, or a changed access mode,
  [ADR 009](decisions/009-agent-access-and-extension-compatibility.md)). Other
  devices' handles are kept. A new session in a conversation that already has
  messages hears them first, as material: the person's messages and the
  replies without tool output, newest kept within 30,000 characters
  (`prompts/earlier-conversation.ts`).
- After a rewind or in a copy, this device's entry carries `branch`: the next
  turn goes on from that point as a new session of its own (Claude Code's
  `resumeSessionAt` with `forkSession`, Codex's `thread/fork` with `lastTurnId`)
  and saves the new handle. Other CLIs, and points from another device,
  checkout or access, start a fresh session with the conversation so far.
- A resume that fails before the agent says or does anything is reported, and
  this device's handle is set aside: the next instruction starts a new session.
  A turn that fails after the agent worked keeps the handle.
- A routine's agent step is a conversation of its own and never keeps a handle
  ([ROUTINES](ROUTINES.md)).

## Runs and the queue

- One run at a time per conversation; an owner's conversations run at once in
  the same checkout, and different vaults run in parallel. The run map is keyed
  by run id. irori does not coordinate edits between runs in one checkout.
- A send to a conversation whose run is in progress, or whose queue is not
  empty, is queued in that conversation, and waits for that conversation alone.
  A completed run sends its conversation's next; a failed or stopped run pauses
  that queue (**一時停止中**); after a restart queues are paused until
  **送信を再開**, or until the next send from that conversation's column, which
  joins the queue and lets it go on, oldest first (ADR 034 D3). Neither runs an
  instruction that the place it was pressed in did not show; a send from the
  phone only joins (ADR 106, [REMOTE-CONTROL](REMOTE-CONTROL.md)). A run never
  passes its conversation's waiting queue. `startNextQueued(scopeId,
conversationId?)` starts the named conversation's next, or the oldest among
  conversations not running; with `follows`, which a window says when nobody
  asked, only behind a run that completed here. What a column has read names the
  conversation it was read for (`src/domain/conversation-reading.ts`), so moving
  to a held conversation never lets its queue go on.
- **停止** stops the conversation's own run; the owner's other runs go on.
- **今すぐ送る** on a queued instruction sends it ahead of the others
  ([ADR 056](decisions/056-send-now.md)). A Claude Code or Codex run in progress
  takes it at its next step and goes on, when it asks for nothing the run was
  not started with (access, model, level, vaults, materials) and nothing that
  needs a request of its own (a skill, attached files, a `/` command); its words
  are kept in that run. Otherwise, and on the other CLIs, the run stops and the
  instruction starts at once. A routine's step and a hand-off refuse it.
- A run the host could not see finish is shown as unconfirmed on the next start
  and never sent again. If the host stopped between claiming a queued
  instruction and writing it, the message is written from the claim. If it
  stopped while an instruction sent now was on its way to the CLI (`handing`),
  the next start writes its words into that run as the person's, with
  `unconfirmed`: the log marks them **届いたか不明**, and **もう一度送る** puts them
  back in the composer. They are not queued, sent again or retold to a new
  session, since the CLI may have taken them (ADR 056 decision 6).
- The irori agent's hand-off to a vault through `irori call`
  continues in one vault conversation per irori agent conversation
  (`handedBy`), apart from the person's own conversations.
- In a turn a person follows, that vault agent is a **sub-session** of the
  irori agent's conversation ([ADR 114](decisions/114-a-hand-off-and-a-routine-do-not-wait.md)):
  the turn ends without waiting, and the report begins a turn irori starts,
  stored as a user line with `delegate` (the task and how it ended). That line
  is not the person's: it is not rewound to, not retold as their words, and a
  phone receives it as an agent's. It starts after the person's queued
  instructions, so a held queue holds it. The host keeps the sub-sessions at
  work in memory (`AgentService.subSessions`); a restart forgets them. A
  conversation with one at work is at work though it has no run: its row
  carries `subSessionsAtWork`, 停止 stays on show, and it is not rewound or
  deleted.
- A turn that a background hook started ([HARNESSES](HARNESSES.md)) begins with a
  user line marked `hook`, which is not the person's either: views and a phone
  show it as a hook's message. While such a hook still runs, 停止 stays on show
  though no run does, and stops it: the host tells the windows when a
  conversation's first one begins and its last one ends (the `hooks` event,
  `hooksRunning` in what a view reads).

## Damage

- A damaged first line lists the conversation as unreadable, with only
  **削除**; it is never replaced. Its owner, when still readable, keeps it in the
  right list; otherwise it is listed for every owner so it can be removed.
- A damaged event line is skipped and counted; the view says how many
  lines could not be read, and later turns still append.
- A damaged queue record blocks sends to that conversation with the reason.
- A damaged `device.json` blocks runs with the reason; it is not replaced.

## Migration (D8)

On the first start of 0.1.60, each record in `agent-conversations/` becomes one
conversation titled **以前の会話** with its CLI, holding its events, its queue and
its unconfirmed run, with the handle from `agent-sessions/` under this device. A
handle without a record becomes an empty 以前の会話. The same record always
becomes the same conversation id, so an interrupted migration adds nothing when
repeated. `conversations-migrated.json` marks it done. Records that cannot be
read are left in place and named in the mark. The old files stay for one
release and are then removed. Nothing is sent to a model. From 0.3.29 a record
is written straight into `~/irori/sessions`.

## Conversation folders before 0.3.29

From 0.1.60 to 0.3.28 a conversation was a folder,
`<data>/conversations/<id>/` with `meta.json` and `events.jsonl`. Each start of
irori and of a vault host moves them ([ADR 081](decisions/081-session-files-for-every-agent.md)):
`meta.json` becomes the first line and `events.jsonl` follows unchanged, then
the folder is removed, and `conversations/` once empty. A damaged `meta.json` is
kept whole on the first line and listed for deletion as before; a folder with
neither file is removed; a link is removed as a link. A file already in
`sessions` was written by a start that stopped before removing the folder, and
is kept. What cannot be moved stays and is tried again at the next start.

## Every agent reads them

`irori sessions` lists the conversations in `~/irori/sessions`, newest first,
with the folder; `irori sessions <id>` prints one as text (the person's
messages, replies, a tool's name, a run's end; tool details and set-aside lines
left in the file) with the CLI's own session ids. It is every agent's: the
irori agent's and every vault agent's (ADR 081).

## Host boundary

The store, the queue and native handles live in the host. The renderer reaches
them through `agentConversations`, `agentConversation`, `createConversation`,
`renameConversation`, `pinConversation`, `archiveConversation`,
`deleteConversation`, `queueAgentMessage`, `removeQueuedMessage`,
`startNextQueued`, `sendQueuedNow`, `rewindConversation`,
`forkConversation` and `start`, and never receives the folder's path. Agents
reach the folder through `irori sessions` (ADR 081).

## Verification

- `tests/session-files.test.ts`: a conversation as one file (first line,
  events, file mode), a rename keeping the
  events byte for byte, the list and one conversation as text, a rewind and a
  copy, the folders of before moved (a damaged one kept whole, an empty one and
  a link removed, a second start). `tests/harnesses.test.ts` keeps one through
  the agent service with protocol fixtures in
  `~/irori/sessions` and nowhere else; `tests/irori-command.test.ts` runs
  `irori sessions` as the irori agent and a vault agent;
  `tests/remote-hosts-agents.test.ts` finds a vault host's in its
  `<data>/sessions`.
- `tests/conversations.test.ts`: the file, title and file modes; appends,
  streamed ids across writes and the 1 MiB mark; a damaged first line, a damaged
  and a cut line; the queue across conversations and restart; a claim
  interrupted before its message; limits; rename, pin, archive and delete; the
  irori agent's history per workspace.
- `tests/sessions.test.ts`: the device id; resume only with the same access; a
  failed resume and the next turn; another device id; another checkout; a
  damaged device id (Codex protocol fixture).
- `tests/rewind-fork.test.ts`: a rewind and a copy on Codex (`thread/fork`
  through the turn before, or the copied one) and Claude Code
  (`--resume-session-at` with `--fork-session`), the set-aside lines out of the
  view, a conversation's first message, and a CLI without a fork of its own
  hearing the conversation so far in a new session.
- `tests/send-now.test.ts`: an instruction sent now into a Codex turn
  (`turn/steer`) and a Claude Code turn (`priority: 'next'`), recorded in that
  run; one that does not fit, or that the turn refuses, stopping the run and
  starting; without a run, ahead of older ones; another owner refused; one on
  its way to the CLI when irori stops, marked by the next start and run again
  only when sent again.
- `tests/conversation-migration.test.ts`: records of a vault and the irori
  agent, a handle alone, damaged and misfiled records, the old files unchanged
  and a second run.
- `scripts/conversations-ui-smoke.ts`: a conversation kept as a folder before
  0.3.29 moved to `~/irori/sessions`, 新しい会話, a conversation running beside
  another's run, rename, pin, archive, delete and restart.
- Real CLIs were not run for this change.
