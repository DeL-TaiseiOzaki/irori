import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import type { AgentEvent } from '../src/domain/types';

// A protocol stand-in for Codex's app server: each request asks for the permission its
// prompt gives as JSON (`{started, method, params}`), and ends once it is answered.
const codexFixture = `#!/usr/bin/env node
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!m.method && m.id === 'approval') {
    send({ method: 'item/agentMessage/delta', params: { delta: JSON.stringify(m.result) } });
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

test(
  'A Codex approval shows and keeps all that allowing it allows',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 60000 },
  async (t) => {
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
    let ended = () => {};
    const service = new AgentService(files, (event) => {
      events.push(event);
      if (event.type === 'permission') service.respond(event.requestId!, true);
      if (event.type === 'done') ended();
    });
    t.after(() => service.cancel());
    /** The request a permission of Codex's becomes, its end, and its saved record. */
    const ask = async (asked: { started?: object; method: string; params: object }) => {
      events = [];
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
  },
);
