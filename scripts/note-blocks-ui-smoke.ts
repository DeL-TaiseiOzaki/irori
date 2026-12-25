import { _electron as electron, expect, type Locator } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// A note's blocks while they are moved, and while another program writes in the same note:
// what a menu or a box over the page does goes to the block it was opened on, and a dragged
// block lands where its line is. No provider or model process is started.
const base = await mkdtemp(path.join(tmpdir(), 'irori note blocks UI '));
const root = path.join(base, 'Knowledge');
await mkdir(root, { recursive: true });
const files = new FileService(path.join(base, 'device'));
await files.init();
await files.register(root, 'ブロックのKB', 'personal');

const toggleOf = (title: string, ...inside: string[]) =>
  [
    '<details>',
    `<summary>${title}</summary>`,
    '',
    ...inside.flatMap((it) => [it, '']),
    '</details>',
  ].join('\n');
const page = (...blocks: string[]) => `${blocks.join('\n\n')}\n`;
const notes: Record<string, string> = {
  menu: page('Alpha', 'Beta', 'Gamma', '> [!TIP]\n> Advice', 'Omega'),
  grip: page('Alpha', 'Beta', 'Gamma'),
  boxes: page('Top line', 'The sum is $x+1$ here.', 'Link this word now.', 'Last line'),
  drops: page('One', 'Two', toggleOf('Title', 'Inside'), 'Four', 'Five'),
  open: page('One', toggleOf('Title', 'Inside'), 'After', '> A quote', '- first\n- second', 'Five'),
  items: page('- one\n- two\n  - inner\n  - other\n- three', 'After', 'Moved'),
  over: page(
    'Moved',
    '```js\nconst a = 1;\nconst b = 2;\n```',
    '$$\na^2\n$$',
    '![chart.html](chart.html)',
    'End',
  ),
  picture: page('![red](red.svg)', 'Middle', '![chart.html](chart.html)', 'End'),
  // A page of lines for each kind added at the window's bottom.
  ...Object.fromEntries(
    ['math', 'html', 'code', 'image', 'mermaid', 'table'].map((kind) => [
      `bottom-${kind}`,
      page(...Array.from({ length: 24 }, (_, n) => `Line ${n + 1}`)),
    ]),
  ),
  fold: page('Words here', toggleOf('Kept', 'Inside'), toggleOf('Other', 'More inside')),
  keys: page('Alpha', 'Beta', 'Gamma'),
  table: page('| a | b |\n| - | - |\n| 1 | 2 |', 'After'),
  other: page('Another note'),
};
for (const [name, text] of Object.entries(notes))
  await writeFile(path.join(root, `${name}.md`), text);
await writeFile(
  path.join(root, 'red.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect width="200" height="60" fill="#c33"/></svg>\n',
);
await writeFile(
  path.join(root, 'chart.html'),
  '<!doctype html><style>div{height:260px}</style><div><button onclick="this.textContent=\'Pressed\'">Press</button></div>',
);
// More page files than the list reads, and one past them.
await mkdir(path.join(root, 'many/deep'), { recursive: true });
await Promise.all(
  Array.from({ length: 510 }, (_, n) =>
    writeFile(path.join(root, `many/page-${n}.html`), '<!doctype html><p>A page</p>'),
  ),
);
await writeFile(path.join(root, 'many/deep/hidden.html'), '<!doctype html><p>Hidden</p>');
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '.'],
  env,
});
const errors: string[] = [];
const checks: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  const window = await app.firstWindow();
  const { keyboard, mouse } = window;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  window.on('pageerror', (error) => errors.push(String(error)));
  window.setDefaultTimeout(8000);
  await window.getByRole('checkbox', { name: /ブロックのKB/ }).check();
  await window.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  const editor = window.locator('.ProseMirror');
  const line = window.locator('.crepe-drop-cursor');
  const text = (words: string) => editor.locator('p', { hasText: words });
  const open = async (name: string) => {
    await window.locator('.brain-panel').getByRole('button', { name, exact: true }).click();
    await expect(window.locator('.crumbs')).toContainText(name);
  };
  const disk = (name: string) => readFile(path.join(root, `${name}.md`), 'utf8');
  const saved = (name: string, text: string) => expect.poll(() => disk(name)).toBe(text);
  const outside = (name: string, text: string) => writeFile(path.join(root, `${name}.md`), text);
  const step = async (name: string, run: () => Promise<void>) => {
    await run();
    checks.push(name);
  };
  const handle = window.getByRole('button', { name: 'ブロックのメニュー', exact: true });
  /** The middle of the grip beside a block. */
  const grip = async (block: Locator) => {
    await window.waitForTimeout(250);
    const box = (await block.boundingBox())!;
    await mouse.move(box.x + 60, box.y + box.height / 2 + 2);
    await mouse.move(box.x + 50, box.y + box.height / 2);
    await expect
      .poll(async () => {
        const at = await handle.boundingBox();
        return !!at && at.y + at.height > box.y - 4 && at.y < box.y + box.height;
      })
      .toBe(true);
    await window.waitForTimeout(250);
    const at = (await handle.boundingBox())!;
    return { x: at.x + at.width / 2, y: at.y + at.height / 2 };
  };
  /** Takes a block by its grip to a place, and leaves it held there. */
  const take = async (from: { x: number; y: number }, x: number, y: number) => {
    await mouse.move(from.x, from.y);
    await mouse.down();
    await mouse.move(from.x + 20, from.y + 6, { steps: 3 });
    await mouse.move(x, y + 24, { steps: 5 });
    await mouse.move(x, y, { steps: 5 });
    await window.waitForTimeout(80);
  };
  const box = async (block: Locator) => (await block.boundingBox())!;

  await step('A block menu acts on the block it was opened on', async () => {
    await open('menu');
    await text('Beta').hover();
    await handle.click();
    await expect(window.getByRole('menuitem', { name: /削除/ })).toBeVisible();
    await outside('menu', `First\n\nSecond\n\n${notes.menu}`);
    await expect(editor).toContainText('Second');
    await window.getByRole('menuitem', { name: /削除/ }).click();
    await saved('menu', `First\n\nSecond\n\n${notes.menu.replace('Beta\n\n', '')}`);
  });
  await step('A block menu does nothing when its block is gone', async () => {
    await text('Gamma').hover();
    await handle.click();
    await expect(window.getByRole('menuitem', { name: /複製/ })).toBeVisible();
    const without = notes.menu.replace('Beta\n\nGamma\n\n', '');
    await outside('menu', without);
    await expect(editor).not.toContainText('Gamma');
    await window.getByRole('menuitem', { name: /複製/ }).click();
    await expect(window.getByRole('menuitem')).toHaveCount(0);
    await window.waitForTimeout(1500);
    expect(await disk('menu')).toBe(without);
  });
  await step("A callout's kinds act on the callout they were opened on", async () => {
    await window.getByRole('button', { name: 'コールアウト: ヒント' }).click();
    const kinds = window.getByRole('menuitem', { name: '注意' });
    await expect(kinds).toBeVisible();
    await outside('menu', `Before\n\n${await disk('menu')}`);
    await expect(editor).toContainText('Before');
    await kinds.click();
    await expect.poll(() => disk('menu')).toContain('> [!WARNING]\n> Advice');
  });
  await step('A grip no longer beside its block is not there to press', async () => {
    await open('grip');
    const at = await grip(text('Beta'));
    await mouse.move(at.x, at.y);
    await outside('grip', `Zero\n\n${notes.grip}`);
    await expect(editor).toContainText('Zero');
    await expect(handle).toBeHidden();
  });

  const sum = window.getByRole('dialog', { name: '数式' }).getByRole('textbox');
  await step("A formula's box writes to its formula, moved meanwhile", async () => {
    await open('boxes');
    await editor.locator('.math-inline').click();
    await expect(sum).toBeFocused();
    await keyboard.type('+2');
    await outside('boxes', `Added\n\n${notes.boxes}`);
    await expect(editor).toContainText('Added');
    await keyboard.press('Enter');
    await saved('boxes', `Added\n\n${notes.boxes.replace('x+1', 'x+1+2')}`);
  });
  await step('A formula taken away leaves its box open with what was typed', async () => {
    await editor.locator('.math-inline').click();
    await expect(sum).toBeFocused();
    await keyboard.type('+3');
    const gone = notes.boxes.replace('The sum is $x+1$ here.', 'It was taken out.');
    await outside('boxes', gone);
    await expect(editor).toContainText('It was taken out.');
    await keyboard.press('Enter');
    await expect(sum).toHaveValue('x+1+2+3');
    await expect(window.getByRole('dialog', { name: '数式' }).getByRole('status')).toBeVisible();
    await window.screenshot({ path: 'test-results/note-blocks-formula-gone.png' });
    await text('Top line').click();
    await expect(sum).toHaveValue('x+1+2+3');
    await sum.focus();
    await keyboard.press('Escape');
    await expect(sum).toHaveCount(0);
    await expect(editor).toBeFocused();
    expect(await disk('boxes')).toBe(gone);
  });
  await step('Words taken away leave the link box open with what was typed', async () => {
    await editor.getByText('Link this word now.').dblclick({ position: { x: 60, y: 14 } });
    await window.locator('.milkdown-toolbar [data-toolbar-item="link"]').click();
    const address = window.getByRole('combobox', { name: 'リンク先' });
    await expect(address).toBeFocused();
    await keyboard.type('https://example.com/kept');
    const gone = page('Top line', 'It was taken out.', 'Last line');
    await outside('boxes', gone);
    await expect(editor).not.toContainText('Link this');
    await keyboard.press('Enter');
    await window.waitForTimeout(300);
    await expect(address).toHaveValue('https://example.com/kept');
    await window.screenshot({ path: 'test-results/note-blocks-link-gone.png' });
    await keyboard.press('Escape');
    await expect(address).toHaveCount(0);
    expect(await disk('boxes')).toBe(gone);
  });

  await step('A block lands where its line is after a drag given up and a fold', async () => {
    await open('drops');
    const from = await grip(text('One'));
    const four = await box(text('Four'));
    await take(from, four.x + 300, four.y + four.height - 4);
    await expect(line).toBeVisible();
    const tree = (await window.locator('.brain-panel').boundingBox())!;
    await mouse.move(tree.x + 60, tree.y + 20, { steps: 6 });
    await mouse.up();
    await window.waitForTimeout(300);
    expect(await disk('drops')).toBe(notes.drops);
    await editor.locator('.fold-toggle').click();
    await expect(editor.getByText('Inside')).toBeVisible();
    const again = await grip(text('One'));
    const now = await box(text('Four'));
    await take(again, now.x + 300, now.y + now.height - 4);
    const shown = await box(line);
    expect(Math.abs(shown.y - (now.y + now.height))).toBeLessThan(6);
    await mouse.up();
    await saved('drops', page('Two', toggleOf('Title', 'Inside'), 'Four', 'One', 'Five'));
  });

  await step('Beside a container a block lands between the blocks around it', async () => {
    await open('open');
    await editor.locator('.fold-toggle').click();
    await expect(editor.getByText('Inside')).toBeVisible();
    const from = await grip(text('Five'));
    const target = await box(text('After'));
    await take(from, target.x + target.width * 0.9, target.y + 3);
    expect(Math.abs((await box(line)).x - target.x)).toBeLessThan(3);
    await mouse.up();
    await saved(
      'open',
      page('One', toggleOf('Title', 'Inside'), 'Five', 'After', '> A quote', '- first\n- second'),
    );
    await keyboard.press('ControlOrMeta+z');
    await saved('open', notes.open);
  });
  await step('Over what a toggle holds a block lands in it', async () => {
    const from = await grip(text('Five'));
    const target = await box(editor.getByText('Inside'));
    await take(from, target.x + 200, target.y + target.height - 5);
    await mouse.up();
    await saved(
      'open',
      page('One', toggleOf('Title', 'Inside', 'Five'), 'After', '> A quote', '- first\n- second'),
    );
    await keyboard.press('ControlOrMeta+z');
    await saved('open', notes.open);
  });

  await step('An item goes up and down its own list, and a block goes in no item', async () => {
    await open('items');
    const item = (words: string) =>
      editor.locator('.milkdown-list-item-block').filter({ hasText: words }).last();
    // Straight up by the grip.
    let from = await grip(item('other'));
    let target = await box(item('inner'));
    await take(from, from.x, target.y + 4);
    await mouse.up();
    await saved('items', notes.items.replace('  - inner\n  - other', '  - other\n  - inner'));
    await keyboard.press('ControlOrMeta+z');
    await saved('items', notes.items);
    from = await grip(item('three'));
    target = await box(item('one'));
    await take(from, from.x, target.y + 4);
    await mouse.up();
    await saved('items', notes.items.replace('\n- three', '').replace('- one', '- three\n- one'));
    await keyboard.press('ControlOrMeta+z');
    await saved('items', notes.items);
    // Toward the right end of the list's last line.
    from = await grip(text('Moved'));
    target = await box(item('three'));
    await take(from, target.x + target.width * 0.9, target.y + target.height - 4);
    await mouse.up();
    await saved(
      'items',
      notes.items.replace('\n\nMoved', '').replace('- three', '- three\n\nMoved'),
    );
    await keyboard.press('ControlOrMeta+z');
    await saved('items', notes.items);
  });
  for (const [name, selector] of [
    ['code', '.milkdown-code-block'],
    ['a formula', '.math-block'],
    ['a web page', '.page-block'],
  ])
    await step(`Over ${name} a block lands beside it, and nothing is written into it`, async () => {
      await open('over');
      await expect(editor.locator('.page-block iframe')).toBeVisible();
      const [, js, sums, html, end] = notes.over.trimEnd().split(/\n\n(?!const)/);
      const from = await grip(text('Moved'));
      const target = await box(editor.locator(selector));
      await take(from, target.x + target.width / 2, target.y + target.height * 0.8);
      await expect(line).toBeVisible();
      await mouse.up();
      const blocks = [js, sums, html, end];
      blocks.splice(['code', 'a formula', 'a web page'].indexOf(name) + 1, 0, 'Moved');
      await saved('over', page(...blocks));
      await expect(line).toBeHidden();
      await keyboard.press('ControlOrMeta+z');
      await saved('over', notes.over);
    });

  await step('A page takes presses again after a picture was dragged past a line', async () => {
    await open('picture');
    const frame = editor.locator('.page-block iframe');
    await expect(frame).toBeVisible();
    const picture = editor.locator('.milkdown-image-block img');
    await expect(picture).toBeVisible();
    await window.waitForTimeout(500);
    const from = await box(picture);
    const middle = await box(text('Middle'));
    await take({ x: from.x + 40, y: from.y + 20 }, middle.x + 80, middle.y + middle.height - 3);
    await mouse.up();
    await saved('picture', page('Middle', '![red](red.svg)', '![chart.html](chart.html)', 'End'));
    await window.waitForTimeout(300);
    await expect(frame).toHaveCSS('pointer-events', 'auto');
    const at = await box(frame);
    await mouse.click(at.x + 30, at.y + 20);
    await expect(
      editor.locator('.page-block').frameLocator('iframe').getByRole('button'),
    ).toHaveText('Pressed');
  });

  const inSight = (block: Locator) =>
    block.evaluate((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      const view = element.closest('.document-scroll')!.getBoundingClientRect();
      return top >= view.top - 1 && bottom <= view.bottom + 1;
    });
  const nearBottom = async () => {
    const lines = editor.locator('p', { hasText: /^Line/ });
    const view = await box(window.locator('.document-scroll').first());
    for (let n = 0; ; n++) {
      const at = await lines.nth(n).boundingBox();
      if (!at || at.y + 2 * at.height > view.y + view.height - 24) return lines.nth(n - 1);
    }
  };
  for (const [query, option, selector] of [
    ['/math', '数式', '.math-block .math-source'],
    ['/html', 'HTML', '.page-block'],
    ['/code', 'コード', '.milkdown-code-block'],
    ['/image', '画像', '.milkdown-image-block'],
    ['/mermaid', '図', '.milkdown-code-block'],
    ['/table', '表', '.milkdown-table-block'],
  ])
    await step(`What ${query} adds at the window's bottom is in sight`, async () => {
      await open(`bottom-${query.slice(1)}`);
      await expect(editor).toContainText('Line 24');
      await (await nearBottom()).click();
      await keyboard.press('End');
      await keyboard.press('Enter');
      await keyboard.type(query);
      await expect(window.getByRole('option', { name: option, exact: true })).toBeVisible();
      await keyboard.press('Enter');
      if (query === '/html') {
        await expect(window.getByRole('option', { name: /chart/ })).toBeVisible();
        await keyboard.press('Enter');
        await expect(editor.locator('.page-block iframe')).toBeVisible();
      }
      await expect(editor.locator(selector)).toBeVisible();
      await window.waitForTimeout(1200);
      expect(await inSight(editor.locator(selector))).toBe(true);
    });

  await step('A list that leaves page files out says so', async () => {
    await open('other');
    await editor.locator('p').first().click();
    await keyboard.press('End');
    await keyboard.press('Enter');
    await keyboard.type('/html');
    await expect(window.getByRole('option', { name: 'HTML', exact: true })).toBeVisible();
    await keyboard.press('Enter');
    const rest = window.locator('.suggest-foot');
    await expect(rest).toHaveText('探していないフォルダーがあります');
    await window.screenshot({ path: 'test-results/note-blocks-pages.png' });
    await keyboard.type('hidden');
    await expect(window.getByRole('option')).toHaveText(['HTML ファイルがありません']);
    await expect(rest).toBeVisible();
    await keyboard.press('Escape');
    await keyboard.press('ControlOrMeta+z');
    await saved('other', notes.other);
  });
  await step('A toggle opened is open when the note is on show again', async () => {
    await open('fold');
    const toggles = editor.locator('.toggle .fold-toggle');
    await toggles.last().click();
    await expect(editor.getByText('More inside')).toBeVisible();
    await open('other');
    await expect(editor).toContainText('Another note');
    await outside('fold', `Written above\n\n${notes.fold}`);
    await open('fold');
    await expect(editor).toContainText('Written above');
    await expect(editor.getByText('More inside')).toBeVisible();
    await expect(editor.locator('.toggle').first().getByText('Inside')).toBeHidden();
    expect(await disk('fold')).toBe(`Written above\n\n${notes.fold}`);
  });
  await step('Each block key is one undo', async () => {
    await open('keys');
    await text('Beta').click();
    await keyboard.press('Alt+ArrowUp');
    await keyboard.press('ControlOrMeta+d');
    await saved('keys', page('Beta', 'Beta', 'Alpha', 'Gamma'));
    await keyboard.press('ControlOrMeta+z');
    await saved('keys', page('Beta', 'Alpha', 'Gamma'));
    await keyboard.press('ControlOrMeta+z');
    await saved('keys', notes.keys);
  });
  await step('Tab in the last cell adds a row', async () => {
    await open('table');
    await editor.locator('td', { hasText: '2' }).click();
    await keyboard.press('Tab');
    await keyboard.type('3');
    await keyboard.press('Tab');
    await keyboard.type('4');
    await expect.poll(() => disk('table')).toMatch(/\| 1 +\| 2 +\|\n\| 3 +\| 4 +\|\n\nAfter/);
  });
  await step('The grip does not stay at the old height after a drop', async () => {
    await open('keys');
    const from = await grip(text('Gamma'));
    const alpha = await box(text('Alpha'));
    await take(from, alpha.x + 200, alpha.y + 3);
    await mouse.up();
    await saved('keys', page('Gamma', 'Alpha', 'Beta'));
    await window.waitForTimeout(600);
    await expect(handle).toBeHidden();
    await text('Beta').hover();
    await expect(handle).toBeVisible();
  });
  await step('The same word selected again shows the toolbar', async () => {
    await open('fold');
    const toolbar = window.locator('.milkdown-toolbar');
    const word = editor.locator('p', { hasText: 'Words here' });
    await word.dblclick({ position: { x: 20, y: 14 } });
    await expect(toolbar).toHaveAttribute('data-show', 'true');
    await open('other');
    await expect(editor).toContainText('Another note');
    await window.waitForTimeout(800);
    await open('fold');
    await expect(editor).toContainText('Words here');
    await window.waitForTimeout(1200);
    await word.dblclick({ position: { x: 20, y: 14 } });
    await window.waitForTimeout(700);
    await expect(toolbar).toHaveAttribute('data-show', 'true');
  });

  expect(errors).toEqual([]);
  await writeFile(
    'test-results/note-blocks-ui-smoke.json',
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(`Note blocks UI checks passed: ${checks.length}.`);
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
