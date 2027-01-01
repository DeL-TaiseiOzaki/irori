// A task the irori agent hands to a vault on an SSH host waits for the Git operation at
// work there, as a person's own run is refused meanwhile (tests/vault-host-guards.test.ts).
// The vault host decides it by itself (src/remote/host.ts), so it runs here in this process.
import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { HandOffResult } from '../src/agents/remote-vaults';
import type { GitStatus } from '../src/domain/git';
import type { Space } from '../src/domain/types';
import { createVaultHost } from '../src/remote/host';
import { posixOnly, until } from './fixtures/remote-hosts';

test(
  'a task handed to a vault on an SSH host starts once the commit under way there is done (protocol fixture)',
  posixOnly,
  async (t) => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori hand-off Git ')));
    const previous = process.env.PATH;
    t.after(async () => {
      process.env.PATH = previous;
      await rm(base, { recursive: true, force: true, maxRetries: 5 });
    });
    const bin = path.join(base, 'bin');
    const root = path.join(base, 'Code');
    for (const folder of [bin, root]) await mkdir(folder);
    await writeFile(
      path.join(bin, 'agy'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
      { mode: 0o700 },
    );
    process.env.PATH = bin + path.delimiter + previous;
    const host = await createVaultHost({
      dataDir: path.join(base, 'host'),
      emit: () => {},
      ask: async () => true,
    });
    t.after(() => host.close());
    const call = <T = GitStatus>(method: string, ...args: unknown[]) =>
      host.call(method, args) as Promise<T>;
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    // The stand-in logs into the vault; that is no change of the vault's.
    await writeFile(path.join(root, '.gitignore'), 'fixture-requests.jsonl\n');
    await writeFile(path.join(root, 'note.md'), 'one\n');
    const { scopeId } = await call<Space>('registerVault', root, 'Code');
    git('add', '.');

    // The commit goes on once `go` is there, and has ended when the task may start.
    const [holding, go, began] = ['holding', 'go', 'began'].map((name) => path.join(base, name));
    t.after(() => writeFile(go, '').catch(() => {}));
    await writeFile(
      path.join(root, '.git/hooks/pre-commit'),
      `#!/bin/sh\n: > '${holding}'\nuntil [ -e '${go}' ]; do sleep 0.05; done\n`,
      { mode: 0o755 },
    );
    const seen = await call('gitStatus', scopeId);
    const committing = call('gitCommit', scopeId, 'One', seen.version);
    await until(() => existsSync(holding));
    const handed = call<{ runId: string }>('handOff', {
      scopeId,
      agent: 'antigravity',
      access: 'full-access',
      task: `run: git log --format=%s > '${began}'`,
    });
    // The host answers the hand-off once its run has started: none has while Git works.
    let started = false;
    void handed.then(() => (started = true));
    await call('gitStatus', scopeId);
    assert.deepEqual([started, host.running, existsSync(began)], [false, false, false]);

    await writeFile(go, '');
    assert.equal((await committing).head?.length, 40);
    const { outcome } = await call<HandOffResult>('awaitHandOff', (await handed).runId);
    assert.equal(outcome, 'completed');
    // It found the commit made.
    assert.equal(await readFile(began, 'utf8'), 'One\n');
  },
);
