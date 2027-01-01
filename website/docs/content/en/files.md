---
title: File viewers
description: Read PDFs, Office documents, images, and code alongside your notes, in tabs and side-by-side columns.
---

## Supported formats

| Format                                                       | View                  |
| ------------------------------------------------------------ | --------------------- |
| PDF                                                          | Document viewer       |
| Word `.docx`                                                 | Document              |
| PowerPoint `.pptx`                                           | Slides                |
| Excel `.xlsx`, `.xlsm`, `.xls`, `.ods`                       | Spreadsheet           |
| CSV                                                          | Table or source       |
| HTML (`.html`, `.htm`, `.xhtml`)                             | Page or source        |
| Images                                                       | Image viewer          |
| Code and other text files                                    | Editor, highlighted   |
| Google Docs, Sheets, Slides (`.gdoc`, `.gsheet`, `.gslides`) | Their own application |
| MP4, M4V, WebM, MOV                                          | Video player in irori |
| Archives, audio, and other binary files                      | Their own application |

Office, PDF, image, and video viewers accept files up to 100 MiB. Rendering may differ from the original application. A spreadsheet shows its sheet tabs in a row along the bottom of the grid.

Code and other text files, such as `.py`, `Makefile`, or `.gitignore`, open in the editor highlighted for their language when they are UTF-8 text up to 2 MiB; otherwise they open in their own application. Google Docs, Sheets, and Slides files hold only the document's ID, so irori opens them in their application; see [Google Drive](drive.md).

## Open materials

Select a file in a vault's Contents to open it in the center. [Google Drive](drive.md) materials can open while their connection is available. The Knowledge and Contents lists follow the file on show: the folders above it open and its row is selected. To add, move, or copy files, see [organizing files and folders](notes.md).

With the keyboard, Tab stops once at each list. ↑ and ↓ move along its rows, and Home and End go to the first and the last. → opens a folder, then steps into it; ← closes it, or goes to the folder above. Enter opens the row, and Tab from a row reaches its actions button.

PDF and Office viewers are for reading. Edit those documents in their original applications. Markdown and other text materials can be edited in irori when their connection permits writing.

## Use materials in notes

Write [Knowledge notes](notes.md) as you read and leave relative links to the materials. Ask an [AI agent](agents.md) to summarize or organize specific source files.

The agent's access depends on its CLI settings and the connection's state. A disconnected folder cannot be read as though it were connected.

## Tabs and columns

Each file you open becomes a tab. **Open beside** in the page's bar splits the page into up to four columns, each with its own tabs, so you can read a PDF next to the note you are writing. A file opened from the lists, a link, or search goes to the column you are working in. Clicking another column saves the note and moves editing there; the other columns show each file as saved.

A file you press once in the tree, search or backlinks opens in a **Preview** tab, its name in italics, and the next one you press takes its place. To keep it, start editing it or double-click its row or tab. Ctrl/⌘+click opens a file in a tab that stays.

Each vault keeps its own columns and tabs while irori runs. Tabs follow a renamed or moved file and close with a deleted one.

## HTML pages

An `.html` file shows as a page. **Page** and **Source** at the top switch between viewing and editing it, beside **Reload**, **Full window** (Esc returns) and **Open in the browser**. When the file changes, the page changes with it and stays where you were reading.

A page drawn in a [note](notes.md) or in an [agent's reply](agents.md) can do the same things and no more.

- Its scripts run inside the page only. They cannot operate irori or change files.
- It loads files of the same vault, except hidden ones such as `.git`, and libraries and fonts whose addresses are written in the page. Those may come from cdnjs, jsDelivr, unpkg, esm.sh, Tailwind CSS and Google Fonts; irori fetches them and hands them to the page.
- It has no other network access. Parts that load outside data or send anything do not work; use **Open in the browser** when you need them.
- A web link opens in your browser, and a link to a file of the vault, another page too, opens it on the stage. A link to a heading of the same page scrolls there. An address made by a script is shown first and opens when you choose **Open**.
- A page's copy button works after you press in that page. It cannot read the clipboard. `localStorage` lasts while the page is shown and is gone when the page is drawn again. Forms that send and downloads do not work.
- A page that stops answering is stopped. **Show again** draws it anew.
