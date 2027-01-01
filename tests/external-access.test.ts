import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ExternalAccessService,
  externalConnectionsDirectory,
  type ExternalAccessHost,
} from '../src/host/external-access';
import type {
  ExternalConnectionInput,
  ExternalDesktopConnectionFile,
  ExternalJob,
} from '../src/domain/external-access';

const work = path.resolve(
  process.env.IRORI_EXTERNAL_TEST_ROOT ?? 'contents/work/external-access-tests',
);

async function fixture(t: TestContext, overrides: Partial<ExternalAccessHost> = {}) {
  await mkdir(work, { recursive: true });
  const root = await mkdtemp(path.join(work, 'case-'));
  const workspaceId = randomUUID();
  const first = randomUUID(),
    second = randomUUID(),
    outside = randomUUID();
  const starts: ExternalJob[] = [];
  const cancelled: string[] = [];
  const host: ExternalAccessHost = {
    catalog: async () => ({
      workspaces: [{ id: workspaceId, name: 'Selected workspace', scopeIds: [first, second] }],
      vaults: [
        { scopeId: first, name: 'First' },
        { scopeId: second, name: 'Second' },
        { scopeId: outside, name: 'Other workspace' },
      ],
    }),
    start: async (job, _connection, bind) => {
      starts.push(job);
      const conversationId = randomUUID();
      await bind(conversationId);
      return { conversationId, runId: randomUUID() };
    },
    cancel: async (runId) => {
      cancelled.push(runId);
    },
    ...overrides,
  };
  const data = path.join(root, 'device');
  const connections = path.join(root, 'connections');
  const service = new ExternalAccessService(data, host, { connectionsDir: connections });
  await service.init();
  t.after(async () => {
    await service.close();
    await rm(root, { recursive: true, force: true });
  });
  const input: ExternalConnectionInput = {
    name: 'default',
    label: 'External fixture',
    workspaceId,
    scopeIds: [first],
    agent: 'codex',
    access: 'default',
    allowJobs: true,
  };
  const create = async (changes: Partial<ExternalConnectionInput> = {}) => {
    const connection = await service.createConnection({ ...input, ...changes });
    const descriptor = JSON.parse(
      await readFile(connection.connectionPath, 'utf8'),
    ) as ExternalDesktopConnectionFile;
    return { connection, descriptor };
  };
  return {
    service,
    root,
    data,
    connections,
    workspaceId,
    first,
    second,
    outside,
    input,
    starts,
    cancelled,
    create,
  };
}

function request(
  descriptor: ExternalDesktopConnectionFile,
  endpoint: string,
  {
    method = 'GET',
    body,
    headers = {},
  }: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  return new Promise<{ status: number; body: any; text: string }>((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const call = http.request(
      descriptor.address + endpoint,
      {
        method,
        headers: {
          authorization: `Bearer ${descriptor.token}`,
          ...(text === undefined
            ? {}
            : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }),
          ...headers,
        },
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          text += chunk;
        });
        response.on('end', () => {
          try {
            resolve({ status: response.statusCode!, body: JSON.parse(text), text });
          } catch (error) {
            reject(error);
          }
        });
        response.on('error', reject);
      },
    );
    call.on('error', reject);
    call.end(text);
  });
}

async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 3000;
  while (true) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw Error('External-access fixture timed out.');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
}

test('an explicitly created connection exposes only granted local metadata and private credentials', async (t) => {
  const f = await fixture(t);
  const { connection, descriptor } = await f.create();
  assert.equal(descriptor.version, 2);
  assert.equal(descriptor.kind, 'desktop');
  assert.equal(descriptor.active, true);
  assert.match(descriptor.address, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal('token' in connection, false);
  assert.equal('token' in f.service.connections()[0], false);
  if (process.platform !== 'win32') {
    assert.equal((await stat(f.connections)).mode & 0o777, 0o700);
    assert.equal((await stat(connection.connectionPath)).mode & 0o777, 0o600);
    assert.equal(
      (await stat(path.join(f.data, 'external-access/connections.json'))).mode & 0o777,
      0o600,
    );
  }
  const info = await request(descriptor, '/v1/info');
  assert.equal(info.status, 200);
  assert.deepEqual(info.body.info.vaults, [{ scopeId: f.first, name: 'First' }]);
  assert.deepEqual(info.body.info.workspace, { id: f.workspaceId, name: 'Selected workspace' });
  assert.equal(info.text.includes(descriptor.token), false);
  assert.equal(
    (
      await request(descriptor, '/v1/info', {
        headers: { authorization: `Bearer ${'0'.repeat(64)}` },
      })
    ).status,
    401,
  );
  assert.equal(
    (await request(descriptor, '/v1/info', { headers: { origin: 'https://example.invalid' } }))
      .status,
    403,
  );
  assert.equal(
    (await request(descriptor, '/v1/info', { headers: { host: 'example.invalid' } })).status,
    403,
  );
  assert.equal((await request(descriptor, '/v1/info', { method: 'POST' })).status, 405);
  assert.equal((await request(descriptor, '/v1/execute')).status, 404);
  await assert.rejects(
    f.service.createConnection({ ...f.input, name: 'elsewhere', scopeIds: [f.outside] }),
    /このパソコンの vault を選んでください/,
  );
});

test('a connection file is where irori-cli looks for it', async (t) => {
  // As irori-cli's README gives it, *Connections*.
  const home = path.join(os.homedir(), '.local', 'state', 'irori-cli');
  const local = path.join(os.homedir(), 'AppData', 'Local', 'irori-cli');
  const named = {
    IRORI_CLI_CONFIG_DIR: '/named',
    XDG_STATE_HOME: '/state',
    LOCALAPPDATA: '/local',
  };
  const cases: [platform: NodeJS.Platform, env: NodeJS.ProcessEnv, directory: string][] = [
    ['linux', {}, home],
    ['linux', { XDG_STATE_HOME: '', LOCALAPPDATA: '/local' }, home],
    ['linux', { XDG_STATE_HOME: '/state', LOCALAPPDATA: '/local' }, '/state/irori-cli'],
    ['linux', named, '/named'],
    ['darwin', {}, home],
    ['win32', {}, local],
    ['win32', { XDG_STATE_HOME: '/state', LOCALAPPDATA: '/local' }, '/local/irori-cli'],
    ['win32', named, '/named'],
  ];
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const restore = () => Object.defineProperty(process, 'platform', platform);
  t.after(restore);
  for (const [value, env, directory] of cases) {
    Object.defineProperty(process, 'platform', { ...platform, value });
    const found = externalConnectionsDirectory(env);
    restore();
    assert.equal(found, path.resolve(directory), `${value} ${JSON.stringify(env)}`);
  }

  // The service told no other place writes there.
  const f = await fixture(t);
  const previous = process.env.IRORI_CLI_CONFIG_DIR;
  process.env.IRORI_CLI_CONFIG_DIR = path.join(f.root, 'cli');
  t.after(() => {
    if (previous === undefined) delete process.env.IRORI_CLI_CONFIG_DIR;
    else process.env.IRORI_CLI_CONFIG_DIR = previous;
  });
  const catalog = async () => ({
    workspaces: [{ id: f.workspaceId, name: 'Selected workspace', scopeIds: [f.first] }],
    vaults: [{ scopeId: f.first, name: 'First' }],
  });
  const never = async () => assert.fail('no job');
  const service = new ExternalAccessService(path.join(f.root, 'other device'), {
    catalog,
    start: never,
    cancel: never,
  });
  await service.init();
  t.after(() => service.close());
  const { connectionPath } = await service.createConnection({ ...f.input, name: 'notes' });
  assert.equal(connectionPath, path.join(f.root, 'cli', 'notes.json'));
  assert.equal(JSON.parse(await readFile(connectionPath, 'utf8')).kind, 'desktop');
});

test('creation preserves legacy/foreign descriptor files and validates strict job inputs', async (t) => {
  const f = await fixture(t);
  const legacy = path.join(f.connections, 'default.json');
  await writeFile(legacy, '{"version":1,"legacy":true}', { mode: 0o600 });
  await assert.rejects(f.create(), /接続ファイルがすでにあります/);
  assert.equal(await readFile(legacy, 'utf8'), '{"version":1,"legacy":true}');
  assert.deepEqual(f.service.connections(), []);
  const { descriptor } = await f.create({ name: 'desktop' });
  const post = (body: unknown) => request(descriptor, '/v1/jobs', { method: 'POST', body });
  assert.equal(
    (await post({ scopeId: f.outside, task: 'Task', requestKey: 'outside' })).status,
    403,
  );
  assert.equal(
    (await post({ scopeId: f.first, task: 'Task', requestKey: 'extra', access: 'full-access' }))
      .status,
    400,
  );
  assert.equal(
    (await post({ scopeId: f.first, task: 'x'.repeat(30001), requestKey: 'long' })).status,
    400,
  );
  assert.equal(
    (await post({ scopeId: f.first, task: 'x'.repeat(200000), requestKey: 'oversize' })).status,
    413,
  );
  assert.equal((await post({ scopeId: f.first, task: '', requestKey: 'empty' })).status, 400);
  const readOnly = await f.create({ name: 'read-only', allowJobs: false });
  assert.equal(
    (
      await request(readOnly.descriptor, '/v1/jobs', {
        method: 'POST',
        body: { scopeId: f.first, task: 'Task', requestKey: 'read-only' },
      })
    ).status,
    403,
  );
  assert.deepEqual(f.starts, []);
});

test('a job submitted twice runs once, and is followed while it starts, waits for the person, runs and ends', async (t) => {
  const gate = deferred();
  const starting = deferred();
  const conversationId = randomUUID(),
    runId = randomUUID();
  let starts = 0;
  const f = await fixture(t, {
    start: async (_job, _connection, bind) => {
      starts++;
      await bind(conversationId);
      starting.resolve();
      await gate.promise;
      return { conversationId, runId };
    },
  });
  t.after(gate.resolve);
  const { descriptor } = await f.create();
  const body = { scopeId: f.first, task: 'Write a plan.', requestKey: 'one-intent' };
  const [first, duplicate] = await Promise.all([
    request(descriptor, '/v1/jobs', { method: 'POST', body }),
    request(descriptor, '/v1/jobs', { method: 'POST', body }),
  ]);
  assert.equal(first.status, 202);
  assert.equal(first.body.job.id, duplicate.body.job.id);
  await starting.promise;
  assert.equal(starts, 1);
  const polled = await request(descriptor, `/v1/jobs/${first.body.job.id}`);
  assert.equal(polled.status, 200);
  assert.equal(polled.body.job.state, 'starting');
  assert.equal(polled.body.job.conversationId, conversationId);
  assert.equal(
    (
      await request(descriptor, '/v1/jobs', {
        method: 'POST',
        body: { ...body, task: 'A different plan.' },
      })
    ).status,
    409,
  );

  const event = (extra: object) =>
    f.service.onAgentEvent({
      scopeId: f.first,
      conversationId,
      runId,
      type: 'status',
      text: '',
      ...extra,
    });
  event({ type: 'text', role: 'user', text: 'Private user prompt' });
  const permissionId = randomUUID();
  event({ type: 'permission', text: 'Needs a decision', requestId: permissionId });
  assert.equal(
    (await request(descriptor, `/v1/jobs/${first.body.job.id}`)).body.job.state,
    'awaiting_user',
  );
  event({ resolved: permissionId });
  assert.equal(
    (await request(descriptor, `/v1/jobs/${first.body.job.id}`)).body.job.state,
    'running',
  );
  event({ type: 'text', id: 'stream', text: '日本語 ' });
  event({ type: 'text', id: 'stream', text: 'completed.' });
  event({ type: 'done', text: '', outcome: 'completed' });
  gate.resolve();
  const done = await until(
    () => request(descriptor, `/v1/jobs/${first.body.job.id}`),
    (reply) => reply.body.job.state === 'succeeded',
  );
  assert.equal(done.body.job.result, '日本語 completed.');
  assert.equal(done.body.job.attention, undefined);
  assert.equal(done.body.job.runId, runId);
});

test('job ownership, cancellation before the run id, and revocation remain independent of native closure', async (t) => {
  const startGate = deferred(),
    cancelGate = deferred(),
    bound = deferred();
  const conversationId = randomUUID(),
    runId = randomUUID();
  const cancelled: string[] = [];
  const f = await fixture(t, {
    start: async (_job, _connection, bind) => {
      await bind(conversationId);
      bound.resolve();
      await startGate.promise;
      return { conversationId, runId };
    },
    cancel: async (id) => {
      cancelled.push(id);
      await cancelGate.promise;
    },
  });
  t.after(() => {
    startGate.resolve();
    cancelGate.resolve();
  });
  const owner = await f.create();
  const foreign = await f.create({ name: 'other' });
  const accepted = await request(owner.descriptor, '/v1/jobs', {
    method: 'POST',
    body: { scopeId: f.first, task: 'Pending.', requestKey: 'pending' },
  });
  await bound.promise;
  const id = accepted.body.job.id;
  assert.equal((await request(foreign.descriptor, `/v1/jobs/${id}`)).status, 404);
  assert.equal(
    (await request(foreign.descriptor, `/v1/jobs/${id}/cancel`, { method: 'POST' })).status,
    404,
  );
  const cancel = await request(owner.descriptor, `/v1/jobs/${id}/cancel`, { method: 'POST' });
  assert.equal(cancel.status, 202);
  assert.equal(cancel.body.job.state, 'cancel_requested');
  f.service.onAgentEvent({
    scopeId: f.first,
    conversationId,
    runId,
    type: 'status',
    text: 'Starting.',
  });
  await until(
    () => cancelled,
    (ids) => ids.includes(runId),
  );
  assert.equal(
    (await request(owner.descriptor, `/v1/jobs/${id}`)).body.job.state,
    'cancel_requested',
  );
  await f.service.revokeConnection(owner.connection.id);
  assert.equal((await request(owner.descriptor, '/v1/info')).status, 401);
  await assert.rejects(readFile(owner.connection.connectionPath), { code: 'ENOENT' });
  startGate.resolve();
  cancelGate.resolve();
  f.service.onAgentEvent({
    scopeId: f.first,
    conversationId,
    runId,
    type: 'done',
    text: '',
    outcome: 'cancelled',
  });
  await until(
    () => f.service.jobs()[0].state,
    (state) => state === 'cancelled',
  );
});

test('revoking a connection stops the jobs it has under way, and no other connection’s', async (t) => {
  const f = await fixture(t);
  const revoked = await f.create();
  const kept = await f.create({ name: 'kept' });
  const running = async ({ connection, descriptor }: typeof kept, requestKey: string) => {
    const { body } = await request(descriptor, '/v1/jobs', {
      method: 'POST',
      body: { scopeId: f.first, task: 'Work on.', requestKey },
    });
    const job = () => f.service.jobs().find((item) => item.id === body.job.id)!;
    assert.equal(body.job.connectionId, connection.id);
    return (await until(job, ({ state }) => state === 'running')).runId!;
  };
  const stopped = [await running(revoked, 'one'), await running(revoked, 'two')];
  const goesOn = await running(kept, 'one');
  await f.service.revokeConnection(revoked.connection.id);
  assert.deepEqual([...f.cancelled].sort(), stopped.sort());
  assert.deepEqual(
    f.service
      .jobs()
      .filter((job) => job.state === 'running')
      .map((job) => job.runId),
    [goesOn],
  );
});

test("a connection file another program put in place of irori's is neither written nor deleted", async (t) => {
  const others = {
    'the command line’s own': '{"version":1,"legacy":true}',
    'another irori’s': JSON.stringify({ version: 2, kind: 'desktop', id: randomUUID() }),
  };
  for (const [says, text] of Object.entries(others)) {
    const f = await fixture(t);
    const { connection } = await f.create();
    const replace = () => writeFile(connection.connectionPath, text, { mode: 0o600 });
    const stands = async (when: string) =>
      assert.equal(await readFile(connection.connectionPath, 'utf8'), text, `${says}, ${when}`);
    await replace();
    await f.service.close();
    await stands('closed');
    // It does not open over it, and says whose name is taken.
    await assert.rejects(f.service.init(), /"default" belongs to another local connection file/);
    await stands('opened again');
    await rm(connection.connectionPath);
    await f.service.init();
    await replace();
    await f.service.revokeConnection(connection.id);
    await stands('revoked');
    // A revoked connection's leftover file is tidied up as the service opens: not this one.
    await f.service.close();
    await f.service.init();
    await stands('opened once revoked');
  }
});

test('completed results, request ownership and interrupted work survive closing and reopening the same service', async (t) => {
  const f = await fixture(t);
  const owner = await f.create();
  const completed = await request(owner.descriptor, '/v1/jobs', {
    method: 'POST',
    body: { scopeId: f.first, task: 'Complete.', requestKey: 'completed' },
  });
  const started = await until(
    () => f.service.jobs().find((job) => job.id === completed.body.job.id)!,
    (job) => !!job.runId,
  );
  f.service.onAgentEvent({
    conversationId: started.conversationId,
    runId: started.runId!,
    type: 'text',
    text: 'Saved result.',
  });
  f.service.onAgentEvent({
    conversationId: started.conversationId,
    runId: started.runId!,
    type: 'done',
    text: '',
    outcome: 'completed',
  });
  const pending = await request(owner.descriptor, '/v1/jobs', {
    method: 'POST',
    body: { scopeId: f.first, task: 'Pending.', requestKey: 'pending' },
  });
  await until(
    () => f.service.jobs().find((job) => job.id === pending.body.job.id)!,
    (job) => !!job.runId,
  );
  const startCount = f.starts.length;
  await f.service.close();
  assert.equal(JSON.parse(await readFile(owner.connection.connectionPath, 'utf8')).active, false);
  // Simulate an unclean stop after a previously persisted running snapshot.
  const filename = path.join(f.data, 'external-access/jobs', `${pending.body.job.id}.json`);
  const interrupted = JSON.parse(await readFile(filename, 'utf8'));
  interrupted.state = 'running';
  await writeFile(filename, JSON.stringify(interrupted));
  await f.service.init();
  const descriptor = JSON.parse(
    await readFile(owner.connection.connectionPath, 'utf8'),
  ) as ExternalDesktopConnectionFile;
  assert.equal(descriptor.active, true);
  assert.equal(descriptor.token === owner.descriptor.token, true);
  const old = await request(descriptor, `/v1/jobs/${completed.body.job.id}`);
  assert.equal(old.body.job.state, 'succeeded');
  assert.equal(old.body.job.result, 'Saved result.');
  assert.equal(
    (await request(descriptor, `/v1/jobs/${pending.body.job.id}`)).body.job.state,
    'interrupted',
  );
  const repeated = await request(descriptor, '/v1/jobs', {
    method: 'POST',
    body: { scopeId: f.first, task: 'Complete.', requestKey: 'completed' },
  });
  assert.equal(repeated.body.job.id, completed.body.job.id);
  assert.equal(f.starts.length, startCount);
});

test('a retry of an accepted job returns that job, though no job more is taken or the workspace is gone', async (t) => {
  let available = true;
  let workspaceId = '';
  let scopeId = '';
  const f = await fixture(t, {
    catalog: async () => ({
      workspaces: available
        ? [{ id: workspaceId, name: 'Selected workspace', scopeIds: [scopeId] }]
        : [],
      vaults: available ? [{ scopeId, name: 'First' }] : [],
    }),
  });
  workspaceId = f.workspaceId;
  scopeId = f.first;
  const { descriptor } = await f.create();
  const submit = (index: number, changes: object = {}) =>
    request(descriptor, '/v1/jobs', {
      method: 'POST',
      body: { scopeId, task: `Task ${index}`, requestKey: `intent-${index}`, ...changes },
    });
  const started = (id: string) =>
    until(
      () => f.service.jobs().find((job) => job.id === id)!,
      (job) => !!job.runId,
    );
  // Eight jobs run at once; a ninth has to wait, and a retry of the first does not.
  const accepted = await Promise.all(Array.from({ length: 8 }, (_, index) => submit(index)));
  assert.ok(accepted.every((reply) => reply.status === 202));
  const full = await submit(8);
  assert.equal(full.status, 409);
  assert.equal(full.body.error.code, 'CAPACITY');
  const retry = await submit(0);
  assert.equal(retry.status, 202);
  const { id } = accepted[0].body.job;
  assert.equal(retry.body.job.id, id);
  const first = await started(id);
  const event = (extra: object) =>
    f.service.onAgentEvent({
      conversationId: first.conversationId,
      runId: first.runId!,
      type: 'text',
      text: '',
      ...extra,
    });
  event({ text: 'Result of the first.' });
  event({ type: 'done', outcome: 'completed' });
  const ninth = await submit(8);
  assert.equal(ninth.status, 202);
  await started(ninth.body.job.id);
  assert.equal(f.starts.length, 9);

  // The workspace is gone: the retry still has its result, and nothing new is taken.
  available = false;
  const repeated = await submit(0);
  assert.equal(repeated.status, 202);
  assert.equal(repeated.body.job.id, id);
  assert.equal(repeated.body.job.state, 'succeeded');
  assert.equal(repeated.body.job.result, 'Result of the first.');
  const different = await submit(0, { task: 'Different intent.' });
  assert.equal(different.status, 409);
  assert.equal(different.body.error.code, 'CONFLICT');
  assert.equal((await submit(9)).status, 403);
  assert.equal(f.starts.length, 9);
});

test('what was under way before the service closed and opened again neither runs nor changes a job', async (t) => {
  // main.ts opens the service again when a quit did not go through. Held over it: an agent's
  // start, and the request for another job while it asks which vaults there are.
  const start = deferred(),
    bound = deferred(),
    catalog = deferred(),
    asked = deferred();
  const conversationId = randomUUID(),
    runId = randomUUID();
  let holdCatalog = false;
  let starts = 0;
  let workspaceId = '';
  let scopeId = '';
  const f = await fixture(t, {
    catalog: async () => {
      if (holdCatalog) {
        holdCatalog = false;
        asked.resolve();
        await catalog.promise;
      }
      return {
        workspaces: [{ id: workspaceId, name: 'Selected workspace', scopeIds: [scopeId] }],
        vaults: [{ scopeId, name: 'First' }],
      };
    },
    start: async (_job, _connection, bind) => {
      starts++;
      await bind(conversationId);
      bound.resolve();
      await start.promise;
      return { conversationId, runId };
    },
  });
  workspaceId = f.workspaceId;
  scopeId = f.first;
  t.after(() => {
    start.resolve();
    catalog.resolve();
  });
  const owner = await f.create();
  const submit = (requestKey: string) =>
    request(owner.descriptor, '/v1/jobs', {
      method: 'POST',
      body: { scopeId, task: 'Held over the restart.', requestKey },
    });
  const accepted = await submit('held at its start');
  await bound.promise;
  holdCatalog = true;
  // Closing destroys this request's socket.
  const sent = submit('held before it is accepted').catch(() => undefined);
  await asked.promise;
  await f.service.close();
  await f.service.init();
  await f.service.revokeConnection(owner.connection.id);
  assert.ok(f.service.connections()[0].revokedAt);

  start.resolve();
  await until(
    () => f.cancelled,
    (ids) => ids.includes(runId),
  );
  catalog.resolve();
  await sent;
  // Let the old request go on, then put a change behind anything it would have asked for.
  await new Promise<void>((resolve) => setImmediate(resolve));
  await f.create({ name: 'barrier', allowJobs: false });
  assert.deepEqual(
    f.service.jobs().map((job) => [job.id, job.state]),
    [[accepted.body.job.id, 'interrupted']],
    'only the job accepted before, as the restart left it',
  );
  assert.equal(starts, 1);
  const persisted = JSON.parse(
    await readFile(
      path.join(f.data, 'external-access/jobs', `${accepted.body.job.id}.json`),
      'utf8',
    ),
  );
  assert.equal(persisted.state, 'interrupted');
});

test('an immediate native cancellation event cannot be overwritten by the event that revealed the run', async (t) => {
  const gate = deferred(),
    bound = deferred();
  const conversationId = randomUUID(),
    runId = randomUUID();
  const f = await fixture(t, {
    start: async (_job, _connection, bind) => {
      await bind(conversationId);
      bound.resolve();
      await gate.promise;
      return { conversationId, runId };
    },
    cancel: async () => {
      f.service.onAgentEvent({
        conversationId,
        runId,
        type: 'done',
        text: '',
        outcome: 'cancelled',
      });
    },
  });
  t.after(gate.resolve);
  const owner = await f.create();
  const accepted = await request(owner.descriptor, '/v1/jobs', {
    method: 'POST',
    body: { scopeId: f.first, task: 'Cancel while starting.', requestKey: 'reentrant' },
  });
  await bound.promise;
  await request(owner.descriptor, `/v1/jobs/${accepted.body.job.id}/cancel`, { method: 'POST' });
  f.service.onAgentEvent({ conversationId, runId, type: 'status', text: 'Starting.' });
  const result = await request(owner.descriptor, `/v1/jobs/${accepted.body.job.id}`);
  assert.equal(result.body.job.state, 'cancelled');
  gate.resolve();
});

test('maximum escaped task and result records remain readable after reopening', async (t) => {
  const f = await fixture(t);
  const owner = await f.create();
  const accepted = await request(owner.descriptor, '/v1/jobs', {
    method: 'POST',
    body: { scopeId: f.first, task: `a${'\u0001'.repeat(29998)}b`, requestKey: 'escaped' },
  });
  assert.equal(accepted.status, 202);
  const job = await until(
    () => f.service.jobs().find((job) => job.id === accepted.body.job.id)!,
    (job) => !!job.runId,
  );
  const text = '\0'.repeat(65536);
  f.service.onAgentEvent({
    conversationId: job.conversationId,
    runId: job.runId!,
    type: 'text',
    text,
  });
  f.service.onAgentEvent({
    conversationId: job.conversationId,
    runId: job.runId!,
    type: 'done',
    text: '',
    outcome: 'completed',
  });
  await f.service.close();
  await f.service.init();
  const descriptor = JSON.parse(
    await readFile(owner.connection.connectionPath, 'utf8'),
  ) as ExternalDesktopConnectionFile;
  const restored = await request(descriptor, `/v1/jobs/${job.id}`);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.job.result, text);
  assert.equal(restored.body.job.state, 'succeeded');
});

test('an event persistence failure is surfaced to clients and close rather than reported as a saved result', async (t) => {
  const f = await fixture(t);
  const owner = await f.create();
  const accepted = await request(owner.descriptor, '/v1/jobs', {
    method: 'POST',
    body: { scopeId: f.first, task: 'Fail persistence.', requestKey: 'storage' },
  });
  const job = await until(
    () => f.service.jobs().find((job) => job.id === accepted.body.job.id)!,
    (job) => !!job.runId,
  );
  const filename = path.join(f.data, 'external-access/jobs', `${job.id}.json`);
  assert.equal((await request(owner.descriptor, `/v1/jobs/${job.id}`)).status, 200);
  await rm(filename);
  await mkdir(filename);
  f.service.onAgentEvent({
    conversationId: job.conversationId,
    runId: job.runId!,
    type: 'text',
    text: 'Must not silently succeed.',
  });
  const failed = await until(
    () => request(owner.descriptor, '/v1/info'),
    (reply) => reply.status === 503,
  );
  assert.equal(failed.body.error.code, 'STORAGE_ERROR');
  const failure = { message: 'External job state could not be saved before closing.' };
  await assert.rejects(f.service.close(), failure);
  // The failed close stays failed; a later shutdown must not claim the bytes were saved.
  await assert.rejects(f.service.close(), failure);
  assert.ok(f.cancelled.includes(job.runId!));
  // Once the storage is repaired, retry writes the interrupted record and its partial result.
  await rm(filename, { recursive: true });
  await f.service.close();
  const saved = JSON.parse(await readFile(filename, 'utf8')) as ExternalJob;
  assert.equal(saved.state, 'interrupted');
  assert.equal(saved.result, 'Must not silently succeed.');
  await f.service.init();
  assert.equal(f.service.jobs()[0].state, 'interrupted');
});
