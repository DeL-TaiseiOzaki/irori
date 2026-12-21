import { t } from '../domain/i18n';
import { Icon } from './Icon';
import { Button } from './controls';
import { ErrorMessage } from './ErrorMessage';
import { useAction } from './useAction';
import { useResource } from './useResource';
import { hostEvents } from './host-events';
import { useEffect, useState } from 'react';
import './irori-agent-folder.css';

const host = window.irori;

export const iroriAgentFolderLabel = [
  'irori agent の Schema フォルダ',
  'irori agent Schema folder',
] as const;

/** The folder and the setup state can also change in another window of this workspace. */
export function useAgentFolderRevision(workspaceId: string | null) {
  const [revision, setRevision] = useState(0);
  useEffect(
    () =>
      hostEvents.onEvent((event) => {
        if (event.type === 'iroriAgentFolder' && event.workspaceId === workspaceId)
          setRevision((value) => value + 1);
      }),
    [workspaceId],
  );
  return [revision, setRevision] as const;
}

/**
 * The irori agent's Schema for this workspace (ADR 044): `~/irori/you`
 * unless the workspace chose another folder. Its runs, its Schema and its
 * screens follow the choice at once; a run under way keeps its folder.
 */
export function IroriAgentFolderSection({
  workspaceId,
  showPath = true,
  onChanged,
}: {
  workspaceId: string;
  /** The irori agent's screen names the folder in its header already. */
  showPath?: boolean;
  onChanged: () => void;
}) {
  const [revision, setRevision] = useAgentFolderRevision(workspaceId);
  const folder = useResource(() => host.iroriAgentFolder(workspaceId), [workspaceId], {
    refresh: revision,
  });
  const { busy, error, run } = useAction();
  const change = (operation: () => Promise<unknown>) =>
    run(async () => {
      await operation();
      setRevision((value) => value + 1);
      onChanged();
    });
  const current = folder.data;
  const label = t(...iroriAgentFolderLabel);
  return (
    <section className="agent-folder" aria-label={label}>
      <small>{label}</small>
      {showPath && (
        <span className="agent-folder-path mono" title={current?.path}>
          <bdi dir="ltr">{current?.path ?? ''}</bdi>
        </span>
      )}
      {current?.missing && (
        <small role="alert">
          {t(
            `${current.missing} が見つからないため、既定のフォルダを使っています。`,
            `${current.missing} is not there, so the default folder is used.`,
          )}
        </small>
      )}
      <div className="agent-folder-actions">
        <Button
          type="button"
          size="md"
          label={t('開く', 'Open')}
          icon={<Icon name="folder" size={15} />}
          disabled={busy || !current}
          onClick={() => void run(() => host.openIroriAgentFolder(workspaceId))}
        />
        <Button
          type="button"
          size="md"
          label={t('フォルダを選ぶ', 'Choose a folder')}
          disabled={busy}
          onClick={() =>
            void change(async () => {
              const chosen = await host.chooseFolder();
              if (chosen) await host.setIroriAgentFolder(workspaceId, chosen);
            })
          }
        />
        {current?.chosen && (
          <Button
            type="button"
            size="md"
            label={t('既定に戻す', 'Use the default')}
            disabled={busy}
            onClick={() => void change(() => host.setIroriAgentFolder(workspaceId, null))}
          />
        )}
      </div>
      {(error || folder.error) && <ErrorMessage text={error || folder.error!} />}
    </section>
  );
}
