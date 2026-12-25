# 098 — An HTML file is drawn in a sandboxed preview

Date: 2026-12-22. Status: owner request; implemented for 0.3.90.

> Decisions 1, 3 and 5 are revised by
> [ADR 105](105-pictures-and-pages-in-the-conversation.md).

## Context

The owner asked that HTML and similar files be drawn inside irori. Agents often
write reports, charts and prototypes as HTML. Under [041](041-code-and-text-files.md)
such a file opened only as text in the editor's source view. The window's own
Content Security Policy refuses frames, inline scripts and network loads, and
the viewers of [005](005-host-and-references.md) neutralize markup rather than
run it, so a page that draws itself with a script could not be shown faithfully.

## Decisions

1. **An HTML file opens in a preview and stays editable.** `.html`, `.htm` and
   `.xhtml` are text, as before, and open in a **Preview** view chosen by default,
   as a CSV opens in its table. **Source** edits it; the preview draws the
   editor's text, saved or not, after typing rests. A search hit or a line link
   opens the source. Other stage columns and irori mode's files view draw it too.
2. **The page runs in a sandboxed frame of its own scheme.** The host serves
   each preview under `irori-preview://<random token>/<path in the vault>`, a
   standard, secure scheme, so relative addresses resolve as on the web. The
   frame has `sandbox="allow-scripts"` only: an opaque origin, no popups,
   forms, downloads or top navigation. Electron gives a subframe neither the
   preload nor IPC, and the host accepts IPC only from the window's own page.
   The window's CSP admits frames from this scheme and nothing else.
3. **Its scripts run; the network does not answer.** Each response carries a
   CSP that admits the page's inline and own scripts, styles, images, media,
   fonts and fetches from its own token address, and `data:`/`blob:` where a
   browser page needs them, and nothing else. A frame navigation to any other
   scheme is refused by the host. A page that loads a library from a CDN does
   not draw that part; **Open in an external app** shows it in the browser.
4. **It reads files of its own vault only.** A request under a token reads
   through `previewBytes`, the same vault boundary every read uses (`files.resolve`),
   within the viewer's 100 MiB limit. For a vault on an SSH host this read is
   forwarded to its host, and the page is served by this device. A token is
   known only to the window that asked for it and is forgotten when the preview
   closes, the window closes or the page reloads.
5. **A web link opens in the browser only after a click.** The host puts a small
   script first in every page it serves, which hands a click on an `http(s)`
   link to the window by `postMessage`. The window opens it only while the
   person's click is active (`navigator.userActivation`), so a page's script
   cannot open the browser on its own.

## Consequences

- A page's script may use the processor while it is shown, as in a browser.
- The window's reload detection follows a main-frame navigation instead of any
  loading, so a preview's frame loading never stops the window's sessions.
- Other renderable formats that are text (for example SVG drawn with its
  scripts) can use the same path later; SVG remains an image (005).
