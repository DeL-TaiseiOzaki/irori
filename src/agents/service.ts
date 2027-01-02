import { checkoutWork } from './remote-work';
import { inspectWorkReport } from './work-report';
import {
  SessionWork,
  sandboxUsed,
  workElsewhere,
  workInUse,
  workUnplaced,
  type KeptWork,
} from './session-work';
import { removeTaken, sandboxEntry, sandboxFiles } from './sandbox';
import { heldDigest } from '../host/copy-across';
import { TaskStore, taskTitle, type TaskRecord } from './tasks';
import {
  WorkLog,
  listedFiles,
  loggedName,
  loggedRequest,
  loggedSummary,
  logsFolder,
} from './work-log';
import type { SentLogEntry } from '../remote/log-outbox';
import { parentPath, sessionWorkNamespace } from '../domain/paths';
import {
  loggedFileLimit,
  type RunLogEntry,
  type TaskLog,
  type WorkLogEntry,
} from '../domain/work-log';
import {
  remindedBefore,
  taskSandbox,
  taskSummaries,
  type ResultPlace,
  type TaskSandbox,
  type TaskSession,
  type TaskSummary,
} from '../domain/task';
import { trashDays, type HomeSession, type HomeSessions, type HomeTask } from '../domain/home';
import { KnowledgeStore } from '../knowledge/store';
import { classify, keepsResult, within } from '../domain/scopes';
import { AuthorshipStore, personLinesNotice, warmPersonLines } from '../knowledge/authorship';
import path from 'node:path';
import os from 'node:os';
import type { RunRecord } from '../domain/knowledge';
import { createHash, randomUUID } from 'node:crypto';
import type { ChildProcess, ChildProcessWithoutNullStreams } from 'node:child_process';
import type {
  AgentEvent,
  AgentAccess,
  AgentId,
  AgentInfo,
  AgentAnswers,
  Delegate,
  Entry,
  Question,
  QuestionOption,
  RequestDecision,
  ScopeDeclaration,
  StartRun,
} from '../domain/types';
import { changeDiffs, changedFiles, codexStepName, stepView } from '../domain/agent-steps';
import { pictureFile, takePictures } from '../domain/tool-pictures';
import { stepEdits, type EditedFile, type RunChange, type RunSide } from '../domain/run-changes';
import { RunWatch, type WatchedFolder } from './run-changes';
import { RunCopies } from './run-copies';
import { askedTarget } from '../domain/event-target';
import type { EffortLevel, SDKUserMessage, Settings } from '@anthropic-ai/claude-agent-sdk';
import { promises as fs, readFileSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import writeFileAtomic from 'write-file-atomic';
import { agentIds, agentNames, type RunOutcome } from '../domain/types';
import { defaultAgentAccess, requireAgentAccess } from '../domain/agent-access';
import { antigravityWorkspace, runAntigravity } from './antigravity';
import { codexServer, initializeCodex, refuseCodex } from './codex';
import { ModelCatalog } from './models';
import { CommandCatalog, clearingCommand, codexSkills, commandWords } from './commands';
import { ConfigApprovals, type ConfigPlace, type FoundConfig } from './config-approval';
import { handOffTaskLimit, iroriBridge } from './irori-bridge';
import { ReportedError } from './command-bridge';
import type { HandOff, HandOffResult, HandedTask, RemoteVaults } from './remote-vaults';
import { handOffCalls, handOffRun, type HandOffRun } from './hand-off-model';
import type { ModelChoice } from '../domain/agent-effort';
import { answerPage, type AgentPages } from './web-pages';
import { isReachCommand, reachVault } from './vault-reach';
import type { NativeContext } from './adapter';
import { agentCommand, agentEnv, killTree, knownVersion, launch, version } from './process';
import { Rpc, type Message } from './rpc';
import { Tail } from './tail';
import { MessageChannel, Steering } from './steering';
import type { FileService } from '../host/files';
import type { SetupContext } from '../host/agent-setup';
import type { SessionBinding } from './sessions';
import { sessionsFolder } from './session-files';
import {
  ConversationStore,
  notYours,
  otherWorkspace,
  rootDigest,
  stopFirst,
  viewDetails,
  type Placement,
} from './conversations';
import {
  conversationName,
  conversationOwner,
  conversationTitle,
  isDamaged,
  promptLimit,
  startInput,
  steeringAgents,
  type Conversation,
  type ConversationMeta,
  type ConversationOwner,
  type ConversationRow,
  type QueuedMessage,
  type SentNow,
  type SubSession as SubSessionState,
  messageAbout,
} from '../domain/conversation';
import { DeviceIdentity } from '../host/device';
import { CliAccounts } from '../host/cli-accounts';
import { accountFolderVariables, ownAccount } from '../domain/providers';
import {
  brainsCommandPreamble,
  iroriCommandPreamble,
  iroriCommandPointer,
  commentsPointer,
  commentsSummary,
  handedTask,
  handedLater,
  subSessionWorking,
  ownTurnsReached,
  reportParts,
  subSessionReport,
  permissionDenied,
  personLinesSummary,
  promptWithSkill,
  questionDeclined,
  selectedNote,
  selectedSources,
  attachedFiles,
  pageCommandOnly,
  readablePages,
  earlierConversation,
  sharedSchema,
  sharedSchemaPointer,
  sharedSchemaRemoved,
  sharedSchemaUnread,
  sessionWork,
  repairWorkReport,
  unsafeWorkReport,
  vaultIntro,
  vaultIntroPointer,
  folderSchema,
  folderSchemaHasParts,
  folderSchemaPointer,
  folderSchemaRemoved,
  folderSchemaUnread,
  folderInstructionsMissing,
  hookContext,
  askDestinations,
  askSummary,
  backgroundHookFeedback,
  boardChanged,
  closingAsked,
  destinationNamed,
  destinationUnconnected,
  destinationUsage,
  backgroundHookParts,
  hookToolFeedback,
  stopHookContinue,
  type FolderSchemaPrompt,
  type SharedWork,
} from '../../prompts';
import { claudeSettingsFile } from '../domain/schema-settings';
import {
  codexInstructionBytes,
  hookEvents,
  informationalHookEvents,
  schemaReach,
  givenSkillReach,
  type SchemaReach,
} from '../domain/schema-reach';
import { fitParts, readSchemaParts, schemaInline } from '../host/schema-parts';
import { BackgroundHooks, type HookWords } from './background-hooks';
import { folderHooks, schemaHooks, SchemaHookRunner, type SchemaHook } from './schema-hooks';
import { RunHooks, stopHookCap } from './run-hooks';
import {
  antigravityHookFolder,
  codexHookConfig,
  forwardedHookBridge,
  pruneAntigravityHookFolders,
  writeAntigravityHooks,
} from './hook-bridge';
import { commentsCount, readNoteComments } from '../host/comments';
import {
  findSkill,
  noSkill,
  readFolderSkills,
  skillFolderNames,
  skillPackages,
} from '../host/skills';
import {
  instructionFileOwner,
  nativeInstructionFiles,
  nativeRuleRoots,
  nativeSkillRoots,
} from '../domain/schema-sources';
import { skillsRoot } from '../domain/skills';
import {
  linkClaudeSkills,
  pruneClaudeSkills,
  unlinkClaudeSkills,
  type LinkedSkill,
} from './claude-skills';
import { claudeTitle } from './claude-title';
import { boardFolder, writeBoard } from './task-board';
import { giveSkills, pruneGivenSkills, removeGivenSkills, type GivenSkills } from './given-skills';
import { spaceFolder } from '../host/schema-folder';
import { t } from '../domain/i18n';
import type { YourAiService } from '../host/you';
import { brainAgentNames } from '../domain/you';
import {
  definitionModel,
  foreignDefinitions,
  pruneCodexRoles,
  readAgentDefinitions,
  removeCodexRoles,
  vaultAgentDefinition,
  vaultAgentName,
  writeCodexRoles,
  type AgentDefinition,
} from './agent-definitions';
import { categoryName } from '../domain/brains';
import { agentWord, hasLayer, kindWord, knowledgeFolder, shownFolder } from '../domain/layers';
import {
  onThisDevice,
  vaultOf,
  toolFile,
  writeDecision,
  writeToolMatcher,
  type Delegation,
  type HandedVault,
} from './delegation';
import { AttachmentStore } from './attachments';
import { attachmentImageType, inlineImageByteLimit } from '../domain/attachments';
import { answerSummary, elicitationContent, elicitationQuestions } from '../domain/questions';
import { clipStart } from '../domain/clip-text';
/** How many pictures one step's result shows. */
const stepPictureLimit = 4;
type Reply = { allow: boolean; answers?: AgentAnswers };
/** A file the person attached, as a run hands it to its CLI. */
export interface Attached {
  name: string;
  path: string;
  /** The image type, when the CLI may be shown it as a picture. */
  image?: string;
}
/** What a routine's agent step adds to an ordinary run (ADR 016 D7). */
export interface StepRun {
  /** Put before the step's prompt; the conversation shows the prompt alone. */
  preamble: string;
  /** Folders the run reads besides its own: the routine's and this run's. */
  directories: string[];
  /** The status line naming the routine, first in the conversation. */
  notice: string;
  /** `IRORI_WORK`, `IRORI_STATE` and `IRORI_ROUTINE`, in the CLI's environment too. */
  env: Record<string, string>;
  /** The routine's run and this step's index, kept in the step's conversation. */
  routine?: { runId: string; step: number };
}
/** How a routine's agent step ended, and its report: the words after its last other event. */
export interface StepEnd {
  outcome: NonNullable<AgentEvent['outcome']>;
  report: string;
  error?: string;
}
/** The digests of what irori said once and then stands for with one line (ADR 027, 039, 057). */
type Heard = { shared?: string; intro?: string; schema?: string };
/**
 * irori did not send the request: a hook stopped it, or the CLI would not run the
 * Schema's hooks. The session it would have gone on with is not at fault and stays.
 */
class NotSent extends Error {}
/** A run was to start with an account that is being signed out of or removed (ADR 115). */
class AccountHeld extends Error {}
/** Another session of the task has the SSH host's copy of their Sandbox out (ADR 112). */
class WorkLent extends Error {}
/** Codex fingerprinted irori's hooks otherwise: the turn starts again with the trust it reported. */
class CodexHooksAgain extends Error {
  constructor() {
    super('Codex reported its own trust for the hooks');
  }
}
/** The managed settings file an administrator gives Claude Code, where Claude Code reads it. */
export const claudeManagedSettings = (platform = process.platform) =>
  platform === 'darwin'
    ? '/Library/Application Support/ClaudeCode/managed-settings.json'
    : platform === 'win32'
      ? 'C:\\Program Files\\ClaudeCode\\managed-settings.json'
      : '/etc/claude-code/managed-settings.json';
/**
 * Whether a settings file Claude Code reads for a run in `root` turns all hooks
 * off (`disableAllHooks`): the user's, the folder's, its local one and the
 * managed one. The user's is in the folder of the account the run takes (`config`),
 * Claude Code's own when it takes none (ADR 115).
 */
async function claudeHooksDisabled(root: string, config = path.join(os.homedir(), '.claude')) {
  for (const file of [
    path.join(config, 'settings.json'),
    path.join(root, '.claude', 'settings.json'),
    path.join(root, '.claude', 'settings.local.json'),
    claudeManagedSettings(),
  ]) {
    const settings = await fs
      .readFile(file, 'utf8')
      .then((text) => JSON.parse(text) as { disableAllHooks?: unknown })
      .catch(() => undefined);
    if (settings?.disableAllHooks === true) return true;
  }
  return false;
}
// When the CLI runs outside the irori Schema, load that Schema's settings
// explicitly. Ancestors of the scratch folder can belong to another agent.
async function claudeSchemaSettings(
  root: string,
  scratch: string,
  shared?: Record<string, unknown>,
) {
  const settings: Settings = {};
  const hooks = new Map<string, unknown[]>();
  for (const file of ['settings.json', 'settings.local.json']) {
    const raw = await fs.readFile(path.join(root, '.claude', file), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!raw) continue;
    const { hooks: own, permissions, ...rest } = JSON.parse(raw) as Settings;
    Object.assign(settings, rest);
    if (permissions) {
      const old = settings.permissions;
      settings.permissions = { ...old, ...permissions };
      for (const key of ['allow', 'deny', 'ask'] as const) {
        if (old?.[key] && permissions[key])
          settings.permissions[key] = [...old[key], ...permissions[key]];
      }
    }
    for (const [name, entries] of Object.entries(own ?? {}))
      if (Array.isArray(entries)) hooks.set(name, [...(hooks.get(name) ?? []), ...entries]);
  }
  for (const [name, entries] of Object.entries(shared ?? {}))
    if (Array.isArray(entries)) hooks.set(name, [...(hooks.get(name) ?? []), ...entries]);
  const excludes = [...(settings.claudeMdExcludes ?? [])];
  for (let folder = scratch; folder !== path.dirname(folder); folder = path.dirname(folder)) {
    if (folder === os.homedir()) break;
    for (const name of [
      'CLAUDE.md',
      'CLAUDE.local.md',
      'AGENTS.md',
      '.claude/CLAUDE.md',
      '.claude/rules/**',
    ])
      excludes.push(path.join(folder, name).replaceAll('\\', '/'));
  }
  return {
    ...settings,
    claudeMdExcludes: excludes,
    ...(hooks.size && { hooks: Object.fromEntries(hooks) }),
  };
}
/** A Codex file change as the patch its hooks would hear, for the files it names. */
const patchOf = (changes: unknown) =>
  [
    '*** Begin Patch',
    ...(Array.isArray(changes) ? changes : []).map((change) => {
      const kind =
        change?.kind?.type === 'add'
          ? 'Add'
          : change?.kind?.type === 'delete'
            ? 'Delete'
            : 'Update';
      const to = change?.kind?.move_path;
      return `*** ${kind} File: ${String(change?.path ?? '')}${to ? `\n*** Move to: ${to}` : ''}`;
    }),
    '*** End Patch',
  ].join('\n');
/** Whether a version is at least another, part by part. */
const atLeast = (version: number[], than: number[]) => {
  for (let i = 0; i < than.length; i++)
    if ((version[i] ?? 0) !== than[i]) return (version[i] ?? 0) > than[i];
  return true;
};
const forwardedEvents = (hooks?: RunHooks) =>
  (hooks?.runner.events() ?? []).filter((event) =>
    ['PreToolUse', 'PostToolUse', 'PreCompact', 'SubagentStart', 'SubagentStop'].includes(event),
  );
/** What a CLI is started with besides the request, made once per run (ADR 058). */
type CliSetup = {
  env?: NodeJS.ProcessEnv;
  /** Codex and the Antigravity CLI: their own hooks hand irori events through this. */
  forwarded?: Awaited<ReturnType<typeof forwardedHookBridge>>;
  /** Codex: the events its hooks hand irori. */
  codexHooks?: string[];
};
/** Only the digests that are there, as the native record keeps them. */
const heardDigests = (heard: Heard) =>
  Object.fromEntries(Object.entries(heard).filter(([, value]) => value)) as Heard;
type Run = {
  id: string;
  binding: SessionBinding;
  /** The conversation the run is recorded in, once it is known (ADR 017). */
  conversationId?: string;
  /** For your AI: its folder and the brains handed to it in this run. */
  delegation?: Delegation;
  /** For a vault agent's run started by your AI's `irori call`: that run's id. */
  holder?: string;
  /**
   * For a vault agent's run handed its task from another device (ADR 061): the
   * irori agent's conversation there, `''` when it has none yet.
   */
  handedFrom?: string;
  /** For your AI: its hand-offs to vaults on SSH hosts, by vault, to stop with the run. */
  held?: Map<string, HandOff>;
  /** For your AI: the vaults a hand-off of its is starting or running in. */
  handing?: Set<string>;
  /** A routine's agent step: a new native session that is never kept. */
  step?: StepRun;
  /**
   * For the irori agent: this turn reads the report of a sub-session of its
   * conversation, which irori gave it and no person sent (ADR 114).
   */
  reported?: Delegate;
  /** Work folders outside the run's own folder, which its agents may change too. */
  work?: string[];
  /** Its tool calls still waiting for a result, by id. */
  calls?: Map<string, AgentEvent>;
  /** What it changes in its folders, listed when it ends (ADR 105). */
  watch?: RunWatch;
  scratch?: Awaited<ReturnType<SessionWork['acquire']>>;
  /** Set when other sessions of the run's task work in its scratch folder too (ADR 112). */
  sharedWork?: SharedWork;
  /** The task's board says what this session has not read of the others. */
  boardNews?: true;
  /**
   * The work folder the run asks for, by its task's id or its conversation's; then
   * whether the folder held a file before the run, and what a run that found it
   * empty was asked, which names the task it begins (ADR 112).
   */
  sandbox?: string;
  workUsed?: boolean;
  taskAsked?: string;
  access: AgentAccess;
  /**
   * The further account of the CLI the run takes, known once the run is recorded:
   * the CLI's own when absent (ADR 115). `accountEnv` names its folder to the CLI.
   */
  account?: string;
  accountEnv?: Record<string, string>;
  /**
   * The run's session has not been shown to have heard the conversation: told with
   * this `request`, which counts once the CLI got it, or left for a `later` one when
   * this is a CLI's own command.
   */
  untold?: 'request' | 'later';
  /** What the run was started with, against which an instruction sent now is checked. */
  input: StartRun;
  /** How the run takes words sent while it works, if it can (ADR 056). */
  steering: Steering;
  /** The CLI session the run used, and where it stood at the run's end (ADR 017 D6). */
  nativeHandle?: string;
  nativeAt?: string;
  queuedId?: string;
  recorded?: boolean;
  /** The id streamed text keeps until another kind of event comes. */
  textId?: string;
  /** Streamed text not yet sent to the views or the history, and when it will be. */
  pendingText?: { id: string; text: string; timer: NodeJS.Timeout };
  /** The run's history is complete: text that still arrives is not part of it. */
  ended?: boolean;
  /** The agent said or did something in this run: a failure is not the resume's. */
  progressed?: boolean;
  /** The vaults this run's hand-offs reached. */
  reached: Set<string>;
  /** The digest of the workspace the run works in, kept with its native session. */
  root?: string;
  /** The workspace folders needed to resume the Antigravity CLI. */
  antigravity?: ReturnType<typeof antigravityWorkspace>;
  /**
   * What the run's native session had heard before this run, when it goes on
   * from one: the digests of the shared Schema, the introduction (ADR 039) and
   * the parts of its folder's Schema irori gives it (ADR 058).
   */
  heard: Heard;
  /** The session the run went on from; a session the CLI starts anew has heard nothing. */
  resumed?: string;
  /** What this run's request gave, whole or as a line that stands for it. */
  sent: Heard;
  /** The CLI compacted the session during the run (ADR 058). */
  compacted?: boolean;
  /** How the run's session began, as a SessionStart hook hears it: anew, going on, or after a compaction. */
  source?: 'startup' | 'resume' | 'compact';
  /** The CLI says when it compacts: what was heard stands for itself with one line. */
  pointers?: boolean;
  /** The Schema's hooks irori runs for this CLI (ADR 058). */
  hooks?: RunHooks;
  /** A hook said `continue: false`, with its reason. */
  halted?: string;
  /** The request has gone to the CLI: from now on what the run shows is the agent's. */
  sending?: boolean;
  /** The agent called a tool since the last Stop hooks ran. */
  toolsUsed?: boolean;
  /** The agent's words since its last tool call: the last message a Stop hook hears. */
  reply: Tail;
  /** What background hooks said that this turn gives, until the agent shows it heard. */
  passing?: HookWords[];
  /** When it was asked for, in the milliseconds of a file's times. */
  since: number;
  /** A background hook that outlasted its run started this turn: what it said, and no person sent. */
  woken?: HookWords[];
  /** irori asks this turn as the person closes the task: it is no work on the task. */
  closing?: boolean;
  /** What the CLI is started with besides the request, made on its first turn. */
  setup?: CliSetup;
  /** The session handle the CLI last named in this run. */
  handle?: string;
  /** irori gave the folder's AGENTS.md as words in this request. */
  agentsGiven?: boolean;
  /** Claude Code: the folder has a CLAUDE.md, beside which it reads AGENTS.md only when told to. */
  agentsBesideClaude?: boolean;
  /** Codex: the changes of each file change item, by its id, for a permission it asks. */
  fileChanges?: Map<string, unknown>;
  /** Codex: the trust it reported for irori's hooks, when it fingerprints them otherwise. */
  codexTrust?: Map<string, { key: string; hash: string }>;
  /** The person's own words, which Codex takes apart for its commands and skills (ADR 040). */
  words?: string;
  /** The words are a CLI's command, `/name`, and went alone. */
  command?: boolean;
  commandContext?: string;
  correcting?: boolean;
  /** The title a new conversation for this run takes instead of its first line. */
  title?: string;
  /**
   * Nobody is with it: a routine's step, a job an external tool started, or a task one of
   * these handed on. It reads no web page (ADR 101).
   */
  unattended?: boolean;
  accepted: Promise<void>;
  accept: () => void;
  reject: (error: unknown) => void;
  cancelled: boolean;
  abort: AbortController;
  child?: ChildProcess;
  rpc?: Rpc;
  threadId?: string;
  turnId?: string;
  finish?: () => void;
  /** Files the person attached to this instruction. */
  attached?: Attached[];
  /** For your AI: the environment with the `irori` command, and its closing. */
  env?: NodeJS.ProcessEnv;
  commands?: () => void;
  /** For Claude Code: the folder of links to the skills it does not find itself (ADR 049). */
  claudeSkills?: string;
  /** For Codex and the Antigravity CLI: the shared Schema's skills irori gives it (ADR 066). */
  givenSkills?: GivenSkills;
  /** The folder's sub-agents this CLI does not load itself, and those it must not use (ADR 050). */
  subAgents?: { foreign: AgentDefinition[]; refused: string[] };
  /** For your AI: its hand-offs' requests still waiting, as its views show them (ADR 050). */
  forwarded?: Map<string, AgentEvent>;
  /** For Codex: the configuration that adds `subAgents.foreign` as its roles. */
  codexRoles?: Record<string, string>;
  closed: Promise<void>;
  close: () => void;
};
/** A request a run waits on, until the person or the run's end answers it. */
type PendingRequest = {
  run: Run;
  /** Known once it is published, which an answer can come during. */
  event?: AgentEvent;
  questions?: Question[];
  target?: string;
  /** What was decided before its event was known, for `ask` to save with it. */
  closed?: Partial<AgentEvent>;
  reply: (reply: Reply) => void;
};
const steerable = new Set(steeringAgents);
/** Whether a run works on a task the irori agent handed its vault, from this device or another. */
const handed = (run: Run) => run.holder !== undefined || run.handedFrom !== undefined;
/**
 * The place whose last account a new conversation starts with (ADR 115 decision 12):
 * a vault, or the irori agent in one workspace, as its conversations are listed.
 */
const accountPlace = (owner: string, workspace?: string) =>
  workspace ? `${owner}\n${workspace}` : owner;
/**
 * A vault agent at work as a sub-session of one of the irori agent's sessions
 * (ADR 114). It belongs to that session, whose turn has ended or goes on beside it,
 * and its report is given to the session's agent in a turn of its own.
 */
type SubSession = {
  /** The session: the irori agent's conversation that handed the task. */
  parent: string;
  /** The id the task's `delegate` events carry. */
  task: string;
  scopeId: string;
  /** The vault's name and the task's first line, as the report names them. */
  name: string;
  label: string;
  /** What the session's agent runs on, for the turn that reads the report. */
  input: StartRun;
  cancel: () => Promise<void>;
  /** On an SSH host: no run of this device works on it. */
  remote?: boolean;
  /** Its requests the person has yet to answer, by id. */
  asking: Map<string, AgentEvent>;
  /** Stopped with its session: nothing more is told of it. */
  silent?: boolean;
  /** How it ended, once it has, with the report the session's agent has yet to read. */
  ended?: { state: 'reported' | 'failed' | 'stopped'; report: string };
  /** The turn that is being started to read the report, and how often one could not be. */
  giving?: string;
  refused?: number;
};
/**
 * Whether a run's hand-offs are waited for in its turn: a routine's step and an
 * external tool's job are one turn, with nobody to read a report that comes later.
 */
const waitsForReports = (run: Run) => !!run.step || !!run.unattended;
/** What a sub-session's report keeps for the turn that reads it, within a request's length. */
const reportGiven = 24000;
/** How many turns in a row a session's agent takes by itself before it hands no more work. */
const ownTurnLimit = 12;
/** The CLIs whose session irori continues from a point of its own after a rewind or a copy (ADR 017 D6). */
const branching = new Set<AgentId>(['claude', 'codex']);
/** Deltas of a streamed reply are sent together after at most this long, not one by one. */
const textWindow = 32;
/** How long Claude Code lets the irori agent's shell commands run: a hand-off takes as long as it takes. */
const handOffShellTimeout = String(24 * 60 * 60 * 1000);
const digest = (words: string) => createHash('sha256').update(words).digest('hex');
/** The layer folders the irori agent hears for a handed vault: those of the layers it has (ADR 070). */
const handedLayers = (vault: Pick<ScopeDeclaration, 'contents' | 'knowledge' | 'layers'>) => ({
  ...(hasLayer(vault, 'Knowledge_Base') && { knowledge: shownFolder(knowledgeFolder(vault)) }),
  ...(hasLayer(vault, 'contents') && { contents: vault.contents }),
});
/** The configuration a run took, in one line: what irori passes by its name, files by path. */
const configNames = (found: FoundConfig[]) =>
  found.flatMap((item) => (item.label ? [item.label] : item.files)).join(', ');
/** The environment a run's CLI starts in: `base`, or irori's own, with a routine step's variables. */
const runEnv = (run: Run, base = run.env): NodeJS.ProcessEnv => ({
  ...(base ?? agentEnv()),
  ...run.step?.env,
  ...run.accountEnv,
  ...(run.scratch && {
    IRORI_SESSION_WORK: run.scratch.path,
    IRORI_SCHEMA_ROOT: run.binding.root,
  }),
});
/**
 * An absolute path as Claude Code's permission rules spell it: `//` from the
 * filesystem root, Windows drives as `/c/...`.
 */
export const claudeRulePath = (folder: string, platform = process.platform) =>
  platform === 'win32'
    ? `//${folder.replace(/^([A-Za-z]):/, (_, drive: string) => drive.toLowerCase()).replaceAll('\\', '/')}`
    : `/${folder}`;
/**
 * Whether Claude Code would refuse to skip its permission checks here: asked to as
 * root, it ends at once unless told it runs in a sandbox (`IS_SANDBOX=1`) or in its
 * own bubblewrap. A full-access run there is told so, as the person chose full access.
 */
export const claudeRefusesBypass = (env: NodeJS.ProcessEnv, uid = process.getuid?.()) =>
  uid === 0 && env.IS_SANDBOX !== '1' && !env.CLAUDE_CODE_BUBBLEWRAP;
/**
 * A request's details as the person sees them before answering: whole, or cut to
 * what a view shows with a line saying that the rest is not shown.
 */
export function shownRequest(full: string) {
  if (full.length <= viewDetails) return full;
  const omitted = (n: number) =>
    t(
      `\n…（以降の ${n} 文字は表示されていません。全体を確認できない要求です）`,
      `\n… (${n} more characters are not shown; this request cannot be seen in full)`,
    );
  const room = viewDetails - omitted(full.length).length;
  return full.slice(0, room) + omitted(full.length - room);
}
// What `handedTask` says before a task: alone, and with a vault's definition of its agent,
// cut where the definition's file and words go.
const handedHead = handedTask('');
const definedHead = handedTask('', { file: '\0', instructions: '\0' }).split('\0');
/**
 * A message that hands a vault agent its task (`handedTask`, ADR 050), in its two
 * parts: irori's words before the task, which the CLI hears, and the task, which is
 * all a person reads of it. Undefined for any other message.
 */
export function handedParts(message: string): { preamble: string; task: string } | undefined {
  const [defined, follow, end] = definedHead;
  let at = -1;
  if (message.startsWith(defined)) {
    const words = message.indexOf(follow, defined.length);
    const close = words < 0 ? -1 : message.indexOf(end, words + follow.length);
    if (close >= 0) at = close + end.length;
  } else if (message.startsWith(handedHead)) at = handedHead.length;
  return at < 0 ? undefined : { preamble: message.slice(0, at), task: message.slice(at) };
}
/** A person's message as views show it: a handed task without irori's words before it. */
function readable(event: AgentEvent): AgentEvent {
  if (event.role !== 'user') return event;
  // A sub-session's report shows as the vault agent's words, without irori's before them.
  if (event.delegate) {
    const report = reportParts(event.text);
    return report ? { ...event, text: report.report, preamble: report.preamble } : event;
  }
  if (event.hook) return { ...event, text: shownHooks(event.text) };
  const parts = handedParts(event.text);
  return parts ? { ...event, text: parts.task, preamble: parts.preamble } : event;
}
/** What irori said for background hooks, or as a task is closed, as the screen shows it. */
const shownHooks = (message: string) => {
  const closing = closingAsked(message);
  if (closing)
    return closing === 'summary'
      ? t('閉じたタスクのまとめ', 'Summary of the closed task')
      : t('残りのファイルの行き先', 'Where the remaining files go');
  return backgroundHookParts(message)
    .map(({ event, words }) => t(`${event} フック: ${words}`, `${event} hook: ${words}`))
    .join('\n');
};
/** A used work folder, its kind, where its files are and the task it is part of. */
interface UsedWork {
  item: KeptWork;
  place: string | undefined;
  files: string;
  partOf?: string;
}
/** The vault on an SSH host whose Sandbox a folder is this device's copy of. */
const remoteCopy = (place: string | undefined) => /^remote:(.+)$/.exec(place ?? '')?.[1];
/** The largest file of a Sandbox that is shown when no vault shows it. */
const taskFileLimit = 64 * 1024 * 1024;
/** How much of a task's log its closing summary is written from, in characters. */
const closingLogLimit = 24_000;
/** A file an agent names, by its path inside its Sandbox: it may not be there yet. */
function insideSandbox(folder: string, file: string) {
  const inside = path.relative(folder, path.resolve(folder, file)).split(path.sep).join('/');
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || inside.startsWith('.'))
    throw Error(`${JSON.stringify(file)} is not a file in your work folder.`);
  return inside;
}
const noTask = () => t('このタスクはありません。', 'This task no longer exists.');
const inTask = () =>
  t('この会話はすでにタスクに入っています。', 'This conversation is in a task already.');
const taskOfDevice = () =>
  t(
    'このタスクは irori agent のセッションのものです。vault のエージェントの会話は加われません。',
    "This task is of the irori agent's sessions. A conversation of the vault's agent cannot join it.",
  );
const taskLent = () =>
  t(
    'このタスクの別のセッションが SSH 側の作業場所を使っています。終わってから実行してください。',
    'Another session of this task is using its work place on the SSH host. Try again when it ends.',
  );
const alreadyRunning = () =>
  t(
    'この会話は実行中です。停止するか、送信待ちに追加してください。',
    'This conversation is already running. Stop it or add the instruction to its queue.',
  );
const subSessionsAtWork = () =>
  t(
    'サブセッションが作業中です。停止するか、報告を待ってください。',
    'A sub-session of this conversation is working. Stop it or wait for its report.',
  );
/** A routine's step or a hand-off is not the person's to stop or steer from its queue. */
const notTheirs = () =>
  t(
    'ルーティンや irori agent から渡された実行には、今すぐ送れません。終わってから送られます。',
    "A routine's step or the irori agent's hand-off cannot take an instruction now. It is sent when the run ends.",
  );
const historyUnsaved = () =>
  t(
    '会話履歴を保存できません。実行を停止します。',
    'Could not save the conversation history. Stopping the run.',
  );
const noReport = () => t('報告がありません。', 'No report.');
const handOffStopped = () => t('実行は中断されました。', 'The run was stopped.');
const handOffFailed = () => t('実行は失敗しました。', 'The run failed.');
/** The irori agent is handed vaults; a note, its lines or materials go to a vault agent. */
function refuseYourMaterials(input: StartRun) {
  if (input.notePath || input.personLines || input.sources?.length)
    throw Error(
      t(
        'irori agent にはノートや資料を直接渡せません。vault を渡してください。',
        'The irori agent takes vaults, not notes or materials.',
      ),
    );
}
/**
 * Whether a Codex notification is about the run's own thread and turn. One app
 * server streams every thread it runs, so a sub-agent's replies, items and the
 * end of its turn arrive with its own thread id; they are not the run's, and a
 * sub-agent finishing does not finish the run. A notice naming neither is the run's.
 */
export function ownCodexNotice(
  run: { threadId?: string; turnId?: string },
  params: { threadId?: unknown; turnId?: unknown; turn?: { id?: unknown } },
) {
  const turn = params.turnId ?? params.turn?.id;
  return (
    (params.threadId === undefined || !run.threadId || params.threadId === run.threadId) &&
    (turn === undefined || !run.turnId || turn === run.turnId)
  );
}
/** What a hand-off's or a step's report keeps of the words it collects. */
const reportLimit = 100000;
/**
 * What `item/started` keeps of a Codex item: the call without any output, which
 * `item/completed` brings in full, so a diff or a command's output is stored once.
 */
export function itemStart(item: Record<string, unknown>) {
  const outputs = ['aggregatedOutput', 'formattedOutput', 'output', 'result', 'error'];
  const without = (value: Record<string, unknown>, keys: string[]) =>
    Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
  const rest = without(item, outputs);
  if (Array.isArray(rest.changes))
    rest.changes = rest.changes.map((change) =>
      change && typeof change === 'object' ? without(change, ['diff']) : change,
    );
  return rest;
}
/**
 * What `item/completed` keeps of a Codex item: all of it, its outputs last, so that a
 * view given the first part of a long one still reads its status and exit code.
 */
export function itemEnd(item: Record<string, unknown>) {
  const outputs = ['error', 'changes', 'aggregatedOutput', 'formattedOutput', 'output', 'result'];
  const entries = Object.entries(item);
  return Object.fromEntries([
    ...entries.filter(([key]) => !outputs.includes(key)),
    ...entries.filter(([key]) => outputs.includes(key)),
  ]);
}
/**
 * What a Codex access request asks for, a line each: the folders to write and to read,
 * and the network. Anything else it asks for is shown as it came, since allowing it
 * grants that too.
 */
export function codexAccess(permissions: unknown) {
  const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const paths = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);
  const { fileSystem, network, ...rest } = record(permissions);
  const { read, write, ...files } = record(fileSystem);
  const { enabled, ...net } = record(network);
  const more = Object.entries({ ...rest, fileSystem: files, network: net }).filter(
    ([, value]) => value != null && (typeof value !== 'object' || Object.keys(value).length),
  );
  return [
    ...paths(write).map((folder) => t(`書き込み: ${folder}`, `Write: ${folder}`)),
    ...paths(read).map((folder) => t(`読み取り: ${folder}`, `Read: ${folder}`)),
    ...(enabled === true ? [t('ネットワーク', 'Network')] : []),
    ...more.map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
  ];
}
/**
 * What a Codex command or patch asks to be granted besides itself, a line each as an access
 * request lists it: allowing the one grants the other.
 */
export function codexGrants(asked: Record<string, any>) {
  const { networkApprovalContext: net, additionalPermissions, grantRoot } = asked;
  const host = net && (typeof net.host === 'string' ? net.host : JSON.stringify(net));
  const reach = net?.protocol ? `${host} (${net.protocol})` : host;
  return [
    ...(host ? [t(`ネットワーク: ${reach}`, `Network: ${reach}`)] : []),
    ...codexAccess(additionalPermissions),
    ...(grantRoot
      ? [t(`書き込み（セッションの間）: ${grantRoot}`, `Write (for the session): ${grantRoot}`)]
      : []),
  ];
}
/** One option of a CLI's question, whichever of its spellings it came in. */
export function questionOption(option: unknown): QuestionOption {
  if (typeof option === 'string') return { label: option };
  const value = (option ?? {}) as Record<string, unknown>;
  const text = (key: string) =>
    typeof value[key] === 'string' && value[key] ? { [key]: value[key] as string } : {};
  return { label: String(value.label ?? ''), ...text('description'), ...text('preview') };
}
/** Claude Code's built-in plugin that loads AGENTS.md (2.1.277 on). */
const claudeAgentsPlugin = 'cc-plugin-agents-md';
/**
 * Whether Claude Code loaded AGENTS.md in a folder, by its working directory, as
 * its last session there said (ADR 058). Its `InstructionsLoaded` names
 * CLAUDE.md alone (2.1.316), so the session's `init` is read instead: the
 * plugin is listed where it loads AGENTS.md. That comes after the request's
 * `UserPromptSubmit`, so a request knows what the folder's previous session said.
 */
const claudeLoadsAgents = new Map<string, boolean>();
export class AgentService {
  // Runs by id: one per conversation, and an owner's conversations run side by
  // side in its checkout, as Claudian's tabs do in one vault (ADR 020).
  private runs = new Map<string, Run>();
  private readonly foldersPruned: Promise<unknown>;
  // Conversations an instruction is being sent to now, so one goes at a time.
  private sendingNow = new Set<string>();
  /** Conversations whose last run here completed: only their queue goes on by itself. */
  private completed = new Set<string>();
  private device: DeviceIdentity;
  /** The further accounts of the CLIs on this device, which the settings keep (ADR 115). */
  readonly accounts: CliAccounts;
  private conversations: ConversationStore;
  /** Files the person attaches to instructions. */
  readonly attachments: AttachmentStore;
  /** What runs' files held before them, to take a run's changes back. */
  private copies: RunCopies;
  /** Runs' files being taken back or put again now. */
  private puts = new Set<Promise<void>>();
  private catalog = new ModelCatalog();
  private commandCatalog = new CommandCatalog();
  // Vaults handed to the irori agent's runs in progress, with the runs that hold
  // them. Such a vault is in a run's reach; a run works in it only while a task
  // handed to its agent is running (ADR 050, ADR 114).
  private delegated = new Map<string, Set<string>>();
  /**
   * The irori agent's sub-sessions by task (ADR 114): at work, or ended with a report
   * its session's agent has yet to read.
   */
  private subSessions = new Map<string, SubSession>();
  /** Those that ended, oldest first: each report is read in a turn of its own. */
  private reports: SubSession[] = [];
  private delivering?: NodeJS.Timeout;
  /** The turns each session's agent took by itself since a person last wrote there. */
  private ownTurns = new Map<string, number>();
  /** Tells the windows that a session's sub-sessions changed. */
  subSessionsChanged?: (conversationId: string, subSessions: SubSessionState[]) => void;
  /** Tells the windows that a conversation's background hooks began to run, or that the last ended. */
  hooksChanged?: (scopeId: string, conversationId: string, running: boolean) => void;
  /**
   * Throws while Git, a save or a connection keeps any agent from starting, as it
   * does before a person's own run. A hand-off waits for it and then starts (ADR 114).
   */
  mayStart?: () => void;
  /**
   * Carries out the irori agent's `irori` command (its arguments, the folder it
   * ran in, and where the request came from). Without it the command is not offered.
   */
  setup?: (argv: string[], cwd: string, context: SetupContext) => Promise<string>;
  /** The web pages the person lets agents read. Without it `irori page` is not offered (ADR 101). */
  pages?: AgentPages;
  /** The folder a vault's agents work in, made first when it is the default. Without it none is named. */
  workFolder?: (scopeId: string) => Promise<string>;
  /** Describe a hand-off without creating work folders in unrelated vaults. */
  describeWorkFolder?: (scopeId: string) => Promise<string>;
  /** The folder a vault's agents work in now, made or not: where its tasks' Sandboxes are. */
  workPlace?: (scopeId: string) => Promise<string>;
  /** A vault's tasks or their files changed: its explorer lists them again. */
  tasksChanged?: (scopeId: string) => void;
  workspaceContains?: (workspace: string, scopeId: string) => Promise<boolean>;
  private readonly scratch: SessionWork;
  private readonly tasks: TaskStore;
  /**
   * The Sandboxes whose copy on an SSH host a run has out: the host keeps one
   * copy a Sandbox, so a second session of the task waits its turn there.
   */
  private readonly lent = new Map<string, string>();
  /** What was done for each task, an entry a run (ADR 112 decision 9). */
  /** What was done for each task, kept on this device (`irori log`). */
  readonly workLog: WorkLog;
  /**
   * On a vault's SSH host: takes a fact on its way to the log on the person's device,
   * which is where it is written down. Without it the log is written here.
   */
  sendLog?: (fact: SentLogEntry) => Promise<void>;
  /** Writes down one fact about a vault's or the irori agent's work. */
  private async log(
    scopeId: string | undefined,
    task: string,
    entry: WorkLogEntry,
    title?: string,
  ) {
    if (!this.sendLog) return this.workLog.append(task, entry, title);
    // No device would take the fact of a vault that nothing names any more.
    if (!scopeId) return console.warn('A fact of no known vault was not logged', task);
    await this.sendLog({ scopeId, task, entry, ...(title && { title }) });
  }
  /**
   * Writes down a fact a vault's SSH host sent, once. The host names a conversation of
   * this device that handed the work, and only here is known which task that one is of
   * and what it is called.
   */
  async keepLog({ task, title, entry }: SentLogEntry) {
    const own = (await this.conversations.taskOf(task).catch(() => undefined)) ?? task;
    const named = await this.conversations.meta(own).catch(() => undefined);
    await this.workLog.append(own, entry, (named && loggedName(named.title)) || title, true);
  }

  /** What is done as a Sandbox goes, at its time or as the person deletes it. */
  private readonly going = {
    // What goes with a Sandbox is named in its task's log first (ADR 112 decision 9).
    before: async (item: KeptWork) => {
      const place = await this.placeOf(item);
      // A host's copy of a Sandbox of the person's device: what goes with the
      // Sandbox is named there, from the files that device has.
      if (place === 'hosted') return;
      const { files: named, more } = await listedFiles(this.filesIn(item, place));
      if (!named.length) return;
      const task = await this.logIdOf(item);
      await this.log(this.sendLog && (await this.vaultOf(item)), task, {
        type: 'deleted',
        at: new Date().toISOString(),
        files: named,
        ...(more && { more }),
        ...(task !== item.id && { session: item.id }),
      });
    },
    // A task goes with its Sandbox, once no work folder keeps one of it.
    gone: (id: string) => this.tasks.remove(id),
  };
  /**
   * The log a kept folder's runs are in: a handed task's is that of the session that handed
   * it, which its folder says; one from before says none, and its conversation does.
   */
  private async logIdOf(item: KeptWork) {
    return (
      item.log ??
      (await this.logOf(item.id, await this.conversations.meta(item.id).catch(() => undefined)))
    );
  }
  /** How many days a Sandbox is kept after its last use. */
  sandboxDays() {
    return this.scratch.days();
  }
  /** `device` is the one that says so, to an SSH host that several attach to. */
  chooseSandboxDays(days: number, device?: string) {
    return this.scratch.chooseDays(days, device);
  }

  /**
   * Called once by each long-lived host, for what has had its days: the Sandboxes, of
   * which only folders this device created can expire, and the conversations in the trash.
   */
  startWorkCleanup() {
    const clean = () => {
      void this.scratch
        .cleanup(this.going)
        .catch((error) => console.warn('Session work cleanup failed', String(error)));
      void this.emptyTrash().catch((error) =>
        console.warn('The trash was not emptied', String(error)),
      );
    };
    clean();
    setInterval(clean, 60 * 60 * 1000).unref();
  }
  /**
   * The `AGENTS.md` of a vault's knowledge folders, by their paths inside it,
   * named to a CLI that does not load them itself (ADR 058). Without it none are named.
   */
  nestedInstructions?: (scopeId: string) => Promise<string[]>;
  /** The vaults on SSH hosts, which the irori agent's runs reach when handed them (ADR 061). */
  remote?: RemoteVaults;
  /** Requests that runs on SSH hosts wait on, by id: their answers go to those hosts. */
  private remoteAsked = new Set<string>();
  /** Opens an http or https page in the person's browser, when an MCP server asks and they agree. */
  openUrl?: (url: string) => Promise<void>;
  /**
   * Asks the person whether configuration that runs without asking may run
   * (`config-approval.ts`); without it, as in tests, it may.
   */
  approveConfig?: (found: FoundConfig[]) => Promise<boolean>;
  private approvals?: ConfigApprovals;
  /** Each conversation's background hooks, which go on past its runs (ADR 058). */
  private background = new Map<string, BackgroundHooks>();
  private waking?: NodeJS.Timeout;
  private configApprovals() {
    return (this.approvals ??= new ConfigApprovals(
      path.join(this.files.dataDir, 'agent-config-approvals.json'),
      (found) => this.approveConfig?.(found) ?? Promise.resolve(true),
    ));
  }
  /** Where a run's CLI reads configuration that can run without asking. */
  private configPlaces(run: Run, root: string): ConfigPlace[] {
    return [
      { root },
      ...(run.delegation
        ? onThisDevice(run.delegation).map((brain) => ({ root: brain.root }))
        : []),
      ...this.localFolders(run).map((folder) => ({ root: folder, added: true })),
    ];
  }
  private requests = new Map<string, PendingRequest>();
  // Who else follows a run's events, by run id: a hand-off collecting its report.
  private watchers = new Map<string, (event: AgentEvent) => void>();
  constructor(
    private files: FileService,
    private emit: (event: AgentEvent, workspaceId?: string) => void,
    private knowledge = new KnowledgeStore(files.dataDir, (ref) =>
      files.resolve(ref.scopeId, ref.path),
    ),
    private authorship = new AuthorshipStore(files.dataDir),
    private you?: YourAiService,
  ) {
    this.scratch = new SessionWork(files.dataDir);
    this.tasks = new TaskStore(files.dataDir);
    // Beside the irori agent's folder on the person's device; in a vault host's own data.
    this.workLog = new WorkLog(
      you ? logsFolder(you.defaultFolderNow()) : path.join(files.dataDir, 'logs'),
      path.join(files.dataDir, 'work-log.json'),
    );
    this.device = new DeviceIdentity(files.dataDir);
    this.accounts = new CliAccounts(files.dataDir);
    this.attachments = new AttachmentStore(files.dataDir);
    this.copies = new RunCopies(files);
    void this.attachments.prune().catch(() => {});
    void this.copies.prune().catch(() => {});
    void pruneClaudeSkills(files.dataDir, (id) => this.runs.has(id)).catch(() => {});
    // Startup cleanup must finish before a resumed conversation reuses either path.
    const live = (id: string) => !!this.conversationRun(id);
    this.foldersPruned = Promise.allSettled([
      pruneGivenSkills(files.dataDir, live),
      pruneAntigravityHookFolders(files.dataDir, live),
    ]);
    void pruneCodexRoles(files.dataDir, (id) => this.runs.has(id)).catch(() => {});
    // A lost session file stops its own run. Device write failures affect every run.
    this.conversations = new ConversationStore(
      files.dataDir,
      this.device,
      (_error, conversationId) => {
        for (const run of [...this.runs.values()]) {
          if (run.ended || (conversationId && run.conversationId !== conversationId)) continue;
          this.publish(run, 'error', historyUnsaved());
          void this.stop(run);
        }
      },
      // On the person's device, `~/irori/sessions` beside the irori agent's folder (ADR 081).
      you && sessionsFolder(you.defaultFolderNow()),
    );
  }
  /** The folder of conversations, each one JSONL file, with what runs said so far written (`irori sessions`). */
  async sessions() {
    await this.conversations.flush();
    return this.conversations.folder;
  }
  /** Whether a run of the brain's own agent is in progress, apart from your AI's holds. */
  running(scopeId: string) {
    return this.scopeRuns(scopeId).length > 0;
  }
  /**
   * Whether a run works in the vault now: its agent's own, or a task handed to its
   * agent, here or on its SSH host. What rewrites the vault's files waits for it: a
   * pull, a switch of branch, the undoing of a run (ADR 020 D5, ADR 114).
   */
  working(scopeId: string) {
    return (
      this.running(scopeId) ||
      [...this.runs.values()].some((run) => run.held?.has(scopeId)) ||
      [...this.subSessions.values()].some(
        (sub) => sub.remote && !sub.ended && sub.scopeId === scopeId,
      )
    );
  }
  /** A session's sub-sessions as its views show them, in the order they were handed. */
  private subSessionsOf(conversationId: string): SubSessionState[] {
    return [...this.subSessions.values()]
      .filter((sub) => sub.parent === conversationId)
      .map((sub) => ({
        task: sub.task,
        scopeId: sub.scopeId,
        label: sub.label,
        state: sub.ended?.state ?? (sub.asking.size ? 'waiting' : 'working'),
        ...(sub.asking.size && { requests: [...sub.asking.values()] }),
      }));
  }
  private told(conversationId: string) {
    this.subSessionsChanged?.(conversationId, this.subSessionsOf(conversationId));
  }
  /**
   * Whether the vault is in a run's reach: a run works in it, or it is handed to a run
   * of the irori agent that is in progress. What moves or removes the vault's files or
   * changes its connections waits for it, since that run was told where they are.
   */
  busy(scopeId: string) {
    return this.working(scopeId) || this.delegated.has(scopeId);
  }
  private scopeRuns(scopeId: string) {
    return [...this.runs.values()].filter((run) => run.binding.scopeId === scopeId);
  }
  /** The run in progress in a conversation, if any. */
  private conversationRun(id: string) {
    return [...this.runs.values()].find((run) => run.conversationId === id);
  }
  /**
   * The folders on this device that the run's vaults show in contents through
   * links: a vault agent's own, or those of the vaults handed to the irori agent.
   */
  private localFolders(run: Run, writable?: boolean) {
    const scopes = run.delegation
      ? onThisDevice(run.delegation).map((brain) => brain.scopeId)
      : [run.binding.scopeId];
    return scopes.flatMap((scopeId) => this.files.cloud?.localFolders?.(scopeId, writable) ?? []);
  }
  /** Whether `scopeId` is your AI's own id rather than a brain's. */
  private isYou(scopeId: string) {
    return !!this.you?.rootOf(scopeId);
  }
  /** The vault on an SSH host with this id, if it is one (ADR 061). */
  private remoteVault(scopeId: string) {
    return this.remote?.list().find((vault) => vault.scopeId === scopeId);
  }
  /**
   * The folder a run works in: a brain's root, or the irori agent's folder for
   * the run's workspace (ADR 044), the workspace on show without one.
   */
  private root(scopeId: string, workspace?: string) {
    return this.you?.rootOf(scopeId, workspace) ?? this.files.get(scopeId).root;
  }
  /** Whose conversation it is: a vault's, or the irori agent's. */
  private owner(scopeId: string): ConversationOwner {
    return conversationOwner(
      scopeId,
      this.isYou(scopeId) ? undefined : this.files.get(scopeId).name,
    );
  }
  /**
   * Whether any run is in progress, or any sub-session works with no turn of its session's
   * (ADR 114): on an SSH host it has no run here. A report that only waits to be given is not work.
   */
  get anyBusy() {
    return this.runs.size > 0 || [...this.subSessions.values()].some((sub) => !sub.ended);
  }
  /**
   * Whether a run of this CLI is in progress here with that account, the CLI's own
   * when none is named: signing it out waits for it (ADR 115). A run that has not
   * said which account it takes yet counts for each.
   */
  runningWith(agent: AgentId, account?: string) {
    return [...this.runs.values()].some(
      (run) => run.binding.agent === agent && (!run.recorded || run.account === account),
    );
  }
  /**
   * Whether an account of a CLI is being signed out of or removed, as the settings
   * say: a run does not start with it meanwhile (ADR 115).
   */
  accountHeld?: (agent: AgentId, account?: string) => boolean;
  /** An account was signed in to, signed out of or removed: its models are asked for again. */
  accountChanged(agent: AgentId, account?: string) {
    this.catalog.forget(agent, account);
  }
  /** Refuses a run that would start with an account being signed out of or removed. */
  private refuseHeld(agent: AgentId, account?: string) {
    if (!this.accountHeld?.(agent, account && account !== ownAccount ? account : undefined)) return;
    throw new AccountHeld(
      t(
        `${agentNames[agent]} はログアウトまたはアカウントの削除の途中です。終わってから実行してください。`,
        `${agentNames[agent]} is being signed out of, or its account removed. Run this when that has finished.`,
      ),
    );
  }
  /**
   * The account a conversation has before any instruction names one: the one it last
   * ran with on this device. One that is not made yet has run with none, and takes the
   * one last used where it will be kept (ADR 115 decision 12). Once made it keeps its
   * own, the CLI's own included; a file that cannot be read is a conversation made.
   */
  private async accountOf(
    agent: AgentId,
    conversationId: string,
    /** Where one that is not made yet will be kept, when no view reserved it. */
    place?: { owner: string; workspace?: string },
  ) {
    const own = await this.conversations.account(conversationId);
    if (own) return own;
    if (await this.conversations.made(conversationId).catch(() => true)) return undefined;
    place ??= this.conversations.reservedPlace(conversationId);
    return place && this.startingAccount(place.owner, agent, place.workspace);
  }
  /**
   * The account a run takes: the one its instruction names, or its conversation's.
   * One this device does not have, as after it was removed, is the CLI's own.
   */
  private async accountFor(
    input: Pick<StartRun, 'agent' | 'account'>,
    conversationId: string,
    place?: { owner: string; workspace?: string },
  ) {
    const named = input.account ?? (await this.accountOf(input.agent, conversationId, place));
    // Asked of the account as it was named: one being removed is not the CLI's own yet.
    this.refuseHeld(input.agent, named);
    if (!named || named === ownAccount) return undefined;
    const env = await this.accounts.env(input.agent, named);
    return Object.keys(env).length ? { id: named, env } : undefined;
  }
  /** Whether the account a request in the conversation would take is held, without starting one to learn it. */
  private async held(input: Pick<StartRun, 'agent' | 'account'>, conversationId: string) {
    if (!this.accountHeld) return false;
    const named = input.account ?? (await this.accountOf(input.agent, conversationId));
    return this.accountHeld(input.agent, named && named !== ownAccount ? named : undefined);
  }
  /**
   * The account a conversation that is not made yet starts with, and is shown with: the
   * one last used where it will be kept, while this device has it. With a list of
   * accounts that cannot be read it is the CLI's own, as before there was a last one.
   */
  private async startingAccount(scopeId: string, agent: AgentId, workspace?: string) {
    try {
      const last = await this.accounts.lastIn(accountPlace(scopeId, workspace), agent);
      return last && (await this.accounts.has(agent, last)) ? last : undefined;
    } catch {
      return undefined;
    }
  }
  /** Whether a hook of an ended or a running turn still runs in the background (ADR 058). */
  get hooksRunning() {
    return [...this.background.values()].some((hooks) => hooks.running);
  }
  /**
   * Stops the background hooks of an owner's conversations, of one of them, or of the irori
   * agent's in one workspace; with no owner, all. What they said starts no turn any more.
   */
  async stopHooks(scopeId?: string, conversationId?: string, workspace?: string) {
    await Promise.all(
      [...this.background].map(([id, hooks]) =>
        (scopeId === undefined || hooks.input.scopeId === scopeId) &&
        (conversationId === undefined || id === conversationId) &&
        (workspace === undefined || hooks.input.workspace === workspace)
          ? hooks.stop()
          : undefined,
      ),
    );
  }
  /** Whether a sub-session's report waits to be given to its session. */
  get reportsWaiting() {
    return this.reports.length > 0;
  }
  runningScopes() {
    return [...new Set([...this.runs.values()].map((run) => run.binding.scopeId))];
  }
  private binding(scopeId: string, agent: AgentId, workspace?: string): SessionBinding {
    return { scopeId, agent, root: this.root(scopeId, workspace) };
  }
  /**
   * The workspace whose conversations an owner's view takes: the irori agent keeps
   * a history per workspace, a vault one history wherever it is opened (ADR 017 D4).
   */
  private historyOf(scopeId: string, workspace?: string) {
    return this.isYou(scopeId) ? workspace : undefined;
  }
  /** The owner's conversations for its history list. */
  async conversationList(scopeId: string, workspace?: string): Promise<ConversationRow[]> {
    this.root(scopeId);
    const rows = await this.conversations.list(scopeId, this.historyOf(scopeId, workspace));
    if (!this.subSessions.size) return rows;
    // A session whose turn has ended still has its sub-sessions at work.
    const atWork = new Map<string, number>();
    for (const sub of this.subSessions.values())
      atWork.set(sub.parent, (atWork.get(sub.parent) ?? 0) + 1);
    return rows.map((row) =>
      atWork.has(row.id) && !isDamaged(row)
        ? { ...row, subSessionsAtWork: atWork.get(row.id) }
        : row,
    );
  }
  /** Whether the session has a sub-session at work, or one whose report is on its way. */
  private handing(conversationId: string) {
    return [...this.subSessions.values()].some((sub) => sub.parent === conversationId);
  }
  /** An id for the owner's next conversation; it is written with its first instruction. */
  createConversation(scopeId: string, agent: AgentId, workspace?: string, chosen?: string[]) {
    this.root(scopeId);
    return this.conversations.reserve(
      scopeId,
      agent,
      this.historyOf(scopeId, workspace),
      undefined,
      this.isYou(scopeId) ? chosen : undefined,
    );
  }
  /**
   * An id for the owner's next conversation as a session of a task: it works in the
   * task's Sandbox beside the sessions already there (ADR 112 decision 2). The task
   * is one this device keeps a used Sandbox of, or the one a conversation of the owner
   * begins with its first file, which then begins it for both, as with a copy. Where the
   * conversation works is settled by its first instruction, which is refused when the
   * Sandbox is not there.
   */
  async createTaskConversation(scopeId: string, agent: AgentId, task: string, workspace?: string) {
    this.root(scopeId);
    const id = task.toLowerCase();
    const used = await this.usedWork(id);
    const history = this.historyOf(scopeId, workspace);
    if (!used.length) {
      const begun = (await this.metasOf(id)).some(
        (meta) => meta.owner.id === scopeId && (!history || meta.workspace === history),
      );
      if (!begun) throw Error(noTask());
      const made = this.conversations.reserve(scopeId, agent, history, id);
      this.beforeSandbox.add(made);
      return made;
    }
    const places = await Promise.all(used.map((item) => this.placeOf(item)));
    // A vault's own agent does not work in the copy a host keeps for the person's device.
    if (places.includes('hosted')) throw Error(taskOfDevice());
    // A folder nobody is known to have worked in may be a copy of a host's: nothing joins it.
    if (!places.some(Boolean)) throw Error(workUnplaced());
    await this.taskRecord(used[0]);
    return this.conversations.reserve(scopeId, agent, history, id);
  }
  /**
   * Has a conversation that is in no task go on as a session of one, in its Sandbox (ADR
   * 112): as for a conversation begun there, that is where its own work is. One whose work
   * folder holds files, or that another conversation works beside, is a task itself.
   */
  async joinTask(scopeId: string, conversationId: string, task: string, workspace?: string) {
    await this.owned(scopeId, conversationId, workspace);
    if (this.handing(conversationId)) throw Error(subSessionsAtWork());
    const meta = await this.conversations.meta(conversationId);
    const own = meta.task ?? meta.id;
    if (meta.handedBy || (await this.usedWork(own)).length || (await this.metasOf(own)).length > 1)
      throw Error(inTask());
    const id = task.toLowerCase();
    const kept = await this.sandboxFor(
      { scopeId, centerId: meta.centerId, workspace: meta.workspace },
      id,
    );
    if (!kept || !(await sandboxUsed(kept.path))) throw Error(noTask());
    await this.taskRecord(kept);
    await this.conversations.join(meta.id, id);
    this.tasksChanged?.(this.isYou(scopeId) ? (meta.centerId ?? scopeId) : scopeId);
  }
  /** Conversations asked for beside one that had no Sandbox yet. */
  private readonly beforeSandbox = new Set<string>();
  /** Gives up the copy of an SSH host a run took out: only the run that has it does. */
  private freeWork(run: Run) {
    for (const [id, holder] of this.lent) if (holder === run.id) this.lent.delete(id);
  }
  /**
   * What kind of work a kept folder is (ADR 112 decision 5): what its record says.
   * A folder from before kinds were kept is read from what is known of it. On a
   * vault's host, one that no conversation there began and that holds nothing but
   * what a copy is laid out as is the copy kept for a device. On the person's
   * device, one in a workspace's work is the copy of the vault its conversation was
   * centred on, or work done here when it had no centre, and with that conversation
   * gone nobody knows; one anywhere else, in a vault's work folder of now or of
   * before, is work done here.
   */
  private async placeOf(item: KeptWork): Promise<string | undefined> {
    if (item.place) return item.place;
    const meta = await this.conversations.meta(item.id).catch(() => undefined);
    if (!this.you) {
      if (meta) return 'local';
      const entries = await fs.readdir(item.path, { withFileTypes: true }).catch(() => []);
      const parts = entries.filter((entry) => entry.name !== '.gitignore');
      const copy = (entry: (typeof parts)[number]) =>
        entry.isDirectory() && (entry.name === 'center' || entry.name === 'incoming');
      return parts.length && parts.every(copy) ? 'hosted' : 'local';
    }
    for (const space of this.files.list()) {
      const folder = await this.workPlace?.(space.scopeId).catch(() => undefined);
      if (folder && (await fs.realpath(folder).catch(() => undefined)) === item.base)
        return 'local';
    }
    // Only a workspace's work place ever held the copy of a vault on a host: a folder
    // anywhere else, as in a work folder a vault had before, is work done here. With no
    // workspace's work place made there is no copy; while that cannot be read, nobody knows.
    const workspaces = await this.you
      .workspaceWorkPath()
      .then((work) => fs.realpath(path.dirname(path.dirname(work))))
      .catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? '' : undefined));
    if (workspaces === undefined) return undefined;
    if (!workspaces || !item.base.startsWith(workspaces + path.sep)) return 'local';
    if (!meta) return undefined;
    return meta.centerId ? `remote:${meta.centerId}` : 'local';
  }
  /** The vault a folder of its own agent's work is of, as its conversation or its place says. */
  private async vaultOf(item: KeptWork) {
    const meta = await this.conversations.meta(item.id).catch(() => undefined);
    if (meta?.owner.kind === 'vault') return meta.owner.id;
    for (const { scopeId } of this.files.list()) {
      const folder = await this.workPlace?.(scopeId).catch(() => undefined);
      if (folder && (await fs.realpath(folder).catch(() => undefined)) === item.base)
        return scopeId;
    }
  }
  /** Where a kept folder's files are: a host's copy for a device keeps them in `center`. */
  private filesIn(item: KeptWork, place: string | undefined) {
    return place === 'hosted' ? path.join(item.path, 'center') : item.path;
  }
  /**
   * The task a kept folder is part of when it is not a task of its own (ADR 112): the
   * folder of a task handed to a vault's agent is its sub-session's, part of the task
   * of the session that handed it. Its record says so, or the conversation it began with.
   */
  private async partOf(item: KeptWork) {
    if (item.log) return item.log;
    const meta = await this.conversations.meta(item.id).catch(() => undefined);
    const task = meta && (await this.logOf(item.id, meta));
    return task && task !== item.id ? task : undefined;
  }
  /**
   * Of these folders, the used ones, each with its kind, where its files are and the
   * task it is part of when that is not its own.
   */
  private async usedOf(kept: KeptWork[]) {
    const used: UsedWork[] = [];
    for (const item of kept) {
      const place = await this.placeOf(item);
      const partOf = await this.partOf(item);
      // Known from a conversation that may be gone when a session next asks: kept from here.
      const learnt = {
        ...(place && !item.place && { place }),
        ...(partOf && !item.log && { log: partOf }),
      };
      if (Object.keys(learnt).length)
        await this.scratch
          .learn(item, learnt)
          .catch((error) => console.warn('What a work folder is was not kept', String(error)));
      const files = this.filesIn(item, place);
      // A task that began goes on with nothing in its Sandbox, as once all was taken out.
      if ((await sandboxUsed(files)) || (await this.tasks.get(item.id)))
        used.push({ item, place, files, ...(partOf && { partOf }) });
    }
    return used;
  }
  /** The used folders this device keeps under a task's id. */
  private async usedWork(id: string) {
    return (await this.usedOf(await this.scratch.find(id))).map((used) => used.item);
  }
  /** Where an instruction's work folder is, made or not, and the kind of work done there. */
  private async workAt(input: Pick<StartRun, 'scopeId' | 'centerId' | 'workspace'>) {
    const you = this.isYou(input.scopeId);
    const remote = you && input.centerId ? this.remoteVault(input.centerId) : undefined;
    const folder =
      you && (!input.centerId || remote)
        ? await this.you!.workspaceWorkPath(input.workspace)
        : await this.workPlace?.(input.centerId ?? input.scopeId);
    return {
      place: remote ? `remote:${remote.scopeId}` : 'local',
      base: folder && (await fs.realpath(folder).catch(() => undefined)),
    };
  }
  /**
   * The task a conversation's next instruction works in. One that joins a task with
   * this instruction works where the task's Sandbox is, or is refused before the
   * conversation is made, started or left to wait: sent with another centre, it is
   * not left a session of the task, and can be sent again with the task's (ADR 112
   * decision 5). From then on the folder itself keeps its kind (`SessionWork.acquire`).
   */
  private async workOf(input: StartRun, id: string) {
    const joining = await this.conversations.joining(id);
    if (!joining) return this.conversations.taskOf(id);
    // Its Sandbox is gone: unless there was none yet.
    if (!(await this.sandboxFor(input, joining)) && !this.beforeSandbox.has(id))
      throw Error(noTask());
    return joining;
  }
  /**
   * A task's Sandbox where an instruction's work is: one in another work folder, or of
   * another kind of work, is refused, and one that is nowhere is none.
   */
  private async sandboxFor(
    input: Pick<StartRun, 'scopeId' | 'centerId' | 'workspace'>,
    task: string,
  ) {
    const { base, place } = await this.workAt(input);
    const kept = base
      ? (await this.scratch.under(base)).find((item) => item.id === task)
      : undefined;
    if (!kept) {
      if ((await this.scratch.find(task)).length) throw Error(workElsewhere());
      return undefined;
    }
    const kind = await this.placeOf(kept);
    if (!kind) throw Error(workUnplaced());
    if (kind !== place) throw Error(workElsewhere());
    return kept;
  }
  /** The work folder a place's Sandboxes are in: a vault's, or for the irori agent a workspace's. */
  private async taskBase(scopeId: string, workspace?: string) {
    this.root(scopeId);
    const folder = this.isYou(scopeId)
      ? await this.you!.workspaceWorkPath(workspace)
      : await this.workPlace?.(scopeId);
    return folder && (await fs.realpath(folder).catch(() => undefined));
  }
  /** A Sandbox as a path inside its vault, where the vault shows its work folder. */
  private async sandboxPath(scopeId: string, folder: string) {
    if (this.isYou(scopeId)) return undefined;
    const inside = (root: string, prefix: string[]) =>
      within(root, folder)
        ? [...prefix, ...path.relative(root, folder).split(path.sep)].join('/')
        : undefined;
    const root = this.files.get(scopeId).root;
    const own = inside(await fs.realpath(root).catch(() => root), []);
    if (own) return own;
    // A work folder the person chose elsewhere shows in the vault's contents (ADR 045).
    const place = await this.files.cloud?.workPlace?.(scopeId).catch(() => undefined);
    return (
      place &&
      inside(await fs.realpath(place.target).catch(() => place.target), place.path.split('/'))
    );
  }
  /**
   * The record of a used work folder, made when it has none: a folder from before
   * tasks is its conversation's task, named as that conversation is.
   */
  private async taskRecord(item: KeptWork, sessions?: ConversationMeta[]) {
    const existing = await this.tasks.get(item.id);
    if (existing) return existing;
    // Asked for while the run that leaves its first file is at work: named as that run ends it.
    const beginning = [...this.runs.values()].find(
      (run) => run.scratch?.path === item.path && run.workUsed === false,
    );
    if (beginning) return this.beginTask(beginning);
    sessions ??= (await this.conversations.sessionsOf(new Set([item.id]))).get(item.id) ?? [];
    const first =
      sessions.find((meta) => meta.id === item.id) ??
      (await this.conversations.meta(item.id).catch(() => undefined)) ??
      sessions.at(-1);
    return this.named(item.id, first?.title ?? '');
  }
  /**
   * A task's name, written when it has none while a folder of it is kept: one whose
   * last folder went meanwhile is named for this answer alone, and keeps no record
   * that the next task under its id would be called by.
   */
  private async named(id: string, title: string): Promise<TaskRecord> {
    const kept = await this.scratch.whileKept(id, () => this.tasks.begin(id, title));
    return (
      kept?.record ?? {
        schemaVersion: 1,
        id,
        title: taskTitle(title) || t('無題のタスク', 'Untitled task'),
        titleSource: 'request',
        createdAt: new Date().toISOString(),
      }
    );
  }
  /**
   * Whether a run's folder held a file before the run, and what a run that found it
   * empty was asked, which names the task it begins.
   */
  private async readWork(run: Run, input: StartRun) {
    run.workUsed = await sandboxUsed(run.scratch!.path);
    if (!run.workUsed && !run.reported && !run.woken)
      run.taskAsked = handedParts(input.prompt)?.task ?? run.step?.notice ?? input.prompt;
  }
  /** Begins the task of a run that found its folder empty, named from what the run was asked. */
  private async beginTask(run: Run) {
    const title = run.taskAsked
      ? conversationTitle(run.taskAsked)
      : (await this.conversations.meta(run.conversationId!).catch(() => undefined))?.title;
    return this.named(run.scratch!.id, title ?? '');
  }
  private sessionOf(meta: ConversationMeta): TaskSession {
    return {
      id: meta.id,
      agent: meta.agent,
      title: meta.title,
      owner: meta.owner.kind,
      running: this.conversations.running(meta.id),
      archived: meta.archived,
    };
  }
  /**
   * The tasks of a vault, or for the irori agent of a workspace's work place: every
   * work folder kept there that has been used, latest first (ADR 112 decisions 2 and
   * 3). A folder from before tasks is its conversation's task, named as that is.
   */
  async taskList(scopeId: string, workspace?: string): Promise<TaskSummary[]> {
    const base = await this.taskBase(scopeId, workspace);
    if (!base) return [];
    const used = await this.usedOf(await this.scratch.under(base));
    if (!used.length) return [];
    const sessions = await this.conversations.sessionsOf(new Set(used.map(({ item }) => item.id)));
    const days = await this.scratch.days();
    const out: TaskSummary[] = [];
    for (const work of used.sort((a, b) => b.item.lastUse - a.item.lastUse))
      out.push(await this.summaryOf(scopeId, work, sessions.get(work.item.id) ?? [], days));
    return out;
  }
  private async summaryOf(
    scopeId: string,
    { item, place, files, partOf }: UsedWork,
    metas: ConversationMeta[],
    days: number,
  ): Promise<TaskSummary> {
    const record = await this.taskRecord(item, metas);
    const inVault = await this.sandboxPath(scopeId, files);
    const center = remoteCopy(place);
    const ends = item.lastUse + days * 24 * 60 * 60 * 1000;
    return {
      id: item.id,
      title: record.title,
      named: record.titleSource === 'person',
      lastUse: new Date(item.lastUse).toISOString(),
      ...(inVault && { path: inVault }),
      ...(place === 'hosted' && { hosted: true as const }),
      ...(center && { centerId: center }),
      ...(partOf && { partOf }),
      sessions: metas.map((meta) => this.sessionOf(meta)),
      ...(!item.busy &&
        !item.unsent && {
          deletesAt: new Date(ends).toISOString(),
          remindsAt: new Date(ends - remindedBefore(days)).toISOString(),
        }),
      ...(record.closedAt && { closedAt: record.closedAt }),
      ...(record.results?.length && { results: record.results }),
    };
  }
  /**
   * One task of a place as its Sandbox is kept here. For a vault on an SSH host it is the
   * copy of a task of the irori agent's sessions, which are on this device.
   */
  private async keptTask(scopeId: string, task: string, workspace?: string) {
    const id = task.toLowerCase();
    const remote = !!this.remoteVault(scopeId);
    const base = remote ? undefined : await this.taskBase(scopeId, workspace);
    for (const work of await this.usedOf(await this.scratch.find(id)))
      if (remote ? remoteCopy(work.place) === scopeId : work.item.base === base)
        return { ...work, owner: remote ? (this.you?.id ?? scopeId) : scopeId };
    throw Error(noTask());
  }
  /** Whether a task of a vault on an SSH host is the irori agent's, whose work is kept here. */
  async keepsTask(scopeId: string, task: string) {
    return this.keptTask(scopeId, task).then(
      () => true,
      () => false,
    );
  }
  private async metasOf(id: string) {
    return (await this.conversations.sessionsOf(new Set([id]))).get(id) ?? [];
  }
  /** What each session last read on its task's board, by its conversation: told once more after a restart. */
  private boardRead = new Map<string, string>();
  /**
   * Writes the page a task's sessions know each other by (ADR 112), from their
   * conversations; nothing for a task of one session. `ending` is the run that ends now.
   */
  private async taskBoard(
    id: string,
    folder: string,
    ending?: { id: string; outcome: RunOutcome | undefined },
  ) {
    const metas = (await this.metasOf(id)).filter((meta) => !meta.trashed);
    if (metas.length < 2) return undefined;
    const record = await this.tasks.get(id);
    const vault = (scopeId: string) =>
      this.remoteVault(scopeId)?.name ??
      this.files.list().find((space) => space.scopeId === scopeId)?.name;
    return writeBoard(
      folder,
      record?.title ?? metas.at(-1)!.title,
      metas.map((meta) => {
        const of = meta.owner.kind === 'vault' ? vault(meta.owner.id) : 'irori agent';
        return {
          id: meta.id,
          title: meta.title,
          agent: agentNames[meta.agent] + (of ? ` (${of})` : ''),
          updatedAt: meta.updatedAt,
          running: !!this.conversationRun(meta.id),
          ...(ending?.id === meta.id && { ending: ending.outcome ?? 'completed' }),
          events: async () => (await this.conversations.read(meta.id)).events,
        };
      }),
      (record?.results ?? []).flatMap(({ file, to, taken }) => {
        const at = taken ?? to;
        if (!at) return [];
        const place = [vault(at.scopeId), JSON.stringify(at.path)].filter(Boolean).join(': ');
        return { ...(file && { file }), place, saved: !!taken };
      }),
    );
  }
  /** Tells a run where its task's board is, and whether it says something new. */
  private async openBoard(run: Run) {
    const id = run.conversationId!;
    const board = await this.taskBoard(run.scratch!.id, run.scratch!.path).catch((error) => {
      console.warn('The task board could not be written', String(error));
      return undefined;
    });
    if (!board) return;
    run.sharedWork = { board: board.file, notes: board.notes(id) };
    const others = board.others(id);
    if (this.boardRead.get(id) === others || run.closing) return;
    run.boardNews = true;
    this.boardRead.set(id, others);
  }
  /** A task with what its Sandbox holds now. */
  async taskSandbox(scopeId: string, task: string, workspace?: string): Promise<TaskSandbox> {
    const kept = await this.keptTask(scopeId, task, workspace);
    const metas = await this.metasOf(kept.item.id);
    return {
      task: await this.summaryOf(kept.owner, kept, metas, await this.scratch.days()),
      ...(await sandboxFiles(kept.files)),
    };
  }
  /** A file of a Sandbox, as far as `limit` bytes: for one that no vault shows. */
  async taskFileBytes(scopeId: string, task: string, file: string, workspace?: string) {
    const kept = await this.keptTask(scopeId, task, workspace);
    const entry = await sandboxEntry(kept.files, file);
    if (entry.directory || (await fs.stat(entry.path)).size > taskFileLimit)
      throw Error(t('このファイルは表示できません。', 'This file cannot be shown.'));
    return new Uint8Array(await fs.readFile(entry.path));
  }
  /** Tells each place a kept task is listed in that it changed. */
  private taskTold({ owner, place }: { owner: string; place?: string }) {
    this.tasksChanged?.(owner);
    const center = remoteCopy(place);
    if (center) this.tasksChanged?.(center);
  }
  /**
   * Changes a Sandbox's files. The copy of a vault on an SSH host is brought here and given
   * back as for a run, so that both sides hold the same files afterwards.
   */
  private async changeSandbox<T>(
    { item, place, files }: UsedWork,
    act: (folder: string) => Promise<T>,
  ): Promise<T> {
    const vault = remoteCopy(place);
    if (!vault) return act(files);
    if (this.lent.has(item.id)) throw Error(taskLent());
    const turn = randomUUID();
    this.lent.set(item.id, turn);
    try {
      const scratch = await this.scratch.acquire(item.base, item.id, { place });
      try {
        const giveBack = await checkoutWork(this.remote!, vault, item.id, scratch);
        try {
          return await act(scratch.path);
        } finally {
          await giveBack();
        }
      } finally {
        await scratch.release();
      }
    } finally {
      this.lent.delete(item.id);
    }
  }
  /**
   * Saves a file or folder at a place in a vault, under the first free name there, and says
   * where it went. What holds the vaults' files gives it.
   */
  saveResult?: (source: string, to: ResultPlace) => Promise<ResultPlace>;
  /** The folders connected to a vault's Contents that can be changed; none said for a vault elsewhere. */
  connectedFolders?: (scopeId: string) => Promise<string[] | undefined>;
  /** Moves a file or folder out of a Sandbox, as the person asks (ADR 113 decision 10). */
  async takeOut(
    scopeId: string,
    task: string,
    file: string,
    to: ResultPlace,
    workspace?: string,
  ): Promise<ResultPlace> {
    const kept = await this.keptTask(scopeId, task, workspace);
    const placed = await this.changeSandbox(kept, async (folder) => {
      const source = await sandboxEntry(folder, file);
      if (!this.saveResult) throw Error('Saving a result is not available here.');
      const held = await heldDigest(source.path);
      const saved = await this.saveResult(source.path, to);
      await removeTaken(source.path, folder, held);
      return saved;
    });
    await this.noteTaken(scopeId, kept.item, { file, to: placed, by: 'person' });
    this.taskTold(kept);
    return placed;
  }
  /**
   * What of a vault's Sandbox was saved on another computer leaves it, as `takeOut` does here.
   * `saved` is the digest of what was saved there.
   */
  async tookOut(scopeId: string, task: string, file: string, to: ResultPlace, saved: string) {
    const kept = await this.keptTask(scopeId, task);
    await this.changeSandbox(kept, async (folder) =>
      removeTaken((await sandboxEntry(folder, file)).path, folder, saved),
    );
    await this.noteTaken(scopeId, kept.item, { file, to, by: 'person' });
    this.taskTold(kept);
  }
  private vaultNamed(scopeId: string) {
    const space =
      this.files.list().find((item) => item.scopeId === scopeId) ?? this.remoteVault(scopeId);
    return space && loggedName(space.name);
  }
  /** A place as the log names it, with the vault's name when that is known. */
  private loggedPlace({ scopeId, path }: ResultPlace) {
    const vault = this.vaultNamed(scopeId);
    return { scopeId, ...(vault && { vault }), path };
  }
  /** Writes down with the task and in its log that a result left the Sandbox. */
  private async noteTaken(
    scopeId: string,
    item: KeptWork,
    { file, to, by }: { file?: string; to: ResultPlace; by: 'person' | 'agent' },
  ) {
    const at = new Date().toISOString();
    await this.taskRecord(item);
    await this.tasks.result(item.id, { ...(file && { file }), taken: { ...to, at } });
    await this.log(scopeId, await this.logIdOf(item), {
      type: 'taken-out',
      at,
      by,
      ...(file && { file }),
      to: this.loggedPlace(to),
    });
  }
  /** Counts a Sandbox's days from now. */
  async extendTask(scopeId: string, task: string, workspace?: string) {
    const kept = await this.keptTask(scopeId, task, workspace);
    const vault = remoteCopy(kept.place);
    // The host's copy has a time of its own, which a look at it begins anew.
    if (vault && !this.lent.has(kept.item.id)) {
      const { token } = await this.remote!.openWork(vault, kept.item.id);
      await this.remote!.closeWork(vault, token);
    }
    await this.scratch.touch(kept.item.id);
    this.taskTold(kept);
  }
  /** Deletes a Sandbox at once, and with it the task; its conversations and its log stay. */
  async deleteSandbox(scopeId: string, task: string, workspace?: string) {
    const kept = await this.keptTask(scopeId, task, workspace);
    if (kept.item.busy || this.lent.has(kept.item.id)) throw Error(workInUse());
    const vault = remoteCopy(kept.place);
    if (vault) await this.remote!.removeWork(vault, kept.item.id);
    await this.scratch.remove(kept.item.id, this.going, kept.item.path);
    this.taskTold(kept);
  }
  /** What was done for a task, from the log on this device. */
  async taskLog(scopeId: string, task: string, workspace?: string): Promise<TaskLog> {
    const id = await this.keptTask(scopeId, task, workspace).then(
      (kept) => this.logIdOf(kept.item),
      // Once its Sandbox is gone, and for a vault on an SSH host, the log is by the task's id.
      () => task.toLowerCase(),
    );
    const file = await this.workLog.fileOf(id);
    return { ...(await this.workLog.read(id)), ...(file && { file }) };
  }
  /** The vaults an irori agent's turn that irori starts is handed: those of its workspace. */
  workspaceVaults?: (workspace: string) => Promise<string[]>;
  /**
   * Asks the task's latest session one of the closing questions (ADR 112 decision 6), and
   * answers with the run once it has ended; nothing when no session can take it now.
   */
  private async askSession(kept: UsedWork, prompt: string) {
    const metas = (await this.metasOf(kept.item.id)).filter((item) => !item.trashed);
    const meta = metas.find((item) => !item.archived) ?? metas[0];
    if (!meta || this.conversationRun(meta.id) || !this.startable()) return undefined;
    const you = meta.owner.kind === 'irori-agent';
    const vaults = you && meta.workspace ? await this.workspaceVaults?.(meta.workspace) : undefined;
    const brains = vaults?.filter(
      (scopeId) =>
        this.remoteVault(scopeId) || this.files.list().some((s) => s.scopeId === scopeId),
    );
    const runId = this.start(
      {
        scopeId: meta.owner.id,
        agent: meta.agent,
        conversationId: meta.id,
        prompt,
        ...(meta.access && { access: meta.access }),
        ...(meta.model && { model: meta.model }),
        ...(meta.effort && { effort: meta.effort }),
        ...(you && meta.workspace && { workspace: meta.workspace }),
        ...(brains && { brains }),
        ...(meta.centerId && { centerId: meta.centerId }),
      },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      // Like a hook's words: irori's, which no person sent and no one is counted for.
      [],
    );
    const run = this.runs.get(runId)!;
    run.closing = true;
    await run.accepted;
    await run.closed;
    return { conversation: meta.id, reply: run.cancelled ? '' : run.reply.toString().trim() };
  }
  /** Asks the task's agent where what is left in the Sandbox should go. */
  async proposeDestinations(scopeId: string, task: string, workspace?: string) {
    const kept = await this.keptTask(scopeId, task, workspace);
    const record = await this.taskRecord(kept.item);
    const named = (record.results ?? []).flatMap(({ file, to }) => (to && file) || []);
    const { files } = await sandboxFiles(kept.files);
    // What stands at the top is asked about, a folder as one: an agent can name what is in it.
    const open = files
      .filter(({ path }) => !path.includes('/'))
      .filter(({ path }) => !named.some((file) => `${file}/`.startsWith(`${path}/`)))
      .map(({ path, directory }) => (directory ? `${path}/` : path));
    if (open.length) await this.askSession(kept, askDestinations(open.slice(0, 100)));
  }
  /**
   * Closes a task (ADR 112 decision 6). Its Sandbox stays until its time. Its agent then
   * sums the task up for the log, which the person does not wait for.
   */
  async closeTask(scopeId: string, task: string, workspace?: string) {
    const kept = await this.keptTask(scopeId, task, workspace);
    await this.taskRecord(kept.item);
    if (!(await this.tasks.setClosed(kept.item.id, true))) return;
    const log = await this.logIdOf(kept.item);
    await this.log(scopeId, log, { type: 'closed', at: new Date().toISOString() });
    this.taskTold(kept);
    void this.summarize(scopeId, kept, log).catch((error) =>
      console.warn('A closed task was not summed up', String(error)),
    );
  }
  private async summarize(scopeId: string, kept: UsedWork, log: string) {
    // A vault's SSH host has sent its log on: its session knows what it did.
    const entries = this.sendLog ? '' : await this.workLog.text(log, closingLogLimit);
    const board = await this.taskBoard(kept.item.id, kept.files).catch(() => undefined);
    const answer = await this.askSession(
      kept,
      askSummary(entries, board && clipStart(board.text, closingLogLimit)),
    );
    if (!answer?.reply) return;
    await this.log(scopeId, log, {
      type: 'summary',
      at: new Date().toISOString(),
      session: answer.conversation,
      text: loggedSummary(answer.reply),
    });
  }
  /**
   * `irori destination`: the agent names where a result will go (ADR 112 decision 4). It is
   * kept with the task, which begins with it, and said in the log.
   */
  private async nameDestination(run: Run, words: string[]) {
    const scratch = run.scratch;
    if (!scratch) throw Error(destinationUsage);
    const at = words.findIndex((word) => word === '--vault' || word.startsWith('--vault='));
    const inline = at >= 0 && words[at].startsWith('--vault=') ? words[at].slice(8) : undefined;
    const vaultName = at < 0 ? undefined : (inline ?? words[at + 1]);
    const [file, target, ...rest] =
      at < 0 ? words : [...words.slice(0, at), ...words.slice(at + (inline === undefined ? 2 : 1))];
    if (!file?.trim() || !target?.trim() || rest.length || (at >= 0 && !vaultName?.trim()))
      throw Error(destinationUsage);
    const name = insideSandbox(scratch.path, file);
    const vaults = this.isYou(run.binding.scopeId)
      ? (run.delegation?.brains ?? []).map(({ scopeId }) => scopeId)
      : [run.binding.scopeId];
    const spaces = [...this.files.list(), ...(this.remote?.list() ?? [])].filter((space) =>
      vaults.includes(space.scopeId),
    );
    const posix = target.replaceAll('\\', '/');
    const rooted = (space: { root: string }) => {
      const root = space.root.replaceAll('\\', '/');
      return posix.startsWith(`${root}/`) ? posix.slice(root.length + 1) : undefined;
    };
    const absolute = path.posix.isAbsolute(posix) || path.win32.isAbsolute(target);
    const space = vaultName
      ? spaces.find((item) => item.name === vaultName.trim())
      : absolute
        ? spaces.find((item) => rooted(item) !== undefined)
        : (spaces.find((item) => item.scopeId === run.input.centerId) ??
          (spaces.length === 1 ? spaces[0] : undefined));
    if (!space)
      throw Error(
        absolute || vaultName
          ? `${JSON.stringify(vaultName ?? target)} is not in a vault handed to this request.`
          : `Name the vault: ${destinationUsage}`,
      );
    const wanted = path.posix.normalize(absolute ? (rooted(space) ?? '') : posix);
    const called = path.posix.basename(name);
    // A folder that is there already is where the result goes, written with a slash or not,
    // unless it is the result itself, saved there first and named afterwards.
    const into =
      wanted.endsWith('/') ||
      (path.posix.basename(wanted) !== called &&
        !(await fs.stat(path.join(scratch.path, name)).catch(() => undefined))?.isDirectory() &&
        (await this.isFolder(space.scopeId, wanted)));
    const inVault = into ? path.posix.join(wanted, called) : wanted;
    const layer = /^\.\.?(\/|$)/.test(inVault) ? 'hidden' : classify(space, inVault);
    if (
      (layer !== 'Knowledge_Base' && layer !== 'contents') ||
      inVault.split('/').includes(sessionWorkNamespace)
    )
      throw Error(
        `${JSON.stringify(target)} is not a place in the knowledge or the contents of ${space.name}.`,
      );
    const to = { scopeId: space.scopeId, path: inVault };
    const connected = await this.connectedFolders?.(space.scopeId);
    if (connected && !keepsResult(space, inVault, connected))
      throw Error(destinationUnconnected(target, space.name, connected));
    if (!(await this.tasks.get(scratch.id))) await this.beginTask(run);
    await this.tasks.result(scratch.id, { file: name, to });
    await this.log(run.binding.scopeId, scratch.log, {
      type: 'destination',
      at: new Date().toISOString(),
      session: run.conversationId!,
      file: name,
      to: this.loggedPlace(to),
    });
    this.tasksChanged?.(
      this.isYou(run.binding.scopeId)
        ? (run.input.centerId ?? run.binding.scopeId)
        : run.binding.scopeId,
    );
    return destinationNamed(name, space.name, inVault);
  }
  /** Whether a place in a vault is a folder that is there. */
  private async isFolder(scopeId: string, at: string) {
    if (this.remoteVault(scopeId))
      return (await this.remote!.entries(scopeId, parentPath(at)).catch((): Entry[] => [])).some(
        (entry) => entry.directory && entry.path === at,
      );
    const space = this.files.list().find((item) => item.scopeId === scopeId);
    const info = space && (await fs.stat(path.join(space.root, at)).catch(() => undefined));
    return !!info?.isDirectory();
  }
  /**
   * Whether a file or folder came to a place, or changed there, since a time. What a command
   * of a run made in a folder that is not a repository is in no list of its changes.
   */
  private async placedSince({ scopeId, path: at }: ResultPlace, since: number) {
    const space = this.files.list().find((item) => item.scopeId === scopeId);
    const info = space && (await fs.lstat(path.join(space.root, at)).catch(() => undefined));
    // A file system may keep its times to the second.
    return !!info && Math.max(info.ctimeMs, info.mtimeMs) >= since - 1000;
  }
  /**
   * The results a run saved where its task said they would go: each is taken out of the
   * Sandbox by that. Seen by what the run changed and what is there, and for a place on an SSH host by asking it.
   */
  private async noteSaved(run: Run, changes: RunChange[]) {
    const id = run.scratch?.id;
    const record = id && (await this.tasks.get(id));
    const waiting = record ? (record.results ?? []).filter(({ to, taken }) => to && !taken) : [];
    if (!id || !waiting.length) return;
    const kept = (await this.scratch.find(id))[0];
    if (!kept) return;
    for (const { file, to } of waiting as { file?: string; to: ResultPlace }[]) {
      const far = this.remoteVault(to.scopeId);
      const saved = far
        ? (
            await this.remote!.checkResults(to.scopeId, [`${far.root}/${to.path}`]).catch(
              () => undefined,
            )
          )?.saved
        : changes.some(
            (change) =>
              change.kind !== 'deleted' &&
              change.scopeId === to.scopeId &&
              (change.path === to.path || change.path.startsWith(`${to.path}/`)),
          ) || (await this.placedSince(to, run.since));
      if (saved)
        await this.noteTaken(run.binding.scopeId, kept, { ...(file && { file }), to, by: 'agent' });
    }
  }
  /**
   * The tasks of a place as its views list them: without the sessions in the trash, and
   * without a task whose every session is there.
   */
  async listedTasks(tasks: Promise<TaskSummary[]>): Promise<TaskSummary[]> {
    return (await tasks).flatMap((task) => {
      const sessions = task.sessions.filter(({ id }) => !this.conversations.inTrash(id));
      return task.sessions.length && !sessions.length ? [] : [{ ...task, sessions }];
    });
  }
  /**
   * Tasks an SSH host listed, with what this device keeps of the copies the host holds
   * for it: the irori agent's conversations are here, and so is the task's one name.
   * What the host answered is read as a list of tasks and as nothing else.
   */
  async withOwnSessions(answer: unknown): Promise<TaskSummary[]> {
    // A host names the session that handed a task by its conversation, which is kept
    // here: the task that conversation is in is known on this device alone.
    const tasks = await Promise.all(
      taskSummaries.parse(answer).map(async (task) => {
        const handing = task.partOf;
        if (!handing) return task;
        const joined = await this.conversations.taskOf(handing).catch(() => undefined);
        return { ...task, partOf: joined ?? handing };
      }),
    );
    const bare = tasks.filter((task) => !task.sessions.length);
    if (!bare.length) return tasks;
    const sessions = await this.conversations.sessionsOf(new Set(bare.map((task) => task.id)));
    return Promise.all(
      tasks.map(async (task) => {
        if (task.sessions.length) return task;
        const metas = sessions.get(task.id) ?? [];
        const own = task.hosted ? await this.tasks.get(task.id) : undefined;
        return {
          ...task,
          ...(own && {
            title: own.title,
            named: own.titleSource === 'person',
            ...(own.closedAt && { closedAt: own.closedAt }),
            ...(own.results?.length && { results: own.results }),
          }),
          sessions: metas.map((meta) => this.sessionOf(meta)),
        };
      }),
    );
  }
  /** A task an SSH host answered with, with what this device keeps of it (`withOwnSessions`). */
  async withOwnTask(answer: unknown): Promise<TaskSandbox> {
    const sandbox = taskSandbox.parse(answer);
    const [task] = await this.withOwnSessions([sandbox.task]);
    return { ...sandbox, task };
  }
  /** The name the person gives a task of this place. */
  async renameTask(scopeId: string, task: string, title: string, workspace?: string) {
    const base = await this.taskBase(scopeId, workspace);
    const kept = base ? await this.scratch.under(base) : [];
    const item = kept.find((item) => item.id === task.toLowerCase());
    if (!item) throw Error(noTask());
    const name = conversationName.parse(title);
    // Not for a task whose Sandbox went meanwhile.
    if (!(await this.scratch.whileKept(task, () => this.tasks.rename(task, name))))
      throw Error(noTask());
    this.tasksChanged?.(scopeId);
    // A copy of a vault on an SSH host is listed with that vault too.
    const center = remoteCopy(await this.placeOf(item));
    if (center) this.tasksChanged?.(center);
  }
  /**
   * Names a task of a vault on an SSH host when its name is kept here: one this
   * device keeps a name or a work folder of, whose sessions are the irori agent's.
   * False for the host's own.
   */
  async renameKept(scopeId: string, task: string, title: string) {
    if (!(await this.tasks.get(task)) && !(await this.scratch.find(task)).length) return false;
    await this.tasks.rename(task, conversationName.parse(title));
    this.tasksChanged?.(scopeId);
    // The workspace's list shows the same task, as the irori agent's.
    const you = this.you?.id;
    if (you) this.tasksChanged?.(you);
    return true;
  }
  /**
   * A task begins when its Sandbox first holds a file, named from the request that
   * left it (ADR 112 decision 3): a session that only answers has none. Read as the
   * run ends. A folder that held files before the run is from before tasks, and is
   * named as its conversation is.
   */
  private async noteTask(run: Run, input: StartRun) {
    const scratch = run.scratch;
    if (!scratch || !(await sandboxUsed(scratch.path))) return;
    if (run.workUsed)
      await this.taskRecord({
        id: scratch.id,
        base: path.dirname(path.dirname(scratch.path)),
        path: scratch.path,
        lastUse: Date.now(),
      });
    else await this.beginTask(run);
    const place = this.isYou(input.scopeId) ? (input.centerId ?? input.scopeId) : input.scopeId;
    this.tasksChanged?.(place);
  }
  /**
   * The log the facts of a work folder are in: its task's, or for a task handed to a
   * vault's agent that of the session that handed it. `meta` is of the conversation
   * the folder began with, which says so for every session that works there.
   */
  private async logOf(sandbox: string, meta?: Pick<ConversationMeta, 'handedBy'>) {
    const parent = meta?.handedBy?.conversationId;
    if (!parent) return sandbox;
    return (await this.conversations.taskOf(parent).catch(() => undefined)) ?? parent;
  }
  /**
   * Names the conversation as its CLI names the session (ADR 118). Claude Code alone
   * names its own; with the others the first line of the first instruction stays.
   */
  private async nameSession(run: Run) {
    if (run.binding.agent !== 'claude' || !run.nativeHandle) return;
    const folder = accountFolderVariables.claude;
    const title = await claudeTitle(
      run.accountEnv?.[folder] ?? process.env[folder] ?? path.join(os.homedir(), '.claude'),
      run.nativeHandle,
    );
    if (title) await this.conversations.nameFromCli(run.conversationId!, loggedName(title));
  }
  /**
   * A run's entry in the work log (ADR 112 decision 9): who was asked what, how it
   * ended, what it is seen to have changed outside its work folder, and what that
   * folder holds. A task handed to a vault's agent is logged with the session that
   * handed it.
   */
  private async logRun(
    run: Run,
    input: StartRun,
    outcome: NonNullable<AgentEvent['outcome']>,
    changes: RunChange[],
  ) {
    const outside = changes.filter(
      (change) => !change.path.split('/').includes(sessionWorkNamespace),
    );
    const held = run.scratch ? await listedFiles(run.scratch.path) : { files: [] };
    const meta = await this.conversations.meta(run.conversationId!);
    // Where its folder says: a session that joined a handed task is logged with it.
    const task = run.scratch?.log ?? (await this.logOf(run.sandbox ?? meta.id, meta));
    const report = run.reported ? reportParts(input.prompt) : undefined;
    const asked =
      report?.report ?? (report ? undefined : handedParts(input.prompt)?.task) ?? input.prompt;
    const origin = run.step
      ? ('routine' as const)
      : run.reported
        ? ('report' as const)
        : run.woken
          ? ('hook' as const)
          : handed(run)
            ? ('hand-off' as const)
            : undefined;
    const more = {
      ...(outside.length > loggedFileLimit && { changes: outside.length - loggedFileLimit }),
      ...(held.more && { sandbox: held.more }),
    };
    // A log is headed with what the conversation it is named by is called, whichever
    // session's run begins it: a vault agent's run often ends before the session's own.
    const named =
      task === meta.id ? meta : await this.conversations.meta(task).catch(() => undefined);
    const heading = (named && loggedName(named.title)) || undefined;
    const entry: RunLogEntry = {
      type: 'run',
      at: new Date().toISOString(),
      runId: run.id,
      session: {
        id: meta.id,
        title: loggedName(meta.title),
        agent: meta.agent,
        model: meta.model,
        owner: {
          kind: meta.owner.kind,
          id: meta.owner.id,
          name: loggedName(meta.owner.name),
        },
        ...(meta.workspace && { workspace: meta.workspace }),
      },
      ...(origin && { origin }),
      ...loggedRequest(asked),
      outcome,
      changes: outside
        .slice(0, loggedFileLimit)
        .map((change) => ({ ...this.loggedPlace(change), kind: change.kind })),
      ...(held.files.length && { sandbox: held.files }),
      ...(Object.keys(more).length && { more }),
    };
    await this.log(input.scopeId, task, entry, heading);
  }
  renameConversation(id: string, title: string) {
    return this.conversations.rename(id, title);
  }
  pinConversation(id: string, pinned: boolean) {
    return this.conversations.pin(id, pinned);
  }
  /** Failures a later run of the same routine step settled (ADR 106). */
  settleConversations(ids: string[]) {
    return Promise.all(ids.map((id) => this.conversations.settle(id)));
  }
  setConversationClosed(id: string, closed: boolean) {
    return this.conversations.setClosed(id, closed);
  }
  archiveConversation(id: string, archived: boolean) {
    return this.conversations.archive(id, archived);
  }
  /** Refuses while the conversation, or a sub-session of it, is at work or has more to do. */
  private rested(id: string) {
    if ([...this.runs.values()].some((run) => run.conversationId === id) || this.handing(id))
      throw Error(stopFirst());
    this.conversations.rested(id);
  }
  /**
   * Puts a conversation in the trash, or takes it out again (ADR 113), with the
   * sub-sessions of it that are kept here.
   */
  async trashConversation(id: string, trashed: boolean) {
    const ids = [id, ...(await this.conversations.handedFrom(id))];
    if (trashed) for (const each of ids) this.rested(each);
    const at = trashed ? new Date().toISOString() : undefined;
    for (const each of ids) {
      if (trashed) await this.background.get(each)?.stop();
      await this.conversations.trash(each, at);
    }
  }
  /** Deletes for good: out of the trash, with the sub-sessions of it that are there too. */
  async deleteConversation(id: string) {
    const trashed = (await this.conversations.meta(id).catch(() => undefined))?.trashed;
    const subs = trashed ? await this.conversations.handedFrom(id) : [];
    const ids = [id, ...subs.filter((sub) => this.conversations.inTrash(sub))];
    for (const each of ids) this.rested(each);
    if (trashed) await this.deleteSandboxesOf(ids);
    for (const each of ids) {
      await this.background.get(each)?.stop();
      await this.conversations.remove(each);
      await this.attachments.removeConversation(each);
      await this.copies.removeConversation(each);
      this.background.delete(each);
    }
  }
  /**
   * Deletes the Sandbox of each task these conversations are the last sessions of: a task
   * in the trash takes its Sandbox with it when it goes for good (ADR 113). The log and
   * the results taken out stay. One that cannot go now is left to the cleanup.
   */
  private async deleteSandboxesOf(ids: string[]) {
    const tasks = new Set(
      await Promise.all(ids.map(async (id) => (await this.conversations.taskOf(id)) ?? id)),
    );
    const sessions = await this.conversations.sessionsOf(tasks);
    for (const task of tasks)
      if (sessions.get(task)?.every((meta) => ids.includes(meta.id)))
        await this.removeWork(task).catch((error) =>
          console.warn('A Sandbox was not deleted', String(error)),
        );
  }
  /** Removes every work folder kept under an id, a host's copy first, but none it still lacks. */
  private async removeWork(id: string) {
    const kept = await this.scratch.find(id);
    if (kept.some((item) => item.unsent)) return;
    for (const item of kept) {
      const vault = remoteCopy(await this.placeOf(item));
      if (vault) await this.remote!.removeWork(vault, id);
    }
    await this.scratch.remove(id, this.going);
  }
  /** Deletes for good the conversations that have been in the trash for its days. */
  private async emptyTrash() {
    const before = new Date(Date.now() - trashDays * 24 * 60 * 60 * 1000).toISOString();
    for (const id of await this.conversations.trashedBefore(before))
      await this.deleteConversation(id).catch((error) =>
        console.warn('A conversation stayed in the trash', String(error)),
      );
  }
  /**
   * Every conversation and task kept here, those in the archive and the trash too, for
   * the home (ADR 113 decision 4): of all vaults and workspaces, or of one vault.
   */
  async homeSessions(scopeId?: string): Promise<HomeSessions> {
    if (scopeId) this.root(scopeId);
    // Who waits for the person: a run that asked, and the session that handed a task that asks.
    const waiting = new Set<string | undefined>();
    for (const { run } of this.requests.values()) waiting.add(run.conversationId);
    for (const run of this.runs.values()) if (run.forwarded?.size) waiting.add(run.conversationId);
    const sessions = (await this.conversations.everywhere(scopeId)).map(({ meta, row }) => {
      // Neither is shown there, and thousands of rows are sent at a time.
      const { request: _request, notes: _notes, ...shown } = row;
      const vaults =
        meta.owner.kind === 'vault'
          ? [meta.owner.id]
          : [
              ...new Set([
                ...(meta.chosen ?? []),
                ...(meta.centerId ? [meta.centerId] : []),
                ...meta.vaults,
              ]),
            ];
      return {
        ...shown,
        scopeId: meta.owner.id,
        vaults,
        ...(meta.owner.kind === 'irori-agent' && { irori: true as const }),
        ...(meta.workspace && { workspace: meta.workspace }),
        ...(meta.trashed && { trashed: meta.trashed }),
        ...(waiting.has(meta.id) && { waiting: true as const }),
      };
    });
    return { sessions, tasks: await this.homeTasks(sessions, scopeId) };
  }
  /** The tasks of every place that has one, or of one vault. */
  private async homeTasks(sessions: HomeSession[], scopeId?: string) {
    const you = this.you?.id;
    const places: { scopeId: string; workspace?: string }[] = scopeId
      ? [{ scopeId }]
      : [
          ...this.files.list().map((space) => ({ scopeId: space.scopeId })),
          ...[...new Set(sessions.flatMap((row) => (row.irori ? [row.workspace] : [])))].map(
            (workspace) => ({ scopeId: you!, ...(workspace && { workspace }) }),
          ),
        ];
    // Few work folders hold anything at a time: the others are not read.
    const used = new Set((await this.scratch.all()).map((item) => item.base));
    const tasks: HomeTask[] = [];
    for (const place of places) {
      const base = await this.taskBase(place.scopeId, place.workspace).catch(() => undefined);
      if (!base || !used.has(base)) continue;
      for (const task of await this.taskList(place.scopeId, place.workspace))
        if (!tasks.some((known) => known.id === task.id)) tasks.push({ ...task, ...place });
    }
    return tasks;
  }
  runFiles(scopeId: string, runId: string) {
    return this.copies.list(scopeId, runId);
  }
  /** Takes back what a run changed, or puts it there again; `changed` hears each vault. */
  async putRunFiles(
    scopeId: string,
    runId: string,
    side: RunSide,
    changed: (scopeId: string) => void,
  ) {
    const scopes = await this.copies.scopes(scopeId, runId);
    if (scopes.some((scope) => this.working(scope)))
      throw Error(
        t(
          'この vault の実行が終わってから行ってください。',
          "Do this after this vault's run finishes.",
        ),
      );
    const put = this.copies.put(scopeId, runId, side);
    const settled = put.then(
      () => {},
      () => {},
    );
    this.puts.add(settled);
    try {
      await put;
    } finally {
      this.puts.delete(settled);
      scopes.forEach(changed);
    }
  }
  /**
   * A conversation and the requests its run is waiting on now. A request is kept
   * only as status text in the history, so a view opened while it waits takes the
   * live one from here. Without an id, the owner's conversation on show: the one
   * running, the one queued longest, or its latest with this CLI.
   */
  async conversation(
    scopeId: string,
    agent: AgentId,
    id?: string,
    workspace?: string,
  ): Promise<Conversation> {
    this.root(scopeId);
    const history = this.historyOf(scopeId, workspace);
    // A named irori agent conversation opens only in its own workspace (ADR 017 D4).
    if (
      id &&
      workspace !== undefined &&
      this.isYou(scopeId) &&
      !(await this.conversations.belongs(id, history))
    )
      throw Error(otherWorkspace());
    id ??= await this.conversations.current(scopeId, agent, history);
    const pending = await this.conversations.pending(scopeId, history);
    const reserved = id && this.conversations.reservation(id);
    if (!id || reserved) {
      if (reserved && reserved.owner !== scopeId) throw Error(notYours());
      const account = await this.startingAccount(scopeId, agent, history);
      return {
        id,
        events: [],
        queued: [],
        pending,
        earlier: 0,
        damaged: 0,
        session: { state: 'empty' },
        ...(account && { account }),
      };
    }
    const value = await this.conversations.read(id);
    if (value.meta.owner.id !== scopeId) throw Error(notYours());
    const native = await this.conversations.native(id).catch(() => undefined);
    const account = await this.conversations.account(id).catch(() => undefined);
    const active = value.activeRunId ? this.runs.get(value.activeRunId) : undefined;
    const requests = [
      ...[...this.requests.values()]
        .filter(({ run }) => run.conversationId === id && run.id === value.activeRunId)
        .flatMap(({ event }) => event ?? []),
      // A hand-off's requests show with the irori agent's run that handed it.
      ...(active?.conversationId === id ? (active.forwarded?.values() ?? []) : []),
    ];
    return {
      id,
      summary: this.conversations.summary(value.meta),
      events: value.events.map(readable),
      queued: value.queued,
      pending,
      earlier: value.earlier,
      ...(value.earlierSteps > 0 && { earlierSteps: value.earlierSteps }),
      damaged: value.damaged,
      activeRunId: value.activeRunId,
      requests,
      session: native?.entry ? { state: 'saved', access: native.entry.access } : { state: 'empty' },
      access: value.meta.access ?? native?.entry?.access,
      ...(account && { account }),
      ...(this.isYou(scopeId) && { subSessions: this.subSessionsOf(id) }),
      ...(this.background.get(id)?.running && { hooksRunning: true as const }),
    };
  }
  /** Where an instruction that names no conversation goes: the owner's latest with this CLI, or a new one. */
  private async placement(input: StartRun) {
    const placement: Placement = {
      owner: this.owner(input.scopeId),
      agent: input.agent,
      workspace: this.historyOf(input.scopeId, input.workspace),
    };
    if (input.conversationId) return { id: input.conversationId, placement };
    const latest = await this.conversations.latest(input.scopeId, input.agent, placement.workspace);
    return { id: latest ?? randomUUID(), placement: { ...placement, create: !latest } };
  }
  private async resolveCenter(input: StartRun, id: string) {
    const you = this.isYou(input.scopeId);
    if (you && !input.centerId) input.centerId = await this.conversations.centerOf(id);
    // A session begun with vaults the person chose is handed those alone (ADR 113).
    const chosen = you && (await this.conversations.meta(id).catch(() => undefined))?.chosen;
    if (chosen) input.brains = input.brains?.filter((scopeId) => chosen.includes(scopeId));
    const { centerId, workspace, brains } = input;
    if (!centerId) return;
    if (
      !you ||
      !workspace ||
      !brains?.includes(centerId) ||
      !(await this.workspaceContains?.(workspace, centerId))
    )
      throw Error(
        t(
          '作業の中心に指定した vault はこのワークスペースで使えません。',
          'The selected work center is unavailable in this workspace.',
        ),
      );
    if (!this.remoteVault(centerId)) this.files.get(centerId);
  }
  async queueMessage(input: StartRun) {
    input = startInput.parse(input);
    input = { ...input, access: this.accessOf(input.scopeId, input.agent, input.access) };
    this.root(input.scopeId);
    if (this.isYou(input.scopeId)) refuseYourMaterials(input);
    const { id, placement } = await this.placement(input);
    await this.resolveCenter(input, id);
    await this.workOf(input, id);
    await this.attachments.claim(input.attachments, id);
    return this.conversations.enqueue(id, placement, input);
  }
  removeQueued(conversationId: string, id: string) {
    return this.conversations.removeQueued(conversationId, id);
  }
  /**
   * Starts the oldest queued instruction of one of the owner's conversations
   * that is not running: of `conversationId` alone when it is given. When it only
   * `follows` a run, that run completed: a queue nobody let go on stays held.
   */
  async startNextQueued(
    scopeId: string,
    conversationId?: string,
    canStart = () => {},
    workspace?: string,
    follows = false,
  ) {
    const next = await this.conversations.nextQueued(
      scopeId,
      (id) =>
        (!conversationId || id === conversationId) &&
        !this.conversationRun(id) &&
        (!follows || this.completed.has(id)),
      // A named conversation's queue is its own, in whichever workspace it is kept.
      conversationId
        ? this.conversations.workspaceOf(conversationId)
        : this.historyOf(scopeId, workspace),
    );
    // Another window may have started it while the queue was read (ADR 051).
    if (!next || this.conversationRun(next.conversationId)) return null;
    canStart();
    return this.startAccepted(
      { ...next.item, scopeId, agent: next.agent, conversationId: next.conversationId },
      next.item.id,
    );
  }
  async startAccepted(input: StartRun, queuedId?: string, title?: string, unattended = false) {
    const id = this.start(input, queuedId, undefined, undefined, title);
    this.runs.get(id)!.unattended = unattended;
    await this.runs.get(id)!.accepted;
    return id;
  }
  /**
   * Sends one queued instruction now, ahead of the rest of the queue (ADR 056).
   * A run in progress whose CLI takes words mid-turn, started as this instruction
   * asks, takes it at its next step and goes on. Otherwise the run is stopped and
   * the instruction starts at once; without a run it simply starts.
   */
  async sendNow(
    scopeId: string,
    conversationId: string,
    queuedId: string,
    canStart = () => {},
    workspace?: string,
  ): Promise<SentNow> {
    this.root(scopeId);
    if (this.sendingNow.has(conversationId))
      throw Error(t('送信中です。', 'An instruction is already being sent.'));
    this.sendingNow.add(conversationId);
    try {
      const { owner, item } = await this.conversations.queuedItem(conversationId, queuedId);
      if (owner !== scopeId) throw Error(notYours());
      // An irori agent conversation is reached only from its own workspace (ADR 017 D4).
      if (
        workspace !== undefined &&
        this.isYou(scopeId) &&
        !(await this.conversations.belongs(conversationId, workspace))
      )
        throw Error(otherWorkspace());
      const run = this.conversationRun(conversationId);
      if (run && (run.step || handed(run))) throw Error(notTheirs());
      if (run && this.joins(run, item)) {
        const steer = await run.steering.ready();
        // Asked again: a run that had only begun had not said which account it takes.
        if (steer && this.runs.has(run.id) && this.joins(run, item)) {
          const words = await this.steerWords(run, item);
          // Taken from the queue first, so nothing else starts it while the CLI is asked, and
          // kept as being handed over, so it is not lost if irori stops meanwhile.
          const queued = await this.conversations.handOver(conversationId, item.id, run.id);
          if (!run.cancelled && (await steer(words).catch(() => false))) {
            // The person wrote: what the conversation did by itself is counted anew.
            this.ownTurns.delete(conversationId);
            this.flushText(run);
            this.record(
              run,
              this.publish(run, 'status', item.prompt, {
                role: 'user',
                id: item.id,
                ...(messageAbout({ ...item, scopeId }) && {
                  about: messageAbout({ ...item, scopeId }),
                }),
              }),
            );
            // A history that cannot be written now is told, and written again, by its own flush;
            // the next start then finds the words in it.
            await this.conversations.taken(conversationId, item.id).catch(() => {});
            return { queued, runId: run.id, steered: true };
          }
          await this.conversations.returnQueued(conversationId, item);
        }
      }
      canStart();
      // One that could not start is not worth stopping the run for: its account is asked
      // for as its run will ask, which refuses one that is held or a list that cannot be read.
      await this.accountFor(
        { agent: (await this.conversations.meta(conversationId)).agent, account: item.account },
        conversationId,
      );
      await this.conversations.promoteQueued(conversationId, item.id);
      const current = this.conversationRun(conversationId);
      if (current) await this.stop(current);
      const runId = await this.startNextQueued(scopeId, conversationId, canStart, workspace);
      const queued = await this.conversations.queuedItems(conversationId);
      return { queued, runId, steered: false };
    } finally {
      this.sendingNow.delete(conversationId);
    }
  }
  /**
   * Whether an instruction can join a run in progress: it asks for nothing the run
   * was not started with (access, model, level, vaults) and nothing that goes only
   * with a request of its own (a skill, other materials, files, the person's lines,
   * a CLI command).
   */
  private joins(run: Run, item: QueuedMessage) {
    const asked = run.input;
    const same = (a?: string, b?: string) => (a || '') === (b || '');
    const set = (values: string[] = []) => JSON.stringify([...new Set(values)].sort());
    const sources = (refs: StartRun['sources'] = []) =>
      set(refs.map((ref) => JSON.stringify([ref.scopeId, ref.path])));
    let access: AgentAccess;
    try {
      access = this.accessOf(run.binding.scopeId, run.binding.agent, item.access);
    } catch {
      return false;
    }
    return (
      access === run.access &&
      // One that names no account keeps the conversation's, which is the run's; one
      // that names an account this device no longer has takes the CLI's own, as a run would.
      (item.account === undefined ||
        (item.account === ownAccount || this.accounts.known(item.account) === false
          ? undefined
          : item.account) === run.account) &&
      same(item.model, asked.model) &&
      same(item.effort, asked.effort) &&
      same(item.workspace, asked.workspace) &&
      same(item.centerId, asked.centerId) &&
      set(item.brains) === set(asked.brains) &&
      sources(item.sources) === sources(asked.sources) &&
      !item.skill &&
      !item.attachments?.length &&
      (!item.personLines || (!!asked.personLines && item.notePath === asked.notePath)) &&
      !commandWords.test(item.prompt)
    );
  }
  /**
   * Rewinds a conversation to before one of the person's messages that started a
   * run (ADR 017 D6): that message and what followed are set aside, and the next
   * turn goes on from before it. Answers the message, to be edited and sent again.
   */
  async rewind(scopeId: string, conversationId: string, eventId: string, workspace?: string) {
    await this.owned(scopeId, conversationId, workspace);
    if (this.conversationRun(conversationId)) throw Error(alreadyRunning());
    // Its report would come to a conversation that no longer has the turn that handed it.
    if (this.handing(conversationId)) throw Error(subSessionsAtWork());
    const message = await this.conversations.rewind(conversationId, eventId);
    // Hooks of the turns set aside start none while the person writes that one again.
    await this.background.get(conversationId)?.stop();
    return message;
  }
  /**
   * Copies a conversation through the end of the run `eventId` belongs to into a
   * new conversation of the same owner and CLI (ADR 017 D6); answers its id.
   */
  async fork(scopeId: string, conversationId: string, eventId: string, workspace?: string) {
    await this.owned(scopeId, conversationId, workspace);
    const id = randomUUID();
    await this.conversations.fork(conversationId, eventId, id, (refs) =>
      this.attachments.copy(refs, id),
    );
    // The copy works in its conversation's Sandbox. What a folder from before says nothing
    // of is written down now, while the conversation that knows it is there to say.
    const task = (await this.conversations.taskOf(id)) ?? conversationId;
    await this.usedWork(task).catch((error) =>
      console.warn('What a work folder is was not kept', String(error)),
    );
    return id;
  }
  /** Refuses a conversation that is not the owner's, or not in the irori agent's workspace. */
  private async owned(scopeId: string, conversationId: string, workspace?: string) {
    this.root(scopeId);
    const meta = await this.conversations.meta(conversationId);
    if (meta.owner.id !== scopeId) throw Error(notYours());
    if (
      workspace !== undefined &&
      this.isYou(scopeId) &&
      !(await this.conversations.belongs(conversationId, workspace))
    )
      throw Error(otherWorkspace());
  }
  /** The words a run in progress takes: the note now open when it changed, then the person's. */
  private async steerWords(run: Run, item: QueuedMessage) {
    if (!item.notePath || item.notePath === run.input.notePath) return item.prompt;
    await this.files.resolve(run.binding.scopeId, item.notePath);
    return `${selectedNote(item.notePath)}\n\n${item.prompt}`;
  }
  /** Sends and writes what every run has streamed so far, then writes the histories. */
  flush() {
    for (const run of this.runs.values()) this.flushText(run);
    return this.conversations.flush();
  }
  /**
   * The models the installed CLI offers, read once per CLI version: with a further
   * account, what the CLI offers that account (ADR 115).
   */
  async models(agent: AgentId, account?: string) {
    return this.catalog.models(agent, await this.modelAccount(agent, account));
  }
  /** A further account as the model lists know it; none for the CLI's own or one not here. */
  private async modelAccount(agent: AgentId, account?: string) {
    if (!account) return undefined;
    const env = await this.accounts.env(agent, account);
    return Object.keys(env).length ? { id: account, env } : undefined;
  }
  /** What the installed CLI runs as `/name` in this owner's folder (ADR 040). */
  async commands(scopeId: string, agent: AgentId, account?: string) {
    const root = this.root(scopeId);
    // Listing starts the CLI; a folder's own settings join only once they are allowed.
    const own = await this.configApprovals().isAllowed(agent, [{ root }]);
    return this.commandCatalog.commands(
      agent,
      root,
      own,
      await this.modelAccount(agent, account === ownAccount ? undefined : account),
    );
  }
  async available(): Promise<AgentInfo[]> {
    return Promise.all(
      agentIds.map(async (id) => {
        try {
          const v = await version(agentCommand(id));
          return {
            id,
            version: v,
            available: true,
            detail: '',
          };
        } catch (e) {
          return { id, version: '', available: false, detail: String(e) };
        }
      }),
    );
  }
  start(
    input: StartRun,
    queuedId?: string,
    holder?: string,
    step?: StepRun,
    title?: string,
    reported?: Delegate,
    woken?: HookWords[],
  ): string {
    input = startInput.parse(input);
    const access = this.accessOf(input.scopeId, input.agent, input.access);
    // The conversation keeps the access the run took, not the one a window sent.
    input = { ...input, access };
    if (holder !== undefined && !this.delegated.get(input.scopeId)?.has(holder))
      throw Error('This vault is not handed to that run.');
    if (input.conversationId && this.conversationRun(input.conversationId))
      throw Error(alreadyRunning());
    if (!input.prompt.trim() || input.prompt.length > promptLimit)
      throw Error('Enter an instruction (up to 32,000 characters)');
    this.root(input.scopeId);
    const brains = [...new Set(input.brains ?? [])];
    if (this.isYou(input.scopeId)) {
      refuseYourMaterials(input);
      for (const scopeId of brains) if (!this.remoteVault(scopeId)) this.files.get(scopeId);
    } else if (brains.length || input.workspace) throw Error('Only the irori agent takes vaults');
    let close!: () => void;
    let accept!: () => void;
    let reject!: (error: unknown) => void;
    const accepted = new Promise<void>((resolve, fail) => {
      accept = resolve;
      reject = fail;
    });
    // Direct service callers can observe failure through events instead of awaiting acceptance.
    void accepted.catch(() => {});
    const closed = new Promise<void>((resolve) => {
      close = resolve;
    });
    const run: Run = {
      id: randomUUID(),
      binding: this.binding(input.scopeId, input.agent, input.workspace),
      // A routine's step is a conversation of its own, named at once so its record can open it.
      conversationId: step ? randomUUID() : input.conversationId,
      access,
      input,
      steering: new Steering(),
      holder,
      step,
      ...(reported && { reported }),
      ...(woken && { woken }),
      queuedId,
      reached: new Set(),
      heard: {},
      sent: {},
      reply: new Tail(reportLimit),
      since: Date.now(),
      title,
      unattended: !!step,
      accepted,
      accept,
      reject,
      cancelled: false,
      abort: new AbortController(),
      closed,
      close,
    };
    this.runs.set(run.id, run);
    for (const scopeId of brains)
      this.delegated.set(scopeId, (this.delegated.get(scopeId) ?? new Set()).add(run.id));
    // Let the IPC caller bind the returned run id before first events arrive.
    // The host's copy is free for the task's next session however this run ends: what
    // it did not send is kept as unsent, and is not written over.
    setTimeout(() => void this.execute(run, input).finally(() => this.freeWork(run)), 0);
    return run.id;
  }
  private event(run: Run, type: AgentEvent['type'], text: string, extra: Partial<AgentEvent> = {}) {
    if (type === 'text' || type === 'tool') {
      run.progressed = true;
      run.passing = undefined;
    }
    // The agent's last message, for a Stop hook: its words since its last tool call.
    if (type === 'tool') {
      run.reply.clear();
      run.toolsUsed = true;
    }
    if (type === 'text' && !extra.role) run.reply.add(text);
    // A reply's deltas go to the views and the history a few at a time, in one
    // piece per window; any other event of the run goes after what came before it.
    if (type === 'text' && !Object.keys(extra).length) {
      if (run.ended) return;
      if (run.pendingText) {
        run.pendingText.text += text;
        return;
      }
      run.pendingText = {
        id: (run.textId ??= randomUUID()),
        text,
        timer: setTimeout(() => this.flushText(run), textWindow),
      };
      return;
    }
    const step = type === 'tool';
    const event = this.publish(
      run,
      type,
      text,
      step && extra.result ? this.stepPictures(run, extra) : extra,
    );
    if (step && event.call) {
      if (!extra.result) (run.calls ??= new Map()).set(event.call, { ...event, ...extra });
      else {
        const call = run.calls?.get(event.call);
        run.calls?.delete(event.call);
        if (call) this.edited(run, stepEdits(call, { ...event, ...extra }));
      }
    }
    this.record(run, event);
  }
  /**
   * A run's edits are its own, and those of a vault agent the irori agent handed a task
   * are also the irori agent's. To any other run at work they are another's writing.
   */
  private edited(run: Run, edits: EditedFile[]) {
    for (const edit of edits) {
      const file = path.resolve(run.binding.root, edit.path);
      run.watch?.name({ ...edit, path: file });
      for (const other of this.runs.values()) {
        if (other === run) continue;
        if (other.id === run.holder) other.watch?.name({ ...edit, path: file });
        else other.watch?.foreign(file);
      }
    }
  }
  /** A note the person saved: not the doing of a run at work. */
  personSaved(scopeId: string, file: string) {
    const root = this.files.list().find((space) => space.scopeId === scopeId)?.root;
    if (root) for (const run of this.runs.values()) run.watch?.foreign(path.join(root, file));
  }
  /** Notes what the run's folders hold as it starts, to list at its end what it changed. */
  private async watch(run: Run) {
    const scopes = run.delegation
      ? onThisDevice(run.delegation).map((brain) => brain.scopeId)
      : [run.binding.scopeId];
    const folders: WatchedFolder[] = this.isYou(run.binding.scopeId)
      ? [{ dir: run.binding.root, scopeId: run.binding.scopeId, prefix: '' }]
      : [];
    for (const scopeId of scopes) {
      const root = this.files.list().find((space) => space.scopeId === scopeId)?.root;
      if (!root) continue;
      folders.push({ dir: root, scopeId, prefix: '' });
      for (const folder of this.files.cloud?.linkedFolders?.(scopeId) ?? [])
        folders.push({ dir: folder.target, scopeId, prefix: folder.path });
      const work = await this.files.cloud?.workPlace?.(scopeId).catch(() => undefined);
      if (work && !within(root, work.target))
        folders.push({ dir: work.target, scopeId, prefix: work.path });
    }
    // Files being put back are not what this run finds, half of them, as its start.
    await Promise.all(this.puts);
    const watch = await RunWatch.open(folders, run.scratch?.path, [
      this.conversations.folder,
      // What irori and the sessions of a task tell each other there is no result of a run.
      ...(run.scratch ? [path.join(run.scratch.path, boardFolder)] : []),
    ]);
    for (const other of this.runs.values()) {
      if (other === run || !other.watch || other.id === run.holder || other.holder === run.id)
        continue;
      // Sessions of one task at work in its Sandbox at once (ADR 112).
      if (run.scratch && other.scratch?.path === run.scratch.path)
        watch.shared = other.watch.shared = true;
      if (!watch.overlaps(other.watch)) continue;
      watch.crowded = true;
      other.watch.crowded = true;
    }
    run.watch = watch;
  }
  /**
   * The pictures of a step's result (ADR 105). Their bytes leave its details. A read of
   * a picture file in one of the run's folders is drawn from the file; any other picture
   * is kept with the conversation's attachments.
   */
  private stepPictures(run: Run, extra: Partial<AgentEvent>): Partial<AgentEvent> {
    const taken = takePictures(extra.details ?? '');
    const call = extra.call ? run.calls?.get(extra.call) : undefined;
    const read = call && pictureFile(stepView(call));
    const file = read === undefined ? undefined : path.resolve(run.binding.root, read);
    const lasting =
      file !== undefined &&
      !file.split(path.sep).includes(sessionWorkNamespace) &&
      [
        run.binding.root,
        ...this.files.list().map((space) => space.root),
        ...this.localFolders(run),
        ...(run.work ?? []),
      ].some((folder) => within(folder, file));
    let pictures =
      lasting || extra.outcome === 'failed'
        ? []
        : (taken?.pictures ?? []).map((picture) => ({
            extension: picture.extension,
            bytes: Buffer.from(picture.data, 'base64'),
          }));
    // Codex names the picture it viewed and gives no bytes back.
    if (!pictures.length && !lasting && file && attachmentImageType(file) && !extra.outcome)
      try {
        const info = statSync(file);
        if (info.isFile() && info.size <= inlineImageByteLimit)
          pictures = [
            { extension: path.extname(file).slice(1).toLowerCase(), bytes: readFileSync(file) },
          ];
      } catch {
        // It is gone, or was never there.
      }
    const kept = pictures
      .slice(0, stepPictureLimit)
      .flatMap(
        (picture) =>
          this.attachments.keepPicture(run.conversationId, picture.extension, picture.bytes) ?? [],
      );
    if (kept.length && run.conversationId)
      void this.attachments.trim(run.conversationId).catch(() => {});
    return {
      ...extra,
      ...(taken && { details: taken.details }),
      ...(kept.length && { attachments: kept }),
    };
  }
  /** Sends and records the text a run has streamed since its last event. */
  private flushText(run: Run) {
    const pending = run.pendingText;
    if (!pending) return;
    run.pendingText = undefined;
    clearTimeout(pending.timer);
    this.record(run, this.publish(run, 'text', pending.text, { id: pending.id }));
  }
  private record(run: Run, event: AgentEvent) {
    if (!run.recorded || !run.conversationId) return;
    if (event.delegate?.state === 'started') run.reached.add(event.delegate.scopeId);
    try {
      this.conversations.event(run.conversationId, event);
    } catch {
      this.publish(run, 'error', historyUnsaved());
      void this.stop(run);
    }
  }
  /**
   * Sends an event to the views. Each gets an id the saved conversation keeps; a
   * streamed reply keeps one id until another kind of event comes. Views get at
   * most `viewDetails` of a tool's details; the conversation keeps up to 1 MiB.
   */
  private publish(
    run: Run,
    type: AgentEvent['type'],
    text: string,
    extra: Partial<AgentEvent> = {},
  ) {
    if (type !== 'text') this.flushText(run);
    const id = extra.id ?? (type === 'text' ? (run.textId ??= randomUUID()) : randomUUID());
    if (type !== 'text') run.textId = undefined;
    const event: AgentEvent = {
      id,
      conversationId: run.conversationId,
      runId: run.id,
      scopeId: run.binding.scopeId,
      agent: run.binding.agent,
      type,
      text,
      at: new Date().toISOString(),
      ...extra,
    };
    const shown =
      event.details && event.details.length > viewDetails
        ? { ...event, details: event.details.slice(0, viewDetails) }
        : event;
    this.emit(shown, run.input.workspace);
    this.watchers.get(run.id)?.(shown);
    return event;
  }
  /**
   * Asks the person. `details` are shown as they are when text, and as JSON otherwise;
   * a permission's target is the file or command they name, unless one is given.
   */
  private ask(
    run: Run,
    text: string,
    details: unknown,
    questions?: Question[],
    { signal, ...extra }: Partial<AgentEvent> & { signal?: AbortSignal } = {},
  ): Promise<Reply> {
    if (run.cancelled || signal?.aborted) return Promise.resolve({ allow: false });
    // A question irori asks before the CLI starts is not the agent's doing.
    if (run.sending) {
      run.progressed = true;
      run.passing = undefined;
    }
    // Notification hooks hear that the person is asked, as in Claude Code (ADR 058).
    run.hooks?.notification(text, questions ? 'elicitation_dialog' : 'permission_prompt');
    const requestId = randomUUID();
    // Claude Code can withdraw one request while the run continues.
    const withdraw = () => this.close(requestId, { allow: false }, 'unanswered');
    const json = typeof details === 'string' ? undefined : JSON.stringify(details, null, 2);
    const shown = typeof details === 'string' ? details : json;
    const target = questions ? undefined : extra.target || askedTarget(json) || undefined;
    return new Promise<Reply>((resolve) => {
      // Registered before it is published, since an answer can arrive at once.
      const pending: PendingRequest = { run, questions, target, reply: resolve };
      this.requests.set(requestId, pending);
      signal?.addEventListener('abort', withdraw);
      pending.event = this.publish(run, questions ? 'question' : 'permission', text, {
        requestId,
        ...(shown && { details: shownRequest(shown) }),
        questions,
        ...extra,
        ...(target && { target }),
      });
      // It is saved once it ends, with what was decided (`close`): here, if that was at once.
      if (pending.closed) this.record(run, { ...pending.event, ...pending.closed });
    }).finally(() => signal?.removeEventListener('abort', withdraw));
  }
  /**
   * The access a run takes: the irori agent's is always full access where its
   * CLI has it, whatever a window sends (ADR 050 decision 2, amended for 0.3.22);
   * any other run's is the one asked for, if its CLI offers it.
   */
  private accessOf(scopeId: string, agent: AgentId, access?: AgentAccess) {
    return this.isYou(scopeId)
      ? defaultAgentAccess(agent, 'full-access', true)
      : requireAgentAccess(agent, access);
  }
  respond(id: string, allow: boolean, answers?: AgentAnswers) {
    const pending = this.requests.get(id);
    // A run on an SSH host asked: its host answers it, and says when it is resolved.
    if (!pending && this.remote && this.remoteAsked.has(id))
      return this.remote.respond(id, allow, answers);
    if (!pending)
      throw Error(t('この確認はもう終わっています。', 'This request has already ended'));
    this.close(
      id,
      { allow, answers },
      pending.questions ? (allow ? 'answered' : 'declined') : allow ? 'allowed' : 'denied',
    );
  }
  /**
   * Ends a request: its run hears the reply, the conversation keeps the request with
   * what was decided about what, and every view stops offering it.
   */
  private close(id: string, reply: Reply, decision: RequestDecision) {
    const pending = this.requests.get(id);
    if (!pending) return;
    this.requests.delete(id);
    pending.reply(reply);
    const { questions } = pending;
    const answered =
      decision === 'answered' && questions && reply.answers
        ? answerSummary(questions, reply.answers)
        : '';
    const target = answered || (questions ? undefined : pending.target);
    const closed = { decision, ...(target && { target }) };
    if (pending.event) this.record(pending.run, { ...pending.event, ...closed });
    else pending.closed = closed;
    this.publish(pending.run, 'status', '', { resolved: id, ...closed });
  }
  /** Ends every request one run is waiting on, unanswered, leaving other runs' requests alone. */
  private denyRequests(run: Run) {
    for (const [id, pending] of [...this.requests])
      if (pending.run === run) this.close(id, { allow: false }, 'unanswered');
  }
  /** Stops the runs in a space, or that of one of its conversations; with neither, every run. */
  async cancel(scopeId?: string, conversationId?: string) {
    const runs = [...this.runs.values()].filter(
      (run) =>
        (scopeId === undefined || run.binding.scopeId === scopeId) &&
        (conversationId === undefined || run.conversationId === conversationId),
    );
    // A session stops with its sub-sessions (ADR 114): those of the irori agent's
    // conversations stopped here, whether or not one has a turn in progress. A vault's
    // runs stopped alone leave its session going, which is told as for one sub-session.
    const stopping = [...this.subSessions.values()].filter((sub) =>
      scopeId === undefined
        ? conversationId === undefined || sub.parent === conversationId
        : sub.input.scopeId === scopeId &&
          (conversationId === undefined || sub.parent === conversationId),
    );
    const stopped: SubSession[] = [];
    for (const sub of stopping) {
      const run = runs.find(
        (run) => run.conversationId === sub.parent && this.isYou(run.binding.scopeId),
      );
      // What is stopped here goes on by itself no more: a report that had come shows in
      // the turn being stopped, and brings no turn of its own.
      if (run && !run.ended && sub.giving !== run.id)
        this.event(run, 'status', sub.ended ? sub.ended.report || noReport() : handOffStopped(), {
          delegate: {
            scopeId: sub.scopeId,
            task: sub.task,
            state: sub.ended?.state ?? 'stopped',
          },
        });
      sub.silent = true;
      this.subSessions.delete(sub.task);
      if (!sub.ended) stopped.push(sub);
    }
    this.reports = this.reports.filter((sub) => !sub.silent);
    for (const id of new Set(stopping.map((sub) => sub.parent))) this.told(id);
    await Promise.all([
      // Those of a turn that ended before, too: nothing goes on by itself.
      this.stopHooks(scopeId, conversationId),
      ...runs.map((run) => this.stop(run)),
      ...stopped.map((sub) => sub.cancel().catch(() => {})),
    ]);
  }
  /** Stops one sub-session by its task. Its session goes on, and its agent is told (ADR 114). */
  async stopSubSession(task: string) {
    const sub = this.subSessions.get(task);
    if (sub && !sub.ended) await sub.cancel();
  }
  private async stop(run: Run) {
    run.cancelled = true;
    run.steering.close();
    run.abort.abort();
    this.denyRequests(run);
    // A run that only makes way for the person's next instruction leaves its background hooks.
    const id = run.conversationId;
    const hooks = id && !this.sendingNow.has(id) ? this.background.get(id)?.stop() : undefined;
    await this.cancelHeld(run);
    if (run.rpc && run.threadId && run.turnId)
      run.rpc.send({
        id: 0,
        method: 'turn/interrupt',
        params: { threadId: run.threadId, turnId: run.turnId },
      });
    if (run.child) await killTree(run.child);
    run.finish?.();
    await hooks;
    await run.closed;
  }
  /** Stops one run by its id while it is still running. */
  async cancelRun(runId: string) {
    const run = this.runs.get(runId);
    if (run) await this.stop(run);
  }
  /**
   * Starts a routine's agent step (ADR 016 D7): an ordinary run, shown in its
   * conversation as it goes. `done` resolves when it ends, with its report.
   */
  startStep(
    input: StartRun,
    step: StepRun,
  ): { runId: string; conversationId: string; done: Promise<StepEnd> } {
    const runId = this.start(input, undefined, undefined, step);
    const conversationId = this.runs.get(runId)!.conversationId!;
    const stepRun = this.runs.get(runId)!;
    const report = new Tail(reportLimit);
    let after = true;
    const errors: string[] = [];
    const done = new Promise<StepEnd>((resolve) => {
      // Registered before the run's first event, which waits for the next tick.
      this.watchers.set(runId, (event) => {
        if (event.type === 'text') {
          if (after) report.clear();
          after = false;
          report.add(event.text);
          return;
        }
        after = true;
        if (event.type === 'error') errors.push(event.text);
        if (event.type !== 'done') return;
        this.watchers.delete(runId);
        resolve({
          outcome: event.outcome ?? 'failed',
          report: stepRun.correcting && event.outcome !== 'completed' ? '' : report.toString(),
          error: errors.at(-1),
        });
      });
    });
    return { runId, conversationId, done };
  }
  /** The conversation a run goes to, and how a new one is made (ADR 017 D2, D4). */
  private async place(run: Run, input: StartRun): Promise<{ id: string; placement: Placement }> {
    const placement: Placement = {
      owner: this.owner(input.scopeId),
      agent: input.agent,
      workspace: this.historyOf(input.scopeId, input.workspace),
      title: run.title,
    };
    if (run.step)
      return {
        id: run.conversationId!,
        placement: {
          ...placement,
          create: true,
          title: run.step.notice,
          titleSource: 'routine',
          ...(run.step.routine && { routine: run.step.routine }),
        },
      };
    const holder = run.holder && this.runs.get(run.holder);
    const from = (holder && holder.conversationId) || run.handedFrom;
    if (from) {
      // Work handed from one of the irori agent's conversations continues in one
      // conversation of the vault, apart from the person's own.
      const found = await this.conversations.handed(input.scopeId, input.agent, from);
      return {
        id: found ?? randomUUID(),
        placement: { ...placement, create: !found, handedBy: { conversationId: from } },
      };
    }
    const placed = await this.placement(input);
    return { id: placed.id, placement: { ...placed.placement, title: run.title } };
  }
  /**
   * Keeps the CLI's session handle for this device, unless the run is a routine's
   * step. What the session heard stays with it only while it is the session the
   * run went on from: one the CLI starts anew or forks has heard nothing of this
   * run's request until the run shows the CLI got it (`rememberHeard`, ADR 058).
   */
  private async saveSession(run: Run, handle: string) {
    if (run.step || !run.conversationId || !run.root) return;
    const same = handle === run.resumed;
    await this.conversations.saveNative(run.conversationId, {
      handle,
      access: run.access,
      root: run.root,
      ...(run.account && { account: run.account }),
      ...(run.untold && { untold: true as const }),
      ...(same && heardDigests(run.heard)),
      ...(same && run.source === 'compact' && { compacted: true as const }),
    });
  }
  /**
   * Records what the session heard of this run's request (ADR 058). The digests
   * of what it was given count as heard only once the run shows the CLI got the
   * request: it answered, used a tool or asked. A compaction during the run
   * forgets them all, so the next request gives everything whole again. A turn that
   * `completed` took its request though it showed nothing: the conversation it was told
   * is heard.
   */
  private async rememberHeard(run: Run, completed = false) {
    if (run.step || !run.conversationId || !run.recorded) return;
    const shown = run.compacted || run.progressed;
    if (!shown && !(completed && run.untold === 'request')) return;
    const { entry } = await this.conversations.native(run.conversationId);
    if (!entry) return;
    if (!shown) {
      const { untold, ...kept } = entry;
      if (untold) await this.conversations.saveNative(run.conversationId, kept);
      return;
    }
    const {
      shared: _shared,
      intro: _intro,
      schema: _schema,
      compacted: _compacted,
      untold: _untold,
      ...rest
    } = entry;
    // A CLI command that moved to another session (`/clear`, `/new`) gave it nothing of irori's.
    const elsewhere = run.command && entry.handle !== run.resumed;
    await this.conversations.saveNative(run.conversationId, {
      ...rest,
      // A command told the session nothing of the conversation: a later request does.
      ...(run.untold === 'later' && { untold: true as const }),
      ...(run.compacted ? { compacted: true as const } : elsewhere ? {} : heardDigests(run.sent)),
    });
  }
  /**
   * One part irori says once per native session (ADR 027, 039, 057): whole on a
   * new session, after a change or a compaction; otherwise the line that stands
   * for it; and, when it is gone, the line saying so to a session that heard it.
   */
  private said(
    run: Run,
    key: keyof Heard,
    part: { words: string; pointer: string } | undefined,
    removed?: string,
  ): string[] {
    if (part) {
      const value = digest(part.words);
      run.sent[key] = value;
      return [
        run.resumed && run.pointers !== false && run.heard[key] === value
          ? part.pointer
          : part.words,
      ];
    }
    return run.resumed && run.heard[key] && removed ? [removed] : [];
  }
  /**
   * PermissionRequest hooks answer a permission the CLI asks, before the person
   * is asked, as in Claude Code (ADR 058); undefined leaves it to the person.
   * A hook is not told what the request asks for `beyond` the command or patch
   * itself, so its allow does not settle such a request; its deny does (ADR 106).
   */
  private async permissionHooks(
    run: Run,
    name: string,
    input: unknown,
    beyond: boolean,
  ): Promise<Reply | undefined> {
    const decision = await run.hooks?.permission(name, input).catch(() => undefined);
    if (!decision || (decision.behavior === 'allow' && beyond)) return undefined;
    this.event(
      run,
      'status',
      decision.behavior === 'allow'
        ? t('PermissionRequest フックが許可しました。', 'A PermissionRequest hook allowed it.')
        : t(
            `PermissionRequest フックが拒否しました${decision.message ? `: ${decision.message}` : '。'}`,
            `A PermissionRequest hook denied it${decision.message ? `: ${decision.message}` : '.'}`,
          ),
    );
    return { allow: decision.behavior === 'allow' };
  }
  /** A part irori could not read this time: what the session heard of it stands, and it hears why. */
  private unread(run: Run, key: keyof Heard, words: string) {
    run.sent[key] = run.heard[key];
    return [words];
  }
  private async handedWork(scopeId: string) {
    return this.describeWorkFolder?.(scopeId).catch((error) => {
      console.warn('Work folder unavailable', String(error));
      return undefined;
    });
  }
  /**
   * A vault agent's introduction and the line that stands for it (ADR 039). A
   * work folder outside the vault is one the run may change too.
   */
  private async vaultIntro(scopeId: string, commands: boolean, run: Run) {
    const vault = this.files.get(scopeId);
    const work = run.scratch?.path;
    const inside = work !== undefined && within(vault.root, work);
    if (work && !inside) run.work = [work];
    const instructions = await fs
      .stat(path.join(vault.root, 'AGENTS.md'))
      .then((stat) => stat.isFile())
      .catch(() => false);
    return {
      words: vaultIntro(
        {
          ...vault,
          instructions,
          // Searches that walk the vault skip the links its connected folders appear through.
          // A vault without Contents shows no connected folder (ADR 070).
          ...(hasLayer(vault, 'contents') && {
            linked: this.files.cloud?.linkedFolders?.(scopeId),
            readOnly: this.files.cloud?.linkedPaths?.(scopeId, false),
          }),
          ...(work && { work: { folder: work, days: await this.scratch.days() } }),
          ...(run.sharedWork && { sharedWork: run.sharedWork }),
        },
        commands,
      ),
      pointer: vaultIntroPointer(vault.name, commands, kindWord(vault)),
    };
  }
  /**
   * Gives the CLI, as skills of its own, those it does not find itself (ADR 049,
   * ADR 066, ADR 090): the folder's skills kept in a skill folder the CLI does
   * not read, then the shared Schema's. Claude Code gets links in a folder it is
   * given, Codex links in an extra skill root, and the Antigravity CLI copies in
   * a workspace folder, as it changes a workspace folder's files without asking.
   * A name the CLI's own skill folders hold is the CLI's, and a name the folder
   * has in any skill folder, a retired or unreadable one too, is never taken
   * from the shared Schema. A failure leaves the skills to the words, and says so.
   */
  private async giveSkills(
    run: Run,
    input: StartRun,
    you: boolean,
    shared: Awaited<ReturnType<YourAiService['shared']>>,
  ) {
    try {
      const folder = you
        ? await this.you!.schemaFolder(input.workspace)
        : spaceFolder(this.files, input.scopeId);
      const native = you && input.agent !== 'codex' ? [] : nativeSkillRoots[input.agent];
      const { packages, taken } = await skillPackages(folder);
      const skills: LinkedSkill[] = [
        ...packages
          .filter((skill) => !native.includes(skill.root))
          .map((skill) => ({ name: skill.name, folder: skill.folder })),
        ...(shared?.skills ?? [])
          .filter((skill) => !taken.has(skill.name))
          .map((skill) => ({ name: skill.name, folder: path.dirname(skill.path) })),
      ];
      // A folder in the CLI's own skill folders keeps its name, whatever it holds.
      const skip = new Set(await skillFolderNames(folder, native));
      const reach = givenSkillReach[input.agent];
      if (reach === 'links')
        run.claudeSkills = await linkClaudeSkills(this.files.dataDir, run.id, skills, skip);
      else
        run.givenSkills = await giveSkills(
          this.files.dataDir,
          run.conversationId!,
          skills,
          skip,
          reach === 'workspace-copy',
        );
    } catch (error) {
      this.event(
        run,
        'status',
        t(
          `スキルを ${agentNames[input.agent]} に渡せませんでした: ${String(error)}`,
          `Could not give the skills to ${agentNames[input.agent]}: ${String(error)}`,
        ),
      );
    }
  }
  /**
   * What this CLI loads itself of the Schema of `root` (ADR 058): its row of the
   * table, where a file beside AGENTS.md that the CLI reads instead turns
   * AGENTS.md into irori's to give, and, for Claude Code, whether its version
   * reads AGENTS.md and whether a CLAUDE.md would keep it from doing so.
   */
  private async reachFor(
    agent: AgentId,
    root: string,
    /** The folder Claude Code keeps its user settings in for this run, when not its own. */
    config?: string,
  ): Promise<SchemaReach & { claudeMd?: boolean }> {
    const row = schemaReach[agent];
    const isFile = (file: string) =>
      fs.stat(file).then(
        (stat) => stat.isFile(),
        () => false,
      );
    let instructions = row.instructions;
    if (
      instructions.hiddenBy &&
      (await Promise.all(instructions.hiddenBy.map((name) => isFile(path.join(root, name))))).some(
        Boolean,
      )
    )
      instructions = { ...instructions, reads: false };
    if (agent !== 'claude') return { ...row, instructions };
    // Claude Code reads AGENTS.md from 2.1.277 on. The version is the one irori
    // listed the CLIs with; an unknown one is taken to be current.
    const found = (await knownVersion('claude'))?.match(/(\d+)\.(\d+)\.(\d+)/);
    if (found && !atLeast(found.slice(1).map(Number), [2, 1, 277]))
      return { ...row, instructions: { reads: false } };
    // With hooks off Claude Code reads no AGENTS.md, and irori cannot check it did.
    if (await claudeHooksDisabled(root, config)) return { ...row, instructions: { reads: false } };
    // Claude Code reads AGENTS.md only where no CLAUDE.md is in the folder or above it.
    let claudeMd = false;
    for (let dir = root; !claudeMd; dir = path.dirname(dir)) {
      for (const name of ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'])
        if (await isFile(path.join(dir, name))) claudeMd = true;
      if (path.dirname(dir) === dir) break;
    }
    return { ...row, instructions, claudeMd };
  }
  /**
   * The parts of the folder's Schema this CLI does not load itself, as words
   * (ADR 058): its rules unless it is Claude Code, its AGENTS.md when the CLI
   * does not read it or keeps only part of it, the AGENTS.md of folders below it,
   * and what another CLI keeps in a place of its own: instruction files, rules
   * and skills (ADR 090).
   */
  private async folderSchemaParts(input: StartRun, you: boolean, reach: SchemaReach) {
    const folder = you
      ? await this.you!.schemaFolder(input.workspace)
      : spaceFolder(this.files, input.scopeId);
    const parts = await readSchemaParts(folder);
    // Only Codex can load a project from a thread root independent of its tool cwd.
    const given =
      !reach.instructions.reads || (you && input.agent !== 'codex')
        ? parts.instructions
        : undefined;
    // What another CLI keeps in a place of its own, which this one does not read (ADR 090).
    const fitted = fitParts(
      given,
      parts.rules.filter((rule) => you || !nativeRuleRoots[input.agent].includes(rule.root)),
      schemaInline,
      parts.own.filter(
        (file) =>
          (you && input.agent !== 'codex') ||
          !nativeInstructionFiles[input.agent].includes(file.name),
      ),
    );
    const prompt: FolderSchemaPrompt = {
      root: folder.root,
      cli: agentNames[input.agent],
      nested: [],
      rules: fitted.rules.map(({ file, text }) => ({ file, ...(text !== undefined && { text }) })),
      skills: [],
    };
    if (fitted.own.length)
      prompt.own = fitted.own.map(({ name, file, text }) => ({
        file,
        cli: agentNames[instructionFileOwner[name]],
        ...(text !== undefined && { text }),
      }));
    if (given)
      prompt.instructions = fitted.instructions
        ? { file: parts.file, text: fitted.instructions }
        : { file: parts.file };
    // An AGENTS.md irori cannot read as text here is the agent's to read.
    else if ((!reach.instructions.reads || you) && parts.unreadable)
      prompt.instructions = { file: parts.file };
    else if (
      parts.instructions &&
      reach.instructions.limit &&
      parts.bytes > reach.instructions.limit
    )
      prompt.instructions = { file: parts.file, limit: reach.instructions.limit };
    // Named on every CLI: those that load them do so only once they read a file
    // there, not before writing a new one (checked with Claude Code 2.1.316).
    if (folder.knowledge && !you)
      prompt.nested = (await this.nestedInstructions?.(input.scopeId).catch(() => [])) ?? [];
    // Skills kept in another CLI's skill folder are named with where they are kept;
    // irori also gives them to this CLI as its own (`giveSkills`). Those of
    // `.agents/skills` reach every CLI without words, as before.
    prompt.skills = parts.skills
      .filter(
        (skill) => skill.root !== skillsRoot && !nativeSkillRoots[input.agent].includes(skill.root),
      )
      .map(({ name, description, path: file }) => ({ name, description, path: file }));
    return {
      ...(folderSchemaHasParts(prompt) && {
        part: { words: folderSchema(prompt), pointer: folderSchemaPointer(folder.root) },
      }),
      gave: !!prompt.instructions && !prompt.instructions.limit,
    };
  }
  /**
   * The Schema's hooks for a CLI that does not run them itself (ADR 058): the
   * shared Schema's and those of the folder's `.claude/settings.json`, run by
   * irori; and what the person allows before they run, as for a vault's own
   * configuration. A folder's hooks irori cannot read stop the run: one may be a guard.
   */
  private async schemaHooks(run: Run, input: StartRun, root: string) {
    const list: SchemaHook[] = [];
    const approvals: FoundConfig[] = [];
    const shared = await this.you?.sharedHooks().catch((error) => {
      throw new NotSent(
        t(
          `共通 Schema のフックを読めませんでした: ${String(error)}`,
          `Could not read the shared Schema's hooks: ${String(error)}`,
        ),
      );
    });
    if (shared) {
      list.push(...schemaHooks(shared, 'shared'));
      approvals.push({
        root: 'shared-schema-hooks',
        label: t('共通 Schema のフック', "The shared Schema's hooks"),
        files: Object.keys(shared),
        digest: digest(JSON.stringify(shared)),
      });
    }
    const own = await folderHooks(root).catch((error) => {
      throw new NotSent(
        t(
          `このフォルダの .claude/settings.json のフックを読めませんでした: ${String(error)}`,
          `Could not read the hooks in this folder's .claude/settings.json: ${String(error)}`,
        ),
      );
    });
    if (own.length) {
      list.push(...own);
      approvals.push({
        // irori runs them for every CLI but Claude Code, which asks of its own.
        root: `schema-hooks:${root}`,
        label: t('このフォルダの Schema のフック', "This folder's Schema hooks"),
        files: [path.join(root, claudeSettingsFile)],
        digest: digest(JSON.stringify(own)),
      });
    }
    if (!list.length) return undefined;
    const { IRORI_COMMAND: _hidden, ...hookEnv } = runEnv(run);
    const background = this.background.get(run.conversationId!) ?? new BackgroundHooks(input);
    this.background.set(run.conversationId!, background);
    const id = run.conversationId!;
    const runner = new SchemaHookRunner(list, {
      cwd: root,
      env: hookEnv,
      agent: input.agent,
      fields: () => ({
        session_id: run.nativeHandle ?? run.resumed ?? '',
        transcript_path: '',
        cwd: root,
        permission_mode: run.access === 'full-access' ? 'bypassPermissions' : 'default',
      }),
      signal: run.abort.signal,
      background: (said) => {
        background.say(said);
        if (said.wake) this.wake();
      },
      backgroundChanged: () => {
        const { running } = background;
        if (running === background.told) return;
        background.told = running;
        this.hooksChanged?.(input.scopeId, id, running);
      },
    });
    background.add(runner);
    const hooks = new RunHooks(runner, input.agent, {
      status: (text) => this.event(run, 'status', text),
      ask: async (text, details) => (await this.ask(run, text, details)).allow,
      halt: (reason) => {
        if (run.halted) return;
        run.halted = reason;
        this.event(
          run,
          'status',
          t(`フックが実行を止めました: ${reason}`, `A hook stopped the run: ${reason}`),
        );
        void this.stop(run);
      },
    });
    return { run: hooks, approvals };
  }
  /**
   * Hooks this CLI cannot run (ADR 058): of an event irori cannot see on it, or
   * of a type irori cannot run (`prompt`, `agent`, `mcp_tool`). Those that decide
   * nothing are only named. For the others, which may be guards, the person
   * decides whether the run goes on without them, and the answer holds until
   * they change; a routine's step, which no one answers, needs that answer first.
   */
  private async acceptMissingHooks(run: Run, agent: AgentId, hooks: RunHooks) {
    if (agent === 'claude') return true;
    const runs = new Set(hookEvents[agent]);
    const runnable = new Set(
      hooks.runner.hooks.filter((hook) => !hooks.runner.unrunnable().includes(hook)),
    );
    const cannot = hooks.runner.hooks.filter(
      (hook) => !runs.has(hook.event) || !runnable.has(hook),
    );
    if (!cannot.length) return true;
    const names = (list: SchemaHook[]) =>
      [
        ...new Set(
          list.map((hook) =>
            hook.type === 'command' || hook.type === 'http'
              ? hook.event
              : `${hook.event} (${hook.type})`,
          ),
        ),
      ].join(', ');
    const quiet = cannot.filter((hook) => informationalHookEvents.has(hook.event));
    const guards = cannot.filter((hook) => !informationalHookEvents.has(hook.event));
    if (quiet.length)
      this.event(
        run,
        'status',
        t(
          `${agentNames[agent]} では次のフックを実行しません（何も決めないフックです）: ${names(quiet)}`,
          `${agentNames[agent]} does not run these hooks, which decide nothing: ${names(quiet)}`,
        ),
      );
    if (!guards.length) return true;
    const key = `${agent}:${digest(JSON.stringify(guards))}`;
    const words = t(
      `${agentNames[agent]} では、Schema のフックのうち ${names(guards)} を実行できません。`,
      `${agentNames[agent]} cannot run the Schema's ${names(guards)} hooks.`,
    );
    if (await this.withoutHooks('has', key)) {
      this.event(
        run,
        'status',
        `${words}${t(
          'これらのフックなしで実行します（以前に許可されています）。',
          ' Running without them, as allowed before.',
        )}`,
      );
      return true;
    }
    if (run.step)
      throw new NotSent(
        `${words}${t(
          'ルーティンのステップは確認できないため実行しませんでした。一度この CLI でふつうに実行して許可すると、ルーティンでも実行します。',
          ' A routine step cannot ask, so it did not run. Allow it once in an ordinary run on this CLI, and routines run too.',
        )}`,
      );
    const allowed = await this.ask(
      run,
      `${words}${t('これらのフックなしで実行しますか？', ' Run without these hooks?')}`,
      { cli: agentNames[agent], hooks: guards },
    );
    if (allowed.allow) {
      await this.withoutHooks('add', key);
      this.event(
        run,
        'status',
        t(
          `${names(guards)} のフックなしで実行します。`,
          `Running without the ${names(guards)} hooks.`,
        ),
      );
    }
    return allowed.allow;
  }
  /** The hooks the person allowed a CLI to run without, by CLI and the hooks' digest. */
  private async withoutHooks(action: 'has' | 'add', key: string) {
    const file = path.join(this.files.dataDir, 'schema-hooks-without.json');
    const keys: string[] = await fs
      .readFile(file, 'utf8')
      .then((text) => JSON.parse(text))
      .then((value) =>
        Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [],
      )
      .catch(() => []);
    if (action === 'has') return keys.includes(key);
    if (!keys.includes(key))
      await writeFileAtomic(file, `${JSON.stringify([...keys, key].slice(-200), null, 2)}\n`, {
        mode: 0o600,
      });
    return true;
  }
  /** Open the hook bridge once per run, after configuration approval (ADR 058). */
  private async cliSetup(run: Run, agent: Exclude<AgentId, 'claude'>): Promise<CliSetup> {
    const setup: CliSetup = { env: run.env ?? agentEnv() };
    // Keep the bridge for cleanup even if writing the hooks fails.
    run.setup = setup;
    const hooks = run.hooks;
    if (!hooks) return setup;
    const connect = () =>
      forwardedHookBridge(this.files.dataDir, agent, (event) => hooks.answer(event));
    if (agent === 'codex') {
      const events = forwardedEvents(hooks);
      if (events.length) {
        setup.forwarded = await connect();
        setup.codexHooks = events;
      }
    } else if (run.antigravity?.hookFolder) {
      setup.forwarded = await connect();
      const { launcher, url } = setup.forwarded;
      await writeAntigravityHooks(run.antigravity.hookFolder, launcher, url);
    }
    return setup;
  }
  /**
   * Runs one turn of the run's CLI in `root`: the request, in the session it
   * goes on with. A Stop hook's next turn comes here again, in the same session.
   */
  private async runCli(
    run: Run,
    input: StartRun,
    root: string,
    prompt: string,
    session: string | undefined,
    branch: string | undefined,
    effort: string | undefined,
  ) {
    // A turn after the first starts its CLI anew; the last one is done.
    if (run.child) {
      await killTree(run.child).catch(() => {});
      run.child = undefined;
    }
    run.rpc?.fail(Error('Turn finished'));
    run.rpc = undefined;
    if (input.agent === 'claude')
      return this.claude(run, root, prompt, session, input.model, effort, branch);
    const setup = run.setup ?? (await this.cliSetup(run, input.agent));
    if (input.agent === 'codex')
      try {
        return await this.codex(run, root, prompt, session, input.model, effort, branch, setup);
      } catch (error) {
        if (!(error instanceof CodexHooksAgain)) throw error;
        if (run.child) await killTree(run.child).catch(() => {});
        (run.rpc as Rpc | undefined)?.fail(Error('Codex started again'));
        // A new thread had no turn; the next one starts anew in its place.
        return this.codex(
          run,
          root,
          prompt,
          session ?? undefined,
          input.model,
          effort,
          branch,
          setup,
        );
      }
    const forwarded = setup.forwarded;
    const context: NativeContext = {
      cwd: run.delegation?.scratch ?? root,
      prompt,
      session,
      access: run.access,
      model: input.model,
      attached: run.attached,
      env: runEnv(run, setup.env ?? run.env),
      folders: run.antigravity?.folders,
      signal: run.abort.signal,
      child: (child) => {
        run.child = child;
      },
      event: (type, text, extra) => this.event(run, type, text, extra),
      saveSession: async (handle) => {
        run.handle = handle;
        await this.saveSession(run, handle);
      },
      // The Antigravity CLI's tool calls go through irori's hooks only once its
      // hooks have spoken to irori; a call before that stops the run, as the
      // Schema's hooks could not see it.
      toolStarted: () =>
        forwarded && !forwarded.state.heard
          ? t(
              `${agentNames[input.agent]} が irori のフックを読み込まなかったため、Schema のフックを通らないツール実行の前に止めました。`,
              `${agentNames[input.agent]} did not load irori's hooks, so the run stopped before a tool call the Schema's hooks could not see.`,
            )
          : undefined,
    };
    await runAntigravity(context);
  }
  /**
   * After a turn of a CLI irori runs hooks for (ADR 058): Stop hooks decide
   * whether the turn may end, as in Claude Code, and at most `stopHookCap` times
   * in a row keep it going, and so does a background hook that wakes the agent
   * (`asyncRewake`). What other background hooks said goes with such a next turn,
   * and brings none. Each next turn is a request in the same session.
   */
  private async afterTurn(run: Run, input: StartRun, root: string, effort: string | undefined) {
    const cap = stopHookCap(runEnv(run));
    const background = this.background.get(run.conversationId!);
    // Stop continuations in a row without a tool call, and turns that only pass
    // on what hooks said after the turn; each kind at most `cap`.
    let stops = 0;
    let passed = 0;
    let active = false;
    while (!run.cancelled && !run.halted) {
      // As in Claude Code, the count starts again whenever the agent calls a tool.
      if (run.toolsUsed) stops = 0;
      run.toolsUsed = false;
      const stop = await run.hooks!.stop(active, run.reply.toString());
      if (run.cancelled || run.halted) return;
      const keep = !!stop.blocked || stop.context.length > 0;
      // Read after the Stop hooks: one that ran on may have spoken while they ran.
      if (!keep && !background?.waking) return;
      if ((keep && stops >= cap) || (!keep && passed >= cap)) {
        this.event(
          run,
          'status',
          t(
            `フックが ${cap} 回続けてターンを続けさせたため、Claude Code と同じくここで終えます。`,
            `Hooks kept the turn going ${cap} times in a row, so it ends here, as in Claude Code.`,
          ),
        );
        background?.rest();
        return;
      }
      const { entry } = await this.conversations.native(run.conversationId!);
      const session = run.step ? run.handle : (entry?.handle ?? run.handle);
      if (!session) {
        this.event(
          run,
          'status',
          t(
            'セッションを続けられないため、フックの言葉を伝えられませんでした。',
            'The session cannot go on, so what the hooks said could not be passed on.',
          ),
        );
        background?.rest();
        return;
      }
      this.event(
        run,
        'status',
        keep
          ? t('Stop フックの指示で続けます。', 'Going on as a Stop hook asks.')
          : t('フックの言葉を伝えて続けます。', 'Going on with what the hooks said.'),
      );
      if (keep) stops++;
      else passed++;
      active = active || keep;
      run.reply.clear();
      const said = background?.take() ?? [];
      const words = [
        ...(said.length ? [backgroundHookFeedback(said)] : []),
        ...(stop.blocked ? [stopHookContinue(stop.blocked)] : []),
        ...(stop.context.length ? [hookToolFeedback('Stop', stop.context)] : []),
      ];
      run.passing = said;
      await this.runCli(run, input, root, words.join('\n\n'), session, undefined, effort);
      if (!run.cancelled) run.passing = undefined;
    }
  }
  /**
   * The folder's sub-agent definitions in every format, so that they work on
   * whichever CLI runs there (ADR 050). The CLI loads its own format itself;
   * the others irori gives it: Claude Code as the SDK's agents, Codex as roles in
   * its configuration. A
   * vault's definition of its own agent is not one of its sub-agents, and the
   * `vault-` definitions earlier irori versions wrote into the irori agent's
   * folder are not used: the irori agent hands a vault's work with `irori call`.
   */
  private async prepareSubAgents(run: Run, agent: AgentId, you: boolean, root: string) {
    const { definitions, problems } = await readAgentDefinitions(root);
    if (problems.length)
      this.event(
        run,
        'status',
        t(
          `読めない sub-agent 定義があります: ${problems.map((item) => `${item.file}（${item.message}）`).join('、')}`,
          `Some sub-agent definitions could not be read: ${problems.map((item) => `${item.file} (${item.message})`).join(', ')}`,
        ),
      );
    const refused = (name: string) => (you ? name.startsWith('vault-') : name === vaultAgentName);
    const foreign = foreignDefinitions(definitions, agent, refused);
    if (you && agent === 'claude') {
      foreign.push(...definitions.filter((item) => item.format === agent && !refused(item.name)));
    }
    const own = definitions.filter((item) => item.format === agent && refused(item.name));
    run.subAgents = { foreign, refused: [...new Set(own.map((item) => item.name))] };
    if (!foreign.length) return;
    if (agent === 'codex')
      run.codexRoles = await writeCodexRoles(this.files.dataDir, run.id, foreign);
  }
  /** A reply that relies on temporary files is corrected once, in the same session. */
  private async verifyReport(run: Run, input: StartRun, root: string, effort?: string) {
    const scratch = run.scratch;
    // A closing question is about what is in the work folder, and its answer names that.
    if (!scratch || run.closing || run.cancelled || run.halted) return;
    const local = run.delegation ? onThisDevice(run.delegation) : [];
    const locations = {
      schema: root,
      scratch: scratch.path,
      remote: run.delegation?.brains
        .filter((brain) => brain.host)
        .map((brain) => ({
          root: brain.root,
          verify: (paths: string[]) => this.remote!.checkResults(brain.scopeId, paths),
        })),
      roots: [
        ...(run.delegation ? local.map((brain) => brain.root) : [root]),
        ...this.localFolders(run),
      ],
      workFolders: [
        path.dirname(path.dirname(scratch.path)),
        ...local.flatMap((brain) => (brain.work ? [brain.work] : [])),
      ],
    };
    const record = await this.tasks.get(scratch.id);
    const declared = (record?.results ?? []).flatMap(({ file, to }) => (to && file) || []);
    const reply = run.reply.toString();
    if (!(await inspectWorkReport(reply, { ...locations, declared })).unsafe) return;
    run.correcting = true;
    run.steering.close();
    const failure = t(
      '成果物の永続的な保存先を確認できません。Knowledge または Contents に保存してください。',
      unsafeWorkReport,
    );
    const session = run.handle ?? run.nativeHandle ?? run.resumed;
    if (!session || run.cancelled || run.halted) throw Error(failure);
    this.event(
      run,
      'status',
      t(
        '直前の回答は一時ファイルに依存しています。成果物の保存先を修正するよう依頼します。',
        'The last reply relies on temporary files. Asking the agent to correct the destination.',
      ),
    );
    run.reply.clear();
    run.command = false;
    run.commandContext = undefined;
    run.words = repairWorkReport;
    let prompt: string = repairWorkReport;
    if (run.hooks) {
      const submitted = await run.hooks.userPromptSubmit(prompt);
      if (submitted.blocked) throw new NotSent(failure + ' ' + submitted.blocked);
      if (submitted.context.length)
        prompt += '\n\n' + hookContext('UserPromptSubmit', submitted.context);
    }
    if (run.cancelled || run.halted) throw Error(failure);
    await this.runCli(run, input, root, prompt, session, undefined, effort);
    if (run.hooks) await this.afterTurn(run, input, root, effort);
    if (run.cancelled || run.halted) throw Error(failure);
    const corrected = await inspectWorkReport(run.reply.toString(), locations);
    if (corrected.unsafe || corrected.missing) throw Error(failure);
  }
  private async execute(run: Run, input: StartRun) {
    let outcome: AgentEvent['outcome'] = 'completed';
    let resuming = false;
    let record: RunRecord | undefined;
    let syncWork: (() => Promise<void>) | undefined;
    // Claude Code and Codex take words mid-turn; the others, a routine's step and a
    // hand-off take an instruction sent now only by being stopped (ADR 056).
    if (run.step || handed(run) || !steerable.has(input.agent)) run.steering.close();
    try {
      const placed = await this.place(run, input);
      if (
        [...this.runs.values()].some((other) => other !== run && other.conversationId === placed.id)
      )
        throw Error(alreadyRunning());
      run.conversationId = placed.id;
      await this.resolveCenter(input, placed.id);
      // A session of a task works in the task's Sandbox, and its work is whose the task's
      // is: another's would be a second folder, or a copy written over the first (ADR 112).
      const task = await this.workOf(input, placed.id);
      run.sandbox = (task ?? placed.id).toLowerCase();
      // A vault's SSH host keeps one copy of a Sandbox. A second session of its task is
      // refused while the first has the copy out, before anything of its turn is taken:
      // an instruction that waited stays in the queue, and a report is given afterwards.
      if (this.isYou(input.scopeId) && input.centerId && this.remoteVault(input.centerId)) {
        if (this.lent.has(run.sandbox)) throw new WorkLent(taskLent());
        this.lent.set(run.sandbox, run.id);
      }
      await this.attachments.claim(input.attachments, placed.id);
      // A routine's step takes the CLI's own account: its routine is not one device's.
      const kept = { owner: placed.placement.owner.id, workspace: placed.placement.workspace };
      const account = run.step ? undefined : await this.accountFor(input, placed.id, kept);
      run.account = account?.id;
      run.accountEnv = account?.env;
      this.refuseHeld(input.agent, run.account);
      // The conversation's own queue goes first; `begin` refuses an instruction sent past it.
      const eventId = randomUUID();
      await this.conversations.begin(
        placed.id,
        placed.placement,
        {
          runId: run.id,
          eventId,
          ...(run.account && { account: run.account }),
          ...(run.woken && { hook: true as const }),
        },
        input,
        run.queuedId,
        run.reported,
      );
      run.recorded = true;
      run.passing = run.woken;
      const background = this.background.get(placed.id);
      if (background) background.input = input;
      // What a person's own request takes is what the next conversation there starts
      // with: not a routine's step, work handed over, a report or a hook's words irori gives.
      if (!run.step && !handed(run) && !run.reported && !run.woken)
        await this.accounts
          .usedIn(accountPlace(kept.owner, kept.workspace), input.agent, run.account)
          .catch((error) => console.warn('The last account could not be kept', String(error)));
      run.accept();
      // A person wrote here: the turns its agent takes by itself are counted anew.
      if (!run.reported && !run.woken) this.ownTurns.delete(placed.id);
      // The conversation keeps the whole message the CLI heard; views read the task,
      // or a sub-session's report as the vault agent's words.
      const report = run.reported ? reportParts(input.prompt) : undefined;
      const handedOver = report ? undefined : handedParts(input.prompt);
      const hooked = run.woken && shownHooks(input.prompt);
      this.publish(run, 'status', hooked ?? report?.report ?? handedOver?.task ?? input.prompt, {
        role: 'user',
        id: eventId,
        ...(run.woken && { hook: true }),
        ...(run.reported && { delegate: run.reported }),
        ...(report && { preamble: report.preamble }),
        ...(handedOver && { preamble: handedOver.preamble }),
        ...(input.attachments?.length && { attachments: input.attachments }),
        ...(messageAbout(input) && { about: messageAbout(input) }),
      });
      if (run.step) this.event(run, 'status', run.step.notice);
      // The log says when a run may act without asking, whatever a column shows now.
      if (run.access === 'full-access')
        this.event(
          run,
          'status',
          t(
            'フルアクセスで実行しています（承認を求めません）。',
            'Running in full access (no approvals).',
          ),
        );
      if (run.cancelled) return;
      const you = this.isYou(input.scopeId);
      const space = you
        ? {
            root: this.root(input.scopeId, input.workspace),
            name: t('irori agent のフォルダ', "the irori agent's folder"),
          }
        : this.files.get(input.scopeId);
      const promptParts: string[] = [];
      // Local CLIs borrow a workspace-scoped copy for a center on an SSH host.
      const remoteCenter = you && input.centerId ? this.remoteVault(input.centerId) : undefined;
      const base =
        you && (!input.centerId || remoteCenter)
          ? await this.you!.workspaceWork(input.workspace)
          : await this.workFolder?.(input.centerId ?? input.scopeId);
      if (base) {
        // The folder is this kind of work for good: a copy of a host's is written over by
        // the host's, and work done here is not (ADR 112 decision 5).
        run.scratch = await this.scratch.acquire(base, task ?? placed.id, {
          place: remoteCenter ? `remote:${remoteCenter.scopeId}` : 'local',
          legacy: (item) => this.placeOf(item),
          shown: (folder) =>
            this.sandboxPath(
              remoteCenter ? input.scopeId : (input.centerId ?? input.scopeId),
              folder,
            ),
          // Kept with the folder: its runs and what goes with it are said in one log,
          // the one the conversation it began with names.
          log: await this.logOf(
            run.sandbox,
            (await this.conversations.meta(run.sandbox).catch(() => undefined)) ?? placed.placement,
          ),
        });
        if (!remoteCenter) await this.readWork(run, input);
        // Whatever is given to a closed task goes on with it, but for what closes it.
        if (!run.closing && (await this.tasks.setClosed(run.scratch.id, false)))
          this.tasksChanged?.(input.centerId ?? input.scopeId);
        const sessions = await this.metasOf(run.scratch.id);
        if (sessions.some((meta) => meta.id !== placed.id && !meta.trashed)) run.sharedWork = {};
      }
      if (you) {
        if (!run.scratch)
          throw Error(t('作業フォルダを開けません。', 'The work folder is unavailable.'));
        if (remoteCenter) {
          const lent = run.scratch.id;
          // Taken as the turn began, unless the vault is reached over SSH only since then.
          const holder = this.lent.get(lent);
          if (holder && holder !== run.id) throw new WorkLent(taskLent());
          this.lent.set(lent, run.id);
          const free = () => this.freeWork(run);
          const giveBack = await checkoutWork(
            this.remote!,
            remoteCenter.scopeId,
            lent,
            run.scratch,
          ).catch((error) => {
            free();
            throw error;
          });
          syncWork = () => giveBack().finally(free);
          // What the host kept is in the folder now: a task that began there is not new here.
          await this.readWork(run, input);
        }
        run.work = [run.scratch.path];
        run.delegation = {
          you: space.root,
          brains: [],
          scratch: run.scratch.path,
          // What is sent to a vault on an SSH host goes beside the Sandbox's copy there.
          conversationId: run.scratch.id,
        };
      }
      // A copy of a host's is laid out by now, with what the sessions before this one left.
      if (run.sharedWork) await this.openBoard(run);
      // The web pages this agent may read (ADR 101), while the person is there to let it.
      const pages = this.pages;
      const reader =
        pages && !run.unattended
          ? { scopeId: input.scopeId, ...(input.workspace && { workspace: input.workspace }) }
          : undefined;
      // Every CLI the irori agent runs on gets the `irori` command for setup work,
      // and hands a vault's work to its vault agent with `irori call` (ADR 050).
      const calls = you && !!input.brains?.length;
      if (you && (this.setup || calls)) {
        const setup = this.setup;
        const commands = await iroriBridge(
          this.files.dataDir,
          ({ argv, cwd }, signal) =>
            argv[0] === 'destination'
              ? this.nameDestination(run, argv.slice(1))
              : argv[0] === 'call' && calls
                ? this.call(run, input, argv.slice(1), signal)
                : // A handed vault on an SSH host is read, and given a file, through its host (ADR 061).
                  calls && isReachCommand(argv[0])
                  ? reachVault(argv, cwd, run.delegation!, this.remote)
                  : pages && argv[0] === 'page'
                    ? answerPage(argv, pages, reader)
                    : !setup
                      ? Promise.reject(Error('Only "irori call" is available here.'))
                      : setup(argv, cwd, {
                          workspaceId: input.workspace,
                          handedScopes: input.brains?.length ? input.brains : undefined,
                          agent: { agent: input.agent, model: input.model, effort: input.effort },
                          inRoutine: !!run.step,
                          by: `${agentNames[input.agent]} (irori agent)`,
                        }),
          agentEnv(),
        );
        run.env = commands.env;
        run.commands = commands.close;
        // A vault agent's hand-off can take longer than the two minutes Claude
        // Code gives a shell command by default, and than its ten-minute ceiling.
        if (calls && input.agent === 'claude')
          run.env = {
            ...run.env,
            BASH_DEFAULT_TIMEOUT_MS: handOffShellTimeout,
            BASH_MAX_TIMEOUT_MS: handOffShellTimeout,
          };
      } else if (this.setup || pages || run.scratch) {
        // A vault agent's command reaches its own vault alone (ADR 031). On an SSH host it
        // only reads web pages (ADR 101) and names where results go.
        const setup = this.setup;
        const commands = await iroriBridge(
          this.files.dataDir,
          ({ argv, cwd }) =>
            argv[0] === 'destination'
              ? this.nameDestination(run, argv.slice(1))
              : pages && argv[0] === 'page'
                ? answerPage(argv, pages, reader)
                : !setup
                  ? Promise.reject(Error(pageCommandOnly))
                  : setup(argv, cwd, {
                      vault: input.scopeId,
                      by: `${agentNames[input.agent]} (${agentWord(this.files.get(input.scopeId))})`,
                    }),
          agentEnv(),
        );
        run.env = commands.env;
        run.commands = commands.close;
      }
      if (you && input.brains?.length) {
        const elsewhere = this.remote?.list() ?? [];
        const names = brainAgentNames([...this.files.list(), ...elsewhere]);
        const brains = await Promise.all(
          input.brains.map(async (scopeId) => {
            // A vault on an SSH host has no folder here: its host says what it is for.
            const far = elsewhere.find((vault) => vault.scopeId === scopeId);
            if (far) {
              const brief = await this.remote!.brief(scopeId, input.agent).catch(() => ({}));
              return {
                ...brief,
                scopeId,
                name: far.name,
                category: far.category && categoryName(far.category),
                agent: names.get(scopeId)!,
                root: far.root,
                host: far.host.name,
                layers: handedLayers(far),
              };
            }
            const brain = this.files.get(scopeId);
            // The vault's own definition of its agent tells the irori agent what it is for.
            const own = vaultAgentDefinition(
              (await readAgentDefinitions(brain.root)).definitions,
              input.agent,
            );
            return {
              ...(own && { description: own.description }),
              scopeId: brain.scopeId,
              name: brain.name,
              category: brain.category && categoryName(brain.category),
              agent: names.get(brain.scopeId)!,
              root: brain.root,
              layers: handedLayers(brain),
              // A vault without Contents shows no connected folder (ADR 070).
              ...(hasLayer(brain, 'contents') && {
                linked: this.files.cloud?.linkedFolders?.(brain.scopeId),
                readOnly: this.files.cloud?.linkedPaths?.(brain.scopeId, false),
              }),
              work: await this.handedWork(brain.scopeId),
            };
          }),
        );
        const comments = await Promise.all(
          brains.map((brain) =>
            'host' in brain
              ? 0
              : commentsCount(this.files, brain.scopeId).then(
                  (count) => count.comments,
                  () => 0,
                ),
          ),
        );
        run.delegation!.brains = brains;
        // The CLI's models, for the irori agent to choose a hand-off's (ADR 093), as last
        // read: a list not read yet is read meanwhile, for a call that names a model and
        // the next request, and this request does not wait for it.
        const models = this.catalog.known(input.agent, run.account);
        if (!models)
          void this.catalog.models(
            input.agent,
            run.account && run.accountEnv ? { id: run.account, env: run.accountEnv } : undefined,
          );
        promptParts.push(
          brainsCommandPreamble(
            brains,
            comments,
            {
              cli: agentNames[input.agent],
              own: { model: input.model, effort: input.effort },
              ...(models && { models }),
            },
            waitsForReports(run),
          ),
        );
      }
      // What irori is, how the vault is laid out and the `irori` command: whole on
      // a session's first request or after a change, otherwise one line (ADR 039).
      // Its place is kept here; which form goes in is known once the session is.
      const commands = !!(run.commands && this.setup);
      const intro = you
        ? commands
          ? { words: iroriCommandPreamble, pointer: iroriCommandPointer }
          : undefined
        : await this.vaultIntro(input.scopeId, commands, run);
      const introAt = intro ? promptParts.push('') - 1 : -1;
      if (you && run.scratch)
        promptParts.push(
          sessionWork(
            run.scratch.path,
            await this.scratch.days(),
            remoteCenter ?? (input.centerId ? this.files.get(input.centerId) : undefined),
            run.sharedWork,
          ),
        );
      if (run.boardNews) promptParts.push(boardChanged(run.sharedWork!.board!));
      if (input.notePath) {
        await this.files.resolve(input.scopeId, input.notePath);
        promptParts.push(selectedNote(input.notePath));
        // Only when the person asked: which lines are theirs is not needed on every
        // turn. Line numbers are those of the saved bytes the agent is told to read.
        const note = { scopeId: input.scopeId, path: input.notePath };
        const summary = input.personLines
          ? await this.files
              .read(input.scopeId, input.notePath)
              .then((doc) => this.authorship.view(note, doc.text))
              .then(personLinesSummary)
              .catch(() => undefined)
          : undefined;
        if (summary) promptParts.push(summary);
      }
      if (!you) {
        // The comments on the note in hand go with the instruction; without one,
        // a line says where this vault keeps the comments it has.
        const onNote = input.notePath
          ? await readNoteComments(this.files, input.scopeId, input.notePath).catch(() => [])
          : [];
        const words = onNote.length
          ? commentsSummary(input.notePath!, onNote)
          : await commentsCount(this.files, input.scopeId).then(
              ({ comments, files }) => (comments ? commentsPointer(comments, files) : undefined),
              () => undefined,
            );
        if (words) promptParts.push(words);
      }
      // A skill the agent's own Schema lacks may be one of the shared Schema's (ADR 027).
      const selectedSkill = input.skill
        ? ((await findSkill(
            you
              ? await this.you!.schemaFolder(input.workspace)
              : spaceFolder(this.files, input.scopeId),
            input.skill,
          )) ?? (await this.you?.sharedSkill(input.skill)))
        : undefined;
      if (input.skill && !selectedSkill) throw noSkill(input.skill);
      if (selectedSkill)
        this.event(
          run,
          'status',
          t(
            `${selectedSkill.name} スキルの手順で実行します。`,
            `Running with the ${selectedSkill.name} skill's procedure.`,
          ),
        );
      // Without it the end lists nothing; the run goes on either way.
      await this.watch(run).catch(() => {});
      // A hand-off's and a routine's prompts carry irori's words: their task names them. So
      // does a hook's: it is named as the conversation shows it.
      record = await this.knowledge.begin(
        run.id,
        input,
        run.step?.notice ??
          run.title ??
          conversationTitle(run.woken ? shownHooks(input.prompt) : input.prompt),
      );
      if (record.sources.length)
        promptParts.push(
          selectedSources(
            record.sources.map((source) => ({
              scopeId: source.scopeId,
              path: source.path,
              sourceId: source.id,
              sha256: source.hash,
              snapshot: this.knowledge.blobPath(source.hash),
            })),
          ),
        );
      if (run.step) promptParts.push(run.step.preamble);
      const readable = reader && (await pages!.list(reader).catch(() => []));
      if (readable?.length) promptParts.push(readablePages(readable));
      if (input.attachments?.length) {
        run.attached = await Promise.all(
          input.attachments.map(async (ref) => ({
            name: ref.name,
            path: await this.attachments.path(ref),
            image: attachmentImageType(ref.name),
          })),
        );
        promptParts.push(
          attachedFiles(run.attached.map((file) => ({ ...file, image: !!file.image }))),
        );
      }
      promptParts.push(input.prompt);
      // The shared Schema leads every request: whole unless this session already
      // heard it as it is now, then as one line (ADR 027).
      // A Schema irori cannot read now is not a Schema that is gone: what the
      // session heard of it stands, and the agent hears that it was not read.
      let sharedUnread = false;
      const shared = await this.you?.shared().catch((error) => {
        sharedUnread = true;
        this.event(
          run,
          'status',
          t(
            `共通 Schema を読めませんでした: ${String(error)}`,
            `Could not read the shared Schema: ${String(error)}`,
          ),
        );
        return undefined;
      });
      // The skills this CLI does not find itself, the folder's and the shared
      // Schema's, as the CLI's own skills (ADR 049, ADR 066, ADR 090).
      await this.foldersPruned;
      await this.giveSkills(run, input, you, shared);
      // The Schema's hooks: Claude Code runs them itself; irori runs them for every
      // other CLI, with Claude Code's meaning (ADR 058).
      const hooks =
        input.agent === 'claude' ? undefined : await this.schemaHooks(run, input, space.root);
      // Decide which folders will exist before choosing a saved session. The
      // CLI can remember every workspace folder it was given with --add-dir.
      if (input.agent === 'antigravity')
        run.antigravity = antigravityWorkspace(
          run.delegation?.scratch ?? space.root,
          forwardedEvents(hooks?.run).length
            ? antigravityHookFolder(this.files.dataDir, placed.id)
            : undefined,
          run.givenSkills?.root,
          you ? undefined : run.work?.[0],
        );
      // A native session continues only on the device, checkout and access mode it
      // was made with (ADR 017 D7), and with the account whose folder holds it
      // (ADR 115). Native sessions can retain approvals, so a policy change starts
      // a fresh one in the same conversation (ADR 009). A routine's step always
      // starts afresh and is never kept.
      // Claude's native sessions are keyed by the launch directory. Codex forks
      // threads under the same Schema and takes a fresh cwd on every turn.
      const sessionRoot =
        run.antigravity?.key ?? (input.agent === 'claude' && run.delegation?.scratch);
      const place =
        you && sessionRoot
          ? [space.root, sessionRoot].join('\0')
          : (run.antigravity?.key ?? space.root);
      // A further account's sessions are in its folder, so the account is part of where
      // a session is: a version of irori that knows no accounts takes such a session for
      // another place's and starts anew, as this one does for an account it was not made with.
      run.root = rootDigest(run.account ? [place, 'account', run.account].join('\0') : place);
      let saved: string | undefined;
      let branch: string | undefined;
      let untold = false;
      if (!run.step) {
        const { entry, elsewhere } = await this.conversations.native(run.conversationId!);
        if (
          entry &&
          entry.root === run.root &&
          entry.access === run.access &&
          entry.account === run.account &&
          (!entry.branch || branching.has(input.agent))
        ) {
          saved = entry.handle;
          untold = !!entry.untold;
          // After a rewind or in a copy, the session goes on from a point of its own.
          branch = entry.branch?.at;
          run.resumed = saved;
          run.source = entry.compacted ? 'compact' : 'resume';
          // After a compaction what the session heard may be gone: everything goes whole.
          if (!entry.compacted)
            run.heard = {
              shared: entry.shared,
              intro: entry.intro,
              schema: entry.schema,
            };
        } else if (entry || elsewhere) {
          let reason: string;
          if (!entry)
            reason = t(
              'この端末では新しいセッションで続けます。',
              'This device continues in a new session.',
            );
          else if (entry.account !== run.account)
            reason = t(
              'アカウントが変わったため、新しいセッションで続けます。',
              'The account changed, so this continues in a new session.',
            );
          else if (entry.root === run.root)
            reason = t(
              'アクセス設定が変わったため、新しいセッションで続けます。',
              'The access setting changed, so this continues in a new session.',
            );
          else if (run.antigravity)
            reason = t(
              '作業フォルダの構成が変わったため、新しいセッションで続けます。',
              'The workspace folders changed, so this continues in a new session.',
            );
          else
            reason = t(
              '別のフォルダのため、新しいセッションで続けます。',
              'This is another folder, so this continues in a new session.',
            );
          this.event(run, 'status', reason);
        }
      }
      resuming = !!saved;
      run.source ??= 'startup';
      // A CLI that does not say when it compacts a session hears everything whole each time (ADR 058).
      run.pointers = schemaReach[input.agent].compaction;
      if (run.cancelled) return;
      // A CLI's own command (`/compact`) works only as the
      // whole request, so nothing irori adds goes before it, and nothing counts as heard.
      const command =
        !(run.scratch && input.agent === 'antigravity') &&
        !selectedSkill &&
        !run.attached?.length &&
        commandWords.test(input.prompt);
      run.words = input.prompt;
      run.command = command;
      if (intro && !command) promptParts[introAt] = this.said(run, 'intro', intro)[0];
      // A new session in a conversation that already has messages hears them first,
      // as material (ADR 017 D6, D7). So does one not shown to have heard them: it began
      // with a CLI's own command, or the request that told it never reached it.
      const before =
        (!saved || untold) && !run.step
          ? earlierConversation(await this.conversations.said(run.conversationId!, run.id))
          : undefined;
      const earlier = command ? undefined : before;
      // Kept with the session until the run shows the CLI got what it was told. A request
      // that begins a session tells it all there is, were it only itself: one that never
      // arrives is told again. A command tells nothing, and Claude Code's that empty the
      // session leave nothing to tell: the person began anew.
      if (run.step) run.untold = undefined;
      else if (!command) run.untold = before || !saved ? 'request' : undefined;
      else
        run.untold =
          before && !(input.agent === 'claude' && clearingCommand.test(input.prompt))
            ? 'later'
            : undefined;
      if (earlier) {
        promptParts.splice(introAt + 1, 0, earlier);
        this.event(
          run,
          'status',
          t(
            'これまでの会話を新しいセッションに渡しました。',
            'The conversation so far went to the new session.',
          ),
        );
      }
      let prompt = command ? input.prompt : promptParts.join('\n\n');
      if (selectedSkill) prompt = promptWithSkill(selectedSkill, prompt);
      await this.prepareSubAgents(run, input.agent, you, space.root);
      // What this CLI loads itself of its folder's Schema, and what irori gives it (ADR 058).
      const reach = await this.reachFor(
        input.agent,
        space.root,
        run.accountEnv?.[accountFolderVariables.claude],
      );
      run.agentsBesideClaude = !you && reach.claudeMd;
      let folderUnread = false;
      const folder = await this.folderSchemaParts(input, you, reach).catch((error) => {
        folderUnread = true;
        this.event(
          run,
          'status',
          t(
            `このフォルダの Schema を読めませんでした: ${String(error)}`,
            `Could not read this folder's Schema: ${String(error)}`,
          ),
        );
        return undefined;
      });
      if (command) {
        run.sent = { ...run.heard };
        if (run.scratch) {
          if (intro) promptParts[introAt] = intro.words;
          run.commandContext = [
            shared && sharedSchema(shared),
            folder?.part?.words,
            ...promptParts.slice(0, -1),
          ]
            .filter(Boolean)
            .join('\n\n');
        }
      } else {
        const lead = [
          ...(sharedUnread
            ? this.unread(run, 'shared', sharedSchemaUnread())
            : this.said(
                run,
                'shared',
                shared && { words: sharedSchema(shared), pointer: sharedSchemaPointer(shared) },
                sharedSchemaRemoved(),
              )),
          ...(folderUnread
            ? this.unread(run, 'schema', folderSchemaUnread(space.root))
            : this.said(run, 'schema', folder?.part, folderSchemaRemoved(space.root))),
        ];
        if (lead.length) prompt = [...lead, prompt].join('\n\n');
      }
      run.agentsGiven = !!folder?.gave;
      // The composer already shows the CLI, folder, access, model and level, so
      // a turn repeats none of them; only a change of session is worth a line.
      // The Antigravity CLI's models name their level; one sent anyway is not passed on.
      // What runs without asking (hooks, MCP servers, plugins, settings) runs as allowed.
      const sharedHooks =
        input.agent === 'claude'
          ? await this.you?.sharedHooks().catch((error) => {
              throw new NotSent(
                t(
                  `共通 Schema のフックを読めませんでした: ${String(error)}`,
                  `Could not read the shared Schema's hooks: ${String(error)}`,
                ),
              );
            })
          : undefined;
      const places = this.configPlaces(run, space.root);
      const given: FoundConfig[] = [
        ...(sharedHooks
          ? [
              {
                root: 'shared-schema-hooks',
                label: t('共通 Schema のフック', "The shared Schema's hooks"),
                files: Object.keys(sharedHooks),
                digest: digest(JSON.stringify(sharedHooks)),
              },
            ]
          : []),
        ...(hooks?.approvals ?? []),
      ];
      // Full access acts without asking (ADR 009), and so does what it loads: the
      // log names what it took instead of a dialog stopping the run.
      if (run.access === 'full-access') {
        const taken = await this.configApprovals().allow(input.agent, places, given);
        if (taken.length)
          this.event(
            run,
            'status',
            t(
              `フルアクセスのため、確認なしで動く設定を確認せずに使います: ${configNames(taken)}`,
              `In full access, the configuration that runs without asking is used without a question: ${configNames(taken)}`,
            ),
          );
      } else await this.configApprovals().check(input.agent, places, given);
      if (run.cancelled) return;
      if (hooks) {
        // Declined: the run ends as stopped, with nothing sent.
        if (!(await this.acceptMissingHooks(run, input.agent, hooks.run))) {
          run.cancelled = true;
          return;
        }
        run.hooks = hooks.run;
        if (run.source !== 'resume') this.background.get(run.conversationId!)?.forgetStarts();
        // SessionStart and UserPromptSubmit run before the request goes, as in
        // Claude Code; a CLI's own command takes nothing irori would add. A hook that wakes
        // the session neither begins one nor submits a prompt.
        const started =
          run.woken && run.source === 'resume'
            ? []
            : await run.hooks.sessionStart(run.source ?? 'startup');
        if (started.length && !command)
          prompt = `${hookContext('SessionStart', started)}\n\n${prompt}`;
        const submitted = run.woken
          ? { blocked: undefined, context: [] }
          : await run.hooks.userPromptSubmit(prompt);
        if (submitted.blocked)
          throw new NotSent(
            t(
              `UserPromptSubmit フックが指示を止めました: ${submitted.blocked}`,
              `A UserPromptSubmit hook stopped the instruction: ${submitted.blocked}`,
            ),
          );
        if (submitted.context.length && !command)
          prompt = `${prompt}\n\n${hookContext('UserPromptSubmit', submitted.context)}`;
        if (run.halted) throw new NotSent(run.halted);
      }
      if (run.cancelled) return;
      const effort = input.agent === 'antigravity' ? undefined : input.effort;
      // What background hooks said since the last request goes with this one.
      const said = command ? [] : (this.background.get(run.conversationId!)?.take() ?? []);
      if (said.length) prompt = `${prompt}\n\n${backgroundHookFeedback(said)}`;
      run.passing = [...(run.woken ?? []), ...said];
      run.sending = true;
      await this.runCli(run, input, space.root, prompt, saved, branch, effort);
      if (!run.cancelled) run.passing = undefined;
      // Stop hooks, and what a hook said once the turn could not take it, go on in the same session.
      if (run.hooks && !command) await this.afterTurn(run, input, space.root, effort);
      await this.verifyReport(run, input, space.root, effort);
    } catch (e) {
      run.reject(e);
      if (!run.cancelled) {
        outcome = 'failed';
        this.event(run, 'error', (e instanceof Error && e.message) || String(e));
        // A resume that failed before the agent did anything is reported, and this
        // device's handle is set aside: the next instruction starts a new session.
        // A request irori did not send, or one stopped before it went, leaves the session be.
        if (resuming && run.sending && !run.progressed && !(e instanceof NotSent)) {
          this.event(
            run,
            'error',
            t(
              '前回のセッションを引き継げませんでした。次の送信は新しいセッションで始まります。',
              'Could not continue the previous session. The next instruction starts a new one.',
            ),
          );
          await this.conversations.saveNative(run.conversationId!, undefined).catch(() => {});
        }
      }
    } finally {
      run.steering.close();
      // The reply's last words go before the run's end, in the views and the history alike.
      this.flushText(run);
      this.denyRequests(run);
      await this.cancelHeld(run);
      if (run.child) await killTree(run.child).catch(() => {});
      run.commands?.();
      // Hooks that decide nothing finish, unless the run was stopped; SessionEnd
      // hooks hear the run end; hooks still running stop with it. Those in the background
      // go on, but for a run that is one turn: nobody goes on from what they would say.
      if (run.hooks) {
        if (!run.cancelled) await run.hooks.settled();
        await run.hooks.sessionEnd().catch(() => {});
        await run.hooks.runner.stop();
        if (waitsForReports(run)) await this.background.get(run.conversationId!)?.stop();
      }
      // The turn that gave them never reached the agent: they go with the next.
      if (run.passing?.length) this.background.get(run.conversationId!)?.putBack(run.passing);
      // What this session came to, for the others of its task: before a host's copy goes back.
      if (run.sharedWork && run.scratch && !run.closing)
        await this.taskBoard(run.scratch.id, run.scratch.path, {
          id: run.conversationId!,
          outcome: run.cancelled ? 'cancelled' : outcome,
        }).catch((error) => console.warn('The task board could not be written', String(error)));
      if (syncWork) {
        try {
          await syncWork();
        } catch (error) {
          outcome = 'failed';
          this.event(
            run,
            'error',
            t(
              `SSH に同期できません。未送信のファイルを ${run.scratch!.path} に保護しています。 ${error}`,
              `Cannot sync to SSH. Unsent files are protected in ${run.scratch!.path}. ${error}`,
            ),
          );
        }
      }
      // A run refused before it had a work folder ends as soon as it did before tasks.
      if (run.scratch)
        await this.noteTask(run, input).catch((error) =>
          console.warn('The task could not be noted', String(error)),
        );
      await run.scratch
        ?.release()
        .catch((error) => console.warn('Could not refresh session work retention', String(error)));
      run.setup?.forwarded?.close();
      // Do not let a late removal take the next run's hooks with it.
      if (run.antigravity?.hookFolder)
        await rm(run.antigravity.hookFolder, { recursive: true, force: true }).catch(() => {});
      // What the session heard, once the CLI is done with it. A run that was stopped
      // ended no turn: what it did not show, it is not taken to have heard.
      await this.rememberHeard(run, outcome === 'completed' && !run.cancelled).catch(() => {});
      if (run.claudeSkills) await unlinkClaudeSkills(this.files.dataDir, run.id).catch(() => {});
      if (run.givenSkills)
        await removeGivenSkills(this.files.dataDir, run.conversationId!).catch(() => {});
      if (run.codexRoles) await removeCodexRoles(this.files.dataDir, run.id).catch(() => {});
      run.rpc?.fail(Error('Run finished'));
      // Words the CLI wrote while being stopped arrived after the flush above; with
      // the process gone and its stream closed, these are the last.
      this.flushText(run);
      run.ended = true;
      if (run.cancelled) outcome = 'cancelled';
      // Awaited only when there is one: a run refused at once ends without a step more.
      const { watch } = run;
      const changes = watch && (await watch.changes().catch(() => undefined));
      run.watch = undefined;
      if (watch && run.conversationId)
        await this.copies
          .keep(
            run.id,
            {
              scopeId: run.binding.scopeId,
              conversationId: run.conversationId,
              roots: { [run.binding.scopeId]: run.binding.root },
            },
            watch.copies,
          )
          .catch((error) => console.warn('A run’s changes cannot be taken back', String(error)));
      if (record)
        await this.knowledge.finish(record, outcome, changes).catch(() => {
          this.event(
            run,
            'error',
            t(
              '実行結果の記録に失敗しました。資料の保持版は残っています。',
              'Could not record the run result. The kept copies of the materials remain.',
            ),
          );
        });
      const done: AgentEvent = {
        id: randomUUID(),
        runId: run.id,
        type: 'done',
        outcome,
        ...(changes?.length && { changes }),
        text:
          outcome === 'completed'
            ? t('完了', 'Completed')
            : outcome === 'cancelled'
              ? t('停止', 'Stopped')
              : t('失敗', 'Failed'),
      };
      if (run.recorded) {
        try {
          // Where the session stood, for a later turn to go on from (ADR 017 D6).
          const device =
            run.nativeHandle && run.nativeAt && run.root && !run.step
              ? await this.device.id().catch(() => undefined)
              : undefined;
          await this.conversations.finish(
            run.conversationId!,
            done,
            [...run.reached],
            device
              ? {
                  device,
                  root: run.root!,
                  access: run.access,
                  ...(run.account && { account: run.account }),
                  // A turn begun from this point later still has the conversation to hear.
                  ...((run.untold === 'later' ||
                    (run.untold && !run.progressed && outcome !== 'completed')) && {
                    untold: true as const,
                  }),
                  handle: run.nativeHandle!,
                  at: run.nativeAt!,
                }
              : undefined,
          );
        } catch {
          done.outcome = 'failed';
          done.text = t(
            '実行は終了しましたが、会話履歴を保存できませんでした。変更内容を確認してください。',
            'The run finished, but the conversation history could not be saved. Review the changes.',
          );
        }
      }
      if (run.recorded)
        await this.nameSession(run).catch((error) =>
          console.warn('The name of a session could not be read', String(error)),
        );
      // A run that had a conversation is logged; one refused ends as soon as before.
      // What irori asked as the task was closed is in the log as its answer.
      if (run.recorded && !run.closing)
        await this.logRun(run, input, done.outcome ?? outcome, changes ?? []).catch((error) =>
          console.warn('The work log could not be written', String(error)),
        );
      if (run.recorded)
        await this.noteSaved(run, changes ?? []).catch((error) =>
          console.warn('What a run saved could not be noted', String(error)),
        );
      this.runs.delete(run.id);
      if (run.conversationId) {
        if (done.outcome === 'completed') this.completed.add(run.conversationId);
        else this.completed.delete(run.conversationId);
      }
      for (const [scopeId, holders] of this.delegated)
        if (holders.delete(run.id) && !holders.size) this.delegated.delete(scopeId);
      this.publish(run, 'done', done.text, {
        outcome: done.outcome,
        id: done.id,
        ...(done.changes && { changes: done.changes }),
        ...(handed(run) && { handed: true }),
      });
      run.close();
      // A report that waited for this conversation's turn to end is read now.
      if (this.reports.length) this.deliver();
      // So is what a background hook said meanwhile.
      this.wake();
    }
  }
  /** Stops the vault agents' runs your AI's run handed work to. */
  private async cancelHeld(run: Run) {
    await Promise.all([
      ...[...this.runs.values()]
        .filter((held) => held.holder === run.id)
        .map((held) => this.stop(held)),
      // A hand-off on an SSH host stops there; a host that cannot be reached stops it itself.
      ...[...(run.held?.values() ?? [])].map((held) => held.cancel().catch(() => {})),
    ]);
  }
  /**
   * `irori call`: hand-offs from the irori agent's run, each a run of the named
   * vault's agent in that vault, shown in the vault's own log and followed in the
   * irori agent's as a task. One hand-off is answered with its report. Several are
   * checked together before any starts, run at once, and answered with each
   * report under its vault's name (ADR 094). The irori agent may choose the vault
   * agent's model and level for each task (ADR 093).
   */
  private async call(holder: Run, input: StartRun, words: string[], signal: AbortSignal) {
    const calls = handOffCalls(words);
    if (!calls.length || !calls[0].name.trim())
      throw Error('Name a vault and a task: irori call <vault> "<task>".');
    const several = calls.length > 1;
    for (const { name, task } of calls) {
      if (!task.trim())
        throw Error(
          several
            ? `${JSON.stringify(name)} has no task. Follow each vault with its task, one argument in quotes: irori call <vault> "<task>" <vault> "<task>".`
            : 'The task is empty.',
        );
      if (task.length > handOffTaskLimit)
        throw Error(`A task is at most ${handOffTaskLimit} characters.`);
    }
    const why = (error: unknown) => (error instanceof Error ? error.message : String(error));
    const brains = calls.map(({ name }) => {
      try {
        return vaultOf(holder.delegation!, name.trim());
      } catch (error) {
        if (!several) throw error;
        throw Error(`${why(error)} Each vault is followed by its task, one argument in quotes.`);
      }
    });
    const twice = brains.find((brain, index) => brains.indexOf(brain) !== index);
    if (twice)
      throw Error(
        `The ${twice.name} vault is named twice. Hand one task at a time to a vault, and wait for its report before handing it another.`,
      );
    // Every hand-off of the call is checked before any starts.
    const ready = await Promise.all(
      calls.map(({ chosen }, index) =>
        this.handOffTo(holder, input, brains[index], chosen).catch((error) => {
          throw several ? Error(`For ${brains[index].name}: ${why(error)}`) : error;
        }),
      ),
    );
    for (const { brain } of ready) this.mayHandOff(holder, brain, signal);
    // A turn a person follows does not wait (ADR 114): each vault agent works as a
    // sub-session of the conversation, and its report brings a turn of its own. A
    // routine's step and an external tool's job are one turn, which waits for its reports.
    if (!waitsForReports(holder))
      return this.handLater(
        holder,
        input,
        ready,
        calls.map(({ task }) => task),
        signal,
      );
    if (!several) return this.handOver(holder, input, ready[0], calls[0].task, signal);
    const ended = await Promise.allSettled(
      ready.map((to, index) => this.handOver(holder, input, to, calls[index].task, signal)),
    );
    const report = ended
      .map((end, index) =>
        end.status === 'fulfilled'
          ? `irori: the report of ${ready[index].brain.name}\n${end.value}`
          : `irori: no report from ${ready[index].brain.name}\n${why(end.reason)}`,
      )
      .join('\n\n');
    const failed = ready.filter((_, index) => ended[index].status === 'rejected');
    if (failed.length)
      throw new ReportedError(
        `${failed.length} of ${ready.length} hand-offs did not complete: ${failed.map(({ brain }) => brain.name).join(', ')}.`,
        report,
      );
    return report;
  }
  /** A hand-off's vault and what it runs on, the call's choice checked first (ADR 093). */
  private async handOffTo(holder: Run, input: StartRun, brain: HandedVault, chosen: ModelChoice) {
    const runOn = handOffRun(
      chosen.model === undefined && chosen.effort === undefined
        ? { models: [], custom: true }
        : // The hand-off takes the account of the run that hands it, and so its models.
          await this.catalog.models(
            input.agent,
            holder.account && holder.accountEnv
              ? { id: holder.account, env: holder.accountEnv }
              : undefined,
          ),
      agentNames[input.agent],
      { model: input.model, effort: input.effort },
      chosen,
    );
    return { brain, runOn };
  }
  /** Whether nothing keeps an agent from starting now (`mayStart`). */
  private startable() {
    try {
      this.mayStart?.();
      return true;
    } catch {
      return false;
    }
  }
  /** Throws when a hand-off to `brain` cannot start now. */
  private mayHandOff(holder: Run, brain: HandedVault, signal: AbortSignal) {
    if (holder.cancelled || signal.aborted) throw Error('The irori agent’s run has stopped.');
    if (!this.delegated.get(brain.scopeId)?.has(holder.id))
      throw Error(`The ${brain.name} vault is not handed to this request.`);
    if (
      holder.handing?.has(brain.scopeId) ||
      holder.held?.has(brain.scopeId) ||
      [...this.runs.values()].some(
        (run) => run.holder === holder.id && run.binding.scopeId === brain.scopeId,
      )
    )
      throw Error(
        `The ${brain.name} agent is already working on a hand-off. Wait for its report before handing it another.`,
      );
    if (waitsForReports(holder)) return;
    const parent = holder.conversationId!;
    if (
      [...this.subSessions.values()].some(
        (sub) => sub.parent === parent && sub.scopeId === brain.scopeId,
      )
    )
      throw Error(subSessionWorking(brain.name));
    // A report that brings a hand-off that brings a report could go on with nobody there.
    if ((holder.reported || holder.woken) && (this.ownTurns.get(parent) ?? 0) >= ownTurnLimit)
      throw Error(ownTurnsReached(ownTurnLimit));
  }
  /**
   * Hands each task to its vault's agent as a sub-session of the calling turn's
   * conversation, and answers once they have started (ADR 114). A hand-off that did
   * not start is answered here, under its vault's name when there are several.
   */
  private async handLater(
    holder: Run,
    input: StartRun,
    ready: { brain: HandedVault; runOn: HandOffRun }[],
    tasks: string[],
    signal: AbortSignal,
  ) {
    // No vault takes a second task of this turn while its first is starting.
    const handing = (holder.handing ??= new Set());
    for (const { brain } of ready) handing.add(brain.scopeId);
    const started = await Promise.allSettled(
      ready.map((to, index) => this.subSession(holder, input, to, tasks[index], signal)),
    ).finally(() => {
      for (const { brain } of ready) handing.delete(brain.scopeId);
    });
    const names = ready
      .filter((_, index) => started[index].status === 'fulfilled')
      .map(({ brain }) => brain.name);
    const failed = started.flatMap((end, index) =>
      end.status === 'rejected'
        ? [{ name: ready[index].brain.name, reason: end.reason as unknown }]
        : [],
    );
    if (!failed.length) return handedLater(names);
    if (ready.length === 1) throw failed[0].reason;
    const why = (error: unknown) => (error instanceof Error ? error.message : String(error));
    throw new ReportedError(
      `${failed.length} of ${ready.length} hand-offs did not start: ${failed.map(({ name }) => name).join(', ')}.`,
      [
        ...(names.length ? [handedLater(names)] : []),
        ...failed.map(({ name, reason }) => `irori: no hand-off to ${name}\n${why(reason)}`),
      ].join('\n\n'),
    );
  }
  /** Starts one sub-session that `mayHandOff` allowed, and follows it to its report. */
  private async subSession(
    holder: Run,
    input: StartRun,
    { brain, runOn }: { brain: HandedVault; runOn: HandOffRun },
    task: string,
    signal: AbortSignal,
  ) {
    const parent = holder.conversationId!;
    const id = randomUUID();
    const sub: SubSession = {
      parent,
      task: id,
      scopeId: brain.scopeId,
      name: brain.name,
      label: clipStart(task.trim().split('\n')[0], 120),
      // The session's agent reads the report on what this turn runs on.
      input: {
        scopeId: input.scopeId,
        agent: input.agent,
        prompt: task,
        ...(input.access && { access: input.access }),
        ...(input.model && { model: input.model }),
        ...(input.effort && { effort: input.effort }),
        ...(input.brains && { brains: input.brains }),
        ...(input.workspace && { workspace: input.workspace }),
        ...(input.centerId && { centerId: input.centerId }),
      },
      cancel: async () => {},
      asking: new Map(),
      ...(brain.host && { remote: true }),
    };
    // What it asks the person shows in the session too, and is answered in either place:
    // the answer reaches its run by the request's id.
    const follow = (event: AgentEvent) => {
      if (event.type === 'permission' || event.type === 'question') {
        if (brain.host) this.remoteAsked.add(event.requestId!);
        sub.asking.set(event.requestId!, event);
      } else if (event.type === 'status' && event.resolved) {
        this.remoteAsked.delete(event.resolved);
        if (!sub.asking.delete(event.resolved)) return;
      } else return;
      if (this.subSessions.get(id) === sub && !sub.ended) this.told(parent);
    };
    const given: HandedTask = {
      scopeId: brain.scopeId,
      agent: input.agent,
      ...(runOn.model && { model: runOn.model }),
      ...(runOn.effort && { effort: runOn.effort }),
      ...(runOn.chosen && { chosen: true }),
      // As for a hand-off that is waited for: the person's request is the permission.
      access: defaultAgentAccess(input.agent, 'full-access'),
      task,
    };
    const why = (error: unknown) => (error instanceof Error ? error.message : String(error));
    const delegate = (state: Delegate['state']) => ({
      delegate: { scopeId: brain.scopeId, task: id, state },
    });
    // The turn's log names the task, as it does for a hand-off that is waited for.
    const say = (state: Delegate['state'], text: string) => {
      if (!holder.ended) this.event(holder, 'status', text, delegate(state));
    };
    let started: HandOff & { runId?: string };
    if (brain.host) {
      say('started', sub.label);
      try {
        started = await this.remote!.handOff(given, parent, follow);
      } catch (error) {
        say('failed', why(error));
        throw Error(`The ${brain.name} agent did not start: ${why(error)}`);
      }
    } else {
      started = await this.startHanded(
        { ...given, account: holder.account ?? ownAccount },
        { conversationId: parent },
        follow,
        signal,
      );
      say('started', sub.label);
    }
    // The session was stopped while this started: it stops too, as its others did.
    if (holder.cancelled) {
      void started.cancel().catch(() => {});
      say('stopped', handOffStopped());
      throw Error('The irori agent’s run has stopped.');
    }
    sub.cancel = started.cancel;
    this.subSessions.set(id, sub);
    this.told(parent);
    void started.result
      .catch((error): HandOffResult => ({ outcome: 'failed', report: '', error: why(error) }))
      .then((ended) => this.returned(sub, ended));
    // A run this device could not begin is answered here, not in a turn of its own.
    const run = started.runId && this.runs.get(started.runId);
    if (run)
      try {
        await run.accepted;
      } catch (error) {
        if (!sub.silent) {
          sub.silent = true;
          this.subSessions.delete(id);
          this.told(parent);
          say('failed', why(error));
        }
        throw Error(`The ${brain.name} agent did not start: ${why(error)}`);
      }
    // The session was stopped meanwhile, and this sub-session with it.
    if (sub.silent) throw Error('The irori agent’s run has stopped.');
  }
  /** A sub-session ended: its report waits for its session's agent, unless the session was stopped. */
  private returned(sub: SubSession, ended: HandOffResult) {
    sub.asking.clear();
    if (sub.silent || this.subSessions.get(sub.task) !== sub) return;
    const state =
      ended.outcome === 'completed'
        ? 'reported'
        : ended.outcome === 'cancelled'
          ? 'stopped'
          : 'failed';
    const words = ended.report.trim();
    sub.ended = {
      state,
      report: clipStart(
        state === 'reported' ? words : [ended.error, words].filter(Boolean).join('\n\n'),
        reportGiven,
      ),
    };
    this.reports.push(sub);
    this.told(sub.parent);
    this.deliver();
  }
  /**
   * Gives each report that waits to its session's agent, oldest first, in a turn the
   * host starts (ADR 114): once the session's conversation has no turn in progress and
   * no instruction of the person's waiting, and nothing keeps an agent from starting.
   * It is not put in the conversation's queue, which holds only what the person wrote.
   */
  private deliver() {
    clearTimeout(this.delivering);
    this.delivering = undefined;
    const sessions = new Set<string>();
    for (const sub of [...this.reports]) {
      // One turn at a time in a conversation: its next report follows that turn.
      if (sessions.has(sub.parent)) continue;
      sessions.add(sub.parent);
      if (sub.giving || this.conversationRun(sub.parent) || !this.startable()) continue;
      void this.give(sub);
    }
    if (this.reports.length) {
      this.delivering = setTimeout(() => this.deliver(), 500);
      this.delivering.unref();
    }
  }
  private async give(sub: SubSession) {
    const forget = () => {
      this.reports = this.reports.filter((other) => other !== sub);
      if (this.subSessions.get(sub.task) === sub) this.subSessions.delete(sub.task);
      this.told(sub.parent);
    };
    sub.giving = 'starting';
    try {
      // The person's own instructions go first.
      if ((await this.conversations.queuedItems(sub.parent)).length) return;
      if (sub.silent || this.conversationRun(sub.parent) || !this.startable()) return;
      // Its account is being signed out of or removed: the report waits for that, with
      // no turn started and refused meanwhile.
      if (await this.held(sub.input, sub.parent)) return;
      // Another session of its task has the SSH host's copy of their Sandbox out: the
      // report waits for the copy to come back, in the same way.
      const sandbox =
        (await this.conversations.taskOf(sub.parent).catch(() => undefined)) ?? sub.parent;
      if (this.lent.has(sandbox.toLowerCase())) return;
      const { state, report } = sub.ended!;
      // A vault that left the workspace since is handed no more; the turn goes on with the rest.
      const brains = sub.refused
        ? sub.input.brains?.filter(
            (scopeId) =>
              this.remoteVault(scopeId) ||
              this.files.list().some((space) => space.scopeId === scopeId),
          )
        : sub.input.brains;
      const { centerId: center, ...rest } = sub.input;
      const centerId = center && brains?.includes(center) ? center : undefined;
      const runId = this.start(
        {
          ...rest,
          ...(brains && { brains }),
          ...(centerId && { centerId }),
          conversationId: sub.parent,
          prompt: subSessionReport(sub.name, sub.label, state, report),
        },
        undefined,
        undefined,
        undefined,
        undefined,
        { scopeId: sub.scopeId, task: sub.task, state },
      );
      sub.giving = runId;
      await this.runs.get(runId)!.accepted;
      this.ownTurns.set(sub.parent, (this.ownTurns.get(sub.parent) ?? 0) + 1);
      forget();
    } catch (error) {
      // Held since it was asked: the report waits for that, and is given after.
      if (error instanceof AccountHeld || error instanceof WorkLent) return;
      // A conversation that is gone, or that cannot take the turn after a few tries, keeps
      // the report only where the sub-session's own conversation has it.
      sub.refused = (sub.refused ?? 0) + 1;
      if (sub.refused >= 3 || sub.silent) {
        if (!sub.silent)
          console.warn('A sub-session’s report could not be given to its session', String(error));
        forget();
      }
    } finally {
      sub.giving = undefined;
    }
  }
  /**
   * Starts a turn for what a background hook said to wake the agent, in each conversation
   * with no turn in progress (ADR 058): one in progress takes the words itself, or its
   * end comes here again. Like a report, it waits for what keeps an agent from starting,
   * and for the person's own instructions, whose turn takes the words along.
   */
  private wake() {
    clearTimeout(this.waking);
    this.waking = undefined;
    let waits = false;
    for (const [id, hooks] of this.background) {
      if (!hooks.waking || this.conversationRun(id)) continue;
      waits = true;
      if (!hooks.starting && this.startable()) void this.wakeWith(id, hooks);
    }
    if (!waits) return;
    this.waking = setTimeout(() => this.wake(), 500);
    this.waking.unref();
  }
  private async wakeWith(id: string, hooks: BackgroundHooks) {
    hooks.starting = true;
    const queued = async () => (await this.conversations.queuedItems(id)).length > 0;
    // The conversation's own account, whatever its last instruction named.
    const { scopeId, agent, access, model, effort, workspace, centerId, brains } = hooks.input;
    let said: HookWords[] = [];
    let run: Run | undefined;
    try {
      if (await queued()) return;
      if (await this.held({ agent }, id)) return;
      const task = (await this.conversations.taskOf(id).catch(() => undefined)) ?? id;
      if (this.lent.has(task.toLowerCase())) return;
      // Asked again after the waits above. A report's turn takes the words along.
      if (!hooks.waking || this.conversationRun(id) || !this.startable()) return;
      if (this.sendingNow.has(id) || this.reports.some((sub) => sub.parent === id)) return;
      // Hooks and the turns they start could go on with nobody there: the words then wait
      // for the person's next request.
      if ((this.ownTurns.get(id) ?? 0) >= ownTurnLimit) return hooks.rest();
      // A vault that left since is handed no more.
      const here = brains?.filter(
        (brain) =>
          this.remoteVault(brain) || this.files.list().some((space) => space.scopeId === brain),
      );
      said = hooks.take();
      const runId = this.start(
        {
          scopeId,
          agent,
          access,
          model,
          effort,
          workspace,
          ...(here && { brains: here }),
          ...(centerId && here?.includes(centerId) && { centerId }),
          conversationId: id,
          prompt: backgroundHookFeedback(said),
        },
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        said,
      );
      run = this.runs.get(runId)!;
      await run.accepted;
      this.ownTurns.set(id, (this.ownTurns.get(id) ?? 0) + 1);
    } catch (error) {
      // No turn began. What only waits its turn is tried again; for a conversation that
      // cannot take one, the words wait for its next request.
      await run?.closed;
      hooks.putBack(
        said,
        error instanceof AccountHeld ||
          error instanceof WorkLent ||
          !!this.conversationRun(id) ||
          (await queued().catch(() => false)),
      );
    } finally {
      hooks.starting = false;
    }
  }
  /** Runs one hand-off that `mayHandOff` allowed, and answers with its report. */
  private async handOver(
    holder: Run,
    input: StartRun,
    to: { brain: HandedVault; runOn: HandOffRun },
    task: string,
    signal: AbortSignal,
  ) {
    // The vault takes no second hand-off of this run from here on, while its own
    // run is still to start as well.
    const handing = (holder.handing ??= new Set());
    handing.add(to.brain.scopeId);
    try {
      return await this.runHandOff(holder, input, to, task, signal);
    } finally {
      handing.delete(to.brain.scopeId);
    }
  }
  private async runHandOff(
    holder: Run,
    input: StartRun,
    { brain, runOn }: { brain: HandedVault; runOn: HandOffRun },
    task: string,
    signal: AbortSignal,
  ) {
    const id = randomUUID();
    const delegate = (state: Delegate['state']) => ({
      delegate: { scopeId: brain.scopeId, task: id, state },
    });
    // What the irori agent's log shows of the vault agent's run as it goes.
    const follow = (event: AgentEvent) => {
      if (event.type === 'tool')
        this.event(holder, 'tool', event.text, {
          details: event.details,
          call: event.call,
          result: event.result,
          outcome: event.outcome,
          ...delegate('working'),
        });
      // The vault agent's requests are answered where the irori agent's are; the
      // answer reaches the vault agent's run by the request's id.
      else if (event.type === 'permission' || event.type === 'question') {
        if (brain.host) this.remoteAsked.add(event.requestId!);
        (holder.forwarded ??= new Map()).set(
          event.requestId!,
          this.publish(holder, event.type, event.text, {
            requestId: event.requestId,
            details: event.details,
            questions: event.questions,
            ...(event.target && { target: event.target }),
            ...delegate('working'),
          }),
        );
      } else if (event.type === 'status' && event.resolved) {
        this.remoteAsked.delete(event.resolved);
        holder.forwarded?.delete(event.resolved);
        this.publish(holder, 'status', '', {
          resolved: event.resolved,
          ...(event.decision && { decision: event.decision }),
          ...(event.target && { target: event.target }),
        });
      }
    };
    const given: HandedTask = {
      scopeId: brain.scopeId,
      agent: input.agent,
      ...(runOn.model && { model: runOn.model }),
      ...(runOn.effort && { effort: runOn.effort }),
      ...(runOn.chosen && { chosen: true }),
      // The person's request to the irori agent is the permission: a hand-off works
      // without asking, here or on an SSH host (ADR 050 decision 2, amended). A CLI
      // without full access keeps its own settings. A question still reaches the person.
      access: defaultAgentAccess(input.agent, 'full-access'),
      task,
      ...(holder.unattended && { unattended: true }),
    };
    const label = clipStart(task.trim().split('\n')[0], 120);
    let started: HandOff;
    if (brain.host) {
      // The vault's agent runs on its host (ADR 061); the log names the task before the host answers.
      this.event(holder, 'status', label, delegate('started'));
      try {
        started = await this.remote!.handOff(given, holder.conversationId, follow);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.event(holder, 'status', reason, delegate('failed'));
        throw Error(`The ${brain.name} agent did not start: ${reason}`);
      }
      (holder.held ??= new Map()).set(brain.scopeId, started);
    } else {
      started = await this.startHanded(
        { ...given, account: holder.account ?? ownAccount },
        { holder: holder.id },
        follow,
        signal,
      );
      this.event(holder, 'status', label, delegate('started'));
    }
    // Only the hand-off stops: the person's own runs in that vault go on.
    const stop = () => void started.cancel().catch(() => {});
    signal.addEventListener('abort', stop);
    // Stopped while this started, or while its host answered that it took the task.
    if (signal.aborted) stop();
    try {
      const ended = await started.result.catch((error): HandOffResult => ({
        outcome: 'failed',
        report: '',
        error: error instanceof Error ? error.message : String(error),
      }));
      const report = ended.report.trim();
      if (ended.outcome === 'completed') {
        this.event(holder, 'status', report || noReport(), delegate('reported'));
        return report || 'The vault agent finished without a report.';
      }
      // A hand-off the person stopped is stopped, not failed; its log says so in their language.
      const stopped = ended.outcome === 'cancelled';
      this.event(
        holder,
        'status',
        ended.error ?? (stopped ? handOffStopped() : handOffFailed()),
        delegate(stopped ? 'stopped' : 'failed'),
      );
      // The irori agent reads its tool's answer in English.
      const reason = ended.error ?? (stopped ? 'The run was stopped.' : 'The run failed.');
      throw Error(`The ${brain.name} agent did not finish: ${reason}`);
    } finally {
      holder.held?.delete(brain.scopeId);
      signal.removeEventListener('abort', stop);
    }
  }
  /**
   * Starts a vault agent's run on a task handed to it (ADR 050) and follows it to
   * its end. The vault's own definition of its agent goes with the task, and its
   * model is used when it is in the CLI's terms, unless `irori call` chose one for
   * the task (ADR 093). `from` is the irori agent's run
   * when it is one of this device's, else its conversation on the device that
   * handed the task (ADR 061).
   */
  async startHanded(
    task: HandedTask,
    from: { holder: string } | { conversationId?: string },
    follow: (event: AgentEvent) => void = () => {},
    signal?: AbortSignal,
  ): Promise<HandOff & { runId: string }> {
    const own = vaultAgentDefinition(
      (await readAgentDefinitions(this.files.get(task.scopeId).root)).definitions,
      task.agent,
    );
    const model =
      (task.chosen ? task.model : undefined) ?? definitionModel(own, task.agent) ?? task.model;
    // A pull or a save in progress ends first, as it must before a person's run
    // starts. The run starts in the same step as the check, so none begins between.
    while (!this.startable()) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (signal?.aborted) throw Error('The irori agent’s run has stopped.');
    }
    const runId = this.start(
      {
        scopeId: task.scopeId,
        agent: task.agent,
        ...(model && { model }),
        effort: task.effort,
        access: task.access,
        ...(task.account && { account: task.account }),
        prompt: handedTask(task.task, own),
      },
      undefined,
      'holder' in from ? from.holder : undefined,
      undefined,
      conversationTitle(task.task),
    );
    if (!('holder' in from)) this.runs.get(runId)!.handedFrom = from.conversationId ?? '';
    const handOff = this.runs.get(runId)!;
    handOff.unattended = task.unattended;
    const words = new Tail(reportLimit);
    const errors: string[] = [];
    // Registered before the run's first event, which waits for the next tick.
    const result = new Promise<HandOffResult>((resolve) => {
      this.watchers.set(runId, (event) => {
        if (event.type === 'text') words.add(event.text);
        else if (event.type === 'error') errors.push(event.text);
        follow(event);
        if (event.type !== 'done') return;
        this.watchers.delete(runId);
        resolve({
          outcome: event.outcome ?? 'failed',
          report: handOff.correcting
            ? event.outcome === 'completed'
              ? handOff.reply.toString()
              : ''
            : words.toString(),
          ...(errors.length && { error: errors.at(-1) }),
        });
      });
    });
    return { runId, cancel: () => this.cancelRun(runId), result };
  }
  /**
   * Whether Codex took irori's hooks for this thread as trusted and enabled
   * (`hooks/list`), before a turn starts (ADR 058). When it fingerprints them
   * otherwise than irori did, the run starts Codex once more with the trust Codex
   * reported; otherwise nothing is sent, as the Schema's hooks would not run.
   */
  private async checkCodexHooks(
    run: Run,
    rpc: Rpc,
    forwarded: NonNullable<CliSetup['forwarded']>,
    events: string[],
  ) {
    const refused = (why: string) =>
      new NotSent(
        t(
          `Codex が irori のフックを受け付けなかったため、Schema のフック（${events.join(', ')}）を実行できません。指示は送っていません（${why}）。`,
          `Codex did not take irori's hooks, so the Schema's ${events.join(', ')} hooks cannot run. The instruction was not sent (${why}).`,
        ),
      );
    let listed: any;
    try {
      listed = await rpc.request('hooks/list', { threadId: run.threadId });
    } catch (error) {
      throw refused(String(error));
    }
    const mine = new Map<string, any>();
    for (const entry of Array.isArray(listed?.data) ? listed.data : [])
      for (const hook of Array.isArray(entry?.hooks) ? entry.hooks : [])
        for (const event of events)
          if (hook?.command === `${forwarded.launcher} codex ${event} ${forwarded.url}`)
            mine.set(event, hook);
    const missing = events.filter((event) => !mine.has(event));
    if (missing.length)
      throw refused(t(`一覧にない: ${missing.join(', ')}`, `not listed: ${missing.join(', ')}`));
    const untrusted = events.filter((event) => {
      const hook = mine.get(event);
      return !hook.enabled || hook.trustStatus !== 'trusted';
    });
    if (!untrusted.length) return;
    const reported = new Map(
      events.map((event) => {
        const hook = mine.get(event);
        return [event, { key: String(hook.key ?? ''), hash: String(hook.currentHash ?? '') }];
      }),
    );
    if (run.codexTrust || [...reported.values()].some((trust) => !trust.key || !trust.hash))
      throw refused(
        t(`信頼されていない: ${untrusted.join(', ')}`, `untrusted: ${untrusted.join(', ')}`),
      );
    run.codexTrust = reported;
    throw new CodexHooksAgain();
  }
  /**
   * The words for a folder's AGENTS.md Codex says it did not load (an
   * `AGENTS.override.md` beside it, an untrusted project), before the request.
   */
  private async missingCodexInstructions(cwd: string, sources: unknown, prompt: string) {
    if (!Array.isArray(sources)) return prompt;
    const file = path.join(cwd, 'AGENTS.md');
    const text = await fs.readFile(file, 'utf8').catch(() => undefined);
    if (!text?.trim()) return prompt;
    const real = await fs.realpath(file).catch(() => file);
    const loaded = await Promise.all(
      sources.map(async (source) => {
        const value = String(source).startsWith('file://')
          ? decodeURIComponent(new URL(String(source)).pathname)
          : String(source);
        return fs.realpath(value).catch(() => value);
      }),
    );
    if (loaded.includes(real) || loaded.includes(file)) return prompt;
    const instructions = text.trim();
    return `${folderSchema({
      root: cwd,
      cli: agentNames.codex,
      instructions:
        Buffer.byteLength(instructions, 'utf8') <= schemaInline
          ? { file, text: instructions }
          : { file },
      nested: [],
      rules: [],
      skills: [],
    })}\n\n${prompt}`;
  }
  private async codex(
    run: Run,
    cwd: string,
    prompt: string,
    session?: string,
    model?: string,
    effort?: string,
    branch?: string,
    setup?: CliSetup,
  ) {
    const child = codexServer(run.delegation?.scratch ?? cwd, runEnv(run, setup?.env ?? run.env));
    run.child = child;
    let finished = false;
    let failure: Error | undefined;
    const completion = new Promise<void>((resolve) => {
      run.finish = () => {
        finished = true;
        run.steering.close();
        resolve();
      };
    });
    const stderr = new Tail(6000);
    child.stderr!.on('data', (b) => stderr.add(String(b)));
    child.on('close', (code) => {
      // A Codex stopped for the one started in its place (a next turn, or once more for
      // the hooks' trust) may close its pipes after that one has begun: its end is not
      // the end of the turn that went on without it.
      if (run.child !== child) return;
      if (!finished && !run.cancelled)
        failure = Error(
          t(`Codex が終了しました（${code}）: ${stderr}`, `Codex exited (${code}): ${stderr}`),
        );
      run.finish?.();
    });
    const rpc = new Rpc(
      child,
      (m) => {
        if (m.id !== undefined && m.method) {
          void this.codexRequest(run, rpc, m).catch((e) => {
            failure = e;
            run.finish?.();
          });
          return;
        }
        const p = m.params ?? {};
        // The files a change will touch, for the permission it may ask: a sub-agent's too,
        // since its request is answered here.
        if (m.method === 'item/started' && p.item?.type === 'fileChange' && p.item.id)
          (run.fileChanges ??= new Map()).set(String(p.item.id), p.item.changes);
        if (!ownCodexNotice(run, p)) return;
        if (m.method === 'item/agentMessage/delta') this.event(run, 'text', p.delta ?? '');
        // A compaction, automatic or asked for, may have taken irori's words (ADR 058).
        if (m.method === 'item/completed' && p.item?.type === 'contextCompaction') {
          run.compacted = true;
          run.hooks?.postCompact(run.command ? 'manual' : 'auto');
        }
        // A review's findings are its answer, said when it leaves review mode.
        if (m.method === 'item/completed' && p.item?.type === 'exitedReviewMode') {
          if (typeof p.item.review === 'string') this.event(run, 'text', p.item.review);
          return;
        }
        // A step is named as Claude Code names its tool of the same kind. Its thinking
        // is no step, as Claude Code's is not.
        const item = p.item && typeof p.item === 'object' ? p.item : undefined;
        const name = item ? (codexStepName(item) ?? item.type ?? 'tool') : 'tool';
        if (
          m.method === 'item/started' &&
          ![
            'agentMessage',
            'userMessage',
            'reasoning',
            'enteredReviewMode',
            'exitedReviewMode',
          ].includes(item?.type)
        )
          this.event(run, 'tool', name, {
            details: JSON.stringify(item ? itemStart(item) : p.item),
            call: item?.id,
          });
        // A finished item carries its output: a command's, a tool's, the files changed.
        if (
          m.method === 'item/completed' &&
          item &&
          !['agentMessage', 'userMessage', 'reasoning', 'enteredReviewMode'].includes(item.type)
        )
          this.event(run, 'tool', t(`${name} の結果`, `${name} result`), {
            details: JSON.stringify(itemEnd(item)),
            call: item.id,
            result: true,
          });
        if (m.method === 'error') this.event(run, 'error', p.error?.message ?? JSON.stringify(p));
        // A compaction may have taken what the thread heard (ADR 058).
        if (m.method === 'thread/compacted') {
          run.compacted = true;
          if (run.command) run.finish?.();
        }
        if (m.method === 'turn/completed') {
          if (p.turn?.status === 'failed')
            failure = Error(
              p.turn.error?.message ?? t('Codex のターンが失敗しました。', 'Codex turn failed'),
            );
          run.finish?.();
        }
      },
      (error) => {
        if (!finished && !run.cancelled) failure = error;
        run.finish?.();
      },
    );
    run.rpc = rpc;
    await initializeCodex(rpc);
    // The shared Schema's skills, as skills of Codex's own (ADR 066). One that
    // refuses them leaves them to the words.
    if (run.givenSkills)
      await rpc
        .request('skills/extraRoots/set', { extraRoots: [run.givenSkills.skills] })
        .catch((error) =>
          this.event(
            run,
            'status',
            t(
              `共通 Schema のスキルを Codex に渡せませんでした: ${String(error)}`,
              `Could not give the shared Schema's skills to Codex: ${String(error)}`,
            ),
          ),
        );
    // A read-only connection is readable in the sandbox but never a root it may write.
    const folders = [...this.localFolders(run, true), ...(run.work ?? [])];
    const writable = run.access !== 'full-access' && folders.length > 0;
    const forwarded = setup?.forwarded;
    const hooked = forwarded && setup?.codexHooks?.length ? setup.codexHooks : undefined;
    const params = {
      cwd,
      ...(run.commandContext && { developerInstructions: run.commandContext }),
      approvalPolicy: run.access === 'full-access' ? 'never' : 'on-request',
      approvalsReviewer: 'user',
      sandbox: run.access === 'full-access' ? 'danger-full-access' : 'workspace-write',
      config: {
        // A local folder in contents is reached through a link, outside the working
        // directory the sandbox lets the agent change.
        ...(writable && { 'sandbox_workspace_write.writable_roots': folders }),
        // The folder's sub-agents in other formats, as Codex roles (ADR 050).
        ...run.codexRoles,
        // Codex keeps 32 KiB of AGENTS.md by its default, cut without a word (ADR 058).
        project_doc_max_bytes: codexInstructionBytes,
        // The Schema's hooks reach irori through hooks of Codex's own, each
        // trusted by its own hash: Codex's trust for every other hook stays.
        ...(hooked && codexHookConfig(forwarded!.launcher, forwarded!.url, hooked, run.codexTrust)),
      },
      ...(model && { model }),
    };
    // After a rewind or in a copy, a new thread from the session's history through
    // the turn named (ADR 017 D6); the original thread stays as it is.
    const thread = await rpc.request(
      session && branch ? 'thread/fork' : session ? 'thread/resume' : 'thread/start',
      session && branch
        ? { ...params, threadId: session, lastTurnId: branch, excludeTurns: true }
        : session
          ? { ...params, threadId: session }
          : params,
    );
    run.threadId = thread.thread.id;
    run.nativeHandle = run.threadId;
    run.handle = run.threadId;
    await this.saveSession(run, thread.thread.id);
    if (run.cancelled) return;
    // Before any turn: Codex runs irori's hooks, or nothing goes (ADR 058).
    if (hooked) await this.checkCodexHooks(run, rpc, forwarded!, hooked);
    // Codex says which instruction files it loaded; an AGENTS.md it left out goes as words.
    prompt = await this.missingCodexInstructions(cwd, thread.instructionSources, prompt);
    // Codex's app server takes its commands as methods and its skills as items,
    // never as `/name` in a turn's text (ADR 040).
    const words = run.command ? commandWords.exec(run.words ?? '') : null;
    const name = words?.[1];
    const rest = words?.[2]?.trim() ?? '';
    // A compaction or a review is a turn of its own that takes no more words.
    if (name === 'compact' || name === 'review') run.steering.close();
    if (name === 'compact') {
      if (!session) {
        this.event(
          run,
          'status',
          t('まだ要約する会話がありません。', 'There is no conversation to summarize yet.'),
        );
        return;
      }
      await rpc.request('thread/compact/start', { threadId: run.threadId });
      await completion;
      if (failure) throw failure;
      return;
    }
    if (name === 'review') {
      const review = await rpc.request('review/start', {
        threadId: run.threadId,
        delivery: 'inline',
        target: rest ? { type: 'custom', instructions: rest } : { type: 'uncommittedChanges' },
      });
      run.turnId = review?.turn?.id;
      run.nativeAt = run.turnId;
      await completion;
      if (failure) throw failure;
      return;
    }
    // A skill named as `/name`, or as `$name` in the words, goes as an item beside
    // the text, as Codex's own composer sends it.
    const named = new Set(
      [...(run.words ?? '').matchAll(/(?:^|\s)\$([\w:-]+)/g)].map((match) => match[1]),
    );
    if (name) named.add(name);
    const skills = named.size
      ? (await codexSkills(rpc, cwd).catch(() => [])).filter((skill) => named.has(skill.name))
      : [];
    const text =
      name && skills.some((skill) => skill.name === name)
        ? `$${name}${rest ? ` ${rest}` : ''}`
        : prompt;
    const turn = await rpc.request('turn/start', {
      threadId: run.threadId,
      // Codex can set a tool cwd independently of the thread's Schema root.
      ...(this.isYou(run.binding.scopeId) && run.scratch && { cwd: run.scratch.path }),
      input: [
        ...(run.attached ?? [])
          .filter((file) => file.image)
          .map((file) => ({ type: 'localImage', path: file.path })),
        ...skills.map((skill) => ({ type: 'skill', name: skill.name, path: skill.path })),
        { type: 'text', text, text_elements: [] },
      ],
      ...(model && { model }),
      ...(effort && { effort }),
    });
    run.turnId = turn.turn.id;
    run.nativeAt = run.turnId;
    // Words sent now join this turn, which takes them at its next step; a turn that
    // has just ended refuses them, and they start a run of their own (ADR 056).
    const turnId = run.turnId;
    run.steering.open(async (words) => {
      if (finished || run.cancelled) return false;
      try {
        await rpc.request('turn/steer', {
          threadId: run.threadId,
          expectedTurnId: turnId,
          input: [{ type: 'text', text: words, text_elements: [] }],
        });
        return true;
      } catch {
        return false;
      }
    });
    await completion;
    if (failure) throw failure;
  }
  private async codexRequest(run: Run, rpc: Rpc, m: Message) {
    const p = m.params ?? {};
    let result: unknown;
    if (
      m.method === 'item/commandExecution/requestApproval' ||
      m.method === 'item/fileChange/requestApproval'
    ) {
      const change = m.method === 'item/fileChange/requestApproval';
      const changes = change ? run.fileChanges?.get(String(p.itemId)) : undefined;
      const command =
        typeof p.command === 'string'
          ? p.command
          : Array.isArray(p.command)
            ? p.command.map(String).join(' ')
            : '';
      // What the person decides on, whole on the card: the command, or every file the patch
      // changes, and what allowing it grants besides.
      const grants = codexGrants(p);
      const target = [change ? changedFiles(changes) : command, ...grants]
        .filter(Boolean)
        .join('\n');
      // The card opens to what is left: the patch, or the command's folder.
      const more = change
        ? changeDiffs(changes) && `\n${changeDiffs(changes)}`
        : typeof p.cwd === 'string' && t(`フォルダ: ${p.cwd}`, `Folder: ${p.cwd}`);
      const details = [target, more].filter(Boolean).join('\n');
      // The Schema's PermissionRequest hooks may answer before the person (ADR 058).
      const reply =
        (await this.permissionHooks(
          run,
          change ? 'apply_patch' : 'Bash',
          { command: change ? patchOf(changes) : typeof p.command === 'string' ? p.command : '' },
          grants.length > 0,
        )) ??
        (await this.ask(
          run,
          p.reason ??
            (change
              ? t('ファイルの変更の許可', 'Allow this file change')
              : t('実行の許可', 'Allow this action')),
          details,
          undefined,
          { target: target || undefined },
        ));
      result = { decision: reply.allow ? 'accept' : 'decline' };
    } else if (m.method === 'item/tool/requestUserInput') {
      const questions: Question[] = p.questions.map((q: any) => ({
        id: String(q.id),
        title: String(q.question),
        ...(q.header && { header: String(q.header) }),
        ...(Array.isArray(q.options) && q.options.length
          ? { options: q.options.map(questionOption), other: q.isOther === true }
          : { other: true }),
        ...(q.isSecret === true && { secret: true }),
      }));
      // The questions are the card; their protocol has nothing more to show.
      const reply = await this.ask(
        run,
        t('エージェントからの質問', 'Question from the agent'),
        undefined,
        questions,
      );
      result = {
        answers: Object.fromEntries(
          questions.map((q) => [
            q.id,
            {
              answers: reply.allow ? [reply.answers?.[q.id] ?? ''].flat() : [questionDeclined],
            },
          ]),
        ),
      };
    } else if (m.method === 'item/permissions/requestApproval') {
      // Codex grants this for the rest of the turn, which the card says with what it grants.
      const asked = codexAccess(p.permissions);
      const reply = await this.ask(
        run,
        `${p.reason ?? t('追加アクセスの許可', 'Allow additional access')}${t(
          '（この依頼の間）',
          ' (for this request)',
        )}`,
        asked.join('\n'),
        undefined,
        // One grant a line, each whole on the card.
        { target: asked.join('\n') || undefined },
      );
      result = { permissions: reply.allow ? p.permissions : {}, scope: 'turn' };
    } else if (m.method === 'mcpServer/elicitation/request') {
      result = await this.elicit(run, p);
    } else {
      // Unsupported forms/dynamic tools must never be implicitly approved.
      this.event(
        run,
        'error',
        t(
          `未対応の要求を拒否しました: ${m.method}`,
          `Declined an unsupported request: ${m.method}`,
        ),
      );
      refuseCodex(rpc, m, 'This request is not supported by irori yet');
      return;
    }
    rpc.send({ id: m.id, result });
  }
  /**
   * An MCP server's request for the person's input, from Claude Code or Codex:
   * a form's fields become questions, and a link is opened only when the person
   * agrees.
   */
  private async elicit(
    run: Run,
    request: {
      serverName?: string;
      message?: string;
      mode?: string;
      url?: string;
      requestedSchema?: unknown;
    },
    extra: Partial<AgentEvent> = {},
  ): Promise<{
    action: 'accept' | 'decline' | 'cancel';
    content?: Record<string, string | number | boolean | string[]>;
  }> {
    const server = String(request.serverName ?? 'MCP');
    const message = String(request.message ?? '');
    if (request.mode === 'url') {
      const url = String(request.url ?? '');
      const reply = await this.ask(
        run,
        t(
          `${server} がブラウザで開くよう求めています`,
          `${server} asks to open a page in the browser`,
        ),
        { message, url },
        undefined,
        extra,
      );
      if (!reply.allow || !/^https?:\/\//i.test(url)) return { action: 'decline' };
      await this.openUrl?.(url);
      return { action: 'accept' };
    }
    const questions = elicitationQuestions(request.requestedSchema);
    const reply = await this.ask(
      run,
      // The form's words are the server's own; say whose they are.
      message ? `${server}: ${message}` : t(`${server} からの質問`, `Question from ${server}`),
      request,
      questions.length
        ? questions
        : [{ id: 'confirm', title: message, options: [{ label: t('続ける', 'Continue') }] }],
      extra,
    );
    return reply.allow
      ? {
          action: 'accept',
          content: elicitationContent(request.requestedSchema, reply.answers ?? {}),
        }
      : { action: 'decline' };
  }
  private async claude(
    run: Run,
    cwd: string,
    prompt: string,
    session?: string,
    model?: string,
    effort?: string,
    branch?: string,
  ) {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const stderr = new Tail(6000);
    let sawResult = false;
    let streamed = false;
    const delegation = run.delegation;
    // Each tool call's name by its id, for its result.
    const tools = new Map<string, string>();
    // The calls whose sub-agent works in the background.
    const behind = new Set<string>();
    // The folder's sub-agents in other formats, and those it must not use (ADR 050).
    const subAgents = run.subAgents?.foreign ?? [];
    const refused = run.subAgents?.refused ?? [];
    // Attached images go as pictures beside the words; without any, the words alone.
    const images = await Promise.all(
      (run.attached ?? [])
        .filter((file) => file.image)
        .map(async (file) => {
          const bytes = await fs.readFile(file.path).catch(() => undefined);
          return bytes && bytes.length <= inlineImageByteLimit
            ? {
                type: 'image' as const,
                source: {
                  type: 'base64' as const,
                  media_type: file.image as 'image/png',
                  data: bytes.toString('base64'),
                },
              }
            : undefined;
        }),
    ).then((blocks) => blocks.filter((block) => !!block));
    // The request, then any words the person sends while the turn works: Claude Code
    // takes them at its next step without stopping (ADR 056). A CLI command goes alone.
    const input = new MessageChannel<SDKUserMessage>();
    input.push({
      type: 'user',
      message: { role: 'user', content: [...images, { type: 'text', text: prompt }] },
      parent_tool_use_id: null,
    });
    if (run.command) {
      input.close();
      run.steering.close();
    }
    const attachedFolders = (run.attached ?? []).map((file) => path.dirname(file.path));
    // The folder's AGENTS.md, for a session that did not load it (ADR 058); none
    // when irori gave it as words already.
    const loaded = new Set<string>();
    // A CLI's own command takes nothing irori would add.
    let agentsGiven = !!run.agentsGiven || !!run.command;
    const agentsFile = path.join(cwd, 'AGENTS.md');
    const agentsText = agentsGiven
      ? undefined
      : (await fs.readFile(agentsFile, 'utf8').catch(() => undefined))?.trim();
    const agentsKnown = claudeLoadsAgents.get(cwd);
    const agents = agentsText
      ? {
          file: await fs.realpath(agentsFile).catch(() => agentsFile),
          words: folderInstructionsMissing(
            agentNames.claude,
            agentsFile,
            Buffer.byteLength(agentsText, 'utf8') <= schemaInline ? agentsText : undefined,
          ),
        }
      : undefined;
    // The shared Schema's hooks run beside the folder's own (ADR 048).
    const sharedHooks = await this.you?.sharedHooks().catch((error) => {
      this.event(
        run,
        'status',
        t(
          `共通 Schema のフックを読めませんでした: ${String(error)}`,
          `Could not read the shared Schema's hooks: ${String(error)}`,
        ),
      );
      return undefined;
    });
    const readOnly = this.localFolders(run, false).map(
      (folder) => `Edit(${claudeRulePath(folder)}/**)`,
    );
    // Full access asks nothing (ADR 009): Claude Code skips its own checks, and so
    // do its sub-agents. As root it would not start so, and in its default mode a
    // background sub-agent's request is refused without asking anyone; so as root
    // it is told what full access means, that this place is the person's to risk.
    const full = run.access === 'full-access';
    const env = runEnv(run);
    if (full && claudeRefusesBypass(env)) env.IS_SANDBOX = '1';
    // A turn's result does not end the session while a background sub-agent works:
    // Claude Code stays busy until it is done. The SDK closes Claude Code's input
    // only then, or ten minutes after the last result, and with the input closed
    // Claude Code cancels every call whose hook irori answers (Write and Edit, below),
    // telling the agent the person refused it. So both wait for the background
    // agents however long they work; the person can still stop the run.
    env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '0';
    const schema = delegation
      ? await claudeSchemaSettings(cwd, delegation.scratch!, sharedHooks)
      : undefined;
    const response = query({
      prompt: input,
      options: {
        cwd: delegation?.scratch ?? cwd,
        pathToClaudeCodeExecutable: 'claude',
        env,
        settingSources: delegation ? ['user'] : ['user', 'project', 'local'],
        ...((schema || sharedHooks || readOnly.length || run.agentsBesideClaude) && {
          settings: {
            ...(schema ?? (sharedHooks && { hooks: sharedHooks })),
            // A read-only connection stays read-only for Claude Code's file tools.
            ...(readOnly.length && {
              permissions: {
                ...schema?.permissions,
                deny: [...(schema?.permissions?.deny ?? []), ...readOnly],
              },
            }),
            // AGENTS.md is the Schema's instructions: read beside a CLAUDE.md too (ADR 058).
            ...(run.agentsBesideClaude && {
              pluginConfigs: {
                [`${claudeAgentsPlugin}@builtin`]: {
                  options: { instructionFiles: 'claude-md-and-agents-md' },
                },
              },
            }),
          } as Settings,
        }),
        systemPrompt: {
          type: 'preset',
          preset: 'claude_code',
          ...(run.commandContext && { append: run.commandContext }),
        },
        permissionMode: full ? 'bypassPermissions' : 'default',
        allowDangerouslySkipPermissions: full,
        includePartialMessages: true,
        resume: session,
        // After a rewind or in a copy, a new session from the entry named (ADR 017 D6).
        ...(session && branch && { resumeSessionAt: branch, forkSession: true }),
        ...(model && { model }),
        ...(effort && { effort: effort as EffortLevel }),
        ...(subAgents.length && {
          agents: Object.fromEntries(
            subAgents.map((item) => [
              item.name,
              { description: item.description, prompt: item.instructions },
            ]),
          ),
        }),
        ...(refused.length && { disallowedTools: refused.map((name) => `Agent(${name})`) }),
        ...((delegation ||
          run.step ||
          this.localFolders(run).length ||
          run.work?.length ||
          run.claudeSkills ||
          attachedFolders.length) && {
          additionalDirectories: [
            ...(run.claudeSkills ? [run.claudeSkills] : []),
            ...(delegation ? onThisDevice(delegation).map((brain) => brain.root) : []),
            ...(run.step?.directories ?? []),
            ...this.localFolders(run),
            ...(delegation ? [] : (run.work ?? [])),
            ...attachedFolders,
          ],
        }),
        onElicitation: (request) => this.elicit(run, request),
        // Told when it matters rather than on every turn: before an edit would
        // change lines the person wrote or revised, Claude Code hears which.
        hooks: {
          // Which instruction files Claude Code loaded; an AGENTS.md it did not
          // load goes with the request (ADR 058).
          InstructionsLoaded: [
            {
              hooks: [
                async (input) => {
                  if (input.hook_event_name === 'InstructionsLoaded')
                    loaded.add(await fs.realpath(input.file_path).catch(() => input.file_path));
                  return {};
                },
              ],
            },
          ],
          UserPromptSubmit: [
            {
              hooks: [
                async () => {
                  if (!agents || agentsGiven || loaded.has(agents.file) || agentsKnown) return {};
                  agentsGiven = true;
                  // Said only when the folder's previous session showed it missing;
                  // before any session there it is given without a word.
                  if (agentsKnown === false)
                    this.event(
                      run,
                      'status',
                      t(
                        'Claude Code がこのフォルダの AGENTS.md を読み込まなかったため、irori が依頼と一緒に渡しました。',
                        "Claude Code did not load this folder's AGENTS.md, so irori gave it with the request.",
                      ),
                    );
                  return {
                    hookSpecificOutput: {
                      hookEventName: 'UserPromptSubmit',
                      additionalContext: agents.words,
                    },
                  };
                },
              ],
            },
          ],
          PreToolUse: [
            {
              matcher: writeToolMatcher,
              hooks: [
                async (input) => {
                  if (input.hook_event_name !== 'PreToolUse') return {};
                  // Your AI writes in its own folder; a brain's files change only
                  // through that brain's vault agent, with `irori call`.
                  if (delegation) {
                    const decision = writeDecision(delegation, toolFile(input.tool_input) ?? '');
                    if (!decision.allow)
                      return {
                        hookSpecificOutput: {
                          hookEventName: 'PreToolUse',
                          permissionDecision: 'deny',
                          permissionDecisionReason: decision.reason,
                        },
                      };
                  }
                  // Quick: Claude Code cancels a background sub-agent's edit
                  // whose hook it is still waiting on, so this waits on no Git.
                  const context = await personLinesNotice(
                    this.files,
                    this.authorship,
                    run.binding.scopeId,
                    input.tool_name,
                    input.tool_input,
                    { quick: true },
                  ).catch(() => undefined);
                  return context
                    ? {
                        hookSpecificOutput: {
                          hookEventName: 'PreToolUse',
                          additionalContext: context,
                        },
                      }
                    : {};
                },
              ],
            },
          ],
          // A file is read before it is edited: its repository notes are read
          // then, in the background, for the quick check above.
          PostToolUse: [
            {
              matcher: 'Read',
              hooks: [
                async (input) => {
                  if (input.hook_event_name === 'PostToolUse')
                    void warmPersonLines(
                      this.files,
                      this.authorship,
                      run.binding.scopeId,
                      input.tool_input,
                    );
                  return {};
                },
              ],
            },
          ],
        },
        abortController: run.abort,
        spawnClaudeCodeProcess: (options) => {
          const child = launch(options.command, options.args, options.cwd ?? cwd, options.env);
          run.child = child;
          child.stderr!.on('data', (b) => stderr.add(String(b)));
          return child as ChildProcessWithoutNullStreams;
        },
        canUseTool: async (tool, input, { signal }) => {
          const ask = (text: string, questions?: Question[]) =>
            this.ask(run, text, input, questions, { signal });
          if (tool === 'AskUserQuestion') {
            // Claude Code always lets the person answer in words of their own.
            const questions: Question[] = (input.questions as any[]).map((q) => ({
              id: String(q.question),
              title: String(q.question),
              ...(q.header && { header: String(q.header) }),
              options: Array.isArray(q.options) ? q.options.map(questionOption) : undefined,
              multiple: q.multiSelect === true,
              other: true,
            }));
            const reply = await ask(
              t('Claude Code からの質問', 'Question from Claude Code'),
              questions,
            );
            return reply.allow
              ? {
                  behavior: 'allow',
                  updatedInput: {
                    ...input,
                    answers: Object.fromEntries(
                      Object.entries(reply.answers ?? {}).map(([key, value]) => [
                        key,
                        Array.isArray(value) ? value.join(', ') : value,
                      ]),
                    ),
                  },
                }
              : { behavior: 'deny', message: questionDeclined };
          }
          // A question still goes to the person; a permission in full access does not.
          if (full) return { behavior: 'allow', updatedInput: input };
          const reply = await ask(t(`${tool} の許可`, `Allow ${tool}`));
          return reply.allow
            ? { behavior: 'allow', updatedInput: input }
            : { behavior: 'deny', message: permissionDenied };
        },
      },
    });
    run.steering.open(
      async (words) =>
        !run.cancelled &&
        input.push({
          type: 'user',
          message: { role: 'user', content: [{ type: 'text', text: words }] },
          parent_tool_use_id: null,
          priority: 'next',
        }),
    );
    try {
      for await (const msg of response) {
        if (run.cancelled) break;
        // A compaction may have taken what the session heard (ADR 058).
        if (msg.type === 'system' && msg.subtype === 'compact_boundary') run.compacted = true;
        if (msg.type === 'system' && msg.subtype === 'init') {
          claudeLoadsAgents.set(
            cwd,
            (msg.plugins ?? []).some((plugin) => plugin.name === claudeAgentsPlugin),
          );
          run.nativeHandle = msg.session_id;
          await this.saveSession(run, msg.session_id);
        }
        // A sub-agent's words stay with its hand-off; the reply shown is the
        // main conversation's.
        const main = !('parent_tool_use_id' in msg) || !msg.parent_tool_use_id;
        // The turn's last entry in the session, where a later turn can go on from.
        if (
          main &&
          (msg.type === 'assistant' || (msg.type === 'user' && !('isReplay' in msg))) &&
          msg.uuid
        )
          run.nativeAt = msg.uuid;
        if (msg.type === 'stream_event' && main) {
          const event = msg.event;
          if (event.type === 'message_start') streamed = false;
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            streamed = true;
            this.event(run, 'text', event.delta.text);
          }
        }
        // A sub-agent's steps name the call that started it (ADR 117).
        const parent = main ? undefined : msg.parent_tool_use_id!;
        if (msg.type === 'assistant')
          for (const block of msg.message.content) {
            if (block.type === 'text' && !streamed && main) this.event(run, 'text', block.text);
            if (block.type !== 'tool_use') continue;
            tools.set(block.id, block.name);
            this.event(run, 'tool', block.name, {
              details: JSON.stringify(block.input),
              call: block.id,
              ...(parent && { parent }),
            });
          }
        const resultOf = (call: string, extra: Partial<AgentEvent>) => {
          const name = tools.get(call) ?? 'Tool';
          this.event(run, 'tool', t(`${name} の結果`, `${name} result`), {
            call,
            result: true,
            ...(parent && { parent }),
            ...extra,
          });
        };
        // A sub-agent in the background answers its call at once, before it has worked: it
        // ends when Claude Code says so, with its report.
        if (msg.type === 'system' && msg.subtype === 'task_started' && msg.tool_use_id) {
          if (msg.is_backgrounded && tools.has(msg.tool_use_id)) behind.add(msg.tool_use_id);
        } else if (msg.type === 'system' && msg.subtype === 'task_notification') {
          if (msg.tool_use_id && behind.delete(msg.tool_use_id))
            resultOf(msg.tool_use_id, {
              details: msg.summary,
              ...(msg.status === 'failed' && { outcome: 'failed' as const }),
              ...(msg.status === 'stopped' && { outcome: 'cancelled' as const }),
            });
        }
        // Each tool's result comes back in the next user message; a hand-off's is its report.
        if (msg.type === 'user' && !('isReplay' in msg) && Array.isArray(msg.message.content))
          for (const block of msg.message.content) {
            if (block.type !== 'tool_result') continue;
            resultOf(block.tool_use_id, {
              details:
                typeof block.content === 'string' ? block.content : JSON.stringify(block.content),
              // The tool failed or was refused, as Claude Code marks it.
              ...(block.is_error === true && { outcome: 'failed' as const }),
              ...(behind.has(block.tool_use_id) && { result: undefined }),
            });
          }
        if (msg.type === 'result') {
          sawResult = true;
          // The turn is over: what was sent before it ended is read, nothing after. The
          // CLI ends once it has answered all of it.
          run.steering.close();
          input.close();
          if (msg.is_error)
            throw Error(
              'errors' in msg
                ? msg.errors.join('\n')
                : t('Claude Code がエラーを返しました。', 'Claude Code reported an error'),
            );
        }
      }
      if (!sawResult && !run.cancelled)
        throw Error(
          t(
            `Claude Code が結果を返さずに終了しました: ${stderr}`,
            `Claude Code ended before a result: ${stderr}`,
          ),
        );
    } finally {
      run.steering.close();
      input.close();
      response.close();
    }
  }
}
