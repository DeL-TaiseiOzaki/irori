import path from 'node:path';
import { instructionsFile, ruleFileName } from '../domain/schema-settings';
import {
  ownInstructionFiles,
  ruleRoots,
  skillRootOf,
  type OwnInstructionFile,
  type RuleRoot,
  type SkillRoot,
} from '../domain/schema-sources';
import { skillsRoot } from '../domain/skills';
import { ifPresent } from './local-json';
import type { SchemaFolder } from './schema-folder';
import { readFolderSkills } from './skills';

/**
 * How much of a Schema's instructions and rules goes whole into a request;
 * beyond it, their files are named for the agent to read (ADR 027, ADR 058).
 */
export const schemaInline = 32 * 1024;
/** How deep in a rule folder rules are looked for, as Claude Code finds them in subfolders too. */
const ruleDepth = 4;
const ruleLimit = 200;

/** A Schema folder's instructions, rules and skills, as irori tells them to agents. */
export interface SchemaParts {
  root: string;
  /** Its `AGENTS.md`. */
  file: string;
  /** The instructions, absent when there are none. */
  instructions?: string;
  /** `AGENTS.md` is there but cannot be read as text here: the agent reads the file itself. */
  unreadable?: boolean;
  /** The size of `AGENTS.md` in bytes, 0 without one. */
  bytes: number;
  /**
   * The instruction files one CLI reads beside `AGENTS.md` (`CLAUDE.md`,
   * `GEMINI.md`), each with its text when it can be read here. One that only
   * leads to `AGENTS.md`, as a link, an import or a copy, is left out.
   */
  own: { name: OwnInstructionFile; file: string; text?: string }[];
  /**
   * Each rule of `.claude/rules` and `.agents/rules`, with its text when it can
   * be read here; one that cannot is named for the agent to read.
   */
  rules: { file: string; root: RuleRoot; text?: string }[];
  /** Each skill, with the skill folder it is in. */
  skills: { name: string; description: string; path: string; root: SkillRoot }[];
}

/** A file whose every line imports this folder's `AGENTS.md`, as Claude Code's `@AGENTS.md`. */
const onlyImports = (text: string) => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 && lines.every((line) => /^@(\.\/)?AGENTS\.md$/.test(line));
};

/**
 * A file's text, absent when there is no such file, and `false` when it is there
 * but cannot be read as text here (too long for the editor, not UTF-8): one file
 * irori cannot read never keeps the rest of a Schema from the agents.
 */
async function readText(
  folder: SchemaFolder,
  relative: string,
): Promise<string | false | undefined> {
  try {
    return await ifPresent(folder.read(relative));
  } catch {
    return false;
  }
}

async function ruleFiles(folder: SchemaFolder, relative: string, depth: number, out: string[]) {
  for (const entry of (await ifPresent(folder.entries(relative))) ?? []) {
    if (out.length >= ruleLimit) return;
    if (entry.blocked) continue;
    if (entry.directory) {
      if (depth < ruleDepth) await ruleFiles(folder, entry.path, depth + 1, out);
    } else if (ruleFileName(entry.name)) out.push(entry.path);
  }
}

/**
 * Reads what a Schema folder says to agents: `AGENTS.md`, the instruction files
 * one CLI reads beside it, the rules of `.claude/rules` and `.agents/rules`, and
 * the skills of every skill folder (ADR 090).
 */
export async function readSchemaParts(folder: SchemaFolder): Promise<SchemaParts> {
  const raw = await readText(folder, instructionsFile);
  const text = raw === false ? undefined : raw?.trim();
  const skills = (await readFolderSkills(folder).catch(() => undefined))?.skills ?? [];
  const own: SchemaParts['own'] = [];
  for (const name of ownInstructionFiles) {
    // A link to this folder's AGENTS.md is that file, which every CLI is given already.
    const actual = await folder.resolve(name).catch(() => undefined);
    if (!actual || actual === path.join(folder.root, instructionsFile)) continue;
    const written = await readText(folder, name);
    const file = path.join(folder.root, name);
    if (written === false) own.push({ name, file });
    else if (written?.trim() && written.trim() !== text && !onlyImports(written))
      own.push({ name, file, text: written.trim() });
  }
  const rules: SchemaParts['rules'] = [];
  for (const root of ruleRoots) {
    const found: string[] = [];
    await ruleFiles(folder, root, 1, found).catch(() => {});
    for (const relative of found.sort((a, b) => a.localeCompare(b))) {
      const rule = await readText(folder, relative);
      const file = path.join(folder.root, relative);
      if (rule === false) rules.push({ file, root });
      else if (rule?.trim()) rules.push({ file, root, text: rule.trim() });
    }
  }
  return {
    root: folder.root,
    file: path.join(folder.root, instructionsFile),
    ...(text && { instructions: text }),
    ...(raw === false && { unreadable: true }),
    bytes: typeof raw === 'string' ? Buffer.byteLength(raw, 'utf8') : 0,
    own,
    rules,
    skills: skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      path: path.join(folder.root, skill.path),
      root: skillRootOf(skill.path) ?? skillsRoot,
    })),
  };
}

/**
 * Instructions and rules as they fit in a request: the instructions whole when
 * within `limit`, otherwise named as long; then the instruction files of one
 * CLI (`own`) and the rules, each kind whole while it fits beside what is
 * already sent, otherwise each by its file.
 */
export function fitParts<
  Rule extends { file: string; text?: string },
  Own extends { file: string; text?: string } = never,
>(instructions: string | undefined, rules: Rule[], limit = schemaInline, own: Own[] = []) {
  const size = (items: { text?: string }[]) =>
    items.reduce((sum, item) => sum + Buffer.byteLength(item.text ?? '', 'utf8'), 0);
  const long = !!instructions && Buffer.byteLength(instructions, 'utf8') > limit;
  let room = limit - (instructions && !long ? Buffer.byteLength(instructions, 'utf8') : 0);
  const fit = <Item extends { file: string; text?: string }>(items: Item[]) => {
    const inline = size(items) <= room;
    if (inline) room -= size(items);
    return items.map((item) => {
      if (inline && item.text !== undefined) return item;
      const { text: _unsent, ...named } = item;
      return named as Item;
    });
  };
  const fittedOwn = fit(own);
  return {
    ...(instructions && !long && { instructions }),
    ...(long && { long }),
    own: fittedOwn,
    rules: fit(rules),
  };
}
