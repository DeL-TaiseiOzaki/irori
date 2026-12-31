import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import spawn from 'cross-spawn';
import {
  agentCommand,
  launch,
  onSearchPath,
  parseCommands,
  sameCommandUnder,
  version,
} from '../src/agents/process';
import { hostArguments } from '../src/domain/host-requests';
import {
  accountCommandLine,
  accountCommands,
  accountFolderVariables,
  takesAccounts,
  updateOutcome,
  type Provider,
} from '../src/domain/providers';
import { CliAccounts } from '../src/host/cli-accounts';
import { agentIds, type AgentId, type AgentInfo } from '../src/domain/types';
import {
  inSystemFolder,
  lastWords,
  ProviderSetup,
  testInstallers,
  updatePlan,
  vendorInstallers,
  type Installer,
} from '../src/host/provider-setup';

const posix = { skip: process.platform === 'win32' && 'POSIX executable fixture' };
const windows = { skip: process.platform !== 'win32' && 'Windows PowerShell and cmd fixture' };

/** A stand-in CLI: it answers `--version` from a file beside it, and `update` moves that on. */
const standIn = (name: string) => `#!/bin/sh
version="$HOME/${name}.version"
case "$1" in
  --version) cat "$version" ;;
  update) echo "2.0.0" > "$version"; echo "${name} was updated" ;;
  *) exit 64 ;;
esac
`;
/** A stand-in installer, as a vendor's: it puts the CLI in the person's `~/.local/bin`. */
const installerScript = (name: string) => `#!/bin/sh
set -e
mkdir -p "$HOME/.local/bin"
echo "1.0.0" > "$HOME/${name}.version"
echo "$CODEX_NON_INTERACTIVE" > "$HOME/${name}.given"
cat > "$HOME/.local/bin/${name}" <<'CLI'
${standIn(name)}CLI
chmod +x "$HOME/.local/bin/${name}"
echo "${name} installed"
`;

/** The stand-in CLI as Windows runs one: a `.cmd`, as npm's launchers are. */
const standInCmd = (name: string) =>
  [
    '@echo off',
    `if "%~1"=="--version" (type "%USERPROFILE%\\${name}.version" & exit /b 0)`,
    `if "%~1"=="update" (>"%USERPROFILE%\\${name}.version" echo 2.0.0& echo ${name} was updated& exit /b 0)`,
    // Its account, as Codex names the commands: signed in while a file is there.
    `if "%~1 %~2"=="login status" (if exist "%USERPROFILE%\\${name}.account" (exit /b 0) else (exit /b 1))`,
    `if "%~1"=="login" goto login`,
    `if "%~1"=="logout" (del "%USERPROFILE%\\${name}.account"& exit /b 0)`,
    'exit /b 64',
    ':login',
    // Waits for the person while a file is there, with a program of its own running.
    'if exist "%USERPROFILE%\\wait" ping -n 30 127.0.0.1 >nul',
    `>"%USERPROFILE%\\${name}.account" echo in`,
    'exit /b 0',
  ].join('\r\n');
/** A stand-in installer for Windows, as a vendor's `install.ps1`: the same, in PowerShell. */
const installerPowerShell = (name: string) =>
  [
    "$ErrorActionPreference = 'Stop'",
    "$bin = Join-Path $env:USERPROFILE '.local\\bin'",
    'New-Item -ItemType Directory -Force -Path $bin | Out-Null',
    `Set-Content -LiteralPath (Join-Path $env:USERPROFILE '${name}.version') -Value '1.0.0' -Encoding ASCII`,
    `Set-Content -LiteralPath (Join-Path $env:USERPROFILE '${name}.given') -Value "$env:CODEX_NON_INTERACTIVE" -Encoding ASCII`,
    `Set-Content -LiteralPath (Join-Path $bin '${name}.cmd') -Encoding ASCII -Value @'`,
    standInCmd(name),
    "'@",
    // As a vendor's checks what it downloaded: a command of Windows PowerShell's own modules.
    `$hash = (Get-FileHash -LiteralPath (Join-Path $bin '${name}.cmd') -Algorithm SHA256).Hash`,
    `Set-Content -LiteralPath (Join-Path $env:USERPROFILE '${name}.hash') -Value $hash -Encoding ASCII`,
    `Write-Output '${name} installed'`,
    '',
  ].join('\r\n');

/** What a program answers when asked its version, as cmd or the system runs it. */
const answer = (file: string, env: NodeJS.ProcessEnv) =>
  new Promise<string>((resolve, reject) => {
    const child = spawn(file, ['--version'], {
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    let text = '';
    child.stdout!.on('data', (chunk) => (text += String(chunk)));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(text.trim()) : reject(Error(`Ended with ${code}`)),
    );
  });

/** A disposable home with nothing installed, and a search path that holds only it and the system's shells. */
async function device(t: TestContext) {
  // As the disk names it: macOS keeps its temporary folder behind a link.
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori providers ')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const bin = path.join(base, 'bin');
  await mkdir(home);
  await mkdir(bin);
  const local = path.join(home, '.local', 'bin');
  // Windows keeps what its programs need in the environment, and names its search path itself.
  const key = Object.keys(process.env).find((name) => name.toLowerCase() === 'path') ?? 'Path';
  const system = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const env = (): NodeJS.ProcessEnv =>
    process.platform === 'win32'
      ? { ...process.env, USERPROFILE: home, [key]: [local, bin, system].join(';') }
      : { HOME: home, PATH: [local, bin, '/usr/bin', '/bin'].join(':') };
  /** As the agent service lists them, in the contained environment. */
  const agents = () =>
    Promise.all(
      agentIds.map(async (id): Promise<AgentInfo> => {
        const file = onSearchPath(agentCommand(id), env());
        try {
          if (!file) throw Error('CLI unavailable');
          return { id, version: await answer(file, env()), available: true, detail: '' };
        } catch (error) {
          return { id, version: '', available: false, detail: String(error) };
        }
      }),
    );
  return { base, home, bin, env, agents };
}

/** A local server that answers each path with the script given for it. */
async function served(t: TestContext, scripts: Record<string, string>) {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url ?? '');
    const script = scripts[request.url ?? ''];
    if (request.url === '/moved') response.writeHead(302, { location: '/claude.sh' }).end();
    else if (script === undefined) response.writeHead(404).end('Not here');
    else response.writeHead(200, { 'content-type': 'text/plain' }).end(script);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { asked, url: (name: string) => `http://127.0.0.1:${port}${name}` };
}
const from = (url: string, env?: Record<string, string>): Installer => ({
  url,
  shell: 'sh',
  ...(env && { env }),
});
const one = (list: Provider[], id: AgentId) => list.find((item) => item.id === id)!;
const until = async (met: () => boolean) => {
  for (let tries = 0; !met(); tries++) {
    if (tries > 400) throw Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
/** Whether a process has ended; one that ended and waits to be reaped has. */
const gone = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return true;
  }
  try {
    // Linux: the state follows the name, which is in brackets and may hold anything.
    return /^Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1) ?? '');
  } catch {
    return false;
  }
};

test('the installers are the vendors’ own, over HTTPS, for every CLI and system', () => {
  for (const id of agentIds)
    for (const system of ['unix', 'windows'] as const) {
      const { url, shell } = vendorInstallers[id][system];
      assert.equal(new URL(url).protocol, 'https:');
      assert.equal(shell === 'powershell', system === 'windows');
    }
  assert.equal(new URL(vendorInstallers.claude.unix.url).host, 'claude.ai');
  assert.equal(new URL(vendorInstallers.codex.unix.url).host, 'chatgpt.com');
  assert.equal(new URL(vendorInstallers.antigravity.unix.url).host, 'antigravity.google');
});

test('a CLI is updated by what installed it', () => {
  /** A disk of links, where the person may change every folder but those under `locked`. */
  const disk = (
    links: Record<string, string> = {},
    locked: string[] = [],
    there: string[] = [],
  ) => ({
    real: (file: string) => links[file] ?? file,
    exists: (file: string) => there.includes(file),
    writable: (folder: string) => !locked.some((root) => folder.startsWith(root)),
  });
  // The vendor's installer: the CLI's own update.
  const own = '/home/u/.local/bin/claude';
  assert.deepEqual(
    updatePlan(
      'claude',
      own,
      'linux',
      disk({ [own]: '/home/u/.local/share/claude/versions/2.1.0' }),
    ),
    { command: own, args: ['update'] },
  );
  // npm, into the prefix it is in; Claude Code's install step is allowed by name.
  const node = '/home/u/.nvm/versions/node/v24.15.0';
  const nvm = { [`${node}/bin/codex`]: `${node}/lib/node_modules/@openai/codex/bin/codex.js` };
  assert.deepEqual(updatePlan('codex', `${node}/bin/codex`, 'linux', disk(nvm)), {
    command: 'npm',
    args: ['install', '-g', '--prefix', node, '@openai/codex@latest'],
  });
  const global = {
    '/usr/local/bin/claude': '/usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js',
  };
  assert.deepEqual(updatePlan('claude', '/usr/local/bin/claude', 'darwin', disk(global)), {
    command: 'npm',
    args: [
      'install',
      '-g',
      '--prefix',
      '/usr/local',
      '--allow-scripts=@anthropic-ai/claude-code',
      '@anthropic-ai/claude-code@latest',
    ],
  });
  // On Windows npm leaves a script beside `node_modules`, in the prefix itself.
  const roaming = 'C:\\Users\\u\\AppData\\Roaming\\npm';
  assert.deepEqual(
    updatePlan(
      'codex',
      `${roaming}\\codex.cmd`,
      'win32',
      disk({}, [], [`${roaming}\\node_modules\\@openai\\codex`]),
    ),
    { command: 'npm', args: ['install', '-g', '--prefix', roaming, '@openai/codex@latest'] },
  );
  // A Node folder that is a link, as nvm for Windows makes under Program Files, is the
  // folder it leads to, which is the person's own.
  const linked = 'C:\\Program Files\\nodejs\\codex.cmd';
  const linkedTo = 'C:\\Users\\u\\AppData\\Roaming\\nvm\\v24.15.0';
  assert.deepEqual(
    updatePlan(
      'codex',
      linked,
      'win32',
      disk(
        { [linked]: `${linkedTo}\\codex.cmd` },
        ['C:\\Program Files'],
        [`${linkedTo}\\node_modules\\@openai\\codex`],
      ),
    ),
    { command: 'npm', args: ['install', '-g', '--prefix', linkedTo, '@openai/codex@latest'] },
  );
  // Homebrew: a cask by the name it was installed as.
  for (const cask of ['claude-code', 'claude-code@latest'])
    assert.deepEqual(
      updatePlan(
        'claude',
        '/opt/homebrew/bin/claude',
        'darwin',
        disk({ '/opt/homebrew/bin/claude': `/opt/homebrew/Caskroom/${cask}/2.1.0/claude` }),
      ),
      { command: 'brew', args: ['upgrade', '--cask', cask] },
    );
  // Another program of Homebrew's that stands before the CLI, as a version manager's
  // launcher does, is not what the button updates: the CLI's own update runs through it.
  for (const [shim, leads] of [
    ['/home/u/.local/share/mise/shims/codex', '/opt/homebrew/Cellar/mise/2026.1.0/bin/mise'],
    ['/home/u/.volta/bin/codex', '/opt/homebrew/Cellar/volta/2.0.2/bin/volta-shim'],
    [
      '/opt/homebrew/bin/codex',
      '/opt/homebrew/Cellar/tools/1.0/libexec/lib/node_modules/@openai/codex/bin/codex.js',
    ],
  ] as const)
    assert.deepEqual(updatePlan('codex', shim, 'darwin', disk({ [shim]: leads })), {
      command: shim,
      args: ['update'],
    });
  // A formula that holds an npm package of its own is Homebrew's to change, not npm's.
  assert.deepEqual(
    updatePlan(
      'codex',
      '/opt/homebrew/bin/codex',
      'darwin',
      disk({
        '/opt/homebrew/bin/codex':
          '/opt/homebrew/Cellar/codex/0.9.0/libexec/lib/node_modules/@openai/codex/bin/codex.js',
      }),
    ),
    { command: 'brew', args: ['upgrade', 'codex'] },
  );
  // A package folder that is no npm prefix, and a CLI with no npm package: its own update.
  const local = '/work/app/node_modules/@openai/codex/bin/codex.js';
  assert.deepEqual(updatePlan('codex', local, 'linux', disk()), {
    command: local,
    args: ['update'],
  });
  const agy = '/home/u/tools/lib/node_modules/agy/bin/agy';
  assert.deepEqual(updatePlan('antigravity', agy, 'linux', disk()), {
    command: agy,
    args: ['update'],
  });
  // A link that cannot be followed is taken as it is.
  assert.deepEqual(
    updatePlan('claude', own, 'linux', {
      ...disk(),
      real: () => {
        throw Error('ENOENT');
      },
    }),
    { command: own, args: ['update'] },
  );

  // What irori cannot update has no plan. The system's packages, where the person may
  // change nothing:
  assert.equal(updatePlan('claude', '/usr/bin/claude', 'linux', disk({}, ['/usr'])), undefined);
  assert.equal(
    updatePlan(
      'claude',
      '/usr/bin/claude',
      'linux',
      disk({ '/usr/bin/claude': '/opt/claude-code/bin/claude' }, ['/opt']),
    ),
    undefined,
  );
  // npm's folders when an administrator installed into them: the packages, the scope's
  // folder, the package itself or the launchers' folder.
  for (const locked of [
    '/usr/local/lib/node_modules',
    '/usr/local/lib/node_modules/@anthropic-ai',
    '/usr/local/lib/node_modules/@anthropic-ai/claude-code',
    '/usr/local/bin',
  ]) {
    const only = { ...disk(global), writable: (folder: string) => folder !== locked };
    assert.equal(updatePlan('claude', '/usr/local/bin/claude', 'linux', only), undefined, locked);
  }
  // Another account's Homebrew.
  assert.equal(
    updatePlan(
      'claude',
      '/opt/homebrew/bin/claude',
      'darwin',
      disk({ '/opt/homebrew/bin/claude': '/opt/homebrew/Caskroom/claude-code/2.1.0/claude' }, [
        '/opt/homebrew',
      ]),
    ),
    undefined,
  );
  // WinGet, by its link or by where the link leads.
  const links = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe';
  assert.equal(updatePlan('claude', links, 'win32', disk()), undefined);
  assert.equal(
    updatePlan(
      'claude',
      'C:\\tools\\claude.exe',
      'win32',
      disk({
        'C:\\tools\\claude.exe':
          'C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Anthropic.ClaudeCode_x\\claude.exe',
      }),
    ),
    undefined,
  );
});

test('Windows’ own folders are an administrator’s, whatever Windows answers', () => {
  const env = {
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)\\',
    ProgramData: 'C:\\ProgramData',
    SystemRoot: 'C:\\WINDOWS',
  };
  for (const folder of [
    'C:\\Program Files\\nodejs\\node_modules',
    'c:\\program files (x86)\\Tool',
    'C:\\ProgramData\\chocolatey\\bin',
    'C:\\Windows\\System32',
    'C:\\Program Files',
  ])
    assert.equal(inSystemFolder(folder, env), true, folder);
  for (const folder of [
    'C:\\Users\\u\\AppData\\Roaming\\npm',
    'C:\\Program Files Mine\\x',
    'D:\\tools',
  ])
    assert.equal(inSystemFolder(folder, env), false, folder);
  assert.equal(inSystemFolder('C:\\Program Files\\x', {}), false);
});

test('an update is named by the version it left, and a CLI it broke is not called updated', () => {
  const was = { version: '1.0.0' };
  assert.equal(updateOutcome(was, { available: true, version: '1.0.1' }), 'updated');
  assert.equal(updateOutcome(was, { available: true, version: '1.0.0' }), 'same');
  assert.equal(updateOutcome(was, { available: false, version: '' }), undefined);
  assert.equal(updateOutcome(was, undefined), undefined);
  // One that did not start before and does now has another version to show.
  assert.equal(updateOutcome({ version: '' }, { available: true, version: '1.0.0' }), 'updated');
});

test('a program’s last words are shown without colours or what may be a credential', () => {
  assert.equal(
    lastWords(
      [
        '\u001b[31mnpm error\u001b[0m code E401',
        'npm error 401 from https://someone:hunter2@registry.example/pkg',
        '//registry.example/:_authToken=abc123',
        'Authorization: Bearer abc.def',
        'password = swordfish',
        '//registry.example/:_password=c2VjcmV0',
        'client_secret=xyz and API_KEY: "k-123"',
        '{"password":"hunter2","user":"someone"}',
        'log at /home/someone/.npm/_logs/x.log',
        '',
      ].join('\r\n'),
      '/home/someone',
    ),
    [
      'npm error code E401',
      'npm error 401 from https://***@registry.example/pkg',
      '//registry.example/:_authToken=***',
      'Authorization: ***',
      'password = ***',
      '//registry.example/:_password=***',
      'client_secret=*** and API_KEY: "***"',
      '{"password":"***","user":"someone"}',
      'log at ~/.npm/_logs/x.log',
    ].join('\n'),
  );
  // The last twelve lines, and no more than a screen of them.
  const many = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n');
  assert.equal(lastWords(many, '').split('\n').length, 12);
  assert.equal(lastWords(many, '').split('\n')[0], 'line 28');
  assert.ok(lastWords('x'.repeat(5000), '').length <= 1500);
});

test('a missing CLI is installed by its installer, and then found', posix, async (t) => {
  const { home, env, agents } = await device(t);
  const source = await served(t, { '/codex.sh': installerScript('codex') });
  const told: Provider[][] = [];
  const setup = new ProviderSetup({
    agents,
    env,
    installers: { codex: from(source.url('/codex.sh'), { CODEX_NON_INTERACTIVE: '1' }) },
    changed: (list) => told.push(list),
  });
  assert.equal(setup.busy, false);
  // The hint is what a terminal would run, with what the installer is given.
  assert.deepEqual(one(await setup.list(), 'codex'), {
    id: 'codex',
    found: false,
    available: false,
    version: '',
    command: `curl -fsSL ${source.url('/codex.sh')} | CODEX_NON_INTERACTIVE=1 sh`,
  });

  const working = setup.install('codex');
  // While it runs, every window is shown it, and a second press is refused.
  assert.equal(setup.busy, true);
  assert.equal(one(await setup.list(), 'codex').task, 'install');
  await assert.rejects(setup.install('codex'), /作業中|being worked on/);
  await assert.rejects(setup.update('codex'), /作業中|being worked on/);
  assert.deepEqual(one(await working, 'codex'), {
    id: 'codex',
    found: true,
    available: true,
    version: '1.0.0',
    command: 'codex update',
  });
  assert.equal(setup.busy, false);
  assert.deepEqual(source.asked, ['/codex.sh']);
  assert.match(await readFile(path.join(home, '.local', 'bin', 'codex'), 'utf8'), /--version/);
  assert.equal((await readFile(path.join(home, 'codex.given'), 'utf8')).trim(), '1');
  // The other CLIs are as they were.
  assert.equal(one(await setup.list(), 'claude').found, false);
  // Told when it started and when it ended.
  await until(() => told.length >= 2);
  assert.deepEqual(
    told.map((list) => one(list, 'codex').task),
    ['install', undefined],
  );
  assert.equal(one(told.at(-1)!, 'codex').available, true);

  // A found CLI is left as it is: nothing is fetched again.
  await setup.install('codex');
  assert.deepEqual(source.asked, ['/codex.sh']);
});

test('each CLI is worked on apart from the others', posix, async (t) => {
  const { home, env, agents } = await device(t);
  const source = await served(t, {
    '/claude.sh': installerScript('claude'),
    // It waits to be let go on, so that which ends first is not a matter of speed.
    '/agy.sh': `#!/bin/sh\nwhile [ ! -e "$HOME/go" ]; do sleep 0.05; done\n${installerScript('agy').replace('#!/bin/sh\n', '')}`,
  });
  const setup = new ProviderSetup({
    agents,
    env,
    // The first is reached through a redirect, as a vendor's address may be.
    installers: { claude: from(source.url('/moved')), antigravity: from(source.url('/agy.sh')) },
  });
  const slow = setup.install('antigravity');
  const quick = await setup.install('claude');
  // The quick one is found while the slow one is still at work.
  assert.equal(one(quick, 'claude').available, true);
  assert.equal(one(quick, 'antigravity').task, 'install');
  assert.equal(setup.busy, true);
  await writeFile(path.join(home, 'go'), '');
  assert.equal(one(await slow, 'antigravity').available, true);
  assert.deepEqual(source.asked.sort(), ['/agy.sh', '/claude.sh', '/moved']);
});

test('a failed installer says so in its own words, and can be tried again', posix, async (t) => {
  const { env, agents } = await device(t);
  const source = await served(t, {
    '/fails.sh':
      '#!/bin/sh\nprintf "\\033[31mUnsupported system\\033[0m\\n" >&2\necho "Nothing was installed" >&2\nexit 3\n',
    '/nothing.sh': '#!/bin/sh\necho "All done"\n',
    '/empty.sh': '',
    '/page.sh': '<!DOCTYPE html>\n<html><body>Sign in to continue</body></html>\n',
  });
  const setup = (installer: Installer) =>
    new ProviderSetup({ agents, env, installers: { claude: installer } });

  await assert.rejects(setup(from(source.url('/fails.sh'))).install('claude'), (error: Error) => {
    const [advice, detail] = error.message.split('\n\n');
    assert.match(advice!, /Claude Code/);
    assert.match(advice!, /3/);
    // The tool's own words, without the colours a terminal would draw.
    assert.equal(detail, 'Unsupported system\nNothing was installed');
    return true;
  });
  // An installer that ends well without installing is told apart from one that worked.
  await assert.rejects(
    setup(from(source.url('/nothing.sh'))).install('claude'),
    /見つかりません|is not found/,
  );
  // Nothing to run: a missing script, an empty one, a page in its place, a server that is not there.
  for (const url of [
    source.url('/missing.sh'),
    source.url('/empty.sh'),
    source.url('/page.sh'),
    'http://127.0.0.1:1/x',
  ])
    await assert.rejects(
      setup(from(url)).install('claude'),
      /取得できません|could not be fetched/,
      url,
    );
  // After a failure the CLI can be tried again.
  const again = setup(from(source.url('/fails.sh')));
  await assert.rejects(again.install('claude'));
  assert.equal(one(await again.list(), 'claude').task, undefined);
  assert.equal(again.busy, false);
});

test(
  'on Windows the installer is run by PowerShell from the text irori fetched, and the CLI as cmd runs it',
  windows,
  async (t) => {
    const { home, env, agents } = await device(t);
    const source = await served(t, {
      '/codex.ps1': installerPowerShell('codex'),
      '/fails.ps1':
        "Write-Output 'Unsupported system'\r\n[Console]::Error.WriteLine('Nothing was installed')\r\nexit 3\r\n",
    });
    const powershell = (url: string, given?: Record<string, string>): Installer => ({
      url,
      shell: 'powershell',
      ...(given && { env: given }),
    });
    // As when irori was started from PowerShell 7, whose modules Windows PowerShell cannot load.
    const newer = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7');
    const setup = new ProviderSetup({
      agents,
      env: () => ({
        ...env(),
        PSModulePath: [path.join(newer, 'Modules'), process.env.PSModulePath]
          .filter(Boolean)
          .join(';'),
      }),
      installers: {
        codex: powershell(source.url('/codex.ps1'), { CODEX_NON_INTERACTIVE: '1' }),
        claude: powershell(source.url('/fails.ps1')),
      },
    });
    // The hint is what PowerShell would be given, with what the installer is given.
    assert.equal(
      one(await setup.list(), 'codex').command,
      `$env:CODEX_NON_INTERACTIVE='1'; irm ${source.url('/codex.ps1')} | iex`,
    );
    assert.deepEqual(one(await setup.install('codex'), 'codex'), {
      id: 'codex',
      found: true,
      available: true,
      version: '1.0.0',
      command: 'codex update',
      signedIn: false,
    });
    assert.equal((await readFile(path.join(home, 'codex.given'), 'utf8')).trim(), '1');
    assert.match((await readFile(path.join(home, 'codex.hash'), 'utf8')).trim(), /^[0-9A-F]{64}$/);
    // Its account, by how a `.cmd` ends: signed in, and out again.
    assert.equal(one(await setup.signIn('codex'), 'codex').signedIn, true);
    assert.equal(one(await setup.signOut('codex'), 'codex').signedIn, false);
    // A sign-in that waits is stopped by ending its launcher, found by its command line.
    await writeFile(path.join(home, 'wait'), '');
    const waiting = setup.signIn('codex');
    await new Promise((resolve) => setTimeout(resolve, 2000));
    assert.equal(one(await setup.list(), 'codex').task, 'signIn');
    const stopped = Date.now();
    await setup.stop('codex');
    assert.equal(one(await waiting, 'codex').signedIn, false);
    assert.ok(Date.now() - stopped < 20_000);
    await rm(path.join(home, 'wait'));
    // The CLI's own update, through a launcher that is a `.cmd` in a folder with a space.
    assert.match(home, / /);
    assert.equal(one(await setup.update('codex'), 'codex').version, '2.0.0');
    // A failed installer's code and its own words.
    await assert.rejects(setup.install('claude'), (error: Error) => {
      const [advice, detail] = error.message.split('\n\n');
      assert.match(advice!, /Claude Code/);
      assert.match(advice!, /3/);
      assert.match(detail!, /Unsupported system/);
      assert.match(detail!, /Nothing was installed/);
      return true;
    });
    assert.equal(setup.busy, false);
  },
);

test('a script is taken only over HTTPS all the way, and only so much of it', async () => {
  const refused = /取得できません|could not be fetched/;
  const source = 'https://vendor.example/install.sh';
  const asked: string[] = [];
  const setup = (answers: Record<string, () => Response | Promise<Response>>) =>
    new ProviderSetup({
      agents: async () => [],
      env: () => ({ PATH: '' }),
      fetch: (async (url: string | URL | Request, init?: RequestInit) => {
        asked.push(String(url));
        // Each hop is irori's to check.
        assert.equal(init?.redirect, 'manual');
        const answer = answers[String(url)];
        if (!answer) throw Error('unreachable');
        return answer();
      }) as typeof fetch,
      installers: { claude: { url: source, shell: 'sh' } },
    });
  const moved = (location: string) => () =>
    new Response(null, { status: 302, headers: { location } });
  const script = () => new Response('echo hi\n');

  // A hop that leaves HTTPS is not followed, even when the address after it is HTTPS again.
  await assert.rejects(
    setup({
      [source]: moved('http://mirror.example/install.sh'),
      'http://mirror.example/install.sh': moved('https://elsewhere.example/x.sh'),
      'https://elsewhere.example/x.sh': script,
    }).install('claude'),
    refused,
  );
  assert.deepEqual(asked, [source]);
  // Nor an address that carries a user and a password, nor a chain without end.
  await assert.rejects(
    setup({ [source]: moved('https://user:secret@vendor.example/x.sh') }).install('claude'),
    refused,
  );
  await assert.rejects(setup({ [source]: moved(source) }).install('claude'), refused);
  // Nor a redirect to what is no address.
  await assert.rejects(setup({ [source]: moved('https://') }).install('claude'), refused);
  // A page in place of the script.
  await assert.rejects(
    setup({
      [source]: () => new Response('<p>Blocked</p>', { headers: { 'content-type': 'text/html' } }),
    }).install('claude'),
    refused,
  );
  // More than a script's size, with no length said beforehand, is not read to its end.
  let sent = 0;
  const endless = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          sent += 64 * 1024;
          controller.enqueue(new Uint8Array(64 * 1024).fill(35));
        },
      }),
    );
  await assert.rejects(setup({ [source]: endless }).install('claude'), refused);
  assert.ok(sent <= 2 * 1024 * 1024, `read ${sent} bytes`);
  // An answer that breaks off partway.
  const broken = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('echo'));
          controller.error(Error('socket hang up'));
        },
      }),
    );
  await assert.rejects(setup({ [source]: broken }).install('claude'), refused);
});

test('a found CLI is updated by its own update', posix, async (t) => {
  const { home, env, agents } = await device(t);
  await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
  await writeFile(path.join(home, '.local', 'bin', 'claude'), standIn('claude'), { mode: 0o755 });
  await writeFile(path.join(home, 'claude.version'), '1.0.0\n');
  const setup = new ProviderSetup({ agents, env });
  assert.deepEqual(one(await setup.list(), 'claude'), {
    id: 'claude',
    found: true,
    available: true,
    version: '1.0.0',
    command: 'claude update',
  });
  assert.equal(one(await setup.update('claude'), 'claude').version, '2.0.0');
  // A CLI that is not found has nothing to update.
  await assert.rejects(setup.update('codex'), /見つかりません|is not found/);
  // Its failure is the CLI's own.
  await writeFile(
    path.join(home, '.local', 'bin', 'claude'),
    '#!/bin/sh\necho "No write access to the installation" >&2\nexit 1\n',
  );
  await assert.rejects(setup.update('claude'), /No write access to the installation/);
});

test(
  'a CLI that is there but does not start is found, and offered its update',
  posix,
  async (t) => {
    const { home, env, agents } = await device(t);
    const source = await served(t, { '/claude.sh': installerScript('claude') });
    await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
    const file = path.join(home, '.local', 'bin', 'claude');
    // It fails when asked its version, and its update repairs it.
    await writeFile(
      file,
      `#!/bin/sh\nif [ "$1" = update ]; then cp "$HOME/repaired" "$0"; exit 0; fi\necho "cannot start" >&2\nexit 1\n`,
      { mode: 0o755 },
    );
    await writeFile(path.join(home, 'repaired'), standIn('claude'), { mode: 0o755 });
    await writeFile(path.join(home, 'claude.version'), '1.0.0\n');
    const setup = new ProviderSetup({
      agents,
      env,
      installers: { claude: from(source.url('/claude.sh')) },
    });
    assert.deepEqual(one(await setup.list(), 'claude'), {
      id: 'claude',
      found: true,
      available: false,
      version: '',
      command: 'claude update',
    });
    // Its installer is not run over it.
    await setup.install('claude');
    assert.deepEqual(source.asked, []);
    const after = one(await setup.update('claude'), 'claude');
    assert.equal(after.available, true);
    assert.equal(after.version, '1.0.0');
  },
);

test('a CLI where the person may change nothing offers no update', posix, async (t) => {
  // Root may change any folder, so there is nothing to tell apart.
  if (process.getuid?.() === 0) return t.skip('runs as root');
  const { base, bin, env } = await device(t);
  const kept = path.join(base, 'system');
  await mkdir(kept);
  await writeFile(path.join(kept, 'claude'), standIn('claude'), { mode: 0o755 });
  await symlink(path.join(kept, 'claude'), path.join(bin, 'claude'));
  await chmod(kept, 0o555);
  try {
    const setup = new ProviderSetup({
      agents: async () => [{ id: 'claude', version: '1.0.0', available: true, detail: '' }],
      env,
    });
    assert.deepEqual(await setup.list(), [
      { id: 'claude', found: true, available: true, version: '1.0.0' },
    ]);
    await assert.rejects(setup.update('claude'), /入れた方法|the way it was installed/);
  } finally {
    // The folder is removed with the rest once it can be changed again.
    await chmod(kept, 0o755);
  }
});

test('a CLI npm installed is updated by npm, into its own prefix', posix, async (t) => {
  const { base, home, bin, env, agents } = await device(t);
  const prefix = path.join(base, 'node');
  const pack = path.join(prefix, 'lib', 'node_modules', '@openai', 'codex', 'bin');
  await mkdir(pack, { recursive: true });
  await mkdir(path.join(prefix, 'bin'));
  await writeFile(path.join(pack, 'codex.js'), standIn('codex'), { mode: 0o755 });
  await writeFile(path.join(home, 'codex.version'), '1.0.0\n');
  await symlink(path.join(pack, 'codex.js'), path.join(bin, 'codex'));
  const setup = new ProviderSetup({ agents, env });
  // The folder's name holds a space: it is quoted as a terminal takes it.
  assert.match(prefix, / /);
  const command = `npm install -g --prefix "${prefix}" @openai/codex@latest`;
  assert.equal(one(await setup.list(), 'codex').command, command);
  // Without npm there is nothing to run it with.
  await assert.rejects(setup.update('codex'), /npm/);
  // A stand-in npm that writes down what it was asked.
  const asked = path.join(base, 'npm asked');
  await writeFile(
    path.join(bin, 'npm'),
    `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(asked)}\necho "2.0.0" > "$HOME/codex.version"\n`,
  );
  await chmod(path.join(bin, 'npm'), 0o755);
  assert.equal(one(await setup.update('codex'), 'codex').version, '2.0.0');
  assert.deepEqual((await readFile(asked, 'utf8')).trim().split('\n'), [
    'install',
    '-g',
    '--prefix',
    prefix,
    '@openai/codex@latest',
  ]);
});

test(
  'an installer that does not end is stopped before the CLI can be tried again',
  posix,
  async (t) => {
    const { home, env, agents } = await device(t);
    const source = await served(t, {
      '/hangs.sh': '#!/bin/sh\necho $$ > "$HOME/pid"\nsleep 600 &\necho $! > "$HOME/child"\nwait\n',
    });
    const setup = new ProviderSetup({
      agents,
      env,
      installers: { claude: from(source.url('/hangs.sh')) },
      // Long enough for the script to have said who it is, on any runner.
      timeout: 3000,
    });
    await assert.rejects(setup.install('claude'), /時間内|in time/);
    // The script and what it started are gone by the time the failure is told.
    for (const name of ['pid', 'child'])
      assert.equal(gone(Number(await readFile(path.join(home, name), 'utf8'))), true, name);
    assert.equal(one(await setup.list(), 'claude').task, undefined);
    assert.equal(setup.busy, false);
  },
);

test(
  'a program that leaves something running with its output open has still ended',
  posix,
  async (t) => {
    const { home, env, agents } = await device(t);
    await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
    // Its update starts a helper that outlives it and keeps its output.
    await writeFile(
      path.join(home, '.local', 'bin', 'agy'),
      `#!/bin/sh\nif [ "$1" = update ]; then (sleep 30; echo late) & echo $! > "$HOME/helper"; echo "updated"; exit 0; fi\necho 1.0.0\n`,
      { mode: 0o755 },
    );
    const setup = new ProviderSetup({ agents, env, timeout: 20_000 });
    const start = Date.now();
    assert.equal(one(await setup.update('antigravity'), 'antigravity').available, true);
    assert.ok(Date.now() - start < 10_000, 'the update was told as ended once the CLI ended');
    process.kill(Number(await readFile(path.join(home, 'helper'), 'utf8')), 'SIGKILL');
  },
);

test(
  'the version is asked again after an update that left the launcher as it was',
  posix,
  async (t) => {
    const { home, bin } = await device(t);
    // The real version check, which keeps an answer while the file it found is unchanged.
    const before = { HOME: process.env.HOME, PATH: process.env.PATH };
    process.env.HOME = home;
    process.env.PATH = [bin, '/usr/bin', '/bin'].join(':');
    t.after(() => Object.assign(process.env, before));
    // A launcher that stays the same file across versions, as a version manager's is.
    await writeFile(path.join(bin, 'agy'), standIn('agy'), { mode: 0o755 });
    await writeFile(path.join(home, 'agy.version'), '1.0.0\n');
    const setup = new ProviderSetup({
      agents: async () => [
        { id: 'antigravity', version: await version('agy'), available: true, detail: '' },
      ],
    });
    assert.equal(one(await setup.list(), 'antigravity').version, '1.0.0');
    assert.equal(one(await setup.update('antigravity'), 'antigravity').version, '2.0.0');
  },
);

test('a CLI slow to start right after its update is asked once more', posix, async (t) => {
  const { home, env } = await device(t);
  await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
  await writeFile(
    path.join(home, '.local', 'bin', 'claude'),
    `#!/bin/sh\n[ "$1" = update ] || exit 64\ntouch "$HOME/updated"\n`,
    { mode: 0o755 },
  );
  // After the update it does not answer the two that ask together, and answers the next.
  let unanswered = 0;
  const told: Provider[][] = [];
  const setup = new ProviderSetup({
    env,
    agents: async () => {
      const slow = existsSync(path.join(home, 'updated')) && unanswered++ < 2;
      return [
        slow
          ? { id: 'claude', version: '', available: false, detail: 'CLI version check timed out' }
          : { id: 'claude', version: unanswered ? '2.0.0' : '1.0.0', available: true, detail: '' },
      ];
    },
    changed: (list) => told.push(list),
  });
  assert.equal(one(await setup.list(), 'claude').version, '1.0.0');
  assert.deepEqual(one(await setup.update('claude'), 'claude'), {
    id: 'claude',
    found: true,
    available: true,
    version: '2.0.0',
    command: 'claude update',
  });
  // The windows are told what it answered in the end.
  await until(() => one(told.at(-1)!, 'claude').available);
  assert.equal(one(told.at(-1)!, 'claude').version, '2.0.0');
});

/**
 * A stand-in CLI with an account, under the commands its vendor names: signed in while
 * a file is there. Its sign-in prints what a vendor's would, keeps what it is given as
 * input and notes whether that was closed on it, waits while `wait` is there, fails
 * when `refuse` is, and ends well having signed nobody in when `forget` is. With `wrap`
 * it runs itself once more under itself, as an npm launcher runs its program; with
 * `browser` it leaves a program of another name running, as a browser opened for the
 * person; with `polite` it ends well when it is asked to stop, and with `stubborn` it
 * does not end for the asking. One that takes several accounts keeps each in the folder
 * its vendor's variable names, which must be there, and notes where it signed out; its
 * sign-out waits while `leaving` is there.
 */
const withAccount = (id: AgentId) => {
  const name = agentCommand(id);
  const { signIn, signOut, status } = accountCommands[id];
  const folder = takesAccounts(id) ? `$${accountFolderVariables[id]}` : '';
  return `#!/bin/sh
account="$HOME/${name}.account"
folder="${folder}"
if [ -n "$folder" ]; then [ -d "$folder" ] || exit 9; account="$folder/account"; fi
case "$*" in
  --version) echo 1.0.0 ;;
  "${status.join(' ')}") echo x >> "$HOME/${name}.asked"; echo "someone@example.test"
    [ -e "$HOME/${name}.hang" ] && sleep 30
    [ -e "$HOME/${name}.unknown" ] && exit 3
    [ -e "$account" ] ;;
  "${signIn.join(' ')}")
    if [ -e "$HOME/wrap" ] && [ -z "$INNER" ]; then
      echo $$ > "$HOME/${name}.outer"; INNER=1 "$0" "$@"; exit $?
    fi
    echo "Paste this code: secret-code-123"; echo $$ > "$HOME/${name}.pid"
    exec 3<&0; (cat <&3 > "$HOME/${name}.stdin"; touch "$HOME/${name}.eof") &
    [ -e "$HOME/browser" ] && { sleep 600 & echo $! > "$HOME/${name}.browser"; }
    [ -e "$HOME/polite" ] && trap 'exit 0' TERM
    [ -e "$HOME/stubborn" ] && trap '' TERM
    [ -e "$HOME/refuse" ] && { echo "Port 1455 is in use" >&2; exit 7; }
    while [ -e "$HOME/wait" ]; do sleep 0.05; done
    if [ -e "$HOME/${name}.eof" ]; then echo closed; else echo open; fi > "$HOME/${name}.input"
    [ -e "$HOME/forget" ] || touch "$account" ;;
  "${signOut.join(' ')}") echo "$folder" >> "$HOME/${name}.signedout"
    while [ -e "$HOME/leaving" ]; do sleep 0.05; done
    [ -e "$HOME/${name}.keeps" ] && exit 5
    rm -f "$account" ;;
  *) exit 64 ;;
esac
`;
};
/** A device with the three stand-in CLIs that have an account. */
async function accounts(t: TestContext) {
  const made = await device(t);
  await mkdir(path.join(made.home, '.local', 'bin'), { recursive: true });
  for (const id of agentIds)
    await writeFile(path.join(made.home, '.local', 'bin', agentCommand(id)), withAccount(id), {
      mode: 0o755,
    });
  /** How many times a CLI was asked its status. */
  const asked = async (name: string) =>
    (await readFile(path.join(made.home, `${name}.asked`), 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean).length;
  return { ...made, asked };
}

test('each CLI says whether an account is signed in, by how its status ends', posix, async (t) => {
  const { home, env, agents, asked } = await accounts(t);
  await writeFile(path.join(home, 'claude.account'), '');
  await writeFile(path.join(home, 'agy.unknown'), '');
  const setup = new ProviderSetup({ agents, env });
  const first = await setup.list();
  assert.equal(one(first, 'claude').signedIn, true);
  assert.equal(one(first, 'codex').signedIn, false);
  // An answer that is neither is none: nothing is said of the account.
  assert.equal('signedIn' in one(first, 'antigravity'), false);
  // What a status prints names the account, and is no part of what irori keeps.
  assert.doesNotMatch(JSON.stringify(first), /example\.test/);
  // The answer is kept for a while, and asked for again when the settings open.
  await setup.list();
  assert.equal(await asked('claude'), 1);
  assert.equal(await asked('codex'), 1);
  // One that gave none is asked again each time.
  assert.equal(await asked('agy'), 2);
  await rm(path.join(home, 'claude.account'));
  assert.equal(one(await setup.list(), 'claude').signedIn, true);
  assert.equal(one(await setup.list(true), 'claude').signedIn, false);
  assert.equal(await asked('claude'), 2);
  // One that was waited for to the end is not waited for with every list, only when
  // the settings open.
  await writeFile(path.join(home, 'codex.hang'), '');
  const hurried = new ProviderSetup({ agents, env, statusTimeout: 400 });
  const before = await asked('codex');
  assert.equal('signedIn' in one(await hurried.list(), 'codex'), false);
  const began = Date.now();
  assert.equal('signedIn' in one(await hurried.list(), 'codex'), false);
  assert.ok(Date.now() - began < 300);
  assert.equal(await asked('codex'), before + 1);
  await hurried.list(true);
  assert.equal(await asked('codex'), before + 2);
});

test(
  'signing in starts the CLI’s own sign-in, reads nothing of it and writes nothing to it',
  posix,
  async (t) => {
    const { home, env, agents } = await accounts(t);
    await writeFile(path.join(home, 'wait'), '');
    const told: Provider[][] = [];
    const setup = new ProviderSetup({ agents, env, changed: (list) => told.push(list) });
    assert.equal(one(await setup.list(), 'codex').signedIn, false);
    const signing = setup.signIn('codex');
    // It waits for the person: shown as in progress, and no reason to hold irori open.
    assert.equal(one(await setup.list(), 'codex').task, 'signIn');
    assert.equal(setup.busy, false);
    await assert.rejects(setup.signOut('codex'), /作業中|being worked on/);
    await until(() => existsSync(path.join(home, 'codex.pid')));
    // Long enough for a closed input to have been noticed.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await rm(path.join(home, 'wait'));
    assert.deepEqual(one(await signing, 'codex'), {
      id: 'codex',
      found: true,
      available: true,
      version: '1.0.0',
      command: 'codex update',
      signedIn: true,
    });
    // Its input stayed open and unwritten: closed, a CLI may take that as its answer.
    assert.equal((await readFile(path.join(home, 'codex.input'), 'utf8')).trim(), 'open');
    assert.equal(await readFile(path.join(home, 'codex.stdin'), 'utf8'), '');
    // What such a command prints has nowhere in irori to arrive.
    const unread = launch(
      path.join(home, '.local', 'bin', 'codex'),
      ['--version'],
      home,
      env(),
      'unread',
    );
    assert.equal(unread.stdout, null);
    assert.equal(unread.stderr, null);
    assert.notEqual(unread.stdin, null);
    unread.stdin!.end();
    await new Promise((resolve) => unread.once('exit', resolve));
    await until(() => one(told.at(-1)!, 'codex').signedIn === true);
    assert.equal(
      told.some((list) => one(list, 'codex').task === 'signIn'),
      true,
    );
    assert.doesNotMatch(JSON.stringify(told), /secret-code/);
  },
);

test('a sign-in that fails says so without what the CLI printed', posix, async (t) => {
  const { home, env, agents } = await accounts(t);
  const setup = new ProviderSetup({ agents, env });
  await writeFile(path.join(home, 'refuse'), '');
  for (const id of agentIds)
    await assert.rejects(setup.signIn(id), (error: Error) => {
      const [advice, detail] = error.message.split('\n\n');
      assert.match(advice!, /7/);
      // The command to see it with, in place of the CLI's words.
      assert.equal(detail, accountCommandLine(id, 'signIn'));
      assert.doesNotMatch(error.message, /secret-code|1455/);
      return true;
    });
  assert.equal(accountCommandLine('claude', 'signIn'), 'claude auth login');
  assert.equal(accountCommandLine('antigravity', 'signOut'), 'agy logout');
  // One that ends well with nobody signed in is not called done.
  await rm(path.join(home, 'refuse'));
  await writeFile(path.join(home, 'forget'), '');
  await assert.rejects(setup.signIn('claude'), /完了しませんでした|was not completed/);
  assert.equal(one(await setup.list(), 'claude').signedIn, false);
  assert.equal(one(await setup.list(), 'claude').task, undefined);
  // Only the CLI's word that nobody is signed in says so: one that gives no answer
  // afterwards is not called a failure, and nothing is said of its account.
  await writeFile(path.join(home, 'agy.unknown'), '');
  assert.equal('signedIn' in one(await setup.signIn('antigravity'), 'antigravity'), false);
  // A CLI that is not there has nothing to sign in to.
  await rm(path.join(home, '.local', 'bin', 'codex'));
  await assert.rejects(setup.signIn('codex'), /見つかりません|is not found/);
  await assert.rejects(setup.signOut('codex'), /見つかりません|is not found/);
});

test(
  'the person stops a sign-in that waits, and one left alone is stopped in time',
  posix,
  async (t) => {
    const { home, env, agents } = await accounts(t);
    await writeFile(path.join(home, 'wait'), '');
    const setup = new ProviderSetup({ agents, env });
    const signing = setup.signIn('antigravity');
    await until(() => existsSync(path.join(home, 'agy.pid')));
    const pid = Number(await readFile(path.join(home, 'agy.pid'), 'utf8'));
    assert.equal(gone(pid), false);
    // Stopped: nothing failed, nobody is signed in, and the CLI's sign-in is gone.
    const after = await setup.stop('antigravity');
    assert.equal(gone(pid), true);
    assert.equal(one(await signing, 'antigravity').signedIn, false);
    assert.equal(one(after, 'antigravity').signedIn, false);
    assert.equal(one(await setup.list(), 'antigravity').task, undefined);
    // With no sign-in to stop, nothing happens.
    assert.equal((await setup.stop('claude')).length, agentIds.length);
    // Left alone, it is stopped when its time is over.
    const brief = new ProviderSetup({ agents, env, signInTimeout: 1500 });
    await assert.rejects(brief.signIn('codex'), /時間内|in time/);
    assert.equal(gone(Number(await readFile(path.join(home, 'codex.pid'), 'utf8'))), true);
    assert.equal(one(await brief.list(), 'codex').task, undefined);
  },
);

/** What a note of the stand-in holds, once it has been written. */
const noted = async (home: string, name: string) => {
  const file = path.join(home, name);
  await until(() => existsSync(file) && readFileSync(file, 'utf8').trim().length > 0);
  return Number(readFileSync(file, 'utf8'));
};

test(
  'a stopped sign-in ends the CLI and the program its launcher runs, and leaves what it opened',
  posix,
  async (t) => {
    const { home, env, agents } = await accounts(t);
    for (const name of ['wait', 'wrap', 'browser']) await writeFile(path.join(home, name), '');
    const browsers: number[] = [];
    t.after(() => {
      for (const pid of browsers)
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // Ended already.
        }
    });
    const patient = new ProviderSetup({ agents, env });
    // Given up by the person: the launcher and its CLI end, the browser stays.
    const signing = patient.signIn('codex');
    browsers.push(await noted(home, 'codex.browser'));
    const [outer, inner] = [await noted(home, 'codex.outer'), await noted(home, 'codex.pid')];
    assert.notEqual(outer, inner);
    await patient.stop('codex');
    await signing;
    assert.equal(gone(outer), true);
    assert.equal(gone(inner), true);
    assert.equal(gone(browsers[0]!), false);
    // Left alone until its time is over: the same.
    const brief = new ProviderSetup({ agents, env, signInTimeout: 1500 });
    await assert.rejects(brief.signIn('claude'), /時間内|in time/);
    browsers.push(await noted(home, 'claude.browser'));
    assert.equal(gone(await noted(home, 'claude.pid')), true);
    assert.equal(gone(browsers[1]!), false);
    // irori quits while one waits: the same.
    const waiting = patient.signIn('antigravity');
    browsers.push(await noted(home, 'agy.browser'));
    const pid = await noted(home, 'agy.pid');
    await patient.close();
    await waiting;
    assert.equal(gone(pid), true);
    assert.equal(gone(browsers[2]!), false);
    // A launcher ends at once and its CLI does not end for the asking: it is killed.
    await rm(path.join(home, 'browser'));
    await rm(path.join(home, 'claude.pid'));
    await writeFile(path.join(home, 'stubborn'), '');
    const stubborn = patient.signIn('claude');
    const kept = await noted(home, 'claude.pid');
    // Pressed again, and irori quitting just after, wait for the same stopping.
    void patient.stop('claude');
    await patient.close();
    assert.equal(gone(kept), true);
    await stubborn;
    await rm(path.join(home, 'stubborn'));
    // A CLI that ends well when it is stopped has not failed either.
    await rm(path.join(home, 'wrap'));
    await rm(path.join(home, 'codex.pid'));
    await writeFile(path.join(home, 'polite'), '');
    const polite = patient.signIn('codex');
    await noted(home, 'codex.pid');
    await patient.stop('codex');
    assert.equal(one(await polite, 'codex').signedIn, false);
  },
);

test('the processes of a sign-in are told from what it opened by their arguments', () => {
  const windows = parseCommands(
    [
      '100 4 C:\\Windows\\system32\\cmd.exe /d /s /c "codex.cmd login"',
      '101 100 "C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\a b\\npm\\node_modules\\@openai\\codex\\bin\\codex.js" login',
      '102 101 C:\\Users\\a b\\npm\\node_modules\\@openai\\codex\\vendor\\codex.exe login ',
      '103 102 "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --single-argument https://auth.example/login',
      '104 103 "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --type=renderer',
      '105 4 codex.exe login',
      // Windows shows no command line of some: they keep their place in the tree.
      '106 100 ',
      '107 106',
      '108 107 codex.exe login',
    ].join('\r\n'),
  );
  assert.equal(windows.length, 9);
  // The launcher's node and the program it runs; not the browser, nor another sign-in.
  assert.deepEqual(sameCommandUnder(100, ['login'], windows), [101, 102, 108]);
  const posix = parseCommands(
    [
      '  200     1 node /home/a b/.npm/bin/claude auth login',
      '  201   200 /home/a b/.npm/lib/claude-code/bin/claude.exe auth login',
      '  202   201 xdg-open https://claude.example/oauth/authorize?next=auth/login',
      '  203   202 /usr/lib/firefox/firefox https://claude.example/oauth/authorize',
      '  204   201 /bin/sh -c sleep 1',
    ].join('\n'),
  );
  assert.deepEqual(sameCommandUnder(200, ['auth', 'login'], posix), [201]);
  assert.deepEqual(sameCommandUnder(200, ['login'], []), []);
});

test('a list that took longer to make is not told after a later one', posix, async (t) => {
  const { home, env, agents } = await accounts(t);
  await writeFile(path.join(home, 'refuse'), '');
  let release: (() => void) | undefined;
  let lists = 0;
  const told: Provider[][] = [];
  const setup = new ProviderSetup({
    env,
    // The first list is slow to make, as while a CLI is slow to answer.
    agents: async () => {
      if (lists++ === 0) await new Promise<void>((resolve) => (release = resolve));
      return agents();
    },
    changed: (list) => told.push(list),
  });
  // The sign-in fails at once: its end is told before the list that says it began is made.
  await assert.rejects(setup.signIn('codex'));
  await until(() => told.length > 0);
  release!();
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(told.length, 1);
  assert.equal(one(told[0]!, 'codex').task, undefined);
});

test(
  'signing out runs the CLI’s own sign-out, and waits for a run of the CLI',
  posix,
  async (t) => {
    const { home, env, agents } = await accounts(t);
    await writeFile(path.join(home, 'claude.account'), '');
    let running = true;
    const setup = new ProviderSetup({ agents, env, running: (id) => id === 'claude' && running });
    assert.equal(one(await setup.list(), 'claude').signedIn, true);
    await assert.rejects(setup.signOut('claude'), /実行中|is running/);
    assert.equal(one(await setup.list(), 'claude').signedIn, true);
    running = false;
    assert.equal(one(await setup.signOut('claude'), 'claude').signedIn, false);
    assert.equal(existsSync(path.join(home, 'claude.account')), false);
  },
);

test(
  'a further account is signed in to and out of in its own folder, apart from the CLI’s own',
  posix,
  async (t) => {
    const { base, home, env, agents } = await accounts(t);
    const store = new CliAccounts(path.join(base, 'data'));
    const told: Provider[][] = [];
    const using = new Set<string>();
    const setup = new ProviderSetup({
      agents,
      env,
      accounts: store,
      changed: (list) => told.push(list),
      running: (id, account) => using.has(`${id}:${account ?? ''}`),
    });
    // A CLI with its own account alone says nothing of further ones.
    assert.equal('accounts' in one(await setup.list(), 'codex'), false);
    assert.deepEqual(await setup.accountNames(), {});
    const added = one(await setup.addAccount('codex', 'Work'), 'codex');
    const work = added.accounts![0].id;
    const folder = store.folder(work);
    // Named by the person, and asked its status in its own folder: nobody is signed in there.
    assert.deepEqual(added.accounts, [{ id: work, name: 'Work', signedIn: false }]);
    assert.equal('accounts' in one(await setup.list(), 'claude'), false);
    assert.deepEqual(await setup.accountNames(), { codex: [{ id: work, name: 'Work' }] });
    await until(() => !!told.at(-1) && !!one(told.at(-1)!, 'codex').accounts);

    // The CLI's own sign-in leaves the further account as it was.
    const own = one(await setup.signIn('codex'), 'codex');
    assert.equal(own.signedIn, true);
    assert.equal(own.accounts![0].signedIn, false);
    assert.equal(existsSync(path.join(home, 'codex.account')), true);
    assert.equal(existsSync(path.join(folder, 'account')), false);

    // The further one's is the CLI's own sign-in, started with its folder named.
    await rm(path.join(home, 'codex.pid'));
    await writeFile(path.join(home, 'wait'), '');
    const signing = setup.signIn('codex', work);
    const during = one(await setup.list(), 'codex');
    assert.equal(during.task, 'signIn');
    assert.equal(during.taskAccount, work);
    // One thing at a time for a CLI, whichever of its accounts it is about.
    await assert.rejects(setup.signOut('codex'), /作業中|being worked on/);
    await until(() => existsSync(path.join(home, 'codex.pid')));
    await rm(path.join(home, 'wait'));
    const signed = one(await signing, 'codex');
    assert.equal(signed.signedIn, true);
    assert.deepEqual(signed.accounts, [{ id: work, name: 'Work', signedIn: true }]);
    assert.equal('taskAccount' in signed, false);
    assert.equal(existsSync(path.join(folder, 'account')), true);
    // irori wrote nothing of its own beside what the CLI keeps there.
    assert.deepEqual(await readdir(folder), ['account']);

    // Signing out of one leaves the other, and waits for a run with that account alone.
    using.add(`codex:${work}`);
    await assert.rejects(setup.signOut('codex', work), /実行中|is running/);
    const out = one(await setup.signOut('codex'), 'codex');
    assert.equal(out.signedIn, false);
    assert.equal(out.accounts![0].signedIn, true);
    await assert.rejects(setup.removeAccount('codex', work), /実行中|is running/);
    assert.equal(existsSync(folder), true);
    using.clear();

    // A name is the person's to change; irori reads none from the CLI.
    assert.deepEqual(one(await setup.renameAccount('codex', work, '仕事'), 'codex').accounts, [
      { id: work, name: '仕事', signedIn: true },
    ]);
    assert.doesNotMatch(JSON.stringify(told), /example\.test|secret-code/);

    // Removed: the CLI signs it out where it can, and the folder goes with what it kept.
    const removed = one(await setup.removeAccount('codex', work), 'codex');
    assert.equal('accounts' in removed, false);
    assert.equal(existsSync(folder), false);
    assert.deepEqual(
      (await readFile(path.join(home, 'codex.signedout'), 'utf8')).split('\n').slice(0, -1),
      ['', folder],
    );
    await assert.rejects(setup.signIn('codex', work), /もうありません|no longer/);
    await assert.rejects(setup.signOut('codex', work), /もうありません|no longer/);
    // The Antigravity CLI has one account.
    await assert.rejects(setup.addAccount('antigravity', 'Work'), /1 つ|one account/);
    // An account goes with its folder though its CLI would not sign it out, or is gone.
    const kept = one(await setup.addAccount('claude', 'Kept'), 'claude').accounts![0].id;
    await writeFile(path.join(home, 'claude.keeps'), '');
    assert.equal('accounts' in one(await setup.removeAccount('claude', kept), 'claude'), false);
    assert.equal(existsSync(store.folder(kept)), false);
    const lone = one(await setup.addAccount('claude', 'Lone'), 'claude').accounts![0].id;
    await rm(path.join(home, '.local', 'bin', 'claude'));
    assert.equal('accounts' in one(await setup.removeAccount('claude', lone), 'claude'), false);
    assert.equal(existsSync(store.folder(lone)), false);
    // A device that keeps none, as a vault's SSH host, adds none.
    await assert.rejects(
      new ProviderSetup({ agents, env }).addAccount('codex', 'Work'),
      /追加できません|cannot be added/,
    );
  },
);

test(
  'a list that took longer to make than one asked for after it is not told over it',
  posix,
  async (t) => {
    const { base, home, env, agents } = await accounts(t);
    const store = new CliAccounts(path.join(base, 'data'));
    const told: Provider[][] = [];
    const setup = new ProviderSetup({
      agents,
      env,
      accounts: store,
      statusTimeout: 1500,
      changed: (list) => told.push(list),
    });
    const names = (list: Provider[]) =>
      (one(list, 'codex').accounts ?? []).map((account) => account.name);
    const first = one(await setup.addAccount('codex', 'First'), 'codex').accounts![0].id;
    const askedNow = () =>
      existsSync(path.join(home, 'codex.asked'))
        ? readFileSync(path.join(home, 'codex.asked'), 'utf8').split('\n').filter(Boolean).length
        : 0;
    // The CLI is slow to say whether the next account is signed in: the list made for
    // adding it waits for that.
    await writeFile(path.join(home, 'codex.hang'), '');
    const before = askedNow();
    const adding = setup.addAccount('codex', 'Second');
    await until(() => askedNow() > before);
    await rm(path.join(home, 'codex.hang'));
    // Meanwhile the first account is removed, and every window is told so.
    await setup.removeAccount('codex', first);
    await until(() => told.length > 0 && names(told.at(-1)!).join() === 'Second');
    // The slower list answers the one that asked, and is not told to the windows after
    // what is newer: the removed account does not come back in them.
    assert.deepEqual(names(await adding), ['First', 'Second']);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(names(told.at(-1)!), ['Second']);
  },
);

test(
  'an account is held while it is signed out of or removed, and what changed is told',
  posix,
  async (t) => {
    const { base, home, env, agents } = await accounts(t);
    // Whether the account was still held once its folder had gone.
    let heldAsRemoved: boolean | undefined;
    const store = new (class extends CliAccounts {
      override async remove(agent: AgentId, id: string) {
        await super.remove(agent, id);
        heldAsRemoved = setup.holds(agent, id) && !existsSync(this.folder(id));
      }
    })(path.join(base, 'data'));
    const changed: string[] = [];
    let running = false;
    const setup: ProviderSetup = new ProviderSetup({
      agents,
      env,
      accounts: store,
      running: () => running,
      accountChanged: (id, account) => changed.push(`${id}:${account ?? ''}`),
    });
    const work = one(await setup.addAccount('codex', 'Work'), 'codex').accounts![0].id;
    const folder = store.folder(work);
    // Signed in to: what was read of the CLI for the account is read again.
    await setup.signIn('codex', work);
    assert.deepEqual(changed, [`codex:${work}`]);
    const signedOut = () =>
      existsSync(path.join(home, 'codex.signedout'))
        ? readFileSync(path.join(home, 'codex.signedout'), 'utf8').split('\n').slice(0, -1)
        : [];

    // While the CLI signs the account out, no run starts with it; its others are free.
    await writeFile(path.join(home, 'leaving'), '');
    const leaving = setup.signOut('codex', work);
    await until(() => signedOut().length === 1);
    assert.equal(setup.holds('codex', work), true);
    assert.equal(setup.holds('codex'), false);
    assert.equal(setup.holds('claude', work), false);
    await rm(path.join(home, 'leaving'));
    assert.equal(one(await leaving, 'codex').accounts![0].signedIn, false);
    assert.equal(setup.holds('codex', work), false);
    assert.deepEqual(changed, [`codex:${work}`, `codex:${work}`]);

    // Refused for a run in progress, it is not held: the run goes on.
    running = true;
    await assert.rejects(setup.signOut('codex', work), /実行中|is running/);
    await assert.rejects(setup.removeAccount('codex', work), /実行中|is running/);
    assert.equal(setup.holds('codex', work), false);
    assert.equal(existsSync(folder), true);
    running = false;

    // Removed: held until its folder is gone, so no run is started in a folder being removed.
    await writeFile(path.join(home, 'leaving'), '');
    const removing = setup.removeAccount('codex', work);
    await until(() => signedOut().length === 2);
    assert.equal(setup.holds('codex', work), true);
    assert.equal(existsSync(folder), true);
    await rm(path.join(home, 'leaving'));
    assert.equal('accounts' in one(await removing, 'codex'), false);
    assert.equal(heldAsRemoved, true);
    assert.equal(setup.holds('codex', work), false);
    assert.equal(existsSync(folder), false);
    assert.equal(changed.length, 3);
    // The CLI's own account is held the same way.
    await setup.signIn('codex');
    await writeFile(path.join(home, 'leaving'), '');
    const own = setup.signOut('codex');
    await until(() => signedOut().length === 3);
    assert.equal(setup.holds('codex'), true);
    await rm(path.join(home, 'leaving'));
    await own;
    assert.equal(setup.holds('codex'), false);
    assert.deepEqual(changed.slice(3), ['codex:', 'codex:']);
  },
);

test(
  'a list of accounts that cannot be read leaves the CLIs listed and worked on as before',
  posix,
  async (t) => {
    const { base, env, agents } = await accounts(t);
    const store = new CliAccounts(path.join(base, 'data'));
    const setup = new ProviderSetup({ agents, env, accounts: store });
    const kept = one(await setup.addAccount('claude', 'Kept'), 'claude').accounts![0].id;
    const file = path.join(base, 'data', 'cli-accounts.json');
    await writeFile(file, '{"schemaVersion":2}');
    // Every CLI is still there, without the accounts that cannot be told.
    const list = await setup.list(true);
    assert.deepEqual(
      list.map((cli) => [cli.id, cli.available, 'accounts' in cli]),
      agentIds.map((id) => [id, true, false]),
    );
    // Said as unread, which is not none: a window keeps the accounts it knew.
    assert.deepEqual(
      list.map((cli) => cli.accountsUnread),
      agentIds.map((id) => (takesAccounts(id) ? true : undefined)),
    );
    await assert.rejects(setup.accountNames(), /cli-accounts\.json/);
    // What a CLI's own account is asked still answers, and a task ends as it did.
    assert.equal(one(await setup.signIn('claude'), 'claude').signedIn, true);
    assert.equal(one(await setup.signOut('claude'), 'claude').signedIn, false);
    // What needs the list says why it cannot, and neither the list nor a folder is touched.
    await assert.rejects(setup.addAccount('claude', 'New'), /cli-accounts\.json/);
    await assert.rejects(setup.signIn('claude', kept), /cli-accounts\.json/);
    await assert.rejects(setup.removeAccount('claude', kept), /cli-accounts\.json/);
    assert.equal(await readFile(file, 'utf8'), '{"schemaVersion":2}');
    assert.equal(existsSync(store.folder(kept)), true);
  },
);

test('stand-in installers are read for a source run, and nothing else is', () => {
  assert.equal(testInstallers(undefined), undefined);
  assert.equal(testInstallers(''), undefined);
  assert.deepEqual(
    testInstallers('{"claude":{"url":"http://127.0.0.1:9/claude.sh","shell":"sh"}}'),
    { claude: { url: 'http://127.0.0.1:9/claude.sh', shell: 'sh' } },
  );
  assert.throws(() => testInstallers('{"gpt":{"url":"http://127.0.0.1:9/x","shell":"sh"}}'));
  assert.throws(() => testInstallers('{"claude":{"url":"http://127.0.0.1:9/x","shell":"zsh"}}'));
  assert.throws(() => testInstallers('{"claude":{"url":"not an address","shell":"sh"}}'));
});

test('a window names only a CLI irori knows', () => {
  assert.equal(hostArguments.providers.safeParse([]).success, true);
  for (const method of [
    'installProvider',
    'updateProvider',
    'signInProvider',
    'stopProviderSignIn',
    'signOutProvider',
  ] as const) {
    assert.equal(hostArguments[method].safeParse(['antigravity']).success, true);
    assert.equal(hostArguments[method].safeParse(['gpt']).success, false);
    assert.equal(hostArguments[method].safeParse(['claude', 'extra']).success, false);
  }
});
