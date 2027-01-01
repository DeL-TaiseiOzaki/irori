import type { Processor } from 'unified';
import { inlineMath, writtenCharacter } from './as-written';
import { readToggle } from '../domain/toggle';

/*
 * A footnote mark, a wiki link or a callout's marker is one piece of a paragraph,
 * a list item or a table cell, kept as its exact text. The block around it is
 * edited as any other, as Notion edits a mention, instead of turning into source.
 * Only what the editor cannot carry through unchanged stays literal text.
 */

// Each part is bounded: an unclosed `[[` or `[^` is then looked past in a short
// stretch, not to the end of the note, which made a crafted note hang the editor.
export const footnoteMark = /\[\^([^\]\s]{1,256})\]/;
/** `[[target]]`, `[[target|label]]` and `![[embed]]`; a table cell writes `\|`. */
export const wikiLink =
  /(!?)\[\[([^\]|#\\]{0,256})(?:#([^\]|\\]{0,256}))?(?:\\?\|([^\]]{0,256}))?\]\]/;
/** `[!note]`, `[!tip]-`: what opens a callout, at the start of a quote. */
const calloutMarker = /\[![\w-]+\][+-]?/;
const inlinePieces = new RegExp(`${wikiLink.source}|${footnoteMark.source}`, 'g');
/** An escaped `[` or `!` right before a wiki link, which is no part of the link. */
const escapedBefore = /[![](?<=(?<!\\)(?:\\\\)*\\[![])(?=\[\[)/;
/** Pieces as the source writes them: a callout marker only at a quote's start. */
const writtenPieces = new RegExp(
  `(?!${escapedBefore.source})(?:${inlinePieces.source})|(?<=^[ \\t]*(?:>[ \\t]?)+)${calloutMarker.source}`,
  'gm',
);
/** What only literal text carries through unchanged; `<https://…>` is a link, not HTML. */
const literalSyntax =
  /\[\[|^>\s*\[!|^\s*<(?![A-Za-z][A-Za-z+.-]+:[^\s<>]*>)|^\s*:::|\$\$|\{[%{]|\[\^[^\]]{1,256}\]/m;
/** Frontmatter at a note's start; an opening `---` followed by a blank line is a divider. */
const frontmatterBlock = /^(?:---\n(?![ \t]*\n)[\s\S]*?\n---|\+\+\+\n[\s\S]*?\n\+\+\+)(?:\n|$)/;

/**
 * Parse only the Markdown body. An HTML block or fence inside the header can
 * otherwise run past the closing delimiter and swallow the body. Blanking it
 * keeps every line and offset in the original file, which the transforms read.
 */
export function remarkFrontmatter(this: Processor) {
  const parse = this.parser!;
  this.parser = (source, file) =>
    parse(
      source.replace(frontmatterBlock, (head) => head.replace(/[^\n]/g, ' ')),
      file,
    );
}

export type PieceKind = 'footnote' | 'wiki' | 'embed' | 'callout' | 'break' | 'math' | 'character';
/** The pieces a note writes itself; the others are read as written (as-written.ts). */
const notePieces = new Set<PieceKind>(['footnote', 'wiki', 'embed', 'callout']);
/** What a piece shows: its kind, and the label a reader sees. */
export function readPiece(value: string): { kind: PieceKind; label: string } {
  // A `<br>` inside a line, written back as written (as-written.ts).
  if (/^<br\s*\/?>$/i.test(value)) return { kind: 'break', label: '' };
  // Inline math shows its source, as display math does; `\$` and `&nbsp;` their character.
  if (new RegExp(`^${inlineMath.source}$`).test(value)) return { kind: 'math', label: value };
  const character = writtenCharacter(value);
  if (character !== undefined) return { kind: 'character', label: character };
  const callout = /^\[!([\w-]+)\]/.exec(value);
  if (callout) return { kind: 'callout', label: callout[1] };
  const footnote = new RegExp(`^${footnoteMark.source}$`).exec(value);
  if (footnote) return { kind: 'footnote', label: footnote[1] };
  const [, embed, target, heading, label] = new RegExp(`^${wikiLink.source}$`).exec(value) ?? [];
  return {
    kind: embed ? 'embed' : 'wiki',
    label: label || [target, heading].filter(Boolean).join(' › ') || value,
  };
}

/**
 * Pieces typed into a paragraph; a callout marker counts only where a callout opens.
 * Inline math typed, or opened and left, closes into a piece too, so it is saved as typed.
 */
export const typedPieces = new RegExp(
  `${inlinePieces.source}|${calloutMarker.source}|${inlineMath.source}`,
  'g',
);

export type Mdast = {
  type: string;
  value?: string;
  label?: string;
  children?: Mdast[];
  position?: { start: { offset?: number }; end: { offset?: number } };
  /** Where a toggle's opening and closing lines stand. */
  data?: { iroriTags?: Array<[number, number]> };
};

/** Splits a text into the pieces it writes and the text around them. */
function splitText(value: string): Mdast[] {
  const out: Mdast[] = [];
  let last = 0;
  for (const match of value.matchAll(inlinePieces)) {
    if (match.index > last) out.push({ type: 'text', value: value.slice(last, match.index) });
    out.push({ type: 'iroriInline', value: match[0] });
    last = match.index + match[0].length;
  }
  if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
  return out;
}

/**
 * Turns a block's footnote marks, wiki links and callout marker into pieces.
 * False, and the block stays literal, unless the parsed block accounts for every
 * piece the source writes, in order: an escape inside a link, or a marker past a
 * quote's first line, is not one the editor can write back.
 */
function toPieces(node: Mdast, written: string[]): boolean {
  const visit = (parent: Mdast) => {
    if (!parent.children) return;
    const first = parent.children[0]?.children?.[0];
    const marker =
      parent.type === 'blockquote' && first?.type === 'text'
        ? new RegExp(`^${calloutMarker.source}`).exec(first.value!)
        : null;
    if (marker && first) {
      first.value = first.value!.slice(marker[0].length);
      const line = parent.children[0].children!;
      // An empty text would take the marker's piece out of the page with it.
      if (!first.value) line.shift();
      line.unshift({ type: 'iroriInline', value: marker[0] });
    }
    parent.children = parent.children.flatMap((child) => {
      if (child.type === 'footnoteReference')
        return [{ type: 'iroriInline', value: `[^${child.label}]` }];
      if (child.type === 'text' && child.value) return splitText(child.value);
      visit(child);
      return [child];
    });
  };
  visit(node);
  // Code and HTML show their text as written; what looks like a piece there stays text.
  const shown: Array<{ piece?: Mdast; value: string }> = [];
  const collect = (parent: Mdast) => {
    for (const child of parent.children ?? []) {
      // Pieces read as written (a `<br>`, math) are not the pieces the note's text writes.
      if (child.type === 'iroriInline') {
        if (notePieces.has(readPiece(child.value!).kind))
          shown.push({ piece: child, value: child.value! });
      } else if (child.type === 'inlineCode' || child.type === 'code' || child.type === 'html')
        for (const [value] of (child.value ?? '').matchAll(writtenPieces)) shown.push({ value });
      else collect(child);
    }
  };
  collect(node);
  const plain = (value: string) => value.replace(/\\\|/g, '|');
  if (shown.length !== written.length) return false;
  if (shown.some(({ value }, index) => plain(value) !== plain(written[index]))) return false;
  // A table cell writes a link's `|` as `\|`; the piece keeps what is written.
  shown.forEach(({ piece }, index) => piece && (piece.value = written[index]));
  return true;
}

/** The HTML a block of its own holds, as Milkdown wraps it; an empty line is none. */
const htmlOf = ({ type, children }: Mdast) =>
  type === 'paragraph' && children?.length === 1 && children[0].type === 'html'
    ? children[0].value
    : undefined;

/** A `$$` block: from a line it opens at the margin, after an empty one, to the end of a line. */
const mathBlock = /(?<=^|\n[ \t]*\n)\$\$(?:(?!\$\$)[^])*\$\$(?=[ \t]*(?:\n[ \t]*(?:\n|$)|$))/;
/** Code, which keeps its `$$`. */
const fenced = /(^ {0,3}(`{3,}|~{3,})[^\n]*\n(?:[^]*?^ {0,3}\2[`~]*[ \t]*$|[^]*))/m;

/**
 * The source with each `$$` block made an HTML block of the same length, which a
 * parser without math keeps whole, empty lines and all. `preserveBlock` reads the
 * formula from the note's own text.
 */
export function blankMathBlocks(source: string) {
  if (!source.includes('$$')) return source;
  const blank = (text: string) =>
    text.replace(
      new RegExp(mathBlock, 'g'),
      (block) => `<?${block.slice(2, -2).replace(/[^\n]/g, 'x')}?>`,
    );
  // The pieces between fences, and every third one the marker of the fence before.
  return source
    .split(new RegExp(fenced, 'gm'))
    .map((part, index) => (index % 3 === 0 ? blank(part) : index % 3 === 1 ? part : ''))
    .join('');
}

/** The formula a block is, when it is one that was blanked. */
function mathOf(node: Mdast, raw: string) {
  const html = node.type === 'html' ? node.value : htmlOf(node);
  return html?.startsWith('<?') && raw.startsWith('$$') ? raw.trimEnd() : undefined;
}

/**
 * Makes each `<details>` of the plain form (domain/toggle.ts), with the blocks up to
 * its `</details>`, one toggle. One holding anything that would stay literal stays
 * as it is read: its tags as text, the blocks between as they are.
 */
function groupToggles(parent: Mdast, source: string) {
  if (!parent.children) return;
  const out: Mdast[] = [];
  const openers: number[] = [];
  for (const node of parent.children) {
    if (['blockquote', 'list', 'listItem'].includes(node.type)) groupToggles(node, source);
    const html = htmlOf(node)?.trim();
    if (html?.startsWith('<details') && !html.includes('</details>')) openers.push(out.length);
    else if (html === '</details>' && openers.length) {
      const at = openers.pop()!;
      const opener = out[at];
      const head = htmlOf(opener)!;
      const blocks = out.slice(at + 1);
      // Read on copies: reading a block as literal or as pieces changes it.
      const read = blocks.map((block) => preserveBlock(structuredClone(block), source));
      const start = opener.position?.start.offset;
      const end = node.position?.end.offset;
      if (
        readToggle(head) &&
        // A list item begins with its paragraph.
        !(parent.type === 'listItem' && at === 0) &&
        start !== undefined &&
        end !== undefined &&
        read.every((block) => block.type !== 'iroriLiteral' && htmlOf(block) === undefined)
      ) {
        out.splice(at, out.length - at, {
          type: 'iroriToggle',
          value: head,
          // Inside a quote or a list item the whole block is read at once.
          children: parent.type === 'root' ? read : blocks,
          position: { start: { offset: start }, end: { offset: end } },
          data: {
            iroriTags: [
              [start, opener.position!.end.offset!],
              [node.position!.start.offset!, end],
            ],
          },
        });
        continue;
      }
    }
    out.push(node);
  }
  parent.children = out;
}

/**
 * A block's text without what the editor writes for what it holds: an empty line's
 * `<br />` and a toggle's tags.
 */
function ownText(block: Mdast, source: string) {
  let text = '';
  let at = block.position?.start.offset ?? 0;
  const cut = (from: number, to: number) => {
    text += source.slice(at, from);
    at = to;
  };
  const visit = ({ type, position, children, data }: Mdast) => {
    const tags = data?.iroriTags;
    if (tags) cut(...tags[0]);
    if (type === 'paragraph' && !children?.length && position)
      cut(position.start.offset!, position.end.offset!);
    else children?.forEach(visit);
    if (tags) cut(...tags[1]);
  };
  visit(block);
  return text + source.slice(at, block.position?.end.offset ?? at);
}

/** One block as the editor reads it: as it is, with its pieces, or as its exact text. */
function preserveBlock(node: Mdast, source: string): Mdast {
  // A toggle's blocks were read one by one as it was made.
  if (node.type === 'iroriToggle') return node;
  const start = node.position?.start.offset ?? 0;
  const end = node.position?.end.offset ?? start;
  const raw = source.slice(start, end);
  const math = mathOf(node, raw);
  if (math !== undefined) return { type: 'iroriMath', value: math, position: node.position };
  // Crepe serializes empty paragraphs as HTML breaks; display document spacing.
  if (/^<br\s*\/?>(?:\s*)$/i.test(raw.trim()))
    return { type: 'paragraph', children: [], position: node.position };
  if (node.type === 'code' || !literalSyntax.test(raw)) return node;
  const own = ownText(node, source);
  if (!literalSyntax.test(own)) return node;
  // A definition, `[^name]: text`, is the editor's footnote block; its name is no piece.
  const body = node.type === 'footnoteDefinition' ? own.replace(/^\[\^[^\]\s]+\]:/, '') : own;
  const written = [...body.matchAll(writtenPieces)].map((match) => match[0]);
  if (!literalSyntax.test(body.replace(writtenPieces, '')) && toPieces(node, written)) return node;
  return { type: 'iroriLiteral', value: raw, position: node.position };
}

/**
 * The editor's reading of a document's top-level blocks. Frontmatter, and a block
 * holding Markdown the editor would rewrite (HTML, math, directives, templates),
 * stays as its exact text; footnote marks, wiki links and callout markers become
 * pieces of an editable block.
 */
export function preserveTree(tree: { children: unknown[] }, source: string) {
  const frontmatter = frontmatterBlock.exec(source)?.[0];
  groupToggles(tree as Mdast, source);
  tree.children = (tree.children as Mdast[]).flatMap((node) => {
    // Each block made here keeps its place in the text, so an unchanged one is
    // written back as that text (unchanged.ts).
    const start = node.position?.start.offset ?? 0;
    if (frontmatter && node.position && start < frontmatter.length) return [];
    return [preserveBlock(node, source)];
  });
  if (frontmatter) {
    const value = frontmatter.trimEnd();
    tree.children.unshift({
      type: 'iroriLiteral',
      value,
      position: { start: { offset: 0 }, end: { offset: value.length } },
    });
  }
}

/**
 * How a note writes its list bullets and dividers, so an edit writes new and
 * rewritten ones the same way. A note with neither yet gets `-` and `---`, as the
 * `/` list shows them.
 */
export function writingStyle(text: string): { bullet: '-' | '*' | '+'; rule: '-' | '*' | '_' } {
  const body = text.replace(frontmatterBlock, '');
  const outside = body.replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1/gm, '');
  const rule = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/m.exec(outside)?.[1];
  const bullet = /^[ \t]*([-*+])[ \t]+\S/m.exec(
    outside.replace(/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, ''),
  )?.[1];
  return {
    bullet: (bullet ?? '-') as '-' | '*' | '+',
    rule: (rule ?? '-') as '-' | '*' | '_',
  };
}
