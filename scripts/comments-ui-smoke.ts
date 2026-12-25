import { _electron as electron, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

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
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /コメントのKB/ }).check();
  await page.getByLabel('ワークスペース名').fill('Comments workspace');
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  await page.getByRole('button', { name: 'topic', exact: true }).click();
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('A claim that needs a source.');

  // A selection becomes the comment's quote, with the line of the file it is on.
  await select(page, 'needs a source');
  await page.getByRole('button', { name: 'コメント', exact: true }).click();
  const popover = page.locator('.comments-popover');
  await expect(popover.locator('.comment-quote.selected')).toHaveText('needs a source');
  await expect(popover.getByLabel('新しいコメント')).toBeFocused();
  await page.keyboard.insertText('どの資料？');
  await popover.getByRole('button', { name: '追加', exact: true }).click();
  await expect(popover.locator('.comment-list li')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'コメント 1 件', exact: true })).toBeVisible();
  const first = (await saved()).comments[0];
  if (
    first.quote !== 'needs a source' ||
    first.line !== 6 ||
    first.body !== 'どの資料？' ||
    first.by !== 'human:comment.person'
  )
    throw Error(`Unexpected comment: ${JSON.stringify(first)}`);
  // The note's bytes are untouched.
  if ((await readFile(path.join(root, 'topic.md'), 'utf8')) !== text)
    throw Error('Commenting changed the note');

  // The second of two identical paragraphs keeps its own line and is found again.
  await page.keyboard.press('Escape');
  await select(page, 'Same words.', 1);
  await page.getByRole('button', { name: 'コメント 1 件', exact: true }).click();
  await popover.getByLabel('新しいコメント').fill('重複');
  await popover.getByLabel('新しいコメント').press('ControlOrMeta+Enter');
  await expect(popover.locator('.comment-list li')).toHaveCount(2);
  if ((await saved()).comments[1].line !== 10)
    throw Error(`Wrong line for the second paragraph: ${JSON.stringify(await saved())}`);

  // Without a selection the comment is about the whole note.
  await page.keyboard.press('Escape');
  await editor.locator('h1').click();
  await page.getByRole('button', { name: 'コメント 2 件', exact: true }).click();
  await expect(popover.locator('.comment-quote.selected')).toHaveCount(0);
  await popover.getByLabel('新しいコメント').fill('全体に出典が足りない');
  await popover.getByRole('button', { name: '追加', exact: true }).click();
  await expect(popover.locator('.comment-list li')).toHaveCount(3);
  // The comment button sits beside the backlinks button without repeating it.
  await expect(page.locator('.stage-actions .backlinks-trigger')).toHaveCount(1);
  if ('quote' in (await saved()).comments[2]) throw Error('A note comment carried a quote');

  // A quote in the list selects its passage in the note.
  await popover.locator('button.comment-quote', { hasText: 'Same words.' }).click();
  await expect(popover).toBeHidden();
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Same words.');
  await expect.poll(() => selectedParagraph(page, 'Same words.')).toBe(1);
  await page.getByRole('button', { name: 'コメント 3 件', exact: true }).click();
  await popover.locator('button.comment-quote', { hasText: 'needs a source' }).click();
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('needs a source');

  // The selection's toolbar comments where the passage is, without going to the note bar.
  await select(page, 'A claim');
  const toolbarComment = page.getByRole('button', { name: '選択箇所にコメント', exact: true });
  await expect(toolbarComment).toBeVisible();
  // The marks beside it are named in the interface's language too.
  await expect(page.getByRole('button', { name: '太字', exact: true })).toBeVisible();
  // Toolbar marks use the note bar's ink. The speech bubble stays hollow (#732).
  const barInk = await page.locator('.crumb.layer').evaluate((el) => getComputedStyle(el).color);
  await expect(page.locator('[data-toolbar-item="bold"] svg')).toHaveCSS('fill', barInk);
  await expect(toolbarComment.locator('svg')).toHaveCSS('stroke', barInk);
  await expect(toolbarComment.locator('svg')).toHaveCSS('fill', 'none');
  await toolbarComment.click();
  await expect(popover.locator('.comment-quote.selected')).toHaveText('A claim');
  await expect(popover.getByLabel('新しいコメント')).toBeFocused();
  // The popover opens beside the passage, not under the note bar's button.
  const passage = await page
    .locator('.ProseMirror p', { hasText: 'A claim that needs a source.' })
    .boundingBox();
  const near = await popover.boundingBox();
  if (!passage || !near || Math.abs(near.y - (passage.y + passage.height)) > 40)
    throw Error(`The comment opened away from the passage: ${JSON.stringify({ passage, near })}`);
  await popover.getByLabel('新しいコメント').fill('ここも出典を');
  await popover.getByLabel('新しいコメント').press('ControlOrMeta+Enter');
  await expect(popover.locator('.comment-list li')).toHaveCount(4);
  const fourth = (await saved()).comments[3];
  if (fourth.quote !== 'A claim' || fourth.body !== 'ここも出典を')
    throw Error(`Unexpected toolbar comment: ${JSON.stringify(fourth)}`);
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();

  // A passage across a footnote mark is quoted as the file writes it, and found again.
  await editor.evaluate((element) => {
    const paragraph = [...element.querySelectorAll('p')].find((p) =>
      p.textContent?.includes('Cited here.'),
    )!;
    (element as HTMLElement).focus();
    getSelection()!.setBaseAndExtent(paragraph.firstChild!, 0, paragraph.lastChild!, 5);
  });
  await expect
    .poll(() => page.evaluate(() => getSelection()!.toString()))
    .toBe('Cited here.src Then');
  await page.getByRole('button', { name: 'コメント 4 件', exact: true }).click();
  await expect(popover.locator('.comment-quote.selected')).toHaveText('Cited here.[^src] Then');
  await popover.getByLabel('新しいコメント').fill('出典の確認');
  await popover.getByLabel('新しいコメント').press('ControlOrMeta+Enter');
  await expect(popover.locator('.comment-list li')).toHaveCount(5);
  const fifth = (await saved()).comments[4];
  if (fifth.quote !== 'Cited here.[^src] Then' || fifth.line !== 12)
    throw Error(`Unexpected comment across a footnote: ${JSON.stringify(fifth)}`);
  await page.keyboard.press('Escape');
  await editor.locator('h1').click();
  await page.getByRole('button', { name: 'コメント 5 件', exact: true }).click();
  await popover.locator('button.comment-quote', { hasText: 'Cited here.' }).click();
  await expect
    .poll(() => page.evaluate(() => getSelection()!.toString()))
    .toBe('Cited here.src Then');

  // A comment changed on disk — by an agent or a pull — shows in the list.
  const onDisk = await saved();
  onDisk.comments[2].body = 'エージェントが書き換えた';
  await writeFile(commentsFile, JSON.stringify(onDisk));
  await page.getByRole('button', { name: 'コメント 5 件', exact: true }).click();
  await expect(popover.getByText('エージェントが書き換えた')).toBeVisible({ timeout: 10000 });

  // Resolving removes a comment; the last one takes its file with it.
  for (let left = 5; left > 0; left--) {
    const resolve = popover.getByRole('button', { name: '解決', exact: true }).first();
    if (left === 1) await resolve.press('Enter');
    else await resolve.click();
    await expect(popover.locator('.comment-list li')).toHaveCount(left - 1);
    await expect(popover.getByLabel('新しいコメント')).toBeFocused();
  }
  await expect(page.getByRole('button', { name: 'コメント', exact: true })).toBeVisible();
  const gone = await stat(commentsFile).then(
    () => false,
    () => true,
  );
  if (!gone) throw Error('The comments file stayed after the last comment was resolved');

  // A comment being written comes back after another note was opened in between.
  await page.keyboard.press('Escape');
  await expect(popover.getByLabel('新しいコメント')).toBeHidden();
  await page.getByRole('button', { name: 'コメント', exact: true }).press('Enter');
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
  await page.getByRole('button', { name: 'コメント', exact: true }).click();
  await expect(popover.getByLabel('新しいコメント')).toHaveValue('書きかけのコメント');

  // A comment opened from a passage far down closes with the passage where it was.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'long', exact: true }).click();
  const far = editor.getByText('Passage 40.', { exact: true });
  await far.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await select(page, 'Passage 40.');
  const top = async () => Math.round((await far.boundingBox())!.y);
  const before = await top();
  for (const close of [
    () => page.keyboard.press('Escape'),
    () => popover.getByRole('button', { name: '閉じる', exact: true }).click(),
  ]) {
    await toolbarComment.click();
    await expect(popover.getByLabel('新しいコメント')).toBeFocused();
    await close();
    await expect(popover).toBeHidden();
    await expect(editor).toBeFocused();
    await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Passage 40.');
    expect(await top()).toBe(before);
  }

  if (errors.length) throw Error(`Renderer errors: ${errors.join('\n')}`);
  console.log(
    'Comments UI smoke passed: a selection quoted with its file line under frontmatter, the second of two identical paragraphs told apart, a whole-note comment, quotes selecting their passage, a comment from the selection toolbar beside the passage, a passage across a footnote mark quoted as written, an on-disk change shown, resolving down to no file, an unsent comment kept across a note switch, and a passage left in its place as its comment closes.',
  );
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
