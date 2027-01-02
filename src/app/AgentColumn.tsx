import { Kbd } from '@astryxdesign/core/Kbd';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import {
  DropdownMenu,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu';
import {
  agentIds,
  agentNames,
  type AgentAccess,
  type AgentEvent,
  type AgentId,
  type AgentInfo,
  type Document,
  type Space,
} from '../domain/types';
import type { SourceRef } from '../domain/knowledge';
import type { YourAi } from '../domain/you';
import {
  changeReading,
  queueGoesOn,
  readingOf,
  unread,
  type ReadingChange,
} from '../domain/conversation-reading';
import {
  appendConversationEvents,
  hasUnseen,
  isDamaged,
  mergeHeldEvents,
  notWhileQueued,
  promptLimit,
  steeringAgents,
  trimConversation,
  withRequests,
  type QueuedMessage,
  type SubSession,
} from '../domain/conversation';
import { agentAccessLabel, agentAccessOptions, conversationAccess } from '../domain/agent-access';
import { ownAccount, takesAccounts } from '../domain/providers';
import {
  accountStarted,
  chooseAccount,
  settleAccountChoice,
  startWithAccount,
  useAccountChoice,
  useCliAccounts,
} from './cli-accounts';
import { conversationRun } from '../domain/agent-effort';
import { retirementNotice, type SkillProblem, type SkillSummary } from '../domain/skills';
import { htmlPreviewPattern } from '../domain/viewers';
import { t } from '../domain/i18n';
import { kindName } from '../domain/layers';
import { baseName } from '../domain/paths';
import { useDraft } from './useDraft';
import { messageEdit, setMessageEdit, useMessageEdit } from './useMessageEdit';
import { usePromptPaste } from './usePromptPaste';
import { composerDraft, iroriDraft } from '../domain/drafts';
import { noteNotSaved } from '../domain/note-operations';
import { useLanguage } from './useLanguage';
import { useResource } from './useResource';
import { useWindowItems } from './useWindowItems';
import { WorkDetails, type WorkShown } from './WorkDetails';
import { AgentLog } from './AgentLog';
import { ReferencePicker } from './ReferencePicker';
import { PathBase, PathOpenerContext, type PathOpener } from './path-links';
import { IroriAgentFolderSection } from './IroriAgentFolder';
import { BrainTile } from './BrainTile';
import { ConversationHistory } from './ConversationHistory';
import { Icon } from './Icon';
import { Button, IconButton } from './controls';
import { RunSettings } from './RunSettings';
import { SkillPicker } from './SkillPicker';
import { errorText } from './ErrorMessage';
import { hostEvents } from './host-events';
import { RemoteAgentNote, useHostOf } from './RemoteHosts';
import { sendOnEnter } from './display';
import { runStateWords, type RunState } from '../domain/run-state';
import { useCommandMenu } from './CommandMenu';
import { MessageQueue } from './MessageQueue';
import { useTabInView } from './tab-strip';
import { useConversationStates, useQueueHeld, type BoardStore } from './useSessionBoard';
import {
  AttachButton,
  ComposerAttachments,
  DictateButton,
  attachedOnly,
  restoreAttachments,
  useAttachments,
} from './Attachments';

const host = window.irori;
/** A vault on an SSH host: none of this device's accounts are its CLI's. */
const noAccounts: ReturnType<typeof useCliAccounts> = [];
/** The keys that scroll what was last clicked, when nothing has the focus. */
const scrollKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
/**
 * The irori agent's conversation begun in each workspace to take a handed request (irori
 * agent に頼む). Until its first instruction it has a box of its own, so nothing half written
 * goes with it. The box is the workspace's, not the conversation's: what was added to the
 * request is there when it is asked again, also after a restart.
 */
const requests = new Map<string, string>();

/** Whose conversations a dock column shows: the vault on show's agent, or the irori agent. */
export type ColumnOwner = 'vault' | 'irori';
/**
 * One column of the agent dock (ADR 021). The first, `main`, stays while the dock
 * is open: when it closes, the column beside it takes its place.
 */
export interface DockColumn {
  id: string;
  owner: ColumnOwner;
}
/** A conversation open in a column's tabs, with its CLI. */
export type Tab = { id: string; agent: AgentId };

/** Words added to a composer, acknowledged after its draft has been saved. */
export interface ComposerSeed {
  text: string;
  /** Files to attach with them, as if the person had picked them. */
  files?: File[];
  /** In a new conversation, begun as the 新しい会話 button begins one. */
  fresh?: boolean;
  placed: (saved: boolean) => void;
}

/** What every column of the dock reads from the window around it. */
export interface DockShared {
  infos: AgentInfo[];
  spaces: Space[];
  /** The note open on the stage, which goes with a vault agent's instruction. */
  doc?: Document;
  /** Read the current editor buffer without saving it, when reference preview opens. */
  referenceDocument?: () => Document | undefined;
  docLayer?: string;
  /** Lines the person wrote in the open note. */
  personLineCount: number;
  gitBusy: boolean;
  connecting: boolean;
  /** The open note changed on disk and waits for the person to settle it. */
  external: boolean;
  runningConversations: Set<string>;
  conversationWaiting: (id: string) => boolean;
  /** The session board, whose cards say which conversations failed (ADR 069 D3). */
  board: BoardStore;
  /** Conversations whose next queued instruction is on its way, shared by every column. */
  draining: RefObject<Set<string>>;
  /** Saves the note on show, or says that it could not. */
  saveOpen: () => Promise<boolean>;
  launch: (
    scopeId: string,
    conversationId: string | undefined,
    send: () => Promise<string | null>,
  ) => Promise<string | null>;
  addRun: (runId: string, scopeId: string, conversationId?: string) => void;
  resetRequests: (scopeId: string, runId: string, requests?: AgentEvent[]) => void;
  /** Marks a conversation as on show, so the window leaves its queue to the column. */
  display: (conversationId: string) => () => void;
  report: (error: unknown) => void;
  /** Read the conversation again: back from irori mode, which may have changed it. */
  reload: number;
  /** A queue changed outside the column. */
  queueSignal: { n: number; scopeId?: string };
  /**
   * Refuses, before a held queue goes on, an instruction in it that the person was not shown
   * (`refuseUnseen`); every place that shows the queue then reads it again.
   */
  onlyShown: (scopeId: string, tab: Tab, shown: readonly QueuedMessage[]) => Promise<void>;
  /** Runs, queue changes and history edits refresh the list for all columns of this owner. */
  tabRevisions: Record<string, number>;
  /** Unsent conversations only. An empty string is an explicit choice of Workspace. */
  centerChoice: Record<string, string>;
  setCenterChoice: Dispatch<SetStateAction<Record<string, string>>>;
  refreshConversations: (scopeId: string) => void;
  /** The brain's islands are off show (irori mode, the routines or the irori agent's Schema is). */
  hidden: boolean;
  /** Where a path in a reply opens: a file of a vault in the workspace, on the stage. */
  paths: PathOpener;
}

/**
 * One column of the agent dock: a conversation of the vault on show or of the
 * irori agent, with its tabs, history, log and composer. Columns run side by
 * side as Claudian's panes do (ADR 020, ADR 021).
 */
export function AgentColumn({
  column,
  number,
  shared,
  space,
  you,
  brains,
  defaultCenterId,
  workspaceId,
  target,
  tabs,
  agent,
  modelChoice,
  effortChoice,
  startWith,
  accessChoice,
  preferredAccess,
  skills,
  skillsRetired,
  skillProblems,
  instructionFile,
  sources,
  ownerChoice,
  vaultAgentName,
  closesDock = false,
  canSplit = true,
  seed,
  onShowSchema,
  onModel,
  onEffort,
  onUnbegun,
  onAccess,
  onAgent,
  onPick,
  onShow,
  onCloseTab,
  onNew,
  onJoin,
  onDeleted,
  onSources,
  onOwner,
  onSplit,
  onClose,
  onStatus,
  onCreateYou,
  onYouFolderChanged,
}: {
  column: DockColumn;
  /** 1 for the first column; later columns keep their own composer drafts. */
  number: number;
  shared: DockShared;
  /** A vault column's vault: the one on show. */
  space?: Space;
  /** An irori column's agent, once its record is read. */
  you?: YourAi;
  /** The vaults an irori column hands to its agent: the workspace's. */
  brains: string[];
  /** An irori agent in a vault's dock starts new work there. */
  defaultCenterId?: string;
  /** The workspace open: an irori column's conversations are those kept for it. */
  workspaceId?: string;
  /** The conversation on show, once picked. */
  target?: Tab;
  tabs: Tab[];
  agent: AgentId;
  /**
   * The model the person chose for the conversation on show, '' for the CLI's
   * default; absent when they chose none for it.
   */
  modelChoice?: string;
  /** And how much the CLI thinks in it, '' for its own default. */
  effortChoice?: string;
  /** The model and level a new conversation starts with, fixed or last chosen for this CLI. */
  startWith: { model?: string; effort?: string };
  /** The access the person chose for the conversation on show, if they did. */
  accessChoice?: AgentAccess;
  /** The access a new conversation starts in, from the settings. */
  preferredAccess: AgentAccess;
  skills: SkillSummary[];
  skillsRetired: Parameters<typeof retirementNotice>[0][];
  skillProblems: SkillProblem[];
  instructionFile?: string;
  /** Files sent as references with the next instruction (a vault column's). */
  sources: SourceRef[];
  /** The vault agent is on, so the column may show either agent. */
  ownerChoice: boolean;
  /** What the agent of the vault on show is called by its kind, such as `container agent`. */
  vaultAgentName: string;
  /** Closing the column hides a vault's agents: it is the only one. */
  closesDock?: boolean;
  /** Another column fits beside this one. */
  canSplit?: boolean;
  /** Words to place once, even if the person later reopens the column. */
  seed?: ComposerSeed;
  /** Opens the irori agent's screen from its mark. */
  onShowSchema?: () => void;
  onModel: (model: string, effort: string) => void;
  onEffort: (effort: string, model?: string) => void;
  /** A conversation not begun is on show: it keeps the model and level it starts with. */
  onUnbegun: (id: string) => void;
  onAccess: (access: AgentAccess) => void;
  /** Another CLI is another conversation; `replace` lets an empty one on show give way. */
  onAgent: (agent: AgentId, replace: boolean) => Promise<void>;
  /** No conversation is on show yet: the host's pick (or a new one) becomes it. */
  onPick: (tab: Tab) => void;
  onShow: (tab: Tab, replace: boolean) => void;
  onCloseTab: (id: string) => void;
  onNew: (replace: boolean) => Promise<string | undefined>;
  /** Starts one more session of the task of the conversation on show (ADR 112). */
  onJoin: (task: string) => Promise<string | undefined>;
  onDeleted: (id: string) => void;
  onSources: (update: (all: SourceRef[]) => SourceRef[]) => void;
  onOwner: (owner: ColumnOwner) => void;
  /** Adds a column beside this one; irori mode's dialogue stands alone and is not closed. */
  onSplit?: () => void;
  onClose?: () => void;
  /** What the window needs to know: a send under way, and the queue's length. */
  onStatus: (status: { sending: boolean; queued: number }) => void;
  onCreateYou: () => Promise<void>;
  /** The workspace chose another folder for the irori agent, or the default again. */
  onYouFolderChanged: () => void;
}) {
  // The column sits behind a memo boundary, so it follows the language itself.
  useLanguage();
  // The controls the settings put on the window (ADR 059); the rest stay off it.
  const shown = useWindowItems();
  const irori = column.owner === 'irori';
  const scopeId = irori ? you?.id : space?.scopeId;
  // A vault on an SSH host has its agent there: its runs and conversations are its host's (ADR 061).
  const remote = !irori && !!space?.host;
  const ready = irori ? you?.state === 'ready' : !!space;
  const {
    infos,
    spaces,
    doc,
    docLayer,
    gitBusy,
    connecting,
    runningConversations,
    draining,
    report,
  } = shared;
  // The words not sent yet are kept on the device.
  const forRequest = irori && !!target && requests.get(workspaceId ?? '') === target.id;
  const [, setRequested] = useState('');
  function takeRequest(id: string) {
    requests.set(workspaceId ?? '', id);
    setRequested(id);
  }
  const draftKey = irori
    ? you && workspaceId
      ? iroriDraft(you.id, workspaceId, forRequest ? 'request' : number > 1 ? column.id : undefined)
      : null
    : space
      ? composerDraft(space.scopeId, agent, number)
      : null;
  const composer = useDraft(draftKey, space?.root);
  // An edit of a sent message stands in the box of its own conversation, before that draft.
  const editing = useMessageEdit(target?.id);
  const prompt = editing?.text ?? composer.text;
  const paste = usePromptPaste(prompt, `${scopeId}:${agent}:${number}`);
  const [keptDraft, setKeptDraft] = useState<{ from: AgentId; to: AgentId }>();
  useEffect(() => setKeptDraft(undefined), [scopeId, number]);
  function setPrompt(value: string) {
    setKeptDraft(undefined);
    const edit = messageEdit(target?.id);
    if (edit) setMessageEdit(target!.id, { ...edit, text: value });
    else composer.setText(value);
  }
  const [sending, setSending] = useState(false);
  const [pendingAgent, setPendingAgent] = useState<AgentId>();
  const changingAgent = pendingAgent !== undefined;
  // Why setting up the irori agent failed, beside its button: irori mode shows no page banner.
  const [setupError, setSetupError] = useState('');
  useEffect(() => setSetupError(''), [you?.root]);
  const submitting = useRef(false);
  // What was read of the conversation on show. Everything here that shows it or acts on it goes
  // through these two, which name the conversation.
  const of = [scopeId, ready, target?.id, workspaceId].join('\n');
  const [latest, setReading] = useState(unread);
  const reading = readingOf(latest, of);
  // The conversation's sub-sessions at work, as the host last told them (ADR 114).
  const [subSessions, setSubSessions] = useState<{ of: string; list: SubSession[] }>();
  // The conversation a hook runs on in the background of, with or without a run (ADR 058).
  const [hooksOf, setHooksOf] = useState<string>();
  const change = (of: string, update: ReadingChange) =>
    setReading((all) => changeReading(all, of, update));
  const { events, queued, omitted, access: savedAccess, run: savedRun } = reading;
  // The account is the conversation's own too (ADR 115): the one chosen here, else the
  // one its last run took on this device, which the host keeps for a send that names none.
  // A vault on an SSH host runs its host's CLI, which has its own account alone: this
  // device's accounts are not offered there, and none is sent.
  const deviceAccounts = useCliAccounts(agent);
  const accounts = remote ? noAccounts : deviceAccounts;
  const accountKey = target?.id ?? of;
  const chosenAccount = useAccountChoice(accountKey);
  const accountChoice = remote ? undefined : chosenAccount;
  const account = remote
    ? ''
    : accountChoice === undefined
      ? (reading.account ?? '')
      : accountChoice === ownAccount
        ? ''
        : accountChoice;
  // Every send keeps the conversation's own access, unless the person changes it;
  // the irori agent's is always full access (ADR 050 decision 2, amended).
  const access = conversationAccess(agent, accessChoice, savedAccess, preferredAccess, irori);
  const last = (value?: string | null) =>
    savedRun === undefined ? undefined : { begun: !!savedRun, value };
  // Its model and level are its own, as its access is: what the person chose for
  // it, else what its last run used (ADR 059 D2).
  const model = conversationRun(modelChoice, last(savedRun?.model), startWith.model) || undefined;
  const effort =
    conversationRun(effortChoice, last(savedRun?.effort), startWith.effort) || undefined;
  const [historyOpen, setHistoryOpen] = useState(false);
  // The details of a run's work, in the log's place (ADR 117), while its conversation is on show.
  const [workOf, setWork] = useState<WorkShown & { of: string }>();
  const work = workOf?.of === of && !historyOpen ? workOf : undefined;
  const [referencePicker, setReferencePicker] = useState<{ doc?: Document }>();
  const [retry, setRetry] = useState(0);
  // A conversation that could not be read while its vault's host was away is read
  // again once the host connects, as if 再試行 had been pressed. Only that moment
  // retries: a failure while connected waits for the person.
  const remoteHost = useHostOf(remote ? space : undefined);
  const hostConnected = !remote || remoteHost?.state === 'connected';
  const hostWasConnected = useRef(hostConnected);
  useEffect(() => {
    const cameBack = hostConnected && !hostWasConnected.current;
    hostWasConnected.current = hostConnected;
    if (cameBack && reading.error) setRetry((value) => value + 1);
  }, [hostConnected, reading.error]);
  // The events that arrived since the log last took them in, a batch per frame.
  const pending = useRef<AgentEvent[]>([]);
  const flushPending = useRef<() => void>(() => {});
  const hiddenNow = useRef(shared.hidden);
  hiddenNow.current = shared.hidden;
  const [skill, setSkill] = useState('');
  const [personLines, setPersonLines] = useState(false);
  // The open note the person took out of this column's context, as `scopeId:path`.
  const [noteOmitted, setNoteOmitted] = useState('');
  const runningNow = useRef(runningConversations);
  runningNow.current = runningConversations;
  const shownRunning = !!target && runningConversations.has(target.id);
  const shownWaiting = !!target && shared.conversationWaiting(target.id);
  // A failed run stays failed until the conversation runs again or its card is closed.
  const boardStates = useConversationStates(shared.board);
  const queueHeld = useQueueHeld(shared.board);
  /** A conversation's state, as its tab and its row in the history show it. */
  const stateOf = (id: string): RunState | undefined =>
    shared.conversationWaiting(id)
      ? 'waiting'
      : runningConversations.has(id)
        ? 'running'
        : boardStates[id] === 'failed' || boardStates[id] === 'paused'
          ? boardStates[id]
          : undefined;
  // Behind a run the queue goes on by itself, however the last one ended.
  const held = reading.held && !reading.resumed && !shownRunning;
  const shownState = shownWaiting
    ? 'waiting'
    : shownRunning
      ? 'running'
      : target && boardStates[target.id] === 'failed'
        ? 'failed'
        : queued.length
          ? held
            ? 'paused'
            : 'queued'
          : undefined;
  // Nothing has been said in the conversation on show: a new one can take its place.
  const shownBlank = reading.ready && !events.length && !queued.length && !shownRunning;
  // The tabs and open history use the same list. Recheck on opening history too.
  const [listRevision, setListRevision] = useState(0);
  const rows = useResource(
    () => host.agentConversations(scopeId!, workspaceId),
    [scopeId, workspaceId],
    {
      enabled: !!scopeId && ready,
      refresh: (scopeId ? (shared.tabRevisions[scopeId] ?? 0) : 0) + listRevision,
    },
  );
  const titleOf = (id: string) => {
    const row = rows.data?.find((item) => item.id === id);
    return row && !isDamaged(row) ? row.title : t('新しい会話', 'New conversation');
  };
  const shownTitle = titleOf(target?.id ?? '');
  const strip = useTabInView(ready, target?.id, tabs.map((tab) => titleOf(tab.id)).join('\n'));
  const agentInfo = infos.find((info) => info.id === agent);
  // The CLI that runs: this device's, or for a vault on an SSH host the one there, which its run reports on.
  const cliReady = remote || agentInfo?.available === true;
  const noteKey = doc ? `${doc.scopeId}:${doc.path}` : '';
  // The open note of this vault goes with each instruction unless the person removed it.
  const noteInContext =
    !irori && !!doc && doc.scopeId === space?.scopeId && noteOmitted !== noteKey;
  const personLinesOffered = shared.personLineCount > 0 && noteInContext;
  const conversation = useRef<HTMLDivElement>(null);
  const followConversation = useRef(true);
  const textarea = useRef<HTMLTextAreaElement>(null);
  // Its files stay with its words while the window is open (#944), and an edit's with the edit.
  const filesOfEdit = `edit-${target?.id}`;
  const attachments = useAttachments(
    report,
    editing ? filesOfEdit : draftKey ? JSON.stringify(draftKey) : undefined,
  );
  const commandMenu = useCommandMenu({
    scopeId,
    agentFolder: irori ? you?.root : undefined,
    agent,
    account: accounts.some((entry) => entry.id === account) ? account : '',
    prompt,
    setPrompt,
    field: textarea,
  });
  // The list refreshes on the first run, even when the column showing it never changed tabs.
  const row = irori && target ? rows.data?.find((item) => item.id === target.id) : undefined;
  // A run started elsewhere, as in another window, may have changed the conversation's
  // account: the list of conversations says so before this column reads it again.
  const listed = target ? rows.data?.find((item) => item.id === target.id) : undefined;
  const listedAccount = listed && !isDamaged(listed) ? (listed.account ?? '') : undefined;
  useEffect(() => {
    if (listedAccount === undefined || !target || latest.of !== of || !reading.ready) return;
    change(of, { account: listedAccount || undefined });
    // Only a conversation that is made is listed.
    accountStarted(target.id);
    settleAccountChoice(target.id, listedAccount || undefined, queued.length > 0);
  }, [listedAccount]);
  const started = row && !isDamaged(row) ? row : savedRun?.id === target?.id ? savedRun : undefined;
  // Whoever's conversation it is, one that was made can have another beside it in its Sandbox.
  const made = listed && !isDamaged(listed) ? listed : started;
  // Any vault handed over in this workspace can be the center, including one on SSH. A
  // conversation begun on the home with some of them chosen has those alone (ADR 113).
  const only = started?.chosen?.join();
  const handedSpaces = useMemo(
    () =>
      irori
        ? spaces.filter(
            ({ scopeId: id }) => brains.includes(id) && (!only || only.split(',').includes(id)),
          )
        : undefined,
    [irori, spaces, brains, only],
  );
  const centerId = started
    ? started.centerId
    : target && irori
      ? (shared.centerChoice[target.id] ?? defaultCenterId) || undefined
      : undefined;
  const center = handedSpaces?.find((item) => item.scopeId === centerId);
  const unavailable = !!centerId && !center;
  const centerLocked = !!started || !shownBlank;
  function chooseCenter(value: string) {
    if (target) shared.setCenterChoice((all) => ({ ...all, [target.id]: value }));
  }
  // Something to send: words, or files alone.
  const sendable =
    !unavailable && (!!prompt.trim() || (attachments.refs.length > 0 && !attachments.pending));

  useEffect(() => {
    onStatus({ sending, queued: queued.length });
  }, [sending, queued.length]);
  useEffect(() => () => onStatus({ sending: false, queued: 0 }), []);
  // A skill choice belongs to one vault, even when another declares the same name.
  useEffect(() => setSkill(''), [scopeId]);
  useEffect(() => {
    if (skill && !skills.some((item) => item.name === skill)) setSkill('');
  }, [skill, skills]);
  useEffect(() => {
    if (followConversation.current && conversation.current)
      conversation.current.scrollTop = conversation.current.scrollHeight;
  }, [events]);
  // Followed, the end stays in view while the newest items grow after their text has come (a
  // figure is read, a formula or a diagram drawn), and also when the conversation itself grows
  // shorter: an instruction waits to be sent below it, or the window is resized.
  useEffect(() => {
    const log = conversation.current;
    if (!log) return;
    const grown = new ResizeObserver(() => {
      if (followConversation.current) log.scrollTop = log.scrollHeight;
    });
    const watch = () => {
      grown.disconnect();
      grown.observe(log);
      // Only the newest items grow; the ones above them are done.
      for (const item of [...log.children].slice(-4)) grown.observe(item);
    };
    watch();
    const added = new MutationObserver(watch);
    added.observe(log, { childList: true });
    return () => {
      added.disconnect();
      grown.disconnect();
    };
  }, []);
  // When the person last scrolled the log themselves (a wheel, a touch, a key, the focus moved
  // in it) or holds it (the scrollbar, a selection): only that takes it off its end. A log
  // hidden, read again or resized moves as well.
  const scrolledAt = useRef(-Infinity);
  useEffect(() => {
    const log = conversation.current;
    if (!log) return;
    const now = () => {
      scrolledAt.current = performance.now();
    };
    const hold = () => {
      scrolledAt.current = Infinity;
    };
    const release = () => {
      if (scrolledAt.current === Infinity) scrolledAt.current = -Infinity;
    };
    // Keys scroll it from within, or from the page once it was clicked.
    const key = (event: KeyboardEvent) => {
      if (
        log.contains(event.target as Node) ||
        (event.target === document.body && scrollKeys.has(event.key))
      )
        now();
    };
    // A fold the person opens stays where it was pressed: the end is not followed to.
    const fold = (event: Event) => {
      if ((event.target as Element).closest('summary')) followConversation.current = false;
    };
    log.addEventListener('click', fold);
    const moved = ['wheel', 'touchmove', 'focusin'] as const;
    for (const type of moved) log.addEventListener(type, now, { passive: true });
    log.addEventListener('pointerdown', hold);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    document.addEventListener('keydown', key);
    return () => {
      log.removeEventListener('click', fold);
      for (const type of moved) log.removeEventListener(type, now);
      log.removeEventListener('pointerdown', hold);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      document.removeEventListener('keydown', key);
    };
  }, []);
  useEffect(() => {
    if (target) return shared.display(target.id);
  }, [target?.id]);
  // Wait for the saved draft before appending. A slow load must not replace
  // existing words, and a re-render must not append the same request twice.
  const placingSeed = useRef<ComposerSeed>(undefined);
  const openingSeed = useRef<ComposerSeed>(undefined);
  useEffect(() => {
    if (forRequest && reading.ready && events.length) {
      requests.delete(workspaceId ?? '');
      setRequested('');
    }
  }, [target?.id, reading.ready, events.length]);
  useEffect(() => {
    if (!seed || placingSeed.current === seed) return;
    if (composer.error) {
      placingSeed.current = seed;
      seed.placed(false);
      return;
    }
    if (!composer.ready || sending || changingAgent || (seed.fresh && !reading.ready)) return;
    // A handed request takes a conversation of its own, the one waiting if there is one.
    if (seed.fresh && !(forRequest && shownBlank)) {
      if (openingSeed.current === seed) return;
      openingSeed.current = seed;
      setHistoryOpen(false);
      const waiting = tabs.find((tab) => tab.id === requests.get(workspaceId ?? ''));
      if (waiting) onShow(waiting, false);
      else if (target && shownBlank && !prompt.trim()) takeRequest(target.id);
      else
        void onNew(false).then(
          (id) => id && takeRequest(id),
          (error) => {
            report(error);
            seed.placed(false);
          },
        );
      return;
    }
    placingSeed.current = seed;
    // An edit of an earlier message stays with the conversation it was in.
    const edit = seed.fresh ? undefined : messageEdit(target?.id);
    const text = edit?.text ?? composer.snapshot().text;
    if (seed.text) {
      // What the person wrote in a request stays when it is asked again, its first words too.
      if (seed.fresh) {
        if (!text.trim()) composer.setText(seed.text);
      } else setPrompt(text ? `${text}\n\n${seed.text}` : seed.text);
    }
    void Promise.all([composer.flush(), seed.files && attachments.add(seed.files)]).then(
      ([saved]) => {
        seed.placed(saved);
        if (saved)
          requestAnimationFrame(() => {
            const field = textarea.current;
            if (!field) return;
            field.focus();
            field.setSelectionRange(field.value.length, field.value.length);
          });
      },
    );
  }, [seed, composer.ready, composer.error, sending, changingAgent, reading.ready, forRequest]);
  // Back on show, the column takes in what arrived while the islands were hidden.
  useEffect(() => {
    if (!shared.hidden) flushPending.current();
  }, [shared.hidden]);

  // The conversation on show: read it, and follow its events.
  useEffect(() => {
    let current = true;
    // The snapshot is on its way: events are held until it lands.
    let awaited = true;
    // What the host told of the sub-sessions while it was read, which is newer than it.
    let told: SubSession[] | undefined;
    // So for whether a hook runs in the background.
    let hooks: boolean | undefined;
    let frame: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame = timer = undefined;
      if (!current || awaited || !pending.current.length) return;
      const batch = pending.current;
      pending.current = [];
      change(of, ({ events, omitted }) => {
        const {
          events: next,
          dropped,
          droppedSteps,
        } = trimConversation(appendConversationEvents(events, batch));
        return {
          events: next,
          omitted: {
            ...omitted,
            earlier: omitted.earlier + dropped,
            steps: omitted.steps + droppedSteps,
          },
        };
      });
    };
    // One state update per frame while the log is on show; nothing while the islands or
    // the window are hidden, where the batch waits to be taken in on return. A window
    // without frames (throttled in the background) still shows the batch within a moment.
    const schedule = () => {
      if (frame !== undefined || awaited || hiddenNow.current || document.hidden) return;
      frame = requestAnimationFrame(flush);
      timer = setTimeout(flush, 250);
    };
    const shown = () => {
      if (!document.hidden) flush();
    };
    pending.current = [];
    // Read again (back from irori mode or the routines, or retried), the conversation stays
    // on show as it is until the new reading replaces it. Another one opens at its end.
    if (latest.of === of) change(of, { error: '' });
    else {
      setReading({ ...unread, of });
      followConversation.current = true;
    }
    if (scopeId && ready)
      void (async () => {
        if (!target) {
          // The first column shows the host's pick; a later one starts a conversation of its own.
          const value =
            number === 1
              ? await host.agentConversation(scopeId, agent, undefined, workspaceId)
              : undefined;
          const id = value?.id ?? (await host.createConversation(scopeId, agent, workspaceId));
          if (current) onPick({ id, agent: value?.summary?.agent ?? agent });
          return;
        }
        const value = await host.agentConversation(scopeId, target.agent, target.id, workspaceId);
        if (!current) return;
        // Events held while the snapshot was read join it, less what it already holds:
        // the host reads the history and then its native record before replying, so
        // some of them are in the snapshot and some arrived after its history was read.
        const arrived = pending.current;
        pending.current = [];
        awaited = false;
        const {
          events: next,
          dropped,
          droppedSteps,
        } = trimConversation(mergeHeldEvents(withRequests(value), arrived));
        const ended = arrived.filter((event) => event.type === 'done').at(-1);
        if (value.summary) accountStarted(target.id);
        settleAccountChoice(target.id, value.account, value.queued.length > 0);
        change(of, {
          ready: true,
          events: next,
          omitted: {
            earlier: value.earlier + dropped,
            steps: (value.earlierSteps ?? 0) + droppedSteps,
            damaged: value.damaged,
          },
          queued: value.queued,
          access: value.access,
          account: value.account,
          run: value.summary ?? null,
          // Work queued behind the conversation's run goes on when it ends; a queue left
          // without one (after a failure or a restart) waits for the person to resume it.
          held: ended
            ? ended.outcome !== 'completed'
            : !value.activeRunId &&
              !runningNow.current.has(target.id) &&
              !shared.board.flowing().has(target.id),
        });
        setSubSessions({ of, list: told ?? value.subSessions ?? [] });
        setHooksOf((hooks ?? value.hooksRunning) ? of : undefined);
        // One not begun keeps what it starts with now, whatever is chosen elsewhere later.
        if (!value.summary) {
          onUnbegun(target.id);
          // Its account too, where its CLI takes several, until it is made. They are this
          // device's: a vault on an SSH host sends none.
          if (!remote && takesAccounts(target.agent)) startWithAccount(target.id, value.account);
        }
        // Only the conversation holding the run knows the requests it waits on.
        if (value.activeRunId) {
          shared.addRun(value.activeRunId, scopeId, target.id);
          shared.resetRequests(scopeId, value.activeRunId, value.requests);
        }
      })().catch((error) => {
        if (current) change(of, { ready: false, error: errorText(error) });
      });
    if (!target)
      return () => {
        current = false;
      };
    const id = target.id;
    flushPending.current = flush;
    document.addEventListener('visibilitychange', shown);
    const stop = hostEvents.onEvent((event) => {
      if (event.type === 'subSessions' && event.conversationId === id) {
        told = event.subSessions;
        if (!awaited) setSubSessions({ of, list: told });
        return;
      }
      if (event.type === 'hooks' && event.scopeId === scopeId && event.conversationId === id) {
        hooks = event.running;
        if (!awaited) setHooksOf(hooks ? of : undefined);
        return;
      }
      if (event.type !== 'agent' || event.event.conversationId !== id) return;
      const incoming = event.event;
      // Fragments join in the batch, which stays within the window however long it waits.
      pending.current = trimConversation(
        appendConversationEvents(pending.current, [incoming]),
      ).events;
      schedule();
      // A run that failed or was stopped pauses the queue at once, hidden or not; one that
      // completed lets it go on, wherever it was started from.
      if (incoming.type === 'done') change(of, { held: incoming.outcome !== 'completed' });
    });
    return () => {
      current = false;
      stop();
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', shown);
      flushPending.current = () => {};
    };
  }, [of, shared.reload, retry]);

  /** Reads the queue again after a queued instruction started, leaving the log as it is. */
  async function refreshQueue() {
    if (!scopeId || !target) return;
    const value = await host.agentConversation(scopeId, target.agent, target.id, workspaceId);
    // A queued instruction that named an account has made it the conversation's.
    change(of, { queued: value.queued, account: value.account });
    if (value.summary) accountStarted(target.id);
    settleAccountChoice(target.id, value.account, value.queued.length > 0);
    return value;
  }
  // This owner's queues changed outside the column.
  useEffect(() => {
    const signal = shared.queueSignal;
    if (!signal.n || signal.scopeId !== scopeId || !reading.ready) return;
    void refreshQueue().catch(report);
  }, [shared.queueSignal.n]);

  /** Leaves a conversation's queue waiting until the person lets it go on. */
  function hold(conversationId: string) {
    change(of, { held: true, resumed: false });
    shared.board.hold(conversationId);
  }
  /**
   * What the person does here lets the queue go on: one that holds an instruction the column
   * does not show stays held, now on show, and nothing runs.
   */
  async function onlyShown(tab: Tab) {
    try {
      await shared.onlyShown(scopeId!, tab, queued);
    } catch (error) {
      if (!shownRunning) hold(tab.id);
      throw error;
    }
  }
  function request(message: string) {
    const common = {
      scopeId: scopeId!,
      agent,
      conversationId: target?.id,
      access,
      model,
      effort,
      ...(accountChoice !== undefined && { account: accountChoice }),
      prompt: message,
      ...(attachments.refs.length && { attachments: attachments.refs }),
    };
    if (irori) return { ...common, brains, workspace: workspaceId, centerId };
    return {
      ...common,
      notePath: noteInContext ? doc!.path : undefined,
      sources,
      // A choice whose control is off the window is not sent: the person cannot see it.
      skill: (shown.skill && skill) || undefined,
      personLines: (shown.personLines && personLines && personLinesOffered) || undefined,
    };
  }
  // Enter and the button must agree, including while a CLI or connection is starting.
  const sendBlock = shared.external
    ? t(
        '送信する前にノートの外部変更を確認してください。',
        'Review the external changes to the note before sending.',
      )
    : connecting
      ? t(
          '接続が完了してから送信してください。',
          'Wait for the connection to finish before sending.',
        )
      : gitBusy
        ? t(
            'Git の操作が完了してから送信してください。',
            'Wait for the Git operation to finish before sending.',
          )
        : !cliReady && !agentInfo
          ? t('CLI を確認しています…', 'Checking the CLI…')
          : '';
  const canSend =
    !!scopeId &&
    ready &&
    !changingAgent &&
    reading.ready &&
    composer.ready &&
    !composer.error &&
    !sending &&
    !shared.external &&
    !connecting &&
    !gitBusy &&
    cliReady &&
    !attachments.pending &&
    sendable;
  async function start() {
    if (!scopeId || !canSend || submitting.current) return;
    submitting.current = true;
    setSending(true);
    const message = prompt.trim() ? prompt : attachedOnly();
    try {
      if (!(await composer.flush())) return;
      const draftRevision = composer.snapshot().record?.revision;
      if (!(await shared.saveOpen())) return;
      // Behind a run that goes on, the queue goes on by itself; otherwise this send lets it.
      const resumes = reading.held || !shownRunning;
      if (resumes && target) await onlyShown(target);
      // A handed task, edited, goes again with irori's words before it, as the CLI heard it first.
      const input = request(editing?.preamble ? editing.preamble + message : message);
      // Pin even the implicit default across views until the first summary arrives.
      if (irori && !started) chooseCenter(centerId ?? '');
      // An edited message goes on from before the one it replaces: that one and what
      // followed leave the view, kept in the history (ADR 017 D6).
      if (editing?.eventId && target) {
        await host.rewindConversation(scopeId, target.id, editing.eventId, workspaceId);
        setMessageEdit(target.id, { ...editing, eventId: undefined });
        // Read again: the host keeps on show what of it changed files (ADR 106).
        const left = await host.agentConversation(scopeId, target.agent, target.id, workspaceId);
        const { events, dropped, droppedSteps } = trimConversation(left.events);
        change(of, {
          events,
          omitted: {
            earlier: left.earlier + dropped,
            steps: (left.earlierSteps ?? 0) + droppedSteps,
            damaged: left.damaged,
          },
        });
      }
      // Behind this conversation's run or its queue; its other conversations run beside it
      // (ADR 020). A queue left by a stop or a failure goes on with this send (ADR 034).
      setWork(undefined);
      if (shownRunning || queued.length) {
        const waiting = await host.queueAgentMessage(input);
        // One added just before this one was holds them both: the queue shows them.
        const goesOn = resumes && !hasUnseen(waiting.slice(0, -1), queued);
        change(of, { queued: waiting, ...(goesOn && { resumed: true }) });
        shared.refreshConversations(scopeId);
      } else {
        change(of, { held: false });
        followConversation.current = true;
        await shared
          .launch(scopeId, target?.id, () => host.start(input))
          .catch((error) => {
            // Refused, as when another window queued one just before: what waits stays held.
            change(of, { held: true });
            throw error;
          });
        // The run took the account chosen here: it is the conversation's now.
        accountStarted(accountKey);
        if (accountChoice !== undefined) {
          const taken = accountChoice === ownAccount ? undefined : accountChoice;
          change(of, { account: taken });
          settleAccountChoice(accountKey, taken);
        }
      }
      if ('skill' in input && input.skill) setSkill('');
      attachments.clear();
      if (editing && target) setMessageEdit(target.id);
      else if (!(await composer.clear(draftRevision)))
        report(t('指示は送信済みです。', 'The instruction was sent.'));
    } catch (error) {
      report(error);
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }
  /** Puts one of the person's messages back in the composer, to edit and send again. */
  function editMessage(event: AgentEvent) {
    if (!target || shownRunning || queued.length || sending) return;
    compose(event, event.id);
  }
  /**
   * Puts words that may not have arrived back in the composer (ADR 056): they go as any
   * instruction does, behind a run or a queue too, and replace nothing.
   */
  function sendAgain(event: AgentEvent) {
    if (target && !sending) compose(event);
  }
  function compose(event: AgentEvent, eventId?: string) {
    setMessageEdit(target!.id, { text: event.text, eventId, preamble: event.preamble });
    restoreAttachments(filesOfEdit, event.attachments);
    requestAnimationFrame(() => {
      const field = textarea.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
  }
  function cancelEdit() {
    attachments.clear();
    setMessageEdit(target!.id);
  }
  /** Copies the conversation through the end of a run into a new one, opened beside it as a tab. */
  async function forkAt(event: AgentEvent) {
    if (!scopeId || !target) return;
    try {
      const id = await host.forkConversation(scopeId, target.id, event.id!, workspaceId);
      shared.refreshConversations(scopeId);
      onShow({ id, agent: target.agent }, false);
    } catch (error) {
      report(error);
    }
  }
  // The log keeps its nodes while the composer changes: its actions call the handlers
  // of the latest render, and change only with what they show.
  const handlers = useRef({ editMessage, sendAgain, forkAt });
  handlers.current = { editMessage, sendAgain, forkAt };
  // The conversation's sub-sessions the host last told of: at work, or with a report on its way.
  const handed = subSessions?.of === of ? subSessions.list : [];
  const subSessionsAtWork = handed.some(
    (sub) => sub.state === 'working' || sub.state === 'waiting',
  );
  const blocked = shownRunning
    ? t('実行中は編集できません', 'Not while a run is going')
    : queued.length
      ? notWhileQueued()
      : handed.length
        ? t('サブセッションの作業中は編集できません', 'Not while a sub-session is working')
        : undefined;
  const logActions = useMemo(
    () => ({
      edit: (event: AgentEvent) => handlers.current.editMessage(event),
      sendAgain: (event: AgentEvent) => handlers.current.sendAgain(event),
      fork: (event: AgentEvent) => void handlers.current.forkAt(event),
      blocked,
      // Its session goes on, and its agent is told that it was stopped.
      stopSubSession: (task: string) => void host.stopSubSession(task).catch(shared.report),
      openWork: (runId: string, agent?: string) => setWork({ of, runId, agent }),
    }),
    [blocked, shared.report, of],
  );
  /**
   * Sends one queued instruction now, ahead of the others (ADR 056): the run in
   * progress takes it mid-turn when its CLI can, or stops for it; without a run
   * it starts at once.
   */
  async function sendNow(item: QueuedMessage) {
    if (!scopeId || !target || submitting.current || draining.current.has(target.id)) return;
    const conversationId = target.id;
    submitting.current = true;
    draining.current.add(conversationId);
    setSending(true);
    try {
      if (!(await shared.saveOpen())) return;
      await onlyShown(target);
      followConversation.current = true;
      let steered = false;
      await shared.launch(scopeId, conversationId, async () => {
        const sent = await host.sendQueuedNow(scopeId, conversationId, item.id, workspaceId);
        change(of, { queued: sent.queued });
        shared.refreshConversations(scopeId);
        steered = sent.steered;
        return sent.runId;
      });
      // The stop it took has paused the queue; a send lets the queue go on (ADR 034).
      if (!steered) {
        change(of, { held: false });
        // Its run took the account the instruction named: the column shows it.
        await refreshQueue().catch(() => {});
      }
    } catch (error) {
      report(error);
    } finally {
      submitting.current = false;
      draining.current.delete(conversationId);
      setSending(false);
    }
  }
  /** Lets the held queue go on, when it is the one on show. */
  async function resume() {
    if (!scopeId || !target || submitting.current) return;
    submitting.current = true;
    setSending(true);
    try {
      await onlyShown(target);
      change(of, { resumed: true });
    } catch (error) {
      report(error);
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }
  const goesOn = queueGoesOn(reading, shownRunning);
  useEffect(() => {
    if (
      !goesOn ||
      !scopeId ||
      !target ||
      sending ||
      gitBusy ||
      shared.external ||
      submitting.current ||
      draining.current.has(target.id)
    )
      return;
    const conversationId = target.id;
    submitting.current = true;
    draining.current.add(conversationId);
    setSending(true);
    void (async () => {
      if (!(await shared.saveOpen())) return hold(conversationId);
      try {
        followConversation.current = true;
        change(of, { held: false, resumed: false });
        const runId = await shared.launch(scopeId, conversationId, () =>
          host.startNextQueued(scopeId, conversationId, workspaceId, goesOn === 'follows'),
        );
        const value = await refreshQueue();
        // Nothing started, and no other window did: it waits for the person.
        if (!runId && !value?.activeRunId) hold(conversationId);
      } catch (error) {
        hold(conversationId);
        report(error);
      }
    })().finally(() => {
      submitting.current = false;
      draining.current.delete(conversationId);
      setSending(false);
    });
  }, [of, goesOn, sending, shared.external, gitBusy]);

  const kind = irori ? 'irori agent' : vaultAgentName;
  // Each irori agent column is named apart, so its landmark is its own.
  const ownerName = irori
    ? number > 1
      ? `irori agent ${number}`
      : 'irori agent'
    : space
      ? `${space.name} agent`
      : vaultAgentName;
  const mark = irori ? (
    <span className="agent-mark irori">
      <span className="agent-orb" aria-hidden="true">
        <Icon name="agent" size={13} strokeWidth={2.1} />
      </span>
    </span>
  ) : (
    space && (
      <span className="agent-mark">
        <BrainTile space={space} size={26} />
        <span className="agent-sparkle">
          <Icon name="agent" size={10} strokeWidth={2.2} />
        </span>
      </span>
    )
  );
  // What the mark stands for, in words: the file of instructions the agent reads and its skills.
  const markDetail =
    !irori && space
      ? t(
          `指示: ${instructionFile ?? 'なし'}・スキル ${skills.length} 件`,
          `Instructions: ${instructionFile ?? 'none'} · ${skills.length} skill${skills.length === 1 ? '' : 's'}`,
        )
      : '';
  const schemaTitle = markDetail
    ? t(`${ownerName}（${markDetail}）`, `${ownerName} (${markDetail})`)
    : ownerName;
  // The mark as a menu says what clicking it does (#989).
  const ownerTitle = markDetail
    ? t(`表示するエージェントを切り替え（${markDetail}）`, `Switch the agent shown (${markDetail})`)
    : t('表示するエージェントを切り替え', 'Switch the agent shown');
  return (
    <aside className={`agent-panel chrome ${irori ? 'irori-column' : ''}`} aria-label={ownerName}>
      <header className="agent-header">
        {ownerChoice ? (
          <DropdownMenu
            placement="below"
            alignment="start"
            renderTrigger={(trigger) => (
              <button
                type="button"
                {...trigger}
                className="agent-owner"
                aria-label={t(`表示するエージェント: ${kind}`, `Agent shown: ${kind}`)}
                title={ownerTitle}
                disabled={sending}
              >
                {mark}
              </button>
            )}
          >
            <DropdownMenuRadioGroup
              label={t('表示するエージェント', 'Agent shown')}
              value={column.owner}
              onChange={(value) => {
                if (value === column.owner) return;
                void composer.flush().then((saved) => {
                  if (saved) onOwner(value as ColumnOwner);
                });
              }}
            >
              {(['vault', 'irori'] as const).map((owner) => (
                <DropdownMenuRadioItem
                  key={owner}
                  value={owner}
                  icon={<Icon name="agent" size={14} />}
                  label={owner === 'vault' ? vaultAgentName : 'irori agent'}
                />
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenu>
        ) : onShowSchema && irori ? (
          <button
            className="agent-owner"
            aria-label={t('irori agent の Schema を開く', "Open the irori agent's Schema")}
            title={t('irori agent の Schema を開く', "Open the irori agent's Schema")}
            disabled={you?.state !== 'ready'}
            onClick={onShowSchema}
          >
            {mark}
          </button>
        ) : (
          <span title={schemaTitle}>{mark}</span>
        )}
        <div className="agent-session">
          <span className="agent-session-name" title={shownTitle}>
            {shownTitle}
          </span>
          <span className="agent-session-meta">
            <label className="agent-picker">
              <select
                aria-label={t('エージェント', 'Agent')}
                value={pendingAgent ?? agent}
                disabled={sending || changingAgent || gitBusy || !reading.ready}
                onChange={async (e) => {
                  const next = e.target.value as AgentId;
                  if (next === agent) return;
                  setPendingAgent(next);
                  try {
                    if (!(await composer.flush())) return;
                    await onAgent(next, shownBlank);
                    // Vault drafts and staged files are separate for each CLI.
                    setKeptDraft(
                      !irori && (composer.text || (!editing && attachments.items.length))
                        ? { from: agent, to: next }
                        : undefined,
                    );
                  } catch (error) {
                    report(error);
                  } finally {
                    setPendingAgent(undefined);
                  }
                }}
              >
                {agentIds.map((id) => (
                  <option key={id} value={id}>
                    {agentNames[id]}
                  </option>
                ))}
              </select>
              <Icon name="chevronDown" size={12} className="agent-picker-caret" />
            </label>
            {shownState && (
              <span className={`agent-state ${shownState}`} role="status">
                <i />
                {runStateWords(shownState, queued.length)}
              </span>
            )}
          </span>
        </div>
        <IconButton
          label={t('新しい会話', 'New conversation')}
          icon={<Icon name="squarePen" size={16} />}
          disabled={!ready || sending}
          onClick={() => {
            setHistoryOpen(false);
            void onNew(shownBlank)
              .then(() => textarea.current?.focus())
              .catch(report);
          }}
        />
        <IconButton
          label={t('履歴', 'History')}
          icon={<Icon name="history" size={16} />}
          aria-pressed={historyOpen}
          disabled={!ready}
          onClick={() => {
            if (!historyOpen) setListRevision((value) => value + 1);
            setHistoryOpen((value) => !value);
          }}
        />
        {shown.columns && onSplit && (
          <IconButton
            label={t('列を追加', 'Add a column')}
            icon={<Icon name="split" size={16} />}
            disabled={!canSplit}
            onClick={onSplit}
          />
        )}
        {onClose && (
          <IconButton
            label={
              closesDock
                ? t(`${kind} を閉じる`, `Close ${kind}`)
                : t('この列を閉じる', 'Close this column')
            }
            icon={<Icon name="close" size={16} />}
            onClick={() => {
              void composer.flush().then((saved) => {
                if (saved) onClose();
              });
            }}
          />
        )}
        {shownRunning && (
          <span className="agent-progress" aria-hidden="true">
            <span />
          </span>
        )}
      </header>
      {ready && (tabs.length > 1 || !!made) && (
        <div className="conversation-strip">
          <div
            ref={strip}
            className="conversation-tabs"
            role="tablist"
            aria-label={t('開いている会話', 'Open conversations')}
          >
            {tabs.map((tab) => {
              const title = titleOf(tab.id);
              const state = stateOf(tab.id);
              const current = tab.id === target?.id;
              return (
                <div
                  key={tab.id}
                  className={`conversation-tab ${current ? 'current' : ''} ${state ?? ''}`}
                >
                  <button
                    role="tab"
                    aria-selected={current}
                    title={`${title} · ${agentNames[tab.agent]}`}
                    disabled={sending}
                    onClick={() => {
                      if (current) return;
                      void composer.flush().then((saved) => {
                        if (!saved) return;
                        setHistoryOpen(false);
                        onShow(tab, false);
                      });
                    }}
                  >
                    {state && <i role="img" aria-label={runStateWords(state)} />}
                    <span>{title}</span>
                  </button>
                  {state !== 'waiting' && state !== 'running' && (
                    <button
                      className="conversation-tab-close"
                      aria-label={t(`${title} のタブを閉じる`, `Close the ${title} tab`)}
                      disabled={sending}
                      onClick={() => onCloseTab(tab.id)}
                    >
                      <Icon name="close" size={11} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {made && (
            <IconButton
              className="conversation-tab-add"
              label={t('同じ Sandbox で新しい会話', 'New conversation in the same Sandbox')}
              icon={<Icon name="plus" size={14} />}
              disabled={sending}
              onClick={() => {
                setHistoryOpen(false);
                void composer
                  .flush()
                  .then(async (saved) => {
                    const id = saved && (await onJoin(made.task ?? made.id));
                    // It works where the task's Sandbox is.
                    if (id && irori)
                      shared.setCenterChoice((all) => ({ ...all, [id]: made.centerId ?? '' }));
                    textarea.current?.focus();
                  })
                  .catch(report);
              }}
            />
          )}
        </div>
      )}
      {irori && ready && reading.ready && (
        <label
          className="agent-picker work-center"
          title={
            centerLocked
              ? t(
                  '作業の中心を変えるには、新しい会話を始めてください。',
                  'Start a new conversation to change where you work.',
                )
              : undefined
          }
        >
          <span>{t('作業の中心', 'Work in')}</span>
          {center && <BrainTile space={center} size={16} />}
          <select
            aria-label={t('作業の中心', 'Work in')}
            value={centerId ?? ''}
            disabled={centerLocked || sending || changingAgent}
            onChange={(event) => chooseCenter(event.target.value)}
          >
            <option value="">Workspace</option>
            {unavailable && (
              <option value={centerId} disabled>
                {t('この作業場所は使えません', 'Unavailable in this workspace')}
              </option>
            )}
            {handedSpaces?.map((item) => (
              <option key={item.scopeId} value={item.scopeId}>
                {item.name}
                {item.host ? ` · SSH ${item.host.name}` : ''} · {kindName(item)}
              </option>
            ))}
          </select>
          {!centerLocked && <Icon name="chevronDown" size={12} className="agent-picker-caret" />}
        </label>
      )}
      {irori && ready && reading.ready && center?.host && !centerLocked && (
        <p className="hint">
          {t(
            `実行後にこの会話の作業ファイルを SSH ホスト「${center.host.name}」に同期します。`,
            `After each run, irori syncs this conversation’s work files to SSH host “${center.host.name}”.`,
          )}
        </p>
      )}
      {irori && !you && <p className="hint">{t('読み込み中…', 'Loading…')}</p>}
      {irori && you?.state === 'missing' && (
        <div className="your-ai-setup">
          {workspaceId ? (
            <IroriAgentFolderSection workspaceId={workspaceId} onChanged={onYouFolderChanged} />
          ) : (
            <p className="mono your-ai-path">{you.root}</p>
          )}
          <Button
            variant="primary"
            label={t('irori agent を用意する', 'Set up the irori agent')}
            icon={<Icon name="agent" size={14} />}
            disabled={sending}
            onClick={() => {
              setSending(true);
              setSetupError('');
              void onCreateYou()
                .catch((error) => setSetupError(errorText(error)))
                .finally(() => setSending(false));
            }}
          />
          {setupError && (
            <p className="your-ai-setup-error" role="alert">
              {setupError}
            </p>
          )}
        </div>
      )}
      {!irori && !space && (
        <p className="hint">
          {t('このワークスペースに vault がありません。', 'This workspace has no vault yet.')}
        </p>
      )}
      {remote && space && <RemoteAgentNote space={space} />}
      {!remote && agentInfo?.available === false && (
        <p className="agent-connection-error" role="alert">
          {t(
            'CLI が見つかりません（インストールとログインを確認）。',
            'The CLI was not found; check the installation and login.',
          )}
        </p>
      )}
      {ready && !reading.ready && (
        <div className="hint" role="status">
          {reading.error || t('保存した会話を読み込んでいます…', 'Loading the saved conversation…')}
          {reading.error && (
            <button onClick={() => setRetry((value) => value + 1)}>{t('再試行', 'Retry')}</button>
          )}
        </div>
      )}
      {!historyOpen && !work && omitted.earlier > 0 && (
        <div className="hint">
          {t(`以前の ${omitted.earlier} 件を省略`, `${omitted.earlier} earlier events omitted`)}
        </div>
      )}
      {!historyOpen && !work && omitted.damaged > 0 && (
        <div className="hint" role="alert">
          {t(`読み込めない行 ${omitted.damaged}`, `${omitted.damaged} unreadable lines`)}
        </div>
      )}
      {historyOpen && scopeId && (
        <ConversationHistory
          key={scopeId}
          rows={rows.data}
          error={rows.error}
          onChanged={() => shared.refreshConversations(scopeId)}
          current={target?.id}
          note={!irori && doc?.scopeId === scopeId ? doc.path : undefined}
          stateOf={stateOf}
          queueHeld={queueHeld}
          onOpen={(row) => {
            setHistoryOpen(false);
            // An empty conversation on show gives way rather than keeping a tab.
            onShow({ id: row.id, agent: row.agent }, shownBlank);
          }}
          onDeleted={onDeleted}
          onError={report}
        />
      )}
      <div
        hidden={historyOpen || !!work}
        className="conversation"
        role="log"
        aria-label={
          irori
            ? t('irori agent との会話', 'Conversation with the irori agent')
            : t('会話', 'Conversation')
        }
        aria-live="polite"
        ref={conversation}
        onScroll={() => {
          const element = conversation.current!;
          const atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          // At its end on show it follows; only the person's own scrolling leaves it.
          if (atEnd ? element.clientHeight > 0 : performance.now() - scrolledAt.current < 1000)
            followConversation.current = atEnd;
        }}
      >
        {/* Before anything is said: who this agent is, in one sentence. Not part of the log. */}
        {/* Before anything is said: the agent's mark and name. Not part of the log. */}
        {ready && shownBlank && (
          <div className="conversation-empty" aria-hidden="true">
            <span className="conversation-empty-mark">
              <Icon name="agent" size={20} />
            </span>
            <strong>{irori ? 'irori agent' : space?.name}</strong>
          </div>
        )}
        <PathOpenerContext.Provider value={shared.paths}>
          <PathBase.Provider value={scopeId}>
            <AgentLog
              events={events}
              activeRun={shownRunning ? events.at(-1)?.runId : undefined}
              brains={handedSpaces}
              actions={logActions}
              editing={editing?.eventId}
              onError={report}
              subSessions={subSessions?.of === of ? subSessions.list : undefined}
            />
          </PathBase.Provider>
        </PathOpenerContext.Provider>
      </div>
      {work && (
        <PathOpenerContext.Provider value={shared.paths}>
          <PathBase.Provider value={scopeId}>
            <WorkDetails
              shown={work}
              events={events}
              omitted={omitted.steps}
              activeRun={shownRunning ? events.at(-1)?.runId : undefined}
              brains={handedSpaces}
              subSessions={subSessions?.of === of ? subSessions.list : undefined}
              onShow={(shown) => setWork({ of, ...shown })}
              onClose={() => setWork(undefined)}
              onError={report}
            />
          </PathBase.Provider>
        </PathOpenerContext.Provider>
      )}
      {referencePicker && !irori && space && (
        <ReferencePicker
          key={space.scopeId}
          space={space}
          doc={referencePicker.doc}
          sources={sources}
          onClose={() => setReferencePicker(undefined)}
          onAttach={async (source) => {
            const openSource =
              referencePicker.doc?.scopeId === source.scopeId &&
              referencePicker.doc.path === source.path;
            if (!openSource && source.scopeId !== space.scopeId)
              throw Error(t('参照先を確認できませんでした。', 'Could not verify the reference.'));
            if (
              doc?.scopeId === source.scopeId &&
              doc.path === source.path &&
              !(await shared.saveOpen())
            )
              throw Error(noteNotSaved());
            onSources((all) =>
              all.length >= 20 ||
              all.some((ref) => ref.scopeId === source.scopeId && ref.path === source.path)
                ? all
                : [...all, source],
            );
          }}
        />
      )}
      <div className="composer">
        {editing && (
          <div className="composer-editing" role="status">
            <Icon name="penLine" size={13} />
            <span>{t('編集中', 'Editing')}</span>
            <button
              type="button"
              aria-label={t('編集をやめる', 'Stop editing')}
              title={t('編集をやめる', 'Stop editing')}
              onClick={cancelEdit}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        )}
        <MessageQueue
          agent={agent}
          items={queued}
          held={held}
          busy={sending}
          sendNowBlocked={gitBusy || shared.external || !reading.ready || !cliReady}
          onSendNow={(item) => void sendNow(item)}
          onCancel={(item) => {
            setSending(true);
            void host
              .removeQueuedMessage(target!.id, item.id)
              .then((remaining) => {
                change(of, { queued: remaining });
                if (scopeId) shared.refreshConversations(scopeId);
              })
              .catch(report)
              .finally(() => setSending(false));
          }}
          onResume={() => void resume()}
        />
        <div
          className="composer-box field-frame"
          // Files are taken only while the attach button is on: otherwise a drag is refused (#986).
          onDragOver={ready && !sending ? attachments.onDragOver : undefined}
          onDrop={ready && !sending ? attachments.onDrop : undefined}
        >
          <div className="composer-context" aria-label={t('相談の対象', 'Ask about')}>
            {irori ? (
              <span className="context-chip">
                <Icon name="agent" size={12} />
                {t(
                  `vault ${handedSpaces?.length}`,
                  `${handedSpaces?.length} vault${handedSpaces?.length === 1 ? '' : 's'}`,
                )}
              </span>
            ) : (
              <span className="context-chip">
                {space ? <BrainTile space={space} size={16} /> : <Icon name="folder" size={12} />}
                <span className="context-chip-label">
                  {space?.name ?? t('vault 未選択', 'No vault selected')}
                </span>
              </span>
            )}
            {noteInContext && (
              <span className="context-chip">
                <Icon
                  name={
                    htmlPreviewPattern.test(doc!.path)
                      ? 'web'
                      : docLayer === 'contents'
                        ? 'cloud'
                        : docLayer === 'schema'
                          ? 'schema'
                          : 'book'
                  }
                  size={13}
                  className={`layer-icon ${docLayer ?? ''}`}
                />
                <span className="context-chip-label">{baseName(doc!.path)}</span>
                <button
                  aria-label={t(
                    `${doc!.path} を相談の対象から外す`,
                    `Remove ${doc!.path} from the context`,
                  )}
                  title={t(
                    `${doc!.path} を相談の対象から外す`,
                    `Remove ${doc!.path} from the context`,
                  )}
                  disabled={sending}
                  onClick={() => setNoteOmitted(noteKey)}
                >
                  <Icon name="close" size={12} />
                </button>
              </span>
            )}
            {!irori && !!doc && doc.scopeId === space?.scopeId && !noteInContext && (
              <button
                className="context-add"
                aria-label={t(
                  `${doc.path} を相談の対象に戻す`,
                  `Put ${doc.path} back in the context`,
                )}
                disabled={sending}
                onClick={() => setNoteOmitted('')}
              >
                <Icon name="plus" size={13} />
                {baseName(doc.path)}
              </button>
            )}
            {!irori &&
              sources.map((source) => {
                const owner = spaces.find((item) => item.scopeId === source.scopeId);
                return (
                  <span className="context-chip reference" key={`${source.scopeId}:${source.path}`}>
                    {owner ? (
                      <BrainTile space={owner} size={16} />
                    ) : (
                      <Icon name="cloud" size={12} />
                    )}
                    <span className="context-chip-label">{source.path}</span>
                    <button
                      aria-label={t(
                        `${source.path} を参照から外す`,
                        `Remove ${source.path} from references`,
                      )}
                      title={t(
                        `${source.path} を参照から外す`,
                        `Remove ${source.path} from references`,
                      )}
                      onClick={() => onSources((all) => all.filter((ref) => ref !== source))}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </span>
                );
              })}
            {!irori && (
              <button
                className="context-add"
                aria-label={t('参照に追加', 'Add as reference')}
                disabled={!space || sources.length >= 20 || sending}
                onClick={() => {
                  setReferencePicker({
                    doc: shared.referenceDocument ? shared.referenceDocument() : doc,
                  });
                }}
              >
                <Icon name="plus" size={13} />
                {t('参照', 'Reference')}
              </button>
            )}
          </div>
          <ComposerAttachments attachments={attachments} />
          {commandMenu.menu}
          <textarea
            ref={textarea}
            aria-label={
              irori
                ? t('irori agent への指示', 'Instruction for the irori agent')
                : t('エージェントへの指示', 'Instruction to the agent')
            }
            placeholder={
              irori
                ? t('irori agent に指示…', 'Instruct the irori agent…')
                : t('ノートについて相談、編集を依頼…', 'Ask about the note, request an edit…')
            }
            value={prompt}
            rows={3}
            disabled={!ready || !composer.ready || changingAgent}
            readOnly={sending}
            maxLength={promptLimit}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(event) => {
              if (!sending && !commandMenu.onKeyDown(event)) sendOnEnter(() => void start())(event);
            }}
            onPaste={(event) => {
              if (sending) return;
              attachments.onPaste(event);
              paste.onPaste(event);
            }}
            {...commandMenu.field}
          />
          <div className="composer-actions">
            <div className="composer-selects">
              <AttachButton attachments={attachments} disabled={!ready || sending} />
              <DictateButton field={textarea} disabled={!ready || sending} onError={report} />
              {shown.skill &&
                !irori &&
                space &&
                (skills.length > 0 || skillsRetired.length > 0) && (
                  <SkillPicker
                    key={space.scopeId}
                    scopeId={space.scopeId}
                    skills={skills}
                    value={skill}
                    onChange={setSkill}
                    disabled={sending || gitBusy}
                  />
                )}
              {shown.personLines && personLinesOffered && (
                <label className={`composer-pill toggle ${personLines ? 'pressed' : ''}`}>
                  <input
                    type="checkbox"
                    checked={personLines}
                    disabled={sending || gitBusy}
                    onChange={(e) => setPersonLines(e.target.checked)}
                  />
                  <Icon name="penLine" size={13} />
                  {t('人が書いた行を伝える', 'Share human-written lines')}
                </label>
              )}
            </div>
            <div className="composer-send">
              {/* Full access stays in view wherever it is in use (ADR 053). */}
              <RunSettings
                agent={agent}
                model={model ?? ''}
                effort={effort ?? ''}
                access={access}
                accessOptions={agentAccessOptions(agent, irori)}
                show={{ model: shown.model, access: shown.access || access === 'full-access' }}
                disabled={sending || gitBusy}
                // Chosen for the conversation on show, so not while another is coming.
                accessDisabled={shownRunning || sending || gitBusy || !reading.ready}
                // A running turn keeps the access it started with; the choice applies after it.
                accessNote={
                  shownRunning
                    ? t(
                        '実行中の処理は開始時のアクセスのまま続きます。',
                        'The running turn keeps the access it started with.',
                      )
                    : undefined
                }
                accounts={accounts}
                account={account}
                // Chosen for the conversation on show, as the access is.
                accountDisabled={!reading.ready}
                onModel={onModel}
                onEffort={onEffort}
                onAccess={onAccess}
                onAccount={(next) => chooseAccount(accountKey, next)}
              />
              {/* A session stops with its sub-sessions (ADR 114) and its hooks in the background
                  (ADR 058), also after its own turn has ended. */}
              {(shownRunning || ((subSessionsAtWork || hooksOf === of) && !!target)) && (
                <IconButton
                  className="stop"
                  variant="secondary"
                  label={t('停止', 'Stop')}
                  icon={<span className="stop-mark" />}
                  onClick={() => {
                    // A stopped turn holds what waits behind it; with no turn nothing waits.
                    if (shownRunning) change(of, { held: true, resumed: false });
                    // This conversation's run alone; the owner's others go on.
                    void host.cancel(scopeId!, target?.id).catch(report);
                  }}
                />
              )}
              <button
                className="send-button"
                aria-label={
                  shownRunning || queued.length > 0
                    ? t('送信待ちに追加', 'Add to pending sends')
                    : t('送信', 'Send')
                }
                title={
                  shownRunning || queued.length > 0
                    ? t('送信待ちに追加', 'Add to pending sends')
                    : t('送信', 'Send')
                }
                disabled={!canSend}
                onClick={() => void start()}
              >
                <Icon name="up" size={17} strokeWidth={2.2} />
              </button>
            </div>
          </div>
        </div>
        {sendable && sendBlock && <small role="status">{sendBlock}</small>}
        {paste.warning && (
          <div className="hint" role="alert">
            {paste.warning}
          </div>
        )}
        {keptDraft?.to === agent && (
          <small role="status">
            {t(
              `${agentNames[keptDraft.from]} に下書きがあります。切り替えると続きを書けます。`,
              `Your draft is still with ${agentNames[keptDraft.from]}. Switch back to continue editing.`,
            )}
          </small>
        )}
        {composer.error && (
          <div className="hint" role="alert">
            {composer.error}
            <button onClick={() => void composer.retry()}>{t('再試行', 'Retry')}</button>
          </div>
        )}
        {!irori && skillProblems.length > 0 && (
          <small className="muted" role="status">
            {t(
              `読み込めないスキル: ${skillProblems.map((p) => `${p.directory}（${p.message}）`).join('、')}`,
              `Skills that failed to load: ${skillProblems.map((p) => `${p.directory} (${p.message})`).join(', ')}`,
            )}
          </small>
        )}
        {!irori &&
          skillsRetired.map((s) => (
            <small key={s.name} className="muted" role="status">
              {retirementNotice(s)}
            </small>
          ))}
      </div>
    </aside>
  );
}
