import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentService } from '../src/agents/service';
import { MessageChannel, Steering } from '../src/agents/steering';
import { FileService } from '../src/host/files';
import { ownAccount } from '../src/domain/providers';
import type { AgentEvent, AgentId, StartRun } from '../src/domain/types';
import { conversationMetas, deviceId } from './fixtures/conversations';

// Protocol stand-ins only: no model, no provider account. A turn whose words hold
// "quick" ends at once; any other works until words reach it or it is stopped, Codex's
// also until a file "finish" is there.
const codexFixture = `#!/usr/bin/env node
const fs = require('node:fs');
let turns = 0;
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  fs.appendFileSync('protocol.jsonl', JSON.stringify(m) + '\\n');
  if (m.method === 'turn/steer') {
    if (fs.existsSync('ignore-steer')) return;
    if (fs.existsSync('refuse-steer')) {
      send({id:m.id,error:{code:-32600,message:'no active turn to steer'}});
      return;
    }
    send({id:m.id,result:{turnId:m.params.expectedTurnId}});
    // The turn takes the words at its next step and goes on with them.
    setTimeout(() => {
      send({method:'item/agentMessage/delta',params:{delta:'heard: ' + m.params.input[0].text}});
      send({method:'turn/completed',params:{turn:{status:'completed'}}});
    }, 30);
    return;
  }
  const result = m.method.startsWith('thread/') ? {thread:{id:'fixture-thread'}}
    : m.method === 'turn/start' ? {turn:{id:'turn-' + (++turns)}} : {};
  send({id:m.id,result});
  if (m.method !== 'turn/start') return;
  send({method:'item/agentMessage/delta',params:{delta:'working'}});
  const complete = () => send({method:'turn/completed',params:{turn:{status:'completed'}}});
  if (m.params.input.at(-1).text.includes('quick')) return complete();
  const poll = setInterval(() => {
    if (!fs.existsSync('finish')) return;
    clearInterval(poll);
    complete();
  }, 10);
  poll.unref();
});
`;

// Claude Code's stream-json side: the request starts a turn that waits; words that
// arrive while it works join it, as Claude Code takes them at its next step.
const claudeFixture = `#!/usr/bin/env node
const fs = require('node:fs');
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
const log = value => fs.appendFileSync('claude-fixture.jsonl', JSON.stringify(value) + '\\n');
let users = 0;
const assistant = text => send({type:'assistant',parent_tool_use_id:null,session_id:'fixture-session',
  message:{id:'msg-' + users,type:'message',role:'assistant',model:'fixture',content:[{type:'text',text}],
  stop_reason:null,stop_sequence:null,usage:{}}});
const result = () => send({type:'result',subtype:'success',result:'done',is_error:false,
  session_id:'fixture-session',duration_ms:1,duration_api_ms:0,num_turns:1,total_cost_usd:0,usage:{},
  modelUsage:{},permission_denials:[]});
const lines = require('node:readline').createInterface({input:process.stdin});
lines.on('line', line => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    send({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{}}});
    return;
  }
  if (m.type !== 'user') return;
  const text = m.message.content.map(part => part.text ?? '').join('');
  log({text, priority: m.priority, ...(process.env.CLAUDE_CONFIG_DIR && {config: process.env.CLAUDE_CONFIG_DIR})});
  if (++users === 1) {
    send({type:'system',subtype:'init',session_id:'fixture-session'});
    assistant('working');
    if (text.includes('quick')) result();
    return;
  }
  setTimeout(() => { assistant('heard: ' + text); result(); }, 30);
});
lines.on('close', () => { log({closed: true}); process.exit(0); });
`;

async function setup(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori send now '));
  const previous = process.env.PATH;
  // The CLI's own account is the one with no folder named, whatever this shell names.
  const named = {
    CODEX_HOME: process.env.CODEX_HOME,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
  };
  delete process.env.CODEX_HOME;
  delete process.env.CLAUDE_CONFIG_DIR;
  t.after(async () => {
    process.env.PATH = previous;
    for (const [name, value] of Object.entries(named))
      if (value !== undefined) process.env[name] = value;
    await rm(base, { recursive: true, force: true });
  });
  const bin = path.join(base, 'bin');
  const root = path.join(base, 'KB');
  await mkdir(bin);
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', 'other.md'), '# Other\n');
  await writeFile(path.join(bin, 'codex'), codexFixture, { mode: 0o700 });
  await writeFile(path.join(bin, 'claude'), claudeFixture, { mode: 0o700 });
  process.env.PATH = bin + path.delimiter + previous;
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const space = await files.register(root, 'KB', 'personal');
  const events: AgentEvent[] = [];
  const ended = new Map<string, (event: AgentEvent) => void>();
  const endings = new Map<string, Promise<AgentEvent>>();
  const end = (runId: string) => {
    if (!endings.has(runId))
      endings.set(runId, new Promise((resolve) => ended.set(runId, resolve)));
    return endings.get(runId)!;
  };
  const service = new AgentService(files, (event) => {
    events.push(event);
    if (event.type === 'done') {
      end(event.runId);
      ended.get(event.runId)!(event);
    }
  });
  t.after(() => service.cancel());
  /** Resolves once the run has said its first words: its turn is under way. */
  async function underWay(runId: string) {
    while (!events.some((event) => event.runId === runId && event.type === 'text'))
      await new Promise((resolve) => setTimeout(resolve, 5));
  }
  /** Starts a run that keeps working, and names its conversation. */
  async function working(agent: AgentId, prompt = 'First request', conversationId?: string) {
    const runId = await service.startAccepted({
      scopeId: space.scopeId,
      agent,
      prompt,
      conversationId,
    });
    await underWay(runId);
    return {
      runId,
      conversationId: conversationId ?? (await service.conversation(space.scopeId, agent)).id!,
    };
  }
  const queue = (agent: AgentId, conversationId: string, prompt: string, extra = {}) =>
    service.queueMessage({ scopeId: space.scopeId, agent, conversationId, prompt, ...extra });
  const lines = async (file: string) =>
    (await readFile(path.join(root, file), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  /** The instructions the device keeps as being handed to a run in the conversation. */
  const handing = async (conversationId: string) => {
    const file = path.join(files.dataDir, 'conversation-state', `${conversationId}.json`);
    const state = JSON.parse(await readFile(file, 'utf8').catch(() => '{"queued":[]}'));
    return state.queued.filter((item: { handing?: string }) => item.handing);
  };
  return {
    base,
    root,
    files,
    space,
    service,
    events,
    end,
    underWay,
    working,
    queue,
    lines,
    handing,
  };
}

test(
  'Codex: an instruction sent now joins the turn in progress with turn/steer, ahead of the queue',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { space, service, events, end, working, queue, lines, handing } = await setup(t);
    const { runId, conversationId } = await working('codex');
    await queue('codex', conversationId, 'Waits its turn');
    const later = await queue('codex', conversationId, 'Also look at the other note', {
      notePath: 'Knowledge_Base/other.md',
    });
    const sent = await service.sendNow(space.scopeId, conversationId, later[1].id);
    assert.equal(sent.steered, true);
    assert.equal(sent.runId, runId);
    assert.deepEqual(
      sent.queued.map((item) => item.prompt),
      ['Waits its turn'],
    );
    // The run has it: nothing is left for the next start to doubt.
    assert.deepEqual(await handing(conversationId), []);
    assert.equal((await end(runId)).outcome, 'completed');
    const protocol = await lines('protocol.jsonl');
    assert.equal(protocol.filter((m) => m.method === 'turn/start').length, 1);
    const [steer] = protocol.filter((m) => m.method === 'turn/steer');
    assert.equal(steer.params.threadId, 'fixture-thread');
    assert.equal(steer.params.expectedTurnId, 'turn-1');
    // The note now open is named, as with a request of its own, then the person's words.
    assert.match(steer.params.input[0].text, /Knowledge_Base\/other\.md/);
    assert.match(steer.params.input[0].text, /Also look at the other note$/);
    // The view and the history show the words where the run took them, in the same run.
    const own = events.filter((event) => event.runId === runId);
    const said = own.findIndex((event) => event.role === 'user' && event.text.startsWith('Also'));
    assert.ok(said > 0);
    assert.ok(own.slice(said).some((event) => event.text.startsWith('heard: ')));
    assert.equal(own.filter((event) => event.type === 'done').length, 1);
    const saved = await service.conversation(space.scopeId, 'codex', conversationId);
    assert.deepEqual(
      saved.events.filter((event) => event.role === 'user').map((event) => event.text),
      ['First request', 'Also look at the other note'],
    );
    assert.deepEqual(
      saved.queued.map((item) => item.prompt),
      ['Waits its turn'],
    );
  },
);

test(
  'Claude Code: an instruction sent now goes to the CLI mid-turn with priority next',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { space, service, end, working, queue, lines } = await setup(t);
    const { runId, conversationId } = await working('claude');
    const queued = await queue('claude', conversationId, 'Use shorter headings');
    const sent = await service.sendNow(space.scopeId, conversationId, queued[0].id);
    assert.equal(sent.steered, true);
    assert.equal(sent.runId, runId);
    assert.deepEqual(sent.queued, []);
    assert.equal((await end(runId)).outcome, 'completed');
    const seen = await lines('claude-fixture.jsonl');
    assert.equal(seen.length, 3);
    assert.match(seen[0].text, /First request$/);
    assert.equal(seen[0].priority, undefined);
    assert.deepEqual(seen[1], { text: 'Use shorter headings', priority: 'next' });
    // Once the turn's result came, the input closed and the CLI ended.
    assert.deepEqual(seen[2], { closed: true });
    const saved = await service.conversation(space.scopeId, 'claude', conversationId);
    assert.deepEqual(
      saved.events.filter((event) => event.role === 'user').map((event) => event.text),
      ['First request', 'Use shorter headings'],
    );
    assert.deepEqual(
      saved.events.filter((event) => event.type === 'text').map((event) => event.text),
      ['working', 'heard: Use shorter headings'],
    );
  },
);

test(
  'An instruction the run cannot take stops it and starts at once; a refused steer does too',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { root, space, service, end, working, queue, lines, handing } = await setup(t);
    // Another model than the run's goes in a request of its own.
    const first = await working('codex');
    await queue('codex', first.conversationId, 'Waits its turn');
    const other = await queue('codex', first.conversationId, 'quick, on another model', {
      model: 'gpt-fixture',
    });
    const sent = await service.sendNow(space.scopeId, first.conversationId, other[1].id);
    assert.equal(sent.steered, false);
    assert.ok(sent.runId && sent.runId !== first.runId);
    assert.equal((await end(first.runId)).outcome, 'cancelled');
    assert.equal((await end(sent.runId!)).outcome, 'completed');
    assert.deepEqual(
      sent.queued.map((item) => item.prompt),
      ['Waits its turn'],
    );
    const starts = (await lines('protocol.jsonl')).filter((m) => m.method === 'turn/start');
    assert.equal(starts.length, 2);
    assert.equal(starts[1].params.model, 'gpt-fixture');
    assert.match(starts[1].params.input.at(-1).text, /quick, on another model$/);
    assert.equal(
      (await lines('protocol.jsonl')).filter((m) => m.method === 'turn/steer').length,
      0,
    );

    // A turn that refuses the words (it has just ended) leaves the instruction to a run of its own.
    await writeFile(path.join(root, 'refuse-steer'), '');
    const { runId: second, conversationId } = await working(
      'codex',
      'Back to work',
      service.createConversation(space.scopeId, 'codex'),
    );
    const [refused] = await queue('codex', conversationId, 'quick follow-up');
    const again = await service.sendNow(space.scopeId, conversationId, refused.id);
    assert.equal(again.steered, false);
    assert.equal((await end(second)).outcome, 'cancelled');
    assert.equal((await end(again.runId!)).outcome, 'completed');
    assert.deepEqual(again.queued, []);
    assert.deepEqual(await handing(conversationId), []);
    assert.equal(
      (await lines('protocol.jsonl')).filter((m) => m.method === 'turn/steer').length,
      1,
    );
    const saved = await service.conversation(space.scopeId, 'codex', conversationId);
    // The instruction shows once, in the run that took it.
    assert.deepEqual(
      saved.events.filter((event) => event.role === 'user').map((event) => event.text),
      ['Back to work', 'quick follow-up'],
    );
  },
);

test(
  'An instruction sent now as the run ends is still waiting or said, never gone',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { root, files, space, service, end, working, queue } = await setup(t);
    const { runId, conversationId } = await working('codex');
    const prompt = 'quick, the words the person sent now';
    const [item] = await queue('codex', conversationId, prompt, {
      notePath: 'Knowledge_Base/other.md',
    });
    // The run ends while irori looks up the note named before the person's words.
    const resolve = files.resolve.bind(files);
    t.mock.method(
      files,
      'resolve',
      async (...args: Parameters<typeof resolve>) => {
        await writeFile(path.join(root, 'finish'), '');
        await end(runId);
        return resolve(...args);
      },
      { times: 1 },
    );
    const refused = await service.sendNow(space.scopeId, conversationId, item.id).then(
      () => undefined,
      (error) => String(error),
    );
    const { queued, events } = await service.conversation(space.scopeId, 'codex', conversationId);
    assert.ok(
      queued.some((entry) => entry.prompt === prompt) ||
        events.some((event) => event.role === 'user' && event.text === prompt),
      `in neither the queue nor the conversation; sending it said: ${refused}`,
    );
  },
);

test(
  'An instruction being handed to a run when irori stops is in the conversation, not known to have arrived, and runs again only when the person sends it again',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { base, root, files, space, service, working, queue, lines } = await setup(t);
    await writeFile(path.join(root, 'ignore-steer'), '');
    const { runId, conversationId } = await working('codex');
    const prompt = 'quick, the words the person sent now';
    await queue('codex', conversationId, 'quick, waits its turn');
    const [, item] = await queue('codex', conversationId, prompt);
    const sending = service.sendNow(space.scopeId, conversationId, item.id).catch(() => {});
    while (!(await lines('protocol.jsonl')).some((m) => m.method === 'turn/steer'))
      await new Promise((resolve) => setTimeout(resolve, 5));
    // What the disk holds if irori stops here, read by the next start and the one after it.
    const left = path.join(base, 'left by the stop');
    await cp(files.dataDir, left, { recursive: true });
    // This irori did not stop: it starts them anew once its run ends, which ends here too.
    await service.cancel();
    await sending;
    await service.cancel();
    await rm(path.join(root, 'protocol.jsonl'));
    let next!: AgentService;
    for (const start of ['the next start', 'the start after it']) {
      const again = new FileService(left);
      await again.init();
      next = new AgentService(again, () => {});
      const shown = await next.conversation(space.scopeId, 'codex', conversationId);
      assert.deepEqual(
        shown.events
          .filter((event) => event.role === 'user')
          .map((event) => [event.text, event.runId, event.unconfirmed]),
        [
          ['First request', runId, undefined],
          [prompt, runId, true],
        ],
        start,
      );
      assert.deepEqual(
        shown.queued.map((entry) => entry.prompt),
        ['quick, waits its turn'],
        start,
      );
    }
    t.after(() => next.cancel());
    // What waited goes on; the words that may have arrived do not start with it.
    const runNext = async () => {
      const id = await next.startNextQueued(space.scopeId, conversationId);
      while (id && next.running(space.scopeId))
        await new Promise((resolve) => setTimeout(resolve, 5));
      return id;
    };
    assert.ok(await runNext());
    assert.equal(await runNext(), null);
    const asked = { scopeId: space.scopeId, agent: 'codex' as const, conversationId, prompt };
    assert.deepEqual(
      (await next.queueMessage(asked)).map((entry) => entry.prompt),
      [prompt],
    );
    assert.ok(await runNext());
    assert.equal(await runNext(), null);
    const starts = (await lines('protocol.jsonl')).filter((m) => m.method === 'turn/start');
    assert.deepEqual(
      starts.map((m) => m.params.input.at(-1).text.split('\n').at(-1)),
      ['quick, waits its turn', prompt],
    );
  },
);

test(
  'Without a run, an instruction sent now starts ahead of older ones; nobody else’s queue is reached',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { files, space, service, end, queue } = await setup(t);
    const done = await service.startAccepted({
      scopeId: space.scopeId,
      agent: 'codex',
      prompt: 'quick start',
    });
    await end(done);
    const conversationId = (await service.conversation(space.scopeId, 'codex')).id!;
    const [older, newer] = await queue('codex', conversationId, 'Older').then(() =>
      queue('codex', conversationId, 'quick, newer'),
    );
    const sent = await service.sendNow(space.scopeId, conversationId, newer.id);
    assert.equal(sent.steered, false);
    assert.deepEqual(sent.queued, [older]);
    assert.equal((await end(sent.runId!)).outcome, 'completed');
    // Another owner's id does not reach this queue; nor does an id it does not hold.
    const elsewhere = path.join(path.dirname(space.root), 'Elsewhere');
    await mkdir(elsewhere);
    const stranger = await files.register(elsewhere, 'Elsewhere', 'personal');
    await assert.rejects(service.sendNow(stranger.scopeId, conversationId, older.id));
    assert.deepEqual((await service.conversation(space.scopeId, 'codex', conversationId)).queued, [
      older,
    ]);
    await assert.rejects(
      service.sendNow(space.scopeId, conversationId, newer.id),
      /送信待ちにありません|not in the queue/,
    );
  },
);

test(
  "A routine's step is neither steered nor stopped by an instruction sent now",
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { space, service, events, end, queue } = await setup(t);
    const step = service.startStep(
      { scopeId: space.scopeId, agent: 'codex', prompt: 'Routine step' },
      { preamble: 'A routine step.', directories: [], notice: 'Routine', env: {} },
    );
    while (!events.some((event) => event.runId === step.runId && event.type === 'text'))
      await new Promise((resolve) => setTimeout(resolve, 5));
    const [waiting] = await queue('codex', step.conversationId, 'Not now');
    await assert.rejects(
      service.sendNow(space.scopeId, step.conversationId, waiting.id),
      /ルーティン|routine/,
    );
    const shown = await service.conversation(space.scopeId, 'codex', step.conversationId);
    assert.equal(shown.activeRunId, step.runId);
    assert.deepEqual(shown.queued, [waiting]);
    await service.cancelRun(step.runId);
    assert.equal((await end(step.runId)).outcome, 'cancelled');
  },
);

test('An instruction sent now waits for the turn to open, and is told when the run can take none', async () => {
  const steering = new Steering();
  const ready = steering.ready();
  const steer = async () => true;
  steering.open(steer);
  assert.equal(await ready, steer);
  steering.close();
  assert.equal(await steering.ready(), undefined);
  steering.open(steer);
  assert.equal(await steering.ready(), undefined);
  const never = new Steering();
  const waiting = never.ready();
  never.close();
  assert.equal(await waiting, undefined);
});

test('Words for a CLI reach it in order, whether it waits for them or not, and none is taken once its input is closed', async () => {
  const channel = new MessageChannel<number>();
  const read = channel[Symbol.asyncIterator]();
  const waiting = read.next();
  assert.equal(channel.push(1), true);
  assert.equal((await waiting).value, 1);
  channel.push(2);
  channel.push(3);
  channel.close();
  // Refused, so the instruction goes back to its queue instead of being lost.
  assert.equal(channel.push(4), false);
  assert.equal((await read.next()).value, 2);
  assert.equal((await read.next()).value, 3);
  assert.equal((await read.next()).done, true);
});

test(
  'An instruction sent now joins a run of its own account; another account’s goes in a request of its own',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { space, service, end, working, queue, lines } = await setup(t);
    const work = await service.accounts.add('claude', 'Work');
    const gone = await service.accounts.add('claude', 'Gone');
    await service.accounts.remove('claude', gone.id);
    // A run on the CLI's own account: its account is in use, and no other.
    const first = await working('claude');
    assert.equal(service.runningWith('claude'), true);
    assert.equal(service.runningWith('claude', work.id), false);
    assert.equal(service.runningWith('codex'), false);
    // An account this device no longer has is the CLI's own, as a run would take it: it joins.
    const stale = await queue('claude', first.conversationId, 'Use shorter headings', {
      account: gone.id,
    });
    assert.equal(
      (await service.sendNow(space.scopeId, first.conversationId, stale[0].id)).steered,
      true,
    );
    assert.equal((await end(first.runId)).outcome, 'completed');

    // Named by its own name, the CLI's own joins too.
    const second = await working('claude', 'Second request', first.conversationId);
    const named = await queue('claude', first.conversationId, 'And shorter lists', {
      account: ownAccount,
    });
    assert.equal(
      (await service.sendNow(space.scopeId, first.conversationId, named[0].id)).steered,
      true,
    );
    assert.equal((await end(second.runId)).outcome, 'completed');

    // Another account's is another session's: the run is stopped, and it starts in the account's folder.
    const third = await working('claude', 'Third request', first.conversationId);
    const other = await queue('claude', first.conversationId, 'quick, with the other account', {
      account: work.id,
    });
    const sent = await service.sendNow(space.scopeId, first.conversationId, other[0].id);
    assert.equal(sent.steered, false);
    assert.equal((await end(third.runId)).outcome, 'cancelled');
    assert.equal((await end(sent.runId!)).outcome, 'completed');
    const seen = await lines('claude-fixture.jsonl');
    const taken = seen.filter((line) => /quick, with the other account$/.test(line.text ?? ''));
    assert.deepEqual(
      taken.map((line) => line.config),
      [service.accounts.folder(work.id)],
    );
    // Every request before it went with no folder named.
    assert.equal(
      seen.filter((line) => line.config).length,
      1,
      'only the account’s run names its folder',
    );
    assert.equal(
      (await service.conversation(space.scopeId, 'claude', first.conversationId)).account,
      work.id,
    );
    assert.equal(service.runningWith('claude', work.id), false);
  },
);

test(
  'A run is not stopped for an instruction sent now whose account it could not start with, and that stays queued',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { files, space, service, end, working, queue } = await setup(t);
    const work = await service.accounts.add('claude', 'Work');
    const { runId, conversationId } = await working('claude');
    const [other] = await queue('claude', conversationId, 'quick, with the other account', {
      account: work.id,
    });
    const refused = async (why: RegExp) => {
      await assert.rejects(service.sendNow(space.scopeId, conversationId, other.id), why);
      assert.equal(service.runningWith('claude'), true, String(why));
      const { queued } = await service.conversation(space.scopeId, 'claude', conversationId);
      assert.equal(queued.length, 1, String(why));
    };
    // The account is being signed out of.
    service.accountHeld = (agent, account) => agent === 'claude' && account === work.id;
    await refused(/ログアウトまたはアカウントの削除|signed out of, or its account removed/);
    service.accountHeld = undefined;
    // Or it cannot be learned, the list being unreadable.
    const list = path.join(files.dataDir, 'cli-accounts.json');
    const written = await readFile(list, 'utf8');
    await writeFile(list, '{');
    await refused(/cli-accounts\.json/);
    // With neither in the way, the run is stopped for it.
    await writeFile(list, written);
    const sent = await service.sendNow(space.scopeId, conversationId, other.id);
    assert.equal((await end(runId)).outcome, 'cancelled');
    assert.equal((await end(sent.runId!)).outcome, 'completed');
  },
);

test(
  'A run in progress with a further account holds that account alone',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { space, service, end, underWay } = await setup(t);
    const work = await service.accounts.add('codex', 'Work');
    const other = await service.accounts.add('codex', 'Other');
    const runId = service.start({
      scopeId: space.scopeId,
      agent: 'codex',
      prompt: 'First request',
      account: work.id,
    });
    // Until the run has said which account it takes, it counts for each of its CLI's:
    // none is signed out of or removed under a run that is about to take it.
    assert.equal(service.runningWith('codex', other.id), true);
    assert.equal(service.runningWith('codex'), true);
    assert.equal(service.runningWith('claude', work.id), false);
    await underWay(runId);
    assert.equal(service.runningWith('codex', work.id), true);
    assert.equal(service.runningWith('codex', other.id), false);
    assert.equal(service.runningWith('codex'), false);
    assert.equal(service.runningWith('claude', work.id), false);
    await service.cancel(space.scopeId);
    assert.equal((await end(runId)).outcome, 'cancelled');
    assert.equal(service.runningWith('codex', work.id), false);
  },
);

test(
  'Claude Code: a command that empties its session leaves nothing to tell, and another command leaves the conversation',
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const { files, space, service, end, lines } = await setup(t);
    const work = await service.accounts.add('claude', 'Work');
    const run = async (prompt: string, extra: Partial<StartRun> = {}) =>
      end(
        await service.startAccepted({ scopeId: space.scopeId, agent: 'claude', prompt, ...extra }),
      );
    assert.equal((await run('quick first question')).outcome, 'completed');
    const conversationId = (await service.conversation(space.scopeId, 'claude')).id!;
    const device = await deviceId(files.dataDir);
    const native = async () => (await conversationMetas(files.dataDir))[0].native[device];
    assert.equal('untold' in (await native()), false);
    // A command of the CLI's goes alone: the other account's session it begins has heard nothing.
    await run('/review quick', { conversationId, account: work.id });
    assert.equal((await native()).untold, true);
    // The person empties that session: what was said before is not told to it.
    await run('/clear quick', { conversationId });
    assert.equal('untold' in (await native()), false);
    await run('quick second question', { conversationId });
    const heard = (await lines('claude-fixture.jsonl')).filter((line) => line.text);
    assert.match(heard.at(-1).text, /quick second question$/);
    assert.doesNotMatch(heard.at(-1).text, /first question/);
    // Begun with such a command, another account's session has nothing to hear either.
    await run('/new quick', { conversationId, account: ownAccount });
    assert.equal('untold' in (await native()), false);
  },
);
