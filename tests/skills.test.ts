import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  characters,
  maxSkillDescription,
  maxSkills,
  retirementNotice,
  skillVisible,
  skillsRoot,
} from '../src/domain/skills';
import { promptWithSkill } from '../prompts';
import { FileService } from '../src/host/files';
import {
  parseRetired,
  parseSkill,
  readSkillReach,
  readSkills,
  requireSkill,
} from '../src/host/skills';
import { messageInput } from '../src/domain/conversation';

const body = (
  name: string,
  description = 'Does one bounded thing.',
  instructions = '# Steps\n\n1. Read.',
) => `---\nname: ${name}\ndescription: ${description}\n---\n\n${instructions}\n`;
const retiredBody =
  '---\nretired: 2026-09-21\nreason: Folded into journal.\nreplacement: journal\n---\n';

test('A description is read up to the Agent Skills limit, and past it the skill still loads', () => {
  // Skills moved from another vault had 541–625 character descriptions and vanished at 400.
  for (const length of [625, maxSkillDescription]) {
    const skill = parseSkill('capture', body('capture', 'あ'.repeat(length)));
    assert.equal(skill.description, 'あ'.repeat(length));
    assert.equal(skill.notice, undefined);
  }
  // The limit counts characters as the specification does, not UTF-16 units.
  const astral = parseSkill('capture', body('capture', '𝒜'.repeat(maxSkillDescription)));
  assert.equal(astral.notice, undefined);

  const long = parseSkill('capture', body('capture', 'd'.repeat(maxSkillDescription + 200)));
  assert.equal(long.instructions, '# Steps\n\n1. Read.', 'the body is kept whole');
  assert.equal(characters(long.description), maxSkillDescription);
  assert.ok(long.description.endsWith('…'));
  assert.match(long.notice ?? '', /1224/);
});

test('A skill package declares a name matching its directory, a description and instructions', () => {
  const skill = parseSkill('capture', body('capture'));
  assert.equal(skill.name, 'capture');
  assert.equal(skill.description, 'Does one bounded thing.');
  assert.equal(skill.instructions, '# Steps\n\n1. Read.');
  assert.equal(skill.path, '.agents/skills/capture/SKILL.md');
  assert.deepEqual([skill.roles, skill.projects], [[], []], 'unscoped by default');

  // A BOM, CRLF, quoted values and ordinary YAML metadata are valid authoring.
  const quoted = parseSkill(
    'journal',
    '﻿---\r\nname: "journal"\r\ndescription: >-\r\n  Writes yesterday\'s\r\n  journal.\r\nmetadata:\r\n  owner: user\r\n---\r\nBody\r\n',
  );
  assert.equal(quoted.description, "Writes yesterday's journal.");
  assert.equal(quoted.instructions, 'Body');

  for (const [text, reason] of [
    ['no front matter at all', /SKILL\.md は --- で囲んだ frontmatter/],
    ['---\ndescription: d\n---\nB', /name/],
    ['---\nname: capture\n---\nB', /description/],
    ['---\nname: other\ndescription: d\n---\nB', /フォルダ名と違います/],
    ['---\nname: capture\nname: capture\ndescription: d\n---\nB', /unique/i],
    ['---\nname: capture\ndescription:\n  nested: value\n---\nB', /description/],
    [
      '---\nname: a: b\n---\nB',
      /^Error: frontmatter が YAML として正しくありません: Nested mappings/,
    ],
    ['---\nname: capture\ndescription: d\n---\n   \n', /手順がありません/],
  ] as const)
    assert.throws(() => parseSkill('capture', text), reason, text.slice(0, 30));

  assert.throws(() => parseSkill('Capture', body('Capture')), /Error: フォルダ名: .*半角小文字/);
  assert.throws(
    () => parseSkill('capture', '---\nname: capture\n---\nB'),
    /^Error: frontmatter の項目が正しくありません: description: [^[{]*$/,
    'a failure reads as the key and its reason, not as Zod JSON',
  );
  assert.equal(
    parseSkill('capture', '---\n# a comment\nname: capture\ndescription: d\n---\nB').name,
    'capture',
  );
});

test('A skill may name the roles and projects it is for, and a reader who chose one sees it', () => {
  // The Agent Skills convention keeps metadata values as strings; a list is tolerated.
  const scoped = parseSkill(
    'promote',
    '---\nname: promote\ndescription: d\nmetadata:\n  roles: editor, 研究者\n  projects:\n    - thesis\n---\nB',
  );
  assert.deepEqual(scoped.roles, ['editor', '研究者']);
  assert.deepEqual(scoped.projects, ['thesis']);
  assert.throws(
    () =>
      parseSkill(
        'promote',
        '---\nname: promote\ndescription: d\nmetadata:\n  roles: a b/c\n---\nB',
      ),
    /役割とプロジェクト/,
  );

  const everyone = { ...scoped, roles: [], projects: [] };
  const editors = { ...scoped, roles: ['editor'], projects: [] };
  const thesis = { ...scoped, roles: ['editor'], projects: ['thesis'] };
  assert.equal(skillVisible(everyone, {}), true);
  assert.equal(skillVisible(everyone, { role: 'pm', project: 'other' }), true);
  assert.equal(skillVisible(editors, {}), true, 'no choice means no narrowing');
  assert.equal(skillVisible(editors, { role: 'editor' }), true);
  assert.equal(skillVisible(editors, { role: 'pm' }), false);
  assert.equal(skillVisible(thesis, { role: 'editor' }), true);
  assert.equal(skillVisible(thesis, { role: 'editor', project: 'other' }), false);
  assert.equal(skillVisible(thesis, { role: 'pm', project: 'thesis' }), false);
});

test('A retirement marker says when, why and what replaces a skill, and never looks like one', () => {
  const old = parseRetired('old', retiredBody);
  assert.deepEqual(old, {
    name: 'old',
    retired: '2026-09-21',
    reason: 'Folded into journal.',
    replacement: 'journal',
    path: '.agents/skills/old/RETIRED.md',
  });
  assert.equal(
    retirementNotice(old),
    'old スキルは 2026-09-21 に退役しました: Folded into journal.（代わりに journal）',
  );
  assert.equal(
    parseRetired('old', '---\nretired: 2026-09-21\nreason: r\n---\nWhy.\n').replacement,
    undefined,
  );
  for (const [text, reason] of [
    ['---\nretired: yesterday\nreason: r\n---\n', /YYYY-MM-DD/],
    ['---\nretired: 2026-09-21\n---\n', /reason/],
    ['---\nretired: 2026-09-21\nreason: r\nreplacement: ../x\n---\n', /半角小文字/],
    // A CLI may load a nested .md under .agents/skills as a skill once it has a description.
    [
      '---\nretired: 2026-09-21\nreason: r\ndescription: d\n---\n',
      /name と description は書けません/,
    ],
    ['---\nretired: 2026-09-21\nreason: r\nname: old\n---\n', /name と description は書けません/],
    ['Just prose.', /RETIRED\.md は --- で囲んだ frontmatter/],
  ] as const)
    assert.throws(() => parseRetired('old', text), reason, text);
});

test('The chosen skill goes whole before the request, saying where it is from; a run names one by a valid name only', () => {
  // Longer than the former limit of 16 KiB.
  const steps = `# Steps\n\n${'手順を確認する。\n'.repeat(1_200)}Final step.`;
  const skill = parseSkill('distill', body('distill', undefined, steps));
  const composed = promptWithSkill(skill, 'Sort out yesterday.');
  assert(composed.includes(steps), 'the instructions are whole');
  assert(
    composed.indexOf('Final step.') < composed.indexOf('Sort out yesterday.'),
    'the request stays last',
  );
  assert(composed.includes('.agents/skills/distill/SKILL.md'), 'the source is stated');
  assert(composed.includes('from .agents/skills/distill/'), 'package-relative paths have a base');
  assert(composed.includes('schema layer'));
  // The run input accepts a skill name and refuses anything that is not one.
  assert.equal(messageInput.parse({ prompt: 'x', skill: 'distill' }).skill, 'distill');
  assert.equal(messageInput.parse({ prompt: 'x' }).skill, undefined);
  for (const skill of ['../escape', 'Capture', 'a b', ''])
    assert.throws(() => messageInput.parse({ prompt: 'x', skill }));
});

test('Skill listing is scoped to the schema layer, ordered, and reports what it could not read', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori skills 日本語 '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Knowledge', 'personal');

  assert.deepEqual(await readSkills(files, space.scopeId), {
    skills: [],
    retired: [],
    problems: [],
  });

  const pkg = async (name: string, text?: string) => {
    await mkdir(path.join(root, skillsRoot, name), { recursive: true });
    if (text !== undefined) await writeFile(path.join(root, skillsRoot, name, 'SKILL.md'), text);
  };
  await pkg('promote', body('promote'));
  await pkg('capture', body('capture'));
  await pkg('empty');
  await pkg('broken', '---\nname: mismatch\ndescription: d\n---\nB');
  await pkg('long', body('long', 'd'.repeat(maxSkillDescription + 1)));
  for (let index = 0; index < maxSkills; index++)
    await pkg(`a-empty-${String(index).padStart(2, '0')}`);
  await pkg('z-last', body('z-last'));

  const listing = await readSkills(files, space.scopeId);
  assert.deepEqual(
    listing.skills.map((skill) => skill.name),
    ['capture', 'long', 'promote', 'z-last'],
    'sorted, and directories without SKILL.md do not consume the package limit',
  );
  assert.deepEqual(
    listing.problems.map((problem) => problem.directory),
    ['.agents/skills/broken'],
    'a malformed package is reported rather than silently dropped',
  );
  assert.equal(
    listing.problems[0].message,
    'frontmatter の name（"mismatch"）がフォルダ名と違います',
  );

  assert.equal((await requireSkill(files, space.scopeId, 'capture')).name, 'capture');
  await assert.rejects(() => requireSkill(files, space.scopeId, 'empty'), /スキルがありません/);
  await assert.rejects(() => requireSkill(files, space.scopeId, 'unknown'), /スキルがありません/);

  if (process.platform !== 'win32') {
    await rm(path.join(root, skillsRoot, 'broken', 'SKILL.md'));
    await symlink(
      path.join(root, '.irori', 'scope.json'),
      path.join(root, skillsRoot, 'broken', 'SKILL.md'),
    );
    const aliased = await readSkills(files, space.scopeId);
    assert.match(aliased.problems[0].message, /alias/);
    assert.equal(aliased.skills.length, 4, 'an alias never becomes a skill');

    await symlink(
      path.join(root, skillsRoot, 'capture'),
      path.join(root, skillsRoot, 'linked'),
      'dir',
    );
    const linked = await readSkills(files, space.scopeId);
    assert.deepEqual(
      linked.problems.map((problem) => problem.directory),
      ['.agents/skills/broken', '.agents/skills/linked'],
      'an aliased package directory is reported rather than silently omitted',
    );
    assert(linked.problems.every((problem) => /alias/.test(problem.message)));
  }
});

test('Skills past the limit are left out of the list, whichever folder they are in, and the list says so', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori many skills '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const { scopeId } = await files.register(root, 'Knowledge', 'personal');
  const pkg = async (folder: string, name: string, text = body(name)) => {
    await mkdir(path.join(root, folder, name), { recursive: true });
    await writeFile(path.join(root, folder, name, 'SKILL.md'), text);
  };
  // As many as are shown, over two folders: one in both counts once, one not readable counts.
  await pkg(skillsRoot, 'broken', 'No front matter.\n');
  const names = Array.from(
    { length: maxSkills - 1 },
    (_, index) => `s-${String(index).padStart(2, '0')}`,
  );
  for (const [index, name] of names.entries())
    await pkg(index < 20 ? skillsRoot : '.claude/skills', name);
  await pkg('.claude/skills', names[0]);
  const read = async () => {
    const { skills, problems } = await readSkills(files, scopeId);
    return { names: skills.map((skill) => skill.name), problems };
  };
  const full = await read();
  assert.deepEqual(full.names, names);
  assert.deepEqual(
    full.problems.map((problem) => problem.directory),
    [`${skillsRoot}/broken`],
  );
  await pkg('.codex/skills', 'a-late-one');
  const over = await read();
  assert.deepEqual(over.names, names);
  assert.deepEqual(over.problems.slice(1), [
    { directory: skillsRoot, message: `一覧に出すのは先頭の ${maxSkills} 件のスキルまでです` },
  ]);
});

test('Skills kept once in the Schema and linked into .agents/skills are listed as the same skills', async (t) => {
  if (process.platform === 'win32') return t.skip('directory links need privileges on Windows');
  const base = await mkdtemp(path.join(tmpdir(), 'irori linked skills '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Knowledge', 'personal');
  const write = async (relative: string, text: string) => {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  };

  // A repository that keeps its skills in `.claude/skills` and links the whole
  // `.agents/skills` folder there, as a workspace for several CLIs does.
  await write('.claude/skills/catchup/SKILL.md', body('catchup'));
  await write('.claude/skills/plan/SKILL.md', body('plan'));
  await mkdir(path.join(root, '.agents'));
  await symlink(path.join('..', '.claude', 'skills'), path.join(root, skillsRoot), 'dir');
  const whole = await readSkills(files, space.scopeId);
  assert.deepEqual(whole.problems, []);
  assert.deepEqual(
    whole.skills.map((skill) => [skill.name, skill.path]),
    [
      ['catchup', '.agents/skills/catchup/SKILL.md'],
      ['plan', '.agents/skills/plan/SKILL.md'],
    ],
    'named by the path the CLIs read, not where the copy is kept',
  );
  assert.equal(
    (await requireSkill(files, space.scopeId, 'plan')).instructions,
    '# Steps\n\n1. Read.',
  );

  // One package linked to a same-named one elsewhere in the Schema is the same.
  await rm(path.join(root, skillsRoot));
  await mkdir(path.join(root, skillsRoot));
  await symlink(
    path.join('..', '..', '.claude', 'skills', 'catchup'),
    path.join(root, skillsRoot, 'catchup'),
    'dir',
  );
  // An alias of another package, or of a same-named folder outside the Schema, is not.
  await symlink(
    path.join('..', '..', '.claude', 'skills', 'plan'),
    path.join(root, skillsRoot, 'renamed'),
    'dir',
  );
  await write('Knowledge_Base/borrowed/SKILL.md', body('borrowed'));
  await symlink(
    path.join(root, 'Knowledge_Base', 'borrowed'),
    path.join(root, skillsRoot, 'borrowed'),
    'dir',
  );
  const linked = await readSkills(files, space.scopeId);
  // `plan` is listed where it is kept, in Claude Code's own skill folder (ADR 090).
  assert.deepEqual(
    linked.skills.map((skill) => [skill.name, skill.path]),
    [
      ['catchup', '.agents/skills/catchup/SKILL.md'],
      ['plan', '.claude/skills/plan/SKILL.md'],
    ],
  );
  assert.deepEqual(
    linked.problems.map((problem) => problem.directory),
    ['.agents/skills/borrowed', '.agents/skills/renamed'],
  );
  assert(linked.problems.every((problem) => /alias/.test(problem.message)));
  await assert.rejects(() => requireSkill(files, space.scopeId, 'borrowed'), /alias/);
});

test('A retired skill is listed with its reason and refused for a run, and the reach view finds personal copies without giving out a machine path', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori retired skills '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const space = await files.register(root, 'Knowledge', 'personal');
  const write = async (relative: string, text: string) => {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  };
  await write(`${skillsRoot}/capture/SKILL.md`, body('capture'));
  await write(`${skillsRoot}/promote/SKILL.md`, body('promote'));
  await write(`${skillsRoot}/old/RETIRED.md`, retiredBody);
  // Retirement replaces SKILL.md; a package carrying both is neither offered nor retired.
  await write(`${skillsRoot}/both/SKILL.md`, body('both'));
  await write(`${skillsRoot}/both/RETIRED.md`, retiredBody);

  const listing = await readSkills(files, space.scopeId);
  assert.deepEqual(
    listing.skills.map((skill) => skill.name),
    ['capture', 'promote'],
  );
  assert.deepEqual(listing.retired, [
    {
      name: 'old',
      retired: '2026-09-21',
      reason: 'Folded into journal.',
      replacement: 'journal',
      path: '.agents/skills/old/RETIRED.md',
    },
  ]);
  assert.deepEqual(
    listing.problems.map((problem) => problem.directory),
    ['.agents/skills/both'],
  );
  assert.match(listing.problems[0].message, /SKILL\.md が残っています/);
  await assert.rejects(
    () => requireSkill(files, space.scopeId, 'old'),
    /old スキルは 2026-09-21 に退役しました: Folded into journal\.（代わりに journal）/,
    'a run naming a retired skill fails with the reason, not as unknown',
  );
  await assert.rejects(
    () => requireSkill(files, space.scopeId, 'both'),
    /SKILL\.md が残っています/,
  );

  // A disposable home stands in for the user's; the real one is never read here.
  const home = path.join(base, 'home');
  const personal = async (dir: string, name: string, text?: string) => {
    await mkdir(path.join(home, dir, name), { recursive: true });
    if (text !== undefined) await writeFile(path.join(home, dir, name, 'SKILL.md'), text);
  };
  await personal('.claude/skills', 'capture', body('capture'));
  await personal('.agents/skills', 'old', body('old'));
  await personal('.codex/skills', 'promote');
  await personal('.gemini/config/skills', 'promote', body('promote'));
  const reach = await readSkillReach(files, space.scopeId, home);
  assert.deepEqual(reach.entries, [
    { name: 'capture', found: ['~/.claude/skills'] },
    { name: 'old', retired: 'Folded into journal.', found: ['~/.agents/skills'] },
    { name: 'promote', found: ['~/.gemini/config/skills'] },
  ]);
  assert.equal(JSON.stringify(reach).includes(home), false, 'no machine path leaves the host');
});
