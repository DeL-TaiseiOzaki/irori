import type { WrittenNode, WrittenStyle } from './as-written';

/*
 * How the rich editor writes text back to Markdown. remark-stringify escapes every
 * character that could start Markdown anywhere, so an edit wrote `snake\_case`,
 * `\#tag` and `&#x20;` where the note had none. Here a character is escaped only
 * where Markdown would read it as syntax, a heading, list or code block is written
 * as it was, and new ones in the style the note already uses.
 */

/** One of mdast-util-to-markdown's `unsafe` patterns. */
export interface Unsafe {
  character: string;
  before?: string | null;
  after?: string | null;
  atBreak?: boolean | null;
  inConstruct?: string | string[] | null;
  notInConstruct?: string | string[] | null;
  /** The expression the library makes of a pattern the first time it uses it, and keeps here. */
  _compiled?: unknown;
}

/** The part of mdast-util-to-markdown's state the writers here use. */
export interface WriterState {
  unsafe: Unsafe[];
  stack: string[];
  safe: (value: string, config: WriterInfo & { encode?: string[] }) => string;
  handle: (node: WriterNode, parent: unknown, state: WriterState, info: WriterInfo) => string;
  options: object;
  handlers: object;
  containerFlow(parent: never, info: never): string;
  containerPhrasing(parent: never, info: never): string;
}
export interface WriterInfo {
  before: string;
  after: string;
}
export type WriterNode = {
  type: string;
  value?: string;
  url?: string;
  checked?: boolean | null;
  children?: WriterNode[];
  data?: { iroriWritten?: WrittenStyle; iroriWithin?: string };
};
type Handle = (node: WriterNode, parent: unknown, state: WriterState, info: WriterInfo) => string;

/**
 * Letters and digits an underscore can stand between without starting or ending
 * emphasis (CommonMark's intraword rule): Latin, Greek, Cyrillic, kana, CJK and
 * Hangul. Anything else counts as a boundary, where an underscore is escaped.
 */
const word =
  'A-Za-z0-9\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u0391-\\u03A9\\u03B1-\\u03C9' +
  '\\u0400-\\u0481\\u048A-\\u052F\\u3041-\\u3096\\u309D-\\u309F\\u30A1-\\u30FA\\u30FC-\\u30FF' +
  '\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7A3\\uF900-\\uFAFF\\uFF10-\\uFF19\\uFF21-\\uFF3A' +
  '\\uFF41-\\uFF5A\\uFF66-\\uFF9F';

const inPhrasing = (pattern: Unsafe) =>
  !pattern.atBreak &&
  ([] as string[]).concat(pattern.inConstruct ?? []).includes('phrasing') &&
  pattern.before == null;

/**
 * After a `[`: what makes it a link, a reference, a definition or a footnote mark
 * (`](`, `][`, `]:`, `[^`, `[[`). A note's own definitions make any `[label]` a
 * link, so in a note with definitions every `[` stays escaped.
 */
const linking = '(?=[^]*?\\][(\\[:]|[\\^\\[])';

/** The patterns that stand for one of remark-stringify's, narrowed to where it matters. */
function narrow(pattern: Unsafe, brackets: boolean): Unsafe[] {
  const { character, atBreak, after, before } = pattern;
  // `[ ] not a task`, `[draft]`: a bracket alone opens nothing.
  if (character === '[' && brackets && after == null && before == null) {
    const constructs = ([] as string[]).concat(pattern.inConstruct ?? []);
    if (atBreak)
      return [
        { ...pattern, after: linking },
        // `[ ]` and `[x]` start a task at the start of a list item.
        { ...pattern, inConstruct: 'listItem', after: '(?=[ \\txX]\\])' },
      ];
    if (constructs.includes('phrasing'))
      return [
        { ...pattern, after: linking },
        // Inside a link's text a bracket stays escaped, as remark-stringify writes it.
        ...(constructs.some((name) => name !== 'phrasing')
          ? [{ ...pattern, inConstruct: constructs.filter((name) => name !== 'phrasing') }]
          : []),
      ];
  }
  // `snake_case`: an underscore between letters never opens or closes emphasis.
  if (character === '_' && inPhrasing(pattern) && after == null)
    return [
      { ...pattern, before: `^|[^${word}]` },
      { ...pattern, after: `$|[^${word}]` },
    ];
  // `#tag` and `#1` start no heading: only one to six `#` followed by a space do.
  if (character === '#' && atBreak && after == null && before == null)
    return [{ ...pattern, after: '#{0,5}(?:[ \\t\\r\\n]|$)' }];
  // `F#` ends a heading as written: only `#` after a space closes one.
  if (character === '#' && pattern.inConstruct === 'headingAtx' && before == null)
    return [{ ...pattern, before: '(?:^|[ \\t])#*' }];
  // `==highlight==` underlines nothing: a setext underline is a line of `=` alone.
  if (character === '=' && atBreak && after == null)
    return [{ ...pattern, after: '=*[ \\t]*(?:[\\r\\n]|$)' }];
  // `a<b` opens no tag: HTML and autolinks need a `>` after them.
  if (character === '<' && inPhrasing(pattern) && after === '[!/?A-Za-z]')
    return [{ ...pattern, after: '(?=[!/?A-Za-z][^]*>)' }];
  // `10:00~12:00`: one tilde strikes nothing through; only two do.
  if (character === '~' && inPhrasing(pattern) && after == null)
    return [
      { ...pattern, before: '~' },
      { ...pattern, after: '~' },
    ];
  return [pattern];
}

const narrowed = [new WeakMap<Unsafe, Unsafe[]>(), new WeakMap<Unsafe, Unsafe[]>()];
const narrowedLists = [new WeakMap<Unsafe[], Unsafe[]>(), new WeakMap<Unsafe[], Unsafe[]>()];
/**
 * remark-stringify's patterns, each narrowed once (patterns keep their compiled
 * form, so one already used is narrowed without it: the expression of the whole
 * pattern does not fit a narrower one, and the writer fails on it); `brackets`
 * narrows `[` too, for a note without definitions.
 */
export function narrowUnsafe(patterns: Unsafe[], brackets = false): Unsafe[] {
  const lists = narrowedLists[Number(brackets)];
  let list = lists.get(patterns);
  if (!list) {
    list = patterns.flatMap((pattern) => {
      let found = narrowed[Number(brackets)].get(pattern);
      if (!found) {
        const { _compiled, ...unused } = pattern;
        narrowed[Number(brackets)].set(pattern, (found = narrow(unused, brackets)));
      }
      return found;
    });
    lists.set(patterns, list);
  }
  return list;
}

/**
 * Writes a text node. Spaces at the start of a line and before its end are not
 * Markdown a reader sees, so they are left out instead of written as `&#x20;`;
 * spaces between words and before the next inline piece stay as they are.
 * `definitions`: whether the note defines link labels (see `linking`).
 */
export function writeText(definitions: boolean) {
  return (node: WriterNode, parent: WriterNode, state: WriterState, info: WriterInfo) => {
    let value = node.value!;
    if (/[\r\n]$/.test(info.before)) value = value.replace(/^[ \t]+/, '');
    const trailing = /[ \t]+$/.exec(value)?.[0] ?? '';
    value = value.slice(0, value.length - trailing.length);
    const kept = /^[\r\n]/.test(info.after) ? '' : trailing;
    // A `[` or `!` against a wiki link would be read into it; `writePiece` hides the link's own.
    const next = /[![]$/.test(value) && parent.children?.[parent.children.indexOf(node) + 1];
    const linked = next && next.type === 'iroriInline' && next.value!.startsWith('[[');
    const after = kept ? kept[0] : linked ? '[' : info.after;
    const unsafe = state.unsafe;
    state.unsafe = narrowUnsafe(unsafe, !definitions);
    try {
      return state.safe(value, { ...info, after, encode: [] }) + kept;
    } finally {
      state.unsafe = unsafe;
    }
  };
}

const inScope = (stack: string[], list: string | string[] | null | undefined, none: boolean) => {
  const names = ([] as string[]).concat(list ?? []);
  return names.length ? names.some((name) => stack.includes(name)) : none;
};

/** Writes a hard line break as the note writes them: a backslash, or two spaces. */
export function writeBreak(style: 'backslash' | 'spaces') {
  return (_node: unknown, _parent: unknown, state: WriterState, info: WriterInfo) => {
    // Where a line cannot end (a table cell, a setext heading), a space stands for it.
    for (const pattern of state.unsafe)
      if (
        pattern.character === '\n' &&
        inScope(state.stack, pattern.inConstruct, true) &&
        !inScope(state.stack, pattern.notInConstruct, false)
      )
        return /[ \t]/.test(info.before) ? '' : ' ';
    return style === 'spaces' ? '  \n' : '\\\n';
  };
}

/**
 * Writes a piece of a line, a wiki link or inline math say, as its exact text, wherever
 * it stands: as `html` it would take the place of a line break right before it.
 */
export const writePiece = Object.assign((node: WriterNode) => node.value ?? '', {
  peek: () => '<',
});

/**
 * Keeps a blank line after the `<br />` an empty line is written as: what stood right
 * under it, such as the items under an empty one, would be read as part of the HTML.
 */
export const joinEmptyLine = ({ type, children }: WriterNode) =>
  type === 'paragraph' && children?.length === 1 && children[0].value === '<br />' ? 1 : undefined;

export function writeHighlight(
  node: WriterNode,
  _parent: unknown,
  state: WriterState,
  info: WriterInfo,
) {
  return `==${state.containerPhrasing(node as never, { ...info, before: '=', after: '=' } as never)}==`;
}

/** A toggle: its opening lines, its blocks set off by empty lines, its closing tag. */
export function writeToggle(
  node: WriterNode,
  _parent: unknown,
  state: WriterState,
  info: WriterInfo,
) {
  const blocks = state.containerFlow(node as never, info as never);
  return `${node.value}\n\n${blocks ? `${blocks}\n\n` : ''}</details>`;
}

/** Whether a text has a link from one offset to another. */
const linkAt = (node: WrittenNode, from: number, to: number): boolean =>
  (node.type === 'link' &&
    node.position?.start?.offset === from &&
    node.position.end?.offset === to) ||
  !!node.children?.some((child) => linkAt(child, from, to));

/**
 * Writes a URL that stood bare so again, unless the words against it, up to a space,
 * would be read into it or keep it from being a link (`parse` tells): then as any other
 * link, `<https://…>`.
 */
export function writeBareUrl(parse: (markdown: string) => WrittenNode) {
  return (node: WriterNode, parent: WriterNode, state: WriterState, info: WriterInfo) => {
    const url = node.value!;
    const before = info.before.trim();
    const following = parent.children!.slice(parent.children!.indexOf(node) + 1);
    let after = '';
    while (following.length && !/\s/.test(after)) {
      const next = following.shift()!;
      after += ['text', 'break', 'html', 'iroriInline'].includes(next.type)
        ? state.handle(next, parent, state, { ...info, before: url.slice(-1), after: '' })
        : 'x'; // Bold, code or another link: its markers would be read as part of the URL.
    }
    after = after.split(/\s/, 1)[0];
    if (
      (!before && !after) ||
      linkAt(parse(before + url + after), before.length, before.length + url.length)
    )
      return url;
    const children = [{ type: 'text', value: url }];
    return state.handle({ type: 'link', url: node.url, children }, parent, state, info);
  };
}

/** A code block's fences made as long as they were written (`````` around ```). */
function lengthen(written: string, length: number) {
  const fence = /^(`{3,}|~{3,})/.exec(written)?.[1];
  if (!fence || fence.length >= length) return written;
  const longer = fence[0].repeat(length);
  const end = written.lastIndexOf('\n');
  const close = end < 0 ? '' : written.slice(end + 1);
  return longer + written.slice(fence.length, end + 1) + (close === fence ? longer : close);
}

/** remark-stringify's writer for a node, set to write it as it was written. */
function asWritten(handle: Handle): Handle {
  return (node, parent, state, info) => {
    const style = node.data?.iroriWritten;
    if (!style) return handle(node, parent, state, info);
    const { fenceLength, checked, ...options } = style;
    // Indented code right below a list or a footnote would be a part of it.
    const siblings = (parent as WriterNode | undefined)?.children;
    const above = siblings?.[siblings.indexOf(node) - 1]?.type;
    if (options.fences === false && (above === 'list' || above === 'footnoteDefinition'))
      options.fences = true;
    const current = state.options as Record<string, unknown>;
    const saved = Object.keys(options).map((key) => [key, current[key]] as const);
    Object.assign(current, options);
    try {
      let written = handle(node, parent, state, info);
      if (fenceLength) written = lengthen(written, fenceLength);
      if (checked && node.checked)
        written = written.replace(/^((?:[*+-]|\d+[.)])[ \t]+)\[x\]/, '$1[X]');
      return written;
    } finally {
      for (const [key, value] of saved) current[key] = value;
    }
  };
}

const marks = new Set(['emphasis', 'strong', 'delete', 'highlight']);
/**
 * Puts emphasis that was written inside the emphasis now around it (`iroriWithin`,
 * as-written.ts) back inside: `**_x_**` is not written as `_**x**_`. Pieces of inline
 * code side by side are one: their backticks would run together.
 */
function nestAsWritten(node: WriterNode) {
  if (node.children?.some(({ type }) => type === 'inlineCode'))
    node.children = node.children.reduce<WriterNode[]>((out, child) => {
      const last = out.at(-1);
      if (last?.type !== 'inlineCode' || child.type !== 'inlineCode') return [...out, child];
      return [...out.slice(0, -1), { ...last, value: `${last.value}${child.value}` }];
    }, []);
  node.children?.forEach((child, index) => {
    const inner = child.children?.length === 1 ? child.children[0] : undefined;
    if (
      inner &&
      marks.has(child.type) &&
      marks.has(inner.type) &&
      child.data?.iroriWithin === inner.type &&
      inner.data?.iroriWithin !== child.type
    )
      node.children![index] = child = {
        ...inner,
        children: [{ ...child, children: inner.children }],
      };
    nestAsWritten(child);
  });
}

const kept = ['heading', 'list', 'listItem', 'code'];
const phrasing = new Set(
  'break delete emphasis highlight footnoteReference image imageReference inlineCode inlineMath link linkReference strong text'.split(
    ' ',
  ),
);

/**
 * A tag right after a line break is written as any piece (`writePiece`), unless it opens
 * an HTML block there, which would end the paragraph (`parse` tells). A break that nothing
 * follows is none in Markdown, which would show its backslash.
 */
function keepBreaks(node: WriterNode, parse: (markdown: string) => WrittenNode) {
  if (node.type === 'paragraph' || node.type === 'heading')
    while (node.children?.at(-1)?.type === 'break') node.children.pop();
  node.children?.forEach((child, index) => {
    const before = node.children![index - 1];
    const broken =
      before?.type === 'break' || (before?.type === 'text' && /\n$/.test(before.value!));
    if (child.type === 'html' && broken && parse(`x\n${child.value}`).children?.length === 1)
      node.children![index] = { ...child, type: 'iroriInline' };
    else keepBreaks(child, parse);
  });
}

/**
 * Writes the note (the tree's root) as remark-stringify does, with each heading,
 * list, task and code block that noted how it was written (`WrittenStyle`) written
 * so: a closed or setext heading, `1)` or `1. 1. 1.`, `[X]`, a `~~~` or longer
 * fence or indented code, and emphasis nested as it was. Blocks new to the note
 * follow its style (`noteStyle`).
 */
export function writeRoot(parse: (markdown: string) => WrittenNode) {
  return (node: WriterNode, _parent: unknown, state: WriterState, info: WriterInfo) => {
    nestAsWritten(node);
    keepBreaks(node, parse);
    const all = state.handlers as Record<string, Handle | undefined>;
    const handlers = kept.map((type) => [type, all[type]] as const);
    for (const [type, handle] of handlers) if (handle) all[type] = asWritten(handle);
    try {
      const inline = node.children?.some((child) => phrasing.has(child.type));
      return (inline ? state.containerPhrasing : state.containerFlow).call(
        state,
        node as never,
        info as never,
      );
    } finally {
      for (const [type, handle] of handlers) if (handle) all[type] = handle;
    }
  };
}

/** A note's text outside its frontmatter and fenced code: what it writes itself. */
function ownWriting(text: string) {
  const body = text.replace(/^(?:---\n[\s\S]*?\n---|\+\+\+\n[\s\S]*?\n\+\+\+)(?:\n|$)/, '');
  return body.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '');
}
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/**
 * How a note writes headings, code fences, ordered lists and hard breaks, as
 * remark-stringify options, so a block an edit rewrites is written the same way.
 * Each is the note's majority; a note without any keeps remark-stringify's default.
 */
export function noteStyle(text: string) {
  const body = text.replace(/\r\n?/g, '\n');
  const own = ownWriting(body);
  const lines = own.split('\n');
  // Setext: `Title` over `===` or `---`, where the line above is a paragraph's.
  const paragraphLine = /^ {0,3}(?![#>|*+-]|\d{1,9}[.)]|`{3}|~{3})\S/;
  let setext = 0;
  for (let index = 1; index < lines.length; index++)
    if (/^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[index]) && paragraphLine.test(lines[index - 1]))
      setext++;
  const atx = count(own, /^ {0,3}#{1,2}(?:[ \t]|$)/gm);
  const closed = count(own, /^ {0,3}#{1,6}[ \t].*[ \t]#+[ \t]*$/gm);
  const open = count(own, /^ {0,3}#{1,6}(?:[ \t]|$)/gm) - closed;
  // Fences: tildes or backticks; no fences at all and only indented code keeps that.
  const tildes = count(body, /^ {0,3}~{3,}/gm);
  const backticks = count(body, /^ {0,3}`{3,}/gm);
  const listed = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/m.test(own);
  const indented = !listed && /(?:^|\n)[ \t]*\n(?: {4}|\t)[ \t]*\S/.test(`\n${own}`);
  // Ordered lists: `1)` or `1.`, and numbered on (`1. 2. 3.`) or all alike (`1. 1. 1.`).
  const parens = count(own, /^[ \t]*\d{1,9}\)[ \t]/gm);
  const dots = count(own, /^[ \t]*\d{1,9}\.[ \t]/gm);
  let same = 0;
  let increasing = 0;
  const previous = new Map<number, number>();
  for (const line of lines) {
    const item = /^([ \t]*)(\d{1,9})[.)][ \t]/.exec(line);
    if (!item) {
      // A line back at the left margin that is not a list item ends the lists above.
      if (/^\S/.test(line)) previous.clear();
      continue;
    }
    const indent = item[1].length;
    const number = Number(item[2]);
    const last = previous.get(indent);
    if (last !== undefined) {
      if (number === last) same++;
      else if (number === last + 1) increasing++;
    }
    previous.set(indent, number);
  }
  // Hard breaks: two spaces at a line's end, or a backslash, inside a paragraph.
  const spaces = count(own, / {2,}\n(?=[ \t]*\S)/g) - count(own, /^[ \t]+\n/gm);
  const backslashes = count(own, /\\\n(?=[ \t]*\S)/g);
  return {
    setext: setext > atx,
    closeAtx: closed > open,
    fence: (tildes > backticks ? '~' : '`') as '~' | '`',
    fences: !(indented && tildes + backticks === 0),
    bulletOrdered: (parens > dots ? ')' : '.') as ')' | '.',
    incrementListMarker: !(same > increasing),
    breaks: (spaces > backslashes ? 'spaces' : 'backslash') as 'spaces' | 'backslash',
    definitions: /^ {0,3}\[[^\]\n]+\]:/m.test(own),
  };
}

/**
 * The end of a note as it was opened: an edit elsewhere neither adds a final line
 * break nor a blank line before the end. A new or empty note ends with one break.
 */
export function keepEnding(written: string, opened: string) {
  const body = written.replace(/\n+$/, '');
  if (!body) return body;
  const ending = opened.trim() ? /\n*$/.exec(opened)![0] : '\n';
  return body + ending;
}
