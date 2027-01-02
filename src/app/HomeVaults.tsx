import { useId, useState } from 'react';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import type { Space, UnavailableVault, WorkspaceProfile } from '../domain/types';
import { t } from '../domain/i18n';
import { kindWord } from '../domain/layers';
import { baseName } from '../domain/paths';
import { unavailableText } from '../domain/unavailable-vaults';
import { freeName } from '../domain/workspace-names';
import { BrainTile } from './BrainTile';
import { Button, IconButton, NONE } from './controls';
import { Dialog } from './Dialog';
import { errorText } from './ErrorMessage';
import { Icon, type IconName } from './Icon';
import { RegisterSpace, type RegisterMode } from './RegisterSpace';
import { useAction } from './useAction';

const host = window.irori;

/** The ways a vault comes to this device, as each is named in the home's menu and on a first run. */
export const vaultWays = (): { mode: RegisterMode; icon: IconName; label: string }[] => [
  { mode: 'folder', icon: 'folderOpen', label: t('KBフォルダを開く', 'Open a KB folder') },
  { mode: 'clone', icon: 'download', label: t('GitHub から取得', 'Clone from GitHub') },
  { mode: 'create', icon: 'plus', label: t('新しく作成', 'Create new') },
  { mode: 'ssh', icon: 'server', label: t('SSH ホストから', 'From an SSH host') },
];

/** An unavailable vault in a few words: its folder's name, else that it is not on this device. */
const missingName = (missing: UnavailableVault[], scopeId: string) => {
  const found = missing.find((item) => item.scopeId === scopeId);
  return found ? baseName(found.root) : t('この端末にない vault', 'A vault not on this device');
};

/** A group of the home's vaults: a workspace's, or those in no workspace. */
export interface HomeGroup {
  profile?: WorkspaceProfile;
  members: Space[];
}

/**
 * Every workspace's vaults (ADR 113 decision 2): a check on each says what the new session
 * is about, of one workspace at a time, and a workspace's name opens it.
 */
export function HomeVaults({
  groups,
  missing,
  last,
  chosenIn,
  chosen,
  disabled,
  profiles,
  removable,
  elsewhere,
  onChoose,
  onOpen,
  onEdit,
  onRemove,
  onTakeOff,
  onMade,
  onMake,
  onAdd,
  onRestore,
  onGuide,
}: {
  groups: HomeGroup[];
  missing: UnavailableVault[];
  /** The workspace used last, where a session with no vault chosen begins. */
  last?: string;
  /** The group the choice is of: a vault may be in others too, and is not ticked there. */
  chosenIn?: HomeGroup;
  chosen: readonly string[];
  disabled: boolean;
  profiles: WorkspaceProfile[];
  /** Whether a workspace's registration can go now: not while another window has it open. */
  removable: (profile: WorkspaceProfile) => boolean;
  /** Whether a vault is open in another window, and so stays on the list. */
  elsewhere: (scopeId: string) => boolean;
  onChoose: (group: HomeGroup, scopeId: string, on: boolean) => void;
  onOpen: (profile: WorkspaceProfile) => void;
  onEdit: (profile: WorkspaceProfile) => void;
  onRemove: (profile: WorkspaceProfile) => void;
  /** Asks to take a vault off this device's list. */
  onTakeOff: (space: Space) => void;
  /** A workspace was made of the vaults ticked among those in none. */
  onMade: (profile: WorkspaceProfile, opens: boolean) => void;
  /** Makes a workspace, its vaults and its name asked first. */
  onMake: () => void;
  onAdd: (mode: RegisterMode) => void;
  onRestore: () => void;
  onGuide: () => void;
}) {
  const id = useId();
  return (
    <>
      {groups.map((group, index) => {
        const { profile, members } = group;
        const ticked = group === chosenIn ? members.filter((m) => chosen.includes(m.scopeId)) : [];
        const absent = profile?.scopeIds.filter(
          (scopeId) => !members.some((space) => space.scopeId === scopeId),
        );
        return (
          <div
            key={profile?.id ?? ''}
            className="start-group"
            role="group"
            aria-labelledby={`${id}-${index}`}
          >
            <div className="start-workspace">
              {profile ? (
                <button
                  id={`${id}-${index}`}
                  className="workspace-card"
                  aria-current={last === profile.id || undefined}
                  disabled={disabled}
                  title={t(`${profile.name} を開く`, `Open ${profile.name}`)}
                  onClick={() => onOpen(profile)}
                >
                  <span>{profile.name}</span>
                  <Icon name="arrow" size={14} />
                </button>
              ) : (
                <span id={`${id}-${index}`} className="start-loose">
                  {t('ワークスペースなし', 'No workspace')}
                </span>
              )}
              {!!absent?.length && (
                <span
                  className="start-missing"
                  title={absent
                    .map((scopeId) => missingName(missing, scopeId))
                    .join(t('・', ' · '))}
                >
                  {t(`${absent.length} 件は利用できません`, `${absent.length} unavailable`)}
                </span>
              )}
              {profile ? (
                <>
                  <IconButton
                    className="start-icon-button"
                    disabled={disabled}
                    title={t('編集', 'Edit')}
                    label={t(`${profile.name} を編集`, `Edit ${profile.name}`)}
                    icon={<Icon name="squarePen" size={14} />}
                    onClick={() => onEdit(profile)}
                  />
                  <IconButton
                    className="start-icon-button"
                    disabled={disabled || !removable(profile)}
                    title={
                      removable(profile)
                        ? t('登録を削除', 'Remove registration')
                        : t('タブで開いている間は削除できません', 'Not while it is open in a tab')
                    }
                    label={t(`${profile.name} の登録を削除`, `Remove ${profile.name} registration`)}
                    icon={<Icon name="trash" size={14} />}
                    onClick={() => onRemove(profile)}
                  />
                </>
              ) : null}
            </div>
            {members.length > 0 && (
              <div className="start-library">
                {members.map((space) => (
                  // The label holds only the checkbox and the name; a tool sits beside it.
                  <div key={space.scopeId} className="start-chip" title={space.root}>
                    <label>
                      <span className="start-check">
                        <input
                          type="checkbox"
                          checked={ticked.includes(space)}
                          disabled={disabled}
                          onChange={(event) => onChoose(group, space.scopeId, event.target.checked)}
                        />
                        <Icon name="check" size={12} strokeWidth={3} />
                      </span>
                      <BrainTile space={space} size={24} />
                      <span>{space.name}</span>
                    </label>
                    {!profile && (
                      <TakeOff
                        space={space}
                        disabled={disabled}
                        kept={elsewhere(space.scopeId)}
                        onTakeOff={() => onTakeOff(space)}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
            {!profile && ticked.length > 0 && (
              <MakeWorkspace ticked={ticked} profiles={profiles} onSaved={onMade} />
            )}
          </div>
        );
      })}
      <DropdownMenu
        placement="below"
        alignment="start"
        renderTrigger={(trigger) => (
          <button
            type="button"
            {...trigger}
            className="start-add-menu"
            disabled={disabled}
            aria-label={t('vault やワークスペースを追加', 'Add a vault or a workspace')}
            title={t('vault やワークスペースを追加', 'Add a vault or a workspace')}
          >
            <Icon name="plus" size={16} />
          </button>
        )}
      >
        {vaultWays().map(({ mode, icon, label }) => (
          <DropdownMenuItem
            key={mode}
            icon={<Icon name={icon} size={14} />}
            label={label}
            onClick={() => onAdd(mode)}
          />
        ))}
        <DropdownMenuDivider />
        <DropdownMenuItem
          icon={<Icon name="grid" size={14} />}
          label={t('ワークスペースを作成', 'Create workspace')}
          onClick={onMake}
        />
        <DropdownMenuItem
          icon={<Icon name="user" size={14} />}
          label={t('GitHub から環境を復元', 'Restore from GitHub')}
          onClick={onRestore}
        />
        <DropdownMenuItem
          icon={<Icon name="question" size={14} />}
          label={t('ガイドに沿って始める', 'Guided setup')}
          onClick={onGuide}
        />
      </DropdownMenu>
    </>
  );
}

/** Takes a vault off this device's list, once asked; shown on what is pointed at. */
function TakeOff({
  space,
  disabled,
  kept,
  onTakeOff,
}: {
  space: Space;
  disabled: boolean;
  /** Open in another window, so it stays on the list. */
  kept: boolean;
  onTakeOff: () => void;
}) {
  return (
    <IconButton
      className="start-take-off"
      disabled={disabled || kept}
      title={
        kept
          ? t(
              '別のウィンドウで開いている間は一覧から外せません',
              'Not while it is open in another window',
            )
          : t(`${kindWord(space)} を一覧から外す`, `Take the ${kindWord(space)} off the list`)
      }
      label={t(`${space.name} を一覧から外す`, `Take ${space.name} off the list`)}
      icon={<Icon name="trash" size={14} />}
      onClick={onTakeOff}
    />
  );
}

/** A workspace's name while it is made or changed, and its saving. */
function useWorkspaceName({
  profile,
  ids,
  ticked,
  profiles,
  onSaved,
}: {
  profile?: WorkspaceProfile;
  /** The vaults it is to have, and those of them that are here. */
  ids: string[];
  ticked: Space[];
  profiles: WorkspaceProfile[];
  onSaved: (profile: WorkspaceProfile, opens: boolean) => void;
}) {
  // Undefined until edited, so the suggested name follows the vaults ticked and the language.
  const [edited, setEdited] = useState(profile?.name);
  // Why the name and its button could not save: shown under them, gone with the next change.
  const [issue, setIssue] = useState<{ text: string; name?: boolean }>();
  const { busy, run } = useAction({ onError: (error) => setIssue({ text: errorText(error) }) });
  const taken = profiles.filter((item) => item.id !== profile?.id).map((item) => item.name);
  // The vaults' own names, numbered when a workspace has them already.
  const name =
    edited ??
    (ticked.length ? freeName(ticked.map((space) => space.name).join(t('・', ' · ')), taken) : '');
  async function save() {
    if (taken.includes(name.trim()))
      return setIssue({
        text: t('同じ名前のワークスペースがあります。', 'A workspace with the same name exists.'),
        name: true,
      });
    await run(async () => {
      const saved = await host.saveWorkspace(name, ids, profile?.id);
      // One changed to hold only vaults this device lacks is saved, not opened empty.
      onSaved(saved, ticked.length > 0);
    });
  }
  const id = useId();
  return {
    busy,
    run,
    save,
    /** What went wrong does not go for what was changed since. */
    changed: () => setIssue(undefined),
    field: (
      <input
        aria-label={t('ワークスペース名', 'Workspace name')}
        placeholder={t('ワークスペース名', 'Workspace name')}
        value={name}
        required
        disabled={busy}
        aria-invalid={issue?.name || undefined}
        aria-describedby={issue ? id : undefined}
        onChange={(event) => {
          setEdited(event.target.value);
          setIssue(undefined);
        }}
      />
    ),
    issue: issue && (
      <p id={id} role="alert">
        {issue.text}
      </p>
    ),
  };
}

/** Makes a workspace of the vaults ticked among those in none. */
function MakeWorkspace({
  ticked,
  profiles,
  onSaved,
}: {
  ticked: Space[];
  profiles: WorkspaceProfile[];
  onSaved: (profile: WorkspaceProfile, opens: boolean) => void;
}) {
  const { busy, save, field, issue } = useWorkspaceName({
    ids: ticked.map((space) => space.scopeId),
    ticked,
    profiles,
    onSaved,
  });
  return (
    <form
      className="start-create"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {field}
      <Button
        type="submit"
        size="md"
        disabled={busy}
        label={t('ワークスペースを作成', 'Create workspace')}
      />
      {issue}
    </form>
  );
}

/** A workspace's name and vaults, to make one or to change it. */
export function WorkspaceDialog({
  profile,
  spaces,
  profiles,
  missing,
  elsewhere,
  onSaved,
  onRefresh,
  onRetry,
  onTakeOff,
  onClose,
}: {
  /** The one changed; absent for a new one. */
  profile?: WorkspaceProfile;
  spaces: Space[];
  profiles: WorkspaceProfile[];
  missing: UnavailableVault[];
  /** Whether a vault is open in another window, and so stays on the list. */
  elsewhere: (scopeId: string) => boolean;
  /** It is saved; it opens unless it has no vault that is here. */
  onSaved: (profile: WorkspaceProfile, opens: boolean) => void;
  /** A vault was added to this device's list. */
  onRefresh: () => Promise<void>;
  onRetry: (vault: UnavailableVault) => Promise<void>;
  /** Asks to take a vault off this device's list. */
  onTakeOff: (space: Space) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState(profile?.scopeIds ?? []);
  const [adding, setAdding] = useState<RegisterMode>();
  const unavailable = (profile?.scopeIds ?? []).filter(
    (id) => !spaces.some((space) => space.scopeId === id),
  );
  // One taken off the list meanwhile is no longer among them.
  const ids = selected.filter(
    (id) => unavailable.includes(id) || spaces.some((space) => space.scopeId === id),
  );
  const ticked = spaces.filter((space) => ids.includes(space.scopeId));
  const { busy, run, save, changed, field, issue } = useWorkspaceName({
    profile,
    ids,
    ticked,
    profiles,
    onSaved,
  });
  const toggle = (id: string, on: boolean) => {
    setSelected((value) => (on ? [...value, id] : value.filter((item) => item !== id)));
    changed();
  };
  const label = profile
    ? t('ワークスペースを編集', 'Edit workspace')
    : t('ワークスペースを作成', 'Create workspace');
  return (
    <>
      <Dialog label={label} busy={busy} onClose={onClose}>
        <form
          className="modal start-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h2>{label}</h2>
          {field}
          <ul className="start-edit-vaults" aria-label="vault">
            {unavailable.map((id) => {
              const found = missing.find((item) => item.scopeId === id);
              const called = missingName(missing, id);
              return (
                <li key={id}>
                  <CheckboxInput
                    label={called}
                    // Why the vault could not be opened, in words rather than an id.
                    description={
                      found
                        ? unavailableText(found.problem, found.root)
                        : t(
                            'この端末には登録されていません。フォルダを開くと戻ります。',
                            'Not registered on this device. Open its folder to bring it back.',
                          )
                    }
                    value={ids.includes(id)}
                    isDisabled={busy}
                    onChange={(on) => toggle(id, on)}
                  />
                  {found && (
                    <IconButton
                      disabled={busy}
                      title={t('もう一度開く', 'Try again')}
                      label={t(`${called} をもう一度開く`, `Try ${called} again`)}
                      icon={<Icon name="refresh" size={14} />}
                      onClick={() => void run(() => onRetry(found))}
                    />
                  )}
                  <IconButton
                    disabled={busy}
                    title={t('フォルダの場所を選ぶ', 'Choose where the folder is')}
                    label={t(`${called} のフォルダの場所を選ぶ`, `Choose where ${called} is`)}
                    icon={<Icon name="folderOpen" size={14} />}
                    onClick={() => setAdding('folder')}
                  />
                </li>
              );
            })}
            {spaces.map((space) => (
              <li key={space.scopeId} title={space.root}>
                <CheckboxInput
                  label={space.name}
                  labelIcon={<BrainTile space={space} size={20} />}
                  value={ids.includes(space.scopeId)}
                  isDisabled={busy}
                  onChange={(on) => toggle(space.scopeId, on)}
                />
                <TakeOff
                  space={space}
                  disabled={busy}
                  kept={elsewhere(space.scopeId)}
                  onTakeOff={() => onTakeOff(space)}
                />
              </li>
            ))}
            {!spaces.length && !unavailable.length && <li className="start-note">{NONE}</li>}
          </ul>
          <Button
            variant="ghost"
            disabled={busy}
            icon={<Icon name="plus" size={14} />}
            label={t('vault を追加', 'Add a vault')}
            onClick={() => setAdding('folder')}
          />
          {issue}
          <div className="actions">
            <Button
              variant="ghost"
              size="md"
              label={t('キャンセル', 'Cancel')}
              disabled={busy}
              onClick={onClose}
            />
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={busy || !ids.length}
              label={
                profile
                  ? ticked.length
                    ? t('変更を保存して開く', 'Save changes and open')
                    : t('変更を保存', 'Save changes')
                  : t('作成して開く', 'Create and open')
              }
            />
          </div>
        </form>
      </Dialog>
      {adding && (
        <RegisterSpace
          mode={adding}
          opens={false}
          onCancel={() => setAdding(undefined)}
          onRegistered={(space) => {
            setAdding(undefined);
            setSelected((all) => (all.includes(space.scopeId) ? all : [...all, space.scopeId]));
            void run(onRefresh);
          }}
        />
      )}
    </>
  );
}
