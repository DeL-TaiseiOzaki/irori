import type { ChildProcess } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { agentEnv, launch, killTree } from '../agents/process';
import { t } from '../domain/i18n';
import { gitConfigApprovals } from './config-approval';

const authentication =
  /authentication|permission denied|could not read Username|publickey|terminal prompts disabled/i;
// An HTTPS GitHub remote that refused the credentials Git offered, or had none to offer.
// "Repository not found" is how GitHub answers an account that cannot see a private repository.
const githubRefusal = (diagnostic: string) =>
  /https:\/\/(?:[^/\s@'"]*@)?github\.com[/:'"\s]/i.test(diagnostic) &&
  (authentication.test(diagnostic) ||
    /repository not found|repository '[^']*' not found/i.test(diagnostic));

/** Git refused a commit because no author name or email is configured. */
export const authorMissing = (diagnostic: string) =>
  /unable to auto-detect email|author identity unknown|empty ident name/i.test(diagnostic);

/** What the GitHub CLI fallback did before this error, which decides the advice. */
export type GitHubFallback = 'unavailable' | 'tried';

/**
 * The home directory as it appears in Git's output. A Windows home such as
 * `C:\Users\Name` is matched with either slash, in any letter case and as Git's
 * own shell writes it (`/c/Users/Name`), since Git for Windows prints paths with
 * forward slashes; any other home only as it is.
 */
function homePattern(home: string) {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const drive = /^([A-Za-z]):[\\/]/.exec(home);
  if (!drive && !/^\\\\[^\\]/.test(home)) return new RegExp(escape(home), 'g');
  const parts = home
    .slice(drive ? 2 : 0)
    .split(/[\\/]+/)
    .filter(Boolean)
    .map(escape);
  const start = drive ? `(?:${drive[1]}:|/${drive[1]})[\\\\/]+` : '[\\\\/]{2}';
  return new RegExp(start + parts.join('[\\\\/]+'), 'gi');
}

/**
 * The last lines of Git's own diagnostic, with credentials and the home directory
 * removed, so a person can see why an operation failed without it leaking a secret.
 */
export function gitDetail(diagnostic: string, home = homedir()) {
  const lines = diagnostic
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^Cloning into /.test(line));
  const homeAt = home ? homePattern(home) : undefined;
  return lines
    .slice(-4)
    .map((line) =>
      (homeAt ? line.replace(homeAt, '~') : line)
        .replace(/([a-z][\w+.-]*:\/\/)[^/\s@]*@/gi, '$1***@')
        .replace(/\b(?:gh[oprsu]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})/g, '***')
        .replace(/\b(authorization|password|token|secret)(\s*[:=]\s*)\S+/gi, '$1$2***')
        .slice(0, 300),
    )
    .join('\n');
}

export class GitError extends Error {
  // Kept out of the message and of inspection output; only the host reads it.
  readonly #diagnostic: string;
  constructor(
    readonly code: number | null,
    diagnostic: string,
    github?: GitHubFallback,
  ) {
    const hint = /non-fast-forward|fetch first|rejected/i.test(diagnostic)
      ? t('リモートに受け付けられませんでした。', 'The remote rejected this change.')
      : github === 'tried'
        ? t(
            'GitHub CLI（gh）の認証でもアクセスできませんでした（`gh auth status`）。',
            'GitHub CLI (gh) authentication could not access it either (`gh auth status`).',
          )
        : github === 'unavailable'
          ? t(
              'GitHub の認証を確認できませんでした（`gh auth login`）。',
              'Could not verify GitHub authentication (`gh auth login`).',
            )
          : authentication.test(diagnostic)
            ? t(
                'Git の認証・アクセス権に問題があります。',
                'There is a problem with Git authentication or access.',
              )
            : authorMissing(diagnostic)
              ? t(
                  'commit の作成者名とメールアドレスが未設定です。変更 の「作成者を設定…」で設定してください（このコンピューターにある vault なら、設定 → アカウント → Git の作成者 でも設定できます）。',
                  'The commit author name and email are not set. Set them with Set the author… in Changes (for a vault on this computer, Settings → Account → Git author sets them too).',
                )
              : /index.lock|another git process/i.test(diagnostic)
                ? t(
                    'Git のロックファイル（index.lock）があるため、実行できませんでした。別の Git 操作が終わるのを待ってください。どの Git も動いていなければ、中断された Git 操作が残したものです。',
                    "Git's lock file (index.lock) is in the way. Wait for the other Git operation to finish; if no Git program is running, an interrupted one left it behind.",
                  )
                : /could not resolve|unable to access|connection|repository not found|could not read from remote/i.test(
                      diagnostic,
                    )
                  ? t(
                      '接続先・ネットワーク・アクセス権を確認してから再試行してください。',
                      'Check the remote, network, and access, then try again.',
                    )
                  : t('Git 操作が完了しませんでした。', 'The Git operation did not complete.');
    // Git diagnostics may contain credential-bearing URLs, helper output and machine
    // paths; only the redacted tail travels with the advice, after a blank line.
    const detail = gitDetail(diagnostic);
    super(detail ? `${hint}\n\n${detail}` : hint);
    this.#diagnostic = diagnostic;
  }
  get diagnostic() {
    return this.#diagnostic;
  }
}

/**
 * Git itself could not be started: it is not installed, or not on the PATH irori
 * gives child processes. Vaults still open and edit as ordinary folders; only Git's
 * own features wait for it.
 */
export class GitMissingError extends Error {
  /** `developerTools`: macOS's own `git` answered that its Command Line Tools are not installed. */
  constructor(developerTools = false) {
    super(
      developerTools
        ? t(
            'Git が見つかりません。macOS の「コマンドライン・デベロッパ・ツール」をインストールすると、履歴・同期が使えるようになります。macOS が表示するインストールの確認から入れられます。',
            'Git was not found. Install the macOS Command Line Developer Tools to use history and sync; the installation prompt macOS shows installs them.',
          )
        : t(
            'Git が見つかりません。Git をインストールすると、履歴・同期が使えるようになります。',
            'Git was not found. Install Git to use history and sync.',
          ),
    );
  }
}

/** Git commands that may run a repository's hooks, whose output is the hooks' rather than Git's. */
const hookCommands = new Set([
  'am',
  'checkout',
  'cherry-pick',
  'clone',
  'commit',
  'fetch',
  'gc',
  'merge',
  'pull',
  'push',
  'rebase',
  'revert',
  'submodule',
  'switch',
]);

/**
 * Whether a failed Git command was macOS's `/usr/bin/git` without the Command Line
 * Tools: a stand-in that starts, asks macOS to install the tools and fails with
 * xcrun's or xcode-select's words instead of running Git. Such a Mac has no Git.
 * A command that may run hooks is not read this way, since a hook's own tool can
 * answer the same.
 */
export function noDeveloperTools(args: string[], diagnostic: string, platform = process.platform) {
  if (platform !== 'darwin') return false;
  const command = args.find((arg, i) => !arg.startsWith('-') && args[i - 1] !== '-c');
  if (command && hookCommands.has(command)) return false;
  const first =
    diagnostic
      .split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  return (
    /^xcrun: error: (?:invalid active developer path|active developer path .* does not exist|unable to find utility "git")/i.test(
      first,
    ) || /^xcode-select: (?:note|error): no developer tools were found/i.test(first)
  );
}

/** The GitHub CLI executable on the PATH irori gives child processes, if installed. */
export async function findGitHubCli(env = agentEnv(), platform = process.platform) {
  const search = (platform === 'win32' ? (env.Path ?? env.PATH) : env.PATH) ?? '';
  const names = platform === 'win32' ? ['gh.exe'] : ['gh'];
  for (const directory of search.split(path.delimiter).filter(path.isAbsolute))
    for (const name of names) {
      const candidate = path.join(directory, name);
      try {
        if ((await fs.stat(candidate)).isFile()) {
          await fs.access(candidate, platform === 'win32' ? constants.F_OK : constants.X_OK);
          return candidate;
        }
      } catch {
        // Not here; keep looking.
      }
    }
}

/**
 * One invocation's configuration that makes the GitHub CLI the only credential
 * helper for https://github.com. The empty value clears helpers from every other
 * configuration file for that host only, so a stale keychain entry cannot answer first.
 * Nothing is written to the person's Git configuration, and irori never sees the token.
 */
export function githubCredentialConfig(gh: string) {
  const helper = `!'${gh.replace(/'/g, `'\\''`)}' auth git-credential`;
  return [
    '-c',
    'credential.https://github.com.helper=',
    '-c',
    `credential.https://github.com.helper=${helper}`,
  ];
}

type RunOptions = {
  input?: string;
  network?: boolean;
  codes?: number[];
  inspection?: boolean;
  /** How long the operation may take, in milliseconds, instead of the default for its kind. */
  timeout?: number;
  /** How much it may print, in bytes, instead of the default for its kind. */
  limit?: number;
  /** Stops the operation, with the reason it was aborted with. */
  signal?: AbortSignal;
};
type ProcessSlots = {
  limit: number;
  running: number;
  waiting: { owner: GitProcess; resolve: () => void; reject: (e: Error) => void }[];
};

export class GitProcess {
  // Network operations can wait for 90 seconds. Separate global limits leave
  // local status and repository inspection runnable throughout those waits.
  private static local: ProcessSlots = { limit: 4, running: 0, waiting: [] };
  private static network: ProcessSlots = { limit: 2, running: 0, waiting: [] };
  private closed = false;
  private children = new Set<ChildProcess>();
  constructor(
    private command = 'git',
    private githubCli: () => Promise<string | undefined> = () => findGitHubCli(),
  ) {}
  async run(cwd: string, args: string[], options: RunOptions = {}) {
    return (await this.bytes(cwd, args, options)).toString('utf8');
  }
  /** What the operation prints as it is, for a file's content. */
  async bytes(cwd: string, args: string[], options: RunOptions = {}) {
    // A repository's own configuration that runs programs runs only as the person allowed.
    await gitConfigApprovals()?.check(cwd);
    try {
      return await this.once(cwd, args, options);
    } catch (error) {
      // A person signed in with `gh auth login` often has not also run `gh auth setup-git`.
      // Network operations against an HTTPS GitHub remote then retry once with gh's
      // credentials, without changing their Git configuration.
      if (!options.network || !(error instanceof GitError) || !githubRefusal(error.diagnostic))
        throw error;
      const gh = await this.githubCli();
      if (!gh) throw new GitError(error.code, error.diagnostic, 'unavailable');
      try {
        return await this.once(cwd, [...githubCredentialConfig(gh), ...args], options);
      } catch (retry) {
        if (retry instanceof GitError && githubRefusal(retry.diagnostic))
          throw new GitError(retry.code, retry.diagnostic, 'tried');
        throw retry;
      }
    }
  }
  private acquire(slots: ProcessSlots, signal?: AbortSignal) {
    if (this.closed) return Promise.reject(Error('Git process is closed'));
    if (slots.running < slots.limit) {
      slots.running++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      // Stopped while it waits, it leaves the line; one that has begun is not in it.
      const stopped = () => {
        const at = slots.waiting.indexOf(entry);
        if (at < 0) return;
        slots.waiting.splice(at, 1);
        reject(signal!.reason);
      };
      const entry = {
        owner: this,
        resolve: () => {
          signal?.removeEventListener('abort', stopped);
          resolve();
        },
        reject,
      };
      slots.waiting.push(entry);
      signal?.addEventListener('abort', stopped);
    });
  }
  private async once(cwd: string, args: string[], options: RunOptions) {
    const slots = options.network ? GitProcess.network : GitProcess.local;
    await this.acquire(slots, options.signal);
    try {
      if (this.closed) throw Error('Git process is closed');
      options.signal?.throwIfAborted();
      return await this.execute(cwd, args, options);
    } finally {
      const next = slots.waiting.shift();
      if (next) next.resolve();
      else slots.running--;
    }
  }
  private execute(cwd: string, args: string[], options: RunOptions) {
    const env = agentEnv();
    for (const key of Object.keys(env))
      if (
        key.startsWith('GIT_') &&
        (options.inspection ||
          ![
            'GIT_SSH',
            'GIT_SSH_COMMAND',
            'GIT_ASKPASS',
            'GIT_CONFIG_GLOBAL',
            'GIT_CONFIG_SYSTEM',
            'GIT_CONFIG_NOSYSTEM',
          ].includes(key))
      )
        delete env[key];
    env.GIT_TERMINAL_PROMPT = '0';
    env.GIT_OPTIONAL_LOCKS = '0';
    env.GIT_MERGE_AUTOEDIT = 'no';
    env.GIT_PAGER = 'cat';
    env.LC_ALL = 'C';
    const child = launch(
      this.command,
      [
        '--no-pager',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'color.ui=false',
        '-c',
        'protocol.ext.allow=never',
        ...args,
      ],
      cwd,
      env,
    );
    this.children.add(child);
    const limit = options.limit ?? (options.inspection ? 1 : 4) * 1024 * 1024;
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0,
        diagnostic = '',
        failure: Error | undefined;
      let stopping: Promise<void> | undefined;
      const stop = (error: Error) => {
        failure ??= error;
        stopping ??= killTree(child);
        void stopping.catch(() => {});
      };
      const timer = setTimeout(
        () => stop(Error(t('Git 操作が時間切れになりました。', 'The Git operation timed out.'))),
        options.timeout ?? (options.inspection ? 8000 : options.network ? 90000 : 30000),
      );
      const aborted = () => stop(options.signal!.reason as Error);
      options.signal?.addEventListener('abort', aborted, { once: true });
      child.stdout?.on('data', (bytes: Buffer) => {
        size += bytes.length;
        if (size > limit)
          stop(Error(t('Git の表示上限を超えました。', "This exceeds Git's display limit.")));
        else chunks.push(bytes);
      });
      child.stderr?.on('data', (bytes: Buffer) => {
        diagnostic = (diagnostic + bytes.toString()).slice(-16000);
      });
      child.stdin?.on('error', () => {});
      child.on('error', (error: NodeJS.ErrnoException) => {
        failure ??=
          error.code === 'ENOENT'
            ? new GitMissingError()
            : Error(t('Git を起動できません。', 'Could not start Git.'));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', aborted);
        void (async () => {
          await stopping;
          if (failure) throw failure;
          if (!(options.codes ?? [0]).includes(code ?? -1)) {
            if (noDeveloperTools(args, diagnostic)) throw new GitMissingError(true);
            throw new GitError(code, diagnostic);
          }
          return Buffer.concat(chunks);
        })()
          .finally(() => this.children.delete(child))
          .then(resolve, reject);
      });
      child.stdin?.end(options.input);
    });
  }
  async close() {
    this.closed = true;
    for (const slots of [GitProcess.local, GitProcess.network])
      slots.waiting = slots.waiting.filter((entry) => {
        if (entry.owner !== this) return true;
        entry.reject(Error('Git process is closed'));
        return false;
      });
    await Promise.all([...this.children].map(killTree));
  }
}

/**
 * Whether Git can be used on this device: `git --version` runs in `cwd`, a
 * folder that is not a repository. A Git that is missing or will not start
 * counts as none, as the first-run guide offers (ADR 080).
 */
export async function gitInstalled(cwd: string, process = new GitProcess()) {
  try {
    await process.run(cwd, ['--version'], { inspection: true });
    return true;
  } catch {
    return false;
  } finally {
    await process.close();
  }
}
