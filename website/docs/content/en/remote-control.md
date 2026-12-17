---
title: Remote control (phone)
description: From a paired phone or tablet browser, follow this computer's vault agent conversations, send instructions, answer and stop runs.
---

## What it does

From a phone or tablet browser, you can work with the vault agent conversations running on this computer:

- See the permission requests and questions waiting for you, the conversations under way and this computer's vaults
- Follow a conversation as it happens
- Answer permission requests and questions, and stop a run
- Send the next instruction (during a run it waits in the queue, as in the window)
- Start a new conversation with a CLI available on this computer

irori on the computer does the work; the phone is a window onto it. It does not work while the computer sleeps or irori is closed, and it sends no notifications.

## Get started

1. Open **Settings → Agents → Remote control**.
2. Choose the **Address to listen on**: a **Local network** address to use it on the same Wi-Fi, or a **Tailscale** address to use it while away too. irori never listens on every network at once. The port can usually stay at 47213.
3. Turn on **Use remote control**. The address it listens at is shown.
4. Press **Pair** and scan the QR code with the phone's camera. On the page that opens, check the device's name and press **Pair**. The code works for five minutes and one device. Without a camera, open the link under **Open without a camera** in that device's browser. Do not share this link.
5. Add the page to the home screen to open it like an app.

Paired devices are listed with when they paired, when they were last seen and whether they are connected now. **Remove** ends a device's access at once. Turning remote control off stops listening and disconnects every device.

## What it covers

- The vault agent conversations of this computer's vaults. For now, use a vault on an SSH host and the irori agent from the computer.
- Files, Git, the terminal, Schema and settings cannot be changed from the phone.
- A conversation started from the phone runs in the **standard** access with the vault's configured model, and its permission requests reach the phone. An existing conversation keeps its own access, model and thinking level.

## Use it safely

Everything exchanged is encrypted with a key each device receives when it pairs. Other devices on the network cannot read it or send forged operations. An operation sent again runs only once, and requests from other websites are refused. Up to ten devices can be paired.

The page itself, however, arrives over plain HTTP. On a network where someone can alter traffic, the page could be altered. Use a network you trust, such as home or work, or Tailscale, and not public Wi-Fi.

The key is stored in the phone's browser. Anyone using the unlocked phone can control this computer until the device is removed. Remove a phone you lose or give away in the settings.
