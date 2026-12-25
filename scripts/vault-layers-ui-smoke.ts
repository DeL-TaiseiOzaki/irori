import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CloudService } from '../src/cloud/service';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// A vault chooses the layers it has (ADR 070): the settings leave Knowledge out
// of a workspace for code, the panel and the home follow, nothing on disk moves,
// and choosing the layer again brings it back. The vault's own files are then
// Contents (ADR 071), below what is connected as in every vault (ADR 082), and may
// be beside a Knowledge folder too. No model or cloud call is made.
const base = await mkdtemp(path.join(tmpdir(), 'irori vault layers UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
// The Schema section shows only with the vault agent on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const root = path.join(base, 'Dev');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await mkdir(path.join(root, 'scripts'), { recursive: true });
const agentFolders = ['.agents', '.claude', '.codex'];
for (const name of agentFolders) await mkdir(path.join(root, name));
await writeFile(path.join(root, '.codex', 'config.toml'), '# Dev settings\n');
await writeFile(path.join(root, 'AGENTS.md'), '# Dev\n\nBuild with the scripts.\n');
await writeFile(path.join(root, 'Knowledge_Base', 'note.md'), '# Note\n');
await writeFile(path.join(root, 'scripts', 'build.sh'), 'echo build\n');
const dev = await files.register(root, 'Dev', 'personal');
// A folder connected to Contents, as a Container connects several.
const papers = path.join(base, 'Shared', 'papers');
await mkdir(papers, { recursive: true });
await writeFile(path.join(papers, 'paper.md'), '# Paper\n');
await new CloudService(files).addLocal({
  scopeId: dev.scopeId,
  path: papers,
  contentsRoot: 'contents',
  name: 'papers',
  access: 'read-write',
});
await new WorkspaceService(files).save('Lab', [dev.scopeId]);
const scope = async () =>
  JSON.parse(await readFile(path.join(root, '.irori', 'scope.json'), 'utf8'));
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  const panel = page.locator('.brain-panel');
  const section = (name: string) => panel.getByRole('region', { name, exact: true });
  // Each is named by the kind its layers make: vault, container or corpus (ADR 078).
  const sheet = page.getByRole('dialog', { name: /^(vault|container|corpus) の設定$/ });
  const open = async () => {
    await page.getByRole('button', { name: /^(vault|container|corpus) のメニュー$/ }).click();
    await page.getByRole('menuitem', { name: /^(vault|container|corpus) の設定$/ }).click();
    await expect(sheet).toBeVisible();
  };
  const close = async () => {
    await sheet.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(sheet).toHaveCount(0);
  };
  // A change applies as it is made; its row is ticked once the file holds it.
  const closeSaved = async () => {
    await expect(sheet.locator('.saved-mark')).toBeVisible();
    await close();
  };
  const choice = sheet.getByRole('group', { name: 'この vault が持つ層', exact: true });

  // A vault starts with all three layers; Schema's choice is always on.
  for (const name of ['Schema', 'Knowledge', 'Contents']) await expect(section(name)).toBeVisible();
  await expect(page.getByRole('button', { name: '新規作成', exact: true })).toBeVisible();
  await open();
  await expect(choice.getByRole('checkbox', { name: 'Schema' })).toBeChecked();
  await expect(choice.getByRole('checkbox', { name: 'Schema' })).toBeDisabled();
  await expect(choice.getByRole('checkbox', { name: 'Knowledge' })).toBeChecked();
  await expect(choice.getByRole('checkbox', { name: 'Contents' })).toBeChecked();

  // Schema and Contents: a workspace for code, with no notes: a Container.
  await choice.getByRole('checkbox', { name: 'Knowledge' }).uncheck();
  await expect(choice.getByRole('status')).toHaveText('Container');
  await expect(sheet.getByRole('heading', { name: 'container の設定' })).toBeVisible();
  // Contents is the one layer left, so it stays: a vault is never Schema alone.
  await expect(choice.getByRole('checkbox', { name: 'Contents' })).toBeDisabled();
  await expect(sheet.getByRole('textbox', { name: 'Knowledge の表示名' })).toBeDisabled();
  await expect(sheet.getByRole('textbox', { name: 'Knowledge のフォルダ' })).toBeDisabled();
  await expect(sheet.getByRole('textbox', { name: 'Contents のフォルダ' })).toBeEnabled();
  await page.screenshot({ path: 'test-results/irori-vault-layers-settings.png' });
  await closeSaved();
  expect((await scope()).layers).toEqual(['contents']);
  // The declaration's folders are as they were, and no file moved.
  expect((await scope()).contents).toEqual(['contents']);
  expect(await readFile(path.join(root, 'Knowledge_Base', 'note.md'), 'utf8')).toBe('# Note\n');
  await expect(section('Knowledge')).toHaveCount(0);
  await expect(section('Contents')).toBeVisible();
  await expect(page.locator('.home-kind')).toHaveText('Container');
  // The rail's mark lights Schema and Contents, not Knowledge.
  const lamps = page.locator('.rail-brain[aria-current] .brain-lamps > i');
  await expect(lamps).toHaveCount(3);
  await expect(lamps.nth(0)).toHaveClass('on');
  await expect(lamps.nth(1)).not.toHaveClass('on');
  await expect(lamps.nth(2)).toHaveClass('on');
  // The vault's own files are Contents now, the former notes' folder among them;
  // Schema keeps its settings.
  const contents = section('Contents');
  await expect(contents.getByRole('button', { name: 'scripts', exact: true })).toBeVisible();
  await expect(contents.getByRole('button', { name: 'Knowledge_Base', exact: true })).toBeVisible();
  await expect(contents.getByRole('button', { name: 'AGENTS.md', exact: true })).toHaveCount(0);
  // What is connected heads the section, as in a Vault; the contents folder is no
  // row of its own and has no heading (ADR 082).
  await expect(contents.locator('.tree-row').first()).toHaveAttribute(
    'data-entry',
    'contents/papers',
  );
  await expect(contents.getByRole('button', { name: 'contents', exact: true })).toHaveCount(0);
  await expect(contents.locator('.contents-root-name')).toHaveCount(0);
  await expect(contents.locator('.tree-empty')).toHaveCount(0);
  await expect(section('Schema').getByRole('group', { name: 'Schema の指示' })).toContainText(
    'AGENTS.md',
  );
  // The agent folders belong to Schema even while the section shows its settings.
  const schema = section('Schema');
  const showFiles = schema.getByRole('button', { name: 'ファイルとして表示', exact: true });
  for (const name of agentFolders)
    await expect(contents.getByRole('button', { name, exact: true })).toHaveCount(0);
  await showFiles.click();
  for (const name of agentFolders)
    await expect(schema.getByRole('button', { name, exact: true })).toBeVisible();
  await schema.getByRole('button', { name: '.codex', exact: true }).click();
  await schema.getByRole('button', { name: 'config.toml', exact: true }).click();
  await expect(page.locator('.crumbs .layer')).toHaveText('Schema');
  await showFiles.click();
  await expect(page.locator('.crumbs .layer')).toHaveText('Schema');
  await panel.locator('.brain-home-link').click();
  await expect(page.locator('.home-card.contents')).toBeVisible();
  // A Contents-only vault can create files at its root without showing Knowledge.
  await expect(page.getByRole('button', { name: 'Knowledge に新規作成', exact: true })).toHaveCount(
    0,
  );
  await expect(page.locator('.home-card.Knowledge_Base')).toHaveCount(0);
  await page.getByRole('button', { name: '新規作成', exact: true }).click();
  await page.getByRole('menuitem', { name: '新しいファイル', exact: true }).click();
  const fileDialog = page.getByRole('dialog', { name: '新しいファイル', exact: true });
  await expect(fileDialog.getByLabel('保存先フォルダー')).toHaveValue('');
  await fileDialog.getByRole('textbox', { name: 'ファイル名' }).fill('test.config');
  await fileDialog.getByRole('button', { name: '作成', exact: true }).click();
  await expect(fileDialog).toHaveCount(0);
  await expect(contents.getByRole('button', { name: 'test.config', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(await readFile(path.join(root, 'test.config'), 'utf8')).toBe('');
  await page.keyboard.press('ControlOrMeta+n');
  await fileDialog.getByLabel('ファイル名').fill('.env.local');
  await fileDialog.getByRole('button', { name: '作成', exact: true }).click();
  await expect(contents.getByRole('button', { name: '.env.local', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(await readFile(path.join(root, '.env.local'), 'utf8')).toBe('');
  // A file of the connected folder opens from there, and one of the vault's own.
  await contents.getByRole('button', { name: 'papers', exact: true }).click();
  await contents.getByRole('button', { name: 'paper', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Paper', level: 1 })).toBeVisible();
  await contents.getByRole('button', { name: 'papers', exact: true }).click();
  await contents.getByRole('button', { name: 'scripts', exact: true }).click();
  await contents.getByRole('button', { name: 'build.sh', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('echo build');
  // Its agent is called by the kind too: a container agent, not a vault agent.
  await expect(page.getByRole('button', { name: 'エージェント', exact: true })).toHaveAttribute(
    'title',
    'container agent',
  );
  await page.screenshot({ path: 'test-results/irori-vault-layers-workspace.png' });
  // The vault's own files take new entries at its root, as knowledge does at its
  // folder: from the section's heading and from the empty space below the rows.
  const isFolder = async (name: string) =>
    (await stat(path.join(root, name)).catch(() => undefined))?.isDirectory() ?? false;
  const newFolder = async (name: string) => {
    const dialog = page.getByRole('dialog', { name: '新しいフォルダ' });
    await dialog.getByRole('textbox', { name: 'フォルダ名' }).fill(name);
    await dialog.getByRole('button', { name: '作成', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  await contents.getByRole('button', { name: 'Contents に新規作成', exact: true }).click();
  await page.getByRole('menuitem', { name: '新しいフォルダ', exact: true }).click();
  await newFolder('drafts');
  await expect.poll(() => isFolder('drafts')).toBe(true);
  await expect(contents.getByRole('button', { name: 'drafts', exact: true })).toBeVisible();
  // The empty space below the rows, in the section's body.
  const space = contents.locator('.section-body');
  const below = async () => ({ x: 40, y: (await space.boundingBox())!.height - 10 });
  await space.click({ button: 'right', position: await below() });
  await page.getByRole('menuitem', { name: '新しいフォルダ', exact: true }).click();
  await newFolder('spare');
  await expect.poll(() => isFolder('spare')).toBe(true);
  // A file dropped on that space moves to the vault's root.
  await contents
    .locator('.tree-row[data-entry="scripts/build.sh"]')
    .dragTo(space, { targetPosition: await below() });
  await expect
    .poll(() => readFile(path.join(root, 'build.sh'), 'utf8').catch(() => ''))
    .toBe('echo build\n');
  // The panel's menu offers nothing that needs Knowledge (ADR 070 D7).
  const menu = async () => {
    await page.getByRole('button', { name: /^(vault|container|corpus) のメニュー$/ }).click();
    const items = await page.getByRole('menuitem').allInnerTexts();
    await page.keyboard.press('Escape');
    return items;
  };
  expect(await menu()).toEqual(
    expect.not.arrayContaining(['オントロジー', '削除したノートを復元']),
  );
  expect(await menu()).toContain('クラウド接続');
  // Without Knowledge the vault's own files are Contents with no choice to make.
  const own = sheet.getByRole('checkbox', { name: /直下のファイルも$/ });
  await open();
  await expect(own).toBeChecked();
  await expect(own).toBeDisabled();
  await close();

  // Contents is left out only once nothing is connected (ADR 070 D6).
  await contents.getByRole('button', { name: 'Dev のクラウド接続', exact: true }).click();
  const connect = page.getByRole('dialog', { name: 'クラウド接続' });
  const card = connect.locator('.connection-card').filter({ hasText: 'papers' });
  for (const action of ['接続を解除', '登録を解除']) {
    await card.getByRole('button', { name: '接続先の操作' }).click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  }
  await expect(card).toHaveCount(0);
  await connect.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(connect).toHaveCount(0);

  // Schema and Knowledge: notes alone.
  await open();
  await choice.getByRole('checkbox', { name: 'Knowledge' }).check();
  await choice.getByRole('checkbox', { name: 'Contents' }).uncheck();
  await expect(sheet.getByRole('textbox', { name: 'Contents のフォルダ' })).toBeDisabled();
  await expect(choice.locator('.layer-kind')).toHaveText('Corpus');
  await closeSaved();
  expect((await scope()).layers).toEqual(['Knowledge_Base']);
  await expect(lamps.nth(1)).toHaveClass('on');
  await expect(lamps.nth(2)).not.toHaveClass('on');
  await expect(section('Knowledge')).toBeVisible();
  await expect(section('Contents')).toHaveCount(0);
  // A note shows by its title again, as in every knowledge tree.
  await expect(section('Knowledge').getByText('note', { exact: true })).toBeVisible();
  // Nothing that needs Contents is offered.
  expect(await menu()).not.toContain('クラウド接続');
  expect(await menu()).toContain('オントロジー');

  // All three again: the declaration keeps no field for it.
  await open();
  await choice.getByRole('checkbox', { name: 'Contents' }).check();
  await closeSaved();
  expect('layers' in (await scope())).toBe(false);
  for (const index of [0, 1, 2]) await expect(lamps.nth(index)).toHaveClass('on');
  for (const name of ['Schema', 'Knowledge', 'Contents']) await expect(section(name)).toBeVisible();
  // Nothing is connected now: Contents keeps only its heading, its height going to Knowledge.
  await expect(
    section('Contents').getByRole('button', { name: 'Contents', exact: true }),
  ).toHaveAttribute('aria-expanded', 'false');
  // With both, the vault's own files are Knowledge until chosen otherwise.
  await expect(
    section('Knowledge').getByRole('button', { name: 'scripts', exact: true }),
  ).toBeVisible();

  // Its own files in Contents beside the Knowledge folder.
  await open();
  await expect(own).not.toBeChecked();
  await own.check();
  await closeSaved();
  expect((await scope()).rootLayer).toBe('contents');
  await expect(
    section('Contents').getByRole('button', { name: 'scripts', exact: true }),
  ).toBeVisible();
  await expect(
    section('Knowledge').getByRole('button', { name: 'scripts', exact: true }),
  ).toHaveCount(0);
  await expect(section('Knowledge').getByText('note', { exact: true })).toBeVisible();
  // The root as the knowledge folder leaves none of them for Contents. It moves files, so it
  // waits for its own button: until then the vault is as it was.
  await open();
  await sheet.getByRole('checkbox', { name: 'vault のルート' }).check();
  await expect(own).toBeChecked();
  expect('knowledge' in (await scope())).toBe(false);
  await sheet.getByRole('button', { name: '変更', exact: true }).click();
  await page.getByRole('button', { name: '変更する', exact: true }).click();
  await expect.poll(async () => (await scope()).knowledge).toBe('.');
  await expect(own).not.toBeChecked();
  await expect(own).toBeDisabled();
  await close();
  expect(errors).toEqual([]);
  console.log(
    'Vault layers UI passed: all three by default, Schema and Contents as a Container with its lamps, its connected folder heading Contents as in a Vault, the vault’s own files in Contents below it taking new folders and drops at its root, its home creating a plain file and its menu offering no ontology or deleted notes, Schema and Knowledge with no cloud connection offered, all three again with nothing moved and the empty Contents folded to its heading, and the vault’s own files in Contents beside its Knowledge folder, opening it again.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
