# 080 — A first-run guide that ends with one vault ready

Date: 2026-12-04. Status: owner request; implemented for 0.3.25. Narrows
[ADR 077](077-show-dont-tell-ui.md) (show, don't tell) for the first run only.
Uses [ADR 062](062-signing-in-to-github-from-irori.md) (signing in to GitHub
from irori) and the Git-optional vaults of 0.3.13 ([GIT](../GIT.md) "Without
Git installed").

Since [ADR 107](107-settings-apply-and-adding-asks-less.md) the start screen's forms use the defaults of decision 3 too,
and a folder that is taken gets a free name in both.

## Context

A new device opened on the start screen, which after ADR 077 showed a row of
buttons — open a folder, clone from GitHub, create, an SSH host, restore — and
"—" where it used to explain. A person who had never used irori had to know
what a vault was, whether they needed Git, and where to put the folder, and had
to type a parent folder and a folder name to make one. Having made a vault,
they then had to tick it and create a workspace before anything opened.

The owner asked on 2026-12-04 for a more careful first-run instruction: first
ask whether the person uses Git, then let them finish setting up with clicks
and as little typing as possible. The goal is one vault ready to use, and no
further.

## Decisions

1. **A guide replaces the start screen on a device's first run.** When the
   device has no vault and no workspace, and the guide was neither finished nor
   put aside (`DeviceSettings.setupDone`), the start screen shows the guide. A
   device that has had a vault or a workspace, however it got one, is past its
   first run: `setupDone` is set the first time the start screen sees one, so a
   person who later removes every vault gets the start screen, not the guide.
2. **One question a screen, answered by a click.** Language → Git → (with Git)
   tools → vault. A progress row names the steps; **戻る** goes one step back
   and **あとで設定する** puts the guide aside for the start screen, which keeps
   **ガイドに沿って始める** to open it again.
   - **Language** is asked first, since a new device starts in English
     (ADR 011): 日本語 or English, applied at once.
   - **Git**: **Git を使わずに始める** (the suggestion when unsure) or
     **Git を使う**. The answer decides what the later steps offer.
   - **Tools**, with Git only: a checklist of Git (found, or **Git を入手**,
     **再確認** and **Git を使わずに続ける**), GitHub (optional; signed in, or
     ADR 062's sign-in in place), and the commit author. The author is required
     before going on, so the first commit does not fail; GitHub's sign-in fills
     it, and otherwise the account's name and address are offered to save.
   - **Vault**: where it comes from — **新しく作る**, **GitHub から取得** (with
     Git and GitHub) and **手元のフォルダを開く** — with only what that source
     needs below it.
3. **Nothing needs typing on the simplest path.** A new vault is named
   マイノート / My notes and goes into `~/irori`, beside the irori agent's
   folder as the `irori` command already does (ADR 025); **変更** chooses
   another parent with the system dialog. With GitHub signed in, a new vault
   also gets a private repository on the account, named from the vault
   (`notes` when the name has no letters GitHub accepts). A clone is chosen from
   the account's repositories (`gh api user/repos`, one page, most recently
   pushed first, archived ones left out) or typed as a URL or `owner/name`, and
   goes into a folder named after the repository. The layers stay all three
   under **詳細設定**.
4. **"Without Git" means no repository.** A vault made on that path is an
   ordinary folder even where Git is installed (`CreateSpace.git: false`), with
   no first commit; **Git を始める** in **変更** turns it into a repository
   later, as for any folder vault.
5. **The guide ends with the vault open.** The start screen makes a workspace
   of the one vault (マイワークスペース / My workspace) and opens it, as it would
   after ticking the vault and pressing **ワークスペースを作成**.
6. **Out of the guide**: choosing the CLI the irori agent runs on, restoring
   the environment saved on GitHub (ADR 026), SSH hosts and combining vaults.
   They are past the one-vault goal or bring their own vaults, and stay on the
   start screen and in the settings. A new device that restores an environment
   puts the guide aside with **あとで設定する** and restores from the start
   screen; the restored vaults mark the device past its first run.
7. **The host offers three narrow requests.** `setupCheck` says whether
   `git --version` runs and where a new vault goes by default; it creates
   nothing. `prepareSetupFolder` makes that one folder, `~/irori`, when the guide
   is about to put something in it. `githubRepositories` lists the signed-in
   account's repositories through gh, which keeps the token (ADR 026).

## Consequences

- The guide's screens carry a heading, one short line under it and one line
  under each large choice. That is more words than ADR 077 allows elsewhere;
  this decision keeps them to the first run, where the person cannot yet read
  irori's controls. The start screen and the settings are unchanged.
- Until the device's vaults and workspaces are read, a device whose guide is
  not done shows nothing rather than the start screen, so a first run does not
  flash it before the guide.
- UI smokes that start a device with no vault and expect the start screen seed
  `setupDone: true` (`ui-smoke`, and `account-ui-smoke`'s restoring device);
  `setup-guide-ui-smoke` covers the guide.
- A repository list longer than one page shows the 100 most recently pushed;
  others are typed.
