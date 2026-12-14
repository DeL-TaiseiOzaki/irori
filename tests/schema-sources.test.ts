import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { SearchService } from '../src/host/search';
import { SchemaSettingsService } from '../src/host/schema-settings';
import { spaceFolder } from '../src/host/schema-folder';
import { fitParts, readSchemaParts } from '../src/host/schema-parts';
import {
  findSkill,
  parseSkill,
  readSkillReach,
  readSkills,
  requireSkill,
  skillFolderNames,
  skillPackages,
} from '../src/host/skills';
import { settingKind } from '../src/domain/schema-settings';
import {
  nativeInstructionFiles,
  nativeRuleRoots,
  nativeSkillRoots,
  ruleRoots,
  skillRoots,
} from '../src/domain/schema-sources';
import { agentIds } from '../src/domain/types';
import { classify } from '../src/domain/scopes';
import { folderSchema, folderSchemaHasParts } from '../prompts/folder-schema';

// A folder that already holds a Schema written for one CLI, registered as a
// vault as it is (ADR 090): irori reads every place a CLI keeps its Schema in.
const skill = (name: string, description = `${name} skill`) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\nDo ${name}.\n`;

async function vault(t: TestContext) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori schema sources ')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const write = async (relative: string, text: string) => {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  };
  const register = () => files.register(root, 'Existing', 'personal');
  return { base, files, root, write, register };
}

test('every CLI has a row in each table of Schema places', () => {
  for (const id of agentIds) {
    assert.ok(nativeSkillRoots[id], id);
    assert.ok(nativeRuleRoots[id], id);
    assert.ok(nativeInstructionFiles[id], id);
    for (const root of nativeSkillRoots[id]) assert.ok(skillRoots.includes(root));
    for (const root of nativeRuleRoots[id]) assert.ok(ruleRoots.includes(root));
  }
  // Each skill folder is some CLI's own, so nothing irori lists is read by none.
  for (const root of skillRoots)
    assert.ok(
      agentIds.some((id) => nativeSkillRoots[id].includes(root)),
      root,
    );
});

test("skills a CLI keeps in its own folder are the vault's skills", async (t) => {
  const v = await vault(t);
  await v.write('.claude/skills/review/SKILL.md', skill('review'));
  await v.write('.codex/skills/deploy/SKILL.md', skill('deploy'));
  await v.write('.agents/skills/plan/SKILL.md', skill('plan'));
  const space = await v.register();
  const listing = await readSkills(v.files, space.scopeId);
  assert.deepEqual(listing.problems, []);
  assert.deepEqual(
    listing.skills.map((item) => [item.name, item.path]),
    [
      ['deploy', '.codex/skills/deploy/SKILL.md'],
      ['plan', '.agents/skills/plan/SKILL.md'],
      ['review', '.claude/skills/review/SKILL.md'],
    ],
    'ordered by name, each by the path it is kept at',
  );
  assert.equal((await requireSkill(v.files, space.scopeId, 'review')).instructions, 'Do review.');
  assert.equal((await requireSkill(v.files, space.scopeId, 'deploy')).instructions, 'Do deploy.');
  await assert.rejects(() => requireSkill(v.files, space.scopeId, 'absent'), /absent/);

  const folder = spaceFolder(v.files, space.scopeId);
  assert.deepEqual((await skillFolderNames(folder)).sort(), ['deploy', 'plan', 'review']);
  assert.deepEqual(await skillFolderNames(folder, nativeSkillRoots.claude), ['review']);
  assert.deepEqual((await skillFolderNames(folder, nativeSkillRoots.codex)).sort(), [
    'deploy',
    'plan',
  ]);
  const { packages, taken } = await skillPackages(folder);
  assert.deepEqual(
    packages.map((item) => [item.name, item.root, item.folder]),
    [
      ['plan', '.agents/skills', path.join(v.root, '.agents', 'skills', 'plan')],
      ['review', '.claude/skills', path.join(v.root, '.claude', 'skills', 'review')],
      ['deploy', '.codex/skills', path.join(v.root, '.codex', 'skills', 'deploy')],
    ],
  );
  assert.deepEqual([...taken].sort(), ['deploy', 'plan', 'review']);

  // The reach view says where each is kept; `.agents/skills` needs no saying.
  const reach = await readSkillReach(v.files, space.scopeId, path.join(v.base, 'home'));
  assert.deepEqual(reach.entries, [
    { name: 'deploy', root: '.codex/skills', found: [] },
    { name: 'plan', found: [] },
    { name: 'review', root: '.claude/skills', found: [] },
  ]);
});

test('large skills in every folder list only their metadata and load in full when chosen', async (t) => {
  const v = await vault(t);
  const steps = '手順を確認する。\n'.repeat(1_200) + 'Final step.';
  for (const root of skillRoots) {
    const name = root.split('/')[0].slice(1);
    const header =
      root === '.claude/skills' ? '' : `---\nname: ${name}\ndescription: Review.\n---\n`;
    await v.write(`${root}/${name}/SKILL.md`, header + steps);
  }

  const { scopeId } = await v.register();
  const { skills, problems } = await readSkills(v.files, scopeId);
  assert.deepEqual(problems, []);
  assert.equal(skills.length, skillRoots.length);
  for (const item of skills) {
    assert.ok(!('instructions' in item));
    assert.equal((await requireSkill(v.files, scopeId, item.name)).instructions, steps);
  }
});

test('a name in several skill folders is one skill, taken from the first that holds it', async (t) => {
  if (process.platform === 'win32') return t.skip('directory links need privileges on Windows');
  const v = await vault(t);
  await v.write('.agents/skills/plan/SKILL.md', skill('plan', 'AGENTS-PLAN'));
  await v.write('.claude/skills/plan/SKILL.md', skill('plan', 'CLAUDE-PLAN'));
  await v.write('.claude/skills/review/SKILL.md', skill('review'));
  await v.write('.codex/skills/review/SKILL.md', skill('review', 'CODEX-REVIEW'));
  // A folder that is not a package does not take the name from another CLI's folder.
  await v.write('.agents/skills/deploy/notes.txt', 'not a package');
  await v.write('.codex/skills/deploy/SKILL.md', skill('deploy'));
  // A package irori cannot read keeps its name: the CLI may still load it.
  await v.write('.agents/skills/broken/SKILL.md', 'no front matter');
  await v.write('.claude/skills/broken/SKILL.md', skill('broken'));
  // A retired name stays retired, whatever another CLI's folder still holds.
  await v.write(
    '.agents/skills/old/RETIRED.md',
    '---\nretired: 2026-12-01\nreason: Folded into plan.\n---\n',
  );
  await v.write('.claude/skills/old/SKILL.md', skill('old'));
  // One package linked into another CLI's folder is the same package.
  await v.write('.agents/skills/shared/SKILL.md', skill('shared'));
  await symlink(
    path.join('..', '..', '.agents', 'skills', 'shared'),
    path.join(v.root, '.claude', 'skills', 'shared'),
    'dir',
  );
  const space = await v.register();
  const listing = await readSkills(v.files, space.scopeId);
  assert.deepEqual(
    listing.skills.map((item) => [item.name, item.description, item.path]),
    [
      ['deploy', 'deploy skill', '.codex/skills/deploy/SKILL.md'],
      ['plan', 'AGENTS-PLAN', '.agents/skills/plan/SKILL.md'],
      ['review', 'review skill', '.claude/skills/review/SKILL.md'],
      ['shared', 'shared skill', '.agents/skills/shared/SKILL.md'],
    ],
  );
  assert.deepEqual(
    listing.retired.map((item) => item.path),
    ['.agents/skills/old/RETIRED.md'],
  );
  assert.deepEqual(
    listing.problems.map((problem) => problem.directory),
    ['.agents/skills/broken'],
  );
  const folder = spaceFolder(v.files, space.scopeId);
  await assert.rejects(() => findSkill(folder, 'old'), /2026-12-01/);
  await assert.rejects(() => findSkill(folder, 'broken'), /front matter/);
  const { packages, taken } = await skillPackages(folder);
  assert.deepEqual(
    packages.map((item) => `${item.root}/${item.name}`).sort(),
    [
      '.agents/skills/broken',
      '.agents/skills/plan',
      '.agents/skills/shared',
      '.claude/skills/review',
      '.codex/skills/deploy',
    ],
    'what a CLI would load: the unreadable one too, never the retired one',
  );
  assert.ok(taken.has('old'));
});

test("a skill in .claude/skills is read as Claude Code reads it, the others by the Agent Skills' rule", () => {
  const bare =
    '# Review a change\n\nRead the diff first.\nThen the tests.\n\n## Steps\n\n1. Read.\n';
  const read = parseSkill('review', bare, '.claude/skills');
  assert.equal(read.name, 'review');
  assert.equal(read.description, 'Review a change', 'its first line, without the heading marks');
  assert.equal(read.path, '.claude/skills/review/SKILL.md');
  assert.equal(read.instructions, bare.trim());
  const unnamed = parseSkill(
    'review',
    '---\ndescription: Reviews a change.\nallowed-tools: Read, Grep\n---\n\nRead the diff.\n',
    '.claude/skills',
  );
  assert.deepEqual([unnamed.name, unnamed.description], ['review', 'Reviews a change.']);
  const undescribed = parseSkill(
    'review',
    '---\nname: review\n---\n\nRead the diff first.\n\nThen the tests.\n',
    '.claude/skills',
  );
  assert.equal(undescribed.description, 'Read the diff first.');
  // Claude Code runs a skill by its folder's name whatever its front matter calls it.
  const renamed = parseSkill('review', '---\nname: Code Review\n---\n\nRead.\n', '.claude/skills');
  assert.deepEqual([renamed.name, renamed.description], ['review', 'Read.']);
  assert.throws(() => parseSkill('Review', bare, '.claude/skills'), /directory/);
  for (const root of ['.agents/skills', '.codex/skills'] as const) {
    assert.throws(() => parseSkill('review', bare, root), /front matter/);
    assert.throws(
      () => parseSkill('review', '---\ndescription: Reviews.\n---\n\nRead.\n', root),
      /name/,
    );
    assert.throws(() => parseSkill('review', skill('other'), root), /does not match its directory/);
    assert.equal(parseSkill('review', skill('review'), root).path, `${root}/review/SKILL.md`);
  }
});

test("instructions and rules a CLI keeps in its own files are the vault's too", async (t) => {
  const v = await vault(t);
  await v.write('AGENTS.md', 'AGENTS-INSTRUCTIONS\n');
  await v.write('CLAUDE.md', 'CLAUDE-INSTRUCTIONS\n@docs/style.md\n');
  await v.write('GEMINI.md', 'GEMINI-INSTRUCTIONS\n');
  await v.write('.claude/rules/tone.md', 'CLAUDE-RULE\n');
  await v.write('.agents/rules/review.md', '---\ntrigger: always_on\n---\n\nAGENTS-RULE\n');
  await v.write('.claude/skills/review/SKILL.md', skill('review'));
  const space = await v.register();
  assert.equal(classify(v.files.get(space.scopeId), 'GEMINI.md'), 'schema');
  assert.equal(classify(v.files.get(space.scopeId), 'CLAUDE.md'), 'schema');
  const parts = await readSchemaParts(spaceFolder(v.files, space.scopeId));
  assert.equal(parts.instructions, 'AGENTS-INSTRUCTIONS');
  assert.deepEqual(parts.own, [
    {
      name: 'CLAUDE.md',
      file: path.join(v.root, 'CLAUDE.md'),
      text: 'CLAUDE-INSTRUCTIONS\n@docs/style.md',
    },
    { name: 'GEMINI.md', file: path.join(v.root, 'GEMINI.md'), text: 'GEMINI-INSTRUCTIONS' },
  ]);
  assert.deepEqual(
    parts.rules.map((rule) => [path.relative(v.root, rule.file), rule.root]),
    [
      [path.join('.claude', 'rules', 'tone.md'), '.claude/rules'],
      [path.join('.agents', 'rules', 'review.md'), '.agents/rules'],
    ],
  );
  assert.deepEqual(
    parts.skills.map((item) => [item.name, item.root]),
    [['review', '.claude/skills']],
  );

  // What fits goes whole; what does not is named for the agent to read.
  const fitted = fitParts(parts.instructions, parts.rules, 64, parts.own);
  assert.equal(fitted.instructions, 'AGENTS-INSTRUCTIONS');
  assert.deepEqual(
    fitted.own.map((item) => 'text' in item),
    [false, false],
    'both together do not fit in what is left, so each is named',
  );
  const roomy = fitParts(parts.instructions, parts.rules, 4096, parts.own);
  assert.deepEqual(
    roomy.own.map((item) => item.text),
    ['CLAUDE-INSTRUCTIONS\n@docs/style.md', 'GEMINI-INSTRUCTIONS'],
  );
  assert.ok(roomy.rules.every((rule) => rule.text !== undefined));

  // The words Codex hears: Claude Code's and the Antigravity CLI's files, both rule folders, the skill.
  const words = folderSchema({
    root: v.root,
    cli: 'Codex',
    own: roomy.own.map((item) => ({
      file: item.file,
      cli: item.name === 'GEMINI.md' ? 'Antigravity CLI' : 'Claude Code',
      text: item.text,
    })),
    nested: [],
    rules: roomy.rules,
    skills: parts.skills,
  });
  for (const expected of [
    'CLAUDE-INSTRUCTIONS',
    'GEMINI-INSTRUCTIONS',
    'written-for="Claude Code"',
    '`@path`',
    'CLAUDE-RULE',
    'AGENTS-RULE',
    `review: review skill (${path.join(v.root, '.claude', 'skills', 'review', 'SKILL.md')})`,
  ])
    assert.ok(words.includes(expected), expected);
  assert.equal(
    folderSchemaHasParts({ root: v.root, cli: 'Codex', nested: [], rules: [], skills: [] }),
    false,
  );
  assert.equal(
    folderSchemaHasParts({
      root: v.root,
      cli: 'Codex',
      own: [{ file: path.join(v.root, 'CLAUDE.md'), cli: 'Claude Code' }],
      nested: [],
      rules: [],
      skills: [],
    }),
    true,
  );
});

test('an instruction file that only leads to AGENTS.md is not given twice', async (t) => {
  if (process.platform === 'win32') return t.skip('links need privileges on Windows');
  const v = await vault(t);
  await v.write('AGENTS.md', 'AGENTS-INSTRUCTIONS\n');
  await v.write('CLAUDE.md', '@AGENTS.md\n');
  await v.write('.claude/CLAUDE.md', 'AGENTS-INSTRUCTIONS\n');
  await symlink('AGENTS.md', path.join(v.root, 'GEMINI.md'));
  const space = await v.register();
  const folder = spaceFolder(v.files, space.scopeId);
  assert.deepEqual((await readSchemaParts(folder)).own, []);
  // One that says more than the import is the vault's instructions.
  await v.write('CLAUDE.md', '@AGENTS.md\n\nAlso: CLAUDE-ONLY\n');
  assert.deepEqual(
    (await readSchemaParts(folder)).own.map((item) => item.name),
    ['CLAUDE.md'],
  );
});

test('the Schema settings list and edit a setting where a CLI keeps it', async (t) => {
  const v = await vault(t);
  await v.write('CLAUDE.md', 'CLAUDE-INSTRUCTIONS\n');
  await v.write('GEMINI.md', 'GEMINI-INSTRUCTIONS\n');
  await v.write('.agents/rules/review.md', 'AGENTS-RULE\n');
  await v.write('.claude/rules/tone.md', 'CLAUDE-RULE\n');
  await v.write('.claude/skills/review/SKILL.md', skill('review'));
  await v.write('.claude/skills/review/scripts/check.sh', 'echo ok\n');
  await v.write('.codex/skills/deploy/SKILL.md', skill('deploy'));
  await v.write('.codex/hooks.json', '{"hooks":{}}\n');
  await v.write('.agents/hooks.json', '{}\n');
  const space = await v.register();
  const id = space.scopeId;
  const settings = new SchemaSettingsService(v.files, new SearchService(v.files));

  for (const [relative, kind] of [
    ['CLAUDE.md', 'instructions'],
    ['.claude/CLAUDE.md', 'instructions'],
    ['GEMINI.md', 'instructions'],
    ['.agents/rules/review.md', 'rule'],
    ['.claude/skills/review/SKILL.md', 'skill'],
    ['.claude/skills/review/scripts/check.sh', 'skill'],
    ['.codex/skills/deploy/SKILL.md', 'skill'],
  ] as const)
    assert.equal(settingKind(relative), kind, relative);
  for (const relative of [
    '.codex/hooks.json',
    '.agents/hooks.json',
    '.claude/skills/review',
    '.claude/skills/Review/SKILL.md',
    '.agents/rules/deep/review.md',
    '.codex/rules/default.rules',
    '.claude/commands/x.md',
  ])
    assert.equal(settingKind(relative), undefined, relative);

  const listed = await settings.list(id);
  assert.deepEqual(listed.instructions, ['CLAUDE.md', 'GEMINI.md']);
  assert.deepEqual(listed.rules, ['.claude/rules/tone.md', '.agents/rules/review.md']);
  assert.deepEqual(listed.attachments, { review: ['scripts/check.sh'], deploy: [] });
  assert.deepEqual(listed.ownHooks, ['.codex/hooks.json', '.agents/hooks.json']);

  // Edited where they are kept, with the same hash check.
  const claude = await settings.read(id, 'CLAUDE.md');
  await settings.write(id, 'CLAUDE.md', 'CLAUDE-EDITED\n', claude.hash);
  assert.equal(await readFile(path.join(v.root, 'CLAUDE.md'), 'utf8'), 'CLAUDE-EDITED\n');
  const rule = await settings.read(id, '.agents/rules/review.md');
  await settings.write(id, '.agents/rules/review.md', 'AGENTS-EDITED\n', rule.hash);
  const package_ = await settings.read(id, '.claude/skills/review/SKILL.md');
  await settings.write(
    id,
    '.claude/skills/review/SKILL.md',
    skill('review', 'EDITED'),
    package_.hash,
  );
  assert.equal((await requireSkill(v.files, id, 'review')).description, 'EDITED');
  await settings.write(id, '.claude/skills/review/notes.md', 'NOTES\n', null);
  assert.deepEqual((await settings.list(id)).attachments.review, ['notes.md', 'scripts/check.sh']);

  // A renamed or removed package stays in, or leaves, the folder it is kept in.
  await settings.moveSkill(id, 'deploy', 'release');
  assert.ok(existsSync(path.join(v.root, '.codex', 'skills', 'release', 'SKILL.md')));
  assert.ok(!existsSync(path.join(v.root, '.agents', 'skills', 'release')));
  await settings.moveSkill(id, 'review', null);
  assert.ok(!existsSync(path.join(v.root, '.claude', 'skills', 'review')));
  // The other CLIs' own hook files are named, never written through the settings.
  await assert.rejects(() => settings.read(id, '.codex/hooks.json'), /Schema/);
  await assert.rejects(() => settings.write(id, '.agents/hooks.json', '{}', null), /Schema/);
  // A new skill of a name another CLI's folder has goes where irori writes them, and wins the name.
  await v.write('.claude/skills/plan/SKILL.md', skill('plan', 'CLAUDE-PLAN'));
  await settings.write(id, '.agents/skills/plan/SKILL.md', skill('plan', 'IRORI-PLAN'), null);
  assert.equal((await requireSkill(v.files, id, 'plan')).description, 'IRORI-PLAN');
  await settings.moveSkill(id, 'plan', null);
  assert.equal((await requireSkill(v.files, id, 'plan')).description, 'CLAUDE-PLAN');
});
