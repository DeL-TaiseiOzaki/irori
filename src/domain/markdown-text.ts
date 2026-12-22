// Markdown as the words its rendering shows, for a place too small to render it: a
// board card's panel shows the end of a reply this way.

const fence = /^\s{0,3}(`{3,}|~{3,})/;
const rule = /^\s{0,3}([-*_=])(\s*\1){2,}\s*$/;
const tableRule = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/;
const definition = /^\s{0,3}\[[^\]]+\]:\s+\S/;
// A link's destination: `<a b>`, or one without spaces that may hold balanced
// parentheses, and an optional title.
const destination = String.raw`\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)`;
const image = new RegExp(String.raw`!\[([^\]]*)\]${destination}`, 'g');
const link = new RegExp(String.raw`\[([^\]]*)\]${destination}`, 'g');
const reference = /\[([^\]]+)\]\[[^\]]*\]/g;
const autolink = /<((?:https?:\/\/|mailto:)[^>\s]+)>/g;
const code = /(`+)(.+?)\1/g;
const emphasis = [
  /(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g,
  /(~~)(?=\S)(.+?)(?<=\S)\1/g,
  /(?<![\w*])(\*)(?=\S)(.+?)(?<=\S)\1(?![\w*])/g,
  /(?<![\w_])(_)(?=\S)(.+?)(?<=\S)\1(?![\w_])/g,
];
const escaped = /\\([!-/:-@[-`{-~])/g;

/** One line's inline marks: links and images as their words, code without backticks. */
function inline(line: string) {
  // Code and escaped characters keep what they hold; the rest is read around them.
  const kept: string[] = [];
  const keep = (value: string) => `\uE000${kept.push(value) - 1}\uE001`;
  let text = line
    .replace(code, (_, _ticks: string, inner: string) =>
      keep(/^ .* $/.test(inner) ? inner.slice(1, -1) : inner),
    )
    .replace(escaped, (_, character: string) => keep(character))
    .replace(image, '$1')
    .replace(link, '$1')
    .replace(reference, '$1')
    .replace(autolink, '$1');
  for (const mark of emphasis) text = text.replace(mark, '$2');
  return text.replace(/\uE000(\d+)\uE001/g, (_, index: string) => kept[Number(index)]);
}

/** A table's row as its cells' words. */
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())
    .filter(Boolean)
    .join('  ');

/**
 * Markdown as the words a reader of its rendering sees, a line for each line that
 * holds any: a link or an image as its words, code without its backticks or fences,
 * no heading, quote or emphasis marks, a table's cells without its rules.
 * Every line is read as text, a code block's too: the end of a longer reply may
 * start inside one, and would otherwise turn the words after it into code.
 */
export function plainMarkdown(markdown: string) {
  const words: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if ([fence, rule, tableRule, definition].some((mark) => mark.test(line))) continue;
    const block = line
      .replace(/^\s{0,3}(>\s?)+/, '')
      .replace(/^\s{0,3}#{1,6}\s+(.*?)(\s+#+)?\s*$/, '$1');
    const text = inline(block.trim().startsWith('|') ? cells(block) : block);
    if (text.trim()) words.push(text.trimEnd());
  }
  return words.join('\n');
}
