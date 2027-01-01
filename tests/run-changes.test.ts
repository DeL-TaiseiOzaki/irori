import './fixtures/own-git-config';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { GitProcess } from '../src/git/process';
import { KnowledgeStore } from '../src/knowledge/store';
import { RunWatch } from '../src/agents/run-changes';
import { changedFiles, stepEdits, type RunChange } from '../src/domain/run-changes';
import type { AgentEvent, StartRun } from '../src/domain/types';

async function folder(t: TestContext, git: boolean) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'irori changes ')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const write = async (name: string, text: string | Buffer) => {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  };
  const run = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
      cwd: root,
      stdio: 'pipe',
    });
  if (git) run('init', '-q');
  const commit = () => {
    run('add', '-A');
    run('commit', '-qm', 'x');
  };
  const open = (scratch?: string, skipped?: string[]) =>
    RunWatch.open([{ dir: root, scopeId: 'v', prefix: '' }], scratch, skipped);
  return { root, write, run, commit, open };
}
const summary = (changes: RunChange[]) =>
  changes.map((c) => [c.path, c.kind, c.added, c.removed] as const);

test('Git tells what differs from how the run found it, commits of its own included', async (t) => {
  const { root, write, commit, open } = await folder(t, true);
  await write('kept.md', 'one\ntwo\n');
  await write('gone.md', 'bye\n');
  await write('edited.md', 'a\nb\nc\n');
  await write('committed.md', 'old\n');
  await write('.gitignore', 'ignored/\n');
  await write('ignored/before.log', 'x\n');
  commit();
  // The person's work in progress when the run starts.
  await write('kept.md', 'one\nmine\n');
  await write('untracked.md', 'mine\n');
  await write('draft.md', 'first\n');
  const watch = await open();

  await write('edited.md', 'a\nB\nc\nd\n');
  await write('draft.md', 'first\nsecond\n');
  await write('new/page.html', '<p>\n</p>\n');
  await write('committed.md', 'new\n');
  commit();
  await write('after.bin', Buffer.from([0, 1, 2]));
  await fs.rm(path.join(root, 'gone.md'));
  await write('.irori/scope.json', '{}');
  await write('ignored/made.log', 'y\n');
  const changes = await watch.changes();
  assert.deepEqual(summary(changes), [
    ['after.bin', 'added', undefined, undefined],
    ['committed.md', 'modified', 1, 1],
    ['draft.md', 'modified', 1, 0],
    ['edited.md', 'modified', 2, 1],
    ['gone.md', 'deleted', 0, 1],
    ['new/page.html', 'added', 2, 0],
  ]);
  assert.deepEqual(
    changes.find((c) => c.path === 'draft.md')!.diff!.map((row) => row.kind + row.text),
    [' first', '+second'],
  );
  assert.ok(changes.every((c) => c.scopeId === 'v'));
});

test("what another wrote meanwhile is not a run's, unless the run's own step names it", async (t) => {
  const { root, write, commit, open } = await folder(t, true);
  for (const name of ['mine.md', 'person.md', 'other.md', 'both.md']) await write(name, 'a\n');
  await write('sessions/log.jsonl', '{}\n');
  commit();
  const watch = await open(undefined, [path.join(root, 'sessions')]);
  for (const name of ['mine.md', 'person.md', 'other.md', 'both.md', 'sessions/log.jsonl'])
    await write(name, 'b\n');
  watch.foreign(path.join(root, 'person.md'));
  watch.foreign(path.join(root, 'other.md'));
  watch.foreign(path.join(root, 'both.md'));
  watch.name({ path: path.join(root, 'both.md') });
  assert.deepEqual(
    (await watch.changes()).map((c) => c.path),
    ['both.md', 'mine.md'],
  );
});

test('while another run works in the folder, only what a run names is listed', async (t) => {
  const { root, write, commit, open } = await folder(t, true);
  await write('named.md', 'a\n');
  await write('reverted.md', 'a\n');
  commit();
  const watch = await open();
  const other = await open();
  assert.ok(watch.overlaps(other));
  watch.crowded = true;
  await write('named.md', 'a\nb\n');
  await write('unnamed.md', 'who wrote this\n');
  watch.name({ path: path.join(root, 'named.md') });
  // Edited and then put back: nothing of it changed.
  watch.name({ path: path.join(root, 'reverted.md') });
  assert.deepEqual(summary(await watch.changes()), [['named.md', 'modified', 1, 0]]);
});

test(
  'a run whose folder Git is slow to compare, or finds too much changed in, starts all the same and lists what its steps name',
  { timeout: 120_000 },
  async (t) => {
    // Time passes only as the test lets it.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    for (const { says, changed, slow, compared } of [
      { says: 'as much changed as is compared', changed: 2000, compared: true },
      { says: 'one file more', changed: 2001 },
      { says: 'a Git that does not answer', changed: 0, slow: true },
    ]) {
      const { root, write, commit, open } = await folder(t, true);
      await write('named.md', 'a\n');
      await write('unnamed.md', 'a\n');
      commit();
      await fs.mkdir(path.join(root, 'before'));
      for (let index = 0; index < changed; index++)
        await fs.writeFile(path.join(root, 'before', `${index}.md`), '');
      let answer = () => {};
      if (slow) {
        const run = GitProcess.prototype.run;
        const asked = new Promise<void>((resolve) => {
          t.mock.method(
            GitProcess.prototype,
            'run',
            async function (this: GitProcess, ...input: Parameters<GitProcess['run']>) {
              if (input[1][0] !== 'status') return run.call(this, ...input);
              await new Promise<void>((release) => {
                answer = release;
                resolve();
              });
              throw Error('Too late');
            },
          );
        });
        void asked.then(() => t.mock.timers.tick(3000));
      }
      const watch = await open();
      answer();
      t.mock.restoreAll();
      await write('named.md', 'a\nb\n');
      await write('unnamed.md', 'a\nb\n');
      watch.name({ path: path.join(root, 'named.md'), added: 1, removed: 0 });
      assert.deepEqual(
        (await watch.changes()).map((change) => change.path),
        compared ? ['named.md', 'unnamed.md'] : ['named.md'],
        says,
      );
    }
  },
);

test('in a work folder another session works in too, a run takes back only what its steps made', async (t) => {
  const { root, write } = await folder(t, false);
  const scratch = path.join(root, '.irori-sessions', 'one');
  await write('.irori-sessions/one/.gitignore', '*\n');
  const open = () => RunWatch.open([{ dir: root, scopeId: 'v', prefix: '' }], scratch);
  const watch = await open();
  const alone = await open();
  watch.shared = true;
  // A file's times are a few milliseconds coarser than the clock the run began by.
  await new Promise((done) => setTimeout(done, 20));
  // A command of the other session made these while both worked.
  await write('.irori-sessions/one/data.csv', 'a,b\n1,2\n');
  await write('.irori-sessions/one/theirs.md', 'theirs\n');
  // This run's steps changed one of them, and made a file of their own.
  await write('.irori-sessions/one/data.csv', 'a,b\n1,2\n3,4\n');
  await write('.irori-sessions/one/mine.md', 'mine\n');
  for (const one of [watch, alone]) {
    one.name({ path: path.join(scratch, 'data.csv'), added: 1, removed: 0 });
    one.name({ path: path.join(scratch, 'mine.md'), kind: 'added', added: 1, removed: 0 });
  }
  // What its steps name is listed, and no more: the other session's file is not its own.
  assert.deepEqual(
    (await watch.changes()).map((change) => change.path),
    ['.irori-sessions/one/data.csv', '.irori-sessions/one/mine.md'],
  );
  // Only the file a step made is one the run takes away again.
  const taken = (one: RunWatch) =>
    one.copies.filter((copy) => copy.before === undefined).map((copy) => copy.path);
  assert.deepEqual(taken(watch), ['.irori-sessions/one/mine.md']);
  // A run that has the folder to itself made all that is new in it.
  assert.deepEqual(
    (await alone.changes()).map((change) => change.path),
    [
      '.irori-sessions/one/data.csv',
      '.irori-sessions/one/mine.md',
      '.irori-sessions/one/theirs.md',
    ],
  );
  assert.deepEqual(taken(alone).sort(), [
    '.irori-sessions/one/data.csv',
    '.irori-sessions/one/mine.md',
    '.irori-sessions/one/theirs.md',
  ]);
});

test('without Git, and for the temporary folder, the steps and the files tell', async (t) => {
  const { root, write } = await folder(t, false);
  const scratch = path.join(root, '.irori-sessions', 'one');
  await write('.irori-sessions/one/.gitignore', '*\n');
  await write('.irori-sessions/one/old.txt', 'old\n');
  await write('note.md', 'a\n');
  const watch = await RunWatch.open([{ dir: root, scopeId: 'v', prefix: '' }], scratch);
  await write('note.md', 'a\nb\n');
  await write('silent.md', 'not named\n');
  await write('.irori-sessions/one/chart.html', '<p>\n');
  watch.name({ path: path.join(root, 'note.md'), added: 1, removed: 0 });
  watch.name({ path: path.join(root, 'failed.md') });
  watch.name({ path: path.join(root, 'removed.md'), kind: 'deleted' });
  watch.name({ path: path.join(os.tmpdir(), 'elsewhere.md') });
  assert.deepEqual(summary(await watch.changes()), [
    ['.irori-sessions/one/chart.html', 'added', 1, 0],
    ['note.md', 'modified', 1, 0],
    ['removed.md', 'deleted', undefined, undefined],
  ]);
});

const event = (agent: AgentEvent['agent'], text: string, details: unknown, more = {}) =>
  ({
    type: 'tool',
    agent,
    text,
    runId: 'r',
    details: typeof details === 'string' ? details : JSON.stringify(details),
    ...more,
  }) as AgentEvent;

test('a link a run makes is listed as a link, never by what it points at', async (t) => {
  const { root, write, commit, open } = await folder(t, true);
  const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'irori outside ')));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  await fs.writeFile(path.join(outside, 'key'), 'PRIVATE');
  await write('notes/key', 'mine\n');
  commit();
  const watch = await open();
  try {
    await fs.symlink(path.join(outside, 'key'), path.join(root, 'link.txt'));
  } catch {
    return t.skip('This system makes no links');
  }
  // A whole folder replaced by a link has files of the same names behind it.
  await fs.rm(path.join(root, 'notes'), { recursive: true });
  await fs.symlink(outside, path.join(root, 'notes'));
  const changes = await watch.changes();
  assert.ok(!JSON.stringify(changes).includes('PRIVATE'));
  assert.deepEqual(changes.find((change) => change.path === 'link.txt')?.diff, [
    { kind: '+', text: path.join(outside, 'key') },
  ]);
  assert.equal(changes.find((change) => change.path === 'notes/key')?.kind, 'deleted');
});

test('each CLI names the files its edits change, with the lines its words account for', () => {
  const ok = event('claude', 'Edit result', 'done', { result: true });
  assert.deepEqual(
    stepEdits(
      event('claude', 'Edit', { file_path: '/v/a.md', old_string: 'a\nb', new_string: 'a\nc\nd' }),
      ok,
    ),
    [{ path: '/v/a.md', added: 2, removed: 1 }],
  );
  assert.deepEqual(
    stepEdits(
      event('claude', 'Write', { file_path: '/v/new.md', content: '1\n2\n' }),
      event('claude', 'Write result', 'File created successfully at: /v/new.md', { result: true }),
    ),
    [{ path: '/v/new.md', kind: 'added', added: 2, removed: 0 }],
  );
  // What a Write replaced is not in its words.
  assert.deepEqual(
    stepEdits(event('claude', 'Write', { file_path: '/v/a.md', content: 'x' }), ok),
    [{ path: '/v/a.md' }],
  );
  assert.deepEqual(stepEdits(event('claude', 'Bash', { command: 'rm a' }), ok), []);
  assert.deepEqual(
    stepEdits(event('claude', 'Edit', { file_path: '/v/a.md' }), { ...ok, outcome: 'failed' }),
    [],
  );
  const patch = {
    type: 'fileChange',
    id: 'i1',
    status: 'completed',
    changes: [
      { path: '/v/a.md', kind: { type: 'update' }, diff: '@@ -1 +1,2 @@\n-a\n+b\n+c\n' },
      { path: '/v/new.md', kind: { type: 'add' }, diff: '1\n2\n' },
      { path: '/v/x.md', kind: { type: 'update', move_path: '/v/y.md' }, diff: '' },
    ],
  };
  const codex = event('codex', 'Edit', { type: 'fileChange', id: 'i1' });
  assert.deepEqual(stepEdits(codex, event('codex', 'Edit result', patch, { result: true })), [
    { path: '/v/a.md', added: 2, removed: 1 },
    { path: '/v/new.md', kind: 'added', added: 2, removed: 0 },
    { path: '/v/x.md', kind: 'deleted' },
    { path: '/v/y.md', kind: 'added' },
  ]);
  assert.deepEqual(
    stepEdits(
      codex,
      event('codex', 'Edit result', { ...patch, status: 'declined' }, { result: true }),
    ),
    [],
  );
  assert.deepEqual(
    stepEdits(
      event('antigravity', 'replace_file_content', {
        name: 'replace_file_content',
        parameters: { TargetFile: '/v/a.md', TargetContent: 'a', ReplacementContent: 'a\nb' },
      }),
      ok,
    ),
    [{ path: '/v/a.md', added: 1, removed: 0 }],
  );
});

test("a run's changed files are what its end lists, or what its edits name", () => {
  const step = (call: string, text: string, details: unknown, more: Partial<AgentEvent> = {}) =>
    ({ ...event('claude', text, details, more), agent: undefined, call }) as AgentEvent;
  const patch = { type: 'fileChange', id: 'i1', changes: [{ path: '/v/c.md' }] };
  const run = [
    step('1', 'Edit', { file_path: '/v/a.md', old_string: 'x', new_string: 'y' }),
    step('1', 'Edit result', 'done', { result: true }),
    step('2', 'Edit', { file_path: '/v/refused.md' }),
    step('2', 'Edit result', 'no such text', { result: true, outcome: 'failed' }),
    // Kept without its result, and only to its first part.
    step('3', 'Write', '{"file_path":"/v/b.md","content":"cut of'),
    step('4', 'Edit', { ...patch, status: 'inProgress' }),
    step('4', 'Edit result', { ...patch, status: 'completed' }, { result: true }),
    step('5', 'Edit', patch),
    step('5', 'Edit result', { ...patch, status: 'declined' }, { result: true }),
    step('6', 'write_to_file', { name: 'write_to_file', parameters: { TargetFile: '/v/d.md' } }),
    step('7', 'Read', { file_path: '/v/read.md' }),
  ];
  assert.deepEqual(changedFiles(run), ['/v/a.md', '/v/b.md', '/v/c.md', '/v/d.md']);
  const changes = [
    { scopeId: 'v', path: 'a.md', kind: 'modified' as const },
    { scopeId: 'v', path: 'made-by-a-command.md', kind: 'added' as const },
  ];
  assert.deepEqual(changedFiles([...run, { type: 'done', text: '', changes }]), [
    'v/a.md',
    'v/made-by-a-command.md',
  ]);
});

const posixOnly = {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
  timeout: 25000,
};

/** A vault in Git whose agent is the stand-in Codex, on a device of its own. */
async function agent(t: TestContext) {
  const { root, write, commit } = await folder(t, true);
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'irori changes run '));
  const bin = path.join(base, 'bin');
  await fs.mkdir(bin);
  const old = process.env.PATH;
  process.env.PATH = bin + path.delimiter + old;
  const stand = pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href;
  await fs.writeFile(
    path.join(bin, 'codex'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(stand)}).then(m=>m.run('codex'));\n`,
    { mode: 0o700 },
  );
  await write('second.md', '# Other note\n');
  await write('figure.png', Buffer.from([0, 1]));
  await write('.gitignore', 'fixture-requests.jsonl\n');
  commit();
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const { scopeId } = await files.register(root, 'Fixture', 'personal');
  const ends = new Map<string, (event: AgentEvent) => void>();
  const service = new AgentService(files, (event) => {
    if (event.type === 'done') ends.get(event.runId)?.(event);
  });
  t.after(async () => {
    process.env.PATH = old;
    await service.cancel();
    await fs.rm(base, { recursive: true, force: true });
  });
  /** Starts a run; `ended` is its last event. */
  const start = (prompt: string, more: Partial<StartRun> = {}) => {
    const runId = service.start({ scopeId, agent: 'codex', prompt, ...more });
    return { runId, ended: new Promise<AgentEvent>((resolve) => ends.set(runId, resolve)) };
  };
  const text = (name: string) => fs.readFile(path.join(root, name), 'utf8').catch(() => undefined);
  return { root, base, write, files, scopeId, service, start, text };
}

test(
  "a run's end, its conversation and its record list what it changed, and all of it can be taken back once no run works there",
  posixOnly,
  async (t) => {
    const { root, files, scopeId, service, start } = await agent(t);
    const run = start('make fixture', {
      notePath: 'second.md',
      sources: [
        { scopeId, path: 'second.md' },
        { scopeId, path: 'figure.png' },
      ],
    });
    const done = await run.ended;
    const changes = done.changes!;
    assert.deepEqual(
      changes.map((c) => c.path),
      ['a.md', 'b.md', 'c.md', 'd.md', 'plot.png', 'result.html', 'second.md', 'sub/a.md'],
    );
    assert.deepEqual(summary(changes.filter((c) => c.path === 'second.md')), [
      ['second.md', 'modified', 2, 0],
    ]);
    // The saved conversation keeps the list with its lines, the run's record without them.
    const saved = await service.conversation(scopeId, 'codex', done.conversationId!);
    assert.deepEqual(saved.events.at(-1)!.changes, changes);
    // The message keeps what it was about, and the conversation is found by it and by
    // what its run changed.
    assert.deepEqual(
      saved.events.find((event) => event.role === 'user')!.about!.map((f) => [f.kind, f.path]),
      [
        ['note', 'second.md'],
        ['source', 'figure.png'],
      ],
    );
    assert.deepEqual(saved.summary!.notes, [
      'second.md',
      'figure.png',
      ...changes.map((c) => c.path).filter((p) => p !== 'second.md'),
    ]);
    const [record] = (await new KnowledgeStore(files.dataDir, async () => '').history(scopeId))
      .runs;
    assert.deepEqual(record.changes, changes);
    // It is named by what the run was asked.
    assert.equal(record.request, 'make fixture');
    // All of it can be taken back, once no run works in the vault, and goes with the
    // conversation.
    const { runId, conversationId } = done;
    const stands = async () =>
      (await service.runFiles(scopeId, runId)).map((file) => [file.path, file.at]);
    assert.deepEqual(
      (await stands()).sort(),
      changes.map((change) => [change.path, 'after']),
    );
    const told: string[] = [];
    const put = (side: 'before' | 'after') =>
      service.putRunFiles(scopeId, runId, side, (scopeId) => told.push(scopeId));
    start('slow', { conversationId });
    await assert.rejects(put('before'), /実行が終わって|finishes/);
    await service.cancel();
    assert.deepEqual(told, []);
    await put('before');
    assert.deepEqual(told, [scopeId]);
    assert.equal(await fs.readFile(path.join(root, 'second.md'), 'utf8'), '# Other note\n');
    assert.equal(await fs.stat(path.join(root, 'result.html')).catch(() => 'none'), 'none');
    await service.deleteConversation(conversationId!);
    assert.deepEqual(await stands(), []);
  },
);

test(
  'a run that starts while another is taken back finds its files put back, and does not take them for its own',
  posixOnly,
  async (t) => {
    const { files, scopeId, service, start, text } = await agent(t);
    const first = start('make fixture');
    const made = (await first.ended).changes!;
    // Half of them are put back, and the rest wait.
    let release!: () => void;
    let halfway!: () => void;
    const [held, half] = [
      new Promise<void>((resolve) => (release = resolve)),
      new Promise<void>((resolve) => (halfway = resolve)),
    ];
    let puts = 0;
    const { inTurn } = files;
    t.mock.method(files, 'inTurn', async (change: () => Promise<unknown>) => {
      if (++puts === made.length / 2) {
        halfway();
        await held;
      }
      return inTurn.call(files, change);
    });
    const back = service.putRunFiles(scopeId, first.runId, 'before', () => {});
    await half;
    // The last a run asks before it looks at its folders is where the vault's work goes.
    const opened = t.mock.method(RunWatch, 'open');
    const asked = new Promise<void>((resolve) => {
      files.cloud = {
        resolve: async () => '',
        rootEntries: async () => undefined,
        workPlace: async () => void resolve(),
      };
    });
    const second = start('write: own.md');
    await asked;
    await new Promise((resolve) => setImmediate(resolve));
    // A run that did not wait looks now, and sees the half: it is let finish that.
    await opened.mock.calls[0]?.result;
    release();
    await back;
    const { changes } = await second.ended;
    assert.deepEqual(summary(changes!), [['own.md', 'added', 1, 0]]);
    await service.putRunFiles(scopeId, second.runId, 'before', () => {});
    assert.equal(await text('own.md'), undefined);
    assert.equal(await text('second.md'), '# Other note\n');
    for (const { path: name, kind } of made)
      if (kind === 'added') assert.equal(await text(name), undefined, name);
  },
);

test(
  'a note the person saves while a run works stays when the run is taken back',
  posixOnly,
  async (t) => {
    const { base, files, scopeId, service, start, text } = await agent(t);
    // The run writes two notes and works on until it is told to end.
    const go = path.join(base, 'go');
    const run = start(
      `run: echo run >> second.md; echo run > made.md; while [ ! -e "${go}" ]; do sleep 0.02; done`,
    );
    const end = Date.now() + 20_000;
    while ((await text('made.md')) !== 'run\n') {
      assert.ok(Date.now() < end, 'the run did not write');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const note = await files.read(scopeId, 'second.md');
    const saved = await files.save({ ...note, text: `${note.text}mine\n` });
    service.personSaved(saved.scopeId, saved.path);
    await fs.writeFile(go, '');
    const { changes } = await run.ended;
    assert.deepEqual(summary(changes!), [['made.md', 'added', 1, 0]]);
    await service.putRunFiles(scopeId, run.runId, 'before', () => {});
    assert.equal(await text('made.md'), undefined);
    assert.equal(await text('second.md'), '# Other note\nrun\nmine\n');
  },
);

test(
  'of two runs at work in a vault each lists and takes back what it names, and leaves what the other wrote',
  posixOnly,
  async (t) => {
    const { root, base, scopeId, service, start, text } = await agent(t);
    // The first run writes by a command, which names no file, once the second is at work.
    const [begun, both, go] = ['begun', 'both', 'go'].map((name) => path.join(base, name));
    const wait = (file: string) => `until [ -e "${file}" ]; do sleep 0.02; done`;
    const until = async (there: () => Promise<unknown>) => {
      const end = Date.now() + 20_000;
      while (!(await there())) {
        assert.ok(Date.now() < end, 'the first run did not get there');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const conversation = () => ({ conversationId: service.createConversation(scopeId, 'codex') });
    const first = start(
      `run: : > "${begun}"; ${wait(both)}; echo first > by-command.md; ${wait(go)}`,
      conversation(),
    );
    await until(() => fs.stat(begun).catch(() => false));
    const { open } = RunWatch;
    t.mock.method(RunWatch, 'open', async (...input: Parameters<typeof open>) => {
      const watch = await open.apply(RunWatch, input);
      // The second run knows what it found: from here on the first one's words are new to it.
      await fs.writeFile(both, '');
      await until(async () => (await text('by-command.md')) === 'first\n');
      return watch;
    });
    const second = start('write: named.md', conversation());
    const own = (await second.ended).changes;
    await fs.writeFile(go, '');
    const { changes } = await first.ended;
    assert.deepEqual(summary(own!), [['named.md', 'added', 1, 0]]);
    // Whose a file no run names is cannot be told while both work: it is neither's.
    assert.deepEqual(changes ?? [], []);
    assert.deepEqual(await service.runFiles(scopeId, first.runId), []);

    await service.putRunFiles(scopeId, second.runId, 'before', () => {});
    assert.equal(await text('named.md'), undefined);
    assert.equal(await fs.readFile(path.join(root, 'by-command.md'), 'utf8'), 'first\n');
  },
);
