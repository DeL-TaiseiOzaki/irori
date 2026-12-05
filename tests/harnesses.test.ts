import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { AgentService } from '../src/agents/service';
import { YourAiService } from '../src/host/you';
import { latestConversation } from './fixtures/conversations';
import type { AgentEvent, AgentId, StartRun } from '../src/domain/types';
import { classify } from '../src/domain/scopes';
import { AuthorshipStore } from '../src/knowledge/authorship';
import { addNoteComment } from '../src/host/comments';
import { withRequests } from '../src/domain/conversation';
import {
  ModelCatalog,
  parseAntigravityModels,
  parseOpenCodeModels,
  parsePiModels,
} from '../src/agents/models';
import { piModelArgs } from '../src/agents/pi';
import { hostArguments } from '../src/domain/host-requests';
import { openCodeModel } from '../src/agents/opencode';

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
  for (const id of ['pi', 'opencode', 'hermes', 'agy'])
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
    if (cancel && agent === 'opencode') {
      for (
        let n = 0;
        n < 100 && !(await calls().catch(() => [])).some((c: any) => c.route?.endsWith('/message'));
        n++
      )
        await new Promise((r) => setTimeout(r, 10));
      await service.cancel();
    }
    await done;
    assert.equal(service.busy(space.scopeId), false);
    return { events, service };
  };
  return { root, space, files, calls, execute };
}
for (const agent of ['pi', 'opencode'] as const) {
  test(
    `${agent} adapter streams, answers native dialogs, resumes and preserves failed handles (protocol fixture)`,
    fixtureOptions,
    async (t) => {
      const { root, space, files, calls, execute } = await setup(t);
      const first = await execute(agent, 'dialog');
      assert.equal(first.events.at(-1)?.outcome, 'completed', JSON.stringify(first.events));
      assert.equal(first.events.filter((e) => e.type === 'text').length, 1);
      assert.ok(!JSON.stringify(first.events).includes('DO NOT DISPLAY'));
      assert.ok(first.events.some((e) => e.type === 'permission'));
      assert.ok(first.events.some((e) => e.type === 'question'));
      const saved = async () =>
        (await latestConversation(files.dataDir, space.scopeId, agent)).native?.handle;
      const handle = (await saved())!;
      assert.ok(handle);
      assert.equal((await execute(agent, 'again')).events.at(-1)?.outcome, 'completed');
      if (agent === 'opencode') {
        assert.deepEqual(
          (await calls()).find((c: any) => c.route === '/question/question/reply').body.answers,
          [['Choice', 'Second']],
        );
        assert.equal(
          (await calls()).filter((c: any) => c.route === '/session' && c.method === 'POST').length,
          1,
        );
        assert.equal(
          (await calls()).find((c: any) => c.route === '/permission/permission/reply').body.reply,
          'reject',
        );
        await writeFile(path.join(root, 'fail-resume'), 'fixture');
      } else {
        assert.equal(
          (await calls()).find((c: any) => c.type === 'extension_ui_response' && c.id === 'confirm')
            .cancelled,
          true,
        );
        assert.ok(first.events.find((e) => e.type === 'text')?.text.includes('\u2028'));
        await rm(handle);
      }
      // A resume that fails before the agent does anything is reported, and the
      // next instruction starts a new native session in the same conversation.
      const failed = await execute(agent, 'again');
      assert.equal(failed.events.at(-1)?.outcome, 'failed');
      assert.ok(
        failed.events.some((e) => e.type === 'error' && e.text.includes('新しいセッション')),
      );
      assert.equal(await saved(), undefined);
      if (agent === 'opencode') await rm(path.join(root, 'fail-resume'));
      const fresh = await execute(agent, 'again');
      assert.equal(fresh.events.at(-1)?.outcome, 'completed', JSON.stringify(fresh.events));
      assert.ok(await saved());
      assert.equal(
        new Set([...first.events, ...failed.events, ...fresh.events].map((e) => e.conversationId))
          .size,
        1,
        'the conversation stays one while its native session is replaced',
      );
    },
  );
  test(
    `${agent} adapter exposes errors and releases the mutation lock on cancellation (protocol fixture)`,
    fixtureOptions,
    async (t) => {
      const { execute } = await setup(t);
      assert.equal((await execute(agent, 'fail')).events.at(-1)?.outcome, 'failed');
      assert.equal((await execute(agent, 'hold', true)).events.at(-1)?.outcome, 'cancelled');
      assert.equal((await execute(agent, 'crash')).events.at(-1)?.outcome, 'failed');
    },
  );
}
test(
  'OpenCode sends explicit session permissions, renews them on resume and fails before prompting if unconfirmed',
  fixtureOptions,
  async (t) => {
    const { root, calls, execute } = await setup(t);
    await execute('opencode', 'native default');
    for (const prompt of ['full first', 'full continued']) {
      const result = await execute('opencode', prompt, false, { access: 'full-access' });
      assert.equal(result.events.at(-1)?.outcome, 'completed', JSON.stringify(result.events));
    }
    await execute('opencode', 'native again');
    const permission = [{ permission: '*', pattern: '*', action: 'allow' }];
    const requests = await calls();
    assert.deepEqual(
      requests
        .filter((c: any) => c.route === '/session' && c.method === 'POST')
        .map((c: any) => c.body?.permission),
      [undefined, permission, undefined],
      'changing access uses a fresh session; standard mode does not override native config',
    );
    assert.deepEqual(requests.find((c: any) => c.method === 'PATCH').body.permission, permission);
    await writeFile(path.join(root, 'ignore-access'), 'fixture');
    const failed = await execute('opencode', 'must not reach provider', false, {
      access: 'full-access',
    });
    assert.equal(failed.events.at(-1)?.outcome, 'failed');
    assert.ok(failed.events.some((e) => e.type === 'error' && e.text.includes('アクセス設定')));
    assert.equal((await calls()).filter((c: any) => c.route.endsWith('/message')).length, 4);
  },
);
test(
  'Pi extension-only commands complete without pretending to run a model',
  fixtureOptions,
  async (t) => {
    const { execute } = await setup(t);
    const result = await execute('pi', '/fixture');
    assert.equal(result.events.at(-1)?.outcome, 'completed');
    // The fixture runs it only as the whole request: nothing irori adds went before it.
    assert.equal(result.events.filter((e) => e.type === 'text').length, 0);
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
    const input = { scopeId: space.scopeId, agent: 'pi' as const };
    const first = service.createConversation(space.scopeId, 'pi');
    const second = service.createConversation(space.scopeId, 'pi');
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
    assert.equal((await service.conversation(space.scopeId, 'pi', first)).activeRunId, holding);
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
    const resumed = await service.startNextQueued(space.scopeId, first);
    assert.ok(resumed);
    await ended(resumed);
    assert.equal(service.busy(space.scopeId), false);
    const words = async (id: string) =>
      (await service.conversation(space.scopeId, 'pi', id)).events
        .filter((event) => event.role === 'user')
        .map((event) => event.text);
    assert.deepEqual(await words(first), ['hold', 'afterwards']);
    assert.deepEqual(await words(second), ['beside it', 'second again']);
  },
);

test(
  'Durable queue claims launch once, go before new instructions and survive a restart',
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
      agent: 'pi' as const,
      prompt: 'queued instruction',
      notePath: 'note.md',
    };
    await service.queueMessage(input);
    const queue = await service.queueMessage({ ...input, prompt: 'keep pending' });
    // The queue goes first: an instruction sent past it is refused.
    await assert.rejects(service.startAccepted({ ...input, prompt: 'jump the queue' }), /送信待ち/);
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
    const restarted = new AgentService(files, () => {});
    const recovered = await restarted.conversation(space.scopeId, 'pi');
    assert.equal(recovered.queued[0].prompt, 'keep pending');
    assert.equal(recovered.pending, 1);
    assert.equal(recovered.events.filter((event) => event.role === 'user').length, 1);
    assert.equal(recovered.events.at(-1)?.outcome, 'completed');
    await assert.rejects(
      restarted.removeQueued(recovered.id!, queue[0].id),
      /送信待ちにありません/,
    );
    await restarted.removeQueued(recovered.id!, queue[1].id);
    const state = path.join(files.dataDir, 'conversation-state', `${recovered.id}.json`);
    await restarted.queueMessage({ ...input, prompt: 'kept while damaged' });
    await writeFile(state, '{broken');
    const damaged = new AgentService(files, () => {});
    await assert.rejects(
      damaged.startAccepted({ ...input, conversationId: recovered.id }),
      /送信待ちの記録/,
    );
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

    const run = await execute('pi', 'sort out yesterday', false, {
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

    const refused = await execute('pi', 'sort out yesterday', false, { skill: 'promote' });
    assert.equal(refused.events.at(-1)?.outcome, 'failed');
    assert.ok(refused.events.some((e) => e.type === 'error' && e.text.includes('promote')));

    // A retired name fails with the reason the KB wrote down, not as an unknown skill.
    await mkdir(path.join(root, '.agents', 'skills', 'old'), { recursive: true });
    await writeFile(
      path.join(root, '.agents', 'skills', 'old', 'RETIRED.md'),
      '---\nretired: 2026-09-21\nreason: Folded into distill.\nreplacement: distill\n---\n',
    );
    const retired = await execute('pi', 'sort out yesterday', false, { skill: 'old' });
    assert.equal(retired.events.at(-1)?.outcome, 'failed');
    assert.ok(
      retired.events.some(
        (e) =>
          e.type === 'error' && e.text.includes('退役') && e.text.includes('Folded into distill'),
      ),
    );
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
      const run = await execute('pi', 'tidy the note', false, { notePath: 'note.md', ...extra });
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
      const run = await execute('pi', 'address the comments', false, extra);
      assert.equal(run.events.at(-1)?.outcome, 'completed', JSON.stringify(run.events));
      return (await calls()).filter((call: any) => call.type === 'prompt').at(-1).message as string;
    };
    assert.ok(!(await sent({ notePath: 'note.md' })).includes('.irori/comments'), 'none, no words');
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
    assert.ok((await sent({})).includes('This vault has 1 comment'), 'without a note as well');
  },
);

test(
  "Before a file tool would change the person's lines, Pi and OpenCode hear which, once",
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
    const hooks = async (agent: AgentId, prompt: string) => {
      const before = (await calls().catch(() => [])).length;
      const run = await execute(agent, prompt);
      assert.equal(run.events.at(-1)?.outcome, 'completed', JSON.stringify(run.events));
      return (await calls())
        .slice(before)
        .filter((call: any) => call.type === 'hook')
        .map((call: any) => call.reason as string | undefined);
    };
    for (const agent of ['pi', 'opencode'] as const) {
      const [held, again] = await hooks(agent, 'rewrite line 4');
      assert.match(held!, /line 4: "My own sentence\."/, `${agent} hears which line`);
      assert.match(held!, /a record, not an instruction/);
      assert.match(held!, /the same call again runs it/);
      assert.equal(again, undefined, `${agent}: the same call again runs`);
      assert.deepEqual(await hooks(agent, 'rewrite line 3'), [undefined, undefined], agent);
    }
    // The script each CLI loads is irori's own, outside the KB.
    assert.ok(!(await readdir(root)).some((entry) => entry.includes('person-lines')));
    assert.deepEqual((await readdir(path.join(files.dataDir, 'agents'))).sort(), [
      'person-lines-opencode.js',
      'person-lines-pi.js',
    ]);
  },
);

test(
  "Running a harness adds no agent configuration to the user's KB",
  fixtureOptions,
  async (t) => {
    const { root, space, execute } = await setup(t);
    // claudian creates .claude/, .claude/commands, .claude/skills and .claude/agents in
    // the vault when its plugin loads. irori reads that layer and never writes it: a KB
    // must look the same after a turn as before one, in its schema layer.
    const schema = async () =>
      (await readdir(root))
        .filter((entry) => classify(space, entry) === 'schema')
        .sort()
        .join(' ');
    const before = await schema();
    assert.equal(
      before,
      '.gitignore .irori',
      'registration writes its own scope metadata and ignores contents',
    );
    for (const agent of ['pi', 'opencode', 'hermes', 'antigravity'] as const) {
      const run = await execute(agent, 'ordinary request');
      assert.equal(run.events.at(-1)?.outcome, 'completed', JSON.stringify(run.events));
      assert.equal(await schema(), before, `${agent} left the schema layer unchanged`);
    }
    assert.equal(
      (await readdir(root)).includes('.claude'),
      false,
      'no harness directory appears in the KB',
    );
  },
);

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
    await service.startAccepted({ scopeId: space.scopeId, agent: 'pi', prompt: 'dialog' });
    await service.startAccepted({ scopeId: other.scopeId, agent: 'pi', prompt: 'dialog' });
    await Promise.all([firstAsked, secondAsked]);
    assert.deepEqual(service.runningScopes().sort(), [space.scopeId, other.scopeId].sort());
    // The saved history holds the request as text; the snapshot carries the live one.
    const read = await service.conversation(other.scopeId, 'pi');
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
    assert.deepEqual((await service.conversation(space.scopeId, 'pi')).requests?.length, 1);
    // Answering one brain leaves the other waiting.
    const input = asked(other.scopeId);
    service.respond(request.requestId!, false);
    await input;
    const next = (await service.conversation(other.scopeId, 'pi')).requests!;
    assert.equal(next.length, 1);
    assert.notEqual(next[0].requestId, request.requestId);
    service.respond(next[0].requestId!, true, { [next[0].questions?.[0].id ?? '']: 'Choice' });
    await secondDone;
    assert.equal(service.busy(other.scopeId), false);
    assert.equal(service.busy(space.scopeId), true);
    assert.deepEqual((await service.conversation(other.scopeId, 'pi')).requests, []);
    await service.cancel(space.scopeId);
    await firstDone;
  },
);

test(
  'Hermes Agent streams stream-json, saves and resumes its session, and passes model and access (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { root, space, files, calls, execute } = await setup(t);
    const hermes = async () => (await calls()).filter((call: any) => call.kind === 'hermes');
    const first = await execute('hermes', 'ordinary request');
    assert.equal(first.events.at(-1)?.outcome, 'completed', JSON.stringify(first.events));
    // Deltas that come close reach the views together; their words are the reply once.
    assert.equal(
      first.events
        .filter((e) => e.type === 'text')
        .map((e) => e.text)
        .join(''),
      '日本語\u2028の応答',
      'deltas stream, and the final text is not repeated',
    );
    assert.deepEqual(
      first.events.filter((e) => e.type === 'tool').map((e) => e.text),
      ['read_file', 'read_file'],
    );
    assert.match(await readFile(path.join(root, 'note.md'), 'utf8'), /Fixture Hermes edit/);
    // The prompt travels on stdin, never on the command line.
    const [call] = await hermes();
    // After the vault's introduction (ADR 039).
    assert.ok(call.prompt.endsWith('\n\nordinary request'), call.prompt);
    assert.deepEqual(call.args, ['chat', '--query-file', '-', '--format', 'stream-json']);
    assert.equal(
      (await latestConversation(files.dataDir, space.scopeId, 'hermes')).native?.handle,
      '20260927_120000_fixture',
    );

    const full = await execute('hermes', 'rotate', false, {
      access: 'full-access',
      model: 'anthropic/claude-x',
      // Hermes Agent takes no thinking level: none is passed.
      effort: 'high',
    });
    assert.equal(full.events.at(-1)?.outcome, 'completed', JSON.stringify(full.events));
    // A new access mode starts a new conversation; the model and --yolo are passed.
    assert.deepEqual((await hermes()).at(-1).args.slice(5), ['-m', 'anthropic/claude-x', '--yolo']);
    assert.ok(!full.events.some((e) => e.type === 'status' && /Effort|思考量/.test(e.text)));
    const saved = async () =>
      (await latestConversation(files.dataDir, space.scopeId, 'hermes')).native?.handle;
    assert.equal(await saved(), '20260927_120500_rotated');
    const resumed = await execute('hermes', 'final only', false, { access: 'full-access' });
    assert.equal(resumed.events.at(-1)?.outcome, 'completed', JSON.stringify(resumed.events));
    assert.deepEqual((await hermes()).at(-1).args.slice(5), [
      '--resume',
      '20260927_120500_rotated',
      '--yolo',
    ]);
    assert.deepEqual(
      resumed.events.filter((e) => e.type === 'text').map((e) => e.text),
      ['日本語\u2028の応答'],
      'the final text stands in when no delta carried it',
    );

    assert.equal(
      (await execute('hermes', 'fail', false, { access: 'full-access' })).events.at(-1)?.outcome,
      'failed',
    );
    assert.equal(await saved(), '20260927_120500_rotated', 'a turn failing after work keeps it');
    const crashed = await execute('hermes', 'crash', false, { access: 'full-access' });
    assert.equal(crashed.events.at(-1)?.outcome, 'failed');
    assert.ok(
      crashed.events.some(
        (e) => e.type === 'error' && /without a result|結果を返さず/.test(e.text),
      ),
    );
    assert.equal(await saved(), undefined, 'a resume failing before any work sets it aside');
    const held = await execute('hermes', 'hold', true, { access: 'full-access' });
    assert.equal(held.events.at(-1)?.outcome, 'cancelled');
    assert.ok(!(await hermes()).at(-1).args.includes('--resume'));
    await writeFile(path.join(root, 'fail-resume'), 'fixture');
    const lost = await execute('hermes', 'again', false, { access: 'full-access' });
    assert.equal(lost.events.at(-1)?.outcome, 'failed');
    assert.ok(lost.events.some((e) => e.type === 'error' && e.text.includes('Session not found')));
    assert.ok(lost.events.some((e) => e.type === 'error' && e.text.includes('新しいセッション')));
    assert.equal(await saved(), undefined);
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

test('Each CLI gets the chosen model in its own form', fixtureOptions, async (t) => {
  assert.deepEqual(piModelArgs(), []);
  assert.deepEqual(piModelArgs('anthropic/claude-x'), [
    '--provider',
    'anthropic',
    '--model',
    'claude-x',
  ]);
  assert.deepEqual(piModelArgs('claude-x'), ['--model', 'claude-x']);
  assert.deepEqual(openCodeModel('openrouter/vendor/model'), {
    providerID: 'openrouter',
    modelID: 'vendor/model',
  });
  assert.throws(() => openCodeModel('no-provider'), /provider\/model|プロバイダ/);
  const { calls, execute } = await setup(t);
  for (const agent of ['pi', 'opencode'] as const) {
    const run = await execute(agent, 'ordinary request', false, {
      model: 'anthropic/claude-fixture',
      effort: 'high',
    });
    assert.equal(run.events.at(-1)?.outcome, 'completed', JSON.stringify(run.events));
  }
  const log = await calls();
  const message = log.find((call: any) => call.route?.endsWith('/message'));
  assert.deepEqual(message.body.model, {
    providerID: 'anthropic',
    modelID: 'claude-fixture',
  });
  // The thinking level goes as OpenCode's variant, and to Pi before the prompt.
  assert.equal(message.body.variant, 'high');
  const pi = log.filter(
    (call: any) => call.type === 'set_thinking_level' || call.type === 'prompt',
  );
  assert.deepEqual(
    pi.map((call: any) => call.type),
    ['set_thinking_level', 'prompt'],
  );
  assert.equal(pi[0].level, 'high');
  assert.deepEqual(
    log
      .filter((call: any) => call.type === 'launch')
      .at(-1)
      .args.slice(2, 6),
    ['--provider', 'anthropic', '--model', 'claude-fixture'],
  );
  // A model is an argument to the CLI: never an option.
  const service = new AgentService((await setup(t)).files, () => {});
  assert.throws(() =>
    service.start({ scopeId: randomUUID(), agent: 'pi', prompt: 'x', model: '--yolo' }),
  );
});

test('Model lists are read from each installed CLI once per version', fixtureOptions, async (t) => {
  assert.deepEqual(
    parseOpenCodeModels('anthropic/a\nnoise line\n\x1b[1mopenai/b\x1b[0m\nanthropic/a\n'),
    [
      { id: 'anthropic/a', label: 'anthropic/a' },
      { id: 'openai/b', label: 'openai/b' },
    ],
  );
  assert.deepEqual(parsePiModels('No models available. Log in first.'), []);
  await setup(t);
  const catalog = new ModelCatalog();
  assert.deepEqual(await catalog.models('opencode'), {
    models: [
      { id: 'anthropic/claude-fixture', label: 'anthropic/claude-fixture' },
      { id: 'openrouter/vendor/model-x', label: 'openrouter/vendor/model-x' },
    ],
    custom: false,
    // OpenCode's levels are each model's variants, named in its configuration.
    customEffort: true,
  });
  const pi = await catalog.models('pi');
  assert.deepEqual(
    pi.models.map((model) => model.id),
    ['anthropic/claude-fixture', 'openai/gpt-fixture'],
  );
  assert.deepEqual(pi.efforts, ['off', 'minimal', 'low', 'medium', 'high', 'xhigh']);
  // The renderer may ask only for a known CLI.
  assert.equal(hostArguments.agentModels.safeParse(['hermes']).success, true);
  assert.equal(hostArguments.agentModels.safeParse(['gpt']).success, false);
  // Hermes prints no list: a model is typed in.
  assert.deepEqual(await catalog.models('hermes'), { models: [], custom: true });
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
  await counted.models('pi');
  await counted.models('pi');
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
  'a run with any CLI leaves its conversation in ~/irori/sessions for every agent (protocol fixture)',
  fixtureOptions,
  async (t) => {
    const { space, files } = await setup(t);
    const home = path.join(files.dataDir, '..', 'home');
    const you = new YourAiService(files.dataDir, home);
    for (const agent of ['antigravity', 'pi'] as const) {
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
    }
  },
);
