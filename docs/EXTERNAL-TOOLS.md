# External tools and native-agent jobs

External tools use desktop-owned connections. They can inspect selected local
vault metadata and, when the person enables it, submit work to a vault's
native agent while no internal irori agent request is running.

## Connect a local tool

1. Open **Settings → Agents → External tools → Create connection**.
2. Enter a label and connection ID. Select a workspace and explicitly check
   the local vaults the tool can address.
3. To allow work, enable **Allow requests to vault agents** and choose its CLI
   and access mode. Without this, the connection reads metadata only.
4. Install [irori-cli 0.2.0 preview](https://github.com/DeL-TaiseiOzaki/irori-cli/releases/tag/v0.2.0)
   on this computer:

   ```sh
   irori-cli --connection default info --json
   irori-cli --connection default jobs start 'My vault' 'Update the plan.' --request-key plan-2026-12-16 --json
   irori-cli --connection default jobs wait <job-id> --json
   ```

The CLI release also contains a Claude Desktop MCPB and a local ChatGPT plugin
ZIP. Their [setup guide](https://github.com/DeL-TaiseiOzaki/irori-cli/blob/v0.2.0/docs/DESKTOP-PACKAGES.md)
describes Node selection, connection settings and the remaining device checks.

The connection file location is shown in settings. With a custom app data
profile, use the CLI's `--connection-file <absolute path>` option. The file is
a credential: keep it private and outside vaults, sync folders and Git.

Recent jobs in settings show their source, state, retained result and native
conversation reference. Their dedicated native conversations are titled
`External: <connection label> · <job prefix>` in the vault's conversation list.
Permissions and questions are answered in the usual irori conversation UI.
There is no external API for answering them.

**Revoke connection** invalidates its token, removes its exported descriptor
and requests cancellation of its unfinished jobs. Removing a CLI-side file
alone does not revoke a copied credential. Create a new grant to change scope.

## Authorization boundary

The server stores the selected workspace, vault IDs, CLI, access and job
permission. Callers cannot override these, address another grant's jobs or
resume an existing conversation. An installation label identifies the source
chosen by the person, not a cryptographic vendor identity.

A job uses the same `AgentService`, workspace context, start guard, Schema,
configuration review and native CLI permission handling as an ordinary vault
conversation. Vault selection limits the API target; it does not sandbox the
native CLI's filesystem or process access. The CLI keeps the selected access
mode and the OS user's permissions.

The desktop HostAPI exposes only create/list/revoke connection and list-job
operations to settings. Tokens never cross that renderer boundary. The local
HTTP service exposes no arbitrary argv, shell, HostAPI dispatcher, provider
credential or global conversation-history route.

## Protocol and storage

The service binds an ephemeral port on `127.0.0.1`. Requests authenticate with
`Authorization: Bearer …`; tokens are not in URLs. Browser Origin headers,
unexpected hosts, redirects, oversized requests and unknown fields are rejected.

| Route | Result |
| --- | --- |
| `GET /v1/info` | This grant's workspace, vault names/IDs and capabilities |
| `POST /v1/jobs` | Accept `{scopeId, task, requestKey}` and return a job snapshot |
| `GET /v1/jobs/<id>` | An owned job's state and retained result |
| `POST /v1/jobs/<id>/cancel` | Accept cancellation of an owned job |

Replies are `{version:1, info:…}`, `{version:1, job:…}` or
`{version:1, error:{code,message}}`. Submission is persisted before dispatch.
The same connection/request key/input resolves to the same job, including
after restart. Reusing a key for different input is a conflict. Clients should
retain the key after a lost response and resolve that intent.

Private device storage holds grants and separate bounded job records. Exported
descriptors use `{version:2, kind:"desktop", …}` and live in the CLI's private
state directory (`IRORI_CLI_CONFIG_DIR`, otherwise the current user's normal
CLI state). A custom `IRORI_DATA_DIR` defaults descriptors to that profile's
`external-clients` folder. Unix directories/files are owner-only; Windows
depends on the user's profile ACLs. Descriptors refresh on restart and clients
reread them for each operation.

## Lifecycle and first-release limits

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

This is a local connection: irori must be running. A local MCP client can run
`irori-cli --connection default --mcp`. A phone/Personal agent needs a vendor's
connected-computer task on this same machine or a later authenticated remote
transport. This feature adds no public listener, relay or offline delivery.
See the CLI's [integration guide](https://github.com/DeL-TaiseiOzaki/irori-cli/blob/main/docs/INTEGRATIONS.md).
