import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { SerialQueue } from './serial-queue';
import { editableText, hash, utf8Text, type FileService } from './files';
import type { SearchService } from './search';
import { isMissing, ordinaryFolders, replaceChecked, writeExclusive } from './local-json';
import { textFileByteLimit } from '../domain/viewers';
import { schemaPathOf, spaceFolder, type SchemaFolder } from './schema-folder';
import { retiredFile, skillFile, skillName, skillsRoot } from '../domain/skills';
import {
  attachmentPath,
  claudeSettingsFile,
  fileExists,
  instructionsFile,
  rootInstructionFiles,
  ruleFileName,
  settingKind,
  skillExists,
  type SchemaSettings,
  type SkillFiles,
} from '../domain/schema-settings';
import { ownHookFiles, ruleRoots, skillRootOf, skillRoots } from '../domain/schema-sources';
import type { Document } from '../domain/types';
import { t } from '../domain/i18n';

const folderLimit = 2000;
const attachmentLimit = 200;

const refused = () =>
  Error(
    t(
      'この場所は Schema の設定として変更できません。',
      'This location cannot be changed as a Schema setting.',
    ),
  );
const changed = () =>
  Error(t('CONFLICT: ファイルが変更されています。', 'CONFLICT: The file has changed.'));
const linkedSkill = (folder: string) =>
  Error(
    t(
      `${folder} はリンクです。名前の変更や削除はリンク先のフォルダで行ってください。`,
      `${folder} is a link. Rename or delete it in the folder it leads to.`,
    ),
  );

/** Every file under a folder with its version; a link is a file here, not what it leads to. */
async function versions(root: string): Promise<SkillFiles> {
  const found: [string, string][] = [];
  const version = async (file: string) => {
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink()) return hash(await fs.readlink(file));
    // Past what the forms can write, its size and time stand for the bytes.
    return stat.isFile() && stat.size <= textFileByteLimit
      ? hash(await fs.readFile(file))
      : hash(`${stat.size} ${stat.mtimeMs}`);
  };
  const visit = async (relative: string) => {
    for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      const inside = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) await visit(inside);
      else found.push([inside, await version(path.join(root, inside))]);
    }
  };
  await visit('');
  return Object.fromEntries(found);
}

/**
 * Writes the files behind the Schema settings: `AGENTS.md` (the brain's and a
 * knowledge folder's), `.claude/rules/*.md`, `.claude/settings.json` and the files
 * of a skill package, and the same settings where one CLI already keeps them
 * (`CLAUDE.md`, `GEMINI.md`, `.agents/rules/*.md`, `.claude/skills`,
 * `.codex/skills`; ADR 090). Nothing else is reachable through it: the path must be one
 * `settingKind` names, in the layer that kind belongs to, inside the brain, and no
 * folder on the way or the file itself may be an alias, except a folder linked to
 * a folder of the same name elsewhere in the brain's Schema (`.agents/skills` to
 * `.claude/skills`, say). The same holds for the
 * irori agent's folder, which `folderOf` resolves by its id; there only the root
 * `AGENTS.md` counts as instructions.
 */
export class SchemaSettingsService {
  private queue = new SerialQueue();
  constructor(
    files: FileService,
    private readonly search: SearchService,
    private readonly folderOf: (scopeId: string) => Promise<SchemaFolder> = async (scopeId) =>
      spaceFolder(files, scopeId),
  ) {}

  /** The instructions, rules and skill files a brain has; skills themselves come from `skills`. */
  async list(scopeId: string): Promise<SchemaSettings> {
    const folder = await this.folderOf(scopeId);
    const present = async (file: string) => {
      const parent = path.posix.dirname(file);
      return (await this.optional(() => folder.entries(parent === '.' ? '' : parent))).some(
        (entry) => entry.path === file && !entry.directory && !entry.blocked,
      );
    };
    const instructions: string[] = [];
    for (const file of rootInstructionFiles) if (await present(file)) instructions.push(file);
    const folders: string[] = [];
    const nested: string[] = [];
    const walk = folder.knowledge
      ? await this.search.walk(
          scopeId,
          (relative) => relative.split('/').at(-1) === instructionsFile,
          (directory) => {
            if (folders.length < folderLimit) folders.push(directory);
            return true;
          },
          async ({ path: relative }) => {
            nested.push(relative);
          },
        )
      : { incomplete: false, limited: false, unchecked: undefined };
    const rules: string[] = [];
    for (const root of ruleRoots)
      rules.push(
        ...(await this.optional(() => folder.entries(root)))
          .filter((entry) => !entry.directory && !entry.blocked && ruleFileName(entry.name))
          .map((entry) => entry.path)
          .sort((a, b) => a.localeCompare(b)),
      );
    const claudeSettings = await present(claudeSettingsFile);
    const attachments: SchemaSettings['attachments'] = {};
    for (const name of await this.skillNames(folder)) {
      const directory = await this.skillFolder(folder, name);
      attachments[name] = await this.attachments(folder, directory);
    }
    const ownHooks: string[] = [];
    for (const { file } of ownHookFiles) if (await present(file)) ownHooks.push(file);
    const taken = new Set(nested.map((file) => path.posix.dirname(file)));
    return {
      instructions: [...instructions, ...nested.sort((a, b) => a.localeCompare(b))],
      folders: folders.filter((folder) => !taken.has(folder)).sort((a, b) => a.localeCompare(b)),
      rules,
      claudeSettings,
      attachments,
      ...(ownHooks.length ? { ownHooks } : {}),
      // A limit reached is told apart from a folder that could not be read (#976).
      ...(walk.limited || folders.length >= folderLimit ? { incomplete: true } : {}),
      ...(walk.unchecked?.length ? { unchecked: walk.unchecked } : {}),
    };
  }

  /**
   * The `AGENTS.md` of a vault's knowledge folders, by their paths inside it: the
   * instructions of a folder below its root, which irori names to a CLI that does
   * not load them itself (ADR 058). The irori agent's folder has none.
   */
  async nestedInstructions(scopeId: string): Promise<string[]> {
    const folder = await this.folderOf(scopeId);
    if (!folder.knowledge) return [];
    const nested: string[] = [];
    await this.search.walk(
      scopeId,
      (relative) => relative.split('/').at(-1) === instructionsFile,
      () => nested.length < folderLimit,
      async ({ path: relative }) => {
        if (relative !== instructionsFile) nested.push(relative);
      },
    );
    return nested.sort((a, b) => a.localeCompare(b));
  }

  /** A setting's text, whatever its extension, under the editor's limits. */
  async read(scopeId: string, relative: string): Promise<Document> {
    const filename = await this.target(await this.folderOf(scopeId), relative, false);
    const stat = await fs.lstat(filename);
    if (!stat.isFile())
      throw Error(t('通常のファイルではありません。', 'This is not an ordinary file.'));
    if (stat.size > textFileByteLimit) throw Error('The text editor supports files up to 2 MiB');
    const bytes = await fs.readFile(filename);
    const text = utf8Text(bytes);
    if (text === undefined)
      throw Error(
        t('テキストではないファイルは編集できません。', 'Only text files can be edited here.'),
      );
    return { scopeId, path: relative, text, hash: hash(bytes) };
  }

  /**
   * Creates (`expected` null), replaces (`expected` the hash of the bytes being
   * replaced) or, with `text` null, deletes one setting file. A file changed
   * meanwhile is never overwritten or removed. Folders a new file needs are
   * created; folders a deletion empties inside a skill package are removed.
   */
  async write(scopeId: string, relative: string, text: string | null, expected: string | null) {
    return this.queue.run(async (): Promise<Document | null> => {
      if (text !== null) editableText(text);
      const folder = await this.folderOf(scopeId);
      // The irori agent's AGENTS.md marks its folder as set up; it is edited, never removed.
      if (!folder.knowledge && relative === instructionsFile && text === null) throw refused();
      const filename = await this.target(folder, relative, text !== null && expected === null);
      const existing = await fs.lstat(filename).catch((error) => {
        if (!isMissing(error)) throw error;
      });
      if (existing && (!existing.isFile() || existing.isSymbolicLink()))
        throw Error(t('通常のファイルではありません。', 'This is not an ordinary file.'));
      const current = async () => hash(await fs.readFile(filename));
      if (expected === null) {
        if (existing || text === null) throw Error(fileExists());
        await writeExclusive(filename, text);
        return this.read(scopeId, relative);
      }
      if (!existing || (await current()) !== expected) throw changed();
      if (text === null) {
        await fs.unlink(filename);
        await this.prune(folder, relative);
        return null;
      }
      await replaceChecked(filename, text, existing.mode, async () => {
        if ((await current()) !== expected) throw changed();
      });
      return this.read(scopeId, relative);
    });
  }

  /** Every file of a skill package, as a deletion of the package expects them. */
  async skillFiles(scopeId: string, name: string): Promise<SkillFiles> {
    skillName.parse(name);
    const schema = await this.folderOf(scopeId);
    return versions(await this.folder(schema, await this.skillFolder(schema, name), false));
  }

  /**
   * Renames a skill package's folder while each `expected` file is as it was read, or with
   * `to` null removes the package and its files: exactly the `expected` ones, so nothing
   * added or changed since they were read goes too.
   */
  async moveSkill(scopeId: string, name: string, to: string | null, expected: SkillFiles = {}) {
    return this.queue.run(async () => {
      skillName.parse(name);
      if (to !== null) skillName.parse(to);
      const schema = await this.folderOf(scopeId);
      const directory = await this.skillFolder(schema, name);
      const from = await this.folder(schema, directory, false);
      // Renaming or removing a linked package would act on the link, not the skill.
      if ((await fs.lstat(from)).isSymbolicLink()) throw linkedSkill(directory);
      if (to === null) {
        if (!isDeepStrictEqual(await versions(from), { ...expected })) throw changed();
        // The folder itself was checked; rm removes links inside it without following them.
        await fs.rm(from, { recursive: true });
        return;
      }
      const destination = path.join(path.dirname(from), to);
      if (
        await fs.lstat(destination).then(
          () => true,
          (error) => {
            if (!isMissing(error)) throw error;
            return false;
          },
        )
      )
        throw Error(skillExists(to));
      if (Object.keys(expected).length) {
        const now = await versions(from);
        for (const file in expected) if (now[file] !== expected[file]) throw changed();
      }
      await fs.rename(from, destination);
    });
  }

  /** Every skill package folder's name, across the skill folders, each once. */
  private async skillNames(schema: SchemaFolder) {
    const names = new Set<string>();
    for (const root of skillRoots)
      for (const entry of await this.optional(() => schema.entries(root)))
        if (entry.directory && !entry.blocked && skillName.safeParse(entry.name).success)
          names.add(entry.name);
    return [...names];
  }

  /**
   * Where a skill of this name is kept: the first skill folder holding a
   * package of it, as the listing takes it, or where irori writes a new one.
   */
  private async skillFolder(schema: SchemaFolder, name: string) {
    const entries = (relative: string) => schema.entries(relative).catch(() => []);
    for (const root of skillRoots)
      if (
        (await entries(`${root}/${name}`)).some(
          (entry) => !entry.directory && (entry.name === skillFile || entry.name === retiredFile),
        )
      )
        return `${root}/${name}`;
    for (const root of skillRoots)
      if ((await entries(root)).some((entry) => entry.name === name)) return `${root}/${name}`;
    return `${skillsRoot}/${name}`;
  }

  private async optional<T>(read: () => Promise<T[]>) {
    return read().catch((error) => {
      if (isMissing(error)) return [] as T[];
      throw error;
    });
  }

  private async attachments(schema: SchemaFolder, directory: string) {
    const out: string[] = [];
    const visit = async (folder: string, depth: number) => {
      for (const entry of await schema.entries(folder)) {
        if (out.length >= attachmentLimit || entry.blocked || entry.name.startsWith('.')) continue;
        const inside = entry.path.slice(directory.length + 1);
        if (entry.directory) {
          if (depth < 3) await visit(entry.path, depth + 1);
        } else if (settingKind(entry.path) === 'skill' && attachmentPath(inside)) out.push(inside);
      }
    };
    await visit(directory, 0).catch((error) => {
      if (!isMissing(error)) throw error;
    });
    return out.sort((a, b) => a.localeCompare(b));
  }

  /** The file a setting path names, after checking every folder on the way. */
  private async target(schema: SchemaFolder, relative: string, create: boolean) {
    const kind = settingKind(relative);
    const layer = schema.layer(relative);
    if (
      !kind ||
      (kind === 'instructions' && !rootInstructionFiles.includes(relative)
        ? layer !== 'Knowledge_Base'
        : layer !== 'schema')
    )
      throw refused();
    const parent = path.posix.dirname(relative);
    const folder = await this.folder(schema, parent === '.' ? '' : parent, create);
    return path.join(folder, path.posix.basename(relative));
  }

  /**
   * A folder inside the brain with no alias on the way, created when asked. A
   * folder linked to a same-named one elsewhere in the Schema is the same folder.
   */
  private async folder(schema: SchemaFolder, relative: string, create: boolean) {
    // Each folder's own check: the same brain, not a nested one or another layer's alias.
    await ordinaryFolders(relative, create, {
      location: (prefix) => path.join(schema.root, prefix),
      resolve: (prefix) => schema.resolve(prefix),
      notFolder: refused,
      moved: refused,
      linked: (prefix, actual) =>
        schemaPathOf(schema, actual)?.split('/').at(-1) === path.posix.basename(prefix),
    });
    return path.join(schema.root, relative);
  }

  /** Removes the folders a deletion emptied inside a skill package, never the package itself. */
  private async prune(schema: SchemaFolder, relative: string) {
    const parts = relative.split('/');
    if (!skillRootOf(relative)) return;
    const root = schema.root;
    for (let end = parts.length - 1; end > 3; end--) {
      const folder = path.join(root, ...parts.slice(0, end));
      if ((await fs.lstat(folder)).isSymbolicLink() || (await fs.readdir(folder)).length) return;
      await fs.rmdir(folder);
    }
  }
}
