// The connection to an SSH host's vault host itself (ADR 061 D4, D5): what the first login
// puts there, and what one device gives up to the next. tests/fixtures/remote-hosts.ts stands
// this machine in for the host.
import './fixtures/own-git-config';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RemoteLink, type RemoteLauncher } from '../src/host/remote-link';
import type { Space } from '../src/domain/types';
import type { VaultHostEvent } from '../src/remote/protocol';
import { farHost, hub, farHostOnly, until } from './fixtures/remote-hosts';

/** The Node of a host as its release packs it: the program among files irori has no use for. */
async function release(far: Awaited<ReturnType<typeof farHost>>) {
  const top = path.join(far.base, 'release', 'node-fixture-linux');
  await mkdir(path.join(top, 'bin'), { recursive: true });
  await writeFile(path.join(top, 'README.md'), '# Node\n');
  await writeFile(path.join(top, 'bin', 'npm'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const { binary } = (await far.payload.node('x64')) as { binary: string };
  // Not a program until the host makes it one.
  await writeFile(path.join(top, 'bin', 'node'), await readFile(binary), { mode: 0o644 });
  const archive = path.join(far.base, 'node-fixture-linux.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', path.dirname(top), path.basename(top)]);
  return { archive, member: 'node-fixture-linux/bin/node' };
}

test(
  'the Node of a released archive is taken out on the host alone, made a program there, and runs the vault host',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const sent = await release(far);
    far.payload.node = async () => sent;
    const { remote, host } = await hub(t, far);
    const { state, about } = await remote.connect(host.id);
    assert.deepEqual([state, about?.home], ['connected', far.home]);
    const there = path.join(far.home, '.irori-host', 'node');
    assert.deepEqual(await readdir(there), ['test']);
    assert.deepEqual((await readdir(path.join(there, 'test'))).sort(), ['node', 'node.whole']);
    assert.equal((await stat(path.join(there, 'test', 'node'))).mode & 0o777, 0o700);
  },
);

test(
  'a login shell that greets the person first does not keep irori from the host',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { run } = far.launcher;
    far.launcher.run = (command) =>
      run(`echo "Welcome to box."; echo; printf "Maintenance on Friday\\r\\n"; ${command}`);
    const { remote, host } = await hub(t, far);
    assert.equal((await remote.connect(host.id)).state, 'connected');
    const vault = await remote.register(host.id, far.code, 'Code');
    assert.match((await remote.read(vault.scopeId, 'notes/train.md')).text, /zebrafinch-42/);
  },
);

/**
 * Logins that stop once half of a part is sent: `half` ends the login there, or sends the
 * rest later. A part is one piece here; a real one arrives in many.
 */
const atHalf = (
  { run }: RemoteLauncher,
  part: 'archive' | 'binary' | 'bundle',
  half: (login: ChildProcess, rest: () => void) => void,
): RemoteLauncher => ({
  run: (command) => {
    const login = run(command);
    const write = login.stdin!.write.bind(login.stdin!);
    let next = false;
    login.stdin!.write = ((...args: Parameters<typeof write>) => {
      if (!next) {
        next = new RegExp(`^${part} \\d+( \\S+)?\\n$`).test(String(args[0]));
        return write(...args);
      }
      next = false;
      const bytes = Buffer.from(args[0] as Uint8Array);
      const middle = Math.floor(bytes.length / 2);
      write(bytes.subarray(0, middle));
      half(login, () => write(bytes.subarray(middle)));
      return true;
    }) as typeof write;
    return login;
  },
});

test(
  'a host irori cannot be put on says why, and is connected to once that is mended',
  farHostOnly,
  async (t) => {
    type Far = Awaited<ReturnType<typeof farHost>>;
    /** Another answer of `uname` on the host; gives what takes it away again. */
    const machine = async (far: Far, system: string, arch: string) => {
      const file = path.join(far.base, 'bin', 'uname');
      await writeFile(file, `#!/bin/sh\n[ "$1" = -s ] && echo ${system} || echo ${arch}\n`, {
        mode: 0o700,
      });
      return () => rm(file);
    };
    /** A file where the host would keep a part. */
    const inTheWay = async (far: Far, part: string) => {
      const file = path.join(far.home, '.irori-host', part);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, '');
      return () => rm(file);
    };
    /** The connection drops halfway: the host's shell reads the end of its input. */
    const cut = (far: Far, part: Parameters<typeof atHalf>[1]) => {
      const { run } = far.launcher;
      far.launcher.run = atHalf({ run }, part, (login) => login.stdin!.end()).run;
      return () => (far.launcher.run = run);
    };
    const cases: [says: string, refused: RegExp, spoil: (far: Far) => Promise<() => unknown>][] = [
      [
        'another system',
        /（Darwin arm64）.*対応していません/,
        (far) => machine(far, 'Darwin', 'arm64'),
      ],
      [
        'another processor',
        /（Linux riscv64）.*対応していません/,
        (far) => machine(far, 'Linux', 'riscv64'),
      ],
      ['no place for Node', /部品を置けませんでした/, (far) => inTheWay(far, 'node')],
      ['no place for the vault host', /部品を置けませんでした/, (far) => inTheWay(far, 'bin')],
      [
        'an archive without Node',
        /部品を置けませんでした/,
        async (far) => {
          const sent = await release(far);
          far.payload.node = async () => ({ ...sent, member: 'node-fixture-linux/bin/other' });
          return () => (far.payload.node = async () => sent);
        },
      ],
      [
        'a login that ends before all of Node is there',
        /部品を置けませんでした/,
        async (far) => {
          // It ends once irori has begun to send Node, not at a time: before that the login
          // would only be one that could not be made. Where `sh` is dash, the starter goes on
          // without it and reads the end of its input.
          const { run } = far.launcher;
          far.launcher.run = (command) => {
            const login = run(command);
            const write = login.stdin!.write.bind(login.stdin!);
            login.stdin!.write = ((...args: Parameters<typeof write>) => {
              if (/^binary \d+\n$/.test(String(args[0]))) login.kill('SIGKILL');
              return write(...args);
            }) as typeof write;
            return login;
          };
          return () => (far.launcher.run = run);
        },
      ],
      [
        'a login cut halfway through Node',
        /部品を置けませんでした/,
        async (far) => cut(far, 'binary'),
      ],
      [
        'a login cut halfway through the archive of Node',
        /部品を置けませんでした/,
        async (far) => {
          const sent = await release(far);
          far.payload.node = async () => sent;
          return cut(far, 'archive');
        },
      ],
      [
        'a login cut halfway through the vault host',
        /部品を置けませんでした/,
        async (far) => cut(far, 'bundle'),
      ],
    ];
    for (const [says, refused, spoil] of cases)
      await t.test(says, async (t) => {
        const far = await farHost(t);
        const mend = await spoil(far);
        const { remote, host } = await hub(t, far);
        await assert.rejects(remote.connect(host.id), refused);
        const [{ state, detail }] = remote.hosts();
        assert.equal(state, 'error');
        assert.match(detail ?? '', refused);
        await mend();
        assert.equal((await remote.connect(host.id)).state, 'connected');
      });
  },
);

test(
  'a part of irori that an earlier irori left cut on a host is sent there again, and a whole one is not',
  farHostOnly,
  async (t) => {
    const half = (bytes: Buffer) => bytes.subarray(0, Math.floor(bytes.length / 2));
    const none = () => Buffer.alloc(0);
    const as = (bytes: Buffer) => bytes;
    const cases: [says: string, node: typeof as, bundle: typeof as, sent: string[]][] = [
      ['both whole', as, as, []],
      ['half of Node', half, as, ['binary']],
      ['nothing of Node', none, as, ['binary']],
      ['half of the vault host', as, half, ['bundle']],
      ['nothing of the vault host', as, none, ['bundle']],
    ];
    for (const [says, node, bundle, expected] of cases)
      await t.test(says, async (t) => {
        const far = await farHost(t);
        const there = path.join(far.home, '.irori-host');
        const { binary } = (await far.payload.node('x64')) as { binary: string };
        const { version, bytes } = await far.payload.bundle();
        await mkdir(path.join(there, 'node', 'test'), { recursive: true });
        await mkdir(path.join(there, 'bin', version), { recursive: true });
        await writeFile(path.join(there, 'node', 'test', 'node'), node(await readFile(binary)), {
          mode: 0o700,
        });
        await writeFile(path.join(there, 'bin', version, 'vault-host.cjs'), bundle(bytes));
        const sent: string[] = [];
        const { run } = far.launcher;
        far.launcher.run = (command) => {
          const login = run(command);
          const write = login.stdin!.write.bind(login.stdin!);
          login.stdin!.write = ((...args: Parameters<typeof write>) => {
            const [, part] = /^(archive|binary|bundle) \d+/.exec(String(args[0])) ?? [];
            if (part) sent.push(part);
            return write(...args);
          }) as typeof write;
          return login;
        };
        const { remote, host } = await hub(t, far);
        assert.equal((await remote.connect(host.id)).state, 'connected');
        assert.deepEqual(sent, expected);
      });
  },
);

test(
  'what a login that was killed left on the host is removed days later, and what one may still be writing is not',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const there = path.join(far.home, '.irori-host', 'node');
    await mkdir(path.join(there, 'test.new', 'bin'), { recursive: true });
    await mkdir(path.join(there, 'test'));
    for (const name of ['node.new', 'node.old.new', 'node.now.new'])
      await writeFile(path.join(there, 'test', name), 'half');
    const before = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    for (const name of ['test.new', 'test/node.new', 'test/node.old.new'])
      await utimes(path.join(there, name), before, before);
    const { remote, host } = await hub(t, far);
    assert.equal((await remote.connect(host.id)).state, 'connected');
    assert.deepEqual(await readdir(there), ['test']);
    assert.deepEqual((await readdir(path.join(there, 'test'))).sort(), [
      'node',
      'node.now.new',
      'node.whole',
    ]);
  },
);

/** A device of the person's on that host; `answer` is what it says to what the host asks. */
function device(t: TestContext, far: Awaited<ReturnType<typeof farHost>>, answer: unknown) {
  const heard: [seq: number, event: VaultHostEvent][] = [];
  const asked: [question: string, params: unknown][] = [];
  const made = { heard, asked, closed: false };
  const link: RemoteLink = new RemoteLink({
    launcher: far.launcher,
    payload: far.payload,
    language: () => 'en',
    sandboxDays: async () => ({ device: 'here', days: 7 }),
    onEvent: (event) => heard.push([link.seq!, event]),
    ask: async (question, params) => {
      // Of web pages nobody is asked: the device answers by itself.
      if (question === 'webPages') return undefined;
      asked.push([question, params]);
      return answer;
    },
    onProgress: () => {},
    onClosed: () => (made.closed = true),
  });
  t.after(() => link.close());
  return Object.assign(made, { link });
}

test(
  'a login that is cut while another puts irori on the same host does not touch what that one is writing',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const held: { login: ChildProcess; rest: () => void }[] = [];
    const launcher = atHalf(far.launcher, 'binary', (login, rest) => held.push({ login, rest }));
    // Should this fail halfway, no login is left waiting for its rest.
    t.after(() => far.logins.forEach((login) => login.stdin!.end()));
    const first = device(t, { ...far, launcher }, null);
    const second = device(t, { ...far, launcher }, null);
    const there = path.join(far.home, '.irori-host', 'node', 'test');
    const cut = assert.rejects(first.link.connect(), /部品を置けませんでした/);
    await until(() => held.length === 1);
    const connected = second.link.connect();
    connected.catch(() => {});
    await until(() => held.length === 2);
    // Each has begun a file of its own, and neither is in Node's place.
    await until(async () => (await readdir(there).catch(() => [])).length === 2);
    assert.equal(existsSync(path.join(there, 'node')), false);
    held[0].login.stdin!.end();
    await cut;
    held[1].rest();
    assert.equal((await connected).about.home, far.home);
    assert.deepEqual((await readdir(there)).sort(), ['node', 'node.whole']);
  },
);

test(
  'a device that attaches takes the place of the one before it, hears what it missed once and in order, and is asked what is still unanswered (protocol fixture)',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const first = device(t, far, new Promise(() => {}));
    await first.link.connect();
    const { scopeId } = await first.link.request<Space>('registerVault', [
      far.code,
      'Code',
      null,
      null,
    ]);
    // Three events that differ: a run each, with words of its own.
    const said = () =>
      first.heard.flatMap(([, event]) =>
        event.type === 'agent' && event.event.type === 'done' ? [event.event.outcome] : [],
      );
    for (const count of [1, 2, 3]) {
      const prompt = `run: echo run-${count}`;
      await first.link.request('start', [{ scopeId, agent: 'antigravity', prompt }]);
      await until(() => said().length === count);
    }
    // Then what the host asks before a run, which the first device leaves open.
    await mkdir(path.join(far.code, '.agents'));
    await writeFile(path.join(far.code, '.agents', 'hooks.json'), '{"hooks":{}}');
    const prompt = `run: echo agreed > agreed.txt`;
    await first.link.request('start', [{ scopeId, agent: 'antigravity', prompt }]);
    await until(() => first.asked.length);

    const second = device(t, far, true);
    const known = Math.floor(first.heard.length / 2);
    second.link.seq = first.heard[known - 1][0];
    const { resumed } = await second.link.connect();
    assert.equal(resumed, true);
    await until(() => first.closed);
    await assert.rejects(first.link.request('spaces', []), /接続が切れました/);

    const missed = first.heard.slice(known);
    await until(() => second.heard.length >= missed.length);
    assert.deepEqual(second.heard.slice(0, missed.length), missed);
    // The question comes again, and the answer given here is the one the run waits for.
    await until(() => existsSync(path.join(far.code, 'agreed.txt')));
    assert.deepEqual(second.asked, first.asked);
    assert.equal(first.asked[0][0], 'approveConfig');
    const numbers = second.heard.map(([seq]) => seq);
    assert.deepEqual(
      numbers,
      numbers.map((_, at) => numbers[0] + at),
    );
  },
);
