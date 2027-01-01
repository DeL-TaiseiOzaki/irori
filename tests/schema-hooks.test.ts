import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  SchemaHookRunner,
  folderHooks,
  matcherTakes,
  schemaHooks,
  type HookEvent,
  type HookOutcome,
  type SchemaHook,
} from '../src/agents/schema-hooks';
import { readHooks } from '../src/domain/schema-settings';
import { cliToolInput, hookTool } from '../src/agents/tool-names';
import { RunHooks } from '../src/agents/run-hooks';
import { forwardDeadline, forwardTimeout, forwardedHookBridge } from '../src/agents/hook-bridge';
import { hookUnreachable } from '../prompts';

const posix = { skip: process.platform === 'win32' && 'POSIX shell hooks', timeout: 30000 };

test('a matcher is read as Claude Code reads it', () => {
  assert.equal(matcherTakes(undefined, 'Bash'), true);
  assert.equal(matcherTakes('', 'Bash'), true);
  assert.equal(matcherTakes('*', 'Bash'), true);
  assert.equal(matcherTakes('Bash', 'Bash'), true);
  assert.equal(matcherTakes('Bash', 'BashOutput'), false, 'a plain name matches exactly');
  assert.equal(matcherTakes('Edit|Write', 'Write'), true);
  assert.equal(matcherTakes('Edit, Write', 'Edit'), true);
  assert.equal(matcherTakes('Notebook.*', 'NotebookEdit'), true, 'otherwise a regular expression');
  assert.equal(matcherTakes('mcp__.*__write', 'mcp__files__write'), true);
  assert.equal(matcherTakes('Bash', 'Shell', ['bash', 'Bash']), true, "the CLI's own name too");
  assert.equal(matcherTakes('(', 'Bash'), false, 'a broken expression takes nothing');
});

test('every field Claude Code reads of a hook reaches the runner, and hooks in another shape are refused', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori folder hooks '));
  t.after(() => rm(base, { recursive: true, force: true }));
  assert.deepEqual(await folderHooks(base), [], 'a folder without settings has no hooks');
  await mkdir(path.join(base, '.claude'));
  const guard = {
    type: 'command',
    command: 'guard',
    args: ['--strict'],
    if: 'Bash(rm *)',
    onFailure: 'block',
    timeout: 5,
  };
  const log = { type: 'command', command: 'log', shell: 'powershell', async: true };
  const wake = { type: 'command', command: 'wake', asyncRewake: true };
  const post = {
    type: 'http',
    url: 'http://127.0.0.1:1/hook',
    headers: { Authorization: 'Bearer $TOKEN' },
    allowedEnvVars: ['TOKEN'],
  };
  await writeFile(
    path.join(base, '.claude', 'settings.json'),
    JSON.stringify({
      env: { A: '1' },
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [guard] }],
        PostToolUse: [{ hooks: [log, wake, post] }],
      },
    }),
  );
  assert.deepEqual(await folderHooks(base), [
    { event: 'PreToolUse', matcher: 'Bash', ...guard, from: 'folder' },
    { event: 'PostToolUse', ...log, from: 'folder' },
    { event: 'PostToolUse', ...wake, from: 'folder' },
    { event: 'PostToolUse', command: '', ...post, from: 'folder' },
  ]);
  assert.throws(() => schemaHooks({ PreToolUse: 'guard' }, 'shared'), /Claude Code の形/);
  // What the settings' reader refuses is refused for a run too.
  for (const text of ['{"hooks": []}', '{"hooks": "guard"}', '{"hooks": null}', '[]']) {
    await writeFile(path.join(base, '.claude', 'settings.json'), text);
    assert.throws(() => readHooks(text), Error, `the reader: ${text}`);
    await assert.rejects(folderHooks(base), Error, `a run: ${text}`);
  }
});

async function runner(
  t: import('node:test').TestContext,
  hooks: Omit<SchemaHook, 'from' | 'type'>[],
) {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori hook runner ')));
  t.after(() => rm(base, { recursive: true, force: true }));
  return {
    base,
    runner: new SchemaHookRunner(
      hooks.map((hook) => ({ type: 'command', from: 'folder' as const, ...hook })),
      {
        cwd: base,
        env: { ...process.env, IRORI_TEST: 'yes' },
        agent: 'codex',
        fields: () => ({ session_id: 'session-1', cwd: base, permission_mode: 'default' }),
      },
    ),
  };
}

test(
  'a hook hears the event on standard input, in the folder, with CLAUDE_PROJECT_DIR',
  posix,
  async (t) => {
    const { base, runner: hooks } = await runner(t, [
      {
        event: 'PreToolUse',
        command:
          'cat > heard.json; printf "%s|%s|%s" "$CLAUDE_PROJECT_DIR" "$IRORI_HOOK_CLI" "$IRORI_TEST" > env.txt',
      },
    ]);
    const outcome = await hooks.run(
      'PreToolUse',
      { tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'call-1' },
      { value: 'Bash' },
    );
    assert.deepEqual(outcome, { context: [], notices: [] });
    assert.deepEqual(JSON.parse(await readFile(path.join(base, 'heard.json'), 'utf8')), {
      session_id: 'session-1',
      cwd: base,
      permission_mode: 'default',
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'ls' },
      tool_use_id: 'call-1',
    });
    assert.equal(await readFile(path.join(base, 'env.txt'), 'utf8'), `${base}|codex|yes`);
  },
);

test('exit codes and JSON output decide as in Claude Code', posix, async (t) => {
  const says = (answer: Record<string, unknown>) => `printf '%s' '${JSON.stringify(answer)}'`;
  const specific = (hookEventName: HookEvent, answer: Record<string, unknown>) =>
    says({ hookSpecificOutput: { hookEventName, ...answer } });
  const cases: [event: HookEvent, match: string, command: string, decided: Partial<HookOutcome>][] =
    [
      ['PreToolUse', 'Bash', 'echo "no shell here" >&2; exit 2', { blocked: 'no shell here' }],
      [
        'PreToolUse',
        'Write',
        specific('PreToolUse', {
          permissionDecision: 'ask',
          permissionDecisionReason: 'check it',
        }),
        { ask: 'check it' },
      ],
      [
        'PreToolUse',
        'Read',
        specific('PreToolUse', {
          permissionDecision: 'allow',
          updatedInput: { file_path: 'other.md' },
          additionalContext: 'read carefully',
        }),
        { input: { file_path: 'other.md' }, context: ['read carefully'] },
      ],
      [
        'PreToolUse',
        'Grep',
        says({ decision: 'block', reason: 'old style' }),
        { blocked: 'old style' },
      ],
      [
        'PostToolUse',
        'Edit',
        says({ decision: 'block', reason: 'run the formatter' }),
        { context: ['run the formatter'] },
      ],
      ['PostToolUse', 'Write', 'echo "lint failed" >&2; exit 2', { context: ['lint failed'] }],
      [
        'PermissionRequest',
        'Bash',
        specific('PermissionRequest', { decision: { behavior: 'deny', message: 'not here' } }),
        { decision: { behavior: 'deny', message: 'not here' } },
      ],
      [
        'PermissionRequest',
        'Read',
        specific('PermissionRequest', { decision: { behavior: 'allow' } }),
        { decision: { behavior: 'allow' } },
      ],
      ['UserPromptSubmit', '', 'echo "today is a holiday"', { context: ['today is a holiday'] }],
      [
        'Stop',
        '',
        says({ decision: 'block', reason: 'tests are red' }),
        { blocked: 'tests are red' },
      ],
      [
        'Stop',
        '',
        specific('Stop', { additionalContext: 'also update the index' }),
        { context: ['also update the index'] },
      ],
      [
        'SessionStart',
        'startup',
        specific('SessionStart', { additionalContext: 'branch main' }),
        { context: ['branch main'] },
      ],
      [
        'SessionStart',
        'resume',
        'exit 3',
        { notices: ['SessionStart (resume): 終了コード 3 で失敗しました'] },
      ],
      [
        'Notification',
        'permission_prompt',
        says({ systemMessage: 'seen', continue: false, stopReason: 'enough' }),
        { notices: ['seen'], halt: 'enough' },
      ],
    ];
  for (const [event, match, command, decided] of cases) {
    const { runner: hooks } = await runner(t, [{ event, matcher: match, command }]);
    assert.deepEqual(
      await hooks.run(event, {}, match ? { value: match } : undefined),
      { context: [], notices: [], ...decided },
      `${event} ${match}: ${command}`,
    );
  }
  // No hook whose matcher takes the call: nothing happens.
  const { runner: other } = await runner(t, [
    { event: 'PreToolUse', matcher: 'Bash', command: 'exit 2' },
  ]);
  assert.deepEqual(await other.run('PreToolUse', {}, { value: 'Glob' }), {
    context: [],
    notices: [],
  });
});

test(
  'what irori says of a hook is in Japanese where the person reads it, and in English where an agent does',
  posix,
  async (t) => {
    const block = `printf '%s' '{"decision":"block"}'`;
    const cases: [hook: Omit<SchemaHook, 'from'>, decided: Partial<HookOutcome>][] = [
      // To the person.
      [
        { event: 'UserPromptSubmit', type: 'command', command: 'exit 2' },
        { blocked: 'UserPromptSubmit フックが終了コード 2 で終わりました' },
      ],
      [
        { event: 'UserPromptSubmit', type: 'command', command: block },
        { blocked: 'UserPromptSubmit フックが止めました。' },
      ],
      [
        {
          event: 'UserPromptSubmit',
          type: 'command',
          command: 'echo no >&2; exit 1',
          onFailure: 'block',
        },
        { blocked: '終了コード 1 で失敗しました: no' },
      ],
      [
        { event: 'Stop', type: 'command', command: `echo '{'` },
        { notices: ['Stop: 返した JSON を読み取れません'] },
      ],
      [
        { event: 'Stop', type: 'command', command: `echo '{"continue":false}'` },
        { halt: 'Stop フックが実行を止めました。' },
      ],
      [
        { event: 'Stop', type: 'prompt', command: '' },
        {
          notices: [
            'Stop: irori が実行するのは command と http のフックだけです。この prompt フックは実行していません',
          ],
        },
      ],
      [
        { event: 'Stop', type: 'http', command: '', url: 'file:///hook' },
        { notices: ['Stop: http フックには http(s) の url が必要です'] },
      ],
      [
        {
          event: 'PreToolUse',
          type: 'command',
          command: `printf '%s' '{"hookSpecificOutput":{"permissionDecision":"ask"}}'`,
        },
        { ask: 'PreToolUse フックが判断を求めています。' },
      ],
      // To the agent.
      [
        { event: 'PreToolUse', type: 'command', command: 'exit 2' },
        { blocked: 'PreToolUse hook exited with 2' },
      ],
      [
        { event: 'PreToolUse', type: 'command', command: 'exit 1', onFailure: 'block' },
        { blocked: 'failed with non-blocking status code 1' },
      ],
      [
        { event: 'Stop', type: 'command', command: block },
        { blocked: 'A Stop hook blocked this.' },
      ],
    ];
    for (const [hook, decided] of cases) {
      const { runner: hooks } = await runner(t, [hook]);
      assert.deepEqual(
        await hooks.run(hook.event as HookEvent, {}, { value: 'Bash' }),
        { context: [], notices: [], ...decided },
        JSON.stringify(hook),
      );
    }
  },
);

test(
  'of several hooks on one call, one that denies wins over those that allow or ask, in any order',
  posix,
  async (t) => {
    const says = (hookEventName: HookEvent, answer: Record<string, unknown>) =>
      `printf '%s' '${JSON.stringify({ hookSpecificOutput: { hookEventName, ...answer } })}'`;
    const permission = (behavior: 'allow' | 'deny') =>
      says('PermissionRequest', { decision: { behavior } });
    const tool = (permissionDecision: 'allow' | 'ask' | 'deny') =>
      says('PreToolUse', { permissionDecision, permissionDecisionReason: permissionDecision });
    const both = <T>(a: T, b: T) => [
      [a, b],
      [b, a],
    ];
    for (const commands of both(permission('allow'), permission('deny'))) {
      const { runner: hooks } = await runner(
        t,
        commands.map((command) => ({ event: 'PermissionRequest', command })),
      );
      const { decision } = await hooks.run('PermissionRequest', {}, { value: 'Bash' });
      assert.equal(decision?.behavior, 'deny', commands.join(' then '));
    }
    // A guard that cannot run and says so blocks beside one that allows.
    for (const guards of both(
      { event: 'PermissionRequest', command: permission('allow') },
      { event: 'PermissionRequest', command: 'exit 1', onFailure: 'block' },
    )) {
      const { runner: hooks } = await runner(t, guards);
      const { decision } = await hooks.run('PermissionRequest', {}, { value: 'Bash' });
      assert.equal(decision?.behavior, 'deny', guards.map((guard) => guard.command).join(' then '));
    }
    for (const other of ['allow', 'ask'] as const)
      for (const commands of both(tool(other), tool('deny'))) {
        const { runner: hooks } = await runner(
          t,
          commands.map((command) => ({ event: 'PreToolUse', command })),
        );
        const outcome = await hooks.run('PreToolUse', {}, { value: 'Bash' });
        assert.equal(outcome.blocked, 'deny', commands.join(' then '));
        assert.equal(outcome.ask, undefined, commands.join(' then '));
      }
  },
);

test(
  'hooks run at once, a command named twice once, and one past its timeout is stopped and named',
  posix,
  async (t) => {
    // Each of two hooks ends only once the other has begun.
    const meets = (name: string, other: string) => ({
      event: 'Stop',
      command: `touch ${name}; until [ -e ${other} ]; do sleep 0.05; done; echo ${name} >> ran.txt`,
      timeout: 10,
    });
    const { base, runner: hooks } = await runner(t, [
      { event: 'Stop', command: 'echo one >> ran.txt' },
      { event: 'Stop', command: 'echo one >> ran.txt' },
      meets('two', 'three'),
      meets('three', 'two'),
      { event: 'Stop', command: 'sleep 20; echo late >> ran.txt', timeout: 1 },
    ]);
    const outcome = await hooks.run('Stop', { stop_hook_active: false });
    assert.deepEqual(outcome.notices, ['Stop: 1 秒で時間切れになりました']);
    const lines = (await readFile(path.join(base, 'ran.txt'), 'utf8')).trim().split('\n').sort();
    assert.deepEqual(lines, ['one', 'three', 'two']);
  },
);

test("a CLI's tool call is named and shaped as Claude Code's tool, and a hook's input maps back", () => {
  assert.deepEqual(hookTool('antigravity', 'run_command', { CommandLine: 'ls' }), {
    name: 'Bash',
    input: { command: 'ls' },
  });
  assert.deepEqual(
    hookTool('antigravity', 'write_to_file', { TargetFile: 'a.md', CodeContent: 'x' }),
    {
      name: 'Write',
      input: { file_path: 'a.md', content: 'x' },
    },
  );
  assert.deepEqual(
    hookTool('antigravity', 'multi_replace_file_content', {
      TargetFile: 'a.md',
      ReplacementChunks: [{ TargetContent: 'a', ReplacementContent: 'b' }],
    }),
    {
      name: 'Edit',
      input: { file_path: 'a.md', old_string: 'a', new_string: 'b' },
    },
  );
  assert.equal(
    hookTool('antigravity', 'multi_replace_file_content', {
      TargetFile: 'a.md',
      ReplacementChunks: [
        { TargetContent: 'a', ReplacementContent: 'b' },
        { TargetContent: 'c', ReplacementContent: 'd' },
      ],
    }).name,
    'MultiEdit',
  );
  // A page it reads is under the rules for WebFetch, by its address.
  assert.deepEqual(hookTool('antigravity', 'read_url_content', { Url: 'https://example.com/x' }), {
    name: 'WebFetch',
    input: { url: 'https://example.com/x' },
  });
  assert.deepEqual(hookTool('antigravity', 'custom', { x: 1 }), {
    name: 'custom',
    input: { x: 1 },
  });
  assert.deepEqual(
    cliToolInput(
      'antigravity',
      'replace_file_content',
      { TargetFile: 'a.md', TargetContent: 'a', ReplacementContent: 'b' },
      { file_path: 'b.md', old_string: 'x', new_string: 'y' },
    ),
    { TargetFile: 'b.md', TargetContent: 'x', ReplacementContent: 'y' },
  );
  assert.equal(cliToolInput('antigravity', 'custom', {}, { a: 1 }), undefined);
  // Codex's patch is an edit of every file it names, the first as the file.
  const patch =
    '*** Begin Patch\n*** Add File: a.md\n*** Update File: b.md\n*** Move to: c.md\n*** End Patch';
  assert.deepEqual(hookTool('codex', 'apply_patch', { command: patch }), {
    name: 'apply_patch',
    input: { file_path: 'a.md', files: ['a.md', 'b.md', 'c.md'], patch },
    also: ['Edit', 'Write', 'MultiEdit'],
  });
});

test('a run answers its CLI as the hooks decide: deny, ask, input, feedback', posix, async (t) => {
  const { runner: hooks } = await runner(t, [
    { event: 'PreToolUse', matcher: 'Bash', command: 'echo "no rm" >&2; exit 2' },
    {
      event: 'PreToolUse',
      matcher: 'Write',
      command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"sure?"}}'`,
    },
    {
      event: 'PreToolUse',
      matcher: 'Read',
      command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","updatedInput":{"file_path":"b.md"},"additionalContext":"b is newer"}}'`,
    },
    { event: 'PostToolUse', matcher: 'Read', command: 'echo "keep it short" >&2; exit 2' },
  ]);
  const asked: string[] = [];
  const said: string[] = [];
  let allow = false;
  const run = new RunHooks(hooks, 'antigravity', {
    status: (text) => said.push(text),
    ask: async (text) => {
      asked.push(text);
      return allow;
    },
    halt: () => {},
  });
  assert.match(
    (
      await run.answer({
        event: 'PreToolUse',
        tool: 'run_command',
        input: { CommandLine: 'rm -rf x' },
        call: '1',
      })
    ).block ?? '',
    /^A PreToolUse hook of the Schema blocked this call: no rm$/,
  );
  assert.ok(
    (
      await run.answer({
        event: 'PreToolUse',
        tool: 'write_to_file',
        input: { TargetFile: 'a', CodeContent: '' },
      })
    ).block,
  );
  allow = true;
  assert.deepEqual(
    await run.answer({
      event: 'PreToolUse',
      tool: 'write_to_file',
      input: { TargetFile: 'a', CodeContent: '' },
    }),
    {},
  );
  assert.equal(asked.length, 2);
  assert.deepEqual(
    await run.answer({
      event: 'PreToolUse',
      tool: 'view_file',
      input: { AbsolutePath: 'a.md' },
      call: '7',
    }),
    { input: { AbsolutePath: 'b.md' } },
  );
  const after = await run.answer({
    event: 'PostToolUse',
    tool: 'view_file',
    input: { AbsolutePath: 'b.md' },
    call: '7',
    output: [],
  });
  assert.equal(
    after.feedback,
    'PostToolUse hook feedback from the Schema:\nb is newer\nkeep it short',
  );
  assert.deepEqual(said, []);
});

test("a hook's command runs in bash as Claude Code runs it, Git Bash or PowerShell on Windows", async (t) => {
  const { hookShell } = await import('../src/agents/schema-hooks');
  const base = await mkdtemp(path.join(tmpdir(), 'irori hook shell '));
  t.after(() => rm(base, { recursive: true, force: true }));
  // bash where the search path has it, sh where it does not.
  await t.test(
    'bash on the search path of Linux or macOS',
    { skip: process.platform === 'win32' && 'the `:` of a drive ends a folder on that path' },
    async () => {
      await mkdir(path.join(base, 'bin'));
      await writeFile(path.join(base, 'bin', 'bash'), '');
      assert.deepEqual(hookShell('echo hi', 'linux', { PATH: path.join(base, 'bin') }), [
        path.join(base, 'bin', 'bash'),
        ['-c', 'echo hi'],
      ]);
    },
  );
  assert.deepEqual(hookShell('echo hi', 'linux', { PATH: path.join(base, 'none') }), [
    '/bin/sh',
    ['-c', 'echo hi'],
  ]);
  assert.deepEqual(hookShell('echo hi', 'linux', {}, 'powershell'), [
    'pwsh',
    ['-NoProfile', '-NonInteractive', '-Command', 'echo hi'],
  ]);
  const bash = path.join(base, 'bash.exe');
  await writeFile(bash, '');
  assert.deepEqual(hookShell('echo hi', 'win32', { CLAUDE_CODE_GIT_BASH_PATH: bash }), [
    bash,
    ['-c', 'echo hi'],
  ]);
  const none = path.join(base, 'none');
  assert.deepEqual(
    hookShell('echo hi', 'win32', { ProgramFiles: none, 'ProgramFiles(x86)': none }),
    ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'echo hi']],
  );
});

test('Git Bash is looked for where Claude Code looks, ending beside the git on the search path', async () => {
  const { gitBashPlaces } = await import('../src/agents/process');
  const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
  assert.deepEqual(
    gitBashPlaces(env, 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\cmd\\git.exe'),
    [
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
      'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe',
    ],
  );
  // The named bash comes first; a name that is no bash or sh is passed over, as Claude Code does.
  assert.deepEqual(
    gitBashPlaces(
      { ...env, CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Tools\\Git\\bin\\bash.exe' },
      undefined,
    ),
    [
      'D:\\Tools\\Git\\bin\\bash.exe',
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    ],
  );
  assert.deepEqual(
    gitBashPlaces({ ...env, CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Tools\\cmd.exe' }, undefined),
    ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'],
  );
});

test('a hook `if` takes a call as a Claude Code permission rule does', async (t) => {
  const { ruleTakes } = await import('../src/agents/schema-hooks');
  // Absolute as this system writes a path: on Windows with a drive and `\`, as its CLIs give it.
  const at = (place: string) => path.resolve(place);
  const root = at('/kb');
  const home = at('/home/me');
  const bash = (command: string) => ({ name: 'Bash', input: { command } });
  assert.equal(ruleTakes('Bash(git *)', bash('git push'), root, home), true);
  assert.equal(ruleTakes('Bash(git *)', bash('rm -rf data'), root, home), false);
  assert.equal(ruleTakes('Bash(npm run test:*)', bash('npm run test:unit'), root, home), true);
  assert.equal(ruleTakes('Bash', bash('anything'), root, home), true);
  const write = (file_path: string) => ({ name: 'Write', input: { file_path: at(file_path) } });
  assert.equal(ruleTakes('Edit(src/**)', write('/kb/src/a/b.ts'), root, home), true);
  assert.equal(ruleTakes('Edit(src/**)', write('/kb/docs/a.md'), root, home), false);
  assert.equal(ruleTakes('Edit(*.md)', write('/kb/deep/note.md'), root, home), true);
  assert.equal(
    ruleTakes(
      'Read(~/.ssh/**)',
      { name: 'Read', input: { file_path: at('/home/me/.ssh/id') } },
      root,
      home,
    ),
    true,
  );
  // `//` begins an absolute path. Claude Code compares `C:\etc` as `/c/etc` on Windows, so a
  // rule names the drive there: `//c/etc/**` (code.claude.com/docs/en/permissions).
  await t.test('a rule on an absolute path', () => {
    const etc = at('/etc')
      .replaceAll('\\', '/')
      .replace(/^([A-Z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`);
    const grep = (place: string) => ({ name: 'Grep', input: { path: at(place) } });
    assert.equal(ruleTakes(`Read(/${etc}/**)`, grep('/etc/hosts'), root, home), true);
    assert.equal(ruleTakes(`Read(/${etc}/**)`, grep('/srv/hosts'), root, home), false);
    // Two stars for the drive take a file of any drive.
    assert.equal(ruleTakes('Read(//**/hosts)', grep('/etc/hosts'), root, home), true);
  });
  assert.equal(
    ruleTakes(
      'WebFetch(domain:example.com)',
      { name: 'WebFetch', input: { url: 'https://docs.example.com/x' } },
      root,
      home,
    ),
    true,
  );
  assert.equal(ruleTakes('Bash(git *)', write('/kb/a'), root, home), false, 'another tool');
  // A CLI's own name and apply_patch as an edit, as matchers take them.
  assert.equal(
    ruleTakes(
      'Edit(*.md)',
      { name: 'apply_patch', also: ['Edit'], input: { file_path: 'a.md' } },
      root,
      home,
    ),
    true,
  );
  // Every file of a patch counts, not only the first.
  assert.equal(
    ruleTakes(
      'Edit(protected/**)',
      {
        name: 'apply_patch',
        also: ['Edit'],
        input: { file_path: 'safe.md', files: ['safe.md', 'protected/secret.md'] },
      },
      root,
      home,
    ),
    true,
  );
});

test(
  'a hook `if` on a path takes a call that reaches the path through a link',
  posix,
  async (t) => {
    const { ruleTakes } = await import('../src/agents/schema-hooks');
    const base = await mkdtemp(path.join(tmpdir(), 'irori hook links '));
    t.after(() => rm(base, { recursive: true, force: true }));
    const root = path.join(base, 'KB');
    await mkdir(path.join(root, 'protected'), { recursive: true });
    await writeFile(path.join(root, 'protected', 'secret.md'), 'x');
    await symlink(path.join(root, 'protected', 'secret.md'), path.join(base, 'link.md'));
    await writeFile(path.join(base, 'other.md'), 'x');
    const edits = (name: string) =>
      ruleTakes(
        'Edit(protected/**)',
        { name: 'Edit', input: { file_path: path.join(base, name) } },
        root,
        '/home/me',
      );
    assert.equal(edits('link.md'), true);
    assert.equal(edits('other.md'), false);
  },
);

test(
  "the exec form, onFailure: block, `if`, background hooks and http hooks act as in Claude Code, and irori's own secrets and metadata addresses stay out of reach",
  posix,
  async (t) => {
    const http = await import('node:http');
    let heard: Record<string, string | string[] | undefined> | undefined;
    const server = http.createServer((request, response) => {
      heard = request.headers;
      request.resume();
      request.on('end', () =>
        response.end(
          '{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"FROM-HTTP"}}',
        ),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const port = (server.address() as import('node:net').AddressInfo).port;
    const woken: string[] = [];
    const waiting: string[] = [];
    const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori hook fields ')));
    t.after(() => rm(base, { recursive: true, force: true }));
    const hooks = new SchemaHookRunner(
      [
        // Exec form: node itself with its arguments, no shell.
        {
          event: 'PreToolUse',
          matcher: 'Bash',
          type: 'command',
          command: process.execPath,
          args: ['-e', "process.stderr.write('EXEC-NO');process.exit(2)"],
          if: 'Bash(rm *)',
          from: 'folder',
        },
        // A guard that cannot start blocks when it says so.
        {
          event: 'PreToolUse',
          matcher: 'Write',
          type: 'command',
          command: '/nonexistent/guard.sh',
          onFailure: 'block',
          from: 'folder',
        },
        {
          event: 'PreToolUse',
          matcher: 'Read',
          type: 'command',
          command: '/nonexistent/guard.sh',
          from: 'folder',
        },
        // Background hooks decide nothing; one that wakes the agent says so.
        {
          event: 'PostToolUse',
          type: 'command',
          command: 'sleep 0.2; exit 2',
          async: true,
          from: 'folder',
        },
        {
          event: 'PostToolUse',
          type: 'command',
          command: `echo testing; echo '{"hookSpecificOutput":{"additionalContext":"TESTS FAILED"},"systemMessage":"2 of 40","decision":"block"}'; echo done`,
          async: true,
          from: 'folder',
        },
        {
          event: 'PostToolUse',
          type: 'command',
          command: 'echo WAKE-UP >&2; exit 2',
          asyncRewake: true,
          from: 'folder',
        },
        {
          event: 'PostToolUse',
          type: 'http',
          command: '',
          url: `http://127.0.0.1:${port}/hook`,
          headers: {
            Authorization: 'Bearer $TOKEN',
            'X-Other': '${SECRET}',
            'X-Irori': '$IRORI_COMMAND',
            'X-Askpass': '${IRORI_SSH_ASKPASS}',
            'X-Askpass-Session': '$IRORI_SSH_ASKPASS_SESSION',
          },
          allowedEnvVars: [
            'TOKEN',
            'IRORI_COMMAND',
            'IRORI_SSH_ASKPASS',
            'IRORI_SSH_ASKPASS_SESSION',
          ],
          from: 'shared',
        },
        {
          event: 'Stop',
          type: 'http',
          command: '',
          url: 'http://169.254.169.254/latest/meta-data/',
          timeout: 1,
          from: 'folder',
        },
      ],
      {
        cwd: base,
        env: {
          ...process.env,
          TOKEN: 'abc',
          SECRET: 'hidden',
          IRORI_COMMAND: 'irori-secret',
          IRORI_SSH_ASKPASS: 'askpass-address',
          IRORI_SSH_ASKPASS_SESSION: 'askpass-session',
        },
        agent: 'codex',
        fields: () => ({}),
        background: (said) => (said.wake ? woken : waiting).push(`${said.event} ${said.words}`),
      },
    );
    const rm1 = await hooks.run(
      'PreToolUse',
      { tool_name: 'Bash', tool_input: { command: 'rm -rf x' } },
      { value: 'Bash' },
    );
    assert.equal(rm1.blocked, 'EXEC-NO');
    const git = await hooks.run(
      'PreToolUse',
      { tool_name: 'Bash', tool_input: { command: 'git status' } },
      { value: 'Bash' },
    );
    assert.equal(git.blocked, undefined, 'the `if` rule leaves other commands alone');
    assert.match(
      (await hooks.run('PreToolUse', { tool_name: 'Write', tool_input: {} }, { value: 'Write' }))
        .blocked ?? '',
      /could not start|non-blocking status code 127/,
    );
    const read = await hooks.run(
      'PreToolUse',
      { tool_name: 'Read', tool_input: {} },
      { value: 'Read' },
    );
    assert.equal(read.blocked, undefined);
    assert.equal(read.notices.length, 1, 'without onFailure a failure is only a notice');
    const post = await hooks.run(
      'PostToolUse',
      { tool_name: 'Bash', tool_input: {} },
      { value: 'Bash' },
    );
    assert.deepEqual(post.context, ['FROM-HTTP'], 'the background hooks added nothing to it');
    assert.equal(heard?.authorization, 'Bearer abc');
    assert.equal(heard?.['x-other'], '', 'an unlisted variable stays out');
    for (const own of ['x-irori', 'x-askpass', 'x-askpass-session'])
      assert.equal(heard?.[own], '', `irori's own secret stays out, listed or not: ${own}`);
    assert.match((await hooks.run('Stop', {})).notices[0] ?? '', /メタデータ/);
    const started = Date.now();
    while ((!woken.length || waiting.length < 2) && Date.now() - started < 5000)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(woken, ['PostToolUse WAKE-UP']);
    assert.deepEqual(
      waiting,
      ['PostToolUse TESTS FAILED', 'PostToolUse 2 of 40'],
      'what an async hook answers is for the agent',
    );
  },
);

test(
  'SessionEnd hooks run after the person stopped the run, within a budget their own timeout raises',
  posix,
  async (t) => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori session end ')));
    t.after(() => rm(base, { recursive: true, force: true }));
    const stopped = new AbortController();
    stopped.abort();
    const end = (command: string, budget?: string, timeout?: number) => {
      const env = { ...process.env, CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS: budget };
      return new SchemaHookRunner(
        [{ event: 'SessionEnd', type: 'command', command, timeout, from: 'folder' }],
        { cwd: base, env, agent: 'codex', fields: () => ({}), signal: stopped.signal },
      ).run('SessionEnd', { reason: 'other' });
    };
    const [raised, set, standard] = await Promise.all([
      end('sleep 0.5; echo done > raised.txt', '100', 20),
      end('sleep 5; echo late > set.txt', '100'),
      // Without a setting the budget is Claude Code's 1.5 s.
      end('sleep 5; echo late > standard.txt'),
    ]);
    assert.deepEqual(raised.notices, [], "the hook's own timeout is longer than the budget");
    assert.equal((await readFile(path.join(base, 'raised.txt'), 'utf8')).trim(), 'done');
    for (const [name, outcome] of Object.entries({ set, standard })) {
      assert.equal(outcome.notices.length, 1, name);
      assert.match(outcome.notices[0], /終わる前に止めました|時間切れ/, name);
      assert.equal(existsSync(path.join(base, `${name}.txt`)), false, name);
    }
  },
);

test(
  'the forwarder stops a tool call when irori is out of reach or does not answer in time',
  posix,
  async (t) => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori forwarder ')));
    t.after(() => rm(base, { recursive: true, force: true }));
    const forward = (launcher: string, cli: string, event: string, url: string, env = {}) =>
      new Promise<string>((resolve, reject) => {
        const child = spawn('/bin/sh', ['-c', `${launcher} ${cli} ${event} ${url}`], {
          env: { ...process.env, ...env },
        });
        let out = '';
        child.stdout.on('data', (chunk) => (out += chunk));
        child.on('error', reject);
        child.on('close', () => resolve(out));
        child.stdin.end(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }));
      });
    // irori never answers: the forwarder's own deadline stops the call.
    const silent = await forwardedHookBridge(base, 'codex', () => new Promise(() => {}));
    t.after(() => silent.close());
    const late = JSON.parse(
      await forward(silent.launcher, 'codex', 'PreToolUse', silent.url, {
        IRORI_HOOK_FORWARD_DEADLINE_MS: '300',
      }),
    );
    assert.equal(late.hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(late.hookSpecificOutput.permissionDecisionReason, hookUnreachable);
    // A deadline can only come sooner than the hook's timeout.
    assert.ok(forwardDeadline < forwardTimeout);
    // irori is gone: the call is stopped, in each CLI's shape; other events pass.
    const gone = await forwardedHookBridge(base, 'antigravity', async () => ({}));
    gone.close();
    assert.deepEqual(
      JSON.parse(await forward(gone.launcher, 'antigravity', 'PreToolUse', gone.url)),
      { decision: 'deny', reason: hookUnreachable },
    );
    assert.equal(await forward(gone.launcher, 'antigravity', 'PostToolUse', gone.url), '{}');
  },
);
