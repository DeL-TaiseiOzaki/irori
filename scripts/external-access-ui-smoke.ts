import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  ExternalDesktopConnectionFile,
  ExternalInfo,
  ExternalJob,
} from '../src/domain/external-access';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// Create scoped grants through the real settings, then use the desktop's file
// API against disposable vaults. The jobs run on stand-ins for the CLIs: none reaches a provider.
const workRoot = path.resolve(process.env.IRORI_TEST_WORK_ROOT ?? '.local/test-work');
await mkdir(workRoot, { recursive: true });
const base = await mkdtemp(path.join(workRoot, 'external-access-ui-'));
const artifacts = path.join(base, 'artifacts');
await mkdir(artifacts);
const files = new FileService(path.join(base, 'device'));
await files.init();
const vaults = [];
for (const name of ['Selected vault', 'Private vault']) {
  const root = path.join(base, name);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'AGENTS.md'), '# Disposable UI fixture\n');
  vaults.push(await files.register(root, name, 'personal'));
}
const workspace = await new WorkspaceService(files).save(
  'External tools lab',
  vaults.map((vault) => vault.scopeId),
);
await new SettingsService(files.dataDir).save({ language: 'ja', automaticUpdateChecks: false });
const connectionsDir = path.join(base, 'connections');
const bin = path.join(base, 'bin');
await mkdir(bin);
const harnesses = pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href;
await writeFile(
  path.join(bin, 'agy'),
  `#!/usr/bin/env node\nimport(${JSON.stringify(harnesses)}).then(m=>m.run('agy'));\n`,
  { mode: 0o700 },
);
// One that is there and starts nothing.
await writeFile(
  path.join(bin, 'claude'),
  '#!/bin/sh\ncase "$*" in *--version*) echo "2.1.0 (Claude Code)" ;; *) exit 3 ;; esac\n',
  { mode: 0o700 },
);
const env = {
  ...process.env,
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  IRORI_DATA_DIR: files.dataDir,
  IRORI_CLI_CONFIG_DIR: connectionsDir,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    '.',
  ],
  env,
});
const errors: string[] = [];
const post = (descriptor: ExternalDesktopConnectionFile, operation: string, input: unknown) =>
  fetch(`${descriptor.address}/v1/${operation}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${descriptor.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.locator('.workspace-card').filter({ hasText: workspace.name }).click();
  await page.getByRole('button', { name: /^設定（/ }).click();
  const settings = page.getByRole('dialog', { name: '設定', exact: true });
  const search = settings.getByRole('searchbox', { name: '設定を検索', exact: true });
  await expect(search).toBeFocused();
  await page.keyboard.insertText('テーマ');
  await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(search).toHaveValue('テーマ');
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+,');
  await expect(search).toBeFocused();
  await search.fill('MCP');
  const section = settings.getByRole('button', { name: '外部ツール', exact: true });
  await expect(section).toBeVisible();
  await section.click();
  await search.fill('');
  await settings.getByRole('button', { name: '接続を作成', exact: true }).click();
  const form = settings.getByRole('form', { name: '外部ツールの接続を作成' });
  await expect(form.getByRole('textbox', { name: '接続 ID', exact: true })).toHaveValue('default');
  await form.getByRole('textbox', { name: '接続の名前', exact: true }).fill('Desktop UI fixture');
  await form
    .getByRole('combobox', { name: 'ワークスペース', exact: true })
    .selectOption(workspace.id);
  await expect(
    form.getByRole('checkbox', { name: 'Selected vault', exact: true }),
  ).not.toBeChecked();
  await expect(
    form.getByRole('checkbox', { name: 'Private vault', exact: true }),
  ).not.toBeChecked();
  const allowJobs = form.getByRole('checkbox', { name: 'agent への仕事の依頼を許可', exact: true });
  await expect(allowJobs).not.toBeChecked();
  await expect(
    form.getByRole('combobox', { name: 'ファイルへのアクセス', exact: true }),
  ).toHaveValue('none');
  await expect(form.getByRole('combobox', { name: '仕事を実行する CLI' })).toBeDisabled();
  await expect(form.getByRole('button', { name: '接続を作成', exact: true })).toBeDisabled();
  await form.getByRole('checkbox', { name: 'Selected vault', exact: true }).check();
  await form.getByRole('button', { name: '接続を作成', exact: true }).click();
  await expect(form).toHaveCount(0);
  const connection = settings.locator('[data-connection-id="default"]');
  await expect(connection).toContainText('Desktop UI fixture');
  await expect(connection).toContainText('Selected vault');
  await expect(connection).toContainText('vault 情報の取得のみ');
  await expect(connection).not.toContainText('Private vault');
  const connectionPath = path.join(connectionsDir, 'default.json');
  await expect(connection.locator('.home-path')).toHaveAttribute('title', connectionPath);

  // Read the credential only in this test process, never print it or place it in
  // an assertion message, screenshot, renderer, or retained result document.
  const descriptor = JSON.parse(
    await readFile(connectionPath, 'utf8'),
  ) as ExternalDesktopConnectionFile;
  expect(descriptor.version).toBe(2);
  expect(descriptor.kind).toBe('desktop');
  expect((await page.locator('body').innerText()).includes(descriptor.token)).toBe(false);
  const headers = { Authorization: `Bearer ${descriptor.token}` };
  const infoResponse = await fetch(`${descriptor.address}/v1/info`, { headers });
  expect(infoResponse.status).toBe(200);
  const reply = (await infoResponse.json()) as { version: number; info: ExternalInfo };
  expect(reply.info.vaults).toEqual([{ scopeId: vaults[0].scopeId, name: 'Selected vault' }]);
  expect(reply.info.connection.allowJobs).toBe(false);
  expect(reply.info.connection.fileAccess).toBe('none');
  await page.screenshot({ path: path.join(artifacts, 'external-tools-connected.png') });

  await connection.getByRole('button', { name: '接続を失効', exact: true }).click();
  await expect(connection).toContainText('失効済み');
  await expect(connection.getByRole('button', { name: '接続を失効', exact: true })).toHaveCount(0);
  expect(
    await stat(connectionPath).then(
      () => true,
      () => false,
    ),
  ).toBe(false);
  expect((await fetch(`${descriptor.address}/v1/info`, { headers })).status).toBe(401);

  // File access is a separate explicit grant; enabling it leaves jobs disabled.
  await settings.getByRole('button', { name: '接続を作成', exact: true }).click();
  await form.getByRole('textbox', { name: '接続の名前', exact: true }).fill('Storage UI fixture');
  await form.getByRole('textbox', { name: '接続 ID', exact: true }).fill('storage');
  await form
    .getByRole('combobox', { name: 'ワークスペース', exact: true })
    .selectOption(workspace.id);
  await form.getByRole('checkbox', { name: 'Selected vault', exact: true }).check();
  const fileAccess = form.getByRole('combobox', { name: 'ファイルへのアクセス', exact: true });
  await expect(fileAccess).toHaveValue('none');
  await fileAccess.selectOption('read');
  await fileAccess.selectOption('read-write');
  await expect(allowJobs).not.toBeChecked();
  await expect(form.getByRole('combobox', { name: '仕事を実行する CLI' })).toBeDisabled();
  await page.screenshot({ path: path.join(artifacts, 'external-tools-file-access.png') });
  await form.getByRole('button', { name: '接続を作成', exact: true }).click();
  await expect(form).toHaveCount(0);
  const storage = settings.locator('[data-connection-id="storage"]');
  await expect(storage).toContainText('ファイルの閲覧・Knowledge ノートの編集');
  await expect(storage).not.toContainText('vault 情報の取得のみ');
  const storagePath = path.join(connectionsDir, 'storage.json');
  const storageDescriptor = JSON.parse(
    await readFile(storagePath, 'utf8'),
  ) as ExternalDesktopConnectionFile;

  // Knowledge is written through the running desktop, over the version the tool read.
  const note = { scopeId: vaults[0].scopeId, path: 'Knowledge_Base/inbox.md' };
  const created = await post(storageDescriptor, 'files/write', {
    ...note,
    text: '# Inbox\n\nA personal-agent conclusion.\n',
    expectedHash: null,
  });
  expect(created.status).toBe(200);
  const read = await post(storageDescriptor, 'files/read', note);
  expect(read.status).toBe(200);
  const { document } = (await read.json()) as { document: { text: string; hash: string } };
  expect(document.text).toBe('# Inbox\n\nA personal-agent conclusion.\n');
  const revisedText = '# Inbox\n\nA confirmed personal-agent conclusion.\n';
  const revised = await post(storageDescriptor, 'files/write', {
    ...note,
    text: revisedText,
    expectedHash: document.hash,
  });
  expect(revised.status).toBe(200);
  expect(await readFile(path.join(vaults[0].root, note.path), 'utf8')).toBe(revisedText);

  // Work of an agent is granted with the CLI and the access chosen in the form, no more.
  const grants = [
    { name: 'worker', agent: 'claude', access: 'default', shown: 'Claude Code · 標準' },
    {
      name: 'free',
      agent: 'antigravity',
      access: 'full-access',
      shown: 'Antigravity CLI · フルアクセス',
    },
  ] as const;
  for (const { name, agent, access, shown } of grants) {
    await settings.getByRole('button', { name: '接続を作成', exact: true }).click();
    await form.getByRole('textbox', { name: '接続の名前', exact: true }).fill(`Jobs ${name}`);
    await form.getByRole('textbox', { name: '接続 ID', exact: true }).fill(name);
    await form
      .getByRole('combobox', { name: 'ワークスペース', exact: true })
      .selectOption(workspace.id);
    await form.getByRole('checkbox', { name: 'Selected vault', exact: true }).check();
    await allowJobs.check();
    await form.getByRole('combobox', { name: '仕事を実行する CLI' }).selectOption(agent);
    await form.getByRole('combobox', { name: '仕事のアクセス' }).selectOption(access);
    await form.getByRole('button', { name: '接続を作成', exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(settings.locator(`[data-connection-id="${name}"]`)).toContainText(shown);
    const granted = JSON.parse(
      await readFile(path.join(connectionsDir, `${name}.json`), 'utf8'),
    ) as ExternalDesktopConnectionFile;
    const answer = await fetch(`${granted.address}/v1/info`, {
      headers: { Authorization: `Bearer ${granted.token}` },
    });
    const { info } = (await answer.json()) as { info: ExternalInfo };
    expect({ ...info.connection, id: '' }).toEqual({
      id: '',
      label: `Jobs ${name}`,
      workspaceId: workspace.id,
      agent,
      access,
      allowJobs: true,
      fileAccess: 'none',
    });
  }

  // The jobs of each are listed under it with how they ended, the conversation they are in and
  // what came of them.
  const recent = settings.getByRole('region', { name: '最近の仕事', exact: true });
  await expect(recent.getByRole('article')).toHaveCount(0);
  for (const { name, state, shown } of [
    { name: 'free', state: 'succeeded', shown: '完了' },
    { name: 'worker', state: 'failed', shown: '失敗' },
  ]) {
    const granted = JSON.parse(
      await readFile(path.join(connectionsDir, `${name}.json`), 'utf8'),
    ) as ExternalDesktopConnectionFile;
    const answer = await post(granted, 'jobs', {
      scopeId: vaults[0].scopeId,
      task: `Look for ${name}.`,
      requestKey: name,
    });
    const { id } = ((await answer.json()) as { job: ExternalJob }).job;
    const read = async () => {
      const response = await fetch(`${granted.address}/v1/jobs/${id}`, {
        headers: { Authorization: `Bearer ${granted.token}` },
      });
      return ((await response.json()) as { job: ExternalJob }).job;
    };
    await expect.poll(async () => (await read()).state).toBe(state);
    const job = await read();
    const row = recent.getByRole('article', { name: `Jobs ${name}: ${id}`, exact: true });
    await expect(row.getByText(`Selected vault · ${shown}`, { exact: true })).toBeVisible();
    await expect(row.getByText(`Jobs ${name} ·`)).toBeVisible();
    await expect(row.getByText(`会話: ${job.conversationId!}`, { exact: true })).toBeVisible();
    await row.getByText('依頼を表示', { exact: true }).click();
    await expect(row.getByText(`Look for ${name}.`, { exact: true })).toBeVisible();
    if (job.result) {
      await row.getByText('結果を表示', { exact: true }).click();
      await expect(row.locator('pre')).toHaveText(job.result);
      await expect(row.locator('pre')).toBeVisible();
    } else await expect(row.getByText('結果を表示', { exact: true })).toHaveCount(0);
    // Only the one that came to something has a result, and only the other says why not.
    expect([!!job.result, !!job.error]).toEqual([state === 'succeeded', state === 'failed']);
    if (job.error) await expect(row.getByText(job.error)).toBeVisible();
  }
  await expect(recent.getByRole('article')).toHaveCount(2);
  expect(errors).toEqual([]);
  await writeFile(
    path.join(artifacts, 'result.json'),
    JSON.stringify(
      {
        checks: [
          'MCP search discovers the external tools settings',
          'vault scope, file access and native jobs require explicit choices',
          'UI creates a real metadata-only connection with one selected vault',
          'UI creates a separate file connection without native job permission',
          'the CLI and the access chosen for jobs are the ones granted',
          'recent jobs show their connection, state, conversation and result',
          'Knowledge note create, read and hash-checked update use the running desktop',
          'the credential stays out of the renderer',
          'UI revocation removes the descriptor and rejects the old credential',
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log('External tools UI checks passed; no native model or cloud calls.');
} catch (error) {
  await (
    await app.firstWindow()
  )
    .screenshot({ path: path.join(artifacts, 'external-tools-failure.png') })
    .catch(() => {});
  throw error;
} finally {
  await quit(app);
  // Keep screenshots and the short result available; remove private test state.
  await Promise.all(
    ['device', 'bin', 'connections', 'Selected vault', 'Private vault'].map((name) =>
      rm(path.join(base, name), { recursive: true, force: true }),
    ),
  );
}
