import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { ExternalAccessService } from '../src/host/external-access';
import type { ExternalDesktopConnectionFile } from '../src/domain/external-access';

test(
  'a pre-accept HTTP request cannot cross re-init and revive a revoked grant',
  { timeout: 10000 },
  async () => {
    const work = path.resolve(
      process.env.IRORI_EXTERNAL_TEST_ROOT ?? 'contents/work/external-access-tests',
    );
    await mkdir(work, { recursive: true });
    const root = await mkdtemp(path.join(work, 'reinit-'));
    const workspaceId = randomUUID();
    const scopeId = randomUUID();
    let releaseCatalog!: () => void;
    let enteredCatalog!: () => void;
    const catalogGate = new Promise<void>((resolve) => {
      releaseCatalog = resolve;
    });
    const catalogEntered = new Promise<void>((resolve) => {
      enteredCatalog = resolve;
    });
    let pauseNextCatalog = false;
    let starts = 0;
    const service = new ExternalAccessService(
      path.join(root, 'device'),
      {
        catalog: async () => {
          if (pauseNextCatalog) {
            pauseNextCatalog = false;
            enteredCatalog();
            await catalogGate;
          }
          return {
            workspaces: [{ id: workspaceId, name: 'Re-init fixture', scopeIds: [scopeId] }],
            vaults: [{ scopeId, name: 'Disposable vault' }],
          };
        },
        start: async (_job, _connection, bind) => {
          starts++;
          const conversationId = randomUUID();
          await bind(conversationId);
          return { conversationId, runId: randomUUID() };
        },
        cancel: async () => {},
      },
      { connectionsDir: path.join(root, 'clients') },
    );
    try {
      await service.init();
      const input = {
        name: 'original',
        label: 'Original fixture',
        workspaceId,
        scopeIds: [scopeId],
        agent: 'codex' as const,
        access: 'default' as const,
        allowJobs: true,
      };
      const connection = await service.createConnection(input);
      const descriptor = JSON.parse(
        await readFile(connection.connectionPath, 'utf8'),
      ) as ExternalDesktopConnectionFile;
      pauseNextCatalog = true;
      // close() destroys this socket while its authenticated handler awaits the catalog.
      const sent = fetch(`${descriptor.address}/v1/jobs`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${descriptor.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          scopeId,
          task: 'Must not survive re-init.',
          requestKey: 'old-intent',
        }),
      }).catch(() => undefined);
      await catalogEntered;
      await service.close();
      await service.init();
      await service.revokeConnection(connection.id);
      assert.ok(service.connections().find((item) => item.id === connection.id)?.revokedAt);

      releaseCatalog();
      // Flush the old handler's promise continuations, then put a public mutation
      // behind its admission transaction. This drains admission without a timed sleep.
      await new Promise<void>((resolve) => setImmediate(resolve));
      await service.createConnection({ ...input, name: 'barrier', allowJobs: false });
      await sent;
      assert.deepEqual(service.jobs(), [], 'The old generation must not accept a job.');
      assert.equal(starts, 0, 'A revoked connection must not start native work.');
    } finally {
      releaseCatalog();
      try {
        await service.close();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  },
);
