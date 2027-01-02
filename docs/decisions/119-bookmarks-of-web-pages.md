# 119 — Bookmarks of the web pages

Date: 2027-01-02. Status: owner request; built for 0.5.4. Adds to
[ADR 100](100-web-pages-beside-the-agents.md).

## Context

The owner asked for something like bookmarks in the web pages, to go to Slack and other
chosen sites at once. Until now a site was reached by typing its address, or by finding its
tab among those open.

Slack is the case to get right. It takes seconds to load, every workspace is on one origin
(`app.slack.com`), and its address changes with each channel.

## Decisions

1. **A star beside the address bookmarks the page on show.** It asks for a name, with the
   page's title to start from, since a title such as "general (Channel) - lab - Slack" is too
   long for a line. The star is filled on a bookmarked page and then edits or deletes its
   bookmark.
2. **The bookmarks are one line under the address,** there once there is one. Those without
   room are in a menu at the line's end. A right click edits, moves or deletes one.
3. **A bookmark brings back its page rather than loading it again.** A page remembers the
   bookmark it was opened from, or that was made of it. Pressing the bookmark shows, in this
   order: the page on show if it is at the address; a page at the address; the bookmark's own
   page, wherever on its site it was left; a new page. Pressed while its own page is on show
   elsewhere, it loads the address there. What else the person has open is replaced only when
   no further page may open (20).
4. **An address typed by hand ends that tie,** and so does leaving the site, for a page that
   is not on show. Neither closes or changes a page.
5. **Bookmarks are kept on the device,** at most 100, beside the open pages' addresses and for
   the same reason: an address can hold what is private. They are not in the environment saved
   to GitHub. Signing out of every site leaves them.

## Consequences

- A bookmark of one channel shows the channel the page was left on first, and the bookmarked
  one when pressed again. The other order would load Slack each time.
- Two bookmarks on one site have a page each.
- A new device starts without bookmarks.

## Later

- The sites' own icons in the line. They would have to be fetched and decoded by the host.
- Dragging a bookmark to its place, and bookmarks in the environment, if asked for.
