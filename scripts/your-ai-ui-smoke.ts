import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { showEveryWindowItem } from '../tests/fixtures/window-items';
import { runSettings } from '../tests/fixtures/run-settings';
import { expect, firstWindow, quit, skip } from '../tests/fixtures/smoke';

// The irori agent in irori mode: set up its folder, edit its Schema, hand work to a vault's agent
// with `irori call` (ADR 050) as a sub-session that asks and reports in the conversation (ADR 114),
// see it on the map, open the paths of its reply, register a folder with the `irori` command, and
// choose its CLI and its folder. What the hand-off does in the host is in tests/your-ai.test.ts and
// tests/vault-command.test.ts. `claude` and `codex` are protocol fixtures; no model runs.
if (process.platform === 'win32') skip('Your-AI UI executable fixtures are POSIX only.');
const base = await mkdtemp(path.join(tmpdir(), 'irori your AI UI '));
const home = path.join(base, 'home');
await mkdir(home);
const files = new FileService(path.join(base, 'device'));
await files.init();
// This suite exercises the vault agent, which is off until turned on (ADR 021).
await new SettingsService(files.dataDir).save({ vaultAgent: true });
const roots: string[] = [];
for (const name of ['Product', 'Research']) {
  const root = path.join(base, name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', `${name} note.md`), `# ${name}\n`);
  await writeFile(path.join(root, 'AGENTS.md'), `# ${name} agents\n`);
  roots.push(root);
}
const product = await files.register(roots[0], 'Product', 'team');
const research = await files.register(roots[1], 'Research', 'personal');
const workspace = await new WorkspaceService(files).save('Lab', [
  product.scopeId,
  research.scopeId,
]);
const bin = path.join(base, 'bin');
await mkdir(bin);
await writeFile(
  path.join(bin, 'claude'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/claude-your-ai.mjs')).href)}).then(m=>m.run());\n`,
  { mode: 0o700 },
);
// Your AI on another CLI: Codex's protocol fixture.
await writeFile(
  path.join(bin, 'codex'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
  { mode: 0o700 },
);
await chooseJapanese(files.dataDir);
await showEveryWindowItem(files.dataDir);
const env = {
  ...process.env,
  HOME: home,
  PATH: bin + path.delimiter + process.env.PATH,
  IRORI_DATA_DIR: files.dataDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
const you = path.join(home, 'irori', 'you');
const errors: string[] = [];
await mkdir('test-results', { recursive: true });
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.setDefaultTimeout(20000);
  // The person allows what an agent's `irori` command asks for, and configuration
  // that runs without asking; every other system dialog is the app's own.
  await app.evaluate(({ dialog }) => {
    const original = dialog.showMessageBox.bind(dialog);
    const asked: string[] = ((globalThis as { asked?: string[] }).asked = []);
    dialog.showMessageBox = (async (...args: Parameters<typeof original>) => {
      const options = args.at(-1) as Electron.MessageBoxOptions;
      if (/しようとしています|確認なしで動く|プログラムを実行します/.test(options.message)) {
        asked.push(`${options.message}\n${options.detail ?? ''}`);
        return { response: 1, checkboxChecked: false };
      }
      return original(...args);
    }) as never;
  });
  const asked = () =>
    app.evaluate(() => (globalThis as { asked?: string[] }).asked ?? []) as Promise<string[]>;
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  const rail = page.getByRole('navigation', { name: 'vault' });
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();

  // The irori agent is set up from irori mode.
  const island = page.getByRole('complementary', { name: 'irori agent', exact: true });
  await expect(island).toContainText(you);
  await island.getByRole('button', { name: 'irori agent を用意する' }).click();
  const composer = island.getByLabel('irori agent への指示');
  await expect(composer).toBeVisible();
  const map = page.getByRole('region', { name: 'vault マッピング' });
  // The island beside the map widens by its handle, and keeps that width on the device.
  const narrow = (await island.boundingBox())!.width;
  const handle = (await page.getByRole('separator', { name: 'エージェントの幅' }).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x - 160, handle.y + handle.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await island.boundingBox())!.width).toBeGreaterThan(narrow + 120);
  await expect
    .poll(async () =>
      Object.keys((await page.evaluate(() => window.irori.deviceSettings())).layouts),
    )
    .toContainEqual(expect.stringContaining('irori-overview'));

  // The Your AI screen names each vault's agent, the name `irori call` takes.
  await map.getByRole('button', { name: 'irori agent の Schema を開く' }).click();
  const vaultAgents = page.getByRole('region', { name: 'vault agent' });
  await expect(
    vaultAgents.getByRole('listitem').filter({ hasText: 'Product agent' }),
  ).toContainText('vault-product');
  await expect(vaultAgents.getByRole('listitem')).toHaveCount(2);
  // A standard skill the folder lacks is offered again.
  const youFolder = page.getByRole('region', { name: 'irori agent のフォルダ' });
  const addSkills = youFolder.getByRole('button', { name: '標準スキルを追加', exact: true });
  await expect(addSkills).toHaveCount(0);
  await rm(path.join(you, '.agents', 'skills', 'connect-folder'), { recursive: true });
  await youFolder.getByRole('button', { name: 'フォルダを読み直す', exact: true }).click();
  await addSkills.click();
  await expect(addSkills).toHaveCount(0);
  expect(
    await readFile(path.join(you, '.agents', 'skills', 'connect-folder', 'SKILL.md'), 'utf8'),
  ).toContain('irori connect');
  // Its Schema is edited as settings, the same as a vault's: the instructions
  // open first, and a rule is added in its own folder.
  const youGroup = (name: string) =>
    youFolder.getByRole('group', { name: `Schema の${name}`, exact: true });
  const settings = page.getByRole('region', { name: 'Schema の設定' });
  await expect(settings.getByRole('textbox', { name: '指示', exact: true })).toHaveValue(
    /^# irori agent\n/,
  );
  await youGroup('ルール').getByRole('button', { name: 'ルールを追加', exact: true }).click();
  await settings.getByRole('textbox', { name: 'ファイル名', exact: true }).fill('tone');
  await settings
    .getByRole('textbox', { name: 'ルール', exact: true })
    .fill('Report in Japanese.\n');
  await settings.getByRole('button', { name: '作成', exact: true }).click();
  await expect(youGroup('ルール').getByRole('button', { name: 'tone.md' })).toBeVisible();
  expect(await readFile(path.join(you, '.claude', 'rules', 'tone.md'), 'utf8')).toBe(
    'Report in Japanese.\n',
  );
  // The folder as files, read-only.
  await youFolder.getByRole('button', { name: 'ファイルとして表示', exact: true }).click();
  await youFolder.getByRole('button', { name: 'AGENTS.md' }).click();
  await expect(page.getByRole('region', { name: 'ファイルの内容' })).toContainText(
    'irori call <name>',
  );
  await youFolder.getByRole('button', { name: 'ファイルとして表示', exact: true }).click();
  await page.getByRole('button', { name: 'irori mode に戻る' }).click();

  // A request goes to your AI with the workspace's vaults; it hands a note to
  // Product's agent with `irori call`. That agent works as a sub-session of the
  // conversation (ADR 114): the irori agent's turn ends without waiting for it, and
  // the conversation takes the person's next words. The vault agent writes without
  // asking (ADR 050 decision 2, amended), and what it asks the person shows here.
  await composer.fill('Write a decision note. Ask first.');
  await island.getByRole('button', { name: '送信', exact: true }).click();
  const request = island.getByRole('group', { name: 'エージェントからの質問' });
  await expect(request).toContainText('Product agent から');
  const handOffs = island.getByRole('list', { name: '依頼' });
  await expect(handOffs).toContainText('Write a note in Product');
  await expect(handOffs).toContainText('要対応');
  await expect(island).toContainText('Handed the note to the Product agent');
  // The turn is over while the sub-session waits: nothing of the conversation's own runs.
  // The sub-session can be stopped alone, and the conversation as a whole.
  await expect(handOffs.getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await expect(island.getByRole('button', { name: '送信', exact: true })).toBeVisible();
  await expect(island.getByRole('button', { name: '停止', exact: true })).toHaveCount(2);
  await expect(composer).toBeEnabled();
  // The sub-session is nested under the conversation it belongs to, among what needs the person.
  await expect(page.locator('.session-lane.attention .hand-off:visible')).toHaveCount(1);
  // The map draws the hand-off and marks the vault at work. A label the pill cuts short is read
  // whole on hover.
  await expect(map.locator('.map-pill.hand-off')).toContainText('Write a note in Product');
  await expect(map.locator('.map-pill.hand-off')).toHaveAttribute(
    'title',
    /Write a note in Product/,
  );
  await expect(map.getByRole('button', { name: 'Product を開く' })).toHaveClass(/handed/);
  // Another window takes the vault at work out of the workspace: its line goes with it (#891).
  const [other] = await Promise.all([
    app.waitForEvent('window'),
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('new-window')!.click()),
  ]);
  other.on('pageerror', (error) => errors.push(String(error)));
  await expect(other.locator('.workspace-card').filter({ hasText: 'Lab' })).toBeVisible();
  const holdVaults = (scopeIds: string[]) =>
    other.evaluate(({ name, id, scopeIds }) => window.irori.saveWorkspace(name, scopeIds, id), {
      ...workspace,
      scopeIds,
    });
  await holdVaults([research.scopeId]);
  await expect(map.locator('.map-node')).toHaveCount(1);
  await expect(map.locator('.map-hand-off, .map-pill.hand-off')).toHaveCount(0);
  // Back behind the other vault of a row, its line runs past that one, and its label covers no
  // part of either. The row holds both once the session board is hidden.
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await holdVaults([research.scopeId, product.scopeId]);
  await expect(map.locator('.map-hand-off')).toHaveCount(1);
  const boxes = (selector: string) =>
    map.locator(selector).evaluateAll((items) =>
      items.map((item) => {
        const { left, top, right, bottom } = item.getBoundingClientRect();
        return { left, top, right, bottom, text: item.textContent };
      }),
    );
  const covered = async () => {
    const marks = await boxes('.map-node-body > *, .map-hearth > *');
    return (await boxes('.map-pill')).flatMap((pill) =>
      marks
        .filter(
          (mark) =>
            pill.left < mark.right &&
            mark.left < pill.right &&
            pill.top < mark.bottom &&
            mark.top < pill.bottom,
        )
        .map((mark) => mark.text),
    );
  };
  const rows = async () => new Set((await boxes('.map-node')).map(({ top }) => Math.round(top)));
  await expect.poll(async () => (await rows()).size).toBe(1);
  await expect(map.locator('.map-pill.hand-off')).toContainText('Write a note in Product');
  await expect.poll(covered).toEqual([]);
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await other.close();
  // Its Schema is edited while it runs, as a vault's is during its run (ADR 020 D5).
  await map.getByRole('button', { name: 'irori agent の Schema を開く' }).click();
  await expect(page.getByRole('region', { name: 'Schema の設定' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Schema の設定' })).not.toContainText(
    '変更できません',
  );
  await expect(youFolder.getByRole('button', { name: 'ルールを追加', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'irori mode に戻る' }).click();
  await page.screenshot({ path: 'test-results/irori-your-ai.png' });
  // Research becomes the last vault on show.
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();

  // Answered here, the vault agent writes in its vault. Its report comes to the
  // conversation, and the irori agent reads it in a turn of its own.
  await request.getByRole('radio', { name: 'From your AI' }).click();
  await expect(island.getByRole('group', { name: '許可の要求' })).toHaveCount(0);
  await expect(island).toContainText('Read the report of the Product agent.');
  // The report is a row that opens to its words.
  await island.locator('.log-fold.report > summary', { hasText: 'Product agent から' }).click();
  await expect(island.locator('.log-fold.report')).toContainText(
    'Wrote Knowledge_Base/from-your-ai.md.',
  );
  // All have reported and the session went on: whom it asked is one row too, and a row in it
  // opens that vault agent's part of the work.
  await island.locator('.log-fold > summary', { hasText: '依頼 1 件' }).click();
  await expect(handOffs).toContainText('完了');
  await expect(handOffs.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await handOffs.getByRole('button', { name: /Write a note in Product/ }).click();
  const details = island.getByRole('region', { name: '作業の詳細' });
  await expect(details.locator('.work-part').first()).toContainText('Write a note in Product');
  await expect(details.locator('.work-part').last()).toContainText(
    'Wrote Knowledge_Base/from-your-ai.md.',
  );
  await details.getByRole('button', { name: '会話に戻る' }).click();
  await expect(island.getByRole('group', { name: 'エージェントからの質問' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-sub-session-report.png' });
  // The irori agent's Schema opens on its screen and the vault agent's file is found
  // in Product, even though Research was the last vault on show (ADR 044).
  const replyPaths = island.locator('.message-markdown .path-link');
  await replyPaths.filter({ hasText: 'AGENTS.md' }).click();
  await expect(page.getByRole('region', { name: 'ファイルの内容' })).toContainText('# irori agent');
  await page.getByRole('button', { name: 'irori mode に戻る' }).click();
  // A vault's file is read in irori mode, beside the columns (ADR 068).
  await replyPaths.filter({ hasText: 'from-your-ai.md' }).click();
  const reading = page.getByRole('region', { name: 'ファイル', exact: true });
  await expect(reading.locator('.ProseMirror')).toContainText('From your AI');
  await expect(page.getByRole('region', { name: 'Product のファイル' })).toBeVisible();
  await expect(island).toBeVisible();
  await page
    .getByRole('radiogroup', { name: 'irori mode の表示' })
    .getByRole('radio', { name: 'マッピング', exact: true })
    .click();
  await expect(map.locator('.map-pill.hand-off')).toHaveCount(0);

  // The irori agent's CLI and model are chosen in its column and kept on the device.
  const cli = island.getByLabel('エージェント', { exact: true });
  await expect(cli).toHaveValue('claude');
  await cli.selectOption('codex');
  await expect(cli).toHaveValue('codex');
  const run = runSettings(island);
  await run.choose('gpt-other');
  await run.model('gpt-other');
  await expect
    .poll(async () => (await page.evaluate(() => window.irori.deviceSettings())).yourAi)
    .toEqual({ agent: 'codex', models: { codex: 'gpt-other' } });

  // The irori agent registers a folder with the `irori` command, which irori's own runtime runs
  // as Node: it becomes a vault of this workspace, and the rail and the map show it at once.
  const notes = path.join(base, 'Notes');
  await mkdir(notes);
  await composer.fill(`Register my notes.\nrun: irori add ${JSON.stringify(notes)} --name Notes`);
  await island.getByRole('button', { name: '送信', exact: true }).click();
  await expect(rail.getByRole('button', { name: /^Notes/ })).toBeVisible();
  await expect(map.getByRole('button', { name: 'Notes を開く' })).toBeVisible();
  // Registering a vault is the person's to allow, each time an agent asks.
  expect((await asked()).some((text) => text.includes(`irori add ${notes} --name Notes`))).toBe(
    true,
  );
  // The command ended well. Its log may still be written to: only whole lines are read.
  const commands = async () =>
    (await readFile(path.join(you, 'fixture-requests.jsonl'), 'utf8').catch(() => ''))
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.type === 'command')
      .map((entry) => entry.code);
  await expect.poll(commands).toEqual([0]);

  // The workspace chooses another folder for the irori agent (ADR 044), which is set up there.
  const chosen = path.join(base, 'Lab agent');
  await mkdir(path.join(chosen, '.claude'), { recursive: true });
  await writeFile(path.join(chosen, '.claude', 'settings.json'), '{}\n');
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as never;
  }, chosen);
  await map.getByRole('button', { name: 'irori agent の Schema を開く' }).click();
  await expect(page.locator('.you-root')).toContainText(you);
  const folderSetting = page.getByRole('region', { name: 'irori agent の Schema フォルダ' });
  await folderSetting.getByRole('button', { name: 'フォルダを選ぶ', exact: true }).click();
  await expect(island.getByRole('button', { name: 'irori agent を用意する' })).toBeVisible();
  await expect(
    island.getByRole('region', { name: 'irori agent の Schema フォルダ' }),
  ).toContainText(chosen);
  // A folder that already holds files is refused where the button is (#269).
  await island.getByRole('button', { name: 'irori agent を用意する' }).click();
  await expect(island.getByRole('alert')).toContainText(`${chosen} にはすでにファイルがあります。`);
  await page.screenshot({ path: 'test-results/irori-agent-setup-error.png' });
  await expect(island.getByRole('button', { name: 'irori agent を用意する' })).toBeEnabled();
  expect(errors).toEqual([]);
  console.log(
    'Your-AI UI passed: setup from irori mode, the column widened by its handle, each vault agent named, a missing standard skill offered again, the Schema settings (instructions and a rule, editable while it runs) and its files, a hand-off with irori call that works as a sub-session while the turn ends, its question answered in the conversation, its report read in a turn of its own, the map’s line and label through a change of the workspace in another window, paths in a reply opened where they are, the CLI and model chosen, a folder registered with the irori command joining the workspace, and a folder chosen for the workspace, one already holding files refused beside the button. Protocol fixtures only.',
  );
} finally {
  const [first] = app.windows();
  await first?.evaluate(() => window.irori.cancel()).catch(() => {});
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
