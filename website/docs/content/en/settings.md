---
title: Settings
description: Open display, agent, routine, SSH host, and account settings one part at a time, and save your environment on GitHub.
---

## Finding a setting

Open **Settings** in the app to see its parts listed at the left, in framed groups. Choose a part to show only its settings on the right. Under each part's name is its current value, such as the theme and font or whether the vault agent is on. The part you had open shows again the next time you open the settings.

| Group | Part | What it sets |
| --- | --- | --- |
| Display | Language and theme | The interface language and the theme |
| Display | Notes | Markdown font, text size, line spacing, side margins, code assistance, folding properties |
| Display | File lists | Show hidden files |
| Display | What the window shows | The items on the window, such as access, model and branch |
| Display | Layout | Reset panel sizes and workspace layout |
| Agents | Shared | Access for new vault agent conversations, the shared Schema and the CLIs on this device |
| Agents | irori agent | Its Schema folder and screen |
| Agents | vault agent | Vault agent availability, model and effort for new conversations, and each vault's Schema |
| Agents | Sandbox and logs | The days until a Sandbox is deleted, and the folder of the logs ([Tasks and the Sandbox](sandbox.md)) |
| Agents | External tools | File access and agent requests for local CLI and MCP tools, and recent jobs ([External tools (irori-cli)](external-tools.md)) |
| Agents | Remote control | Control from a phone, paired devices ([Remote control (phone)](remote-control.md)) |
| Automation | Routines | The JavaScript and Python runtimes |
| Automation | Terminal | The default local shell |
| Where vaults live | SSH hosts | The SSH hosts that hold vaults ([vaults on SSH hosts](ssh-hosts.md)) |
| Account and updates | Account, Updates | Signing in to GitHub, the Git author, the environment saved on GitHub, and app updates |

Type a label in English or Japanese into **Filter settings**. For example, **.env** opens **File lists**, **Version** opens **What the window shows**, and **Restore environment** opens **Account**. The home also offers **Updates**. Display preferences apply to other windows on this device as soon as they are saved.

## Language, theme, and notes

Under **Language and theme**, select **日本語** or **English**. This changes irori's interface text. It does not translate your notes or AI instructions. Choose the theme from **Match system**, **Hearth**, **Light**, or **Dark**. On first launch, the setup guide opens in English and asks you to choose a language. After leaving the guide, you can also switch languages at the foot of the home.

Under **Notes**, choose the Markdown font (system, sans-serif, rounded, serif, textbook, or monospace), the text size (14 to 20 px), the line spacing, and the side margins. The sample at the top shows each choice at once. Display changes do not alter the Markdown files.

**Code assistance** applies to source editors and Markdown code blocks. **Fold properties** applies to all pages. Changes made on a page also appear in settings. **Note folder and daily notes** opens the [current vault's note settings](daily-notes.md).

**File lists → Show hidden files** includes files and folders beginning with a dot, such as `.env` and `.github`, in the tree and on the vault home. It starts on. Turning it off leaves the files on disk.

**Layout → Reset sizes** restores panel widths, section heights and terminal height across all windows. **Reset layout** brings the current workspace back to one lane showing the focused vault's tree and page, and puts the columns back in their usual order, which every vault on this device shares. Open files and conversations are kept, and your files and the **What the window shows** switches stay as they were.

Use **English / 日本語** at the top right of this site to open the corresponding section in the same article. The site's theme is independent of the app's settings.

## What the window shows

irori's window shows what a note and a conversation need. A conversation's model, effort and access are chosen in one menu, opened from a button under the instruction box. Changes to **What the window shows** take effect immediately.

| Where | Item | At first | While it is off |
| --- | --- | --- | --- |
| Instruction box menu | Access | On | New vault agent conversations use the choice under **Shared**. Full access always stays visible |
| Instruction box menu | Model and effort | On | Uses the conversation's choices or the defaults for new conversations |
| Instruction box | Skill | On | No skill goes with a request |
| Instruction box | Share human-written lines | Off | The agent receives no information about which lines you wrote |
| Column header | Add a column | Off | The button for adding another conversation column is hidden |
| Side pane | Sessions in irori mode | On | **Sessions** in irori mode is hidden |
| Side pane | Sandbox | On | The [Sandbox](sandbox.md) is hidden; the files in it stay |
| Status bar | Branch | Off | — |
| Status bar | Version | Off | **Updates** names it |

Each lane header always offers **Files**, **Agents**, **Page** and **Terminal**. Its **Sandbox** is the switch above: press it to show or hide the frame. The terminal opens in that vault's folder. ``Ctrl+` `` toggles the focused lane's terminal. Once the irori agent is set up, the title bar in irori mode, Routines and the irori agent screen opens a separate terminal in the agent's folder. It keeps running while you visit a vault. For a vault on an SSH host it is `ssh` to that host, in the vault's folder there ([vaults on SSH hosts](ssh-hosts.md)).

**Show all** puts every item on the window, and **Back to default** returns to the list above. The choice is part of the environment saved to GitHub.

## Agents

Use **Shared** to check CLI availability, access and the shared Schema. The **irori agent** works across a workspace. Each vault has its own **vault agent**.

Under **Shared → Access for new vault agent conversations**, choose **Standard** (the default) or **Full access**. The change applies to new vault agent conversations on this device. Existing conversations keep their access.

**The irori agent always has full access**, including in routines. With full access the agent can run commands and change files without asking, with all the permissions of your user account. Vault agent routine steps use the access selected for each step.

Open **Shared Schema** for the instructions, skills, rules and hooks available to all agents ([Schema settings](schema.md)).

**CLIs on this device** lists Codex, Claude Code and the Antigravity CLI, each with its version or as not found, and one button:

- **Install**, on a CLI that is not found, runs the installer its vendor publishes, the same one the vendor's website gives for a terminal. The CLI lands where that installer puts it (`~/.local/bin` on macOS and Linux), so a terminal finds the same one. irori keeps no copy of its own. On Windows, Claude Code's installer puts it in `%USERPROFILE%\.local\bin` without adding that folder to your Path: irori looks there too, and a terminal outside irori finds it once the folder is on your Path.
- **Update**, on a CLI that is found, runs the CLI's own update (`claude update`, `codex update`, `agy update`). A CLI that npm installed is updated with npm, and one that Homebrew installed with `brew`.

Hold the pointer over a button to see the command it runs. While it works the button says so, and the other CLIs' buttons stay available. When an update ends, the row says whether the version changed. If the installer or the update fails, its own message is under **Details** below the row. A CLI that is installed but does not start reads **Does not start** and is offered **Update**. Quitting irori while an installer or an update runs asks first.

A CLI that WinGet or the system's package manager (apt, dnf, apk) keeps, or that is in a folder your account may not change, has no **Update** button. Update it the way it was installed.

A CLI that says whether an account is signed in has a second button. **Sign in**, on a CLI that reads **Not signed in**, starts the CLI's own sign-in: your browser opens its vendor's page, and the row changes when you have signed in there. irori takes no part in it and reads nothing the CLI prints. While it waits you can **Stop** it; after five minutes it stops by itself. **Sign out** runs the CLI's own sign-out, once no conversation is running that CLI. If a sign-in fails, **Details** shows the command to run in a terminal, where the CLI says why. Signing in with a pasted code, with a key or by the CLI's other ways, and signing in on an SSH host, are done in a terminal.

Claude Code and Codex can have further accounts beside their own. Open **⋯** at the end of the CLI's row, choose **Add an account** and give it a name. The account appears under the CLI by that name with its own **Sign in** and **Sign out**, and **⋯** on its row renames or removes it; removing asks once first. If its sign-in or sign-out fails, the command under **Details** names the account's folder, so that run in a terminal it acts on this account and not the CLI's own. On macOS and Linux the command is written for bash, zsh and `sh`; on Windows for PowerShell, and Command Prompt and Git Bash refuse it. Its buttons show no command when you hold the pointer over them. A further account is an empty folder in irori's data that the CLI is given as its configuration folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). What the CLI keeps for it (its sign-in, its sessions, its own settings) is apart from the CLI's own account, the one a terminal uses, and none of your own CLI settings are copied there. The Schema of irori and of your vaults reaches every account. irori keeps the name you gave, which CLI the account is of, and which of your accounts each vault was last used with; it keeps nothing of the account itself. Removing an account signs it out where the CLI can and deletes its folder; a conversation that used it goes on with the CLI's own account. Signing out and removing are not done while a conversation is running with the account, and none starts with it until they are done. If irori was started with a credential in its environment that Claude Code puts before a sign-in (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, or a cloud provider), every account of Claude Code uses that credential, as in a terminal. Accounts stay on this device, and the Antigravity CLI has one. Choose the account a conversation runs with in [its own menu](agents.md).

Choose an **irori agent Schema folder** for each workspace. New agent terminals also open there. Choose where to keep temporary files with **Work in** in [irori mode](irori-mode.md).

Choose **vault agent → Model and effort for new conversations** to open the current vault's settings. Select **Last choice** or **Fixed** per CLI. These choices stay on the device. See [AI agents](agents.md).

Turn on the vault agent with the switch under **vault agent**. It is off by default. Off hides the vault agents' columns and Schema, but hand-offs from the irori agent and routines still run a CLI inside the vault, with the vault's agent configuration. While it is on, each vault's Schema opens from there.

Under **External tools**, create or revoke connections for `irori-cli` and local MCP clients on this computer, and review recent jobs ([External tools (irori-cli)](external-tools.md)).

## Updates and routines

With **Updates → Check for updates automatically** on, installed copies check after startup and about once an hour. **Check for updates** is still available when automatic checks are off. Choose **Update and restart** to install an update.

Select a detected shell under **Terminal → Default local shell**. It applies to new local terminals. **Automatic** and unavailable choices use the first available shell. SSH connections use the host's login shell.

To use JavaScript or Python in [routines](routines.md), turn on **JavaScript** or **Python** under **Routines**. Turning Python on downloads uv, and "Downloading and preparing uv…" shows until it is done. Choose the AI CLI at the top of the [AI panel](agents.md), and the model, effort and access in the menu under the instruction box.

## Sign in to GitHub

**Account and updates → Account** shows the GitHub account the GitHub CLI `gh` is signed in to. irori has no sign-in of its own and uses `gh`'s. `gh` also keeps the token; irori never reads it.

When `gh` is not signed in yet, choose **Sign in to GitHub**. irori runs `gh auth login --web` and shows an eight-character one-time code. **Copy the code and open GitHub** puts the code on the clipboard and opens GitHub's page in your browser. Paste the code and approve: the connection completes without anything more to choose in irori, and the account name appears. **Cancel** stops it, and the code expires after 15 minutes. Running `gh auth login` in a terminal does the same. When `gh` is not installed, the section says so, and **Get the GitHub CLI** opens its installation page; once it is installed, choose **Check again**. The same sign-in is offered by **Restore from GitHub** on the home and when you **Publish to GitHub** a vault.

A user name and email alone cannot sign in to GitHub: GitHub takes your password and second factor only on its own page.

### Git author

**Git author** on the same page shows the name and email recorded on commits (Git's `user.name` and `user.email`). They are kept in Git's settings for the whole computer (`git config --global`), so commits that agents or a terminal make outside irori use them too. A repository's own settings take precedence.

Signing in from irori fills in whichever of the two is not set yet from the account: the account's name, and its public profile email or, without one, GitHub's private address (`<ID>+<login>@users.noreply.github.com`), which still shows the commits as the account's on GitHub. What is already set stays. Change either and choose **Save author** to save.

## Save your environment on GitHub

**Save environment** saves this computer's environment to the private `irori-settings` repository of that account. It saves only when you choose it, as a new commit each time; nothing syncs by itself.

| Saved | Not saved |
| --- | --- |
| Vaults with a GitHub remote (as their repository names), workspaces | Vaults without a GitHub remote, folder paths |
| Display settings (including code assistance, folding properties, hidden files and **What the window shows**), vault agent switch, irori agent CLI and models, routine runtimes | Access for new conversations, vault model and thinking defaults, layouts, local shell, automatic update checks, SSH hosts, external tool connections |
| The irori agent's routines and files, its Schema and the shared Schema among them | Notes, conversations |
| Routine secrets, only with a passphrase | Credential files such as `.env` |

A save replaces the saved environment with this computer's. When that drops vaults or routines this computer does not have, **Account** says so; what a save drops stays in the Git history.

Routine secrets are saved only when you enter a passphrase of 12 characters or more. It encrypts only the secrets' values: secret names, routines, the irori agent's files and the names of vaults and workspaces are saved unencrypted. The passphrase is not stored anywhere; enter the same one to restore.

On another computer, sign in to GitHub (**Sign in to GitHub** above), then choose **Restore from GitHub** under **+** on the home, or **Restore** under **Account**. Choose what to bring in (vaults, the irori agent's files, routines, secrets), check **Clone into**, and choose **Restore**: irori clones the chosen vaults there and takes in the workspaces. The saved settings replace this computer's; everything else is only added. Vaults and routines already on this computer stay as they are, and an irori agent file changed here stays too, named in the result.
