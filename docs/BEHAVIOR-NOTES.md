# irori Behavior Notes

Operational reference moved out of inline application chrome ([ADR 077](decisions/077-show-dont-tell-ui.md)).

## First run

- **Setup guide** ([ADR 080](decisions/080-first-run-setup-guide.md)): shown instead of the home on a device with no vault and no workspace until finished or put aside (`setupDone` in the device settings). A device that has had a vault or a workspace counts as past its first run. **ガイドに沿って始める** on the home opens it again.
- **Without Git**: a vault made on that path is an ordinary folder even where Git is installed; **変更 → Git を始める** makes it a repository later.
- **Defaults**: a new vault is named マイノート / My notes in `~/irori` (the folder the irori agent's `you` folder sits in), made only when something goes into it. With GitHub signed in, a new vault also gets a private repository named from the vault, or `notes`. The repository list is the 100 most recently pushed repositories the account reaches, archived ones left out.
- **The end**: the guide stops at one vault, opened in a workspace named マイワークスペース / My workspace. Choosing the irori agent's CLI, restoring from GitHub, SSH hosts and combining vaults stay on the home and in the settings; a new device that restores its environment puts the guide aside with **あとで設定する** first.

## Display & Window Visibility

- **Theme ("Match system")**: follows the OS appearance — Hearth while light, Dark while dark. Hearth uses dark graphite chrome with paper note pages; Light uses paper throughout; Dark uses graphite throughout.
- **Note page widths**: Standard keeps reading width at `--page-width` (`696px`); Small widens up to `1000px`; Minimal spans full page width.
- The five **window items enabled by default** are `access`, `model`, `skill`, `sessions` and `sandbox`. Add a column, the person-lines toggle, the Git branch and the app version start hidden.
  - **Access & Model**: new conversations start in the default access mode configured under **Agents → Shared** when hidden, or reuse the last chosen model/thinking level (or CLI default). Full-access conversations still display their access state even when the toggle is off.
- The **lane header** holds Files, Agents, Page, Sandbox and Terminal. ``Ctrl+` `` toggles the focused vault's terminal. In irori mode, Routines and the irori agent screen, the shortcut and title bar control the irori agent's terminal.
- **Search** and **Add a vault** live on the rail. Search starts in the focused vault or across the workspace from irori mode. Choosing a destination reveals its pane, including a vault's home, its changes, and the irori agent when asked to write a routine.
- **Sessions in irori mode** count the conversation in each visible agent column as seen, including those in adjacent lanes, and in irori mode the one in its dialogue. Hidden panels do not acknowledge replies.
- Folding the **page** leaves the lane header visible. In irori mode `Ctrl/⌘+Shift+B` hides and shows the column of sessions, `Ctrl/⌘+Shift+P` closes the right frame or opens its files, and on the routines page `Ctrl/⌘+Shift+A` hides and shows the dialogue.

## Agents & Schema Precedence

- **Access modes**: **Standard** follows each CLI's approval prompts; **Full access** executes commands and writes files within the user's account permissions without asking. Existing conversations keep their mode when the default changes.
- **Schema precedence**: **Shared Schema** provides instructions, skills, rules, and hooks for all agents. Where the **irori agent**'s or a vault's own **Schema** defines the same setting, the agent/vault Schema takes precedence; shared hooks run alongside folder-specific hooks.
- **irori agent**: manages the whole workspace and hands vault work to each vault's agent. Without a custom working folder selection, it uses its default workspace folder. Setup writes its starter instruction file and standard skills into that folder.
- **Vault agents**: even when the vault agent column/Schema toggle is off in settings, hand-offs from the irori agent and routines still execute CLI agents inside each vault using that vault's configuration.

## Routines & Runtimes

- **JavaScript**: executes `.js`, `.mjs`, and `.cjs` steps using `irori`'s embedded Node runtime (no extra download).
- **Python**: executes `.py` steps via `uv`. Enabling installs `uv` into `irori`'s data folder; disabling keeps the downloaded `uv` binary.
- Other script types and shell commands use executables found on `PATH`.

## SSH Hosts & Remote Vaults

- `irori` delegates connections to the system `ssh` binary using existing keys and `~/.ssh/config` aliases (Linux `x64` and `arm64` targets supported).
- Remote host state for `irori` is stored in `~/.irori-host` on the remote host.
- Interactive `ssh` prompts (passwords, key passphrases, verification codes, unknown host fingerprint confirmations) are forwarded in-window directly to `ssh` and are never persisted by `irori`.
- Remote vaults currently open read-only in the editor; their vault agents execute remotely on the CLI installed and signed in on that SSH host.
- Making a remote folder into a vault writes `.irori/scope.json` and adds `/contents/` to `.gitignore`, matching local vaults.

## GitHub Account & Environment Sync

- **Git author**: writes global Git identity via `git config --global` (pre-filled from GitHub sign-in if available).
- **Environment sync**: saves vaults, workspaces, routines, settings, and encrypted secrets as new commits to the private `irori-environment` repository on GitHub. Items absent from the current device (or exceeding routine size limits) omitted on save remain preserved in the repository's Git history.
- **Passphrase encryption**: encrypts secret values only; secret names, routines, irori agent files, and workspace/vault names are stored unencrypted.

## Vault Layers, Connections & Ontology

- **Vault layers**: disabling `Knowledge_Base` or `contents` hides the layer without deleting or moving files on disk; root vault files outside `Schema` and the contents folder appear in Knowledge when present, or Contents otherwise.
- **Removing a vault**: removes it from `irori` and workspaces; even if "Move folder to the trash" is checked, `irori`'s internal search index, deleted notes, drafts, conversations, imported material records, and routine logs remain in `irori`'s data folder.
- **Cloud connections**: `read-only` prevents edits from `irori` UI and standard-access Claude Code / Codex file edits (full-access agents, shell commands, terminals, and other CLIs can still write to mounted paths). `read-write` allows agents to modify files and lets sync providers propagate writes.
- **Schema deletion**: deleted Schema items recorded in Git can be recovered from the Git Changes panel.
- **Deleted notes**: notes deleted in the explorer go to Deleted notes and can be restored there.
- **Ontology & folder indexes**: types and relations declared in `.property/property.json` / `properties.md` are applied automatically on page edits. Updating folder indexes refreshes OKF `index.md` files for sharing via Git commits. Any legacy `Knowledge_Base/ontology/` CSV index generated by older builds is left untouched and unused.
