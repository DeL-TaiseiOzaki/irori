import type { SkillRoot } from './schema-sources';
import type { AgentId } from './types';

/**
 * Where each harness looks for skills when irori launches it at the KB root, and
 * what it does when a user-scope skill carries the same name. The sources and
 * versions behind each row are in docs/SKILLS.md; the reach view renders this.
 */
export type ReachRule = {
  /**
   * Whether the CLI itself finds the KB's `.agents/skills`; `irori`: irori gives
   * them to it (ADR 049, Pi's `--skill` in ADR 058); `listed`: irori names each in
   * the request, as the CLI finds them only in a trusted project (ADR 058).
   */
  native: 'reads' | 'trusted' | 'irori' | 'listed';
  /** Home-relative directories the CLI also reads. */
  user: string[];
  /** The KB skill's fate when a user-scope skill has the same name. */
  clash: 'user-wins' | 'kb-wins' | 'both' | 'unspecified';
};
export const skillReachRules: Record<AgentId, ReachRule> = {
  codex: { native: 'reads', user: ['~/.agents/skills', '~/.codex/skills'], clash: 'both' },
  claude: { native: 'irori', user: ['~/.claude/skills'], clash: 'user-wins' },
  opencode: {
    native: 'reads',
    user: ['~/.agents/skills', '~/.claude/skills', '~/.config/opencode/skills'],
    clash: 'unspecified',
  },
  pi: { native: 'irori', user: ['~/.agents/skills', '~/.pi/agent/skills'], clash: 'user-wins' },
  hermes: { native: 'listed', user: ['~/.hermes/skills'], clash: 'kb-wins' },
  antigravity: { native: 'reads', user: ['~/.gemini/config/skills'], clash: 'unspecified' },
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
