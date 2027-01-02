import { _electron as electron, expect } from '@playwright/test';
import { extractFile, listPackage } from '@electron/asar';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, glob, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { vocabulary } from '../tests/fixtures/ontology';
import { SettingsService } from '../src/host/settings';
import { sshServer } from '../tests/fixtures/ssh-server';

const project = process.cwd();
const built = path.join(project, 'out', `irori-${process.platform}-${process.arch}`);
const run = promisify(execFile);

// macOS enforces the code signature of a downloaded bundle. Forge copies Electron's
// own ad-hoc binaries, so without explicit signing the shipped bundle carries no seal
// and the identifier of Electron, which Gatekeeper reports as a damaged application
// with no route for the user to continue. Verify the bundle Forge actually produced:
// a relocated copy does not carry the extended attributes codesign writes for
// non Mach-O members such as app.asar.
async function verifyMacBundle(bundle: string) {
  await stat(path.join(bundle, 'Contents', '_CodeSignature', 'CodeResources'));
  // codesign reports on stderr; --deep --strict also validates helpers and frameworks.
  const { stderr: verified } = await run('codesign', [
    '--verify',
    '--deep',
    '--strict',
    '--verbose=2',
    bundle,
  ]);
  const { stderr: described } = await run('codesign', ['--display', '--verbose=2', bundle]);
  const identifier = described.match(/^Identifier=(.+)$/m)?.[1];
  assert.equal(identifier, 'io.github.deltaiseiozaki.irori', 'Packaged bundle identity');
  assert.match(described, /^Signature=adhoc$/m, 'Expected an ad-hoc signature');
  // The hardened runtime enforces library validation, which an ad-hoc signature can
  // never satisfy: it has no Team ID, so macOS refuses to load Electron Framework into
  // the app and the process aborts at launch. A published 0.1.5 build did exactly that
  // on macOS 26 while passing every check on the macOS 15 runner, so this flag is
  // asserted absent rather than left to whatever the signing library defaults to.
  const hardenedRuntime = /^CodeDirectory\b.*\bruntime\b/m.test(described);
  assert(!hardenedRuntime, 'Ad-hoc signing must not enable the hardened runtime');
  // Unnotarized code is rejected by Gatekeeper on purpose; record the verdict as
  // evidence of the state users meet rather than asserting a passing assessment.
  const assessment = await run('spctl', ['--assess', '--type', 'execute', '-vv', bundle]).then(
    (result) => result.stderr,
    (error: { stderr?: string }) => error.stderr ?? String(error),
  );
  return {
    identifier,
    adHoc: true,
    hardenedRuntime,
    verified: verified.trim().split(/\r?\n/),
    assessment: assessment.trim().split(/\r?\n/),
  };
}

async function verifyMacSignature() {
  const application = await verifyMacBundle(path.join(built, 'irori.app'));
  // The disk image carries the bytes a reader downloads, so the copy inside it is
  // what Gatekeeper will judge. Verify that copy too, rather than trusting that the
  // image preserved the seal of the bundle beside it.
  const images: string[] = [];
  for await (const filename of glob('out/make/*.dmg', { cwd: project })) images.push(filename);
  assert.equal(images.length, 1, 'Expected one disk image');
  const mountPoint = await mkdtemp(path.join(tmpdir(), 'irori-image-'));
  await run('hdiutil', [
    'attach',
    path.join(project, images[0]),
    '-nobrowse',
    '-readonly',
    '-mountpoint',
    mountPoint,
  ]);
  let image;
  try {
    image = await verifyMacBundle(path.join(mountPoint, 'irori.app'));
  } finally {
    await run('hdiutil', ['detach', mountPoint, '-force']);
    await rm(mountPoint, { recursive: true, force: true });
  }
  return { diskImage: images[0], application, image };
}
const temporary = await mkdtemp(path.join(tmpdir(), 'irori packaged 日本語 '));
const relocated = path.join(temporary, 'application');
let application;
try {
  // Copy the complete Forge output; launch with a different cwd and no Node module search path.
  // macOS frameworks use relative links; rewriting them breaks Chromium's bundle lookup.
  await cp(built, relocated, { recursive: true, verbatimSymlinks: true });
  const mac = process.platform === 'darwin';
  const resources = path.join(
    relocated,
    ...(mac ? ['irori.app', 'Contents', 'Resources'] : ['resources']),
  );
  const macSignature = mac ? await verifyMacSignature() : null;
  const archive = path.join(resources, 'app.asar');
  const entries = listPackage(archive, { isPack: false }).map((entry) =>
    entry.replaceAll('\\', '/').replace(/^\//, ''),
  );
  const packaged = JSON.parse(extractFile(archive, 'package.json').toString());
  for (const entry of [
    'dist/index.html',
    'dist/third-party-notices.txt',
    'dist-host/main.cjs',
    'dist-host/preload.cjs',
    // What irori sends an SSH host (ADR 061); without it no vault there can be reached.
    'dist-host/vault-host.cjs',
    'assets/irori-icon.png',
    'assets/irori-icon-mac.png',
    'assets/irori-icon.ico',
    'assets/irori-icon.icns',
    'LICENSE',
    'docs/THIRD_PARTY_NOTICES.md',
  ])
    assert(entries.includes(entry), `Missing packaged file: ${entry}`);
  const roots = new Set([
    'dist',
    'dist-host',
    'assets',
    'node_modules',
    'package.json',
    'docs',
    'LICENSE',
    'vendor',
  ]);
  assert(
    entries.every((entry) => roots.has(entry.split('/')[0])),
    'Unexpected application data in package',
  );
  // The host bundle keeps every package external, so what it requires is what the application
  // loads from node_modules. Vite bundled the other dependencies into dist/, packaging drops
  // their directories (forge.config.cjs), and the generated notices must name each of them.
  const host = new Set<string>();
  for (const bundle of ['dist-host/main.cjs', 'dist-host/preload.cjs'])
    for (const [, specifier] of extractFile(archive, path.normalize(bundle))
      .toString()
      .matchAll(/\b(?:require|import)\("([^"./][^"]*)"\)/g))
      if (!isBuiltin(specifier) && specifier !== 'electron')
        host.add(specifier.match(/^(@[^/]+\/)?[^/]+/)![0]);
  const notices = extractFile(archive, path.normalize('dist/third-party-notices.txt')).toString();
  for (const name of Object.keys(packaged.dependencies)) {
    const shipped = entries.includes(`node_modules/${name}/package.json`);
    if (host.has(name)) assert(shipped, `Missing runtime dependency: ${name}`);
    else {
      assert(!shipped, `Package the host never loads is packaged: ${name}`);
      const { version } = JSON.parse(
        await readFile(path.join(project, 'node_modules', name, 'package.json'), 'utf8'),
      );
      assert(notices.includes(`\n${name}@${version} (`), `Notices omit bundled ${name}@${version}`);
    }
  }
  for (const name of [
    'electron',
    'node',
    'typescript',
    'tsx',
    '@electron-forge/cli',
    '@playwright/test',
  ])
    assert(
      !entries.includes(`node_modules/${name}/package.json`),
      `Development dependency shipped: ${name}`,
    );
  // No executable the application never runs, and none for another platform: the Agent
  // SDK's own Claude Code binary and node-pty's foreign prebuilds (docs/PACKAGING.md).
  assert.deepEqual(
    entries.filter((entry) => /^node_modules\/@anthropic-ai\/claude-agent-sdk-/.test(entry)),
    [],
    "The Agent SDK's bundled Claude Code binary is packaged",
  );
  const prebuilds = new Set(
    entries.flatMap((entry) => {
      const match = /^node_modules\/node-pty\/prebuilds\/([^/]+)/.exec(entry);
      return match ? [match[1]] : [];
    }),
  );
  assert.deepEqual(
    [...prebuilds].filter((name) => name !== `${process.platform}-${process.arch}`),
    [],
    'node-pty prebuilds for another platform are packaged',
  );

  const inventory = entries
    .filter((entry) => entry.startsWith('node_modules/') && entry.endsWith('/package.json'))
    .flatMap((entry) => {
      const data = JSON.parse(extractFile(archive, path.normalize(entry)).toString());
      return data.name && data.version
        ? [{ name: data.name, version: data.version, license: data.license ?? null }]
        : [];
    });
  // What the application itself weighs on this platform, apart from Electron's own files.
  let unpacked = 0;
  for await (const file of glob('**/*', { cwd: `${archive}.unpacked` })) {
    const info = await stat(path.join(`${archive}.unpacked`, file));
    if (info.isFile()) unpacked += info.size;
  }
  const weight = { asar: (await stat(archive)).size, unpacked };
  // On Windows the program ssh runs to ask the person something ships beside the archive.
  if (process.platform === 'win32')
    assert.ok(
      (await stat(path.join(`${archive}.unpacked`, 'dist-host', 'irori-askpass.exe'))).size > 0,
      'irori-askpass.exe is not packaged outside the archive',
    );
  const env = {
    ...process.env,
    IRORI_DATA_DIR: path.join(temporary, 'device'),
    // The conversation made below is kept in `~/irori`, which on a contributor's own
    // computer is theirs. The other systems run this on their runners alone.
    ...(process.platform === 'linux' && { HOME: path.join(temporary, 'home') }),
  } as Record<string, string>;
  if (process.platform === 'linux') await mkdir(env.HOME);
  // The packaged run exercises the vault agent, which is off until turned on (ADR 021).
  await mkdir(env.IRORI_DATA_DIR, { recursive: true });
  // The checks below read the interface in Japanese; a new device starts in English (ADR 011).
  // Start from the home, which a new device's first-run guide replaces (ADR 080).
  await new SettingsService(env.IRORI_DATA_DIR).save({
    vaultAgent: true,
    language: 'ja',
    setupDone: true,
  });
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  // An installed irori checks for updates by itself; this run must not reach GitHub.
  env.IRORI_AUTOMATIC_UPDATE_CHECKS = '0';
  // Only a source run reads the stand-in installers of a test (ADR 115): one that reads
  // this does not start.
  env.IRORI_TEST_CLI_INSTALLERS = 'read by a packaged irori';
  const launchPackaged = () =>
    electron.launch({
      executablePath: path.join(
        relocated,
        ...(mac
          ? ['irori.app', 'Contents', 'MacOS', 'irori']
          : [process.platform === 'win32' ? 'irori.exe' : 'irori']),
      ),
      // Root containers have no user sandbox and often only 64 MiB of /dev/shm.
      args:
        process.platform === 'linux' && process.getuid?.() === 0
          ? ['--no-sandbox', '--disable-dev-shm-usage']
          : [],
      cwd: temporary,
      env,
      timeout: 60_000,
    });
  application = await launchPackaged();
  const page = await application.firstWindow();
  application.on('console', (message) => {
    if (message.text().startsWith('PACKAGE_RENDERER_EXIT ')) console.error(message.text());
  });
  await application.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows())
      window.webContents.on('render-process-gone', (_event, detail) =>
        console.error(
          'PACKAGE_RENDERER_EXIT ' +
            JSON.stringify({ reason: detail.reason, exitCode: detail.exitCode }),
        ),
      );
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect(page.getByRole('heading', { name: 'vault を追加' })).toBeVisible();
  // URL spelling and in-document navigation must retain the same canonical trust boundary.
  await page.evaluate(() => {
    window.location.hash = 'packaged-smoke';
  });
  // The packaged preload carries the update operations; with automatic checks off, nothing
  // has been requested and nothing is being applied.
  const updateState = await page.evaluate(() => window.irori.updateState());
  assert.deepEqual(updateState.install, { phase: 'idle' });
  assert.equal(updateState.check, undefined);
  const root = path.join(temporary, '検証 KB');
  await mkdir(root);
  await writeFile(path.join(root, 'note.md'), '# Packaged note\n');
  const recovery = await page.evaluate(async (root) => {
    const space = await window.irori.register(root, '配布検証', 'personal');
    const note = await window.irori.read(space.scopeId, 'note.md');
    await window.irori.save({ ...note, text: '# Packaged edit 日本語\n' });
    const found = await window.irori.search(space.scopeId, '日本語');
    const created = await window.irori.createNote(space.scopeId, '復元対象', 'Tools');
    const moved = await window.irori.moveNote(created, 'Tools/名前変更.md', true);
    if (moved.hash !== created.hash || moved.notice)
      throw Error('Packaged move did not preserve source identity');
    const trashed = await window.irori.trashNote(moved);
    const composer = await window.irori.draftWrite(
      { kind: 'composer', scopeId: space.scopeId, agent: 'codex' },
      { text: 'Packaged unsent draft 日本語' },
      null,
    );
    const conflict = await window.irori.draftWrite(
      { kind: 'git-resolution', scopeId: space.scopeId, path: 'note.md' },
      { text: 'Packaged conflict draft', baseVersion: 'a'.repeat(64) },
      null,
    );
    return { scopeId: space.scopeId, trashed, composer, conflict, search: found.hits };
  }, root);
  assert.equal(await readFile(path.join(root, 'note.md'), 'utf8'), '# Packaged edit 日本語\n');
  // node:sqlite loads in the packaged main process; the index lands beside the device data.
  assert.deepEqual(recovery.search, [
    { path: 'note.md', line: 1, preview: '# Packaged edit 日本語' },
  ]);
  await stat(path.join(temporary, 'device', 'search-index', `${recovery.scopeId}.sqlite`));
  // A declared vocabulary and one page: the ontology view loads its lazy chunk in the package.
  await mkdir(path.join(root, '.property'));
  await writeFile(path.join(root, '.property/property.json'), JSON.stringify(vocabulary));
  await page.reload();
  await page.getByRole('checkbox', { name: /配布検証/ }).check();
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();
  await page.getByRole('button', { name: 'note', exact: true }).click();
  await expect(page.locator('.ProseMirror')).toContainText('Packaged edit 日本語');
  const clipboardPng = await application.evaluate(
    async ({ clipboard, ClipboardItem, nativeImage }) => {
      const png = nativeImage
        .createFromBitmap(Buffer.from([0x22, 0x66, 0xcc, 0xff]), {
          width: 1,
          height: 1,
        })
        .toPNG();
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }),
        }),
      ]);
      const item = (await clipboard.read())[0];
      const image = (await item.getType('image/png')) as Blob;
      return Buffer.from(await image.arrayBuffer()).toString('base64');
    },
  );
  // Focus, not a click: on Windows a click can land inside the heading, and Enter split it there.
  await page.locator('.ProseMirror').focus();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.locator('.ProseMirror').evaluate((element) => {
    element.addEventListener(
      'paste',
      (event) => {
        element.setAttribute('data-native-paste', String(event.isTrusted));
      },
      { once: true },
    );
  });
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.locator('.ProseMirror')).toHaveAttribute('data-native-paste', 'true');
  await expect
    .poll(async () =>
      (await readFile(path.join(root, 'note.md'), 'utf8')).includes('_assets/image-'),
    )
    .toBe(true);
  const imageMarkdown = await readFile(path.join(root, 'note.md'), 'utf8');
  expect(imageMarkdown).not.toMatch(/blob:|data:image/);
  const reference = imageMarkdown.match(/_assets\/image-[a-f0-9]+\.png/)![0];
  assert.equal(await readFile(path.join(root, reference), 'base64'), clipboardPng);
  await expect
    .poll(() =>
      page
        .locator('.ProseMirror img')
        .evaluateAll((images) =>
          images.some((image) => (image as HTMLImageElement).naturalWidth === 1),
        ),
    )
    .toBe(true);
  await page.locator('.ProseMirror').evaluate((element) => {
    element.dataset.lifecycle = 'packaged';
  });
  // Click the text, not the editor's middle: a click on the pasted image opens it whole.
  await page.locator('.ProseMirror').getByText('Packaged edit 日本語').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Continuous packaged edit');
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(async () =>
      (await readFile(path.join(root, 'note.md'), 'utf8')).includes('Continuous packaged edit'),
    )
    .toBe(true);
  await expect(page.locator('.ProseMirror')).toHaveAttribute('data-lifecycle', 'packaged');
  await expect(page.locator('.ProseMirror')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.ProseMirror')).not.toContainText('Continuous packaged edit');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.locator('.ProseMirror')).toContainText('Continuous packaged edit');
  await page.keyboard.insertText(' after saving');
  try {
    await expect
      .poll(async () =>
        (await readFile(path.join(root, 'note.md'), 'utf8')).includes(
          'Continuous packaged edit after saving',
        ),
      )
      .toBe(true);
  } catch (error) {
    // This autosave once missed its five seconds on a Windows runner and left no
    // clue; say what the file, the editor and any message showed.
    console.log(
      'note.md on disk:',
      JSON.stringify(await readFile(path.join(root, 'note.md'), 'utf8')),
    );
    console.log('Editor text:', JSON.stringify(await page.locator('.ProseMirror').innerText()));
    console.log(
      'Messages:',
      JSON.stringify(await page.locator('[role="status"], [role="alert"]').allTextContents()),
    );
    throw error;
  }
  await expect(page.locator('.ProseMirror')).toHaveAttribute('data-lifecycle', 'packaged');
  // Reload lives in the note's menu.
  await page.getByRole('button', { name: 'その他', exact: true }).click();
  await page.getByRole('menuitem', { name: '再読み込み', exact: true }).click();
  await expect(page.locator('.ProseMirror')).toContainText('Continuous packaged edit after saving');
  await expect
    .poll(() =>
      page
        .locator('.ProseMirror img')
        .evaluateAll((images) =>
          images.some((image) => (image as HTMLImageElement).naturalWidth === 1),
        ),
    )
    .toBe(true);
  // A runner's small screen has folded the files away beside the agent and the page.
  const files = page.getByRole('button', { name: 'ツリー', exact: true });
  if ((await files.getAttribute('aria-pressed')) === 'false') await files.click();
  await page.getByRole('button', { name: 'オントロジー', exact: true }).first().click();
  // The four declared types, and the three ends that name none.
  await expect(
    page.getByRole('region', { name: 'オントロジー', exact: true }).locator('.react-flow__node'),
  ).toHaveCount(7);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '配布検証 のターミナル', exact: true }).click();
  const terminal = page.getByRole('region', { name: '配布検証 のターミナル' });
  await expect(terminal.locator('.terminal-state')).toHaveText('実行中', { timeout: 15000 });
  await terminal.locator('.xterm-helper-textarea').focus();
  await page.keyboard.insertText(
    process.platform === 'win32'
      ? "Set-Content -LiteralPath 'terminal 日本語.txt' -Value '配布端末から保存' -Encoding utf8"
      : "printf '配布端末から保存\\n' > 'terminal 日本語.txt'",
  );
  await page.keyboard.press('Enter');
  await expect
    .poll(() => readFile(path.join(root, 'terminal 日本語.txt'), 'utf8').catch(() => ''), {
      timeout: 15000,
    })
    .toContain('配布端末から保存');
  await terminal.getByRole('button', { name: '終了して閉じる' }).click();
  const runtime = await application.evaluate(async ({ app }) => {
    const path = process.getBuiltinModule('node:path');
    const { createRequire } = process.getBuiltinModule('node:module');
    const { pathToFileURL } = process.getBuiltinModule('node:url');
    // Playwright evaluates in a VM without an import callback; use Node's standard loader.
    const vm = process.getBuiltinModule('node:vm');
    const importModule = vm.compileFunction('return import(specifier)', ['specifier'], {
      importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
    });
    const fromApp = createRequire(path.join(app.getAppPath(), 'package.json'));
    const claude = await importModule(
      pathToFileURL(fromApp.resolve('@anthropic-ai/claude-agent-sdk')).href,
    );
    return {
      packaged: app.isPackaged,
      ownsDeviceData: app.hasSingleInstanceLock(),
      version: app.getVersion(),
      electron: process.versions.electron,
      node: process.versions.node,
      claude: typeof claude.query,
    };
  });
  assert.equal(runtime.packaged, true);
  assert.equal(runtime.ownsDeviceData, true);
  assert.equal(runtime.version, packaged.version);
  assert.equal(runtime.claude, 'function');
  const conversationScope = await page.evaluate(async () => {
    const space = (await window.irori.spaces())[0];
    await window.irori.queueAgentMessage({
      scopeId: space.scopeId,
      agent: 'codex',
      prompt: 'Packaged pending instruction 日本語',
      notePath: 'note.md',
      sources: [{ scopeId: space.scopeId, path: 'note.md' }],
    });
    return space.scopeId;
  });
  // What ssh asks while it signs in is asked in the window (ADR 061, amended): this
  // system's own ssh, the packaged program it runs to ask, and a server of this run that
  // wants a password and a verification code. The server answers the login's command as a
  // host irori does not run on, so the refusal that names it shows the sign-in went through.
  let asked = 'not run: no ssh on this computer';
  if (spawnSync('ssh', ['-V']).status === 0) {
    const far = await sshServer({
      asks: [
        { prompt: 'Password: ', answer: 'correct horse' },
        { prompt: 'Verification code: ', answer: '424242' },
      ],
      run: () => ({ output: 'IRORI-NEEDS Smoke x1\n', code: 0 }),
    });
    try {
      const hostId = await page.evaluate(async (port) => {
        const host = await window.irori.saveRemoteHost({
          name: 'Smoke box',
          destination: 'smoke@127.0.0.1',
          port,
        });
        void window.irori.connectRemoteHost(host.id).catch(() => {});
        return host.id;
      }, far.port);
      const question = page.getByRole('dialog', { name: 'Smoke box に接続' });
      const words = question.locator('.ssh-question-text');
      // OpenSSH words this line with or without a colon after "is", by its version.
      await expect(words).toHaveText(/fingerprint is:? SHA256:/, { timeout: 60_000 });
      await question.getByRole('button', { name: '続ける' }).click();
      await expect(words).toContainText('Password:', { timeout: 60_000 });
      await question.getByRole('textbox', { name: 'ssh への答え' }).fill('correct horse');
      await question.getByRole('button', { name: '送信' }).click();
      await expect(words).toContainText('Verification code:', { timeout: 60_000 });
      await question.getByRole('textbox', { name: 'ssh への答え' }).fill('424242');
      await question.getByRole('button', { name: '送信' }).click();
      await expect(question).toHaveCount(0, { timeout: 60_000 });
      await expect
        .poll(
          () =>
            page.evaluate(
              async (id) =>
                (await window.irori.remoteHosts()).find((item) => item.id === id)?.detail ?? '',
              hostId,
            ),
          { timeout: 60_000 },
        )
        .toContain('Smoke x1');
      assert.equal(far.state.logins, 1);
      await page.evaluate((id) => window.irori.removeRemoteHost(id), hostId);
      asked = 'host key, password and verification code answered in the window';
    } catch (error) {
      // What ssh said, for a run that cannot be watched.
      console.error(
        'ssh questions failed:',
        JSON.stringify({
          hosts: await page.evaluate(() => window.irori.remoteHosts()).catch(() => undefined),
          server: far.state,
          ssh: spawnSync('ssh', ['-V'], { encoding: 'utf8' }).stderr.trim(),
        }),
      );
      throw error;
    } finally {
      await far.close();
      // The key of this run's server is taken off the person's known hosts again.
      spawnSync('ssh-keygen', ['-R', `[127.0.0.1]:${far.port}`]);
    }
  }
  await application.close();
  application = await launchPackaged();
  const restored = await application.firstWindow();
  restored.on('pageerror', (error) => errors.push(error.message));
  const restoredRecovery = await restored.evaluate(async (recovery) => {
    const composerKey = {
      kind: 'composer' as const,
      scopeId: recovery.scopeId,
      agent: 'codex' as const,
    };
    const conflictKey = {
      kind: 'git-resolution' as const,
      scopeId: recovery.scopeId,
      path: 'note.md',
    };
    const composer = await window.irori.draftRead(composerKey);
    const conflict = await window.irori.draftRead(conflictKey);
    const trashed = await window.irori.trashedNotes(recovery.scopeId);
    const note = await window.irori.restoreNote(recovery.scopeId, recovery.trashed.id);
    await window.irori.draftWrite(composerKey, { text: null }, composer!.revision);
    return {
      composer,
      conflict,
      trashed,
      note,
      cleared: await window.irori.draftRead(composerKey),
    };
  }, recovery);
  assert.deepEqual(restoredRecovery.composer, { ...recovery.composer, baseVersion: undefined });
  assert.deepEqual(restoredRecovery.conflict, recovery.conflict);
  assert.equal(restoredRecovery.trashed[0].id, recovery.trashed.id);
  assert.equal(restoredRecovery.note.hash, recovery.trashed.hash);
  assert.equal(restoredRecovery.note.notice, undefined);
  assert.equal(restoredRecovery.cleared?.text, null);
  assert.equal(
    await readFile(path.join(root, 'Tools/名前変更.md'), 'utf8'),
    restoredRecovery.note.text,
  );
  await restored.locator('.workspace-card').first().click();
  await expect(restored.getByLabel('送信待ち', { exact: true })).toContainText(
    'Packaged pending instruction 日本語',
  );
  await expect(restored.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  const savedConversation = await restored.evaluate(
    (id) => window.irori.agentConversation(id, 'codex'),
    conversationScope,
  );
  assert.equal(savedConversation.queued[0].notePath, 'note.md');
  assert.equal(savedConversation.queued[0].sources?.[0].scopeId, conversationScope);
  assert.equal(savedConversation.events.length, 0); // No native prompt has been submitted.
  await restored
    .getByLabel('送信待ち', { exact: true })
    .getByRole('button', { name: '送信待ち 1 を取消', exact: true })
    .click();
  await expect(restored.getByLabel('送信待ち', { exact: true })).toHaveCount(0);
  await application.close();
  application = undefined;
  assert.deepEqual(errors, []);

  const artifacts = [];
  for await (const filename of glob('out/make/**/*', { cwd: project })) {
    const info = await stat(filename);
    if (!info.isFile()) continue;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filename)) hash.update(chunk);
    artifacts.push({
      file: filename.replaceAll('\\', '/'),
      size: info.size,
      sha256: hash.digest('hex'),
    });
  }
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/package-smoke.json',
    JSON.stringify(
      {
        evidence:
          'Relocated Forge package, unsigned on Windows and Linux and ad-hoc signed on macOS; SDK imports, save/undo/redo and editing after autosave, native OS clipboard image paste/bytes/reopen, ontology view, Japanese note/terminal file save, private composer/conflict draft and recoverable note deletion restored after restart, guarded note move with source identity, queued instruction restored without execution after restart, single-instance ownership; no model inference; not installed-device acceptance',
        rootContainerFallback: process.platform === 'linux' && process.getuid?.() === 0,
        platform: process.platform,
        arch: process.arch,
        macSignature,
        runtime,
        weight,
        inventory,
        artifacts,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    `Packaged app passed: ${process.platform}/${process.arch}, isolated launch, both SDK imports, Japanese note save, ontology view and normal shutdown. ` +
      `What ssh asks: ${asked}. ` +
      `The application weighs ${weight.asar} bytes archived and ${weight.unpacked} unpacked.`,
  );
} catch (error) {
  // Preserve the actual failure if Windows briefly retains an executable handle during cleanup.
  console.error('Packaged app verification failed:', error);
  throw error;
} finally {
  await application?.close();
  await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
