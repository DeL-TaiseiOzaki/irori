---
title: External tools (irori-cli)
description: Connect local CLI and MCP tools to irori on this computer to inspect selected vaults and request agent work.
---

## What it does

You can connect [`irori-cli`](https://github.com/DeL-TaiseiOzaki/irori-cli) or local stdio MCP clients such as Claude Desktop and ChatGPT on the same computer while irori is running.

Even when no internal irori agent request is running, an external tool can inspect metadata for the local vaults you selected and, when enabled, ask those vaults' agents to carry out tasks.

This is a local connection on the same machine: both the computer and irori must be running. There is no public listener, cloud relay, or offline delivery.

## Create a connection

Open **Settings → Agents → External tools** and choose **Create connection**.

- **Connection name**: shown in irori as the source of a job (for example, `Claude Desktop`).
- **Connection ID**: the name passed to `irori-cli --connection <id>` (defaults to `default`; use `irori-chatgpt` when pairing the ChatGPT local plugin ZIP with a standard profile).
- **Workspace** and **Allowed vaults**: explicitly select the local vaults on this device that the connection may reach (vaults on SSH hosts are not offered).
- **Allow requests to vault agents**: off by default (metadata read-only). When enabled, choose **CLI that runs jobs** and **Job access** (**Standard (the CLI’s approvals)** or **Full access**).

The connection file path shown in settings holds a credential: keep it private and outside vaults, synced folders, and Git. When using a custom `IRORI_DATA_DIR` profile, pass that file path with `irori-cli --connection-file <absolute path>`.

## Use irori-cli and local MCP

This requires **irori 0.3.54 preview 1 or later** and **Node.js 24.15 or later (`24.x`) or 26 or later** (Node 25 is excluded).

Install the `.tgz` package from the [irori-cli releases page](https://github.com/DeL-TaiseiOzaki/irori-cli/releases), then inspect your connection or manage jobs:

```sh
irori-cli --connection default info --json
irori-cli --connection default jobs start 'My vault' 'Update the plan.' --request-key plan-1 --json
irori-cli --connection default jobs wait <job-id> --json
irori-cli --connection default jobs cancel <job-id> --json
```

For local stdio MCP clients, launch `irori-cli --connection default --mcp`.

The [irori-cli releases page](https://github.com/DeL-TaiseiOzaki/irori-cli/releases) also provides self-contained preview packages for Claude Desktop (`.mcpb`) and ChatGPT local plugins (`.zip`). See [DESKTOP-PACKAGES.md](https://github.com/DeL-TaiseiOzaki/irori-cli/blob/main/docs/DESKTOP-PACKAGES.md) for setup details. Real-device installation in vendor desktop clients remains under verification.

## Review jobs, answer prompts, and revoke

On the same settings screen, **Recent jobs** lists each external job's source, state, retained result, and conversation reference.

Each job runs as an ordinary dedicated conversation in the target vault (`External: <connection name> · <job prefix>`). When the CLI asks for approval or an answer, the job moves to **Needs your response**. Answer it in irori's conversation panel (there is no external API for approvals or answers).

Interrupting or cancelling a CLI or MCP call leaves an accepted job running; use `jobs cancel` to stop it. Shutting down irori marks unfinished jobs **Interrupted** and does not automatically resume them on restart (completed results remain available).

Revoking a connection from settings invalidates its token, removes its exported connection file, and requests cancellation of unfinished jobs. Removing only a CLI-side copy does not revoke the grant. Create a new connection to change scope.

## Access and safety boundaries

The desktop connection fixes the workspace, allowed local vaults, CLI, access mode, and job permission. Callers cannot widen that scope, touch another connection's jobs, or resume existing conversations.

Selecting vaults limits what the external API targets; it does not sandbox the chosen CLI's filesystem or shell access. The CLI keeps the selected access mode and your OS user permissions (see [AI agents](agents.md#section-3)).

The local service listens on `127.0.0.1` only, and tokens never appear in URLs or the renderer UI. External tool connections stay on this computer only and are not included in [the environment saved on GitHub](settings.md#section-7).

## More details

See [docs/EXTERNAL-TOOLS.md](https://github.com/DeL-TaiseiOzaki/irori/blob/main/docs/EXTERNAL-TOOLS.md) for HTTP routes, storage, and lifecycle limits.

For CLI/MCP details and mobile or connected-computer delegation workflows, see [irori-cli](https://github.com/DeL-TaiseiOzaki/irori-cli) and [INTEGRATIONS.md](https://github.com/DeL-TaiseiOzaki/irori-cli/blob/main/docs/INTEGRATIONS.md).
