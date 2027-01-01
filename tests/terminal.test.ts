import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { TerminalService } from '../src/terminal/service';
import { FileService } from '../src/host/files';
import { hostArguments } from '../src/domain/host-requests';

const windows = process.platform === 'win32';

async function until(what: string, check: () => Promise<boolean> | boolean) {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    assert(Date.now() < deadline, `${what} within 10 s`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** The terminals of a device with one vault, and what they print, consumed as xterm does. */
async function fixture(t: TestContext, agentRoot?: (scopeId: string) => string | undefined) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori terminal 日本語 '));
  // The start files of the person running the tests are not this shell's.
  const home = process.env.HOME;
  process.env.HOME = path.join(base, 'home');
  await mkdir(process.env.HOME);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const vault = path.join(base, 'KB with spaces');
  await mkdir(vault);
  const { scopeId } = await files.register(vault, 'Terminal test', 'personal');
  const shown = { output: '', exited: false };
  let unread = 0;
  const terminals = new TerminalService(
    files,
    (event) => {
      if (event.type === 'exit') return void (shown.exited = true);
      shown.output += event.data;
      unread += event.data.length;
      // Read only once so much waits that the service has stopped the shell's output.
      if (unread < 100_000) return;
      const read = unread;
      unread = 0;
      setImmediate(() => terminals.acknowledge(event.id, read));
    },
    agentRoot,
  );
  t.after(async () => {
    await terminals.closeAll();
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    await rm(base, { recursive: true, force: true });
  });
  const shells = await terminals.available();
  // The person's own shell may ask a question when it starts without its files, as zsh does.
  const shell = windows
    ? shells[0]
    : shells.find(({ id }) => ['bash', 'dash', 'sh'].includes(path.basename(id)));
  assert(shell, 'a shell of this computer is found');
  return { base, vault, scopeId, shell: shell.id, terminals, shown };
}

test('only a shell found on this computer opens, only in a registered vault, and a request to it is bounded', async (t) => {
  const { vault, scopeId, shell, terminals } = await fixture(t);
  await assert.rejects(
    terminals.open(scopeId, '/not-a-detected-shell', 80, 24),
    /シェルが見つかりません/,
  );
  await assert.rejects(terminals.open('foreign-scope', shell, 80, 24));
  assert.equal(terminals.busy, false);
  const session = await terminals.open(scopeId, shell, 80, 24);
  assert.equal(session.cwd, vault);
  assert(hostArguments.resizeTerminal.safeParse([session.id, 100, 30]).success);
  assert(!hostArguments.resizeTerminal.safeParse([session.id, 0, 30]).success);
  assert(hostArguments.writeTerminal.safeParse([session.id, 'x'.repeat(65536)]).success);
  assert(!hostArguments.writeTerminal.safeParse([session.id, 'x'.repeat(65537)]).success);
});

test('four terminals are open at most, and one that is closed gives its place to another', async (t) => {
  const { scopeId, shell, terminals } = await fixture(t);
  const open = () => terminals.open(scopeId, shell, 80, 24);
  // Asked for at once, as two windows may: each counts those before it.
  const asked = await Promise.allSettled([open(), open(), open(), open(), open()]);
  assert.deepEqual(
    asked.map(({ status }) => status),
    ['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled', 'rejected'],
  );
  await assert.rejects(open(), /ターミナルは同時に4つまで開けます/);
  const [first] = asked;
  assert(first.status === 'fulfilled');
  await terminals.close(first.value.id);
  const another = await open();
  assert(terminals.isOpen(another.id));
  await assert.rejects(open(), /ターミナルは同時に4つまで開けます/);
});

test("what is typed runs in the vault's folder at the terminal's size, and large output arrives whole", async (t) => {
  const { vault, scopeId, shell, terminals, shown } = await fixture(t);
  const { id } = await terminals.open(scopeId, shell, 80, 24);
  terminals.resize(id, 100, 30);
  terminals.write(
    id,
    windows
      ? 'Set-Content -LiteralPath \'terminal 日本語.txt\' -Value "端末から保存 $([Console]::WindowHeight) $([Console]::WindowWidth)" -Encoding utf8\r'
      : 'echo "端末から保存 $(stty size)" > \'terminal 日本語.txt\'\r',
  );
  await until('the file is saved in the vault', async () =>
    (await readFile(path.join(vault, 'terminal 日本語.txt'), 'utf8').catch(() => '')).includes(
      '端末から保存 30 100',
    ),
  );
  shown.output = '';
  terminals.write(
    id,
    windows
      ? "[Console]::Write(('x' * 300000) + 'FLOW_' + 'DONE')\r"
      : "head -c 300000 /dev/zero | tr '\\0' x; printf '\\nFLOW_%s\\n' DONE\r",
  );
  await until('the end of the output is shown', () => shown.output.includes('FLOW_DONE'));
  assert((shown.output.match(/x/g) ?? []).length >= 300_000, `${shown.output.length} arrived`);
});

test("a shell gets the person's own environment without what is irori's alone", async (t) => {
  const irori = [
    'IRORI_GOOGLE_CLIENT_ID',
    'IRORI_GOOGLE_CLIENT_SECRET',
    'IRORI_BUILD_GOOGLE_CLIENT_ID',
    'IRORI_BUILD_GOOGLE_CLIENT_SECRET',
    'ELECTRON_RUN_AS_NODE',
    'NODE_OPTIONS',
  ];
  const { vault, scopeId, shell, terminals } = await fixture(t);
  const before = { ...process.env };
  t.after(() => {
    for (const name of [...irori, 'PERSONS_OWN'])
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
  });
  for (const name of irori) process.env[name] = `synthetic-${name}`;
  process.env.PERSONS_OWN = 'kept';
  const { id } = await terminals.open(scopeId, shell, 80, 24);
  terminals.write(
    id,
    windows
      ? 'Get-ChildItem Env: | ForEach-Object { $_.Name + "=" + $_.Value } | Set-Content part; Move-Item part seen\r'
      : 'env > part; mv part seen\r',
  );
  let seen: string[] = [];
  await until('the shell says its environment', async () => {
    seen = (await readFile(path.join(vault, 'seen'), 'utf8').catch(() => '')).split(/\r?\n/);
    return seen.length > 1;
  });
  assert(seen.includes('PERSONS_OWN=kept'));
  assert.deepEqual(
    seen.filter((line) => irori.some((name) => line.includes(name))),
    [],
  );
});

test('Ctrl+C interrupts what runs and the shell goes on, and exit ends the terminal', async (t) => {
  const { scopeId, shell, terminals, shown } = await fixture(t);
  const { id } = await terminals.open(scopeId, shell, 80, 24);
  // Each marker is typed in two parts, so that only what ran shows it whole.
  terminals.write(
    id,
    windows
      ? "Write-Output ('RUN' + 'NING'); Start-Sleep -Seconds 60\r"
      : 'sh -c \'echo RUN""NING; sleep 60\'\r',
  );
  await until('the program runs', () => shown.output.includes('RUNNING'));
  terminals.write(id, '\x03');
  terminals.write(id, windows ? "Write-Output ('GOES' + 'ON')\r" : 'echo GOES""ON\r');
  await until('the shell goes on', () => shown.output.includes('GOESON'));
  assert.equal(shown.exited, false);
  assert.equal(terminals.busy, true);
  terminals.write(id, 'exit\r');
  await until('the terminal ends', () => shown.exited);
  assert.equal(terminals.busy, false);
  assert.throws(() => terminals.write(id, 'echo stale\r'), /終了/);
  // The window may still say it has read the last output, or fit a terminal that just ended.
  terminals.acknowledge(id, 1);
  terminals.resize(id, 100, 30);
});

test(
  'Closing the native terminal terminates its foreground child',
  { skip: windows && 'the child is a POSIX sleep, looked for by its process number' },
  async (t) => {
    const { vault, scopeId, shell, terminals } = await fixture(t);
    const { id } = await terminals.open(scopeId, shell, 80, 24);
    let pids: number[] = [];
    const running = () =>
      pids.filter((pid) => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      });
    t.after(() => running().forEach((pid) => process.kill(pid, 'SIGKILL')));
    // Deaf to the hang-up of a terminal that goes away, they end only when they are ended.
    terminals.write(id, "trap '' HUP; sleep 60 & echo $$ $! > child.pid; wait\r");
    await until('the child runs', async () => {
      const written = await readFile(path.join(vault, 'child.pid'), 'utf8').catch(() => '');
      // A line is whole once it ends.
      if (written.endsWith('\n')) pids = written.trim().split(' ').map(Number);
      return pids.length > 0;
    });
    assert.equal(running().length, 2, 'the shell and its child run');
    await terminals.close(id);
    await until('the shell and its child end', () => !running().length);
  },
);

test("irori mode's terminal opens in the irori agent's folder, never another", async (t) => {
  let root = '';
  const { base, shell, terminals } = await fixture(t, (scopeId) =>
    scopeId === 'irori-agent' ? root : undefined,
  );
  const folder = path.join(base, 'irori', 'you');
  root = folder;
  await assert.rejects(
    terminals.open('irori-agent', shell, 80, 24),
    /irori agent のフォルダがまだありません/,
  );
  await mkdir(folder, { recursive: true });
  const session = await terminals.open('irori-agent', shell, 80, 24);
  assert.equal(session.cwd, await realpath(folder));
  assert.equal(session.scopeId, 'irori-agent');
  await assert.rejects(terminals.open('another-id', shell, 80, 24));
});
