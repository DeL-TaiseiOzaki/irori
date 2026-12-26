# 108 — A page never has the keyboard unasked, and what 0.3.97 left open is closed

Date: 2026-12-26. Status: owner request; implemented for 0.3.98. Revises
decisions 2, 3 and 9 of
[ADR 105](105-pictures-and-pages-in-the-conversation.md).
The owner confirmed decision 11 on 2026-12-26.

## Context

0.3.97 shipped with limits it named: a page pressed once could get one to three
letters typed elsewhere afterwards, a stopped `.xhtml` page went blank, and
characters a script drew fell back to the system's font. The owner asked for
these to be closed rather than listed. A review of the two releases by readers
who had taken no part found more of the same kind: ways round the limits, and
things reported and then neither fixed nor recorded.

A first answer kept trusting the page for the word of a press. A reader who had
taken no part broke it twice: a page that kept its thread busy held that word
back and got the keys typed elsewhere, and a page took irori's listener and
called it. A second answer had the host tell of each press, but not where, and
took the first page to have the focus after it for the one pressed. A reader
using the app with real keys broke that too: a page the person had just left
took the focus back as they pressed another page and got everything typed
there, and a page pressed once and kept busy got what was written after Tab in a
note. The same reading found what the limits cost a page that means no harm:
one that works in its press for most of a second lost what the person typed
meanwhile to the composer. Decisions 1, 2, 8 and 10 are the third answer: the
keyboard is where the person put it, which the host and the window know without
asking a page.

## Decisions

1. **What is left of a press ends as the person goes on.** The browser counts a
   press in a page for five seconds, and with it the page may take the keyboard.
   When the person presses or writes elsewhere, the window ends it in every
   frame (asking for a new window does that; the window opens none). A press on
   a writing field ends it at once. A press on anything else, another page
   included, ends it when that press is through, since a copy or a file chooser
   needs the press too, and the browser ends them all together. A page that had
   the keyboard counts as still holding a press until it has answered after
   that: irori's script in it answers, and of a page with no such script (one
   written as XML) the host sees whether its thread takes a turn. A page kept
   busy from a press on answers nothing, and keeps counting as holding one.
2. **The keyboard is where the person put it.** That is the page a press landed
   on, the page Tab led to, or the window. The host tells the window of every
   mouse button before the window or any frame has the event, with the time and
   the place, and the window finds the page at that place. Which page first has
   the focus after a press decides nothing: one the person was just in, or one
   busy since they pressed it, can take the focus at any moment. Tab counts when
   the window did not use the key itself (in a note it indents, and leads
   nowhere) and only for a page that holds nothing of an earlier press, which
   could not have taken the focus by itself. irori's script in a page tells what
   the host cannot: a finger's or a pen's press, and Tab leaving the page, each
   with the proof only it holds and with when the person did it, by the clock
   the page and the window share and the page cannot set, so a word a page keeps
   waiting tells of an act no newer for that. A page that has the focus and is
   not where the person put the keyboard loses it in the same turn, to the page
   the person is in or to what they were writing. Five such grabs in two seconds
   stop a page.
3. **A page that ended is offered again, whatever ended it.** The host tells the
   window when it ends a page's process, and when one is gone by itself, looked
   for from the moment its document is given out. This covers a page written as
   XML, which holds no script of irori's to answer, and one that ends before the
   first look.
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
8. **Each key is looked at by the host before it goes anywhere.** The window
   takes the keyboard back from a page, but hears of the page's grab a moment
   late, and later while it is busy with what the person writes; and having
   given the keyboard to a page's frame itself, the browser goes on naming that
   frame to it whichever page has the keyboard since. So the host, which sees
   where each key is bound, lets one through to a page only when the window
   said that page has the keyboard. A mouse button going down and a key that
   reaches the window both take the keyboard from every page until the window
   says where it is, and what the window said before it had heard of the last
   press is not taken. A key the host holds back goes to no page; the window is
   told and takes the keyboard back, straight to the page the person is in or to
   what they were writing; and a plain letter held back is written there: by
   the host into the window, by the way the keys take, so it keeps its place
   among them, also when the page was stopped in that moment and its frame is
   gone; and into a page by irori's script in it, which also puts the person
   back in the field they were writing in, since the browser takes the field
   from a page when another takes the keyboard.
9. **A page cannot call or mislead irori's script in it.** The script is strict,
   so no function it calls finds its way back to a listener, and it reads an
   event only through what it took from the browser before any script of the
   page ran: whether the event is one the browser made and calls the person's,
   when, on what. In 0.3.97 a page could take the click listener and call it with
   an event of its own, which opened in the browser any web address written
   whole in the page's files, with no press.

10. **What the person writes after pressing a page waits for that page.** A
    page takes the keyboard when it has dealt with the press, and one at work is
    late; until then the browser sends the keys to where the person wrote
    before, the composer for one, where Enter sends. The host tells a press
    bound for a frame inside the window by its place (the event's own is counted
    from that frame, the screen's from the window), and from then holds the keys
    bound for the window: a plain letter is kept, Backspace takes the last one
    back, anything else is dropped, and a shortcut or a writing aid's key ends
    the wait and goes to the window as before. When the page the window names
    has the keyboard, the window writes the letters into it. They stay in the
    window, written there by the host, when the press was not on a page, when
    the page had the press and left the keyboard where it was (irori's script
    in it tells), or after a second and a half.

11. **A page copies and keeps things as pages elsewhere do, inside the same
    walls.** `navigator.clipboard.writeText` in a page copies by the browser's own
    copy, which works only after the person's press in that page, as
    `execCommand('copy')` did already; nothing is granted, and reading the
    clipboard and every permission stay refused. `localStorage` and
    `sessionStorage`, which a page without an origin cannot have, are given as
    ones that last while the page is shown, so that a page that asks runs; what
    it kept is gone when it is drawn again. Both come from irori's script, so a
    page written as XML has neither, nor has a frame a page writes inline.
    Forms that send and downloads stay refused.

## Consequences

- Measured with real keys on the test desktop while its machine was busy. A page
  that reaches for the keyboard after a press, the person writing elsewhere, got
  no key: 0 of 35 and 0 of 20 while it held its thread, 0 of 8 each by Tab, in a
  table's cell, plainly, again and again, stalled and with Caps Lock, 0 of 6 each
  in nine more ways. What the person wrote was whole in all of these but one try
  that lost one letter, not seen again in 48 more. Two pages, one of them
  reaching, the other typed into at 125 keys a second: whole 24 of 24. A page
  that works 0.2 s or 0.8 s in its press, typed into 0.1 s after: whole 6 of 6
  each, where none was before.
- With a writing aid on, the host sees the key and not the text the aid writes.
  The key is held back and the window takes the keyboard back at once, but the
  text of that one key may still reach a page that just took the keyboard. What
  is written with a writing aid while a page is awaited goes where the person
  wrote before, as it did.
- The host writes a letter into a page through the window because nothing else
  reaches one: a key event it sends goes to the window alone, and Electron's
  `insertText` ends the window's process when a page has the keyboard (44.9.3).
  The window's word and the keys take different ways to a page, so at a
  machine's speed a key could pass a letter written this way; none did at 125
  keys a second.
- A key pressed in the same instant as the mouse button reaches the host before
  the button does, and goes where the keyboard was.
- Between irori moving the focus itself (not the person's press) and the window
  telling the host, some milliseconds pass. A key a program sends in that moment
  can reach a page the person had pressed that reaches for it then; a person
  does not type that soon.
- A key held back that is no plain letter (Enter, an arrow, a letter outside
  ASCII, one a writing aid is still composing) is not written again: it is lost
  to the person, as it is to the page. So is a letter held back for a field in a
  frame inside a page.
- A page that refuses the keyboard at a press and has no script of irori's (one
  written as XML) holds what the person writes for a second and a half before it
  appears in the window. One that never takes the keyboard and is busy longer
  than that has the letters appear in the window while it works.
- Where the system tells a program no place on the screen (Wayland may not), the
  window finds a pressed page by the pointer being on it, and no key waits for a
  page: what is typed at once after a press goes where the person wrote before.
  Not tried.
- Whatever gives a page the focus that is neither a press nor Tab is taken for
  the page's own doing and undone: a screen reader or a voice command that moves
  the focus into a page is not told apart. Not tried.
- Of a finger's or a pen's press the host tells nothing; the page's own word
  does. A page that tells nothing (one written as XML) has the keyboard from a
  finger only with the pointer on it.
- Going from one page into another ends what the browser counts in both a tenth
  of a second after the button comes up: a button in the second page that copies
  at once works on its first press (6 of 6), one that waits before it copies
  (0.6 s) needs a second press.
- A page that sends the window more than it may hold it for holds it once, for
  up to about a second and a half, before it is stopped.
- What irori's own process holds while it serves a page that asks for its own
  large files over and over is counted by the requests, not by its size: about
  three quarters of a gigabyte was seen before such a page was stopped.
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
