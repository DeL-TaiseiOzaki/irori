# 102 — The window's columns stand in any order

Date: 2026-12-25. Status: owner request; implemented for 0.3.95. Changes how
[ADR 021](021-optional-hibachi-agent-and-agent-dock.md) D2 (the dock),
[ADR 069](069-session-board.md) (the board at the right) and
[ADR 100](100-web-pages-beside-the-agents.md) D1 (web pages on the stage) place
things; what they show is unchanged.

> irori mode no longer follows this order: its column, dialogue and frame have their places
> since [ADR 113](113-the-home-irori-mode-and-a-vaults-screen.md).

## Context

The owner asked to put every column of the window in the order they like: the web
pages, the main content, the columns that talk with agents and the explorer.

Until now the order was built in. The files stood left of the page and the
agents right of it, inside a dock of their own with the session board at its
end. The web pages were a view of the stage, so a note and a web page could not
be read together at all.

## Decisions

1. **Each of these is a column of one row:** the vault's files, its page, the web
   pages, every agent column by itself, and the session board. Any column can
   stand anywhere, so an agent can sit between the files and the page, or one on
   each side of it.
2. **A column is dragged by its bar or by the grip at its top edge.** The grip
   shows with the pointer over the column. A line shows the gap the column would
   go to; Escape puts it back. Pressing the grip, or Enter on it, opens a menu
   with **Move left**, **Move right** and **Reset the column order**, so a pointer
   is never needed.
3. **Nothing in a column starts again when it moves.** A draft, a running
   conversation, how far a note was read and a loaded web page all stay.
4. **One order per device.** Every vault, lane and window follows it, and it is
   kept in the device record (`columnOrder`), not in the environment saved to
   GitHub. Empty means the order irori ships. **Settings → Layout → Reset
   layout** clears it.
5. **The web pages are a column beside the page.** The rail's button opens and
   closes it. Where the window is too narrow for both, the web pages take the
   page's place and give it back when they close.
6. **A column that opens stands where it is expected.** A new agent column opens
   beside the one it was added from. When the first agent column closes, the one
   that goes on in its name stays where it stands.
7. **irori mode follows the same order.** Its main part stands where a vault's
   page does and its columns where a vault's agents do, but always together on
   one side of the main part: they share the switch between the irori agent and
   the vault agents above them. An agent dragged across the main part takes the
   others along.
8. **The lanes beside the focused one follow the order too.** Their columns are
   moved from the focused lane.

## How it works

- **Order.** `src/domain/columns.ts` holds it as pure functions. The order names
  columns, on show or not; one it does not name stands after the column it
  follows by default, and one out of sight keeps its place behind its neighbour.
- **Moving.** A pane is placed by CSS `order`, as a lane is (ADR 089), and never
  moves in the document: a `<webview>` or a frame would load again. `reading-flow`
  makes the keyboard and screen readers follow what is seen.
- **The pane library** (`react-resizable-panels`) reads the panes' order only when
  a pane registers, and lays them out by the order of an object's keys.
  `ColumnPane` therefore writes its place into `collapsedSize` (nothing at every
  place), which makes the pane register again, and agent panes are named
  `agent-2`, since JavaScript puts a key such as `2` before all others.
- **Widths.** The library moves room between neighbours, which no longer says
  what should give way. `useColumnRow` keeps what the person chose, a width per
  column and which are folded, and lays the whole row out from it whenever a
  column comes, goes, folds or moves: the page takes what is left, or without it
  the web pages and the agents. Dragging a handle is still the library's and is
  read back as the person's choice. In a row without every column's least width
  the files fold away by themselves, as they did for a note's reading width, until
  there is room or the person opens them.
- **Dragging.** `ColumnDrag` follows the pointer with its own state, so the window
  is not drawn again during a drag. Web pages and frames leave the pointer to it.

## Consequences

- The dock is no longer a pane. Its columns' widths were kept in a record of their
  own and start from the defaults once after the update.
- An agent column's width is kept by its number, not by the set of columns open.
- A web page and a note can be read side by side.
- Two windows share the order: moving a column in one moves it in the other.

## Later

- An order of its own for a vault or a workspace, if one order proves too few.
- Columns above one another.
