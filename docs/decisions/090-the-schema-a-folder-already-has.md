# 090 — irori reads the Schema a folder already has, for three CLIs

Date: 2026-12-13. Status: owner request; implemented for 0.3.47.
Revises [ADR 049](049-skills-for-claude-code.md) decision 2,
[ADR 058](058-every-schema-setting-reaches-every-cli.md) decisions 1 to 5 and
[ADR 066](066-shared-skills-are-every-clis-own.md) decisions 1 and 2. Ends
irori's support of OpenCode, Pi and Hermes Agent.

## Context

A folder registered as a Vault, a Container or a Corpus often has a Schema
already, written for the one CLI its people used. The owner reported on
2026-12-13 that such a Schema did not reach the CLI agents: skills in
`.claude/skills` were not read, and a folder prepared for Codex fared no better.
The owner asked that this be fixed completely, and said irori may run Claude
Code, Codex and the Antigravity CLI alone and drop every other CLI.

A check of 0.3.46 on the same day, in a disposable vault with
`.claude/skills/review`, `.codex/skills/deploy`, `.agents/skills/plan` and a
`CLAUDE.md` and no `AGENTS.md`:

| Already in the folder | The composer and the settings | Claude Code | Codex | Antigravity CLI |
| --- | --- | --- | --- | --- |
| `.agents/skills/<name>` | Listed | Links from irori | Reads it | Reads it |
| `.claude/skills/<name>` | **Not listed** | Reads it | **Nothing** | **Nothing** |
| `.codex/skills/<name>` | **Not listed** | **Nothing** | Reads it | **Nothing** |
| `CLAUDE.md` | A Schema file, not instructions | Reads it | **Nothing** | **Nothing** |
| `GEMINI.md` | A Knowledge file | **Nothing** | **Nothing** | Reads it |
| `.claude/rules/*.md` | Listed | Reads them | Words from irori | Words from irori |
| `.agents/rules/*.md` | **Not listed** | **Nothing** | **Nothing** | Reads them |

irori read a Schema only where irori itself writes one (`AGENTS.md`,
`.agents/skills`, `.claude/rules`, the hooks of `.claude/settings.json`). What a
CLI kept in a place of its own reached that CLI alone, and irori did not show it.
A skill made in irori's settings reached every CLI; one that was there before
did not.

Where each CLI looks, as read for this decision:

- **Claude Code** ([skills](https://code.claude.com/docs/en/skills),
  [memory](https://code.claude.com/docs/en/memory)): project skills in
  `.claude/skills/<name>/SKILL.md`, run by the folder's name whatever `name`
  the front matter gives, with `description` defaulting to the first line that
  says something; `CLAUDE.md` or `.claude/CLAUDE.md`; `.claude/rules`.
- **Codex** (`openai/codex` rust-v0.177.4, `codex-rs/ext/skills/src/host_roots.rs`
  and `codex-rs/core/src/agents_md.rs`): the `skills` folder of every project
  configuration layer, which is `<project>/.codex/skills`, and `.agents/skills`
  from the working directory up to the project root; `AGENTS.override.md`, then
  `AGENTS.md`. A skill root's directory links are followed, and a skill is
  identified by its real path.
- **The Antigravity CLI**: `.agents/skills`, `.agents/rules` and
  `.agents/hooks.json`, and `GEMINI.md` beside `AGENTS.md`. Its documentation
  could not be reached from the session that made this change; these rows follow
  what [HARNESSES](../HARNESSES.md) recorded from it earlier and the product's
  changelog as remembered, and are the least certain here.

## Decisions

1. **irori runs three CLIs: Claude Code, Codex and the Antigravity CLI.**
   OpenCode, Pi and Hermes Agent are no longer offered, run or tested, and
   their adapters, plugins, extensions and reach rules are removed.
   - A conversation, a draft or a note's authorship record that names one of
     them still loads and shows the CLI's name.
   - A request to one of them is refused, saying that irori no longer runs it.
   - A setting that chose one falls back to the default CLI, and a routine step
     whose `cli` names one is reported like any other step irori cannot run.
   - `opencode.json` at a vault's root stays a Schema file, as other tools'
     configuration is.
2. **A folder's Schema is every place one of the three CLIs keeps it**
   (`src/domain/schema-sources.ts`):

   | Part | Where irori writes it | Also read where a CLI keeps it |
   | --- | --- | --- |
   | Instructions | `AGENTS.md` | `CLAUDE.md`, `.claude/CLAUDE.md` (Claude Code), `GEMINI.md` (Antigravity CLI) |
   | Skills | `.agents/skills/<name>` | `.claude/skills/<name>` (Claude Code), `.codex/skills/<name>` (Codex) |
   | Rules | `.claude/rules/*.md` | `.agents/rules/*.md` (Antigravity CLI) |
   | Hooks | `.claude/settings.json` | Named only: `.codex/hooks.json`, `.agents/hooks.json` (decision 7) |

   `GEMINI.md` and `AGENTS.override.md` at a vault's root are Schema files.
3. **Skills.**
   - **One list.** The composer, the Schema settings, a run that names a skill
     and the reach view read all three skill folders. A name in several is one
     skill, taken from the first of `.agents/skills`, `.claude/skills`,
     `.codex/skills` that holds a package of it, a retired or unreadable one
     too. A folder without a `SKILL.md` or a `RETIRED.md` takes no name.
     Packages linked between these folders stay one package
     ([ADR 079](079-skills-linked-within-the-schema.md)).
   - **Read by its folder's rule.** A package in `.claude/skills` is read as
     Claude Code reads it: the folder names it whatever `name` its front matter
     gives, front matter is not required, and without a `description` its first
     line describes it. The other two folders keep the Agent Skills rule.
   - **Every CLI gets every skill as its own.** A package in a folder the CLI
     does not read is given the way that CLI takes skills (`givenSkillReach` in
     `src/domain/schema-reach.ts`), with the shared Schema's skills
     ([ADR 066](066-shared-skills-are-every-clis-own.md)):
     - Claude Code: links in a folder given as an additional directory.
     - Codex: links in an extra skill root (`skills/extraRoots/set`).
     - The Antigravity CLI: copies in an added workspace folder.

     What is given is every folder holding a `SKILL.md`, whether or not irori
     could list it: the CLI reads it by its own rule. A name the CLI's own
     folder has is left to the CLI.
   - **The words name them too.** A skill given from another CLI's folder
     (`.claude/skills`, `.codex/skills`) is also listed in the folder's Schema
     words with where it is kept, so a CLI that refused it still hears it and an
     agent that changes it changes the original, not a copy. Skills of
     `.agents/skills` are not listed, as before.
   - **The folder's own skill still wins over the shared Schema's**
     ([ADR 027](027-shared-schema.md) decision 8), whichever folder holds it.
4. **Instructions.** `CLAUDE.md`, `.claude/CLAUDE.md` and `GEMINI.md` are the
   folder's instructions. A CLI that does not read one hears it in the folder's
   Schema words, named with the CLI it was written for, whole while it fits and
   otherwise as the file to read. A line that is only `@path` is said to name
   another file. A file that only leads to `AGENTS.md` (a link to it, a copy of
   it, or nothing but `@AGENTS.md`) is not given again.
5. **Rules.** The rules of `.agents/rules` reach Claude Code and Codex as
   words, as the rules of `.claude/rules` reach Codex and the Antigravity CLI.
6. **The settings edit a setting where it is kept and add one where irori
   writes it.** The Schema settings list `CLAUDE.md` and `GEMINI.md` under
   Instructions, the rules of both folders, and every skill; a skill kept in a
   CLI's own folder carries that folder's name (`.claude`, `.codex`). Editing,
   renaming, attaching files and deleting act in the folder the setting is in. A
   new skill, rule or instruction file goes to `.agents/skills`, `.claude/rules`
   or `AGENTS.md`. Nothing is moved or copied inside a vault: irori does not
   tidy a Schema into one place.
7. **A CLI's own hook file is named, not run for the others.**
   `.codex/hooks.json` and `.agents/hooks.json` are listed under Hooks with the
   CLI that runs them, and open as files. Each is written against its own CLI's
   events, tool names and input, so run on another CLI a guard could match
   nothing and let through what it was written to stop. The hooks every CLI
   runs are those of `.claude/settings.json` ([ADR 058](058-every-schema-setting-reaches-every-cli.md)).

## Consequences

- A folder that was prepared for one CLI works on all three once registered:
  its skills, instructions and rules are listed, edited where they are and
  reach every CLI.
- Requests to Codex and the Antigravity CLI grow by a folder's `CLAUDE.md`, and
  each CLI's by the rules and skills kept in another CLI's folder: once per
  session for Claude Code and Codex, on every request for the Antigravity CLI,
  which does not report compactions.
- A name kept differently in two CLIs' folders is still each CLI's own there:
  Claude Code runs its `.claude/skills/<name>` while irori lists the
  `.agents/skills/<name>` of that name.
- The Antigravity CLI gets copies, so a skill changed through one is changed in
  the copy, gone when the run ends; the words say where the skill is kept.
- Still not covered:
  - Hooks of `.codex/hooks.json`, `.codex/config.toml` and `.agents/hooks.json`
    reach their own CLI alone (decision 7).
  - `.claude/commands`, `.agents/workflows` and MCP servers (`.mcp.json`,
    `.codex/config.toml`) reach their own CLI alone, and irori does not list
    them.
  - Sub-agents a folder defines (`.claude/agents`, `.codex/agents`) pass
    between Claude Code and Codex as
    [ADR 050](050-vault-agents-and-their-sub-agents.md) says; the Antigravity
    CLI gets none, and the Schema settings do not list them.
  - `CLAUDE.local.md`, the instruction and rule files of folders above the
    vault, and each person's own folders (`~/.claude`, `~/.codex`,
    `~/.gemini`) are left to each CLI, as before.
  - A vault on an SSH host lists and edits these places, but a run there gets
    its Schema as [ADR 061](061-vaults-on-ssh-hosts.md) says.
- Not verified with real CLIs in the session that made this change: no CLI is
  signed in there, and real provider runs need the owner's authorization. The
  stand-ins in `tests/schema-reach.test.ts` follow each CLI's source as read
  above. That the Antigravity CLI reads `GEMINI.md` and `.agents/rules` by
  itself is unconfirmed; if it does not, it misses those two as it did before,
  and Claude Code and Codex still hear them.
