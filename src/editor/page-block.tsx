import { lazy, Suspense, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import type { Ctx } from '@milkdown/kit/ctx';
import type { Node } from '@milkdown/kit/prose/model';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $nodeSchema, $prose, $view } from '@milkdown/kit/utils';
import { IconButton } from '../app/controls';
import { Icon } from '../app/Icon';
import { t } from '../domain/i18n';
import { isPageLink, pageCaption, pageLink, pagePath } from '../domain/page-embed';
import { baseName } from '../domain/paths';
import { htmlPreviewPattern } from '../domain/viewers';
import { insertBlock, isolateLine, showAdded } from './block-commands';
import { suggestions, type Suggestion } from './suggest';
import './page-block.css';

/*
 * A web page inside a note: `![title](chart.html)` draws the page (HtmlFrame, ADR 105),
 * not editable from the note and written back as it was (ADR 103).
 */

const HtmlFrame = lazy(() =>
  import('../app/HtmlFrame').then((module) => ({ default: module.HtmlFrame })),
);

export interface NoteVault {
  scopeId: string;
  /** The note's path, which its relative links start from. */
  note: string;
  /** Changes when the vault's files may have changed: a page is drawn again if its own did. */
  version?: unknown;
  /** Opens a file of the vault on the stage. */
  open?: (path: string) => void;
}

/** Where the page blocks of one editor learn which note they are in. */
export function noteVault() {
  let value: NoteVault | undefined;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: NoteVault | undefined) {
      const same =
        value?.scopeId === next?.scopeId &&
        value?.note === next?.note &&
        value?.version === next?.version &&
        !value?.open === !next?.open;
      value = next;
      if (!same) for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type NoteVaultStore = ReturnType<typeof noteVault>;

const text = (value: unknown) => String(value ?? '');
const attributes = (dom: HTMLElement) => ({
  src: dom.getAttribute('href') ?? '',
  alt: dom.dataset.alt ?? '',
  title: dom.title,
});

export const pageBlock = $nodeSchema('page_block', () => ({
  group: 'block',
  atom: true,
  isolating: true,
  draggable: true,
  defining: true,
  attrs: {
    src: { default: '', validate: 'string' },
    alt: { default: '', validate: 'string' },
    title: { default: '', validate: 'string' },
  },
  // Copied as rich text it is a link to the page.
  parseDOM: [
    { tag: 'a[data-page-block]', priority: 80, getAttrs: (dom) => attributes(dom as HTMLElement) },
  ],
  toDOM: (node) => [
    'a',
    {
      href: node.attrs.src,
      'data-page-block': '',
      'data-alt': node.attrs.alt,
      title: node.attrs.title,
    },
    node.attrs.alt || node.attrs.src,
  ],
  parseMarkdown: {
    match: (node) => node.type === 'image-block' && isPageLink(text(node.url)),
    runner: (state, node, type) => {
      state.addNode(type, { src: text(node.url), alt: text(node.alt), title: text(node.title) });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'page_block',
    runner: (state, node) => {
      state.openNode('paragraph');
      state.addNode('image', undefined, undefined, {
        url: node.attrs.src,
        alt: node.attrs.alt,
        title: node.attrs.title,
      });
      state.closeNode();
    },
  },
}));

function Page({ node, store }: { node: Node; store: NoteVaultStore }) {
  const vault = useSyncExternalStore(store.subscribe, store.get);
  const [full, setFull] = useState(false);
  const { src, alt, title } = node.attrs as { src: string; alt: string; title: string };
  const path = vault ? pagePath(vault.note, src) : src;
  const caption = pageCaption(src, title || alt);
  return (
    <>
      <div className="page-block-frame">
        {vault && (
          <Suspense fallback={null}>
            <HtmlFrame
              scopeId={vault.scopeId}
              path={path}
              version={vault.version}
              shape="fit"
              label={caption || path}
              full={full}
              onLeaveFull={() => setFull(false)}
              onOpen={vault.open}
            />
          </Suspense>
        )}
        <div className="page-block-tools">
          {vault?.open && (
            <IconButton
              label={t('ステージで開く', 'Open on the stage')}
              icon={<Icon name="arrow" size={15} />}
              onClick={() => vault.open!(path)}
            />
          )}
          <IconButton
            label={t('全画面', 'Full window')}
            icon={<Icon name="expand" size={15} />}
            onClick={() => setFull(true)}
          />
        </div>
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </>
  );
}

export const pageView = (store: NoteVaultStore) =>
  $view(pageBlock.node, (_ctx: Ctx) => (node) => {
    const dom = document.createElement('figure');
    dom.className = 'page-block';
    dom.contentEditable = 'false';
    const root = createRoot(dom);
    const draw = (shown: Node) => root.render(<Page node={shown} store={store} />);
    draw(node);
    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        draw(next);
        return true;
      },
      // A press on a button is the button's; anywhere else on the block selects it.
      stopEvent: (event) => !!(event.target as Element).closest?.('button, [role="dialog"]'),
      ignoreMutation: () => true,
      destroy: () => queueMicrotask(() => root.unmount()),
    };
  });

interface PageFile extends Suggestion {
  path: string;
}

/** The vault's page files, nearest folders first; a large vault is read only so far, not `all`. */
async function findPages(scopeId: string) {
  const found: string[] = [];
  let folders = [''];
  for (let read = 0; folders.length && read < 400 && found.length < 500;) {
    const batch = folders.slice(0, 8);
    folders = folders.slice(8);
    read += batch.length;
    const listed = await Promise.all(
      batch.map((folder) => window.irori.entries(scopeId, folder).catch(() => [])),
    );
    for (const entry of listed.flat()) {
      if (entry.blocked) continue;
      if (entry.directory) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') folders.push(entry.path);
        // The copies kept beside notes are named by their bytes; a name to pick they are not.
      } else if (htmlPreviewPattern.test(entry.name) && !/^page-[a-f0-9]{64}\./.test(entry.name))
        found.push(entry.path);
    }
  }
  return { paths: found, all: !folders.length };
}

const shownPages = 50;
/** The list `/` → HTML opens at the caret: the vault's page files, narrowed by typing. */
export function htmlPicker(store: NoteVaultStore) {
  let pages: ReturnType<typeof findPages> | undefined;
  /** What the rows leave out, said under them. */
  let rest: string | undefined;
  const list = suggestions<PageFile>({
    label: t('HTML ファイル', 'HTML files'),
    // Only the menu opens it.
    trigger: /(?!)/,
    items: (query) =>
      (pages ??= findPages(store.get()?.scopeId ?? '')).then(({ paths, all }) => {
        const wanted = query.toLowerCase();
        const found = paths.filter((path) => path.toLowerCase().includes(wanted));
        rest = !all
          ? t('探していないフォルダーがあります', 'Some folders were not searched')
          : found.length > shownPages
            ? t(`ほか ${found.length - shownPages} 件`, `${found.length - shownPages} more`)
            : undefined;
        if (!paths.length || (!all && !found.length))
          return [{ key: '', path: '', name: t('HTML ファイルがありません', 'No HTML files') }];
        return found.slice(0, shownPages).map((path) => ({
          key: path,
          path,
          name: baseName(path),
          hint: path.split('/').slice(0, -1).join('/'),
          icon: <Icon name="web" size={16} />,
        }));
      }),
    foot: () => rest,
    choose: (file, view, { from, to }) => {
      const tr = view.state.tr.delete(from, to);
      const vault = store.get();
      if (!file.path || !vault) return view.dispatch(tr.scrollIntoView());
      const page = view.state.schema.nodes.page_block.create({
        src: pageLink(vault.note, file.path),
        alt: file.name,
      });
      view.dispatch(insertBlock(isolateLine(tr), page, false).scrollIntoView());
      showAdded(view, page);
    },
  });
  return {
    plugin: $prose(() => list.plugin),
    open(view: EditorView) {
      // Read again: files come and go.
      pages = undefined;
      list.open(view);
    },
  };
}
