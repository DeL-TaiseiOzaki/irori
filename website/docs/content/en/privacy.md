---
title: Privacy policy for the Android app
description: What irori's Android app handles, where it keeps it and where it sends it. The developer's relay passes on encrypted messages it cannot read.
---

## Summary

irori's Android app (the "app") is a remote for irori running on your own computer. This policy is effective from December 26, 2026.

- The app exchanges your information only with the computers you pair with it, through irori's relay, a server the developer of irori runs. What the app exchanges is encrypted so that the relay, and the developer, cannot read it.
- There is no account. There are no ads, no usage analytics by the developer and no crash reports sent.
- To show a file a conversation made, the app loads a page from irori-ai.com. The file itself is not sent there.
- Google's ML Kit, which reads the QR code, sends Google the diagnostic information described below.
- The remote control page at irori-ai.com/remote/ connects through the same relay in the same way.

## What the app handles

| Information | Where it is kept | Where it is sent |
| --- | --- | --- |
| The name, place on irori's relay and pairing key of each computer you pair | Only in this phone's encrypted storage | Nowhere |
| The name you give this phone when pairing | The computer you pair with | That computer |
| The instructions you send, your answers to permission requests and questions, and stops | Not kept | That computer |
| Conversations, runs, vault names and the rest of what the app shows | Only in the app's memory, while shown | Received from the computer only |

The pairing keys are kept in storage protected by the Android Keystore and are left out of Android backups and device-to-device transfers.

## Connections

The app and your computer each connect to irori's relay (`relay.irori-ai.com`), which passes messages between them. What the app exchanges with a computer is encrypted with the key that the phone and that computer agreed on when you paired them. The relay cannot read it or change it, and no one else, the developer included, can read it.

To carry a connection, the relay sees the IP addresses of the phone and the computer, when they connect, and the size and timing of what passes. It does not keep them. To let only your paired phones reach your computer, it keeps a random identifier for each computer and, for each phone, a one-way hash of a random token. These name no person, and the developer cannot tell from them whose computer or phone they are.

The developer runs the relay on Cloudflare, which processes this traffic for it; [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/) covers what Cloudflare does as a provider.

When you open a file that a conversation made, the app loads the page that shows files from `irori-ai.com` and shows the file in it. The file goes from your computer to the app and is not sent to `irori-ai.com`. The website is published with GitHub Pages, so GitHub receives the phone's IP address when the page is loaded; [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) covers what GitHub does with it.

## Camera

The app uses the camera only when you choose to scan a QR code, to read the pairing code your computer shows. The image is processed on the phone and is neither kept nor sent. You can also pair without the camera by pasting the link.

The QR code is read by Google's ML Kit, which processes the image on the phone. According to Google, ML Kit sends Google information about the device, the app and its own operation (device model and OS version, the app's package name and version, processing times, errors and the like) for diagnostics and usage analytics. See Google's [ML Kit data disclosure](https://developers.google.com/ml-kit/android-data-disclosure).

## Keeping and deleting

What the app keeps is deleted when you remove that computer in the app or uninstall the app. When you unpair the phone in irori on the computer, its key no longer works, and the relay drops that phone's hash.

What stays on the computer (the phone's name, when it was paired and last connected, and the conversations) is managed by irori on that computer. The relay's identifiers and hashes cannot be tied to you, so the developer cannot find or delete information about you there.

## Audience

The app is a tool for people who use irori on their own computer. It is not directed at children.

## Changes and contact

When this policy changes, this page is updated along with its effective date.

For questions, use the contact email address on the app's Google Play page or [GitHub Issues](https://github.com/DeL-TaiseiOzaki/irori/issues).
