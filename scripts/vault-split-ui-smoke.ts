import { _electron as electron, type Page } from '@playwright/test';
import { chmod, lstat, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Vaults side by side in lanes (ADR 089, which took over ADR 038's vault beside):
// a lane opened from the vault panel and another dragged in from the rail, and
// files dragged between their knowledge trees, with the person asked first when
// links would break (ADR 038 D3–D7).
const base = await mkdtemp(path.join(tmpdir(), 'irori vault split UI '));
const files = new FileService(path.join(base, 'device'));
await files.init();
const roots: Record<string, string> = {};
const ids: string[] = [];
for (const name of ['Home', 'Paper', 'Data']) {
  roots[name] = path.join(base, name);
  await mkdir(path.join(roots[name], 'Knowledge_Base'), { recursive: true });
  ids.push((await files.register(roots[name], name, 'personal')).scopeId);
}
const knowledge = (vault: string, rel: string) => path.join(roots[vault], 'Knowledge_Base', rel);
await writeFile(knowledge('Home', 'moving.md'), '# Moving\n');
await writeFile(knowledge('Home', 'index.md'), '# Index\n\n[Moving](moving.md)\n');
await writeFile(knowledge('Home', 'quiet.md'), '# Quiet\n');
await writeFile(knowledge('Home', 'open.md'), '# Open\n');
await writeFile(knowledge('Home', 'locked.md'), '# Locked\n');
await chmod(knowledge('Home', 'locked.md'), 0o444);
await new WorkspaceService(files).save('Lab', ids);
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const errors: string[] = [];
const exists = (file: string) =>
  lstat(file).then(
    () => true,
    () => false,
  );
const main = (page: Page) => page.locator('.focused-lane .brain-panel');
const side = (page: Page) => page.locator('.other-lane').first().locator('.lane-files');
const laneNames = (page: Page) =>
  page
    .locator('.lanes')
    .evaluate((lanes) =>
      [...lanes.querySelectorAll<HTMLElement>('.lane')]
        .sort(
          (a, b) =>
            Number(getComputedStyle(a.closest('.lane-slot') ?? a).order) -
            Number(getComputedStyle(b.closest('.lane-slot') ?? b).order),
        )
        .map((lane) => lane.querySelector('.lane-name')?.textContent),
    );
const row = (panel: ReturnType<typeof main>, name: string) =>
  panel.getByRole('button', { name, exact: true });

const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  await expect(main(page).locator('.brain-names strong')).toHaveText('Home');

  // The vault panel opens the next vault in a lane on the right.
  await main(page).getByRole('button', { name: '横に vault を開く' }).click();
  await expect.poll(() => laneNames(page)).toEqual(['Home', 'Paper']);
  // A vault dragged from the rail opens on the side of the lane it is let go over.
  const rail = page.getByRole('navigation', { name: 'vault' });
  const paperLane = page.locator('.other-lane', { hasText: 'Paper' });
  const box = (await paperLane.boundingBox())!;
  await rail
    .getByRole('button', { name: /^Data/ })
    .dragTo(paperLane, { targetPosition: { x: box.width * 0.2, y: box.height / 2 } });
  await expect.poll(() => laneNames(page)).toEqual(['Home', 'Data', 'Paper']);
  // With three lanes, the most there are, the vault panel offers no more.
  await expect(main(page).getByRole('button', { name: '横に vault を開く' })).toHaveCount(0);
  const headers = page.locator('.lane-header');
  // At minimum window width the three headers still fit, with the same accessible names.
  const fullSize = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.setViewportSize({ width: 980, height: fullSize.height });
  for (const name of ['ツリー', 'ページ', 'エージェント'])
    await expect(headers.getByRole('button', { name, exact: true })).toHaveCount(3);
  await expect(headers.getByRole('button', { name: /のターミナル$/ })).toHaveCount(3);
  await expect
    .poll(() => headers.evaluateAll((list) => list.every((el) => el.scrollWidth <= el.clientWidth)))
    .toBe(true);
  // There the focused lane has no room for its files, and has them again once there is.
  const filesToggle = page
    .locator('.focused-lane .lane-header')
    .getByRole('button', { name: 'ツリー' });
  await expect(filesToggle).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Data のレーンを閉じる' }).click();
  await page.setViewportSize(fullSize);
  await expect.poll(() => laneNames(page)).toEqual(['Home', 'Paper']);
  await expect(filesToggle).toHaveAttribute('aria-pressed', 'true');
  // Two lanes have room for the files and an agent: the Sandbox has given way to them.
  const sandboxes = headers.getByRole('button', { name: 'Sandbox', exact: true });
  await expect(sandboxes).toHaveCount(2);
  for (const toggle of await sandboxes.all())
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  // A note no other note links to moves at once.
  await row(main(page), 'quiet').dragTo(row(side(page), 'Knowledge_Base'));
  await expect(row(side(page), 'quiet')).toBeVisible();
  await expect(row(main(page), 'quiet')).toHaveCount(0);
  expect(await exists(knowledge('Paper', 'quiet.md'))).toBe(true);
  expect(await exists(knowledge('Home', 'quiet.md'))).toBe(false);

  // A linked note asks first; cancelling leaves it where it was.
  await row(main(page), 'moving').dragTo(row(side(page), 'Knowledge_Base'));
  const ask = page.getByRole('dialog', { name: 'Paper へ移動' });
  await expect(ask).toContainText('1 件のリンクが切れます');
  await ask.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(ask).toHaveCount(0);
  expect(await exists(knowledge('Home', 'moving.md'))).toBe(true);
  await row(main(page), 'moving').dragTo(row(side(page), 'Knowledge_Base'));
  await ask.getByRole('button', { name: '移動', exact: true }).click();
  await expect(row(side(page), 'moving')).toBeVisible();
  expect(await exists(knowledge('Home', 'moving.md'))).toBe(false);

  // With a page on show two lanes have no room for the files beside an agent in this window.
  for (const toggle of await headers.getByRole('button', { name: 'エージェント' }).all()) {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  }

  // A note opened in the other lane moves the focus there; the lanes keep their places.
  await row(side(page), 'moving').click();
  await expect(main(page).locator('.brain-names strong')).toHaveText('Paper');
  await expect(page.locator('.other-lane .lane-name')).toHaveText('Home');
  await expect.poll(() => laneNames(page)).toEqual(['Home', 'Paper']);
  await expect(page.locator('.focused-lane .ProseMirror h1')).toHaveText('Moving');
  await page.screenshot({ path: 'test-results/irori-vault-split.png' });

  // The note on the page goes with it to the other vault, and is written on there.
  const heading = page.locator('.focused-lane .ProseMirror h1');
  const crumbs = page.locator('.focused-lane .crumbs');
  await row(side(page), 'open').click();
  await expect(main(page).locator('.brain-names strong')).toHaveText('Home');
  await expect(heading).toHaveText('Open');
  await row(main(page), 'open').dragTo(row(side(page), 'Knowledge_Base'));
  await expect(row(side(page), 'open')).toBeVisible();
  expect(await exists(knowledge('Paper', 'open.md'))).toBe(true);
  await expect(crumbs).toContainText('Paper');
  await expect(heading).toHaveText('Open');

  // One that is only read is read again at its new place, with no error for the place it
  // left (#267). The host's answer about the new place is held, as on a busy desktop.
  await row(main(page), 'locked').click();
  await expect(heading).toHaveText('Locked');
  await expect(crumbs).toContainText('Home');
  await app.evaluate(
    (_, file) => {
      const fs = process.getBuiltinModule('node:fs/promises');
      const realpath = fs.realpath;
      const held = { asked: false };
      const released = new Promise<void>((resolve) => Object.assign(held, { release: resolve }));
      fs.realpath = (async (...args: Parameters<typeof realpath>) => {
        if (String(args[0]) === file) {
          held.asked = true;
          await released;
        }
        return realpath(...args);
      }) as typeof realpath;
      Object.assign(globalThis, { heldPlace: held });
    },
    knowledge('Paper', 'locked.md'),
  );
  type Held = { heldPlace: { asked: boolean; release(): void } };
  await row(main(page), 'locked').dragTo(row(side(page), 'Knowledge_Base'));
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as Held).heldPlace.asked))
    .toBe(true);
  // A check of the old place would read it, wait 300 ms for a file being replaced, look for
  // the note and report it gone. The same steps begun now end after such a check has.
  expect(
    await page.evaluate(
      async ([vault, path]) => {
        const there = await window.irori.read(vault, path).then(
          () => true,
          () => false,
        );
        await new Promise((done) => setTimeout(done, 300));
        return there || !!(await window.irori.findNote(vault, path, '')).hash;
      },
      [ids[0], 'Knowledge_Base/locked.md'],
    ),
  ).toBe(false);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await app.evaluate(() => (globalThis as unknown as Held).heldPlace.release());
  await expect(crumbs).toContainText('Paper');
  await expect(row(side(page), 'locked')).toBeVisible();
  await expect(heading).toHaveText('Locked');
  await expect(page.getByRole('alert')).toHaveCount(0);
} finally {
  await quit(app);
}
expect(errors).toEqual([]);
console.log(
  'Vault split UI passed: a lane opened from the vault panel and one dragged in from the rail, three headers fitting a narrow window, a note dragged to another vault, a link-breaking move asked and cancelled, the focus moved on open with the lanes in place, and the open note followed to the other vault without an error.',
);
