import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Every name the fixture supplies is English, so any Japanese left on screen after
// switching to English is interface text that was not translated.
const base = await mkdtemp(path.join(tmpdir(), 'irori language UI '));
const root = path.join(base, 'Research');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(root, 'Knowledge_Base', 'welcome.md'), '# Welcome\n\nPlain notes.\n');
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const space = await files.register(root, 'Research', 'personal');
await new WorkspaceService(files).save('Lab', [space.scopeId]);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];
/** The screens looked at in English. */
const visited: string[] = [];

/**
 * Japanese interface text on screen: visible text and accessible names. Text
 * marked as Japanese, such as the button that offers 日本語, is meant to stay.
 */
async function japaneseLeft(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
    const marked = new Set(
      [...document.querySelectorAll<HTMLElement>('body [lang="ja"]')].map((element) =>
        element.innerText.trim(),
      ),
    );
    const hits: string[] = [];
    for (const line of document.body.innerText.split('\n'))
      if (japanese.test(line) && !marked.has(line.trim())) hits.push(line.trim());
    for (const element of document.querySelectorAll('[aria-label], [placeholder], [title]'))
      for (const name of ['aria-label', 'placeholder', 'title']) {
        const value = element.getAttribute(name);
        if (value && japanese.test(value)) hits.push(`${name}=${value}`);
      }
    return [...new Set(hits)];
  });
  expect(found, `Japanese interface text left on ${where}`).toEqual([]);
  visited.push(where);
}

/** The labels of the host's menu bar and of its menus. */
const menuLabels = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) =>
    (Menu.getApplicationMenu()?.items ?? []).flatMap((item) => [
      item.label,
      ...(item.submenu?.items ?? []).map((entry) => entry.label),
    ]),
  );

const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  // A new device starts in English (ADR 011).
  await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible();
  // Its box, its menu and the dialog of a workspace, which a ticked vault names.
  await page.getByRole('checkbox', { name: 'Research', exact: true }).check();
  await page.getByRole('button', { name: 'Add a vault or a workspace' }).click();
  await japaneseLeft(page, 'the home');
  await page.getByRole('menuitem', { name: 'Create workspace' }).click();
  const making = page.getByRole('dialog', { name: 'Create workspace' });
  await making.getByRole('checkbox', { name: 'Research', exact: true }).check();
  await expect(making.getByRole('textbox', { name: 'Workspace name' })).toHaveValue('Research');
  await japaneseLeft(page, 'the dialog of a workspace');
  await making.getByRole('button', { name: 'Cancel' }).click();

  // The home has no rail, so it offers the language itself.
  await page.getByRole('button', { name: '日本語', exact: true }).click();
  await expect(page.getByRole('heading', { name: '新規セッション' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('ja');

  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  await expect(page.getByRole('button', { name: 'エージェント', exact: true })).toBeVisible();

  // The switch is immediate: no restart, and the open workspace stays open.
  await page.getByRole('button', { name: /^設定（/ }).click();
  await page
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: '言語とテーマ', exact: true })
    .click();
  await page.getByRole('radio', { name: 'English', exact: true }).check();
  // The theme's tile shows a short name, and keeps the full one as its tooltip (ADR 055).
  await expect(
    page.locator('.settings-choices.theme .settings-tile').filter({ hasText: /^System$/ }),
  ).toHaveAttribute('title', 'Match system');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('en');
  await expect(page.getByRole('button', { name: 'Agents', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'welcome', exact: true }).click();
  await expect(page.locator('.document-editor')).toContainText('Plain notes.');
  await japaneseLeft(page, 'the workspace with a note open');

  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Materials and outputs' }).click();
  const records = page.getByRole('region', { name: 'Materials and outputs' });
  await expect(
    records.getByRole('searchbox', { name: 'Search materials and outputs' }),
  ).toBeVisible();
  await expect(records.getByRole('heading', { name: 'Registered outputs' })).toBeVisible();
  await expect(records.getByRole('heading', { name: 'Register an output' })).toBeVisible();
  await japaneseLeft(page, 'the materials and outputs');
  await records.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'Cloud connection for Research', exact: true }).click();
  const cloud = page.getByRole('dialog', { name: 'Cloud connection' });
  await expect(cloud).toBeVisible();
  await expect(cloud.locator('.connections')).toHaveAttribute('aria-busy', 'false');
  await japaneseLeft(page, 'the cloud connection dialog');
  await cloud.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: /^Search \(/ }).click();
  const search = page.getByRole('dialog', { name: 'Search in KB' });
  await expect(search).toBeVisible();
  await japaneseLeft(page, 'the search dialog');
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);

  await page.getByRole('button', { name: 'Create in Knowledge', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'New file', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'New note', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await japaneseLeft(page, 'the note creation dialog');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(page.locator('.agent-panel')).toBeVisible();
  await japaneseLeft(page, 'the vault agent');
  await page.getByRole('button', { name: 'Close vault agent' }).click();

  const modes = page.getByRole('radiogroup', { name: 'vault view' });
  await modes.getByRole('radio', { name: /^Changes/ }).click();
  await expect(page.locator('.git-sidebar')).toBeVisible();
  await japaneseLeft(page, 'source control');
  await modes.getByRole('radio', { name: 'Files', exact: true }).click();

  await page.getByRole('button', { name: 'vault menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'vault settings', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'vault settings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Color', exact: true })).toBeVisible();
  await japaneseLeft(page, 'the brain settings sheet');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // irori mode, with its frame open on the files and on the web pages.
  await page.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Sessions', exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'irori agent' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up the irori agent' })).toBeVisible();
  const toggle = (name: string) =>
    page.locator('.overview-header').getByRole('button', { name, exact: true });
  await toggle('Files').click();
  await expect(page.getByRole('region', { name: /^Files of / }).first()).toBeVisible();
  await japaneseLeft(page, "irori mode's files");
  await toggle('Web').click();
  await expect(toggle('Web')).toHaveAttribute('aria-pressed', 'true');
  await japaneseLeft(page, "irori mode's web pages");
  await toggle('Web').click();

  // The host speaks the same language: a message it writes arrives in English.
  const hostMessage = await page.evaluate(() =>
    window.irori.openUrl('file:///etc/passwd').then(
      () => '',
      (error) => String(error),
    ),
  );
  expect(hostMessage).toContain('Only http or https links');
  // Its menu bar too, rebuilt when the language changed.
  await expect.poll(() => menuLabels(app)).toEqual(expect.arrayContaining(['Edit', 'Select All']));
  await page.screenshot({ path: 'test-results/irori-english.png' });
  expect(errors).toEqual([]);
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
/** What irori itself says of files, skills, sub-agents and a CLI that ended, on a Japanese screen. */
async function japaneseMessages() {
  const base = await mkdtemp(path.join(tmpdir(), 'irori Japanese messages UI '));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  await new SettingsService(files.dataDir).save({ vaultAgent: true });
  const root = path.join(base, '資料');
  await mkdir(root);
  const write = async (file: string, text: string | Buffer) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  };
  await write('note.md', '# はじめに\n');
  await write('長い記録.txt', 'a'.repeat(2 * 1024 * 1024 + 1));
  // 「売上」 in Shift_JIS, as Excel saves a CSV on a Japanese Windows.
  await write('売上.csv', Buffer.from([0x94, 0x84, 0x8f, 0xe3, 0x2c, 0x31, 0x0d, 0x0a]));
  await write('一覧.md', '---\n- a\n- b\n---\n\n本文\n');
  await write('会議.md', '---\ntitle: 会議: 議事録\n---\n\n本文\n');
  // 51 skills, the first of them named otherwise than its folder.
  for (let n = 1; n <= 51; n++) {
    const name = `skill-${String(n).padStart(2, '0')}`;
    await write(
      `.agents/skills/${name}/SKILL.md`,
      `---\nname: ${n === 1 ? 'another' : name}\ndescription: 手順\n---\n\n書く。\n`,
    );
  }
  await write('.claude/agents/reader.md', '---\nname: reader\n---\n\n読む。\n');
  const { scopeId } = await files.register(root, '資料', 'personal');
  await new WorkspaceService(files).save('Lab', [scopeId]);
  await chooseJapanese(files.dataDir);
  const home = path.join(base, 'home');
  const bin = path.join(base, 'bin');
  for (const folder of [home, bin]) await mkdir(folder);
  await writeFile(
    path.join(bin, 'codex'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
    { mode: 0o755 },
  );
  const env = {
    ...process.env,
    HOME: home,
    PATH: [bin, process.env.PATH].join(path.delimiter),
    IRORI_DATA_DIR: files.dataDir,
  } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
  const read: Record<string, string> = {};
  try {
    const page = await firstWindow(app);
    await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
    const open = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
    const alert = page.locator('#editor-main').getByRole('alert');
    for (const [what, file, where] of [
      ['a text file over 2 MiB', '長い記録.txt', page.getByRole('alert')],
      ['a CSV in Shift_JIS', '売上.csv', page.getByRole('alert')],
      ['frontmatter that is a list', '一覧', alert.filter({ hasText: 'frontmatter' })],
      ['frontmatter with a second colon', '会議', alert.filter({ hasText: 'frontmatter' })],
    ] as const) {
      const before = (await where.allInnerTexts()).join('\n');
      await open(file);
      await expect.poll(async () => (await where.allInnerTexts()).join('\n')).not.toBe(before);
      await expect(where.first()).toBeVisible();
      read[what] = (await where.allInnerTexts()).join(' ');
    }
    await page.getByRole('button', { name: 'エージェント', exact: true }).click();
    const skills = page.getByText('読み込めないスキル');
    await expect(skills).toBeVisible();
    read['skills'] = await skills.innerText();
    const picker = page.getByRole('combobox', {
      name: 'エージェント',
      exact: true,
    });
    await picker.selectOption('codex');
    await expect(picker).toBeEnabled();
    await page.getByLabel('エージェントへの指示').fill('crash');
    await page.getByRole('button', { name: '送信', exact: true }).click();
    const problem = page.getByText('読めない sub-agent 定義').first();
    await expect(problem).toBeVisible();
    read['a sub-agent without a description'] = await problem.innerText();
    const error = page.locator('.message.error').first();
    await expect(error).toBeVisible();
    read['a CLI that ends in its turn'] = await error.innerText();
    await page.screenshot({ path: 'test-results/irori-japanese-messages.png' });
    // The run ends after it said so; quitting before that would ask first.
    await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  } finally {
    await quit(app);
    await rm(base, { recursive: true, force: true });
  }
  /** Three English words or more in a row: a sentence, not a name or a path. */
  const english = /[A-Za-z]{2,}(?: [A-Za-z0-9"]+){2,}/g;
  expect(
    Object.entries(read)
      .map(([what, text]) => [what, ...(text.match(english) ?? [])])
      .filter((found) => found.length > 1),
    'irori speaks Japanese on a Japanese screen',
  ).toEqual([]);
}
// The stand-in CLI is a POSIX executable.
if (process.platform !== 'win32') await japaneseMessages();
console.log(`Language UI passed: English on ${visited.join(', ')}.`);
