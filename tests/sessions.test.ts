import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { DeviceIdentity } from '../src/host/device';
import type { AgentAccess, AgentEvent } from '../src/domain/types';
import { conversationMetas, deviceId } from './fixtures/conversations';

test('The device id is made once and a damaged one is never replaced', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori device '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const id = await new DeviceIdentity(base).id();
  assert.equal(await new DeviceIdentity(base).id(), id);
  await writeFile(path.join(base, 'device.json'), '{broken');
  await assert.rejects(new DeviceIdentity(base).id(), /device\.json/);
  assert.equal(await readFile(path.join(base, 'device.json'), 'utf8'), '{broken');
});

// This executable is a protocol fixture, not a native-provider acceptance test.
const codexFixture = `#!/usr/bin/env node
const fs = require('node:fs');
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  fs.appendFileSync('protocol.jsonl', JSON.stringify(m) + '\\n');
  const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
  if (m.method === 'thread/resume' && fs.existsSync('fail-resume')) {
    send({id:m.id,error:{code:-1,message:'Fixture session no longer exists'}}); return;
  }
  const result = m.method.startsWith('thread/') ? {thread:{id:m.params.threadId || 'fixture-native-' + Date.now()}}
    : m.method === 'turn/start' ? {turn:{id:'fixture-turn'}} : {};
  send({id:m.id,result});
  if (m.method === 'turn/start') {
    send({method:'item/started',params:{item:{type:'commandExecution',id:'item-1',command:'ls'}}});
    send({method:'item/completed',params:{item:{type:'commandExecution',id:'item-1',command:'ls',aggregatedOutput:'note.md'}}});
    send({method:'turn/completed',params:{turn:{status:'completed'}}});
  }
});
`;

async function codex(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori session transport '));
  const oldPath = process.env.PATH;
  t.after(async () => {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    await rm(base, { recursive: true, force: true });
  });
  const bin = path.join(base, 'bin');
  const root = path.join(base, 'KB');
  await mkdir(bin);
  await mkdir(root);
  await writeFile(path.join(bin, 'codex'), codexFixture, { mode: 0o700 });
  process.env.PATH = bin + path.delimiter + oldPath;
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const space = await files.register(root, 'KB', 'personal');
  /** One run by a new host; `fresh` runs it in a new conversation. */
  async function run(access: AgentAccess = 'default', fresh = false, model?: string) {
    const events: AgentEvent[] = [];
    let done!: () => void;
    const completed = new Promise<void>((resolve) => {
      done = resolve;
    });
    const service = new AgentService(files, (event) => {
      events.push(event);
      if (event.type === 'done') done();
    });
    service.start({
      scopeId: space.scopeId,
      agent: 'codex',
      prompt: 'Protocol fixture only',
      access,
      ...(model && { model }),
      conversationId: fresh ? service.createConversation(space.scopeId, 'codex') : undefined,
    });
    await completed;
    assert.equal(service.busy(space.scopeId), false);
    return {
      service,
      events,
      conversationId: events.find((e) => e.conversationId)?.conversationId,
    };
  }
  /** What Codex was asked by one method, in order; every run it heard has ended. */
  const heard = async (method: RegExp) =>
    (await readFile(path.join(root, 'protocol.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((m) => method.test(m.method));
  return { base, root, files, space, run, heard };
}

test(
  'A conversation resumes its CLI session only on the same device, in the same folder and with the same access; otherwise it starts a new one and says why',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { root, files, space, run, heard } = await codex(t);
    type Ran = Awaited<ReturnType<typeof run>>;
    /** What a turn said, apart from what the person asked. */
    const statuses = (ran: Ran) =>
      ran.events.filter((e) => e.type === 'status' && e.role !== 'user').map((e) => e.text);
    /**
     * How Codex was asked for the thread of the run just ended, and why it is a new one.
     * Full access asks for no approval.
     */
    const turn = async (name: string, ran: Ran, asked: unknown[], why?: string) => {
      assert.equal(ran.events.at(-1)?.outcome, 'completed', name);
      const { method, params } = (await heard(/^thread\//)).at(-1);
      assert.deepEqual(
        [method, params.sandbox, params.approvalPolicy, params.threadId],
        asked,
        name,
      );
      const said = statuses(ran).filter((text) => text.includes('新しいセッションで続けます'));
      assert.deepEqual(said, why ? [why] : [], name);
      return ran;
    };
    const kept = async (id: string) =>
      (await conversationMetas(files.dataDir)).find((meta) => meta.id === id)!;

    const first = await turn('first', await run(), [
      'thread/start',
      'workspace-write',
      'on-request',
      undefined,
    ]);
    const id = first.conversationId!;
    const one = await deviceId(files.dataDir);
    const { handle } = (await kept(id)).native[one];
    assert.ok(handle);
    const same = await turn('the same', await run(), [
      'thread/resume',
      'workspace-write',
      'on-request',
      handle,
    ]);
    // It repeats nothing the composer already shows (session, CLI, access, model).
    assert.deepEqual(statuses(same), []);

    // A change of access starts a new native session in the same conversation (ADR 009).
    const full = await turn(
      'other access',
      await run('full-access'),
      ['thread/start', 'danger-full-access', 'never', undefined],
      'アクセス設定が変わったため、新しいセッションで続けます。',
    );
    const { access, session } = await full.service.conversation(space.scopeId, 'codex');
    assert.deepEqual([access, session.access], ['full-access', 'full-access']);
    const before = await kept(id);
    assert.match(before.native[one].root, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(before).includes(space.root), 'no local path in the conversation');

    // The same data read by another device: a new id, the same conversations folder.
    const two = randomUUID();
    const device = path.join(files.dataDir, 'device.json');
    await writeFile(device, JSON.stringify({ schemaVersion: 1, id: two }));
    await turn(
      'other device',
      await run('full-access'),
      ['thread/start', 'danger-full-access', 'never', undefined],
      'この端末では新しいセッションで続けます。',
    );
    const after = await kept(id);
    assert.deepEqual(after.native[one], before.native[one], 'the first device keeps its handle');
    assert.ok(after.native[two]?.handle);

    // The checkout moved: the handle is not resumed there.
    after.native[two].root = '0'.repeat(64);
    const file = path.join(files.dataDir, 'sessions', `${id}.jsonl`);
    const [, ...events] = (await readFile(file, 'utf8')).split('\n');
    await writeFile(file, [JSON.stringify({ type: 'session', ...after }), ...events].join('\n'));
    const moved = await turn(
      'other folder',
      await run('full-access'),
      ['thread/start', 'danger-full-access', 'never', undefined],
      '別のフォルダのため、新しいセッションで続けます。',
    );

    // A resume the CLI refuses fails its turn, and the next one starts afresh.
    const refuses = path.join(root, 'fail-resume');
    await writeFile(refuses, '');
    const failed = await run('full-access');
    assert.equal(failed.events.at(-1)?.outcome, 'failed');
    assert.ok(failed.events.some((e) => e.type === 'error' && e.text.includes('新しいセッション')));
    const empty = await failed.service.conversation(space.scopeId, 'codex');
    assert.equal(empty.session.state, 'empty');
    const fresh = await run('full-access');
    assert.equal(fresh.events.at(-1)?.outcome, 'completed');
    assert.equal((await heard(/^thread\//)).at(-1).method, 'thread/start');
    for (const ran of [full, moved, failed, fresh]) assert.equal(ran.conversationId, id);

    // A new conversation never continues another's native session.
    const other = await turn('new conversation', await run('full-access', true), [
      'thread/start',
      'danger-full-access',
      'never',
      undefined,
    ]);
    assert.notEqual(other.conversationId, id);

    // A damaged device id stops runs with the reason, and is left as it is.
    await writeFile(device, '{broken');
    const refused = await run('full-access');
    assert.equal(refused.events.at(-1)?.outcome, 'failed');
    assert.ok(refused.events.some((e) => e.type === 'error' && e.text.includes('device.json')));
  },
);

test(
  'A conversation whose model is changed goes on in the same Codex session, which is told the new model',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { run, heard } = await codex(t);
    for (const model of ['gpt-first', 'gpt-second']) {
      const { events } = await run('default', false, model);
      assert.equal(events.at(-1)?.outcome, 'completed', model);
    }
    const threads = await heard(/^thread\//);
    assert.deepEqual(
      threads.map((m) => [m.method, m.params.model]),
      [
        ['thread/start', 'gpt-first'],
        ['thread/resume', 'gpt-second'],
      ],
    );
    const turns = await heard(/^turn\/start$/);
    assert.deepEqual(
      turns.map((m) => m.params.model),
      ['gpt-first', 'gpt-second'],
    );
    // One thread: what Codex worked out before the change is still before it.
    assert.equal(turns[0].params.threadId, turns[1].params.threadId);
    assert.equal(threads[1].params.threadId, turns[0].params.threadId);
  },
);

test(
  'Codex may write in the editable connected folders in standard access only, and hears where each folder is and which are read-only',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { root, files, run, heard } = await codex(t);
    const open = path.join(root, '..', 'Open');
    const kept = path.join(root, '..', 'Kept');
    const folders = [
      { path: 'contents/Kept', target: kept },
      { path: 'contents/Open', target: open },
    ];
    files.cloud = {
      resolve: async () => open,
      rootEntries: async () => undefined,
      localFolders: (_scopeId, writable) =>
        writable === true ? [open] : writable === false ? [kept] : [open, kept],
      linkedPaths: (_scopeId, writable) =>
        writable === false ? ['contents/Kept'] : ['contents/Kept', 'contents/Open'],
      linkedFolders: () => folders,
    };
    await run('default', true);
    await run('full-access', true);
    assert.deepEqual(
      (await heard(/^thread\/start$/)).map((m) => m.params.config),
      [
        // Codex keeps the whole of AGENTS.md, not its 32 KiB default (ADR 058).
        { 'sandbox_workspace_write.writable_roots': [open], project_doc_max_bytes: 1048576 },
        { project_doc_max_bytes: 1048576 },
      ],
    );
    // Each request names where a folder appears and that the writable root Codex lists is
    // that same folder; searches skip the link, so it says how to follow it.
    const named = folders
      .map(
        ({ path, target }) => `${JSON.stringify(path)} (on this device ${JSON.stringify(target)})`,
      )
      .join(', ');
    const requests = await heard(/^turn\/start$/);
    assert.equal(requests.length, 2);
    for (const { params } of requests) {
      const words = params.input.find((item: { type: string }) => item.type === 'text').text;
      assert.ok(words.includes(`Connected folders in Contents: ${named}.`), words);
      assert.match(words, /Read-only: "contents\/Kept"\./);
      assert.match(words, /rg -L/);
    }
  },
);
