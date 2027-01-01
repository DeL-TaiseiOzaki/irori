// What a person wrote on an SSH host while an agent worked, kept over the connection
// (tests/fixtures/remote-hosts.ts stands this machine in for the host).
import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AgentEvent, Document } from '../src/domain/types';
import type { RunFile } from '../src/domain/run-changes';
import { farHost, hub, farHostOnly, until } from './fixtures/remote-hosts';

test(
  "session work that changed on the host during a turn is not replaced by the device's, and both are kept",
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host } = await hub(t, far);
    const { scopeId } = await remote.register(host.id, far.code, 'Code', 'team');
    const session = randomUUID();
    const work = (text: string) => [{ path: 'draft.md', bytes: Buffer.from(text) }];
    const texts = (files: { path: string; bytes: Uint8Array }[]) =>
      files.map((file) => [file.path, Buffer.from(file.bytes).toString()]);
    const first = await remote.openWork(scopeId, session);
    await remote.closeWork(scopeId, first.token, work('sent\n'), false);
    const turn = await remote.openWork(scopeId, session);
    assert.equal(turn.protected, false);
    await writeFile(path.join(turn.path, 'draft.md'), 'written on the host\n');
    await assert.rejects(
      remote.closeWork(scopeId, turn.token, work('of the turn\n')),
      /changed on the SSH host/,
    );
    // It stays as it is there, and no cleanup takes it until it is sent.
    const after = await remote.openWork(scopeId, session);
    assert.deepEqual(texts(after.files), [['draft.md', 'written on the host\n']]);
    assert.equal(after.protected, true);
    // Nor does a device that lost the connection replace what the next one opened.
    const next = await remote.openWork(scopeId, session);
    await assert.rejects(remote.closeWork(scopeId, after.token, work('too late\n')), /lease/);
    await remote.closeWork(scopeId, next.token);
    const last = await remote.openWork(scopeId, session);
    assert.deepEqual(texts(last.files), [['draft.md', 'written on the host\n']]);
  },
);

test(
  'a note on a host the person saves while a run works there stays when the run is taken back',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, events } = await hub(t, far);
    const { scopeId } = await remote.register(host.id, far.code, 'Code', 'team');
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
        cwd: far.code,
        stdio: 'pipe',
      });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'x');
    const at = (name: string) => readFile(path.join(far.code, name), 'utf8').catch(() => undefined);
    const was = await at('notes/train.md');
    // The run writes two notes and works on until it is told to end.
    const go = path.join(far.base, 'go');
    const runId = await remote.agent<string>('start', [
      {
        scopeId,
        agent: 'antigravity',
        prompt: `run: echo run >> notes/train.md; echo run > made.md; while [ ! -e "${go}" ]; do sleep 0.02; done`,
      },
    ]);
    await until(async () => (await at('made.md')) === 'run\n');
    const note = await remote.read(scopeId, 'notes/train.md');
    await remote.forward<Document>(scopeId, 'save', [{ ...note, text: `${note.text}mine\n` }]);
    await writeFile(go, '');
    const done = await until(() =>
      events
        .flatMap((event): AgentEvent[] => (event.type === 'agent' ? [event.event] : []))
        .find((event) => event.runId === runId && event.type === 'done'),
    );
    assert.equal(done.outcome, 'completed', JSON.stringify(done));
    const kept = await remote.agent<RunFile[]>('runFiles', [scopeId, runId]);
    assert.equal(kept.find((file) => file.path === 'made.md')?.at, 'after');
    assert.ok(!kept.some((file) => file.path === 'notes/train.md'));
    await remote.agent('putRunFiles', [scopeId, runId, 'before']);
    assert.equal(await at('made.md'), undefined);
    assert.equal(await at('notes/train.md'), `${was}run\nmine\n`);
  },
);
