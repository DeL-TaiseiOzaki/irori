import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Switch } from '@astryxdesign/core/Switch';
import { Dialog } from './Dialog';
import { Button } from './controls';
import { Icon, type IconName } from './Icon';
import type { VaultSettingsPart } from './BrainSettings';
import { BrainTile } from './BrainTile';
import { UpdateNotice, updateWaiting, useUpdateState } from './UpdateNotice';
import { AccountSection, RestoreEnvironment } from './AccountSync';
import { IroriAgentFolderSection, iroriAgentFolderLabel } from './IroriAgentFolder';
import { RemoteHostsSettings, useRemoteHosts } from './RemoteHosts';
import { ExternalConnectionsSettings } from './ExternalConnections';
import { RemoteControlSettings, remoteControlSummary, useRemoteControl } from './RemoteControl';
import { appVersion } from './branding';
import { ErrorMessage } from './ErrorMessage';
import { shortcut } from './shortcuts';
import { hostEvents } from './host-events';
import { useAction } from './useAction';
import { useChoice } from './useChoice';
import { TerminalShellSetting, terminalShellLabel } from './TerminalShellSetting';
import { vaultNoteLabels } from './VaultNotes';
import { useResource } from './useResource';
import { useWindowItems } from './useWindowItems';
import { useHiddenFiles } from './useHiddenFiles';
import {
  chooseAutomaticUpdateChecks,
  chooseEditorAssistance,
  choosePropertiesFolded,
  useDeviceSettings,
  chooseHiddenFiles,
  chooseLanguage,
  chooseLineSpacing,
  chooseMarkdownFont,
  choosePageMargins,
  chooseTextSize,
  chooseRoutineRuntimes,
  chooseTheme,
  chooseWindowItems,
  currentLanguageChoice,
  currentLineSpacing,
  currentMarkdownFont,
  currentPageMargins,
  currentTextSize,
  currentRoutineRuntimes,
  currentTheme,
} from './device-settings';
import {
  agentAccessModes,
  agentNames,
  lineSpacings,
  markdownFonts,
  pageMargins,
  textSizes,
  themes,
  type AgentAccess,
  type LineSpacing,
  type MarkdownFont,
  type PageMargins,
  type Space,
  type TextSize,
  type Theme,
} from '../domain/types';
import { sharedSchemaId, type YourAi } from '../domain/you';
import { environmentRepository } from '../domain/environment';
import { languages, t, type Language } from '../domain/i18n';
import type { RoutineRuntime } from '../domain/routines';
import {
  everyWindowItem,
  windowItemAreas,
  windowItemDefaults,
  windowItems,
  type WindowItem,
  type WindowItemArea,
} from '../domain/window-items';

const host = window.irori;

// The row already names the CLI. Preserve build suffixes and unfamiliar version formats.
const cliVersionLabel = (version: string) => version.replace(/^codex-cli | \(Claude Code\)$/, '');

// Labels are functions so that they are read in the language of each render.
const themeLabels: Record<Theme, () => string> = {
  system: () => t('システムに合わせる', 'Match system'),
  hearth: () => t('いろり', 'Hearth'),
  light: () => t('ライト', 'Light'),
  dark: () => t('ダーク', 'Dark'),
};

/** What a theme's choice shows; its name stays the full label, kept as its tooltip. */
const themeChoiceLabels: Partial<Record<Theme, () => string>> = {
  system: () => t('システム', 'System'),
};

const fontLabels: Record<MarkdownFont, () => string> = {
  system: () => t('システム', 'System'),
  sans: () => t('ゴシック', 'Sans-serif'),
  rounded: () => t('丸ゴシック', 'Rounded'),
  serif: () => t('明朝', 'Serif'),
  textbook: () => t('教科書体', 'Textbook'),
  mono: () => t('等幅', 'Monospace'),
};

const marginLabels: Record<PageMargins, () => string> = {
  standard: () => t('標準', 'Standard'),
  small: () => t('小', 'Small'),
  minimal: () => t('最小', 'Minimal'),
};

const sizeLabels: Record<TextSize, () => string> = {
  small: () => t('小', 'Small'),
  standard: () => t('標準', 'Standard'),
  large: () => t('大', 'Large'),
  larger: () => t('特大', 'Larger'),
};

/** A note's text size in pixels, as `style.css` sets `--markdown-size` for each. */
const sizePixels: Record<TextSize, number> = { small: 14, standard: 16, large: 18, larger: 20 };

const spacingLabels: Record<LineSpacing, () => string> = {
  compact: () => t('詰める', 'Compact'),
  standard: () => t('標準', 'Standard'),
  relaxed: () => t('広い', 'Relaxed'),
};

const accessLabels: Record<AgentAccess, () => string> = {
  default: () => t('標準（CLI の承認に従う）', "Standard (the CLI's approvals)"),
  'full-access': () => t('フルアクセス', 'Full access'),
};

const accessChoiceLabels: Record<AgentAccess, () => string> = {
  default: () => t('標準', 'Standard'),
  'full-access': () => t('フルアクセス', 'Full access'),
};

/** Where on the window each group of optional controls appears (ADR 059). */
const windowAreaLabels: Record<WindowItemArea, readonly [string, string]> = {
  composer: ['入力欄', 'Composer'],
  conversation: ['会話ヘッダー', 'Column header'],
  beside: ['会話の横', 'Side pane'],
  status: ['ステータスバー', 'Status bar'],
};

const windowItemLabels: Record<WindowItem, readonly [string, string]> = {
  access: ['アクセス', 'Access'],
  model: ['モデルと思考量', 'Model and effort'],
  skill: ['スキル', 'Skill'],
  personLines: ['人が書いた行を伝える', 'Share human-written lines'],
  columns: ['列を追加', 'Add a column'],
  sessions: ['セッションボード', 'Session board'],
  branch: ['ブランチ', 'Branch'],
  version: ['バージョン', 'Version'],
};

// Search and the controls use the same wording, in both supported languages.
const labels = {
  notes: {
    font: ['Markdown フォント', 'Markdown font'],
    size: ['文字の大きさ', 'Text size'],
    spacing: ['行間', 'Line spacing'],
    margins: ['左右の余白', 'Side margins'],
    assistance: ['コード支援', 'Code assistance'],
    fold: ['プロパティを折りたたむ', 'Fold properties'],
    folder: ['ノートの保存先と日次ノート', 'Note folder and daily notes'],
  },
  files: {
    hidden: ['隠しファイルを表示', 'Show hidden files'],
  },
  layout: {
    sizes: ['パネルのサイズ', 'Panel sizes'],
    resetSizes: ['サイズを初期化', 'Reset sizes'],
    lanes: ['ワークスペースの配置', 'Workspace layout'],
    resetLanes: ['配置を初期化', 'Reset layout'],
  },
  agents: {
    access: ['vault agent の新しい会話のアクセス', 'Access for new vault agent conversations'],
    shared: ['共通 Schema', 'Shared Schema'],
    cli: ['この端末の CLI', 'CLIs on this device'],
  },
  vaultAgent: {
    vaultAgent: ['vault agent を使う', 'Use vault agents'],
    models: ['新しい会話のモデルと思考量', 'Model and effort for new conversations'],
  },
  updates: {
    automatic: ['更新を自動で確認', 'Check for updates automatically'],
  },
} as const;

// Each language is named in itself, so it can be found whichever is showing.
const languageLabels: Record<Language, string> = { ja: '日本語', en: 'English' };

/** The groups of the side list, each a frame of its own. */
const groups = [
  { id: 'display', label: () => t('表示', 'Display') },
  { id: 'agents', label: () => t('エージェント', 'Agents') },
  { id: 'automation', label: () => t('自動化', 'Automation') },
  { id: 'places', label: () => t('vault の場所', 'Where vaults live') },
  { id: 'account', label: () => t('アカウントと更新', 'Account and updates') },
] as const;

/** The settings' parts, in the order the side lists them; one shows at a time. */
const parts = [
  {
    id: 'general',
    group: 'display',
    icon: 'appearance',
    label: () => t('言語とテーマ', 'Language and theme'),
  },
  { id: 'notes', group: 'display', icon: 'file', label: () => t('ノートの表示', 'Notes') },
  { id: 'files', group: 'display', icon: 'folder', label: () => t('ファイル一覧', 'File lists') },
  {
    id: 'window',
    group: 'display',
    icon: 'columns',
    label: () => t('画面に出すもの', 'What the window shows'),
  },
  { id: 'layout', group: 'display', icon: 'split', label: () => t('レイアウト', 'Layout') },
  { id: 'agents', group: 'agents', icon: 'users', label: () => t('共通', 'Shared') },
  { id: 'irori-agent', group: 'agents', icon: 'agent', label: () => 'irori agent' },
  { id: 'vault-agent', group: 'agents', icon: 'layers', label: () => 'vault agent' },
  {
    id: 'external-tools',
    group: 'agents',
    icon: 'link',
    label: () => t('外部ツール', 'External tools'),
  },
  {
    id: 'remote-control',
    group: 'agents',
    icon: 'phone',
    label: () => t('リモート操作', 'Remote control'),
  },
  {
    id: 'routines',
    group: 'automation',
    icon: 'routine',
    label: () => t('ルーティン', 'Routines'),
  },
  {
    id: 'terminal',
    group: 'automation',
    icon: 'terminal',
    label: () => t('ターミナル', 'Terminal'),
  },
  { id: 'ssh-hosts', group: 'places', icon: 'server', label: () => t('SSH ホスト', 'SSH hosts') },
  { id: 'account', group: 'account', icon: 'user', label: () => t('アカウント', 'Account') },
  { id: 'updates', group: 'account', icon: 'refresh', label: () => t('更新', 'Updates') },
] as const satisfies readonly {
  id: string;
  group: (typeof groups)[number]['id'];
  icon: IconName;
  label: () => string;
}[];
type Part = (typeof parts)[number];
type PartId = Part['id'];

/** The part on show when the settings last closed, shown again when they next open. */
let lastPart: PartId = 'general';

/** What a part's entry in the side list says of it: its current value, or what it is for. */
type Summary = { text: string; attention?: boolean; badge?: boolean };

/** What a workspace adds to the settings; the start screen has none. */
export type SettingsWorkspace = {
  id: string;
  onResetLanes?: () => Promise<void>;
  currentVault?: { name: string; notes: boolean; open: (part: VaultSettingsPart) => void };
  /** The irori agent; its Schema and the shared one need it set up (ADR 027). */
  you?: YourAi;
  /** The workspace's vaults, whose Schema the vault agent page opens. */
  vaults: readonly Space[];
  /**
   * Opens the Schema dialog on one owner over the settings: the shared Schema, the irori
   * agent's or a vault's. `leave` closes the settings, for a file the dialog opens.
   */
  onSchema: (owner: string, leave: () => void) => void;
  /** Shows the irori agent's own screen. */
  onIroriAgent: () => void;
  /** Sets the irori agent up in its folder: its starter files and standard skills (ADR 025). */
  onCreateIroriAgent: () => Promise<void>;
  /** The irori agent's folder for this workspace changed (ADR 044). */
  onFolderChanged: () => void;
  /** A vault on an SSH host was added from the settings; it joins the workspace (ADR 061). */
  onVaultAdded?: (space: Space) => void;
  /** A vault on an SSH host left this device's list from the settings. */
  onVaultRemoved?: (scopeId: string) => void;
};

/**
 * One choice among a few, each option a tile marked when chosen. The radio keeps
 * the option's full name whatever the tile shows.
 */
function Choices<T extends string>({
  legend,
  description,
  name,
  value,
  options,
  label,
  shown = label,
  render,
  hint,
  detail,
  tone,
  columns = Math.min(options.length, 4),
  children,
  onChange,
}: {
  legend: string;
  /** What the choice changes, under its name. */
  description?: ReactNode;
  name: string;
  value: T;
  options: readonly T[];
  label: (option: T) => string;
  /** A shorter text to show where the label does not fit; the label stays its name. */
  shown?: (option: T) => string;
  render?: (option: T) => ReactNode;
  /** A short measure at the tile's end, such as a size in pixels. */
  hint?: (option: T) => string;
  /** A line under the option's name saying what it does. */
  detail?: (option: T) => string;
  /** An option that lets agents act without asking takes the attention role (ADR 053). */
  tone?: (option: T) => 'attention' | undefined;
  columns?: number;
  /** A note under the tiles, about the option chosen. */
  children?: ReactNode;
  onChange: (option: T) => void;
}) {
  const id = useId();
  return (
    <div className="settings-item">
      <fieldset className={`settings-choices ${name}`}>
        <legend>{legend}</legend>
        {description && <p className="settings-description">{description}</p>}
        <div className="settings-tiles" style={{ '--columns': columns } as CSSProperties}>
          {options.map((option) => {
            const checked = value === option;
            const full = label(option);
            const text = shown(option);
            const line = detail?.(option);
            return (
              <label
                key={option}
                className="settings-tile"
                data-checked={checked}
                data-tone={tone?.(option)}
                title={full}
              >
                <input
                  type="radio"
                  name={name}
                  value={option}
                  checked={checked}
                  aria-label={full}
                  aria-describedby={line ? `${id}${option}` : undefined}
                  onChange={() => onChange(option)}
                />
                {render?.(option)}
                <span className="settings-tile-text">
                  <span className="settings-tile-label">{text}</span>
                  {line && <small id={`${id}${option}`}>{line}</small>}
                </span>
                {hint && (
                  <span className="settings-tile-hint" aria-hidden="true">
                    {hint(option)}
                  </span>
                )}
                <Icon name="check" size={14} className="settings-tile-check" />
              </label>
            );
          })}
        </div>
        {children}
      </fieldset>
    </div>
  );
}

/** A setting that is on or off, as a switch that says which. */
function SwitchRow({
  label,
  description,
  checked,
  busy = false,
  children,
  onChange,
}: {
  label: string;
  description?: ReactNode;
  checked: boolean;
  /** The change is still being made; the switch waits for it. */
  busy?: boolean;
  /** Shown under the description, such as the progress of a change. */
  children?: ReactNode;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="settings-item settings-row">
      <div className="settings-row-text">
        {/* The row's title names Astryx's switch; a press on it turns the switch, as a
            label's would. */}
        <span
          className="settings-row-label"
          id={`${id}-label`}
          onClick={() => !busy && onChange(!checked)}
        >
          {label}
        </span>
        {description && (
          <p className="settings-description" id={`${id}-description`}>
            {description}
          </p>
        )}
        {children}
      </div>
      <Switch
        className="settings-switch"
        size="sm"
        label={label}
        isLabelHidden
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-description` : undefined}
        value={checked}
        isDisabled={busy}
        onChange={(on) => onChange(on)}
      />
    </div>
  );
}

/** A setting kept somewhere else: what it is, and the button that goes there. */
function Row({
  label,
  description,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="settings-item settings-row">
      <div className="settings-row-text">
        <span className="settings-row-label">{label}</span>
        {description && <p className="settings-description">{description}</p>}
      </div>
      {children}
    </div>
  );
}

/** Opens a view of its own; the chevron says it leaves the settings. */
function OpenButton({
  name,
  disabled,
  onClick,
}: {
  /** The button's name where its text alone would not say what it opens. */
  name?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      label={t('開く', 'Open')}
      aria-label={name}
      endIcon={<Icon name="chevron" size={14} />}
      disabled={disabled}
      onClick={onClick}
    />
  );
}

/** Where a row's button would be, when the setting needs a workspace or a setup first. */
function Aside({ children }: { children: ReactNode }) {
  return <span className="settings-row-aside">{children}</span>;
}

/** Rows that belong together, framed, with an optional heading above the frame. */
function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="settings-block">
      {title && <h4>{title}</h4>}
      <div className="settings-group">{children}</div>
    </div>
  );
}

/** One part of the settings: its icon, name, and groups. */
function Page({ part, children }: { part: Part; children: ReactNode }) {
  return (
    <div className="settings-page">
      <header className="settings-page-head">
        <h3>
          <Icon name={part.icon} size={18} />
          {part.label()}
        </h3>
      </header>
      {children}
    </div>
  );
}

function ThemeThumb({ theme }: { theme: Theme }) {
  return (
    <span className="theme-thumb" data-theme-thumb={theme} aria-hidden="true">
      <span className="theme-thumb-chrome" />
      <span className="theme-thumb-stage" />
    </span>
  );
}

function SpacingGlyph({ spacing }: { spacing: LineSpacing }) {
  return (
    <span className={`spacing-glyph spacing-${spacing}`} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

function MarginGlyph({ margins }: { margins: PageMargins }) {
  return (
    <span className={`margin-glyph margin-${margins}`} aria-hidden="true">
      <span />
      <span />
    </span>
  );
}

function WindowDiagram({
  items,
  highlighted,
}: {
  items: Record<WindowItem, boolean>;
  highlighted: WindowItemArea | null;
}) {
  const active = (area: WindowItemArea) => highlighted === area;
  const any = (keys: readonly WindowItem[]) => keys.some((key) => items[key]);
  return (
    <figure className="window-diagram" aria-hidden="true">
      <div className="window-diagram-shell">
        <div className="window-diagram-rail" />
        <div className="window-diagram-stage" />
        <div className="window-diagram-agent">
          <div
            className="window-diagram-zone"
            data-area="conversation"
            data-active={active('conversation')}
          >
            <span className="window-diagram-bar" data-on={any(['columns'])} />
          </div>
          <div className="window-diagram-thread" />
          <div
            className="window-diagram-zone"
            data-area="composer"
            data-active={active('composer')}
          >
            <span className="window-diagram-chip" data-on={items.access || items.model} />
            <span className="window-diagram-chip" data-on={items.skill} />
            <span className="window-diagram-chip" data-on={items.personLines} />
          </div>
        </div>
        <div
          className="window-diagram-zone window-diagram-beside"
          data-area="beside"
          data-active={active('beside')}
          data-on={items.sessions}
        >
          <span className="window-diagram-card" data-on={items.sessions} />
          <span className="window-diagram-card" data-on={items.sessions} />
        </div>
      </div>
      <div
        className="window-diagram-zone window-diagram-status"
        data-area="status"
        data-active={active('status')}
      >
        <span className="window-diagram-pill" data-on={items.branch} />
        <span className="window-diagram-pill" data-on={items.version} />
      </div>
    </figure>
  );
}

function NotePreview() {
  return (
    <figure className="settings-preview" aria-label={t('ノートの見本', 'A sample note')}>
      <div className="settings-preview-page">
        <p className="settings-preview-title">{t('朝のメモ', 'Morning note')}</p>
        <p>
          {t(
            '考えを一行ずつ置いていく。フォントや文字の大きさ、余白を整えると、静かな紙面が立ち上がる。',
            'Set one thought down at a time. Type, size, and margins shape a quiet page at once.',
          )}
        </p>
      </div>
    </figure>
  );
}

/** Changes of a runtime still under way, kept while the settings close and open again. */
const runtimeChanges = new Map<RoutineRuntime, Promise<boolean>>();

/**
 * Whether routines may use one runtime on this device (ADR 016 D3). Python
 * downloads uv first, which takes a while; turning it off keeps the download.
 * Read again whenever the settings open, since a routine's row can add one too.
 */
function useRuntime(name: RoutineRuntime, onError: (error: unknown) => void) {
  const enabled = useDeviceSettings().routineRuntimes.includes(name);
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(() => runtimeChanges.has(name));
  const alive = useRef(true);
  const follow = (change: Promise<boolean>) =>
    void change.then((value) => {
      if (!alive.current) return;
      setOn(value);
      setBusy(false);
    });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const read = () => {
    const change = runtimeChanges.get(name);
    setBusy(!!change);
    if (change) follow(change);
    else setOn(currentRoutineRuntimes().includes(name));
  };
  const choose = (next: boolean) => {
    setOn(next);
    setBusy(true);
    const change = (async () => {
      if (next && name === 'python') await host.installPython();
      const others = currentRoutineRuntimes().filter((item) => item !== name);
      await chooseRoutineRuntimes(next ? [...others, name] : others);
      return next;
    })()
      .catch((error: unknown) => {
        onError(error);
        return !next;
      })
      .finally(() => runtimeChanges.delete(name));
    runtimeChanges.set(name, change);
    follow(change);
  };
  return { on: busy ? on : enabled, busy, choose, read };
}

/**
 * The startup screen has no rail, so the language is offered there on its own:
 * one button naming the other language in that language, which a reader who
 * cannot read the current one can still find.
 */
export function LanguageSwitch({ onError }: { onError: (error: unknown) => void }) {
  const [language, choose] = useChoice<Language>(currentLanguageChoice, chooseLanguage, onError);
  const other = languages.find((option) => option !== language) ?? 'ja';
  return (
    <Button
      variant="ghost"
      lang={other}
      icon={<Icon name="language" size={14} />}
      label={languageLabels[other]}
      onClick={() => choose(other)}
    />
  );
}

/**
 * The settings (ADR 057): the side lists their parts in framed groups — the
 * display, the agents (what applies to all of them, the irori agent and the
 * vault agents), routines, and the account with updates — each with its current
 * value, and the part chosen shows beside it. The rail opens them in a
 * workspace; the start screen opens them before any workspace is, without what
 * needs one.
 */
export function Settings({
  start = false,
  vaultAgent,
  onVaultAgent,
  agentAccess,
  onAgentAccess,
  onRestored,
  workspace,
  onError,
}: {
  /** Opened from the start screen, whose footer already offers updates. */
  start?: boolean;
  /** Each vault's own agent and its Schema layer are offered (ADR 021). */
  vaultAgent: boolean;
  onVaultAgent: (on: boolean) => void;
  /** The access a new vault agent conversation starts in (ADR 009). */
  agentAccess: AgentAccess;
  onAgentAccess: (access: AgentAccess) => void;
  /** The environment saved on the account was restored here (ADR 026). */
  onRestored: () => Promise<void>;
  /** The workspace open in this window, with what only it can offer. */
  workspace?: SettingsWorkspace;
  onError: (error: unknown) => void;
}) {
  const updates = useUpdateState(host);
  const [open, setOpen] = useState(false),
    [restoring, setRestoring] = useState(false),
    [restores, setRestores] = useState(0),
    [activeWindowArea, setActiveWindowArea] = useState<WindowItemArea | null>(null);
  const shownParts = parts;
  const device = useDeviceSettings();
  const reset = useAction();
  const [resetDone, setResetDone] = useState<'panels' | 'lanes'>();
  function resetLayout(kind: 'panels' | 'lanes') {
    setResetDone(undefined);
    const action = kind === 'panels' ? () => host.resetPanelSizes() : workspace?.onResetLanes;
    if (action)
      void reset.run(action).then((ok) => {
        if (ok) setResetDone(kind);
      });
  }
  const [part, setPart] = useState<PartId>(lastPart);
  // Each CLI's version, asked for while the part that lists them is on show.
  const clis = useResource(() => host.agents(), [], { enabled: open && part === 'agents' });
  const [theme, chooseThemeValue] = useChoice(currentTheme, chooseTheme, onError);
  const [font, chooseFont] = useChoice(currentMarkdownFont, chooseMarkdownFont, onError);
  const [margins, chooseMargins] = useChoice(currentPageMargins, choosePageMargins, onError);
  const [size, chooseSize] = useChoice(currentTextSize, chooseTextSize, onError);
  const [spacing, chooseSpacing] = useChoice(currentLineSpacing, chooseLineSpacing, onError);
  const [language, chooseLanguageValue] = useChoice<Language>(
    currentLanguageChoice,
    chooseLanguage,
    onError,
  );
  const setup = useAction();
  // The window's optional controls (ADR 059); a choice shows on the window at once.
  const items = useWindowItems();
  const chooseItems = (choices: Parameters<typeof chooseWindowItems>[0]) =>
    void chooseWindowItems(choices).catch(onError);
  const itemsShown = windowItems.filter((item) => items[item]).length;
  // The file lists' hidden files; a choice shows in every tree at once.
  const hiddenFiles = useHiddenFiles();
  const javascript = useRuntime('javascript', onError);
  const python = useRuntime('python', onError);
  const remote = useRemoteHosts().hosts ?? [];
  const remoteControl = useRemoteControl().status;
  const label = t(
    `設定（テーマ：${themeLabels[theme]()}、Markdown：${fontLabels[font]()}、言語：${languageLabels[language]}）`,
    `Settings (theme: ${themeLabels[theme]()}, Markdown: ${fontLabels[font]()}, language: ${languageLabels[language]})`,
  );
  const show = () => {
    setResetDone(undefined);
    reset.setError('');
    javascript.read();
    python.read();
    setPart(shownParts.some((item) => item.id === lastPart) ? lastPart : shownParts[0].id);
    setOpen(true);
  };
  const close = () => setOpen(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== ',' ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        (event.target instanceof Element && event.target.closest('.terminal-panel'))
      )
        return;
      // Another dialog, on its own or over the settings, keeps the shortcut.
      const modals = [...document.querySelectorAll('dialog[open]')];
      if (modals.some((modal) => !modal.classList.contains('settings-dialog'))) return;
      event.preventDefault();
      if (open) close();
      else show();
    };
    window.addEventListener('keydown', onKeyDown);
    // The macOS app menu's Settings… opens them too; ⌘, the page took does not reach it.
    const stop = hostEvents.onEvent((event) => {
      if (event.type === 'openSettings' && !open && !document.querySelector('dialog[open]')) show();
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stop();
    };
  }, [open, shownParts]);
  const choosePart = (id: PartId) => {
    lastPart = id;
    setPart(id);
  };
  const you = workspace?.you?.state === 'ready' ? workspace.you : undefined;
  // Over the settings, which it returns to when it closes, as a vault's settings do.
  const openSchema = (owner: string) => workspace?.onSchema(owner, close);
  const waiting = updateWaiting(updates);
  const list = t('・', ', ');
  const summary = (id: PartId): Summary => {
    switch (id) {
      case 'general':
        return {
          text: `${languageLabels[language]}${list}${(themeChoiceLabels[theme] ?? themeLabels[theme])()}`,
        };
      case 'notes':
        return { text: `${fontLabels[font]()}${list}${sizePixels[size]}px` };
      case 'files':
        return {
          text: hiddenFiles
            ? t('隠しファイル：表示', 'Hidden files: shown')
            : t('隠しファイル：非表示', 'Hidden files: not shown'),
        };
      case 'layout':
      case 'terminal':
        return { text: '' };
      case 'window':
        return {
          text: `${itemsShown} / ${windowItems.length}`,
        };
      case 'agents':
        return {
          text: accessChoiceLabels[agentAccess](),
          attention: agentAccess === 'full-access',
        };
      case 'irori-agent':
        return { text: '' };
      case 'external-tools':
        return { text: t('CLI・MCP の接続', 'CLI and MCP connections') };
      case 'remote-control':
        return remoteControlSummary(remoteControl);
      case 'vault-agent':
        return { text: vaultAgent ? t('オン', 'On') : t('オフ', 'Off') };
      case 'routines':
        return {
          text: [javascript.on && 'JavaScript', python.on && 'Python'].filter(Boolean).join(list),
        };
      case 'ssh-hosts': {
        const connected = remote.filter((item) => item.state === 'connected').length;
        const count = t(
          `${remote.length} 台`,
          `${remote.length} host${remote.length === 1 ? '' : 's'}`,
        );
        return {
          text: !remote.length
            ? ''
            : connected
              ? t(`${count}・接続 ${connected}`, `${count}, ${connected} connected`)
              : count,
          attention: remote.some((item) => item.state === 'error'),
        };
      }
      case 'account':
        return { text: '' };
      case 'updates':
        return {
          text: waiting ? `${appVersion}${list}${t('更新あり', 'Update available')}` : appVersion,
          badge: waiting,
        };
    }
  };
  const vault = workspace?.currentVault;
  const vaultLink = (label: string, part: VaultSettingsPart) => (
    <Row label={label} description={vault?.name}>
      {vault && part === 'notes' && !vault.notes ? (
        <Aside>{t('要 Knowledge', 'Needs Knowledge')}</Aside>
      ) : vault ? (
        // Over the settings, which it returns to when it closes.
        <OpenButton
          name={t(vault.name + ' の設定を開く', 'Open settings for ' + vault.name)}
          onClick={() => vault.open(part)}
        />
      ) : (
        <Aside>{t('要 vault', 'Needs a vault')}</Aside>
      )}
    </Row>
  );
  const needsWorkspace = <Aside>{t('要ワークスペース', 'Needs workspace')}</Aside>;
  const pages: Record<PartId, () => ReactNode> = {
    general: () => (
      <Group>
        <Choices
          legend={t('言語', 'Language')}
          name="language"
          value={language}
          options={languages}
          label={(option) => languageLabels[option]}
          onChange={chooseLanguageValue}
        />
        <Choices
          legend={t('テーマ', 'Theme')}
          name="theme"
          value={theme}
          options={themes}
          label={(option) => themeLabels[option]()}
          shown={(option) => (themeChoiceLabels[option] ?? themeLabels[option])()}
          render={(option) => <ThemeThumb theme={option} />}
          onChange={chooseThemeValue}
        />
      </Group>
    ),
    notes: () => (
      <>
        <div className="settings-preview-stick">
          <NotePreview />
        </div>
        <Group>
          <Choices
            legend={t(...labels.notes.font)}
            name="markdown-font"
            value={font}
            options={markdownFonts}
            columns={3}
            label={(option) => fontLabels[option]()}
            render={(option) => (
              <span className={`font-swatch font-${option}`} aria-hidden="true">
                文
              </span>
            )}
            onChange={chooseFont}
          />
          <Choices
            legend={t(...labels.notes.size)}
            name="text-size"
            value={size}
            options={textSizes}
            label={(option) => sizeLabels[option]()}
            hint={(option) => `${sizePixels[option]}px`}
            onChange={chooseSize}
          />
          <Choices
            legend={t(...labels.notes.spacing)}
            name="line-spacing"
            value={spacing}
            options={lineSpacings}
            label={(option) => spacingLabels[option]()}
            render={(option) => <SpacingGlyph spacing={option} />}
            onChange={chooseSpacing}
          />
          <Choices
            legend={t(...labels.notes.margins)}
            name="page-margins"
            value={margins}
            options={pageMargins}
            label={(option) => marginLabels[option]()}
            render={(option) => <MarginGlyph margins={option} />}
            onChange={chooseMargins}
          />
        </Group>
        <Group>
          <SwitchRow
            label={t(...labels.notes.assistance)}
            description={t(
              'この端末のソースエディタと Markdown のコードブロックに適用します。',
              'Applies to source editors and Markdown code blocks on this device.',
            )}
            checked={device.editorAssistance}
            onChange={(on) => void chooseEditorAssistance(on).catch(onError)}
          />
          <SwitchRow
            label={t(...labels.notes.fold)}
            description={t(
              'すべてのページに適用します。ページで開閉するとこの設定も変わります。',
              'Applies to all pages. Expanding or folding properties on a page changes this setting too.',
            )}
            checked={device.propertiesFolded}
            onChange={(on) => void choosePropertiesFolded(on).catch(onError)}
          />
          {vaultLink(t(...labels.notes.folder), 'notes')}
        </Group>
      </>
    ),
    files: () => (
      <Group>
        <SwitchRow
          label={t(...labels.files.hidden)}
          description={t(
            '名前が . で始まるファイルとフォルダ（.env、.gitignore、.claude など）をファイル一覧に出します。オフにすると一覧から外れるだけで、ファイルはそのまま残ります。',
            'Lists files and folders whose names begin with a dot, such as .env, .gitignore and .claude. Turned off, they only leave the lists; the files stay as they are.',
          )}
          checked={hiddenFiles}
          onChange={(on) => void chooseHiddenFiles(on).catch(onError)}
        />
      </Group>
    ),
    terminal: () => (
      <Group>
        <TerminalShellSetting onError={onError} />
      </Group>
    ),
    layout: () => (
      <Group>
        <Row
          label={t(...labels.layout.sizes)}
          description={t(
            'この端末の全ウィンドウで、パネルの幅、各セクションとターミナルの高さを既定に戻します。',
            'Restore default panel widths, section heights and terminal height in every window on this device.',
          )}
        >
          <Button
            label={t(...labels.layout.resetSizes)}
            disabled={reset.busy}
            onClick={() => resetLayout('panels')}
          />
        </Row>
        <Row
          label={t(...labels.layout.lanes)}
          description={t(
            '現在の vault のレーンを残し、ツリーとページを表示します。開いているファイルや会話は残ります。',
            'Keep the current vault in a single lane with its tree and page visible. Open files and conversations are kept.',
          )}
        >
          {workspace?.onResetLanes ? (
            <Button
              label={t(...labels.layout.resetLanes)}
              disabled={reset.busy}
              onClick={() => resetLayout('lanes')}
            />
          ) : (
            needsWorkspace
          )}
        </Row>
        {reset.error && <ErrorMessage text={reset.error} />}
        {resetDone && (
          <p className="settings-item settings-note" role="status">
            {resetDone === 'panels'
              ? t('パネルのサイズを初期化しました。', 'Panel sizes reset.')
              : t('このワークスペースの配置を初期化しました。', 'Workspace layout reset.')}
          </p>
        )}
      </Group>
    ),
    window: () => (
      <>
        <WindowDiagram items={items} highlighted={activeWindowArea} />
        <Group>
          <Row label={t('表示項目', 'Controls')}>
            <span className="settings-row-actions">
              <Button
                label={t('既定に戻す', 'Back to default')}
                disabled={windowItems.every((item) => items[item] === windowItemDefaults[item])}
                onClick={() => chooseItems(windowItemDefaults)}
              />
              <Button
                label={t('すべて出す', 'Show all')}
                disabled={itemsShown === windowItems.length}
                onClick={() => chooseItems(everyWindowItem(true))}
              />
            </span>
          </Row>
        </Group>
        {windowItemAreas.map((area) => (
          <div
            key={area.id}
            onMouseEnter={() => setActiveWindowArea(area.id)}
            onMouseLeave={() => setActiveWindowArea((prev) => (prev === area.id ? null : prev))}
            onFocus={() => setActiveWindowArea(area.id)}
            onBlur={() => setActiveWindowArea((prev) => (prev === area.id ? null : prev))}
          >
            <Group title={t(...windowAreaLabels[area.id])}>
              {area.items.map((item) => (
                <SwitchRow
                  key={item}
                  label={t(...windowItemLabels[item])}
                  checked={items[item]}
                  onChange={(on) => chooseItems({ [item]: on })}
                />
              ))}
            </Group>
          </div>
        ))}
      </>
    ),
    agents: () => (
      <>
        <Group>
          <Choices
            legend={t(...labels.agents.access)}
            name="agent-access"
            value={agentAccess}
            options={agentAccessModes}
            label={(option) => accessLabels[option]()}
            shown={(option) => accessChoiceLabels[option]()}
            tone={(option) => (option === 'full-access' ? 'attention' : undefined)}
            onChange={onAgentAccess}
          >
            {/* A warning, which ADR 077 keeps: what full access lets an agent do. */}
            {agentAccess === 'default' && (
              <p className="settings-note">
                {t(
                  'irori agent は常にフルアクセスで動作し、承認なしでコマンドを実行しファイルを変更できます。',
                  'The irori agent always has full access and can run commands and change files without approval.',
                )}
              </p>
            )}
            {agentAccess === 'full-access' && (
              <p className="settings-note attention">
                {t(
                  'vault agent の新しい会話は、すべてフルアクセスで始まります（irori agent はいつもフルアクセスです）。エージェントは承認を求めずにコマンドを実行してファイルを変更し、あなたのユーザーで届く範囲すべてに届きます。',
                  "Every new conversation of the vault agents starts in full access (the irori agent's always does): agents run commands and change files without asking, and reach anything your user account can.",
                )}
              </p>
            )}
          </Choices>
        </Group>
        <Group>
          <Row label={t(...labels.agents.shared)}>
            {!workspace ? (
              needsWorkspace
            ) : you ? (
              <OpenButton
                name={t('共通 Schema を開く', 'Open the shared Schema')}
                onClick={() => openSchema(sharedSchemaId)}
              />
            ) : (
              <Aside>{t('irori agent が必要', 'Needs the irori agent')}</Aside>
            )}
          </Row>
        </Group>
        <Group title={t(...labels.agents.cli)}>
          {clis.data ? (
            clis.data.map((cli) => (
              <Row
                key={cli.id}
                label={agentNames[cli.id]}
                description={
                  cli.available ? (
                    <span className="mono">{cliVersionLabel(cli.version)}</span>
                  ) : undefined
                }
              >
                <Aside>{cli.available ? t('使えます', 'Ready') : t('未検出', 'Not found')}</Aside>
              </Row>
            ))
          ) : (
            <p className="settings-item settings-empty" role="status">
              {clis.error
                ? t('CLI を確認できませんでした。', 'Could not check the CLIs.')
                : t('CLI を確認中…', 'Checking the CLIs…')}
            </p>
          )}
        </Group>
      </>
    ),
    'irori-agent': () => (
      <Group>
        <div className="settings-item settings-folder">
          {workspace ? (
            <IroriAgentFolderSection
              workspaceId={workspace.id}
              onChanged={workspace.onFolderChanged}
            />
          ) : (
            <div className="settings-row-text">
              <span className="settings-row-label">{t('Schema フォルダ', 'Schema folder')}</span>
              {needsWorkspace}
            </div>
          )}
        </div>
        {workspace?.you?.state === 'missing' && (
          <div className="settings-item settings-folder">
            <div className="settings-row settings-row-flat">
              <div className="settings-row-text">
                <span className="settings-row-label">
                  {t('irori agent を用意する', 'Set up the irori agent')}
                </span>
              </div>
              <Button
                label={setup.busy ? t('用意しています…', 'Setting up…') : t('用意する', 'Set up')}
                disabled={setup.busy}
                onClick={() => void setup.run(workspace.onCreateIroriAgent)}
              />
            </div>
            {setup.error && <ErrorMessage text={setup.error} />}
          </div>
        )}
        <Row label="Schema">
          {!workspace ? (
            needsWorkspace
          ) : you ? (
            <OpenButton
              name={t('irori agent の Schema を開く', "Open the irori agent's Schema")}
              onClick={() => openSchema(you.id)}
            />
          ) : (
            <Aside>{t('irori agent が必要', 'Needs the irori agent')}</Aside>
          )}
        </Row>
        {workspace && you && (
          <Row label={t('irori agent の画面', "The irori agent's screen")}>
            <OpenButton
              name={t('irori agent の画面を開く', "Open the irori agent's screen")}
              onClick={() => {
                close();
                workspace.onIroriAgent();
              }}
            />
          </Row>
        )}
      </Group>
    ),
    'vault-agent': () => (
      <>
        <Group>
          <SwitchRow
            label={t(...labels.vaultAgent.vaultAgent)}
            checked={vaultAgent}
            onChange={onVaultAgent}
          />
          {vaultLink(t(...labels.vaultAgent.models), 'models')}
        </Group>
        {(!workspace || (vaultAgent && workspace.vaults.length > 0)) && (
          <Group title={t('各 vault の Schema', "Each vault's Schema")}>
            {!workspace ? (
              <Row label={t('vault ごとの Schema', "Each vault's Schema")}>{needsWorkspace}</Row>
            ) : (
              workspace.vaults.map((vault) => (
                <Row
                  key={vault.scopeId}
                  label={
                    <span className="settings-vault">
                      <BrainTile space={vault} size={20} />
                      <span>{vault.name}</span>
                    </span>
                  }
                >
                  <OpenButton
                    name={t(`${vault.name} の Schema を開く`, `Open the Schema of ${vault.name}`)}
                    onClick={() => openSchema(vault.scopeId)}
                  />
                </Row>
              ))
            )}
          </Group>
        )}
      </>
    ),
    routines: () => (
      <Group>
        <SwitchRow
          label="JavaScript"
          description={<span className="mono">.js · .mjs · .cjs</span>}
          checked={javascript.on}
          busy={javascript.busy}
          onChange={javascript.choose}
        />
        <SwitchRow
          label="Python"
          description={<span className="mono">.py · uv</span>}
          checked={python.on}
          busy={python.busy}
          onChange={python.choose}
        >
          {python.busy && python.on && (
            <p className="settings-progress" role="status">
              <Icon name="loader" size={13} />
              {t('uv をダウンロードして準備しています…', 'Downloading and preparing uv…')}
            </p>
          )}
        </SwitchRow>
      </Group>
    ),
    'ssh-hosts': () => (
      <RemoteHostsSettings
        onVaultAdded={workspace?.onVaultAdded}
        onVaultRemoved={workspace?.onVaultRemoved}
      />
    ),
    'external-tools': () => <ExternalConnectionsSettings workspaceId={workspace?.id} />,
    'remote-control': () => <RemoteControlSettings />,
    account: () => (
      <Group>
        <div className="settings-item">
          <AccountSection
            heading={false}
            revision={restores}
            onRestore={() => setRestoring(true)}
          />
        </div>
      </Group>
    ),
    updates: () => (
      <Group>
        <SwitchRow
          label={t(...labels.updates.automatic)}
          description={t(
            '配布版では起動後と約1時間ごとに確認します。オフでも手動で確認できます。',
            'Installed copies check shortly after startup and about once an hour. You can always check manually.',
          )}
          checked={device.automaticUpdateChecks}
          onChange={(on) => void chooseAutomaticUpdateChecks(on).catch(onError)}
        />
        <section className="settings-item settings-updates" aria-label={t('更新', 'Updates')}>
          <UpdateNotice host={host} />
        </section>
      </Group>
    ),
  };
  const current = shownParts.find((item) => item.id === part) ?? shownParts[0];
  return (
    <>
      {start ? (
        <Button
          variant="ghost"
          icon={<Icon name="sliders" size={14} />}
          label={t('設定', 'Settings')}
          aria-label={label}
          aria-haspopup="dialog"
          title={`${label} · ${shortcut(',')}`}
          onClick={show}
        />
      ) : (
        <button
          type="button"
          className="rail-button settings-trigger"
          aria-label={label}
          aria-haspopup="dialog"
          // In the rail, the slot's label is the hint, as for the rail's other buttons.
          onClick={show}
        >
          <Icon name="sliders" size={18} />
          {waiting && (
            <span className="rail-badge" aria-label={t('更新あり', 'Update available')} />
          )}
        </button>
      )}
      {open && (
        <Dialog
          label={t('設定', 'Settings')}
          className="modal-dialog settings-dialog"
          closeOnBackdrop
          onClose={close}
        >
          <SettingsSheet
            parts={shownParts}
            current={current.id}
            summary={summary}
            onChoose={choosePart}
            onClose={close}
          >
            <Page key={current.id} part={current}>
              {pages[current.id]()}
            </Page>
          </SettingsSheet>
        </Dialog>
      )}
      {restoring && (
        <RestoreEnvironment
          onClose={() => setRestoring(false)}
          onRestored={() => {
            setRestores((value) => value + 1);
            return onRestored();
          }}
        />
      )}
    </>
  );
}

// Include actions in child components and common search terms as well as
// the two versions of every label. Only use the selected language for display.
const searchLabels = (): Record<PartId, readonly string[]> => ({
  general: [
    '言語とテーマ',
    'Language and theme',
    ...languages.map((language) => languageLabels[language]),
    ...themes.map((theme) => themeLabels[theme]()),
  ],
  notes: [
    ...Object.values(labels.notes).flat(),
    ...Object.values(vaultNoteLabels).flat(),
    ...markdownFonts.map((font) => fontLabels[font]()),
    ...Object.values(sizePixels).map((size) => size + 'px'),
  ],
  files: Object.values(labels.files).flat(),
  layout: Object.values(labels.layout).flat(),
  window: [
    ...Object.values(windowItemLabels).flat(),
    ...Object.values(windowAreaLabels).flat(),
    '既定に戻す',
    'Back to default',
    'すべて出す',
    'Show all',
  ],
  agents: [
    ...Object.values(labels.agents).flat(),
    ...Object.values(agentNames),
    'フルアクセス',
    'Full access',
    '標準',
    'Standard',
  ],
  'irori-agent': [
    ...iroriAgentFolderLabel,
    'Schema フォルダ',
    'Schema folder',
    'irori agent を用意する',
    'Set up the irori agent',
    'irori agent の画面',
    "The irori agent's screen",
  ],
  'vault-agent': [
    ...Object.values(labels.vaultAgent).flat(),
    'vault agent の新しい会話',
    'New vault agent conversations',
    '各 vault の Schema',
    "Each vault's Schema",
  ],
  routines: ['JavaScript', 'Python'],
  terminal: terminalShellLabel,
  'ssh-hosts': ['SSH ホスト', 'SSH hosts', 'ホストを追加', 'Add host'],
  'external-tools': [
    '外部ツール',
    'External tools',
    '接続を作成',
    'Create connection',
    '接続を失効',
    'Revoke connection',
    '最近の仕事',
    'Recent jobs',
    '接続 ID',
    'Connection ID',
    '仕事のアクセス',
    'Job access',
  ],
  'remote-control': [
    'リモート操作',
    'Remote control',
    'リモート操作を使う',
    'Use remote control',
    'デバイスをペアリング',
    'Pair a device',
    '待ち受けるアドレス',
    'Address to listen on',
  ],
  account: [
    'Git の作成者',
    'Git author',
    '環境を保存',
    'Save environment',
    '環境を復元',
    'Restore environment',
    'GitHub にログイン',
    'Sign in to GitHub',
  ],
  updates: [
    ...Object.values(labels.updates).flat(),
    '更新を確認',
    'Check for updates',
    'アプリの更新',
    'App updates',
  ],
});
const partKeywords: Record<PartId, string> = {
  general: 'language theme dark light hearth system 言語 テーマ 外観 いろり ライト ダーク',
  notes:
    'notes markdown font size line spacing margin template daily notes properties editor code assistance ノートの表示 フォント 文字サイズ 行間 余白 明朝 ゴシック 等幅 テンプレート 日次ノート 今日のノート 保存先フォルダ プロパティの折りたたみ',
  files:
    'file lists hidden dotfiles .env .env.local .gitignore .vscode .github explorer tree ファイル一覧 隠しファイル ドットファイル エクスプローラー ツリー',
  layout:
    'layout pane width height lane fold reset レイアウト レーン 折りたたみ パネル幅 高さ 配置をリセット',
  window:
    'what the window shows toolbar status column session board branch skill model access thinking level 人の行を伝える 表示 画面に出すもの ツールバー セッション',
  agents:
    'cli access permission shared schema 権限 確認 共通 新しい会話のアクセス access of a new conversation',
  'irori-agent': 'workspace folder schema setup ワークスペース 全体',
  'vault-agent':
    'schema skills instructions vault スキル 指示 既定のモデル 思考量 effort thinking level',
  routines: 'routines node uv automation run ルーティン 自動化 定期実行 スクリプト 実行環境',
  terminal: 'terminal shell ターミナル シェル bash zsh powershell cmd',
  'ssh-hosts': 'remote server ssh host リモート サーバー 接続',
  'external-tools':
    'external tools cli mcp incur connection jobs desktop plugin Claude ChatGPT Dots Duet 外部ツール 接続 仕事 許可 失効',
  'remote-control':
    'remote control phone mobile smartphone tablet iphone android pair qr relay リモート 遠隔 スマホ スマートフォン タブレット モバイル ペアリング QR 外出先',
  account:
    'account アカウント github sync backup restore ' +
    environmentRepository +
    ' 同期 バックアップ 復元 環境',
  updates: 'updates version release upgrade preview バージョン アップデート 更新 自動更新',
};

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
function matches(parts: readonly Part[], summary: (id: PartId) => Summary, query: string) {
  const needle = normalize(query);
  if (!needle) return parts;
  // An exact switch name takes priority over a passing mention on another page.
  const byPart = searchLabels();
  const exact: Part[] = [];
  const partial: Part[] = [];
  for (const part of parts) {
    const labels = [part.label(), ...byPart[part.id]].map(normalize);
    if (labels.includes(needle)) exact.push(part);
    else {
      const group = groups.find((item) => item.id === part.group);
      if (
        [...labels, group?.label() ?? '', summary(part.id).text, partKeywords[part.id]].some(
          (value) => normalize(value).includes(needle),
        )
      )
        partial.push(part);
    }
  }
  return [...exact, ...partial];
}

/**
 * The settings as a sheet of their own over the window, organized like an IDE's
 * preferences: a searchable flat section list on the left and the chosen page beside it.
 */
function SettingsSheet({
  parts: shown,
  current,
  summary,
  onChoose,
  onClose,
  children,
}: {
  parts: readonly Part[];
  current: PartId;
  summary: (id: PartId) => Summary;
  onChoose: (id: PartId) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const filtered = matches(shown, summary, query);
  // Each part starts at its top. Newer scroll methods return a promise, which an
  // effect must not hand back to React as its cleanup.
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [current]);
  return (
    <div className="settings-sheet chrome">
      <aside className="settings-side">
        <div className="settings-side-head">
          <h2>{t('設定', 'Settings')}</h2>
        </div>
        <label className="settings-filter field-frame">
          <Icon name="search" size={14} />
          <input
            type="search"
            value={query}
            placeholder={t('設定を検索…', 'Filter settings…')}
            aria-label={t('設定を検索', 'Filter settings')}
            data-autofocus
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !query || event.nativeEvent.isComposing) return;
              event.preventDefault();
              setQuery('');
            }}
            spellCheck={false}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              if (!next.trim()) return;
              const [match] = matches(shown, summary, next);
              if (match && match.id !== current) onChoose(match.id);
            }}
          />
        </label>
        <nav aria-label={t('設定の項目', 'Settings sections')}>
          {filtered.length === 0 && (
            <p className="settings-empty">
              {t('一致する設定項目はありません。', 'No matching settings.')}
            </p>
          )}
          {groups.map((group) => {
            const items = filtered.filter((part) => part.group === group.id);
            if (items.length === 0) return null;
            return (
              <div
                key={group.id}
                className="settings-nav-group"
                role="group"
                aria-labelledby={`${id}group-${group.id}`}
              >
                <span id={`${id}group-${group.id}`} className="settings-nav-label">
                  {group.label()}
                </span>
                <div className="settings-nav-items">
                  {items.map((part) => {
                    const value = summary(part.id);
                    return (
                      <button
                        key={part.id}
                        type="button"
                        aria-current={current === part.id ? 'page' : undefined}
                        aria-labelledby={`${id}${part.id}`}
                        aria-describedby={value.text ? `${id}${part.id}-value` : undefined}
                        onClick={() => onChoose(part.id)}
                      >
                        <Icon name={part.icon} size={15} />
                        <span id={`${id}${part.id}`} className="settings-nav-name">
                          {part.label()}
                        </span>
                        {value.text && (
                          <small
                            id={`${id}${part.id}-value`}
                            className={`settings-nav-value ${value.attention ? 'attention' : ''}`}
                            title={value.text}
                          >
                            {value.text}
                          </small>
                        )}
                        {value.badge && <span className="settings-nav-badge" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
      </aside>
      <div ref={body} className="settings-body">
        {children}
      </div>
      <button
        type="button"
        className="settings-close"
        aria-label={t('閉じる', 'Close')}
        title={t('閉じる', 'Close')}
        onClick={onClose}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
