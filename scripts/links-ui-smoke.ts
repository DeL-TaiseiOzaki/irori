import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { AuthorshipStore } from '../src/knowledge/authorship';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

// Real disposable notes linking to each other by relative path, as the recommended
// knowledge base writes them. No provider or model process is started.
const base = await mkdtemp(path.join(tmpdir(), 'irori links UI '));
const root = path.join(base, 'Knowledge');
await mkdir(path.join(root, 'wiki'), { recursive: true });
const files = new FileService(path.join(base, 'device'));
await files.init();
const space = await files.register(root, 'リンクのKB', 'personal');
await writeFile(
  path.join(root, 'topic.md'),
  '# 出発点\n\n[下の階層へ](wiki/deep.md)\n\n[まだ無いページ](planned.md)\n',
);
await writeFile(
  path.join(root, 'wiki', 'deep.md'),
  '# 深いページ\n\n[上の階層へ](../arrival.md)\n',
);
await writeFile(path.join(root, 'arrival.md'), '# 到着点\n');
await writeFile(
  path.join(root, 'typing.md'),
  '# 書き方\n\nEND\n\nFirst paragraph plain text here.\n\n- item one\n\nLINK\n',
);
// Enough notes that the explorer scrolls, the folders above them all.
for (let n = 1; n <= 40; n++)
  await writeFile(path.join(root, `memo-${String(n).padStart(2, '0')}.md`), `# Memo ${n}\n`);
await new AuthorshipStore(files.dataDir).observe(
  { scopeId: space.scopeId, path: 'arrival.md' },
  '# 到着点\n',
  '',
);
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '.'],
  env,
});
const errors: string[] = [];
try {
  const page = await app.firstWindow();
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

  // A link to a page not written yet is marked, and the modifier offers to make it.
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  await expect(editor).toContainText('出発点');
  await expect(editor.locator('.link-missing')).toHaveText('まだ無いページ');
  await editor
    .getByRole('link', { name: 'まだ無いページ' })
    .click({ modifiers: ['ControlOrMeta'] });
  const offer = page.getByRole('button', { name: 'planned を作成', exact: true });
  await expect(offer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(offer).toHaveCount(0);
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
  const late = backlinks.getByRole('button', { name: /late\.md/ });
  await expect(late).toContainText('3 行目');

  // A formatted label is not on screen as written: the note opens at the link's paragraph.
  await late.click();
  await expect(backlinks).toBeHidden();
  await expect(editor).toContainText('遅れて書いたページ');
  await expect(notice).toHaveText('3 行目に移動しました。');

  // A plain label is selected in the note that carries it.
  await page.getByRole('button', { name: 'arrival', exact: true }).click();
  await expect(editor).toContainText('到着点');
  await backlinksButton.click();
  await backlink.click();
  await expect(backlinks).toBeHidden();
  await expect(editor).toContainText('深いページ');
  await expect(notice).toHaveText('3 行目のリンクを選択しました。');
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe('上の階層へ');

  // A note nothing points at says so.
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  await expect(editor).toContainText('出発点');
  await backlinksButton.click();
  await expect(backlinks).toContainText('このノートへのリンクはありません。');
  await backlinks.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(backlinks).toBeHidden();

  // Renaming a page rewrites the links that led to it; the dialog says what will change.
  const metadata =
    '---\nrelations: [{rel: uses, target: arrival.md}]\nsources: [{resource: arrival.md}]\n---\nReference page\n';
  await writeFile(path.join(root, 'metadata.md'), metadata);
  await page.getByRole('button', { name: 'arrival', exact: true }).click();
  await expect(editor).toContainText('到着点');
  await page.getByRole('button', { name: 'その他', exact: true }).click();
  await page.getByRole('menuitem', { name: '名前・場所', exact: true }).click();
  const move = page.getByRole('dialog', { name: '名前と場所', exact: true });
  await expect(move).toContainText('参照元 3 件・リンク 4 件を更新');
  await move.getByLabel('名前', { exact: true }).fill('到着');
  await move.getByRole('button', { name: '変更する', exact: true }).click();
  await expect(move).toHaveCount(0);
  const status = page.locator('.status-message');
  await expect(status).toContainText('参照元 3 件のノートの 4 件のリンクを更新しました。');
  expect(await readFile(path.join(root, 'metadata.md'), 'utf8')).toBe(
    metadata.replaceAll('arrival.md', '到着.md'),
  );
  expect(
    await page.evaluate(
      async (id) => (await window.irori.noteAuthorship(id, '到着.md', '# 到着点\n')).lines,
      space.scopeId,
    ),
  ).toEqual([true, false]);
  expect(await readFile(path.join(root, 'wiki', 'deep.md'), 'utf8')).toBe(
    '# 深いページ\n\n[上の階層へ](../到着.md)\n',
  );
  expect(await readFile(path.join(root, 'late.md'), 'utf8')).toBe(
    '# 遅れて書いたページ\n\n[**到着点**](到着.md)\n',
  );
  await backlinksButton.click();
  await expect(backlinks).toContainText('[上の階層へ](../到着.md)');
  await backlinks.getByRole('button', { name: /wiki\/deep\.md/ }).click();
  await expect(editor).toContainText('深いページ');
  await editor.getByRole('link', { name: '上の階層へ' }).click({ modifiers: ['ControlOrMeta'] });
  await expect(editor).toContainText('到着点');
  await expect(page.locator('.crumbs')).toContainText('到着');

  // Moving a page into a folder rewrites its own links so they still lead where they did.
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  await expect(editor).toContainText('出発点');
  await page.getByRole('button', { name: 'その他', exact: true }).click();
  await page.getByRole('menuitem', { name: '名前・場所', exact: true }).click();
  // No page links here, so the dialog says nothing about them.
  await expect(move.locator('.hint')).toHaveCount(0);
  await move.getByLabel('移動先', { exact: true }).fill('wiki');
  await move.getByRole('button', { name: '変更する', exact: true }).click();
  await expect(move).toHaveCount(0);
  await expect(status).toContainText('このノート内 2 件のリンクを更新しました。');
  const movedTopic = await readFile(path.join(root, 'wiki', 'topic.md'), 'utf8');
  expect(movedTopic).toContain('[下の階層へ](deep.md)');
  expect(movedTopic).toContain('](../planned.md)');
  await editor.getByRole('link', { name: '下の階層へ' }).click({ modifiers: ['ControlOrMeta'] });
  await expect(editor).toContainText('深いページ');

  // A link typed as the docs write it is a link, not escaped text.
  const typing = path.join(root, 'typing.md');
  await page.getByRole('button', { name: 'typing', exact: true }).click();
  await editor.getByText('END', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [the first note](First%20note.md)');
  await expect(editor.getByRole('link', { name: 'the first note' })).toBeVisible();
  await expect
    .poll(() => readFile(typing, 'utf8'), { timeout: 10000 })
    .toContain('\nEND [the first note](First%20note.md)\n');
  // What is written at the link's end is not part of its name, also when the caret comes
  // there from inside; what is written inside is.
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect
    .poll(() => readFile(typing, 'utf8'), { timeout: 10000 })
    .toContain('\nEND [the first note](First%20note.md)!\n');
  await page.keyboard.press('Backspace');
  for (const key of ['ArrowLeft', 'ArrowLeft', '-', 'ArrowRight', 'ArrowRight'])
    await page.keyboard.press(key);
  await page.keyboard.type(' later');
  await expect
    .poll(() => readFile(typing, 'utf8'), { timeout: 10000 })
    .toContain('\nEND [the first no-te](First%20note.md) later\n');

  // A copy that ends at the start of the next block carries only what was selected.
  await editor.getByText('First paragraph plain text here.').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ControlOrMeta+c');
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe('First paragraph plain text here.');

  // An address pasted over selected words links them instead of replacing them.
  await app.evaluate(({ clipboard }) => clipboard.writeText('https://example.com/page'));
  await editor.getByText('LINK', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(editor.getByRole('link', { name: 'LINK' })).toBeVisible();
  await expect
    .poll(() => readFile(typing, 'utf8'), { timeout: 10000 })
    .toContain('\n[LINK](https://example.com/page)\n');

  // `[[` offers the vault's pages; the one chosen is written as a relative link, with its
  // title as the text.
  await editor.getByText('item one', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [[到');
  const pages = page.getByRole('listbox', { name: 'ページ' });
  // The page of that name, and one to be named so.
  await expect(pages.getByRole('option')).toHaveCount(2);
  await expect(pages.getByRole('option').first()).toHaveAccessibleName('到着');
  await page.keyboard.press('Enter');
  await expect(pages).toHaveCount(0);
  await page.keyboard.type(' next');
  await expect
    .poll(() => readFile(typing, 'utf8'), { timeout: 10000 })
    .toContain('item one [到着](到着.md) next\n');

  // The link box of the selection toolbar picks with the same rows.
  await editor.getByText('First paragraph plain text here.').click();
  await page.keyboard.press('Home');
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
    .poll(() => readFile(typing, 'utf8'), { timeout: 10000 })
    .toContain('First paragraph [plain](wiki/deep.md) text here.\n');

  // The list's last row links to a page to be. A wiki link in a file offers it as well.
  await editor.getByText('item one').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [[later');
  await expect(pages.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await page.keyboard.type(' and [[wiki/deep]]');
  await expect(editor.locator('.link-missing').last()).toHaveText('later');
  await expect
    .poll(() => readFile(typing, 'utf8'), { timeout: 10000 })
    .toContain(' [later](later.md) and [[wiki/deep]]\n');

  // A press on a link to nothing offers the page, which is made where the link leads.
  await editor.getByText('item one').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [an idea](ideas/next.md)');
  await expect(editor.locator('.link-missing').filter({ hasText: 'an idea' })).toBeVisible();
  // With the caret in the link, the keyboard reaches the same offer.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ControlOrMeta+Enter');
  const make = page.getByRole('button', { name: 'next を作成', exact: true });
  await expect(make).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toBeFocused();
  await editor.getByRole('link', { name: 'an idea' }).click();
  await make.click();
  await expect(page.locator('.crumbs')).toContainText('next');
  await expect(editor).toContainText('next');
  await expect.poll(() => readFile(path.join(root, 'ideas', 'next.md'), 'utf8')).toBe('# next\n\n');
  // The new page is written in at once, from the end of its title.
  await expect(editor).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('First words');
  await expect
    .poll(() => readFile(path.join(root, 'ideas', 'next.md'), 'utf8'))
    .toBe('# next\n\nFirst words\n\n');

  // A relative path is copied as it is read from the note on show.
  if ((await wiki.getAttribute('aria-expanded')) !== 'true') await wiki.click();
  await deep.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '相対パスをコピー', exact: true }).click();
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe('../wiki/deep.md');

  if (errors.length) throw Error(`Renderer errors: ${errors.join('\n')}`);
  console.log(
    'Link UI smoke passed: relative links followed down and up with the explorer following, a missing page marked and made, pages picked with [[ and in the link box, a relative path copied from the note on show, and back to the link from a list that keeps itself current; links rewritten by a rename and a move; a link typed as Markdown and written after and inside, a copy that stops at the next block, and an address pasted over words.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
