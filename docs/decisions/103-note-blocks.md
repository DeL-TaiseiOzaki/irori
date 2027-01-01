# 103 — A note holds more than Markdown's plain blocks

Date: 2026-12-25. Status: owner request; implemented for 0.3.97. Extends
to the new blocks the promise that what nobody edited keeps its bytes (decision 2).

> Decisions 4 and 6, and what is not done, are revised by
> [ADR 109](109-a-run-is-taken-back-and-loose-ends-of-0.3.97.md).

## Context

The owner asked for what people write with in Notion: callouts, toggles,
formulas, highlight, emoji, a `/` menu, a menu on a block, and web pages inside a
note. A note's file must stay Markdown that GitHub and Obsidian read, and
opening a note must change none of its bytes.

## Decisions

1. **Each block is written as Markdown already writes it.** A callout is
   `> [!KIND]` (with `+` or `-` for folding), a toggle is `<details>` with
   `<summary>`, a formula is `$…$` or a `$$` block, a highlight is `==text==`, a
   web page is `![title](file.html)`. Nothing is added to the file that another
   tool would not understand.
2. **A block is written again only when it is edited.** Untouched blocks keep
   their bytes. Folding, drawing a formula or a page, and resizing write nothing.
3. **What irori cannot draw as a block stays as it was**, not a guess: a
   `<details>` holding raw HTML stays literal, and a `$$` that is indented or
   lacks blank lines around it stays text. A formula TeX cannot read shows its
   source in the error ink.
4. **One list at the caret** serves `/`, `:` and the page picker. `/` lists what
   a line can become or hold, with the Markdown that does the same beside it.
5. **The block handle is irori's own**: `+` opens the `/` list, the grip drags or
   opens Turn into, Duplicate, Move up, Move down and Delete. `Alt+↑/↓`,
   `Ctrl/⌘+D` and `Ctrl/⌘+/` do the same from the keyboard.
6. **Writing goes on below a block just added**, and words never take the place of
   a selected block; only deleting it does. A dragged block lands where the line
   is, never inside a table or code. One press in a table's cell puts the cursor
   in its words.
7. **A selected block wears one soft wash.** A web page, which a wash cannot lie
   over, wears a ring.
8. **A web page in a note is the page**, drawn by the frame replies use (no
   network, the vault's files only), with Open on the stage and Full window on
   hover and focus. A pasted or dropped `.html` file is kept in `_assets/` named
   by its bytes, as a picture is, and moves with its note. It is not edited from
   the note.

## Not done

- A `[!KIND]` marker's letters are not edited in the page; the kind menu or the
  source changes it.
- Only the page file itself is copied when one is pasted, not what it refers to.
