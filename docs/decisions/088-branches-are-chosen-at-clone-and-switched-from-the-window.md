# 088 — Branches are chosen at clone and switched from the window

Date: 2026-12-09. Status: owner request; implemented for 0.3.39. Amends
[ADR 046](046-github-repositories-in-contents.md) D6 ("irori never … switches
branches there") and the [GIT](../GIT.md) boundary that left branch switching
outside the Git slice. Builds on [ADR 022](022-submodules.md) (submodules),
[ADR 028](028-generated-indexes.md) (a declaration taken in from Git),
[ADR 075](075-the-irori-command-has-what-the-window-has.md) and
[ADR 080](080-first-run-setup-guide.md) (the setup guide's clone).

## Context

Cloning a vault from GitHub, on the start screen or in the setup guide, always
checked out the branch the repository's HEAD names; a vault kept on another
branch could not be taken from the window. Once cloned, a vault, a submodule of
its knowledge and a GitHub repository connected in contents stayed on the branch
they had: the Git panel showed the branch and offered no way to change it, and
ADR 046 kept irori from switching branches in a contents repository at all. On
2026-12-09 the owner asked to choose the branch when making a vault from GitHub,
and to switch branches later, the same way for the vault, its knowledge and the
repositories tied to its contents.

## Decisions

1. **A clone takes a branch.** **GitHub から取得** on the start screen and in the
   setup guide lists the repository's branches (`gitRemoteBranches`, Git's
   `ls-remote --symref` of the URL) with the one HEAD names first, chosen and
   marked as the default. A branch picked there is passed to `git clone
   --branch`; none passes nothing, as before. When the list cannot be read (no
   network, no access yet), the field becomes a text box: an empty one is the
   default branch, and a name is checked as a branch name before cloning.
   `irori clone --branch` does the same for agents (ADR 075), and a clone into
   an SSH host's vault passes the branch to the host.
2. **The branch name in Changes switches the repository.** In a vault's
   **Changes**, the branch name in the repository row opens **Switch branch**
   for the repository the panel shows: the vault, or a submodule chosen in the
   repository picker. It lists this device's branches and, under **Only on the
   remote**, those only the remote has (`gitBranches`); when the remote cannot be
   reached it lists the branches last fetched and says so. A remote-only branch
   is fetched and a local branch of the same name is made to track it.
3. **A switch changes no work.** It is refused while anything is uncommitted,
   while a merge or another Git operation is underway, and before the first
   commit. It runs `git switch --no-guess --no-overwrite-ignore`, so an ignored
   file the branch would replace stops it too. Like a Pull it changes the
   vault's files, so it waits for the vault's runs (ADR 020 D5), and its review
   token is checked as a Pull's is.
4. **The vault's definition comes along or the switch does not happen.** The
   paths the branch would change are checked as a Pull's incoming paths are:
   nothing may land in contents or a nested scope. A branch whose
   `.irori/scope.json` differs must keep the vault's `scopeId` and pass the
   checks a pulled declaration does (ADR 028); a branch without one, or with
   another vault's, is refused. A changed declaration is read again after the
   switch, so names and layers apply without a restart. Switching the vault
   moves its clean submodules to the commits the branch records, as a Pull
   does, and says which could not move. An older recorded commit is included
   (owner, 2027-01-01). A submodule stays only with uncommitted work, a file Git
   does not track in the way, a recorded commit that cannot be fetched, or a
   commit of its own that neither the branch left records nor another of its
   branches or remote branches keeps. A commit that only the vault's history
   names is kept in the submodule under `refs/irori/kept/`, so that Git does not
   clear it away.
5. **A submodule's switch is recorded by the vault.** Switching a submodule
   changes the commit the vault sees there; the vault lists it as a change, to
   commit as any submodule move (ADR 022).
6. **A contents repository switches from its card, and the vault records it.**
   A connected GitHub repository's card has **Switch branch**, with the same
   list and the same refusal over uncommitted changes. The clone's Git keeps
   only HTTPS and SSH transports for the fetch, as for **Update** (ADR 046). The
   branch chosen is written to the record in `.irori/repositories.json`, so
   another device's **Clone** checks it out. ADR 046 D6 stands otherwise: irori
   still does not commit, push or merge there.
7. **A vault on an SSH host switches on the host.** `gitBranches` and
   `gitSwitchBranch` are forwarded to the vault host with the other Git
   operations (ADR 087), and the window asks for the host's vaults again
   afterwards, since the branch may carry another declaration. Contents
   repositories are not connected to such a vault, so their switch is not
   forwarded.
8. **A submodule the branch does not have is set aside whole, and put back on the
   way back** (owner, 2027-01-01). Git leaves such a submodule's folder in the
   tree as an untracked change, and the switch back was then refused over it. The
   folder is moved as it is into `irori-set-aside` in the vault's `.git`, with the
   files Git does not track: a vault's Contents are ignored and nothing else holds
   them, so Git's own way of clearing a submodule would destroy them. A switch to
   a branch that has the submodule moves the folder to its place there, and the
   submodule goes to the recorded commit as decision 4 says. It is a rename; where
   none can be made (the vault's `.git` is elsewhere, as in a linked worktree, an
   earlier folder is still set aside, or the system refuses) the switch is refused
   before anything changes, and nothing is copied or deleted instead. It is refused
   too, naming the submodule, over uncommitted changes, files Git does not track
   and does not ignore, and a registered vault or a Contents folder of the vault
   inside the submodule. A submodule that is itself registered as a vault of its
   own is neither set aside nor moved. Where a switch, a Pull or a merge only
   records another commit of it, the outer vault goes on and the inner one stays as
   it is, its branch and files untouched: it moves by its own Pull (owner,
   2027-01-01). The result names it, as a submodule to Pull in, while it does not
   have the recorded commit. One that takes it out, or has another repository or
   files at its place, is refused ("This file belongs to another space."), with
   nothing moved; so is a merge of two records of which neither comes after the
   other, and any change of one that irori cannot open. A branch with something
   else at the place of any other submodule gets
   its own, and the folder stays aside. When a folder cannot be put back, the result says
   where it is, and the submodule's **Fetch** tries again. A Pull and a merge that
   take a submodule out do the same, and say where the folder is, since no switch
   brings it back.

## Consequences

- A vault, each submodule and each contents repository can be put on another
  branch from the window, and a vault can be cloned on the branch it is kept on.
- Agents switch branches with Git in their shell; no `irori` command is added
  for it. A switch made outside irori in a contents repository's clone does not
  update the vault's record of its branch.
- A folder set aside belongs to its submodule, not to a branch. When every branch
  that has the submodule is deleted, the folder stays in `.git/irori-set-aside`;
  a branch made again at a commit that has the submodule brings it back, and
  moving the folder by hand to the `path` in the `.json` beside it does too. irori
  has no list of these folders and never removes one. They go with the vault's
  `.git`, and take the disk space they took before.
- Creating, renaming and deleting branches, and switching with uncommitted
  changes carried over or stashed, are not offered.
- `tests/git.test.ts` lists a repository's branches with HEAD's first and clones
  the one chosen, and switches a vault to a local and a remote-only branch,
  refusing a branch without the vault's definition, a stale review, uncommitted
  changes, a bad name and a branch that does not exist, and listing the
  branches last fetched without a remote. `tests/git-submodules.test.ts`
  switches a submodule and records the move in the vault, and switches, pulls and
  merges over submodules that one side does not have.
  `tests/repository-connections.test.ts` switches a contents repository and
  checks its record. `tests/irori-command.test.ts` parses `clone --branch`;
  `tests/remote-hosts.test.ts` clones into a host's vault on a branch.
  `scripts/git-ui-smoke.ts`, `scripts/setup-guide-ui-smoke.ts` and
  `scripts/cloud-ui-smoke.ts` choose a branch at clone and switch a vault and a
  contents repository through the window.
