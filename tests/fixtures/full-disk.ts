import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import type { TestContext } from 'node:test';

type Call = (...input: unknown[]) => Promise<unknown>;

/**
 * A disk with no room left for the files `at` names, until the returned function is called:
 * such a file is made and nothing of its bytes fits, as a full disk leaves a small one, and of
 * what is added to one, a part fits. What is written through a temporary file beside its place
 * is named by that file's own path.
 */
export function fullDisk(t: TestContext, at: (file: string) => boolean) {
  const full = () =>
    Object.assign(Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  let met = 0;
  const open = fs.open.bind(fs) as (...input: unknown[]) => Promise<fs.FileHandle>;
  const mocks = [
    t.mock.method(fs, 'open', async (...input: unknown[]) => {
      const handle = await open(...input);
      if (/[wa]/.test(String(input[1])) && at(String(input[0])))
        t.mock.method(handle, 'writeFile', async () => {
          met++;
          throw full();
        });
      return handle;
    }),
    ...(['writeFile', 'appendFile'] as const).map((name) => {
      const write = fs[name].bind(fs) as Call;
      return t.mock.method(fs, name, async (...input: unknown[]) => {
        if (typeof input[0] !== 'string' || !at(input[0])) return write(...input);
        met++;
        const text = name === 'appendFile' ? String(input[1]) : '';
        await write(input[0], text.slice(0, text.length / 2), input[2]);
        throw full();
      });
    }),
  ];
  return () => {
    for (const { mock } of mocks) mock.restore();
    assert(met, 'the full disk was met');
  };
}
