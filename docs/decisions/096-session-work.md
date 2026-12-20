# 096 — Session work belongs to a workspace or a local vault

Revises [044](044-where-agents-work.md) and [045](045-work-folder-in-contents.md)
for temporary files. The shared Schema and the irori agent's Schema keep their
locations. [081](081-session-files-for-every-agent.md) still governs history.

## Reason

Several workspaces can use the same irori agent Schema. Keeping plans beside
that Schema mixes projects. Some tasks, including creating a first vault,
belong to the workspace as a whole. Others draw on several vaults to produce
a result for one.

## Decision

1. The first accepted message fixes the optional local vault ID in the
   conversation. Absence means Workspace. The host checks membership in both
   the workspace and the handed vaults, including on replay. A branch copies
   the ID and starts with separate scratch. An unavailable center blocks a
   send. SSH vaults can receive tasks through their own hosts.
2. Workspace scratch lives beside the default agent folder under
   `workspaces/<workspace-id>/work`. Setup outside a workspace uses
   `workspaces/setup/work`. A centered conversation uses the vault's work
   setting, as does that vault's own agent. Only the resolved session directory
   is passed as scratch. The vault's agents receive their own directories.
3. The provider starts with its original Schema root for discovery. The CLI
   receives `IRORI_SCHEMA_ROOT` and `IRORI_SESSION_WORK`. Codex receives the
   work path as the irori agent's turn cwd. Claude Code and Antigravity use
   additional directories and the request's explicit work path while keeping
   their launch cwd. This preserves provider settings and the existing trust
   model. Full-access tools can still write elsewhere.
4. A finished deliverable must survive loss of all temporary files. The
   destination agent saves it in a suitable writable layer. The work folder
   is omitted from normal browsing. A real connection with the same name
   remains visible. The settings and existing reply links still reach work.
5. The host records ownership and last use outside the work tree. At startup
   and hourly it considers only recorded directories under
   `.irori-sessions/<conversation-id>` idle for at least seven days. A live
   lease, changed directory identity, missing marker or symlink prevents
   removal. A resumed conversation can use fresh scratch. No migration or
   expiration applies to older files.

See the [release notes](../releases/0.3.70-preview.1.md) for user-facing behavior.
