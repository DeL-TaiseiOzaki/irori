import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import type { AgentAnswers, AgentEvent } from '../src/domain/types';

// A protocol stand-in for Codex's app server: each request asks for the permission its
// prompt gives as JSON (`{started, method, params}`), and ends once it is answered. What
// it is answered with is left in `answered.json`.
const codexFixture = `#!/usr/bin/env node
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!m.method && m.id === 'approval') {
    require('node:fs').writeFileSync('answered.json', line);
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    return;
  }
  if (!m.method || m.id === undefined) return;
  send({ id: m.id, result: m.method.startsWith('thread/') ? { thread: { id: 'thread' } }
    : m.method === 'turn/start' ? { turn: { id: 'turn' } } : {} });
  if (m.method !== 'turn/start') return;
  const text = m.params.input.find((item) => item.type === 'text').text;
  const asked = JSON.parse(/ASK(.*)KSA/.exec(text)[1]);
  if (asked.started) send({ method: 'item/started', params: asked.started });
  send({ id: 'approval', method: asked.method, params: asked.params });
});
`;

const posix = {
  skip: process.platform === 'win32' && 'POSIX protocol fixture executable',
  timeout: 60000,
};
/** What Codex asks for: an item it says it started before, then the request. */
type Asked = { started?: object; method: string; params: object };

async function setup(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori codex approvals '));
  const previous = process.env.PATH;
  t.after(async () => {
    process.env.PATH = previous;
    await rm(base, { recursive: true, force: true });
  });
  const bin = path.join(base, 'bin');
  const root = path.join(base, 'KB');
  await mkdir(bin);
  await mkdir(root);
  await writeFile(path.join(bin, 'codex'), codexFixture, { mode: 0o700 });
  process.env.PATH = bin + path.delimiter + previous;
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const space = await files.register(root, 'KB', 'personal');
  let events: AgentEvent[] = [];
  let reply: { allow: boolean; answers?: AgentAnswers };
  let ended = () => {};
  const service = new AgentService(files, (event) => {
    events.push(event);
    if (event.type === 'permission' || event.type === 'question')
      service.respond(event.requestId!, reply.allow, reply.answers);
    if (event.type === 'done') ended();
  });
  t.after(() => service.cancel());
  /** A run in which Codex asks, to its end: what the windows heard, and what Codex did. */
  const run = async (asked: Asked, allow = true, answers?: AgentAnswers) => {
    events = [];
    reply = { allow, answers };
    const done = new Promise<void>((resolve) => {
      ended = resolve;
    });
    service.start({
      scopeId: space.scopeId,
      agent: 'codex',
      prompt: `ASK${JSON.stringify(asked)}KSA`,
    });
    await done;
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events.slice(-3)));
    const { result, error } = JSON.parse(await readFile(path.join(root, 'answered.json'), 'utf8'));
    return { events, result, error };
  };
  return { files, space, service, run };
}

test('A Codex approval shows and keeps all that allowing it allows', posix, async (t) => {
  const { space, service, run } = await setup(t);
  /** The request a permission of Codex's becomes, its end, and its saved record. */
  const ask = async (asked: Asked) => {
    const { events } = await run(asked);
    const request = events.find((event) => event.type === 'permission')!;
    const closed = events.find((event) => event.resolved === request.requestId)!;
    const { events: kept } = await service.conversation(space.scopeId, 'codex');
    const saved = kept.filter((event) => event.decision).at(-1)!;
    return { request, closed, saved };
  };
  const patch = (threadId: string, params: object = {}, itemId = 'patch') => ({
    started: {
      threadId,
      turnId: threadId === 'thread' ? 'turn' : 'sub-turn',
      item: {
        type: 'fileChange',
        id: 'patch',
        status: 'inProgress',
        changes: [
          { path: '/kb/a.md', kind: { type: 'update', move_path: null }, diff: '-old\n+new' },
          { path: '/kb/b.md', kind: { type: 'delete' }, diff: 'gone' },
          { path: '/kb/c.md', kind: { type: 'update', move_path: '/srv/c.md' }, diff: '' },
          { path: '/srv/d.md', kind: { type: 'add' }, diff: '# D' },
        ],
      },
    },
    method: 'item/fileChange/requestApproval',
    params: { threadId, turnId: 'turn', itemId, ...params },
  });
  const files4 = [
    /^\/kb\/a\.md$/,
    /^(削除|Delete): \/kb\/b\.md$/,
    /^(移動|Move): \/kb\/c\.md → \/srv\/c\.md$/,
    /^(作成|Create): \/srv\/d\.md$/,
  ];
  const lines = (target: string | undefined, expected: RegExp[]) => {
    const found = target?.split('\n') ?? [];
    assert.equal(found.length, expected.length, target);
    expected.forEach((pattern, index) => assert.match(found[index], pattern));
  };

  // Every file, with what happens to it: on the card, once closed, and in the record.
  const whole = await ask(patch('thread'));
  for (const event of [whole.request, whole.closed, whole.saved]) lines(event.target, files4);
  assert.match(whole.request.details!, /\/kb\/a\.md\n-old\n\+new/);
  assert.match(whole.request.details!, /(削除|Delete): \/kb\/b\.md\ngone/);

  // A sub-agent's patch comes under its own thread, and is asked with its files too.
  const sub = await ask(patch('sub-thread'));
  lines(sub.request.target, files4);

  // With no files known there is nothing to open, rather than an empty patch.
  const unknown = await ask(patch('thread', {}, 'never-started'));
  assert.equal(unknown.request.target, undefined);
  assert.equal(unknown.request.details, undefined);

  // What the patch asks to be granted besides is part of what is allowed.
  const granted = await ask(patch('thread', { grantRoot: '/srv' }));
  for (const event of [granted.request, granted.closed, granted.saved])
    lines(event.target, [
      ...files4,
      /^(書き込み（セッションの間）|Write \(for the session\)): \/srv$/,
    ]);

  const command = (params: object) => ({
    method: 'item/commandExecution/requestApproval',
    params: { threadId: 'thread', turnId: 'turn', itemId: 'c', cwd: '/kb', ...params },
  });
  const more = await ask(
    command({
      command: 'npm run publish',
      networkApprovalContext: { host: 'example.invalid', protocol: 'https' },
      additionalPermissions: {
        network: { enabled: true },
        fileSystem: { read: null, write: ['/srv/shared'] },
      },
    }),
  );
  for (const event of [more.request, more.closed, more.saved])
    lines(event.target, [
      /^npm run publish$/,
      /^(ネットワーク|Network): example\.invalid \(https\)$/,
      /^(書き込み|Write): \/srv\/shared$/,
      /^(ネットワーク|Network)$/,
    ]);
  // A host asked for by itself, with no command to name.
  const net = await ask(
    command({
      command: null,
      cwd: null,
      networkApprovalContext: { host: 'example.invalid', protocol: 'https' },
    }),
  );
  lines(net.request.target, [/^(ネットワーク|Network): example\.invalid \(https\)$/]);
  // A command that asks for nothing more is asked as before.
  const plain = await ask(
    command({
      command: 'rm -rf data',
      networkApprovalContext: null,
      additionalPermissions: null,
    }),
  );
  assert.equal(plain.request.target, 'rm -rf data');
  assert.match(plain.request.details!, /^rm -rf data\n(フォルダ|Folder): \/kb$/);
});

test(
  'Codex is granted the access it asked for only when the person allows it, and for that turn alone',
  posix,
  async (t) => {
    const { run } = await setup(t);
    const permissions = {
      network: { enabled: true },
      fileSystem: { read: null, write: ['/srv/shared'] },
    };
    const asked = { method: 'item/permissions/requestApproval', params: { permissions } };
    for (const [allow, granted] of [
      [false, {}],
      [true, permissions],
    ] as const) {
      const { events, result } = await run(asked, allow);
      assert.deepEqual(result, { permissions: granted, scope: 'turn' }, `allowed: ${allow}`);
      assert.equal(events.filter((event) => event.type === 'permission').length, 1);
    }
  },
);

test(
  'What irori does not know of Codex’s requests is refused by its name, without asking',
  posix,
  async (t) => {
    const { run } = await setup(t);
    // It reads as an approval and names what it would run; only a method irori knows is asked.
    const method = 'item/invented/requestApproval';
    const { events, result, error } = await run({ method, params: { command: 'rm -rf data' } });
    assert.equal(result, undefined);
    assert.equal(typeof error.code, 'number');
    assert.ok(!events.some((event) => event.type === 'permission' || event.type === 'question'));
    assert.ok(
      events.some((event) => event.type === 'error' && event.text.includes(method)),
      'the conversation says what was refused',
    );
  },
);

test(
  'An address an MCP server gives opens only once the person allows it, and only on the web',
  posix,
  async (t) => {
    const { service, run } = await setup(t);
    const opened: string[] = [];
    service.openUrl = async (url) => void opened.push(url);
    for (const [url, allow, opens] of [
      ['https://sign-in.example/start', false, false],
      ['https://sign-in.example/start', true, true],
      ['http://127.0.0.1:4000/callback', true, true],
      ['file:///etc/passwd', true, false],
      ['vscode://extension/run', true, false],
      ['javascript:alert(1)//https://web.example', true, false],
    ] as const) {
      opened.length = 0;
      const { events, result } = await run(
        {
          method: 'mcpServer/elicitation/request',
          params: { serverName: 'fixture', mode: 'url', message: 'Sign in', url },
        },
        allow,
      );
      const says = `${url}, allowed: ${allow}`;
      // The person decides on the address itself.
      const asked = events.find((event) => event.type === 'permission');
      assert.ok(asked?.details?.includes(url), says);
      assert.deepEqual(result, { action: opens ? 'accept' : 'decline' }, says);
      assert.deepEqual(opened, opens ? [url] : [], says);
    }
  },
);

test(
  'A secret answer reaches Codex alone: no window is told it and nothing irori keeps holds it',
  posix,
  async (t) => {
    const { files, space, service, run } = await setup(t);
    const secret = 'correct horse battery';
    const { events, result } = await run(
      {
        method: 'item/tool/requestUserInput',
        params: {
          questions: [
            { id: 'account', question: 'Which account?' },
            { id: 'token', question: 'Its token?', isSecret: true },
          ],
        },
      },
      true,
      { account: 'the public one', token: secret },
    );
    assert.deepEqual(result, {
      answers: { account: { answers: ['the public one'] }, token: { answers: [secret] } },
    });
    const { questions } = events.find((event) => event.type === 'question')!;
    assert.deepEqual(
      questions?.map((question) => !!question.secret),
      [false, true],
      'the window hides what is typed',
    );
    assert.ok(!JSON.stringify(events).includes(secret));
    // The conversation keeps the other answer, so its record was written.
    const { events: kept } = await service.conversation(space.scopeId, 'codex');
    assert.equal(kept.find((event) => event.decision)?.target, 'the public one');
    await service.flush();
    const entries = await readdir(files.dataDir, { recursive: true, withFileTypes: true });
    const written = entries.filter((entry) => entry.isFile());
    assert.ok(written.some((entry) => entry.name.endsWith('.jsonl')));
    for (const entry of written)
      assert.ok(
        !(await readFile(path.join(entry.parentPath, entry.name), 'utf8')).includes(secret),
        entry.name,
      );
  },
);
