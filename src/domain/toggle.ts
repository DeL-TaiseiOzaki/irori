/*
 * A toggle as GitHub draws one: a `<details>` whose first line is its `<summary>`,
 * Markdown between it and `</details>`. Only this plain form is a block of the
 * editor; one with attributes, or HTML inside, stays as written.
 */

const head =
  /^<details( open)?>[ \t]*(?:\n[ \t]*)?<summary>((?:[^<&\n]|&(?:amp|lt|gt);|&(?![#A-Za-z0-9]+;))*)<\/summary>[ \t]*$/;
const entities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };

/** Whether an HTML block opens a toggle, and its title and whether it is open. */
export function readToggle(html: string) {
  const match = head.exec(html);
  return match
    ? { open: !!match[1], summary: match[2].replace(/&(?:amp|lt|gt);/g, (name) => entities[name]) }
    : undefined;
}

export const newToggle = '<details>\n<summary></summary>';

/** The opening lines with `summary` as the title: as written while that is what they say. */
export function toggleHead(written: string, summary: string) {
  const read = readToggle(written);
  if (read?.summary === summary) return written;
  const text = summary
    .replace(/\s*\n\s*/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return (read ? written : newToggle).replace(
    /<summary>[^<]*<\/summary>/,
    () => `<summary>${text}</summary>`,
  );
}
