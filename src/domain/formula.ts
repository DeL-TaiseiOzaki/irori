import { readsAsPrice } from './reply-math';

/*
 * A formula as a note writes it: `$…$` in a line, `$$…$$` as a block. What a
 * price or a shell variable reads as is drawn as written (the rule of replies).
 */

/** The TeX of a `$…$` piece that is drawn as mathematics; undefined for words. */
export function formulaOf(value: string) {
  const tex = value.slice(1, -1);
  return value.startsWith('$') && !tex.includes('`') && !readsAsPrice(tex) ? tex : undefined;
}

/** A `$…$` piece saying `tex`; empty for no TeX at all. */
export function inlineFormula(tex: string, inTable = false) {
  let text = tex.replace(/\s*\n\s*/g, ' ').trim();
  // A `$` of the TeX's own, and in a table a `|`, would end it early.
  text = text.replace(/(\\.)|\$/g, (found, escaped) => escaped ?? '\\$');
  if (inTable) text = text.replace(/(\\.)|\|/g, (found, escaped) => escaped ?? '\\|');
  return text ? `$${text}$` : '';
}

/** A `$$` block's delimiters, with the line breaks they are written with, and its TeX. */
export function readFormulaBlock(source: string) {
  const [, open, tex, close] = /^(\$\$[ \t]*\n?)([^]*?)(\n?[ \t]*\$\$)$/.exec(source)!;
  return { open, tex, close };
}
