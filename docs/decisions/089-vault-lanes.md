# 089 — Vaults side by side in lanes

Date: 2026-12-10. Status: owner request; D1–D6 implemented for 0.3.42, D7 for
0.3.43. Replaces [ADR 038](038-vaults-side-by-side.md)
D1–D2 (the vault beside); its moves between knowledge (D3–D7) stay.

## Context

The owner develops in several vaults of one workspace at once. Since 0.2.9 a
second vault could open beside the first (ADR 038), but only as a tree: its
pages, agents, changes and terminal stayed out of sight until it became the
vault on show. The owner asked to put any of a vault's information beside
another's.

Three layouts were drawn and compared (2026-12-10):

- **A split tree.** Panes split in any direction, each with tabs, each tab
  carrying its vault. Orca (`references/orca`) splits a worktree's tab groups
  this way, but binds every tab to one worktree and shows one worktree at a
  time, so mixing vaults had no precedent there.
- **Vault lanes.** One column per vault, each showing that vault's parts.
- **One panel beside.** The vault beside, widened to any view of any vault.

The owner chose lanes, as the easiest to read: which vault a thing belongs to
is the lane it is in.

## Decisions

1. **A vault screen is a lane.** A lane shows one vault of the workspace: a
   header in the vault's colour with its mark and name, then its files, its page
   and its agents. The vault screen as it was is one lane.
2. **Its parts come and go on the spot.** What the owner needs to see changes
   from moment to moment (files and agents, all three, the agents alone), so the
   header has a button each for the files, the page and the agents, pressed
   while shown. A lane never empties: hiding the page with the agents closed
   opens the agents, and closing the agents with the page hidden brings the page
   back, as the fold keys did (Ctrl/⌘+Shift+E, P, A), which do the same.
3. **Lanes are added by dragging a vault from the rail.** With a vault open, a
   vault of the rail dropped on the left or right half of the lanes opens as a
   lane on that side. A lane's header closes it. At most three lanes.
4. **One lane edits.** As with the stage's columns (ADR 052 D3), the note being
   edited is the focused lane's; the other lanes show their pages as their
   vaults have them, read again on every change, and a click in one saves the
   note on show first, then moves the editor there.
5. **Agents run in every lane.** Each lane shows its vault's own agent columns
   (ADR 021 D2 as amended for 0.3.38) and can be given instructions without
   taking the focus.
6. **Each lane has its own terminal,** at the lane's foot, in that lane's vault.
   With one lane, that is the drawer across the window (0.3.41).
7. **A workspace opens as its lanes were left.** On this device, a workspace
   opened again, after a restart too, comes back with its lanes in their order,
   the focus on the vault it was on, and what each other lane showed. A vault
   since taken out of the workspace drops out; if it was the focused one, the
   workspace opens on one lane. Terminals start closed, as shells do not
   outlive the app.

## Order of work

- D1–D6 (0.3.42): the header, lanes, the focus, agents and a terminal in every
  lane; the vault beside goes.
- D7 (0.3.43): lanes kept across restarts.

## How it works

- **Lanes.** `src/domain/lanes.ts` holds the list of lanes as pure functions:
  at most three, all from the workspace on show, the focused vault always among
  them. Choosing a vault that has no lane puts it in the focused lane's place,
  so the lanes stay where they are; choosing one that has a lane moves the focus
  there. **横に vault を開く** in the vault panel adds the next vault on the right.
  The rail's vault marks drag with the `application/x-irori-vault` type, and
  the half of a lane under the pointer shows where the vault would open.
- **The focused lane** is the vault screen as before (the islands; since 0.3.95 one
  row of columns in any order, which the other lanes follow, see
  [ADR 102](102-columns-in-any-order.md)). The other lanes are `OtherLane`: `LaneFiles` (the
  `VaultSections` of `BrainPanel`), a `StagePreview` of the page that vault's
  focused stage column shows, and its own agent columns (`DockColumnView`
  with the dock's actions bound to that vault). Lanes are placed with CSS
  `order`, so the focus moving never remounts the islands.
- **The focus moving** keeps what each lane showed: the lane left stores the
  window's folds as its `LaneParts`, and the lane coming into focus sets the
  islands' whole layout at once. A pane's own `collapse` is refused when the
  pane beside it is folded and has no room to take the width.
- **Terminals.** `terminalIds` lists the vaults whose terminal is open. Each
  renders once, through a portal, into an element of its own. A `LaneTerminal`
  at the lane's foot holds that element. When the lane moves or the focus
  changes, the element moves with it and its shell keeps running. A terminal
  whose vault has no lane waits out of sight, still running, and shows again
  with the vault. Each lane header has its own button. ``Ctrl+` `` acts on
  the focused lane. Since 0.3.49 the status bar and Home omit the duplicate
  buttons. Screens without lanes use the title bar for the irori agent's
  terminal.

- **Kept lanes.** The device record (`device-settings.json`) holds `lanes`, by
  workspace ID: `KeptLanes` with the lanes, the focused vault and the other
  lanes' parts. The focused lane's own folds are the window's pane layouts,
  kept as before. A workspace opened without a tab's memory reads them through
  `lanesToOpen`, which drops vaults the workspace no longer holds. They are
  not part of the environment saved to GitHub.

## Consequences

- `SideBrainPanel` and the side pane in the islands are gone. A workspace tab
  stores `lanes`; a tab saved with `side` opens with that vault in a lane.
- With one lane, a vault's terminal spans the lane, as in 0.3.41. Switching
  vaults no longer carries the terminal along: each vault keeps its own.
- `LaneHeader.tsx` holds the header. The islands sit in the focused `.lane`, in a
  `.lanes` element that takes the level animations and `inert` the islands had.
