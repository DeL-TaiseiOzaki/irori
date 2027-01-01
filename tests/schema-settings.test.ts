import './fixtures/own-git-config';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  hookEvents,
  readHooks,
  readSkillText,
  settingKind,
  writeHooks,
  writeSkillText,
  yamlString,
} from '../src/domain/schema-settings';
import type { HookEvent } from '../src/agents/schema-hooks';
import { hostArguments } from '../src/domain/host-requests';
import { FileService, hash } from '../src/host/files';
import { SearchService, searchLimits } from '../src/host/search';
import { SchemaSettingsService } from '../src/host/schema-settings';
import { parseSkill } from '../src/host/skills';
import { createVaultHost } from '../src/remote/host';
import type { Space } from '../src/domain/types';

test('Only the paths behind the Schema settings are settings', () => {
  for (const [relative, kind] of [
    ['AGENTS.md', 'instructions'],
    ['Knowledge_Base/projects/AGENTS.md', 'instructions'],
    ['.claude/rules/tone.md', 'rule'],
    ['.claude/rules/日本語 の規則.md', 'rule'],
    // The places a folder already had for one CLI (ADR 090).
    ['CLAUDE.md', 'instructions'],
    ['.claude/CLAUDE.md', 'instructions'],
    ['GEMINI.md', 'instructions'],
    ['.agents/rules/tone.md', 'rule'],
    ['.claude/skills/review/SKILL.md', 'skill'],
    ['.codex/skills/deploy/scripts/run.sh', 'skill'],
    ['.claude/settings.json', 'settings'],
    ['.agents/skills/distill/SKILL.md', 'skill'],
    ['.agents/skills/distill/scripts/run.py', 'skill'],
    ['.agents/skills/distill/template.md', 'skill'],
  ] as const)
    assert.equal(settingKind(relative), kind, relative);
  for (const relative of [
    'README.md',
    'CLAUDE.local.md',
    'Knowledge_Base/CLAUDE.md',
    '.codex/hooks.json',
    '.agents/hooks.json',
    '.agents/rules/nested/tone.md',
    '.gemini/skills/review/SKILL.md',
    '.claude/skills/Review/SKILL.md',
    '.claude/commands/x.md',
    '.codex/rules/default.rules',
    '.claude/settings.local.json',
    '.claude/rules/nested/tone.md',
    '.claude/rules/tone.txt',
    '.claude/rules/.hidden.md',
    '.agents/skills/distill',
    '.agents/skills/Distill/SKILL.md',
    '.agents/skills/distill/RETIRED.md',
    '.agents/skills/distill/.env',
    '.agents/skills/distill/a/b/c/d/e.py',
    '.agents/skills/../skills/distill/SKILL.md',
    '.git/AGENTS.md',
    '.obsidian/AGENTS.md',
    'notes/../AGENTS.md',
    '/AGENTS.md',
    'notes\\AGENTS.md',
  ])
    assert.equal(settingKind(relative), undefined, relative);
});

test('A skill form writes name, description and instructions and keeps other metadata', () => {
  const before =
    '---\n# owned by the editors\nname: distill\ndescription: >-\n  Files yesterday\n  into the library.\nmetadata:\n  roles: editor\nlicense: MIT\n---\n\nOnly ever append.\n';
  assert.deepEqual(readSkillText(before), {
    name: 'distill',
    description: 'Files yesterday into the library.',
    body: 'Only ever append.',
    frontMatter: true,
  });
  const after = writeSkillText(before, {
    name: 'file-away',
    description: 'Files: yesterday, "quoted"',
    body: '\n# Steps\n\n1. Read.\n',
  });
  assert.equal(
    after,
    '---\n# owned by the editors\nname: file-away\ndescription: "Files: yesterday, \\"quoted\\""\nmetadata:\n  roles: editor\nlicense: MIT\n---\n\n# Steps\n\n1. Read.\n',
  );
  // The host's own YAML reader agrees with what the form wrote.
  const parsed = parseSkill('file-away', after);
  assert.equal(parsed.description, 'Files: yesterday, "quoted"');
  assert.deepEqual(parsed.roles, ['editor']);
  assert.equal(parsed.instructions, '# Steps\n\n1. Read.');

  const fresh = writeSkillText(undefined, {
    name: 'journal',
    description: '日付ごとに記録する',
    body: 'Append only.',
  });
  assert.equal(fresh, '---\nname: journal\ndescription: 日付ごとに記録する\n---\n\nAppend only.\n');
  assert.equal(parseSkill('journal', fresh).description, '日付ごとに記録する');
  assert.equal(readSkillText('Just prose.').frontMatter, false);
  for (const value of ['true', 'null', '42', ' padded', '- item', 'a: b', 'a #b', "it's"])
    assert.notEqual(yamlString(value), value, value);
  assert.equal(yamlString('Plain words, and more'), 'Plain words, and more');
});

test('Hooks are read from and written to .claude/settings.json without touching other keys', () => {
  const settings = JSON.stringify({
    permissions: { allow: ['Bash(npm test)'] },
    hooks: {
      PostToolUse: [
        {
          matcher: 'Edit|Write',
          hooks: [
            { type: 'command', command: 'npm run format', timeout: 30 },
            { type: 'command', command: 'npm run lint' },
          ],
        },
      ],
      Stop: [{ hooks: [{ type: 'prompt', prompt: 'Check the work' }] }],
    },
    model: 'opus',
  });
  const hooks = readHooks(settings);
  assert.deepEqual(hooks, [
    {
      event: 'PostToolUse',
      matcher: 'Edit|Write',
      type: 'command',
      command: 'npm run format',
      extra: { timeout: 30 },
    },
    {
      event: 'PostToolUse',
      matcher: 'Edit|Write',
      type: 'command',
      command: 'npm run lint',
      extra: {},
    },
    { event: 'Stop', type: 'prompt', command: '', extra: { prompt: 'Check the work' } },
  ]);
  // The form offers every event irori runs.
  const run: Record<HookEvent, true> = {
    PreToolUse: true,
    PostToolUse: true,
    PostToolUseFailure: true,
    PermissionRequest: true,
    UserPromptSubmit: true,
    Stop: true,
    SubagentStart: true,
    SubagentStop: true,
    SessionStart: true,
    SessionEnd: true,
    Notification: true,
    PreCompact: true,
    PostCompact: true,
  };
  assert.deepEqual([...hookEvents].sort(), Object.keys(run).sort());
  // Unchanged entries write back the same structure.
  assert.deepEqual(JSON.parse(writeHooks(settings, hooks)), JSON.parse(settings));
  const edited = writeHooks(settings, [
    hooks[0],
    { event: 'SessionStart', type: 'command', command: 'cat NOTES.md', extra: {} },
    hooks[2],
  ]);
  assert.ok(edited.endsWith('}\n'));
  assert.ok(edited.includes('\n  "permissions": {\n'), 'two-space JSON');
  const value = JSON.parse(edited);
  assert.deepEqual(Object.keys(value), ['permissions', 'hooks', 'model'], 'key order is kept');
  assert.deepEqual(value.hooks, {
    PostToolUse: [
      {
        matcher: 'Edit|Write',
        hooks: [{ type: 'command', command: 'npm run format', timeout: 30 }],
      },
    ],
    SessionStart: [{ hooks: [{ type: 'command', command: 'cat NOTES.md' }] }],
    Stop: [{ hooks: [{ type: 'prompt', prompt: 'Check the work' }] }],
  });
  assert.deepEqual(JSON.parse(writeHooks(settings, [])), {
    permissions: { allow: ['Bash(npm test)'] },
    model: 'opus',
  });
  assert.equal(
    writeHooks(undefined, [{ event: 'Stop', type: 'command', command: 'echo done', extra: {} }]),
    '{\n  "hooks": {\n    "Stop": [\n      {\n        "hooks": [\n          {\n            "type": "command",\n            "command": "echo done"\n          }\n        ]\n      }\n    ]\n  }\n}\n',
  );
  assert.deepEqual(readHooks(undefined), []);
  assert.deepEqual(readHooks('{"model":"opus"}'), []);
  for (const text of [
    '[]',
    '{"hooks": []}',
    '{"hooks": {"Stop": {}}}',
    '{"hooks": {"Stop": [{"hooks": "echo"}]}}',
    '{"hooks": {"Stop": [{"hooks": [{"command": "echo"}]}]}}',
    '{"hooks": {"Stop": [{"matcher": 1, "hooks": []}]}}',
  ])
    assert.throws(() => readHooks(text), /Claude Code の形|JSON オブジェクトではありません/, text);
});

test('The host lists, writes and removes Schema settings only inside the brain', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori schema settings '));
  try {
    const root = path.join(base, 'KB');
    const outside = path.join(base, 'outside');
    await mkdir(path.join(root, 'Knowledge_Base', 'projects', 'alpha'), { recursive: true });
    await mkdir(path.join(root, '.agents', 'skills', 'distill', 'scripts'), { recursive: true });
    await mkdir(path.join(root, '.claude', 'rules'), { recursive: true });
    await mkdir(outside);
    await writeFile(path.join(root, 'AGENTS.md'), '# Always\n');
    await writeFile(path.join(root, 'Knowledge_Base', 'projects', 'AGENTS.md'), '# Projects\n');
    await writeFile(path.join(root, '.obsidian-AGENTS.md'), 'x');
    await writeFile(path.join(root, '.claude', 'rules', 'tone.md'), 'Be brief.\n');
    await writeFile(path.join(root, '.claude', 'rules', 'notes.txt'), 'not a rule');
    await writeFile(
      path.join(root, '.agents', 'skills', 'distill', 'SKILL.md'),
      '---\nname: distill\ndescription: d\n---\n\nB\n',
    );
    await writeFile(
      path.join(root, '.agents', 'skills', 'distill', 'scripts', 'run.py'),
      'print(1)\n',
    );
    await writeFile(path.join(root, '.agents', 'skills', 'distill', '.env'), 'SECRET=1\n');
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const space = await files.register(root, 'KB', 'personal');
    const id = space.scopeId;
    const service = new SchemaSettingsService(files, new SearchService(files));

    const listing = await service.list(id);
    assert.deepEqual(listing.instructions, ['AGENTS.md', 'Knowledge_Base/projects/AGENTS.md']);
    assert.deepEqual(listing.rules, ['.claude/rules/tone.md']);
    assert.deepEqual(listing.attachments, { distill: ['scripts/run.py'] });
    assert.ok(listing.folders.includes('Knowledge_Base/projects/alpha'));
    assert.ok(!listing.folders.includes('Knowledge_Base/projects'), 'already has instructions');
    assert.equal(listing.incomplete, undefined);
    assert.equal(listing.claudeSettings, false);

    // A .py file is text the form edits, though the note editor does not open it.
    const script = await service.read(id, '.agents/skills/distill/scripts/run.py');
    assert.equal(script.text, 'print(1)\n');
    const replaced = await service.write(id, script.path, 'print(2)\n', script.hash);
    assert.equal(replaced?.text, 'print(2)\n');
    await assert.rejects(service.write(id, script.path, 'print(3)\n', script.hash), /CONFLICT/);
    // Nor is a file deleted that changed since it was read.
    await assert.rejects(service.write(id, script.path, null, script.hash), /CONFLICT/);
    assert.equal((await service.read(id, script.path)).text, 'print(2)\n');
    await assert.rejects(service.write(id, script.path, 'x', null), /既に|already exists/);

    // A new skill with an attached file creates its folders.
    const skill = await service.write(
      id,
      '.agents/skills/journal/SKILL.md',
      writeSkillText(undefined, { name: 'journal', description: 'Dated.', body: 'Append.' }),
      null,
    );
    assert.ok(skill);
    await service.write(id, '.agents/skills/journal/templates/day.md', '# Day\n', null);
    assert.equal(
      await readFile(path.join(root, '.agents/skills/journal/templates/day.md'), 'utf8'),
      '# Day\n',
    );
    // Renaming the package moves its files; the new name must be free.
    await assert.rejects(service.moveSkill(id, 'journal', 'distill'), /既に|already exists/);
    await service.moveSkill(id, 'journal', 'diary');
    assert.deepEqual((await readdir(path.join(root, '.agents/skills'))).sort(), [
      'diary',
      'distill',
    ]);
    // Deleting the last file of a subfolder removes the folder, not the package.
    const day = await service.read(id, '.agents/skills/diary/templates/day.md');
    assert.equal(await service.write(id, day.path, null, day.hash), null);
    assert.deepEqual((await readdir(path.join(root, '.agents/skills/diary'))).sort(), ['SKILL.md']);
    await service.moveSkill(id, 'diary', null, await service.skillFiles(id, 'diary'));
    assert.deepEqual(await readdir(path.join(root, '.agents/skills')), ['distill']);

    // Rules, settings and a folder's instructions.
    await service.write(id, '.claude/settings.json', '{}\n', null);
    await service.write(id, 'Knowledge_Base/projects/alpha/AGENTS.md', '# Alpha\n', null);
    const tone = await service.read(id, '.claude/rules/tone.md');
    await service.write(id, tone.path, null, tone.hash);
    assert.equal((await service.list(id)).claudeSettings, true);
    assert.deepEqual((await service.list(id)).instructions, [
      'AGENTS.md',
      'Knowledge_Base/projects/AGENTS.md',
      'Knowledge_Base/projects/alpha/AGENTS.md',
    ]);

    // Nothing else is reachable, and no alias leads out of the brain.
    for (const relative of [
      'README.md',
      '.git/config',
      '.claude/settings.local.json',
      // A sub-agent's definition is not a setting.
      '.claude/agents/vault-p.md',
      '.agents/skills/distill/.env',
      '.agents/skills/distill/RETIRED.md',
      '.irori/scope.json',
    ])
      await assert.rejects(
        service.write(id, relative, 'x', null),
        /変更できません|cannot be changed/,
        relative,
      );
    await symlink(outside, path.join(root, '.agents', 'skills', 'escape'));
    await assert.rejects(
      service.write(id, '.agents/skills/escape/SKILL.md', 'x', null),
      /変更できません|cannot be changed/,
    );
    await assert.rejects(service.moveSkill(id, 'escape', null), /変更できません|cannot be changed/);
    await symlink(path.join(outside, 'AGENTS.md'), path.join(root, 'Knowledge_Base', 'AGENTS.md'));
    await assert.rejects(
      service.write(id, 'Knowledge_Base/AGENTS.md', 'x', hash('')),
      /通常のファイル|ordinary file/,
    );
    assert.deepEqual(await readdir(outside), []);
    await assert.rejects(
      service.read(id, '.agents/skills/distill/.env'),
      /変更できません|cannot be changed/,
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('Skills linked within the Schema are edited where the copy is kept', async (t) => {
  if (process.platform === 'win32') return t.skip('directory links need privileges on Windows');
  const base = await mkdtemp(path.join(tmpdir(), 'irori linked schema settings '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'KB');
  const kept = path.join(root, '.claude', 'skills');
  await mkdir(path.join(kept, 'catchup'), { recursive: true });
  await mkdir(path.join(root, 'Knowledge_Base', 'skills'), { recursive: true });
  await mkdir(path.join(root, '.agents'));
  const skill = (name: string) => `---\nname: ${name}\ndescription: d\n---\n\nB\n`;
  await writeFile(path.join(kept, 'catchup', 'SKILL.md'), skill('catchup'));
  await symlink(path.join('..', '.claude', 'skills'), path.join(root, '.agents', 'skills'), 'dir');
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const id = (await files.register(root, 'KB', 'personal')).scopeId;
  const service = new SchemaSettingsService(files, new SearchService(files));

  // The whole `.agents/skills` folder is a link to `.claude/skills`.
  const doc = await service.read(id, '.agents/skills/catchup/SKILL.md');
  assert.equal(doc.text, skill('catchup'));
  await service.write(
    id,
    '.agents/skills/catchup/SKILL.md',
    skill('catchup') + 'More.\n',
    doc.hash,
  );
  await service.write(id, '.agents/skills/catchup/notes/steps.md', 'Steps.\n', null);
  await service.write(id, '.agents/skills/plan/SKILL.md', skill('plan'), null);
  assert.equal(
    await readFile(path.join(kept, 'catchup', 'SKILL.md'), 'utf8'),
    skill('catchup') + 'More.\n',
  );
  assert.equal(await readFile(path.join(kept, 'catchup', 'notes', 'steps.md'), 'utf8'), 'Steps.\n');
  assert.equal(await readFile(path.join(kept, 'plan', 'SKILL.md'), 'utf8'), skill('plan'));
  assert.deepEqual((await service.list(id)).attachments, {
    catchup: ['notes/steps.md'],
    plan: [],
  });
  await service.moveSkill(id, 'plan', 'review');
  assert.deepEqual((await readdir(kept)).sort(), ['catchup', 'review']);
  await service.moveSkill(id, 'review', null, await service.skillFiles(id, 'review'));
  assert.deepEqual(await readdir(kept), ['catchup']);

  // One package linked to a same-named one is edited, but renamed or removed where it is kept.
  await rm(path.join(root, '.agents', 'skills'));
  await mkdir(path.join(root, '.agents', 'skills'));
  await symlink(
    path.join('..', '..', '.claude', 'skills', 'catchup'),
    path.join(root, '.agents', 'skills', 'catchup'),
    'dir',
  );
  const linked = await service.read(id, '.agents/skills/catchup/SKILL.md');
  await service.write(id, '.agents/skills/catchup/SKILL.md', skill('catchup'), linked.hash);
  assert.equal(await readFile(path.join(kept, 'catchup', 'SKILL.md'), 'utf8'), skill('catchup'));
  await service.write(id, '.agents/skills/catchup/notes/steps.md', null, hash('Steps.\n'));
  assert.deepEqual(await readdir(path.join(kept, 'catchup')), ['SKILL.md']);
  await assert.rejects(service.moveSkill(id, 'catchup', 'other'), /リンク|is a link/);
  await assert.rejects(service.moveSkill(id, 'catchup', null), /リンク|is a link/);
  assert.deepEqual(await readdir(kept), ['catchup']);

  // A link to a folder of another name, or into the Knowledge layer, stays refused.
  await symlink(
    path.join('..', '..', '.claude', 'skills', 'catchup'),
    path.join(root, '.agents', 'skills', 'renamed'),
    'dir',
  );
  await mkdir(path.join(root, 'Knowledge_Base', 'skills', 'borrowed'));
  await symlink(
    path.join(root, 'Knowledge_Base', 'skills', 'borrowed'),
    path.join(root, '.agents', 'skills', 'borrowed'),
    'dir',
  );
  for (const name of ['renamed', 'borrowed']) {
    await assert.rejects(
      service.write(id, `.agents/skills/${name}/SKILL.md`, skill(name), null),
      /変更できません|cannot be changed/,
      name,
    );
    await assert.rejects(service.moveSkill(id, name, null), /変更できません|cannot be changed/);
  }
  assert.deepEqual(await readdir(path.join(root, 'Knowledge_Base', 'skills', 'borrowed')), []);
});

test('deleting a skill removes the links in its folder and leaves what they lead to', async (t) => {
  if (process.platform === 'win32') return t.skip('links need privileges on Windows');
  const base = await mkdtemp(path.join(tmpdir(), 'irori skill with links '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'KB');
  const notes = path.join(root, 'Knowledge_Base', 'notes');
  const outside = path.join(base, 'outside');
  const skills = path.join(root, '.agents', 'skills');
  const draft = path.join(skills, 'draft');
  for (const folder of [notes, outside, path.join(draft, 'references')])
    await mkdir(folder, { recursive: true });
  await writeFile(path.join(notes, 'plan.md'), '# Plan\n');
  await writeFile(path.join(outside, 'report.md'), '# Report\n');
  await writeFile(path.join(draft, 'SKILL.md'), '---\nname: draft\ndescription: d\n---\n\nB\n');
  await symlink(notes, path.join(draft, 'notes'), 'dir');
  await symlink(outside, path.join(draft, 'references', 'outside'), 'dir');
  await symlink(path.join(outside, 'report.md'), path.join(draft, 'report.md'));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const id = (await files.register(root, 'KB', 'personal')).scopeId;
  const service = new SchemaSettingsService(files, new SearchService(files));
  await service.moveSkill(id, 'draft', null, await service.skillFiles(id, 'draft'));
  assert.deepEqual(await readdir(skills), []);
  assert.equal(await readFile(path.join(notes, 'plan.md'), 'utf8'), '# Plan\n');
  assert.equal(await readFile(path.join(outside, 'report.md'), 'utf8'), '# Report\n');
});

test('deleting a skill that changed since its form read it is refused, and what was added stays', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori skill changed '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'KB');
  const skill = path.join(root, '.agents', 'skills', 'draft');
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  await mkdir(root);
  const id = (await files.register(root, 'KB', 'personal')).scopeId;
  const service = new SchemaSettingsService(files, new SearchService(files));
  const package_ = { 'SKILL.md': 'Do it.\n', 'scripts/run.py': 'print(1)\n' };
  const write = async (file: string, text: string) => {
    await mkdir(path.dirname(path.join(skill, file)), { recursive: true });
    await writeFile(path.join(skill, file), text);
  };
  // Someone else, an agent or a sync, changes the skill while its form is open.
  const changes: [string, string | null][] = [
    ['SKILL.md', 'Rewritten.\n'],
    ['scripts/run.py', 'print(2)\n'],
    ['reference.md', 'An hour of work.\n'],
    // Files the form does not list go with the folder too.
    ['scripts/.env', 'KEY=1\n'],
    ['a/b/c/d/deep.md', 'Deep.\n'],
    ['data.bin', '\0'.repeat(2 * 1024 * 1024 + 1)],
    ['scripts/run.py', null],
  ];
  for (const [file, text] of changes) {
    await rm(skill, { recursive: true, force: true });
    for (const [name, words] of Object.entries(package_)) await write(name, words);
    const read = await service.skillFiles(id, 'draft');
    if (text === null) await rm(path.join(skill, file));
    else await write(file, text);
    await assert.rejects(service.moveSkill(id, 'draft', null, read), /CONFLICT/, file);
    if (text !== null) assert.equal(await readFile(path.join(skill, file), 'utf8'), text);
    assert.ok(existsSync(path.join(skill, 'SKILL.md')), file);
  }
  // Nor does one go whose caller does not say what it read.
  await assert.rejects(service.moveSkill(id, 'draft', null), /CONFLICT/);
  await service.moveSkill(id, 'draft', null, await service.skillFiles(id, 'draft'));
  assert.equal(existsSync(skill), false);
});

test('a skill whose SKILL.md changed since its form read it keeps its folder and its name', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori skill renamed '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'KB');
  const skills = path.join(root, '.agents', 'skills');
  await mkdir(path.join(skills, 'draft'), { recursive: true });
  await writeFile(path.join(skills, 'draft', 'SKILL.md'), 'Do it.\n');
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const id = (await files.register(root, 'KB', 'personal')).scopeId;
  const service = new SchemaSettingsService(files, new SearchService(files));
  const expected = { 'SKILL.md': (await service.read(id, '.agents/skills/draft/SKILL.md')).hash };
  await writeFile(path.join(skills, 'draft', 'SKILL.md'), 'Rewritten.\n');
  await assert.rejects(service.moveSkill(id, 'draft', 'final', expected), /CONFLICT/);
  assert.deepEqual(await readdir(skills), ['draft']);
  // Any other file of the package moves with it, changed or added.
  await writeFile(path.join(skills, 'draft', 'SKILL.md'), 'Do it.\n');
  await writeFile(path.join(skills, 'draft', 'late.md'), 'Late.\n');
  await service.moveSkill(id, 'draft', 'final', expected);
  assert.deepEqual((await readdir(path.join(skills, 'final'))).sort(), ['SKILL.md', 'late.md']);
});

// That it waits for Git there too is in tests/vault-host-guards.test.ts.
test('a vault on an SSH host takes no change of its Schema while a folder is being connected there', async (t) => {
  if (process.platform === 'win32') return t.skip('vault hosts run on POSIX SSH hosts');
  const base = await mkdtemp(path.join(tmpdir(), 'irori schema on a host '));
  const host = await createVaultHost({
    dataDir: path.join(base, 'host'),
    emit: () => {},
    ask: async () => false,
  });
  t.after(async () => {
    await host.close();
    await rm(base, { recursive: true, force: true, maxRetries: 5 });
  });
  const root = path.join(base, 'KB');
  const skills = path.join(root, '.agents', 'skills');
  const papers = path.join(base, 'papers');
  await mkdir(path.join(skills, 'draft'), { recursive: true });
  await mkdir(papers);
  await writeFile(path.join(skills, 'draft', 'SKILL.md'), 'Do it.\n');
  await writeFile(path.join(root, 'AGENTS.md'), '# Always\n');
  const { scopeId } = (await host.call('registerVault', [root, 'KB', null, null])) as Space;
  const write = () =>
    host.call('writeSchemaFile', [scopeId, 'AGENTS.md', '# Never\n', hash('# Always\n')]);
  // Asked in the turn that starts the connection, so it is being set up for all of them.
  const connecting = host.call('addLocalFolder', [
    { scopeId, path: papers, contentsRoot: 'contents', name: 'papers' },
  ]);
  const changes = [
    write(),
    host.call('moveSkill', [scopeId, 'draft', 'final']),
    host.call('moveSkill', [scopeId, 'draft', null]),
  ];
  for (const change of await Promise.allSettled(changes))
    assert.match(
      change.status === 'rejected' ? String(change.reason) : 'done',
      /接続の準備が終わってから Schema を変更してください/,
    );
  await connecting;
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), '# Always\n');
  assert.deepEqual(await readdir(skills), ['draft']);
  // Connected, the folder holds them no more.
  await write();
  assert.equal(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), '# Never\n');
});

test('The Schema settings requests cross the boundary validated', () => {
  const id = '6f3b3f9e-1111-4a2b-9c3d-0123456789ab';
  const version = 'a'.repeat(64);
  assert.equal(hostArguments.writeSchemaFile.safeParse([id, 'AGENTS.md', 'x', null]).success, true);
  assert.equal(
    hostArguments.writeSchemaFile.safeParse([id, 'AGENTS.md', null, version]).success,
    true,
  );
  assert.equal(
    hostArguments.writeSchemaFile.safeParse([id, 'AGENTS.md', 'x', 'nope']).success,
    false,
  );
  for (const [expected, taken] of [
    [undefined, true],
    [{ 'scripts/run.py': version }, true],
    [{ 'scripts/run.py': 'nope' }, false],
  ] as const)
    assert.equal(
      hostArguments.moveSkill.safeParse([id, 'distill', null, expected]).success,
      taken,
      JSON.stringify(expected),
    );
  assert.equal(hostArguments.moveSkill.safeParse([id, 'distill', null]).success, true);
  assert.equal(hostArguments.moveSkill.safeParse([id, 'distill', '../x']).success, false);
  assert.equal(hostArguments.moveSkill.safeParse([id, '../x', 'distill']).success, false);
});

test('The instructions say which folders could not be read, and a limit only when one is reached (#976)', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori-schema-unread-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'KB');
  await mkdir(path.join(root, 'Knowledge_Base', 'readable'), { recursive: true });
  await mkdir(path.join(root, 'Knowledge_Base', 'unreadable'), { recursive: true });
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const id = (await files.register(root, 'KB', 'personal')).scopeId;
  const entries = files.entries.bind(files);
  files.entries = async (scopeId, directory) => {
    if (directory === 'Knowledge_Base/unreadable')
      throw Object.assign(Error('EACCES: permission denied'), { code: 'EACCES' });
    return entries(scopeId, directory);
  };
  const listing = await new SchemaSettingsService(files, new SearchService(files)).list(id);
  assert.equal(listing.incomplete, undefined);
  assert.deepEqual(listing.unchecked, ['Knowledge_Base/unreadable']);
  const limited = await new SchemaSettingsService(
    files,
    new SearchService(files, { ...searchLimits, entries: 1 }),
  ).list(id);
  assert.equal(limited.incomplete, true);
});
