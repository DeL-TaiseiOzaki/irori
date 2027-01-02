# 118 — A session's name, and its state with what it says

Date: 2027-01-02. Status: proposed by the study behind
[ADR 117](117-a-session-shows-what-is-said.md) and taken by the owner "for now" on
2027-01-02; built in 0.5.3, except the name an agent gives in its notes, which waits for
those notes. It amends [ADR 069](069-session-board.md) (what a card holds).

## Context

A session was named by the first line of its first instruction: a sentence cut at fifty
characters, often one that says little ("Please look at this"), and the same words in the
cards, the history and the work log. The column's header showed the CLI's name and not the
session's. A card showed a dot for the state and the last request, so what a session had
found, or what it was waiting to be told, was seen only by opening it.

## Decisions

1. **The name is the first of these that exists**: the person's; the agent's, from its
   notes (not built); the CLI's own for its session; the first line of the first
   instruction. A routine's run keeps the routine's name.
2. **Claude Code's own name is read, not asked for.** It writes a name of a few words, in
   the language of the conversation, into its session's file. irori reads it there when a
   run ends, from the folder of the account the run used, so it costs no model call and no
   allowance. A name the person gave in the CLI goes before the CLI's. Codex and
   Antigravity give none that irori can read; their sessions keep the first line.
3. **The name follows the work until the person fixes it.** Claude Code may rename its
   session, and the name here changes at the end of the run. Renaming the session in irori
   ends that. A copy keeps its mark, （分岐） or (branch).
4. **The column is headed with the session's name.** Under it, small, are the CLI, which
   is still chosen there, and the state.
5. **A card has two parts under the name**: the state irori knows, with its time and the
   CLI; and under that what the session says: the question it waits on, why it failed, or
   the beginning of its newest message. Until it has said something, the newest request is
   there, as before.

## How it is kept

The saved form of a conversation is unchanged. `titleSource` stays what it was when the
CLI's name is taken, because an irori before 0.5.3 refuses a file with a source it does not
know. What a card says is kept while irori runs, as the rest of a card's run is; after a
restart a card shows the request until the session speaks again.

## Consequences

- The name of Claude Code's format (`ai-title`, `custom-title`) is not documented by
  Anthropic. If it changes, names fall back to the first line and nothing else is lost.
- A session from before this is renamed at the end of its next run, not before.
- On an SSH host the host reads the name, where the session's file is.
- The list of a vault's runs (実行の記録) shows what each run was asked, not the session.
