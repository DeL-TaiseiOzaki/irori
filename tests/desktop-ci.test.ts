import './fixtures/own-git-config';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { parse } from 'yaml';
import {
  chooseSmokes,
  runSmoke,
  skippedStatus,
  smokeName,
  summary,
  uiSmokeGroups,
} from '../scripts/run-ui-smokes';

const project = process.cwd();

function fixture(t: TestContext) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'irori CI fixture '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const write = (file: string, content: string) => writeFileSync(path.join(cwd, file), content);
  const commit = (name: string) => {
    git('add', '-A');
    git('commit', '-qm', name);
    return git('rev-parse', 'HEAD');
  };

  git('init', '-qb', 'main');
  git('config', 'user.email', 'desktop-ci@example.test');
  git('config', 'user.name', 'Desktop CI fixture');
  mkdirSync(path.join(cwd, 'docs'));
  mkdirSync(path.join(cwd, 'docs', 'releases'));
  mkdirSync(path.join(cwd, 'scripts'));
  write('docs/STATUS.md', '# Status\n');
  write('docs/HANDOFF.md', '# Handoff\n');
  write('docs/THIRD_PARTY_NOTICES.md', '# Notices\n');
  copyFileSync(
    path.join(project, 'scripts/release-policy.ts'),
    path.join(cwd, 'scripts/release-policy.ts'),
  );
  const published = commit('Published preview');
  git('tag', 'v0.1.0-preview.1');
  const output = path.join(cwd, '.git', 'ci-output');
  const summary = path.join(cwd, '.git', 'ci-summary');

  const plan = (event: string, eventEnv: NodeJS.ProcessEnv) => {
    writeFileSync(output, '');
    execFileSync('bash', [path.join(project, '.github/ci/plan.sh')], {
      cwd,
      env: {
        ...process.env,
        PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`,
        GITHUB_EVENT_NAME: event,
        GITHUB_REF: 'refs/heads/main',
        GITHUB_SHA: git('rev-parse', 'HEAD'),
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
        ...eventEnv,
      },
    });
    return readFileSync(output, 'utf8').trim();
  };

  return { cwd, git, write, commit, published, plan };
}

test('every Electron UI smoke is in exactly one CI group', () => {
  const scripts = readdirSync(path.join(project, 'scripts'));
  const expected = scripts
    .filter((name) => name === 'ui-smoke.ts' || name.endsWith('-ui-smoke.ts'))
    .map((name) => `scripts/${name}`)
    .sort();
  assert.deepEqual(uiSmokeGroups.flat().sort(), expected);
  // A group the workflow does not name would never run.
  const workflow = parse(readFileSync(path.join(project, '.github/workflows/app.yml'), 'utf8'));
  assert.deepEqual(
    workflow.jobs.ui.strategy.matrix.group,
    uiSmokeGroups.map((_, index) => index + 1),
  );
});

test('test:ui runs every smoke, a CI group, or the smokes named', () => {
  const all = uiSmokeGroups.flat();
  assert.deepEqual(chooseSmokes([]), { scripts: all, keepGoing: false });
  assert.deepEqual(chooseSmokes(['2']), { scripts: uiSmokeGroups[1], keepGoing: false });
  assert.deepEqual(chooseSmokes(['lanes', 'scripts/git-ui-smoke.ts', 'ui', 'lanes-ui-smoke']), {
    scripts: ['scripts/lanes-ui-smoke.ts', 'scripts/git-ui-smoke.ts', 'scripts/ui-smoke.ts'],
    keepGoing: false,
  });
  assert.deepEqual(chooseSmokes(['--keep-going', 'terminal']), {
    scripts: ['scripts/terminal-ui-smoke.ts'],
    keepGoing: true,
  });
  // Every smoke has a name of its own, so a name never stands for two of them.
  assert.equal(new Set(all.map(smokeName)).size, all.length);
  assert.throws(() => chooseSmokes([`${uiSmokeGroups.length + 1}`]), /no CI group \d/);
  assert.throws(() => chooseSmokes(['lane']), /No UI smoke is named lane\. They are: .*\blanes,/);
  assert.throws(() => chooseSmokes(['--keepgoing']), /Unknown option --keepgoing/);
});

test('the runner tells a skipped smoke from a passed one, ends one that does not end, and says what a failure left unrun', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'irori smoke runner '));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const script = (name: string, text: string) => {
    const file = path.join(folder, `${name}.mjs`);
    writeFileSync(file, text);
    return file;
  };
  const ends = (status: number) => `process.exit(${status});`;
  const [passed, skipped, failed, endless] = [
    await runSmoke(script('passed', ends(0))),
    await runSmoke(script('skipped', ends(skippedStatus))),
    await runSmoke(script('failed', ends(3))),
    // Asked to end at its limit, as a smoke waiting on a dialog nobody answers would be.
    await runSmoke(script('endless', 'setInterval(() => {}, 1000);'), 200),
  ];
  assert.deepEqual(
    [passed, skipped, failed, endless].map(({ outcome, status }) => [outcome, status]),
    [
      ['ok', 0],
      ['skip', skippedStatus],
      ['FAIL', 3],
      ['TIME', 124],
    ],
  );
  const timed = (result: typeof passed, seconds: number) => ({ ...result, seconds });
  // A skipped smoke is not among the passed ones, and what a failure left unrun is said.
  assert.deepEqual(summary([timed(passed, 61), timed(skipped, 2), timed(failed, 7)], 5), [
    'UI smokes: 1 of 5 passed, 1 skipped',
    `  ok     61s  ${passed.script}`,
    `  skip    2s  ${skipped.script}`,
    `  FAIL    7s  ${failed.script}`,
    '  2 not run after the failure; --keep-going runs them too.',
  ]);
  assert.deepEqual(summary([timed(passed, 1)], 1), [
    'UI smokes: 1 of 1 passed',
    `  ok      1s  ${passed.script}`,
  ]);
});

const bashFixtures = { skip: process.platform === 'win32' && 'CI plan runs on Linux' };

test(
  'the lightweight PR route uses the tested merge and only regular record edits',
  bashFixtures,
  (t) => {
    const { git, write, commit, published, plan } = fixture(t);
    const mergeRequest = () => {
      const head = git('rev-parse', 'HEAD');
      git('switch', '-q', 'main');
      git('merge', '-q', '--no-ff', 'topic');
      return { PR_BASE_REF: 'main', PR_BASE_SHA: published, PR_HEAD_SHA: head };
    };

    git('switch', '-qc', 'topic');
    write('docs/STATUS.md', '# Status\n\nRecord the published preview.\n');
    commit('Update status');
    const pr = mergeRequest();
    assert.equal(plan('pull_request', pr), 'mode=record-only');
    assert.equal(plan('pull_request', { ...pr, PR_HEAD_SHA: published }), 'mode=full');
    assert.equal(plan('pull_request', { ...pr, PR_BASE_REF: 'other' }), 'mode=full');

    git('reset', '-q', '--hard', published);
    git('switch', '-q', 'topic');
    write('docs/THIRD_PARTY_NOTICES.md', '# Notices\n\nNew distribution dependency.\n');
    commit('Update bundled notices');
    assert.equal(plan('pull_request', mergeRequest()), 'mode=full');
  },
);

test(
  'main keeps a full run when a preview is due or diff evidence is missing',
  bashFixtures,
  (t) => {
    const { git, write, commit, published, plan } = fixture(t);
    write('docs/HANDOFF.md', '# Handoff\n\nRecord the published preview.\n');
    const record = commit('Update handoff');
    assert.equal(plan('push', { PUSH_BEFORE: published }), 'mode=record-only');
    assert.equal(plan('push', { PUSH_BEFORE: '0'.repeat(40) }), 'mode=full');
    assert.equal(plan('workflow_dispatch', {}), 'mode=full');

    write('package.json', '{"version":"0.1.1"}\n');
    write('package-lock.json', '{"version":"0.1.1","packages":{"":{"version":"0.1.1"}}}\n');
    write('docs/releases/0.1.1-preview.1.md', '# A new preview\n');
    const shipping = commit('Change the package');
    write('docs/STATUS.md', '# Status\n\nUpdate the record.\n');
    const nextRecord = commit('Update status');
    assert.equal(plan('push', { PUSH_BEFORE: shipping }), 'mode=full');

    git('tag', 'v0.1.1-preview.1', shipping);
    assert.equal(plan('push', { PUSH_BEFORE: shipping }), 'mode=record-only');
    assert.equal(plan('push', { PUSH_BEFORE: record }), 'mode=full');
    assert.equal(plan('push', { PUSH_BEFORE: nextRecord }), 'mode=full');
  },
);

test(
  'a release is published only once GitHub holds every staged file, by its name',
  {
    skip:
      bashFixtures.skip ||
      (spawnSync('jq', ['--version']).error && 'jq, which stands in for the one in gh, is missing'),
  },
  (t) => {
    const workflow = parse(
      readFileSync(path.join(project, '.github/workflows/release.yml'), 'utf8'),
    );
    const step = workflow.jobs.publish.steps.find(
      ({ name }: { name?: string }) => name === 'Publish the prerelease',
    );
    const staged = ['SHA256SUMS.txt', 'irori-1.2.3-macos-arm64.dmg'];
    const uploaded = (name: string) => ({ name, state: 'uploaded' });
    // The step's own shell runs, with stand-ins for `gh` and `sleep`: nothing is published.
    for (const [name, assets, published] of [
      ['every file uploaded', staged.map(uploaded), true],
      ['listed in another order', [...staged].reverse().map(uploaded), true],
      ['none uploaded', [], false],
      ['a missing upload', [uploaded(staged[0])], false],
      ['an unfinished upload', [uploaded(staged[0]), { name: staged[1], state: 'starter' }], false],
      [
        'another file in place of a staged one',
        [uploaded(staged[0]), uploaded('irori-1.2.3-macos.dmg')],
        false,
      ],
    ] as const) {
      const cwd = mkdtempSync(path.join(tmpdir(), 'irori release '));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      const bin = path.join(cwd, 'bin');
      mkdirSync(bin);
      mkdirSync(path.join(cwd, 'staged'));
      for (const file of staged) writeFileSync(path.join(cwd, 'staged', file), file);
      writeFileSync(path.join(cwd, 'assets.json'), JSON.stringify({ assets }));
      writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\n', { mode: 0o755 });
      writeFileSync(
        path.join(bin, 'gh'),
        `#!/bin/bash
echo "$*" >> gh.log
[ "$2" = view ] || exit 0
while [ "$1" != --jq ]; do shift; done
exec jq -r "$2" assets.json
`,
        { mode: 0o755 },
      );
      const run = spawnSync('bash', ['-e', '-c', step.run], {
        cwd,
        encoding: 'utf8',
        env: {
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
          TAG: 'v1.2.3-preview.1',
          SHA: 'abc',
          TITLE: 'irori',
        },
      });
      const asked = readFileSync(path.join(cwd, 'gh.log'), 'utf8');
      assert.deepEqual(
        [run.status, asked.includes('--draft=false')],
        published ? [0, true] : [1, false],
        `${name}: ${run.stdout}${run.stderr}`,
      );
    }
  },
);
