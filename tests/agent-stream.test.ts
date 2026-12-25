import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentService, itemEnd, itemStart, ownCodexNotice } from '../src/agents/service';
import { FileService } from '../src/host/files';
import { logItems } from '../src/domain/agent-log';
import { stepView } from '../src/domain/agent-steps';
import type { AgentEvent } from '../src/domain/types';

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
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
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
    await writeFile(path.join(bin, 'codex'), codexFixture, { mode: 0o700 });
    process.env.PATH = bin + path.delimiter + previous;
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const space = await files.register(root, 'KB', 'personal');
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
    service.start({ scopeId: space.scopeId, agent: 'codex', prompt: 'Stream fixture' });
    await completed;
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events.slice(-3)));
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
    const saved = await service.conversation(space.scopeId, 'codex');
    const replies = saved.events.filter((event) => event.type === 'text');
    assert.deepEqual(
      replies.map((event) => event.text),
      [expected('first'), expected('second')],
    );
    assert.deepEqual(
      saved.events.slice(-4).map((event) => event.type),
      ['tool', 'tool', 'text', 'done'],
    );
    assert.equal(saved.events.filter((e) => e.type === 'tool')[0].details?.includes('diff'), false);
  },
);

test('What item/started keeps of an item: everything but its output and diffs', () => {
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
});

test('What item/completed keeps of an item: all of it, its outputs last', () => {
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
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori agent late words '));
    const previous = process.env.PATH;
    t.after(async () => {
      process.env.PATH = previous;
      await rm(base, { recursive: true, force: true });
    });
    const bin = path.join(base, 'bin');
    const root = path.join(base, 'KB');
    await mkdir(bin);
    await mkdir(root);
    await writeFile(path.join(bin, 'codex'), lateFixture, { mode: 0o700 });
    process.env.PATH = bin + path.delimiter + previous;
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const space = await files.register(root, 'KB', 'personal');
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
    service.start({ scopeId: space.scopeId, agent: 'codex', prompt: 'Late words fixture' });
    await completed;
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events.slice(-3)));
    const words = events
      .filter((event) => event.type === 'text')
      .map((event) => event.text)
      .join('');
    assert.ok(words.startsWith('early '));
    assert.ok(words.endsWith('late29 '), words);
    assert.equal(events.at(-2)?.type, 'text', 'the last words come before the end');
    // Nothing is sent or written after the end.
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(events.at(-1)?.type, 'done');
    const saved = await service.conversation(space.scopeId, 'codex');
    assert.deepEqual(
      saved.events.slice(-2).map((event) => event.type),
      ['text', 'done'],
    );
    assert.equal(saved.events.at(-2)?.text, words);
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
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori agent sub-agent '));
    const previous = process.env.PATH;
    t.after(async () => {
      process.env.PATH = previous;
      await rm(base, { recursive: true, force: true });
    });
    const bin = path.join(base, 'bin');
    const root = path.join(base, 'KB');
    await mkdir(bin);
    await mkdir(root);
    await writeFile(path.join(bin, 'codex'), subAgentFixture, { mode: 0o700 });
    process.env.PATH = bin + path.delimiter + previous;
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const space = await files.register(root, 'KB', 'personal');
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
    service.start({ scopeId: space.scopeId, agent: 'codex', prompt: 'Sub-agent fixture' });
    await completed;
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events.slice(-3)));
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
  { skip: process.platform === 'win32' && 'POSIX protocol fixture executable', timeout: 30000 },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori claude steps '));
    const previous = process.env.PATH;
    t.after(async () => {
      process.env.PATH = previous;
      await rm(base, { recursive: true, force: true });
    });
    const bin = path.join(base, 'bin');
    const root = path.join(base, 'KB');
    await mkdir(bin);
    await mkdir(root);
    await writeFile(path.join(bin, 'claude'), claudeStepsFixture, { mode: 0o700 });
    process.env.PATH = bin + path.delimiter + previous;
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const space = await files.register(root, 'KB', 'personal');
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
    const conversationId = service.createConversation(space.scopeId, 'claude');
    service.start({ scopeId: space.scopeId, agent: 'claude', conversationId, prompt: 'Steps' });
    await completed;
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events.slice(-3)));
    const failed = (shown: AgentEvent[]) =>
      logItems(shown)
        .flatMap((item) => (item.kind === 'steps' ? item.steps : []))
        .map((step) => [step.event.text, stepView(step.event, step.result).failed]);
    assert.deepEqual(failed(events), [
      ['Bash', true],
      ['Read', false],
    ]);
    // The saved conversation reads the same.
    const saved = await service.conversation(space.scopeId, 'claude', conversationId);
    assert.deepEqual(failed(saved.events), [
      ['Bash', true],
      ['Read', false],
    ]);
  },
);
