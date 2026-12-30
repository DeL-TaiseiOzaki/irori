# 106 — What waits, what failed and what was reviewed, told apart

Date: 2026-12-25. Status: owner approved the recommended options; implemented
for 0.3.97.
Revises [ADR 016](016-routines.md) D4,
[ADR 017](017-conversation-history.md) D6,
[ADR 021](021-optional-hibachi-agent-and-agent-dock.md) D2,
[ADR 034](034-irori-mode-threads.md) D3,
[ADR 058](058-every-schema-setting-reaches-every-cli.md),
[ADR 069](069-session-board.md) decision 8 and
[ADR 092](092-remote-control.md).

## Context

The interface review of 2026-12-23 left nine places where the app answered for
the person or forgot what needed them: a phone's send let a held queue go on, a
hook's allow granted access it was not told of, a failure vanished with a
restart, and the person's own routine asked to be reviewed like a stranger's.

## Decisions

One rule holds throughout: nothing runs that was not on show to the person, and
nobody answers a request but the person or their own hook.

1. **A send from the phone into a held queue only joins it.** The phone shows it
   as waiting for the computer. A send to a conversation that holds nothing is
   as before.
2. **A PermissionRequest hook's allow does not grant extra access.** Where a
   Codex request also asks for network or folders, or for a folder to write,
   the person is asked. A deny always settles.
3. **Rewinding keeps a run that changed files.** It folds to one line,
   「やり直し前」 with the count, read only, and is not sent to the CLI again. A
   run that changed nothing is set aside as before. What it changed is what its
   end lists ([ADR 105](105-pictures-and-pages-in-the-conversation.md)), or what
   its edit steps name where nothing was listed.
4. **A send from irori mode begins a new conversation**, from a vault's card and
   from **irori agent に頼む**. Sending in an open conversation continues it.
   The place says which; no words do. A card tells of one conversation: the one
   just sent or stopped from it, until its end was seen.
5. **A failure stays under 要対応 across a restart**, read from the
   conversation's own lines, until it runs again or its card is closed. A closed
   card stays closed.
6. **A later success of the same routine step settles** the earlier failure.
7. **A conversation closed on the board does not hold routines** with its held
   instructions. They stay queued and do not run. *(Since 0.3.103 no queued
   instruction holds a routine, on show or closed:
   [ADR 114](114-a-hand-off-and-a-routine-do-not-wait.md).)*
8. **The rail's routines button carries a vault's marks**: running, needs you,
   failed, program steps included.
9. **Only a change from outside irori is reviewed.** A routine made with the
   form, or saved over a folder that was as reviewed, is reviewed on this
   device. Anything an agent, a pull or another editor wrote carries an eye, and
   実行 shows what changed, with one button.

## Consequences

- Decisions 5 to 7 are per device: an empty `<id>.closed` or `<id>.settled`
  file beside the device's conversation state. Older versions ignore them.
- A failure from before the first start of this version is not brought up:
  `failures-since`, beside that state, says when it was.
- The template of a routine made without the form still asks for a review.
- A save keeps a folder unreviewed when anything in it changed outside irori,
  though the editor shows `routine.yaml` alone.
