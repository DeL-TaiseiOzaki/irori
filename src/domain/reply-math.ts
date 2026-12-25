/**
 * The mathematics an agent writes in a reply: `$x$`, `\(x\)`, `$$…$$` and `\[…\]`.
 * Markdown knows none of them and would eat their `\`, `_`, `*` and `|`, so each
 * formula is taken out before the reply is parsed and a mark stands in its place.
 * A mark that lands in code or in a link's address is turned back into what was
 * written, so nothing there is ever read as mathematics.
 *
 * Pure string work, shared in form with the phone app's own Markdown renderer.
 */
export interface ReplyMath {
  tex: string;
  /** On a line of its own, rather than in the text's line. */
  display: boolean;
  /** As the agent wrote it, delimiters and all. */
  source: string;
}

// Two code points Unicode keeps for a program's own use, so no reply holds them.
const start = '\uFDD0';
const end = '\uFDD1';
const mark = /\uFDD0(\d+)\uFDD1/g;

/** A line's place in lists and quotes, before what it says. */
const linePrefix = /[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:>[ \t]*)*/y;
const fence = /(`{3,}|~{3,})([^\n]*)/y;
const wordCharacter = /[A-Za-z0-9]/;

const matchAt = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};
const lineEnd = (text: string, at: number) => {
  const found = text.indexOf('\n', at);
  return found < 0 ? text.length : found;
};

/** Where the block of code opened at `at` ends, or undefined when none opens there. */
function afterFence(text: string, at: number) {
  const opened = matchAt(fence, text, at);
  if (!opened || (opened[1][0] === '`' && opened[2].includes('`'))) return undefined;
  const closing = new RegExp(`^[ \\t>]*${opened[1][0]}{${opened[1].length},}[ \\t]*$`);
  for (let from = lineEnd(text, at) + 1; from <= text.length;) {
    const to = lineEnd(text, from);
    if (closing.test(text.slice(from, to))) return to;
    from = to + 1;
  }
  return text.length;
}

/** The first `delimiter` from `at` that no `\` escapes. */
function closingAt(text: string, at: number, delimiter: string) {
  for (let i = at; i < text.length; i++) {
    if (text.startsWith(delimiter, i)) return i;
    if (text[i] === '\\') i++;
  }
  return -1;
}

const blankLine = /\n[ \t>]*\n/;
/** Written as TeX rather than as words somebody put in escaped brackets. */
const readsAsTex = (tex: string) => /[\\^_=+<>/*\d-]/.test(tex) || /^\s*[A-Za-z]\s*$/.test(tex);
/** `$20 per month and B$`: a price, then words. */
export const readsAsPrice = (tex: string) => /^\d[\d.,]*\s+[^\W\d_]{2,}/.test(tex);

/**
 * `text` with a mark for each formula, and the formulas in order. With `live`, a
 * reply still arriving, a formula set apart whose end has not come yet counts to
 * the end of what has.
 */
export function takeMath(text: string, live = false): { text: string; math: ReplyMath[] } {
  const math: ReplyMath[] = [];
  if (!/\$|\\[([]/.test(text) || text.includes(start)) return { text, math };
  let out = '';
  let lineStarts = true;
  /** Where what the current line says begins, after its list marks and quotes. */
  let content = 0;
  let quoted = false;
  const take = (from: number, to: number, tex: string, display: boolean) => {
    // A formula over several lines of a quote has the quote's mark on each.
    const inner = quoted ? tex.replace(/\n[ \t]*(?:>[ \t]?)+/g, '\n') : tex;
    out += `${start}${math.length}${end}`;
    math.push({ tex: inner.trim(), display, source: text.slice(from, to) });
    return to;
  };
  for (let i = 0; i < text.length;) {
    if (lineStarts) {
      const prefix = matchAt(linePrefix, text, i)![0];
      quoted = prefix.includes('>');
      out += prefix;
      i += prefix.length;
      content = i;
      lineStarts = false;
      const after = afterFence(text, i);
      if (after !== undefined) {
        out += text.slice(i, after);
        i = after;
      }
      continue;
    }
    const at = text[i];
    if (at === '\n') lineStarts = true;
    else if (at === '`') {
      let run = 1;
      while (text[i + run] === '`') run++;
      const rest = text.slice(i + run);
      const close = new RegExp(`(?<!\`)\`{${run}}(?!\`)`).exec(rest);
      const whole = close && !blankLine.test(rest.slice(0, close.index));
      const to = whole ? i + run + close.index + run : i + run;
      out += text.slice(i, to);
      i = to;
      continue;
    } else if (at === '\\') {
      const kind = text[i + 1];
      if (kind === '(' || kind === '[') {
        const close = closingAt(text, i + 2, kind === '(' ? '\\)' : '\\]');
        const tex = close < 0 ? '' : text.slice(i + 2, close);
        const to = close + 2;
        const apart =
          i === content && /^[ \t]*[.,;、。，．]?[ \t]*$/.test(text.slice(to, lineEnd(text, to)));
        if (tex.trim() && !blankLine.test(tex) && (kind === '(' || apart || /[\\^_=]/.test(tex))) {
          if (kind === '(' || readsAsTex(tex)) {
            i = take(i, to, tex, kind === '[');
            continue;
          }
        } else if (close < 0 && live && kind === '[' && i === content) {
          i = take(i, text.length, text.slice(i + 2), true);
          continue;
        }
      }
      // An escaped character is itself, a `$` or a `\` among them.
      if (kind !== undefined && kind !== '\n') {
        out += text.slice(i, i + 2);
        i += 2;
        continue;
      }
    } else if (at === '$' && text[i + 1] === '$') {
      const close = closingAt(text, i + 2, '$$');
      const tex = close < 0 ? '' : text.slice(i + 2, close);
      // One that starts its line may hold an empty line; one among words has to read as TeX.
      if (
        tex.trim() &&
        !tex.trim().startsWith('$') &&
        (i === content || (!blankLine.test(tex) && readsAsTex(tex)))
      ) {
        i = take(i, close + 2, tex, true);
        continue;
      }
      if (close < 0 && live && i === content && text.slice(i + 2).trim()) {
        i = take(i, text.length, text.slice(i + 2), true);
        continue;
      }
      out += '$$';
      i += 2;
      continue;
    } else if (
      at === '$' &&
      !wordCharacter.test(text[i - 1] ?? '') &&
      /\S/.test(text[i + 1] ?? '')
    ) {
      // The first `$` that follows has to close it: `$5 and $10` and `$HOME/$USER` are words.
      const close = closingAt(text, i + 1, '$');
      const tex = close < 0 ? '' : text.slice(i + 1, close);
      if (
        tex &&
        !/\s$/.test(tex) &&
        !wordCharacter.test(text[close + 1] ?? '') &&
        text[close + 1] !== '$' &&
        !tex.includes('`') &&
        !blankLine.test(tex) &&
        !readsAsPrice(tex)
      ) {
        i = take(i, close + 1, tex, false);
        continue;
      }
    }
    out += at;
    i++;
  }
  return { text: out, math };
}

/** `text` with its marks turned back into what was written. */
export function withMathSource(text: string, math: ReplyMath[]) {
  return text.replace(mark, (whole, index: string) => math[Number(index)]?.source ?? whole);
}

/** `text` as the words and formulas it is made of, in order. */
export function mathParts(text: string, math: ReplyMath[]): (string | ReplyMath)[] {
  const parts: (string | ReplyMath)[] = [];
  let from = 0;
  for (const found of text.matchAll(mark)) {
    const formula = math[Number(found[1])];
    if (!formula) continue;
    if (found.index > from) parts.push(text.slice(from, found.index));
    parts.push(formula);
    from = found.index + found[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
