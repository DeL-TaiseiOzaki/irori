<div align="center">

<img src="assets/irori-icon.png" alt="" width="112" height="112">

# irori

**IDE for Second Brain**

A desktop app that brings together the notes where your knowledge lives and the local AI agents that carry the work forward.

[日本語](README.md) | **English**

<a href="https://del-taiseiozaki.github.io/irori/"><img src="https://img.shields.io/badge/%E2%AC%87%20Download-irori%20for%20Windows%20%26%20Mac-c2410c?style=for-the-badge" alt="Download irori"></a>

[![Release](https://img.shields.io/github/v/release/DeL-TaiseiOzaki/irori?include_prereleases&label=release)](https://github.com/DeL-TaiseiOzaki/irori/releases)
[![CI](https://github.com/DeL-TaiseiOzaki/irori/actions/workflows/app.yml/badge.svg)](https://github.com/DeL-TaiseiOzaki/irori/actions/workflows/app.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64-lightgrey.svg)](#download)

[Download](https://del-taiseiozaki.github.io/irori/) ·
[Documentation](https://del-taiseiozaki.github.io/irori/docs/en/) ·
[Release notes](https://github.com/DeL-TaiseiOzaki/irori/releases) ·
[Getting started](#getting-started) ·
[Feedback](#feedback) ·
[Contributing](#contributing)

<img src="docs/images/readme/en-note-and-ai.png" alt="irori with a vault's files (Schema, Knowledge, Contents) on the left, a note in the middle and the AI panel on the right." width="860">

</div>

---

irori is a **knowledge IDE / ADE** for work that starts from Markdown notes.

Open a folder of notes as a **vault** (a knowledge base, formerly a hibachi) to edit notes, read materials, keep history in Git and reach Google Drive files in one window. Then run the **Claude Code, Codex or Antigravity CLI** already installed on your computer inside that vault, and ask it to carry the note forward.

Your notes are always ordinary Markdown files in your own folder. The agents use each CLI's own sign-in and settings, so irori needs no account or API key of its own. What an agent reads, notes and connected folders alike, is sent to that CLI's AI provider.

## Download

Run one line to install irori without a security prompt and open it. It fetches the published file and installs it only if its SHA-256 matches.

```powershell
# Windows (PowerShell)
irm https://irori-ai.com/install.ps1 | iex
```

```sh
# Mac (Terminal)
curl -fsSL https://irori-ai.com/install.sh | sh
```

You can also get the same files from the **[download site](https://irori-ai.com/#download)**.

| Platform                  | File              |
| ------------------------- | ----------------- |
| **Windows 11** (x64)      | Installer `.exe`  |
| **macOS** (Apple silicon) | Disk image `.dmg` |

- irori is a **testing preview** without a distribution signature, so the system asks about a browser download.
  - Windows warns that the publisher cannot be verified.
  - macOS blocks the first launch. Open **System Settings → Privacy & Security** and press **Open Anyway** once.
- Once installed, irori tells you when a new version is out. Press **Update and restart** to update.
- Windows on ARM and Intel Macs are not supported. On Linux, run from source ([development guide](docs/DEVELOPMENT.md)).

## Getting started

On first launch a **setup guide** takes you as far as one vault ready to use, almost entirely by clicking.

1. **Choose a language.** 日本語 or English.
2. **Choose whether to use Git.** If unsure, choose **Start without Git**: notes are kept in a folder, and **Start Git** in the vault's **Changes** begins a history later. **Use Git** shows a check of Git, GitHub and the commit author. Without Git, install [Git](https://git-scm.com/downloads) and press **Check again**. You can sign in to GitHub on the same screen (optional).
3. **Set up the vault.** **Create new** fills in a name (My notes) and a place (`~/irori`), so **Create and start** is all it takes. Signed in to GitHub, it can also create a private repository. **Clone from GitHub** (pick one of your repositories) and **Open a folder** are the other choices. The vault opens as a workspace.
4. **Write, then ask.** Open a note, write, and choose **Agents** in the lane header to hand the next step to an agent. To use AI, install and sign in to the CLI you want (`claude` / `codex` / `agy`). Writing notes needs no CLI.

**Set up later** closes the guide, and **Guided setup** on the start screen opens it again. Adding more vaults, restoring the environment from another device and combining vaults into a workspace happen on the start screen.

## Features

**Vaults and workspaces**

- A vault is organized as **Knowledge** (notes) and **Contents** (materials). Turning the vault agent on (**Settings → Agents → vault agent**) also shows **Schema** (instructions and skills for AI).
- Each vault chooses the layers it has (**vault settings → Layers**): Schema + Knowledge + Contents for a knowledge base with its materials, Schema + Knowledge for notes alone, Schema + Contents for a workspace for code or other work, whose own files show in Contents (a repository of code is a vault as it is). A layer left out is not shown, and no file moves.
- Open up to three vaults side by side. Each lane header controls **Files**, **Page**, **Agents** and its own terminal. Narrow lanes show icons with tooltips.
- **irori mode** (formerly the Overview) shows the workspace's vaults on the vault map or side by side. Search also runs across every vault. Its **Files** layout reads any vault's files with the irori agent's columns still beside them; paths in a reply and search hits open there too, and **Edit in vault** takes a file to its vault for editing. Every irori agent column closes with its ×, and closing the last hides the agents. The header's **Main** and **Agents** (Ctrl/⌘+Shift+P and Ctrl/⌘+Shift+A) hide and show the main part (the map, the files…) and the irori agent.
- **Vaults on SSH hosts**: add a Linux machine you reach with `ssh` under **Settings → SSH hosts**, and a folder there joins a workspace as a vault. A host written in `~/.ssh/config` is chosen from a list by its name, as with VS Code's Remote-SSH. Its Contents, Knowledge, Schema and settings change from the window as on this computer, and Git runs on the host. In irori mode the irori agent hands its agent work with `irori call`; that agent runs on the SSH host, and so does the code it runs. Its permission requests and questions come to irori on this computer. A run goes on if the connection is cut, and irori collects its report once it is back. irori uses this computer's own `ssh` with its keys and configuration, jump hosts included. When it asks for a password, a key's passphrase, a verification code (two-step sign-in) or whether to trust a new host's key, you answer in irori's window; what you type is handed to ssh and not kept. The CLI you use (Claude Code, Codex…) must be installed and signed in on the host.
- The Knowledge and Contents lists work like Explorer or Finder. A right click or the ⋯ menu makes folders and files of any kind, brings in files from elsewhere, and renames, moves or deletes. What is deleted in Contents goes to the system trash; in a folder a sync app keeps, the sync app passes the deletion to the cloud and to anyone it is shared with. Drag to move; drop files or folders from Finder or Explorer to add them. In Knowledge, links follow what moved. The list follows the file open on the page: however it was opened, from an agent's link, a note's link or search, its folders open and its row comes into view.
- Copy, cut and paste files and folders from the right-click menu or with Ctrl/⌘+C, X and V. A taken name keeps both (`name 2`), and a note copied within Knowledge still links where the original did. Files copied in Finder or Explorer paste in too.
- Each vault has its own name, category, icon and colour. The same sheet removes a vault, keeping its folder or moving it to the trash. Either way, the vault's search index, deleted notes, drafts, conversations, captured materials and routine records stay in irori's data folder.

**Notes**

- A what-you-see Markdown editor that saves automatically. Pasted or dropped images go to `_assets/` in the note's folder and show where they were added. Obsidian embeds `![[image.png]]` (`|300` for a width) show too. A click on an image shows it full size.
- Follow relative links and list the notes that link here (backlinks). Renaming or moving a note rewrites the links to it.
- **Today's note** opens at a set place, from a set template.
- Open files become tabs. **Open beside** splits the page into up to four columns, each with its own tabs. The column you click is the one you edit; the others show what is saved. Each vault keeps its columns and tabs.
- CSV opens as a table.
- The ontology — the page types and relations a vault declares — opens as a diagram and tables, with a list of the pages that differ from it.
- **Ctrl/⌘+F** (or **Find in file** under "…") finds words in the file on show: a note (inside its code blocks too), code, a CSV table, a PDF, Word, PowerPoint and a spreadsheet (every sheet). Case and full-width letters do not matter. Enter (or F3) goes to the next one, Shift+Enter to the previous one and Esc closes the bar; in a note, closing it selects the words found.

**AI agents**

- **External tools**: create a private connection in **Settings → Agents → External tools** for [irori-cli](https://github.com/DeL-TaiseiOzaki/irori-cli) or a local MCP client. Choose local vaults and whether it can request native-agent work; inspect results or revoke the connection there ([setup and scope](docs/EXTERNAL-TOOLS.md)).
- **Remote control**: turn it on in **Settings → Agents → Remote control** and pair a phone or tablet with a QR code. From its browser, follow vault agent conversations, send instructions, answer permission requests and questions, and stop runs. It connects through irori's relay from any network, every message is encrypted with the device's own key so the relay cannot read it, the [irori app for Android](https://github.com/DeL-TaiseiOzaki/irori-mobile) works the same way, and a device can be removed at any time ([use and security](docs/REMOTE-CONTROL.md)).
- The AI pane beside the page holds any number of conversations side by side and widens freely. Hide the page to show only the agents.
- **vault agent** (a vault's AI, optional): Claude Code, Codex and the Antigravity CLI start inside a vault, with that vault's Schema loaded. A Schema the folder already had is loaded too: skills in `.claude/skills`, `.codex/skills` and `.agents/skills`, instructions in `CLAUDE.md`, `GEMINI.md` and `AGENTS.md`, and rules in `.claude/rules` and `.agents/rules` reach all three CLIs whichever one they were written for, and the settings edit each where it is kept. Several vault agents can run at once. Pick a model from the list the installed CLI gives, and a effort that model takes. The model and level are chosen per conversation: changing them in one leaves the others as they are, and a new conversation starts with those last chosen for its CLI in that vault.
- **irori agent** (formerly "your AI"): in irori mode, ask for work that spans vaults, on any of these CLIs. It splits the request by vault and hands each part to that vault's agent with `irori call`, on every CLI; the vault agent runs inside its vault with that vault's Schema. It reports back. It always runs in full access and asks for no permission, and its own Schema is edited with the same settings. What keeps the irori agent's writes to its own folder and the work folders is a hook on Claude Code's file-editing tools only; shell commands and other CLIs are not limited by it.
- **irori's actions for agents too**: the irori agent and vault agents use the `irori` command to move notes (links and comments follow), use the trash, comment, update indexes and set up a vault, as you do on screen. Through the `irori` command a vault agent reaches its own vault only. That limit is the command's: in full access the CLI's own tools reach anything your user account can. Connecting a folder, changing the work folder, adding or removing a vault and running a routine ask you each time an agent requests them.
- **Moving in from another tool**: if you used Obsidian, orca or an editor, tell the irori agent you want to move in. It looks at your Obsidian vaults and folders, asks which become vaults, Knowledge or Contents and what to do about Git and workspaces, then sets them up as agreed.
- A new conversation starts in standard access, where permissions follow each CLI's settings (Claude Code and Codex ask when needed; Antigravity CLI allows edits on its own). Switch to full access where the CLI offers it. Access belongs to each conversation: one you switch keeps that access for its later instructions, after a restart too, and other or new conversations do not take it. To start every new conversation in full access, choose it under **Settings → Agents → Shared → Access of a new conversation** (routines follow each step's setting). The irori agent, and the work it hands a vault agent with `irori call`, always run in full access where the CLI offers it and ask for no permission, since your request is the permission; questions still come to you.
- **A quiet window**: the window shows what a note and a conversation need. A conversation's model, effort and access are chosen in one menu, opened from a button under the instruction box that names the model in use and says so when the conversation is in full access. Sharing human-written lines, **Add a column**, the branch and the version join the window only when turned on under **Settings → Display → What the window shows**. **Show all** puts them all there at once. The menu's model and access, and the skill picker, can be turned off on the same page. Each CLI's version is under **Settings → Agents → Shared**.
- Each vault and the irori agent keep any number of whole conversations on this PC, with **新しい会話** and a **履歴** list (rename, pin, archive, delete). Instructions can be queued while an agent works, and survive a restart. **今すぐ送る** (send now) on a queued instruction sends it without waiting: Claude Code and Codex take it into the running work without stopping, other CLIs stop the run first. A sent message can be edited and the conversation continued from it (**この指示を編集してやり直す**), and **ここから分岐** at the end of a run copies the conversation up to there into a new one. Claude Code and Codex branch their own session too; other CLIs, and any new session, receive the conversation so far ([CONVERSATIONS](docs/CONVERSATIONS.md)).
- Every conversation run through irori on this PC, with any CLI, is kept in one JSONL format as `~/irori/sessions/<conversation id>.jsonl` and nowhere else: its details on the first line, its events after it. Conversations kept in the data folder up to 0.3.28 move there at start, and the old folders go. The irori agent and every vault agent list them with `irori sessions` and read one with `irori sessions <id>` ([ADR 081](docs/decisions/081-session-files-for-every-agent.md)).
- Attach files to an instruction (paperclip, drop, or paste an image); agents see images as pictures. The microphone starts the system's dictation. An agent's questions show as choices ([ADR 032](docs/decisions/032-chat-attachments-dictation-questions.md)).
- Choose **Work in** before the first message to the irori agent. New conversations default to **Workspace** in irori mode and to the vault in its dock. For an SSH vault the CLI works on a workspace copy and syncs it back after each run. The choice stays with the conversation. The irori agent keeps its own Schema.
- Agents keep temporary files in a folder per conversation under the workspace or vault work folder. Managed session folders expire **after seven days of inactivity**. Save deliverables in Knowledge or Contents. Failed synchronization and unverified corrections to temporary links suspend cleanup. Open or change a vault's work folder (by default `contents/work`) from its settings ([ADR 097](docs/decisions/097-session-work.md)).
- A file path in a reply is a link: click it and the file opens on the page, at its line when one is given. Paths in inline code and the file links Claude Code and Codex write both work.
- **Routines**: open **Routines** in the left rail, between irori mode and the vaults, to make a routine in a form, manage secrets, and run a job you defined with one button. A routine is a folder with `routine.yaml` (in the irori agent's `routines/` or a vault's `.irori/routines/`) that lists programs to run and instructions for agents, in order. A routine made or changed outside irori shows its files for review before it runs. Secrets are sealed with this user account's operating-system keystore and given only to the program steps that name them. irori does not hand them to agents, but cannot stop a program running as the same user, an agent with a shell in full access included, from reading them ([ROUTINES](docs/ROUTINES.md)).

**Materials**

- PDF, Word (.docx), PowerPoint (.pptx), spreadsheets such as Excel (.xlsx/.xlsm/.xls/.ods), images and videos (.mp4/.m4v/.webm/.mov) open in the window, without switching apps. They are view only; edit them in their own app.
- HTML files (.html/.htm/.xhtml) open as a page, and **Source** at the top switches to editing; unsaved edits show in the page too. The page's scripts run only inside the page. It loads files of the same vault, and libraries and fonts written in the page from common CDNs, and has no other network access. A web link in the page opens in the browser when clicked ([ADR 105](docs/decisions/105-pictures-and-pages-in-the-conversation.md)).
- **Web pages** in the left rail opens pages such as Slack, your mail or Notion beside the agents. **Hand to the …** puts the selected text, the page's text, a screenshot or the address in the box of the vault agent or irori agent next to it. Nothing is sent until you send it. **Let it read this page** in the same menu lets the agent read the page itself with `irori page` while the tab stays on that site ([ADR 101](docs/decisions/101-an-agent-reads-a-page-the-person-allowed.md)). It cannot read a page you neither handed over nor allowed. Sign-ins stay in irori on this device, apart from your browser's ([ADR 100](docs/decisions/100-web-pages-beside-the-agents.md)).
- Connect a folder that Google Drive, Dropbox, Box, iCloud or OneDrive keeps in sync as a vault's Contents. An editable connection can be changed by irori and by agents, and the sync app syncs what they write. A read-only connection is read-only to irori and to file edits by Claude Code and Codex in standard access; full access, shell commands, the terminal and other CLIs can still write there. For Google Drive, use [Google Drive for desktop](https://www.google.com/drive/download/). A folder whose drive gets ready after irori starts connects by itself once it appears.

**Records and tools**

- The **Changes** tab shows diffs, commits and history. irori never force-overwrites and never stashes on its own.
- Choose **Terminal** in a lane header to open a shell in that vault's folder at the bottom of the lane. ``Ctrl+` `` toggles the focused lane's terminal. A right click copies, pastes and selects all. On Windows and Linux, Ctrl+C copies the selection (with nothing selected it still interrupts) and Ctrl+V pastes; on macOS, ⌘C and ⌘V.
- Whether the file lists show hidden files and folders, those whose names begin with a dot such as `.env` and `.gitignore`, is chosen under **Settings → Display → File lists** (shown at first). Turned off, they only leave the lists; the files stay as they are.
- Switch the theme (Match system, Hearth, Light, Dark), the Markdown font, a note's side margins (Standard, Small, Minimal) and the interface language (日本語 / English).

<div align="center">
<img src="docs/images/readme/en-overview.png" alt="irori mode: the irori agent beside three vaults on a map, with its own panel on the right." width="860">
</div>

## Project status

irori is a **testing preview**. Changes merged into `main` are published as a preview right away.

- Acceptance on real Windows 11 and macOS devices is ongoing: installation, Japanese input, CLI integration and Google Drive. Start with a disposable folder or a copy.
- Distribution signing (Windows signing, Apple Developer ID and notarization) is not in place yet.

Each version's changes and checks are in its [release notes](docs/releases/); [STATUS](docs/STATUS.md) says where each kind of record is kept, and [ACCEPTANCE](docs/ACCEPTANCE.md) what has been confirmed.

## Feedback

- Report problems and requests in [GitHub Issues](https://github.com/DeL-TaiseiOzaki/irori/issues).
- Include the version shown under **Settings → Updates**, your OS and the exact message.
- Do not post note contents, credentials or OAuth URLs.

## Contributing

Running from source, verification and the design records are in the **[development guide (docs/DEVELOPMENT.md)](docs/DEVELOPMENT.md)**.

```sh
git clone https://github.com/DeL-TaiseiOzaki/irori.git
cd irori
npm ci
npm run setup:electron
npm run build
npm start
```

- Requires Node.js 24.15 or later (24.x), or 26 or later.
- The contributor contract is [AGENTS.md](AGENTS.md).
- To continue development, start from [HANDOFF](docs/HANDOFF.md).

## Related projects

- [irori-cli](https://github.com/DeL-TaiseiOzaki/irori-cli): the standalone CLI, stdio MCP server and local packages for calling irori from external tools on the same computer.
- [irori-template](https://github.com/DeL-TaiseiOzaki/irori-template): the recommended template for a vault (knowledge base) used in irori.

## License

[MIT License](LICENSE). Dependencies follow their own licences ([THIRD_PARTY_NOTICES](docs/THIRD_PARTY_NOTICES.md)).
