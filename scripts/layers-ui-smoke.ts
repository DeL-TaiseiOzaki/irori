import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FileService } from '../src/host/files';
import type { Category } from '../src/domain/types';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

const base = await mkdtemp(path.join(tmpdir(), 'irori layers '));
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const spaces: { root: string }[] = [];
for (const [name, category] of [
  ['個人KB', 'personal'],
  ['Engineering', 'team'],
  ['Research', 'team'],
  ['組織KB', 'organization'],
] as [string, Category][]) {
  const root = path.join(base, name);
  await mkdir(root);
  const space = await files.register(root, name, category);
  spaces.push(space);
  await mkdir(path.join(root, 'Knowledge_Base/notes'), { recursive: true });
  await writeFile(path.join(root, 'AGENTS.md'), `# ${name} rules\n\nOnly this repository.\n`);
  await writeFile(path.join(root, 'memo.md'), `# ${name} notes\n`);
  if (name === 'Research')
    await writeFile(
      path.join(root, 'Knowledge_Base/notes/preview.md'),
      '# Reference preview title\n\nReference picker search fixture.\n',
    );
  await writeFile(
    path.join(root, '.irori/local-folders.json'),
    JSON.stringify([
      {
        schemaVersion: 1,
        scopeId: space.scopeId,
        mountId: randomUUID(),
        provider: 'local',
        folderName: '調査 資料',
        contentsRoot: 'contents',
        name: '調査 資料',
        access: 'read-only',
      },
    ]),
  );
}
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await expect(page.getByRole('checkbox')).toHaveCount(4);
  for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check();
  await page.getByRole('button', { name: 'ワークスペースを作成' }).click();
  // The rail holds the workspace's brains in order; the panel shows one brain.
  const rail = page.getByRole('navigation', { name: 'vault' });
  const brain = (name: string) => rail.getByRole('button', { name: new RegExp(`^${name}・AI`) });
  for (const name of ['個人KB', 'Engineering', 'Research', '組織KB'])
    await expect(brain(name)).toBeVisible();
  await expect(brain('個人KB')).toHaveAttribute('aria-current', 'true');
  const panel = page.locator('.brain-panel');
  const section = (name: string) => panel.getByRole('region', { name, exact: true });
  const schema = section('Schema');
  const knowledge = section('Knowledge');
  const contents = section('Contents');
  await expect(panel.locator('.brain-names')).toContainText('個人KB');
  await expect(panel.locator('.brain-names')).toContainText('個人');
  await expect(schema.getByRole('button', { name: 'AGENTS.md', exact: true })).toHaveCount(1);
  await expect(knowledge.getByRole('button', { name: 'memo', exact: true })).toHaveCount(1);
  await expect(knowledge.getByRole('button', { name: /AGENTS/ })).toHaveCount(0);
  // A connection with no folder on this device shows as not connected, in Contents.
  await expect(contents.locator('.tree-row', { hasText: '調査 資料' })).toHaveCount(1);
  await expect(contents.getByText('未接続')).toBeVisible();
  // Each section can be resized, folded to its heading, and the sizes are kept on the device.
  await expect.poll(() => page.evaluate(() => innerHeight)).toBeGreaterThan(900);
  const height = async (name: string) => (await section(name).boundingBox())!.height;
  const drag = async (label: string, dx: number, dy: number) => {
    const box = (await page.getByRole('separator', { name: label }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 });
    await page.mouse.up();
  };
  const [schemaBefore, knowledgeBefore] = [await height('Schema'), await height('Knowledge')];
  await drag('Schema と Knowledge の境界', 0, 30);
  await expect.poll(() => height('Schema')).toBeGreaterThan(schemaBefore + 20);
  await expect.poll(() => height('Knowledge')).toBeLessThan(knowledgeBefore - 20);
  const [knowledgeMiddle, contentsBefore] = [await height('Knowledge'), await height('Contents')];
  await drag('Knowledge と Contents の境界', 0, 15);
  await expect.poll(() => height('Knowledge')).toBeGreaterThan(knowledgeMiddle + 8);
  await expect.poll(() => height('Contents')).toBeLessThan(contentsBefore - 8);
  const others = async () => (await height('Schema')) + (await height('Contents'));
  const [knowledgeOpen, othersOpen] = [await height('Knowledge'), await others()];
  await knowledge.getByRole('button', { name: 'Knowledge', exact: true }).click();
  await expect.poll(() => height('Knowledge')).toBeLessThan(40);
  await expect(knowledge.getByRole('button', { name: 'Knowledge', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect.poll(others).toBeGreaterThan(othersOpen + knowledgeOpen - 45);
  await knowledge.getByRole('button', { name: 'Knowledge', exact: true }).click();
  await expect.poll(() => height('Knowledge')).toBeGreaterThan(80);
  await expect
    .poll(async () =>
      Object.keys(
        JSON.parse(
          await readFile(path.join(files.dataDir, 'device-settings.json'), 'utf8').catch(
            () => '{}',
          ),
        ).layouts ?? {},
      ).join(' '),
    )
    .toMatch(/irori-brain-sections/);
  await page.screenshot({ path: 'test-results/irori-resized-sections.png' });
  // Same-named notes belong to their own brains; switching saves the one being edited.
  await schema.getByRole('button', { name: 'AGENTS.md', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '指示', exact: true })).toHaveValue(
    /^# 個人KB rules/,
  );
  await brain('Engineering').click();
  await knowledge.getByRole('button', { name: 'memo', exact: true }).click();
  await expect(page.locator('.document-editor')).toContainText('Engineering notes');
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nEngineering edit\n');
  await brain('Research').click();
  await expect(brain('Research')).toHaveAttribute('aria-current', 'true');
  await knowledge.getByRole('button', { name: 'memo', exact: true }).click();
  await expect(knowledge.locator('[aria-current="page"]')).toContainText('memo');
  await expect(page.locator('.crumbs')).toContainText('Research');
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  await expect
    .poll(() => readFile(path.join(spaces[1].root, 'memo.md'), 'utf8'))
    .toContain('Engineering edit');
  expect(await readFile(path.join(spaces[2].root, 'memo.md'), 'utf8')).toBe('# Research notes\n');
  await expect(page.locator('.document-editor')).toContainText('Research notes');
  // A note found in the reference dialog is attached to the request, and stays as it was;
  // the note that is open keeps the words it has not saved.
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nNot saved before the reference.');
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  const references = page.getByRole('dialog', { name: '参照するノート', exact: true });
  const referencePreview = references.getByRole('region', { name: '参照ノートのプレビュー' });
  await page.getByRole('button', { name: '参照に追加', exact: true }).click();
  await references
    .getByRole('searchbox', { name: '参照するノートを検索' })
    .fill('picker search fixture');
  await references.getByRole('button', { name: '検索', exact: true }).click();
  await expect(referencePreview).toContainText('Reference preview title');
  await references.getByRole('button', { name: '参照に追加', exact: true }).click();
  await expect(references).toHaveCount(0);
  await expect(page.locator('.composer-context .reference')).toContainText('preview.md');
  await expect(page.locator('.ProseMirror')).toContainText('Not saved before the reference.');
  expect(await readFile(path.join(spaces[2].root, 'Knowledge_Base/notes/preview.md'), 'utf8')).toBe(
    '# Reference preview title\n\nReference picker search fixture.\n',
  );
  expect(errors).toEqual([]);
  console.log('Brain panel UI checks passed; no native model or cloud calls.');
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
