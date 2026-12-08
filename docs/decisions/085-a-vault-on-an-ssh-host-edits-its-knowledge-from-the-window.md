# 085 — A vault on an SSH host edits its knowledge from the window

Date: 2026-12-08. Status: owner request; implemented for 0.3.35. Amends
[ADR 061](061-vaults-on-ssh-hosts.md) D7 ("shown, not changed") for knowledge,
and [ADR 084](084-a-vault-on-an-ssh-host-changes-its-contents-from-the-window.md)
D2 and its "Not in this step" item on editing knowledge. Keeps ADR 061 D7 for
the Schema, the vault's settings and Git's writing operations. Amended by
[ADR 086](086-a-vault-on-an-ssh-host-changes-its-schema-and-settings-from-the-window.md)
(0.3.36): the Schema and the vault's settings change from the window too.

## Context

With ADR 084 a vault on an SSH host changed its Contents from the window, and
its knowledge still opened read-only: no new note, no today's note, no edit,
rename, move, deletion, comment or restoring a deleted note. The owner asked on
2026-12-08 that knowledge on an SSH host be edited as well.

On this computer those edits carry what names a note with it: a move rewrites
the links into it and carries its comments, material IDs and record of
human-written lines (ADR 006, 018, 036), and a deleted note goes to irori's
deleted notes. That logic was written as closures of the main process. The vault host
already runs the same `FileService`, `SearchService`, `KnowledgeStore`,
`AuthorshipStore`, `BundleService` and `GitService` for the vaults there.

## Decisions

1. **Knowledge changes from the window wherever the vault is.** The edits that
   carry a note's links, comments, material IDs and authorship
   (`moveNoteCarrying`, `moveKnowledgeEntry`, `vaultMoveLinks`, `moveToVault`,
   `copyEntry`, `trashKnowledgeEntry`) move into `src/host/knowledge-edits.ts`.
   The main process and the vault host build them from their own services, so
   a note moved on a host is carried as one moved here is.
2. **The host answers the knowledge operations.** `forwardedKnowledge` in
   `src/remote/protocol.ts` sends new notes and today's note, note moves and
   deletions, restoring a deleted note, comments, the links a move to another
   vault would break, the indexes and material IDs to the vault's host. The
   entry and document operations of ADR 084 (`forwardedContents`) now reach
   knowledge there too: new files and folders, uploads, saves with the record
   of human-written lines, drafts, images, renames, moves, copies and deletion.
3. **The same guards there.** A change waits for a Git operation there, and Git
   waits for a change. A move or deletion of knowledge waits for the vault's
   runs and connection setup; an addition or edit goes on during runs (ADR 020
   D5).
4. **Deleted notes stay on the host.** A deleted note goes to irori's deleted
   notes in the host's data and is restored from there. Another file or folder
   of knowledge goes to the host's trash, as in ADR 084.
5. **Moving to another vault.** Knowledge moves into another vault on the same
   host there (ADR 038). It does not move between machines; the window says to copy it
   and delete the original. A copy between machines is a byte copy (ADR 084
   D5): links in it are not rewritten for its new place.
6. **The Schema stays as it was.** The host refuses, in words, a change to a
   path in the Schema, and its files open read-only. The vault's settings and
   Git's writing operations (commit, sync) are not offered for such a vault.
   _Amended 2026-12-08 (0.3.36), owner request: the Schema and the vault's
   settings change from the window too (ADR 086); Git's writing operations stay
   off._
7. **An argument left out at the end is not sent.** A line of the protocol is
   JSON, where a trailing `undefined` would arrive as `null` and fail the
   host's argument check; `RemoteHosts.forward` drops it, as the agent's
   operations already did.

## Consequences

- A vault on an SSH host is edited as one here: its knowledge and Contents
  both, from the explorer, the editor, the deleted notes and the home.
- `tests/remote-hosts.test.ts` edits a stand-in host's vault from the window.
  It creates and saves a note, moves a note so the link into it is rewritten,
  and renames one. It adds and removes a comment and makes today's note. It
  deletes and restores a note, deletes another file to the host's trash and
  copies within the host. It counts the links a move would break, moves a note
  to another vault there and updates the indexes. Changes to the Schema are
  refused. `scripts/remote-hosts-ui-smoke.ts` edits a note and saves it there,
  creates one, deletes it and restores it.
- Not in this step: the vault's settings (its name, category, layers and
  folder names), Git's commit and sync, the Schema, and kept copies of
  materials (`sourceText`, `locateSource`, `restoreSource`) for such a vault.
  The settings and the Schema followed in 0.3.36 (ADR 086).
- irori-templete is not changed.
