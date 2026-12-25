import type { Ctx, MilkdownPlugin } from '@milkdown/kit/ctx';
import {
  InitReady,
  SerializerReady,
  remarkCtx,
  remarkPluginsCtx,
  remarkStringifyOptionsCtx,
  schemaCtx,
  serializerCtx,
} from '@milkdown/kit/core';
import {
  bulletListSchema,
  codeBlockSchema,
  emphasisSchema,
  headingSchema,
  imageAttr,
  imageSchema,
  inlineCodeSchema,
  linkSchema,
  orderedListSchema,
  strongSchema,
} from '@milkdown/kit/preset/commonmark';
import {
  extendListItemSchemaForTask,
  remarkGFMPlugin,
  strikethroughSchema,
  tableCellSchema,
  tableHeaderSchema,
} from '@milkdown/kit/preset/gfm';
import { type DOMOutputSpec, type Node, type NodeSpec } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import {
  SerializerState,
  type MarkSchema,
  type NodeSchema,
  type RemarkPlugin,
} from '@milkdown/kit/transformer';
import { $prose } from '@milkdown/kit/utils';
import {
  readAsWritten,
  type WrittenNode,
  type WrittenReference,
  type WrittenStyle,
} from './as-written';
import { writingStyle } from './pieces';
import { highlightSchema } from './highlight';
import { pieceText } from './preservation';
import { Unchanged, childrenOf, openedBlocks, writeBlocks } from './unchanged';
import {
  joinEmptyLine,
  keepEnding,
  noteStyle,
  writeBareUrl,
  writeBreak,
  writePiece,
  writeRoot,
  writeText,
  writeToggle,
  writeHighlight,
} from './writing';

/*
 * The rich editor's reading and writing of Markdown, configured so that what an
 * edit saves is the note as written with the edit in it (ADR 003's round trip):
 * an image inside a line, a reference link and its definition, inline math, an
 * escape, a code fence's attributes, a table without alignment and a URL written
 * bare all stay as they are, headings, lists and code blocks keep their markers,
 * and blocks the edit did not touch keep their text.
 */

/** A named character reference as the editor's Markdown parser reads it, once per name. */
function decoder(processor: { parse: (text: string) => unknown }) {
  const known = new Map<string, string>();
  return (reference: string) => {
    let read = known.get(reference);
    if (read === undefined) {
      const tree = processor.parse(reference) as WrittenNode;
      read = tree.children?.[0]?.children?.[0]?.value ?? reference;
      known.set(reference, read);
    }
    return read;
  };
}

/** Runs `readAsWritten` before Milkdown's own Markdown plugins read the tree. */
const readFirst: MilkdownPlugin = (ctx) => {
  const plugin = {
    plugin: function (this: { parse: (text: string) => unknown }) {
      const decode = decoder(this);
      return (tree: WrittenNode, file: unknown) => readAsWritten(tree, String(file), decode);
    },
    options: {},
  } as unknown as RemarkPlugin;
  return async () => {
    await ctx.wait(InitReady);
    ctx.update(remarkPluginsCtx, (plugins) => [plugin, ...plugins]);
    return () => ctx.update(remarkPluginsCtx, (plugins) => plugins.filter((x) => x !== plugin));
  };
};

const referenceOf = (node: { data?: unknown }) =>
  (node.data as { iroriReference?: WrittenReference } | undefined)?.iroriReference ?? null;
/** Whether a reference still says what the node links to, so it can be written as one. */
const stillSays = (reference: WrittenReference | null, url: string, title: string | null) =>
  !!reference && reference.url === url && (reference.title || '') === (title || '');

/**
 * An image inside a line. The commonmark image dropped any image written without a
 * title (its title must be a string; the parser gives none), so a badge, a linked
 * logo or an icon in a list was gone on the next save. A pasted image keeps only
 * its alt text, not that text again as a title, and a reference image stays one.
 */
const inlineImage = imageSchema.extendSchema((previous) => (ctx) => {
  const schema = previous(ctx);
  return {
    ...schema,
    attrs: { ...schema.attrs, reference: { default: null } },
    parseDOM: [
      {
        tag: 'img[src]',
        getAttrs: (dom) =>
          dom instanceof HTMLElement
            ? {
                src: dom.getAttribute('src') || '',
                alt: dom.getAttribute('alt') || '',
                title: dom.getAttribute('title') || '',
              }
            : false,
      },
    ],
    toDOM: (node) => {
      const { reference: _reference, ...attrs } = node.attrs;
      return ['img', { ...ctx.get(imageAttr.key)(node), ...attrs }];
    },
    parseMarkdown: {
      match: schema.parseMarkdown.match,
      runner: (state, node, type) => {
        state.addNode(type, {
          src: String(node.url ?? ''),
          alt: String(node.alt ?? ''),
          title: String(node.title ?? ''),
          reference: referenceOf(node),
        });
      },
    },
    toMarkdown: {
      match: schema.toMarkdown.match,
      runner: (state, node) => {
        const { src, alt, title, reference } = node.attrs;
        if (stillSays(reference, src, title))
          state.addNode('imageReference', undefined, undefined, {
            identifier: reference.identifier,
            label: reference.label,
            referenceType: reference.referenceType,
            alt,
          });
        else state.addNode('image', undefined, undefined, { title, url: src, alt });
      },
    },
  };
});

/**
 * A link as written: a reference link stays `[text][label]` while it links where
 * its definition says, and a URL written bare stays bare instead of becoming
 * `<…>`, or `[www.…](http://www.…)` with a scheme the note never had.
 */
const writtenLink = linkSchema.extendSchema((previous) => (ctx) => {
  const schema = previous(ctx);
  return {
    ...schema,
    attrs: { ...schema.attrs, reference: { default: null }, bare: { default: false } },
    toDOM: (mark, inline) => {
      const [tag, attrs, ...rest] = schema.toDOM!(mark, inline) as [
        string,
        Record<string, unknown>,
      ];
      const { reference: _reference, bare: _bare, ...kept } = attrs;
      return [tag, kept, ...rest] as DOMOutputSpec;
    },
    parseMarkdown: {
      match: schema.parseMarkdown.match,
      runner: (state, node, markType) => {
        state.openMark(markType, {
          href: String(node.url ?? ''),
          title: (node.title as string | null | undefined) ?? null,
          reference: referenceOf(node),
          bare: !!(node.data as { iroriBare?: boolean } | undefined)?.iroriBare,
        });
        state.next(node.children);
        state.closeMark(markType);
      },
    },
    toMarkdown: {
      match: schema.toMarkdown.match,
      runner: (state, mark, node) => {
        const { href, title, reference, bare } = mark.attrs;
        const text = node.isText ? node.text! : undefined;
        if (
          bare &&
          text &&
          node.marks.length === 1 &&
          [text, `http://${text}`, `mailto:${text}`].includes(href)
        ) {
          state.addNode('bareUrl', undefined, text, { url: href });
          return true;
        }
        if (stillSays(reference, href, title))
          state.withMark(mark, 'linkReference', undefined, {
            identifier: reference.identifier,
            label: reference.label,
            referenceType: reference.referenceType,
          });
        else state.withMark(mark, 'link', undefined, { title, url: href });
      },
    },
  };
});

/** Inline code is written with the text of what it holds, also of a piece that is no text. */
const writtenCode = inlineCodeSchema.extendSchema((previous) => (ctx) => {
  const schema = previous(ctx);
  return {
    ...schema,
    toMarkdown: {
      match: schema.toMarkdown.match,
      runner: (state, mark, node) => {
        const text = node.isText ? node.text : pieceText(node);
        if (!text) return false;
        state.withMark(mark, 'inlineCode', text);
        return true;
      },
    },
  };
});

const styleOf = (node: { data?: unknown }) =>
  (node.data as { iroriWritten?: WrittenStyle } | undefined)?.iroriWritten ?? null;

/**
 * A code fence's info string after its language (`title="main.py"`) is written
 * back, and an edited code block keeps its `~~~`, longer fence or indentation.
 */
const codeBlockMeta = codeBlockSchema.extendSchema((previous) => (ctx) => {
  const schema = previous(ctx);
  return {
    ...schema,
    attrs: {
      ...schema.attrs,
      meta: { default: '', validate: 'string' },
      written: { default: null },
    },
    parseMarkdown: {
      match: schema.parseMarkdown.match,
      runner: (state, node, type) => {
        state.openNode(type, {
          language: node.lang ?? '',
          meta: node.meta ?? '',
          written: styleOf(node),
        });
        if (node.value) state.addText(String(node.value));
        state.closeNode();
      },
    },
    toMarkdown: {
      match: schema.toMarkdown.match,
      runner: (state, node) => {
        state.addNode('code', undefined, node.content.firstChild?.text || '', {
          lang: node.attrs.language,
          meta: node.attrs.meta || null,
          ...(node.attrs.written ? { data: { iroriWritten: node.attrs.written } } : {}),
        });
      },
    },
  };
});

/**
 * A heading, list or task item that keeps how it was written (`WrittenStyle`):
 * read from the source into an attribute, and given back to the writer on the
 * node it writes, so an edit inside a `## Closed ##` heading, a `1)` list or an
 * `[X]` task keeps them.
 */
function keepsStyle(schema: NodeSchema): NodeSchema {
  return {
    ...schema,
    attrs: { ...schema.attrs, written: { default: null } },
    parseMarkdown: {
      match: schema.parseMarkdown.match,
      runner: (state, node, type) => {
        const parent = state.top();
        const before = parent?.content.length ?? 0;
        schema.parseMarkdown.runner(state, node, type);
        const written = styleOf(node);
        const made = parent?.content[before];
        if (written && made?.type === type && parent!.content.length === before + 1)
          parent!.content[before] = type.create(
            { ...made.attrs, written },
            made.content,
            made.marks,
          );
      },
    },
    toMarkdown: {
      match: schema.toMarkdown.match,
      runner: (state, node) => {
        const parent = state.top();
        const before = parent?.children?.length ?? 0;
        schema.toMarkdown.runner(state, node);
        const made = parent?.children?.[before];
        if (node.attrs.written && made && parent!.children!.length === before + 1)
          made.data = { ...(made.data as object), iroriWritten: node.attrs.written };
      },
    },
  };
}
const headingStyle = headingSchema.extendSchema((previous) => (ctx) => keepsStyle(previous(ctx)));
const bulletListStyle = bulletListSchema.extendSchema(
  (previous) => (ctx) => keepsStyle(previous(ctx)),
);
const orderedListStyle = orderedListSchema.extendSchema(
  (previous) => (ctx) => keepsStyle(previous(ctx)),
);
// The task list item is GFM's extension of the list item: extending it keeps tasks.
const taskStyle = extendListItemSchemaForTask.extendSchema(
  (previous) => (ctx) => keepsStyle(previous(ctx)),
);

/**
 * Emphasis, strong emphasis or strikethrough that keeps which of two around the
 * same text was written outside (`**_x_**` or `_**x**_`): the editor holds them
 * as one text with two marks, and wrote them in its own order.
 */
function keepsNesting(schema: MarkSchema, type: string): MarkSchema {
  return {
    ...schema,
    attrs: { ...schema.attrs, within: { default: null } },
    parseMarkdown: {
      match: schema.parseMarkdown.match,
      runner: (state, node, markType) => {
        const within = (node.data as { iroriWithin?: string } | undefined)?.iroriWithin ?? null;
        state.openMark(markType, node.marker ? { marker: node.marker, within } : { within });
        state.next(node.children);
        state.closeMark(markType);
      },
    },
    toMarkdown: {
      match: schema.toMarkdown.match,
      runner: (state, mark) => {
        const { marker, within } = mark.attrs;
        state.withMark(mark, type, undefined, {
          ...(marker ? { marker } : {}),
          ...(within ? { data: { iroriWithin: within } } : {}),
        });
      },
    },
  };
}
const emphasisNesting = emphasisSchema.extendSchema(
  (previous) => (ctx) => keepsNesting(previous(ctx), 'emphasis'),
);
const strongNesting = strongSchema.extendSchema(
  (previous) => (ctx) => keepsNesting(previous(ctx), 'strong'),
);
const strikethroughNesting = strikethroughSchema.extendSchema(
  (previous) => (ctx) => keepsNesting(previous(ctx), 'delete'),
);

const highlightNesting = highlightSchema.extendSchema(
  (previous) => (ctx) => keepsNesting(previous(ctx), 'highlight'),
);

/**
 * A table cell without an alignment stays without one. Milkdown read every pasted
 * cell as left-aligned and wrote `text-align: left` on every cell it copied, so a
 * pasted or copied table was saved as `| :-- |`.
 */
function withoutAlignment(schema: NodeSchema): NodeSchema {
  return {
    ...schema,
    parseDOM: schema.parseDOM?.map((rule) => ({
      ...rule,
      getAttrs: (dom: HTMLElement | string) => {
        const attrs = rule.getAttrs ? rule.getAttrs(dom as HTMLElement & string) : {};
        return attrs && dom instanceof HTMLElement && !dom.style.textAlign
          ? { ...attrs, alignment: null }
          : attrs;
      },
    })) as NodeSpec['parseDOM'],
    toDOM: (node) => {
      const out = schema.toDOM!(node) as [string, Record<string, unknown>, ...unknown[]];
      if (node.attrs.alignment != null || !Array.isArray(out)) return out as DOMOutputSpec;
      const [tag, attrs, ...rest] = out;
      const style = String(attrs.style ?? '')
        .replace(/text-align:\s*left;?\s*/, '')
        .trim();
      const { style: _style, ...kept } = attrs;
      return [tag, style ? { ...kept, style } : kept, ...rest] as DOMOutputSpec;
    },
  };
}
const tableCellAlignment = tableCellSchema.extendSchema(
  (previous) => (ctx) => withoutAlignment(previous(ctx)),
);
const tableHeaderAlignment = tableHeaderSchema.extendSchema(
  (previous) => (ctx) => withoutAlignment(previous(ctx)),
);

/**
 * How the note on show is read and written: from its text as opened, and with `reopen`
 * from another version of it that took that one's place. `failed` hears why a block that
 * cannot be written with its formatting is written as its words alone.
 */
export function noteWriting(text: string, failed: (error: unknown) => void) {
  let source = text;
  let opened: Node | undefined;
  let unchanged: Unchanged | null | undefined;
  // remark-stringify reads these each time it writes, so a version that takes the
  // note's place is written in its own style.
  const options: Record<string, unknown> & { handlers: Record<string, unknown> } = {
    handlers: {},
    join: [joinEmptyLine],
  };
  const followStyle = () => {
    const { breaks, definitions, ...style } = noteStyle(source);
    Object.assign(options, writingStyle(source), style);
    Object.assign(options.handlers, { text: writeText(definitions), break: writeBreak(breaks) });
  };
  const capture = $prose(
    () =>
      new Plugin({
        key: new PluginKey('irori-opened'),
        state: {
          init: (_config, state) => {
            opened ??= state.doc;
            return null;
          },
          apply: (_transaction, value) => value,
        },
      }),
  );
  /**
   * The serializer, wrapped so that top-level blocks still as the note opened them
   * are written as the text they were read from (`unchanged.ts`), and the end of
   * the note stays as it was.
   */
  const keepUnchanged: MilkdownPlugin = (ctx) => async () => {
    await ctx.wait(SerializerReady);
    const schema = ctx.get(schemaCtx);
    let serialize = ctx.get(serializerCtx);
    const together = (nodes: Node[]) => {
      try {
        return serialize(schema.topNodeType.create(null, nodes));
      } catch (error) {
        // One that stopped halfway through a block would write what it had into the next.
        serialize = SerializerState.create(schema, ctx.get(remarkCtx));
        throw error;
      }
    };
    ctx.set(serializerCtx, (doc) => {
      if (opened && unchanged === undefined) {
        let blocks: ReturnType<typeof openedBlocks>;
        try {
          const remark = ctx.get(remarkCtx);
          const tree = remark.runSync(remark.parse(source), source);
          blocks = openedBlocks(tree as never, opened, source);
        } catch {
          blocks = undefined;
        }
        unchanged = blocks ? new Unchanged(opened, source, blocks, together, failed) : null;
      }
      const written = unchanged?.write(doc) ?? writeBlocks(childrenOf(doc), together, failed);
      return keepEnding(written, source);
    });
  };
  return {
    /** How the note writes, for the serializer. */
    configure(ctx: Ctx) {
      ctx.update(remarkStringifyOptionsCtx, (defaults) => {
        const { handlers, ...rest } = defaults;
        Object.assign(options, rest);
        const parse = (markdown: string) => ctx.get(remarkCtx).parse(markdown) as WrittenNode;
        Object.assign(options.handlers, handlers, {
          root: writeRoot(parse),
          iroriInline: writePiece,
          iroriToggle: writeToggle,
          highlight: writeHighlight,
          bareUrl: writeBareUrl(parse),
        });
        followStyle();
        return options;
      });
      // Only `~~` strikes text through, as in Obsidian: `10:00~12:00` is a range.
      ctx.set(remarkGFMPlugin.options.key, { singleTilde: false });
    },
    /** The plugins that read and write a note as written. */
    plugins: [
      readFirst,
      inlineImage,
      writtenLink,
      writtenCode,
      codeBlockMeta,
      headingStyle,
      bulletListStyle,
      orderedListStyle,
      taskStyle,
      emphasisNesting,
      strongNesting,
      strikethroughNesting,
      highlightNesting,
      tableCellAlignment,
      tableHeaderAlignment,
      capture,
      keepUnchanged,
    ].flat(),
    /** Another version's text, and the document it is on the page. */
    reopen(text: string, doc: Node) {
      source = text;
      opened = doc;
      unchanged = undefined;
      followStyle();
    },
  };
}
