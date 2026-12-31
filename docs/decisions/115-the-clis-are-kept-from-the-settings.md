# 115 — The CLIs are installed, updated and signed in to from the settings

Date: 2026-12-31. Status: the owner's request and answers of 2026-12-29, 30 and
31. **Installing and updating are implemented in 0.3.105** ("Installing and
updating as built" below), **signing in and out in 0.3.106** ("Signing in and
out as built"), **several accounts of Claude Code and Codex in 0.3.107**
("Several accounts as built").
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
4. **irori may start Claude Code's sign-in, and only by starting the unmodified
   CLI's own.** The person signs in on Anthropic's own page, and irori never
   sees or keeps a credential or a code (owner, 2026-12-31, with the passages
   quoted above put before them).
5. **The first version of signing in works where the browser is on the same
   computer as irori.** No field takes a pasted code; where the browser is
   elsewhere, as for a vault on an SSH host, signing in stays in a terminal
   (owner, 2026-12-31).
6. **The Antigravity CLI has one account.** Several accounts side by side are
   for Claude Code and Codex (owner, 2026-12-31).
7. **irori does not look up whether a newer version of a CLI exists.** The row
   says what pressing 更新 did (owner, 2026-12-31).
8. **A further account starts clean.** It has a configuration folder of its
   own with nothing of the person's own CLI setup in it, and irori does not
   touch the CLI's settings files. irori's Schema reaches every account
   (owner, 2026-12-31).
9. **The account of a conversation can be changed while it goes on**, and irori
   retells what was said so far to the CLI under the other account (owner,
   2026-12-31, in place of the proposal that a conversation keep the account it
   started with).
10. **The person names each account.** irori goes on reading nothing the CLI
    prints, so it shows no account name of the vendor's (owner, 2026-12-31).
11. **No switch turns a provider off.** Every installed CLI is offered where
    CLIs are chosen (owner, 2026-12-31).

## Assumed, to confirm

How the decisions are carried out is proposed here, and the owner has not
confirmed it.

- **irori runs the vendor's own installer** when the person presses
  **インストール**, into the vendor's usual place, where a terminal finds the same
  CLI. irori bundles no CLI and keeps no copy of its own.
- **Updating runs the CLI's own `update`**, or npm or Homebrew for a CLI one
  of them installed. A CLI irori cannot update, as one the system's packages
  keep, is offered no update.
- **irori reads nothing the CLI's sign-in prints**, so a sign-in that fails is
  said with how the CLI ended and the command to run in a terminal, not with
  the CLI's words. Decision 4 asks only that irori never see a credential or a
  code; leaving all of it unread is the builder's way of being sure.
- **Whether an account is signed in is how the CLI's status command ends**,
  and the account's name is not shown.
- **Every way of signing in the CLI has stays reachable**: irori's button
  starts the CLI's default, and removes or hides none. The others (the
  Console, SSO, a key, a device code) are started in a terminal.
- **A sign-in left waiting is stopped after five minutes**, and the person can
  stop it before. **Signing out waits for a run of that CLI** to end, and asks
  no confirmation.
- **An account is a configuration folder.** The first is the CLI's own, the one
  a terminal uses. Each further account of Claude Code or Codex is a folder in
  irori's data, given to the CLI with `CLAUDE_CONFIG_DIR` or `CODEX_HOME`.
- **A conversation's account is chosen where its model is chosen**, and kept
  until the person changes it. An earlier text of this record said that
  changing the CLI retells the conversation; it does not: another CLI is
  another conversation ([ADR 017](017-conversation-history.md) D2).
  Changing the account is like changing the access
  ([ADR 009](009-agent-access-and-extension-compatibility.md)): a new native session in the same
  conversation, which hears what was said so far.
- **A new conversation starts with the CLI's own account.** It does not take
  the account another conversation of its vault last used.
- **A task handed to a vault's agent takes the account of the run that hands
  it**, as a sub-session belongs to its session (ADR 114). A routine's agent
  step takes the CLI's own: a routine's file is not one device's.
- **Removing an account asks no confirmation.** Its folder goes with the
  sign-in and the CLI's sessions in it; the conversations are irori's and stay,
  and go on with the CLI's own account.
- **At most eight further accounts per CLI**, each name one line of up to 40
  characters and one of a kind for its CLI.
- **This device only.** A vault on an SSH host still needs its CLI installed
  and signed in there by hand, and has its CLI's own account alone. Which
  account a conversation last ran with is kept per device.
- The first-run guide does not offer the CLIs yet.

## Not decided

- Whether the passage on "preinstalling or running Claude Code in your products
  or services" asks anything of irori, which ran the CLI on the person's own
  computer before this record. It was not put to the owner as a question.
  Installing and updating were built on the reading that Anthropic's unmodified
  installer, run on the person's own computer when they press the button, is
  the person installing Claude Code.
- Whether a new conversation should start with the account its vault last
  used, as it starts with the model last chosen there.
- Whether a routine's agent step, or a send from the phone, can name an
  account.
- Whether a CLI kept by WinGet should be updated with `winget upgrade`, which
  Anthropic's page gives for Claude Code.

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

## Signing in and out as built (0.3.106)

- **A CLI that says whether an account is signed in has a button for it**,
  before its 更新: **ログイン** when none is, **ログアウト** when one is. Its row
  reads 未ログイン while none is. The hint of each is the command it runs. No
  sentence on the screen says what the buttons are for.
- **Whether an account is signed in is how the CLI's status command ends**
  (`claude auth status`, `codex login status`, `agy login --status`: 0 or 1).
  What the command prints, which names the account, is not connected to irori.
  A CLI that ends otherwise, as a version without the command does, is offered
  no button. The answer is kept for a minute, and asked for again when the
  settings open, after a sign-in or a sign-out, and after an installer or an
  update.
- **Signing in** (`ProviderSetup.signIn` in `src/host/provider-setup.ts`)
  starts `claude auth login`, `codex login` or `agy login` in the person's home
  folder, with the environment irori's runs of the CLI get, so it signs in the
  account those runs use. The CLI opens its vendor's page and receives the
  answer itself. What it prints is not connected to irori
  (`launch(…, 'unread')`), and its input is left open and never written: irori
  has no part of the link, of a code, or of what the vendor hands the CLI. When
  the CLI ends, irori asks its status; a sign-in that ends well with nobody
  signed in is said as not completed.
- While it waits the row reads ログイン中… and offers **中止**. One left alone
  is stopped after five minutes, and one that waits when irori quits is
  stopped without a question.
- **Stopping a sign-in ends the CLI and leaves what it opened** (`endCommand`
  in `src/agents/process.ts`). irori stops a CLI's run with everything it
  started, by its process tree and group. A browser the CLI started for the
  person is in both when none was running, and would be closed with them. A
  sign-in is ended as its own process and those under it that were started
  with the same arguments, which is the program an npm launcher runs; anything
  else it started is left.
- **The account's button takes no press for 0.6 seconds after what it does has
  changed.** ログイン becomes 中止 in place, and 中止 ログアウト when the sign-in
  ends: the second press of a double click, or one meant for 中止 as the
  sign-in ended, would otherwise stop the sign-in or sign the person out.
- **A failure** says irori's sentence with how the CLI ended and, under 詳細,
  the command to run in a terminal, since the CLI's own words were not read.
- **Signing out** (`ProviderSetup.signOut`) runs `claude auth logout`,
  `codex logout` or `agy logout`. It is refused while a run of that CLI is in
  progress in this irori.
- Not offered: a pasted code (decision 5), the CLI's other ways of signing in,
  and a vault's SSH host.

Tried on 2026-12-31 on GitHub's Linux, Windows and macOS runners, thrown away
afterwards, with the real CLIs and no account. Each CLI answered that nobody is
signed in, in 18 to 470 ms. Each sign-in started with no terminal and waited:
Codex with a local server on port 1455, Claude Code opening the browser and
offering a pasted code as its fallback, the Antigravity CLI waiting for the
browser on Windows and macOS and asking for a pasted code on Linux, where the
runner has no display. Through irori each was in progress after eight seconds,
and stopping it ended it within a second and left no process. Signing out with
nobody signed in ended well, except the Antigravity CLI's on Linux (exit 1).
**No sign-in was completed**: that needs an account, and is the owner's to try
in the preview (decision 3).

Two more runs the same day, with no browser running beforehand, asked what
stopping does to the browser; the second was of the code as merged. On Linux
(Firefox) every CLI's browser was under the CLI and in its process group, and
on Windows (Edge) Codex's was under it; ending the tree, as irori first did,
ended every browser process there. Ended as above, every browser process
stayed (11 of 11 on Linux with each CLI, 6 of 6 with Codex on Windows) and no
process of the sign-in was left. Stopping took 33 to 303 ms on Linux and
macOS, and about 1.5 seconds on Windows, where the processes are listed
through PowerShell. On macOS (Safari), and for Claude Code and the Antigravity
CLI on Windows, the browser was not under the CLI either way. Left behind on
Linux is `xdg-open`, which waits for the browser it started.
