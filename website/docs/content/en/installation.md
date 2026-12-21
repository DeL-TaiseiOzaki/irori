---
title: Installation
description: Install irori on Windows or Mac and prepare the tools you need.
---

## Supported computers

| OS                   | Download          |
| -------------------- | ----------------- |
| Windows 11, x64      | `.exe` installer  |
| macOS, Apple silicon | `.dmg` disk image |

There are no Windows ARM or Intel Mac distributions. On Linux, [run from source](https://github.com/DeL-TaiseiOzaki/irori/blob/main/docs/DEVELOPMENT.md).

## Install on Windows

1. Get the Windows installer from the [download site](https://irori-ai.com/#download).
2. Open the `.exe` and follow the installation steps.
3. Open irori from the Start menu.

The current preview is unsigned. If SmartScreen appears, verify the download source and choose **More info → Run anyway**.

## Install on Mac

1. Get the Apple silicon build from the [download site](https://irori-ai.com/#download).
2. Open the `.dmg` and move irori to **Applications**.
3. Open irori from Applications.

If macOS blocks the first launch, choose **System Settings → Privacy & Security → Open Anyway**.

## Prepare Git and AI

irori uses [Git](https://git-scm.com/downloads) for history and sync with GitHub. Without it you can still create and open vaults and edit notes; install Git later and choose **Start Git** in the vault's **Changes** to begin a history. Getting a vault from GitHub, publishing one and saving your environment need Git. To publish vaults to GitHub or save your environment there, also install the [GitHub CLI](https://cli.github.com/) `gh`. Sign in with **Sign in to GitHub** under irori's **Settings → Account**, or with `gh auth login` in a terminal. AI agents support Claude Code, Codex, and the Antigravity CLI. Install and authenticate your chosen CLI first. You do not need an irori account or an irori-specific API key.

The installed app checks for updates shortly after startup and about once an hour. To check only when you choose, turn off **Settings → Updates → Check for updates automatically** on this device. **Check for updates** still works from the start screen and **Settings → Updates**. Choose **Update and restart** to install a new version.

## First launch

The setup guide opens in English on first launch. Choose **English** or **日本語** in **Language**. Next, choose whether to use **Git**. If you use Git, follow **Tools** to prepare it. Then add a **vault**. You can change the language later in **Settings → Language and theme**.

If you [saved your environment on GitHub](settings.md#section-7) from another computer, choose **Set up later** in the guide. On the start screen, select **Restore from GitHub** and sign in with `gh` if prompted. It brings back your vaults, workspaces and settings together.

Continue with the [quickstart](quickstart.md).
