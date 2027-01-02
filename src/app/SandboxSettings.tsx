import { useEffect, useState } from 'react';
import { t } from '../domain/i18n';
import { sandboxDays, sandboxDaysDefault } from '../domain/task';
import type { LogsFolder } from '../domain/types';
import { Button } from './controls';
import { ErrorMessage } from './ErrorMessage';
import { Icon } from './Icon';
import { sandboxLabels } from './settings-search';
import { useAction } from './useAction';
import { useResource } from './useResource';

const host = window.irori;

/** How many days a Sandbox is kept, as the settings show and change it. */
export function useSandboxDays() {
  const read = useResource(() => host.sandboxDays(), []);
  const [chosen, setChosen] = useState<number>();
  return {
    days: chosen ?? read.data ?? sandboxDaysDefault,
    choose: async (days: number) => setChosen(await host.chooseSandboxDays(days)),
  };
}

/** The days a Sandbox is kept after its last use (ADR 112 decision 7). */
export function SandboxDaysRow({
  days,
  onChoose,
  onError,
}: {
  days: number;
  onChoose: (days: number) => Promise<void>;
  onError: (error: unknown) => void;
}) {
  const [text, setText] = useState(String(days));
  const { busy, run } = useAction({ onError });
  useEffect(() => setText(String(days)), [days]);
  const leave = () => {
    const next = sandboxDays.safeParse(Number(text));
    if (next.success && next.data !== days) void run(() => onChoose(next.data));
    else setText(String(days));
  };
  return (
    <label className="settings-item settings-row">
      <span className="settings-row-text">
        <span className="settings-row-label">{t(...sandboxLabels.days)}</span>
      </span>
      <input
        type="number"
        className="settings-days"
        min={1}
        max={365}
        value={text}
        disabled={busy}
        onChange={(event) => setText(event.target.value)}
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) leave();
        }}
      />
    </label>
  );
}

/** The folder of this device the work logs are in, which the person may change. */
export function LogsFolderRow() {
  const read = useResource(() => host.logsFolder(), []);
  const [changed, setChanged] = useState<LogsFolder>();
  const { busy, error, run } = useAction();
  const current = changed ?? read.data;
  const choose = (usual?: boolean) =>
    run(async () => {
      const next = await host.chooseLogsFolder(usual);
      if (next) setChanged(next);
    });
  return (
    <div className="settings-item">
      <div className="settings-row">
        <div className="settings-row-text">
          <span className="settings-row-label">{t(...sandboxLabels.place)}</span>
          <p className="settings-description mono settings-path" title={current?.folder}>
            <bdi dir="ltr">{current?.folder}</bdi>
          </p>
        </div>
        {current && !current.usual && (
          <Button
            variant="ghost"
            label={t('既定に戻す', 'Back to default')}
            disabled={busy}
            onClick={() => void choose(true)}
          />
        )}
        <Button
          label={t('フォルダを選ぶ', 'Choose a folder')}
          icon={<Icon name="folder" size={15} />}
          disabled={busy || !current}
          onClick={() => void choose()}
        />
      </div>
      {(error || read.error) && <ErrorMessage text={error || read.error!} />}
    </div>
  );
}
