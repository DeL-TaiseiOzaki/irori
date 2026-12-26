---
title: Remote control (phone)
description: From the irori app or a paired phone or tablet browser, follow the conversations of this computer's irori agent and vault agents, send instructions, answer and stop runs, from any network.
---

## What it does

From the irori app for Android or a phone or tablet browser, you can work with the irori agent and vault agent conversations on this computer, on any network:

- See the permission requests and questions waiting for you, the conversations under way, and this computer's workspaces with their irori agent and vaults
- Follow a conversation as it happens
- Open and read the notes, slides, web pages and other files a conversation made
- Answer permission requests and questions, and stop a run
- Send the next instruction (during a run it waits in the queue and goes when the run ends; where the queue is paused it shows **Waiting for the computer** and goes when you resume it there)
- Start a new conversation with a CLI available on this computer

irori on the computer does the work; the phone is a window onto it. It does not work while the computer sleeps or irori is closed, and it sends no notifications.

## Get started

1. Open **Settings → Agents → Remote control**.
2. Turn on **Use remote control**. This computer connects to irori's relay, and **Connected via relay.irori-ai.com** appears.
3. Press **Pair** and scan the QR code with the irori app or the phone's camera. In the app, or on the page that opens (`irori-ai.com/remote/`), check the device's name and press **Pair**. The code works for five minutes and one device. Without a camera, open the link under **Open without a camera** in that device's browser, or paste it into the app. Do not share this link.
4. In a browser, add the page to the home screen to open it like an app.

The phone and this computer do not need to be on the same network; there is nothing to set up for the network. Paired devices are listed with when they paired, when they were last seen and whether they are connected now. **Remove** ends a device's access at once. Turning remote control off disconnects this computer from the relay and every device with it.

If you used remote control in irori 0.3.69 or earlier, it starts off after the update: turn it on and pair your devices again.

## Read what was made

**Files** at the top right of a conversation lists the files it made or changed, and those its replies link to. The files a run made also appear where the run ends. Press one to open it.

- Notes, web pages (HTML), PDF, Word, PowerPoint, Excel, CSV, images and text open on the phone. Others, such as videos, say **Opens on the computer**.
- A note comes with its images, and a web page with the images, styles and scripts of its vault and the libraries it loads. The scripts of a web page run, but cannot reach the internet.
- HTML slides turned with the arrow keys get **Back** and **Next** buttons.
- Pressing a link in a file shows where it goes; press **Open** to go there.
- Files are for reading, not editing. Open a file larger than 24 MB, its images and the like included, on the computer.

This needs irori 0.3.102 or later, and in the Android app version 0.3.3 or later.

## What it covers

- Each workspace's irori agent, and the vault agents of its vaults. Set the irori agent up on the computer first.
- A vault on an SSH host works too. The computer connects to the host when you open the vault; if the host asks for a password or a code, connect to it on the computer first.
- The irori agent runs as it does on the computer: in **full access**, without asking for permission, and it can hand work to every vault of its workspace.
- Files, Git, the terminal, Schema and settings cannot be changed from the phone. The files it can read are those a conversation made or changed, and those a reply links to or shows.
- A vault agent conversation started from the phone runs in the **standard** access with the vault's configured model, and its permission requests reach the phone. An existing conversation keeps its own access, model and thinking level.

## Use it safely

Everything exchanged is encrypted with a key each device receives when it pairs. irori's relay, which passes messages between the phone and this computer, cannot read them or send forged operations, and neither can anyone else on the network. An operation sent again runs only once, and connections from other websites are refused. Up to ten devices can be paired.

The relay sees when the phone and this computer connect and how much passes between them, not what. The page comes over HTTPS from `irori-ai.com` and connects only to the relay. What the relay keeps is in the [privacy policy](privacy.md).

The key is stored in the app or the phone's browser. Anyone using the unlocked phone can control this computer, and start full-access work with the irori agent, until the device is removed. Remove a phone you lose or give away in the settings.
