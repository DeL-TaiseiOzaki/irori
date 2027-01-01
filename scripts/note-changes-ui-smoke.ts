import { _electron as electron, type Locator } from '@playwright/test';
import { chmod, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

const base = await mkdtemp(path.join(tmpdir(), 'irori note changes '));
const root = path.join(base, 'Notes');
await mkdir(root);
const files = new FileService(path.join(base, 'device'));
await files.init();
const space = await files.register(root, 'Review notes', 'personal');
const paragraphs = Array.from({ length: 22 }, (_, i) => `Paragraph ${i + 1}.`);
const original = '---\ntitle: Review\n---\n' + paragraphs.join('\n\n') + '\n';
const filename = path.join(root, 'review.md');
await writeFile(filename, original);
await writeFile(path.join(root, 'other.md'), '# Other note\n');
const third = path.join(root, 'third.md');
await writeFile(third, '# Third note\n');
const lost = path.join(root, 'lost.md');
await writeFile(lost, '# Lost note\n');
const locked = path.join(root, 'locked.md');
await writeFile(locked, '# Locked note\n\n```js\nconst a = 1;\n```\n');
await chmod(locked, 0o444);
const agentNote = path.join(root, 'agent.md');
await writeFile(
  agentNote,
  Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}.\n`).join('\n'),
);
const wrapped = path.join(root, 'wrapped.md');
const wide = (i: number) =>
  `段落 ${i}。${'何段にも折り返して表示される、とても長い一行。'.repeat(12)}`;
await writeFile(
  wrapped,
  [...Array(40).keys(), 'Landmark.', ...Array(10).keys()]
    .map((i) => (typeof i === 'number' ? wide(i) : i))
    .join('\n\n') + '\n',
);
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      ...holdingRequests,
      '.',
    ],
    env,
  });
const firstPage = async () => {
  const window = await firstWindow(app);
  window.on('pageerror', (error) => errors.push(String(error)));
  return window;
};
/** Closes the window as the person does, which leaves irori. */
const closeWindow = async () => {
  const exited = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await exited;
  closed = true;
};
let closed = false;
let app = await launch();
const requests = windowRequests(() => app);
try {
  let page = await firstPage();
  const saveState = () => page.locator('.stage-actions .save-state');
  /** Once the window has taken in what it was answered before now, and drawn it. */
  const drawn = () =>
    page.evaluate(async (scopeId) => {
      await window.irori.trashedNotes(scopeId);
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, space.scopeId);
  /**
   * Once the autosave (1 s) of what was typed before now would have asked for its save. A
   * page's timers come due in order: this one is set after the autosave's and is longer.
   */
  const pastAutosave = () =>
    page.evaluate(async (scopeId) => {
      await new Promise((done) => setTimeout(done, 1001));
      await window.irori.trashedNotes(scopeId);
    }, space.scopeId);
  /** Another program changes a file while the words just typed are not saved in it yet. */
  const beforeSaving = async (type: () => Promise<void>, change: () => Promise<void>) => {
    await requests.hold('save');
    await type();
    await change();
    await requests.release();
  };
  await page.getByRole('checkbox', { name: /Review notes/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  const open = (name: string) =>
    page.locator('.brain-panel').getByRole('button', { name, exact: true }).click();
  const more = page.getByRole('button', { name: 'その他', exact: true });
  const review = page.getByRole('region', { name: '開いてからの変更', exact: true });
  const showReview = async () => {
    await more.click();
    await page.getByRole('menuitemcheckbox', { name: '開いてからの変更' }).click();
    await page.keyboard.press('Escape');
    await expect(review).toBeVisible();
  };
  const home = () =>
    page
      .getByRole('navigation', { name: '場所' })
      .getByRole('button', { name: 'Review notes', exact: true })
      .click();
  await open('review');
  const rich = page.locator('.ProseMirror');
  // Edit distinct rendered paragraphs, then let autosave reach the real file.
  for (const i of [1, 20]) {
    await rich.getByText(paragraphs[i], { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' Updated.');
  }
  await expect.poll(() => readFile(filename, 'utf8')).toContain('Paragraph 21. Updated.');
  await showReview();
  const hunks = review.locator('.note-hunk');
  await expect(hunks).toHaveCount(2);
  await expect(hunks.nth(0)).toContainText('- Paragraph 2.');
  await expect(hunks.nth(1)).toContainText('+ Paragraph 21. Updated.');
  await expect(review).not.toContainText('Paragraph 10.');
  const source = page.locator('.document-editor.source .cm-content');
  // First switch to source, then navigate within the same editor. YAML counts as file lines.
  for (const [line, expected] of [
    [44, 'Paragraph 21. Updated.'],
    [6, 'Paragraph 2. Updated.'],
  ] as const) {
    await review.getByRole('button', { name: `ソースの ${line} 行目へ`, exact: true }).click();
    await expect(source).toBeFocused();
    await page.keyboard.press('Shift+End');
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(expected);
  }
  // The notice of a line gone to in the source goes with the source view.
  await review.getByRole('button', { name: 'ソースの 6 行目へ', exact: true }).click();
  const moved = page.getByText('6 行目に移動しました。', { exact: true });
  await expect(moved).toBeVisible();
  await more.click();
  await page.getByRole('menuitem', { name: 'ノート表示に戻る' }).click();
  await expect(rich).toContainText('Paragraph 21. Updated.');
  await expect(moved).toHaveCount(0);
  // A conflict that comes while the person writes leaves the line being written where it
  // is on screen: the bar takes the room above it, not the line.
  const caretTop = () =>
    page.evaluate(() => Math.round(getSelection()!.getRangeAt(0).getClientRects()[0].top));
  const writingAt = rich.getByText('Paragraph 21. Updated.', { exact: true });
  await writingAt.evaluate((paragraph) => paragraph.scrollIntoView({ block: 'end' }));
  await writingAt.click();
  await page.keyboard.press('End');
  const written = await caretTop();
  // A change outside that does not touch the line being written is joined to it: both are
  // on disk, the line stays where it is, and nothing is asked.
  await expect(saveState()).toHaveText('保存済み');
  const updated = await readFile(filename, 'utf8');
  await beforeSaving(
    () => page.keyboard.insertText(' Again.'),
    () =>
      writeFile(
        filename,
        updated.replace('Paragraph 2. Updated.', 'Paragraph 2. Updated. Outside.'),
      ),
  );
  await expect(rich).toContainText('Paragraph 2. Updated. Outside.');
  await expect.poll(() => readFile(filename, 'utf8')).toContain('Paragraph 21. Updated. Again.');
  expect(await readFile(filename, 'utf8')).toContain('Paragraph 2. Updated. Outside.');
  await expect(page.locator('.conflict')).toHaveCount(0);
  await expect(rich).toBeFocused();
  expect(Math.abs((await caretTop()) - written)).toBeLessThanOrEqual(1);
  // One on the same line cannot be joined, so it is asked about.
  await expect(saveState()).toHaveText('保存済み');
  const joined = await readFile(filename, 'utf8');
  await beforeSaving(
    () => page.keyboard.insertText(' Once more.'),
    () => writeFile(filename, joined.replace('Paragraph 21.', 'Paragraph 21, outside.')),
  );
  const writing = page.locator('.conflict[role="alert"]');
  await expect(writing).toBeVisible();
  expect(Math.abs((await caretTop()) - written)).toBeLessThanOrEqual(1);
  await writing.getByRole('button', { name: '編集を維持して手動で統合' }).click();
  await writing.getByRole('button', { name: '編集内容で上書き保存' }).click();
  await expect(writing).toHaveCount(0);
  await expect
    .poll(() => readFile(filename, 'utf8'))
    .toContain('Paragraph 21. Updated. Again. Once more.');
  // Once it is answered the text has the focus back, and the line is still where it was.
  await expect(rich).toBeFocused();
  await expect.poll(async () => Math.abs((await caretTop()) - written)).toBeLessThanOrEqual(1);
  await open('other');
  await expect(rich).toContainText('Other note');
  // An edit undone before it is saved takes back the draft it left on this device.
  const draftOf = async (name: string) => (await files.read(space.scopeId, name)).draft?.text;
  await rich.getByText('Other note', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('!');
  await expect.poll(() => draftOf('other.md')).toBe('# Other note!\n');
  await page.keyboard.press('Backspace');
  await expect.poll(() => draftOf('other.md')).toBeUndefined();
  await open('review');
  await showReview();
  await expect(review).toContainText('None');
  // A line far down among long ones is in view when the source opens for it, and when it is
  // gone to again there, and stays while the lines above it, not drawn until then, take
  // their height.
  await open('wrapped');
  await rich.getByText('Landmark.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' Updated.');
  await expect.poll(() => readFile(wrapped, 'utf8')).toContain('Landmark. Updated.');
  await showReview();
  const reached = page.locator('.cm-activeLine');
  /** Once a line has been at one place for ten frames: what is drawn above it moves it. */
  const atRest = (line: Locator) =>
    line.evaluate(async (element) => {
      let top = NaN;
      for (let still = 0; still < 10; still++) {
        await new Promise(requestAnimationFrame);
        const now = element.getBoundingClientRect().top;
        if (now !== top) still = 0;
        top = now;
      }
    });
  for (const from of ['the note', 'the top of the source']) {
    await review.getByRole('button', { name: /^ソースの \d+ 行目へ$/ }).click();
    await expect(source).toBeFocused();
    await expect(reached).toHaveText('Landmark. Updated.');
    await atRest(reached);
    await expect(reached, `from ${from}`).toBeInViewport({ ratio: 1 });
    await page.locator('#editor-main .document-scroll').evaluate((view) => view.scrollTo(0, 0));
    await expect(reached).not.toBeInViewport();
  }
  // What an agent writes to a saved note comes in around the cursor, in the page and in the
  // source: the line being written keeps its place, the next words land in it and on disk,
  // undo takes back only what the person typed, and the agent's lines stay in the agent's
  // own style.
  const agents = () => readFile(agentNote, 'utf8');
  const beside = async (view: Locator, line: string, before: string, lines: string) => {
    await view.getByText(line, { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' Saved.');
    await expect.poll(agents).toContain(`${line} Saved.\n`);
    await expect(saveState()).toHaveText('保存済み');
    const at = await caretTop();
    const theirs = (await agents()).replace(before, `${lines}\n\n${before}`);
    await writeFile(agentNote, theirs);
    await expect(view).toContainText(lines.split('\n').at(-1)!.replace(/^\* /, ''));
    await expect(view).toBeFocused();
    await expect.poll(async () => Math.abs((await caretTop()) - at)).toBeLessThanOrEqual(1);
    await page.keyboard.insertText(' Next.');
    await expect.poll(agents).toBe(theirs.replace(`${line} Saved.`, `${line} Saved. Next.`));
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(agents).toBe(theirs);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(agents).toBe(theirs.replace(' Saved.', ''));
  };
  await open('agent');
  await beside(rich, 'Paragraph 40.', 'Paragraph 30.', '***\n\n* By the agent\n* in its style');
  // While an input method holds text open, the version waits for its end.
  const ime = await page.context().newCDPSession(page);
  await ime.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 });
  await expect.poll(agents).toContain('Paragraph 40.か\n');
  await expect(saveState()).toHaveText('保存済み');
  await writeFile(agentNote, `${await agents()}\nWritten meanwhile.\n`);
  // The window has read it by then, and goes on waiting.
  await expect
    .poll(async () => (await requests.read('agent.md')).at(-1))
    .toContain('Written meanwhile.');
  await drawn();
  await expect(rich).not.toContainText('Written meanwhile.');
  await ime.send('Input.insertText', { text: 'か' });
  await expect(rich).toContainText('Written meanwhile.');
  await expect(writing).toHaveCount(0);
  await expect(saveState()).toHaveText('保存済み');
  // A line of a code block that an agent makes a paragraph of takes the next words with it.
  await writeFile(agentNote, `${await agents()}\n\`\`\`\nconst longer = 1;\nlet b;\n\`\`\`\n`);
  await rich.locator('.milkdown-code-block').scrollIntoViewIfNeeded();
  await rich.locator('.cm-line', { hasText: 'let b;' }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' Saved.');
  await expect.poll(agents).toContain('let b; Saved.\n```\n');
  await expect(saveState()).toHaveText('保存済み');
  const unfenced = (await agents()).replace('let b; Saved.\n```\n', '```\n\nlet b; Saved.\n');
  await writeFile(agentNote, unfenced);
  await expect(rich.locator('p', { hasText: 'let b; Saved.' })).toBeVisible();
  await page.keyboard.insertText(' Next.');
  await expect.poll(agents).toBe(unfenced.replace('let b; Saved.', 'let b; Saved. Next.'));
  await expect(saveState()).toHaveText('保存済み');
  // Behind the vault's home no line is on show to keep: the page comes back where it was left.
  const scrolled = () => page.locator('.document-scroll').evaluate((view) => view.scrollTop);
  const left = await scrolled();
  await home();
  await expect(rich).toBeHidden();
  await writeFile(agentNote, `Written at home.\n\n${await agents()}`);
  await expect(rich).toContainText('Written at home.');
  await page.getByRole('tab', { name: 'agent', exact: true }).click();
  await expect(rich).toBeVisible();
  await expect.poll(scrolled).toBe(left);
  await showReview();
  await review
    .getByRole('button', { name: /^ソースの \d+ 行目へ$/ })
    .first()
    .click();
  await expect(source).toBeFocused();
  await beside(source, 'Paragraph 10.', 'Paragraph 6.', 'In the source.');
  // A line the person took out and an agent wrote again stands there once, after an undo too.
  const whole = await agents();
  await source.getByText('Paragraph 12.', { exact: true }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Delete');
  await expect.poll(agents).toBe(whole.replace('Paragraph 12.', ''));
  await expect(saveState()).toHaveText('保存済み');
  await writeFile(agentNote, whole);
  await expect(source).toContainText('Paragraph 12.');
  await expect(source).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await source.getByText('Paragraph 12.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('Once.');
  await expect.poll(agents).toBe(whole.replace('Paragraph 12.', 'Paragraph 12.Once.'));
  // The disk version chosen over an edit ends what undo can take back, the words before it too.
  await expect(saveState()).toHaveText('保存済み');
  await beforeSaving(
    async () => {
      await page.keyboard.insertText(' Mine.');
      await requests.waiting(1);
    },
    async () => writeFile(agentNote, (await agents()).replace('Once.', 'Once. Theirs.')),
  );
  await page
    .locator('.conflict[role="alert"]')
    .getByRole('button', { name: 'ディスク版を使う', exact: true })
    .click();
  await expect(source).toContainText('Paragraph 12.Once. Theirs.');
  await source.getByText('Paragraph 12.Once. Theirs.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('End');
  await page.keyboard.insertText(' After.');
  await expect.poll(agents).toContain('\n\nParagraph 12.Once. Theirs. After.\n\n');
  // A note still being read when another is chosen does not come on show over it
  // later, and what is typed into the newer one meanwhile reaches its file (#876).
  await open('other');
  await expect(rich).toContainText('Other note');
  const read = (await requests.read('review.md')).length;
  await requests.hold('read', 'done', 'review.md');
  await open('review');
  await requests.waiting(1);
  await open('third');
  await expect(rich).toContainText('Third note');
  await rich.getByText('Third note', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' typed');
  await requests.release();
  await expect.poll(async () => (await requests.read('review.md')).length).toBe(read + 1);
  await drawn();
  await expect(rich).toContainText('Third note typed');
  await expect(rich).not.toContainText('Paragraph 1.');
  await expect.poll(() => readFile(third, 'utf8')).toBe('# Third note typed\n');
  // A save that takes a while shows that it is under way, not an unsaved note (#946).
  await expect(saveState()).toHaveText('保存済み');
  await requests.hold('save');
  await page.keyboard.insertText(' slowly');
  await expect(saveState()).toHaveText('保存中…');
  await requests.release();
  await expect(saveState()).toHaveText('保存済み');
  expect(await readFile(third, 'utf8')).toBe('# Third note typed slowly\n');
  // A save's error goes once the note saves, and a change on disk shows only as the
  // conflict bar, not again as the host's CONFLICT line above it (#968).
  const EACCES = 'EACCES: permission denied';
  await requests.refuseNext('save', `Error: ${EACCES}`);
  const reread = (await requests.read('third.md')).length;
  const banner = page.locator('div.error[role="alert"]');
  await page.keyboard.insertText(' refused');
  await expect(banner).toContainText(EACCES);
  await expect(saveState()).toHaveText('保存');
  // The reread after the failed save leaves its error on show.
  await expect.poll(async () => (await requests.read('third.md')).length).toBeGreaterThan(reread);
  await drawn();
  await expect(banner).toContainText(EACCES);
  await page.keyboard.insertText(' then saved');
  await expect(saveState()).toHaveText('保存済み');
  await expect(banner).toHaveCount(0);
  expect(await readFile(third, 'utf8')).toBe('# Third note typed slowly refused then saved\n');
  await beforeSaving(
    async () => {
      await page.keyboard.insertText(' late');
      await requests.waiting(1);
    },
    () => writeFile(third, '# Changed on disk\n'),
  );
  const conflict = page.locator('.conflict[role="alert"]');
  await expect(conflict).toContainText('外部でノートが変更されました。');
  await expect(conflict).toContainText('then saved late');
  await expect(banner).toHaveCount(0);
  // Each side shows only its own lines, read from the version the edit started from: the
  // disk's new line is an addition outside irori, never a line the edit seems to remove.
  const side = (name: string) => conflict.getByRole('region', { name, exact: true });
  await expect(side('外部の変更').locator('.added', { hasText: 'Changed on disk' })).toHaveCount(1);
  await expect(side('あなたの編集').locator('.added', { hasText: 'then saved late' })).toHaveCount(
    1,
  );
  await expect(conflict.locator('.removed', { hasText: 'Changed on disk' })).toHaveCount(0);
  await conflict.getByRole('button', { name: 'ディスク版を使う', exact: true }).click();
  await expect(conflict).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  await expect(rich).toContainText('Changed on disk');
  // The edit the disk version replaced stays as a draft, which brings the conflict back.
  const restore = page.getByRole('button', { name: '下書きを復元', exact: true });
  await restore.click();
  await expect(rich).toContainText('then saved late');
  await expect(conflict).toContainText('外部でノートが変更されました。');
  await conflict.getByRole('button', { name: 'ディスク版を使う', exact: true }).click();
  await expect(conflict).toHaveCount(0);
  await expect(rich).toContainText('Changed on disk');
  await rich.getByText('Changed on disk', { exact: true }).click();
  await page.keyboard.press('End');
  // Keeping an edit for a manual merge must not start an autosave over the disk version (#497).
  await expect(saveState()).toHaveText('保存済み');
  await beforeSaving(
    () => page.keyboard.insertText(' locally'),
    () => writeFile(third, '# New from disk\n'),
  );
  const keep = conflict.getByRole('button', { name: '編集を維持して手動で統合' });
  const replace = conflict.getByRole('button', { name: '編集内容で上書き保存' });
  // Pressed twice at one place, or with Enter again, it still overwrites nothing; nor does
  // the autosave, or Ctrl+S once words were typed, in all that follows up to the overwrite.
  await expect(conflict).toContainText('New from disk');
  const saves = await requests.asked('save');
  const at = (await keep.boundingBox())!;
  const press = () => page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await press();
  await expect(replace).toBeVisible();
  await press();
  await page.keyboard.press('Enter');
  await rich.getByText('Changed on disk locally', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' + New from disk');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(conflict).toContainText('Changed on disk locally + New from disk');
  const autosaved = pastAutosave();
  // Every way out of a note that cannot be saved leaves it on show, in the same words.
  for (const way of [
    page.getByRole('tab', { name: 'other', exact: true }),
    page.getByRole('button', { name: 'third のタブを閉じる', exact: true }),
    page.locator('.brain-panel').getByRole('button', { name: 'other', exact: true }),
    page.getByRole('button', { name: '横に並べて開く', exact: true }),
  ]) {
    await way.click();
    await expect(banner).toContainText('編集中のノートを保存できませんでした。');
    await banner.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(banner).toHaveCount(0);
    await expect(rich).toContainText('Changed on disk locally');
  }
  // The conflict is the note's: the vault's home does not show it. The note comes back with
  // it when it is chosen, by its tab or its row, and when it holds what else is chosen there.
  const rail = page.getByRole('navigation', { name: 'vault', exact: true });
  const vault = rail.getByRole('button', { name: /^Review notes/ });
  const row = (name: string) =>
    page.locator('.brain-panel').getByRole('button', { name, exact: true });
  for (const [way, refused] of [
    [row('third'), false],
    [vault, false],
    [row('other'), true],
    [page.getByRole('tab', { name: 'third', exact: true }), true],
  ] as const) {
    await home();
    await expect(rich).toBeHidden();
    await expect(conflict).toBeHidden();
    await way.click();
    await expect(conflict).toContainText('New from disk');
    await expect(rich).toContainText('Changed on disk locally');
    await expect(banner).toHaveCount(refused ? 1 : 0);
  }
  await banner.getByRole('button', { name: '閉じる', exact: true }).click();
  // The same from irori mode, which the vault's tile leaves.
  await home();
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await expect(conflict).toBeHidden();
  await vault.click();
  await expect(conflict).toContainText('New from disk');
  await expect(banner).toHaveCount(0);
  await autosaved;
  expect(await requests.asked('save')).toBe(saves);
  expect(await readFile(third, 'utf8')).toBe('# New from disk\n');
  await requests.hold('save');
  await replace.click();
  await requests.waiting(1);
  // Only the version actually reviewed can be replaced, even after an explicit click.
  await writeFile(third, '# Changed once more\n');
  await requests.release();
  await expect(conflict).toContainText('Changed once more');
  await keep.click();
  await replace.click();
  await expect(conflict).toHaveCount(0);
  await expect(saveState()).toHaveText('保存済み');
  expect(await readFile(third, 'utf8')).toBe('# Changed on disk locally + New from disk\n');
  // Restoring a draft saves the note first; what is typed while that runs reaches the file too.
  const goOn = async (words: string) => {
    await rich.getByRole('heading').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.insertText(words);
  };
  await requests.hold('save');
  await goOn(' before');
  await restore.click();
  await requests.waiting(1);
  await goOn(' meanwhile');
  await requests.release();
  await expect(conflict).toContainText('then saved late');
  const merged = '# Changed on disk locally + New from disk before meanwhile\n';
  expect(await readFile(third, 'utf8')).toBe(merged);
  await conflict.getByRole('button', { name: 'ディスク版を使う', exact: true }).click();
  // A note another program moves while it is written goes on where its file is now, with what
  // was typed before, during and after the move; what was asked for meanwhile goes on too.
  await open('other');
  await expect(rich).toContainText('Other note');
  // The edit that the version on disk replaced goes there as well.
  await beforeSaving(
    () => goOn(' set aside'),
    () => writeFile(path.join(root, 'other.md'), '# Other note outside\n'),
  );
  await conflict.getByRole('button', { name: 'ディスク版を使う', exact: true }).click();
  await expect(rich).toContainText('Other note outside');
  await requests.hold('save');
  await goOn(' written');
  await requests.waiting(1);
  await mkdir(path.join(root, 'later'));
  const followed = path.join(root, 'later', 'moved.md');
  await rename(path.join(root, 'other.md'), followed);
  await page.keyboard.insertText(' through');
  await open('third');
  await requests.release();
  await expect(rich).toContainText('Changed on disk locally');
  expect(await readFile(followed, 'utf8')).toBe('# Other note outside written through\n');
  await expect(page.getByRole('tab', { name: 'other', exact: true })).toHaveCount(0);
  expect(await files.readDraft({ scopeId: space.scopeId, path: 'other.md' })).toBeUndefined();
  await page.getByRole('tab', { name: 'moved', exact: true }).click();
  await expect(rich).toContainText('Other note outside written through');
  await restore.click();
  await expect(conflict).toContainText('Other note set aside');
  await conflict.getByRole('button', { name: 'ディスク版を使う', exact: true }).click();
  await expect(conflict).toHaveCount(0);
  await open('third');
  await expect(rich).toContainText('Changed on disk locally');
  // A draft restored over another version keeps the one it was written on when the window
  // closes too: after a restart the two are still to be settled, not saved over the disk's.
  await restore.click();
  await expect(conflict).toContainText('then saved late');
  await closeWindow();
  app = await launch();
  closed = false;
  page = await firstPage();
  await page.locator('.workspace-card').click();
  await open('third');
  await page.getByRole('button', { name: '下書きを復元', exact: true }).click();
  const unsettled = page.locator('.conflict[role="alert"]');
  await expect(unsettled).toContainText('then saved late');
  await pastAutosave();
  expect(await requests.asked('save')).toBe(0);
  expect(await readFile(third, 'utf8')).toBe(merged);
  await unsettled.getByRole('button', { name: 'ディスク版を使う', exact: true }).click();
  const discard = page.getByRole('button', { name: '下書きを破棄', exact: true });
  await discard.click();
  await expect(discard).toHaveCount(0);
  await expect.poll(() => draftOf('third.md')).toBeUndefined();
  // One that is deleted keeps its words on show and says so, also after a restart, until
  // they are saved in its place again or given up with it.
  const writeOn = async (words: string) => {
    await page.locator('.ProseMirror').getByRole('heading').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.insertText(words);
  };
  const gone = () =>
    page.getByRole('alert').filter({ hasText: '外部でノートが移動または削除されました。' });
  await open('lost');
  await expect(page.locator('.ProseMirror')).toContainText('Lost note');
  await beforeSaving(
    () => writeOn(' with words'),
    () => rm(lost),
  );
  await expect(gone()).toBeVisible();
  await expect(page.locator('div.error[role="alert"]')).toHaveCount(0);
  await open('third');
  await expect(page.locator('div.error[role="alert"]')).toContainText(
    '編集中のノートを保存できませんでした。',
  );
  await closeWindow();
  app = await launch();
  closed = false;
  page = await firstPage();
  await page.locator('.workspace-card').click();
  await expect(page.locator('.ProseMirror')).toContainText('Lost note with words');
  await gone().getByRole('button', { name: '元の場所に保存し直す', exact: true }).click();
  await expect(gone()).toHaveCount(0);
  expect(await readFile(lost, 'utf8')).toBe('# Lost note with words\n');
  await beforeSaving(
    () => writeOn(' to give up'),
    () => rm(lost),
  );
  await gone().getByRole('button', { name: '編集を破棄して閉じる', exact: true }).click();
  await expect(page.locator('.ProseMirror')).toHaveCount(0);
  expect(await files.readDraft({ scopeId: space.scopeId, path: 'lost.md' })).toBeUndefined();
  // A protected note that may be written again, or no longer, says so as it is chosen again
  // and takes words, in its code too, in the editor it has.
  await open('locked');
  await expect(saveState()).toHaveText('読み取り専用');
  const same = await page.locator('.ProseMirror').elementHandle();
  await chmod(locked, 0o644);
  await open('locked');
  await expect(saveState()).toHaveText('保存済み');
  await page.locator('.milkdown-code-block .cm-line').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' // unlocked');
  await expect.poll(() => readFile(locked, 'utf8')).toContain('const a = 1; // unlocked\n');
  await expect(saveState()).toHaveText('保存済み');
  await chmod(locked, 0o444);
  await open('locked');
  await expect(saveState()).toHaveText('読み取り専用');
  expect(await same!.evaluate((element) => element.isConnected)).toBe(true);
  await open('third');
  await page
    .locator('.ProseMirror')
    .getByText('Changed on disk locally + New from disk before meanwhile', { exact: true })
    .click();
  await page.keyboard.press('ControlOrMeta+End');
  // A window whose words can be kept nowhere does not close, and says why.
  const full = 'Error: ENOSPC: no space left on device';
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async (_window: unknown, options: { message: string }) => {
      (globalThis as unknown as { told?: string }).told = options.message;
      return { response: 0, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  });
  await requests.refuse('draft', 'third.md', full);
  await requests.refuse('save', 'third.md', full);
  await page.keyboard.insertText(' and kept');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { told?: string }).told))
    .toBe('下書きを保存できませんでした。');
  await expect(page.locator('.ProseMirror')).toContainText('before meanwhile and kept');
  await requests.allow('draft');
  // With a draft stored it closes, though the save is refused or does not end: the draft is
  // there after a restart, and the file as it was. The window waits ten seconds for a save.
  let onDisk = merged;
  for (const [how, words] of [
    ['refused', ' and refused'],
    ['without an end', ' and held'],
  ] as const) {
    if (how === 'refused') await requests.refuse('save', 'third.md', full);
    else await requests.hold('save');
    await page.keyboard.insertText(words);
    await closeWindow();
    expect(await readFile(third, 'utf8'), how).toBe(onDisk);
    app = await launch();
    closed = false;
    page = await firstPage();
    await page.locator('.workspace-card').click();
    await open('third');
    await page.getByRole('button', { name: '下書きを復元', exact: true }).click();
    await expect(page.locator('.ProseMirror'), how).toContainText(words);
    onDisk = onDisk.replace(/\n$/, `${how === 'refused' ? ' and kept' : ''}${words}\n`);
    await expect.poll(() => readFile(third, 'utf8'), how).toBe(onDisk);
    await writeOn('');
  }
  expect(errors).toEqual([]);
  // Closing the window at once after typing saves the note's last words to its file,
  // well within the second autosave waits (#890).
  await page.keyboard.insertText(' and closed');
  await closeWindow();
  expect(await readFile(third, 'utf8')).toBe(onDisk.replace(/\n$/, ' and closed\n'));
  console.log(
    'Note changes UI passed: two autosaved edits, separate context, exact source jumps with frontmatter, return to rendered note, a fresh baseline on reopening, a slow read dropped after a newer choice, a slow save shown as saving, a save error cleared by the next save, a conflict shown once, its merge button pressed twice without overwriting, every way out of it refused in words, the note back on show from the home and irori mode, words typed during the save before a restore, a restored draft still in conflict after a restart, a note followed with its draft where another program moved it, the words of a deleted one kept over a restart, saved again and given up, a protected note written in once it may be, a window that stays when its words can be kept nowhere, the draft of a save refused or without an end at closing, and the last edit saved when the window closes.',
  );
} finally {
  if (!closed) await quit(app);
  await rm(base, { recursive: true, force: true });
}
