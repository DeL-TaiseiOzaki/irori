import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import { t } from '../domain/i18n';
import type { ScopeRevisions } from '../domain/revisions';
import {
  daysLeft,
  endsSoon,
  resultOf,
  type PlacedTask,
  type ResultPlace,
  type SandboxFile,
  type TaskPlace,
} from '../domain/task';
import type { Space } from '../domain/types';
import { BrainTile } from './BrainTile';
import { Dialog } from './Dialog';
import { EntryMenu, revealLabel } from './EntryActions';
import { ErrorMessage } from './ErrorMessage';
import { Icon } from './Icon';
import { CloseTaskDialog, TakeOutDialog } from './SandboxDialogs';
import { Button, IconButton } from './controls';
import { shortWhen } from './display';
import { fileIcon } from './PageMark';
import { placeWords } from './result-place';
import { carry, sandboxDrag } from './sandbox-drag';
import { useAction } from './useAction';
import { useLanguage } from './useLanguage';
import { useRowKeys } from './useRowKeys';
import { useSandboxes, type HeldSandbox } from './useSandboxes';
import './brain-panel.css';
import './sandbox.css';

const host = window.irori;
/** A Sandbox with no more than this opens its folders by itself. */
const openedAtFirst = 40;
const baseName = (file: string) => file.slice(file.lastIndexOf('/') + 1);
const inEnglish = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The file on show beside the Sandbox: one of a vault by its path, or a task's own. */
export interface OpenedFile {
  scopeId: string;
  path?: string;
  task?: string;
  file?: string;
}
/** What the window does to take a file out: the pages that show it follow it. */
export type TakeOut = (held: PlacedTask, file: string, to: ResultPlace) => Promise<ResultPlace>;
interface RowActions {
  vaults: Space[];
  /** The vault on show, whose name a destination need not say. */
  here?: string;
  opened?: OpenedFile;
  busy: boolean;
  onOpen: (held: PlacedTask, file: string) => void;
  /** Opens a result where it is now. */
  onOpenResult: (place: ResultPlace) => void;
  onTake: (held: HeldSandbox, file: string, to?: ResultPlace) => void;
  onError: (error: unknown) => void;
}

/** A Sandbox's files, each with where its agent said it will go, and what was taken out. */
function SandboxFiles({ held, ...actions }: { held: HeldSandbox } & RowActions) {
  const { vaults, here, opened, busy, onOpen, onOpenResult, onTake, onError } = actions;
  const list = useRef<HTMLDivElement>(null);
  const keys = useRowKeys(list);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<SandboxFile>();
  const isOpen = ({ path }: SandboxFile) => toggled[path] ?? held.files.length <= openedAtFirst;
  const taken = (held.task.results ?? []).filter((result) => result.taken);
  // What irori can show of it: the Sandbox as the vault has it, on this computer.
  const space = held.task.path ? vaults.find((item) => item.scopeId === held.scopeId) : undefined;
  const destination = ({ path }: SandboxFile) => {
    const result = resultOf(held.task, path);
    return result?.taken ? undefined : result?.to;
  };
  const items = (file: SandboxFile) => {
    const to = destination(file);
    return (
      <>
        {!file.directory && (
          <DropdownMenuItem
            icon={<Icon name="eye" size={14} />}
            label={t('開く', 'Open')}
            onClick={() => onOpen(held, file.path)}
          />
        )}
        {to && (
          <DropdownMenuItem
            icon={<Icon name="takeOut" size={14} />}
            label={t('取り出す', 'Take out')}
            isDisabled={busy}
            onClick={() => onTake(held, file.path, to)}
          />
        )}
        <DropdownMenuItem
          icon={<Icon name={to ? 'move' : 'takeOut'} size={14} />}
          label={to ? t('別の場所へ取り出す…', 'Take out elsewhere…') : t('取り出す…', 'Take out…')}
          isDisabled={busy}
          onClick={() => onTake(held, file.path)}
        />
        {space && !space.host && (
          <>
            <DropdownMenuDivider />
            <DropdownMenuItem
              icon={<Icon name="folderOpen" size={14} />}
              label={revealLabel()}
              onClick={() =>
                void host.revealEntry(held.scopeId, `${held.task.path}/${file.path}`).catch(onError)
              }
            />
          </>
        )}
      </>
    );
  };
  const depthOf = (path: string) => path.split('/').length - 1;
  // A file under a folder that is folded is not a row.
  const folded: string[] = [];
  const rows = held.files.filter((file) => {
    if (folded.some((folder) => file.path.startsWith(`${folder}/`))) return false;
    if (file.directory && !isOpen(file)) folded.push(file.path);
    return true;
  });
  return (
    <ContextMenu
      triggerAs="div"
      label={t('ファイルの操作', 'File actions')}
      menuContent={menu ? items(menu) : null}
      onOpenChange={(open) => {
        if (!open) setMenu(undefined);
      }}
      onContextMenuCapture={(event) => {
        const row = (event.target as HTMLElement).closest<HTMLElement>('[data-entry]');
        const file = row && held.files.find((item) => item.path === row.dataset.entry);
        if (file) setMenu(file);
        else event.stopPropagation();
      }}
    >
      <div ref={list} className="tree sandbox-files" {...keys.handlers}>
        {rows.map((file) => {
          const to = destination(file);
          const words = to && placeWords(to, vaults, here);
          const open = file.directory && isOpen(file);
          const isSelected =
            opened?.scopeId === held.scopeId &&
            (opened.path !== undefined
              ? held.task.path !== undefined && opened.path === `${held.task.path}/${file.path}`
              : opened.task === held.task.id && opened.file === file.path);
          return (
            <div key={file.path} className="tree-item">
              <button
                type="button"
                className={`tree-row${isSelected ? ' selected' : ''}`}
                style={{ '--depth': Math.min(depthOf(file.path), 12) } as CSSProperties}
                data-entry={file.path}
                aria-current={isSelected ? 'page' : undefined}
                aria-expanded={file.directory ? open : undefined}
                draggable
                onDragStart={(event) => {
                  carry({ held, file: file.path });
                  event.dataTransfer.setData(sandboxDrag, file.path);
                  event.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => carry(undefined)}
                onClick={() =>
                  file.directory
                    ? setToggled((now) => ({ ...now, [file.path]: !open }))
                    : onOpen(held, file.path)
                }
              >
                <Icon
                  name={file.directory ? (open ? 'folderOpen' : 'folder') : fileIcon(file.path)}
                  size={15}
                  className="tree-icon"
                />
                <span className="filename" title={file.path}>
                  {baseName(file.path)}
                </span>
                {words && (
                  <span className="sandbox-place" title={t(`${words.full} へ`, `To ${words.full}`)}>
                    <Icon name={words.icon} size={12} />
                    <bdi dir="ltr">{words.short}</bdi>
                  </span>
                )}
              </button>
              <button
                type="button"
                className="tree-action"
                disabled={busy}
                aria-label={t(
                  `${baseName(file.path)} を取り出す`,
                  `Take out ${baseName(file.path)}`,
                )}
                title={
                  words
                    ? t(`${words.full} へ取り出す`, `Take out to ${words.full}`)
                    : t('取り出す', 'Take out')
                }
                onClick={() => onTake(held, file.path, to)}
              >
                <Icon name="takeOut" size={13} />
              </button>
              <EntryMenu entry={{ name: baseName(file.path) }}>{items(file)}</EntryMenu>
            </div>
          );
        })}
        {held.more && (
          <small className="tree-empty">
            {t('ほかにもファイルがあります。', 'There are more files.')}
          </small>
        )}
        {taken.map(({ file, taken }) => {
          const words = placeWords(taken!, vaults, here);
          const name = baseName(file ?? taken!.path);
          return (
            <div key={`${taken!.at}:${taken!.path}`} className="tree-item">
              <button type="button" className="tree-row muted" onClick={() => onOpenResult(taken!)}>
                <Icon name={fileIcon(name)} size={15} className="tree-icon" />
                <span className="filename" title={file ?? name}>
                  {name}
                </span>
                <span
                  className="sandbox-place"
                  title={t(`${words.full} に取り出しました`, `Taken out to ${words.full}`)}
                >
                  <Icon name="check" size={12} />
                  <bdi dir="ltr">{words.short}</bdi>
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </ContextMenu>
  );
}

/** The task's name in the frame's head, or the field the person renames it in. */
function TaskName({
  name,
  renaming,
  onRename,
  onLeave,
}: {
  name: string;
  renaming: boolean;
  onRename: (name: string) => void;
  onLeave: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // The menu that asked for it gives the focus back first.
    if (renaming) requestAnimationFrame(() => field.current?.select());
  }, [renaming]);
  if (!renaming)
    return (
      <span className="sandbox-task" title={name}>
        {name}
      </span>
    );
  const leave = (save: boolean) => {
    const next = field.current?.value.trim();
    if (save && next && next !== name) onRename(next);
    onLeave();
  };
  return (
    <input
      ref={field}
      className="sandbox-rename"
      aria-label={t('タスクの名前', 'Task name')}
      defaultValue={name}
      maxLength={200}
      onBlur={() => {
        if (document.activeElement !== field.current) leave(true);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') leave(true);
        else if (event.key === 'Escape') {
          event.stopPropagation();
          leave(false);
        }
      }}
    />
  );
}

/**
 * The Sandbox of the session on show (ADR 113 decision 10): its task's files with the
 * destinations the agent named, the days it is kept, and what the person does with it —
 * take a file out, extend, close the task, read its log or delete it now. The Sandboxes of
 * the tasks the session handed to vaults' agents follow as parts of it (ADR 112).
 */
export const SandboxFrame = memo(function SandboxFrame({
  conversationId,
  joined,
  places,
  vaults,
  here,
  opened,
  revisions,
  unseen,
  onOpen,
  onOpenResult,
  onLog,
  onTakeOut,
  onDeleted,
  onSay,
  onError,
}: {
  conversationId?: string;
  /** The task it was opened in beside another, until its first instruction makes it one of it. */
  joined?: string;
  /** Where the session's tasks are, the place its own Sandbox would be in first. */
  places: TaskPlace[];
  /** The vaults a result may go to, the one on show first. */
  vaults: Space[];
  here?: string;
  opened?: OpenedFile;
  revisions: ScopeRevisions;
  /** Another screen is over it. */
  unseen: boolean;
  onOpen: RowActions['onOpen'];
  onOpenResult: RowActions['onOpenResult'];
  onLog: (held: PlacedTask) => void;
  /** Moves a file out of its Sandbox, and says where it went. */
  onTakeOut: TakeOut;
  /** A Sandbox is gone, with every file in it. */
  onDeleted: (held: PlacedTask) => Promise<void>;
  onSay: (said: string) => void;
  onError: (error: unknown) => void;
}) {
  useLanguage();
  const far = places.some(({ scopeId }) => vaults.some((v) => v.scopeId === scopeId && v.host));
  const [again, setAgain] = useState(0);
  const read = useSandboxes(conversationId, places, revisions, far, again, joined, unseen);
  const { busy, run } = useAction({ onError, after: () => setAgain((value) => value + 1) });
  const [renaming, setRenaming] = useState(false);
  const [taking, setTaking] = useState<{ held: HeldSandbox; file: string }>();
  const [closing, setClosing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const own = read.data?.own;
  const parts = read.data?.parts ?? [];
  const task = own?.task;
  useEffect(() => {
    setRenaming(false);
    setTaking(undefined);
    setClosing(false);
    setDeleting(false);
  }, [task?.id]);
  const soon = !!task && endsSoon(task);
  const left = task?.deletesAt ? daysLeft(task.deletesAt) : undefined;
  const leftWords =
    left === undefined ? '' : left ? t(`${left} 日`, inEnglish(left, 'day')) : t('今日', 'Today');
  const take = (held: HeldSandbox, file: string, to: ResultPlace) =>
    run(async () => void (await onTakeOut(held, file, to)));
  const extend = () =>
    run(async () => {
      await host.extendTask(own!.scopeId, own!.task.id, own!.workspaceId);
      onSay(t('Sandbox の期限を延ばしました', 'The Sandbox is kept longer'));
    });
  const rows: RowActions = {
    vaults,
    here,
    opened,
    busy,
    onOpen,
    onOpenResult,
    onTake: (held, file, to) => {
      if (to) void take(held, file, to);
      else setTaking({ held, file });
    },
    onError,
  };
  const empty =
    !read.loading &&
    !read.error &&
    !parts.length &&
    !own?.files.length &&
    !task?.results?.some((result) => result.taken);
  return (
    <section className="sandbox-frame chrome" aria-label="Sandbox">
      <header className="sandbox-bar">
        <Icon name="sandbox" size={15} className="sandbox-icon" />
        <strong>Sandbox</strong>
        {task?.closedAt && (
          <span
            className="sandbox-closed"
            role="img"
            aria-label={t('閉じたタスク', 'Closed task')}
            title={t(
              `${shortWhen(task.closedAt)} に閉じました`,
              `Closed ${shortWhen(task.closedAt)}`,
            )}
          >
            <Icon name="checkCircle" size={13} />
          </span>
        )}
        {task ? (
          <TaskName
            name={task.title}
            renaming={renaming}
            onLeave={() => setRenaming(false)}
            onRename={(name) =>
              void run(() => host.renameTask(own.scopeId, task.id, name, own.workspaceId))
            }
          />
        ) : (
          <span className="sandbox-task" />
        )}
        {task?.deletesAt && (
          <span
            className={`sandbox-days${soon ? ' soon' : ''}`}
            title={t(
              `${shortWhen(task.deletesAt)} に消えます`,
              `Deleted ${shortWhen(task.deletesAt)}`,
            )}
          >
            <Icon name="clock" size={12} />
            {leftWords}
          </span>
        )}
        {own && task && (
          <DropdownMenu
            placement="below"
            alignment="end"
            renderTrigger={(trigger) => (
              <IconButton
                {...trigger}
                label={t('Sandbox の操作', 'Sandbox actions')}
                icon={<Icon name="more" size={15} />}
              />
            )}
          >
            <DropdownMenuItem
              icon={<Icon name="clock" size={14} />}
              label={t('延長', 'Extend')}
              isDisabled={busy || !task.deletesAt}
              onClick={() => void extend()}
            />
            <DropdownMenuItem
              icon={<Icon name="penLine" size={14} />}
              label={t('名前を変更', 'Rename')}
              onClick={() => setRenaming(true)}
            />
            <DropdownMenuItem
              icon={<Icon name="history" size={14} />}
              label={t('ログ', 'Log')}
              onClick={() => onLog(own)}
            />
            <DropdownMenuDivider />
            <DropdownMenuItem
              icon={<Icon name="trash" size={14} />}
              label={t('今すぐ消す', 'Delete now')}
              variant="destructive"
              isDisabled={busy || !task.deletesAt}
              onClick={() => setDeleting(true)}
            />
          </DropdownMenu>
        )}
      </header>
      {soon && (
        <div className="sandbox-soon" role="status">
          <span>
            {left
              ? t(`あと ${left} 日で消えます`, `Deleted in ${inEnglish(left, 'day')}`)
              : t('今日消えます', 'Deleted today')}
          </span>
          <Button label={t('延長', 'Extend')} disabled={busy} onClick={() => void extend()} />
        </div>
      )}
      <div className="sandbox-body">
        {read.error && <ErrorMessage text={read.error} />}
        {empty && (
          <p className="tree-empty">{t('フォルダやファイルはありません', 'No folder or files')}</p>
        )}
        {own && <SandboxFiles key={own.task.id} held={own} {...rows} />}
        {parts.map((part) => {
          const space = vaults.find((item) => item.scopeId === part.scopeId);
          return (
            <section key={`${part.scopeId}:${part.task.id}`} className="sandbox-part">
              <h3 title={part.task.title}>
                {space && <BrainTile space={space} size={16} lamps={false} />}
                <span>{space?.name ?? part.task.title}</span>
              </h3>
              <SandboxFiles held={part} {...rows} />
            </section>
          );
        })}
      </div>
      {own && task && !task.closedAt && (
        <footer className="sandbox-foot">
          <Button
            label={t('タスクを閉じる', 'Close the task')}
            disabled={busy}
            onClick={() => setClosing(true)}
          />
        </footer>
      )}
      {taking && (
        <TakeOutDialog
          file={taking.file}
          directory={taking.held.files.some((item) => item.directory && item.path === taking.file)}
          vaults={vaults}
          named={resultOf(taking.held.task, taking.file)?.to}
          onClose={() => setTaking(undefined)}
          onTake={async (to) => {
            await onTakeOut(taking.held, taking.file, to);
            setTaking(undefined);
          }}
        />
      )}
      {closing && own && (
        <CloseTaskDialog
          own={own}
          parts={parts}
          vaults={vaults}
          here={here}
          onTakeOut={onTakeOut}
          onClosed={() => onSay(t('タスクを閉じました', 'The task is closed'))}
          onClose={() => setClosing(false)}
        />
      )}
      {deleting && own && task && (
        <Dialog
          label={t('Sandbox を今すぐ消す', 'Delete the Sandbox now')}
          busy={busy}
          onClose={() => setDeleting(false)}
        >
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => host.deleteSandbox(own.scopeId, task.id, own.workspaceId)).then(
                (done) => {
                  setDeleting(false);
                  if (done) void onDeleted(own).catch(onError);
                },
              );
            }}
          >
            <h2>{t('Sandbox を今すぐ消す', 'Delete the Sandbox now')}</h2>
            <p>
              {t(
                `「${task.title}」の ${own.files.filter((file) => !file.directory).length} 個のファイルは元に戻せません。`,
                `${inEnglish(own.files.filter((file) => !file.directory).length, 'file')} of “${task.title}” cannot be brought back.`,
              )}
            </p>
            <div className="actions">
              <Button
                variant="ghost"
                size="md"
                label={t('キャンセル', 'Cancel')}
                disabled={busy}
                onClick={() => setDeleting(false)}
              />
              <Button
                type="submit"
                variant="destructive"
                size="md"
                label={t('消す', 'Delete')}
                disabled={busy}
              />
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
});
