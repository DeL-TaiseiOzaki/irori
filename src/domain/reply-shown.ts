/**
 * What a reply's Markdown links that is drawn there (ADR 105): a picture or a web page
 * linked alone, as `![…]` would draw it, and a web page named in a sentence, after its
 * paragraph. Each page is drawn once in a reply.
 */
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { writtenPath } from './path-links';
import { htmlPreviewPattern, imageMimeType } from './viewers';

/** A node of the reply's syntax tree, as far as this reads it. */
interface TreeNode {
  type: string;
  value?: string;
  url?: string;
  children?: TreeNode[];
  data?: Record<string, unknown>;
}

interface Linked {
  value: string;
  kind: 'href' | 'code';
  path: string;
}

/** The file a link or inline code names, when it is one that is drawn. */
function linked(node: TreeNode): Linked | undefined {
  const [value, kind] =
    node.type === 'link'
      ? [node.url, 'href' as const]
      : node.type === 'inlineCode'
        ? [node.value, 'code' as const]
        : [];
  const path = value && writtenPath(value, kind!)?.path;
  return path && (htmlPreviewPattern.test(path) || imageMimeType(path))
    ? { value: value!, kind: kind!, path }
    : undefined;
}

const shownNode = (file: Linked, alone: boolean, children: TreeNode[]): TreeNode => ({
  type: 'replyShown',
  data: {
    hName: 'reply-shown',
    hProperties: { value: file.value, kind: file.kind, alone: alone ? 'yes' : '' },
  },
  children,
});

/** The pages a paragraph names anywhere in it, a link's words aside. */
const pagesIn = (node: TreeNode): Linked[] => {
  const file = linked(node);
  if (file) return htmlPreviewPattern.test(file.path) ? [file] : [];
  return node.type === 'link' ? [] : (node.children ?? []).flatMap(pagesIn);
};

export function placeShown(node: TreeNode, seen = new Set<string>()) {
  node.children = node.children?.flatMap((child): TreeNode[] => {
    // A table's cell has no room for one.
    if (child.type === 'table') return [child];
    if (child.type !== 'paragraph') {
      placeShown(child, seen);
      return [child];
    }
    const content = child.children!.filter((part) => part.type !== 'text' || part.value!.trim());
    const alone = content.length === 1 ? linked(content[0]) : undefined;
    const fresh = (file: Linked) => !seen.has(file.path) && !!seen.add(file.path);
    if (alone)
      return !htmlPreviewPattern.test(alone.path) || fresh(alone)
        ? [shownNode(alone, true, [child])]
        : [child];
    return [
      child,
      ...pagesIn(child)
        .filter(fresh)
        .map((file) => shownNode(file, false, [])),
    ];
  });
}

/** The pictures and pages a reply draws, as their paths are written in it. */
export function drawnFiles(markdown: string): string[] {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown) as unknown as TreeNode;
  placeShown(tree);
  const found: string[] = [];
  const walk = (node: TreeNode, linkedWords: boolean) => {
    const shown = node.type === 'replyShown' && node.data?.hProperties;
    const image = node.type === 'image' && !linkedWords && node.url;
    const written = shown
      ? (shown as { value: string; kind: 'href' | 'code' })
      : image
        ? { value: image, kind: 'href' as const }
        : undefined;
    const path = written && writtenPath(written.value, written.kind)?.path;
    if (path && (htmlPreviewPattern.test(path) || imageMimeType(path))) found.push(path);
    node.children?.forEach((child) => walk(child, linkedWords || node.type === 'link'));
  };
  walk(tree, false);
  return found;
}

/**
 * Which of a run's changed files its reply already draws. A path as written may be whole,
 * or short of its folders: it means one file when only one of them ends so.
 */
export function drawnChanges<T extends { path: string }>(markdown: string, changes: T[]) {
  const drawn = new Set<T>();
  for (const written of drawnFiles(markdown)) {
    const path = written.replace(/^(\.{1,2}\/)+/, '');
    const whole = changes.filter(
      (change) => path === change.path || path.endsWith(`/${change.path}`),
    );
    const ending = changes.filter((change) => change.path.endsWith(`/${path}`));
    for (const change of whole) drawn.add(change);
    if (!whole.length && ending.length === 1) drawn.add(ending[0]);
  }
  return drawn;
}

/** Whether a block of HTML is a whole page, not a piece of one. */
export const wholePage = (code: string) =>
  /^\s*(<!--[\s\S]*?-->\s*)*(<!doctype\s+html\b|<html[\s>])/i.test(code) &&
  /<\/html\s*>\s*(<!--[\s\S]*?-->\s*)*$/i.test(code);
