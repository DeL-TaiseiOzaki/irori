import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { AgentService } from '../src/agents/service';
import { launch, killTree } from '../src/agents/process';
import { Rpc } from '../src/agents/rpc';
import { PiRpc } from '../src/agents/pi';
import { claudeRefusesBypass } from '../src/agents/service';
import { claudeUser } from './fixtures/claude-user';

test('Claude Code refuses to skip its permission checks only as root outside a sandbox it is told of', () => {
  assert.equal(claudeRefusesBypass({}, 0), true);
  assert.equal(claudeRefusesBypass({ IS_SANDBOX: '1' }, 0), false);
  assert.equal(claudeRefusesBypass({ CLAUDE_CODE_BUBBLEWRAP: '1' }, 0), false);
  assert.equal(claudeRefusesBypass({}, 1000), false);
});

test(
  'Claude SDK bypass requires explicit selection and still routes structured questions',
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
    for (const [access, uid, sandbox] of [
      ['default', 1000, null],
      ['full-access', 1000, null],
      ['full-access', 0, '1'],
      ['default', 0, null],
    ] as const) {
      user(uid);
      let resolve!: () => void;
      const done = new Promise<void>((finish) => {
        resolve = finish;
      });
      let questions = 0;
      let outcome: string | undefined;
      const service = new AgentService(files, (event) => {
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

test('Both native JSONL envelopes preserve fragmented UTF-8 and bound records before a newline', async () => {
  for (const provider of ['codex', 'pi']) {
    for (const oversized of [false, true]) {
      const child = launch(
        process.execPath,
        [
          '-e',
          `
        process.stdin.once('data', () => {
          if (${oversized}) { process.stdout.write('x'.repeat(8 * 1024 * 1024 + 1)); return; }
          const response = ${
            provider === 'pi'
              ? "{ type: 'response', id: '1', success: true, data: '日本語' }"
              : "{ id: 1, result: '日本語' }"
          };
          const bytes = Buffer.from(JSON.stringify(response) + '\\r\\n');
          let i = 0;
          const timer = setInterval(() => { process.stdout.write(bytes.subarray(i, ++i)); if(i === bytes.length) clearInterval(timer); }, 1);
        });
      `,
        ],
        process.cwd(),
      );
      const abort = new AbortController();
      const rpc =
        provider === 'pi'
          ? new PiRpc(
              child,
              () => {},
              () => {},
              abort.signal,
            )
          : new Rpc(child, () => {});
      try {
        const request = rpc.request('probe', {});
        if (oversized) {
          await assert.rejects(request, /exceeds limit/);
          await assert.rejects(rpc.request('again', {}), /stopped/);
        } else assert.equal(await request, '日本語');
      } finally {
        rpc.fail(Error('Test ended'));
        await killTree(child);
      }
    }
  }
});
test('RPC rejects pending requests after process crash and handles fragmented JSON lines', async () => {
  const child = launch(
    process.execPath,
    [
      '-e',
      `process.stdin.once('data',()=>{process.stdout.write('{"id":1,"res');setTimeout(()=>{process.stdout.write('ult":{"ready":true}}\\n');},10);});`,
    ],
    process.cwd(),
  );
  const rpc = new Rpc(child, () => {});
  try {
    assert.deepEqual(await rpc.request('initialize', {}), { ready: true });
    const pending = assert.rejects(rpc.request('wait', {}), /exited/);
    await killTree(child);
    await pending;
  } finally {
    await killTree(child);
  }
});
test('A cancelled startup releases the mutation lock without launching a provider', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori agent lock '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  await mkdir(root);
  const s = await files.register(root, 'KB', 'personal');
  let outcome = '';
  const service = new AgentService(files, (e) => {
    if (e.type === 'done') outcome = e.outcome!;
  });
  const input = { scopeId: s.scopeId, agent: 'codex' as const, prompt: 'Do nothing' };
  assert.throws(
    () => service.start({ ...input, agent: 'pi', access: 'full-access' }),
    /対応していません/,
  );
  await assert.rejects(
    service.queueMessage({ ...input, agent: 'pi', access: 'full-access' }),
    /対応していません/,
  );
  assert.throws(() => service.start({ ...input, access: 'invented' as never }));
  assert.equal(
    service.anyBusy,
    false,
    'invalid policies are rejected before recording or launching',
  );
  const conversationId = service.createConversation(s.scopeId, 'codex');
  service.start({ ...input, conversationId });
  assert.throws(() => service.start({ ...input, conversationId }), /会話は実行中/);
  await service.cancel();
  assert.equal(service.busy(s.scopeId), false);
  assert.equal(outcome, 'cancelled');
});
test('Conversations run side by side; a second run in one conversation is refused', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori parallel runs '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const roots = [path.join(base, 'personal'), path.join(base, 'team')];
  for (const root of roots) await mkdir(root);
  const personal = await files.register(roots[0], 'Personal', 'personal');
  const team = await files.register(roots[1], 'Team', 'team');
  const outcomes = new Map<string, string>();
  const service = new AgentService(files, (e) => {
    if (e.type === 'done') outcomes.set(e.runId, e.outcome!);
  });
  const instruction = { agent: 'codex' as const, prompt: 'Do nothing' };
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
});
