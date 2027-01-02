// Shared by the tests of vaults on SSH hosts (tests/remote-hosts*.test.ts), which are
// split by subject so that the test runner runs them side by side.
import type { TestContext } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FileService } from '../../src/host/files';
import { RemoteHosts } from '../../src/host/remote-hosts';
import type { AgentPages } from '../../src/agents/web-pages';
import { answerPagesQuestion } from '../../src/remote/web-pages';
import type { RemoteLauncher, RemotePayload } from '../../src/host/remote-link';
import type { HostEvent } from '../../src/domain/types';

export const posixOnly = {
  skip: process.platform === 'win32' && 'the stand-in for an SSH host is a POSIX shell',
  timeout: 60000,
};
/** For a test that connects to `farHost`: this computer then runs the vault host itself. */
export const farHostOnly = {
  ...posixOnly,
  skip:
    posixOnly.skip ||
    (process.platform !== 'linux' &&
      'this computer stands in for the SSH host, and the vault host runs on Linux only'),
};

/**
 * Measured, the vault host runs from source: what a file outside the repository runs is not
 * counted. Otherwise it is the one built file, since from source each start takes seconds,
 * and each connection starts it twice (`attach`, then `serve`).
 */
const measured = !!process.env.NODE_V8_COVERAGE;

/** The one file an SSH host is sent, built with the options of scripts/build-host.mjs. */
async function vaultHostFile() {
  if (measured)
    return Buffer.from(`require(${JSON.stringify(path.resolve('src/remote/vault-host.ts'))});\n`);
  const { build } = await import('esbuild');
  const { outputFiles } = await build({
    entryPoints: ['src/remote/vault-host.ts'],
    write: false,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    external: ['node-pty', 'electron'],
    define: { 'import.meta.url': '__vaultHostUrl' },
    banner: { js: "const __vaultHostUrl = require('node:url').pathToFileURL(__filename).href;" },
    logLevel: 'error',
  });
  return Buffer.from(outputFiles[0].contents);
}
/** Made once for each test file that needs it. */
let vaultHost: Promise<Buffer> | undefined;

/** Whether a process is there; one that has ended and only waits to be collected is not. */
export async function alive(pid: number) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
  return !/\) Z /.test(stat);
}

/**
 * An SSH host stood in for by this machine with another home folder: each "login" is a
 * shell there, and the vault host is the file a host is sent. Nothing leaves this machine.
 * `idleMs` is how long the vault host stays with nothing to do and no device attached.
 */
export async function farHost(t: TestContext, { idleMs = 1500 } = {}) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori remote '));
  const home = path.join(base, 'far home');
  await mkdir(home);
  // "Node" on the far side: this Node, as one small program.
  const node = path.join(base, 'node');
  const loader = pathToFileURL(path.resolve('node_modules/tsx/dist/loader.mjs')).href;
  await writeFile(
    node,
    `#!/bin/sh\nexec "${process.execPath}" ${measured ? `--import "${loader}" ` : ''}"$@"\n`,
    { mode: 0o700 },
  );
  const bundle = await (vaultHost ??= vaultHostFile());
  const payload: RemotePayload = {
    bundle: async () => ({
      version: createHash('sha256').update(bundle).digest('hex').slice(0, 16),
      bytes: bundle,
    }),
    nodeVersion: 'test',
    node: async () => ({ binary: node }),
  };
  // The stand-in CLI, found on the far side's PATH as an installed one would be.
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'agy'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
    { mode: 0o700 },
  );
  const previous = process.env.PATH;
  process.env.PATH = bin + path.delimiter + previous;
  const logins: ChildProcess[] = [];
  // While `down`, every login fails as `ssh` does when the host cannot be reached.
  const network = { down: false };
  const launcher: RemoteLauncher = {
    run: (command) => {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        HOME: home,
        IRORI_VAULT_HOST_IDLE_MS: String(idleMs),
      };
      // What the far side deletes goes to the trash in its home, never to this machine's own.
      delete env.XDG_DATA_HOME;
      const child = spawn('sh', ['-c', network.down ? 'exit 255' : command], {
        env,
        stdio: 'pipe',
      });
      logins.push(child);
      return child;
    },
  };
  t.after(async () => {
    process.env.PATH = previous;
    // The vault host ends by itself once idle; it is not left to outlive the test, and no
    // login of a device still open starts another.
    network.down = true;
    const pid = await readFile(path.join(home, '.irori-host/data/host.pid'), 'utf8').catch(
      () => '',
    );
    if (pid && (await alive(Number(pid)))) {
      process.kill(Number(pid), 'SIGTERM');
      await until(async () => !(await alive(Number(pid))), 10000).catch(() =>
        process.kill(Number(pid), 'SIGKILL'),
      );
    }
    await rm(base, { recursive: true, force: true, maxRetries: 5 });
  });
  // A vault that exists only there.
  const code = path.join(home, 'projects', 'Code');
  await mkdir(path.join(code, 'notes'), { recursive: true });
  await writeFile(path.join(code, 'AGENTS.md'), '# Code vault\n');
  await writeFile(
    path.join(code, 'notes', 'train.md'),
    '# Training\n\nThe run uses the zebrafinch-42 seed.\n',
  );
  return { base, home, code, payload, launcher, logins, network };
}

/** The person's device, with the web pages open there. */
export async function hub(
  t: TestContext,
  far: Awaited<ReturnType<typeof farHost>>,
  pages: AgentPages = { list: async () => [], read: async () => '' },
) {
  const dataDir = path.join(far.base, 'device');
  const files = new FileService(dataDir);
  await files.init();
  const events: HostEvent[] = [];
  const asked: string[] = [];
  const remote = new RemoteHosts({
    dataDir,
    launcher: () => far.launcher,
    payload: far.payload,
    language: () => 'en',
    sandboxDays: async () => ({ device: 'here', days: 7 }),
    localScopes: () => files.list().map((space) => space.scopeId),
    emit: (event) => events.push(event),
    ask: async (host, question, params) => {
      // Of web pages nobody is asked: the device answers by itself.
      const page = await answerPagesQuestion({ question, params }, pages, (scopeId) =>
        remote.list().some((vault) => vault.scopeId === scopeId && vault.host.id === host.id),
      );
      if (page !== undefined) return page;
      asked.push(question);
      return true;
    },
  });
  await remote.init();
  t.after(() => remote.close());
  const host = await remote.saveHost({ name: 'box', destination: 'box' });
  return { dataDir, files, remote, host, events, asked };
}

export const until = async <T>(
  get: () => T | undefined | false | Promise<T | undefined | false>,
  ms = 20000,
) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await get();
    if (value) return value;
    if (Date.now() > end) throw Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
