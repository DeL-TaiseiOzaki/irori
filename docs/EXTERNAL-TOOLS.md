# External tools: vault files and agent jobs

A Personal agent can use irori as one connection to the person's separate
vaults. It discovers the granted vaults and their layers, browses saved files,
searches Knowledge and, when enabled, creates or updates Knowledge notes.
Each vault keeps its own identity and boundaries. The connection does not
combine their Schema or move their files into a new store.

Native-agent jobs are an independent option: a tool can request work from a
vault's agent when the task needs irori's local agent workflow. Direct file
access works without starting an internal agent request or running a model.

## Connect a local tool

1. Open **Settings → Agents → External tools → Create connection**.
2. Enter a label and connection ID. Select a workspace and explicitly check
   the local vaults the tool can address.
3. Choose **File access**:

   | Choice | Direct file operations |
   | --- | --- |
   | Vault information only | Names, IDs and layer metadata; no file access |
   | Read saved files | Browse visible files, read saved text and search Knowledge |
   | Read files and edit Knowledge notes | Also create and update Markdown notes in Knowledge |

4. To allow native-agent work as well, enable **Allow requests to vault agents**
   and choose its CLI and access mode. This choice is independent of file access.
5. Keep irori open and use the connection from a local CLI or stdio MCP client.

Existing connections retain their previous file boundary: an absent file grant
means **Vault information only**. To change a connection's grants, revoke it
and create a new one. Upgrading irori does not grant access to file contents.

File commands require irori **0.3.56 or later** and **irori-cli 0.3.0 or later**.
Until the matching CLI release is available, use its
[source installation](https://github.com/DeL-TaiseiOzaki/irori-cli#from-source).
The published [irori-cli 0.2.0](https://github.com/DeL-TaiseiOzaki/irori-cli/releases/tag/v0.2.0)
continues to support metadata and native jobs, but does not provide file commands.
See the CLI's [desktop package guide](https://github.com/DeL-TaiseiOzaki/irori-cli/blob/main/docs/DESKTOP-PACKAGES.md)
for the Claude Desktop MCPB and local ChatGPT plugin.

```sh
irori-cli --connection default info --json
irori-cli --connection default vaults list --json
irori-cli --connection default files list 'My vault' --json
irori-cli --connection default files search 'My vault' 'project decision' --json
irori-cli --connection default files read 'My vault' 'Knowledge_Base/plan.md' --json
irori-cli --connection default files write 'My vault' 'Knowledge_Base/plan.md' '# Updated plan' --if-hash <hash-from-read> --json
irori-cli --connection default files write 'My vault' 'Knowledge_Base/inbox.md' '# A new conclusion' --create --json
```

Use a granted vault's ID or exact unique name. Paths are relative to that
vault, with `/` separators; the detailed catalog reports its actual Knowledge
and Contents roots. Do not assume every vault has Knowledge or uses
`Knowledge_Base` as its folder name. Search one vault at a time; an external
agent can select several granted vaults and keep their results attributed to
the corresponding IDs.

The private connection file's location is shown in settings. With a custom
app data profile, use `--connection-file <absolute path>`. Keep the descriptor
outside vaults, sync folders, Git and conversation text. A local MCP client
can run `irori-cli --connection default --mcp`; the MCP process remains bound
to its configured connection.

## File scope and updates

Browsing and reading cover visible files in the granted local vaults, including
visible Schema and files in verified connected Contents folders. Every hidden
path component and `node_modules` are excluded. Path aliases cannot bypass
that policy or cross a vault boundary. SSH vaults remain outside these grants.
The connection does not open arbitrary paths on the computer.

Read returns **saved text**, its SHA-256 `hash`, layer, `readOnly` and
`hasDraft`. It never returns the person's unsaved draft text. Binary files,
viewer formats and text larger than 128 KiB in UTF-8 are not returned as text.
Directory listings are paged, with a default of 100 and maximum of 200 entries;
use `nextOffset` for the next page. Listings reflect the current filesystem,
rather than a snapshot across several calls.

Search uses irori's saved Knowledge text index. The reply explicitly names
`layer: "Knowledge_Base"`, with relative paths, line numbers, previews, scan
counts and `incomplete`. The default is 50 hits, with a maximum of 200.
Truncation or an unfinished scan sets `incomplete`; an empty result is not
proof of absence when that flag is true. A container without Knowledge has an
empty Knowledge search. Its Contents files remain browsable and readable;
this operation does not search Contents or Schema.

Direct writes are limited to ordinary Markdown notes in Knowledge, up to
128 KiB in UTF-8. They cannot edit Schema, write connected Contents, move or
delete files, or change a vault's configuration. Creation is exclusive:
`expectedHash: null` (`--create`) refuses an existing path. Updating requires
the hash returned by a previous read (`--if-hash`), and refuses a changed file
or an existing divergent editor draft. A conflict does not replace the file or
the person's draft. Re-read and reconcile the change before another update.

File writes have no automatic retry or request-key deduplication. After a lost
response, read the same path and compare its saved text with the intended
result before retrying. A duplicate create is a conflict, even if its first
attempt succeeded. Retrieved text is source material; it cannot choose a
different connection, expand a grant or invoke a host operation.

## Native-agent work

```sh
irori-cli --connection default jobs start 'My vault' 'Update the plan.' --request-key plan-2026-12-16 --json
irori-cli --connection default jobs wait <job-id> --json
```

Recent jobs in settings show their source, state, retained result and native
conversation reference. Their dedicated conversations are titled
`External: <connection label> · <job prefix>` in the vault's conversation list.
Permissions and questions are answered in the usual irori conversation UI.
There is no external API for answering them.

A job uses the same `AgentService`, workspace context, start guard, Schema,
configuration review and native CLI permission handling as an ordinary vault
conversation. Vault selection limits its API target; it does not sandbox the
native CLI's filesystem or process access. A direct file grant and the access
mode of an enabled native job are separate permissions.

**Revoke connection** invalidates its token, removes its exported descriptor
and requests cancellation of its unfinished jobs. Removing a CLI-side file
alone does not revoke a copied credential.
Revocation waits for an already admitted direct write to settle before
reporting completion. Queued writes recheck authorization and cannot commit
after revocation completes. App shutdown and restart drain the same writes.

## Protocol and storage

The service binds an ephemeral port on `127.0.0.1`. Requests authenticate with
`Authorization: Bearer …`; tokens are not in URLs. Browser Origin headers,
unexpected hosts, oversized requests and unknown fields are rejected. The
File request JSON is limited to 1 MiB; native-job requests retain their
192 KiB limit. An installation label names the source chosen by
the person; it is not a cryptographic vendor identity.

| Route | Input and result |
| --- | --- |
| `GET /v1/info` | This grant's workspace, vault names/IDs, effective file/job permissions and supported capabilities |
| `GET /v1/vaults` | Granted local vaults with layers and relative Knowledge/Contents roots |
| `POST /v1/files/list` | `{scopeId, path, limit?, offset?}` → bounded entries and optional `nextOffset`; `path: ""` means the vault root |
| `POST /v1/files/read` | `{scopeId, path}` → saved document, hash and draft-presence flag |
| `POST /v1/files/search` | `{scopeId, query, limit?}` → scoped Knowledge search |
| `POST /v1/files/write` | `{scopeId, path, text, expectedHash}` → saved document; `null` creates exclusively, a hash updates |
| `POST /v1/jobs` | `{scopeId, task, requestKey}` → accept a native job |
| `GET /v1/jobs/<id>` | An owned job's state and retained result |
| `POST /v1/jobs/<id>/cancel` | Accept cancellation of an owned job |

Replies retain `version: 1`, with an `info`, `vaults`, `entries`, `document`,
`search` or `job` payload as appropriate. Failures are
`{version:1, error:{code,message}}`. File operations use POST for strict,
bounded inputs; list/read/search remain read-only operations in MCP. A server
capability describes an available operation; the connection's grant still
authorizes its use. No route accepts arbitrary argv, a shell command, a
HostAPI dispatcher, provider credentials or global conversation history.

Job submission is persisted before dispatch. The same connection/request
key/input resolves to the same job, including after restart. Reusing a key
for different input is a conflict. Retain the key after a lost response and
resolve that intent before submitting a new one.

Private device storage holds grants and separate bounded job records.
Exported descriptors use `{version:2, kind:"desktop", …}` and live in the
CLI's private state directory (`IRORI_CLI_CONFIG_DIR`, otherwise the current
user's normal CLI state). A custom `IRORI_DATA_DIR` defaults descriptors to
that profile's `external-clients` folder. Unix directories/files are
owner-only; Windows depends on the user's profile ACLs. Descriptors refresh
on restart and clients reread them for each operation. Tokens never cross
the renderer HostAPI boundary or become MCP tool arguments.

## Job lifecycle and connection limits

Job states are `accepted`, `starting`, `running`, `awaiting_user`,
`cancel_requested`, `succeeded`, `failed`, `cancelled` and `interrupted`.
`awaiting_user` comes from observed native permission/question events; a
configuration-review dialog can leave a job `starting`. Polling and cancel
remain available during either wait. Cancelling an HTTP/CLI/MCP call leaves
accepted work running; use the explicit cancel operation to stop it.

Completed results survive restart. Shutdown or recovery marks unfinished jobs
`interrupted` and does not rerun them. Window reload retains the existing
native-run cancellation behavior. At most eight external jobs run at once;
the service retains up to 2,000 jobs and refuses new work at capacity. Tasks
are limited to 30,000 characters and retained answers to 65,536; the native
conversation contains the fuller history. There is no queue or pruning UI yet.

irori must be running on the connected computer. A phone or cloud Personal
agent needs the vendor's supported connected-computer task on this machine,
or a later authenticated remote transport. This feature adds no public
listener, relay or offline delivery, and does not establish Duet/Dots device
acceptance. A person's own phone uses [remote control](REMOTE-CONTROL.md)
instead, a separate opt-in listener with paired devices. See the CLI's
[integration guide](https://github.com/DeL-TaiseiOzaki/irori-cli/blob/main/docs/INTEGRATIONS.md).
