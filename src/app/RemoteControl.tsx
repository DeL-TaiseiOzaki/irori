import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Switch } from '@astryxdesign/core/Switch';
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { encode } from 'uqr';
import {
  remoteDeviceLimit,
  type RemoteControlStatus,
  type RemotePairing,
} from '../domain/remote-control';
import { t } from '../domain/i18n';
import { sameStructure } from '../domain/structural';
import { Button } from './controls';
import { ErrorMessage, errorText } from './ErrorMessage';
import { shortWhen } from './display';
import { hostEvents } from './host-events';
import { useAction } from './useAction';
import './remote-control.css';

const host = window.irori;

/*
 * Remote control as this window knows it (ADR 092, ADR 096): read once for every
 * part that shows it and again on each `remoteControl` event — the connection to
 * the relay, a pairing, a device paired, revoked, connected or gone.
 */
type ControlState = { status?: RemoteControlStatus; error?: string };
let state: ControlState = {};
const listeners = new Set<() => void>();
let reading = false,
  again = false;
let stop: (() => void) | undefined;
function read() {
  if (reading) {
    again = true;
    return;
  }
  reading = true;
  void host
    .remoteControl()
    .then(
      (status): ControlState => ({ status }),
      (error: unknown) => ({ ...state, error: errorText(error) }),
    )
    .then((next) => {
      reading = false;
      if (!sameStructure(next, state)) {
        state = next;
        for (const listener of listeners) listener();
      }
      if (again) {
        again = false;
        read();
      }
    });
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stop) {
    stop = hostEvents.onEvent((event) => {
      if (event.type === 'remoteControl') read();
    });
    read();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stop?.();
    stop = undefined;
  };
}

/** Remote control's status, kept current by the host's events. */
export function useRemoteControl() {
  return useSyncExternalStore(subscribe, () => state);
}

/** What the settings' side list says of remote control. */
export function remoteControlSummary(status?: RemoteControlStatus) {
  if (!status?.enabled) return { text: t('オフ', 'Off') };
  if (status.state === 'failed') return { text: t('エラー', 'Error'), attention: true };
  const connected = status.devices.filter((device) => device.connected).length;
  return {
    text: connected ? t(`オン・接続 ${connected}`, `On, ${connected} connected`) : t('オン', 'On'),
    // A computer paired devices can reach from anywhere is worth seeing from the list.
    attention: true,
  };
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="settings-block" aria-label={title}>
      {title && <h4>{title}</h4>}
      <div className="settings-group">{children}</div>
    </section>
  );
}

/** The pairing link as a QR code, drawn as one path so it stays sharp at any size. */
function QrCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  let path = '';
  data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    }),
  );
  return (
    <svg
      className="remote-qr"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

function useNow(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

function Pairing({
  pairing,
  onCancel,
  busy,
}: {
  pairing: RemotePairing;
  onCancel: () => void;
  busy: boolean;
}) {
  const now = useNow(true);
  const left = Math.max(0, Math.ceil((Date.parse(pairing.expiresAt) - now) / 1000));
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <div className="settings-item remote-pairing" data-testid="remote-pairing">
      <QrCode text={pairing.url} label={t('ペアリング用の QR コード', 'QR code for pairing')} />
      <div className="remote-pairing-text">
        <strong className="settings-row-label">
          {t(
            'irori アプリかスマートフォンのカメラで読み取ってください',
            'Scan this with the irori app or the phone’s camera',
          )}
        </strong>
        <p className="settings-description">
          {t(
            'アプリか開いたページでペアリングすると、そのデバイスがこの一覧に加わります。コードは一度だけ使えます。',
            'Pair in the app or on the page that opens, and the device joins this list. The code works once.',
          )}
        </p>
        <details className="remote-link">
          <summary>{t('カメラを使わずに開く', 'Open without a camera')}</summary>
          <p className="settings-description">
            {t(
              'このリンクをデバイスのブラウザで開きます。ほかの人には見せないでください。',
              'Open this link in the device’s browser. Do not share it.',
            )}
          </p>
          <p className="mono remote-link-url" data-testid="remote-pairing-url">
            {pairing.url}
          </p>
        </details>
        <p className="settings-description" role="timer" aria-live="off">
          {left
            ? t(`あと ${clock} で無効になります`, `Stops working in ${clock}`)
            : t('コードの期限が切れました', 'The code has expired')}
        </p>
        <Button label={t('取り消す', 'Cancel')} disabled={busy} onClick={onCancel} />
      </div>
    </div>
  );
}

/** The settings' remote control part (ADR 092). */
export function RemoteControlSettings() {
  const { status, error } = useRemoteControl();
  const change = useAction();
  const pair = useAction();
  const revoke = useAction();
  const [pairing, setPairing] = useState<RemotePairing>();
  const switchId = useId();
  // The code on show leaves once it is used, cancelled or replaced on another window.
  const shown = pairing && status?.pairing?.expiresAt === pairing.expiresAt ? pairing : undefined;

  if (!status)
    return error ? (
      <ErrorMessage text={error} />
    ) : (
      <p className="settings-item settings-description" role="status">
        <Spinner size="sm" aria-hidden /> {t('読み込んでいます…', 'Loading…')}
      </p>
    );

  const configure = (input: { enabled: boolean }) =>
    void change.run(() => host.setRemoteControl(input));
  const online = status.state === 'online';
  const full = status.devices.length >= remoteDeviceLimit;
  const switchDisabled = change.busy;

  return (
    <>
      <p className="settings-description">
        {t(
          'irori アプリやスマートフォン・タブレットのブラウザから、このパソコンの vault agent の会話を見て、指示を送り、許可や質問に答え、実行を止められます。どこにいても、ペアリングしたデバイスだけがつながります。',
          'From the irori app or a phone or tablet browser, follow this computer’s vault agent conversations, send instructions, answer permission requests and questions, and stop runs. Only paired devices connect, wherever they are.',
        )}
      </p>
      <Group>
        <div className="settings-item settings-row">
          <div className="settings-row-text">
            {/* The row's title turns the switch as a label would, and only when the switch can. */}
            <span
              className="settings-row-label remote-switch-label"
              id={`${switchId}-label`}
              data-disabled={switchDisabled || undefined}
              onClick={() => !switchDisabled && configure({ enabled: !status.enabled })}
            >
              {t('リモート操作を使う', 'Use remote control')}
            </span>
            <p className="settings-description" id={`${switchId}-state`}>
              {online
                ? t(`接続済み・${status.relay}`, `Connected via ${status.relay}`)
                : status.state === 'connecting'
                  ? t(`${status.relay} に接続しています…`, `Connecting to ${status.relay}…`)
                  : status.state === 'failed'
                    ? t('リレーに接続できませんでした', 'Could not connect to the relay')
                    : t(
                        'オンにすると、このパソコンが irori のリレーに接続し、ペアリングしたデバイスからの操作を待ちます。',
                        'When on, this computer connects to irori’s relay and waits for its paired devices.',
                      )}
            </p>
          </div>
          <Switch
            className="settings-switch"
            size="sm"
            label={t('リモート操作を使う', 'Use remote control')}
            isLabelHidden
            aria-labelledby={`${switchId}-label`}
            aria-describedby={`${switchId}-state`}
            value={status.enabled}
            isDisabled={switchDisabled}
            onChange={(on) => configure({ enabled: on })}
          />
        </div>
        {status.notice && (
          <div className="settings-item">
            <ErrorMessage text={status.notice} />
          </div>
        )}
        {status.error && (
          <div className="settings-item">
            <ErrorMessage text={status.error} />
          </div>
        )}
        {change.error && (
          <div className="settings-item">
            <ErrorMessage text={change.error} />
          </div>
        )}
      </Group>
      <Group title={t('デバイス', 'Devices')}>
        {shown ? (
          <Pairing
            pairing={shown}
            busy={pair.busy}
            onCancel={() =>
              void pair.run(async () => {
                await host.cancelRemotePairing();
                setPairing(undefined);
              })
            }
          />
        ) : (
          <div className="settings-item settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label">
                {t('デバイスをペアリング', 'Pair a device')}
              </span>
              <p className="settings-description">
                {!online
                  ? t(
                      '先にリモート操作をオンにして、接続されるのを待ってください。',
                      'Turn remote control on first, and wait until it is connected.',
                    )
                  : full
                    ? t(
                        `ペアリングできるのは ${remoteDeviceLimit} 台までです。使わないデバイスを解除してください。`,
                        `Up to ${remoteDeviceLimit} devices can be paired. Remove one you no longer use.`,
                      )
                    : t(
                        'QR コードを表示します。読み取ったデバイスだけがこのパソコンを操作できます。',
                        'Shows a QR code. Only the device that scans it can control this computer.',
                      )}
              </p>
            </div>
            <Button
              label={t('ペアリング', 'Pair')}
              variant="primary"
              disabled={!online || full || pair.busy}
              onClick={() => void pair.run(async () => setPairing(await host.pairRemoteDevice()))}
            />
          </div>
        )}
        {pair.error && (
          <div className="settings-item">
            <ErrorMessage text={pair.error} />
          </div>
        )}
        {status.devices.map((device) => (
          <div className="settings-item settings-row" key={device.id} data-device={device.name}>
            <div className="settings-row-text" style={{ overflowWrap: 'anywhere' }}>
              <strong className="settings-row-label remote-device-name">
                {device.connected && (
                  <i className="remote-live" aria-label={t('接続済み', 'Connected')} />
                )}
                {device.name}
              </strong>
              <p className="settings-description">
                {[
                  t(
                    `ペアリング ${shortWhen(device.pairedAt)}`,
                    `Paired ${shortWhen(device.pairedAt)}`,
                  ),
                  device.connected
                    ? t('接続済み', 'Connected')
                    : device.lastSeenAt
                      ? t(
                          `最終接続 ${shortWhen(device.lastSeenAt)}`,
                          `Last seen ${shortWhen(device.lastSeenAt)}`,
                        )
                      : '',
                ]
                  .filter(Boolean)
                  .join(t('・', ' · '))}
              </p>
            </div>
            <Button
              label={t('解除', 'Remove')}
              variant="destructive"
              disabled={revoke.busy}
              onClick={() => void revoke.run(() => host.revokeRemoteDevice(device.id))}
            />
          </div>
        ))}
        {revoke.error && (
          <div className="settings-item">
            <ErrorMessage text={revoke.error} />
          </div>
        )}
        {!status.devices.length && (
          <div className="settings-item">
            <EmptyState
              headingLevel={4}
              title={t('ペアリングしたデバイスはありません', 'No paired devices')}
              description={t(
                'ペアリングしたデバイスはここに並び、いつでも解除できます。',
                'Paired devices are listed here, and can be removed at any time.',
              )}
            />
          </div>
        )}
      </Group>
      <p className="settings-note">
        {t(
          'やりとりはデバイスごとの鍵で暗号化され、中継するリレーには読めません。スマートフォンから始めた会話は標準のアクセスで動き、許可の要求はスマートフォンにも届きます。',
          'Messages are encrypted with a key for each device, which the relay that carries them cannot read. A conversation started from the phone runs in the standard access, and its permission requests reach the phone.',
        )}
      </p>
    </>
  );
}
