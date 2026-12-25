/*
 * What the rich editor reads from a note before Milkdown's own Markdown plugins do,
 * so that what it writes back is what the note says, as the note says it. Milkdown
 * folds reference links into inline links and drops their definitions, and removes
 * every `<br>` it finds; here a reference link stays one, its definition stays
 * literal text, and a `<br>` inside a line is a piece written back as it is. So
 * are inline math (`$a_1$`, which Markdown without math reads as text and
 * emphasis) and a character written as an escape or a reference (`\$`, `&nbsp;`),
 * which the text no longer shows. A heading, list, task or code block also notes
 * how it was written, so that an edit inside it keeps its markers.
 */

type Point = { offset?: number };
export type WrittenNode = {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  alt?: string | null;
  label?: string | null;
  identifier?: string;
  referenceType?: string;
  ordered?: boolean | null;
  checked?: boolean | null;
  children?: WrittenNode[];
  position?: { start: Point; end: Point };
  data?: Record<string, unknown>;
};

/** How a reference link or image was written, so it is written so again. */
export interface WrittenReference {
  identifier: string;
  label: string;
  referenceType: string;
  url: string;
  title: string | null;
}

/**
 * How a heading, list, task or code block was written, as the writer's options
 * for that block (writing.ts): a setext or closed heading, a list's marker and
 * numbering, a task's `[X]`, a code block indented or fenced with `~~~` or a
 * longer fence.
 */
export interface WrittenStyle {
  setext?: boolean;
  closeAtx?: boolean;
  bullet?: '-' | '*' | '+';
  bulletOrdered?: '.' | ')';
  incrementListMarker?: boolean;
  fences?: boolean;
  fence?: '`' | '~';
  fenceLength?: number;
  checked?: 'X';
}

/** Blocks that hold blocks: HTML there is a block of its own, not part of a line. */
const blockParents = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);
/** An HTML line break, as Crepe also writes an empty line. */
export const htmlBreak = /^<br\s*\/?>$/i;
/** Whether a `<br />` in `parent` is an empty line: a block of its own, or all of a task or a cell. */
const isEmptyLine = (parent: WrittenNode) =>
  blockParents.has(parent.type) || parent.children!.length === 1;

const span = (node: WrittenNode) => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? undefined : { start, end };
};

function styleOf(node: WrittenNode, source: string): WrittenStyle | undefined {
  const at = span(node);
  if (!at) return undefined;
  const text = source.slice(at.start, at.end);
  switch (node.type) {
    case 'heading':
      return /^[ \t]*#/.test(text)
        ? { setext: false, closeAtx: /[ \t]#+[ \t]*$/.test(text.split('\n')[0]) }
        : { setext: true };
    case 'list': {
      const items = (node.children ?? []).map((item) => {
        const of = span(item);
        return of ? source.slice(of.start, of.end) : '';
      });
      if (!node.ordered) {
        const bullet = /^[ \t]*([-*+])/.exec(items[0] ?? '')?.[1];
        return bullet ? { bullet: bullet as WrittenStyle['bullet'] } : undefined;
      }
      const marks = items.map((item) => /^[ \t]*(\d+)([.)])/.exec(item));
      if (!marks[0]) return undefined;
      const numbers = marks.map((mark) => mark?.[1]);
      return {
        bulletOrdered: marks[0][2] as WrittenStyle['bulletOrdered'],
        // `1.` on every item stays so; any other numbering counts up from the first.
        incrementListMarker: numbers.length < 2 || numbers.some((n) => n !== numbers[0]),
      };
    }
    case 'listItem':
      return node.checked === true && /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[X\]/.test(text)
        ? { checked: 'X' }
        : undefined;
    case 'code': {
      const fence = /^[ \t]*(`{3,}|~{3,})/.exec(text)?.[1];
      return fence
        ? { fences: true, fence: fence[0] as '`' | '~', fenceLength: fence.length }
        : { fences: false };
    }
  }
  return undefined;
}

/** Marks one of which can stand directly inside another around the same text. */
const nesting = new Set(['emphasis', 'strong', 'delete', 'highlight']);

/** Decodes a named character reference (`&copy;`), as the Markdown parser reads it. */
export type DecodeReference = (reference: string) => string;

/**
 * Inline math by the rule replies use (domain/reply-math.ts): no space inside either
 * `$`, no letter or digit against it outside, so `$HOME/$USER` stays words.
 */
export const inlineMath =
  /(?<![\\$A-Za-z0-9])\$(?![\s$])(?:\\.|[^$\\\n]){0,1000}?(?<=[^\s\\])\$(?![A-Za-z0-9$])/g;
const escape = /^\\[!-/:-@[-`{-~]/;
const reference = /^&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|[A-Za-z][A-Za-z0-9]{1,31});/;

function numeric(code: number) {
  // As CommonMark reads them: a code that is no character reads as U+FFFD.
  const none =
    code < 9 ||
    code === 11 ||
    (code > 13 && code < 32) ||
    (code > 126 && code < 160) ||
    (code > 55_295 && code < 57_344) ||
    (code & 65_535) === 65_535 ||
    (code & 65_535) === 65_534 ||
    code > 1_114_111;
  return none ? '\uFFFD' : String.fromCodePoint(code);
}

/** What a character written as an escape or a reference shows; a name shows as written. */
export function writtenCharacter(written: string) {
  if (escape.test(written) && written.length === 2) return written[1];
  const [whole, decimal, hex] = reference.exec(written) ?? [];
  if (whole !== written) return undefined;
  if (decimal) return numeric(Number(decimal));
  if (hex) return numeric(parseInt(hex, 16));
  return written;
}

/** What a character reference reads as; a name the parser does not know reads as itself. */
function referenced(written: string, decode: DecodeReference) {
  const [, decimal, hex] = reference.exec(written) ?? [];
  if (decimal) return numeric(Number(decimal));
  if (hex) return numeric(parseInt(hex, 16));
  return decode(written);
}

/**
 * A stretch of a text node: plain text, a character written otherwise (`piece`,
 * `size` characters of the value), or source only.
 */
type Part = { from: number; to: number; at: number; text?: string; piece?: string; size?: number };

/**
 * Lines a text node's value up with the source it was read from (`from` and `to`
 * are offsets in `written`, `at` in the value): escapes and character references
 * are pieces, and the markers that start a quote's or list's next line are source
 * only. Undefined when the two do not line up.
 */
export function align(
  value: string,
  written: string,
  decode: DecodeReference = (reference) => reference,
) {
  const parts: Part[] = [];
  let i = 0;
  let j = 0;
  const add = (part: Part) => {
    const last = parts.at(-1);
    if (part.text !== undefined && last?.text !== undefined && last.to === part.from) {
      last.to = part.to;
      last.text += part.text;
    } else parts.push(part);
  };
  while (i < written.length || j < value.length) {
    const rest = written.slice(i, i + 40);
    const escaped = escape.exec(rest)?.[0];
    const ref = reference.exec(rest)?.[0];
    const decoded = ref ? referenced(ref, decode) : undefined;
    if (escaped && value[j] === escaped[1]) {
      parts.push({ from: i, to: i + 2, at: j, piece: escaped, size: 1 });
      i += 2;
      j += 1;
    } else if (ref && decoded && decoded !== ref && value.startsWith(decoded, j)) {
      parts.push({ from: i, to: i + ref.length, at: j, piece: ref, size: decoded.length });
      i += ref.length;
      j += decoded.length;
    } else if (i < written.length && written[i] === value[j]) {
      add({ from: i, to: i + 1, at: j, text: value[j] });
      i++;
      j++;
      // A quote's `>` and a list item's indent start the next line in the source only.
      if (value[j - 1] === '\n') {
        const start = i;
        while (i < written.length && /[ \t>]/.test(written[i]) && written[i] !== value[j]) i++;
        if (i > start) parts.push({ from: start, to: i, at: j });
      }
    } else if (value[j] === '\n' && /[ \t]/.test(written[i] ?? '')) {
      // Spaces at a line's end are not part of the text.
      parts.push({ from: i, to: i + 1, at: j });
      i++;
    } else return undefined;
  }
  return parts;
}

/** The value offset where a source offset falls, if it falls in plain text or between parts. */
function valueAt(parts: Part[], offset: number) {
  for (const part of parts) {
    if (offset === part.from) return part.at;
    if (part.text !== undefined && offset > part.from && offset < part.to)
      return part.at + offset - part.from;
  }
  const last = parts.at(-1);
  return last && offset === last.to ? last.at + (last.text?.length ?? last.size ?? 0) : undefined;
}

/** A text node's value as text and character pieces. */
function characters(parts: Part[], value: string): WrittenNode[] {
  const out: WrittenNode[] = [];
  let start = 0;
  for (const part of parts) {
    if (part.piece === undefined) continue;
    if (part.at > start) out.push({ type: 'text', value: value.slice(start, part.at) });
    out.push({ type: 'iroriInline', value: part.piece });
    start = part.at + part.size!;
  }
  if (start < value.length) out.push({ type: 'text', value: value.slice(start) });
  return out;
}

/** What Markdown makes of emphasis characters inside inline math. */
const formatting = new Set(['text', 'emphasis', 'strong', 'delete']);

/**
 * A span's text as written: inline math becomes one piece, from a `$` in one text
 * node to a `$` in the same or a later one (across what Markdown read as emphasis
 * inside it), and a character written as an escape or a reference becomes one.
 */
function writtenText(parent: WrittenNode, source: string, decode: DecodeReference) {
  const aligned = new Map<WrittenNode, Part[] | undefined>();
  const partsOf = (node: WrittenNode) => {
    if (!aligned.has(node)) {
      const at = span(node);
      aligned.set(
        node,
        node.type === 'text' && at && node.value !== undefined
          ? align(node.value, source.slice(at.start, at.end), decode)
          : undefined,
      );
    }
    return aligned.get(node);
  };
  const text = (value: string, start: number, end: number): WrittenNode[] =>
    value
      ? [{ type: 'text', value, position: { start: { offset: start }, end: { offset: end } } }]
      : [];
  let children = parent.children!;
  const first = span(children[0]);
  const last = span(children.at(-1)!);
  if (first && last)
    for (const match of source.slice(first.start, last.end).matchAll(inlineMath)) {
      const from = first.start + match.index;
      const to = from + match[0].length;
      const a = children.findIndex((child) => {
        const at = span(child);
        return at && at.start <= from && from < at.end;
      });
      const b = children.findIndex((child) => {
        const at = span(child);
        return at && at.start < to && to <= at.end;
      });
      if (a < 0 || b < a || !children.slice(a, b + 1).every((child) => formatting.has(child.type)))
        continue;
      const [opening, closing] = [children[a], children[b]];
      const [start, end] = [span(opening)!, span(closing)!];
      const before = partsOf(opening) && valueAt(partsOf(opening)!, from - start.start);
      const after = partsOf(closing) && valueAt(partsOf(closing)!, to - end.start);
      if (opening.type !== 'text' || closing.type !== 'text' || before == null || after == null)
        continue;
      children = [
        ...children.slice(0, a),
        ...text(opening.value!.slice(0, before), start.start, from),
        {
          type: 'iroriInline',
          value: match[0],
          position: { start: { offset: from }, end: { offset: to } },
        },
        ...text(closing.value!.slice(after), to, end.end),
        ...children.slice(b + 1),
      ];
    }
  parent.children = children.flatMap((child) => {
    const parts = partsOf(child);
    return parts?.some((part) => part.piece) ? characters(parts, child.value!) : [child];
  });
}

/**
 * `==marked==` as Obsidian reads it: no space inside either `==` and no longer run
 * of `=`. It may hold other formatting, so it is matched across a line's parts; one
 * inside a `[[link]]` is the link's own.
 */
export function markHighlights(parent: WrittenNode) {
  // The line as text and the places a `==` stands.
  const parts: Array<WrittenNode | { open: boolean; close: boolean }> = [];
  const children = parent.children!;
  children.forEach((child, index) => {
    if (child.type !== 'text' || !child.value?.includes('==')) return parts.push(child);
    const value = child.value;
    const links = [...value.matchAll(/\[\[[^\]]{0,512}\]\]/g)];
    let from = 0;
    for (const { index: at } of value.matchAll(/(?<!=)==(?!=)/g)) {
      if (links.some((link) => at > link.index && at < link.index + link[0].length)) continue;
      const before = at ? value[at - 1] : index ? 'x' : ' ';
      const after = value[at + 2] ?? (index < children.length - 1 ? 'x' : ' ');
      if (at > from) parts.push({ type: 'text', value: value.slice(from, at) });
      parts.push({ open: !/\s/.test(after), close: !/\s/.test(before) });
      from = at + 2;
    }
    if (from === 0) parts.push(child);
    else if (from < value.length) parts.push({ type: 'text', value: value.slice(from) });
  });
  if (parts.every((part) => 'type' in part)) return;
  const out: WrittenNode[] = [];
  const text = (value: string) => {
    const last = out.at(-1);
    if (last?.type === 'text') out[out.length - 1] = { type: 'text', value: last.value + value };
    else out.push({ type: 'text', value });
  };
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if ('type' in part) {
      if (part.type === 'text') text(part.value!);
      else out.push(part);
      continue;
    }
    const end = part.open
      ? parts.findIndex((other, at) => at > index + 1 && !('type' in other) && other.close)
      : -1;
    if (end < 0) text('==');
    else {
      const inside = parts
        .slice(index + 1, end)
        .map((other): WrittenNode => ('type' in other ? other : { type: 'text', value: '==' }));
      const [only] = inside;
      out.push({ type: 'highlight', children: inside });
      // Which of two marks around the same text was written outside is kept.
      if (inside.length === 1 && nesting.has(only.type))
        only.data = { ...only.data, iroriWithin: 'highlight' };
      index = end;
    }
  }
  if (nesting.has(parent.type) && out.length === 1 && out[0].type === 'highlight')
    out[0].data = { ...out[0].data, iroriWithin: parent.type };
  parent.children = out;
}

/** Gives every row of a table as many cells as the longest has: a short one lacks its last. */
function fillRows(rows: WrittenNode[]) {
  const width = Math.max(...rows.map((row) => row.children!.length));
  for (const { children } of rows)
    while (children!.length < width) children!.push({ type: 'tableCell', children: [] });
}

/**
 * Reads a parsed note as written. Runs on the tree remark-parse makes, before
 * Milkdown's plugins: definitions become literal blocks, references keep their
 * form, a `<br>` inside a line becomes a piece, a bare URL is marked as bare and
 * a heading, list, task or code block carries its `WrittenStyle` in `data`, and
 * emphasis directly inside other emphasis the type it stands in (`iroriWithin`).
 */
export function readAsWritten(
  tree: WrittenNode,
  source: string,
  decode: DecodeReference = (written) => written,
) {
  const definitions = new Map<string, WrittenNode>();
  const collect = (node: WrittenNode) => {
    if (node.type === 'definition' && node.identifier && !definitions.has(node.identifier))
      definitions.set(node.identifier, node);
    node.children?.forEach(collect);
  };
  collect(tree);

  const visit = (parent: WrittenNode) => {
    if (!parent.children) return;
    if (parent.type === 'table') fillRows(parent.children);
    const out: WrittenNode[] = [];
    for (const node of parent.children) {
      const at = span(node);
      const above = out.length ? span(out[out.length - 1]) : undefined;
      if (at && above && at.start < above.end) {
        // An underlined heading right below definitions is said to begin with them.
        at.start = above.end + /^\s*/.exec(source.slice(above.end, at.end))![0].length;
        node.position = { start: { offset: at.start }, end: { offset: at.end } };
      }
      if (node.type === 'definition') {
        // Consecutive definitions at the top level are one literal block, as written.
        const previous = out.at(-1);
        const run = previous?.data?.iroriDefinitions ? span(previous) : undefined;
        if (parent.type === 'root' && at && run) {
          previous!.value = source.slice(run.start, at.end);
          previous!.position = { start: { offset: run.start }, end: { offset: at.end } };
          continue;
        }
        const raw = at ? source.slice(at.start, at.end) : '';
        // A definition spread over lines inside a quote or list carries their markers.
        if (at && (parent.type === 'root' || !raw.includes('\n'))) {
          out.push({
            type: 'iroriLiteral',
            value: raw,
            position: node.position,
            data: { iroriDefinitions: true },
          });
          continue;
        }
      } else if (node.type === 'linkReference' || node.type === 'imageReference') {
        const definition = node.identifier ? definitions.get(node.identifier) : undefined;
        if (definition) {
          const reference: WrittenReference = {
            identifier: node.identifier!,
            label: node.label ?? node.identifier!,
            referenceType: node.referenceType ?? 'full',
            url: definition.url ?? '',
            title: definition.title ?? null,
          };
          const written: WrittenNode =
            node.type === 'imageReference'
              ? { type: 'image', url: reference.url, title: reference.title, alt: node.alt }
              : { type: 'link', url: reference.url, title: reference.title };
          written.children = node.children;
          written.position = node.position;
          written.data = { ...node.data, iroriReference: reference };
          visit(written);
          out.push(written);
          continue;
        }
      } else if (node.type === 'html' && node.value === '<br />' && isEmptyLine(parent)) {
        // Milkdown drops it from a footnote, and reads it as the empty line it is elsewhere.
        if (blockParents.has(parent.type)) {
          out.push({ type: 'paragraph', children: [], position: node.position });
          continue;
        }
      } else if (
        node.type === 'html' &&
        !blockParents.has(parent.type) &&
        htmlBreak.test(node.value ?? '')
      ) {
        out.push({ type: 'iroriInline', value: node.value, position: node.position });
        continue;
      } else if (node.type === 'link' && at) {
        // A URL written bare (GFM's autolink literal) is written bare again.
        const first = source.charAt(at.start);
        if (first !== '<' && first !== '[') node.data = { ...node.data, iroriBare: true };
      }
      const style = styleOf(node, source);
      if (style) node.data = { ...node.data, iroriWritten: style };
      // `**_x_**` and `_**x**_` are one text with two marks: which was outside is kept.
      if (nesting.has(node.type) && nesting.has(parent.type) && parent.children.length === 1)
        node.data = { ...node.data, iroriWithin: parent.type };
      visit(node);
      out.push(node);
    }
    parent.children = out;
    // A bare URL is written from its text, which stays one text.
    if (out.some((child) => child.type === 'text') && !parent.data?.iroriBare) {
      writtenText(parent, source, decode);
      // `<https://…>` is its address, as a bare one is.
      if (!(parent.type === 'link' && source[parent.position?.start.offset ?? -1] === '<'))
        markHighlights(parent);
    }
  };
  visit(tree);
}
