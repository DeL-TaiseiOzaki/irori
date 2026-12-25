import { _electron as electron, expect, type Locator, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { showEveryWindowItem } from '../tests/fixtures/window-items';

// ADR 102: the vault's files, its page, the web pages, each agent column and the session
// board stand in the order the person drags them into, and nothing in them starts again.
const base = await mkdtemp(path.join(tmpdir(), 'irori columns UI '));
const root = path.join(base, 'Research');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await writeFile(
  path.join(root, 'Knowledge_Base', 'welcome.md'),
  `# Welcome\n\n${Array.from({ length: 120 }, (_, line) => `Line ${line + 1} of the note.\n`).join('\n')}`,
);
await writeFile(path.join(root, 'AGENTS.md'), '# Research\n');
const files = new FileService(path.join(base, 'device'));
await files.init();
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const space = await files.register(root, 'Research', 'personal');
await new WorkspaceService(files).save('Lab', [space.scopeId]);
await chooseJapanese(files.dataDir);
await showEveryWindowItem(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
await mkdir('test-results', { recursive: true });
const errors: string[] = [];
const launch = async () => {
  const app = await electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(String(error)));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(1400, 900),
  );
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  return { app, page };
};
/** The columns a person sees, from the left, with their edges. */
const seen = (page: Page, row = '.islands') =>
  page.locator(row).evaluate((row) =>
    [...row.querySelectorAll<HTMLElement>('[data-column]')]
      .map((pane) => {
        const { left, right } = pane.getBoundingClientRect();
        return { column: pane.dataset.column!, left, right };
      })
      .filter(({ left, right }) => right - left >= 1)
      .sort((a, b) => a.left - b.left),
  );
/** The columns stand in this order, side by side, from edge to edge of the row. */
async function stand(page: Page, ...order: string[]) {
  await expect
    .poll(async () => (await seen(page)).map(({ column }) => column).join(' '))
    .toBe(order.join(' '));
  const columns = await seen(page);
  const row = (await page.locator('.islands').boundingBox())!;
  const edges = [row.x, ...columns.flatMap(({ left, right }) => [left, right]), row.x + row.width];
  for (let at = 0; at < edges.length; at += 2)
    // A folded column leaves its handle's hairline.
    expect(Math.abs(edges[at + 1] - edges[at])).toBeLessThan(2.5);
}
const column = (page: Page, key: string) => page.locator(`.islands > [data-column="${key}"]`);
const grip = (page: Page, name: string) =>
  page.getByRole('button', { name: `${name}の列を動かす`, exact: true });
const room = async (page: Page, key: string) => (await column(page, key).boundingBox())!;
/** Holds a column by `by` and takes it over the left or right half of another, unreleased. */
async function carry(page: Page, by: Locator, to: string, side: 'left' | 'right', at?: number) {
  const box = (await by.boundingBox())!;
  const goal = await room(page, to);
  await page.mouse.move(box.x + (at ?? box.width / 2), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(goal.x + goal.width * (side === 'left' ? 0.25 : 0.75), goal.y + 200, {
    steps: 8,
  });
}
const settings = async () =>
  JSON.parse(await readFile(path.join(files.dataDir, 'device-settings.json'), 'utf8')) as {
    columnOrder: string[];
  };

let { app, page } = await launch();
try {
  await page.locator('.brain-panel').getByRole('button', { name: 'welcome', exact: true }).click();
  await expect(page.locator('.document-editor')).toContainText('Line 1 of the note.');
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await stand(page, 'files', 'page', 'main', 'sessions');
  await page.screenshot({ path: 'test-results/irori-columns-usual.png' });

  // What a column holds goes with it: the words of a draft and how far a note was read.
  const box = column(page, 'main').getByRole('textbox', { name: 'エージェントへの指示' });
  await box.fill('動かしても残る下書き');
  const editor = page.locator('.document-editor .ProseMirror');
  await editor.evaluate((node) => {
    let scroller: HTMLElement | null = node as HTMLElement;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight + 200)
      scroller = scroller.parentElement;
    scroller!.dataset.read = '';
    scroller!.scrollTop = 700;
  });
  const composerNode = await box.elementHandle();
  const editorNode = await editor.elementHandle();
  const untouched = async () => {
    await expect(box).toHaveValue('動かしても残る下書き');
    expect(await box.evaluate((node, old) => node === old, composerNode)).toBe(true);
    expect(await editor.evaluate((node, old) => node === old, editorNode)).toBe(true);
    expect(await page.locator('[data-read]').evaluate((node) => node.scrollTop)).toBeGreaterThan(
      500,
    );
  };

  // Its grip carries the agent between the files and the page: a line says where it goes.
  const widths = {
    main: (await room(page, 'main')).width,
    files: (await room(page, 'files')).width,
  };
  await carry(page, grip(page, 'エージェント'), 'page', 'left');
  await expect(page.locator('.column-drag')).toHaveText('エージェント');
  const mark = (await page.locator('.column-mark').boundingBox())!;
  expect(Math.abs(mark.x + mark.width / 2 - (await room(page, 'page')).x)).toBeLessThan(4);
  await page.screenshot({ path: 'test-results/irori-columns-drag.png' });
  await page.mouse.up();
  await stand(page, 'files', 'main', 'page', 'sessions');
  await expect(page.locator('.column-drag, .column-mark')).toHaveCount(0);
  await untouched();
  // Each keeps its width, and the page has the rest.
  expect(Math.abs((await room(page, 'main')).width - widths.main)).toBeLessThan(3);
  expect(Math.abs((await room(page, 'files')).width - widths.files)).toBeLessThan(3);
  await page.screenshot({ path: 'test-results/irori-columns-moved.png' });

  // A bar holds its column too; Escape puts it back.
  await carry(page, page.locator('.brain-header'), 'sessions', 'right', 60);
  await expect(page.locator('.column-drag')).toHaveText('ツリー');
  await page.keyboard.press('Escape');
  await expect(page.locator('.column-drag')).toHaveCount(0);
  await page.mouse.up();
  await stand(page, 'files', 'main', 'page', 'sessions');
  await carry(page, page.locator('.brain-header'), 'sessions', 'right', 60);
  await page.mouse.up();
  await stand(page, 'main', 'page', 'sessions', 'files');
  await untouched();

  // The keyboard and the menu: the grip opens the same moves.
  await grip(page, 'ツリー').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: '右へ移動' })).toBeDisabled();
  await page.getByRole('menuitem', { name: '左へ移動' }).click();
  await stand(page, 'main', 'page', 'files', 'sessions');

  // A handle moves the edge between the two columns beside it, whatever they are.
  const before = { main: await room(page, 'main'), files: await room(page, 'files') };
  const edge = before.files.x - 0.5;
  await page.mouse.move(edge, 500);
  await page.mouse.down();
  await page.mouse.move(edge - 60, 500, { steps: 6 });
  await page.mouse.up();
  expect(Math.abs((await room(page, 'files')).width - before.files.width - 60)).toBeLessThan(4);
  expect(Math.abs((await room(page, 'main')).width - before.main.width)).toBeLessThan(2);

  // Folded and brought back, the files return where they stood, as wide as they were.
  const files60 = (await room(page, 'files')).width;
  await page.keyboard.press('ControlOrMeta+Shift+KeyE');
  await stand(page, 'main', 'page', 'sessions');
  await page.keyboard.press('ControlOrMeta+Shift+KeyE');
  await stand(page, 'main', 'page', 'files', 'sessions');
  expect(Math.abs((await room(page, 'files')).width - files60)).toBeLessThan(3);
  await untouched();

  // The page folds away and comes back in its place; its room goes to the agent.
  await page.keyboard.press('ControlOrMeta+Shift+KeyP');
  await stand(page, 'main', 'files', 'sessions');
  await page.keyboard.press('ControlOrMeta+Shift+KeyP');
  await stand(page, 'main', 'page', 'files', 'sessions');
  await untouched();

  // A second conversation opens beside the first, and either goes across the page.
  await column(page, 'main').getByRole('button', { name: '列を追加' }).click();
  await stand(page, 'main', '2', 'page', 'files', 'sessions');
  await carry(page, grip(page, 'エージェント 2'), 'files', 'left');
  await page.mouse.up();
  await stand(page, 'main', 'page', '2', 'files', 'sessions');
  await page.screenshot({ path: 'test-results/irori-columns-agents.png' });
  // In a window too narrow for them all, the files fold away rather than squeeze the rest,
  // and come back with the room.
  const resize = (width: number) =>
    app.evaluate(
      ({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900),
      width,
    );
  await resize(1280);
  await stand(page, 'main', 'page', '2', 'sessions');
  for (const [key, least] of Object.entries({ main: 280, page: 360, 2: 280, sessions: 176 }))
    expect((await room(page, key)).width).toBeGreaterThan(least - 1);
  await resize(1400);
  await stand(page, 'main', 'page', '2', 'files', 'sessions');
  // The first closes: the other goes on under its name, where it stands.
  await column(page, '2').getByRole('button', { name: 'この列を閉じる' }).click();
  await stand(page, 'main', 'page', 'files', 'sessions');

  // The web pages stand beside the page in a column of their own.
  await page.keyboard.press('ControlOrMeta+Shift+KeyE');
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: 'Web ページ', exact: true })
    .click();
  await stand(page, 'main', 'page', 'web', 'sessions');
  await expect(page.getByRole('region', { name: 'Web ページ' })).toBeVisible();
  await page.screenshot({ path: 'test-results/irori-columns-web.png' });
  await carry(page, grip(page, 'Web'), 'main', 'left');
  await page.mouse.up();
  await stand(page, 'web', 'main', 'page', 'sessions');
  await untouched();

  // The order is the device's.
  await expect
    .poll(async () => (await settings()).columnOrder.filter((key) => key !== '2'))
    .toEqual(['web', 'main', 'page', 'files', 'sessions']);
} catch (error) {
  await page.screenshot({ path: 'test-results/irori-columns-failed.png' }).catch(() => {});
  throw error;
} finally {
  await app.close();
}

({ app, page } = await launch());
try {
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  await expect
    .poll(async () =>
      (await seen(page)).map((item) => item.column).filter((key) => key !== 'files'),
    )
    .toEqual(['main', 'page', 'sessions']);
  await grip(page, 'ページ').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '列の並びを元に戻す' }).click();
  await expect
    .poll(async () =>
      (await seen(page)).map((item) => item.column).filter((key) => key !== 'files'),
    )
    .toEqual(['page', 'main', 'sessions']);
  await expect.poll(async () => (await settings()).columnOrder).toEqual([]);

  // irori mode follows the same order: its main part on one side, the agents on the other.
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: 'irori mode', exact: true })
    .click();
  const yours = async (...order: string[]) =>
    expect
      .poll(async () => (await seen(page, '.overview-panes')).map((item) => item.column))
      .toEqual(order);
  await yours('page', 'main', 'sessions');
  // The zoom into irori mode scales everything in it: a place read meanwhile is not where
  // the pointer would find it.
  await expect(page.locator('.overview')).not.toHaveClass(/level-return/);
  await page.screenshot({ path: 'test-results/irori-columns-mode-usual.png' });
  const part = page.locator('.overview-panes > [data-column="page"]');
  const partRoom = () => part.evaluate((node) => (node as HTMLElement).offsetWidth);
  const partWidth = await partRoom();
  const yourGrip = page.locator('.overview-panes').getByRole('button', {
    name: 'エージェントの列を動かす',
    exact: true,
  });
  const from = (await yourGrip.boundingBox())!;
  const goal = (await part.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(goal.x + 100, goal.y + 200, { steps: 8 });
  await expect(page.locator('.column-mark')).toBeVisible();
  await page.screenshot({ path: 'test-results/irori-columns-mode-drag.png' });
  await page.mouse.up();
  await yours('main', 'sessions', 'page');
  expect(Math.abs((await partRoom()) - partWidth)).toBeLessThan(3);
  await page.screenshot({ path: 'test-results/irori-columns-mode-moved.png' });
  // The main part's menu calls it what irori mode does, and takes it back.
  await page.getByRole('button', { name: 'メインの列を動かす', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '左へ移動' }).click();
  await yours('page', 'main', 'sessions');
} finally {
  await app.close();
}
if (errors.length) throw Error(errors.join('\n'));
console.log(
  'Columns UI smoke passed: every column dragged and moved by keyboard, nothing in them restarted, order kept',
);
