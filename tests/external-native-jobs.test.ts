import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { ExternalAccessService } from '../src/host/external-access';
import { externalAgentHost } from '../src/host/external-agent-jobs';
import type { ExternalConnection, ExternalJob } from '../src/domain/external-access';
import {
  agentAccessModes,
  agentIds,
  type AgentId,
  type Space,
  type StartRun,
} from '../src/domain/types';
import { externalJobTitle } from '../prompts/external-job';

test(
  'a desktop grant runs and controls a dedicated native vault job without an internal agent run',
  { skip: process.platform === 'win32' && 'POSIX provider fixture executable', timeout: 30000 },
  async (t) => {
    const work = path.resolve(process.env.IRORI_TEST_WORK_ROOT ?? 'contents/work/external-native');
    await mkdir(work, { recursive: true });
    const root = await mkdtemp(path.join(work, 'native-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const bin = path.join(root, 'bin');
    const vault = path.join(root, 'vault');
    await mkdir(bin);
    await mkdir(vault);
    await writeFile(path.join(vault, 'note.md'), '# Disposable note\n');
    const harness = pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href;
    await writeFile(
      path.join(bin, 'codex'),
      `#!${process.execPath}\nimport(${JSON.stringify(harness)}).then(m => m.run('codex'));\n`,
      { mode: 0o700 },
    );
    const originalPath = process.env.PATH;
    process.env.PATH = bin + path.delimiter + originalPath;
    t.after(() => {
      process.env.PATH = originalPath;
    });
    const files = new FileService(path.join(root, 'device'));
    await files.init();
    const space = await files.register(vault, 'External native fixture', 'personal');
    const workspace = { id: randomUUID(), name: 'Fixture workspace', scopeIds: [space.scopeId] };
    const context = new AsyncLocalStorage<string>();
    let blocked = false;
    let external: ExternalAccessService;
    const agents = new AgentService(files, (event) => external?.onAgentEvent(event));
    const host = externalAgentHost({
      agents,
      workspaces: async () => [workspace],
      vaults: () => files.list(),
      inWorkspace: (id, request) => context.run(id, request),
      canStart: () => {
        assert.equal(context.getStore(), workspace.id);
        if (blocked) throw Error('Fixture Git operation is in progress.');
      },
    });
    external = new ExternalAccessService(files.dataDir, host, {
      connectionsDir: path.join(root, 'clients'),
    });
    await external.init();
    t.after(async () => {
      await external.close();
      await agents.cancel();
      await agents.flush();
    });
    const connection = await external.createConnection({
      name: 'fixture',
      label: 'Fixture external tool',
      workspaceId: workspace.id,
      scopeIds: [space.scopeId],
      agent: 'codex',
      access: 'default',
      allowJobs: true,
    });
    const descriptor = JSON.parse(await readFile(connection.connectionPath, 'utf8')) as {
      address: string;
      token: string;
    };
    const request = async (route: string, body?: unknown) => {
      const response = await fetch(descriptor.address + route, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          authorization: `Bearer ${descriptor.token}`,
          'content-type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: response.status,
        body: (await response.json()) as { job: ExternalJob; info?: unknown },
      };
    };
    const until = async <T>(read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> => {
      const deadline = Date.now() + 10000;
      for (;;) {
        const value = await read();
        if (ready(value)) return value;
        if (Date.now() > deadline)
          throw Error('External native fixture did not reach the expected state.');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    assert.equal(agents.anyBusy, false);
    const accepted = await request('/v1/jobs', {
      scopeId: space.scopeId,
      task: 'dialog',
      requestKey: 'first-intent',
    });
    assert.equal(accepted.status, 202);
    const firstId = accepted.body.job.id;
    const get = async (id: string) => (await request(`/v1/jobs/${id}`)).body.job;
    const waiting = await until(
      () => get(firstId),
      (job) => job.state === 'awaiting_user',
    );
    assert.equal(waiting.attention, 'permission');
    assert.ok(waiting.conversationId);
    const conversation = await agents.conversation(space.scopeId, 'codex', waiting.conversationId);
    assert.ok(conversation.requests?.[0]?.requestId);
    const permissionId = conversation.requests![0]!.requestId!;
    const rows = await agents.conversationList(space.scopeId);
    assert.ok(
      rows.some(
        (row) => 'title' in row && row.title === externalJobTitle(connection.label, firstId),
      ),
    );

    const second = await request('/v1/jobs', {
      scopeId: space.scopeId,
      task: 'hold',
      requestKey: 'second-intent',
    });
    await until(
      () => get(second.body.job.id),
      (job) => job.state === 'running',
    );
    const providerRequests = async () =>
      (await readFile(path.join(vault, 'fixture-requests.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { type: string });
    await until(
      providerRequests,
      (events) => events.filter((event) => event.type === 'prompt').length === 2,
    );
    const cancelled = await request(`/v1/jobs/${second.body.job.id}/cancel`, {});
    assert.equal(cancelled.status, 202);
    await until(
      () => get(second.body.job.id),
      (job) => job.state === 'cancelled',
    );
    assert.equal(
      (await agents.conversation(space.scopeId, 'codex', waiting.conversationId)).requests?.[0]
        ?.requestId,
      permissionId,
    );

    agents.respond(permissionId, false);
    const question = await until(
      () => agents.conversation(space.scopeId, 'codex', waiting.conversationId),
      (value) => value.requests?.[0]?.type === 'question',
    );
    const asked = question.requests![0]!;
    agents.respond(asked.requestId!, true, { [asked.questions![0]!.id]: 'Choice' });
    const finished = await until(
      () => get(firstId),
      (job) => job.state === 'succeeded',
    );
    assert.match(finished.result ?? '', /日本語/);
    assert.equal(agents.anyBusy, false);

    blocked = true;
    const guarded = await request('/v1/jobs', {
      scopeId: space.scopeId,
      task: 'must not run',
      requestKey: 'guarded-intent',
    });
    const refused = await until(
      () => get(guarded.body.job.id),
      (job) => job.state === 'failed',
    );
    assert.match(refused.error ?? '', /Git operation/);
    assert.equal((await agents.conversationList(space.scopeId)).length, 2);
    const recorded = await providerRequests();
    assert.equal(recorded.filter((event) => event.type === 'prompt').length, 2);
  },
);

/** `externalAgentHost` over agents that only note what they are asked, and one workspace. */
function noted(vaults: Space[]) {
  const workspace = { id: randomUUID(), name: 'Lab', scopeIds: vaults.map((item) => item.scopeId) };
  const created: [scopeId: string, agent: AgentId][] = [];
  const started: StartRun[] = [];
  const host = externalAgentHost({
    agents: {
      createConversation: (scopeId, agent) => {
        created.push([scopeId, agent]);
        return randomUUID();
      },
      startAccepted: async (input) => {
        started.push(input);
        return randomUUID();
      },
      cancelRun: async () => {},
    },
    workspaces: async () => [workspace],
    vaults: () => vaults,
    inWorkspace: (_id, request) => request(),
    canStart: () => {},
  });
  /** A job asked for by a connection granted every vault of the workspace. */
  const ask = (scopeId: string, grant: Pick<ExternalConnection, 'agent' | 'access'>) => {
    const now = new Date().toISOString();
    const connection: ExternalConnection = {
      ...grant,
      id: randomUUID(),
      name: 'tool',
      label: 'Tool',
      workspaceId: workspace.id,
      scopeIds: workspace.scopeIds,
      allowJobs: true,
      createdAt: now,
      connectionPath: 'tool.json',
    };
    const job: ExternalJob = {
      id: randomUUID(),
      scopeId,
      task: 'Write a plan.',
      requestKey: 'one',
      connectionId: connection.id,
      connectionLabel: connection.label,
      createdAt: now,
      updatedAt: now,
      state: 'starting',
    };
    return host.start(job, connection, async () => {});
  };
  return { workspace, host, ask, created, started };
}
const vaultOf = (name: string, extra: object = {}) =>
  ({
    schemaVersion: 1,
    scopeId: randomUUID(),
    name,
    root: `/vaults/${name}`,
    contents: [],
    ...extra,
  }) as Space;

test('a vault on an SSH host is not offered to external tools, and takes no job though it was granted', async () => {
  const here = vaultOf('here');
  const far = vaultOf('far', { host: { id: randomUUID(), name: 'box' } });
  const { workspace, host, ask, created, started } = noted([here, far]);
  assert.deepEqual(await host.catalog(), {
    workspaces: [{ id: workspace.id, name: 'Lab', scopeIds: [here.scopeId] }],
    vaults: [{ scopeId: here.scopeId, name: 'here' }],
  });
  // Granted while it was on this computer.
  const grant = { agent: 'codex', access: 'default' } as const;
  await assert.rejects(ask(far.scopeId, grant), /can no longer address that vault/);
  assert.deepEqual([created, started], [[], []]);
  await ask(here.scopeId, grant);
  assert.deepEqual(
    started.map((input) => input.scopeId),
    [here.scopeId],
  );
});

test('a job of an external tool runs with the CLI and the access its connection was given', async () => {
  const vault = vaultOf('here');
  const { ask, created, started } = noted([vault]);
  const grants = agentIds.flatMap((agent) => agentAccessModes.map((access) => ({ agent, access })));
  for (const grant of grants) await ask(vault.scopeId, grant);
  assert.deepEqual(
    started.map(({ agent, access }) => ({ agent, access })),
    grants,
  );
  // Its conversation is that CLI's too.
  assert.deepEqual(
    created.map(([, agent]) => agent),
    grants.map(({ agent }) => agent),
  );
});
