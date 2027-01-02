import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { expect as playwrightExpect, type ElectronApplication, type Page } from '@playwright/test';
import { skippedStatus } from '../../scripts/run-ui-smokes';

/**
 * The home folder of every smoke and of the irori it starts, unless the smoke makes one of
 * its own: an empty one. irori keeps conversations and the work log in `~/irori`, and a
 * smoke that ran an agent would leave its own among those of the person running it.
 */
const personsHome = homedir();
const home = mkdtempSync(path.join(tmpdir(), 'irori-smoke-home-'));
// A screen of the person's own is opened with the key in their home folder.
const screenKey = path.join(personsHome, '.Xauthority');
if (!process.env.XAUTHORITY && existsSync(screenKey)) process.env.XAUTHORITY = screenKey;
process.env.HOME = home;
process.env.USERPROFILE = home;
process.on('exit', () => rmSync(home, { recursive: true, force: true, maxRetries: 5 }));

/** How long a UI smoke waits for irori before the step counts as failed. */
const deadline = 30_000;

/**
 * The `expect` of every UI smoke and of the fixtures they share (tests/test-rules.test.ts
 * holds them to it). What a smoke waits for is irori's own work: a save flushed to its disk,
 * a process started. On a disk or a machine that others keep busy either takes many
 * seconds, so the deadline is long. A step that never comes still fails, only later.
 */
export const expect = playwrightExpect.configure({ timeout: deadline });

/** The window every smoke starts in; a step that is about another size sets that itself. */
const windowSize = { width: 1440, height: 960 };

/**
 * irori's first window, as wide on every machine. Left alone it opens no larger than the
 * screen, and what irori lays out in a narrower window is not what the steps were written
 * for: a tree folded away, a button under the next lane. A screen that keeps the window
 * narrower fails the smoke here, by name; one that keeps it lower does not.
 */
export async function firstWindow(app: ElectronApplication): Promise<Page> {
  const page = await app.firstWindow();
  const window = await app.browserWindow(page);
  await window.evaluate(
    (window, { width, height }) => window.setContentSize(width, height),
    windowSize,
  );
  await expect
    .poll(() => page.evaluate(() => innerWidth), {
      message: `irori's window is not the ${windowSize.width} px wide the UI smokes are written for. A larger screen gives it that, or on Linux one without a window manager: xvfb-run -a npm run test:ui`,
    })
    .toBe(windowSize.width);
  return page;
}

/**
 * Ends a smoke that can check nothing on this machine, saying why. `npm run test:ui` shows
 * it as skipped, not as passed.
 */
export function skip(reason: string): never {
  console.log(`SKIPPED: ${reason}`);
  process.exit(process.env.IRORI_UI_SMOKE_RUNNER ? skippedStatus : 0);
}

/** What still runs under a process, as `ps` lists it. */
function descendants(pid: number) {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/));
  const under = new Set([String(pid)]);
  const found: { pid: number; command: string }[] = [];
  // A process may stand before its parent in the list.
  for (let before = 0; before !== under.size;) {
    before = under.size;
    for (const [id, parent, ...args] of rows)
      if (under.has(parent) && !under.has(id)) {
        under.add(id);
        found.push({ pid: Number(id), command: args.join(' ').slice(0, 200) });
      }
  }
  return found;
}

/**
 * Quits irori. Quitting during a run asks first, and nobody answers that dialog in a smoke:
 * an app that does not quit is ended and fails the smoke, saying what still ran under it,
 * without hiding the failure that left the run going. What ran under it is ended too: a
 * stand-in left behind holds the app's output open, and `close` waits for that.
 */
export async function quit(app: ElectronApplication) {
  const timer = setTimeout(() => {
    let running: ReturnType<typeof descendants> = [];
    try {
      running = descendants(app.process().pid!);
    } catch {
      // No `ps` on this system: the message goes without the list.
    }
    console.error(
      [
        `irori did not quit within ${deadline / 1000} s and was ended.`,
        ...running.map(({ command }) => command),
      ].join('\n'),
    );
    process.exitCode = 1;
    app.process().kill('SIGKILL');
    for (const { pid } of running)
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // It ended with the app.
      }
  }, deadline);
  try {
    await app.close();
  } finally {
    clearTimeout(timer);
  }
}
