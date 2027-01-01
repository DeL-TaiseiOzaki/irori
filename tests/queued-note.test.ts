import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { KnowledgeStore } from '../src/knowledge/store';
import { selectedNote } from '../prompts/note';

test(
  'A queued instruction goes with the note that was open when it was written, also after a restart (protocol fixture)',
  { skip: process.platform === 'win32' && 'POSIX executable fixture', timeout: 25000 },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori queued note '));
    const bin = path.join(base, 'bin');
    await mkdir(bin);
    const old = process.env.PATH;
    process.env.PATH = bin + path.delimiter + old;
    t.after(async () => {
      process.env.PATH = old;
      await rm(base, { recursive: true, force: true });
    });
    await writeFile(
      path.join(bin, 'agy'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
      { mode: 0o700 },
    );
    const root = path.join(base, 'KB');
    await mkdir(root);
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const { scopeId } = await files.register(root, 'Fixture', 'personal');
    const written = [
      { prompt: 'about the first', notePath: 'note.md' },
      { prompt: 'about the second', notePath: 'second.md' },
    ];
    for (const { notePath } of written) await writeFile(path.join(root, notePath), '# Note\n');

    /** An irori that sends the oldest queued instruction, and its run's end. */
    const open = () => {
      let end!: (outcome?: string) => void;
      const ended = new Promise<string | undefined>((resolve) => (end = resolve));
      const service = new AgentService(files, (event) => {
        if (event.type === 'done') end(event.outcome);
      });
      t.after(() => service.cancel());
      return { service, ended };
    };
    const first = open();
    for (const item of written)
      await first.service.queueMessage({ scopeId, agent: 'antigravity', ...item });
    assert.ok(await first.service.startNextQueued(scopeId));
    assert.equal(await first.ended, 'completed');
    await first.service.flush();
    const restarted = open();
    assert.ok(await restarted.service.startNextQueued(scopeId));
    assert.equal(await restarted.ended, 'completed');

    // The CLI is told of that note alone.
    const sent = (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((call) => call.type === 'prompt')
      .map((call) => call.message as string);
    assert.equal(sent.length, 2);
    for (const [at, { prompt, notePath }] of written.entries()) {
      assert.ok(sent[at].endsWith(prompt), sent[at]);
      for (const note of written)
        assert.equal(
          sent[at].includes(selectedNote(note.notePath)),
          note.notePath === notePath,
          `${note.notePath} with "${prompt}": ${sent[at]}`,
        );
    }
    // The run's record keeps it as the run's source.
    const { runs } = await new KnowledgeStore(files.dataDir, (ref) =>
      files.resolve(ref.scopeId, ref.path),
    ).history(scopeId);
    assert.deepEqual(
      new Map(runs.map((run) => [run.request, run.sources.map((source) => source.path)])),
      new Map(written.map(({ prompt, notePath }) => [prompt, [notePath]])),
    );
  },
);
