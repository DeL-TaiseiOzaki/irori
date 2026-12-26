# 111 — The phone reads what a conversation made

Date: 2026-12-26. Status: owner request; implemented for 0.3.102. Continues
[ADR 110](110-the-phone-works-by-workspace.md).

## Context

An agent's work often ends in a file: a note, a deck, a web page. From the phone the
conversation could be followed to its end, but what it made could be read only at the computer.
The owner asked to read it on the phone.

## Decisions

1. **A conversation tells of its files.** They are what its runs made or changed and what its
   replies link to, the newest first. A phone opens these and no others: a path it sends that is
   not in that list is refused. Hidden files (a name or folder that starts with a dot) are never
   in it. Browsing a vault is a later step with its own operation.
2. **The computer sends a file with what it is shown with.** The phone reaches neither the vault
   nor the web, so a note brings its images, and a web page the files of its vault and the
   libraries it names, found as the desktop's preview finds them
   ([ADR 098](098-html-preview.md), [ADR 105](105-pictures-and-pages-in-the-conversation.md)).
   What a script asks for by an address it puts together is not found, and web fonts from Google
   are drawn with the phone's own.
3. **It is sent in pieces, sealed like every reply**, up to 24 MiB in all. The relay holds
   nothing.
4. **One page shows files in both clients**: `irori-ai.com/remote/view/`, built from the window's
   own viewers. The phone page holds it in a frame and the Android app in a web view. The other
   way, viewers written for React Native, would be a second set for every format.
5. **That page reaches no network, and a shown web page has no origin.** The scripts of a page an
   agent wrote run, since a deck or a chart is nothing without them, but in a sandboxed frame
   whose policy allows no connection. It cannot send what it holds or read the pairing key. A link
   is shown whole and opened by the person, so a page cannot carry words out in an address unseen.
6. **A page made for a wide window is drawn whole and small**, as a phone's browser does, with
   zoom. A deck turned with the arrow keys gets buttons for them.
7. **Reading only.** Nothing on the phone changes a file.

## Consequences

- A paired phone can read more than before: whole files that a conversation names. A reply that
  links to a file makes it readable, so an agent decides what is listed, within the vaults the
  phone already works in.
- The Android app loads this page from `irori-ai.com`, so that server sees the phone's address, as
  it does for the browser page. No file goes there.
- The website must be published before an app that uses the page.

## Not in this step

Videos; files over 24 MiB; saving or sharing a file on the phone; links between notes; reading a
vault's other notes, and searching them.
