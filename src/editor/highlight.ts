import { $command, $inputRule, $markSchema, $useKeymap } from '@milkdown/kit/utils';
import { commandsCtx } from '@milkdown/kit/core';
import { markRule } from '@milkdown/kit/prose';
import { toggleMark } from '@milkdown/kit/prose/commands';

/* `==text==`: typed, from the selection's toolbar, or with Ctrl/⌘+Shift+H. */

export const highlightSchema = $markSchema('highlight', () => ({
  parseDOM: [{ tag: 'mark' }],
  toDOM: () => ['mark', 0],
  parseMarkdown: {
    match: (node) => node.type === 'highlight',
    runner: (state, node, markType) => {
      state.openMark(markType);
      state.next(node.children);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === 'highlight',
    runner: (state, mark) => {
      state.withMark(mark, 'highlight');
    },
  },
}));

export const toggleHighlight = $command(
  'ToggleHighlight',
  (ctx) => () => toggleMark(highlightSchema.type(ctx)),
);

const typed = $inputRule((ctx) =>
  markRule(/(?<![=\\])==(?![\s=])([^\n]*?[^\s=\\])==$/, highlightSchema.type(ctx)),
);

const keys = $useKeymap('highlight', {
  ToggleHighlight: {
    shortcuts: 'Mod-Shift-h',
    command: (ctx) => () => ctx.get(commandsCtx).call(toggleHighlight.key),
  },
});

export const highlight = [toggleHighlight, typed, keys].flat();
