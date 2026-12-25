import { $node } from '@milkdown/kit/utils';
import { readFormulaBlock } from '../domain/formula';

/*
 * A `$$` block in the page holds its TeX as text, so it is found, copied and edited
 * as text is; `open` and `close` are its delimiters as written.
 */
export const mathBlock = $node('math_block', () => ({
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  attrs: { open: { default: '$$\n' }, close: { default: '\n$$' } },
  // Before a code block's `pre`, so a pasted formula stays one.
  parseDOM: [{ tag: 'pre[data-math]', preserveWhitespace: 'full', priority: 60 }],
  // What a copy carries as rich text; the page draws it by its node view (math.tsx).
  toDOM: () => ['pre', { 'data-math': '' }, ['code', {}, 0]],
  parseMarkdown: {
    match: (node) => node.type === 'iroriMath',
    runner: (state, node, type) => {
      const { open, tex, close } = readFormulaBlock(String(node.value));
      state.openNode(type, { open, close });
      if (tex) state.addText(tex);
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'math_block',
    runner: (state, node) => {
      const { open, close } = node.attrs;
      const tex = node.textContent;
      // Text put on a delimiter's line goes on its own line when the formula takes two.
      const lines = tex.includes('\n');
      state.addNode(
        'html',
        undefined,
        `${lines && !open.endsWith('\n') ? '$$\n' : open}${tex}${lines && !close.startsWith('\n') ? '\n$$' : close}`,
      );
    },
  },
}));
