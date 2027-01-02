---
title: AI agents
description: Ask local CLIs to read and revise notes, and see what agents reach and can do in irori.
---

## Choose a CLI

irori runs Claude Code, Codex, or the Antigravity CLI (`agy`) using the CLI and authentication on your computer. Install the CLI first, in a terminal or with **Install** under **CLIs on this device** in the [settings](settings.md#section-4), and sign in to it, in a terminal or with **Sign in** in the same place.

Choose a CLI at the top of the AI panel. The button under the instruction box shows the model in use. Open it to choose a model and effort for that conversation. Model options come from the installed CLI. Each CLI's version is under **CLIs on this device** in **Shared** of the settings, where it can also be installed and updated.

Where Claude Code or Codex has further accounts on this device (added under **CLIs on this device**), the same menu chooses the account the conversation runs with, and the button names a further account in use. A conversation keeps its account until you change it. Changing it in the middle starts a new session of the CLI under the other account, and irori gives that session what was said so far (of a long conversation, the most recent part). A new conversation starts with the account its vault was last used with, and its menu shows that account before you send anything. The models and the `/` list offered are the chosen account's. Work the irori agent hands to a vault agent runs with the account of the conversation that handed it, and a routine's agent step with the CLI's own. A vault on an SSH host runs its host's CLI, so its conversations offer no account.

In **Vault settings → New vault agent conversations**, set a starting model and effort for each CLI on this device. **Last choice** follows the last selection in this vault, starting with the CLI default. To start each new conversation the same way, choose **Fixed**, then a model and an effort where supported. Existing conversations and the irori agent keep their own choices.

## Ask a vault agent

The vault agent is optional. Turn it on in **Settings → Agents → vault agent**. While it is off, the AI panel beside a note is the irori agent, and hand-offs from the irori agent and routines still run a CLI inside the vault, with the vault's agent configuration. While it is on, the mark at the start of a column's header switches that column between **vault agent** and **irori agent**. irori shows a vault agent by its vault's name, such as “Research agent”. A vault named “irori” would read as the irori agent, so give it another name.

Open a note, write a request in the AI panel, and send it. The vault agent works with that vault's Schema and the selected note.

Try “Extract the decisions from these meeting notes” or “Read the materials and write a note with sources.” Review the text and [Git diff](git.md) afterward. Agents in different vaults can run at the same time.

## Check access

The **irori agent** and work it hands off to a vault agent always use **Full access**. They run commands and change files without asking for approval.

For conversations you start directly with a **vault agent**, choose **Access for new vault agent conversations** under **Shared** in [settings](settings.md). The default is **Standard**. Claude Code and Codex ask when needed and the Antigravity CLI allows edits automatically. To change the current conversation, choose **Access** in the same menu as the model. The button indicates full access when it is on. Your choice applies only to that conversation and stays in effect after a restart.

In full access an agent reaches anything your user account can read or write. Through the `irori` command a vault agent reaches its own vault only, but that limit does not apply to the CLI's own tools. A read-only connection is read-only only to irori and to file edits by Claude Code and Codex in standard access; full access, shell commands, the terminal and other CLIs can still write there. A conversation in full access also uses configuration that runs without asking, such as hooks, MCP servers, plugins and project settings, without a question, and its log names what it used. A conversation in standard access asks about such configuration the first time and again after it changes.

What an agent reads, notes and connected folders alike, is sent to that CLI's AI provider.

Permission requests and questions appear in the panel. Review and answer them there. Choose **Stop** to end work in progress.

## Continue working

Instructions sent while an agent is running enter its queue. See [conversations](conversations.md) for ordering and resuming.

Keep reusable instructions as [Schema skills](schema.md). Give work across vaults to the [irori agent](irori-mode.md). To hand work to a vault agent from an external CLI or local MCP tool on this computer, see [External tools (irori-cli)](external-tools.md).

## Write an instruction

The instruction box takes up to 32,000 characters.

Choose **Reference** in the vault agent to inspect the open note or search this vault for another note by its name or text. Check the candidate’s heading and excerpt, then choose **Add as reference** to include the file in your request.

Type `/` in an empty instruction box to list what the CLI offers in this folder. Claude Code lists its commands and skills and runs them as in its terminal. Codex lists its skills with `/compact`, which summarizes the conversation so far, and `/review`, which reviews the uncommitted changes or follows the words after it; `$name` in your words also uses a Codex skill. Choose with the arrow keys and Enter, or keep typing to narrow the list. Other CLIs show no list.

**Attach files** (the paperclip) adds files to an instruction, up to 10 of 25 MiB each. You can also drop files on the instruction box or paste an image, and send files without any words. Every CLI is told where each file is; Claude Code and Codex also see images as pictures. Pictures you send show under the message; press one to see it large. Attached files are kept on this device and deleted with their conversation.

**Dictate** (the microphone) starts the system's dictation in the instruction box: dictation on macOS, voice typing on Windows. irori records nothing itself. It is not offered on Linux.

## Answers and files in replies

When an agent asks a question, each option shows what it means. A question that takes several answers shows checkboxes, and **Other** takes an answer in your own words where the CLI allows one. A single question with one answer is sent as soon as you choose an option. Questions from MCP servers reach you the same way through Claude Code and Codex.

Choose a file path in a reply to open the file. A path with a line, such as `note.md:12`, opens at that line. A bare name such as `topic.md` is looked for in the workspace's vaults, their connected and work folders, and the irori agent's folder; when several files match, each is offered. A file irori cannot show, such as a program or an archive, is shown in its folder in the system's file manager rather than opened. A path outside those folders says it was not found.

A picture or HTML page on a line of its own in a reply is shown right there. A page named inside a sentence gets a card under the paragraph; press it to open the page. When a reply writes out a whole page as HTML, press its card to see it large and switch between **Page** and **Source**. **Save** keeps it as an `.html` file beside the note the message was about, or where your new notes go. Pictures on the web stay links. See what a page can do under [HTML pages](files.md#section-5). Pictures the agent viewed or made show small under their step in the [work details](conversations.md).

A run ends with the files it changed and the lines added and removed. Press one to see its diff, and **Open the file** there to go to it. Files another program changed during the run are listed too. In a vault without Git, only the files the CLI reports are listed.

**Undo** under those files puts the listed files back as they were before the run, and **Apply again** puts the run's result back. A file another program changed during the run goes back with them (a note saved in irori does not). A file changed since the run, or one whose earlier content is not known, is left alone, and the button then says how many it means, as in “Undo 2 of 3”. What the files held before a run stays on this device for 30 days.

The note and references a message was about stay under it. Press one to open it.

## The `irori` command and the work folder

A vault agent has the `irori` command for its own vault. With it, the agent moves or renames notes, with the links into them and their comments following, and puts notes in irori's trash. It leaves [comments](comments.md) for you, signed with its name, and resolves them. It updates the indexes and changes the vault's name, category, color, icon, layers, connected folders and work folder. irori asks you before an agent connects a folder or changes the work folder.

Registering, grouping and removing vaults and starting routines stay with the [irori agent](irori-mode.md). Secret values, reviewing routines, accounts and updates stay with you.

Agents keep temporary files in a directory per conversation in the vault's work folder, normally `contents/work`. The explorer hides this folder. Open it or choose a different folder in **vault settings → Work folder**. Managed session directories expire **after seven days of inactivity**. Keep deliverables in Knowledge or Contents.
