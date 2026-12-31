import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Exercise the production Editor in disposable notes, with no provider calls.
const base = await mkdtemp(path.join(tmpdir(), 'irori reading position '));
const root = path.join(base, 'Notes');
await mkdir(root);
const files = new FileService(path.join(base, 'device'));
await files.init();
await files.register(root, 'Reading positions', 'personal');
const rich =
  '# Long note\n\nNavigationNeedle near the beginning.\n\n' +
  Array.from({ length: 100 }, (_, i) => `Paragraph ${i}: ordinary reading text.\n\n`).join('') +
  'Remember rich selection';
const source =
  'SourceNavigation near the beginning.\n' +
  Array.from({ length: 140 }, (_, i) => `Line ${i}: ordinary source text.\n`).join('') +
  'Remember source selection';
await writeFile(path.join(root, 'reading.md'), rich);
await writeFile(path.join(root, 'source.txt'), source);
await writeFile(path.join(root, 'other.md'), '# Other note\n\nA separate short note.');
await writeFile(path.join(root, 'unread.md'), '# Never read\n\nOnly its name is known.');
const section = (heading: string) => `${heading}\n\n` + 'Ordinary reading text.\n\n'.repeat(30);
await writeFile(
  path.join(root, 'outlined.md'),
  ['# First', '## Second', '## Third', '### Fourth'].map(section).join(''),
);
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
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /Reading positions/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  // Pressed twice, so each keeps its tab (ADR 104).
  const open = async (name: string) => {
    await page.locator('.brain-panel').getByRole('button', { name, exact: true }).dblclick();
  };
  const scroll = page.locator('.document-scroll');
  const selected = () => page.evaluate(() => window.getSelection()?.toString());
  const top = () => scroll.evaluate((element) => element.scrollTop);
  /** Where the scroll comes to rest, past `beyond`: two readings in a row agree. */
  const rest = async (beyond: number) => {
    let at = NaN;
    await expect
      .poll(async () => {
        const last = at;
        at = await top();
        return at > beyond && at === last;
      })
      .toBe(true);
    return at;
  };
  for (const [file, selector, label, query, below] of [
    ['reading', '.ProseMirror', 'Remember rich selection', 'NavigationNeedle', 'source.txt'],
    [
      'source.txt',
      '.document-editor.source .cm-content',
      'Remember source selection',
      'SourceNavigation',
      'unread.md',
    ],
  ]) {
    await open(file);
    const content = page.locator(selector);
    await expect(content).toBeVisible();
    await content.focus();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    await expect.poll(selected).toBe(label);
    const before = await rest(500);
    await open('other');
    await expect(page.locator('.ProseMirror')).toContainText('A separate short note.');
    await expect.poll(top).toBe(0);
    await open(file);
    await expect(content).toBeVisible();
    // Reading position returns without focusing an editor over the navigation control.
    await expect.poll(async () => Math.abs((await top()) - before)).toBeLessThan(4);
    // The list still has the keyboard: a key goes to it, and to the note's text nowhere.
    await page.keyboard.press('ArrowDown');
    await expect
      .poll(() => page.evaluate(() => (document.activeElement as HTMLElement).dataset.entry))
      .toBe(below);
    await content.focus();
    await expect.poll(selected).toBe(label);
    // An explicit search hit wins over the remembered bottom-of-note selection.
    await open('other');
    await page.getByRole('button', { name: /^検索（/ }).click();
    const dialog = page.getByRole('dialog', { name: 'KB内を検索', exact: true });
    await dialog.getByLabel('本文を検索', { exact: true }).fill(query);
    await dialog.getByRole('button', { name: '検索', exact: true }).click();
    await dialog
      .getByRole('region', { name: '本文の検索結果', exact: true })
      .getByRole('option')
      .click();
    await expect(content).toBeFocused();
    await expect.poll(selected).toBe(query);
    await expect.poll(top).toBeLessThan(150);
  }
  // Merely restoring a viewport and selection must not rewrite either file.
  expect(await readFile(path.join(root, 'reading.md'), 'utf8')).toBe(rich);
  expect(await readFile(path.join(root, 'source.txt'), 'utf8')).toBe(source);
  // Back by its tab, a note is written on at once: at its start, or where its cursor was
  // left, after the words the search selected.
  const tabs = page.getByRole('tablist', { name: '開いているファイル', exact: true });
  const write = async (selector: string, file: string, written: string) => {
    await expect(page.locator(selector)).toBeFocused();
    await page.keyboard.type('!');
    await expect.poll(() => readFile(path.join(root, file), 'utf8')).toContain(written);
  };
  await tabs.getByRole('tab', { name: 'other', exact: true }).click();
  await write('.ProseMirror', 'other.md', '# !Other note');
  await tabs.getByRole('tab', { name: 'source.txt', exact: true }).click();
  await write('.document-editor.source .cm-content', 'source.txt', 'SourceNavigation! near');
  // So is a note opened from search by its name, once the closed dialog gave the focus back.
  await page.getByRole('button', { name: /^検索（/ }).click();
  const byName = page.getByRole('dialog', { name: 'KB内を検索', exact: true });
  await byName.getByLabel('本文を検索', { exact: true }).fill('unread');
  await byName.getByRole('button', { name: '検索', exact: true }).click();
  await byName.getByRole('option', { name: /^unread/ }).click();
  await write('.ProseMirror', 'unread.md', '# !Never read');
  await expect(page.locator('.ProseMirror')).toContainText('Only its name is known.');
  // A long page's headings stand at its right edge (ADR 104): none for a short page,
  // the one being read marked, a press or the keyboard jumps.
  const outline = page.getByRole('navigation', { name: '目次', exact: true });
  await expect(outline.getByRole('button')).toHaveCount(0);
  await open('outlined');
  await expect(outline.getByRole('button')).toHaveText(['First', 'Second', 'Third', 'Fourth']);
  const reading = outline.locator('[aria-current]');
  await expect(reading).toHaveText('First');
  await outline.locator('ul').hover();
  await outline.getByRole('button', { name: 'Third' }).click();
  await expect(reading).toHaveText('Third');
  const third = await rest(500);
  // The keyboard goes along the headings.
  await outline.getByRole('button', { name: 'Third' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(outline.getByRole('button', { name: 'Fourth' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(top).toBeGreaterThan(third + 100);
  await expect(reading).toHaveText('Fourth');
  // Never over the text: a narrow window has no room for it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  await expect(outline).toBeHidden();
  expect(errors).toEqual([]);
  console.log(
    'Reading positions UI passed: rich/source note round trips preserve selection and scroll; explicit search wins; no file writes or provider calls; a note back by its tab or opened by its name is written on at once, where its cursor was or at its start; a long page’s outline marks where the reading is and jumps.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
