---
title: Quickstart
description: Open a vault, write your first note, and ask AI to take the next step.
---

## Prepare

[Install irori](installation.md). To use history and sync with GitHub, also install [Git](https://git-scm.com/downloads); writing notes does not need it. If you want to use AI, install your preferred CLI, in a terminal or from irori's settings ([CLIs on this device](settings.md#section-4)), and sign in to it, in a terminal or with **Sign in** in the same place, before using it in irori.

Try a copy of your notes or an empty folder first to get familiar with the interface and saving.

## Set up a vault and write

1. On first launch the setup guide opens. Choose a language, then whether to use Git; if unsure, choose **Start without Git**.
2. **Create new** fills in a name and a place (`~/irori`); press **Create and start**. To use notes you already have, choose **Open a folder** and select the folder. With Git, **Clone from GitHub** is offered too.
3. The vault opens as a workspace. Open a Markdown file in **Knowledge** on the left, or add a note to start a new one.
4. Write a heading and some text. Changes save automatically.

If you closed the guide with **Set up later**, add a vault from the screen that follows, for example with **Open a KB folder**.

To work with several vaults, choose **+**, then **Create workspace** on the home, and select them. See [vaults and workspaces](workspaces.md).

![A note beside the AI panel](screens/note.webp)

## Ask AI to continue

Keep the note open and choose **Agents** in the lane header to open the agent panel beside the note. While the vault agent is off, as it is at first, this panel is the irori agent, which works across the workspace. If it is not set up yet, choose **Set up the irori agent** first. Choose a CLI at the top of the panel; the menu under the instruction box changes the model. For example, send “Summarize this note and add the next things to investigate.”

Permission requests and questions appear in the panel. Review the note and its [changes](git.md) after the agent finishes. For work across knowledge bases, use [irori mode](irori-mode.md).

> To work with the vault agent inside each vault instead, turn it on in **Settings → Agents → vault agent**. The control at the top left of each column switches between **vault agent** and **irori agent**. A new conversation starts in standard access. Agents can change files; check the access in the menu under the instruction box before running one. See [access modes](agents.md#section-3).
