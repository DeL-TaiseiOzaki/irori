// Answers as Codex's app server does, and as its hook engine: hooks given in a
// thread's configuration are listed by `hooks/list` with Codex's own key and hash
// (sha256 of the sorted JSON of the normalized hook), trusted when the
// configuration's `hooks.state` names that hash; a trusted hook runs as
// `$SHELL -lc` with its event on standard input.
export const codexStandIn = `#!/usr/bin/env node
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
    // Codex compacts the session: by itself, or as it was asked to.
    if (text.includes('compact-hooks'))
      log({ type: 'pre-compact', stdout: run('PreCompact', { trigger: text.includes('by hand') ? 'manual' : 'auto', custom_instructions: '' }) });
    // A tool's background hook goes on past the turn.
    if (text.includes('one-background-hook'))
      run('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'make' }, tool_response: 'ok', tool_use_id: 'c1' });
    // A tool's background hook ends while the turn goes on: the next hook answers after it.
    if (text.includes('background-hooks')) {
      run('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'make' }, tool_response: 'ok', tool_use_id: 'c1' });
      const gone = () => {
        try { process.kill(Number(fs.readFileSync('background-pid', 'utf8')), 0); return false; } catch (error) { return error.code === 'ESRCH'; }
      };
      while (!gone()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      run('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'c2' });
    }
    // A tool runs during the turn, before it ends.
    if (text.includes('tool-step')) send({ method: 'item/started', params: { item: { type: 'commandExecution', id: 'step-' + Date.now(), command: 'ls' } } });
    send({ method: 'item/agentMessage/delta', params: { delta: 'done' } });
    if (text.includes('needs-approval')) {
      send({ id: 'approval-1', method: 'item/commandExecution/requestApproval', params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-1', command: 'rm -rf data', reason: 'Run rm?', ...(text.includes('with-network') && { additionalPermissions: { network: { enabled: true } } }), ...(text.includes('with-host') && { networkApprovalContext: { host: 'example.invalid', protocol: 'https' } }), ...(text.includes('with-folder') && { additionalPermissions: { fileSystem: { write: ['/srv'] } } }) } });
      return;
    }
    if (text.includes('needs-answer')) {
      send({ id: 'approval-1', method: 'item/tool/requestUserInput', params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-1', questions: [{ id: 'which', question: 'Which one?' }] } });
      return;
    }
    if (text.includes('compact-now')) send({ method: 'item/completed', params: { item: { type: 'contextCompaction', id: 'cc' } } });
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    return;
  }
  send({ id: m.id, result: {} });
});
`;
