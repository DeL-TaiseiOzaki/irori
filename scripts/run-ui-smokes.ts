import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The CI groups use the same scripts and local ordering as the full suite.
export const uiSmokeGroups = [
  [
    'scripts/ui-smoke.ts',
    'scripts/dock-ui-smoke.ts',
    'scripts/cloud-ui-smoke.ts',
    'scripts/explorer-ui-smoke.ts',
    'scripts/vault-split-ui-smoke.ts',
    'scripts/stage-columns-ui-smoke.ts',
    'scripts/sandbox-ui-smoke.ts',
    'scripts/harness-ui-smoke.ts',
    'scripts/skills-ui-smoke.ts',
    'scripts/layers-ui-smoke.ts',
    'scripts/git-ui-smoke.ts',
    'scripts/review-ui-smoke.ts',
    'scripts/submodules-ui-smoke.ts',
    'scripts/knowledge-ui-smoke.ts',
    'scripts/ontology-ui-smoke.ts',
    'scripts/terminal-ui-smoke.ts',
    'scripts/lanes-ui-smoke.ts',
    'scripts/columns-ui-smoke.ts',
  ],
  [
    'scripts/windows-ui-smoke.ts',
    'scripts/tab-menu-ui-smoke.ts',
    'scripts/search-ui-smoke.ts',
    'scripts/links-ui-smoke.ts',
    'scripts/markdown-ui-smoke.ts',
    'scripts/note-blocks-ui-smoke.ts',
    'scripts/images-ui-smoke.ts',
    'scripts/updates-ui-smoke.ts',
    'scripts/daily-workflow-ui-smoke.ts',
    'scripts/reading-position-ui-smoke.ts',
    'scripts/language-ui-smoke.ts',
    'scripts/setup-guide-ui-smoke.ts',
    'scripts/brain-settings-ui-smoke.ts',
    'scripts/external-access-ui-smoke.ts',
    'scripts/vault-layers-ui-smoke.ts',
    'scripts/schema-settings-ui-smoke.ts',
    'scripts/overview-ui-smoke.ts',
    'scripts/your-ai-ui-smoke.ts',
    'scripts/home-ui-smoke.ts',
    'scripts/viewers-ui-smoke.ts',
    'scripts/web-pages-ui-smoke.ts',
    'scripts/web-page-reading-ui-smoke.ts',
  ],
  [
    'scripts/find-in-file-ui-smoke.ts',
    'scripts/note-changes-ui-smoke.ts',
    'scripts/properties-ui-smoke.ts',
    'scripts/routines-ui-smoke.ts',
    'scripts/comments-ui-smoke.ts',
    'scripts/conversations-ui-smoke.ts',
    'scripts/work-details-ui-smoke.ts',
    'scripts/irori-threads-ui-smoke.ts',
    'scripts/session-board-ui-smoke.ts',
    'scripts/brain-ai-ui-smoke.ts',
    'scripts/reference-picker-ui-smoke.ts',
    'scripts/rail-groups-ui-smoke.ts',
    'scripts/account-ui-smoke.ts',
    'scripts/window-items-ui-smoke.ts',
    'scripts/providers-ui-smoke.ts',
    'scripts/hidden-files-ui-smoke.ts',
    'scripts/remote-hosts-ui-smoke.ts',
    'scripts/remote-control-ui-smoke.ts',
    'scripts/file-view-ui-smoke.ts',
    'scripts/pages-ui-smoke.ts',
  ],
];

/** A smoke's short name: `lanes` for scripts/lanes-ui-smoke.ts, `ui` for scripts/ui-smoke.ts. */
export function smokeName(script: string) {
  return path.basename(script, '.ts').replace(/-?ui-smoke$/, '') || 'ui';
}

const usage = 'Usage: npm run test:ui -- [1|2|3 | <name>...] [--keep-going]';

/**
 * What `npm run test:ui -- <arguments>` runs: every smoke, one CI group, or smokes by name
 * (`lanes`, `lanes-ui-smoke` or `scripts/lanes-ui-smoke.ts`), so that a change can be tried
 * against the smokes of its area while the pull request's CI runs them all. A failure stops
 * the run unless `--keep-going` asks for the rest too.
 */
export function chooseSmokes(args: string[]): { scripts: string[]; keepGoing: boolean } {
  const keepGoing = args.includes('--keep-going');
  const rest = args.filter((arg) => arg !== '--keep-going');
  const all = uiSmokeGroups.flat();
  const option = rest.find((arg) => arg.startsWith('-'));
  if (option) throw Error(`Unknown option ${option}. ${usage}`);
  if (rest.length === 0) return { scripts: all, keepGoing };
  if (rest.length === 1 && /^\d+$/.test(rest[0])) {
    const group = uiSmokeGroups[Number(rest[0]) - 1];
    if (!group) throw Error(`There is no CI group ${rest[0]}. ${usage}`);
    return { scripts: group, keepGoing };
  }
  const scripts = rest.map((arg) => {
    const found = all.find((script) => smokeName(script) === smokeName(arg));
    if (!found)
      throw Error(`No UI smoke is named ${arg}. They are: ${all.map(smokeName).join(', ')}`);
    return found;
  });
  return { scripts: [...new Set(scripts)], keepGoing };
}

/** The exit code of a smoke that checked nothing on this machine; `skip` in tests/fixtures/smoke.ts ends with it. */
export const skippedStatus = 77;

/** One smoke takes about a minute at most. One that waits on a dialog nobody answers would wait for ever. */
const limitMs = 10 * 60_000;

export type SmokeResult = {
  script: string;
  seconds: number;
  outcome: 'ok' | 'skip' | 'FAIL' | 'TIME';
  status: number;
};

/**
 * Runs one script to its end, or to the limit: past it the script is asked to end, which lets
 * Playwright close the app it started, asked again, and then ended.
 */
export function runSmoke(script: string, limit = limitMs): Promise<SmokeResult> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', script], {
      stdio: 'inherit',
      env: { ...process.env, IRORI_UI_SMOKE_RUNNER: '1' },
    });
    let late = false;
    const timers = [
      setTimeout(() => {
        late = true;
        console.error(`${script} did not end within ${limit / 1000} s.`);
        child.kill('SIGTERM');
      }, limit),
      setTimeout(() => child.kill('SIGTERM'), limit + 10_000),
      setTimeout(() => child.kill('SIGKILL'), limit + 20_000),
    ];
    child.on('error', reject);
    child.on('exit', (code) => {
      for (const timer of timers) clearTimeout(timer);
      const status = late ? 124 : (code ?? 1);
      const outcome = late
        ? 'TIME'
        : status === 0
          ? 'ok'
          : status === skippedStatus
            ? 'skip'
            : 'FAIL';
      resolve({ script, seconds: Math.round((Date.now() - started) / 1000), outcome, status });
    });
  });
}

/** What a run says at its end. A skipped smoke is neither passed nor failed. */
export function summary(results: SmokeResult[], asked: number) {
  const count = (...outcomes: SmokeResult['outcome'][]) =>
    results.filter((result) => outcomes.includes(result.outcome)).length;
  const skipped = count('skip');
  const lines = [
    `UI smokes: ${count('ok')} of ${asked} passed${skipped ? `, ${skipped} skipped` : ''}`,
    ...results.map(
      ({ script, seconds, outcome }) =>
        `  ${outcome.padEnd(4)} ${String(seconds).padStart(4)}s  ${script}`,
    ),
  ];
  const notRun = asked - results.length;
  if (notRun > 0) lines.push(`  ${notRun} not run after the failure; --keep-going runs them too.`);
  return lines;
}

const failed = (result: SmokeResult) => result.outcome === 'FAIL' || result.outcome === 'TIME';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let run: ReturnType<typeof chooseSmokes>;
  try {
    run = chooseSmokes(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }

  const results: SmokeResult[] = [];
  for (const script of run.scripts) {
    console.log(`Running ${script}`);
    const result = await runSmoke(script);
    results.push(result);
    if (failed(result) && !run.keepGoing) break;
  }

  console.log(`\n${summary(results, run.scripts.length).join('\n')}`);
  const first = results.find(failed);
  if (first) process.exit(first.status);
}
