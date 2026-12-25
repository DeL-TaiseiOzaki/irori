import { $node } from '@milkdown/kit/utils';
import { t } from '../domain/i18n';
import { newToggle, readToggle, toggleHead } from '../domain/toggle';

/*
 * A toggle in the page: its title, then any blocks. `head` is the opening lines as
 * the note writes them; the title is written into them.
 */

export const toggleBlock = $node('toggle', () => ({
  group: 'block',
  content: 'toggle_summary block+',
  defining: true,
  attrs: { head: { default: newToggle } },
  parseDOM: [
    {
      tag: 'details',
      getAttrs: (dom) => ({
        head: (dom as HTMLElement).hasAttribute('open')
          ? newToggle.replace('<details', '<details open')
          : newToggle,
      }),
    },
  ],
  // What a copy carries as rich text; the page draws it by its node view (toggle.tsx).
  toDOM: (node) => ['details', readToggle(String(node.attrs.head))?.open ? { open: '' } : {}, 0],
  parseMarkdown: {
    match: (node) => node.type === 'iroriToggle',
    runner: (state, node, type) => {
      const head = String(node.value);
      state.openNode(type, { head });
      state.openNode(type.schema.nodes.toggle_summary);
      const summary = readToggle(head)?.summary;
      if (summary) state.addText(summary);
      state.closeNode();
      if (node.children?.length) state.next(node.children);
      else state.addNode(type.schema.nodes.paragraph);
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'toggle',
    runner: (state, node) => {
      const summary = node.child(0);
      state.openNode('iroriToggle', toggleHead(String(node.attrs.head), summary.textContent));
      const blocks = node.content.cut(summary.nodeSize);
      // The line an empty toggle holds on the page is not one of the note's.
      const empty = blocks.childCount === 1 && !blocks.firstChild!.content.size;
      if (!empty || blocks.firstChild!.type.name !== 'paragraph') state.next(blocks);
      state.closeNode();
    },
  },
}));

export const toggleSummary = $node('toggle_summary', () => ({
  content: 'text*',
  marks: '',
  defining: true,
  selectable: false,
  parseDOM: [{ tag: 'summary' }],
  toDOM: () => ['summary', { 'data-empty': t('トグル', 'Toggle') }, 0],
  parseMarkdown: { match: () => false, runner: () => {} },
  toMarkdown: {
    match: (node) => node.type.name === 'toggle_summary',
    // Written with its toggle.
    runner: () => {},
  },
}));
