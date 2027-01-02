---
title: Sandbox
description: A place with a time limit where you and your agents work together. Take the results out to Knowledge or Contents.
---

## Tasks and their Sandbox

When an agent makes its first file in a conversation, the work becomes a **task**, and the task gets one **Sandbox**. It is in the frame at the right of a vault's screen, and you can open and edit its files too. A conversation that only answers questions has no task and no Sandbox.

A task is named from your first request. Choose **Rename** in **Sandbox actions** (…) to name it yourself.

When you open a page, it stands above the Sandbox in the same frame. Drag the line between them to change their heights. **Sandbox** at the top of the lane shows and hides it.

## Add a conversation to a task

The **+** beside a conversation's tabs starts a new conversation in the same task. All of them use the same Sandbox, so one can go on with a file another made.

You can also add a conversation you have begun, as long as it has made no file. Under **Sessions** on the [home](conversations.md#section-2), drag its row onto the task's, or choose **Add to a task…** in its **…** menu. From your next message it works in that task's Sandbox, and the agent is given the conversation so far. The task must be of the same vault, or of the same workspace for the irori agent's conversations. Add a running conversation once it has ended.

irori keeps a page for the agents that says what each conversation of the task was asked, what it answered and what it noted. You do not have to explain it again when you change conversations.

## Take a file out

An agent says at the start where its result will go. The place is shown at the right of the file.

- Choose **Take out** on a file to move it there. When it has no place yet, choose a vault and a folder.
- Or drag the file onto a folder in the explorer.
- **Take out elsewhere…** in the **…** menu changes the place.

A file you took out has a ✓ and opens where it is now. When the name is taken there, irori adds a number. In Contents you can choose a folder that is connected and can be changed.

## Close a task

**Close the task** lists the files still in the Sandbox. The agent proposes a place for each. Confirm or change them, then close. The agent then writes a summary of the work in the log. The proposals and the summary use your CLI's allowance.

The Sandbox stays until its time. Send another message to a conversation of a closed task, and the task opens again.

## When it is deleted

A Sandbox is deleted with its files **seven days** after its last use. Choose from 1 to 365 days in **Settings → Sandbox and logs**.

Two days before, the days left are shown in the Sandbox's frame, in irori mode's list and on the home. **Extend** counts the days anew; on the home it is **Extend the Sandbox** in the row's **…** menu. **Delete now** deletes it at once, after a confirmation. Deleted files cannot be brought back.

The conversations, the log and the files you took out stay. irori does not delete a Sandbox while a conversation is running there, or while it holds files an SSH host does not have yet.

## The log

**Log** in **Sandbox actions** shows what was done for the task, in order: what was asked, how each run ended, the files it changed, where results went, and the summary from when it was closed. The log is Markdown in `~/irori/logs` on this computer. Change the folder in **Settings → Sandbox and logs**.

## Where the files are

Each task's Sandbox is a folder of its own in the vault's work folder, normally `contents/work`. The explorer leaves it out of Contents. Change the work folder in **vault settings → Work folder**. When the irori agent works with **Workspace** at the center, its Sandbox is in the workspace's work place and in no vault.
