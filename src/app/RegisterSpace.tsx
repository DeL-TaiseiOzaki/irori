import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Dialog } from './Dialog';
import type { Space } from '../domain/types';
import { folderName } from '../domain/paths';
import { namedLayers, type NamedLayer } from '../domain/layers';
import { Button, Segmented } from './controls';
import { useResource } from './useResource';
import { useAction } from './useAction';
import { t } from '../domain/i18n';
import { ErrorMessage, errorText } from './ErrorMessage';
import {
  PublishFields,
  VaultUnpublished,
  initialPublish,
  publishNewVault,
  repositoryNameProblem,
} from './GitHubPublish';
import { LayerChoice } from './LayerChoice';
import { RemoteFolderDialog, RemoteHostChoice } from './RemoteHosts';
import type { RemoteHost } from '../domain/remote-hosts';
import { joinPath } from './SetupGuide';
import { useFreeFolder } from './useFreeFolder';
import { VaultCard } from './VaultCard';
import { vaultFolderName } from '../domain/setup';
import { CloneBranch, cloneBranchProblem } from './CloneBranch';
import { useFieldProblems } from './FieldProblem';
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
import './register-space.css';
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
export type RegisterMode = 'folder' | 'clone' | 'create' | 'ssh';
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
