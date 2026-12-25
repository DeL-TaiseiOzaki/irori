# 108 — A page never has the keyboard unasked, and what 0.3.97 left open is closed

Date: 2026-12-26. Status: owner request; implemented for 0.3.98. Revises
decisions 2, 3 and 9 of
[ADR 105](105-pictures-and-pages-in-the-conversation.md).

## Context

0.3.97 shipped with limits it named: a page pressed once could get one to three
letters typed elsewhere afterwards, a stopped `.xhtml` page went blank, and
characters a script drew fell back to the system's font. The owner asked for
these to be closed rather than listed. A review of the two releases by readers
who had taken no part found more of the same kind: ways round the limits, and
things reported and then neither fixed nor recorded.

## Decisions

1. **What is left of a press ends as the person goes on.** The browser counts a
   press in a page for five seconds, and with it the page may take the keyboard.
   When the person presses or writes elsewhere, the window ends it in every
   frame (asking for a new window does that; the window opens none). A press on
   a writing field ends it at once. A press on anything else ends it when that
   press is through, since a copy or a file chooser needs the press too; a page
   that reaches for the keyboard meanwhile loses it in the same turn.
2. **A page has the keyboard by a press the person is making in it, or by Tab.**
   irori's script in the page tells of a press, of its end and of Tab, from
   frames inside the page as well, with the proof only it holds; a press says how
   long ago it was made, so one the page handled late, after the person went on,
   gives nothing. A page that takes the keyboard from another page loses it to
   that page. Five such grabs in two seconds stop a page; with decision 1 a page
   does not get that far.
3. **A page that ended is offered again, whatever ended it.** The host tells the
   window when it ends a page's process, and when one is gone by itself. This
   covers a page written as XML, which holds no script of irori's to answer.
4. **Fonts come as the page draws them.** Google's style sheet names every part
   of a font, and the frame asks for those it draws a character of; only then is
   a part fetched, and only one that sheet names. A font from another library
   host is fetched whole, in its newest format, since such a host can be
   anyone's. No character of a vault file chooses a request any more, and what a
   script draws has its font.
5. **A library that failed is asked again only for other words.** A change to a
   file a script chose draws the page again and asks nobody.
6. **The limits count all pages together.** Requests (four at a time, 512 MiB
   ready, 1,000 a second) and messages to the window (1,000 and 200 ms a second)
   are one budget; past it the page that took most is stopped. Pages together
   may keep three processors busy. Busy is judged over the last thirty seconds,
   not twelve in a row, and a process holding an XML page has the stricter limit
   whatever else it holds. A message from a frame inside a page counts for its
   page. A script, style sheet or page read as a file, longer than irori reads
   for libraries (2 MiB), goes as written and is not read again at each request.
7. **An address a script made waits anew after each press.** Presses meant for
   the page that keep coming open nothing.

## Consequences

- Between irori moving the focus itself and the browser ending the press, some
  milliseconds pass. A key sent by a program in that moment can reach a page that
  is reaching for it; a person does not type that soon. Measured with real key
  events: no letter in thirteen kinds of attempt, three runs each; one letter
  twice when a program typed in the same millisecond.
- A page written as XML cannot tell of a press. One the person pressed while it
  was busy, with the pointer still on it, may take the keyboard when the press
  comes through.
- A press on a document inside a page that is no HTML (an SVG in a frame) is told
  by nobody: within five seconds of leaving the page, such a press does not give
  that document the keyboard.
- Going from one page straight into another within five seconds ends the second
  page's press with the first's: what in it needs the press a moment later (a
  copy after a wait) may need a second press.
- A font from jsDelivr or unpkg cut into parts is fetched in all its parts, up to
  the 64 MiB and 400 addresses a page may have.
- Addresses written in the files a page links are fetched as the page's own are:
  a page that links a vault's `.js` or `.css` file makes irori ask for the
  libraries that file names.
- The memory limit looks every two seconds at the page's own process. What the
  browser keeps for it elsewhere is not counted.
- A picture in a vault on an SSH host is carried over before its size is known,
  up to the viewer's 100 MiB, and dropped when it is over 20 MiB.
- irori's scrollbar in a page still wins over one the page styles inside a
  cascade layer of its own.
