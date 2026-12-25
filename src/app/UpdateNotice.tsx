import { useRef, useState, useEffect } from 'react';
import type { HostAPI } from '../domain/types';
import type { UpdateCheck, UpdateState, UpdateTarget } from '../domain/updates';
import { t } from '../domain/i18n';
import { Button } from './controls';
import { errorText } from './ErrorMessage';
import './update-notice.css';

export type UpdateHost = Pick<
  HostAPI,
  | 'checkForUpdates'
  | 'openUpdatePage'
  | 'updateState'
  | 'installUpdate'
  | 'cancelUpdate'
  | 'restartToUpdate'
  | 'onEvent'
>;

const mebibytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const message = errorText;

/** What the host knows about updates, including a check irori made by itself. */
export function useUpdateState(host: UpdateHost) {
  const [state, setState] = useState<UpdateState>({ install: { phase: 'idle' } });
  useEffect(() => {
    let alive = true;
    let heard = false;
    const stop = host.onEvent((event) => {
      if (event.type !== 'update') return;
      heard = true;
      setState(event.state);
    });
    void host.updateState().then(
      (value) => {
        if (alive && !heard) setState(value);
      },
      () => {},
    );
    return () => {
      alive = false;
      stop();
    };
  }, [host]);
  return state;
}

/** Whether an update waits for the person: found, downloading, or ready to restart into. */
export function updateWaiting(state: UpdateState) {
  return state.check?.status === 'available' || state.install.phase !== 'idle';
}

export function UpdateNotice({
  host,
  quiet = false,
}: {
  host: UpdateHost;
  /** Among the start screen footer's quiet buttons, the check is one of them. */
  quiet?: boolean;
}) {
  const state = useUpdateState(host);
  // The person's own check, beside what the host knows.
  const [checked, setChecked] = useState<UpdateCheck>();
  const [busy, setBusy] = useState<'' | 'check' | 'open' | 'update'>('');
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function run(kind: 'check' | 'open' | 'update', action: () => Promise<void>) {
    if (busy) return;
    setBusy(kind);
    setError('');
    try {
      await action();
    } catch (e) {
      if (alive.current)
        setError(
          kind === 'update'
            ? message(e)
            : t('更新情報を開けませんでした。', 'Could not open the update information.'),
        );
    } finally {
      if (alive.current) setBusy('');
    }
  }
  const open = (target: UpdateTarget) => void run('open', () => host.openUpdatePage(target));
  // One button: download, verify and stage, then close irori as the window would and start
  // the new version. Staying (a running agent the person keeps) leaves the restart button.
  const update = () =>
    void run('update', async () => {
      if (await host.installUpdate()) await host.restartToUpdate();
    });
  const restart = () => void run('update', async () => void (await host.restartToUpdate()));
  const install = state.install;
  // A version irori found by itself is shown; its other results only answer the person's check.
  const shown = state.check?.status === 'available' ? state.check : checked;
  const working = install.phase === 'downloading' || install.phase === 'preparing';
  const failed = install.phase === 'failed';
  return (
    <div className="update-notice" aria-label={t('アプリの更新', 'App updates')}>
      <Button
        variant={quiet ? 'ghost' : 'secondary'}
        label={busy === 'check' ? t('確認中…', 'Checking…') : t('更新を確認', 'Check for updates')}
        disabled={!!busy || working}
        onClick={() =>
          void run('check', async () => {
            const value = await host.checkForUpdates();
            if (alive.current) setChecked(value);
          })
        }
      />
      {working ? (
        <div className="update-notice-result" role="status">
          {install.phase === 'downloading' ? (
            <>
              <p>
                {t(`${install.version} をダウンロードしています`, `Downloading ${install.version}`)}
              </p>
              <progress
                aria-label={t('ダウンロードの進み具合', 'Download progress')}
                max={install.total}
                value={install.received}
              />
              <p className="update-notice-version">
                {Math.floor((install.received / install.total) * 100)}% ·{' '}
                {mebibytes(install.received)} / {mebibytes(install.total)} MiB
              </p>
              <div className="update-notice-actions">
                <Button
                  variant="ghost"
                  label={t('キャンセル', 'Cancel')}
                  onClick={() => void host.cancelUpdate().catch(() => {})}
                />
              </div>
            </>
          ) : (
            <>
              <p>
                {t(
                  `${install.version} のダウンロードを検証して準備しています`,
                  `Verifying the download of ${install.version} and preparing it`,
                )}
              </p>
            </>
          )}
        </div>
      ) : install.phase === 'ready' ? (
        <div className="update-notice-result" role="status">
          <p>{t(`更新の準備完了: ${install.version}`, `Ready to update: ${install.version}`)}</p>
          <div className="update-notice-actions">
            <Button
              variant="primary"
              label={t('再起動して更新', 'Restart and update')}
              disabled={!!busy}
              onClick={restart}
            />
          </div>
        </div>
      ) : (
        (shown || failed) && (
          <div
            className="update-notice-result"
            role={failed || shown?.status === 'error' ? 'alert' : 'status'}
          >
            {failed && (
              <p>
                {t('更新できませんでした。', 'Could not update.')}
                {install.detail}
              </p>
            )}
            {shown && <p>{shown.detail}</p>}
            {shown?.status === 'available' && (
              <>
                <p className="update-notice-version">
                  {t(
                    `使用中 ${shown.currentVersion} → 公開版 ${shown.release?.version}`,
                    `Current ${shown.currentVersion} → Published ${shown.release?.version}`,
                  )}
                </p>
                {shown.install?.available ? (
                  <>
                    <div className="update-notice-actions">
                      <Button
                        variant="primary"
                        label={
                          failed ? t('再試行', 'Retry') : t('更新して再起動', 'Update and restart')
                        }
                        disabled={!!busy}
                        onClick={update}
                      />
                      <Button
                        label={t('変更点を見る', 'View changes')}
                        disabled={!!busy}
                        onClick={() => open('release')}
                      />
                      {failed && (
                        <Button
                          label={t('インストーラーを取得', 'Get the installer')}
                          disabled={!!busy}
                          onClick={() => open('download')}
                        />
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    {shown.install && (
                      <p className="update-notice-version">{shown.install.detail}</p>
                    )}
                    <div className="update-notice-actions">
                      <Button
                        label={t('インストーラーを取得', 'Get the installer')}
                        disabled={!!busy}
                        onClick={() => open('download')}
                      />
                      <Button
                        label={t('変更点を見る', 'View changes')}
                        disabled={!!busy}
                        onClick={() => open('release')}
                      />
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )
      )}
      {error && (
        <p className="update-notice-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
