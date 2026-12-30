# 115 — The CLIs are installed, updated and signed in to from the settings

Date: 2026-12-31. Status: the owner's request and answers of 2026-12-29 and 30.
**Installing and updating are implemented in 0.3.105** ("Installing and updating
as built" below). Signing in, signing out and several accounts are a draft and
not implemented; signing in to Claude Code waits for the owner's reading of
Anthropic's terms ("Not decided").
Revises decision 6 of [ADR 059](059-the-window-shows-the-work.md), which lists
the CLIs with their versions in the settings of
[ADR 057](057-settings-by-part.md) and offers nothing to do about them; would
revise
[ADR 061](061-vaults-on-ssh-hosts.md) for what an SSH host's CLI needs. It is
step 1 of the order of [ADR 113](113-the-home-irori-mode-and-a-vaults-screen.md)
and [ADR 114](114-a-hand-off-and-a-routine-do-not-wait.md).

## Context

In the interview of 2026-12-29 the owner asked that providers be chosen in the
settings "like t3code", and that updating a CLI or signing in again never mean
opening a terminal. It is the same value as not leaving irori for routine work.

What irori did through 0.3.104:

- It knows three CLIs (`agentIds`: Codex, Claude Code, the Antigravity CLI) and
  finds each by name on the search path, with `~/.local/bin` and three more
  folders added (`agentEnv` in `src/agents/process.ts`).
- **設定 → エージェント → 共通 → この端末の CLI** lists each with its version, or
  as 未検出, and offers nothing else.
- The person installs and signs in to each CLI in a terminal. A missing CLI
  reads "check the installation and login"; a signed-out one is recognised only
  for the Antigravity CLI, and told to run `agy` in a terminal.
- A run inherits irori's environment unchanged, so every run of a CLI uses the
  one account its own configuration folder holds. Nothing sets
  `CLAUDE_CONFIG_DIR` or `CODEX_HOME`.
- irori already signs in to GitHub from the window by running `gh auth login`
  and showing its code ([ADR 062](062-signing-in-to-github-from-irori.md)), and
  already downloads uv when the person adds Python.

What the vendors' pages said on 2026-12-31:

| | Claude Code | Codex | Antigravity CLI |
| --- | --- | --- | --- |
| Installer | `curl -fsSL https://claude.ai/install.sh \| bash`, `irm https://claude.ai/install.ps1 \| iex` | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh`, `irm https://chatgpt.com/codex/install.ps1 \| iex` | `curl -fsSL https://antigravity.google/cli/install.sh \| bash`, `irm https://antigravity.google/cli/install.ps1 \| iex` |
| Where | `~/.local/bin/claude` | `~/.local/bin`, `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin` | `~/.local/bin`, `%LOCALAPPDATA%\agy\bin` |
| Also | npm `@anthropic-ai/claude-code`, Homebrew, WinGet, apt/dnf/apk | npm `@openai/codex`, Homebrew, release binaries | none documented |
| Update | `claude update`; a native install also updates itself | `codex update` | `agy update`; it also updates itself |
| Sign in | `claude auth login`, a pasted code without a browser | `codex login`; `codex login --device-auth` (beta, to be enabled in ChatGPT's settings) | `agy login`; `agy login --no-browser` with a pasted code |
| Status, sign out | `claude auth status` (exit 0 or 1), `claude auth logout` | `codex login status`, `codex logout` | `agy login --status`, `agy logout` |
| Its folder | `CLAUDE_CONFIG_DIR`; several accounts are documented as supported | `CODEX_HOME`, which must exist; several accounts are not mentioned | none documented; tokens are in the OS keyring; one account, switched by signing out |

Sources: `code.claude.com/docs/en/setup`, `authentication`, `cli-reference`,
`env-vars`; `learn.chatgpt.com/docs/codex/cli.md`, `auth.md`,
`developer-commands.md`, `config-file/environment-variables.md`;
`antigravity.google/docs/getting-started`, `install`, `cli/reference`,
`cli/troubleshooting`.

What their terms say that bears on this, quoted:

- **Claude Code** (`code.claude.com/docs/en/legal-and-compliance`): "preinstalling
  or running Claude Code in your products or services (e.g. in hosted sandboxes
  or other agent infrastructure) requires agreeing to our Commercial Terms of
  Service"; the binary "must not be modified", and "customers may not remove,
  disable, or restrict any authentication method built into it". "Anthropic
  does not permit third-party developers to offer Claude.ai login into their
  own applications"; "developers may not collect, store, or intermediate
  Claude.ai credentials or session tokens — sign-in to a Claude account must
  complete through Anthropic's own flow". And: "Nor does it prevent an end user
  from signing in to the unmodified Claude Code binary with their own Claude
  subscription". The page does not say whether an application that starts
  `claude auth login` for the person, or passes on a code they pasted, is
  within these.
- **Antigravity** (`antigravity.google/terms`, clause 6): not permitted is
  "using entitlements or credentials (such as OAuth tokens) provided by the
  Antigravity service directly within third-party software, tools, or services
  outside the official Antigravity runtime", nor "modifying or bypassing the
  Antigravity runtime"; "wrapping it with a third-party user interface" and
  "using the Antigravity CLI in headless mode" are permitted.
- **Codex**: nothing on these pages restricts another application from
  installing it or starting its sign-in. OpenAI's general terms were not read.

t3code (`references/t3code` at `063555e`), which the owner named, runs the same
three installers, signs in by starting each CLI's own sign-in and showing its
link or code, keeps several accounts as instances with a configuration folder
each, and updates with each CLI's own `update`. For the Antigravity CLI it
separates accounts by variables its vendor does not document.

## Decisions

1. **The CLIs are kept from the settings**, as in t3code: installing one,
   updating it and signing in again never need a terminal (owner, 2026-12-29).
2. **Claude Code, Codex and the Antigravity CLI, with several accounts of one
   CLI side by side, chosen per session** (owner, 2026-12-29).
3. **It is checked by installing and updating for real in a disposable home**,
   leaving the owner's own CLIs and sign-ins alone, and by signing in with
   stand-ins; the owner tries a real sign-in in the preview (owner,
   2026-12-30).

## Assumed, to confirm

How the decisions are carried out is proposed here, and the owner has not
confirmed it.

- **irori runs the vendor's own installer** when the person presses
  **インストール**, into the vendor's usual place, where a terminal finds the same
  CLI. irori bundles no CLI and keeps no copy of its own.
- **Updating runs the CLI's own `update`**, or npm or Homebrew for a CLI one
  of them installed. irori does not look up whether a newer version exists: two
  of the three update themselves, and the button asks the CLI. A CLI irori
  cannot update, as one the system's packages keep, is offered no update.
- **Signing in starts the CLI's own sign-in** on this computer: the CLI opens
  the vendor's page in the person's browser and receives the answer itself.
  irori sees no password, token or code. A sign-in that needs a pasted code,
  as when the browser is on another device, is not offered at first.
- **Every way of signing in the CLI has stays reachable**: irori's button
  starts the CLI's default, and removes or hides none.
- **An account is a configuration folder.** The first is the CLI's own, the one
  a terminal uses. Each further account of Claude Code or Codex is a folder in
  irori's data, given to the CLI with `CLAUDE_CONFIG_DIR` or `CODEX_HOME`.
- **The Antigravity CLI has one account**: its vendor documents no second, and
  its terms speak against going around its runtime.
- **A conversation keeps the account it started with**, chosen where its CLI
  and model are chosen. Changing it starts the CLI's session again with the
  earlier conversation retold, as changing the CLI does.
- **This device only.** A vault on an SSH host still needs its CLI installed
  and signed in there by hand.
- The first-run guide does not offer the CLIs yet.

## Not decided

- **Whether irori may start Claude Code's sign-in for the person**, given the
  passages quoted above ("does not permit third-party developers to offer
  Claude.ai login into their own applications"). It is the owner's to judge as
  the one who publishes irori, and signing in is not built until they have.
  Installing and updating were built on the reading that Anthropic's unmodified
  installer, run on the person's own computer when they press the button, is
  the person installing Claude Code. The passage on "preinstalling or running
  Claude Code in your products" bears on irori running the CLI at all, which it
  did before this record; that is the owner's to judge too.
- Whether a provider can be turned off, so that its CLI is not offered where
  CLIs are chosen.
- Whether to show that a newer version exists.
- Whether a CLI kept by WinGet should be updated with `winget upgrade`, which
  Anthropic's page gives for Claude Code. Nothing here was tried on Windows.

## Installing and updating as built (0.3.105)

- **設定 → エージェント → 共通 → この端末の CLI** has one button per CLI:
  **インストール** on one that is 未検出, **更新** on one that is found. The
  button says so while it works, and its hint is the command it runs, with what
  irori gives it (`CODEX_NON_INTERACTIVE=1` for Codex's installer). When an
  update ends the row says 更新しました or 変更なし, by whether the version the
  CLI answers changed. A failure shows under the row: irori's sentence, and the
  program's own last lines folded under 詳細, with what may be a credential
  removed. Both stay while another part of the settings is on show, and are
  not shown again once the settings were closed on them. A failure that comes
  with no list on the screen is said by the window, in irori's sentence, and
  by the row when the settings are next opened. While a CLI is worked on its
  row stays as it was. No sentence on the screen says what the buttons are
  for.
- **A CLI that is on the search path but does not answer `--version`** reads
  起動できません and is offered its update, not its installer, which would not
  run over it. An update that leaves the CLI not answering is not called
  更新しました.
- **Installing** (`ProviderSetup.install` in `src/host/provider-setup.ts`)
  fetches the vendor's installer script, at most 1 MiB, into a folder of its
  own, and runs it without input for at most fifteen minutes, in the person's
  home folder. The address is followed through HTTPS only, hop by hop; a page
  in place of a script, an empty answer and one that breaks off are refused,
  so nothing half-fetched is run. On macOS and Linux the file is run with
  `bash` or `sh`, as the vendor's line pipes it; on Windows PowerShell runs its
  text, as `irm … | iex` does, started without the module path of another
  PowerShell: given PowerShell 7's, which irori carries when started from one,
  Windows PowerShell cannot load its own modules, and Claude Code's installer
  ends at `Get-FileHash`. Afterwards irori reads the search path again and
  asks the CLI its version; an installer that ends well without a CLI to be
  found is a failure. A CLI that is already found is left as it is.
- **On Windows irori looks in `%USERPROFILE%\.local\bin` after the Path**
  (`agentEnv`), as it looks in `~/.local/bin` on macOS and Linux. Anthropic's
  installer puts Claude Code there and leaves the Path to the person; OpenAI's
  and Google's add their own folders to the person's Path, which irori reads
  again.
- **A CLI found but not answering right after its installer or update is asked
  once more.** A program just written can take longer on its first start than
  the eight seconds its version is waited for, and would read 起動できません.
- **Updating** (`ProviderSetup.update`, planned by `updatePlan`) runs
  `claude update`, `codex update` or `agy update`. A CLI whose file is inside
  an npm package is updated with `npm install -g --prefix <its prefix>
  <package>@latest`, Claude Code's with `--allow-scripts` for its package as
  Anthropic says for npm 12; one Homebrew keeps with `brew upgrade`, by the
  cask or formula it is in, when that is the CLI's own (`claude-code`,
  `claude-code@latest`, `codex`). Another program of Homebrew's that stands
  before the CLI, as a version manager's launcher does, is not upgraded in its
  place: the CLI's own `update` runs through it.
- **A CLI irori cannot update has no button**: one WinGet keeps, and one whose
  folders the person may not change, as the system's packages (apt, dnf, apk),
  an administrator's npm folder and, on Windows, anything under Program Files
  are. Anthropic's page says `claude update` on such an installation reports
  that it is up to date without looking, so the button would have said 変更なし
  about a CLI it never checked.
- One thing at a time per CLI; a second press is refused while the first
  works, and each CLI works apart from the others. A program that does not end
  in time is stopped, with what it started, before the CLI can be tried again.
  Every window is told when a task starts and ends (`providers` among the
  host's events), so a CLI installed in one window is offered in the others'
  columns without a restart, and the version is asked again whatever file the
  search path still finds. A run of the CLI in progress does not hold an
  update: the vendors' own updates do not wait for one either.
- **Quitting irori, or restarting it for its own update, asks first** while an
  installer or an update runs, since one stopped halfway may leave a CLI that
  does not start.
- irori sends nothing of its own to the vendors: the script is fetched from the
  vendor's address, from the person's computer. Like uv's download, the fetch
  uses no proxy, so behind one it may fail where the vendor's line in a
  terminal works.
- A source run reads stand-in installers from `IRORI_TEST_CLI_INSTALLERS` for
  the UI check; a packaged app never does.

Tried on 2026-12-31 with the real installers. On Linux, each into an empty home
folder: all three put the CLI in `~/.local/bin` (Codex 0.180.0, Claude Code
2.1.358, the Antigravity CLI 1.6.6) in about ten seconds; an older Claude Code
from Anthropic's installer went from 2.1.353 to 2.1.358 with `claude update`,
and an Antigravity CLI from 1.6.2 to 1.6.6 with `agy update`; an older Codex
and an older Claude Code installed with npm were brought to the newest by the
npm line.

On a Windows runner and a macOS runner of GitHub's, thrown away afterwards, the
same through irori's own code: the three installers in five to nine seconds
each, each CLI's own update, and the npm line for an older Codex and an older
Claude Code in a folder with a space in its name. On macOS the CLIs land in
`~/.local/bin`, and Homebrew's casks of Codex and Claude Code, linked from
`/opt/homebrew/bin` into `Caskroom`, were updated with `brew upgrade --cask`.
On Windows, Codex lands in `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin` and the
Antigravity CLI in `%LOCALAPPDATA%\agy\bin`, both added to the person's Path;
Claude Code lands in `%USERPROFILE%\.local\bin`, which is not; and WinGet's
Claude Code is a link in `WinGet\Links` into `WinGet\Packages`, which gets no
button. The three faults that run found are the three points above that name
Windows and a slow first start.

Not tried: the buttons in a packaged irori on Windows or macOS; a Homebrew
update that changes the version; a CLI the system's packages keep, one under
Program Files, and a proxy, which are covered by tests of the plan alone.
