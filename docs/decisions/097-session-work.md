# 097 — Session work belongs to a workspace or a vault

Revises [044](044-where-agents-work.md) and [045](045-work-folder-in-contents.md)
for temporary files. The shared Schema and the irori agent's Schema keep their
locations. [081](081-session-files-for-every-agent.md) still governs history.

## Reason

Several workspaces can use the same irori agent Schema. Keeping plans beside
that Schema mixes projects. Some tasks, including creating a first vault,
belong to the workspace as a whole. Others draw on several vaults to produce
a result for one.

## Decision

1. The first accepted message fixes the optional vault ID in the
   conversation. Absence means Workspace. The host checks membership in both
   the workspace and the handed vaults, including on replay. A branch copies
   the ID and starts with separate scratch. An unavailable center blocks a
   send. SSH vaults are eligible under the same rules.
2. Workspace scratch lives beside the default agent folder under
   `workspaces/<workspace-id>/work`. Setup outside a workspace uses
   `workspaces/setup/work`. A centered conversation uses the vault's work
   setting, as does that vault's own agent. Only the resolved session directory
   is passed as scratch. The vault's agents receive their own directories.
3. The irori agent starts each CLI process in the conversation's work folder.
   `IRORI_SCHEMA_ROOT` identifies the existing Schema and `IRORI_SESSION_WORK`
   identifies scratch. Codex starts its thread in the Schema and its turn in
   scratch. Claude Code takes user settings and the irori Schema's explicit
   settings. Claude Code and Antigravity receive instructions and skills
   explicitly. Native commands receive context separately from the command.
   A vault agent still starts at its own root.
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
6. On SSH, the vault host owns a `center` directory. The local CLI works
   on a workspace-scoped copy. Check out at the beginning and replace the
   host copy at the end under a lease, checking the original revision.
   Keep pending copies on disk across disconnects and refuse conflicting
   edits. Only portable regular files travel, with limits of 64 MiB, 2048
   entries and 32 levels. `irori send` uses a separate `incoming` directory
   in the same managed conversation so synchronization cannot overwrite it.
7. Check the last reply for temporary paths and direct links in local
   Markdown and HTML files. Ask once for a correction, then require a
   verifiable permanent file. Keep the work protected if that fails.
   Limit verification to 64 local path probes and documents up to 1 MiB.
   Send only unambiguous absolute paths inside a handed SSH vault to its
   host for the same checks. Unreported files are outside this check.
8. Scope `irori sessions` list and read to the calling vault or workspace
   and its handed member vaults. These checks apply to irori's commands.
   Refuse vault registration and persistent connections inside session work.
   Full-access shells can still read and write elsewhere.

See the [release notes](../releases/0.3.71-preview.1.md) for user-facing behavior.
