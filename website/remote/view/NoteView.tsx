import { useMemo, type ReactNode } from 'react';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from '../../../src/app/reply/CodeBlock';
import { ReplyMath } from '../../../src/app/reply/ReplyMath';
import { calloutKind, calloutMarker } from '../../../src/domain/callouts';
import { t } from '../../../src/domain/i18n';
import { splitPage } from '../../../src/domain/properties';
import {
  mathParts,
  takeMath,
  withMathSource,
  type ReplyMath as Formula,
} from '../../../src/domain/reply-math';
import type { PageFile } from './page-files';

interface Node {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  title?: string | null;
  children?: Node[];
  data?: Record<string, unknown>;
}

const attribute = (tag: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find(Boolean);

/** HTML in a note is not drawn: its images and line breaks are, and otherwise its words. */
function fromHtml(value: string): Node[] {
  if (/^\s*<br\s*\/?>\s*$/i.test(value)) return [{ type: 'break' }];
  const images = [...value.matchAll(/<img\s[^>]*>/gi)].flatMap(([tag]): Node[] => {
    const url = attribute(tag, 'src');
    return url ? [{ type: 'image', url, alt: attribute(tag, 'alt') ?? '' }] : [];
  });
  const words = value
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .trim();
  return [...images, ...(words ? [{ type: 'text', value: words }] : [])];
}

/** `[[a page|its name]]` as its words, and `![[a picture.png]]` as the picture. */
function fromWiki(value: string): Node[] {
  return value.split(/(!?\[\[[^\]\n]+\]\])/).flatMap((part): Node[] => {
    const found = /^(!?)\[\[([^\]|#]*)(#[^\]|]*)?(?:\|([^\]]*))?\]\]$/.exec(part);
    if (!found) return part ? [{ type: 'text', value: part }] : [];
    const [, shown, target, heading = '', name] = found;
    return shown
      ? [{ type: 'image', url: target.trim(), alt: target.trim() }]
      : [{ type: 'text', value: name || target + heading }];
  });
}

/** The note's tree as it is drawn here: formulas, wiki links, HTML and callouts. */
function placed(node: Node, math: Formula[], block: boolean) {
  for (const key of ['url', 'title', 'alt'] as const)
    if (node[key]) node[key] = withMathSource(node[key], math);
  if (node.type !== 'text' && node.type !== 'html' && node.value)
    node.value = withMathSource(node.value, math);
  if (node.type === 'blockquote') {
    const first = node.children?.[0]?.children?.[0];
    const marker = first?.type === 'text' ? calloutMarker.exec(first.value!) : null;
    if (marker) {
      const [line, ...rest] = first!.value!.slice(marker[0].length).split('\n');
      const kind = calloutKind(marker[1]);
      first!.value = rest.join('\n');
      const title = line.trim() || marker[1][0].toUpperCase() + marker[1].slice(1).toLowerCase();
      node.data = { hProperties: { className: ['callout', `callout-${kind}`] } };
      node.children!.unshift({
        type: 'paragraph',
        data: { hProperties: { className: ['callout-title'] } },
        children: [{ type: 'text', value: title }],
      });
    }
  }
  const inside = ['root', 'blockquote', 'listItem'].includes(node.type);
  node.children = node.children?.flatMap((child): Node[] => {
    if (child.type === 'html') {
      const found = fromHtml(withMathSource(child.value!, math));
      return block && inside && found.length ? [{ type: 'paragraph', children: found }] : found;
    }
    if (child.type !== 'text') {
      placed(child, math, block);
      return [child];
    }
    return mathParts(child.value!, math).flatMap((part): Node[] =>
      typeof part === 'string'
        ? fromWiki(part)
        : [
            {
              type: 'noteMath',
              data: {
                hName: 'note-math',
                hProperties: {
                  tex: part.tex,
                  source: part.source,
                  apart: part.display ? 'yes' : '',
                },
              },
            },
          ],
    );
  });
}

const plain = (address: string) => {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
};

/** A note, read: its words, tables, formulas, diagrams and the images that came with it. */
export default function NoteView({
  text,
  images,
  onLink,
}: {
  text: string;
  images: PageFile[];
  onLink(url: string): void;
}) {
  const { yaml, body } = useMemo(() => splitPage(text), [text]);
  const note = useMemo(() => {
    const { text: marked, math } = takeMath(body);
    return { marked, plugins: [remarkGfm, () => (tree: Node) => placed(tree, math, true)] };
  }, [body]);
  const pictures = useMemo(
    () =>
      new Map(
        images.map((image) => [
          plain(image.name),
          URL.createObjectURL(new Blob([image.bytes], { type: image.type })),
        ]),
      ),
    [images],
  );
  const components = useMemo(() => {
    const own = {
      a: ({ href = '', children }: { href?: string; children?: ReactNode }) =>
        /^https?:/i.test(href) ? (
          <a
            href={href}
            onClick={(event) => {
              event.preventDefault();
              onLink(href);
            }}
          >
            {children}
          </a>
        ) : (
          <span className="note-link">{children}</span>
        ),
      img: ({ src, alt }: { src?: unknown; alt?: string }) => {
        const address = String(src ?? '');
        const found = /^data:image\//i.test(address) ? address : pictures.get(plain(address));
        return found ? (
          <img src={found} alt={alt} />
        ) : (
          <span className="note-missing">
            {t(`画像: ${alt || address}`, `Image: ${alt || address}`)}
          </span>
        );
      },
      pre: ({ node, children }: { node?: any; children?: ReactNode }) => {
        const code = node?.children?.[0];
        const source = code?.children?.[0]?.value;
        if (typeof source !== 'string') return <pre>{children}</pre>;
        const named = String(code.properties?.className?.[0] ?? '').replace(/^language-/, '');
        return <CodeBlock code={source.replace(/\n$/, '')} info={named} live={false} />;
      },
      table: ({ children }: { children?: ReactNode }) => (
        <div className="reply-table">
          <table>{children}</table>
        </div>
      ),
      'note-math': ({ tex, source, apart }: { tex: string; source: string; apart?: string }) => (
        <ReplyMath tex={tex} source={source} display={!!apart} />
      ),
    };
    return own as unknown as Components;
  }, [pictures, onLink]);
  return (
    <article className="note message-markdown">
      {yaml?.trim() && (
        <details className="note-properties">
          <summary>{t('プロパティ', 'Properties')}</summary>
          <pre>{yaml}</pre>
        </details>
      )}
      <Markdown
        remarkPlugins={note.plugins}
        components={components}
        urlTransform={(url, key) =>
          key === 'src' ? (/^javascript:/i.test(url) ? '' : url) : defaultUrlTransform(url)
        }
      >
        {note.marked}
      </Markdown>
    </article>
  );
}
