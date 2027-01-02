---
title: Conversations and history
description: Keep AI work in separate conversations, switch between them in tabs, and reopen them from history.
---

## Start or open a conversation

Each vault agent and the irori agent can have several conversations. **New conversation** starts an empty one with the same CLI. It is recorded when you send its first instruction.

Open earlier conversations from **History**. Choosing a different CLI starts a new conversation; opening one from history switches to its CLI.

Once a column has two or more conversations open, they show as tabs. A tab marks a conversation that is running or needs approval. **New conversation**, choosing another CLI, and opening a conversation from **History** add a tab. Closing a tab or a column (**Close this column**) never stops a run: a running conversation has no close button on its tab, and one still running in a closed column comes back as a tab in the first column. When you enable **Add a column** under **What the window shows** in the [settings](settings.md#section-3), the button in the conversation header puts another conversation beside the first. Each vault keeps its own columns: moving to another vault shows that vault's.

A conversation shows your messages, what the agent says, its requests and the files it changed. While it works, one line says what it is doing now and for how long. Each command and each file read or written is in the **Work details**, which open in the conversation's place from that line, or from **Work details** at the end of a run. Everyone the agent passed work to is one row: what was asked, what is being done now, the state and the time. Press a row to see that one's assignment, steps and report alone. Once a run ends, what was said on the way folds into one row, such as **3 earlier messages**; press it to open it.

**Sessions** in [irori mode](irori-mode.md) shows the workspace's conversations as cards. A conversation has the name you give it, or else the title Claude Code gave its session, or else the first line of its first instruction. Claude Code's title is read again at the end of each run, until you rename the conversation. Under the name a card shows the state and the CLI, and under those the question it waits on, why it failed, or the beginning of its newest message. One that failed stays under **Needs you**, also after a restart, until it runs again or you close its card.

## Start a session from the home

irori opens on the home. **+** at the end of the tabs shows it too, and your other tabs keep working.

Write what you want done under **New session** and send it: the session starts, and irori goes to its workspace's tab. Choose the vaults it is about below the box, all from one workspace at a time. With one vault it starts on that vault's screen. With several it starts in [irori mode](irori-mode.md), and you can choose where it **works in**. With none it belongs to the workspace you used last. If it cannot start, what you wrote and attached stays in the box, with the reason.

**Sessions** lists the sessions of every workspace, newest first, with those of vaults on connected SSH hosts. Several sessions of one task share a row, which opens with the arrow at its start. A session waiting for your approval or answer is marked. Press a row to open its session, or use its **…** menu to rename, pin or archive it, or to **Move to trash**.

You can also drag a row onto **Archive** or **Trash** below the list. Press either one to see what it holds and to **Put back** a session. A session in the trash is deleted after 30 days; choose **Delete for good** to remove it sooner.

Drag a session that is in no task onto a task's row to [add it to that task](sandbox.md#section-2), or choose **Add to a task…** in its **…** menu.

## Organize history

Rename, pin, or archive conversations, or move them to the trash. **By note** groups them by linked note, and **This note** shows those begun on the open note, sent about it, or that changed it.

**Move to trash** takes a conversation out of the history, and the trash on the [home](#section-2) gives it back for 30 days; stop a running conversation first. Deleting one removes irori's saved copy with its attached files and pictures. Once every session of a task is deleted, its [Sandbox](sandbox.md) goes too. The CLI's own history stays, and so do the copies of notes and materials its runs used, in irori's data folder. Conversations live in `~/irori/sessions` on this computer. Choosing a storage folder and searching conversation text are not available yet.

irori also keeps a log of what each run did, in `~/irori/logs` on this computer: a Markdown file for each conversation, named by the conversation's id and beginning with its title, with an entry for each run under a heading with its time. A conversation made with **Branch from here** is logged in the file of the conversation it was copied from. An entry holds the conversation and its CLI, the beginning of what was asked, how the run ended, the files it changed in your vaults and the files then in the conversation's work folder. Work the irori agent hands to a vault's agent is logged with the conversation that handed it. What a vault on an SSH host did is logged here as well: the host keeps it until this computer is connected to it. When a work folder is removed at its time, an entry names the files that went with it. irori writes the log itself, so it uses no CLI allowance, and deleting a conversation leaves its entries. Read it under **Log** of the Sandbox; the file also opens in any editor.

Attached files, and pictures an agent viewed or made, stay on this computer too. irori keeps up to 200 of an agent's pictures per conversation, 200 MiB in total, and removes the oldest beyond that.

## Edit and branch

Point at one of your messages and use the pencil, **Edit this message and go on from it**, to correct a sent message and send it again. Sending removes what followed it, and the conversation goes on from just before it. Only runs that changed files stay, folded under **Before redo**, where you can open and read them. You cannot edit a message while the conversation runs or has queued instructions.

**Branch from here**, beside **Completed** at the end of a run, copies the conversation up to there into a new conversation and opens it as a tab. The original stays as it was. The copy works in the same work folder as the original, so each sees the files the other leaves there, and either can change them.

Claude Code and Codex branch their own session from that point too. Other CLIs continue in a new session that receives the conversation so far. Files the agent changed are not restored; use Git to undo them if needed.

## Queues and resuming

Each conversation runs one instruction at a time, and several conversations can run at once. Instructions sent during a run wait in that conversation's queue. irori does not coordinate conversations running in the same vault: two that change the same file can overwrite each other. The instructions that wait are listed above the message box in the order they run, each with its access and **Cancel**.

When an instruction cannot wait, press **Send now** beside it in the queue. Claude Code and Codex take it at their next step without stopping the running work. An instruction with attached files, one whose skill, model or other choices differ from the run's, and any instruction on another CLI stop the run and are then sent.

A failed or stopped run pauses the queue, and the list says so, as in **2 paused**. Sending another instruction in that conversation or choosing **Resume sending** continues it, oldest first. Instructions survive a restart and wait, paused. If irori stopped just as you used **Send now**, the instruction is in the conversation instead, marked **May not have arrived**; irori does not send it again by itself, and **Send again** under it puts it back in the message box. A run whose completion could not be confirmed is never automatically repeated.

A native CLI session resumes only on the same computer, folder, and access mode. A change starts a new CLI session, which receives the conversation so far (your messages and the replies, without tool output). Older parts of a long conversation are left out.
