# 084 — A vault on an SSH host changes its Contents from the window

Date: 2026-12-08. Status: owner request; implemented for 0.3.34. Amends
[ADR 061](061-vaults-on-ssh-hosts.md) D7 ("shown, not changed") for Contents,
and [ADR 083](083-a-vault-on-an-ssh-host-connects-folders-of-its-host.md) D5
and its "Not in this step" item on editing a connected folder from the window.
Keeps ADR 061 D7 for Knowledge and Schema. Amended by
[ADR 085](085-a-vault-on-an-ssh-host-edits-its-knowledge-from-the-window.md)
(0.3.35): knowledge is edited from the window too; D2 keeps the Schema. Builds on
[ADR 071](071-a-vaults-own-files-in-contents.md) (a Container's own files
are Contents) and [ADR 082](082-a-containers-contents-shows-what-is-connected.md).

## Context

On 2026-12-08 the owner said that a Vault's Contents and a Container's Contents
are the same thing, so creating a file or a folder, copying a relative path and
everything else must work the same way, for a Container on an SSH host as for
one on this computer; they asked for a thorough comparison and for all of it.
They added that they could not send data from this computer's file manager
into a Contents on the SSH host, as VS Code uploads a file dropped on a remote
folder, while a vault of this computer takes such a drop.

The comparison, menu by menu, in the panel:

- **A Vault and a Container of this computer** offered the same items for a
  connected folder, a folder and a file in it. A Container's own files are
  Contents too (ADR 071), so its Contents heading also offers a new note and a
  new folder, and its empty space has the folder menu; a Vault's own files are
  Knowledge, so its Contents holds only connections. That difference is the
  layer model, not a gap.
- **A Container on an SSH host** offered, for the same rows, only the two
  path copies and opening a file, which opened read-only. Nothing created,
  brought in, renamed, moved, deleted, cut, copied or pasted, and a drop did
  nothing. The main process refused every change for such a vault (ADR 061
  D7), and the host had no handler for one.

## Decisions

1. **Contents changes from the window wherever the vault is.** The HostAPI's
   operations on entries and documents (`forwardedContents` in
   `src/remote/protocol.ts`) go to the vault's host and run there in its
   `CloudService`, `FileService` and image store: new note, file and folder,
   files brought in piece by piece (16 MiB each), save, the draft of an unsaved
   edit, an image pasted into a note, rename, move, copy within the vault and
   delete. A note or file in Contents opens editable and saves on the host.
   The window shows the same menus, heading buttons, drop targets and dialogs
   as for a vault of this computer.
2. **Only Contents.** The host refuses, in words, a change to any other path of
   the vault ("only Contents can be changed from the window"). Knowledge and
   Schema stay shown, not changed: their files open read-only, and the
   Knowledge Tree of such a vault has no explorer actions.
   _Amended 2026-12-08 (0.3.35), owner request: knowledge changes from the
   window as well (ADR 085); only the Schema is refused._
3. **The host keeps the guards this computer keeps.** A change waits for a Git
   operation there and a Git operation waits for a change; moving or deleting
   the vault's own Contents waits for its runs (ADR 071 D6); each change tells
   the windows the files changed.
4. **Delete moves to the host's trash.** The host follows the freedesktop Trash
   specification (`src/remote/trash.ts`): the user's home trash, or
   `.Trash-<uid>` at the top of another file system, with its `.trashinfo`.
   The dialog says the entry goes to the trash of the named SSH host. When it
   cannot, the window asks before deleting it permanently, as for a vault here.
5. **A copy crosses through this computer.** Copy and paste between a vault
   here and one on a host, or between two hosts, reads the source's tree and
   its files' pieces and writes them as files brought in (`writeCopy` in
   `src/host/copy-across.ts`): a folder with what it holds, aliases left
   behind, up to 20,000 items, and a file that fails partway removed. Within
   one host the host copies by itself. Moving Knowledge to another vault across
   a host stays refused.
6. **Files of this computer upload by a drop or "Add files…".** They go to
   the folder they were dropped on, on the host, under a free name, as VS Code
   Remote's drop does.
7. **Opening in an application is a read-only copy.** A file of such a vault
   that opens outside irori is fetched, after the same question, into a new
   folder of this computer's temporary folder (up to 2 GiB) and opened there
   without write permission; nothing is written back to the host.
8. **Download takes the place of the file manager.** This computer's file
   manager cannot show a host's file, so for a vault on a host the menu offers
   **Download…** instead of **Show in the file manager**: a copy of a file or
   folder of Knowledge or Contents into a folder of this computer the person
   picks, then shown there. Schema rows offer neither.
9. **Copy path** gives the path on the host, as before; **Copy relative path**
   gives the same path from the vault's root as for a vault here.

## Consequences

- A Container on an SSH host is used as one here: its own files and its
  connected folders of that host are created, uploaded, edited, renamed,
  moved, deleted, copied and downloaded from the window.
- `tests/remote-hosts.test.ts` changes a stand-in host's Container from the
  window: creates, uploads a file larger than one piece, saves, moves, copies,
  renames, deletes to the trash, reads a copy's tree and pieces, writes a copy
  from this computer, and is refused outside Contents.
  `scripts/remote-hosts-ui-smoke.ts` edits a connected file, makes a folder,
  drops a file of this computer into it, copies its relative path, renames and
  deletes it, pastes a note of a vault here, and downloads the folder.
- Temporary copies opened in an application stay in the system's temporary
  folder until the system clears it.
- Not in this step: editing Knowledge of a vault on a host (done in 0.3.35,
  ADR 085), and a GitHub repository or Google Drive connected on the host
  (ADR 083).
- irori-templete is not changed.
