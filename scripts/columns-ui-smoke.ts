import { _electron as electron, type Locator, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { showEveryWindowItem } from '../tests/fixtures/window-items';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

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
// The page shown in the web column, from this device.
const site = http.createServer((_, response) => {
  response.setHeader('content-type', 'text/html; charset=utf-8');
  response.end('<!doctype html><title>Beside the page</title><p>Beside the page</p>');
});
await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
const errors: string[] = [];
const launch = async () => {
  const app = await electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      ...holdingRequests,
      '.',
    ],
    env,
  });
  const page = await firstWindow(app);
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
    .poll(async () => {
      const columns = await seen(page);
      const row = (await page.locator('.islands').boundingBox())!;
      const edges = [
        row.x,
        ...columns.flatMap(({ left, right }) => [left, right]),
        row.x + row.width,
      ];
      const gaps = edges.flatMap((edge, at) => (at % 2 ? [Math.abs(edge - edges[at - 1])] : []));
      return {
        order: columns.map(({ column }) => column).join(' '),
        // A folded column leaves its handle's hairline.
        gaps: gaps.filter((gap) => gap >= 2.5),
      };
    })
    .toEqual({ order: order.join(' '), gaps: [] });
}
const column = (page: Page, key: string) => page.locator(`.islands > [data-column="${key}"]`);
const grip = (page: Page, name: string) =>
  page.getByRole('button', { name: `${name}の列を動かす`, exact: true });
const room = async (page: Page, key: string) => (await column(page, key).boundingBox())!;
/** A column comes to stand this wide, to less than `within` pixels. */
const wide = (page: Page, key: string, width: number, within: number) =>
  expect
    .poll(async () => Math.abs((await room(page, key)).width - width), {
      message: `The column ${key} is not ${width} px wide.`,
    })
    .toBeLessThan(within);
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
const requests = windowRequests(() => app);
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
  await expect
    .poll(async () => {
      const mark = (await page.locator('.column-mark').boundingBox())!;
      return Math.abs(mark.x + mark.width / 2 - (await room(page, 'page')).x);
    })
    .toBeLessThan(4);
  await page.screenshot({ path: 'test-results/irori-columns-drag.png' });
  await page.mouse.up();
  await stand(page, 'files', 'main', 'page', 'sessions');
  await expect(page.locator('.column-drag, .column-mark')).toHaveCount(0);
  await untouched();
  // Each keeps its width, and the page has the rest.
  await wide(page, 'main', widths.main, 3);
  await wide(page, 'files', widths.files, 3);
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
  await wide(page, 'files', before.files.width + 60, 4);
  await wide(page, 'main', before.main.width, 2);

  // Folded and brought back, the files return where they stood, as wide as they were.
  const files60 = (await room(page, 'files')).width;
  await page.keyboard.press('ControlOrMeta+Shift+KeyE');
  await stand(page, 'main', 'page', 'sessions');
  await page.keyboard.press('ControlOrMeta+Shift+KeyE');
  await stand(page, 'main', 'page', 'files', 'sessions');
  await wide(page, 'files', files60, 3);
  await untouched();

  // The page folds away, out of the keyboard's reach, and comes back in its place; its room
  // goes to the agent.
  await page.keyboard.press('ControlOrMeta+Shift+KeyP');
  await stand(page, 'main', 'files', 'sessions');
  await expect(page.locator('#editor-main')).toHaveAttribute('inert', '');
  await page.keyboard.press('ControlOrMeta+Shift+KeyP');
  await stand(page, 'main', 'page', 'files', 'sessions');
  await untouched();

  // A second press takes the first back though the page, before it folds, still saves what was
  // written on it. The press of the files' key after the two shows where they left the row.
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(`ControlOrMeta+Shift+Key${key}`);
  };
  // The page takes a click once the window has heard that it is back.
  await expect(page.locator('#editor-main')).not.toHaveAttribute('inert');
  await editor.getByText('Line 32 of the note.', { exact: true }).click();
  await requests.hold('save');
  await page.keyboard.insertText('Mine. ');
  await press('P');
  await requests.waiting(1);
  await press('P');
  await requests.release();
  await expect(page.locator('.stage-actions .save-state')).toHaveText('保存済み');
  await press('E');
  await stand(page, 'main', 'page', 'sessions');
  await press('E');
  await stand(page, 'main', 'page', 'files', 'sessions');
  // So it does with no wait at all between them.
  await press('E', 'E', 'P');
  await stand(page, 'main', 'files', 'sessions');
  await press('P');
  await stand(page, 'main', 'page', 'files', 'sessions');
  await press('P', 'P', 'E');
  await stand(page, 'main', 'page', 'sessions');
  await press('E');
  await stand(page, 'main', 'page', 'files', 'sessions');
  await untouched();

  // A second conversation opens beside the first.
  await column(page, 'main').getByRole('button', { name: '列を追加' }).click();
  await stand(page, 'main', '2', 'page', 'files', 'sessions');
  await page.screenshot({ path: 'test-results/irori-columns-agents.png' });
  // In a window too narrow for them all, the files fold away rather than squeeze the rest,
  // and come back with the room; the others go on as they were.
  const resize = (width: number) =>
    app.evaluate(
      ({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900),
      width,
    );
  await resize(1280);
  await stand(page, 'main', '2', 'page', 'sessions');
  await resize(1400);
  await stand(page, 'main', '2', 'page', 'files', 'sessions');
  await untouched();

  // The web pages stand beside the page in a column of their own.
  await column(page, '2').getByRole('button', { name: 'この列を閉じる' }).click();
  await stand(page, 'main', 'page', 'files', 'sessions');
  await page.keyboard.press('ControlOrMeta+Shift+KeyE');
  const web = page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: 'Web ページ', exact: true });
  // Without room for both they take the page's place, and give it back when they close, or
  // when the page is asked for. A page the person folded stays away (ADR 102 D5).
  await resize(1000);
  await stand(page, 'main', 'page', 'sessions');
  await web.click();
  await stand(page, 'main', 'web', 'sessions');
  await web.click();
  await stand(page, 'main', 'page', 'sessions');
  await web.click();
  await stand(page, 'main', 'web', 'sessions');
  await press('P');
  await stand(page, 'main', 'page', 'sessions');
  await press('P');
  // The files are folded too: the handles of both leave more than the hairline `stand` allows.
  const shown = async () => (await seen(page)).map((item) => item.column);
  await expect.poll(shown).toEqual(['main', 'sessions']);
  await web.click();
  await expect.poll(shown).toEqual(['main', 'web', 'sessions']);
  await web.click();
  await expect.poll(shown).toEqual(['main', 'sessions']);
  await press('P');
  await stand(page, 'main', 'page', 'sessions');
  await untouched();
  await resize(1400);
  await web.click();
  await stand(page, 'main', 'page', 'web', 'sessions');
  await expect(page.getByRole('region', { name: 'Web ページ' })).toBeVisible();
  const inWeb = (script: string) =>
    app.evaluate(
      ({ webContents }, script) =>
        webContents
          .getAllWebContents()
          .find((item) => item.getType() === 'webview')
          ?.executeJavaScript(script) as Promise<unknown> | undefined,
      script,
    );
  const address = page.getByRole('textbox', { name: 'アドレスまたは検索' });
  await address.fill(`127.0.0.1:${(site.address() as AddressInfo).port}`);
  await address.press('Enter');
  await expect.poll(() => inWeb('document.title')).toBe('Beside the page');
  await page.screenshot({ path: 'test-results/irori-columns-web.png' });
  // Its column carried elsewhere, the page in it is still the one that was loaded.
  await inWeb('window.stayed = true');
  await carry(page, grip(page, 'Web'), 'main', 'left');
  await page.mouse.up();
  await stand(page, 'web', 'main', 'page', 'sessions');
  expect(await inWeb('window.stayed')).toBe(true);
  await untouched();

  // The order is the device's: written there before the restart that reads it.
  await expect
    .poll(async () => (await settings()).columnOrder.filter((key) => key !== '2'))
    .toEqual(['web', 'main', 'page', 'files', 'sessions']);

  // A Windows contrast theme drops the box shadow that shows the focus: a field, the frame
  // of a field set in one and the edge between two files show an outline instead (#1007).
  await page.getByRole('button', { name: '横に並べて開く' }).click();
  const between = page.getByRole('separator', { name: '列の幅' });
  await expect(page.locator('.stage-column').first()).toContainText('Line 1 of the note.');
  await page.emulateMedia({ forcedColors: 'active' });
  const outline = (shown: Locator) =>
    shown.evaluate((node) => {
      const { outlineStyle, outlineWidth } = getComputedStyle(node);
      return `${outlineStyle} ${outlineWidth}`;
    });
  const focused: Record<string, string> = {};
  for (const [name, takes, shows] of [
    ['a field', address, address],
    ['a framed field', box, column(page, 'main').locator('.composer-box')],
  ] as const) {
    await takes.focus();
    await expect(takes).toBeFocused();
    focused[name] = await outline(shows);
  }
  // An edge shows its focus to the keyboard alone: the keys leave it and come back.
  await between.focus();
  await page.keyboard.press('Tab');
  await expect(between).not.toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(between).toBeFocused();
  focused['the edge'] = await outline(between);
  await page.screenshot({ path: 'test-results/irori-columns-forced-colors.png' });
  expect(focused).toEqual({
    'a field': 'solid 2px',
    'a framed field': 'solid 2px',
    'the edge': 'solid 2px',
  });
} catch (error) {
  await page.screenshot({ path: 'test-results/irori-columns-failed.png' }).catch(() => {});
  throw error;
} finally {
  await quit(app);
  site.close();
  site.closeAllConnections();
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
  await expect.poll(async () => Math.abs((await partRoom()) - partWidth)).toBeLessThan(3);
  await page.screenshot({ path: 'test-results/irori-columns-mode-moved.png' });
  // The main part's menu calls it what irori mode does, and takes it back.
  await page.getByRole('button', { name: 'メインの列を動かす', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '左へ移動' }).click();
  await yours('page', 'main', 'sessions');
} finally {
  await quit(app);
}
if (errors.length) throw Error(errors.join('\n'));
console.log(
  'Columns UI smoke passed: every column dragged and moved by keyboard, nothing in them restarted, order kept',
);
