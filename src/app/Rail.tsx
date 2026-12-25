import { Fragment, memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import { DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import type { VaultGroup, Space } from '../domain/types';
import {
  joinGroup,
  leaveGroup,
  railItems,
  renameGroup,
  startGroup,
  toggleGroup,
  ungroup,
} from '../domain/vault-groups';
import { t } from '../domain/i18n';
import { appIcon } from './branding';
import { BrainTile } from './BrainTile';
import { vaultDragType } from '../domain/lanes';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { Button } from './controls';
import { shortcut } from './shortcuts';
import { useLanguage } from './useLanguage';
import { mostPressing, runStateWords, type RunState } from '../domain/run-state';
import type { OwnerState } from '../domain/session-board';

/** An agent's states as marks on its tile: an arc while it works, a dot for what needs the person. */
function Marks({ states, children }: { states: RunState[]; children: ReactNode }) {
  const dot = states.find((state) => ['waiting', 'failed', 'paused'].includes(state));
  return (
    <>
      {states.includes('running') && (
        <span className="rail-ring" aria-hidden="true">
          <span />
        </span>
      )}
      {children}
      {dot && <span className={`rail-dot ${dot}`} aria-hidden="true" />}
    </>
  );
}
/** The same states in the words of the tile's label. */
const StateLabels = ({ states }: { states: RunState[] }) =>
  states.map((state) => (
    <span key={state} className={`rail-label-state ${state}`}>
      <i />
      {runStateWords(state)}
    </span>
  ));

/**
 * The workspace's brains in their owner's order, some gathered into named
 * groups that open and close, with the way back to the workspace choice, the
 * Overview, routines, adding a brain, search and settings. Memoised: the window
 * re-renders it for its own data, not for every keystroke in the editor.
 */
export const Rail = memo(function Rail({
  spaces,
  activeId,
  laneIds,
  overview,
  routines,
  web,
  aiState,
  locked,
  homeDisabled,
  addDisabled,
  searchDisabled,
  onHome,
  onOverview,
  onRoutines,
  onWeb,
  onSelect,
  onDragVault,
  onAdd,
  onSearch,
  groups,
  onGroups,
  settings,
}: {
  spaces: Space[];
  activeId?: string;
  /** The vaults shown in lanes beside the one on show (ADR 089). */
  laneIds?: string[];
  /** The Overview is on show instead of a brain. */
  overview: boolean;
  /** The workspace's routines are on show. */
  routines: boolean;
  /** The web pages are on show, in the vault or in irori mode (ADR 100). */
  web: boolean;
  /** What a vault's agent is doing; one that does nothing has no state. */
  aiState: (scopeId: string) => OwnerState | undefined;
  /** Another brain cannot be chosen now (a send or a connection is in progress). */
  locked: boolean;
  homeDisabled: boolean;
  addDisabled: boolean;
  searchDisabled: boolean;
  onHome: () => void;
  onOverview: () => void;
  onRoutines: () => void;
  onWeb: () => void;
  onSelect: (space: Space) => void;
  /** A vault is dragged out of the rail to open as a lane, or the drag ended. */
  onDragVault?: (scopeId?: string) => void;
  onAdd: () => void;
  onSearch: () => void;
  /** The workspace's named groups of vaults, each opened or closed in the rail. */
  groups: VaultGroup[];
  onGroups: (groups: VaultGroup[]) => void;
  settings: ReactNode;
}) {
  useLanguage();
  const searchLabel = activeId
    ? t(`検索（${shortcut('K')}）`, `Search (${shortcut('K')})`)
    : t(`vault を検索（${shortcut('K')}）`, `Search vaults (${shortcut('K')})`);
  const byId = new Map(spaces.map((space) => [space.scopeId, space]));
  const [naming, setNaming] = useState<{ scopeId?: string; groupId?: string; name: string }>();
  // A vault's state, and what another of its conversations left for the person (ADR 069).
  const statesOf = (space: Space): RunState[] => {
    const owner = aiState(space.scopeId);
    return [owner?.state ?? 'idle', ...(owner?.also ? [owner.also.state] : [])];
  };
  // The vault on show stays in sight in a list that scrolls, however it was chosen.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('.rail-slot.active')?.scrollIntoView({ block: 'nearest' });
  }, [activeId, overview]);
  // A vault in the rail; its menu gathers it into a named group or takes it out.
  const slot = (space: Space, groupId?: string) => {
    const active = !overview && space.scopeId === activeId;
    // A vault in a lane beside the one on show keeps a fainter bar (ADR 089).
    const inLane = !overview && !active && !!laneIds?.includes(space.scopeId);
    const states = statesOf(space);
    const words = states.map((state) => runStateWords(state));
    return (
      <ContextMenu
        key={space.scopeId}
        label={t(`${space.name} のメニュー`, `${space.name} menu`)}
        menuContent={
          <>
            <DropdownMenuItem
              icon={<Icon name="folder" size={15} />}
              label={t('新しいグループ', 'New group')}
              onClick={() => setNaming({ scopeId: space.scopeId, name: '' })}
            />
            {groups
              .filter((group) => group.id !== groupId)
              .map((group) => (
                <DropdownMenuItem
                  key={group.id}
                  icon={<Icon name="arrow" size={15} />}
                  label={t(`「${group.name}」に入れる`, `Move to “${group.name}”`)}
                  onClick={() => onGroups(joinGroup(groups, space.scopeId, group.id))}
                />
              ))}
            {groupId && (
              <DropdownMenuItem
                icon={<Icon name="minus" size={15} />}
                label={t('グループから外す', 'Remove from group')}
                onClick={() => onGroups(leaveGroup(groups, space.scopeId))}
              />
            )}
          </>
        }
      >
        <div
          className={`rail-slot rail-brain-slot ${active ? 'active' : ''} ${inLane ? 'in-lane' : ''}`}
        >
          {(active || inLane) && <span className="rail-bar" aria-hidden="true" />}
          <button
            className="rail-brain"
            aria-label={t(
              `${space.name}・AI ${words.join('・')}`,
              `${space.name} · AI ${words.join(', ').toLowerCase()}`,
            )}
            aria-current={active ? 'true' : undefined}
            disabled={locked && !active}
            onClick={() => onSelect(space)}
            draggable={!locked && !overview && !!onDragVault}
            onDragStart={(event) => {
              event.dataTransfer.setData(vaultDragType, space.scopeId);
              event.dataTransfer.effectAllowed = 'copy';
              onDragVault?.(space.scopeId);
            }}
            onDragEnd={() => onDragVault?.()}
          >
            <Marks states={states}>
              <BrainTile space={space} size={32} ring={active ? 'active' : 'panel'} />
            </Marks>
          </button>
          <span className="rail-label" aria-hidden="true">
            <span className="rail-label-name">{space.name}</span>
            <StateLabels states={states} />
          </span>
        </div>
      </ContextMenu>
    );
  };
  return (
    <nav className="rail chrome" aria-label={t('vault', 'vaults')}>
      <div className="rail-slot rail-tool rail-home-slot">
        <button
          className="rail-home"
          aria-label={t('ワークスペースを選択', 'Choose a workspace')}
          disabled={homeDisabled}
          onClick={onHome}
        >
          <img src={appIcon} alt="" width="24" height="24" />
        </button>
        <span className="rail-label" aria-hidden="true">
          {t('ワークスペースを選択', 'Choose a workspace')}
        </span>
      </div>
      <div className={`rail-slot ${overview ? 'active' : ''}`}>
        {overview && <span className="rail-bar" aria-hidden="true" />}
        <button
          className="rail-button rail-overview"
          aria-label={t('irori mode', 'irori mode')}
          aria-current={overview ? 'page' : undefined}
          disabled={!spaces.length}
          onClick={onOverview}
        >
          <Icon name="hearth" size={18} />
        </button>
        <span className="rail-label" aria-hidden="true">
          {t('irori mode', 'irori mode')}
        </span>
      </div>
      <div className={`rail-slot ${routines ? 'active' : ''}`}>
        {routines && <span className="rail-bar" aria-hidden="true" />}
        <button
          className="rail-button rail-routines"
          aria-label={t('ルーティン', 'Routines')}
          aria-current={routines ? 'page' : undefined}
          onClick={onRoutines}
        >
          <Icon name="routine" size={18} />
        </button>
        <span className="rail-label" aria-hidden="true">
          {t('ルーティン', 'Routines')}
        </span>
      </div>
      <div className="rail-slot">
        <button
          className="rail-button rail-web"
          aria-label={t('Web ページ', 'Web pages')}
          aria-pressed={web}
          disabled={!spaces.length}
          onClick={onWeb}
        >
          <Icon name="web" size={18} />
        </button>
        <span className="rail-label" aria-hidden="true">
          {t('Web ページ', 'Web pages')}
        </span>
      </div>
      <span className="rail-rule" aria-hidden="true" />
      <div ref={list} className="rail-vaults">
        {railItems(
          spaces.map((space) => space.scopeId),
          groups,
        ).map((item) => {
          if (item.kind === 'vault') return slot(byId.get(item.scopeId)!);
          const members = item.group.scopeIds.map((scopeId) => byId.get(scopeId)!);
          // Closed, the folder is one mark for them all: what needs the person first.
          const state = mostPressing(members.flatMap(statesOf));
          const holdsActive =
            !overview && members.some((space) => space.scopeId === activeId) && !item.group.open;
          const toggle = (
            <ContextMenu
              label={t(`${item.group.name} のメニュー`, `${item.group.name} menu`)}
              menuContent={
                <>
                  <DropdownMenuItem
                    icon={<Icon name="penLine" size={15} />}
                    label={t('名前を変更', 'Rename')}
                    onClick={() => setNaming({ groupId: item.group.id, name: item.group.name })}
                  />
                  <DropdownMenuItem
                    icon={<Icon name="close" size={15} />}
                    label={t('グループを解除', 'Ungroup')}
                    onClick={() => onGroups(ungroup(groups, item.group.id))}
                  />
                </>
              }
            >
              <div className={`rail-slot rail-group-slot ${holdsActive ? 'active' : ''}`}>
                {holdsActive && <span className="rail-bar" aria-hidden="true" />}
                <button
                  className={`rail-group ${item.group.open ? 'open' : ''}`}
                  aria-label={item.group.name}
                  aria-expanded={item.group.open}
                  onClick={() => onGroups(toggleGroup(groups, item.group.id))}
                >
                  {item.group.open ? (
                    <Icon name="folderOpen" size={18} />
                  ) : (
                    <Marks states={[state]}>
                      <span className="rail-folder" aria-hidden="true">
                        {members.slice(0, 4).map((space) => (
                          <BrainTile key={space.scopeId} space={space} size={13} />
                        ))}
                      </span>
                    </Marks>
                  )}
                </button>
                <span className="rail-label" aria-hidden="true">
                  {item.group.name}
                  {!item.group.open && state !== 'idle' && <StateLabels states={[state]} />}
                </span>
              </div>
            </ContextMenu>
          );
          return item.group.open ? (
            <div
              key={item.group.id}
              className="rail-group-open"
              role="group"
              aria-label={item.group.name}
            >
              {toggle}
              {members.map((space) => slot(space, item.group.id))}
            </div>
          ) : (
            <Fragment key={item.group.id}>{toggle}</Fragment>
          );
        })}
      </div>
      <div className="rail-slot rail-tool rail-add-slot">
        <button
          className="rail-add"
          aria-label={t('vault を追加', 'Add a vault')}
          disabled={addDisabled}
          onClick={onAdd}
        >
          <Icon name="plus" size={17} />
        </button>
        <span className="rail-label" aria-hidden="true">
          {t('vault を追加', 'Add a vault')}
        </span>
      </div>
      <span className="rail-spacer" />
      <div className="rail-slot rail-tool">
        <button
          className="rail-button"
          aria-label={searchLabel}
          disabled={searchDisabled}
          onClick={onSearch}
        >
          <Icon name="search" size={18} />
        </button>
        <span className="rail-label" aria-hidden="true">
          {searchLabel}
        </span>
      </div>
      {/* The settings button keeps the slot's one hint, as the rail's other buttons do. */}
      <div className="rail-slot rail-tool">
        {settings}
        <span className="rail-label" aria-hidden="true">
          {t(`設定（${shortcut(',')}）`, `Settings (${shortcut(',')})`)}
        </span>
      </div>
      {naming && (
        <Dialog
          label={
            naming.groupId
              ? t('グループ名を変更', 'Rename group')
              : t('新しいグループ', 'New group')
          }
          onClose={() => setNaming(undefined)}
        >
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault();
              const name = naming.name.trim();
              if (!name) return;
              onGroups(
                naming.groupId
                  ? renameGroup(groups, naming.groupId, name)
                  : startGroup(groups, naming.scopeId!, name, crypto.randomUUID()),
              );
              setNaming(undefined);
            }}
          >
            <h2>
              {naming.groupId
                ? t('グループ名を変更', 'Rename group')
                : t('新しいグループ', 'New group')}
            </h2>
            <input
              aria-label={t('グループ名', 'Group name')}
              placeholder={t('グループ名', 'Group name')}
              value={naming.name}
              maxLength={120}
              required
              autoFocus
              onChange={(event) => setNaming({ ...naming, name: event.target.value })}
            />
            <div className="actions">
              <Button
                variant="ghost"
                size="md"
                label={t('キャンセル', 'Cancel')}
                onClick={() => setNaming(undefined)}
              />
              <Button
                type="submit"
                variant="primary"
                size="md"
                label={naming.groupId ? t('変更', 'Rename') : t('作成', 'Create')}
              />
            </div>
          </form>
        </Dialog>
      )}
    </nav>
  );
});
