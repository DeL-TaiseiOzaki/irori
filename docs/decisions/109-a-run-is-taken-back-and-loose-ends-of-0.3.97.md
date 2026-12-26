# 109 — A run can be taken back, a reply's page kept, and the loose ends of 0.3.97

Date: 2026-12-26. Status: owner request; implemented for 0.3.98. Extends
decisions 4 and 6 of
[ADR 105](105-pictures-and-pages-in-the-conversation.md); revises decisions 4
and 6 of [ADR 103](103-note-blocks.md) and decisions 4, 5 and 9 of
[ADR 107](107-settings-apply-and-adding-asks-less.md).

The owner confirmed on 2026-12-26: taking a run back asks no question; it also
takes back what another program changed meanwhile ("for now"); the copies are
kept thirty days with no setting; the sentence about session folders stays; and
buttons keep dimming while a note is saved.

## Context

After 0.3.97 the owner asked that the work of 0.3.96 and 0.3.97 be checked for
what it had left out. Readers who had taken no part compared what was asked,
what was recommended and what was reported with what shipped. They found one
recommended option that had been reported as built and was not (taking back
what a run changed), and behaviour that was seen during the work and then
neither fixed nor written down. This records what was decided for them. The
pages' part is [ADR 108](108-a-page-never-has-the-keyboard-unasked.md).

## Decisions

1. **What changed during a run can be taken back.** The row that ends a run
   offers **元に戻す** (Undo), without a question, and then **もう一度反映**
   (Apply again): both write files only, and each can be undone by the other.
   It takes back the files the row lists, which are those that changed while the
   run worked: irori cannot tell a file the run wrote from one another program
   wrote meanwhile. It does know a note saved in irori and a file another run
   named, and leaves those. A file is also left as it is, and the row says how
   many were, when it changed since the run, holds a draft not saved, is a link,
   a submodule or in a connected folder, or is one whose earlier state irori does
   not hold. Commits and Git's index are not touched, and a folder the run made
   stays. Nothing is taken back while a run works in the vault, and a run that
   starts waits for one being taken back.
2. **A file is removed only when the run made it.** A file that looks new to Git
   may have been there: moved out of a place Git ignores, ignored and added all
   the same, or one Git was told not to look at (`skip-worktree`,
   `assume-unchanged`). Taking a run back removes a new file only when it came
   to be after the run started (by the time it was made, or where the disk does
   not tell that, by the time of its content), no rule of Git ignores it, and it
   was not in the run's temporary folder before; or when its content goes back
   to another place, as after a rename. A file Git was told not to look at is
   listed by the run's own word and never taken back. Whether a file may run
   goes back with its content.
3. **What a run found is kept on this device for that, for thirty days.** Before
   a run, files up to 5 MiB each and 64 MiB together are copied to irori's data
   folder (`run-copies/<conversation>/<run>`); the newest 100 runs or 200 MiB of
   a conversation are kept, the oldest going first, and none past thirty days,
   since a copy holds what a file said before a run took it out. A copy a stop
   left half written goes at the next start. There is no offer without Git, past
   200 changed files, for a run of an earlier version, for one the conversation
   went back over, or in the list of run records.
4. **A page written inside a reply can be kept.** **保存** (Save) on such a page
   writes it as an `.html` file beside the note the message was about, else
   where the vault's new notes go, else in its knowledge folder, named by its
   title, and says where.
5. **A button that says where it opens asks no second time.** **ブラウザで開く**
   and its like open at once. A file's row or chip still asks, and a file a
   system would run is always warned of.
6. **A block's menu and box belong to the block they were opened on.** They
   follow it when lines above change, and a formula's or link's box whose place
   is gone says so and keeps what was typed.
7. **A dragged block goes inside a callout or toggle only from over its
   content**, and lands where the line is drawn, measured as it is drawn.
   `/` shows a row's Markdown mark where the block has one.
8. **Each block key is undone by itself**, folds are remembered until irori
   ends, Tab in a table's last cell adds a row, and a block just added is brought
   into sight.
9. **The search panel opens as it was left**: its words selected, its vault, its
   results and the chosen row, searched again quietly. A search of one vault
   opens on the vault on show; one of all vaults stays on all. It still searches
   on Enter, which also opens the chosen row: results arriving late would change
   what Enter does.
10. **Titles are kept in the search index**, and believed only while the file's
   size and time are the same. A name written with a space is found without it.
11. **A GitHub address is taken as people write it** (`github.com/o/r`, with
    `www.`, a trailing `/`, `github.com:o/r`), and a clone can be stopped, which
    removes only the folder it made.
12. **A folder on an SSH host that is a vault already shows as its card**, with
    **登録** (Register) in place of the fields.
13. **A vault's settings keep what was typed**: a layer folder typed and not
    moved yet is still there, with its button, when the sheet opens again until
    irori ends; the notes' fields follow a move made while the sheet is open.
    Every word of a routine's request is kept.
14. **The record of a run keeps its width.** The form beside the records goes
    below them when the view itself is under 760 px wide, whatever the window's
    width: beside it, a record had 133 px of a 1280 px window.
15. **A diagram follows the theme.** A Mermaid diagram in a reply or a note is
    drawn again when the theme changes.
16. **A routine's failed program step is closed from its card**, as a failed
    agent step is: [ADR 106](106-what-waits-failed-and-was-reviewed.md) settles it
    otherwise only when the same step succeeds later.

## Not done

- Buttons that dim while a note is saved, the title shown twice when the
  frontmatter and the first heading both give one, and blank lines written
  between the items of a nested list were seen and are left.
- A block is not dragged into a list item of one line, and a divider is not
  turned into another block without a key.
- What is typed in an open box is lost if the whole editor is built again under
  it.
- What people have in Notion and irori's notes still lack: text colour,
  columns, a page cover, and views of a set of pages as a table or a board.
- The only open file is not marked as a preview tab, the clone in the setup
  guide has no stop, and an empty start screen keeps its heading.
- Pictures a person attaches, pictures a tool shows and pages are not shown in
  a conversation on the phone, which gets a reply's words.
