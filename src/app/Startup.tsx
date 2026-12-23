import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Dialog } from './Dialog';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import type { AgentAccess, Space, UnavailableVault, WorkspaceProfile } from '../domain/types';
import { unavailableText } from '../domain/unavailable-vaults';
import { baseName } from '../domain/paths';
import type { OpenTab } from '../domain/workspace-tabs';
import { kindWord, namedLayers, type NamedLayer } from '../domain/layers';
import { appIcon, appVersion } from './branding';
import { BrainTile } from './BrainTile';
import { Button, IconButton, Segmented } from './controls';
import { Icon } from './Icon';
import { useResource } from './useResource';
import { useAction } from './useAction';
import { UpdateNotice } from './UpdateNotice';
import { LanguageSwitch, Settings } from './Settings';
import { t } from '../domain/i18n';
import { ErrorMessage, errorText } from './ErrorMessage';
import { PublishFields, initialPublish, publishReady } from './GitHubPublish';
import { RestoreEnvironment } from './AccountSync';
import { RemoveVault } from './BrainSettings';
import { LayerChoice } from './LayerChoice';
import { RemoteFolderDialog, RemoteHostChoice } from './RemoteHosts';
import type { RemoteHost } from '../domain/remote-hosts';
import { SetupGuide } from './SetupGuide';
import { CloneBranch, cloneBranchReady } from './CloneBranch';
import { chooseSetupDone, currentSetupDone } from './device-settings';
import { freeName } from '../domain/workspace-names';
import { refusedField, repositoryFolder, type RefusedField } from '../domain/git';
import './startup.css';
const host = window.irori;
/** Where a new vault comes from: a folder here, a clone, a new folder, or an SSH host's folder (ADR 061). */
type RegisterMode = 'folder' | 'clone' | 'create' | 'ssh';
export function RegisterSpace({
  onRegistered,
  onCancel,
  mode = 'folder',
  opens = true,
}: {
  onRegistered: (space: Space) => void;
  onCancel: () => void;
  mode?: RegisterMode;
  /** Whether the vault opens once it is added; otherwise it joins the vaults being combined. */
  opens?: boolean;
}) {
  const [folder, setFolder] = useState(''),
    [name, setName] = useState('');
  // The layers the new vault has (ADR 072); a category is given later, in its settings, if at all.
  const [layers, setLayers] = useState<NamedLayer[]>(() => [...namedLayers]);
  const [way, setWay] = useState(mode),
    [url, setUrl] = useState(''),
    // The branch the clone checks out; '' for the one the repository's HEAD names.
    [branch, setBranch] = useState(''),
    [parent, setParent] = useState(''),
    [cloneName, setCloneName] = useState('');
  const { busy, error, setError, run } = useAction();
  const [cloneNotice, setCloneNotice] = useState('');
  const [publishing, setPublishing] = useState(false),
    [publish, setPublish] = useState(() => initialPublish('')),
    [created, setCreated] = useState<Space>();
  // The SSH host whose folder becomes the vault, once chosen.
  const [remote, setRemote] = useState<RemoteHost>();
  const cloneMode = way === 'clone',
    creating = way === 'create';
  const repository = useResource(() => host.repositories(folder), [folder], {
    enabled: !!folder && !creating,
    delay: 250,
  });
  const info = repository.data;
  // A value the host refused before doing anything is said under its field, which takes the
  // focus, and goes once that field changes; anything else is said at the foot.
  const refused = refusedField(error);
  const issue = (refused ? '' : error) || (creating ? '' : repository.error);
  const said = useId();
  useEffect(() => {
    if (refused)
      document.querySelector<HTMLElement>(`[aria-describedby="${said}${refused}"]`)?.focus();
  }, [error]);
  const marked = (field: RefusedField) =>
    refused === field ? { 'aria-invalid': true, 'aria-describedby': `${said}${field}` } : {};
  const refusal = (field: RefusedField) =>
    refused === field && (
      <small id={`${said}${field}`} role="alert">
        {error}
      </small>
    );
  /** The fields changed: what the host said about them goes. */
  const edited = (...fields: RefusedField[]) => {
    if (refused && fields.includes(refused)) setError('');
  };
  /** A parent folder chosen or written; a folder of that name may be free there. */
  const parentChanged = (value: string) => {
    setParent(value);
    edited('parent', 'name');
  };
  /** A new vault: made, registered, committed, then published when asked. */
  async function create() {
    const result = await host.createSpace({
      parent,
      folder: cloneName,
      name: name.trim() || cloneName,
      layers,
    });
    if (!publishing && !result.notice) return onRegistered(result.space);
    // From here the vault exists; what follows can only add a notice to it.
    setCreated(result.space);
    if (result.notice) return setError(result.notice);
    try {
      const status = await host.gitStatus(result.space.scopeId);
      await host.gitPublish(result.space.scopeId, publish, status.version);
      onRegistered(result.space);
    } catch (e) {
      const [advice, ...detail] = errorText(e).split('\n\n');
      setError(
        [
          `${t(
            `${kindWord(result.space)} は作成しましたが、GitHub への公開は完了していません。`,
            `The ${kindWord(result.space)} was created, but publishing to GitHub did not finish.`,
          )}\n${advice}`,
          ...detail,
        ].join('\n\n'),
      );
    }
  }
  async function submit() {
    if (created) return onRegistered(created);
    await run(async () => {
      if (creating) await create();
      else if (cloneMode && !folder) {
        const result = await host.gitClone({
          url: url.trim(),
          parent,
          name: cloneName,
          ...(branch.trim() && { branch: branch.trim() }),
        });
        setFolder(result.path);
        setCloneNotice(result.notice ?? '');
        if (!name) setName(cloneName);
      } else onRegistered(await host.register(folder, name, undefined, layers));
    });
  }
  const ways = (
    <Segmented
      className="git-registration-mode"
      label={t('リポジトリの取得方法', 'How to get the repository')}
      value={way}
      onValueChange={(next) => {
        setWay(next);
        setError('');
      }}
      options={[
        { value: 'folder', label: t('既存のフォルダ', 'Existing folder'), disabled: busy },
        { value: 'clone', label: t('GitHub から取得', 'Clone from GitHub'), disabled: busy },
        { value: 'create', label: t('新しく作成', 'Create new'), disabled: busy },
        { value: 'ssh', label: t('SSH ホスト', 'SSH host'), disabled: busy },
      ]}
    />
  );
  if (way === 'ssh' && remote)
    return (
      <RemoteFolderDialog
        remote={remote}
        onCancel={() => setRemote(undefined)}
        onRegistered={onRegistered}
      />
    );
  if (way === 'ssh')
    return (
      <Dialog label={t('vault を追加', 'Add a vault')} onClose={onCancel}>
        <div className="modal register-space" aria-label={t('vault を追加', 'Add a vault')}>
          <h2>{t('vault を追加', 'Add a vault')}</h2>
          {ways}
          {/* While a host is written in, the form's own Cancel is the one in sight. */}
          <RemoteHostChoice
            onChoose={setRemote}
            actions={
              <div className="actions">
                <Button
                  variant="ghost"
                  size="md"
                  label={t('キャンセル', 'Cancel')}
                  onClick={onCancel}
                />
              </div>
            }
          />
        </div>
      </Dialog>
    );
  return (
    <Dialog label={t('vault を追加', 'Add a vault')} busy={busy} onClose={onCancel}>
      <form
        className="modal register-space"
        aria-label={t('vault を追加', 'Add a vault')}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>{t('vault を追加', 'Add a vault')}</h2>
        {!folder && !created && ways}
        {creating ? (
          <>
            <label>
              {t('保存先の親フォルダ', 'Parent folder to save into')}
              <div className="actions">
                <PathInput
                  aria-label={t('保存先の親フォルダ', 'Parent folder to save into')}
                  autoFocus
                  value={parent}
                  onChange={(e) => parentChanged(e.target.value)}
                  disabled={busy || !!created}
                  required
                  {...marked('parent')}
                />
                <Button
                  size="md"
                  label={t('選択', 'Choose')}
                  disabled={busy || !!created}
                  onClick={() =>
                    void host
                      .chooseFolder()
                      .then((value) => {
                        if (value) parentChanged(value);
                      })
                      .catch((e) => setError(errorText(e)))
                  }
                />
              </div>
              {refusal('parent')}
            </label>
            <label>
              {t('新しいフォルダ名', 'New folder name')}
              <input
                aria-label={t('新しいフォルダ名', 'New folder name')}
                value={cloneName}
                onChange={(e) => {
                  const next = e.target.value;
                  // The repository name follows the folder until someone edits it.
                  if (publish.name === initialPublish(cloneName).name)
                    setPublish({ ...publish, name: initialPublish(next).name });
                  setCloneName(next);
                  edited('name');
                }}
                disabled={busy || !!created}
                required
                {...marked('name')}
              />
              {refusal('name')}
            </label>
          </>
        ) : cloneMode && !folder ? (
          <>
            <label>
              {t('GitHub リポジトリ URL', 'GitHub repository URL')}
              <input
                aria-label={t('GitHub リポジトリ URL', 'GitHub repository URL')}
                // Set native autofocus before showModal; React's autoFocus runs while hidden.
                ref={(input) => {
                  if (input) input.autofocus = true;
                }}
                value={url}
                onChange={(e) => {
                  const next = e.target.value;
                  // The folder takes the repository's name, as `git clone` gives it, unless
                  // another name was written there.
                  const follows = !cloneName || cloneName === repositoryFolder(url);
                  if (follows) setCloneName(repositoryFolder(next));
                  setUrl(next);
                  setBranch('');
                  edited('url', ...(follows ? (['name'] as const) : []));
                }}
                placeholder="https://github.com/team/knowledge.git"
                disabled={busy}
                required
                {...marked('url')}
              />
              {refusal('url')}
            </label>
            <CloneBranch url={url.trim()} value={branch} disabled={busy} onChange={setBranch} />
            <label>
              {t('保存先の親フォルダ', 'Parent folder to save into')}
              <div className="actions">
                <PathInput
                  aria-label={t('保存先の親フォルダ', 'Parent folder to save into')}
                  value={parent}
                  onChange={(e) => parentChanged(e.target.value)}
                  disabled={busy}
                  required
                  {...marked('parent')}
                />
                <Button
                  size="md"
                  label={t('選択', 'Choose')}
                  disabled={busy}
                  onClick={() =>
                    void host
                      .chooseFolder()
                      .then((value) => {
                        if (value) parentChanged(value);
                      })
                      .catch((e) => setError(errorText(e)))
                  }
                />
              </div>
              {refusal('parent')}
            </label>
            <label>
              {t('新しいフォルダ名', 'New folder name')}
              <input
                aria-label={t('新しいフォルダ名', 'New folder name')}
                value={cloneName}
                onChange={(e) => {
                  setCloneName(e.target.value);
                  edited('name');
                }}
                disabled={busy}
                required
                {...marked('name')}
              />
              {refusal('name')}
            </label>
          </>
        ) : (
          <label>
            {t('KBフォルダ', 'KB folder')}
            <div className="actions">
              <PathInput
                aria-label={t('KBフォルダ', 'KB folder')}
                autoFocus
                value={folder}
                disabled={busy}
                required
                onChange={(e) => setFolder(e.target.value)}
              />
              <Button
                size="md"
                label={t('選択', 'Choose')}
                disabled={busy}
                onClick={() =>
                  void host
                    .chooseFolder()
                    .then((value) => {
                      if (value) {
                        setFolder(value);
                        if (!name) setName(value.split(/[/\\]/).at(-1) ?? 'My KB');
                      }
                    })
                    .catch((e) => setError(errorText(e)))
                }
              />
            </div>
          </label>
        )}
        {!creating && (
          <div className="repository-preview" aria-live="polite">
            {cloneNotice && <p role="alert">{cloneNotice}</p>}
            {folder && !info
              ? t('フォルダを確認しています…', 'Checking the folder…')
              : info && (
                  <>
                    <strong>
                      {info.kind === 'github'
                        ? `GitHub · ${info.repository}`
                        : info.kind === 'git'
                          ? t('Gitリポジトリ', 'Git repository')
                          : info.kind === 'folder'
                            ? t('ローカルのKBフォルダ', 'Local KB folder')
                            : t('要確認', 'Needs review')}
                    </strong>
                    {info.branch && (
                      <p>
                        {info.branch} ·{' '}
                        {info.changed
                          ? t('未コミットの変更あり（保持します）', 'Uncommitted changes (kept)')
                          : t('変更なし', 'No changes')}
                      </p>
                    )}
                    {info.detail && <p>{info.detail}</p>}
                    {info.root !== folder && <p>{info.root}</p>}
                  </>
                )}
          </div>
        )}
        {(!cloneMode || folder) && (
          <>
            <label>
              {t('vault の名前', 'Vault name')}
              <input
                aria-label={t('vault の名前', 'Vault name')}
                value={name}
                placeholder={creating ? cloneName : undefined}
                required={!creating}
                disabled={busy || !!created}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <LayerChoice value={layers} disabled={busy || !!created} onChange={setLayers} />
            {creating ? (
              <>
                <CheckboxInput
                  className="checkbox-row"
                  label={t('GitHub にも作成', 'Also create on GitHub')}
                  value={publishing}
                  isDisabled={busy || !!created}
                  onChange={(checked) => {
                    setPublishing(checked);
                    if (checked && !publish.name)
                      setPublish({ ...publish, name: initialPublish(cloneName).name });
                  }}
                />
                {publishing && !created && (
                  <PublishFields value={publish} onChange={setPublish} disabled={busy} />
                )}
              </>
            ) : null}
          </>
        )}
        {issue && <ErrorMessage text={issue} />}
        {busy && (
          <p role="status">
            {creating
              ? publishing
                ? t('作成して GitHub に公開しています…', 'Creating and publishing to GitHub…')
                : t('作成しています…', 'Creating…')
              : cloneMode && !folder
                ? t('リポジトリを取得しています…', 'Cloning the repository…')
                : t('登録しています…', 'Registering…')}
          </p>
        )}
        <div className="actions">
          {/* Once the vault exists, closing the form opens it rather than leaving it unseen. */}
          <Button
            variant="ghost"
            size="md"
            label={created ? t('閉じる', 'Close') : t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={() => (created ? onRegistered(created) : onCancel())}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={
              busy ||
              (creating
                ? !created && publishing && !publishReady(publish)
                : cloneMode && !folder
                  ? !cloneBranchReady(branch)
                  : !info || info.kind === 'unavailable')
            }
            label={
              created
                ? opens
                  ? t('開く', 'Open')
                  : t('追加', 'Add')
                : creating
                  ? publishing
                    ? t('作成して公開', 'Create and publish')
                    : opens
                      ? t('作成して開く', 'Create and open')
                      : t('作成', 'Create')
                  : cloneMode && !folder
                    ? t('リポジトリを取得', 'Clone repository')
                    : opens
                      ? t('登録して開く', 'Register and open')
                      : t('登録', 'Register')
            }
          />
        </div>
      </form>
    </Dialog>
  );
}

export function Startup({
  spaces,
  refresh,
  vaultAgent,
  onVaultAgent,
  agentAccess,
  onAgentAccess,
  onRestored,
  onOpen,
  open = [],
}: {
  spaces: Space[];
  refresh: () => Promise<void>;
  vaultAgent: boolean;
  onVaultAgent: (on: boolean) => void;
  agentAccess: AgentAccess;
  onAgentAccess: (access: AgentAccess) => void;
  /** The environment saved on the GitHub account was restored here (ADR 026). */
  onRestored: () => Promise<void>;
  onOpen: (workspace: WorkspaceProfile) => void;
  /** The workspaces open as tabs, in any window: they and their vaults are not removed while open. */
  open?: OpenTab[];
}) {
  const [profiles, setProfiles] = useState<WorkspaceProfile[]>([]),
    [selected, setSelected] = useState<string[]>([]);
  // The vaults this device lists whose folders could not be opened, with why.
  const [missing, setMissing] = useState<UnavailableVault[]>([]);
  const readMissing = () =>
    host.unavailableVaults().then(setMissing, (e: unknown) => setError(errorText(e)));
  // Undefined until edited, so the suggested name follows the vaults ticked and the language.
  const [edited, setName] = useState<string>(),
    [adding, setAdding] = useState<RegisterMode>(),
    [restoring, setRestoring] = useState(false),
    [removing, setRemoving] = useState<Space>(),
    // The workspace whose registration is asked to go, until the person answers.
    [dropping, setDropping] = useState<WorkspaceProfile>();
  const { busy, error, setError, run } = useAction();
  const [editing, setEditing] = useState<string>();
  // Why the name and its button could not save: shown under them, gone with the next change.
  const [issue, setIssue] = useState<{ text: string; name?: boolean }>();
  const taken = profiles.filter((profile) => profile.id !== editing).map((item) => item.name);
  const ticked = selected.flatMap((id) => spaces.filter((space) => space.scopeId === id));
  // The vaults' own names, numbered when a workspace has them already.
  const name =
    edited ??
    (ticked.length ? freeName(ticked.map((space) => space.name).join(t('・', ' · ')), taken) : '');
  // The first-run guide (ADR 080), decided once the device's vaults and workspaces are
  // read: a device that never had either shows it until it is finished or put aside.
  // A device that has had one is past its first run, however it got there. Undecided
  // (undefined) shows nothing, so a first run does not flash the start screen first.
  const [guide, setGuide] = useState<boolean | undefined>(() =>
    currentSetupDone() ? false : undefined,
  );
  useEffect(() => {
    void readMissing();
    void Promise.all([host.workspaces(), host.spaces()])
      .then(([value, vaults]) => {
        setProfiles(value);
        if (currentSetupDone()) return setGuide(false);
        const first = !vaults.length && !value.length;
        setGuide(first);
        if (!first) void chooseSetupDone(true).catch(() => {});
      })
      .catch((e) => {
        setGuide(false);
        setError(errorText(e));
      });
  }, []);
  async function save() {
    if (taken.includes(name.trim()))
      return setIssue({
        text: t('同じ名前のワークスペースがあります。', 'A workspace with the same name exists.'),
        name: true,
      });
    // A workspace edited to hold only vaults this device lacks is saved, not opened empty.
    const opens = ticked.length > 0;
    await run(async () => {
      try {
        const saved = await host.saveWorkspace(name, selected, editing);
        setProfiles(await host.workspaces());
        if (opens) return onOpen(saved);
        setEditing(undefined);
        setSelected([]);
        setName(undefined);
      } catch (reason) {
        setIssue({ text: errorText(reason) });
      }
    });
  }
  /** Saves a workspace of one vault, under a name no workspace has yet. */
  async function workspaceOf(space: Space, base: string) {
    await refresh();
    const names = (await host.workspaces()).map((profile) => profile.name);
    return host.saveWorkspace(freeName(base, names), [space.scopeId]);
  }
  /** A workspace's registration is gone: the list and the form let it go. */
  async function removed(profile: WorkspaceProfile) {
    setDropping(undefined);
    setProfiles(await host.workspaces());
    if (editing === profile.id) {
      setEditing(undefined);
      setSelected([]);
      setName(undefined);
    }
  }
  async function restored() {
    await onRestored();
    setProfiles(await host.workspaces());
  }
  /** Opens a vault's folder again once it is back where it was. */
  async function retry(vault: UnavailableVault) {
    await run(async () => {
      try {
        await host.retryVault(vault.scopeId);
        await refresh();
      } finally {
        await readMissing();
      }
    });
  }
  /** The vault's last known folder, or undefined for one that is not listed on this device. */
  const listed = (scopeId: string) => missing.find((item) => item.scopeId === scopeId);
  /** An unavailable vault in a few words: its folder's name, else that it is not on this device. */
  const missingName = (scopeId: string) => {
    const found = listed(scopeId);
    return found ? baseName(found.root) : t('この端末にない vault', 'A vault not on this device');
  };
  const toggle = (id: string, on: boolean) => {
    setSelected((value) => (on ? [...value, id] : value.filter((item) => item !== id)));
    setIssue(undefined);
  };
  const inTab = (id: string) => open.some((tab) => tab.id === id),
    vaultInTab = (scopeId: string) => open.some((tab) => tab.scopeIds.includes(scopeId));
  const unavailable = profiles
    .find((profile) => profile.id === editing)
    ?.scopeIds.filter((id) => !spaces.some((space) => space.scopeId === id));
  // A first launch has nothing to open or combine: adding a vault comes first.
  const firstRun = !spaces.length && !profiles.length;
  // A vault added while vaults are being combined joins them; otherwise it opens.
  const addOpens = !editing && !selected.length;
  function closeGuide() {
    if (!currentSetupDone()) void chooseSetupDone(true).catch((e) => setError(errorText(e)));
    setGuide(false);
  }
  /** The guide's vault is ready: a workspace of it opens, as the start screen would make it. */
  async function guideFinished(space: Space) {
    const saved = await workspaceOf(space, t('マイワークスペース', 'My workspace'));
    if (!currentSetupDone()) await chooseSetupDone(true).catch(() => {});
    onOpen(saved);
  }
  if (guide === undefined) return null;
  if (guide) return <SetupGuide onDone={guideFinished} onSkip={closeGuide} />;
  const addVault = (
    <section aria-labelledby="start-add" className={firstRun ? 'start-first' : undefined}>
      <h3 id="start-add">{t('vault を追加', 'Add vault')}</h3>
      <div className="start-add">
        <Button
          size="md"
          variant={firstRun ? 'primary' : 'secondary'}
          disabled={busy}
          icon={<Icon name="folderOpen" size={16} />}
          label={t('KBフォルダを開く', 'Open a KB folder')}
          onClick={() => setAdding('folder')}
        />
        <Button
          size="md"
          disabled={busy}
          icon={<Icon name="download" size={16} />}
          label={t('GitHub から取得', 'Clone from GitHub')}
          onClick={() => setAdding('clone')}
        />
        <Button
          size="md"
          disabled={busy}
          icon={<Icon name="plus" size={16} />}
          label={t('新しく作成', 'Create new')}
          onClick={() => setAdding('create')}
        />
        <Button
          size="md"
          disabled={busy}
          icon={<Icon name="server" size={16} />}
          label={t('SSH ホストから', 'From an SSH host')}
          onClick={() => setAdding('ssh')}
        />
        <Button
          size="md"
          disabled={busy}
          icon={<Icon name="user" size={16} />}
          label={t('GitHub から環境を復元', 'Restore from GitHub')}
          onClick={() => setRestoring(true)}
        />
        <Button
          size="md"
          variant="ghost"
          disabled={busy}
          icon={<Icon name="question" size={16} />}
          label={t('ガイドに沿って始める', 'Guided setup')}
          onClick={() => setGuide(true)}
        />
      </div>
    </section>
  );
  return (
    <div className="start">
      <div className="start-column chrome">
        <header className="start-brand">
          <img className="brand-icon" src={appIcon} alt="" width="28" height="28" />
          <h1 className="start-title">
            irori <span>- IDE for Second Brain</span>
          </h1>
          <small>{appVersion} Preview</small>
        </header>
        <main className="start-main">
          <h2>{t('ワークスペースを選択', 'Choose a workspace')}</h2>
          {firstRun && addVault}
          {profiles.length > 0 ? (
            <div className="start-workspaces">
              {profiles.map((profile) => {
                const members = spaces.filter((space) => profile.scopeIds.includes(space.scopeId));
                const absent = profile.scopeIds.filter(
                  (id) => !members.some((space) => space.scopeId === id),
                );
                const names = members.map((space) => space.name).join(t('・', ' · '));
                return (
                  <div
                    key={profile.id}
                    className="start-workspace"
                    data-editing={editing === profile.id || undefined}
                  >
                    <button
                      className="workspace-card"
                      disabled={busy}
                      onClick={() => onOpen(profile)}
                    >
                      <span className="start-stack">
                        {members.map((space) => (
                          <BrainTile key={space.scopeId} space={space} size={30} lamps={false} />
                        ))}
                      </span>
                      <span className="start-workspace-text">
                        <strong title={profile.name}>{profile.name}</strong>
                        <small>
                          <span className="start-members" title={names || undefined}>
                            {members.length ? names : t('vault なし', 'No vaults')}
                          </span>
                          {absent.length > 0 && (
                            <span
                              className="start-missing"
                              title={absent.map(missingName).join(t('・', ' · '))}
                            >
                              {t(
                                `${absent.length} 件は利用できません`,
                                `${absent.length} unavailable`,
                              )}
                            </span>
                          )}
                        </small>
                      </span>
                      <span className="start-open">
                        <Icon name="arrow" size={17} strokeWidth={2.2} />
                      </span>
                    </button>
                    <IconButton
                      className="start-icon-button"
                      size="md"
                      disabled={busy}
                      title={t('編集', 'Edit')}
                      label={t(`${profile.name} を編集`, `Edit ${profile.name}`)}
                      icon={<Icon name="squarePen" />}
                      onClick={() => {
                        setEditing(profile.id);
                        setName(profile.name);
                        setSelected(profile.scopeIds);
                        setError('');
                        setIssue(undefined);
                      }}
                    />
                    <IconButton
                      className="start-icon-button"
                      size="md"
                      disabled={busy || inTab(profile.id)}
                      title={
                        inTab(profile.id)
                          ? t('タブで開いている間は削除できません', 'Not while it is open in a tab')
                          : t('登録を削除', 'Remove registration')
                      }
                      label={t(
                        `${profile.name} の登録を削除`,
                        `Remove ${profile.name} registration`,
                      )}
                      icon={<Icon name="trash" />}
                      onClick={() => setDropping(profile)}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="start-note">—</p>
          )}
          {(editing || spaces.length > 0) && (
            <section aria-labelledby="start-combine">
              <h3 id="start-combine">
                {editing
                  ? t('ワークスペースを編集', 'Edit workspace')
                  : t('vault を選んで組み合わせる', 'Combine vaults')}
              </h3>
              <div className="start-library">
                {unavailable?.map((id) => {
                  const found = listed(id);
                  const why = found
                    ? unavailableText(found.problem, found.root)
                    : t(
                        'この端末には登録されていません。フォルダを開くと戻ります。',
                        'Not registered on this device. Open its folder to bring it back.',
                      );
                  // The label holds only the checkbox and its name; the chip's tools sit beside it.
                  return (
                    <div key={id} className="start-chip unavailable" title={why}>
                      <label>
                        <Check
                          checked={selected.includes(id)}
                          disabled={busy}
                          onChange={(on) => toggle(id, on)}
                        />
                        <span>
                          {missingName(id)}
                          <small>{why}</small>
                        </span>
                      </label>
                      {found && (
                        <IconButton
                          className="start-chip-action"
                          disabled={busy}
                          title={t('もう一度開く', 'Try again')}
                          label={t(
                            `${missingName(id)} をもう一度開く`,
                            `Try ${missingName(id)} again`,
                          )}
                          icon={<Icon name="refresh" size={14} />}
                          onClick={() => void retry(found)}
                        />
                      )}
                      <IconButton
                        className="start-chip-action"
                        disabled={busy}
                        title={t('フォルダの場所を選ぶ', 'Choose where the folder is')}
                        label={t(
                          `${missingName(id)} のフォルダの場所を選ぶ`,
                          `Choose where ${missingName(id)} is`,
                        )}
                        icon={<Icon name="folderOpen" size={14} />}
                        onClick={() => setAdding('folder')}
                      />
                    </div>
                  );
                })}
                {spaces.map((space) => (
                  <div key={space.scopeId} className="start-chip" title={space.root}>
                    <label>
                      <Check
                        checked={selected.includes(space.scopeId)}
                        disabled={busy}
                        onChange={(on) => toggle(space.scopeId, on)}
                      />
                      <BrainTile space={space} size={24} />
                      <span>{space.name}</span>
                    </label>
                    <IconButton
                      className="start-chip-remove"
                      disabled={busy || vaultInTab(space.scopeId)}
                      title={
                        vaultInTab(space.scopeId)
                          ? t(
                              'タブで開いている間は一覧から外せません',
                              'Not while it is open in a tab',
                            )
                          : t(
                              `${kindWord(space)} を一覧から外す`,
                              `Take the ${kindWord(space)} off the list`,
                            )
                      }
                      label={t(`${space.name} を一覧から外す`, `Take ${space.name} off the list`)}
                      icon={<Icon name="trash" size={14} />}
                      onClick={() => setRemoving(space)}
                    />
                  </div>
                ))}
                {!spaces.length && !unavailable?.length && <p className="start-note">—</p>}
              </div>
              {/* A workspace is made of vaults: its name and button wait for the first one. */}
              {(editing || selected.length > 0) && (
                <form
                  className="start-create"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save();
                  }}
                >
                  <label className="start-name field-frame">
                    <span>{t('名前', 'Name')}</span>
                    <input
                      aria-label={t('ワークスペース名', 'Workspace name')}
                      placeholder={t('ワークスペース名', 'Workspace name')}
                      value={name}
                      required
                      disabled={busy}
                      aria-invalid={issue?.name || undefined}
                      aria-describedby={issue ? 'start-issue' : undefined}
                      onChange={(e) => {
                        setName(e.target.value);
                        setIssue(undefined);
                      }}
                    />
                  </label>
                  <Button
                    type="submit"
                    size="md"
                    // With a workspace to open, making another is the second thing (ADR 053 D4).
                    variant={editing || !profiles.length ? 'primary' : 'secondary'}
                    disabled={busy || !selected.length}
                    label={
                      editing
                        ? ticked.length
                          ? t('変更を保存して開く', 'Save changes and open')
                          : t('変更を保存', 'Save changes')
                        : t('ワークスペースを作成', 'Create workspace')
                    }
                  />
                  {editing && (
                    <Button
                      size="md"
                      variant="ghost"
                      disabled={busy}
                      label={t('編集をキャンセル', 'Cancel editing')}
                      onClick={() => {
                        setEditing(undefined);
                        setSelected([]);
                        setName(undefined);
                        setIssue(undefined);
                      }}
                    />
                  )}
                  {issue && (
                    <p id="start-issue" role="alert">
                      {issue.text}
                    </p>
                  )}
                </form>
              )}
            </section>
          )}
          {!firstRun && addVault}
          {error && <p role="alert">{error}</p>}
        </main>
        <footer className="start-footer">
          <UpdateNotice host={host} quiet />
          <LanguageSwitch onError={(e) => setError(errorText(e))} />
          <Settings
            start
            vaultAgent={vaultAgent}
            onVaultAgent={onVaultAgent}
            agentAccess={agentAccess}
            onAgentAccess={onAgentAccess}
            onRestored={restored}
            onError={(e) => setError(errorText(e))}
          />
        </footer>
      </div>
      {restoring && (
        <RestoreEnvironment onClose={() => setRestoring(false)} onRestored={restored} />
      )}
      {dropping && (
        <RemoveWorkspace
          profile={dropping}
          onClose={() => setDropping(undefined)}
          onRemoved={() => void removed(dropping).catch((e) => setError(errorText(e)))}
        />
      )}
      {removing && (
        <RemoveVault
          space={removing}
          onClose={() => setRemoving(undefined)}
          onRemoved={() => {
            const removed = removing.scopeId;
            setRemoving(undefined);
            setSelected((value) => value.filter((id) => id !== removed));
            void (async () => {
              await refresh();
              setProfiles(await host.workspaces());
            })().catch((e) => setError(errorText(e)));
          }}
        />
      )}
      {adding && (
        <RegisterSpace
          mode={adding}
          onCancel={() => setAdding(undefined)}
          opens={addOpens}
          onRegistered={(space) => {
            setAdding(undefined);
            // On its own, a vault added here opens at once, in a workspace named after it.
            if (addOpens) return void run(async () => onOpen(await workspaceOf(space, space.name)));
            setSelected((value) =>
              value.includes(space.scopeId) ? value : [...value, space.scopeId],
            );
            void refresh()
              .then(readMissing)
              .catch((e) => setError(errorText(e)));
          }}
        />
      )}
    </div>
  );
}

/**
 * Asks before a workspace's registration goes, as a vault's removal does: only making it
 * again brings it back. Its vaults and their notes are untouched.
 */
function RemoveWorkspace({
  profile,
  onClose,
  onRemoved,
}: {
  profile: WorkspaceProfile;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { busy, error, run } = useAction();
  const label = t(`${profile.name} の登録を削除`, `Remove ${profile.name} registration`);
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await host.removeWorkspace(profile.id);
            onRemoved();
          });
        }}
      >
        <h2>{label}</h2>
        <p>{t('vault とノートはそのまま残ります。', 'Its vaults and notes stay as they are.')}</p>
        {error && <ErrorMessage text={error} />}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            // The answer that keeps everything is the one a stray key gives.
            data-autofocus
            onClick={onClose}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={t('削除', 'Remove')}
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}

/** A real checkbox drawn as Astryx's checkbox indicator. */
function Check({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <span className="start-check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <Icon name="check" size={12} strokeWidth={3} />
    </span>
  );
}

/**
 * A folder's path in a field. Set from outside, such as by the folder dialog, it shows
 * its end, the folder's own name (ADR 053 D5); `autoFocus` is the native one, set
 * before the dialog is shown, which React's would miss.
 */
function PathInput({ autoFocus, ...props }: ComponentProps<'input'>) {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = field.current;
    if (input && input !== document.activeElement) input.scrollLeft = input.scrollWidth;
  }, [props.value]);
  return (
    <input
      {...props}
      ref={(input) => {
        field.current = input;
        if (input && autoFocus) input.autofocus = true;
      }}
    />
  );
}
