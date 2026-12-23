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

test('another CLI step is shown as it came', () => {
  const call = tool({
    text: 'Bash',
    call: 'c2',
    details: JSON.stringify({ command: 'ls', description: 'List' }),
  });
  const result = tool({ text: 'Bash の結果', call: 'c2', result: true, details: 'a.md\nb.md' });
  assert.deepEqual(stepView(call, result), {
    verb: 'Bash',
    target: 'ls',
    call: call.details,
    output: 'a.md\nb.md',
    failed: false,
    awaits: true,
  });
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
