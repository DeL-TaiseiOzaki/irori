import type { AgentId } from './types';

/**
 * What each CLI loads by itself of the Schema of the folder it works in, when
 * irori starts it there, and what irori therefore gives it (ADR 058). The rule,
 * skill and instruction places each CLI reads are in `schema-sources.ts`. Every
 * Schema setting reaches every CLI: by the CLI itself where its source shows it
 * loads it, otherwise by irori. The sources and versions behind each row are in
 * docs/HARNESSES.md ("Schema reach").
 */
export interface SchemaReach {
  /**
   * The CLI reads the folder's `AGENTS.md` itself. `limit`: it keeps only so many
   * bytes of it. `hiddenBy`: a file beside it the CLI reads instead.
   */
  instructions: { reads: boolean; limit?: number; hiddenBy?: string[] };
  /**
   * It loads the `AGENTS.md` of a folder below once it reads or uses a file there.
   * irori names a knowledge folder's AGENTS.md to every CLI all the same: none
   * loads it before writing a new file there.
   */
  nested: boolean;
  /** It runs the hooks of `.claude/settings.json` itself. */
  hooks: boolean;
  /** Its output says when it compacted a session; otherwise irori's words go whole every time. */
  compaction: boolean;
}

/** Codex keeps this many bytes of a folder's instructions when irori starts it; its own default is 32 KiB. */
export const codexInstructionBytes = 1024 * 1024;

export const schemaReach: Record<AgentId, SchemaReach> = {
  // Claude Code 2.1.277+ reads AGENTS.md; irori has it read AGENTS.md beside a
  // CLAUDE.md too, and gives AGENTS.md to an older version.
  claude: {
    instructions: { reads: true },
    nested: true,
    hooks: true,
    compaction: true,
  },
  // Codex cuts AGENTS.md at `project_doc_max_bytes`, which irori raises.
  codex: {
    instructions: { reads: true, limit: codexInstructionBytes, hiddenBy: ['AGENTS.override.md'] },
    nested: false,
    hooks: false,
    compaction: true,
  },
  // The Antigravity CLI cuts a rule file at 24,000 bytes and does not say when it compacts.
  antigravity: {
    instructions: { reads: true, limit: 24_000 },
    nested: false,
    hooks: false,
    compaction: false,
  },
};

/**
 * How the skills a CLI does not find itself become its own skills (ADR 066,
 * ADR 090): the folder's skills kept in a skill folder the CLI does not read
 * (`nativeSkillRoots` in `schema-sources.ts`), and the shared Schema's, which
 * are in the irori agent's folder, where no CLI reads:
 *
 * - `links`: Claude Code reads links in a folder irori adds (ADR 049).
 * - `extra-root`: Codex's app server takes a folder of links as an extra skill root.
 * - `workspace-copy`: the Antigravity CLI reads copies in a workspace folder irori adds.
 *
 * A name the folder's own skills have, or retired, is never taken from the
 * shared Schema (ADR 027 D8). The Antigravity CLI gets copies: it may change a
 * workspace folder's files without asking, and through a link it would change
 * the skill itself.
 */
export const givenSkillReach: Record<AgentId, 'links' | 'extra-root' | 'workspace-copy'> = {
  claude: 'links',
  codex: 'extra-root',
  antigravity: 'workspace-copy',
};

/** The events irori runs itself around every run of a CLI that does not run hooks. */
const aroundRun = ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd', 'Notification'];

/**
 * The hook events irori runs for each CLI that does not run hooks itself: those
 * around the run, those of the CLI's compactions and permission requests irori
 * sees, and the tool events its own hooks hand irori. The Antigravity CLI asks
 * no permission, and reports no compaction or sub-agent.
 */
export const hookEvents: Record<Exclude<AgentId, 'claude'>, readonly string[]> = {
  codex: [
    ...aroundRun,
    'PreToolUse',
    'PostToolUse',
    'PermissionRequest',
    'PreCompact',
    'PostCompact',
    'SubagentStart',
    'SubagentStop',
  ],
  antigravity: [...aroundRun, 'PreToolUse', 'PostToolUse'],
};

/**
 * Hook events that decide nothing in Claude Code: a CLI that cannot run them
 * says so and goes on. A missing hook of any other event could be a guard, and
 * the person decides whether to go on without it (ADR 058).
 */
export const informationalHookEvents = new Set([
  'SessionStart',
  'SessionEnd',
  'Notification',
  'PostToolUseFailure',
  'PostCompact',
  'SubagentStart',
  'InstructionsLoaded',
  'CwdChanged',
  'FileChanged',
  'DirectoryAdded',
  'MessageDisplay',
  'PostModelSwitch',
  'StopFailure',
  'Setup',
  'PermissionDenied',
  'ElicitationResult',
  'WorktreeRemove',
]);
