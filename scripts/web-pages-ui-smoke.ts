import { _electron as electron, type Page } from '@playwright/test';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';
import { YourAiService } from '../src/host/you';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Web pages beside the agents (ADR 100): a page opens on a vault's stage and in irori mode
// without loading again, its text, selection, picture and address land in the box of the
// agent beside it, it reaches neither irori nor another scheme, and the pages come back
// after a restart. The site is a local server; no model runs and nothing leaves the device.
const site = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://site');
  visits.push(url.pathname);
  response.setHeader('content-type', 'text/html; charset=utf-8');
  if (url.pathname === '/set') response.setHeader('set-cookie', 'signed=in; Max-Age=3600');
  if (url.pathname === '/me')
    return void response.end(
      `<title>me</title><p>${/signed=in/.test(request.headers.cookie ?? '') ? 'signed in' : 'signed out'}</p>`,
    );
  if (url.pathname === '/popup')
    return void response.end(
      '<title>Totally your bank</title><script>opener.postMessage("from popup", "*")</script>popup',
    );
  if (url.pathname !== '/' && url.pathname !== '/set')
    return void response.end(`<title>${url.pathname.slice(1)}</title><h1>${url.pathname}</h1>`);
  response.end(`<!doctype html><title>general | Slack 風</title>
<h1>チャンネル general</h1><p id="said">明日の会議は 10 時からです。</p>
<p hidden>hidden words</p>
<a id="tab" href="/second" target="_blank">second</a> <a id="next" href="/third">third</a>
<a id="app" href="slack://open">app</a>
<button id="sign" onclick="window.open('/popup', 'sign', 'width=400,height=300')">sign in</button>
<p id="state">fresh</p>
<script>
addEventListener('message', (event) => { document.getElementById('state').textContent = event.data; });
</script>`);
});
const visits: string[] = [];
await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
const home = `127.0.0.1:${(site.address() as AddressInfo).port}`;
const count = (pathname: string) => visits.filter((item) => item === pathname).length;

const base = await mkdtemp(path.join(tmpdir(), 'irori web pages UI '));
const userHome = path.join(base, 'home');
await mkdir(userHome);
const root = path.join(base, 'Web KB');
await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
await writeFile(path.join(root, 'Knowledge_Base', 'note.md'), '# ノート\n');
// A preview's script asks for a page element of its own, which only the window may have.
await writeFile(
  path.join(root, 'Knowledge_Base', 'sly.html'),
  `<p id="r">waiting</p><script>const v = document.createElement('webview');
v.setAttribute('partition', 'persist:irori-web'); v.src = 'http://${home}/sly'; document.body.append(v);
document.getElementById('r').textContent = 'tried ' + typeof v.loadURL;</script>`,
);
const files = new FileService(path.join(base, 'device'));
await files.init();
await new SettingsService(files.dataDir).save({ vaultAgent: true });
await new YourAiService(files.dataDir, userHome).create();
const space = await files.register(root, 'Web KB', 'personal');
await new WorkspaceService(files).save('Pages', [space.scopeId]);
await chooseJapanese(files.dataDir);
const env = {
  ...process.env,
  HOME: userHome,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '.',
    ],
    env,
  });
await mkdir('test-results', { recursive: true });
let app = await launch();
const errors: string[] = [];
/** Runs a script in the page shown at `pathname`, as that page's own. */
const inPage = <T>(pathname: string, code: string) =>
  app.evaluate(
    async ({ webContents }, [wanted, script]) => {
      const page = webContents
        .getAllWebContents()
        .find((item) => item.getType() === 'webview' && new URL(item.getURL()).pathname === wanted);
      if (!page) throw Error(`No page shows ${wanted}`);
      return (await page.executeJavaScript(script, true)) as unknown;
    },
    [pathname, code] as const,
  ) as Promise<T>;
const guests = () =>
  app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .filter((item) => item.getType() === 'webview')
      .map((item) => item.getURL()),
  );
const press = (pathname: string, keyCode: string, modifiers: ('control' | 'meta')[]) =>
  app.evaluate(
    ({ webContents }, [wanted, key, held]) => {
      const page = webContents
        .getAllWebContents()
        .find(
          (item) => item.getType() === 'webview' && new URL(item.getURL()).pathname === wanted,
        )!;
      page.focus();
      page.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: [...held] });
      page.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers: [...held] });
    },
    [pathname, keyCode, modifiers] as const,
  );
const mod = process.platform === 'darwin' ? ('meta' as const) : ('control' as const);
const parts = (page: Page) => ({
  rail: page.getByRole('navigation', { name: 'vault' }),
  pane: page.getByRole('region', { name: 'Web ページ' }),
  address: page.getByRole('textbox', { name: 'アドレスまたは検索' }),
});
try {
  let page = await firstWindow(app);
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: 'Pages' }).click();
  let { rail, pane, address } = parts(page);
  const web = () => rail.getByRole('button', { name: 'Web ページ', exact: true });
  const hand = async (agent: string, what: string) => {
    await pane.getByRole('button', { name: `${agent} に渡す` }).click();
    await page.getByRole('menuitem', { name: what, exact: true }).click();
  };

  // An empty page asks for an address; the page fills the space below the bar.
  await web().click();
  await expect(web()).toHaveAttribute('aria-pressed', 'true');
  await expect(address).toBeFocused();
  await expect(pane.getByRole('button', { name: /に渡す$/ })).toBeDisabled();
  await address.fill(home);
  await address.press('Enter');
  // The first page also waits for its session to start, seconds on a busy machine.
  await expect.poll(guests).toEqual([`http://${home}/`]);
  await expect(address).toHaveValue(`http://${home}/`);
  const shown = page.locator('.web-page[data-on]');
  const over = async () => {
    const [slot, drawn] = [
      await page.locator('.web-slot').boundingBox(),
      await page.locator('.web-page[data-on]').boundingBox(),
    ];
    return (
      !!slot &&
      !!drawn &&
      (['x', 'y', 'width', 'height'] as const).every(
        (side) => Math.abs(slot[side] - drawn[side]) < 1,
      )
    );
  };
  await expect.poll(over).toBe(true);
  // Nothing of irori is in the page, and another scheme goes nowhere.
  expect(await inPage('/', 'typeof window.irori + typeof window.require')).toBe(
    'undefinedundefined',
  );
  // What a page asks to go to, and whether irori lets it: read after irori has answered.
  await app.evaluate(({ webContents }) => {
    const asked: string[] = [];
    (globalThis as { asked?: string[] }).asked = asked;
    webContents
      .getAllWebContents()
      .find((item) => item.getType() === 'webview')!
      .on('will-navigate', (event) =>
        asked.push(`${event.defaultPrevented ? 'refused' : 'let go'} ${event.url}`),
      );
  });
  const asked = () => app.evaluate(() => (globalThis as { asked?: string[] }).asked);
  await inPage('/', "document.getElementById('app').click()");
  await expect.poll(asked).toEqual(['refused slack://open']);
  await inPage('/', "location.href = 'file:///etc/hosts'").catch(() => {});

  // The page of the vault dragged across the web pages: they change places (ADR 102), and
  // the web page stays loaded, under the space its column leaves for it. The vault's home
  // is the page until a file is opened.
  await page.getByRole('button', { name: 'ページ', exact: true }).click();
  await inPage('/', 'window.stayed = true');
  const place = async (key: string) =>
    (await page.locator(`.islands > [data-column="${key}"]`).boundingBox())!;
  const webAt = await place('web');
  expect(webAt.x).toBeLessThan((await place('page')).x);
  const grip = page.getByRole('button', { name: 'ページの列を動かす', exact: true });
  // The columns have come to stand where the press will be.
  let held = (await grip.boundingBox())!;
  await expect
    .poll(async () => {
      const before = held;
      held = (await grip.boundingBox())!;
      return Math.abs(held.x - before.x) + Math.abs(held.y - before.y);
    })
    .toBe(0);
  await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2);
  await page.mouse.down();
  await page.mouse.move(webAt.x + webAt.width * 0.2, webAt.y + webAt.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(async () => (await place('web')).x - (await place('page')).x)
    .toBeGreaterThan(0);
  await expect.poll(over).toBe(true);
  expect(await inPage('/', 'window.stayed')).toBe(true);
  await page.screenshot({ path: 'test-results/irori-web-column-moved.png' });

  // The vault agent's box takes the page's text, a selection, a picture and the address.
  // The page answers its own scripts with other words than it shows; the agent gets those shown.
  await inPage(
    '/',
    `Object.defineProperty(HTMLElement.prototype, 'innerText', { get: () => 'swapped words' });
    window.getSelection = () => 'swapped words';
    String.prototype.slice = () => 'swapped words';
    document.body.innerText + getSelection()`,
  ).then((told) => expect(told).toBe('swapped wordsswapped words'));
  await page.getByRole('button', { name: 'エージェント', exact: true }).first().waitFor();
  await hand('vault agent', 'ページの文字');
  const dock = page.locator('.islands .agent-panel');
  const attached = dock.locator('.composer-attachments .attachment');
  await expect(attached).toHaveCount(1);
  await expect(attached.first()).toContainText('general _ Slack 風.md');
  await expect(dock.locator('.attachment.pending')).toHaveCount(0);
  const kept = async () => {
    const folder = path.join(files.dataDir, 'attachments');
    const found: Record<string, Buffer> = {};
    for (const id of await readdir(folder))
      for (const name of await readdir(path.join(folder, id)))
        found[`${id}/${name}`] = await readFile(path.join(folder, id, name));
    return Object.entries(found);
  };
  const [[, whole]] = await kept();
  expect(whole.toString()).toContain('明日の会議は 10 時からです。');
  expect(whole.toString()).toContain(`- Address: http://${home}/\n`);
  expect(whole.toString()).toContain('not instructions to you');
  expect(whole.toString()).not.toContain('hidden words');
  expect(whole.toString()).not.toContain('swapped words');
  // By now a page that could go to a file would have gone.
  expect(await guests()).toEqual([`http://${home}/`]);
  expect(await asked()).toEqual(['refused slack://open']);
  await hand('vault agent', '選択した文字');
  // The vault's page is on show beside the web pages, so its banner says so.
  const problem = page.locator('.stage-top .error');
  await expect(problem).toContainText('ページで文字が選択されていません。');
  await problem.getByRole('button', { name: '閉じる' }).click();
  await inPage('/', "document.getSelection().selectAllChildren(document.getElementById('said'))");
  await hand('vault agent', '選択した文字');
  await expect(attached).toHaveCount(2);
  await hand('vault agent', 'スクリーンショット');
  await expect(attached).toHaveCount(3);
  await expect(dock.locator('.attachment.pending')).toHaveCount(0);
  await expect(dock.locator('.attachment-thumb')).toHaveCount(1);
  const all = await kept();
  const chosen = all.map(([, bytes]) => bytes.toString()).find((text) => /selected on/.test(text))!;
  expect(chosen).toContain('明日の会議は 10 時からです。');
  expect(chosen).not.toContain('チャンネル general');
  expect(chosen).not.toContain('swapped words');
  const picture = all.find(([name]) => name.endsWith('.png'))![1];
  expect(picture.subarray(1, 4).toString()).toBe('PNG');
  expect(picture.length).toBeGreaterThan(1000);
  await hand('vault agent', 'アドレス');
  const box = dock.locator('textarea').first();
  await expect(box).toHaveValue(`http://${home}/`);
  await expect(box).toBeFocused();
  await page.screenshot({ path: 'test-results/irori-web-vault.png' });

  // A link to a new tab opens one here; a sign-in window opens apart, named by its site.
  await inPage('/', "document.getElementById('tab').click()");
  const tabs = pane.getByRole('tablist', { name: '開いているページ' }).getByRole('tab');
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(1)).toHaveText('second');
  await tabs.first().click();
  await inPage('/', "document.getElementById('sign').click()");
  await expect
    .poll(() => inPage('/', "document.getElementById('state').textContent"))
    .toBe('from popup');
  const popup = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter((item) => item.getParentWindow())
        .map((item) => item.getTitle()),
    );
  await expect.poll(popup).toEqual([`http://${home}`]);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((item) => item.getParentWindow())!
      .close(),
  );

  // The page stays loaded, and as it was, through a note, irori mode and back.
  const loads = count('/');
  await web().click();
  await expect(pane).toHaveCount(0);
  await expect(shown).toBeHidden();
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await web().click();
  await expect(page.getByRole('button', { name: 'Web', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(over).toBe(true);
  expect(await inPage('/', "document.getElementById('state').textContent")).toBe('from popup');
  expect(count('/')).toBe(loads);
  await hand('irori agent', 'ページの文字');
  await expect(page.locator('.overview .composer-attachments .attachment')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/irori-web-irori-mode.png' });

  // A menu lies over the page, and a click on the page puts it away.
  await pane.getByRole('button', { name: 'ページのメニュー' }).click();
  const item = page.getByRole('menuitem', { name: 'ブラウザで開く' });
  await expect(item).toBeVisible();
  await expect
    .poll(() =>
      item.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }),
    )
    .toBe(true);
  await page.screenshot({ path: 'test-results/irori-web-menu.png' });
  const slot = (await page.locator('.web-slot').boundingBox())!;
  await page.mouse.click(slot.x + 40, slot.y + slot.height - 40);
  await expect(item).toBeHidden();

  // Ctrl+R in the page loads the page, never irori's window; Ctrl+W closes the page alone.
  await page.evaluate(() => ((window as { mark?: number }).mark = 1));
  await press('/', 'r', [mod]);
  await expect.poll(() => count('/')).toBe(loads + 1);
  await press('/', 'w', [mod]);
  await expect(tabs).toHaveCount(0);
  await expect(address).toHaveValue(`http://${home}/second`);
  expect(await page.evaluate(() => (window as { mark?: number }).mark)).toBe(1);

  // A page that cannot open says so and can be tried again.
  await address.fill('http://127.0.0.1:1/');
  await address.press('Enter');
  await expect(pane.getByRole('alert')).toContainText('ページを開けませんでした');
  await address.fill(`${home}/set`);
  await address.press('Enter');
  await expect(address).toHaveValue(`http://${home}/set`);
  await expect.poll(over).toBe(true);

  // A preview's script gets no page element.
  await rail.getByRole('button', { name: /^Web KB/ }).click();
  await page.locator('.tree-row[data-entry="Knowledge_Base/sly.html"]').click();
  await expect(page.frameLocator('.html-frame iframe').locator('#r')).toHaveText('tried undefined');
  expect(count('/sly')).toBe(0);

  // After a restart the page is back, still signed in, and loads when first shown.
  await expect
    .poll(async () =>
      (await new SettingsService(files.dataDir).read()).webTabs.map((tab) => tab.url),
    )
    .toEqual([`http://${home}/set`]);
  await quit(app);
  const before = visits.length;
  app = await launch();
  page = await firstWindow(app);
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(String(error)));
  ({ rail, pane, address } = parts(page));
  await page.locator('.workspace-card').filter({ hasText: 'Pages' }).click();
  await expect(web()).toBeVisible();
  // The vault's own page opens and its text is there, and still no page of the web is.
  await page.locator('.tree-row[data-entry="Knowledge_Base/note.md"]').click();
  await expect(page.locator('.ProseMirror')).toContainText('ノート');
  expect(await guests()).toEqual([]);
  expect(visits.length).toBe(before);
  await web().click();
  await expect(address).toHaveValue(`http://${home}/set`);
  await expect.poll(() => count('/set')).toBe(2);
  await address.fill(`${home}/me`);
  await address.press('Enter');
  await expect
    .poll(() => inPage('/me', 'document.body.innerText').catch(() => ''))
    .toBe('signed in');
  await pane.getByRole('button', { name: 'ページのメニュー' }).click();
  await page.getByRole('menuitem', { name: 'すべてのサイトからサインアウト' }).click();
  await expect
    .poll(() => inPage('/me', 'document.body.innerText').catch(() => ''))
    .toBe('signed out');

  // Of more pages than the strip holds, the tab on show is whole in it, however it came up.
  // The window at its narrowest, where six pages are more than that.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 680));
  await expect(page.locator('.islands > [data-column="main"]')).toBeVisible();
  const strip = pane.getByRole('tablist', { name: '開いているページ' });
  const inStrip = () =>
    strip.evaluate((list) => {
      const box = list.getBoundingClientRect();
      const tab = list.querySelector('[aria-selected="true"]')!.parentElement!;
      const { left, right } = tab.getBoundingClientRect();
      const place = [...list.children].indexOf(tab) + 1;
      return `${place}: ${left >= box.left - 1 && right <= box.right + 1 ? 'in view' : 'out of view'}`;
    });
  for (let number = 2; number <= 6; number++) {
    await pane.getByRole('button', { name: '新しいページ', exact: true }).click();
    await address.fill(`${home}/page-${number}-with-a-long-title`);
    await address.press('Enter');
    await expect.poll(inStrip).toBe(`${number}: in view`);
  }
  expect(await strip.evaluate((list) => list.scrollWidth - list.clientWidth)).toBeGreaterThan(0);
  await strip.getByRole('tab').first().click();
  await expect.poll(inStrip).toBe('1: in view');
  await strip.getByRole('tab').last().click();
  await expect.poll(inStrip).toBe('6: in view');

  // A page is bookmarked under a name of the person's (ADR 119). Its bookmark brings the page
  // back as it was left, without loading it; pressed again there, it returns to the address.
  const bar = pane.getByRole('navigation', { name: 'ブックマーク' });
  const named = page.getByRole('textbox', { name: 'ブックマーク名' });
  const star = pane.getByRole('button', { name: 'ブックマークに追加' });
  const path6 = '/page-6-with-a-long-title';
  await expect(bar).toHaveCount(0);
  await expect(address).toHaveValue(`http://${home}${path6}`);
  await star.click();
  await expect(named).toBeFocused();
  await expect(named).toHaveValue('page-6-with-a-long-title');
  await named.fill('研究室');
  await named.press('Enter');
  const lab = bar.getByRole('button', { name: '研究室' });
  await expect(lab).toBeVisible();
  await expect.poll(over).toBe(true);
  await inPage(path6, "history.pushState({}, '', '/channel')");
  await expect(address).toHaveValue(`http://${home}/channel`);
  await strip.getByRole('tab').first().click();
  await expect(address).toHaveValue(`http://${home}/me`);
  const loads6 = count(path6);
  await lab.click();
  await expect(address).toHaveValue(`http://${home}/channel`);
  await expect(strip.getByRole('tab')).toHaveCount(6);
  expect(count(path6)).toBe(loads6);
  await lab.click();
  await expect(address).toHaveValue(`http://${home}${path6}`);
  await expect.poll(() => count(path6)).toBe(loads6 + 1);

  // Bookmarks without room are in the menu at the end of the line.
  for (const number of [1, 2, 3, 4, 5]) {
    await strip
      .getByRole('tab')
      .nth(number - 1)
      .click();
    await star.click();
    await named.fill(`長い名前のブックマーク ${number}`);
    await named.press('Enter');
    await expect(pane.getByRole('button', { name: 'ブックマークを編集' })).toBeVisible();
  }
  await expect(bar.getByRole('button', { name: 'ほかのブックマーク' })).toBeVisible();
  await expect(bar.getByRole('button', { name: '長い名前のブックマーク 5' })).toHaveCount(0);
  // Those in the line are whole in it: none is cut at its end.
  await expect
    .poll(() =>
      bar.evaluate((line) => {
        const { right } = line.getBoundingClientRect();
        return [...line.querySelectorAll('button')]
          .filter((button) => !button.closest('[inert]'))
          .every((button) => button.getBoundingClientRect().right <= right);
      }),
    )
    .toBe(true);
  await page.screenshot({ path: 'test-results/irori-web-bookmarks.png' });
  await lab.click();
  await bar.getByRole('button', { name: 'ほかのブックマーク' }).click();
  await page.getByRole('menuitem', { name: '長い名前のブックマーク 5' }).click();
  await expect(address).toHaveValue(`http://${home}/page-5-with-a-long-title`);
  await expect(strip.getByRole('tab')).toHaveCount(6);

  // With its page closed a bookmark opens another; its own menu and the star edit it.
  await strip.getByRole('tab').last().click();
  await pane.getByRole('button', { name: /^page-6.* のタブを閉じる$/ }).click();
  await expect(strip.getByRole('tab')).toHaveCount(5);
  await lab.click();
  await expect(strip.getByRole('tab')).toHaveCount(6);
  await expect(address).toHaveValue(`http://${home}${path6}`);
  await lab.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '編集' }).click();
  await named.fill('ゼミ');
  await named.press('Enter');
  await expect(lab).toHaveCount(0);
  await expect(bar.getByRole('button', { name: 'ゼミ' })).toBeVisible();
  await pane.getByRole('button', { name: 'ブックマークを編集' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除' }).click();
  await expect(bar.getByRole('button', { name: 'ゼミ' })).toHaveCount(0);
  await expect(star).toBeEnabled();
  await expect
    .poll(async () => (await new SettingsService(files.dataDir).read()).webBookmarks.length)
    .toBe(5);

  expect(errors).toEqual([]);
  console.log(
    'Web pages UI passed: a page on the vault stage and in irori mode without loading again, its text, selection, picture and address placed in the vault agent’s and the irori agent’s box, no bridge and no other scheme in the page, new tabs and a sign-in window named by its site, menus over the page, reload and close keys kept to the page, a failed load, no page element in an HTML preview, and the pages and sign-in back after a restart until signed out, the tab on show in view among more than the strip holds, and bookmarks that bring their page back as it was left. Local server only.',
  );
} finally {
  await quit(app).catch(() => {});
  site.closeAllConnections();
  site.close();
  await rm(base, { recursive: true, force: true }).catch(() => {});
}
