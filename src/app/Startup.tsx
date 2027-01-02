import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Dialog } from './Dialog';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import type { AgentAccess, Space, UnavailableVault, WorkspaceProfile } from '../domain/types';
import { unavailableText } from '../domain/unavailable-vaults';
import { baseName, folderName } from '../domain/paths';
import type { OpenTab } from '../domain/workspace-tabs';
import { kindWord, namedLayers, type NamedLayer } from '../domain/layers';
import { appIcon, appVersion } from './branding';
import { BrainTile } from './BrainTile';
import { Button, IconButton, Segmented, NONE } from './controls';
import { Icon } from './Icon';
import { useResource } from './useResource';
import { useAction } from './useAction';
import { UpdateNotice } from './UpdateNotice';
import { LanguageSwitch, Settings } from './Settings';
import { t } from '../domain/i18n';
import { ErrorMessage, errorText } from './ErrorMessage';
import {
  PublishFields,
  VaultUnpublished,
  initialPublish,
  publishNewVault,
  repositoryNameProblem,
} from './GitHubPublish';
import { RestoreEnvironment } from './AccountSync';
import { RemoveVault } from './BrainSettings';
import { LayerChoice } from './LayerChoice';
import { RemoteFolderDialog, RemoteHostChoice } from './RemoteHosts';
import type { RemoteHost } from '../domain/remote-hosts';
import { joinPath, SetupGuide } from './SetupGuide';
import { useFreeFolder } from './useFreeFolder';
import { VaultCard } from './VaultCard';
import { vaultFolderName } from '../domain/setup';
import { CloneBranch, cloneBranchProblem } from './CloneBranch';
import { useFieldProblems } from './FieldProblem';
import { chooseSetupDone, currentLastWorkspace, currentSetupDone } from './device-settings';
import { freeName } from '../domain/workspace-names';
import { githubRepositoryURL } from '../domain/irori-command';
import {
  cloneStopped,
  githubCloneURL,
  githubRepository,
  missingValue,
  refusedField,
  repositoryFolder,
  validFolderName,
  type RefusedField,
} from '../domain/git';
import './startup.css';
const host = window.irori;
/** The vault on this device that is a clone of that GitHub repository already, if one is. */
async function cloneOf(repository: string) {
  for (const space of await host.spaces())
    if (
      !space.host &&
      (await host.repositories(space.root)).repository?.toLowerCase() === repository.toLowerCase()
    )
      return space;
}
/** Where a new vault comes from: a folder here, a clone, a new folder, or an SSH host's folder (ADR 061). */
type RegisterMode = 'folder' | 'clone' | 'create' | 'ssh';
export function RegisterSpace({
  onRegistered,
  onCancel,
  mode = 'folder',
  opens = true,
  joins = false,
}: {
  onRegistered: (space: Space) => void;
  onCancel: () => void;
  mode?: RegisterMode;
  /** Whether the vault opens once it is added; otherwise it joins the vaults being combined. */
  opens?: boolean;
  /**
   * Whether the form was opened inside a workspace, which a vault irori knows
   * already joins instead of being refused (ADR 025 D2).
   */
  joins?: boolean;
}) {
  const [folder, setFolder] = useState('');
  // The layers the new vault has (ADR 072); a category is given later, in its settings, if at all.
  const [layers, setLayers] = useState<NamedLayer[]>(() => [...namedLayers]);
  const [way, setWay] = useState(mode),
    [url, setUrl] = useState(''),
    // The branch the clone checks out; '' for the one the repository's HEAD names.
    [branch, setBranch] = useState(''),
    // Where a clone or a new vault goes, when the person said otherwise.
    [chosenParent, setParent] = useState<string>(),
    // The name the person gave, and the new folder's, each for the way it was typed in;
    // without a name the vault takes its folder's.
    [given, setGiven] = useState<Partial<Record<RegisterMode, { name?: string; folder?: string }>>>(
      {},
    ),
    // Whether 詳細, where those and the rest are, is open.
    [more, setMore] = useState(false);
  // The repository's address, also where it was typed without its scheme.
  const address = githubRepositoryURL(url.trim());
  const [cloneNotice, setCloneNotice] = useState('');
  // The folder being cloned into, which キャンセル stops; `stopping` once it was asked.
  const [cloneInto, setCloneInto] = useState<{ parent: string; name: string }>();
  const [stopping, setStopping] = useState(false);
  const [publishing, setPublishing] = useState(false),
    [publish, setPublish] = useState(() => initialPublish('')),
    [repositoryName, setRepositoryName] = useState<string>(),
    [created, setCreated] = useState<Space>(),
    // The vault is made and not on GitHub: the form publishes it again.
    [again, setAgain] = useState(false);
  // The SSH host whose folder becomes the vault, once chosen.
  const [remote, setRemote] = useState<RemoteHost>();
  const creating = way === 'create',
    cloning = way === 'clone',
    existing = way === 'folder';
  const name = given[way]?.name ?? '',
    typedFolder = given[way]?.folder;
  const give = (to: RegisterMode, what: { name?: string; folder?: string }) =>
    setGiven((now) => ({ ...now, [to]: { ...now[to], ...what } }));
  // The guide's defaults (ADR 080): a folder beside the irori agent's, named after the vault
  // or the repository.
  const defaults = useResource(() => host.setupCheck(), [], { enabled: creating || cloning });
  const parent = chosenParent ?? defaults.data?.parent ?? '';
  const newName = name.trim() || t('マイノート', 'My notes');
  const base = creating ? vaultFolderName(newName) : repositoryFolder(url);
  const free = useFreeFolder(parent, base);
  const cloneName = typedFolder ?? free;
  // The repository's name on GitHub follows the vault's until someone edits it, without the
  // number a taken folder gets.
  const publishValue = {
    ...publish,
    name: repositoryName ?? initialPublish(typedFolder ?? base).name,
  };
  const repository = useResource(() => host.repositories(folder), [folder], {
    enabled: !!folder && existing,
    delay: 250,
  });
  const info = repository.data;
  // The folder is a vault already, so it keeps its own name and layers.
  const declared = info?.vault;
  // It is one irori knows: inside a workspace it only has to join.
  const known = joins && declared?.registered ? declared.space : undefined;
  const problems: Partial<Record<RefusedField | 'branch', string | null>> = created
    ? again
      ? { repository: repositoryNameProblem(publishValue.name) }
      : {}
    : creating || cloning
      ? {
          ...(cloning && {
            url: githubCloneURL(address) ? '' : missingValue('url'),
            branch: cloneBranchProblem(branch),
          }),
          // Until the default folder is known the field is empty, and the host still takes it.
          parent: chosenParent === undefined || parent.trim() ? '' : missingValue('parent'),
          // Without an address there is no name yet: the address says so.
          name: validFolderName(cloneName) || (cloning && !url.trim()) ? '' : missingValue('name'),
          ...(creating && publishing && { repository: repositoryNameProblem(publishValue.name) }),
        }
      : {
          folder: !folder.trim()
            ? missingValue('folder')
            : !info
              ? null
              : info.kind === 'unavailable' && !known
                ? (info.detail ?? '')
                : '',
        };
  const { busy, error, setError, run } = useAction({
    onError: (reason) => {
      if (reason instanceof VaultUnpublished) {
        setAgain(reason.again);
        setMore(true);
        if (reason.taken) fields.refuse('repository', reason.taken);
      }
      const text = errorText(reason);
      // Stopped as asked: the form is as it was before.
      if (text === cloneStopped()) return;
      const field = refusedField(text);
      if (field && field in problems) {
        if (field !== 'url' && field !== 'folder') setMore(true);
        fields.refuse(field, text);
      } else setError(text);
    },
  });
  const fields = useFieldProblems(problems, { busy });
  const issue = error || repository.error || defaults.error;
  const inspecting = existing && !!folder && !info;
  /** A folder chosen in the system's dialog. */
  const choose = (then: (folder: string) => void) =>
    void host
      .chooseFolder()
      .then((value) => {
        if (value) then(value);
      })
      .catch((e) => setError(errorText(e)));
  /** The parent to make something in, and the folder's name there, free unless typed. */
  async function destinationFolder() {
    // The default parent is made only now, when something goes into it.
    const into = chosenParent ?? (await host.prepareSetupFolder());
    return { parent: into, folder: typedFolder ?? (await host.freeFolder(into, base)) };
  }
  /** A new vault: made, registered, committed, then published when asked. */
  async function create() {
    const to = await destinationFolder();
    const result = await host.createSpace({
      parent: to.parent,
      folder: to.folder,
      name: newName,
      layers,
    });
    if (!publishing && !result.notice) return onRegistered(result.space);
    // From here the vault exists; what follows can only add a notice to it.
    setCreated(result.space);
    if (result.notice) return setError(result.notice);
    await publishNewVault(result.space, publishValue);
    onRegistered(result.space);
  }
  /** A clone that could not be added: the form goes on with it as an existing folder. */
  function goOnWith(path: string) {
    give('folder', { name });
    setWay('folder');
    setFolder(path);
    fields.restart();
  }
  /** A repository cloned and added as a vault in one step. */
  async function clone() {
    const repository = joins && githubRepository(address);
    const mine = repository && (await cloneOf(repository));
    // Cloned here already: that vault joins the workspace, and nothing is cloned again.
    if (mine) return onRegistered(mine);
    const to = await destinationFolder();
    const into = { parent: to.parent, name: to.folder };
    setCloneInto(into);
    const result = await host
      .gitClone({ ...into, url: address, ...(branch.trim() && { branch: branch.trim() }) })
      .finally(() => {
        setCloneInto(undefined);
        setStopping(false);
      });
    const add = () => host.register(result.path, name.trim() || to.folder, undefined, layers);
    if (!result.notice)
      try {
        return onRegistered(await add());
      } catch (error) {
        goOnWith(result.path);
        throw error;
      }
    goOnWith(result.path);
    setCloneNotice(result.notice);
  }
  async function submit() {
    if (created && !again) return onRegistered(created);
    // What the last try came to; that the vault is made stays said.
    if (!created) setError('');
    if (!fields.pass()) {
      if (
        Object.entries(problems).some(
          ([field, text]) => text && field !== 'url' && field !== 'folder',
        )
      )
        setMore(true);
      return;
    }
    await run(async () => {
      if (created) {
        await publishNewVault(created, publishValue);
        onRegistered(created);
      } else if (creating) await create();
      else if (cloning) await clone();
      else if (known) onRegistered(known);
      else
        onRegistered(
          await host.register(folder, name.trim() || folderName(folder), undefined, layers),
        );
    });
  }
  const label = t('vault を追加', 'Add a vault');
  if (way === 'ssh' && remote)
    return (
      <RemoteFolderDialog
        remote={remote}
        onCancel={() => setRemote(undefined)}
        onRegistered={onRegistered}
      />
    );
  const folderCheck = fields.check('folder'),
    urlCheck = fields.check('url'),
    parentCheck = fields.check('parent'),
    nameCheck = fields.check('name');
  /** A parent folder chosen or written: a folder of that name may be free there. */
  const parentChanged = (value: string) => {
    setParent(value);
    fields.changed('name');
  };
  const nameField = (
    <label>
      {t('vault の名前', 'Vault name')}
      <input
        aria-label={t('vault の名前', 'Vault name')}
        // A new vault begins here. Native autofocus, set before showModal.
        ref={(input) => {
          if (input && creating) input.autofocus = true;
        }}
        value={name}
        placeholder={
          creating ? t('マイノート', 'My notes') : cloning ? cloneName : folderName(folder)
        }
        disabled={busy || !!created}
        onChange={(e) => {
          give(way, { name: e.target.value });
          fields.changed('name');
        }}
      />
    </label>
  );
  const layerChoice = (
    <LayerChoice value={layers} disabled={busy || !!created} onChange={setLayers} />
  );
  /** Where a clone or a new vault goes: a new folder in a parent folder. */
  const destination = (
    <>
      <label>
        {t('保存先の親フォルダ', 'Parent folder to save into')}
        <div className="actions">
          <PathInput
            aria-label={t('保存先の親フォルダ', 'Parent folder to save into')}
            value={parent}
            onChange={(e) => parentChanged(e.target.value)}
            disabled={busy || !!created}
            {...parentCheck.attributes}
          />
          <Button
            size="md"
            label={t('選択', 'Choose')}
            disabled={busy || !!created}
            onClick={() =>
              choose((value) => {
                parentChanged(value);
                fields.chosen('parent');
              })
            }
          />
        </div>
        {parentCheck.note}
      </label>
      <label>
        {t('新しいフォルダ名', 'New folder name')}
        <input
          aria-label={t('新しいフォルダ名', 'New folder name')}
          value={cloneName}
          spellCheck={false}
          onChange={(e) => give(way, { folder: e.target.value })}
          disabled={busy || !!created}
          {...nameCheck.attributes}
        />
        {nameCheck.note}
      </label>
    </>
  );
  /** 詳細 and, beside it at rest, where the vault goes. */
  const details = (children: ReactNode) => (
    <details className="register-more" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
      <summary>
        {t('詳細', 'Details')}
        {parent && cloneName && (
          <code title={joinPath(parent, cloneName)}>
            <bdi dir="ltr">{joinPath(parent, cloneName)}</bdi>
          </code>
        )}
      </summary>
      {children}
    </details>
  );
  // Once the vault exists, closing the form opens it rather than leaving it unseen.
  const close = () => (created ? onRegistered(created) : onCancel());
  return (
    <Dialog label={label} className="modal-dialog register-dialog" busy={busy} onClose={close}>
      <div className="modal register-space">
        <h2>{label}</h2>
        {!created && (
          <Segmented
            className="git-registration-mode"
            label={t('リポジトリの取得方法', 'How to get the repository')}
            // The other ways begin in their first field.
            autoFocus={way === 'ssh'}
            value={way}
            onValueChange={(next) => {
              setWay(next);
              setError('');
              fields.restart();
            }}
            options={[
              { value: 'folder', label: t('既存のフォルダ', 'Existing folder'), disabled: busy },
              { value: 'clone', label: t('GitHub から取得', 'Clone from GitHub'), disabled: busy },
              { value: 'create', label: t('新しく作成', 'Create new'), disabled: busy },
              { value: 'ssh', label: t('SSH ホスト', 'SSH host'), disabled: busy },
            ]}
          />
        )}
        {way === 'ssh' ? (
          // While a host is written in, the form's own Cancel is the one in sight.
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
        ) : (
          <form
            aria-label={label}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {creating ? (
              nameField
            ) : cloning ? (
              <label>
                {t('GitHub リポジトリ URL', 'GitHub repository URL')}
                <input
                  aria-label={t('GitHub リポジトリ URL', 'GitHub repository URL')}
                  // Set native autofocus before showModal; React's autoFocus runs while hidden.
                  ref={(input) => {
                    if (input) input.autofocus = true;
                  }}
                  value={url}
                  spellCheck={false}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setBranch('');
                    fields.changed('name');
                  }}
                  placeholder="https://github.com/team/knowledge.git"
                  disabled={busy}
                  {...urlCheck.attributes}
                />
                {urlCheck.note}
              </label>
            ) : (
              <label>
                {t('KBフォルダ', 'KB folder')}
                <div className="actions">
                  <PathInput
                    aria-label={t('KBフォルダ', 'KB folder')}
                    autoFocus
                    value={folder}
                    disabled={busy}
                    onChange={(e) => setFolder(e.target.value)}
                    {...folderCheck.attributes}
                  />
                  <Button
                    size="md"
                    label={t('選択', 'Choose')}
                    disabled={busy}
                    onClick={() =>
                      choose((value) => {
                        setFolder(value);
                        fields.chosen('folder');
                      })
                    }
                  />
                </div>
                {folderCheck.note}
              </label>
            )}
            {existing && (
              <>
                <div className="repository-preview" aria-live="polite">
                  {cloneNotice && <p role="alert">{cloneNotice}</p>}
                  {declared && <VaultCard space={declared.space} listed={declared.registered} />}
                  {inspecting && !repository.error
                    ? t('フォルダを確認しています…', 'Checking the folder…')
                    : info &&
                      info.kind !== 'unavailable' && (
                        <>
                          <strong>
                            {info.kind === 'github'
                              ? `GitHub · ${info.repository}`
                              : info.kind === 'git'
                                ? t('Gitリポジトリ', 'Git repository')
                                : t('ローカルのKBフォルダ', 'Local KB folder')}
                          </strong>
                          {info.branch && (
                            <p>
                              {info.branch} ·{' '}
                              {info.changed
                                ? t(
                                    '未コミットの変更あり（保持します）',
                                    'Uncommitted changes (kept)',
                                  )
                                : t('変更なし', 'No changes')}
                            </p>
                          )}
                          {info.detail && <p>{info.detail}</p>}
                          {info.root !== folder && <p>{info.root}</p>}
                        </>
                      )}
                </div>
                {!declared && (
                  <>
                    {nameField}
                    {layerChoice}
                  </>
                )}
              </>
            )}
            {cloning &&
              details(
                <>
                  <CloneBranch
                    url={address}
                    value={branch}
                    check={fields.check('branch')}
                    disabled={busy}
                    onChange={setBranch}
                  />
                  {destination}
                  {nameField}
                  {layerChoice}
                </>,
              )}
            {creating &&
              details(
                <>
                  {destination}
                  {layerChoice}
                  <CheckboxInput
                    className="checkbox-row"
                    label={t('GitHub にも作成', 'Also create on GitHub')}
                    value={publishing}
                    isDisabled={busy || !!created}
                    onChange={setPublishing}
                  />
                  {publishing && (!created || again) && (
                    <PublishFields
                      value={publishValue}
                      name={fields.check('repository')}
                      onChange={(next) => {
                        if (next.name !== publishValue.name) setRepositoryName(next.name);
                        setPublish(next);
                      }}
                      disabled={busy}
                    />
                  )}
                </>,
              )}
            {issue && <ErrorMessage text={issue} />}
            {busy && (
              <p role="status">
                {created
                  ? t('GitHub に公開しています…', 'Publishing to GitHub…')
                  : creating
                    ? publishing
                      ? t('作成して GitHub に公開しています…', 'Creating and publishing to GitHub…')
                      : t('作成しています…', 'Creating…')
                    : cloning
                      ? t('リポジトリを取得しています…', 'Cloning the repository…')
                      : t('登録しています…', 'Registering…')}
              </p>
            )}
            <div className="actions">
              {(!created || again) && (
                <Button
                  variant="ghost"
                  size="md"
                  label={
                    !created
                      ? t('キャンセル', 'Cancel')
                      : opens
                        ? t('このまま開く', 'Open it as it is')
                        : t('このまま追加', 'Add it as it is')
                  }
                  disabled={stopping || (busy && !cloneInto)}
                  onClick={() => {
                    if (!cloneInto) return close();
                    setStopping(true);
                    void host.gitCancelClone(cloneInto);
                  }}
                />
              )}
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={busy || inspecting || ('repository' in problems && !publish.owner)}
                label={
                  created
                    ? again
                      ? t('GitHub に公開', 'Publish to GitHub')
                      : opens
                        ? t('開く', 'Open')
                        : t('追加', 'Add')
                    : creating
                      ? publishing
                        ? t('作成して公開', 'Create and publish')
                        : opens
                          ? t('作成して開く', 'Create and open')
                          : t('作成', 'Create')
                      : cloning
                        ? opens
                          ? t('取得して開く', 'Clone and open')
                          : t('取得', 'Clone')
                        : known
                          ? t('開く', 'Open')
                          : opens
                            ? t('登録して開く', 'Register and open')
                            : t('登録', 'Register')
                }
              />
            </div>
          </form>
        )}
      </div>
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
  here = [],
  onCloseTabs,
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
  /** Those open in this window, whose tabs can be closed to remove them (ADR 037 D7). */
  here?: OpenTab[];
  /** Closes these workspaces' tabs, then calls `then`; not called when the person keeps them. */
  onCloseTabs?: (ids: string[], then: () => void) => void;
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
    return host.saveWorkspace(freeName(base, names), [space.scopeId], undefined, true);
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
  // Open in another window too, it stays: only this window's tabs can be closed here.
  const tabsElsewhere = (id: string) =>
      open.filter((tab) => tab.id === id).length > here.filter((tab) => tab.id === id).length,
    inTab = (id: string) => here.some((tab) => tab.id === id),
    tabsWith = (tabs: OpenTab[], scopeId: string) =>
      tabs.filter((tab) => tab.scopeIds.includes(scopeId)),
    vaultElsewhere = (scopeId: string) =>
      tabsWith(open, scopeId).length > tabsWith(here, scopeId).length;
  /** A vault was taken off the list here: the chips and the workspaces let it go. */
  function vaultGone(scopeId: string) {
    setRemoving(undefined);
    setSelected((value) => value.filter((id) => id !== scopeId));
    void (async () => {
      await refresh();
      setProfiles(await host.workspaces());
    })().catch((e) => setError(errorText(e)));
  }
  const unavailable = profiles
    .find((profile) => profile.id === editing)
    ?.scopeIds.filter((id) => !spaces.some((space) => space.scopeId === id));
  // The workspace opened last is the one marked; the list keeps its order (ADR 107).
  const last =
    profiles.find((profile) => profile.id === currentLastWorkspace())?.id ?? profiles[0]?.id;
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
          {profiles.length > 0 && (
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
                    data-last={last === profile.id || undefined}
                  >
                    <button
                      className="workspace-card"
                      aria-current={last === profile.id || undefined}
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
                            {members.length ? names : NONE}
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
                      disabled={busy || tabsElsewhere(profile.id)}
                      title={
                        tabsElsewhere(profile.id)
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
                      disabled={busy || vaultElsewhere(space.scopeId)}
                      title={
                        vaultElsewhere(space.scopeId)
                          ? t(
                              '別のウィンドウで開いている間は一覧から外せません',
                              'Not while it is open in another window',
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
                {!spaces.length && !unavailable?.length && <p className="start-note">{NONE}</p>}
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
          closeFirst={
            inTab(dropping.id) && onCloseTabs
              ? () => {
                  setDropping(undefined);
                  onCloseTabs([dropping.id], () => {
                    void host
                      .removeWorkspace(dropping.id)
                      .then(() => removed(dropping))
                      .catch((e) => setError(errorText(e)));
                  });
                }
              : undefined
          }
        />
      )}
      {removing && (
        <RemoveVault
          space={removing}
          onClose={() => setRemoving(undefined)}
          onRemoved={() => vaultGone(removing.scopeId)}
          closeFirst={
            tabsWith(here, removing.scopeId).length && onCloseTabs
              ? (trashed) => {
                  const { scopeId } = removing;
                  setRemoving(undefined);
                  onCloseTabs(
                    tabsWith(here, scopeId).map((tab) => tab.id),
                    () =>
                      void host
                        .removeSpace(scopeId, trashed)
                        .then(() => vaultGone(scopeId))
                        .catch((e) => setError(errorText(e))),
                  );
                }
              : undefined
          }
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
  closeFirst,
}: {
  profile: WorkspaceProfile;
  onClose: () => void;
  onRemoved: () => void;
  /** It is open: its tab closes first, and the registration goes once it has. */
  closeFirst?: () => void;
}) {
  const { busy, error, run } = useAction();
  const label = t(`${profile.name} の登録を削除`, `Remove ${profile.name} registration`);
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          if (closeFirst) return closeFirst();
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
            label={closeFirst ? t('タブを閉じて削除', 'Close tab and remove') : t('削除', 'Remove')}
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
      spellCheck={false}
      {...props}
      ref={(input) => {
        field.current = input;
        if (input && autoFocus) input.autofocus = true;
      }}
    />
  );
}
