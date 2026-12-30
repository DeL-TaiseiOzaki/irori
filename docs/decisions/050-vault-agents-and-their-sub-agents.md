# 050 — A handed vault runs as its vault agent, and a folder's sub-agents work on any CLI

Date: 2026-10-18. Status: owner decision; implemented for 0.2.34. Decision 2
amended on 2026-12-02 for 0.3.21 and 0.3.22, and on 2026-12-07 for 0.3.31.

Decision 3 revised by [ADR 093](093-the-irori-agent-chooses-a-hand-offs-model.md)
(0.3.60): `irori call` may choose the model and effort of a hand-off, and a
chosen model stands over the vault's own definition's.

Revised by [ADR 114](114-a-hand-off-and-a-routine-do-not-wait.md) (0.3.104)
for a turn a person follows: `irori call` answers once the vault agent has
started, the vault agent works as a sub-session of the calling conversation,
and its report comes in a turn irori starts. What it asks shows in the
session's log, no longer with a turn that waits (decision 2). The irori agent's
long shell timeout (decision 6) now matters only where a hand-off is still
waited for: a routine's agent step and a job an external tool started.

Revises [ADR 014](014-ui-v5.md)'s sub-agent per vault, written by irori since
the owner's 2026-09-27 answers; [ADR 027](027-shared-schema.md) decision 7; and
[ADR 033](033-vaults.md) decision 4.

## Context

On Claude Code and Codex, irori wrote a `vault-<slug>` sub-agent
definition into the irori agent's folder for each handed vault. The irori
agent's CLI then ran it as its own sub-agent. A real check on 2026-10-18 (Claude
Code 2.1.295, Codex 0.160.0) showed what that sub-agent was:

- It worked in the irori agent's folder and inherited the irori agent's
  `AGENTS.md` and rules, including "do not edit a vault's files yourself".
- It loaded none of the vault's `.claude/rules`, `CLAUDE.md`, `.claude/skills`
  or hooks, and read the vault's `AGENTS.md` only because its definition said so.
- On Claude Code its tools left out Bash, yet the definition told it to use
  `irori move` and `irori trash`.

The owner said this is a problem, and set out the two cases:

- When the irori agent calls a vault agent as a sub-agent, that vault agent
  follows the Schema of its vault.
- When the vault agent calls its own sub-agents, they follow the definitions in
  the vault's Schema.

A vault may define these in `.claude/agents` or `.codex/agents`, and either
format must work whichever CLI runs. The owner also confirmed that a definition
in the vault's `.claude/agents` may be the vault agent's own definition. A
model named in a definition is used only on the CLI of that definition's format.

Orca, which runs the same CLIs side by side, uses no CLI's native sub-agents
for its workers. It starts each worker as a separate CLI process in that
worker's folder, which loads its own instructions and skills there.

## Decisions

1. **A hand-off is `irori call` on every CLI.** The irori agent's request names
   each vault, its vault agent `vault-<slug>` and how to hand it work with
   `irori call`, not with the CLI's own sub-agents (`brainsCommandPreamble`).
   irori starts the vault agent in the vault, where its CLI loads the vault's
   Schema itself, with irori's introduction (ADR 039), the shared Schema
   (ADR 027) and the task. irori no longer writes sub-agent definitions into the
   irori agent's folder, and the starter `AGENTS.md` says so.
2. **The hand-off runs in the vault agent's starting access mode**, never in the
   irori agent's access mode (so full access in the irori agent does not widen a
   vault's permissions). Its permission requests and questions show with the
   irori agent too, labelled with the vault. An answer in either place reaches
   the vault agent's run.
   *Amended 2026-12-02 (0.3.21), owner request: a hand-off asks nothing.* In a
   workspace with vaults on this computer and on an SSH host, the owner found
   every write of a vault agent asking for permission, and writes in the vault
   on the host never happening while no request reached the window. The owner
   said the permission step is not needed: they ask the irori agent only for
   what they allow, so the request is the permission.
   - A hand-off runs in full access on every CLI that has it, whatever the
     irori agent's mode and the access new conversations start in. The vault's own configuration that runs
     without asking (hooks, MCP servers, plugins) is taken without the dialog,
     as in any full-access run, and the vault's log names it.
   - A question of the vault agent (Claude Code's `AskUserQuestion`, a CLI's
     elicitation) still reaches the person, with the irori agent and in the
     vault, and is answered in either place.
   - The irori agent's own runs, and the person's runs in a vault, keep the
     access they had; the settings' choice for new conversations still applies
     to them. The write boundary (decision 7) is unchanged.
   - Claude Code refuses to skip its checks as root outside a sandbox it is told
     of (`IS_SANDBOX=1`) and ends at once. A full-access run there, such as a
     hand-off in a container whose user is root, starts Claude Code in its
     default mode and irori allows each permission request itself
     (`claudeRefusesBypass` in `src/agents/service.ts`).
   *Amended again 2026-12-02 (0.3.22), owner report: the irori agent asks
   nothing either, and no write is cancelled by irori's hook.* After 0.3.21 the
   owner still saw sub-agents report that the user had refused their writes.
   An investigation on their SSH host found 29 refused writes since 11-28, all
   Write or Edit, 28 of them by background sub-agents (about 19% of their
   writes; 5% of the main agent's), each recorded by Claude Code as
   `toolDenialKind: "cancelled"` 50–80 ms after the call, with no dialog. Claude
   Code ran in `bypassPermissions`. Only Write and Edit carry irori's
   `PreToolUse` hook, and only they were cancelled: Claude Code cancels a tool
   whose agent is stopped while its hook runs, and the hook's check of the
   person's lines ran Git several times (`GitService.noted`), one file at a time
   for all the agents of a run. Asked, the owner chose that the irori agent too
   runs without asking.
   - The irori agent runs in full access on every CLI that has it, whatever a
     window sends; its column offers no other access, and its conversations keep
     full access. The settings' choice for new conversations is the vault
     agents' alone.
   - The write hook's check of the person's lines waits on no Git
     (`AuthorshipStore.viewQuick`): this device's record stands with the
     repository's notes last read for the file, and they are read again
     meanwhile. A file Claude Code reads has its notes read in the background
     (a `PostToolUse` hook on Read), and Claude Code reads a file before it edits
     it. The first edit of a file not read before may miss lines that only the
     repository's notes name.
   - As root, a full-access Claude Code run is told `IS_SANDBOX=1` and takes
     `bypassPermissions`, replacing 0.3.21's default mode: in that mode a
     background sub-agent's permission request is refused without asking anyone
     (`shouldAvoidPermissionPrompts`), which irori never hears of.
   - Not established: what stops a background sub-agent during the hook. The
     change shortens the window; the cancelled writes on a host have to be
     counted again after it. (Found for 0.3.31, below.)
   *Amended 2026-12-07 (0.3.31), owner report: a hand-off's background
   sub-agents' writes are not cancelled however long they work.* On Windows,
   with Claude Code 2.1.337, seven of a `vault-research` hand-off's background
   sub-agents had all eight of their writes after 04:28 UTC cancelled 5–31 ms
   after the call (`toolDenialKind: "cancelled"`, no `permissionDecision`), and
   so was one by the vault agent itself. Bash, Read and web calls went on. The
   main turn had ended at 04:16:58 with the agents in the background. The last
   write that passed was at 04:26:35. Cause: irori closes the Agent SDK's input
   at the turn's `result`. The SDK then closes Claude Code's stdin when the
   session reports `idle`, which Claude Code holds back while background agents
   work, or `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` after the last result (ten
   minutes by default). Claude Code keeps working without its stdin, but every
   SDK hook callback then fails ("PreToolUse hook cancelled (control stream
   closed)"), and its tool is cancelled with the person's refusal as its text.
   Only Write, Edit, MultiEdit and NotebookEdit carry irori's `PreToolUse` hook.
   The 0.3.22 report fits the same cause, but its logs were not checked again.
   - irori runs Claude Code with `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`, which
     both the SDK and Claude Code read. The SDK closes stdin only at `idle`, when
     the background agents are done, and Claude Code waits for its background
     tasks without a limit once stdin is closed. A run whose background agent
     never ends goes on until the person stops it.
3. **A vault may define its own agent** as `vault-agent` in either of the two
   formats: `.claude/agents/vault-agent.md` or `.codex/agents/vault-agent.toml`.
   The one in the running CLI's format comes
   first. Its description goes on the vault's line for the irori agent, and its
   instructions go with each hand-off. Its model is used only when its format is
   the running CLI's (owner's answer); otherwise the irori agent's model stands.
4. **A folder's other definitions are its agent's sub-agents on every CLI.**
   irori reads `.claude/agents/*.md` and `.codex/agents/*.toml`. Each CLI
   loads its own format, and irori gives it the other without writing into the
   folder:
   - Claude Code: the Agent SDK's `agents`.
   - Codex: thread configuration roles, `agents.<name>.description` and
     `agents.<name>.config_file` with a role file in irori's data directory.

   The CLI's own format wins a name. A translated definition carries its
   description and instructions. `vault-agent` is never one of the vault
   agent's own sub-agents (Claude Code is refused `Agent(vault-agent)`).
5. **Earlier `vault-*` definitions in the irori agent's folder are left in
   place and not used.** irori does not give them to another CLI, Claude Code
   is refused them, and the preamble says not to use the CLI's own sub-agents
   for a vault.
6. **The irori agent's long shell commands are not cut off.** Claude Code's
   default two-minute shell timeout would end a hand-off. The irori agent's
   Claude Code runs therefore have `BASH_DEFAULT_TIMEOUT_MS` and
   `BASH_MAX_TIMEOUT_MS` set to a day.
7. **The write boundary is one rule.** The irori agent and any sub-agent of its
   own write only in its folder and in the vaults' work folders. A refused write
   in a vault says to use `irori call`.

## Consequences

- A vault agent is the same agent whether the person talks to it or the irori
  agent hands it work. It has its vault's rules, hooks, skills (ADR 049) and
  sub-agents, and is no longer a sub-agent inside the irori agent's session.
- A hand-off is a separate run with its own CLI process, so it costs a process
  start. It is kept in that vault's conversation for the irori agent's
  conversation, as `irori call` hand-offs already were.
- Translated sub-agents lose their models and tool limits.
- Verified on 2026-10-18 with real CLIs through `npm run test:your-ai`, in
  standard mode:
  - Claude Code 2.1.295: Alpha's `AGENTS.md` was followed, as was Beta's own
    `vault-agent` definition written in Codex's format. A Codex-format
    sub-agent was used from Claude Code. Nothing was written into the irori
    agent's folder.
  - Codex 0.160.0: the same checks passed, a Claude-format sub-agent used from
    Codex among them; roles given as thread configuration were spawned.
- Not tried: the full access
  mode on Claude Code, which this VM's root user cannot use.
