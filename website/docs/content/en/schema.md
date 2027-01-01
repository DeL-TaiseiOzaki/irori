---
title: Schema settings
description: Maintain AI instructions, skills, rules, hooks and sub-agents as ordinary files, for one vault or for every agent.
---

## Open settings

A vault's Schema appears only when the vault agent is on in **Settings → Agents → vault agent**.

Select an item in a vault's **Schema** to open its form in the center. Use a group's add action to create an item. The folder icon switches to **Show as files**. There, rename a file or folder with F2 (Return on a Mac) or **Rename** from its menu, and delete it to the system trash with **Delete** or the Delete key. `.irori` and `.git` stay as they are, with everything in them.

| Item         | Stored file                                         |
| ------------ | --------------------------------------------------- |
| Instructions | `AGENTS.md`                                         |
| Skills       | `.agents/skills/<name>/SKILL.md` and attached files |
| Rules        | `.claude/rules/*.md`                                |
| Hooks        | `hooks` in `.claude/settings.json`                  |

Rules and hooks are written in Claude Code's format, and they reach every CLI. Claude Code reads and runs them itself. For every other CLI, irori gives the rules in the request and runs the hooks with Claude Code's meaning. Some CLIs cannot run some hooks. irori asks once before running with such a hook, and keeps the answer until the hooks change. Hooks of an event that stops nothing, such as PostCompact, are only named. When a hook with `asyncRewake` ends with exit code 2 after the run has ended, irori starts a new turn in that conversation with what the hook said. While such a hook is still running after the run, the conversation keeps its **Stop** button, which stops the hook without a new turn. When a `PermissionRequest` hook allows a request in which Codex also wants the network or other folders, irori still asks you.

## A folder that already has a Schema

When a folder that already holds a Schema written for one CLI becomes a vault, irori reads those places too.

| Item         | Where irori reads it                                                          |
| ------------ | ----------------------------------------------------------------------------- |
| Instructions | `CLAUDE.md`, `.claude/CLAUDE.md` (Claude Code), `GEMINI.md` (Antigravity CLI) |
| Skills       | `.claude/skills/<name>/`, `.codex/skills/<name>/`                             |
| Rules        | `.agents/rules/*.md`                                                          |

They are listed in the Schema with the rest and edited in the same forms. Editing one keeps it where it is. For a CLI that does not read such a place itself, irori gives the instructions and rules in the request, and gives the skills as that CLI's own skills. When several places hold a skill of the same name, the list shows the first of `.agents/skills`, `.claude/skills`, `.codex/skills`.

Hooks in `.codex/hooks.json` and `.agents/hooks.json` are listed by file name only. That CLI alone runs them; they do not run for the other CLIs.

## Create and use a skill

Give the skill a name, description, and instructions. Names use lowercase letters, digits, and hyphens and must match their folder. Attach any supporting text files.

Choose a skill in the AI panel before sending to include its instructions with that request. Filter by role or project when the skill defines them. Unreadable skills show **Check**.

An agent also finds the skills in `.agents/skills` without a choice, on every CLI: Codex and the Antigravity CLI read them themselves, and irori gives them to Claude Code. **Check reach** beside **Skills** on the Schema card of a vault's home shows how each skill reaches each CLI, and whether a personal skill of the same name takes priority.

## Share ordinary files

Settings are ordinary files inside the vault and can be shared through [Git](git.md). Edit the irori agent's Schema in the same way.

A form writes its file when you choose **Save**. Changes you have not saved stay on this device as a **Draft**, so you can open another item or close irori and carry on later. **Revert** discards them.

Hooks execute programs. Review the CLI and command before saving one. Deleting an item asks for confirmation. Only `.claude/settings.json` hooks are listed here. Other settings also run code: `env`, `apiKeyHelper`, `.mcp.json`, and the `.claude` of connected folders. When a vault's ones change, irori lists them for you to confirm before an agent runs.

## Shared Schema

The **Shared Schema** holds instructions, skills, rules and hooks for every agent irori runs: the irori agent, each vault agent and the agent steps of routines, on every CLI. It does not yet reach the agent of a [vault on an SSH host](ssh-hosts.md). Open it from **Shared Schema** in **Settings → Agents → Shared**; it needs the irori agent set up. Where a vault's or the irori agent's own Schema says otherwise, its own wins.

Shared skills appear in the skill menu marked (shared). Every CLI gets them as skills of its own. A skill of the same name in the vault or the irori agent's Schema is used instead. irori keeps the Shared Schema in `.irori/shared/` of the irori agent's default folder, even when a workspace chooses another folder for the irori agent. It is part of the [environment saved on GitHub](settings.md#section-7).

## Sub-agents

A vault can define sub-agents in the formats of two CLIs: `.claude/agents/*.md` and `.codex/agents/*.toml`. irori reads both, so the vault agent can use them whether it runs on Claude Code or Codex. A model a definition names is used only on that definition's own CLI.

A definition named `vault-agent` describes the vault's own agent. The irori agent sees its description, and the vault agent follows its instructions for the work the irori agent hands it.
