import type { TestContext } from 'node:test';

/**
 * Makes this process the user `uid` to the check of whether Claude Code would skip
 * its permission checks, outside any sandbox it is told of, so that a test launches
 * Claude Code alike on every machine (`claudeRefusesBypass`). POSIX only. The
 * returned function changes the user for the rest of the test.
 */
export function claudeUser(t: TestContext, uid: number) {
  const kept = {
    IS_SANDBOX: process.env.IS_SANDBOX,
    CLAUDE_CODE_BUBBLEWRAP: process.env.CLAUDE_CODE_BUBBLEWRAP,
  };
  for (const name of Object.keys(kept)) delete process.env[name];
  const getuid = t.mock.method(process as { getuid(): number }, 'getuid', () => uid);
  t.after(() => {
    for (const [name, value] of Object.entries(kept))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });
  return (next: number) => getuid.mock.mockImplementation(() => next);
}
