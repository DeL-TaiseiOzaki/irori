export const agentIds = ['codex', 'claude', 'antigravity'] as const;
export type AgentId = (typeof agentIds)[number];
export const agentAccessModes = ['default', 'full-access'] as const;
export type AgentAccess = (typeof agentAccessModes)[number];
export const agentNames: Record<AgentId, string> = {
  codex: 'Codex',
  claude: 'Claude Code',
  antigravity: 'Antigravity CLI',
};
/** The categories irori offers first, shown in the reader's language; any other name is kept as written. */
export const presetCategories = ['personal', 'team', 'organization'] as const;
export type PresetCategory = (typeof presetCategories)[number];
/** A brain's category: a preset above or any short name the people of the KB choose. */
export type Category = string;
export type Layer = 'schema' | 'Knowledge_Base' | 'contents';
export interface ScopeDeclaration {
  schemaVersion: 1;
  scopeId: string;
  name: string;
  /** A preset or a name of the KB's own; a brain may carry none (ADR 014, ADR 029). */
  category?: Category;
  contents: string[];
  /** The knowledge folder when it is not `Knowledge_Base` (ADR 024); `.` is the vault's root (ADR 035). */
  knowledge?: string;
  /** The names the Knowledge and Contents layers are shown under (ADR 024). */
  labels?: Partial<Record<import('./layers').NamedLayer, string>>;
  /**
   * The Knowledge and Contents layers the vault has (ADR 070); with none
   * declared it has both. Read it with `hasLayer`, never by the field.
   */
  layers?: import('./layers').NamedLayer[];
  /**
   * `contents` puts the vault's own files in Contents although it has Knowledge,
   * which is then its named folder alone (ADR 071). Read it with `ownLayer`.
   */
  rootLayer?: 'contents';
  /** The brain's tile as everyone who opens the KB sees it. */
  appearance?: import('./brains').BrainLook;
}
/** What the brain settings change in `.irori/scope.json`; `null` removes a field. */
export interface SpaceChange {
  name?: string;
  category?: Category | null;
  appearance?: import('./brains').BrainLook | null;
  /** Each layer's shown name; an empty or `null` one returns to irori's. */
  labels?: Partial<Record<import('./layers').NamedLayer, string | null>> | null;
  /** The Knowledge and Contents layers the vault has; `null` or both returns to all three. */
  layers?: import('./layers').NamedLayer[] | null;
  /** The layer of the vault's own files beside a Knowledge folder; `null` returns them to Knowledge. */
  rootLayer?: 'contents' | null;
}
/** What a layer folder rename did, and what it could not carry over. */
export interface LayerFolderRename {
  space: Space;
  /** The folder before the change, `''` for the vault's root. */
  previous: string;
  /**
   * When the knowledge folder became or stopped being the vault's root, the
   * entries that moved, by their names at the root (`LayerMove`, ADR 035).
   */
  entries?: string[];
  /** Links rewritten, and in how many files. */
  links: number;
  notes: number;
  /** Files whose links could not be rewritten: changed meanwhile, unsaved, or unreadable. */
  skipped: string[];
  notice?: string;
}
export type RenamedLayer = LayerFolderRename & { layer: import('./layers').NamedLayer };
/** What a save of the vault's settings sheet changes; what it leaves out stays as it is. */
export interface VaultSettingsChange extends SpaceChange {
  /** The bytes of the image chosen as the icon, in place of the look's own. */
  icon?: Uint8Array;
  /** The Knowledge and Contents folders that take another name; `.` for the vault's root. */
  folders?: Partial<Record<import('./layers').NamedLayer, string>>;
  /** `.irori/notes.json`, checked against the version the sheet read. */
  notes?: { fields: import('./notes').NotesDeclaration; expected: string | null };
}
/** A value of the sheet only the host can judge: the daily notes' template, or a layer's folder. */
export type VaultSettingsField = 'template' | import('./layers').NamedLayer;
/** All of it was saved, with the folders renamed in order; or, one field refused, none of it. */
export type VaultSettingsSaved =
  { space: Space; renamed: RenamedLayer[] } | { refused: string; field: VaultSettingsField };
export interface Space extends ScopeDeclaration {
  root: string;
  /**
   * The SSH host the vault lives on (ADR 061); a vault on this device has none.
   * `root` is then its folder on that host, and irori shows the vault without
   * changing it.
   */
  host?: { id: string; name: string };
}
export interface Entry {
  path: string;
  name: string;
  directory: boolean;
  layer: Layer;
  note: boolean;
  blocked?: string;
  /** A note's own emoji, from its frontmatter (ADR 104). */
  icon?: string;
  /**
   * Inside an editable connected folder: the entry can be renamed, moved and
   * deleted, and a folder can take a new note.
   */
  writable?: boolean;
  /**
   * The place a connected folder appears in contents. Its name and registration
   * belong to the connection dialog, so it is never renamed, moved or deleted as an entry.
   */
  connection?: boolean;
  /** The connection is a folder on this device (every connection since 0.1.67). */
  local?: boolean;
  /** The connection is a GitHub repository's clone (ADR 046). */
  repository?: boolean;
  /** A brought-in file still being written: `appendEntry` takes its other pieces. */
  upload?: string;
  /** In a contents folder but named by no connection; the connection dialog registers or removes it. */
  stray?: boolean;
  /**
   * On the last entry of a folder listed only in part: how many more entries the
   * folder holds that the listing leaves out (#916).
   */
  more?: number;
}
/**
 * A file or folder the explorer adds. A file with `bytes`, or a folder with
 * `brought`, is one the person brought in from elsewhere: it takes a free name
 * (`name 2.pdf`) when its own is taken. Otherwise it is new and empty, and a
 * taken name is refused.
 */
export type NewEntry =
  | { kind: 'folder'; name: string; brought?: boolean }
  | {
      kind: 'file';
      name: string;
      bytes?: Uint8Array;
      /** The whole size of a brought-in file larger than `bytes`, its first piece. */
      size?: number;
    };
/** Where a moved file or folder is now and, in knowledge, what followed it. */
export interface EntryMove {
  entry: Entry;
  /** Links rewritten to lead to it where it is now (knowledge only). */
  links?: import('./note-links').LinkUpdate;
  notice?: string;
}
export interface Document {
  scopeId: string;
  path: string;
  text: string;
  /** The version of the file; '' of a note whose file is gone. */
  hash: string;
  readOnly?: boolean;
  /** The file is inside a connected folder in contents rather than in the KB's own files. */
  cloud?: boolean;
  /** What this device keeps of the note beside its file. */
  draft?: import('./note-drafts').NoteDraft;
  /** Shown by a viewer rather than edited: `text` is empty and the bytes come from `viewerBytes`. */
  viewer?: import('./viewers').ViewerKind;
}
/** One answer a question offers; the answer sent back is its label. */
export interface QuestionOption {
  label: string;
  description?: string;
  /** Text shown beside the option while it is chosen (Claude Code's `preview`). */
  preview?: string;
}
export interface Question {
  id: string;
  title: string;
  /** A short tag naming what is asked, as the CLI gives one. */
  header?: string;
  options?: QuestionOption[];
  multiple?: boolean;
  /** The person may write an answer of their own beside the options. */
  other?: boolean;
  /** The answer is hidden while typed and never shown again. */
  secret?: boolean;
  /** A longer answer: several lines. */
  multiline?: boolean;
  /** The question may be left unanswered. */
  optional?: boolean;
}
export type AgentAnswers = Record<string, string | string[]>;
/**
 * Work your AI handed to a brain's sub-agent: which brain, which hand-off (the
 * delegation's tool call), and how far it is. `stopped` is a hand-off the person
 * stopped; records before it say `failed` for one.
 */
export const delegateStates = ['started', 'working', 'reported', 'failed', 'stopped'] as const;
export interface Delegate {
  scopeId: string;
  task: string;
  state: (typeof delegateStates)[number];
}
export const runOutcomes = ['completed', 'failed', 'cancelled'] as const;
export type RunOutcome = (typeof runOutcomes)[number];
/**
 * How a permission or a question ended: the person allowed or denied it, answered
 * or declined it, or it went unanswered because its run stopped or ended first,
 * or the CLI withdrew it.
 */
export const requestDecisions = [
  'allowed',
  'denied',
  'answered',
  'declined',
  'unanswered',
] as const;
export type RequestDecision = (typeof requestDecisions)[number];
export interface AgentEvent {
  /** Stable across the view and the saved conversation; a streamed reply keeps one. */
  id?: string;
  /** The conversation the run belongs to (ADR 017). */
  conversationId?: string;
  scopeId?: string;
  agent?: AgentId;
  role?: 'user';
  runId: string;
  type: 'status' | 'text' | 'tool' | 'permission' | 'question' | 'error' | 'done';
  text: string;
  requestId?: string;
  questions?: Question[];
  details?: string;
  /** How a run ended, on its `done`; `failed` on a tool's result that failed. */
  outcome?: RunOutcome;
  /** Set on your AI's events that belong to a brain's sub-agent. */
  delegate?: Delegate;
  /**
   * On a run's `done`: the run worked on a task the irori agent handed its vault
   * (ADR 050). Its end changed that vault alone as far as the window knows; the
   * irori agent's own end, which follows, may have reached every vault.
   */
  handed?: boolean;
  /**
   * On a message that hands a vault agent its task (ADR 050): irori's words before
   * the task, which the CLI heard and the conversation keeps. `text` is the task
   * alone, as views show it; a message edited and sent again keeps these words.
   */
  preamble?: string;
  /**
   * On the message that begins a turn: a hook that ran on in the background woke the agent
   * (ADR 058), and no person sent it. `text` is the hook's words, as views show them.
   */
  hook?: boolean;
  /** Files the person attached to this message. */
  attachments?: import('./attachments').AttachmentRef[];
  /** The note and references this message was sent about (ADR 105). */
  about?: import('./conversation').AboutFile[];
  /** On a run's `done`: the files the run changed (ADR 105). */
  changes?: import('./run-changes').RunChange[];
  /** The tool call a `tool` event starts or reports on, as the CLI names it. */
  call?: string;
  /** A tool event carrying the call's result rather than the call. */
  result?: boolean;
  /** On a step a CLI's own sub-agent took: the call that started that sub-agent (ADR 117). */
  parent?: string;
  /** When irori recorded it, as an ISO time: how long a step or a sub-agent takes. */
  at?: string;
  /** Bytes the saved `details` had before being kept to their first 1 MiB. */
  cut?: number;
  /**
   * The request this event ends — answered, declined or cancelled — so every
   * view stops offering it. Such an event is shown nowhere and never saved.
   */
  resolved?: string;
  /** How a request ended: on the event that ends it, and on its saved record. */
  decision?: RequestDecision;
  /**
   * What a request is about, as its closed line names it: the file or command a
   * permission is for, or the person's answer to a question (never a secret one).
   */
  target?: string;
  /**
   * Of a run a rewind replaced that had changed files: kept in the conversation, read
   * only, and never sent to a CLI again (ADR 106).
   */
  redone?: boolean;
  /** On the first message of such a run: the files it changed. */
  changed?: string[];
  /**
   * On the person's words irori was handing to a run in progress when it stopped: whether the
   * CLI took them is not known, and irori does not send them again (ADR 056).
   */
  unconfirmed?: boolean;
}
export interface AgentInfo {
  id: AgentId;
  version: string;
  available: boolean;
  detail: string;
}
/** A model the installed CLI offers, as it names it. */
export interface AgentModel {
  /** What is passed to the CLI. */
  id: string;
  label: string;
  /** The CLI's own default. */
  default?: boolean;
  /** The thinking levels this model takes, as the CLI names them; none when empty. */
  efforts?: string[];
  /** The level it thinks at when none is passed. */
  defaultEffort?: string;
}
export interface AgentModels {
  models: AgentModel[];
  /** A model name may be typed in: the CLI gives no list, or reading it failed. */
  custom: boolean;
  /** Thinking levels for a model that lists none of its own. */
  efforts?: string[];
  /** Why the list could not be read. */
  error?: string;
}
/** A command or skill the CLI runs when a request starts with `/name` (ADR 039). */
export interface AgentCommand {
  /** Without the leading slash. */
  name: string;
  description: string;
  /** What follows the name, as the CLI describes it (`<file>`). */
  hint?: string;
  /** A skill, rather than one of the CLI's commands. */
  skill?: boolean;
}
export interface AgentSession {
  state: 'empty' | 'saved' | 'unavailable';
  access?: AgentAccess;
  updatedAt?: string;
  detail?: string;
}
export interface RepositoryInfo {
  root: string;
  kind: 'github' | 'git' | 'folder' | 'unavailable';
  repository?: string;
  branch?: string;
  changed?: boolean;
  detail?: string;
  /** The folder is a vault already: what it declares, and whether this device lists it. */
  vault?: { space: Space; registered: boolean };
}
/** Vaults gathered under a name in the rail; a closed group shows as one folder. */
export interface VaultGroup {
  id: string;
  name: string;
  scopeIds: string[];
  open: boolean;
}
/**
 * A vault this device lists whose folder could not be opened as it started or
 * when last tried: its id, the folder irori looked in, and why.
 */
export interface UnavailableVault {
  scopeId: string;
  root: string;
  problem: 'folder' | 'declaration' | 'unreadable' | 'identity' | 'access' | 'overlap' | 'other';
}
export interface WorkspaceProfile {
  id: string;
  name: string;
  scopeIds: string[];
  groups?: VaultGroup[];
  /**
   * The vault whose adding made this workspace, and the name it was made with. It goes
   * with that vault while it holds only it under that name (ADR 107).
   */
  made?: { scopeId: string; name: string };
}
/** The folder a vault's agents work in (scratch, intermediate results, downloads). */
export interface WorkFolder {
  /** Where they work now, an absolute path on this device. */
  path: string;
  /** The person chose a folder; otherwise it is `work` in the vault's contents (ADR 044). */
  chosen: boolean;
  /** The chosen folder, when it is not there and the default stands in for it. */
  missing?: string;
}
export interface CloudRoot {
  scopeId: string;
  name: string;
  root: string;
  contents: string[];
  /** As a vault declares them: a vault without Contents takes no connection (ADR 070). */
  layers?: import('./layers').NamedLayer[];
  labels?: Partial<Record<import('./layers').NamedLayer, string>>;
  /** What sorts the vault's own files into Contents (ADR 071). */
  knowledge?: string;
  rootLayer?: 'contents';
  /** The SSH host the vault lives on, whose folders it connects (ADR 083). */
  host?: { id: string; name: string };
}
/**
 * A folder on this device, such as one a Drive, Dropbox, Box, iCloud or OneDrive
 * app keeps in sync, shown in contents through a link. Its path is device-local.
 */
export interface LocalAttachment {
  schemaVersion: 1;
  mountId: string;
  scopeId: string;
  provider: 'local';
  /** The chosen folder's own name, for display. */
  folderName: string;
  contentsRoot: string;
  name: string;
  access: CloudAccess;
}
/**
 * A GitHub repository shown in contents (ADR 046): the vault records its URL,
 * and each device links its own clone, chosen or made there, as a local folder.
 */
export interface RepositoryAttachment {
  schemaVersion: 1;
  mountId: string;
  scopeId: string;
  provider: 'github';
  /** The clone URL, GitHub over HTTPS or SSH. */
  url: string;
  /** The branch a clone irori makes checks out; the remote's default without it. */
  branch?: string;
  /** The clone folder's own name on the device that chose it last, for display. */
  folderName: string;
  contentsRoot: string;
  name: string;
  access: CloudAccess;
}
/** A connection whose files are a folder on this device. */
export type FolderAttachment = LocalAttachment | RepositoryAttachment;
export type Attachment = FolderAttachment;
export type CloudAccess = 'read-only' | 'read-write';
export type CloudConnection = Attachment & ConnectionState;
/**
 * Something in a vault's contents folder that no connection names, such as a
 * link a connection left when its record went.
 */
export interface StrayEntry {
  contentsRoot: string;
  name: string;
  kind: 'link' | 'folder' | 'file';
  /** Where a link leads on this device. */
  target?: string;
  /** The link leads to no folder. */
  missing?: boolean;
}
export interface ConnectionState {
  /**
   * `waiting`: its folder is not there yet (a drive not mounted, a sync app
   * starting); it connects by itself once it is.
   */
  state: 'unconfigured' | 'disconnected' | 'connecting' | 'waiting' | 'mounted' | 'error';
  detail?: string;
  /** Linked so that files can be changed. */
  writable?: boolean;
  /**
   * Its folder is linked, or was and its link no longer checks out: runs of the vault
   * may have been given it, so taking it out or changing its access waits for them.
   */
  linked?: boolean;
}
/**
 * A GitHub repository to show in contents: `folder` is an existing clone of it
 * (`existing`), or the folder in which irori clones it into a new folder named
 * after the repository.
 */
export interface AddRepository {
  scopeId: string;
  url: string;
  branch?: string;
  folder: string;
  existing: boolean;
  contentsRoot: string;
  name: string;
  access?: CloudAccess;
}
/** What 最新にする did to a repository's clone. */
export interface RepositoryUpdate {
  branch: string;
  /** Commits the branch moved forward by; 0 when it was already up to date. */
  commits: number;
}
export interface AddLocalFolder {
  scopeId: string;
  /** The folder's absolute path on this device. */
  path: string;
  contentsRoot: string;
  name: string;
  access?: CloudAccess;
}
export interface TerminalShell {
  id: string;
  name: string;
}
export interface TerminalSession {
  id: string;
  scopeId: string;
  shell: TerminalShell;
  cwd: string;
}
export type TerminalEvent =
  { id: string; type: 'data'; data: string } | { id: string; type: 'exit'; code: number };
export type HostEvent =
  | { type: 'files'; scopeId: string }
  /** The irori agent's workspace follows the run across windows. Vault agents have none. */
  | { type: 'agent'; event: AgentEvent; workspaceId?: string }
  | { type: 'terminal'; event: TerminalEvent }
  | { type: 'update'; state: import('./updates').UpdateState }
  | { type: 'routine'; run: import('./routines').RoutineRun }
  /** The sub-sessions of one of the irori agent's conversations changed (ADR 114). */
  | {
      type: 'subSessions';
      conversationId: string;
      subSessions: import('./conversation').SubSession[];
    }
  /** A conversation's first hook in the background began, or its last one ended (ADR 058). */
  | { type: 'hooks'; scopeId: string; conversationId: string; running: boolean }
  /** The irori agent registered a vault; `workspace` is the one it joined, as saved. */
  | { type: 'vaults'; workspace?: WorkspaceProfile }
  /** Another window opened or closed a workspace tab, or closed (ADR 051). */
  | { type: 'windows' }
  /** Another window chose or set up this workspace's irori agent folder. */
  | { type: 'iroriAgentFolder'; workspaceId: string }
  /** A drawn page's process ended, by the host or by itself: its frame has nothing to show. */
  | { type: 'pageEnded'; token: string }
  /**
   * A mouse button went down in the window, told before the window or any frame in it has
   * the event: when, by the host's clock, and where in the window's own document, by the
   * place on the screen (-1 where the system tells none). Only while a page is drawn
   * (ADR 108).
   */
  | { type: 'mouse'; at: number; x: number; y: number }
  /** That button came up again, wherever in the window it went down. */
  | { type: 'mouseUp' }
  /**
   * A key bound for a drawn page went nowhere, the window not having said the page has the
   * keyboard; or what the person wrote waited for the page they pressed, which has the
   * keyboard now. `text` is what was to be written: for the window to write there, if the
   * keyboard is the person's in that page (ADR 108).
   */
  | { type: 'keyRefused'; page: string; text: string | null }
  /** A device draft was saved (#877): a window holding it reads it again. */
  | { type: 'draft'; key: import('./drafts').DraftKey; revision: string }
  /** The serialized device record after a successful write, for every window. */
  | { type: 'deviceSettings'; settings: DeviceSettings; panelsReset?: boolean }
  /**
   * A tab dragged out of another window is over this window's tabs, `x` across the
   * window; without `x`, it left them (ADR 064).
   */
  | { type: 'tabOver'; x?: number; name?: string }
  /** A tab dragged out of another window was let go on this window's tabs (ADR 064). */
  | { type: 'tabArrives' }
  /** An SSH host was added, changed or removed, or its connection or its vaults changed (ADR 061). */
  | { type: 'hosts' }
  /** Remote control started or stopped, or a device paired, connected or left (ADR 092). */
  | { type: 'remoteControl' }
  /** A web page in this window opened another (ADR 100); `background` leaves the first on show. */
  | { type: 'webOpen'; url: string; background: boolean }
  /** A key pressed in a web page that the window answers: close the page, a new one, its address. */
  | { type: 'webKey'; key: 'close' | 'new' | 'address' }
  /** The agents that may read a web page of this window from now on (ADR 101). */
  | { type: 'webReaders'; page: number; readers: import('./web-pages').PageReader[] }
  /** Settings… was chosen in the macOS app menu while this window was in front. */
  | { type: 'openSettings' }
  /** A CLI's installation or update started or ended, in whichever window (ADR 115). */
  | { type: 'providers'; providers: import('./providers').Provider[] };
export interface StartRun {
  scopeId: string;
  agent: AgentId;
  /** Native permission policy for this instruction; omitted inputs keep the standard policy. */
  access?: AgentAccess;
  /** The CLI's model for this instruction; the CLI's own default when absent. */
  model?: string;
  /** How much the CLI thinks for this instruction; its own default when absent. */
  effort?: string;
  /**
   * The CLI's account for this instruction: a further one of this device by its id, or
   * `own` for the CLI's own. The one the conversation last ran with here when absent.
   */
  account?: string;
  prompt: string;
  notePath?: string;
  /** The conversation to continue: one of the owner's, or an id `createConversation` gave. */
  conversationId?: string;
  sources?: import('./knowledge').SourceRef[];
  /** Name of a skill package this KB declares, prepended to the request. */
  skill?: string;
  /** Tell the agent which lines of the note the person wrote or revised. */
  personLines?: boolean;
  /** Brains handed to your AI for this request; only your AI's runs take them. */
  brains?: string[];
  /** Local vault at the center of this conversation. Omit for Workspace. */
  centerId?: string;
  /** The workspace an irori agent request was sent in: vaults it registers join it. */
  workspace?: string;
  /** Files the person attached, by the references `stageAttachment` returned. */
  attachments?: import('./attachments').AttachmentRef[];
}
export const markdownFonts = ['system', 'sans', 'rounded', 'serif', 'textbook', 'mono'] as const;
export type MarkdownFont = (typeof markdownFonts)[number];
/** How much room a note leaves at its sides: a reading column, a wider one, or the stage's width. */
export const pageMargins = ['standard', 'small', 'minimal'] as const;
export type PageMargins = (typeof pageMargins)[number];
/** How large a note's text is: 14, 16 (standard), 18 or 20 pixels, its headings in step. */
export const textSizes = ['small', 'standard', 'large', 'larger'] as const;
export type TextSize = (typeof textSizes)[number];
/** How far apart a note's lines are. */
export const lineSpacings = ['compact', 'standard', 'relaxed'] as const;
export type LineSpacing = (typeof lineSpacings)[number];
/** Hearth is graphite chrome with a paper stage; system picks hearth or dark with the desktop. */
export const themes = ['system', 'hearth', 'light', 'dark'] as const;
export type Theme = (typeof themes)[number];
/** What the operating system is told: its menus and dialogs sit beside the rail's graphite. */
export function nativeThemeSource(theme: Theme): 'system' | 'light' | 'dark' {
  return theme === 'hearth' ? 'dark' : theme;
}
export interface DeviceSettings {
  theme: Theme;
  /** The interface language; English unless the reader chose otherwise (ADR 011). */
  language: import('./i18n').Language;
  markdownFont: MarkdownFont;
  pageMargins: PageMargins;
  textSize: TextSize;
  lineSpacing: LineSpacing;
  /** Show code assistance in source editors and Markdown code blocks. */
  editorAssistance: boolean;
  /** Keep a page's properties folded under its title. */
  propertiesFolded: boolean;
  /** A detected shell id on this device. Empty follows automatic detection. */
  terminalShell: string;
  /** Allow the installed app to check for new releases in the background. */
  automaticUpdateChecks: boolean;
  /**
   * List files and folders whose names begin with a dot, such as `.env`, in the file
   * trees; off, they are left out of sight. Nothing on disk changes either way.
   */
  hiddenFiles: boolean;
  /** Offer each vault's own agent and its Schema layer; off, irori is an editor with the irori agent. */
  vaultAgent: boolean;
  /**
   * The access a new vault agent conversation starts in, on this device: standard
   * unless the person chose full access (ADR 009). A conversation keeps its own.
   */
  agentAccess: AgentAccess;
  /** The CLI your AI runs on and the model and thinking level chosen for each CLI ('' or absent: the CLI's default). */
  yourAi: {
    agent: AgentId;
    models: Partial<Record<AgentId, string>>;
    efforts?: Partial<Record<AgentId, string>>;
  };
  /** The fixed or most recent starting model and effort per vault and CLI, on this device. */
  vaultModels: import('./agent-effort').VaultModels;
  /** Pane layouts per group, kept here because file-URL storage is not durable. */
  layouts: Record<string, string>;
  /** The reader's role and project per KB, which narrows that KB's skill picker. */
  skillAudiences: Record<string, import('./skills').SkillAudience>;
  /** Each workspace's vault lanes as this device last showed them (ADR 089), by workspace ID. */
  lanes: Record<string, import('./lanes').KeptLanes>;
  /** The runtimes routines may use on this device, added by the person. */
  routineRuntimes: import('./routines').RoutineRuntime[];
  /**
   * Which optional controls the window shows (ADR 059), as the person chose them;
   * an item absent here follows its default.
   */
  windowItems: import('./window-items').WindowItemChoices;
  /**
   * The first-run setup guide was finished or put aside on this device (ADR 080);
   * until then a home with no vault and no workspace shows it.
   */
  setupDone: boolean;
  /** The workspace brought on show last, which the home marks (ADR 107). */
  lastWorkspace: string;
  /** The web pages open when this device last changed them (ADR 100), to open again. */
  webTabs: import('./web-pages').KeptWebTab[];
  /** The web pages the person goes back to (ADR 119), in their order. */
  webBookmarks: import('./web-pages').WebBookmark[];
  /** The order the person gave the window's columns (ADR 102); empty is the default one. */
  columnOrder: import('./columns').ColumnKey[];
}

/** Where the work logs are, the person's home shown as `~`. */
export interface LogsFolder {
  folder: string;
  usual: boolean;
}

export interface HostAPI {
  draftRead(key: import('./drafts').DraftKey): Promise<import('./drafts').DraftRecord | null>;
  draftWrite(
    key: import('./drafts').DraftKey,
    value: import('./drafts').DraftValue,
    expectedRevision: string | null,
  ): Promise<import('./drafts').DraftRecord>;
  checkForUpdates(): Promise<import('./updates').UpdateCheck>;
  openUpdatePage(target: import('./updates').UpdateTarget): Promise<void>;
  /** The latest check and the progress of applying an update. Makes no request. */
  updateState(): Promise<import('./updates').UpdateState>;
  /** Downloads, verifies and stages the version the latest check offered; false when cancelled or failed. */
  installUpdate(): Promise<boolean>;
  cancelUpdate(): Promise<void>;
  /** Closes irori as the window would and starts the staged version; false when the person stays. */
  restartToUpdate(): Promise<boolean>;
  /** Moves a note; with `links`, rewrites its own links and those leading to it. */
  moveNote(
    ref: import('./note-operations').NoteRef,
    destination: string,
    links: boolean,
  ): Promise<Document & { notice?: string; links?: import('./note-links').LinkUpdate }>;
  /** How many links, in how many other notes, lead to `path` and would be rewritten by a move. */
  referringLinks(
    scopeId: string,
    path: string,
  ): Promise<Pick<import('./note-links').LinkUpdate, 'notes' | 'links' | 'incomplete'>>;
  trashNote(
    ref: import('./note-operations').NoteRef,
  ): Promise<import('./note-operations').TrashedNote>;
  /** The vault's deleted notes, then the records on this device that cannot be read. */
  trashedNotes(
    scopeId: string,
  ): Promise<
    (import('./note-operations').TrashedNote | import('./note-operations').DamagedTrashRecord)[]
  >;
  restoreNote(scopeId: string, trashId: string): Promise<Document & { notice?: string }>;
  search(
    scopeId: string,
    query: string,
    windowId?: number,
  ): Promise<import('./search').KnowledgeSearch>;
  /** The lines of other notes in this KB whose links resolve to `path`. */
  backlinks(scopeId: string, path: string): Promise<import('./search').KnowledgeSearch>;
  /** Where a link written in the note at `from` points, and whether it is there. */
  resolveLink(
    scopeId: string,
    from: string,
    href: string,
  ): Promise<import('./note-links').ResolvedLink>;
  knowledgeHistory(scopeId: string): Promise<import('./knowledge').KnowledgeHistory>;
  restoreSource(source: import('./knowledge').SourceVersion): Promise<void>;
  sourceText(source: import('./knowledge').SourceVersion): Promise<string>;
  locateSource(
    source: import('./knowledge').SourceVersion,
  ): Promise<import('./knowledge').SourceLocation>;
  rebindSource(
    source: import('./knowledge').SourceVersion,
    next: import('./knowledge').SourceRef,
  ): Promise<void>;
  registerArtifact(
    source: import('./knowledge').SourceRef,
    runId: string,
  ): Promise<import('./knowledge').ArtifactRecord>;
  terminalShells(): Promise<TerminalShell[]>;
  openTerminal(
    scopeId: string,
    shellId: string,
    cols: number,
    rows: number,
  ): Promise<TerminalSession>;
  writeTerminal(id: string, data: string): Promise<void>;
  resizeTerminal(id: string, cols: number, rows: number): Promise<void>;
  acknowledgeTerminal(id: string, length: number): Promise<void>;
  closeTerminal(id: string): Promise<void>;
  gitStatus(target: GitTarget): Promise<GitStatus>;
  gitDiff(target: GitTarget, path: string, staged: boolean): Promise<GitDiff>;
  gitHistory(target: GitTarget, offset: number): Promise<GitHistory>;
  gitCommitDiff(target: GitTarget, oid: string): Promise<string>;
  gitStage(target: GitTarget, path: string, staged: boolean, version: string): Promise<GitStatus>;
  gitStageMany(
    target: GitTarget,
    paths: string[],
    staged: boolean,
    version: string,
  ): Promise<GitStatus>;
  /**
   * Gives up a file's changes that are not staged: it is as staged or committed again, and a
   * new file goes to the trash of the vault's machine. Refused over unsaved words.
   */
  gitDiscard(target: GitTarget, path: string, version: string): Promise<GitStatus>;
  gitCommit(target: GitTarget, message: string, version: string): Promise<GitStatus>;
  gitSync(target: GitTarget, action: GitSyncAction, version: string): Promise<GitStatus>;
  gitConflict(target: GitTarget, path: string): Promise<GitConflict>;
  gitResolve(
    target: GitTarget,
    path: string,
    text: string | null,
    version: string,
  ): Promise<GitStatus>;
  /** The repositories the vault holds as submodules (ADR 022). */
  gitSubmodules(scopeId: string): Promise<import('./git').GitSubmodules>;
  /** Clones a GitHub repository into a new folder of the vault as a submodule. */
  gitSubmoduleAdd(
    scopeId: string,
    input: import('./git').AddSubmodule,
  ): Promise<import('./git').GitSubmodules>;
  /** Fetches the files of one submodule not yet here, or of every such submodule. */
  gitSubmoduleInit(scopeId: string, path?: string): Promise<import('./git').GitSubmodules>;
  gitClone(input: CloneRepository): Promise<import('./git').CloneResult>;
  /** Stops the clone into that folder, which goes with it; `gitClone` then ends with `cloneStopped`. */
  gitCancelClone(input: Pick<CloneRepository, 'parent' | 'name'>): Promise<void>;
  /** The branches of a GitHub repository not cloned yet, for choosing the one a clone checks out. */
  gitRemoteBranches(url: string): Promise<import('./git').RemoteBranches>;
  /** The branches the vault's repository, or one of its submodules, can switch to. */
  gitBranches(target: GitTarget): Promise<import('./git').GitBranches>;
  /**
   * Checks out another branch of the vault's repository or a submodule; one only
   * its remote has is fetched and made here, tracking it. Nothing uncommitted may
   * be in the way.
   */
  gitSwitchBranch(target: GitTarget, branch: string, version: string): Promise<GitStatus>;
  /** Makes a vault that is an ordinary folder a Git repository on `main`. */
  gitInit(scopeId: string): Promise<GitStatus>;
  /**
   * Removes the index's lock file an interrupted Git left, the one seen at `since`
   * (`GitStatus.lock`), once the person has checked that no Git program is running.
   */
  gitRemoveLock(target: GitTarget, since: string): Promise<GitStatus>;
  /** The account the GitHub CLI is signed in to and its organizations. */
  githubAccount(): Promise<import('./git').GitHubAccount>;
  /** Whether the GitHub CLI is installed and signed in (ADR 062). */
  githubStatus(): Promise<import('./git').GitHubStatus>;
  /** The repositories the signed-in account can reach, for choosing one to clone (ADR 080). */
  githubRepositories(): Promise<import('./git').GitHubRepository[]>;
  /**
   * Signs the GitHub CLI in through GitHub's page (`gh auth login --web`);
   * resolves with the one-time code once gh shows it. Replaces a waiting one.
   */
  startGitHubSignIn(): Promise<import('./git').GitHubDeviceCode>;
  /** Copies the code shown and opens GitHub's page to enter it on. */
  openGitHubSignIn(): Promise<void>;
  /** Waits for the sign-in started, then fills in an unset Git author from the account. */
  finishGitHubSignIn(): Promise<import('./git').GitHubSignIn>;
  /** Stops a sign-in still waiting for the person. */
  cancelGitHubSignIn(): Promise<void>;
  /** This device's Git author (`git config --global`), with the account's offered while unset. */
  gitAuthor(): Promise<import('./git').GitAuthor>;
  saveGitAuthor(identity: import('./git').GitIdentity): Promise<import('./git').GitAuthor>;
  /**
   * The author a commit in this repository carries: Git's own configuration where
   * the vault is, here or on its SSH host, each part empty while unset (ADR 087).
   */
  gitIdentity(target: GitTarget): Promise<import('./git').GitIdentity>;
  /**
   * Sets the Git author of the SSH host a vault is on (`git config --global` there),
   * which its commits there carry unless the repository sets its own (ADR 087).
   */
  saveHostGitAuthor(
    scopeId: string,
    identity: import('./git').GitIdentity,
  ): Promise<import('./git').GitIdentity>;
  /** Creates a GitHub repository for a vault without a remote and pushes to it. */
  gitPublish(
    scopeId: string,
    input: import('./git').PublishRepository,
    version: string,
  ): Promise<GitStatus>;
  /** The account, this device's environment and the one saved on GitHub (ADR 026). */
  environment(): Promise<import('./environment').EnvironmentState>;
  /**
   * Replaces the environment saved on the GitHub account with this device's;
   * with a passphrase, its secrets too, sealed with that passphrase (ADR 047).
   */
  saveEnvironment(passphrase?: string): Promise<import('./environment').EnvironmentState>;
  /** Adds the saved environment to this device: clones, workspaces and preferences. */
  restoreEnvironment(
    input: import('./environment').RestoreEnvironment,
  ): Promise<import('./environment').EnvironmentRestore>;
  gitOpenRepository(target: GitTarget): Promise<void>;
  repositories(root: string): Promise<RepositoryInfo>;
  workspaces(): Promise<WorkspaceProfile[]>;
  /** `forVault` marks a new workspace as made by adding its one vault. */
  saveWorkspace(
    name: string,
    scopeIds: string[],
    id?: string,
    forVault?: boolean,
  ): Promise<WorkspaceProfile>;
  removeWorkspace(id: string): Promise<void>;
  /** Replaces the workspace's groups; members it does not hold are dropped. */
  saveWorkspaceGroups(id: string, groups: VaultGroup[]): Promise<WorkspaceProfile>;
  cloudConnections(scopeId: string): Promise<CloudConnection[]>;
  connectCloud(scopeId: string, mountId: string): Promise<void>;
  disconnectCloud(scopeId: string, mountId: string): Promise<void>;
  /** Registers a folder on this device in contents, shown there through a link. */
  addLocalFolder(input: AddLocalFolder): Promise<CloudConnection>;
  /** Registers a GitHub repository in contents, cloning it first unless `existing`. */
  addRepository(input: AddRepository): Promise<CloudConnection>;
  /** Clones a registered repository on this device, into a new folder inside `parent`. */
  cloneRepository(scopeId: string, mountId: string, parent: string): Promise<void>;
  /** Fetches a repository's clone and moves its branch forward when nothing stands in the way. */
  updateRepository(scopeId: string, mountId: string): Promise<RepositoryUpdate>;
  /** The branches a repository's clone on this device can switch to. */
  repositoryBranches(scopeId: string, mountId: string): Promise<import('./git').GitBranches>;
  /**
   * Checks out another branch in a repository's clone on this device and records
   * it as the branch the connection shows (ADR 046).
   */
  switchRepositoryBranch(scopeId: string, mountId: string, branch: string): Promise<void>;
  /** Chooses the folder a local connection uses on this device. */
  bindLocalFolder(scopeId: string, mountId: string, path: string): Promise<void>;
  renameCloud(scopeId: string, mountId: string, name: string): Promise<void>;
  removeCloud(scopeId: string, mountId: string): Promise<void>;
  /** What the vault's contents folders hold that no connection names. */
  contentsStrays(scopeId: string): Promise<StrayEntry[]>;
  /** Registers a stray link as a folder connection under its name, to its folder or to `path`. */
  adoptStray(
    scopeId: string,
    contentsRoot: string,
    name: string,
    path?: string,
  ): Promise<CloudConnection>;
  /** Removes a stray: a link by itself, anything else to the system trash. */
  removeStray(scopeId: string, contentsRoot: string, name: string): Promise<void>;
  /** Whether the connection may change its folder; a connected folder is linked again. */
  setCloudAccess(scopeId: string, mountId: string, access: CloudAccess): Promise<void>;
  /** Shows the connected folder in the system file manager, for adding files there. */
  openCloudFolder(scopeId: string, mountId: string): Promise<void>;
  /** Creates an empty Markdown note in an editable connected folder and returns it. */
  createCloudNote(scopeId: string, directory: string, name: string): Promise<Document>;
  /**
   * Adds a file or folder in `directory` of the vault's knowledge or of an
   * editable connected folder, as a file manager does. Never replaces an entry.
   */
  createEntry(scopeId: string, directory: string, entry: NewEntry): Promise<Entry>;
  /** Writes the next piece of a brought-in file; the last one completes it. */
  appendEntry(upload: string, bytes: Uint8Array): Promise<void>;
  /** Removes a brought-in file that could not be written whole. */
  discardEntry(upload: string): Promise<void>;
  /**
   * Renames or moves a file or folder of the vault's knowledge, or inside one
   * editable connected folder. `to` is the full new path; an existing entry is
   * never replaced. In knowledge the links into it, its comments and the device's
   * records follow, as they do for a note.
   */
  moveEntry(scopeId: string, from: string, to: string): Promise<EntryMove>;
  /**
   * How many links a move of a file or folder of knowledge into another vault
   * would break: links never cross vaults (ADR 038).
   */
  vaultMoveLinks(scopeId: string, path: string): Promise<{ links: number; incomplete: boolean }>;
  /**
   * Moves a file or folder of the vault's knowledge into `directory` of another
   * vault's knowledge, keeping its name or taking a free one. A note's managed
   * images are copied with it and its comments follow; links to and from it break.
   */
  moveToVault(
    scopeId: string,
    path: string,
    toScopeId: string,
    directory: string,
  ): Promise<EntryMove>;
  /**
   * Copies a file or folder of a vault's knowledge or connected folders into
   * `directory` of a vault's knowledge or of an editable connected folder, as a
   * file manager's paste does: under its name or the first free one, never
   * replacing an entry. A copy within knowledge keeps its links leading where
   * the original's did.
   */
  copyEntry(scopeId: string, path: string, toScopeId: string, directory: string): Promise<Entry>;
  /**
   * Deletes a file or folder of the vault's knowledge, of its Schema layer
   * (except `.irori` and `.git`) or of an editable connected folder. A note of
   * knowledge goes to irori's deleted notes; anything else to the system trash.
   */
  trashEntry(scopeId: string, path: string): Promise<void>;
  /**
   * Puts a file's or folder's path on the clipboard, as a file manager's menu does:
   * the full path on this computer, or the path from the vault's root with `/`.
   * Returns the text put there.
   */
  /** `from` is a note a relative path is to be read from, else the vault's folder. */
  copyEntryPath(scopeId: string, path: string, absolute: boolean, from?: string): Promise<string>;
  /** Shows a file or folder of the vault in the system file manager. */
  revealEntry(scopeId: string, path: string): Promise<void>;
  /**
   * Copies a file or folder of the vault's knowledge or contents into a folder of
   * this computer the person picks, as a download from an SSH host is (ADR 084).
   * Returns where the copy is, or null when no folder was picked.
   */
  downloadEntry(scopeId: string, path: string): Promise<string | null>;
  spaces(): Promise<Space[]>;
  /** The vaults this device lists whose folders could not be opened, with why. */
  unavailableVaults(): Promise<UnavailableVault[]>;
  /** Tries an unavailable vault's folder again, as when irori starts; refuses with why. */
  retryVault(scopeId: string): Promise<Space>;
  chooseFolder(): Promise<string | null>;
  /** The folder the vault's agents work in. */
  workFolder(scopeId: string): Promise<WorkFolder>;
  /** Chooses the folder the vault's agents work in on this device; `null` for the default. */
  setWorkFolder(scopeId: string, folder: string | null): Promise<WorkFolder>;
  /** Shows the vault's work folder in the system file manager, making the default one first. */
  openWorkFolder(scopeId: string): Promise<void>;
  /**
   * Registers a folder as a vault; `category` and `layers` go into a
   * declaration irori writes, never over one the folder has (ADR 072).
   */
  register(
    root: string,
    name: string,
    category?: Category,
    layers?: import('./layers').NamedLayer[],
  ): Promise<Space>;
  /** The SSH hosts this device knows, with whether each is connected (ADR 061). */
  remoteHosts(): Promise<import('./remote-hosts').RemoteHost[]>;
  /**
   * The hosts the person's ssh configuration names, as VS Code's Remote-SSH lists
   * them: one is added as an SSH host by its name alone. Read each time; nothing
   * is written to that configuration.
   */
  sshConfigHosts(): Promise<import('./remote-hosts').SshConfigHost[]>;
  /**
   * Answers what `ssh` asks while it signs in to a host (`RemoteHost.asking`); `null`
   * gives no answer and ends that login. The answer is handed to `ssh` and kept nowhere.
   */
  answerRemoteHost(hostId: string, questionId: string, answer: string | null): Promise<void>;
  /** Adds an SSH host, or changes one's name, destination or port. */
  saveRemoteHost(
    input: import('./remote-hosts').RemoteHostInput,
  ): Promise<import('./remote-hosts').RemoteHost>;
  /** Forgets an SSH host; one whose vaults are still on this device's list is refused. */
  removeRemoteHost(id: string): Promise<void>;
  /** Connects to an SSH host now, putting irori's vault host there first when it is missing. */
  connectRemoteHost(id: string): Promise<import('./remote-hosts').RemoteHost>;
  /** The folders in a folder of an SSH host, its home when none is named, for choosing a vault's. */
  remoteFolders(hostId: string, path?: string): Promise<import('./remote-hosts').RemoteFolders>;
  /**
   * Registers a folder of an SSH host as a vault. One whose id is already
   * registered on this device or on another host is refused.
   */
  registerRemote(
    hostId: string,
    root: string,
    name: string,
    category?: Category,
    layers?: import('./layers').NamedLayer[],
  ): Promise<Space>;
  /** What the first-run guide needs to know about this device before any vault exists (ADR 080). */
  setupCheck(): Promise<import('./setup').SetupCheck>;
  /** Makes the folder new vaults go into by default (`SetupCheck.parent`) and returns it. */
  prepareSetupFolder(): Promise<string>;
  /** `name`, or the first free name after it, for a new folder in `parent`. */
  freeFolder(parent: string, name: string): Promise<string>;
  /** Makes a new folder a Git repository and registers it as a vault. */
  createSpace(input: import('./git').CreateSpace): Promise<import('./git').CreatedSpace>;
  /**
   * Removes a vault from this device and from every workspace. With `trash`,
   * its folder goes to the system trash; otherwise the folder stays as it is.
   */
  removeSpace(scopeId: string, trash: boolean): Promise<void>;
  /**
   * Saves a vault's settings, whole or not at all: its name, look and layers, the places of
   * its notes, and its layers' folders, whose links, comments and records follow a rename.
   */
  saveVaultSettings(scopeId: string, change: VaultSettingsChange): Promise<VaultSettingsSaved>;
  entries(scopeId: string, directory: string): Promise<Entry[]>;
  read(scopeId: string, path: string): Promise<Document>;
  /**
   * What became of a note `read` finds no file for: the one file that holds its version
   * `hash` in the vault since, or, when that cannot be told, a document without a version
   * or text, with the drafts kept of it.
   */
  findNote(scopeId: string, path: string, hash: string): Promise<Document>;
  /** The notes this device keeps drafts of whose files are gone. */
  lostNotes(scopeId: string): Promise<string[]>;
  /** The declared types and relations applied to the pages now, and whether an OKF bundle's folder indexes match them (ADR 060, 028). Writes nothing. */
  ontology(scopeId: string): Promise<import('./ontology').Ontology>;
  /** The knowledge base's pages with their titles and types, for picking a relation's target (ADR 015 stage 2). */
  ontologyPages(scopeId: string): Promise<import('./bundle').PageChoice[]>;
  /** The vault's notes of knowledge, with their icons and titles. */
  notePages(scopeId: string): Promise<import('./note-pages').NotePage[]>;
  /** Generates an OKF bundle's folder indexes from the pages, and writes the files whose bytes change. */
  updateIndexes(scopeId: string): Promise<import('./bundle').IndexUpdate>;
  /** Who typed each line of this text, resolved against the record on this device. */
  noteAuthorship(
    scopeId: string,
    path: string,
    text: string,
  ): Promise<import('./knowledge').NoteAuthorship>;
  /** The comments people left on a Markdown file of this KB (`.irori/comments/<path>.json`). */
  noteComments(scopeId: string, path: string): Promise<import('./comments').NoteComment[]>;
  /** Adds the person's comment to a Markdown file and returns the file's comments. */
  addNoteComment(
    scopeId: string,
    path: string,
    comment: import('./comments').NewComment,
  ): Promise<import('./comments').NoteComment[]>;
  /** Removes one comment from a Markdown file and returns the rest. */
  removeNoteComment(
    scopeId: string,
    path: string,
    id: string,
  ): Promise<import('./comments').NoteComment[]>;
  /** Skill packages this KB declares in `.agents/skills/`, and the ones it retired. */
  skills(scopeId: string): Promise<import('./skills').SkillListing>;
  /** Which user-scope skill directories hold a same-named skill, per declared name. */
  skillReach(scopeId: string): Promise<import('./skill-reach').SkillReach>;
  /** The brain's instructions, Claude Code rules and skill package files, for the Schema settings. */
  schemaSettings(scopeId: string): Promise<import('./schema-settings').SchemaSettings>;
  /** The text of one file the Schema settings edit, whatever its extension. */
  readSchemaFile(scopeId: string, path: string): Promise<Document>;
  /**
   * Creates (`expected` null), replaces (`expected` the hash being replaced) or,
   * with `text` null, deletes one file the Schema settings edit; see
   * `settingKind` in `schema-settings.ts` for the paths it accepts.
   */
  writeSchemaFile(
    scopeId: string,
    path: string,
    text: string | null,
    expected: string | null,
  ): Promise<Document | null>;
  /** Every file of a skill package, as a deletion of the package expects them. */
  skillFiles(scopeId: string, name: string): Promise<import('./schema-settings').SkillFiles>;
  /**
   * Renames a skill package's folder while each `expected` file is as it was read, or with
   * `to` null removes the package while its files are exactly those, from `skillFiles`.
   */
  moveSkill(
    scopeId: string,
    name: string,
    to: string | null,
    expected?: import('./schema-settings').SkillFiles,
  ): Promise<void>;
  /** Keeps a pasted picture, or with `page` a web page's file, beside the note. */
  saveImage(
    scopeId: string,
    note: string,
    bytes: Uint8Array,
    page?: 'html' | 'htm' | 'xhtml',
  ): Promise<string>;
  readImage(scopeId: string, note: string, url: string): Promise<string>;
  /** The bytes of a file a viewer shows (PDF, Office, image), in a KB. */
  viewerBytes(scopeId: string, path: string): Promise<Uint8Array>;
  /** The bytes of any file in a vault, read for a page preview's images, styles and scripts. */
  previewBytes(scopeId: string, path: string): Promise<Uint8Array>;
  /**
   * Shows `text`, a web page at `path`, in a sandboxed preview frame; returns the address to
   * load. `slot` names the preview in this window, and a later call for it replaces its text.
   */
  htmlPreview(
    scopeId: string,
    path: string,
    text: string | null,
    slot: string,
  ): Promise<{ address: string; proof: string }>;
  /** Whether a web address stands in the previewed page's files, not only in its script's words. */
  htmlPreviewWrote(slot: string, address: string): Promise<boolean>;
  /** Forgets a preview `htmlPreview` made, once it is no longer shown. */
  closeHtmlPreview(slot: string): Promise<void>;
  /**
   * The window's account of the keyboard, for the host that lets each key through (ADR 108):
   * the drawn page that has it as the person gave it, by its preview's token, or none; and
   * the last press the window had heard of (`at` of the `mouse` event) when it gave it.
   * `waits` while a page just pressed may still take the keyboard, and what is written
   * meanwhile waits for it; not once the page has had the press and left the keyboard alone.
   */
  pageKeyboard(page: string | null, heard: number, waits: boolean): Promise<void>;
  /**
   * Whether the drawn page a preview's token names takes a turn of its own thread after this
   * call: so a page that tells the window nothing itself is known not to be kept busy
   * (ADR 108). False for one still busy after ten seconds, or gone.
   */
  pageTurn(page: string): Promise<boolean>;
  /**
   * Saves over `doc.hash`, or, without one, makes the file again where there is none; the
   * drafts that wait beside it (`waiting`) stay on this device.
   */
  save(
    doc: Document,
    waiting?: import('./note-drafts').NoteDraft,
    known?: import('./note-drafts').NoteDraft[],
  ): Promise<Document>;
  /**
   * Keeps `doc.text` on this device as the draft on `doc.hash`, over the drafts that wait
   * (`waiting`); that version's own text leaves only those. They take the place of all that
   * this window kept of the note before (`known`): what is stored beyond it is another
   * window's, and stays, as it does over a save.
   */
  draft(
    doc: Document,
    waiting?: import('./note-drafts').NoteDraft,
    known?: import('./note-drafts').NoteDraft[],
  ): Promise<void>;
  /** A new note; with `type`, a page of that declared type with its frontmatter (ADR 015 D6). */
  createNote(scopeId: string, name: string, directory?: string, type?: string): Promise<Document>;
  /** Editable note destinations and the version of `.irori/notes.json`, or null when absent. */
  notesDeclaration(scopeId: string): Promise<import('./notes').NoteSettings | null>;
  /** The KB's declared page properties (`.property/property.json`) and the person's actor id. */
  pageProperties(scopeId: string): Promise<import('./properties').PageProperties>;
  /** Opens today's note at the declared path, creating it from the template on first use. */
  dailyNote(scopeId: string): Promise<Document>;
  /**
   * Opens a file in the application the system chooses. It asks first, unless the person
   * `chose` that with a button that says so. A program is never opened, only shown.
   */
  openExternal(scopeId: string, path: string, chose?: boolean): Promise<void>;
  /** Opens an http or https address from agent output in the user's browser. */
  openUrl(url: string): Promise<void>;
  /**
   * A web page shown in this window (ADR 100), by its guest's id, as a file to attach: its
   * text, the person's selection on it, or a picture of it.
   */
  captureWebPage(
    page: number,
    part: import('./web-pages').WebCapture,
  ): Promise<{ name: string; bytes: Uint8Array }>;
  /**
   * Lets an agent read a web page shown in this window with `irori page` (ADR 101), while
   * the page stays on its site, or takes that back. `webReaders` says who may read it.
   */
  allowWebPage(
    page: number,
    reader: import('./web-pages').PageReader,
    allowed: boolean,
  ): Promise<void>;
  /** Signs out of every site shown in irori: the web pages' cookies, storage and caches go. */
  clearWebData(): Promise<void>;
  deviceSettings(): Promise<DeviceSettings>;
  /** Forget stored split sizes for all windows on this device. */
  resetPanelSizes(): Promise<void>;
  saveDeviceSettings(patch: Partial<DeviceSettings>): Promise<DeviceSettings>;
  agents(): Promise<AgentInfo[]>;
  /** Each CLI as the settings keep it: found or not, what its button runs, and what is being done to it (ADR 115). */
  providers(): Promise<import('./providers').Provider[]>;
  /** Runs the vendor's own installer for a CLI that is not found; answers every CLI as it is afterwards. */
  installProvider(agent: AgentId): Promise<import('./providers').Provider[]>;
  /** Runs the found CLI's own update; answers every CLI as it is afterwards. */
  updateProvider(agent: AgentId): Promise<import('./providers').Provider[]>;
  /**
   * Starts the CLI's own sign-in, which opens its vendor's page in the browser, and
   * answers when it has ended or was stopped. irori reads nothing of it (ADR 115).
   * With a further account, the CLI signs in to it in that account's folder.
   */
  signInProvider(agent: AgentId, account?: string): Promise<import('./providers').Provider[]>;
  /** Stops a sign-in that waits for the person. */
  stopProviderSignIn(agent: AgentId): Promise<import('./providers').Provider[]>;
  /** Runs the CLI's own sign-out, of its own account or of a further one. */
  signOutProvider(agent: AgentId, account?: string): Promise<import('./providers').Provider[]>;
  /**
   * The further accounts of each CLI on this device by the names the person gave them,
   * without asking any CLI: what a conversation's account is chosen from.
   */
  providerAccounts(): Promise<import('./providers').AccountNames>;
  /** Adds a further account of a CLI under the name the person gives: an empty folder to sign in to. */
  addProviderAccount(agent: AgentId, name: string): Promise<import('./providers').Provider[]>;
  renameProviderAccount(
    agent: AgentId,
    account: string,
    name: string,
  ): Promise<import('./providers').Provider[]>;
  /** Signs a further account out where the CLI can, and removes it with its folder. */
  removeProviderAccount(agent: AgentId, account: string): Promise<import('./providers').Provider[]>;
  /** The models the installed CLI offers, read from the CLI and kept per version. Never generates text. */
  agentModels(agent: AgentId, account?: string): Promise<AgentModels>;
  /**
   * The commands and skills the installed CLI offers in this owner's folder,
   * typed as `/name` (ADR 039). Read from the CLI, never generating text; empty
   * for a CLI that lists none.
   */
  agentCommands(scopeId: string, agent: AgentId, account?: string): Promise<AgentCommand[]>;
  /**
   * The owner's conversations (a vault's or the irori agent's), pinned first, then
   * by last update. `workspaceId` picks the irori agent's history of that workspace;
   * a vault's is one history wherever it is opened.
   */
  agentConversations(
    scopeId: string,
    workspaceId?: string,
  ): Promise<import('./conversation').ConversationRow[]>;
  /**
   * One conversation with its queue and the requests its run waits on. Without an
   * id: the one running, else the one whose queue is oldest, else the latest for this CLI.
   */
  agentConversation(
    scopeId: string,
    agent: AgentId,
    conversationId?: string,
    workspaceId?: string,
  ): Promise<import('./conversation').Conversation>;
  /** An id for a new conversation; nothing is written before its first instruction. */
  createConversation(
    scopeId: string,
    agent: AgentId,
    workspaceId?: string,
    /** The vaults the irori agent is handed in it, when not every one of its workspace. */
    chosen?: string[],
  ): Promise<string>;
  /**
   * Every conversation and task of every vault and workspace, also those in the archive
   * and the trash, with those of the SSH hosts that are connected (ADR 113): a login is
   * never begun for it. `scopeId` asks for one vault's alone.
   */
  homeSessions(scopeId?: string): Promise<import('./home').HomeSessions>;
  /**
   * The tasks of a vault, latest first: each has one Sandbox and the sessions that
   * work in it (ADR 112). For the irori agent, those of `workspaceId`'s work place,
   * which is in no vault.
   */
  agentTasks(scopeId: string, workspaceId?: string): Promise<import('./task').TaskSummary[]>;
  /** An id for a new conversation that works in a task's Sandbox, as one more session of it. */
  createTaskConversation(
    scopeId: string,
    agent: AgentId,
    taskId: string,
    workspaceId?: string,
  ): Promise<string>;
  /** Has a conversation that is in no task go on as one more session of a task, in its Sandbox. */
  joinTask(
    scopeId: string,
    conversationId: string,
    taskId: string,
    workspaceId?: string,
  ): Promise<void>;
  /** The name the person gives a task; until then it is named from the request it began with. */
  renameTask(scopeId: string, taskId: string, title: string, workspaceId?: string): Promise<void>;
  /** A task with the files its Sandbox holds now (ADR 113 decision 10). */
  taskSandbox(
    scopeId: string,
    taskId: string,
    workspaceId?: string,
  ): Promise<import('./task').TaskSandbox>;
  /** A file of a Sandbox that no vault shows, as one in a workspace's work place, to be read. */
  taskFileBytes(
    scopeId: string,
    taskId: string,
    file: string,
    workspaceId?: string,
  ): Promise<Uint8Array>;
  /**
   * Moves a file or folder out of a Sandbox to `to`, a path in a vault's Knowledge or
   * Contents. An entry already there is not written over.
   */
  takeOut(
    scopeId: string,
    taskId: string,
    file: string,
    to: import('./task').ResultPlace,
    workspaceId?: string,
  ): Promise<import('./task').ResultPlace>;
  /**
   * Asks the task's agent where what is left in the Sandbox should go, which uses its CLI.
   * Answers when its turn has ended; `taskSandbox` then names what it declared.
   */
  proposeDestinations(scopeId: string, taskId: string, workspaceId?: string): Promise<void>;
  /** Counts the days a Sandbox is kept from now. */
  extendTask(scopeId: string, taskId: string, workspaceId?: string): Promise<void>;
  /** Deletes a Sandbox at once, for good. Refused while a session works there. */
  deleteSandbox(scopeId: string, taskId: string, workspaceId?: string): Promise<void>;
  /**
   * Closes a task: its Sandbox stays until its time. The task's agent then tidies the
   * task's log into a summary, which uses its CLI.
   */
  closeTask(scopeId: string, taskId: string, workspaceId?: string): Promise<void>;
  /** What was done for a task, oldest first, from the work log on this device. */
  taskLog(
    scopeId: string,
    taskId: string,
    workspaceId?: string,
  ): Promise<import('./work-log').TaskLog>;
  /** How many days a Sandbox is kept after its last use, on this device and its SSH hosts. */
  sandboxDays(): Promise<number>;
  chooseSandboxDays(days: number): Promise<number>;
  /** Opens a task's log file in the application the system has for it. */
  openTaskLog(scopeId: string, taskId: string, workspaceId?: string): Promise<void>;
  /** The folder this device keeps the work logs in, and whether it is irori's own. */
  logsFolder(): Promise<LogsFolder>;
  /**
   * Asks for another folder and moves the logs there, or with `usual` back to irori's own.
   * Null when the person chose none.
   */
  chooseLogsFolder(usual?: boolean): Promise<LogsFolder | null>;
  /** Desktop-owned grants and jobs for local external tools; credentials are never returned here. */
  externalConnections(): Promise<import('./external-access').ExternalConnection[]>;
  createExternalConnection(
    input: import('./external-access').ExternalConnectionInput,
  ): Promise<import('./external-access').ExternalConnection>;
  revokeExternalConnection(id: string): Promise<void>;
  /** The twenty newest jobs for the settings view; results stay bounded across IPC. */
  externalJobs(): Promise<import('./external-access').ExternalJob[]>;
  /** Remote control from the person's phone (ADR 092): whether it listens, where, and the paired devices. */
  remoteControl(): Promise<import('./remote-control').RemoteControlStatus>;
  /** Turns remote control on or off, or moves it to another of this device's addresses or ports. */
  setRemoteControl(
    input: import('./remote-control').RemoteControlInput,
  ): Promise<import('./remote-control').RemoteControlStatus>;
  /** A one-time pairing code, shown as a QR code; device keys never cross to the window. */
  pairRemoteDevice(): Promise<import('./remote-control').RemotePairing>;
  cancelRemotePairing(): Promise<void>;
  /** Forgets a paired device: it can no longer reach this desktop. */
  revokeRemoteDevice(id: string): Promise<void>;
  renameConversation(
    conversationId: string,
    title: string,
  ): Promise<import('./conversation').ConversationSummary>;
  pinConversation(
    conversationId: string,
    pinned: boolean,
  ): Promise<import('./conversation').ConversationSummary>;
  archiveConversation(
    conversationId: string,
    archived: boolean,
  ): Promise<import('./conversation').ConversationSummary>;
  /** Closed on the session board, or brought back; kept across restarts (ADR 106). */
  setConversationClosed(conversationId: string, closed: boolean): Promise<void>;
  /**
   * Puts a conversation in the trash, or takes it out again, with the sub-sessions of it
   * (ADR 113). There it is in no list but the home's own of the trash, and after
   * `trashDays` it is deleted for good.
   */
  trashConversation(conversationId: string, trashed: boolean): Promise<void>;
  /**
   * Removes irori's copy only; the CLI's own transcript stays where the CLI keeps it. Out
   * of the trash, the last session of a task takes the task's Sandbox with it.
   */
  deleteConversation(conversationId: string): Promise<void>;
  queueAgentMessage(input: StartRun): Promise<import('./conversation').QueuedMessage[]>;
  removeQueuedMessage(
    conversationId: string,
    id: string,
  ): Promise<import('./conversation').QueuedMessage[]>;
  /** Stops one sub-session of the irori agent's, by its task; the session goes on (ADR 114). */
  stopSubSession(task: string): Promise<void>;
  /**
   * Starts the oldest queued instruction of one of the owner's conversations that
   * is not running, or of the named conversation alone. Each conversation's queue
   * waits only for its own run; null when nothing could start. `follows` says that
   * nobody asked for it: it starts only behind a run that completed here, so a queue
   * that waits for the person stays (ADR 020 D2).
   */
  startNextQueued(
    scopeId: string,
    conversationId?: string,
    workspaceId?: string,
    follows?: boolean,
  ): Promise<string | null>;
  /**
   * Sends one queued instruction now (ADR 056): into the conversation's run in
   * progress when its CLI takes words mid-turn and the run was started as the
   * instruction asks; otherwise that run stops and the instruction starts at once.
   */
  sendQueuedNow(
    scopeId: string,
    conversationId: string,
    queuedId: string,
    workspaceId?: string,
  ): Promise<import('./conversation').SentNow>;
  /**
   * Rewinds a conversation to before one of the person's messages that started a
   * run (ADR 017 D6): it and what followed leave the view, and the next turn goes
   * on from before it. Answers the message, to be edited and sent again.
   */
  rewindConversation(
    scopeId: string,
    conversationId: string,
    eventId: string,
    workspaceId?: string,
  ): Promise<{
    prompt: string;
    attachments?: import('./attachments').AttachmentRef[];
  }>;
  /** Where the files a run changed stand now, for taking its changes back (ADR 105). */
  runFiles(scopeId: string, runId: string): Promise<import('./run-changes').RunFile[]>;
  /**
   * Puts a run's files as they were before it, or as it left them again. A file changed
   * since is left alone; one that could not be written is named in the error.
   */
  putRunFiles(scopeId: string, runId: string, side: import('./run-changes').RunSide): Promise<void>;
  /**
   * A new conversation holding a copy of this one through the end of the run that
   * `eventId` belongs to (ADR 017 D6); answers its id.
   */
  forkConversation(
    scopeId: string,
    conversationId: string,
    eventId: string,
    workspaceId?: string,
  ): Promise<string>;
  start(input: StartRun): Promise<string>;
  /**
   * Which workspace the window shows: the irori agent's screens, Schema settings
   * and terminal use that workspace's folder (ADR 044).
   */
  showWorkspace(workspaceId: string | null): Promise<void>;
  /** The irori agent's folder for a workspace (ADR 044). */
  iroriAgentFolder(workspaceId: string): Promise<import('./you').IroriAgentFolder>;
  /** Chooses it, or the default again with `null`. Nothing is made or moved. */
  setIroriAgentFolder(
    workspaceId: string,
    folder: string | null,
  ): Promise<import('./you').IroriAgentFolder>;
  /** Opens the irori agent's folder for a workspace in the system's file manager. */
  openIroriAgentFolder(workspaceId: string): Promise<void>;
  /**
   * The file a path in an agent's reply names, looked for where its writer
   * works first, then in the workspace's other folders (ADR 044). Null when no
   * file is there; several when only its name was written and it is in more
   * than one place.
   */
  /** The folders a path in an agent's reply may land in, for a workspace (ADR 044). */
  agentPathRoots(workspaceId?: string): Promise<import('./path-links').PathRoot[]>;
  locateAgentPath(
    query: import('./path-links').AgentPathQuery,
  ): Promise<import('./path-links').PathTarget[]>;
  /**
   * The one file a reply's picture or page means, with its bytes on `read`. A vault on an
   * SSH host that is not connected answers `waiting`: nothing here starts a login.
   */
  shownFile(
    query: import('./path-links').AgentPathQuery & { read?: boolean },
  ): Promise<import('./path-links').ShownFile>;
  /** Your AI's folder and whether it is set up; its runs use `id` as their scope. */
  yourAi(): Promise<import('./you').YourAi>;
  /** Writes the starter into an absent or empty folder; never over existing files. */
  createYourAi(): Promise<import('./you').YourAi>;
  /** Writes the standard skills the irori agent's folder lacks; never over a present one. */
  addYourAiSkills(): Promise<import('./you').YourAi>;
  yourAiEntries(path: string): Promise<import('./you').YourAiEntry[]>;
  yourAiRead(path: string): Promise<{ path: string; text: string }>;
  /** The sub-agent each brain gets from your AI, and whether its definition exists. */
  yourAiBrains(scopeIds: string[]): Promise<import('./you').BrainAgent[]>;
  /** The irori agent's routines and those of the workspace's vaults, as this device sees them. */
  routines(workspaceId: string): Promise<import('./routines').Routine[]>;
  /** Starts a routine in the irori agent's folder or a vault, with `text` or a template to finish. */
  createRoutine(
    owner: string,
    name: string,
    text?: string,
  ): Promise<import('./routines').RoutineRef>;
  /** The routine's `routine.yaml`, for the person to edit. */
  routineSource(ref: import('./routines').RoutineRef): Promise<import('./routines').RoutineSource>;
  /** Saves `routine.yaml` unless it changed since `version`; says why it cannot run yet, if so. */
  saveRoutineSource(
    ref: import('./routines').RoutineRef,
    text: string,
    version: string,
  ): Promise<{ version: string; problem?: string }>;
  /** Shows a routine's folder in the system file manager. */
  revealRoutine(ref: import('./routines').RoutineRef): Promise<void>;
  /** Moves a routine's folder to the system trash and forgets its review and runs on this device. */
  deleteRoutine(ref: import('./routines').RoutineRef): Promise<void>;
  /** A routine's files as they are now, and what changed since the person confirmed them. */
  reviewRoutine(ref: import('./routines').RoutineRef): Promise<import('./routines').RoutineReview>;
  /** Starts a routine and returns its run's id; nothing else ever starts one. */
  runRoutine(
    ref: import('./routines').RoutineRef,
    input: import('./routines').RunRoutine,
  ): Promise<string>;
  /** Ends the routine's step in progress; later steps do not run. */
  stopRoutine(ref: import('./routines').RoutineRef): Promise<void>;
  /** Closes a failed run the person saw, which then marks the rail no more. */
  closeRoutineRun(ref: import('./routines').RoutineRef, id: string): Promise<void>;
  /** The routine's runs kept on this device, newest first. */
  routineRuns(ref: import('./routines').RoutineRef): Promise<import('./routines').RoutineRun[]>;
  /** Downloads uv for `.py` routine steps into irori's data, unless it is there already. */
  installPython(): Promise<void>;
  /** The secrets kept on this device, by name only. */
  secrets(): Promise<import('./routines').SecretList>;
  /** Stores or replaces a secret; its value never comes back. */
  setSecret(name: string, value: string): Promise<void>;
  deleteSecret(name: string): Promise<void>;
  /** Stops the run of one conversation, the runs in one space, or every run when neither is named. */
  cancel(scopeId?: string, conversationId?: string): Promise<void>;
  respond(requestId: string, allow: boolean, answers?: AgentAnswers): Promise<void>;
  /** Keeps a file for the next instruction; it is sent by the reference returned. */
  stageAttachment(name: string, bytes: Uint8Array): Promise<import('./attachments').AttachmentRef>;
  /** Forgets a kept file that was not sent; one already sent stays with its conversation. */
  discardAttachment(id: string): Promise<void>;
  /** The bytes of an attached image, for its thumbnail; null when this device lacks it. */
  attachmentImage(id: string, scopeId?: string): Promise<Uint8Array | null>;
  /** Whether this device still keeps an attached file. */
  attachmentHere(id: string): Promise<boolean>;
  /** Opens an attached file in the application the system chooses, asking as `openExternal` does. */
  openAttachment(id: string, chose?: boolean): Promise<void>;
  /**
   * Starts the operating system's dictation in the focused field: macOS 音声入力,
   * Windows voice typing (Win+H). False where irori cannot start it.
   */
  dictate(): Promise<boolean>;
  /** Tells the host which workspaces this window has open as tabs (ADR 051). */
  windowTabs(tabs: import('./workspace-tabs').OpenTab[]): Promise<void>;
  /** The workspaces and vaults irori's other windows have open; closing a tab leaves them be. */
  otherWindows(): Promise<import('./workspace-tabs').OpenTab[]>;
  /**
   * Moves a tab dragged out of this window, let go at the screen point `at`: into the
   * window whose tabs are there (ADR 064), else into a window of its own with its first
   * tab there (ADR 063). True once that window shows it: until then the tab stays here,
   * so nothing it runs is left without a window. False when it could not.
   */
  moveTab(
    tab: import('./workspace-tabs').MovedTab,
    at?: { x: number; y: number },
  ): Promise<boolean>;
  /**
   * The tab dragged out of another window that this window was opened to show, or that
   * was let go on its tabs, with where it was left and, on its tabs, the point across the
   * window it was let go at (ADR 063, 064).
   */
  movedTab(): Promise<
    | { profile: WorkspaceProfile; place?: import('./workspace-tabs').TabPlace; x?: number }
    | undefined
  >;
  /**
   * Where a tab dragged out of this window is on the screen, while it is out of the
   * strip; none once the drag ends there. The window whose tabs are under it shows
   * where the tab would join them (ADR 064).
   */
  dragTab(drag?: { name: string; at: { x: number; y: number } }): Promise<void>;
  /**
   * Opens irori's menu at a point of this window, under the title bar's menu button:
   * on Windows and Linux the window has no menu bar of its own (ADR 054).
   */
  showMenu(x: number, y: number): Promise<void>;
  /**
   * Pastes the system's clipboard into this window's focused field, as the Edit menu's
   * Paste does; the terminal's keys and its menu use it. The clipboard's text never
   * reaches the renderer as an answer: the field takes it in its own paste event.
   */
  pasteText(): Promise<void>;
  onEvent(callback: (event: HostEvent) => void): () => void;
}
declare global {
  interface Window {
    irori: HostAPI;
    iroriFlushDraft?: () => Promise<void>;
  }
}
import type {
  GitStatus,
  GitDiff,
  GitHistory,
  GitConflict,
  GitSyncAction,
  GitTarget,
  CloneRepository,
} from './git';
