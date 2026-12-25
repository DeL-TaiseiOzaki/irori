# 104 — A page has an icon, and a glance does not leave a tab

Date: 2026-12-25
Status: Accepted

## Context

A note was named by its file alone, its head took a third of the screen before
the first line, every press in the tree left a tab behind, a link to another
page had to be typed as a path, and a change from outside stopped the writer
with a choice even when it touched other lines.

## Decision

1. **A page's icon is one emoji in `icon:`.** It is drawn above the title and
   wherever the page is named: tree, tabs, trail, search, backlinks, the page
   list and links in a note. Other words in the key stay the person's own. The
   host reads only the head of a note for it, kept by size and time.
2. **The head is part of the page.** Rows without lines, what is only offered
   shows on hover or focus, and 44 px stand between the head and the text.
   A file that is not a note takes an icon by its kind.
3. **A long page has an outline** at its right edge, where it covers no text.
4. **A single press opens in the column's preview tab**, the next press takes
   its place. Writing in it, pressing its row or tab twice, ⌘/Ctrl or the middle
   button keeps it. This revises [052](052-stage-columns.md) D1.
5. **Links between pages stay relative Markdown links** ([015](015-page-properties.md)
   D3). `[[` and the toolbar's link box pick a page by title or file name and
   write one with its title as text; their last row is a page to be, named by the
   words typed. A link to nothing is drawn as such and offers to make the note. A
   wiki link already in a file opens and offers the same.
6. **Changes that do not touch are joined.** When the file changes while words
   are unsaved and the two changed different lines, both are kept and saved
   without a word; undo takes back only one's own. The conflict bar shows for
   the same lines, or when it cannot be told that both would be kept.

## Consequences

- Frontmatter gains no other key; a note not edited keeps its bytes.
- A listing costs one `stat` a note, and one short read of a note new or changed.
- A join is by lines: two writers in one paragraph are still asked.
