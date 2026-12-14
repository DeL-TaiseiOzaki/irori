import { useId } from 'react';
import { t } from '../domain/i18n';
import { chooseTerminalShell, useDeviceSettings } from './device-settings';
import { ErrorMessage } from './ErrorMessage';
import { useResource } from './useResource';

export const terminalShellLabel = ['既定のローカルシェル', 'Default local shell'] as const;

/** The saved selection is an id from the host's list, never a command line. */
export function TerminalShellSetting({ onError }: { onError: (error: unknown) => void }) {
  const id = useId();
  const { terminalShell } = useDeviceSettings();
  const { data: shells, error, loading } = useResource(() => window.irori.terminalShells(), []);
  const missing = terminalShell && shells && !shells.some((shell) => shell.id === terminalShell);
  const automatic = t('自動', 'Automatic');
  return (
    <div className="settings-item settings-row">
      <div className="settings-row-text">
        <label className="settings-row-label" htmlFor={id}>
          {t(...terminalShellLabel)}
        </label>
        <p className="settings-description" id={`${id}-description`}>
          {t(
            '次に開くローカルターミナルで使います。SSH 接続ではホストのログインシェルを使います。',
            'Applies to new local terminals. SSH connections use the login shell on the host.',
          )}
        </p>
        {error && <ErrorMessage text={error} />}
        {shells && !shells.length && (
          <p className="settings-note attention">
            {t('使用できるシェルが見つかりません。', 'No usable shell was found.')}
          </p>
        )}
        {missing && shells?.[0] && (
          <p className="settings-note attention">
            {t(
              `選んだシェルが見つからないため、${shells[0].name} を使います。`,
              `The selected shell is unavailable. New terminals will use ${shells[0].name}.`,
            )}
          </p>
        )}
      </div>
      <select
        id={id}
        aria-describedby={`${id}-description`}
        value={terminalShell}
        disabled={loading || !!error}
        style={{ maxWidth: '45%' }}
        onChange={(event) => void chooseTerminalShell(event.target.value).catch(onError)}
      >
        <option value="">{shells?.[0] ? `${automatic} (${shells[0].name})` : automatic}</option>
        {missing && (
          <option value={terminalShell} disabled title={terminalShell}>
            {t('利用できません', 'Unavailable')}
          </option>
        )}
        {shells?.map((shell) => (
          <option key={shell.id} value={shell.id} title={shell.id}>
            {shell.name}
          </option>
        ))}
      </select>
    </div>
  );
}
