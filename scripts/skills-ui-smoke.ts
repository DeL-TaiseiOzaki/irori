import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { YourAiService } from '../src/host/you';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';
if (process.platform === 'win32')
  skip('Skill UI executable fixtures are POSIX only; native Windows acceptance remains open.');
const base = await mkdtemp(path.join(tmpdir(), 'irori skills UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const root = path.join(base, 'KB skills');
const plain = path.join(base, 'KB plain');
// A disposable home stands in for the user's, so the reach view reads nothing real.
const home = path.join(base, 'home');
await mkdir(root);
await mkdir(plain);
await mkdir(home);
const space = await files.register(root, 'スキル検証', 'personal');
await files.register(plain, '素のKB', 'personal');
await writeFile(path.join(root, 'note.md'), '# Skill fixture\n');
await writeFile(path.join(plain, 'note.md'), '# No skills here\n');

const skill = async (name: string, text: string, at = path.join(root, '.agents', 'skills')) => {
  await mkdir(path.join(at, name), { recursive: true });
  await writeFile(path.join(at, name, 'SKILL.md'), text);
};
await skill(
  'distill',
  '---\nname: distill\ndescription: Files yesterday into the library.\n---\n\nOnly ever append.\n',
);
await skill(
  'promote',
  '---\nname: promote\ndescription: Opens a promotion pull request.\nmetadata:\n  roles: maintainer\n---\n\nCopy, never move.\n',
);
await skill(
  'review',
  '---\nname: review\ndescription: Reads a draft closely.\nmetadata:\n  roles: editor\n---\n\nRead twice.\n',
);
// A package that cannot be read must be reported, not silently dropped.
await skill('unreadable', '---\nname: mismatched\ndescription: d\n---\n\nBody\n');
// A retired skill keeps its name and the reason, and nothing a CLI would load.
await mkdir(path.join(root, '.agents', 'skills', 'old'));
await writeFile(
  path.join(root, '.agents', 'skills', 'old', 'RETIRED.md'),
  '---\nretired: 2026-09-21\nreason: Folded into distill.\nreplacement: distill\n---\n',
);
// Shared skills: two go by names this vault has, one of them retired, and one by its own.
const { root: you } = await new YourAiService(files.dataDir, home).create();
for (const name of ['distill', 'old', 'weekly'])
  await skill(
    name,
    `---\nname: ${name}\ndescription: Shared ${name}.\n---\n\nFor every vault.\n`,
    path.join(you, '.irori', 'shared', '.agents', 'skills'),
  );
// Personal copies, one of a declared skill where each CLI looks for its own, and one that keeps
// a retired name alive.
await skill(
  'distill',
  '---\nname: distill\ndescription: Personal copy.\n---\n\nMine.\n',
  path.join(home, '.claude', 'skills'),
);
await skill(
  'promote',
  '---\nname: promote\ndescription: Personal copy.\n---\n\nMine.\n',
  path.join(home, '.codex', 'skills'),
);
await skill(
  'review',
  '---\nname: review\ndescription: Personal copy.\n---\n\nMine.\n',
  path.join(home, '.gemini', 'config', 'skills'),
);
await skill(
  'old',
  '---\nname: old\ndescription: Stale copy.\n---\n\nStale.\n',
  path.join(home, '.agents', 'skills'),
);

const bin = path.join(base, 'bin');
await mkdir(bin);
await writeFile(
  path.join(bin, 'agy'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
  { mode: 0o700 },
);
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  PATH: bin + path.delimiter + process.env.PATH,
  HOME: home,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...holdingRequests,
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
const requests = windowRequests(() => app);
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  for (const name of ['スキル検証', '素のKB'])
    await page.getByRole('checkbox', { name: new RegExp(name) }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  // The way to it is on the vault's home.
  await page.getByRole('button', { name: 'ページ', exact: true }).click();
  // The reach view names home-relative directories only, never the machine path.
  await page.getByRole('button', { name: '到達確認' }).click();
  const reach = page.getByRole('dialog', { name: 'スキルの到達' });
  // Each CLI settles a personal skill of the same name in its own way, and the view says which.
  await expect(reach.getByRole('columnheader')).toHaveText([
    'スキル',
    'Codex',
    'Claude Code',
    'Antigravity CLI',
  ]);
  const given = 'irori が渡す';
  for (const [name, cells] of [
    ['distill', ['読む', `${given}。同名が ~/.claude/skills にあり、そちらが優先される`, '読む']],
    ['promote', ['読む。同名が ~/.codex/skills にあり、両方が並ぶ', given, '読む']],
    [
      'review',
      ['読む', given, '読む。同名が ~/.gemini/config/skills にあり、どちらが残るかは未定義'],
    ],
  ] as const)
    await expect(
      reach.getByRole('row', { name: new RegExp(`^${name}`) }).getByRole('cell'),
    ).toHaveText([...cells]);
  await expect(reach).toContainText('退役した名前が ~/.agents/skills に残っている');
  expect(await reach.textContent()).not.toContain(home);
  await reach.getByRole('button', { name: '閉じる' }).click();
  await expect(reach).toHaveCount(0);

  await page
    .getByRole('combobox', { name: 'エージェント', exact: true })
    .selectOption('antigravity');

  const picker = page.getByLabel('スキル', { exact: true });
  // The vault's own skill goes before a shared one of its name, and its retired one hides one.
  await expect(picker.locator('option')).toHaveText([
    'スキルなし',
    'distill — Files yesterday into the library.',
    'promote — Opens a promotion pull request.',
    'review — Reads a draft closely.',
    'weekly (共通) — Shared weekly.',
  ]);
  await expect(picker).toHaveValue('');
  await expect(page.getByText('読み込めないスキル')).toContainText('.agents/skills/unreadable');
  await expect(page.getByText('old スキルは 2026-09-21 に退役しました')).toContainText(
    'Folded into distill.（代わりに distill）',
  );

  // The reader's role narrows the picker on this device; unscoped skills stay.
  const role = page.getByLabel('役割', { exact: true });
  await expect(role).toHaveValue('');
  await expect(page.getByLabel('プロジェクト', { exact: true })).toHaveCount(0);
  await role.selectOption('editor');
  await expect(picker.locator('option')).toHaveText([
    'スキルなし',
    'distill — Files yesterday into the library.',
    'review — Reads a draft closely.',
    'weekly (共通) — Shared weekly.',
  ]);
  await role.selectOption('');
  await expect(picker.locator('option')).toHaveCount(5);

  await picker.selectOption('distill');
  // A run may add a package. Refreshing the list must keep the next request's choice.
  await skill(
    'journal',
    '---\nname: journal\ndescription: Appends to a dated record.\n---\n\nAppend only.\n',
  );
  const instruction = page.getByLabel('エージェントへの指示');
  const send = page.getByRole('button', { name: '送信', exact: true });
  await instruction.fill('sort out yesterday');
  // A send irori refuses keeps the words and the skill they were to go with.
  await requests.refuseNext('start', 'Refused by this smoke');
  await send.click();
  await expect(page.getByText('Refused by this smoke')).toBeVisible();
  await expect(instruction).toHaveValue('sort out yesterday');
  await expect(picker).toHaveValue('distill');
  await send.click();
  await expect(picker).toHaveValue('');
  await picker.selectOption('review');
  await expect(page.locator('.message.done').last()).toContainText('完了');
  await expect(page.locator('.agent-panel')).toContainText('distill スキルの手順で実行します。');
  await expect(picker.locator('option')).toContainText([
    'スキルなし',
    'distill — Files yesterday into the library.',
    'journal — Appends to a dated record.',
    'promote — Opens a promotion pull request.',
    'review — Reads a draft closely.',
  ]);
  await expect(picker).toHaveValue('review');
  // Its control off the window, a skill chosen before goes with no request: the person cannot
  // see it.
  const showSkill = (skill: boolean) =>
    page.evaluate((skill) => window.irori.saveDeviceSettings({ windowItems: { skill } }), skill);
  await showSkill(false);
  await expect(picker).toHaveCount(0);
  await instruction.fill('without a skill');
  await send.click();
  const prompts = async () =>
    (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line))
      .filter((request) => request.type === 'prompt')
      .map((request) => request.message as string);
  await expect.poll(async () => (await prompts()).length).toBe(2);
  const [withSkill, without] = await prompts();
  expect(withSkill).toContain('Only ever append.');
  expect(without).toContain('without a skill');
  expect(without).not.toContain('Read twice.');
  await expect(page.locator('.message.done')).toHaveCount(2);
  await showSkill(true);
  await expect(picker).toBeVisible();

  // A skill an agent makes is in the list when its run ends: this one comes once the CLI has
  // its request, and the run ends after it.
  await instruction.fill('run: until [ -e skill-made ]; do sleep 0.05; done');
  await send.click();
  await expect.poll(async () => (await prompts()).length).toBe(3);
  await skill('minutes', '---\nname: minutes\ndescription: Made in a run.\n---\n\nWrite it up.\n');
  await writeFile(path.join(root, 'skill-made'), '');
  await expect(page.locator('.message.done')).toHaveCount(3);
  await expect(picker.locator('option', { hasText: 'minutes — Made in a run.' })).toHaveCount(1);

  // Skills belong to the space that declares them; switching must not carry them over. A vault
  // without those names is offered the shared skills of them.
  const rail = page.getByRole('navigation', { name: 'vault' });
  await rail.getByRole('button', { name: /^素のKB・AI/ }).click();
  await expect(page.getByLabel('スキル', { exact: true }).locator('option')).toHaveText([
    'スキルなし',
    'distill (共通) — Shared distill.',
    'old (共通) — Shared old.',
    'weekly (共通) — Shared weekly.',
  ]);
  await expect(page.getByText('読み込めないスキル')).toHaveCount(0);
  await expect(page.getByText('退役しました')).toHaveCount(0);
  await rail.getByRole('button', { name: /^スキル検証・AI/ }).click();
  await expect(page.getByLabel('スキル', { exact: true })).toHaveValue('');
} catch (error) {
  await app
    .windows()[0]
    ?.screenshot({ path: 'test-results/irori-skills-failure.png' })
    .catch(() => {});
  throw error;
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
if (errors.length) throw Error(`Renderer errors: ${errors.join('\n')}`);
console.log('Skill picker smoke passed.');
