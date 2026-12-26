# 107 — Settings apply as they are made, and adding a vault asks less

Date: 2026-12-25. Status: owner decision; implemented for 0.3.97. Revises
[ADR 037](037-workspace-tabs.md) D7, [ADR 053](053-priority-and-colour-roles.md)
D4, [ADR 072](072-a-new-vault-chooses-its-layers.md),
[ADR 080](080-first-run-setup-guide.md) D3 and
[ADR 086](086-a-vault-on-an-ssh-host-changes-its-schema-and-settings-from-the-window.md)
D3.

> Decisions 4, 5 and 9 are revised by
> [ADR 109](109-a-run-is-taken-back-and-loose-ends-of-0.3.97.md).

## Context

A vault's settings waited for **保存** while irori's own applied at once; a form
left in the Schema settings lost its words; adding a vault asked for what it
could work out, and refused what it already knew. The owner took the
recommended option of each open question, with few words on screen.

## Decisions

1. **A vault's settings apply as each change is made**, as irori's own do
   ([ADR 055](055-settings-sheet.md) D4): a choice at once, a typed field when it
   is left or Enter is pressed. Escape takes back what was typed. A wrong value
   leaves the old one in force and says why under the field. What moves files
   (a layer's folder) keeps its own button and confirmation. A saved row shows a
   small mark, no message. Each change is written whole or not at all, on an SSH
   host too.
2. **The Schema forms keep drafts** on this device until they are saved or given
   back with **元に戻す**; a dot marks an item with one.
3. **One file's unstaged change can be discarded** from its row in **変更**,
   after a dialog that names it. Whatever is in the file goes to the trash first;
   then a changed or deleted file comes back from the index. A trash that refuses
   changes nothing. Conflicts, submodules and unsaved words are not offered.
4. **Search wants all the words**, a quoted phrase as one, and shows one row per
   file: title matches first, with the best passage as plain text. A line that
   only says the title again is never that passage. Programs still get matching
   lines.
5. **New and clone use the guide's defaults** (ADR 080): a vault name or a
   repository address is all that is asked, the rest is under **詳細**, and a
   folder that is taken gets a free name.
6. **The start screen marks the workspace opened last** and keeps the order.
7. **Adding a vault can be taken back.** A workspace that adding it made goes
   with it while it holds only that vault under its first name. An open workspace
   can be removed there; its tabs close with it.
8. **Inside a workspace, a vault irori knows joins** and opens, chosen by its
   folder or its GitHub address, as the `irori` command does
   ([ADR 025](025-irori-agent-setup.md) D2). The start screen still refuses it.
9. **A folder that is a vault already shows as a card** with its own mark, name,
   kind and layers, in place of the fields it would ignore.
10. **The layer colour samples are gone** from a vault's settings.

## Consequences

- Workspaces made before 0.3.97 carry no record of how they were made and stay
  when their vault is removed.
- A Schema draft stays with its item's name: renaming the file leaves it behind.
- A search passage is found again in the note only by its words, as before.
