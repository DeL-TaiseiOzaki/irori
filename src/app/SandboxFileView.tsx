import { lazy, Suspense, useMemo } from 'react';
import { t } from '../domain/i18n';
import type { PlacedTask } from '../domain/task';
import { opensInIrori, viewerKind } from '../domain/viewers';
import { ErrorMessage } from './ErrorMessage';
import { Crumbs } from './NoteBar';
import { StageView } from './StageView';
import { useResource } from './useResource';

const PageEditor = lazy(() => import('./PageEditor').then((m) => ({ default: m.PageEditor })));
const CsvPreview = lazy(() => import('./CsvPreview').then((m) => ({ default: m.CsvPreview })));
const FileViewer = lazy(() => import('./FileViewer').then((m) => ({ default: m.FileViewer })));

const host = window.irori;
const ignore = () => {};

/**
 * A file of a Sandbox that is in no vault, as the irori agent's own is (ADR 112): read from
 * the task and shown as a vault's file would be, without editing. A vault's own Sandbox is a
 * folder of that vault, and its files open as any other of it.
 */
export function SandboxFileView({
  held,
  file,
  unseen,
  onClose,
  onError,
}: {
  held: PlacedTask;
  file: string;
  /** Another screen is over it. */
  unseen: boolean;
  onClose: () => void;
  onError: (error: unknown) => void;
}) {
  const { scopeId, workspaceId, task } = held;
  const name = file.slice(file.lastIndexOf('/') + 1);
  const viewer = viewerKind(file);
  const read = useResource(
    async () => {
      if (!opensInIrori(file))
        throw Error(t('このファイルは表示できません。', 'This file cannot be shown.'));
      const bytes = await host.taskFileBytes(scopeId, task.id, file, workspaceId);
      const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
      return {
        bytes,
        hash: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(''),
      };
    },
    [scopeId, workspaceId, task.id, file],
    { interval: 5000, unseen },
  );
  const { data } = read;
  const text = useMemo(
    () => (data && !viewer ? new TextDecoder().decode(data.bytes) : ''),
    [data?.hash, viewer],
  );
  const folders = file
    .split('/')
    .slice(0, -1)
    .map((label) => ({ label, className: 'folder' }));
  return (
    <StageView
      key={file}
      label={name}
      onClose={onClose}
      crumbs={<Crumbs items={[{ icon: 'sandbox', label: task.title }, ...folders]} here={name} />}
    >
      {read.error && <ErrorMessage text={read.error} />}
      {data && (
        <div className="document-scroll">
          <Suspense fallback={<p className="hint">{t('開いています…', 'Opening…')}</p>}>
            {viewer ? (
              <FileViewer
                doc={{ scopeId, path: file, text: '', hash: data.hash, viewer }}
                load={async () => data.bytes}
                onLink={(url) => void host.openUrl(url).catch(onError)}
              />
            ) : /\.csv$/i.test(file) ? (
              <CsvPreview text={text} />
            ) : (
              <PageEditor
                key={data.hash}
                positionKey={JSON.stringify(['sandbox', task.id, file])}
                page={false}
                properties={null}
                text={text}
                mode={/\.md$/i.test(file) ? 'rich' : 'source'}
                filename={file}
                readOnly
                onChange={ignore}
                onError={onError}
                resolveImage={() => Promise.reject(Error(name))}
              />
            )}
          </Suspense>
        </div>
      )}
    </StageView>
  );
}
