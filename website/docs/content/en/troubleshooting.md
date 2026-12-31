---
title: Troubleshooting
description: What to check when startup, AI, saving, or connections do not work.
---

## The app will not start

Check that you have the Windows 11 x64 or Apple silicon Mac build. The preview is unsigned; see [installation](installation.md) for the first-launch steps.

If it was already installed, record the error and the app version (**Settings → Updates**). Report the situation below before deleting application data to try again.

## AI is unavailable

Check that the chosen CLI starts from a terminal and is authenticated. The CLIs irori found, with their versions, are under **CLIs on this device** in **Settings → Agents → Shared**; one that is not found can be installed there with **Install**. irori uses that CLI and its sign-in; installing the app does not install the CLI or sign in to it for you. A CLI that is installed and reads **Not signed in** there can be signed in with **Sign in**. If **Install** or **Update** fails, the program's own message is under **Details** below the row, and the command in the button's hint shows the same in a terminal. If **Sign in** fails, run the command under **Details** in a terminal, where the CLI says why. If your browser shows a code to paste, press **Stop** and run the command in the button's hint in a terminal.

Answer any permission request or question waiting in the panel. Use **Resume sending** if the queue is paused. See [AI agents](agents.md) for model and access settings, and [conversations](conversations.md) for resume conditions.

## Saving or folder connections fail

A save conflict appears when another app or agent changed the place you were writing in. Compare the incoming text with your draft and preserve needed text before resolving it.

For a connected folder, check its state and that the original folder still exists, then use **Reconnect** or **Choose folder again**. **Waiting for the folder** means the folder is not there yet; the connection follows by itself once it appears, for example when the sync app has started. Check syncing in the service's own app. See [synced folders](sync-folders.md).

An item marked **Unregistered** in Contents belongs to no connection. Register it as a connection or remove it from the vault's **Connect** ([unregistered items](sync-folders.md#section-5)). While an agent runs in that vault, unregistered items cannot be removed nor connected folders disconnected, and the connection sheet says so. Connecting again still works.

## Report a problem

Include the following in [GitHub Issues](https://github.com/DeL-TaiseiOzaki/irori/issues):

- irori version and operating system
- Actions taken and expected result
- The message actually displayed
- Whether it can be reproduced

Leave out note contents, credentials, and OAuth URLs. Each version's [release notes](https://github.com/DeL-TaiseiOzaki/irori/tree/main/docs/releases) record what was verified for it.
