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
  'what rewrites the files of a vault on an SSH host waits for the sub-session at work there: pull, merge, a switch of branch and undo (protocol fixture)',
  posixOnly,
  async (t) => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), 'irori sub-session Git ')));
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
    // The host's own part of irori, without the connection to it.
    const host = await createVaultHost({
      dataDir: path.join(base, 'host'),
      emit: () => {},
      ask: async () => true,
    });
    t.after(() => host.close());
    const call = <T = GitStatus>(method: string, ...args: unknown[]) =>
      host.call(method, args) as Promise<T>;
    const { scopeId } = await call<Space>('registerVault', root, 'Code');
    const seen = () => call('gitStatus', scopeId);

    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
        { cwd, encoding: 'utf8', stdio: 'pipe' },
      ).trim();
    const note = path.join(root, 'note.md');
    const draft = path.join(root, 'draft.md');
    const words = async () => [await readFile(note, 'utf8'), await readFile(draft, 'utf8')];
    // The stand-in logs into the vault; that is no change of the vault's.
    await writeFile(path.join(root, '.gitignore'), 'fixture-requests.jsonl\n');
    await writeFile(note, 'one\n');
    await writeFile(draft, 'first\n');
    const origin = path.join(base, 'origin.git');
    git(base, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'One');
    git(root, 'remote', 'add', 'origin', origin);
    git(root, 'push', '-q', '-u', 'origin', 'main');
    git(root, 'branch', 'side');
    // Someone else's change waits to be pulled, and the draft has one of its own here.
    const elsewhere = path.join(base, 'elsewhere');
    git(base, 'clone', '-q', origin, elsewhere);
    await writeFile(path.join(elsewhere, 'note.md'), 'two\n');
    git(elsewhere, 'commit', '-qam', 'Two');
    git(elsewhere, 'push', '-q');
    await writeFile(draft, 'being written\n');

    // The task the irori agent hands works until the test lets it end, then reads the note.
    const [began, go] = ['began', 'go'].map((name) => path.join(base, name));
    const { runId } = await call<{ runId: string }>('handOff', {
      scopeId,
      agent: 'antigravity',
      access: 'full-access',
      task: `run: touch '${began}'; until [ -f '${go}' ]; do sleep 0.05; done; cat note.md draft.md`,
    });
    await until(() => existsSync(began));
    const head = git(root, 'rev-parse', 'HEAD');
    // A fetch changes none of the vault's files, so it goes on beside the work.
    const { version, behind } = await call('gitSync', scopeId, 'fetch', (await seen()).version);
    assert.equal(behind, 1);
    const rewriting: [name: string, method: string, ...args: unknown[]][] = [
      ['pull', 'gitSync', scopeId, 'pull', version],
      ['merge', 'gitSync', scopeId, 'merge', version],
      ['switch of branch', 'gitSwitchBranch', scopeId, 'side', version],
      ['undo', 'gitDiscard', scopeId, 'draft.md', version],
    ];
    for (const [name, method, ...args] of rewriting) {
      await assert.rejects(call(method, ...args), /この vault のエージェント/, name);
      assert.deepEqual(await words(), ['one\n', 'being written\n'], name);
    }
    assert.deepEqual(
      [git(root, 'rev-parse', 'HEAD'), git(root, 'branch', '--show-current')],
      [head, 'main'],
    );
    await writeFile(go, '');
    const { report } = await call<HandOffResult>('awaitHandOff', runId);
    assert.equal(report, 'one\nbeing written\n');

    // Its work done, each goes on.
    const undone = await call('gitDiscard', scopeId, 'draft.md', (await seen()).version);
    assert.deepEqual(await words(), ['one\n', 'first\n']);
    const pulled = await call('gitSync', scopeId, 'pull', undone.version);
    assert.deepEqual(await words(), ['two\n', 'first\n']);
    assert.equal((await call('gitSwitchBranch', scopeId, 'side', pulled.version)).branch, 'side');
  },
);
