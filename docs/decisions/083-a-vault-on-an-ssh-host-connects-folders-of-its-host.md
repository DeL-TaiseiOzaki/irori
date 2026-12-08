# 083 — A vault on an SSH host connects folders of its host

Date: 2026-12-07. Status: owner request; implemented for 0.3.33. Amends
[ADR 061](061-vaults-on-ssh-hosts.md), which left connected folders out of its
first step ("Not in this step") and answered a vault on a host's connection
list as empty. Keeps ADR 061 D7 for everything else: the window shows such a
vault and does not change its files. Follows [ADR 082](082-a-containers-contents-shows-what-is-connected.md),
whose display it uses. Amended by
[ADR 084](084-a-vault-on-an-ssh-host-changes-its-contents-from-the-window.md)
(0.3.34): a connected folder's files change from the window (D5).

## Context

The owner asked on 2026-12-07 that a Container connect several folders to its
Contents as a Vault does. ADR 082 changed how Contents lists connections, but
the owner's Container lives on an SSH host, and there the Contents heading
offered no connection at all: `BrainPanel` showed its actions only for a vault
of this computer, and the main process answered `cloudConnections` with an
empty list for a vault on a host.

The owner then said what they need: not to connect a folder of their own
computer to that Container (irori mode serves that), but to connect **another
folder of the same SSH host** into its Contents.

The vault host already runs the connection service (`CloudService`) for the
vaults on its host, with the same records (`.irori/local-folders.json` in the
vault), its own bindings under `~/.irori-host/data/local-bindings`, and links
made inside the vault's contents folder. Its agent service already hands an
agent the folders that service has linked. Nothing asked it to link one.

## Decisions

1. **A vault on a host connects folders of that host.** The HostAPI's
   operations on connections (`forwardedConnections` in
   `src/remote/protocol.ts`) go to the vault's host and are answered there by
   its `CloudService`: list, unregistered data, add, choose a folder again,
   connect, disconnect, rename, remove, access and the two on unregistered
   data. A path any of them names is the host's.
2. **The host keeps the guards the main process keeps.** A change waits for a
   Git operation there; taking out or changing a folder a run there was given
   waits for that run (ADR 042 D2); each change tells the windows the vault's
   files changed.
3. **The host links them again as it starts**, as irori does on this computer
   (ADR 073), and a vault taken off the host's list has its links taken out of
   its folder first.
4. **The window offers what fits a host.** The connection button beside
   Contents and the panel menu's **Cloud connection** show for a vault on a
   host. In the dialog, the source is the host's folders, chosen by walking
   them in the same list that makes a folder there a vault (`HostFolderList`
   in `src/app/RemoteHosts.tsx`). A folder of this computer, a GitHub
   repository and **Open folder** in this computer's file manager are not
   offered for it.
5. **Shown, not changed, as before.** A connected folder's files open
   read-only in the window, as the rest of such a vault. Its access setting
   decides what the vault's agent on the host may do in it.
   *Amended 2026-12-08 (0.3.34), owner request: a connected folder's files,
   like the rest of the vault's Contents, change from the window
   ([ADR 084](084-a-vault-on-an-ssh-host-changes-its-contents-from-the-window.md)).*
6. **No polling of a host.** The window polls a vault of this computer's
   connections every five seconds, since a link can go without a file event.
   A vault on a host is read on its events instead: a poll would sign in to
   an unreachable host again and again. irori's start links only this
   computer's vaults' connections; a host links its own.

## Consequences

- The owner's Container on an SSH host can hold several folders of that host
  in Contents, listed above its own files as ADR 082 lists them.
- `tests/remote-hosts.test.ts` connects two folders of a stand-in host to a
  Container there, reads through one, sees a new vault host link both again,
  and removes one; `scripts/remote-hosts-ui-smoke.ts` connects one through the
  dialog and opens a file in it read-only.
- A link that goes away on the host without a file event is shown again only
  on the vault's next event or when the panel reads it again.
- Not in this step: a GitHub repository cloned on the host, Google Drive on
  the host, and editing a connected folder from the window.
- irori-templete is not changed.
