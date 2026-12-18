/*
 * What the rich editor reads from a note before Milkdown's own Markdown plugins do,
 * so that what it writes back is what the note says, as the note says it. Milkdown
 * folds reference links into inline links and drops their definitions, and removes
 * every `<br>` it finds; here a reference link stays one, its definition stays
 * literal text, and a `<br>` inside a line is a piece written back as it is. A
 * heading, list, task or code block also notes how it was written, so that an
 * edit inside it keeps its markers.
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
const nesting = new Set(['emphasis', 'strong', 'delete']);

/**
 * Reads a parsed note as written. Runs on the tree remark-parse makes, before
 * Milkdown's plugins: definitions become literal blocks, references keep their
 * form, a `<br>` inside a line becomes a piece, a bare URL is marked as bare and
 * a heading, list, task or code block carries its `WrittenStyle` in `data`, and
 * emphasis directly inside other emphasis the type it stands in (`iroriWithin`).
 */
export function readAsWritten(tree: WrittenNode, source: string) {
  const definitions = new Map<string, WrittenNode>();
  const collect = (node: WrittenNode) => {
    if (node.type === 'definition' && node.identifier && !definitions.has(node.identifier))
      definitions.set(node.identifier, node);
    node.children?.forEach(collect);
  };
  collect(tree);

  const visit = (parent: WrittenNode) => {
    if (!parent.children) return;
    const out: WrittenNode[] = [];
    for (const node of parent.children) {
      const at = span(node);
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
  };
  visit(tree);
}
