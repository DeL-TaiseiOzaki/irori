import { _electron as electron } from '@playwright/test';
import { build, preview } from 'vite';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installScripts } from '../website/install';
import { release, releaseSchema } from '../website/release';
import { checkDocumentation } from './website-docs-smoke';

const temporary = await mkdtemp(path.join(tmpdir(), 'irori-website-'));
// The site as `npm run build:website` left it; preview stops when it is not there. The website's
// own configuration is not loaded here or below: loading it writes the guide into website/docs.
const site = { configFile: false, root: path.resolve('website'), base: './' } as const;
const server = await preview({
  ...site,
  build: { outDir: path.resolve('dist-website') },
  preview: { port: 0, host: '127.0.0.1' },
});
const address = server.httpServer.address();
assert(address && typeof address !== 'string');
const url = `http://127.0.0.1:${address.port}/`;
const harness = path.join(temporary, 'website.cjs');
await writeFile(
  harness,
  `const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 1440, height: 1000, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }});
  window.loadURL(${JSON.stringify(url)});
});
app.on('window-all-closed', () => app.quit());`,
);
// The harness tests a static website; no desktop HostAPI, user KB or provider is loaded.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  ),
);
delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  app = await electron.launch({
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), harness],
    env,
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.reload();
  await page.locator('.download-card').last().waitFor();
  async function checkDownloads(expected: typeof release) {
    assert.equal(
      await page.locator('#release-notes').getAttribute('href'),
      expected.notes ?? 'https://github.com/DeL-TaiseiOzaki/irori/releases',
    );
    for (const [platform, item] of Object.entries(expected.downloads)) {
      const card = page.locator(`.download-card[data-platform="${platform}"]`);
      if (item) {
        assert.equal(await card.locator('a').getAttribute('href'), item.url);
        assert.equal(await card.locator('button').count(), 0);
        assert.equal(
          await card.locator('.artifact-info').innerText(),
          `v${expected.version} · ${item.size}`,
        );
      } else {
        assert.equal(await card.locator('button:disabled').count(), 1);
        assert.equal(await card.locator('a').count(), 0);
      }
      // A command is offered for exactly the platforms that have an installer.
      const command = page.locator(`#install-commands [data-platform="${platform}"] code`);
      assert.equal(await command.count(), item ? 1 : 0);
      if (item)
        assert.match(await command.innerText(), /https:\/\/irori-ai\.com\/install\.(sh|ps1)/);
    }
    assert.equal(
      await page.locator('#install').isVisible(),
      Object.values(expected.downloads).some(Boolean),
    );
  }
  await checkDownloads(release);
  // The scripts the commands fetch are part of the same build and name the same release.
  for (const [name, source] of Object.entries(installScripts(release)))
    assert.equal(await fetch(`${url}${name}`).then((response) => response.text()), source, name);
  const ownAgent = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getUserAgent(),
  );
  const shell = app;
  const visitAs = async (agent: string) => {
    await shell.evaluate(({ BrowserWindow }, value) => {
      BrowserWindow.getAllWindows()[0].webContents.setUserAgent(value);
    }, agent);
    await page.goto(url);
    await page.locator('.download-card').last().waitFor();
  };
  for (const [platform, agent, terminal, script] of [
    ['windows-x64', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'PowerShell', 'install.ps1'],
    ['macos-arm64', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'Terminal', 'install.sh'],
  ] as const) {
    await visitAs(agent);
    const hero = page.locator('#hero-install');
    assert(await hero.isVisible(), platform);
    assert.equal(await hero.locator('.command').getAttribute('data-platform'), platform);
    assert((await hero.locator('code').innerText()).includes(`https://irori-ai.com/${script}`));
    assert.match(await hero.locator('p').innerText(), new RegExp(`into ${terminal}\\.`));
    assert.equal(
      await page.locator('#hero-download').getAttribute('href'),
      release.downloads[platform]!.url,
    );
    // Copy puts the command on the clipboard and, where a page may not, selects it. The button
    // says which for two seconds, so its words are taken down as they change.
    const copy = hero.getByRole('button', { name: /^Copy the/ });
    const command = await hero.locator('code').innerText();
    const copied = async () => {
      const said = copy.evaluate(
        (button) =>
          new Promise((resolve) =>
            new MutationObserver((_, observer) => {
              observer.disconnect();
              resolve(button.textContent);
            }).observe(button, { childList: true }),
          ),
      );
      await copy.click();
      return said;
    };
    await shell.evaluate(({ clipboard }) => clipboard.clear());
    assert.equal(await copied(), 'Copied', platform);
    assert.equal(await shell.evaluate(({ clipboard }) => clipboard.readText()), command);
    await visitAs(agent);
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(Error('No clipboard access'));
    });
    assert.equal(await copied(), 'Selected', platform);
    assert.equal(await page.evaluate(() => getSelection()!.toString()), command);
  }
  await visitAs(ownAgent);
  // No platform is detected in the harness, so no command leads and the hero link stays on the page.
  assert.equal(await page.locator('#hero-install').isVisible(), false);
  await page.getByRole('link', { name: 'Download irori', exact: true }).click();
  await page.waitForURL('**/#download');
  for (const image of await page.locator('.shot img').all()) {
    await image.scrollIntoViewIfNeeded();
    assert(
      await image.evaluate(async (element) => {
        await (element as HTMLImageElement).decode();
        return (element as HTMLImageElement).naturalWidth > 0;
      }),
    );
  }
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/irori-website-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: 'test-results/irori-website-mobile.png', fullPage: true });
  await checkDocumentation(page);
  // The remote control page (ADR 096) is the website's own, reaching only irori's relay.
  const remote = await fetch(`${url}remote/`).then((response) => response.text());
  assert.match(remote, /connect-src wss:\/\/relay\.irori-ai\.com;/);
  for (const name of [
    'app.js',
    'app.css',
    'manifest.webmanifest',
    'icon.png',
    'app-icon.png',
    'licenses.txt',
    'view/page.html',
    'view/licenses.txt',
  ])
    assert.equal((await fetch(`${url}remote/${name}`)).status, 200, name);
  // The page that shows a conversation's files (ADR 111) asks the network for nothing.
  const view = await fetch(`${url}remote/view/`).then((response) => response.text());
  assert.match(view, /default-src 'none'/);
  assert.doesNotMatch(view, /connect-src/);
  // An actual JavaScript-disabled window must still read and navigate static guides.
  const offlineWindow = app.waitForEvent('window');
  await app.evaluate(({ BrowserWindow }, target) => {
    const window = new BrowserWindow({
      width: 1440,
      height: 1000,
      webPreferences: { javascript: false, sandbox: true },
    });
    void window.loadURL(target);
  }, `${url}docs/ja/notes/`);
  const reader = await offlineWindow;
  await reader.locator('h1').waitFor();
  assert.equal(await reader.locator('h1').innerText(), 'ノートの編集');
  assert(await reader.locator('.sidebar-inner').isVisible());
  await reader.getByRole('link', { name: 'English', exact: true }).click();
  await reader.waitForURL('**/docs/en/notes/');
  assert.equal(await reader.locator('h1').innerText(), 'Editing notes');
  await reader.close();
  const available = releaseSchema.parse({
    version: '0.1.0-fixture',
    notes: 'https://example.invalid/irori/releases/tag/v0.1.0-fixture',
    downloads: {
      'windows-x64': {
        url: 'https://example.invalid/irori/windows.exe',
        size: '100 MB',
        sha256: 'a'.repeat(64),
      },
      'macos-arm64': null,
    },
  });
  const fixtures = [
    // A hand-edited manifest can offer nothing; one platform can be published without the other.
    { version: null, notes: null, downloads: { 'windows-x64': null, 'macos-arm64': null } },
    available,
  ];
  for (const [index, fixture] of fixtures.entries()) {
    const outDir = path.join(temporary, `site-${index}`);
    // Inject at build time without editing the real manifest or published build output. Only the
    // download page is built: the guide does not read the manifest.
    await build({
      ...site,
      logLevel: 'error',
      build: { outDir, emptyOutDir: true },
      plugins: [
        {
          name: 'release-fixture',
          enforce: 'pre',
          load(id) {
            if (id === path.resolve('website/releases.json').replaceAll('\\', '/'))
              return JSON.stringify(fixture);
          },
        },
      ],
    });
    const fixtureServer = await preview({
      ...site,
      build: { outDir },
      preview: { port: 0, host: '127.0.0.1' },
    });
    try {
      const fixtureAddress = fixtureServer.httpServer.address();
      assert(fixtureAddress && typeof fixtureAddress !== 'string');
      await page.goto(`http://127.0.0.1:${fixtureAddress.port}/`);
      await page.locator('.download-card').last().waitFor();
      await checkDownloads(fixture);
    } finally {
      await new Promise<void>((resolve, reject) =>
        fixtureServer.httpServer.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    'Website smoke passed: the real manifest, one with a platform missing and one offering nothing, the visitor hint, copying, images, the guide and mobile layout. Fixture downloads are not fetched.',
  );
} finally {
  await app?.close();
  await new Promise<void>((resolve, reject) =>
    server.httpServer.close((error) => (error ? reject(error) : resolve())),
  );
  await rm(temporary, { recursive: true, force: true });
}
