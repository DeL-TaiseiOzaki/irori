# 105 — Pictures and web pages are shown where they are talked about

Date: 2026-12-25. Status: owner request; implemented for 0.3.97. Revises
decisions 1, 3 and 5 of [ADR 098](098-html-preview.md) and decision 3 of
[ADR 099](099-replies-as-a-page.md).

> Decisions 2, 3 and 9, and the consequences on the keyboard, on `.xhtml` and on
> fonts, are revised by
> [ADR 108](108-a-page-never-has-the-keyboard-unasked.md).
>
> Decisions 4 and 6 are extended by
> [ADR 109](109-a-run-is-taken-back-and-loose-ends-of-0.3.97.md): a reply's page can be
> kept as a file, and all a run changed can be taken back.

> A step's own pictures are in the details of the turn, not in the conversation, since
> [ADR 117](117-a-session-shows-what-is-said.md).

## Context

Agents answer with charts, reports and things to try. irori showed them as
paths, and a page that took a library from a CDN drew as half a page.

## Decisions

1. **An HTML file is a page.** It fills the stage; its Page/Source switch,
   reload, full screen and external app stand in the note bar, with no bar of
   its own, and in the bar of irori mode's files view. The same frame
   (`HtmlFrame`) draws it in a reply and in a note. A link in it to another
   file of the vault, a page too, opens that file as any vault link does;
   `#anchors` stay in the page. The frame never leaves its file, so the name
   around it is the name of what is read.
2. **A page's libraries are fetched by irori, and the page has no network.**
   Only addresses written in the page's own files, on a fixed list of library
   hosts (`src/host/page-libraries.ts`), are fetched, within size limits, and
   served under the preview's scheme. They are settled from the files before
   any script runs, frames in the page included; what a script loads later asks
   for nothing. Of a font cut into parts, those for the characters the page's
   files hold are fetched, not those a script draws with. A drawn page gets no
   WebRTC and no `javascript:` addresses, and Chromium's DNS prefetch is off:
   each reached the network past the policy.
3. **A link opens only for the person's press.** The press carries a proof only
   irori's script in the page holds. An address the page's files have whole
   opens in the browser; any other is shown first, for long enough that a second
   press or a key meant for the page does not open it.
4. **A reply shows what it links.** A picture or page linked alone is drawn; a
   page named in a sentence gets a card after its paragraph; a finished
   ```` ```html ```` block that is a whole page gets a card. A picture named in
   a sentence, and anything in a table, stays a link. An image on the web is
   still only linked. A picture in a vault on an SSH host is drawn while that
   host is connected; showing a reply starts no login.
5. **Pictures the conversation carried are shown.** Attached pictures under
   their message; pictures a tool saw or made, small under its step. A tool's
   own picture is kept with the conversation on this device: at most 4 a step,
   5 MiB each, 200 and 200 MiB a conversation, the oldest going first.
6. **A run ends with what it changed.** irori compares Git's state of the run's
   folders before and after, the session work folder's listing, and the CLI's
   edit steps. While another run works in the same folders, only files this
   run's steps name are counted; a file the person saves in irori meanwhile is
   not. The list is saved with the conversation and the run record, which
   keeps the changed lines up to 256 KiB a run, so a row opens its changes in
   both places; a phone receives it without the lines.
7. **A conversation has one name,** its first request or the one the person
   gave, on tabs, history and the board; the board adds the latest request when
   it differs. A run record is named by its own request. A message keeps the
   note and references it was about, and history finds conversations by them.
8. **Agents are told** (`prompts/reply.ts`) that a linked `.html` file shows as
   a page, and that a page to keep goes with the run's deliverables, beside the
   notes it is about: a link into the session work folder fails irori's check of
   a report.
9. **A page drawn unasked keeps to itself.** It has the keyboard only after a
   press in it (Chromium's `BlockingFocusWithoutUserActivation`); one that takes
   it back after the person left loses it at once. It never has a hidden file
   (`.git`, `.env`), by a link in the vault neither. irori reads it for libraries
   in time that grows with its length alone, answers four of its requests at a
   time and serves it at most 64 MiB of libraries. One that floods the window or
   irori with messages or requests, does not answer for ten seconds, holds over
   2 GiB, or keeps more than one processor and a half busy for twelve seconds is
   stopped, and a button shows it again (`src/host/page-limits.ts`,
   `src/app/HtmlFrame.tsx`).

## Consequences

- A page an injected agent writes can name a library address that carries data
  the agent had, and drawing the page, also unasked in a reply, sends that
  request to one of the listed hosts. What the page's scripts read is not in it.
- After a press in a page, one that takes the keyboard back may get the first one
  to three letters typed elsewhere before it is stopped.
- A page written as XML (`.xhtml`) holds no script of irori's: stopped for what it
  took, it goes blank, and Reload draws it again.
- A press on a link can be led by a script to any address the page's files hold.
- Characters a script brings from elsewhere, such as a data file, may show in the
  system's font where the page's own words use a web font.
- A change made by another program while a run works cannot be told from the
  run's own, and is listed with it.
- Without Git, a changed file is listed only when an edit step names it or it
  lies in the session work folder.
- A run waits at most three seconds for its folders to be compared at the start.
  Past that, or with more than 2,000 files differing already, only what its edit
  steps name is listed.
