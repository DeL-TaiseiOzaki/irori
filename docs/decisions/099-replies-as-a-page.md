# 099 — A reply is set as a page

Date: 2026-12-23. Status: owner request; implemented for 0.3.92. Revises
decision 1 of [ADR 004](004-ui-library-adoption.md) for images and decision 5 of
[ADR 092](092-remote-control.md) for the images a reply shows. Extends the
introduction of [ADR 039](039-what-a-vault-agent-is-told.md).

> Decision 3 is revised by
> [ADR 105](105-pictures-and-pages-in-the-conversation.md).

## Context

The owner asked that a CLI agent's replies read as they do in the Claude and
ChatGPT apps, or as a Notion page: headings whose size follows their level,
mathematics set as mathematics, and pictures where they help. Replies were
already Markdown (ADR 004), but every heading had the body's size, a formula
showed its TeX with Markdown's marks eaten out of it, and an image was its
description alone. The phone app showed the same.

## Decisions

1. **Headings step down in size, and blocks stand apart.** The four levels
   agents use differ in size, and tables, code and quotes have room around them.
   Sizes are relative to the log's text. In a wide column the log and the
   composer keep to 820 px in the middle.
2. **Formulas are taken out before Markdown is read.** Agents write `$x$`,
   `\(x\)`, `$$…$$` and `\[…\]`; a Markdown extension reads only the dollars, and
   takes `$5 and $10` for one. `src/domain/reply-math.ts` finds all four, leaves
   prices, shell variables and code alone, and puts a mark in each one's place;
   a mark that ends up in code or an address is written out again. KaTeX draws
   them, loaded with the first formula, with `trust` off. TeX it cannot read is
   shown as written.
3. **An image file of a vault is drawn; an address on the web is only linked.**
   The path is found as a path link's is (ADR 044), read through the host once
   the reply comes near the view, and opened on the stage when pressed. A picture
   that is missing, that several files may be, or whose vault is on an SSH host
   stays a link, because showing a reply must not start a login. An image on the
   web is still never requested: its address can carry what the agent read to
   whoever wrote it there.
4. **Code has its language, a copy button and the editor's marks.** They are
   weight and grey, as in the source view, since a hue means a state. A patch
   takes the diff colours. A Mermaid block is drawn once the reply has arrived,
   as a picture, in which an SVG runs and loads nothing.
5. **Agents are told.** A CLI tells its agent that it writes to a terminal, so
   `prompts/reply.ts` says what irori shows. It is part of the introduction each
   agent hears once per session.
6. **The phone may read the images its conversation shows.** Remote control
   gains `image`, which takes the address as the reply writes it. The desktop
   answers only when a reply of that conversation shows that address and it is
   one image file of a vault on this computer. A picture over 1.5 MiB is drawn
   again smaller. There is still no operation that reads any other file.

## Considered and not adopted

- **`remark-math` with `rehype-katex`.** It reads the dollars alone, has no rule
  for prices, and would inject KaTeX's markup rather than let it build elements.
- **Loading images from the web on a press.** The link already opens them in the
  browser, outside irori, and the window's Content Security Policy stays closed.
- **Mathematics in notes.** The editor leaves KaTeX out on purpose; that is a
  separate decision about notes.
