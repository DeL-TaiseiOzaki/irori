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

/**
 * When an agent speaks (ADR 117). irori shows its messages and one line for what it is
 * doing, so the messages alone have to tell the person how the work goes, and those
 * before the last fold away once the turn ends.
 *
 * Sent: with `replyFormat`.
 * Channel: the request text.
 */
export const messageRhythm =
  'The person sees your messages and, for your steps, only one line that says what is running now; commands and their output are in a separate view. So say in one sentence what you will do before you start, and one sentence when you go on to another part of the work or learn something that changes it, in the language the person writes in. Do not announce single commands. Once your turn ends only your last message stays open, so write it to be understood without the earlier ones.';
