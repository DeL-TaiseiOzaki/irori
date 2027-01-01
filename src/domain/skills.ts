import { z } from 'zod';
import { t } from './i18n';

/** The runtime-neutral skill package location, shared with Codex and the Antigravity CLI. */
export const skillsRoot = '.agents/skills';
export const skillFile = 'SKILL.md';
/** Replaces SKILL.md when a KB retires a skill on purpose; see docs/SKILLS.md. */
export const retiredFile = 'RETIRED.md';
export const maxSkills = 50;
/** The Agent Skills specification's limit on `description`. No CLI irori runs drops a
 * skill past it: Codex cuts the summary there, as irori does. */
export const maxSkillDescription = 1024;
/** Characters as the specification counts them: code points, not UTF-16 units. */
export const characters = (text: string) => [...text].length;

export const skillName = z
  .string()
  .min(1)
  .max(64, {
    error: () => t('スキル名は 64 文字までです', 'A skill name is at most 64 characters'),
  })
  .regex(/^[a-z0-9][a-z0-9-]*$/, {
    error: () =>
      t(
        'スキル名に使えるのは半角小文字・数字・ハイフンです',
        'A skill name is lowercase letters, digits and hyphens',
      ),
  });
/** A role or project name, in a skill's metadata and in the reader's own choice. */
export const audienceName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u, {
    error: () =>
      t(
        '役割とプロジェクトの名前に使えるのは文字・数字・-・_ です',
        'A role or project name is letters, digits, - and _',
      ),
  });
/** The reader's role and project for one KB, kept on the device rather than in the KB. */
export const skillAudience = z.object({
  role: audienceName.optional(),
  project: audienceName.optional(),
});
export type SkillAudience = z.infer<typeof skillAudience>;

/** The picker needs only metadata. The host reads the chosen skill again at run time. */
export type SkillSummary = {
  name: string;
  description: string;
  path: string;
  /** Roles and projects the skill is for; empty means everyone. */
  roles: string[];
  projects: string[];
  /** One of the shared Schema's skills (ADR 027), offered beside the agent's own. */
  shared?: boolean;
  /** What irori had to change to offer the skill, such as a description cut to the limit. */
  notice?: string;
};
export type AgentSkill = SkillSummary & { instructions: string };
export type RetiredSkill = {
  name: string;
  retired: string;
  reason: string;
  replacement?: string;
  path: string;
};
export type SkillProblem = { directory: string; message: string };
export type SkillListing = {
  skills: SkillSummary[];
  retired: RetiredSkill[];
  problems: SkillProblem[];
};

/** A skill scoped to roles or projects shows only to a reader who chose one of them. */
export function skillVisible(skill: SkillSummary, audience: SkillAudience) {
  const fits = (declared: string[], chosen?: string) =>
    !declared.length || !chosen || declared.includes(chosen);
  return fits(skill.roles, audience.role) && fits(skill.projects, audience.project);
}

/** The same sentence under the picker and in the failure of a run that named it. */
export function retirementNotice(skill: RetiredSkill) {
  return (
    t(
      `${skill.name} スキルは ${skill.retired} に退役しました: ${skill.reason}`,
      `The ${skill.name} skill was retired on ${skill.retired}: ${skill.reason}`,
    ) +
    (skill.replacement
      ? t(`（代わりに ${skill.replacement}）`, ` (use ${skill.replacement} instead)`)
      : '')
  );
}
