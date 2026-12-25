import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { YourAiService } from '../src/host/you';
import { SearchService } from '../src/host/search';
import { SchemaSettingsService } from '../src/host/schema-settings';
import { spaceFolder } from '../src/host/schema-folder';
import { AgentService } from '../src/agents/service';
import { codexHookTrust } from '../src/agents/hook-bridge';
import { patchFiles } from '../src/agents/tool-names';
import { version } from '../src/agents/process';
import { sharedSchemaId } from '../src/domain/you';
import type { AgentEvent, AgentId, StartRun } from '../src/domain/types';

// Protocol fixtures stand in for each CLI; no model runs. They do with irori's
// hooks, scripts and words what each CLI's source says it does (ADR 058).
const posix = { skip: process.platform === 'win32' && 'POSIX executable fixtures', timeout: 60000 };
const fixture = pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href;
const skill = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\nDo it.\n`;
const hooksJson = (hooks: Record<string, unknown>) => JSON.stringify({ hooks }, null, 2) + '\n';

async function harness(t: TestContext) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori schema reach ')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const bin = path.join(base, 'bin');
  await mkdir(home);
  await mkdir(bin);
  // Codex's app server, as the stand-in below; a test of another CLI writes its own.
  await writeFile(path.join(bin, 'codex'), codexStandIn, { mode: 0o700 });
  const old = process.env.PATH;
  process.env.PATH = bin + path.delimiter + old;
  t.after(() => {
    process.env.PATH = old;
  });
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const you = new YourAiService(path.join(base, 'device'), home);
  const settings = new SchemaSettingsService(files, new SearchService(files), async (scopeId) =>
    scopeId === sharedSchemaId
      ? you.sharedFolder()
      : you.rootOf(scopeId)
        ? you.schemaFolder()
        : spaceFolder(files, scopeId),
  );
  const kb = path.join(base, 'KB');
  await mkdir(kb);
  await writeFile(path.join(kb, 'note.md'), '# Note\n');
  const space = await files.register(kb, 'Vault', 'personal');
  const asked: string[] = [];
  let answer = true;
  const approvals: string[][] = [];
  const execute = async (agent: AgentId, prompt: string, extra: Partial<StartRun> = {}) => {
    const events: AgentEvent[] = [];
    let end!: () => void;
    const done = new Promise<void>((resolve) => {
      end = resolve;
    });
    let service!: AgentService;
    service = new AgentService(
      files,
      (event) => {
        events.push(event);
        if (event.type === 'permission' || event.type === 'question') {
          asked.push(event.text);
          void service.respond(event.requestId!, answer);
        }
        if (event.type === 'done') end();
      },
      undefined,
      undefined,
      you,
    );
    service.approveConfig = async (found) => {
      approvals.push(found.map((item) => item.label ?? item.root));
      return true;
    };
    service.nestedInstructions = (scopeId) => settings.nestedInstructions(scopeId);
    t.after(() => service.cancel());
    service.start({ scopeId: space.scopeId, agent, prompt, ...extra });
    await done;
    return events;
  };
  const lines = async (file: string) =>
    (await readFile(file, 'utf8').catch(() => ''))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  return {
    base,
    bin,
    kb,
    files,
    you,
    settings,
    space,
    execute,
    lines,
    asked,
    approvals,
    answer: (value: boolean) => {
      answer = value;
    },
  };
}

/** What the Codex stand-in was sent, in order. */
const codexLog = (lines: (file: string) => Promise<any[]>, kb: string) =>
  lines(path.join(kb, 'codex-stand-in.jsonl'));
/** The words of the turns the Codex stand-in was sent, in order. */
const codexTurns = async (lines: (file: string) => Promise<any[]>, kb: string) =>
  (await codexLog(lines, kb))
    .filter((call) => call.method === 'turn/start')
    .map(
      (call) =>
        call.params.input.find((item: { type: string }) => item.type === 'text').text as string,
    );

test(
  "a vault's rules, nested instructions and skills reach a CLI that does not load them, set through the settings",
  posix,
  async (t) => {
    const h = await harness(t);
    await h.settings.write(h.space.scopeId, 'AGENTS.md', 'VAULT-INSTRUCTIONS\n', null);
    await h.settings.write(h.space.scopeId, '.claude/rules/tone.md', 'VAULT-RULE\n', null);
    await mkdir(path.join(h.kb, 'Knowledge_Base', 'projects'), { recursive: true });
    await writeFile(path.join(h.kb, 'Knowledge_Base', 'projects', 'AGENTS.md'), 'PROJECTS\n');
    await h.settings.write(
      h.space.scopeId,
      '.agents/skills/digest/SKILL.md',
      skill('digest', 'VAULT-SKILL'),
      null,
    );
    // Codex: the rules and the nested instructions as words; it finds the skill itself.
    assert.equal((await h.execute('codex', 'first')).at(-1)?.outcome, 'completed');
    const [first] = await codexTurns(h.lines, h.kb);
    assert.match(
      first,
      /parts of the Schema of the folder you work in \([^)]+\) that Codex does not load by itself/,
    );
    assert.match(first, /<folder-rule file="[^"]+tone\.md">\nVAULT-RULE\n<\/folder-rule>/);
    assert.match(first, /- Knowledge_Base\/projects\/AGENTS\.md/);
    assert.doesNotMatch(first, /VAULT-INSTRUCTIONS/, 'Codex reads AGENTS.md itself');
    assert.doesNotMatch(first, /VAULT-SKILL/, 'and finds the skill in .agents/skills itself');
    // The same session, unchanged: one line.
    await h.execute('codex', 'second');
    const [, second] = await codexTurns(h.lines, h.kb);
    assert.match(
      second,
      /parts of the Schema of .+ given earlier in this session still apply, unchanged/,
    );
    assert.doesNotMatch(second, /VAULT-RULE/);
    // A rule changed in the settings: whole again.
    const rule = await h.settings.read(h.space.scopeId, '.claude/rules/tone.md');
    await h.settings.write(h.space.scopeId, '.claude/rules/tone.md', 'VAULT-RULE-2\n', rule.hash);
    await h.execute('codex', 'third');
    assert.match((await codexTurns(h.lines, h.kb))[2], /VAULT-RULE-2/);
    // Every rule gone: the session hears that what it was given is gone.
    const changed = await h.settings.read(h.space.scopeId, '.claude/rules/tone.md');
    await h.settings.write(h.space.scopeId, '.claude/rules/tone.md', null, changed.hash);
    await rm(path.join(h.kb, 'Knowledge_Base', 'projects', 'AGENTS.md'));
    await h.execute('codex', 'fourth');
    assert.match((await codexTurns(h.lines, h.kb))[3], /given earlier in this session are gone/);
  },
);

test(
  'a compaction makes the next request whole again, and a SessionStart hook hears it',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.you.create();
    await h.settings.write(sharedSchemaId, 'AGENTS.md', 'SHARED-INSTRUCTIONS\n', null);
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        SessionStart: [
          { matcher: 'compact', hooks: [{ type: 'command', command: 'echo AFTER-COMPACT' }] },
        ],
      }),
      null,
    );
    await h.execute('codex', 'one');
    await h.execute('codex', 'two compact-now');
    await h.execute('codex', 'three');
    const [one, two, three] = await codexTurns(h.lines, h.kb);
    assert.match(one, /SHARED-INSTRUCTIONS/);
    assert.match(two, /shared Schema given earlier in this session still applies/);
    // Codex compacted during the second request: the third hears everything whole.
    assert.match(three, /SHARED-INSTRUCTIONS/);
    assert.match(three, /<hook-context>\nAFTER-COMPACT\n<\/hook-context>/);
    assert.doesNotMatch(two, /AFTER-COMPACT/);
  },
);

test(
  "the shared Schema's hooks and the folder's own both run for a CLI, each allowed before it ran",
  posix,
  async (t) => {
    const h = await harness(t);
    await h.you.create();
    // The shared Schema guards the shell; the vault's own hook says something after an edit.
    await h.settings.write(
      sharedSchemaId,
      '.claude/settings.json',
      hooksJson({
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              {
                type: 'command',
                command: `node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const i=JSON.parse(s);if(i.tool_input.command.includes('rm -rf')){process.stderr.write('NO-RM');process.exit(2)}})"`,
              },
            ],
          },
        ],
      }),
      null,
    );
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        PostToolUse: [
          {
            matcher: 'Edit|Write',
            hooks: [{ type: 'command', command: 'echo LINT-SAYS-HI >&2; exit 2' }],
          },
        ],
      }),
      null,
    );
    const events = await h.execute('codex', 'run schema-hooks');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const log = await codexLog(h.lines, h.kb);
    assert.deepEqual(JSON.parse(log.find((m) => m.type === 'pre').stdout), {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'A PreToolUse hook of the Schema blocked this call: NO-RM',
      },
    });
    assert.equal(
      JSON.parse(log.find((m) => m.type === 'post').stdout).hookSpecificOutput.additionalContext,
      'PostToolUse hook feedback from the Schema:\nLINT-SAYS-HI',
    );
    // Both Schemas' hooks were allowed before they ran.
    const labels = h.approvals.flat();
    assert.equal(labels.length, 2);
    assert.ok(labels.some((label) => /共通 Schema|shared Schema/.test(label)));
    assert.ok(labels.some((label) => /このフォルダ|This folder/.test(label)));
  },
);

test(
  'a Stop hook keeps the turn going in the same session, and a UserPromptSubmit hook can stop or add to a request',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        Stop: [
          {
            hooks: [
              {
                type: 'command',
                command:
                  'if [ -f stopped-once ]; then exit 0; fi; touch stopped-once; echo "RUN THE TESTS" >&2; exit 2',
              },
            ],
          },
        ],
        UserPromptSubmit: [
          {
            hooks: [
              {
                type: 'command',
                command: `node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{if(JSON.parse(s).prompt.includes('forbidden')){process.stderr.write('NOT TODAY');process.exit(2)}console.log('TODAY-IS-FRIDAY')})"`,
              },
            ],
          },
        ],
      }),
      null,
    );
    const events = await h.execute('codex', 'please work');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const prompts = await codexTurns(h.lines, h.kb);
    assert.equal(prompts.length, 2);
    assert.match(
      prompts[0],
      /please work\n\nirori: context from the Schema's UserPromptSubmit hooks:\n<hook-context>\nTODAY-IS-FRIDAY\n<\/hook-context>$/,
    );
    assert.match(
      prompts[1],
      /a Stop hook of the Schema did not let your turn end yet[\s\S]*RUN THE TESTS/,
    );
    // Both turns went to one session.
    const sessions = (await codexLog(h.lines, h.kb))
      .filter((call) => call.method?.startsWith('thread/'))
      .map((call) => [call.method, call.params.threadId]);
    assert.deepEqual(sessions, [
      ['thread/start', undefined],
      ['thread/resume', 'thread-1'],
    ]);
    // A blocked request goes nowhere.
    const blocked = await h.execute('codex', 'forbidden words');
    assert.equal(blocked.at(-1)?.outcome, 'failed');
    assert.match(blocked.find((event) => event.type === 'error')?.text ?? '', /NOT TODAY/);
    assert.equal((await codexTurns(h.lines, h.kb)).length, 2);
  },
);

// --- Codex ---------------------------------------------------------------------

// Answers as Codex's app server does, and as its hook engine: hooks given in a
// thread's configuration are listed by `hooks/list` with Codex's own key and hash
// (sha256 of the sorted JSON of the normalized hook), trusted when the
// configuration's `hooks.state` names that hash; a trusted hook runs as
// `$SHELL -lc` with its event on standard input.
const codexStandIn = `#!/usr/bin/env node
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const sorted = (v) => Array.isArray(v) ? '[' + v.map(sorted).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + sorted(v[k])).join(',') + '}' : JSON.stringify(v);
const labels = { PreToolUse: 'pre_tool_use', PostToolUse: 'post_tool_use', PreCompact: 'pre_compact', SubagentStart: 'subagent_start', SubagentStop: 'subagent_stop' };
let config = {};
const log = (value) => fs.appendFileSync('codex-stand-in.jsonl', JSON.stringify(value) + '\\n');
const listed = () => {
  const hooks = config.hooks || {};
  const state = hooks.state || {};
  return Object.keys(hooks).filter((event) => event !== 'state').map((event) => {
    const handler = hooks[event][0].hooks[0];
    const identity = { event_name: labels[event], hooks: [{ ...handler, async: false }] };
    const salt = fs.existsSync('codex-salt') ? 'salt' : '';
    const currentHash = 'sha256:' + crypto.createHash('sha256').update(salt + sorted(identity)).digest('hex');
    const key = '/<session-flags>/config.toml:' + labels[event] + ':0:0';
    return { event, key, command: handler.command, enabled: true, currentHash, trustStatus: state[key] && state[key].trusted_hash === currentHash ? 'trusted' : 'untrusted' };
  });
};
const run = (event, payload) => {
  const hook = listed().find((item) => item.event === event && item.trustStatus === 'trusted');
  if (!hook) return undefined;
  const result = spawnSync('/bin/sh', ['-c', hook.command], { input: JSON.stringify({ hook_event_name: event, ...payload }), encoding: 'utf8' });
  return result.stdout;
};
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  // irori's answer to the permission this stand-in asked.
  if (!m.method && m.id === 'approval-1') {
    log({ type: 'approval', result: m.result });
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    return;
  }
  if (!m.method || m.id === undefined) return;
  log({ method: m.method, params: m.params });
  if (m.method.startsWith('thread/')) {
    config = (m.params && m.params.config) || {};
    // Asked for by a test: something this Codex started outlives it for a moment and
    // holds its pipes, so that they close after the process has gone.
    if (fs.existsSync('codex-lingers') && listed().some((hook) => hook.trustStatus !== 'trusted'))
      require('node:child_process').spawn('/bin/sh', ['-c', "trap '' TERM; sleep 10"], { stdio: 'inherit', detached: true }).unref();
    const agents = require('node:path').join(m.params.cwd, 'AGENTS.md');
    send({ id: m.id, result: { thread: { id: m.params.threadId || 'thread-1' }, instructionSources: fs.existsSync('codex-skips-agents') || !fs.existsSync(agents) ? [] : [agents] } });
    return;
  }
  if (m.method === 'hooks/list') {
    send({ id: m.id, result: { data: [{ cwd: process.cwd(), hooks: listed().map(({ event, ...hook }) => ({ ...hook, source: 'sessionFlags' })), warnings: [], errors: [] }] } });
    return;
  }
  // Each extra root holds skill folders, links followed, as .agents/skills does.
  if (m.method === 'skills/extraRoots/set') {
    if (fs.existsSync('codex-no-extra-roots')) { send({ id: m.id, error: { code: -32601, message: 'Method not found' } }); return; }
    log({ type: 'extra-roots', skills: m.params.extraRoots.flatMap((root) => fs.readdirSync(root).map((name) => ({ name, folder: fs.realpathSync(require('node:path').join(root, name)) }))) });
    send({ id: m.id, result: {} });
    return;
  }
  if (m.method === 'turn/start') {
    if (fs.existsSync('fail-turn')) { send({ id: m.id, error: { code: -1, message: 'turn refused' } }); return; }
    send({ id: m.id, result: { turn: { id: 'turn-1' } } });
    const text = m.params.input.find((item) => item.type === 'text').text;
    if (text.includes('schema-hooks')) {
      log({ type: 'pre', stdout: run('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'rm -rf data' }, tool_use_id: 'c1' }) });
      log({ type: 'post', stdout: run('PostToolUse', { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\\n*** Update File: notes/a.md\\n@@\\n-a\\n+b\\n*** End Patch' }, tool_response: 'ok', tool_use_id: 'c2' }) });
    }
    // A sub-agent Codex starts, as its own SubagentStart and SubagentStop hooks hear it.
    if (text.includes('task-hooks')) {
      log({ type: 'sub-start', stdout: run('SubagentStart', { agent_id: 'agent-1', agent_type: 'explore' }) });
      log({ type: 'sub-stop', stdout: run('SubagentStop', { agent_id: 'agent-1', agent_type: 'explore', last_assistant_message: 'Found note.md' }) });
    }
    // A tool runs during the turn, before it ends.
    if (text.includes('tool-step')) send({ method: 'item/started', params: { item: { type: 'commandExecution', id: 'step-' + Date.now(), command: 'ls' } } });
    send({ method: 'item/agentMessage/delta', params: { delta: 'done' } });
    if (text.includes('needs-approval')) {
      send({ id: 'approval-1', method: 'item/commandExecution/requestApproval', params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-1', command: 'rm -rf data', reason: 'Run rm?', ...(text.includes('with-network') && { additionalPermissions: { network: { enabled: true } } }), ...(text.includes('with-host') && { networkApprovalContext: { host: 'example.invalid', protocol: 'https' } }), ...(text.includes('with-folder') && { additionalPermissions: { fileSystem: { write: ['/srv'] } } }) } });
      return;
    }
    if (text.includes('compact-now')) send({ method: 'item/completed', params: { item: { type: 'contextCompaction', id: 'cc' } } });
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    return;
  }
  send({ id: m.id, result: {} });
});
`;

test("Codex's own trust hash for a hook is computed as Codex computes it", () => {
  // Vectors from codex-rs core/tests/suite/hooks.rs (rust-v0.167.0).
  const command = 'python3 -I -S ${PLUGIN_ROOT}/hooks/pre_tool_use_hook.py';
  const hash = (event: string) =>
    codexHookTrust(event, { type: 'command', command, timeout: 600 }, 'linux', '^Bash$').hash;
  assert.equal(
    hash('PreToolUse'),
    'sha256:c9ee1aca1b5d8c72b99df6571c87d61350b09f7f4594ae30e7250a2027e9d76b',
  );
  assert.equal(
    hash('PostToolUse'),
    'sha256:9eef43ad6f26b1f9b94f318a50445f8bb62c363da08152a2966b73d308bf42ba',
  );
  assert.equal(
    codexHookTrust('PreToolUse', { type: 'command', command: 'x', timeout: 1 }, 'linux').key,
    '/<session-flags>/config.toml:pre_tool_use:0:0',
  );
  assert.deepEqual(
    patchFiles(
      '*** Begin Patch\n*** Add File: a.md\n*** Update File: b.md\n*** Move to: c.md\n*** End Patch',
    ),
    ['a.md', 'b.md', 'c.md'],
  );
});

test(
  'Codex runs the Schema hooks through hooks of its own, trusted by their hash, and nothing goes when it would not run them',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo "NO-RM" >&2; exit 2' }] },
        ],
        PostToolUse: [
          {
            matcher: 'Edit|Write',
            hooks: [
              {
                type: 'command',
                command: `node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PostToolUse',additionalContext:'EDITED '+JSON.parse(s).tool_input.file_path}}))})"`,
              },
            ],
          },
        ],
      }),
      null,
    );
    const events = await h.execute('codex', 'run schema-hooks');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const log = await h.lines(path.join(h.kb, 'codex-stand-in.jsonl'));
    const start = log.find((m) => m.method === 'thread/start');
    // Codex keeps the whole of AGENTS.md, and holds only irori's hooks trusted, by hash.
    assert.equal(start.params.config.project_doc_max_bytes, 1048576);
    assert.equal(start.params.config.bypass_hook_trust, undefined);
    assert.deepEqual(Object.keys(start.params.config.hooks).sort(), [
      'PostToolUse',
      'PreToolUse',
      'state',
    ]);
    const pre = JSON.parse(log.find((m) => m.type === 'pre').stdout);
    assert.deepEqual(pre, {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'A PreToolUse hook of the Schema blocked this call: NO-RM',
      },
    });
    // apply_patch is an edit to a Schema hook, with the file it changes.
    const post = JSON.parse(log.find((m) => m.type === 'post').stdout);
    assert.equal(
      post.hookSpecificOutput.additionalContext,
      'PostToolUse hook feedback from the Schema:\nEDITED notes/a.md',
    );
    // Codex fingerprints otherwise: irori starts it once more with the trust Codex reported.
    // The Codex it stops closes its pipes late, after the next one has started: that end
    // is not the run's end.
    await writeFile(path.join(h.kb, 'codex-salt'), '');
    await writeFile(path.join(h.kb, 'codex-lingers'), '');
    const again = await h.execute('codex', 'run schema-hooks', {
      conversationId: undefined,
    });
    assert.equal(again.at(-1)?.outcome, 'completed', JSON.stringify(again));
    const posts = (await h.lines(path.join(h.kb, 'codex-stand-in.jsonl'))).filter(
      (m) => m.type === 'pre',
    );
    assert.equal(posts.length, 2);
    assert.match(posts[1].stdout, /NO-RM/);
    await rm(path.join(h.kb, 'codex-lingers'));
    // Codex that does not list irori's hooks: nothing is sent.
    await writeFile(
      path.join(h.bin, 'codex'),
      codexStandIn.replace(
        "if (m.method === 'hooks/list') {",
        "if (m.method === 'hooks/list' && false) {",
      ),
      { mode: 0o700 },
    );
    const turns = (await h.lines(path.join(h.kb, 'codex-stand-in.jsonl'))).filter(
      (m) => m.method === 'turn/start',
    ).length;
    const refused = await h.execute('codex', 'run schema-hooks');
    assert.equal(refused.at(-1)?.outcome, 'failed');
    assert.match(
      refused.find((event) => event.type === 'error')?.text ?? '',
      /Codex が irori のフックを受け付けなかった|Codex did not take irori's hooks/,
    );
    assert.equal(
      (await h.lines(path.join(h.kb, 'codex-stand-in.jsonl'))).filter(
        (m) => m.method === 'turn/start',
      ).length,
      turns,
    );
  },
);

test(
  'a session counts as having heard the Schema only once its CLI took the request; an AGENTS.md Codex skipped goes as words',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.you.create();
    await h.settings.write(sharedSchemaId, 'AGENTS.md', 'SHARED-INSTRUCTIONS\n', null);
    await h.settings.write(h.space.scopeId, 'AGENTS.md', 'VAULT-INSTRUCTIONS\n', null);
    // The first turn never starts: the thread exists, but it heard nothing.
    await writeFile(path.join(h.kb, 'fail-turn'), '');
    assert.equal((await h.execute('codex', 'first')).at(-1)?.outcome, 'failed');
    await rm(path.join(h.kb, 'fail-turn'));
    await h.execute('codex', 'second');
    await h.execute('codex', 'third compact-now');
    await h.execute('codex', 'fourth');
    const turns = (await h.lines(path.join(h.kb, 'codex-stand-in.jsonl')))
      .filter((m) => m.method === 'turn/start')
      .map(
        (m) => m.params.input.find((item: { type: string }) => item.type === 'text').text as string,
      );
    // The first turn was refused before Codex took it.
    assert.equal(turns.length, 4);
    assert.match(turns[1], /SHARED-INSTRUCTIONS/, 'the resumed thread never heard it');
    assert.match(turns[2], /shared Schema given earlier in this session still applies/);
    assert.match(turns[3], /SHARED-INSTRUCTIONS/, 'whole again after the compaction');
    // Codex says it loaded the vault's AGENTS.md itself.
    assert.doesNotMatch(turns[1], /VAULT-INSTRUCTIONS/);
    await writeFile(path.join(h.kb, 'codex-skips-agents'), '');
    await h.execute('codex', 'fifth');
    const last = (await h.lines(path.join(h.kb, 'codex-stand-in.jsonl')))
      .filter((m) => m.method === 'turn/start')
      .at(-1)
      .params.input.find((item: { type: string }) => item.type === 'text').text;
    assert.match(last, /<folder-instructions>\nVAULT-INSTRUCTIONS\n<\/folder-instructions>/);
  },
);

test(
  "the skills a CLI does not find itself are its own: Claude Code's links, Codex's extra root, copies in an Antigravity workspace folder",
  posix,
  async (t) => {
    const h = await harness(t);
    await writeFile(
      path.join(h.bin, 'agy'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(fixture)}).then(m=>m.run('agy'));\n`,
      { mode: 0o700 },
    );
    await h.you.create();
    for (const [name, words] of [
      ['weekly', 'SHARED-WEEKLY'],
      ['digest', 'SHARED-DIGEST'],
      ['review', 'SHARED-REVIEW'],
      ['broken', 'SHARED-BROKEN'],
    ])
      await h.settings.write(
        sharedSchemaId,
        `.agents/skills/${name}/SKILL.md`,
        skill(name, words),
        null,
      );
    // The vault's own skill of a name wins: the CLI finds it itself, even one irori
    // reports as malformed.
    await h.settings.write(
      h.space.scopeId,
      '.agents/skills/digest/SKILL.md',
      skill('digest', 'VAULT-DIGEST'),
      null,
    );
    await mkdir(path.join(h.kb, '.agents', 'skills', 'broken'), { recursive: true });
    await writeFile(
      path.join(h.kb, '.agents', 'skills', 'broken', 'SKILL.md'),
      'No front matter.\n',
    );
    // Skills the vault already had in one CLI's own skill folder (ADR 090): each
    // goes to the CLIs that do not read that folder, and wins the shared name.
    await mkdir(path.join(h.kb, '.claude', 'skills', 'review'), { recursive: true });
    await writeFile(
      path.join(h.kb, '.claude', 'skills', 'review', 'SKILL.md'),
      skill('review', 'VAULT-REVIEW'),
    );
    await mkdir(path.join(h.kb, '.codex', 'skills', 'deploy'), { recursive: true });
    await writeFile(
      path.join(h.kb, '.codex', 'skills', 'deploy', 'SKILL.md'),
      skill('deploy', 'VAULT-DEPLOY'),
    );
    const kept = (...parts: string[]) => realpath(path.join(h.kb, ...parts));
    const folderOf = async (name: string) =>
      realpath(
        path.dirname((await h.you.shared())!.skills.find((item) => item.name === name)!.path),
      );
    // Codex: an extra skill root of its app server, set before the thread starts and
    // again before it resumes. Codex names a skill by its real path: links serve.
    assert.equal((await h.execute('codex', 'codex words')).at(-1)?.outcome, 'completed');
    assert.equal((await h.execute('codex', 'codex resumes')).at(-1)?.outcome, 'completed');
    const log = await h.lines(path.join(h.kb, 'codex-stand-in.jsonl'));
    const roots = log.filter((m) => m.type === 'extra-roots');
    assert.equal(roots.length, 2);
    for (const root of roots)
      assert.deepEqual(
        root.skills.sort((a: { name: string }, b: { name: string }) =>
          a.name.localeCompare(b.name),
        ),
        [
          { name: 'review', folder: await kept('.claude', 'skills', 'review') },
          { name: 'weekly', folder: await folderOf('weekly') },
        ],
        'Codex reads .agents/skills and .codex/skills itself',
      );
    const order = log.map((m) => m.method).filter(Boolean);
    assert.deepEqual(
      order.filter((method) =>
        ['skills/extraRoots/set', 'thread/start', 'thread/resume'].includes(method),
      ),
      ['skills/extraRoots/set', 'thread/start', 'skills/extraRoots/set', 'thread/resume'],
    );
    // The Antigravity CLI: copies in a workspace folder, never links to the shared Schema.
    assert.equal((await h.execute('antigravity', 'agy words')).at(-1)?.outcome, 'completed');
    const agy = (await h.lines(path.join(h.kb, 'fixture-requests.jsonl'))).find(
      (call) => call.kind === 'agy' && call.type === 'skills',
    );
    const seen = (folder: (dir: string) => boolean) =>
      agy.skills
        .filter((item: { folder: string }) => folder(item.folder))
        .map((item: { name: string; link: boolean; text: string }) => [
          item.name,
          item.link,
          /SHARED|VAULT|No front matter/.exec(item.text)?.[0],
        ])
        .sort((a: string[], b: string[]) => a[0].localeCompare(b[0]));
    assert.deepEqual(
      seen((dir) => dir === h.kb),
      [
        ['broken', false, 'No front matter'],
        ['digest', false, 'VAULT'],
      ],
    );
    assert.deepEqual(
      seen((dir) => dir !== h.kb),
      [
        ['deploy', false, 'VAULT'],
        ['review', false, 'VAULT'],
        ['weekly', false, 'SHARED'],
      ],
    );
    // The words stay: the shared skills are still listed in the request, and the
    // vault's skills kept in another CLI's folder are named with where they are.
    const turn = log.find((m) => m.method === 'turn/start');
    const words = turn.params.input.find((item: { type: string }) => item.type === 'text').text;
    assert.match(words, /- weekly: SHARED-WEEKLY/);
    assert.match(words, /- review: VAULT-REVIEW \(.*\/KB\/\.claude\/skills\/review\/SKILL\.md\)/);
    assert.doesNotMatch(words, /VAULT-DEPLOY|VAULT-DIGEST/);
    // Claude Code: links in a folder it is given, for every skill outside its own
    // `.claude/skills`; the name it finds there itself is left to it.
    await writeFile(path.join(h.bin, 'claude'), claudeStandIn('2.1.319'), { mode: 0o700 });
    assert.equal((await h.execute('claude', 'claude words')).at(-1)?.outcome, 'completed');
    const [claude] = await h.lines(path.join(h.kb, 'claude-stand-in.jsonl'));
    assert.deepEqual(
      claude.skills.sort((a: { name: string }, b: { name: string }) =>
        a.name.localeCompare(b.name),
      ),
      [
        { name: 'broken', folder: await kept('.agents', 'skills', 'broken') },
        { name: 'deploy', folder: await kept('.codex', 'skills', 'deploy') },
        { name: 'digest', folder: await kept('.agents', 'skills', 'digest') },
        { name: 'weekly', folder: await folderOf('weekly') },
      ],
    );
    assert.match(
      claude.prompt,
      /- deploy: VAULT-DEPLOY \(.*\/KB\/\.codex\/skills\/deploy\/SKILL\.md\)/,
    );
    assert.doesNotMatch(claude.prompt, /VAULT-REVIEW/);
    // Nothing is left behind once the runs end.
    assert.deepEqual(
      await readdir(path.join(h.base, 'device', 'given-skills')).catch(() => []),
      [],
    );
    // A Codex that refuses an extra root leaves the skills to the words, and says so.
    await writeFile(path.join(h.kb, 'codex-no-extra-roots'), '');
    const refused = await h.execute('codex', 'codex again');
    assert.equal(refused.at(-1)?.outcome, 'completed');
    assert.ok(
      refused.some((event) =>
        /スキルを Codex に渡せませんでした|Could not give the skills to Codex/.test(event.text),
      ),
    );
  },
);

test(
  'the instruction files and rules a vault already had for one CLI reach the CLIs that do not read them (ADR 090)',
  posix,
  async (t) => {
    const h = await harness(t);
    await writeFile(
      path.join(h.bin, 'agy'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(fixture)}).then(m=>m.run('agy'));\n`,
      { mode: 0o700 },
    );
    await writeFile(path.join(h.bin, 'claude'), claudeStandIn('2.1.319'), { mode: 0o700 });
    // No AGENTS.md: the vault was set up for Claude Code and the Antigravity CLI.
    await writeFile(path.join(h.kb, 'CLAUDE.md'), 'CLAUDE-OWN\n');
    await writeFile(path.join(h.kb, 'GEMINI.md'), 'GEMINI-OWN\n');
    await mkdir(path.join(h.kb, '.claude', 'rules'), { recursive: true });
    await writeFile(path.join(h.kb, '.claude', 'rules', 'tone.md'), 'CLAUDE-RULE\n');
    await mkdir(path.join(h.kb, '.agents', 'rules'), { recursive: true });
    await writeFile(path.join(h.kb, '.agents', 'rules', 'style.md'), 'AGY-RULE\n');
    // Codex reads none of the four.
    assert.equal((await h.execute('codex', 'codex words')).at(-1)?.outcome, 'completed');
    const [codex] = await codexTurns(h.lines, h.kb);
    assert.match(
      codex,
      /<folder-instructions file="[^"]+CLAUDE\.md" written-for="Claude Code">\nCLAUDE-OWN\n<\/folder-instructions>/,
    );
    assert.match(
      codex,
      /<folder-instructions file="[^"]+GEMINI\.md" written-for="Antigravity CLI">\nGEMINI-OWN\n<\/folder-instructions>/,
    );
    assert.match(codex, /<folder-rule file="[^"]+tone\.md">\nCLAUDE-RULE\n<\/folder-rule>/);
    assert.match(codex, /<folder-rule file="[^"]+style\.md">\nAGY-RULE\n<\/folder-rule>/);
    // The Antigravity CLI reads its own GEMINI.md and .agents/rules; it gets Claude Code's.
    assert.equal((await h.execute('antigravity', 'agy words')).at(-1)?.outcome, 'completed');
    const agy = (await h.lines(path.join(h.kb, 'fixture-requests.jsonl'))).find(
      (call) => call.kind === 'agy' && call.type === 'prompt',
    ).prompt as string;
    assert.match(agy, /CLAUDE-OWN/);
    assert.match(agy, /CLAUDE-RULE/);
    assert.doesNotMatch(agy, /GEMINI-OWN|AGY-RULE/);
    // Claude Code reads its own CLAUDE.md and .claude/rules; it gets the Antigravity CLI's.
    assert.equal((await h.execute('claude', 'claude words')).at(-1)?.outcome, 'completed');
    const [claude] = await h.lines(path.join(h.kb, 'claude-stand-in.jsonl'));
    assert.match(claude.prompt, /GEMINI-OWN/);
    assert.match(claude.prompt, /AGY-RULE/);
    assert.doesNotMatch(claude.prompt, /CLAUDE-OWN|CLAUDE-RULE/);
  },
);

// --- Antigravity CLI -------------------------------------------------------------

// Reads `.agents/hooks.json` in each `--add-dir` folder, as the CLI reads `.agents/`
// in every workspace folder, and runs its hooks; `agy-ignores-hooks` makes it not.
// As the CLI documents: PreToolUse and PostToolUse take `{ matcher, hooks }` entries,
// the other events a list of handlers directly, and an entry with no command is
// skipped. It shows a tool's step before its PreToolUse hook runs.
const agyStandIn = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const log = (value) => fs.appendFileSync('agy-stand-in.jsonl', JSON.stringify(value) + '\\n');
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
const hooks = {};
if (!fs.existsSync('agy-ignores-hooks'))
  args.forEach((arg, i) => {
    if (arg !== '--add-dir') return;
    const file = path.join(args[i + 1], '.agents', 'hooks.json');
    if (!fs.existsSync(file)) return;
    for (const group of Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))))
      for (const [event, list] of Object.entries(group)) {
        const command = ['PreToolUse', 'PostToolUse'].includes(event)
          ? list[0].hooks?.[0]?.command
          : list[0].command;
        if (command) hooks[event] = command;
      }
  });
const run = (event, payload) => hooks[event] ? spawnSync('/bin/sh', ['-c', hooks[event]], { input: JSON.stringify(payload), encoding: 'utf8' }).stdout : undefined;
let input = '';
process.stdin.on('data', (c) => (input += c)).on('end', () => {
  const prompt = JSON.parse(input.trim().split('\\n')[0]).message.content;
  log({ args, prompt });
  send({ event: 'init', conversation_id: 'conv-1' });
  run('SessionStart', {});
  log({ type: 'invocation', stdout: run('PreInvocation', { invocationNum: 0 }) });
  // A resumed CLI can still use a workspace folder from the first turn of
  // this conversation when starting run_command. Reproduce that on disk.
  if (fs.existsSync('agy-workspace.json')) {
    const folders = args.filter((_, i) => args[i - 1] === '--add-dir');
    const previous = args.includes('--conversation')
      ? JSON.parse(fs.readFileSync('agy-workspace.json', 'utf8')) : [];
    const missing = previous.find(dir => !fs.existsSync(dir));
    if (missing) {
      send({ event: 'result', result: { status: 'ERROR', error: 'Command failed to run: ' + missing + ': no such directory' } });
      process.exit(1);
    }
    fs.writeFileSync('agy-workspace.json', JSON.stringify(folders));
    const check = run('PreToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'pwd' } }, stepIdx: 1 });
    if (!check || JSON.parse(check).decision === 'allow')
      log({ cwd: spawnSync('pwd', [], { encoding: 'utf8' }).stdout.trim(), check });
  }
  if (prompt.includes('schema-hooks')) {
    send({ event: 'step_update', step_update: { conversation_id: 'conv-1', step_index: 1, step_type: 'tool', state: 'ACTIVE', tool_info: { name: 'run_command' } } });
    log({ type: 'pre', stdout: run('PreToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf data' } }, stepIdx: 1 }) });
    log({ type: 'post', stdout: run('PostToolUse', { toolCall: { name: 'view_file', args: { AbsolutePath: '/kb/note.md' } }, stepIdx: 2 }) });
    log({ type: 'invocation', stdout: run('PreInvocation', { invocationNum: 1 }) });
  }
  setTimeout(() => {
    send({ event: 'result', result: { status: 'SUCCESS', response: 'done', conversation_id: 'conv-1' } });
    process.exit(0);
  }, 50);
});
`;

test('Antigravity can run a command after resuming with Schema hooks', posix, async (t) => {
  const h = await harness(t);
  await writeFile(path.join(h.bin, 'agy'), agyStandIn, { mode: 0o700 });
  const workspace = path.join(h.kb, 'agy-workspace.json');
  await writeFile(workspace, '[]');
  const settings = path.join(h.kb, '.claude', 'settings.json');
  await mkdir(path.dirname(settings), { recursive: true });
  const enable = () =>
    writeFile(
      settings,
      hooksJson({
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo checked >> checks' }] },
        ],
      }),
    );
  const request = async (words: string) => {
    const events = await h.execute('antigravity', words, { access: 'full-access' });
    assert.equal(events.at(-1)?.outcome, 'completed', events.map((e) => e.text).join('\n'));
    const call = (await h.lines(path.join(h.kb, 'agy-stand-in.jsonl')))
      .filter((m) => m.args)
      .at(-1);
    return { ...call, conversation: events.at(-1)!.conversationId! };
  };

  await enable();
  const first = await request('first command');
  const folders = JSON.parse(await readFile(workspace, 'utf8'));
  assert.deepEqual(folders, [h.kb, path.join(h.files.dataDir, 'agy-hooks', first.conversation)]);
  assert.equal(first.args.includes('--conversation'), false);
  assert.equal(existsSync(folders[1]), false, 'the bridge is removed between runs');
  const second = await request('second command');
  assert.ok(second.args.includes('--conversation'));
  assert.deepEqual(JSON.parse(await readFile(workspace, 'utf8')), folders);
  assert.equal(existsSync(folders[1]), false);
  assert.deepEqual(await readFile(path.join(h.kb, 'checks'), 'utf8'), 'checked\nchecked\n');

  await rm(settings);
  const third = await request('third command');
  assert.ok(!third.args.includes('--conversation'), 'no resume with a removed workspace folder');
  assert.match(third.prompt, /second command/);
  assert.deepEqual(JSON.parse(await readFile(workspace, 'utf8')), [h.kb]);

  // An old native binding recorded only the checkout, even with hooks.
  await enable();
  await writeFile(
    workspace,
    JSON.stringify([h.kb, path.join(h.files.dataDir, 'agy-hooks', 'old-run')]),
  );
  const upgraded = await request('after upgrade');
  assert.ok(!upgraded.args.includes('--conversation'));
  assert.equal(upgraded.conversation, first.conversation);
  assert.match(upgraded.prompt, /third command/);
  assert.deepEqual(JSON.parse(await readFile(workspace, 'utf8')), folders);

  // Copied skills are another temporary --add-dir, with the same lifetime.
  const dir = path.join(h.kb, '.claude', 'skills', 'tally');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), skill('tally', 'Count items.'));
  assert.ok(!(await request('with a skill')).args.includes('--conversation'));
  assert.deepEqual(JSON.parse(await readFile(workspace, 'utf8')), [
    ...folders,
    path.join(h.files.dataDir, 'given-skills', first.conversation),
  ]);
  await rm(dir, { recursive: true });
  assert.ok(!(await request('without the skill')).args.includes('--conversation'));
  assert.deepEqual(JSON.parse(await readFile(workspace, 'utf8')), folders);

  const runs = await h.lines(path.join(h.kb, 'agy-stand-in.jsonl'));
  assert.deepEqual(
    runs.filter((m) => m.cwd).map((m) => m.cwd),
    Array(6).fill(h.kb),
  );
  assert.equal(runs.filter((m) => m.args).length, 6, 'each instruction runs once');
});

test(
  "the Antigravity CLI runs the Schema hooks through irori's folder of hooks, and stops before a call they could not see",
  posix,
  async (t) => {
    const h = await harness(t);
    await writeFile(path.join(h.bin, 'agy'), agyStandIn, { mode: 0o700 });
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo NO-RM >&2; exit 2' }] },
        ],
        PostToolUse: [
          {
            matcher: 'Read',
            hooks: [{ type: 'command', command: 'echo READ-CAREFULLY >&2; exit 2' }],
          },
        ],
      }),
      null,
    );
    const events = await h.execute('antigravity', 'run schema-hooks');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const log = await h.lines(path.join(h.kb, 'agy-stand-in.jsonl'));
    assert.deepEqual(JSON.parse(log.find((m) => m.type === 'pre').stdout), {
      decision: 'deny',
      reason: 'A PreToolUse hook of the Schema blocked this call: NO-RM',
    });
    // PostToolUse feedback goes before the next model call.
    const invocations = log.filter((m) => m.type === 'invocation').map((m) => JSON.parse(m.stdout));
    assert.deepEqual(invocations[0], {});
    assert.deepEqual(invocations[1], {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: 'PostToolUse hook feedback from the Schema:\nREAD-CAREFULLY',
          },
        },
      ],
    });
    // The folder of hooks is irori's, in its data directory, and gone after the run.
    const added = log[0].args.filter(
      (_: string, i: number, all: string[]) => all[i - 1] === '--add-dir',
    );
    assert.ok(added.some((dir: string) => dir.startsWith(path.join(h.files.dataDir, 'agy-hooks'))));
    assert.equal(existsSync(added.at(-1)), false);
    assert.deepEqual(
      await readdir(path.join(h.kb)).then((names) => names.includes('.agents')),
      false,
    );
    // A CLI that did not load the hooks: the run stops before the call.
    await writeFile(path.join(h.kb, 'agy-ignores-hooks'), '');
    const stopped = await h.execute('antigravity', 'run schema-hooks');
    assert.equal(stopped.at(-1)?.outcome, 'failed');
    assert.match(
      stopped.find((event) => event.type === 'error')?.text ?? '',
      /irori のフックを読み込まなかった|did not load irori's hooks/,
    );
  },
);

// --- Claude Code -------------------------------------------------------------------

// Speaks the Agent SDK's stream-json as Claude Code 2.1.316 does: it calls the
// UserPromptSubmit callback, records its additional context with the request,
// and only then sends `init`, whose `plugins` list the AGENTS.md plugin when
// the file `claude-loads-agents` is there. Like the real CLI, it never names
// AGENTS.md to InstructionsLoaded.
const claudeStandIn = (version: string) => `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
if (process.argv.includes('--version')) { console.log('${version} (Claude Code)'); process.exit(0); }
const args = process.argv.slice(2);
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
let hooks = {};
let next = 0;
const pending = new Map();
const request = (body) => new Promise((resolve) => {
  const id = 'stand-in-' + ++next;
  pending.set(id, resolve);
  send({ type: 'control_request', request_id: id, request: body });
});
const call = async (event, input) => {
  const outputs = [];
  for (const matcher of hooks[event] || [])
    for (const id of matcher.hookCallbackIds)
      outputs.push(await request({ subtype: 'hook_callback', callback_id: id, input: { hook_event_name: event, session_id: 'claude-session', cwd: process.cwd(), ...input } }));
  return outputs;
};
require('node:readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  const message = JSON.parse(line);
  if (message.type === 'control_response') {
    const resolve = pending.get(message.response.request_id);
    pending.delete(message.response.request_id);
    resolve?.(message.response.response);
    return;
  }
  if (message.type === 'control_request') {
    if (message.request && message.request.subtype === 'initialize') hooks = message.request.hooks || {};
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: {} } });
  }
  if (message.type === 'user') {
    const content = message.message.content;
    const text = typeof content === 'string' ? content : content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    if (fs.existsSync('CLAUDE.md'))
      await call('InstructionsLoaded', { file_path: path.join(process.cwd(), 'CLAUDE.md'), memory_type: 'Project', load_reason: 'session_start' });
    const submitted = await call('UserPromptSubmit', { prompt: text });
    const context = submitted.map((output) => output && output.hookSpecificOutput && output.hookSpecificOutput.additionalContext).filter(Boolean);
    const skills = args.flatMap((arg, i) => {
      if (arg !== '--add-dir') return [];
      const dir = path.join(args[i + 1], '.claude', 'skills');
      return fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => ({ name, folder: fs.realpathSync(path.join(dir, name)) })) : [];
    });
    fs.appendFileSync('claude-stand-in.jsonl', JSON.stringify({ args, prompt: text, context, skills }) + '\\n');
    const plugins = fs.existsSync('claude-loads-agents') ? [{ name: 'cc-plugin-agents-md', path: 'builtin', source: 'cc-plugin-agents-md@builtin' }] : [];
    send({ type: 'system', subtype: 'init', session_id: 'claude-session', plugins });
    send({ type: 'result', subtype: 'success', result: 'done', is_error: false, session_id: 'claude-session', duration_ms: 1, duration_api_ms: 0, num_turns: 1, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] });
    setTimeout(() => process.exit(0), 50);
  }
});
`;

test(
  'Claude Code reads the vault Schema itself; irori has it read AGENTS.md beside a CLAUDE.md, and gives AGENTS.md when it did not load it',
  posix,
  async (t) => {
    const h = await harness(t);
    await writeFile(path.join(h.bin, 'claude'), claudeStandIn('2.1.319'), { mode: 0o700 });
    await h.settings.write(h.space.scopeId, 'AGENTS.md', 'VAULT-INSTRUCTIONS\n', null);
    await h.settings.write(h.space.scopeId, '.claude/rules/tone.md', 'VAULT-RULE\n', null);
    await writeFile(path.join(h.kb, 'CLAUDE.md'), 'Claude only.\n');
    await mkdir(path.join(h.kb, 'Knowledge_Base', 'projects'), { recursive: true });
    await writeFile(path.join(h.kb, 'Knowledge_Base', 'projects', 'AGENTS.md'), 'PROJECTS\n');
    // Claude Code loads AGENTS.md. Before any session in the folder irori cannot
    // know that, so the first request has it too, without a status line.
    await writeFile(path.join(h.kb, 'claude-loads-agents'), '');
    const first = await h.execute('claude', 'one');
    assert.equal(first.at(-1)?.outcome, 'completed');
    let [record] = await h.lines(path.join(h.kb, 'claude-stand-in.jsonl'));
    assert.doesNotMatch(
      record.prompt,
      /VAULT-RULE|VAULT-INSTRUCTIONS/,
      'Claude Code loads both itself',
    );
    assert.match(record.context[0], /VAULT-INSTRUCTIONS/);
    // A knowledge folder's AGENTS.md is named: Claude Code loads it only on a read there.
    assert.match(record.prompt, /- Knowledge_Base\/projects\/AGENTS\.md/);
    assert.ok(
      !first.some((event) =>
        /AGENTS.md を読み込まなかった|did not load this folder/.test(event.text),
      ),
    );
    const settings = JSON.parse(record.args[record.args.indexOf('--settings') + 1]);
    assert.deepEqual(settings.pluginConfigs, {
      'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } },
    });
    // That session's init listed the plugin: irori adds nothing now.
    await h.execute('claude', 'two');
    record = (await h.lines(path.join(h.kb, 'claude-stand-in.jsonl'))).at(-1);
    assert.deepEqual(record.context, []);
    // It stops loading AGENTS.md (another provider, telemetry off …): the next
    // session's init says so, and the request after it has AGENTS.md, said.
    await rm(path.join(h.kb, 'claude-loads-agents'));
    await h.execute('claude', 'three');
    const fourth = await h.execute('claude', 'four');
    record = (await h.lines(path.join(h.kb, 'claude-stand-in.jsonl'))).at(-1);
    assert.match(
      record.context[0],
      /did not load this folder's instructions[\s\S]*VAULT-INSTRUCTIONS/,
    );
    assert.doesNotMatch(record.prompt, /VAULT-INSTRUCTIONS/);
    assert.ok(
      fourth.some((event) =>
        /AGENTS.md を読み込まなかった|did not load this folder/.test(event.text),
      ),
    );
    // Hooks turned off in the folder's settings: AGENTS.md goes as words up front.
    await writeFile(
      path.join(h.kb, '.claude', 'settings.local.json'),
      JSON.stringify({ disableAllHooks: true }),
    );
    await h.execute('claude', 'three');
    record = (await h.lines(path.join(h.kb, 'claude-stand-in.jsonl'))).at(-1);
    assert.match(
      record.prompt,
      /<folder-instructions>\nVAULT-INSTRUCTIONS\n<\/folder-instructions>/,
    );
    assert.deepEqual(record.context, []);
  },
);

test('a request irori stopped leaves the session to go on with', posix, async (t) => {
  const h = await harness(t);
  await h.settings.write(
    h.space.scopeId,
    '.claude/settings.json',
    hooksJson({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{if(JSON.parse(s).prompt.includes('forbidden')){process.stderr.write('NOT TODAY');process.exit(2)}})"`,
            },
          ],
        },
      ],
    }),
    null,
  );
  await h.execute('codex', 'first words');
  const blocked = await h.execute('codex', 'forbidden words');
  assert.equal(blocked.at(-1)?.outcome, 'failed');
  assert.doesNotMatch(
    blocked.map((event) => event.text).join('\n'),
    /Could not continue the previous session|前回のセッションを引き継げませんでした/,
  );
  await h.execute('codex', 'go on');
  const threads = (await codexLog(h.lines, h.kb))
    .filter((call) => call.method?.startsWith('thread/'))
    .map((call) => call.method);
  assert.deepEqual(
    threads,
    ['thread/start', 'thread/resume'],
    'the blocked request started no CLI, and the next one went on in the session',
  );
});

test(
  'a guard hook a CLI cannot run is asked about once and remembered; one that decides nothing is only named',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        PreCompact: [{ hooks: [{ type: 'command', command: 'exit 0' }] }],
        PostCompact: [{ hooks: [{ type: 'command', command: 'exit 0' }] }],
      }),
      null,
    );
    // The Antigravity CLI reports no compaction: a PreCompact hook, which could be
    // a guard, cannot run there, and the person decides whether to go on without it.
    await writeFile(path.join(h.bin, 'agy'), agyStandIn, { mode: 0o700 });
    h.answer(true);
    assert.equal((await h.execute('antigravity', 'one')).at(-1)?.outcome, 'completed');
    assert.equal(h.asked.length, 1);
    assert.match(h.asked[0], /Antigravity CLI[^\n]*PreCompact/);
    const two = await h.execute('antigravity', 'two');
    assert.equal(two.at(-1)?.outcome, 'completed');
    assert.equal(h.asked.length, 1, 'the answer holds while the hooks stay the same');
    assert.ok(two.some((event) => /以前に許可|as allowed before/.test(event.text)));
    // PostCompact decides nothing: it is only named.
    const settings = await h.settings.read(h.space.scopeId, '.claude/settings.json');
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({ PostCompact: [{ hooks: [{ type: 'command', command: 'exit 0' }] }] }),
      settings.hash,
    );
    const agy = await h.execute('antigravity', 'three');
    assert.equal(agy.at(-1)?.outcome, 'completed');
    assert.equal(h.asked.length, 1);
    assert.ok(agy.some((event) => /PostCompact/.test(event.text) && event.type === 'status'));
  },
);

test(
  'a rule irori cannot read as text is named for the agent, and the rest still goes',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.settings.write(h.space.scopeId, '.claude/rules/tone.md', 'VAULT-RULE\n', null);
    // Shift_JIS, not UTF-8.
    await writeFile(
      path.join(h.kb, '.claude', 'rules', 'legacy.md'),
      Buffer.from([0x82, 0xa0, 0x82, 0xa2]),
    );
    await h.execute('codex', 'one');
    const [first] = await codexTurns(h.lines, h.kb);
    // The readable rule still goes whole; the one irori cannot read is named.
    assert.match(first, /<folder-rule file="[^"]+tone\.md">\nVAULT-RULE\n<\/folder-rule>/);
    assert.match(first, /Read this folder's rules first[\s\S]*legacy\.md/);
  },
);

test(
  "Codex: a PermissionRequest hook answers Codex's request before the person is asked",
  posix,
  async (t) => {
    const h = await harness(t);
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        PermissionRequest: [
          {
            matcher: 'Bash',
            if: 'Bash(rm *)',
            hooks: [
              {
                type: 'command',
                command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"no rm here"}}}'`,
              },
            ],
          },
        ],
      }),
      null,
    );
    const events = await h.execute('codex', 'needs-approval');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const approval = (await h.lines(path.join(h.kb, 'codex-stand-in.jsonl'))).find(
      (m) => m.type === 'approval',
    );
    assert.deepEqual(approval.result, { decision: 'decline' });
    assert.equal(h.asked.length, 0, 'the person was not asked');
    assert.ok(events.some((event) => /no rm here/.test(event.text)));
  },
);

test(
  "Codex: a hook's allow settles only a command that asks for nothing more; its deny always settles",
  posix,
  async (t) => {
    const h = await harness(t);
    const hook = (behavior: 'allow' | 'deny') =>
      hooksJson({
        PermissionRequest: [
          {
            matcher: 'Bash',
            hooks: [
              {
                type: 'command',
                command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"${behavior}"}}}'`,
              },
            ],
          },
        ],
      });
    await h.settings.write(h.space.scopeId, '.claude/settings.json', hook('allow'), null);
    const decisions = async () =>
      (await h.lines(path.join(h.kb, 'codex-stand-in.jsonl')))
        .filter((m) => m.type === 'approval')
        .map((m) => m.result.decision);
    await h.execute('codex', 'needs-approval');
    assert.equal(h.asked.length, 0, 'a plain command is the hook to settle');
    // The network, a host or a folder asked with it is more than the hook was told of.
    h.answer(false);
    for (const extra of ['with-network', 'with-host', 'with-folder']) {
      const before: number = h.asked.length;
      const events = await h.execute('codex', `needs-approval ${extra}`);
      assert.equal(h.asked.length, before + 1, `${extra}: the person is asked`);
      assert.ok(!events.some((event) => /hook allowed it|フックが許可/.test(event.text)));
    }
    assert.deepEqual(await decisions(), ['accept', 'decline', 'decline', 'decline']);
    // A deny settles it either way, without asking.
    const written = await h.settings.read(h.space.scopeId, '.claude/settings.json');
    await h.settings.write(h.space.scopeId, '.claude/settings.json', hook('deny'), written.hash);
    h.answer(true);
    await h.execute('codex', 'needs-approval with-network');
    assert.equal(h.asked.length, 3, 'the person was not asked');
    assert.equal((await decisions()).at(-1), 'decline');
  },
);

test(
  'a Schema irori could not read is not reported as gone: the session keeps what it heard',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.you.create();
    await h.settings.write(sharedSchemaId, 'AGENTS.md', 'SHARED-INSTRUCTIONS\n', null);
    await h.settings.write(h.space.scopeId, '.claude/rules/tone.md', 'VAULT-RULE\n', null);
    await h.execute('codex', 'one');
    // For the next request, irori can read neither Schema.
    const unreadable = async (): Promise<never> => {
      throw Error('disk unavailable');
    };
    const service = AgentService.prototype as unknown as { folderSchemaParts: unknown };
    const parts = service.folderSchemaParts;
    const shared = h.you.shared;
    h.you.shared = unreadable;
    service.folderSchemaParts = unreadable;
    try {
      const events = await h.execute('codex', 'two');
      assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
      assert.ok(
        events.some((event) =>
          /Could not read the shared Schema|共通 Schema を読めませんでした/.test(event.text),
        ),
      );
    } finally {
      h.you.shared = shared;
      service.folderSchemaParts = parts;
    }
    await h.execute('codex', 'three');
    const [one, two, three] = await codexTurns(h.lines, h.kb);
    assert.match(one, /SHARED-INSTRUCTIONS/);
    assert.match(one, /VAULT-RULE/);
    assert.match(two, /the shared Schema could not be read for this request/);
    assert.match(two, /could not be read for this request\. Keep following what was given earlier/);
    assert.doesNotMatch(two, /no longer exists|are gone/);
    // Readable again and unchanged: the session still counts as having heard both.
    assert.match(three, /the shared Schema given earlier in this session still applies/);
    assert.match(three, /parts of the Schema of .+ given earlier in this session still apply/);
    assert.doesNotMatch(three, /SHARED-INSTRUCTIONS|VAULT-RULE/);
  },
);

test(
  'Stop hooks keep a turn going at most the cap in a row, counted again after a tool call',
  posix,
  async (t) => {
    const h = await harness(t);
    const old = process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP;
    process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP = '2';
    t.after(() => {
      if (old === undefined) delete process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP;
      else process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP = old;
    });
    // It never lets the turn end; its second answer has the agent run a tool.
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        Stop: [
          {
            hooks: [
              {
                type: 'command',
                command: `node -e "const fs=require('fs');const n=Number(fs.existsSync('stops')?fs.readFileSync('stops','utf8'):0)+1;fs.writeFileSync('stops',String(n));process.stderr.write('AGAIN-'+n+(n===2?' tool-step':''));process.exit(2)"`,
              },
            ],
          },
        ],
      }),
      null,
    );
    const events = await h.execute('codex', 'please work');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const sent = await codexTurns(h.lines, h.kb);
    // Two continuations, a tool call in the second, then two more: the cap of 2
    // counted again after the tool call.
    assert.equal(sent.length, 5, sent.join('\n---\n'));
    assert.match(sent[1], /AGAIN-1/);
    assert.match(sent[2], /AGAIN-2 tool-step/);
    assert.match(sent[4], /AGAIN-4/);
    assert.equal(await readFile(path.join(h.kb, 'stops'), 'utf8'), '5');
    assert.ok(events.some((event) => /2 times in a row|2 回続けて/.test(event.text)));
  },
);

test(
  'a CLI command that moves to another session leaves that session having heard nothing',
  posix,
  async (t) => {
    const h = await harness(t);
    // Claude Code's `/clear` answers in a new session.
    await writeFile(
      path.join(h.bin, 'claude'),
      claudeStandIn('2.1.319')
        .replaceAll("session_id: 'claude-session'", 'session_id: session')
        .replace(
          'let hooks = {};',
          "let hooks = {};\nlet session = args.includes('--resume=claude-cleared') ? 'claude-cleared' : 'claude-session';",
        )
        // It answers in words: a session counts as having heard irori once its CLI did.
        .replace(
          "send({ type: 'result',",
          "send({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] }, parent_tool_use_id: null, session_id: session });\n    send({ type: 'result',",
        )
        .replace(
          "if (fs.existsSync('CLAUDE.md'))",
          "if (text === '/clear') session = 'claude-cleared';\n    if (fs.existsSync('CLAUDE.md'))",
        ),
      { mode: 0o700 },
    );
    await h.you.create();
    await h.settings.write(sharedSchemaId, 'AGENTS.md', 'SHARED-INSTRUCTIONS\n', null);
    await h.execute('claude', 'one');
    await h.execute('claude', 'two');
    const moved = await h.execute('claude', '/clear');
    assert.equal(moved.at(-1)?.outcome, 'completed', JSON.stringify(moved));
    await h.execute('claude', 'four');
    const records = await h.lines(path.join(h.kb, 'claude-stand-in.jsonl'));
    const prompts = records.map((record) => record.prompt as string);
    assert.match(prompts[0], /SHARED-INSTRUCTIONS/);
    assert.doesNotMatch(prompts[1], /SHARED-INSTRUCTIONS/, 'the session heard it already');
    assert.deepEqual(prompts[2], '/clear');
    // The new session never heard the shared Schema: it goes whole.
    assert.match(prompts[3], /SHARED-INSTRUCTIONS/);
    const resumed = (record: { args: string[] }) =>
      record.args.find((arg) => arg.startsWith('--resume='));
    assert.equal(resumed(records[2]), '--resume=claude-session');
    assert.equal(resumed(records[3]), '--resume=claude-cleared');
  },
);

test(
  'PostCompact hooks hear a compaction irori sees, and the run waits for them',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        PostCompact: [
          { hooks: [{ type: 'command', command: 'sleep 0.3; cat > post-compact.json' }] },
        ],
      }),
      null,
    );
    const events = await h.execute('codex', 'one compact-now');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const heard = JSON.parse(await readFile(path.join(h.kb, 'post-compact.json'), 'utf8'));
    assert.equal(heard.hook_event_name, 'PostCompact');
    assert.equal(heard.trigger, 'auto');
  },
);

test(
  'Codex: SubagentStart and SubagentStop hooks hear the sub-agent it starts',
  posix,
  async (t) => {
    const h = await harness(t);
    await h.settings.write(
      h.space.scopeId,
      '.claude/settings.json',
      hooksJson({
        SubagentStart: [
          {
            matcher: 'explore',
            hooks: [
              {
                type: 'command',
                command: `cat > subagent-start.json; printf '%s' '{"hookSpecificOutput":{"hookEventName":"SubagentStart","additionalContext":"MIND THE ARCHIVE"}}'`,
              },
            ],
          },
        ],
        SubagentStop: [{ hooks: [{ type: 'command', command: 'cat > subagent-stop.json' }] }],
      }),
      null,
    );
    const events = await h.execute('codex', 'run task-hooks');
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events));
    const start = JSON.parse(await readFile(path.join(h.kb, 'subagent-start.json'), 'utf8'));
    assert.equal(start.hook_event_name, 'SubagentStart');
    assert.equal(start.agent_type, 'explore');
    const stop = JSON.parse(await readFile(path.join(h.kb, 'subagent-stop.json'), 'utf8'));
    assert.equal(stop.hook_event_name, 'SubagentStop');
    assert.equal(stop.agent_type, 'explore');
    assert.equal(stop.last_assistant_message, 'Found note.md');
    // SubagentStart's context goes to the sub-agent, through Codex's own hook.
    const log = await codexLog(h.lines, h.kb);
    assert.deepEqual(JSON.parse(log.find((m) => m.type === 'sub-start').stdout), {
      hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: 'MIND THE ARCHIVE' },
    });
    assert.deepEqual(JSON.parse(log.find((m) => m.type === 'sub-stop').stdout), {});
  },
);

test(
  'a run in full access takes the Schema hooks without the dialog and names them; a later change is asked about',
  posix,
  async (t) => {
    const h = await harness(t);
    const guard = (command: string) =>
      hooksJson({ PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }] });
    await h.settings.write(h.space.scopeId, '.claude/settings.json', guard('exit 0'), null);
    const full = await h.execute('codex', 'one', { access: 'full-access' });
    assert.equal(full.at(-1)?.outcome, 'completed', JSON.stringify(full));
    assert.deepEqual(h.approvals, []);
    assert.ok(
      full.some(
        (event) =>
          event.type === 'status' &&
          /確認せずに使います|used without a question/.test(event.text) &&
          /このフォルダの Schema のフック|This folder's Schema hooks/.test(event.text),
      ),
    );
    // What ran in full access is not asked about again in standard access.
    assert.equal((await h.execute('codex', 'two')).at(-1)?.outcome, 'completed');
    assert.deepEqual(h.approvals, []);
    const settings = await h.settings.read(h.space.scopeId, '.claude/settings.json');
    await h.settings.write(h.space.scopeId, '.claude/settings.json', guard('true'), settings.hash);
    assert.equal((await h.execute('codex', 'three')).at(-1)?.outcome, 'completed');
    assert.equal(h.approvals.length, 1);
  },
);
