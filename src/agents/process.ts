import spawn from 'cross-spawn';
import treeKill from 'tree-kill';
import { execFile, execFileSync } from 'node:child_process';
import { promises as fs, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ChildProcess } from 'node:child_process';
import { Tail } from './tail';
import type { AgentId } from '../domain/types';
import { t } from '../domain/i18n';
/**
 * What irori tells one run, one routine step or one hook, and nothing else: a run's work
 * folder, its Schema root and the address of its `irori` command, a step's folders and the
 * file its secrets come back in, and the CLI a hook runs for.
 * irori may itself be started by a run of another irori, as a test or an agent starts
 * it. What that run was told is not passed on to what this irori starts: a run with
 * no work folder of its own would otherwise be told the other session's.
 */
const toldToOneRun = [
  'IRORI_SESSION_WORK',
  'IRORI_SCHEMA_ROOT',
  'IRORI_COMMAND',
  'IRORI_WORK',
  'IRORI_STATE',
  'IRORI_ROUTINE',
  'IRORI_SECRETS_OUT',
  'IRORI_HOOK_CLI',
];
export function agentEnv(source = process.env, platform = process.platform): NodeJS.ProcessEnv {
  // Preserve native provider authentication/configuration. Never inspect tokens.
  const env = { ...source };
  delete env.IRORI_GOOGLE_CLIENT_ID;
  delete env.IRORI_GOOGLE_CLIENT_SECRET;
  delete env.IRORI_BUILD_GOOGLE_CLIENT_ID;
  delete env.IRORI_BUILD_GOOGLE_CLIENT_SECRET;
  for (const name of toldToOneRun) delete env[name];
  // Windows inherits its native Path. Adding a separate PATH would shadow it in child_process.
  // An empty or relative entry means the working folder, a vault, so none is kept.
  if (platform === 'win32') {
    const key = pathKey(env);
    if (env[key] !== undefined) {
      // Anthropic's installer puts Claude Code in the person's `.local\bin` and leaves adding
      // it to the Path to them: looked in last, as `~/.local/bin` is on macOS and Linux.
      const home = env[Object.keys(env).find((name) => name.toLowerCase() === 'userprofile') ?? ''];
      const own = home && path.win32.isAbsolute(home) ? path.win32.join(home, '.local', 'bin') : '';
      env[key] = withNewFolders(searchPath(env, platform).join(';'), own);
    }
    return env;
  }
  // A GUI launch may leave the shell and CLI agents with an ASCII locale.
  if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE)
    env.LANG = platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  const extra = [
    path.join(homedir(), '.local', 'bin'),
    path.join(homedir(), '.cargo', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  env.PATH = [...searchPath(env, platform), ...extra].join(':');
  return env;
}
const pathKey = (env: NodeJS.ProcessEnv) =>
  Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
/** The absolute folders of `env`'s search path, in order. */
function searchPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  return (env[pathKey(env)] ?? '')
    .split(platform === 'win32' ? ';' : ':')
    .filter((dir) => dir && paths.isAbsolute(dir));
}

/**
 * A Windows `Path` with the folders of `fresh` it lacks added after its own, so a
 * program installed since irori started is found and nothing found before moves.
 * Folders compare as Windows compares them: in any case, with or without a final `\`.
 */
export function withNewFolders(current: string, fresh: string) {
  const key = (dir: string) => dir.replace(/[\\/]+$/, '').toLowerCase();
  const seen = new Set(current.split(';').map(key));
  const added = fresh
    .split(/[;\r\n]+/)
    .map((dir) => dir.trim())
    .filter((dir) => {
      if (!path.win32.isAbsolute(dir) || seen.has(key(dir))) return false;
      seen.add(key(dir));
      return true;
    });
  return [current, ...added].filter(Boolean).join(';');
}
/** When the search path was last read again, and the reading under way. */
let pathRead = { at: 0, reading: undefined as Promise<void> | undefined };
/**
 * On Windows, adds to irori's own `Path` the folders the system's and the person's
 * `Path` have gained since irori started: an installer adds its folder there, but a
 * running program keeps the environment it started with. Read at most every 30
 * seconds unless `now`; elsewhere, and when the reading fails, nothing changes.
 */
export function refreshSearchPath(now = false): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve();
  if (pathRead.reading) return pathRead.reading;
  if (!now && Date.now() - pathRead.at < 30_000) return Promise.resolve();
  const powershell = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  // .NET expands the registry's %VARIABLES% and writes UTF-8, whatever the console's code page.
  const script =
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
    "[Environment]::GetEnvironmentVariable('Path', 'Machine'); " +
    "[Environment]::GetEnvironmentVariable('Path', 'User')";
  pathRead.reading = promisify(execFile)(
    powershell,
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { cwd: homedir(), encoding: 'utf8', timeout: 10_000, windowsHide: true },
  )
    .then(({ stdout }) => {
      const key = pathKey(process.env);
      process.env[key] = withNewFolders(process.env[key] ?? '', stdout.replace(/^\uFEFF/, ''));
    })
    .catch(() => {
      // The Path irori started with stays.
    })
    .finally(() => {
      pathRead = { at: Date.now(), reading: undefined };
    });
  return pathRead.reading;
}

/**
 * Where a bare command name is found on `env`'s search path, never in the working
 * folder: Windows looks there first, so a vault holding `git.exe` would run it.
 */
export function onSearchPath(
  command: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  if (paths.isAbsolute(command)) return command;
  if (/[\\/]/.test(command)) return undefined;
  const extensions =
    platform === 'win32' && !paths.extname(command)
      ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : [''];
  for (const dir of searchPath(env, platform))
    for (const extension of extensions) {
      const file = paths.join(dir, command + extension);
      try {
        const info = statSync(file);
        if (info.isFile() && (platform === 'win32' || info.mode & 0o111)) return file;
      } catch {
        // Not here.
      }
    }
  return undefined;
}

/**
 * Where Git Bash is looked for on Windows, in the order Claude Code looks:
 * `CLAUDE_CODE_GIT_BASH_PATH` when it names a bash or sh, Git in either
 * Program Files folder, then the Git whose `git` is on the search path
 * (`<Git>\cmd\git.exe` beside `<Git>\bin\bash.exe`).
 */
export function gitBashPlaces(
  env: NodeJS.ProcessEnv,
  git = onSearchPath('git', env, 'win32'),
): string[] {
  const named = env.CLAUDE_CODE_GIT_BASH_PATH;
  const shell = named && path.win32.basename(named).toLowerCase();
  return [
    ...(named && ['bash.exe', 'sh.exe', 'bash', 'sh'].includes(shell || '') ? [named] : []),
    path.win32.join(env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    path.win32.join(
      env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
      'Git',
      'bin',
      'bash.exe',
    ),
    ...(git ? [path.win32.join(git, '..', '..', 'bin', 'bash.exe')] : []),
  ];
}

/**
 * The children launched here that have not exited. When this process ends they are
 * killed at once, so a crash of irori leaves no CLI or app server behind.
 * Node runs the handler for `process.exit`, a normal end and the default end
 * after an uncaught exception; a SIGKILL of irori itself runs no handler and
 * cannot be covered.
 */
const live = new Set<ChildProcess>();
/** The children launched here that are still running, for tests and diagnostics. */
export const liveChildren = (): readonly ChildProcess[] => [...live];
process.on('exit', () => {
  for (const child of live) killNow(child.pid);
  live.clear();
});
/** Kills a child's process tree without waiting, as an exit handler must. */
function killNow(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        timeout: 2000,
      });
    } catch {
      // The process may have ended already.
    }
    return;
  }
  // Descendants first: once the group is dead, `ps` no longer ties them to it.
  for (const target of [-pid, ...descendantsOf(pid, listProcessesNow())]) signal(target, 'SIGKILL');
}

/** The executable each CLI is installed as. */
export const agentCommand = (agent: AgentId) => (agent === 'antigravity' ? 'agy' : agent);

/**
 * Why `file` cannot start in `cwd`, or undefined when it can. Windows runs a `.cmd`
 * or `.bat` script, or anything else but a program, through cmd.exe, and cmd.exe
 * cannot work in a network folder (`\\server\share\…`): it goes on in the Windows
 * folder instead, where a CLI or a terminal would not be in the vault.
 */
export function cannotStartIn(file: string, cwd: string, platform = process.platform) {
  if (platform !== 'win32' || !/^[\\/]{2}/.test(cwd)) return undefined;
  const name = path.win32.basename(file);
  if (name.toLowerCase() === 'cmd.exe')
    return t(
      'Windows のコマンドプロンプトはネットワーク上のフォルダで作業できません。PowerShell か Git Bash を選んでください。',
      "Windows' Command Prompt cannot work in a network folder. Choose PowerShell or Git Bash.",
    );
  if (/\.(?:com|exe)$/i.test(name)) return undefined;
  return t(
    `Windows のコマンドプロンプトはネットワーク上のフォルダで作業できないため、${name} はここでは起動しません。.exe として入る版を使うか、このコンピューターのドライブにあるフォルダで使ってください。`,
    `Windows' Command Prompt cannot work in a network folder, so irori does not start ${name} here. Use a version installed as an .exe, or a folder on a drive of this computer.`,
  );
}

/**
 * Starts a program found on the search path. `unread` leaves what it prints unread and
 * unkept, with its input open and nothing written to it: a CLI's sign-in is the
 * person's with its vendor, and none of it is irori's to see (ADR 115).
 */
export function launch(
  command: string,
  args: string[],
  cwd: string,
  env = agentEnv(),
  output: 'read' | 'unread' = 'read',
) {
  // Resolved here from the search path alone: `cwd` is often a vault. A command not
  // on it is given a place that cannot exist, so Windows reports it missing (as an
  // `error` event, like any spawn) instead of finding one in `cwd`.
  const found = onSearchPath(command, env);
  // Never in the Windows folder in place of a vault on a network share.
  const refused = found && cannotStartIn(found, cwd);
  if (refused) throw Error(refused);
  const resolved =
    found ??
    (process.platform === 'win32' ? path.join(tmpdir(), 'irori-not-on-path', command) : command);
  const child = spawn(resolved, args, {
    cwd,
    env,
    stdio: output === 'unread' ? ['pipe', 'ignore', 'ignore'] : 'pipe',
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  live.add(child);
  child.once('exit', () => live.delete(child));
  child.once('error', () => {
    if (child.pid === undefined) live.delete(child);
  });
  return child;
}

/** How long a SIGTERM'd CLI gets to stop its own servers before what is left is killed. */
const grace = 2500;
/** Signals one process or group; one that is gone, or another user's, is left alone. */
function signal(pid: number, name: 'SIGTERM' | 'SIGKILL') {
  try {
    process.kill(pid, name);
  } catch {
    // ESRCH: already ended. EPERM: not ours to stop; the others still are.
  }
}
/** One running process as `ps` lists it: its parent, and when it started. */
export type Listing = Map<number, { ppid: number; start: string }>;
/**
 * A `ps -A -o pid=,ppid=,lstart=` listing. The start time tells a process from a
 * later one given its pid again; a `ps` that cannot print it leaves it empty.
 */
export function parseListing(text: string): Listing {
  const listing: Listing = new Map();
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s*(.*)$/.exec(line);
    if (match) listing.set(Number(match[1]), { ppid: Number(match[2]), start: match[3].trim() });
  }
  return listing;
}
/** The pids under `pid` in a listing, children before grandchildren. */
export function descendantsOf(pid: number, listing: Listing | string) {
  if (typeof listing === 'string') listing = parseListing(listing);
  const children = new Map<number, number[]>();
  for (const [child, { ppid }] of listing)
    children.set(ppid, [...(children.get(ppid) ?? []), child]);
  const found: number[] = [];
  for (const queue = [pid]; queue.length;) {
    const next = queue.shift()!;
    for (const child of children.get(next) ?? [])
      if (child !== pid && !found.includes(child)) {
        found.push(child);
        queue.push(child);
      }
  }
  return found;
}
const psColumns = ['pid=,ppid=,lstart=', 'pid=,ppid='];
async function listProcesses(): Promise<Listing> {
  for (const columns of psColumns)
    try {
      const { stdout } = await promisify(execFile)('ps', ['-A', '-o', columns], {
        timeout: 2000,
        maxBuffer: 16 * 1024 * 1024,
      });
      return parseListing(stdout);
    } catch {
      // Tried without the start time next; without `ps`, the group alone is killed.
    }
  return new Map();
}
function listProcessesNow(): Listing {
  for (const columns of psColumns)
    try {
      return parseListing(
        execFileSync('ps', ['-A', '-o', columns], { encoding: 'utf8', timeout: 1000 }),
      );
    } catch {
      // As above.
    }
  return new Map();
}
/** Resolves when the child has exited, or after `ms`. */
function exited(child: ChildProcess, ms: number) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      child.off('exit', done);
      resolve();
    }
    child.once('exit', done);
  });
}
/**
 * Stops a child and everything it started. On POSIX the child's process group is
 * signalled together with the descendants found first, since a command a CLI
 * detached into its own session (a dev server, an MCP server) is not in the group
 * and is reparented once the CLI dies. SIGTERM comes first, and what is still
 * there when the child has exited, or after the grace period, is killed: of the
 * descendants, only those still running since before the SIGTERM, never a new
 * process given the same pid meanwhile.
 */
export async function killTree(child: ChildProcess): Promise<void> {
  if (!child.pid) return;
  const pid = child.pid;
  if (process.platform === 'win32') {
    const kill = (name: 'SIGTERM' | 'SIGKILL') =>
      new Promise<void>((resolve) => treeKill(pid, name, () => resolve()));
    await kill('SIGTERM');
    await exited(child, grace);
    await kill('SIGKILL');
    return;
  }
  const before = await listProcesses();
  const others = descendantsOf(pid, before);
  for (const target of [-pid, ...others]) signal(target, 'SIGTERM');
  await exited(child, grace);
  signal(-pid, 'SIGKILL');
  if (!others.length) return;
  const after = await listProcesses();
  for (const target of others)
    if (after.get(target)?.start === before.get(target)!.start) signal(target, 'SIGKILL');
}

/**
 * The environment without another PowerShell's module path. Started from PowerShell 7,
 * irori carries its path, and Windows PowerShell given it loads modules it cannot use:
 * a script's `Get-FileHash` is then not found. Given none, it sets its own.
 */
export const withOwnModules = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
/** Windows PowerShell by its full path: a vault's folder never stands in for it. */
export const powershell = () =>
  path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );

/** One running process with its parent and the command line it was started with. */
export interface Running {
  pid: number;
  ppid: number;
  command: string;
}
/** A listing of `pid ppid command line` lines, as `ps -A -o pid=,ppid=,args=` prints. */
export function parseCommands(text: string): Running[] {
  const running: Running[] = [];
  for (const line of text.split('\n')) {
    // A process the system shows no command line of still has its place in the tree.
    const match = /^\s*(\d+)\s+(\d+)(?:\s+(.*?))?\s*$/.exec(line);
    if (match)
      running.push({ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] ?? '' });
  }
  return running;
}
/** Every process with its command line; undefined when the system does not answer. */
async function listCommands(): Promise<Running[] | undefined> {
  const windows = process.platform === 'win32';
  const listing =
    "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CommandLine }";
  // Windows is asked twice. `ps` is asked for lines as wide as the commands are, then
  // as it prints them: not every `ps` takes the option.
  const ways = windows
    ? Array<string[]>(2).fill(['-NoProfile', '-NonInteractive', '-Command', listing])
    : [
        ['-A', '-ww', '-o', 'pid=,ppid=,args='],
        ['-A', '-o', 'pid=,ppid=,args='],
      ];
  for (const way of ways)
    try {
      const { stdout } = await promisify(execFile)(windows ? powershell() : 'ps', way, {
        timeout: windows ? 8000 : 2000,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        ...(windows && { env: withOwnModules(process.env) }),
      });
      const running = parseCommands(stdout);
      if (running.length) return running;
    } catch {
      // Asked the next way.
    }
  return undefined;
}
/**
 * The processes under `pid` that were started with the same arguments: a launcher's
 * CLI, as an npm package's script starts its program. Anything else under it, as a
 * browser it opened, is not among them.
 */
export function sameCommandUnder(pid: number, args: string[], running: Running[]) {
  const under = new Set(
    descendantsOf(pid, new Map(running.map((one) => [one.pid, { ppid: one.ppid, start: '' }]))),
  );
  const tail = ` ${args.join(' ')}`;
  return running
    .filter((one) => under.has(one.pid) && one.command.replace(/"/g, '').trimEnd().endsWith(tail))
    .map((one) => one.pid);
}
/**
 * Stops a command that waits for the person elsewhere, as a sign-in waits for their
 * browser, and leaves what it opened: a browser started for it is its descendant, and
 * in its process group, when none was running. The child is ended, and those of its
 * descendants that were started with the same arguments. On POSIX each is asked with
 * SIGTERM and killed if still there after the grace period, told from a later process
 * given its pid by its command line; Windows has only the kill, and is listed once
 * more for a process started meanwhile. A helper the CLI started under another command
 * line is left to end by itself, and so is a launcher's CLI when the system lists no
 * processes.
 */
export async function endCommand(child: ChildProcess, args: string[]): Promise<void> {
  if (!child.pid) return;
  const pid = child.pid;
  const windows = process.platform === 'win32';
  const first = (await listCommands()) ?? [];
  const commands = new Map(first.map((one) => [one.pid, one.command]));
  const targets = new Set([pid, ...sameCommandUnder(pid, args, first)]);
  const end = async (pids: number[], name: 'SIGTERM' | 'SIGKILL') => {
    if (!pids.length) return;
    if (!windows) return pids.forEach((target) => signal(target, name));
    await promisify(execFile)(
      'taskkill',
      ['/F', ...pids.flatMap((target) => ['/PID', String(target)])],
      { timeout: 8000, windowsHide: true },
    ).catch(() => {
      // One of them had ended already; the others were still killed.
    });
  };
  /** Those of them that still run: the child by its own word, the others as listed. */
  const left = async () => {
    const now = (await listCommands()) ?? [];
    const running = new Map(now.map((one) => [one.pid, one.command]));
    // Windows keeps a process under the id of a parent that has ended.
    if (windows)
      for (const more of sameCommandUnder(pid, args, now))
        if (!targets.has(more)) {
          targets.add(more);
          commands.set(more, running.get(more)!);
        }
    return [...targets].filter((target) =>
      target === pid
        ? child.exitCode === null && child.signalCode === null
        : running.has(target) && running.get(target) === commands.get(target),
    );
  };
  const deadline = Date.now() + grace;
  await end([...targets], 'SIGTERM');
  await exited(child, grace);
  let still = await left();
  // A launcher may end at once and leave its CLI to take its time.
  while (!windows && still.length && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    still = await left();
  }
  await end(still, 'SIGKILL');
}

/** A `--version` answer is kept while the executable it came from stays the same, and this long at most. */
const versionTtl = 5 * 60 * 1000;
const versions = new Map<
  string,
  { file: string; mtimeMs: number; size: number; at: number; value: Promise<string> }
>();
/** The file `command` runs as, on the PATH the CLIs get; undefined when none is found. */
async function executable(command: string, env = agentEnv()) {
  if (path.isAbsolute(command)) return stat(command);
  const suffixes =
    process.platform === 'win32'
      ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';')]
      : [''];
  for (const dir of (env[pathKey(env)] ?? '').split(path.delimiter))
    if (dir)
      for (const suffix of suffixes) {
        const found = await stat(path.join(dir, command + suffix));
        if (found) return found;
      }
  return undefined;
}
async function stat(file: string) {
  const info = await fs.stat(file).catch(() => undefined);
  return info?.isFile() ? { file, mtimeMs: info.mtimeMs, size: info.size } : undefined;
}
/**
 * The `--version` answer irori already has for a CLI, from when it listed the
 * CLIs, without asking it again; undefined when it never asked or the answer
 * failed. A run uses it where knowing the version is worth no start of the CLI.
 */
export async function knownVersion(command: string): Promise<string | undefined> {
  return versions.get(command)?.value.catch(() => undefined);
}
/**
 * Forgets a CLI's `--version` answer, so the next asking starts the CLI: an update
 * may leave the file the search path finds as it was, as a launcher that picks the
 * newest installed version is.
 */
export function forgetVersion(command: string) {
  versions.delete(command);
}
/** The CLI's `--version` output; asked once per installed executable rather than per run. */
export async function version(command: string): Promise<string> {
  const found = await executable(command);
  const cached = found && versions.get(command);
  if (
    cached &&
    cached.file === found.file &&
    cached.mtimeMs === found.mtimeMs &&
    cached.size === found.size &&
    Date.now() - cached.at < versionTtl
  )
    return cached.value;
  const value = askVersion(command);
  if (found) {
    versions.set(command, { ...found, at: Date.now(), value });
    // A failure is asked again next time.
    value.catch(() => {
      if (versions.get(command)?.value === value) versions.delete(command);
    });
  }
  return value;
}
function askVersion(command: string): Promise<string> {
  return output(command, ['--version'], {
    cwd: process.cwd(),
    keep: 1000,
    timeout: 8000,
    timedOut: () => 'CLI version check timed out',
    failed: () => 'CLI unavailable',
  }).then((text) => text.trim());
}

/**
 * The last `keep` characters a command prints when it succeeds within `timeout`
 * milliseconds; otherwise it is stopped, and the error says `timedOut` or `failed`.
 */
export function output(
  command: string,
  args: string[],
  options: {
    cwd: string;
    keep: number;
    timeout: number;
    timedOut: () => string;
    failed: (code: number | null, stderr: string) => string;
  },
) {
  return new Promise<string>((resolve, reject) => {
    const child = launch(command, args, options.cwd);
    const text = new Tail(options.keep);
    const stderr = new Tail(2000);
    const timer = setTimeout(() => {
      void killTree(child);
      reject(Error(options.timedOut()));
    }, options.timeout);
    child.stdout!.on('data', (chunk) => text.add(String(chunk)));
    child.stderr!.on('data', (chunk) => stderr.add(String(chunk)));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      code === 0
        ? resolve(text.toString())
        : reject(Error(options.failed(code, stderr.toString())));
    });
    child.stdin!.end();
  });
}
