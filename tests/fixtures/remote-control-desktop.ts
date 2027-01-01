import type { AgentEvent } from '../../src/domain/types';
import type { TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { RemoteControlService, type RemoteControlHost } from '../../src/host/remote-control';
import { readPairingFragment } from '../../src/domain/remote-envelope';
import { pairDevice, RemoteClient } from '../../src/remote-control/protocol';
import type { Conversation, ConversationSummary } from '../../src/domain/conversation';
import type { StartRun } from '../../src/domain/types';
import { LocalRelay, localRelayOrigin } from './local-relay';

// A desktop's remote control (ADR 092, ADR 096) over a fixture host and a relay in this
// process: one local vault with one conversation, and an SSH vault remote control must
// refuse. Used by the desktop's own tests and by the mobile app's session tests.

const work = path.resolve(
  process.env.IRORI_REMOTE_TEST_ROOT ?? 'contents/work/remote-control-tests',
);

/**
 * Waits until `check` holds, for what crosses the relay a moment later. The limit is only
 * for what never comes: it leaves room for a machine busy with other work.
 */
export async function until(check: () => boolean, what = 'the condition') {
  const end = Date.now() + 20_000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((r) => setTimeout(r, 5));
  }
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
  const vault = randomUUID(),
    sshVault = randomUUID(),
    workspace = randomUUID(),
    iroriAgent = randomUUID(),
    conversationId = randomUUID(),
    iroriConversationId = randomUUID();
  const calls = {
    start: [] as StartRun[],
    queue: [] as StartRun[],
    next: [] as string[],
    nextArgs: [] as { scopeId: string; conversationId: string; workspaceId?: string }[],
    respond: [] as unknown[],
    cancel: [] as string[],
    created: [] as string[],
  };
  const state = {
    running: false,
    iroriAgentReady: true,
    /** What a conversation's run waits on, in its snapshot. */
    requests: [] as AgentEvent[],
    /** The SSH host cannot be reached. */
    hostDown: false,
    queued: [] as Conversation['queued'],
    access: 'full-access' as Conversation['access'],
  };
  const host: RemoteControlHost = {
    desktop: () => ({ name: 'Desk fixture', version: '0.0.0', language: 'en' }),
    agents: async () => [
      { id: 'codex', version: '1', available: true, detail: '' },
      { id: 'claude', version: '', available: false, detail: '' },
    ],
    vaults: async () => [
      { scopeId: vault, name: 'Fixture vault', workspaces: ['Lab'] },
      { scopeId: sshVault, name: 'Far vault', workspaces: ['Lab'], host: 'box' },
    ],
    workspaces: async () => [
      {
        id: workspace,
        name: 'Lab',
        scopeIds: [vault, sshVault],
        iroriAgentReady: state.iroriAgentReady,
      },
    ],
    iroriAgent: async () => iroriAgent,
    isIroriAgent: (scopeId) => scopeId === iroriAgent,
    isVault: (scopeId) => scopeId === vault || scopeId === sshVault,
    reach: async (scopeId) => {
      if (scopeId === sshVault && state.hostDown) throw Error('The host is away.');
    },
    conversations: async (scopeId, workspaceId) => {
      if (scopeId === vault) return [summary(conversationId, { running: state.running })];
      if (scopeId === iroriAgent && workspaceId === workspace)
        return [
          summary(iroriConversationId, { title: 'Workspace thread', running: state.running }),
        ];
      return [];
    },
    conversation: async (scopeId, _agent, id, workspaceId) => ({
      id,
      summary: summary(id, {
        title:
          scopeId === iroriAgent && workspaceId === workspace
            ? 'Workspace thread'
            : 'A conversation',
        running: state.running,
      }),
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
      ...(state.requests.length && { requests: state.requests }),
      session: { state: 'saved' },
      access: state.access,
    }),
    createConversation: (_scopeId, agent, workspaceId) => {
      const id = randomUUID();
      calls.created.push(`${agent}:${id}${workspaceId ? `@${workspaceId}` : ''}`);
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
    startNextQueued: async (scopeId, id, workspaceId) => {
      calls.next.push(id);
      calls.nextArgs.push({ scopeId, conversationId: id, ...(workspaceId && { workspaceId }) });
      return null;
    },
    respond: async (...args) => {
      calls.respond.push(args);
    },
    cancel: async (_scopeId, id) => {
      calls.cancel.push(id);
    },
    image: async () => undefined,
    locate: async () => undefined,
    fileState: async () => undefined,
    file: async () => {
      throw Error('No such file.');
    },
    ...overrides,
  };
  const changes = { count: 0 };
  let now = Date.now();
  const relay = new LocalRelay({ now: () => now });
  const client = { socket: relay.socket, now: () => now };
  const options = {
    relay: localRelayOrigin,
    socket: relay.socket,
    retry: [5, 20] as [number, number],
    now: () => now,
    onChange: () => changes.count++,
  };
  const data = path.join(root, 'device');
  const services: RemoteControlService[] = [];
  /** Another desktop process over the same relay, closed with the fixture. */
  const start = async (folder = data) => {
    const opened = new RemoteControlService(folder, host, options);
    services.push(opened);
    await opened.init();
    return opened;
  };
  const service = await start();
  t.after(async () => {
    for (const item of services) await item.close();
    relay.close();
    await rm(root, { recursive: true, force: true });
  });
  return {
    root,
    data,
    service,
    start,
    host,
    options,
    relay,
    /** What a phone passes to `pairDevice` and `RemoteClient` to reach this relay. */
    client,
    calls,
    state,
    changes,
    vault,
    sshVault,
    workspace,
    iroriAgent,
    conversationId,
    iroriConversationId,
    clock: {
      set: (value: number) => {
        now = value;
      },
      get: () => now,
    },
    async enable() {
      await service.configure({ enabled: true });
      await until(() => service.status().state === 'online', 'the relay connection');
      return service.status();
    },
    /** A pairing code as a phone reads it from the QR code. */
    code() {
      return readPairingFragment(new URL(service.pair().url).hash)!;
    },
    async paired(name = 'Phone fixture') {
      const { base, ...credential } = await pairDevice(this.code(), name, client);
      return new RemoteClient(base, credential, client);
    },
  };
}
