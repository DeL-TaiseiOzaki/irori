# 110 — The phone works by workspace, with the irori agent

Date: 2026-12-26. Status: owner request; implemented for 0.3.100,
decision 6 for 0.3.101. Revises
decisions 5 and 6 of [ADR 092](092-remote-control.md) and the exclusion of the
irori agent repeated in [ADR 095](095-an-android-app-that-connects-directly.md)
and [ADR 096](096-remote-control-through-a-relay.md).

## Context

The first version of remote control reached vault agents only. ADR 092 kept the
irori agent on the computer, and [#1059](https://github.com/DeL-TaiseiOzaki/irori/pull/1059),
which added it, was held back because no decision said it might: the irori agent
runs in full access and hands work to every vault of its workspace.

On 2026-12-26 the owner decided the direction: whatever can be done on the
computer should, in general, be possible from the phone, and irori should be used
there by workspace, the irori agent included.

## Decisions

1. **The phone aims at what the computer does.** What it cannot do yet is work
   not done, not a boundary. Each kind of operation is still added by itself,
   with its own schema and tests; nothing is opened by a general pass-through.
2. **The workspace comes first.** `hello` lists the workspaces, each with its
   vaults on this computer and whether its irori agent is set up. A client shows
   them first, with the irori agent before the vaults, and the vaults in no
   workspace last.
3. **The irori agent runs from the phone as it does in the window**: in full
   access, asking for no permission ([ADR 050](050-handed-vaults-and-folder-sub-agents.md)
   decision 2, as amended), with the workspace's vaults handed to it and the
   model chosen for it in the settings. It has no other access on the computer
   either. A new conversation says so before the first instruction. Decision 6 of
   ADR 092 stays for vault agents: one started from the phone uses standard access.
4. **Vaults on an SSH host are handed over too.** Leaving them out would give the
   same request a different result from the phone than in the window.
5. **A conversation of the irori agent belongs to one workspace**, and is read,
   continued and stopped only there. A client from before this names no
   workspace; the conversation's own is then used, so what it sees in the
   activity it can open.
6. **A vault on an SSH host is a vault like the others** (0.3.101, owner request).
   Its conversations are on its host, and the phone's operations go there through
   the computer's connection, as the window's do ([ADR 061](061-vaults-on-ssh-hosts.md)).
   `hello` names the host beside the vault.
   - The computer connects when the phone asks for something there, with a login
     that asks nothing. A password, a code or an unknown host key is answered at the
     computer: the phone is told to connect there, and never carries what `ssh` asks.
   - A connection that takes over 20 seconds goes on, and the phone is told to try
     again. Nothing was started then.
   - Which CLIs a host has is not known on the computer, so all are offered, as in
     the window.

## Consequences

- An unlocked paired phone can now start full-access work in every vault of a
  workspace. Before, a phone could only continue in full access a conversation the
  computer had put there. The settings' device list, **Remove** and turning
  remote control off end this as before; the user guide says it.
- The irori agent is set up on the computer; the phone says so where it is not.

## Not in this step

The order is a proposal, not a decision:

1. Conversations: letting a held queue go on, the model and access, attachments,
   renaming, pinning and archiving.
2. Notes: reading, searching, writing and capturing. Reading what a conversation made is in
   0.3.102 ([ADR 111](111-the-phone-reads-what-a-conversation-made.md)).
3. Git: seeing what changed, committing, taking a run back.
4. Routines, settings and notifications. The terminal and Schema come last, since
   each gives a phone more than an agent's request does and needs a decision of
   its own.
