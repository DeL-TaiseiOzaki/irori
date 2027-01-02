import { useState, type ReactElement, type ReactNode, type SyntheticEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu';
import type { Entry, EntryMove, Layer } from '../domain/types';
import { entryNameError } from '../domain/connections';
import type { LinkUpdate } from '../domain/note-links';
import { Dialog } from './Dialog';
import { Icon, type IconName } from './Icon';
import { t } from '../domain/i18n';
import { parentPath } from '../domain/paths';
import { inContentsFolder } from '../domain/scopes';
import { useAction } from './useAction';
import { Button } from './controls';
import { useHiddenFiles } from './useHiddenFiles';
import { shortcut } from './shortcuts';
import type { Brought } from './dropped';
import type { CarriedFile } from './sandbox-drag';

const host = window.irori;
export const entryActions = ['rename', 'move', 'delete'] as const;
export type EntryAction = (typeof entryActions)[number];
/** What the explorer adds to a folder; a note goes through the note dialog. */
export type CreateKind = 'note' | 'file' | 'folder';
/** What an action did, so the application can follow with its open document and references. */
export type EntryChange =
  | {
      scopeId: string;
      action: 'rename' | 'move';
      from: string;
      to: string;
      notice?: string;
      /** The vault it moved into, when another (ADR 038). */
      toScopeId?: string;
    }
  | { scopeId: string; action: 'delete'; from: string };
/** The vault an entry belongs to, as the dialogs need it. */
export interface EntrySpace {
  scopeId: string;
  contents: string[];
  /** The SSH host the vault is on (ADR 061), whose trash takes what is deleted there. */
  host?: { name: string };
}

// Labels are read at render time so they follow the interface language.
export function actionLabel(action: EntryAction) {
  return {
    rename: t('名前を変更', 'Rename'),
    move: t('移動', 'Move'),
    delete: t('削除', 'Delete'),
  }[action];
}
function createLabel(kind: CreateKind) {
  return {
    note: t('新しいノート', 'New note'),
    file: t('新しいファイル', 'New file'),
    folder: t('新しいフォルダ', 'New folder'),
  }[kind];
}
const createIcons: Record<CreateKind, IconName> = {
  note: 'file',
  file: 'filePlus',
  folder: 'folderPlus',
};
const creationKinds = ['file', 'note', 'folder'] as const;

/** One creation menu on a layer's heading and on the vault's home. Notes may
 * have their own declared destination. Plain files keep their exact name. */
export function CreateMenu({
  explorer,
  directory,
  label,
  home,
  onNewNote,
}: {
  explorer?: Explorer;
  directory: string;
  label: string;
  home?: 'primary' | 'secondary';
  onNewNote?: () => void;
}) {
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      renderTrigger={(trigger) =>
        home ? (
          <Button
            {...trigger}
            className={home === 'primary' ? 'home-button' : undefined}
            variant={home}
            size="md"
            label={label}
            icon={<Icon name="plus" size={15} />}
            endIcon={<Icon name="chevronDown" size={13} />}
            disabled={!explorer}
          />
        ) : (
          <button
            {...trigger}
            type="button"
            className="section-action"
            aria-label={label}
            title={label}
            disabled={!explorer}
          >
            <Icon name="plus" size={14} />
          </button>
        )
      }
    >
      {creationKinds.map((kind) => (
        <DropdownMenuItem
          key={kind}
          icon={<Icon name={createIcons[kind]} size={14} />}
          label={createLabel(kind)}
          endContent={
            kind === 'file' && home ? <span aria-hidden>{shortcut('N')}</span> : undefined
          }
          onClick={() => {
            if (kind === 'note' && onNewNote) onNewNote();
            else explorer?.create(directory, kind);
          }}
        />
      ))}
    </DropdownMenu>
  );
}

/** The system file manager by its name on this platform. */
export function fileManagerName() {
  const platform = navigator.platform || navigator.userAgent;
  return /Mac/i.test(platform)
    ? 'Finder'
    : /Win/i.test(platform)
      ? t('エクスプローラー', 'Explorer')
      : t('ファイルマネージャー', 'file manager');
}
export function revealLabel() {
  const manager = fileManagerName();
  return t(manager === 'Finder' ? 'Finder で表示' : `${manager}で表示`, `Show in ${manager}`);
}

/** What links a move rewrote, for the status line. */
export function linkNotice(update: LinkUpdate) {
  const selfJa = update.self ? `このノート内 ${update.self} 件` : '';
  const selfEn = update.self ? `${update.self} in this note` : '';
  const notesJa = update.notes ? `参照元 ${update.notes} 件のノートの ${update.links} 件` : '';
  const notesEn = update.notes ? `${update.links} across ${update.notes} referring notes` : '';
  const doneJa = [selfJa, notesJa].filter(Boolean).join('と');
  const doneEn = [selfEn, notesEn].filter(Boolean).join(' and ');
  return [
    doneJa
      ? t(`${doneJa}のリンクを更新しました。`, `Updated ${doneEn} links.`)
      : t('更新が必要なリンクはありませんでした。', 'No links needed updating.'),
    update.skipped.length
      ? t(
          `更新できなかったノート: ${update.skipped.join('、')}。`,
          ` Notes that could not be updated: ${update.skipped.join(', ')}.`,
        )
      : '',
    update.incomplete ? t(' 一部確認できていません。', ' Some notes could not be checked.') : '',
  ].join('');
}

/** What the explorer does, handed down to its rows by the application. */
export interface Explorer {
  create(directory: string, kind: CreateKind): void;
  /** The layer heading starts a note at the vault's declared destination. */
  newNote?(): void;
  /**
   * Copies files and folders from elsewhere into `directory`, as they are read;
   * without them, the person picks files.
   */
  bringIn(directory: string, items?: Promise<Brought[]>): void;
  act(entry: Entry, action: EntryAction): void;
  /** Renames an entry in its folder, as its row is edited in place; throws when it cannot. */
  rename?(entry: Entry, name: string): Promise<void>;
  /** What may be done to an entry here; all of `entryActions` when absent. */
  actions?: readonly EntryAction[];
  /** Moves an entry into `directory`, keeping its name: a drag and drop. */
  moveInto(entry: Entry, directory: string): void;
  /** Moves an entry of another vault's knowledge into `directory`: a drop across vaults. */
  moveFrom?(scopeId: string, entry: Entry, directory: string): void;
  reveal(path: string): void;
  /** Puts an entry's path on the system's clipboard, in full or from the vault, saying so. */
  copyPath?(path: string, absolute: boolean): void;
  /** Copies an entry into a folder of this computer the person picks. */
  download?(path: string): void;
  /** Shows why an action failed, in the window's error line. */
  report?(reason: unknown): void;
  /** Puts an entry on irori's clipboard, to be copied on paste or moved when `cut`. */
  clip?(entry: Entry, cut: boolean): void;
  /**
   * Pastes into `directory`: the files the system's clipboard holds (`from`), when
   * they were put there after irori's own, or else what irori's clipboard holds.
   */
  paste?(directory: string, from?: DataTransfer): void;
  /** Takes the file a drag carries out of a Sandbox into `directory` (ADR 112 decision 6). */
  takeOut?(carried: CarriedFile, directory: string): void;
  /** What irori's clipboard holds, for the menu's paste and the look of a cut row. */
  clipped?: { scopeId: string; path: string; cut: boolean };
}

/**
 * A file manager's menu for a row or a folder's empty space, in the order
 * Finder and Explorer keep: open, what goes into the folder (`folder`), what
 * changes the entry (`entry`), its path, and the file manager. Without an
 * explorer — a read-only layer, or one that waits — only the path and the file
 * manager remain beside opening.
 */
export function ExplorerItems({
  explorer,
  scopeId,
  folder,
  pasteFolder,
  entry,
  copied,
  cut = false,
  path,
  reveal = true,
  download = false,
  onOpen,
  onError,
}: {
  explorer?: Explorer;
  scopeId: string;
  /** The folder new entries go into, when they may. */
  folder?: string;
  /** Paste into this folder, including when the row is one of its files. */
  pasteFolder?: string;
  /** The entry that may be renamed, moved and deleted. */
  entry?: Entry;
  /** The entry that may be copied, and cut when `cut`. */
  copied?: Entry;
  cut?: boolean;
  path: string;
  /** Whether the file manager can show it: not for a vault on an SSH host. */
  reveal?: boolean;
  /** Whether it is offered as a copy into a folder of this computer, as a host's entries are. */
  download?: boolean;
  /** Opens the row's file. */
  onOpen?: () => void;
  /** Shows why copying a path, showing it or downloading it failed; the explorer's otherwise. */
  onError?: (reason: unknown) => void;
}) {
  const failed = onError ?? explorer?.report ?? (() => {});
  const item = (key: string, icon: IconName, label: ReactNode, run: () => void) => (
    <DropdownMenuItem
      key={key}
      icon={<Icon name={icon} size={14} />}
      label={label}
      variant={key === 'delete' ? 'destructive' : 'default'}
      onClick={run}
    />
  );
  const copy = (absolute: boolean) =>
    explorer?.copyPath
      ? explorer.copyPath(path, absolute)
      : void host.copyEntryPath(scopeId, path, absolute).catch(failed);
  const groups = [
    onOpen && [item('open', 'file', t('開く', 'Open'), onOpen)],
    explorer &&
      folder !== undefined && [
        ...creationKinds.map((kind) =>
          item(kind, createIcons[kind], createLabel(kind), () => explorer.create(folder, kind)),
        ),
        item('bring', 'upload', t('ファイルを追加…', 'Add files…'), () => explorer.bringIn(folder)),
      ],
    explorer &&
      entry &&
      (explorer.actions ?? entryActions).map((action) =>
        item(
          action,
          action === 'delete' ? 'trash' : action === 'move' ? 'move' : 'penLine',
          actionLabel(action),
          () => explorer.act(entry, action),
        ),
      ),
    explorer?.clip && [
      ...(copied && cut
        ? [item('cut', 'cut', t('切り取り', 'Cut'), () => explorer.clip!(copied, true))]
        : []),
      ...(copied
        ? [item('copy', 'copy', t('コピー', 'Copy'), () => explorer.clip!(copied, false))]
        : []),
      ...(pasteFolder !== undefined && explorer.clipped && explorer.paste
        ? [item('paste', 'paste', t('貼り付け', 'Paste'), () => explorer.paste!(pasteFolder))]
        : []),
    ],
    [
      item('copy-path', 'link', t('パスをコピー', 'Copy path'), () => copy(true)),
      item('copy-relative', 'link', t('相対パスをコピー', 'Copy relative path'), () => copy(false)),
    ],
    reveal && [
      item('reveal', 'folderOpen', revealLabel(), () =>
        explorer ? explorer.reveal(path) : void host.revealEntry(scopeId, path).catch(failed),
      ),
    ],
    download && [
      item('download', 'download', t('ダウンロード…', 'Download…'), () =>
        explorer?.download
          ? explorer.download(path)
          : void host.downloadEntry(scopeId, path).catch(failed),
      ),
    ],
  ].filter((group): group is ReactElement[] => !!group && group.length > 0);
  return groups.flatMap((group, index) => [
    ...(index ? [<DropdownMenuDivider key={`separator-${index}`} />] : []),
    ...group,
  ]);
}

/**
 * The row menu of a file or folder: the same items as its right click. A closed
 * menu still renders its items, and an explorer has a menu on every row, so the
 * items come only once the row's button is reached: pointed at or focused, or at
 * the latest as it is pressed, before the menu opens.
 */
export function EntryMenu({
  entry,
  children,
}: {
  entry: Pick<Entry, 'name'>;
  children: ReactNode;
}) {
  const label = t(`${entry.name} の操作`, `Actions for ${entry.name}`);
  const [reached, setReached] = useState(false);
  const reach = () => {
    if (!reached) setReached(true);
  };
  // What opens the menu runs after its items are in place.
  const before =
    <E extends SyntheticEvent>(open: (event: E) => void) =>
    (event: E) => {
      if (!reached) flushSync(() => setReached(true));
      open(event);
    };
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      // Every action in sight, as in the row's context menu: only the window bounds the menu.
      menuMaxHeight={screen.availHeight}
      renderTrigger={(trigger) => (
        <button
          type="button"
          {...trigger}
          onPointerEnter={reach}
          onFocus={(event) => {
            reach();
            trigger.onFocus(event);
          }}
          onPointerDown={before(trigger.onPointerDown)}
          onKeyDown={before(trigger.onKeyDown)}
          onClick={before(trigger.onClick)}
          onContextMenu={before(trigger.onContextMenu)}
          className="tree-action"
          aria-label={label}
          title={label}
        >
          <Icon name="more" size={12} />
        </button>
      )}
    >
      {reached ? children : null}
    </DropdownMenu>
  );
}

/** The connected folder an entry lies in: its contents root and the connection's name. */
function connectionOf(contents: string[], entryPath: string) {
  const root = [...contents]
    .sort((a, b) => b.length - a.length)
    .find((item) => entryPath.startsWith(`${item}/`));
  if (!root) return entryPath;
  const rest = entryPath.slice(root.length + 1);
  const slash = rest.indexOf('/');
  return slash < 0 ? entryPath : `${root}/${rest.slice(0, slash)}`;
}

export function destinationProblem(directory: string, connection?: string) {
  if (directory.includes('\\'))
    return t('フォルダの区切りには / を使ってください。', 'Use / to separate folders.');
  if (
    connection !== undefined &&
    directory !== connection &&
    !directory.startsWith(`${connection}/`)
  )
    return t(
      `${connection} の中のフォルダを指定してください。`,
      `Choose a folder inside ${connection}.`,
    );
  return '';
}

/** Names a new empty file or folder; the host checks the name again. */
export function NewEntryDialog({
  scopeId,
  directory,
  kind,
  onDone,
  onClose,
}: {
  scopeId: string;
  directory: string;
  kind: 'file' | 'folder';
  onDone: (entry: Entry) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const { busy, error, setError, run } = useAction();
  const title = createLabel(kind);
  const [destination, setDestination] = useState(directory);
  const hiddenFiles = useHiddenFiles();
  const typed = name.trim();
  const problem = name ? entryNameError(typed) : undefined;
  return (
    <Dialog label={title} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !typed || problem) return;
          void run(async () => {
            onDone(await host.createEntry(scopeId, destination, { kind, name: typed }));
            onClose();
          });
        }}
      >
        <h2>{title}</h2>
        <input
          aria-label={
            kind === 'file' ? t('ファイル名', 'File name') : t('フォルダ名', 'Folder name')
          }
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
          placeholder={
            kind === 'file' ? t('例: data.csv', 'e.g. data.csv') : t('フォルダ名', 'Folder name')
          }
          disabled={busy}
          autoFocus
          required
        />
        {kind === 'file' ? (
          <label>
            {t('保存先フォルダー', 'Destination folder')}
            <input
              value={destination}
              onChange={(event) => {
                setDestination(event.target.value);
                setError('');
              }}
              placeholder={t('vault のルート', 'Vault root')}
              maxLength={4096}
              disabled={busy}
            />
          </label>
        ) : (
          <p className="mount-preview">
            {t('保存先', 'Destination')}: {directory ? `${directory}/` : './'}
          </p>
        )}
        {kind === 'file' && !hiddenFiles && typed.startsWith('.') && !problem && (
          <p className="mount-preview">
            {t(
              '作成後にツリーで見るには、設定の「ファイル一覧」で「隠しファイルを表示」をオンにしてください。',
              'To see this file in the tree after creation, turn on Show hidden files in Settings → File lists.',
            )}
          </p>
        )}
        {(problem || error) && (
          <p className="entry-error" role="alert">
            {problem || error}
          </p>
        )}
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
            label={t('作成', 'Create')}
            disabled={busy || !typed || !!problem}
          />
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Renames, moves or deletes one file or folder of the vault's knowledge or of an
 * editable connected folder. The host checks everything again; the checks here
 * only answer before a round trip.
 */
export function EntryDialog({
  space,
  entry,
  action,
  beforeChange,
  onBusyChange,
  onDone,
  onClose,
}: {
  space: EntrySpace;
  entry: Entry;
  action: EntryAction;
  /** Saves the open document first; false when it could not be saved. */
  beforeChange: () => Promise<boolean>;
  onBusyChange: (busy: boolean) => void;
  onDone: (change: EntryChange) => Promise<void> | void;
  onClose: () => void;
}) {
  const [name, setName] = useState(entry.name);
  const [directory, setDirectory] = useState(parentPath(entry.path));
  const { busy, error, setError, run } = useAction();
  const layer: Layer = entry.layer;
  // One of the vault's own files in Contents moves anywhere among them (ADR 071); the host checks.
  const connection = inContentsFolder(space, entry.path)
    ? connectionOf(space.contents, entry.path)
    : undefined;
  const title = actionLabel(action);
  const typed = name.trim();
  const destination = directory.trim().replace(/^\/+|\/+$/g, '');
  const unchanged =
    (action === 'rename' && typed === entry.name) ||
    (action === 'move' && destination === parentPath(entry.path));
  const problem =
    action === 'rename' && !unchanged
      ? entryNameError(typed)
      : action === 'move'
        ? destinationProblem(destination, layer === 'contents' ? connection : undefined)
        : '';
  const inFolder = (folder: string, item: string) => (folder ? `${folder}/${item}` : item);
  async function submit() {
    if (busy || problem || unchanged) return;
    onBusyChange(true);
    await run(async () => {
      if (!(await beforeChange()))
        throw Error(t('開いているノートを保存してください。', 'Save the open note first.'));
      if (action === 'delete') {
        await host.trashEntry(space.scopeId, entry.path);
        await onDone({ scopeId: space.scopeId, action, from: entry.path });
      } else {
        const to =
          action === 'rename'
            ? inFolder(parentPath(entry.path), typed)
            : inFolder(destination, entry.name);
        const moved: EntryMove = await host.moveEntry(space.scopeId, entry.path, to);
        await onDone({
          scopeId: space.scopeId,
          action,
          from: entry.path,
          to: moved.entry.path,
          notice: movedNotice(moved),
        });
      }
      onClose();
    });
    onBusyChange(false);
  }
  // A note of knowledge goes to irori's deleted notes; anything else to the system trash.
  const knowledgeNote = layer === 'Knowledge_Base' && !entry.directory && /\.md$/i.test(entry.name);
  return (
    <Dialog label={title} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2>{title}</h2>
        <p>{entry.path}</p>
        {action === 'rename' && (
          <label>
            {t('新しい名前', 'New name')}
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
              disabled={busy}
              autoFocus
              required
            />
          </label>
        )}
        {action === 'move' && (
          <label>
            {t('移動先フォルダ', 'Destination folder')}
            <input
              value={directory}
              onChange={(event) => {
                setDirectory(event.target.value);
                setError('');
              }}
              disabled={busy}
              autoFocus
              required={layer === 'contents'}
            />
          </label>
        )}
        {action === 'delete' && (
          <p>
            {knowledgeNote
              ? t('削除済みノートから復元できます。', 'You can restore it from Deleted notes.')
              : space.host
                ? entry.directory
                  ? t(
                      `フォルダを中身ごと SSH ホスト「${space.host.name}」のゴミ箱に移します。`,
                      `Moves the folder and everything in it to the trash on the SSH host "${space.host.name}".`,
                    )
                  : t(
                      `ファイルを SSH ホスト「${space.host.name}」のゴミ箱に移します。`,
                      `Moves the file to the trash on the SSH host "${space.host.name}".`,
                    )
                : layer === 'contents'
                  ? entry.directory
                    ? t(
                        'フォルダを中身ごとシステムのゴミ箱に移します。同期アプリ（Google ドライブ、Dropbox など）が管理するフォルダでは、削除はクラウドと共有相手にも反映されます。',
                        'Moves the folder and everything in it to the system trash. In a folder a sync app keeps (Google Drive, Dropbox…), the sync app passes the deletion to the cloud and to anyone it is shared with.',
                      )
                    : t(
                        'ファイルをシステムのゴミ箱に移します。同期アプリ（Google ドライブ、Dropbox など）が管理するフォルダでは、削除はクラウドと共有相手にも反映されます。',
                        'Moves the file to the system trash. In a folder a sync app keeps (Google Drive, Dropbox…), the sync app passes the deletion to the cloud and to anyone it is shared with.',
                      )
                  : entry.directory
                    ? t(
                        'フォルダを中身ごとシステムのゴミ箱に移します。',
                        'Moves the folder and everything in it to the system trash.',
                      )
                    : t(
                        'ファイルをシステムのゴミ箱に移します。',
                        'Moves the file to the system trash.',
                      )}
          </p>
        )}
        {(problem || error) && (
          <p className="entry-error" role="alert">
            {problem || error}
          </p>
        )}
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
            disabled={busy || !!problem || unchanged}
            label={
              action === 'delete'
                ? knowledgeNote
                  ? t('削除済みに移す', 'Move to deleted')
                  : t('ゴミ箱に移す', 'Move to trash')
                : title
            }
          />
        </div>
      </form>
    </Dialog>
  );
}

/** What a move carried, for the status line: the links rewritten and anything left behind. */
export function movedNotice(moved: EntryMove) {
  const links = moved.links;
  const touched = links && (links.self || links.links || links.skipped.length || links.incomplete);
  return [touched && linkNotice(links), moved.notice].filter(Boolean).join(' ');
}
