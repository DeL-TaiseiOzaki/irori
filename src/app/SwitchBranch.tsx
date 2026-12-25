import { useState } from 'react';
import type { GitBranches } from '../domain/git';
import { t } from '../domain/i18n';
import { Dialog } from './Dialog';
import { ErrorMessage } from './ErrorMessage';
import { Button } from './controls';
import { useAction } from './useAction';
import { useResource } from './useResource';

/**
 * Chooses another branch for a repository to check out: a vault's own, one of its
 * submodules, or a repository in its contents. The branches it has come first, the
 * one checked out among them; then those only its remote has.
 */
export function SwitchBranchDialog({
  name,
  load,
  onSwitch,
  onCancel,
  blocked,
}: {
  /** The repository, as the window names it. */
  name: string;
  load: () => Promise<GitBranches>;
  /** Rejects with the reason when the branch was not switched. */
  onSwitch: (branch: string) => Promise<void>;
  onCancel: () => void;
  /** Why switching waits now, said in place of offering it. */
  blocked?: string;
}) {
  const branches = useResource(load, []);
  const list = branches.data;
  const [chosen, setChosen] = useState('');
  const { busy, error, run } = useAction();
  const title = t('ブランチを切り替え', 'Switch branch');
  const label = t('ブランチ', 'Branch');
  return (
    <Dialog label={title} busy={busy} onClose={onCancel}>
      <form
        className="modal switch-branch"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          if (chosen) void run(() => onSwitch(chosen));
        }}
      >
        <h2>{title}</h2>
        <p className="muted switch-branch-repository">{name}</p>
        <label>
          {label}
          <select
            aria-label={label}
            value={chosen}
            disabled={busy || !list}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="" disabled>
              {list
                ? t('ブランチを選んでください', 'Choose a branch')
                : t('ブランチを読み込んでいます…', 'Loading branches…')}
            </option>
            {list?.local.map((branch) => (
              <option key={branch} value={branch} disabled={branch === list.current}>
                {branch === list.current ? t(`${branch}（現在）`, `${branch} (current)`) : branch}
              </option>
            ))}
            {!!list?.remote.length && (
              <optgroup label={t('リモートのみ', 'Only on the remote')}>
                {list.remote.map((branch) => (
                  <option key={branch} value={branch}>
                    {branch}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {list?.notice && (
          <p className="muted" role="note">
            {list.notice}
          </p>
        )}
        {blocked && (
          <p className="muted" role="note">
            {blocked}
          </p>
        )}
        {(error || branches.error) && <ErrorMessage text={error || branches.error!} />}
        {busy && <p role="status">{t('切り替えています…', 'Switching…')}</p>}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={onCancel}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={t('切り替え', 'Switch')}
            disabled={busy || !chosen || !!blocked}
          />
        </div>
      </form>
    </Dialog>
  );
}
