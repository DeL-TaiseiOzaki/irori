import type { Node } from '@milkdown/kit/prose/model';

/*
 * An edit rewrites the block it is in, not the note. Milkdown serializes the whole
 * document on every change, so typing one character rewrote every block in the
 * serializer's own style: setext headings, `1)` lists, entities, escapes, fence
 * lengths and emphasis order changed far from the edit. Here a top-level block that
 * is still what the note opened with is written back as the text it was read from;
 * only the blocks an edit touched are serialized.
 */

export type Range = { start: number; end: number };
type Positioned = {
  type: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
};

/** What each top-level Markdown block becomes in the editor's document. */
const becomes: Record<string, string[]> = {
  paragraph: ['paragraph'],
  'image-block': ['image-block', 'page_block'],
  heading: ['heading'],
  code: ['code_block'],
  list: ['bullet_list', 'ordered_list'],
  blockquote: ['blockquote'],
  thematicBreak: ['hr'],
  table: ['table'],
  footnoteDefinition: ['footnote_definition'],
  iroriLiteral: ['irori_literal'],
  iroriToggle: ['toggle'],
  iroriMath: ['math_block'],
};

/** Whether a block's letters and digits appear, in order, in the text it is said to come from. */
function plausible(node: Node, text: string) {
  const letters = node.textContent.match(/[\p{L}\p{N}]/gu)?.slice(0, 32) ?? [];
  let at = 0;
  for (const letter of letters) {
    at = text.indexOf(letter, at) + 1;
    if (!at) return false;
  }
  return true;
}

const rangeOf = (node: Positioned): Range | undefined => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined || end <= start ? undefined : { start, end };
};

/**
 * Where each top-level block of the opened document stands in the note's text,
 * from the Markdown tree the editor read it from; undefined for a block whose
 * place is not known. Undefined altogether when the tree and the document do not
 * line up block for block, so nothing is written from a wrong place.
 */
export function openedBlocks(tree: { children: Positioned[] }, doc: Node, source: string) {
  const blocks = tree.children;
  if (blocks.length !== doc.childCount) return undefined;
  for (let index = 0; index < blocks.length; index++)
    if (!becomes[blocks[index].type]?.includes(doc.child(index).type.name)) return undefined;
  const known = blocks.map(rangeOf);
  let written = 0;
  return known.map((range, index) => {
    if (!range) {
      // A block a plugin made without a position (an image alone on its line) is
      // what lies between its neighbours.
      const from = index === 0 ? 0 : known[index - 1]?.end;
      const to = index === blocks.length - 1 ? source.length : known[index + 1]?.start;
      if (from === undefined || to === undefined) return undefined;
      const text = source.slice(from, to);
      const start = from + text.length - text.trimStart().length;
      const end = to - (text.length - text.trimEnd().length);
      range = end > start ? { start, end } : undefined;
    }
    if (!range) return undefined;
    // The tree begins a block after its indentation, which the lines below it go by.
    const indent = /[ \t]*$/.exec(source.slice(written, range.start))![0].length;
    const start = Math.max(written, range.start - indent);
    if (start >= range.end || !plausible(doc.child(index), source.slice(start, range.end)))
      return undefined;
    written = range.end;
    return { start, end: range.end };
  });
}

/** Blocks that take in what stands indented below them. */
const open = new Set(['bullet_list', 'ordered_list', 'footnote_definition']);
const mayJoin = (before: Node, after: Node) =>
  open.has(before.type.name) && (open.has(after.type.name) || after.type.name === 'code_block');
const isList = (node: Node) => /_list$/.test(node.type.name);
/** Far enough in to be in the list item above; one space is not. */
const inItem = /^(?: {2}| ?\t)/;
const markerOf = (text: string) => {
  const [, bullet, number] = /^[ \t]*(?:([-*+])|\d+([.)]))/.exec(text) ?? [];
  return bullet ?? number;
};
/** Whether the text of a block set below another's would be read as a part of that one. */
function runsOn(above: string | undefined, below: string | undefined, before: Node, after: Node) {
  if (below === undefined) return true;
  if (!isList(before)) return /^(?: {4}| {0,3}\t)/.test(below);
  if (inItem.test(below)) return true;
  if (before.type !== after.type) return false;
  return above === undefined || markerOf(above) === markerOf(below);
}

/** Serializes top-level blocks together, as the editor writes a document of them. */
type Serialize = (nodes: Node[]) => string;

/** A block's words, line by line, with an image or a piece as the text it stands for. */
export function wordsOf(block: Node) {
  const leaf = ({ attrs }: Node) =>
    String(attrs.value ?? (attrs.src ? `![${attrs.alt ?? ''}](${attrs.src})` : '\n'));
  return block.isLeaf ? leaf(block) : block.textBetween(0, block.content.size, '\n', leaf);
}

/**
 * Writes blocks together. One the serializer fails on is written as its words alone, and
 * `failed` hears why: what a person writes always reaches the note's text.
 */
export function writeBlocks(
  nodes: Node[],
  serialize: Serialize,
  failed?: (error: unknown) => void,
): string {
  try {
    return serialize(nodes).replace(/\n+$/, '');
  } catch (error) {
    if (nodes.length > 1)
      return nodes.map((node) => writeBlocks([node], serialize, failed)).join('\n\n');
    failed?.(error);
    return wordsOf(nodes[0]).trim();
  }
}

/** Writes documents edited from an opened one, keeping the text of blocks still as opened. */
export class Unchanged {
  private readonly known = new Map<Node, number>();
  private written?: Map<string | undefined, number[]>;
  constructor(
    private readonly opened: Node,
    private readonly source: string,
    private readonly blocks: Array<Range | undefined>,
    private readonly serialize: Serialize,
    /** Hears why a block is written as its words alone. */
    private readonly failed?: (error: unknown) => void,
  ) {
    opened.forEach((node, _offset, index) => {
      if (blocks[index] && !this.known.has(node)) this.known.set(node, index);
    });
  }

  /** A block written alone, to compare; undefined for one that cannot be. */
  private alone(node: Node) {
    try {
      return this.serialize([node]).replace(/\n+$/, '');
    } catch {
      return undefined;
    }
  }

  /** Which opened block a block is: the same node, or one written the same way. */
  private find(node: Node, previous: number, last: boolean) {
    const same = this.known.get(node);
    if (same !== undefined) return same;
    if (!this.written) {
      this.written = new Map();
      this.opened.forEach((block, _offset, index) => {
        if (!this.blocks[index]) return;
        const text = this.alone(block);
        this.written!.set(text, [...(this.written!.get(text) ?? []), index]);
      });
      this.written.delete(undefined);
    }
    const text = this.alone(node);
    const found = this.written.get(text);
    if (!found) return -1;
    // The empty line the page ends in is no line of spaces from further up, though
    // both write nothing: it is only the one the note opened with as its last.
    if (last && !text) {
      const end = this.opened.childCount - 1;
      return found.includes(end) ? end : -1;
    }
    return found.includes(previous + 1) ? previous + 1 : found[0];
  }

  write(doc: Node) {
    const nodes = childrenOf(doc);
    if (doc.type !== this.opened.type) return writeBlocks(nodes, this.serialize, this.failed);
    const from: number[] = [];
    nodes.forEach((node, index) =>
      from.push(this.find(node, from.at(-1) ?? -1, index === nodes.length - 1)),
    );
    // Blocks that now meet when they did not, and would be read as one (a list after a
    // list), are serialized together, so the serializer keeps them apart.
    const adjacent = (index: number) =>
      from[index - 1] >= 0 && from[index] >= 0 && from[index] === from[index - 1] + 1;
    /** A block's text; not known for a list whose marker the list above it decides. */
    const textOf = (index: number) => {
      const range = this.blocks[from[index]];
      if (range) return this.source.slice(range.start, range.end);
      const follows = index > 0 && from[index - 1] < 0 && isList(nodes[index - 1]);
      return follows && isList(nodes[index]) ? undefined : this.alone(nodes[index]);
    };
    for (let changed = true; changed;) {
      changed = false;
      for (let index = 1; index < nodes.length; index++)
        if (
          (from[index - 1] >= 0 || from[index] >= 0) &&
          !adjacent(index) &&
          mayJoin(nodes[index - 1], nodes[index]) &&
          runsOn(textOf(index - 1), textOf(index), nodes[index - 1], nodes[index])
        ) {
          from[index - 1] = from[index] = -1;
          changed = true;
        }
    }
    const parts: Array<{ text: string; from: number; nodes: Node[] }> = [];
    for (let index = 0; index < nodes.length;) {
      let end = index + 1;
      let text: string;
      if (from[index] >= 0) {
        const range = this.blocks[from[index]]!;
        text = this.source.slice(range.start, range.end);
      } else {
        while (end < nodes.length && from[end] < 0) end++;
        text = writeBlocks(nodes.slice(index, end), this.serialize, this.failed);
      }
      if (text) parts.push({ text, from: from[index], nodes: nodes.slice(index, end) });
      index = end;
    }
    let out = '';
    let last: (typeof parts)[number] | undefined;
    for (const part of parts) {
      if (!last) {
        if (part.from === 0) out = this.source.slice(0, this.blocks[0]!.start);
      } else if (last.from >= 0 && part.from === last.from + 1)
        out += this.source.slice(this.blocks[last.from]!.end, this.blocks[part.from]!.start);
      else {
        out += '\n\n';
        // Below a list it was not below before, an indented block would be in its last item.
        if (isList(last.nodes[last.nodes.length - 1]) && inItem.test(part.text))
          part.text = part.text.trimStart();
      }
      out += part.text;
      last = part;
    }
    return out ? `${out}\n` : '';
  }
}

export function childrenOf(doc: Node) {
  const nodes: Node[] = [];
  doc.forEach((node) => nodes.push(node));
  return nodes;
}
