# 093 — The irori agent chooses a hand-off's model and effort

Date: 2026-12-17. Status: owner request; implemented for 0.3.60.
Revises [ADR 050](050-vault-agents-and-their-sub-agents.md) decision 3: what a
hand-off runs on when the vault's own definition names a model.

Decision 1 revised by [ADR 094](094-one-call-hands-tasks-to-several-vaults.md)
(0.3.61): a task is one argument, after which the next word names another
vault, and options before the first vault are for every task.

## Context

A hand-off through `irori call` ran its vault agent on the irori agent's model
and thinking effort, or on the model the vault's own `vault-agent` definition
names when that definition is in the running CLI's format (ADR 050 decision 3).
The effort always followed the irori agent's. An investigation of irori mode's
speed on 2026-12-17 found this one of the likely costs of a request: every
hand-off of a request that the irori agent plans with a strong model at a high
effort runs at that model and effort too, even for a lookup.

Offered a choice per CLI for all vaults or one per vault, the owner answered
that the right model depends on the task handed over, and asked that the irori
agent choose the model and effort of the vault agent, container agent or corpus
agent (ADR 078) for each task.

## Decisions

1. **`irori call` takes `--model <model>` and `--effort <level>`**, before the
   vault or right after it, also as `--model=<model>`; the task may still come
   on standard input (`handOffCall` in `src/agents/hand-off-model.ts`, and the
   client in `src/agents/irori-bridge.ts`). Once the task
   begins, every word is the task's.
2. **A choice is one the CLI takes, checked before anything starts**
   (`handOffRun`). A model must be one the irori agent's CLI lists
   (`AgentService.models`), or a well-formed name when the CLI lists none or
   its list could not be read. A level must be one the model takes; a model that
   takes none, and the Antigravity CLI, whose models name their level, refuse
   `--effort`. A refusal exits non-zero with the reason and the CLI's models.
3. **Without a choice, nothing changes**: the vault's own definition's model,
   else the irori agent's, and the irori agent's level. With a model and no
   level, the irori agent's level goes along when the chosen model takes it and
   is otherwise left to the CLI. A level alone goes with the model the hand-off
   would have run on.
4. **A chosen model stands over the vault's own definition's**, since it was
   chosen for that task. A hand-off to a vault on an SSH host carries `chosen`
   for its host to apply; a host before 0.3.60 drops it, and there the vault's
   own definition's model stands as before.
5. **The irori agent's request says how to choose and what it can choose**
   (`brainsCommandPreamble`, `prompts/irori-agent.ts`): a lighter model or a
   lower effort to find, read or make a small change, a stronger model or a
   higher effort to analyse, write or make a large change; what it works with
   without a choice; and the CLI's models with the levels each takes, as irori
   last read them. A request does not wait for the list. One not read yet is
   read meanwhile, and the request says to name a model as the CLI names it.

## Consequences

- The person sees the choice in the irori agent's log as the command it ran,
  and the vault's hand-off conversation records the model and level it ran
  with.
- The person cannot fix a hand-off's model in settings; a vault's own
  definition still names a default for its agent, which a call can replace.
- A host's CLI may differ from this device's: a choice is checked against this
  device's list.
- Verified with protocol fixtures of Codex and the Antigravity CLI, here and
  for a vault on an SSH host. Whether real models choose well from this
  guidance has not been tried.
