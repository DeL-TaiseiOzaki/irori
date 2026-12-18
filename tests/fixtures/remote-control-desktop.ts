import type { TestContext } from 'node:test';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RemoteControlService, type RemoteControlHost } from '../../src/host/remote-control';
import { readPairingFragment } from '../../src/domain/remote-envelope';
import { pairDevice, RemoteClient } from '../../src/remote-control/protocol';
import type { Conversation, ConversationSummary } from '../../src/domain/conversation';
import type { StartRun } from '../../src/domain/types';

// A desktop's remote control listener (ADR 092) over a fixture host: one local vault
// with one conversation, and an SSH vault the listener must refuse. Used by the
// desktop's own tests and by the mobile app's session tests.

const work = path.resolve(
  process.env.IRORI_REMOTE_TEST_ROOT ?? 'contents/work/remote-control-tests',
);

export async function freePort() {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

export const summary = (
  id: string,
  extra: Partial<ConversationSummary> = {},
): ConversationSummary => ({
  id,
  agent: 'codex',
  model: 'gpt-fixture',
  effort: 'high',
  title: 'A conversation',
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
  linkedNote: null,
  pinned: false,
  archived: false,
  running: false,
  queued: 0,
  ...extra,
});

export async function fixture(t: TestContext, overrides: Partial<RemoteControlHost> = {}) {
  await mkdir(work, { recursive: true });
  const root = await mkdtemp(path.join(work, 'case-'));
  const assets = path.join(root, 'assets');
  await mkdir(assets);
  await writeFile(path.join(assets, 'index.html'), '<!doctype html><title>fixture</title>');
  await writeFile(path.join(assets, 'app.js'), 'console.log(1)');
  const vault = randomUUID(),
    sshVault = randomUUID(),
    conversationId = randomUUID();
  const calls = {
    start: [] as StartRun[],
    queue: [] as StartRun[],
    next: [] as string[],
    respond: [] as unknown[],
    cancel: [] as string[],
    created: [] as string[],
  };
  const state = {
    running: false,
    queued: [] as Conversation['queued'],
    access: 'full-access' as Conversation['access'],
  };
  const host: RemoteControlHost = {
    desktop: () => ({ name: 'Desk fixture', version: '0.0.0', language: 'en' }),
    agents: async () => [
      { id: 'codex', version: '1', available: true, detail: '' },
      { id: 'claude', version: '', available: false, detail: '' },
    ],
    vaults: async () => [{ scopeId: vault, name: 'Fixture vault', workspaces: ['Lab'] }],
    isLocalVault: (scopeId) => scopeId === vault,
    conversations: async (scopeId) =>
      scopeId === vault ? [summary(conversationId, { running: state.running })] : [],
    conversation: async (_scopeId, _agent, id) => ({
      id,
      summary: summary(id, { running: state.running }),
      events: Array.from({ length: 320 }, (_, n) => ({
        id: `e${n}`,
        runId: 'r',
        type: 'tool' as const,
        text: `tool ${n}`,
        details: 'x'.repeat(5000),
      })),
      queued: state.queued,
      pending: 0,
      earlier: 7,
      damaged: 0,
      ...(state.running && { activeRunId: randomUUID() }),
      session: { state: 'saved' },
      access: state.access,
    }),
    createConversation: (_scopeId, agent) => {
      const id = randomUUID();
      calls.created.push(`${agent}:${id}`);
      return id;
    },
    modelFor: async () => ({ model: 'fixed-model' }),
    start: async (input) => {
      calls.start.push(input);
      return randomUUID();
    },
    queue: async (input) => {
      calls.queue.push(input);
      return [];
    },
    startNextQueued: async (_scopeId, id) => {
      calls.next.push(id);
      return null;
    },
    respond: async (...args) => {
      calls.respond.push(args);
    },
    cancel: async (_scopeId, id) => {
      calls.cancel.push(id);
    },
    ...overrides,
  };
  const changes = { count: 0 };
  let now = Date.parse('2026-12-17T10:00:00.000Z');
  const options = {
    assets,
    addresses: () => [
      { address: '127.0.0.1', family: 4 as const, interface: 'lo', kind: 'loopback' as const },
    ],
    now: () => now,
    onChange: () => changes.count++,
  };
  const data = path.join(root, 'device');
  const service = new RemoteControlService(data, host, options);
  await service.init();
  t.after(async () => {
    await service.close();
    await rm(root, { recursive: true, force: true });
  });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  return {
    root,
    data,
    service,
    host,
    options,
    calls,
    state,
    changes,
    vault,
    sshVault,
    conversationId,
    port,
    base,
    clock: {
      set: (value: number) => {
        now = value;
      },
      get: () => now,
    },
    async enable() {
      return service.configure({ enabled: true, address: '127.0.0.1', port });
    },
    async paired(name = 'Phone fixture') {
      const { url } = service.pair();
      const pairing = readPairingFragment(new URL(url).hash)!;
      const credential = await pairDevice(base, pairing, name);
      return new RemoteClient(base, credential, { now: () => now });
    },
  };
}
