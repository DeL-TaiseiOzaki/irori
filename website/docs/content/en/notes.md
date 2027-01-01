---
title: Editing notes
description: Create and write Markdown notes, add images, keep working with automatic saving, and organize files and folders.
---

## Open or create a note

Select a Markdown file in a vault's **Knowledge** section. Choose **+ → New note** or **New note** from a folder's menu, then choose its name and destination folder. Notes use the `.md` extension.

To create an empty file, choose **New file** from the **+** menu in the tree or **New** on the vault home. Enter the exact name, such as `main.py`, `Makefile` or `.env`. A text file opens in the editor.

**Ctrl+N** (**⌘N** on Mac) opens the file dialog beside the file you are editing. From home, it starts in the Knowledge folder, or at the vault root if the vault has no Knowledge layer. Enter a folder relative to the vault in **Destination folder**. Leave it empty for the vault root. Dotfiles such as `.env` at the root belong to Schema. If a name is taken, choose another name.

Open root files such as `.env` or `.gitignore` in the regular tree even with vault agents off. When you switch Schema to its file tree, they appear there. If they are missing, check **Settings → File lists → Show hidden files**.

When the vault declares page types in `.property/property.json`, **Create note** also asks for the **Type**. The new note starts with that type, its title and the properties the type requires, left empty and marked as required; where the vault records the last change, it names you. Choose **No type** for a plain note. See [properties](properties.md).

## Write in the editor

The visual editor shows the note as it reads while you write. Switch to Markdown source mode to edit the syntax directly.

Type `/` on an empty line for a list of blocks. Type a name or a mark to narrow it, choose with ↑ and ↓, and press Enter. The list also adds a link to a page, an emoji, or today's date.

| Block                              | Markdown                         |
| ---------------------------------- | -------------------------------- |
| Headings                           | `#` to `######`                  |
| Bulleted, numbered and to-do lists | `-`, `1.`, `- [ ]`               |
| Toggle                             | `<details>`                      |
| Callout                            | `> [!NOTE]`                      |
| Quote, divider                     | `>`, `---`                       |
| Code, diagram                      | ` ``` `, ` ```mermaid `          |
| Equation                           | `$$`, or `$…$` inside a sentence |
| Table                              | `\| Column \| Column \|`         |

Write an image or an HTML page on a line of its own:

```markdown
![Photo](_assets/photo.png)

![Chart](chart.html)
```

- **+** to the left of a block adds one below it. Drag the grip beside it to move the block, or press it for **Turn into**, **Duplicate**, **Move up**, **Move down** and **Delete**. Ctrl/⌘+/ opens the same menu.
- Press a callout's icon to make it a **Note**, **Tip**, **Important**, **Warning** or **Caution**. One written `> [!NOTE]-` starts folded.
- Press an equation to edit its TeX. Enter or Esc closes it.
- Select words and choose **Highlight** (Ctrl/⌘+Shift+H) to mark them as `==words==`. Type `:` and two or more letters to pick an emoji.
- A `mermaid` code block shows its diagram. **Edit** shows the code, and **Diagram only** hides it again.
- Point at an HTML page in a note for **Open on the stage** and **Full window**. See what a page can do under [HTML pages](files.md#section-5).
- Footnotes (`[^name]`) and wiki links (`[[page|label]]`) show as a reader sees them. Typing `]]` or `]` turns what you typed into a wiki link or footnote mark. Typing `!` right before a wiki link embeds it (`![[page]]`). Double-click one to edit its text; Backspace removes it whole.
- An edit rewrites only the block you edited. The other blocks and the end of the file stay exactly as written, marks included. Other HTML, and Markdown the editor cannot write back, show their source when you click them.

A note with three or more headings has short lines at its right edge. Point at them to open the **Outline**, and press a heading to go to it. They are hidden when there is little room.

Returning to a note in the same window restores your selection and scroll position. The visual editor and source view remember their positions separately. Opening a search result takes you to the match. The cursor is back in the text, so you can go on typing. To leave the text with the keyboard, press Esc, then Tab.

Choose **More → Changes since opening** at the top of the note to compare its current text with the version you opened. The comparison stays available after autosave. Select the line number above a change to jump there in source view. For Markdown, choose **More → Return to rendered note** to continue in the visual editor.

## Saving and images

Changes save automatically. An image or HTML file pasted or dropped into a note is saved in `_assets/` in the note's folder and linked from its text with a relative path. Other files an HTML file loads do not come with it. An Obsidian-style embed `![[shot.png]]` shows an image beside the note or in its `_assets/`, and `![[shot.png|300]]` sets its width. Click an image to see it whole; Esc or another click closes it. Keep notes and images together when moving them to another computer.

When another tool or an agent changes the note you have open, the change goes into the text where it belongs. You keep writing at the same place, and undo takes back only your own edits. Edits you have not saved yet stay too when the change is on other lines. When both changed the same place, irori shows the outside change and your edit apart. **Use the disk version** keeps your edit as a draft until you choose **Restore draft** or discard it.

When the note you are writing in is moved outside irori within its vault, you go on writing at its new place. If it was deleted, or irori cannot tell where it went, choose **Save it where it was** or **Discard the edit and close**.

A file protected against writing outside irori opens read-only. To edit it, allow writing to the file first.

## Organize files and folders

The Knowledge and Contents lists work like Finder or Explorer. Right-click a file or folder, or use its **⋯** button:

| Items                                                      | What they do                                                                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **New note**, **New file**, **New folder**, **Add files…** | Add to that folder                                                                                                     |
| **Rename**, **Move**, **Delete**                           | Change the file or folder                                                                                              |
| **Cut**, **Copy**, **Paste**                               | Move or copy it within irori                                                                                           |
| **Copy path**, **Copy relative path**                      | Copy its full path on this computer, or its path from the note you have open (from the vault's root when none is open) |
| **Show in Finder** (**Show in Explorer** on Windows)       | Open its place in the file manager                                                                                     |

Read-only rows show only the items that apply to them.

A folder with more than 4,000 items lists the first 4,000 and says how many more it holds. Special files such as named pipes, and files whose names contain `\`, are marked **Unavailable** and do not open.

Select a row and press F2 to rename it in place; on a Mac, press Return, as in Finder (F2 there changes the screen brightness unless you hold fn), and Space opens the row. A note's name shows without `.md`, and in a file's name only the part before the extension is selected. Enter renames; Esc keeps the name. The Delete key (⌘+Delete on a Mac) deletes the row after asking.

Drag a row onto a folder to move it. Drop files or folders from Finder or Explorer to copy them in. Ctrl/⌘+C, X, and V on a row copy, cut, and paste, also between Knowledge and Contents or into a [vault opened beside](workspaces.md). Files copied in Finder or Explorer paste in as well. A name already taken keeps both (`table 2.csv`); nothing is replaced.

Renaming or moving in Knowledge updates the [links](links.md) to the file or folder. A deleted note goes to deleted notes; bring it back with **Restore deleted notes** in the vault's menu. Other files and folders go to the system trash.

While the vault's agent runs, you can still add notes, folders, and files, restore deleted notes, edit the Schema, change the vault's name, look, and shown names, and open the ontology and materials. Moving, renaming, and deleting, changing a layer's folder, and updating the indexes would move files the agent uses, so they wait until the run ends.

## Take the next step

Use [links](links.md) to connect related notes and [properties](properties.md) to add a type or status. Leave [comments](comments.md) about passages that need work and ask [AI](agents.md) to continue.

To record a change, review the diff in [Git](git.md) and commit it. Automatic saving and Git commits are separate actions.
