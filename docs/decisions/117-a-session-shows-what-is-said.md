# 117 — A session shows what is said, and one line of work

Date: 2027-01-02. Status: decided by the owner; decisions 1 to 7 are built in 0.5.1. The
owner asked for it on 2027-01-01, and on 2027-01-02 took the study's recommendations "for
now" in the points left open. It amends [ADR 069](069-session-board.md) (what the log of a
session holds), [ADR 105](105-pictures-and-pages-in-the-conversation.md) (a
step's pictures), and the numbers of events a view keeps; decisions 8 and 9 bear on
[ADR 112](112-a-task-holds-sessions-and-one-sandbox.md) and
[ADR 113](113-the-home-irori-mode-and-a-vaults-screen.md).

## Context

A session listed every step beside what was said. In three large saved sessions 207
messages lay among 7,085 steps, 241 among 2,313 and 103 among 13,804, and up to 1,467 steps
stood between two messages. Most of the steps were those of the CLI's own sub-agents, which
nothing told apart. A column kept the newest 400 events, steps included, so the person's own
instruction had left it most of the time.

The owner's request: a session shows what the agent says to the person; commands and the
like belong to a log; while it works, one line with the newest command is enough; of a
sub-agent, what it was asked and roughly what it is doing.

## Decisions

1. **The conversation shows what is said and asked.** The person's words, the agent's
   messages, requests and their answers, errors, notices, the files changed and how the
   turn ended. Every other step is in **作業の詳細** (Work details). The name is not
   作業ログ: that is `~/irori/logs` (ADR 112 decision 9).
2. **One line says what is being done now**: the newest step and the time since it began,
   which tells a long build from a stuck one. A leading `cd … &&` is left out. It goes when
   the turn ends, when the person is asked something, and while the agent waits for
   sub-agents whose rows say it.
3. **A sub-agent is one row**: who was asked, the assignment, what it is doing now, its
   state and its time. A vault's agent has the vault's tile and name; the CLI's own has the
   grey mark the session board gives it and no name. Colour is a vault's alone. What it is
   doing is derived from its newest step ("Reading service.ts"), with no model call. Once
   all have reported and the session speaks again, the rows are one row.
4. **An ended turn folds to request and reply.** What was said and asked on the way is one
   row, 途中 N 件. The reply is the last message, with whatever was said right before it
   with no step between. Errors, notices and a sub-agent still at work stay out of the fold.
   A vault agent's report is a row that opens to its words; one that failed stays open.
5. **The details are complete for what the view holds, and open in the log's place** in the
   column, from the line, from a sub-agent's row or from the end of a turn. They are the
   log as it was: each step with its call and result, under the messages, the pictures a
   step saw or made with it. They can be narrowed to the session's own agent or to one
   sub-agent, whose assignment and report then stand before and after its steps. The frame of
   ADR 113 may take them over when it is built.
6. **Steps are counted apart from what is shown.** A column keeps the newest 400 shown
   events and the newest 1,000 steps; the host sends up to 1,000 of each. It looks for
   messages up to 32 MiB of the file past the last step it sends, and counts the rest.
7. **irori asks the agents to speak.** The session's introduction asks for one sentence
   before starting and one when the work goes on to another part, in the person's language,
   never one per command, and for a last message that stands by itself.
8. **irori gathers and writes the share board**, one writer per file: agents write only
   their session's notes. Not built.
9. **The Sandbox's folder for shared working files is `files/`.** Not built.

## How a step is known to be a sub-agent's

- Claude Code names the call that started the sub-agent on each of its messages; irori kept
  that for text alone and now saves it on a step as `parent`. Records from before have no
  such mark: their sub-agents' steps are listed as the session's own.
- A Claude Code sub-agent in the background answers its call at once. Its row ends with
  Claude Code's own notice that the task ended, not with that first answer.
- Codex tells of a sub-agent's beginning and end only; its row says no current step.
  Antigravity says that it was launched; its row ends with the turn.
- An event carries the time it was recorded (`at`), so a row and the line can say how long.
  An irori on an SSH host from before this sends none, and no time is shown.

## Consequences

- The phone's page and irori-mobile show steps as before; they read the same events.
- A step's picture is in the details, not in the conversation. One the agent shows in its
  reply, and one a run made, are where they were.
- A turn whose steps have all left the view has no details to open there. The session's file
  has them.
- How well this reads depends on the agents' messages. Whether each CLI keeps to the asked
  rhythm has not been measured.

The study behind it, with its evidence and sources, is in the dev-irori workspace,
`_research/session-design-2027-01-01/`.
