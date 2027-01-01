import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { YourAiService } from '../src/host/you';
import { SearchService } from '../src/host/search';
import { SchemaSettingsService } from '../src/host/schema-settings';
import { AgentService } from '../src/agents/service';
import { sharedSchemaId } from '../src/domain/you';
import { sharedSchema, sharedSchemaPointer, vaultIntro, vaultIntroPointer } from '../prompts';
import type { AgentEvent, StartRun } from '../src/domain/types';

const fixtureOptions = {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
  timeout: 25000,
};

const skill = (name: string, description: string, body: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

async function setup(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori shared schema '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  await mkdir(home);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const you = new YourAiService(path.join(base, 'device'), home);
  const settings = new SchemaSettingsService(files, new SearchService(files), async (scopeId) =>
    scopeId === sharedSchemaId ? you.sharedFolder() : you.schemaFolder(),
  );
  return { base, home, files, you, settings };
}

test('the shared Schema is files in the irori agent’s folder, which agents are told from and no link leads out of', async (t) => {
  const { base, you, settings } = await setup(t);
  // It lives in the irori agent's folder, so that folder comes first.
  await assert.rejects(settings.list(sharedSchemaId), /Set up the irori agent|irori agent を用意/);
  assert.equal(await you.shared(), undefined);
  const { root } = await you.create();
  // Ready but empty: nothing for agents yet.
  assert.deepEqual((await settings.list(sharedSchemaId)).instructions, []);
  assert.equal(await you.shared(), undefined);
  await settings.write(
    sharedSchemaId,
    'AGENTS.md',
    '# Shared\n\nWrite dates as YYYY-MM-DD.\n',
    null,
  );
  await settings.write(
    sharedSchemaId,
    '.agents/skills/weekly/SKILL.md',
    skill('weekly', 'Writes the weekly review.', 'Collect the week.'),
    null,
  );
  // As files in its hidden folder, as `.obsidian` holds a vault's settings.
  const shared = path.join(root, '.irori', 'shared');
  assert.match(await readFile(path.join(shared, 'AGENTS.md'), 'utf8'), /YYYY-MM-DD/);
  assert.deepEqual(await readdir(path.join(shared, '.agents', 'skills')), ['weekly']);
  // The irori agent's own instructions are untouched, and its own listing stays its own.
  assert.doesNotMatch(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), /YYYY-MM-DD/);
  assert.deepEqual((await settings.list(sharedSchemaId)).instructions, ['AGENTS.md']);
  // The irori agent's settings: rules and hooks too (ADR 048).
  await settings.write(sharedSchemaId, '.claude/rules/tone.md', 'Be brief.\n', null);
  assert.equal(await you.sharedHooks(), undefined);
  const hooks = {
    PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'echo written' }] }],
  };
  await settings.write(sharedSchemaId, '.claude/settings.json', JSON.stringify({ hooks }), null);
  const listed = await settings.list(sharedSchemaId);
  assert.deepEqual(listed.rules, ['.claude/rules/tone.md']);
  assert.equal(listed.claudeSettings, true);
  assert.equal(
    await readFile(path.join(shared, '.claude', 'rules', 'tone.md'), 'utf8'),
    'Be brief.\n',
  );
  // Its hooks go to Claude Code as they are written.
  assert.deepEqual(await you.sharedHooks(), hooks);
  // What agents are told: the instructions, each rule and each skill with its file.
  const told = await you.shared();
  assert.equal(told?.root, path.join(await realpath(root), '.irori', 'shared'));
  assert.equal(told?.instructions, '# Shared\n\nWrite dates as YYYY-MM-DD.');
  assert.deepEqual(told?.rules, [
    { file: path.join(told!.root, '.claude', 'rules', 'tone.md'), text: 'Be brief.' },
  ]);
  assert.deepEqual(told?.skills, [
    {
      name: 'weekly',
      description: 'Writes the weekly review.',
      path: path.join(told!.root, '.agents', 'skills', 'weekly', 'SKILL.md'),
    },
  ]);
  // Hooks not in Claude Code's shape are refused rather than guessed.
  const current = await settings.read(sharedSchemaId, '.claude/settings.json');
  await settings.write(
    sharedSchemaId,
    '.claude/settings.json',
    '{"hooks":{"Stop":{}}}',
    current.hash,
  );
  await assert.rejects(you.sharedHooks(), /フックが Claude Code の形になっていません/);
  // No alias leads out of the shared folder.
  const outside = path.join(base, 'outside');
  await mkdir(outside);
  await rm(path.join(shared, '.agents'), { recursive: true });
  await symlink(outside, path.join(shared, '.agents'));
  await assert.rejects(
    settings.write(
      sharedSchemaId,
      '.agents/skills/x/SKILL.md',
      skill('x', 'Escapes.', 'No.'),
      null,
    ),
    /cannot be changed|変更できません|alias/,
  );
  assert.deepEqual(await readdir(outside), []);
});

test('the shared Schema goes whole within 32 KiB, and otherwise by the files to read', async (t) => {
  const { you, settings } = await setup(t);
  await you.create();
  const kib = 1024;
  await settings.write(sharedSchemaId, '.claude/rules/tone.md', 'Be brief.\n', null);
  const rules = async () =>
    (await you.shared())?.rules.map((rule) => [path.basename(rule.file), rule.text]);
  // Long instructions are pointed at rather than sent with each request.
  await settings.write(sharedSchemaId, 'AGENTS.md', 'x'.repeat(32 * kib + 1), null);
  const long = await you.shared();
  assert.equal(long?.instructions, undefined);
  assert.equal(long?.long, true);
  assert.match(sharedSchema(long!), /Read the shared instructions at .+AGENTS\.md first/);
  assert.deepEqual(await rules(), [['tone.md', 'Be brief.']]);
  // Rules that do not fit beside the instructions are pointed at too.
  const agents = await settings.read(sharedSchemaId, 'AGENTS.md');
  await settings.write(sharedSchemaId, 'AGENTS.md', 'x'.repeat(32 * kib), agents.hash);
  const crowded = await you.shared();
  assert.equal(crowded?.instructions?.length, 32 * kib);
  assert.deepEqual(await rules(), [['tone.md', undefined]]);
  await settings.write(sharedSchemaId, '.claude/rules/long.md', 'y'.repeat(20 * kib), null);
  assert.match(
    sharedSchema((await you.shared())!),
    /Read the shared rules first[^\n]*\n- .+long\.md\n- .+tone\.md/,
  );
});

test('the words of the shared Schema say it is for every agent and that the folder’s own Schema wins', () => {
  const shared = {
    root: '/me/.irori/shared',
    file: '/me/.irori/shared/AGENTS.md',
    instructions: 'Write dates as YYYY-MM-DD.',
    rules: [{ file: '/me/.irori/shared/.claude/rules/tone.md', text: 'Be brief.' }],
    skills: [{ name: 'weekly', description: 'Weekly review.', path: '/me/s/weekly/SKILL.md' }],
  };
  const text = sharedSchema(shared);
  assert.match(text, /every agent in irori follows/);
  assert.match(text, /that folder's Schema wins/);
  assert.match(text, /<shared-instructions>\nWrite dates as YYYY-MM-DD\.\n<\/shared-instructions>/);
  assert.match(text, /- weekly: Weekly review\. \(\/me\/s\/weekly\/SKILL\.md\)/);
  assert.match(
    text,
    /Shared rules\.[^\n]*\n<shared-rule file="\/me\/\.irori\/shared\/\.claude\/rules\/tone\.md">\nBe brief\.\n<\/shared-rule>/,
  );
  // A vault agent hears the shared Schema itself, so nothing is to be passed on (ADR 050).
  assert.doesNotMatch(text, /sub-agent/);
  assert.doesNotMatch(sharedSchema({ ...shared, rules: [] }), /rule/);
  assert.match(
    sharedSchemaPointer(shared),
    /still applies, unchanged\. Its folder is \/me\/\.irori\/shared\./,
  );
});

test(
  'every request carries the shared Schema: whole for a new session, a change or a CLI that cannot say it compacted, one line otherwise; a chosen skill is the vault’s own or else the shared one (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { base, files, you, settings } = await setup(t);
    const bin = path.join(base, 'bin');
    await mkdir(bin);
    const old = process.env.PATH;
    process.env.PATH = bin + path.delimiter + old;
    t.after(() => {
      process.env.PATH = old;
    });
    for (const id of ['codex', 'agy'])
      await writeFile(
        path.join(bin, id),
        `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run(${JSON.stringify(id)}));\n`,
        { mode: 0o700 },
      );
    const kb = path.join(base, 'KB');
    await mkdir(kb);
    await writeFile(path.join(kb, 'note.md'), '# Fixture\n');
    const space = await files.register(kb, 'Fixture', 'personal');
    const prompts = async (kind = 'codex') =>
      (await readFile(path.join(kb, 'fixture-requests.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
        .filter((call) => call.kind === kind && call.type === 'prompt')
        .map((call) => call.message as string);
    const execute = async (prompt: string, extra: Partial<StartRun> = {}) => {
      const events: AgentEvent[] = [];
      let end!: () => void;
      const done = new Promise<void>((resolve) => {
        end = resolve;
      });
      const service = new AgentService(
        files,
        (event) => {
          events.push(event);
          if (event.type === 'done') end();
        },
        undefined,
        undefined,
        you,
      );
      t.after(() => service.cancel());
      service.start({ scopeId: space.scopeId, agent: 'codex', prompt, ...extra });
      await done;
      return events;
    };
    // Without the irori agent there is no shared Schema: the request is the
    // vault's introduction and the person's words.
    assert.equal((await execute('first words')).at(-1)?.outcome, 'completed');
    const introduction = vaultIntro({ ...space, instructions: false }, false);
    assert.equal((await prompts()).at(-1), `${introduction}\n\nfirst words`);
    await you.create();
    await settings.write(sharedSchemaId, 'AGENTS.md', 'Write dates as YYYY-MM-DD.\n', null);
    await settings.write(sharedSchemaId, '.claude/rules/tone.md', 'Be brief.\n', null);
    await settings.write(
      sharedSchemaId,
      '.agents/skills/weekly/SKILL.md',
      skill('weekly', 'Writes the weekly review.', 'Collect the week.'),
      null,
    );
    // The session started before the shared Schema existed: it hears it whole.
    await execute('second words');
    const second = (await prompts()).at(-1)!;
    assert.match(second, /^irori: the shared Schema/);
    assert.match(second, /Write dates as YYYY-MM-DD\./);
    // Every CLI hears the shared rules, not only Claude Code.
    assert.match(second, /<shared-rule file="[^"]+tone\.md">\nBe brief\.\n<\/shared-rule>/);
    assert.match(second, /- weekly: Writes the weekly review\./);
    // The session heard the unchanged introduction, so it gets one line for it.
    assert.ok(second.endsWith(`\n\n${vaultIntroPointer('Fixture', false)}\n\nsecond words`));
    // The same session, the same shared Schema: one line.
    await execute('third words');
    const third = (await prompts()).at(-1)!;
    assert.equal(
      third,
      `${sharedSchemaPointer((await you.shared())!)}\n\n${vaultIntroPointer('Fixture', false)}\n\nthird words`,
    );
    // A change is heard whole again: the shared Schema's, and the vault's own
    // (here, its AGENTS.md appearing) in its introduction.
    await writeFile(path.join(kb, 'AGENTS.md'), '# Fixture\n');
    const agents = await settings.read(sharedSchemaId, 'AGENTS.md');
    await settings.write(sharedSchemaId, 'AGENTS.md', 'Write times in UTC.\n', agents.hash);
    await execute('fourth words');
    const fourth = (await prompts()).at(-1)!;
    assert.match(fourth, /<shared-instructions>\nWrite times in UTC\.\n/);
    assert.match(fourth, /AGENTS\.md is this vault's instructions/);
    // A skill the vault lacks is found in the shared Schema, and says so.
    const events = await execute('fifth words', { skill: 'weekly' });
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const fifth = (await prompts()).at(-1)!;
    assert.match(fifth, /chose the "weekly" skill from the shared Schema/);
    assert.match(fifth, /--- begin skill ---\nCollect the week\.\n--- end skill ---/);
    // The vault's own skill of the same name wins.
    await mkdir(path.join(kb, '.agents', 'skills', 'weekly'), { recursive: true });
    await writeFile(
      path.join(kb, '.agents', 'skills', 'weekly', 'SKILL.md'),
      skill('weekly', 'The vault’s own.', 'Use the vault’s template.'),
    );
    await execute('sixth words', { skill: 'weekly' });
    assert.match((await prompts()).at(-1)!, /from this KB's schema layer[\s\S]*vault’s template/);
    // A skill neither has is refused before any CLI starts.
    const missing = await execute('seventh words', { skill: 'absent' });
    assert.equal(missing.at(-1)?.outcome, 'failed');
    assert.equal((await prompts()).length, 6);
    // The Antigravity CLI compacts a session without a word, so what irori says
    // goes whole on every request there (ADR 058).
    const antigravity = async (prompt: string) => {
      let end!: () => void;
      const done = new Promise<void>((resolve) => {
        end = resolve;
      });
      const service = new AgentService(
        files,
        (event) => {
          if (event.type === 'done') end();
        },
        undefined,
        undefined,
        you,
      );
      t.after(() => service.cancel());
      service.start({ scopeId: space.scopeId, agent: 'antigravity', prompt });
      await done;
    };
    await antigravity('antigravity one');
    await antigravity('antigravity two');
    const [one, two] = await prompts('agy');
    for (const request of [one, two]) {
      assert.match(request, /^irori: the shared Schema, which every agent/);
      assert.match(request, /irori: you are the agent of the "Fixture" vault/);
    }
    assert.match(two, /antigravity two$/);
  },
);
