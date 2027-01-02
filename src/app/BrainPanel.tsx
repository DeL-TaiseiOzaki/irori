import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import { countLabel } from './display';
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { hasLayer, kindWord, knowledgeFolder, layerLabel, vaultLayers } from '../domain/layers';
import {
  Group as PaneGroup,
  Panel as Pane,
  Separator as PaneSeparator,
  usePanelRef,
} from 'react-resizable-panels';
import type { CloudConnection, Document, Entry, Layer, Space } from '../domain/types';
import { categoryIcon, categoryName } from '../domain/brains';
import { classify, ownLayer } from '../domain/scopes';
import { t } from '../domain/i18n';
import { BrainTile } from './BrainTile';
import { CreateMenu, EntryMenu, ExplorerItems, entryActions, type Explorer } from './EntryActions';
import { entryNameError } from '../domain/connections';
import { errorText } from './ErrorMessage';
import { parentPath } from '../domain/paths';
import { readDropped } from './dropped';
import { shownEntries, treeSection, type SchemaView } from '../domain/hidden-entries';
import { useHiddenFiles } from './useHiddenFiles';
import { Icon, type IconName } from './Icon';
import { fileIcon, PageMark } from './PageMark';
import { middleButton, tabUse } from './tab-use';
import type { TabUse } from '../domain/stage-columns';
import { IconButton, NONE, Segmented } from './controls';
import { VaultRepositories } from './VaultRepositories';
import { usePanelLayout } from './usePanelLayout';
import { useResource } from './useResource';
import { carried, carry, sandboxDrag } from './sandbox-drag';
import { useRowKeys } from './useRowKeys';
import { useLanguage } from './useLanguage';
import { RemoteVaultPlace, RemoteVaultState } from './RemoteHosts';
import './brain-panel.css';

const host = window.irori;
export type Listing = { entries: Entry[]; error?: string };
/** The file a tree follows and marks: only where it is. */
type Selected = Pick<Document, 'scopeId' | 'path'>;
export type BrainMode = 'files' | 'changes';

const layerIcons: Record<Layer, IconName> = {
  schema: 'schema',
  Knowledge_Base: 'book',
  contents: 'cloud',
};

/** What a connected folder shows beside its name: a lock when it is read-only. */
function DriveBadge({ connection }: { connection?: CloudConnection }) {
  if (!connection) return null;
  if (connection.state === 'mounted' && !connection.writable)
    return (
      <span className="drive-badge">
        <Icon name="lock" size={12} strokeWidth={2} />
      </span>
    );
  return null;
}

/**
 * A row's name being edited in place, as in a file manager: Enter or leaving the
 * field renames, Escape keeps the name. A note's `.md` stays out of sight, and a
 * file's extension starts outside the selection.
 */
function RenameField({
  entry,
  layer,
  rename,
  onFocusRow,
  onDone,
}: {
  entry: Entry;
  layer: Layer;
  rename: (entry: Entry, name: string) => Promise<void>;
  /** The path whose row takes the field's focus once it is listed, or none. */
  onFocusRow: (path?: string) => void;
  onDone: () => void;
}) {
  const note = layer !== 'schema' && !entry.directory && /\.md$/i.test(entry.name);
  const shown = note ? entry.name.replace(/\.md$/i, '') : entry.name;
  const [value, setValue] = useState(shown);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    // After the menu that started it has handed focus back to its row.
    const timer = window.setTimeout(() => {
      const field = input.current;
      if (!field) return;
      field.focus();
      const dot = entry.directory || note ? -1 : shown.lastIndexOf('.');
      field.setSelectionRange(0, dot > 0 ? dot : shown.length);
    });
    return () => clearTimeout(timer);
  }, [entry.directory, note, shown]);
  const typed = value.trim();
  const name = note && !/\.md$/i.test(typed) ? `${typed}.md` : typed;
  const problem = typed && name !== entry.name ? entryNameError(name) : undefined;
  const passFocus = (path: string) =>
    onFocusRow(document.activeElement === input.current ? path : undefined);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone();
  };
  const cancel = () => {
    passFocus(entry.path);
    finish();
  };
  async function commit() {
    if (busy || done.current) return;
    if (!typed || name === entry.name) return cancel();
    if (problem) return setError(problem);
    setBusy(true);
    // The tree can list the new name, without this field, before the rename has ended.
    const folder = parentPath(entry.path);
    passFocus(folder ? `${folder}/${name}` : name);
    try {
      await rename(entry, name);
      finish();
    } catch (reason) {
      onFocusRow();
      setError(errorText(reason));
      setBusy(false);
    }
  }
  const label = t(`${entry.name} の新しい名前`, `New name for ${entry.name}`);
  return (
    <span className="tree-rename">
      <input
        ref={input}
        aria-label={label}
        value={value}
        // Read-only, not disabled, while it works: the field keeps focus for another try.
        readOnly={busy}
        spellCheck={false}
        aria-invalid={!!(error || problem)}
        onChange={(event) => {
          setValue(event.target.value);
          setError('');
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            void commit();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            cancel();
          }
        }}
        onBlur={() => {
          // Focus that never arrived, as while the menu closes, is not leaving.
          if (document.activeElement !== input.current) void commit();
        }}
      />
      {(error || problem) && (
        <small className="tree-error" role="alert">
          {error || problem}
        </small>
      )}
    </span>
  );
}

/**
 * How far a row at `depth` is indented: a full step for the first levels and a narrow
 * one below them, and never more than half the row (`min` in CSS), so a row deep in
 * nested folders keeps room for its name.
 */
function indentAt(depth: number) {
  return 10 + Math.min(depth, 8) * 14 + Math.max(0, depth - 8) * 4;
}

/** The drag of an entry inside irori; a drag's data cannot be read before its drop. */
const entryDrag = 'application/x-irori-entry';
let dragged: { scopeId: string; entry: Entry } | undefined;
/**
 * The folder a drag is over, and the closed folder about to open under it, shared by
 * every level of one tree: moving on to a row of another level cancels that opening.
 * `settle` gives the whole tree its one Tab stop again after a level is drawn.
 */
const DropTarget = createContext<{
  over?: string;
  setOver(path?: string): void;
  opening: RefObject<{ path: string; timer: number } | undefined>;
  settle(): void;
} | null>(null);

export function Tree({
  space,
  layer,
  schemaView = 'off',
  directory = '',
  depth = 0,
  roots,
  revision,
  selected,
  connections = [],
  explorer,
  writable = false,
  quiet = false,
  onOpen,
  onError,
}: {
  space: Space;
  layer: Layer;
  schemaView?: SchemaView;
  directory?: string;
  depth?: number;
  roots?: Listing;
  revision: number;
  selected?: Selected;
  connections?: CloudConnection[];
  /** Creating, renaming, moving and deleting, where the person may. */
  explorer?: Explorer;
  /** `directory` takes new entries. */
  writable?: boolean;
  /** Leaves an empty level without its mark, where other rows of the section are shown. */
  quiet?: boolean;
  onOpen: (space: Space, entry: Entry, tab?: TabUse) => void;
  /** Shows why copying a path, showing or downloading failed, without an explorer too. */
  onError?: (reason: unknown) => void;
}) {
  const listing = useResource(
    () => host.entries(space.scopeId, directory),
    [space.scopeId, directory],
    {
      enabled: !!directory && !roots,
      refresh: revision,
    },
  );
  const [expanded, setExpanded] = useState<string[]>(directory ? [] : [knowledgeFolder(space)]);
  const expand = (path: string) =>
    setExpanded((value) => (value.includes(path) ? value : [...value, path]));
  // The file on the stage is followed, however it was opened: the folders above
  // it open and its row comes into view, once each time another file comes up,
  // so a folder closed afterwards stays closed.
  const target = selected?.scopeId === space.scopeId ? selected.path : undefined;
  const following = useRef<{ path: string; done: boolean }>(undefined);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const shared = useContext(DropTarget);
  const [over, setOver] = useState<string>();
  const opening = useRef<{ path: string; timer: number }>(undefined);
  const tree = useRef<HTMLDivElement>(null);
  const keys = useRowKeys(tree, shared?.settle);
  const drop = shared ?? { over, setOver, opening, settle: keys.settle };
  // The row or background the context menu was opened on; undefined keeps it shut.
  const [menu, setMenu] = useState<{ entry?: Entry }>();
  const data =
    roots ??
    (listing.data || listing.error
      ? { entries: listing.data ?? [], error: listing.error }
      : undefined);
  // Hidden files leave the list when the settings say so (registered places stay).
  const hiddenFiles = useHiddenFiles();
  // A contents folder is never a row: its connections head the Contents section (ADR 082).
  const entries = shownEntries(
    data?.entries.filter(
      (entry) =>
        (directory ? entry.layer : treeSection(space, entry.layer, entry.path, schemaView)) ===
          layer && !(layer === 'contents' && space.contents.includes(entry.path)),
    ) ?? [],
    hiddenFiles,
    space,
  );
  useEffect(() => {
    if (following.current?.path !== target)
      following.current = target ? { path: target, done: false } : undefined;
    const now = following.current;
    if (!now || now.done || !data) return;
    const above = entries.filter(
      (entry) => entry.directory && !entry.blocked && now.path.startsWith(`${entry.path}/`),
    );
    const shown = entries.some((entry) => entry.path === now.path);
    // A file outside this level, or not listed yet, is looked for again when the listing changes.
    if (!above.length && !shown) return;
    now.done = true;
    for (const entry of above) expand(entry.path);
    if (!shown) return;
    // After a folded section above has opened, so the row has its place.
    requestAnimationFrame(() =>
      selectedRow.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    );
  }, [target, data, layer, hiddenFiles, schemaView]);
  const indent = { paddingLeft: `min(${indentAt(depth)}px, 50%)` };
  // A folder past the listing limit names how many entries it left out (#916).
  const more = data?.entries.reduce((sum, entry) => sum + (entry.more ?? 0), 0) ?? 0;
  const editable = (entry: Entry) =>
    !!explorer &&
    !entry.blocked &&
    entry.layer !== 'schema' &&
    (entry.layer === 'Knowledge_Base' || !!entry.writable);
  const actions = explorer?.actions ?? entryActions;
  // A connected folder's name belongs to its connection; the knowledge folder's to the settings.
  const movable = (entry: Entry) =>
    editable(entry) &&
    actions.includes('move') &&
    !entry.connection &&
    !(entry.layer === 'Knowledge_Base' && entry.path === knowledgeFolder(space));
  // Schema's files are renamed in place and deleted, except irori's own and Git's.
  const schemaItem = (entry: Entry) =>
    entry.layer === 'schema' && !entry.blocked && !/^\.(irori|git)(\/|$)/.test(entry.path);
  const renamable = (entry: Entry) =>
    !!explorer?.rename &&
    actions.includes('rename') &&
    (entry.layer === 'schema' ? schemaItem(entry) : movable(entry));
  const deletable = (entry: Entry) =>
    !!explorer &&
    actions.includes('delete') &&
    (entry.layer === 'schema' ? schemaItem(entry) : movable(entry));
  const changeable = (entry: Entry) => movable(entry) || renamable(entry) || deletable(entry);
  // Anything shown may be copied out, except the knowledge folder as a whole.
  const copyable = (entry: Entry) =>
    !!explorer?.clip &&
    !entry.blocked &&
    entry.layer !== 'schema' &&
    !(entry.layer === 'Knowledge_Base' && entry.path === knowledgeFolder(space));
  // A paste on a folder goes into it; on a file, beside it.
  const pasteTarget = (entry: Entry) =>
    entry.directory ? (editable(entry) ? entry.path : undefined) : writable ? directory : undefined;
  // The row whose name is being edited.
  const [renaming, setRenaming] = useState<string>();
  // The row that takes the focus of its name field, once it is listed.
  const renamed = useRef<string>(undefined);
  useEffect(() => {
    if (!renamed.current) return;
    const row = tree.current?.querySelector<HTMLElement>(
      `button[data-entry="${CSS.escape(renamed.current)}"]`,
    );
    // A note's new name can be listed before its old one is gone: the field is still there
    // then, and its row takes the focus once the field has closed.
    if (!row || document.activeElement?.closest('.tree-rename')) return;
    renamed.current = undefined;
    if (document.activeElement === document.body) row.focus();
  });
  const accepts = (event: DragEvent) => {
    const types = event.dataTransfer.types;
    if (types.includes(entryDrag))
      return dragged?.scopeId === space.scopeId
        ? dragged.entry.layer === layer
        : // Knowledge takes knowledge from the vault beside (ADR 038).
          !!dragged &&
            !!explorer?.moveFrom &&
            dragged.entry.layer === 'Knowledge_Base' &&
            layer === 'Knowledge_Base';
    // What a task made goes into Knowledge or Contents, out of its Sandbox.
    if (types.includes(sandboxDrag)) return !!explorer?.takeOut && layer !== 'schema';
    return types.includes('Files');
  };
  // A closed folder held under a drag opens, so a drop can reach the folders inside;
  // only while the drag stays on it, as the tree's one timer is cleared once it leaves.
  const openLater = (path?: string) => {
    const pending = drop.opening;
    if (pending.current?.path === path) return;
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current =
      path === undefined
        ? undefined
        : {
            path,
            timer: window.setTimeout(() => {
              pending.current = undefined;
              expand(path);
            }, 700),
          };
  };
  const dragOver = (event: DragEvent, folder: string) => {
    if (!explorer || !accepts(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const { types } = event.dataTransfer;
    event.dataTransfer.dropEffect =
      types.includes(entryDrag) || types.includes(sandboxDrag) ? 'move' : 'copy';
    if (drop.over !== folder) drop.setOver(folder);
    openLater(folder !== directory && !expanded.includes(folder) ? folder : undefined);
  };
  function dropInto(event: DragEvent, folder: string) {
    if (!explorer || !accepts(event)) return;
    event.preventDefault();
    event.stopPropagation();
    drop.setOver(undefined);
    openLater(undefined);
    if (event.dataTransfer.types.includes(entryDrag)) {
      const from = dragged;
      dragged = undefined;
      if (!from) return;
      if (from.scopeId !== space.scopeId) explorer.moveFrom?.(from.scopeId, from.entry, folder);
      else if (parentPath(from.entry.path) !== folder) explorer.moveInto(from.entry, folder);
    } else if (event.dataTransfer.types.includes(sandboxDrag)) {
      const from = carried();
      carry(undefined);
      if (from) explorer.takeOut?.(from, folder);
    } else {
      // The entries are taken during the drop; what they hold is read after it.
      const entries = [...event.dataTransfer.items]
        .filter((item) => item.kind === 'file')
        .map((item) => item.webkitGetAsEntry() ?? item.getAsFile())
        .filter((entry) => entry !== null);
      if (entries.length) explorer.bringIn(folder, readDropped(entries));
    }
    if (folder !== directory) expand(folder);
  }
  // What is made in a folder shows there: the folder opens.
  const here: Explorer | undefined = explorer && {
    ...explorer,
    create: (folder, kind) => {
      if (folder !== directory) expand(folder);
      explorer.create(folder, kind);
    },
    bringIn: (folder, items) => {
      if (folder !== directory) expand(folder);
      explorer.bringIn(folder, items);
    },
    paste: (folder, from) => {
      if (folder !== directory) expand(folder);
      explorer.paste?.(folder, from);
    },
    // A name is edited where it is shown, as in a file manager.
    act: (entry, action) =>
      action === 'rename' && renamable(entry)
        ? setRenaming(entry.path)
        : explorer.act(entry, action),
  };
  const rowExplorer = (entry?: Entry) =>
    entry?.layer === 'schema' && here
      ? { ...here, actions: actions.filter((action) => action !== 'move') }
      : here;
  // The row button and right click offer the same actions. Files take a paste beside
  // them, but only a folder or its background offers creation.
  const menuItems = (entry?: Entry) => {
    const destination = entry ? pasteTarget(entry) : directory;
    return (
      <ExplorerItems
        explorer={rowExplorer(entry)}
        scopeId={space.scopeId}
        onOpen={
          entry && !entry.directory && !entry.blocked
            ? () => onOpen(space, entry, 'keep')
            : undefined
        }
        folder={entry && !entry.directory ? undefined : destination}
        pasteFolder={destination}
        entry={entry && changeable(entry) ? entry : undefined}
        copied={entry && copyable(entry) ? entry : undefined}
        cut={!!entry && movable(entry)}
        path={entry?.path ?? directory}
        reveal={!space.host}
        download={!!space.host && !!entry && entry.layer !== 'schema'}
        onError={onError}
      />
    );
  };
  const level = (
    <ContextMenu
      triggerAs="div"
      label={t('ファイルの操作', 'File actions')}
      data-tree-menu=""
      menuContent={menu ? menuItems(menu.entry) : null}
      onOpenChange={(open) => {
        if (!open) setMenu(undefined);
      }}
      onContextMenuCapture={(event) => {
        const target = event.target as HTMLElement;
        // Levels nest, and a click reaches every one of them: the innermost tree under it
        // takes the menu, and the others leave it be.
        if (tree.current?.contains(target) && target.closest('.tree') !== tree.current) return;
        const row = target.closest<HTMLElement>('[data-entry]');
        const entry = row && entries.find((item) => item.path === row.dataset.entry);
        // Every row has a menu, as in a file manager; the empty space where entries may be made.
        const next = entry ? { entry } : explorer && writable ? {} : undefined;
        // No menu here: nothing opens, at this level or an outer one.
        if (!next) event.stopPropagation();
        else setMenu(next);
      }}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <div
        ref={tree}
        className={`tree ${drop.over === directory && writable ? 'drop-target' : ''}`}
        role={depth ? 'group' : undefined}
        style={
          depth
            ? ({
                // Under the chevron of the folder above.
                '--guide-x': `min(${indentAt(depth - 1) + 5}px, calc(50% + 5px))`,
              } as CSSProperties)
            : undefined
        }
        {...(!shared && keys.handlers)}
        onDragOver={(event) => {
          if (writable) dragOver(event, directory);
        }}
        onDrop={(event) => {
          if (writable) dropInto(event, directory);
        }}
        onDragLeave={(event) => {
          // Only the outermost level clears it, when the drag leaves the tree.
          if (!shared && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
            drop.setOver(undefined);
            openLater(undefined);
          }
        }}
      >
        {!data && (
          <small className="tree-empty" style={indent}>
            {t('読み込み中…', 'Loading…')}
          </small>
        )}
        {data?.error && (
          <small className="tree-error" role="alert" style={indent}>
            {data.error}
          </small>
        )}
        {data && !data.error && !entries.length && !quiet && (
          <small className="tree-empty" style={indent}>
            {NONE}
          </small>
        )}
        {entries.map((entry) => {
          const isOpen = expanded.includes(entry.path);
          const isSelected = selected?.scopeId === space.scopeId && selected.path === entry.path;
          const connection = entry.connection
            ? connections.find((item) => `${item.contentsRoot}/${item.name}` === entry.path)
            : undefined;
          const takesDrop = entry.directory && editable(entry);
          const clipped = explorer?.clipped;
          const isCut =
            clipped?.cut && clipped.scopeId === space.scopeId && clipped.path === entry.path;
          const marks = (
            <>
              {entry.directory ? (
                <Icon
                  name={isOpen ? 'chevronDown' : 'chevron'}
                  size={12}
                  className="tree-chevron"
                />
              ) : (
                <span className="tree-chevron" />
              )}
              {entry.icon ? (
                <PageMark icon={entry.icon} name={entry.name} size={15} className="tree-icon" />
              ) : (
                <Icon
                  name={
                    entry.repository
                      ? 'branch'
                      : entry.connection && !entry.local
                        ? 'cloud'
                        : entry.directory
                          ? 'folder'
                          : fileIcon(entry.name)
                  }
                  size={15}
                  className={`tree-icon ${entry.connection ? 'drive' : ''}`}
                />
              )}
            </>
          );
          return (
            <div key={entry.path} className="tree-item">
              {renaming === entry.path ? (
                <div className="tree-row renaming" style={indent} data-entry={entry.path}>
                  {marks}
                  <RenameField
                    entry={entry}
                    layer={entry.layer}
                    rename={explorer!.rename!}
                    onFocusRow={(path) => {
                      renamed.current = path;
                    }}
                    onDone={() => setRenaming(undefined)}
                  />
                </div>
              ) : (
                <button
                  ref={isSelected ? selectedRow : undefined}
                  className={`tree-row ${entry.blocked ? 'muted' : ''} ${isSelected ? 'selected' : ''} ${takesDrop && drop.over === entry.path ? 'drop-target' : ''} ${isCut ? 'cut' : ''}`}
                  style={indent}
                  data-entry={entry.path}
                  aria-current={isSelected ? 'page' : undefined}
                  aria-expanded={entry.directory && !entry.blocked ? isOpen : undefined}
                  draggable={movable(entry)}
                  onDragStart={(event) => {
                    dragged = { scopeId: space.scopeId, entry };
                    event.dataTransfer.setData(entryDrag, entry.path);
                    event.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={() => {
                    dragged = undefined;
                    drop.setOver(undefined);
                    openLater(undefined);
                  }}
                  onDragOver={(event) => {
                    if (takesDrop) dragOver(event, entry.path);
                  }}
                  onDrop={(event) => {
                    if (takesDrop) dropInto(event, entry.path);
                  }}
                  // The system's copy, cut and paste reach the focused row as clipboard events.
                  onCopy={(event) => {
                    if (!copyable(entry)) return;
                    event.preventDefault();
                    explorer!.clip!(entry, false);
                  }}
                  onCut={(event) => {
                    if (!copyable(entry) || !movable(entry)) return;
                    event.preventDefault();
                    explorer!.clip!(entry, true);
                  }}
                  onPaste={(event) => {
                    const folder = pasteTarget(entry);
                    if (folder === undefined || !here?.paste) return;
                    event.preventDefault();
                    event.stopPropagation();
                    here.paste(folder, event.clipboardData);
                  }}
                  onKeyDown={(event) => {
                    // F2 renames, as in Explorer; on a Mac, where F2 is a brightness key,
                    // Return does too, as in Finder, and Space opens the row.
                    const plain =
                      !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
                    const action =
                      event.key === 'F2' ||
                      (event.key === 'Enter' && plain && /Mac/i.test(navigator.platform))
                        ? 'rename'
                        : event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)
                          ? 'delete'
                          : undefined;
                    if (
                      !action ||
                      !actions.includes(action) ||
                      !(action === 'rename' ? renamable(entry) || movable(entry) : deletable(entry))
                    )
                      return;
                    event.preventDefault();
                    here!.act(entry, action);
                  }}
                  // A press is a look; pressed twice, or with Ctrl/⌘ or the middle
                  // button, the note's tab stays (ADR 104).
                  onClick={(event) =>
                    entry.directory && !entry.blocked
                      ? setExpanded((value) =>
                          isOpen ? value.filter((p) => p !== entry.path) : [...value, entry.path],
                        )
                      : onOpen(space, entry, tabUse(event))
                  }
                  {...(!entry.directory && middleButton(() => onOpen(space, entry, 'keep')))}
                >
                  {marks}
                  {/* Notes read as titles; Schema files keep their names, as agents know them. */}
                  <span className="filename" title={entry.name}>
                    {entry.layer === 'schema' ? entry.name : entry.name.replace(/\.md$/, '')}
                  </span>
                  {entry.blocked ? (
                    <span className="badge" title={entry.blocked}>
                      {entry.stray
                        ? t('未登録', 'Unregistered')
                        : entry.layer === 'contents'
                          ? t('未接続', 'Not connected')
                          : t('利用不可', 'Unavailable')}
                    </span>
                  ) : (
                    <DriveBadge connection={connection} />
                  )}
                </button>
              )}
              <EntryMenu entry={entry}>{menuItems(entry)}</EntryMenu>
              {entry.directory && isOpen && !entry.blocked && (
                <Tree
                  space={space}
                  layer={entry.layer}
                  directory={entry.path}
                  depth={depth + 1}
                  revision={revision}
                  selected={selected}
                  connections={connections}
                  explorer={explorer}
                  writable={editable(entry)}
                  onOpen={onOpen}
                  onError={onError}
                />
              )}
            </div>
          );
        })}
        {!!more && (
          <small className="tree-empty" style={indent}>
            {t(`ほか ${more} 件は一覧に表示していません。`, `${more} more are not listed.`)}
          </small>
        )}
      </div>
    </ContextMenu>
  );
  return shared ? level : <DropTarget.Provider value={drop}>{level}</DropTarget.Provider>;
}

/**
 * The explorer while a run holds the vault: files, folders and notes may still be
 * added, but nothing is moved, renamed or deleted under the agent.
 */
function addingOnly(explorer?: Explorer): Explorer | undefined {
  return explorer && { ...explorer, actions: [], moveFrom: undefined };
}
function LayerCreate({
  space,
  layer,
  explorer,
  onNewNote,
}: {
  space: Space;
  layer: 'Knowledge_Base' | 'contents';
  explorer?: Explorer;
  onNewNote?: () => void;
}) {
  if (layer === 'contents' && ownLayer(space) !== 'contents') return null;
  const title = layerLabel(space, layer);
  return (
    <CreateMenu
      explorer={explorer}
      directory={layer === 'Knowledge_Base' ? knowledgeFolder(space) : ''}
      label={t(`${title} に新規作成`, `Create in ${title}`)}
      onNewNote={onNewNote}
    />
  );
}

function SectionAction({
  icon,
  label,
  disabled,
  onClick,
}: {
  icon: IconName;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className="section-action"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={14} />
    </button>
  );
}

// Each section's share of the panel's height among those shown.
const sections: { layer: Layer; share: number }[] = [
  { layer: 'schema', share: 26 },
  { layer: 'Knowledge_Base', share: 46 },
  { layer: 'contents', share: 28 },
];
// Without the vault agent the Schema layer is not shown (ADR 021).
const editorSections: { layer: Layer; share: number }[] = [
  { layer: 'Knowledge_Base', share: 62 },
  { layer: 'contents', share: 38 },
];
/**
 * The sections of the layers a vault has (ADR 070), sharing the whole height.
 * The list is the same one for the same choice, so the panel's layout holds.
 */
const shownSections = new Map<string, { layer: Layer; defaultSize: string }[]>();
function sectionsOf(space: Space, schema: boolean) {
  const from = (schema ? sections : editorSections).filter(({ layer }) => hasLayer(space, layer));
  const key = from.map(({ layer }) => layer).join();
  let shown = shownSections.get(key);
  if (!shown) {
    const whole = from.reduce((sum, { share }) => sum + share, 0);
    shown = from.map(({ layer, share }) => ({
      layer,
      defaultSize: `${Math.round((share / whole) * 100)}%`,
    }));
    shownSections.set(key, shown);
  }
  return shown;
}
/** What a panel says where a vault shows no layer: it left out those shown here. */
function NoLayers() {
  return <small className="tree-empty">{NONE}</small>;
}
// A folded section keeps its heading line.
const headingHeight = 30;
/** The vault's contents folders among its top-level entries. */
function contentsFolders(space: Space, roots?: Listing) {
  return (roots?.entries ?? []).filter(
    (entry) => entry.layer === 'contents' && space.contents.includes(entry.path),
  );
}

/**
 * A vault's Contents, as every vault shows it: what is connected sits directly
 * under the section, and a contents folder names itself when there is a second
 * one. When the vault's own files are Contents (ADR 071), as a Container's are,
 * their tree follows below (ADR 082).
 */
function ContentsTrees({
  space,
  schemaView,
  roots,
  revision,
  selected,
  connections,
  explorer,
  onOpen,
  onError,
}: {
  space: Space;
  schemaView?: SchemaView;
  roots?: Listing;
  revision: number;
  selected?: Selected;
  connections: CloudConnection[];
  explorer?: Explorer;
  onOpen: (space: Space, entry: Entry, tab?: TabUse) => void;
  onError?: (reason: unknown) => void;
}) {
  const ownFiles = ownLayer(space) === 'contents';
  const folders = contentsFolders(space, roots);
  const reachable = folders.filter((root) => !root.blocked).map((root) => root.path);
  // Above the vault's own files, what is connected is read here, so that the
  // section shows its empty mark once, and only when it has nothing at all.
  const connected = useResource(
    () => Promise.all(reachable.map((folder) => host.entries(space.scopeId, folder))),
    [space.scopeId, reachable.join('\n')],
    { enabled: ownFiles && reachable.length > 0, refresh: revision },
  );
  const listed = reachable.length ? connected.data : [];
  if (!roots || (ownFiles && !listed && !connected.error))
    return <small className="tree-empty">{t('読み込み中…', 'Loading…')}</small>;
  const trees = folders.map((root) => (
    <div key={root.path} className="contents-root">
      {folders.length > 1 && <span className="contents-root-name">{root.path}</span>}
      {root.blocked ? (
        <small className="tree-empty">{root.blocked}</small>
      ) : (
        <Tree
          space={space}
          layer="contents"
          directory={root.path}
          revision={revision}
          selected={selected}
          connections={connections}
          onOpen={onOpen}
          onError={onError}
          explorer={explorer}
          {...(ownFiles && {
            roots: {
              entries: listed?.[reachable.indexOf(root.path)] ?? [],
              error: connected.error,
            },
            quiet: true,
          })}
        />
      )}
    </div>
  ));
  if (!ownFiles) return <>{trees}</>;
  const anyConnected =
    folders.some((root) => root.blocked) || !!listed?.some((entries) => entries.length > 0);
  // The own tree takes the space below, as the knowledge tree does, so a right
  // click or a drop there is for the vault's root.
  return (
    <div className="contents-trees">
      {trees}
      <Tree
        space={space}
        layer="contents"
        schemaView={schemaView}
        roots={roots}
        revision={revision}
        selected={selected}
        connections={connections}
        onOpen={onOpen}
        onError={onError}
        quiet={anyConnected}
        {...(explorer && { explorer, writable: true })}
      />
    </div>
  );
}

/**
 * A vault's knowledge and contents trees: the vault beside (ADR 038) and irori mode's
 * right frame (ADR 113). Without an explorer they only open files.
 */
export function VaultSections({
  space,
  roots,
  revision,
  selected,
  connections,
  explorer,
  onOpen,
  onError,
}: {
  space: Space;
  roots?: Listing;
  revision: number;
  selected?: Selected;
  connections: CloudConnection[];
  explorer?: Explorer;
  onOpen: (space: Space, entry: Entry, tab?: TabUse) => void;
  onError?: (reason: unknown) => void;
}) {
  // Only the layers the vault has (ADR 070).
  const layers = vaultLayers(space);
  return (
    <div className="side-sections">
      {!layers.length && <NoLayers />}
      {layers.map((layer) => (
        <section
          key={layer}
          className={`brain-section ${layer}`}
          aria-label={layerLabel(space, layer)}
        >
          <div className="section-heading">
            <span className="section-toggle">
              <Icon name={layerIcons[layer]} size={15} strokeWidth={1.9} className="layer-icon" />
              <span>{layerLabel(space, layer)}</span>
            </span>
            {explorer && (
              <LayerCreate
                space={space}
                layer={layer}
                explorer={explorer}
                onNewNote={layer === 'Knowledge_Base' ? explorer.newNote : undefined}
              />
            )}
          </div>
          <div className="section-body">
            {layer === 'Knowledge_Base' ? (
              <Tree
                key={knowledgeFolder(space)}
                space={space}
                layer={layer}
                roots={roots}
                revision={revision}
                selected={selected}
                onOpen={onOpen}
                onError={onError}
                {...(explorer && { explorer, writable: true })}
              />
            ) : (
              <ContentsTrees
                space={space}
                roots={roots}
                revision={revision}
                selected={selected}
                connections={connections}
                explorer={explorer}
                onOpen={onOpen}
                onError={onError}
              />
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

/**
 * A vault lane's files beside the focused lane (ADR 089): its knowledge and
 * contents, with the same explorer, so files carry between lanes by drag and drop.
 */
export const LaneFiles = memo(function LaneFiles({
  space,
  roots,
  revision,
  connections,
  locked,
  held,
  explorer,
  onOpen,
}: {
  space: Space;
  roots?: Listing;
  revision: number;
  connections: CloudConnection[];
  /** Git or a connection holds what would change it. */
  locked: boolean;
  /** A run works in it: files may only be added. */
  held: boolean;
  explorer?: Explorer;
  onOpen: (space: Space, entry: Entry, tab?: TabUse) => void;
}) {
  useLanguage();
  const shown = locked ? undefined : held ? addingOnly(explorer) : explorer;
  return (
    <section
      className="brain-panel side-panel lane-files chrome"
      aria-label={t(`${space.name} のファイル`, `Files of ${space.name}`)}
    >
      <VaultSections
        space={space}
        roots={roots}
        revision={revision}
        connections={connections}
        explorer={shown}
        onOpen={onOpen}
        // Copying a path or showing a file goes on while the vault waits.
        onError={explorer?.report}
      />
    </section>
  );
});

export const BrainPanel = memo(function BrainPanel({
  space,
  roots,
  mode,
  onModeChange,
  filesDisabled,
  changesDisabled,
  changes,
  selected,
  revision,
  locked,
  held,
  daily,
  dirty,
  connections,
  onOpen,
  onRefresh,
  onHome,
  onDaily,
  onNewNote,
  onGraph,
  onConnect,
  onTrash,
  onMaterials,
  onSettings,
  explorer,
  schema,
  schemaView,
  onSchemaFiles,
  onSplit,
  children,
}: {
  space: Space;
  /** The brain's top-level entries, shared by the three sections; descendants load when opened. */
  roots?: Listing;
  mode: BrainMode;
  onModeChange: (mode: BrainMode) => void;
  /** A Git operation or an unsaved merge keeps the Changes view open. */
  filesDisabled: boolean;
  changesDisabled: boolean;
  /** Changed files in the brain's repository, when known. */
  changes?: number;
  selected?: Document;
  revision: number;
  /** Actions that change the brain wait (Git or a connection is in progress). */
  locked: boolean;
  /** A run works in the brain: only additions to it go on. */
  held: boolean;
  /** The brain declares a daily note. */
  daily: boolean;
  /** The open note has unsaved edits. */
  dirty: boolean;
  connections: CloudConnection[];
  onOpen: (space: Space, entry: Entry, tab?: TabUse) => void;
  onRefresh: () => void;
  /** Shows the brain's home on the stage. */
  onHome: () => void;
  onDaily: () => void;
  onNewNote: () => void;
  onGraph: () => void;
  onConnect: () => void;
  onTrash: () => void;
  onMaterials: () => void;
  /** Opens the sheet for the brain's name, category, icon and colour. */
  onSettings: () => void;
  /** Creating, renaming, moving and deleting files and folders; absent while the vault waits. */
  explorer?: Explorer;
  /**
   * The Schema section as settings; the files behind it stay one toggle away.
   * Absent while the vault agent is off, and the section with it.
   */
  schema?: ReactNode;
  schemaView: SchemaView;
  onSchemaFiles: (files: boolean) => void;
  /** Opens another vault beside this one (ADR 038); absent when there is none to open. */
  onSplit?: () => void;
  /** The Changes view, owned by the caller. */
  children?: ReactNode;
}) {
  useLanguage();
  // A vault on an SSH host changes its files, settings and Git as any vault does, its host
  // answering for them (ADR 083-087).
  const notes = hasLayer(space, 'Knowledge_Base');
  const [folded, setFolded] = useState<Layer[]>([]);
  const schemaFiles = schemaView === 'files';
  const refs = {
    schema: usePanelRef(),
    Knowledge_Base: usePanelRef(),
    contents: usePanelRef(),
  } satisfies Record<Layer, unknown>;
  const shown = sectionsOf(space, schema !== undefined);
  const panelIds = useMemo(() => shown.map((section) => section.layer), [shown]);
  // The section holding the file on the stage opens for it; its tree finds the row.
  const target = selected?.scopeId === space.scopeId ? selected.path : undefined;
  useEffect(() => {
    if (!target) return;
    const layer = treeSection(space, classify(space, target), target, schemaView);
    if (shown.some((section) => section.layer === layer) && folded.includes(layer))
      refs[layer].current?.expand();
  }, [target, schemaView]);
  const layout = usePanelLayout(
    'irori-brain-sections',
    panelIds,
    Object.fromEntries(shown.map(({ layer, defaultSize }) => [layer, defaultSize])),
  );
  // Until the person sizes the sections or folds Contents themselves, a Contents with
  // nothing connected keeps only its heading and Knowledge takes the height. Folded
  // with nothing in it, it opens when something is connected there. Where the vault's
  // own files are Contents (ADR 071), it stays open as Knowledge does.
  const [folding, setFolding] = useState<'auto' | 'person'>();
  const seen = useRef<{ scopeId: string; empty: boolean }>(undefined);
  const hiddenFiles = useHiddenFiles();
  const sized = layout.defaultLayout !== undefined;
  const connectedOnly = ownLayer(space) !== 'contents';
  const folders = contentsFolders(space, roots);
  const reachable = folders.filter((root) => !root.blocked).map((root) => root.path);
  const watch =
    panelIds.includes('contents') &&
    folding !== 'person' &&
    (!sized || folding === 'auto' || folded.includes('contents'));
  const connected = useResource(
    () => Promise.all(reachable.map((folder) => host.entries(space.scopeId, folder))),
    [space.scopeId, reachable.join('\n')],
    { enabled: watch && connectedOnly && reachable.length > 0, refresh: revision },
  );
  const empty =
    !watch || !roots || roots.error
      ? undefined
      : !connectedOnly || folders.some((root) => root.blocked)
        ? false
        : reachable.length
          ? connected.data?.every((entries) => !shownEntries(entries, hiddenFiles, space).length)
          : true;
  useEffect(() => {
    const contents = refs.contents.current;
    if (empty === undefined || !contents) return;
    const arrived = !empty && seen.current?.scopeId === space.scopeId && seen.current.empty;
    seen.current = { scopeId: space.scopeId, empty };
    if (empty && !sized && !contents.isCollapsed()) {
      contents.collapse();
      setFolding('auto');
    } else if (!empty && (folding === 'auto' || arrived)) {
      contents.expand();
      setFolding(undefined);
    }
  }, [empty, panelIds]);
  const category = categoryName(space.category);
  const actions: Record<Layer, ReactNode> = {
    schema: (
      <>
        <button
          className="section-action"
          aria-pressed={schemaFiles}
          aria-label={t('ファイルとして表示', 'Show as files')}
          title={t('ファイルとして表示', 'Show as files')}
          onClick={() => onSchemaFiles(!schemaFiles)}
        >
          <Icon name={schemaFiles ? 'sliders' : 'folder'} size={14} />
        </button>
        <SectionAction
          icon="refresh"
          label={t('エクスプローラーを更新', 'Refresh explorer')}
          onClick={onRefresh}
        />
      </>
    ),
    Knowledge_Base: (
      <>
        {daily && (
          <SectionAction
            icon="calendar"
            label={t('今日のノート', "Today's note")}
            disabled={locked}
            onClick={onDaily}
          />
        )}
        <LayerCreate
          space={space}
          layer="Knowledge_Base"
          explorer={locked ? undefined : explorer}
          onNewNote={onNewNote}
        />
        <SectionAction
          icon="graph"
          label={t('オントロジー', 'Ontology')}
          disabled={locked || dirty}
          onClick={onGraph}
        />
        <VaultRepositories space={space} connections={connections} className="section-action" />
      </>
    ),
    contents: (
      <>
        {/* The vault's own files in Contents (ADR 071) take new entries at its root,
            as Knowledge's do at its folder, on an SSH host too (ADR 084). */}
        <LayerCreate space={space} layer="contents" explorer={locked ? undefined : explorer} />
        <SectionAction
          icon="cloudConnect"
          label={t(`${space.name} のクラウド接続`, `Cloud connection for ${space.name}`)}
          disabled={locked || dirty}
          onClick={onConnect}
        />
      </>
    ),
  };
  function body(layer: Layer) {
    if (layer === 'schema' && !schemaFiles) return schema;
    if (layer !== 'contents')
      return (
        <Tree
          // Opened again on the knowledge folder under its new name (ADR 024).
          key={`${layer}:${knowledgeFolder(space)}`}
          space={space}
          layer={layer}
          schemaView={schemaView}
          roots={roots}
          revision={revision}
          selected={selected}
          onOpen={onOpen}
          // Copying a path or showing a file goes on while the vault waits.
          onError={explorer?.report}
          {...(!locked &&
            (layer === 'Knowledge_Base'
              ? { explorer: held ? addingOnly(explorer) : explorer, writable: true }
              : held
                ? {}
                : // Schema's files and folders are only renamed and deleted here.
                  {
                    explorer: explorer && { ...explorer, actions: ['rename', 'delete'] as const },
                  }))}
        />
      );
    return (
      <ContentsTrees
        schemaView={schemaView}
        space={space}
        roots={roots}
        revision={revision}
        selected={selected}
        connections={connections}
        explorer={locked ? undefined : held ? addingOnly(explorer) : explorer}
        onOpen={onOpen}
        onError={explorer?.report}
      />
    );
  }
  return (
    <section className="brain-panel chrome" aria-label={space.name}>
      <header className="brain-header">
        <div className="brain-identity">
          <button className="brain-home-link" onClick={onHome}>
            <BrainTile space={space} size={28} />
            <span className="brain-names">
              <strong>{space.name}</strong>
              {space.host ? (
                <small>
                  <RemoteVaultPlace space={space} />
                </small>
              ) : (
                space.category && (
                  <small>
                    <Icon name={categoryIcon(space.category)} size={12} />
                    {category}
                  </small>
                )
              )}
            </span>
          </button>
          {onSplit && (
            <IconButton
              label={t('横に vault を開く', 'Open a vault beside')}
              icon={<Icon name="split" size={15} />}
              onClick={onSplit}
            />
          )}
          <DropdownMenu
            placement="below"
            alignment="end"
            renderTrigger={(trigger) => (
              <IconButton
                {...trigger}
                label={t(`${kindWord(space)} のメニュー`, `${kindWord(space)} menu`)}
                icon={<Icon name="more" size={16} />}
              />
            )}
          >
            {/* Views and additions stay open during a run; what would move its
                files waits inside them (ADR 020 D5). */}
            <DropdownMenuItem
              icon={<Icon name="penLine" size={14} />}
              label={t(`${kindWord(space)} の設定`, `${kindWord(space)} settings`)}
              isDisabled={locked}
              onClick={onSettings}
            />
            <DropdownMenuItem
              icon={<Icon name="archive" size={14} />}
              label={t('資料と成果物', 'Materials and outputs')}
              isDisabled={locked}
              onClick={onMaterials}
            />
            {/* What a layer the vault left out would do is not offered (ADR 070 D7). */}
            {notes && (
              <DropdownMenuItem
                icon={<Icon name="graph" size={14} />}
                label={t('オントロジー', 'Ontology')}
                isDisabled={locked || dirty}
                onClick={onGraph}
              />
            )}
            {hasLayer(space, 'contents') && (
              <DropdownMenuItem
                icon={<Icon name="cloudConnect" size={14} />}
                label={t('クラウド接続', 'Cloud connection')}
                isDisabled={locked || dirty}
                onClick={onConnect}
              />
            )}
            {notes && (
              <DropdownMenuItem
                icon={<Icon name="trash" size={14} />}
                label={t('削除したノートを復元', 'Restore deleted notes')}
                isDisabled={locked}
                onClick={onTrash}
              />
            )}
          </DropdownMenu>
        </div>
        <Segmented
          className="brain-modes"
          layout="fill"
          label={t(`${kindWord(space)} の表示`, `${kindWord(space)} view`)}
          value={mode}
          onValueChange={onModeChange}
          options={[
            {
              value: 'files',
              label: t('ファイル', 'Files'),
              icon: <Icon name="layers" size={14} />,
              disabled: filesDisabled,
            },
            {
              value: 'changes',
              label: changes
                ? `${t('変更', 'Changes')} ${countLabel(changes)}`
                : t('変更', 'Changes'),
              icon: <Icon name="branch" size={14} />,
              disabled: changesDisabled,
            },
          ]}
        />
      </header>
      <RemoteVaultState space={space} />
      {mode === 'changes' && <div className="brain-changes">{children}</div>}
      {/* The files stay mounted behind the changes, so open folders stay open. */}
      <div className="brain-files" hidden={mode === 'changes'}>
        {!shown.length && <NoLayers />}
        {!!shown.length && (
          <PaneGroup
            // Another choice of layers is another set of panes.
            key={panelIds.join()}
            className="brain-sections"
            orientation="vertical"
            {...layout}
          >
            {shown.map(({ layer, defaultSize }, index) => {
              const open = !folded.includes(layer);
              return [
                index > 0 && (
                  <PaneSeparator
                    key={`${layer}-handle`}
                    className="section-handle"
                    aria-label={t(
                      `${layerLabel(space, shown[index - 1].layer)} と ${layerLabel(space, layer)} の境界`,
                      `Border between ${layerLabel(space, shown[index - 1].layer)} and ${layerLabel(space, layer)}`,
                    )}
                  />
                ),
                <Pane
                  key={layer}
                  id={layer}
                  className="brain-section-pane"
                  panelRef={refs[layer]}
                  defaultSize={defaultSize}
                  minSize={72}
                  collapsible
                  collapsedSize={headingHeight}
                  onResize={(size) => {
                    const collapsed = size.inPixels <= headingHeight + 1;
                    setFolded((value) =>
                      collapsed === value.includes(layer)
                        ? value
                        : collapsed
                          ? [...value, layer]
                          : value.filter((item) => item !== layer),
                    );
                  }}
                >
                  <section
                    className={`brain-section ${layer}`}
                    aria-label={layerLabel(space, layer)}
                  >
                    <div className="section-heading">
                      <button
                        className="section-toggle"
                        aria-expanded={open}
                        onClick={() => {
                          const handle = refs[layer].current;
                          if (layer === 'contents') setFolding('person');
                          if (open) handle?.collapse();
                          else handle?.expand();
                        }}
                      >
                        <Icon name={open ? 'chevronDown' : 'chevron'} size={12} />
                        <Icon
                          name={layerIcons[layer]}
                          size={15}
                          strokeWidth={1.9}
                          className="layer-icon"
                        />
                        <span>{layerLabel(space, layer)}</span>
                      </button>
                      {actions[layer]}
                    </div>
                    {open && <div className="section-body">{body(layer)}</div>}
                  </section>
                </Pane>,
              ];
            })}
          </PaneGroup>
        )}
      </div>
    </section>
  );
});
