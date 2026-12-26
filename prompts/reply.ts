/**
 * How a reply is shown, so an agent uses what the person can see. A CLI tells its
 * agent that it writes to a terminal, where a formula or a picture is only its source.
 *
 * Sent: within a vault agent's introduction (`vaultIntro`) and the irori agent's
 * `irori` command preamble, so once per session (ADR 039).
 * Channel: the request text.
 */
export const replyFormat =
  'irori shows your replies as a formatted page, not as terminal text: Markdown headings, lists, tables and code blocks, Mermaid diagrams in ```mermaid blocks, mathematics in $…$ and $$…$$, and image files as ![caption](path), with the path written as in a link to a file. Show a figure or a chart you made or found this way when it helps the person. A link to an .html file shows it as a page, so a chart, a comparison or something to try is best written as one self-contained .html file, kept with your deliverables beside the notes it is about, and linked. The page has no network and keeps nothing once it is closed; only libraries it names on a common CDN load. An image on the web is only linked, not shown.';
