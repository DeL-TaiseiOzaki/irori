import { _electron as electron, type Locator } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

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
    '| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| 3   | 4   |',
    '![chart.html](chart.html)',
    'End',
  ),
  picture: page('![red](red.svg)', 'Middle', '![chart.html](chart.html)', 'End'),
  // A page of lines for each kind added at the window's bottom.
  ...Object.fromEntries(
    ['math', 'html', 'code', 'image', 'mermaid', 'table'].map((kind) => [
      `bottom-${kind}`,
      page(`A note for ${kind}`, ...Array.from({ length: 24 }, (_, n) => `Line ${n + 1}`)),
    ]),
  ),
  fold: page('Words here', toggleOf('Kept', 'Inside'), toggleOf('Other', 'More inside')),
  keys: page('Alpha', 'Beta', 'Gamma'),
  turn: page('Alpha', 'Beta', 'Gamma'),
  add: page('Alpha', 'Beta', 'Gamma'),
  rule: page('Above', '---', 'Below'),
  ime: page('Words'),
  table: page('| a | b |\n| - | - |\n| 1 | 2 |', 'After'),
  other: page('Another note'),
};
for (const [name, text] of Object.entries(notes))
  await writeFile(path.join(root, `${name}.md`), text);
await writeFile(
  path.join(root, 'red.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect width="200" height="60" fill="#c33"/></svg>\n',
);
const chartHeight = 260;
await writeFile(
  path.join(root, 'chart.html'),
  `<!doctype html><style>body{margin:0}div{height:${chartHeight}px}</style><div><button onclick="this.textContent='Pressed'">Press</button></div>`,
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
  const window = await firstWindow(app);
  const { keyboard, mouse } = window;
  window.on('pageerror', (error) => errors.push(String(error)));
  await window.getByRole('checkbox', { name: /ブロックのKB/ }).check();
  await window.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  // The steps drop on lines far down a note: the page takes the right frame's whole height.
  await window.getByRole('button', { name: 'Sandbox', exact: true }).click();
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
  const box = async (it: Locator) => (await it.boundingBox())!;
  /** Where something is drawn once it stands still: in the same place a frame or two later. */
  const settled = async (it: Locator) => {
    let at = await box(it);
    await expect
      .poll(async () => {
        const before = at;
        await window.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
        );
        at = await box(it);
        return at.x === before.x && at.y === before.y && at.height === before.height;
      })
      .toBe(true);
    return at;
  };
  /** A web page in a note is as high as what it draws only once that has loaded. */
  const drawnPage = async () => {
    const frame = editor.locator('.page-block iframe');
    await expect
      .poll(async () => Math.abs(((await frame.boundingBox())?.height ?? 0) - chartHeight))
      .toBeLessThan(chartHeight / 10);
    return frame;
  };
  /** The middle of the grip beside a block. */
  const grip = async (block: Locator) => {
    const { x, y, height } = await settled(block);
    await mouse.move(x + 60, y + height / 2 + 2);
    await mouse.move(x + 50, y + height / 2);
    // It comes a moment after the pointer: until then it is hidden, or beside the block before.
    await expect
      .poll(async () => {
        if (!(await handle.isVisible())) return false;
        const [at, beside] = [await box(handle), await box(block)];
        const middle = at.y + at.height / 2;
        return middle > beside.y && middle < beside.y + beside.height;
      })
      .toBe(true);
    const at = await settled(handle);
    return { x: at.x + at.width / 2, y: at.y + at.height / 2 };
  };
  /** Takes a block by its grip to a place, and holds it there with the line drawn at `edge`. */
  const take = async (from: { x: number; y: number }, x: number, y: number, edge: number) => {
    await mouse.move(from.x, from.y);
    await mouse.down();
    await mouse.move(from.x + 20, from.y + 6, { steps: 3 });
    await mouse.move(x, y + 24, { steps: 5 });
    await mouse.move(x, y, { steps: 5 });
    await expect
      .poll(async () => {
        const at = (await line.isVisible()) && (await line.boundingBox());
        return at ? Math.abs(at.y - edge) : Infinity;
      })
      .toBeLessThan(6);
  };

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
    await expect(window.getByRole('status').filter({ hasText: '元の場所' })).toBeVisible();
    await expect(address).toHaveValue('https://example.com/kept');
    await window.screenshot({ path: 'test-results/note-blocks-link-gone.png' });
    await keyboard.press('Escape');
    await expect(address).toHaveCount(0);
    expect(await disk('boxes')).toBe(gone);
  });

  await step('A block lands where its line is after a drag given up and a fold', async () => {
    await open('drops');
    // Another block than the one dropped below: had it landed, the file would show it.
    const from = await grip(text('Five'));
    const four = await box(text('Four'));
    await take(from, four.x + 300, four.y + 4, four.y);
    const tree = (await window.locator('.brain-panel').boundingBox())!;
    await mouse.move(tree.x + 60, tree.y + 20, { steps: 6 });
    await mouse.up();
    await expect(line).toBeHidden();
    await editor.locator('.fold-toggle').click();
    await expect(editor.getByText('Inside')).toBeVisible();
    const again = await grip(text('One'));
    const now = await box(text('Four'));
    await take(again, now.x + 300, now.y + now.height - 4, now.y + now.height);
    await mouse.up();
    await saved('drops', page('Two', toggleOf('Title', 'Inside'), 'Four', 'One', 'Five'));
  });

  await step('Beside a container a block lands between the blocks around it', async () => {
    await open('open');
    await expect(editor).toContainText('A quote');
    await editor.locator('.fold-toggle').click();
    await expect(editor.getByText('Inside')).toBeVisible();
    const from = await grip(text('Five'));
    const target = await box(text('After'));
    await take(from, target.x + target.width * 0.9, target.y + 3, target.y);
    expect(Math.abs((await box(line)).x - target.x)).toBeLessThan(3);
    await mouse.up();
    await saved(
      'open',
      page('One', toggleOf('Title', 'Inside'), 'Five', 'After', '> A quote', '- first\n- second'),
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
    await take(from, from.x, target.y + 4, target.y);
    await mouse.up();
    await saved('items', notes.items.replace('  - inner\n  - other', '  - other\n  - inner'));
    await keyboard.press('ControlOrMeta+z');
    await saved('items', notes.items);
    from = await grip(item('three'));
    target = await box(item('one'));
    await take(from, from.x, target.y + 4, target.y);
    await mouse.up();
    await saved('items', notes.items.replace('\n- three', '').replace('- one', '- three\n- one'));
    await keyboard.press('ControlOrMeta+z');
    await saved('items', notes.items);
    // Toward the right end of the list's last line.
    from = await grip(text('Moved'));
    target = await box(item('three'));
    const end = target.y + target.height;
    await take(from, target.x + target.width * 0.9, end - 4, end);
    await mouse.up();
    await saved(
      'items',
      notes.items.replace('\n\nMoved', '').replace('- three', '- three\n\nMoved'),
    );
    await keyboard.press('ControlOrMeta+z');
    await saved('items', notes.items);
  });
  // Each would take the drop itself: code and a page into what they draw, a table into a cell.
  for (const [name, selector, over] of [
    ['code', '.milkdown-code-block', '.milkdown-code-block'],
    ['a table', '.milkdown-table-block', '.milkdown-table-block tr'],
    ['a web page', '.page-block', '.page-block'],
  ])
    await step(`Over ${name} a block lands beside it, and nothing is written into it`, async () => {
      await open('over');
      await drawnPage();
      const [, js, table, html, end] = notes.over.trimEnd().split(/\n\n/);
      const from = await grip(text('Moved'));
      const whole = await box(editor.locator(selector));
      const target = await box(editor.locator(over).last());
      const y = target.y + target.height * 0.8;
      await take(from, target.x + target.width / 2, y, whole.y + whole.height);
      await mouse.up();
      const blocks = [js, table, html, end];
      blocks.splice(['code', 'a table', 'a web page'].indexOf(name) + 1, 0, 'Moved');
      await saved('over', page(...blocks));
      await expect(line).toBeHidden();
      await keyboard.press('ControlOrMeta+z');
      await saved('over', notes.over);
    });

  await step('A page takes presses again after a picture was dragged past a line', async () => {
    await open('picture');
    const picture = editor.locator('.milkdown-image-block img');
    await expect
      .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(200);
    const frame = await drawnPage();
    const from = await settled(picture);
    const middle = await box(text('Middle'));
    const below = middle.y + middle.height;
    await take({ x: from.x + 40, y: from.y + 20 }, middle.x + 80, below - 3, below);
    await mouse.up();
    await saved('picture', page('Middle', '![red](red.svg)', '![chart.html](chart.html)', 'End'));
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
  // Each takes its height at a moment of its own: `drawn` shows once it has.
  for (const [query, option, selector, drawn] of [
    ['/math', '数式', '.math-block .math-source', '.math-block .math-source'],
    ['/html', 'HTML', '.page-block', '.page-block iframe'],
    ['/code', 'コード', '.milkdown-code-block', '.cm-content'],
    ['/image', '画像', '.milkdown-image-block', '.milkdown-image-block'],
    ['/mermaid', '図', '.milkdown-code-block', '.preview svg'],
    ['/table', '表', '.milkdown-table-block', '.milkdown-table-block td >> nth=0'],
  ])
    await step(`What ${query} adds at the window's bottom is in sight`, async () => {
      await open(`bottom-${query.slice(1)}`);
      await expect(editor).toContainText(`A note for ${query.slice(1)}`);
      await (await nearBottom()).click();
      await keyboard.press('End');
      await keyboard.press('Enter');
      await keyboard.type(query);
      await expect(window.getByRole('option', { name: option, exact: true })).toBeVisible();
      await keyboard.press('Enter');
      if (query === '/html') {
        await expect(window.getByRole('option', { name: /chart/ })).toBeVisible();
        await keyboard.press('Enter');
        await drawnPage();
      }
      await expect(editor.locator(drawn)).toBeVisible();
      await settled(editor.locator(selector));
      expect(await inSight(editor.locator(selector))).toBe(true);
    });

  await step('A list that leaves page files out says so', async () => {
    await open('other');
    await editor.getByText('Another note', { exact: true }).click();
    await keyboard.press('End');
    await keyboard.press('Enter');
    await keyboard.type('/html');
    await expect(window.getByRole('option', { name: 'HTML', exact: true })).toBeVisible();
    await keyboard.press('Enter');
    const rest = window.locator('.suggest-foot');
    await expect(rest).toHaveText('探していないフォルダーがあります');
    await window.screenshot({ path: 'test-results/note-blocks-pages.png' });
    await keyboard.type('hidden');
    await expect(window.locator('.suggest-list').getByRole('option')).toHaveText([
      'HTML ファイルがありません',
    ]);
    await expect(rest).toBeVisible();
    await keyboard.press('Escape');
    await keyboard.press('ControlOrMeta+z');
    await saved('other', notes.other);
  });
  await step('A toggle opened is open when the note is on show again', async () => {
    await open('fold');
    // By what it holds: each toggle's button is drawn on its own, so the last may not be there yet.
    const other = editor.locator('.toggle', { hasText: 'More inside' });
    await other.locator('.fold-toggle').click();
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
  await step('The menu Ctrl/⌘+/ opens turns the block the cursor is in, and no other', async () => {
    await open('turn');
    // The pointer rests on another block, whose grip has a menu of its own.
    await grip(text('Alpha'));
    await text('Gamma').click();
    await grip(text('Alpha'));
    await keyboard.press('ArrowUp');
    await keyboard.press('ControlOrMeta+/');
    await window.getByRole('menuitem', { name: '種類を変える' }).click();
    await window.getByRole('menuitem', { name: '見出し2' }).click();
    await saved('turn', page('Alpha', '## Beta', 'Gamma'));
  });
  await step('The + beside a block adds below that block what the arrows choose', async () => {
    await open('add');
    await text('Alpha').click();
    await grip(text('Beta'));
    await window.getByRole('button', { name: '下にブロックを追加', exact: true }).click();
    const chosen = window.locator('[role="option"][aria-selected="true"]');
    await expect(chosen).toHaveText(/^.*本文/);
    await keyboard.press('ArrowDown');
    await keyboard.press('ArrowDown');
    await expect(chosen).toHaveText(/見出し2/);
    await keyboard.press('ArrowDown');
    await expect(chosen).toHaveText(/見出し3/);
    await keyboard.press('ArrowUp');
    await expect(chosen).toHaveText(/見出し2/);
    await keyboard.press('Enter');
    await keyboard.type('Added');
    await saved('add', page('Alpha', 'Beta', '## Added', 'Gamma'));
  });
  await step('What is pasted over a selected block goes below it', async () => {
    await open('rule');
    await text('Above').click();
    await keyboard.press('End');
    await keyboard.press('ArrowRight');
    await expect(editor.locator('hr.ProseMirror-selectednode')).toHaveCount(1);
    await editor.evaluate((element) => {
      const transfer = new DataTransfer();
      transfer.setData('text/plain', 'Pasted words');
      element.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }),
      );
    });
    await saved('rule', page('Above', '---', 'Pasted words', 'Below'));
  });
  await step(
    'Enter that settles a word of an input method chooses nothing from the list',
    async () => {
      await open('ime');
      await text('Words').click();
      await keyboard.press('End');
      await keyboard.press('Enter');
      await keyboard.type('/');
      const option = window.getByRole('option', { name: '数式', exact: true });
      await expect(option).toBeVisible();
      // As an input method does it: the word open, its Enter, then the word settled.
      const ime = await window.context().newCDPSession(window);
      await ime.send('Input.imeSetComposition', {
        text: '数式',
        selectionStart: 2,
        selectionEnd: 2,
      });
      await expect(editor).toContainText('/数式');
      await expect(window.locator('.suggest-list').getByRole('option')).toHaveText([/数式/]);
      const enter = { key: 'Enter', code: 'Enter' };
      await ime.send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        ...enter,
        windowsVirtualKeyCode: 229,
      });
      await ime.send('Input.insertText', { text: '数式' });
      await ime.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        ...enter,
        windowsVirtualKeyCode: 13,
      });
      await saved('ime', page('Words', '/数式'));
      await expect(option).toBeVisible();
      // The next Enter is the person's choice.
      await keyboard.press('Enter');
      await expect(editor.locator('.math-block')).toBeVisible();
      await expect(editor).not.toContainText('/数式');
    },
  );
  await step('Tab in the last cell adds a row', async () => {
    await open('table');
    await editor.locator('td', { hasText: '2' }).click();
    await keyboard.press('Tab');
    await keyboard.type('3');
    await keyboard.press('Tab');
    await keyboard.type('4');
    await expect.poll(() => disk('table')).toMatch(/\| 1 +\| 2 +\|\n\| 3 +\| 4 +\|\n\nAfter/);
  });
  await step('The same word selected again shows the toolbar', async () => {
    await open('fold');
    const toolbar = window.locator('.milkdown-toolbar');
    const word = editor.locator('p', { hasText: 'Words here' });
    await word.dblclick({ position: { x: 20, y: 14 } });
    await expect(toolbar).toHaveAttribute('data-show', 'true');
    await open('other');
    await expect(editor).toContainText('Another note');
    await expect(toolbar).toBeHidden();
    await open('fold');
    await expect(editor).toContainText('Words here');
    // A frame after its text is on show, the note puts back the words selected when it was left.
    await settled(word);
    await word.dblclick({ position: { x: 20, y: 14 } });
    await expect(toolbar).toHaveAttribute('data-show', 'true');
  });

  expect(errors).toEqual([]);
  await writeFile(
    'test-results/note-blocks-ui-smoke.json',
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(`Note blocks UI checks passed: ${checks.length}.`);
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
