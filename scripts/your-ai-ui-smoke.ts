import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { showEveryWindowItem } from '../tests/fixtures/window-items';
import { runSettings } from '../tests/fixtures/run-settings';

// Your AI in the Overview: set up its folder, hand work to a vault's agent with
// `irori call` (ADR 050), which works without asking, answer that agent's
// question where your AI's are answered, read its report, keep your AI out of the vaults and hold them while
// it works. `claude` is a protocol fixture; no model runs.
if (process.platform === 'win32') {
  console.log('Your-AI UI executable fixtures are POSIX only.');
  process.exit(0);
}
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
  const page = await app.firstWindow();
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
  // Each side of a hand-off logs in its Schema folder, independently of its session work.
  const fixtureLog = async (folder = you) =>
    (await readFile(path.join(folder, 'your-ai-fixture.jsonl'), 'utf8').catch(() => ''))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
  const rail = page.getByRole('navigation', { name: 'vault' });
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();

  // Your AI is set up from the Overview; its starter never overwrites anything.
  const island = page.getByRole('complementary', { name: 'irori agent', exact: true });
  await expect(island).toContainText(you);
  await island.getByRole('button', { name: 'irori agent を用意する' }).click();
  const composer = island.getByLabel('irori agent への指示');
  await expect(composer).toBeVisible();
  // irori mode hides the page, so the window's errors show over it instead.
  const large = path.join(base, 'large.bin');
  await writeFile(large, Buffer.alloc(25 * 1024 * 1024 + 1));
  await island.locator('.composer input[type=file]').setInputFiles(large);
  const windowError = page.locator('.window-error');
  await expect(windowError).toHaveAttribute('role', 'alert');
  await expect(windowError).toContainText('large.bin は 25 MiB を超えるため添付できません。');
  await page.screenshot({ path: 'test-results/irori-window-error.png' });
  await windowError.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(windowError).toHaveCount(0);
  expect(await readFile(path.join(you, 'AGENTS.md'), 'utf8')).toContain('# irori agent');
  // It comes with the standard skills for setting up vaults.
  expect(
    await readFile(path.join(you, '.agents', 'skills', 'irori-setup', 'SKILL.md'), 'utf8'),
  ).toContain('name: irori-setup');
  const map = page.getByRole('region', { name: 'vault マッピング' });
  await expect(map.getByRole('button', { name: 'irori agent の Schema を開く' })).toBeVisible();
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
  // A standard skill the folder lacks is offered again; the others are left as they are.
  const youFolder = page.getByRole('region', { name: 'irori agent のフォルダ' });
  const addSkills = youFolder.getByRole('button', { name: '標準スキルを追加', exact: true });
  await expect(addSkills).toHaveCount(0);
  await rm(path.join(you, '.agents', 'skills', 'connect-folder'), { recursive: true });
  await writeFile(path.join(you, '.agents', 'skills', 'new-vault', 'SKILL.md'), 'Mine.\n');
  await youFolder.getByRole('button', { name: 'フォルダを読み直す', exact: true }).click();
  await addSkills.click();
  await expect(addSkills).toHaveCount(0);
  expect(
    await readFile(path.join(you, '.agents', 'skills', 'connect-folder', 'SKILL.md'), 'utf8'),
  ).toContain('irori connect');
  expect(await readFile(path.join(you, '.agents', 'skills', 'new-vault', 'SKILL.md'), 'utf8')).toBe(
    'Mine.\n',
  );
  // Its Schema is edited as settings, the same as a vault's: the instructions
  // open first, and a rule and a skill are added in its own folder.
  const youPanel = page.getByRole('region', { name: 'irori agent のフォルダ' });
  const youGroup = (name: string) =>
    youPanel.getByRole('group', { name: `Schema の${name}`, exact: true });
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
  await youGroup('スキル').getByRole('button', { name: 'スキルを追加', exact: true }).click();
  await settings.getByRole('textbox', { name: '名前', exact: true }).fill('weekly');
  await settings.getByRole('textbox', { name: '説明', exact: true }).fill('Plans the week.');
  await settings.getByRole('textbox', { name: '手順', exact: true }).fill('Ask each vault.');
  await settings.getByRole('button', { name: '作成', exact: true }).click();
  await expect(youGroup('スキル').getByRole('button', { name: 'weekly' })).toBeVisible();
  expect(await readFile(path.join(you, '.agents', 'skills', 'weekly', 'SKILL.md'), 'utf8')).toBe(
    '---\nname: weekly\ndescription: Plans the week.\n---\n\nAsk each vault.\n',
  );
  // The folder as files, read-only.
  await youPanel.getByRole('button', { name: 'ファイルとして表示', exact: true }).click();
  await youPanel.getByRole('button', { name: 'AGENTS.md' }).click();
  await expect(page.getByRole('region', { name: 'ファイルの内容' })).toContainText(
    'irori call <name>',
  );
  await youPanel.getByRole('button', { name: 'ファイルとして表示', exact: true }).click();
  await page.getByRole('button', { name: 'irori mode に戻る' }).click();

  // The irori agent asks nothing: it runs in full access (ADR 050 decision 2, amended).
  const run = runSettings(island);
  await run.access('full-access');
  // A request goes to your AI with the workspace's vaults; it hands a note to
  // Product's agent with `irori call`. That agent works as a sub-session of the
  // conversation (ADR 114): the irori agent's turn ends without waiting for it, and
  // the conversation takes the person's next words. The vault agent writes without
  // asking (ADR 050 decision 2, amended), and what it asks the person shows here.
  await composer.fill('Write a decision note. Ask first.');
  await island.getByRole('button', { name: '送信', exact: true }).click();
  const request = island.getByRole('group', { name: 'エージェントからの質問' });
  await expect(request).toContainText('Product agent から');
  const handOffs = island.getByRole('list', { name: 'vault への依頼' });
  await expect(handOffs).toContainText('Write a note in Product');
  await expect(handOffs).toContainText('要対応');
  await expect(island).toContainText('Handed the note to the Product agent');
  // The turn is over while the sub-session waits: nothing of the conversation's own runs.
  // The sub-session can be stopped alone, and the conversation as a whole.
  await expect(handOffs.getByRole('button', { name: '停止', exact: true })).toBeVisible();
  await expect(island.getByRole('button', { name: '送信', exact: true })).toBeVisible();
  await expect(island.getByRole('button', { name: '停止', exact: true })).toHaveCount(2);
  await expect(composer).toBeEnabled();
  // The sub-session is nested under the conversation it belongs to, which stands with it
  // among those that need the person; only the sub-session waits for an answer.
  const board = page.locator('.session-board:visible');
  await expect(board.locator('.session-lane.attention .hand-off')).toHaveCount(1);
  await expect(board.locator('.session-board-head')).toContainText('2');
  await expect(board.locator('.session-lane.attention h3')).toContainText('1');
  // The map draws the hand-off, and the brains are held while your AI works. A label the
  // pill cuts short is read whole on hover.
  await expect(map.locator('.map-pill.hand-off')).toContainText('Write a note in Product');
  await expect(map.locator('.map-pill.hand-off')).toHaveAttribute(
    'title',
    /Write a note in Product/,
  );
  await expect(map.getByRole('button', { name: 'Product を開く' })).toHaveClass(/handed/);
  // Another window removes the waiting hand-off's vault from the workspace, then restores it.
  const showVaults = (scopeIds: string[]) =>
    app.evaluate(
      ({ BrowserWindow }, event) =>
        BrowserWindow.getAllWindows()[0].webContents.send('irori:event', event),
      { type: 'vaults', workspace: { ...workspace, scopeIds } },
    );
  await showVaults([research.scopeId]);
  await expect(map.locator('.map-node')).toHaveCount(1);
  await expect(map.locator('.map-hand-off, .map-pill.hand-off')).toHaveCount(0);
  // Behind the other vault of a row its line runs past that one, and its label covers no part of
  // either. The row holds both once the session board is hidden.
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await showVaults([research.scopeId, product.scopeId]);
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
  await expect.poll(covered).toEqual([]);
  await page.keyboard.press('ControlOrMeta+Shift+KeyB');
  await showVaults(workspace.scopeIds);
  await expect(map.locator('.map-pill.hand-off')).toContainText('Write a note in Product');
  // Its Schema is edited while it runs, as a vault's is during its run (ADR 020 D5).
  await map.getByRole('button', { name: 'irori agent の Schema を開く' }).click();
  await expect(page.getByRole('region', { name: 'Schema の設定' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Schema の設定' })).not.toContainText(
    '変更できません',
  );
  await expect(youPanel.getByRole('button', { name: 'ルールを追加', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'irori mode に戻る' }).click();
  await page.screenshot({ path: 'test-results/irori-your-ai.png' });
  await rail.getByRole('button', { name: /^Research・AI/ }).click();
  await expect(page.locator('.brain-names strong')).toHaveText('Research');
  await page
    .locator('.focused-lane .lane-header')
    .getByRole('button', { name: 'エージェント', exact: true })
    .click();
  // The person's own conversation in a handed vault is not held (ADR 020).
  await expect(page.getByRole('textbox', { name: 'エージェントへの指示' })).toBeEnabled();
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();

  // Answered here, the vault agent writes in its vault. Its report comes to the
  // conversation, and the irori agent reads it in a turn of its own.
  await request.getByRole('radio', { name: 'From your AI' }).click();
  await expect(island.getByRole('group', { name: '許可の要求' })).toHaveCount(0);
  await expect(island.locator('.message.report')).toContainText(
    'Wrote Knowledge_Base/from-your-ai.md.',
  );
  await expect(island).toContainText('Read the report of the Product agent.');
  await expect(handOffs).toContainText('完了');
  await expect(handOffs.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await expect(island.getByRole('group', { name: 'エージェントからの質問' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/irori-sub-session-report.png' });
  expect(await readFile(path.join(roots[0], 'Knowledge_Base', 'from-your-ai.md'), 'utf8')).toBe(
    '# From your AI\n',
  );
  // The irori agent's draft stays in this conversation's work folder.
  const session = await page.evaluate(async (workspaceId) => {
    const { id } = await window.irori.yourAi();
    return window.irori.agentConversation(id, 'claude', undefined, workspaceId);
  }, workspace.id);
  if (!session.id) throw Error('The irori agent has no conversation');
  const work = path.join(
    home,
    'irori',
    'workspaces',
    workspace.id,
    'work',
    '.irori-sessions',
    session.id,
  );
  const [claude] = await fixtureLog();
  expect(claude.cwd).toBe(await realpath(work));
  expect(claude.work).toBe(claude.cwd);
  expect(claude.prompt).toContain('# irori agent');
  expect(claude.prompt).not.toMatch(/# (Product|Research) agents/);
  expect(await readFile(path.join(work, 'next.md'), 'utf8')).toBe('# Next\n');
  await expect(readFile(path.join(you, 'next.md'))).rejects.toMatchObject({ code: 'ENOENT' });
  // The irori agent's Schema opens on its screen and the vault agent's file opens
  // in Product, even though Research was the last vault on show (ADR 044).
  const replyPaths = island.locator('.message-markdown .path-link');
  await replyPaths.filter({ hasText: 'AGENTS.md' }).click();
  await expect(page.getByRole('region', { name: 'ファイルの内容' })).toContainText('# irori agent');
  await page.getByRole('button', { name: 'irori mode に戻る' }).click();
  // A vault's file is read in irori mode, beside the columns (ADR 068), and edited in its vault.
  await replyPaths.filter({ hasText: 'from-your-ai.md' }).click();
  const reading = page.getByRole('region', { name: 'ファイル', exact: true });
  await expect(reading.locator('.ProseMirror')).toContainText('From your AI');
  await expect(page.getByRole('region', { name: 'Product のファイル' })).toBeVisible();
  await expect(island).toBeVisible();
  await reading.getByRole('button', { name: 'vault で編集' }).click();
  await expect(page.locator('.overview')).toHaveCount(0);
  await expect(page.locator('.brain-names strong')).toHaveText('Product');
  await expect(page.locator('.stage .ProseMirror')).toContainText('From your AI');
  await rail.getByRole('button', { name: 'irori mode', exact: true }).click();
  await page
    .getByRole('radiogroup', { name: 'irori mode の表示' })
    .getByRole('radio', { name: 'マッピング', exact: true })
    .click();
  await expect(map.locator('.map-pill.hand-off')).toHaveCount(0);

  // Your AI's own write in a vault is refused: the work goes with `irori call`.
  await composer.fill('Try a direct write first.');
  await island.getByRole('button', { name: '送信', exact: true }).click();
  // Its hand-off that follows writes without asking.
  await expect
    .poll(async () => (await fixtureLog(roots[0])).filter((entry) => 'written' in entry).length)
    .toBe(2);
  await expect(island.getByRole('group', { name: '許可の要求' })).toHaveCount(0);
  // Its report is read before the next request goes.
  await expect
    .poll(async () => (await fixtureLog()).filter((entry) => entry.reported).length)
    .toBe(2);
  await expect(island.locator('.message.report')).toHaveCount(2);
  const log = await fixtureLog();
  expect(log.some((entry) => entry.direct === 'denied')).toBe(true);
  await expect(readFile(path.join(roots[0], 'direct.md'))).rejects.toThrow();

  // The Your AI screen: its folder read-only, and each vault's agent. irori
  // wrote no sub-agent definitions into the folder (ADR 050).
  for (const dir of ['.claude', '.codex'])
    expect(await stat(path.join(you, dir, 'agents')).catch(() => undefined)).toBeUndefined();
  await map.getByRole('button', { name: 'irori agent の Schema を開く' }).click();
  await expect(
    page
      .getByRole('region', { name: 'Schema の設定' })
      .getByRole('textbox', { name: '指示', exact: true }),
  ).toHaveValue(/^# irori agent\n/);
  await expect(
    vaultAgents.getByRole('listitem').filter({ hasText: 'Research agent' }),
  ).toContainText('vault-research');
  await page.screenshot({ path: 'test-results/irori-your-ai-screen.png' });
  await page.getByRole('button', { name: 'irori mode に戻る' }).click();
  await expect(map).toBeVisible();

  // Your AI on another CLI, with a model from that CLI's list: it hands a vault
  // to its vault agent with `irori call` too, on the command irori puts on its
  // PATH (irori's own runtime run as Node). The
  // vault agent runs in that brain, and its report comes back. The choice is kept.
  const cli = island.getByLabel('エージェント', { exact: true });
  await expect(cli).toHaveValue('claude');
  await cli.selectOption('codex');
  await expect(cli).toHaveValue('codex');
  await run.choose('gpt-other');
  await run.model('gpt-other');
  await composer.fill('Tidy both brains.\nrun: irori call Product "Tidy the Product notes."');
  await island.getByRole('button', { name: '送信', exact: true }).click();
  const otherLog = async () =>
    (await readFile(path.join(you, 'fixture-requests.jsonl'), 'utf8').catch(() => ''))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  await expect
    .poll(async () => (await otherLog()).filter((entry) => entry.type === 'prompt').length)
    .toBe(1);
  await expect(island).toContainText('の応答');
  await expect(island.getByRole('list', { name: 'vault への依頼' })).toContainText(
    'Tidy the Product notes.',
  );
  await expect(island.getByRole('list', { name: 'vault への依頼' })).toContainText('完了');
  const sent = (await otherLog()).find((entry) => entry.type === 'prompt').message as string;
  expect(sent).toContain(`folder ${JSON.stringify(roots[0])}, vault agent "vault-product"`);
  expect(sent).toContain('with `irori call` in your shell');
  expect(sent).not.toContain('AGENTS.md');
  expect(sent.endsWith('run: irori call Product "Tidy the Product notes."')).toBe(true);
  // The command answered at once; the report came in a turn of its own.
  const command = (await otherLog()).find((entry) => entry.type === 'command');
  expect(command.code).toBe(0);
  expect(command.stdout).toMatch(/^Handed to Product\. It works as a sub-session/);
  await expect
    .poll(async () => (await otherLog()).filter((entry) => entry.type === 'prompt').length)
    .toBe(2);
  expect((await otherLog()).filter((entry) => entry.type === 'prompt')[1].message).toMatch(
    /irori: the report of Product, the sub-session you handed "Tidy the Product notes\."\. It finished\./,
  );
  // The conversation on Codex is its own: it shows this one report, the vault agent's words.
  await expect(island.locator('.message.report')).toHaveCount(1);
  await expect(island.locator('.message.report')).toContainText('の応答');
  await expect(island.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  // The hand-off is Product's own run, kept in a Product conversation of its own
  // for this irori agent conversation, titled with the task (ADR 017).
  const productRun = await page.evaluate(async (scopeId) => {
    const rows = await window.irori.agentConversations(scopeId);
    const handed = rows.find((row) => 'origin' in row && row.origin === 'hand-off');
    return handed && 'title' in handed
      ? {
          title: handed.title,
          ...(await window.irori.agentConversation(scopeId, 'codex', handed.id)),
        }
      : undefined;
  }, product.scopeId);
  expect(productRun?.title).toBe('Tidy the Product notes.');
  if (!productRun) throw Error('The hand-off has no conversation');
  // It reads as the task alone; irori's words before it, which the CLI heard, are kept apart.
  expect(productRun.events.find((event) => event.role === 'user')).toMatchObject({
    text: 'Tidy the Product notes.',
    preamble: expect.stringMatching(/^irori: the irori agent handed you this task\./),
  });
  expect(productRun.events.at(-1)).toMatchObject({ type: 'done', outcome: 'completed' });
  expect((await otherLog()).find((entry) => entry.type === 'prompt').model).toBe('gpt-other');
  expect((await page.evaluate(() => window.irori.deviceSettings())).yourAi).toEqual({
    agent: 'codex',
    models: { codex: 'gpt-other' },
  });
  await map.getByRole('button', { name: 'irori agent の Schema を開く' }).click();
  await expect(page.locator('.you-chip')).toHaveText('Codex');
  await page.getByRole('button', { name: 'irori mode に戻る' }).click();

  // The irori agent registers a folder with the `irori` command: it becomes a
  // vault of this workspace, and the rail and the map show it at once.
  const notes = path.join(base, 'Notes');
  await mkdir(notes);
  await composer.fill(`Register my notes.\nrun: irori add ${JSON.stringify(notes)} --name Notes`);
  await island.getByRole('button', { name: '送信', exact: true }).click();
  await expect
    .poll(async () => (await otherLog()).filter((entry) => entry.type === 'command').length)
    .toBe(2);
  const registered = (await otherLog()).filter((entry) => entry.type === 'command')[1];
  expect(registered).toMatchObject({ code: 0 });
  // Registering a vault is the person's to allow, each time an agent asks.
  expect((await asked()).some((text) => text.includes(`irori add ${notes} --name Notes`))).toBe(
    true,
  );
  expect(registered.stdout).toContain('Registered the vault "Notes"');
  expect(registered.stdout).toContain('Added it to this workspace');
  // Whole on the session's first request, one line after it (ADR 039).
  expect((await otherLog()).filter((entry) => entry.type === 'prompt')[2].message).toMatch(
    /the `irori` command (is|given earlier in this session is still) on your PATH/,
  );
  await expect(rail.getByRole('button', { name: /^Notes/ })).toBeVisible();
  await expect(map.getByRole('button', { name: 'Notes を開く' })).toBeVisible();
  const lab = (await page.evaluate(() => window.irori.workspaces())).find(
    (item) => item.name === 'Lab',
  );
  expect(lab?.scopeIds.length).toBe(3);

  // A conversation whose turn has ended still stops as a whole while a sub-session of it
  // works (ADR 114): the sub-session stops with it, and no report brings a turn of its own.
  await composer.fill(`Hand it over.\nrun: irori call Product "$(printf 'Wait here.\\nhold')"`);
  await island.getByRole('button', { name: '送信', exact: true }).click();
  const later = island.getByRole('list', { name: 'vault への依頼' }).last();
  await expect(later).toContainText('Wait here.');
  // The turn that handed it ends: the next words would be sent, not queued.
  await expect(island.getByRole('button', { name: '送信', exact: true })).toBeVisible();
  await expect(later).toContainText('実行中');
  const stops = island.getByRole('button', { name: '停止', exact: true });
  await expect(stops).toHaveCount(2);
  const heardBefore = (await otherLog()).filter((entry) => entry.type === 'prompt').length;
  await island.locator('button.stop').click();
  await expect(stops).toHaveCount(0);
  await expect(later).toContainText('中断');
  await page.waitForTimeout(1500);
  expect((await otherLog()).filter((entry) => entry.type === 'prompt').length).toBe(heardBefore);

  // The workspace chooses another folder for the irori agent (ADR 044): it is set
  // up there by itself, and the default comes back with a click.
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
  expect(
    JSON.parse(await readFile(path.join(files.dataDir, 'irori-agent-folders.json'), 'utf8')),
  ).toEqual({ [lab!.id]: chosen });
  await island.getByRole('button', { name: '既定に戻す', exact: true }).click();
  await expect(composer).toBeVisible();
  expect(errors).toEqual([]);
  console.log(
    'Your-AI UI passed: setup from the Overview, an error shown over the window in irori mode, a hand-off to a vault agent with irori call that works as a sub-session while the turn ends, writes without asking, its question answered from irori mode after a view change, its stop control, its report read in a turn of its own, the conversation stopped as a whole after its turn ended, the map’s hand-off line, vaults held while your AI works, your AI kept out of the vaults, no definitions written and each vault agent named on the Your AI screen, the irori agent’s Schema settings (instructions, a rule, a skill, editable while it runs) and its files, your AI on Codex with a listed model handing a brain to its vault agent with irori call, the standard skills offered again when one is missing, and a folder registered with the irori command joining the workspace, the irori agent island widened by its handle, paths in its reply opened where they are rather than in the vault on show, and a folder chosen for the workspace, a folder already holding files refused beside the button. Protocol fixtures only.',
  );
} finally {
  const [first] = app.windows();
  await first?.evaluate(() => window.irori.cancel()).catch(() => {});
  await app.close();
  await rm(base, { recursive: true, force: true });
}
