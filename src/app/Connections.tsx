import { Switch } from '@astryxdesign/core/Switch';
import { Dialog } from './Dialog';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import type { CloudConnection, CloudRoot, StrayEntry } from '../domain/types';
import { mountNameError } from '../domain/connections';
import { githubCloneURL, githubRepository, isBranchName, repositoryFolder } from '../domain/git';
import { githubRepositoryURL } from '../domain/irori-command';
import { useAction } from './useAction';
import { useResource } from './useResource';
import { t } from '../domain/i18n';
import { BrainTile } from './BrainTile';
import { Icon } from './Icon';
import { Button, IconButton, NONE } from './controls';
import { HostFolderDialog } from './RemoteHosts';
import { SwitchBranchDialog } from './SwitchBranch';
import './connections.css';
const host = window.irori;
// States are looked up inside render so they resolve in the current language.
function states(): Record<CloudConnection['state'], string> {
  return {
    unconfigured: t('フォルダ未選択', 'No folder chosen'),
    disconnected: t('未接続', 'Not connected'),
    connecting: t('接続中', 'Connecting'),
    waiting: t('フォルダを待っています', 'Waiting for the folder'),
    mounted: t('接続済み', 'Connected'),
    error: t('接続エラー', 'Connection error'),
  };
}
function stateLabel(connection: CloudConnection) {
  return states()[connection.state];
}

/** What a connection's access setting does and does not hold back. */
function accessNote(access: CloudConnection['access']) {
  return access === 'read-write'
    ? t(
        'エージェントもここに書き込めます。同期アプリが管理するフォルダでは、書き込んだ内容がクラウドにも同期されます。',
        'Agents can write here too. In a folder a sync app keeps, what they write is synced to the cloud.',
      )
    : t(
        'irori と、標準アクセスの Claude Code・Codex のファイル編集には読み取り専用です。フルアクセス、シェルコマンド、ターミナル、ほかの CLI からは書き込めます。',
        'Read-only to irori and to file edits by Claude Code and Codex in standard access. Full access, shell commands, the terminal and other CLIs can still write here.',
      );
}

/** What a clone in progress shows. */
function CloningNote() {
  return (
    <p className="connect-hint" role="status">
      {t('リポジトリを取得しています…', 'Cloning repository…')}
    </p>
  );
}

/** One numbered step of the connection, joined to the next by a guide line. */
function Step({
  n,
  title,
  done,
  children,
}: {
  n: number;
  title: string;
  done?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="connect-step">
      <div className="step-rail" aria-hidden="true">
        <span className={`step-mark${done ? ' done' : ''}`}>
          {done ? <Icon name="check" size={13} strokeWidth={3} /> : n}
        </span>
        <span className="step-line" />
      </div>
      <div className="step-body">
        <h3>{title}</h3>
        {children}
      </div>
    </section>
  );
}

/** The less frequent actions of a connection. */
function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      renderTrigger={(trigger) => (
        <IconButton
          {...trigger}
          className="connect-more"
          label={label}
          icon={<Icon name="more" size={15} />}
        />
      )}
    >
      {children}
    </DropdownMenu>
  );
}

/** The last component of a folder path on any system. */
function folderName(folder: string) {
  return folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
}

/** The icon of a connection's kind. */
function sourceIcon(connection: CloudConnection) {
  return connection.provider === 'github' ? 'branch' : 'folder';
}

/**
 * A vault's connected folders: folders on this computer, usually ones a sync app
 * (Drive for desktop, Dropbox, Box, iCloud, OneDrive) keeps, shown in contents
 * (ADR 019), and GitHub repositories cloned on this computer (ADR 046). A Google
 * Drive connection from before 0.1.67 is switched to a folder (ADR 023).
 */
export function Connections({
  space,
  running,
  onClose,
}: {
  space: CloudRoot;
  running: boolean;
  onClose: () => void;
}) {
  // Materials are worked on in the IDE; a folder can still be kept read-only.
  // A repository is there to be read, so it starts read-only.
  const [editable, setEditable] = useState(true);
  const [source, setSource] = useState<'local' | 'github'>('local');
  const [url, setUrl] = useState(''),
    [branch, setBranch] = useState('');
  // For a repository: `localPath` is a clone of it, or where irori clones it.
  const [existing, setExisting] = useState(false);
  const [name, setName] = useState(''),
    [contentsRoot, setContentsRoot] = useState(space.contents[0]),
    [localPath, setLocalPath] = useState('');
  const [updated, setUpdated] = useState<{ mountId: string; text: string }>();
  // The repository whose clone is switching to another branch.
  const [switching, setSwitching] = useState<{ mountId: string; name: string }>();
  // A repository being cloned: its card, or the new connection's form (`''`).
  const [cloning, setCloning] = useState<string>();
  const [revision, setRevision] = useState(0);
  const { busy, error, run: perform } = useAction({ after: () => setRevision((v) => v + 1) });
  const [editing, setEditing] = useState<string>(),
    [newName, setNewName] = useState('');
  const form = useRef<HTMLFormElement>(null);
  // A vault on an SSH host connects folders of that host, chosen by walking them there
  // (ADR 083); a folder of this computer or a repository is not offered for it.
  const onHost = space.host;
  const [picking, setPicking] = useState<(folder: string | undefined) => void>();
  /** A folder of this computer, or of the SSH host a vault there lives on. */
  function chooseFolder(): Promise<string | null | undefined> {
    if (!onHost) return host.chooseFolder();
    return new Promise((resolve) => setPicking(() => resolve));
  }
  function picked(folder?: string) {
    picking?.(folder);
    setPicking(undefined);
  }
  const overview = useResource(
    () => host.cloudConnections(space.scopeId),
    [space.scopeId, revision],
  );
  const connections = overview.data ?? [];
  const leftovers = useResource(
    () => host.contentsStrays(space.scopeId),
    [space.scopeId, revision],
  );
  const strays = leftovers.data ?? [];
  const issue = error || overview.error || leftovers.error;
  // During a run, what leaves its connected folders as they are goes on: connecting,
  // connecting again, choosing a folder or a clone, and changing a connection that
  // is not connected. Taking a connected folder out, changing what may be done in
  // it, updating a repository's files and removing unregistered data wait (ADR 042 D2).
  const disabled = busy || running;
  const held = (connection: CloudConnection) => busy || (running && !!connection.linked);
  const address = githubRepositoryURL(url.trim());
  const repository = source === 'github' ? githubRepository(address) : undefined;
  const validURL = !!repository && githubCloneURL(address);
  const validBranch = !branch.trim() || isBranchName(branch.trim());
  const chosen = localPath && (source === 'github' ? repository : folderName(localPath));
  const invalidName = chosen ? mountNameError(name) : undefined;
  // The registration form only exists after the chosen folder has rendered.
  useEffect(() => {
    if (!localPath) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    form.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [localPath]);
  async function chooseLocal() {
    const folder = await chooseFolder();
    if (!folder) return;
    setLocalPath(folder);
    setName(folderName(folder));
  }
  /** For a repository: a clone of it (`clone`), or the folder irori clones it into. */
  async function chooseRepositoryFolder(clone: boolean) {
    const folder = await chooseFolder();
    if (!folder) return;
    setExisting(clone);
    setLocalPath(folder);
    setName(repositoryFolder(address));
  }
  /** Registers a stray link as a connection and connects it; a link to nowhere takes a chosen folder. */
  async function adopt(stray: StrayEntry) {
    const folder = stray.missing ? ((await chooseFolder()) ?? undefined) : undefined;
    if (stray.missing && !folder) return;
    const connection = await host.adoptStray(space.scopeId, stray.contentsRoot, stray.name, folder);
    await host.connectCloud(space.scopeId, connection.mountId);
  }
  /** Runs a clone, saying while it lasts that it may take minutes. */
  async function clone<T>(where: string, operation: () => Promise<T>) {
    setCloning(where);
    try {
      return await operation();
    } finally {
      setCloning(undefined);
    }
  }
  function chooseSource(value: 'local' | 'github') {
    setSource(value);
    setEditable(value === 'local');
    setLocalPath('');
    setName('');
  }
  return (
    <Dialog
      label={t('クラウド接続', 'Cloud connection')}
      busy={busy}
      onClose={onClose}
      className="modal-dialog connect-dialog"
    >
      {switching && (
        <SwitchBranchDialog
          name={switching.name}
          load={() => host.repositoryBranches(space.scopeId, switching.mountId)}
          onCancel={() => setSwitching(undefined)}
          onSwitch={async (branch) => {
            try {
              await host.switchRepositoryBranch(space.scopeId, switching.mountId, branch);
            } finally {
              setRevision((v) => v + 1);
            }
            setSwitching(undefined);
            setUpdated({
              mountId: switching.mountId,
              text: t(`${branch} に切り替えました。`, `Switched to ${branch}.`),
            });
          }}
        />
      )}
      {picking && onHost && (
        <HostFolderDialog
          space={{ name: space.name, host: onHost }}
          onChosen={(folder) => picked(folder)}
          onCancel={() => picked()}
        />
      )}
      <div className="connections connect-sheet" aria-busy={!overview.data && !overview.error}>
        <header className="connect-head">
          <Icon name="cloud" size={20} className="connect-mark" />
          <h2>
            <BrainTile space={space} size={22} ring="stage" />
            <span className="connect-title">
              <strong>{space.name}</strong>{' '}
              {t('の Contents にフォルダを接続', '· Connect folders to Contents')}
            </span>
          </h2>
          <IconButton
            className="connect-close"
            label={t('閉じる', 'Close')}
            icon={<Icon name="close" size={17} />}
            disabled={busy}
            onClick={onClose}
          />
        </header>
        <div className="connect-body">
          <div className="connect-steps">
            {issue && (
              <p className="error" role="alert">
                {issue}
              </p>
            )}
            <Step
              n={1}
              title={source === 'github' ? t('リポジトリ', 'Repository') : t('フォルダ', 'Folder')}
              done={!!localPath}
            >
              <div className="connect-source" role="group" aria-label={t('接続元', 'Source')}>
                {(onHost
                  ? ([['local', 'server', onHost.name]] as const)
                  : ([
                      ['local', 'folder', t('このコンピューター', 'This computer')],
                      ['github', 'branch', 'GitHub'],
                    ] as const)
                ).map(([value, icon, label]) => (
                  <Button
                    key={value}
                    label={label}
                    icon={<Icon name={icon} size={14} />}
                    aria-pressed={source === value}
                    disabled={busy}
                    onClick={() => chooseSource(value)}
                  />
                ))}
              </div>
              {source === 'local' ? (
                <div className="local-pick">
                  <Button
                    label={t('フォルダを選ぶ', 'Choose folder')}
                    icon={<Icon name="folderOpen" size={14} />}
                    disabled={busy}
                    onClick={() => void perform(chooseLocal)}
                  />
                  {localPath && <span className="mono local-path">{localPath}</span>}
                </div>
              ) : (
                <>
                  <div className="connect-fields">
                    <label className="connect-field">
                      URL
                      <input
                        value={url}
                        placeholder="https://github.com/owner/repository"
                        disabled={busy}
                        spellCheck={false}
                        onChange={(e) => {
                          setUrl(e.target.value);
                          setLocalPath('');
                        }}
                      />
                    </label>
                    <label className="connect-field repository-branch">
                      {t('ブランチ', 'Branch')}
                      <input
                        value={branch}
                        placeholder={t('既定', 'Default')}
                        disabled={busy || existing}
                        spellCheck={false}
                        onChange={(e) => setBranch(e.target.value)}
                      />
                    </label>
                  </div>
                  {url.trim() && !validURL && (
                    <p className="connect-invalid" role="alert">
                      {t(
                        'GitHub の HTTPS または SSH のリポジトリ URL を入力してください。',
                        'Enter a GitHub HTTPS or SSH repository URL.',
                      )}
                    </p>
                  )}
                  <div className="local-pick">
                    <Button
                      label={t('保存先を選ぶ', 'Choose where to clone')}
                      icon={<Icon name="download" size={14} />}
                      disabled={busy || !validURL}
                      onClick={() => void perform(() => chooseRepositoryFolder(false))}
                    />
                    <Button
                      label={t('手元のクローンを選ぶ', 'Choose a clone')}
                      icon={<Icon name="folderOpen" size={14} />}
                      disabled={busy || !validURL}
                      onClick={() => void perform(() => chooseRepositoryFolder(true))}
                    />
                    {localPath && (
                      <span className="mono local-path">
                        {existing ? localPath : `${localPath}/${repositoryFolder(address)}`}
                      </span>
                    )}
                  </div>
                </>
              )}
            </Step>
            <Step n={2} title={t('Contents に置く', 'Place in Contents')}>
              {chosen ? (
                <form
                  ref={form}
                  className="attachment-form"
                  aria-label={t('接続先の登録', 'Register connection')}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void perform(async () => {
                      const access = editable ? 'read-write' : 'read-only';
                      const connection =
                        source === 'github'
                          ? await clone('', () =>
                              host.addRepository({
                                scopeId: space.scopeId,
                                url: address,
                                ...(branch.trim() && !existing && { branch: branch.trim() }),
                                folder: localPath,
                                existing,
                                contentsRoot,
                                name,
                                access,
                              }),
                            )
                          : await host.addLocalFolder({
                              scopeId: space.scopeId,
                              path: localPath,
                              contentsRoot,
                              name,
                              access,
                            });
                      setLocalPath('');
                      setName('');
                      setUrl('');
                      setBranch('');
                      await host.connectCloud(space.scopeId, connection.mountId);
                    });
                  }}
                >
                  <div className="connect-fields">
                    {space.contents.length > 1 && (
                      <label className="connect-field">
                        {t('contents の配置先', 'Materials location')}
                        <span className="connect-select">
                          <select
                            aria-label={t('contents の配置先', 'Materials location')}
                            value={contentsRoot}
                            disabled={busy}
                            onChange={(e) => setContentsRoot(e.target.value)}
                          >
                            {space.contents.map((root) => (
                              <option key={root}>{root}</option>
                            ))}
                          </select>
                          <Icon name="chevronDown" size={13} />
                        </span>
                      </label>
                    )}
                    <label className="connect-field">
                      {t('フォルダ名', 'Folder name')}
                      <input
                        value={name}
                        disabled={busy}
                        onChange={(e) => setName(e.target.value)}
                        required
                      />
                    </label>
                  </div>
                  {invalidName && (
                    <p className="connect-invalid" role="alert">
                      {invalidName}
                    </p>
                  )}
                  <Switch
                    className="connect-switch"
                    label={t('編集を許可', 'Allow editing')}
                    value={editable}
                    isDisabled={busy}
                    size="sm"
                    onChange={(on) => setEditable(on)}
                  />
                  <p className="mount-preview" aria-live="polite">
                    <Icon name={source === 'github' ? 'branch' : 'folder'} size={15} />
                    <span className="mount-source">{chosen}</span>
                    <Icon name="arrow" size={14} />
                    <span className="mono">
                      {contentsRoot}/{name}/
                    </span>
                  </p>
                  <div className="connect-submit">
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      label={
                        source === 'github' && !existing
                          ? t('取得して接続', 'Clone and connect')
                          : t('登録して接続', 'Register and connect')
                      }
                      icon={<Icon name={source === 'github' ? 'branch' : 'folder'} size={15} />}
                      disabled={busy || !!invalidName || (source === 'github' && !validBranch)}
                    />
                  </div>
                  {cloning === '' && !existing && <CloningNote />}
                </form>
              ) : null}
            </Step>
          </div>
          <aside
            className="connect-registered"
            aria-label={t('登録済みの接続先', 'Registered connections')}
          >
            {running && (connections.some((item) => item.linked) || strays.length > 0) && (
              <p className="connect-hint" role="status">
                {t('実行中のため接続の変更不可', 'Locked while agent runs')}
              </p>
            )}
            <h3>
              {t('登録済み', 'Registered')}
              <span className="connect-count">{connections.length}</span>
            </h3>
            {connections.length === 0 && <p className="connect-hint">{NONE}</p>}
            {connections.map((connection) => (
              <div className="connection-card" key={connection.mountId}>
                <div className="connection-head">
                  <Icon name={sourceIcon(connection)} size={16} />
                  <strong>{connection.name}</strong>
                  <span className="connection-state" data-state={connection.state}>
                    {stateLabel(connection)}
                  </span>
                </div>
                <span className="connection-path mono">
                  {connection.contentsRoot}/{connection.name}/
                </span>
                <div className="connection-meta">
                  <span>
                    {connection.provider === 'github'
                      ? 'GitHub'
                      : (onHost?.name ?? t('このコンピューター', 'This computer'))}
                  </span>
                  <span className="connect-dot" aria-hidden="true" />
                  <span>
                    {connection.provider === 'github'
                      ? `${githubRepository(connection.url)}${connection.branch ? ` · ${connection.branch}` : ''}`
                      : connection.folderName}
                  </span>
                  <span className="connect-dot" aria-hidden="true" />
                  <span className="connection-access" title={accessNote(connection.access)}>
                    <Icon
                      name={connection.access === 'read-write' ? 'penLine' : 'lock'}
                      size={12}
                    />
                    {connection.access === 'read-write'
                      ? t('編集可', 'Editable')
                      : t('読み取り専用', 'Read-only')}
                  </span>
                </div>
                {connection.detail && <p className="connect-hint">{connection.detail}</p>}
                {cloning === connection.mountId && <CloningNote />}
                {updated?.mountId === connection.mountId && (
                  <p className="connect-hint" role="status">
                    {updated.text}
                  </p>
                )}
                <div className="connection-actions">
                  {connection.provider === 'github' && connection.state === 'unconfigured' ? (
                    <Button
                      label={t('取得', 'Clone')}
                      size="md"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          const folder = await chooseFolder();
                          if (!folder) return;
                          await clone(connection.mountId, () =>
                            host.cloneRepository(space.scopeId, connection.mountId, folder),
                          );
                          await host.connectCloud(space.scopeId, connection.mountId);
                        })
                      }
                    />
                  ) : connection.state === 'mounted' ? (
                    <>
                      {/* A folder of an SSH host does not open in this computer's file manager. */}
                      {!onHost && (
                        <Button
                          label={t('フォルダを開く', 'Open folder')}
                          size="md"
                          disabled={busy}
                          onClick={() =>
                            void perform(() =>
                              host.openCloudFolder(space.scopeId, connection.mountId),
                            )
                          }
                        />
                      )}
                      {connection.provider === 'github' && (
                        <Button
                          label={t('最新にする', 'Update')}
                          size="md"
                          icon={<Icon name="refresh" size={13} />}
                          disabled={disabled}
                          onClick={() =>
                            void perform(async () => {
                              setUpdated(undefined);
                              const result = await host.updateRepository(
                                space.scopeId,
                                connection.mountId,
                              );
                              setUpdated({
                                mountId: connection.mountId,
                                text: result.commits
                                  ? t(
                                      `${result.branch} に ${result.commits} 件のコミットを取り込みました。`,
                                      `Brought ${result.commits} commits into ${result.branch}.`,
                                    )
                                  : t(
                                      `${result.branch} にリモートの新しいコミットはありません。`,
                                      `No new commits on the remote for ${result.branch}.`,
                                    ),
                              });
                            })
                          }
                        />
                      )}
                      {connection.provider === 'github' && (
                        <Button
                          label={t('ブランチを切り替え', 'Switch branch')}
                          size="md"
                          icon={<Icon name="branch" size={13} />}
                          disabled={disabled}
                          onClick={() => {
                            setUpdated(undefined);
                            setSwitching({
                              mountId: connection.mountId,
                              name: githubRepository(connection.url) ?? connection.name,
                            });
                          }}
                        />
                      )}
                    </>
                  ) : (
                    <Button
                      label={t('再接続', 'Reconnect')}
                      size="md"
                      disabled={busy || connection.state === 'unconfigured'}
                      onClick={() =>
                        void perform(() => host.connectCloud(space.scopeId, connection.mountId))
                      }
                    />
                  )}
                  <Button
                    size="md"
                    label={
                      connection.access === 'read-write'
                        ? t('読み取り専用にする', 'Make read-only')
                        : t('編集を許可', 'Allow editing')
                    }
                    disabled={held(connection) || connection.state === 'connecting'}
                    title={accessNote(
                      connection.access === 'read-write' ? 'read-only' : 'read-write',
                    )}
                    onClick={() =>
                      void perform(() =>
                        host.setCloudAccess(
                          space.scopeId,
                          connection.mountId,
                          connection.access === 'read-write' ? 'read-only' : 'read-write',
                        ),
                      )
                    }
                  />
                  <MoreMenu label={t('接続先の操作', 'Connection actions')}>
                    {(connection.state === 'mounted' ||
                      connection.state === 'waiting' ||
                      connection.state === 'error') && (
                      <DropdownMenuItem
                        label={t('接続を解除', 'Disconnect')}
                        isDisabled={held(connection)}
                        onClick={() =>
                          void perform(() =>
                            host.disconnectCloud(space.scopeId, connection.mountId),
                          )
                        }
                      />
                    )}
                    {connection.state !== 'mounted' && (
                      <DropdownMenuItem
                        label={
                          connection.provider === 'github'
                            ? t('手元のクローンを選ぶ', 'Choose a clone')
                            : t('フォルダを選び直す', 'Choose folder again')
                        }
                        isDisabled={busy}
                        onClick={() =>
                          void perform(async () => {
                            const folder = await chooseFolder();
                            if (folder)
                              await host.bindLocalFolder(space.scopeId, connection.mountId, folder);
                          })
                        }
                      />
                    )}
                    <DropdownMenuItem
                      label={t('名前を変更', 'Rename')}
                      isDisabled={
                        busy || connection.state === 'mounted' || connection.state === 'connecting'
                      }
                      onClick={() => {
                        setEditing(connection.mountId);
                        setNewName(connection.name);
                      }}
                    />
                    <DropdownMenuItem
                      label={t('登録を解除', 'Remove registration')}
                      variant="destructive"
                      isDisabled={
                        busy || connection.state === 'mounted' || connection.state === 'connecting'
                      }
                      onClick={() =>
                        void perform(() => host.removeCloud(space.scopeId, connection.mountId))
                      }
                    />
                  </MoreMenu>
                </div>
                {editing === connection.mountId && (
                  <form
                    className="connection-rename"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void perform(async () => {
                        await host.renameCloud(space.scopeId, connection.mountId, newName);
                        setEditing(undefined);
                      });
                    }}
                  >
                    <input
                      aria-label={t('新しい名前', 'New name')}
                      value={newName}
                      disabled={busy}
                      onChange={(e) => setNewName(e.target.value)}
                      required
                    />
                    <div className="connection-actions">
                      <Button
                        type="button"
                        label={t('キャンセル', 'Cancel')}
                        disabled={busy}
                        onClick={() => setEditing(undefined)}
                      />
                      <Button
                        type="submit"
                        variant="primary"
                        label={t('保存', 'Save')}
                        disabled={busy || !!mountNameError(newName)}
                      />
                    </div>
                    {mountNameError(newName) && (
                      <small role="alert">{mountNameError(newName)}</small>
                    )}
                  </form>
                )}
              </div>
            ))}
            {strays.length > 0 && (
              <>
                <h3>
                  {t('未登録', 'Unregistered')}
                  <span className="connect-count">{strays.length}</span>
                </h3>
                {strays.map((stray) => (
                  <div
                    className="connection-card stray-card"
                    key={`${stray.contentsRoot}/${stray.name}`}
                  >
                    <div className="connection-head">
                      <Icon
                        name={
                          stray.kind === 'link'
                            ? 'link'
                            : stray.kind === 'folder'
                              ? 'folder'
                              : 'file'
                        }
                        size={16}
                      />
                      <strong>{stray.name}</strong>
                      <span className="connection-state" data-state="stray">
                        {stray.missing
                          ? t('リンク先なし', 'Link target missing')
                          : t('未登録', 'Unregistered')}
                      </span>
                    </div>
                    <span className="connection-path mono">
                      {stray.contentsRoot}/{stray.name}
                      {stray.kind === 'file' ? '' : '/'}
                    </span>
                    {stray.target && <span className="connection-path mono">→ {stray.target}</span>}
                    <div className="connection-actions">
                      {stray.kind === 'link' && (
                        <Button
                          size="md"
                          label={
                            stray.missing
                              ? t('フォルダを選んで接続', 'Choose folder and connect')
                              : t('接続として登録', 'Register as connection')
                          }
                          disabled={busy}
                          onClick={() => void perform(() => adopt(stray))}
                        />
                      )}
                      <Button
                        size="md"
                        label={
                          stray.kind === 'link'
                            ? t('リンクを削除', 'Remove link')
                            : t('ゴミ箱に移動', 'Move to trash')
                        }
                        disabled={disabled}
                        onClick={() =>
                          void perform(() =>
                            host.removeStray(space.scopeId, stray.contentsRoot, stray.name),
                          )
                        }
                      />
                    </div>
                  </div>
                ))}
              </>
            )}
          </aside>
        </div>
      </div>
    </Dialog>
  );
}
