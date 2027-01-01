import { _electron as electron, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Vaults gathered into a named group in the rail: made and filled from each
// vault's menu, closed and opened by the group's button, renamed and ungrouped from
// the group's menu, and shown as they were kept when a workspace opens.
const base = await mkdtemp(path.join(tmpdir(), 'irori rail groups UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const ids: string[] = [];
for (const name of ['Home', 'Paper', 'Data']) {
  const root = path.join(base, name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', 'welcome.md'), `# ${name}\n`);
  ids.push((await files.register(root, name, 'personal')).scopeId);
}
await new WorkspaceService(files).save('Lab', ids);
// A workspace with more vaults than the window is tall.
const many: string[] = [];
for (let index = 1; index <= 30; index++) {
  const name = `V${String(index).padStart(2, '0')}`;
  const root = path.join(base, 'many', name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  many.push((await files.register(root, name, 'personal')).scopeId);
}
const workspaces = new WorkspaceService(files);
const { id: manyId } = await workspaces.save('Many', many);
await workspaces.saveGroups(manyId, [
  { id: randomUUID(), name: 'Kept', scopeIds: many.slice(0, 2), open: false },
]);
await chooseJapanese(files.dataDir);
// `codex` is a protocol fixture; no model runs.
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
const errors: string[] = [];
const rail = (page: Page) => page.getByRole('navigation', { name: 'vault' });
const vault = (page: Page, name: string) =>
  rail(page).getByRole('button', { name: new RegExp(`^${name}・AI`) });
const group = (page: Page, name: string) => rail(page).getByRole('button', { name, exact: true });
// The rail's slot that holds a button, and the label it shows beside the rail.
const slotOf = (page: Page, name: string | RegExp) =>
  rail(page).locator('.rail-slot', {
    has: page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }),
  });
const saved = async () =>
  JSON.parse(await readFile(path.join(files.dataDir, 'workspaces.json'), 'utf8'))[0].groups;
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
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  await expect(vault(page, 'Home')).toBeVisible();

  // One kind of hint along the rail: each button's own label on hover, no system tooltip (#996).
  await expect(rail(page).locator('button[title]')).toHaveCount(0);
  for (const name of [/^ワークスペースを選択$/, /^vault を追加$/, /検索（/, /^設定/]) {
    await rail(page).getByRole('button', { name }).hover();
    await expect(slotOf(page, name).locator('.rail-label')).toHaveCSS('opacity', '1');
  }

  await vault(page, 'Paper').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '新しいグループ', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新しいグループ' });
  await dialog.getByRole('textbox', { name: 'グループ名' }).fill('研究');
  await dialog.getByRole('button', { name: '作成', exact: true }).click();
  await expect(group(page, '研究')).toHaveAttribute('aria-expanded', 'true');

  await vault(page, 'Data').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '「研究」に入れる', exact: true }).click();
  const members = rail(page).getByRole('group', { name: '研究' });
  await expect(members.getByRole('button', { name: /・AI/ })).toHaveCount(2);
  await expect
    .poll(saved)
    .toEqual([{ id: expect.any(String), name: '研究', scopeIds: [ids[1], ids[2]], open: true }]);

  // Closed, the group is one button and its vaults leave the rail.
  await group(page, '研究').click();
  await expect(group(page, '研究')).toHaveAttribute('aria-expanded', 'false');
  await expect(vault(page, 'Paper')).toHaveCount(0);
  await expect(vault(page, 'Data')).toHaveCount(0);
  await expect(vault(page, 'Home')).toBeVisible();
  await expect.poll(async () => (await saved())[0].open).toBe(false);
  await page.screenshot({ path: 'test-results/rail-groups-closed.png' });
  // Closed, it shows the one state of its vaults that needs the person first: an agent that
  // works in its first vault, and then one that asks in its second.
  const start = (index: number, prompt: string) =>
    page.evaluate((run) => window.irori.start({ ...run, agent: 'codex' }), {
      scopeId: ids[index],
      prompt,
    });
  const closed = slotOf(page, '研究');
  const states = closed.locator('.rail-label-state');
  await expect(states).toHaveCount(0);
  await start(1, 'hold');
  await expect(states).toHaveText(['実行中']);
  await expect(closed.locator('.rail-ring')).toHaveCount(1);
  await expect(closed.locator('.rail-dot')).toHaveCount(0);
  await start(2, 'dialog');
  await expect(states).toHaveText(['要対応']);
  await expect(closed.locator('.rail-dot.waiting')).toHaveCount(1);
  await expect(closed.locator('.rail-ring')).toHaveCount(0);
  for (const index of [1, 2]) await page.evaluate((id) => window.irori.cancel(id), ids[index]);
  await expect(closed.locator('.rail-dot.waiting, .rail-ring')).toHaveCount(0);

  await group(page, '研究').click();
  await expect(vault(page, 'Paper')).toBeVisible();
  // An open group's vault is chosen like any other.
  await vault(page, 'Paper').click();
  await expect(vault(page, 'Paper')).toHaveAttribute('aria-current', 'true');
  // Its label follows the pointer, not the focus the click left on its button; the
  // keyboard's focus shows the label of the vault it reaches.
  const label = (name: string) => slotOf(page, new RegExp(`^${name}・AI`)).locator('.rail-label');
  await page.mouse.move(700, 400);
  await expect(label('Paper')).toHaveCSS('opacity', '0');
  await page.keyboard.press('Tab');
  await expect(vault(page, 'Data')).toBeFocused();
  await expect(label('Data')).toHaveCSS('opacity', '1');
  await expect(label('Paper')).toHaveCSS('opacity', '0');
  await page.screenshot({ path: 'test-results/rail-groups-open.png' });

  await group(page, '研究').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '名前を変更', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'グループ名を変更' });
  await rename.getByRole('textbox', { name: 'グループ名' }).fill('論文');
  await rename.getByRole('button', { name: '変更', exact: true }).click();
  await expect(group(page, '論文')).toBeVisible();

  await vault(page, 'Data').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'グループから外す', exact: true }).click();
  await expect(
    rail(page).getByRole('group', { name: '論文' }).getByRole('button', { name: /・AI/ }),
  ).toHaveCount(1);

  await group(page, '論文').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'グループを解除', exact: true }).click();
  await expect(group(page, '論文')).toHaveCount(0);
  for (const name of ['Home', 'Paper', 'Data']) await expect(vault(page, name)).toBeVisible();
  await expect.poll(saved).toBeUndefined();

  // More vaults than the rail has room for: they scroll between the rail's own buttons,
  // which stay in the window, and a vault's label shows beside it, unclipped.
  await rail(page).getByRole('button', { name: 'ワークスペースを選択', exact: true }).click();
  await page.locator('.workspace-card').filter({ hasText: 'Many' }).click();
  // A group kept closed is closed when its workspace opens.
  await expect(group(page, 'Kept')).toHaveAttribute('aria-expanded', 'false');
  await expect(vault(page, 'V03')).toBeVisible();
  await expect(vault(page, 'V01')).toHaveCount(0);
  const list = rail(page).locator('.rail-vaults');
  await expect
    .poll(() => list.evaluate((element) => element.scrollHeight > element.clientHeight))
    .toBe(true);
  // How far a button's foot stands out below the window; 0 or less is inside it.
  const below = (name: RegExp) =>
    rail(page)
      .getByRole('button', { name })
      .evaluate((element) => element.getBoundingClientRect().bottom - innerHeight);
  for (const name of [/^vault を追加$/, /検索（/, /^設定/])
    await expect.poll(() => below(name)).toBeLessThanOrEqual(0);
  const last = vault(page, 'V30');
  await last.scrollIntoViewIfNeeded();
  await last.hover();
  const lastSlot = slotOf(page, /^V30・AI/);
  await expect(lastSlot.locator('.rail-label')).toHaveCSS('opacity', '1');
  // The label stands 6 pixels under the slot's top, to the right of its button.
  const labelPlace = async () => {
    const slot = (await lastSlot.boundingBox())!;
    const shown = (await lastSlot.locator('.rail-label').boundingBox())!;
    return { level: Math.abs(shown.y - (slot.y + 6)) < 2, beside: shown.x > slot.x + 40 };
  };
  await expect.poll(labelPlace).toEqual({ level: true, beside: true });
  await last.click();
  await expect(last).toHaveAttribute('aria-current', 'true');
  await page.screenshot({ path: 'test-results/rail-groups-many.png' });
} finally {
  await quit(app);
}
expect(errors).toEqual([]);
console.log(
  'Rail groups UI passed: one kind of label, hidden after a click, grouped, closed, renamed and ungrouped, a closed group showing what its vaults need first, a group kept closed shown closed, and a long list of vaults scrolls between the rail buttons.',
);
