import { _electron as electron, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// A disposable knowledge base with one page whose frontmatter sits above the
// body, so a line found in the rendered view has to count the lines the
// properties hold. No provider or model process is started.
const base = await mkdtemp(path.join(tmpdir(), 'irori comments UI '));
const root = path.join(base, 'Knowledge');
await mkdir(root, { recursive: true });
execFileSync('git', ['init', '--quiet', root]);
execFileSync('git', ['-C', root, 'config', 'user.email', 'comment.person@example.com']);
const text =
  '---\ntitle: Topic\n---\n# Topic\n\nA claim that needs a source.\n\nSame words.\n\nSame words.\n\n' +
  'Cited here.[^src] Then more.\n\n[^src]: A source.\n';
await writeFile(path.join(root, 'topic.md'), text);
await writeFile(path.join(root, 'other.md'), '# Other\n');
await writeFile(
  path.join(root, 'long.md'),
  Array.from({ length: 60 }, (_, index) => `Passage ${index + 1}.\n`).join('\n'),
);

const files = new FileService(path.join(base, 'device'));
await files.init();
await files.register(root, 'コメントのKB', 'personal');
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '.'],
  env,
});
const errors: string[] = [];
const commentsFile = path.join(root, '.irori', 'comments', 'topic.md.json');
const saved = async () => JSON.parse(await readFile(commentsFile, 'utf8'));

/** Selects `words` in the `index`-th paragraph of the rendered note that has them. */
async function select(page: Page, words: string, index = 0) {
  await page.locator('.ProseMirror').evaluate(
    (element, [words, index]) => {
      const paragraphs = [...element.querySelectorAll('p')].filter((p) =>
        p.textContent?.includes(words as string),
      );
      const node = paragraphs[index as number].firstChild!;
      const at = node.textContent!.indexOf(words as string);
      (element as HTMLElement).focus();
      getSelection()!.setBaseAndExtent(node, at, node, at + (words as string).length);
    },
    [words, index] as const,
  );
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe(words);
}
/** Which paragraph having `words` holds the selection, or -1. */
const selectedParagraph = (page: Page, words: string) =>
  page.locator('.ProseMirror').evaluate((element, words) => {
    const paragraphs = [...element.querySelectorAll('p')].filter((p) =>
      p.textContent?.includes(words),
    );
    const anchor = getSelection()!.anchorNode;
    return paragraphs.findIndex((p) => anchor && p.contains(anchor));
  }, words);

try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /コメントのKB/ }).check();
  await page.getByLabel('ワークスペース名').fill('Comments workspace');
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('A claim that needs a source.');

  // A selection becomes the comment's quote, with the line of the file it is on: here the
  // second of two paragraphs that read the same.
  await select(page, 'Same words.', 1);
  await page.getByRole('button', { name: 'コメント', exact: true }).click();
  const popover = page.locator('.comments-popover');
  await expect(popover.locator('.comment-quote.selected')).toHaveText('Same words.');
  await expect(popover.getByLabel('新しいコメント')).toBeFocused();
  await page.keyboard.insertText('どの資料？');
  await popover.getByRole('button', { name: '追加', exact: true }).click();
  await expect(popover.locator('.comment-list li')).toHaveCount(1);
  expect((await saved()).comments[0]).toMatchObject({
    quote: 'Same words.',
    line: 10,
    body: 'どの資料？',
    by: 'human:comment.person',
  });
  // The note's bytes are untouched.
  expect(await readFile(path.join(root, 'topic.md'), 'utf8')).toBe(text);

  // Without a selection the comment is about the whole note.
  await page.keyboard.press('Escape');
  await editor.locator('h1').click();
  await page.getByRole('button', { name: 'コメント 1 件', exact: true }).click();
  await expect(popover.getByLabel('新しいコメント')).toBeFocused();
  await expect(popover.locator('.comment-quote.selected')).toHaveCount(0);
  await popover.getByLabel('新しいコメント').fill('全体に出典が足りない');
  await popover.getByRole('button', { name: '追加', exact: true }).click();
  await expect(popover.locator('.comment-list li')).toHaveCount(2);
  expect((await saved()).comments[1]).not.toHaveProperty('quote');

  // A quote in the list selects its passage in the note, the right one of the two.
  await popover.locator('button.comment-quote', { hasText: 'Same words.' }).click();
  await expect(popover).toBeHidden();
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Same words.');
  await expect.poll(() => selectedParagraph(page, 'Same words.')).toBe(1);

  // The selection's toolbar comments where the passage is, without going to the note bar.
  // A footnote mark inside the passage is quoted as the file writes it.
  const cited = editor.locator('p', { hasText: 'Cited here.' });
  await cited.evaluate((paragraph) => {
    (paragraph.closest('.ProseMirror') as HTMLElement).focus();
    getSelection()!.setBaseAndExtent(paragraph.firstChild!, 0, paragraph.lastChild!, 5);
  });
  const toolbarComment = page.getByRole('button', { name: '選択箇所にコメント', exact: true });
  // The marks beside it are named in the interface's language too.
  await expect(page.getByRole('button', { name: '太字', exact: true })).toBeVisible();
  // Toolbar marks use the note bar's ink. The speech bubble stays hollow (#732).
  const barInk = await page.locator('.crumb.layer').evaluate((el) => getComputedStyle(el).color);
  await expect(page.locator('[data-toolbar-item="bold"] svg')).toHaveCSS('fill', barInk);
  await expect(toolbarComment.locator('svg')).toHaveCSS('stroke', barInk);
  await expect(toolbarComment.locator('svg')).toHaveCSS('fill', 'none');
  await toolbarComment.click();
  await expect(popover.locator('.comment-quote.selected')).toHaveText('Cited here.[^src] Then');
  await expect(popover.getByLabel('新しいコメント')).toBeFocused();
  // The popover opens beside the passage, not under the note bar's button.
  await expect
    .poll(async () => {
      const passage = await cited.boundingBox();
      const near = await popover.boundingBox();
      return passage && near ? Math.abs(near.y - (passage.y + passage.height)) : Infinity;
    })
    .toBeLessThanOrEqual(40);
  await popover.getByLabel('新しいコメント').fill('ここも出典を');
  await popover.getByLabel('新しいコメント').press('ControlOrMeta+Enter');
  await expect(popover.locator('.comment-list li')).toHaveCount(3);
  expect((await saved()).comments[2]).toMatchObject({
    quote: 'Cited here.[^src] Then',
    line: 12,
    body: 'ここも出典を',
  });

  // A comment changed on disk — by an agent or a pull — shows in the list.
  const onDisk = await saved();
  onDisk.comments[1].body = 'エージェントが書き換えた';
  const rewritten = path.join(base, 'rewritten.json');
  await writeFile(rewritten, JSON.stringify(onDisk));
  await rename(rewritten, commentsFile);
  await expect(popover.getByText('エージェントが書き換えた')).toBeVisible();

  // Resolving removes a comment, and the keyboard is in the box again.
  const resolve = popover.getByRole('button', { name: '解決', exact: true });
  await resolve.first().press('Enter');
  await expect(popover.locator('.comment-list li')).toHaveCount(2);
  await expect(popover.getByLabel('新しいコメント')).toBeFocused();

  // A comment being written comes back after another note was opened in between.
  await page.keyboard.press('Escape');
  await expect(popover.getByLabel('新しいコメント')).toBeHidden();
  await page.getByRole('button', { name: 'コメント 2 件', exact: true }).press('Enter');
  await expect(popover.getByLabel('新しいコメント')).toBeFocused();
  await popover.getByLabel('新しいコメント').fill('書きかけのコメント');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'other', exact: true }).click();
  await expect(editor).toContainText('Other');
  await page.getByRole('button', { name: 'コメント', exact: true }).click();
  await expect(popover.getByLabel('新しいコメント')).toHaveValue('');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  await expect(editor).toContainText('A claim that needs a source.');
  await page.getByRole('button', { name: 'コメント 2 件', exact: true }).click();
  await expect(popover.getByLabel('新しいコメント')).toHaveValue('書きかけのコメント');

  // A comment whose passage was rewritten since says so, and the list stays open on it.
  await writeFile(path.join(root, 'topic.md'), text.replace('Cited here.[^src] Then', 'Now'));
  await expect(editor).not.toContainText('Cited here.');
  const gone = popover.locator('li', { hasText: 'ここも出典を' });
  await gone.locator('button.comment-quote').click();
  await expect(gone.getByRole('status')).toHaveText('本文に見当たりません');
  await expect(popover.getByRole('status')).toHaveCount(1);

  // A comment opened from a passage far down closes with the passage where it was.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'long', exact: true }).click();
  const far = editor.getByText('Passage 40.', { exact: true });
  await far.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await select(page, 'Passage 40.');
  await expect(toolbarComment).toBeVisible();
  const top = async () => Math.round((await far.boundingBox())!.y);
  // The selection can scroll the note once more: read once it rests.
  let before = NaN;
  await expect
    .poll(async () => {
      const last = before;
      before = await top();
      return before === last;
    })
    .toBe(true);
  await toolbarComment.click();
  await expect(popover.getByLabel('新しいコメント')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(editor).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Passage 40.');
  await expect.poll(top).toBe(before);

  if (errors.length) throw Error(`Renderer errors: ${errors.join('\n')}`);
  console.log(
    'Comments UI smoke passed: the second of two identical passages quoted with its line in the file under frontmatter and found again, a whole-note comment, a comment from the selection toolbar beside its passage with a footnote mark quoted as written, an on-disk change shown, a comment resolved, an unsent comment kept across a note switch, a passage no longer in the note said to be gone, and a passage left in its place as its comment closes.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
