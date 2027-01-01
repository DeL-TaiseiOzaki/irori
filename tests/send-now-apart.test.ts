import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import type { AgentAccess, AgentEvent, StartRun } from '../src/domain/types';
import { until } from './fixtures/remote-hosts';

test(
  'An instruction sent now keeps its own access, files and materials: it is not put into a run started without them',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori send now apart '));
    const previous = process.env.PATH;
    t.after(async () => {
      process.env.PATH = previous;
      await rm(base, { recursive: true, force: true });
    });
    const bin = path.join(base, 'bin');
    const root = path.join(base, 'KB');
    await mkdir(bin);
    await mkdir(root);
    await writeFile(path.join(root, 'paper.md'), '# Paper\n');
    await writeFile(
      path.join(bin, 'codex'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
      { mode: 0o700 },
    );
    process.env.PATH = bin + path.delimiter + previous;
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const { scopeId } = await files.register(root, 'KB', 'personal');
    const events: AgentEvent[] = [];
    const service = new AgentService(files, (event) => events.push(event));
    t.after(() => service.cancel());
    const outcome = (runId: string) =>
      until(() => events.find((event) => event.runId === runId && event.type === 'done')?.outcome);
    const heard = async () =>
      (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    const attached = await service.attachments.stage('notes.txt', Buffer.from('words'));
    // Each beside a run that Codex would take the words into, were nothing else asked for.
    const cases: [
      name: string,
      running: AgentAccess,
      asks: Partial<StartRun>,
      sandbox: string,
      hears: RegExp,
    ][] = [
      [
        'standard access behind full access',
        'full-access',
        { access: 'default' },
        'workspace-write',
        /Check it$/,
      ],
      [
        'full access behind standard access',
        'default',
        { access: 'full-access' },
        'danger-full-access',
        /Check it$/,
      ],
      [
        'an attached file',
        'default',
        { access: 'default', attachments: [attached] },
        'workspace-write',
        /notes\.txt/,
      ],
      [
        'a material',
        'default',
        { access: 'default', sources: [{ scopeId, path: 'paper.md' }] },
        'workspace-write',
        /paper\.md/,
      ],
    ];
    for (const [name, running, asks, sandbox, hears] of cases) {
      const conversationId = service.createConversation(scopeId, 'codex');
      const common = { scopeId, agent: 'codex' as const, conversationId };
      const first = await service.startAccepted({ ...common, access: running, prompt: 'hold on' });
      await until(() => events.some((event) => event.runId === first && event.type === 'tool'));
      const [item] = await service.queueMessage({ ...common, ...asks, prompt: 'Check it' });
      const sent = await service.sendNow(scopeId, conversationId, item.id);
      assert.equal(sent.steered, false, name);
      assert.equal(await outcome(first), 'cancelled', name);
      assert.equal(await outcome(sent.runId!), 'completed', name);
      const calls = await heard();
      assert.ok(!calls.some((call) => call.method === 'turn/steer'), name);
      const thread = calls.filter((call) => /^thread\/(start|resume)$/.test(call.method)).at(-1);
      assert.equal(thread.params.sandbox, sandbox, name);
      const { message } = calls.filter((call) => call.type === 'prompt').at(-1);
      assert.match(message, hears, name);
      assert.match(message, /Check it$/, name);
    }
  },
);
