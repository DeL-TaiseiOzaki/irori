import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { runJsonLineProcess } from '../src/agents/json-lines';
import {
  defaultDeviceSettings,
  deviceSettingsPatchSchema,
  deviceSettingsSchema,
} from '../src/domain/settings';

test('DeviceSettings schema and patch schema share defaults and reject duplicate routineRuntimes', () => {
  const defaults = defaultDeviceSettings();
  assert.deepEqual(deviceSettingsSchema.parse({}), defaults);
  assert.equal(
    deviceSettingsPatchSchema.safeParse({ routineRuntimes: ['python', 'python'] }).success,
    false,
  );
  assert.equal(
    deviceSettingsSchema.safeParse({ routineRuntimes: ['python', 'python'] }).success,
    false,
  );
  assert.equal(
    deviceSettingsPatchSchema.safeParse({ routineRuntimes: ['javascript', 'python'] }).success,
    true,
  );
});

test('runJsonLineProcess streams JSON object records, skips noise, and flushes trailing output', async () => {
  const child = spawn(process.execPath, [
    '-e',
    `
      let input = '';
      process.stdin.on('data', (c) => (input += c));
      process.stdin.on('end', () => {
        process.stdout.write('not json\\n[1,2,3]\\n');
        const msg = Buffer.from(JSON.stringify({ kind: 'echo', text: input + '日本語' }) + '\\n');
        process.stdout.write(msg.subarray(0, 12));
        setTimeout(() => {
          process.stdout.write(msg.subarray(12));
          process.stdout.write(JSON.stringify({ kind: 'final', ok: true }));
        }, 10);
      });
    `,
  ]);
  const seen: Record<string, unknown>[] = [];
  const code = await runJsonLineProcess(child, 'hello ', (record) => seen.push(record));
  assert.equal(code, 0);
  assert.deepEqual(seen, [
    { kind: 'echo', text: 'hello 日本語' },
    { kind: 'final', ok: true },
  ]);
});
