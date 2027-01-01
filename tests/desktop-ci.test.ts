import './fixtures/own-git-config';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { parse } from 'yaml';
import { installScripts } from '../website/install';
import { releaseSchema } from '../website/release';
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

test('the tests of a person’s files, drafts and folders run on Windows and macOS too', () => {
  const { strategy, steps } = parse(
    readFileSync(path.join(project, '.github/workflows/app.yml'), 'utf8'),
  ).jobs.package;
  assert.deepEqual(
    strategy.matrix.include.map(({ platform }: { platform: string }) => platform),
    ['linux', 'win32', 'darwin'],
  );
  const step = steps.find(({ run }: { run?: string }) => run?.startsWith('node --import tsx'));
  // Linux runs every unit file in the job beside it.
  assert.equal(step.if, "runner.os != 'Linux'");
  const named = step.run.split(' ').slice(4);
  for (const file of ['note-operations', 'drafts', 'files', 'folder-entries'])
    assert.ok(named.includes(`tests/${file}.test.ts`), file);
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
    const { cwd, git, write, commit, published, plan } = fixture(t);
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

    // Of the two records too, only what they say may change.
    const status = path.join(cwd, 'docs/STATUS.md');
    const records = (edit: () => void, base = published) => {
      git('switch', '-q', 'main');
      git('reset', '-q', '--hard', base);
      git('switch', '-qC', 'topic');
      edit();
      commit('Change a record');
      return plan('pull_request', { ...mergeRequest(), PR_BASE_SHA: base });
    };
    for (const [name, edit, mode] of [
      [
        'both edited',
        () => ['STATUS', 'HANDOFF'].forEach((file) => write(`docs/${file}.md`, '# A\n')),
        'record-only',
      ],
      ['one removed', () => rmSync(status), 'full'],
      [
        'one renamed over the other',
        () => git('mv', '-f', 'docs/STATUS.md', 'docs/HANDOFF.md'),
        'full',
      ],
      ['one made executable', () => chmodSync(status, 0o755), 'full'],
      [
        'a link in the place of one',
        () => {
          rmSync(status);
          symlinkSync('HANDOFF.md', status);
        },
        'full',
      ],
    ] as const)
      assert.equal(records(edit), `mode=${mode}`, name);
    git('switch', '-q', 'main');
    git('reset', '-q', '--hard', published);
    rmSync(status);
    const without = commit('Remove the status');
    assert.equal(
      records(() => write('docs/STATUS.md', '# Status\n'), without),
      'mode=full',
      'one added',
    );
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

const jqFixtures = {
  skip:
    bashFixtures.skip ||
    (spawnSync('jq', ['--version']).error && 'jq, which the workflows use, is missing'),
};
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Runs the shell of a workflow's own step in a folder of its own holding `files`, as GitHub
 * runs it, with `commands` standing in for what would reach GitHub: nothing is published.
 */
function runStep(
  t: TestContext,
  [workflow, job, step]: [workflow: string, job: string, step: string],
  files: Record<string, string>,
  commands: Record<string, string>,
  env: NodeJS.ProcessEnv,
) {
  const { jobs } = parse(
    readFileSync(path.join(project, '.github/workflows', `${workflow}.yml`), 'utf8'),
  );
  const script = jobs[job].steps.find(({ name }: { name?: string }) => name === step).run;
  const cwd = mkdtempSync(path.join(tmpdir(), 'irori workflow step '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (file: string, text: string, mode?: number) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text, { mode });
  };
  for (const [file, text] of Object.entries(files)) write(file, text);
  for (const [name, text] of Object.entries(commands)) write(`.bin/${name}`, text, 0o755);
  const { status, stdout, stderr } = spawnSync('bash', ['-e', '-c', script], {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: `${path.join(cwd, '.bin')}${path.delimiter}${process.env.PATH}`,
      GITHUB_REPOSITORY: 'example/irori',
      GITHUB_OUTPUT: path.join(cwd, '.output'),
      GITHUB_STEP_SUMMARY: path.join(cwd, '.summary'),
      ...env,
    },
  });
  return { cwd, status, said: `${stdout}${stderr}` };
}

const collect = ['release', 'publish', 'Collect the tested installers'] as [string, string, string];
/** What a package job of `version` uploads: its files, and the record of them it tested. */
function packaged(platform: string, version: string, names: string[]) {
  const file = (name: string) => `out/make/${name.replace('{}', version)}`;
  const artifacts = names.map((name) => {
    const text = `the bytes of ${name}`;
    return { file: file(name), size: text.length, sha256: sha256(text) };
  });
  const folder = `built/unsigned-irori-${platform}-abc`;
  const evidence = { runtime: { version }, artifacts };
  return {
    evidence,
    files: {
      ...Object.fromEntries(
        names.map((name) => [`${folder}/${file(name)}`, `the bytes of ${name}`]),
      ),
      [`${folder}/test-results/package-smoke.json`]: JSON.stringify(evidence),
    } as Record<string, string>,
  };
}

test(
  'a release carries the very files the package jobs recorded, of the version its tag names',
  jqFixtures,
  (t) => {
    // `gh run download <run> -n <name> -D <folder>`.
    const gh =
      '#!/bin/bash\n[ "$1 $2 $3 $4 $6" = "run download 42 -n -D" ] && cp -r "built/$5" "$7"\n';
    const mac = packaged('darwin-arm64', '1.2.3', ['irori-{}.dmg', 'irori-darwin-{}.zip']);
    const windows = packaged('win32-x64', '1.2.3', [
      'irori-{} Setup.exe',
      'irori-{}-full.nupkg',
      'RELEASES',
    ]);
    const built = { ...mac.files, ...windows.files };
    const run = (files: Record<string, string>, PLATFORMS = 'both') =>
      runStep(
        t,
        collect,
        files,
        { gh },
        { RUN_ID: '42', BUILT: 'abc', TAG: 'v1.2.3-preview.1', PLATFORMS },
      );
    const names = {
      macos: ['irori-1.2.3-macos-arm64.dmg'],
      windows: ['irori-1.2.3-full.nupkg', 'irori-1.2.3-windows-x64-Setup.exe'],
    };
    const original: Record<string, string> = {
      [names.macos[0]]: 'the bytes of irori-{}.dmg',
      [names.windows[0]]: 'the bytes of irori-{}-full.nupkg',
      [names.windows[1]]: 'the bytes of irori-{} Setup.exe',
    };
    for (const [platforms, files] of [
      ['both', [names.windows[0], names.macos[0], names.windows[1]]],
      ['macos', names.macos],
      ['windows', names.windows],
    ] as const) {
      const { cwd, status, said } = run(built, platforms);
      assert.equal(status, 0, `${platforms}: ${said}`);
      const staged = (name: string) => readFileSync(path.join(cwd, 'staged', name), 'utf8');
      const evidence = ['macos', 'windows'].filter(
        (one) => platforms === 'both' || platforms === one,
      );
      assert.deepEqual(readdirSync(path.join(cwd, 'staged')).sort(), [
        'SHA256SUMS.txt',
        ...[...files, ...evidence.map((one) => `${one}-package-evidence.json`)].sort(),
      ]);
      for (const name of files) assert.equal(staged(name), original[name], name);
      assert.equal(
        staged('SHA256SUMS.txt'),
        files.map((name) => `${sha256(original[name])}  ${name}\n`).join(''),
      );
    }

    const evidence = (platform: string) =>
      `built/unsigned-irori-${platform}-abc/test-results/package-smoke.json`;
    const dmg = 'built/unsigned-irori-darwin-arm64-abc/out/make/irori-1.2.3.dmg';
    const recorded = (artifacts: object[]) => ({
      ...built,
      [evidence('darwin-arm64')]: JSON.stringify({ ...mac.evidence, artifacts }),
    });
    for (const [name, files, problem] of [
      [
        'a changed byte',
        { ...built, [dmg]: built[dmg].replace('bytes', 'bites') },
        /irori-1\.2\.3\.dmg: FAILED/,
      ],
      ['a file cut short', { ...built, [dmg]: 'the' }, /irori-1\.2\.3\.dmg size differs/],
      [
        'two files one name could mean',
        recorded([
          ...mac.evidence.artifacts,
          { ...mac.evidence.artifacts[0], file: 'out/make/other.dmg' },
        ]),
        /Expected one file matching .*dmg.* saw 2/,
      ],
      [
        'no installer recorded',
        recorded(mac.evidence.artifacts.slice(1)),
        /Expected one file matching .*dmg.* saw 0/,
      ],
      [
        'another version than the tag names',
        {
          ...built,
          ...packaged('win32-x64', '1.2.4', ['irori-{} Setup.exe', 'irori-{}-full.nupkg']).files,
        },
        /win32-x64 packaged 1\.2\.4, not the version v1\.2\.3-preview\.1 names/,
      ],
    ] as const) {
      const { status, said } = run(files);
      assert.notEqual(status, 0, `${name}: ${said}`);
      assert.match(said, problem, name);
    }
  },
);

test(
  'published notes end with the exact package: the source, the run that tested it, and each file’s size and digest',
  jqFixtures,
  (t) => {
    const files = {
      'irori-1.2.3-macos-arm64.dmg': 'mac',
      'irori-1.2.3-windows-x64-Setup.exe': 'windows',
    };
    const sums = Object.entries(files).map(([name, text]) => `${sha256(text)}  ${name}\n`);
    const run = (notes: string, PULL_REQUEST: string, name = 'docs/releases/1.2.3-preview.1.md') =>
      runStep(
        t,
        ['release', 'publish', 'Write the release notes'],
        {
          [name]: notes,
          'staged/SHA256SUMS.txt': sums.join(''),
          ...Object.fromEntries(
            Object.entries(files).map(([file, text]) => [`staged/${file}`, text]),
          ),
        },
        {},
        {
          TAG: 'v1.2.3-preview.1',
          SHA: 'c0mm1t',
          TREE: 'tr33',
          PULL_REQUEST,
          RUN_URL: 'https://github.com/example/irori/actions/runs/42',
        },
      );
    const notes = '# irori 1.2.3 — fixture\n\nWhat changed.\n';
    for (const [pullRequest, source, other] of [
      [
        '',
        /`c0mm1t`\. \[CI\]\(\S+\/runs\/42\) verified and packaged exactly that commit/,
        /pull request/,
      ],
      [
        '77',
        /`c0mm1t`\. \[CI\]\(\S+\/runs\/42\) verified and packaged pull request #77 .*`tr33`/,
        /exactly that commit/,
      ],
    ] as const) {
      const { cwd, status, said } = run(notes, pullRequest);
      assert.equal(status, 0, said);
      const body = readFileSync(path.join(cwd, 'release-body.md'), 'utf8');
      assert.ok(body.startsWith(`${notes}\n## Exact package\n\n`), body);
      const [first, ...listed] = body.slice(body.indexOf('## Exact package')).split('\n').slice(2);
      assert.match(first, source);
      assert.doesNotMatch(first, other);
      assert.deepEqual(
        listed.slice(0, 2),
        Object.entries(files).map(
          ([name, text]) => `- \`${name}\`: ${text.length} bytes, SHA-256 \`${sha256(text)}\`.`,
        ),
      );
      assert.equal(
        readFileSync(path.join(cwd, '.output'), 'utf8'),
        'title=irori 1.2.3 — fixture\n',
      );
    }
    // Nothing is published without the notes that were reviewed, or without a title to go by.
    assert.match(
      run(notes, '', 'docs/releases/1.2.4-preview.1.md').said,
      /Missing docs\/releases\/1\.2\.3/,
    );
    const untitled = run('What changed.\n', '');
    assert.notEqual(untitled.status, 0);
    assert.match(untitled.said, /must start with a '# ' title/);
  },
);

test(
  'the hourly check fails on a release that lacks a file and on a download page that does not offer it',
  jqFixtures,
  (t) => {
    // `gh api … --jq <filter>` on the release and its files, and `curl … <address>` on the page.
    const gh = `#!/bin/bash
case "$*" in
  *"/releases/tags/$TAG "*) file=release.json ;;
  *"/releases/7/assets"*) file=assets.json ;;
  *) exit 1 ;;
esac
while [ "$1" != --jq ]; do shift; done
exec jq -r "$2" "$file"
`;
    const curl = `#!/bin/bash
address="\${!#}"
file="site/\${address#"$SITE"}"
[ "$file" = site/ ] && file=site/index.html
[ -f "$file" ] || exit 22
exec cat "$file"
`;
    const required = (version: string) => [
      `irori-${version}-windows-x64-Setup.exe`,
      `irori-${version}-macos-arm64.dmg`,
      'SHA256SUMS.txt',
      `irori-${version}-full.nupkg`,
    ];
    const offers = (tag: string) =>
      `const url = "https://github.com/example/irori/releases/download/${tag}/irori.exe";`;
    const check = (tag: string, names: string[], page = offers(tag), starter?: string) =>
      runStep(
        t,
        ['release-sync', 'drift', 'Check that the latest release and the download page are whole'],
        {
          'release.json': '{"id": 7}',
          'assets.json': JSON.stringify(
            names.map((name) => ({ name, state: name === starter ? 'starter' : 'uploaded' })),
          ),
          'site/index.html':
            '<link href="./assets/style.css"><script src="./assets/theme-a1.js"></script><script src="./assets/index-b2.js"></script>',
          'site/assets/theme-a1.js': 'const theme = "light";',
          ...(page && { 'site/assets/index-b2.js': page }),
        },
        { gh, curl },
        { TAG: tag, SITE: 'https://example.invalid/irori/' },
      );
    const tag = 'v1.2.3-preview.1';
    const whole = check(tag, required('1.2.3'));
    assert.equal(whole.status, 0, whole.said);
    const refused = ({ status, said }: ReturnType<typeof check>, problem: string) => {
      assert.notEqual(status, 0, problem);
      assert.ok(said.includes(problem), `${problem}: ${said}`);
    };
    for (const name of required('1.2.3')) {
      const others = required('1.2.3').filter((other) => other !== name);
      refused(check(tag, others), `${tag} has no uploaded ${name}`);
      refused(check(tag, required('1.2.3'), undefined, name), `${tag} has no uploaded ${name}`);
    }
    // An installed irori takes the full package from 0.1.29 on, by version and not by letters.
    for (const [version, needed] of [
      ['0.1.9', false],
      ['0.1.28', false],
      ['0.1.29', true],
      ['0.1.100', true],
    ] as const)
      assert.equal(
        check(`v${version}-preview.1`, required(version).slice(0, 3)).status === 0,
        !needed,
        version,
      );
    for (const page of [offers('v1.2.2-preview.1'), offers('v1.2.3-preview.10'), ''])
      refused(check(tag, required('1.2.3'), page), `The download website does not offer ${tag}`);
  },
);

test(
  'a release is published only once GitHub holds every staged file, by its name',
  jqFixtures,
  (t) => {
    const staged = ['SHA256SUMS.txt', 'irori-1.2.3-macos-arm64.dmg'];
    const uploaded = (name: string) => ({ name, state: 'uploaded' });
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
      const run = runStep(
        t,
        ['release', 'publish', 'Publish the prerelease'],
        {
          ...Object.fromEntries(staged.map((file) => [`staged/${file}`, file])),
          'assets.json': JSON.stringify({ assets }),
        },
        {
          sleep: '#!/bin/sh\n',
          gh: `#!/bin/bash
echo "$*" >> gh.log
[ "$2" = view ] || exit 0
while [ "$1" != --jq ]; do shift; done
exec jq -r "$2" assets.json
`,
        },
        { TAG: 'v1.2.3-preview.1', SHA: 'abc', TITLE: 'irori' },
      );
      const asked = readFileSync(path.join(run.cwd, 'gh.log'), 'utf8');
      assert.deepEqual(
        [run.status, asked.includes('--draft=false')],
        published ? [0, true] : [1, false],
        `${name}: ${run.said}`,
      );
    }
  },
);

test(
  'each install command is tried with another SHA-256 before anything is installed, and that fails unless it is refused for it and leaves nothing',
  { skip: process.platform !== 'linux' && 'on a Mac its script would write to /Applications' },
  (t) => {
    const workflow = 'install-commands';
    const { jobs } = parse(
      readFileSync(path.join(project, `.github/workflows/${workflow}.yml`), 'utf8'),
    );
    const image = 'the disk image';
    const item = (file: string) => ({
      url: `https://example.invalid/${file}`,
      size: '1.0 MiB',
      sha256: sha256(image),
    });
    const scripts = installScripts(
      releaseSchema.parse({
        version: '1.2.3',
        notes: 'https://example.invalid/notes',
        downloads: { 'windows-x64': item('irori.exe'), 'macos-arm64': item('irori.dmg') },
      }),
    );
    const refusals = {
      windows: 'Refuse an installer whose SHA-256 differs',
      mac: 'Refuse a disk image whose SHA-256 differs',
    };
    for (const [job, refusal] of Object.entries(refusals)) {
      const names = jobs[job].steps.map(({ name }: { name?: string }) => name);
      assert.deepEqual(names.slice(-2), [refusal, 'Install with the command'], job);
    }
    // Only Windows runs its step. The digest it changes is the one the command names.
    const { run } = jobs.windows.steps.at(-2);
    const pattern = /Matches\(\$text, '(.+)'\)/.exec(run)![1].replaceAll("''", "'");
    assert.deepEqual(
      [...scripts['install.ps1'].matchAll(RegExp(pattern, 'g'))].map(([, digest]) => digest),
      [sha256(image)],
    );

    const tool = (body: string) => `#!/bin/sh\n${body}\n`;
    const mac = {
      uname: tool('echo Darwin'),
      sysctl: tool('echo 1'),
      pgrep: tool('exit 1'),
      curl: tool(`while [ "$1" != -o ]; do shift; done; printf '%s' '${image}' > "$2"`),
      shasum: tool('exec sha256sum -c -'),
      hdiutil: tool('[ "$1" != attach ] || mkdir "$8/irori.app"'),
      ditto: tool('cp -R "$1" "$2"'),
      codesign: tool('exit 0'),
      open: tool('exit 0'),
    };
    const script = scripts['install.sh'];
    const kept = script.replace('rm -rf "$work"', ':');
    assert.notEqual(kept, script);
    for (const [name, text, tools, problem] of [
      ['the command as it is', script, {}, undefined],
      ['no check', script, { shasum: tool('exit 0') }, /Installed a disk image with another SHA/],
      ['another refusal', script, { curl: tool('exit 22') }, /Expected a refusal for the SHA-256/],
      ['a download that stays', kept, {}, /Left behind: .+irori\.dmg/],
    ] as const) {
      const home = mkdtempSync(path.join(tmpdir(), 'irori install step '));
      t.after(() => rmSync(home, { recursive: true, force: true }));
      mkdirSync(path.join(home, 'tmp'));
      const { status, said } = runStep(
        t,
        [workflow, 'mac', refusals.mac],
        { 'site/install.sh': text },
        { ...mac, ...tools },
        { HOME: home, TMPDIR: path.join(home, 'tmp') },
      );
      assert.equal(status, problem ? 1 : 0, `${name}: ${said}`);
      assert.match(said, problem ?? /The download does not match the published SHA-256/, name);
    }
  },
);
