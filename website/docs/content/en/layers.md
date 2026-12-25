---
title: The three layers
description: Keep AI instructions, accumulated knowledge, and source materials distinct.
---

## Schema, Knowledge, and Contents

| Layer     | Role                           | Examples                                                                             |
| --------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| Schema    | Instructions for AI (optional) | `AGENTS.md`, skills, rules, hooks                                                    |
| Knowledge | Notes you write and maintain   | Markdown, CSV tables                                                                 |
| Contents  | Materials your notes draw on   | PDFs, Office files, folders on this computer or from a sync app, GitHub repositories |

Read source materials and write your understanding in Knowledge. Schema appears only when the vault agent is on in **Settings → Agents → vault agent**.

## How folders relate

The layers describe roles and presentation. They do not require every vault to have the same folder names. You can open existing notes without moving them.

Top-level hidden files and folders, and files such as `AGENTS.md`, belong to Schema. Contents locations follow the vault's declarations. Other knowledge files appear in Knowledge.

Under **Layers** in the vault's settings, each of Knowledge and Contents has a name shown on screen (**Shown as**) and a **Folder**. With **The vault's root** for Knowledge, notes sit at the top of the repository beside `AGENTS.md`.

## Choosing a vault's layers

Not every vault is a knowledge base with materials. Under **Layers** in the vault's settings, **The layers this vault has** turns Knowledge and Contents on or off. Every vault has Schema, and Knowledge, Contents or both.

| Layers                        | Called    | For example                                   |
| ----------------------------- | --------- | --------------------------------------------- |
| Schema + Knowledge + Contents | Vault     | A knowledge base with its materials (default) |
| Schema + Knowledge            | Corpus    | Notes or ideas alone                          |
| Schema + Contents             | Container | A workspace for code or other work, no notes  |

Settings and the home show the name its layers give it; "vault" still means any of the three. Its icon is an octagon with three dots below, Schema, Knowledge and Contents from left to right, filled for the layers it has.

A layer you leave out is not shown, takes no new notes or connections, and is not described to the vault's agent. No file moves, and turning the layer on again brings it back as it was. Disconnect a vault's folders and repositories before leaving Contents out.

A vault's own files are those outside Schema and its contents folder. They appear in Knowledge when the vault has that layer, and in Contents otherwise, so a repository of code becomes a Container as it is: its files open, save, are created, renamed, moved and deleted in Contents, and stay in the vault's Git history. Folders and repositories from elsewhere are still connected in the contents folder; as in a Vault, they head Contents, and the vault's own files follow below them.

A vault with both layers can also keep code beside its notes: turn on **The vault's own files too** on the Contents row. Knowledge is then its folder alone, which must have a name rather than being the vault's root.

An agent makes the same choices with `irori set <vault> --layers schema,contents` and `--own contents`.

## Renaming a layer's folder

Under **Layers** in vault settings, type a new name in **Folder** and choose **Rename**. Check the old and new names and choose **Rename** again. irori moves the folder and updates what points into it: links in the vault's notes, comments, drafts and connected folders. If links in some files could not be updated, irori says how many. The names are kept in the vault's `.irori/scope.json`, so everyone who opens the vault sees the same ones, and a change pulled from another computer applies at once.

See [irori-template](https://github.com/DeL-TaiseiOzaki/irori-template) for a recommended structure. Creating a new vault does not automatically copy the entire template.

## What agents use

The optional vault agent works with that vault's Schema and notes. It can also use connected Contents within its access to the folder. The work folder, where agents keep scratch files and results, shows in Contents as `work`; see [AI agents](agents.md).

Give cross-vault work to the [irori agent](irori-mode.md). See [Schema settings](schema.md) for configuration, and [synced folders](sync-folders.md) and [GitHub repositories in Contents](git.md#section-8) for connecting materials.
