import type { ChildProcess } from 'node:child_process';
import { promises as fs, accessSync, constants, existsSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  agentCommand,
  agentEnv,
  endCommand,
  forgetVersion,
  killTree,
  launch,
  onSearchPath,
  powershell,
  refreshSearchPath,
  withOwnModules,
} from '../agents/process';
import { Tail } from '../agents/tail';
import { t } from '../domain/i18n';
import {
  accountCommandLine,
  accountCommands,
  accountFolderVariables,
  takesAccounts,
  type AccountAgent,
  type AccountNames,
  type Provider,
  type ProviderTask,
} from '../domain/providers';
import { agentIds, agentNames, type AgentId, type AgentInfo } from '../domain/types';
import type { CliAccounts } from './cli-accounts';

/** A sign-in in progress: its process, whether it was stopped, and the stopping under way. */
interface SignIn {
  child?: ChildProcess;
  stopped: boolean;
  ending?: Promise<void>;
}

/** A vendor's installer script: where it is fetched, and what it is run with. */
export interface Installer {
  url: string;
  shell: 'bash' | 'sh' | 'powershell';
  env?: Record<string, string>;
}

/**
 * The installers the vendors' own pages give, read on 2026-12-31 (ADR 115): the
 * script each says to pipe into a shell, for macOS and Linux and for Windows.
 */
export const vendorInstallers: Record<AgentId, { unix: Installer; windows: Installer }> = {
  claude: {
    unix: { url: 'https://claude.ai/install.sh', shell: 'bash' },
    windows: { url: 'https://claude.ai/install.ps1', shell: 'powershell' },
  },
  codex: {
    // Without this its script asks questions, and nothing is there to answer.
    unix: {
      url: 'https://chatgpt.com/codex/install.sh',
      shell: 'sh',
      env: { CODEX_NON_INTERACTIVE: '1' },
    },
    windows: {
      url: 'https://chatgpt.com/codex/install.ps1',
      shell: 'powershell',
      env: { CODEX_NON_INTERACTIVE: '1' },
    },
  },
  antigravity: {
    unix: { url: 'https://antigravity.google/cli/install.sh', shell: 'bash' },
    windows: { url: 'https://antigravity.google/cli/install.ps1', shell: 'powershell' },
  },
};

/**
 * The npm package a CLI can also be installed as; the Antigravity CLI has none.
 * `allowScripts` is the vendor's own instruction for npm 12, which runs a package's
 * install step only when the package is allowed by name.
 */
const npmPackages: Partial<Record<AgentId, { name: string; allowScripts?: boolean }>> = {
  claude: { name: '@anthropic-ai/claude-code', allowScripts: true },
  codex: { name: '@openai/codex' },
};

/**
 * What Homebrew calls each CLI: the casks Anthropic and OpenAI name, and Codex's
 * formula. Another name in Homebrew's folders is another program, as a version
 * manager whose launcher stands before the CLI.
 */
const brewNames: Partial<Record<AgentId, RegExp>> = {
  claude: /^claude-code(@latest)?$/,
  codex: /^codex$/,
};

const installerSchema = z
  .object({
    url: z.string().url(),
    shell: z.enum(['bash', 'sh', 'powershell']),
    env: z.record(z.string(), z.string()).optional(),
  })
  .strict();
/**
 * The stand-in installers a source run names in `IRORI_TEST_CLI_INSTALLERS`, as JSON
 * by CLI, so that a test installs nothing real. A packaged app never reads it.
 */
export function testInstallers(text: string | undefined) {
  if (!text) return undefined;
  return z
    .object(Object.fromEntries(agentIds.map((id) => [id, installerSchema.optional()])))
    .strict()
    .parse(JSON.parse(text)) as Partial<Record<AgentId, Installer>>;
}

/** An installer is a script of some kilobytes; more than this is not one. */
const scriptLimit = 1024 * 1024;
const fetchTimeout = 60_000;
/** An installer downloads the CLI itself, on any connection. */
const workTimeout = 15 * 60_000;
/** How long a program's last words are waited for once it has ended. */
const drainTime = 500;
/** A sign-in waits for the person in their browser; after this it is stopped. */
const signInTimeout = 5 * 60_000;
const signOutTimeout = 60_000;
/** How long a CLI is waited for when asked whether an account is signed in. */
const statusTimeout = 15_000;
/** How long that answer is kept: a sign-in made in a terminal shows when the settings open. */
const statusKept = 60_000;

export interface ProviderSetupOptions {
  /** Each CLI as irori finds it now. */
  agents: () => Promise<AgentInfo[]>;
  /** Where each installer is fetched instead of the vendor's; a test names a local one. */
  installers?: Partial<Record<AgentId, Installer>>;
  fetch?: typeof fetch;
  /** Told every CLI as it is when an installation or an update starts or ends. */
  changed?: (providers: Provider[]) => void;
  /** The environment the CLIs are looked for and run in; irori's own unless a test contains it. */
  env?: () => NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** How long one installer or update may take. */
  timeout?: number;
  /** How long a sign-in waits for the person. */
  signInTimeout?: number;
  /** How long a CLI may take to say whether an account is signed in. */
  statusTimeout?: number;
  /** Whether a conversation or a routine is using the CLI now, under that account. */
  running?: (id: AgentId, account?: string) => boolean;
  /** The further accounts of the CLIs on this device; without them each CLI has its own alone. */
  accounts?: CliAccounts;
  /**
   * An account was signed in to, signed out of or removed: what was read of the CLI
   * for it, as the models it offers, is read again.
   */
  accountChanged?: (id: AgentId, account?: string) => void;
}

/** An account of a CLI as a key: the CLI's own under its name, a further one under both. */
const accountKey = (id: AgentId, account?: string) => (account ? `${id}\n${account}` : id);

/** How a found CLI is updated: the program to run and its arguments. */
export interface UpdatePlan {
  command: string;
  args: string[];
}

/** How the files are read; a test stands in for the disk. */
export interface Disk {
  real: (file: string) => string;
  exists: (file: string) => boolean;
  /** Whether the person may change what a folder holds, as an update must. */
  writable: (folder: string) => boolean;
}
/**
 * Whether a folder is one of Windows' own, where only an administrator installs.
 * Windows answers that a person may write to them, and refuses when they try.
 */
export function inSystemFolder(folder: string, env: NodeJS.ProcessEnv = process.env) {
  const at = folder.toLowerCase();
  return ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'SystemRoot']
    .map((name) => env[name]?.replace(/[\\/]+$/, '').toLowerCase())
    .some((root) => !!root && (at === root || at.startsWith(root + '\\')));
}
const disk: Disk = {
  real: realpathSync,
  exists: existsSync,
  writable: (folder) => {
    if (process.platform === 'win32' && inSystemFolder(folder)) return false;
    try {
      accessSync(folder, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
};

/**
 * How the CLI at `file` is updated (ADR 115), or undefined when irori cannot. One
 * Homebrew keeps is updated by `brew`, and one inside an npm package by npm into
 * the prefix it is in, as the vendors say; any other by its own `update`, which is
 * what the vendors' installers set up. One kept by WinGet or by the system's
 * packages, or in a folder the person may not change, is updated the way it was
 * installed: there Claude Code's `update` ends well having changed nothing.
 */
export function updatePlan(
  id: AgentId,
  file: string,
  platform: NodeJS.Platform = process.platform,
  { real, exists, writable }: Disk = disk,
): UpdatePlan | undefined {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  let target = file;
  try {
    target = real(file);
  } catch {
    // A file that cannot be followed is taken as it is.
  }
  // Homebrew first: what is in its folders is Homebrew's to change, an npm package included.
  const brew = /[\\/](Caskroom|Cellar)[\\/]([^\\/]+)[\\/]/.exec(target);
  if (brew) {
    // Another program of Homebrew's stands before the CLI: the CLI's own update, through it.
    if (!brewNames[id]?.test(brew[2]!)) return { command: file, args: ['update'] };
    return writable(paths.dirname(target))
      ? {
          command: 'brew',
          args: ['upgrade', ...(brew[1] === 'Caskroom' ? ['--cask'] : []), brew[2]!],
        }
      : undefined;
  }
  const npm = npmPackages[id];
  if (npm) {
    const folder = paths.join('node_modules', ...npm.name.split('/'));
    // A link into the package (macOS, Linux), or npm's shim beside `node_modules` (Windows),
    // where the folder is itself: one a version manager links is the folder it leads to.
    const at = target.indexOf(paths.sep + folder + paths.sep);
    const root = at >= 0 ? target.slice(0, at) : paths.dirname(target);
    const inPackage = at >= 0 || exists(paths.join(root, folder));
    // npm keeps global packages in `<prefix>/lib` except on Windows.
    const prefix =
      platform === 'win32' ? root : paths.basename(root) === 'lib' ? paths.dirname(root) : '';
    if (inPackage && prefix) {
      // Everything npm replaces: the package, the folder it is listed in, and its launcher's.
      const kept = paths.join(root, folder);
      const changed = [
        paths.join(root, 'node_modules'),
        paths.dirname(kept),
        kept,
        platform === 'win32' ? prefix : paths.join(prefix, 'bin'),
      ];
      return changed.every(writable)
        ? {
            command: 'npm',
            args: [
              'install',
              '-g',
              '--prefix',
              prefix,
              ...(npm.allowScripts ? [`--allow-scripts=${npm.name}`] : []),
              `${npm.name}@latest`,
            ],
          }
        : undefined;
    }
  }
  if (/[\\/]WinGet[\\/]/i.test(target) || !writable(paths.dirname(target))) return undefined;
  return { command: file, args: ['update'] };
}

/** A command line as a person would type it: an argument with a space is quoted, its path as it is. */
const typed = (command: string, args: string[]) =>
  [command, ...args]
    .map((word) => (/\s/.test(word) ? `"${word.replace(/"/g, '\\"')}"` : word))
    .join(' ');

/**
 * What a program printed last, without the colours a terminal would draw it in, and
 * without what may be a credential: an address's user and password, and a value
 * named as a token, a password or a secret. The home folder reads `~`.
 */
export function lastWords(text: string, home = homedir()) {
  const lines = text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-12)
    .map((line) =>
      (home ? line.split(home).join('~') : line)
        .replace(/([a-z][\w+.-]*:\/\/)[^/\s@]*@/gi, '$1***@')
        // A header's value is its scheme and the credential after it: all of it goes.
        .replace(/\b(authorization)(["']?\s*[:=]\s*).*/gi, '$1$2***')
        // Whatever the name is part of, as `_password` and `client_secret` are, quoted or not.
        // A value in quotes goes up to its closing quote, spaces and escaped quotes with it.
        .replace(
          /([\w-]*(?:password|passwd|token|secret|api[_-]?key)[\w-]*["']?\s*[:=]\s*)(?:(["'])(?:(?!\2)\\?.)+|[^\s"']+)/gi,
          '$1$2***',
        ),
    );
  return lines.join('\n').slice(-1500);
}

/**
 * Installs and updates the CLIs when the person asks in the settings (ADR 115): the
 * vendor's own installer, and the CLI's own update. Nothing is bundled or kept by
 * irori; the CLI lands where its vendor puts it, where a terminal finds it too.
 */
export class ProviderSetup {
  private tasks = new Map<AgentId, ProviderTask>();
  /** The further account a CLI's task is about. */
  private taskAccounts = new Map<AgentId, string>();
  /** The accounts being signed out of or removed: no run starts with one meanwhile. */
  private held = new Set<string>();
  /**
   * Whether each CLI said an account is signed in, by the file that was asked: its
   * own account under the CLI's name, a further one under the CLI's and its own.
   */
  private answers = new Map<
    string,
    { file: string; at: number; value: Promise<boolean | undefined> }
  >();
  /** The lists asked for to tell the windows, and the latest of them told. */
  private asked = 0;
  private told = 0;
  /** The sign-in in progress for a CLI, and whether the person stopped it. */
  private signIns = new Map<AgentId, SignIn>();
  /**
   * An installer or an update is running: quitting irori would stop it halfway. A
   * sign-in that is stopped leaves nothing behind.
   */
  get busy() {
    return [...this.tasks.values()].some((task) => task === 'install' || task === 'update');
  }
  private platform: NodeJS.Platform;
  private env: () => NodeJS.ProcessEnv;
  constructor(private options: ProviderSetupOptions) {
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? (() => agentEnv());
  }

  /**
   * Each CLI with what its button would run, whether an account is signed in, and what
   * is being done to it now. `fresh` asks each CLI about its account again, as when the
   * settings open: the person may have signed in or out in a terminal.
   */
  async list(fresh = false): Promise<Provider[]> {
    const env = this.env();
    const infos = await this.options.agents();
    if (fresh) this.answers.clear();
    // Looked for after the CLIs answered: one that answered is there to be found.
    const rows = await Promise.all(
      infos.map(async (info) => {
        const file = onSearchPath(agentCommand(info.id), env, this.platform);
        const available = info.available && !!file;
        const { further, unread } = await this.further(info.id);
        // A CLI that is being installed, updated or signed in to is not asked meanwhile.
        const asked = available && !this.tasks.has(info.id);
        const [signedIn, ...others] = await Promise.all(
          [undefined, ...further].map(async (account) =>
            asked
              ? this.signedIn(
                  info.id,
                  file,
                  account ? await this.under(info.id, account.id, env) : env,
                  account?.id,
                )
              : undefined,
          ),
        );
        return { info, file, available, signedIn, further, unread, others };
      }),
    );
    // What goes on is read once every CLI has answered: a list says a task only while
    // it goes on, and is never older in that than one made before it.
    return rows.map(({ info, file, available, signedIn, further, unread, others }) => {
      const task = this.tasks.get(info.id);
      const taskAccount = task && this.taskAccounts.get(info.id);
      const command = this.command(info.id, file);
      return {
        id: info.id,
        // A program that is there but does not answer is found, and not available.
        found: !!file,
        available,
        version: file ? info.version : '',
        ...(command && { command }),
        ...(signedIn !== undefined && !task && { signedIn }),
        ...(task && { task }),
        ...(taskAccount && { taskAccount }),
        ...(further.length > 0 && {
          accounts: further.map(({ id, name }, index) => ({
            id,
            name,
            ...(others[index] !== undefined && !task && { signedIn: others[index] }),
          })),
        }),
        ...(unread && { accountsUnread: true as const }),
      };
    });
  }

  /**
   * The further accounts of a CLI. A list that cannot be read shows none and says so
   * (`unread`), and the CLIs are kept as before; adding or changing an account says why
   * it cannot.
   */
  private async further(id: AgentId) {
    try {
      return { further: (await this.options.accounts?.of(id)) ?? [] };
    } catch {
      return { further: [], unread: true as const };
    }
  }
  /**
   * Whether an account is being signed out of or removed: a run that would start with
   * it waits, so none finds its sign-in or its folder gone under it.
   */
  holds(id: AgentId, account?: string) {
    return this.held.has(accountKey(id, account));
  }
  /**
   * Holds an account for a sign-out or a removal, unless a run uses it. Asked and held
   * in one step: a run that starts after it finds the account held.
   */
  private hold(id: AgentId, account: string | undefined, refusal: string) {
    if (this.options.running?.(id, account)) throw Error(refusal);
    const key = accountKey(id, account);
    this.held.add(key);
    return () => {
      this.held.delete(key);
      this.forget(id);
      this.options.accountChanged?.(id, account);
    };
  }
  /** The command to run in a terminal for what irori ran: a further account's names its folder. */
  private commandLine(
    id: AgentId,
    what: 'signIn' | 'signOut',
    env: NodeJS.ProcessEnv,
    account: string | undefined,
  ) {
    const folder = account && takesAccounts(id) ? env[accountFolderVariables[id]] : undefined;
    // PowerShell's line names the home folder by the variable a terminal is given as irori
    // has it: where irori has none, the line has the folder written out.
    const home =
      this.platform === 'win32'
        ? (Object.entries(env).find(([name]) => name.toUpperCase() === 'USERPROFILE')?.[1] ?? '')
        : homedir();
    return folder && takesAccounts(id)
      ? furtherAccountCommandLine(id, what, folder, this.platform, home)
      : accountCommandLine(id, what);
  }
  /** The environment a CLI uses a further account in: irori's, with the account's folder named. */
  private async under(id: AgentId, account: string | undefined, env = this.env()) {
    if (!account) return env;
    if (!(await this.options.accounts?.has(id, account)))
      throw Error(t('このアカウントはもうありません。', 'This account is no longer there.'));
    return { ...env, ...(await this.options.accounts!.env(id, account)) };
  }
  /** What a CLI said of its accounts is asked again. */
  private forget(id: AgentId) {
    for (const key of this.answers.keys())
      if (key === id || key.startsWith(`${id}\n`)) this.answers.delete(key);
  }

  /**
   * Whether the CLI says an account is signed in, by how its status command ends.
   * What it prints, which names the account, is not read. Undefined when it gave no
   * such answer, as a version without the command does.
   */
  private signedIn(id: AgentId, file: string, env: NodeJS.ProcessEnv, account?: string) {
    const key = accountKey(id, account);
    const kept = this.answers.get(key);
    if (kept && kept.file === file && Date.now() - kept.at < statusKept) return kept.value;
    let slow = false;
    const value = new Promise<boolean | undefined>((resolve) => {
      let child: ChildProcess;
      try {
        child = launch(file, accountCommands[id].status, homedir(), env, 'unread');
      } catch {
        return resolve(undefined);
      }
      const answer = (signedIn: boolean | undefined) => {
        clearTimeout(timer);
        resolve(signedIn);
      };
      const timer = setTimeout(() => {
        slow = true;
        resolve(undefined);
        void killTree(child);
      }, this.options.statusTimeout ?? statusTimeout);
      child.on('error', () => answer(undefined));
      child.on('exit', (code) => answer(code === 0 ? true : code === 1 ? false : undefined));
      child.stdin?.end();
    });
    this.answers.set(key, { file, at: Date.now(), value });
    // An answer that did not come is asked for again next time. A CLI that was waited
    // for to the end is not waited for again with every list, only when asked afresh.
    void value.then((answer) => {
      if (answer === undefined && !slow && this.answers.get(key)?.value === value)
        this.answers.delete(key);
    });
    return value;
  }

  private installer(id: AgentId): Installer {
    return (
      this.options.installers?.[id] ??
      vendorInstallers[id][this.platform === 'win32' ? 'windows' : 'unix']
    );
  }

  /**
   * What the button runs for the CLI as it stands: its installer when it is missing,
   * else its update; undefined for a found CLI irori cannot update.
   */
  private command(id: AgentId, file: string | undefined) {
    if (file) {
      const plan = updatePlan(id, file, this.platform);
      return plan && typed(plan.command === file ? agentCommand(id) : plan.command, plan.args);
    }
    // With what the installer is given, so that a terminal runs the same.
    const { url, shell, env } = this.installer(id);
    const given = Object.entries(env ?? {});
    return shell === 'powershell'
      ? [...given.map(([name, value]) => `$env:${name}='${value}';`), `irm ${url} | iex`].join(' ')
      : `curl -fsSL ${url} | ${[...given.map(([name, value]) => `${name}=${value}`), shell].join(' ')}`;
  }

  /** Runs the vendor's installer for a CLI that is not found. One that is found is left as it is. */
  install(id: AgentId) {
    return this.work(id, 'install', undefined, async () => {
      if (onSearchPath(agentCommand(id), this.env(), this.platform)) return;
      const installer = this.installer(id);
      const script = await this.script(installer.url);
      // A folder of its own: the script is run from a file nothing else can have written.
      const folder = await fs.mkdtemp(path.join(tmpdir(), 'irori-cli-install-'));
      try {
        const windows = installer.shell === 'powershell';
        const file = path.join(folder, windows ? 'install.ps1' : 'install.sh');
        await fs.writeFile(file, script, { mode: 0o700 });
        const given = { ...this.env(), ...installer.env };
        await this.run(
          windows ? powershell() : installer.shell,
          windows ? ['-NoProfile', '-NonInteractive', '-Command', runFetched] : [file],
          windows ? { ...withOwnModules(given), [fetchedScript]: file } : given,
          (code, said) =>
            failed(
              t(
                `${agentNames[id]} のインストーラーが失敗しました${ended(code)}。`,
                `The ${agentNames[id]} installer failed${ended(code)}.`,
              ),
              said,
            ),
        );
      } finally {
        await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
      }
      // An installer adds its folder to the person's Path, which irori started without.
      const found = () => onSearchPath(agentCommand(id), this.env(), this.platform);
      await refreshSearchPath(true);
      // A reading already under way may have begun before the installer ended.
      if (!found()) await refreshSearchPath(true);
      if (!found())
        throw Error(
          t(
            `インストーラーは終わりましたが、${agentNames[id]} が見つかりません。`,
            `The installer finished, but ${agentNames[id]} is not found.`,
          ),
        );
    });
  }

  /** Runs the found CLI's update. */
  update(id: AgentId) {
    return this.work(id, 'update', undefined, async () => {
      const env = this.env();
      const file = onSearchPath(agentCommand(id), env, this.platform);
      if (!file)
        throw Error(t(`${agentNames[id]} が見つかりません。`, `${agentNames[id]} is not found.`));
      const plan = updatePlan(id, file, this.platform);
      if (!plan)
        throw Error(
          t(
            `${agentNames[id]} は、入れた方法で更新してください。irori からは更新できない場所にあります。`,
            `Update ${agentNames[id]} the way it was installed. It is where irori cannot update it.`,
          ),
        );
      if (plan.command !== file && !onSearchPath(plan.command, env, this.platform))
        throw Error(
          t(
            `${agentNames[id]} は ${plan.command} で入っていますが、${plan.command} が見つかりません。`,
            `${agentNames[id]} was installed with ${plan.command}, which is not found.`,
          ),
        );
      await this.run(plan.command, plan.args, env, (code, said) =>
        failed(
          t(
            `${agentNames[id]} の更新が失敗しました${ended(code)}。`,
            `Updating ${agentNames[id]} failed${ended(code)}.`,
          ),
          said,
        ),
      );
    });
  }

  /**
   * Starts the CLI's own sign-in, which opens its vendor's page in the person's
   * browser, and waits for it to end (ADR 115). irori gives it nothing and reads
   * nothing of it: the account, and what the vendor hands the CLI, stay between them.
   * A further account is signed in to in its own folder.
   */
  signIn(id: AgentId, account?: string) {
    return this.work(id, 'signIn', account, async () => {
      const env = await this.under(id, account);
      const file = this.found(id, env);
      const state: SignIn = { stopped: false };
      this.signIns.set(id, state);
      try {
        await this.run(
          file,
          accountCommands[id].signIn,
          env,
          (code) =>
            toldToRun(
              t(
                `${agentNames[id]} にログインできませんでした${ended(code)}。`,
                `Signing in to ${agentNames[id]} failed${ended(code)}.`,
              ),
              // What the CLI said was not read: the person sees it by running this.
              this.commandLine(id, 'signIn', env, account),
            ),
          {
            unread: true,
            timeout: this.options.signInTimeout ?? signInTimeout,
            started: (child) => (state.child = child),
          },
        );
      } catch (error) {
        // Stopped by the person: nothing failed.
        if (state.stopped) return;
        throw error;
      } finally {
        this.signIns.delete(id);
        this.forget(id);
        this.options.accountChanged?.(id, account);
      }
      // A CLI may end well when it is stopped.
      if (state.stopped) return;
      // Only the CLI's own word that nobody is signed in says so.
      if ((await this.signedIn(id, file, env, account)) === false)
        throw toldToRun(
          t(
            `${agentNames[id]} のログインが完了しませんでした。`,
            `Signing in to ${agentNames[id]} was not completed.`,
          ),
          this.commandLine(id, 'signIn', env, account),
        );
    });
  }

  /** Stops a sign-in that waits for the person. Anything else is left to end. */
  async stop(id: AgentId) {
    await this.end(id);
    return this.list();
  }

  /** irori is quitting: a sign-in that waits is ended, and the browser it opened stays. */
  async close() {
    await Promise.all([...this.signIns.keys()].map((id) => this.end(id)));
  }

  /** Ends the CLI's sign-in alone: the browser it opened may be among what it started. */
  private async end(id: AgentId) {
    const state = this.signIns.get(id);
    if (!state) return;
    state.stopped = true;
    // Stopped once, and waited for by whoever asks again: irori quitting just after.
    state.ending ??= state.child
      ? endCommand(state.child, accountCommands[id].signIn)
      : Promise.resolve();
    await state.ending;
  }

  /** Runs the CLI's own sign-out, of a further account in its folder. */
  signOut(id: AgentId, account?: string) {
    return this.work(id, 'signOut', account, async () => {
      const env = await this.under(id, account);
      const file = this.found(id, env);
      const release = this.hold(
        id,
        account,
        t(
          `${agentNames[id]} は実行中です。終わってからログアウトしてください。`,
          `${agentNames[id]} is running. Sign out when it has finished.`,
        ),
      );
      try {
        await this.run(
          file,
          accountCommands[id].signOut,
          env,
          (code) =>
            toldToRun(
              t(
                `${agentNames[id]} からログアウトできませんでした${ended(code)}。`,
                `Signing out of ${agentNames[id]} failed${ended(code)}.`,
              ),
              this.commandLine(id, 'signOut', env, account),
            ),
          { unread: true, timeout: signOutTimeout },
        );
      } finally {
        release();
      }
    });
  }

  /** A further account of a CLI, named by the person: an empty folder until it is signed in to. */
  async addAccount(id: AgentId, name: string) {
    await this.store().add(id, name);
    return this.changed();
  }

  async renameAccount(id: AgentId, account: string, name: string) {
    await this.store().rename(id, account, name);
    return this.changed();
  }

  /**
   * Removes a further account with its folder. The CLI is asked to sign out of it
   * first, so what the vendor keeps of the sign-in ends too where the CLI does that;
   * the folder goes whether or not the CLI answered.
   */
  removeAccount(id: AgentId, account: string) {
    return this.work(id, 'signOut', account, async () => {
      const store = this.store();
      const env = await this.under(id, account);
      const release = this.hold(
        id,
        account,
        t(
          `${agentNames[id]} はこのアカウントで実行中です。終わってから削除してください。`,
          `${agentNames[id]} is running with this account. Remove it when it has finished.`,
        ),
      );
      try {
        const file = onSearchPath(agentCommand(id), env, this.platform);
        try {
          if (file)
            await this.run(file, accountCommands[id].signOut, env, () => Error(), {
              unread: true,
              timeout: signOutTimeout,
            });
        } catch {
          // Nobody was signed in, or the CLI could not say: the folder is removed all the same.
        }
        await store.remove(id, account);
      } finally {
        release();
      }
    });
  }

  /** The further accounts of each CLI by name, read from irori's list alone. */
  async accountNames(): Promise<AccountNames> {
    const names: AccountNames = {};
    for (const id of agentIds) {
      // A list that cannot be read has no names to give: the window keeps what it knew.
      const accounts = (await this.options.accounts?.of(id)) ?? [];
      if (accounts.length) names[id] = accounts.map(({ id, name }) => ({ id, name }));
    }
    return names;
  }

  private store() {
    const store = this.options.accounts;
    if (!store)
      throw Error(
        t('この端末ではアカウントを追加できません。', 'Accounts cannot be added on this device.'),
      );
    return store;
  }
  /** The list after the accounts changed, told to every window. */
  private async changed() {
    const turn = ++this.asked;
    const list = await this.list();
    this.say(turn, list);
    return list;
  }

  /** The CLI's file on the search path; its absence is said in irori's words. */
  private found(id: AgentId, env: NodeJS.ProcessEnv) {
    const file = onSearchPath(agentCommand(id), env, this.platform);
    if (!file)
      throw Error(t(`${agentNames[id]} が見つかりません。`, `${agentNames[id]} is not found.`));
    return file;
  }

  /** One thing at a time for a CLI; answers with every CLI as it is afterwards. */
  private async work(
    id: AgentId,
    task: ProviderTask,
    account: string | undefined,
    action: () => Promise<void>,
  ) {
    if (this.tasks.has(id))
      throw Error(
        t(
          `${agentNames[id]} は作業中です。終わるまでお待ちください。`,
          `${agentNames[id]} is being worked on. Wait for it to finish.`,
        ),
      );
    this.tasks.set(id, task);
    if (account) this.taskAccounts.set(id, account);
    void this.tell();
    try {
      await action();
    } finally {
      this.tasks.delete(id);
      this.taskAccounts.delete(id);
      // The CLI is asked its version again, whatever file the search path still finds,
      // and about its accounts when its files may have changed.
      forgetVersion(agentCommand(id));
      if (task === 'install' || task === 'update') this.forget(id);
      void this.tell();
    }
    const list = await this.list();
    const cli = list.find((item) => item.id === id);
    if (!cli?.found || cli.available) return list;
    // A program just written can be slow to start the first time, as while a virus scanner
    // reads it, and its version is not waited for that long: it is asked once more.
    const turn = ++this.asked;
    const again = await this.list();
    this.say(turn, again);
    return again;
  }

  /** Every window learns of it, so one that did not ask shows the same. */
  private async tell() {
    if (!this.options.changed) return;
    const turn = ++this.asked;
    try {
      this.say(turn, await this.list());
    } catch {
      // A window reads the list again when its settings open.
    }
  }
  /**
   * Tells a list its turn was taken for before it was made. One that took longer to
   * make than a list asked for after it is not told: it may be from before a change
   * the later one has.
   */
  private say(turn: number, list: Provider[]) {
    if (turn < this.told) return;
    this.told = turn;
    this.options.changed?.(list);
  }

  /**
   * The installer script as its vendor serves it. A vendor's HTTPS address is followed
   * only through HTTPS, hop by hop, and the script is read no further than its limit.
   */
  private async script(url: string) {
    const refused = () =>
      Error(
        t(
          'インストーラーを取得できませんでした。接続を確認してください。',
          'The installer could not be fetched. Check the connection.',
        ),
      );
    const request = this.options.fetch ?? fetch;
    const signal = AbortSignal.timeout(fetchTimeout);
    const secure = new URL(url).protocol === 'https:';
    let next = url;
    for (let hop = 0; hop < 6; hop++) {
      const target = new URL(next);
      if ((secure && target.protocol !== 'https:') || target.username || target.password)
        throw refused();
      const response = await request(target.href, {
        signal,
        redirect: 'manual',
        credentials: 'omit',
      }).catch(() => {
        throw refused();
      });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        void response.body?.cancel().catch(() => {});
        try {
          next = new URL(location, target).href;
        } catch {
          throw refused();
        }
        continue;
      }
      // A page in place of the script, as a sign-in wall or a block gives, is not run.
      const page = /html/i.test(response.headers.get('content-type') ?? '');
      if (!response.ok || !response.body || page) {
        void response.body?.cancel().catch(() => {});
        throw refused();
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { value, done } = await reader.read().catch(() => {
            throw refused();
          });
          if (done) break;
          size += value.byteLength;
          if (size > scriptLimit) throw refused();
          chunks.push(value);
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
      const body = Buffer.concat(chunks);
      // An empty answer would run as a script that does nothing and ends well.
      if (!body.length || /^\s*<(!doctype|html)\b/i.test(body.subarray(0, 200).toString('latin1')))
        throw refused();
      return body;
    }
    throw refused();
  }

  /**
   * Runs a program to its end in the person's home folder, with nothing to read.
   * `unread` leaves what it prints unread and its input open, as a sign-in needs.
   */
  private run(
    command: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    failure: (code: number | null, said: string) => Error,
    how: { unread?: boolean; timeout?: number; started?: (child: ChildProcess) => void } = {},
  ) {
    return new Promise<void>((resolve, reject) => {
      const child = launch(command, args, homedir(), env, how.unread ? 'unread' : 'read');
      how.started?.(child);
      const said = new Tail(4000);
      let over = false;
      let drain: ReturnType<typeof setTimeout> | undefined;
      const end = (settle: () => void) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        clearTimeout(drain);
        settle();
      };
      const timer = setTimeout(
        () => {
          if (over) return;
          over = true;
          clearTimeout(drain);
          // Not over until the program is: a second press must not run beside the first.
          // A command for the person's account is ended alone, with what it opened left.
          void (how.unread ? endCommand(child, args) : killTree(child)).finally(() =>
            reject(Error(t('時間内に終わりませんでした。', 'It did not finish in time.'))),
          );
        },
        how.timeout ?? this.options.timeout ?? workTimeout,
      );
      const finished = (code: number | null) =>
        end(() => (code === 0 ? resolve() : reject(failure(code, said.toString()))));
      child.stdout?.on('data', (chunk) => said.add(String(chunk)));
      child.stderr?.on('data', (chunk) => said.add(String(chunk)));
      child.on('error', (error) => end(() => reject(error)));
      child.on('close', finished);
      // A program that left something running with its output open has ended all the same.
      child.on('exit', (code) => {
        if (!over) drain = setTimeout(() => finished(code), drainTime);
      });
      // A sign-in's input stays open and unwritten: closed, the CLI may take it as an answer.
      if (!how.unread) child.stdin!.end();
    });
  }
}

/** How a program ended, where it said: one a signal stopped gave no code. */
const ended = (code: number | null) =>
  code === null ? '' : t(`（終了コード ${code}）`, ` (exit code ${code})`);
/** irori's words for a failure and, after a blank line, the program's own last words. */
const failed = (words: string, said: string) =>
  Error([words, lastWords(said)].filter(Boolean).join('\n\n'));
/** The same with the command to run in a terminal, which is irori's own and is not cut. */
const toldToRun = (words: string, command: string) => Error(`${words}\n\n${command}`);

/**
 * The command for a further account as a person would type it in a terminal: the
 * CLI's own, told the account's folder by its vendor's variable. The bare command
 * is the CLI's own account's, so a terminal would sign in to or out of that one. The
 * home folder is the shell's own word for it. On Windows the line is PowerShell's,
 * where the variable stays set for that terminal, and it begins so that Git Bash refuses
 * the whole of it, as Command Prompt does: Git Bash would read the line piece by piece
 * and run the command with no folder named.
 */
export function furtherAccountCommandLine(
  id: AccountAgent,
  what: 'signIn' | 'signOut',
  folder: string,
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
) {
  const inHome = !!home && folder.startsWith(home) && /^[\\/]/.test(folder.slice(home.length));
  const rest = inHome ? folder.slice(home.length) : folder;
  const line = accountCommandLine(id, what);
  const name = accountFolderVariables[id];
  // Inside double quotes, where the shell still reads its word for the home folder: the
  // variable Node reads it from, since Windows PowerShell's `$HOME` is the home drive's.
  // PowerShell ends such a string at a curly quote too.
  if (platform === 'win32')
    return `& { $env:${name} = "${inHome ? '${env:USERPROFILE}' : ''}${rest.replace(/[`$"“”„]/g, '`$&')}"; ${line} }`;
  // What a shell would read inside double quotes stands in single ones, which read nothing.
  const value = /[\\"$`!]/.test(rest)
    ? `${inHome ? '"$HOME"' : ''}'${rest.replaceAll("'", `'\\''`)}'`
    : `"${inHome ? '$HOME' : ''}${rest}"`;
  return `${name}=${value} ${line}`;
}

/** Where the fetched script is, for the command below: a path is never written into a command. */
const fetchedScript = 'IRORI_CLI_INSTALLER';
/**
 * What `irm <address> | iex` does, as the vendors give it, with the script irori
 * fetched: its text is run, so the device's policy for script files does not apply
 * to it any more than to theirs.
 */
const runFetched = `Invoke-Expression (Get-Content -Raw -Encoding UTF8 -LiteralPath $env:${fetchedScript})`;
