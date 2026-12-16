import { _electron as electron, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ExternalDesktopConnectionFile, ExternalInfo } from '../src/domain/external-access';
import { FileService } from '../src/host/files';
import { SettingsService } from '../src/host/settings';
import { WorkspaceService } from '../src/host/workspaces';

// Create and revoke a real desktop grant through the settings. The disposable
// connection can read metadata only; the refused job never reaches a provider.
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
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(String(error)));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  await page.locator('.workspace-card').filter({ hasText: workspace.name }).click();
  await page.getByRole('button', { name: /^設定（/ }).click();
  const settings = page.getByRole('dialog', { name: '設定', exact: true });
  const search = settings.getByRole('searchbox', { name: '設定を検索', exact: true });
  await search.fill('MCP');
  const section = settings.getByRole('button', { name: '外部ツール', exact: true });
  await expect(section).toBeVisible();
  await section.click();
  await expect(settings.getByText('接続はまだありません', { exact: true })).toBeVisible();
  await expect(settings.getByText('外部ツールからの仕事はまだありません。')).toBeVisible();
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
  const refused = await fetch(`${descriptor.address}/v1/jobs`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      scopeId: vaults[0].scopeId,
      task: 'Must not run.',
      requestKey: 'ui-denied-job',
    }),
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
  expect(errors).toEqual([]);
  await writeFile(
    path.join(artifacts, 'result.json'),
    JSON.stringify(
      {
        checks: [
          'MCP search discovers the external tools settings',
          'vault scope and native jobs require explicit choices',
          'UI creates a real metadata-only connection with one selected vault',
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
