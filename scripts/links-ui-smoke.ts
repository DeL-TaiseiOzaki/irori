import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Real disposable notes linking to each other by relative path, as the recommended
// knowledge base writes them. No provider or model process is started.
const base = await mkdtemp(path.join(tmpdir(), 'irori links UI '));
const root = path.join(base, 'Knowledge');
await mkdir(path.join(root, 'wiki'), { recursive: true });
const files = new FileService(path.join(base, 'device'));
await files.init();
const space = await files.register(root, 'リンクのKB', 'personal');
await writeFile(path.join(root, 'topic.md'), '# 出発点\n\n[下の階層へ](wiki/deep.md)\n');
await writeFile(
  path.join(root, 'wiki', 'deep.md'),
  '# 深いページ\n\n[上の階層へ](../arrival.md)\n',
);
await writeFile(path.join(root, 'arrival.md'), '# 到着点\n');
// A page to write links in, below the page it names, that nothing before it touches.
await mkdir(path.join(root, 'drafts'));
await writeFile(path.join(root, '見本.md'), '# 書き方の例\n');
const typing = path.join(root, 'drafts', 'typing.md');
await writeFile(typing, '# 書き方\n\nFirst paragraph plain text here.\n\n- item one\n');
// Enough notes that the explorer scrolls, the folders above them all.
for (let n = 1; n <= 40; n++)
  await writeFile(path.join(root, `memo-${String(n).padStart(2, '0')}.md`), `# Memo ${n}\n`);
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '.'],
  env,
});
const errors: string[] = [];
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /リンクのKB/ }).check();
  await page.getByLabel('ワークスペース名').fill('Link workspace');
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('出発点');

  // A plain click belongs to the editor: it places the cursor and opens nothing.
  await editor.getByRole('link', { name: '下の階層へ' }).click();
  await expect(editor).toContainText('出発点');

  // The modifier follows the link, down into a folder and back out of it.
  const knowledge = page
    .locator('.brain-panel')
    .getByRole('region', { name: 'Knowledge', exact: true });
  const wiki = knowledge.getByRole('button', { name: 'wiki', exact: true });
  const deep = knowledge.getByRole('button', { name: 'deep', exact: true });
  await expect(wiki).toHaveAttribute('aria-expanded', 'false');
  await expect(wiki).not.toBeInViewport();
  await editor.getByRole('link', { name: '下の階層へ' }).click({ modifiers: ['ControlOrMeta'] });
  await expect(editor).toContainText('深いページ');
  // The explorer follows the file on the stage: its folder opens and its row comes into view.
  await expect(wiki).toHaveAttribute('aria-expanded', 'true');
  await expect(deep).toHaveAttribute('aria-current', 'page');
  await expect(deep).toBeInViewport();
  // A folder closed afterwards stays closed, and a folded section opens for the next file.
  await wiki.click();
  await expect(deep).toHaveCount(0);
  const knowledgeToggle = knowledge.locator('.section-toggle');
  await knowledgeToggle.click();
  await expect(knowledgeToggle).toHaveAttribute('aria-expanded', 'false');
  await editor.getByRole('link', { name: '上の階層へ' }).click({ modifiers: ['ControlOrMeta'] });
  await expect(editor).toContainText('到着点');
  await expect(knowledgeToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(knowledge.getByRole('button', { name: 'arrival', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(wiki).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: 'topic', exact: true }).click();
  await expect(editor).toContainText('出発点');

  // What irori has to say of a link is in the status bar, in view wherever the page is scrolled.
  const notice = page.getByRole('contentinfo').getByRole('status');

  // Unsaved work is carried through the link, not lost to it.
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' 追記');
  await editor.getByRole('link', { name: '下の階層へ' }).click({ modifiers: ['ControlOrMeta'] });
  await expect(editor).toContainText('深いページ');
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  await expect(editor).toContainText('追記');

  // The reverse: which notes point at the one being read, kept current while the
  // list is open, and going to one of them lands on its link.
  await page.getByRole('button', { name: 'arrival', exact: true }).click();
  await expect(editor).toContainText('到着点');
  // The link button counts the notes that lead here and lists them in a popover.
  const backlinksButton = page.getByRole('button', { name: /^リンク元/ });
  const backlinks = page.getByRole('dialog', { name: 'リンク元', exact: true });
  await expect(backlinksButton).toHaveAttribute('aria-label', 'リンク元 1 件');
  await backlinksButton.click();
  await expect(backlinks).toContainText('1 件のリンク');
  const backlink = backlinks.getByRole('button', { name: /wiki\/deep\.md/ });
  await expect(backlink).toContainText('3 行目');
  await expect(backlink).toContainText('[上の階層へ](../arrival.md)');

  // A note written while the list is open joins it with nothing pressed.
  await writeFile(path.join(root, 'late.md'), '# 遅れて書いたページ\n\n[**到着点**](arrival.md)\n');
  await expect(backlinks).toContainText('2 件のリンク');
  await expect(backlinks.getByRole('button', { name: /late\.md/ })).toContainText('3 行目');

  // Going to one of them selects its link in the note that carries it.
  await backlink.click();
  await expect(backlinks).toBeHidden();
  await expect(editor).toContainText('深いページ');
  await expect(notice).toHaveText('3 行目のリンクを選択しました。');
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe('上の階層へ');

  // A note nothing points at says so, not what the note before it was told.
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  await expect(editor).toContainText('出発点');
  await backlinksButton.click();
  await expect(backlinks).toContainText('None');
  await backlinks.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(backlinks).toBeHidden();

  // Renaming a page rewrites the links that led to it; the dialog says what will change.
  await page.getByRole('button', { name: 'arrival', exact: true }).click();
  await expect(editor).toContainText('到着点');
  await page.getByRole('button', { name: 'その他', exact: true }).click();
  await page.getByRole('menuitem', { name: '名前・場所', exact: true }).click();
  const move = page.getByRole('dialog', { name: '名前と場所', exact: true });
  await expect(move).toContainText('参照元 2 件・リンク 2 件を更新');
  await move.getByLabel('名前', { exact: true }).fill('到着');
  await move.getByRole('button', { name: '変更する', exact: true }).click();
  await expect(move).toHaveCount(0);
  await expect(page.locator('.status-message')).toContainText(
    '参照元 2 件のノートの 2 件のリンクを更新しました。',
  );
  expect(await readFile(path.join(root, 'wiki', 'deep.md'), 'utf8')).toBe(
    '# 深いページ\n\n[上の階層へ](../到着.md)\n',
  );

  // `[[` offers the vault's pages; the one chosen is written as a relative link, with its
  // title as the text.
  await knowledge.getByRole('button', { name: 'drafts', exact: true }).click();
  await knowledge.getByRole('button', { name: 'typing', exact: true }).click();
  await editor.getByText('item one', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [[見');
  const pages = page.getByRole('listbox', { name: 'ページ' });
  // The page of that name, and one to be named so.
  await expect(pages.getByRole('option')).toHaveCount(2);
  await expect(pages.getByRole('option').first()).toHaveAccessibleName('見本');
  await page.keyboard.press('Enter');
  await expect(pages).toHaveCount(0);
  await page.keyboard.type(' next');
  await expect.poll(() => readFile(typing, 'utf8')).toContain('item one [見本](../見本.md) next\n');

  // The link box of the selection toolbar picks with the same rows.
  // Pressed at its start: the editor passes over a key that moves the caret right after a press.
  await editor.getByText('First paragraph plain text here.').click({ position: { x: 1, y: 8 } });
  for (let at = 0; at < 'First paragraph '.length; at++) await page.keyboard.press('ArrowRight');
  for (let at = 0; at < 'plain'.length; at++) await page.keyboard.press('Shift+ArrowRight');
  await page.locator('.milkdown-toolbar [data-toolbar-item="link"]').click();
  const address = page.getByRole('combobox', { name: 'リンク先' });
  await expect(address).toBeFocused();
  await page.keyboard.type('deep');
  await expect(pages.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(address).toHaveCount(0);
  await expect(editor).toBeFocused();
  await expect
    .poll(() => readFile(typing, 'utf8'))
    .toContain('First paragraph [plain](../wiki/deep.md) text here.\n');

  // The list's last row links to a page not written yet, which the link says it is.
  await editor.getByText('item one').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [[later');
  await expect(pages.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(editor.locator('.link-missing')).toHaveText('later');
  // With the caret in the link, the keyboard reaches the same offer.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ControlOrMeta+Enter');
  const make = page.getByRole('button', { name: 'later を作成', exact: true });
  await expect(make).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toBeFocused();
  // A press on it offers the page too, which is made where the link leads.
  await editor.getByRole('link', { name: 'later' }).click();
  await make.click();
  await expect(page.locator('.crumbs')).toContainText('later');
  await expect(editor).toContainText('later');
  const made = path.join(root, 'drafts', 'later.md');
  await expect.poll(() => readFile(made, 'utf8')).toBe('# later\n\n');
  // The new page is written in at once, from the end of its title.
  await expect(editor).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('First words');
  await expect.poll(() => readFile(made, 'utf8')).toBe('# later\n\nFirst words\n\n');

  // A relative path is copied as it is read from the note on show.
  if ((await wiki.getAttribute('aria-expanded')) !== 'true') await wiki.click();
  await deep.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '相対パスをコピー', exact: true }).click();
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe('../wiki/deep.md');

  if (errors.length) throw Error(`Renderer errors: ${errors.join('\n')}`);
  console.log(
    'Link UI smoke passed: relative links followed down and up with the explorer following, back to the link from a list that keeps itself current, links rewritten by a rename, pages picked with [[ and in the link box, a page not written yet marked and made, and a relative path copied from the note on show.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
