import path from 'node:path';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';
import type { FileService } from './files';
import { isMissing, issueSummary } from './local-json';
import { schemaPathOf, spaceFolder, type SchemaFolder } from './schema-folder';
import {
  audienceName,
  characters,
  maxSkillDescription,
  maxSkills,
  retiredFile,
  retirementNotice,
  skillFile,
  skillName,
  skillsRoot,
  type AgentSkill,
  type RetiredSkill,
  type SkillListing,
  type SkillProblem,
} from '../domain/skills';
import { userSkillRoots, type SkillReach } from '../domain/skill-reach';
import { skillRootOf, skillRoots, type SkillRoot } from '../domain/schema-sources';
import { t } from '../domain/i18n';
import { matchFrontMatter } from '../domain/schema-settings';

// The Agent Skills convention keeps metadata values as strings; a list is tolerated.
const names = z
  .union([z.string(), z.array(z.string())])
  .transform((value) => (Array.isArray(value) ? value : value.split(/[\s,]+/)).filter(Boolean))
  .pipe(z.array(audienceName).max(20));
const audience = z.looseObject({ roles: names.optional(), projects: names.optional() }).optional();
const skillMetadata = z.looseObject({
  name: skillName,
  // Past the specification's limit the skill still loads; only its summary is cut.
  description: z.string().min(1),
  metadata: audience,
});
// Claude Code runs a skill by its folder's name whatever `name` its front matter
// gives it, and describes one without a `description` by its first line.
const claudeSkillMetadata = z.looseObject({
  description: z.string().optional(),
  metadata: audience,
});
const retiredMetadata = z.looseObject({
  retired: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
    error: () => t('retired は YYYY-MM-DD の日付で書いてください', 'retired is a date, YYYY-MM-DD'),
  }),
  reason: z.string().min(1).max(400),
  replacement: skillName.optional(),
});

/** Front matter's failure as `key: reason`, instead of Zod's JSON. */
function valid<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const problem = issueSummary(result.error.issues);
  throw Error(t(`frontmatter の項目が正しくありません: ${problem}`, problem));
}
/** A package's folder names its skill. */
function packageName(directory: string) {
  const result = skillName.safeParse(directory);
  if (result.success) return result.data;
  const problem = result.error.issues[0].message;
  throw Error(t(`フォルダ名: ${problem}`, `directory: ${problem}`));
}

function split(text: string, file: string, what: string, optional = false) {
  const match = matchFrontMatter(text);
  if (!match && optional) return { metadata: {}, body: text.replace(/^\uFEFF/, '').trim() };
  if (!match)
    throw Error(
      t(
        `${file} は --- で囲んだ frontmatter で始めてください`,
        `A ${what} must begin with --- front matter`,
      ),
    );
  let metadata: unknown;
  try {
    metadata = parseYaml(match[1], { schema: 'failsafe', logLevel: 'error', stringKeys: true });
  } catch (error) {
    const words = error instanceof Error ? error.message : String(error);
    throw Error(t(`frontmatter が YAML として正しくありません: ${words}`, words));
  }
  return { metadata, body: (match[2] ?? '').trim() };
}

/** The first line of a skill's instructions that says something, without its heading marks. */
const firstLine = (body: string) =>
  body
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+[ \t]*/, '').trim())
    .find(Boolean) ?? '';

/**
 * Reads one package. YAML stays on this side of the boundary; the renderer
 * only ever needs the name rule and the prompt shape. A package in
 * `.claude/skills` is read as Claude Code reads it: its folder names it, front
 * matter is not required, and its first line describes it when no
 * `description` does (ADR 090).
 */
export function parseSkill(
  directory: string,
  text: string,
  root: SkillRoot = skillsRoot,
): AgentSkill {
  const name = packageName(directory);
  const claude = root === '.claude/skills';
  const { metadata: raw, body } = split(text, skillFile, 'skill package', claude);
  const metadata = claude ? valid(claudeSkillMetadata, raw) : valid(skillMetadata, raw);
  if (!claude && metadata.name !== name)
    throw Error(
      t(
        `frontmatter の name（${JSON.stringify(metadata.name)}）がフォルダ名と違います`,
        `Front matter name ${JSON.stringify(metadata.name)} does not match its directory`,
      ),
    );
  if (!body)
    throw Error(
      t('frontmatter の下に手順がありません', 'A skill has no instructions below its front matter'),
    );
  const described = metadata.description?.trim() || firstLine(body);
  const length = characters(described);
  const long = length > maxSkillDescription;
  return {
    name,
    description: long ? [...described].slice(0, maxSkillDescription - 1).join('') + '…' : described,
    instructions: body,
    path: `${root}/${name}/${skillFile}`,
    roles: metadata.metadata?.roles ?? [],
    projects: metadata.metadata?.projects ?? [],
    ...(long && {
      notice: t(
        `説明が ${length} 文字あります。Agent Skills の上限 ${maxSkillDescription} 文字に切って使います。`,
        `The description is ${length} characters; irori cuts it to ${maxSkillDescription}, the Agent Skills limit.`,
      ),
    }),
  };
}

/** Reads a retirement marker. It must not look like a skill to any CLI: one may load
 * a nested `.md` under `.agents/skills` as a skill once it has a description. */
export function parseRetired(
  directory: string,
  text: string,
  root: SkillRoot = skillsRoot,
): RetiredSkill {
  const name = packageName(directory);
  const { metadata: raw } = split(text, retiredFile, 'retirement marker');
  const metadata = valid(retiredMetadata, raw);
  if ('name' in metadata || 'description' in metadata)
    throw Error(
      t(
        `${retiredFile} に name と description は書けません`,
        'A retirement marker must not declare name or description',
      ),
    );
  return {
    name,
    retired: metadata.retired,
    reason: metadata.reason,
    replacement: metadata.replacement,
    path: `${root}/${name}/${retiredFile}`,
  };
}

/**
 * The real file behind one file of a package, undefined when the package has no
 * such file. The package as written, or through an alias the same package kept
 * elsewhere in the Schema: a repository that keeps one copy of its skills and
 * links `.agents/skills` to `.claude/skills`, or one package to another CLI's
 * folder, is ordinary. An alias of another package, of any other file or into
 * another layer is refused; `resolve` already refused one that leaves the folder
 * or crosses into another vault.
 */
async function packageFile(folder: SchemaFolder, root: SkillRoot, name: string, file: string) {
  const relative = `${root}/${name}/${file}`;
  if (folder.layer(relative) !== 'schema')
    throw Error(
      t('スキルは Schema の中に置いてください', 'A skill package must stay in the schema layer'),
    );
  try {
    const actual = await folder.resolve(relative);
    const real = schemaPathOf(folder, actual);
    if (real !== relative && !real?.endsWith(`/${name}/${file}`))
      throw Error(
        t(
          'スキルの alias / シンボリックリンクは、Schema にある同じ名前のスキルだけを指せます',
          'A skill package may be an alias only of a package of the same name in the Schema',
        ),
      );
    return actual;
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

async function readPackage(
  folder: SchemaFolder,
  root: SkillRoot,
  name: string,
): Promise<{ skill?: AgentSkill; retired?: RetiredSkill } | undefined> {
  const read = async (file: string) => {
    try {
      if (!(await packageFile(folder, root, name, file))) return undefined;
      return await folder.read(`${root}/${name}/${file}`);
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  };
  const skill = await read(skillFile);
  const retired = await read(retiredFile);
  if (skill !== undefined && retired !== undefined)
    throw Error(
      t('退役したスキルに SKILL.md が残っています', 'A retired skill must not keep its SKILL.md'),
    );
  if (retired !== undefined) return { retired: parseRetired(name, retired, root) };
  if (skill !== undefined) return { skill: parseSkill(name, skill, root) };
  return undefined;
}

/**
 * Lists the skill packages a KB declares: those of `.agents/skills/`, where
 * irori writes them, and those a CLI keeps in a folder of its own,
 * `.claude/skills/` and `.codex/skills/` (ADR 090). The directories are
 * schema-layer content the user owns through Git; a malformed package is
 * reported rather than silently dropped, so a skill that stops appearing has a
 * visible reason, and a retired one carries the reason the KB wrote down.
 */
export async function readSkills(files: FileService, scopeId: string): Promise<SkillListing> {
  return readFolderSkills(spaceFolder(files, scopeId));
}

/** The names of the folders in one skill root, sorted; none when the root is absent. */
async function rootFolders(folder: SchemaFolder, root: SkillRoot): Promise<string[]> {
  try {
    return (await folder.entries(root))
      .filter((entry) => entry.directory || entry.blocked)
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

/**
 * The name of every folder in these skill roots, a malformed, retired or unlisted
 * one too: a CLI that reads the folder itself may still load a package irori
 * reports as a problem or leaves past its limit.
 */
export async function skillFolderNames(
  folder: SchemaFolder,
  roots: readonly SkillRoot[] = skillRoots,
): Promise<string[]> {
  const names = new Set<string>();
  for (const root of roots) for (const name of await rootFolders(folder, root)) names.add(name);
  return [...names];
}

/**
 * The same listing for any Schema folder, the irori agent's among them. A name
 * in several skill roots is taken from the first of `skillRoots` that holds a
 * package of it, a malformed or retired one too.
 */
export async function readFolderSkills(folder: SchemaFolder): Promise<SkillListing> {
  const skills: SkillListing['skills'] = [];
  const retired: RetiredSkill[] = [];
  const problems: SkillProblem[] = [];
  const taken = new Set<string>();
  let packages = 0;
  roots: for (const root of skillRoots)
    for (const name of await rootFolders(folder, root)) {
      if (taken.has(name)) continue;
      try {
        const found = await readPackage(folder, root, name);
        if (!found) continue;
        taken.add(name);
        if (++packages > maxSkills) break roots;
        if (found.skill) {
          const { instructions: _, ...summary } = found.skill;
          skills.push(summary);
        }
        if (found.retired) retired.push(found.retired);
      } catch (error) {
        taken.add(name);
        if (++packages > maxSkills) break roots;
        problems.push({
          directory: `${root}/${name}`,
          message:
            error instanceof Error
              ? error.message
              : t('このスキルを読み込めません', 'Could not read this skill package'),
        });
      }
    }
  if (packages > maxSkills)
    problems.push({
      directory: skillsRoot,
      message: t(
        `一覧に出すのは先頭の ${maxSkills} 件のスキルまでです`,
        `Only the first ${maxSkills} skill packages are listed`,
      ),
    });
  const byName = (left: { name: string }, right: { name: string }) =>
    left.name.localeCompare(right.name);
  return { skills: skills.sort(byName), retired: retired.sort(byName), problems };
}

/** One skill package on disk: its name, the skill root it is in and its real folder. */
export type SkillPackage = { name: string; root: SkillRoot; folder: string };

/**
 * Every skill package of a Schema folder as a CLI would load it: each folder
 * holding a `SKILL.md`, whether or not irori could list it, the first of
 * `skillRoots` winning a name. `taken` is every name some root has a folder of,
 * a retired or unreadable one too, which a shared skill of that name must not
 * stand in for. irori gives these packages to the CLIs that do not read the
 * root a package is in (ADR 090).
 */
export async function skillPackages(
  folder: SchemaFolder,
): Promise<{ packages: SkillPackage[]; taken: Set<string> }> {
  const packages: SkillPackage[] = [];
  const taken = new Set<string>();
  for (const root of skillRoots)
    for (const name of await rootFolders(folder, root)) {
      if (taken.has(name) || name.startsWith('.')) continue;
      try {
        const retired = await packageFile(folder, root, name, retiredFile);
        const skill = retired ? undefined : await packageFile(folder, root, name, skillFile);
        if (!retired && !skill) continue;
        taken.add(name);
        if (skill) packages.push({ name, root, folder: path.dirname(skill) });
      } catch {
        // A package irori refuses (an alias leading elsewhere) is not given, and keeps its name.
        taken.add(name);
      }
    }
  return { packages, taken };
}

/** Resolves one skill for a run. A name the KB does not declare is refused, and a
 * retired one is refused with the reason the KB gave. */
export async function requireSkill(
  files: FileService,
  scopeId: string,
  name: string,
): Promise<AgentSkill> {
  const found = await findSkill(spaceFolder(files, scopeId), name);
  if (!found) throw noSkill(name);
  return found;
}

/** The refusal for a request that names a skill no Schema it reads declares. */
export const noSkill = (name: string) =>
  Error(t(`このスペースに ${name} スキルがありません。`, `This space has no ${name} skill.`));

/** One skill package of a Schema folder, undefined when absent; a retired one is refused. */
export async function findSkill(folder: SchemaFolder, name: string) {
  for (const root of skillRoots) {
    const found = await readPackage(folder, root, name);
    if (found?.retired) throw Error(retirementNotice(found.retired));
    if (found?.skill) return found.skill;
  }
  return undefined;
}

/**
 * Which user-scope skill directories hold a same-named `SKILL.md` for each name
 * the KB declares or retired. The home directory is read here only, and only
 * its home-relative names leave the host; which harness reads which directory,
 * and who wins, is the domain table the reach view renders.
 */
export async function readSkillReach(
  files: FileService,
  scopeId: string,
  home = homedir(),
): Promise<SkillReach> {
  const listing = await readSkills(files, scopeId);
  // A package in `.agents/skills`, where irori writes them, names no root.
  const kept = (file: string) => {
    const root = skillRootOf(file);
    return root && root !== skillsRoot ? { root } : {};
  };
  const named = [
    ...listing.skills.map((skill) => ({ name: skill.name, ...kept(skill.path) })),
    ...listing.retired.map((skill) => ({
      name: skill.name,
      ...kept(skill.path),
      retired: skill.reason,
    })),
  ].sort((left, right) => left.name.localeCompare(right.name));
  const entries = [];
  for (const entry of named) {
    const found: string[] = [];
    for (const root of userSkillRoots) {
      const file = path.join(home, root.slice(2), entry.name, skillFile);
      if (
        await stat(file).then(
          (info) => info.isFile(),
          () => false,
        )
      )
        found.push(root);
    }
    entries.push({ ...entry, found });
  }
  return { entries };
}
