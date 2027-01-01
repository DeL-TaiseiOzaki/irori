import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { KnowledgeStore } from '../src/knowledge/store';
import type { StartRun } from '../src/domain/types';

// Codex's app server, played without a model: every turn ends at once.
const codexFixture = `#!/usr/bin/env node
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  send({id:m.id,result:m.method.startsWith('thread/') ? {thread:{id:'fixture-thread'}}
    : m.method === 'turn/start' ? {turn:{id:'fixture-turn'}} : {}});
  if (m.method === 'turn/start') send({method:'turn/completed',params:{turn:{status:'completed'}}});
});
`;
const posix = {
  skip: process.platform === 'win32' && 'POSIX protocol fixture executable',
  timeout: 30000,
};

async function setup(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori conversation deletion '));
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
  const { scopeId } = await files.register(root, 'KB', 'personal');
  const ended = new Map<string, () => void>();
  const service = new AgentService(files, (event) => {
    if (event.type === 'done') ended.get(event.runId)?.();
  });
  t.after(() => service.cancel());
  const id = service.createConversation(scopeId, 'codex');
  /** One instruction in the conversation, until its run ends. */
  const say = (prompt: string, extra: Partial<StartRun>) =>
    new Promise<void>((resolve) =>
      ended.set(
        service.start({ scopeId, agent: 'codex', conversationId: id, prompt, ...extra }),
        resolve,
      ),
    );
  const events = async (of: string) => (await service.conversation(scopeId, 'codex', of)).events;
  return { root, files, scopeId, service, id, say, events };
}

test(
  'A copy keeps its attached files when the original conversation is deleted',
  posix,
  async (t) => {
    const { scopeId, service, id, say, events } = await setup(t);
    const attached = await service.attachments.stage('notes.txt', Buffer.from('words'));
    await say('Read it', { attachments: [attached] });
    const copy = await service.fork(scopeId, id, (await events(id)).at(-1)!.id!);
    await service.deleteConversation(id);
    assert.equal(await service.attachments.here(attached.id), false, 'the original’s own is gone');
    const message = (await events(copy)).find((event) => event.role === 'user')!;
    assert.deepEqual(
      message.attachments?.map((file) => file.name),
      ['notes.txt'],
    );
    const file = await service.attachments.path(message.attachments![0]);
    assert.equal(await readFile(file, 'utf8'), 'words');
  },
);

test(
  'Deleting a conversation leaves the copies of the notes and materials its runs used',
  posix,
  async (t) => {
    const { root, files, scopeId, service, id, say } = await setup(t);
    const used = { 'note.md': '# The open note\n', 'paper.pdf': 'a material' };
    for (const [name, text] of Object.entries(used)) await writeFile(path.join(root, name), text);
    await say('Use both', { notePath: 'note.md', sources: [{ scopeId, path: 'paper.pdf' }] });
    // Only the copies are left of what the run read.
    for (const name of Object.keys(used)) await rm(path.join(root, name));
    await service.deleteConversation(id);
    assert.deepEqual(await service.conversationList(scopeId), []);
    const knowledge = new KnowledgeStore(files.dataDir, async () =>
      assert.fail('nothing to look up'),
    );
    const [run] = (await knowledge.history(scopeId)).runs;
    const kept = await Promise.all(
      run.sources.map(async (source) => [source.path, (await knowledge.bytes(source)).toString()]),
    );
    assert.deepEqual(Object.fromEntries(kept), used);
  },
);
