import type { AgentId } from './types';

/**
 * Where a folder's Schema may already be kept when irori first reads it
 * (ADR 090). A folder registered as a Vault, a Container or a Corpus often
 * has a Schema written for one CLI: skills in `.claude/skills`, instructions in
 * `CLAUDE.md`, rules in `.agents/rules`. irori reads every one of these places
 * as the folder's Schema, and gives each part to the CLIs that do not read its
 * place themselves. The tables say which CLI reads which place; the sources
 * behind each row are in docs/HARNESSES.md ("Schema sources").
 */

/**
 * The folders of skill packages (`<root>/<name>/SKILL.md`), in the order a name
 * in several of them is taken from. `.agents/skills` is the place irori writes.
 */
export const skillRoots = ['.agents/skills', '.claude/skills', '.codex/skills'] as const;
export type SkillRoot = (typeof skillRoots)[number];

/** The skill folders each CLI finds by itself in the folder it works in. */
export const nativeSkillRoots: Record<AgentId, readonly SkillRoot[]> = {
  claude: ['.claude/skills'],
  codex: ['.agents/skills', '.codex/skills'],
  antigravity: ['.agents/skills'],
};

/** The skill folder of a path such as `.claude/skills/review/SKILL.md`, when it is in one. */
export function skillRootOf(relative: string): SkillRoot | undefined {
  return skillRoots.find((root) => relative.startsWith(`${root}/`));
}

/** A skill package's folder, from the path of its `SKILL.md` or `RETIRED.md`. */
export const skillFolderOf = (file: string) => file.split('/').slice(0, -1).join('/');

/**
 * The files at a folder's root that are instructions for one CLI, beside the
 * `AGENTS.md` irori writes: Claude Code's `CLAUDE.md` (at the root or in
 * `.claude`) and the Antigravity CLI's `GEMINI.md`.
 */
export const ownInstructionFiles = ['CLAUDE.md', '.claude/CLAUDE.md', 'GEMINI.md'] as const;
export type OwnInstructionFile = (typeof ownInstructionFiles)[number];

/** The instruction files, beside `AGENTS.md`, each CLI reads by itself. */
export const nativeInstructionFiles: Record<AgentId, readonly OwnInstructionFile[]> = {
  claude: ['CLAUDE.md', '.claude/CLAUDE.md'],
  codex: [],
  antigravity: ['GEMINI.md'],
};

/** The CLI an instruction file was written for, as the words to another CLI name it. */
export const instructionFileOwner: Record<OwnInstructionFile, AgentId> = {
  'CLAUDE.md': 'claude',
  '.claude/CLAUDE.md': 'claude',
  'GEMINI.md': 'antigravity',
};

/**
 * The folders of rules (`*.md`): Claude Code's `.claude/rules`, which irori
 * writes, and the Antigravity CLI's `.agents/rules`.
 */
export const ruleRoots = ['.claude/rules', '.agents/rules'] as const;
export type RuleRoot = (typeof ruleRoots)[number];

/** The rule folders each CLI reads by itself. */
export const nativeRuleRoots: Record<AgentId, readonly RuleRoot[]> = {
  claude: ['.claude/rules'],
  codex: [],
  antigravity: ['.agents/rules'],
};

/** The rule folder of a path such as `.agents/rules/tone.md`, when it is in one. */
export function ruleRootOf(relative: string): RuleRoot | undefined {
  return ruleRoots.find((root) => relative.startsWith(`${root}/`));
}

/**
 * Hooks one CLI keeps in a file of its own, beside the `.claude/settings.json`
 * hooks irori writes and runs for every CLI (ADR 058). Only that CLI runs them:
 * each is written against its own events, tool names and input, so irori does
 * not run one for another CLI. The Schema settings name the files.
 */
export const ownHookFiles: readonly { file: string; cli: AgentId }[] = [
  { file: '.codex/hooks.json', cli: 'codex' },
  { file: '.agents/hooks.json', cli: 'antigravity' },
];
