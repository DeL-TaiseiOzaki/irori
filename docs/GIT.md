# Per-space Git collaboration

For line feedback on working and staged diffs, and batching it into an agent's
draft, see [Review feedback](REVIEW.md) (0.3.55).

Version 0.1.4 provides a nonmodal **ソース管理** sidebar, file-row and bulk
stage/unstage, a top commit composer and center-pane diffs. Opening Git flushes
the note automatically; editing and autosave continue beside the pane. The note
stays mounted while a diff is displayed. Partial index contents and separate
push confirmation remain. See [the daily-workflow follow-up](DAILY-WORKFLOW.md).

The original 2026-09-13 change-review sheet established the graphite `#25282c`,
paper `#fafaf8`, ink `#22292e`, muted `#626b75`, rule `#dfe3e5` and ember `#c88435`
palette. The sidebar keeps those tokens and existing Noto Sans JP/system
typography, with monospace for patches and revisions. Repository ownership and
the distinction between local commits and remote operations remain visible.

```text
repository / branch       note or selected diff
commit message / commit   return to note
changes | history
file selection / + / -
```

## Implemented journey

Open **ソース管理** in workspace navigation. The repository selector keeps each
independent repository's changes, branch and history separate. Select a file to
review its diff, or use its row's **＋**/**−** to stage/unstage. Already staged
changes appear separately and can be inspected or removed from the index without
reverting the working file. Partial staging performed in another tool is
preserved: a commit includes the displayed index, while later unstaged edits
stay on disk. The staged list and message are the review; **コミット** creates
the local commit directly. It does not push.

A row in **変更** also has **破棄** (on hover and focus, and in its menu). After a
confirmation that names the file, what is not staged of it is given up. Whatever
is in the file goes to the system's trash first, on an SSH host to the trash
there; then a changed or deleted file is restored from the index
(`git restore --worktree`). Where the trash refuses, nothing is changed
([ADR 107](decisions/107-settings-apply-and-adding-asks-less.md)). It is not
offered for a conflict, a submodule, or a file with unsaved words.

**履歴** paginates local commits, with first-parent commit diffs. **その他 → Fetch**
fetches the selected remote branch without touching the working tree. Counts
describe the locally observed remote-tracking history, not a continuous online
observation. **Pull** fetches and accepts only a fast-forward into a clean
working tree.
**その他 → 履歴を統合** explicitly starts Git's normal merge without an automatic
merge commit. Conflicts show base/ours/theirs and a manual result field. Resolving
a supported text conflict saves the result, stages that path, and retains the
observed versions in private device-local `git-recovery/` files before replacement.
Delete/modify conflicts offer an explicit deletion choice. Finishing the merge
requires a reviewed commit.

Before a Pull or a merge irori looks for files Git does not track, ignored ones
among them, where the incoming content would go. If there are any it changes
nothing and names them. Git's `--no-overwrite-ignore` alone does not do this: a
merge that is not a fast-forward does not heed it.

**Push** opens a confirmation naming the space, branch, remote and exact commit
to push. Push uses one explicit source OID and destination branch; it disables
force, recursive submodule publication and follow-tags, and refuses
mirror/multiple-push-URL remotes. Native rejection retains local commits and
index/worktree changes. GitHub remotes offer an explicit **GitHub を開く** action
under **その他**; irori does not create pull requests or bypass branch protections.

### Authorship notes

Since 0.1.21 a commit made here carries the
[Git AI Standard v3](https://github.com/git-ai-project/git-ai/blob/main/specs/git_ai_standard_v3.0.0.md)
note naming, as `h_` entries, the lines a person wrote or revised, under
`refs/notes/ai`, and the sync actions carry that ref the way git-ai does — see
[AUTHORSHIP](AUTHORSHIP.md) for what the note says and how it is read.
GitHub から取得, Fetch, Pull and 履歴を統合 discover `refs/notes/ai` with
`ls-remote --refs` after receiving the branch, then fetch
`+refs/notes/ai:refs/notes/ai-remote/<remote>` when it exists. A remote without
the ref is an ordinary success. A discovery or notes-fetch failure leaves the
received checkout intact and reports that the person's lines could not be
received; the person can retry with Fetch. The tracking
ref is merged into the local `refs/notes/ai` with `git notes merge -s ours`
(copied when there is no local ref), so a note both sides wrote keeps this
device's version and a note only the remote changed arrives as written. Push
sends `refs/notes/ai:refs/notes/ai` after the branch, with the same flags and
never forced; a rejected notes push leaves the branch pushed and says so in the
result, and a Fetch merges what the remote has so the next Push lands. The push
confirmation states that the notes ref goes along when it exists.

A note is attached to one commit SHA. GitHub's squash and rebase merge buttons
create new commits on the base branch, which carry no note; the notes stay on
the branch's own commits, unreachable from `main`'s history once the branch is
deleted. git-ai answers this with a GitHub Actions workflow (`git ai ci`) that
rewrites the attribution onto the merge commit at merge time; irori has no
equivalent, so a knowledge base merged that way keeps its attributions only in
the merge commits of a plain merge or in irori's own device records. `git notes
merge` can also refuse when another tool left a notes merge unfinished in the
repository; the result names it and the branch operation is unaffected.

**スペースを追加 → GitHub から取得** accepts a GitHub HTTPS/SSH repository URL, a chosen parent directory and a new folder name. Since 0.3.39 it also lists the repository's branches (`ls-remote --symref`, HEAD's first and chosen as the default) and clones the one picked with `--branch`; when the list cannot be read, a branch name may be typed, empty for the default ([ADR 088](decisions/088-branches-are-chosen-at-clone-and-switched-from-the-window.md)). Native clone runs without recursive submodule initialization, imports the authorship notes, fetches the vault's submodules (see below), and then returns to the existing inspected registration flow. A notes-only failure still permits registration of the completed checkout and displays a notice. Existing directories are never overwritten. Failed-clone leftovers are not removed by irori; retries can use another name. A duplicate portable scope identity still follows the existing registration policy.

### Submodules

Since 0.1.66 a vault can hold other repositories as submodules
([ADR 022](decisions/022-submodules.md)). **その他 → submodule を追加…** clones a
GitHub repository into a new Knowledge folder with `git submodule add`; Git
stages it with `.gitmodules`. Once a vault has submodules, a picker above the
repository bar chooses the repository the view acts on: the vault or one of its
submodules. A submodule's edits, commits, pushes, pulls and history are its own.
The vault lists a submodule only when it is on a different commit from the one
recorded, and committing that records the new commit (the diff lists the commits
moved over). A pull of the vault moves a clean submodule to the newly recorded
commit by fast-forward, fetching it if needed, and otherwise says to pull the
submodule. It also leaves a submodule where the new commit would overwrite a file
Git does not track; pulling the submodule then names the file. Submodules not
fetched yet show as 未取得 with **取得**; cloning a vault fetches them. A fetched
submodule is put on its branch at the recorded commit when that commit is on it.
Only GitHub HTTPS/SSH remotes are fetched, with every other Git transport turned
off for the command.

### Switching branches

Since 0.3.39 the branch name in the repository bar opens **ブランチを切り替え**
for the repository the view acts on, the vault or a submodule
([ADR 088](decisions/088-branches-are-chosen-at-clone-and-switched-from-the-window.md)).
`GitService.branches` lists local branches and the remote's (`ls-remote` of the
branch's remote, else `origin`), falling back to the remote-tracking refs last
fetched, with a notice, when the remote cannot be reached. `switchBranch` runs in
the files queue, like a pull: it refuses an operation in progress, any change,
an unborn HEAD and a stale review token; fetches a remote-only branch into its
remote-tracking ref; checks the paths the switch would change as a pull's
incoming paths (no contents or nested scope) and, when `.irori/scope.json`
differs, that the branch's declaration exists, keeps the `scopeId` and passes the
pulled-declaration checks; then runs `git switch --no-guess
--no-overwrite-ignore`, creating a tracking branch for a remote-only one. A
changed declaration is reloaded, and a vault switch moves clean submodules to the
commits the branch records. Unlike a pull it also moves one that is on no branch,
and takes one back to an older commit or another line: its branch is put there,
and when no other branch or remote branch holds the commit it leaves,
`refs/irori/kept/<commit>` in the submodule does. A commit the branch left did
not record is not moved from unless another branch holds it. The result names a
submodule that stays, with any untracked file in the way, and `git submodule
update` as what puts it there.

A submodule the branch does not have leaves the tree with everything in its folder
(ADR 088, decision 8). `src/git/set-aside.ts` renames the folder into
`.git/irori-set-aside/<folder>-<id>`, with `<folder>-<id>.json` beside it naming the
submodule, its path, its URL and the commit recorded; an empty folder stands in
until Git removes it, so a switch cut off there shows the submodule as 未取得 and
**取得** puts it back. Everything that could refuse is checked before the first
rename: uncommitted or untracked files, a registered vault or Contents folder
inside, a `.git` that is not the vault's own folder. After the checkout, and after
one that failed, each submodule the index has and whose files are not here gets its
folder back. Where the branch keeps the submodule at another path the folder goes
there, and its `.git` link and the repository's `core.worktree` are written anew,
with those of the submodules inside it. A folder is recognised by the submodule's
name, or by its path and URL; one of the same name whose URL differs and whose
repository lacks the recorded commit is another repository and stays aside. A Pull
and a merge do the same, and name where a folder that left is kept. On Windows
irori's own watcher of the vault is closed while the folders move, since Windows
moves no folder with a watched one inside. Only the vault's own submodules are
handled, not those inside a submodule that is switched or pulled itself.

A submodule registered as a vault of its own is never moved, fetched or set aside by
the outer vault's operations. The check of the paths a switch, a Pull or a merge would
change lets one thing of it pass: another commit recorded for it (`innerRecords`). The
outer vault then records that commit, and `follow` leaves the inner vault alone and
names it, with the words of a submodule to Pull in, while its HEAD does not contain the
commit. Everything else is refused before anything moves, naming the submodule ("The
submodule … is also a registered vault"): a side that lacks the submodule or has files
or another repository at its place, and a merge of two records of which neither comes
after the other, which Git would leave as a conflict. A side that writes into a
registered vault that is no submodule is refused too ("This file belongs to another
space."). A registered vault that irori could not open (`closedInside`) is not in the
list those checks read, so any change at its path is refused, another commit recorded
for it too, while its folder holds anything; a submodule that has one inside is not set
aside. The outer vault's changes
never list the inner vault for being on another commit, and its commits do not take that
commit in; only the record a merge brings is listed, until the merge is committed.

To get a folder back by hand, move it from `.git/irori-set-aside` to the path its
`.json` names; its link to the repository works again there.

A submodule switch leaves the vault with the gitlink move to commit.
A contents repository's card switches its clone with `RepositoryGit.switch`
(HTTPS/SSH transports only) and records the branch in
`.irori/repositories.json`. For a vault on an SSH host the list and the switch
run on the host.

### Making a vault here and publishing it

Since 0.1.53 the direction also runs the other way: a vault can start in irori
and become a GitHub repository.

**vault を追加 → 新しく作成** takes a parent folder, a new folder name and the
vault's name. The host (`GitService.create`) applies the clone's destination
rules — never an existing folder, never inside a registered space or cloud
materials — makes the folder, runs `git init` and points `HEAD` at `main`
whatever `init.defaultBranch` says. Registration then writes `.irori/scope.json`
and the `.gitignore` excluding `/contents/`, and `firstCommit` commits exactly
those two paths with the person's own Git identity, hooks and signing. A commit
that fails leaves the vault registered and returns the reason as a notice. When
no author is configured, that notice says to set one with **作成者を設定…** in
the vault's Changes and commit what is listed. For a vault on this computer the
Changes view reads `gitIdentity` with each status and, while a part is unset,
shows that note with **作成者を設定…**, which saves this device's author
(`saveGitAuthor`, as Settings → Account does); unlike a vault on an SSH host the
commit does not wait for it, since Git may make one up from the user and host
names. A
folder whose registration fails is removed only while it holds nothing beyond
`.git`, `.irori` and `.gitignore`.

A registered vault that is an ordinary folder reports `initializable` in its
status, and the 変更 view offers **Git を始める** (`gitInit`); a folder inside
another repository or with a `.git` entry Git cannot read is not offered it.

### Without Git installed

Since 0.3.13 Git is optional for notes. When the `git` executable cannot be
started because it is not on the PATH irori gives child processes (`ENOENT`),
`GitProcess` raises `GitMissingError` instead of a generic start failure. On
macOS, `/usr/bin/git` without the Command Line Tools is a stand-in that starts,
asks macOS to install them and fails with xcrun's or xcode-select's message;
such a failure of a command that cannot run hooks raises
`GitMissingError` too, naming the Command Line Developer Tools. Then:

- `inspectRepository` reports every folder, including one with a `.git`
  entry, as an ordinary `folder` that can be registered, with a detail saying
  it opens without Git.
- `GitService.create` keeps the new folder without `git init`, registration
  writes `.irori/scope.json` and `.gitignore` as usual, and `firstCommit`
  returns a notice that the vault was made without Git instead of a failed
  commit.
- `status` returns `available: false` with `missing: true`; the 変更 view
  shows "Git が見つかりません" and no **Git を始める**, and `gitInit` refuses with
  the same error. Once Git is installed the folder is `initializable` again.
- Clone, submodule, publish and environment restore need Git and fail with
  that error's message.

The SSH vault host and the irori agent's vault creation go through the same
service, so they behave the same on a host without Git.

A vault with a commit and no remote shows **GitHub に公開…** (`gitPublish`),
also offered as **GitHub にも作成** on the start screen and **GitHub にもリポジトリを作る** in guided setup. irori runs
the GitHub CLI with `GH_HOST=github.com` and prompts disabled:
`gh api user` and `gh api user/orgs` list where the repository may go (without
the `read:org` scope only the account itself), and `gh repo create
<owner>/<name> --private|--public` creates it empty. The remote URL follows
`gh config get git_protocol` (SSH or HTTPS). irori then adds it as `origin`,
sets the branch's upstream, and sends the reviewed commit and `refs/notes/ai`
through the same single-refspec push as **Push**, so the credential fallback to
gh applies. The remote-tracking ref is set to the pushed commit. When the
repository is created but sending fails, the error says so and the remote stays
set for a later **Push**; the repository on GitHub is never deleted by irori.
gh keeps the token; irori reads only account names and exit status, and its
diagnostics are redacted like Git's.

### A vault on an SSH host

Since 0.3.37 a vault on an SSH host takes the same Git actions from the window
([ADR 087](decisions/087-a-vault-on-an-ssh-host-commits-and-syncs-from-the-window.md)):
staging, **コミット**, Fetch, Pull, **履歴を統合** with conflict resolution, Push,
**Git を始める**, submodules and **GitHub を開く**. The vault host's `GitService`
runs them on the host, with the host's Git configuration, credential helpers,
GitHub CLI and SSH keys; nothing of this device's is sent. The panel says
**<host> の Git**. A commit there carries the author Git's configuration names
there (`gitIdentity`); while it names no one, the commit form waits and offers
**作成者を設定…**, which writes `git config --global` on the host, filled in
with this device's author to check. **GitHub に公開…** is not offered for such a
vault: it would use the host's GitHub CLI account.

## Boundaries and recovery

- Native Git runs through typed, Zod-validated HostAPI calls. No raw renderer command/IPC interface is added. Arguments and literal pathspecs preserve spaces, Japanese, newlines and glob-like filenames without shell interpolation. Native credential helpers, SSH, hooks and signing remain effective; provider model calls are unnecessary.
- Git mutations queue per working tree. The host prevents overlap with agent execution, file saves/registration and cloud attachment changes. Shutdown waits for Git operations to finish. Process output and runtime are bounded (4 MiB; 30 seconds locally, 90 seconds for transport); termination settles before releasing the mutation lock.
- Review tokens detect observed HEAD/index/remote changes and changed selected file bytes before staging or resolving. An outdated commit or push review is rejected. Unsaved conflict text blocks navigation and remains in the sheet after a stale-resolution rejection so the user can review the new versions and retry.
- Contents and nested registered scopes are excluded from working-tree scans and history diffs; a commit with nothing else still shows its author, date and message. A separate index inspection surfaces already staged foreign paths and blocks their commit; users can unstage them. The commit a merge records for a submodule that is a registered vault is not blocked. Symlink/directory/submodule staging is refused. Incoming edits to contents or nested ownership are refused before merge, except another commit recorded for such a submodule. An incoming `.irori/scope.json` is taken when it keeps the `scopeId`, passes the checks a local layer rename applies and was not also changed on this side; it is then read again so renamed layers, names and the look apply without a restart. A removed declaration, another identity or one that fails those checks is refused before merge ([ADR 028](decisions/028-generated-indexes.md)).
- A status reports the index's lock file (`lock`, when it last changed) while one is there. `removeLock` deletes it only on request, after a confirmation that no Git program is running, only the lock the person saw, not one changed in the last 30 seconds, and not while irori's own Git or one of the vault's agents may be running (the files queue, like a pull). irori never removes a lock by itself.
- No hard reset, worktree restore beyond the confirmed **破棄** of one file, implicit stash, forced push or automatic conflict choice is used. Index-only removal is explicit, including removing an initial staged file whose working bytes have changed. Existing hooks may reject an operation; their raw output and credential-bearing transport diagnostics are not returned to the renderer.
- The authorship note is written after `git commit` returns, through `git fast-import` with the current `refs/notes/ai` tip as its parent, which git refuses to move unless the new tip contains that one; a note another process attached in between is kept and the commit result says the note was not written. An existing note on the commit is merged, never replaced; one irori cannot read is left alone.

These checks coordinate this application instance, not arbitrary external Git clients or hostile concurrent filesystem writers. There remains a narrow check-to-operation race; native Git's own index/ref locks and conflict checks still apply. Hooks and native configuration belong to the user's repository trust model. Rebase/cherry-pick continuation, merge abort, branch creation, renaming and deletion, switching with uncommitted changes, remote editing, automatic fetch, and binary/large-file conflict editing are outside this slice. Uncommitted resolution typing survives refresh/rejection in the live sheet but is not a persistent crash-recovery draft. Text review/resolution is bounded at 2 MiB; Git output and change lists also have limits. A status lists at most 4,000 changes, conflicts and staged files first, and counts the rest (`omitted`); a commit then checks every staged path, listed or not, before Git runs.

## Verification

`npm run build` passes. `npm test` passes 42 behavior tests, with four opt-in native harness/rclone controls skipped. The 12 new Git tests use real temporary repositories and local bare remotes: exact paths and initial commits, partial staging, unstage without deleting work, stale reviews, scope/contents isolation, native hook rejection and diagnostic redaction, serialization of duplicate commits, fetch/fast-forward/push, divergent history, text and delete/modify merge resolution with recovery copies, remote retargeting, and clone input/destination validation.

`xvfb-run -a npm run test:ui` passes all five scripts: existing editor/session, cloud protocol fixtures, harness protocol fixtures, layered explorer, and the new Git journey. The actual Electron Git journey additionally tests review/commit/share, history isolation, native divergence and merge, preserving unsaved resolution text after a stale-result rejection, editor refresh, modal focus return, 1024px bounds, and real clone/registration. Clone's GitHub URL is rewritten to a disposable local bare repository through a test-only Git config; this is real Git execution, not an authenticated GitHub transport acceptance test. Screenshot/log evidence stays in ignored `test-results/`.

Live GitHub login/credential-expiry/branch-protection acceptance and native Windows/macOS execution remain open. No real account publication, real cloud operation, inference, installer or release is implied by the local fixtures.

The running VM preview was restarted normally after verification. Its separate **Git連携を試す** workspace provides a prepared diff and a local bare remote for review/commit/share; existing personal/team sample bytes were preserved. The demo is ignored device state, described in [VM-PREVIEW](VM-PREVIEW.md).

Git behavior follows the native executable and first-party documentation: [status porcelain](https://git-scm.com/docs/git-status), [staging and commit](https://git-scm.com/docs/git-commit), [index-only restore](https://git-scm.com/docs/git-restore), [merge without automatic commits](https://git-scm.com/docs/git-merge), and [explicit push refspecs](https://git-scm.com/docs/git-push). Authentication uses existing credential helpers/SSH. No provider model call is needed for this feature.
