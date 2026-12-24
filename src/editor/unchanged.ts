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
  'image-block': ['image-block'],
  heading: ['heading'],
  code: ['code_block'],
  list: ['bullet_list', 'ordered_list'],
  blockquote: ['blockquote'],
  thematicBreak: ['hr'],
  table: ['table'],
  footnoteDefinition: ['footnote_definition'],
  iroriLiteral: ['irori_literal'],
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
    return range && plausible(doc.child(index), source.slice(range.start, range.end))
      ? range
      : undefined;
  });
}

/** Blocks whose neighbour after them can join them when the text between changes. */
const open = new Set(['bullet_list', 'ordered_list', 'footnote_definition']);
const joins = (before: Node, after: Node) =>
  open.has(before.type.name) && (open.has(after.type.name) || after.type.name === 'code_block');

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
    // Blocks that now meet when they did not, and could join (a list after a list),
    // are serialized together, so the serializer keeps them apart.
    const adjacent = (index: number) =>
      from[index - 1] >= 0 && from[index] >= 0 && from[index] === from[index - 1] + 1;
    for (let changed = true; changed;) {
      changed = false;
      for (let index = 1; index < nodes.length; index++)
        if (
          (from[index - 1] >= 0 || from[index] >= 0) &&
          !adjacent(index) &&
          joins(nodes[index - 1], nodes[index])
        ) {
          from[index - 1] = from[index] = -1;
          changed = true;
        }
    }
    const parts: Array<{ text: string; from: number }> = [];
    for (let index = 0; index < nodes.length;) {
      if (from[index] >= 0) {
        const range = this.blocks[from[index]]!;
        parts.push({ text: this.source.slice(range.start, range.end), from: from[index] });
        index++;
        continue;
      }
      let end = index;
      while (end < nodes.length && from[end] < 0) end++;
      const text = writeBlocks(nodes.slice(index, end), this.serialize, this.failed);
      parts.push({ text, from: -1 });
      index = end;
    }
    let out = '';
    let last: { text: string; from: number } | undefined;
    for (const part of parts) {
      if (!part.text) continue;
      if (!last) {
        if (part.from === 0) out = this.source.slice(0, this.blocks[0]!.start);
      } else if (last.from >= 0 && part.from === last.from + 1)
        out += this.source.slice(this.blocks[last.from]!.end, this.blocks[part.from]!.start);
      else out += '\n\n';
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
