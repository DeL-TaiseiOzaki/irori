import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CloudService } from '../src/cloud/service';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { YourAiService } from '../src/host/you';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

// The Schema section as settings: every change is made through the forms and
// checked on disk, in a disposable KB; then every Schema from the settings
// (ADR 027), with the shared one in the irori agent's folder. No model or cloud
// call is made.
declare global {
  /** In the main process: lets each file held on its way to the trash go there. */
  var heldTrash: (() => void)[];
}
const base = await mkdtemp(path.join(tmpdir(), 'irori schema settings '));
const home = path.join(base, 'home');
await mkdir(home);
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const root = path.join(base, 'KB');
await mkdir(path.join(root, 'Knowledge_Base', 'projects'), { recursive: true });
await mkdir(path.join(root, '.agents', 'skills', 'distill'), { recursive: true });
await mkdir(path.join(root, '.claude'), { recursive: true });
await writeFile(path.join(root, 'AGENTS.md'), '# Always\n\nWrite in plain words.\n');
await writeFile(path.join(root, 'Knowledge_Base', 'projects', 'plan.md'), '# Plan\n');
await writeFile(
  path.join(root, '.agents', 'skills', 'distill', 'SKILL.md'),
  '---\nname: distill\ndescription: Files yesterday.\nmetadata:\n  roles: editor\n---\n\nOnly ever append.\n',
);
await writeFile(
  path.join(root, '.claude', 'settings.json'),
  JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }),
);
// A Schema one CLI already keeps in places of its own (ADR 090).
await mkdir(path.join(root, '.claude', 'skills', 'review'), { recursive: true });
await mkdir(path.join(root, '.codex'), { recursive: true });
await writeFile(
  path.join(root, '.claude', 'skills', 'review', 'SKILL.md'),
  '---\ndescription: Reviews a change.\nallowed-tools: Read, Grep\n---\n\nRead the diff first.\n',
);
await writeFile(path.join(root, 'CLAUDE.md'), 'Answer in Japanese.\n');
await writeFile(path.join(root, '.codex', 'hooks.json'), '{"hooks":{}}\n');
// A new note and a file of a connected folder, each deleted below while a change of the Schema
// waits.
const papers = path.join(base, 'papers');
await mkdir(papers);
await writeFile(path.join(papers, 'old.csv'), 'a,b\n');
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd: root,
    stdio: 'pipe',
  });
git('init', '-q', '-b', 'main');
git('add', '.');
git('commit', '-q', '-m', 'Start');
await writeFile(path.join(root, 'Knowledge_Base', 'new.md'), '# New\n');
const { scopeId } = await files.register(root, 'Schema KB', 'personal');
await new CloudService(files).addLocal({
  scopeId,
  contentsRoot: 'contents',
  name: 'papers',
  path: papers,
  access: 'read-write',
});
const read = (relative: string) => readFile(path.join(root, relative), 'utf8');
// The shared Schema already has a skill; its instructions are written in the sheet below.
const { root: you } = await new YourAiService(files.dataDir, home).create();
const shared = path.join(you, '.irori', 'shared');
await mkdir(path.join(shared, '.agents', 'skills', 'weekly'), { recursive: true });
await writeFile(
  path.join(shared, '.agents', 'skills', 'weekly', 'SKILL.md'),
  '---\nname: weekly\ndescription: Writes the weekly review.\n---\n\nCollect the week.\n',
);

await chooseJapanese(files.dataDir);
const env = { ...process.env, HOME: home, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      ...holdingRequests,
      '.',
    ],
    env,
  });
let app = await launch();
const requests = windowRequests(() => app);
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  let page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /Schema KB/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  const schema = page.locator('.brain-panel').getByRole('region', { name: 'Schema', exact: true });
  const group = (name: string) =>
    schema.getByRole('group', { name: `Schema の${name}`, exact: true });
  const stage = page.getByRole('region', { name: 'Schema の設定' });
  await expect(group('指示')).toContainText('AGENTS.md');
  await expect(group('スキル')).toContainText('distill');
  await expect(group('ルール')).toContainText('None');
  // Hooks one CLI keeps for itself are named with the CLI that runs them.
  await expect(group('フック')).toContainText('.codex/hooks.json');
  await expect(group('フック')).toContainText('Codex のみ');

  // The instructions the agent always reads.
  await group('指示').getByRole('button', { name: 'AGENTS.md', exact: true }).click();
  const instructions = stage.getByRole('textbox', { name: '指示', exact: true });
  await expect(instructions).toHaveValue('# Always\n\nWrite in plain words.\n');
  await instructions.fill('# Always\n\nWrite in plain words.\nCite the source.\n');
  await stage.getByRole('button', { name: '保存', exact: true }).click();
  await expect(stage.getByRole('status')).toContainText('保存しました');
  expect(await read('AGENTS.md')).toBe('# Always\n\nWrite in plain words.\nCite the source.\n');

  // A new skill: name, description and instructions, then an attached file.
  await schema.getByRole('button', { name: 'スキルを追加', exact: true }).click();
  await stage.getByRole('textbox', { name: '名前', exact: true }).fill('weekly-review');
  await stage
    .getByRole('textbox', { name: '説明', exact: true })
    .fill('Reviews the week: what moved, what did not.');
  await stage
    .getByRole('textbox', { name: '手順', exact: true })
    .fill('Run scripts/collect.py first.');
  await stage.getByRole('button', { name: '作成', exact: true }).click();
  await expect(group('スキル').getByRole('button', { name: 'weekly-review' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // A row can show the new file before its text is written.
  await expect
    .poll(() => read('.agents/skills/weekly-review/SKILL.md'))
    .toContain('description: "Reviews the week: what moved, what did not."\n');
  await stage.getByRole('button', { name: 'ファイルを追加', exact: true }).click();
  await stage.getByRole('textbox', { name: 'ファイル名', exact: true }).fill('scripts/collect.py');
  await stage.getByRole('textbox', { name: '内容', exact: true }).fill('print("week")\n');
  await stage.getByRole('button', { name: '追加', exact: true }).click();
  await expect(stage.getByRole('button', { name: 'scripts/collect.py' })).toBeVisible();
  await expect
    .poll(() => read('.agents/skills/weekly-review/scripts/collect.py'))
    .toBe('print("week")\n');
  // A text file from disk is imported the same way.
  await stage.getByRole('button', { name: 'ファイルを追加', exact: true }).click();
  await stage.locator('input[type="file"]').setInputFiles({
    name: 'checklist.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('- [ ] Inbox\n'),
  });
  await expect(stage.getByRole('textbox', { name: 'ファイル名', exact: true })).toHaveValue(
    'checklist.md',
  );
  await stage.getByRole('button', { name: '追加', exact: true }).click();
  await expect(stage.getByRole('button', { name: 'checklist.md' })).toBeVisible();
  await expect.poll(() => read('.agents/skills/weekly-review/checklist.md')).toBe('- [ ] Inbox\n');
  await page.screenshot({ path: 'test-results/irori-schema-settings.png' });

  // Editing a skill keeps the metadata the form does not show; renaming moves its folder.
  await group('スキル').getByRole('button', { name: 'distill', exact: true }).click();
  await expect(stage.getByRole('textbox', { name: '説明', exact: true })).toHaveValue(
    'Files yesterday.',
  );
  // Renamed over a change from elsewhere, or with a write that fails, the skill keeps its folder
  // and its form what is typed.
  const distill = '.agents/skills/distill/SKILL.md';
  const distilled = await read(distill);
  const skill = stage.getByRole('textbox', { name: '名前', exact: true });
  const steps = stage.getByRole('textbox', { name: '手順', exact: true });
  await skill.fill('file-away');
  await steps.fill('An hour of typing.');
  for (const [held, refusal] of [
    [distilled.replace('Only ever append.', 'Changed outside.'), 'CONFLICT'],
    [distilled, 'Fixture disk is full'],
  ]) {
    await writeFile(path.join(root, distill), held);
    if (held === distilled) await requests.refuseNext('writeSchemaFile', refusal);
    await stage.getByRole('button', { name: '保存', exact: true }).click();
    await expect(stage.getByRole('alert')).toContainText(refusal);
    expect((await readdir(path.join(root, '.agents', 'skills'))).sort()).toEqual([
      'distill',
      'weekly-review',
    ]);
    expect(await read(distill)).toBe(held);
    await group('スキル')
      .getByRole('button', { name: /^distill/ })
      .click();
    await expect(steps).toHaveValue('An hour of typing.');
  }
  await stage.getByRole('button', { name: '元に戻す', exact: true }).click();
  await expect(steps).toHaveValue('Only ever append.');
  await skill.fill('file-away');
  await stage
    .getByRole('textbox', { name: '説明', exact: true })
    .fill('Files yesterday into the library.');
  await stage.getByRole('button', { name: '保存', exact: true }).click();
  await expect(group('スキル').getByRole('button', { name: 'file-away' })).toBeVisible();
  expect((await readdir(path.join(root, '.agents', 'skills'))).sort()).toEqual([
    'file-away',
    'weekly-review',
  ]);
  // The watcher can list the renamed folder before its metadata write finishes.
  await expect
    .poll(() => read('.agents/skills/file-away/SKILL.md'))
    .toBe(
      '---\nname: file-away\ndescription: Files yesterday into the library.\nmetadata:\n  roles: editor\n---\n\nOnly ever append.\n',
    );

  // A skill's taken name is told under the name, and no longer than the name is taken.
  await schema.getByRole('button', { name: 'スキルを追加', exact: true }).click();
  await stage.getByRole('button', { name: '作成', exact: true }).click();
  await expect(skill).toBeFocused();
  await expect(skill).toHaveAccessibleDescription('半角小文字・数字・ハイフンで入力してください。');
  await skill.fill('file-away');
  await stage.getByRole('textbox', { name: '説明', exact: true }).fill('Another one.');
  await stage.getByRole('textbox', { name: '手順', exact: true }).fill('Do it again.');
  await stage.getByRole('button', { name: '作成', exact: true }).click();
  await expect(skill).toHaveAccessibleDescription('file-away という名前のスキルが既にあります。');
  await skill.fill('file-again');
  await expect(skill).not.toHaveAttribute('aria-invalid', 'true');
  await expect(stage.getByRole('alert')).toHaveCount(0);

  // A skill deleted with a file added from elsewhere since its form read it: refused, and the
  // file stays. What the form itself attached is no such change.
  await schema.getByRole('button', { name: 'スキルを追加', exact: true }).click();
  await skill.fill('spare');
  await stage.getByRole('textbox', { name: '説明', exact: true }).fill('To delete.');
  await stage.getByRole('textbox', { name: '手順', exact: true }).fill('Nothing.');
  await stage.getByRole('button', { name: '作成', exact: true }).click();
  await stage.getByRole('button', { name: 'ファイルを追加', exact: true }).click();
  await stage.getByRole('textbox', { name: 'ファイル名', exact: true }).fill('mine.md');
  await stage.getByRole('textbox', { name: '内容', exact: true }).fill('Attached here.\n');
  await stage.getByRole('button', { name: '追加', exact: true }).click();
  await expect(stage.getByRole('status')).toContainText('mine.md を追加しました。');
  const spare = path.join(root, '.agents', 'skills', 'spare');
  const late = path.join(spare, 'late.md');
  await writeFile(late, 'An hour of work.\n');
  await expect(stage.getByRole('button', { name: 'late.md' })).toBeVisible();
  const deletingSkill = page.getByRole('dialog', { name: 'スキルを削除' });
  const deleteSpare = async () => {
    await stage.getByRole('button', { name: '削除', exact: true }).first().click();
    await deletingSkill.getByRole('button', { name: '削除する', exact: true }).click();
  };
  await deleteSpare();
  await expect(deletingSkill.getByRole('alert')).toContainText('CONFLICT');
  expect((await readdir(spare)).sort()).toEqual(['SKILL.md', 'late.md', 'mine.md']);
  await deletingSkill.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await rm(late);
  await deleteSpare();
  await expect(deletingSkill).toHaveCount(0);
  await expect(group('スキル').getByRole('button', { name: 'spare' })).toHaveCount(0);
  expect(existsSync(spare)).toBe(false);

  // A rule, created and then deleted after confirmation.
  await schema.getByRole('button', { name: 'ルールを追加', exact: true }).click();
  const ruleName = stage.getByRole('textbox', { name: 'ファイル名', exact: true });
  // A name that cannot be used is told under it once the person leaves it, not while typing.
  await ruleName.fill('../tone');
  await expect(ruleName).not.toHaveAttribute('aria-invalid', 'true');
  await ruleName.blur();
  await expect(ruleName).toHaveAccessibleDescription(/先頭と末尾の「\.」と.* は使えません。/);
  await ruleName.fill('tone');
  await expect(ruleName).not.toHaveAttribute('aria-invalid', 'true');
  await stage.getByRole('textbox', { name: 'ルール', exact: true }).fill('Be brief.\n');
  await stage.getByRole('button', { name: '作成', exact: true }).click();
  await expect(group('ルール').getByRole('button', { name: 'tone.md' })).toBeVisible();
  await expect.poll(() => read('.claude/rules/tone.md')).toBe('Be brief.\n');
  // Renamed over a change from elsewhere, neither that change nor what is typed is lost.
  const deleteRule = stage.getByRole('button', { name: '削除', exact: true });
  await expect(deleteRule).toBeVisible();
  await writeFile(path.join(root, '.claude', 'rules', 'tone.md'), 'Changed outside.\n');
  const ruleText = stage.getByRole('textbox', { name: 'ルール', exact: true });
  await ruleName.fill('voice');
  await ruleText.fill('Typed here.\n');
  await stage.getByRole('button', { name: '保存', exact: true }).click();
  await expect(stage.getByRole('alert')).toContainText('CONFLICT');
  expect(await read('.claude/rules/tone.md')).toBe('Changed outside.\n');
  await expect(ruleName).toHaveValue('voice');
  await expect(ruleText).toHaveValue('Typed here.\n');
  // The new name may have been written before the refusal; the steps below know one rule.
  await rm(path.join(root, '.claude', 'rules', 'voice.md'), { force: true });
  await stage.getByRole('button', { name: '元に戻す', exact: true }).click();
  await expect(ruleText).toHaveValue('Changed outside.\n');
  await deleteRule.click();
  const confirm = page.getByRole('dialog', { name: 'ルールを削除' });
  // Escape answers the question alone, and nothing while Japanese is being composed.
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(stage).toBeVisible();
  await stage.getByRole('textbox', { name: 'ルール', exact: true }).evaluate((field) => {
    field.focus();
    field.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
        isComposing: true,
      }),
    );
  });
  await expect(stage).toBeVisible();
  await stage.getByRole('button', { name: '削除', exact: true }).click();
  await confirm.getByRole('button', { name: '削除する', exact: true }).click();
  await expect(group('ルール')).toContainText('None');
  expect(await readdir(path.join(root, '.claude', 'rules'))).toEqual([]);

  // A hook goes into .claude/settings.json beside the keys already there.
  await schema.getByRole('button', { name: 'フックを追加', exact: true }).click();
  await stage
    .getByRole('combobox', { name: 'タイミング', exact: true })
    .selectOption('PostToolUse');
  await stage.getByRole('textbox', { name: '対象（matcher）', exact: true }).fill('Edit|Write');
  await stage.getByRole('textbox', { name: 'コマンド', exact: true }).fill('npm run format');
  await stage.getByRole('button', { name: '作成', exact: true }).click();
  await expect(group('フック')).toContainText('PostToolUse · Edit|Write');
  await expect
    .poll(async () => JSON.parse(await read('.claude/settings.json')))
    .toMatchObject({
      permissions: { allow: ['Bash(npm test)'] },
      hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ command: 'npm run format' }] }] },
    });
  // A hook is not added over hooks irori cannot read, nor over ones changed since the list was
  // drawn, whose next reading waits here; once the list shows those, it goes beside them.
  await requests.hold('schemaSettings');
  await schema.getByRole('button', { name: 'フックを追加', exact: true }).click();
  const hookCommand = stage.getByRole('textbox', { name: 'コマンド', exact: true });
  await hookCommand.fill('npm run mine');
  const theirs = JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'npm run theirs' }] }] },
  });
  for (const [changed, refusal] of [
    ['{"hooks":{"Stop":{"command":"npm run guard"}}}', 'フックが Claude Code の形になっていません'],
    [theirs, 'CONFLICT'],
  ]) {
    await writeFile(path.join(root, '.claude', 'settings.json'), changed);
    await stage.getByRole('button', { name: '作成', exact: true }).click();
    await expect(stage.getByRole('alert')).toContainText(refusal);
    expect(await read('.claude/settings.json')).toBe(changed);
    await expect(hookCommand).toHaveValue('npm run mine');
  }
  await requests.release();
  await expect(group('フック').getByRole('button', { name: /^Stop/ })).toBeVisible();
  await stage.getByRole('button', { name: '作成', exact: true }).click();
  await expect
    .poll(async () => JSON.stringify(JSON.parse(await read('.claude/settings.json')).hooks))
    .toMatch(/npm run theirs.*npm run mine|npm run mine.*npm run theirs/);

  // A folder's own instructions.
  await schema.getByRole('button', { name: '指示を追加', exact: true }).click();
  await stage
    .getByRole('combobox', { name: '場所', exact: true })
    .selectOption('Knowledge_Base/projects');
  await stage
    .getByRole('textbox', { name: '指示', exact: true })
    .fill('Keep one plan per project.\n');
  await stage.getByRole('button', { name: '作成', exact: true }).click();
  await expect(group('指示')).toContainText('Knowledge_Base/projects');
  await expect
    .poll(() => read('Knowledge_Base/projects/AGENTS.md'))
    .toBe('Keep one plan per project.\n');

  // A skill kept in Claude Code's own folder is listed and edited there.
  const kept = group('スキル').getByRole('button', { name: /^review/ });
  await expect(kept).toContainText('.claude');
  await kept.click();
  await expect(stage.getByRole('textbox', { name: '名前', exact: true })).toHaveValue('review');
  await expect(stage.getByRole('textbox', { name: '説明', exact: true })).toHaveValue(
    'Reviews a change.',
  );
  await stage
    .getByRole('textbox', { name: '説明', exact: true })
    .fill('Reviews a change before it merges.');
  await stage.getByRole('button', { name: '保存', exact: true }).click();
  await expect(stage.getByRole('status')).toContainText('保存しました');
  expect(await read('.claude/skills/review/SKILL.md')).toBe(
    '---\nname: review\ndescription: Reviews a change before it merges.\nallowed-tools: Read, Grep\n---\n\nRead the diff first.\n',
  );
  expect((await readdir(path.join(root, '.agents', 'skills'))).sort()).toEqual([
    'file-away',
    'weekly-review',
  ]);

  // What is typed and not saved stands when another item is opened, and is marked; so do
  // the fields of a new one.
  const agents = group('指示').getByRole('button', { name: /^AGENTS\.md/ });
  await agents.click();
  const typed = '# Always\n\nHalf written';
  await instructions.fill(typed);
  await expect(agents.locator('.draft-dot')).toBeVisible();
  await schema.getByRole('button', { name: 'ルールを追加', exact: true }).click();
  await ruleName.fill('later');
  await expect(
    schema.locator('.schema-group-heading', { hasText: 'ルール' }).locator('.draft-dot'),
  ).toBeVisible();
  await agents.click();
  await expect(instructions).toHaveValue(typed);
  await schema.getByRole('button', { name: 'ルールを追加' }).click();
  await expect(ruleName).toHaveValue('later');
  expect(await read('AGENTS.md')).toBe('# Always\n\nWrite in plain words.\nCite the source.\n');

  // It is there after irori starts again.
  await quit(app);
  app = await launch();
  page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').first().click();
  const again = page.locator('.brain-panel').getByRole('region', { name: 'Schema', exact: true });
  const instructed = again.getByRole('group', { name: 'Schema の指示', exact: true });
  const file = instructed.getByRole('button', { name: /^AGENTS\.md/ });
  await expect(file.locator('.draft-dot')).toBeVisible();
  await file.click();
  const editor = page.getByRole('region', { name: 'Schema の設定' });
  const text = editor.getByRole('textbox', { name: '指示', exact: true });
  await expect(text).toHaveValue(typed);

  // The file changed meanwhile: what was typed is not written over it, and is given up only
  // when asked.
  await writeFile(path.join(root, 'AGENTS.md'), '# Changed outside\n');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor.getByRole('alert')).toContainText('CONFLICT');
  expect(await read('AGENTS.md')).toBe('# Changed outside\n');
  await editor.getByRole('button', { name: '元に戻す', exact: true }).click();
  await expect(text).toHaveValue('# Changed outside\n');
  await expect(instructed.locator('.draft-dot')).toHaveCount(0);

  // The settings' shared part opens every Schema on the shared one.
  await page.getByRole('button', { name: /^設定（/ }).click();
  await page
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: '共通', exact: true })
    .click();
  const opener = page.getByRole('button', { name: '共通 Schema を開く', exact: true });
  await opener.click();
  const sheet = page.getByRole('dialog', { name: 'Schema の設定' });
  const owners = sheet.getByRole('navigation', { name: 'Schema の設定' });
  await expect(owners.getByRole('button', { name: '共通', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(owners.getByRole('button', { name: 'irori agent', exact: true })).toBeVisible();
  await expect(owners.getByRole('button', { name: 'Schema KB', exact: true })).toBeVisible();
  const kind = (name: string) =>
    sheet.getByRole('group', { name: `Schema の${name}`, exact: true });
  const form = sheet.getByRole('region', { name: 'Schema の設定' });
  // The irori agent's settings, rules and hooks included (ADR 048).
  await expect(kind('指示')).toContainText('None');
  await expect(kind('スキル')).toContainText('weekly');
  await expect(kind('ルール')).toContainText('None');
  await expect(kind('フック')).toContainText('None');

  // Written through the form; irori keeps it as a file in the irori agent's folder.
  await sheet.getByRole('button', { name: '指示を追加', exact: true }).click();
  const place = form.getByRole('combobox', { name: '場所', exact: true });
  await expect(place).toHaveValue('');
  await expect(place.locator('option')).toHaveText(['すべてのエージェント（AGENTS.md）']);
  await form
    .getByRole('textbox', { name: '指示', exact: true })
    .fill('Write dates as YYYY-MM-DD.\n');
  await form.getByRole('button', { name: '作成', exact: true }).click();
  await expect(kind('指示').getByRole('button', { name: 'AGENTS.md' })).toBeVisible();
  await expect
    .poll(() => readFile(path.join(shared, 'AGENTS.md'), 'utf8'))
    .toBe('Write dates as YYYY-MM-DD.\n');

  // The sheet opened over the settings and returns to the button that opened it.
  await owners.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();
  // A vault's file opened from it shows on the stage, past the settings too.
  await opener.click();
  await owners.getByRole('button', { name: 'Schema KB', exact: true }).click();
  await kind('指示').getByRole('button', { name: 'AGENTS.md', exact: true }).click({
    button: 'right',
  });
  await page.getByRole('menuitem', { name: '開く', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('#editor-main')).toContainText('Changed outside');

  // The shared skill joins the vault's own in its composer.
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await expect(page.getByLabel('スキル', { exact: true }).locator('option')).toHaveText([
    'スキルなし',
    'file-away — Files yesterday into the library.',
    'review — Reviews a change before it merges.',
    'weekly-review — Reviews the week: what moved, what did not.',
    'weekly (共通) — Writes the weekly review.',
  ]);
  // A change of the Schema waits for a Git operation and for a connection's work (ADR 020 D5):
  // here for a note Git discards and a file of a connected folder, each on its way to the trash.
  await app.evaluate(({ shell }) => {
    globalThis.heldTrash = [];
    shell.trashItem = async (filename) => {
      await new Promise<void>((resolve) => globalThis.heldTrash.push(resolve));
      await process.getBuiltinModule('node:fs/promises').rm(filename);
    };
  });
  for (const { holds, refusal } of [
    { holds: 'Knowledge_Base/new.md', refusal: 'Git 操作の完了後に' },
    { holds: 'contents/papers/old.csv', refusal: '接続の準備が終わってから' },
  ]) {
    const removed = page.evaluate(
      async ([scopeId, target]) => {
        if (target.startsWith('contents/')) return window.irori.trashEntry(scopeId, target);
        const { version } = await window.irori.gitStatus(scopeId);
        await window.irori.gitDiscard(scopeId, target, version);
      },
      [scopeId, holds],
    );
    // Refused before it comes to the trash, it says why here.
    await Promise.race([
      removed,
      expect.poll(() => app.evaluate(() => globalThis.heldTrash.length)).toBe(1),
    ]);
    const refused = await page.evaluate(
      (scopeId) =>
        Promise.all(
          [
            window.irori.writeSchemaFile(scopeId, '.claude/rules/waits.md', 'x', null),
            window.irori.moveSkill(scopeId, 'file-away', 'waits'),
          ].map((change: Promise<unknown>) => change.then(() => 'done', String)),
        ),
      scopeId,
    );
    for (const said of refused) expect(said).toContain(refusal);
    expect(await readdir(path.join(root, '.claude', 'rules'))).toEqual([]);
    expect(existsSync(path.join(root, '.agents', 'skills', 'file-away'))).toBe(true);
    await app.evaluate(() => globalThis.heldTrash.pop()!());
    await removed;
  }
  // The same changes go through once both have ended.
  expect(
    await page.evaluate(async (scopeId) => {
      await window.irori.writeSchemaFile(scopeId, '.claude/rules/waits.md', 'x', null);
      await window.irori.moveSkill(scopeId, 'file-away', 'waits');
    }, scopeId),
  ).toBe(undefined);
  expect(await read('.claude/rules/waits.md')).toBe('x');
  expect(existsSync(path.join(root, '.agents', 'skills', 'waits', 'SKILL.md'))).toBe(true);
  expect(errors).toEqual([]);
  await writeFile(
    'test-results/schema-settings-ui-smoke.json',
    JSON.stringify(
      {
        checks: [
          'Schema section lists instructions, skills, rules and hooks',
          'AGENTS.md edited through the form',
          'skill created with name, description, instructions and two attached files',
          'skill renamed with its folder; other front matter kept',
          'skill deleted with what its form attached, never with a file added from elsewhere',
          'rule created and deleted after confirmation',
          'hook written into .claude/settings.json beside existing keys',
          'folder AGENTS.md created in a chosen knowledge folder',
          'a skill in .claude/skills listed and edited where it is kept',
          "another CLI's own hook file named with the CLI that runs it",
          'a skill or a rule renamed and a hook added over a change from elsewhere: refused, nothing lost',
          'unsaved text kept and marked across items and a restart, never over a changed file',
          'settings open every Schema, the shared one first, with every kind of setting',
          'shared instructions written as a file in the irori agent folder',
          'the sheet over the settings, back to its button, and a file it opens on the stage',
          'the shared skill offered in a vault composer after its own',
          "Schema changes refused during a Git operation and a connection's work",
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log('Schema settings UI checks passed; no native model or cloud calls.');
} catch (error) {
  await (
    await app.firstWindow()
  )
    .screenshot({ path: 'test-results/irori-schema-settings-failure.png' })
    .catch(() => {});
  throw error;
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
