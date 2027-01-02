import { _electron as electron } from '@playwright/test';
import { existsSync } from 'node:fs';
import {
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CloudService } from '../src/cloud/service';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

// A vault's settings are one sheet, kept in the vault's .irori as each is changed; the start
// screen adds vaults and workspaces and takes them off. One launch goes through both.
// Last, a closed group in the rail says what its vaults' agents do.
// `codex` is a protocol fixture; no model runs.
const base = await mkdtemp(path.join(tmpdir(), 'irori brain settings UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const roots: string[] = [];
for (const name of ['Product', 'Research', 'Field']) {
  const root = path.join(base, name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', 'note.md'), `# ${name}\n`);
  roots.push(root);
}
const product = await files.register(roots[0], 'Product', 'team');
const research = await files.register(roots[1], 'Research', 'personal');
const field = await files.register(roots[2], 'Field', 'personal');
const workspaces = new WorkspaceService(files);
await workspaces.save('Away', [field.scopeId]);
await workspaces.save('Lab', [product.scopeId, research.scopeId]);
await workspaces.save('Later', [research.scopeId]);
// A vault with a folder connected to its Contents, to go to the trash without that folder.
const linkedRoot = path.join(base, 'Linked');
await mkdir(linkedRoot);
const linked = await files.register(linkedRoot, 'Linked', 'personal');
const papers = path.join(base, 'Shared', 'papers');
await mkdir(papers, { recursive: true });
for (const name of ['paper.md', 'spare.md']) await writeFile(path.join(papers, name), '# Paper\n');
await new CloudService(files).addLocal({
  scopeId: linked.scopeId,
  path: papers,
  contentsRoot: 'contents',
  name: 'papers',
  access: 'read-write',
});
const link = path.join(linkedRoot, 'contents', 'papers');
// Its routine and its agent work until they are stopped.
const endless = path.join(linkedRoot, '.irori', 'routines', 'endless');
await mkdir(endless, { recursive: true });
await writeFile(path.join(endless, 'routine.yaml'), 'name: Endless\nsteps:\n  - run: wait.sh\n');
// It ends with this file too: a smoke that fails meanwhile could not quit irori past it.
const working = path.join(base, 'working');
await writeFile(working, '');
await writeFile(
  path.join(endless, 'wait.sh'),
  `#!/bin/sh\nwhile [ -e '${working}' ]; do sleep 1; done\n`,
);
await chmod(path.join(endless, 'wait.sh'), 0o700);
const [home, bin] = [path.join(base, 'home'), path.join(base, 'bin')];
await mkdir(home);
await mkdir(bin);
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
  { mode: 0o700 },
);
// Field's folder is away when irori starts.
await rename(roots[2], `${roots[2]}-moved`);
const scope = async () =>
  JSON.parse(await readFile(path.join(roots[0], '.irori', 'scope.json'), 'utf8'));
// A one-pixel PNG.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: home,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    ...holdingRequests,
    '.',
  ],
  env,
});
const requests = windowRequests(() => app);
const errors: string[] = [];
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));

  // A vault whose folder is away at the start says which folder and why, and comes
  // back without a restart once the folder is back.
  const groups = page.locator('.start-group');
  const away = groups.filter({ hasText: 'Away' });
  await expect(away.locator('.start-missing')).toHaveText('1 件は利用できません');
  await expect(away.locator('.start-missing')).toHaveAttribute('title', 'Field');
  const edit = (name: string) =>
    page.getByRole('button', { name: `${name} を編集`, exact: true }).click();
  await edit('Away');
  const editor = page.getByRole('dialog', { name: 'ワークスペースを編集' });
  const missing = editor.getByRole('listitem').filter({ hasText: '見つかりません' });
  await expect(missing).toContainText('Field');
  await expect(missing).toContainText(`フォルダが見つかりません: ${roots[2]}`);
  await page.screenshot({ path: 'test-results/irori-start-unavailable-vault.png' });
  await rename(`${roots[2]}-moved`, roots[2]);
  await missing.getByRole('button', { name: 'Field をもう一度開く', exact: true }).click();
  await expect(missing).toHaveCount(0);
  await editor.getByRole('button', { name: 'キャンセル', exact: true }).click();
  const chip = (name: string) => page.locator('.start-chip').filter({ hasText: name });
  await expect(away.getByRole('checkbox', { name: 'Field', exact: true })).toBeVisible();
  await expect(away.locator('.start-missing')).toHaveCount(0);

  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  // The category shows beside the vault's name.
  await expect(page.locator('.brain-names')).toHaveText('Productチーム');
  const rail = page.getByRole('navigation', { name: 'vault' });
  const sheet = page.getByRole('dialog', { name: 'vault の設定' });
  const open = async () => {
    await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
    await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
    await expect(sheet).toBeVisible();
  };

  const close = async () => {
    await sheet.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(sheet).toHaveCount(0);
  };
  // A change applies as it is made, and ticks its row once the window has its answer. The
  // tick stands for two seconds, which a look from here can miss: the page counts them.
  await page.evaluate(() => {
    const page = globalThis as unknown as { ticks: number };
    page.ticks = 0;
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes)
        for (const node of addedNodes)
          if (
            node instanceof Element &&
            (node.matches('.saved-mark') || node.querySelector('.saved-mark'))
          )
            page.ticks++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const ticks = () => page.evaluate(() => (globalThis as unknown as { ticks: number }).ticks);
  const ticked = async (change: () => Promise<unknown>) => {
    const before = await ticks();
    await change();
    await expect.poll(ticks).toBeGreaterThan(before);
  };

  // Name, no category, a symbol and a colour, with no button to press.
  await open();
  await expect(sheet.getByRole('button', { name: /保存|キャンセル/ })).toHaveCount(0);
  const category = sheet.getByRole('combobox', { name: '分類', exact: true });
  await expect(category).toHaveValue('チーム');
  await sheet.getByRole('textbox', { name: '名前' }).fill('Product Lab');
  await category.fill('');
  await sheet.getByRole('radio', { name: '記号', exact: true }).check();
  await sheet.getByRole('radio', { name: 'ロケット', exact: true }).check();
  // A vault's first colour follows from its ID, which is new on each run: the colour chosen
  // is one it does not have, or nothing would be saved.
  const indigo = sheet.getByRole('radio', { name: '藍', exact: true });
  const [colour, kept] = (await indigo.isChecked()) ? ['苔', 'koke'] : ['藍', 'ai'];
  await ticked(() => sheet.getByRole('radio', { name: colour, exact: true }).check());
  await expect(sheet.locator('.preview-map')).toContainText('Product Lab');
  await expect.poll(async () => (await scope()).appearance?.color).toBe(kept);
  await page.screenshot({ path: 'test-results/irori-brain-settings.png' });
  await close();
  await expect(rail.getByRole('button', { name: /^Product Lab・AI/ })).toBeVisible();
  await expect(page.locator('.brain-names')).toHaveText('Product Lab');

  // A name taken out is said under it once it is left, or Enter is pressed; the old one stays
  // in force, and closing drops the wrong one.
  await open();
  const name = sheet.getByRole('textbox', { name: '名前', exact: true });
  await name.fill('  ');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await name.press('Enter');
  await expect(sheet.getByRole('alert')).toHaveText('名前を入力してください。');
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('名前を入力してください。');
  expect((await scope()).name).toBe('Product Lab');
  // Escape takes back what was typed, and only that: the sheet stays.
  await name.press('Escape');
  await expect(name).toHaveValue('Product Lab');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await name.fill('');
  await name.press('Tab');
  await expect(sheet.getByRole('alert')).toHaveText('名前を入力してください。');
  await close();
  expect((await scope()).name).toBe('Product Lab');
  await open();
  await expect(name).toHaveValue('Product Lab');
  await close();

  // The Knowledge layer's shown name applies when it is left.
  const brain = page.locator('.brain-panel');
  await expect(brain.getByRole('region', { name: 'Knowledge', exact: true })).toBeVisible();
  await open();
  const shownAs = sheet.getByRole('textbox', { name: 'Knowledge の表示名' });
  await shownAs.fill('知識');
  await shownAs.press('Tab');
  await expect.poll(async () => (await scope()).labels).toEqual({ Knowledge_Base: '知識' });

  // A folder's name moves files: nothing happens until its row's button is pressed and the
  // move confirmed. What only the host can refuse stands under its field, in view at a small
  // window, and writes nothing.
  const contentsFolder = sheet.getByRole('textbox', { name: 'Contents のフォルダ' });
  const contentsRow = sheet.getByRole('group', { name: 'Contents', exact: true });
  const moveButton = (row = contentsRow) => row.getByRole('button', { name: '変更', exact: true });
  const confirm = page.getByRole('dialog', { name: 'フォルダを変更' });
  await expect(moveButton()).toHaveCount(0);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  await mkdir(path.join(roots[0], 'contents'), { recursive: true });
  await mkdir(path.join(roots[0], 'taken'));
  const untouched = JSON.stringify(await scope());
  const nothingWritten = async () => {
    expect(JSON.stringify(await scope())).toBe(untouched);
    expect((await readdir(roots[0])).includes('Knowledge_Base')).toBe(true);
  };
  await contentsFolder.fill('taken');
  await moveButton().click();
  await expect(confirm).toContainText('contents/ → taken/');
  // It starts on the answer that moves nothing.
  await expect(confirm.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await nothingWritten();
  await moveButton().click();
  await confirm.getByRole('button', { name: '変更する', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  const refusal = sheet.getByRole('alert');
  await expect(refusal).toHaveText('同じ名前のファイルまたはフォルダが既にあります。');
  await expect(refusal).toBeInViewport();
  await expect(contentsFolder).toBeFocused();
  await nothingWritten();
  await contentsFolder.press('Escape');
  await expect(refusal).toHaveCount(0);

  // One change is written over what the file holds now, another program's words included.
  const daily = sheet.getByRole('checkbox', { name: '日次ノートを使う' });
  const declared = async () =>
    JSON.parse(await readFile(path.join(roots[0], '.irori', 'notes.json'), 'utf8'));
  await writeFile(
    path.join(roots[0], '.irori', 'notes.json'),
    '{"schemaVersion":1,"newNoteDirectory":"Knowledge_Base/In"}\n',
  );
  await daily.check();
  await expect.poll(async () => (await declared()).daily?.path).toContain('{{date}}');
  expect((await declared()).newNoteDirectory).toBe('Knowledge_Base/In');
  await daily.uncheck();
  await expect.poll(async () => (await declared()).daily).toBeUndefined();
  // A field that is wrong keeps no other change from being saved.
  const directory = sheet.getByRole('textbox', { name: '新規ノートの既定フォルダ' });
  await directory.fill('../外');
  await directory.press('Tab');
  await daily.check();
  await expect.poll(async () => (await declared()).daily?.path).toContain('{{date}}');
  expect((await declared()).newNoteDirectory).toBe('Knowledge_Base/In');
  await directory.press('Escape');
  await expect(directory).toHaveValue('Knowledge_Base/In');
  await daily.uncheck();
  await expect.poll(async () => (await declared()).daily).toBeUndefined();
  await rm(path.join(roots[0], 'taken'), { recursive: true });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));

  // Renamed once confirmed: the files move, and the sheet stays for the next change.
  const knowledgeFolder = sheet.getByRole('textbox', { name: 'Knowledge のフォルダ' });
  const knowledgeRow = sheet.getByRole('group', { name: 'Knowledge', exact: true });
  await knowledgeFolder.fill('wiki');
  await knowledgeFolder.press('Enter');
  await confirm.getByRole('button', { name: '変更する', exact: true }).click();
  await expect.poll(async () => (await scope()).knowledge).toBe('wiki');
  await expect(moveButton(knowledgeRow)).toHaveCount(0);
  await expect(knowledgeFolder).toHaveValue('wiki');
  // The notes' own fields follow the move in the open sheet, as the file does.
  await expect(directory).toHaveValue('wiki/In');
  expect((await declared()).newNoteDirectory).toBe('wiki/In');
  await page.screenshot({ path: 'test-results/irori-brain-settings-layers.png' });
  await close();
  await expect(brain.getByRole('region', { name: '知識', exact: true })).toBeVisible();
  // The vault's home names the layer too; ページ shows it while no file is open.
  await page.getByRole('button', { name: 'ページ', exact: true }).click();
  await expect(page.getByRole('heading', { name: '知識', level: 2, exact: true })).toBeVisible();
  await expect(
    brain.getByRole('region', { name: '知識', exact: true }).getByText('note', { exact: true }),
  ).toBeVisible();
  expect(await readFile(path.join(roots[0], 'wiki', 'note.md'), 'utf8')).toBe('# Product\n');

  // A folder typed and not moved yet still waits for its button when the sheet is opened again.
  await open();
  await contentsFolder.fill('raw');
  await close();
  await open();
  await expect(contentsFolder).toHaveValue('raw');
  await expect(moveButton()).toBeVisible();
  expect((await readdir(roots[0])).includes('raw')).toBe(false);
  await contentsFolder.press('Escape');
  await expect(contentsFolder).toHaveValue('contents');
  await close();
  await open();
  await expect(contentsFolder).toHaveValue('contents');
  await close();

  // A change that fails while the sheet is open says so under its field and keeps what was
  // typed: Enter there again saves it.
  await open();
  await requests.refuseNext('saveVaultSettings', 'Fixture disk is full');
  await name.fill('Typed once');
  await name.press('Enter');
  await expect(sheet.getByRole('alert')).toHaveText('Fixture disk is full');
  await expect(name).toHaveValue('Typed once');
  expect((await scope()).name).toBe('Product Lab');
  await name.press('Enter');
  await expect.poll(async () => (await scope()).name).toBe('Typed once');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await name.fill('Product Lab');
  await name.press('Enter');
  await expect.poll(async () => (await scope()).name).toBe('Product Lab');
  await close();

  // A change that fails once the sheet is closed is said in the window, with its vault.
  await requests.hold('saveVaultSettings');
  await open();
  await name.fill('Never saved');
  await name.press('Enter');
  await requests.waiting(1);
  await close();
  await requests.refuseNext('saveVaultSettings', 'Fixture disk is full');
  await requests.release();
  const lateFailure = page.getByRole('main').getByRole('alert');
  await expect(lateFailure).toContainText('Product Lab — Fixture disk is full');
  await lateFailure.getByRole('button', { name: '閉じる' }).click();

  // The work folder: work in the vault's contents, or one chosen on this device (ADR 042, 044).
  await open();
  const work = sheet.getByRole('region', { name: '作業フォルダ' });
  await expect(work).toContainText(path.join(roots[0], 'contents', 'work'));
  await expect(work.getByRole('button', { name: '既定に戻す' })).toHaveCount(0);
  const scratch = path.join(base, 'Scratch');
  await mkdir(scratch);
  // The system folder dialog cannot be driven, so the main process answers it.
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as unknown as typeof dialog.showOpenDialog;
  }, scratch);
  await work.getByRole('button', { name: 'フォルダを選ぶ', exact: true }).click();
  await expect(work).toContainText(scratch);
  await work.getByRole('button', { name: '既定に戻す' }).click();
  await expect(work).toContainText(path.join(roots[0], 'contents', 'work'));
  await close();

  // An image, kept in .irori and shown on the rail; nothing changes until one is chosen.
  await open();
  await sheet.getByRole('radio', { name: '画像', exact: true }).check();
  const imageFile = sheet.getByLabel('アイコンの画像');
  await expect(imageFile).toBeAttached();
  expect((await scope()).appearance.icon).toEqual({ kind: 'glyph', glyph: 'rocket' });
  await imageFile.setInputFiles({
    name: 'icon.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await expect(sheet.locator('.brain-sheet-hero img')).toBeVisible();
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect.poll(async () => (await scope()).appearance.icon.kind).toBe('image');
  await close();
  await expect(rail.locator('.rail-brain .brain-tile img').first()).toBeVisible();

  // Removing a vault takes it off the rail; its folder stays.
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');
  await page.getByRole('button', { name: 'vault のメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: 'vault の設定', exact: true }).click();
  const takeOff = page
    .getByRole('dialog', { name: 'vault の設定' })
    .getByRole('button', { name: '一覧から外す', exact: true });
  await takeOff.click();
  const removal = page.getByRole('dialog', { name: 'Research を一覧から外す' });
  // It asks over the sheet: cancelled, it leaves the sheet on the button that asked.
  await expect(removal.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(removal).toHaveCount(0);
  await expect(takeOff).toBeFocused();
  await takeOff.click();
  // It starts on the answer that keeps everything, and its button says what happens:
  // the vault leaves the list, and its folder goes to the trash only when asked.
  await expect(removal.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused();
  const trashToo = removal.getByRole('checkbox', { name: 'フォルダもゴミ箱に移す' });
  await expect(trashToo).not.toBeChecked();
  await trashToo.check();
  await expect(removal.getByRole('button', { name: 'ゴミ箱に移す', exact: true })).toBeVisible();
  await trashToo.uncheck();
  // It says in one line that the folder stays.
  await expect(removal).toContainText('ゴミ箱に移さない限り、フォルダとファイルは残ります。');
  await page.screenshot({ path: 'test-results/irori-remove-vault.png', animations: 'disabled' });
  await removal.getByRole('button', { name: '一覧から外す', exact: true }).click();
  await expect(removal).toHaveCount(0);
  await expect(rail.getByRole('button', { name: /^Research・AI/ })).toHaveCount(0);
  await expect(page.locator('.brain-names')).toHaveText('Product Lab');

  // Back on the home, the workspace opened last is marked in its place in the list:
  // neither the first nor the newest.
  const toStart = () =>
    page.getByRole('button', { name: 'ワークスペースを選択', exact: true }).first().click();
  await toStart();
  const names = page.locator('.workspace-card');
  await expect(names).toHaveText(['Away', 'Lab', 'Later']);
  await expect(page.locator('.workspace-card[aria-current]')).toHaveCount(1);
  await expect(page.locator('.workspace-card[aria-current]')).toContainText('Lab');
  // A workspace's registration goes only once asked, and a stray key keeps it; its vault stays.
  await away.getByRole('button', { name: 'Away の登録を削除', exact: true }).click();
  const forget = page.getByRole('dialog', { name: 'Away の登録を削除' });
  await expect(forget.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(forget).toHaveCount(0);
  await expect(away).toHaveCount(1);
  await away.getByRole('button', { name: 'Away の登録を削除', exact: true }).click();
  await forget.getByRole('button', { name: '削除', exact: true }).click();
  await expect(away).toHaveCount(0);
  // A vault of no workspace, open in no tab, is taken off the list from its chip.
  await expect(groups.last()).toContainText('ワークスペースなし');
  const field = groups.last().locator('.start-chip').filter({ hasText: 'Field' });
  await field.hover();
  await field.getByRole('button', { name: 'Field を一覧から外す', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Field を一覧から外す' })
    .getByRole('button', { name: '一覧から外す', exact: true })
    .click();
  await expect(chip('Field')).toHaveCount(0);

  // A vault goes to the trash with its folder only once nothing works in it, and without the
  // folders it connects. No test machine has a system trash to fill: this one is a folder,
  // refuses until that is made, and notes what the vault's Contents show as it is asked.
  // `spare.md` it takes only once told to, which keeps a change of connections under way.
  const trash = path.join(base, 'trash');
  const shown = path.join(base, 'shown.json');
  await app.evaluate(
    ({ shell }, { trash, shown }) => {
      const { existsSync, readdirSync, renameSync, watch, writeFileSync } =
        process.getBuiltinModule('node:fs');
      const { basename, dirname, join } = process.getBuiltinModule('node:path');
      shell.trashItem = async (filename) => {
        if (basename(filename) === 'spare.md') {
          const go = join(dirname(trash), 'go');
          await new Promise<void>((resolve) => {
            const watcher = watch(dirname(trash), () => {
              if (!existsSync(go)) return;
              watcher.close();
              resolve();
            });
            writeFileSync(join(dirname(trash), 'asked'), '');
          });
          return;
        }
        const contents = join(filename, 'contents');
        writeFileSync(shown, JSON.stringify(existsSync(contents) ? readdirSync(contents) : []));
        if (!existsSync(trash)) throw Error('Fixture has no trash');
        renameSync(filename, join(trash, basename(filename)));
      };
    },
    { trash, shown },
  );
  // One of a workspace is taken off where that workspace's vaults are chosen.
  const linkedRow = editor.getByRole('listitem').filter({ hasText: 'Linked' });
  await edit('Lab');
  const trashing = page.getByRole('dialog', { name: 'Linked を一覧から外す' });
  const trashLinked = async () => {
    await linkedRow.getByRole('button', { name: 'Linked を一覧から外す', exact: true }).click();
    await trashing.getByRole('checkbox', { name: 'フォルダもゴミ箱に移す' }).check();
    await trashing.getByRole('button', { name: 'ゴミ箱に移す', exact: true }).click();
  };
  const refusedWith = async (words: string) => {
    await expect(trashing.getByRole('alert')).toContainText(words);
    await trashing.getByRole('button', { name: 'キャンセル', exact: true }).click();
    await expect(trashing).toHaveCount(0);
    await expect(linkedRow).toHaveCount(1);
  };
  const papersThere = async () => {
    await expect.poll(() => realpath(link).catch(() => '')).toBe(await realpath(papers));
    expect((await readdir(papers)).sort()).toEqual(['paper.md', 'spare.md']);
  };
  await papersThere();
  const { scopeId } = linked;
  const ref = { owner: scopeId, folder: 'endless' };
  const lab = (await workspaces.list()).find((profile) => profile.name === 'Lab')!.id;
  // The rule that refuses stands in the main process itself: each thing it names is under way
  // here once, in the vault that is to go.
  const works: { begin: () => Promise<unknown>; end: () => Promise<unknown> }[] = [
    {
      begin: () =>
        page.evaluate(
          (scopeId) => window.irori.start({ scopeId, agent: 'codex', prompt: 'hold' }),
          scopeId,
        ),
      end: () => page.evaluate((scopeId) => window.irori.cancel(scopeId), scopeId),
    },
    {
      begin: () =>
        page.evaluate(
          async ({ ref, workspaceId }) => {
            const { digest } = await window.irori.reviewRoutine(ref);
            await window.irori.runRoutine(ref, { workspaceId, digest, agents: {} });
          },
          { ref, workspaceId: lab },
        ),
      end: () => page.evaluate((ref) => window.irori.stopRoutine(ref), ref),
    },
    {
      begin: async () => {
        await page.evaluate((scopeId) => {
          const page = globalThis as unknown as { deletion: Promise<void> };
          page.deletion = window.irori.trashEntry(scopeId, 'contents/papers/spare.md');
        }, scopeId);
        await expect.poll(() => existsSync(path.join(base, 'asked'))).toBe(true);
      },
      end: async () => {
        await writeFile(path.join(base, 'go'), '');
        await page.evaluate(() => (globalThis as unknown as { deletion: Promise<void> }).deletion);
      },
    },
  ];
  for (const { begin, end } of works) {
    await begin();
    await trashLinked();
    await refusedWith('実行・Git 操作・接続が終わってから vault を削除してください。');
    await papersThere();
    await end();
  }
  expect(existsSync(shown)).toBe(false);

  // A trash that refuses leaves the vault as it was: its folder connected, its files watched.
  await trashLinked();
  await refusedWith('Fixture has no trash');
  expect(JSON.parse(await readFile(shown, 'utf8'))).not.toContain('papers');
  await papersThere();
  await page.evaluate((scopeId) => {
    const page = globalThis as unknown as { heard: number };
    page.heard = 0;
    window.irori.onEvent((event) => {
      if (event.type === 'files' && event.scopeId === scopeId) page.heard++;
    });
  }, scopeId);
  // The watcher takes a moment to start, unannounced: a change it missed is made again.
  let written = 0;
  await expect
    .poll(async () => {
      await writeFile(path.join(linkedRoot, 'outside.md'), `${++written}\n`);
      return page.evaluate(() => (globalThis as unknown as { heard: number }).heard);
    })
    .toBeGreaterThan(0);
  await rm(shown);
  await mkdir(trash);
  await trashLinked();
  await expect(trashing).toHaveCount(0);
  await expect(linkedRow).toHaveCount(0);
  await editor.getByRole('button', { name: 'キャンセル', exact: true }).click();
  expect(JSON.parse(await readFile(shown, 'utf8'))).not.toContain('papers');
  expect(existsSync(linkedRoot)).toBe(false);
  expect(existsSync(path.join(trash, 'Linked', '.irori', 'scope.json'))).toBe(true);
  expect((await readdir(papers)).sort()).toEqual(['paper.md', 'spare.md']);

  // A vault registered around the folder a workspace chose for the irori agent does not go there.
  const outer = path.join(base, 'Outer');
  const agent = path.join(outer, 'Agent');
  await mkdir(agent, { recursive: true });
  await writeFile(path.join(agent, 'AGENTS.md'), '# My irori agent\n');
  const refused = await page.evaluate(
    async ({ workspace, agent, outer }) => {
      const chosen = await window.irori.setIroriAgentFolder(workspace, agent);
      if (!chosen.chosen) throw Error('The folder was not chosen');
      const vault = await window.irori.register(outer, 'Outer', 'personal');
      const said = await window.irori.removeSpace(vault.scopeId, true).then(
        () => '',
        (error: Error) => error.message,
      );
      if (said) await window.irori.removeSpace(vault.scopeId, false);
      return said;
    },
    { workspace: lab, agent, outer },
  );
  expect(refused).toContain(await realpath(agent));
  expect(existsSync(path.join(agent, 'AGENTS.md'))).toBe(true);

  // A vault just added is taken off from the home: its tab closes first, and the
  // workspace that adding it made goes with it (ADR 107).
  const extra = path.join(base, 'Extra');
  await mkdir(extra);
  const card = names.filter({ hasText: 'Extra' });
  const way = async (name: string) => {
    await page.getByRole('button', { name: 'vault やワークスペースを追加' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  const add = async () => {
    await way('KBフォルダを開く');
    await page.getByRole('textbox', { name: 'KBフォルダ', exact: true }).fill(extra);
    await page.getByRole('button', { name: '登録して開く', exact: true }).click();
    await expect(page.locator('.brain-names strong')).toHaveText('Extra');
  };
  const tabs = page.getByRole('navigation', { name: 'ワークスペース' });
  await add();
  await expect(tabs.getByText('Extra', { exact: true })).toBeVisible();
  await toStart();
  await edit('Extra');
  await editor.getByRole('button', { name: 'Extra を一覧から外す', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Extra を一覧から外す' })
    .getByRole('button', { name: 'タブを閉じて外す', exact: true })
    .click();
  await expect(chip('Extra')).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await expect(tabs.getByText('Extra', { exact: true })).toHaveCount(0);

  // Each way of adding keeps its own name, and the ways and first field stay in place.
  await way('新しく作成');
  const ways = page.getByRole('dialog', { name: 'vault を追加' });
  await ways.getByRole('textbox', { name: 'vault の名前' }).fill('研究ノート');
  await ways.getByRole('radio', { name: '既存のフォルダ' }).click();
  const folderField = ways.getByRole('textbox', { name: 'KBフォルダ' });
  const fieldTop = async () => Math.round((await folderField.boundingBox())!.y);
  // A trial click waits for the field to stand still.
  await folderField.click({ trial: true });
  const before = await fieldTop();
  await folderField.fill(extra);
  await expect(ways.getByRole('textbox', { name: 'vault の名前' })).toHaveValue('');
  expect(await fieldTop()).toBe(before);
  await expect(ways.getByRole('radio')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(ways).toHaveCount(0);

  // An open workspace is removed from the home once its tab is closed with it.
  await add();
  await toStart();
  await page.getByRole('button', { name: 'Extra の登録を削除', exact: true }).click();
  const closing = page.getByRole('dialog', { name: 'Extra の登録を削除' });
  await closing.getByRole('button', { name: 'タブを閉じて削除', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(tabs.getByText('Extra', { exact: true })).toHaveCount(0);
  await expect(chip('Extra')).toHaveCount(1);

  // From inside a workspace, a vault irori knows shows what it is and only has to join
  // (ADR 025 D2, ADR 072 D2).
  await names.filter({ hasText: 'Lab' }).click();
  await page.getByRole('button', { name: 'vault を追加', exact: true }).first().click();
  const adding = page.getByRole('dialog', { name: 'vault を追加' });
  await adding.getByRole('textbox', { name: 'KBフォルダ', exact: true }).fill(extra);
  await expect(adding.getByRole('group', { name: 'Extra', exact: true })).toBeVisible();
  await expect(adding.getByRole('textbox', { name: 'vault の名前' })).toHaveCount(0);
  await adding.getByRole('button', { name: '開く', exact: true }).click();
  await expect(adding).toHaveCount(0);
  await expect(page.locator('.brain-names strong')).toHaveText('Extra');
  expect(
    await page.evaluate(async () => {
      const added = (await window.irori.spaces()).find((space) => space.name === 'Extra')!;
      const lab = (await window.irori.workspaces()).find((profile) => profile.name === 'Lab')!;
      return lab.scopeIds.includes(added.scopeId);
    }),
  ).toBe(true);

  // A closed group of vaults in the rail still says that one of them works, and before that,
  // that one waits for the person.
  const menuOf = async (name: string, item: string) => {
    await rail.getByRole('button', { name: new RegExp(`^${name}・AI`) }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  await menuOf('Product Lab', '新しいグループ');
  const grouping = page.getByRole('dialog', { name: '新しいグループ' });
  await grouping.getByRole('textbox', { name: 'グループ名' }).fill('研究');
  await grouping.getByRole('button', { name: '作成', exact: true }).click();
  await menuOf('Extra', '「研究」に入れる');
  const toggle = rail.getByRole('button', { name: '研究', exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const closed = rail.locator('.rail-slot', {
    has: page.getByRole('button', { name: '研究', exact: true }),
  });
  const says = async (words: string, ring: number, dot: number) => {
    await expect(closed.locator('.rail-label')).toHaveText(`研究${words}`);
    await expect(closed.locator('.rail-ring')).toHaveCount(ring);
    await expect(closed.locator('.rail-dot.waiting')).toHaveCount(dot);
  };
  const start = (scopeId: string, prompt: string) =>
    page.evaluate((input) => window.irori.start({ ...input, agent: 'codex' }), { scopeId, prompt });
  const cancel = (scopeId: string) =>
    page.evaluate((scopeId) => window.irori.cancel(scopeId), scopeId);
  const extraId = await page.evaluate(
    async () => (await window.irori.spaces()).find((space) => space.name === 'Extra')!.scopeId,
  );
  await says('', 0, 0);
  await start(product.scopeId, 'hold');
  await says('実行中', 1, 0);
  await start(extraId, 'dialog');
  await says('要対応', 0, 1);
  await page.screenshot({ path: 'test-results/irori-rail-closed-group.png' });
  await cancel(extraId);
  await says('実行中', 1, 0);
  await cancel(product.scopeId);
  await expect(closed.locator('.rail-label')).not.toContainText('実行中');
  expect(errors).toEqual([]);
  console.log('Vault settings and home UI passed.');
} finally {
  await rm(working, { force: true });
  // A run left by a failure would hold the window open behind a confirmation.
  const [first] = app.windows();
  await first?.evaluate(() => window.irori.cancel()).catch(() => {});
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
