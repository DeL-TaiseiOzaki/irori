import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Why this account cannot make a symbolic link, or false when it can. */
function refused() {
  const folder = mkdtempSync(path.join(tmpdir(), 'irori-links-'));
  try {
    symlinkSync(path.join(folder, 'file'), path.join(folder, 'link'));
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    return 'this account may not make symbolic links; Windows lets an administrator, or anyone in Developer Mode';
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * For a test that makes symbolic links of its own. Windows lets only some accounts make them,
 * so the account is asked, not the system: where it may, as on GitHub's runners, the test runs.
 */
export const symbolicLinks = { skip: refused() };
