# 115 — The CLIs are installed, updated and signed in to from the settings

Date: 2026-12-31. Status: the owner's request and answers of 2026-12-29, 30 and
31. **Installing and updating are implemented in 0.3.105** ("Installing and
updating as built" below), **signing in and out in 0.3.106** ("Signing in and
out as built"), **several accounts of Claude Code and Codex in 0.3.107**
("Several accounts as built"), **the account a new conversation starts with
and the question before a removal in 0.3.108** ("A new conversation's account
and the question before a removal as built").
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
12. **A new conversation starts with the account its vault was last used
    with** (owner, 2026-12-31, after 0.3.107, which started every new
    conversation with the CLI's own account).
13. **irori goes on passing its environment to the CLIs unchanged**, for a
    further account as for the CLI's own. A credential there that the vendor
    ranks above a folder's sign-in is used by every account, as in a terminal
    (owner, 2026-12-31).
14. **Removing a further account asks once first** (owner, 2026-12-31, after
    0.3.107, which removed at once).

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
  conversation, which hears what was said so far, within the 30,000 characters
  [ADR 017](017-conversation-history.md) gives any new session: of a longer
  conversation, the newest part.
- **What a vault was last used with is what a request of the person's own
  last took there** (decision 12), kept per device, since accounts are a
  device's own, and per CLI. Work handed to the vault's agent, a routine's
  step and the turn irori starts to give a report do not count: the person
  chose none of them there. For the irori agent the place is the workspace,
  as its conversations are kept. A conversation that has begun keeps its own
  account, the CLI's own included, whatever its vault is used with later.
- **A new conversation shows its account before its first instruction and
  keeps what it showed**, as it keeps the model it starts with: what another
  conversation of the vault runs with meanwhile does not change it.
- **A task handed to a vault's agent takes the account of the run that hands
  it**, as a sub-session belongs to its session (ADR 114). A routine's agent
  step takes the CLI's own: a routine's file is not one device's.
- **The question before a removal is asked in the row's place** and says what
  goes with the account (decision 14): its folder with the sign-in and the
  CLI's sessions in it. The conversations are irori's and stay, and go on with
  the CLI's own account. Signing out still asks nothing.
- **No run starts with an account while it is being signed out of or
  removed.** The run is refused with a sentence that says so; it is not moved
  to another account.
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
- Whether a routine's agent step, or a send from the phone, can name an
  account. A conversation the phone starts takes its vault's last (decision
  12); a routine's step takes the CLI's own.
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

## Several accounts as built (0.3.107)

- **A further account is a folder in irori's data** (`CliAccounts` in
  `src/host/cli-accounts.ts`): `<data>/cli-accounts/<id>/`, listed in
  `<data>/cli-accounts.json` with its CLI and the name the person gave. The id
  is irori's own. The name is one line of 1 to 40 characters, one of a kind for
  its CLI whatever its letters' case, and a CLI has eight at most. irori puts
  nothing in the folder. It reads one file there, Claude Code's
  `settings.json`, for whether hooks are turned off, as it does in the CLI's own
  folder.
- **The command said for a further account names its folder** (0.3.115). The
  bare `codex login` or `claude auth login` is the CLI's own account's, so run
  in a terminal it signs in to that one. A failure of a further account's
  sign-in or sign-out gives the CLI's command with the vendor's variable set to
  the account's folder, as the shell of a terminal reads it
  (`CODEX_HOME="$HOME/…" codex login`; on Windows PowerShell's
  `& { $env:CODEX_HOME = "${env:USERPROFILE}\…"; codex login }`, where the
  variable stays set for that terminal). The terminal of irori opens PowerShell
  on Windows unless the person chose another shell, so the line begins in a way
  that Git Bash refuses whole, as Command Prompt does: Git Bash would read the
  line piece by piece and run the command with no folder named, which is the
  fault this corrects. The home folder is `USERPROFILE` as irori's environment
  has it, which is what its terminal is given, since Windows PowerShell's
  `$HOME` is the home drive's; where the environment has none, the folder is
  written out. The button of a further account has no hint.
- **The CLI is given the folder by its vendor's variable**, `CLAUDE_CONFIG_DIR`
  or `CODEX_HOME`, in everything irori starts for the account: a conversation's
  run and what a run starts (`runEnv` in `src/agents/service.ts`), the status
  command, the sign-in and the sign-out (`ProviderSetup`), the list of models
  and the list behind `/`. The CLI's own account is started as before: irori
  names no folder for it, so one named in irori's own environment still reaches
  it, as it does in a terminal.
- **In the settings**, the row of a CLI that takes several accounts and says
  whether one is signed in ends with **⋯**, which has **アカウントを追加**. The
  name is typed in the row's place. Each account is a row under its CLI: its
  name, its state, its own **ログイン** / **ログアウト** / **中止**, and **⋯** with
  **名前を変更** and **削除**. One thing at a time is done to a CLI, whichever
  of its accounts it is about. A name that is not taken is said under its
  field, whatever else the CLI is doing.
- **Removing** asks the CLI to sign the account out, then takes it off the list
  and writes its id down there as removed (`removed`), then deletes its folder;
  the folder goes whether or not the CLI answered. A folder a program kept from
  being deleted, or one the CLI wrote again as its account went, is deleted when
  irori next starts (`CliAccounts.sweep`), and its id is then dropped. Only what
  the list names as removed is ever deleted: a folder the list does not know,
  as after the list was taken away and begun again, may hold a sign-in and
  stays.
- **Signing out and removing are refused while a run uses the account, and hold
  it while they go on** (`ProviderSetup.hold`): a run that would start with the
  account meanwhile is refused with a sentence that says so, so none finds its
  sign-in or its folder gone under it. The CLI's other accounts run meanwhile.
  The account is asked about by the id the instruction names, before its folder
  is looked for, so one whose folder is already gone is refused too and not
  moved to the CLI's own. An instruction sent now is refused before the turn in
  progress is stopped for it, and stays waiting; so is one whose account cannot
  be learned because the list cannot be read. A report waiting for a session
  with that account starts no turn meanwhile, and is given once the account is
  let go.
- **A list of accounts that cannot be read is never replaced.** The settings
  then list the CLIs as before, without further accounts, and adding or
  changing one says why it cannot. A conversation kept with a further account
  does not start: it is not moved to the CLI's own account by a broken file.
  The host tells the windows the list was not read (`accountsUnread` on the
  CLI), and a window keeps the accounts it knew, not none.
- **The windows are told the lists in the order they were asked for.** A list
  that took longer to make than one asked for after it, as while a CLI is slow
  to say whether an account is signed in, is not told over the later one
  (`ProviderSetup.say`), and the settings ignore an answer that is older than
  what they were told since they asked: an account removed meanwhile does not
  come back on the screen.
- **A conversation chooses its account in the menu of its instruction box**:
  **アカウント** above **モデル**, with **既定** (the CLI's own) and each account
  by name, offered only where the CLI has further accounts on this device. The
  button names a further account in use. The choice goes with the instruction
  (`StartRun.account`: absent keeps the conversation's, `own` is the CLI's own,
  else an id), and the conversation keeps, per device, the account its last run
  took (`accounts` in its metadata). An id this device does not have is the
  CLI's own. A window's choice ends once the host has taken it, so a choice
  made later in another window is not undone from the first: it ends when
  nothing of that window waits to be sent, and the list of conversations
  carries each one's account on this device (`ConversationSummary.account`), so
  a window shows what another window or the phone last ran it with.
- **Changing the account starts a new native session that hears the
  conversation so far**, in the same conversation, and the conversation says
  so. The account is part of where a session is (the `root` digest of the
  native entry), beside the `account` the entry names. A version of irori that
  knows no accounts drops the name when it rewrites the conversation, and the
  digest still keeps it from taking the session for the CLI's own: it starts a
  new session there, and so does this version when the account is changed back.
- **A session that has not been shown to have heard the conversation is told
  it with the next request** (`untold` in the native entry). A CLI's own
  command, as `/review`, goes alone, so a session it begins has heard nothing;
  and a request that told a new session the conversation may never reach the
  CLI. Before this the next request went on in that session with nothing
  retold, after a change of access as well. The mark is kept with each point
  of the conversation, so going back to one, or a copy made there, is told as
  well. A conversation's first request counts as heard only once the CLI
  showed something of the turn or ended it well; a turn the person stopped
  ended nothing, so what it did not show is told again. Claude Code's commands that
  empty its session (`/clear`, `/reset`, `/new`) leave nothing to tell; Codex
  is given no such exception.
- **The models and the `/` list are the account's.** Each is asked of the CLI
  with the account's folder named and kept per account; the models are asked
  for again after the account is signed in to, signed out of or removed.
- **An instruction sent now joins the turn in progress only when it is of the
  turn's account**; another account's stops the turn and starts its own
  request, as another access does (ADR 056).
- **A hand-off takes the account of the run that hands it** where its CLI is
  the same, and the CLI's own otherwise. A routine's agent step takes the CLI's
  own. A conversation of a vault on an SSH host offers no account and sends
  none: its CLI runs on the host, which keeps none.
- Not built: an account for a CLI on an SSH host, a routine's step or a send
  from the phone naming an account, and the first-run guide.

What the vendors say, read on 2026-12-31. Claude Code
(`code.claude.com/docs/en/env-vars`, `/authentication`): `CLAUDE_CONFIG_DIR`
names another configuration directory, "Useful for running multiple accounts
side by side"; "Each directory has its own settings, session history, and
claude.ai login or API key". The sign-in is kept in `.credentials.json`
under that directory on Linux and Windows, and on macOS in a Keychain entry
keyed to the directory. Two things follow that irori does not change:

- **Separate directories do not keep two Claude Console sign-ins apart**, since
  that kind of sign-in is stored outside the configuration directory. irori's
  ログイン starts the CLI's default sign-in, with a Claude subscription.
- **A credential in the environment ranks above a directory's sign-in**:
  cloud provider credentials (`CLAUDE_CODE_USE_BEDROCK`, `_VERTEX`,
  `_FOUNDRY`), `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, an `apiKeyHelper`,
  and `CLAUDE_CODE_OAUTH_TOKEN` all come before "Subscription OAuth credentials
  from `/login`", and in non-interactive mode, which is how irori runs it, "the
  key is always used when present". irori starts the CLIs with its own environment, unchanged, as it always has
  (`agentEnv`). Where irori was started with one of these, every account of
  Claude Code uses it, as in a terminal.

Codex's pages do not mention several accounts. They say the sign-in is kept in
`auth.json` under `CODEX_HOME` or in the system's credential store; in the
source (`codex-rs/login/src/auth/storage.rs`) the store's entry is keyed by the
path of `CODEX_HOME`, so it is separate per folder as well. The pages read did
not say whether Codex takes a key from the environment by itself.

Tried on 2026-12-31 on GitHub's Linux, Windows and macOS runners, thrown away
afterwards, with the real Codex 0.180.0 and Claude Code 2.1.358 and no
account. A new account read as signed out. Codex given a `CODEX_HOME` that
names no folder ended with an error and made none, so irori makes the folder;
Claude Code made its own. Through irori the account's sign-in was in progress
after eight seconds, with the account named beside the task, and stopping it
left no process. The CLIs wrote in the account's folder (`auth.json.lock`,
`auth.lock` and `log/` for Codex, `.claude.json` and `backups/` for Claude
Code). Asked for the account, Codex listed 12 models and Claude Code 4. After
three status commands of the account alone, nothing in the CLI's own places had
changed; over the whole check only Codex's per-start folders under
`~/.codex/tmp/` did, which irori's status command of the CLI's own account
makes. Removing the account deleted its folder. **No sign-in was completed, and
no two accounts were signed in side by side**: that needs accounts, and is the
owner's to try in the preview (decision 3). The check ran before the account
was held during a sign-out, before the session's place took its account in and
before the `/` list was the account's; those are covered by tests with
stand-in CLIs.

## A new conversation's account and the question before a removal as built (0.3.108)

- **Which account each place was last used with is kept on the device**
  (`<data>/cli-account-uses.json`, by place and CLI; `CliAccounts.lastIn` and
  `usedIn`). A place is a vault, or the irori agent in one workspace, as their
  conversations are listed ([ADR 017](017-conversation-history.md) D4). Only a
  further account is written: a place with no entry was last used with the
  CLI's own. It is written when a request of the person's own begins, and not
  for a routine's step, a task handed over or the turn irori starts to give a
  report. A record that cannot be read is as none and never keeps a run from
  starting. An account that is removed is taken out of it.
- **A conversation that is not made yet takes it** when its instruction names
  no account (`accountOf` in `src/agents/service.ts`): one a column or the
  phone opened, and one irori makes for an instruction that names no
  conversation, as from an external tool. A conversation is made once it has a
  file (`ConversationStore.made`): from the first instruction it took or
  queued, as a copy, or as an older version kept it. From then on an
  instruction that names no account keeps the conversation's, the CLI's own
  included, as in 0.3.107. Whether a file is there is all that is asked,
  since older versions wrote less on its first line; so a conversation made
  only to hold an instruction in its queue is on the CLI's own.
- **The menu shows it before the first instruction**: the host says it for a
  conversation not made yet (`Conversation.account`), while the device still
  has the account. The column keeps what it showed until the conversation is
  made (`startWithAccount`, `accountStarted` in `src/app/cli-accounts.ts`),
  and the first instruction names it, the CLI's own as `own`. So what runs is
  what the menu showed, and another conversation of the vault run meanwhile
  does not change it. The host and the column ask the same thing, whether the
  conversation is made, so a made conversation's menu shows the account its
  next instruction takes as well. A vault on an SSH host still sends none.
- An account this device does not have is the CLI's own, and is not shown. One
  removed while a new conversation shows it leaves that conversation on the
  CLI's own, which its menu then shows. One being signed out of or removed
  refuses the run, as for any conversation.
- **The last accounts are read and written in a turn of their own**
  (`usesQueue`), so reading them, as when a column opens, does not wait for an
  account's folder to be deleted, and nothing is read for a CLI that has one
  account. A run that takes a further account still waits its turn among the
  changes to the accounts (`env`), as in 0.3.107.
- **With a list of accounts that cannot be read, a conversation not made yet
  shows none and starts with the CLI's own**, as before a vault had a last
  account. A conversation that is made and kept with a further account still
  does not start: a broken file moves none to the CLI's own.
- **削除 asks once**, in the place of the account's row: the account's name,
  that its sign-in and its CLI sessions go with it, **削除する** and **戻る**.
  **戻る** has the focus, and Escape is **戻る**: it closes the question and
  not the settings. Either way the focus goes back to the row's **⋯** while
  the row is there. Nothing is asked of the host before **削除する**.
- Decision 13 changed nothing: irori passed its environment on unchanged
  before it.
