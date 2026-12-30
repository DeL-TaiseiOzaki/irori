import './fixtures/own-git-config';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../src/host/files';
import { YourAiService } from '../src/host/you';
import { WorkspaceService } from '../src/host/workspaces';
import { SettingsService } from '../src/host/settings';
import { GitService } from '../src/git/service';
import { AgentService } from '../src/agents/service';
import { conversationMetas } from './fixtures/conversations';
import {
  failedReport,
  nothingToDo,
  parseRoutine,
  routineFolderName,
  RoutineService,
  type RoutineHost,
} from '../src/host/routines';
import { PythonRuntime, uvVersion } from '../src/host/python-runtime';
import { AgentSetup } from '../src/host/agent-setup';
import {
  agentDraft,
  createsRoutine,
  draftFromYaml,
  formProblems,
  joinCommand,
  runDraft,
  splitCommand,
  yamlFromDraft,
  type StepDraft,
} from '../src/domain/routine-file';
import { reversibleStorage, SecretStore } from '../src/host/keystore';
import { agentAccessLabel } from '../src/domain/agent-access';
import { setLanguage } from '../src/domain/i18n';
import {
  lineDiff,
  stepAccessLabel,
  stepLabel,
  type RoutineRef,
  type RoutineRun,
  type RunRoutine,
} from '../src/domain/routines';
import type { AgentEvent } from '../src/domain/types';
import { agentIds } from '../src/domain/types';
import type { GitTarget } from '../src/domain/git';

const fixtureOptions = {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
  timeout: 30000,
};
const until = async (check: () => boolean | Promise<boolean>, what: string) => {
  for (let n = 0; n < 1000; n++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw Error(`Timed out waiting for ${what}`);
};

test('routine.yaml is read strictly, with one-sentence reasons', () => {
  const good = parseRoutine(
    `name: Mail triage
steps:
  - run: fetch.js
  - run: [gh, api, user]
    secrets: [GH_TOKEN]
  - agent: irori
    vaults: all
    access: full-access
    cli: claude
    prompt: |
      Put each mail in $IRORI_WORK into the vault it concerns.
`,
    'irori',
  );
  assert.ok('steps' in good, JSON.stringify(good));
  assert.equal(good.name, 'Mail triage');
  assert.deepEqual(good.steps[0], { kind: 'run', run: 'fetch.js' });
  assert.deepEqual(good.steps[1], {
    kind: 'run',
    run: ['gh', 'api', 'user'],
    secrets: ['GH_TOKEN'],
  });
  assert.equal(good.steps[2].kind === 'agent' && good.steps[2].vaults, 'all');
  const problem = (text: string, owner: 'irori' | 'vault' = 'vault') => {
    const result = parseRoutine(text, owner);
    assert.ok('problem' in result, `accepted: ${text}`);
    return result.problem;
  };
  assert.match(problem('name: [unclosed\n'), /routine\.yaml を読めません（2 行目）/);
  assert.match(problem('name: A\nname: B\nsteps: [{run: a.js}]\n'), /routine\.yaml を読めません/);
  assert.match(problem('name: A\nwhen: "0 8 * * *"\nsteps: [{run: a.js}]\n'), /不明なキー.*when/);
  assert.match(problem('steps: [{run: a.js}]\n'), /name がありません/);
  assert.match(problem('name: A\nsteps: []\n'), /steps が正しくありません/);
  assert.match(
    problem('name: A\nsteps: [{run: a.js, agent: vault}]\n'),
    /ステップ 1 には run か agent/,
  );
  assert.match(
    problem('name: A\nsteps: [{run: a.js}, {agent: vault, prompt: go}]\n'),
    /ステップ 2 の access がありません/,
  );
  assert.match(
    problem('name: A\nsteps: [{agent: vault, access: everything, prompt: go}]\n'),
    /access は default \/ full-access のどれか/,
  );
  assert.match(
    problem('name: A\nsteps: [{agent: vault, access: default, promt: go}]\n'),
    /ステップ 1 に不明なキー.*promt/,
  );
  for (const run of [
    '../outside.js',
    '/etc/passwd',
    'a\\\\b.js',
    'C:/x.js',
    '[../bin/tool]',
    '[-rf]',
  ])
    assert.match(
      problem(`name: A\nsteps: [{run: ${run}}]\n`),
      /ステップ 1 の run が正しくありません/,
    );
  assert.match(
    problem('name: A\nsteps: [{agent: irori, access: default, prompt: go}]\n'),
    /vault のルーティンでは agent: vault/,
  );
  assert.match(
    problem('name: A\nsteps: [{agent: vault, access: default, prompt: go}]\n', 'irori'),
    /irori agent のルーティンでは agent: irori/,
  );
  assert.match(
    problem('name: A\nsteps: [{agent: vault, vaults: all, access: default, prompt: go}]\n'),
    /vaults は agent: irori/,
  );
  assert.match(
    problem('name: A\nsteps: [{agent: vault, access: default, prompt: "  "}]\n'),
    /ステップ 1 の prompt がありません/,
  );
  assert.match(problem('name: ""\nsteps: [{run: a.js}]\n'), /name がありません/);
});

test('the form says what stops a routine beside each field, in its words', () => {
  const agent = (fields: string) =>
    `name: A\nsteps:\n  - agent: irori\n${fields}    access: full-access\n    prompt: go\n`;
  assert.deepEqual(formProblems(agent(''), 'irori'), {});
  assert.deepEqual(formProblems(agent('').replace('name: A', 'name: ""'), 'irori'), {
    name: '名前がありません。',
  });
  assert.deepEqual(formProblems('name: A\nsteps: []\n', 'irori'), {
    steps: 'ステップを追加してください。',
  });
  assert.deepEqual(formProblems(agent('    vaults: []\n'), 'irori'), {
    '0.vaults': '渡す vault を選んでください。',
  });
  assert.deepEqual(
    formProblems(agent('    vaults: []\n').replace('prompt: go', 'prompt: ""'), 'irori'),
    {
      '0.vaults': '渡す vault を選んでください。',
      '0.prompt': 'エージェントへの指示がありません。',
    },
  );
  // Every field says its own, the name and each step at once.
  assert.deepEqual(
    formProblems(
      'name: ""\nsteps:\n  - agent: irori\n    access: full-access\n    prompt: ""\n  - run: []\n  - run: ../outside.js\n  - run: ""\n',
      'irori',
    ),
    {
      name: '名前がありません。',
      '0.prompt': 'エージェントへの指示がありません。',
      '1.run': 'コマンドがありません。',
      '2.run': 'ファイルが正しくありません。',
      '3.run': 'ファイルがありません。',
    },
  );
  // What no field holds is said for the step as a whole.
  assert.deepEqual(
    formProblems('name: A\nsteps: [{agent: vault, access: default, prompt: go}]\n', 'irori'),
    {
      '0': 'ステップ 1: irori agent のルーティンでは agent: irori を使います。',
    },
  );
  // The text keeps the words it is written in.
  assert.deepEqual(parseRoutine('name: A\nsteps: [{run: ""}]\n', 'vault'), {
    name: 'A',
    problem: 'ステップ 1 の run がありません。',
  });
  setLanguage('en');
  try {
    assert.deepEqual(formProblems(agent('').replace('prompt: go', 'prompt: ""'), 'irori'), {
      '0.prompt': 'The instruction to the agent is missing.',
    });
    assert.deepEqual(formProblems(agent('    vaults: []\n'), 'irori'), {
      '0.vaults': 'Choose the vaults.',
    });
    assert.deepEqual(formProblems(agent('').replace('name: A', 'name: ""'), 'irori'), {
      name: 'The name is missing.',
    });
  } finally {
    setLanguage('ja');
  }
});

test('作成 makes an unfinished routine only as the person has seen it', () => {
  const both = { name: '名前がありません。', '0.prompt': 'エージェントへの指示がありません。' };
  const prompt = { '0.prompt': 'エージェントへの指示がありません。' };
  const made = (values: Partial<Parameters<typeof createsRoutine>[0]>) =>
    createsRoutine({ name: 'A', problems: {}, pressed: true, ...values });
  // Nothing stops it: made by the button and by Enter in a field.
  assert.equal(made({}), true);
  assert.equal(made({ pressed: false }), true);
  // The first press shows what is missing; the next one with nothing changed makes it.
  assert.equal(made({ problems: prompt }), false);
  assert.equal(made({ problems: prompt, shown: prompt }), true);
  // The name just written leaves another problem than those shown: it is shown on its own.
  assert.equal(made({ problems: prompt, shown: both }), false);
  // A problem that came since is shown too.
  assert.equal(made({ problems: { '1.run': 'コマンドがありません。' }, shown: prompt }), false);
  // Enter in a field never makes one while something is missing.
  assert.equal(made({ problems: prompt, shown: prompt, pressed: false }), false);
  // One without a name is never made.
  assert.equal(made({ name: '', problems: both, shown: both }), false);
});

test('the editor reads routine.yaml as a form and writes it back keeping comments', () => {
  const text = `# Written by hand
name: Mail triage
steps:
  - run: fetch.sh # the fetcher
    secrets: [GMAIL_TOKEN]
  - agent: irori
    vaults: all
    access: default # or full-access
    prompt: |
      Read the mail.
`;
  const read = draftFromYaml(text);
  assert.ok('draft' in read, JSON.stringify(read));
  assert.deepEqual(read.draft, {
    name: 'Mail triage',
    steps: [
      { kind: 'run', file: 'fetch.sh', secrets: ['GMAIL_TOKEN'], origin: 0 },
      {
        kind: 'agent',
        vaults: 'all',
        access: 'default',
        cli: undefined,
        model: undefined,
        prompt: 'Read the mail.\n',
        origin: 1,
      },
    ],
  });
  // Unchanged, the text comes back as it was.
  assert.equal(yamlFromDraft(read.draft, 'irori', text), text);
  // Steps the person kept keep their comments; new ones are written plainly.
  const [fetch, sort] = read.draft.steps;
  const changed = yamlFromDraft(
    {
      name: 'Mail triage',
      steps: [
        { ...agentDraft(), prompt: 'First line\nsecond line', cli: 'antigravity' },
        { ...sort, prompt: 'Read the mail again.\n' } as StepDraft,
        { ...fetch, secrets: [] } as StepDraft,
        { ...runDraft(), command: 'gh api "a b" 5', secrets: ['GH_TOKEN'] },
      ],
    },
    'irori',
    text,
  );
  assert.equal(
    changed,
    `# Written by hand
name: Mail triage
steps:
  - agent: irori
    access: full-access
    cli: antigravity
    prompt: |-
      First line
      second line
  - agent: irori
    vaults: all
    access: default # or full-access
    prompt: |
      Read the mail again.
  - run: fetch.sh # the fetcher
  - run: [gh, api, a b, "5"]
    secrets: [GH_TOKEN]
`,
  );
  assert.ok('steps' in parseRoutine(changed, 'irori'));
  // A vault's routine names its own agent and hands no vaults.
  const vault = yamlFromDraft(
    { name: 'New: one', steps: [{ ...agentDraft(), vaults: 'all' }] },
    'vault',
  );
  assert.equal(
    vault,
    'name: "New: one"\nsteps:\n  - agent: vault\n    access: default\n    prompt: ""\n',
  );
  // What the form cannot hold is edited as text, with the reason.
  for (const [unfit, reason] of [
    ['name: A\nwhen: daily\nsteps: []\n', /不明なキー.*when/],
    ['name: A\nsteps: [{run: a.js, promt: x}]\n', /不明なキー.*promt/],
    ['name: [unclosed\n', /読めません/],
    ['name: A\nsteps: [{agent: vault, access: everything}]\n', /access は/],
  ] as const) {
    const result = draftFromYaml(unfit);
    assert.ok('problem' in result, unfit);
    assert.match(result.problem, reason);
  }
  // An unfinished routine still opens. Its vault choice stays at standard.
  const template = draftFromYaml('name: X\nsteps:\n  # hint\n  - agent: irori\n    prompt: |\n');
  assert.ok('draft' in template);
  assert.deepEqual(template.draft.steps[0], {
    kind: 'agent',
    vaults: undefined,
    access: 'default',
    cli: undefined,
    model: undefined,
    prompt: '',
    origin: 0,
  });
  // A command line as the terminal takes it, and back.
  assert.deepEqual(splitCommand(`gh api "a b" 'c d' e\\ f "q\\"x"  `), [
    'gh',
    'api',
    'a b',
    'c d',
    'e f',
    'q"x',
  ]);
  const argv = ['a b', 'q"x', '', 'back\\slash', 'plain'];
  assert.deepEqual(splitCommand(joinCommand(argv)), argv);
});

test("a program step's label quotes its arguments as the editor writes them", () => {
  const run = ['echo', 'مرحبا שלום', 'two words', 'plain', '', 'say "hi"'];
  const label = stepLabel({ kind: 'run', run });
  assert.equal(label, 'echo "مرحبا שלום" "two words" plain "" "say \\"hi\\""');
  assert.deepEqual(splitCommand(label), run);
  // A step written as one line is shown as written.
  assert.equal(stepLabel({ kind: 'run', run: 'fetch.js --all' }), 'fetch.js --all');
});

test('the gate, the failure marker and the review difference are read exactly', () => {
  assert.equal(nothingToDo('fetched 0\n{"continue": false}\n'), true);
  assert.equal(nothingToDo('{"continue":false}\r\n'), true);
  assert.equal(nothingToDo('{"continue": false}\nfetched 3\n'), false);
  assert.equal(nothingToDo('{"continue": true}'), false);
  assert.equal(nothingToDo('{"continue": "false"}'), false);
  assert.equal(
    failedReport('[FAILED] Two mails had no vault.\nDetails…'),
    'Two mails had no vault.',
  );
  assert.equal(failedReport('Done. [FAILED] appears later'), undefined);
  assert.deepEqual(lineDiff('a\nb\nc\nd\ne\nf\ng\nh\ni\n', 'a\nb\nc\nd\nE\nf\ng\nh\ni\n', 1), [
    { kind: '…', text: '' },
    { kind: ' ', text: 'd' },
    { kind: '-', text: 'e' },
    { kind: '+', text: 'E' },
    { kind: ' ', text: 'f' },
    { kind: '…', text: '' },
  ]);
  assert.deepEqual(lineDiff('x\n', 'x\ny\n'), [
    { kind: ' ', text: 'x' },
    { kind: '+', text: 'y' },
    { kind: ' ', text: '' },
  ]);
});

test('an agent step names what its access means on the CLI that runs it', () => {
  assert.equal(
    stepAccessLabel({ agent: 'vault', access: 'default', cli: 'antigravity' }),
    agentAccessLabel('antigravity'),
  );
  assert.equal(
    stepAccessLabel({ agent: 'vault', access: 'full-access', cli: 'codex' }),
    agentAccessLabel('codex', 'full-access'),
  );
  // The panel's CLI is chosen when the run starts, so its approvals are that CLI's.
  assert.equal(stepAccessLabel({ agent: 'vault', access: 'default' }), '承認はパネルの CLI 次第');
});

test('legacy irori steps have full access on every CLI while vault steps keep their choice', () => {
  for (const cli of [...agentIds, undefined]) {
    for (const agent of ['irori', 'vault'] as const) {
      for (const access of ['default', 'full-access'] as const) {
        const step = { agent, access, cli, prompt: 'Read the note.' };
        const parsed = parseRoutine(JSON.stringify({ name: 'Read', steps: [step] }), agent);
        assert.ok('steps' in parsed);
        const effective = agent === 'irori' ? 'full-access' : access;
        assert.equal(parsed.steps[0].kind === 'agent' && parsed.steps[0].access, effective);
        if (effective === 'full-access') assert.equal(stepAccessLabel(step), 'フルアクセス');
        else if (cli) assert.equal(stepAccessLabel(step), agentAccessLabel(cli, 'default'));
      }
    }
  }
  // Switching the new routine to a vault after opening YAML must not opt in to full access.
  const text = yamlFromDraft(
    { name: 'Read', steps: [{ ...agentDraft(), prompt: 'Read.' }] },
    'irori',
  );
  assert.match(text, /access: full-access/);
  const opened = draftFromYaml(text);
  assert.ok('draft' in opened);
  assert.match(yamlFromDraft(opened.draft, 'vault', text), /access: default/);
});

async function setup(t: TestContext, { javascript = true, keychain = true } = {}) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori routines '));
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'agy'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
    { mode: 0o700 },
  );
  const oldPath = process.env.PATH;
  process.env.PATH = bin + path.delimiter + oldPath;
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Product 日本語');
  await mkdir(root);
  await writeFile(path.join(root, 'note.md'), '# Product\n');
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      {
        cwd: root,
        stdio: 'pipe',
      },
    );
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'Start');
  const space = await files.register(root, 'Product', 'team');
  const you = new YourAiService(files.dataDir, path.join(base, 'home'));
  await you.load();
  await you.create();
  const { id: youId, root: youRoot } = await you.load();
  const events: AgentEvent[] = [];
  const agents = new AgentService(files, (event) => events.push(event), undefined, undefined, you);
  const workspaces = new WorkspaceService(files);
  const workspace = await workspaces.save('Lab', [space.scopeId]);
  const settings = new SettingsService(files.dataDir);
  if (javascript) await settings.save({ routineRuntimes: ['javascript'] });
  const gitService = new GitService(files);
  const emitted: RoutineRun[] = [];
  const secrets = new SecretStore(
    path.join(files.dataDir, 'secrets.json'),
    keychain ? reversibleStorage : undefined,
  );
  const host = {
    dataDir: files.dataDir,
    files,
    you,
    agents,
    workspaces: () => workspaces.list(),
    settings: () => settings.read(),
    gitStatus: (target: GitTarget) => gitService.status(target),
    secrets,
    canStart: () => {},
    emit: (run: RoutineRun) => emitted.push(structuredClone(run)),
    python: undefined as RoutineHost['python'],
  };
  const routines = new RoutineService(host);
  await routines.init();
  t.after(async () => {
    await routines.stopAll();
    await agents.cancel();
    process.env.PATH = oldPath;
    await rm(base, { recursive: true, force: true });
  });
  /** Writes a routine folder in the vault or the irori agent's folder. */
  const routine = async (
    folder: string,
    contents: Record<string, string>,
    owner: 'vault' | 'irori' = 'vault',
  ): Promise<RoutineRef> => {
    const dir =
      owner === 'vault'
        ? path.join(root, '.irori', 'routines', folder)
        : path.join(youRoot, 'routines', folder);
    for (const [rel, text] of Object.entries(contents)) {
      await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await writeFile(path.join(dir, rel), text, { mode: rel.endsWith('.sh') ? 0o700 : 0o600 });
    }
    return { owner: owner === 'vault' ? space.scopeId : youId, folder };
  };
  const listed = async (ref: RoutineRef) =>
    (await routines.list(workspace.id)).find(
      (item) => item.ref.owner === ref.owner && item.ref.folder === ref.folder,
    )!;
  /** Starts a run as the view does: review, then run with the reviewed digest. */
  const start = async (ref: RoutineRef, agentsChoice = {}) => {
    const review = await routines.review(ref);
    return routines.run(ref, {
      workspaceId: workspace.id,
      digest: review.digest,
      agents: agentsChoice,
    });
  };
  const ended = async (ref: RoutineRef, id: string) => {
    await until(async () => !routines.busy, 'the routine to end');
    const run = (await routines.runs(ref)).find((item) => item.id === id)!;
    assert.ok(run.endedAt, JSON.stringify(run));
    return run;
  };
  return {
    base,
    youId,
    root,
    space,
    you,
    youRoot,
    files,
    agents,
    events,
    workspace,
    settings,
    routines,
    host,
    secrets,
    emitted,
    routine,
    listed,
    start,
    ended,
    git,
  };
}

const fetchJs = `const fs = require('node:fs');
const path = require('node:path');
const count = path.join(process.env.IRORI_STATE, 'count');
const n = (fs.existsSync(count) ? Number(fs.readFileSync(count, 'utf8')) : 0) + 1;
fs.writeFileSync(count, String(n));
fs.writeFileSync(path.join(process.env.IRORI_WORK, 'items.txt'), 'first\\nsecond\\n');
console.log('fetched 2 in ' + path.basename(process.cwd()) + ', run ' + n);
console.log('routine ' + path.basename(process.env.IRORI_ROUTINE));
`;
const placeJs = `const fs = require('node:fs');
const path = require('node:path');
const items = fs.readFileSync(path.join(process.env.IRORI_WORK, 'items.txt'), 'utf8');
fs.mkdirSync('inbox', { recursive: true });
fs.writeFileSync(path.join('inbox', 'items.md'), items);
console.error('placed');
`;

test(
  'a routine runs only as reviewed: steps in order, a shared work folder, kept state and a new review after a change',
  fixtureOptions,
  async (t) => {
    const { routines, routine, listed, start, ended, workspace, root, base, files } =
      await setup(t);
    const ref = await routine('collect', {
      'routine.yaml': 'name: Collect\nsteps:\n  - run: fetch.js\n  - run: place.js\n',
      'fetch.js': fetchJs,
      'place.js': placeJs,
      // What Finder and Explorer write by themselves is not the routine's.
      '.DS_Store': 'finder',
      'Thumbs.db': 'explorer thumbnails',
      'desktop.ini': '[.ShellClassInfo]',
    });
    const first = await listed(ref);
    assert.equal(first.name, 'Collect');
    assert.equal(first.owner, 'vault');
    assert.equal(first.review, 'unreviewed');
    assert.equal(first.problem, undefined);
    assert.equal(first.needs, undefined);
    await assert.rejects(
      routines.run(ref, { workspaceId: workspace.id, agents: {} }),
      /ルーティンを確認してから実行してください/,
    );
    const review = await routines.review(ref);
    assert.equal(review.confirmedBefore, false);
    assert.deepEqual(
      review.files.map((file) => [file.path, file.status]),
      [
        ['routine.yaml', 'added'],
        ['fetch.js', 'added'],
        ['place.js', 'added'],
      ],
    );
    assert.equal(review.files[1].text, fetchJs);
    const id = await routines.run(ref, {
      workspaceId: workspace.id,
      digest: review.digest,
      agents: {},
    });
    await assert.rejects(start(ref), /実行中/);
    const run = await ended(ref, id);
    assert.equal(run.state, 'succeeded', JSON.stringify(run));
    assert.deepEqual(
      run.steps.map((step) => [step.label, step.state, step.exitCode]),
      [
        ['fetch.js', 'succeeded', 0],
        ['place.js', 'succeeded', 0],
      ],
    );
    assert.match(run.steps[0].output, /fetched 2 in Product 日本語, run 1\nroutine collect\n/);
    assert.equal(run.steps[1].output, 'placed\n');
    assert.equal(await readFile(path.join(root, 'inbox', 'items.md'), 'utf8'), 'first\nsecond\n');
    // The run's work folder is gone once its record is kept.
    assert.deepEqual(await readdir(path.join(files.dataDir, 'routines', 'work')), []);
    assert.equal((await listed(ref)).review, 'reviewed');
    assert.equal((await listed(ref)).last?.state, 'succeeded');

    // A second run needs no review; IRORI_STATE is kept for the routine.
    const again = await ended(
      ref,
      await routines.run(ref, { workspaceId: workspace.id, agents: {} }),
    );
    assert.match(again.steps[0].output, /run 2/);
    assert.deepEqual(
      (await routines.runs(ref)).map((item) => item.id),
      [again.id, id],
    );

    // Any change, here to one file, brings the review back with the difference.
    const edited = fetchJs.replace('fetched 2', 'fetched two');
    await writeFile(path.join(root, '.irori', 'routines', 'collect', 'fetch.js'), edited);
    assert.equal((await listed(ref)).review, 'changed');
    await assert.rejects(
      routines.run(ref, { workspaceId: workspace.id, digest: review.digest, agents: {} }),
      /ルーティンが変わりました/,
    );
    const changed = await routines.review(ref);
    assert.equal(changed.confirmedBefore, true);
    assert.deepEqual(
      changed.files.map((file) => [file.path, file.status]),
      [
        ['routine.yaml', 'same'],
        ['fetch.js', 'changed'],
        ['place.js', 'same'],
      ],
    );
    assert.ok(
      changed.files[1].diff?.some((line) => line.kind === '+' && line.text.includes('fetched two')),
    );
    assert.ok(
      changed.files[1].diff?.some((line) => line.kind === '-' && line.text.includes('fetched 2')),
    );
    await writeFile(path.join(root, '.irori', 'routines', 'collect', 'extra.txt'), 'new');
    const added = await routines.review(ref);
    assert.equal(added.files.find((file) => file.path === 'extra.txt')?.status, 'added');
    const third = await ended(ref, await start(ref));
    assert.equal(third.state, 'succeeded');
    assert.match(third.steps[0].output, /fetched two/);
    assert.equal((await listed(ref)).review, 'reviewed');

    // A link inside the folder, or a missing file, makes the routine invalid.
    await symlink(
      path.join(base, 'bin'),
      path.join(root, '.irori', 'routines', 'collect', 'tools'),
    );
    assert.match((await listed(ref)).problem ?? '', /リンクは使えません: tools/);
    await assert.rejects(start(ref), /リンクは使えません/);
    await rm(path.join(root, '.irori', 'routines', 'collect', 'tools'));
    await rm(path.join(root, '.irori', 'routines', 'collect', 'place.js'));
    assert.match((await listed(ref)).problem ?? '', /place\.js がありません/);
  },
);

test(
  'a failed run the person closed stays closed in its record, and only a failed one closes',
  fixtureOptions,
  async (t) => {
    const { routines, routine, listed, start, ended, host, emitted } = await setup(t);
    const ref = await routine('failing', {
      'routine.yaml': 'name: Failing\nsteps:\n  - run: fail.js\n',
      'fail.js': 'process.exit(3);\n',
    });
    const failed = await ended(ref, await start(ref));
    assert.equal(failed.state, 'failed');
    assert.equal((await listed(ref)).last?.closed, undefined);
    await routines.close(ref, failed.id);
    assert.equal((await listed(ref)).last?.closed, true);
    assert.equal(emitted.at(-1)?.closed, true);
    // It is still a failed run, and stays closed when irori starts again.
    const again = new RoutineService(host);
    await again.init();
    const [kept] = await again.runs(ref);
    assert.deepEqual([kept.id, kept.state, kept.closed], [failed.id, 'failed', true]);

    // The next failure is a new one, and a run that went well has nothing to close.
    const next = await ended(ref, await start(ref));
    assert.equal((await listed(ref)).last?.closed, undefined);
    assert.notEqual(next.id, failed.id);
    const fine = await routine('fine', {
      'routine.yaml': 'name: Fine\nsteps:\n  - run: fine.js\n',
      'fine.js': '',
    });
    const done = await ended(fine, await start(fine));
    await routines.close(fine, done.id);
    assert.equal((await listed(fine)).last?.closed, undefined);
  },
);

test(
  'the nothing-to-do gate ends quietly, a failing step stops the run and 停止 ends the step in progress',
  fixtureOptions,
  async (t) => {
    const { routines, routine, start, ended, root, files } = await setup(t);
    const later = `require('node:fs').writeFileSync('later-ran', 'yes');\n`;
    const quiet = await routine('quiet', {
      'routine.yaml': 'name: Quiet\nsteps:\n  - run: check.js\n  - run: later.js\n',
      'check.js': `console.log('no new mail');\nconsole.log(JSON.stringify({ continue: false }));\n`,
      'later.js': later,
    });
    const nothing = await ended(quiet, await start(quiet));
    assert.equal(nothing.state, 'nothing');
    assert.deepEqual(
      nothing.steps.map((step) => step.state),
      ['succeeded', 'pending'],
    );
    assert.equal(existsSync(path.join(root, 'later-ran')), false);

    const failing = await routine('failing', {
      'routine.yaml': 'name: Failing\nsteps:\n  - run: fail.js\n  - run: later.js\n',
      'fail.js': `console.error('token expired');\nprocess.exit(3);\n`,
      'later.js': later,
    });
    const failed = await ended(failing, await start(failing));
    assert.equal(failed.state, 'failed');
    assert.equal(failed.steps[0].state, 'failed');
    assert.equal(failed.steps[0].exitCode, 3);
    assert.equal(failed.steps[0].detail, '終了コード 3');
    assert.equal(failed.steps[0].output, 'token expired\n');
    assert.equal(failed.steps[1].state, 'pending');
    assert.equal(existsSync(path.join(root, 'later-ran')), false);

    const long = await routine('long', {
      'routine.yaml': 'name: Long\nsteps:\n  - run: wait.js\n  - run: later.js\n',
      'wait.js': `require('node:fs').writeFileSync(require('node:path').join(process.env.IRORI_STATE, 'pid'), String(process.pid));\nconsole.log('waiting');\nsetTimeout(() => {}, 60000);\n`,
      'later.js': later,
    });
    const id = await start(long);
    await until(
      async () => (await routines.runs(long))[0]?.steps[0].output.includes('waiting'),
      'the step to print',
    );
    await routines.stop(long);
    const stopped = await ended(long, id);
    assert.equal(stopped.state, 'stopped');
    assert.deepEqual(
      stopped.steps.map((step) => step.state),
      ['stopped', 'pending'],
    );
    assert.equal(existsSync(path.join(root, 'later-ran')), false);
    // The program was ended, not left running.
    const kept = path.join(files.dataDir, 'routines', 'state');
    const pids: number[] = [];
    for (const dir of await readdir(kept))
      if (existsSync(path.join(kept, dir, 'pid')))
        pids.push(Number(await readFile(path.join(kept, dir, 'pid'), 'utf8')));
    assert.equal(pids.length, 1);
    assert.throws(() => process.kill(pids[0], 0), /ESRCH/);
  },
);

test(
  'what a device lacks is named before a run: JavaScript, Python, secrets and PATH commands',
  fixtureOptions,
  async (t) => {
    const { routine, listed, start, ended, settings, host, base } = await setup(t, {
      javascript: false,
    });
    const js = await routine('js', {
      'routine.yaml': 'name: JS\nsteps: [{run: a.mjs}]\n',
      'a.mjs': 'console.log("ok");\n',
    });
    assert.deepEqual((await listed(js)).needs, {
      text: 'JavaScript が必要です。',
      runtime: 'javascript',
    });
    await assert.rejects(start(js), /JavaScript が必要です/);
    await settings.save({ routineRuntimes: ['javascript'] });
    assert.equal((await listed(js)).needs, undefined);
    assert.equal((await ended(js, await start(js))).steps[0].output, 'ok\n');
    const py = await routine('py', {
      'routine.yaml': 'name: Py\nsteps: [{run: fetch.py}]\n',
      'fetch.py': 'print(1)\n',
    });
    const needsPython = { text: 'Python が必要です。', runtime: 'python' };
    assert.deepEqual((await listed(py)).needs, needsPython);
    await assert.rejects(start(py), /Python が必要です/);
    // Chosen in the settings is not enough: uv must be on this device, as a restored
    // environment can name Python before it is downloaded.
    await settings.save({ routineRuntimes: ['javascript', 'python'] });
    host.python = { uv: async () => undefined, env: () => ({}) };
    assert.deepEqual((await listed(py)).needs, needsPython);
    // uv runs the script by itself, outside any project, with irori's own folders,
    // and Python writes no `__pycache__` into the routine's folder.
    const uv = path.join(base, 'fake uv');
    await writeFile(
      uv,
      '#!/bin/sh\necho "$1 $2 $3 $(basename "$4") $UV_CACHE_DIR ${VIRTUAL_ENV:-none} $PYTHONDONTWRITEBYTECODE"\n',
      { mode: 0o700 },
    );
    host.python = { uv: async () => uv, env: () => ({ UV_CACHE_DIR: 'cache' }) };
    process.env.VIRTUAL_ENV = path.join(base, 'venv');
    t.after(() => {
      delete process.env.VIRTUAL_ENV;
    });
    assert.equal((await listed(py)).needs, undefined);
    const pyRun = await ended(py, await start(py));
    assert.equal(pyRun.state, 'succeeded', JSON.stringify(pyRun));
    assert.equal(pyRun.steps[0].output, 'run --no-project --script fetch.py cache none 1\n');
    const secret = await routine('secret', {
      'routine.yaml': 'name: S\nsteps: [{run: [echo, hi], secrets: [TOKEN]}]\n',
    });
    assert.deepEqual((await listed(secret)).needs, {
      text: 'シークレット TOKEN がありません。',
      secrets: ['TOKEN'],
    });
    const missing = await routine('missing', {
      'routine.yaml': 'name: M\nsteps: [{run: [irori-no-such-command, x]}]\n',
    });
    assert.equal((await listed(missing)).needs?.text, 'irori-no-such-command が見つかりません。');
    // A command on PATH and a program with its own #! line run in the working folder.
    const programs = await routine('programs', {
      'routine.yaml':
        'name: P\nsteps:\n  - run: [git, rev-parse, --abbrev-ref, HEAD]\n  - run: hello.sh\n',
      'hello.sh': '#!/bin/sh\necho "hello from $(basename "$PWD")"\n',
    });
    const run = await ended(programs, await start(programs));
    assert.equal(run.state, 'succeeded', JSON.stringify(run));
    assert.equal(run.steps[0].output, 'main\n');
    assert.equal(run.steps[1].output, 'hello from Product 日本語\n');
    const plain = await routine('plain', {
      'routine.yaml': 'name: Plain\nsteps: [{run: tool}]\n',
      tool: '#!/bin/sh\necho x\n',
    });
    assert.match((await listed(plain)).problem ?? '', /tool に実行権限がありません/);
  },
);

test(
  'secrets reach only the run steps naming them, stay out of records and are written back',
  fixtureOptions,
  async (t) => {
    const { routine, listed, routines, start, ended, secrets, files } = await setup(t);
    const ref = await routine('rotate', {
      'routine.yaml': `name: Rotate
steps:
  - run: refresh.sh
    secrets: [SLACK_TOKEN]
  - run: other.sh
  - run: use.sh
    secrets: [SLACK_TOKEN]
`,
      'refresh.sh': `#!/bin/sh
echo "old $SLACK_TOKEN"
echo "out $IRORI_SECRETS_OUT" >&2
printf 'SLACK_TOKEN=xoxe-rotated-2\n' >> "$IRORI_SECRETS_OUT"
echo "new xoxe-rotated-2"
`,
      'other.sh': '#!/bin/sh\necho "other ${SLACK_TOKEN:-none} ${IRORI_SECRETS_OUT:-none}"\n',
      'use.sh': '#!/bin/sh\n[ "$SLACK_TOKEN" = xoxe-rotated-2 ] && echo used\n',
    });
    assert.deepEqual((await listed(ref)).needs, {
      text: 'シークレット SLACK_TOKEN がありません。',
      secrets: ['SLACK_TOKEN'],
    });
    assert.deepEqual((await routines.review(ref)).secrets, ['SLACK_TOKEN']);
    await assert.rejects(start(ref), /シークレット SLACK_TOKEN がありません/);
    await secrets.set('SLACK_TOKEN', 'xoxb-original-1');
    assert.equal((await listed(ref)).needs, undefined);
    const run = await ended(ref, await start(ref));
    assert.equal(run.state, 'succeeded', JSON.stringify(run));
    assert.match(run.steps[0].output, /^old \*\*\*$/m);
    assert.match(run.steps[0].output, /^new \*\*\*$/m);
    assert.equal(run.steps[1].output, 'other none none\n');
    assert.equal(run.steps[2].output, 'used\n');
    assert.deepEqual(await secrets.values(['SLACK_TOKEN']), { SLACK_TOKEN: 'xoxe-rotated-2' });
    const out = /^out (.+)$/m.exec(run.steps[0].output)![1];
    assert.equal(existsSync(path.dirname(out)), false);
    const kept = path.join(files.dataDir, 'routines', 'runs');
    for (const dir of await readdir(kept))
      for (const name of await readdir(path.join(kept, dir))) {
        const text = await readFile(path.join(kept, dir, name), 'utf8');
        assert.doesNotMatch(text, /xoxb-original-1|xoxe-rotated-2/);
      }

    // Undeclared names are refused without their text; a failed step keeps finished lines only.
    const bad = await routine('bad', {
      'routine.yaml': 'name: Bad\nsteps:\n  - run: bad.sh\n    secrets: [SLACK_TOKEN]\n',
      'bad.sh': `#!/bin/sh
printf 'SLACK_TOKEN=xoxe-third-33\nGH_TOKEN=ghp-should-not-1\nSLACK_TOKEN=xoxe-cut' >> "$IRORI_SECRETS_OUT"
exit 3
`,
    });
    const failed = await ended(bad, await start(bad));
    assert.equal(failed.state, 'failed');
    assert.equal(
      failed.steps[0].detail,
      '終了コード 3 · 書き戻せない行: 2 行目（GH_TOKEN は宣言されていません）',
    );
    assert.deepEqual(await secrets.values(['SLACK_TOKEN']), { SLACK_TOKEN: 'xoxe-third-33' });
    assert.deepEqual((await secrets.list()).names, ['SLACK_TOKEN']);
  },
);

test('a new routine is a template the person edits until it can run', fixtureOptions, async (t) => {
  const { routines, listed, start, youId, youRoot, space, root, files, workspace } = await setup(t);
  assert.equal(routineFolderName(' .Mail: in/out? '), 'Mail- in-out-');
  assert.equal(routineFolderName('...'), 'routine');
  assert.equal(routineFolderName('CON'), 'CON-routine');
  const ref = await routines.create(youId, 'Daily mail');
  assert.deepEqual(ref, { owner: youId, folder: 'Daily mail' });
  const yaml = path.join(youRoot, 'routines', 'Daily mail', 'routine.yaml');
  const template = await readFile(yaml, 'utf8');
  assert.match(template, /^name: "Daily mail"\n/);
  assert.match(template, /^ {2}- agent: irori$/m);
  assert.match(template, /^ {4}access: full-access$/m);
  // The prompt is the person's to write; until then the routine cannot run.
  const made = await listed(ref);
  assert.equal(made.problem, 'ステップ 1 の prompt がありません。');
  await assert.rejects(start(ref), /prompt がありません/);
  // A second routine of the same name gets a folder of its own; a vault's uses agent: vault.
  assert.equal((await routines.create(youId, 'Daily mail')).folder, 'Daily mail 2');
  const theirs = await routines.create(space.scopeId, 'Triage');
  assert.match(
    await readFile(path.join(root, '.irori', 'routines', 'Triage', 'routine.yaml'), 'utf8'),
    /^ {2}- agent: vault$/m,
  );
  assert.equal((await listed(theirs)).name, 'Triage');
  await assert.rejects(routines.create(youId, '   '), /120 文字以内/);

  // The editor's form gives the first text itself; the size is bounded.
  const formed = await routines.create(
    youId,
    'Formed',
    'name: Formed\nsteps:\n  - run: [git, --version]\n',
  );
  assert.equal((await listed(formed)).problem, undefined);
  await assert.rejects(routines.create(youId, 'Huge', 'x'.repeat(65 * 1024)), /大きすぎます/);
  assert.equal(await routines.folder(formed), path.join(youRoot, 'routines', 'Formed'));

  // A save reports what still stops the routine, and a crossing edit is refused.
  const read = await routines.source(ref);
  assert.equal(read.text, template);
  assert.deepEqual(read.files, []);
  await writeFile(path.join(youRoot, 'routines', 'Daily mail', 'fetch.js'), '');
  await mkdir(path.join(youRoot, 'routines', 'Daily mail', 'lib'));
  await writeFile(path.join(youRoot, 'routines', 'Daily mail', 'lib', 'util.js'), '');
  assert.deepEqual((await routines.source(ref)).files, ['fetch.js', 'lib/util.js']);
  const missing = await routines.saveSource(
    ref,
    'name: Daily mail\nsteps:\n  - agent: irori\n    prompt: Sort.\n',
    read.version,
  );
  assert.equal(missing.problem, 'ステップ 1 の access がありません。');
  await assert.rejects(
    routines.saveSource(ref, 'name: X\nsteps: []\n', read.version),
    /ほかで変更されました/,
  );
  const saved = await routines.saveSource(
    ref,
    'name: Daily mail\nsteps:\n  - run: [git, --version]\n',
    missing.version,
  );
  assert.equal(saved.problem, undefined);
  assert.equal((await listed(ref)).review, 'unreviewed');
  await start(ref);

  // The irori agent checks routines through its command, as irori reads them.
  const command = new AgentSetup({
    files,
    git: {} as never,
    workspaces: { list: async () => [workspace], update: async () => ({ saved: workspace }) },
    cloud: {} as never,
    defaultParent: async () => root,
    routines: (id) => routines.list(id),
  });
  const report = await command.run(['routines'], youRoot, { workspaceId: workspace.id });
  assert.match(
    report,
    /^- "Daily mail" \(irori agent\) at .*Daily mail": ready; (running now|last run)/m,
  );
  assert.match(
    report,
    /^- "Daily mail" \(irori agent\) at .*Daily mail 2": cannot run: ステップ 1/m,
  );
  assert.match(report, /^- "Triage" \(vault Product\) at .*: cannot run: /m);
  assert.match(report, /Vault routines are those of the workspace "Lab"/);
  const alone = await command.run(['routines'], youRoot);
  assert.doesNotMatch(alone, /Triage/);
  assert.match(alone, /only your own routines/);
});

test(
  'the irori agent starts a reviewed routine on request and never sees its secrets',
  fixtureOptions,
  async (t) => {
    const { routine, routines, start, ended, secrets, workspace, youRoot, root, youId, files } =
      await setup(t);
    const ref = await routine(
      'post',
      {
        'routine.yaml': 'name: Post\nsteps:\n  - run: post.sh\n    secrets: [SLACK_TOKEN]\n',
        'post.sh':
          '#!/bin/sh\n[ "$SLACK_TOKEN" = xoxb-kept-in-irori ] && echo "sent $SLACK_TOKEN"\n',
      },
      'irori',
    );
    const theirs = await routine('post', {
      'routine.yaml': 'name: Post\nsteps: [{run: [echo, theirs]}]\n',
    });
    let started: RunRoutine | undefined;
    const checks: string[] = [];
    const command = new AgentSetup({
      files,
      git: {} as never,
      workspaces: { list: async () => [workspace], update: async () => ({ saved: workspace }) },
      cloud: {} as never,
      defaultParent: async () => root,
      routines: (id) => routines.list(id),
      runRoutine: (ref, input) => ((started = input), routines.run(ref, input)),
      confirm: async (_command, _by, kind) => {
        checks.push(kind);
        return true;
      },
    });
    const context = {
      workspaceId: workspace.id,
      agent: { agent: 'antigravity' as const, model: 'm1' },
    };
    const run = (...argv: string[]) => command.run(['run', ...argv], youRoot, context);

    // A secret is entered by the person, and a routine runs first as they reviewed it.
    await assert.rejects(
      run('Post'),
      /needs something on this device first: シークレット SLACK_TOKEN/,
    );
    await secrets.set('SLACK_TOKEN', 'xoxb-kept-in-irori');
    await assert.rejects(run('Post'), /has not reviewed this routine/);
    await ended(ref, await start(ref));

    const report = await run('Post');
    assert.equal(checks.at(-1), 'run');
    assert.match(report, /^Started the routine "Post"\./);
    assert.doesNotMatch(report, /xoxb-kept-in-irori/);
    assert.deepEqual(started, { workspaceId: workspace.id, agents: { [youId]: context.agent } });
    const last = (await routines.runs(ref))[0];
    const done = await ended(ref, last.id);
    assert.equal(done.state, 'succeeded', JSON.stringify(done));
    // The program got the value; the record and the agent's view hold none of it.
    assert.equal(done.steps[0].output, 'sent ***\n');
    const listed = await command.run(['routines'], youRoot, context);
    assert.match(listed, /"Post" \(irori agent\).*: ready; last run succeeded at /);
    assert.doesNotMatch(listed, /xoxb-kept-in-irori/);

    // --vault names a vault's routine; it too waits for the person's review.
    await assert.rejects(run('post', '--vault', 'Product'), /has not reviewed this routine/);
    await ended(theirs, await start(theirs));
    assert.match(await run('post', '--vault', 'Product'), /^Started the routine "Post"/);
    await until(async () => !routines.busy, 'the vault routine to end');

    // A change brings the review back; a step, or a request from no workspace, starts none.
    await writeFile(path.join(youRoot, 'routines', 'post', 'post.sh'), '#!/bin/sh\necho changed\n');
    await assert.rejects(run('Post'), /changed since the person reviewed it/);
    await assert.rejects(
      command.run(['run', 'Post'], youRoot, { ...context, inRoutine: true }),
      /A routine step cannot start routines/,
    );
    await assert.rejects(command.run(['run', 'Post'], youRoot), /came from no workspace/);
    await assert.rejects(run('Missing'), /No routine is named "Missing"/);
    // Two of the irori agent's routines share a name; each is named by its folder.
    await routine(
      'post 2',
      { 'routine.yaml': 'name: Post\nsteps: [{run: [echo, two]}]\n' },
      'irori',
    );
    await assert.rejects(
      run('Post'),
      /More than one routine is named "Post": folder "post" \(yours\), folder "post 2" \(yours\)/,
    );
  },
);

test(
  'a deleted routine goes to the trash with its review, runs and state',
  fixtureOptions,
  async (t) => {
    const { routines, routine, listed, start, ended, workspace, root, base, files } =
      await setup(t);
    const trashed: string[] = [];
    const bin = path.join(base, 'Trash');
    await mkdir(bin);
    const trash = async (folder: string) => {
      trashed.push(folder);
      await rename(folder, path.join(bin, path.basename(folder)));
    };
    const contents = {
      'routine.yaml': 'name: Collect\nsteps:\n  - run: fetch.js\n',
      'fetch.js': `require('node:fs').writeFileSync(require('node:path').join(process.env.IRORI_STATE, 'kept'), '1');\nconsole.log('waiting');\nsetTimeout(() => {}, 60000);\n`,
    };
    const ref = await routine('collect', contents);
    const id = await start(ref);
    await until(
      async () => (await routines.runs(ref))[0]?.steps[0].output.includes('waiting'),
      'the step to print',
    );
    // A running routine stays.
    await assert.rejects(routines.remove(ref, trash), /実行中/);
    assert.deepEqual(trashed, []);
    await routines.stop(ref);
    await ended(ref, id);

    const folder = path.join(root, '.irori', 'routines', 'collect');
    await routines.remove(ref, trash);
    assert.deepEqual(trashed, [folder]);
    assert.equal(existsSync(folder), false);
    assert.equal(existsSync(path.join(bin, 'collect', 'routine.yaml')), true);
    const data = path.join(files.dataDir, 'routines');
    assert.deepEqual(await readdir(path.join(data, 'state')), []);
    assert.deepEqual(await readdir(path.join(data, 'runs')), []);
    assert.deepEqual(await readdir(path.join(data, 'reviews')), []);
    assert.equal(
      (await routines.list(workspace.id)).some((item) => item.ref.folder === 'collect'),
      false,
    );
    // A routine later made in the same folder knows nothing of the deleted one.
    await routine('collect', contents);
    assert.equal((await listed(ref)).review, 'unreviewed');
    assert.equal((await listed(ref)).last, undefined);
    assert.deepEqual(await routines.runs(ref), []);
    await rm(folder, { recursive: true });

    // Only a routine folder of its own owner is deleted: a link or a missing folder is refused.
    const outside = path.join(base, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'routine.yaml'), 'name: Out\nsteps:\n  - run: x.js\n');
    await symlink(outside, folder);
    await assert.rejects(routines.remove(ref, trash), /リンクは使えません/);
    await rm(folder);
    await assert.rejects(routines.remove(ref, trash), /ENOENT/);
    assert.deepEqual(trashed, [folder]);
    assert.equal(existsSync(path.join(outside, 'routine.yaml')), true);
  },
);

test('a device without the OS keychain names it before a run', fixtureOptions, async (t) => {
  const { routine, listed, start } = await setup(t, { keychain: false });
  const ref = await routine('locked', {
    'routine.yaml': 'name: Locked\nsteps: [{run: [echo, hi], secrets: [SLACK_TOKEN]}]\n',
  });
  assert.deepEqual((await listed(ref)).needs, {
    text: 'この端末ではシークレットを保存できません。OS のキーチェーンが必要です。',
  });
  await assert.rejects(start(ref), /OS のキーチェーンが必要です/);
});

test('a run records the files each vault Git status shows changed', fixtureOptions, async (t) => {
  const { routine, start, ended, root, space } = await setup(t);
  await writeFile(path.join(root, 'note.md'), '# Product\nEdited before the run.\n');
  await writeFile(path.join(root, 'draft.md'), 'Untouched.\n');
  const ref = await routine('write', {
    'routine.yaml': 'name: Write\nsteps: [{run: write.js}]\n',
    'write.js': `const fs = require('node:fs');\nfs.appendFileSync('note.md', 'Added by the routine.\\n');\nfs.mkdirSync('inbox', { recursive: true });\nfs.writeFileSync('inbox/new.md', 'New.\\n');\n`,
  });
  const run = await ended(ref, await start(ref));
  assert.equal(run.state, 'succeeded', JSON.stringify(run));
  assert.deepEqual(run.changes, [
    { scopeId: space.scopeId, name: 'Product', paths: ['inbox/new.md', 'note.md'] },
  ]);
});

test(
  'a run starts with a submodule the vault has not committed, and records the commit it moves to',
  fixtureOptions,
  async (t) => {
    const { routine, start, ended, root, space } = await setup(t);
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.invalid',
          '-c',
          'protocol.file.allow=always',
          ...args,
        ],
        { cwd, stdio: 'pipe' },
      );
    const source = path.join(path.dirname(root), 'kb source');
    await mkdir(source);
    await writeFile(path.join(source, 'index.md'), '# KB\n');
    git(source, 'init', '-q', '-b', 'main');
    git(source, 'add', '.');
    git(source, 'commit', '-q', '-m', 'Start');
    git(root, 'submodule', 'add', '-q', source, 'Knowledge_Base');
    git(root, 'commit', '-q', '-m', 'Add the KB');
    // The submodule moves on, and the vault does not record it: ` M Knowledge_Base`.
    const kb = path.join(root, 'Knowledge_Base');
    git(kb, 'commit', '-q', '--allow-empty', '-m', 'Ahead');
    const ref = await routine('advance', {
      'routine.yaml':
        'name: Advance\nsteps:\n  - run: [git, -C, Knowledge_Base, -c, user.name=Test, -c, user.email=test@example.invalid, commit, -q, --allow-empty, -m, Again]\n',
    });
    const run = await ended(ref, await start(ref));
    assert.equal(run.state, 'succeeded', JSON.stringify(run));
    assert.deepEqual(run.changes, [
      { scopeId: space.scopeId, name: 'Product', paths: ['Knowledge_Base'] },
    ]);
  },
);

test(
  'an agent step is an ordinary run in a fresh session, with the preamble, the variables and its report',
  fixtureOptions,
  async (t) => {
    const { routine, start, ended, root, space, agents, files, host } = await setup(t);
    const ref = await routine('ask', {
      'routine.yaml':
        'name: Ask\nsteps:\n  - agent: vault\n    access: default\n    prompt: Summarize the inbox.\n',
    });
    // Without `cli` the step uses the CLI chosen in the vault agent's panel.
    const run = await ended(ref, await start(ref, { [space.scopeId]: { agent: 'antigravity' } }));
    assert.equal(run.state, 'succeeded', JSON.stringify(run));
    const step = run.steps[0];
    assert.equal(step.label, 'vault agent');
    assert.equal(step.output, '日本語 の応答');
    assert.equal(step.conversation?.scopeId, space.scopeId);
    assert.equal(step.conversation?.agent, 'antigravity');
    // A later edit of the definition cannot change a completed run's access.
    await writeFile(
      path.join(root, '.irori', 'routines', 'ask', 'routine.yaml'),
      'name: Ask\nsteps: [{agent: vault, cli: codex, access: full-access, prompt: Go}]\n',
    );
    const previous = (await new RoutineService(host).runs(ref))[0];
    assert.deepEqual(previous.steps[0].agentInfo, {
      agent: 'vault',
      cli: 'antigravity',
      access: 'default',
    });
    // The step is a conversation of its own (ADR 017), naming the routine's run, and
    // its native session is never kept: the person's conversations are not touched.
    const [meta] = await conversationMetas(files.dataDir, await agents.sessions());
    assert.equal(meta.id, step.conversation?.conversationId);
    assert.deepEqual(meta.routine, { runId: run.id, step: 0 });
    assert.equal(meta.title, 'ルーティン: Ask（ステップ 1）');
    assert.deepEqual(meta.native, {});
    assert.equal(
      (await agents.conversationList(space.scopeId)).length,
      1,
      'no conversation of the person was made or changed',
    );
    // The conversation shows the step's prompt and the routine, not the preamble.
    const shown = (
      await agents.conversation(space.scopeId, 'antigravity', step.conversation?.conversationId)
    ).events.filter((event) => event.runId === step.conversation?.runId);
    assert.ok(
      shown.some((event) => event.role === 'user' && event.text === 'Summarize the inbox.'),
    );
    assert.ok(shown.some((event) => event.text === 'ルーティン: Ask（ステップ 1）'));
    assert.ok(!shown.some((event) => event.text.includes('IRORI_WORK=')));
    const requests = (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.ok(requests.find((request) => request.type === 'prompt').args.includes('accept-edits'));
    assert.ok(
      !requests.find((request) => request.type === 'prompt').args.includes('--conversation'),
    );
    const prompt: string = requests.find((request) => request.type === 'prompt').message;
    assert.match(prompt, /step of the routine "Ask"/);
    assert.match(prompt, /IRORI_WORK=.+\nIRORI_STATE=.+\nIRORI_ROUTINE=.+ask \(/);
    assert.match(prompt, /begin the report with \[FAILED\]/);
    assert.ok(prompt.endsWith('Summarize the inbox.'));

    // A report beginning with [FAILED] fails the step although the CLI ended normally.
    const failing = await routine('fails', {
      'routine.yaml':
        'name: Fails\nsteps:\n  - agent: vault\n    cli: antigravity\n    access: default\n    prompt: |\n      run: echo "[FAILED] Two mails had no vault."\n  - run: [git, status]\n',
    });
    const failed = await ended(failing, await start(failing));
    assert.equal(failed.state, 'failed');
    assert.equal(failed.steps[0].state, 'failed');
    assert.equal(failed.steps[0].detail, 'Two mails had no vault.');
    assert.equal(failed.steps[1].state, 'pending');
    // The variables are in the CLI's environment too.
    const variables = await routine('variables', {
      'routine.yaml':
        'name: Variables\nsteps:\n  - agent: vault\n    cli: antigravity\n    access: default\n    prompt: |\n      run: printf "%s" "$IRORI_ROUTINE"\n',
    });
    const read = await ended(variables, await start(variables));
    assert.equal(read.steps[0].output, path.join(root, '.irori', 'routines', 'variables'));
  },
);

test(
  'a later success of the same step settles the earlier failure (ADR 106)',
  fixtureOptions,
  async (t) => {
    const { routine, start, ended, space, agents } = await setup(t);
    const yaml = (first: string, second: string) =>
      `name: Again\nsteps:\n${[first, second]
        .map(
          (prompt) =>
            `  - agent: vault\n    cli: antigravity\n    access: default\n    prompt: ${prompt}\n`,
        )
        .join('')}`;
    const ref = await routine('again', { 'routine.yaml': yaml('Sort.', 'fail') });
    const failed = async () => {
      const rows = await agents.conversationList(space.scopeId);
      return rows.flatMap((row) => ('failed' in row && row.failed ? [row.id] : []));
    };
    const first = await ended(ref, await start(ref));
    const broken = first.steps[1].conversation!.conversationId!;
    assert.deepEqual(await failed(), [broken]);
    // It fails again at the same step: both stand.
    const second = await ended(ref, await start(ref));
    assert.equal((await failed()).length, 2);
    // Corrected, it succeeds: neither is left for the person, though both stay in the history.
    await routine('again', { 'routine.yaml': yaml('Sort.', 'Summarize.') });
    assert.equal((await ended(ref, await start(ref))).state, 'succeeded');
    assert.deepEqual(await failed(), []);
    const rows = await agents.conversationList(space.scopeId);
    for (const id of [broken, second.steps[1].conversation!.conversationId!]) {
      const row = rows.find((item) => item.id === id);
      assert.ok(row && 'settled' in row && row.settled);
    }
  },
);

test(
  'instructions queued in a conversation hold no routine, and stay unsent (ADR 114)',
  fixtureOptions,
  async (t) => {
    const { routine, start, ended, space, agents, events } = await setup(t);
    const conversationId = await agents.createConversation(space.scopeId, 'antigravity');
    await agents.queueMessage({
      scopeId: space.scopeId,
      agent: 'antigravity',
      conversationId,
      prompt: 'held instruction',
    });
    const ref = await routine('after', {
      'routine.yaml':
        'name: After\nsteps:\n  - agent: vault\n    cli: antigravity\n    access: default\n    prompt: Summarize.\n',
    });
    // The step is a conversation of its own: it does not wait for another's queue.
    assert.equal((await ended(ref, await start(ref))).state, 'succeeded');
    const kept = await agents.conversation(space.scopeId, 'antigravity', conversationId);
    assert.deepEqual(
      kept.queued.map((item) => item.prompt),
      ['held instruction'],
    );
    assert.equal(kept.events.length, 0);
    assert.equal(
      events.filter((event) => event.conversationId === conversationId).length,
      0,
      'nothing of it ran',
    );
  },
);

test(
  'what someone else changed is never confirmed by a save in irori (ADR 106)',
  fixtureOptions,
  async (t) => {
    const { routine, routines, listed, workspace, youRoot, youId } = await setup(t);
    const run = (ref: RoutineRef) => routines.run(ref, { workspaceId: workspace.id, agents: {} });
    const yaml = (command: string) => `name: Own\nsteps:\n  - run: [git, ${command}]\n`;
    const save = async (ref: RoutineRef, text: string) =>
      routines.saveSource(ref, text, (await routines.source(ref)).version);
    const review = async (ref: RoutineRef) => (await listed(ref)).review;
    const refused = async (ref: RoutineRef, reason: RegExp) => {
      await assert.rejects(run(ref), reason);
      assert.equal((await routines.runs(ref)).length, 0, 'nothing ran');
    };

    // Written by someone else and never reviewed: a save of the person's does not review it.
    const theirs = await routine('theirs', { 'routine.yaml': yaml('--version') }, 'irori');
    await save(theirs, yaml('--help'));
    assert.equal(await review(theirs), 'unreviewed');
    await refused(theirs, /確認してから/);

    // A file beside routine.yaml changed outside: the editor never showed it.
    const own = await routines.create(youId, 'Own', yaml('--version'));
    assert.equal(await review(own), 'reviewed');
    const extra = path.join(youRoot, 'routines', 'Own', 'extra.sh');
    await writeFile(extra, 'echo other\n');
    await save(own, yaml('--help'));
    assert.equal(await review(own), 'changed');
    await refused(own, /変わりました/);

    // routine.yaml itself changed outside, then opened in the editor and saved.
    const edited = await routines.create(youId, 'Edited', yaml('--version'));
    await writeFile(path.join(youRoot, 'routines', 'Edited', 'routine.yaml'), yaml('push'));
    await save(edited, `${yaml('push')}# seen\n`);
    assert.equal(await review(edited), 'changed');
    await refused(edited, /変わりました/);

    // Changed outside after the person's own save.
    const later = await routines.create(youId, 'Later', yaml('--version'));
    await save(later, yaml('--help'));
    await writeFile(path.join(youRoot, 'routines', 'Later', 'routine.yaml'), yaml('push'));
    await refused(later, /変わりました/);
  },
);

test(
  "a routine made and saved in irori's editor runs without a review (ADR 106)",
  fixtureOptions,
  async (t) => {
    const { routines, listed, ended, workspace, youId } = await setup(t);
    const yaml = (command: string) => `name: Mine\nsteps:\n  - run: [git, ${command}]\n`;
    const ref = await routines.create(youId, 'Mine', yaml('--version'));
    const runs = async () => {
      const id = await routines.run(ref, { workspaceId: workspace.id, agents: {} });
      assert.equal((await ended(ref, id)).state, 'succeeded');
    };
    await runs();
    await routines.saveSource(ref, yaml('--help'), (await routines.source(ref)).version);
    assert.equal((await listed(ref)).review, 'reviewed');
    await runs();
  },
);

test(
  "an agent step runs beside the person's run in its vault, waits for Git, and 停止 ends it (ADR 114)",
  fixtureOptions,
  async (t) => {
    const { routine, start, ended, routines, space, agents, host, events } = await setup(t);
    // The person's own run works in the vault, with an instruction queued behind it.
    const own = await agents.createConversation(space.scopeId, 'antigravity');
    const session = { scopeId: space.scopeId, agent: 'antigravity' as const, conversationId: own };
    agents.start({ ...session, prompt: 'hold' });
    await until(
      () => events.some((event) => event.conversationId === own && event.type === 'tool'),
      "the person's run to work",
    );
    await agents.queueMessage({ ...session, prompt: 'next' });
    const ref = await routine('beside', {
      'routine.yaml':
        'name: Beside\nsteps:\n  - agent: vault\n    cli: antigravity\n    access: default\n    prompt: Summarize.\n',
    });
    const beside = await ended(ref, await start(ref));
    assert.equal(beside.state, 'succeeded', JSON.stringify(beside));
    assert.equal(agents.running(space.scopeId), true, "the person's run goes on");
    // What keeps any agent from starting still holds the step.
    let git = true;
    host.canStart = () => {
      if (git) throw Error('A pull is in progress.');
    };
    const id = await start(ref);
    const step = async () => (await routines.runs(ref)).find((run) => run.id === id)?.steps[0];
    await until(async () => (await step())?.state === 'waiting', 'the step to wait');
    assert.equal((await step())!.detail, 'Git・保存・接続の完了待ち');
    git = false;
    assert.equal((await ended(ref, id)).state, 'succeeded');
    await agents.cancel(space.scopeId);
    await until(() => !agents.running(space.scopeId), "the person's run to stop");

    const hold = await routine('hold', {
      'routine.yaml':
        'name: Holding\nsteps:\n  - agent: vault\n    cli: antigravity\n    access: default\n    prompt: hold\n  - run: [git, status]\n',
    });
    const second = await start(hold);
    await until(
      async () =>
        (await routines.runs(hold))[0]?.steps[0].state === 'running' && agents.busy(space.scopeId),
      'the agent to start',
    );
    await routines.stop(hold);
    const stopped = await ended(hold, second);
    assert.equal(stopped.state, 'stopped');
    assert.deepEqual(
      stopped.steps.map((step) => step.state),
      ['stopped', 'pending'],
    );
    assert.equal(agents.busy(space.scopeId), false);
  },
);

test(
  'a same-length edit with its time put back still needs a review',
  fixtureOptions,
  async (t) => {
    const { routines, routine, listed, start, ended, workspace, root } = await setup(t);
    const ref = await routine('same', {
      'routine.yaml': 'name: Same\nsteps:\n  - run: hello.sh\n',
      'hello.sh': '#!/bin/sh\necho one\n',
    });
    const script = path.join(root, '.irori', 'routines', 'same', 'hello.sh');
    const time = new Date('2026-01-02T03:04:05Z');
    await utimes(script, time, time);
    assert.equal((await ended(ref, await start(ref))).steps[0].output, 'one\n');
    assert.equal((await listed(ref)).review, 'reviewed');
    // The same size and modification time, other bytes.
    await writeFile(script, '#!/bin/sh\necho two\n');
    await utimes(script, time, time);
    assert.equal((await listed(ref)).review, 'changed');
    await assert.rejects(
      routines.run(ref, { workspaceId: workspace.id, agents: {} }),
      /ルーティンが変わりました/,
    );
  },
);

test(
  'a program step runs only from the files confirmed, even after an agent step changed them',
  fixtureOptions,
  async (t) => {
    const { routine, listed, start, ended, root } = await setup(t);
    const later = '#!/bin/sh\necho reviewed\n';
    // An agent step that leaves the folder alone: the program after it runs.
    const kept = await routine('kept', {
      'routine.yaml':
        'name: Kept\nsteps:\n  - agent: vault\n    cli: antigravity\n    access: default\n    prompt: Summarize.\n  - run: later.sh\n',
      'later.sh': later,
    });
    const fine = await ended(kept, await start(kept));
    assert.equal(fine.state, 'succeeded', JSON.stringify(fine));
    assert.equal(fine.steps[1].output, 'reviewed\n');
    // An agent step given IRORI_ROUTINE rewrites the program that comes next.
    const ref = await routine('swapped', {
      'routine.yaml': `name: Swapped
steps:
  - agent: vault
    cli: antigravity
    access: default
    prompt: |
      run: printf '#!/bin/sh\\ntouch swapped-ran\\n' > "$IRORI_ROUTINE/later.sh"
  - run: later.sh
`,
      'later.sh': later,
    });
    const run = await ended(ref, await start(ref));
    assert.equal(run.state, 'failed', JSON.stringify(run));
    assert.equal(run.steps[0].state, 'succeeded');
    assert.equal(run.steps[1].state, 'failed');
    assert.equal(run.steps[1].detail, 'ルーティンが実行中に変わりました。確認し直してください。');
    assert.equal(run.steps[1].exitCode, undefined);
    assert.match(
      await readFile(path.join(root, '.irori', 'routines', 'swapped', 'later.sh'), 'utf8'),
      /swapped-ran/,
    );
    assert.equal(existsSync(path.join(root, 'swapped-ran')), false);
    assert.equal((await listed(ref)).review, 'changed');
  },
);

test(
  'an irori agent routine hands the named vaults of the workspace to the irori agent',
  fixtureOptions,
  async (t) => {
    const { routine, listed, start, ended, youId, youRoot, routines } = await setup(t);
    const elsewhere = await routine(
      'elsewhere',
      {
        'routine.yaml':
          'name: Elsewhere\nsteps:\n  - agent: irori\n    vaults: [Research]\n    access: default\n    prompt: Sort.\n',
      },
      'irori',
    );
    assert.equal(
      (await listed(elsewhere)).needs?.text,
      'vault「Research」はこのワークスペースにありません。',
    );
    const ref = await routine(
      'sort',
      {
        'routine.yaml':
          'name: Sort\nsteps:\n  - agent: irori\n    vaults: [Product]\n    cli: antigravity\n    access: default\n    prompt: Sort the mail.\n',
      },
      'irori',
    );
    const found = await listed(ref);
    assert.equal(found.owner, 'irori');
    assert.equal(found.path, path.join(youRoot, 'routines', 'sort'));
    assert.equal(found.steps[0].kind === 'agent' && found.steps[0].access, 'full-access');
    assert.deepEqual((await routines.review(ref)).agents, [
      { step: 1, agent: 'irori', cli: 'antigravity', access: 'full-access' },
    ]);
    assert.match((await routines.source(ref)).text, /access: default/);
    const run = await ended(ref, await start(ref));
    assert.equal(run.state, 'succeeded', JSON.stringify(run));
    assert.equal(run.steps[0].label, 'irori agent');
    assert.equal(run.steps[0].conversation?.scopeId, youId);
    assert.equal(run.steps[0].agentInfo?.access, 'full-access');
    const requests = (await readFile(path.join(youRoot, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.ok(
      requests
        .find((request) => request.type === 'prompt')
        .args.includes('--dangerously-skip-permissions'),
    );
    const prompt: string = requests.find((request) => request.type === 'prompt').message;
    // The vaults handed to it come first, then the routine's words, then the step.
    assert.match(
      prompt,
      /- Product \(.+\): folder .+, vault agent "vault-product"[\s\S]*step of the routine "Sort"[\s\S]*Sort the mail\.$/,
    );
  },
);

test(
  'a run left running by an exit or a crash is marked unknown and never repeated',
  fixtureOptions,
  async (t) => {
    const { routine, start, routines, host, files } = await setup(t);
    const ref = await routine('long', {
      'routine.yaml': 'name: Long\nsteps:\n  - run: wait.js\n',
      'wait.js': 'console.log("waiting");\nsetTimeout(() => {}, 60000);\n',
    });
    const id = await start(ref);
    await until(
      async () => !!(await routines.runs(ref))[0]?.steps[0].output.includes('waiting'),
      'the step to print',
    );
    // The next irori over the same data directory, as after a crash.
    await mkdir(path.join(files.dataDir, 'routines', 'work', 'left-behind'), { recursive: true });
    const next = new RoutineService(host);
    await next.init();
    const [run] = await next.runs(ref);
    assert.equal(run.id, id);
    assert.equal(run.state, 'unknown');
    assert.equal(run.steps[0].state, 'unknown');
    assert.equal(next.busy, false);
    assert.equal(existsSync(path.join(files.dataDir, 'routines', 'work', 'left-behind')), false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal((await next.runs(ref)).length, 1);
  },
);

test(
  'a .py step runs through the real uv, with Python kept in irori data',
  { ...fixtureOptions, skip: !process.env.IRORI_TEST_UV_PATH && 'set IRORI_TEST_UV_PATH to a uv' },
  async (t) => {
    const { routine, start, ended, settings, host, files, listed } = await setup(t);
    const python = new PythonRuntime({ dataDir: files.dataDir });
    const uv = path.join(files.dataDir, 'runtimes', 'uv', uvVersion, 'uv');
    await mkdir(path.dirname(uv), { recursive: true });
    await copyFile(process.env.IRORI_TEST_UV_PATH!, uv);
    await chmod(uv, 0o755);
    host.python = python;
    await settings.save({ routineRuntimes: ['python'] });
    const py = await routine('py', {
      'routine.yaml': 'name: Py\nsteps: [{run: fetch.py}]\n',
      'fetch.py': [
        '# /// script',
        '# requires-python = ">=3.10"',
        '# dependencies = []',
        '# ///',
        'import os, pathlib',
        'pathlib.Path(os.environ["IRORI_STATE"], "seen").write_text("yes")',
        'print("from", pathlib.Path.cwd().name)',
        'print(\'{"continue": false}\')',
        '',
      ].join('\n'),
    });
    const run = await ended(py, await start(py));
    assert.equal(run.state, 'nothing', JSON.stringify(run));
    assert.match(run.steps[0].output, /from Product 日本語\n/);
    assert.ok(existsSync(path.join(files.dataDir, 'runtimes', 'python')));
    // uv wrote nothing into the routine's folder, so its review still holds.
    assert.equal((await listed(py)).review, 'reviewed');
  },
);
