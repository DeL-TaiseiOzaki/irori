# 087 — A vault on an SSH host commits and syncs from the window

Date: 2026-12-08. Status: owner request; implemented for 0.3.37. Amends
[ADR 061](061-vaults-on-ssh-hosts.md) D7 ("shown, not changed") for Git's
writing operations, its last part, and
[ADR 086](086-a-vault-on-an-ssh-host-changes-its-schema-and-settings-from-the-window.md)
and its "Not in this step" item on Git. Builds on [GIT](../GIT.md) and
[ADR 062](062-signing-in-to-github-from-irori.md) (the Git author).

## Context

After ADR 086 a vault on an SSH host had every layer and its settings changed
from the window, and its Git was still only read: status, diffs, history and
conflicts showed, but staging, commits, Fetch, Pull, merging and Push were not
offered, and its home said **View changes** where a vault here says **Review and
commit**. The owner asked on 2026-12-08 that a vault on an SSH host commit and
sync from the window too, done properly.

The vault host already ran the `GitService` that reads the vault's Git, with the
guards a Git operation waits for on the person's device. What it did not have
was a way for the window to know whose name its commits would carry: on the
person's device, Git uses the author set in the settings or the setup guide
(ADR 062), which is that device's `git config --global`. The host's Git reads
its own configuration, which may name no one.

## Decisions

1. **The host's Git writes the vault's repository.** `forwardedGit` in
   `src/remote/protocol.ts` sends `gitStage`, `gitStageMany`, `gitCommit`,
   `gitSync` (Fetch, Pull, merge, Push), `gitResolve`, `gitInit`,
   `gitSubmoduleInit` and `gitSubmoduleAdd` to the vault's host under their
   own names and argument checks. The host runs them through its `GitService`
   as the main process does here: each waits for the host's file changes from
   the window and for connection setup, and a Pull, a merge, a resolved conflict
   and submodule checkouts wait for the vault's runs as well (ADR 020 D5); the
   window hears of the change through the host's file event.
2. **The host's configuration and access, not this device's.** Git there uses
   the host's configuration, credential helpers, GitHub CLI and SSH keys. irori
   sends no credential to the host; a push the host cannot make is refused
   there, in Git's words with the advice irori gives here. The Git panel of
   such a vault says so: **Git on <host>**, with a note that it signs in as Git
   does there.
3. **The author is the host's, and is set there.** `gitIdentity` reads the
   author a commit in the repository carries, from Git's configuration where
   the vault is (the repository's own, else the person's). For a vault on a
   host the commit form shows it; while it names no one, committing waits, and
   **Set the author…** writes it to the host's `git config --global`
   (`saveHostGitAuthor`), offered as this device's author for the person to
   check. irori never uses this device's author for a commit on the host
   without it being saved there, so the host's own `git commit` and irori's
   agree.
4. **A pulled declaration comes to this device too.** A Pull or merge that takes
   in a new `.irori/scope.json` there (ADR 028) makes the window ask the host for
   its vaults again (`RemoteHosts.reload`), as a settings change does (ADR 086).
5. **GitHub opens here.** **Open on GitHub** reads the repository the host's
   Git names and opens it in this device's browser.
6. **Publishing to GitHub stays on the host.** **Publish to GitHub…** creates
   the repository with the GitHub CLI signed in where the vault is. For a vault
   on a host that is the host's account, which the window does not show, so it
   is not offered; a remote is added in the host's terminal, as a remote is
   added outside irori here.

## Consequences

- A vault on an SSH host is used from the window as one here: its files of
  every layer, its settings and its Git.
- A host whose Git names no author asks once, from the commit form, and every
  vault on that host then commits under it.
- `tests/remote-hosts.test.ts` starts Git in a stand-in host's vault from the
  window, sets the author there, stages and commits, pushes to a bare remote,
  fetches and pulls a commit made elsewhere, is refused a push the remote
  rejects, merges into a conflict and resolves it, pushes the merge with the
  authorship notes, takes in a pulled `.irori/scope.json`, and is refused a
  submodule that is not on GitHub by the host's rules.
  `scripts/remote-hosts-ui-smoke.ts` does the same journey through the window:
  **Start Git**, the author offered as this computer's and saved on the host,
  **Stage all**, **Commit**, **Push**, **Fetch** and **Pull**.
- Not in this step: **Publish to GitHub…** for a vault on a host, kept copies
  of materials (`sourceText`, `locateSource`, `restoreSource`), and choosing
  the work folder there.
- irori-templete is not changed.
