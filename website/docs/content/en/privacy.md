---
title: Privacy policy for the Android app
description: What irori's Android app handles, where it keeps it and where it sends it. The developer receives none of it.
---

## Summary

irori's Android app (the "app") is a remote for irori running on your own computer. This policy is effective from December 18, 2026.

- The developer of irori runs no server for the app and receives none of the information the app handles.
- There is no account. There are no ads, no usage analytics by the developer and no crash reports sent.
- The app talks only to the computers you pair with it. Google's ML Kit, which reads the QR code, sends Google the diagnostic information described below.

## What the app handles

| Information | Where it is kept | Where it is sent |
| --- | --- | --- |
| The name, address (IP address or host name, and port) and pairing key of each computer you pair | Only in this phone's encrypted storage | Nowhere |
| The name you give this phone when pairing | The computer you pair with | That computer |
| The instructions you send, your answers to permission requests and questions, and stops | Not kept | That computer |
| Conversations, runs, vault names and the rest of what the app shows | Only in the app's memory, while shown | Received from the computer only |

The pairing keys are kept in storage protected by the Android Keystore and are left out of Android backups and device-to-device transfers.

## Connections

The app connects directly to the computers you paired, over your own network (Tailscale or the same network). What it exchanges with a computer is encrypted with the key that the phone and that computer agreed on when you paired them. No one else, the developer included, can read it.

As with any connection, the address it goes to and when and how much it sends can be seen along the network path. If you use Tailscale, Tailscale's own privacy policy applies to its service. The app does not contain Tailscale; the Tailscale app runs separately.

## Camera

The app uses the camera only when you choose to scan a QR code, to read the pairing code your computer shows. The image is processed on the phone and is neither kept nor sent. You can also pair without the camera by pasting the link.

The QR code is read by Google's ML Kit, which processes the image on the phone. According to Google, ML Kit sends Google information about the device, the app and its own operation (device model and OS version, the app's package name and version, processing times, errors and the like) for diagnostics and usage analytics. See Google's [ML Kit data disclosure](https://developers.google.com/ml-kit/android-data-disclosure).

## Keeping and deleting

What the app keeps is deleted when you remove that computer in the app or uninstall the app. When you unpair the phone in irori on the computer, its key no longer works.

What stays on the computer (the phone's name, when it was paired and last connected, and the conversations) is managed by irori on that computer. The developer holds no information about you, so there is nothing to delete on the developer's side.

## Audience

The app is a tool for people who use irori on their own computer. It is not directed at children.

## Changes and contact

When this policy changes, this page is updated along with its effective date.

For questions, use the contact email address on the app's Google Play page or [GitHub Issues](https://github.com/DeL-TaiseiOzaki/irori/issues).
