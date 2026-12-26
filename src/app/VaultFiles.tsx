import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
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
import { Button, IconButton } from './controls';

const StagePreview = lazy(() =>
  import('./StagePreview').then((module) => ({ default: module.StagePreview })),
);

const host = window.irori;
const noConnections: never[] = [];

/** The file irori mode's files view shows, and where in it to look first. */
export type OverviewFile = { scopeId: string; path: string; target?: PreviewTarget };

/**
 * irori mode's files view (ADR 068): a vault's trees and the file chosen in them,
 * shown as the vault has it, while the irori agent's columns stay beside. Nothing
 * is changed here; **vault で編集** opens the file in its vault.
 */
export function VaultFiles({
  spaces,
  file,
  revisions,
  onOpen,
  onEdit,
  onOpenPath,
  onClose,
  onError,
}: {
  spaces: Space[];
  file?: OverviewFile;
  revisions: ScopeRevisions;
  /** A row of a tree chosen: irori mode shows it, or it goes to its application. */
  onOpen: (space: Space, entry: Entry) => void;
  /** Opens the file on show in its vault, to edit it. */
  onEdit: (file: OverviewFile) => void;
  /** A file a page or a note on show links, opened as any vault link is. */
  onOpenPath: (target: { scopeId: string; path: string }) => void;
  onClose: () => void;
  onError: (error: unknown) => void;
}) {
  useLanguage();
  // The vault whose trees are shown: the file's, until another is chosen.
  const [chosen, setChosen] = useState(file?.scopeId);
  useEffect(() => {
    if (file) setChosen(file.scopeId);
  }, [file?.scopeId, file?.path, file?.target?.n]);
  const space = spaces.find((item) => item.scopeId === chosen) ?? spaces[0];
  const [pageView, setPageView] = useState<{ key?: string; view: 'preview' | 'source' }>();
  const [fullPage, setFullPage] = useState('');
  const leaveFullPage = useCallback(() => setFullPage(''), []);
  const pageFrame = useRef<HtmlFrameHandle>(null);
  const fileSpace = file && spaces.find((item) => item.scopeId === file.scopeId);
  const revision = scopeRevision(revisions, space?.scopeId);
  const rootsRead = useResource(() => host.entries(space!.scopeId, ''), [space?.scopeId], {
    enabled: !!space,
    refresh: revision,
  });
  // Polled as the brain panel polls them; a vault on an SSH host is not (ADR 083).
  const connections = useResource(() => host.cloudConnections(space!.scopeId), [space?.scopeId], {
    enabled: !!space,
    refresh: revision,
    interval: space?.host ? undefined : 5000,
  });
  const layout = usePanelLayout(
    'irori-overview-files',
    ['overview-files-tree', 'overview-files-page'],
    { 'overview-files-tree': 260 },
  );
  // A page file on show, and what its tools chose for it: a search hit opens on its source.
  const key = file && `${file.scopeId}:${file.path}:${file.target?.n ?? ''}`;
  const isPage = !!file && htmlPreviewPattern.test(file.path);
  const view =
    pageView && pageView.key === key ? pageView.view : file?.target ? 'source' : 'preview';
  if (!space) return null;
  const others = spaces.filter((item) => item.scopeId !== space.scopeId);
  const identity = (
    <>
      <BrainTile space={space} size={34} />
      <span className="brain-names side-names">
        <strong>{space.name}</strong>
        {space.host && (
          <small>
            <RemoteVaultPlace space={space} />
          </small>
        )}
      </span>
    </>
  );
  return (
    <PaneGroup className="vault-files" orientation="horizontal" {...layout}>
      <Pane
        id="overview-files-tree"
        className="vault-files-tree-pane"
        defaultSize={260}
        minSize={200}
        maxSize={440}
      >
        <section
          className="brain-panel side-panel vault-files-tree chrome"
          aria-label={t(`${space.name} のファイル`, `Files of ${space.name}`)}
        >
          <header className="brain-header">
            <div className="brain-identity">
              {others.length ? (
                <DropdownMenu
                  className="vault-picker"
                  placement="below"
                  alignment="start"
                  renderTrigger={(trigger) => (
                    <button
                      type="button"
                      {...trigger}
                      className="brain-home-link"
                      aria-label={t(
                        `表示中の ${kindWord(space)}: ${space.name}`,
                        `${kindWord(space)} on show: ${space.name}`,
                      )}
                    >
                      {identity}
                      <Icon name="chevronDown" size={14} />
                    </button>
                  )}
                >
                  {others.map((choice) => (
                    <DropdownMenuItem
                      key={choice.scopeId}
                      icon={<BrainTile space={choice} size={16} />}
                      label={choice.name}
                      onClick={() => setChosen(choice.scopeId)}
                    />
                  ))}
                </DropdownMenu>
              ) : (
                <span className="brain-home-link">{identity}</span>
              )}
            </div>
          </header>
          <VaultSections
            key={space.scopeId}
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
        </section>
      </Pane>
      <PaneSeparator
        className="island-handle"
        aria-label={t('ファイル一覧の幅', 'File list width')}
      />
      <Pane id="overview-files-page" className="vault-files-page-pane" minSize={320}>
        <section className="vault-files-page on-stage" aria-label={t('ファイル', 'File')}>
          {file && fileSpace ? (
            <>
              <header className="stage-bar">
                <Crumbs
                  space={fileSpace}
                  {...fileCrumbs(fileSpace, classify(fileSpace, file.path), file.path, 'off')}
                />
                <div className="stage-actions">
                  {isPage && (
                    <>
                      <PageTools
                        view={view}
                        onView={(next) => setPageView({ key, view: next })}
                        onReload={() => pageFrame.current?.reload()}
                        onFull={() => setFullPage(key!)}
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
                    title={t(`${kindWord(fileSpace)} で編集`, `Edit in ${kindWord(fileSpace)}`)}
                    label={t(`${kindWord(fileSpace)} で編集`, `Edit in ${kindWord(fileSpace)}`)}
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
                  space={fileSpace}
                  path={file.path}
                  revision={scopeRevision(revisions, file.scopeId)}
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
            </>
          ) : (
            <div className="vault-files-empty" aria-label={t('ファイル未選択', 'No file selected')}>
              <Icon name="file" size={24} />
            </div>
          )}
        </section>
      </Pane>
    </PaneGroup>
  );
}
