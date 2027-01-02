---
title: Git and sharing
description: Review diffs, record changes, and share them with a remote such as GitHub. Work with submodules and GitHub repositories in Contents.
---

## Record changes

Open **Changes** in a vault and select a file to review its diff. Stage the changes to record, enter a message, and choose **Commit**.

A commit records local history; it has not been sent to a remote yet. Partial staging performed in another tool is preserved.

**Discard** on a row undoes a change you have not staged. After you confirm, the file returns to what was last staged or committed, and a new file is removed. What it held before goes to the system trash.

A commit carries the author set in Git on this computer. While none is set, **Changes** says so: **Set the author…** saves a name and email there, as **Settings → Account → Git author** does. A new vault made without an author is created all the same, and its first commit waits in **Changes** until one is set.

When there are more than 4,000 changes, **Changes** lists 4,000 of them, staged files first, and says how many more there are. Stage and commit those listed, and the rest appear. Add files you do not mean to commit to `.gitignore`.

While Git's lock file (`index.lock`) is in the repository, nothing can be staged, committed or pulled, and **Changes** says so. If Git is running elsewhere, in a terminal, an editor or a sync tool, wait for it to finish. If none is, an interrupted Git left the file behind: choose **Remove the lock file…** and confirm. irori does not remove a lock that changed moments ago or while an agent runs in the vault.

## Without Git

Without Git installed you can still create and open vaults and edit notes. **Changes** says Git is not installed, and history, sync and getting a vault from GitHub are unavailable. Once you install Git, **Start Git** appears there and begins that vault's history.

On a Mac, Git comes with the Command Line Developer Tools. Until they are installed, **Changes** says Git is not installed, and macOS may offer to install them; installing them from that prompt is enough.

## Sync with a remote

**Fetch**, in the **More Git actions** menu, receives remote history. **Pull** brings it in when the working tree is clean and the branch can fast-forward.

**Push** asks you to confirm the vault, branch, remote, and exact commit being sent. Git uses your existing authentication. Each vault keeps its own independent history.

For a [vault on an SSH host](ssh-hosts.md#section-10), Git runs on the host, with the host's configuration, authentication and commit author.

While an agent runs, you can still stage, commit, push, and fetch. **Pull**, **Merge history**, resolving a conflict, and fetching a submodule change the vault's files, so they wait until runs in that vault end; runs in other vaults do not hold them, and neither does a conversation of the irori agent that has handed no work to the vault. While a routine runs, every Git operation waits so that its record of changes stays right.

## Switch branches

Choose the branch name in the repository row of **Changes** to open **Switch branch**. Pick a branch and choose **Switch**. The list holds this computer's branches and, under **Only on the remote**, branches only the remote has. A remote-only branch is fetched, and a local branch of the same name is made to track it. When the remote cannot be reached, the list shows the branches last fetched.

A switch waits until nothing is uncommitted and no other Git operation is underway: commit your changes first. It is also refused when the branch has no definition of this vault (`.irori/scope.json`) or has another vault's. Because switching changes the vault's files, it waits, like **Pull**, until runs in that vault end. Switching the vault moves its submodules to the commits that branch records, older ones included. A submodule with uncommitted changes, or with a commit of its own that would be lost, stays where it is, and the result says so.

A submodule the branch does not have leaves the vault's tree, and comes back with everything in its folder when you switch to a branch that has it. Until then the folder is kept whole in `.git/irori-set-aside` in the vault, the files Git ignores included, such as the Contents of a vault inside it. If the submodule has uncommitted changes or files Git does not track, or its folder cannot be moved, the vault stays on its branch and the message names the submodule.

## Review history and conflicts

Open earlier commits and diffs in **History**. To integrate diverged history, choose **More Git actions → Merge history**.

If files conflict, compare the base, local, and incoming versions and edit the result. Stage resolved files and review them before making the merge commit. A failed Push or Pull does not forcefully replace local work.

## Publish to GitHub

Choose **Also create on GitHub** when creating a vault. For an existing local folder, use **Start Git**; without a remote, use **Publish to GitHub…**.

This requires the GitHub CLI `gh` and its authentication. Review the account, repository name, and visibility. New repositories default to private. irori does not create pull requests from inside the app.

## Submodules

A vault can hold other GitHub repositories as submodules. In **Changes**, choose **More Git actions → Add a submodule…**, enter the **GitHub repository URL** and a new **Folder** in Knowledge, and choose **Add**. Git stages the submodule; commit it in the vault to record it.

Once a vault has submodules, the **Repository** picker in **Changes** chooses the vault or a submodule. Each commits, pushes, pulls and keeps its history and branches on its own, and the vault records which commit each submodule is on. A submodule's branch is [switched](#section-4) from its branch name too; that changes the submodule's commit, so commit it in the vault to record it.

Pulling the vault moves a submodule along when it has nothing uncommitted. A submodule that cannot move stays where it is, and the result says so. A submodule you added to irori as a vault of its own is not moved by the outer vault's **Pull**, **Merge history** or branch switch: the outer vault goes on, and you pull the inner one in its own vault. If the other side does not have that submodule, or changes one whose vault irori cannot open, the operation is refused. When a **Pull** or **Merge history** takes a submodule out of the vault, its folder is kept in `.git/irori-set-aside` and the result says where. Cloning a vault with **Clone from GitHub** under **+** on the home fetches its submodules too. A submodule not fetched yet shows as **Not fetched**, with **Fetch**.

## GitHub repositories in Contents

A vault's Contents can hold a GitHub repository, such as a project's code. In the vault's **Connect**, choose **GitHub** as the source, and enter the repository's HTTPS or SSH URL and, if needed, a **Branch**. Use **Choose where to clone** to have irori clone it into a folder you pick, or **Choose a clone** for a clone already on this computer. Check the name and choose **Clone and connect** (**Register and connect** for an existing clone).

The vault records only the repository's URL, in `.irori/repositories.json`; each computer keeps its own clone. On another computer, the connection's **Clone** clones it where you choose.

A repository connection is read-only unless you turn on **Allow editing**. **Update** fetches and moves the checked-out branch forward. It changes nothing, and says why, when the clone has uncommitted changes, commits of its own, or a file Git does not track that the update would overwrite. irori does not commit or push there; use a terminal or an agent. See [synced folders](sync-folders.md) for what all connections share.

**Switch branch** moves the clone to one of its branches or to a branch only the remote has. It waits until nothing is uncommitted. The branch chosen is recorded in `.irori/repositories.json`, so another computer's **Clone** checks out that branch too.

**GitHub repositories and branches**, the branch button in the explorer's Knowledge heading and on the Knowledge card of a vault's home, lists the vault's own repository, its submodules and the repositories connected in Contents, each with its branch. **Open on GitHub** opens one at that branch.

## Repositories that run programs

When a repository's own Git configuration runs programs (hooks, filters, diff and merge drivers, credential and SSH helpers), irori shows what they are and asks before it uses Git there. **Allow** lets Git run; irori asks again when they change. With **Don't allow**, Git does not run in that repository. Do not allow programs you do not recognize.
