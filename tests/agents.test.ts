import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { AgentService } from '../src/agents/service';
import { launch, killTree } from '../src/agents/process';
import { Rpc } from '../src/agents/rpc';
import { requireAgentAccess } from '../src/domain/agent-access';
import { agentIds, agentNames, type AgentAccess, type AgentEvent } from '../src/domain/types';
import { claudeUser } from './fixtures/claude-user';

test(
  'Claude Code skips its permission checks only in full access, and its questions reach the person either way',
  {
    skip: process.platform === 'win32' ? 'POSIX executable fixture' : false,
    timeout: 20000,
  },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori claude access '));
    const previous = process.env.PATH;
    const bin = path.join(base, 'bin');
    const root = path.join(base, 'KB');
    await mkdir(bin);
    await mkdir(root);
    // Exercise the installed SDK's real protocol with an explicit local CLI stand-in, never a model.
    await writeFile(
      path.join(bin, 'claude'),
      `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync('arguments.json', JSON.stringify(process.argv.slice(2)));
fs.writeFileSync('sandbox.json', JSON.stringify(process.env.IS_SANDBOX ?? null));
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
const timer = setTimeout(() => process.exit(2), 5000);
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const message = JSON.parse(line);
  if (message.type === 'control_request') {
    send({type:'control_response',response:{subtype:'success',request_id:message.request_id,response:{}}});
  }
  if (message.type === 'user') {
    send({type:'system',subtype:'init',session_id:'fixture-session'});
    if (!process.argv.includes('bypassPermissions')) {
      send({type:'control_request',request_id:'withdrawn',request:{subtype:'can_use_tool',tool_name:'Read',tool_use_id:'read',input:{file_path:'note.md'}}});
      send({type:'control_cancel_request',request_id:'withdrawn'});
    }
    send({type:'control_request',request_id:'fixture-question',request:{subtype:'can_use_tool',tool_name:'AskUserQuestion',tool_use_id:'fixture-tool',input:{questions:[{question:'Fixture question?',options:[{label:'Choice'}]}]}}});
  }
  if (message.type === 'control_response' && message.response.request_id === 'fixture-question') {
    fs.writeFileSync('answer.json', JSON.stringify(message.response));
    send({type:'result',subtype:'success',result:'Fixture complete',is_error:false,session_id:'fixture-session',duration_ms:1,duration_api_ms:0,num_turns:1,total_cost_usd:0,usage:{},modelUsage:{},permission_denials:[]});
    clearTimeout(timer);
  }
});
`,
      { mode: 0o700 },
    );
    process.env.PATH = bin + path.delimiter + previous;
    t.after(async () => {
      if (previous === undefined) delete process.env.PATH;
      else process.env.PATH = previous;
      await rm(base, { recursive: true, force: true });
    });
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const space = await files.register(root, 'Fixture', 'personal');
    // Full access skips Claude Code's checks; as root, where it would not start
    // so, it is told it may (IS_SANDBOX). A question still asks either way.
    const user = claudeUser(t, 1000);
    const runs: [access: AgentAccess, uid: number, sandbox: string | null, bubblewrap?: string][] =
      [
        ['default', 1000, null],
        ['full-access', 1000, null],
        ['full-access', 0, '1'],
        ['default', 0, null],
        // In Claude Code's own sandbox it starts as root by itself.
        ['full-access', 0, null, '1'],
      ];
    for (const [access, uid, sandbox, bubblewrap] of runs) {
      user(uid);
      // `claudeUser` puts back what was there before the test.
      if (bubblewrap) process.env.CLAUDE_CODE_BUBBLEWRAP = bubblewrap;
      let resolve!: () => void;
      const done = new Promise<void>((finish) => {
        resolve = finish;
      });
      let questions = 0;
      let permission: string | undefined;
      let withdrawn = false;
      let outcome: string | undefined;
      const service = new AgentService(files, (event) => {
        if (event.type === 'permission') permission = event.requestId;
        if (permission && event.resolved === permission && !questions) withdrawn = true;
        if (event.type === 'question') {
          questions++;
          service.respond(event.requestId!, true, { 'Fixture question?': 'Choice' });
        }
        if (event.type === 'done') outcome = event.outcome;
        if (event.type === 'done') resolve();
      });
      t.after(() => service.cancel());
      service.start({
        scopeId: space.scopeId,
        agent: 'claude',
        prompt: 'No-model argv fixture',
        access,
      });
      await done;
      assert.equal(outcome, 'completed');
      assert.equal(
        withdrawn,
        access === 'default',
        'the CLI withdrew its permission before asking',
      );
      assert.equal(questions, 1, 'full access never substitutes an answer to a user question');
      assert.equal(
        JSON.parse(await readFile(path.join(root, 'answer.json'), 'utf8')).response.updatedInput
          .answers['Fixture question?'],
        'Choice',
      );
      const args: string[] = JSON.parse(await readFile(path.join(root, 'arguments.json'), 'utf8'));
      const bypass = access === 'full-access';
      assert.equal(
        args[args.indexOf('--permission-mode') + 1],
        bypass ? 'bypassPermissions' : 'default',
      );
      assert.equal(args.includes('--allow-dangerously-skip-permissions'), bypass);
      assert.equal(JSON.parse(await readFile(path.join(root, 'sandbox.json'), 'utf8')), sandbox);
    }
  },
);

test(
  'Claude Code writes only once the person allows it: refused, the file is not made',
  {
    skip: process.platform === 'win32' ? 'POSIX executable fixture' : false,
    timeout: 20000,
  },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori claude refusal '));
    const previous = process.env.PATH;
    t.after(async () => {
      process.env.PATH = previous;
      await rm(base, { recursive: true, force: true });
    });
    const bin = path.join(base, 'bin');
    const root = path.join(base, 'KB');
    await mkdir(bin);
    await mkdir(root);
    // Given a handed task, the stand-in asks for one Write and does it only when allowed.
    await writeFile(
      path.join(bin, 'claude'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/claude-your-ai.mjs')).href)}).then(m=>m.run());\n`,
      { mode: 0o700 },
    );
    process.env.PATH = bin + path.delimiter + previous;
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const { scopeId } = await files.register(root, 'KB', 'personal');
    const file = path.join(root, 'Knowledge_Base', 'from-your-ai.md');
    for (const allow of [false, true]) {
      const events: AgentEvent[] = [];
      let ended!: () => void;
      const done = new Promise<void>((resolve) => (ended = resolve));
      const service = new AgentService(files, (event) => {
        events.push(event);
        if (event.type === 'permission') service.respond(event.requestId!, allow);
        if (event.type === 'done') ended();
      });
      t.after(() => service.cancel());
      service.start({
        scopeId,
        agent: 'claude',
        prompt: 'irori: the irori agent handed you this task.',
      });
      await done;
      assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events.slice(-3)));
      const asked = events.filter((event) => event.type === 'permission');
      assert.deepEqual(
        asked.map((event) => event.target),
        [file],
      );
      const log = (await readFile(path.join(root, 'your-ai-fixture.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      assert.deepEqual(log.at(-1), { written: allow }, `allowed: ${allow}`);
      assert.equal(existsSync(file), allow);
      const { events: kept } = await service.conversation(scopeId, 'claude');
      assert.equal(
        kept.filter((event) => event.decision).at(-1)?.decision,
        allow ? 'allowed' : 'denied',
      );
    }
  },
);

test(
  "A background sub-agent's write after the turn's result still reaches irori's hook",
  {
    skip: process.platform === 'win32' ? 'POSIX executable fixture' : false,
    timeout: 20000,
  },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori claude background '));
    const previous = {
      path: process.env.PATH,
      ceiling: process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS,
    };
    const bin = path.join(base, 'bin');
    const root = path.join(base, 'KB');
    await mkdir(bin);
    await mkdir(root);
    // As Claude Code does: the turn ends with a result while a background sub-agent
    // works on, the session stays "running" until that agent is done, and a hook is
    // answered only while the SDK keeps its input open. Once that input ends, Claude
    // Code cancels the tool whose hook it was asking ("control stream closed").
    await writeFile(
      path.join(bin, 'claude'),
      `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
const log = value => fs.appendFileSync('background.jsonl', JSON.stringify(value) + '\\n');
const state = value => send({type:'system',subtype:'session_state_changed',state:value,session_id:'fixture-session',sdk_host_only:true});
log({ceiling: process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS ?? null});
setTimeout(() => process.exit(2), 10000).unref();
let hooks = {};
let next = 0;
let closed = false;
let finished = false;
const pending = new Map();
const request = body => new Promise(resolve => {
  if (closed) return resolve('closed');
  const id = 'fixture-' + ++next;
  pending.set(id, resolve);
  send({type:'control_request',request_id:id,request:body});
});
const lines = require('node:readline').createInterface({input:process.stdin});
lines.on('close', () => {
  closed = true;
  for (const resolve of pending.values()) resolve('closed');
  pending.clear();
  log({stdin:'closed'});
  if (finished) process.exit(0);
});
lines.on('line', line => {
  const message = JSON.parse(line);
  if (message.type === 'control_response') {
    const resolve = pending.get(message.response.request_id);
    pending.delete(message.response.request_id);
    resolve?.(message.response.response);
    return;
  }
  if (message.type === 'control_request') {
    if (message.request && message.request.subtype === 'initialize') hooks = message.request.hooks || {};
    send({type:'control_response',response:{subtype:'success',request_id:message.request_id,response:{}}});
  }
  if (message.type === 'user') {
    state('running');
    send({type:'system',subtype:'init',session_id:'fixture-session'});
    send({type:'result',subtype:'success',result:'A survey runs in the background',is_error:false,session_id:'fixture-session',duration_ms:1,duration_api_ms:0,num_turns:1,total_cost_usd:0,usage:{},modelUsage:{},permission_denials:[]});
    setTimeout(async () => {
      const ids = (hooks.PreToolUse || [])
        .filter(matcher => !matcher.matcher || new RegExp('^(' + matcher.matcher + ')$').test('Write'))
        .flatMap(matcher => matcher.hookCallbackIds);
      const input = {file_path: path.join(process.cwd(), 'survey.md'), content: '# Survey\\n'};
      const outputs = [];
      for (const id of ids)
        outputs.push(await request({subtype:'hook_callback',callback_id:id,input:{hook_event_name:'PreToolUse',session_id:'fixture-session',transcript_path:'',cwd:process.cwd(),tool_name:'Write',tool_input:input,tool_use_id:'toolu-survey',agent_id:'fixture-agent'}}));
      const cancelled = outputs.includes('closed');
      if (!cancelled) fs.writeFileSync(input.file_path, input.content);
      log({hooks: ids.length, cancelled});
      finished = true;
      state('idle');
      if (closed) process.exit(0);
    }, 800);
  }
});
`,
      { mode: 0o700 },
    );
    process.env.PATH = bin + path.delimiter + previous.path;
    // The SDK stops waiting for a busy session this long after the turn's result
    // (ten minutes unless set); shortened here so the test sees it.
    process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '200';
    t.after(async () => {
      if (previous.path === undefined) delete process.env.PATH;
      else process.env.PATH = previous.path;
      if (previous.ceiling === undefined) delete process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
      else process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = previous.ceiling;
      await rm(base, { recursive: true, force: true });
    });
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const space = await files.register(root, 'Fixture', 'personal');
    let resolve!: () => void;
    const done = new Promise<void>((finish) => {
      resolve = finish;
    });
    let outcome: string | undefined;
    const service = new AgentService(files, (event) => {
      if (event.type === 'done') {
        outcome = event.outcome;
        resolve();
      }
    });
    t.after(() => service.cancel());
    service.start({
      scopeId: space.scopeId,
      agent: 'claude',
      prompt: 'Survey in the background',
      access: 'full-access',
    });
    await done;
    assert.equal(outcome, 'completed');
    const log = (await readFile(path.join(root, 'background.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.deepEqual(log.slice(1), [{ hooks: 1, cancelled: false }, { stdin: 'closed' }]);
    assert.equal(await readFile(path.join(root, 'survey.md'), 'utf8'), '# Survey\n');
    // Claude Code waits for its background agents as long as the SDK does.
    assert.deepEqual(log[0], { ceiling: '0' });
  },
);

test("Codex's JSON lines are read whole however they are cut, and a record over 8 MiB or the CLI's end rejects what waits", async (t) => {
  const connect = (script: string) => {
    const child = launch(process.execPath, ['-e', script], process.cwd());
    const rpc = new Rpc(child, () => {});
    t.after(async () => {
      rpc.fail(Error('Test ended'));
      await killTree(child);
    });
    return { child, rpc };
  };
  // One byte at a time: cut inside a character, a key and the line's end.
  const cut = connect(`
    process.stdin.once('data', () => {
      const bytes = Buffer.from(JSON.stringify({ id: 1, result: '日本語' }) + '\\r\\n');
      let i = 0;
      const timer = setInterval(() => { process.stdout.write(bytes.subarray(i, ++i)); if(i === bytes.length) clearInterval(timer); }, 1);
    });
  `);
  assert.equal(await cut.rpc.request('probe', {}), '日本語');
  const pending = assert.rejects(cut.rpc.request('wait', {}), /プロセスが終了しました/);
  await killTree(cut.child);
  await pending;

  const endless = connect(
    `process.stdin.once('data', () => process.stdout.write('x'.repeat(8 * 1024 * 1024 + 1)));`,
  );
  await assert.rejects(endless.rpc.request('probe', {}), /上限（8 MiB）/);
  await assert.rejects(endless.rpc.request('again', {}), /終了しています/);
});

test('A conversation takes one run at a time beside the others, and a run stopped before its CLI starts ends as stopped', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori parallel runs '));
  const previous = process.env.PATH;
  t.after(async () => {
    process.env.PATH = previous;
    await rm(base, { recursive: true, force: true });
  });
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const roots = [path.join(base, 'personal'), path.join(base, 'team')];
  for (const root of roots) await mkdir(root);
  const personal = await files.register(roots[0], 'Personal', 'personal');
  const team = await files.register(roots[1], 'Team', 'team');
  // Stand-ins that only say they were started: a stop that comes late starts no real CLI.
  const bin = path.join(base, 'bin');
  const started = path.join(base, 'started');
  await mkdir(bin);
  for (const cli of ['codex', 'claude'])
    await writeFile(path.join(bin, cli), `#!/bin/sh\necho ${cli} >> '${started}'\n`, {
      mode: 0o700,
    });
  process.env.PATH = bin;
  const outcomes = new Map<string, string>();
  const service = new AgentService(files, (e) => {
    if (e.type === 'done') outcomes.set(e.runId, e.outcome!);
  });
  t.after(() => service.cancel());
  const instruction = { agent: 'codex' as const, prompt: 'Do nothing' };
  assert.throws(() =>
    service.start({ ...instruction, scopeId: personal.scopeId, access: 'invented' as never }),
  );
  assert.equal(service.anyBusy, false, 'an unknown access is refused before anything is recorded');
  // The request's form refused that one. The rule each run's access then passes refuses, by
  // the CLI's name, what that CLI does not offer.
  for (const agent of agentIds)
    assert.throws(
      () => requireAgentAccess(agent, 'invented' as never),
      new RegExp(`${agentNames[agent]} はこのアクセス設定に対応していません`),
      agent,
    );
  const first = service.createConversation(personal.scopeId, 'codex');
  const second = service.createConversation(personal.scopeId, 'claude');
  const runs = [
    service.start({ ...instruction, scopeId: personal.scopeId, conversationId: first }),
    service.start({
      ...instruction,
      agent: 'claude',
      scopeId: personal.scopeId,
      conversationId: second,
    }),
    service.start({ ...instruction, scopeId: team.scopeId }),
  ];
  assert.deepEqual(
    service.runningScopes().sort(),
    [personal.scopeId, team.scopeId].sort(),
    'both spaces run at once, the personal one in two conversations',
  );
  assert.throws(
    () => service.start({ ...instruction, scopeId: personal.scopeId, conversationId: first }),
    /会話は実行中/,
    'a conversation that is running refuses a second run',
  );
  // Cancel synchronously, before any run reaches a provider launch.
  const stopFirst = service.cancel(personal.scopeId, first);
  assert.equal(service.busy(personal.scopeId), true, "the space's other conversation goes on");
  const stopRest = [service.cancel(personal.scopeId), service.cancel(team.scopeId)];
  await Promise.all([stopFirst, ...stopRest]);
  assert.equal(service.anyBusy, false);
  assert.deepEqual(
    runs.map((id) => outcomes.get(id)),
    ['cancelled', 'cancelled', 'cancelled'],
    'each run reports its own outcome',
  );
  await assert.rejects(readFile(started, 'utf8'), { code: 'ENOENT' }, 'no CLI was started');
});

test('A conversation just made opens empty until its first instruction, in its own vault alone', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori made conversation '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const scopes: string[] = [];
  for (const name of ['Mine', 'Other']) {
    await mkdir(path.join(base, name));
    scopes.push((await files.register(path.join(base, name), name)).scopeId);
  }
  const service = new AgentService(files, () => {});
  t.after(() => service.cancel());
  const id = service.createConversation(scopes[0], 'codex');
  const { events, queued, access, session, ...made } = await service.conversation(
    scopes[0],
    'codex',
    id,
  );
  assert.equal(made.id, id);
  assert.deepEqual([events, queued, access, session.state], [[], [], undefined, 'empty']);
  await assert.rejects(service.conversation(scopes[1], 'codex', id), /別の持ち主/);
});
