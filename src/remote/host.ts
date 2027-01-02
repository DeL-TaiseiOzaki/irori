import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import chokidar, { type FSWatcher } from 'chokidar';
import { dispatchHost, type HostHandlers } from '../domain/host-requests';
import type { DeviceDays } from '../domain/task';
import type { AgentEvent, Space } from '../domain/types';
import type { RemoteFolders, RemoteHostAbout } from '../domain/remote-hosts';
import { t } from '../domain/i18n';
import { classify, ownContents, within } from '../domain/scopes';
import { gitScope } from '../domain/git';
import { FileService, watcherIgnored } from '../host/files';
import { locateInVault } from '../host/agent-paths';
import { SearchService } from '../host/search';
import { BundleService } from '../host/bundle';
import { ImageService } from '../host/images';
import { WorkFolders } from '../host/work-folders';
import { SchemaSettingsService } from '../host/schema-settings';
import { inspectRepository } from '../host/workspaces';
import { readSkills } from '../host/skills';
import { vaultReads } from '../host/vault-reads';
import { appendUpload, discardUpload, isNewRootSchemaFile } from '../host/entries';
import { copiedPiece, copiedTree } from '../host/copy-across';
import { knowledgeEdits } from '../host/knowledge-edits';
import { noteDirectory, openDailyNote } from '../host/notes';
import { createTypedNote } from '../host/properties';
import { addNoteComment, removeNoteComment } from '../host/comments';
import { saveVaultSettings } from '../host/vault-settings';
import { KnowledgeStore } from '../knowledge/store';
import { AuthorshipStore } from '../knowledge/authorship';
import { CloudService } from '../cloud/service';
import { RepositoryGit } from '../cloud/repositories';
import { GitService } from '../git/service';
import { approveGitConfig, GitConfigApprovals } from '../git/config-approval';
import { GitAuthorStore } from '../git/author';
import { AgentService } from '../agents/service';
import { moveConversationFolders } from '../agents/conversation-migration';
import { dataSessionsFolder } from '../agents/conversations';
import { readAgentDefinitions, vaultAgentDefinition } from '../agents/agent-definitions';
import type { HandOffResult, RemoteBrief } from '../agents/remote-vaults';
import {
  forwardedAgent,
  forwardedConnections,
  forwardedContents,
  forwardedGit,
  forwardedKnowledge,
  forwardedReads,
  forwardedSettings,
  hostOperations,
  isForwardedAgent,
  isForwardedConnection,
  isForwardedContents,
  isForwardedGit,
  isForwardedKnowledge,
  isForwardedRead,
  isForwardedSettings,
  type ForwardedAgent,
  type ForwardedConnection,
  type ForwardedContents,
  type ForwardedGit,
  type ForwardedKnowledge,
  type ForwardedRead,
  type ForwardedSettings,
  type HandOffState,
  type HostOperation,
  type VaultHostEvent,
} from './protocol';
import { inspectPaths } from '../agents/work-report';
import { LogOutbox } from './log-outbox';
import { HostedWork } from './session-work';
import { trashOnHost } from './trash';
import { devicePages, type PagesQuestion } from './web-pages';

/** What a vault host asks the person's device: only the person can answer there. */
export type HostQuestion =
  | { question: 'approveConfig'; params: { label?: string; files: string[] }[] }
  | { question: 'approveGitConfig'; params: { folder: string; found: string[] } }
  | {
      question: 'confirmPermanentDelete';
      params: { name: string; directory: boolean; reason: string };
    }
  | PagesQuestion;

export interface VaultHostOptions {
  /** Where this host keeps its own records: its vaults, conversations and indexes. */
  dataDir: string;
  emit(event: VaultHostEvent): void;
  /**
   * Asks the person's device; while none is attached the answer waits. With `within`, it is
   * nothing at once when none is attached, and when none came in that many milliseconds.
   */
  ask(question: HostQuestion, within?: number): Promise<unknown>;
}

/** How long a finished hand-off's report is kept for the device that handed it. */
const reportKept = 24 * 60 * 60 * 1000;
/** The most folders one listing names. */
const folderLimit = 500;

/**
 * irori's vault services for the vaults on an SSH host, without a window
 * (ADR 061). It answers the HostAPI's reads as the main process does, registers
 * vaults, takes files into their work folders and runs their agents on tasks the
 * irori agent hands over from the person's device.
 */
export async function createVaultHost({ dataDir, emit, ask }: VaultHostOptions) {
  const files = new FileService(dataDir);
  await files.init();
  // Contents is read and changed through the connection service here too, and what it
  // deletes goes to the trash of the person's account on this host (ADR 084).
  const cloud = new CloudService(files, trashOnHost);
  // Where no trash can be made, only the person may let it be deleted for good.
  cloud.confirmPermanentDelete = async (entry) =>
    (await ask({ question: 'confirmPermanentDelete', params: entry })) === true;
  cloud.repositories = new RepositoryGit();
  files.cloud = cloud;
  const search = new SearchService(files);
  const bundle = new BundleService(files, search);
  const images = new ImageService(files, cloud);
  const knowledge = new KnowledgeStore(files.dataDir, (ref) =>
    files.resolve(ref.scopeId, ref.path),
  );
  const authorship = new AuthorshipStore(files.dataDir, (ref) => git.noted(ref.scopeId, ref.path));
  // Conversations kept as folders become one file each, before any run (ADR 081).
  await moveConversationFolders(files.dataDir, dataSessionsFolder(files.dataDir)).catch((error) =>
    console.warn('Saved conversations could not be moved', String(error)),
  );
  const agents = new AgentService(
    files,
    (event) => emit({ type: 'agent', event }),
    knowledge,
    authorship,
  );
  // What was done for each task is written down on the person's device (ADR 112 decision
  // 9), also what this host logged in its own data before it sent it there.
  const outbox = new LogOutbox(path.join(files.dataDir, 'log-outbox'));
  await outbox
    .adopt(path.join(files.dataDir, 'logs'))
    .catch((error) => console.warn('An earlier work log could not be sent', String(error)));
  agents.sendLog = async (fact) => {
    await outbox.add(fact);
    emit({ type: 'log' });
  };
  agents.hooksChanged = (scopeId, conversationId, running) =>
    emit({ type: 'hooks', scopeId, conversationId, running });
  // As on the person's device, Git and the CLIs run configuration that runs
  // programs only once the person has seen it; the question goes to that device.
  approveGitConfig(
    new GitConfigApprovals(
      path.join(files.dataDir, 'git-config-approvals.json'),
      async (folder, found) =>
        (await ask({ question: 'approveGitConfig', params: { folder, found } })) === true,
    ),
  );
  agents.approveConfig = async (found) =>
    (await ask({ question: 'approveConfig', params: found })) === true;
  // The web pages the person lets a vault's agent read are open on that device (ADR 101).
  agents.pages = devicePages(ask);
  // Changes to Contents made from the window under way, which Git waits for (ADR 084).
  let fileMutations = 0;
  // As on the desktop: a run holds only the Git operations that change its vault's files.
  const git = new GitService(
    files,
    (scopeId, tree) =>
      !cloud.busy &&
      fileMutations === 0 &&
      !(tree && scopeId !== undefined && agents.working(scopeId)),
    authorship,
  );
  // As on the desktop, no run starts while Git, a save or a connection setup is at work here:
  // the person's own is refused, and a task handed to a vault's agent waits (ADR 114).
  const canStartAgent = () => {
    if (git.busy || fileMutations || cloud.busy) throw Error(busy());
  };
  agents.mayStart = canStartAgent;
  const work = new WorkFolders(files);
  const hostedWork = new HostedWork(dataDir, work);
  agents.startWorkCleanup();
  cloud.workFolder = (scopeId) => work.folder(scopeId);
  agents.workPlace = async (scopeId) => (await work.folder(scopeId)).path;
  agents.tasksChanged = (scopeId) => emit({ type: 'files', scopeId });
  agents.connectedFolders = (scopeId) => cloud.changeable(scopeId);
  agents.saveResult = (source, to) =>
    changeFiles(() => changed(to.scopeId, () => edits.saveResult(source, to)));
  agents.workFolder = async (scopeId) => {
    const before = (await work.folder(scopeId)).path;
    const there = await fs.lstat(before).then(
      () => true,
      () => false,
    );
    const folder = await work.prepare(scopeId);
    if (!there) emit({ type: 'files', scopeId });
    return folder;
  };
  const schemaSettings = new SchemaSettingsService(files, search);
  agents.nestedInstructions = (scopeId) => schemaSettings.nestedInstructions(scopeId);

  // A change under a vault's folder reaches the window as it does on the person's device.
  let closing = false;
  const watchers = new Map<string, FSWatcher>();
  const timers = new Map<string, NodeJS.Timeout>();
  // Vaults whose watcher says nothing for now: a file is away only until it is put back.
  const held = new Set<string>();
  const watch = (space: Space) => {
    if (watchers.has(space.scopeId)) return;
    const watcher = chokidar.watch(space.root, {
      ignoreInitial: true,
      depth: 6,
      followSymlinks: false,
      ignored: watcherIgnored(space, files.list()),
    });
    watcher.on('all', () => {
      clearTimeout(timers.get(space.scopeId));
      timers.set(
        space.scopeId,
        setTimeout(() => {
          timers.delete(space.scopeId);
          if (!closing && !held.has(space.scopeId) && watchers.get(space.scopeId) === watcher)
            emit({ type: 'files', scopeId: space.scopeId });
        }, 150),
      );
    });
    watcher.on('error', (error) => console.warn('Watcher error', String(error)));
    watchers.set(space.scopeId, watcher);
  };
  const unwatch = async (scopeId: string) => {
    clearTimeout(timers.get(scopeId));
    timers.delete(scopeId);
    const watcher = watchers.get(scopeId);
    watchers.delete(scopeId);
    await watcher?.close();
  };
  files.list().forEach(watch);
  // Each vault's connected folders are linked again as the vault host starts, as irori
  // links them as it starts on the person's device (ADR 073, ADR 083).
  void (async () => {
    for (const space of files.list()) {
      const linked = await cloud.connectAll(space.scopeId).catch((error) => {
        console.warn('Connections were not linked', space.scopeId, String(error));
        return false;
      });
      if (linked && !closing) emit({ type: 'files', scopeId: space.scopeId });
    }
  })();

  const reads = {
    ...vaultReads({ files, search, bundle, images, git, knowledge, authorship, work }),
    skills: (id) => readSkills(files, id),
    schemaSettings: (id) => schemaSettings.list(id),
    readSchemaFile: (...args) => schemaSettings.read(...args),
    skillFiles: (...args) => schemaSettings.skillFiles(...args),
  } satisfies Pick<HostHandlers, ForwardedRead>;
  // A vault's own agent runs here, and its conversations are kept here (ADR 061,
  // amended 0.2.79). The person's device names a vault, or a conversation of one;
  // a workspace is the irori agent's alone and means nothing here.
  const conversations = {
    agentCommands: (scopeId, agent) => agents.commands(scopeId, agent),
    agentConversations: (scopeId) => agents.conversationList(scopeId),
    agentConversation: (scopeId, agent, conversationId) =>
      agents.conversation(scopeId, agent, conversationId),
    createConversation: (scopeId, agent) => agents.createConversation(scopeId, agent),
    homeSessions: (scopeId) => agents.homeSessions(scopeId),
    agentTasks: (scopeId) => agents.listedTasks(agents.taskList(scopeId)),
    createTaskConversation: (scopeId, agent, task) =>
      agents.createTaskConversation(scopeId, agent, task),
    joinTask: (scopeId, conversationId, task) => agents.joinTask(scopeId, conversationId, task),
    renameTask: (scopeId, task, title) => agents.renameTask(scopeId, task, title),
    taskSandbox: (scopeId, task) => agents.taskSandbox(scopeId, task),
    taskFileBytes: (scopeId, task, file) => agents.taskFileBytes(scopeId, task, file),
    takeOut: (scopeId, task, file, to) => agents.takeOut(scopeId, task, file, to),
    proposeDestinations: (scopeId, task) => agents.proposeDestinations(scopeId, task),
    extendTask: (scopeId, task) => agents.extendTask(scopeId, task),
    deleteSandbox: (scopeId, task) => agents.deleteSandbox(scopeId, task),
    closeTask: (scopeId, task) => agents.closeTask(scopeId, task),
    renameConversation: (conversationId, title) => agents.renameConversation(conversationId, title),
    pinConversation: (conversationId, pinned) => agents.pinConversation(conversationId, pinned),
    archiveConversation: (conversationId, archived) =>
      agents.archiveConversation(conversationId, archived),
    setConversationClosed: (conversationId, closed) =>
      agents.setConversationClosed(conversationId, closed),
    trashConversation: (conversationId, trashed) =>
      agents.trashConversation(conversationId, trashed),
    deleteConversation: (conversationId) => agents.deleteConversation(conversationId),
    queueAgentMessage: (input) => agents.queueMessage(input),
    removeQueuedMessage: (conversationId, queuedId) =>
      agents.removeQueued(conversationId, queuedId),
    startNextQueued: (scopeId, conversationId) =>
      agents.startNextQueued(scopeId, conversationId, canStartAgent),
    sendQueuedNow: (scopeId, conversationId, queuedId) =>
      agents.sendNow(scopeId, conversationId, queuedId, canStartAgent),
    rewindConversation: (scopeId, conversationId, eventId) =>
      agents.rewind(scopeId, conversationId, eventId),
    forkConversation: (scopeId, conversationId, eventId) =>
      agents.fork(scopeId, conversationId, eventId),
    runFiles: (...args) => agents.runFiles(...args),
    putRunFiles: (...args) =>
      changeFiles(async () => {
        if (cloud.busy) throw Error(busy());
        await agents.putRunFiles(...args, (scopeId) => emit({ type: 'files', scopeId }));
      }),
    start: (input) => {
      canStartAgent();
      return agents.startAccepted(input);
    },
    // A vault's runs, or one conversation's; never every run here at once.
    cancel: async (scopeId, conversationId) => {
      if (scopeId) await agents.cancel(scopeId, conversationId);
    },
  } satisfies Pick<HostHandlers, ForwardedAgent>;
  // A vault's connected folders are folders of this host (ADR 083), changed under the
  // guards the main process keeps for them: what changes a folder runs were given waits
  // for those runs (ADR 042 D2), and every change waits for a Git operation.
  const changed = async <T>(scopeId: string, operation: () => Promise<T>) => {
    try {
      return await operation();
    } finally {
      if (!closing) emit({ type: 'files', scopeId });
    }
  };
  const addCloud = <T>(scopeId: string, operation: () => Promise<T>) => {
    if (git.busy) throw Error(busy());
    return changed(scopeId, operation);
  };
  const takeCloud = <T>(scopeId: string, mountId: string, operation: () => Promise<T>) => {
    if (agents.busy(scopeId) && cloud.isLinked(scopeId, mountId))
      throw Error(
        t(
          '実行中のエージェントが使っている接続です。実行が終わってから解除・変更してください。',
          'A running agent uses this connection. Disconnect or change it after the run ends.',
        ),
      );
    return addCloud(scopeId, operation);
  };
  const connections = {
    cloudConnections: (id) => cloud.connections(id),
    contentsStrays: (id) => cloud.strays(id),
    addLocalFolder: (input) => addCloud(input.scopeId, () => cloud.addLocal(input)),
    bindLocalFolder: (...args) => addCloud(args[0], () => cloud.bindLocal(...args)),
    connectCloud: (...args) => addCloud(args[0], () => cloud.connect(...args)),
    disconnectCloud: (...args) => takeCloud(args[0], args[1], () => cloud.disconnect(...args)),
    renameCloud: (...args) => addCloud(args[0], () => cloud.edit(...args)),
    removeCloud: (...args) => addCloud(args[0], () => cloud.edit(...args)),
    setCloudAccess: (...args) => takeCloud(args[0], args[1], () => cloud.setAccess(...args)),
    adoptStray: (...args) => addCloud(args[0], () => cloud.adoptStray(...args)),
    removeStray: (...args) => {
      if (agents.busy(args[0]) || git.busy) throw Error(busy());
      return changed(args[0], () => cloud.removeStray(...args));
    },
  } satisfies Pick<HostHandlers, ForwardedConnection>;
  // A vault's files and settings are changed from the person's window as the main
  // process changes them on their device (ADR 084, 085, 086), under the same guards:
  // every change waits for a Git operation and holds Git while it runs; what moves or
  // deletes knowledge, the Schema or the vault's own files waits for its runs and for
  // connection setup (ADR 020 D5, ADR 071 D6), and what adds or edits goes on during runs.
  const changeFiles = async <T>(operation: () => Promise<T>) => {
    if (git.busy) throw Error(busy());
    fileMutations++;
    try {
      return await operation();
    } finally {
      fileMutations--;
    }
  };
  const layerOf = (scopeId: string, rel: string) => classify(files.get(scopeId), rel);
  const organizing = () =>
    t(
      '実行と接続の準備が終わってからノートを整理してください。',
      'Wait for runs and connection setup to finish before organizing notes.',
    );
  /** A change that adds or edits: it goes on during runs and waits for connection setup. */
  const addToVault = <T>(scopeId: string, refusal: string, operation: () => Promise<T>) =>
    changeFiles(() =>
      changed(scopeId, async () => {
        if (cloud.busy) throw Error(refusal);
        return operation();
      }),
    );
  /** A change that moves or removes a vault's files: it waits for its runs as well. */
  const changeVault = <T>(scopeId: string, refusal: string, operation: () => Promise<T>) =>
    changeFiles(() =>
      changed(scopeId, async () => {
        if (agents.busy(scopeId) || cloud.busy) throw Error(refusal);
        return operation();
      }),
    );
  const edits = knowledgeEdits({ files, search, knowledge, authorship, cloud, trash: trashOnHost });
  const contents = {
    createEntry: (scopeId, directory, entry) =>
      changeFiles(() =>
        changed(scopeId, () =>
          layerOf(scopeId, directory) === 'contents' && !isNewRootSchemaFile(directory, entry)
            ? cloud.createEntry(scopeId, directory, entry)
            : files.createEntry(scopeId, directory, entry),
        ),
      ),
    appendEntry: (upload, bytes) => changeFiles(() => appendUpload(upload, bytes)),
    discardEntry: (upload) => discardUpload(upload),
    createCloudNote: (scopeId, directory, name) =>
      changeFiles(() => changed(scopeId, () => cloud.createNote(scopeId, directory, name))),
    moveEntry: async (scopeId, from, to) => {
      if (ownContents(files.get(scopeId), from))
        return changeVault(scopeId, organizing(), async () => ({
          entry: await cloud.moveEntry(scopeId, from, to),
        }));
      if (layerOf(scopeId, from) === 'contents')
        return changeFiles(() =>
          changed(scopeId, async () => ({ entry: await cloud.moveEntry(scopeId, from, to) })),
        );
      if (layerOf(scopeId, from) === 'schema')
        return changeVault(scopeId, organizing(), () => edits.renameSchemaEntry(scopeId, from, to));
      return changeVault(scopeId, organizing(), () => edits.moveKnowledgeEntry(scopeId, from, to));
    },
    // Within this host: what is copied may be anything the window shows.
    copyEntry: (scopeId, from, toScopeId, directory) =>
      changeFiles(() =>
        changed(toScopeId, () => edits.copyEntry(scopeId, from, toScopeId, directory)),
      ),
    trashEntry: async (scopeId, target) => {
      if (ownContents(files.get(scopeId), target))
        return changeVault(scopeId, organizing(), () => cloud.deleteEntry(scopeId, target));
      if (layerOf(scopeId, target) === 'contents')
        return changeFiles(() => changed(scopeId, () => cloud.deleteEntry(scopeId, target)));
      if (layerOf(scopeId, target) === 'schema')
        return changeVault(scopeId, organizing(), () => edits.trashSchemaEntry(scopeId, target));
      return changeVault(scopeId, organizing(), () => edits.trashKnowledgeEntry(scopeId, target));
    },
    save: (doc, waiting, known) =>
      changeFiles(async () => {
        // As on the person's device: only the lines a save introduces are the person's.
        const before = await files.read(doc.scopeId, doc.path).catch(() => undefined);
        const saved = await files.save(doc, 'editor', waiting, known);
        agents.personSaved(saved.scopeId, saved.path);
        if (before?.hash === doc.hash && !saved.cloud)
          void authorship
            .observe({ scopeId: saved.scopeId, path: saved.path }, saved.text, before.text)
            .catch(() => {});
        return saved;
      }),
    draft: (...args) => files.draft(...args),
    saveImage: (...args) => changeFiles(() => images.save(...args)),
  } satisfies Pick<HostHandlers, ForwardedContents>;
  const notes = {
    createNote: (id, name, directory, type) =>
      changeFiles(async () => {
        const folder = directory ?? (await noteDirectory(files, id));
        return type
          ? createTypedNote(files, git, id, name, folder, type)
          : files.createNote(id, name, folder);
      }),
    dailyNote: (id) => changeFiles(() => openDailyNote(files, id)),
    moveNote: (ref, destination, links) =>
      changeVault(ref.scopeId, organizing(), () => edits.moveNoteCarrying(ref, destination, links)),
    trashNote: (ref) => changeVault(ref.scopeId, organizing(), () => edits.trashNote(ref)),
    // A restored note only comes back where nothing stands now.
    restoreNote: (id, trashId) =>
      addToVault(
        id,
        t(
          '接続の準備が終わってから復元してください。',
          'Wait for connection setup to finish before restoring.',
        ),
        () => edits.restoreNote(id, trashId),
      ),
    addNoteComment: (id, rel, comment) =>
      changeFiles(() => addNoteComment(files, git, id, rel, comment)),
    removeNoteComment: (id, rel, commentId) =>
      changeFiles(() => removeNoteComment(files, id, rel, commentId)),
    vaultMoveLinks: (scopeId, from) => edits.vaultMoveLinks(scopeId, from),
    // Into another vault of this host; a vault elsewhere is refused by the window.
    moveToVault: (scopeId, from, toScopeId, directory) =>
      changeVault(scopeId, organizing(), () =>
        changed(toScopeId, async () => {
          if (agents.working(toScopeId)) throw Error(organizing());
          return edits.moveToVault(scopeId, from, toScopeId, directory);
        }),
      ),
    updateIndexes: (id) =>
      changeVault(
        id,
        t(
          '実行と接続の準備が終わってから索引を更新してください。',
          'Wait for runs and connection setup to finish before updating the indexes.',
        ),
        () => bundle.update(id),
      ),
    rebindSource: (source, next) => changeFiles(() => knowledge.rebind(source, next)),
    registerArtifact: (source, runId) => changeFiles(() => knowledge.artifact(source, runId)),
  } satisfies Pick<HostHandlers, ForwardedKnowledge>;
  /**
   * A Schema setting is the person's instructions, edited as a note is: it goes on
   * during runs and waits for Git and connection setup (ADR 020 D5).
   */
  const changeSchema = <T>(scopeId: string, operation: () => Promise<T>) =>
    addToVault(
      scopeId,
      t(
        '接続の準備が終わってから Schema を変更してください。',
        'Wait for connection setup to finish before changing the Schema.',
      ),
      operation,
    );
  // The Schema's settings and the vault's own, as the main process changes them (ADR 086).
  const settings = {
    writeSchemaFile: (id, rel, text, expected) =>
      changeSchema(id, () => schemaSettings.write(id, rel, text, expected)),
    moveSkill: (id, ...args) => changeSchema(id, () => schemaSettings.moveSkill(id, ...args)),
    // A run keeps what it was told of the vault, but its folders stay until it ends.
    saveVaultSettings: (scopeId, change) => {
      const save = () =>
        saveVaultSettings({ files, cloud, knowledge, authorship }, scopeId, change);
      return change.folders
        ? changeVault(
            scopeId,
            t(
              '実行と接続の準備が終わってからフォルダ名を変えてください。',
              'Wait for runs and connection setup to finish before renaming the folder.',
            ),
            save,
          )
        : addToVault(
            scopeId,
            t(
              'Git 操作・接続が終わってから vault の設定を変えてください。',
              "Change the vault's settings after the Git operation and connection finish.",
            ),
            save,
          );
    },
  } satisfies Pick<HostHandlers, ForwardedSettings>;
  /** The Git author of this host, which a vault's commits here carry unless it sets its own. */
  const author = new GitAuthorStore(files.dataDir);
  // A vault's Git is written from the person's window as the main process writes it on
  // their device (ADR 087): `GitService` waits for this host's file changes, connection
  // setup and, for what changes the vault's files, its runs; the window hears of the
  // change. Git uses this host's configuration, credentials and SSH keys.
  const gitWrites = {
    gitStage: (...args) => changed(gitScope(args[0]), () => git.stage(...args)),
    gitStageMany: (...args) => changed(gitScope(args[0]), () => git.stageMany(...args)),
    gitDiscard: (...args) => {
      const scope = gitScope(args[0]);
      // No window reads the file between the trash and its return; `changed` says so after.
      return changed(scope, () =>
        git
          .discard(...args, (filename) => {
            held.add(scope);
            return trashOnHost(filename);
          })
          .finally(() => held.delete(scope)),
      );
    },
    gitCommit: (...args) => changed(gitScope(args[0]), () => git.commit(...args)),
    gitSync: (...args) => changed(gitScope(args[0]), () => git.sync(...args)),
    gitSwitchBranch: (...args) => changed(gitScope(args[0]), () => git.switchBranch(...args)),
    gitResolve: (...args) => changed(gitScope(args[0]), () => git.resolve(...args)),
    gitInit: (id) => changed(id, () => git.init(id)),
    gitRemoveLock: (...args) => changed(gitScope(args[0]), () => git.removeLock(...args)),
    gitSubmoduleInit: (...args) => changed(args[0], () => git.initSubmodules(...args)),
    gitSubmoduleAdd: (...args) => changed(args[0], () => git.addSubmodule(...args)),
    saveHostGitAuthor: async (scopeId, identity) => {
      files.get(scopeId);
      await author.write(identity);
      return git.identity(scopeId);
    },
  } satisfies Pick<HostHandlers, ForwardedGit>;
  // `dispatchHost` checks the arguments as the main process does; only these are here.
  const forwarded = Object.fromEntries([
    ...forwardedReads.map((method) => [method, reads[method]]),
    ...forwardedAgent.map((method) => [method, conversations[method]]),
    ...forwardedConnections.map((method) => [method, connections[method]]),
    ...forwardedContents.map((method) => [method, contents[method]]),
    ...forwardedKnowledge.map((method) => [method, notes[method]]),
    ...forwardedSettings.map((method) => [method, settings[method]]),
    ...forwardedGit.map((method) => [method, gitWrites[method]]),
  ]) as unknown as HostHandlers;

  /** Hand-offs by their run: the events still unanswered, and how each ended. */
  const handOffs = new Map<
    string,
    {
      pending: Map<string, AgentEvent>;
      result: Promise<HandOffResult>;
      ended?: HandOffResult;
      cancel(): Promise<void>;
    }
  >();
  const forget = (runId: string) => handOffs.delete(runId);

  const busy = () =>
    t(
      'この SSH ホストで実行中の処理が終わってから行ってください。',
      'Do this after what is running on this SSH host finishes.',
    );

  const own: {
    [K in HostOperation]: (...args: import('zod').infer<(typeof hostOperations)[K]>) => unknown;
  } = {
    spaces: () => files.list(),
    folders: async (requested): Promise<RemoteFolders> => {
      const folder = await fs.realpath(requested ?? os.homedir());
      const names = (await fs.readdir(folder, { withFileTypes: true }))
        .filter((entry) => !entry.name.startsWith('.') && entry.isDirectory())
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
      const parent = path.dirname(folder);
      const vault = await files.declared(folder);
      return {
        path: folder,
        ...(parent !== folder && { parent }),
        ...(vault && { vault }),
        folders: await Promise.all(
          names.slice(0, folderLimit).map(async (name) => {
            const at = path.join(folder, name);
            const vault = await fs.stat(path.join(at, '.irori', 'scope.json')).then(
              (info) => info.isFile(),
              () => false,
            );
            return { name, path: at, ...(vault && { vault }) };
          }),
        ),
        ...(names.length > folderLimit && { more: true }),
      };
    },
    registerVault: async (root, name, category, layers) => {
      // A new vault is out of every run's reach, so runs do not hold it.
      if (git.busy) throw Error(busy());
      const inspection = await inspectRepository(root);
      if (inspection.kind === 'unavailable') throw Error(inspection.detail);
      const space = await files.register(root, name, category ?? undefined, layers ?? undefined);
      watch(space);
      return space;
    },
    newVault: async (input) => {
      // As registering: the new folder is out of every run's reach, so runs do not hold it.
      if (git.busy) throw Error(busy());
      const parent = input.parent ?? os.homedir();
      let root: string;
      let notice: string | undefined;
      if (input.url) {
        const cloned = await git.clone(
          {
            url: input.url,
            parent,
            name: input.folder,
            ...(input.branch && { branch: input.branch }),
          },
          true,
        );
        root = cloned.path;
        notice = cloned.notice;
      } else root = await git.create({ parent, folder: input.folder }, true);
      let space: Space;
      try {
        space = await files.register(
          root,
          input.name,
          input.category ?? undefined,
          input.layers ?? undefined,
        );
      } catch (error) {
        // A clone is kept, as a failed clone's folder is; a new folder holding only irori's files goes.
        if (!input.url) await git.abandon(root);
        throw error;
      }
      if (!input.url) notice = await git.firstCommit(space.scopeId, true);
      watch(space);
      return { space, ...(notice && { notice }) };
    },
    unregisterVault: async (scopeId) => {
      if (agents.busy(scopeId) || git.busy || cloud.busy) throw Error(busy());
      await agents.stopHooks(scopeId);
      await unwatch(scopeId);
      // Its connected folders' links leave the folder, which stays on the host.
      await cloud.suspend(scopeId);
      await files.unregister(scopeId);
    },
    brief: async (scopeId, agent): Promise<RemoteBrief> => {
      const definition = vaultAgentDefinition(
        (await readAgentDefinitions(files.get(scopeId).root)).definitions,
        agent,
      );
      return definition?.description ? { description: definition.description } : {};
    },
    locateAgentPath: (scopeId, written) => locateInVault(files, scopeId, written),
    waitingLog: (scopeIds) => outbox.waiting(scopeIds),
    takenLog: (ids) => outbox.taken(ids),
    checkResults: async (scopeId, paths) => {
      const { root } = files.get(scopeId);
      const base = (await work.folder(scopeId)).path;
      const { unsafe, saved } = await inspectPaths(
        paths.filter((file) => path.isAbsolute(file) && within(root, file)),
        { scratch: base, workFolders: [base], schema: root, roots: [root] },
      );
      return { unsafe, saved };
    },
    tookOut: (...args) => agents.tookOut(...args),
    chooseSandboxDays: ({ days, device }) => agents.chooseSandboxDays(days, device),
    openWork: (scopeId, conversationId) => hostedWork.open(scopeId, conversationId),
    closeWork: (scopeId, token, files) => hostedWork.close(scopeId, token, files ?? undefined),
    removeWork: (scopeId, conversationId) => hostedWork.remove(conversationId),
    sendFile: async (scopeId, name, bytes, conversationId) => {
      const root = await fs.realpath(files.get(scopeId).root);
      const placed = await hostedWork.send(scopeId, conversationId, name, bytes);
      return within(root, placed) ? path.relative(root, placed).split(path.sep).join('/') : placed;
    },
    handOff: async (task, from) => {
      const pending = new Map<string, AgentEvent>();
      const started = await agents.startHanded(task, { conversationId: from }, (event) => {
        if (event.type === 'permission' || event.type === 'question')
          pending.set(event.requestId!, event);
        else if (event.type === 'status' && event.resolved) pending.delete(event.resolved);
      });
      const entry: NonNullable<ReturnType<typeof handOffs.get>> = {
        pending,
        result: started.result,
        cancel: started.cancel,
      };
      handOffs.set(started.runId, entry);
      void started.result.then((ended) => {
        entry.ended = ended;
        pending.clear();
        // The device that handed the task collects the report; one that never returns leaves it to lapse.
        setTimeout(() => forget(started.runId), reportKept).unref();
      });
      return { runId: started.runId };
    },
    handOffState: (runId): HandOffState => {
      const entry = handOffs.get(runId);
      if (!entry) return { state: 'unknown' };
      return entry.ended
        ? { state: 'done', ...entry.ended }
        : { state: 'running', pending: [...entry.pending.values()] };
    },
    awaitHandOff: async (runId): Promise<HandOffResult> => {
      const entry = handOffs.get(runId);
      if (!entry) throw Error('This hand-off is not known on the host.');
      return entry.result;
    },
    cancelHandOff: async (runId) => {
      await handOffs.get(runId)?.cancel();
    },
    forgetHandOff: (runId) => void forget(runId),
    attach: (ref, bytes) => agents.attachments.keep(ref, bytes),
    attachmentImage: (id) => agents.attachments.image(id),
    respond: (...args) => agents.respond(...args),
    copyTree: async (scopeId, from) =>
      copiedTree(await files.copySource(scopeId, from), path.posix.basename(from)),
    copyPiece: async (scopeId, from, inner, offset, length) =>
      copiedPiece(await files.copySource(scopeId, from), inner, offset, length),
  };

  const currentUser = () => {
    try {
      return os.userInfo().username;
    } catch {
      // Container/sandbox uids may have no passwd entry; fall back to env.
      return process.env.USER || process.env.LOGNAME || '';
    }
  };
  const about = (): RemoteHostAbout => ({
    user: currentUser(),
    hostname: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    home: os.homedir(),
  });

  return {
    about,
    /** How many days a Sandbox is kept here, as far as the device that attaches has a say. */
    keepSandboxes({ days, device }: DeviceDays) {
      void agents
        .chooseSandboxDays(days, device)
        .catch((error) => console.warn('The days of a Sandbox were not kept', String(error)));
    },
    /** Whether an agent run, or a hook one left in the background, is in progress here. */
    get running() {
      return agents.anyBusy || agents.hooksRunning;
    },
    /**
     * Whether a hand-off's report still waits for the device that handed the task:
     * until that device has collected it, or a day has passed since the run ended.
     */
    get waiting() {
      return handOffs.size > 0;
    },
    /** Answers one operation; what it refuses, it refuses in the words the window shows. */
    async call(method: string, args: unknown[]): Promise<unknown> {
      if (
        isForwardedRead(method) ||
        isForwardedAgent(method) ||
        isForwardedConnection(method) ||
        isForwardedContents(method) ||
        isForwardedKnowledge(method) ||
        isForwardedSettings(method) ||
        isForwardedGit(method)
      )
        return dispatchHost(forwarded, method, args);
      if (!Object.hasOwn(hostOperations, method)) throw Error('Unknown vault host operation');
      const operation = method as HostOperation;
      const checked = hostOperations[operation].safeParse(args);
      if (!checked.success)
        throw Error(
          [...new Set(checked.error.issues.map((issue) => issue.message))].slice(0, 3).join(' '),
        );
      return (own[operation] as (...args: unknown[]) => unknown)(...(checked.data as unknown[]));
    },
    /** Stops what runs here and lets go of the vaults' folders. */
    async close() {
      closing = true;
      await agents.cancel().catch(() => {});
      await agents.flush().catch(() => {});
      await hostedWork.dispose();
      await git.close().catch(() => {});
      await author.close().catch(() => {});
      await cloud.close().catch(() => {});
      for (const timer of timers.values()) clearTimeout(timer);
      await Promise.all([...watchers.values()].map((watcher) => watcher.close()));
      approveGitConfig(undefined);
    },
  };
}
export type VaultHost = Awaited<ReturnType<typeof createVaultHost>>;
