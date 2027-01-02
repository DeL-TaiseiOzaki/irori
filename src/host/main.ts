import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  type BrowserWindowConstructorOptions,
} from 'electron';
import { relativeDestination } from '../domain/note-links';
import { currentLanguage, setLanguage, t } from '../domain/i18n';
import { roleItem, roleMenus, type MenuRole } from '../domain/app-menu';
import squirrelStartup from 'electron-squirrel-startup';
import path from 'node:path';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open as openHandle,
  readFile,
  realpath,
  rm,
  stat,
} from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import chokidar, { type FSWatcher } from 'chokidar';
import { dispatchHost, type HostHandlers } from '../domain/host-requests';
import { webAddress } from '../domain/links';
import { attachTextMenu } from './context-menu';
import {
  FileService,
  readPreviewBytes,
  readViewerBytes,
  watcherIgnored,
  watchRegistrationChanges,
} from './files';
import { phoneImage, type Redraw } from './phone-image';
import { resolveWithin, safeRelativeParts } from './path-guard';
import { vaultReads } from './vault-reads';
import { HtmlPreviews, type PreviewRead } from './html-preview';
import { endPage, pageDrawn, watchPages } from './page-limits';
import { PageTyping, letter, pageTurn, pageWithKeys } from './page-typing';
import { phoneFile } from './conversation-file';
import { LibraryStore } from './page-libraries';
import { browserAgent, WebPages } from './web-pages';
import { webPartition } from '../domain/web-pages';
import { imageMimeType, previewScheme } from '../domain/viewers';
import { shownPictureLimit, writtenPath } from '../domain/path-links';
import { RemoteHosts } from './remote-hosts';
import { readSshConfigHosts } from './ssh-config';
import { shippedPayload, sshLauncher, sshTerminalArgs } from './remote-payload';
import { SshAskpass } from './ssh-askpass';
import {
  isByConversation,
  isForwardedAgent,
  isTaskChange,
  isForwardedConnection,
  isForwardedContents,
  isForwardedGit,
  isForwardedKnowledge,
  isForwardedSettings,
  isForwardedRead,
} from '../remote/protocol';
import { answerPagesQuestion } from '../remote/web-pages';
import { SettingsService, type SettingsWrite } from './settings';
import { SearchService } from './search';
import type { ResultPlace, TaskSandbox } from '../domain/task';
import { knowledgeEdits, makeFolders, resultName } from './knowledge-edits';
import { renameLayerFolder } from './layer-folders';
import { saveVaultSettings } from './vault-settings';
import {
  appendUpload,
  discardUpload,
  freeName,
  isNewRootSchemaFile,
  writeNewEntry,
} from './entries';
import { broughtChunkBytes, entryNameError } from '../domain/connections';
import {
  copiedPiece,
  copiedTree,
  digestedSource,
  writeCopy,
  type CopySource,
  type CopyTarget,
} from './copy-across';
import { classify, ownContents } from '../domain/scopes';
import type { NamedLayer } from '../domain/layers';
import { DraftService } from './drafts';
import { onDamagedRecord, reportDamaged, writeExclusive, type DamagedRecord } from './local-json';
import { damagedRecordText } from './damaged-records';
import { namedError } from './file-errors';
import { friendlyFsError } from './fs-errors';
import { UpdateService } from './updates';
import { platformInstaller } from './update-installers';
import { version as appVersion } from '../../package.json';
import { ImageService } from './images';
import { KnowledgeStore } from '../knowledge/store';
import { AgentService } from '../agents/service';
import { YourAiService } from './you';
import { DeviceIdentity } from './device';
import { migrateConversations, moveConversationFolders } from '../agents/conversation-migration';
import { sessionsFolder } from '../agents/session-files';
import { migrateToVault } from './vault-rename';
import { brainAgentNames, sharedSchemaId } from '../domain/you';
import { AuthorshipStore } from '../knowledge/authorship';
import { CloudService } from '../cloud/service';
import { RepositoryGit } from '../cloud/repositories';
import { WorkFolders } from './work-folders';
import { AgentPaths } from './agent-paths';
import { WorkspaceService, homeShortened, inspectRepository } from './workspaces';
import { GitService } from '../git/service';
import { GitHubCli } from '../git/github';
import { gitInstalled } from '../git/process';
import { refreshSearchPath } from '../agents/process';
import { GitAuthorStore } from '../git/author';
import { approveGitConfig, GitConfigApprovals } from '../git/config-approval';
import { EnvironmentService } from './environment';
import { GitHubSignInService } from './github-sign-in';
import { gitScope, type GitStatus } from '../domain/git';
import { isAppDocument } from './trust';
import { BundleService } from './bundle';
import { noteDirectory, openDailyNote } from './notes';
import { createTypedNote } from './properties';
import { addNoteComment, removeNoteComment, resolveNoteComment } from './comments';
import { readFolderSkills, readSkills } from './skills';
import { SchemaSettingsService } from './schema-settings';
import { RoutineService } from './routines';
import { iroriStepNotice } from '../domain/routines';
import { ProviderSetup, testInstallers } from './provider-setup';
import { PythonRuntime } from './python-runtime';
import { reversibleStorage, SecretStore } from './keystore';
import { AgentSetup } from './agent-setup';
import { ExternalAccessService } from './external-access';
import { externalAgentHost } from './external-agent-jobs';
import { externalVaultFiles } from './external-vault-files';
import { RemoteControlService, remoteControlEndpoints } from './remote-control';
import { remoteControlAgents } from './remote-control-agents';
import { vaultModelFor } from '../domain/agent-effort';
import { removeSpace } from './remove-space';
import { spaceFolder } from './schema-folder';
import { TerminalService } from '../terminal/service';
import {
  nativeThemeSource,
  type Category,
  type DeviceSettings,
  type Entry,
  type HostEvent,
  type VaultSettingsSaved,
  type Space,
  type StartRun,
} from '../domain/types';
import type { RunFile } from '../domain/run-changes';
import type { NoteRef } from '../domain/note-operations';
import { isDamaged } from '../domain/conversation';
import type { HomeSessions } from '../domain/home';
import { WindowTabs, type MovedTab } from '../domain/workspace-tabs';
import {
  droppedWindowBounds,
  stripUnder,
  titleBarHeight,
  windowChrome,
} from '../domain/window-frame';
import { startDictation } from './dictation';
import { oneShutDown } from './shut-down';
import { WindowClosings } from './window-closings';
/** irori's windows (ADR 051): each keeps its own workspace tabs over the one host. */
const windows = new Set<BrowserWindow>();
/** The window a dialog belongs to: the one in front, else the newest. */
const front = () => BrowserWindow.getFocusedWindow() ?? [...windows].at(-1)!;
/** A PNG or JPEG drawn again with its longest side at most `longest`. */
const redrawImage: Redraw = (bytes, longest, type) => {
  const image = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (image.isEmpty()) return undefined;
  const { width, height } = image.getSize();
  const scale = Math.min(1, longest / Math.max(width, height));
  const drawn = image.resize({ width: Math.max(1, Math.round(width * scale)), quality: 'best' });
  return type === 'image/jpeg' ? drawn.toJPEG(85) : drawn.toPNG();
};
/** Kinds the system runs rather than opens: programs, scripts, installers and shortcuts. */
const programKinds =
  /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|msi|msp|msix|appx|scr|pif|cpl|lnk|url|reg|jar|app|command|terminal|tool|desktop|sh|bash|zsh|scf|library-ms|settingcontent-ms|appref-ms|application|gadget|msc|inf|chm|workflow|action|pkg|mpkg|dmg|deb|rpm|appimage|run)$/i;
async function launchesProgram(filename: string) {
  if (programKinds.test(filename)) return true;
  // On macOS and Linux an executable file runs as well.
  if (process.platform === 'win32') return false;
  const info = await lstat(filename).catch(() => undefined);
  return !!info && (info.isSymbolicLink() || (info.isFile() && (info.mode & 0o111) !== 0));
}
/** A path as a dialog shows it, with direction controls that could disguise its kind made visible. */
const shownPath = (filename: string) =>
  filename.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '�');
let closing = false;
const watchers = new Map<string, FSWatcher>();
if (process.platform === 'win32') app.setAppUserModelId('com.squirrel.irori.irori');
if (squirrelStartup) app.quit();
if (process.env.IRORI_DATA_DIR) app.setPath('userData', path.resolve(process.env.IRORI_DATA_DIR));
const ownsDeviceData = !squirrelStartup && app.requestSingleInstanceLock();
if (!ownsDeviceData) app.quit();
// A page preview's frame loads through its own scheme (ADR 098): a standard, secure one, so
// its relative addresses resolve as on the web and its scripts run as on an https page.
protocol.registerSchemesAsPrivileged([
  {
    scheme: previewScheme,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);
// A page's `<link rel="dns-prefetch">` would send a name of its script's making to DNS,
// past every policy (ADR 105).
app.commandLine.appendSwitch('blink-settings', 'dnsPrefetchingEnabled=false');
app.on('second-instance', () => {
  const window = [...windows].at(-1);
  if (window?.isMinimized()) window.restore();
  window?.show();
  window?.focus();
});
app
  .whenReady()
  .then(async () => {
    if (!ownsDeviceData) return;
    // A device record found damaged is set aside, or kept where it is, and irori goes
    // on without it; the person is told which file once a window is there to show it.
    const damaged: DamagedRecord[] = [];
    let tellDamaged = () => {};
    onDamagedRecord((record) => {
      damaged.push(record);
      tellDamaged();
    });
    const files = new FileService(app.getPath('userData'));
    await files.init();
    // Your AI's folder is the device's, not a KB's: its record is read before any run.
    const you = new YourAiService(files.dataDir);
    const agentRecord = await you.load().catch((error) => {
      console.warn('The irori agent record could not be read', String(error.cause ?? error));
      reportDamaged({ file: path.join(files.dataDir, 'your-ai.json') });
      return undefined;
    });
    // Records written while vaults were called hibachis take the new name first (ADR 033).
    if (agentRecord)
      await migrateToVault(files.dataDir, agentRecord.root).catch((error) =>
        console.warn('Records could not be renamed to vault', String(error)),
      );
    const settings = new SettingsService(app.getPath('userData'));
    // Development builds and the package smoke only check when asked.
    const allowUpdateChecks = app.isPackaged && process.env.IRORI_AUTOMATIC_UPDATE_CHECKS !== '0';
    // The chosen theme reaches Chromium before the window exists, so the first
    // paint is already the reader's, without the renderer having to repaint.
    let languageChanged = () => {};
    const saveSettings = async (patch: Partial<DeviceSettings>, operation?: SettingsWrite) => {
      const next = await settings.save(patch, operation);
      emit({ type: 'deviceSettings', settings: next, panelsReset: operation === 'resetPanels' });
      nativeTheme.themeSource = nativeThemeSource(next.theme);
      updates.setAutomaticChecks(allowUpdateChecks && next.automaticUpdateChecks);
      if (next.theme !== theme) {
        theme = next.theme;
        for (const window of windows) paintFrame(window);
      }
      setLanguage(next.language);
      languageChanged();
      return next;
    };
    const device = await settings.read();
    nativeTheme.themeSource = nativeThemeSource(device.theme);
    /** The theme the windows' own chrome is painted in (ADR 054). */
    let theme = device.theme;
    // Dialogs and messages the host writes follow the reader's language too.
    setLanguage(device.language);
    /** Asks before Git runs the programs a repository's own configuration names; `where` says which repository. */
    async function approveGitPrograms(where: string, found: string[]) {
      const answer = await dialog.showMessageBox(front(), {
        noLink: true,
        type: 'warning',
        message: t(
          'この Git リポジトリの設定はプログラムを実行します',
          "This Git repository's configuration runs programs",
        ),
        detail: `${where}\n\n${found.join('\n')}\n\n${t(
          'irori が Git を使うと、これらが実行されます。心当たりがなければ許可しないでください。変わったときはまた確認します。',
          'They run when irori uses Git here. Do not allow them unless you know them. irori asks again when they change.',
        )}`,
        buttons: [t('許可しない', "Don't allow"), t('許可', 'Allow')],
        defaultId: 0,
        cancelId: 0,
      });
      return answer.response === 1;
    }
    /** Asks before an agent's configuration that runs without asking runs; `where` names an SSH host (ADR 061). */
    async function approveAgentConfig(
      found: { label?: string; files: string[] }[],
      where?: string,
    ) {
      const answer = await dialog.showMessageBox(front(), {
        noLink: true,
        type: 'warning',
        message: t(
          'エージェントの設定に、確認なしで動く部分があります',
          'Part of the agent configuration runs without asking',
        ),
        detail: [
          ...(where ? [where] : []),
          ...found.map((item) => [item.label ?? '', ...item.files].filter(Boolean).join('\n')),
          t(
            'フック・MCP サーバー・プラグイン・設定は、承認を求めずにコマンドを実行したり、接続先や環境変数を変えたりできます。中身を確認してから許可してください。変わったときはまた確認します。',
            'Hooks, MCP servers, plugins and settings can run commands or change where the CLI connects and its environment without asking. Check them before allowing. irori asks again when they change.',
          ),
        ].join('\n\n'),
        buttons: [t('キャンセル', 'Cancel'), t('許可して実行', 'Allow and run')],
        defaultId: 0,
        cancelId: 0,
      });
      return answer.response === 1;
    }
    const search = new SearchService(files);
    const bundle = new BundleService(files, search);
    const drafts = new DraftService(files);
    /** Tells every window, or only `to`. */
    const emit = (event: HostEvent, to?: BrowserWindow) => {
      for (const window of to ? [to] : windows)
        if (!window.isDestroyed()) window.webContents.send('irori:event', event);
    };
    // Two windows on one draft show what either saved, not a refusal (#877).
    drafts.onWrite = (key, revision) => emit({ type: 'draft', key, revision });
    /** The web pages shown in the windows, in their own session (ADR 100). */
    const webPages = new WebPages(session.fromPartition(webPartition), emit);
    const tabs = new WindowTabs();
    // Tabs dragged out of a window (ADR 063, 064), by the window that takes each: one opened
    // for it once it has loaded, one it was let go on at once, `x` across it. `done` tells
    // the window the tab came from whether it is shown.
    const arriving = new Map<
      number,
      { tab: MovedTab; x?: number; done: (shown: boolean) => void }
    >();
    // irori's windows, the one last in front first: the window seen at a point of the
    // screen is the first of them there (ADR 064).
    const fronts: BrowserWindow[] = [];
    // The window whose tabs a dragged tab is over, by the window it was dragged out of.
    const hovering = new Map<BrowserWindow, BrowserWindow>();
    // A terminal is its window's: its output goes there alone once the window is known.
    const terminalOwners = new Map<string, BrowserWindow>();
    const updates = new UpdateService({
      currentVersion: appVersion,
      platform: process.platform,
      arch: process.arch,
      installer: app.isPackaged ? platformInstaller(process.platform, process.execPath) : undefined,
      directory: path.join(app.getPath('userData'), 'updates'),
      onState: (state) => emit({ type: 'update', state }),
    });
    // This process is the version an earlier update switched to, or one that never finished.
    void updates.cleanup().catch((error) => console.warn('Update cleanup failed', String(error)));
    const workspaces = new WorkspaceService(files);
    // Vaults on SSH hosts (ADR 061): the hosts this device knows, and the connections to
    // irori's vault host on each. What a vault host asks the person is asked here.
    // What `ssh` asks while it signs in (a password, a code, a host's key) is asked in a
    // window. On Windows the program `ssh` runs for that ships beside the application's
    // archive, never inside it: a file in the archive cannot be started.
    const askpass = new SshAskpass({
      dataDir: files.dataDir,
      windowsClient: path
        .resolve(__dirname, 'irori-askpass.exe')
        .replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`),
    });
    await askpass
      .init()
      .catch((error) => console.warn('ssh questions cannot be asked here', String(error)));
    /** The window that shows each question of `ssh`: the one in front when it is first read. */
    const askedIn = new Map<string, BrowserWindow>();
    let remoteControl: RemoteControlService | undefined;
    const identity = new DeviceIdentity(files.dataDir);
    const remote = new RemoteHosts({
      dataDir: files.dataDir,
      launcher: sshLauncher,
      logins: askpass,
      payload: shippedPayload({
        dataDir: files.dataDir,
        bundle: path.resolve(__dirname, 'vault-host.cjs'),
        packaged: app.isPackaged,
      }),
      language: currentLanguage,
      sandboxDays: async () => ({ device: await identity.id(), days: await agents.sandboxDays() }),
      localScopes: () => files.list().map((space) => space.scopeId),
      emit: (event) => {
        // A phone follows a vault agent on a host as the windows do (ADR 110).
        if (event.type === 'agent') remoteControl?.onAgentEvent(event.event);
        emit(event);
      },
      ask: async (host, question, params) => {
        const where = t(`SSH ホスト「${host.name}」`, `SSH host "${host.name}"`);
        if (question === 'approveConfig')
          return approveAgentConfig(params as Parameters<typeof approveAgentConfig>[0], where);
        if (question === 'approveGitConfig') {
          const { folder, found } = params as { folder: string; found: string[] };
          return approveGitPrograms(`${where}\n${folder}`, found);
        }
        if (question === 'confirmPermanentDelete') {
          const { name, directory, reason } = (params ?? {}) as Record<string, unknown>;
          if (
            typeof name !== 'string' ||
            typeof directory !== 'boolean' ||
            typeof reason !== 'string'
          )
            return false;
          return confirmPermanentDelete({ name, directory, reason }, host.name);
        }
        // An agent there may read a web page open here (ADR 101).
        const page = await answerPagesQuestion({ question, params }, webPages, (scopeId) =>
          remote.list().some((vault) => vault.scopeId === scopeId && vault.host.id === host.id),
        );
        return page ?? false;
      },
    });
    await remote.init();
    workspaces.elsewhere = (scopeId) => remote.has(scopeId);
    drafts.elsewhere = (scopeId) => {
      const vault = remote.list().find((item) => item.scopeId === scopeId);
      return vault && `ssh:${vault.host.id}:${vault.root}`;
    };
    // Folders on this device in contents (ADR 019); Drive is reached through its own app (ADR 023).
    const cloud = new CloudService(files, (filename) => shell.trashItem(filename));
    // GitHub repositories in contents, cloned on this device (ADR 046).
    cloud.repositories = new RepositoryGit();
    files.cloud = cloud;
    const images = new ImageService(files, cloud);
    const knowledge = new KnowledgeStore(files.dataDir, (ref) =>
      files.resolve(ref.scopeId, ref.path),
    );
    // The notes are read through the Git service declared below, once a note is open.
    const authorship = new AuthorshipStore(files.dataDir, (ref) =>
      git.noted(ref.scopeId, ref.path),
    );
    const terminals = new TerminalService(
      files,
      (event) => {
        const owner = terminalOwners.get(event.id);
        if (event.type === 'exit') terminalOwners.delete(event.id);
        emit({ type: 'terminal', event }, owner);
      },
      (scopeId) => you.rootOf(scopeId),
      // A vault on an SSH host has its terminal there: `ssh -t` into its folder (ADR 061).
      (scopeId) => {
        const far = remote.where(scopeId);
        return (
          far && {
            name: `ssh ${far.name}`,
            program: 'ssh',
            args: sshTerminalArgs(far, far.root),
            cwd: far.root,
          }
        );
      },
    );
    // Conversations kept per space, CLI and checkout become conversations (ADR 017 D8),
    // and those kept as folders in the data directory become files in ~/irori/sessions
    // (ADR 081), once and before any run; a failure leaves the old records to try again
    // next start.
    const sessions = sessionsFolder(agentRecord?.root ?? you.defaultFolderNow());
    // Without the irori agent's record its conversations cannot be told apart: they wait.
    if (agentRecord) {
      await migrateConversations(files.dataDir, {
        deviceId: () => identity.id(),
        youId: agentRecord.id,
        spaceName: (scopeId) => files.list().find((space) => space.scopeId === scopeId)?.name,
        folder: sessions,
      }).catch((error) => console.warn('Saved conversations could not be migrated', String(error)));
      await moveConversationFolders(files.dataDir, sessions).catch((error) =>
        console.warn('Saved conversations could not be moved', String(error)),
      );
    }
    // The Schema settings take a vault's id, the irori agent's, whose folder is its
    // Schema, or the shared Schema's, kept inside that folder (ADR 027).
    const schemaFolder = async (scopeId: string) =>
      scopeId === sharedSchemaId
        ? you.sharedFolder()
        : you.rootOf(scopeId)
          ? you.schemaFolder()
          : spaceFolder(files, scopeId);
    const schemaSettings = new SchemaSettingsService(files, search, schemaFolder);
    let externalAccess: ExternalAccessService | undefined;
    let externalAccessFailure: unknown;
    const agents = new AgentService(
      files,
      (event, workspaceId) => {
        externalAccess?.onAgentEvent(event);
        remoteControl?.onAgentEvent(event, workspaceId);
        emit({ type: 'agent', event, workspaceId });
      },
      knowledge,
      authorship,
      you,
    );
    agents.subSessionsChanged = (conversationId, subSessions) =>
      emit({ type: 'subSessions', conversationId, subSessions });
    agents.hooksChanged = (scopeId, conversationId, running) =>
      emit({ type: 'hooks', scopeId, conversationId, running });
    let fileMutations = 0;
    // Git runs in a repository whose own configuration runs programs only once the
    // person has seen what it runs, and again after it changes.
    approveGitConfig(
      new GitConfigApprovals(
        path.join(files.dataDir, 'git-config-approvals.json'),
        approveGitPrograms,
      ),
    );
    const github = new GitHubCli();
    // A run holds only the Git operations that change its vault's files; one that only
    // records (stage, commit, push, fetch) goes on beside it (ADR 020 D5). A routine
    // holds every one, since its change record compares Git's status before and after.
    const git = new GitService(
      files,
      (scopeId, tree) =>
        !cloud.busy &&
        fileMutations === 0 &&
        !routines.busy &&
        !(tree && scopeId !== undefined && agents.working(scopeId)),
      authorship,
      undefined,
      github,
      undefined,
      // Windows moves no folder while one inside it is watched.
      process.platform === 'win32' ? unwatchWhile : undefined,
    );
    // A folder waited for or lost is linked again by itself, during runs too, but not
    // under a Git operation (ADR 042 D2).
    cloud.mayLink = () => !git.busy;
    cloud.onLinked = (scopeId) => emit({ type: 'files', scopeId });
    // Some places have no system trash, such as Google Drive for desktop's drive on
    // Windows. Deleting there cannot be undone on this device, so the person decides.
    cloud.confirmPermanentDelete = (entry) => confirmPermanentDelete(entry);
    /**
     * Asks whether an entry no trash would take may be deleted for good: one on this
     * device, or, with `host`, one in a vault on that SSH host (ADR 084).
     */
    async function confirmPermanentDelete(
      { name, directory, reason }: { name: string; directory: boolean; reason: string },
      host?: string,
    ) {
      const answer = await dialog.showMessageBox(front(), {
        noLink: true,
        type: 'warning',
        message: t(`「${name}」をゴミ箱に移せません`, `"${name}" cannot be moved to the trash`),
        detail: [
          host
            ? t(
                `SSH ホスト「${host}」のこの場所には、ゴミ箱を作れません。`,
                `No trash can be made for this place on the SSH host "${host}".`,
              )
            : t(
                'この場所には、このコンピューターのゴミ箱がありません（パソコン版 Google ドライブのドライブ、ネットワーク上のフォルダなど）。',
                "This place has no trash on this computer (Google Drive for desktop's drive, a network folder…).",
              ),
          directory
            ? host
              ? t(
                  '完全に削除すると、フォルダと中身はホストから元に戻せません。',
                  'Deleted for good, the folder and everything in it cannot be restored on the host.',
                )
              : t(
                  '完全に削除すると、フォルダと中身はこのコンピューターから元に戻せません。',
                  'Deleted for good, the folder and everything in it cannot be restored on this computer.',
                )
            : host
              ? t(
                  '完全に削除すると、ファイルはホストから元に戻せません。',
                  'Deleted for good, the file cannot be restored on the host.',
                )
              : t(
                  '完全に削除すると、ファイルはこのコンピューターから元に戻せません。',
                  'Deleted for good, the file cannot be restored on this computer.',
                ),
          ...(host
            ? []
            : [
                t(
                  '同期アプリ（Google ドライブ、OneDrive など）は、削除をクラウドと共有相手にも反映します。クラウド側のゴミ箱から戻せる場合があります。',
                  'A sync app (Google Drive, OneDrive…) passes the deletion to the cloud and to anyone it is shared with. Its own trash in the cloud may still restore it.',
                ),
              ]),
          `${t('システムの理由', 'The system said')}: ${reason}`,
        ].join('\n\n'),
        buttons: [t('キャンセル', 'Cancel'), t('完全に削除', 'Delete for good')],
        defaultId: 0,
        cancelId: 0,
      });
      return answer.response === 1;
    }
    // Where each vault's agents keep their scratch, rather than the system's temporary folder.
    const work = new WorkFolders(files);
    const agentPaths = new AgentPaths({ files, you, remote, workspaces: () => workspaces.list() });
    agents.startWorkCleanup();
    agents.describeWorkFolder = async (scopeId) => (await work.folder(scopeId)).path;
    agents.workPlace = async (scopeId) => (await work.folder(scopeId)).path;
    // Contents is not watched, and neither is a work folder elsewhere on the device.
    agents.tasksChanged = (scopeId) => emit({ type: 'files', scopeId });
    agents.workspaceVaults = async (workspaceId) =>
      (await workspaces.list()).find((profile) => profile.id === workspaceId)?.scopeIds ?? [];
    agents.workspaceContains = async (workspaceId, scopeId) =>
      (await workspaces.list()).some(
        (profile) => profile.id === workspaceId && profile.scopeIds.includes(scopeId),
      );
    workspaces.removed = (id) => agents.stopHooks(undefined, undefined, id);
    cloud.workFolder = (scopeId) => work.folder(scopeId);
    agents.workFolder = async (scopeId) => {
      // Contents is not watched: the explorer is told when the first run makes the folder.
      const before = (await work.folder(scopeId)).path;
      const there = await lstat(before).then(
        () => true,
        () => false,
      );
      const folder = await work.prepare(scopeId);
      if (!there) emit({ type: 'files', scopeId });
      return folder;
    };
    // Secrets are sealed with the OS-held key. A source run may stand in a reversible
    // store for the UI smoke, whose display has no keychain; a packaged app never does.
    const secrets = new SecretStore(
      path.join(files.dataDir, 'secrets.json'),
      !app.isPackaged && process.env.IRORI_TEST_KEYSTORE === 'reversible'
        ? reversibleStorage
        : safeStorage,
    );
    // Python for routines is uv in irori's data, downloaded only when the person adds it.
    const python = new PythonRuntime({ dataDir: files.dataDir });
    // The CLIs are installed and updated by their vendors' own means when the person asks
    // (ADR 115). A source run may name stand-in installers for the UI smoke, which installs
    // nothing real; a packaged app never does.
    const providers = new ProviderSetup({
      agents: () => agents.available(),
      installers: app.isPackaged
        ? undefined
        : testInstallers(process.env.IRORI_TEST_CLI_INSTALLERS),
      changed: (list) => emit({ type: 'providers', providers: list }),
      running: (agent, account) => agents.runningWith(agent, account),
      accounts: agents.accounts,
      accountChanged: (agent, account) => agents.accountChanged(agent, account),
    });
    agents.accountHeld = (agent, account) => providers.holds(agent, account);
    // A folder left by an account removed while a program still held a file in it.
    void agents.accounts
      .sweep()
      .catch((error) => console.warn('Account folders could not be checked', String(error)));
    // Routines run only when the person presses 実行; their records stay on this device.
    const routines = new RoutineService({
      dataDir: files.dataDir,
      files,
      you,
      agents,
      workspaces: () => workspaces.list(),
      settings: () => settings.read(),
      gitStatus: (id) => git.status(id),
      secrets,
      canStart: canStartAgent,
      emit: (run) => emit({ type: 'routine', run }),
      runtime: process.execPath,
      python,
    });
    await routines
      .init()
      .catch((error) => console.warn('Routine records could not be checked', String(error)));
    function canStartAgent() {
      if (git.busy || fileMutations)
        throw Error(
          t(
            'Git 操作・保存の完了後に実行してください。',
            'Wait for Git operations and saving to finish.',
          ),
        );
      if (cloud.busy)
        throw Error(
          t(
            'クラウド接続の準備中です。完了後に実行してください。',
            'The cloud connection is being prepared. Try again when it finishes.',
          ),
        );
    }
    async function changeFiles<T>(fn: () => Promise<T>) {
      if (git.busy)
        throw Error(
          t(
            'Git 操作の完了後に保存・登録してください。',
            'Save or register after the Git operation finishes.',
          ),
        );
      fileMutations++;
      try {
        return await fn();
      } finally {
        fileMutations--;
      }
    }
    const watchTimers = new Map<string, NodeJS.Timeout>();
    // Vaults whose watcher says nothing for now: a file is away only until it is put back.
    const held = new Set<string>();
    function watch(space: Space, spaces = files.list()) {
      const existing = watchers.get(space.scopeId);
      if (existing) return existing;
      const watcher = chokidar.watch(space.root, {
        ignoreInitial: true,
        depth: 6,
        followSymlinks: false,
        ignored: watcherIgnored(space, spaces),
      });
      watcher.on('all', () => {
        if (watchers.get(space.scopeId) !== watcher) return;
        clearTimeout(watchTimers.get(space.scopeId));
        watchTimers.set(
          space.scopeId,
          setTimeout(() => {
            if (watchers.get(space.scopeId) !== watcher) return;
            watchTimers.delete(space.scopeId);
            if (
              !closing &&
              !held.has(space.scopeId) &&
              files.list().some((item) => item.scopeId === space.scopeId)
            )
              emit({ type: 'files', scopeId: space.scopeId });
          }, 150),
        );
      });
      watcher.on('error', (error) => console.warn('Watcher error', String(error)));
      watchers.set(space.scopeId, watcher);
      return watcher;
    }
    /** Closes a vault's watcher while its folders are moved, and says how to start it again. */
    async function unwatchWhile(scopeId: string) {
      const watcher = watchers.get(scopeId);
      watchers.delete(scopeId);
      await watcher?.close();
      return () => {
        const space = files.list().find((item) => item.scopeId === scopeId);
        if (!space || closing) return;
        // What changed before the new one is ready is heard of then.
        watch(space).once('ready', () => emit({ type: 'files', scopeId }));
      };
    }
    const initialSpaces = files.list();
    initialSpaces.forEach((space) => watch(space, initialSpaces));
    const stopWatchingRegistrations = watchRegistrationChanges(files, {
      watchers,
      watch,
      refreshed: (scopeId) => {
        if (files.list().some((space) => space.scopeId === scopeId))
          emit({ type: 'files', scopeId });
      },
      closing: () => closing,
      error: (error) => console.warn('Watchers could not be refreshed', String(error)),
    });
    const logsFolder = async () => {
      const folder = await agents.workLog.folder();
      return { folder: homeShortened(folder), usual: folder === agents.workLog.usual };
    };
    const defaultParent = async () =>
      path.dirname((await you.load().catch(() => undefined))?.root ?? you.defaultFolderNow());
    const registerWatched = (
      root: string,
      name: string,
      category?: Category,
      layers?: NamedLayer[],
    ) =>
      changeFiles(async () => {
        const space = await files.register(root, name, category, layers);
        // A vault is registered in one place only: one on an SSH host stays there (ADR 061).
        if (remote.has(space.scopeId)) {
          await files.unregister(space.scopeId);
          throw Error(
            t(
              'この vault は SSH ホストにすでに登録されています。同じ vault を登録できるのは 1 か所だけです。',
              'This vault is already registered on an SSH host. One vault is registered in one place only.',
            ),
          );
        }
        watch(space);
        return space;
      });
    /** Lets go of a vault's folder before it is removed, and says how to take it up again. */
    const releaseSpace = async (space: Space) => {
      await terminals.closeScope(space.scopeId);
      // So does what a run's hooks left at work in its folder.
      await agents.stopHooks(space.scopeId);
      const connected = await cloud.suspend(space.scopeId);
      await watchers.get(space.scopeId)?.close();
      watchers.delete(space.scopeId);
      return async () => {
        watch(space);
        await cloud.resume(space.scopeId, connected);
      };
    };
    /** Removes a vault for the window and for the `irori` command, by the same rules. */
    const removeVault = (scopeId: string, trash: boolean) =>
      changeFiles(() =>
        removeSpace(
          {
            files,
            workspaces,
            keep: async () => [...(await you.allFolders()), files.dataDir],
            release: releaseSpace,
            trash: (folder) => shell.trashItem(folder),
          },
          scopeId,
          trash,
        ),
      );
    const setupWait = t(
      'Git 操作・接続・ルーティンが終わってからもう一度実行してください。',
      'Run it again after the Git operation, connection or routine finishes.',
    );
    // The irori agent's `irori` command: vaults it registers join the request's workspace.
    const setup = new AgentSetup({
      // An agent's command that widens what agents reach waits for the person.
      confirm: async (command, by, kind) =>
        (
          await dialog.showMessageBox(front(), {
            noLink: true,
            type: 'question',
            message: t(`${by} が次の操作をしようとしています`, `${by} wants to do the following`),
            detail: [
              command,
              kind === 'run'
                ? t(
                    'ルーティンは保存されたシークレットを使うことがあります。vault agent の権限はステップごとに決まります。',
                    'A routine may use stored secrets. Each vault agent step specifies its own access.',
                  ) +
                  ' ' +
                  iroriStepNotice()
                : t(
                    'フォルダの接続・作業フォルダの変更・vault の登録や削除は、エージェントが触れられる範囲を広げたり、秘密情報を使ったりします。',
                    'Connecting a folder, changing the work folder and adding or removing a vault can expand what agents can access or use secrets.',
                  ),
            ].join('\n\n'),
            buttons: [t('許可しない', "Don't allow"), t('許可', 'Allow')],
            defaultId: 0,
            cancelId: 0,
          })
        ).response === 1,
      files,
      git,
      workspaces,
      cloud,
      work,
      defaultParent,
      remote,
      register: registerWatched,
      // As the settings and explorer do, but the irori agent's own hold on a vault does not count.
      update: (scopeId, change) => {
        if (cloud.busy || git.busy) throw Error(setupWait);
        return changeFiles(() => files.update(scopeId, change));
      },
      renameLayer: (scopeId, layer, name) => {
        if (cloud.busy || git.busy) throw Error(setupWait);
        return changeFiles(() =>
          renameLayerFolder({ files, cloud, knowledge, authorship }, scopeId, layer, name),
        );
      },
      declareContents: (scopeId, folder) => {
        if (cloud.busy || git.busy) throw Error(setupWait);
        return changeFiles(() => files.declareContents(scopeId, folder));
      },
      remove: (scopeId, trash) => {
        if (cloud.busy || git.busy || routines.busy) throw Error(setupWait);
        return removeVault(scopeId, trash);
      },
      routines: (workspaceId, only) => routines.list(workspaceId, only),
      stopRoutine: (ref) => routines.stop(ref),
      installPython: async () => {
        await python.install();
      },
      skills: you,
      sshConfigHosts: () => readSshConfigHosts(),
      // As the explorer's move to another vault and paste do (ADR 038).
      vaultMoveLinks: (scopeId, from) => vaultMoveLinks(scopeId, from),
      moveToVault: (scopeId, from, toScopeId, directory) =>
        changeVault(scopeId, organizing(), () =>
          changed(toScopeId, () => moveToVault(scopeId, from, toScopeId, directory)),
        ),
      copyEntry: (scopeId, from, toScopeId, directory) =>
        changeFiles(() => changed(toScopeId, () => copyEntry(scopeId, from, toScopeId, directory))),
      moveNote: (scopeId, from, to) =>
        agentChange(scopeId, async () => {
          const moved = await moveKnowledgeEntry(scopeId, from, to);
          return { path: moved.entry.path, notice: moved.notice, links: moved.links };
        }),
      trashNote: (scopeId, notePath) =>
        agentChange(scopeId, async () => {
          const doc = await files.read(scopeId, notePath);
          await trashNote({ scopeId, path: notePath, hash: doc.hash });
        }),
      addComment: (scopeId, file, comment, by) =>
        agentChange(scopeId, () => addNoteComment(files, git, scopeId, file, comment, by)),
      removeComment: (scopeId, file, id) =>
        agentChange(scopeId, () => resolveNoteComment(files, scopeId, file, id)),
      updateIndex: (scopeId) => agentChange(scopeId, () => bundle.update(scopeId)),
      checkOntology: (scopeId) => bundle.ontology(scopeId),
      runRoutine: (ref, input) => routines.run(ref, input),
      running: (scopeId) => agents.running(scopeId),
      sessions: () => agents.sessions(),
      logs: () => agents.workLog,
      announce: ({ workspace, scopeId }) =>
        emit(scopeId ? { type: 'files', scopeId } : { type: 'vaults', workspace }),
    });
    agents.setup = (argv, cwd, context) =>
      you.inWorkspace(context.workspaceId, () => setup.run(argv, cwd, context));
    // A vault's folders with instructions of their own, for CLIs that do not load them (ADR 058).
    agents.nestedInstructions = (scopeId) => schemaSettings.nestedInstructions(scopeId);
    // Configuration that runs without asking (hooks, MCP servers, plugins, project
    // settings) runs only once the person has seen where it is, and again after it changes.
    // A run in full access takes it without this dialog; its log names it (ADR 009).
    agents.approveConfig = (found) => approveAgentConfig(found);
    // The irori agent reaches the vaults on SSH hosts that are handed to its request (ADR 061).
    agents.remote = remote;
    // What the vaults on SSH hosts did is in the one log on this device (ADR 112 decision 9).
    remote.keepLog = (fact) => agents.keepLog(fact);
    // What the person lets an agent read of the web pages beside it (ADR 101).
    agents.pages = webPages;
    agents.mayStart = canStartAgent;
    // An MCP server's link opens only after the person agreed in the request.
    agents.openUrl = async (url) => {
      const address = webAddress(url);
      if (address) await shell.openExternal(address.href);
    };
    // External tools use desktop-owned grants and dedicated vault conversations,
    // not an internal agent's transient command bridge or full-access identity.
    externalAccess = new ExternalAccessService(
      files.dataDir,
      {
        ...externalAgentHost({
          agents,
          workspaces: () => workspaces.list(),
          vaults: () => files.list(),
          canStart: canStartAgent,
          inWorkspace: (id, request) => you.inWorkspace(id, request),
        }),
        files: externalVaultFiles({
          files,
          search,
          change: (scopeId, operation) => addToVault(scopeId, setupWait, operation),
        }),
      },
      {
        // Disposable/custom data profiles must not write a real user's CLI state.
        connectionsDir:
          process.env.IRORI_CLI_CONFIG_DIR ??
          (process.env.IRORI_DATA_DIR ? path.join(files.dataDir, 'external-clients') : undefined),
      },
    );
    async function startExternalAccess() {
      try {
        await externalAccess!.init();
        externalAccessFailure = undefined;
      } catch (error) {
        externalAccessFailure = error;
        console.warn('External connections could not be started');
      }
    }
    await startExternalAccess();
    function external() {
      if (externalAccessFailure)
        throw Error(
          t(
            '外部ツールの接続を開始できませんでした。接続データと保存先を確認して再起動してください。',
            'External connections could not start. Check their local storage and restart irori.',
          ),
        );
      return externalAccess!;
    }
    // Remote control from the person's phone (ADR 092, ADR 096): off until turned on
    // in the settings, then connected out to irori's relay. It reaches the
    // listed vaults' agents, here or on their SSH hosts, as the window does, and the files
    // their conversations made or name (ADR 111), never other files, Schema, settings or access choices. Development and the UI smoke point
    // it at a relay and page on this computer with IRORI_REMOTE_RELAY and IRORI_REMOTE_PAGE.
    const listed = () => [...files.list(), ...remote.list()];
    /** The libraries drawn pages take from a CDN, in the window and on a phone (ADR 105, 111). */
    const pageLibraries = new LibraryStore(
      (address, init) => fetch(address, init),
      () => browserAgent(session.defaultSession.getUserAgent()),
    );
    remoteControl = new RemoteControlService(
      files.dataDir,
      {
        desktop: () => ({ name: hostname(), version: appVersion, language: currentLanguage() }),
        agents: () => agents.available(),
        vaults: async () => {
          const profiles = await workspaces.list();
          return listed().map((space) => ({
            scopeId: space.scopeId,
            name: space.name,
            workspaces: profiles
              .filter((profile) => profile.scopeIds.includes(space.scopeId))
              .map((profile) => profile.name),
            ...(space.host && { host: space.host.name }),
          }));
        },
        workspaces: async () =>
          Promise.all(
            (await workspaces.list()).map(async (profile) => {
              const status = await you.status(profile.id).catch(() => undefined);
              return {
                id: profile.id,
                name: profile.name,
                scopeIds: profile.scopeIds,
                iroriAgentReady: status?.state === 'ready',
              };
            }),
          ),
        iroriAgent: async () => (await you.load()).id,
        isIroriAgent: (scopeId) => !!you.rootOf(scopeId),
        isVault: (scopeId) => listed().some((space) => space.scopeId === scopeId),
        ...remoteControlAgents(agents, remote, canStartAgent),
        modelFor: async (scopeId, agent) => {
          const saved = await settings.read();
          if (you.rootOf(scopeId)) {
            const model = saved.yourAi.models[agent];
            const effort = saved.yourAi.efforts?.[agent];
            return { ...(model && { model }), ...(effort && { effort }) };
          }
          return vaultModelFor(saved.vaultModels, scopeId, agent);
        },
        // Found as the window finds a path in a reply, among the listed vaults.
        image: async (scopeId, src, workspaceId) => {
          const written = writtenPath(src, 'href');
          if (!written || !imageMimeType(written.path)) return undefined;
          const found = await agentPaths
            .locate(
              { path: written.path, from: scopeId, ...(workspaceId && { workspaceId }) },
              // A host that is not connected is not connected to for a picture.
              true,
            )
            .catch(() => []);
          if (found.length !== 1) return undefined;
          const [{ scopeId: where, path: name }] = found;
          const bytes = remote.has(where)
            ? await remote.forward<Uint8Array>(where, 'viewerBytes', [where, name])
            : await readViewerBytes(await files.resolve(where, name), name);
          return phoneImage(bytes, name, redrawImage);
        },
        locate: async (scopeId, written, workspaceId) => {
          const found = await agentPaths.locate(
            { path: written, from: scopeId, ...(workspaceId && { workspaceId }) },
            true,
          );
          return found.length === 1 ? found[0] : undefined;
        },
        fileState: async (scopeId, name) => {
          if (remote.has(scopeId)) return {};
          try {
            const state = await stat(await files.resolveOpen(scopeId, name));
            return state.isFile()
              ? { size: state.size, changedAt: state.mtime.toISOString() }
              : undefined;
          } catch {
            return undefined;
          }
        },
        file: (scopeId, name, view) =>
          phoneFile(
            name,
            view,
            async (beside) =>
              remote.has(scopeId)
                ? remote.forward<Uint8Array>(scopeId, 'previewBytes', [scopeId, beside])
                : readPreviewBytes(await files.resolveOpen(scopeId, beside)),
            {
              image: (bytes, name) => phoneImage(bytes, name, redrawImage),
              libraries: pageLibraries,
            },
          ),
      },
      {
        ...remoteControlEndpoints(process.env),
        onChange: () => emit({ type: 'remoteControl' }),
      },
    );
    await remoteControl
      .init()
      .catch((error) => console.warn('Remote control could not be started', String(error)));
    // Signing gh in from the window, and the device's Git author (ADR 062).
    const author = new GitAuthorStore(files.dataDir);
    const githubSignIn = new GitHubSignInService({
      github,
      author,
      open: (url) => shell.openExternal(url),
      copy: (text) => clipboard.writeText(text),
    });
    // The environment kept on the GitHub account (ADR 026).
    const environment = new EnvironmentService({
      files,
      workspaces,
      github,
      git,
      settings: { read: () => settings.read(), save: saveSettings },
      secrets,
      agentRoot: async () => (await you.load()).root,
      register: registerWatched,
      defaultParent,
      appVersion,
    });
    const entry = await realpath(path.resolve(__dirname, '../dist/index.html'));
    const icon = path.resolve(__dirname, '../assets/irori-icon.png');
    // The Dock expects a tile, which the mark alone is not.
    app.dock?.setIcon(path.resolve(__dirname, '../assets/irori-icon-mac.png'));
    async function changed<T>(scopeId: string, operation: () => Promise<T>) {
      try {
        return await operation();
      } finally {
        emit({ type: 'files', scopeId });
      }
    }
    /**
     * A change to a vault's files that adds or edits, as a save does: it goes on during
     * the vault's runs, which keep the files they work on where they are, and waits for
     * connection setup (ADR 020 D5).
     */
    function addToVault<T>(scopeId: string, refusal: string, operation: () => Promise<T>) {
      return changeFiles(() =>
        changed(scopeId, async () => {
          if (cloud.busy) throw Error(refusal);
          return operation();
        }),
      );
    }
    /**
     * A change that moves or removes a vault's files, or renames its folders: it waits
     * for the vault's runs, which would find their files gone, and for connection setup.
     */
    function changeVault<T>(scopeId: string, refusal: string, operation: () => Promise<T>) {
      return changeFiles(() =>
        changed(scopeId, async () => {
          if (agents.busy(scopeId) || cloud.busy) throw Error(refusal);
          return operation();
        }),
      );
    }
    // This process and a vault host edit knowledge and the Schema alike (ADR 085, 086):
    // what names a file moves with it.
    const {
      moveNoteCarrying,
      trashNote,
      restoreNote,
      moveKnowledgeEntry,
      vaultMoveLinks,
      copyEntry,
      saveResult,
      trashKnowledgeEntry,
      renameSchemaEntry,
      trashSchemaEntry,
      ...edits
    } = knowledgeEdits({
      files,
      search,
      knowledge,
      authorship,
      cloud,
      trash: (filename) => shell.trashItem(filename),
    });
    /** Moves a file or folder of knowledge into another vault's, once that vault's runs end. */
    async function moveToVault(
      scopeId: string,
      from: string,
      toScopeId: string,
      directory: string,
    ) {
      if (agents.working(toScopeId)) throw Error(organizing());
      return edits.moveToVault(scopeId, from, toScopeId, directory);
    }
    /** A change an agent asks for with the `irori` command, during its own run (ADR 031). */
    function agentChange<T>(scopeId: string, operation: () => Promise<T>) {
      return changeFiles(() =>
        changed(scopeId, async () => {
          if (cloud.busy || git.busy) throw Error(setupWait);
          return operation();
        }),
      );
    }
    /**
     * A Schema setting is the person's instructions, edited as a note is: it goes on
     * during runs, which read what they need when they start or when they use it, and
     * waits for Git and connection setup (ADR 020 D5).
     */
    function changeSchema<T>(scopeId: string, operation: () => Promise<T>) {
      return addToVault(
        scopeId,
        t(
          '接続の準備が終わってから Schema を変更してください。',
          'Wait for connection setup to finish before changing the Schema.',
        ),
        operation,
      );
    }
    const organizing = () =>
      t(
        '実行と接続の準備が終わってからノートを整理してください。',
        'Wait for runs and connection setup to finish before organizing notes.',
      );
    /** Refuses a change to the device's registrations while any run, connection or Git operation is under way. */
    function whenIdle(refusal: string) {
      if (agents.anyBusy || cloud.busy || git.busy) throw Error(refusal);
    }
    /**
     * Refuses a new vault while a connection or Git operation is under way. A run does
     * not hold it: a new vault is out of every run's reach, as the irori agent's own
     * `irori add` is during its run.
     */
    function whenSettled(refusal: string) {
      if (cloud.busy || git.busy) throw Error(refusal);
    }
    function changeCloud<T>(scopeId: string, operation: () => Promise<T>) {
      if (agents.busy(scopeId) || git.busy)
        throw Error(
          t(
            '実行を停止してからクラウド接続を変更してください。',
            'Stop the run before changing cloud connections.',
          ),
        );
      return changed(scopeId, operation);
    }
    /**
     * A change that leaves the vault's connected folders as its runs were given them:
     * a folder connected, connected again or chosen only adds to contents, and a
     * connection not connected is only a record. It does not wait for the runs
     * (ADR 042 D2); the service refuses one that would change a connected folder.
     */
    function addCloud<T>(scopeId: string, operation: () => Promise<T>) {
      if (git.busy)
        throw Error(
          t(
            'Git 操作が終わってから接続してください。',
            'Connect after the Git operation finishes.',
          ),
        );
      return changed(scopeId, operation);
    }
    /**
     * Takes a folder out of the vault, or changes what may be done in it: waits for the
     * vault's runs when the folder is connected, since they may have been given it.
     */
    function takeCloud<T>(scopeId: string, mountId: string, operation: () => Promise<T>) {
      if (agents.busy(scopeId) && cloud.isLinked(scopeId, mountId))
        throw Error(
          t(
            '実行中のエージェントが使っている接続です。実行が終わってから解除・変更してください。',
            'A running agent uses this connection. Disconnect or change it after the run ends.',
          ),
        );
      return addCloud(scopeId, operation);
    }
    /** `chose`: the person pressed a button that says where it opens, not just the file. */
    async function openFile(filename: string, chose = false) {
      // A program, script or shortcut would run, not open: irori shows where it is instead.
      if (await launchesProgram(filename)) {
        const shown = await dialog.showMessageBox(front(), {
          noLink: true,
          type: 'warning',
          message: t(
            'このファイルはプログラムとして実行されるおそれがあるため、irori からは開きません',
            'This file could run as a program, so irori does not open it',
          ),
          detail: shownPath(filename),
          buttons: [t('閉じる', 'Close'), t('フォルダで表示', 'Show in folder')],
          defaultId: 0,
          cancelId: 0,
        });
        if (shown.response === 1) shell.showItemInFolder(filename);
        return;
      }
      if (!chose) {
        const choice = await dialog.showMessageBox(front(), {
          noLink: true,
          type: 'question',
          message: t('外部アプリで開きますか？', 'Open in an external app?'),
          detail: shownPath(filename),
          buttons: [t('キャンセル', 'Cancel'), t('開く', 'Open')],
          defaultId: 0,
          cancelId: 0,
        });
        if (choice.response !== 1) return;
      }
      const error = await shell.openPath(filename);
      if (error) throw Error(error);
    }
    const handlers = {
      // What is read of a vault without changing it, as a vault host reads its own (ADR 061).
      ...vaultReads({ files, search, bundle, images, git, knowledge, authorship, work }),
      draftRead: (key) => drafts.read(key),
      draftWrite: (...args) => drafts.write(...args),
      checkForUpdates: () => updates.check(),
      openUpdatePage: (target) => updates.open(target, (url) => shell.openExternal(url)),
      updateState: () => updates.state(),
      installUpdate: () => updates.install(),
      cancelUpdate: () => updates.cancel(),
      restartToUpdate: async () => {
        // The same shutdown as closing the last window; the switch happens once it is agreed.
        if (!(await stop(() => updates.restart()))) return false;
        closeAll();
        return true;
      },
      moveNote: (ref, destination, links) =>
        changeVault(ref.scopeId, organizing(), () => moveNoteCarrying(ref, destination, links)),
      trashNote: (ref) => changeVault(ref.scopeId, organizing(), () => trashNote(ref)),
      // A restored note only comes back where nothing stands now.
      restoreNote: (id, trashId) =>
        addToVault(
          id,
          t(
            '接続の準備が終わってから復元してください。',
            'Wait for connection setup to finish before restoring.',
          ),
          () => restoreNote(id, trashId),
        ),
      restoreSource: async (source) => {
        const bytes = await knowledge.bytes(source);
        const choice = await dialog.showSaveDialog(front(), {
          title: t('保持版を別ファイルに復元', 'Restore the kept copy to another file'),
          defaultPath: path.basename(source.path),
        });
        if (choice.canceled || !choice.filePath) return;
        await writeExclusive(choice.filePath, bytes, 0o600).catch((error) => {
          throw namedError(error);
        });
      },
      sourceText: (source) => knowledge.sourceText(source),
      locateSource: (source) => knowledge.locate(source),
      rebindSource: (source, next) => changeFiles(() => knowledge.rebind(source, next)),
      registerArtifact: (source, runId) => changeFiles(() => knowledge.artifact(source, runId)),
      // Validation runs at the boundary; the host checks the address again
      // rather than trusting that it did.
      openUrl: async (url) => {
        const address = webAddress(url);
        if (!address)
          throw Error(
            t(
              'http または https のリンクだけを開けます。',
              'Only http or https links can be opened.',
            ),
          );
        await shell.openExternal(address.href);
      },
      deviceSettings: () => settings.read(),
      saveDeviceSettings: (patch) => saveSettings(patch),
      resetPanelSizes: async () => {
        await saveSettings({}, 'resetPanels');
      },
      terminalShells: () => terminals.available(),
      gitStage: (...args) => changed(gitScope(args[0]), () => git.stage(...args)),
      gitStageMany: (...args) => changed(gitScope(args[0]), () => git.stageMany(...args)),
      gitDiscard: (...args) => {
        const scope = gitScope(args[0]);
        // No window reads the file between the trash and its return; `changed` says so after.
        return changed(scope, () =>
          git
            .discard(...args, (filename) => {
              held.add(scope);
              return shell.trashItem(filename);
            })
            .finally(() => held.delete(scope)),
        );
      },
      gitCommit: (...args) => changed(gitScope(args[0]), () => git.commit(...args)),
      gitSync: (...args) =>
        changed(gitScope(args[0]), async () => {
          const before = files.list().find((space) => space.scopeId === gitScope(args[0]));
          try {
            return await git.sync(...args);
          } finally {
            // A pulled `.irori/scope.json` was taken in (ADR 028): the window reads the vaults again.
            const after = files.list().find((space) => space.scopeId === gitScope(args[0]));
            if (before && after && before !== after) emit({ type: 'vaults' });
          }
        }),
      gitResolve: (...args) => changed(gitScope(args[0]), () => git.resolve(...args)),
      gitSubmoduleAdd: (...args) => changed(args[0], () => git.addSubmodule(...args)),
      gitSubmoduleInit: (...args) => changed(args[0], () => git.initSubmodules(...args)),
      gitClone: (input) => git.clone(input),
      gitCancelClone: async (input) => git.cancelClone(input),
      gitRemoteBranches: (url) => git.remoteBranches(url),
      gitSwitchBranch: (...args) =>
        changed(gitScope(args[0]), async () => {
          const before = files.list().find((space) => space.scopeId === gitScope(args[0]));
          try {
            return await git.switchBranch(...args);
          } finally {
            // A switched `.irori/scope.json` was taken in: the window reads the vaults again.
            const after = files.list().find((space) => space.scopeId === gitScope(args[0]));
            if (before && after && before !== after) emit({ type: 'vaults' });
          }
        }),
      gitInit: (id) => changed(id, () => git.init(id)),
      gitRemoveLock: (...args) => changed(gitScope(args[0]), () => git.removeLock(...args)),
      githubAccount: () => git.githubAccount(),
      githubStatus: () => githubSignIn.status(),
      githubRepositories: () => github.repositories(),
      startGitHubSignIn: () => githubSignIn.start(),
      openGitHubSignIn: () => githubSignIn.open(),
      finishGitHubSignIn: () => githubSignIn.finish(),
      cancelGitHubSignIn: () => githubSignIn.cancel(),
      gitAuthor: () => githubSignIn.author(),
      saveGitAuthor: (identity) => githubSignIn.saveAuthor(identity),
      gitIdentity: (target) => git.identity(target),
      // A vault here carries this device's author, which the settings change (ADR 062).
      saveHostGitAuthor: async () => {
        throw Error(
          t(
            'この vault はこのコンピューターにあります。作成者は設定で変更してください。',
            'This vault is on this computer. Change its author in the settings.',
          ),
        );
      },
      environment: () => environment.state(),
      saveEnvironment: (passphrase) => environment.save(passphrase),
      restoreEnvironment: async (input) => {
        whenIdle(
          t(
            '実行中の処理が終わってから環境を復元してください。',
            'Restore the environment after the running operations finish.',
          ),
        );
        const result = await environment.restore(input);
        emit({ type: 'vaults' });
        return result;
      },
      gitPublish: (...args) => changed(args[0], () => git.publish(...args)),
      gitOpenRepository: async (id) => {
        await shell.openExternal(await git.repositoryURL(id));
      },
      repositories: async (folder) => {
        const [repository, vault] = await Promise.all([
          inspectRepository(folder),
          files.declared(folder),
        ]);
        return vault ? { ...repository, vault } : repository;
      },
      workspaces: () => workspaces.list(),
      saveWorkspace: (...args) => workspaces.save(...args),
      saveWorkspaceGroups: (...args) => workspaces.saveGroups(...args),
      removeWorkspace: async (id) => {
        whenIdle(
          t(
            '操作の完了後に登録を削除してください。',
            'Remove it after the current operation finishes.',
          ),
        );
        await workspaces.remove(id);
      },
      updateIndexes: (id) =>
        changeVault(
          id,
          t(
            '実行と接続の準備が終わってから索引を更新してください。',
            'Wait for runs and connection setup to finish before updating the indexes.',
          ),
          () => bundle.update(id),
        ),
      skills: async (id) =>
        id === sharedSchemaId || you.rootOf(id)
          ? readFolderSkills(await schemaFolder(id))
          : readSkills(files, id),
      schemaSettings: (id) => schemaSettings.list(id),
      readSchemaFile: (...args) => schemaSettings.read(...args),
      skillFiles: (...args) => schemaSettings.skillFiles(...args),
      writeSchemaFile: (id, rel, text, expected) =>
        changeSchema(id, () => schemaSettings.write(id, rel, text, expected)),
      moveSkill: (id, ...args) => changeSchema(id, () => schemaSettings.moveSkill(id, ...args)),
      cloudConnections: (id) => cloud.connections(id),
      connectCloud: (...args) => addCloud(args[0], () => cloud.connect(...args)),
      disconnectCloud: (...args) => takeCloud(args[0], args[1], () => cloud.disconnect(...args)),
      renameCloud: (...args) => addCloud(args[0], () => cloud.edit(...args)),
      removeCloud: (...args) => addCloud(args[0], () => cloud.edit(...args)),
      contentsStrays: (id) => cloud.strays(id),
      adoptStray: (...args) => addCloud(args[0], () => cloud.adoptStray(...args)),
      removeStray: (...args) => changeCloud(args[0], () => cloud.removeStray(...args)),
      setCloudAccess: (...args) => takeCloud(args[0], args[1], () => cloud.setAccess(...args)),
      openCloudFolder: async (...args) => {
        const error = await shell.openPath(await cloud.folder(...args));
        if (error) throw Error(error);
      },
      createCloudNote: (scopeId, directory, name) =>
        changeFiles(() => changed(scopeId, () => cloud.createNote(scopeId, directory, name))),
      createEntry: (scopeId, directory, entry) =>
        changeFiles(() =>
          changed(scopeId, () =>
            classify(files.get(scopeId), directory) === 'contents' &&
            !isNewRootSchemaFile(directory, entry)
              ? cloud.createEntry(scopeId, directory, entry)
              : files.createEntry(scopeId, directory, entry),
          ),
        ),
      appendEntry: (upload, bytes) => changeFiles(() => appendUpload(upload, bytes)),
      discardEntry: (upload) => discardUpload(upload),
      moveEntry: (scopeId, from, to) =>
        ownContents(files.get(scopeId), from)
          ? // The vault's own files wait for its runs, as knowledge does (ADR 071).
            changeVault(scopeId, organizing(), async () => ({
              entry: await cloud.moveEntry(scopeId, from, to),
            }))
          : classify(files.get(scopeId), from) === 'contents'
            ? changeFiles(() =>
                changed(scopeId, async () => ({
                  entry: await cloud.moveEntry(scopeId, from, to),
                })),
              )
            : classify(files.get(scopeId), from) === 'schema'
              ? changeVault(scopeId, organizing(), () => renameSchemaEntry(scopeId, from, to))
              : changeVault(scopeId, organizing(), () => moveKnowledgeEntry(scopeId, from, to)),
      copyEntry: (scopeId, from, toScopeId, directory) =>
        changeFiles(() => changed(toScopeId, () => copyEntry(scopeId, from, toScopeId, directory))),
      trashEntry: (scopeId, target) =>
        ownContents(files.get(scopeId), target)
          ? changeVault(scopeId, organizing(), () => cloud.deleteEntry(scopeId, target))
          : classify(files.get(scopeId), target) === 'contents'
            ? changeFiles(() => changed(scopeId, () => cloud.deleteEntry(scopeId, target)))
            : classify(files.get(scopeId), target) === 'schema'
              ? changeVault(scopeId, organizing(), () => trashSchemaEntry(scopeId, target))
              : changeVault(scopeId, organizing(), () => trashKnowledgeEntry(scopeId, target)),
      vaultMoveLinks: (scopeId, target) => vaultMoveLinks(scopeId, target),
      moveToVault: (scopeId, from, toScopeId, directory) =>
        changeVault(scopeId, organizing(), () =>
          changed(toScopeId, () => moveToVault(scopeId, from, toScopeId, directory)),
        ),
      copyEntryPath: async (scopeId, target, absolute, from) => {
        const parts = safeRelativeParts(target);
        // The shared Schema and the irori agent's keep their files outside any vault.
        const root = (await schemaFolder(scopeId)).root;
        const text = absolute
          ? path.join(root, ...parts)
          : relativeDestination(from ?? '', parts.join('/'), '');
        clipboard.writeText(text);
        return text;
      },
      revealEntry: async (scopeId, target) =>
        shell.showItemInFolder(
          scopeId === sharedSchemaId || you.rootOf(scopeId)
            ? await resolveWithin((await schemaFolder(scopeId)).root, target)
            : await files.resolve(scopeId, target, true),
        ),
      // What VS Code offers for a remote file: a copy into a folder of this computer.
      downloadEntry: async (scopeId, target) => {
        const chosen = await dialog.showOpenDialog(front(), {
          title: t('ダウンロード先のフォルダ', 'Download to'),
          buttonLabel: t('ここにダウンロード', 'Download here'),
          properties: ['openDirectory', 'createDirectory'],
        });
        const folder = chosen.canceled ? undefined : chosen.filePaths[0];
        if (!folder) return null;
        const made = await writeCopy(await copySourceOf(scopeId, target), intoThisComputer, folder);
        shell.showItemInFolder(made.path);
        return made.path;
      },
      addLocalFolder: (input) => addCloud(input.scopeId, () => cloud.addLocal(input)),
      addRepository: (input) => addCloud(input.scopeId, () => cloud.addRepository(input)),
      cloneRepository: (...args) => addCloud(args[0], () => cloud.cloneRepository(...args)),
      updateRepository: (...args) => changeCloud(args[0], () => cloud.updateRepository(...args)),
      repositoryBranches: (...args) => cloud.repositoryBranches(...args),
      switchRepositoryBranch: (...args) =>
        changeCloud(args[0], () => cloud.switchRepositoryBranch(...args)),
      bindLocalFolder: (...args) => addCloud(args[0], () => cloud.bindLocal(...args)),
      spaces: () => [...files.list(), ...remote.list()],
      unavailableVaults: () =>
        files.unavailable().map((item) => ({ ...item, root: homeShortened(item.root) })),
      retryVault: (scopeId) =>
        changeFiles(async () => {
          const space = await files.retry(scopeId);
          watch(space);
          void cloud.connectAll(space.scopeId).catch(() => false);
          return space;
        }),
      remoteHosts: () => remote.hosts(),
      answerRemoteHost: (hostId, questionId, answer) => remote.answer(hostId, questionId, answer),
      sshConfigHosts: () => readSshConfigHosts(),
      saveRemoteHost: (input) => remote.saveHost(input),
      removeRemoteHost: (id) => remote.removeHost(id),
      connectRemoteHost: (id) => remote.connect(id),
      remoteFolders: (hostId, folder) => remote.folders(hostId, folder),
      registerRemote: (hostId, root, name, category, layers) =>
        remote.register(hostId, root, name, category, layers),
      setWorkFolder: async (scopeId, folder) => {
        const chosen = await work.choose(scopeId, folder);
        emit({ type: 'files', scopeId });
        return chosen;
      },
      openWorkFolder: async (scopeId) => {
        const error = await shell.openPath(await work.prepare(scopeId));
        if (error) throw Error(error);
      },
      chooseFolder: async () => {
        const choice = await dialog.showOpenDialog(front(), {
          properties: ['openDirectory', 'createDirectory'],
          title: t('KBフォルダを選択', 'Choose a KB folder'),
        });
        return choice.canceled ? null : choice.filePaths[0];
      },
      setupCheck: async () => {
        // Git installed while irori runs is found on Windows too (Check again).
        await refreshSearchPath(true);
        return { git: await gitInstalled(files.dataDir), parent: await defaultParent() };
      },
      prepareSetupFolder: async () => {
        const parent = await defaultParent();
        await mkdir(parent, { recursive: true });
        return parent;
      },
      // A parent that is not there, or cannot be read, holds nothing: making the folder says so.
      freeFolder: (parent, name) => freeName(parent, name, true).catch(() => name),
      register: async (root, name, category, layers) => {
        whenSettled(
          t(
            '実行中の処理を止めてから登録してください。',
            'Stop ongoing operations before registering a space.',
          ),
        );
        const inspection = await inspectRepository(root);
        if (inspection.kind === 'unavailable') throw Error(inspection.detail);
        return registerWatched(root, name, category, layers);
      },
      createSpace: async (input) => {
        whenSettled(
          t(
            '実行中の処理の完了後に作成してください。',
            'Create it after the operation in progress finishes.',
          ),
        );
        const root = await git.create(input);
        let space: Space;
        try {
          space = await changeFiles(() =>
            files.register(root, input.name, input.category, input.layers),
          );
        } catch (error) {
          await git.abandon(root);
          throw error;
        }
        watch(space);
        // A vault made without Git has no first commit to make (ADR 080).
        if (input.git === false) return { space };
        return { space, notice: await git.firstCommit(space.scopeId) };
      },
      // A run keeps what it was told of the vault, but its folders stay until it ends.
      saveVaultSettings: (scopeId, change) => {
        const save = async () => {
          const before = files.get(scopeId);
          let saved: VaultSettingsSaved | undefined;
          try {
            saved = await saveVaultSettings(
              { files, cloud, knowledge, authorship },
              scopeId,
              change,
            );
            return saved;
          } finally {
            // What a refused save could not put back: the window reads the vaults again.
            if (!(saved && 'space' in saved) && files.get(scopeId) !== before)
              emit({ type: 'vaults' });
          }
        };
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
      removeSpace: async (scopeId, trash) => {
        if (agents.busy(scopeId) || cloud.busy || git.busy || routines.busy)
          throw Error(
            t(
              '実行・Git 操作・接続が終わってから vault を削除してください。',
              'Remove the vault after the run, Git operation and connection finish.',
            ),
          );
        await removeVault(scopeId, trash);
      },
      saveImage: (...args) => changeFiles(() => images.save(...args)),
      save: (doc, waiting, known) =>
        changeFiles(async () => {
          // The bytes this save replaces: only the lines it introduces are the
          // person's, since the file already carried the rest.
          const before = await files.read(doc.scopeId, doc.path).catch(() => undefined);
          const saved = await files.save(doc, 'editor', waiting, known);
          agents.personSaved(saved.scopeId, saved.path);
          // The save does not wait on it: the store orders its own reads, so the
          // editor's next request sees this observation either way.
          // A connected folder's file is outside the KB's Git history: no authorship record.
          if (before?.hash === doc.hash && !saved.cloud)
            void authorship
              .observe({ scopeId: saved.scopeId, path: saved.path }, saved.text, before.text)
              .catch(() => {});
          return saved;
        }),
      draft: (...args) => files.draft(...args),
      createNote: (id, name, directory, type) =>
        changeFiles(async () => {
          const folder = directory ?? (await noteDirectory(files, id));
          return type
            ? createTypedNote(files, git, id, name, folder, type)
            : files.createNote(id, name, folder);
        }),
      dailyNote: (id) => changeFiles(() => openDailyNote(files, id)),
      openExternal: async (scopeId, rel, chose) => {
        const filename = await files.resolve(scopeId, rel);
        await openFile(filename, chose);
      },
      addNoteComment: (id, p, comment) =>
        changeFiles(() => addNoteComment(files, git, id, p, comment)),
      removeNoteComment: (id, p, commentId) =>
        changeFiles(() => removeNoteComment(files, id, p, commentId)),
      agents: () => agents.available(),
      // The settings opened: each CLI is asked about its account again.
      providers: () => providers.list(true),
      installProvider: (agent) => providers.install(agent),
      updateProvider: (agent) => providers.update(agent),
      signInProvider: (agent, account) => providers.signIn(agent, account),
      stopProviderSignIn: (agent) => providers.stop(agent),
      signOutProvider: (agent, account) => providers.signOut(agent, account),
      providerAccounts: () => providers.accountNames(),
      addProviderAccount: (agent, name) => providers.addAccount(agent, name),
      renameProviderAccount: (agent, account, name) =>
        providers.renameAccount(agent, account, name),
      removeProviderAccount: (agent, account) => providers.removeAccount(agent, account),
      agentModels: (agent, account) => agents.models(agent, account),
      agentCommands: (scopeId, agent, account) => agents.commands(scopeId, agent, account),
      agentConversations: (scopeId, workspaceId) => agents.conversationList(scopeId, workspaceId),
      agentConversation: (...args) => agents.conversation(...args),
      createConversation: (...args) => agents.createConversation(...args),
      homeSessions: async (scopeId) => {
        const own = await agents.homeSessions(scopeId);
        if (scopeId) return own;
        const there = await Promise.all(
          remote
            .list()
            .filter((vault) => remote.connected(vault.scopeId))
            .map((vault) =>
              remote
                .agent<HomeSessions>('homeSessions', [vault.scopeId])
                .then(async ({ sessions, tasks }) => ({
                  sessions,
                  tasks: await agents.withOwnSessions(tasks),
                  scopeId: vault.scopeId,
                }))
                // A host that went away meanwhile: its vault comes back with the connection.
                .catch(() => undefined),
            ),
        );
        for (const vault of there) {
          if (!vault) continue;
          own.sessions.push(...vault.sessions);
          // A host's copy of a Sandbox of this device is that task, listed above.
          for (const task of vault.tasks)
            if (!own.tasks.some((known) => known.id === task.id))
              own.tasks.push({ ...task, scopeId: vault.scopeId });
        }
        return own;
      },
      agentTasks: (scopeId, workspaceId) =>
        agents.listedTasks(agents.taskList(scopeId, workspaceId)),
      createTaskConversation: (...args) => agents.createTaskConversation(...args),
      joinTask: (...args) => agents.joinTask(...args),
      renameTask: (...args) => agents.renameTask(...args),
      taskSandbox: (...args) => agents.taskSandbox(...args),
      taskFileBytes: (...args) => agents.taskFileBytes(...args),
      takeOut: (...args) => agents.takeOut(...args),
      proposeDestinations: (...args) => agents.proposeDestinations(...args),
      extendTask: (...args) => agents.extendTask(...args),
      deleteSandbox: (...args) => agents.deleteSandbox(...args),
      closeTask: (...args) => agents.closeTask(...args),
      taskLog: (...args) => agents.taskLog(...args),
      sandboxDays: () => agents.sandboxDays(),
      chooseSandboxDays: async (days) => {
        const chosen = await agents.chooseSandboxDays(days);
        void remote.keepSandboxes();
        return chosen;
      },
      openTaskLog: async (...args) => {
        const { file } = await agents.taskLog(...args);
        if (!file) throw Error(t('ログはまだありません。', 'There is no log yet.'));
        const error = await shell.openPath(file);
        if (error) throw Error(error);
      },
      logsFolder: () => logsFolder(),
      chooseLogsFolder: async (usual) => {
        if (usual) await agents.workLog.move();
        else {
          const choice = await dialog.showOpenDialog(front(), {
            defaultPath: await agents.workLog.folder(),
            properties: ['openDirectory', 'createDirectory'],
            title: t('ログのフォルダを選択', 'Choose a folder for the logs'),
          });
          if (choice.canceled || !choice.filePaths[0]) return null;
          await agents.workLog.move(choice.filePaths[0]);
        }
        return logsFolder();
      },
      externalConnections: async () => external().connections(),
      createExternalConnection: (input) => external().createConnection(input),
      revokeExternalConnection: (id) => external().revokeConnection(id),
      externalJobs: async () => external().jobs(),
      remoteControl: async () => remoteControl!.status(),
      setRemoteControl: (input) => remoteControl!.configure(input),
      pairRemoteDevice: async () => remoteControl!.pair(),
      cancelRemotePairing: async () => remoteControl!.cancelPairing(),
      revokeRemoteDevice: (id) => remoteControl!.revoke(id),
      renameConversation: (...args) => agents.renameConversation(...args),
      pinConversation: (...args) => agents.pinConversation(...args),
      archiveConversation: (...args) => agents.archiveConversation(...args),
      setConversationClosed: (...args) => agents.setConversationClosed(...args),
      trashConversation: (...args) => agents.trashConversation(...args),
      deleteConversation: (id) => agents.deleteConversation(id),
      queueAgentMessage: (input) => agents.queueMessage(input),
      removeQueuedMessage: (...args) => agents.removeQueued(...args),
      stopSubSession: (task) => agents.stopSubSession(task),
      startNextQueued: (scopeId, conversationId, workspaceId, follows) =>
        agents.startNextQueued(scopeId, conversationId, canStartAgent, workspaceId, follows),
      sendQueuedNow: (scopeId, conversationId, queuedId, workspaceId) =>
        agents.sendNow(scopeId, conversationId, queuedId, canStartAgent, workspaceId),
      rewindConversation: (...args) => agents.rewind(...args),
      forkConversation: (...args) => agents.fork(...args),
      runFiles: (...args) => agents.runFiles(...args),
      putRunFiles: (...args) =>
        changeFiles(async () => {
          if (cloud.busy) throw Error(setupWait);
          await agents.putRunFiles(...args, (scopeId) => emit({ type: 'files', scopeId }));
        }),
      iroriAgentFolder: async (workspaceId) => {
        await you.load();
        return you.folderOf(workspaceId);
      },
      openIroriAgentFolder: async (workspaceId) => {
        await you.load();
        const folder = you.folderOf(workspaceId).path;
        await mkdir(folder, { recursive: true });
        const error = await shell.openPath(folder);
        if (error) throw Error(error);
      },
      agentPathRoots: (workspaceId) => agentPaths.roots(workspaceId),
      locateAgentPath: (query) => agentPaths.locate(query),
      yourAi: () => you.status(),
      yourAiEntries: (rel) => you.entries(rel),
      yourAiRead: (rel) => you.read(rel),
      yourAiBrains: async (scopeIds) => {
        const elsewhere = remote.list();
        const names = brainAgentNames([...files.list(), ...elsewhere]);
        return scopeIds.map((scopeId) => {
          const far = elsewhere.find((vault) => vault.scopeId === scopeId);
          const brain = far ?? files.get(scopeId);
          return {
            scopeId: brain.scopeId,
            name: brain.name,
            category: brain.category,
            agent: names.get(brain.scopeId)!,
            root: brain.root,
            ...(far && { host: far.host.name }),
          };
        });
      },
      start: (input) => {
        canStartAgent();
        return agents.startAccepted(input);
      },
      routines: (workspaceId) => routines.list(workspaceId),
      createRoutine: (owner, name, text) => routines.create(owner, name, text),
      routineSource: (ref) => routines.source(ref),
      revealRoutine: async (ref) => {
        const error = await shell.openPath(await routines.folder(ref));
        if (error) throw Error(error);
      },
      deleteRoutine: (ref) => routines.remove(ref, (folder) => shell.trashItem(folder)),
      saveRoutineSource: (ref, text, version) => routines.saveSource(ref, text, version),
      reviewRoutine: (ref) => routines.review(ref),
      runRoutine: (ref, input) => routines.run(ref, input),
      stopRoutine: (ref) => routines.stop(ref),
      closeRoutineRun: (ref, id) => routines.close(ref, id),
      routineRuns: (ref) => routines.runs(ref),
      installPython: async () => {
        await python.install();
      },
      secrets: () => secrets.list(),
      setSecret: (name, value) => secrets.set(name, value),
      deleteSecret: (name) => secrets.delete(name),
      cancel: (scopeId, conversationId) => agents.cancel(scopeId, conversationId),
      // What a run on an SSH host asks is answered there, whoever started it (ADR 061).
      respond: (...args) =>
        remote.asks(args[0]) ? remote.respond(...args) : agents.respond(...args),
      stageAttachment: (name, bytes) => agents.attachments.stage(name, bytes),
      discardAttachment: (id) => agents.attachments.discard(id),
      attachmentImage: async (id, scopeId) =>
        (await agents.attachments.image(id)) ??
        (scopeId && remote.has(scopeId) ? remote.attachmentImage(scopeId, id) : null),
      attachmentHere: (id) => agents.attachments.here(id),
      openAttachment: async (id, chose) => openFile(await agents.attachments.opened(id), chose),
      // The field to type into has the focus already; the system's dictation types there.
      dictate: () => startDictation(),
    } satisfies Omit<HostHandlers, WindowMethod>;
    type WindowMethod =
      | 'showWorkspace'
      | 'setIroriAgentFolder'
      | 'createYourAi'
      | 'addYourAiSkills'
      | 'openTerminal'
      | 'writeTerminal'
      | 'resizeTerminal'
      | 'acknowledgeTerminal'
      | 'closeTerminal'
      | 'windowTabs'
      | 'otherWindows'
      | 'moveTab'
      | 'movedTab'
      | 'dragTab'
      | 'showMenu'
      | 'pasteText'
      | 'shownFile'
      | 'htmlPreview'
      | 'htmlPreviewWrote'
      | 'closeHtmlPreview'
      | 'pageKeyboard'
      | 'pageTurn'
      | 'captureWebPage'
      | 'allowWebPage'
      | 'clearWebData';
    /**
     * For a vault on an SSH host (ADR 061), what this device answers itself. Its
     * reads go to its host (`forwardedReads`), and anything else waits for a later
     * version and is refused in words the window shows.
     */
    const hosted: Partial<HostHandlers> = {
      // Asked for whatever is on show, which starts no login.
      runFiles: async (...args) =>
        remote.connected(args[0]) ? remote.agent<RunFile[]>('runFiles', args) : [],
      // Its settings change there; this device's record of it follows (ADR 086).
      saveVaultSettings: async (scopeId, change) => {
        const reload = () => remote.reload(scopeId);
        const saved = await remote
          .forward<VaultSettingsSaved>(scopeId, 'saveVaultSettings', [scopeId, change])
          .catch(async (error) => {
            await reload().catch(() => {});
            throw error;
          });
        if ('space' in saved) return { ...saved, space: await reload() };
        // What a refused save could not put back is shown as it is there.
        await reload().catch(() => {});
        return saved;
      },
      // Its Git runs there, with the host's configuration and credentials (ADR 087). A
      // pulled or merged `.irori/scope.json` is taken in there, and this device's record
      // of the vault follows, as it does here.
      gitSync: async (...args) => {
        const scopeId = gitScope(args[0]);
        try {
          return await remote.forward<GitStatus>(scopeId, 'gitSync', args);
        } finally {
          if (args[1] === 'pull' || args[1] === 'merge')
            await remote.reload(scopeId).catch(() => {});
        }
      },
      gitSwitchBranch: async (...args) => {
        const scopeId = gitScope(args[0]);
        try {
          return await remote.forward<GitStatus>(scopeId, 'gitSwitchBranch', args);
        } finally {
          await remote.reload(scopeId).catch(() => {});
        }
      },
      // Its repository on GitHub, as the host's Git names it, opens here.
      gitOpenRepository: async (target) => {
        const status = await remote.forward<GitStatus>(gitScope(target), 'gitStatus', [target]);
        const repository = status.remote?.repository;
        if (!repository || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository))
          throw Error(
            t(
              'GitHub のリポジトリ URL を確認できません。',
              'Could not determine the GitHub repository URL.',
            ),
          );
        await shell.openExternal(`https://github.com/${repository}`);
      },
      // A file brought in from this device is written there piece by piece (ADR 084).
      createEntry: async (scopeId, directory, entry) => {
        const made = await remote.forward<Entry>(scopeId, 'createEntry', [
          scopeId,
          directory,
          entry,
        ]);
        if (made.upload && entry.kind === 'file')
          uploadsThere.set(made.upload, {
            scopeId,
            left: (entry.size ?? entry.bytes?.length ?? 0) - (entry.bytes?.length ?? 0),
          });
        return made;
      },
      // Drafts are this device's, wherever the vault is.
      draftRead: handlers.draftRead,
      draftWrite: handlers.draftWrite,
      // Its own agent runs on its host (ADR 061, amended 0.2.79), and a file the person
      // attached on this device goes there first, under the same id.
      queueAgentMessage: async (input) =>
        remote.agent('queueAgentMessage', [await carryAttachments(input)]),
      start: async (input) => remote.agent('start', [await carryAttachments(input)]),
      // A file of such a vault opens in its application on this device as a copy fetched
      // from the host, read-only, since nothing writes it back there (ADR 084).
      openExternal: async (scopeId, rel, chose) => {
        const source = await remote.copySource(scopeId, rel);
        const { tree } = source;
        if (tree.directory) throw Error(t('ファイルを指定してください。', 'Choose a file.'));
        if (tree.size > fetchedFileLimit)
          throw Error(
            t(
              'SSH ホストのファイルをこのコンピューターで開けるのは 2 GiB までです。',
              'Files of an SSH host up to 2 GiB open on this computer.',
            ),
          );
        // A name the host gives is used here only as a name this computer can hold.
        const problem = entryNameError(tree.name);
        if (problem) throw Error(problem);
        const folder = await mkdtemp(path.join(tmpdir(), 'irori-ssh-'));
        const filename = path.join(folder, tree.name);
        try {
          const handle = await openHandle(filename, 'wx', 0o600);
          try {
            for (let start = 0; start < tree.size; start += broughtChunkBytes) {
              const length = Math.min(broughtChunkBytes, tree.size - start);
              const bytes = await source.piece('', start, length);
              if (bytes.length !== length)
                throw Error(t('ファイルの大きさが変わりました。', 'The file changed size.'));
              await handle.write(bytes);
            }
          } finally {
            await handle.close();
          }
          await chmod(filename, 0o400);
        } catch (error) {
          await rm(folder, { recursive: true, force: true }).catch(() => {});
          throw error;
        }
        await openFile(filename, chose);
      },
      // A path of such a vault is the one on its host, as an agent there or `ssh` would use it.
      copyEntryPath: async (scopeId, target, absolute, from) => {
        const parts = target.split('/').filter(Boolean);
        if (parts.some((part) => part === '.' || part === '..'))
          throw Error(t('vault の中のパスではありません。', 'Not a path inside the vault.'));
        const root = remote.list().find((vault) => vault.scopeId === scopeId)!.root;
        const text = absolute
          ? [root.replace(/\/+$/, ''), ...parts].join('/')
          : relativeDestination(from ?? '', parts.join('/'), '');
        clipboard.writeText(text);
        return text;
      },
      // Off this device's list and its workspaces; the folder on the host stays as it is.
      removeSpace: async (scopeId) => {
        await remote.unregister(scopeId);
        await terminals.closeScope(scopeId);
        await workspaces.forget(scopeId);
      },
    };
    /** The largest file of an SSH host fetched to open in its application here. */
    const fetchedFileLimit = 2 * 1024 ** 3;
    /** Files being brought into a vault on an SSH host, by their upload there, with the bytes still to come. */
    const uploadsThere = new Map<string, { scopeId: string; left: number }>();
    /** The next piece of a file brought into a vault on an SSH host, or that file given up. */
    async function uploadThere(method: 'appendEntry' | 'discardEntry', args: unknown[]) {
      const [upload, bytes] = args as [string, Uint8Array | undefined];
      const open = uploadsThere.get(upload)!;
      if (method === 'discardEntry') uploadsThere.delete(upload);
      else {
        open.left -= bytes?.length ?? 0;
        if (open.left <= 0) uploadsThere.delete(upload);
      }
      try {
        return await remote.forward(open.scopeId, method, args);
      } catch (error) {
        uploadsThere.delete(upload);
        throw error;
      }
    }
    /**
     * Copies a file or folder between two vaults one of which is on an SSH host (ADR 084).
     * Within one host the host copies it; otherwise its files cross through this device
     * piece by piece, as files brought in from the file manager do, under free names.
     */
    async function copyAcross(
      scopeId: string,
      from: string,
      toScopeId: string,
      directory: string,
    ): Promise<Entry> {
      if (remote.has(scopeId) && remote.has(toScopeId) && remote.together(scopeId, toScopeId))
        return remote.forward(toScopeId, 'copyEntry', [scopeId, from, toScopeId, directory]);
      return writeCopy(await copySourceOf(scopeId, from), copyTargetOf(toScopeId), directory);
    }
    /** The folders of a vault as a copy writes into them, wherever the vault is. */
    function copyTargetOf(toScopeId: string): CopyTarget {
      return remote.has(toScopeId)
        ? {
            create: (folder, entry) =>
              remote.forward(toScopeId, 'createEntry', [toScopeId, folder, entry]),
            append: (upload, bytes) => remote.forward(toScopeId, 'appendEntry', [upload, bytes]),
            discard: (upload) => remote.forward(toScopeId, 'discardEntry', [upload]),
          }
        : {
            create: (folder, entry) => handlers.createEntry(toScopeId, folder, entry),
            append: (upload, bytes) => handlers.appendEntry(upload, bytes),
            discard: (upload) => handlers.discardEntry(upload),
          };
    }
    /** Saves a result of a Sandbox in a vault that is on another computer than the Sandbox. */
    async function saveAcross(source: CopySource, to: ResultPlace): Promise<ResultPlace> {
      const { scopeId } = to;
      const { directory, name } = resultName(to);
      const target = copyTargetOf(scopeId);
      await makeFolders(directory, {
        there: (folder) =>
          remote.has(scopeId) ? remote.entries(scopeId, folder) : files.entries(scopeId, folder),
        make: (parent, name) => target.create(parent, { kind: 'folder', name }),
      });
      const entry = await writeCopy(
        { ...source, tree: { ...source.tree, name } },
        target,
        directory,
      );
      return { scopeId, path: entry.path };
    }
    agents.connectedFolders = async (scopeId) =>
      remote.has(scopeId) ? undefined : cloud.changeable(scopeId);
    agents.saveResult = async (source, to) =>
      remote.has(to.scopeId)
        ? saveAcross(
            {
              tree: await copiedTree(source, path.basename(source)),
              piece: (inner, offset, length) => copiedPiece(source, inner, offset, length),
            },
            to,
          )
        : changeFiles(() => changed(to.scopeId, () => saveResult(source, to)));
    /**
     * Takes a result out of a Sandbox on an SSH host: the host does it within itself, and
     * what goes to a vault elsewhere crosses through this device.
     */
    async function takeOutThere(...args: Parameters<HostHandlers['takeOut']>) {
      const [scopeId, task, file, to] = args;
      if (remote.has(to.scopeId) && remote.together(scopeId, to.scopeId))
        return remote.agent<ResultPlace>('takeOut', args);
      const { task: kept } = await remote.agent<TaskSandbox>('taskSandbox', [scopeId, task]);
      if (!kept.path)
        throw Error(
          t(
            'この Sandbox のファイルは、別のコンピューターへ取り出せません。',
            'A file of this Sandbox cannot be taken out to another computer.',
          ),
        );
      const source = digestedSource(await remote.copySource(scopeId, `${kept.path}/${file}`));
      const saved = await saveAcross(source, to);
      await remote.tookOut(scopeId, task, file, saved, source.digest());
      return saved;
    }
    /** A file or folder of a vault's knowledge or contents as a copy reads it, wherever the vault is. */
    async function copySourceOf(scopeId: string, from: string): Promise<CopySource> {
      if (remote.has(scopeId)) return remote.copySource(scopeId, from);
      const filename = await files.copySource(scopeId, from);
      return {
        tree: await copiedTree(filename, path.posix.basename(from)),
        piece: (inner, offset, length) => copiedPiece(filename, inner, offset, length),
      };
    }
    /** A folder of this computer as a copy writes into it, under free names. */
    const intoThisComputer: CopyTarget = {
      create: async (folder, entry) => {
        const { name, upload } = await writeNewEntry(folder, entry);
        return {
          path: path.join(folder, name),
          name,
          directory: entry.kind === 'folder',
          layer: 'contents',
          note: false,
          ...(upload ? { upload } : {}),
        };
      },
      append: appendUpload,
      discard: discardUpload,
    };
    /** Sends the files an instruction for a vault on an SSH host carries to that host. */
    async function carryAttachments(input: StartRun) {
      for (const ref of input.attachments ?? [])
        await remote.attach(
          input.scopeId,
          ref,
          new Uint8Array(await readFile(await agents.attachments.path(ref))),
        );
      return input;
    }
    // What this device serves for a vault on an SSH host through its own handler: its
    // terminal is `ssh` started here (ADR 061).
    // A download is written here, read from wherever the vault is.
    // A page preview is served here; the files it refers to are read there (ADR 098).
    // The log of every task is on this device, a vault's on an SSH host too (ADR 112).
    const servedHere = new Set(['openTerminal', 'downloadEntry', 'htmlPreview', 'taskLog']);
    /** `local` with each operation that names a vault on an SSH host answered for that vault. */
    function onHosts(local: HostHandlers): HostHandlers {
      const route = (method: string, handler: (...args: unknown[]) => unknown) => {
        return (...args: unknown[]) => {
          const [first] = args;
          const scopeId =
            first && typeof first === 'object'
              ? 'scopeId' in first
                ? first.scopeId
                : 'owner' in first
                  ? first.owner
                  : first
              : first;
          // A piece of a file brought into a vault on an SSH host goes where the file is.
          if (
            (method === 'appendEntry' || method === 'discardEntry') &&
            typeof first === 'string' &&
            uploadsThere.has(first)
          )
            return uploadThere(method, args);
          // A copy between vaults crosses to or from a host through this device (ADR 084).
          if (method === 'copyEntry' && (remote.has(args[0]) || remote.has(args[2])))
            return copyAcross(...(args as Parameters<HostHandlers['copyEntry']>));
          // Knowledge moves into another vault of the same host there (ADR 085); it does not
          // cross between machines, where a copy does.
          if (method === 'moveToVault' && (remote.has(args[0]) || remote.has(args[2]))) {
            const [from, , to] = args as Parameters<HostHandlers['moveToVault']>;
            if (remote.has(from) && remote.has(to) && remote.together(from, to))
              return remote.forward(from, 'moveToVault', args);
            throw Error(
              t(
                'ナレッジは、別のコンピューターにある vault へは移動できません。コピーしてから元を削除してください。',
                'Knowledge does not move to a vault on another computer. Copy it, then delete the original.',
              ),
            );
          }
          // A conversation of a vault agent on an SSH host is kept, and changed, there.
          if (isByConversation(method) && remote.keeps(first)) return remote.agent(method, args);
          if (!remote.has(scopeId) || servedHere.has(method)) return handler(...args);
          const own = hosted[method as keyof HostHandlers] as
            ((...args: unknown[]) => unknown) | undefined;
          if (own) return own(...args);
          // Its connected folders are folders of its host, connected there (ADR 083).
          if (
            isForwardedRead(method) ||
            isForwardedConnection(method) ||
            isForwardedContents(method) ||
            isForwardedKnowledge(method) ||
            isForwardedSettings(method) ||
            isForwardedGit(method)
          )
            return remote.forward(scopeId, method, args);
          if (isForwardedAgent(method)) {
            // The name of a task whose sessions are the irori agent's is kept with them.
            if (method === 'renameTask') {
              const [vault, task, title] = args as [string, string, string];
              return agents
                .renameKept(vault, task, title)
                .then((kept) => (kept ? undefined : remote.agent(method, args)));
            }
            // A task of the irori agent's sessions is kept here, and its files with it: the
            // host holds their copy.
            if (isTaskChange(method)) {
              const [vault, task] = args as [string, string];
              const there = () =>
                method === 'takeOut'
                  ? takeOutThere(...(args as Parameters<HostHandlers['takeOut']>))
                  : method === 'taskSandbox'
                    ? remote.agent(method, args).then((value) => agents.withOwnTask(value))
                    : remote.agent(method, args);
              return agents
                .keepsTask(vault, task)
                .then((kept) => (kept ? handler(...args) : there()));
            }
            const answer = remote.agent(method, args);
            // The irori agent's sessions of a task on an SSH host are kept on this device.
            return method === 'agentTasks'
              ? agents.listedTasks(answer.then((tasks) => agents.withOwnSessions(tasks)))
              : answer;
          }
          throw Error(RemoteHosts.notYet());
        };
      };
      return Object.fromEntries(
        Object.entries(local).map(([method, handler]) => [
          method,
          route(method, handler as (...args: unknown[]) => unknown),
        ]),
      ) as HostHandlers;
    }
    /** Each window has its own active workspace and terminals (ADR 044, 051). */
    type WindowDispatch = (method: unknown, args: unknown[]) => unknown;
    /** The page previews' frames, served by `irori-preview:` (ADR 098, 105). */
    /** Which drawn page of each window the keys go to, by the window's web contents. */
    const typings = new Map<number, PageTyping>();
    const htmlPreviews = new HtmlPreviews(pageLibraries, endPage);
    const previewRead: PreviewRead = async (owner, scopeId, file) => {
      const window = [...windows].find(
        (open) => !open.isDestroyed() && open.webContents.id === owner,
      );
      if (!window) throw Error('The preview has no window');
      // Drawing a page never starts a login: a vault's host is read once connected.
      if (remote.has(scopeId) && !remote.connected(scopeId)) throw Error('Not connected');
      return (await dispatchFor(window)('previewBytes', [scopeId, file])) as Uint8Array;
    };
    // Which request loads a frame's document is known here, and no page can claim it: what
    // its own requests carry under this name is taken off.
    const documentHeader = 'x-irori-document';
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: [`${previewScheme}://*/*`] },
      (details, done) => {
        const requestHeaders = Object.fromEntries(
          Object.entries(details.requestHeaders).filter(
            ([name]) => name.toLowerCase() !== documentHeader,
          ),
        );
        if (details.resourceType === 'subFrame') requestHeaders[documentHeader] = '1';
        done({ requestHeaders });
      },
    );
    watchPages(
      () => htmlPreviews.any,
      (token) => emit({ type: 'pageEnded', token }),
    );
    protocol.handle(previewScheme, async (request) => {
      const document = request.headers.has(documentHeader);
      const response = await htmlPreviews.respond(request.url, previewRead, document);
      // The page itself, not what it draws inside from a library's address under it.
      const { hostname } = new URL(request.url);
      if (document && response.ok && !hostname.includes('.')) pageDrawn(hostname);
      return response;
    });
    const dispatchers = new WeakMap<BrowserWindow, WindowDispatch>();
    function dispatchFor(window: BrowserWindow) {
      const existing = dispatchers.get(window);
      if (existing) return existing;
      let workspace: string | undefined;
      const changeFolder = async <T>(workspaceId: string | undefined, change: Promise<T>) => {
        const result = await change;
        if (workspaceId)
          for (const other of windows)
            if (other !== window) emit({ type: 'iroriAgentFolder', workspaceId }, other);
        return result;
      };
      const ownTerminal = (terminal: string) => {
        if (terminalOwners.get(terminal) !== window)
          throw Error(
            t('このウィンドウのターミナルではありません。', 'Not a terminal of this window.'),
          );
        return terminal;
      };
      const id = window.webContents.id;
      const elsewhere = (workspace: Awaited<ReturnType<WorkspaceService['save']>>) => {
        for (const other of windows)
          if (other !== window) emit({ type: 'vaults', workspace }, other);
        return workspace;
      };
      const own = onHosts({
        ...handlers,
        showWorkspace: (id) => {
          workspace = id ?? undefined;
        },
        setIroriAgentFolder: (id, folder) =>
          changeFolder(
            id,
            you.choose(
              id,
              folder,
              files.list().map((space) => space.root),
            ),
          ),
        createYourAi: () => changeFolder(workspace, you.create()),
        addYourAiSkills: () => changeFolder(workspace, you.addStandardSkills()),
        openTerminal: async (...args) => {
          const session = await terminals.open(...args);
          terminalOwners.set(session.id, window);
          return session;
        },
        // A terminal is driven only from the window that opened it.
        writeTerminal: (id, data) => terminals.write(ownTerminal(id), data),
        resizeTerminal: (id, cols, rows) => terminals.resize(ownTerminal(id), cols, rows),
        acknowledgeTerminal: (id, bytes) => terminals.acknowledge(ownTerminal(id), bytes),
        closeTerminal: (id) => terminals.close(ownTerminal(id)),
        windowTabs: (open) => {
          tabs.set(id, open);
          const coming = arriving.get(id);
          if (coming && open.some((tab) => tab.id === coming.tab.id)) coming.done(true);
          for (const other of windows) if (other !== window) emit({ type: 'windows' }, other);
        },
        otherWindows: () => tabs.elsewhere(id),
        // Another window's tab of the workspace takes its new name, vaults and groups (#891).
        saveWorkspace: async (...args) => elsewhere(await handlers.saveWorkspace(...args)),
        saveWorkspaceGroups: async (...args) =>
          elsewhere(await handlers.saveWorkspaceGroups(...args)),
        // One window asks what `ssh` asks; the others show the host as waiting.
        remoteHosts: () => {
          const hosts = remote.hosts();
          const open = new Set(hosts.map((item) => item.asking?.id));
          for (const question of askedIn.keys()) if (!open.has(question)) askedIn.delete(question);
          return hosts.map((item) => {
            if (!item.asking) return item;
            let owner = askedIn.get(item.asking.id);
            if (!owner || owner.isDestroyed()) askedIn.set(item.asking.id, (owner = front()));
            if (owner === window) return item;
            const { asking: _elsewhere, ...rest } = item;
            return rest;
          });
        },
        moveTab: (tab, at) => moveTab(window, tab, at),
        movedTab: async () => {
          const coming = arriving.get(id);
          if (!coming) return undefined;
          const profile = (await workspaces.list()).find((item) => item.id === coming.tab.id);
          // A workspace removed on the way is not shown; its tab stays where it was.
          if (!profile) coming.done(false);
          return profile && { profile, place: coming.tab.place, x: coming.x };
        },
        dragTab: (drag) => {
          const over = drag && tabsAt(window, drag.at);
          hover(window, over && { window: over, name: drag.name, x: across(over, drag.at) });
        },
        showMenu: (x, y) => {
          Menu.getApplicationMenu()?.popup({ window, x, y });
        },
        pasteText: () => window.webContents.paste(),
        // A picture or page a reply shows unasked (ADR 105): no login is started for it.
        shownFile: async ({ read, ...query }) => {
          const found = await agentPaths.shown(query);
          if (found.state !== 'found' || !read) return found;
          // The host was connected when the file was found; the read goes right after.
          if (remote.has(found.scopeId)) {
            if (!remote.connected(found.scopeId)) return { state: 'none' };
          } else if (
            (await stat(await files.resolve(found.scopeId, found.path))).size > shownPictureLimit
          )
            return found;
          const bytes = await own.viewerBytes(found.scopeId, found.path);
          return bytes.length > shownPictureLimit ? found : { ...found, bytes };
        },
        htmlPreview: async (scopeId, file, text, slot) =>
          htmlPreviews.show(
            id,
            scopeId,
            file,
            text ?? new TextDecoder().decode(await previewRead(id, scopeId, file)),
            slot,
            previewRead,
          ),
        htmlPreviewWrote: (slot, address) => htmlPreviews.wrote(id, slot, address),
        closeHtmlPreview: (slot) => htmlPreviews.close(id, slot),
        pageKeyboard: async (page, heard, waits) =>
          typings.get(id)?.said(page ?? undefined, heard, waits),
        pageTurn: (page) => pageTurn(window.webContents, page),
        captureWebPage: (page, part) => webPages.capture(window, page, part),
        allowWebPage: async (page, reader, allowed) =>
          webPages.allow(window, page, reader, allowed),
        clearWebData: () => webPages.clear(),
      } satisfies HostHandlers);
      // Use the actual window for local and forwarded searches, irrespective of the request.
      const routedSearch = own.search;
      own.search = (scopeId, query) => routedSearch(scopeId, query, id);
      const dispatch: WindowDispatch = (method, args) =>
        you.inWorkspace(workspace, () => dispatchHost(own, method, args));
      dispatchers.set(window, dispatch);
      return dispatch;
    }
    ipcMain.handle('irori', async (event, method: unknown, ...args: unknown[]) => {
      try {
        const window = BrowserWindow.fromWebContents(event.sender);
        if (
          !window ||
          !windows.has(window) ||
          event.senderFrame !== event.sender.mainFrame ||
          !(await isAppDocument(event.senderFrame.url, entry))
        )
          throw Error('Untrusted renderer');
        return { ok: true, value: await dispatchFor(window)(method, args) };
      } catch (error) {
        // A file-system refusal names the file inside its vault, not Node's absolute path.
        return { ok: false, error: String(friendlyFsError(error, files.list())) };
      }
    });
    const stop = oneShutDown({
      windows,
      flushDraft,
      ask: (message) => dialog.showMessageBox(front(), message),
      git,
      agents,
      terminals,
      routines,
      providers,
      drafts,
      settings,
      externalAccess,
      startExternalAccess,
      remoteControl,
      remote,
      askpass,
      githubSignIn,
      author,
      cloud,
      stopWatchingRegistrations,
      closeWatchers: () => Promise.all([...watchers.values()].map((w) => w.close())),
    });
    /** The renderer persists drafts continuously; this gives it an explicit final opportunity. */
    async function flushDraft(window: BrowserWindow) {
      try {
        if (!window.webContents.isCrashed())
          await window.webContents.executeJavaScript('window.iroriFlushDraft?.()');
        return true;
      } catch (error) {
        if (window.webContents.isCrashed()) return true;
        await dialog.showMessageBox(window, {
          type: 'error',
          message: t('下書きを保存できませんでした。', 'Could not save the draft.'),
          detail: String(error),
        });
        return false;
      }
    }
    /**
     * What a window leaves behind when others stay open, as closing all its tabs would
     * (ADR 037, 051): its terminals, the runs of vaults no other window has open and the
     * irori agent's conversations of workspaces no other window has.
     */
    async function windowShare(window: BrowserWindow) {
      const only = tabs.only(window.webContents.id);
      const yours = (await you.load()).id;
      // A session with a sub-session at work, or a report on its way, is stopped too,
      // though no turn of its own runs.
      const conversations =
        agents.anyBusy || agents.reportsWaiting
          ? (
              await Promise.all(
                only.workspaces.map((workspace) => agents.conversationList(yours, workspace)),
              )
            ).flatMap((rows) =>
              rows.flatMap((row) =>
                !isDamaged(row) && (row.running || row.subSessionsAtWork) ? [row.id] : [],
              ),
            )
          : [];
      return {
        vaults: only.scopeIds,
        running: only.scopeIds.filter((scopeId) => agents.busy(scopeId)),
        conversations,
        terminals: [...terminalOwners].flatMap(([id, owner]) =>
          owner === window && terminals.isOpen(id) ? [id] : [],
        ),
        stop: async () => {
          await Promise.all([
            // Sessions first: their sub-sessions stop with them, and report to nobody.
            ...conversations.map((id) => agents.cancel(yours, id)),
            ...only.scopeIds.map((scopeId) => agents.cancel(scopeId)),
            ...only.workspaces.map((workspace) => agents.stopHooks(yours, undefined, workspace)),
            ...[...terminalOwners].flatMap(([id, owner]) =>
              owner === window ? [terminals.close(id)] : [],
            ),
          ]);
          // Its vaults' connected folders stay connected: they belong to the vault (ADR 073).
        },
      };
    }
    /** Closes one of several windows once the person agrees to stop what is only its own. */
    async function closeWindow(window: BrowserWindow) {
      if (!(await flushDraft(window))) return false;
      const share = await windowShare(window);
      if (share.running.length || share.conversations.length || share.terminals.length) {
        const answer = await dialog.showMessageBox(window, {
          noLink: true,
          message: t(
            'このウィンドウだけで開いているエージェント・ターミナルを停止して閉じますか？',
            'Stop the agents and terminals open only in this window and close it?',
          ),
          buttons: [t('戻る', 'Back'), t('停止して閉じる', 'Stop and close')],
          cancelId: 0,
        });
        if (answer.response !== 1) return false;
      }
      await share.stop();
      return true;
    }
    function closeAll() {
      closing = true;
      for (const window of windows) window.close();
    }
    const closings = new WindowClosings({
      windows,
      ended: () => closing,
      leave: closeWindow,
      end: async () => {
        if (await stop()) closeAll();
      },
    });
    app.on('before-quit', (event) => {
      if (closing) return;
      // Quitting stops irori as closing its last window would, asking once.
      event.preventDefault();
      void closings.quit();
    });
    // The page is a file, so a protocol-relative address in a note's diagram or a
    // document's styles reads as `file://host/...`: on Windows a request to another
    // computer that sends the person's sign-in. irori loads only files of this device.
    // Nothing in irori's window loads from the network either, a drawn page least of
    // all: its libraries are fetched by irori itself (ADR 105).
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['file://*/*', 'http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (request, done) => {
        let host = 'unreadable';
        try {
          const url = new URL(request.url);
          if (url.protocol === 'file:') host = url.hostname;
        } catch {
          // An address that cannot be read is not loaded.
        }
        done({ cancel: host !== '' });
      },
    );
    /**
     * irori draws its own title bar (ADR 054): the workspace tabs sit in it, and the system's
     * window controls are laid over its far end in the chrome's colours, so the window has no
     * system title bar or menu bar above the app. macOS keeps its traffic lights at the start.
     */
    const frameOptions = () => {
      const chrome = windowChrome(theme);
      return {
        backgroundColor: chrome.background,
        titleBarStyle: 'hidden',
        titleBarOverlay: {
          color: chrome.background,
          symbolColor: chrome.symbol,
          height: titleBarHeight,
        },
        ...(process.platform === 'darwin' && {
          trafficLightPosition: { x: 14, y: (titleBarHeight - 14) / 2 },
        }),
        // Windows 11 outlines the active window in the accent colour when the person shows it on
        // title bars; with none left to match, the outline stays the system's quiet one.
        ...(process.platform === 'win32' && { accentColor: false }),
      } satisfies BrowserWindowConstructorOptions;
    };
    /** Repaints a window's chrome after the theme changes. */
    function paintFrame(window: BrowserWindow) {
      const chrome = windowChrome(theme);
      window.setBackgroundColor(chrome.background);
      if (process.platform !== 'darwin')
        window.setTitleBarOverlay({
          color: chrome.background,
          symbolColor: chrome.symbol,
          height: titleBarHeight,
        });
    }
    /** Opens a window at the home; `at` is where a tab dragged out to it was let go. */
    function createWindow(at?: { x: number; y: number }) {
      const from = BrowserWindow.getFocusedWindow() ?? [...windows].at(-1);
      const bounds = from && !from.isMaximized() && !from.isFullScreen() && from.getBounds();
      const size = bounds
        ? { width: bounds.width, height: bounds.height }
        : { width: 1440, height: 940 };
      const window = new BrowserWindow({
        // A new window steps down from the one it came from rather than covering it; one a
        // tab was dragged out to has that tab under the pointer (ADR 063).
        ...(at
          ? droppedWindowBounds(at, size, screen.getDisplayNearestPoint(at).workArea)
          : { ...size, ...(bounds && { x: bounds.x + 28, y: bounds.y + 28 }) }),
        minWidth: 980,
        minHeight: 680,
        ...frameOptions(),
        title: 'irori',
        icon,
        webPreferences: {
          preload: path.join(__dirname, 'preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          // Web pages are shown in `<webview>` elements, each admitted by `WebPages` (ADR 100).
          webviewTag: true,
          // The preload runs in a drawn page's frames too, to take WebRTC from them (ADR 105).
          nodeIntegrationInSubFrames: true,
          // A drawn page takes no keyboard focus the person did not give it by a press.
          enableBlinkFeatures: 'BlockingFocusWithoutUserActivation',
        },
      });
      // WebRTC is not used by the window; a frame that got at it could send nothing by UDP.
      window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
      webPages.serve(window);
      const id = window.webContents.id;
      windows.add(window);
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      // Of a press the window hears from irori first, not from the page it may be in, which
      // can be late with its word as it likes (ADR 108).
      const typing = new PageTyping();
      typings.set(id, typing);
      window.webContents.on('before-mouse-event', (_event, mouse) => {
        if (mouse.type === 'mouseUp' && htmlPreviews.any) emit({ type: 'mouseUp' }, window);
        if (mouse.type !== 'mouseDown') return;
        const at = Date.now();
        // What was held for the page of the last press stays where the person was.
        back();
        if (!htmlPreviews.any) return typing.pressed();
        // Where in the window, as its own document counts: the event's own place is counted
        // from the frame it is bound for, so the screen's is taken. The two differ when the
        // press is bound for a frame inside the window.
        const { x, y } = window.getContentBounds();
        const zoom = window.webContents.getZoomFactor() || 1;
        const inWindow = (on: number | undefined, from: number) =>
          on === undefined ? undefined : on - from;
        const [wx, wy] = [inWindow(mouse.globalX, x), inWindow(mouse.globalY, y)];
        const inside =
          wx !== undefined &&
          wy !== undefined &&
          (Math.abs(mouse.x - wx) > 1 || Math.abs(mouse.y - wy) > 1);
        typing.pressed(at, inside);
        emit({ type: 'mouse', at, x: (wx ?? -zoom) / zoom, y: (wy ?? -zoom) / zoom }, window);
      });
      // And each key is looked at before it goes anywhere: one bound for a page the window did
      // not say has the keyboard goes nowhere, and the window is told, with the letter it
      // would have written. The window writes it into a page the keyboard is the person's in;
      // back in the window itself, the host writes it there, before the next key: by the way
      // the keys take, so it keeps its place among them.
      const write = () => {
        for (const letter of typing.letters.splice(0))
          window.webContents.sendInputEvent({ type: 'char', keyCode: letter });
      };
      /**
       * Once the keyboard is back in the window, or in no frame at all (a page stopped as it
       * took the keyboard leaves none, and the keys go to the window); given up after half a
       * second.
       */
      const writeBack = (tries = 0) => {
        if (!typing.letters.length || window.isDestroyed()) return;
        if (!pageWithKeys(window.webContents)) return write();
        if (tries < 100) setTimeout(() => writeBack(tries + 1), 5);
        else typing.letters.length = 0;
      };
      /** What waited for a page is the window's after all. */
      const back = () => {
        if (!typing.held.length) return;
        typing.letters.push(...typing.held.splice(0));
        writeBack();
      };
      // The person pressed a page and writes before it has taken the keyboard, being busy with
      // the press: those keys wait, and go to the page when it has the keyboard, or stay in
      // the window when it has not taken it after all.
      const settle = () => {
        if (!typing.held.length || window.isDestroyed()) return;
        const page = pageWithKeys(window.webContents);
        const to = page === null ? undefined : typing.settle(page, Date.now());
        if (to === 'page' && page) {
          emit({ type: 'keyRefused', page, text: typing.held.splice(0).join('') }, window);
        } else if (to === 'window') back();
        else setTimeout(settle, 5);
      };
      window.webContents.on('before-input-event', (event, input) => {
        const page = pageWithKeys(window.webContents);
        if (page === null) return void (input.type === 'keyDown' && write());
        if (input.type !== 'keyDown') return void (typing.up(page) || event.preventDefault());
        const text = letter(input) ? input.key : null;
        // A shortcut is the window's, and so is a key a writing aid has: its text comes by
        // another way, which nothing here holds.
        const command =
          input.control ||
          input.meta ||
          input.alt ||
          input.isComposing ||
          input.key === 'Process' ||
          input.key === 'Dead';
        const went = typing.down(page, Date.now(), command);
        if (went === 'held') {
          event.preventDefault();
          if (!typing.held.length) setTimeout(settle, 5);
          return typing.hold(input.key, text);
        }
        if (went === 'through') {
          if (!page) {
            typing.letters.push(...typing.held.splice(0));
            return write();
          }
          if (!typing.held.length) return;
          // What was held goes first, and this letter after it by the same way.
          if (text) event.preventDefault();
          const held = typing.held.splice(0).join('') + (text ?? '');
          return emit({ type: 'keyRefused', page, text: held }, window);
        }
        event.preventDefault();
        if (!page) return;
        if (typing.held.length) {
          // After letters that wait: it waits with them, to keep its place among them.
          typing.hold(input.key, text);
          return emit({ type: 'keyRefused', page, text: null }, window);
        }
        if (text && !typing.letters.length) setTimeout(writeBack, 5);
        if (text) typing.letters.push(text);
        emit({ type: 'keyRefused', page, text }, window);
      });
      // A drive or sync app often gets ready while irori is in the background.
      window.on('focus', () => void cloud.retry(undefined, true));
      // So does a program installed meanwhile: Windows keeps irori's Path as it started.
      window.on('focus', () => void refreshSearchPath());
      window.on('focus', () =>
        fronts.splice(0, fronts.length, window, ...fronts.filter((other) => other !== window)),
      );
      // A reloaded/crashed renderer cannot keep controlling its old sessions. Alone, it
      // stopped everything; beside other windows, only what was its own.
      const stopRendererSessions = () => {
        if (windows.size <= 1) {
          void terminals.closeAll();
          void routines.stopAll();
          void agents.cancel();
        } else
          void windowShare(window)
            .then((share) => share.stop())
            .catch((error) => console.warn('Window sessions could not be stopped', String(error)));
        tabs.forget(id);
        htmlPreviews.forget(id);
        hover(window);
      };
      window.webContents.on('render-process-gone', stopRendererSessions);
      // Only the window's own page loading again counts: a page preview's frame loads too.
      window.webContents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) stopRendererSessions();
      });
      window.webContents.on('will-navigate', (event) => event.preventDefault());
      // A page preview's frame stays on its own pages; its web links open in the browser
      // through the window instead (ADR 098), and nothing else may navigate a frame.
      window.webContents.on('will-frame-navigate', (event) => {
        if (event.isMainFrame) return;
        // A drawn page's frame shows one file: a link to another opens it on the stage
        // (ADR 105), and a script cannot take the frame there under this file's name.
        const from = event.frame?.url ?? '';
        if (
          !event.url.startsWith(`${previewScheme}://`) ||
          (event.frame?.parent === window.webContents.mainFrame &&
            from.startsWith(`${previewScheme}://`) &&
            new URL(event.url).pathname !== new URL(from).pathname)
        )
          event.preventDefault();
      });
      attachTextMenu(window.webContents);
      window.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) =>
        callback(false),
      );
      window.on('close', (event) => {
        if (closing || closings.leaving(window)) return;
        event.preventDefault();
        void closings.close(window);
      });
      window.on('closed', () => {
        windows.delete(window);
        // A question this window was showing is shown by another.
        if ([...askedIn.values()].includes(window)) emit({ type: 'hosts' });
        tabs.forget(id);
        htmlPreviews.forget(id);
        typings.delete(id);
        hover(window);
        if (fronts.includes(window)) fronts.splice(fronts.indexOf(window), 1);
        for (const [from, over] of hovering) if (over === window) hovering.delete(from);
        for (const [terminal, owner] of terminalOwners)
          if (owner === window) terminalOwners.delete(terminal);
        emit({ type: 'windows' });
      });
      return { window, loaded: window.loadFile(entry) };
    }
    /** The window other than `from` whose tabs are at a point of the screen (ADR 064). */
    function tabsAt(from: BrowserWindow, at: { x: number; y: number }) {
      const seen = [...fronts, ...[...windows].filter((window) => !fronts.includes(window))].filter(
        (window) => !window.isDestroyed() && window.isVisible() && !window.isMinimized(),
      );
      return stripUnder(
        at,
        seen.map((window) => ({ window, bounds: window.getContentBounds() })),
        from,
      );
    }
    /** How far across `window` a point of the screen is. */
    const across = (window: BrowserWindow, at: { x: number; y: number }) =>
      at.x - window.getContentBounds().x;
    /**
     * Shows in a window's tabs where a tab dragged out of `from` would join them, and
     * takes it away from the window it was over before; without `over`, from every one.
     */
    function hover(from: BrowserWindow, over?: { window: BrowserWindow; name: string; x: number }) {
      const before = hovering.get(from);
      if (before && before !== over?.window) emit({ type: 'tabOver' }, before);
      if (!over) return void hovering.delete(from);
      hovering.set(from, over.window);
      emit({ type: 'tabOver', name: over.name, x: over.x }, over.window);
    }
    /**
     * Moves a tab dragged out of `from` and let go at `at`: into the window whose tabs are
     * there (ADR 064), else into a window of its own (ADR 063). True once that window shows
     * it. The tab stays in `from` until then, so what it runs is never in no window's tabs,
     * and stays there when the other window cannot show it. A window's one tab only joins
     * another window's tabs, and the window it leaves then closes as a closed window does.
     */
    async function moveTab(from: BrowserWindow, tab: MovedTab, at?: { x: number; y: number }) {
      const over = at && tabsAt(from, at);
      hover(from);
      if (!(await workspaces.list()).some((profile) => profile.id === tab.id)) return false;
      // A window takes one tab at a time; one let go there meanwhile opens its own.
      const into =
        over && !over.isDestroyed() && !arriving.has(over.webContents.id) ? over : undefined;
      const last = () => !from.isDestroyed() && tabs.onlyTab(from.webContents.id, tab.id);
      if (!into && last()) return false;
      const opened = into ? undefined : createWindow(at);
      const window = into ?? opened!.window;
      const id = window.webContents.id;
      const shown = await new Promise<boolean>((resolve) => {
        const closed = () => done(false);
        const done = (taken: boolean) => {
          clearTimeout(late);
          if (arriving.get(id)?.tab === tab) arriving.delete(id);
          if (!window.isDestroyed()) window.removeListener('closed', closed);
          resolve(taken);
        };
        const late = setTimeout(() => done(false), 30_000);
        arriving.set(id, { tab, x: into && at && across(into, at), done });
        window.once('closed', closed);
        opened?.loaded.catch(() => done(false));
        if (into) {
          into.focus();
          emit({ type: 'tabArrives' }, into);
        }
      });
      if (shown && last()) from.close();
      return shown;
    }
    /**
     * The menu, in the reader's language: File carries New Window (ADR 051). macOS shows it in
     * the menu bar; on Windows and Linux the title bar's menu button opens it (ADR 054).
     */
    const setMenu = () => {
      const newWindow = {
        id: 'new-window',
        label: t('新しいウィンドウ', 'New Window'),
        accelerator: 'CmdOrCtrl+Shift+N',
        click: () => void createWindow().loaded.catch((error) => console.error(error)),
      };
      const mac = process.platform === 'darwin';
      const role = (name: MenuRole) => roleItem(name, app.name, process.platform);
      const menus = roleMenus(app.name, process.platform);
      // macOS keeps Settings… in the app menu, under About, with ⌘, beside it.
      const appMenu = [
        role('about'),
        { type: 'separator' as const },
        {
          label: t('設定…', 'Settings…'),
          accelerator: 'Command+,',
          click: () => emit({ type: 'openSettings' }, front()),
        },
        { type: 'separator' as const },
        role('services'),
        { type: 'separator' as const },
        role('hide'),
        role('hideOthers'),
        role('unhide'),
        { type: 'separator' as const },
        role('quit'),
      ];
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          ...(mac ? [{ label: app.name, submenu: appMenu }] : []),
          {
            label: t('ファイル', 'File'),
            submenu: [newWindow, { type: 'separator' }, mac ? role('close') : role('quit')],
          },
          { role: 'editMenu', label: t('編集', 'Edit'), submenu: menus.edit },
          { role: 'viewMenu', label: t('表示', 'View'), submenu: menus.view },
          { role: 'windowMenu', label: t('ウィンドウ', 'Window'), submenu: menus.window },
        ]),
      );
      app.dock?.setMenu(Menu.buildFromTemplate([newWindow]));
    };
    setMenu();
    languageChanged = setMenu;
    // Every vault's connections are linked again as irori starts, not when a tab opens
    // its workspace (ADR 073); the window shows each as it is linked.
    void (async () => {
      for (const space of files.list()) {
        const linked = await cloud.connectAll(space.scopeId).catch((error) => {
          console.warn('Connections were not linked', space.scopeId, String(error));
          return false;
        });
        if (linked) emit({ type: 'files', scopeId: space.scopeId });
      }
    })();
    updates.setAutomaticChecks(allowUpdateChecks && device.automaticUpdateChecks);
    await createWindow().loaded;
    let telling = false;
    tellDamaged = () => {
      if (telling || !damaged.length) return;
      telling = true;
      void (async () => {
        while (damaged.length) {
          const records = damaged.splice(0);
          const answer = await dialog.showMessageBox(front(), {
            type: 'warning',
            message: t(
              'irori の記録ファイルを読み込めませんでした',
              'irori could not read some of its records',
            ),
            detail: records.map((record) => damagedRecordText(record, files.dataDir)).join('\n\n'),
            buttons: [t('OK', 'OK'), t('フォルダを表示', 'Show in folder')],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          });
          if (answer.response === 1) shell.showItemInFolder(records[0].backup ?? records[0].file);
        }
      })()
        .catch((error) => console.warn('Damaged records could not be shown', String(error)))
        .finally(() => {
          telling = false;
        });
    };
    tellDamaged();
  })
  .catch((error) => {
    console.error(error);
    // Never a start that ends without a word: what stopped it is shown before irori quits.
    dialog.showErrorBox(
      t('irori を起動できませんでした', 'irori could not start'),
      error instanceof Error ? error.message : String(error),
    );
    app.exit(1);
  });
app.on('window-all-closed', () => app.quit());
// macOS reopens irori from its Dock icon or the app switcher with no window shown, as when its
// window is minimized: the window comes back, as the system's own apps do.
app.on('activate', (_event, visible) => {
  if (visible) return;
  const window = [...windows].at(-1);
  if (window?.isMinimized()) window.restore();
  window?.show();
});
