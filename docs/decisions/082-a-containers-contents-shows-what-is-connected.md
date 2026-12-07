# 082 — A Container's Contents shows what is connected as a Vault's does

Date: 2026-12-07. Status: owner request; implemented for 0.3.32. Revises the
display of [ADR 071](071-a-vaults-own-files-in-contents.md) D3 (amended
2026-11-28): the contents folder as a folder row among the vault's own files.
Keeps [ADR 078](078-vault-container-corpus.md): a Container is Schema and
Contents. The owner's Container was on an SSH host, which offered no
connection at all; [ADR 083](083-a-vault-on-an-ssh-host-connects-folders-of-its-host.md)
lets such a vault connect folders of its host.

## Context

The owner asked on 2026-12-07 that a Container connect several folders to its
Contents as an ordinary vault does, saying it now took only the folder it was
linked to once, and that a Container should be a Vault in everything but its
missing Knowledge layer.

A Container already registered and linked several folders: the connection
dialog, the host and the home's Contents card are the same for every kind. The
explorer was not. A Vault's Contents section lists each connected folder
directly under it. In a vault whose own files are Contents (ADR 071), as a
Container's always are, the connected folders were inside a muted `contents`
folder row, sorted among the vault's own files and closed by default, so the
section showed the vault's own folder and none of what was connected. Told
this, the owner answered that the problem was that the Container's UI differed
from the Vault's, and chose to keep the vault's own files in the section,
below what is connected.

## Decisions

1. **Every vault's Contents section starts as a Vault's does.** What a contents
   folder holds — connected folders and repositories, the work folder, and
   unregistered data — sits directly under the section, and a contents folder
   names itself only when the vault declares a second one (`ContentsTrees` in
   `src/app/BrainPanel.tsx`).
2. **The vault's own files follow below them.** When its own files are
   Contents, their tree comes after what is connected, in the same section,
   and keeps what ADR 071 gave it: new entries at the vault's root from the
   section's heading and from the empty space below the rows, drops there, and
   the same file operations.
3. **A contents folder is never a row.** It is not listed among the vault's own
   files, at the top or inside one of its folders, since what it holds is
   already at the top of the section. Its link icon, muted text and tooltip are
   gone with the row.
4. **One empty mark.** The section shows `—` once, when nothing is connected and
   the vault has no files of its own in Contents; a contents folder that holds
   nothing adds no mark of its own above the vault's files.

## Consequences

- An empty Container with folders connected looks as a Vault's Contents does.
- Nothing on disk, in the declaration or in the host changes; connections are
  made, linked and removed as before. A Container still cannot leave Contents
  out while a folder is connected (ADR 070 D6).
- The vault beside and irori mode's files view use the same trees and change
  with the panel.
- irori-templete is not changed.
