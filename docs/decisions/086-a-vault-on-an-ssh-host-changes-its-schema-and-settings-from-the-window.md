# 086 — A vault on an SSH host changes its Schema and settings from the window

Date: 2026-12-08. Status: owner request; implemented for 0.3.36. Amends
[ADR 061](061-vaults-on-ssh-hosts.md) D7 ("shown, not changed") for the Schema
and the vault's settings, and
[ADR 085](085-a-vault-on-an-ssh-host-edits-its-knowledge-from-the-window.md) D6
and its "Not in this step" item on them. Keeps ADR 061 D7 for Git's writing
operations, which [ADR 087](087-a-vault-on-an-ssh-host-commits-and-syncs-from-the-window.md)
(0.3.37) amends in turn.

Since [ADR 107](107-settings-apply-and-adding-asks-less.md) there is no sheet to save: each change is written on its own,
whole or not at all, as decision 3 says of the sheet.

## Context

With ADR 085 a vault on an SSH host edited its knowledge and Contents from the
window, and its Schema still opened read-only. The Schema settings (its
instructions, rules, skills and hooks) were locked, the Schema's files had no
rename or delete, and the vault's settings were not offered: its menu could only
take it off the list. The owner asked on 2026-12-08 that the Schema and the
vault's settings of a vault on an SSH host be edited as well.

The vault host already ran the `SchemaSettingsService`, `FileService` and
`CloudService` that answer these on the person's device.

## Decisions

1. **The Schema changes from the window wherever the vault is.** Its files open
   editable and save there. The Schema tree renames and deletes as it does here,
   carrying comments and drafts (`renameSchemaEntry` and `trashSchemaEntry` join
   `src/host/knowledge-edits.ts`, which the main process and the vault host
   both build); a deletion goes to the host's trash. The Schema settings write
   instructions, rules, skills and hooks there.
2. **The vault's settings change on its host.** Its name, category, look, icon,
   layer names, layers and layer folders are written to its `.irori/scope.json`
   there; a folder rename carries what names its paths, as here.
3. **The host answers them.** `forwardedSettings` in `src/remote/protocol.ts`
   sends `writeSchemaFile`, `moveSkill` and `saveVaultSettings` to the vault's
   host, whose handlers keep the main process's guards: a Schema setting waits
   for Git and connection setup and goes on during runs; the vault's settings
   wait for Git and connection setup; a folder rename and a move or deletion in
   the Schema wait for runs too. (`saveVaultSettings` saves the whole sheet or
   none of it; until then `updateSpace`, `renameLayerFolder` and
   `saveSpaceIcon` each wrote a part.)
4. **This device's record follows.** After a settings change the window asks
   the host for its vaults again (`RemoteHosts.reload`), so the name, look and
   layers it shows, and the vault it hands the settings back, are the host's.
5. **Removal stays as it was.** The settings' removal of such a vault takes it
   off this device's list and leaves its folder on the host (ADR 061).
6. **The work folder is the host's.** The settings show the folder the vault's
   agents use there; it is not opened or chosen from this device.

## Consequences

- A vault on an SSH host is edited from the window as one here: its files of
  every layer and its settings. Git's commit and sync remain on the host.
- `tests/remote-hosts.test.ts` changes a stand-in host's Schema and settings
  from the window: it saves the instructions, writes a rule, renames a skill,
  renames a Schema file and deletes it to the host's trash, changes the name,
  category and a layer name, saves an icon and reads it back, and renames the
  Contents folder. `scripts/remote-hosts-ui-smoke.ts` saves the instructions
  from the Schema settings, renames the vault and a layer in its settings and
  takes it off the list from there.
- Not in this step: Git's commit and sync, kept copies of materials
  (`sourceText`, `locateSource`, `restoreSource`), and choosing the work folder
  for such a vault. _Amended 2026-12-08 (0.3.37): Git's commit and sync are
  done from the window by the host's Git
  ([ADR 087](087-a-vault-on-an-ssh-host-commits-and-syncs-from-the-window.md))._
- irori-templete is not changed.
