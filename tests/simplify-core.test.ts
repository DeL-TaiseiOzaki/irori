import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import { runJsonLineProcess } from '../src/agents/json-lines';

test('The Antigravity CLI’s output is read as one JSON object a line: other lines are passed over, a split character is whole, and the last line needs no end', async () => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout });
  const seen: Record<string, unknown>[] = [];
  const exit = runJsonLineProcess(child as unknown as ChildProcess, 'hello ', (record) =>
    seen.push(record),
  );
  assert.equal(await text(stdin), 'hello ');

  stdout.write('not json\n[1,2,3]\n');
  const line = Buffer.from('{"kind":"echo","text":"日本語"}\n');
  const inside = line.indexOf('日') + 1;
  // One chunk at a time, each read before the next, as a pipe may hand them over.
  for (const chunk of [line.subarray(0, inside), line.subarray(inside)]) {
    assert.deepEqual(seen, []);
    stdout.write(chunk);
    await new Promise(setImmediate);
  }
  const echo = { kind: 'echo', text: '日本語' };
  assert.deepEqual(seen, [echo], 'a whole line is handed over as it arrives');
  stdout.end('{"kind":"final","ok":true}');
  await once(stdout, 'end');
  child.emit('close', 0);
  assert.equal(await exit, 0);
  assert.deepEqual(seen, [echo, { kind: 'final', ok: true }]);
});
