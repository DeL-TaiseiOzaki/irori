import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Group as PaneGroup,
  Panel as Pane,
  Separator as PaneSeparator,
} from 'react-resizable-panels';
import type { Entry, Space } from '../domain/types';
import { classify } from '../domain/scopes';
import { scopeRevision, type ScopeRevisions } from '../domain/revisions';
import { t } from '../domain/i18n';
import { kindWord } from '../domain/layers';
import { BrainTile } from './BrainTile';
import { VaultSections } from './BrainPanel';
import { Crumbs, fileCrumbs } from './NoteBar';
import { Icon } from './Icon';
import { RemoteVaultPlace } from './RemoteHosts';
import type { PreviewTarget } from './StagePreview';
import type { HtmlFrameHandle } from './HtmlFrame';
import { PageTools } from './PageTools';
import { htmlPreviewPattern } from '../domain/viewers';
import { usePanelLayout } from './usePanelLayout';
import { useResource } from './useResource';
import { useLanguage } from './useLanguage';
import { Button, IconButton, Segmented } from './controls';
import './files-frame.css';

const StagePreview = lazy(() =>
  import('./StagePreview').then((module) => ({ default: module.StagePreview })),
);

const host = window.irori;
const noConnections: never[] = [];

/** The file irori mode's right frame shows, and where in it to look first. */
export type FileOnShow = { scopeId: string; path: string; target?: PreviewTarget };

/**
 * A file read beside a conversation, as its vault has it (ADR 068). Nothing is changed
 * here; **vault で編集** opens it in its vault.
 */
function FileReader({
  space,
  file,
  revision,
  onEdit,
  onOpenPath,
  onClose,
  onError,
}: {
  space: Space;
  file: FileOnShow;
  revision: number;
  onEdit: (file: FileOnShow) => void;
  /** A file a page or a note on show links, opened as any vault link is. */
  onOpenPath: (target: { scopeId: string; path: string }) => void;
  onClose: () => void;
  onError: (error: unknown) => void;
}) {
  const [pageView, setPageView] = useState<{ key: string; view: 'preview' | 'source' }>();
  const [fullPage, setFullPage] = useState('');
  const leaveFullPage = useCallback(() => setFullPage(''), []);
  const pageFrame = useRef<HtmlFrameHandle>(null);
  // A page file on show, and what its tools chose for it: a search hit opens on its source.
  const key = `${file.scopeId}:${file.path}:${file.target?.n ?? ''}`;
  const isPage = htmlPreviewPattern.test(file.path);
  const view = pageView?.key === key ? pageView.view : file.target ? 'source' : 'preview';
  return (
    <section className="frame-file on-stage" aria-label={t('ファイル', 'File')}>
      <header className="stage-bar">
        <Crumbs
          space={space}
          {...fileCrumbs(space, classify(space, file.path), file.path, 'off')}
        />
        <div className="stage-actions">
          {isPage && (
            <>
              <PageTools
                view={view}
                onView={(next) => setPageView({ key, view: next })}
                onReload={() => pageFrame.current?.reload()}
                onFull={() => setFullPage(key)}
                onExternal={() =>
                  void host.openExternal(file.scopeId, file.path, true).catch(onError)
                }
              />
              <span className="stage-divider" aria-hidden="true" />
            </>
          )}
          <Button
            variant="ghost"
            size="md"
            className="vault-files-edit"
            title={t(`${kindWord(space)} で編集`, `Edit in ${kindWord(space)}`)}
            label={t(`${kindWord(space)} で編集`, `Edit in ${kindWord(space)}`)}
            icon={<Icon name="penLine" size={14} />}
            onClick={() => onEdit(file)}
          />
          <IconButton
            label={t('ファイルを閉じる', 'Close the file')}
            title={t('閉じる', 'Close')}
            icon={<Icon name="close" size={16} />}
            onClick={onClose}
          />
        </div>
      </header>
      <Suspense fallback={<p className="hint">{t('開いています…', 'Opening…')}</p>}>
        <StagePreview
          key={`${file.scopeId}:${file.path}`}
          space={space}
          path={file.path}
          revision={revision}
          target={file.target}
          page={
            isPage
              ? {
                  source: view === 'source',
                  full: fullPage === key,
                  onLeaveFull: leaveFullPage,
                  frame: pageFrame,
                }
              : undefined
          }
          onOpenFile={(path) => onOpenPath({ scopeId: file.scopeId, path })}
          onError={onError}
        />
      </Suspense>
    </section>
  );
}

/** One vault of the list as a folder: its trees, read while it is open. */
function VaultFolder({
  space,
  open,
  file,
  revision,
  onToggle,
  onOpen,
  onError,
}: {
  space: Space;
  open: boolean;
  file?: FileOnShow;
  revision: number;
  onToggle: () => void;
  onOpen: (space: Space, entry: Entry) => void;
  onError: (error: unknown) => void;
}) {
  const rootsRead = useResource(() => host.entries(space.scopeId, ''), [space.scopeId], {
    enabled: open,
    refresh: revision,
  });
  // Polled as the brain panel polls them; a vault on an SSH host is not (ADR 083).
  const connections = useResource(() => host.cloudConnections(space.scopeId), [space.scopeId], {
    enabled: open,
    refresh: revision,
    interval: space.host ? undefined : 5000,
  });
  return (
    <section
      className="vault-folder side-panel brain-panel"
      aria-label={t(`${space.name} のファイル`, `Files of ${space.name}`)}
    >
      <button type="button" className="vault-folder-row" aria-expanded={open} onClick={onToggle}>
        <Icon name={open ? 'chevronDown' : 'chevron'} size={12} className="tree-chevron" />
        <BrainTile space={space} size={18} />
        <strong>{space.name}</strong>
        {space.host && (
          <small>
            <RemoteVaultPlace space={space} />
          </small>
        )}
      </button>
      {open && (
        <VaultSections
          space={space}
          roots={
            rootsRead.data || rootsRead.error
              ? { entries: rootsRead.data ?? [], error: rootsRead.error }
              : undefined
          }
          revision={revision}
          selected={file}
          connections={connections.data ?? noConnections}
          onOpen={onOpen}
          onError={onError}
        />
      )}
    </section>
  );
}

/** The vaults of a workspace as folders; the one of the file on show is open. */
function VaultFolders({
  spaces,
  file,
  revisions,
  onOpen,
  onError,
}: {
  spaces: Space[];
  file?: FileOnShow;
  revisions: ScopeRevisions;
  onOpen: (space: Space, entry: Entry) => void;
  onError: (error: unknown) => void;
}) {
  const [open, setOpen] = useState(() =>
    file ? [file.scopeId] : spaces.slice(0, 1).map((space) => space.scopeId),
  );
  useEffect(() => {
    if (file) setOpen((all) => (all.includes(file.scopeId) ? all : [...all, file.scopeId]));
  }, [file?.scopeId, file?.path, file?.target?.n]);
  return (
    <div className="vault-folders chrome">
      {spaces.map((space) => (
        <VaultFolder
          key={space.scopeId}
          space={space}
          open={open.includes(space.scopeId)}
          file={file}
          revision={scopeRevision(revisions, space.scopeId)}
          onToggle={() =>
            setOpen((all) =>
              all.includes(space.scopeId)
                ? all.filter((id) => id !== space.scopeId)
                : [...all, space.scopeId],
            )
          }
          onOpen={onOpen}
          onError={onError}
        />
      ))}
    </div>
  );
}

/**
 * irori mode's right frame (ADR 113, assumption 2): the vaults' files, and with `sandbox` the
 * Sandbox of the session on show behind a switch. A file opened from either is the main
 * thing above them.
 */
export function FilesFrame({
  spaces,
  file,
  revisions,
  sandbox,
  above,
  onOpen,
  onEdit,
  onOpenPath,
  onClose,
  onError,
}: {
  spaces: Space[];
  file?: FileOnShow;
  revisions: ScopeRevisions;
  /** The Sandbox of the session on show; without it the files stand alone. */
  sandbox?: ReactNode;
  /** A page that stands there in place of the file, as a task's log does. */
  above?: ReactNode;
  /** A row of a tree chosen: it is read here, or goes to its application. */
  onOpen: (space: Space, entry: Entry) => void;
  /** Opens the file on show in its vault, to edit it. */
  onEdit: (file: FileOnShow) => void;
  onOpenPath: (target: { scopeId: string; path: string }) => void;
  onClose: () => void;
  onError: (error: unknown) => void;
}) {
  useLanguage();
  const [list, setList] = useState<'files' | 'sandbox'>('files');
  const shown = sandbox ? list : 'files';
  const space = file && spaces.find((item) => item.scopeId === file.scopeId);
  const layout = usePanelLayout(
    'irori-mode-frame',
    above || space ? ['frame-file', 'frame-list'] : ['frame-list'],
    { 'frame-list': '40%' },
  );
  return (
    <PaneGroup className="files-frame" orientation="vertical" {...layout}>
      {(above || (file && space)) && (
        <>
          <Pane id="frame-file" className="frame-file-pane" minSize={160}>
            {above ? (
              <div className="frame-file on-stage">{above}</div>
            ) : (
              file &&
              space && (
                <FileReader
                  space={space}
                  file={file}
                  revision={scopeRevision(revisions, file.scopeId)}
                  onEdit={onEdit}
                  onOpenPath={onOpenPath}
                  onClose={onClose}
                  onError={onError}
                />
              )
            )}
          </Pane>
          <PaneSeparator
            className="section-handle"
            aria-label={t('ファイルの高さ', 'File height')}
          />
        </>
      )}
      <Pane id="frame-list" className="frame-list-pane" defaultSize="40%" minSize={120}>
        {sandbox && (
          <Segmented
            className="frame-switch"
            layout="fill"
            label={t('右の枠の中身', 'What the right frame lists')}
            value={shown}
            onValueChange={setList}
            options={[
              {
                value: 'files',
                label: t('ファイル', 'Files'),
                icon: <Icon name="layers" size={14} />,
              },
              { value: 'sandbox', label: 'Sandbox', icon: <Icon name="sandbox" size={14} /> },
            ]}
          />
        )}
        {/* Hidden rather than gone, so the folders a person opened stay open. */}
        <div className="frame-list" hidden={shown !== 'files'}>
          <VaultFolders
            spaces={spaces}
            file={file}
            revisions={revisions}
            onOpen={onOpen}
            onError={onError}
          />
        </div>
        {shown === 'sandbox' && <div className="frame-list">{sandbox}</div>}
      </Pane>
    </PaneGroup>
  );
}
