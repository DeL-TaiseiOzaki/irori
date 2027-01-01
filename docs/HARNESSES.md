# Native harness adapters

Current native-model evidence: [2026-09-23 acceptance](REAL-AGENT-ACCEPTANCE-2026-09-23.md) verifies Codex/Claude note edits, schema invariance, persisted native conversation continuity and the Claude person-line hook. It also records unavailable Codex default-mode structured questions. The dated records below retain their original, narrower scope.

Transport follow-up, 2026-09-13: Codex uses bounded JSONL framing and request lifetimes. The native entry points and saved handles below remain unchanged. Build, all five UI scripts and all 54 tests (including native controls) pass; no model inference was used. The ACP trial and migration decisions are in [reuse completion](REUSE-COMPLETION-2026-09-13.md).

AG-UI, 2026-12-04: not adopted. No CLI irori runs speaks it, and AG-UI 1.0
answers an approval or a question only across a run boundary, while these CLIs
wait inside their turn. The [spike](research/spike-ag-ui-adoption.md) records
the evidence and the conditions for revisiting it.

Date: 2026-09-13. Codex and Claude Code are selectable in the ordinary AI panel. No additional model API or embedded replacement agent was introduced.

Antigravity CLI, 2026-10-19 (0.2.36): Google's Antigravity CLI (binary `agy`,
installed in `~/.local/bin` by its install script) is the third selectable CLI.
Each instruction runs one process: `agy --input-format stream-json
--output-format stream-json --disable-slash-commands --add-dir <checkout>`, with
one `{"event":"user","message":{"content":<prompt>}}` line on stdin, which is
then closed so the CLI runs that turn and exits. The prompt is never on the
command line. `--add-dir` makes the checkout the workspace: without it the
CLI's tools work in its own scratch folder. `--disable-slash-commands` keeps a
prompt starting with `/` from ending the session. `--model <id>` carries a
chosen model and `--conversation <id>` a saved conversation. Standard access is
`--mode accept-edits` (workspace edits; commands are refused, since a headless
run cannot ask) and full access `--dangerously-skip-permissions`. An attached
file's folder outside the checkout is added with another `--add-dir`. stdout
records are `init` (`conversation_id`), `step_update` (`conversation_id`,
`step_index`, `state`, `step_type`; `text_delta` on an `agent_response`,
`tool_info` on a `tool`) and one `result` (`status`, `response`, `error`,
`denied_actions`). A step of another conversation (a sub-agent's) is not shown.
A `subagent` step (`tool_name: invoke_subagent`, no `tool_info`) names the
sub-agents it launches in `subagent_info.subagents` (`type_name`, `role`,
`initial_prompt`; `conversation_id` once launched). It is `DONE` once they were
launched; their report comes back later as a `system_message` step naming none
of them (1.5.12, seen live on 2026-11-20). irori shows the step as a call and
the session board keeps those sub-agents working until the run ends.
`denied_actions` become a status line naming what was left undone. A `result`
whose `status` is not `SUCCESS`, a non-zero exit or no `result` fails the run;
without an earlier interactive sign-in the CLI ends at once and the panel says
to run `agy` once and sign in. Model ids come from `agy models`
(`<id>\t<label>` lines). Each id names its thinking level, and a mismatched
`--effort` stops the CLI, so no level is offered or passed. Sources: the
[headless documentation](https://antigravity.google/docs/cli/headless/), the
changelog `agy changelog` prints, `agy --help` of 1.4.2 (downloaded and checked
against the release manifest's SHA-512; no sign-in), and records captured from
agy 1.2.2 in [vicoa PR #74](https://github.com/vicoa-ai/vicoa/pull/74). Only the
protocol fixture exercises a turn: without a signed-in account here, 1.4.2 was
seen to fail sign-in at once in this mode, and nothing more. irori gives it no
person-lines hook and no sub-agents; the irori agent hands work over with
`irori call`.

From 0.3.53, irori gives the Antigravity CLI the same hook folder path on each
run of a conversation, including on SSH hosts. The CLI can retain workspace
paths across `--conversation` and fail to start `run_command` if a folder has
disappeared. irori writes a fresh hook file for each run and removes the folder
before the next run can start. The native session's workspace digest covers the
checkout and the hook and copied skill folders passed with `--add-dir`. If those
folders change, irori continues with the conversation history in a new CLI
session (ADR 017). Attachments already live for the life of the conversation.

Model selection, 2026-09-27: every CLI's composer offers its models in the conversation's menu (one button
under the instruction box since 0.2.63,
[ADR 059](decisions/059-the-window-shows-the-work.md); a pill of its own
before): "CLI の既定" passes no model, or a model the
installed CLI lists (`agentModels`, read once per CLI version and never
generating text). Codex answers `model/list` on its app server (hidden models
left out, pages followed); Claude Code answers the Agent SDK's
`supportedModels()` on a session whose input never yields, so no turn starts.
Both were read from the installed codex-cli 0.156.1 and Claude Code 2.1.280.
A CLI whose list is empty or unreadable takes a typed name (Claude Code falls
back to its aliases). A model name must match `^\w[\w./:@[\]-]{0,199}$`, so it
can never be read as an option. Codex gets it as `model` on
`thread/start`/`thread/resume` and `turn/start`, and Claude Code as the SDK's
`model`. Every CLI resumes a saved conversation under another model, so a model
change keeps the conversation. The choice is kept per brain and CLI for the window's life, and
travels with queued instructions.

Thinking level, 2026-10-18 (0.2.29): under the models, in the same menu since
0.2.63, 思考量 (既定 passes none) offers the levels the CLI gives for the chosen model,
read with the same `agentModels` list. Codex's `model/list` names each model's
`supportedReasoningEfforts` and `defaultReasoningEffort`, and the level goes as
`effort` on `turn/start`. Claude Code's `supportedModels()` names
`supportedEffortLevels` for a model with `supportsEffort` (none for one without),
and the level goes as the SDK's `effort` (`--effort`); when the list cannot be
read, `low`–`max` are offered. A level must match
`^[A-Za-z0-9][\w-]{0,39}$`; one the newly chosen model does not take goes back to
the default. Like the model, it is each conversation's own (ADR 059 D2, amended
for 0.3.44): the host keeps those its last run used in its metadata, and a new
conversation starts with those last chosen for its CLI in the vault (the irori
agent's on the device). The last chosen go to routine agent steps that use the
panel's model, and an irori agent conversation's own go to its `irori call`
hand-offs.
Codex 0.160.0's schema and Claude Agent SDK 0.3.269's types were read here.

Run lifetime, 2026-09-27: runs end on completion, a stop or the CLI's exit; the
ten-minute (thirty for your AI) deadline is gone. Other protocol replies keep
their 45-second bound.

Send now, 2026-11-04 (0.2.56, [ADR 056](decisions/056-send-now.md)): a
queued instruction sent now joins a Claude Code or Codex turn in progress.
Claude Code: every turn uses the Agent SDK's streaming input (`query` with an
async iterable; the request is the same first user message a string prompt
sends), a later message goes with `priority: 'next'`, which Claude Code takes
at the turn's next step, and the input closes at the turn's `result`; the SDK
then waits for the session state's `idle` before closing stdin, so words sent
just before the result are answered too. Claude Code holds `idle` back while
background agents work, and the SDK otherwise stops waiting ten minutes after
the last result; once stdin is closed, each tool whose hook irori answers is
cancelled. irori sets `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` so that it waits
for `idle` alone (0.3.31, [ADR 050](decisions/050-vault-agents-and-their-sub-agents.md)
decision 2). Codex: `turn/steer` with `threadId`,
`expectedTurnId` and a text input, refused once the turn has ended and for a
review or a compaction. The Antigravity CLI takes nothing mid-turn; there, as
for an instruction a run cannot take, the run stops and the instruction starts.
Protocol fixtures only; no real turn was steered.

Rewind and copy, 2026-11-05 (0.2.58, [ADR 017](decisions/017-conversation-history.md)
D6): each run's `done` line records where the CLI's session stood. Claude Code:
the session id from `system/init` and the `uuid` of the turn's last main
`assistant` or `user` message; a later turn passes `resume`, `resumeSessionAt`
and `forkSession` (`--resume-session-at=<uuid> --fork-session`), and saves the
forked session's id. Codex: the thread and the turn id from `turn/start` (or
`review/start`); a later turn calls `thread/fork` with `threadId`,
`lastTurnId`, `excludeTurns: true` and the same overrides as `thread/start`,
then `turn/start` on the new thread. The fork parameters were read from the
app-server documentation and codex-cli 0.160.0's binary strings
(`ThreadForkParams`), not from a run. Other CLIs get the conversation so far in
a fresh session. Protocol fixtures only.

## Schema sources (ADR 090)

Added 2026-12-13 (0.3.47, [ADR 090](decisions/090-the-schema-a-folder-already-has.md)).
A folder registered as a Vault, a Container or a Corpus often has a Schema
already, written for the one CLI its people used. irori reads every place one
of the three CLIs keeps a Schema, lists and edits each part where it is kept,
and gives it to the CLIs that do not read that place. Until 0.3.46 irori read a
Schema only where it writes one, so a skill in `.claude/skills` or
`.codex/skills`, a `CLAUDE.md`, a `GEMINI.md` and the rules of `.agents/rules`
reached their own CLI alone and were not listed.

`src/domain/schema-sources.ts` holds the tables: `skillRoots` and
`nativeSkillRoots`, `ownInstructionFiles` and `nativeInstructionFiles`,
`ruleRoots` and `nativeRuleRoots`, and `ownHookFiles`. The place irori writes
is the first of each row group below.

| Part | Place in the folder | Claude Code | Codex | Antigravity CLI |
| --- | --- | --- | --- | --- |
| Instructions | `AGENTS.md` | See [Schema reach](#schema-reach-adr-058) | See Schema reach | See Schema reach |
| Instructions | `CLAUDE.md`, `.claude/CLAUDE.md` | Reads them | irori, as words | irori, as words |
| Instructions | `GEMINI.md` | irori, as words | irori, as words | Reads it (unconfirmed, below) |
| Skills | `.agents/skills/<name>` | Links from irori (ADR 049) | Reads them | Reads them |
| Skills | `.claude/skills/<name>` | Reads them | Links in an extra skill root from irori, and named in the words | Copies in an added workspace folder from irori, and named in the words |
| Skills | `.codex/skills/<name>` | Links from irori, and named in the words | Reads them | Copies in an added workspace folder from irori, and named in the words |
| Rules | `.claude/rules/*.md` | Reads them | irori, as words | irori, as words |
| Rules | `.agents/rules/*.md` | irori, as words | irori, as words | Reads them (unconfirmed, below) |
| Hooks | `.claude/settings.json` | Its own | irori runs them (Schema reach) | irori runs them (Schema reach) |
| Hooks | `.codex/hooks.json` | Not run | Its own | Not run |
| Hooks | `.agents/hooks.json` | Not run | Not run | Its own |

- **One list of skills.** The composer, the Schema settings, a run that names a
  skill and the reach view read all three skill folders. A name in several is
  one skill, taken from the first of `.agents/skills`, `.claude/skills`,
  `.codex/skills` that holds a package of it, a retired or unreadable one too.
  A folder without a `SKILL.md` or a `RETIRED.md` takes no name.
- **Each folder's reading rule.** A package in `.claude/skills` is read as
  Claude Code reads it: the folder names it whatever `name` its front matter
  gives, front matter is not required, and without a `description` its first
  line that says something describes it. `.agents/skills` and `.codex/skills`
  keep the Agent Skills rule ([SKILLS](SKILLS.md)).
- **What a CLI is given.** Every folder holding a `SKILL.md` in a skill folder
  the CLI does not read, whether or not irori could list it, in the way that
  CLI takes skills (`givenSkillReach`, under Schema reach), with the shared
  Schema's skills. A name the CLI's own folder has is left to the CLI, and the
  folder's skill wins over a shared Schema skill of its name whichever folder
  holds it.
- **The words.** A skill given from another CLI's folder is also listed in the
  folder's Schema words with where it is kept. The instruction files and rules
  a CLI does not read go in the same words: each instruction file named with
  the CLI it was written for, whole while it fits and otherwise as the file to
  read. An instruction file that only leads to `AGENTS.md` (a link to it, a
  copy of it, or nothing but `@AGENTS.md`) is not given again.
- **Hooks of a CLI's own file** are named in the Schema settings with the CLI
  that runs them, and are not run for another CLI: each is written against its
  own CLI's events, tool names and input, so on another CLI a guard could match
  nothing.
- **Not read as Schema:** `.claude/commands`, `.agents/workflows`, the hooks of
  `.codex/config.toml`, MCP servers (`.mcp.json`, `.codex/config.toml`),
  `CLAUDE.local.md`, the files of folders above the vault and each person's own
  folders (`~/.claude`, `~/.codex`, `~/.gemini`). Each reaches its own CLI as
  that CLI loads it. Sub-agent definitions are [YOUR-AI](YOUR-AI.md)'s.

Sources, read on 2026-12-13:

- **Claude Code:** [`code.claude.com/docs/en/skills`](https://code.claude.com/docs/en/skills)
  and [`/docs/en/memory`](https://code.claude.com/docs/en/memory): project
  skills in `.claude/skills/<name>/SKILL.md`, the folder's name, the default
  `description`; `CLAUDE.md` or `.claude/CLAUDE.md`; `.claude/rules`.
- **Codex:** `openai/codex` rust-v0.177.4,
  `codex-rs/ext/skills/src/host_roots.rs` (the `skills` folder of every project
  configuration layer, which is `<project>/.codex/skills`, and `.agents/skills`
  from the working directory up to the project root; a skill root's directory
  links are followed and a skill is identified by its real path) and
  `codex-rs/core/src/agents_md.rs` (`AGENTS.override.md`, then `AGENTS.md`).
- **Antigravity CLI:** not read again. Its documentation could not be reached
  from the session that made this change. The rows follow what the Schema reach
  sources below recorded on 2026-11-07 (`.agents/skills`, `.agents/hooks.json`,
  its rules and customization-discovery pages) and the product's changelog as
  remembered. That it reads `GEMINI.md` and `.agents/rules` by itself is
  unconfirmed: if it does not, it misses those two as it did before, and Claude
  Code and Codex still hear them.

No real CLI was run for 0.3.47. Unit tests and the protocol stand-ins in
`tests/schema-reach.test.ts` and `tests/schema-sources.test.ts` follow the
sources above; the release notes say which checks ran.

## Schema reach (ADR 058)

Added 2026-11-07 (0.2.61, [ADR 058](decisions/058-every-schema-setting-reaches-every-cli.md)).
Every Schema setting reaches every CLI. The CLI loads a setting itself where
its source shows it does; otherwise irori gives it. `src/domain/schema-reach.ts`
holds the table, and `hookEvents` in the same file lists the hook events irori
runs per CLI. The facts below were read from source or documentation; the
protocol fixtures in `tests/schema-reach.test.ts` follow them. Claude Code,
Codex and the Antigravity CLI were also run for real on 2026-11-19 (0.2.86,
`scripts/schema-reach-acceptance.ts`, below).

| CLI | AGENTS.md | Knowledge folder AGENTS.md | `.claude/rules` | `.agents/skills` | Hooks | Compaction seen as |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Code | Reads it (2.1.277+). irori sets `instructionFiles: claude-md-and-agents-md` where a CLAUDE.md is, reads each session's `init`: where `plugins` lists `cc-plugin-agents-md` it loaded AGENTS.md, otherwise the folder's next request gives it through `UserPromptSubmit` (2.1.316's `InstructionsLoaded` names CLAUDE.md only); with hooks off or an older version, as words | Loads it on a Read there, not before writing a new file: irori names them | Reads them | Links from irori (ADR 049) | Its own | `system` `compact_boundary` |
| Codex | Root to cwd. irori raises `project_doc_max_bytes` to 1 MiB. irori gives it when `instructionSources` omits it or `AGENTS.override.md` is present | Never: irori names them | irori, as words | Reads them | Its own hooks, given per thread and trusted by hash; they hand each event to irori | `contextCompaction` item |
| Antigravity CLI | Reads it and cuts at 24,000 bytes; irori says to read the whole file | Never: irori names them | irori, as words | Reads them | `.agents/hooks.json` in irori's `--add-dir` folder | Not reported: words go whole every time |

Real-CLI check, 2026-11-19 (0.2.86): `npm run test:schema-reach -- [claude]
[codex] [antigravity]` drives `AgentService` as the app does against the
signed-in CLIs, in a disposable vault and irori agent folder. Canary tokens sit
in the shared Schema's instructions, rule and skill, and in the vault's
AGENTS.md, `.claude/rules`, `.agents/skills`, a knowledge folder's AGENTS.md
and a `UserPromptSubmit` hook. One request asks for them without tools; a second
creates a file in the knowledge folder and runs both skills. Claude Code 2.1.316,
Codex 0.166.0 and the Antigravity CLI 1.5.12 passed all
twelve checks in standard access. The same run on 0.2.85 found Claude Code
creating the file only after searching the vault, having taken the knowledge
folder's AGENTS.md for material, and irori saying on every request that Claude
Code had not loaded AGENTS.md, which it had.

The shared Schema's skills (ADR 066, 0.2.84) are in the irori agent's folder,
which no CLI reads, so irori gives them to each as its own skills, beside their
names in the shared Schema's words. Since 0.3.47 the folder's skills kept in a
place the CLI does not read ([Schema sources](#schema-sources-adr-090)) are
given the same way, in the same folder (`givenSkillReach`):

| CLI | Skills irori gives |
| --- | --- |
| Claude Code | Links in a folder given as an additional directory (ADR 049) |
| Codex | A folder of links set with the app server's `skills/extraRoots/set` before `thread/start`, `thread/resume` or `thread/fork`; a refusal leaves them to the words |
| Antigravity CLI | Copies in a folder added with `--add-dir`, whose `.agents/skills` it reads; copies because its standard mode edits workspace files without asking |

For Codex and the Antigravity CLI the folder is
`given-skills/<conversation>/.agents/skills` in irori's data directory, the same
place on every run of a conversation. A shared skill whose name the folder's
own skills have, in any of the three skill folders (a malformed or retired one
too), is not given.
Sources: `openai/codex` rust-v0.170.0
(`app-server/src/request_processors/catalog_processor.rs`,
`ext/skills/src/{host_roots.rs,host_service.rs,loader/host.rs}`,
`app-server/tests/suite/v2/host_skills.rs`; the method is also in rust-v0.156.0
to 0.167.0) and the Antigravity CLI's customization discovery page.

Hook events irori runs for a CLI other than Claude Code:

- **Around the run, on every such CLI:** SessionStart, UserPromptSubmit, Stop,
  SessionEnd and Notification.
- **PermissionRequest:** Codex, on the permissions it asks. An allow settles
  only a request for the command or patch itself: one that also asks for the
  network or folders goes to you. A deny settles either.
- **PostCompact:** Codex, when irori sees a compaction.
- **SubagentStart:** Codex (its own hook).
- **PreToolUse and PostToolUse:** Codex and the Antigravity CLI run them.
- **PreCompact:**
  - Codex runs it, and cannot stop a compaction.
  - The Antigravity CLI cannot run it.
- **SubagentStop:**
  - Codex runs it through its own hook.
  - The Antigravity CLI cannot run it.
- **A missing event:** one that decides nothing is only named; for any other the
  person is asked before the run whether to go on without its hooks, and the
  answer is kept (`schema-hooks-without.json`) until those hooks change.
- **Handler fields:** `if`, `args`, `shell`, `async`, `asyncRewake`,
  `onFailure` and an `http` hook's `headers`/`allowedEnvVars` are read as Claude
  Code reads them; `prompt`, `agent` and `mcp_tool` hooks count as missing.
- **Background hooks** (`src/agents/background-hooks.ts`, Claude Code's page read on
  2027-01-01) go on past the run they began in, each within its timeout:
  - What an `async` hook answers as `additionalContext` or `systemMessage` goes to
    the agent with the next request and brings none of its own. The same words of an
    `async` SessionStart hook go once a session.
  - An `asyncRewake` hook that ends with exit 2 keeps the turn going, or starts a turn
    in its conversation when none is in progress, with the CLI, account and access the
    conversation last had. SessionStart and UserPromptSubmit hooks do not run for that
    turn. With an instruction queued, the words go with that one. At most twelve turns
    follow each other so, hand-offs' reports counted in, until a person writes.
  - irori keeps what they said in memory, per conversation, until the agent has heard
    it: it does not outlast irori.
  - Stopping the conversation, deleting it, removing its vault or workspace and closing
    irori stop them. So does the end of a routine's step or an external tool's job,
    which is one turn, as `claude -p` does.
  - Claude Code stops an `async` hook's timeout once it runs in the background; irori
    keeps it, so that none runs on for good.
  - On Claude Code irori adds nothing. It closes Claude Code's input at the turn's end,
    and by its page a session ended so stops its `async` hooks; not tried with the CLI.

Tool calls are named and shaped as Claude Code's tools for the hooks
(`src/agents/tool-names.ts`): Antigravity's `run_command` and Codex's `Bash`
are both `Bash`, and so on.

Codex details (rust-v0.167.0 `codex-rs/hooks/src/engine/discovery.rs`;
`hook_hash` and `config_rules.rs`, unchanged since 0.160.0):

- **Where irori's hooks go:** the thread's `config.hooks`.
- **The trust key** is `/<session-flags>/config.toml:<event>:0:0`.
- **The hash** is the SHA-256 of the sorted JSON of
  `{event_name, matcher?, hooks:[{type, command, timeout, async:false}]}`,
  prefixed `sha256:`. The vectors in `core/tests/suite/hooks.rs` check it.
- **Why not `bypass_hook_trust`:** it would also run untrusted user and plugin
  hooks.

Sources, read on 2026-11-07:

- **Codex:** `openai/codex` rust-v0.167.0 (commit `086ccc8`) and rust-v0.160.0
  (`a956835`): `codex-rs/core/src/agents_md.rs`,
  `codex-rs/config/src/config_toml.rs`,
  `codex-rs/app-server-protocol/src/protocol/v2/{thread,item,plugin}.rs`, and
  `codex-rs/hooks/src/{lib.rs,engine/*}`.
- **Antigravity CLI:** `antigravity.google/docs/hooks/`,
  `/docs/customization-discovery/`, `/docs/rules/` and `/docs/skills/`.
- **Claude Code:** `code.claude.com/docs/en/hooks` and `/docs/en/memory`.

## Native configuration and lifecycle

Access follow-up, 2026-09-23: the composer offers native/default behavior and
explicit full access for Codex and Claude Code. Codex maps these choices to
`on-request / workspace-write` and `never / danger-full-access`; Claude maps
them to `default` and `bypassPermissions` with its explicit bypass opt-in.
Standard Codex workspace writes do not each ask
for approval. Supported native question requests remain interactive; Codex's
default-mode limitation is recorded in the real-model report. See the
[access decision](decisions/009-agent-access-and-extension-compatibility.md).
Full-access native mappings have protocol/SDK coverage; the
[real-model trials](REAL-AGENT-ACCEPTANCE-2026-09-23.md) used the standard mode
on the 0.1.26 baseline.

The selected access mode travels with queued instructions and the native
session record. A mode change starts a new native session while retaining the
display history. Workspace, KB or CLI changes and app restart reset the
composer's selection to the starting mode: standard on every CLI (full access
where the CLI offered it from 2026-09-27 until November 2026; standard before);
a session saved under the other mode is not silently resumed with that label. Google OAuth and mounts remain read-only independently
of native agent access.

Install and configure the desired native CLI on the desktop's PATH. irori also searches the existing standard local binary locations. From 0.3.105 the settings run the vendor's own installer for a CLI that is not found and the CLI's own update for one that is ([ADR 115](decisions/115-the-clis-are-kept-from-the-settings.md)); the CLI stays where its vendor puts it. Authentication, model defaults, rules, skills and extensions remain with that CLI. The app displays detection/version status and uses the selected scope's canonical checkout as its working directory. It does not concatenate other spaces' rules. `.claude/`, `.codex/`, `.agents/` and the root `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md` and `GEMINI.md` are classified as schema; contents ownership still overrides classification.

| Adapter | Native transport | Interaction and persistence |
| --- | --- | --- |
| Codex | `codex app-server --listen stdio://` | Existing approval/question handling and scoped thread handles |
| Claude Code | Existing Agent SDK controlling the installed `claude` | Existing native settings, permission callbacks and session ID |
| Antigravity CLI | `agy --input-format stream-json --output-format stream-json`, one process per instruction | Text/tools from JSONL; no requests (one-shot, refused actions reported); `--conversation` id |

All adapters share the existing single-run lock, process-tree cancellation, device-local scope/provider/checkout bindings and explicit reset. A failed resumed session retains its binding instead of silently creating a fresh conversation. Existing native session files remain outside the KB, and ordinary reset detaches the irori handle without deleting native history. Conversation text redisplay after app restart remains open.

## Verified boundary

Protocol fixtures explicitly stand in for provider/model output and are not native inference evidence.

- Explicit protocol fixtures: streamed Japanese including U+2028, permissions denied without automatic approval, multiple-choice replies, provider errors/crashes, cancellation and lock release, saved-handle restart/reset, failed resume without fallback, and foreign-session text exclusion.
- Actual Electron with explicit executable fixtures: select a harness, deny a request, answer a question, observe completion; `scripts/conversations-ui-smoke.ts` keeps the conversations across a host restart. Existing editor/session/cloud UI regression scripts remain part of `npm run test:ui`.

Remaining acceptance: the Schema sources of ADR 090 on the three real CLIs, real tool approval/denial where supported, login/version recovery, native Windows/macOS process cleanup, rules/skills/plugins/MCP by each provider's capabilities, GUI executable discovery and actual mounted-file reads. Current `test:agents`/`test:lifecycle` remain Codex/Claude scripts. Cloud writes and pending-upload recovery are separate work and remain disabled.
