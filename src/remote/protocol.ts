import { z } from 'zod';
import { hostArguments, type HostHandlers } from '../domain/host-requests';
import { attachmentByteLimit, attachmentRef } from '../domain/attachments';
import { agentEffort, agentModel } from '../domain/conversation';
import { agentAccessModes, agentIds, type AgentEvent, type HostEvent } from '../domain/types';
import { categoryText } from '../domain/brains';
import { layerSelection } from '../domain/layers';
import { languages } from '../domain/i18n';
import { remotePath, sentFileName, type RemoteHostAbout } from '../domain/remote-hosts';
import { githubCloneURL, isBranchName } from '../domain/git';
import { broughtChunkBytes } from '../domain/connections';
import { deviceDays, resultPlace } from '../domain/task';
import type { VaultRead } from '../host/vault-reads';
import type { HandOffResult } from '../agents/remote-vaults';
import { waitingLogId } from './log-outbox';

/**
 * The operations of the HostAPI that a vault host answers for the vaults on its
 * SSH host, under the names and with the arguments the window uses (ADR 061).
 */
export const forwardedReads = [
  'entries',
  'read',
  'findNote',
  'lostNotes',
  'readImage',
  'viewerBytes',
  'previewBytes',
  'trashedNotes',
  'search',
  'backlinks',
  'referringLinks',
  'resolveLink',
  'knowledgeHistory',
  'gitStatus',
  'gitDiff',
  'gitHistory',
  'gitCommitDiff',
  'gitConflict',
  'gitSubmodules',
  'gitIdentity',
  'gitBranches',
  'ontology',
  'ontologyPages',
  'notePages',
  'skillReach',
  'workFolder',
  'notesDeclaration',
  'pageProperties',
  'noteAuthorship',
  'noteComments',
  'skills',
  'schemaSettings',
  'readSchemaFile',
  'skillFiles',
] as const satisfies readonly (
  VaultRead | 'skills' | 'schemaSettings' | 'readSchemaFile' | 'skillFiles'
)[];
export type ForwardedRead = (typeof forwardedReads)[number];
export const isForwardedRead = (method: string): method is ForwardedRead =>
  (forwardedReads as readonly string[]).includes(method);

/**
 * The operations of the HostAPI on a vault's own agent and its conversations,
 * which a vault host answers for the vaults on its SSH host: the agent runs and
 * its conversations are kept there (ADR 061, amended 0.2.79).
 */
export const forwardedAgent = [
  'agentCommands',
  'agentConversations',
  'agentConversation',
  'createConversation',
  'homeSessions',
  'agentTasks',
  'createTaskConversation',
  'joinTask',
  'renameTask',
  'taskSandbox',
  'taskFileBytes',
  'takeOut',
  'proposeDestinations',
  'extendTask',
  'deleteSandbox',
  'closeTask',
  'renameConversation',
  'pinConversation',
  'archiveConversation',
  'setConversationClosed',
  'trashConversation',
  'deleteConversation',
  'queueAgentMessage',
  'removeQueuedMessage',
  'startNextQueued',
  'sendQueuedNow',
  'rewindConversation',
  'forkConversation',
  'runFiles',
  'putRunFiles',
  'start',
  'cancel',
] as const satisfies readonly (keyof HostHandlers)[];
export type ForwardedAgent = (typeof forwardedAgent)[number];
/** Those of them that read or change one task's Sandbox, or close the task. */
export const taskChanges = [
  'taskSandbox',
  'taskFileBytes',
  'takeOut',
  'proposeDestinations',
  'extendTask',
  'deleteSandbox',
  'closeTask',
] as const satisfies readonly ForwardedAgent[];
export const isTaskChange = (method: string): method is (typeof taskChanges)[number] =>
  (taskChanges as readonly string[]).includes(method);
export const isForwardedAgent = (method: string): method is ForwardedAgent =>
  (forwardedAgent as readonly string[]).includes(method);
/**
 * The operations of the HostAPI on a vault's connected folders, which a vault host
 * answers for the vaults on its SSH host: a folder connected there is a folder of that
 * host, linked into the vault's Contents as on the person's device (ADR 083). Whatever
 * path one names is the host's.
 */
export const forwardedConnections = [
  'cloudConnections',
  'contentsStrays',
  'addLocalFolder',
  'bindLocalFolder',
  'connectCloud',
  'disconnectCloud',
  'renameCloud',
  'removeCloud',
  'setCloudAccess',
  'adoptStray',
  'removeStray',
] as const satisfies readonly (keyof HostHandlers)[];
export type ForwardedConnection = (typeof forwardedConnections)[number];
export const isForwardedConnection = (method: string): method is ForwardedConnection =>
  (forwardedConnections as readonly string[]).includes(method);
/**
 * The operations of the HostAPI that change files, which a vault host answers for the
 * Contents of the vaults on its SSH host, as the main process does on the person's
 * device (ADR 084): new files, folders and notes, files brought in piece by piece,
 * renames and moves, copies, deletion to the host's trash, and saves. They change
 * knowledge (ADR 085) and the Schema (ADR 086) too.
 */
export const forwardedContents = [
  'createEntry',
  'appendEntry',
  'discardEntry',
  'createCloudNote',
  'moveEntry',
  'copyEntry',
  'trashEntry',
  'save',
  'draft',
  'saveImage',
] as const satisfies readonly (keyof HostHandlers)[];
export type ForwardedContents = (typeof forwardedContents)[number];
export const isForwardedContents = (method: string): method is ForwardedContents =>
  (forwardedContents as readonly string[]).includes(method);
/**
 * The operations of the HostAPI that change a vault's knowledge, which a vault host
 * answers for the vaults on its SSH host as the main process does on the person's
 * device (ADR 085): new notes and today's note, moves and deletions that carry links,
 * comments and material IDs, restoring a deleted note, comments, the indexes, and a
 * move into another vault on the same host. Edits through `forwardedContents` reach
 * knowledge too.
 */
export const forwardedKnowledge = [
  'createNote',
  'dailyNote',
  'moveNote',
  'trashNote',
  'restoreNote',
  'addNoteComment',
  'removeNoteComment',
  'vaultMoveLinks',
  'moveToVault',
  'updateIndexes',
  'rebindSource',
  'registerArtifact',
] as const satisfies readonly (keyof HostHandlers)[];
export type ForwardedKnowledge = (typeof forwardedKnowledge)[number];
export const isForwardedKnowledge = (method: string): method is ForwardedKnowledge =>
  (forwardedKnowledge as readonly string[]).includes(method);
/**
 * The operations of the HostAPI that change a vault's settings, which a vault host
 * answers for the vaults on its SSH host as the main process does on the person's
 * device (ADR 086): the Schema's settings (instructions, rules, skills, hooks) and the
 * vault's own: its name, category, look and icon, its layers and their folders. The
 * window keeps its record of such a vault up to date after a change.
 */
export const forwardedSettings = [
  'writeSchemaFile',
  'moveSkill',
  'saveVaultSettings',
] as const satisfies readonly (keyof HostHandlers)[];
export type ForwardedSettings = (typeof forwardedSettings)[number];
export const isForwardedSettings = (method: string): method is ForwardedSettings =>
  (forwardedSettings as readonly string[]).includes(method);
/**
 * The operations of the HostAPI that write a vault's Git repository, which a vault host
 * answers for the vaults on its SSH host as the main process does on the person's
 * device (ADR 087): staging, discarding a change, commits, Fetch, Pull, merging and Push, switching
 * branches, resolving a conflict, starting Git, removing a lock an interrupted Git
 * left, fetching and adding submodules, and the Git author there.
 * Git runs on the host, with the host's configuration, credentials and SSH keys.
 */
export const forwardedGit = [
  'gitStage',
  'gitStageMany',
  'gitDiscard',
  'gitCommit',
  'gitSync',
  'gitSwitchBranch',
  'gitResolve',
  'gitInit',
  'gitRemoveLock',
  'gitSubmoduleInit',
  'gitSubmoduleAdd',
  'saveHostGitAuthor',
] as const satisfies readonly (keyof HostHandlers)[];
export type ForwardedGit = (typeof forwardedGit)[number];
export const isForwardedGit = (method: string): method is ForwardedGit =>
  (forwardedGit as readonly string[]).includes(method);
/**
 * How many of an operation's arguments a vault host takes, for those whose last
 * names the irori agent's workspace, which a vault's conversations are not kept by.
 * The rest are sent as they are, less any left out at the end: a line of the
 * protocol is JSON, where an argument left out in the middle would arrive as null.
 */
export const hostArity: Partial<Record<ForwardedAgent, number>> = {
  agentConversations: 1,
  agentConversation: 3,
  createConversation: 2,
  agentTasks: 1,
  createTaskConversation: 3,
  joinTask: 3,
  renameTask: 3,
  taskSandbox: 2,
  taskFileBytes: 3,
  takeOut: 4,
  proposeDestinations: 2,
  extendTask: 2,
  deleteSandbox: 2,
  closeTask: 2,
  startNextQueued: 2,
  sendQueuedNow: 3,
  rewindConversation: 3,
  forkConversation: 3,
};
/** Those of them that name a conversation first rather than a vault. */
export const byConversation = [
  'renameConversation',
  'pinConversation',
  'archiveConversation',
  'setConversationClosed',
  'trashConversation',
  'deleteConversation',
  'removeQueuedMessage',
] as const satisfies readonly ForwardedAgent[];
export const isByConversation = (method: string): method is (typeof byConversation)[number] =>
  (byConversation as readonly string[]).includes(method);

const id = z.uuid();
const name = z.string().trim().min(1).max(120);
/** The largest file sent into a work folder: what `irori send` takes. */
export const sentFileLimit = 20 * 1024 * 1024;

/** A task handed to a vault's agent on its host. */
export const handedTask = z.object({
  scopeId: id,
  agent: z.enum(agentIds),
  model: agentModel.optional(),
  effort: agentEffort.optional(),
  // A host before 0.3.60 leaves it out, and the vault's own definition's model stands.
  chosen: z.boolean().optional(),
  access: z.enum(agentAccessModes),
  task: z.string().min(1).max(32000),
  unattended: z.boolean().optional(),
});

/**
 * A new vault the irori agent makes on the host (ADR 074): a new folder that
 * is made a Git repository, or a clone of a GitHub repository, in `parent`
 * (the host's home when none is named), registered with its first commit.
 */
export const newVault = z.object({
  parent: remotePath.nullish(),
  folder: name,
  name,
  category: categoryText.nullish(),
  layers: layerSelection.nullish(),
  url: z
    .string()
    .max(4096)
    .refine((url) => !!githubCloneURL(url))
    .nullish(),
  /** The branch the clone of `url` checks out; the one its HEAD names when not given. */
  branch: z.string().refine(isBranchName).nullish(),
});
export type NewVault = z.input<typeof newVault>;

/** What a vault host answers beside the HostAPI's reads. */
export const hostOperations = {
  spaces: z.tuple([]),
  folders: z.tuple([remotePath.optional()]),
  // JSON carries a missing category or choice of layers as null.
  registerVault: z.tuple([remotePath, name, categoryText.nullish(), layerSelection.nullish()]),
  newVault: z.tuple([newVault]),
  unregisterVault: z.tuple([id]),
  brief: z.tuple([id, z.enum(agentIds)]),
  sendFile: z.tuple([
    id,
    sentFileName,
    z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength <= sentFileLimit),
    id,
  ]),
  checkResults: z.tuple([id, z.array(z.string().max(4096)).max(64)]),
  locateAgentPath: z.tuple([id, z.string().min(1).max(4096)]),
  /** What waits here for the work log on the person's device, of these vaults, and what it has of it. */
  waitingLog: z.tuple([z.array(id).max(200)]),
  takenLog: z.tuple([z.array(waitingLogId).max(10_000)]),
  /** What of a Sandbox here the device saved on another computer leaves it. */
  tookOut: z.tuple([id, id, z.string().min(1).max(4096), resultPlace, z.hash('sha256')]),
  chooseSandboxDays: z.tuple([deviceDays]),
  openWork: z.tuple([id, id]),
  closeWork: z.tuple([
    id,
    id,
    z.array(z.object({ path: z.string(), bytes: z.instanceof(Uint8Array) })).nullable(),
  ]),
  removeWork: z.tuple([id, id]),
  handOff: z.tuple([handedTask, id.optional()]),
  handOffState: z.tuple([id]),
  awaitHandOff: z.tuple([id]),
  cancelHandOff: z.tuple([id]),
  forgetHandOff: z.tuple([id]),
  /** A file the person attached on their device, kept under its id for an instruction there. */
  attach: z.tuple([
    attachmentRef,
    z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength <= attachmentByteLimit),
  ]),
  respond: hostArguments.respond,
  /** A picture a tool of a run here saw or made (ADR 105). */
  attachmentImage: z.tuple([id]),
  /**
   * A file or folder of a vault here, as a copy into a vault elsewhere carries it, and
   * a piece of one of its files: the person's device writes the copy (ADR 084).
   */
  copyTree: z.tuple([id, z.string().min(1).max(4096)]),
  copyPiece: z.tuple([
    id,
    z.string().min(1).max(4096),
    z.string().max(4096),
    z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    z.number().int().min(1).max(broughtChunkBytes),
  ]),
} as const;
export type HostOperation = keyof typeof hostOperations;

/** What a vault host says unasked: what the windows hear, and that a fact waits for the work log. */
export type VaultHostEvent = HostEvent | { type: 'log' };

/** Where a hand-off stands on its host. */
export type HandOffState =
  | { state: 'unknown' }
  | { state: 'running'; pending: AgentEvent[] }
  | ({ state: 'done' } & HandOffResult);

/** What this device says when it attaches, and what the vault host answers. */
export const attachRequest = z.object({
  /** The version of the vault host this device carries. */
  version: z.string().min(1).max(80),
  language: z.enum(languages),
  /**
   * How many days a Sandbox is kept: the device's setting holds on its hosts too. Not said
   * by a login that only looks at what runs here, nor by a version before the setting.
   */
  sandboxDays: deviceDays.optional(),
  /** The last event this device got, to be sent what came after it. */
  resume: z.number().int().min(0).optional(),
});
export type AttachRequest = z.infer<typeof attachRequest>;
export interface AttachReply {
  version: string;
  about: RemoteHostAbout;
  /** The number of the newest event. */
  seq: number;
  /** Whether every event after `resume` is being sent; otherwise some were dropped. */
  resumed: boolean;
  /** Whether an agent run is in progress on the host. */
  running: boolean;
}

/** The line a vault host prints before the frames begin, after whatever a login shell printed. */
export const attachedLine = 'IRORI-HOST 1';
/**
 * The line the starter prints instead when the vault host is not installed yet.
 * The same login then takes what is missing: one login is one sign-in, and a
 * person who types a verification code types it once.
 */
export const needsLine = 'IRORI-NEEDS';
/** What the starter prints once a part it was sent is in place, or could not be put there. */
export const doneLine = 'IRORI-DONE';
export const failedLine = 'IRORI-FAILED';
/** A vault host of another version is running an agent: it is not replaced now. */
export const busyLine = 'IRORI-BUSY';
/** A vault host of another version, with nothing running, is giving way to this one. */
export const replacingLine = 'IRORI-REPLACING';
