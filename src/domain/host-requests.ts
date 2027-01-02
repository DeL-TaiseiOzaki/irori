import { z } from 'zod';
import { laneLimit } from './lanes';
import { agentIds } from './types';
import type { HostRequests } from './host-bridge';
import { sourceDestination, sourceRef, sourceVersion } from './knowledge';
import { agentEffort, agentModel, handedVaultLimit, startInput } from './conversation';
import { searchQuery } from './search';
import { draftKey, draftValue, draftRevision } from './drafts';
import { noteDraft } from './note-drafts';
import { noteRef } from './note-operations';
import { notesDeclaration } from './notes';
import { externalUrl } from './links';
import { runSides } from './run-changes';
import { linkHref } from './note-links';
import { skillName } from './skills';
import { deviceSettingsPatchSchema } from './settings';
import { brainLook, categoryText } from './brains';
import { remoteAnswerLimit, remoteHostInput, remotePath } from './remote-hosts';
import { knowledgeFolderName, layerLabelChanges, layerSelection } from './layers';
import {
  githubOwnerPattern,
  isBranchName,
  validGitEmail,
  validGitName,
  validRepositoryName,
} from './git';
import { routineRef, secretName, secretValue, storedSecretName } from './routines';
import { newComment } from './comments';
import { attachmentByteLimit } from './attachments';
import { broughtChunkBytes } from './connections';
import { passphraseLength } from './environment';
import { accountId, accountName } from './providers';
import { resultPlace, sandboxDays } from './task';
import { externalConnectionInput } from './external-access';
import { remoteControlInput } from './remote-control';
import { pageReader, webCaptures } from './web-pages';
import { iroriFrames, tabLevels } from './workspace-tabs';

const id = z.uuid(),
  path = z.string().max(4096),
  text = z.string().max(2 * 1024 * 1024);
const name = z.string().min(1).max(120),
  entryName = z.string().min(1).max(255),
  version = z.string().regex(/^[a-f0-9]{64}$/);
const routineText = z.string().max(64 * 1024);
const broughtChunk = z.instanceof(Uint8Array).refine((value) => value.length <= broughtChunkBytes);
// A note whose file is gone has no version.
const document = z.object({ scopeId: id, path, text, hash: version.or(z.literal('')) });
// Left out before another argument, it reaches a vault host as null: that protocol is JSON.
const waitingDraft = noteDraft.nullish().transform((draft) => draft ?? undefined);
// A submodule's folder from the vault's root; the host checks it is one.
const repository = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (value) =>
      !value.includes('\\') &&
      !value.includes('\0') &&
      value.split('/').every((part) => part && part !== '.' && part !== '..'),
  );
const passphrase = z.string().min(passphraseLength.min).max(passphraseLength.max);
const target = z.union([id, z.object({ scopeId: id, repository }).strict()]);
// A Git author: what Git can record as a name and an email.
const identity = z
  .object({
    name: z.string().trim().refine(validGitName),
    email: z.string().trim().refine(validGitEmail),
  })
  .strict();
// A tab dragged out of its window (ADR 063, 064): the workspace, where it was left, and
// the screen point it was let go at, which may lie left of or above the main screen.
const movedTab = z
  .object({
    id,
    place: z
      .object({
        level: z.enum(tabLevels),
        iroriFrame: z.enum(iroriFrames).optional(),
        dialogue: id.optional(),
        scopeId: id.optional(),
        side: id.optional(),
        lanes: z.array(id).max(laneLimit).optional(),
        iroriFile: z.object({ scopeId: id, path }).strict().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const screenCoordinate = z.number().int().min(-100_000).max(100_000);
const cols = z.number().int().min(2).max(500),
  rows = z.number().int().min(1).max(300);

// This registry is also the preload allowlist. Every HostAPI request must have a validator.
export const hostArguments = {
  externalConnections: z.tuple([]),
  createExternalConnection: z.tuple([externalConnectionInput]),
  revokeExternalConnection: z.tuple([id]),
  externalJobs: z.tuple([]),
  remoteControl: z.tuple([]),
  setRemoteControl: z.tuple([remoteControlInput]),
  pairRemoteDevice: z.tuple([]),
  cancelRemotePairing: z.tuple([]),
  revokeRemoteDevice: z.tuple([id]),
  draftRead: z.tuple([draftKey]),
  draftWrite: z.tuple([draftKey, draftValue, draftRevision]),
  checkForUpdates: z.tuple([]),
  openUpdatePage: z.tuple([z.enum(['release', 'download'])]),
  updateState: z.tuple([]),
  installUpdate: z.tuple([]),
  cancelUpdate: z.tuple([]),
  restartToUpdate: z.tuple([]),
  openUrl: z.tuple([externalUrl]),
  captureWebPage: z.tuple([z.number().int().positive(), z.enum(webCaptures)]),
  allowWebPage: z.tuple([z.number().int().positive(), pageReader, z.boolean()]),
  clearWebData: z.tuple([]),
  deviceSettings: z.tuple([]),
  saveDeviceSettings: z.tuple([deviceSettingsPatchSchema]),
  resetPanelSizes: z.tuple([]),
  moveNote: z.tuple([noteRef, path, z.boolean()]),
  trashNote: z.tuple([noteRef]),
  trashedNotes: z.tuple([id]),
  restoreNote: z.tuple([id, id]),
  search: z.tuple([id, searchQuery, z.int().positive().optional()]),
  backlinks: z.tuple([id, path]),
  referringLinks: z.tuple([id, path]),
  resolveLink: z.tuple([id, path, linkHref]),
  knowledgeHistory: z.tuple([id]),
  restoreSource: z.tuple([sourceVersion]),
  sourceText: z.tuple([sourceVersion]),
  locateSource: z.tuple([sourceVersion]),
  rebindSource: z.tuple([sourceVersion, sourceDestination]),
  registerArtifact: z.tuple([sourceRef, id]),
  terminalShells: z.tuple([]),
  openTerminal: z.tuple([id, path, cols, rows]),
  writeTerminal: z.tuple([id, z.string().max(65536)]),
  resizeTerminal: z.tuple([id, cols, rows]),
  acknowledgeTerminal: z.tuple([
    id,
    z
      .number()
      .int()
      .min(0)
      .max(2 * 1024 * 1024),
  ]),
  closeTerminal: z.tuple([id]),
  gitStatus: z.tuple([target]),
  gitDiff: z.tuple([target, path, z.boolean()]),
  gitHistory: z.tuple([target, z.number().int().min(0).max(10000)]),
  gitCommitDiff: z.tuple([target, z.string().regex(/^[a-f0-9]{40,64}$/)]),
  gitStage: z.tuple([target, path, z.boolean(), version]),
  gitDiscard: z.tuple([target, path, version]),
  gitStageMany: z.tuple([target, z.array(path).min(1).max(4000), z.boolean(), version]),
  gitCommit: z.tuple([target, z.string().min(1).max(10000), version]),
  gitSync: z.tuple([target, z.enum(['fetch', 'pull', 'merge', 'push']), version]),
  gitConflict: z.tuple([target, path]),
  gitResolve: z.tuple([target, path, text.nullable(), version]),
  gitSubmodules: z.tuple([id]),
  gitSubmoduleAdd: z.tuple([id, z.object({ url: z.string().max(2048), path: repository })]),
  gitSubmoduleInit: z.tuple([id, repository.optional()]),
  gitClone: z.tuple([
    z.object({
      url: z.string().max(2048),
      parent: path,
      name,
      branch: z.string().refine(isBranchName).optional(),
    }),
  ]),
  gitCancelClone: z.tuple([z.object({ parent: path, name })]),
  gitRemoteBranches: z.tuple([z.string().max(2048)]),
  gitBranches: z.tuple([target]),
  gitSwitchBranch: z.tuple([target, z.string().refine(isBranchName), version]),
  gitOpenRepository: z.tuple([target]),
  gitInit: z.tuple([id]),
  gitRemoveLock: z.tuple([target, z.iso.datetime()]),
  githubAccount: z.tuple([]),
  githubStatus: z.tuple([]),
  githubRepositories: z.tuple([]),
  startGitHubSignIn: z.tuple([]),
  openGitHubSignIn: z.tuple([]),
  finishGitHubSignIn: z.tuple([]),
  cancelGitHubSignIn: z.tuple([]),
  gitAuthor: z.tuple([]),
  saveGitAuthor: z.tuple([identity]),
  gitIdentity: z.tuple([target]),
  saveHostGitAuthor: z.tuple([id, identity]),
  environment: z.tuple([]),
  saveEnvironment: z.tuple([passphrase.optional()]),
  restoreEnvironment: z.tuple([
    z
      .object({
        scopeIds: z.array(id).max(500),
        agent: z.boolean(),
        routines: z.array(z.string().max(200)).max(500).optional(),
        agentFiles: z.boolean().optional(),
        secrets: z.array(z.string().max(64)).max(1000).optional(),
        passphrase: passphrase.optional(),
        parent: path.optional(),
      })
      .strict(),
  ]),
  gitPublish: z.tuple([
    id,
    z.object({
      owner: z.string().regex(githubOwnerPattern),
      name: z.string().max(100).refine(validRepositoryName),
      visibility: z.enum(['private', 'public']),
      description: z.string().max(350).optional(),
    }),
    version,
  ]),
  repositories: z.tuple([path]),
  workspaces: z.tuple([]),
  saveWorkspace: z.tuple([
    name.trim().min(1),
    z.array(id).max(100),
    id.optional(),
    z.boolean().optional(),
  ]),
  removeWorkspace: z.tuple([id]),
  saveWorkspaceGroups: z.tuple([
    id,
    z
      .array(
        z.object({
          id,
          name: name.trim().min(1),
          scopeIds: z.array(id).max(100),
          open: z.boolean(),
        }),
      )
      .max(100),
  ]),
  cloudConnections: z.tuple([id]),
  connectCloud: z.tuple([id, id]),
  disconnectCloud: z.tuple([id, id]),
  addLocalFolder: z.tuple([
    z.object({
      scopeId: id,
      path: path.min(1),
      name: z.string().max(200),
      contentsRoot: path,
      access: z.enum(['read-only', 'read-write']).optional(),
    }),
  ]),
  addRepository: z.tuple([
    z.object({
      scopeId: id,
      url: z.string().min(1).max(400),
      branch: z.string().min(1).max(200).optional(),
      folder: path.min(1),
      existing: z.boolean(),
      name: z.string().max(200),
      contentsRoot: path,
      access: z.enum(['read-only', 'read-write']).optional(),
    }),
  ]),
  cloneRepository: z.tuple([id, id, path.min(1)]),
  updateRepository: z.tuple([id, id]),
  repositoryBranches: z.tuple([id, id]),
  switchRepositoryBranch: z.tuple([id, id, z.string().refine(isBranchName)]),
  bindLocalFolder: z.tuple([id, id, path.min(1)]),
  renameCloud: z.tuple([id, id, z.string().max(200)]),
  removeCloud: z.tuple([id, id]),
  contentsStrays: z.tuple([id]),
  adoptStray: z.tuple([id, path, entryName, path.min(1).optional()]),
  removeStray: z.tuple([id, path, entryName]),
  setCloudAccess: z.tuple([id, id, z.enum(['read-only', 'read-write'])]),
  openCloudFolder: z.tuple([id, id]),
  createCloudNote: z.tuple([id, path, name.trim().min(1)]),
  createEntry: z.tuple([
    id,
    path,
    z.discriminatedUnion('kind', [
      z
        .object({ kind: z.literal('folder'), name: entryName, brought: z.boolean().optional() })
        .strict(),
      z
        .object({
          kind: z.literal('file'),
          name: entryName,
          bytes: broughtChunk.optional(),
          size: z.number().int().max(Number.MAX_SAFE_INTEGER).optional(),
        })
        .strict()
        // A size larger than the first piece announces the pieces `appendEntry` takes.
        .refine(
          (entry) =>
            entry.size === undefined || (!!entry.bytes && entry.size >= entry.bytes.length),
        ),
    ]),
  ]),
  appendEntry: z.tuple([id, broughtChunk]),
  discardEntry: z.tuple([id]),
  moveEntry: z.tuple([id, path.min(1), path.min(1)]),
  copyEntry: z.tuple([id, path.min(1), id, path]),
  trashEntry: z.tuple([id, path.min(1)]),
  vaultMoveLinks: z.tuple([id, path.min(1)]),
  moveToVault: z.tuple([id, path.min(1), id, path]),
  revealEntry: z.tuple([id, path]),
  copyEntryPath: z.tuple([id, path, z.boolean(), path.optional()]),
  downloadEntry: z.tuple([id, path.min(1)]),
  spaces: z.tuple([]),
  unavailableVaults: z.tuple([]),
  retryVault: z.tuple([id]),
  chooseFolder: z.tuple([]),
  setupCheck: z.tuple([]),
  prepareSetupFolder: z.tuple([]),
  freeFolder: z.tuple([path.min(1), name]),
  workFolder: z.tuple([id]),
  setWorkFolder: z.tuple([id, path.min(1).nullable()]),
  openWorkFolder: z.tuple([id]),
  register: z.tuple([path, name, categoryText.optional(), layerSelection.optional()]),
  remoteHosts: z.tuple([]),
  sshConfigHosts: z.tuple([]),
  saveRemoteHost: z.tuple([remoteHostInput]),
  removeRemoteHost: z.tuple([id]),
  connectRemoteHost: z.tuple([id]),
  answerRemoteHost: z.tuple([id, id, z.string().max(remoteAnswerLimit).nullable()]),
  remoteFolders: z.tuple([id, remotePath.optional()]),
  registerRemote: z.tuple([
    id,
    remotePath,
    name,
    categoryText.optional(),
    layerSelection.optional(),
  ]),
  createSpace: z.tuple([
    z.object({
      parent: path,
      folder: name,
      name,
      category: categoryText.optional(),
      layers: layerSelection.optional(),
      git: z.boolean().optional(),
    }),
  ]),
  removeSpace: z.tuple([id, z.boolean()]),
  saveVaultSettings: z.tuple([
    id,
    z
      .object({
        name: name.optional(),
        category: categoryText.nullable().optional(),
        appearance: brainLook.nullable().optional(),
        labels: layerLabelChanges.nullable().optional(),
        layers: layerSelection.nullable().optional(),
        rootLayer: z.literal('contents').nullable().optional(),
        icon: z
          .instanceof(Uint8Array)
          .refine((value) => value.length <= 2 * 1024 * 1024)
          .optional(),
        // Only the knowledge folder may be the root `.`; the host refuses it for contents.
        folders: z
          .object({
            Knowledge_Base: knowledgeFolderName.optional(),
            contents: knowledgeFolderName.optional(),
          })
          .strict()
          .optional(),
        notes: z
          .object({ fields: notesDeclaration, expected: version.nullable() })
          .strict()
          .optional(),
      })
      .strict(),
  ]),
  entries: z.tuple([id, path]),
  read: z.tuple([id, path]),
  findNote: z.tuple([id, path, version.or(z.literal(''))]),
  lostNotes: z.tuple([id]),
  ontology: z.tuple([id]),
  ontologyPages: z.tuple([id]),
  notePages: z.tuple([id]),
  updateIndexes: z.tuple([id]),
  skills: z.tuple([id]),
  skillReach: z.tuple([id]),
  schemaSettings: z.tuple([id]),
  readSchemaFile: z.tuple([id, path]),
  writeSchemaFile: z.tuple([id, path, text.nullable(), version.nullable()]),
  skillFiles: z.tuple([id, skillName]),
  moveSkill: z.tuple([
    id,
    skillName,
    skillName.nullable(),
    z.record(z.string(), version).optional(),
  ]),
  noteAuthorship: z.tuple([id, path, text]),
  noteComments: z.tuple([id, path]),
  addNoteComment: z.tuple([id, path, newComment]),
  removeNoteComment: z.tuple([id, path, z.string().min(1).max(64)]),
  saveImage: z.tuple([
    id,
    path,
    z.instanceof(Uint8Array).refine((value) => value.length <= 20 * 1024 * 1024),
    z.enum(['html', 'htm', 'xhtml']).optional(),
  ]),
  readImage: z.tuple([id, path, path]),
  viewerBytes: z.tuple([id, path]),
  previewBytes: z.tuple([id, path]),
  htmlPreview: z.tuple([id, path, text.nullable(), z.string().min(1).max(64)]),
  htmlPreviewWrote: z.tuple([z.string().min(1).max(64), z.string().min(1).max(8192)]),
  closeHtmlPreview: z.tuple([z.string().min(1).max(64)]),
  pageKeyboard: z.tuple([z.string().min(1).max(64).nullable(), z.number(), z.boolean()]),
  pageTurn: z.tuple([z.string().min(1).max(64)]),
  save: z.tuple([document, waitingDraft, z.array(noteDraft).optional()]),
  draft: z.tuple([document, waitingDraft, z.array(noteDraft).optional()]),
  createNote: z.tuple([
    id,
    z.string().max(120),
    path.optional(),
    z.string().min(1).max(200).optional(),
  ]),
  notesDeclaration: z.tuple([id]),
  pageProperties: z.tuple([id]),
  dailyNote: z.tuple([id]),
  openExternal: z.tuple([id, path, z.boolean().optional()]),
  agents: z.tuple([]),
  providers: z.tuple([]),
  installProvider: z.tuple([z.enum(agentIds)]),
  updateProvider: z.tuple([z.enum(agentIds)]),
  signInProvider: z.tuple([z.enum(agentIds), accountId.optional()]),
  stopProviderSignIn: z.tuple([z.enum(agentIds)]),
  signOutProvider: z.tuple([z.enum(agentIds), accountId.optional()]),
  providerAccounts: z.tuple([]),
  addProviderAccount: z.tuple([z.enum(agentIds), accountName]),
  renameProviderAccount: z.tuple([z.enum(agentIds), accountId, accountName]),
  removeProviderAccount: z.tuple([z.enum(agentIds), accountId]),
  agentModels: z.tuple([z.enum(agentIds), accountId.optional()]),
  agentCommands: z.tuple([id, z.enum(agentIds), accountId.optional()]),
  agentConversations: z.tuple([id, id.optional()]),
  agentConversation: z.tuple([id, z.enum(agentIds), id.optional(), id.optional()]),
  createConversation: z.tuple([
    id,
    z.enum(agentIds),
    id.optional(),
    z.array(id).max(handedVaultLimit).optional(),
  ]),
  homeSessions: z.tuple([id.optional()]),
  agentTasks: z.tuple([id, id.optional()]),
  createTaskConversation: z.tuple([id, z.enum(agentIds), id, id.optional()]),
  joinTask: z.tuple([id, id, id, id.optional()]),
  renameTask: z.tuple([id, id, z.string().max(1000), id.optional()]),
  taskSandbox: z.tuple([id, id, id.optional()]),
  taskFileBytes: z.tuple([id, id, path, id.optional()]),
  takeOut: z.tuple([id, id, path, resultPlace, id.optional()]),
  proposeDestinations: z.tuple([id, id, id.optional()]),
  extendTask: z.tuple([id, id, id.optional()]),
  deleteSandbox: z.tuple([id, id, id.optional()]),
  closeTask: z.tuple([id, id, id.optional()]),
  taskLog: z.tuple([id, id, id.optional()]),
  sandboxDays: z.tuple([]),
  chooseSandboxDays: z.tuple([sandboxDays]),
  openTaskLog: z.tuple([id, id, id.optional()]),
  logsFolder: z.tuple([]),
  chooseLogsFolder: z.tuple([z.boolean().optional()]),
  renameConversation: z.tuple([id, z.string().max(1000)]),
  pinConversation: z.tuple([id, z.boolean()]),
  archiveConversation: z.tuple([id, z.boolean()]),
  setConversationClosed: z.tuple([id, z.boolean()]),
  trashConversation: z.tuple([id, z.boolean()]),
  deleteConversation: z.tuple([id]),
  queueAgentMessage: z.tuple([startInput]),
  removeQueuedMessage: z.tuple([id, id]),
  stopSubSession: z.tuple([id]),
  startNextQueued: z.tuple([id, id.optional(), id.optional(), z.boolean().optional()]),
  sendQueuedNow: z.tuple([id, id, id, id.optional()]),
  rewindConversation: z.tuple([id, id, id, id.optional()]),
  forkConversation: z.tuple([id, id, id, id.optional()]),
  runFiles: z.tuple([id, id]),
  putRunFiles: z.tuple([id, id, z.enum(runSides)]),
  start: z.tuple([startInput]),
  showWorkspace: z.tuple([id.nullable()]),
  iroriAgentFolder: z.tuple([id]),
  setIroriAgentFolder: z.tuple([id, path.min(1).nullable()]),
  openIroriAgentFolder: z.tuple([id]),
  agentPathRoots: z.tuple([id.optional()]),
  locateAgentPath: z.tuple([
    z
      .object({
        path: path.min(1),
        from: id.optional(),
        workspaceId: id.optional(),
      })
      .strict(),
  ]),
  shownFile: z.tuple([
    z
      .object({
        path: path.min(1),
        from: id.optional(),
        workspaceId: id.optional(),
        read: z.boolean().optional(),
      })
      .strict(),
  ]),
  yourAi: z.tuple([]),
  createYourAi: z.tuple([]),
  addYourAiSkills: z.tuple([]),
  yourAiEntries: z.tuple([path]),
  yourAiRead: z.tuple([path]),
  yourAiBrains: z.tuple([z.array(id).max(50)]),
  routines: z.tuple([id]),
  createRoutine: z.tuple([id, name, routineText.optional()]),
  routineSource: z.tuple([routineRef]),
  revealRoutine: z.tuple([routineRef]),
  deleteRoutine: z.tuple([routineRef]),
  saveRoutineSource: z.tuple([routineRef, routineText, version]),
  reviewRoutine: z.tuple([routineRef]),
  runRoutine: z.tuple([
    routineRef,
    z
      .object({
        workspaceId: id,
        digest: version.optional(),
        agents: z
          .record(
            id,
            z.object({
              agent: z.enum(agentIds),
              model: agentModel.optional(),
              effort: agentEffort.optional(),
            }),
          )
          .refine((value) => Object.keys(value).length <= 200),
      })
      .strict(),
  ]),
  stopRoutine: z.tuple([routineRef]),
  closeRoutineRun: z.tuple([routineRef, id]),
  routineRuns: z.tuple([routineRef]),
  installPython: z.tuple([]),
  secrets: z.tuple([]),
  setSecret: z.tuple([secretName, secretValue]),
  deleteSecret: z.tuple([storedSecretName]),
  cancel: z.union([z.tuple([]), z.tuple([id]), z.tuple([id, id])]),
  stageAttachment: z.tuple([
    z.string().min(1).max(1024),
    z.instanceof(Uint8Array).refine((value) => value.length <= attachmentByteLimit),
  ]),
  discardAttachment: z.tuple([id]),
  attachmentImage: z.tuple([id, id.optional()]),
  attachmentHere: z.tuple([id]),
  openAttachment: z.tuple([id, z.boolean().optional()]),
  dictate: z.tuple([]),
  windowTabs: z.tuple([
    z.array(z.object({ id, scopeIds: z.array(id).max(200) }).strict()).max(100),
  ]),
  otherWindows: z.tuple([]),
  moveTab: z.union([
    z.tuple([movedTab]),
    z.tuple([movedTab, z.object({ x: screenCoordinate, y: screenCoordinate }).strict()]),
  ]),
  movedTab: z.tuple([]),
  dragTab: z.union([
    z.tuple([]),
    z.tuple([
      z
        .object({
          name: z.string().max(120),
          at: z.object({ x: screenCoordinate, y: screenCoordinate }).strict(),
        })
        .strict(),
    ]),
  ]),
  showMenu: z.tuple([z.number().int().min(0).max(100_000), z.number().int().min(0).max(100_000)]),
  pasteText: z.tuple([]),
  respond: z.tuple([
    id,
    z.boolean(),
    // An answer is keyed by its question's id, which for Claude Code is the
    // whole question text: a long question is as long a key.
    z
      .record(
        z.string().max(16000),
        z.union([z.string().max(16000), z.array(z.string().max(16000)).max(100)]),
      )
      .refine((value) => Object.keys(value).length <= 100)
      .optional(),
  ]),
} satisfies { [K in keyof HostRequests]: z.ZodType<Parameters<HostRequests[K]>> };

export type HostHandlers = {
  [K in keyof HostRequests]: (
    ...args: Parameters<HostRequests[K]>
  ) => Awaited<ReturnType<HostRequests[K]>> | ReturnType<HostRequests[K]>;
};

export function dispatchHost(handlers: HostHandlers, method: unknown, args: unknown[]) {
  if (typeof method !== 'string' || !Object.hasOwn(hostArguments, method))
    throw Error('Unknown host operation');
  return dispatch(method as keyof HostRequests);
  function dispatch<K extends keyof HostRequests>(key: K) {
    const checked = hostArguments[key].safeParse(args);
    // The window shows a refusal's words; a ZodError's text is its issues as JSON.
    if (!checked.success) throw Error(refusal(checked.error.issues));
    const parsed = checked.data as Parameters<HostRequests[K]>;
    return (handlers[key] as (...args: Parameters<HostRequests[K]>) => unknown)(...parsed);
  }
}

/** What the arguments' checks said, each message once. */
function refusal(issues: readonly { message: string }[]) {
  return [...new Set(issues.map((issue) => issue.message))].slice(0, 3).join(' ');
}
