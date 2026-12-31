import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Import this first in a test file that runs the installed Git. Git then reads neither
 * the configuration nor the ignore list of the person running the tests: either could
 * change a result, and in a home folder on a network share opening them can hold a Git
 * process for many seconds. A test that needs a global configuration names its own.
 */
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
// Never made, so Git finds no `git/ignore` or `git/attributes` in it either.
process.env.XDG_CONFIG_HOME = path.join(tmpdir(), 'irori-tests-no-config');
// irori's inspections run without `GIT_CONFIG_GLOBAL`, so their Git reads `~/.gitconfig`:
// the home folder is an empty one of this process.
const home = mkdtempSync(path.join(tmpdir(), 'irori-tests-home-'));
process.env.HOME = home;
process.on('exit', () => rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
