import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  SchemaHookRunner,
  folderHooks,
  matcherTakes,
  schemaHooks,
  type SchemaHook,
} from '../src/agents/schema-hooks';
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

test("a Schema's hooks are read in Claude Code's shape, and a malformed value is refused", async (t) => {
  const hooks = schemaHooks(
    {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard', timeout: 5 }] }],
      Stop: [{ hooks: [{ type: 'http', url: 'http://127.0.0.1:1/stop' }] }],
    },
    'shared',
  );
  assert.deepEqual(hooks, [
    {
      event: 'PreToolUse',
      matcher: 'Bash',
      type: 'command',
      command: 'guard',
      timeout: 5,
      from: 'shared',
    },
    { event: 'Stop', type: 'http', command: '', url: 'http://127.0.0.1:1/stop', from: 'shared' },
  ]);
  assert.throws(() => schemaHooks({ PreToolUse: 'guard' }, 'folder'), /Claude Code's shape/);
  const base = await mkdtemp(path.join(tmpdir(), 'irori folder hooks '));
  t.after(() => rm(base, { recursive: true, force: true }));
  assert.deepEqual(await folderHooks(base), []);
  await mkdir(path.join(base, '.claude'));
  await writeFile(
    path.join(base, '.claude', 'settings.json'),
    JSON.stringify({
      env: { A: '1' },
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] },
    }),
  );
  assert.deepEqual(await folderHooks(base), [
    { event: 'Stop', type: 'command', command: 'x', from: 'folder' },
  ]);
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
  const { runner: hooks } = await runner(t, [
    { event: 'PreToolUse', matcher: 'Bash', command: 'echo "no shell here" >&2; exit 2' },
    {
      event: 'PreToolUse',
      matcher: 'Write',
      command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"check it"}}'`,
    },
    {
      event: 'PreToolUse',
      matcher: 'Read',
      command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","updatedInput":{"file_path":"other.md"},"additionalContext":"read carefully"}}'`,
    },
    {
      event: 'PreToolUse',
      matcher: 'Grep',
      command: `printf '%s' '{"decision":"block","reason":"old style"}'`,
    },
    {
      event: 'PostToolUse',
      matcher: 'Edit',
      command: `printf '%s' '{"decision":"block","reason":"run the formatter"}'`,
    },
    { event: 'PostToolUse', matcher: 'Write', command: 'echo "lint failed" >&2; exit 2' },
    { event: 'UserPromptSubmit', command: 'echo "today is a holiday"' },
    { event: 'Stop', command: `printf '%s' '{"decision":"block","reason":"tests are red"}'` },
    {
      event: 'SessionStart',
      matcher: 'startup',
      command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"branch main"}}'`,
    },
    { event: 'SessionStart', matcher: 'resume', command: 'exit 3' },
    {
      event: 'Notification',
      command: `printf '%s' '{"systemMessage":"seen","continue":false,"stopReason":"enough"}'`,
    },
  ]);
  assert.equal((await hooks.run('PreToolUse', {}, { value: 'Bash' })).blocked, 'no shell here');
  assert.equal((await hooks.run('PreToolUse', {}, { value: 'Write' })).ask, 'check it');
  const read = await hooks.run('PreToolUse', {}, { value: 'Read' });
  assert.deepEqual(read.input, { file_path: 'other.md' });
  assert.deepEqual(read.context, ['read carefully']);
  assert.equal(read.blocked, undefined);
  assert.equal((await hooks.run('PreToolUse', {}, { value: 'Grep' })).blocked, 'old style');
  assert.deepEqual((await hooks.run('PostToolUse', {}, { value: 'Edit' })).context, [
    'run the formatter',
  ]);
  assert.deepEqual((await hooks.run('PostToolUse', {}, { value: 'Write' })).context, [
    'lint failed',
  ]);
  assert.deepEqual((await hooks.run('UserPromptSubmit', { prompt: 'hi' })).context, [
    'today is a holiday',
  ]);
  assert.equal((await hooks.run('Stop', { stop_hook_active: false })).blocked, 'tests are red');
  assert.deepEqual((await hooks.run('SessionStart', {}, { value: 'startup' })).context, [
    'branch main',
  ]);
  const resumed = await hooks.run('SessionStart', {}, { value: 'resume' });
  assert.equal(resumed.blocked, undefined);
  assert.match(resumed.notices[0], /non-blocking status code 3/);
  const notification = await hooks.run('Notification', {}, { value: 'permission_prompt' });
  assert.deepEqual(notification.notices, ['seen']);
  assert.equal(notification.halt, 'enough');
  // No hook of the event, or none whose matcher takes it: nothing happens.
  assert.deepEqual(await hooks.run('PreToolUse', {}, { value: 'Glob' }), {
    context: [],
    notices: [],
  });
});

test(
  'hooks run at once, a command named twice once, and a slow one times out',
  posix,
  async (t) => {
    const { base, runner: hooks } = await runner(t, [
      { event: 'Stop', command: 'echo one >> ran.txt' },
      { event: 'Stop', command: 'echo one >> ran.txt' },
      { event: 'Stop', command: 'sleep 0.3; echo two >> ran.txt' },
      { event: 'Stop', command: 'sleep 0.3; echo three >> ran.txt' },
      { event: 'Stop', command: 'sleep 30', timeout: 1 },
    ]);
    const started = Date.now();
    const outcome = await hooks.run('Stop', { stop_hook_active: false });
    assert.ok(Date.now() - started < 5000, 'parallel, and the slow one stopped at its timeout');
    assert.deepEqual(outcome.notices, ['Stop: timed out after 1 s']);
    const lines = (await readFile(path.join(base, 'ran.txt'), 'utf8')).trim().split('\n').sort();
    assert.deepEqual(lines, ['one', 'three', 'two']);
  },
);

test("an Antigravity CLI tool call is named and shaped as Claude Code's tool, and a hook's input maps back", () => {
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
  await mkdir(path.join(base, 'bin'));
  await writeFile(path.join(base, 'bin', 'bash'), '');
  assert.deepEqual(hookShell('echo hi', 'linux', { PATH: path.join(base, 'bin') }), [
    path.join(base, 'bin', 'bash'),
    ['-c', 'echo hi'],
  ]);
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
  assert.deepEqual(hookShell('echo hi', 'win32', { ProgramFiles: path.join(base, 'none') }), [
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', 'echo hi'],
  ]);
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

test('a hook `if` takes a call as a Claude Code permission rule does', async () => {
  const { ruleTakes } = await import('../src/agents/schema-hooks');
  const root = '/kb';
  const bash = (command: string) => ({ name: 'Bash', input: { command } });
  assert.equal(ruleTakes('Bash(git *)', bash('git push'), root, '/home/me'), true);
  assert.equal(ruleTakes('Bash(git *)', bash('rm -rf data'), root, '/home/me'), false);
  assert.equal(
    ruleTakes('Bash(npm run test:*)', bash('npm run test:unit'), root, '/home/me'),
    true,
  );
  assert.equal(ruleTakes('Bash', bash('anything'), root, '/home/me'), true);
  const write = (file_path: string) => ({ name: 'Write', input: { file_path } });
  assert.equal(ruleTakes('Edit(src/**)', write('/kb/src/a/b.ts'), root, '/home/me'), true);
  assert.equal(ruleTakes('Edit(src/**)', write('/kb/docs/a.md'), root, '/home/me'), false);
  assert.equal(ruleTakes('Edit(*.md)', write('/kb/deep/note.md'), root, '/home/me'), true);
  assert.equal(
    ruleTakes(
      'Read(~/.ssh/**)',
      { name: 'Read', input: { file_path: '/home/me/.ssh/id' } },
      root,
      '/home/me',
    ),
    true,
  );
  assert.equal(
    ruleTakes('Read(//etc/**)', { name: 'Grep', input: { path: '/etc/hosts' } }, root, '/home/me'),
    true,
  );
  assert.equal(
    ruleTakes(
      'WebFetch(domain:example.com)',
      { name: 'WebFetch', input: { url: 'https://docs.example.com/x' } },
      root,
      '/home/me',
    ),
    true,
  );
  assert.equal(ruleTakes('Bash(git *)', write('/kb/a'), root, '/home/me'), false, 'another tool');
  // A CLI's own name and apply_patch as an edit, as matchers take them.
  assert.equal(
    ruleTakes(
      'Edit(*.md)',
      { name: 'apply_patch', also: ['Edit'], input: { file_path: 'a.md' } },
      root,
      '/home/me',
    ),
    true,
  );
});

test(
  'hook fields Claude Code reads: exec form, onFailure, if, async and asyncRewake, http headers',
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
          command: 'echo WAKE-UP >&2; exit 2',
          asyncRewake: true,
          from: 'folder',
        },
        {
          event: 'PostToolUse',
          type: 'http',
          command: '',
          url: `http://127.0.0.1:${port}/hook`,
          headers: { Authorization: 'Bearer $TOKEN', 'X-Other': '${SECRET}' },
          allowedEnvVars: ['TOKEN'],
          from: 'shared',
        },
      ],
      {
        cwd: base,
        env: { ...process.env, TOKEN: 'abc', SECRET: 'hidden' },
        agent: 'codex',
        fields: () => ({}),
        rewake: (words) => woken.push(words),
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
    const started = Date.now();
    while (!woken.length && Date.now() - started < 5000)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(woken, ['WAKE-UP']);
  },
);

test(
  'SessionEnd hooks keep a budget after the run stopped, raised by their own timeout',
  posix,
  async (t) => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori session end ')));
    t.after(() => rm(base, { recursive: true, force: true }));
    const stopped = new AbortController();
    stopped.abort();
    const make = (timeout?: number) =>
      new SchemaHookRunner(
        [
          {
            event: 'SessionEnd',
            type: 'command',
            command: 'sleep 1; echo done > ended.txt; sleep 30',
            ...(timeout && { timeout }),
            from: 'folder',
          },
        ],
        { cwd: base, env: process.env, agent: 'codex', fields: () => ({}), signal: stopped.signal },
      );
    let begun = Date.now();
    await make().run('SessionEnd', { reason: 'other' });
    assert.ok(Date.now() - begun < 4000, 'the 1.5 s budget holds though the run was stopped');
    begun = Date.now();
    await make(3).run('SessionEnd', { reason: 'other' });
    const took = Date.now() - begun;
    assert.ok(took >= 2500 && took < 8000, `a hook's 3 s timeout raised the budget (${took} ms)`);
    assert.equal((await readFile(path.join(base, 'ended.txt'), 'utf8')).trim(), 'done');
  },
);

test(
  'PermissionRequest hooks answer for the person, and Stop context keeps the turn going',
  posix,
  async (t) => {
    const { runner: hooks } = await runner(t, [
      {
        event: 'PermissionRequest',
        matcher: 'Bash',
        command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"not here"}}}'`,
      },
      {
        event: 'PermissionRequest',
        matcher: 'Read',
        command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}'`,
      },
      {
        event: 'Stop',
        command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"Stop","additionalContext":"also update the index"}}'`,
      },
    ]);
    const run = new RunHooks(hooks, 'antigravity', {
      status: () => {},
      ask: async () => true,
      halt: () => {},
    });
    assert.deepEqual(await run.permission('run_command', { CommandLine: 'rm -rf x' }), {
      behavior: 'deny',
      message: 'not here',
    });
    assert.deepEqual(await run.permission('view_file', { AbsolutePath: 'a.md' }), {
      behavior: 'allow',
    });
    assert.equal(await run.permission('read_url_content', { Url: 'https://x' }), undefined);
    assert.deepEqual(await run.stop(false, ''), {
      blocked: undefined,
      context: ['also update the index'],
    });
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
