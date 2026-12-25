import { Plugin, PluginKey, type Transaction } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import type { Node } from '@milkdown/kit/prose/model';
import type { NotePage } from '../domain/note-pages';
import { wikiLink } from './pieces';

/*
 * A link or a wiki link to a page reads as a mention of it: the page's own icon stands
 * before the words (ADR 104). Only what is drawn: the note's text is not touched.
 */

/** What is known of where a link leads. */
export interface Mention {
  icon?: string;
  /** Nothing is there. */
  missing?: boolean;
  /** Where a wiki link leads, or would. */
  path?: string;
}
export interface Mentions {
  /** The writing note's path in its vault, and the pages it may link to. */
  from: string;
  pages: NotePage[];
  link(href: string): Mention | undefined;
  /** A wiki link's target, without its heading and label. */
  wiki(target: string): Mention | undefined;
}

/** Marks a transaction that only says the pages are known anew. */
export const mentionsChanged = 'irori-mentions-changed';

const wiki = new RegExp(`^${wikiLink.source}$`);

/** The page the wiki link written as `value` names; an embed is no link. */
export function wikiMention(mentions: Mentions | undefined, value: string) {
  const [, embed, target] = wiki.exec(value) ?? [];
  return target && !embed ? mentions?.wiki(target) : undefined;
}

/** The mentions of the textblocks that `from`–`to` touches. */
function mentionsIn(doc: Node, mentions: Mentions, from: number, to: number) {
  const found: Decoration[] = [];
  doc.nodesBetween(from, to, (block, start) => {
    if (!block.inlineContent) return true;
    if (block.type.spec.code) return false;
    // One link may be several text nodes, in bold in part: its icon stands once.
    let last = '';
    block.forEach((child, offset) => {
      const at = start + 1 + offset;
      const href = child.marks.find((mark) => mark.type.name === 'link')?.attrs.href as
        string | undefined;
      if (href !== undefined) {
        const mention = mentions.link(href);
        if (mention?.missing)
          found.push(Decoration.inline(at, at + child.nodeSize, { class: 'link-missing' }));
        else if (href !== last && mention?.icon)
          found.push(
            Decoration.inline(at, at + 1, { 'data-page-icon': mention.icon }, { from: at }),
          );
      } else if (child.type.name === 'irori_inline') {
        const mention = wikiMention(mentions, String(child.attrs.value));
        if (mention?.missing)
          found.push(Decoration.node(at, at + child.nodeSize, { class: 'link-missing' }));
        else if (mention?.icon)
          found.push(Decoration.node(at, at + child.nodeSize, { 'data-page-icon': mention.icon }));
      }
      last = href ?? '';
    });
    return false;
  });
  return found;
}

/** The range a transaction wrote in, marks included, in its result. */
function written(tr: Transaction) {
  let from = Infinity;
  let to = 0;
  tr.steps.forEach((step, index) => {
    const rest = tr.mapping.slice(index + 1);
    const touch = (a: number, b: number) => {
      from = Math.min(from, rest.map(a, -1));
      to = Math.max(to, rest.map(b, 1));
    };
    let moved = false;
    step.getMap().forEach((_a, _b, start, end) => {
      moved = true;
      touch(start, end);
    });
    // A mark's step moves nothing and names its range itself.
    const marked = step as unknown as { from?: number; to?: number };
    if (!moved && marked.from !== undefined && marked.to !== undefined)
      touch(marked.from, marked.to);
  });
  return from <= to ? { from, to: Math.min(to, tr.doc.content.size) } : undefined;
}

export const pageMentions = (mentions: () => Mentions | undefined) => {
  const key = new PluginKey<DecorationSet>('irori-mentions');
  const all = (doc: Node) => {
    const known = mentions();
    return known
      ? DecorationSet.create(doc, mentionsIn(doc, known, 0, doc.content.size))
      : DecorationSet.empty;
  };
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_, state) => all(state.doc),
      apply(tr, set) {
        if (tr.getMeta(mentionsChanged)) return all(tr.doc);
        if (!tr.docChanged) return set;
        const known = mentions();
        const range = written(tr);
        if (!known || !range) return set.map(tr.mapping, tr.doc);
        // The textblocks written in are read again; the others keep what they have.
        let { from, to } = range;
        const $from = tr.doc.resolve(from);
        const $to = tr.doc.resolve(to);
        if ($from.depth) from = $from.start();
        if ($to.depth) to = $to.end();
        const mapped = set.map(tr.mapping, tr.doc);
        return mapped
          .remove(mapped.find(from, to))
          .add(tr.doc, mentionsIn(tr.doc, known, from, to));
      },
    },
    props: {
      decorations: (state) => key.getState(state),
    },
  });
};
