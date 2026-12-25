import type { Node } from '@milkdown/kit/prose/model';
import { $node, $remark } from '@milkdown/kit/utils';
import { blankMathBlocks, preserveTree, readPiece, remarkFrontmatter } from './pieces';
import { keepLineEndings, mixedLineEndings } from '../domain/line-diff';

/** Unsupported blocks stay visible and editable as literal text in the document. */
export const literalBlock = $node('irori_literal', () => ({
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  parseDOM: [{ tag: 'pre[data-irori-literal]', preserveWhitespace: 'full' }],
  toDOM: () => ['pre', { 'data-irori-literal': '', class: 'literal-block' }, ['code', {}, 0]],
  parseMarkdown: {
    match: (node) => node.type === 'iroriLiteral',
    runner: (state, node, type) => {
      state.openNode(type);
      if (node.value) state.addText(String(node.value));
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'irori_literal',
    runner: (state, node) => {
      state.addNode('html', undefined, node.textContent);
    },
  },
}));

export const pieceClass = {
  footnote: 'footnote-mark',
  wiki: 'wiki-link',
  embed: 'wiki-link wiki-embed',
  callout: 'callout-marker',
  break: 'html-break',
  math: 'math-inline',
  character: 'written-character',
};
/** A footnote mark, wiki link or callout marker: one piece, written back as its text. */
export const inlinePiece = $node('irori_inline', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  attrs: { value: { default: '' } },
  parseDOM: [
    {
      tag: 'span[data-irori-inline]',
      getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.iroriInline ?? '' }),
    },
  ],
  toDOM: (node) => {
    const value = String(node.attrs.value);
    const { kind, label } = readPiece(value);
    return ['span', { 'data-irori-inline': value, class: pieceClass[kind], title: value }, label];
  },
  parseMarkdown: {
    match: (node) => node.type === 'iroriInline',
    runner: (state, node, type) => {
      state.addNode(type, { value: String(node.value) });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'irori_inline',
    runner: (state, node) => {
      state.addNode('iroriInline', undefined, String(node.attrs.value));
    },
  },
}));

/**
 * The text a piece or an image in a line (in a table with `inCell`) stands for, as inline code
 * shows it; none for a line break.
 */
export function pieceText({ attrs }: Node, inCell = false): string | undefined {
  if (attrs.src !== undefined)
    return `![${attrs.alt ?? ''}](${attrs.src}${attrs.title ? ` "${attrs.title}"` : ''})`;
  if (attrs.value === undefined) return undefined;
  const value = String(attrs.value);
  const { kind, label } = readPiece(value);
  if (kind === 'break') return undefined;
  // A table cell writes a `|` as `\|`. In a formula elsewhere that is a sign of its own.
  if (kind === 'math' && !inCell) return value;
  return kind === 'character' ? label : value.replace(/\\\|/g, '|');
}

export const preserveBlocks = $remark(
  'irori-preservation',
  () =>
    function () {
      const parse = this.parser!;
      this.parser = (source, file) => parse(blankMathBlocks(source), file);
      // Wraps that one, so it sees the text first: frontmatter is no place for a formula.
      remarkFrontmatter.call(this);
      return (tree, file) => preserveTree(tree, String(file));
    },
);
export function documentEncoding(text: string) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  // A file that mixes CRLF and LF keeps each untouched line's own ending.
  const original = mixedLineEndings(text) ? text.slice(bom.length) : undefined;
  return {
    body: text.slice(bom.length).replace(/\r\n/g, '\n'),
    restore: (value: string) => {
      const lines = value.replace(/\r\n/g, '\n');
      return (
        bom +
        (original === undefined ? lines.replace(/\n/g, newline) : keepLineEndings(original, lines))
      );
    },
  };
}
