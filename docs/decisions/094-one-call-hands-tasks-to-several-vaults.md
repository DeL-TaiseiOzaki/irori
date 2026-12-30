# 094 — One `irori call` hands tasks to several vaults at once

Date: 2026-12-18. Status: owner decision; implemented for 0.3.61.
Revises [ADR 093](093-the-irori-agent-chooses-a-hand-offs-model.md) decision
1: after a task, the next word names another vault instead of continuing the
task.
Decision 4 revised by [ADR 114](114-a-hand-off-and-a-routine-do-not-wait.md)
(0.3.104): in a turn a person follows, the call answers once the vault agents
have started, and each report comes later in a turn of its own. It still
answers when all have ended in a routine's agent step and in a job an external
tool started.

## Context

The irori agent's request said that different vaults can work at once and to
run the calls for independent tasks in parallel, without saying how. On
2026-12-18 the real Claude Code CLI (2.1.352) was driven through irori's agent
service with a local stand-in for the model API, three handed vaults and a task
of four seconds' work in each:

| What the irori agent ran | How the vaults ran | First start to last report |
| --- | --- | --- |
| One reply with an `irori call` tool call per vault | one after another | 12.7 s |
| One shell command, `irori call A … & irori call B … & wait` | at once | 4.3 s |
| A background shell command per vault | at once, reports left in files | 4.3 s |

Claude Code runs a reply's shell commands at the same time only when it judges
them read-only; three `sleep 3` calls finished together, three `irori call`s
did not. A model told to work in parallel most naturally writes a tool call per
vault, so the vaults worked one after another. Joining the calls with `&`
interleaves their reports, which do not name their vault. Codex's command tool
is marked as able to run in parallel in its current source; that was read, not
run. The Antigravity CLI was not examined.

Offered either a sentence in the request teaching `&` and `wait`, or one call
that takes several vaults, the owner chose the call.

## Decisions

1. **`irori call` takes several vaults, each followed by its task**:
   `irori call <vault> "<task>" <vault> "<task>"` (`handOffCalls` in
   `src/agents/hand-off-model.ts`). A task is one argument; the word after it
   names the next vault. Words that do not pair up are refused: an unquoted
   task's words are read as vaults and tasks, and the refusal says to quote
   it. A lone vault may still take its task on standard input.
2. **Options before the first vault are for every task; options right after a
   vault are for its task alone**, and stand over those before the first. An
   option anywhere else is refused. With one vault both places mean the same,
   as in ADR 093.
3. **Every hand-off is checked before any starts** (`AgentService.call`): each
   vault is handed to the request and named once in the call, each choice is
   one the CLI takes (ADR 093), and none is already working on a hand-off of
   this run. A refusal names the vault it concerns, and nothing starts.
4. **They run at once, and the call answers when all have ended**, with each
   report after a line `irori: the report of <vault>`, in the call's order. A
   hand-off that does not complete leaves the others' reports in place; its
   reason follows `irori: no report from <vault>`, the command exits non-zero,
   and standard error says how many did not complete. The command bridge
   carries a report with a failure for this (`ReportedError` in
   `src/agents/command-bridge.ts`). One vault's call prints its report alone,
   as before.
5. **The irori agent's request says to hand independent tasks in one call**
   (`brainsCommandPreamble`), and that calls in separate commands may run one
   after another. `irori help` says the same.

## Consequences

- One hand-off per vault and irori agent run still holds (ADR 050): a call
  cannot name a vault twice.
- A call to several vaults is as large as their tasks together; the command
  bridge takes a task of the longest kind for every vault a request may hand
  over.
- The person's view is unchanged: each hand-off is a task of its vault in the
  irori agent's log, and a conversation of that vault.
- Verified with protocol fixtures of Codex and the Antigravity CLI, a vault on
  an SSH host beside one on this device, and the real Claude Code CLI with the
  stand-in model, where three vaults reported in 4.3 s through one call.
  Whether real models choose one call for independent tasks has not been
  tried.
