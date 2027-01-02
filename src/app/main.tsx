import { Outline } from './Outline';
import { Kbd } from '@astryxdesign/core/Kbd';
import type { SchemaView } from '../domain/hidden-entries';
import { classify, isPropertyPage } from '../domain/scopes';
import {
  agentWord,
  hasLayer,
  kindName,
  kindWord,
  knowledgeFolder,
  layerFolder,
  movedPath,
  noLayer,
} from '../domain/layers';
import { noteFolder, noteProblems, notesDeclarationFile } from '../domain/notes';
import { noteNotSaved } from '../domain/note-operations';
import { useDraft, flushDrafts, swapDrafts } from './useDraft';
import { composerDraft, iroriDraft, type DraftKey } from '../domain/drafts';
import {
  draftCount,
  keptDraft,
  sameDraft,
  stillStored,
  unsavedDraft,
  type NoteDraft,
} from '../domain/note-drafts';
import { mergeTexts, withKeysOf } from '../domain/merge-text';
import { swapAttachments } from './Attachments';
import { stripIndexAt, WorkspaceTabs } from './WorkspaceTabs';
import { TitleBar } from './TitleBar';
import {
  closeTabs,
  insertTab,
  onlyIn,
  reorderTab,
  type IroriFrame,
  type OpenTab,
  openTab,
  profileOf,
  replaceTab,
  tabActivity,
  tabOf,
  type TabPlace,
  type WorkspaceTab,
} from '../domain/workspace-tabs';
import { iconOfText } from '../domain/page-icon';
import { useMentions } from './page-index';
import { NoteActionDialog, noteActionsApply, TrashNotes, type NoteAction } from './NoteActions';
import {
  closeColumn as closeStageColumnOf,
  keep as keepStageTab,
  type TabUse,
  closeTab as closeStageTabOf,
  firstStage,
  focus as focusStage,
  focused,
  follow,
  moved,
  place,
  split as splitStageOf,
  stageColumnLimit,
  type StageColumn,
  type StageSet,
} from '../domain/stage-columns';
import { StageTabs } from './StageTabs';
import {
  EntryDialog,
  NewEntryDialog,
  entryActions,
  actionLabel,
  movedNotice,
  fileManagerName,
  type CreateKind,
  type EntryAction,
  type EntryChange,
  type EntrySpace,
  type Explorer,
} from './EntryActions';
import {
  lineIn,
  lineTarget,
  type SearchShown,
  type SearchTarget,
} from '../editor/search-navigation';
import type { PreviewTarget } from './StagePreview';
import type { PathTarget } from '../domain/path-links';
import { pageFileName, pageFolders } from '../domain/kept-pages';
import type { PathOpener, WrittenPage } from './path-links';
import type { NoteAuthorship, SourceRef } from '../domain/knowledge';
import {
  type ConversationSummary,
  hasUnseen,
  isDamaged,
  type QueuedMessage,
  refuseUnseen,
} from '../domain/conversation';
import {
  conversationRun,
  vaultModelFor,
  vaultModelKey,
  type VaultModels,
} from '../domain/agent-effort';
import { conversationAccess } from '../domain/agent-access';
import { Dialog } from './Dialog';
import {
  AgentColumn,
  type ColumnOwner,
  type ComposerSeed,
  type DockColumn,
  type DockShared,
  type Tab,
} from './AgentColumn';
import {
  DropdownMenuCheckboxItem,
  DropdownMenuDivider,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu';
import { boardStore, SessionBoardFeed, useOwnerStates, type BoardOwner } from './useSessionBoard';
import { boardCards, type SessionCard } from '../domain/session-board';
import { useWindowItems } from './useWindowItems';
import {
  applyLanguage,
  applyMarkdownFont,
  applyPageMargins,
  applyText,
  applyTheme,
  chooseAgentAccess,
  chooseColumnOrder,
  chooseEditorAssistance,
  chooseVaultAgent,
  chooseVaultModels,
  useDeviceSettings,
  chooseWindowItems,
  chooseYourAi,
  currentAgentAccess,
  currentEditorAssistance,
  currentKeptLanes,
  currentVaultAgent,
  currentWindowItems,
  currentYourAi,
  keepLanes,
  keepLastWorkspace,
  resetKeptLanes,
  loadDeviceSettings,
  watchDeviceSettings,
  watchSystemTheme,
  useColumnOrder,
} from './device-settings';
import { useLanguage } from './useLanguage';
import { useChoice } from './useChoice';
import { usePanelLayout } from './usePanelLayout';
import { useColumnRow, type RowColumn } from './useColumnRow';
import {
  agentPane,
  ColumnDrag,
  ColumnGrip,
  columnHandles,
  ColumnPane,
  type ColumnMoves,
} from './columns';
import { baseName, parentPath } from '../domain/paths';
import { t } from '../domain/i18n';
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary';
import {
  Group as PaneGroup,
  Panel as Pane,
  Separator as PaneSeparator,
} from 'react-resizable-panels';
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type Dispatch,
  type DragEvent,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type {
  AgentEvent,
  AgentAccess,
  AgentId,
  AgentInfo,
  CloudConnection,
  Document,
  Entry,
  VaultGroup,
  Space,
  WorkspaceProfile,
  CloudRoot,
} from '../domain/types';
import type { PageReader } from '../domain/web-pages';
import { agentIds } from '../domain/types';
import { windowTitle } from '../domain/window-frame';
import type { SkillProblem, SkillSummary, retirementNotice } from '../domain/skills';
import type { YourAi } from '../domain/you';
import { htmlPreviewPattern, opensInIrori, textFilePattern, viewerKind } from '../domain/viewers';
import { pageExtension } from '../domain/page-embed';
import { broughtChunkBytes } from '../domain/connections';
import { broughtFileLimit, broughtFiles, readDropped, TooManyFiles, type Brought } from './dropped';
const PageEditor = lazy(() =>
  import('./PageEditor').then((module) => ({ default: module.PageEditor })),
);
const CsvPreview = lazy(() =>
  import('./CsvPreview').then((module) => ({ default: module.CsvPreview })),
);
const HtmlFrame = lazy(() =>
  import('./HtmlFrame').then((module) => ({ default: module.HtmlFrame })),
);
const FileViewer = lazy(() =>
  import('./FileViewer').then((module) => ({ default: module.FileViewer })),
);
const OntologyPanel = lazy(() =>
  import('./OntologyPanel').then((module) => ({ default: module.OntologyPanel })),
);
const TerminalPanel = lazy(() => import('./TerminalPanel'));
const StagePreview = lazy(() =>
  import('./StagePreview').then((module) => ({ default: module.StagePreview })),
);
// Panels only some sessions open. Loading them on first use keeps their code,
// and the libraries they alone pull in, out of the first paint. Each keeps its
// own name so the panels below read the same as before.
function lazyView<C extends React.ComponentType<any>>(load: () => Promise<{ default: C }>) {
  const View = lazy(load);
  return function LazyView(props: ComponentProps<C>) {
    return (
      <Suspense fallback={null}>
        <View {...props} />
      </Suspense>
    );
  };
}
const GitPanel = lazyView(() => import('./GitPanel').then((m) => ({ default: m.GitPanel })));
const Connections = lazyView(() =>
  import('./Connections').then((m) => ({ default: m.Connections })),
);
const SearchPanel = lazyView(() =>
  import('./SearchPanel').then((m) => ({ default: m.SearchPanel })),
);
const KnowledgePanel = lazyView(() =>
  import('./KnowledgePanel').then((m) => ({ default: m.KnowledgePanel })),
);
import type { PageEditorHandle } from './PageEditor';
import type { HtmlFrameHandle } from './HtmlFrame';
import { PageTools } from './PageTools';
import type { VersionTaken } from '../editor/own-undo';
import { FindScope, type FindScopeHandle } from './FindBar';
import './layers.css';
import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/core/astryx.css';
import './astryx-tokens.css';
import './tokens.css';
import './style.css';
import './shell.css';
import './stage.css';
import './agent-panel.css';
import './views.css';
import { Home, type HomeDestination } from './Home';
import { RegisterSpace } from './RegisterSpace';
import { SshQuestions, useRemoteHosts } from './RemoteHosts';
import { appIcon } from './branding';
import { Icon } from './Icon';
import { Button, IconButton } from './controls';
import { useResource } from './useResource';
import { useStableFunctions } from './useStableFunctions';
import {
  anyRevision,
  bumpRevision,
  noRevisions,
  runEndScope,
  scopeRevision,
} from '../domain/revisions';
import { BrainPanel, type BrainMode } from './BrainPanel';
import { SchemaEditor, SchemaList, type SchemaTarget } from './SchemaSettings';
import { BrainHome } from './BrainHome';
import { BrainSettings, type VaultSettingsPart } from './BrainSettings';
import { Crumbs, fileCrumbs, NoteInfo, NoteMenu } from './NoteBar';
import { NoteComments, type CommentRequest } from './NoteComments';
import { noteReviewFeedback } from '../../prompts';
import { Backlinks } from './Backlinks';
import { NoteChanges } from './NoteChanges';
import { NoteConflict, NoteGone } from './NoteConflict';
import { Rail } from './Rail';
import { WebPagesLayer, WebPane, type Handed } from './WebPane';
import { Settings } from './Settings';
import { SchemaDialog } from './SchemaDialog';
import { sharedSchemaId } from '../domain/you';
import { Overview } from './Overview';
import { PageFrame } from './PageFrame';
import { SandboxFileView } from './SandboxFileView';
import { SandboxFrame, type OpenedFile } from './SandboxFrame';
import { TaskLogView } from './TaskLogView';
import { placeWords } from './result-place';
import type { CarriedFile } from './sandbox-drag';
import type { PlacedTask, ResultPlace, TaskPlace } from '../domain/task';
import { FilesFrame, type FileOnShow } from './FilesFrame';
import { SessionColumn } from './SessionColumn';
import { YourAiScreen } from './YourAiScreen';
import { useAgentFolderRevision } from './IroriAgentFolder';
import { StatusBar } from './StatusBar';
import { TerminalDrawer, TerminalToggle } from './TerminalDrawer';
import { LaneHeader } from './LaneHeader';
import { LaneTerminal } from './LaneTerminal';
import { OtherLane } from './OtherLane';
import {
  forgetColumn,
  orderColumns,
  placeColumn,
  renameColumn,
  type ColumnKey,
} from '../domain/columns';
import {
  addLane,
  closeLane,
  firstParts,
  keptLanes,
  laneLimit,
  lanesOn,
  lanesToOpen,
  showInLanes,
  vaultDragType,
  type LaneParts,
} from '../domain/lanes';
import { errorText } from './ErrorMessage';
import { useAction } from './useAction';
import { hostEvents } from './host-events';
const host = window.irori;
/** The host marks a file changed meanwhile with `CONFLICT:` for code to tell; a person reads the rest. */
const shownError = (error: unknown) => errorText(error).replace(/^CONFLICT: /, '');
/** What a file that is no longer at its path answers. */
const isGone = (error: unknown) => /\bENOENT\b/.test(errorText(error));
/** How long closing the window waits for the note's save before going on with its draft kept. */
const closingSaveLimit = 10_000;
/**
 * A backlink points at a link on the line, a search hit at matching text and a
 * path in an agent's reply at a whole line; the notice says which.
 */
type Navigation = SearchTarget & { link?: boolean; pointed?: boolean };
/** A place in a file, or how to work it out from the file as read. */
type Jump = Navigation | ((doc: Document) => Navigation | undefined);
function navigationNotice(target: Navigation, shown: SearchShown | undefined) {
  const { line } = target;
  if (shown === 'reached') return t(`${line} 行目に移動しました。`, `Moved to line ${line}.`);
  if (target.pointed)
    return shown
      ? t(`${line} 行目を選択しました。`, `Selected line ${line}.`)
      : t(`${line} 行目を特定できませんでした。`, `Could not locate line ${line}.`);
  const what = t(target.link ? 'リンク' : '一致箇所', target.link ? 'link' : 'matching text');
  if (shown)
    return t(`${line} 行目の${what}を選択しました。`, `Selected the ${what} on line ${line}.`);
  return t(`${what}を特定できませんでした。`, `Could not locate the ${what}.`);
}
/** What leaving the workspace on show, closing tabs or moving one out waits on the person for. */
type Leaving =
  | { kind: 'home' }
  | { kind: 'switch'; tab: WorkspaceTab }
  | {
      kind: 'close';
      tabs: WorkspaceTab[];
      scopes: string[];
      conversations: string[];
      then?: () => void;
    }
  | { kind: 'move'; tab: WorkspaceTab; at?: { x: number; y: number } };
/**
 * What this device was asked to keep of a note beside its file: a `draft`, or none. Until it
 * has, or when it refused, it may hold any of `known`; what else it holds is another window's.
 */
type KeptDraft = {
  draft: NoteDraft | undefined;
  known: NoteDraft[];
  done: Promise<unknown>;
  state: 'asked' | 'stored' | 'refused';
};
const keptAs = (draft?: NoteDraft): KeptDraft => ({
  draft,
  known: draft ? [draft] : [],
  done: Promise.resolve(),
  state: 'stored',
});
/** A run in progress: its space, and its conversation once the host has placed it. */
type LiveRun = { scopeId: string; conversationId?: string; workspaceId?: string };
/** The AI chosen for each brain; a brain not chosen yet starts with the last choice. */
type AgentChoice = { last: AgentId; brains: Record<string, AgentId> };
const agentOf = (choice: AgentChoice, scopeId?: string) =>
  (scopeId && choice.brains[scopeId]) || choice.last;
/**
 * The choices survive a reload of the window, so a conversation a reload stopped
 * is found again with its CLI rather than an empty one with the default CLI.
 */
const agentChoiceKey = 'irori.agentChoice';
function savedAgentChoice(): AgentChoice {
  const known = (value: unknown): value is AgentId => agentIds.includes(value as AgentId);
  try {
    const saved = JSON.parse(sessionStorage.getItem(agentChoiceKey) ?? 'null') as AgentChoice;
    if (known(saved?.last))
      return {
        last: saved.last,
        brains: Object.fromEntries(
          Object.entries(saved.brains ?? {}).filter(([, agent]) => known(agent)),
        ),
      };
  } catch {
    // Storage may be unavailable or hold something else; start with the default.
  }
  return { last: 'codex', brains: {} };
}
/**
 * irori mode's dialogue (ADR 113), by the name its column had (ADR 034): it shows the
 * conversation a dock's first column shows, the irori agent's or a vault's.
 */
const dialogueColumn = 'you';
/** The least room of an agent column and of the web pages in a vault's screen (ADR 102). */
const agentMinimum = 280;
const webMinimum = 320;
/** A column's number: 1 for the first, the dock's or irori mode's dialogue. */
const columnNumber = (columnId: string) =>
  columnId === 'main' || columnId === dialogueColumn ? 1 : Number(columnId);
/**
 * Where a column keeps an owner's conversation and tabs: the first under the
 * owner's key. The irori agent's key names the workspace, so each workspace keeps
 * its own (ADR 017 D4, ADR 034).
 */
/** A task on a page: its log, or with `file` that file of its Sandbox. */
type TaskOnPage = { held: PlacedTask; file?: string };
const slot = (columnId: string, ownerKey: string) =>
  columnNumber(columnId) === 1 ? ownerKey : `${ownerKey}#${columnId}`;
/** The owner's conversations at work: a turn in progress, or a sub-session of it (ADR 114). */
async function loadRunningRows(scopeId: string, workspaceId?: string) {
  const rows = await host.agentConversations(scopeId, workspaceId);
  return rows.filter(
    (row): row is ConversationSummary =>
      !isDamaged(row) && (row.running || !!row.subSessionsAtWork),
  );
}
/**
 * Where a dock column keeps the references it sends: under the vault whose columns
 * it is among, since each vault keeps its own (ADR 021 D2), so another vault's
 * column of the same number starts without them.
 */
const sourcesAt = (columnId: string, scopeId = '') => `${scopeId}#${columnNumber(columnId)}`;
/** A column's open tabs; the conversation on show is always among them. */
function openTabs(tabs: Record<string, Tab[]>, shown: Record<string, Tab>, key: string) {
  const open = tabs[key] ?? [];
  const on = shown[key];
  return on && !open.some((tab) => tab.id === on.id) ? [...open, on] : open;
}
const instructionFileOf = (roots: Listing | undefined, agentId: AgentId) =>
  (agentId === 'claude' ? ['CLAUDE.md', 'AGENTS.md'] : ['AGENTS.md']).find((name) =>
    roots?.entries.some((entry) => entry.path === name),
  );
/** The brain's top-level entries as read, or what went wrong reading them. */
type Listing = { entries: Entry[]; error?: string };
/** A file as the tree lists it; a Markdown file is a note unless told otherwise. */
const fileEntry = (path: string, layer: Entry['layer'], note = /\.md$/i.test(path)): Entry => ({
  path,
  name: baseName(path),
  directory: false,
  note,
  layer,
});
const noEntries: Entry[] = [];
const noConnections: CloudConnection[] = [];
const noSkills: SkillSummary[] = [];
const noRetired: Parameters<typeof retirementNotice>[0][] = [];
const noProblems: SkillProblem[] = [];
const noSources: SourceRef[] = [];
const noGroups: VaultGroup[] = [];

/** What a dock column asks of the window; each identity stays the same across renders. */
interface DockActions {
  report: (error: unknown) => void;
  /** Gives irori mode's dialogue back to the irori agent. */
  showIroriAgent: () => void;
  chooseYour: (choice: ReturnType<typeof currentYourAi>) => void;
  remember: (scopeId: string, agent: AgentId) => void;
  newConversation: (
    scopeId: string,
    key: string,
    agent: AgentId,
    replace?: boolean,
  ) => Promise<string>;
  showConversation: (key: string, id: string, agent: AgentId, replace?: boolean) => void;
  /** A conversation was opened in a task, beside one there. */
  joined: (id: string, task: string) => void;
  closeTab: (key: string, id: string, onNeighbour: (agent: AgentId) => void) => void;
  splitColumn: (after: DockColumn) => void;
  closeColumn: (column: DockColumn) => void;
  createYou: () => Promise<void>;
  /** The workspace chose another folder for the irori agent, or the default again. */
  youFolderChanged: () => void;
  /** Opens the irori agent's screen: its folder, Schema and the vaults' sub-agents. */
  showYou: () => void;
  setShown: Dispatch<SetStateAction<Record<string, Tab>>>;
  setTabs: Dispatch<SetStateAction<Record<string, Tab[]>>>;
  setSources: Dispatch<SetStateAction<Record<string, SourceRef[]>>>;
  setColumns: Dispatch<SetStateAction<DockColumn[]>>;
  setModelChoice: Dispatch<SetStateAction<Record<string, string>>>;
  setEffortChoice: Dispatch<SetStateAction<Record<string, string>>>;
  setAccessChoice: Dispatch<SetStateAction<Record<string, AgentAccess>>>;
  setColumnStatus: Dispatch<SetStateAction<Record<string, { sending: boolean; queued: number }>>>;
}

/**
 * One column of the dock with what the window knows about it. Memoised on that
 * data, so the editor's keystrokes (which change none of it) leave the column,
 * its log and its composer as they are.
 */
const DockColumnView = memo(function DockColumnView({
  column,
  owner,
  shared,
  active,
  you,
  shown,
  tabs,
  agentChoice,
  yourChoice,
  accessChoice,
  preferredAccess,
  vaultModels,
  modelChoice,
  effortChoice,
  skills,
  skillsRetired,
  skillProblems,
  roots,
  sources,
  vaultAgent,
  workspaceScopeIds,
  workspaceId,
  yourKey,
  canSplit = true,
  alone = false,
  seed,
  act,
}: {
  column: DockColumn;
  owner: ColumnOwner;
  shared: DockShared;
  active?: Space;
  you?: YourAi;
  shown: Record<string, Tab>;
  tabs: Record<string, Tab[]>;
  agentChoice: AgentChoice;
  yourChoice: ReturnType<typeof currentYourAi>;
  /** The access the person chose for each conversation, by its id. */
  accessChoice: Record<string, AgentAccess>;
  /** The access a new conversation starts in, from the settings. */
  preferredAccess: AgentAccess;
  /** What a new conversation of each vault's CLI starts with, by `scopeId:agent`. */
  vaultModels: VaultModels;
  /** The model and level the person chose for each conversation, by its id. */
  modelChoice: Record<string, string>;
  effortChoice: Record<string, string>;
  skills: SkillSummary[];
  skillsRetired: Parameters<typeof retirementNotice>[0][];
  skillProblems: SkillProblem[];
  roots?: Listing;
  sources: SourceRef[];
  vaultAgent: boolean;
  workspaceScopeIds: string[];
  workspaceId?: string;
  /** The irori agent's key in this workspace: its id and the workspace's. */
  yourKey?: string;
  /** Another column fits beside this one. */
  canSplit?: boolean;
  /** The dock's only column: closing it closes the dock. */
  alone?: boolean;
  /** A one-time request to place words in the composer. */
  seed?: ComposerSeed;
  act: DockActions;
}) {
  const irori = owner === 'irori';
  const inDialogue = column.id === dialogueColumn;
  const scopeId = irori ? you?.id : active?.scopeId;
  const ownerKey = irori ? yourKey : active?.scopeId;
  const key = scopeId && ownerKey ? slot(column.id, ownerKey) : '';
  const target = key ? shown[key] : undefined;
  const columnAgent =
    target?.agent ?? (irori ? yourChoice.agent : agentOf(agentChoice, active?.scopeId));
  // The conversation on show keeps its own access (ADR 009); the column holds none.
  const accessChosen = target ? accessChoice[target.id] : undefined;
  const vaultChoice = active && vaultModelFor(vaultModels, active.scopeId, columnAgent);
  const startModel = irori ? yourChoice.models[columnAgent] : vaultChoice?.model;
  const startEffort = irori ? yourChoice.efforts?.[columnAgent] : vaultChoice?.effort;
  const start = useMemo(
    () => ({ model: startModel || undefined, effort: startEffort || undefined }),
    [startModel, startEffort],
  );
  const rememberAgent = (next: AgentId) => {
    if (irori) act.chooseYour({ ...yourChoice, agent: next });
    else if (active) act.remember(active.scopeId, next);
  };
  const rememberModel = (model: string, effort: string) => {
    if (!active) return;
    void chooseVaultModels({
      [vaultModelKey(active.scopeId, columnAgent)]: {
        recent: { model: model || undefined, effort: effort || undefined },
      },
    }).catch(act.report);
  };
  const dockColumn = useMemo(() => ({ ...column, owner }), [column, owner]);
  return (
    <AgentColumn
      column={dockColumn}
      number={columnNumber(column.id)}
      shared={shared}
      space={irori ? undefined : active}
      you={you}
      brains={workspaceScopeIds}
      defaultCenterId={inDialogue ? undefined : active?.scopeId}
      workspaceId={workspaceId}
      target={target}
      tabs={key ? openTabs(tabs, shown, key) : noTabs}
      agent={columnAgent}
      modelChoice={target ? modelChoice[target.id] : undefined}
      effortChoice={target ? effortChoice[target.id] : undefined}
      startWith={start}
      accessChoice={accessChosen}
      preferredAccess={preferredAccess}
      skills={irori ? noSkills : skills}
      skillsRetired={irori ? noRetired : skillsRetired}
      skillProblems={irori ? noProblems : skillProblems}
      instructionFile={irori ? undefined : instructionFileOf(roots, columnAgent)}
      sources={sources}
      // The dialogue shows a vault's agent for one of its sessions; its mark leads back.
      ownerChoice={inDialogue ? !irori : vaultAgent}
      vaultAgentName={agentWord(active)}
      closesDock={alone}
      canSplit={canSplit}
      seed={seed}
      onShowSchema={inDialogue ? act.showYou : undefined}
      // The conversation owns its selection. A new one follows the most recent
      // pair unless the vault has a fixed choice for this CLI (ADR 059 D2).
      onModel={(next, effort) => {
        if (target) act.setModelChoice((all) => ({ ...all, [target.id]: next }));
        if (irori) {
          const models = { ...yourChoice.models };
          if (next) models[columnAgent] = next;
          else delete models[columnAgent];
          act.chooseYour({ ...yourChoice, models });
        } else rememberModel(next, effort);
      }}
      onEffort={(next, model) => {
        if (target) act.setEffortChoice((all) => ({ ...all, [target.id]: next }));
        if (irori) {
          const efforts = { ...yourChoice.efforts };
          if (next) efforts[columnAgent] = next;
          else delete efforts[columnAgent];
          act.chooseYour({ ...yourChoice, efforts });
        } else if (model !== undefined) rememberModel(model, next);
      }}
      onUnbegun={(id) => {
        act.setModelChoice((all) => (id in all ? all : { ...all, [id]: start.model ?? '' }));
        act.setEffortChoice((all) => (id in all ? all : { ...all, [id]: start.effort ?? '' }));
      }}
      onAccess={(value) => {
        if (target) act.setAccessChoice((all) => ({ ...all, [target.id]: value }));
      }}
      onAgent={async (next, replace) => {
        if (!scopeId) return;
        rememberAgent(next);
        // Another CLI is another conversation (ADR 017 D2).
        await act.newConversation(scopeId, key, next, replace);
      }}
      onPick={(tab) => {
        if (!key) return;
        if (irori && columnNumber(column.id) === 1 && tab.agent !== yourChoice.agent)
          act.chooseYour({ ...yourChoice, agent: tab.agent });
        act.setShown((all) => (all[key] ? all : { ...all, [key]: tab }));
      }}
      onShow={(tab, replace) => {
        if (!key) return;
        rememberAgent(tab.agent);
        act.showConversation(key, tab.id, tab.agent, replace);
      }}
      onCloseTab={(id) => key && act.closeTab(key, id, rememberAgent)}
      onNew={async (replace) =>
        scopeId ? act.newConversation(scopeId, key, columnAgent, replace) : undefined
      }
      onJoin={async (task) => {
        if (!scopeId) return;
        const id = await host.createTaskConversation(scopeId, columnAgent, task, workspaceId);
        act.joined(id, task);
        act.showConversation(key, id, columnAgent);
        return id;
      }}
      onDeleted={(id) => {
        if (!key) return;
        act.setTabs((all) => ({
          ...all,
          [key]: (all[key] ?? []).filter((tab) => tab.id !== id),
        }));
        // The column shows the owner's next conversation, or a new one.
        if (shown[key]?.id === id) act.setShown(({ [key]: _, ...rest }) => rest);
      }}
      onSources={(update) => {
        const at = sourcesAt(column.id, active?.scopeId);
        act.setSources((all) => ({ ...all, [at]: update(all[at] ?? []) }));
      }}
      onOwner={(next) =>
        inDialogue
          ? act.showIroriAgent()
          : act.setColumns((all) =>
              all.map((item) => (item.id === column.id ? { ...item, owner: next } : item)),
            )
      }
      // irori mode has one dialogue, which is always there.
      onSplit={inDialogue ? undefined : () => act.splitColumn({ ...column, owner })}
      onClose={inDialogue ? undefined : () => act.closeColumn(column)}
      onStatus={(status) =>
        act.setColumnStatus((all) =>
          all[column.id]?.sending === status.sending && all[column.id]?.queued === status.queued
            ? all
            : { ...all, [column.id]: status },
        )
      }
      onCreateYou={act.createYou}
      onYouFolderChanged={act.youFolderChanged}
    />
  );
});
const noTabs: Tab[] = [];
const firstColumns: DockColumn[] = [{ id: 'main', owner: 'vault' }];
const iroriDialogue: DockColumn = { id: dialogueColumn, owner: 'irori' };
const vaultDialogue: DockColumn = { id: dialogueColumn, owner: 'vault' };

/** The skills of a vault's agent, and what is wrong with the packages that were not read. */
function useVaultSkills(space: Space | undefined, online: boolean, refresh: number) {
  const read = useResource(() => host.skills(space!.scopeId), [space?.scopeId], {
    enabled: !!space && online,
    refresh,
  });
  const problems = useMemo(
    () =>
      read.error
        ? [{ directory: '.agents/skills', message: read.error }]
        : (read.data?.problems ?? noProblems),
    [read.error, read.data],
  );
  return {
    skills: read.data?.skills ?? noSkills,
    retired: read.data?.retired ?? noRetired,
    problems,
  };
}
function App() {
  // Interface text is chosen while rendering, so a language change re-renders
  // the whole tree from here; component state, drafts and the editor are kept.
  // The memoised islands and the elements memoised below take the language as a
  // dependency, since nothing else about them changes with it.
  const language = useLanguage();
  const [savingAssistance, setSavingAssistance] = useState(false);
  const [editorAssistance, chooseAssistance] = useChoice(
    currentEditorAssistance,
    (next: boolean) => {
      setSavingAssistance(true);
      return chooseEditorAssistance(next).finally(() => setSavingAssistance(false));
    },
    (error) => report(error),
  );
  const {
    busy: creatingNote,
    error: noteCreationError,
    setError: setNoteCreationError,
    run: createNote,
  } = useAction();
  // An editable connected folder the next note goes into, instead of the active KB.
  const [cloudNoteTarget, setCloudNoteTarget] = useState<{ scopeId: string; directory: string }>();
  // A file or folder of knowledge or an editable connected folder being renamed, moved or deleted.
  // The selection toolbar's request to comment beside the selected passage.
  const [commentRequest, setCommentRequest] = useState<CommentRequest>();
  const [entryAction, setEntryAction] = useState<{
    space: EntrySpace;
    entry: Entry;
    action: EntryAction;
  }>();
  // What irori's clipboard holds: an entry to copy, or to move when cut, and the
  // text its copy put on the system's clipboard, which tells a later copy elsewhere apart.
  const [clipped, setClipped] = useState<{
    scopeId: string;
    entry: Entry;
    cut: boolean;
    text?: string;
  }>();
  // The file input behind "Add files…", and the folder the chosen files go into.
  const picker = useRef<HTMLInputElement>(null);
  const picking = useRef<{ space: Space; directory: string }>(undefined);
  // A new empty file or folder being named, in the folder it goes into.
  const [newEntry, setNewEntry] = useState<{
    scopeId: string;
    directory: string;
    kind: 'file' | 'folder';
  }>();
  const [workspace, setWorkspace] = useState<WorkspaceProfile>(),
    [startup, setStartup] = useState(true);
  // Changes of the vault groups made here, counted: only the latest one's answer is taken.
  const groupChanges = useRef(0);
  // The workspaces open as tabs, by each tab's key, and where each was left: its level,
  // vault and note. A workspace may be open in several tabs (ADR 067); `shownTab` is the
  // key of the one on show, or of the last one on show while the home is.
  const [workspaceTabs, setWorkspaceTabs] = useState<WorkspaceTab[]>([]);
  const [shownTab, setShownTab] = useState<string>();
  const tabViews = useRef<Record<string, TabPlace>>({});
  // Tabs dragged out to another window (ADR 063, 064): each stays here, and cannot be
  // shown or closed, until that window shows it.
  const [movingTabs, setMovingTabs] = useState<string[]>([]);
  // A tab dragged out of another window that this window was opened to show, or that was
  // let go on its tabs `x` across it (ADR 064).
  const [arriving, setArriving] = useState<{
    profile: WorkspaceProfile;
    place?: TabPlace;
    x?: number;
  }>();
  // A tab dragged out of another window, over this window's tabs: where it would join them.
  const [tabOver, setTabOver] = useState<{ index: number; name: string }>();
  useEffect(() => {
    if (workspace) setWorkspaceTabs((all) => replaceTab(all, workspace));
  }, [workspace]);
  // The page's title is the window's, so the system's lists of windows tell them apart.
  useEffect(() => {
    document.title = windowTitle(startup ? undefined : workspace?.name);
  }, [startup, workspace?.name]);
  // irori's other windows and their tabs (ADR 051): what they have open stays open.
  const [otherTabs, setOtherTabs] = useState<OpenTab[]>([]);
  useEffect(() => {
    void host.windowTabs(workspaceTabs.map(({ id, scopeIds }) => ({ id, scopeIds }))).catch(report);
  }, [workspaceTabs]);
  const [connectionsOpen, setConnectionsOpen] = useState(false),
    [connecting, setConnecting] = useState(false);
  // Every Schema from the settings, open on the owner they chose: the shared one,
  // the irori agent's or a vault's (ADR 027).
  const [schemaOpen, setSchemaOpen] = useState<{ owner: string; leave: () => void }>();
  const [connectionTarget, setConnectionTarget] = useState<CloudRoot>();
  // The brain panel shows its files or, in place of them, its changes.
  const [brainMode, setBrainMode] = useState<BrainMode>('files');
  const gitOpen = brainMode === 'changes';
  const [brainSettings, setBrainSettings] = useState<boolean | VaultSettingsPart>(false);
  const [noteAction, setNoteAction] = useState<NoteAction>();
  const [gitReview, setGitReview] = useState(false);
  const [gitBusy, setGitBusy] = useState(false);
  const [gitDetailTarget, setGitDetailTarget] = useState<HTMLDivElement | null>(null);
  // What the stage shows: the note, the brain's home, its graph, its materials or a Schema
  // setting.
  const [view, setView] = useState<'note' | 'home' | 'graph' | 'records' | 'schema' | 'task'>(
    'note',
  );
  const [schemaTarget, setSchemaTarget] = useState<SchemaTarget & { scopeId: string }>();
  const [searchOpen, setSearchOpen] = useState(false);
  // The palette opened from the Overview searches every brain.
  const [searchAll, setSearchAll] = useState(false);
  // irori mode, the routines, one vault, or the irori agent's Schema.
  const [level, setLevel] = useState<'overview' | 'routines' | 'brain' | 'you'>('brain');
  const levelNow = useRef(level);
  levelNow.current = level;
  // Moving between irori mode and a vault is a zoom: irori mode grows away while the
  // vault's islands settle in, and back.
  const [scene, setScene] = useState<{
    leaving: 'overview' | 'brain';
  }>();
  const sceneTimer = useRef<number | undefined>(undefined);
  function goToLevel(next: typeof level) {
    const from = levelNow.current;
    if (from === next) return;
    window.clearTimeout(sceneTimer.current);
    const moving = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (moving && from === 'overview' && next === 'brain') {
      setScene({ leaving: 'overview' });
      sceneTimer.current = window.setTimeout(() => setScene(undefined), 560);
    } else if (moving && from === 'brain' && next === 'overview') {
      setScene({ leaving: 'brain' });
      sceneTimer.current = window.setTimeout(() => setScene(undefined), 480);
    } else setScene(undefined);
    levelNow.current = next;
    setLevel(next);
  }
  // What irori mode's right frame shows, closed without one, and the file read in it
  // (ADR 068, ADR 113); each place to look at counts up.
  const [iroriFrame, setIroriFrame] = useState<IroriFrame>();
  const [iroriFile, setIroriFile] = useState<FileOnShow>();
  // A task's log, or a file of a Sandbox no vault shows, in place of a file there.
  const [taskView, setTaskView] = useState<TaskOnPage>();
  const [iroriTask, setIroriTask] = useState<TaskOnPage>();
  // The agent column each vault's person was last in: the frame shows its Sandbox.
  const [usedColumns, setUsedColumns] = useState<Record<string, string>>({});
  const fileTargets = useRef(0);
  const [trashOpen, setTrashOpen] = useState(false);
  const [searchTarget, setSearchTarget] = useState<Navigation>();
  // The status line saying which passage a search or a link selected, while it still does.
  const jumpNotice = useRef('');
  const [changesOpen, setChangesOpen] = useState(false);
  // One file's opening snapshot survives that file's automatic saves.
  const openingText = useRef('');

  // The references each dock column sends with its next instruction, by `sourcesAt`.
  const [sources, setSources] = useState<Record<string, SourceRef[]>>({});
  /** Applies a change to every column's references: a moved file follows, a deleted one leaves. */
  function updateSources(update: (all: SourceRef[]) => SourceRef[]) {
    setSources((all) =>
      Object.fromEntries(Object.entries(all).map(([column, refs]) => [column, update(refs)])),
    );
  }
  // The vaults whose terminal is open, each at the foot of the lane that shows it (ADR 089 D6).
  const [terminalIds, setTerminalIds] = useState<string[]>([]);
  const terminalsOpen = terminalIds.length > 0;
  // Each terminal renders once into its own element, which moves to its lane's foot.
  const terminalNodes = useRef(new Map<string, HTMLDivElement>());
  const terminalParking = useRef<HTMLDivElement>(null);
  function terminalNode(scopeId: string) {
    let node = terminalNodes.current.get(scopeId);
    if (!node) {
      node = document.createElement('div');
      node.className = 'terminal-node';
      terminalNodes.current.set(scopeId, node);
    }
    return node;
  }
  function toggleTerminalIn(scopeId: string, open?: boolean) {
    setTerminalIds((ids) => {
      const shown = ids.includes(scopeId);
      if (open ?? !shown) return shown ? ids : [...ids, scopeId];
      return ids.filter((id) => id !== scopeId);
    });
  }
  // A terminal no lane shows waits out of sight; a closed one's element goes.
  useLayoutEffect(() => {
    for (const [scopeId, node] of terminalNodes.current) {
      if (!terminalIds.includes(scopeId)) {
        node.remove();
        terminalNodes.current.delete(scopeId);
      } else if (!node.isConnected) terminalParking.current?.appendChild(node);
    }
  });
  // irori mode's own terminal, in the irori agent's folder; a vault's opens in its stage.
  const [iroriTerminal, setIroriTerminal] = useState(false);
  // Leaving the workspace on show asks first while its terminals are open; closing a
  // tab asks while its agents run. Agents of a tab left open go on running.
  const [leaving, setLeaving] = useState<Leaving>(),
    [goingHome, setGoingHome] = useState(false);
  const [spaces, setSpaces] = useState<Space[]>([]),
    [active, setActive] = useState<Space>(),
    [doc, setDoc] = useState<Document>(),
    [buffer, setBuffer] = useState('');
  // The vaults as last read, for a workspace opened right after a vault was added: the
  // render that asked for it was made before the vault was listed.
  const spacesNow = useRef(spaces);
  spacesNow.current = spaces;
  // The host's file changes, counted per vault: a change in one leaves the others' views as they are.
  const [revisions, setRevisions] = useState(noRevisions),
    [editorKey, setEditorKey] = useState(0),
    [mode, setMode] = useState<'rich' | 'source' | 'table' | 'preview'>('rich'),
    [external, setExternal] = useState<Document>(),
    // The version a restored draft was written on, while it stands over another one.
    [writtenOn, setWrittenOn] = useState<string>(),
    // Counts the versions of notes shown: one from outside comes into the editor that is there.
    [versions, setVersions] = useState(0);
  // Each vault's stage columns and their tabs (ADR 052). The focused column's file on
  // show is `doc`; the other columns show theirs as read.
  const [stages, setStages] = useState<Record<string, StageSet>>({});
  const stageSet = (active && stages[active.scopeId]) || firstStage;
  // The vault on show as of the last render or switch, for reads that finish later.
  const activeNow = useRef(active?.scopeId);
  activeNow.current = active?.scopeId;
  // What the views of the vault on show, and of the open note's vault, follow.
  const revision = scopeRevision(revisions, active?.scopeId);
  const docRevision = scopeRevision(revisions, doc?.scopeId);
  // The pages the open note's links name, which they read as mentions of.
  const mentions = useMentions(doc?.cloud ? undefined : doc?.scopeId, doc?.path);
  const [error, setError] = useState(''),
    [status, setStatus] = useState(''),
    [panel, setPanel] = useState(true),
    // Each brain keeps the AI chosen for it; a brain not chosen yet starts with the last choice.
    [agentChoice, setAgentChoice] = useState<AgentChoice>(savedAgentChoice),
    [infos, setInfos] = useState<AgentInfo[]>([]);
  // The workspace's brains in the order its owner chose.
  const workspaceSpaces = useMemo(
    () =>
      (workspace?.scopeIds ?? []).flatMap((id) => spaces.filter((space) => space.scopeId === id)),
    [workspace?.scopeIds, spaces],
  );
  const workspaceScopeIds = useMemo(
    () => workspaceSpaces.map((space) => space.scopeId),
    [workspaceSpaces],
  );
  const agentFor = (scopeId?: string) => agentOf(agentChoice, scopeId);
  // Each vault's own agent and its Schema layer are optional (ADR 021).
  const [vaultAgent, chooseVault] = useChoice(currentVaultAgent, chooseVaultAgent, (error) =>
    report(error),
  );
  const [schemaFiles, setSchemaFiles] = useState(false);
  const schemaView: SchemaView = !vaultAgent ? 'off' : schemaFiles ? 'files' : 'settings';
  // The access a new vault agent conversation starts in (ADR 009): standard unless
  // the person chose full access in the settings. A conversation keeps its own.
  const [agentAccess, chooseAccess] = useChoice(currentAgentAccess, chooseAgentAccess, (error) =>
    report(error),
  );
  // The agent dock's columns (ADR 021), kept per vault while irori runs, as the vault's
  // conversations and tabs in them are: another vault, Container or Corpus shows its
  // own, in this workspace or another. The first stays while the dock is open; a column
  // shows the irori agent while the vault agent is off.
  const [columnSets, setColumnSets] = useState<Record<string, DockColumn[]>>({});
  const columns = columnSets[active?.scopeId ?? ''] ?? firstColumns;
  /** Changes the dock's columns of a vault, the one on show unless another is named. */
  function setColumns(update: SetStateAction<DockColumn[]>, scopeId = active?.scopeId ?? '') {
    setColumnSets((all) => {
      const before = all[scopeId] ?? firstColumns;
      return { ...all, [scopeId]: typeof update === 'function' ? update(before) : update };
    });
  }
  const ownerOf = (column: DockColumn): ColumnOwner => (vaultAgent ? column.owner : 'irori');
  // The conversation each column shows per owner, with its CLI (ADR 017 D4). An owner
  // not in it shows the host's pick: the one running, queued longest, or its latest.
  const [shown, setShown] = useState<Record<string, Tab>>({});
  const shownHere = active ? shown[active.scopeId] : undefined;
  const agent = shownHere?.agent ?? agentFor(active?.scopeId);
  useEffect(() => {
    try {
      sessionStorage.setItem(agentChoiceKey, JSON.stringify(agentChoice));
    } catch {
      // Without storage a reload starts with the default again.
    }
  }, [agentChoice]);
  function remember(scopeId: string, next: AgentId) {
    setAgentChoice((choice) => ({ last: next, brains: { ...choice.brains, [scopeId]: next } }));
  }
  // The conversations a column keeps open as tabs, as Claudian does (ADR 020): the
  // one on show is always among them, and the others may run meanwhile.
  const [tabs, setTabs] = useState<Record<string, Tab[]>>({});
  const tabsOf = (key: string) => openTabs(tabs, shown, key);
  /**
   * Shows a conversation in a column's tabs: in its own tab when it has one, else
   * in a new tab, or with `replace` in place of the conversation on show.
   */
  function showConversation(key: string, id: string, next: AgentId, replace = false) {
    const previous = shown[key];
    setShown((all) => ({ ...all, [key]: { id, agent: next } }));
    setTabs((all) => {
      let open = all[key] ?? [];
      if (previous && !open.some((tab) => tab.id === previous.id)) open = [...open, previous];
      if (!open.some((tab) => tab.id === id)) {
        const tab = { id, agent: next };
        const at = replace && previous ? open.findIndex((item) => item.id === previous.id) : -1;
        open = at < 0 ? [...open, tab] : open.map((item, index) => (index === at ? tab : item));
      }
      return { ...all, [key]: open };
    });
  }
  /** Closes a tab; the run of a conversation never stops with it, so a running one keeps its tab. */
  function closeTab(key: string, id: string, onNeighbour: (agent: AgentId) => void) {
    const open = tabsOf(key);
    const rest = open.filter((tab) => tab.id !== id);
    setTabs((all) => ({ ...all, [key]: rest }));
    if (shown[key]?.id !== id) return;
    const neighbour =
      rest[
        Math.min(
          open.findIndex((tab) => tab.id === id),
          rest.length - 1,
        )
      ];
    if (neighbour) {
      onNeighbour(neighbour.agent);
      setShown((all) => ({ ...all, [key]: neighbour }));
    } else setShown(({ [key]: _, ...others }) => others);
  }
  /**
   * Starts an empty conversation for the owner; nothing is kept before its first
   * instruction. With `replace` it takes the place of the conversation on show.
   */
  async function newConversation(scopeId: string, key: string, next: AgentId, replace = false) {
    const id = await host.createConversation(scopeId, next, workspace?.id);
    showConversation(key, id, next, replace);
    return id;
  }
  // The model and thinking level the person chose for a conversation, by its id
  // ('' for the CLI's own): each conversation keeps its own, as it keeps its
  // access, and one not chosen for runs with what its last run used (ADR 059 D2).
  const [modelChoice, setModelChoice] = useState<Record<string, string>>({});
  const [effortChoice, setEffortChoice] = useState<Record<string, string>>({});
  // Routine steps and sends from outside the composer use the same defaults.
  const { vaultModels } = useDeviceSettings();
  const modelFor = (scopeId: string, agentId: AgentId) =>
    vaultModelFor(vaultModels, scopeId, agentId).model;
  const effortFor = (scopeId: string, agentId: AgentId) =>
    vaultModelFor(vaultModels, scopeId, agentId).effort;
  /** The model and level a send to a conversation runs with (none: a new one). */
  const runOf = (
    id: string | undefined,
    summary: ConversationSummary | undefined,
    model?: string,
    effort?: string,
  ) => {
    if (!id) return { model, effort };
    const last = (value?: string | null) => ({ begun: !!summary, value });
    return {
      model: conversationRun(modelChoice[id], last(summary?.model), model) || undefined,
      effort: conversationRun(effortChoice[id], last(summary?.effort), effort) || undefined,
    };
  };
  // Your AI's CLI and models are kept on the device.
  const [yourChoice, chooseYour] = useChoice(currentYourAi, chooseYourAi, (error) => report(error));
  // The access the person chose for a conversation, by its id: every send to it
  // keeps that access, wherever it is sent from. A conversation not chosen for
  // runs with what its last run used, a new one in the standard access.
  const [accessChoice, setAccessChoice] = useState<Record<string, AgentAccess>>({});
  // The first column and a vault's dock share a tab, including its choice before the first send.
  const [centerChoice, setCenterChoice] = useState<Record<string, string>>({});
  // Runs in progress by id, and sends on their way to the host by conversation (by
  // space when none is named). An owner's conversations run side by side (ADR 020),
  // so a space is running while any of its runs is.
  const [liveRuns, setLiveRuns] = useState<Record<string, LiveRun>>({}),
    [starting, setStarting] = useState<Record<string, string>>({}),
    [waitingScopes, setWaitingScopes] = useState<string[]>([]),
    [waitingRuns, setWaitingRuns] = useState<string[]>([]);
  const runningScopes = useMemo(
    () => [
      ...new Set([
        ...Object.values(liveRuns).map((run) => run.scopeId),
        ...Object.values(starting),
      ]),
    ],
    [liveRuns, starting],
  );
  const activity = useMemo(
    () => tabActivity(runningScopes, waitingScopes, liveRuns, waitingRuns),
    [runningScopes, waitingScopes, liveRuns, waitingRuns],
  );
  const runningConversations = useMemo(
    () =>
      new Set([
        ...Object.values(liveRuns).flatMap((run) =>
          run.conversationId ? [run.conversationId] : [],
        ),
        ...Object.keys(starting),
      ]),
    [liveRuns, starting],
  );
  const runningNow = useRef(runningConversations);
  runningNow.current = runningConversations;
  // Runs whose end has come, so a late start reply cannot mark them running again.
  const endedRuns = useRef(new Set<string>());
  const [skillRevision, setSkillRevision] = useState(0);
  const [authorship, setAuthorship] = useState<NoteAuthorship>();
  const remoteHosts = useRemoteHosts().hosts;
  // The vault panel owns connection errors. Only a reachable host can tell a
  // broken skill package or note declaration from an offline vault, and the
  // vault's reads start again once its host connects.
  const online = (space?: Space) =>
    !space?.host ||
    !!remoteHosts?.some((item) => item.id === space.host?.id && item.state === 'connected');
  const vaultOnline = online(active);
  const vaultSkills = useVaultSkills(active, vaultOnline, skillRevision);
  const notesRead = useResource(() => host.notesDeclaration(active!.scopeId), [active?.scopeId], {
    enabled: !!active && hasLayer(active, 'Knowledge_Base') && vaultOnline,
    refresh: revision,
  });
  const notesDeclared = notesRead.error ? undefined : notesRead.data?.fields;
  const noteIssues = active && notesDeclared ? noteProblems(active, notesDeclared) : undefined;
  const noteIssue =
    notesRead.error || noteIssues?.directory || noteIssues?.daily || noteIssues?.template;
  const noteWarning = noteIssue && `${notesDeclarationFile} — ${noteIssue}`;
  const dailyAvailable = !!notesDeclared?.daily && !noteIssues?.daily && !noteIssues?.template;
  // The open page's declared properties and the person's actor id (ADR 015), read
  // again whenever a note is loaded so an edited declaration takes effect.
  const propertiesRead = useResource(() => host.pageProperties(doc!.scopeId), [doc?.scopeId], {
    enabled: !!doc && !doc.cloud,
    refresh: versions,
  });
  // The brain's top level, shared by its three sections and the vault agent's Schema line.
  const rootsRead = useResource(() => host.entries(active!.scopeId, ''), [active?.scopeId], {
    enabled: !!active,
    refresh: revision,
  });
  const roots = useMemo<Listing | undefined>(
    () =>
      rootsRead.data || rootsRead.error
        ? { entries: rootsRead.data ?? noEntries, error: rootsRead.error }
        : undefined,
    [rootsRead.data, rootsRead.error],
  );
  // The branch and changes shown beside the brain; Git itself reads without locking.
  const gitRead = useResource(() => host.gitStatus(active!.scopeId), [active?.scopeId], {
    enabled: !!active,
    refresh: revision,
  });
  // A connected folder's link can go away without file events, so it is polled. A vault on
  // an SSH host is not: a poll would sign in to its host again and again while it is away,
  // and its host tells of its connections' changes (ADR 083).
  const connectionsRead = useResource(
    () => host.cloudConnections(active!.scopeId),
    [active?.scopeId],
    {
      enabled: !!active && !startup,
      refresh: revision,
      interval: active?.host ? undefined : 5000,
    },
  );
  const connections = connectionsRead.data ?? noConnections;
  // Vault lanes (ADR 089): the vaults shown side by side, left to right, the focused
  // one's being the vault on show. One lane is the vault on show alone.
  const [laneIds, setLaneIds] = useState<string[]>();
  const lanes = useMemo(
    () => lanesOn(laneIds, active?.scopeId, workspaceScopeIds),
    [laneIds, active?.scopeId, workspaceScopeIds],
  );
  // What each lane beside the focused one shows of its vault; the focused lane's are
  // the window's folds, kept here while another lane has the focus.
  const [laneParts, setLaneParts] = useState<Record<string, LaneParts>>({});
  // The workspace on show keeps its lanes on this device, to open with them again.
  useEffect(() => {
    if (startup || !workspace || !active) return;
    keepLanes(workspace.id, keptLanes(lanes, active.scopeId, laneParts));
  }, [startup, workspace?.id, lanes, active?.scopeId, laneParts]);
  const lanesElement = useRef<HTMLDivElement>(null);
  // A vault dragged from the rail, and where it would open as a lane.
  const [draggedVault, setDraggedVault] = useState<string>();
  const [laneDrop, setLaneDrop] = useState<{
    lane: string;
    side: 'left' | 'right';
    left: number;
    width: number;
  }>();
  // A vault that comes on show without a lane takes the focused lane's place.
  const shownBefore = useRef<string>(undefined);
  useEffect(() => {
    // A switch passes through no vault on show; the one before it is the one that was.
    if (!active) return;
    const before = shownBefore.current;
    shownBefore.current = active.scopeId;
    if (laneIds && laneIds.length > 1 && before !== active.scopeId)
      setLaneIds(showInLanes(laneIds, before, active.scopeId));
  }, [active?.scopeId]);
  // A move across vaults waits for the person while links would break.
  const [vaultMove, setVaultMove] = useState<{
    from: Space;
    entry: Entry;
    to: Space;
    directory: string;
    links: number;
    incomplete: boolean;
  }>();
  const defaultNoteDirectory = noteFolder(
    active ?? {},
    noteIssues?.directory ? undefined : notesDeclared?.newNoteDirectory,
  );
  // The first dock column shows this draft; the app only writes and flushes it.
  const composer = useDraft(
    active ? { scopeId: active.scopeId, kind: 'composer', agent } : null,
    active?.root,
    { watch: false },
  );
  function setPrompt(value: string | ((previous: string) => string)) {
    composer.setText(typeof value === 'function' ? value(composer.snapshot().text) : value);
  }
  // What each dock column reports: a send under way, and its conversation's queue.
  const [columnStatus, setColumnStatus] = useState<
    Record<string, { sending: boolean; queued: number }>
  >({});
  const sending = Object.values(columnStatus).some((status) => status.sending);
  // Back from irori mode, the columns read their conversations again: its dialogue may
  // have sent to them, queued for them or answered them meanwhile.
  const [reload, setReload] = useState(0);
  const shownLevel = useRef(level);
  useEffect(() => {
    if (
      (shownLevel.current === 'overview' || shownLevel.current === 'routines') &&
      level === 'brain'
    )
      setReload((value) => value + 1);
    shownLevel.current = level;
  }, [level]);
  // An owner's queues changed outside its columns; those showing them read them again.
  const [queueSignal, setQueueSignal] = useState<DockShared['queueSignal']>({ n: 0 });
  // Conversations on show in a column: their queues are the column's to send.
  const displayed = useRef(new Map<string, number>());
  function display(conversationId: string) {
    const all = displayed.current;
    all.set(conversationId, (all.get(conversationId) ?? 0) + 1);
    return () => {
      const left = (all.get(conversationId) ?? 1) - 1;
      if (left) all.set(conversationId, left);
      else all.delete(conversationId);
    };
  }
  // Conversations whose next queued instruction is being sent, so it is sent once.
  const draining = useRef(new Set<string>());
  const [add, setAdd] = useState(false),
    [noteName, setNoteName] = useState(''),
    [noteDirectory, setNoteDirectory] = useState<string>(),
    [noteScopeId, setNoteScopeId] = useState<string>(),
    // The type a new page starts from; undefined until chosen, '' for a note without one.
    [noteType, setNoteType] = useState<string>(),
    [newNote, setNewNote] = useState(false);
  const newNoteScope = noteScopeId ?? active?.scopeId;
  const waitingForNotes = !cloudNoteTarget && noteDirectory === undefined && notesRead.loading;
  // The types the vault declares, offered when a note is created there (ADR 015 D6).
  const newNoteDeclared = useResource(() => host.pageProperties(newNoteScope!), [newNoteScope], {
    enabled: !!newNoteScope && newNote,
  });
  const noteTypes = Object.keys(newNoteDeclared.data?.declaration?.types ?? {});
  // A choice made in another vault does not carry over to one that lacks the type.
  const chosenNoteType =
    noteType !== undefined && (noteType === '' || noteTypes.includes(noteType))
      ? noteType
      : (noteTypes[0] ?? '');
  // Every run is tracked so the explorer can mark its space and the panel its
  // conversation's tab, while the panel's controls follow the conversation on show.
  function addRun(runId: string, scopeId: string, conversationId?: string, workspaceId?: string) {
    if (endedRuns.current.has(runId)) return;
    setLiveRuns((all) => {
      // A start reply, a live event and a conversation read can arrive in any order.
      const prior = all[runId];
      if (
        prior &&
        (!conversationId || prior.conversationId === conversationId) &&
        (!workspaceId || prior.workspaceId === workspaceId)
      )
        return all;
      return {
        ...all,
        [runId]: {
          scopeId,
          conversationId: conversationId ?? prior?.conversationId,
          workspaceId: workspaceId ?? prior?.workspaceId,
        },
      };
    });
  }
  /** Follows a run from its events: it runs from its first event until its end. */
  function trackRun(event: AgentEvent, workspaceId?: string) {
    if (!event.scopeId || !event.runId || event.resolved) return;
    if (event.type !== 'done') {
      addRun(event.runId, event.scopeId, event.conversationId, workspaceId);
      return;
    }
    endedRuns.current.add(event.runId);
    setLiveRuns((all) => {
      if (!all[event.runId]) return all;
      const { [event.runId]: _, ...rest } = all;
      return rest;
    });
  }
  /** Shows a send as running until the host has started its run, or refused it. */
  async function launch(
    scopeId: string,
    conversationId: string | undefined,
    send: () => Promise<string | null>,
  ) {
    const key = conversationId ?? scopeId;
    setStarting((all) => ({ ...all, [key]: scopeId }));
    try {
      const runId = await send();
      if (runId) addRun(runId, scopeId, conversationId);
      return runId;
    } finally {
      setStarting(({ [key]: _, ...rest }) => rest);
    }
  }
  // A run waits for the person while a permission or question is open. Each open
  // request names its run and scopes: a sub-agent's request also holds its brain.
  const openRequests = useRef(new Map<string, { runId: string; scopes: string[] }>());
  function showWaiting() {
    const scopes = new Set([...openRequests.current.values()].flatMap((request) => request.scopes));
    setWaitingScopes((all) =>
      all.length === scopes.size && all.every((scopeId) => scopes.has(scopeId)) ? all : [...scopes],
    );
    const runs = new Set([...openRequests.current.values()].map((request) => request.runId));
    setWaitingRuns((all) =>
      all.length === runs.size && all.every((runId) => runs.has(runId)) ? all : [...runs],
    );
  }
  function trackRequests(event: AgentEvent) {
    const open = openRequests.current;
    if ((event.type === 'permission' || event.type === 'question') && event.requestId)
      open.set(event.requestId, {
        runId: event.runId,
        scopes: [event.scopeId!, ...(event.delegate ? [event.delegate.scopeId] : [])],
      });
    if (event.resolved) open.delete(event.resolved);
    if (event.type === 'done')
      for (const [id, request] of open) if (request.runId === event.runId) open.delete(id);
    showWaiting();
  }
  /** What a freshly read conversation says its run waits on replaces what that run held. */
  function resetRequests(scopeId: string, runId: string, requests: AgentEvent[] = []) {
    const open = openRequests.current;
    for (const [id, request] of open) if (request.runId === runId) open.delete(id);
    for (const request of requests) trackRequests({ ...request, scopeId });
    showWaiting();
  }
  // Your AI: its folder on this device, and whether it is working. While it
  // works, the brains handed to it are held, as a brain's own run holds it.
  // Do not show a previous tab's files or offer setup before the host switches
  // this window to its workspace (ADR 044). The home has none.
  const shownWorkspace = startup ? null : (workspace?.id ?? null);
  const [youRevision, setYouRevision] = useAgentFolderRevision(shownWorkspace);
  const youRead = useResource(
    async () => {
      await host.showWorkspace(shownWorkspace);
      return host.yourAi();
    },
    [shownWorkspace],
    { refresh: youRevision },
  );
  const you = youRead.data;
  // A file of the irori agent's folder a reply named, shown on its screen.
  const [youPointed, setYouPointed] = useState<{ path: string; n: number }>();
  // A folder chosen for the workspace that is not set up yet leaves its screen for the setup.
  useEffect(() => {
    if (level === 'you' && you?.state === 'missing') goToLevel('overview');
    // A file pointed at is shown once; the screen opened again starts at its instructions.
    if (level !== 'you' && youPointed) setYouPointed(undefined);
  }, [level, you?.state, youPointed]);
  // The shared Schema's skills join each vault's own in its composer; its own,
  // retired ones among them, win (ADR 027).
  const sharedSkillRead = useResource(() => host.skills(sharedSchemaId), [you?.state], {
    enabled: you?.state === 'ready',
    // The shared Schema lives in the irori agent's folder: a change is reported as the
    // shared Schema's when made from the settings, as the irori agent's otherwise.
    refresh:
      skillRevision + scopeRevision(revisions, sharedSchemaId) + scopeRevision(revisions, you?.id),
  });
  const withShared = ({ skills, retired }: ReturnType<typeof useVaultSkills>) => [
    ...skills,
    ...(sharedSkillRead.data?.skills ?? [])
      .filter((skill) => ![...skills, ...retired].some((own) => own.name === skill.name))
      .map((skill) => ({ ...skill, shared: true })),
  ];
  const composerSkills = useMemo(
    () => withShared(vaultSkills),
    [vaultSkills.skills, vaultSkills.retired, sharedSkillRead.data],
  );
  // The irori agent keeps its conversations per workspace (ADR 017 D4), and so does
  // every view of them: its columns' conversations and tabs are kept under this key.
  const yourKey = you && workspace ? `${you.id}@${workspace.id}` : undefined;
  // irori mode's dialogue shows one conversation at a time (ADR 113 decision 6): with the
  // agent of the vault named here, or without one with the irori agent.
  const [dialogueId, setDialogueId] = useState<string>();
  const dialogueVault = workspaceSpaces.find((space) => space.scopeId === dialogueId);
  const dialogueKey = dialogueVault?.scopeId ?? yourKey;
  // Beside the routines it can be put away.
  const [dialogueShown, setDialogueShown] = useState(true);
  const inIrori = level === 'overview' || level === 'routines';
  const dialogueRead = inIrori ? dialogueVault : undefined;
  const dialogueSkills = useVaultSkills(dialogueRead, online(dialogueRead), skillRevision);
  const dialogueComposerSkills = useMemo(
    () => withShared(dialogueSkills),
    [dialogueSkills.skills, dialogueSkills.retired, sharedSkillRead.data],
  );
  const dialogueRoots = useResource(
    () => host.entries(dialogueRead!.scopeId, ''),
    [dialogueRead?.scopeId],
    { enabled: !!dialogueRead, refresh: scopeRevision(revisions, dialogueRead?.scopeId) },
  );
  /** Two columns exchange the words and files not sent yet, as one takes the other's place. */
  function swapComposers(first: DraftKey, beside: DraftKey, root?: string) {
    void swapDrafts(first, beside, root).catch(report);
    swapAttachments(JSON.stringify(first), JSON.stringify(beside));
  }
  /** The same for the irori agent's first column and the one that takes its place. */
  function swapIroriDrafts(columnId: string) {
    if (you && workspace)
      swapComposers(iroriDraft(you.id, workspace.id), iroriDraft(you.id, workspace.id, columnId));
  }
  // Words for the dialogue's box, from the routines page or a web page, and whose box.
  const [dialogueSeed, setDialogueSeed] = useState<ComposerSeed & { vault?: string }>();
  const [reviewSeed, setReviewSeed] = useState<
    ComposerSeed & { scopeId: string; owner: ColumnOwner }
  >();
  const pendingReview = useRef<typeof reviewSeed>(undefined);
  useEffect(() => {
    if (
      pendingReview.current &&
      (pendingReview.current.scopeId !== active?.scopeId ||
        pendingReview.current.owner !==
          ownerOf(columns.find((column) => column.id === 'main') ?? firstColumns[0]))
    )
      pendingReview.current.placed(false);
  }, [active?.scopeId, columns, vaultAgent]);
  useEffect(() => () => pendingReview.current?.placed(false), []);
  // Any run in the vault on show holds what irori itself would change there.
  const running = !!active && runningScopes.includes(active.scopeId);
  /** Whether a conversation's run waits for the person's answer. */
  const conversationWaiting = useCallback(
    (id: string) =>
      Object.entries(liveRuns).some(
        ([runId, run]) => run.conversationId === id && waitingRuns.includes(runId),
      ),
    [liveRuns, waitingRuns],
  );
  // The owner's tabs and history share a revision across columns. A conversation
  // running without a tab, after a reload or from the Overview, gets one.
  const [tabRevisions, setTabRevisions] = useState<Record<string, number>>({});
  const refreshConversations = useCallback((scopeId: string) => {
    setTabRevisions((all) => ({ ...all, [scopeId]: (all[scopeId] ?? 0) + 1 }));
  }, []);
  // The irori agent's id for the host's events, which are heard by one handler for good.
  const yourId = useRef<string>(undefined);
  yourId.current = you?.id;
  function restoreRunningTabs(rows: ConversationSummary[], scopeId: string, workspaceId?: string) {
    const key = workspaceId ? yourKey : scopeId;
    if (!key) return;
    // The first tab slot is shared. Extra columns in any vault may show the irori agent.
    const docks = workspaceId
      ? [...firstColumns, ...Object.values(columnSets).flat()]
      : (columnSets[scopeId] ?? firstColumns);
    const open = new Set(docks.flatMap(({ id }) => tabsOf(slot(id, key)).map((tab) => tab.id)));
    const missing: Tab[] = [];
    for (const { id, agent, activeRunId, running } of rows) {
      if (activeRunId) addRun(activeRunId, scopeId, id, workspaceId);
      // One the person closed on the board stays closed while its run is stopping. One with
      // only a sub-session at work has a tab the person can close: it stays closed.
      if (running && !open.has(id) && !board.closed(id)) missing.push({ id, agent });
    }
    if (missing.length)
      setTabs((all) => ({ ...all, [key]: [...openTabs(all, shown, key), ...missing] }));
  }
  const tabRows = useResource(() => loadRunningRows(active!.scopeId), [active?.scopeId], {
    enabled: !!active && !startup,
    refresh: active ? (tabRevisions[active.scopeId] ?? 0) : 0,
  });
  useEffect(() => {
    if (active && tabRows.data?.length) restoreRunningTabs(tabRows.data, active.scopeId);
  }, [tabRows.data]);
  // And those of the vault in irori mode's dialogue, when it is another.
  const dialogueRows = useResource(
    () => loadRunningRows(dialogueRead!.scopeId),
    [dialogueRead?.scopeId],
    {
      enabled: !!dialogueRead && dialogueRead.scopeId !== active?.scopeId,
      refresh: dialogueRead ? (tabRevisions[dialogueRead.scopeId] ?? 0) : 0,
    },
  );
  useEffect(() => {
    if (dialogueRead && dialogueRows.data?.length)
      restoreRunningTabs(dialogueRows.data, dialogueRead.scopeId);
  }, [dialogueRows.data]);
  // Every workspace shares the irori agent's ID. Only this workspace's runs hold its vaults.
  const yourRows = useResource(
    () => loadRunningRows(you!.id, workspace!.id),
    [you?.id, workspace?.id],
    {
      enabled: you?.state === 'ready' && !!workspace && !startup,
      refresh: you ? (tabRevisions[you.id] ?? 0) : 0,
    },
  );
  const heldByYou = useMemo(() => {
    const held = new Set(yourRows.data?.flatMap((row) => row.activeVaultIds ?? []));
    return (id: string) => held.has(id);
  }, [yourRows.data]);
  useEffect(() => {
    if (you && workspace && yourRows.data?.length)
      restoreRunningTabs(yourRows.data, you.id, workspace.id);
  }, [yourRows.data]);
  // A Schema setting belongs to its brain; another brain shows its note instead, and
  // without the vault agent there is no Schema to show (ADR 021).
  useEffect(() => {
    if (view === 'schema' && (!vaultAgent || schemaTarget?.scopeId !== active?.scopeId))
      setView('note');
    if (view === 'task') setView('note');
  }, [active?.scopeId, vaultAgent]);
  // Who typed which line of the open note. A connected folder's file is outside the KB's
  // Git history and has no record; a failure here leaves the note unmarked rather than unopenable.
  // A note just opened is asked about at once; one being saved again and again (an agent
  // editing it) is asked about once it has stood for half a second.
  const authorshipOf = useRef('');
  useEffect(() => {
    if (!doc || doc.cloud || doc.viewer) {
      authorshipOf.current = '';
      return setAuthorship(undefined);
    }
    let current = true;
    const { scopeId, path, text } = doc;
    const note = `${scopeId}:${path}`;
    const settled = authorshipOf.current === note;
    authorshipOf.current = note;
    const ask = () =>
      void host
        .noteAuthorship(scopeId, path, text)
        .then((value) => current && setAuthorship(value))
        .catch(() => current && setAuthorship(undefined));
    const timer = settled ? setTimeout(ask, 500) : undefined;
    if (!settled) ask();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [doc?.scopeId, doc?.path, doc?.hash]);
  const personLineCount = authorship?.lines.filter(Boolean).length ?? 0;
  const editor = useRef<PageEditorHandle>(null);
  // A page file on the stage: its frame, and which one is over the whole window.
  const pageFrame = useRef<HtmlFrameHandle>(null);
  const [fullPage, setFullPage] = useState('');
  const leaveFullPage = useCallback(() => setFullPage(''), []);
  const findInFile = useRef<FindScopeHandle>(null);
  const current = useRef({ doc, buffer, external, writtenOn });
  current.current = { doc, buffer, external, writtenOn };
  const saving = useRef<Promise<boolean> | undefined>(undefined);
  // The save state shows a save in progress, which `saving` alone does not render.
  const [saveRunning, setSaveRunning] = useState(false);
  const organizing = useRef(false);
  // Entries are changing places: the open note may be on its way to another name.
  const moving = useRef(false);
  /** The last change to the vault's files, for the next one to wait for. */
  const organized = useRef<Promise<unknown>>(Promise.resolve());
  // The changes not over yet, and how many of them the status bar says are waiting.
  const changes = useRef(0);
  const [changesWaiting, setChangesWaiting] = useState(0);
  const reconciliation = useRef(0);
  // Counts the person's choices of what the stage shows: a read that finishes after a
  // newer choice is dropped rather than shown over it.
  const opening = useRef(0);
  const dirty = !!doc && buffer !== doc.text;
  const unsavedHere =
    doc && doc.scopeId === active?.scopeId && (dirty || doc.draft) ? doc.path : undefined;
  const report = useCallback((e: unknown) => setError(shownError(e)), []);
  // The error a save, a draft or a read of the open note, or an open that failed, showed
  // goes with the note: the same operation succeeding, or another note on show, takes it
  // away. Other errors stay until closed.
  type NoteError = 'save' | 'draft' | 'read' | 'open';
  const noteError = useRef<{ text: string; from: NoteError }>(undefined);
  function reportNote(e: unknown, from: NoteError) {
    noteError.current = { text: shownError(e), from };
    report(e);
  }
  function clearNoteError(from?: NoteError) {
    const shown = noteError.current;
    if (!shown || (from && shown.from !== from)) return;
    noteError.current = undefined;
    setError((now) => (now === shown.text ? '' : now));
  }
  /** Says so and is true when the vault left the layer out (ADR 070): what needs it does not start. */
  const lacksLayer = (space: Space, layer: import('../domain/types').Layer) => {
    if (hasLayer(space, layer)) return false;
    report(noLayer(space, layer));
    return true;
  };
  useEffect(() => {
    if (youRead.error) report(youRead.error);
  }, [youRead.error, report]);
  /** Counts a change in one vault, or in every one of them when none is named. */
  const bump = useCallback(
    (scopeId?: string) => setRevisions((all) => bumpRevision(all, scopeId)),
    [],
  );
  // The SSH hosts (ADR 061), as their `hosts` events change them. A vault on a host
  // reads again once its host connects, so what it could not read before shows then.
  const connectedHosts = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(
      (remoteHosts ?? []).filter((item) => item.state === 'connected').map((item) => item.id),
    );
    for (const space of spaces)
      if (space.host && now.has(space.host.id) && !connectedHosts.current.has(space.host.id))
        bump(space.scopeId);
    connectedHosts.current = now;
  }, [remoteHosts]);
  // A host renamed, or its vaults changed, changes the vaults as listed; its progress does not.
  const hostsListed = (remoteHosts ?? [])
    .map((item) => `${item.id}:${item.name}:${item.vaults}`)
    .join('\n');
  const hostsSeen = useRef<string>(undefined);
  useEffect(() => {
    if (hostsSeen.current !== undefined && hostsSeen.current !== hostsListed)
      void refreshSpaces().catch(report);
    hostsSeen.current = hostsListed;
  }, [hostsListed]);

  function openDaily() {
    if (!active || lacksLayer(active, 'Knowledge_Base')) return;
    const scopeId = active.scopeId;
    // As in `open`: a note chosen while this one is on its way stays on show, and what was
    // typed meanwhile is saved before its note goes.
    const generation = ++opening.current;
    void saveFirst()
      .then(async (saved) => {
        if (!saved) return;
        const note = await host.dailyNote(scopeId);
        bump(scopeId);
        if (generation === opening.current && (await saveFirst()) && generation === opening.current)
          show(note);
      })
      .catch(report);
  }
  async function followLink(href: string) {
    const from = current.current.doc;
    const space = spaces.find((item) => item.scopeId === from?.scopeId);
    if (!from || !space) return;
    try {
      const target = await host.resolveLink(space.scopeId, from.path, href);
      if (target.kind === 'external') await host.openUrl(target.url);
      else if (target.kind === 'file')
        await open(space, fileEntry(target.path, classify(space, target.path), target.note));
      // The note stays open; the answer is the status bar's, in view wherever the
      // page is scrolled, until the next save or note.
      else if (target.kind === 'missing')
        setStatus(
          t(
            `リンク先のファイルがまだありません: ${target.path}`,
            `The linked file doesn’t exist yet: ${target.path}`,
          ),
        );
      else if (target.kind === 'anchor')
        setStatus(
          t('このノート内の見出しへのリンクです。', 'This links to a heading in this note.'),
        );
      else setStatus(target.reason);
    } catch (error) {
      report(error);
    }
  }
  /** Makes the note a link names where nothing is, and goes to it. */
  async function createLinked(path: string) {
    const from = current.current.doc;
    const space = spaces.find((item) => item.scopeId === from?.scopeId);
    if (!from || !space) return;
    const folder = path.split('/').slice(0, -1).join('/');
    const name = path.slice(folder ? folder.length + 1 : 0).replace(/\.md$/i, '');
    try {
      const made = await host.createNote(space.scopeId, name, folder);
      bump(space.scopeId);
      const opened = open(space, fileEntry(made.path, classify(space, made.path), true));
      void focusNote(opened, true);
      await opened;
    } catch (error) {
      report(error);
    }
  }
  /** Start a fresh review when a document is opened, even when revisiting its path. */
  function load(next: Document, navigation?: Navigation, column?: string, tab?: TabUse) {
    openingText.current = next.text;
    kept.current = keptAs(next.draft);
    setChangesOpen(false);
    remakeEditor();
    // Words whose file is gone are what there is to show of the note, with what they ask.
    const left = next.hash ? undefined : next.draft;
    const draft = left ? left.earlier : unsavedDraft(next.draft, next.text);
    showVersion({ ...next, draft }, left?.text, left?.baseHash);
    setSearchTarget(navigation);
    setMode(modeOf(next.path, !!navigation));
    placeOnStage(next, column, tab);
  }
  /** How a file comes on show: as its text when there is a place in it to go to. */
  const modeOf = (path: string, navigation = false) =>
    /\.csv$/i.test(path) && !navigation
      ? 'table'
      : htmlPreviewPattern.test(path) && !navigation
        ? 'preview'
        : /\.md$/i.test(path)
          ? 'rich'
          : 'source';
  function placeOnStage({ scopeId, path }: SourceRef, column?: string, tab?: TabUse) {
    setStages((all) => {
      const set = place(all[scopeId] ?? firstStage, path, column, tab === 'glance');
      return { ...all, [scopeId]: tab === 'keep' ? keepStageTab(set, path) : set };
    });
  }
  /** A preview tab the person wants to stay (ADR 104). */
  function keepTab(scopeId: string, path: string) {
    setStages((all) => {
      const set = all[scopeId];
      const next = set && keepStageTab(set, path);
      return !set || next === set ? all : { ...all, [scopeId]: next! };
    });
  }
  /** The next render draws the editor anew; the one on show answers for its note no more. */
  function remakeEditor() {
    editor.current = null;
    setEditorKey((k) => k + 1);
  }
  /**
   * Shows a version of the open note, which keeps its original review baseline: with the
   * version's own words, or with a draft's written on another one (`base`), which leaves
   * the two to be settled as any conflict. The editor on show takes the words where it
   * is, so the person writes on from the same place; one they chose `instead` of their own
   * words ends the undo history.
   */
  function showVersion(version: Document, words = version.text, base?: string, how?: VersionTaken) {
    if (editor.current && !editor.current.take(words, how)) {
      const writing = document.activeElement?.closest('.document-scroll');
      remakeEditor();
      if (writing) void focusNote();
    }
    const conflict = base === undefined ? undefined : version;
    reconciliation.current++;
    clearNoteError();
    current.current = { doc: version, buffer: words, external: conflict, writtenOn: base };
    setSearchTarget(undefined);
    setDoc(version);
    setBuffer(words);
    setExternal(conflict);
    setWrittenOn(base);
    setVersions((count) => count + 1);
    // The stage's save state shows what this document is; the status bar stays quiet.
    setStatus('');
  }
  // What was last asked for the note on show.
  const kept = useRef<KeptDraft>(keptAs());
  /** Asks the host to keep `draft`; it holds `words` until it has, and after a refusal. */
  function keep<T>(
    draft: NoteDraft | undefined,
    words: NoteDraft | undefined,
    send: (known: NoteDraft[]) => Promise<T>,
  ) {
    const { state, known: before, draft: refused } = kept.current;
    const known = state === 'refused' ? before.filter((it) => it !== refused) : before;
    const done = send(known);
    const asked: KeptDraft = { ...keptAs(draft), done, state: 'asked' };
    asked.known = words ? [...known, words] : known;
    kept.current = asked;
    done.then(
      () => Object.assign(asked, keptAs(draft), { done }),
      () => {
        // It may hold the words all the same, in place of what was asked for since.
        const last = kept.current;
        last.state = 'refused';
        if (words && last !== asked) last.known.push(words);
      },
    );
    return done;
  }
  /** Stores on this device what the note's file does not hold: `words`, over the drafts that wait. */
  function storeDraft(words = current.current.buffer): Promise<unknown> {
    const { doc, writtenOn } = current.current;
    if (!doc) return Promise.resolve();
    const draft = keptDraft(doc, words, writtenOn);
    // What could not be stored is asked for again with the next change.
    if (kept.current.state !== 'refused' && sameDraft(draft, kept.current.draft))
      return kept.current.done;
    const hash = words === doc.text ? doc.hash : (writtenOn ?? doc.hash);
    return keep(draft, draft, (known) =>
      host.draft({ ...doc, text: words, hash }, doc.draft, known),
    );
  }
  /** Stores them as above; says so and is false when this device refuses. */
  async function keepDraft(words?: string) {
    try {
      await storeDraft(words);
      clearNoteError('draft');
      return true;
    } catch (error) {
      const why = shownError(error);
      reportNote(
        t(`下書きを保存できませんでした。${why}`, `Could not save the draft. ${why}`),
        'draft',
      );
      return false;
    }
  }
  /**
   * The disk version replaces the edit, which waits as a draft on the version it was
   * written on until the person restores or discards it.
   */
  function chooseDisk(disk: Document) {
    const { doc, buffer, writtenOn } = current.current;
    if (!doc) return;
    const edit = keptDraft(doc, editor.current?.getText() ?? buffer, writtenOn);
    const waiting = unsavedDraft(edit, disk.text);
    showVersion({ ...disk, draft: waiting }, disk.text, undefined, 'instead');
    backToText();
    void keepDraft();
    // The file may have changed again since that version was read.
    void reconcile();
  }
  /** Puts the last draft that waits back in the editor; over another version than its own it is a conflict. */
  async function restoreDraft() {
    const chosen = opening.current;
    const typed = editor.current?.getText() ?? current.current.buffer;
    // What was typed meanwhile is in the file before the draft stands over it.
    if (typed !== current.current.doc?.text && !(await saveFirst())) return;
    const { doc, external } = current.current;
    if (!doc?.draft || external || chosen !== opening.current) return;
    const { text, baseHash, earlier } = doc.draft;
    showVersion({ ...doc, draft: earlier }, text, baseHash === doc.hash ? undefined : baseHash);
    if (mode === 'table' || mode === 'preview') setMode('source');
    else backToText();
    void reconcile();
  }
  function discardDraft() {
    const { doc } = current.current;
    if (!doc?.draft) return;
    const next = { ...doc, draft: doc.draft.earlier };
    current.current = { ...current.current, doc: next };
    setDoc(next);
    if (!next.draft) backToText();
    void keepDraft(editor.current?.getText());
  }
  /**
   * The bar over the note goes away once it is answered: the text takes the focus the
   * bar had, and the line at its cursor stays where it is on the screen.
   */
  function backToText() {
    const held = document.activeElement;
    if (!held || held === document.body || held.closest('.conflict, .draft-hint'))
      editor.current?.focus();
  }
  /** Leaves the editor empty: the focused column shows the vault's home, with nothing said yet. */
  function unload() {
    reconciliation.current++;
    opening.current++;
    clearNoteError();
    setStatus('');
    openingText.current = '';
    setChangesOpen(false);
    current.current = { doc: undefined, buffer: '', external: undefined, writtenOn: undefined };
    setDoc(undefined);
    setBuffer('');
    setExternal(undefined);
    setWrittenOn(undefined);
  }
  /** An explicit destination in the tree also opens a folded page. */
  function showPage(next: typeof view) {
    setView(next);
    uncoverPage();
  }
  /** Loads a document the person chose to open, and shows it on the stage. */
  function show(next: Document, navigation?: Navigation, column?: string, tab?: TabUse) {
    opening.current++;
    load(next, navigation, column, tab);
    showNote();
  }
  /** Brings the note the editor holds on show, from any other page, with what it asks. */
  function showNote() {
    goToLevel('brain');
    showPage('note');
  }
  /** Goes to a place in that note: in the words the editor has, saved or not. */
  function jumpInNote(place: Jump) {
    const { doc, buffer, external } = current.current;
    if (!doc) return;
    const text = editor.current?.getText() ?? buffer;
    // The place was read in the file, whose lines another program may have moved since.
    const file = external?.hash ? external.text : text;
    const target = typeof place === 'function' ? place({ ...doc, text: file }) : place;
    setBuffer(text);
    setMode(modeOf(doc.path, !!target));
    remakeEditor();
    setSearchTarget(target && { ...target, line: lineIn(text, file, target.line) });
  }
  async function refreshSpaces() {
    const list = await host.spaces();
    spacesNow.current = list;
    setSpaces(list);
    // The brain on show keeps its place but takes its newest declaration.
    setActive((a) => (a && list.find((space) => space.scopeId === a.scopeId)) ?? a ?? list[0]);
  }
  /** A vault just registered joins the workspace on show, and comes on show. */
  async function joinVault(space: Space) {
    await refreshSpaces();
    // The workspace as saved: another window may have renamed it or changed its vaults (#891).
    const latest =
      workspace &&
      ((await host.workspaces()).find((profile) => profile.id === workspace.id) ?? workspace);
    if (latest && !latest.scopeIds.includes(space.scopeId))
      setWorkspace(
        await host.saveWorkspace(latest.name, [...latest.scopeIds, space.scopeId], latest.id),
      );
    // An unsaved note keeps the stage; the new vault waits in the rail.
    if (!(await saveFirst())) return;
    setActive(space);
    setDoc(undefined);
    setBuffer('');
  }
  /** A vault left this device's list: the workspace and its views let it go. */
  async function vaultRemoved(removed: string, notice: string) {
    const [list, profiles] = await Promise.all([host.spaces(), host.workspaces()]);
    const next = profiles.find((profile) => profile.id === workspace?.id);
    spacesNow.current = list;
    setSpaces(list);
    // A workspace that adding the vault made goes with it (ADR 107): so do its tabs.
    const gone = workspace && !next ? workspace.id : undefined;
    if (next) setWorkspace(next);
    renewTabs(profiles);
    // Another vault stays on show; in place of the one removed, the next of the workspace.
    const members = (next?.scopeIds ?? []).flatMap((id) =>
      list.filter((space) => space.scopeId === id),
    );
    setActive(
      (shown) =>
        (shown?.scopeId !== removed && members.find((space) => space.scopeId === shown?.scopeId)) ||
        members[0],
    );
    if (current.current.doc?.scopeId === removed) unload();
    setStages(({ [removed]: _, ...rest }) => rest);
    updateSources((all) => all.filter((ref) => ref.scopeId !== removed));
    setTerminalIds((ids) => ids.filter((id) => id !== removed));
    bump();
    setStatus(notice);
    if (!gone) return;
    const keys = workspaceTabs.filter((tab) => tab.id === gone).map((tab) => tab.key);
    const after = closeTabs(workspaceTabs, keys, shownTab).next;
    setWorkspaceTabs((all) => all.filter((tab) => tab.id !== gone));
    for (const key of keys) delete tabViews.current[key];
    if (after) await openWorkspace(after, after.key);
    else setStartup(true);
  }
  /** The environment saved on the GitHub account was restored here (ADR 026). */
  async function environmentRestored() {
    await refreshSpaces();
    const profiles = await host.workspaces();
    setWorkspace((open) => (open && profiles.find((item) => item.id === open.id)) ?? open);
    renewTabs(profiles);
    // A restore may have cloned the irori agent's folder or written its files.
    setYouRevision((value) => value + 1);
  }
  // The field in the note where an IME's text stands open.
  const composed = useRef<Element>(undefined);
  useEffect(() => {
    const track = (event: CompositionEvent) => {
      const field = event.target as Element;
      composed.current =
        event.type === 'compositionstart' && field.closest('.document-scroll') ? field : undefined;
    };
    window.addEventListener('compositionstart', track, true);
    window.addEventListener('compositionend', track, true);
    return () => {
      window.removeEventListener('compositionstart', track, true);
      window.removeEventListener('compositionend', track, true);
    };
  }, []);
  const composing = () => !!composed.current?.contains(document.activeElement);
  /**
   * The words in the editor go on over the version `found` of their file: at once when they
   * were written on it, or when what they and it changed do not touch (ADR 104), else as
   * a conflict. True when they go on.
   */
  function goOn(found: Document) {
    const { doc, buffer, external, writtenOn } = current.current;
    if (!doc) return false;
    const words = editor.current?.getText() ?? buffer;
    if (found.hash && found.hash === (writtenOn ?? doc.hash)) {
      if (external) showVersion({ ...found, draft: doc.draft }, words);
      return true;
    }
    if (found.hash && !external && writtenOn === undefined && !doc.readOnly && !found.readOnly) {
      const stamped = Object.entries(propertiesRead.data?.declaration?.properties ?? {})
        .filter(([, property]) => property.auto === 'last-change')
        .map(([key]) => key);
      const joined = mergeTexts(doc.text, withKeysOf(words, doc.text, stamped), found.text);
      if (joined !== undefined) {
        // The editor takes in the other's lines; the next save writes both.
        showVersion({ ...found, draft: doc.draft }, joined);
        return true;
      }
    }
    current.current = { ...current.current, buffer: words, external: found };
    setBuffer(words);
    setExternal(found);
    return false;
  }
  const isOnShow = ({ scopeId, path, hash }: Document) => {
    const { doc } = current.current;
    return doc?.scopeId === scopeId && doc.path === path && doc.hash === hash;
  };
  const seeking = useRef<Promise<boolean>>(undefined);
  /**
   * Finds where the note on show goes once no file is at its path, which `cause` said: on
   * over the file where it moved to. When it was deleted, or that cannot be told, unsaved
   * words go nowhere until the person answers. True when the note goes on.
   */
  function seekNote(cause: unknown) {
    seeking.current ??= sought(cause).finally(() => (seeking.current = undefined));
    return seeking.current;
  }
  async function sought(cause: unknown) {
    const { doc, external, writtenOn } = current.current;
    if (!doc) return false;
    // Another program may be replacing the file just now, or irori moving it.
    do await new Promise((done) => setTimeout(done, 300));
    while (organizing.current);
    const version = external?.hash || doc.hash || writtenOn || '';
    const found = await host.findNote(doc.scopeId, doc.path, version).catch(() => undefined);
    if (!isOnShow(doc)) return !current.current.external;
    if (found?.hash && found.path === doc.path) {
      // It is back; what it holds now is taken in as any version, which may look for it again.
      seeking.current = undefined;
      await reconcile();
      return !current.current.external;
    }
    const unsaved =
      !!current.current.external ||
      (editor.current?.getText() ?? current.current.buffer) !== doc.text;
    if (!found || (!found.hash && !unsaved)) {
      reportNote(cause, unsaved ? 'save' : 'read');
      return false;
    }
    if (found.path !== doc.path)
      await entryChanged({
        scopeId: doc.scopeId,
        action: 'move',
        from: doc.path,
        to: found.path,
      });
    else if (found.hash === current.current.external?.hash) return false;
    clearNoteError();
    return goOn(found);
  }
  /**
   * Gives up the words of a note whose file is gone; the note closes, or a draft that waited
   * beside them is asked about next.
   */
  async function giveUp(gone: Document) {
    const { doc } = current.current;
    if (!doc) return;
    const next = doc.draft;
    showVersion({ ...gone, draft: next?.earlier }, next?.text ?? '', next?.baseHash, 'instead');
    if (!(await keepDraft()) || next) return;
    await entryChanged({ scopeId: gone.scopeId, action: 'delete', from: gone.path });
    setStatus('');
  }
  /** Takes in the version of the note on show that is on disk; `seen` is the one the last read found. */
  async function reconcile(seen?: string): Promise<false | undefined> {
    const generation = ++reconciliation.current;
    if (organizing.current) return;
    if (saving.current) await saving.current;
    if (generation !== reconciliation.current) return;
    const now = current.current;
    if (!now.doc) return;
    try {
      const { state } = kept.current;
      const asked = state === 'stored' && kept.current;
      const disk = await host.read(now.doc.scopeId, now.doc.path);
      // A save begun meanwhile may be what this read found.
      if (saving.current && generation === reconciliation.current) return reconcile();
      const { doc, buffer, external } = current.current;
      if (generation !== reconciliation.current || organizing.current || !doc || !isOnShow(now.doc))
        return;
      clearNoteError('read');
      const seenAs = external ?? doc;
      if (disk.hash !== seenAs.hash || !disk.readOnly !== !seenAs.readOnly) {
        // An empty file is most likely one being written, and a change around the text an
        // IME holds open would break it off: the version is read again a moment later.
        if ((!disk.text && disk.hash !== seen) || composing()) {
          let open: boolean;
          do {
            open = composing();
            await new Promise((done) => setTimeout(done, disk.text ? 50 : 300));
          } while (open);
          return generation === reconciliation.current ? reconcile(disk.hash) : undefined;
        }
        const latest = editor.current?.getText() ?? buffer;
        if (external || latest !== doc.text) goOn(disk);
        else {
          // What was stored and is no longer was settled in another window.
          const settled = asked === kept.current && !disk.readOnly;
          // A note that could not be written may have come without the drafts it has.
          const stored = doc.readOnly ? disk.draft : stillStored(doc.draft, disk.draft);
          const waiting = settled ? stored : doc.draft;
          showVersion({ ...disk, draft: unsavedDraft(waiting, disk.text) });
        }
      }
    } catch (e) {
      if (!organizing.current && generation === reconciliation.current && isOnShow(now.doc)) {
        if (isGone(e)) await seekNote(e);
        else reportNote(e, 'read');
        return false;
      }
    }
  }
  const sendNextQueuedNow = useRef(sendNextQueued);
  sendNextQueuedNow.current = sendNextQueued;
  const reconcileNow = useRef(reconcile);
  reconcileNow.current = reconcile;
  useEffect(() => {
    void refreshSpaces()
      .then(async () => setArriving(await host.movedTab()))
      .catch(report);
    void host.agents().then(setInfos).catch(report);
    void host.otherWindows().then(setOtherTabs).catch(report);
    return hostEvents.onEvent((event) => {
      if (event.type === 'files') {
        bump(event.scopeId);
        if (event.scopeId === current.current.doc?.scopeId) void reconcileNow.current();
      } else if (event.type === 'windows') {
        void host.otherWindows().then(setOtherTabs).catch(report);
      } else if (event.type === 'providers') {
        // A CLI the settings installed or updated is offered, with its version, at once,
        // whatever is still being done to another.
        void host.agents().then(setInfos).catch(report);
      } else if (event.type === 'tabOver') {
        const name = event.name ?? '';
        const index = event.x === undefined ? undefined : stripIndexAt(event.x);
        setTabOver((now) =>
          index === undefined
            ? undefined
            : now?.index === index && now.name === name
              ? now
              : { index, name },
        );
      } else if (event.type === 'tabArrives') {
        setTabOver(undefined);
        void host.movedTab().then(setArriving).catch(report);
      } else if (event.type === 'vaults') {
        // The irori agent registered a vault; the workspace on show takes it in.
        const joined = event.workspace;
        void refreshSpaces()
          .then(() => {
            if (!joined) return;
            setWorkspace((open) => (open?.id === joined.id ? joined : open));
            setWorkspaceTabs((all) => replaceTab(all, joined));
          })
          .catch(report);
      } else if (event.type === 'subSessions') {
        // A session is at work while a sub-session of it is: its row says so.
        if (yourId.current) refreshConversations(yourId.current);
      } else if (event.type === 'agent') {
        const incoming = event.event;
        if (incoming.scopeId) {
          const scopeId = incoming.scopeId;
          // An answered request says only that it ended; the run goes on.
          trackRun(incoming, event.workspaceId);
          trackRequests(incoming);
          if (incoming.type === 'done' || incoming.role === 'user') refreshConversations(scopeId);
          // The AI that runs in a brain is that brain's vault agent from now on.
          if (incoming.agent) {
            const agentId = incoming.agent;
            setAgentChoice((choice) =>
              choice.brains[scopeId] === agentId
                ? choice
                : { ...choice, brains: { ...choice.brains, [scopeId]: agentId } },
            );
          }
        }
        if (incoming.type !== 'done') return;
        setSkillRevision((value) => value + 1);
        // A run may have changed any vault, so its end reads every view again; a hand-off's
        // end reads its own vault's, as the irori agent's end follows (`runEndScope`).
        // File events stay with their own vault.
        bump(runEndScope(incoming));
        void reconcileNow.current();
        // A run's end sends the next queued instruction of its own conversation; a
        // conversation on show in a column sends its own.
        if (
          incoming.scopeId &&
          incoming.conversationId &&
          incoming.outcome === 'completed' &&
          !displayed.current.has(incoming.conversationId)
        )
          void sendNextQueuedNow.current(incoming.scopeId, incoming.conversationId);
      }
    });
  }, []);
  // The edit stays on this device until it is saved; an edit undone to the saved text
  // takes back the draft it left.
  useEffect(() => {
    const timer = setTimeout(() => void keepDraft(), 250);
    return () => clearTimeout(timer);
  }, [doc, buffer]);
  // The latest render's save, for the window's close below.
  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => {
    window.iroriFlushDraft = async () => {
      await flushDrafts();
      // The editor's text is read through `getText()`, which hands over what was just typed.
      await storeDraft(editor.current?.getText());
      // Closing the window or quitting saves the note, as opening another one does; the
      // draft above keeps the text on this device when the save cannot be made (a
      // conflict, a folder that refuses it) or does not finish in time.
      await Promise.race([
        saveNow.current(),
        new Promise((done) => setTimeout(done, closingSaveLimit)),
      ]);
    };
    return () => {
      delete window.iroriFlushDraft;
    };
  }, []);
  function closeNewNote() {
    setNewNote(false);
    setNoteName('');
    setNoteCreationError('');
    setNoteScopeId(undefined);
    setCloudNoteTarget(undefined);
  }
  /**
   * The text of the note on show, once it is `opened`, takes what is typed next: where its
   * cursor was left, or at its start, as soon as it is drawn, unless the person does
   * something else meanwhile. A note just `created` takes it at its end, and again for a
   * few seconds: the closed dialog may give the focus back late to the button that opened
   * it (#889).
   */
  async function focusNote(opened?: Promise<unknown>, created = false) {
    let acted = false;
    const act = (event: Event) => {
      // Letters typed before the text is there go nowhere; the text is wanted all the same.
      const letter =
        event instanceof KeyboardEvent &&
        /^(.|Shift|Process)$/.test(event.key) &&
        !(event.ctrlKey || event.metaKey || event.altKey);
      acted ||= !letter;
    };
    window.addEventListener('pointerdown', act, true);
    window.addEventListener('keydown', act, true);
    try {
      if ((await opened) === false) return;
      const note = current.current.doc;
      const until = performance.now() + 4000;
      while (!acted && note && !note.readOnly && performance.now() < until) {
        const { doc } = current.current;
        if (doc?.scopeId !== note.scopeId || doc.path !== note.path) return;
        if (editor.current?.focus(created) && !created) return;
        await new Promise(requestAnimationFrame);
      }
    } finally {
      window.removeEventListener('pointerdown', act, true);
      window.removeEventListener('keydown', act, true);
    }
  }
  /**
   * Saves the open note before what the person asked for goes on. One that cannot be saved
   * keeps its place and comes on show, with why and with what it asks.
   */
  async function saveFirst() {
    const saved = await saveOpen();
    if (!saved) showNote();
    return saved;
  }
  /**
   * Saves the open note, and says so again each time it cannot: why its save or draft
   * failed, or that it was not saved, as in a conflict.
   */
  async function saveOpen() {
    let saved: boolean;
    let sent: string | undefined;
    // What is typed while a save runs is saved too: the text may go with the note. A save
    // that leaves the same words unsaved has nothing more to write.
    do {
      sent = editor.current?.getText();
      saved = await save();
    } while (saved && unsaved() && editor.current?.getText() !== sent);
    if (saved) return true;
    const failed = noteError.current;
    if (failed?.from === 'save' || failed?.from === 'draft') reportNote(failed.text, failed.from);
    else reportNote(noteNotSaved(), 'save');
    return false;
  }
  /** Whether the editor has words that no save has written. */
  function unsaved() {
    const { doc } = current.current;
    return !!doc && !doc.readOnly && !!editor.current && editor.current.getText() !== doc.text;
  }
  /** `reviewed` is the version to write over; once the file was `found`, its absence is an error. */
  async function save(reviewed?: Document, found = false, rejoined = false): Promise<boolean> {
    if (saving.current) {
      if (reviewed) return false;
      // One that found no file goes on where the note does.
      if (!(await saving.current) && !(await seeking.current)) return false;
      return save();
    }
    const now = current.current;
    if (!now.doc) return true;
    const waiting = now.doc.draft;
    // A draft that waits must be on this device before another note takes its place.
    if (now.doc.readOnly) return !waiting || keepDraft();
    // Only the explicit merge action supplies the version the person reviewed.
    // Autosave, navigation and window close stay blocked until the write succeeds.
    if (now.external !== reviewed || reviewed?.readOnly) return false;
    const base = reviewed ?? now.doc;
    let text = editor.current?.getText() ?? now.buffer;
    if (!reviewed && text === base.text) {
      // An edit undone just before leaves no draft; those that wait are kept as above.
      const stored = keepDraft(text);
      return !waiting || stored;
    }
    // Words of one's own keep the note's tab, even ones saved before anything saw them.
    if (text !== base.text) keepTab(base.scopeId, base.path);
    // A knowledge page names the person as its last change (ADR 015).
    if (text !== base.text) text = editor.current?.stamp?.() ?? text;
    const words = keptDraft({ ...base, draft: waiting }, text);
    let gone: unknown;
    let overtaken = false;
    const operation = (async () => {
      try {
        const saved = await keep(waiting, words, (known) =>
          host.save({ ...base, text }, waiting, known),
        );
        if (
          current.current.doc?.scopeId === saved.scopeId &&
          current.current.doc?.path === saved.path
        ) {
          const latest = editor.current?.getText() ?? current.current.buffer;
          const next = { ...saved, draft: unsavedDraft(current.current.doc.draft, saved.text) };
          current.current = {
            doc: next,
            buffer: latest,
            external: undefined,
            writtenOn: undefined,
          };
          if (reviewed) backToText();
          setExternal(undefined);
          setWrittenOn(undefined);
          setDoc(next);
          setBuffer(latest);
          setStatus('');
          clearNoteError('save');
        }
        return true;
      } catch (e) {
        // What was typed since that save began goes over its words again.
        void keepDraft(editor.current?.getText());
        if (isGone(e) && !reviewed && !found) gone = e;
        // A change on disk is taken in, or shows as the conflict bar, by the reread below.
        else if (/^CONFLICT:/.test(errorText(e))) overtaken = true;
        else reportNote(e, 'save');
        return false;
      }
    })();
    saving.current = operation;
    // A save that takes a moment says so; a quick one does not flicker the state.
    const slow = setTimeout(() => setSaveRunning(true), 300);
    let success = await operation;
    saving.current = undefined;
    if (gone) success = (await seekNote(gone)) && (await save(undefined, true));
    clearTimeout(slow);
    setSaveRunning(false);
    if (overtaken && !reviewed && !rejoined) {
      await reconcile();
      // Joined with what came in, the words are saved after all.
      const { doc, external } = current.current;
      if (doc?.path === base.path && doc.hash !== base.hash && !external)
        return save(undefined, false, true);
    } else if (!success && !gone) void reconcile();
    return success;
  }
  // A glanced note stays once it has words of one's own or something to settle.
  const unsettled = dirty || !!external || !!doc?.draft || writtenOn !== undefined;
  useEffect(() => {
    if (doc && unsettled) keepTab(doc.scopeId, doc.path);
  }, [unsettled, doc?.scopeId, doc?.path]);
  useEffect(() => {
    if (!dirty || doc?.readOnly || external || gitBusy) return;
    // A note on its way to another name is saved once it has it.
    const timer = setInterval(() => {
      if (moving.current) return;
      clearInterval(timer);
      void save();
    }, 1000);
    return () => clearInterval(timer);
  }, [dirty, buffer, doc, external, gitBusy]);
  // A connected folder lies outside the vault's watched files, and a sync app
  // changes it at any time, so its document at rest is read again now and then; the
  // change would otherwise show only when a save ran into it. A failed check ends the checks until the document
  // changes, so an unreachable folder is reported once rather than every tick.
  useEffect(() => {
    if (!doc?.cloud || dirty) return;
    const timer = setInterval(async () => {
      if ((await reconcile()) === false) clearInterval(timer);
    }, 25000);
    return () => clearInterval(timer);
  }, [doc, dirty]);
  // The terminal of what is on show: a vault's in its stage, or irori mode's own.
  const iroriShown = level !== 'brain';
  function toggleTerminal() {
    if (!iroriShown) {
      // A vault on an SSH host has its terminal there, through `ssh` (ADR 061).
      if (active) toggleTerminalIn(active.scopeId);
    } else if (iroriTerminal || you?.state === 'ready') setIroriTerminal((value) => !value);
  }
  const searchDisabled = !workspaceSpaces.length || connecting;
  function openSearch() {
    if (searchDisabled) return;
    setSearchAll(iroriShown);
    setSearchOpen(true);
  }
  // The shortcuts read the latest render's state; the listener itself is added once.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e: KeyboardEvent) => {
    // Let a modal handle its own keys without changing the workspace behind it.
    if ((!e.metaKey && !e.ctrlKey) || document.querySelector('dialog[open]')) return;
    // Ctrl+` opens and closes the terminal, from inside it too.
    if (e.ctrlKey && e.key === '`' && !startup) {
      e.preventDefault();
      toggleTerminal();
      return;
    }
    if ((e.target as HTMLElement).closest('.terminal-panel')) return;
    // New file beside the document, or in the vault's own files from home.
    if (
      e.code === 'KeyN' &&
      !e.shiftKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !e.isComposing &&
      !startup &&
      level === 'brain' &&
      active &&
      !gitBusy &&
      !connecting
    ) {
      e.preventDefault();
      const beside =
        view === 'note' &&
        doc?.scopeId === active.scopeId &&
        !doc.readOnly &&
        (!parentPath(doc.path) || classify(active, doc.path) !== 'schema');
      const directory = beside
        ? parentPath(doc.path)
        : hasLayer(active, 'Knowledge_Base')
          ? knowledgeFolder(active)
          : '';
      act.createIn(active, directory, 'file');
      return;
    }
    if (e.key === 's') {
      e.preventDefault();
      void save();
    }
    if (e.key === 'k' && !startup && !searchOpen) {
      e.preventDefault();
      openSearch();
    }
    // Ctrl/⌘+Shift+B takes irori mode's column of sessions off the window or brings it back.
    if (
      e.shiftKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      e.code === 'KeyB' &&
      !startup &&
      workspace &&
      (level === 'brain' || level === 'overview' || level === 'routines')
    ) {
      e.preventDefault();
      toggleBoard();
    }
    // Ctrl/⌘+Shift+E, A and P fold the vault panel, the agents and the page in a vault.
    if (e.shiftKey && !e.altKey && !e.defaultPrevented && !startup && level === 'brain') {
      const fold = { KeyE: toggleBrain, KeyA: toggleDock, KeyP: togglePage }[e.code];
      if (fold) {
        e.preventDefault();
        fold();
      }
    }
    // And Ctrl/⌘+Shift+P irori mode's right frame, and A the dialogue beside the routines.
    if (e.shiftKey && !e.altKey && !e.defaultPrevented && !startup) {
      const fold =
        level === 'overview' && e.code === 'KeyP'
          ? () => toggleFrame(iroriFrame ?? 'files')
          : level === 'routines' && e.code === 'KeyA'
            ? () => setDialogueShown((shown) => !shown)
            : undefined;
      if (fold) {
        e.preventDefault();
        fold();
      }
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  async function selectSpace(space: Space) {
    if (gitBusy) return false;
    // A composer draft that cannot be saved keeps its text and says so in its column;
    // it does not hold the window (#878).
    // A note still being read for the vault left behind does not come on show after this.
    opening.current++;
    // The vault on show keeps its note, which comes back on show when it waits for an answer.
    if (active?.scopeId === space.scopeId) {
      if (current.current.external) showNote();
      return !sending && !connecting;
    }
    if (!(await saveFirst())) return false;
    // Another brain's vault agent keeps running and its queue keeps going; only a send
    // in flight or a connection being prepared holds the brain on show.
    if (sending || connecting) return false;
    setActive(space);
    activeNow.current = space.scopeId;
    unload();
    // The vault's stage comes back as it was left.
    void reopenStage(space);
    return true;
  }
  /**
   * A vault not shown yet opens with the notes whose files are gone while this device keeps
   * words of them: no row of its tree leads there. What was opened meanwhile stays on show.
   */
  async function stageOfLost(scopeId: string) {
    const lost = await host.lostNotes(scopeId).catch(() => []);
    if (!lost.length) return;
    const add = (stage: StageSet) => {
      const { on } = focused(stage);
      return [...lost, ...(on ? [on] : [])].reduce((all, path) => place(all, path), stage);
    };
    setStages((all) => ({ ...all, [scopeId]: add(all[scopeId] ?? firstStage) }));
    return add(firstStage);
  }
  /** Reads a file to show it; one that is gone comes with the words this device keeps of it. */
  async function readFile(scopeId: string, path: string) {
    try {
      return await host.read(scopeId, path);
    } catch (error) {
      const left = isGone(error) && (await host.findNote(scopeId, path, '').catch(() => undefined));
      if (left && (left.hash || unsavedDraft(left.draft, ''))) return left;
      throw error;
    }
  }
  /**
   * Opens the file on show in a vault's focused stage column again, while nothing
   * else came on show meanwhile. A file no longer there leaves its tabs; one that
   * cannot be read now — its folder not connected yet, its host offline — keeps
   * them and says why, unless `quiet`. False when the file could not be read so.
   */
  async function reopenStage(
    space: Space,
    set: StageSet | undefined = stages[space.scopeId],
    quiet = false,
  ) {
    set ??= await stageOfLost(space.scopeId);
    const path = set && focused(set).on;
    if (!path) return true;
    let failure: unknown;
    const note = await readFile(space.scopeId, path).catch((error) => {
      failure = error;
      return undefined;
    });
    const shown = !current.current.doc && activeNow.current === space.scopeId;
    if (note) {
      if (shown) load(note);
      return true;
    }
    if (isGone(failure)) {
      followStage(space.scopeId, (item) => (item === path ? undefined : item));
      return true;
    }
    if (shown && !quiet) reportNote(failure, 'open');
    return false;
  }
  /** Follows renamed, moved or deleted files in a vault's stage; returns the stage it becomes. */
  function followStage(scopeId: string, rename: (path: string) => string | undefined) {
    setStages((all) => (all[scopeId] ? { ...all, [scopeId]: follow(all[scopeId], rename) } : all));
    return follow(stages[scopeId] ?? firstStage, rename);
  }
  /** Changes the stage of the vault on show. */
  function changeStage(change: (set: StageSet) => StageSet) {
    if (!active) return;
    const scopeId = active.scopeId;
    setStages((all) => ({ ...all, [scopeId]: change(all[scopeId] ?? firstStage) }));
  }
  /** Whether the editor holds this file, of the vault on show unless another is named. */
  const editing = (path?: string, scopeId = active?.scopeId) =>
    !!path && current.current.doc?.scopeId === scopeId && current.current.doc?.path === path;
  /**
   * Shows a stage column's tab, or what the column shows, and gives the column the
   * focus: the note on show is saved first, and the editor moves there. False when that
   * note stays, as it could not be saved, or the file could not be opened.
   */
  async function showStageTab(columnId: string, path?: string) {
    if (!active || gitBusy) return;
    const space = active;
    const target = path ?? stageSet.columns.find((column) => column.id === columnId)?.on;
    if (columnId === stageSet.focus && (editing(target) || (!target && !current.current.doc))) {
      setView('note');
      return;
    }
    if (!(await saveFirst())) return false;
    if (!target) {
      unload();
      changeStage((set) => focusStage(set, columnId));
    } else if (editing(target)) {
      remakeEditor();
      setSearchTarget(undefined);
      changeStage((set) => place(set, target, columnId));
    } else
      return open(space, fileEntry(target, classify(space, target)), undefined, 'reveal', columnId);
    setView('note');
  }
  /**
   * Closes a tab; when the editor held it, the column's next tab comes on show. False when
   * its note could not be saved and stays, as for a column.
   */
  async function closeStageTab(columnId: string, path: string) {
    if (!active) return;
    const space = active;
    const held = columnId === stageSet.focus && editing(path);
    if (held && !(await saveFirst())) return false;
    const next = closeStageTabOf(stageSet, columnId, path);
    changeStage((set) => closeStageTabOf(set, columnId, path));
    if (!held) return;
    const after = focused(next).on;
    // A file that cannot be opened leaves the vault's home rather than the closed tab's note.
    if (
      !after ||
      !(await open(space, fileEntry(after, classify(space, after)), undefined, 'reveal', columnId))
    )
      unload();
  }
  /** Closes a column; the focus, when it was there, moves beside it with the editor. */
  async function closeStageColumn(columnId: string) {
    if (!active) return;
    const space = active;
    const next = closeStageColumnOf(stageSet, columnId);
    const held = columnId === stageSet.focus;
    if (held && !(await saveFirst())) return false;
    changeStage((set) => closeStageColumnOf(set, columnId));
    if (!held) return;
    const after = focused(next).on;
    if (editing(after)) {
      remakeEditor();
      setSearchTarget(undefined);
    } else if (
      !after ||
      !(await open(
        space,
        fileEntry(after, classify(space, after)),
        undefined,
        'reveal',
        next.focus,
      ))
    )
      unload();
  }
  /** Opens the file on show in a new column beside, which takes the focus. */
  async function splitStage() {
    if (!active || stageSet.columns.length >= stageColumnLimit || !(await saveFirst())) return;
    setSearchTarget(undefined);
    changeStage(splitStageOf);
  }
  /**
   * Shows a file on the stage. One irori cannot show goes to its application,
   * or, for a path an agent's reply named, only to its folder: a reply never
   * gets to launch a program.
   */
  async function open(
    space: Space,
    entry: Entry,
    navigation?: Jump,
    elsewhere: 'launch' | 'reveal' = 'launch',
    column?: string,
    tab?: TabUse,
  ) {
    if (gitBusy) return false;
    // Only the person's last choice comes on show: a slow read that finishes after
    // another note, vault or workspace was chosen is dropped. True then, as the
    // newer choice leaves the caller nothing to fall back to.
    const generation = ++opening.current;
    const superseded = () => generation !== opening.current;
    try {
      if (entry.blocked) {
        setStatus(entry.blocked);
        return false;
      }
      // The note the editor holds only comes back on show, as by its tab, whatever it waits for.
      if (!column && editing(entry.path, space.scopeId)) {
        if (navigation) {
          await save();
          await reconcile();
          if (superseded()) return true;
          jumpInNote(navigation);
        } else void reconcile();
        clearNoteError('open');
        if (tab === 'keep') keepTab(space.scopeId, entry.path);
        showNote();
        return true;
      }
      if (!(await saveFirst())) return false;
      if (sending && space.scopeId !== active?.scopeId) {
        setError(t('送信中は vault を切り替えられません。', "Can't switch vaults while sending."));
        return false;
      }
      // Any file may be text; one whose bytes are not, or a viewer file over 100 MiB, goes to its application.
      const next = opensInIrori(entry.path)
        ? await readFile(space.scopeId, entry.path).catch((error) => {
            const detail = error instanceof Error ? error.message : String(error);
            if (viewerKind(entry.path) && /100 MiB/i.test(detail)) return undefined;
            if (textFilePattern.test(entry.path) || viewerKind(entry.path)) throw error;
            return undefined;
          })
        : undefined;
      if (superseded()) return true;
      // What was typed into the note on show while this one was read is saved before it goes.
      if (next && !(await saveFirst())) return false;
      if (superseded()) return true;
      if (next) {
        setActive(space);
        show(next, typeof navigation === 'function' ? navigation(next) : navigation, column, tab);
      } else if (elsewhere === 'reveal' && space.host)
        await host.downloadEntry(space.scopeId, entry.path);
      else if (elsewhere === 'reveal') await host.revealEntry(space.scopeId, entry.path);
      else await host.openExternal(space.scopeId, entry.path);
      return true;
    } catch (e) {
      if (superseded()) return true;
      reportNote(e, 'open');
      return false;
    }
  }
  /**
   * Sends the next queued instruction of a conversation that is not on show: its
   * run ended while the person looked at another conversation, vault or irori mode.
   * The conversation on show sends its own queue from its column. A queue that
   * cannot go on waits for the person.
   */
  async function sendNextQueued(scopeId: string, conversationId: string) {
    if (draining.current.has(conversationId)) return;
    draining.current.add(conversationId);
    try {
      const open = current.current;
      // A note of that brain in conflict must be settled before its AI reads it.
      if ((open.doc?.scopeId === scopeId && open.external) || !(await save()))
        return board.hold(conversationId);
      await launch(scopeId, conversationId, () =>
        host.startNextQueued(scopeId, conversationId, workspace?.id, true),
      );
    } catch (error) {
      board.hold(conversationId);
      report(error);
    } finally {
      draining.current.delete(conversationId);
    }
  }
  /** An owner's queues changed outside its columns: they, the history and the board read them again. */
  function queueChanged(scopeId: string) {
    refreshConversations(scopeId);
    board.get().read(scopeId);
    setQueueSignal((signal) => ({ n: signal.n + 1, scopeId }));
  }
  /** `refuseUnseen`, with every place that shows the queue reading it again. */
  function showUnseen(
    scopeId: string,
    waiting: readonly QueuedMessage[],
    shown: readonly QueuedMessage[],
  ) {
    try {
      refuseUnseen(waiting, shown);
    } catch (error) {
      queueChanged(scopeId);
      throw error;
    }
  }
  /** Reads a conversation's queue before it goes on, and refuses one the person was not shown. */
  async function onlyShown(
    scopeId: string,
    { id, agent }: { id: string; agent: AgentId },
    shown: readonly QueuedMessage[],
  ) {
    const value = await host.agentConversation(scopeId, agent, id, workspace?.id);
    showUnseen(scopeId, value.queued, shown);
  }
  /**
   * Puts an owner's conversation in its first column, which irori mode's dialogue shows
   * too. The irori agent's has to be this workspace's (ADR 017 D4).
   */
  async function showOwnerConversation(scopeId: string, id: string | null, next: AgentId) {
    if (scopeId !== you?.id) {
      remember(scopeId, next);
      if (id) showConversation(scopeId, id, next);
      else setShown(({ [scopeId]: _, ...rest }) => rest);
      return;
    }
    if (!id || !yourKey || !workspace) return;
    // The host refuses a conversation kept for another workspace.
    await host.agentConversation(you.id, next, id, workspace.id);
    chooseYour({ ...yourChoice, agent: next });
    showConversation(yourKey, id, next);
  }
  /** Shows a conversation in irori mode's dialogue, whichever agent of the workspace has it. */
  const dialogueAsked = useRef(0);
  async function showInDialogue(scopeId: string, id: string | null, next: AgentId) {
    const asked = ++dialogueAsked.current;
    await showOwnerConversation(scopeId, id, next);
    // Another was asked for while the host looked this one up.
    if (asked !== dialogueAsked.current) return;
    setDialogueId(scopeId === you?.id ? undefined : scopeId);
    setDialogueShown(true);
    if (levelNow.current !== 'routines') goToLevel('overview');
  }
  useEffect(() => {
    if (!arriving) return;
    const { profile, place, x } = arriving;
    // It is a tab of its own, with its place, even beside a tab of the same workspace (ADR 067).
    const tab = tabOf(profile, crypto.randomUUID());
    if (place) tabViews.current[tab.key] = place;
    // It joins the tabs where it was let go, so the window it left lets go of it, and comes
    // on show as a click on it would bring it (ADR 064).
    const index = x === undefined ? workspaceTabs.length : stripIndexAt(x);
    setWorkspaceTabs((all) => insertTab(all, tab, index));
    showTab(tab);
  }, [arriving]);
  /** Where the workspace on show is, to come back to (ADR 037 D6). */
  const placeOnShow = (): TabPlace => ({
    level,
    iroriFrame,
    dialogue: dialogueVault?.scopeId,
    scopeId: active?.scopeId,
    lanes: lanes.length > 1 ? lanes : undefined,
    iroriFile: iroriFile && { scopeId: iroriFile.scopeId, path: iroriFile.path },
  });
  /**
   * Brings a tab on show where it was left, or `at` the place the home says: the tab `key`
   * names, or else the workspace's first tab, or else a new tab of it after the one on show.
   */
  async function openWorkspace(
    profile: WorkspaceProfile,
    key?: string,
    at?: Partial<TabPlace> & Pick<TabPlace, 'level'>,
  ) {
    const before = key
      ? workspaceTabs.find((tab) => tab.key === key)
      : workspaceTabs.find((tab) => tab.id === profile.id);
    const tabKey = before?.key ?? key ?? crypto.randomUUID();
    if (gitBusy || movingTabs.includes(tabKey)) return;
    profile = profileOf(profile);
    keepLastWorkspace(profile.id);
    // The tab on show remembers where it was left.
    if (shownTab && workspaceTabs.some((tab) => tab.key === shownTab))
      tabViews.current[shownTab] = placeOnShow();
    const was = tabViews.current[tabKey];
    // A workspace opened anew comes back with the lanes this device last showed of it.
    const kept = was ? undefined : lanesToOpen(currentKeptLanes(profile.id), profile.scopeIds);
    const left: TabPlace | undefined = at ? { lanes: kept?.lanes, ...was, ...at } : was;
    setBrainMode('files');
    setGitReview(false);
    setSources({});
    const available = spacesNow.current.filter((space) => profile.scopeIds.includes(space.scopeId));
    const shown =
      available.find((space) => space.scopeId === (left?.scopeId ?? kept?.focus)) ?? available[0];
    setWorkspaceTabs((all) => openTab(all, tabOf(profile, tabKey), shownTab));
    setShownTab(tabKey);
    setWorkspace(profile);
    setScene(undefined);
    levelNow.current = left?.level ?? 'brain';
    setLevel(left?.level ?? 'brain');
    setIroriFrame(left?.iroriFrame);
    setDialogueId(left?.dialogue);
    setIroriFile(left?.iroriFile);
    setIroriTask(undefined);
    setTaskView(undefined);
    setView('note');
    // A tab left with a vault beside (ADR 038) comes back with it as a lane.
    setLaneIds(
      left?.lanes ??
        (left?.side && left.scopeId ? [left.scopeId, left.side] : undefined) ??
        kept?.lanes,
    );
    if (kept?.parts) setLaneParts((all) => ({ ...all, ...kept.parts }));
    // Opening a workspace is no move of the focus between its lanes: the window's
    // folds stay out of the parts its lanes were left with.
    focusedBefore.current = shown?.scopeId;
    setActive(shown);
    activeNow.current = shown?.scopeId;
    unload();
    setStartup(false);
    setConnecting(true);
    try {
      // The vault's stage comes back as it was left, if its note is still there.
      const reopened = !shown || (await reopenStage(shown, undefined, true));
      // The workspace's connections are linked if they are not yet. Those of vaults an
      // edit took out of it stay: a connection belongs to its vault (ADR 073).
      // A vault on an SSH host links its connections there as its host starts (ADR 083).
      for (const id of available.filter((space) => !space.host).map((space) => space.scopeId))
        for (const connection of await host.cloudConnections(id).catch((error) => {
          report(error);
          return [];
        })) {
          if (connection.state !== 'unconfigured' && connection.state !== 'mounted') {
            await host.connectCloud(id, connection.mountId).catch(() => {
              setStatus(t('接続できないクラウドがあります。', 'A cloud could not connect.'));
            });
          }
        }
      // A document of a connected folder comes on show once the folder is linked.
      if (shown && !reopened) await reopenStage(shown);
    } catch (error) {
      report(error);
    } finally {
      setConnecting(false);
      bump();
    }
  }
  /** Opens a conversation from the home where it belongs: on a vault's screen, or in irori mode (ADR 113). */
  function openFromHome(profile: WorkspaceProfile, to: HomeDestination) {
    board.acknowledge(to.id);
    const irori = to.owner === 'irori';
    if (irori) chooseYour({ ...yourChoice, agent: to.agent });
    else remember(to.scopeId, to.agent);
    showConversation(irori ? `${to.scopeId}@${profile.id}` : to.scopeId, to.id, to.agent);
    if (to.vault) openDock(to.owner, to.vault);
    else setDialogueShown(true);
    void openWorkspace(
      profile,
      undefined,
      to.vault
        ? { level: 'brain', scopeId: to.vault }
        : { level: 'overview', dialogue: irori ? undefined : to.scopeId },
    );
  }
  /** The open tabs take their workspaces' newest profiles; a workspace no longer saved stays as it was. */
  function renewTabs(profiles: WorkspaceProfile[]) {
    setWorkspaceTabs((all) =>
      all.map((tab) => {
        const saved = profiles.find((profile) => profile.id === tab.id);
        return saved ? tabOf(saved, tab.key) : tab;
      }),
    );
  }
  /**
   * A drop from one vault's knowledge into another's (ADR 038): links between what
   * moves and what stays break, so the person agrees first when there are any.
   */
  async function moveFromVault(fromScopeId: string, entry: Entry, to: Space, directory: string) {
    const from = spaces.find((space) => space.scopeId === fromScopeId);
    if (!from || gitBusy || fromScopeId === to.scopeId) return;
    try {
      if (!(await saveFirst())) return;
      const { links, incomplete } = await host.vaultMoveLinks(fromScopeId, entry.path);
      const move = { from, entry, to, directory, links, incomplete };
      if (links || incomplete) setVaultMove(move);
      else await carryToVault(move);
    } catch (error) {
      report(error);
    }
  }
  async function carryToVault(move: { from: Space; entry: Entry; to: Space; directory: string }) {
    setVaultMove(undefined);
    try {
      // The open note follows inside the operation, as in a move within a vault:
      // the check that ends it would otherwise read the note where it no longer is.
      await organize(async () => {
        const moved = await host.moveToVault(
          move.from.scopeId,
          move.entry.path,
          move.to.scopeId,
          move.directory,
        );
        await entryChanged({
          scopeId: move.from.scopeId,
          toScopeId: move.to.scopeId,
          action: 'move',
          from: move.entry.path,
          to: moved.entry.path,
          notice: moved.notice,
        });
      });
    } catch (error) {
      report(error);
    }
  }
  function showConnections(target: CloudRoot) {
    setConnectionTarget(target);
    setConnectionsOpen(true);
  }

  // The open document and the references follow a moved entry and leave with a deleted one.
  async function entryChanged(change: EntryChange) {
    const under = (ref: SourceRef) =>
      ref.scopeId === change.scopeId &&
      (ref.path === change.from || ref.path.startsWith(`${change.from}/`));
    const follow = (ref: SourceRef): SourceRef | undefined =>
      change.action === 'delete'
        ? undefined
        : {
            scopeId: change.toScopeId ?? ref.scopeId,
            path: change.to + ref.path.slice(change.from.length),
          };
    // Tabs follow within their vault; what went to another vault leaves them.
    const stage = followStage(
      change.scopeId,
      moved(
        change.from,
        change.action === 'delete' || (change.toScopeId && change.toScopeId !== change.scopeId)
          ? undefined
          : change.to,
      ),
    );
    const open = current.current.doc;
    if (open && under(open)) {
      const next = follow(open);
      const written = next && !open.readOnly && !open.viewer;
      if (written) await followNote(open, next);
      const reopened =
        next &&
        !written &&
        (await host.read(next.scopeId, next.path).catch((error) => {
          report(error);
          return undefined;
        }));
      if (reopened) load(reopened);
      else if (!written) {
        unload();
        // The focused column shows the tab beside the one that left.
        const space = spaces.find((item) => item.scopeId === change.scopeId);
        if (space) await reopenStage(space, stage);
      }
    }
    updateSources((all) =>
      all.flatMap((ref) => {
        if (!under(ref)) return [ref];
        const moved = follow(ref);
        return moved ? [moved] : [];
      }),
    );
    bump(change.scopeId);
    if (change.action !== 'delete' && change.toScopeId) bump(change.toScopeId);
    setStatus(
      change.action === 'delete'
        ? t('削除しました', 'Deleted')
        : [
            change.action === 'rename' ? t('名前を変更', 'Renamed') : t('移動', 'Moved'),
            change.notice,
          ]
            .filter(Boolean)
            .join(' · '),
    );
  }
  /**
   * The note being written goes on under its new name: its editor stays, and what was typed
   * while it moved is kept and saved there. What the move wrote in it, as links that led
   * from its old place, is read once the change is over, as any version from outside.
   */
  async function followNote(from: SourceRef, next: SourceRef) {
    // A save under the old name is answered first.
    while (saving.current) await saving.current;
    const { doc, buffer } = current.current;
    if (doc?.scopeId !== from.scopeId || doc.path !== from.path) return;
    const words = editor.current?.getText() ?? buffer;
    const followed = { ...doc, ...next };
    const isPage = ({ scopeId, path }: SourceRef) => {
      const space = spaces.find((item) => item.scopeId === scopeId);
      return !!space && isPropertyPage(space, path);
    };
    // Another kind of file is shown another way.
    const another = modeOf(next.path) !== modeOf(doc.path);
    if (another) setMode(modeOf(next.path));
    if (another || isPage(doc) !== isPage(next)) remakeEditor();
    const external = current.current.external && { ...current.current.external, ...next };
    current.current = { ...current.current, doc: followed, buffer: words, external };
    setExternal(external);
    setDoc(followed);
    setBuffer(words);
    placeOnStage(next);
    // Its drafts too: those this window stored under the old name are not left there.
    const { known } = kept.current;
    kept.current = { ...keptAs(), known, state: 'refused' };
    if (await keepDraft(words)) await host.draft(doc, undefined, known).catch(() => {});
  }
  /**
   * Runs a change to the vault's files that the open note must not race: it is
   * saved first, and the change waits while an agent, Git or a connection works.
   * What is only `adding` to the vault does not wait for its agents. One change goes after
   * another: a second one names the files as the first leaves them.
   */
  function organize<T>(operation: () => Promise<T>, adding = false) {
    const waits = changes.current++ > 0 ? 1 : 0;
    setChangesWaiting((count) => count + waits);
    if (waits) setStatus('');
    const turn = organized.current.then(() => {
      setChangesWaiting((count) => count - waits);
      return organizeNow(operation, adding);
    });
    organized.current = turn.catch(() => {}).then(() => changes.current--);
    return turn;
  }
  async function organizeNow<T>(operation: () => Promise<T>, adding: boolean) {
    if ((!adding && (running || sending || queuedHere)) || gitBusy || connecting)
      throw Error(t('作業中はファイルを整理できません。', "Can't organize files while busy."));
    if (!(await save()))
      throw Error(t('開いているノートを保存してください。', 'Save the open note first.'));
    reconciliation.current++;
    organizing.current = true;
    moving.current = !adding;
    try {
      return await operation();
    } finally {
      organizing.current = false;
      moving.current = false;
      void reconcile();
    }
  }
  /**
   * Copies files and folders from the file manager into a folder of the vault,
   * under free names, with the folders' contents in the folders made for them.
   * A file of any size crosses to the host piece by piece.
   */
  async function bringIn(space: Space, directory: string, items: Brought[]) {
    const total = broughtFiles(items);
    let added = 0;
    const piece = async (file: File, start: number) => {
      const end = Math.min(file.size, start + broughtChunkBytes);
      const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());
      // A file that shrank while it was read would leave its copy short.
      if (bytes.length !== end - start)
        throw Error(t(`${file.name} の大きさが変わりました。`, `${file.name} changed size.`));
      return bytes;
    };
    const copy = async (folder: string, name: string, file: File) => {
      const made = await host.createEntry(space.scopeId, folder, {
        kind: 'file',
        name,
        bytes: await piece(file, 0),
        size: file.size,
      });
      if (!made.upload) return;
      try {
        for (let start = broughtChunkBytes; start < file.size; start += broughtChunkBytes) {
          setStatus(
            t(
              `追加中… ${name} ${Math.floor((start / file.size) * 100)}%`,
              `Adding… ${name} ${Math.floor((start / file.size) * 100)}%`,
            ),
          );
          await host.appendEntry(made.upload, await piece(file, start));
        }
      } catch (error) {
        await host.discardEntry(made.upload).catch(() => {});
        throw error;
      }
    };
    const place = async (folder: string, list: Brought[]) => {
      for (const item of list) {
        if (!('file' in item)) {
          const made = await host.createEntry(space.scopeId, folder, {
            kind: 'folder',
            name: item.name,
            brought: true,
          });
          await place(made.path, item.entries);
        } else {
          await copy(folder, item.name, item.file);
          added++;
          if (total > 1) setStatus(t(`追加中… ${added}/${total}`, `Adding… ${added}/${total}`));
        }
      }
    };
    try {
      await place(directory, items);
    } finally {
      bump(space.scopeId);
    }
    setStatus(added ? t(`${added} 件のファイルを追加`, `Added ${added} files`) : '');
  }
  /**
   * Keeps a page an agent wrote inside its reply as a file, and shows it (ADR 105). The
   * irori agent has no vault of its own: its page goes to the one on the stage. A page
   * already kept there is opened, not kept twice.
   */
  async function keepPage({ scopeId, title, text, note }: WrittenPage) {
    const own = workspaceSpaces.find((item) => item.scopeId === scopeId);
    const space = own ?? active;
    if (!space) return;
    const declared = await host.notesDeclaration(space.scopeId).catch(() => null);
    const folders = pageFolders(space, own && note, declared?.fields.newNoteDirectory);
    let folder = folders.pop()!;
    for (const wanted of folders)
      if (
        await host.entries(space.scopeId, wanted).then(
          () => true,
          () => false,
        )
      ) {
        folder = wanted;
        break;
      }
    const name = pageFileName(title);
    const wanted = folder ? `${folder}/${name}` : name;
    const there = await host.read(space.scopeId, wanted).catch(() => undefined);
    const path =
      there?.text === text
        ? wanted
        : (
            await host.createEntry(space.scopeId, folder, {
              kind: 'file',
              name,
              bytes: new TextEncoder().encode(text),
            })
          ).path;
    bump(space.scopeId);
    act.openPath({ scopeId: space.scopeId, path });
  }
  // Pane sizes are the user's, not the stylesheet's: the group remembers each
  // layout per set of visible panes.
  // The identifiers must describe the panes actually on screen: the group stores
  // a layout per configuration, and a set that is only partly rendered would be
  // written under one name and looked for under another.
  const windowItems = useWindowItems();
  const boardShown = windowItems.sessions && !!workspace;
  // A vault's right frame (ADR 113 decision 9): the page of what is open, and under it the
  // Sandbox of the session on show. With nothing open there the Sandbox stands alone.
  const sandboxOn = windowItems.sandbox;
  // The task each conversation was opened in beside another, for its Sandbox to be on show at once.
  const [joinedTasks, setJoinedTasks] = useState<Record<string, string>>({});
  const [pageAway, setPageAway] = useState(false);
  // As it was last asked, for a press that turns it round before the window has followed.
  const pageAwayNow = useRef(false);
  const putPageAway = (away: boolean) => {
    pageAwayNow.current = away;
    setPageAway(away);
  };
  const onPage = view !== 'note' || !!doc || !!gitReview || stageSet.columns.length > 1;
  // The window's web pages stand in a column of the vault's screen (ADR 100, 102).
  const [webOpen, setWebOpen] = useState(false);
  const [stageHidden, setStageHidden] = useState(false);
  // The vault panel folds to nothing and comes back as wide as it was.
  const [brainHidden, setBrainHidden] = useState(false);
  const [filesLayout, setFilesLayout] = useState<'normal' | 'auto-folded' | 'reopened'>('normal');
  const filesRequested = filesLayout === 'reopened';
  // A row too narrow for all of it: the Sandbox with no page above it gives way first, until
  // the person asks for it there.
  const [sandboxLayout, setSandboxLayout] = useState<'normal' | 'auto-folded' | 'asked'>('normal');
  const filesMin = 220;
  const pageShown = !sandboxOn || !(panel || webOpen) || (onPage && !pageAway);
  const sandboxMin = 220;
  const sandboxYields = !pageShown && sandboxLayout === 'auto-folded';
  const usualStageMin = pageShown ? (lanes.length > 1 ? 200 : 360) : sandboxMin;
  const stageMin = filesRequested ? 200 : usualStageMin;
  // What stands beside the page at the least: the agents, and the web pages.
  const besideMin = (panel ? 300 : 0) + (webOpen ? webMinimum : 0);
  // Every column's least width with its handles: under that they would all be squeezed.
  const agentsMin = columns.length * agentMinimum;
  const rowMin =
    filesMin + stageMin + (webOpen ? webMinimum : 0) + (panel ? agentsMin : 0) + columns.length + 3;
  // A note is read at 480 px or more after the rail, handles and visible side panes. A second
  // stage column also needs its minimum of 200 px beside the active one.
  const readingMin = 480 + (stageSet.columns.length - 1) * 200 + filesMin + besideMin + 2;
  const reading = view === 'note' && !!doc && pageShown;
  // Without this much the tree folds away while anything stands beside the page. Judged
  // with the page's usual width, so that a tree opened again in a narrow window stays.
  const usualRow = rowMin - stageMin + (sandboxYields ? 0 : usualStageMin);
  const treeBudget = reading ? Math.max(readingMin, usualRow) : usualRow;
  const besidePage = !startup && level === 'brain' && (panel || webOpen);
  // A distinct ID keeps the automatic fold out of the widths the person chose.
  // Registered panels change configuration without unmounting the tree or agent.
  const autoFoldFiles = filesLayout === 'auto-folded' && besidePage;
  const filesPaneId = autoFoldFiles ? 'brain-compact' : 'brain';
  // The vault screen's columns in the person's order (ADR 102): every one of them, an agent
  // too, stands anywhere.
  const columnOrder = useColumnOrder();
  const rowColumns = useMemo(() => {
    const agents = panel ? columns.map((column) => column.id) : [];
    const usual = ['files', ...agents, ...(webOpen ? ['web'] : []), 'page'];
    return { usual, placed: orderColumns(usual, columnOrder) };
  }, [columns, panel, webOpen, columnOrder]);
  const placeOf = (key: ColumnKey) => rowColumns.placed.indexOf(key);
  const row = useColumnRow({
    storage: 'react-resizable-panels:irori-islands',
    beside: panel,
    compact: autoFoldFiles,
    yielding: sandboxYields,
    columns: rowColumns.placed.map((key): RowColumn => {
      if (key === 'files')
        return { key, id: filesPaneId, min: autoFoldFiles ? 0 : filesMin, max: 480, width: 280 };
      if (key === 'page')
        return pageShown
          ? { key, id: 'stage', min: stageMin, width: 'half' }
          : { key, id: 'stage', min: stageMin, width: 340, as: 'sandbox' };
      if (key === 'web') return { key, id: 'web', min: webMinimum, width: 'half' };
      return { key, id: agentPane(key), min: agentMinimum, width: key === 'main' ? 352 : 340 };
    }),
  });
  const islandElement = row.group.elementRef;
  useEffect(() => {
    const group = islandElement.current;
    if (!besidePage || !group) {
      setFilesLayout('normal');
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (!width) return;
      if (width >= treeBudget) {
        setFilesLayout('normal');
      } else if (stageHidden) {
        // The page put away leaves its room to the tree; one the person opened stays theirs.
        if (width >= rowMin - stageMin)
          setFilesLayout((now) => (now === 'auto-folded' ? 'normal' : now));
      } else if (!filesRequested) {
        setFilesLayout('auto-folded');
      }
    });
    observer.observe(group);
    return () => observer.disconnect();
  }, [besidePage, treeBudget, rowMin, stageMin, stageHidden, filesRequested]);
  // The files out of the row by the person's choice leave their room to the Sandbox.
  const sandboxRow =
    rowMin - stageMin + sandboxMin - (brainHidden && !autoFoldFiles ? filesMin : 0);
  useEffect(() => {
    const group = islandElement.current;
    if (!besidePage || !group) return setSandboxLayout('normal');
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (!width) return;
      setSandboxLayout((now) =>
        width >= sandboxRow ? 'normal' : now === 'asked' ? now : 'auto-folded',
      );
    });
    observer.observe(group);
    return () => observer.disconnect();
  }, [besidePage, sandboxRow]);
  // The stage's own columns keep their widths per set of columns (ADR 052).
  const stagePanes = useMemo(() => stageSet.columns.map((column) => column.id), [stageSet.columns]);
  const stageLayout = usePanelLayout('irori-stage-columns', stagePanes);
  // A run, a send, queued work or a connection holds what changes the brain on show.
  // The irori agent's run holds the vaults handed to it for what moves their files or
  // changes their connections; Git waits only for a run in the vault itself (ADR 114).
  const heldHere = !!active && heldByYou(active.scopeId);
  // The queues of the vault columns' conversations, which follow the vault on show.
  const queuedHere = columns.reduce(
    (sum, column) =>
      ownerOf(column) === 'vault' ? sum + (columnStatus[column.id]?.queued ?? 0) : sum,
    0,
  );
  const brainHeld = running || sending || queuedHere > 0 || heldHere;
  const brainLocked = brainHeld || connecting;
  // Other brains stay open to choose while this one's AI runs.
  const switchLocked = sending || connecting;
  const docSpace = doc ? spaces.find((s) => s.scopeId === doc.scopeId) : undefined;
  const docLayer = doc?.cloud
    ? 'contents'
    : docSpace && doc
      ? classify(docSpace, doc.path)
      : undefined;
  // The note's own controls show while the note is what the stage shows.
  const onNote = !!doc && view === 'note';
  const waitingDrafts = draftCount(doc?.draft);
  /** Says how the place a person went to is on show. */
  function sayJump(target: Navigation, shown: SearchShown | undefined) {
    const notice = navigationNotice(target, shown);
    setStatus(notice);
    // A failure stays until the next thing done.
    jumpNotice.current = shown ? notice : '';
  }
  /** The passage a jump selected is no longer selected, or no longer on show: its notice goes. */
  function leaveJump() {
    const notice = jumpNotice.current;
    jumpNotice.current = '';
    if (notice) setStatus((now) => (now === notice ? '' : now));
  }
  useEffect(() => {
    if (!onNote) leaveJump();
  }, [onNote]);
  /**
   * Opens the dock; with an owner, the first column shows that agent: the first of the
   * vault on show, or of `scopeId`, a vault this render does not show yet.
   */
  function openDock(owner?: ColumnOwner, scopeId?: string) {
    setPanel(true);
    if (owner)
      setColumns(
        (all) => all.map((column) => (column.id === 'main' ? { ...column, owner } : column)),
        scopeId,
      );
  }
  /** Adds feedback to this vault's first column and waits for the draft acknowledgement. */
  function draftReview(scopeId: string, text: string, files?: File[]): Promise<boolean> {
    if (active?.scopeId !== scopeId || pendingReview.current || connecting || gitBusy)
      return Promise.resolve(false);
    const owner = ownerOf(columns.find((column) => column.id === 'main') ?? firstColumns[0]);
    return new Promise((resolve) => {
      const seed = {
        scopeId,
        owner,
        text,
        files,
        placed: (saved: boolean) => {
          if (pendingReview.current !== seed) return;
          pendingReview.current = undefined;
          setReviewSeed(undefined);
          resolve(saved);
        },
      };
      pendingReview.current = seed;
      setReviewSeed(seed);
      openDock(owner);
    });
  }
  /**
   * Puts what was taken from a web page (ADR 100) in the box of the agent beside it: the
   * vault's first column, or irori mode's dialogue. The person writes what it is for and
   * sends it.
   */
  function handToAgent({ text = '', files }: Handed): Promise<boolean> {
    if (level === 'brain') {
      if (!active) return Promise.resolve(false);
      const first = columns.find((column) => column.id === 'main') ?? firstColumns[0];
      if (ownerOf(first) === 'irori' && you?.state !== 'ready') {
        openDock();
        return Promise.resolve(false);
      }
      return draftReview(active.scopeId, text, files);
    }
    if ((!dialogueVault && you?.state !== 'ready') || dialogueSeed) return Promise.resolve(false);
    return new Promise((resolve) =>
      setDialogueSeed({
        vault: dialogueVault?.scopeId,
        text,
        files,
        placed: (saved) => {
          setDialogueSeed(undefined);
          resolve(saved);
        },
      }),
    );
  }
  function closeDock() {
    setPanel(false);
  }
  /** Puts the column of sessions on irori mode or takes it off, as its window item does. */
  function showBoard(on: boolean) {
    void chooseWindowItems({ sessions: on }).catch(report);
  }
  /** The sessions' key turns irori mode's column of them, and brings irori mode from a vault. */
  function toggleBoard() {
    const on = currentWindowItems().sessions;
    if (level !== 'brain') return showBoard(!on);
    if (!on) showBoard(true);
    showOverview();
  }
  function toggleDock() {
    if (panel) closeDock();
    else openDock();
  }
  /** Whether the web pages fit beside the page, once a tree that may fold away has. */
  function webFits() {
    const width = islandElement.current?.clientWidth ?? 0;
    const files = row.away('files') || !filesRequested ? 0 : filesMin;
    return width >= files + stageMin + webMinimum + (panel ? agentsMin : 0);
  }
  // The web pages took the page's place, and give it back when they close.
  const webCovers = useRef(false);
  /** Brings the page back; where both do not fit, the web pages give it their place. */
  function uncoverPage() {
    webCovers.current = false;
    if (row.away('page') && webOpen && !webFits()) setWebOpen(false);
    putPageAway(false);
    row.fold({ page: false });
  }
  /** Folds the page away beside what else is open, once what is written on it is saved. */
  function coverPage() {
    void saveFirst().then((saved) => {
      if (saved) row.fold({ page: true });
    });
  }
  /** The web pages stand beside the page, or in its place where both do not fit. */
  function toggleWeb() {
    setWebOpen(!webOpen);
    if (webOpen) {
      if (webCovers.current) uncoverPage();
    } else if (!row.away('page') && !webFits()) {
      webCovers.current = true;
      coverPage();
    }
  }
  // The focus moving between lanes keeps what each lane showed (ADR 089 D2): the lane
  // left keeps the window's folds, and the lane coming into focus gets its own back.
  const focusedBefore = useRef<string>(undefined);
  useEffect(() => {
    if (!active) return;
    const before = focusedBefore.current;
    focusedBefore.current = active.scopeId;
    if (!before || before === active.scopeId || !lanes.includes(before)) return;
    const leaving = {
      files: !brainHidden,
      page: !stageHidden || sandboxYields,
      agents: panel,
    };
    const coming = laneParts[active.scopeId];
    setLaneParts((all) => ({ ...all, [before]: leaving }));
    if (!coming) return;
    if (coming.agents !== panel) {
      if (coming.agents) openDock();
      else closeDock();
    }
    applyLaneParts(coming);
  }, [active?.scopeId]);
  /** Gives the focused lane's columns the folds it showed. */
  function applyLaneParts(parts: LaneParts) {
    if (parts.files && autoFoldFiles && parts.agents) setFilesLayout('reopened');
    row.fold({ files: !parts.files, page: !parts.page });
  }
  /** Folds the vault panel away, or brings it back. */
  function showBrain(on: boolean) {
    if (on && autoFoldFiles) {
      // The Sandbox the person asked for in its place goes before anything is squeezed.
      if (!pageShown && sandboxLayout === 'asked') setSandboxLayout('auto-folded');
      else setFilesLayout('reopened');
    }
    row.fold({ files: !on });
  }
  function toggleBrain() {
    showBrain(row.away('files'));
  }
  /** Whether the page is in sight, as last asked. */
  const pageInSight = () =>
    !row.away('page') && (!sandboxOn || !(panel || webOpen) || (onPage && !pageAwayNow.current));
  /** The lane header and keyboard both keep the page, the web pages or the agents open. */
  function togglePage() {
    if (!pageInSight()) {
      // With nothing open, the page is the vault's home.
      if (!onPage) setView('home');
      return uncoverPage();
    }
    void saveFirst().then((saved) => {
      // A press made while the note was being saved has folded it: this one takes that back.
      if (!pageInSight()) return uncoverPage();
      if (!saved) return;
      if (!panel && !webOpen) openDock();
      if (sandboxOn) putPageAway(true);
      else row.fold({ page: true });
    });
  }
  /** The Sandbox takes the frame with it when no page stands above it, and brings it back. */
  function toggleSandbox() {
    const show = (on: boolean) => void chooseWindowItems({ sandbox: on }).catch(report);
    if (sandboxOn && !row.away('page')) {
      if (!pageInSight()) row.fold({ page: true });
      return show(false);
    }
    // Only what was asked for comes back with the frame.
    if (row.away('page')) putPageAway(true);
    if (!sandboxOn) show(true);
    setSandboxLayout((now) => (now === 'auto-folded' ? 'asked' : now));
    row.fold({ page: false });
  }
  /**
   * Adds a column beside `after`, showing the same agent: in the vault on show, taking
   * its room from the page, or in a lane beside it (ADR 089).
   */
  function splitColumn(after: DockColumn, scopeId = active?.scopeId ?? '') {
    const used = (columnSets[scopeId] ?? firstColumns)
      .map((column) => Number(column.id))
      .filter(Number.isFinite);
    const id = String(Math.max(1, ...used) + 1);
    if (Number(id) > 64) return;
    forgetPlace(id);
    setColumns((all) => {
      const at = all.findIndex((column) => column.id === after.id);
      return [...all.slice(0, at + 1), { id, owner: after.owner }, ...all.slice(at + 1)];
    }, scopeId);
  }
  function closeColumn(column: DockColumn, scopeId = active?.scopeId ?? '') {
    const here = scopeId === active?.scopeId;
    const columns = columnSets[scopeId] ?? firstColumns;
    const at = (id: string) => sourcesAt(id, scopeId);
    const drop = (id: string) => {
      setSources(({ [at(id)]: _, ...rest }) => rest);
      setColumnStatus(({ [id]: _, ...rest }) => rest);
    };
    if (column.id !== 'main') {
      setColumns((all) => all.filter((item) => item.id !== column.id), scopeId);
      return drop(column.id);
    }
    // The first column closes alone: the one beside it takes its place with its
    // conversation, tabs and references. The dock closes with its last column,
    // and a lane beside the one on show hides its agents.
    const next = columns.find((item) => item.id !== 'main');
    if (!next)
      return here
        ? closeDock()
        : setLaneParts((all) => ({
            ...all,
            [scopeId]: { ...(all[scopeId] ?? firstParts), agents: false, page: true },
          }));
    takePlace(next.id);
    const ownerKey = ownerOf(next) === 'irori' ? yourKey : scopeId;
    if (ownerKey) {
      const from = slot(next.id, ownerKey);
      setShown(({ [from]: moved, [ownerKey]: _, ...rest }) =>
        moved ? { ...rest, [ownerKey]: moved } : rest,
      );
      setTabs(({ [from]: moved, ...rest }) => ({ ...rest, [ownerKey]: moved ?? [] }));
      if (ownerKey === yourKey) swapIroriDrafts(next.id);
    }
    setSources(({ [at(next.id)]: moved, [at('main')]: _, ...rest }) =>
      moved ? { ...rest, [at('main')]: moved } : rest,
    );
    setColumnStatus(({ [next.id]: moved, main: _, ...rest }) =>
      moved ? { ...rest, main: moved } : rest,
    );
    // Its unsent words and files come too (#892). The closed column's stay on the device
    // under the number it frees, as a later column's do when it closes (ADR 021 D2).
    const root = spaces.find((item) => item.scopeId === scopeId)?.root ?? '';
    for (const agentId of scopeId ? agentIds : []) {
      const [first, beside] = [1, columnNumber(next.id)].map((number) =>
        composerDraft(scopeId, agentId, number),
      );
      swapComposers(first, beside, root);
    }
    setColumns(
      (all) =>
        all
          .filter((item) => item.id !== next.id)
          .map((item) => (item.id === 'main' ? { ...item, owner: next.owner } : item)),
      scopeId,
    );
  }
  function keepOrder(order: ColumnKey[]) {
    void chooseColumnOrder(order).catch(report);
  }
  /**
   * A new agent column opens beside the one it came from, whatever place a column of its
   * number had, unless one is open under that number elsewhere.
   */
  function forgetPlace(key: ColumnKey) {
    const open = Object.values(columnSets).flat();
    if (columnOrder.includes(key) && !open.some((column) => column.id === key))
      keepOrder(forgetColumn(columnOrder, key));
  }
  /** The column that goes on as the first one stays where it stands: only its name changes. */
  function takePlace(key: ColumnKey) {
    if (columnOrder.includes(key)) keepOrder(renameColumn(columnOrder, key, 'main'));
  }
  function showOverview() {
    if (workspaceSpaces.length) goToLevel('overview');
  }
  /** Opens irori mode's right frame on its files or the web pages, or closes it. */
  function toggleFrame(frame: IroriFrame) {
    setIroriFrame(iroriFrame === frame ? undefined : frame);
  }
  /**
   * Shows a file in irori mode's right frame (ADR 068), so the dialogue stays in view
   * while it is read. From the routines page, irori mode comes back.
   */
  function readInIrori(scopeId: string, path: string, at?: Omit<PreviewTarget, 'n'>) {
    fileTargets.current += 1;
    setIroriFile({ scopeId, path, target: at && { ...at, n: fileTargets.current } });
    setIroriTask(undefined);
    setIroriFrame('files');
    goToLevel('overview');
  }
  /** A row chosen in the right frame's trees: read there, or opened in its application. */
  function openInIrori(space: Space, entry: Entry) {
    if (entry.blocked) setStatus(entry.blocked);
    else if (!opensInIrori(entry.path))
      void host.openExternal(space.scopeId, entry.path).catch(report);
    else readInIrori(space.scopeId, entry.path);
  }
  /** Opens a file in its vault, at the place it names: the right frame's **vault で編集**, or a path. */
  function openInVault(scopeId: string, path: string, at?: Omit<PreviewTarget, 'n'>) {
    const space = workspaceSpaces.find((item) => item.scopeId === scopeId);
    if (!space) return;
    const rich = /\.md$/i.test(path);
    void open(
      space,
      fileEntry(path, classify(space, path)),
      at
        ? (doc) => {
            if (at.search) return at.search;
            const found = lineTarget(doc.text, at.line, rich);
            return found && { ...found, pointed: true };
          }
        : undefined,
      'reveal',
    );
  }
  // The rail, the brain panel, the status bar and the dock's columns are memoised, so
  // a keystroke in the editor re-renders none of them. They take their actions under
  // identities that never change; each still does what the latest render's would.
  const act = useStableFunctions({
    report,
    draftReview,
    openSession,
    closeSession,
    joinVault: (space: Space) => void joinVault(space).catch(report),
    remoteVaultRemoved: (scopeId: string) =>
      void vaultRemoved(
        scopeId,
        t('vault を一覧から外しました。', 'Took the vault off the list.'),
      ).catch(report),
    saveOpen,
    onlyShown,
    launch,
    addRun,
    resetRequests,
    display,
    leaveWorkspace,
    showTab,
    closeTabs: (keys: string[]) => void closeTabsOf(keys),
    duplicateTab,
    moveOut,
    // A drag that ended sends no argument: the host checks how many it is given.
    dragTab: (drag?: { name: string; at: { x: number; y: number } }) =>
      void (drag ? host.dragTab(drag) : host.dragTab()).catch(report),
    // A tab dragged along the strip takes its new place; nothing else changes (ADR 065).
    reorderTab: (tab: WorkspaceTab, index: number) =>
      setWorkspaceTabs((all) => reorderTab(all, tab.key, index)),
    showOverview,
    showRoutines: () => goToLevel('routines'),
    // A column stands after another, or first, in every vault (ADR 102).
    moveColumn: (column: ColumnKey, after?: ColumnKey) =>
      keepOrder(placeColumn(columnOrder, rowColumns.usual, column, after)),
    resetColumns: () => keepOrder([]),
    // The web pages open where the person is: beside the vault's page, or in irori mode.
    showWeb: () => {
      if (level === 'brain' && active) toggleWeb();
      else if (level === 'overview') toggleFrame('web');
      else {
        setIroriFrame('web');
        goToLevel('overview');
      }
    },
    // The vault on show, chosen again in the rail, folds its panel away or brings it back,
    // once no note waits behind the page on show.
    selectFromRail: (space: Space) => {
      const here = level === 'brain' && space.scopeId === active?.scopeId;
      if (here && (onNote || !external)) toggleBrain();
      else void enterBrain(space);
    },
    openAdd: () => setAdd(true),
    openSearch,
    saveGroups: (groups: VaultGroup[]) => {
      if (!workspace) return;
      const before = workspace;
      setWorkspace({ ...workspace, groups });
      // The answer stands only while its workspace is on show and no later change was made (#1004).
      const change = ++groupChanges.current;
      const latest = (next: WorkspaceProfile) =>
        setWorkspace((open) =>
          open?.id === next.id && change === groupChanges.current ? next : open,
        );
      void host
        .saveWorkspaceGroups(workspace.id, groups)
        .then(latest)
        .catch((error) => {
          latest(before);
          report(error);
        });
    },
    changeBrainMode: (next: BrainMode) => {
      if (next === 'files') {
        setBrainMode('files');
        setGitReview(false);
      } else
        void saveFirst().then((saved) => {
          if (!saved) return;
          showBrain(true);
          setBrainMode('changes');
        });
    },
    openEntry: (space: Space, entry: Entry, tab?: TabUse) =>
      void open(space, entry, undefined, 'launch', undefined, tab),
    openPath: (target: PathTarget) => {
      if (you && target.scopeId === you.id) {
        if (you.state !== 'ready') return;
        setYouPointed((value) => ({ path: target.path, n: (value?.n ?? 0) + 1 }));
        goToLevel('you');
        return;
      }
      if (!workspaceSpaces.some((item) => item.scopeId === target.scopeId)) return;
      const at = target.line ? { line: target.line } : undefined;
      // From irori mode a file is read beside the dialogue; elsewhere it opens in its vault.
      if (
        (levelNow.current === 'overview' || levelNow.current === 'routines') &&
        opensInIrori(target.path)
      )
        readInIrori(target.scopeId, target.path, at);
      else openInVault(target.scopeId, target.path, at);
    },
    keepPage: (page: WrittenPage) => keepPage(page).catch(report),
    openInIrori,
    closeIroriFile: () => setIroriFile(undefined),
    /** A vault's own Sandbox is a folder of it: its files open there as any other. */
    openSandboxFile: (held: PlacedTask, file: string) => {
      const space =
        held.task.path === undefined
          ? undefined
          : workspaceSpaces.find((item) => item.scopeId === held.scopeId);
      const path = `${held.task.path}/${file}`;
      const entry = space && fileEntry(path, classify(space, path));
      if (level !== 'brain') {
        if (space && entry) return openInIrori(space, entry);
        setIroriTask({ held, file });
        return setIroriFrame('files');
      }
      if (space && entry && space.scopeId === active?.scopeId) return void open(space, entry);
      if (space && entry && lanes.includes(space.scopeId)) return act.focusLane(space, entry);
      setTaskView({ held, file });
      showPage('task');
    },
    showTaskLog: (held: PlacedTask) => {
      if (level === 'brain') {
        setTaskView({ held });
        showPage('task');
      } else {
        setIroriTask({ held });
        setIroriFrame('files');
      }
    },
    joined: (id: string, task: string) => setJoinedTasks((all) => ({ ...all, [id]: task })),
    say: (said: string) => setStatus(said),
    /** A page of the Sandbox's file goes on with the file where it went. */
    takeOut: (held: PlacedTask, file: string, to: ResultPlace) =>
      organize(async () => {
        const placed = await host.takeOut(held.scopeId, held.task.id, file, to, held.workspaceId);
        if (held.task.path === undefined) bump(placed.scopeId);
        else
          await entryChanged({
            scopeId: held.scopeId,
            toScopeId: placed.scopeId,
            action: 'move',
            from: `${held.task.path}/${file}`,
            to: placed.path,
          });
        const moved = (path: string | undefined, from: string) =>
          path === from || path?.startsWith(`${from}/`)
            ? { scopeId: placed.scopeId, path: placed.path + path.slice(from.length) }
            : undefined;
        const ofTask = (page: TaskOnPage | undefined) =>
          page?.held.task.id === held.task.id ? moved(page.file, file) : undefined;
        const inFrame =
          iroriFile?.scopeId === held.scopeId && held.task.path !== undefined
            ? moved(iroriFile.path, `${held.task.path}/${file}`)
            : undefined;
        const onPage = level === 'brain' ? view === 'task' && taskView : iroriTask;
        const next = ofTask(onPage || undefined) ?? (level === 'brain' ? undefined : inFrame);
        if (next) act.openPath(next);
        const { full } = placeWords(placed, workspaceSpaces);
        setStatus(t(`取り出しました: ${full}`, `Taken out: ${full}`));
        return placed;
      }, true),
    sandboxDeleted: async (held: PlacedTask) => {
      const ofTask = (page: TaskOnPage | undefined) => page?.held.task.id === held.task.id;
      if (ofTask(taskView)) setTaskView(undefined);
      if (ofTask(iroriTask)) setIroriTask(undefined);
      if (held.task.path !== undefined) {
        if (iroriFile?.scopeId === held.scopeId && iroriFile.path.startsWith(`${held.task.path}/`))
          setIroriFile(undefined);
        await entryChanged({ scopeId: held.scopeId, action: 'delete', from: held.task.path });
      }
      setStatus(t('Sandbox を消しました', 'The Sandbox is deleted'));
    },
    takeOutInto: (space: Space, { held, file }: CarriedFile, directory: string) => {
      const name = file.slice(file.lastIndexOf('/') + 1);
      void act
        .takeOut(held, file, {
          scopeId: space.scopeId,
          path: directory ? `${directory}/${name}` : name,
        })
        .catch(report);
    },
    useColumn: (scopeId: string, column: string) =>
      setUsedColumns((all) => (all[scopeId] === column ? all : { ...all, [scopeId]: column })),
    editIroriFile: (file: FileOnShow) =>
      openInVault(
        file.scopeId,
        file.path,
        file.target && { line: file.target.line, search: file.target.search },
      ),
    refreshBrain: () => bump(active?.scopeId),
    showHome: () => showPage('home'),
    openDaily,
    newNoteIn,
    newNoteHere: () => {
      if (active) newNoteIn(active);
    },
    showGraph: () => {
      if (!active || !lacksLayer(active, 'Knowledge_Base')) showPage('graph');
    },
    connectHere: () => {
      if (active && !lacksLayer(active, 'contents')) showConnections(active);
    },
    openTrash: () => {
      void saveFirst().then((saved) => {
        if (saved) setTrashOpen(true);
      });
    },
    openMaterials,
    openBrainSettings: () => openBrainSettings(),
    resetLanes: async () => {
      if (!workspace || !active) return;
      // Keep the focused document and all running sessions. Only the
      // arrangement for this workspace changes.
      await resetKeptLanes(workspace.id, active.scopeId);
      setLaneIds(undefined);
      setLaneParts((all) =>
        Object.fromEntries(Object.entries(all).filter(([id]) => !workspaceScopeIds.includes(id))),
      );
      setFilesLayout('normal');
      setSandboxLayout((now) => (now === 'asked' ? 'auto-folded' : now));
      setWebOpen(false);
      keepOrder([]);
      openDock();
      setDialogueShown(true);
      setIroriFrame(undefined);
      applyLaneParts(firstParts);
    },
    createIn: (space: Space, directory: string, kind: CreateKind) => {
      if (kind !== 'note') setNewEntry({ scopeId: space.scopeId, directory, kind });
      else if (classify(space, directory) === 'contents') {
        setCloudNoteTarget({ scopeId: space.scopeId, directory });
        setNewNote(true);
      } else {
        setNoteScopeId(space.scopeId);
        setNoteDirectory(directory);
        setNewNote(true);
      }
    },
    bringIn: (space: Space, directory: string, items?: Promise<Brought[]>) => {
      if (!items) {
        // The system's file dialog; the chosen files come back through the picker below.
        picking.current = { space, directory };
        picker.current?.click();
        return;
      }
      void (async () => {
        let read: Brought[];
        try {
          read = await items;
        } catch (error) {
          throw error instanceof TooManyFiles
            ? Error(
                t(
                  `一度に追加できるのは ${broughtFileLimit} ファイルまでです。${fileManagerName()}から追加してください。`,
                  `Up to ${broughtFileLimit} files can be added at once; add more in ${fileManagerName()}.`,
                ),
              )
            : error;
        }
        if (read.length) await organize(() => bringIn(space, directory, read), true);
      })().catch(report);
    },
    entryAction: (space: Space, entry: Entry, action: EntryAction) =>
      setEntryAction({ space, entry, action }),
    // A name edited in its row; a failure stays beside the name being edited.
    renameEntry: (space: Space, entry: Entry, name: string) =>
      organize(async () => {
        const folder = parentPath(entry.path);
        const moved = await host.moveEntry(
          space.scopeId,
          entry.path,
          folder ? `${folder}/${name}` : name,
        );
        await entryChanged({
          scopeId: space.scopeId,
          action: 'rename',
          from: entry.path,
          to: moved.entry.path,
          notice: movedNotice(moved),
        });
      }),
    moveFrom: (space: Space, fromScopeId: string, entry: Entry, directory: string) =>
      void moveFromVault(fromScopeId, entry, space, directory),
    // The vault panel's button opens the next vault without a lane in one on the right.
    openSide: () => {
      const other = workspaceSpaces.find((space) => !lanes.includes(space.scopeId));
      if (other && active) setLaneIds(addLane(lanes, other.scopeId, active.scopeId, 'right'));
    },
    addLane: (scopeId: string, beside: string, side: 'left' | 'right') =>
      setLaneIds(addLane(lanes, scopeId, beside, side)),
    closeLane: (scopeId: string) => {
      const next = closeLane(lanes, scopeId, active?.scopeId);
      setLaneIds(next.lanes);
      const focus = workspaceSpaces.find((space) => space.scopeId === next.focus);
      if (focus && focus.scopeId !== active?.scopeId) void enterBrain(focus);
    },
    focusLane: (space: Space, entry?: Entry) => void enterBrain(space, { entry }),
    setLaneParts: (scopeId: string, parts: LaneParts) =>
      setLaneParts((all) => ({ ...all, [scopeId]: parts })),
    splitIn: (scopeId: string, after: DockColumn) => splitColumn(after, scopeId),
    closeIn: (scopeId: string, column: DockColumn) => closeColumn(column, scopeId),
    setColumnsIn: (scopeId: string, update: SetStateAction<DockColumn[]>) =>
      setColumns(update, scopeId),
    moveInto: (space: Space, entry: Entry, directory: string) =>
      void organize(async () => {
        const moved = await host.moveEntry(
          space.scopeId,
          entry.path,
          directory ? `${directory}/${entry.name}` : entry.name,
        );
        await entryChanged({
          scopeId: space.scopeId,
          action: 'move',
          from: entry.path,
          to: moved.entry.path,
          notice: movedNotice(moved),
        });
      }).catch(report),
    reveal: (space: Space, path: string) =>
      void host.revealEntry(space.scopeId, path).catch(report),
    download: (space: Space, path: string) =>
      void host.downloadEntry(space.scopeId, path).catch(report),
    // A relative path is read from the note on show, where it is one of the same vault.
    copyPath: (space: Space, path: string, absolute: boolean) => {
      const { doc } = current.current;
      const from =
        !absolute && doc?.scopeId === space.scopeId && !doc.cloud && /\.md$/i.test(doc.path)
          ? doc.path
          : undefined;
      void host
        .copyEntryPath(space.scopeId, path, absolute, from)
        .then(
          () =>
            setStatus(
              absolute
                ? t('パスをコピーしました', 'Copied the path')
                : t('相対パスをコピーしました', 'Copied the relative path'),
            ),
          report,
        );
    },
    // The entry's full path goes on the system's clipboard too, as a file manager's copy does.
    clip: (space: Space, entry: Entry, cut: boolean) => {
      const held = { scopeId: space.scopeId, entry, cut };
      setClipped(held);
      void host.copyEntryPath(space.scopeId, entry.path, true).then(
        (text) => setClipped((value) => (value?.entry === entry ? { ...held, text } : value)),
        () => {},
      );
    },
    paste: (space: Space, directory: string, from?: DataTransfer) => {
      // Files copied in the file manager after irori's own copy come in as a drop does;
      // they are taken during the paste event.
      const outside = [...(from?.items ?? [])]
        .filter((item) => item.kind === 'file')
        .map((item) => item.webkitGetAsEntry() ?? item.getAsFile())
        .filter((entry) => entry !== null);
      if (outside.length && !(clipped?.text && from?.getData('text/plain') === clipped.text)) {
        act.bringIn(space, directory, readDropped(outside));
        return;
      }
      if (!clipped) return;
      const { scopeId, entry, cut } = clipped;
      if (!cut) {
        void organize(async () => {
          const made = await host.copyEntry(scopeId, entry.path, space.scopeId, directory);
          bump(space.scopeId);
          setStatus(t(`${made.name} をコピーしました`, `Copied ${made.name}`));
        }, true).catch(report);
        return;
      }
      // A cut moves as a drag does: within its layer, or between vaults' knowledge.
      const into = classify(space, directory);
      if (scopeId === space.scopeId && entry.layer === into) {
        if (parentPath(entry.path) !== directory) act.moveInto(space, entry, directory);
      } else if (
        scopeId !== space.scopeId &&
        entry.layer === 'Knowledge_Base' &&
        into === 'Knowledge_Base'
      )
        act.moveFrom(space, scopeId, entry, directory);
      else {
        report(
          t(
            '切り取った項目はここには移動できません。コピーしてください。',
            "A cut item can't move here; copy it instead.",
          ),
        );
        return;
      }
      setClipped(undefined);
    },
    selectSchema: (target: SchemaTarget) => {
      if (!active) return;
      const scopeId = active.scopeId;
      // The note being edited is saved first, as before the graph or materials.
      void saveFirst().then((saved) => {
        if (!saved) return;
        setSchemaTarget({ ...target, scopeId });
        showPage('schema');
      });
    },
    openSchemaFile: (entry: Entry) => {
      if (active) void open(active, entry);
    },
    // A run holds only the Git operations that change its vault's files; the host
    // refuses those, and the panel greys out Pull and merge (ADR 020 D5).
    gitBeforeAction: async () => {
      if (connecting) {
        report(t('接続の準備中は Git を操作できません。', "Can't operate Git while connecting."));
        return false;
      }
      return saveFirst();
    },
    gitChanged: () => {
      bump(active?.scopeId);
      void reconcile();
    },
    setGitReview,
    setGitBusy,
    // To what the status bar counts: what needs the person, or else what runs. One owner's
    // conversation opens, the one on screen if it is one of them; several owners' are in irori mode.
    showAi: () => {
      const cards = boardCards(board.get().lanes);
      const needing = cards.filter((card) => card.lane === 'attention');
      const counted = needing.length ? needing : cards.filter((card) => card.lane === 'working');
      if (counted.some((card) => card.scopeId !== counted[0].scopeId)) return showOverview();
      const card = counted.find((item) => onScreen.includes(item.id)) ?? counted[0];
      if (card) openSession(card);
    },
    showIroriAgent: () => setDialogueId(undefined),
    hideBoard: () => showBoard(false),
    chooseVault,
    environmentRestored,
    chooseYour,
    remember,
    newConversation,
    showConversation,
    closeTab,
    splitColumn,
    closeColumn,
    createYou: async () => {
      await host.createYourAi();
      setYouRevision((value) => value + 1);
    },
    youFolderChanged: () => setYouRevision((value) => value + 1),
    showYou: () => {
      if (you?.state === 'ready') goToLevel('you');
    },
    setShown,
    setTabs,
    setSources,
    setColumns,
    setModelChoice,
    setEffortChoice,
    setAccessChoice,
    setColumnStatus,
  });
  // A reply's paths open on this stage, or the irori agent's files on its screen. The
  // folders they may be in are the workspace's vaults, their connected folders and the
  // irori agent's folder; a relative path starts where its writer works (ADR 044).
  const pathRoots = useResource(
    () => host.agentPathRoots(workspace?.id),
    [workspace?.id, workspaceScopeIds.join(), you?.root],
    { enabled: !!workspace },
  );
  const pathOpener = useMemo<PathOpener>(
    () => ({
      roots: pathRoots.data ?? workspaceSpaces,
      agentId: you?.id,
      workspaceId: workspace?.id,
      name: (scopeId) =>
        scopeId === you?.id
          ? 'irori agent'
          : (workspaceSpaces.find((space) => space.scopeId === scopeId)?.name ?? ''),
      open: act.openPath,
      keepPage: act.keepPage,
    }),
    [pathRoots.data, workspaceSpaces, workspace?.id, you?.id, act],
  );
  // The explorer of the vault on show; its rows keep it while the vault stays.
  const explorer = useMemo<Explorer | undefined>(
    () =>
      active && {
        create: (directory, kind) => act.createIn(active, directory, kind),
        bringIn: (directory, items) => act.bringIn(active, directory, items),
        act: (entry, action) => act.entryAction(active, entry, action),
        rename: (entry, name) => act.renameEntry(active, entry, name),
        moveInto: (entry, directory) => act.moveInto(active, entry, directory),
        moveFrom: (scopeId, entry, directory) => act.moveFrom(active, scopeId, entry, directory),
        takeOut: (carried, directory) => act.takeOutInto(active, carried, directory),
        reveal: (path) => act.reveal(active, path),
        download: (path) => act.download(active, path),
        copyPath: (path, absolute) => act.copyPath(active, path, absolute),
        report: act.report,
        clip: (entry, cut) => act.clip(active, entry, cut),
        paste: (directory, from) => act.paste(active, directory, from),
        clipped: clipped && {
          scopeId: clipped.scopeId,
          path: clipped.entry.path,
          cut: clipped.cut,
        },
      },
    [active, act, clipped],
  );
  // The explorer of a lane beside the focused one, doing the same in its own vault.
  const laneExplorers = useMemo(() => new Map<string, Explorer>(), [act, clipped]);
  function explorerFor(space: Space): Explorer {
    const kept = laneExplorers.get(space.scopeId);
    if (kept) return kept;
    const made: Explorer = {
      create: (directory, kind) => act.createIn(space, directory, kind),
      newNote: () => act.newNoteIn(space),
      bringIn: (directory, items) => act.bringIn(space, directory, items),
      act: (entry, action) => act.entryAction(space, entry, action),
      rename: (entry, name) => act.renameEntry(space, entry, name),
      moveInto: (entry, directory) => act.moveInto(space, entry, directory),
      moveFrom: (scopeId, entry, directory) => act.moveFrom(space, scopeId, entry, directory),
      takeOut: (carried, directory) => act.takeOutInto(space, carried, directory),
      reveal: (path) => act.reveal(space, path),
      download: (path) => act.download(space, path),
      copyPath: (path, absolute) => act.copyPath(space, path, absolute),
      report: act.report,
      clip: (entry, cut) => act.clip(space, entry, cut),
      paste: (directory, from) => act.paste(space, directory, from),
      clipped: clipped && {
        scopeId: clipped.scopeId,
        path: clipped.entry.path,
        cut: clipped.cut,
      },
    };
    laneExplorers.set(space.scopeId, made);
    return made;
  }
  // A lane's dock asks the window for its own vault's columns (ADR 089 D5).
  const laneActs = useMemo(() => new Map<string, DockActions>(), [act]);
  function actFor(scopeId: string): DockActions {
    const kept = laneActs.get(scopeId);
    if (kept) return kept;
    const made: DockActions = {
      ...act,
      setColumns: (update) => act.setColumnsIn(scopeId, update),
      splitColumn: (after) => act.splitIn(scopeId, after),
      closeColumn: (column) => act.closeIn(scopeId, column),
      // Column statuses hold the focused lane's sends and queue.
      setColumnStatus: () => {},
    };
    laneActs.set(scopeId, made);
    return made;
  }
  const hidden = level !== 'brain';
  const [board] = useState(boardStore);
  // What each vault's agent is doing, as its conversations on the board say (ADR 069).
  const owners = useOwnerStates(board);
  const dockShared = useMemo<DockShared>(
    () => ({
      infos,
      spaces,
      doc,
      referenceDocument: () => {
        const { doc: openDoc, buffer: draft } = current.current;
        return openDoc ? { ...openDoc, text: editor.current?.getText() ?? draft } : undefined;
      },
      docLayer,
      personLineCount,
      gitBusy,
      connecting,
      external: !!external,
      runningConversations,
      conversationWaiting,
      board,
      draining,
      saveOpen: act.saveOpen,
      launch: act.launch,
      addRun: act.addRun,
      resetRequests: act.resetRequests,
      display: act.display,
      report: act.report,
      reload,
      queueSignal,
      onlyShown: act.onlyShown,
      tabRevisions,
      centerChoice,
      setCenterChoice,
      refreshConversations: (scopeId) => {
        refreshConversations(scopeId);
        // Editing a queue can change its card without a run event.
        board.get().read(scopeId);
      },
      hidden,
      paths: pathOpener,
    }),
    [
      infos,
      spaces,
      doc,
      docLayer,
      personLineCount,
      gitBusy,
      connecting,
      external,
      runningConversations,
      conversationWaiting,
      act,
      reload,
      queueSignal,
      tabRevisions,
      centerChoice,
      refreshConversations,
      board,
      hidden,
      pathOpener,
    ],
  );
  // irori mode's dialogue is on show where irori mode and the routines page are. The note
  // open in a vault is out of sight there, and goes with none of its instructions.
  const dialogueShared = useMemo<DockShared>(
    () => ({
      ...dockShared,
      doc: undefined,
      docLayer: undefined,
      referenceDocument: undefined,
      personLineCount: 0,
      hidden: !inIrori,
    }),
    [dockShared, inIrori],
  );
  // The session board (ADR 069): every conversation of the workspace that is doing
  // something, as a card in irori mode's column and right of a vault's agents.
  const boardOwners = useMemo<BoardOwner[]>(
    () => [
      ...(you?.state === 'ready' ? [{ scopeId: you.id, irori: true }] : []),
      ...workspaceScopeIds.map((scopeId) => ({ scopeId })),
    ],
    [you?.id, you?.state, workspaceScopeIds],
  );
  const openConversations = useMemo(
    () =>
      new Set([
        ...Object.values(tabs).flatMap((open) => open.map((tab) => tab.id)),
        ...Object.values(shown).map((tab) => tab.id),
      ]),
    [tabs, shown],
  );
  // The conversations on show in the columns on screen now.
  const onScreen = useMemo(() => {
    const ids: string[] = [];
    const add = (key: string | undefined) => {
      const id = key && shown[key]?.id;
      if (id && !ids.includes(id)) ids.push(id);
    };
    if (level === 'brain') {
      for (const scopeId of lanes) {
        if (!(scopeId === active?.scopeId ? panel : laneParts[scopeId]?.agents)) continue;
        for (const column of columnSets[scopeId] ?? firstColumns) {
          const owner = ownerOf(column) === 'irori' ? yourKey : scopeId;
          if (owner) add(slot(column.id, owner));
        }
      }
    } else if (level === 'overview' || (level === 'routines' && dialogueShown)) add(dialogueKey);
    return ids;
  }, [
    level,
    panel,
    lanes,
    laneParts,
    columnSets,
    active?.scopeId,
    vaultAgent,
    yourKey,
    dialogueKey,
    dialogueShown,
    shown,
  ]);
  // The board follows runs in a store of its own, so the window does not draw again
  // with each of their steps; only the board does (`SessionBoardFeed`). The feed is the
  // first child of both the start page and the window, so what the board was told
  // (seen, closed) lasts through a visit to the start page.
  const boardFeed = (
    <SessionBoardFeed
      store={board}
      // The rail, irori mode and the status bar read it too, shown or not.
      enabled={!startup}
      owners={boardOwners}
      workspaceId={workspace?.id}
      open={openConversations}
      visible={onScreen}
    />
  );
  /** Shows a card's conversation: in irori mode's dialogue, or in a vault's columns from there. */
  function openSession(card: Pick<SessionCard, 'id' | 'scopeId' | 'agent'>) {
    board.acknowledge(card.id);
    if (level !== 'brain') {
      void showInDialogue(card.scopeId, card.id, card.agent).catch(report);
      return;
    }
    if (you && card.scopeId === you.id) {
      void showOwnerConversation(card.scopeId, card.id, card.agent)
        .then(() => openDock('irori'))
        .catch(report);
      return;
    }
    const space = workspaceSpaces.find((item) => item.scopeId === card.scopeId);
    if (!space) return;
    void showOwnerConversation(card.scopeId, card.id, card.agent).catch(report);
    if (active?.scopeId === card.scopeId) openDock(vaultAgent ? 'vault' : 'irori');
    else void enterBrain(space, { ai: true }).catch(report);
  }
  /**
   * Closes a card's conversation, as its × on the board asks: stops its run, closes
   * it in every column and takes its card off the board. It stays in the history,
   * and shows again when it is opened again or sent another instruction.
   */
  function closeSession(card: SessionCard) {
    board.close(card.id);
    // Its sub-sessions stop with it, also when its own turn has ended (ADR 114).
    const atWork = (item: SessionCard) => item.state === 'running' || item.state === 'waiting';
    if (atWork(card) || card.children.some(atWork))
      void host.cancel(card.scopeId, card.id).catch((error) => {
        board.reopen(card.id);
        report(error);
      });
    for (const key of new Set([...Object.keys(tabs), ...Object.keys(shown)])) {
      const open = tabsOf(key);
      if (!open.some((tab) => tab.id === card.id)) continue;
      // A column left with nothing would show the host's pick, most likely this
      // conversation again; an empty one takes its place instead.
      if (shown[key]?.id === card.id && open.length === 1)
        void newConversation(card.scopeId, key, card.agent, true).catch(report);
      else closeTab(key, card.id, () => {});
    }
  }
  /** What a person can see of the columns, to move them (ADR 102). */
  const columnMoves = useMemo<ColumnMoves>(() => {
    const { usual, placed } = rowColumns;
    return {
      shown: placed.filter(
        (key) => !(key === 'files' && brainHidden) && !(key === 'page' && stageHidden),
      ),
      usual: placed.join() === usual.join(),
      onMove: act.moveColumn,
      onReset: act.resetColumns,
    };
  }, [rowColumns, brainHidden, stageHidden]);
  // Where the tasks of a session may be, the place its own Sandbox would be in first, and the
  // vaults its results may go to, the one on show first (ADR 112).
  const sandboxPlaces = useMemo(() => {
    const yours: TaskPlace[] =
      you?.state === 'ready' && workspace ? [{ scopeId: you.id, workspaceId: workspace.id }] : [];
    const first = <T extends { scopeId: string }>(all: T[], scopeId: string) => [
      ...all.filter((item) => item.scopeId === scopeId),
      ...all.filter((item) => item.scopeId !== scopeId),
    ];
    const vaults: TaskPlace[] = workspaceScopeIds.map((scopeId) => ({ scopeId }));
    const byVault = <T,>(of: (scopeId: string) => T) =>
      Object.fromEntries(workspaceScopeIds.map((scopeId) => [scopeId, of(scopeId)]));
    return {
      irori: [...yours, ...vaults],
      vault: byVault((scopeId) => {
        const [own, ...others] = first(vaults, scopeId);
        return [own, ...yours, ...others];
      }),
      vaults: byVault((scopeId) => first(workspaceSpaces, scopeId)),
    };
  }, [you?.id, you?.state, workspace?.id, workspaceScopeIds, workspaceSpaces]);
  // The file each Sandbox shows as the one on show: the page's, and irori mode's.
  const onShowHere = onNote && doc ? doc.path : undefined;
  const openedHere = useMemo<OpenedFile | undefined>(
    () =>
      onShowHere !== undefined && active
        ? { scopeId: active.scopeId, path: onShowHere }
        : view === 'task' && taskView?.file
          ? { scopeId: taskView.held.scopeId, task: taskView.held.task.id, file: taskView.file }
          : undefined,
    [active?.scopeId, onShowHere, view, taskView],
  );
  const openedInIrori = useMemo<OpenedFile | undefined>(
    () =>
      iroriTask
        ? iroriTask.file
          ? { scopeId: iroriTask.held.scopeId, task: iroriTask.held.task.id, file: iroriTask.file }
          : undefined
        : iroriFile,
    [iroriTask, iroriFile],
  );
  /**
   * The Sandbox of the session on show: in a vault, the one of the agent column last used
   * there; without a vault, the one of irori mode's dialogue.
   */
  function sandboxFrame(space?: Space) {
    const all = space && (columnSets[space.scopeId] ?? firstColumns);
    const column =
      space && all
        ? (all.find((item) => item.id === usedColumns[space.scopeId]) ??
          all.find((item) => item.id === 'main') ??
          all[0])
        : undefined;
    const vault = column ? (ownerOf(column) === 'irori' ? undefined : space) : dialogueVault;
    const owner = vault?.scopeId ?? yourKey;
    const key = column ? owner && slot(column.id, owner) : dialogueKey;
    const conversation = key ? shown[key]?.id : undefined;
    return (
      <SandboxFrame
        conversationId={conversation}
        joined={conversation && joinedTasks[conversation]}
        places={(vault && sandboxPlaces.vault[vault.scopeId]) ?? sandboxPlaces.irori}
        vaults={sandboxPlaces.vaults[(space ?? dialogueVault)?.scopeId ?? ''] ?? workspaceSpaces}
        here={space?.scopeId}
        opened={space ? openedHere : openedInIrori}
        revisions={revisions}
        unseen={space ? level !== 'brain' : level !== 'overview'}
        onOpen={act.openSandboxFile}
        onOpenResult={act.openPath}
        onLog={act.showTaskLog}
        onTakeOut={act.takeOut}
        onDeleted={act.sandboxDeleted}
        onSay={act.say}
        onError={act.report}
      />
    );
  }
  /** What a Sandbox shows in place of a file of a vault: its log, or a file no vault has. */
  const taskPage = ({ held, file }: TaskOnPage, here: string | undefined, onClose: () => void) => {
    const key = `${held.scopeId}:${held.task.id}:${file ?? ''}`;
    return file === undefined ? (
      <TaskLogView
        key={key}
        held={held}
        vaults={workspaceSpaces}
        here={here}
        onOpenFile={act.openPath}
        onClose={onClose}
      />
    ) : (
      <SandboxFileView
        key={key}
        held={held}
        file={file}
        unseen={here ? level !== 'brain' : level !== 'overview'}
        onClose={onClose}
        onError={act.report}
      />
    );
  };
  const sessionColumn = boardShown && (
    <SessionColumn
      store={board}
      workspaceId={workspace.id}
      spaces={workspaceSpaces}
      youId={you?.state === 'ready' ? you.id : undefined}
      revisions={revisions}
      current={onScreen}
      onOpen={act.openSession}
      onClose={act.closeSession}
      onHide={act.hideBoard}
      onExtendTask={host.extendTask}
      onError={act.report}
    />
  );
  // A vault's agent is here as its first column has it: its conversation, its tabs, and the
  // words and references not sent yet.
  const dialogue = (
    <DockColumnView
      key={dialogueVault?.scopeId ?? 'irori'}
      column={dialogueVault ? vaultDialogue : iroriDialogue}
      owner={dialogueVault ? 'vault' : 'irori'}
      shared={dialogueShared}
      active={dialogueVault}
      you={you}
      shown={shown}
      tabs={tabs}
      agentChoice={agentChoice}
      yourChoice={yourChoice}
      accessChoice={accessChoice}
      preferredAccess={agentAccess}
      vaultModels={vaultModels}
      modelChoice={modelChoice}
      effortChoice={effortChoice}
      skills={dialogueComposerSkills}
      skillsRetired={dialogueSkills.retired}
      skillProblems={dialogueSkills.problems}
      roots={dialogueRoots.data && { entries: dialogueRoots.data }}
      sources={(dialogueVault && sources[sourcesAt('main', dialogueVault.scopeId)]) ?? noSources}
      vaultAgent={vaultAgent}
      workspaceScopeIds={workspaceScopeIds}
      workspaceId={workspace?.id}
      yourKey={yourKey}
      seed={dialogueSeed?.vault === dialogueVault?.scopeId ? dialogueSeed : undefined}
      act={act}
    />
  );
  // What the rail shows of each brain's AI; the same function while nothing changed.
  const aiState = useMemo(() => (scopeId: string) => owners[scopeId], [owners]);
  const settings = useMemo(
    () => (
      <Settings
        vaultAgent={vaultAgent}
        onVaultAgent={act.chooseVault}
        agentAccess={agentAccess}
        onAgentAccess={chooseAccess}
        onRestored={act.environmentRestored}
        workspace={
          workspace && {
            id: workspace.id,
            you,
            vaults: workspaceSpaces,
            currentVault: active && {
              name: active.name,
              notes: hasLayer(active, 'Knowledge_Base'),
              open: setBrainSettings,
            },
            onResetLanes: active ? act.resetLanes : undefined,
            onSchema: (owner, leave) => setSchemaOpen({ owner, leave }),
            onIroriAgent: act.showYou,
            onCreateIroriAgent: act.createYou,
            onFolderChanged: act.youFolderChanged,
            onVaultAdded: act.joinVault,
            onVaultRemoved: act.remoteVaultRemoved,
          }
        }
        onError={act.report}
      />
    ),
    [vaultAgent, agentAccess, act, language, workspace?.id, you, workspaceSpaces, active],
  );
  const schemaSelected =
    view === 'schema' && schemaTarget?.scopeId === active?.scopeId ? schemaTarget : undefined;
  const schemaList = useMemo(
    () =>
      vaultAgent && active ? (
        <SchemaList
          scopeId={active.scopeId}
          revision={revision}
          selected={schemaSelected}
          locked={connecting || gitBusy}
          remote={!!active.host}
          onSelect={act.selectSchema}
          onOpenFile={act.openSchemaFile}
        />
      ) : undefined,
    [vaultAgent, active, revision, schemaSelected, connecting, gitBusy, act, language],
  );
  const gitPanel = useMemo(
    () =>
      active && (
        <GitPanel
          space={active}
          detailTarget={gitDetailTarget}
          onReviewChange={act.setGitReview}
          onBusyChange={act.setGitBusy}
          revision={revision}
          beforeAction={act.gitBeforeAction}
          onChanged={act.gitChanged}
          held={running}
          unsaved={unsavedHere}
          onDraftReview={(text) => act.draftReview(active.scopeId, text)}
        />
      ),
    [active, gitDetailTarget, revision, act, language, running, unsavedHere],
  );
  /** Shows a brain, from the rail or the Overview: its note, or its vault agent. */
  async function enterBrain(space: Space, options: { ai?: boolean; entry?: Entry } = {}) {
    const selected = options.entry ? await open(space, options.entry) : await selectSpace(space);
    if (!selected) return;
    goToLevel('brain');
    // The vault chosen above is not on show in this render yet: its columns are named.
    if (options.ai) openDock(vaultAgent ? 'vault' : 'irori', space.scopeId);
  }
  // The home is reachable from anywhere: there another workspace
  // opens as a tab. Agents go on running; open terminals close once the person agrees.
  function leaveWorkspace() {
    if (gitBusy || connecting || goingHome) return;
    if (terminalsOpen || iroriTerminal) setLeaving({ kind: 'home' });
    else void leave({ kind: 'home' });
  }
  /** Brings another tab on show; from the home, at once. */
  function showTab(tab: WorkspaceTab) {
    if (gitBusy || connecting || goingHome || sending) return;
    if (startup) void openWorkspace(tab, tab.key);
    else if (tab.key === shownTab) return;
    else if (terminalsOpen || iroriTerminal) setLeaving({ kind: 'switch', tab });
    else void leave({ kind: 'switch', tab });
  }
  /**
   * A tab's copy, after it and on show: the same workspace where the tab is, as a tab of
   * its own (ADR 067).
   */
  function duplicateTab(tab: WorkspaceTab) {
    if (gitBusy || connecting || goingHome || sending) return;
    const copy = tabOf(tab, crypto.randomUUID());
    const place = !startup && tab.key === shownTab ? placeOnShow() : tabViews.current[tab.key];
    if (place) tabViews.current[copy.key] = place;
    setWorkspaceTabs((all) => openTab(all, copy, tab.key));
    showTab(copy);
  }
  /**
   * Closes tabs. Their agents stop: the runs of vaults no tab left here or in another
   * window has open, and the irori agent's conversations of workspaces no such tab
   * shows. The person agrees first when any of them runs, or when a terminal of the tab
   * on show is open.
   */
  async function closeTabsOf(keys: string[], then?: () => void) {
    if (gitBusy || connecting || goingHome || sending) return;
    const closing = workspaceTabs.filter(
      (tab) => keys.includes(tab.key) && !movingTabs.includes(tab.key),
    );
    if (!closing.length) return;
    try {
      // What another window has open goes on there.
      const elsewhere = await host.otherWindows();
      const only = onlyIn(
        workspaceTabs,
        closing.map((tab) => tab.key),
      );
      const scopes = only.scopeIds.filter(
        (id) => runningScopes.includes(id) && !elsewhere.some((tab) => tab.scopeIds.includes(id)),
      );
      const gone = only.workspaces.filter((id) => !elsewhere.some((tab) => tab.id === id));
      // Asked of the host: a session with only sub-sessions at work has no run to see here.
      const conversations =
        you?.state === 'ready' && gone.length
          ? (await Promise.all(gone.map((id) => loadRunningRows(you.id, id))))
              .flat()
              .map((row) => row.id)
          : [];
      const shown = !startup && closing.some((tab) => tab.key === shownTab);
      const step: Leaving = { kind: 'close', tabs: closing, scopes, conversations, then };
      if (scopes.length || conversations.length || (shown && (terminalsOpen || iroriTerminal)))
        setLeaving(step);
      else await leave(step);
    } catch (error) {
      report(error);
    }
  }
  /**
   * Moves a tab out of the strip: dragged and let go on another window's tabs, to that
   * window (ADR 064), else, or from its menu, to a window of its own (ADR 063). Nothing
   * of it stops; a terminal of the tab on show closes once the person agrees, as on
   * leaving it.
   */
  function moveOut(tab: WorkspaceTab, at?: { x: number; y: number }) {
    if (gitBusy || connecting || goingHome || sending || movingTabs.includes(tab.key)) return;
    if (workspaceTabs.length - movingTabs.length < 2) {
      if (at) void joinAway(tab, at);
      return;
    }
    const step: Leaving = { kind: 'move', tab, at };
    const shown = !startup && tab.key === shownTab;
    if (shown && (terminalsOpen || iroriTerminal)) setLeaving(step);
    else void leave(step);
  }
  /**
   * Moves this window's one tab into the tabs of the window it was let go on (ADR 064),
   * its note saved first. Where no window's tabs are, nothing happens; once the other
   * window shows it, the host closes this one.
   */
  async function joinAway(tab: WorkspaceTab, at: { x: number; y: number }) {
    if (!startup && tab.key === shownTab) {
      try {
        if (!(await saveFirst())) return;
        // This window closes: its drafts are saved first, and one that cannot be says so.
        await flushDrafts();
      } catch (error) {
        return report(error);
      }
      tabViews.current[tab.key] = placeOnShow();
    }
    await sendAway(tab, at, true);
  }
  /**
   * Hands a tab to another window, and lets go of it here once that window shows it.
   * `alone`, it moves only onto another window's tabs: staying is not a failure.
   */
  async function sendAway(tab: WorkspaceTab, at?: { x: number; y: number }, alone = false) {
    setMovingTabs((all) => [...all, tab.key]);
    try {
      const moved = { id: tab.id, place: tabViews.current[tab.key] };
      // A move from the menu names no point: the host is given no second argument.
      if (await (at ? host.moveTab(moved, at) : host.moveTab(moved))) {
        setWorkspaceTabs((all) => all.filter((item) => item.key !== tab.key));
        delete tabViews.current[tab.key];
      } else if (!alone)
        report(
          t(
            `${tab.name} を別のウィンドウで開けませんでした。`,
            `Could not open ${tab.name} in another window.`,
          ),
        );
    } catch (error) {
      report(error);
    } finally {
      setMovingTabs((all) => all.filter((key) => key !== tab.key));
    }
  }
  /** Leaves the workspace on show for home or another tab, or closes tabs or moves one out. */
  async function leave(step: Leaving) {
    setGoingHome(true);
    try {
      const leaving =
        step.kind === 'close' ? step.tabs : step.kind === 'move' ? [step.tab] : undefined;
      const shown = !startup && (!leaving || leaving.some((tab) => tab.key === shownTab));
      if (shown) {
        if (!(await saveFirst())) return setLeaving(undefined);
        // A tab that stays in this window keeps a draft that cannot be saved, with its
        // error where it is written; only a tab leaving the window waits for its drafts (#878).
        try {
          await flushDrafts();
        } catch (error) {
          if (leaving) {
            setLeaving(undefined);
            report(error);
            return;
          }
        }
        setTerminalIds([]);
        setIroriTerminal(false);
      }
      setLeaving(undefined);
      if (step.kind === 'switch') return void (await openWorkspace(step.tab, step.tab.key));
      if (step.kind === 'home' || !leaving) return setStartup(true);
      const keys = leaving.map((tab) => tab.key);
      // The tab on show after them is the next that stays here, not one on its way out.
      const { next } = closeTabs(
        workspaceTabs.filter((tab) => !movingTabs.includes(tab.key)),
        keys,
        shownTab,
      );
      if (step.kind === 'move') {
        // The window shows the next tab while the moving one opens; it keeps its place.
        if (shown && next) await openWorkspace(next, next.key);
        else if (shown) {
          tabViews.current[step.tab.key] = placeOnShow();
          setStartup(true);
        }
        return void sendAway(step.tab, step.at);
      }
      // Sessions first: their sub-sessions stop with them, and report to nobody.
      await Promise.all([
        ...step.conversations.map((id) => host.cancel(you!.id, id)),
        ...step.scopes.map((scopeId) => host.cancel(scopeId)),
      ]);
      setWorkspaceTabs((all) => all.filter((tab) => !keys.includes(tab.key)));
      if (shown && next) await openWorkspace(next, next.key);
      else if (shown) setStartup(true);
      for (const key of keys) delete tabViews.current[key];
      if (step.kind === 'close') step.then?.();
    } catch (error) {
      report(error);
    } finally {
      setGoingHome(false);
    }
  }
  function openBrainSettings(part: true | VaultSettingsPart = true) {
    setBrainSettings(part);
  }
  function newNoteIn(space: Space) {
    if (lacksLayer(space, 'Knowledge_Base')) return;
    // The new note takes the place of the open one, which is saved before its name is asked for.
    void saveFirst().then(async (saved) => {
      if (!saved || !(await selectSpace(space))) return;
      // Only an explicit folder menu overrides the vault's default destination.
      setNoteDirectory(undefined);
      setNewNote(true);
    });
  }
  function switchView(next: 'rich' | 'source' | 'table' | 'preview') {
    setBuffer(editor.current?.getText() ?? buffer);
    // A jump's selection goes with the view; the next says so again if it selects the target.
    leaveJump();
    if (searchTarget?.sourceLineOnly) setSearchTarget(undefined);
    setMode(next);
    setEditorKey((key) => key + 1);
  }
  function openMaterials() {
    void saveFirst().then((saved) => {
      if (saved) showPage('records');
    });
  }
  const tabStrip = (
    <WorkspaceTabs
      tabs={workspaceTabs}
      shown={startup ? undefined : shownTab}
      activity={activity}
      disabled={connecting || gitBusy || goingHome}
      moving={movingTabs}
      incoming={tabOver}
      onShow={act.showTab}
      onClose={act.closeTabs}
      onDuplicate={act.duplicateTab}
      onMoveOut={act.moveOut}
      onDragOver={act.dragTab}
      onReorder={act.reorderTab}
      onAdd={act.leaveWorkspace}
    />
  );
  const stopping =
    leaving?.kind === 'close' && !!(leaving.scopes.length || leaving.conversations.length);
  const closingTerminals =
    !!(terminalsOpen || iroriTerminal) &&
    !startup &&
    (leaving?.kind === 'close'
      ? leaving.tabs.some((tab) => tab.key === shownTab)
      : leaving?.kind === 'move'
        ? leaving.tab.key === shownTab
        : true);
  const leavingTitle =
    leaving?.kind === 'close'
      ? leaving.tabs.length === 1
        ? t(`${leaving.tabs[0].name} を閉じる`, `Close ${leaving.tabs[0].name}`)
        : t(`${leaving.tabs.length} 個のタブを閉じる`, `Close ${leaving.tabs.length} tabs`)
      : leaving?.kind === 'move'
        ? t(
            `${leaving.tab.name} を別のウィンドウに移す`,
            `Move ${leaving.tab.name} to another window`,
          )
        : leaving?.kind === 'switch'
          ? t('ワークスペースを切り替える', 'Switch workspace')
          : t('ホームに戻る', 'Go home');
  const leavingDialog = leaving && (
    <Dialog label={leavingTitle} busy={goingHome} onClose={() => setLeaving(undefined)}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          void leave(leaving);
        }}
      >
        <h2>{leavingTitle}</h2>
        <p>
          {stopping && closingTerminals
            ? t(
                '実行中のエージェントを停止し、ターミナルを閉じます。',
                'The running agents stop and the terminals close.',
              )
            : stopping
              ? t('実行中のエージェントを停止します。', 'The running agents stop.')
              : t('ターミナルを閉じます。', 'The terminals close.')}
        </p>
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={goingHome}
            onClick={() => setLeaving(undefined)}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={
              leaving.kind === 'close'
                ? stopping
                  ? t('停止して閉じる', 'Stop and close')
                  : t('閉じる', 'Close')
                : leaving.kind === 'move'
                  ? t('閉じて移す', 'Close and move')
                  : leaving.kind === 'switch'
                    ? t('閉じて切り替える', 'Close and switch')
                    : t('閉じて戻る', 'Close and go home')
            }
            disabled={goingHome}
          />
        </div>
      </form>
    </Dialog>
  );
  if (startup)
    return (
      <div className="app app-start">
        {boardFeed}
        <TitleBar onError={report}>{(workspaceTabs.length > 0 || tabOver) && tabStrip}</TitleBar>
        <Home
          spaces={spaces}
          refresh={refreshSpaces}
          you={you}
          infos={infos}
          board={board}
          vaultAgent={vaultAgent}
          onVaultAgent={act.chooseVault}
          agentAccess={agentAccess}
          onAgentAccess={chooseAccess}
          agentFor={agentFor}
          onAgent={remember}
          onRestored={act.environmentRestored}
          onOpen={(profile) => void openWorkspace(profile)}
          onShow={openFromHome}
          launch={launch}
          open={[...workspaceTabs, ...otherTabs]}
          here={workspaceTabs}
          onCloseTabs={(ids, then) =>
            void closeTabsOf(
              workspaceTabs.filter((tab) => ids.includes(tab.id)).map((tab) => tab.key),
              then,
            )
          }
        />
        {leavingDialog}
      </div>
    );
  // The stage's banners sit under its crumb bar, which these views and the levels without
  // the stage leave out of sight.
  // The stage's columns (ADR 052): the focused one holds the editor and the vault's
  // home, the others show their files as read, and a click there moves the editor.
  // While the home stands in for the note, no tab is on show.
  const editingPath = onNote && doc.scopeId === active?.scopeId ? doc.path : undefined;
  function stageTabsOf(column: StageColumn, many: boolean) {
    const mine = column.id === stageSet.focus;
    if (!many && column.tabs.length < 2) return null;
    return (
      <StageTabs
        scopeId={active!.scopeId}
        tabs={column.tabs}
        on={mine ? editingPath : column.on}
        preview={column.preview}
        focused={mine}
        disabled={gitBusy || connecting}
        onShow={(path) => void focusNote(showStageTab(column.id, path))}
        onKeep={(path) => keepTab(active!.scopeId, path)}
        onClose={(path) => void focusNote(closeStageTab(column.id, path))}
        onCloseColumn={many ? () => void focusNote(closeStageColumn(column.id)) : undefined}
      />
    );
  }
  function stageColumns(body: ReactNode) {
    if (stageSet.columns.length === 1)
      return (
        <>
          {stageTabsOf(stageSet.columns[0], false)}
          {body}
        </>
      );
    return (
      <PaneGroup className="stage-columns" orientation="horizontal" {...stageLayout}>
        {stageSet.columns.map((column, index) => {
          const mine = column.id === stageSet.focus;
          return [
            index > 0 && (
              <PaneSeparator
                key={`${column.id}-handle`}
                className="stage-column-handle"
                aria-label={t('列の幅', 'Column width')}
              />
            ),
            <Pane key={column.id} id={column.id} className="stage-column-pane" minSize={200}>
              <section
                className={`stage-column${mine ? ' focused' : ''}`}
                aria-label={column.on ? baseName(column.on) : t('空の列', 'Empty column')}
                onPointerDownCapture={
                  mine
                    ? undefined
                    : (event) => {
                        if (!(event.target as HTMLElement).closest('.stage-tabs'))
                          void showStageTab(column.id);
                      }
                }
              >
                {stageTabsOf(column, true)}
                {mine
                  ? body
                  : active &&
                    column.on && (
                      <Suspense fallback={null}>
                        <StagePreview
                          space={active}
                          path={column.on}
                          revision={revision}
                          onOpenFile={(path) => act.openPath({ scopeId: active.scopeId, path })}
                          onError={report}
                        />
                      </Suspense>
                    )}
              </section>
            </Pane>,
          ];
        })}
      </PaneGroup>
    );
  }
  // A vault dragged from the rail over the lanes: the half of the lane under the
  // pointer it would open on, while there is room for another lane.
  function laneDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(vaultDragType)) return;
    event.preventDefault();
    event.stopPropagation();
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-lane]');
    const lane = target?.dataset.lane;
    if (
      !target ||
      !lane ||
      !draggedVault ||
      lanes.includes(draggedVault) ||
      lanes.length >= laneLimit
    ) {
      event.dataTransfer.dropEffect = 'none';
      setLaneDrop(undefined);
      return;
    }
    event.dataTransfer.dropEffect = 'copy';
    const box = target.getBoundingClientRect();
    const origin = lanesElement.current?.getBoundingClientRect().left ?? 0;
    const side = event.clientX < box.left + box.width / 2 ? 'left' : 'right';
    const left = side === 'left' ? box.left - origin : box.left - origin + box.width / 2;
    setLaneDrop((before) =>
      before?.lane === lane && before.side === side && before.left === left
        ? before
        : { lane, side, left, width: box.width / 2 },
    );
  }
  function laneDropped(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(vaultDragType)) return;
    event.preventDefault();
    event.stopPropagation();
    const scopeId = event.dataTransfer.getData(vaultDragType);
    const drop = laneDrop;
    setLaneDrop(undefined);
    setDraggedVault(undefined);
    if (scopeId && drop) act.addLane(scopeId, drop.lane, drop.side);
  }
  /** The page a lane beside the focused one shows: its stage's, read as its vault has it. */
  function lanePage(space: Space) {
    const on = focused(stages[space.scopeId] ?? firstStage).on;
    return on ? (
      <Suspense fallback={null}>
        <StagePreview
          space={space}
          path={on}
          revision={scopeRevision(revisions, space.scopeId)}
          onOpenFile={(path) => act.openPath({ scopeId: space.scopeId, path })}
          onError={report}
        />
      </Suspense>
    ) : undefined;
  }
  function laneAgentName(space: Space) {
    const first = (columnSets[space.scopeId] ?? firstColumns)[0];
    return ownerOf(first) === 'irori' ? 'irori agent' : agentWord(space);
  }
  /** The irori agent here, as an agent that reads web pages (ADR 101): the workspace's own. */
  const iroriReader =
    you?.state === 'ready' && workspace ? { scopeId: you.id, workspace: workspace.id } : undefined;
  function nameReader({ scopeId, workspace: of }: PageReader) {
    if (of) {
      const other = of !== workspace?.id && workspaceTabs.find((item) => item.id === of);
      return other ? t(`${other.name} の irori agent`, `${other.name} irori agent`) : 'irori agent';
    }
    const space = spaces.find((item) => item.scopeId === scopeId);
    return space
      ? t(`${space.name} の ${agentWord(space)}`, `${space.name} ${agentWord(space)}`)
      : 'vault agent';
  }
  /** A lane's agent columns: its vault's own, taking instructions where they are. */
  function laneDock(space: Space) {
    const laneColumns = columnSets[space.scopeId] ?? firstColumns;
    const laneAct = actFor(space.scopeId);
    // They stand as the focused lane's do (ADR 102).
    const placed = orderColumns(
      laneColumns.map((column) => column.id),
      columnOrder,
    );
    return (
      <PaneGroup className="agent-dock" orientation="horizontal">
        {laneColumns.map((column) => {
          const owner = ownerOf(column);
          return (
            <ColumnPane
              key={column.id}
              column={column.id}
              place={placed.indexOf(column.id)}
              id={agentPane(column.id)}
              className="dock-column-pane"
              minSize={240}
              onPointerDownCapture={() => act.useColumn(space.scopeId, column.id)}
              onFocusCapture={() => act.useColumn(space.scopeId, column.id)}
            >
              <DockColumnView
                key={`${column.id}:${owner}`}
                column={column}
                owner={owner}
                shared={dockShared}
                active={space}
                alone={laneColumns.length === 1}
                you={you}
                shown={shown}
                tabs={tabs}
                agentChoice={agentChoice}
                yourChoice={yourChoice}
                accessChoice={accessChoice}
                preferredAccess={agentAccess}
                vaultModels={vaultModels}
                modelChoice={modelChoice}
                effortChoice={effortChoice}
                skills={noSkills}
                skillsRetired={noRetired}
                skillProblems={noProblems}
                sources={sources[sourcesAt(column.id, space.scopeId)] ?? noSources}
                vaultAgent={vaultAgent}
                workspaceScopeIds={workspaceScopeIds}
                workspaceId={workspace?.id}
                yourKey={yourKey}
                canSplit={laneColumns.length < 3}
                act={laneAct}
              />
            </ColumnPane>
          );
        })}
        {columnHandles(placed, { label: () => t('列の幅', 'Column width') })}
      </PaneGroup>
    );
  }
  const stageTop =
    !gitReview && view !== 'graph' && view !== 'records' && view !== 'schema' && view !== 'task';
  // One place shows the web pages at a time: the vault's screen or irori mode (ADR 100).
  const webBeside = level === 'brain' && webOpen && !!active;
  const webInIrori = level === 'overview' && iroriFrame === 'web';
  const webShown = webBeside || webInIrori;
  const pageHidden = stageHidden || !pageShown;
  const errorOnStage = level === 'brain' && !pageHidden && stageTop;
  return (
    <div
      className={`app ${panel ? 'panel-open' : ''} ${gitOpen ? 'source-control-open' : ''} ${terminalsOpen || iroriTerminal ? 'terminal-open' : ''}`}
    >
      {boardFeed}
      <a className="skip-to-editor" href="#editor-main">
        {t('編集領域へ移動', 'Skip to editor')}
      </a>
      <TitleBar onError={report}>
        {tabStrip}
        {iroriShown && (iroriTerminal || you?.state === 'ready') && (
          <TerminalToggle name="irori agent" open={iroriTerminal} onToggle={toggleTerminal} />
        )}
      </TitleBar>
      <div className="app-body">
        <Rail
          spaces={workspaceSpaces}
          activeId={level === 'brain' ? active?.scopeId : undefined}
          laneIds={level === 'brain' && lanes.length > 1 ? lanes : undefined}
          overview={level === 'overview'}
          routines={level === 'routines'}
          web={webShown}
          aiState={aiState}
          workspaceId={workspace?.id}
          sessions={board}
          locked={switchLocked || gitBusy}
          homeDisabled={connecting || gitBusy}
          addDisabled={dirty || connecting}
          searchDisabled={searchDisabled}
          onHome={act.leaveWorkspace}
          onOverview={act.showOverview}
          onRoutines={act.showRoutines}
          onWeb={act.showWeb}
          onSelect={act.selectFromRail}
          onDragVault={level === 'brain' ? setDraggedVault : undefined}
          onAdd={act.openAdd}
          onSearch={act.openSearch}
          groups={workspace?.groups ?? noGroups}
          onGroups={act.saveGroups}
          settings={settings}
        />
        {(level === 'overview' || level === 'routines' || scene?.leaving === 'overview') &&
          workspace && (
            <Overview
              routines={level === 'routines'}
              scene={scene && (scene.leaving === 'overview' ? 'leave' : 'return')}
              workspace={workspace}
              spaces={workspaceSpaces}
              revisions={revisions}
              you={you}
              board={board}
              sessions={sessionColumn}
              dialogue={dialogue}
              dialogueShown={dialogueShown}
              onToggleDialogue={() => setDialogueShown(!dialogueShown)}
              frame={iroriFrame}
              onToggleFrame={toggleFrame}
              files={
                <FilesFrame
                  spaces={workspaceSpaces}
                  file={iroriFile}
                  revisions={revisions}
                  onOpen={act.openInIrori}
                  onEdit={act.editIroriFile}
                  onOpenPath={act.openPath}
                  onClose={act.closeIroriFile}
                  sandbox={sandboxFrame()}
                  above={iroriTask && taskPage(iroriTask, undefined, () => setIroriTask(undefined))}
                  onError={report}
                />
              }
              web={
                webInIrori && (
                  <WebPane
                    agentName={dialogueVault ? agentWord(dialogueVault) : 'irori agent'}
                    reader={dialogueVault ? { scopeId: dialogueVault.scopeId } : iroriReader}
                    nameReader={nameReader}
                    onHand={handToAgent}
                    onError={report}
                  />
                )
              }
              onAskYou={(text) => {
                setDialogueId(undefined);
                setDialogueShown(true);
                setDialogueSeed({ text, fresh: true, placed: () => setDialogueSeed(undefined) });
              }}
              onShowConversation={(scopeId, id, next) =>
                void showInDialogue(scopeId, id, next).catch(report)
              }
              routineChoices={() => ({
                ...Object.fromEntries(
                  workspaceSpaces.map((space) => {
                    const agentId = agentFor(space.scopeId);
                    return [
                      space.scopeId,
                      {
                        agent: agentId,
                        model: modelFor(space.scopeId, agentId),
                        effort: effortFor(space.scopeId, agentId),
                      },
                    ];
                  }),
                ),
                ...(you && {
                  [you.id]: {
                    agent: yourChoice.agent,
                    model: yourChoice.models[yourChoice.agent] || undefined,
                    effort: yourChoice.efforts?.[yourChoice.agent] || undefined,
                  },
                }),
              })}
              onError={report}
            />
          )}
        {level === 'you' && workspace && you?.state === 'ready' && (
          <YourAiScreen
            key={you.root}
            you={you}
            workspaceId={workspace.id}
            pointed={youPointed}
            onFolderChanged={() => setYouRevision((value) => value + 1)}
            agent={yourChoice.agent}
            spaces={workspaceSpaces}
            running={!!yourRows.data?.length}
            revision={scopeRevision(revisions, you.id)}
            onBack={() => goToLevel('overview')}
            onAddSkills={async () => {
              try {
                await host.addYourAiSkills();
              } catch (error) {
                report(error);
              }
              setYouRevision((value) => value + 1);
            }}
          />
        )}
        {/* Vault lanes side by side (ADR 089): the focused one is the vault on show, with
            its editor; each lane beside it shows its own vault. A vault dragged from the
            rail opens as a lane on the side of the lane it is let go over. */}
        <div
          className={`lanes ${scene?.leaving === 'overview' ? 'level-enter' : ''} ${scene?.leaving === 'brain' ? 'level-exit' : ''}`}
          inert={level !== 'brain'}
          ref={lanesElement}
          onDragOverCapture={laneDragOver}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setLaneDrop(undefined);
          }}
          onDropCapture={laneDropped}
        >
          <div
            className="lane focused-lane"
            data-lane={active?.scopeId}
            style={{ order: Math.max(0, lanes.indexOf(active?.scopeId ?? '')) }}
          >
            {active && (
              <LaneHeader
                space={active}
                parts={{ files: !brainHidden, page: !pageHidden, agents: panel }}
                sandbox={sandboxOn && !stageHidden}
                onSandbox={toggleSandbox}
                order={columnOrder}
                agentName={laneAgentName(active)}
                onFiles={toggleBrain}
                onPage={togglePage}
                onAgents={toggleDock}
                terminal={terminalIds.includes(active.scopeId)}
                onTerminal={() => toggleTerminalIn(active.scopeId)}
                onClose={lanes.length > 1 ? () => act.closeLane(active.scopeId) : undefined}
              />
            )}
            <PaneGroup className="islands movable-columns" orientation="horizontal" {...row.group}>
              <ColumnPane
                column="files"
                place={placeOf('files')}
                id={filesPaneId}
                className="brain-pane"
                defaultSize={autoFoldFiles ? 0 : 280}
                minSize={autoFoldFiles ? 0 : filesMin}
                maxSize={autoFoldFiles ? 0 : 480}
                collapsible
                onResize={(size) => setBrainHidden(size.inPixels < 1)}
                inert={brainHidden}
              >
                <ColumnGrip column="files" {...columnMoves} />
                {active ? (
                  <BrainPanel
                    space={active}
                    roots={roots}
                    mode={brainMode}
                    onModeChange={act.changeBrainMode}
                    filesDisabled={gitBusy}
                    changesDisabled={connecting || gitBusy}
                    changes={gitRead.data?.available ? gitRead.data.changes.length : undefined}
                    selected={onNote ? doc : undefined}
                    revision={revision}
                    locked={connecting || gitBusy}
                    held={brainHeld}
                    daily={dailyAvailable}
                    dirty={dirty}
                    connections={connections}
                    onOpen={act.openEntry}
                    onRefresh={act.refreshBrain}
                    onHome={act.showHome}
                    onDaily={act.openDaily}
                    onNewNote={act.newNoteHere}
                    onGraph={act.showGraph}
                    onConnect={act.connectHere}
                    onTrash={act.openTrash}
                    onMaterials={act.openMaterials}
                    onSettings={act.openBrainSettings}
                    explorer={explorer}
                    schema={schemaList}
                    schemaView={schemaView}
                    onSchemaFiles={setSchemaFiles}
                    onSplit={
                      lanes.length < Math.min(laneLimit, workspaceSpaces.length)
                        ? act.openSide
                        : undefined
                    }
                  >
                    {gitPanel}
                  </BrainPanel>
                ) : (
                  <section className="brain-panel brain-empty chrome">
                    {/* Only a workspace that has no vault says so. */}
                    {!workspaceSpaces.length && (
                      <>
                        <p>
                          {t(
                            'このワークスペースに vault がありません。',
                            'This workspace has no vault yet.',
                          )}
                        </p>
                        <Button
                          variant="primary"
                          label={t('vault を追加', 'Add a vault')}
                          icon={<Icon name="plus" size={14} />}
                          onClick={() => setAdd(true)}
                        />
                      </>
                    )}
                  </section>
                )}
              </ColumnPane>
              <ColumnPane
                column="page"
                place={placeOf('page')}
                id="stage"
                className="stage-pane"
                minSize={stageMin}
                collapsible={panel || webOpen}
                onResize={(size) => setStageHidden(size.inPixels < 1)}
              >
                <ColumnGrip column="page" {...columnMoves} />
                <PageFrame
                  shown={pageShown}
                  sandbox={sandboxOn && active && sandboxFrame(active)}
                  page={
                    <main
                      id="editor-main"
                      className="stage on-stage"
                      tabIndex={-1}
                      inert={pageHidden}
                    >
                      <div className="stage-top" hidden={!stageTop}>
                        <header className="stage-bar">
                          {onNote && doc && docLayer ? (
                            <Crumbs
                              space={docSpace}
                              {...fileCrumbs(docSpace, docLayer, doc.path, schemaView)}
                              // From the words in the editor, so an icon shows as it is chosen.
                              hereMark={/\.md$/i.test(doc.path) ? iconOfText(buffer) : undefined}
                              onBrain={
                                docSpace && docSpace.scopeId === active?.scopeId
                                  ? () => setView('home')
                                  : undefined
                              }
                            />
                          ) : (
                            <Crumbs
                              space={active}
                              items={[]}
                              here={active ? t('ホーム', 'Home') : t('ようこそ', 'Welcome')}
                              hereIcon={active ? 'home' : undefined}
                            />
                          )}
                          <div className="stage-actions">
                            {connecting && (
                              <small className="stage-note">
                                {t('接続を準備中…', 'Preparing connection…')}
                              </small>
                            )}
                            {onNote &&
                              doc &&
                              (doc.viewer ? (
                                <span className="save-state" role="status">
                                  <Icon name="file" size={13} />
                                  {t('表示のみ', 'View only')}
                                </span>
                              ) : doc.readOnly ? (
                                <span className="save-state" role="status">
                                  <Icon name="lock" size={13} />
                                  {t('読み取り専用', 'Read-only')}
                                </span>
                              ) : saveRunning ? (
                                <span className="save-state" role="status">
                                  <Icon name="loader" size={13} />
                                  {t('保存中…', 'Saving…')}
                                </span>
                              ) : dirty ? (
                                <button
                                  className="save-state pending"
                                  disabled={!!external}
                                  onClick={() => void save()}
                                >
                                  <i />
                                  {t('保存', 'Save')}
                                </button>
                              ) : (
                                <span className="save-state" role="status">
                                  <Icon name="check" size={13} strokeWidth={2.4} />
                                  {t('保存済み', 'Saved')}
                                </span>
                              ))}
                            {onNote && <span className="stage-divider" aria-hidden="true" />}
                            {onNote && doc && (
                              <Backlinks
                                key={`${doc.scopeId}:${doc.path}`}
                                scopeId={doc.scopeId}
                                path={doc.path}
                                revision={docRevision}
                                onOpen={async (hit, tab) => {
                                  const space = docSpace;
                                  const opened =
                                    space &&
                                    (await open(
                                      space,
                                      fileEntry(hit.path, 'Knowledge_Base', true),
                                      // No label — an image, a reference definition — still opens the note
                                      // and says so, since the line is known but the link is not selectable.
                                      {
                                        query: hit.label ?? '',
                                        line: hit.line,
                                        preview: hit.preview,
                                        column: hit.column,
                                        link: true,
                                      },
                                      'launch',
                                      undefined,
                                      tab,
                                    ));
                                  if (!opened)
                                    throw Error(
                                      t('ノートを開けませんでした。', 'Could not open the note.'),
                                    );
                                }}
                              />
                            )}
                            {onNote &&
                              doc &&
                              !doc.cloud &&
                              !doc.viewer &&
                              docSpace &&
                              /\.md$/i.test(doc.path) && (
                                <NoteComments
                                  key={`comments:${doc.scopeId}:${doc.path}`}
                                  scopeId={doc.scopeId}
                                  path={doc.path}
                                  revision={docRevision}
                                  selection={() => editor.current?.selection()}
                                  request={commentRequest}
                                  onDraft={(comments) =>
                                    act.draftReview(
                                      doc.scopeId,
                                      noteReviewFeedback(docSpace, doc.path, comments),
                                    )
                                  }
                                  onReveal={(comment) =>
                                    !!comment.quote &&
                                    view === 'note' &&
                                    !!editor.current?.reveal(comment.quote, comment.line)
                                  }
                                />
                              )}
                            {onNote && doc && htmlPreviewPattern.test(doc.path) && !doc.viewer && (
                              <PageTools
                                view={mode === 'preview' ? 'preview' : 'source'}
                                onView={switchView}
                                onReload={() => pageFrame.current?.reload()}
                                onFull={() => setFullPage(`${doc.scopeId}:${doc.path}`)}
                                onExternal={() =>
                                  void host.openExternal(doc.scopeId, doc.path, true).catch(report)
                                }
                              />
                            )}
                            {onNote && doc && (
                              <NoteInfo label={t('ノートの情報', 'Note details')}>
                                <h3>{baseName(doc.path)}</h3>
                                <dl>
                                  <dt>{t('場所', 'Location')}</dt>
                                  <dd className="mono">{doc.path}</dd>
                                  <dt>
                                    {docSpace
                                      ? kindName(docSpace)
                                      : t('ワークスペース', 'Workspace')}
                                  </dt>
                                  <dd>{docSpace?.name ?? workspace?.name}</dd>
                                  {docLayer && (
                                    <>
                                      <dt>{t('層', 'Layer')}</dt>
                                      <dd>
                                        {fileCrumbs(docSpace, docLayer, doc.path).items[0].label}
                                      </dd>
                                    </>
                                  )}
                                </dl>
                                {personLineCount > 0 && (
                                  <p className="authorship" role="status">
                                    <Icon name="penLine" size={13} />
                                    {t(
                                      `人が書いた行 ${personLineCount}`,
                                      `Human-written lines ${personLineCount}`,
                                    )}
                                  </p>
                                )}
                              </NoteInfo>
                            )}
                            {onNote && doc && (
                              <NoteMenu>
                                {noteActionsApply(doc) && docLayer === 'Knowledge_Base' && (
                                  <>
                                    <DropdownMenuItem
                                      icon={<Icon name="penLine" size={14} />}
                                      label={t('名前・場所', 'Name & location')}
                                      onClick={() => setNoteAction('move')}
                                    />
                                    <DropdownMenuItem
                                      icon={<Icon name="trash" size={14} />}
                                      label={t('削除', 'Delete')}
                                      variant="destructive"
                                      onClick={() => setNoteAction('trash')}
                                    />
                                  </>
                                )}
                                {/* A connected folder's file, or a file of knowledge that is not a note. */}
                                {!doc.readOnly &&
                                  (doc.cloud ||
                                    (docLayer === 'Knowledge_Base' && !noteActionsApply(doc))) &&
                                  entryActions.map((action) => (
                                    <DropdownMenuItem
                                      key={action}
                                      icon={
                                        <Icon
                                          name={action === 'delete' ? 'trash' : 'penLine'}
                                          size={14}
                                        />
                                      }
                                      label={actionLabel(action)}
                                      variant={action === 'delete' ? 'destructive' : 'default'}
                                      onClick={() => {
                                        const space = docSpace;
                                        if (space)
                                          setEntryAction({
                                            space,
                                            entry: {
                                              ...fileEntry(
                                                doc.path,
                                                doc.cloud ? 'contents' : 'Knowledge_Base',
                                              ),
                                              writable: true,
                                            },
                                            action,
                                          });
                                      }}
                                    />
                                  ))}
                                {!doc.viewer && mode === 'rich' && /^\uFEFF?---/.test(buffer) && (
                                  <DropdownMenuItem
                                    icon={<Icon name="code" size={14} />}
                                    label={t('YAML で編集', 'Edit as YAML')}
                                    onClick={() => editor.current?.editYaml()}
                                  />
                                )}
                                {!doc.viewer && !doc.readOnly && (
                                  <DropdownMenuCheckboxItem
                                    label={t('開いてからの変更', 'Changes since opening')}
                                    value={changesOpen}
                                    onChange={setChangesOpen}
                                  />
                                )}
                                {doc.viewer !== 'image' && (
                                  <DropdownMenuItem
                                    icon={<Icon name="search" size={14} />}
                                    label={t('ファイル内を検索', 'Find in file')}
                                    endContent={<Kbd className="menu-key" keys="mod+f" />}
                                    onClick={() => findInFile.current?.open()}
                                  />
                                )}
                                <DropdownMenuItem
                                  icon={<Icon name="refresh" size={14} />}
                                  label={t('再読み込み', 'Reload')}
                                  isDisabled={gitBusy}
                                  onClick={() => void reconcile()}
                                />
                                {dirty && (
                                  <DropdownMenuItem
                                    icon={<Icon name="check" size={14} />}
                                    label={t('保存', 'Save')}
                                    isDisabled={!!external}
                                    onClick={() => void save()}
                                  />
                                )}
                                {!doc.viewer && (/\.csv$/i.test(doc.path) || mode !== 'table') && (
                                  <DropdownMenuDivider />
                                )}
                                {/\.md$/i.test(doc.path) && mode === 'source' && (
                                  <DropdownMenuItem
                                    icon={<Icon name="file" size={14} />}
                                    label={t('ノート表示に戻る', 'Return to rendered note')}
                                    onClick={() => switchView('rich')}
                                  />
                                )}
                                {/\.csv$/i.test(doc.path) && (
                                  <DropdownMenuRadioGroup
                                    label={t('表示', 'View')}
                                    value={mode}
                                    onChange={(value) => switchView(value as 'source' | 'table')}
                                  >
                                    <DropdownMenuRadioItem
                                      value="table"
                                      icon={<Icon name="table" size={14} />}
                                      label={t('表', 'Table')}
                                    />
                                    <DropdownMenuRadioItem
                                      value="source"
                                      icon={<Icon name="code" size={14} />}
                                      label={t('ソース', 'Source')}
                                    />
                                  </DropdownMenuRadioGroup>
                                )}
                                {mode !== 'table' && mode !== 'preview' && !doc.viewer && (
                                  <DropdownMenuCheckboxItem
                                    icon={<Icon name="code" size={14} />}
                                    label={t('コード支援', 'Code assistance')}
                                    value={editorAssistance}
                                    isDisabled={savingAssistance}
                                    onChange={chooseAssistance}
                                  />
                                )}
                                {active && (
                                  <>
                                    <DropdownMenuDivider />
                                    <DropdownMenuItem
                                      icon={<Icon name="archive" size={14} />}
                                      label={t('資料と成果物', 'Materials and outputs')}
                                      onClick={openMaterials}
                                    />
                                  </>
                                )}
                              </NoteMenu>
                            )}
                            {onNote && doc && (
                              <IconButton
                                label={t('横に並べて開く', 'Open beside')}
                                icon={<Icon name="split" size={16} />}
                                disabled={stageSet.columns.length >= stageColumnLimit || gitBusy}
                                onClick={() => void splitStage()}
                              />
                            )}
                            {(panel || webOpen) &&
                              (onNote
                                ? !!editingPath &&
                                  stageSet.columns.length === 1 &&
                                  stageSet.columns[0].tabs.length < 2
                                : view === 'home') && (
                                <IconButton
                                  label={t('ページを閉じる', 'Close the page')}
                                  icon={<Icon name="close" size={16} />}
                                  disabled={gitBusy || connecting}
                                  onClick={() =>
                                    onNote
                                      ? void closeStageTab(stageSet.focus, editingPath!)
                                      : setView('note')
                                  }
                                />
                              )}
                          </div>
                        </header>
                        {noteWarning && (!doc || view === 'home') && (
                          <div className="error" role="alert">
                            {noteWarning}
                            <button type="button" onClick={() => openBrainSettings('notes')}>
                              {t('ノート設定を確認', 'Review note settings')}
                            </button>
                          </div>
                        )}
                        {error && errorOnStage && (
                          <div className="error" role="alert">
                            {error}
                            <button onClick={() => setError('')}>{t('閉じる', 'Close')}</button>
                          </div>
                        )}
                        {/* What the note on show asks; behind the home a merge waits at its step. */}
                        <div hidden={!onNote}>
                          {external && !external.hash && (
                            <NoteGone
                              onSave={() => save(external)}
                              onDiscard={() => giveUp(external)}
                            />
                          )}
                          {external?.hash && (
                            <NoteConflict
                              key={external.hash}
                              // The edit started from the note on show, unless it is a draft restored over
                              // another version, whose text is gone.
                              base={writtenOn === undefined ? doc?.text : undefined}
                              buffer={buffer}
                              disk={external.text}
                              readOnly={!!doc?.readOnly || !!external.readOnly}
                              onUseDisk={() => chooseDisk(external)}
                              onReplace={() => save(external)}
                            />
                          )}
                          {waitingDrafts > 0 && !external && (
                            <div className="hint draft-hint">
                              {waitingDrafts === 1
                                ? t('下書きあり', 'Draft available')
                                : t(`下書き ${waitingDrafts} 件`, `${waitingDrafts} drafts`)}
                              <button onClick={() => void restoreDraft()}>
                                {t('下書きを復元', 'Restore draft')}
                              </button>
                              <IconButton
                                label={t('下書きを破棄', 'Discard draft')}
                                icon={<Icon name="close" size={14} />}
                                onClick={discardDraft}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="document-pane">
                        <div
                          className="git-detail-slot"
                          ref={setGitDetailTarget}
                          hidden={!gitReview}
                        />
                        {view === 'records' && active && !gitReview && (
                          <KnowledgePanel
                            key={active.scopeId}
                            space={active}
                            doc={doc}
                            sourceNames={Object.fromEntries([
                              ...spaces
                                .filter((item) => workspace?.scopeIds.includes(item.scopeId))
                                .map((item) => [item.scopeId, item.name]),
                            ])}
                            onOpen={async (source) => {
                              const target = spaces.find(
                                (item) =>
                                  item.scopeId === source.scopeId &&
                                  workspace?.scopeIds.includes(item.scopeId),
                              );
                              const entry = fileEntry(source.path, 'Knowledge_Base');
                              if (!target)
                                throw Error(
                                  t(
                                    'この vault はワークスペースにありません。',
                                    "This vault isn't in the workspace.",
                                  ),
                                );
                              const opened = await open(target, entry);
                              if (!opened)
                                throw Error(
                                  t('ファイルを開けませんでした。', 'Could not open the file.'),
                                );
                              setView('note');
                            }}
                            onClose={() => setView('note')}
                          />
                        )}
                        {view === 'schema' &&
                          active &&
                          schemaTarget?.scopeId === active.scopeId &&
                          !gitReview && (
                            <SchemaEditor
                              key={active.scopeId}
                              scopeId={active.scopeId}
                              space={active}
                              target={schemaTarget}
                              locked={connecting || gitBusy}
                              revision={revision}
                              onSelect={(target) => {
                                if (target) setSchemaTarget({ ...target, scopeId: active.scopeId });
                                else setView('note');
                              }}
                              onClose={() => setView('note')}
                            />
                          )}
                        {view === 'graph' && active && !gitReview && (
                          <Suspense
                            fallback={
                              <p className="hint">
                                {t('オントロジーを開いています…', 'Opening the ontology…')}
                              </p>
                            }
                          >
                            <OntologyPanel
                              space={active}
                              revision={revision}
                              held={brainHeld}
                              onClose={() => setView('note')}
                              onConfigure={
                                vaultAgent
                                  ? () => {
                                      setView('note');
                                      openDock('vault');
                                      const request = t(
                                        'この KB のオントロジー（.property/property.json が宣言する種類と関係）を一緒に見直してください。まず宣言とページを調べ、宣言にない名前と、宣言と違う使い方を挙げてください。そのうえで、宣言を直すのかページを直すのかを、1 件ずつ理由を添えて提案してください。合意するまでは .property/property.json もページも変更しないでください。別の KB や contents は変更しないでください。',
                                        "Please review this KB's ontology with me: the types and relations .property/property.json declares. First read the declaration and the pages, and list the names pages use that are not declared and the uses that differ from the declaration. Then propose, one at a time and with the reason, whether to change the declaration or the pages. Change neither .property/property.json nor any page before we agree. Do not change another KB or contents.",
                                      );
                                      setPrompt((previous) =>
                                        previous ? `${previous}\n\n${request}` : request,
                                      );
                                    }
                                  : undefined
                              }
                              onOpen={(relative) => {
                                setView('note');
                                void open(active, fileEntry(relative, 'Knowledge_Base'));
                              }}
                            />
                          </Suspense>
                        )}
                        {view === 'task' &&
                          taskView &&
                          taskPage(taskView, active?.scopeId, () => setView('note'))}
                        <div className="note-surface" hidden={!stageTop}>
                          {stageColumns(
                            <>
                              {doc && (
                                <FindScope
                                  ref={findInFile}
                                  hidden={
                                    view !== 'note' || level !== 'brain' || pageHidden || gitReview
                                  }
                                >
                                  <div className="document-scroll" hidden={view !== 'note'}>
                                    {!doc.viewer && mode === 'rich' && (
                                      <Outline key={`${doc.scopeId}:${doc.path}:${editorKey}`} />
                                    )}
                                    <Suspense
                                      fallback={
                                        <p className="hint">
                                          {t('エディタを開いています…', 'Opening the editor…')}
                                        </p>
                                      }
                                    >
                                      {doc.viewer ? (
                                        <FileViewer
                                          key={`${doc.scopeId}:${doc.path}`}
                                          doc={{ ...doc, viewer: doc.viewer }}
                                          load={(scopeId, path) => host.viewerBytes(scopeId, path)}
                                          onExternal={() =>
                                            void host
                                              .openExternal(doc.scopeId, doc.path, true)
                                              .catch(report)
                                          }
                                          onLink={(url) => void host.openUrl(url).catch(report)}
                                        />
                                      ) : mode === 'table' ? (
                                        <CsvPreview
                                          key={editorKey}
                                          text={buffer}
                                          onEdit={
                                            doc.readOnly ? undefined : () => switchView('source')
                                          }
                                        />
                                      ) : mode === 'preview' ? (
                                        <HtmlFrame
                                          key={`${doc.scopeId}:${doc.path}`}
                                          ref={pageFrame}
                                          shape="fill"
                                          scopeId={doc.scopeId}
                                          path={doc.path}
                                          text={buffer}
                                          version={docRevision}
                                          full={fullPage === `${doc.scopeId}:${doc.path}`}
                                          onLeaveFull={leaveFullPage}
                                          onOpen={(path) =>
                                            docSpace &&
                                            void open(
                                              docSpace,
                                              fileEntry(path, classify(docSpace, path)),
                                            )
                                          }
                                          onError={report}
                                        />
                                      ) : (
                                        <PageEditor
                                          ref={editor}
                                          key={editorKey}
                                          positionKey={JSON.stringify([doc.scopeId, doc.path])}
                                          page={
                                            !doc.cloud &&
                                            !!docSpace &&
                                            isPropertyPage(docSpace, doc.path)
                                          }
                                          properties={
                                            propertiesRead.data ??
                                            (propertiesRead.error ? null : undefined)
                                          }
                                          scopeId={doc.scopeId}
                                          text={buffer}
                                          mode={mode}
                                          filename={doc.path}
                                          assistance={editorAssistance}
                                          readOnly={doc.readOnly}
                                          // One that is on its way out has no say in the next note.
                                          onChange={(text) => editor.current && setBuffer(text)}
                                          onError={report}
                                          searchTarget={searchTarget}
                                          authorship={authorship}
                                          onFollowLink={(href) => void followLink(href)}
                                          onCreateLinked={(path) => void createLinked(path)}
                                          mentions={mentions}
                                          // Only where the note bar offers comments.
                                          onComment={
                                            onNote &&
                                            !doc.cloud &&
                                            docSpace &&
                                            /\.md$/i.test(doc.path)
                                              ? (rect) =>
                                                  setCommentRequest((last) => ({
                                                    rect,
                                                    sequence: (last?.sequence ?? 0) + 1,
                                                  }))
                                              : undefined
                                          }
                                          onSearchResult={(shown) =>
                                            searchTarget && sayJump(searchTarget, shown)
                                          }
                                          onJumpLeft={leaveJump}
                                          onUpload={
                                            doc.readOnly
                                              ? undefined
                                              : async (file) =>
                                                  host.saveImage(
                                                    doc.scopeId,
                                                    doc.path,
                                                    new Uint8Array(await file.arrayBuffer()),
                                                    pageExtension(file.name),
                                                  )
                                          }
                                          resolveImage={(url) =>
                                            host.readImage(doc.scopeId, doc.path, url)
                                          }
                                          vault={{
                                            scopeId: doc.scopeId,
                                            version: docRevision,
                                            open:
                                              docSpace &&
                                              ((path) =>
                                                void open(
                                                  docSpace,
                                                  fileEntry(path, classify(docSpace, path)),
                                                )),
                                          }}
                                        />
                                      )}
                                    </Suspense>
                                  </div>
                                  {changesOpen && onNote && !doc.viewer && (
                                    <NoteChanges
                                      original={openingText.current}
                                      current={buffer}
                                      onClose={() => setChangesOpen(false)}
                                      onLine={(line) => {
                                        const target: Navigation = {
                                          line,
                                          query: '',
                                          preview: '',
                                          sourceLineOnly: true,
                                          pointed: true,
                                        };
                                        if (mode !== 'source') {
                                          switchView('source');
                                          setSearchTarget(target);
                                        } else if (editor.current?.focusSourceLine(line))
                                          sayJump(target, 'reached');
                                      }}
                                    />
                                  )}
                                </FindScope>
                              )}
                              {active && (!doc || view === 'home') ? (
                                <BrainHome
                                  space={active}
                                  roots={roots}
                                  git={gitRead.data}
                                  connections={connections}
                                  skills={vaultSkills.skills}
                                  schemaLayer={vaultAgent}
                                  daily={dailyAvailable}
                                  locked={connecting || gitBusy}
                                  revision={revision}
                                  onOpen={(entry) => void open(active, entry)}
                                  onDaily={openDaily}
                                  onNewNote={() => newNoteIn(active)}
                                  explorer={explorer}
                                  onRefresh={act.refreshBrain}
                                  onGraph={act.showGraph}
                                  onConnect={act.connectHere}
                                  onChanges={() => act.changeBrainMode('changes')}
                                  onMaterials={act.openMaterials}
                                  onSettings={act.openBrainSettings}
                                />
                              ) : (
                                !doc && (
                                  <div className="welcome">
                                    <img
                                      className="welcome-mark"
                                      src={appIcon}
                                      alt=""
                                      width="64"
                                      height="64"
                                    />
                                  </div>
                                )
                              )}
                            </>,
                          )}
                        </div>
                      </div>
                    </main>
                  }
                />
              </ColumnPane>
              {webOpen && (
                <ColumnPane
                  column="web"
                  place={placeOf('web')}
                  id="web"
                  className="web-column-pane"
                  minSize={webMinimum}
                >
                  <ColumnGrip column="web" {...columnMoves} />
                  {webBeside && (
                    <WebPane
                      agentName={laneAgentName(active)}
                      reader={
                        ownerOf(columns[0]) === 'irori' ? iroriReader : { scopeId: active.scopeId }
                      }
                      nameReader={nameReader}
                      onHand={handToAgent}
                      onError={report}
                    />
                  )}
                </ColumnPane>
              )}
              {panel &&
                columns.map((column) => {
                  const owner = ownerOf(column);
                  return (
                    <ColumnPane
                      key={column.id}
                      column={column.id}
                      place={placeOf(column.id)}
                      id={agentPane(column.id)}
                      className="dock-column-pane"
                      defaultSize={column.id === 'main' ? 352 : 340}
                      minSize={agentMinimum}
                      onPointerDownCapture={() =>
                        active && act.useColumn(active.scopeId, column.id)
                      }
                      onFocusCapture={() => active && act.useColumn(active.scopeId, column.id)}
                    >
                      <ColumnGrip column={column.id} {...columnMoves} />
                      <DockColumnView
                        key={`${column.id}:${owner}`}
                        column={column}
                        owner={owner}
                        alone={columns.length === 1}
                        shared={dockShared}
                        active={active}
                        you={you}
                        shown={shown}
                        tabs={tabs}
                        agentChoice={agentChoice}
                        yourChoice={yourChoice}
                        accessChoice={accessChoice}
                        preferredAccess={agentAccess}
                        vaultModels={vaultModels}
                        modelChoice={modelChoice}
                        effortChoice={effortChoice}
                        skills={composerSkills}
                        skillsRetired={vaultSkills.retired}
                        skillProblems={vaultSkills.problems}
                        roots={roots}
                        sources={sources[sourcesAt(column.id, active?.scopeId)] ?? noSources}
                        vaultAgent={vaultAgent}
                        workspaceScopeIds={workspaceScopeIds}
                        workspaceId={workspace?.id}
                        yourKey={yourKey}
                        seed={
                          column.id === 'main' &&
                          reviewSeed &&
                          reviewSeed.scopeId === active?.scopeId &&
                          reviewSeed.owner === owner
                            ? reviewSeed
                            : undefined
                        }
                        act={act}
                      />
                    </ColumnPane>
                  );
                })}
              {columnHandles(rowColumns.placed, {
                // Beside the tree folded for a narrow window there is nothing to take or give.
                disabled: autoFoldFiles ? Math.max(0, placeOf('files') - 1) : undefined,
                label: (left, right) => {
                  const sides = [left, right];
                  return sides.includes('files')
                    ? t('vault パネルの幅', 'vault panel width')
                    : sides.includes('page')
                      ? t('右の枠の幅', 'Right frame width')
                      : sides.includes('web')
                        ? t('Web ページの幅', 'Web pages width')
                        : t('列の幅', 'Column width');
                },
              })}
            </PaneGroup>
            <ColumnDrag row={islandElement} onMove={act.moveColumn} />
            {active && terminalIds.includes(active.scopeId) && (
              <LaneTerminal
                key={active.scopeId}
                node={terminalNode(active.scopeId)}
                parking={terminalParking}
              />
            )}
          </div>
          {lanes.map((id, index) => {
            const space = workspaceSpaces.find((item) => item.scopeId === id);
            if (!space || id === active?.scopeId) return null;
            return (
              <div key={id} className="lane-slot" style={{ order: index }}>
                <OtherLane
                  space={space}
                  parts={laneParts[id] ?? firstParts}
                  order={columnOrder}
                  revision={scopeRevision(revisions, id)}
                  locked={gitBusy || connecting}
                  held={runningScopes.includes(id) || heldByYou(id)}
                  explorer={explorerFor(space)}
                  page={lanePage(space)}
                  sandbox={sandboxOn && sandboxFrame(space)}
                  sandboxYields={sandboxLayout === 'auto-folded'}
                  onSandbox={toggleSandbox}
                  agents={laneDock(space)}
                  agentName={laneAgentName(space)}
                  onParts={(parts) => act.setLaneParts(id, parts)}
                  onFocus={() => act.focusLane(space)}
                  onOpen={(_, entry) => act.focusLane(space, entry)}
                  terminal={terminalIds.includes(id)}
                  onTerminal={() => toggleTerminalIn(id)}
                  onClose={() => act.closeLane(id)}
                />
                {terminalIds.includes(id) && (
                  <LaneTerminal key={id} node={terminalNode(id)} parking={terminalParking} />
                )}
              </div>
            );
          })}
          {laneDrop && draggedVault && (
            <div
              className="lane-drop"
              style={{ left: laneDrop.left, width: laneDrop.width }}
              aria-hidden="true"
            >
              <span className="lane-drop-label">
                {t(
                  `${spaces.find((item) => item.scopeId === draggedVault)?.name ?? ''} を${laneDrop.side === 'left' ? '左' : '右'}に並べる`,
                  `Open ${spaces.find((item) => item.scopeId === draggedVault)?.name ?? ''} on the ${laneDrop.side}`,
                )}
              </span>
            </div>
          )}
        </div>
        {/* With the stage's top out of sight, its banner shows over the window instead. */}
        {error && !errorOnStage && (
          <div className="error window-error" role="alert">
            {error}
            <button onClick={() => setError('')}>{t('閉じる', 'Close')}</button>
          </div>
        )}
        {/* Each vault's terminal renders here once and shows at its lane's foot. */}
        <div ref={terminalParking} className="terminal-parking" hidden />
        {terminalIds.map((id) => {
          const space = spaces.find((item) => item.scopeId === id);
          return (
            space &&
            createPortal(
              <TerminalDrawer hidden={false}>
                <Suspense
                  fallback={
                    <p className="hint">
                      {t('ターミナルを開いています…', 'Opening the terminal…')}
                    </p>
                  }
                >
                  <TerminalPanel space={space} onClose={() => toggleTerminalIn(id, false)} />
                </Suspense>
              </TerminalDrawer>,
              terminalNode(id),
              id,
            )
          );
        })}
        {iroriTerminal && you && (
          <TerminalDrawer hidden={!iroriShown}>
            <Suspense
              fallback={
                <p className="hint">{t('ターミナルを開いています…', 'Opening the terminal…')}</p>
              }
            >
              <TerminalPanel
                space={{ scopeId: you.id, name: 'irori agent' }}
                onClose={() => setIroriTerminal(false)}
              />
            </Suspense>
          </TerminalDrawer>
        )}
      </div>
      <StatusBar
        space={iroriShown ? undefined : active}
        git={iroriShown ? undefined : gitRead.data}
        board={board}
        // What was said since shows first: the result of the change before it, or a save.
        status={
          status ||
          (changesWaiting
            ? t('前の変更が終わるのを待っています…', 'Waiting for the change before it…')
            : '')
        }
        onAi={act.showAi}
      />
      {leavingDialog}
      {vaultMove && (
        <Dialog
          label={t(`${vaultMove.to.name} へ移動`, `Move to ${vaultMove.to.name}`)}
          onClose={() => setVaultMove(undefined)}
        >
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault();
              void carryToVault(vaultMove);
            }}
          >
            <h2>{t(`${vaultMove.to.name} へ移動`, `Move to ${vaultMove.to.name}`)}</h2>
            <p>
              {vaultMove.incomplete
                ? t(
                    `${vaultMove.entry.name} を ${vaultMove.from.name} から移すと、リンクが切れる可能性があります。`,
                    `Moving ${vaultMove.entry.name} out of ${vaultMove.from.name} may break links.`,
                  )
                : t(
                    `${vaultMove.entry.name} を ${vaultMove.from.name} から移すと、${vaultMove.links} 件のリンクが切れます。`,
                    `Moving ${vaultMove.entry.name} out of ${vaultMove.from.name} breaks ${vaultMove.links} links.`,
                  )}
            </p>
            <div className="actions">
              <Button
                variant="ghost"
                size="md"
                label={t('キャンセル', 'Cancel')}
                onClick={() => setVaultMove(undefined)}
              />
              <Button type="submit" variant="primary" size="md" label={t('移動', 'Move')} />
            </div>
          </form>
        </Dialog>
      )}
      {connectionsOpen && connectionTarget && (
        <Connections
          key={connectionTarget.scopeId}
          space={connectionTarget}
          // The vault the sheet is for, which the Overview may open for any vault.
          running={
            runningScopes.includes(connectionTarget.scopeId) || heldByYou(connectionTarget.scopeId)
          }
          onClose={() => {
            setConnectionsOpen(false);
            bump(connectionTarget.scopeId);
          }}
        />
      )}
      {/* A vault on an SSH host changes its settings there, and leaves only this device's
          list when it is removed (ADR 061, 086). */}
      {brainSettings && active && (
        <BrainSettings
          key={active.scopeId}
          initialPart={brainSettings === true ? undefined : brainSettings}
          space={active}
          spaces={workspaceSpaces}
          onClose={() => setBrainSettings(false)}
          beforeRename={saveFirst}
          onError={report}
          running={brainHeld}
          onRemoved={(trashed) => {
            setBrainSettings(false);
            void vaultRemoved(
              active.scopeId,
              trashed
                ? t(
                    `${kindWord(active)} を一覧から外し、フォルダをゴミ箱に移しました。`,
                    `Took the ${kindWord(active)} off the list and moved its folder to the trash.`,
                  )
                : t(
                    `${kindWord(active)} を一覧から外しました。`,
                    `Took the ${kindWord(active)} off the list.`,
                  ),
            ).catch(report);
          }}
          onSaved={(next, renamed) => {
            setSpaces((all) => all.map((item) => (item.scopeId === next.scopeId ? next : item)));
            // A change saved as the sheet closes does not bring its vault back on show.
            setActive((now) => (now?.scopeId === next.scopeId ? next : now));
            // Its layers may have changed, and with them where each file shows (ADR 070).
            bump(next.scopeId);
            const notices = renamed.flatMap((item) => [
              ...(item.notice ? [item.notice] : []),
              ...(item.skipped.length
                ? [
                    t(
                      `${item.skipped.length} 件のファイルのリンクを更新できませんでした。`,
                      `Links in ${item.skipped.length} files could not be updated.`,
                    ),
                  ]
                : []),
            ]);
            if (notices.length) setError(notices.join(' '));
            // The note on show and the stage's tabs follow their folder to the new name.
            for (const item of renamed)
              followStage(
                next.scopeId,
                (path) =>
                  movedPath(
                    {
                      from: item.previous,
                      to: layerFolder(next, item.layer),
                      entries: item.entries,
                    },
                    path,
                  ) ?? path,
              );
            const open = current.current.doc;
            for (const item of renamed) {
              const moved =
                open?.scopeId === next.scopeId
                  ? movedPath(
                      {
                        from: item.previous,
                        to: layerFolder(next, item.layer),
                        entries: item.entries,
                      },
                      open.path,
                    )
                  : undefined;
              if (moved)
                void host
                  .read(next.scopeId, moved)
                  .then((doc) => show(doc))
                  .catch(report);
            }
            if (renamed.length) bump(next.scopeId);
          }}
        />
      )}
      {noteAction && doc && (
        <NoteActionDialog
          key={`${doc.scopeId}:${doc.path}:${noteAction}`}
          doc={doc}
          action={noteAction}
          onClose={() => setNoteAction(undefined)}
          onBusyChange={(busy) => {
            reconciliation.current++;
            organizing.current = busy;
            if (!busy) void reconcile();
          }}
          beforeChange={async () => {
            if (running || sending || queuedHere || gitBusy || connecting)
              throw Error(
                t('作業中はノートを整理できません。', "Can't organize notes while busy."),
              );
            if (!(await save())) return null;
            return current.current.doc ?? null;
          }}
          onChanged={(next, notice) => {
            const previous = doc;
            const stage = followStage(previous.scopeId, (path) =>
              path !== previous.path
                ? path
                : next && next.scopeId === previous.scopeId
                  ? next.path
                  : undefined,
            );
            if (next) {
              load(next);
              updateSources((all) =>
                all.map((ref) =>
                  ref.scopeId === previous.scopeId && ref.path === previous.path
                    ? { scopeId: next.scopeId, path: next.path }
                    : ref,
                ),
              );
            } else {
              unload();
              updateSources((all) =>
                all.filter((ref) => ref.scopeId !== previous.scopeId || ref.path !== previous.path),
              );
              const space = spaces.find((item) => item.scopeId === previous.scopeId);
              if (space) void reopenStage(space, stage);
            }
            bump(previous.scopeId);
            if (next && next.scopeId !== previous.scopeId) bump(next.scopeId);
            setStatus(
              notice ??
                (next
                  ? t('ノートの場所を変更しました。', 'The note has moved.')
                  : t('削除しました。', 'Deleted.')),
            );
          }}
        />
      )}
      {schemaOpen && (
        <SchemaDialog
          you={you}
          initialOwner={schemaOpen.owner}
          spaces={vaultAgent ? workspaceSpaces : []}
          // It shows the shared Schema, the irori agent's and every vault's: a change in any of them.
          revision={anyRevision(revisions) + youRevision}
          // A Schema is edited as a note is, during runs too (ADR 020 D5), on SSH hosts too
          // (ADR 086).
          locked={(scopeId) =>
            connecting || (scopeId !== you?.id && scopeId !== sharedSchemaId && gitBusy)
          }
          onOpenFile={(scopeId, file) => {
            // The file shows on the stage, past the settings the dialog opened over.
            schemaOpen.leave();
            const target = spaces.find((item) => item.scopeId === scopeId);
            if (target) void open(target, fileEntry(file, 'schema'));
            else if (scopeId === you?.id) {
              setYouPointed({ path: file, n: (youPointed?.n ?? 0) + 1 });
              goToLevel('you');
            }
          }}
          onClose={() => setSchemaOpen(undefined)}
        />
      )}
      {searchOpen && (
        <SearchPanel
          spaces={spaces.filter((space) => workspace?.scopeIds.includes(space.scopeId))}
          initialScopeId={searchAll ? 'all' : active?.scopeId}
          // What waits for an answer is not in the file, which is what a search reads.
          beforeSearch={async () => (await save()) || !!current.current.external}
          onOpen={async (scopeId, hit, query, tab) => {
            const target = spaces.find(
              (space) => space.scopeId === scopeId && workspace?.scopeIds.includes(space.scopeId),
            );
            if (!target)
              throw Error(
                t(
                  'この vault はワークスペースにありません。',
                  "This vault isn't in the workspace.",
                ),
              );
            // A file found by its name (line 0) opens at its top.
            const navigation = hit.line
              ? { query, line: hit.line, preview: hit.preview }
              : undefined;
            // A search from irori mode reads the hit beside the dialogue (ADR 068).
            if (levelNow.current === 'overview' || levelNow.current === 'routines') {
              readInIrori(scopeId, hit.path, navigation && { line: hit.line, search: navigation });
              setSearchOpen(false);
              return;
            }
            const opened = open(
              target,
              fileEntry(hit.path, 'Knowledge_Base'),
              navigation,
              'launch',
              undefined,
              tab,
            );
            void focusNote(opened);
            if (!(await opened))
              throw Error(t('ファイルを開けませんでした。', 'Could not open the file.'));
            setSearchOpen(false);
          }}
          onClose={() => setSearchOpen(false)}
        />
      )}
      {add && (
        <RegisterSpace
          joins
          onCancel={() => setAdd(false)}
          onRegistered={(space) => {
            setAdd(false);
            void joinVault(space).catch(report);
          }}
        />
      )}
      {newNote && (
        <Dialog label={t('ノートを作成', 'Create note')} busy={creatingNote} onClose={closeNewNote}>
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault();
              if ((newNoteScope || cloudNoteTarget) && !creatingNote && !waitingForNotes) {
                void createNote(async () => {
                  if (!(await save())) throw Error(noteNotSaved());
                  const d = await (cloudNoteTarget
                    ? host.createCloudNote(
                        cloudNoteTarget.scopeId,
                        cloudNoteTarget.directory,
                        noteName,
                      )
                    : host.createNote(
                        newNoteScope!,
                        noteName,
                        noteDirectory ?? defaultNoteDirectory,
                        chosenNoteType || undefined,
                      ));
                  const target = workspaceSpaces.find((space) => space.scopeId === d.scopeId);
                  if (target) setActive(target);
                  show(d);
                  closeNewNote();
                  bump(d.scopeId);
                  void focusNote(undefined, true);
                });
              }
            }}
          >
            <h2>{t('ノートを作成', 'Create note')}</h2>
            {!cloudNoteTarget && newNoteScope === active?.scopeId && noteWarning && (
              <p role="alert">
                {noteWarning}{' '}
                {t('保存先を確認してください。', 'Check the destination before creating the note.')}
              </p>
            )}
            <input
              aria-label={t('ノート名', 'Note name')}
              value={noteName}
              disabled={creatingNote}
              onChange={(e) => {
                setNoteName(e.target.value);
                setNoteCreationError('');
              }}
              placeholder={t('ノート名', 'Note name')}
              required
            />
            {cloudNoteTarget ? (
              <p className="mount-preview">
                {t('保存先', 'Destination')}: {cloudNoteTarget.directory}/
              </p>
            ) : (
              <label>
                {t('保存先フォルダー', 'Destination folder')}
                <input
                  aria-label={t('保存先フォルダー', 'Destination folder')}
                  value={waitingForNotes ? '' : (noteDirectory ?? defaultNoteDirectory)}
                  onChange={(event) => {
                    setNoteDirectory(event.target.value);
                    setNoteCreationError('');
                  }}
                  maxLength={4096}
                  disabled={creatingNote || waitingForNotes}
                  placeholder={
                    waitingForNotes
                      ? t('読み込み中…', 'Loading…')
                      : t('vault のルート', 'Vault root')
                  }
                />
              </label>
            )}
            {!cloudNoteTarget && noteTypes.length > 0 && (
              <label>
                {t('種類', 'Type')}
                <select
                  aria-label={t('種類', 'Type')}
                  value={chosenNoteType}
                  onChange={(event) => setNoteType(event.target.value)}
                >
                  {noteTypes.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                  <option value="">{t('種類なし', 'No type')}</option>
                </select>
              </label>
            )}
            {noteCreationError && (
              <p className="entry-error" role="alert">
                {noteCreationError}
              </p>
            )}
            <div className="actions">
              <Button
                variant="ghost"
                size="md"
                label={t('キャンセル', 'Cancel')}
                disabled={creatingNote}
                onClick={closeNewNote}
              />
              <Button
                type="submit"
                variant="primary"
                size="md"
                label={t('作成', 'Create')}
                disabled={creatingNote || waitingForNotes}
              />
            </div>
          </form>
        </Dialog>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const target = picking.current;
          const chosen = [...(event.target.files ?? [])];
          event.target.value = '';
          if (target && chosen.length)
            act.bringIn(target.space, target.directory, readDropped(chosen));
        }}
      />
      {newEntry && (
        <NewEntryDialog
          key={`${newEntry.scopeId}:${newEntry.directory}:${newEntry.kind}`}
          scopeId={newEntry.scopeId}
          directory={newEntry.directory}
          kind={newEntry.kind}
          onDone={(entry) => {
            bump(newEntry.scopeId);
            setStatus(t(`${entry.name} を作成`, `Created ${entry.name}`));
            // Open the empty text file in its own vault, including a lane beside
            // this one. A zero-byte image or document cannot be previewed yet.
            if (!entry.directory && opensInIrori(entry.path) && !viewerKind(entry.path)) {
              const target = workspaceSpaces.find((space) => space.scopeId === newEntry.scopeId);
              if (target) void open(target, entry);
            }
          }}
          onClose={() => setNewEntry(undefined)}
        />
      )}
      {entryAction && (
        <EntryDialog
          key={`${entryAction.space.scopeId}:${entryAction.entry.path}:${entryAction.action}`}
          space={entryAction.space}
          entry={entryAction.entry}
          action={entryAction.action}
          beforeChange={async () => {
            if (running || sending || queuedHere || gitBusy || connecting)
              throw Error(
                t('作業中は資料を整理できません。', "Can't organize materials while busy."),
              );
            return save();
          }}
          onBusyChange={(busy) => {
            reconciliation.current++;
            organizing.current = busy;
            if (!busy) void reconcile();
          }}
          onDone={entryChanged}
          onClose={() => setEntryAction(undefined)}
        />
      )}
      {trashOpen && active && (
        <TrashNotes
          scopeId={active.scopeId}
          onClose={() => setTrashOpen(false)}
          onRestored={(next, notice) => {
            setTrashOpen(false);
            show(next);
            setStatus(notice ?? t('復元しました。', 'Restored.'));
            bump(next.scopeId);
          }}
        />
      )}
    </div>
  );
}
// A render failure used to leave an empty window. The boundary keeps the failure
// visible and recoverable without restarting the application.
function AppCrash({ error, resetErrorBoundary }: FallbackProps) {
  return (
    <div className="app-crash" role="alert">
      <h1>{t('画面の描画でエラーが発生しました', 'The screen failed to render')}</h1>
      <pre>{String(error)}</pre>
      <Button variant="primary" label={t('再表示', 'Show again')} onClick={resetErrorBoundary} />
    </div>
  );
}
// The device record carries the appearance and pane sizes, so it is read before
// the first render rather than applied over one.
watchSystemTheme();
watchDeviceSettings();
void loadDeviceSettings().finally(() => {
  applyTheme();
  applyMarkdownFont();
  applyPageMargins();
  applyText();
  applyLanguage();
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary FallbackComponent={AppCrash}>
      <App />
      <SshQuestions />
      <WebPagesLayer />
    </ErrorBoundary>,
  );
});
