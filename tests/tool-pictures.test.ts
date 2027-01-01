import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { AttachmentStore } from '../src/agents/attachments';
import { stepView } from '../src/domain/agent-steps';
import { pictureFile, takePictures } from '../src/domain/tool-pictures';
import type { AgentEvent } from '../src/domain/types';

const png = Buffer.from('a picture of some length, as a CLI carries one in base64').toString(
  'base64',
);

test('a result gives up its pictures, in each shape a CLI carries them, and nothing else', () => {
  for (const shape of [
    // Claude Code: its own Read, and what it makes of an MCP server's picture.
    [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }],
    // A Codex MCP call keeps the server's own shape.
    {
      type: 'mcpToolCall',
      result: { content: [{ type: 'image', data: png, mimeType: 'image/png' }] },
    },
    { type: 'dynamicToolCall', contentItems: [{ imageUrl: `data:image/png;base64,${png}` }] },
    { type: 'imageGeneration', status: 'completed', result: png },
  ]) {
    const details = JSON.stringify(shape);
    const taken = takePictures(details)!;
    assert.deepEqual(taken.pictures, [{ extension: 'png', data: png }], details);
    assert.ok(!taken.details.includes(png), details);
    assert.ok(taken.details.includes('…'), details);
  }
  for (const [name, details] of [
    ['words', '{"type":"text","text":"a data: URL, in words"}'],
    ['data of no type', JSON.stringify({ data: png })],
    [
      'another type of file',
      JSON.stringify({ type: 'document', source: { media_type: 'application/pdf', data: png } }),
    ],
    ['an empty picture', JSON.stringify([{ type: 'image', data: '', mimeType: 'image/png' }])],
    ['JSON cut short', '{"data": "cut sho'],
  ])
    assert.equal(takePictures(details), undefined, name);
});

const call = (agent: AgentEvent['agent'], text: string, details: unknown, id: string) =>
  ({
    type: 'tool',
    agent,
    text,
    call: id,
    details: JSON.stringify(details),
    scopeId: 'v',
    runId: 'r',
  }) as AgentEvent;

test('the picture file a step read is named, as each CLI reports the read', () => {
  const file = '/vault/figures/loss.png';
  for (const event of [
    call('claude', 'Read', { file_path: file }, 'toolu_1'),
    call('codex', 'Read', { type: 'imageView', id: 'item-1', path: file }, 'item-1'),
    call(
      'antigravity',
      'view_file',
      { name: 'view_file', parameters: { AbsolutePath: file } },
      'step-1',
    ),
  ])
    assert.equal(pictureFile(stepView(event)), file, event.agent);
  // A write of one, a read of words and a failed read show nothing.
  assert.equal(pictureFile(stepView(call('claude', 'Write', { file_path: file }, 'a'))), undefined);
  assert.equal(
    pictureFile(stepView(call('claude', 'Read', { file_path: '/vault/note.md' }, 'a'))),
    undefined,
  );
  assert.equal(
    pictureFile(
      stepView(call('claude', 'Read', { file_path: file }, 'a'), {
        type: 'tool',
        result: true,
        outcome: 'failed',
      } as AgentEvent),
    ),
    undefined,
  );
});

test('a tool picture stays with its conversation, within limits', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'irori-pictures-'));
  const store = new AttachmentStore(dir);
  const bytes = (n: number) => new Uint8Array(n).fill(n);
  const sent = await store.stage('own.png', bytes(8));
  await store.claim([sent], 'one');
  const kept: { id: string; name: string; size: number }[] = [];
  for (const [index, size] of [10, 20, 30, 40].entries()) {
    const ref = store.keepPicture('one', 'png', bytes(size))!;
    // Older first, whatever the clock's grain.
    await fs.utimes(await store.path(ref), 1000 + index, 1000 + index);
    kept.push(ref);
  }
  assert.equal(kept[0].name, 'image.png');
  assert.deepEqual(await store.image(kept[3].id), bytes(40));
  assert.equal(store.keepPicture('one', 'png', bytes(0)), undefined);
  assert.equal(store.keepPicture('one', 'png', new Uint8Array(5 * 1024 * 1024 + 1)), undefined);
  const other = store.keepPicture('two', 'png', bytes(50))!;
  const here = async () => Promise.all(kept.map((ref) => store.here(ref.id)));

  await store.trim('one', { count: 3, bytes: 1000 });
  assert.deepEqual(await here(), [false, true, true, true]);
  await store.trim('one', { count: 3, bytes: 75 });
  assert.deepEqual(await here(), [false, false, true, true]);
  // What the person attached and another conversation's pictures are never trimmed.
  await store.trim('one', { count: 0, bytes: 0 });
  assert.equal(await store.here(sent.id), true);
  assert.equal(await store.here(other.id), true);

  // A copy of the conversation gets its own, still counted as a tool's.
  const [copy] = await store.copy([other], 'three');
  await store.removeConversation('two');
  assert.equal(await store.here(other.id), false);
  assert.equal(await store.here(copy.id), true);
  await store.trim('three', { count: 0, bytes: 0 });
  assert.equal(await store.here(copy.id), false);
});

test(
  'a run keeps the pictures that are in no file, and only those',
  { skip: process.platform === 'win32' && 'POSIX executable fixture', timeout: 25000 },
  async (t) => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'irori seen '));
    const bin = path.join(base, 'bin');
    await fs.mkdir(bin);
    const old = process.env.PATH;
    process.env.PATH = bin + path.delimiter + old;
    const stand = pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href;
    for (const id of ['agy', 'codex'])
      await fs.writeFile(
        path.join(bin, id),
        `#!/usr/bin/env node\nimport(${JSON.stringify(stand)}).then(m=>m.run('${id}'));\n`,
        { mode: 0o700 },
      );
    const root = path.join(base, 'KB');
    await fs.mkdir(root);
    const picture = Buffer.from(png, 'base64');
    await fs.writeFile(path.join(root, 'shot.png'), picture);
    await fs.writeFile(path.join(root, 'figure.png'), picture);
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const space = await files.register(root, 'Fixture', 'personal');
    const services: AgentService[] = [];
    t.after(async () => {
      process.env.PATH = old;
      for (const service of services) await service.cancel();
      await fs.rm(base, { recursive: true, force: true });
    });
    for (const agent of ['antigravity', 'codex'] as const) {
      const events: AgentEvent[] = [];
      let end!: () => void;
      const done = new Promise<void>((resolve) => (end = resolve));
      const service = new AgentService(files, (event) => {
        events.push(event);
        if (event.type === 'done') end();
      });
      services.push(service);
      service.start({ scopeId: space.scopeId, agent, prompt: 'look fixture' });
      await done;
      assert.deepEqual(
        events.filter((event) => event.type === 'error'),
        [],
        agent,
      );
      const kept = events.filter((event) => event.attachments);
      // Antigravity viewed a picture beside the vault; Codex's tool took one of its own.
      // What each viewed inside the vault is drawn from its file.
      assert.deepEqual(
        kept.map((event) => [event.result, event.attachments!.length]),
        [[true, 1]],
        agent,
      );
      const bytes = await service.attachments.image(kept[0].attachments![0].id);
      assert.equal(bytes?.length, kept[0].attachments![0].size);
      assert.ok(!kept[0].details!.includes('iVBOR'));
    }
  },
);
