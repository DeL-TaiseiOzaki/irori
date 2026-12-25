import { lazy, Suspense, useId, useRef, type Ref } from 'react';
import { isPropertyPage } from '../domain/scopes';
import { htmlPreviewPattern } from '../domain/viewers';
import { t } from '../domain/i18n';
import { lineTarget, type SearchTarget } from '../editor/search-navigation';
import type { Space } from '../domain/types';
import type { HtmlFrameHandle } from './HtmlFrame';
import { useResource } from './useResource';

const PageEditor = lazy(() => import('./PageEditor').then((m) => ({ default: m.PageEditor })));
const CsvPreview = lazy(() => import('./CsvPreview').then((m) => ({ default: m.CsvPreview })));
const HtmlFrame = lazy(() => import('./HtmlFrame').then((m) => ({ default: m.HtmlFrame })));
const FileViewer = lazy(() => import('./FileViewer').then((m) => ({ default: m.FileViewer })));

const host = window.irori;
const ignore = () => {};

/** A place to bring into view once: a search hit, or a line a path link names. */
export type PreviewTarget = { line: number; search?: SearchTarget; n: number };

/**
 * The file on show in a stage column without the focus (ADR 052), and in irori
 * mode's files view (ADR 068): read from the vault and shown as the editor would,
 * without editing. It is read again when the vault's files change, so a save in
 * the focused column shows here too. A target is brought into view when it comes,
 * not again when the file is read again, so an agent's edits do not move the reader.
 */
export function StagePreview({
  space,
  path,
  revision,
  target,
  page,
  onFollowLink,
  onOpenFile,
  onError,
}: {
  space: Space;
  path: string;
  revision: number;
  target?: PreviewTarget;
  /** A page file's view and frame, where the bar above has a page's tools (ADR 105). */
  page?: { source: boolean; full: boolean; onLeaveFull: () => void; frame: Ref<HtmlFrameHandle> };
  onFollowLink?: (href: string) => void;
  /** Opens another file of the vault, which a page on show links. */
  onOpenFile: (path: string) => void;
  onError: (error: unknown) => void;
}) {
  const applied = useRef<number>(undefined);
  // The editor is made again for each version of the file; it keeps this preview's own
  // reading position, apart from the focused editor's and any other preview's.
  const preview = useId();
  const read = useResource(() => host.read(space.scopeId, path), [space.scopeId, path], {
    refresh: revision,
  });
  const doc = read.data;
  const rich = /\.md$/i.test(path);
  const pending = target && applied.current !== target.n ? target : undefined;
  if (!doc)
    return read.error ? (
      <p className="hint" role="status">
        {read.error}
      </p>
    ) : null;
  return (
    <div className="document-scroll">
      <Suspense fallback={<p className="hint">{t('開いています…', 'Opening…')}</p>}>
        {doc.viewer ? (
          <FileViewer
            key={`${doc.scopeId}:${doc.path}`}
            doc={{ ...doc, viewer: doc.viewer }}
            load={(scopeId, file) => host.viewerBytes(scopeId, file)}
            onExternal={() => void host.openExternal(doc.scopeId, doc.path, true).catch(onError)}
            onLink={(url) => void host.openUrl(url).catch(onError)}
          />
        ) : /\.csv$/i.test(path) && !target ? (
          <CsvPreview key={`${doc.scopeId}:${doc.path}`} text={doc.text} />
        ) : htmlPreviewPattern.test(path) && !(page ? page.source : target) ? (
          <HtmlFrame
            key={`${doc.scopeId}:${doc.path}`}
            ref={page?.frame}
            full={page?.full}
            onLeaveFull={page?.onLeaveFull}
            shape="fill"
            scopeId={doc.scopeId}
            path={doc.path}
            text={doc.text}
            version={revision}
            onOpen={onOpenFile}
            onError={onError}
          />
        ) : (
          <PageEditor
            key={`${doc.hash}:${target?.n ?? 0}`}
            positionKey={JSON.stringify([preview, doc.scopeId, doc.path])}
            page={!doc.cloud && isPropertyPage(space, path)}
            properties={null}
            text={doc.text}
            mode={rich ? 'rich' : 'source'}
            filename={path}
            readOnly
            searchTarget={pending && (pending.search ?? lineTarget(doc.text, pending.line, rich))}
            onSearchResult={() => {
              applied.current = pending?.n;
            }}
            onChange={ignore}
            onFollowLink={onFollowLink}
            onError={onError}
            resolveImage={(url) => host.readImage(doc.scopeId, doc.path, url)}
            vault={{ scopeId: doc.scopeId, version: revision, open: onOpenFile }}
          />
        )}
      </Suspense>
    </div>
  );
}
