import type { IconName } from './Icon';
import {
  agentNames,
  markdownFonts,
  themes,
  type MarkdownFont,
  type TextSize,
  type Theme,
} from '../domain/types';
import { environmentRepository } from '../domain/environment';
import { languages, t, type Language } from '../domain/i18n';
import type { WindowItem, WindowItemArea } from '../domain/window-items';

// The settings' parts, the names their controls carry, and the search that finds a part by
// them. Labels are functions so that they are read in the language of each render.
export const themeLabels: Record<Theme, () => string> = {
  system: () => t('システムに合わせる', 'Match system'),
  hearth: () => t('いろり', 'Hearth'),
  light: () => t('ライト', 'Light'),
  dark: () => t('ダーク', 'Dark'),
};

export const fontLabels: Record<MarkdownFont, () => string> = {
  system: () => t('システム', 'System'),
  sans: () => t('ゴシック', 'Sans-serif'),
  rounded: () => t('丸ゴシック', 'Rounded'),
  serif: () => t('明朝', 'Serif'),
  textbook: () => t('教科書体', 'Textbook'),
  mono: () => t('等幅', 'Monospace'),
};

/** A note's text size in pixels, as `style.css` sets `--markdown-size` for each. */
export const sizePixels: Record<TextSize, number> = {
  small: 14,
  standard: 16,
  large: 18,
  larger: 20,
};

/** Where on the window each group of optional controls appears (ADR 059). */
export const windowAreaLabels: Record<WindowItemArea, readonly [string, string]> = {
  composer: ['入力欄', 'Composer'],
  conversation: ['会話ヘッダー', 'Column header'],
  beside: ['会話の横', 'Side pane'],
  status: ['ステータスバー', 'Status bar'],
};

export const windowItemLabels: Record<WindowItem, readonly [string, string]> = {
  access: ['アクセス', 'Access'],
  model: ['モデルと思考量', 'Model and effort'],
  skill: ['スキル', 'Skill'],
  personLines: ['人が書いた行を伝える', 'Share human-written lines'],
  columns: ['列を追加', 'Add a column'],
  sessions: ['irori mode のセッション一覧', 'Sessions in irori mode'],
  sandbox: ['Sandbox', 'Sandbox'],
  branch: ['ブランチ', 'Branch'],
  version: ['バージョン', 'Version'],
};

// Search and the controls use the same wording, in both supported languages.
export const labels = {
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
export const languageLabels: Record<Language, string> = { ja: '日本語', en: 'English' };

export const vaultNoteLabels = {
  directory: ['新規ノートの既定フォルダ', 'Default folder for new notes'],
  enabled: ['日次ノートを使う', 'Enable daily notes'],
  pattern: ['日次ノートの保存パターン', 'Daily note path pattern'],
  template: ['テンプレート（任意）', 'Template (optional)'],
} as const;

export const iroriAgentFolderLabel = [
  'irori agent の Schema フォルダ',
  'irori agent Schema folder',
] as const;

export const sandboxLabels = {
  days: ['最後に使ってから消すまでの日数', 'Days kept after last use'],
  place: ['場所', 'Location'],
} as const;

export const terminalShellLabel = ['既定のローカルシェル', 'Default local shell'] as const;

/** The groups of the side list, each a frame of its own. */
export const groups = [
  { id: 'display', label: () => t('表示', 'Display') },
  { id: 'agents', label: () => t('エージェント', 'Agents') },
  { id: 'automation', label: () => t('自動化', 'Automation') },
  { id: 'places', label: () => t('vault の場所', 'Where vaults live') },
  { id: 'account', label: () => t('アカウントと更新', 'Account and updates') },
] as const;

/** The settings' parts, in the order the side lists them; one shows at a time. */
export const parts = [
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
    id: 'sandbox',
    group: 'agents',
    icon: 'sandbox',
    label: () => t('Sandbox とログ', 'Sandbox and logs'),
  },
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
export type Part = (typeof parts)[number];
export type PartId = Part['id'];

/** What a part's entry in the side list says of it: its current value, or what it is for. */
export type Summary = { text: string; attention?: boolean; badge?: boolean };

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
  sandbox: [
    ...Object.values(sandboxLabels).flat(),
    'Sandbox',
    'ログ',
    'Logs',
    'フォルダを選ぶ',
    'Choose a folder',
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
    '接続ファイル',
    'Connection file',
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
  sandbox:
    'sandbox days delete expire log work history folder サンドボックス 日数 期限 削除 作業ログ 履歴 保存先',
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
export function matches(parts: readonly Part[], summary: (id: PartId) => Summary, query: string) {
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
