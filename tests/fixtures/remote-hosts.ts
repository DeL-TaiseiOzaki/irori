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

/**
 * An SSH host stood in for by this machine with another home folder: each
 * "login" is a shell there, and the vault host runs from source. Nothing is
 * sent anywhere.
 */
export async function farHost(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori remote '));
  const home = path.join(base, 'far home');
  await mkdir(home);
  // "Node" on the far side: this Node, reading TypeScript, as one small program.
  const node = path.join(base, 'node');
  await writeFile(
    node,
    `#!/bin/sh\nexec "${process.execPath}" --import "${pathToFileURL(path.resolve('node_modules/tsx/dist/loader.mjs')).href}" "$@"\n`,
    { mode: 0o700 },
  );
  const bundle = Buffer.from(
    `require(${JSON.stringify(path.resolve('src/remote/vault-host.ts'))});\n`,
  );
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
        IRORI_VAULT_HOST_IDLE_MS: '1500',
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
    // The vault host ends by itself once idle; it is not left to outlive the test.
    const pid = await readFile(path.join(home, '.irori-host/data/host.pid'), 'utf8').catch(
      () => '',
    );
    if (pid)
      try {
        process.kill(Number(pid), 'SIGTERM');
      } catch {
        // Already gone.
      }
    await new Promise((resolve) => setTimeout(resolve, 300));
    await rm(base, { recursive: true, force: true });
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
