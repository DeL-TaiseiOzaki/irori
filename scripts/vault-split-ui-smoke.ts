import { _electron as electron, expect, type Page } from '@playwright/test';
import { lstat, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';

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
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const asset = `_assets/image-${createHash('sha256').update(image).digest('hex')}.png`;
await mkdir(path.dirname(knowledge('Home', asset)), { recursive: true });
await writeFile(knowledge('Home', asset), image);
await writeFile(knowledge('Home', 'moving.md'), `# Moving\n\n![figure](${asset})\n`);
await writeFile(knowledge('Home', 'index.md'), '# Index\n\n[Moving](moving.md)\n');
await writeFile(knowledge('Home', 'quiet.md'), '# Quiet\n');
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
  const page = await app.firstWindow();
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
  // Three lanes are the most: the vault panel offers no more.
  await expect(main(page).getByRole('button', { name: '横に vault を開く' })).toHaveCount(0);
  // At minimum window width the three headers still fit, with the same accessible names.
  const fullSize = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.setViewportSize({ width: 980, height: fullSize.height });
  const headers = page.locator('.lane-header');
  for (const name of ['ツリー', 'ページ', 'エージェント'])
    await expect(headers.getByRole('button', { name, exact: true })).toHaveCount(3);
  await expect(headers.getByRole('button', { name: /のターミナル$/ })).toHaveCount(3);
  expect(
    await headers.evaluateAll((list) => list.every((el) => el.scrollWidth <= el.clientWidth)),
  ).toBe(true);
  await page.getByRole('button', { name: 'Data のレーンを閉じる' }).click();
  await page.setViewportSize(fullSize);
  await expect.poll(() => laneNames(page)).toEqual(['Home', 'Paper']);

  // At that width the focused tree can fold to make room for the page.
  const filesToggle = page
    .locator('.focused-lane .lane-header')
    .getByRole('button', { name: 'ツリー' });
  if ((await filesToggle.getAttribute('aria-pressed')) === 'false') await filesToggle.click();
  await expect(filesToggle).toHaveAttribute('aria-pressed', 'true');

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
  // Its image went with it; the link that led to it stays as written.
  expect(await readFile(knowledge('Paper', asset))).toEqual(image);
  expect(await readFile(knowledge('Home', 'index.md'), 'utf8')).toContain('(moving.md)');

  // The other way, from the vault beside into the vault on show.
  await row(side(page), 'quiet').dragTo(row(main(page), 'Knowledge_Base'));
  await expect(row(main(page), 'quiet')).toBeVisible();
  expect(await exists(knowledge('Home', 'quiet.md'))).toBe(true);

  // A note opened in the other lane moves the focus there; the lanes keep their places.
  await row(side(page), 'moving').click();
  await expect(main(page).locator('.brain-names strong')).toHaveText('Paper');
  await expect(page.locator('.other-lane .lane-name')).toHaveText('Home');
  await expect.poll(() => laneNames(page)).toEqual(['Home', 'Paper']);
  await expect(page.locator('.focused-lane .ProseMirror h1')).toHaveText('Moving');
  await expect(page.locator('.focused-lane .ProseMirror img')).toHaveJSProperty('complete', true);
  expect(
    await page
      .locator('.focused-lane .ProseMirror img')
      .evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBe(1);
  await page.screenshot({ path: 'test-results/irori-vault-split.png' });

  // The note on the page goes with it to the other vault, with no error for the
  // place it left (#267).
  await row(side(page), 'quiet').click();
  await expect(main(page).locator('.brain-names strong')).toHaveText('Home');
  await expect(page.locator('.focused-lane .ProseMirror h1')).toHaveText('Quiet');
  // The note's new place resolves slowly, as on a busy desktop, so a check of its
  // old place would finish first.
  await app.evaluate(
    async (_, file) => {
      const fs = process.getBuiltinModule('node:fs/promises');
      const realpath = fs.realpath;
      fs.realpath = (async (...args: Parameters<typeof realpath>) => {
        if (String(args[0]) === file) await new Promise((resolve) => setTimeout(resolve, 400));
        return realpath(...args);
      }) as typeof realpath;
    },
    knowledge('Paper', 'quiet.md'),
  );
  await row(main(page), 'quiet').dragTo(row(side(page), 'Knowledge_Base'));
  await expect(row(side(page), 'quiet')).toBeVisible();
  expect(await exists(knowledge('Paper', 'quiet.md'))).toBe(true);
  await expect(page.locator('.focused-lane .ProseMirror h1')).toHaveText('Quiet');
  await page.waitForTimeout(1000);
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByRole('button', { name: 'Paper のレーンを閉じる' }).click();
  await expect(page.locator('.other-lane')).toHaveCount(0);
  await expect(main(page).getByRole('button', { name: '横に vault を開く' })).toBeVisible();
} finally {
  await app.close();
}
expect(errors).toEqual([]);
console.log(
  'Vault split UI passed: a lane opened from the vault panel and one dragged in from the rail, at most three, notes dragged both ways, a link-breaking move asked and cancelled, its image carried, the focus moved on open with the lanes in place, and the open note followed to the other vault without an error.',
);
