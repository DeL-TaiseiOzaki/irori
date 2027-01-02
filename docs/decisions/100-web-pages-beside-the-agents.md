# 100 — Web pages open beside the agents and are handed to them

Date: 2026-12-24. Status: owner request; first step implemented for 0.3.93.
Beside [ADR 016](016-routines.md) D5, which leaves Slack and similar tools to
each CLI's own MCP sign-in: that stays, and this adds what a person sees.

> irori mode is a column of sessions, one dialogue and a right frame since
> [ADR 113](113-the-home-irori-mode-and-a-vaults-screen.md) ("irori mode as built"):
> the web pages open in that frame, in turn with the files.

## Context

The owner asked to show other applications, such as Slack and Chrome, inside
irori and to pass what they show to the irori agent and to vault, container and
corpus agents. Another application's window cannot be drawn inside irori on
macOS, Windows and Linux alike, but most of these tools are web pages. irori had
no way to show one: its window refuses the network, and the HTML preview
([098](098-html-preview.md)) draws a vault's own files without it.

The owner agreed to go in three steps: pages with a button that hands them over;
then an `irori` form with which an agent reads a page the person allowed; then
clicking and typing in a page, if it proves needed. This is the first.

## Decisions

1. **Pages belong to the window.** **Web pages** in the rail shows them on the
   vault's stage, or in irori mode as its **Web** view. The same pages show in
   both, and stay loaded while a note, another vault or irori mode is on show.
   They have tabs, at most 20, and an address field that searches with Google
   when what is typed is not an address. Since 0.3.95 they are a column of the
   vault's screen, beside the page rather than on its stage
   ([102](102-columns-in-any-order.md)). Since 0.5.4 a page can be bookmarked
   ([119](119-bookmarks-of-web-pages.md)).
2. **The person hands a page over.** The button names the agent of the first
   column beside the page. It takes the selected text, the page's text, a
   screenshot or the address. The first three become files attached to the next
   instruction ([032](032-chat-attachments-dictation-questions.md)), so every
   CLI and a vault on an SSH host take them; the address goes into the box.
   Nothing is sent until the person sends it, and an agent has no way to read a
   page that was not handed over. Since 0.3.94 it can also read a page the person
   allowed ([101](101-an-agent-reads-a-page-the-person-allowed.md)).
3. **A page's words are marked as the page's.** The file says where and when it
   was read and that what follows is material, not instructions
   (`prompts/web-page.ts`). A page can still try to steer an agent; the agent's
   own permissions remain the boundary.
4. **A page is contained.** It is a sandboxed guest in a session of its own,
   without a preload, Node or irori's bridge. The host makes each guest so
   whatever the element asked for, and refuses any other. Pages go only to
   `http(s)`; a camera, microphone, location, notification or another
   application's link is refused. irori reads a page from a script world its
   scripts cannot reach.
5. **Sign-ins stay on the device, apart from the browser's.** The session keeps
   cookies as a browser does. This is the site's own session: irori does not
   read, copy or hand out its tokens, so ADR 016 D5 holds. **Sign out of every
   site** removes them. The open pages' addresses are kept in the device record
   and not in the environment saved to GitHub.
6. **A sign-in window opens apart,** at most three at once, titled with the
   site it is on because it has no address field. Any other new window becomes
   a tab.
7. **Keys act on the page.** Reload, close, new page, address, back, forward and
   zoom are taken from a focused page before the menu: a reload meant for Slack
   would otherwise reload irori and stop its agents.
8. **Sites are told of Chromium.** The user agent leaves out irori's and
   Electron's names. It does not claim to be Google Chrome.

## How it works

- `<webview>`, not `WebContentsView`: a view lies over the whole window, so
  irori's menus and dialogs would open under the page. A `<webview>` is part of
  the document. It loads again whenever it is moved, so `WebPagesLayer` holds
  the pages once, outside the application's tree, and CSS anchor positioning
  lays them over the space `WebPane` leaves.
- `src/host/web-pages.ts` contains, follows and reads the pages;
  `src/domain/web-pages.ts` holds the rules both sides share.

## Consequences

- A page's text is what is loaded. Slack loads messages as one scrolls, so a
  whole thread or a search is better read by the agent through Slack's MCP
  server: hand over the thread's address.
- A page drawn on a canvas, such as Google Docs, gives no text; the button says
  so and a screenshot is the way.
- Google may refuse to sign in from an embedded browser. Not tried with an
  account.
- An agent with full access runs as the user, so files of the pages' session
  are in its reach, as the browser's own are.
- Slack's huddles and desktop notifications do not work in a page.

## Later

- Acting in a page. Reading one the person allowed is ADR 101.
- A page in the lanes beside the focused one. Beside a note is ADR 102.
- Opening a reply's web link here instead of in the browser.
