import { _electron as electron, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';
import { holdingRequests, windowRequests } from '../tests/fixtures/window-requests';

// ADR 089: a vault lane's header shows or hides its files, page and agents on the spot.
const base = await mkdtemp(path.join(tmpdir(), 'irori lanes UI '));
const root = path.join(base, 'Research');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(root, 'Knowledge_Base', 'welcome.md'), '# Welcome\n\nPlain notes.\n');
const files = new FileService(path.join(base, 'device'));
await files.init();
const space = await files.register(root, 'Research', 'personal');
const paperRoot = path.join(base, 'Paper');
await mkdir(path.join(paperRoot, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(paperRoot, 'Knowledge_Base', 'draft.md'), '# Draft\n\nThe paper.\n');
const paper = await files.register(paperRoot, 'Paper', 'personal');
await new WorkspaceService(files).save('Lab', [space.scopeId, paper.scopeId]);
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
let app = await launch();
const requests = windowRequests(() => app);
const width = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => element.getBoundingClientRect().width);

try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();

  const header = page.locator('.lane-header');
  await expect(header).toContainText('Research');
  const parts = header.getByRole('group', { name: 'Research に出すもの' });
  const filesButton = parts.getByRole('button', { name: 'ツリー', exact: true });
  const pageButton = parts.getByRole('button', { name: 'ページ', exact: true });
  const agentsButton = parts.getByRole('button', { name: 'エージェント', exact: true });
  const sandboxButton = parts.getByRole('button', { name: 'Sandbox', exact: true });
  const sandbox = page.getByRole('region', { name: 'Sandbox', exact: true });
  // A vault opens with its files, its agents and the Sandbox, and no page.
  await expect(filesButton).toHaveAttribute('aria-pressed', 'true');
  await expect(pageButton).toHaveAttribute('aria-pressed', 'false');
  await expect(agentsButton).toHaveAttribute('aria-pressed', 'true');
  await expect(sandboxButton).toHaveAttribute('aria-pressed', 'true');
  // ページ shows the vault's home above the Sandbox, and takes only the page away again.
  await pageButton.click();
  await expect(pageButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.brain-home')).toBeVisible();
  await expect(sandbox).toBeVisible();
  await pageButton.click();
  await expect(pageButton).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.brain-home')).toBeHidden();
  await expect(sandbox).toBeVisible();
  // Without the Sandbox the row is the files, the agents and the page.
  await sandboxButton.click();
  await expect(sandboxButton).toHaveAttribute('aria-pressed', 'false');
  await expect(sandbox).toHaveCount(0);
  // The page that was put away stays away with it.
  await expect(pageButton).toHaveAttribute('aria-pressed', 'false');

  // Files and agents, all three, then the agents alone.
  await pageButton.click();
  await expect(pageButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.agent-panel').first()).toBeVisible();
  await pageButton.click();
  await expect(pageButton).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => width(page, '.stage-pane')).toBeLessThan(1);
  // Choosing the vault's home in the tree brings its page back, as opening a file does.
  await page.locator('.brain-home-link').click();
  await expect(pageButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.brain-home')).toBeVisible();
  await pageButton.click();
  await expect(pageButton).toHaveAttribute('aria-pressed', 'false');
  await filesButton.click();
  await expect(filesButton).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => width(page, '.brain-pane')).toBeLessThan(1);
  await expect(page.locator('.agent-panel').first()).toBeVisible();

  // Closing the agents with the page hidden brings the page back: the lane never empties.
  await agentsButton.click();
  await expect(agentsButton).toHaveAttribute('aria-pressed', 'false');
  await expect(pageButton).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => width(page, '.stage-pane')).toBeGreaterThan(200);
  // The lane without its agents comes back as it was laid out, files and all, and says so.
  await expect.poll(() => width(page, '.brain-pane')).toBeGreaterThan(200);
  await expect(filesButton).toHaveAttribute('aria-pressed', 'true');
  // Hiding the page with the agents closed opens them beside it.
  await pageButton.click();
  await expect(agentsButton).toHaveAttribute('aria-pressed', 'true');
  await expect(pageButton).toHaveAttribute('aria-pressed', 'false');
  // With the agents, the files are as they were left beside them: folded, and not pressed.
  await expect.poll(() => width(page, '.brain-pane')).toBeLessThan(1);
  await expect(filesButton).toHaveAttribute('aria-pressed', 'false');
  await filesButton.click();
  await expect.poll(() => width(page, '.brain-pane')).toBeGreaterThan(200);
  await expect(filesButton).toHaveAttribute('aria-pressed', 'true');

  // A vault dragged from the rail over the lane shows the half it would open on, its
  // words on a label of their own over the page (#984).
  const dragged = await page.evaluateHandle(() => new DataTransfer());
  const paperTile = page.getByRole('button', { name: /^Paper・AI/ });
  await paperTile.dispatchEvent('dragstart', { dataTransfer: dragged });
  const laneBox = (await page.locator('[data-lane]').first().boundingBox())!;
  await page
    .locator('[data-lane]')
    .first()
    .dispatchEvent('dragover', {
      dataTransfer: dragged,
      clientX: laneBox.x + laneBox.width * 0.75,
      clientY: laneBox.y + laneBox.height / 2,
    });
  const dropLabel = page.locator('.lane-drop .lane-drop-label');
  await expect(dropLabel).toHaveText('Paper を右に並べる');
  expect(await dropLabel.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(
    'rgba(0, 0, 0, 0)',
  );
  await paperTile.dispatchEvent('dragend', { dataTransfer: dragged });
  await expect(page.locator('.lane-drop')).toHaveCount(0);

  // A second lane: Paper beside Research, with its own buttons.
  await page
    .locator('.focused-lane .brain-panel')
    .getByRole('button', { name: '横に vault を開く' })
    .click();
  const other = page.locator('.other-lane');
  await expect(other.locator('.lane-name')).toHaveText('Paper');
  await expect(page.locator('.rail-brain-slot.in-lane')).toHaveCount(1);
  const otherParts = other.getByRole('group', { name: 'Paper に出すもの' });
  await expect(otherParts.getByRole('button', { name: 'ツリー', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(other.locator('.lane-files')).toBeVisible();
  // Its agents are beside its page from the start; its files go without moving the focus.
  await expect(
    otherParts.getByRole('button', { name: 'エージェント', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(other.locator('.agent-panel').first()).toBeVisible();
  await otherParts.getByRole('button', { name: 'ツリー', exact: true }).click();
  await expect(other.locator('.lane-files')).toHaveCount(0);
  await expect(page.locator('.focused-lane .lane-name')).toHaveText('Research');
  // Editing in it moves the focus, and the editor, there.
  await other.getByRole('button', { name: 'ここで編集', exact: true }).click();
  await expect(page.locator('.focused-lane .lane-name')).toHaveText('Paper');
  await expect(page.locator('.other-lane .lane-name')).toHaveText('Research');
  // The lane in focus shows what it showed beside: its page and agents, without files.
  const focusedParts = page
    .locator('.focused-lane')
    .getByRole('group', { name: 'Paper に出すもの' });
  await expect(
    focusedParts.getByRole('button', { name: 'エージェント', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(focusedParts.getByRole('button', { name: 'ツリー', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  // Each lane has its own terminal at its foot, under that lane alone (ADR 089 D6).
  const box = (selector: string) =>
    page.locator(selector).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, bottom: rect.bottom };
    });
  await page.getByRole('button', { name: 'Research のターミナル', exact: true }).click();
  const researchTerminal = page.getByRole('region', { name: 'Research のターミナル' });
  await expect(researchTerminal.locator('.terminal-state')).toHaveText('実行中');
  await page.getByRole('button', { name: 'Paper のターミナル', exact: true }).click();
  const paperTerminal = page.getByRole('region', { name: 'Paper のターミナル' });
  await expect(paperTerminal.locator('.terminal-state')).toHaveText('実行中');
  for (const [lane, terminal] of [
    ['.focused-lane', paperTerminal],
    ['.lane-slot', researchTerminal],
  ] as const) {
    // How far the terminal's sides and foot are from its lane's.
    const apart = async () => {
      const area = await box(lane);
      const drawn = (await terminal.boundingBox())!;
      return Math.max(
        Math.abs(drawn.x - area.left),
        Math.abs(drawn.x + drawn.width - area.right),
        Math.abs(drawn.y + drawn.height - area.bottom),
      );
    };
    await expect.poll(apart).toBeLessThanOrEqual(1);
  }
  await expect(page.getByRole('button', { name: /のターミナル$/, pressed: true })).toHaveCount(2);
  // The focus moving keeps each shell: what was typed stays on its screen.
  await researchTerminal.locator('.xterm-helper-textarea').focus();
  await page.keyboard.insertText('echo lane-shell-kept');
  await page.keyboard.press('Enter');
  await expect(researchTerminal.locator('.xterm-rows')).toContainText('lane-shell-kept');
  await page.screenshot({ path: 'test-results/irori-lanes.png' });
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: /^Research/ })
    .click();
  await expect(page.locator('.focused-lane .lane-name')).toHaveText('Research');
  await expect(page.locator('.other-lane .lane-name')).toHaveText('Paper');
  await expect(
    page.locator('.focused-lane').getByRole('region', { name: 'Research のターミナル' }),
  ).toBeVisible();
  await expect(researchTerminal.locator('.xterm-rows')).toContainText('lane-shell-kept');
  await expect(paperTerminal.locator('.terminal-state')).toHaveText('実行中');
  // Closing a lane leaves its shell running out of sight; the lane coming back shows it.
  await page.getByRole('button', { name: 'Paper のレーンを閉じる', exact: true }).click();
  await expect(page.locator('.other-lane')).toHaveCount(0);
  await expect(paperTerminal).toBeHidden();
  await page.getByRole('button', { name: 'Research のターミナル', exact: true }).click();
  await expect(researchTerminal).toHaveCount(0);
  // Paper shown again brings its shell back with it; the focused lane shortcut closes it.
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: /^Paper/ })
    .click();
  await expect(page.locator('.focused-lane .lane-name')).toHaveText('Paper');
  await expect(paperTerminal).toBeVisible();
  await expect(paperTerminal.locator('.terminal-state')).toHaveText('実行中');
  await page.keyboard.press('Control+Backquote');
  await expect(paperTerminal).toHaveCount(0);

  // The workspace comes back after a restart with its lanes, its focus and what the
  // other lanes showed (ADR 089).
  await page
    .locator('.focused-lane .brain-panel')
    .getByRole('button', { name: '横に vault を開く' })
    .click();
  await expect(page.locator('.other-lane .lane-name')).toHaveText('Research');
  const researchParts = page
    .locator('.other-lane')
    .getByRole('group', { name: 'Research に出すもの' });
  await researchParts.getByRole('button', { name: 'ツリー', exact: true }).click();
  const shownParts = (group: typeof researchParts) =>
    Promise.all(
      ['ツリー', 'ページ', 'エージェント'].map((name) =>
        group.getByRole('button', { name, exact: true }).getAttribute('aria-pressed'),
      ),
    );
  // Research beside Paper keeps its agents alone: its page was hidden, and now its files are.
  const before = ['false', 'false', 'true'];
  await expect.poll(() => shownParts(researchParts)).toEqual(before);
  await expect
    .poll(async () => {
      const kept = JSON.parse(
        await readFile(path.join(files.dataDir, 'device-settings.json'), 'utf8').catch(() => '{}'),
      ) as { lanes?: Record<string, { lanes: string[]; parts?: Record<string, unknown> }> };
      const lab = Object.values(kept.lanes ?? {})[0];
      const research = lab?.parts?.[space.scopeId] as Record<string, boolean> | undefined;
      return research && [research.files, research.page, research.agents].map(String);
    })
    .toEqual(before);
  expect(errors).toEqual([]);
  await quit(app);
  app = await launch();
  const again = await firstWindow(app);
  again.on('pageerror', (error) => errors.push(String(error)));
  await again.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  await expect(again.locator('.focused-lane .lane-name')).toHaveText('Paper');
  await expect(again.locator('.other-lane .lane-name')).toHaveText('Research');
  expect(
    await again.locator('[data-lane]').evaluateAll((lanes) =>
      lanes
        .filter((lane) => lane.matches('.focused-lane, .other-lane'))
        .sort(
          (a, b) =>
            Number(getComputedStyle(a.closest('.lane-slot') ?? a).order) -
            Number(getComputedStyle(b.closest('.lane-slot') ?? b).order),
        )
        .map((lane) => lane.querySelector('.lane-name')?.textContent),
    ),
  ).toEqual(['Paper', 'Research']);
  const keptParts = again
    .locator('.other-lane')
    .getByRole('group', { name: 'Research に出すもの' });
  await expect(keptParts).toBeVisible();
  await expect.poll(() => shownParts(keptParts)).toEqual(before);

  // The unfocused lane owns the file created from its heading. A new text
  // file opens there even when the other vault had the editor a moment ago.
  const tree = keptParts.getByRole('button', { name: 'ツリー', exact: true });
  await tree.click();
  await expect(tree).toHaveAttribute('aria-pressed', 'true');
  await again.locator('.other-lane').getByRole('button', { name: 'Knowledge に新規作成' }).click();
  await again.getByRole('menuitem', { name: '新しいファイル', exact: true }).click();
  const name = again.getByRole('textbox', { name: 'ファイル名', exact: true });
  await name.fill('analysis.py');
  await name.press('Enter');
  await expect(again.locator('.focused-lane .lane-name')).toHaveText('Research');
  await expect(again.locator('.focused-lane .crumbs')).toContainText('analysis.py');
  expect(await readFile(path.join(root, 'Knowledge_Base', 'analysis.py'), 'utf8')).toBe('');
  await expect(
    readFile(path.join(paperRoot, 'Knowledge_Base', 'analysis.py')),
  ).rejects.toMatchObject({ code: 'ENOENT' });

  const currentParts = again
    .locator('.focused-lane')
    .getByRole('group', { name: 'Research に出すもの' });
  // A column moved in the lane in focus moves in the lane beside it too (ADR 102 D8): the
  // files go right of the page, and the buttons of both lanes follow.
  const beside = again.locator('.other-lane');
  const besideParts = beside.getByRole('group', { name: 'Paper に出すもの' });
  // Without its agents a lane has room for its files and its page.
  for (const parts of [currentParts, besideParts])
    for (const [name, on] of [
      ['エージェント', 'false'],
      ['ページ', 'true'],
      ['ツリー', 'true'],
    ]) {
      const part = parts.getByRole('button', { name, exact: true });
      if ((await part.getAttribute('aria-pressed')) !== on) await part.click();
      await expect(part).toHaveAttribute('aria-pressed', on);
    }
  const orders = async () => ({
    focused: await currentParts.getByRole('button').allInnerTexts(),
    beside: await besideParts.getByRole('button').allInnerTexts(),
    filesFirst: await beside.evaluate((lane) => {
      const [files, note] = ['.lane-files', '.lane-page'].map(
        (part) => lane.querySelector(part)!.getBoundingClientRect().left,
      );
      return files < note;
    }),
  });
  // The Sandbox stands in the page's column, so its button follows the page's.
  const usual = ['ツリー', 'エージェント', 'ページ', 'Sandbox'];
  await expect.poll(orders).toEqual({ focused: usual, beside: usual, filesFirst: true });
  await again.getByRole('button', { name: 'ページの列を動かす', exact: true }).focus();
  await again.keyboard.press('Enter');
  await again.getByRole('menuitem', { name: '左へ移動' }).click();
  // The agents, which are not on show, keep their place behind the files.
  const moved = ['ページ', 'Sandbox', 'ツリー', 'エージェント'];
  await expect.poll(orders).toEqual({ focused: moved, beside: moved, filesFirst: false });
  const keptOrder = async () =>
    (await again.evaluate(() => window.irori.deviceSettings())).columnOrder;
  await expect.poll(async () => (await keptOrder())[0]).toBe('page');
  await again.keyboard.press('ControlOrMeta+,');
  await again
    .getByRole('navigation', { name: '設定の項目' })
    .getByRole('button', { name: 'レイアウト', exact: true })
    .click();
  await again.getByRole('button', { name: '配置を初期化' }).click();
  await expect(again.locator('.settings-sheet')).toContainText(
    'このワークスペースの配置を初期化しました',
  );
  await again.keyboard.press('Escape');
  await expect(again.locator('.other-lane')).toHaveCount(0);
  // The agents, closed until here, are back as a vault opens with them.
  await expect.poll(() => shownParts(currentParts)).toEqual(['true', 'true', 'true']);
  // The columns are back in their usual order, on the screen and on the device (ADR 102 D4).
  await expect.poll(() => currentParts.getByRole('button').allInnerTexts()).toEqual(usual);
  await expect.poll(keptOrder).toEqual([]);
  await expect
    .poll(
      async () =>
        Object.values((await again.evaluate(() => window.irori.deviceSettings())).lanes)[0],
    )
    .toEqual({ lanes: [space.scopeId], focus: space.scopeId });
  // A persisted fold is also a size. Resetting panel sizes must take
  // effect in the mounted editor without losing the focused document.
  await currentParts.getByRole('button', { name: 'ツリー', exact: true }).click();
  await expect.poll(() => width(again, '.focused-lane .brain-pane')).toBeLessThan(1);
  await expect
    .poll(
      async () =>
        Object.keys((await again.evaluate(() => window.irori.deviceSettings())).layouts).length,
    )
    .toBeGreaterThan(0);
  await again.keyboard.press('ControlOrMeta+,');
  await again.getByRole('button', { name: 'サイズを初期化' }).click();
  await expect(again.locator('.settings-sheet')).toContainText('パネルのサイズを初期化しました');
  await again.keyboard.press('Escape');
  await expect.poll(() => width(again, '.focused-lane .brain-pane')).toBeGreaterThan(270);
  await expect
    .poll(async () => (await again.evaluate(() => window.irori.deviceSettings())).layouts)
    .toEqual({});
  await expect(again.locator('.focused-lane .crumbs')).toContainText('analysis.py');

  // A note that cannot be saved keeps the person on it, whichever way another vault is
  // chosen: another program changed its file while the words just typed were on their way.
  const focused = again.locator('.focused-lane');
  await focused
    .locator('.brain-panel')
    .getByRole('button', { name: 'welcome', exact: true })
    .click();
  const note = focused.locator('.ProseMirror');
  await note.getByText('Plain notes.', { exact: true }).click();
  await again.keyboard.press('End');
  await requests.hold('save');
  await again.keyboard.insertText(' Mine.');
  const welcome = path.join(root, 'Knowledge_Base', 'welcome.md');
  await writeFile(welcome, '# Welcome\n\nFrom another program.\n');
  await requests.release();
  await expect(focused.locator('.conflict')).toContainText('From another program.');
  await focused.locator('.brain-panel').getByRole('button', { name: '横に vault を開く' }).click();
  await expect(beside.locator('.lane-name')).toHaveText('Paper');
  const banner = again.locator('div.error[role="alert"]');
  for (const way of [
    beside.getByRole('button', { name: 'ここで編集', exact: true }),
    again.getByRole('navigation', { name: 'vault' }).getByRole('button', { name: /^Paper/ }),
  ]) {
    await way.click();
    await expect(banner).toContainText('編集中のノートを保存できませんでした。');
    await banner.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(banner).toHaveCount(0);
    await expect(focused.locator('.lane-name')).toHaveText('Research');
    await expect(note).toContainText('Plain notes. Mine.');
  }
  expect(await readFile(welcome, 'utf8')).toBe('# Welcome\n\nFrom another program.\n');
  expect(errors).toEqual([]);
  console.log(
    'Lanes UI passed: the lane header shows the vault, and its files, page and agents are shown and hidden from it in every combination that leaves the page or the agents; a second lane shows its own files and agents and moves the focus there, keeping what it showed; each lane has its own terminal at its foot, kept running as the focus moves; the lanes come back after a restart; a note that cannot be saved keeps its lane in focus.',
  );
} finally {
  await quit(app);
}
