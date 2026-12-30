import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ExternalDesktopConnectionFile, ExternalInfo } from '../src/domain/external-access';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';

// Create scoped grants through the real settings, then use the desktop's file
// API against disposable vaults. No job is allowed to reach a provider.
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
  await writeFile(path.join(root, 'Knowledge_Base/plan.md'), '# Plan\n\nA saved decision.\n');
  await writeFile(path.join(root, 'Knowledge_Base/.hidden.md'), '# Hidden fixture\n');
  vaults.push(await files.register(root, name, 'personal'));
}
const workspace = await new WorkspaceService(files).save(
  'External tools lab',
  vaults.map((vault) => vault.scopeId),
);
await new SettingsService(files.dataDir).save({ language: 'ja', automaticUpdateChecks: false });
const connectionsDir = path.join(base, 'connections');
const env = {
  ...process.env,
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
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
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
  await expect(settings.getByText('接続はまだありません', { exact: true })).toBeVisible();
  await expect(settings.getByText('None', { exact: true })).toBeVisible();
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
  if (process.platform !== 'win32') expect((await stat(connectionPath)).mode & 0o777).toBe(0o600);
  const headers = { Authorization: `Bearer ${descriptor.token}` };
  const infoResponse = await fetch(`${descriptor.address}/v1/info`, { headers });
  expect(infoResponse.status).toBe(200);
  const reply = (await infoResponse.json()) as { version: number; info: ExternalInfo };
  expect(reply.info.vaults).toEqual([{ scopeId: vaults[0].scopeId, name: 'Selected vault' }]);
  expect(reply.info.connection.allowJobs).toBe(false);
  expect(reply.info.connection.fileAccess).toBe('none');
  expect(
    (
      await post(descriptor, 'files/read', {
        scopeId: vaults[0].scopeId,
        path: 'Knowledge_Base/plan.md',
      })
    ).status,
  ).toBe(403);
  const refused = await post(descriptor, 'jobs', {
    scopeId: vaults[0].scopeId,
    task: 'Must not run.',
    requestKey: 'ui-denied-job',
  });
  expect(refused.status).toBe(403);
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
  expect((await page.locator('body').innerText()).includes(storageDescriptor.token)).toBe(false);
  const storageHeaders = { Authorization: `Bearer ${storageDescriptor.token}` };
  const catalogResponse = await fetch(`${storageDescriptor.address}/v1/vaults`, {
    headers: storageHeaders,
  });
  expect(catalogResponse.status).toBe(200);
  const catalog = (await catalogResponse.json()) as {
    vaults: { scopeId: string; name: string; layers: string[]; knowledgeRoot?: string }[];
  };
  expect(catalog.vaults).toHaveLength(1);
  expect(catalog.vaults[0].scopeId).toBe(vaults[0].scopeId);
  expect(catalog.vaults[0].layers).toContain('Knowledge_Base');
  expect(catalog.vaults[0].knowledgeRoot).toBe('Knowledge_Base');
  const listed = await post(storageDescriptor, 'files/list', {
    scopeId: vaults[0].scopeId,
    path: 'Knowledge_Base',
  });
  expect(listed.status).toBe(200);
  const listing = (await listed.json()) as { entries: { path: string }[] };
  expect(listing.entries.map((entry) => entry.path)).toContain('Knowledge_Base/plan.md');
  expect(listing.entries.map((entry) => entry.path)).not.toContain('Knowledge_Base/.hidden.md');
  const savedResponse = await post(storageDescriptor, 'files/read', {
    scopeId: vaults[0].scopeId,
    path: 'Knowledge_Base/plan.md',
  });
  expect(savedResponse.status).toBe(200);
  const saved = (await savedResponse.json()) as {
    document: { text: string; hash: string; hasDraft: boolean };
  };
  expect(saved.document.text).toBe('# Plan\n\nA saved decision.\n');
  expect(saved.document.hasDraft).toBe(false);
  const found = await post(storageDescriptor, 'files/search', {
    scopeId: vaults[0].scopeId,
    query: 'saved decision',
  });
  expect(found.status).toBe(200);
  const searchResult = (await found.json()) as {
    search: { layer: string; hits: { path: string }[] };
  };
  expect(searchResult.search.layer).toBe('Knowledge_Base');
  expect(searchResult.search.hits.map((hit) => hit.path)).toContain('Knowledge_Base/plan.md');
  expect(
    (
      await post(storageDescriptor, 'files/read', {
        scopeId: vaults[1].scopeId,
        path: 'Knowledge_Base/plan.md',
      })
    ).status,
  ).toBe(403);

  const created = await post(storageDescriptor, 'files/write', {
    scopeId: vaults[0].scopeId,
    path: 'Knowledge_Base/inbox.md',
    text: '# Inbox\n\nA personal-agent conclusion.\n',
    expectedHash: null,
  });
  expect(created.status).toBe(200);
  const createdReply = (await created.json()) as { document: { hash: string } };
  const revisedText = '# Inbox\n\nA confirmed personal-agent conclusion.\n';
  const revised = await post(storageDescriptor, 'files/write', {
    scopeId: vaults[0].scopeId,
    path: 'Knowledge_Base/inbox.md',
    text: revisedText,
    expectedHash: createdReply.document.hash,
  });
  expect(revised.status).toBe(200);
  expect(await readFile(path.join(vaults[0].root, 'Knowledge_Base/inbox.md'), 'utf8')).toBe(
    revisedText,
  );
  const stale = await post(storageDescriptor, 'files/write', {
    scopeId: vaults[0].scopeId,
    path: 'Knowledge_Base/inbox.md',
    text: '# Stale replacement\n',
    expectedHash: createdReply.document.hash,
  });
  expect(stale.status).toBe(409);
  const duplicateCreate = await post(storageDescriptor, 'files/write', {
    scopeId: vaults[0].scopeId,
    path: 'Knowledge_Base/inbox.md',
    text: '# Duplicate create\n',
    expectedHash: null,
  });
  expect(duplicateCreate.status).toBe(409);
  expect(await readFile(path.join(vaults[0].root, 'Knowledge_Base/inbox.md'), 'utf8')).toBe(
    revisedText,
  );

  // Seed the normal editor draft through its HostAPI, without sending it to the
  // file connection. An external edit must preserve it and expose only its presence.
  const draftText = '# Unsaved editor words that stay private\n';
  await page.evaluate(
    async ({ scopeId, text }) => {
      const document = await window.irori.read(scopeId, 'Knowledge_Base/plan.md');
      await window.irori.draft({ ...document, text });
    },
    { scopeId: vaults[0].scopeId, text: draftText },
  );
  const withDraft = await post(storageDescriptor, 'files/read', {
    scopeId: vaults[0].scopeId,
    path: 'Knowledge_Base/plan.md',
  });
  expect(withDraft.status).toBe(200);
  const withDraftReply = (await withDraft.json()) as {
    document: { text: string; hasDraft: boolean };
  };
  expect(withDraftReply.document.text).toBe(saved.document.text);
  expect(withDraftReply.document.hasDraft).toBe(true);
  expect(JSON.stringify(withDraftReply)).not.toContain(draftText.trim());
  const draftConflict = await post(storageDescriptor, 'files/write', {
    scopeId: vaults[0].scopeId,
    path: 'Knowledge_Base/plan.md',
    text: '# External replacement\n',
    expectedHash: saved.document.hash,
  });
  expect(draftConflict.status).toBe(409);
  const kept = await page.evaluate(
    (scopeId) => window.irori.read(scopeId, 'Knowledge_Base/plan.md'),
    vaults[0].scopeId,
  );
  expect(kept.text).toBe(saved.document.text);
  expect(kept.draft?.text).toBe(draftText);
  expect(
    (
      await post(storageDescriptor, 'jobs', {
        scopeId: vaults[0].scopeId,
        task: 'File access must not permit native execution.',
        requestKey: 'storage-denied-job',
      })
    ).status,
  ).toBe(403);
  await page.screenshot({ path: path.join(artifacts, 'external-tools-storage-connected.png') });
  await storage.getByRole('button', { name: '接続を失効', exact: true }).click();
  await expect(storage).toContainText('失効済み');
  expect(
    (
      await post(storageDescriptor, 'files/read', {
        scopeId: vaults[0].scopeId,
        path: 'Knowledge_Base/inbox.md',
      })
    ).status,
  ).toBe(401);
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
          'catalog, visible file listing, saved-text read and Knowledge search stay scoped',
          'Knowledge note create and hash-checked update use the running desktop',
          'stale updates and duplicate creation leave the saved note unchanged',
          'external access never returns or overwrites an unsaved editor draft',
          'credentials stay out of the renderer and descriptor is private',
          'native job request is refused without launching a provider',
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
  await app.close();
  // Keep screenshots and the short result available; remove private test state.
  await Promise.all(
    ['device', 'connections', 'Selected vault', 'Private vault'].map((name) =>
      rm(path.join(base, name), { recursive: true, force: true }),
    ),
  );
}
