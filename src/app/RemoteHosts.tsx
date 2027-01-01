import { Spinner } from '@astryxdesign/core/Spinner';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Space } from '../domain/types';
import type {
  RemoteFolders,
  RemoteHost,
  RemoteHostQuestion,
  SshConfigHost,
} from '../domain/remote-hosts';
import { remotePath, sshDestination } from '../domain/remote-hosts';
import { namedLayers, type NamedLayer } from '../domain/layers';
import { refusedField } from '../domain/git';
import { baseName } from '../domain/paths';
import { t } from '../domain/i18n';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { Button, NONE } from './controls';
import { ErrorMessage, errorText } from './ErrorMessage';
import { LayerChoice } from './LayerChoice';
import { useFieldProblems } from './FieldProblem';
import { hostEvents } from './host-events';
import { useAction } from './useAction';
import { VaultCard } from './VaultCard';
import { useResource } from './useResource';
import { sameStructure } from '../domain/structural';
import './remote-hosts.css';

const host = window.irori;

/*
 * The SSH hosts this device knows (ADR 061), read once for every part of the
 * window that shows them and read again on each `hosts` event: a host added,
 * changed or removed, its connection or its progress, or its vaults.
 */
type HostsState = { hosts?: RemoteHost[]; error?: string; version: number };
let state: HostsState = { version: 0 };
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
    .remoteHosts()
    .then(
      (hosts): HostsState => ({ hosts, version: state.version + 1 }),
      (error: unknown) => ({ ...state, error: errorText(error), version: state.version + 1 }),
    )
    .then((next) => {
      reading = false;
      // The same hosts as before leave every part that shows them as it is.
      if (!sameStructure(next.hosts, state.hosts) || next.error !== state.error) {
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
      if (event.type === 'hosts') read();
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

/** The SSH hosts as the window knows them, kept current by the host's events. */
export function useRemoteHosts() {
  return useSyncExternalStore(subscribe, () => state);
}

/** The SSH host a vault lives on, as last read; undefined for a vault of this computer. */
export function useHostOf(space?: Space) {
  const { hosts } = useRemoteHosts();
  return space?.host && hosts?.find((item) => item.id === space.host!.id);
}

const destinationOf = (remote: Pick<RemoteHost, 'destination' | 'port'>) =>
  remote.port ? `${remote.destination}:${remote.port}` : remote.destination;

/** A host's connection in a few words, with what irori is doing or why it could not. */
export function hostStateText(remote: RemoteHost) {
  switch (remote.state) {
    case 'connected':
      return remote.about
        ? t(
            `接続済み・${remote.about.user}@${remote.about.hostname}（${remote.about.platform} ${remote.about.arch}）`,
            `Connected · ${remote.about.user}@${remote.about.hostname} (${remote.about.platform} ${remote.about.arch})`,
          )
        : t('接続済み', 'Connected');
    case 'connecting':
      return remote.detail
        ? t(`接続中・${remote.detail}`, `Connecting · ${remote.detail}`)
        : t('接続中…', 'Connecting…');
    case 'error':
      return remote.detail
        ? t(`エラー・${remote.detail}`, `Error · ${remote.detail}`)
        : t('エラー', 'Error');
    default:
      return t('未接続', 'Not connected');
  }
}

/** The connection as one line; why it failed is an error's message, shown where that is. */
function HostStateLine({ remote }: { remote: RemoteHost }) {
  return (
    <span className="remote-state" data-state={remote.state} role="status">
      {remote.state === 'connecting' ? (
        <Spinner size="md" shade="inherit" aria-hidden className="remote-spin" />
      ) : (
        <i aria-hidden="true" />
      )}
      <span>{remote.state === 'error' ? t('エラー', 'Error') : hostStateText(remote)}</span>
    </span>
  );
}

/** Connects to a host now, which the person asked for; the first time uploads irori's files there. */
function useConnect(id: string) {
  const action = useAction();
  return {
    ...action,
    connect: () => action.run(() => host.connectRemoteHost(id)),
  };
}

/** Adds an SSH host, or changes one: its name, what `ssh` is given, and a port. */
export function HostForm({
  remote,
  onSaved,
  onCancel,
  size = 'sm',
}: {
  /** The host being changed; a new one without. */
  remote?: RemoteHost;
  onSaved: (remote: RemoteHost) => void;
  onCancel?: () => void;
  /** `md` where the form is a dialog's content and its buttons the dialog's. */
  size?: 'sm' | 'md';
}) {
  const [name, setName] = useState(remote?.name ?? ''),
    [destination, setDestination] = useState(remote?.destination ?? ''),
    [port, setPort] = useState(remote?.port ? String(remote.port) : '');
  const { busy, error, setError, run } = useAction();
  const { hosts } = useRemoteHosts();
  const label = remote
    ? t('SSH ホストを編集', 'Edit the SSH host')
    : t('SSH ホストを追加', 'Add an SSH host');
  const number = Number(port);
  const fields = useFieldProblems(
    {
      name: !name.trim()
        ? t('名前を入力してください。', 'Enter a name.')
        : hosts?.some((item) => item.name === name.trim() && item.id !== remote?.id)
          ? t('同じ名前の SSH ホストがあります。', 'An SSH host with that name exists.')
          : '',
      destination: sshDestination.safeParse(destination).success
        ? ''
        : t(
            'user@host か、ssh の設定にある Host 名にしてください（空白や記号で始まる名前は使えません）。',
            'Use user@host or a Host of your ssh configuration, without spaces or a leading symbol.',
          ),
      port:
        !port.trim() || (Number.isInteger(number) && number >= 1 && number <= 65535)
          ? ''
          : t('1〜65535 の数にしてください。', 'Use a port from 1 to 65535.'),
    },
    { busy },
  );
  const nameCheck = fields.check('name'),
    destinationCheck = fields.check('destination'),
    portCheck = fields.check('port');
  async function submit() {
    setError('');
    if (!fields.pass()) return;
    await run(async () => {
      const saved = await host.saveRemoteHost({
        ...(remote && { id: remote.id }),
        name: name.trim(),
        destination: destination.trim(),
        ...(port.trim() && { port: Number(port) }),
      });
      onSaved(saved);
    });
  }
  return (
    <form
      className="remote-host-form"
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void submit();
      }}
    >
      <label>
        <span>{t('名前', 'Name')}</span>
        <input
          aria-label={t('SSH ホストの名前', 'SSH host name')}
          value={name}
          maxLength={60}
          placeholder={t('研究室のサーバー', 'Lab server')}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
          {...nameCheck.attributes}
        />
        {nameCheck.note}
      </label>
      <label>
        <span>{t('接続先', 'Destination')}</span>
        <input
          aria-label={t('SSH の接続先', 'SSH destination')}
          className="mono"
          value={destination}
          placeholder={t(
            'user@host または ssh の設定の Host 名',
            'user@host, or a Host of your ssh configuration',
          )}
          spellCheck={false}
          autoCapitalize="off"
          disabled={busy}
          onChange={(event) => setDestination(event.target.value)}
          {...destinationCheck.attributes}
        />
        {destinationCheck.note}
      </label>
      <label className="remote-port">
        <span>{t('ポート（省略可）', 'Port (optional)')}</span>
        <input
          aria-label={t('SSH のポート', 'SSH port')}
          className="mono"
          inputMode="numeric"
          value={port}
          placeholder="22"
          disabled={busy}
          onChange={(event) => setPort(event.target.value)}
          {...portCheck.attributes}
        />
        {portCheck.note}
      </label>
      {error && <ErrorMessage text={error} />}
      <div className="remote-actions">
        {onCancel && (
          <Button
            variant="ghost"
            size={size}
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={onCancel}
          />
        )}
        <Button
          type="submit"
          variant="primary"
          size={size}
          disabled={busy}
          label={
            busy ? t('保存しています…', 'Saving…') : remote ? t('保存', 'Save') : t('追加', 'Add')
          }
        />
      </div>
    </form>
  );
}

/** What the ssh configuration says of a host, in one line; nothing when it says no more than the name. */
function configPlace(item: SshConfigHost) {
  const place = `${item.user ? `${item.user}@` : ''}${item.hostName ?? item.alias}${
    item.port ? `:${item.port}` : ''
  }`;
  return place === item.alias ? '' : place;
}

/** How many hosts of the ssh configuration are shown at once, and from how many a filter is offered. */
const configRows = { shown: 50, filter: 8 };

/**
 * The hosts of the person's own ssh configuration that are not SSH hosts here
 * yet (ADR 061, amended): one click adds one by its name alone, as VS Code's
 * Remote-SSH connects to one. `ssh` reads the rest from the configuration each
 * time it connects, so a change there needs none here. A long list is filtered
 * by typing, as Remote-SSH's is.
 */
function ConfigHosts({
  action,
  onAdded,
}: {
  /** What a click on a host goes on to do, said on its row. */
  action: string;
  onAdded: (remote: RemoteHost) => void;
}) {
  const { hosts, version } = useRemoteHosts();
  // Read again when the hosts change, and each time a part that offers them opens.
  const config = useResource(() => host.sshConfigHosts(), [], { refresh: version });
  const { busy, error, run } = useAction();
  const [query, setQuery] = useState('');
  // A host added by its name is known by that name; one given a port is another connection.
  const known = new Set((hosts ?? []).filter((item) => !item.port).map((item) => item.destination));
  const offered = (config.data ?? []).filter((item) => !known.has(item.alias));
  if (!offered.length) return null;
  const wanted = query.trim().toLowerCase();
  const found = wanted
    ? offered.filter((item) =>
        [item.alias, item.hostName, item.user].some((said) => said?.toLowerCase().includes(wanted)),
      )
    : offered;
  const more = found.length - configRows.shown;
  const add = (item: SshConfigHost) =>
    run(async () => {
      // Its name here is its name there; one already taken here gets a number.
      const taken = new Set((hosts ?? []).map((remote) => remote.name));
      const base = item.alias.slice(0, 56);
      let name = base;
      for (let count = 2; taken.has(name); count++) name = `${base} ${count}`;
      onAdded(await host.saveRemoteHost({ name, destination: item.alias }));
    });
  const title = t('ssh の設定にあるホスト', 'Hosts in your ssh configuration');
  return (
    <section className="remote-config" aria-label={title}>
      <h5>
        {title}
        <small className="mono">~/.ssh/config</small>
      </h5>
      {offered.length > configRows.filter && (
        <input
          type="search"
          aria-label={t(
            'ssh の設定のホストを絞り込む',
            'Filter the hosts of your ssh configuration',
          )}
          placeholder={t(
            `${offered.length} 件のホストを名前で絞り込む`,
            `Filter ${offered.length} hosts by name`,
          )}
          value={query}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <ul>
        {found.slice(0, configRows.shown).map((item) => {
          const place = configPlace(item);
          return (
            <li key={item.alias}>
              <button
                type="button"
                className="remote-choice-host"
                disabled={busy}
                onClick={() => void add(item)}
              >
                <Icon name="server" size={16} />
                <span>
                  <strong>{item.alias}</strong>
                  {place && <small className="mono">{place}</small>}
                </span>
                <span className="remote-config-action">{action}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {!found.length && <p className="hint">{NONE}</p>}
      {more > 0 && <p className="hint mono">+{more}</p>}
      {error && <ErrorMessage text={error} />}
    </section>
  );
}

/**
 * What `ssh` asks while it signs in to a host, asked in this window (ADR 061,
 * amended): a password, a key's passphrase, a verification code, or whether to
 * trust a host's key. The words are ssh's own, and for a password or a code the
 * host's; what is typed goes to `ssh` and is kept nowhere. Mounted once for the
 * window, so that it shows whatever part asked for the connection.
 */
export function SshQuestions() {
  const { hosts } = useRemoteHosts();
  const remote = hosts?.find((item) => item.asking);
  const asking = remote?.asking;
  // An answered question stays a moment, unanswerable, while `ssh` goes on: its next
  // one, a code after a password, then takes its place without the dialog leaving.
  const [shown, setShown] = useState<{ remote: RemoteHost; question: RemoteHostQuestion }>();
  useEffect(() => {
    if (remote && asking) return setShown({ remote, question: asking });
    const timer = setTimeout(() => setShown(undefined), 700);
    return () => clearTimeout(timer);
  }, [remote?.id, asking?.id]);
  if (!shown) return null;
  const label = t(`${shown.remote.name} に接続`, `Connecting to ${shown.remote.name}`);
  return (
    <SshQuestion
      label={label}
      remote={shown.remote}
      question={shown.question}
      over={asking?.id !== shown.question.id}
      onCancelled={() => setShown(undefined)}
    />
  );
}

function SshQuestion({
  label,
  remote,
  question,
  over,
  onCancelled,
}: {
  label: string;
  remote: RemoteHost;
  question: RemoteHostQuestion;
  /** Answered, or taken back by `ssh`: shown until the next question or the dialog's end. */
  over: boolean;
  /** The person gave no answer: the login ends, and the dialog with it. */
  onCancelled: () => void;
}) {
  const [value, setValue] = useState('');
  const [visible, setVisible] = useState(false);
  const { busy, error, run } = useAction();
  const typed = useRef<HTMLInputElement>(null);
  // A new question starts empty and unseen, whatever was typed for the last one.
  useEffect(() => {
    setValue('');
    setVisible(false);
    typed.current?.focus();
  }, [question.id]);
  const stopped = busy || over;
  const answer = (words: string | null) => {
    if (stopped) return;
    void run(async () => {
      await host.answerRemoteHost(remote.id, question.id, words);
      if (words === null) onCancelled();
    });
  };
  const hostKey = question.kind === 'confirm' && /fingerprint|host key/i.test(question.text);
  return (
    <Dialog label={label} busy={busy} onClose={() => answer(null)}>
      <form
        className="modal ssh-question"
        aria-label={label}
        onSubmit={(event) => {
          event.preventDefault();
          if (question.kind !== 'notice') answer(question.kind === 'confirm' ? 'yes' : value);
        }}
      >
        <h2>{label}</h2>
        <p className="remote-destination-line">
          <Icon name="server" size={14} />
          <span className="mono">{destinationOf(remote)}</span>
        </p>
        {/* What is typed and what continuing does are disclosed where it is asked (ADR 077 keeps them). */}
        {question.kind === 'secret' && (
          <p className="hint">
            {t(
              '入力した内容は ssh に渡すだけで、irori は保存しません。',
              'What you type is handed to ssh; irori does not keep it.',
            )}
          </p>
        )}
        {hostKey && (
          <p className="hint">
            {t(
              '指紋（fingerprint）が正しいことを確かめてから続けてください。続けると、ssh がこのホストの鍵を記憶します。',
              "Check that the fingerprint is the right one before you continue. If you continue, ssh remembers this host's key.",
            )}
          </p>
        )}
        {question.again && (
          <p className="ssh-question-again">
            {t(
              '同じ内容をもう一度尋ねられています。前の入力は受け付けられませんでした。',
              'ssh asks the same again: the last answer was not accepted.',
            )}
          </p>
        )}
        <pre className="ssh-question-text">{question.text}</pre>
        {question.kind === 'secret' && (
          <div className="ssh-question-answer">
            <input
              ref={typed}
              type={visible ? 'text' : 'password'}
              aria-label={t('ssh への答え', 'Answer to ssh')}
              className="mono"
              value={value}
              autoFocus
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={stopped}
              onChange={(event) => setValue(event.target.value)}
            />
            <CheckboxInput
              label={t('入力を表示', 'Show what I type')}
              value={visible}
              isDisabled={stopped}
              onChange={setVisible}
            />
          </div>
        )}
        {over && (
          <p className="ssh-question-waiting" role="status">
            {t('ssh の応答を待っています…', 'Waiting for ssh…')}
          </p>
        )}
        {error && <ErrorMessage text={error} />}
        <div className="remote-actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={stopped}
            autoFocus={question.kind !== 'secret'}
            onClick={() => answer(null)}
          />
          {question.kind !== 'notice' && (
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={stopped}
              label={question.kind === 'confirm' ? t('続ける', 'Continue') : t('送信', 'Send')}
            />
          )}
        </div>
      </form>
    </Dialog>
  );
}

/**
 * What a person agrees to by adding an SSH host, shown where one is added. ADR 077
 * keeps it: it says what irori puts on their server and that typed secrets are not kept.
 */
export function sshHostsDisclosure() {
  return t(
    'Linux（x64・arm64）のホストに対応します。irori は自分のファイルをホストの ~/.irori-host に置きます。ssh が求めるパスワードなどは irori のウィンドウで答え、irori は保存しません。',
    'Hosts run Linux (x64 or arm64). irori keeps its own files in ~/.irori-host there. You answer what ssh asks, such as a password, in irori’s window; irori does not keep it.',
  );
}

/**
 * The settings part for SSH hosts (ADR 061): each host with its connection and
 * its vaults, and a host to add. A vault added here joins the workspace on show.
 */
export function RemoteHostsSettings({
  onVaultAdded,
  onVaultRemoved,
}: {
  /** A vault on a host was registered here. */
  onVaultAdded?: (space: Space) => void;
  /** A vault on a host left this device's list. */
  onVaultRemoved?: (scopeId: string) => void;
}) {
  const { hosts, error, version } = useRemoteHosts();
  // The vaults on hosts, read again whenever the hosts change (their vaults with them).
  const spaces = useResource(() => host.spaces(), [], { refresh: version });
  const [adding, setAdding] = useState(false);
  const [choosing, setChoosing] = useState<RemoteHost>();
  return (
    <>
      <div className="settings-block">
        <div className="settings-group">
          {!hosts ? (
            <p className="settings-item settings-empty" role="status">
              {error ?? t('SSH ホストを読み込んでいます…', 'Reading the SSH hosts…')}
            </p>
          ) : !hosts.length ? (
            <p className="settings-item settings-empty">{NONE}</p>
          ) : (
            hosts.map((remote) => (
              <HostRow
                key={remote.id}
                remote={remote}
                vaults={(spaces.data ?? []).filter((space) => space.host?.id === remote.id)}
                onAddVault={() => setChoosing(remote)}
                onVaultRemoved={onVaultRemoved}
              />
            ))
          )}
        </div>
      </div>
      <div className="settings-block">
        <h4>{t('SSH ホストを追加', 'Add an SSH host')}</h4>
        <div className="settings-group">
          <div className="settings-item">
            <p className="remote-note">{sshHostsDisclosure()}</p>
            <ConfigHosts action={t('追加', 'Add')} onAdded={() => {}} />
            {adding ? (
              <HostForm onSaved={() => setAdding(false)} onCancel={() => setAdding(false)} />
            ) : (
              <Button
                icon={<Icon name="plus" size={14} />}
                label={t('接続先を入力して追加', 'Add one by its destination')}
                onClick={() => setAdding(true)}
              />
            )}
          </div>
        </div>
      </div>
      {choosing && (
        <RemoteFolderDialog
          remote={choosing}
          onCancel={() => setChoosing(undefined)}
          onRegistered={(space) => {
            setChoosing(undefined);
            onVaultAdded?.(space);
          }}
        />
      )}
    </>
  );
}

function HostRow({
  remote,
  vaults,
  onAddVault,
  onVaultRemoved,
}: {
  remote: RemoteHost;
  vaults: Space[];
  onAddVault: () => void;
  onVaultRemoved?: (scopeId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const connection = useConnect(remote.id);
  const removal = useAction();
  const unlisting = useAction();
  const connecting = remote.state === 'connecting' || connection.busy;
  // The host keeps why it failed, which the attempt made here was told as well.
  const problem = (remote.state === 'error' && remote.detail) || connection.error;
  return (
    <section className="settings-item remote-host" aria-label={remote.name}>
      <div className="settings-row settings-row-flat">
        <div className="settings-row-text">
          <span className="settings-row-label">
            <Icon name="server" size={14} />
            {remote.name}
          </span>
          <span className="settings-description mono remote-destination">
            {destinationOf(remote)}
          </span>
          <HostStateLine remote={remote} />
        </div>
        <span className="settings-row-aside">
          {t(
            `vault ${remote.vaults} 件`,
            `${remote.vaults} vault${remote.vaults === 1 ? '' : 's'}`,
          )}
        </span>
        <span className="settings-row-actions">
          {remote.state !== 'connected' && (
            <Button
              label={t('接続', 'Connect')}
              disabled={connecting}
              onClick={() => void connection.connect()}
            />
          )}
          <Button
            label={t('編集', 'Edit')}
            aria-label={t(`${remote.name} を編集`, `Edit ${remote.name}`)}
            disabled={editing}
            onClick={() => setEditing(true)}
          />
          <Button
            label={t('削除', 'Remove')}
            aria-label={t(`${remote.name} を削除`, `Remove ${remote.name}`)}
            disabled={removal.busy}
            onClick={() => void removal.run(() => host.removeRemoteHost(remote.id))}
          />
        </span>
      </div>
      {problem && <ErrorMessage text={problem} />}
      {removal.error && <ErrorMessage text={removal.error} />}
      {editing && (
        <HostForm
          remote={remote}
          onSaved={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      )}
      <ul
        className="remote-vaults"
        aria-label={t(`${remote.name} の vault`, `Vaults on ${remote.name}`)}
      >
        {vaults.map((vault) => (
          <li key={vault.scopeId}>
            <span className="remote-vault-name" title={vault.root}>
              <strong>{vault.name}</strong>
              <small className="mono">
                <bdi>{vault.root}</bdi>
              </small>
            </span>
            <Button
              label={t('一覧から外す', 'Take off the list')}
              aria-label={t(`${vault.name} を一覧から外す`, `Take ${vault.name} off the list`)}
              disabled={unlisting.busy}
              onClick={() =>
                void unlisting.run(async () => {
                  await host.removeSpace(vault.scopeId, false);
                  onVaultRemoved?.(vault.scopeId);
                })
              }
            />
          </li>
        ))}
      </ul>
      {unlisting.error && <ErrorMessage text={unlisting.error} />}
      <Button
        className="remote-add-vault"
        icon={<Icon name="plus" size={14} />}
        label={t('vault を追加', 'Add vault')}
        aria-label={t(`${remote.name} に vault を追加`, `Add a vault on ${remote.name}`)}
        onClick={onAddVault}
      />
    </section>
  );
}

/**
 * Choosing an SSH host to add a vault from, where vaults are added: a host
 * known already, or one added here first.
 */
export function RemoteHostChoice({
  onChoose,
  actions,
}: {
  onChoose: (remote: RemoteHost) => void;
  /** The dialog's own buttons, in sight while no host is being written in. */
  actions?: ReactNode;
}) {
  const { hosts, error } = useRemoteHosts();
  const [adding, setAdding] = useState(false);
  if (!hosts) return <p role="status">{error ?? t('読み込み中…', 'Loading…')}</p>;
  return (
    <div className="remote-choice">
      {hosts.length > 0 && (
        <ul aria-label={t('SSH ホスト', 'SSH hosts')}>
          {hosts.map((remote) => (
            <li key={remote.id}>
              <button type="button" className="remote-choice-host" onClick={() => onChoose(remote)}>
                <Icon name="server" size={16} />
                <span>
                  <strong>{remote.name}</strong>
                  <small className="mono">{destinationOf(remote)}</small>
                  <small>{hostStateText(remote)}</small>
                </span>
                <Icon name="chevron" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* Chosen from the ssh configuration, a host is added and its folders open at once. */}
      <ConfigHosts action={t('フォルダを選ぶ', 'Choose a folder')} onAdded={onChoose} />
      {adding ? (
        <>
          <p className="remote-note">{sshHostsDisclosure()}</p>
          <HostForm
            size="md"
            onSaved={(remote) => {
              setAdding(false);
              onChoose(remote);
            }}
            onCancel={() => setAdding(false)}
          />
        </>
      ) : (
        <>
          <Button
            icon={<Icon name="plus" size={14} />}
            label={t('接続先を入力して追加', 'Add one by its destination')}
            onClick={() => setAdding(true)}
          />
          {actions}
        </>
      )}
    </div>
  );
}

/**
 * The folders of an SSH host, walked from its home: a path to type, the folder above
 * and the folders in the one on show, those that are vaults marked. Opening it asks for
 * the host when it has not connected; `onShown` hears which folder is on show.
 */
function HostFolderList({
  hostId,
  busy,
  refused = '',
  onShown,
}: {
  hostId: string;
  busy: boolean;
  /** Why the folder on show cannot be what it was chosen for, until another is. */
  refused?: string;
  onShown: (shown: RemoteFolders | undefined) => void;
}) {
  const remote = useRemoteHosts().hosts?.find((item) => item.id === hostId);
  const [folder, setFolder] = useState<string>();
  const [typed, setTyped] = useState('');
  const [retry, setRetry] = useState(0);
  // Opening this is asking for the host: a login given no answer before asks again, and a
  // failure of a moment ago is tried again. Sent before the folders are asked for.
  const reach = () => void host.connectRemoteHost(hostId).catch(() => {});
  useEffect(() => {
    if (remote?.state !== 'connected') reach();
  }, [hostId]);
  const listing = useResource(
    // The host's home without a folder: the request then names none, not an empty one.
    () => (folder ? host.remoteFolders(hostId, folder) : host.remoteFolders(hostId)),
    [hostId, folder],
    { refresh: retry },
  );
  const shown: RemoteFolders | undefined = listing.data;
  const path = useFieldProblems(
    {
      typed: remotePath.safeParse(typed.trim()).success
        ? ''
        : t('/ で始まるパスを入力してください。', 'Enter a path that starts with /.'),
    },
    { busy },
  );
  const pathCheck = path.check('typed');
  useEffect(() => {
    if (refused) path.refuse('typed', refused);
  }, [refused]);
  useEffect(() => {
    if (shown) setTyped(shown.path);
    onShown(shown);
  }, [shown]);
  function go(folder: string) {
    path.changed('typed');
    setFolder(folder);
  }
  function goTyped() {
    if (path.pass()) go(typed.trim());
  }
  return (
    <>
      <div className="remote-path">
        <input
          aria-label={t('ホストのフォルダのパス', 'Folder path on the host')}
          className="mono"
          value={typed}
          spellCheck={false}
          placeholder="/home/user/notes"
          disabled={busy}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            goTyped();
          }}
          {...pathCheck.attributes}
        />
        <Button size="md" label={t('移動', 'Go')} disabled={busy} onClick={goTyped} />
      </div>
      {pathCheck.note}
      <div
        className="remote-folder-list"
        role="list"
        aria-label={t('ホストのフォルダ', 'Folders on the host')}
      >
        {listing.error ? (
          <div className="remote-folder-problem">
            <ErrorMessage text={listing.error} />
            <Button
              label={t('再試行', 'Retry')}
              onClick={() => {
                reach();
                setRetry((value) => value + 1);
              }}
            />
          </div>
        ) : !shown ? (
          <p className="hint" role="status">
            {remote?.state === 'connecting'
              ? hostStateText(remote)
              : t('フォルダを読み込んでいます…', 'Reading the folders…')}
          </p>
        ) : (
          <>
            {shown.parent && (
              <FolderRow icon="back" onClick={() => go(shown.parent!)}>
                {t('上のフォルダへ', 'Up one folder')}
              </FolderRow>
            )}
            {shown.folders.map((item) => (
              <FolderRow key={item.path} icon="folder" onClick={() => go(item.path)}>
                <span>{item.name}</span>
                {item.vault && <span className="remote-vault-mark">vault</span>}
              </FolderRow>
            ))}
            {!shown.folders.length && <p className="hint">{NONE}</p>}
            {shown.more && <p className="hint">…</p>}
          </>
        )}
      </div>
    </>
  );
}

/**
 * Choosing a folder of an SSH host to make a vault: the folders to walk, then the
 * vault's name and layers. The host connects first when it has not.
 */
export function RemoteFolderDialog({
  remote: chosen,
  onRegistered,
  onCancel,
}: {
  remote: RemoteHost;
  onRegistered: (space: Space) => void;
  onCancel: () => void;
}) {
  const remote = useRemoteHosts().hosts?.find((item) => item.id === chosen.id) ?? chosen;
  const [shown, setShown] = useState<RemoteFolders>();
  const [name, setName] = useState('');
  // The layers a folder that is not a vault yet has as one (ADR 072).
  const [layers, setLayers] = useState<NamedLayer[]>(() => [...namedLayers]);
  const { busy, error, run } = useAction();
  const refused = refusedField(error) === 'folder';
  const fallback = shown ? baseName(shown.path) || shown.path : '';
  const label = t(
    `${remote.name} のフォルダを vault にする`,
    `Make a folder on ${remote.name} a vault`,
  );
  async function register() {
    if (!shown) return;
    await run(async () =>
      onRegistered(
        await host.registerRemote(
          chosen.id,
          shown.path,
          name.trim() || fallback,
          undefined,
          layers,
        ),
      ),
    );
  }
  return (
    <Dialog label={label} busy={busy} onClose={onCancel}>
      <form
        className="modal register-space remote-folders"
        aria-label={label}
        onSubmit={(event) => {
          event.preventDefault();
          void register();
        }}
      >
        <h2>{label}</h2>
        <p className="remote-destination-line">
          <Icon name="server" size={14} />
          <span className="mono">{destinationOf(remote)}</span>
          {/* Until the host connects, the folder list says how it goes, or why it could not. */}
          {remote.state === 'connected' && <HostStateLine remote={remote} />}
        </p>
        <HostFolderList
          hostId={chosen.id}
          busy={busy}
          refused={refused ? error : ''}
          onShown={setShown}
        />
        {/* A vault already keeps its own name and layers (ADR 107 D9). */}
        {shown?.vault && <VaultCard space={shown.vault.space} listed={false} />}
        {shown && !shown.vault && (
          <>
            <p className="remote-chosen">
              {t('vault にするフォルダ', 'Folder to make a vault')}
              <strong className="mono" title={shown.path}>
                <bdi>{shown.path}</bdi>
              </strong>
            </p>
            <label>
              {t('vault の名前', 'Vault name')}
              <input
                aria-label={t('vault の名前', 'Vault name')}
                value={name}
                placeholder={fallback}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <LayerChoice value={layers} disabled={busy} onChange={setLayers} />
            {/* What irori writes on someone's server, said before it does (ADR 077 keeps it). */}
            <p className="remote-note">
              {t(
                'このコンピューターと同じく、そこに .irori/scope.json を書き、.gitignore に /contents/ を加えます。ほかのファイルは変更しません。',
                'Writes .irori/scope.json there and adds /contents/ to its .gitignore, as on this computer. Nothing else there changes.',
              )}
            </p>
          </>
        )}
        {error && !refused && <ErrorMessage text={error} />}
        {busy && <p role="status">{t('登録しています…', 'Registering…')}</p>}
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
            disabled={busy || !shown}
            label={shown?.vault ? t('登録', 'Register') : t('vault にする', 'Make it a vault')}
          />
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Choosing a folder of the SSH host a vault lives on, for its Contents (ADR 083): the
 * folders to walk, and the one on show chosen.
 */
export function HostFolderDialog({
  space,
  onChosen,
  onCancel,
}: {
  space: { name: string; host: { id: string; name: string } };
  onChosen: (folder: string) => void;
  onCancel: () => void;
}) {
  const [shown, setShown] = useState<RemoteFolders>();
  const label = t(
    `${space.host.name} のフォルダを ${space.name} に接続`,
    `Connect a folder on ${space.host.name} to ${space.name}`,
  );
  return (
    <Dialog label={label} onClose={onCancel}>
      <form
        className="modal register-space remote-folders"
        aria-label={label}
        onSubmit={(event) => {
          event.preventDefault();
          if (shown) onChosen(shown.path);
        }}
      >
        <h2>{label}</h2>
        <HostFolderList hostId={space.host.id} busy={false} onShown={setShown} />
        {shown && (
          <p className="remote-chosen">
            {t('接続するフォルダ', 'Folder to connect')}
            <strong className="mono" title={shown.path}>
              <bdi>{shown.path}</bdi>
            </strong>
          </p>
        )}
        <div className="actions">
          <Button variant="ghost" size="md" label={t('キャンセル', 'Cancel')} onClick={onCancel} />
          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={!shown}
            label={t('このフォルダを選ぶ', 'Choose this folder')}
          />
        </div>
      </form>
    </Dialog>
  );
}

function FolderRow({
  icon,
  onClick,
  children,
}: {
  icon: 'folder' | 'back';
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" role="listitem" className="remote-folder" onClick={onClick}>
      <Icon name={icon} size={15} />
      {children}
    </button>
  );
}

/**
 * Above a vault on an SSH host while its host is not connected: what stands in
 * the way, and the button that connects.
 */
export function RemoteVaultState({ space }: { space: Space }) {
  const remote = useHostOf(space);
  const connection = useConnect(space.host?.id ?? '');
  if (!space.host || !remote || remote.state === 'connected') return null;
  const connecting = remote.state === 'connecting' || connection.busy;
  return (
    <div className="remote-vault-state" role="status">
      <p>
        {remote.state === 'connecting'
          ? t(
              `SSH ホスト「${remote.name}」に接続しています…`,
              `Connecting to the SSH host ${remote.name}…`,
            )
          : t(
              `SSH ホスト「${remote.name}」に接続していません。`,
              `Not connected to the SSH host ${remote.name}.`,
            )}
      </p>
      {remote.detail && <small>{remote.detail}</small>}
      {connection.error && connection.error !== remote.detail && (
        <ErrorMessage text={connection.error} />
      )}
      <Button
        type="button"
        size="md"
        label={t('接続', 'Connect')}
        icon={<Icon name={connecting ? 'loader' : 'server'} size={14} />}
        disabled={connecting}
        onClick={() => void connection.connect()}
      />
    </div>
  );
}

/** Where a vault on an SSH host is: its host's name, with its folder there on hover. */
export function RemoteVaultPlace({ space }: { space: Space }) {
  if (!space.host) return null;
  const where = t(
    `SSH ホスト「${space.host.name}」の ${space.root}`,
    `${space.root} on the SSH host ${space.host.name}`,
  );
  return (
    <span className="remote-place" title={where} aria-label={where}>
      <Icon name="server" size={12} />
      {space.host.name}
    </span>
  );
}

/**
 * Above a vault agent's conversation, for a vault on an SSH host: the agent runs
 * there, on the CLI installed and signed in there (ADR 061, amended 0.2.79).
 */
export function RemoteAgentNote({ space }: { space: Space }) {
  const host = space.host?.name ?? '';
  const description = t(
    `SSH ホスト「${host}」の CLI で実行`,
    `Runs on the CLI installed on ${host}`,
  );
  return (
    <p className="remote-agent-note" role="note" aria-label={description} title={description}>
      <Icon name="server" size={13} />
      <span>{host}</span>
    </p>
  );
}
