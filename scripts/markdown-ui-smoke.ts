import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// A note as people write it in a knowledge base: footnotes in a paragraph, a list and
// a table, a Mermaid diagram, wiki links, a callout and a formula. Footnote marks,
// wiki links and callout markers are pieces of blocks edited as Notion edits them;
// a formula is drawn and shows its TeX when pressed. The file keeps every
// character. No provider or model process is started.
const base = await mkdtemp(path.join(tmpdir(), 'irori markdown UI '));
const root = path.join(base, 'Knowledge');
await mkdir(root, { recursive: true });
const files = new FileService(path.join(base, 'device'));
await files.init();
await files.register(root, '表示のKB', 'personal');
const note = [
  '# MTD-RLの問題設定と解くべき問い',
  '',
  '人がRLの判断を言葉で理解し、必要な指示で振る舞いを変えられるようにする。[^proposed-rq]',
  '',
  '## 1. なぜこの研究が必要なのか',
  '',
  '```mermaid',
  'flowchart TD',
  '    need["① 人は言葉で指示・理解したい"] --> gap["② 既存RLは非言語のI/O"]',
  '    gap --> bridge["③ 指示と説明を接続する"]',
  '```',
  '',
  '関連は [[背景|研究の背景]] と ![[図表]] にまとめる。',
  '',
  '- 10-01 キックオフ。[^proposed-rq]',
  '- 10-02 環境を受け取った。',
  '',
  // As the editor writes a table: each column padded to its widest cell.
  `| 案  | ${'出典'.padEnd(19)} |`,
  `| -- | ${'-'.repeat(19)} |`,
  '| 1A | 方針の整理[^proposed-rq] |',
  `| 1B | ${'[[背景]]'.padEnd(19)} |`,
  '',
  '> [!note] 前提',
  '> 先方との合意事項として扱わない。',
  '',
  '$$',
  'r_t = \\gamma',
  '$$',
  '',
  '```python',
  'print("short")',
  '```',
  '',
  '[^proposed-rq]: 2026年10月19日の整理案。',
  '',
].join('\n');
await writeFile(path.join(root, 'problem.md'), note);
// What a note holds beyond plain Markdown (ADR 103).
const notion = [
  '# Blocks',
  '',
  '> [!TIP]',
  '> A tip.',
  '',
  '<details>',
  '<summary>More</summary>',
  '',
  'Hidden words.',
  '',
  '</details>',
  '',
  '$$',
  'x^2',
  '$$',
  '',
  'Plain words',
  '',
  'End line',
  '',
].join('\n');
await writeFile(path.join(root, 'notion.md'), notion);
// Blocks written one after another, and a table one is dragged past.
const inOrder = 'Before\n\n| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| 3   | 4   |\n\nMoved\n';
await writeFile(path.join(root, 'order.md'), inOrder);
await writeFile(path.join(root, 'chart.html'), '<!doctype html><p>A chart</p>');
// A note the editor writes in another form.
const numbered = '1) one\n2) two\n\nTitle\n=====\n\nEND\n';
await writeFile(path.join(root, 'numbered.md'), numbered);
const tasks = path.join(root, 'tasks.md');
const noEdit = path.join(root, 'copy.md');
const code = 'user_id [x]\r\n\r\n```js\r\nconst n = 1;\r\n```';
await writeFile(noEdit, code);
await writeFile(tasks, '- [ ] buy milk\n- [ ] pay bill\n');
await writeFile(path.join(root, 'format.md'), 'A title\n');
const index = path.join(root, 'index.md');
const header = '---\nsummary: |\n  <p>Hello</p>\n  ```\n---\n';
await writeFile(index, header + '# Visible title\n\nBody text\n');
// A paragraph and a list item that go on in a second line.
await writeFile(
  path.join(root, 'blocks.md'),
  'A paragraph whose words\ngo on in a second line.\n\n- An item whose words\n  go on in a second line.\n',
);
// A long note, whose Markdown is slow to write.
const long = Array.from({ length: 2000 }, (_, n) => `Paragraph ${n + 1} of a long log.\n`).join(
  '\n',
);
await writeFile(path.join(root, 'long.md'), long);
// A note written as people write Markdown elsewhere: images inside lines, `<br>`,
// reference links, inline math, escapes and entities, headings, lists and fences
// in their own styles, and no final line break. An edit changes only what it edits.
const written = [
  'Written as written',
  '==================',
  '',
  '[![build](logo.png)](https://example.com/ci) and a ![logo](logo.png) inline, ![ref image][logo] too.',
  '',
  '- ![icon](logo.png) item with icon',
  '- item two',
  '',
  '| Name | Icon |',
  '| ---- | ---- |',
  '| one  | ![cell](logo.png) |',
  '| two  | line<br>break |',
  '',
  '> ![quoted](logo.png)',
  '',
  'line one<br>line two',
  '',
  '会議は1~2日、10:00~12:00 と 13:00~15:00 に。',
  '',
  'Set $S = \\{1, 2\\}$ and $a*b*c$; price \\$5 and \\$10.',
  '',
  'See [the docs][docs] and [docs]. snake_case, snake\\_case, #hashtag, ==mark==, F#, a<b.',
  '',
  'Entities &copy; &amp; &nbsp;space.',
  '',
  'Plain paragraph to edit.',
  '',
  '## Closed ##',
  '',
  '    indented code',
  '',
  '~~~python',
  'print("x")',
  '~~~',
  '',
  '`````md title="nested.md"',
  '```',
  'inner',
  '```',
  '`````',
  '',
  '1) first',
  '2) second',
  '',
  '1. one',
  '1. one again',
  '',
  '- [X] done',
  '- [ ] todo',
  '',
  'An inline `sample` here.',
  '',
  'first line  ',
  'second line',
  '',
  'Visit https://example.com and www.example.com today.',
  '',
  '**_mixed_** and ~~*x*~~',
  '',
  '[docs]: https://example.com/docs "Docs"',
  '[logo]: logo.png',
  '[unused]: https://example.com/unused',
].join('\n');
await writeFile(path.join(root, 'written.md'), written);
await writeFile(path.join(root, 'breaks.md'), 'one two three\n');
await writeFile(
  path.join(root, 'logo.png'),
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
);
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '.'],
  env,
});
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /表示のKB/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  const editor = page.locator('.ProseMirror');
  const open = (name: string) =>
    page.locator('.brain-panel').getByRole('button', { name, exact: true }).click();

  // A copy and an empty undo on a note ending with a fence keep the original bytes (#489).
  const before = await stat(noEdit);
  await open('copy');
  await editor.getByText('user_id [x]', { exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await editor.getByRole('button', { name: 'コピー', exact: true }).click();
  await open('tasks');
  await expect(editor).toContainText('buy milk');
  expect(await readFile(noEdit, 'utf8')).toBe(code);
  expect((await stat(noEdit)).mtimeMs).toBe(before.mtimeMs);

  // A pointer-only change autosaves. A keymap-only change survives navigation (#488).
  await editor.locator('.label-wrapper .unchecked').first().click();
  await expect(editor.locator('.label-wrapper .checked')).toHaveCount(1);
  await expect.poll(() => readFile(tasks, 'utf8')).toBe('- [x] buy milk\n- [ ] pay bill\n');
  await open('format');
  await editor.getByText('A title', { exact: true }).click();
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await expect(editor.locator('h1')).toHaveText('A title');
  await open('tasks');
  await expect(editor.locator('.label-wrapper .checked')).toHaveCount(1);
  expect(await readFile(path.join(root, 'format.md'), 'utf8')).toBe('# A title\n');
  // Chromium can deliver Tab before selectionchange. Let ProseMirror receive
  // the click's new caret position so its keymap acts on the second item.
  const secondTask = editor.getByText('pay bill', { exact: true });
  const caret = await secondTask.evaluateHandle((item) => {
    const controller = new AbortController();
    document.addEventListener(
      'selectionchange',
      () => {
        if (item.contains(document.getSelection()?.anchorNode ?? null)) controller.abort();
      },
      { signal: controller.signal },
    );
    return controller.signal;
  });
  await secondTask.click();
  await expect.poll(() => caret.evaluate((signal) => signal.aborted)).toBe(true);
  await caret.dispose();
  await page.keyboard.press('Tab');
  await expect(editor.locator('ul ul')).toContainText('pay bill');
  await open('index');
  await expect(editor.locator('h1')).toHaveText('Visible title');
  await expect.poll(() => readFile(tasks, 'utf8')).toMatch(/\n +- \[ \] pay bill/);

  // An index holds its YAML in the editor. Its markup cannot swallow the body (#498).
  await editor.getByText('Body text', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' edited');
  await open('problem');
  await expect(editor).toContainText('MTD-RLの問題設定');
  expect(await readFile(index, 'utf8')).toBe(header + '# Visible title\n\nBody text edited\n');

  // A paragraph, a list item and a table cell with a footnote are text with a small mark.
  const reference = editor.locator('p', { hasText: '人がRLの判断' });
  await expect(reference.locator('.footnote-mark')).toHaveText('proposed-rq');
  await expect(
    editor.locator('li', { hasText: '10-01 キックオフ' }).locator('.footnote-mark'),
  ).toHaveText('proposed-rq');
  const table = editor.locator('.milkdown-table-block');
  await expect(table.locator('td', { hasText: '方針の整理' }).locator('.footnote-mark')).toHaveText(
    'proposed-rq',
  );
  await expect(table.locator('.wiki-link')).toHaveText('背景');
  // The formula is drawn; nothing is left as literal text.
  await expect(editor.locator('.math-block .katex-display')).toBeVisible();
  await expect(editor.locator('.literal-view')).toHaveCount(0);
  // The definition shows its name before its text.
  const definition = editor.locator('dl[data-type="footnote_definition"]');
  await expect(definition.locator('dd')).toContainText('2026年10月19日の整理案。');
  await expect(definition.locator('dt')).toHaveText('proposed-rq');

  // Wiki links show their labels; a callout its title.
  await expect(editor.locator('.wiki-link').first()).toHaveText('研究の背景');
  await expect(editor.locator('.wiki-embed')).toHaveText('図表');
  await expect(editor.locator('.callout .callout-marker')).toHaveText('note');
  await expect(editor.locator('.callout-title')).toHaveText('前提');
  await expect(editor.locator('.callout')).toContainText('先方との合意事項として扱わない。');

  // The Mermaid block draws its diagram; its source is one click away.
  const diagram = editor.locator('.milkdown-code-block .preview svg');
  await expect(diagram).toBeVisible({ timeout: 30_000 });
  await expect(diagram).toContainText('人は言葉で指示・理解したい');
  // A short code block is as tall as its code.
  const python = editor.locator('.milkdown-code-block', { hasText: 'print("short")' });
  expect((await python.locator('.cm-editor').boundingBox())!.height).toBeLessThan(120);
  await page.screenshot({ path: 'test-results/markdown-ui-smoke.png' });
  await editor.locator('.callout').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/markdown-ui-smoke-callout.png' });

  // After Esc, Tab leaves the note, past the controls among its text, and writes nothing.
  // Nothing follows the note here, so it comes to the window's first control.
  await reference.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: '編集領域へ移動' })).toBeFocused();

  // The diagram tools reveal themselves without the pointer and retain a focus ring (#724).
  await page.mouse.move(0, 0);
  const tools = editor.locator('.milkdown-code-block:has(.preview svg) .tools');
  const language = tools.locator('.language-button');
  await expect(language).toHaveCSS('opacity', '0');
  await language.focus();
  await expect(language).toHaveCSS('opacity', '1');
  for (const button of [tools.locator('.copy-button'), tools.locator('.preview-toggle-button')]) {
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS('opacity', '1');
    await expect(button).toHaveCSS('outline-width', '2px');
  }

  // The reader's text size and line spacing reach the note; headings follow the size.
  const typography = () =>
    editor.evaluate((root) =>
      ['p', 'h1'].map((tag) => {
        const style = getComputedStyle(root.querySelector(tag)!);
        return [style.fontSize, style.lineHeight];
      }),
    );
  const choose = async (group: string, name: string) => {
    await page.getByRole('button', { name: /^設定（/ }).click();
    await page
      .getByRole('navigation', { name: '設定の項目' })
      .getByRole('button', { name: 'ノートの表示', exact: true })
      .click();
    await page
      .getByRole('group', { name: group })
      .getByRole('radio', { name, exact: true })
      .check();
    await page.keyboard.press('Escape');
  };
  expect(await typography()).toEqual([
    ['16px', '24px'],
    ['32px', '43.2px'],
  ]);
  const labels = () =>
    diagram.evaluate((svg) =>
      [...svg.querySelectorAll('foreignObject')].map((box) => {
        const label = box.firstElementChild as HTMLElement;
        return [label.scrollHeight, getComputedStyle(label).fontSize];
      }),
    );
  const drawn = await labels();
  await choose('文字の大きさ', '大');
  await choose('行間', '広い');
  await expect.poll(typography).toEqual([
    ['18px', '34.2px'],
    ['36px', '48.6px'],
  ]);
  // A diagram's labels keep the size Mermaid measured them at, so none is cut off.
  expect(await labels()).toEqual(drawn);
  // The window shows a choice before the device record has kept it.
  await expect
    .poll(async () => {
      const chosen = await page.evaluate(() => window.irori.deviceSettings());
      return [chosen.textSize, chosen.lineSpacing];
    })
    .toEqual(['large', 'relaxed']);
  await page.screenshot({ path: 'test-results/markdown-ui-smoke-large.png' });
  await choose('文字の大きさ', '標準');
  await choose('行間', '標準');
  await expect.poll(typography).toEqual([
    ['16px', '24px'],
    ['32px', '43.2px'],
  ]);

  // Typing in a list item and a table cell keeps them as they are shown: no source.
  await editor.locator('li', { hasText: '10-01 キックオフ' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('追記');
  await expect(editor.locator('li', { hasText: '追記' }).locator('.footnote-mark')).toBeVisible();
  // Past the cell's text: a click on the piece itself would select it, and typing replace it.
  const cell = table.locator('td', { hasText: '背景' });
  const box = (await cell.boundingBox())!;
  await cell.click({ position: { x: box.width - 12, y: box.height / 2 } });
  await page.keyboard.press('End');
  await page.keyboard.type('も');
  await expect(table.locator('td', { hasText: '背景も' })).toBeVisible();
  await expect(editor.locator('.literal-editing')).toHaveCount(0);
  // A wiki link and a footnote mark become pieces as they close.
  await reference.click();
  await page.keyboard.press('End');
  await page.keyboard.type('次は[[計画|次の計画]]へ[^next]');
  await expect(reference.locator('.wiki-link', { hasText: '次の計画' })).toBeVisible();
  await expect(reference.locator('.footnote-mark', { hasText: 'next' })).toBeVisible();
  // Backspace removes a piece whole, as it does a mention.
  await page.keyboard.type('[^drop]');
  await expect(reference.locator('.footnote-mark', { hasText: 'drop' })).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(reference.locator('.footnote-mark', { hasText: 'drop' })).toHaveCount(0);
  // Undo takes a typed piece back with its typing, and stays undone.
  await page.waitForTimeout(600);
  await page.keyboard.type('[[戻す]]');
  await expect(reference.locator('.wiki-link', { hasText: '戻す' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(reference).not.toContainText('戻す');
  // Inline code holds a piece as its text, typed or made code afterwards.
  await page.keyboard.type('`[[書式]]`と$x$');
  await expect(reference.locator('code')).toHaveText('[[書式]]');
  await expect(reference.locator('.math-inline')).toHaveAttribute('data-irori-inline', '$x$');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('ControlOrMeta+e');
  await expect(reference.locator('code').last()).toHaveText('$x$');
  // A double click opens a piece as its text; leaving it closes it again.
  await reference.locator('.footnote-mark', { hasText: 'next' }).dblclick();
  await expect(reference).toContainText('[^next]');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('-x');
  await editor.getByText('MTD-RLの問題設定と解くべき問い').click();
  await expect(reference.locator('.footnote-mark', { hasText: 'nex-xt' })).toBeVisible();
  // A code block holds them as their text too, and one undo returns the line.
  await reference.click();
  await page.keyboard.press('End');
  await page.waitForTimeout(600);
  await page.keyboard.press('ControlOrMeta+Alt+c');
  const coded = editor.locator('.milkdown-code-block', { hasText: '次は' });
  await expect(coded.locator('.cm-content')).toContainText(
    '[^proposed-rq]次は[[計画|次の計画]]へ[^nex-xt][[書式]]と$x$',
  );
  await page.keyboard.press('ControlOrMeta+z');
  await expect(coded).toHaveCount(0);
  await expect(reference.locator('.footnote-mark', { hasText: 'nex-xt' })).toBeVisible();
  // The formula still shows its source while the cursor is in it.
  const formula = editor.locator('.math-block');
  await formula.locator('.math-preview').click();
  await expect(formula.locator('.math-source')).toBeVisible();
  await expect(formula.locator('.math-source')).toContainText('r_t = \\gamma');
  await editor.getByText('MTD-RLの問題設定と解くべき問い').click();
  // What is saved is the text as written, with the edits. (The editor's trailing
  // paragraph after a last block that is not one adds a final line break.)
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(async () => (await readFile(path.join(root, 'problem.md'), 'utf8')).trimEnd())
    .toBe(
      note
        .replace(
          '[^proposed-rq]\n\n## 1.',
          // A function, as `$` and a backtick in a replacement stand for what is before the match.
          () => '[^proposed-rq]次は[[計画|次の計画]]へ[^nex-xt]`[[書式]]`と`$x$`\n\n## 1.',
        )
        .replace('キックオフ。[^proposed-rq]', 'キックオフ。[^proposed-rq]追記')
        .replace(`| ${'[[背景]]'.padEnd(19)} |`, `| ${'[[背景]]も'.padEnd(19)} |`)
        .trimEnd(),
    );

  // Undoing every change puts the file back as it was opened, not in the editor's form.
  const numberedFile = path.join(root, 'numbered.md');
  await page.getByRole('button', { name: 'numbered', exact: true }).click();
  await editor.getByText('END', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('Z');
  await expect.poll(() => readFile(numberedFile, 'utf8'), { timeout: 10000 }).toContain('ENDZ');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => readFile(numberedFile, 'utf8'), { timeout: 10000 }).toBe(numbered);
  await expect(page.locator('.save-state[role="status"]')).toHaveText('保存済み');

  // A long note's Markdown is written once typing pauses, and on demand before it is left.
  const longFile = path.join(root, 'long.md');
  await page.getByRole('button', { name: 'long', exact: true }).click();
  await editor.getByText('Paragraph 1 of a long log.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' typed');
  await page.getByRole('button', { name: 'problem', exact: true }).click();
  await expect(editor).not.toContainText('Paragraph 1 of a long log.');
  await expect
    .poll(() => readFile(longFile, 'utf8'), { timeout: 10000 })
    .toContain('Paragraph 1 of a long log. typed\n\nParagraph 2 of a long log.\n');
  await page.getByRole('button', { name: 'long', exact: true }).click();
  await editor.getByText('Paragraph 2 of a long log.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' paused');
  await expect(page.locator('.save-state.pending')).toBeVisible();
  await expect
    .poll(() => readFile(longFile, 'utf8'), { timeout: 10000 })
    .toContain('Paragraph 2 of a long log. paused\n');

  // A note written elsewhere shows what it holds, and an edit changes only what it edits.
  await page.getByRole('button', { name: 'written', exact: true }).click();
  await expect(editor).toContainText('Written as written');
  // Images inside a line, a list item, a table cell and a quote are all there (#879).
  for (const alt of ['build', 'logo', 'ref image', 'icon', 'cell'])
    await expect(editor.locator(`img[alt="${alt}"]`)).toHaveCount(1);
  await expect(editor.locator('blockquote .milkdown-image-block img')).toHaveCount(1);
  // A `<br>` breaks its line, in a paragraph and in a table cell (#880).
  await expect(editor.locator('.html-break')).toHaveCount(2);
  await expect(editor.locator('p', { hasText: 'line one' }).locator('br')).toHaveCount(1);
  // One tilde strikes nothing through (#894).
  await expect(editor.locator('p', { hasText: '会議は' }).locator('del')).toHaveCount(0);
  // Inline math is drawn; escapes and entities show their characters (#895, #949).
  await expect(editor.locator('.math-inline').first()).toHaveAttribute('title', '$S = \\{1, 2\\}$');
  await expect(editor.locator('.math-inline .katex').first()).toBeVisible();
  await expect(editor.locator('p', { hasText: 'price' })).toContainText('price $5 and $10.');
  await expect(editor.locator('p', { hasText: 'Entities' })).toContainText('Entities © & ');
  const ink = await editor.evaluate((element) => getComputedStyle(element).color);
  await expect(editor.locator('p code', { hasText: 'sample' })).toHaveCSS('color', ink);
  await expect(editor.locator('.label-wrapper .checked svg')).toHaveCSS('fill', ink);
  await expect(editor.locator('.label-wrapper .unchecked svg')).not.toHaveCSS('fill', ink);
  // A table without alignment shows none, so a copy of it has none either (#963).
  expect(
    await editor
      .locator('.milkdown-table-block td, .milkdown-table-block th')
      .evaluateAll((cells) => cells.map((cell) => (cell as HTMLElement).style.textAlign)),
  ).toEqual(['', '', '', '', '', '']);
  const typeAtEnd = async (text: string, typed: string) => {
    await editor.getByText(text, { exact: false }).first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(typed);
  };
  await typeAtEnd('Plain paragraph to edit.', ' Edited.');
  await typeAtEnd('Closed', ' heading');
  await typeAtEnd('first', ' item');
  await typeAtEnd('print("x")', ' # x');
  await typeAtEnd('price', ' Fine.');
  await typeAtEnd('Entities', ' More.');
  await typeAtEnd('done', ' today');
  await typeAtEnd('mixed', ' y');
  const edited = written
    .replace('Plain paragraph to edit.', 'Plain paragraph to edit. Edited.')
    .replace('## Closed ##', '## Closed heading ##')
    .replace('1) first', '1) first item')
    .replace('print("x")', 'print("x") # x')
    .replace('and \\$10.', 'and \\$10. Fine.')
    .replace('&nbsp;space.', '&nbsp;space. More.')
    .replace('- [X] done', '- [X] done today')
    .replace('~~*x*~~', '~~*x y*~~');
  await page.keyboard.press('ControlOrMeta+s');
  // Every other block keeps its text, and the note still ends without a line break
  // (#896, #897, #901, #947, #948, #950–#955, #960).
  await expect.poll(() => readFile(path.join(root, 'written.md'), 'utf8')).toBe(edited);
  // Pasted HTML: an image keeps only its alt text, a table has no alignment (#963).
  await typeAtEnd('Plain paragraph', '');
  await page.keyboard.press('Enter');
  const paste = (data: Record<string, string>) =>
    editor.evaluate((root, data) => {
      const transfer = new DataTransfer();
      for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
      root.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }),
      );
    }, data);
  await paste({
    'text/html':
      '<p>see <img src="logo.png" alt="pic"> here</p><table><tr><th>h1</th><th>h2</th></tr><tr><td>c</td><td>e</td></tr></table>',
    'text/plain': 'see here',
  });
  await expect(editor.locator('img[alt="pic"]')).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+s');
  const pasted = (...table: string[]) =>
    expect
      .poll(() => readFile(path.join(root, 'written.md'), 'utf8'))
      .toBe(
        edited.replace(
          'Edited.\n',
          ['Edited.\n', 'see ![pic](logo.png) here\n', ...table, ''].join('\n'),
        ),
      );
  await pasted('| h1 | h2 |', '| -- | -- |', '| c  | e  |');
  // Text of several lines goes into the cell it is pasted into, and typing goes on after it.
  const endOf = async (cell: string) => {
    await editor.locator('th, td').getByText(cell, { exact: true }).click();
    await page.keyboard.press('End');
    await expect(editor.locator('.ProseMirror-selectednode')).toHaveCount(0);
  };
  await endOf('c');
  await paste({ 'text/plain': 'one\n\n- two' });
  await page.keyboard.type('!');
  await endOf('h2');
  await paste({ 'text/html': '<p>three</p><p>four</p>', 'text/plain': 'three\n\nfour' });
  // Shift+Enter breaks a line in a cell too.
  await endOf('e');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('five');
  await page.keyboard.press('ControlOrMeta+s');
  await pasted(
    '| h1               | h2three<br />four |',
    '| ---------------- | ----------------- |',
    '| cone<br />- two! | e<br />five       |',
  );
  await page.screenshot({ path: 'test-results/markdown-ui-smoke-written.png' });

  // It takes nothing out of a paragraph that ends with a break, wherever the cursor is.
  await page.getByRole('button', { name: 'breaks', exact: true }).click();
  await editor.getByText('one two three').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Enter');
  // Back over that break and the last word.
  for (let letter = 0; letter < ' three/'.length; letter++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() => readFile(path.join(root, 'breaks.md'), 'utf8'))
    .toBe('one two\\\nthree\n');

  // Where the page reaches the stage's edges, both parts of the block handle are on it beside
  // the block, also with the pointer on the end of one of its lines, and nothing widens it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  await page.getByRole('button', { name: 'blocks', exact: true }).click();
  for (const block of [editor.locator('p').first(), editor.locator('li').first()]) {
    await expect(block).toContainText('go on in a second line.');
    const lineEnd = (await block.locator('[data-type="hardbreak"]').boundingBox())!;
    for (const x of [lineEnd.x + 30, lineEnd.x + 1]) {
      await page.mouse.move(x + 4, lineEnd.y + 8);
      await page.mouse.move(x, lineEnd.y + 10);
      await expect
        .poll(() =>
          block.evaluate((element) => {
            const page = element.closest('.document-scroll')!;
            const left = page.getBoundingClientRect().left;
            const beside = element.getBoundingClientRect().left;
            const parts = [...page.querySelectorAll('.milkdown-block-handle .operation-item')];
            return {
              parts: parts.map((part) => {
                const { x, y, right, width, height } = part.getBoundingClientRect();
                const at = document.elementFromPoint(x + width / 2, y + height / 2);
                return x >= left - 1 && right <= beside + 1 && part.contains(at);
              }),
              wider: page.scrollWidth - page.clientWidth,
            };
          }),
        )
        .toEqual({ parts: [true, true], wider: 0 });
    }
  }

  // Blocks drawn as blocks: folding writes nothing, each change is only its own lines.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  const blocksFile = path.join(root, 'notion.md');
  const saved = () => readFile(blocksFile, 'utf8');
  await open('notion');
  await expect(editor.locator('.callout')).toHaveAttribute('data-callout', 'tip');
  await expect(editor.locator('.math-block .katex-display')).toBeVisible();
  const fold = editor.locator('.toggle .fold-toggle');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(editor.getByText('Hidden words.')).toBeHidden();
  await fold.click();
  await expect(editor.getByText('Hidden words.')).toBeVisible();
  await editor.getByText('Plain words').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ControlOrMeta+Shift+H');
  const marked = notion.replace('Plain words', '==Plain words==');
  await expect.poll(saved).toBe(marked);

  // The block menu and its keys, each undone by one undo.
  const plain = editor.locator('p', { hasText: 'Plain words' });
  await plain.hover();
  await page.getByRole('button', { name: 'ブロックのメニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: /複製/ }).click();
  await expect.poll(saved).toBe(marked.replace('==Plain words==', '$&\n\n$&'));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(saved).toBe(marked);
  await plain.click();
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(saved).toContain('==Plain words==\n\n$$\nx^2\n$$\n\nEnd line');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(saved).toBe(marked);

  // `/` adds a callout, `:` an emoji, and the callout's icon changes its kind.
  await editor.getByText('End line').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/callout');
  await expect(page.getByRole('option', { name: 'コールアウト', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Watch :smile');
  await expect(page.getByRole('listbox', { name: '絵文字' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect
    .poll(saved)
    .toMatch(/End line\n\n> \[!NOTE\]\n> Watch \p{Extended_Pictographic}\n$/u);
  await editor.getByRole('button', { name: 'コールアウト: 補足' }).click();
  await page.getByRole('menuitem', { name: '注意' }).click();
  await expect.poll(saved).toContain('> [!WARNING]\n> Watch');
  expect((await saved()).startsWith(marked.trimEnd())).toBe(true);

  // Writing goes on below a formula and a web page just added; neither is written over.
  const orderFile = path.join(root, 'order.md');
  await open('order');
  await editor.getByText('Moved').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/math');
  await expect(page.getByRole('option', { name: '数式', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(editor.locator('.math-block .math-source')).toBeVisible();
  await page.keyboard.type('a^2');
  await page.keyboard.press('Escape');
  await page.keyboard.type('Then');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/html');
  await expect(page.getByRole('option', { name: 'HTML', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option', { name: /chart/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(editor.locator('.page-block')).toBeVisible();
  await page.keyboard.type('Last');
  const after = `${inOrder}\n$$\na^2\n$$\n\nThen\n\n![chart.html](chart.html)\n\nLast\n`;
  await expect.poll(() => readFile(orderFile, 'utf8')).toBe(after);

  // A block dragged past a table over its cells lands beside it, never in it.
  const moved = editor.locator('p', { hasText: 'Moved' });
  await moved.hover();
  const grip = (await page
    .getByRole('button', { name: 'ブロックのメニュー', exact: true })
    .boundingBox())!;
  const first = (await editor.locator('p', { hasText: 'Before' }).boundingBox())!;
  const right = first.x + first.width * 0.8;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(right, first.y + first.height + 60, { steps: 4 });
  await page.mouse.move(right, first.y + first.height - 4, { steps: 4 });
  await page.mouse.move(right + 4, first.y + first.height - 6, { steps: 3 });
  await expect(page.locator('.crepe-drop-cursor')).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() => readFile(orderFile, 'utf8'))
    .toBe(after.replace('\n\nMoved', '').replace('Before', '$&\n\nMoved'));

  // Over the table itself it lands where the line is, as over any other block.
  const cells = editor.locator('.milkdown-table-block');
  await moved.hover();
  const held = (await page
    .getByRole('button', { name: 'ブロックのメニュー', exact: true })
    .boundingBox())!;
  const rows = (await cells.locator('tr').last().boundingBox())!;
  await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2);
  await page.mouse.down();
  await page.mouse.move(rows.x + 40, rows.y, { steps: 4 });
  await page.mouse.move(rows.x + 40, rows.y + rows.height - 6, { steps: 4 });
  await expect(page.locator('.crepe-drop-cursor')).toBeVisible();
  await page.mouse.up();
  await expect.poll(() => readFile(orderFile, 'utf8')).toBe(after);

  // One press in a cell puts the cursor there: what is typed joins the cell's words.
  await editor.getByText('Then', { exact: true }).click();
  await cells.locator('td', { hasText: '4' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('5');
  await expect.poll(() => readFile(orderFile, 'utf8')).toContain('| 3 | 45 |');

  expect(errors).toEqual([]);
  await writeFile(
    'test-results/markdown-ui-smoke.json',
    JSON.stringify(
      {
        checks: [
          'a footnote mark in a paragraph, a list item and a table cell is a piece of an editable block',
          'a footnote definition shows its name before its text',
          'wiki links show their labels, a callout its title',
          'a Mermaid block draws its diagram',
          'a short code block is as tall as its code',
          "the reader's text size and line spacing reach paragraphs and headings, not a diagram's labels, and go back",
          'typing in a list item and a table cell shows no source; typed links and marks become pieces',
          'a double click opens a piece as its text, Backspace removes it whole; only the formula shows its source',
          'a line made a code block keeps its pieces as their text, and one undo returns it',
          'the file keeps the text, with the edits',
          'undoing every change puts the file back byte for byte',
          "a long note's edits are saved when typing pauses and before another note opens",
          'images inside lines, <br>, inline math, escapes and entities show as the page shows them',
          'an edit in a note written elsewhere changes only what it edits, to the end of the file',
          'pasted HTML keeps an image without a title and a table without alignment',
          'text of several lines pasted into a table cell goes into that cell',
          'both parts of the block handle are on a narrow page, beside their block',
          'callouts, toggles, formulas and highlights drawn; folding writes nothing',
          'writing goes on below a formula and a web page just added',
          'a block dragged past or over a table lands where the line is, never in it',
          'one press in a table cell puts the cursor in its words',
          'the block menu and its keys, `/` and `:` each change only their own lines',
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    'Markdown UI checks passed: pieces, footnotes, wiki links, callouts, Mermaid and notes kept as written.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
