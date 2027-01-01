import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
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
import type { AddressInfo, Socket } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import spawn from 'cross-spawn';
import {
  agentCommand,
  agentEnv,
  gitBashPlaces,
  liveChildren,
  onSearchPath,
  parseCommands,
  refreshSearchPath,
  sameCommandUnder,
  version,
} from '../src/agents/process';
import { hostArguments } from '../src/domain/host-requests';
import {
  takesAccounts,
  updateOutcome,
  type AccountAgent,
  type Provider,
} from '../src/domain/providers';
import { CliAccounts } from '../src/host/cli-accounts';
import { findExecutable } from '../src/host/executables';
import { agentIds, type AgentId, type AgentInfo } from '../src/domain/types';
import {
  furtherAccountCommandLine,
  inSystemFolder,
  lastWords,
  ProviderSetup,
  updatePlan,
  vendorInstallers,
  type Installer,
} from '../src/host/provider-setup';

const posix = { skip: process.platform === 'win32' && 'POSIX executable fixture' };
/** For a test in which a stand-in waits: one that is not ended fails, and does not hold the run. */
const waits = { ...posix, timeout: 60_000 };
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
    `if exist "%USERPROFILE%\\wait" (>"%USERPROFILE%\\${name}.waiting" echo in& ping -n 30 127.0.0.1 >nul)`,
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
// The real clock, also while a test holds `setTimeout`.
const realTimeout = setTimeout;
const until = async (met: () => boolean) => {
  for (let tries = 0; !met(); tries++) {
    if (tries > 1000) throw Error('Timed out waiting');
    await new Promise((resolve) => realTimeout(resolve, 10));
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
/** Ends a process a test started, when the program under test has not. */
const stop = (pid: number) => {
  if (pid && !gone(pid)) process.kill(pid, 'SIGKILL');
};

test('the installers are the vendors’ own, over HTTPS, for every CLI and system', () => {
  // The script each vendor's page says to run, and the shell it names (ADR 115). irori runs
  // what it fetches there, so another address or shell is a decision, not a detail.
  const approved = {
    claude: ['https://claude.ai/install.sh bash', 'https://claude.ai/install.ps1 powershell'],
    codex: [
      'https://chatgpt.com/codex/install.sh sh',
      'https://chatgpt.com/codex/install.ps1 powershell',
    ],
    antigravity: [
      'https://antigravity.google/cli/install.sh bash',
      'https://antigravity.google/cli/install.ps1 powershell',
    ],
  };
  for (const id of agentIds)
    assert.deepEqual(
      (['unix', 'windows'] as const).map((system) => {
        const { url, shell } = vendorInstallers[id][system];
        return `${url} ${shell}`;
      }),
      approved[id],
      id,
    );
  // Without it Codex's installer asks questions nobody is there to answer.
  for (const system of ['unix', 'windows'] as const)
    assert.equal(vendorInstallers.codex[system].env?.CODEX_NON_INTERACTIVE, '1', system);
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
  // A secret in quotes is hidden to its closing quote, spaces and all.
  for (const [printed, shown] of [
    ['password="two words"', 'password="***"'],
    ["client_secret: 'two words' set", "client_secret: '***' set"],
    ['{"token":"two words","user":"someone"}', '{"token":"***","user":"someone"}'],
    [`password="it's two words" set`, 'password="***" set'],
    [String.raw`{"token":"two \" words","user":"someone"}`, '{"token":"***","user":"someone"}'],
    ['password="two words, cut off', 'password="***'],
    ['password="" token=two words', 'password="" token=*** words'],
  ])
    assert.equal(lastWords(printed, ''), shown, printed);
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

test(
  'an installer that asks something gets no answer and goes on, and is not waited for',
  waits,
  async (t) => {
    const { home, env, agents } = await device(t);
    const source = await served(t, {
      '/codex.sh': `#!/bin/sh\nread -r answer; echo "$?" > "$HOME/asked"\n${installerScript('codex').replace('#!/bin/sh\n', '')}`,
    });
    const setup = new ProviderSetup({
      agents,
      env,
      installers: { codex: from(source.url('/codex.sh')) },
      // One left waiting for the person ends here, and the installation is refused.
      timeout: 20_000,
    });
    assert.equal(one(await setup.install('codex'), 'codex').available, true);
    assert.equal(await readFile(path.join(home, 'asked'), 'utf8'), '1\n', 'its input had ended');
  },
);

test(
  'on Windows a CLI is found once its installer has added its folder to the person’s Path, also while that Path was being read',
  waits,
  async (t) => {
    // Linux and macOS play Windows: a stand-in PowerShell says what the person's Path is,
    // and the system is called Windows only while that Path is read.
    const system = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const kept = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH };
    let windowsNow = () => false;
    Object.defineProperty(process, 'platform', {
      configurable: true,
      enumerable: true,
      get: () => (windowsNow() ? 'win32' : system.value),
    });
    t.after(() => {
      Object.defineProperty(process, 'platform', system);
      for (const [name, value] of Object.entries(kept))
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    });
    for (const reading of [false, true]) {
      const { base, home, bin } = await device(t);
      const tools = path.join(base, 'tools');
      const shell = path.join(base, 'System32', 'WindowsPowerShell', 'v1.0');
      await mkdir(shell, { recursive: true });
      await writeFile(path.join(home, 'path'), `C:\\Windows\n${bin}\n`);
      // A reading has the Path as it was when it began, however long it takes.
      await writeFile(
        path.join(shell, 'powershell.exe'),
        `#!/bin/sh\nPATH=/usr/bin:/bin\nread=$(cat '${home}/path'); echo x >> '${home}/readings'\n` +
          `[ -e '${home}/hold' ] && while [ ! -e '${home}/done' ]; do sleep 0.05; done\necho "$read"\n`,
        { mode: 0o700 },
      );
      process.env.SystemRoot = base;
      process.env.PATH = `${bin};/usr/bin;/bin`;
      const env = () => ({ HOME: home, PATH: process.env.PATH!.replaceAll(';', ':') });
      const source = await served(t, {
        '/codex.sh': [
          '#!/bin/sh',
          'set -e',
          `mkdir '${tools}'`,
          'echo 1.0.0 > "$HOME/codex.version"',
          `cat > '${tools}/codex' <<'CLI'\n${standIn('codex')}CLI`,
          `chmod +x '${tools}/codex'`,
          `echo '${tools}' >> "$HOME/path"`,
          'rm -f "$HOME/hold"',
          'echo > "$HOME/done"',
          '',
        ].join('\n'),
      });
      const setup = new ProviderSetup({
        agents: async () => [],
        env,
        platform: 'linux',
        installers: { codex: from(source.url('/codex.sh')) },
      });
      const asked = () =>
        existsSync(path.join(home, 'readings'))
          ? readFileSync(path.join(home, 'readings'), 'utf8').length / 2
          : 0;
      if (reading) {
        // As when a window was given the focus just before the installer ended.
        await writeFile(path.join(home, 'hold'), '');
        windowsNow = () => true;
        void refreshSearchPath(true);
        windowsNow = () => false;
        await until(() => asked() === 1);
      }
      windowsNow = () => existsSync(path.join(home, 'done'));
      await setup.install('codex');
      windowsNow = () => false;
      // What irori starts from now on has the folder too, after those it had.
      assert.equal(
        process.env.PATH,
        `${bin};/usr/bin;/bin;C:\\Windows;${tools}`,
        `a reading under way: ${reading}`,
      );
      assert.equal(asked(), reading ? 2 : 1);
    }
  },
);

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

test(
  'on Windows a CLI’s account is read, signed in to and out of through its .cmd, and a sign-in that waits is stopped',
  windows,
  async (t) => {
    const { home, env, agents } = await device(t);
    await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
    await writeFile(path.join(home, '.local', 'bin', 'codex.cmd'), `${standInCmd('codex')}\r\n`);
    await writeFile(path.join(home, 'codex.version'), '1.0.0\r\n');
    const setup = new ProviderSetup({ agents, env });
    assert.equal(one(await setup.list(), 'codex').signedIn, false);
    assert.equal(one(await setup.signIn('codex'), 'codex').signedIn, true);
    assert.equal(one(await setup.signOut('codex'), 'codex').signedIn, false);
    await writeFile(path.join(home, 'wait'), '');
    const waiting = setup.signIn('codex');
    await until(() => existsSync(path.join(home, 'codex.waiting')));
    assert.equal(one(await setup.list(), 'codex').task, 'signIn');
    // Left to its end, the sign-in would have signed the account in.
    await setup.stop('codex');
    assert.equal(one(await waiting, 'codex').signedIn, false);
  },
);

test('a script is run only when it came whole, over HTTPS all the way and within its size', async () => {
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
  // No script: a server that is not there, a missing file, an empty one, or a page in its
  // place, as a sign-in wall gives, whether or not it says that it is one.
  const page = '<!DOCTYPE html>\n<html><body>Sign in to continue</body></html>\n';
  const nothing: Record<string, Record<string, () => Response>> = {
    'no server': {},
    'a missing file': { [source]: () => new Response('Not here', { status: 404 }) },
    'an empty file': { [source]: () => new Response('') },
    'a page': {
      [source]: () => new Response('<p>Blocked</p>', { headers: { 'content-type': 'text/html' } }),
    },
    'a page sent as text': {
      [source]: () => new Response(page, { headers: { 'content-type': 'text/plain' } }),
    },
  };
  for (const [name, answers] of Object.entries(nothing))
    await assert.rejects(setup(answers).install('claude'), refused, name);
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
  { ...posix, timeout: 60_000 },
  async (t) => {
    const { home, env, agents } = await device(t);
    const source = await served(t, {
      '/hangs.sh': '#!/bin/sh\necho $$ > "$HOME/pid"\nsleep 600 &\necho $! > "$HOME/child"\nwait\n',
    });
    const setup = new ProviderSetup({
      agents,
      env,
      installers: { claude: from(source.url('/hangs.sh')) },
      timeout: 60_000,
    });
    // The minute passes once the script has said who it is, however long that took.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const install = setup.install('claude');
    const failure = assert.rejects(install, /時間内|in time/);
    const said = (name: string) => {
      const file = path.join(home, name);
      return existsSync(file) ? Number(/^(\d+)\n/.exec(readFileSync(file, 'utf8'))?.[1] ?? 0) : 0;
    };
    await until(() => said('pid') > 0 && said('child') > 0);
    const [script, child] = [said('pid'), said('child')];
    t.after(() => [script, child].forEach(stop));
    t.mock.timers.tick(59_999);
    assert.equal(gone(script), false);
    assert.equal(setup.busy, true);
    t.mock.timers.tick(1);
    await failure;
    t.mock.timers.reset();
    // The script is gone by the time the failure is told, and what it started is killed.
    assert.equal(gone(script), true);
    await until(() => gone(child));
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
      `#!/bin/sh\nif [ "$1" = update ]; then sleep 600 & echo $! > "$HOME/helper"; echo "updated"; exit 0; fi\necho 1.0.0\n`,
      { mode: 0o755 },
    );
    const helper = () => Number(readFileSync(path.join(home, 'helper'), 'utf8'));
    const setup = new ProviderSetup({ agents, env, timeout: 20_000 });
    try {
      assert.equal(one(await setup.update('antigravity'), 'antigravity').available, true);
      assert.equal(gone(helper()), false, 'told as ended while the helper still ran');
    } finally {
      // Before the folder that names it is removed.
      if (existsSync(path.join(home, 'helper'))) stop(helper());
    }
  },
);

test(
  'the version is asked again after an update that left the launcher as it was',
  posix,
  async (t) => {
    const { bin, env } = await device(t);
    // The real version check, which keeps an answer while the file it found is unchanged. It
    // looks for the CLI on irori's own search path, which this test alone changes.
    const before = process.env.PATH;
    process.env.PATH = bin + path.delimiter + before;
    t.after(() => void (process.env.PATH = before));
    // A launcher that stays the same file across versions, as a version manager's is.
    const newest = path.join(bin, 'newest');
    await writeFile(
      path.join(bin, 'agy'),
      `#!/bin/sh\nif [ "$1" = update ]; then echo 2.0.0 > "${newest}"; else cat "${newest}"; fi\n`,
      { mode: 0o755 },
    );
    await writeFile(newest, '1.0.0\n');
    const setup = new ProviderSetup({
      env,
      agents: async () => [
        { id: 'antigravity', version: await version('agy'), available: true, detail: '' },
      ],
    });
    assert.equal(one(await setup.list(), 'antigravity').version, '1.0.0');
    assert.equal(one(await setup.update('antigravity'), 'antigravity').version, '2.0.0');
  },
);

test(
  'a CLI slow to start right after its update is asked again, and not called broken',
  posix,
  async (t) => {
    const { home, env } = await device(t);
    await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
    await writeFile(
      path.join(home, '.local', 'bin', 'claude'),
      `#!/bin/sh\n[ "$1" = update ] || exit 64\ntouch "$HOME/updated"\n`,
      { mode: 0o755 },
    );
    // Its first start after the update answers nobody who asked before that start was over,
    // however many they are, and the next one answers.
    let started = false;
    const told: Provider[][] = [];
    const setup = new ProviderSetup({
      env,
      agents: async () => {
        const updated = existsSync(path.join(home, 'updated'));
        if (updated && !started) {
          await new Promise((resolve) => setImmediate(resolve));
          started = true;
          return [
            { id: 'claude', version: '', available: false, detail: 'CLI version check timed out' },
          ];
        }
        return [
          { id: 'claude', version: updated ? '2.0.0' : '1.0.0', available: true, detail: '' },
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
  },
);

/**
 * Each CLI's commands for its account, as its vendor's pages give them, and the variable
 * that names a further account's folder to a CLI that takes several (ADR 115).
 */
const accountCommands: Record<
  AgentId,
  { signIn: string; signOut: string; status: string; folder?: string }
> = {
  claude: {
    signIn: 'auth login',
    signOut: 'auth logout',
    status: 'auth status',
    folder: 'CLAUDE_CONFIG_DIR',
  },
  codex: { signIn: 'login', signOut: 'logout', status: 'login status', folder: 'CODEX_HOME' },
  antigravity: { signIn: 'login', signOut: 'logout', status: 'login --status' },
};
/**
 * A stand-in CLI with an account, under the commands its vendor names: signed in while
 * a file is there. Its sign-in prints what a vendor's would, waits while `wait` is there,
 * fails when `refuse` is, as its sign-out does, and ends well having signed nobody in
 * when `forget` is. With `wrap` it runs itself once more under itself, as an npm launcher
 * runs its program; with `browser` it leaves a program of another name running, as a
 * browser opened for the person; with `polite` it ends well when it is asked to stop, and
 * with `stubborn` it does not end for the asking. One that takes several accounts keeps
 * each in the folder its variable names, which must be there. It notes where it signed
 * out, and waits to while `leaving` is there. With `slow` the next status asked for takes
 * that file as `held`, and answers once it is gone.
 */
const withAccount = (id: AgentId) => {
  const name = agentCommand(id);
  const { signIn, signOut, status, folder } = accountCommands[id];
  return `#!/bin/sh
folder="${folder ? `$${folder}` : ''}"
account="$HOME/${name}.account"
if [ -n "$folder" ]; then [ -d "$folder" ] || exit 9; account="$folder/account"; fi
refuse() { [ -e "$HOME/refuse" ] && { echo "Port 1455 is in use" >&2; exit 7; }; }
case "$*" in
  --version) echo 1.0.0 ;;
  "${status}") echo x >> "$HOME/${name}.asked"; echo "someone@example.test"
    [ -e "$HOME/${name}.hang" ] && sleep 30
    [ -e "$HOME/${name}.slow" ] && mv "$HOME/${name}.slow" "$HOME/${name}.held" &&
      while [ -e "$HOME/${name}.held" ]; do sleep 0.05; done
    [ -e "$HOME/${name}.unknown" ] && exit 3
    [ -e "$account" ] ;;
  "${signIn}")
    if [ -e "$HOME/wrap" ] && [ -z "$INNER" ]; then
      echo $$ > "$HOME/${name}.outer"; INNER=1 "$0" "$@"; exit $?
    fi
    [ -e "$HOME/browser" ] && { sleep 600 & echo $! > "$HOME/${name}.browser"; }
    [ -e "$HOME/polite" ] && trap 'exit 0' TERM
    [ -e "$HOME/stubborn" ] && trap '' TERM
    echo "Paste this code: secret-code-123"; echo $$ > "$HOME/${name}.pid"
    refuse
    while [ -e "$HOME/wait" ]; do sleep 0.05; done
    [ -e "$HOME/forget" ] || touch "$account" ;;
  "${signOut}") echo "secret-code-123"; echo "$folder" >> "$HOME/${name}.signedout"
    while [ -e "$HOME/leaving" ]; do sleep 0.05; done
    refuse; rm -f "$account" ;;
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
  const file = (name: string) => path.join(made.home, name);
  return {
    ...made,
    /** Tells the stand-ins how to act, or takes it back. */
    set: (...names: string[]) => Promise.all(names.map((name) => writeFile(file(name), ''))),
    unset: (...names: string[]) => Promise.all(names.map((name) => rm(file(name)))),
    /** How many times a CLI was asked its status. */
    asked: (name: string) =>
      existsSync(file(`${name}.asked`))
        ? readFileSync(file(`${name}.asked`), 'utf8')
            .split('\n')
            .filter(Boolean).length
        : 0,
    /** The folders a CLI signed out in, in order; its own account's is ''. */
    signedOut: (name: string) =>
      existsSync(file(`${name}.signedout`))
        ? readFileSync(file(`${name}.signedout`), 'utf8')
            .split('\n')
            .slice(0, -1)
        : [],
    /** The process a stand-in noted, once it has. */
    noted: async (name: string) => {
      const pid = () =>
        existsSync(file(name))
          ? Number(/^(\d+)\n/.exec(readFileSync(file(name), 'utf8'))?.[1] ?? 0)
          : 0;
      await until(() => pid() > 0);
      return pid();
    },
  };
}

test(
  'a CLI says whether an account is signed in by how its status ends, and what it prints is not kept',
  posix,
  async (t) => {
    const { env, agents, set } = await accounts(t);
    // Codex has none, and the Antigravity CLI's answer is neither yes nor no.
    await set('claude.account', 'agy.unknown');
    const list = await new ProviderSetup({ agents, env }).list();
    assert.deepEqual(
      list.map((cli) => [cli.id, 'signedIn' in cli ? cli.signedIn : 'nothing said']).sort(),
      [
        ['antigravity', 'nothing said'],
        ['claude', true],
        ['codex', false],
      ],
    );
    // What a status prints names the account.
    assert.doesNotMatch(JSON.stringify(list), /example\.test/);
  },
);

test(
  'a CLI’s answer about its account is kept for a minute, and asked for again when the settings open',
  posix,
  async (t) => {
    const { env, agents, asked, set, unset } = await accounts(t);
    await set('claude.account', 'agy.unknown');
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const setup = new ProviderSetup({ agents, env });
    const claude = async (fresh?: boolean) => one(await setup.list(fresh), 'claude').signedIn;
    assert.equal(await claude(), true);
    // Signed out in a terminal, and in again.
    await unset('claude.account');
    assert.equal(await claude(), true);
    assert.equal(asked('claude'), 1);
    assert.equal(asked('codex'), 1);
    // One that gave no answer is asked again each time.
    assert.equal(asked('agy'), 2);
    assert.equal(await claude(true), false);
    assert.equal(asked('claude'), 2);
    await set('claude.account');
    t.mock.timers.tick(59_999);
    assert.equal(await claude(), false);
    t.mock.timers.tick(1);
    assert.equal(await claude(), true);
  },
);

test(
  'a CLI that never answers about its account is not waited for with every list, but again when the settings open',
  posix,
  async (t) => {
    const { env, agents, asked, set } = await accounts(t);
    await set('codex.hang');
    const setup = new ProviderSetup({ agents, env, statusTimeout: 400 });
    // Its time passes only when the test says so: a list that waited for it would not come.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const waitedFor = async (list: Promise<Provider[]>, times: number) => {
      await until(() => asked('codex') === times);
      t.mock.timers.tick(400);
      assert.equal('signedIn' in one(await list, 'codex'), false);
    };
    await waitedFor(setup.list(), 1);
    assert.equal('signedIn' in one(await setup.list(), 'codex'), false);
    assert.equal(asked('codex'), 1);
    await waitedFor(setup.list(true), 2);
  },
);

test(
  'a sign-in is the CLI’s own, with nothing it prints read and nothing written to its input',
  waits,
  async (t) => {
    const { env, agents, set, unset, noted } = await accounts(t);
    await set('wait');
    const told: Provider[][] = [];
    const setup = new ProviderSetup({ agents, env, changed: (list) => told.push(list) });
    assert.equal(one(await setup.list(), 'codex').signedIn, false);
    const signing = setup.signIn('codex');
    const pid = await noted('codex.pid');
    const child = liveChildren().find((one) => one.pid === pid);
    assert.ok(child);
    // What it prints has nowhere in irori to arrive.
    assert.equal(child.stdout, null);
    assert.equal(child.stderr, null);
    await unset('wait');
    assert.deepEqual(one(await signing, 'codex'), {
      id: 'codex',
      found: true,
      available: true,
      version: '1.0.0',
      command: 'codex update',
      signedIn: true,
    });
    // Its input was left open to the end: closed, a CLI may take that as its answer.
    const input = child.stdin as Socket;
    assert.equal(input.writableEnded, false);
    assert.equal(input.bytesWritten, 0);
    await until(() => one(told.at(-1)!, 'codex').signedIn === true);
    assert.doesNotMatch(JSON.stringify(told), /secret-code/);
  },
);

test(
  'a sign-in that waits for the person is shown as under way, and does not hold irori open',
  waits,
  async (t) => {
    const { env, agents, set } = await accounts(t);
    await set('wait');
    const told: Provider[][] = [];
    const setup = new ProviderSetup({ agents, env, changed: (list) => told.push(list) });
    const signing = setup.signIn('codex');
    assert.equal(one(await setup.list(), 'codex').task, 'signIn');
    await until(() => told.length > 0);
    assert.equal(one(told[0]!, 'codex').task, 'signIn');
    assert.equal(setup.busy, false);
    await assert.rejects(setup.signOut('codex'), /作業中|being worked on/);
    await setup.close();
    await signing;
  },
);

test(
  'a sign-in or a sign-out that fails says how it ended and the command to run, not what the CLI printed',
  posix,
  async (t) => {
    const { base, env, agents, set } = await accounts(t);
    await set('refuse');
    const store = new CliAccounts(path.join(base, 'data'));
    const setup = new ProviderSetup({ agents, env, accounts: store });
    for (const id of agentIds)
      for (const what of ['signIn', 'signOut'] as const) {
        const command = `${agentCommand(id)} ${accountCommands[id][what]}`;
        await assert.rejects(setup[what](id), (error: Error) => {
          const [advice, detail] = error.message.split('\n\n');
          assert.match(advice!, /7/, command);
          assert.equal(detail, command);
          assert.doesNotMatch(error.message, /secret-code|1455/, command);
          return true;
        });
      }
    // A further account's command names its folder: the bare one is the CLI's own account's.
    const work = one(await setup.addAccount('codex', 'Work'), 'codex').accounts![0].id;
    for (const what of ['signIn', 'signOut'] as const)
      await assert.rejects(setup[what]('codex', work), (error: Error) => {
        const [advice, detail] = error.message.split('\n\n');
        assert.match(advice!, /7/, what);
        assert.equal(detail, furtherAccountCommandLine('codex', what, store.folder(work)));
        assert.ok(
          detail!.startsWith('CODEX_HOME=') &&
            detail!.endsWith(` codex ${accountCommands.codex[what]}`),
        );
        // The folder's name is random: what the CLI printed is looked for in the words alone.
        assert.doesNotMatch(advice!, /secret-code|1455/, what);
        assert.equal(error.message.split('\n\n').length, 2, what);
        return true;
      });
  },
);

test('the command for a further account names its folder by the CLI’s variable, in the words of a terminal’s shell', () => {
  const cases: [AccountAgent, 'signIn' | 'signOut', NodeJS.Platform, string, string, string][] = [
    [
      'codex',
      'signIn',
      'linux',
      '/home/me',
      '/home/me/.config/irori/cli-accounts/x',
      'CODEX_HOME="$HOME/.config/irori/cli-accounts/x" codex login',
    ],
    [
      'claude',
      'signOut',
      'darwin',
      '/Users/a b',
      '/Users/a b/Library/Application Support/irori/cli-accounts/x',
      'CLAUDE_CONFIG_DIR="$HOME/Library/Application Support/irori/cli-accounts/x" claude auth logout',
    ],
    // A folder that only begins as the home folder does is not in it.
    ['codex', 'signIn', 'linux', '/home/me', '/home/me2/x', 'CODEX_HOME="/home/me2/x" codex login'],
    // What a shell reads inside double quotes stands in single ones.
    [
      'codex',
      'signIn',
      'linux',
      '/home/me',
      '/home/me/it\'s "$5" `x` \\!',
      "CODEX_HOME=\"$HOME\"'/it'\\''s \"$5\" `x` \\!' codex login",
    ],
    ['codex', 'signOut', 'linux', '', '/data/$x', "CODEX_HOME='/data/$x' codex logout"],
    // A shell a person types in reads `!` inside double quotes as its history.
    [
      'codex',
      'signIn',
      'linux',
      '/home/me',
      '/home/me/a!b',
      'CODEX_HOME="$HOME"\'/a!b\' codex login',
    ],
    [
      'codex',
      'signIn',
      'win32',
      'C:\\Users\\a b',
      'C:\\Users\\a b\\AppData\\Roaming\\irori\\cli-accounts\\x',
      '& { $env:CODEX_HOME = "${env:USERPROFILE}\\AppData\\Roaming\\irori\\cli-accounts\\x"; codex login }',
    ],
    [
      'claude',
      'signIn',
      'win32',
      'C:\\Users\\me',
      'D:\\it`s $5 "x" “y” „z',
      '& { $env:CLAUDE_CONFIG_DIR = "D:\\it``s `$5 `"x`" `“y`” `„z"; claude auth login }',
    ],
    // Where no home folder is known, the folder is written out.
    [
      'codex',
      'signOut',
      'win32',
      '',
      'C:\\Users\\me\\x',
      '& { $env:CODEX_HOME = "C:\\Users\\me\\x"; codex logout }',
    ],
  ];
  for (const [id, what, platform, home, folder, line] of cases)
    assert.equal(furtherAccountCommandLine(id, what, folder, platform, home), line, folder);
});

/** PowerShell takes its lines encoded, so that nothing on the way reads their quotes. */
const encoded = (line: string) => [
  '-NoProfile',
  '-NonInteractive',
  '-EncodedCommand',
  Buffer.from(line, 'utf16le').toString('base64'),
];
/** What PowerShell prints for `CODEX_HOME`, whatever the console's letters are: its bytes. */
const printsFolder =
  '[Console]::Out.Write([BitConverter]::ToString([Text.Encoding]::UTF8.GetBytes($env:CODEX_HOME)))';
const bytesOf = (text: string) =>
  Buffer.from(text).toString('hex').toUpperCase().match(/../g)!.join('-');
/** Folders a further account's could be, with what each shell reads in a name. */
const accountFolders = (names: string[]) =>
  [homedir(), process.platform === 'win32' ? 'C:\\irori test' : '/irori test'].flatMap((under) =>
    names.map((name) => path.join(under, 'cli accounts', name)),
  );
const windowsNames = ['accounts', 'a b', "it's $5 `x` & (y) !", 'say “x” „y', 'a {b} c'];
const posixNames = ['accounts', 'a b', 'it\'s "$5" `x` \\ & (y) !', 'a!b', '名前'];
/** What a program printed. */
const printed = async (file: string, args: string[], env = process.env): Promise<string> =>
  (await promisify(execFile)(file, args, { env })).stdout;

test('the shell of a terminal reads a further account’s folder from its command as it is', async () => {
  const windows = process.platform === 'win32';
  // Windows PowerShell's own word for the home folder is the home drive's, which can be
  // another place than the profile folder.
  const elsewhere = { ...process.env, HOMEDRIVE: 'H:', HOMEPATH: '\\' };
  // Every shell of this computer that reads a line as `sh` does.
  const shells = ['sh', 'bash', 'zsh'].filter((name) => onSearchPath(name, process.env));
  for (const folder of accountFolders(windows ? windowsNames : posixNames)) {
    const line = furtherAccountCommandLine('codex', 'signIn', folder);
    // The line with a stand-in for its command: the variable as the shell then has it.
    if (windows)
      for (const env of [process.env, elsewhere])
        assert.equal(
          await printed('powershell.exe', encoded(line.replace('codex login', printsFolder)), env),
          bytesOf(folder),
          line,
        );
    else
      for (const shell of shells)
        assert.equal(
          await printed(shell, ['-c', line.replace('codex login', 'printenv CODEX_HOME')]),
          folder + '\n',
          `${shell}: ${line}`,
        );
  }
});

test(
  'a shell a person types in reads a further account’s folder from its command as it is, an exclamation mark too',
  posix,
  async (t) => {
    const found = (
      [
        ['bash', ['--norc', '--noprofile', '-i']],
        ['zsh', ['-f', '-i']],
      ] as [string, string[]][]
    ).filter(([name]) => onSearchPath(name, process.env));
    if (!found.length) {
      t.skip('Neither bash nor zsh is on this computer');
      return;
    }
    // A home of its own, and no history kept: a shell that is typed in reads `!` as a line of
    // its history, and writes what it was given there. The letters are a terminal's: without
    // them, the bash of macOS drops what is not ASCII from a line it is given.
    const home = await realpath(await mkdtemp(path.join(tmpdir(), 'irori typed ')));
    t.after(() => rm(home, { recursive: true, force: true }));
    const env = {
      HOME: home,
      PATH: process.env.PATH,
      HISTFILE: '/dev/null',
      LC_ALL: process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8',
    };
    const typed = (shell: string, args: string[], line: string) =>
      new Promise<string>((resolve, reject) => {
        const child = execFile(shell, args, { env, timeout: 30_000 }, (error, stdout) =>
          error ? reject(error) : resolve(stdout),
        );
        child.stdin!.end(`${line}\n`);
      });
    for (const [shell, args] of found)
      for (const name of posixNames) {
        const folder = path.join(home, 'cli accounts', name);
        const line = furtherAccountCommandLine('codex', 'signIn', folder, process.platform, home);
        assert.equal(
          await typed(shell, args, line.replace('codex login', 'printenv CODEX_HOME')),
          folder + '\n',
          `${shell}: ${line}`,
        );
      }
  },
);

test(
  'on Windows, PowerShell 7 reads a further account’s folder from its command as Windows PowerShell does',
  windows,
  async (t) => {
    const newer = await findExecutable('pwsh.exe');
    if (!newer) {
      t.skip('PowerShell 7 is not on this computer');
      return;
    }
    const file: string = newer;
    for (const folder of accountFolders(windowsNames)) {
      const line = furtherAccountCommandLine('codex', 'signIn', folder);
      const shown: { stdout: string } = await promisify(execFile)(
        file,
        encoded(line.replace('codex login', printsFolder)),
      );
      assert.equal(shown.stdout, bytesOf(folder), line);
    }
  },
);

/** The line with a stand-in for its command that says it ran. */
const saysItRan = (folder: string) =>
  furtherAccountCommandLine('codex', 'signIn', folder).replace('codex login', 'echo irori-ran');
/** A shell that refuses a line ends badly and runs none of it. */
const refusedWhole = (running: Promise<unknown>, line: string) =>
  assert.rejects(running, (error: Error & { stdout?: string }) => {
    assert.doesNotMatch(String(error.stdout), /irori-ran/, line);
    return true;
  });

test(
  'Command Prompt refuses the whole command for a further account, and so runs nothing for the CLI’s own account',
  windows,
  async () => {
    for (const folder of accountFolders(windowsNames)) {
      const line = saysItRan(folder);
      // As typed: cmd reads the line itself, with nothing on the way reading its quotes.
      await refusedWhole(
        promisify(execFile)('cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
          windowsVerbatimArguments: true,
        }),
        line,
      );
    }
  },
);

test(
  'Git Bash refuses the whole command for a further account, and so runs nothing for the CLI’s own account',
  windows,
  async (t) => {
    const bash = gitBashPlaces(agentEnv()).find((file) => existsSync(file));
    if (!bash) {
      t.skip('Git Bash is not on this computer');
      return;
    }
    for (const folder of accountFolders(windowsNames)) {
      const line = saysItRan(folder);
      await refusedWhole(promisify(execFile)(bash, ['-c', line]), line);
    }
  },
);

test(
  'on Windows a further account’s sign-in that fails says PowerShell’s command, with its folder',
  windows,
  async (t) => {
    const { home, env, agents } = await device(t);
    await mkdir(path.join(home, '.local', 'bin'), { recursive: true });
    await writeFile(
      path.join(home, '.local', 'bin', 'codex.cmd'),
      [
        '@echo off',
        'if "%~1"=="--version" (echo 1.0.0& exit /b 0)',
        'if "%~1 %~2"=="login status" exit /b 1',
        'exit /b 7',
        '',
      ].join('\r\n'),
    );
    // In the home folder that the environment names, which is what a terminal is given.
    const store = new CliAccounts(path.join(home, 'irori data'));
    const setup = new ProviderSetup({ agents, env, accounts: store });
    const work = one(await setup.addAccount('codex', 'Work'), 'codex').accounts![0].id;
    await assert.rejects(setup.signIn('codex', work), (error: Error) => {
      const [advice, detail] = error.message.split('\n\n');
      assert.match(advice!, /7/);
      assert.equal(
        detail,
        furtherAccountCommandLine('codex', 'signIn', store.folder(work), 'win32', home),
      );
      assert.ok(
        detail!.startsWith('& { $env:CODEX_HOME = "${env:USERPROFILE}\\irori data\\') &&
          detail!.endsWith('"; codex login }'),
      );
      return true;
    });
    // Where the environment names no home folder, the terminal has none to read either.
    const unnamed = new ProviderSetup({
      agents,
      env: () =>
        Object.fromEntries(
          Object.entries(env()).filter(([name]) => name.toUpperCase() !== 'USERPROFILE'),
        ),
      accounts: store,
    });
    await assert.rejects(unnamed.signIn('codex', work), (error: Error) => {
      assert.equal(
        error.message.split('\n\n')[1],
        `& { $env:CODEX_HOME = "${store.folder(work)}"; codex login }`,
      );
      return true;
    });
  },
);

test(
  'a sign-in that ends well is said as not completed only when the CLI says nobody is signed in',
  posix,
  async (t) => {
    const { base, env, agents, set } = await accounts(t);
    await set('forget', 'agy.unknown');
    const store = new CliAccounts(path.join(base, 'data'));
    const setup = new ProviderSetup({ agents, env, accounts: store });
    await assert.rejects(setup.signIn('claude'), (error: Error) => {
      assert.match(error.message, /完了しませんでした|was not completed/);
      assert.equal(error.message.split('\n\n')[1], 'claude auth login');
      return true;
    });
    // A further account's command names its folder here too.
    const work = one(await setup.addAccount('codex', 'Work'), 'codex').accounts![0].id;
    await assert.rejects(setup.signIn('codex', work), (error: Error) => {
      assert.match(error.message, /完了しませんでした|was not completed/);
      assert.equal(
        error.message.split('\n\n')[1],
        furtherAccountCommandLine('codex', 'signIn', store.folder(work)),
      );
      return true;
    });
    const after = one(await setup.list(), 'claude');
    assert.equal(after.signedIn, false);
    assert.equal(after.task, undefined);
    // One that gives no answer has not failed, and nothing is said of its account.
    assert.equal('signedIn' in one(await setup.signIn('antigravity'), 'antigravity'), false);
  },
);

test('a CLI that is not found has nothing to sign in to or out of', async (t) => {
  const { env, agents } = await device(t);
  const setup = new ProviderSetup({ agents, env });
  await assert.rejects(setup.signIn('codex'), /見つかりません|is not found/);
  await assert.rejects(setup.signOut('codex'), /見つかりません|is not found/);
});

test(
  'a sign-in the person stops has not failed, also when the CLI ends well for being stopped',
  waits,
  async (t) => {
    const { env, agents, set, noted } = await accounts(t);
    await set('wait');
    const setup = new ProviderSetup({ agents, env });
    for (const id of ['antigravity', 'codex'] as const) {
      if (id === 'codex') await set('polite');
      const signing = setup.signIn(id);
      const pid = await noted(`${agentCommand(id)}.pid`);
      assert.equal(gone(pid), false, id);
      const after = await setup.stop(id);
      assert.equal(gone(pid), true, id);
      assert.equal(one(after, id).signedIn, false, id);
      assert.equal(one(await signing, id).signedIn, false, id);
      assert.equal(one(await setup.list(), id).task, undefined, id);
    }
    // With no sign-in to stop, nothing happens.
    assert.equal((await setup.stop('claude')).length, agentIds.length);
  },
);

test('a sign-in left alone is stopped after five minutes, and says so', waits, async (t) => {
  const { env, agents, set, noted } = await accounts(t);
  await set('wait');
  const setup = new ProviderSetup({ agents, env });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failure = assert.rejects(setup.signIn('codex'), /時間内|in time/);
  const pid = await noted('codex.pid');
  t.mock.timers.tick(5 * 60_000 - 1);
  // Another begun and ended meanwhile: had the time been over, the first would have ended before.
  const other = setup.signIn('antigravity');
  await noted('agy.pid');
  await setup.stop('antigravity');
  await other;
  assert.equal(one(await setup.list(), 'codex').task, 'signIn');
  assert.equal(gone(pid), false);
  t.mock.timers.tick(1);
  t.mock.timers.reset();
  await failure;
  assert.equal(gone(pid), true);
  assert.equal(one(await setup.list(), 'codex').task, undefined);
});

test(
  'a stopped sign-in ends the CLI and the program its launcher runs, and leaves what it opened',
  waits,
  async (t) => {
    const { env, agents, set, noted } = await accounts(t);
    await set('wait', 'wrap', 'browser');
    const setup = new ProviderSetup({ agents, env });
    const clock = t.mock.timers;
    const ways: [way: string, id: AgentId, stopped: () => unknown][] = [
      ['given up by the person', 'codex', () => setup.stop('codex')],
      ['irori quits', 'antigravity', () => setup.close()],
      ['its time is over', 'claude', () => clock.tick(5 * 60_000)],
    ];
    for (const [way, id, stopped] of ways) {
      const name = agentCommand(id);
      // Held for the limit alone: the ending itself takes its own time.
      if (way === 'its time is over') clock.enable({ apis: ['setTimeout'] });
      const signing = setup.signIn(id).catch(() => undefined);
      const browser = await noted(`${name}.browser`);
      t.after(() => stop(browser));
      const [outer, inner] = [await noted(`${name}.outer`), await noted(`${name}.pid`)];
      assert.notEqual(outer, inner, way);
      const ending = stopped();
      clock.reset();
      await ending;
      await signing;
      assert.equal(gone(outer), true, way);
      assert.equal(gone(inner), true, way);
      assert.equal(gone(browser), false, way);
    }
  },
);

test(
  'a CLI that outlives its launcher and does not end for the asking is killed, and irori quitting just after waits for it',
  waits,
  async (t) => {
    const { env, agents, set, noted } = await accounts(t);
    await set('wait', 'wrap', 'stubborn');
    const setup = new ProviderSetup({ agents, env });
    const signing = setup.signIn('claude');
    const pid = await noted('claude.pid');
    t.after(() => stop(pid));
    void setup.stop('claude');
    await setup.close();
    assert.equal(gone(pid), true);
    await signing;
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

test('a list that took longer to make is not told after a later one', waits, async (t) => {
  const { base, home, env, agents, set, unset } = await accounts(t);
  await set('refuse');
  let release!: () => void;
  const slow = new Promise<void>((resolve) => (release = resolve));
  let lists = 0;
  const told: Provider[][] = [];
  const setup = new ProviderSetup({
    env,
    // The first list is slow to make, as while a CLI is slow to answer. No program is run
    // for one, so that a list let go on is made within the same turn.
    agents: async () => {
      if (lists++ === 0) await slow;
      return [{ id: 'codex', version: '', available: false, detail: '' }];
    },
    changed: (list) => told.push(list),
  });
  // The sign-in fails at once: its end is told before the list that says it began is made.
  await assert.rejects(setup.signIn('codex'));
  await until(() => told.length > 0);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(told.length, 1);
  assert.equal(one(told[0]!, 'codex').task, undefined);

  // So is the list of an account added, while the CLI is slow to say whether it is signed in.
  await unset('refuse');
  const accountsTold: Provider[][] = [];
  const adder = new ProviderSetup({
    agents,
    env,
    accounts: new CliAccounts(path.join(base, 'data')),
    changed: (list) => accountsTold.push(list),
    statusTimeout: 60_000,
  });
  const names = (list: Provider[]) =>
    (one(list, 'codex').accounts ?? []).map((account) => account.name);
  const first = one(await adder.addAccount('codex', 'First'), 'codex').accounts![0].id;
  await set('codex.slow');
  const adding = adder.addAccount('codex', 'Second');
  await until(() => existsSync(path.join(home, 'codex.held')));
  // Meanwhile the first account is removed, and every window is told so.
  await adder.removeAccount('codex', first);
  await until(() => names(accountsTold.at(-1)!).join() === 'Second');
  // The slower list answers the one that asked, and is told to no window: the removed
  // account does not come back in them.
  await unset('codex.held');
  assert.deepEqual(names(await adding), ['First', 'Second']);
  assert.deepEqual(names(accountsTold.at(-1)!), ['Second']);
});

test(
  'signing out runs the CLI’s own sign-out, and is refused while that CLI runs',
  posix,
  async (t) => {
    const { home, env, agents, set } = await accounts(t);
    await set('claude.account');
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
  waits,
  async (t) => {
    const { base, home, env, agents, set, unset, noted, signedOut } = await accounts(t);
    const store = new CliAccounts(path.join(base, 'data'));
    const told: Provider[][] = [];
    const setup = new ProviderSetup({
      agents,
      env,
      accounts: store,
      changed: (list) => told.push(list),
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
    await unset('codex.pid');
    await set('wait');
    const signing = setup.signIn('codex', work);
    const during = one(await setup.list(), 'codex');
    assert.equal(during.task, 'signIn');
    assert.equal(during.taskAccount, work);
    // One thing at a time for a CLI, whichever of its accounts it is about.
    await assert.rejects(setup.signOut('codex'), /作業中|being worked on/);
    await noted('codex.pid');
    await unset('wait');
    const signed = one(await signing, 'codex');
    assert.equal(signed.signedIn, true);
    assert.deepEqual(signed.accounts, [{ id: work, name: 'Work', signedIn: true }]);
    assert.equal('taskAccount' in signed, false);
    assert.equal(existsSync(path.join(folder, 'account')), true);
    // irori wrote nothing of its own beside what the CLI keeps there.
    assert.deepEqual(await readdir(folder), ['account']);

    // Signing out of one leaves the other.
    const out = one(await setup.signOut('codex'), 'codex');
    assert.equal(out.signedIn, false);
    assert.equal(out.accounts![0].signedIn, true);
    await set('codex.account');
    const left = one(await setup.signOut('codex', work), 'codex');
    assert.equal(left.accounts![0].signedIn, false);
    assert.equal(existsSync(path.join(home, 'codex.account')), true);
    assert.deepEqual(signedOut('codex'), ['', folder]);

    // A name is the person's to change; irori reads none from the CLI.
    assert.deepEqual(one(await setup.renameAccount('codex', work, '仕事'), 'codex').accounts, [
      { id: work, name: '仕事', signedIn: false },
    ]);
    assert.doesNotMatch(JSON.stringify(told), /example\.test|secret-code/);
  },
);

test(
  'an account that is removed is signed out of by its CLI, and goes with its folder also when the CLI cannot do that or is gone',
  posix,
  async (t) => {
    const { base, home, env, agents, set, signedOut } = await accounts(t);
    const store = new CliAccounts(path.join(base, 'data'));
    const setup = new ProviderSetup({ agents, env, accounts: store });
    const removed = async (id: 'claude' | 'codex', before?: () => Promise<unknown>) => {
      const account = one(await setup.addAccount(id, 'Work'), id).accounts![0].id;
      await before?.();
      assert.equal('accounts' in one(await setup.removeAccount(id, account), id), false, id);
      assert.equal(existsSync(store.folder(account)), false, id);
      return account;
    };
    const work = await removed('codex');
    assert.deepEqual(signedOut('codex'), [store.folder(work)]);
    await assert.rejects(setup.signIn('codex', work), /もうありません|no longer/);
    await assert.rejects(setup.signOut('codex', work), /もうありません|no longer/);
    const refused = await removed('claude', () => set('refuse'));
    assert.deepEqual(signedOut('claude'), [store.folder(refused)]);
    await removed('claude', () => rm(path.join(home, '.local', 'bin', 'claude')));
  },
);

test('a device that keeps no accounts, as a vault’s SSH host, adds none', async (t) => {
  const { env, agents } = await device(t);
  await assert.rejects(
    new ProviderSetup({ agents, env }).addAccount('codex', 'Work'),
    /追加できません|cannot be added/,
  );
});

test(
  'an account a run uses is not signed out of or removed, and the CLI’s others are free',
  posix,
  async (t) => {
    const { base, env, agents, set } = await accounts(t);
    const store = new CliAccounts(path.join(base, 'data'));
    const using = new Set<string>();
    const setup = new ProviderSetup({
      agents,
      env,
      accounts: store,
      running: (id, account) => using.has(`${id}:${account ?? ''}`),
    });
    const work = one(await setup.addAccount('codex', 'Work'), 'codex').accounts![0].id;
    await setup.signIn('codex', work);
    await set('codex.account');
    using.add(`codex:${work}`);
    await assert.rejects(setup.signOut('codex', work), /実行中|is running/);
    await assert.rejects(setup.removeAccount('codex', work), /実行中|is running/);
    // Refused, it is not held either: the run goes on.
    assert.equal(setup.holds('codex', work), false);
    assert.equal(existsSync(path.join(store.folder(work), 'account')), true);
    const out = one(await setup.signOut('codex'), 'codex');
    assert.equal(out.signedIn, false);
    assert.equal(out.accounts![0].signedIn, true);
  },
);

test(
  'an account is held while it is signed out of or removed, and what changed is told',
  waits,
  async (t) => {
    const { base, env, agents, set, unset, signedOut } = await accounts(t);
    // Whether the account was still held once its folder had gone.
    let heldAsRemoved: boolean | undefined;
    const store = new (class extends CliAccounts {
      override async remove(agent: AgentId, id: string) {
        await super.remove(agent, id);
        heldAsRemoved = setup.holds(agent, id) && !existsSync(this.folder(id));
      }
    })(path.join(base, 'data'));
    const changed: string[] = [];
    const setup: ProviderSetup = new ProviderSetup({
      agents,
      env,
      accounts: store,
      accountChanged: (id, account) => changed.push(`${id}:${account ?? ''}`),
    });
    const work = one(await setup.addAccount('codex', 'Work'), 'codex').accounts![0].id;
    const folder = store.folder(work);
    // Signed in to: what was read of the CLI for the account is read again.
    await setup.signIn('codex', work);
    assert.deepEqual(changed, [`codex:${work}`]);

    // While the CLI signs the account out, no run starts with it; its others are free.
    await set('leaving');
    const leaving = setup.signOut('codex', work);
    await until(() => signedOut('codex').length === 1);
    assert.equal(setup.holds('codex', work), true);
    assert.equal(setup.holds('codex'), false);
    assert.equal(setup.holds('claude', work), false);
    await unset('leaving');
    assert.equal(one(await leaving, 'codex').accounts![0].signedIn, false);
    assert.equal(setup.holds('codex', work), false);
    assert.deepEqual(changed, [`codex:${work}`, `codex:${work}`]);

    // Removed: held until its folder is gone, so no run is started in a folder being removed.
    await set('leaving');
    const removing = setup.removeAccount('codex', work);
    await until(() => signedOut('codex').length === 2);
    assert.equal(setup.holds('codex', work), true);
    assert.equal(existsSync(folder), true);
    await unset('leaving');
    assert.equal('accounts' in one(await removing, 'codex'), false);
    assert.equal(heldAsRemoved, true);
    assert.equal(setup.holds('codex', work), false);
    assert.equal(existsSync(folder), false);
    assert.equal(changed.length, 3);
    // The CLI's own account is held the same way.
    await setup.signIn('codex');
    await set('leaving');
    const own = setup.signOut('codex');
    await until(() => signedOut('codex').length === 3);
    assert.equal(setup.holds('codex'), true);
    await unset('leaving');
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

test('a window names only a CLI irori knows', () => {
  assert.equal(hostArguments.providers.safeParse([]).success, true);
  for (const method of [
    'installProvider',
    'updateProvider',
    'signInProvider',
    'stopProviderSignIn',
    'signOutProvider',
  ] as const) {
    assert.equal(hostArguments[method].safeParse(['antigravity']).success, true, method);
    assert.equal(hostArguments[method].safeParse(['gpt']).success, false, method);
    assert.equal(hostArguments[method].safeParse(['claude', 'extra']).success, false, method);
  }
});
