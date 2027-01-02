import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService, itemEnd, itemStart, ownCodexNotice } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { logItems } from '../src/domain/agent-log';
import { agentPart, agentRows } from '../src/domain/quiet-log';
import { stepView } from '../src/domain/agent-steps';
import { isDamaged } from '../src/domain/conversation';
import type { AgentEvent } from '../src/domain/types';

const posixOnly = {
  skip: process.platform === 'win32' && 'POSIX protocol fixture executable',
  timeout: 30000,
};

/**
 * Runs one instruction to its end with `script` as the CLI: the events as the views got
 * them, and the conversation as it is read again.
 */
async function runWith(t: TestContext, agent: 'codex' | 'claude', script: string) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori agent stream '));
  const previous = process.env.PATH;
  t.after(async () => {
    process.env.PATH = previous;
    await rm(base, { recursive: true, force: true });
  });
  const bin = path.join(base, 'bin');
  const root = path.join(base, 'KB');
  await mkdir(bin);
  await mkdir(root);
  await writeFile(path.join(bin, agent), script, { mode: 0o700 });
  process.env.PATH = bin + path.delimiter + previous;
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const { scopeId } = await files.register(root, 'KB', 'personal');
  const events: AgentEvent[] = [];
  let done!: () => void;
  const completed = new Promise<void>((resolve) => {
    done = resolve;
  });
  const service = new AgentService(files, (event) => {
    events.push(event);
    if (event.type === 'done') done();
  });
  t.after(() => service.cancel());
  const conversationId = service.createConversation(scopeId, agent);
  service.start({ scopeId, agent, conversationId, prompt: 'Stand-in turn' });
  await completed;
  assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events.slice(-3)));
  const read = async () => (await service.conversation(scopeId, agent, conversationId)).events;
  const name = async () => {
    const [row] = await service.conversationList(scopeId);
    return !isDamaged(row) && row.title;
  };
  return { events, read, service, name };
}

/** How many deltas the fixture streams for each of its two replies. */
const deltas = 300;
// A protocol stand-in for Codex's app server: two replies streamed one word at a
// time around a file change. No model, no provider account.
const codexFixture = `#!/usr/bin/env node
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
  const result = m.method.startsWith('thread/') ? {thread:{id:'fixture-thread'}}
    : m.method === 'turn/start' ? {turn:{id:'fixture-turn'}} : {};
  send({id:m.id,result});
  if (m.method !== 'turn/start') return;
  const reply = (word) => { for (let n = 0; n < ${deltas}; n++) send({method:'item/agentMessage/delta',params:{delta:word + n + ' '}}); };
  reply('first');
  const item = {type:'fileChange',id:'change-1',status:'inProgress',changes:[{path:'note.md',kind:'update',diff:'--- a\\n+++ b\\n-old\\n+new\\n'}]};
  send({method:'item/started',params:{item}});
  send({method:'item/completed',params:{item:{...item,status:'completed'}}});
  reply('second');
  send({method:'turn/completed',params:{turn:{status:'completed'}}});
});
`;

test(
  'Streamed deltas reach the views a few at a time, in order with the other events, and the history keeps the same words',
  posixOnly,
  async (t) => {
    const { events, read } = await runWith(t, 'codex', codexFixture);
    const expected = (word: string) =>
      Array.from({ length: deltas }, (_, n) => `${word}${n} `).join('');
    const text = events.filter((event) => event.type === 'text');
    assert.ok(text.length < deltas / 4, `${text.length} text events for ${2 * deltas} deltas`);
    // Each reply keeps one id, and nothing of it comes after the event that follows it.
    const tools = events.filter((event) => event.type === 'tool');
    assert.equal(tools.length, 2);
    const before = events.indexOf(tools[0]);
    const first = text.filter((event) => events.indexOf(event) < before);
    const second = text.filter((event) => events.indexOf(event) > events.indexOf(tools[1]));
    assert.equal(first.length + second.length, text.length);
    assert.equal(new Set(first.map((event) => event.id)).size, 1);
    assert.equal(new Set(second.map((event) => event.id)).size, 1);
    assert.equal(first.map((event) => event.text).join(''), expected('first'));
    assert.equal(second.map((event) => event.text).join(''), expected('second'));
    // The started item is stored without the diff its completion carries, named as
    // Claude Code names its tool of the same kind.
    assert.equal(tools[0].call, 'change-1');
    assert.equal(tools[0].text, 'Edit');
    assert.doesNotMatch(tools[0].details!, /diff/);
    assert.match(tools[0].details!, /"path":"note.md"/);
    assert.match(tools[1].details!, /\+new/);
    assert.equal(tools[1].result, true);
    // The saved conversation holds the same replies, whole.
    const saved = await read();
    const replies = saved.filter((event) => event.type === 'text');
    assert.deepEqual(
      replies.map((event) => event.text),
      [expected('first'), expected('second')],
    );
    assert.deepEqual(
      saved.slice(-4).map((event) => event.type),
      ['tool', 'tool', 'text', 'done'],
    );
    assert.equal(saved.filter((e) => e.type === 'tool')[0].details?.includes('diff'), false);
  },
);

test('A Codex step is recorded at its start without its output and diffs, and at its end whole, its output last', () => {
  assert.deepEqual(
    itemStart({
      type: 'commandExecution',
      id: 'c',
      command: 'ls',
      cwd: '/x',
      aggregatedOutput: 'files',
      formattedOutput: 'files',
      exitCode: 0,
    }),
    { type: 'commandExecution', id: 'c', command: 'ls', cwd: '/x', exitCode: 0 },
  );
  assert.deepEqual(
    itemStart({
      type: 'fileChange',
      id: 'f',
      changes: [{ path: 'a.md', kind: 'add', diff: '+x' }, null],
    }),
    { type: 'fileChange', id: 'f', changes: [{ path: 'a.md', kind: 'add' }, null] },
  );
  assert.deepEqual(
    itemStart({
      type: 'mcpToolCall',
      id: 'm',
      server: 's',
      tool: 't',
      arguments: { a: 1 },
      result: {},
    }),
    { type: 'mcpToolCall', id: 'm', server: 's', tool: 't', arguments: { a: 1 } },
  );
  // The output comes last, so that a record cut short still says how the step ended.
  const kept = itemEnd({
    type: 'commandExecution',
    id: 'c',
    command: 'ls',
    aggregatedOutput: 'files',
    exitCode: 2,
    status: 'failed',
  });
  assert.deepEqual(Object.keys(kept), [
    'type',
    'id',
    'command',
    'exitCode',
    'status',
    'aggregatedOutput',
  ]);
  assert.equal(kept.aggregatedOutput, 'files');
});

// A stand-in whose turn ends while it still runs, and that writes more words as it
// is stopped: what a CLI flushing its output on SIGTERM does.
const lateFixture = `#!/usr/bin/env node
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
process.on('SIGTERM', () => {
  for (let n = 0; n < 30; n++) send({method:'item/agentMessage/delta',params:{delta:'late' + n + ' '}});
  process.exit(0);
});
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  const result = m.method.startsWith('thread/') ? {thread:{id:'fixture-thread'}}
    : m.method === 'turn/start' ? {turn:{id:'fixture-turn'}} : {};
  send({id:m.id,result});
  if (m.method !== 'turn/start') return;
  send({method:'item/agentMessage/delta',params:{delta:'early '}});
  send({method:'turn/completed',params:{turn:{status:'completed'}}});
  setInterval(() => {}, 1000);
});
`;

test(
  'Words a CLI writes while being stopped are recorded before the run’s end, and nothing after it',
  posixOnly,
  async (t) => {
    const { events, read, service } = await runWith(t, 'codex', lateFixture);
    const words = events
      .filter((event) => event.type === 'text')
      .map((event) => event.text)
      .join('');
    assert.ok(words.startsWith('early '));
    assert.ok(words.endsWith('late29 '), words);
    assert.equal(events.at(-2)?.type, 'text', 'the last words come before the end');
    // Whatever was still held back is sent and written now: nothing comes after the end.
    await service.flush();
    assert.equal(events.at(-1)?.type, 'done');
    const saved = await read();
    assert.deepEqual(
      saved.slice(-2).map((event) => event.type),
      ['text', 'done'],
    );
    assert.equal(saved.at(-2)?.text, words);
  },
);

// A stand-in whose turn spawns a sub-agent: the child's thread streams its own reply
// and finishes its turn on the same connection while the parent's turn goes on.
const subAgentFixture = `#!/usr/bin/env node
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (!m.method || m.id === undefined) return;
  const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
  const result = m.method.startsWith('thread/') ? {thread:{id:'parent-thread'}}
    : m.method === 'turn/start' ? {turn:{id:'parent-turn'}} : {};
  send({id:m.id,result});
  if (m.method !== 'turn/start') return;
  const parent = {threadId:'parent-thread',turnId:'parent-turn'};
  const child = {threadId:'child-thread',turnId:'child-turn'};
  send({method:'item/agentMessage/delta',params:{...parent,itemId:'a',delta:'before '}});
  const spawn = {type:'collabAgentToolCall',id:'spawn-1',tool:'spawnAgent',status:'inProgress'};
  send({method:'item/started',params:{...parent,item:spawn}});
  send({method:'turn/started',params:{threadId:'child-thread',turn:{id:'child-turn',status:'inProgress'}}});
  send({method:'item/agentMessage/delta',params:{...child,itemId:'c',delta:'child '}});
  send({method:'item/started',params:{...child,item:{type:'commandExecution',id:'child-command'}}});
  send({method:'turn/completed',params:{threadId:'child-thread',turn:{id:'child-turn',status:'completed'}}});
  setTimeout(() => {
    send({method:'item/completed',params:{...parent,item:{...spawn,status:'completed'}}});
    send({method:'item/agentMessage/delta',params:{...parent,itemId:'b',delta:'after'}});
    send({method:'turn/completed',params:{threadId:'parent-thread',turn:{id:'parent-turn',status:'completed'}}});
  }, 300);
});
`;

test(
  'A sub-agent finishing its turn does not end the run, and its words stay out of the reply',
  posixOnly,
  async (t) => {
    const { events } = await runWith(t, 'codex', subAgentFixture);
    const words = events
      .filter((event) => event.type === 'text')
      .map((event) => event.text)
      .join('');
    assert.equal(words, 'before after');
    const calls = events.filter((event) => event.type === 'tool').map((event) => event.call);
    assert.deepEqual(calls, ['spawn-1', 'spawn-1']);
  },
);

test('A Codex notice is the run’s when it names the run’s thread and turn, or neither', () => {
  const run = { threadId: 'parent', turnId: 'turn' };
  assert.equal(ownCodexNotice(run, {}), true);
  assert.equal(ownCodexNotice(run, { threadId: 'parent', turnId: 'turn' }), true);
  assert.equal(ownCodexNotice(run, { threadId: 'parent', turn: { id: 'turn' } }), true);
  assert.equal(ownCodexNotice(run, { threadId: 'child', turn: { id: 'turn' } }), false);
  assert.equal(ownCodexNotice(run, { threadId: 'parent', turn: { id: 'earlier' } }), false);
  // Before the turn's id is known, the thread decides.
  assert.equal(ownCodexNotice({ threadId: 'parent' }, { threadId: 'parent', turnId: 'x' }), true);
  assert.equal(ownCodexNotice({ threadId: 'parent' }, { threadId: 'child', turnId: 'x' }), false);
});

// A protocol stand-in for Claude Code's stream-json side: one turn calls Bash, whose
// result is an error, and Read, whose result is not, then replies. No model runs.
const claudeStepsFixture = `#!/usr/bin/env node
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
const session = 'fixture-session';
const message = (type, uuid, content) => send({type,parent_tool_use_id:null,session_id:session,uuid,message:type === 'user' ? {role:'user',content} : {id:uuid,type:'message',role:'assistant',model:'fixture',content,stop_reason:null,stop_sequence:null,usage:{}}});
const lines = require('node:readline').createInterface({input:process.stdin});
lines.on('line', line => {
  const m = JSON.parse(line);
  if (m.type === 'control_request')
    return send({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{}}});
  if (m.type !== 'user') return;
  send({type:'system',subtype:'init',session_id:session});
  message('assistant', 'calls', [
    {type:'tool_use',id:'bash-1',name:'Bash',input:{command:'ls missing-folder'}},
    {type:'tool_use',id:'read-1',name:'Read',input:{file_path:'note.md'}},
  ]);
  message('user', 'results', [
    {type:'tool_result',tool_use_id:'bash-1',is_error:true,content:'ls: cannot access missing-folder'},
    {type:'tool_result',tool_use_id:'read-1',content:'# Fixture'},
  ]);
  message('assistant', 'reply', [{type:'text',text:'done'}]);
  send({type:'result',subtype:'success',result:'done',is_error:false,session_id:session,duration_ms:1,duration_api_ms:0,num_turns:1,total_cost_usd:0,usage:{},modelUsage:{},permission_denials:[]});
});
lines.on('close', () => process.exit(0));
`;

test(
  'A Claude Code tool result marked as an error is a failed step, in the run and in its record',
  posixOnly,
  async (t) => {
    const { events, read } = await runWith(t, 'claude', claudeStepsFixture);
    const failed = (shown: AgentEvent[]) =>
      logItems(shown)
        .flatMap((item) => (item.kind === 'steps' ? item.steps : []))
        .map((step) => [step.event.text, stepView(step.event, step.result).failed]);
    assert.deepEqual(failed(events), [
      ['Bash', true],
      ['Read', false],
    ]);
    // The saved conversation reads the same.
    assert.deepEqual(failed(await read()), [
      ['Bash', true],
      ['Read', false],
    ]);
  },
);

test(
  'a session is called as Claude Code calls it once its turn has ended, in the folder of the account it ran with',
  posixOnly,
  async (t) => {
    const config = await mkdtemp(path.join(tmpdir(), 'irori claude config '));
    const named = { CLAUDE_CONFIG_DIR: config, IRORI_FIXTURE_TITLE: '文言の点検' };
    const before = Object.keys(named).map((key) => [key, process.env[key]] as const);
    Object.assign(process.env, named);
    t.after(async () => {
      for (const [key, value] of before)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      await rm(config, { recursive: true, force: true });
    });
    const fixture = pathToFileURL(path.resolve('tests/fixtures/claude-sub-agents.mjs')).href;
    const { name } = await runWith(
      t,
      'claude',
      `#!/usr/bin/env node\nimport(${JSON.stringify(fixture)}).then((m) => m.run());\n`,
    );
    assert.equal(await name(), '文言の点検');
  },
);

test(
  "Claude Code's sub-agents keep their own steps, and one in the background ends when Claude Code says so, in the run and in its record",
  posixOnly,
  async (t) => {
    const fixture = pathToFileURL(path.resolve('tests/fixtures/claude-sub-agents.mjs')).href;
    const { events, read } = await runWith(
      t,
      'claude',
      `#!/usr/bin/env node\nimport(${JSON.stringify(fixture)}).then((m) => m.run());\n`,
    );
    const shown = (log: AgentEvent[]) =>
      agentRows(log).map((row) => {
        const { brief, steps, report } = agentPart(log, row);
        return [row.label, row.state, brief?.slice(0, 6), steps.map((step) => step.text), report];
      });
    const expected = [
      [
        'アカウントと接続の文言を点検',
        'reported',
        '設定の「アカ',
        ['Read', 'Read の結果'],
        '文言 61 組のうち、**直した方がよいもの 12 組**。',
      ],
      [
        '表示とエディタの文言を点検',
        'reported',
        '設定の「表示',
        ['Grep'],
        '文言 48 組のうち、直した方がよいもの 11 組。',
      ],
    ];
    assert.deepEqual(shown(events), expected);
    assert.deepEqual(shown(await read()), expected);
    // Its call answered at once, before it had worked: that is not how long it took.
    const background = events.filter((event) => event.call === 'display');
    assert.deepEqual(
      background.map((event) => !!event.result),
      [false, false, true],
    );
    assert.equal(agentRows(events)[1].endedAt, background[2].at);
  },
);
