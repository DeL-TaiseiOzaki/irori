import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexItem, codexStepName, cutJson, stepView } from '../src/domain/agent-steps';
import type { AgentEvent } from '../src/domain/types';

const tool = (overrides: Partial<AgentEvent>): AgentEvent => ({
  runId: 'run',
  type: 'tool',
  text: 'tool',
  ...overrides,
});

test('JSON cut short for a view is read as far as it came', () => {
  assert.deepEqual(cutJson('{"a":1,"b":[1,2]}'), { a: 1, b: [1, 2] });
  // Cut in a string value: the string keeps what came of it.
  assert.deepEqual(cutJson('{"status":"failed","exitCode":2,"aggregatedOutput":"line 1\\nli'), {
    status: 'failed',
    exitCode: 2,
    aggregatedOutput: 'line 1\nli',
  });
  // Cut in an escape: the half escape is left out.
  assert.deepEqual(cutJson('{"out":"a\\'), { out: 'a' });
  assert.deepEqual(cutJson('{"out":"a\\u00'), { out: 'a' });
  // Cut in a key, after a comma or a colon: what came before it stands.
  assert.deepEqual(cutJson('{"a":1,"bee'), { a: 1 });
  assert.deepEqual(cutJson('{"a":1,'), { a: 1 });
  assert.deepEqual(cutJson('{"a":1,"b":'), { a: 1 });
  assert.deepEqual(cutJson('{"a":{"b":[{"c":"d"},{"e'), { a: { b: [{ c: 'd' }, {}] } });
  // Words that are not an object are not taken for one.
  assert.equal(cutJson('[1] listed'), undefined);
  assert.equal(cutJson('plain output'), undefined);
});

test('Codex steps are named as Claude Code names its tools', () => {
  assert.equal(codexStepName({ type: 'commandExecution' }), 'Bash');
  assert.equal(
    codexStepName({ type: 'fileChange', changes: [{ path: 'a.md', kind: { type: 'update' } }] }),
    'Edit',
  );
  assert.equal(
    codexStepName({ type: 'fileChange', changes: [{ path: 'a.md', kind: { type: 'add' } }] }),
    'Write',
  );
  const removed = { path: '/v/a.md', kind: { type: 'delete' }, diff: '# A\n' };
  const moved = { path: '/v/b.md', kind: { type: 'update', move_path: '/v/old/b.md' }, diff: '' };
  assert.equal(codexStepName({ type: 'fileChange', changes: [removed] }), 'Delete');
  // Not only deletions: an edit, which says opened what it did to each file.
  assert.equal(codexStepName({ type: 'fileChange', changes: [removed, moved] }), 'Edit');
  const change = (changes: object[]) =>
    stepView(tool({ details: JSON.stringify({ type: 'fileChange', id: 'f', changes }) }));
  assert.equal(change([removed]).verb, 'Delete');
  assert.match(
    change([removed, moved, { path: '/v/c.md', kind: 'update' }]).call!,
    /^(削除|Delete): \/v\/a\.md\n(移動|Move): \/v\/b\.md → \/v\/old\/b\.md\n\/v\/c\.md$/,
  );
  assert.equal(
    codexStepName({ type: 'mcpToolCall', server: 'irori', tool: 'search' }),
    'mcp__irori__search',
  );
  assert.equal(codexStepName({ type: 'webSearch' }), 'WebSearch');
  assert.equal(codexStepName({ type: 'imageView' }), 'Read');
  assert.equal(codexStepName({ type: 'collabAgentToolCall' }), 'Agent');
  assert.equal(codexStepName({ type: 'somethingNew' }), undefined);
  // Another CLI's input is not read as a Codex item.
  assert.equal(codexItem(JSON.stringify({ command: 'ls', description: 'List' })), undefined);
});

test('a Codex command reads as its command, its output and its exit code', () => {
  const call = tool({
    text: 'commandExecution',
    call: 'c1',
    details: JSON.stringify({ type: 'commandExecution', id: 'c1', command: 'ls old', cwd: '/v' }),
  });
  const result = tool({
    text: 'commandExecution の結果',
    call: 'c1',
    result: true,
    details: JSON.stringify({
      type: 'commandExecution',
      id: 'c1',
      command: 'ls old',
      status: 'failed',
      exitCode: 2,
      aggregatedOutput: 'ls: old: No such file\n',
    }),
  });
  // A record made before the steps were named reads as a new one does.
  const view = stepView(call, result);
  assert.equal(view.verb, 'Bash');
  assert.equal(view.target, 'ls old');
  assert.equal(view.call, 'ls old');
  assert.equal(view.output, 'ls: old: No such file\n');
  assert.equal(view.exitCode, 2);
  assert.equal(view.failed, true);
  assert.equal(view.awaits, true);
  // Exit code 0 is a success; a result a view got cut short still says how it ended.
  const long = JSON.stringify({
    type: 'commandExecution',
    id: 'c1',
    status: 'completed',
    exitCode: 0,
    aggregatedOutput: 'x\n'.repeat(20000),
  }).slice(0, 16000);
  const cut = stepView(call, { ...result, details: long });
  assert.equal(cut.failed, false);
  assert.equal(cut.exitCode, 0);
  assert.match(cut.output!, /^x\nx\n/);
  // A step whose run ended before its result came awaits one still.
  assert.equal(stepView(call).awaits, true);
  assert.equal(stepView(call).output, undefined);
});

test('a Claude Code step says its call in words, and one irori does not know is shown as it came', () => {
  const call = tool({
    text: 'Bash',
    call: 'c2',
    details: JSON.stringify({ command: 'ls', description: 'List' }),
  });
  const result = tool({ text: 'Bash の結果', call: 'c2', result: true, details: 'a.md\nb.md' });
  assert.deepEqual(stepView(call, result), {
    verb: 'Bash',
    target: 'ls',
    call: 'ls\n\nList',
    output: 'a.md\nb.md',
    failed: false,
    awaits: true,
  });
  /** A call as its row and its opened step show it. */
  const shown = (input: object, details = JSON.stringify(input)) => {
    const { target, path, call } = stepView(tool({ agent: 'claude', details }));
    return [target, !!path, call];
  };
  assert.deepEqual(shown({ file_path: '/v/a.md', offset: 10, limit: 5 }), [
    '/v/a.md',
    true,
    '/v/a.md\n\noffset: 10\nlimit: 5',
  ]);
  assert.deepEqual(shown({ file_path: '/v/a.md', old_string: 'a', new_string: 'b\nc' }), [
    '/v/a.md',
    true,
    '/v/a.md\n\n- a\n+ b\n+ c',
  ]);
  // What it looks for tells a search apart, before the folder it looks in.
  assert.deepEqual(shown({ pattern: 'cache', path: '/v/wiki', output_mode: 'content' }), [
    'cache',
    false,
    'cache\n/v/wiki\n\noutput_mode: content',
  ]);
  assert.deepEqual(shown({ query: 'prompt caching' }), ['prompt caching', false, 'prompt caching']);
  assert.deepEqual(
    shown({
      description: 'Find links',
      prompt: 'Read wiki/.\nList them.',
      subagent_type: 'Explore',
    }),
    ['Find links', false, 'Find links\n\nRead wiki/.\nList them.\n\nsubagent_type: Explore'],
  );
  const [doing, , list] = shown({
    todos: [
      { content: 'Read', status: 'completed', activeForm: 'Reading' },
      { content: 'Write', status: 'in_progress', activeForm: 'Writing the note' },
      { content: 'Check', status: 'pending', activeForm: 'Checking' },
    ],
  });
  assert.equal(doing, 'Writing the note');
  assert.match(String(list), /^(完了|Done): Read\n(作業中|Doing): Write\n(これから|To do): Check$/);
  // An input that names nothing irori knows, or holds more than these words can say.
  for (const input of [{ skill: 'review' }, { path: 'a.md', data: { rows: [1] } }, {}])
    assert.equal(shown(input)[2], JSON.stringify(input));
  // A long write a view got the first part of still names its file.
  const long = JSON.stringify({ file_path: '/v/b.md', content: 'x'.repeat(20000) }).slice(0, 16000);
  assert.deepEqual(shown({}, long).slice(0, 2), ['/v/b.md', true]);
  assert.match(String(shown({}, long)[2]), /^\/v\/b\.md\n\nxxx/);
  // Known by its result alone, a step has no call to put in words.
  const alone = tool({ result: true, details: '{"path":"a.md"}' });
  assert.equal(stepView(alone).call, '{"path":"a.md"}');
  // A step without a call id is never waited on.
  assert.equal(stepView(tool({ text: 'Read', details: '{}' })).awaits, false);
});

test('a step whose result the CLI marked failed is failed, whichever CLI took it', () => {
  const call = tool({ text: 'Bash', call: 'c3', details: JSON.stringify({ command: 'ls old' }) });
  const result = tool({ text: 'Bash の結果', call: 'c3', result: true, details: 'ls: old: none' });
  assert.equal(stepView(call, { ...result, outcome: 'failed' }).failed, true);
  assert.equal(stepView(call, result).failed, false);
  // A step that came only as its result, as the Antigravity CLI reports a refused command.
  const refused = tool({
    text: 'run_command',
    call: 'step-2',
    result: true,
    outcome: 'failed',
    details: JSON.stringify({ name: 'run_command', error: { message: 'denied' } }),
  });
  assert.equal(stepView(refused).failed, true);
  assert.equal(stepView({ ...refused, outcome: undefined }).failed, false);
});

test('an Antigravity CLI step reads as Claude Code’s, its call and what came back in words', () => {
  // As the CLI reports a tool: its `tool_info` when the step starts, again with the output once done.
  const info = (name: string, parameters: Record<string, unknown>, end?: object) =>
    JSON.stringify({ name, parameters, ...end });
  const read = tool({
    text: 'view_file',
    call: 'step-1',
    details: info('view_file', { AbsolutePath: '/vault/note.md' }),
  });
  const done = {
    ...read,
    result: true,
    details: info('view_file', { AbsolutePath: '/vault/note.md' }, { output: '1 lines' }),
  };
  assert.deepEqual(stepView(read, done), {
    verb: 'Read',
    target: '/vault/note.md',
    path: true,
    call: '/vault/note.md',
    output: '1 lines',
    failed: false,
    awaits: true,
  });
  assert.equal(stepView(read).awaits, true);
  const run = tool({
    text: 'run_command',
    call: 'step-2',
    details: info('run_command', { CommandLine: 'ls wiki' }),
  });
  const ran = {
    ...run,
    result: true,
    details: info('run_command', { CommandLine: 'ls wiki' }, { output: 'a.md\nb.md\n' }),
  };
  assert.deepEqual(
    [
      stepView(run, ran).verb,
      stepView(run, ran).target,
      stepView(run, ran).call,
      stepView(run, ran).output,
    ],
    ['Bash', 'ls wiki', 'ls wiki', 'a.md\nb.md\n'],
  );
  // A command it was not allowed to run comes only as its result, failed, with the reason.
  const refused = tool({
    text: 'run_command',
    call: 'step-3',
    result: true,
    outcome: 'failed',
    details: info(
      'run_command',
      { CommandLine: 'ls' },
      { error: { type: 'TOOL_ERROR', message: 'user denied permission to run command' } },
    ),
  });
  assert.deepEqual(stepView(refused), {
    verb: 'Bash',
    target: 'ls',
    call: 'ls',
    output: 'user denied permission to run command',
    failed: true,
    awaits: false,
  });
  // An edit shows the lines it takes out and puts in; a write, what it writes.
  const edit = stepView(
    tool({
      text: 'replace_file_content',
      details: info('replace_file_content', {
        TargetFile: '/vault/a.md',
        TargetContent: 'old line',
        ReplacementContent: 'new line\nand another',
      }),
    }),
  );
  assert.deepEqual(
    [edit.verb, edit.target, edit.call],
    ['Edit', '/vault/a.md', '/vault/a.md\n\n- old line\n+ new line\n+ and another'],
  );
  const write = stepView(
    tool({
      text: 'write_to_file',
      details: info('write_to_file', { TargetFile: '/vault/b.md', CodeContent: '# B\n' }),
    }),
  );
  assert.deepEqual([write.verb, write.call], ['Write', '/vault/b.md\n\n# B\n']);
  const search = stepView(
    tool({ text: 'search_web', details: info('search_web', { query: 'prompt caching' }) }),
  );
  assert.deepEqual([search.verb, search.target], ['WebSearch', 'prompt caching']);
  // The sub-agents it launches, which it reports without a tool's name: their roles, or the
  // first line of what they are asked, and opened, that as text.
  const launch = stepView(
    tool({
      agent: 'antigravity',
      text: 'invoke_subagent',
      call: 'step-4',
      details: JSON.stringify({
        subagents: [
          { type_name: 'research', role: 'Note Reader', initial_prompt: 'Read note.md.\nReport.' },
          { type_name: 'general', initial_prompt: 'Check the links\nand report' },
        ],
      }),
    }),
  );
  assert.deepEqual(
    [launch.verb, launch.target, launch.call],
    [
      'Task',
      'Note Reader · Check the links',
      'Note Reader\n\nRead note.md.\nReport.\n\nsubagent_type: research\n\n' +
        'Check the links\nand report\n\nsubagent_type: general',
    ],
  );
  // A tool without a counterpart keeps its name, and shows what it was given.
  const other = stepView(
    tool({ text: 'browser_click', details: info('browser_click', { Selector: '#go' }) }),
  );
  assert.deepEqual([other.verb, other.target], ['browser_click', '']);
  assert.equal(other.call, JSON.stringify({ Selector: '#go' }, null, 2));
  for (const view of [stepView(read, done), stepView(run, ran), stepView(refused), edit, other])
    assert.doesNotMatch(`${view.call}\n${view.output}`, /"name"|"parameters"|"output"|"error"/);
});

test('a call is read as the CLI that made it means it, whatever keys its input has', () => {
  // A Claude Code call of an MCP tool that takes `name` and `parameters`, or `type` and `id`.
  const hub = JSON.stringify({ name: 'search', parameters: { q: 'x' } });
  const plan = JSON.stringify({ type: 'plan', id: 'p1', text: 'later' });
  for (const [text, details] of [
    ['mcp__hub__call_tool', hub],
    ['mcp__hub__plan', plan],
  ]) {
    const call = tool({ agent: 'claude', text, call: 'toolu_01', details });
    assert.deepEqual([stepView(call).verb, stepView(call).call], [text, details]);
    // Handed to a vault's Claude Code by an irori agent on another CLI, whose name its log has.
    const delegate = { scopeId: 'v', task: 't', state: 'working' as const };
    for (const agent of ['codex', 'antigravity', 'claude'] as const)
      assert.equal(stepView({ ...call, agent, delegate }).verb, text);
  }
  // The CLIs whose shapes these are read as before, under their own name or in a hand-off's log.
  const ran = JSON.stringify({ type: 'commandExecution', id: 'c1', command: 'ls' });
  const listed = JSON.stringify({ name: 'run_command', parameters: { CommandLine: 'ls' } });
  for (const [agent, call, details] of [
    ['codex', 'c1', ran],
    ['antigravity', 'step-3', listed],
  ] as const) {
    const event = tool({ agent, call, details });
    assert.deepEqual([stepView(event).verb, stepView(event).target], ['Bash', 'ls']);
    const delegate = { scopeId: 'v', task: 't', state: 'working' as const };
    assert.equal(stepView({ ...event, agent: 'claude', delegate }).verb, 'Bash');
    // A record from before calls were told apart by their ids.
    assert.equal(stepView({ ...event, call: undefined }).verb, 'Bash');
  }
});
