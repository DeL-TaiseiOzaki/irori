---
title: Vaults on SSH hosts
description: Show a vault that lives on a Linux machine you reach with ssh, and hand work to the agent that runs there.
---

## What it is for

A vault does not have to be on this computer. A vault on a Linux machine you reach with `ssh` (an SSH host) shows in a workspace beside your other vaults.

That vault's agent runs on the host, so code runs on the other machine while you talk to it and to your notes here. Its terminal opens on the host too. Its **Contents**, knowledge, Schema and settings change from the window as a vault's on this computer do, and each change is written to the files on the host. Its Git commits, pushes and pulls from the window too, run by Git on the host.

## Before you start

- irori uses this computer's `ssh` with its keys, agent and configuration. A jump host (`ProxyJump`) written in your ssh configuration is used as it is. When `ssh` asks for something while it connects, [you answer in irori's window](#section-4).
- The host runs Linux on x64 or arm64, with glibc 2.28 or later.
- The vault's agent runs on the host. Install the CLI you use there (Claude Code, Codex…) and sign in.

The first connection puts irori's own files under `~/.irori-host` on the host. The Node they run on (the official build, about 55 MB) is downloaded here and sent through the connection, so the host needs no internet access. Nothing is installed system-wide.

## Add an SSH host

Open **Settings → Where vaults live → SSH hosts**.

**A host written in your ssh configuration.** As VS Code's Remote-SSH does, irori lists the hosts your own ssh configuration names, under **Hosts in your ssh configuration**. Choose **Add** on one, and it is added under that name. With more than a few hosts, type in the field above the list to filter them by name, address or user.

irori reads `~/.ssh/config`, the files it includes and the system's file, and writes nothing there. `ssh` applies the configuration each time it connects, so what you change in the file later needs no change in irori. What is listed:

- Each name on a `Host` line, with the address, user and port `ssh` would use for it. Settings from a pattern such as `Host *` are counted in.
- Not a pattern such as `*.example.com` or `!name`: it says how to connect, not where. To use a host that only a pattern covers, add it by its destination.
- Not a host that only a `Match` line names.
- A file named by `Include` is read as `ssh` reads it. An `Include` written below a `Host` line belongs to that block: `ssh` reads the file only for the hosts the block matches, and uses no other host in it. Write `Include` at the top of the file.

**Any other host.** Choose **Add one by its destination**, enter a **Name** and the **Destination** (what you would type after `ssh`: `user@host`, or a Host of your ssh configuration), a **Port (optional)** if needed, and choose **Add**.

**Connect** connects a host in the list, **Edit** changes its name or destination, and **Remove** takes it off. Hosts are this computer's own record and are not part of the [environment saved on GitHub](settings.md#section-7).

## When a password or a verification code is asked

`ssh` may ask for something while it connects. irori shows the question in a dialog named **Connecting to (the host)**, in ssh's own words.

- **A password, a key's passphrase, a verification code (two-step sign-in)**: type it and choose **Send**. What you type is hidden; **Show what I type** shows it. It is handed to `ssh`, and irori does not keep it.
- **The key of a host you connect to for the first time**: check that the fingerprint shown is the right one, then choose **Continue**. `ssh` remembers the host's key and does not ask again.
- After a wrong answer `ssh` asks the same again, and the dialog says so.
- **Cancel** ends that connection. irori does not ask again by itself after that: it asks when you choose **Connect** (or **Retry** in the dialog that chooses a folder).
- Through a jump host, the jump host and the destination each ask.
- The words of a question are ssh's and the host's. Do not answer one you do not expect.

A first connection asks for one login only: irori's files are put on the host within that same login. To skip typing every time, add your key to ssh-agent, or on macOS and Linux share the connection with ssh's `ControlMaster`.

When irori reconnects by itself after a connection is cut (to collect a hand-off's report), it asks nothing. A host that needs an answer stays unconnected until you choose **Connect**.

## Add a vault

The host's **Add vault** opens a dialog that walks the host's folders. **From an SSH host** under **+** on the home, and **SSH host** where a vault is added, start the same way. There, a host of your ssh configuration can be chosen directly: irori adds it, connects and shows its folders in one step.

Choose a folder, or type a path starting with `/` in **Folder path on the host**, and choose **Make it a vault**. Like a folder on this computer, one that is not a vault yet gets `.irori/scope.json` and a `/contents/` line in `.gitignore`. A folder that is a vault already shows its name and layers, and **Register** is all it takes. A vault already registered here or on another host is refused: one vault, one place.

The new vault joins the workspace on show.

In [irori mode](irori-mode.md) you can also ask the irori agent: "make the folders under `~/projects` on gpu-box vaults" or "make a new vault called Lab on gpu-box". It finds the host and its folders with `irori hosts` (and adds a host with `irori hosts --add` when you ask), and registers a folder with `irori add --host`, makes a new vault (a Git repository with its first commit) with `irori create --host`, or clones a GitHub repository there with `irori clone --host`. Each waits for you to allow it, as on this computer. The vaults it makes join the workspace of the request.

## What you see

Its files, notes, search, backlinks, comments, properties, ontology, and Git status, history and diffs are read through the host.

The vault's panel names its host. When the host cannot be reached, **Connect** connects it again. **Take off the list** in the vault's menu takes it off this computer's list and leaves the folder on the host as it is.

## Change its Contents

The Contents of a vault on a host takes the same actions as a vault's Contents on this computer, both a Container's own files and the folders it connects. Each acts on the files on the host.

- **New note**, **New file**, **New folder**, rename, move, cut, copy and paste, **Copy path** and **Copy relative path**. **Copy path** gives the path on the host.
- Drag files or folders from this computer's file manager onto a folder in Contents, or choose **Add files…**, to upload them to the host.
- Notes and text files are edited and saved on the host.
- **Delete** moves an entry to the host's trash: `~/.local/share/Trash` in the home folder, or `.Trash-<uid>` at the top of another disk. When it cannot, irori asks before deleting it permanently.
- A copy pasted between it and a vault on this computer is carried through this computer.
- A file that opens in another application opens as a read-only copy in this computer's temporary folder, up to 2 GiB. Changes to that copy do not go back to the host.
- This computer's file manager cannot show a file on the host, so the menu offers **Download…** in place of **Show in Finder** on Mac or **Show in Explorer** on Windows. It copies the entry into a folder of this computer you pick and shows it there. Files and folders of its knowledge download too.

## Edit its knowledge

The knowledge (Knowledge_Base) of a vault on a host is edited as a vault's knowledge on this computer is. Each action acts on the files on the host.

- **Create note**, [daily notes](daily-notes.md), new folders, editing notes and [comments](comments.md). Edits are saved on the host.
- Renaming or moving updates the [links](links.md) to the note or folder, as on this computer, and its comments move with it.
- A deleted note goes to the host's deleted notes; bring it back with **Restore deleted notes** in the vault's menu. Other files and folders go to the host's trash.
- It moves into another vault on the same host. It does not move into a vault on another computer: copy it, then delete the original. A copy carries the files as they are, without rewriting the links in them.
- While the vault's agent runs, adding and editing go on as on this computer, and moving, renaming and deleting wait until the run ends.

## Change its Schema and settings

A vault on a host has its [Schema](schema.md) and its settings changed as a vault on this computer does. Each change is written to the files on the host, and the vault's agent there reads it from its next run.

- Edit the Schema's instructions (`AGENTS.md`), rules and skills, add or move a skill, and rename or delete a file of the Schema. A deleted file goes to the host's trash.
- In **vault settings**, change its name, category, icon and color, and each [layer](layers.md)'s name, folder and whether the vault has it. The settings are kept in `.irori/scope.json` on the host.
- Its **Work folder** is a folder on the host. Vault settings show which host it is on, and a folder of this computer cannot be chosen.
- **Take off the list** in vault settings takes the vault off this computer's list only; its folder stays on the host. While something runs on the host, wait for it to end.

## Commit and sync with Git

**Changes** works for a vault on a host as [Git does](git.md) for a vault on this computer. Git runs **on the host**, with the host's Git configuration, and **Changes** names it: "Git on (the host)".

- **Start Git**, staging (**Stage all** or one file), **Commit**, **Push**, **Fetch** in **More Git actions**, **Pull**, **Merge history**, resolving conflicts, and adding and fetching submodules.
- A remote is reached with the host's own configuration, SSH keys, credentials and `gh` sign-in, not this computer's. When a push or a pull is refused for its sign-in, set it up in the host's [terminal](#section-14).
- A commit's author is the host's Git configuration (`user.name` and `user.email` of `git config --global`). When the host has none, **Changes** says so and **Commit** stays off. **Set the author…** opens a dialog filled with this computer's author: check it and choose **Save** to write it to the host's Git configuration. Once set, **Change…** beside **Author** corrects it.
- When a pull or a merge changes `.irori/scope.json` on the host, the vault's name and the rest of its record show the new content.
- **Open on GitHub** opens in this computer's browser.
- What waits while the vault's agent runs is the same as on this computer.

Add a remote in the host's terminal with `git remote add`. **Publish to GitHub…** is not offered for a vault on a host.

## Connect folders of the host

A vault on a host connects other folders of **that host** to its Contents, as a vault on this computer connects folders of this computer (a Container too). Use this for data, checkpoints or another repository that lives on the same machine.

1. Choose the cloud connection button beside **Contents**, or **Cloud connection** in the vault's menu.
2. **Choose folder** opens a dialog that walks the host's folders. Choose one, or type a path starting with `/`, then **Choose this folder**.
3. Set the folder's name in Contents and whether its agent may edit it, then **Register and connect**.

The folder shows under Contents beside what the vault holds, and [changes from the window like the rest of its Contents](#section-7). A folder connected without editing allowed is read-only, as on this computer. The link is made on the host, inside the vault's folder, and the vault's agent there is given the folder: with editing allowed it may change it. When irori starts on the host again, it links the vault's folders again by itself.

A folder of this computer, a GitHub repository and Google Drive are not offered for such a vault. To bring work from this computer, use [irori mode](irori-mode.md).

## Talk with its agent

The vault agent's column works for such a vault as for one on this computer. A line above the conversation names the host: the agent runs **on the host**, in the vault, on the CLI installed and signed in there.

- Its conversations are kept on the host. The history lists them, and renaming, pinning, archiving, the trash, deleting, editing a message and copying a conversation work there.
- What its run asks, a permission or a question, is answered here.
- A file you attach is sent to the host with the instruction.
- If the connection is cut, the run goes on. While a run is going, irori reconnects by itself and shows what it missed.
- A path a reply names is a path on the host, so it is shown as text rather than opened.

## Hand work to its agent from irori mode

In [irori mode](irori-mode.md), the irori agent can hand the vault work too. When the irori agent hands it work, the vault's agent runs **on the host**, in the vault, as a sub-session of the irori agent's conversation. What it asks you shows in that conversation, and you answer it here. Stopping the conversation stops the run there.

The irori agent reads the vault when it needs to, with `irori ls`, `irori read` and `irori search`, and gives it a file with `irori send`, which puts it in the conversation's `incoming` directory in the vault's work folder. A handed task holds 30,000 characters; longer material goes this way.

If the connection is cut while an agent works, the run goes on. Its report waits on the host for a day, and irori collects it when the connection is back. With nothing running, no report waiting and no irori attached for fifteen minutes, what irori started on the host ends by itself.

## Terminal

The terminal of such a vault (``Ctrl+` ``, or **Terminal** in the lane header) runs `ssh -t` to the host and opens your login shell there in the vault's folder. It is a login of its own: if `ssh` asks for a password or a code, type it in the terminal.

## Things to know

- When you select an SSH vault as the center, irori sends the session's work files to that host after each run. The host administrator can read them. Only use data that belongs on that host.
- Text you or the irori agent send to a host, in an instruction, a task, an attached file or with `irori send`, stays on that machine and is readable by whoever administers it, as are the conversations and the CLI's records there.
- Not yet for a vault on a host: **Publish to GitHub…**, choosing its work folder, its agent's `irori` command, connecting a folder of this computer, a repository or Drive, and routines.
- On another computer where the environment is restored, such a vault shows as unavailable until its host is added there.
- The log of what each run did is kept where the conversation is: for the vault's own agent on the host, in irori's data there, and for the irori agent on this computer.
