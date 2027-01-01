import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { unlinkSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { AgentService } from '../src/agents/service';
import { runAntigravity } from '../src/agents/antigravity';
import { YourAiService } from '../src/host/you';
import { latestConversation } from './fixtures/conversations';
import type { AgentEvent, AgentId, StartRun } from '../src/domain/types';
import { classify } from '../src/domain/scopes';
import { AuthorshipStore } from '../src/knowledge/authorship';
import { addNoteComment } from '../src/host/comments';
import { withRequests } from '../src/domain/conversation';
import { ModelCatalog, parseAntigravityModels } from '../src/agents/models';
import { hostArguments } from '../src/domain/host-requests';

const fixtureOptions = {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
  timeout: 25000,
};
async function setup(t: any) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori harness fixture '));
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  const old = process.env.PATH;
  process.env.PATH = bin + path.delimiter + old;
  t.after(async () => {
    process.env.PATH = old;
    await rm(base, { recursive: true, force: true });
  });
  for (const id of ['agy', 'codex'])
    await writeFile(
      path.join(bin, id),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run(${JSON.stringify(id)}));\n`,
      { mode: 0o700 },
    );
  const root = path.join(base, 'KB 日本語');
  await mkdir(root);
  await writeFile(path.join(root, 'note.md'), '# Fixture\n');
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const space = await files.register(root, 'Fixture', 'personal');
  const calls = async () =>
    (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  const execute = async (
    agent: AgentId,
    prompt: string,
    cancel = false,
    extra: Partial<StartRun> = {},
  ) => {
    const events: AgentEvent[] = [];
    let end!: () => void;
    const done = new Promise<void>((resolve) => {
      end = resolve;
    });
    const service = new AgentService(files, (event) => {
      events.push(event);
      if (event.type === 'permission' || event.type === 'question')
        void service.respond(event.requestId!, event.type !== 'permission', {
          [event.questions?.[0].id ?? '']: event.questions?.[0].multiple
            ? ['Choice', 'Second']
            : 'Choice',
        });
      if (cancel && event.type === 'tool') void service.cancel();
      if (event.type === 'done') end();
    });
    t.after(() => service.cancel());
    service.start({ scopeId: space.scopeId, agent, prompt, ...extra });
    await done;
    assert.equal(service.busy(space.scopeId), false);
    return { events, service };
  };
  return { base, root, space, files, calls, execute };
}
test(
  'A Codex run that fails, is stopped or crashes ends so and frees the conversation (protocol fixture)',
  fixtureOptions,
  async (t) => {
    // The Antigravity CLI's three bad ends are in the test of its whole protocol, below.
    const { execute } = await setup(t);
    assert.equal((await execute('codex', 'fail')).events.at(-1)?.outcome, 'failed');
    assert.equal((await execute('codex', 'hold', true)).events.at(-1)?.outcome, 'cancelled');
    assert.equal((await execute('codex', 'crash')).events.at(-1)?.outcome, 'failed');
  },
);
test(
  'What the person denies or answers reaches Codex as such, and the record says what was decided (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { space, calls, execute } = await setup(t);
    const { events, service } = await execute('codex', 'dialog');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    assert.ok(events.some((e) => e.type === 'permission'));
    assert.ok(events.some((e) => e.type === 'question'));
    assert.deepEqual((await calls()).find((c: any) => c.type === 'approval').result, {
      decision: 'decline',
    });
    assert.deepEqual((await calls()).find((c: any) => c.type === 'answer').result, {
      answers: { answer: { answers: ['Choice'] } },
    });
    // Answered as soon as they were asked, the requests are still kept with what was decided.
    assert.deepEqual(
      (await service.conversation(space.scopeId, 'codex')).events
        .filter((e) => e.decision)
        .map((e) => [e.type, e.decision, e.target]),
      [
        ['status', 'denied', 'rm -rf data'],
        ['status', 'answered', 'Choice'],
      ],
    );
    // A line separator inside a reply does not end its record.
    assert.deepEqual(
      events.filter((e) => e.type === 'text').map((e) => e.text),
      ['日本語\u2028の応答'],
    );
  },
);
test(
  "Two conversations of one vault run at once, each waiting only for its own queue's run",
  fixtureOptions,
  async (t) => {
    const { space, files } = await setup(t);
    const events: AgentEvent[] = [];
    const ends = new Map<string, () => void>();
    const ended = (runId: string) =>
      events.some((event) => event.runId === runId && event.type === 'done')
        ? Promise.resolve()
        : new Promise<void>((resolve) => ends.set(runId, resolve));
    const service = new AgentService(files, (event) => {
      events.push(event);
      if (event.type === 'done') ends.get(event.runId)?.();
    });
    t.after(() => service.cancel());
    const input = { scopeId: space.scopeId, agent: 'antigravity' as const };
    const first = service.createConversation(space.scopeId, 'antigravity');
    const second = service.createConversation(space.scopeId, 'antigravity');
    const holding = await service.startAccepted({
      ...input,
      prompt: 'hold',
      conversationId: first,
    });
    // The second conversation runs to its end while the first one works.
    const beside = await service.startAccepted({
      ...input,
      prompt: 'beside it',
      conversationId: second,
    });
    await ended(beside);
    assert.equal(events.find((e) => e.runId === beside && e.type === 'done')?.outcome, 'completed');
    assert.equal(
      (await service.conversation(space.scopeId, 'antigravity', first)).activeRunId,
      holding,
    );
    // A queue waits for its own conversation's run, not for another's.
    await service.queueMessage({ ...input, prompt: 'afterwards', conversationId: first });
    assert.equal(await service.startNextQueued(space.scopeId, second), null);
    assert.equal(await service.startNextQueued(space.scopeId), null);
    await service.queueMessage({ ...input, prompt: 'second again', conversationId: second });
    const next = await service.startNextQueued(space.scopeId);
    assert.ok(next, "the idle conversation's queue starts while the other runs");
    await ended(next);
    // Stopping one conversation leaves the space's other runs alone.
    await service.cancel(space.scopeId, first);
    assert.equal(
      events.find((e) => e.runId === holding && e.type === 'done')?.outcome,
      'cancelled',
    );
    // What waits behind a stopped run does not follow it: only the person lets it go on.
    const following = (id: string) =>
      service.startNextQueued(space.scopeId, id, undefined, undefined, true);
    assert.equal(await following(first), null);
    const resumed = await service.startNextQueued(space.scopeId, first);
    assert.ok(resumed);
    await ended(resumed);
    // Behind a run that completed it goes on by itself.
    await service.queueMessage({ ...input, prompt: 'in turn', conversationId: first });
    const followed = await following(first);
    assert.ok(followed);
    await ended(followed);
    assert.equal(service.busy(space.scopeId), false);
    const words = async (id: string) =>
      (await service.conversation(space.scopeId, 'antigravity', id)).events
        .filter((event) => event.role === 'user')
        .map((event) => event.text);
    assert.deepEqual(await words(first), ['hold', 'afterwards', 'in turn']);
    assert.deepEqual(await words(second), ['beside it', 'second again']);
  },
);

test(
  'An Antigravity CLI whose session cannot be saved is stopped, and its run says why',
  fixtureOptions,
  async (t) => {
    const { root } = await setup(t);
    let cli!: ChildProcess;
    await assert.rejects(
      runAntigravity({
        cwd: root,
        prompt: 'hold',
        signal: t.signal,
        child(child) {
          cli = child;
          t.after(() => {
            child.kill();
          });
        },
        event() {},
        async saveSession() {
          throw Error('Cannot save the session');
        },
      }),
      /Cannot save the session/,
    );
    // It was told to work until stopped.
    assert.equal(cli.signalCode, 'SIGTERM');
  },
);

test(
  'An instruction whose conversation cannot be written is refused with the reason, and no CLI starts',
  fixtureOptions,
  async (t) => {
    const { files, space, calls } = await setup(t);
    const input = { scopeId: space.scopeId, agent: 'codex' as const, prompt: 'write: note.md' };
    // A file stands where the conversations go.
    const sessions = path.join(files.dataDir, 'sessions');
    await writeFile(sessions, 'not a folder');
    const service = new AgentService(files, () => {});
    t.after(() => service.cancel());
    await assert.rejects(service.startAccepted(input), /sessions/);
    await assert.rejects(calls(), { code: 'ENOENT' }, 'Codex was started');
    assert.equal(service.anyBusy, false);
    assert.equal(await readFile(sessions, 'utf8'), 'not a folder');
    // Once the folder can be made, the same instruction runs.
    await rm(sessions);
    let ended!: (event: AgentEvent) => void;
    const done = new Promise<AgentEvent>((resolve) => (ended = resolve));
    const again = new AgentService(files, (event) => event.type === 'done' && ended(event));
    t.after(() => again.cancel());
    await again.startAccepted(input);
    assert.equal((await done).outcome, 'completed');
    assert.equal((await calls()).filter((call) => call.type === 'prompt').length, 1);
  },
);

test(
  'Losing one history stops only its run and sessions still flushes',
  fixtureOptions,
  async (t) => {
    const { files, space, execute } = await setup(t);
    // Resume an existing session so the next write is the buffered tool event.
    const first = await execute('antigravity', 'start');
    const broken = first.events.at(-1)!.conversationId!;
    const events: AgentEvent[] = [];
    let end!: () => void;
    const finished = new Promise<void>((resolve) => {
      end = resolve;
    });
    const service = new AgentService(files, (event) => {
      events.push(event);
      if (event.conversationId !== broken) return;
      if (event.type === 'tool' && !removed) {
        removed = true;
        unlinkSync(path.join(folder, `${broken}.jsonl`));
      }
      if (event.type === 'done') end();
    });
    t.after(() => service.cancel());
    const folder = await service.sessions();
    const { scopeId } = space;
    const good = service.createConversation(scopeId, 'antigravity');
    let removed = false;
    const input = { scopeId, agent: 'antigravity' as const, prompt: 'hold' };
    const running = await service.startAccepted({ ...input, conversationId: good });
    const stopped = await service.startAccepted({ ...input, conversationId: broken });
    await finished;
    assert.equal(removed, true);
    assert.ok(events.some((e) => e.runId === stopped && e.type === 'error'));
    assert.equal(events.find((e) => e.runId === stopped && e.type === 'done')?.outcome, 'failed');
    assert.equal(await service.sessions(), folder);
    assert.equal((await service.conversation(scopeId, 'antigravity', good)).activeRunId, running);
    assert.ok(
      !events.some((e) => e.runId === running && (e.type === 'error' || e.type === 'done')),
    );
    await service.cancel();
    await service.flush();
  },
);

test(
  'A queued instruction is sent once however many windows ask, and never while its record is damaged',
  fixtureOptions,
  async (t) => {
    const { space, files, calls } = await setup(t);
    let completed!: () => void;
    const done = new Promise<void>((resolve) => {
      completed = resolve;
    });
    const service = new AgentService(files, (event) => {
      if (event.type === 'done' && event.outcome === 'completed') completed();
    });
    t.after(() => service.cancel());
    const input = {
      scopeId: space.scopeId,
      agent: 'antigravity' as const,
      prompt: 'queued instruction',
      notePath: 'note.md',
    };
    await service.queueMessage(input);
    await service.queueMessage({ ...input, prompt: 'keep pending' });
    const starts = await Promise.allSettled([
      service.startNextQueued(space.scopeId),
      service.startNextQueued(space.scopeId),
    ]);
    assert.equal(
      starts.filter((result) => result.status === 'fulfilled' && result.value).length,
      1,
    );
    // Two windows asking at once: the one that comes second finds it started, not an error.
    assert.ok(starts.every((result) => result.status === 'fulfilled'));
    await done;
    assert.equal((await calls()).filter((call: any) => call.type === 'prompt').length, 1);
    const { id, queued } = await service.conversation(space.scopeId, 'antigravity');
    assert.deepEqual(
      queued.map((item) => item.prompt),
      ['keep pending'],
    );
    await service.flush();
    const state = path.join(files.dataDir, 'conversation-state', `${id}.json`);
    assert.match(await readFile(state, 'utf8'), /keep pending/);
    await writeFile(state, '{broken');
    const damaged = new AgentService(files, () => {});
    await assert.rejects(damaged.startAccepted({ ...input, conversationId: id }), /送信待ちの記録/);
    await damaged.cancel();
    assert.equal((await calls()).filter((call: any) => call.type === 'prompt').length, 1);
    assert.equal(await readFile(state, 'utf8'), '{broken');
  },
);

test(
  'A chosen skill reaches the harness ahead of the request, and an undeclared one stops the run',
  fixtureOptions,
  async (t) => {
    const { root, space, calls, execute } = await setup(t);
    await mkdir(path.join(root, '.agents', 'skills', 'distill'), { recursive: true });
    await writeFile(
      path.join(root, '.agents', 'skills', 'distill', 'SKILL.md'),
      '---\nname: distill\ndescription: Files yesterday.\n---\n\nOnly ever append.\n',
    );

    const run = await execute('antigravity', 'sort out yesterday', false, {
      skill: 'distill',
      notePath: 'note.md',
      sources: [{ scopeId: space.scopeId, path: 'note.md' }],
    });
    assert.equal(run.events.at(-1)?.outcome, 'completed', JSON.stringify(run.events));
    assert.ok(
      run.events.some((e) => e.type === 'status' && e.text.includes('distill')),
      'the conversation records which skill ran',
    );
    const sent = (await calls()).find((call: any) => call.type === 'prompt').message as string;
    assert.ok(sent.includes('Only ever append.'), 'the instructions are delivered');
    assert.ok(
      sent.indexOf('Only ever append.') < sent.indexOf('sort out yesterday'),
      'the request stays last',
    );
    assert.ok(
      sent.indexOf('Explicitly selected source observations') < sent.indexOf('sort out yesterday'),
      'selected-source context also precedes the user request',
    );
    assert.ok(sent.endsWith('sort out yesterday'), 'nothing follows the user request');

    const refused = await execute('antigravity', 'sort out yesterday', false, { skill: 'promote' });
    assert.equal(refused.events.at(-1)?.outcome, 'failed');
    assert.ok(refused.events.some((e) => e.type === 'error' && e.text.includes('promote')));
  },
);

test(
  "The person's lines reach the request only when the person asks",
  fixtureOptions,
  async (t) => {
    const { root, space, files, calls, execute } = await setup(t);
    const text = '# Fixture\n\nAn agent paragraph.\nMy own sentence.\n';
    await writeFile(path.join(root, 'note.md'), text);
    await new AuthorshipStore(files.dataDir).observe(
      { scopeId: space.scopeId, path: 'note.md' },
      text,
      '# Fixture\n\nAn agent paragraph.\n',
    );
    const sent = async (extra: Partial<StartRun>) => {
      const run = await execute('antigravity', 'tidy the note', false, {
        notePath: 'note.md',
        ...extra,
      });
      assert.equal(run.events.at(-1)?.outcome, 'completed', JSON.stringify(run.events));
      return (await calls()).filter((call: any) => call.type === 'prompt').at(-1).message as string;
    };
    assert.ok(!(await sent({})).includes('wrote or revised'), 'not on every turn');
    const asked = await sent({ personLines: true });
    assert.ok(asked.includes('wrote or revised lines 4 of that note'), asked);
    assert.ok(asked.endsWith('tidy the note'), 'the request stays last');
  },
);

test(
  "A vault agent is given its note's comments, and otherwise where the vault keeps them",
  fixtureOptions,
  async (t) => {
    const { root, space, files, calls, execute } = await setup(t);
    await writeFile(path.join(root, 'other.md'), '# Other\n');
    const sent = async (extra: Partial<StartRun>) => {
      const run = await execute('antigravity', 'address the comments', false, extra);
      assert.equal(run.events.at(-1)?.outcome, 'completed', JSON.stringify(run.events));
      return (await calls()).filter((call: any) => call.type === 'prompt').at(-1).message as string;
    };
    await addNoteComment(
      files,
      { userEmail: async () => 'alice@example.com' },
      space.scopeId,
      'note.md',
      {
        body: 'Say what the fixture is for.',
        quote: 'Fixture',
        line: 1,
      },
    );
    const onNote = await sent({ notePath: 'note.md' });
    assert.ok(onNote.includes('".irori/comments/note.md.json"'), onNote);
    assert.ok(
      onNote.includes('- line 1, on "Fixture" (human:alice): Say what the fixture is for.'),
      onNote,
    );
    assert.ok(onNote.endsWith('address the comments'), 'the request stays last');
    const elsewhere = await sent({ notePath: 'other.md' });
    assert.ok(elsewhere.includes('This vault has 1 comment from people on 1 file'), elsewhere);
    assert.ok(!elsewhere.includes('Say what the fixture is for.'), elsewhere);
  },
);

// Claude Code played without a model: it answers one request and ends, and notes in the
// vault that the skills it is given were there while it ran.
const claudeStandIn = `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.300 (Claude Code)'); process.exit(0); }
const fs = require('node:fs');
const path = require('node:path');
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
const lines = require('node:readline').createInterface({input:process.stdin});
lines.on('line', line => {
  const message = JSON.parse(line);
  if (message.type === 'control_request')
    send({type:'control_response',response:{subtype:'success',request_id:message.request_id,response:{}}});
  if (message.type !== 'user') return;
  const given = process.argv.filter((_, i, all) => all[i - 1] === '--add-dir')
    .map(dir => path.join(dir, '.claude', 'skills')).filter(dir => fs.existsSync(dir));
  fs.writeFileSync('claude-given.json', JSON.stringify(given.flatMap(dir => fs.readdirSync(dir))));
  send({type:'system',subtype:'init',session_id:'fixture-session'});
  send({type:'result',subtype:'success',result:'done',is_error:false,session_id:'fixture-session',duration_ms:1,duration_api_ms:0,num_turns:1,total_cost_usd:0,usage:{},modelUsage:{},permission_denials:[]});
});
lines.on('close', () => process.exit(0));
`;

test('Running a CLI adds no agent configuration to the vault', fixtureOptions, async (t) => {
  const { base, root, space, execute } = await setup(t);
  await writeFile(path.join(base, 'bin', 'claude'), claudeStandIn, { mode: 0o700 });
  // A skill Claude Code does not find itself: irori links it, in its own data.
  const skill = path.join(root, '.agents', 'skills', 'distill');
  await mkdir(skill, { recursive: true });
  await writeFile(
    path.join(skill, 'SKILL.md'),
    '---\nname: distill\ndescription: Files yesterday.\n---\n\nOnly ever append.\n',
  );
  // irori reads the Schema layer and never writes it: it looks the same after a turn.
  const schema = async () =>
    (await readdir(root, { recursive: true }))
      .filter((entry) => classify(space, entry) === 'schema')
      .sort();
  const before = await schema();
  assert.deepEqual(
    before.filter((entry) => !entry.includes(path.sep)),
    ['.agents', '.gitignore', '.irori'],
    'registration writes its own scope metadata and ignores contents',
  );
  for (const agent of ['antigravity', 'codex', 'claude'] as const) {
    const run = await execute(agent, 'ordinary request');
    assert.equal(run.events.at(-1)?.outcome, 'completed', JSON.stringify(run.events));
    assert.deepEqual(await schema(), before, `${agent} left the schema layer unchanged`);
  }
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'claude-given.json'), 'utf8')), [
    'distill',
  ]);
});

test(
  'Two brains run at once, and a waiting request can be answered from a freshly read conversation',
  fixtureOptions,
  async (t) => {
    const { space, files } = await setup(t);
    const otherRoot = path.join(path.dirname(space.root), 'Other KB');
    await mkdir(otherRoot);
    const other = await files.register(otherRoot, 'Other', 'team');
    const ended = new Map<string, () => void>();
    const done = (scopeId: string) =>
      new Promise<void>((resolve) => {
        ended.set(scopeId, resolve);
      });
    const waiting = new Map<string, () => void>();
    const asked = (scopeId: string) =>
      new Promise<void>((resolve) => {
        waiting.set(scopeId, resolve);
      });
    const service = new AgentService(files, (event) => {
      if (event.type === 'permission' || event.type === 'question') waiting.get(event.scopeId!)?.();
      if (event.type === 'done') ended.get(event.scopeId!)?.();
    });
    t.after(() => service.cancel());
    const firstAsked = asked(space.scopeId);
    const secondAsked = asked(other.scopeId);
    const firstDone = done(space.scopeId);
    const secondDone = done(other.scopeId);
    await service.startAccepted({ scopeId: space.scopeId, agent: 'codex', prompt: 'dialog' });
    await service.startAccepted({ scopeId: other.scopeId, agent: 'codex', prompt: 'dialog' });
    await Promise.all([firstAsked, secondAsked]);
    assert.deepEqual(service.runningScopes().sort(), [space.scopeId, other.scopeId].sort());
    // The saved history keeps a request once it ends; the snapshot carries the live one.
    const read = await service.conversation(other.scopeId, 'codex');
    assert.equal(read.requests?.length, 1);
    assert.equal(
      read.events.some((event) => event.type === 'permission'),
      false,
    );
    const [request] = withRequests(read).filter((event) => event.requestId);
    assert.equal(request.requestId, read.requests![0].requestId);
    assert.equal(
      withRequests(read).filter((event) => event.text === request.text).length,
      1,
      'the status line is replaced, not repeated',
    );
    assert.deepEqual((await service.conversation(space.scopeId, 'codex')).requests?.length, 1);
    // Answering one brain leaves the other waiting.
    const input = asked(other.scopeId);
    service.respond(request.requestId!, false);
    await input;
    const next = (await service.conversation(other.scopeId, 'codex')).requests!;
    assert.equal(next.length, 1);
    assert.notEqual(next[0].requestId, request.requestId);
    service.respond(next[0].requestId!, true, { [next[0].questions?.[0].id ?? '']: 'Choice' });
    await secondDone;
    assert.equal(service.busy(other.scopeId), false);
    assert.equal(service.busy(space.scopeId), true);
    const answered = await service.conversation(other.scopeId, 'codex');
    assert.deepEqual(answered.requests, []);
    // Each request is kept with what was decided about what: the command, the answer.
    const decided = (events: { decision?: string; target?: string }[]) =>
      events.filter((event) => event.decision).map((event) => [event.decision, event.target]);
    assert.deepEqual(decided(answered.events), [
      ['denied', 'rm -rf data'],
      ['answered', 'Choice'],
    ]);
    await service.cancel(space.scopeId);
    await firstDone;
    // Stopped while it waited, a request is kept unanswered.
    assert.deepEqual(decided((await service.conversation(space.scopeId, 'codex')).events), [
      ['unanswered', 'rm -rf data'],
    ]);
  },
);

test(
  'The Antigravity CLI streams stream-json, saves and resumes its conversation, and passes model and access (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { root, space, files, calls, execute } = await setup(t);
    const agy = async () => (await calls()).filter((call: any) => call.kind === 'agy');
    const first = await execute('antigravity', 'ordinary request', false, { access: 'default' });
    assert.equal(first.events.at(-1)?.outcome, 'completed', JSON.stringify(first.events));
    assert.equal(
      first.events
        .filter((e) => e.type === 'text')
        .map((e) => e.text)
        .join(''),
      '日本語\u2028の応答',
      "deltas stream, a sub-agent's words stay out, and the final text is not repeated",
    );
    assert.deepEqual(
      first.events.filter((e) => e.type === 'tool').map((e) => e.text),
      ['view_file', 'view_file'],
    );
    assert.match(await readFile(path.join(root, 'note.md'), 'utf8'), /Fixture Antigravity edit/);
    // The prompt travels on stdin as one `user` event, never on the command line.
    const [call] = await agy();
    assert.equal(call.event, 'user');
    assert.ok(call.prompt.endsWith('\n\nordinary request'), call.prompt);
    assert.deepEqual(call.args, [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--add-dir',
      space.root,
      '--mode',
      'accept-edits',
    ]);
    const saved = async () =>
      (await latestConversation(files.dataDir, space.scopeId, 'antigravity')).native?.handle;
    assert.equal(await saved(), '273b9d3e-dcbe-4711-baae-0c363553bce7');

    const full = await execute('antigravity', 'final only', false, {
      access: 'full-access',
      model: 'gemini-3.8-flash-high',
      // The model names its level: none is passed.
      effort: 'high',
    });
    assert.equal(full.events.at(-1)?.outcome, 'completed', JSON.stringify(full.events));
    // A new access mode starts a new conversation; the model and the skip flag are passed.
    assert.deepEqual((await agy()).at(-1).args.slice(7), [
      '--model',
      'gemini-3.8-flash-high',
      '--dangerously-skip-permissions',
    ]);
    assert.deepEqual(
      full.events.filter((e) => e.type === 'text').map((e) => e.text),
      ['日本語\u2028の応答'],
      'the final text stands in when no delta carried it',
    );
    const resumed = await execute('antigravity', 'denied', false, { access: 'full-access' });
    assert.equal(resumed.events.at(-1)?.outcome, 'completed', JSON.stringify(resumed.events));
    assert.deepEqual((await agy()).at(-1).args.slice(7), [
      '--dangerously-skip-permissions',
      '--conversation',
      '273b9d3e-dcbe-4711-baae-0c363553bce7',
    ]);
    assert.ok(
      resumed.events.some((e) => e.type === 'status' && e.text.includes('RunCommand')),
      'what it was not allowed to do is said',
    );
    // The command it was not allowed to run is a failed step, the file it read is not,
    // and the saved conversation keeps which one failed.
    const ended = (events: AgentEvent[]) =>
      events.filter((e) => e.type === 'tool' && e.result).map((e) => [e.text, e.outcome]);
    assert.deepEqual(ended(resumed.events), [
      ['view_file', undefined],
      ['run_command', 'failed'],
    ]);
    const kept = (await resumed.service.conversation(space.scopeId, 'antigravity')).events;
    assert.deepEqual(
      ended(kept.filter((e) => e.runId === resumed.events[0].runId)),
      ended(resumed.events),
    );

    // A sub-agent's launch is a call naming the sub-agents, though it has no `tool_info`.
    const launched = (
      await execute('antigravity', 'subagent', false, { access: 'full-access' })
    ).events.filter((e) => e.type === 'tool' && e.text === 'invoke_subagent');
    assert.deepEqual(
      launched.map((e) => [e.call, !!e.result, JSON.parse(e.details!).subagents[0].role]),
      [
        ['step-2', false, 'Note Reader'],
        ['step-2', true, 'Note Reader'],
      ],
    );
    assert.equal(
      (await execute('antigravity', 'fail', false, { access: 'full-access' })).events.at(-1)
        ?.outcome,
      'failed',
    );
    assert.equal(await saved(), '273b9d3e-dcbe-4711-baae-0c363553bce7');
    const crashed = await execute('antigravity', 'crash', false, { access: 'full-access' });
    assert.equal(crashed.events.at(-1)?.outcome, 'failed');
    assert.ok(
      crashed.events.some(
        (e) => e.type === 'error' && /without a result|結果を返さず/.test(e.text),
      ),
    );
    assert.equal(await saved(), undefined, 'a resume failing before any work sets it aside');
    const held = await execute('antigravity', 'hold', true, { access: 'full-access' });
    assert.equal(held.events.at(-1)?.outcome, 'cancelled');
    await writeFile(path.join(root, 'fail-resume'), 'fixture');
    const lost = await execute('antigravity', 'again', false, { access: 'full-access' });
    assert.equal(lost.events.at(-1)?.outcome, 'failed');
    assert.ok(lost.events.some((e) => e.type === 'error' && e.text.includes('not found')));
    // Without an earlier interactive sign-in, the run says how to sign in.
    const signIn = await execute('antigravity', 'sign in', false, { access: 'full-access' });
    assert.equal(signIn.events.at(-1)?.outcome, 'failed');
    assert.ok(signIn.events.some((e) => e.type === 'error' && /`agy`/.test(e.text)));
  },
);

test('Model lists are read from each installed CLI once per version', fixtureOptions, async (t) => {
  await setup(t);
  const catalog = new ModelCatalog();
  assert.equal(hostArguments.agentModels.safeParse(['antigravity']).success, true);
  assert.equal(hostArguments.agentModels.safeParse(['gpt']).success, false);
  // `agy models` prints `<model>\t<label>`; each model names its own level.
  assert.deepEqual(await catalog.models('antigravity'), {
    models: [
      { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    ],
    custom: false,
  });
  assert.deepEqual(
    parseAntigravityModels('Fetching available models...\nbad id!\tx\na\t\na\tAgain\n'),
    [{ id: 'a', label: 'a' }],
  );
  let reads = 0;
  const counted = new ModelCatalog(async () => {
    reads++;
    return [{ id: 'm', label: 'M' }];
  });
  await counted.models('antigravity');
  await counted.models('antigravity');
  assert.equal(reads, 1, 'kept for the same CLI version');
  // A stand-in answers `claude --version`, so the check does not depend on Claude Code being installed.
  const bin = process.env.PATH!.split(path.delimiter)[0];
  await writeFile(
    path.join(bin, 'claude'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('claude'));\n`,
    { mode: 0o700 },
  );
  const failing = new ModelCatalog(async () => {
    throw Error('unreachable');
  });
  const failed = await failing.models('claude');
  assert.equal(failed.custom, true);
  assert.match(failed.error!, /unreachable/);
  assert.ok(
    failed.models.some((model) => model.id === 'sonnet'),
    'Claude Code aliases stand in',
  );
});

test(
  'Each account of a CLI has a model list of its own, read again once that account changed',
  fixtureOptions,
  async (t) => {
    await setup(t);
    const asked: (string | undefined)[] = [];
    const catalog = new ModelCatalog(async (_agent, env) => {
      asked.push(env?.CODEX_HOME);
      return [{ id: env?.CODEX_HOME ? 'work-model' : 'own-model', label: 'M' }];
    });
    const work = {
      id: '6f1c2a3e-58a1-4f0e-9a51-1d0f3f7f1c11',
      env: { CODEX_HOME: '/accounts/work' },
    };
    assert.equal((await catalog.models('antigravity')).models[0].id, 'own-model');
    assert.equal((await catalog.models('antigravity', work)).models[0].id, 'work-model');
    await catalog.models('antigravity', work);
    assert.deepEqual(asked, [undefined, '/accounts/work']);
    assert.equal(catalog.known('antigravity')?.models[0].id, 'own-model');
    assert.equal(catalog.known('antigravity', work.id)?.models[0].id, 'work-model');
    // Signed in to or out of, an account's list is asked for again; the others' are kept.
    // Its last list is not known meanwhile: it may be another person's by now.
    catalog.forget('antigravity', work.id);
    assert.equal(catalog.known('antigravity', work.id), undefined);
    assert.equal(catalog.known('antigravity')?.models[0].id, 'own-model');
    await catalog.models('antigravity', work);
    assert.equal(catalog.known('antigravity', work.id)?.models[0].id, 'work-model');
    await catalog.models('antigravity');
    assert.deepEqual(asked, [undefined, '/accounts/work', '/accounts/work']);
    catalog.forget('antigravity');
    await catalog.models('antigravity');
    await catalog.models('antigravity', work);
    assert.deepEqual(asked, [undefined, '/accounts/work', '/accounts/work', undefined]);
  },
);

test(
  'a run leaves its conversation in ~/irori/sessions, and nowhere else (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { space, files } = await setup(t);
    const home = path.join(files.dataDir, '..', 'home');
    const you = new YourAiService(files.dataDir, home);
    const agent = 'codex';
    let end!: () => void;
    const done = new Promise<void>((resolve) => (end = resolve));
    const service = new AgentService(
      files,
      (event) => event.type === 'done' && end(),
      undefined,
      undefined,
      you,
    );
    t.after(() => service.cancel());
    service.start({ scopeId: space.scopeId, agent, prompt: 'ordinary request' });
    await done;
    const folder = path.join(home, 'irori', 'sessions');
    assert.equal(await service.sessions(), folder);
    // The conversation is kept there and nowhere else.
    assert.ok(!(await readdir(files.dataDir)).includes('conversations'));
    const conversation = await latestConversation(files.dataDir, space.scopeId, agent, folder);
    const [header, ...lines] = (
      await readFile(path.join(folder, `${conversation.meta!.id}.jsonl`), 'utf8')
    )
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(header.type, 'session');
    assert.equal(header.agent, agent);
    assert.ok(conversation.native?.handle, 'the CLI session id is kept');
    assert.equal(lines[0].role, 'user');
    assert.match(lines[0].text, /ordinary request/);
    assert.equal(lines.at(-1).type, 'done');
  },
);

test(
  'Codex is given a vault’s sub-agents written for Claude Code, while its run lasts (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { root, space, files, calls } = await setup(t);
    await mkdir(path.join(root, '.claude', 'agents'), { recursive: true });
    for (const [name, says] of [
      ['reviewer', 'Check every date.'],
      // The vault's own agent is the one that runs: it is not a sub-agent of itself.
      ['vault-agent', 'Tidy the vault.'],
    ])
      await writeFile(
        path.join(root, '.claude', 'agents', `${name}.md`),
        `---\nname: ${name}\ndescription: ${name} of the vault.\n---\n\n${says}\n`,
      );
    let working!: () => void;
    let ended!: (event: AgentEvent) => void;
    const atWork = new Promise<void>((resolve) => (working = resolve));
    const done = new Promise<AgentEvent>((resolve) => (ended = resolve));
    const service = new AgentService(files, (event) => {
      if (event.type === 'tool') working();
      if (event.type === 'done') {
        working();
        ended(event);
      }
    });
    t.after(() => service.cancel());
    service.start({ scopeId: space.scopeId, agent: 'codex', prompt: 'hold' });
    await atWork;
    const { params } = (await calls()).find((call) => call.method === 'thread/start');
    const roles = Object.entries(params.config).filter(([name]) => name.startsWith('agents.'));
    const file = params.config['agents.reviewer.config_file'];
    assert.deepEqual(Object.fromEntries(roles), {
      'agents.reviewer.description': 'reviewer of the vault.',
      'agents.reviewer.config_file': file,
    });
    // Codex reads the file when the sub-agent is called, so it is there as long as the run.
    assert.match(await readFile(file, 'utf8'), /Check every date\./);
    await service.cancel();
    assert.equal((await done).outcome, 'cancelled');
    await assert.rejects(readFile(file), { code: 'ENOENT' });
  },
);

test(
  'An Antigravity CLI that prints a line without end is stopped, and its run ends saying so',
  fixtureOptions,
  async (t) => {
    const { base, root, execute } = await setup(t);
    // One byte over the 8 MiB a line may have, with no end to it; then it works on.
    await writeFile(
      path.join(base, 'bin', 'agy'),
      `#!/usr/bin/env node
require('node:fs').writeFileSync('pid', String(process.pid));
process.stdout.write('{"event":"init","text":"'.padEnd(8 * 1024 * 1024 + 1, 'x'));
setInterval(() => {}, 1000);
`,
      { mode: 0o700 },
    );
    const { events } = await execute('antigravity', 'Tidy the note');
    assert.equal(events.at(-1)?.outcome, 'failed', JSON.stringify(events.slice(-3)));
    assert.ok(
      events.some((event) => event.type === 'error' && /exceeds limit/.test(event.text)),
      JSON.stringify(events),
    );
    const pid = Number(await readFile(path.join(root, 'pid'), 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  },
);
