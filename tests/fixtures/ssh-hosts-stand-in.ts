import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { TestContext } from 'node:test';
import { RemoteHosts, type RemoteHostsOptions } from '../../src/host/remote-hosts';
import type { RemoteLauncher } from '../../src/host/remote-link';
import { attachedLine, busyLine } from '../../src/remote/protocol';
import { readFrames, writeFrame } from '../../src/remote/wire';
import type { HostEvent } from '../../src/domain/types';

// SSH hosts in this process, for what the device does with what a host says: each speaks
// the protocol of the vault host (ADR 061) and answers as the test tells it to. What a real
// vault host does is tested with `farHost` (./remote-hosts.ts).

const version = 'stand-in';

export type StandIn = ReturnType<typeof standIn>;

/** One host with one vault. `answers` replaces what it says to an operation; it may refuse. */
export function standIn(name: string, answers: Record<string, (...args: never[]) => unknown> = {}) {
  const vault = {
    schemaVersion: 1,
    scopeId: randomUUID(),
    name: `Vault of ${name}`,
    root: `/home/me/${name}`,
    contents: [],
  };
  const about = { user: 'me', hostname: name, platform: 'linux', arch: 'x64', home: '/home/me' };
  const calls: [method: string, ...args: unknown[]][] = [];
  const logins: { open: boolean; out: PassThrough }[] = [];
  /** What a login finds: the vault host, one of another version at work, or no host at all. */
  const found = { login: 'attached' as 'attached' | 'busy' | 'none' };
  let seq = 0;
  const answer = async (method: string, args: unknown[]) => {
    if (method === '$attach') return { version, about, seq, resumed: true, running: true };
    calls.push([method, ...args]);
    if (Object.hasOwn(answers, method)) return answers[method](...(args as never[]));
    return method === 'spaces' ? [vault] : null;
  };
  const run: RemoteLauncher['run'] = () => {
    const stdin = new PassThrough();
    const login = { open: true, out: new PassThrough() };
    logins.push(login);
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout: login.out,
      stderr: new PassThrough(),
      kill: () => (end(), true),
    });
    const end = () => {
      if (!login.open) return;
      login.open = false;
      login.out.end();
      child.emit('close', 0, null);
    };
    if (found.login !== 'attached') {
      if (found.login === 'busy') login.out.write(`${busyLine}\n`);
      // Once what it wrote has been read, and its starter listens.
      setImmediate(end);
      return child as unknown as ChildProcess;
    }
    login.out.write(`${attachedLine}\n`);
    readFrames(
      stdin,
      (frame) => {
        if (!('method' in frame)) return;
        const { id } = frame;
        void answer(frame.method, frame.args).then(
          (value) => writeFrame(login.out, { id, ok: true, value }),
          (error: Error) => writeFrame(login.out, { id, ok: false, error: error.message }),
        );
      },
      end,
    );
    return child as unknown as ChildProcess;
  };
  return {
    name,
    vault,
    scopeId: vault.scopeId,
    run,
    found,
    calls,
    /** The connections made to it, and how many are open. */
    logins,
    open: () => logins.filter((login) => login.open).length,
    /** Sends an event on the open connection. */
    emit: (event: HostEvent) => {
      seq++;
      for (const login of logins) if (login.open) writeFrame(login.out, { seq, event });
    },
  };
}

/**
 * The person's device with these hosts on its list, each with its vault. A host is reached by
 * its name as the destination, and as `<name>:<port>` when it has a port; `others` can be
 * reached without being listed. `logins` is where the person is asked what `ssh` asks.
 */
export async function deviceWith(
  t: TestContext,
  hosts: StandIn[],
  others: StandIn[] = [],
  logins?: RemoteHostsOptions['logins'],
) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori stand-in hosts '));
  const records = hosts.map((host) => ({
    id: randomUUID(),
    name: host.name,
    destination: host.name,
    vaults: [host.vault],
  }));
  const file = path.join(dataDir, 'remote-hosts.json');
  await writeFile(file, JSON.stringify(records));
  const events: HostEvent[] = [];
  const never = () => {
    throw Error('nothing is installed on a stand-in');
  };
  const remote = new RemoteHosts({
    dataDir,
    logins,
    launcher: ({ destination, port }) => {
      const at = port ? `${destination}:${port}` : destination;
      const host = [...hosts, ...others].find((item) => item.name === at);
      if (!host) throw Error(`No host at ${at}`);
      return { run: host.run };
    },
    payload: {
      bundle: async () => ({ version, bytes: Buffer.alloc(0) }),
      nodeVersion: 'test',
      node: never,
    },
    language: () => 'en',
    sandboxDays: async () => ({ device: 'here', days: 7 }),
    localScopes: () => [],
    emit: (event) => events.push(event),
    ask: async () => false,
  });
  t.after(async () => {
    remote.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  await remote.init();
  return { remote, events, file, id: (host: StandIn) => records[hosts.indexOf(host)].id };
}
