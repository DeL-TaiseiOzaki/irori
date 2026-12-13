import { nativeSkillRoots, type SkillRoot } from './schema-sources';
import { skillsRoot } from './skills';
import type { AgentId } from './types';

/**
 * Where each harness also looks for skills, outside the KB, and what it does
 * when a user-scope skill carries the same name as one of the KB's. The sources
 * and versions behind each row are in docs/SKILLS.md; the reach view renders
 * this. Which of the KB's skill folders each CLI reads is `nativeSkillRoots`.
 */
export type ReachRule = {
  /** Home-relative directories the CLI also reads. */
  user: string[];
  /** The KB skill's fate when a user-scope skill has the same name. */
  clash: 'user-wins' | 'kb-wins' | 'both' | 'unspecified';
};
export const skillReachRules: Record<AgentId, ReachRule> = {
  codex: { user: ['~/.agents/skills', '~/.codex/skills'], clash: 'both' },
  claude: { user: ['~/.claude/skills'], clash: 'user-wins' },
  antigravity: { user: ['~/.gemini/config/skills'], clash: 'unspecified' },
};
/** Every user-scope directory some harness reads, checked once per skill name. */
export const userSkillRoots = [...new Set(Object.values(skillReachRules).flatMap((r) => r.user))];

export type SkillReachEntry = {
  name: string;
  /** The skill folder the package is in; `.agents/skills` when absent. */
  root?: SkillRoot;
  /** The retirement reason, when the name is a retired one. */
  retired?: string;
  /** Home-relative directories holding a same-named `SKILL.md`; never a machine path. */
  found: string[];
};
export type SkillReach = { entries: SkillReachEntry[] };
/**
 * Whether the CLI finds the skill in the KB itself (`reads`), or irori gives it
 * to the CLI as its own (ADR 049, ADR 090).
 */
export const skillReachOf = (entry: SkillReachEntry, agent: AgentId): 'reads' | 'irori' =>
  nativeSkillRoots[agent].includes(entry.root ?? skillsRoot) ? 'reads' : 'irori';
