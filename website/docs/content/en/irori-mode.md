---
title: irori mode
description: See the workspace and ask for work that spans several vaults.
---

## See the whole workspace

Open **irori mode** from the left rail. **Sessions**, at the left, lists the sessions of every vault in the workspace.

- **Needs you**: what waits for your permission or an answer, what failed, and what holds its queue. **Done** follows it: what ended and you have not looked at. A Sandbox that is deleted soon stands here too, with the days left.
- **Working**: what runs now. Work that was handed on stands under the session that handed it.

Press a card to open its session in the conversation beside the list. A vault agent's session works there too: answer its question, ask for more, or stop it. The mark at the conversation's top left brings back the irori agent. The × on a card stops its run and takes it off the list; the conversation stays in the [history](conversations.md).

Hide the list with the button at its top or with `Ctrl+Shift+B` (`⌘⇧B` on Mac). Drag its edge to change its width, which is kept for the next time.

## Open files and web pages beside it

Choose **Files** at the top right to open a frame that lists the vaults as folders. A file you choose opens above the list. A file path in a reply and a workspace search result open there too. To change the file, choose **Edit in vault**.

**Web** opens web pages in the same frame. `Ctrl+Shift+P` (`⌘⇧P` on Mac) opens and closes the frame as well.

## Ask the irori agent

The irori agent is the entry point for work across vaults. For example: “Compare my research notes with the team's plan and prepare a memo for our next meeting.”

It splits the request and hands work to the relevant vault agents. Each one works as a **sub-session** of the conversation. The irori agent does not wait for them: its reply ends, and you can go on writing in the conversation while they work. When a sub-session ends, its report comes into the conversation as one row, which opens to its words, and the irori agent goes on by itself. That turn uses its CLI's allowance like any other. After twelve such turns in a row, it hands no more work until you write in the conversation.

Different vaults work at the same time; each vault takes one task of a conversation at a time. The conversation lists each sub-session with its state, and what one asks you appears there, where you can answer it. The stop button on a sub-session's row stops that one alone; **Stop** in the conversation stops its sub-sessions too. In a [routine](routines.md)'s AI step, the irori agent waits for the reports and goes on in the same step. Work handed to a [vault on an SSH host](ssh-hosts.md) runs on that host.

Choose **Work in** before the first message. Leave **Workspace** selected to add a vault or manage the workspace. To put the result in a particular project, select a Vault, Container or Corpus on this computer or an SSH host. A new conversation beside a vault defaults to that vault. The choice stays with the conversation. Start a new one to change it.

Temporary files live in a separate directory per conversation in the workspace or selected vault's work folder. **They expire after seven days of inactivity.** The irori agent keeps its own Schema and asks the destination agent to save deliverables.

For an SSH vault, the irori agent uses a temporary copy in the workspace on this computer and syncs it back after each run. Use ordinary files up to 64 MiB in total, 2,048 entries and 32 levels deep. irori keeps unsent files on this computer and stops if both sides changed.

If a reply points into work or a Markdown or HTML file links directly into work, irori asks once for a correction. If it cannot verify the corrected file, the run fails and irori protects the work folder from automatic cleanup.

## Manage instructions and conversations

The irori agent and the work it hands off to vault agents always use [**Full access**](agents.md#section-3). They can run commands and change files with your user account's permissions without asking for approval.

You can choose the irori agent's CLI and model and edit its [Schema](schema.md).

To ask a vault's agent yourself, open one of its sessions from a card and go on with it, or choose **New conversation** there. You can also ask it on the vault's own screen.

Use [conversations and history](conversations.md) to separate jobs. Each workspace keeps its own conversations. For a defined procedure, open the left rail's **Routines** button below irori mode and [run it](routines.md).

## Set up vaults and move in

The irori agent can also set up vaults: clone your GitHub repositories as vaults, create new ones, register existing folders and connect synced folders. It can change layers, names and categories, make workspaces, disconnect folders, and remove a vault while keeping its folder.

Moving in from Obsidian, orca, an editor or a plain folder? Tell it so. It looks at what you have and asks, a few questions at a time, whether each part should become a vault, a vault's materials, or stay out. It shows the plan in the conversation, waits for your yes, sets things up, and reports what came over and what did not.

irori asks you each time the irori agent registers an existing folder as a vault, connects a folder, changes a work folder, removes a vault or runs a routine. These procedures are in the irori agent's standard skills. A folder set up earlier gets the missing ones from **Add the standard skills** on the irori agent's screen.
